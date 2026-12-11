const { WebContentsView, ipcMain } = require('electron');
const { isMainUiFrame } = require('./security');

const VIEW_LEFT = 280;
const VIEW_TOP = 112;

class TabManager {
  constructor(mainWindow) {
    this.mainWindow = mainWindow;
    this.tabs = new Map();
    this.activeTabId = null;
    this.hudActive = false;
    this.authenticated = false;
    this.sidebarCollapsed = false;
    this.htmlFullScreenTabId = null;

    const isTrustedUi = (event) => Boolean(
      !this.mainWindow.isDestroyed() &&
      event.sender === this.mainWindow.webContents &&
      event.senderFrame === this.mainWindow.webContents.mainFrame &&
      isMainUiFrame(event.senderFrame)
    );
    const requireTrustedUi = (event) => {
      if (!isTrustedUi(event)) throw new Error('Untrusted renderer IPC request.');
    };

    ipcMain.handle('tabs-state', (event) => {
      requireTrustedUi(event);
      return {
        tabs: Array.from(this.tabs.values(), (tab) => this.getTabInfo(tab)),
        activeTabId: this.activeTabId
      };
    });
    ipcMain.handle('tabs-create', (event, url) => {
      requireTrustedUi(event);
      this.requireAuthenticated();
      if (typeof url !== 'string' || url.length > 4096) throw new Error('Invalid tab URL.');
      return this.createTab(url);
    });
    ipcMain.handle('tabs-close', (event, id) => {
      requireTrustedUi(event);
      return this.closeTab(id);
    });
    ipcMain.handle('tabs-switch', (event, id) => {
      requireTrustedUi(event);
      return this.setActiveTab(id);
    });
    ipcMain.handle('tabs-navigate', (event, id, url) => {
      requireTrustedUi(event);
      this.requireAuthenticated();
      return this.navigate(id, url);
    });
    ipcMain.handle('tabs-back', (event, id) => {
      requireTrustedUi(event);
      this.requireAuthenticated();
      return this.goBack(id);
    });
    ipcMain.handle('tabs-forward', (event, id) => {
      requireTrustedUi(event);
      this.requireAuthenticated();
      return this.goForward(id);
    });
    ipcMain.handle('tabs-reload', (event, id) => {
      requireTrustedUi(event);
      this.requireAuthenticated();
      return this.reload(id);
    });
    ipcMain.handle('tabs-hud', (event, active) => {
      requireTrustedUi(event);
      return this.setHudActive(active);
    });
    ipcMain.handle('tabs-visible', (event, visible) => {
      requireTrustedUi(event);
      return this.setVisible(visible);
    });
    ipcMain.handle('tabs-sidebar-collapsed', (event, collapsed) => {
      requireTrustedUi(event);
      this.sidebarCollapsed = Boolean(collapsed);
      this.resizeActiveTab();
      return true;
    });

    this.createTab('about:blank');
  }

  emit(channel, data) {
    if (!this.mainWindow.isDestroyed()) this.mainWindow.webContents.send(channel, data);
  }

  requireAuthenticated() {
    if (!this.authenticated) throw new Error('Войдите через Discord или Google, чтобы пользоваться браузером.');
  }

  setAuthenticated(authenticated) {
    this.authenticated = Boolean(authenticated);
    for (const tab of this.tabs.values()) {
      if (!this.authenticated) {
        if (this.htmlFullScreenTabId === tab.id) {
          this.htmlFullScreenTabId = null;
          if (!this.mainWindow.isDestroyed() && this.mainWindow.isFullScreen()) {
            this.mainWindow.setFullScreen(false);
          }
        }
        this.detach(tab);
        if (!tab.view.webContents.isDestroyed()) {
          tab.view.webContents.stop();
          tab.view.webContents.loadURL('about:blank').catch((error) => {
            if (!tab.view.webContents.isDestroyed()) {
              this.emit('tab-updated', { ...this.getTabInfo(tab), error: error.message });
            }
          });
        }
        tab.url = 'about:blank';
        tab.title = 'Новая вкладка';
        tab.history = [];
        tab.historyIndex = -1;
      } else if (tab.id === this.activeTabId && !this.hudActive) {
        this.attach(tab);
      }
      this.emit('tab-updated', this.getTabInfo(tab));
    }
  }

  getTab(id) {
    return this.tabs.get(id);
  }

  getTabByWebContentsId(webContentsId) {
    for (const tab of this.tabs.values()) {
      if (!tab.view.webContents.isDestroyed() && tab.view.webContents.id === webContentsId) return tab;
    }
    return null;
  }

  getTabInfo(tab) {
    return {
      id: tab.id,
      url: tab.url,
      title: tab.title,
      loading: tab.loading,
      canGoBack: tab.historyIndex > 0,
      canGoForward: tab.historyIndex >= 0 && tab.historyIndex < tab.history.length - 1
    };
  }

