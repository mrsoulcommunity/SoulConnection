import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import TitleBar from './components/TitleBar.jsx';
import ServerList from './components/ServerList.jsx';
import AddModal from './components/AddModal.jsx';
import ConnectHero from './components/ConnectHero.jsx';
import StatusBar from './components/StatusBar.jsx';
import SettingsView from './components/SettingsView.jsx';
import ServerFinder from './components/finder/ServerFinder.jsx';
import SoulPoolEntry from './components/SoulPoolEntry.jsx';
import RoutingRules from './components/RoutingRules.jsx';
import { FailoverStatus } from './components/FailoverSettings.jsx';
import TunnelStatus from './components/TunnelStatus.jsx';
import TrafficGraph from './components/TrafficGraph.jsx';
import UsageInsights from './components/UsageInsights.jsx';
import CommandPalette from './components/CommandPalette.jsx';
import UpdateCard from './components/UpdateCard.jsx';
import Icon from './components/Icon.jsx';
import { maskServerAddress } from './utils/format.js';
import { pingMs } from './utils/ping.js';
import useToast from './hooks/useToast.js';
import useMainState from './hooks/useMainState.js';
import useSessionPersistence from './hooks/useSessionPersistence.js';
import useConnection from './hooks/useConnection.js';
import useLibrary from './hooks/useLibrary.js';
import useRoutingActions from './hooks/useRoutingActions.js';
import useSettingsActions from './hooks/useSettingsActions.js';
import useSystemProxyActions from './hooks/useSystemProxyActions.js';
import useShieldActions from './hooks/useShieldActions.js';
import usePings from './hooks/usePings.js';
import useUpdateOffer, { downloadAndInstall, installUpdate, cancelUpdateDownload, cancelAutoInstall } from './hooks/useUpdateOffer.js';
import useGlobalShortcuts from './hooks/useGlobalShortcuts.js';
import useCommands from './hooks/useCommands.js';
import useWindowChrome from './hooks/useWindowChrome.js';
import useReducedMotion from './hooks/useReducedMotion.js';
import useSidebarWidth from './hooks/useSidebarWidth.js';

const NAV_TABS = [
  { id: 'servers', label: 'اتصال', icon: 'wifi' },
  { id: 'routing', label: 'مسیریابی', icon: 'filter' },
  { id: 'insights', label: 'مصرف', icon: 'history' },
  { id: 'settings', label: 'تنظیمات', icon: 'settings' },
];

