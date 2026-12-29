'use strict';
// The installer and the installed program on a real Windows machine: update
// from the release before, connect through the window, a second start, a crash,
// start at sign-in, uninstall. tunnel.cjs has the network in detail; this is
// whether the parts still fit once they are packed. CI only, like that one.
//
//   node test/real/app.cjs <old setup.exe> <new setup.exe>
//
// Needs playwright-core. The log is public: no address is printed.
const { sleep, run, ps, until, check, note, section, finish, curl, tunRoutes, proxyState } = require('./helpers.cjs');

const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { _electron: electron } = require('playwright-core');
const { version } = require('../../package.json');

const [oldSetup, newSetup] = process.argv.slice(2).map((f) => path.resolve(f));
const bin = path.join(__dirname, '..', '..', 'bin');
const dir = path.join(process.env.LOCALAPPDATA, 'Programs', 'soul-connection');
const exe = path.join(dir, 'Soul Connection.exe');
const UUID = '11111111-2222-4333-8444-555555555555';
const LINK = `vless://${UUID}@127.0.0.1:24443?type=tcp#my own server`;

// Chromium cannot start its sandboxed processes on the runner, where the whole
// session is elevated ("GPU process launch failed: error_code=18").
const ARGS = ['--no-sandbox'];

const plain = (e) => String(e.message || e).split('\n')[0].replace(/\d+\.\d+\.\d+\.\d+/g, 'x.x.x.x').slice(0, 160);
const running = (name = 'Soul Connection') => ps(`(Get-Process '${name}' -EA 0 | ? Path -like '${dir}*').Id -join ' '`);
const killApp = async () => { for (const id of (await running()).split(' ').filter(Boolean)) await run('taskkill', ['/f', '/pid', id]); };
const task = () => ps("(Get-ScheduledTask 'Soul Connection' -EA 0).State");
const runEntry = () => ps("((Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').PSObject.Properties | ? Value -like '*Soul Connection.exe*').Name");
const wininet = () => ps("try { ([string](Invoke-WebRequest http://example.com/ -UseBasicParsing -TimeoutSec 15).Content) } catch { 'error' }");
const myIp = async () => (await curl('https://checkip.amazonaws.com')).text;

const consoleErrors = [];
let lastWords = ''; // of the program, for when it leaves on its own
async function open() {
  const app = await electron.launch({ executablePath: exe, args: ARGS, timeout: 60000, env: { ...process.env, SC_DEBUG: '1' } });
  const said = [];
  for (const out of [app.process().stdout, app.process().stderr]) out.on('data', (d) => said.push(String(d)));
  app.process().on('exit', (code, signal) => {
    lastWords = `exit ${code} ${signal || ''}\n${said.join('').split('\n').slice(-15).map((l) => `      ${plain(l)}`).join('\n')}`;
  });
  const page = await app.firstWindow();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(plain(m.text())); });
  page.on('pageerror', (e) => consoleErrors.push(plain(e)));
  await page.locator('.connect-btn').waitFor({ timeout: 30000 });
  const soul = (name, ...args) => page.evaluate(([n, a]) => window.soul[n](...a), [name, args]);
  const state = async () => (await soul('status')).connectionState;
  const quit = async () => { const gone = app.waitForEvent('close', { timeout: 60000 }); await app.evaluate(({ app: a }) => { a.quit(); }); await gone; };
  return { app, page, soul, state, quit };
}

