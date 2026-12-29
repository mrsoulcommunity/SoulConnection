'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// Electron puts "Error invoking remote method 'x': Error: " in front of what a
// handler threw, and that sentence is shown to the user as it is.
const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args).catch((err) => {
  throw new Error(err.message.replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, ''));
});

contextBridge.exposeInMainWorld('soul', {
  windowMinimize: () => invoke('window:minimize'),
  windowToggleMaximize: () => invoke('window:toggleMaximize'),
  windowClose: () => invoke('window:close'),
  windowIsMaximized: () => invoke('window:isMaximized'),
  onWindowState: (callback) => {
    const handler = (_e, payload) => callback(payload);
    ipcRenderer.on('window-state', handler);
    return () => ipcRenderer.removeListener('window-state', handler);
  },

  listProfiles: () => invoke('profiles:list'),
  addLink: (link) => invoke('profiles:addLink', link),
  deleteProfile: (id) => invoke('profiles:delete', id),
  renameProfile: (id, name) => invoke('profiles:rename', { id, name }),
  updateProfile: (id, link) => invoke('profiles:update', { id, link }),

  addSubscription: (url) => invoke('subscriptions:add', url),
  refreshSubscription: (id) => invoke('subscriptions:refresh', id),
  refreshAllSubscriptions: () => invoke('subscriptions:refreshAll'),
  deleteSubscription: (id) => invoke('subscriptions:delete', id),
  updateSubscription: (id, patch) => invoke('subscriptions:update', { id, ...patch }),

  setMode: (mode) => invoke('settings:setMode', mode),
  getSettings: () => invoke('settings:get'),
  updateSettings: (patch) => invoke('settings:update', patch),
  resetAllSettings: () => invoke('settings:resetAll'),
  openLogsFolder: () => invoke('app:openLogsFolder'),
  getAppInfo: () => invoke('app:getInfo'),
  // ---- App updates ----
  // Every call resolves to the same status snapshot that arrives on
  // onUpdaterStatus, so the renderer only ever handles one shape.
  // ---- Adaptive Shield ----
  shieldState: (profileId) => invoke('shield:state', profileId),
  shieldTune: (profileId) => invoke('shield:tune', profileId),
  shieldCancel: () => invoke('shield:cancel'),
  shieldClear: (profileId) => invoke('shield:clear', profileId),
  shieldSetManualKey: (key, profileId) => invoke('shield:setManualKey', { key, profileId }),
  onShieldProgress: (cb) => {
    const h = (_e, p) => cb(p);
    ipcRenderer.on('shield-progress', h);
    return () => ipcRenderer.removeListener('shield-progress', h);
  },

  updaterState: () => invoke('updater:state'),
  checkForUpdates: () => invoke('updater:check'),
  downloadUpdate: () => invoke('updater:download'),
  downloadAndInstall: () => invoke('updater:downloadAndInstall'),
  installUpdate: () => invoke('updater:install'),
  cancelUpdateDownload: () => invoke('updater:cancelDownload'),
  cancelAutoInstall: () => invoke('updater:cancelAutoInstall'),
  openUpdateFolder: () => invoke('updater:openFolder'),
  exportBackup: () => invoke('app:exportBackup'),
  importBackup: () => invoke('app:importBackup'),
  saveImage: (dataUrl, defaultName) => invoke('app:saveImage', { dataUrl, defaultName }),
  copyImage: (dataUrl) => invoke('app:copyImage', dataUrl),

  openProxyFolder: () => invoke('app:openProxyFolder'),

  // ---- System proxy ----
  // Intent in, verified status out. There is deliberately no "enable"/"disable"
  // pair any more: the renderer states what the user wants and the main process
  // reconciles that against what Windows actually has.
  systemProxySetDesired: (desired) => invoke('systemProxy:setDesired', desired),
  systemProxyGet: () => invoke('systemProxy:get'),
  systemProxySync: () => invoke('systemProxy:sync'),
  onSystemProxyStatus: (callback) => {
    const handler = (_e, payload) => callback(payload);
    ipcRenderer.on('system-proxy-status', handler);
    return () => ipcRenderer.removeListener('system-proxy-status', handler);
  },
  testProxyConnection: (protocol) => invoke('network:testConnection', { protocol }),
  resetNetworkDefaults: () => invoke('network:resetDefaults'),
  getRecentProxyLogs: () => invoke('network:getRecentLogs'),
  onProxyLog: (callback) => {
    const handler = (_e, payload) => callback(payload);
    ipcRenderer.on('proxy-log', handler);
    return () => ipcRenderer.removeListener('proxy-log', handler);
  },
  // ---- Session history ----
  // One answer carries the log and the arithmetic over it, so the screen never
  // computes a total the main process would compute differently.
  historyGet: () => invoke('history:get'),
  historyClear: () => invoke('history:clear'),

  resetUsage: (id) => invoke('profiles:resetUsage', id),
  resetAllUsage: () => invoke('profiles:resetAllUsage'),

  connect: (profileId) => invoke('connection:connect', profileId),
  disconnect: () => invoke('connection:disconnect'),
  status: () => invoke('connection:status'),
  pingTest: (profileId, token) => invoke('ping:test', token ? { profileId, token } : profileId),
  pingCancel: (token) => invoke('ping:cancel', token),

  // ---- Tunnel status (public exit IP) ----
  tunnelGet: () => invoke('tunnel:get'),
  tunnelRefresh: () => invoke('tunnel:refresh'),
  onTunnelStatus: (callback) => {
    const handler = (_e, payload) => callback(payload);
    ipcRenderer.on('tunnel-status', handler);
    return () => ipcRenderer.removeListener('tunnel-status', handler);
  },

  testPing: (profileId, token) => invoke('test:ping', { profileId, token }),
  testReal: (profileId, token) => invoke('test:real', { profileId, token }),
  testSpeed: (profileId, token) => invoke('test:speed', { profileId, token }),
  testCancel: (token) => invoke('test:cancel', token),
  setFavorite: (id, favorite) => invoke('profiles:setFavorite', { id, favorite }),
  onTestEvent: (callback) => {
    const handler = (_e, payload) => callback(payload);
    ipcRenderer.on('test-event', handler);
    return () => ipcRenderer.removeListener('test-event', handler);
  },

  onStateChanged: (callback) => {
    const handler = (_e, payload) => callback(payload);
    ipcRenderer.on('state-changed', handler);
    return () => ipcRenderer.removeListener('state-changed', handler);
  },
  addCustomConfig: (fields) => invoke('profiles:addCustom', fields),
  onLatencyUpdate: (callback) => {
    const handler = (_e, payload) => callback(payload);
    ipcRenderer.on('latency-update', handler);
    return () => ipcRenderer.removeListener('latency-update', handler);
  },
  onTrafficUpdate: (callback) => {
    const handler = (_e, payload) => callback(payload);
    ipcRenderer.on('traffic-update', handler);
    return () => ipcRenderer.removeListener('traffic-update', handler);
  },
  onProfilesChanged: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('profiles-changed', handler);
    return () => ipcRenderer.removeListener('profiles-changed', handler);
  },
  onOpenSettings: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('open-settings', handler);
    return () => ipcRenderer.removeListener('open-settings', handler);
  },
  onUpdaterStatus: (callback) => {
    const handler = (_e, payload) => callback(payload);
    ipcRenderer.on('updater-status', handler);
    return () => ipcRenderer.removeListener('updater-status', handler);
  },

  // ---- Smart Routing ----
  routingGet: () => invoke('routing:get'),
  routingSetMode: (mode) => invoke('routing:setMode', mode),
  routingSetLanDirect: (enabled) => invoke('routing:setLanDirect', enabled),
  routingSaveRule: (rule) => invoke('routing:saveRule', rule),
  routingDeleteRule: (id) => invoke('routing:deleteRule', id),
  routingToggleRule: (id, enabled) => invoke('routing:toggleRule', { id, enabled }),
  routingAddDomains: (payload) => invoke('routing:addDomains', payload),
  listApps: (force) => invoke('apps:list', { force: !!force }),
  onRoutingChanged: (callback) => {
    const handler = (_e, payload) => callback(payload);
    ipcRenderer.on('routing-changed', handler);
    return () => ipcRenderer.removeListener('routing-changed', handler);
  },

  // ---- Health, smart selection & failover ----
  getHealth: () => invoke('health:get'),
  connectBest: () => invoke('connection:connectBest'),
  onHealthUpdate: (callback) => {
    const handler = (_e, payload) => callback(payload);
    ipcRenderer.on('health-update', handler);
    return () => ipcRenderer.removeListener('health-update', handler);
  },
  onFailoverEvent: (callback) => {
    const handler = (_e, payload) => callback(payload);
    ipcRenderer.on('failover-event', handler);
    return () => ipcRenderer.removeListener('failover-event', handler);
  },

  soulList: (force) => invoke('soul:list', { force: !!force }),
  soulSetEnabled: (enabled) => invoke('soul:setEnabled', enabled),
  soulConnectBest: () => invoke('soul:connectBest'),
  soulCancel: () => invoke('soul:cancel'),
  onSoulProgress: (callback) => {
    const handler = (_e, payload) => callback(payload);
    ipcRenderer.on('soul-progress', handler);
    return () => ipcRenderer.removeListener('soul-progress', handler);
  },
});