// ---- The renderer's composition root ----
//
// App builds nothing and decides nothing on its own; it plays the role for
// the renderer that vpn/index.cjs plays for the VPN core. All state that
// mirrors the main process lives in useMainState; every user action lives in
// a domain hook that owns one concern (connection, library, routing, ...) and
// writes main's answers back through useMainState's `set` bundle. What is
// left here is exactly the composition: wiring hooks to each other and to the
// presentational components, plus the handful of derivations (`heroTarget`)
// that exist only to be rendered.
//
// Components stay presentational and take callbacks; nothing below App
// subscribes to IPC except the two module stores (telemetryStore for the 1s
// telemetry ticks, finder/testEngine for test batches), which exist so their
// high-frequency updates reach only the components that display them.
export default function App() {
  const { toast, showToast } = useToast();
  const main = useMainState();
  const {
    profiles, subscriptions, activeProfileId, connectionMode, connectionState,
    connectedAt, settings, appInfo, updaterStatus, shield, shieldProgress,
    soulMode, soulProgress, activeSoulProfile, systemProxy,
    killSwitchBlocking, routing, routingNeedsReconnect, health, failover,
    failoverEvent,
  } = main;

  const { tab, setTab, sessionRef, handleSessionChange } = useSessionPersistence(settings);
  // Keep visited tabs mounted (hidden via display:none) so switching back and
  // forth is instantaneous and preserves scroll/filter state without paying
  // startup cost for tabs never opened yet.
  const visitedTabsRef = useRef({ servers: true });
  visitedTabsRef.current[tab] = true;
  const visitedTabs = visitedTabsRef.current;
  const connection = useConnection(main, showToast);
  const library = useLibrary(main, showToast);
  const routingActions = useRoutingActions(main, showToast);
  const settingsActions = useSettingsActions(main, showToast);
  const systemProxyActions = useSystemProxyActions(main, showToast);
  const shieldActions = useShieldActions(main, showToast);
  const pinger = usePings();
  const { updateOffered, handleDismissUpdate } = useUpdateOffer(updaterStatus);
  const chrome = useWindowChrome();
  const sidebar = useSidebarWidth();
  useReducedMotion(settings?.reduceMotion);

  const [finderOpen, setFinderOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [dockOpen, setDockOpen] = useState(() => {
    try { return localStorage.getItem('soul.connectDock.open.v1') === '1'; }
    catch { return false; }
  });
  const toggleDock = useCallback(() => {
    setDockOpen((prev) => {
      const next = !prev;
      try { localStorage.setItem('soul.connectDock.open.v1', next ? '1' : '0'); } catch {}
      return next;
    });
  }, []);
  useGlobalShortcuts({
    finderOpen,
    setFinderOpen,
    paletteOpen,
    setPaletteOpen,
    onAddFromClipboard: library.handleAddFromClipboard,
  });

  // Every action the palette can run, built from the same hooks the buttons
  // use -- so a command and its button are one implementation, not two.
  const commands = useCommands({
    main,
    connection,
    library,
    routingActions,
    settingsActions,
    systemProxyActions,
    pinger,
    tab,
    setTab,
    setFinderOpen,
  });

  // The tray's "open settings" item -- a navigation event, not state, so it
  // lands here where the tab lives rather than inside the state mirror.
  useEffect(() => {
    const off = window.soul.onOpenSettings(() => setTab('settings'));
    return () => off();
  }, [setTab]);

  const handleDismissFailover = useCallback(() => main.set.setFailoverEvent(null), [main.set]);

  // A pool server isn't in `profiles`, so fall back to the copy main ships
  // with the state payload -- otherwise the hero would claim no server is
  // selected while the tunnel is up on a pool server.
  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId)
      || (activeSoulProfile && activeSoulProfile.id === activeProfileId ? activeSoulProfile : undefined),
    [profiles, activeProfileId, activeSoulProfile]
  );

  // What pressing connect would actually reach. Not always a profile: the Soul
  // pool and "choose the best for me" are real selections with no
  // `activeProfileId` behind them, and reading `activeProfile` alone is how the
  // hero came to claim no server was selected while the sidebar showed one.
  const heroTarget = useMemo(() => {
    if (activeProfile) {
      return {
        name: activeProfile.name || maskServerAddress(activeProfile.address),
        detail: maskServerAddress(activeProfile.address, activeProfile.port),
        mono: true,
      };
    }
    if (soulMode) {
      return { name: 'سرورهای سول کانکشن' };
    }
    if (settings?.autoSelectBestServer && profiles.length > 0) {
      return { name: 'انتخاب خودکار بهترین سرور', detail: `از میان ${profiles.length} کانفیگ` };
    }
    return null;
  }, [activeProfile, soulMode, settings?.autoSelectBestServer, profiles.length]);

  return (
    <div
      className={`app-shell ${chrome.windowMaximized ? 'maximized' : ''} ${sidebar.dragging ? 'resizing' : ''}`}
      ref={sidebar.shellRef}
    >
      <TitleBar
        maximized={chrome.windowMaximized}
        onMinimize={chrome.minimize}
        onToggleMaximize={chrome.toggleMaximize}
        onClose={chrome.close}
      />
      <div className="workspace">
        <aside className="sidebar">
          <SoulPoolEntry
            enabled={soulMode}
            connectionState={connectionState}
            progress={soulProgress}
            activeSoulProfile={activeSoulProfile}
            busy={connection.busy && !connection.soulCancelable}
            refreshing={connection.soulRefreshing}
            cancelable={connection.soulCancelable}
            onSelect={connection.handleSoulSelect}
            onRefresh={connection.handleSoulRefresh}
          />

          <ServerList
            profiles={profiles}
            subscriptions={subscriptions}
            activeProfileId={activeProfileId}
            connectionState={connectionState}
            pings={pinger.pings}
            updatingSubs={library.updatingSubs}
            refreshingSubIds={library.refreshingSubIds}
            onSelect={connection.handleSelect}
            onDelete={library.handleDelete}
            onPing={pinger.handlePing}
            onPingAll={pinger.handlePingAll}
            pingSweep={pinger.pingSweep}
            onCancelPingAll={pinger.handleCancelPingAll}
            onAdd={library.openAdd}
            onRefreshSubscription={library.handleRefreshSubscription}
            onUpdateAllSubscriptions={library.handleUpdateAllSubscriptions}
            onDeleteSubscription={library.handleDeleteSubscription}
            onConnectTo={connection.handleConnectTo}
            onDisconnect={connection.handleDisconnect}
            onToggleFavorite={library.handleToggleFavorite}
            onRenameProfile={library.handleRenameProfile}
            onEditProfile={library.handleEditProfile}
            onUpdateSubscription={library.handleUpdateSubscription}
            onToast={showToast}
            initialQuery={sessionRef.current.query}
            initialSortBy={sessionRef.current.sortBy}
            sortByPingAfterTest={settings?.sortByPingAfterTest !== false}
            initialCollapsed={sessionRef.current.collapsed}
            onSessionChange={handleSessionChange}
          />

          {updateOffered && (
            <UpdateCard
              update={updaterStatus}
              onDownload={downloadAndInstall}
              onInstall={installUpdate}
              onCancelDownload={cancelUpdateDownload}
              onCancelAuto={cancelAutoInstall}
              onDismiss={handleDismissUpdate}
            />
          )}

          {profiles.length > 0 && (
            <footer className="sidebar-foot">
              <button className="btn add-btn" onClick={library.openAdd}>
                <Icon name="plus" size={14} />
                افزودن کانفیگ
              </button>
              <button
                aria-label="سرور یاب هوشمند"
                className="btn finder-foot-btn"
                onClick={() => setFinderOpen(true)}
                title="سرور یاب هوشمند (Ctrl+K)"
              >
                <Icon name="radar" size={14} />
                سرور یاب
              </button>
            </footer>
          )}
        </aside>

        {/* The sidebar's inner edge, and the only control in the app whose
            whole job is a number. `separator` with an orientation and a value
            is what makes it answer arrow keys as well as a drag -- see
            useSidebarWidth. The 5px hit area straddles the border so the
            cursor changes slightly before the edge, which is what stops it
            feeling like a pixel you have to hunt for. */}
        <div
          className="sidebar-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="تغییر عرض نوار کناری"
          aria-valuenow={sidebar.width}
          aria-valuemin={sidebar.min}
          aria-valuemax={sidebar.max}
          tabIndex={0}
          title="برای تغییر عرض بکش — دابل‌کلیک برای بازگشت به حالت پیش‌فرض"
          onPointerDown={sidebar.onPointerDown}
          onKeyDown={sidebar.onKeyDown}
          onDoubleClick={sidebar.reset}
        >
          <span className="sidebar-resizer-grip" aria-hidden="true" />
        </div>

        <main className="main">
          <header className="main-head">
            <nav className="main-nav" aria-label="بخش‌های برنامه">
              {NAV_TABS.map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    className={`main-nav-tab ${active ? 'active' : ''}`}
                    onClick={() => setTab(item.id)}
                  >
                    <Icon name={item.icon} size={14} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="main-head-actions">
              <button
                aria-label="فرامین و جستجوی سریع"
                className="cmd-trigger"
                onClick={() => setPaletteOpen(true)}
                title="فرامین و جستجوی سریع (Ctrl+Shift+P)"
              >
                <Icon name="search" size={13} />
                <span>جستجو</span>
                <kbd className="mono">Ctrl+Shift+P</kbd>
              </button>
            </div>
          </header>

          <div
            className="connect-pane"
            hidden={tab !== 'servers'}
            inert={tab !== 'servers' ? '' : undefined}
          >
            <ConnectHero
              phase={connection.heroPhase}
              connectionMode={connectionMode}
              target={heroTarget}
              onToggle={connection.handleToggleConnect}
              onSetMode={connection.handleSetMode}
            />
            {/* In proxy mode the tunnel is only a local port until Windows is
                pointed at it. Connected with that switched off, nothing on
                the machine uses the tunnel -- say so here, where the user is
                looking, with the fix one click away rather than in
                Settings > Network. */}
            {connectionState === 'connected' && connectionMode === 'proxy'
              && !systemProxy.desired && !systemProxy.active && (
              <button
                type="button"
                className="sysproxy-hint"
                onClick={() => systemProxyActions.handleSystemProxySetDesired(true)}
                title="پروکسی سیستم خاموش است و برنامه‌ها از تانل استفاده نمی‌کنند — برای روشن‌کردن کلیک کن"
              >
                <Icon name="info" size={12} />
                پروکسی سیستم خاموش است · برای استفاده از تانل روشنش کن
              </button>
            )}
            {/* Bottom telemetry dock (TunnelStatus + TrafficGraph): closed by default,
                with a hover-revealed centered handle near the bottom bar. */}
            <div className={`telemetry-dock ${dockOpen ? 'open' : 'collapsed'}`}>
              {connectionState === 'connected' && (
                <div className="dock-trigger-zone">
                  <button
                    type="button"
                    className="dock-handle"
                    onClick={toggleDock}
                    aria-expanded={dockOpen}
                    aria-label={dockOpen ? 'جمع‌کردن وضعیت تانل و ترافیک' : 'نمایش وضعیت تانل و ترافیک'}
                    title={dockOpen ? 'جمع‌کردن وضعیت تانل و ترافیک' : 'نمایش وضعیت تانل و ترافیک'}
                  >
                    <span className={`dock-handle-chev ${dockOpen ? '' : 'up'}`} aria-hidden="true">
                      <Icon name="chevron" size={14} />
                    </span>
                  </button>
                </div>
              )}
              <div
                className="telemetry-dock-body"
                aria-hidden={!dockOpen || undefined}
                inert={!dockOpen ? '' : undefined}
              >
                <div className="telemetry-dock-inner">
                  <TunnelStatus
                    connectionState={connectionState}
                    connectionMode={connectionMode}
                    activeProfile={activeProfile}
                    systemProxy={systemProxy}
                    visible={dockOpen && tab === 'servers'}
                    onToast={showToast}
                  />
                  <TrafficGraph connectionState={connectionState} visible={dockOpen && tab === 'servers'} />
                </div>
              </div>
            </div>
          </div>

          {visitedTabs.insights && (
            <div
              className="settings-pane"
              key="insights"
              hidden={tab !== 'insights'}
              inert={tab !== 'insights' ? '' : undefined}
            >
              <UsageInsights
                active={tab === 'insights'}
                connectionState={connectionState}
                onUpdateSettings={settingsActions.handleUpdateSettings}
                onToast={showToast}
              />
            </div>
          )}

          {visitedTabs.routing && (
            <div
              className="settings-pane"
              key="routing"
              hidden={tab !== 'routing'}
              inert={tab !== 'routing' ? '' : undefined}
            >
              <RoutingRules
                routing={routing}
                connectionState={connectionState}
                connectionMode={connectionMode}
                needsReconnect={routingNeedsReconnect}
                onSetMode={routingActions.handleSetRoutingMode}
                onSetLanDirect={routingActions.handleSetLanDirect}
                onSaveRule={routingActions.handleSaveRule}
                onDeleteRule={routingActions.handleDeleteRule}
                onToggleRule={routingActions.handleToggleRule}
                onAddDomains={routingActions.handleAddDomains}
                onReconnect={connection.handleReconnect}
              />
            </div>
          )}

          {visitedTabs.settings && (
            <div
              className="settings-pane"
              key="settings"
              hidden={tab !== 'settings'}
              inert={tab !== 'settings' ? '' : undefined}
            >
              {settings && (
                <SettingsView
                  settings={settings}
                  connectionState={connectionState}
                  connectionMode={connectionMode}
                  profiles={profiles}
                  appInfo={appInfo}
                  systemProxy={systemProxy}
                  updaterStatus={updaterStatus}
                  onCheckForUpdates={() => window.soul.checkForUpdates()}
                  onDownloadUpdate={() => window.soul.downloadUpdate()}
                  onDownloadAndInstall={downloadAndInstall}
                  onInstallUpdate={installUpdate}
                  onCancelUpdateDownload={cancelUpdateDownload}
                  onCancelAutoInstall={cancelAutoInstall}
                  onOpenUpdateFolder={() => window.soul.openUpdateFolder?.()}
                  shield={shield}
                  shieldProgress={shieldProgress}
                  onShieldTune={shieldActions.handleShieldTune}
                  onShieldCancel={shieldActions.handleShieldCancel}
                  onShieldClear={shieldActions.handleShieldClear}
                  onShieldManualKey={shieldActions.handleShieldManualKey}
                  onUpdate={settingsActions.handleUpdateSettings}
                  onUpdateChecked={settingsActions.handleUpdateSettingsChecked}
                  onOpenLogsFolder={() => window.soul.openLogsFolder()}
                  onExportBackup={settingsActions.handleExportBackup}
                  onImportBackup={settingsActions.handleImportBackup}
                  onResetUsage={settingsActions.handleResetUsage}
                  onResetAllUsage={settingsActions.handleResetAllUsage}
                  onSystemProxySetDesired={systemProxyActions.handleSystemProxySetDesired}
                  onSystemProxySync={systemProxyActions.handleSystemProxySync}
                  onOpenProxyFolder={systemProxyActions.handleOpenProxyFolder}
                  onResetNetworkDefaults={settingsActions.handleResetNetworkDefaults}
                  onResetAllSettings={settingsActions.handleResetAllSettings}
                  killSwitchBlocking={killSwitchBlocking}
                  health={health}
                  failover={failover}
                />
              )}
            </div>
          )}

          {failoverEvent && (
            <FailoverStatus event={failoverEvent} onDismiss={handleDismissFailover} />
          )}

          {killSwitchBlocking && (
            <div className="killswitch-banner" role="alert">
              <Icon name="shield" size={16} />
              <span className="killswitch-banner-text">
                قابلیت <bdi dir="ltr">Kill Switch</bdi> فعال است — تمام ترافیک اینترنت مسدود شده تا وقتی دوباره وصل شوی.
              </span>
              <button className="btn danger killswitch-banner-btn" onClick={settingsActions.handleEmergencyDisableKillSwitch}>
                غیرفعال‌سازی اضطراری
              </button>
            </div>
          )}

          <StatusBar
            connectionState={connection.heroPhase}
            activeProfile={activeProfile}
            connectedAt={connectedAt}
            selectedPing={activeProfileId ? pingMs(pinger.pings[activeProfileId]) : undefined}
            killSwitchBlocking={killSwitchBlocking}
            notice={toast}
          />
        </main>
      </div>

      {paletteOpen && (
        <CommandPalette
          commands={commands}
          profiles={profiles}
          activeProfileId={activeProfileId}
          connectionState={connectionState}
          onConnectTo={connection.handleConnectTo}
          onClose={() => setPaletteOpen(false)}
          onToast={showToast}
        />
      )}

      {finderOpen && (
        <ServerFinder
          profiles={profiles}
          subscriptions={subscriptions}
          activeProfileId={activeProfileId}
          connectionState={connectionState}
          onClose={() => setFinderOpen(false)}
          onConnect={connection.handleConnectTo}
          onToggleFavorite={library.handleToggleFavorite}
        />
      )}

      {library.showAdd && (
        <AddModal
          onClose={library.closeAdd}
          onAddLink={library.handleAddLink}
          onAddSubscription={library.handleAddSubscription}
          onAddCustom={library.handleAddCustom}
        />
      )}
    </div>
  );
}
