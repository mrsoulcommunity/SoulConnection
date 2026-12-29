'use strict';
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

// An xray that outlived the app (killed in Task Manager, a crash of the main
// process) keeps the tunnel adapter and the ports, and Tunnel Mode then fails
// on every server until Windows is restarted. Called at start-up only, when
// nothing of ours can be running yet; matched by the full path, so another
// program's xray.exe is never touched.
function killOrphans(xrayBinPath) {
  const bin = `'${xrayBinPath.replace(/'/g, "''")}'`;
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `Get-Process xray -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq ${bin} } | Stop-Process -Force`,
    ], { windowsHide: true, timeout: 15000 }, () => resolve());
  });
}

class XrayProcess extends EventEmitter {
  // `assetDir` is where geoip.dat/geosite.dat live. Xray looks for them next
  // to its own executable by default, which holds in the packaged layout but
  // not in the repo, where the binaries sit in per-arch subfolders and the
  // .dat files sit one level up in bin/. Without this, xray starts and then
  // dies with "failed to load GeoIP: private" the moment a config uses a geo
  // routing rule -- which every config here does.
  constructor(xrayBinPath, workDir, assetDir = null) {
    super();
    this.xrayBinPath = xrayBinPath;
    this.assetDir = assetDir;
    this.workDir = workDir;
    this.proc = null;
    this.configPath = path.join(workDir, 'active-config.json');
    this.logLines = [];
  }

  // Liveness is event-driven: `proc` is cleared the moment the process exits,
  // so this answers from what happened rather than inferring it.
  //
  // Inferring it was wrong for the one case that matters most. A process
  // terminated by a SIGNAL -- killed from outside, OOM-reaped, taken down with
  // its console -- leaves `exitCode === null` (the exit was a signal, not a
  // code) and `killed === false` (that flag only means *we* called .kill()).
  // The old check read both as "still running", so after any such death every
  // later start() rejected with "Xray is already running": the tunnel dropped,
  // auto-reconnect tried, and the app stayed disconnected until it was
  // restarted -- exactly when the user most needs it to recover by itself.
  get isRunning() {
    return !!this.proc;
  }

  start(config) {
    return new Promise((resolve, reject) => {
      if (this.isRunning) {
        return reject(new Error('Xray is already running'));
      }
      fs.mkdirSync(this.workDir, { recursive: true });
      fs.writeFileSync(this.configPath, JSON.stringify(config, null, 2), 'utf8');

      this.logLines = [];
      const proc = spawn(this.xrayBinPath, ['run', '-c', this.configPath], {
        cwd: path.dirname(this.xrayBinPath),
        windowsHide: true,
        env: this.assetDir
          ? { ...process.env, XRAY_LOCATION_ASSET: this.assetDir }
          : process.env,
      });
      this.proc = proc;

      // Guards against a stale/superseded process (one we've already moved on
      // from via a later start() call) still emitting events for this session.
      const isCurrent = () => this.proc === proc;

      let settled = false;
      const onData = (buf) => {
        if (!isCurrent()) return;
        const text = buf.toString('utf8');
        this.logLines.push(text);
        if (this.logLines.length > 500) this.logLines.shift();
        this.emit('log', text);
        if (!settled && /started/i.test(text)) {
          settled = true;
          resolve();
        }
      };

      proc.stdout.on('data', onData);
      proc.stderr.on('data', onData);

      proc.on('error', (err) => {
        if (!isCurrent()) return;
        // Spawn failed outright -- there is no process to be holding on to.
        this.proc = null;
        if (!settled) { settled = true; reject(err); }
        this.emit('exit', -1);
      });

      proc.on('exit', (code, sig) => {
        if (!isCurrent()) return;
        // Clear BEFORE emitting: a listener may react by starting a new tunnel
        // (that is exactly what auto-reconnect does), and it must not find this
        // one still claiming to be alive.
        this.proc = null;
        this.emit('exit', code);
        if (!settled) {
          settled = true;
          const why = sig ? `signal ${sig}` : `code ${code}`;
          reject(new Error(`Xray exited with ${why}:\n${this.logLines.join('')}`));
        }
      });

      setTimeout(() => {
        if (!settled) { settled = true; resolve(); }
      }, 1500);
    });
  }

  stop() {
    return new Promise((resolve) => {
      if (!this.isRunning) return resolve();
      const proc = this.proc;
      let settled = false;
      let killTimer = null;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (killTimer) clearTimeout(killTimer);
        resolve();
      };
      proc.once('exit', finish);
      proc.kill();
      killTimer = setTimeout(() => {
        // Still here after three seconds of SIGTERM: stop asking and free the
        // handle so an immediate start() does not see a dead/zombie proc.
        if (this.proc === proc) {
          try { proc.kill('SIGKILL'); } catch { /* already gone */ }
          this.proc = null;
        }
        finish();
      }, 3000);
    });
  }
}

module.exports = { XrayProcess, killOrphans };