  recordHistory(tab, url) {
    if (!url || url === 'about:blank' || !/^https?:\/\//i.test(url)) return;
    if (tab.history[tab.historyIndex] === url) return;
    tab.history = tab.history.slice(0, tab.historyIndex + 1);
    tab.history.push(url);
    tab.historyIndex = tab.history.length - 1;
  }

  createTab(url = 'about:blank') {
    const id = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const view = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    const tab = {
      id,
      view,
      url: 'about:blank',
      title: 'Новая вкладка',
      loading: false,
      attached: false,
      history: [],
      historyIndex: -1
    };
    this.tabs.set(id, tab);

    view.webContents.setWindowOpenHandler(({ url: target }) => {
      if (!this.authenticated) return { action: 'deny' };
      try {
        if (['https:', 'http:'].includes(new URL(target).protocol)) {
          setImmediate(() => {
            this.createTab(target);
          });
        }
      } catch {
        console.warn('Blocked an invalid external link.');
      }
      return { action: 'deny' };
    });
    view.webContents.on('will-navigate', (event, target) => {
      try {
        const targetUrl = new URL(target);
        if ((!this.authenticated && targetUrl.href !== 'about:blank') ||
            (!['https:', 'http:'].includes(targetUrl.protocol) && targetUrl.href !== 'about:blank')) {
          event.preventDefault();
        }
      } catch {
        event.preventDefault();
      }
    });
    view.webContents.on('did-navigate', (_event, newUrl) => {
      if (tab.url === newUrl) return;
      tab.url = newUrl;
      this.recordHistory(tab, newUrl);
      this.emit('tab-updated', this.getTabInfo(tab));
    });
    view.webContents.on('did-navigate-in-page', (_event, newUrl) => {
      if (tab.url === newUrl) return;
      tab.url = newUrl;
      this.recordHistory(tab, newUrl);
      this.emit('tab-updated', this.getTabInfo(tab));
    });
    view.webContents.on('page-title-updated', (_event, title) => {
      tab.title = title || new URL(tab.url).hostname || 'Вкладка';
      this.emit('tab-updated', this.getTabInfo(tab));
    });
    view.webContents.on('did-start-loading', () => {
      if (tab.loading) return;
      tab.loading = true;
      this.emit('tab-updated', this.getTabInfo(tab));
    });
    view.webContents.on('did-stop-loading', () => {
      const nextUrl = view.webContents.getURL() || tab.url;
      if (!tab.loading && tab.url === nextUrl) return;
      tab.loading = false;
      tab.url = nextUrl;
      this.emit('tab-updated', this.getTabInfo(tab));
    });
    view.webContents.on('enter-html-full-screen', () => {
      this.htmlFullScreenTabId = id;
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.setFullScreen(true);
      }
      this.resizeActiveTab();
      setImmediate(() => this.resizeActiveTab());
    });
    view.webContents.on('leave-html-full-screen', () => {
      if (this.htmlFullScreenTabId === id) {
        this.htmlFullScreenTabId = null;
      }
      if (this.mainWindow && !this.mainWindow.isDestroyed() && this.mainWindow.isFullScreen()) {
        this.mainWindow.setFullScreen(false);
      }
      this.resizeActiveTab();
      setImmediate(() => this.resizeActiveTab());
    });
    view.webContents.on('render-process-gone', (_event, details) => {
      tab.loading = false;
      this.emit('tab-updated', { ...this.getTabInfo(tab), error: details.reason });
    });

    if (url && url !== 'about:blank') {
      this.hudActive = false;
    }
    this.setActiveTab(id);
    this.emit('tab-created', this.getTabInfo(tab));
    if (url && url !== 'about:blank') this.navigate(id, url);
    return id;
  }

  setActiveTab(id) {
    const tab = this.getTab(id);
    if (!tab) return false;
    if (this.htmlFullScreenTabId && this.htmlFullScreenTabId !== id) {
      this.htmlFullScreenTabId = null;
      if (this.mainWindow && !this.mainWindow.isDestroyed() && this.mainWindow.isFullScreen()) {
        this.mainWindow.setFullScreen(false);
      }
    }
    const previous = this.getTab(this.activeTabId);
    if (previous && previous.id !== id) this.detach(previous);
    this.activeTabId = id;
    if (this.hudActive) this.detach(tab);
    else this.attach(tab);
    this.resizeActiveTab();
    this.emit('tab-activated', this.getTabInfo(tab));
    return true;
  }

  setHudActive(active) {
    const tab = this.getTab(this.activeTabId);
    if (!tab) return false;
    this.hudActive = Boolean(active);
    if (this.hudActive) this.detach(tab);
    else this.attach(tab);
    this.resizeActiveTab();
    return true;
  }

