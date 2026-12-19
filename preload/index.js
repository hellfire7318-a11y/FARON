const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('electron', {
  apiBase: ipcRenderer.sendSync('app-api-base-sync'),
  search: {
    web: (query) => invoke('local-search-web', query),
    images: (query, type, size) => invoke('local-search-images', { q: query, type, size })
  },
  auth: {
    getToken: () => invoke('auth-token-get'),
    saveToken: (token) => invoke('auth-token-set', token),
    setBrowserAccess: (token) => invoke('auth-browser-access', token),
    clearToken: () => invoke('auth-token-clear')
  },
  extensions: {
    list: () => invoke('extensions-list'),
    install: () => invoke('extensions-install'),
    remove: (extensionId) => invoke('extensions-remove', extensionId)
  },
  adblock: {
    getState: (tabId) => invoke('adblock-state', tabId),
    setEnabled: (enabled) => invoke('adblock-set-enabled', Boolean(enabled)),
    setProtocol: (protocol) => invoke('adblock-set-protocol', protocol),
    toggleSite: (tabId) => invoke('adblock-toggle-site', tabId),
    updateLists: () => invoke('adblock-update-lists'),
    onStats: (callback) => subscribe('adblock-stats', callback)
  },
  tabs: {
    getState: () => invoke('tabs-state'),
    create: (url) => invoke('tabs-create', url),
    close: (id) => invoke('tabs-close', id),
    switch: (id) => invoke('tabs-switch', id),
    navigate: (id, url) => invoke('tabs-navigate', id, url),
    back: (id) => invoke('tabs-back', id),
    forward: (id) => invoke('tabs-forward', id),
    reload: (id) => invoke('tabs-reload', id),
    setHudState: (active) => invoke('tabs-hud', Boolean(active)),
    setVisible: (visible) => invoke('tabs-visible', Boolean(visible)),
    setSidebarCollapsed: (collapsed) => invoke('tabs-sidebar-collapsed', Boolean(collapsed)),
    onCreated: (callback) => subscribe('tab-created', callback),
    onUpdated: (callback) => subscribe('tab-updated', callback),
    onActivated: (callback) => subscribe('tab-activated', callback),
    onClosed: (callback) => subscribe('tab-closed', callback)
  },
  window: {
    minimize: () => ipcRenderer.send('window-minimize'),
    maximize: () => ipcRenderer.send('window-maximize'),
    close: () => ipcRenderer.send('window-close')
  },
  downloads: {
    onStarted: (callback) => subscribe('download-started', callback),
    onProgress: (callback) => subscribe('download-progress', callback),
    onDone: (callback) => subscribe('download-done', callback),
    showInFolder: (filePath) => invoke('downloads-show-in-folder', filePath),
    openFile: (filePath) => invoke('downloads-open-file', filePath),
    cancel: (downloadId) => invoke('downloads-cancel', downloadId)
  },
  app: {
    getVersion: () => invoke('app-version'),
    checkForUpdates: (autoInstall = false) => invoke('app-check-updates', Boolean(autoInstall))
  },
  onServerError: (callback) => subscribe('server-error', callback)
});