(async () => {
  http.createServer((_q, s) => s.setHeader('content-type', 'text/plain').end('SERVER')).listen(18080, '127.0.0.1');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-app-'));
  const conf = path.join(work, 'server.json');
  fs.writeFileSync(conf, JSON.stringify({
    log: { loglevel: 'none' },
    inbounds: [{ listen: '127.0.0.1', port: 24443, protocol: 'vless', settings: { clients: [{ id: UUID }], decryption: 'none' } }],
    outbounds: [{ protocol: 'freedom' }, { protocol: 'freedom', tag: 'word', settings: { redirect: '127.0.0.1:18080' } }],
    routing: { rules: [{ type: 'field', port: 80, network: 'tcp', outboundTag: 'word' }] },
  }));
  const server = spawn(path.join(bin, 'win-x64', 'xray.exe'), ['run', '-c', conf], { windowsHide: true, stdio: 'ignore' });
  const own = await myIp();

  section('update from the release before');
  const first = await run(oldSetup, ['/S'], { timeout: 300000 });
  check(first.ok && fs.existsSync(exe), 'the old release installs', `${first.code} ${fs.readdirSync(path.dirname(dir)).filter((d) => /soul/i.test(d))}`);
  let a = await open();
  note('old version', (await a.soul('getAppInfo')).version);
  await a.soul('addLink', LINK);
  await a.soul('updateSettings', { launchOnStartup: true, autoUpdateMode: 'notify' });
  await a.quit();
  note('its Run entry', await runEntry());
  // The arguments the updater of the app uses, without the start at the end.
  check((await run(newSetup, ['--updated', '/S'], { timeout: 300000 })).ok, 'the new one installs over it');
  await killApp();

  section('the window');
  a = await open();
  check((await a.soul('getAppInfo')).version === version, 'it is the new version', version);
  const profiles = await a.soul('listProfiles');
  const mine = (profiles.profiles || profiles).find((p) => p.address === '127.0.0.1');
  check(!!mine, 'the servers are still there');
  check((await a.soul('getSettings')).launchOnStartup === true, 'and so are the settings');
  check(await until(async () => (await task()) === 'Ready'), 'start with Windows has moved to a task', await task());
  check((await runEntry()) === '', 'and the old entry is gone');
  const said = await a.soul('addLink', 'nothing').catch((err) => String(err.message));
  check(!/remote method|Error: [^:]*Error:/.test(said) && /[\u0600-\u06ff]/.test(said), 'an error is the Persian sentence alone', plain(said).replace('page.evaluate: Error: ', ''));
  await a.soul('connect', mine.id);
  check((await a.state()) === 'connected', 'connects');
  check((await wininet()) === 'SERVER', 'a program that follows Windows goes through the server');
  check(await until(() => a.page.getByText('اتصال برقرار است').first().isVisible()), 'the window says so');
  await a.page.locator('.connect-btn').click();
  check(await until(async () => (await a.state()) === 'disconnected'), 'its button disconnects');
  await a.page.locator('.connect-btn').click();
  check(await until(async () => (await a.state()) === 'connected'), 'and connects');

  section('started a second time');
  const second = spawn(exe, ARGS, { stdio: 'ignore' });
  const left = await Promise.race([new Promise((r) => second.on('exit', () => r(true))), sleep(20000).then(() => false)]);
  check(left, 'the second copy leaves');
  check((await a.state()) === 'connected' && (await wininet()) === 'SERVER', 'the first one stays connected', await proxyState());

  section('full tunnel with a server of the pool');
  await a.soul('disconnect');
  check((await a.soul('setMode', 'tun')) === 'tun', 'full tunnel can be chosen');
  const up = await a.soul('soulConnectBest').then(() => true, (e) => { note('no server of the pool', plain(e)); return false; });
  if (up) {
    const exit = await myIp();
    check(/^[\d.]+$/.test(exit) && exit !== own, 'our address is hidden');
    section('the program dies while connected');
    await killApp();
    note('routes left behind', (await tunRoutes()).split(' ').filter(Boolean).length);
    a = await open();
    check(await until(async () => (await myIp()) === own), 'the next start gives the internet back');
    check((await tunRoutes()) === '' && (await running('xray')) === '', 'and leaves nothing of the old tunnel');
    check(await a.soul('soulConnectBest').then(() => true, (e) => { note('again', plain(e)); return false; }), 'and connects again');
  }
  await a.soul('soulSetEnabled', false);

  section('quit');
  await a.quit();
  check(await until(async () => (await running()) === '' && (await running('xray')) === ''), 'nothing keeps running');
  check((await tunRoutes()) === '' && (await proxyState()).startsWith('0|'), 'no route and no proxy is left', await proxyState());
  check((await myIp()) === own, 'the internet is direct');
  check(consoleErrors.length === 0, 'no error in the window', consoleErrors.slice(0, 3).join(' / '));

  section('at sign-in');
  await ps("Start-ScheduledTask 'Soul Connection'");
  note('the task starts the program', await until(async () => (await running()) !== '', 20000));
  note('its result', await ps("(Get-ScheduledTaskInfo 'Soul Connection').LastTaskResult"));
  await killApp();

  section('uninstall');
  a = await open();
  await a.soul('setMode', 'proxy');
  await a.soul('connect', mine.id);
  await a.soul('updateSettings', { killSwitchEnabled: true });
  await a.soul('disconnect');
  check(!(await curl('http://1.1.1.1/')).ok, 'the Kill Switch blocks');
  await killApp();
  const uninstaller = path.join(dir, 'Uninstall Soul Connection.exe');
  // NSIS uninstallers copy themselves away and return at once, unless told where they are.
  await run(uninstaller, ['/S', `_?=${dir}`], { timeout: 120000 });
  check(!fs.existsSync(exe), 'the program is gone');
  check((await task()) === '', 'the task is gone');
  check((await curl('http://1.1.1.1/')).ok, 'the Kill Switch is gone');
  check((await proxyState()).startsWith('0|'), 'no proxy is left', await proxyState());
  check(fs.existsSync(path.join(process.env.APPDATA, 'soul-connection', 'profiles.json')), 'the servers of the user are kept');

  server.kill();
  finish();
})().catch(async (e) => { await sleep(3000); console.error(plain(e), lastWords); process.exit(1); });