  attach(tab) {
    if (this.authenticated && !tab.attached) {
      this.mainWindow.contentView.addChildView(tab.view);
      tab.attached = true;
    }
  }

  detach(tab) {
    if (tab.attached && this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.contentView.removeChildView(tab.view);
      tab.attached = false;
    }
  }

  setVisible(visible) {
    return this.setHudActive(!visible);
  }

  resizeActiveTab() {
    const tab = this.getTab(this.activeTabId);
    if (!tab || !this.mainWindow || this.mainWindow.isDestroyed()) return;
    const { width, height } = this.mainWindow.getContentBounds();
    if (this.htmlFullScreenTabId === tab.id) {
      tab.view.setBounds({
        x: 0,
        y: 0,
        width: Math.max(0, width),
        height: Math.max(0, height)
      });
      return;
    }
    const left = this.sidebarCollapsed ? 0 : VIEW_LEFT;
    tab.view.setBounds({
      x: left,
      y: VIEW_TOP,
      width: Math.max(0, width - left),
      height: Math.max(0, height - VIEW_TOP)
    });
  }

  closeTab(id) {
    const tab = this.getTab(id);
    if (!tab) return false;
    if (this.htmlFullScreenTabId === id) {
      this.htmlFullScreenTabId = null;
      if (this.mainWindow && !this.mainWindow.isDestroyed() && this.mainWindow.isFullScreen()) {
        this.mainWindow.setFullScreen(false);
      }
    }
    const wasActive = this.activeTabId === id;
    this.tabs.delete(id);
    this.detach(tab);
    tab.view.webContents.close();
    this.emit('tab-closed', { id });
    if (wasActive) {
      this.activeTabId = null;
      const next = this.tabs.values().next().value;
      if (next) this.setActiveTab(next.id);
      else this.createTab('about:blank');
    }
    return true;
  }

  navigate(id, input) {
    if (!this.authenticated) return false;
    const tab = this.getTab(id);
    if (!tab || typeof input !== 'string' || !input.trim()) return false;
    const value = input.trim();
    let target;
    try {
      target = new URL(value.includes('://') ? value : `https://${value}`);
    } catch {
      return false;
    }
    if (!['http:', 'https:'].includes(target.protocol)) return false;
    tab.url = target.href;
    this.recordHistory(tab, target.href);
    this.emit('tab-updated', this.getTabInfo(tab));
    tab.view.webContents.loadURL(target.href).catch((error) => {
      if (!tab.view.webContents.isDestroyed()) {
        this.emit('tab-updated', { ...this.getTabInfo(tab), error: error.message });
      }
    });
    return true;
  }

  goBack(id) {
    if (!this.authenticated) return false;
    const tab = this.getTab(id);
    if (!tab || tab.historyIndex <= 0) return false;
    tab.historyIndex -= 1;
    if (tab.view.webContents.canGoBack()) {
      tab.view.webContents.goBack();
    } else {
      const url = tab.history[tab.historyIndex];
      tab.url = url;
      tab.view.webContents.loadURL(url).catch((error) => {
        if (!tab.view.webContents.isDestroyed()) {
          this.emit('tab-updated', { ...this.getTabInfo(tab), error: error.message });
        }
      });
    }
    this.emit('tab-updated', this.getTabInfo(tab));
    return true;
  }

  goForward(id) {
    if (!this.authenticated) return false;
    const tab = this.getTab(id);
    if (!tab || tab.historyIndex < 0 || tab.historyIndex >= tab.history.length - 1) return false;
    tab.historyIndex += 1;
    if (tab.view.webContents.canGoForward()) {
      tab.view.webContents.goForward();
    } else {
      const url = tab.history[tab.historyIndex];
      tab.url = url;
      tab.view.webContents.loadURL(url).catch((error) => {
        if (!tab.view.webContents.isDestroyed()) {
          this.emit('tab-updated', { ...this.getTabInfo(tab), error: error.message });
        }
      });
    }
    this.emit('tab-updated', this.getTabInfo(tab));
    return true;
  }

  reload(id) {
    if (!this.authenticated) return false;
    const tab = this.getTab(id);
    if (tab) tab.view.webContents.reload();
    return Boolean(tab);
  }

  destroy() {
    for (const tab of this.tabs.values()) {
      if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    }
    this.tabs.clear();
    for (const channel of [
      'tabs-state',
      'tabs-create',
      'tabs-close',
      'tabs-switch',
      'tabs-navigate',
      'tabs-back',
      'tabs-forward',
      'tabs-reload',
      'tabs-hud',
      'tabs-visible',
      'tabs-sidebar-collapsed'
    ]) {
      ipcMain.removeHandler(channel);
    }
  }
}

module.exports = { TabManager };