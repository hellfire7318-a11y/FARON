const path = require('node:path');
const fs = require('node:fs');
const https = require('node:https');
const http = require('node:http');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, dialog, ipcMain, shell, session, safeStorage } = require('electron');
const { TabManager } = require('./tabs');
const { ExtensionManager } = require('./extensions');
const { AdblockManager } = require('./adblock');
const { installSecurity, installWindowGuards, verifyAsarIntegrity, isMainUiFrame } = require('./security');

installSecurity();

try {
  const cacheDirectory = path.join(app.getPath('userData'), 'Cache');
  fs.mkdirSync(cacheDirectory, { recursive: true });
  app.setPath('cache', cacheDirectory);
  app.commandLine.appendSwitch('disk-cache-dir', cacheDirectory);
} catch (error) {
  console.warn('Could not configure Electron cache directory:', error.message);
}

app.commandLine.appendSwitch('max-connections-per-host', '20');
app.commandLine.appendSwitch('enable-features', 'NetworkService');
app.commandLine.appendSwitch('force-fieldtrials', 'NetworkService/Enabled');

const REMOTE_API_URL = (process.env.FARON_API_URL || '').trim().replace(/\/+$/, '');
const API_BASE = REMOTE_API_URL || 'http://127.0.0.1:3000';
let mainWindow;
let tabManager;
let apiServer;
let extensionManager;
let adblockManager;
const activeDownloads = new Map();

async function getExistingApiHealth() {
  try {
    const response = await fetch('http://127.0.0.1:3000/api/health', {
      signal: AbortSignal.timeout(1500)
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

async function startApiServer() {
  const { startServer } = require('../server');
  const server = startServer();
  try {
    await new Promise((resolve, reject) => {
      const onListening = () => {
        server.removeListener('error', onError);
        resolve();
      };
      const onError = (error) => {
        server.removeListener('listening', onListening);
        reject(error);
      };
      server.once('listening', onListening);
      server.once('error', onError);
    });
  } catch (error) {
    if (error.code === 'EADDRINUSE') {
      const existingApi = await getExistingApiHealth();
      if (existingApi?.service === 'FARON Browser API' && existingApi.apiVersion === 8) {
        console.info('Reusing the FARON Browser API server already running on port 3000.');
        return null;
      }
      if (existingApi?.service?.startsWith('FARON ') && existingApi.service.endsWith(' API')) {
        throw new Error('Обнаружена старая версия FARON API. Остановите старый сервер через Ctrl+C и запустите npm start заново.');
      }
    }
    throw error;
  }

  server.on('error', reportServerError);
  return server;
}

function reportServerError(error) {
  console.error('FARON API server failed:', error);
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const notify = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('server-error', error.message);
  };
  if (mainWindow.webContents.isLoading()) mainWindow.webContents.once('did-finish-load', notify);
  else notify();
}


function compareSemver(left, right) {
  const a = String(left || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const b = String(right || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((a[i] || 0) > (b[i] || 0)) return 1;
    if ((a[i] || 0) < (b[i] || 0)) return -1;
  }
  return 0;
}

async function checkForGitHubUpdates(manual = false, autoInstall = false) {
  try {
    const response = await fetch('https://api.github.com/repos/hellfire7318-a11y/FARON/releases/latest', {
      headers: {
        'User-Agent': 'FARON-Browser-Updater',
        Accept: 'application/vnd.github+json'
      },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) {
      if (manual) {
        await dialog.showMessageBox(mainWindow, {
          type: 'info',
          title: 'Обновления FARON Browser',
          message: 'Пока нет опубликованных релизов на GitHub.'
        });
      }
      return { updateAvailable: false };
    }
    const release = await response.json();
    const latestTag = String(release.tag_name || release.name || '').trim();
    const currentVersion = app.getVersion();
    if (!latestTag || compareSemver(latestTag, currentVersion) <= 0) {
      if (manual) {
        await dialog.showMessageBox(mainWindow, {
          type: 'info',
          title: 'Обновления FARON Browser',
          message: `У вас установлена последняя версия (${currentVersion}).`
        });
      }
      return { updateAvailable: false, currentVersion };
    }

    const asset = Array.isArray(release.assets)
      ? release.assets.find((a) => /\.exe$/i.test(a.name || ''))
      : null;

    if (!autoInstall) {
      const answer = await dialog.showMessageBox(mainWindow, {
        type: 'info',
        title: 'Доступно обновление FARON Browser',
        message: `Найдена новая версия ${latestTag} (текущая: ${currentVersion}).`,
        detail: asset
          ? 'Нажмите «Обновить», чтобы скачать и запустить установщик.'
          : 'Откроется страница релиза на GitHub для скачивания.',
        buttons: ['Обновить', 'Позже'],
        defaultId: 0,
        cancelId: 1
      });

      if (answer.response !== 0) return { updateAvailable: true, latestTag };
    }

    if (!asset || !asset.browser_download_url) {
      await shell.openExternal(release.html_url || 'https://github.com/hellfire7318-a11y/FARON/releases/latest');
      return { updateAvailable: true, latestTag };
    }

    const installerPath = path.join(app.getPath('temp'), asset.name.replace(/[/\\?%*:|"<>]/g, '_'));
    const dlResponse = await fetch(asset.browser_download_url, {
      headers: { 'User-Agent': 'FARON-Browser-Updater' },
      signal: AbortSignal.timeout(120000)
    });
    if (!dlResponse.ok) throw new Error(`HTTP ${dlResponse.status}`);
    const buffer = Buffer.from(await dlResponse.arrayBuffer());
    fs.writeFileSync(installerPath, buffer);
    await shell.openPath(installerPath);
    app.quit();
    return { updateAvailable: true, latestTag, installing: true };
  } catch (error) {
    if (manual) {
      await dialog.showMessageBox(mainWindow, {
        type: 'error',
        title: 'Ошибка проверки обновлений',
        message: error.message
      });
    }
    return { updateAvailable: false, error: error.message };
  }
}

function registerWindowHandlers() {
  const isTrustedUi = (event) => Boolean(
    mainWindow &&
    !mainWindow.isDestroyed() &&
    event.sender === mainWindow.webContents &&
    event.senderFrame === mainWindow.webContents.mainFrame &&
    isMainUiFrame(event.senderFrame)
  );
  ipcMain.on('window-minimize', (event) => {
    if (isTrustedUi(event)) mainWindow?.minimize();
  });
  ipcMain.on('window-maximize', (event) => {
    if (!isTrustedUi(event)) return;
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.on('window-close', (event) => {
    if (isTrustedUi(event)) mainWindow?.close();
  });
  ipcMain.handle('auth-token-get', (event) => {
    if (!isTrustedUi(event)) throw new Error('Untrusted renderer IPC request.');
    const tokenPath = path.join(app.getPath('userData'), 'faron-auth-token');
    const backupPath = `${tokenPath
}.bak`;
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('Системное шифрование недоступно; сохранённый токен входа прочитать нельзя.');
    }
    for (const candidate of [tokenPath, backupPath]) {
      if (!fs.existsSync(candidate)) continue;
      try {
        const encrypted = fs.readFileSync(candidate);
        const token = safeStorage.decryptString(encrypted);
        if (/^[a-f0-9]{64}$/i.test(token)) {
          if (candidate === backupPath) fs.copyFileSync(backupPath, tokenPath);
          return token;
        }
      } catch {
        continue;
      }
    }
    if (fs.existsSync(tokenPath) || fs.existsSync(backupPath)) {
      throw new Error('Не удалось расшифровать сохранённый токен. Выполните вход заново.');
    }
    return null;
  });
  ipcMain.handle('auth-token-set', (event, token) => {
    if (!isTrustedUi(event)) throw new Error('Untrusted renderer IPC request.');
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token)) {
      throw new Error('Некорректный токен входа.');
    }
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('Системное шифрование недоступно; токен входа не был сохранён.');
    }
    const tokenPath = path.join(app.getPath('userData'), 'faron-auth-token');
    const backupPath = `${tokenPath
}.bak`;
    const temporaryPath = `${tokenPath
}.${process.pid
}.${Date.now()
}.tmp`;
    fs.mkdirSync(path.dirname(tokenPath), { recursive: true });
    const encrypted = safeStorage.encryptString(token);
    try {
      fs.writeFileSync(temporaryPath, encrypted, { flag: 'wx', mode: 0o600 });
      if (fs.existsSync(tokenPath)) {
        if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
        fs.renameSync(tokenPath, backupPath);
      }
      fs.renameSync(temporaryPath, tokenPath);
    } catch (error) {
      if (!fs.existsSync(tokenPath) && fs.existsSync(backupPath)) {
        fs.renameSync(backupPath, tokenPath);
      }
      throw error;
    } finally {
      if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    }
    return true;
  });
  ipcMain.on('app-api-base-sync', (event) => {
    if (!isTrustedUi(event)) { event.returnValue = 'http://127.0.0.1:3000'; return; }
    event.returnValue = API_BASE;
  });
  ipcMain.handle('auth-browser-access', async (event, token) => {
    if (!isTrustedUi(event)) throw new Error('Untrusted renderer IPC request.');
    if (token === 'guest') {
      tabManager?.setAuthenticated(true);
      return true;
    }
    if (token === null) {
      tabManager?.setAuthenticated(false);
      return false;
    }
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token)) {
      throw new Error('Некорректный токен входа.');
    }
    const response = await fetch(`${API_BASE}/api/me`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) {
      tabManager?.setAuthenticated(false);
      const payload = await response.json().catch(() => ({}));
      if (response.status === 403 && payload.restriction) return false;
      throw new Error('Для доступа к браузеру войдите через Discord или Google.');
    }
    tabManager?.setAuthenticated(true);
    return true;
  });
  ipcMain.handle('auth-token-clear', (event) => {
    if (!isTrustedUi(event)) throw new Error('Untrusted renderer IPC request.');
    tabManager?.setAuthenticated(false);
    for (const filePath of [
      path.join(app.getPath('userData'), 'faron-auth-token'),
      path.join(app.getPath('userData'), 'faron-auth-token.bak')
    ]) {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
    return true;
  });
  ipcMain.handle('extensions-list', (event) => {
    if (!isTrustedUi(event)) throw new Error('Untrusted renderer IPC request.');
    return extensionManager.list();
  });
  ipcMain.handle('extensions-install', async (event) => {
    if (!isTrustedUi(event)) throw new Error('Untrusted renderer IPC request.');
    const selection = await dialog.showOpenDialog(mainWindow, {
      title: 'Выберите ZIP-архив или папку расширения',
      properties: ['openFile', 'openDirectory'],
      filters: [{ name: 'Расширение Chrome/Chromium', extensions: ['zip'] }]
    });
    if (selection.canceled || !selection.filePaths[0]) return { cancelled: true };
    return extensionManager.install(selection.filePaths[0], async (extension) => {
      const permissions = extension.permissions.length
        ? extension.permissions.join(', ')
        : 'Не запрашивает дополнительных разрешений в manifest.';
      const answer = await dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: 'Подтверждение установки расширения',
        message: `Установить «${extension.name
}» версии ${extension.version
}?`,
        detail: `Запрошенные разрешения: ${permissions
}\n\nРасширение может изменять открытые сайты и читать данные на них. Устанавливайте только доверенные расширения.`,
        buttons: ['Установить', 'Отмена'],
        defaultId: 1,
        cancelId: 1,
        noLink: true
      });
      return answer.response === 0;
    });
  });
  ipcMain.handle('extensions-remove', (event, extensionId) => {
    if (!isTrustedUi(event)) throw new Error('Untrusted renderer IPC request.');
    return extensionManager.remove(extensionId);
  });
  ipcMain.handle('adblock-state', (event, tabId) => {
    if (!isTrustedUi(event)) throw new Error('Untrusted renderer IPC request.');
    return adblockManager.getState(tabId);
  });
  ipcMain.handle('adblock-set-enabled', (event, enabled) => {
    if (!isTrustedUi(event)) throw new Error('Untrusted renderer IPC request.');
    return adblockManager.setEnabled(Boolean(enabled));
  });
  ipcMain.handle('adblock-toggle-site', (event, tabId) => {
    if (!isTrustedUi(event)) throw new Error('Untrusted renderer IPC request.');
    return adblockManager.toggleSite(tabId);
  });
  ipcMain.handle('adblock-update-lists', async (event) => {
    if (!isTrustedUi(event)) throw new Error('Untrusted renderer IPC request.');
    return adblockManager.updateLists();
  });
  ipcMain.handle('downloads-show-in-folder', (event, filePath) => {
    if (!isTrustedUi(event) || !isDownloadedFile(filePath)) return false;
    shell.showItemInFolder(filePath);
    return true;
  });
  ipcMain.handle('downloads-open-file', async (event, filePath) => {
    if (!isTrustedUi(event) || !isDownloadedFile(filePath)) return false;
    const error = await shell.openPath(filePath);
    if (error) throw new Error(error);
    return true;
  });
  ipcMain.handle('app-version', (event) => {
    if (!isTrustedUi(event)) throw new Error('Untrusted renderer IPC request.');
    return app.getVersion();
  });
  ipcMain.handle('app-check-updates', async (event, autoInstall = false) => {
    if (!isTrustedUi(event)) throw new Error('Untrusted renderer IPC request.');
    return checkForGitHubUpdates(!autoInstall, Boolean(autoInstall));
  });
  ipcMain.handle('downloads-cancel', (event, downloadId) => {
    if (!isTrustedUi(event)) return false;
    const entry = activeDownloads.get(downloadId);
    if (!entry) return false;
    entry.cancelled = true;
    for (const req of entry.requests) {
      try { req.destroy(); } catch {}
    }
    try { entry.fileStream?.destroy(); } catch {}
    try { entry.fileHandle?.close(); } catch {}
    if (fs.existsSync(entry.savePath)) {
      try { fs.unlinkSync(entry.savePath); } catch {}
    }
    activeDownloads.delete(downloadId);
    return true;
  });
}

function isDownloadedFile(filePath) {
  if (typeof filePath !== 'string' || !filePath) return false;
  try {
    const downloadDirectory = fs.realpathSync(app.getPath('downloads'));
    const actualPath = fs.realpathSync(filePath);
    const relative = path.relative(downloadDirectory, actualPath);
    return relative !== '' && !relative.startsWith(`..${path.sep
}`) &&
      relative !== '..' && !path.isAbsolute(relative) && fs.statSync(actualPath).isFile();
  } catch {
    return false;
  }
}

function createWindow() {
  const rendererPath = path.join(__dirname, '..', 'renderer', 'index.html');
  const rendererUrl = pathToFileURL(rendererPath).href;
  if (app.isPackaged) {
    const userData = path.resolve(app.getPath('userData')).toLowerCase();
    if (!userData || userData.includes('node_modules')) {
      throw new Error('Некорректный каталог данных приложения.');
    }
  }
  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  mainWindow = new BrowserWindow({
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    width: 1500,
    height: 950,
    minWidth: 950,
    minHeight: 650,
    frame: false,
    backgroundColor: '#020503',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      navigateOnDragDrop: false,
      devTools: !app.isPackaged
    }
  });

  mainWindow.webContents.on('will-prevent-unload', (event) => event.preventDefault());

  installWindowGuards(mainWindow, app);
  tabManager = new TabManager(mainWindow);
  mainWindow.loadFile(rendererPath);

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (event.senderFrame !== mainWindow?.webContents.mainFrame || url !== rendererUrl) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('will-redirect', (event, url) => {
    if (url !== rendererUrl) event.preventDefault();
  });

  mainWindow.webContents.on('will-frame-navigate', (event) => {
    const mainFrame = mainWindow?.webContents.mainFrame;
    if (event.frame && mainFrame && event.frame !== mainFrame) event.preventDefault();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^http:\/\/(localhost|127\.0\.0\.1):3000\/api\/auth\/(discord|google)$/.test(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 720,
          autoHideMenuBar: true,
          webPreferences: {
            preload: path.join(__dirname, '..', 'preload', 'empty.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
            webviewTag: false
          }
        }
      };
    }
    try {
      if (['https:', 'http:'].includes(new URL(url).protocol)) {
        if (tabManager?.authenticated) {
          setImmediate(() => tabManager.createTab(url));
        }
      }
    } catch {
      console.warn('Blocked an invalid external window URL.');
    }
    return { action: 'deny' };
  });

  mainWindow.on('resize', () => tabManager?.resizeActiveTab());
  mainWindow.on('closed', () => {
    tabManager?.destroy();
    tabManager = null;
    mainWindow = null;
  });
}

const httpKeepAliveAgent = new http.Agent({ keepAlive: true, maxSockets: 32 });
const httpsKeepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 32 });

function formatAgent(targetUrl) {
  return targetUrl.startsWith('https:') ? httpsKeepAliveAgent : httpKeepAliveAgent;
}

function getClient(targetUrl) {
  return targetUrl.startsWith('https:') ? https : http;
}

function registerDownloadHandler() {
  session.defaultSession.on('will-download', (event, item) => {
    const url = item.getURL();
    const filename = item.getFilename();
    const downloadId = `${Date.now()
}-${Math.random().toString(16).slice(2)
}`;
    const send = (channel, payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(channel, { id: downloadId, ...payload });
      }
    };

    if (url.startsWith('blob:') || url.startsWith('data:')) {
      send('download-started', {
        filename: filename || 'image',
        url,
        totalBytes: item.getTotalBytes() || 0
      });
      item.on('updated', (_ev, state) => {
        send('download-progress', {
          filename: item.getFilename() || filename || 'image',
          receivedBytes: item.getReceivedBytes() || 0,
          totalBytes: item.getTotalBytes() || 0,
          speedBytesPerSec: 0,
          state: state === 'interrupted' ? 'interrupted' : 'progressing'
        });
      });
      item.once('done', (_ev, state) => {
        send('download-done', {
          filename: item.getFilename() || filename || 'image',
          state,
          path: state === 'completed' ? item.getSavePath() : null
        });
      });
      return;
    }

    event.preventDefault();
    startTurboDownload(url, filename, downloadId);
  });
}

function resolveFinalDownloadInfo(startUrl, entry, maxRedirects = 10) {
  return new Promise((resolve) => {
    let currentUrl = startUrl;
    let redirects = 0;

    const probe = (method) => {
      if (entry.cancelled) return resolve(null);
      const client = getClient(currentUrl);
      const headers = { 'User-Agent': 'FARON-Browser/1.0' };
      if (method === 'GET') headers.Range = 'bytes=0-0';

      const req = client.request(currentUrl, {
        method,
        headers,
        agent: formatAgent(currentUrl)
      });
      entry.requests.add(req);

      req.on('response', (res) => {
        entry.requests.delete(req);
        res.resume();
        if (entry.cancelled) return resolve(null);

        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects < maxRedirects) {
          redirects += 1;
          try {
            currentUrl = new URL(res.headers.location, currentUrl).href;
            return probe('HEAD');
          } catch {
            return resolve({ url: currentUrl, totalBytes: 0, acceptRanges: false, contentType: '' });
          }
        }

        if (method === 'HEAD' && (res.statusCode === 405 || res.statusCode === 403 || res.statusCode === 400)) {
          return probe('GET');
        }

        if (res.statusCode >= 400) {
          return resolve({ url: currentUrl, statusError: res.statusCode, totalBytes: 0, acceptRanges: false, contentType: '' });
        }

        let totalBytes = 0;
        const contentRange = res.headers['content-range'];
        if (contentRange && /\/(\d+)$/.test(contentRange)) {
          totalBytes = parseInt(RegExp.$1, 10) || 0;
        } else {
          totalBytes = parseInt(res.headers['content-length'], 10) || 0;
        }
        const acceptRanges = res.statusCode === 206 || (res.headers['accept-ranges'] || '').toLowerCase().includes('bytes');
        const contentType = res.headers['content-type'] || '';
        resolve({ url: currentUrl, totalBytes, acceptRanges, contentType });
      });

      req.on('error', () => {
        entry.requests.delete(req);
        if (method === 'HEAD') return probe('GET');
        resolve({ url: currentUrl, totalBytes: 0, acceptRanges: false, contentType: '' });
      });

      req.setTimeout(8000, () => {
        req.destroy();
      });
      req.end();
    };

    probe('HEAD');
  });
}

async function startTurboDownload(url, filename, downloadId) {
  const send = (channel, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(channel, { id: downloadId, ...payload });
    }
  };

  const safeName = filename.replace(/[/\\?%*:|"<>]/g, '_') || `download-${downloadId
}`;
  let savePath = path.join(app.getPath('downloads'), safeName);
  let counter = 1;
  const ext = path.extname(safeName);
  const base = path.basename(safeName, ext);
  while (fs.existsSync(savePath)) {
    savePath = path.join(app.getPath('downloads'), `${base
} (${counter
})${ext
}`);
    counter += 1;
  }

  const entry = {
    savePath,
    requests: new Set(),
    fileStream: null,
    fileHandle: null,
    cancelled: false
  };
  activeDownloads.set(downloadId, entry);

  send('download-started', {
    filename: path.basename(savePath),
    url,
    totalBytes: 0
  });

  const info = await resolveFinalDownloadInfo(url, entry);
  if (!info || entry.cancelled) return;

  if (info.statusError) {
    send('download-done', { filename: path.basename(savePath), state: 'interrupted', path: null });
    cleanupDownload(downloadId);
    return;
  }

  if (!info.acceptRanges || !info.totalBytes || info.totalBytes < 512 * 1024 || info.contentType.includes('text/html')) {
    singleStreamDownload(info.url, savePath, downloadId, info.totalBytes, send, entry);
    return;
  }

  multiStreamDownload(info.url, savePath, downloadId, info.totalBytes, send, entry);
}

function singleStreamDownload(url, savePath, downloadId, totalBytes, send, entry, redirects = 0) {
  if (entry.cancelled) return;
  const client = getClient(url);
  const req = client.get(url, {
    headers: { 'User-Agent': 'FARON-Browser/1.0' },
    agent: formatAgent(url)
  });
  entry.requests.add(req);
  let received = 0;
  let lastReportAt = 0;
  let lastReportBytes = 0;

  req.on('response', (res) => {
    if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 10) {
      entry.requests.delete(req);
      res.resume();
      try {
        const nextUrl = new URL(res.headers.location, url).href;
        singleStreamDownload(nextUrl, savePath, downloadId, totalBytes, send, entry, redirects + 1);
      } catch {
        send('download-done', { filename: path.basename(savePath), state: 'interrupted', path: null });
        cleanupDownload(downloadId);
      }
      return;
    }

    if (res.statusCode >= 400) {
      req.destroy();
      send('download-done', { filename: path.basename(savePath), state: 'interrupted', path: null });
      cleanupDownload(downloadId);
      return;
    }

    entry.fileStream = fs.createWriteStream(savePath, { highWaterMark: 1024 * 1024 });
    if (!totalBytes) totalBytes = parseInt(res.headers['content-length'], 10) || 0;

    res.on('data', (chunk) => {
      if (entry.cancelled) return;
      received += chunk.length;
      if (!entry.fileStream.write(chunk)) {
        res.pause();
        entry.fileStream.once('drain', () => {
          if (!entry.cancelled) res.resume();
        });
      }
      const now = Date.now();
      if (now - lastReportAt >= 120) {
        const dt = (now - lastReportAt) / 1000 || 0.12;
        const speedBytesPerSec = lastReportAt ? Math.round((received - lastReportBytes) / dt) : 0;
        lastReportAt = now;
        lastReportBytes = received;
        send('download-progress', {
          filename: path.basename(savePath),
          receivedBytes: received,
          totalBytes,
          speedBytesPerSec,
          state: 'progressing'
        });
      }
    });

    res.on('end', () => {
      entry.requests.delete(req);
      if (entry.cancelled) return;
      entry.fileStream.end(() => {
        send('download-done', { filename: path.basename(savePath), state: 'completed', path: savePath });
        cleanupDownload(downloadId);
      });
    });

    res.on('error', () => {
      entry.requests.delete(req);
      if (entry.cancelled) return;
      try { entry.fileStream?.destroy(); } catch {}
      send('download-done', { filename: path.basename(savePath), state: 'interrupted', path: null });
      cleanupDownload(downloadId);
    });
  });

  req.on('error', () => {
    entry.requests.delete(req);
    if (entry.cancelled) return;
    try { entry.fileStream?.destroy(); } catch {}
    send('download-done', { filename: path.basename(savePath), state: 'interrupted', path: null });
    cleanupDownload(downloadId);
  });
}

async function multiStreamDownload(url, savePath, downloadId, totalBytes, send, entry) {
  if (entry.cancelled) return;
  const THREADS = totalBytes >= 16 * 1024 * 1024 ? 12 : 8;
  const chunkSize = Math.ceil(totalBytes / THREADS);

  let fileHandle;
  try {
    fileHandle = await fs.promises.open(savePath, 'w');
    await fileHandle.truncate(totalBytes);
    entry.fileHandle = fileHandle;
  } catch {
    singleStreamDownload(url, savePath, downloadId, totalBytes, send, entry);
    return;
  }

  const client = getClient(url);
  let totalReceived = 0;
  let lastReportAt = Date.now();
  let lastReportBytes = 0;
  let activeThreads = 0;
  let failed = false;

  const progressTimer = setInterval(() => {
    if (entry.cancelled || failed) return;
    const now = Date.now();
    const dt = (now - lastReportAt) / 1000 || 0.15;
    const speedBytesPerSec = Math.round((totalReceived - lastReportBytes) / dt);
    lastReportAt = now;
    lastReportBytes = totalReceived;
    send('download-progress', {
      filename: path.basename(savePath),
      receivedBytes: totalReceived,
      totalBytes,
      speedBytesPerSec,
      state: 'progressing'
    });
  }, 150);

  const abortToSingle = async () => {
    if (failed || entry.cancelled) return;
    failed = true;
    clearInterval(progressTimer);
    for (const r of entry.requests) { try { r.destroy(); } catch {} }
    entry.requests.clear();
    try { await fileHandle.close(); } catch {}
    entry.fileHandle = null;
    singleStreamDownload(url, savePath, downloadId, totalBytes, send, entry);
  };

  for (let i = 0; i < THREADS; i += 1) {
    const start = i * chunkSize;
    const end = Math.min(start + chunkSize - 1, totalBytes - 1);
    if (start > end) continue;
    activeThreads += 1;

    let writePos = start;
    let writeQueue = Promise.resolve();

    const req = client.get(url, {
      headers: {
        Range: `bytes=${start
}-${end
}`,
        'User-Agent': 'FARON-Browser/1.0'
      },
      agent: formatAgent(url)
    });
    entry.requests.add(req);

    req.on('response', (res) => {
      if (res.statusCode !== 206 && res.statusCode !== 200) {
        req.destroy();
        abortToSingle();
        return;
      }
      res.on('data', (chunk) => {
        if (failed || entry.cancelled) return;
        const pos = writePos;
        writePos += chunk.length;
        totalReceived += chunk.length;
        writeQueue = writeQueue.then(() => fileHandle.write(chunk, 0, chunk.length, pos));
      });
      res.on('end', async () => {
        entry.requests.delete(req);
        if (failed || entry.cancelled) return;
        try {
          await writeQueue;
          activeThreads -= 1;
          if (activeThreads === 0) {
            clearInterval(progressTimer);
            await fileHandle.close();
            entry.fileHandle = null;
            send('download-done', { filename: path.basename(savePath), state: 'completed', path: savePath });
            cleanupDownload(downloadId);
          }
        } catch {
          abortToSingle();
        }
      });
      res.on('error', () => {
        entry.requests.delete(req);
        abortToSingle();
      });
    });

    req.on('error', () => {
      entry.requests.delete(req);
      abortToSingle();
    });
  }
}

function cleanupDownload(downloadId) {
  const entry = activeDownloads.get(downloadId);
  if (entry) {
    for (const req of entry.requests) {
      try { req.destroy(); } catch {}
    }
    try { entry.fileHandle?.close(); } catch {}
    activeDownloads.delete(downloadId);
  }
}

function configurePackagedEnvironment() {
  if (!app.isPackaged) return;
  const userDataDirectory = app.getPath('userData');
  const envPath = path.join(userDataDirectory, '.env');
  const templatePath = path.join(process.resourcesPath, 'faron.env.example');
  if (fs.existsSync(templatePath)) {
    fs.mkdirSync(userDataDirectory, { recursive: true });
    const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
    const isPlaceholder = !existing.trim() || /YOUR_|GENERATE_|CHANGEME_/i.test(existing);
    if (isPlaceholder) {
      fs.copyFileSync(templatePath, envPath);
    }
  }
  process.env.FARON_ENV_PATH = envPath;
}

app.whenReady().then(async () => {
  verifyAsarIntegrity(app);
  extensionManager = new ExtensionManager(session.defaultSession, app.getPath('userData'));
  try {
    await extensionManager.loadSaved();
  } catch (error) {
    console.error('Could not restore installed extensions:', error);
  }
  adblockManager = new AdblockManager(session.defaultSession, path.join(app.getPath('userData'), 'adblock'), {
    getMainWindow: () => mainWindow,
    getTab: (id) => tabManager?.getTab(id) || null,
    getTabByWebContentsId: (webContentsId) => tabManager?.getTabByWebContentsId(webContentsId) || null
  });
  adblockManager.init().catch((error) => console.error('FARON AdBlock failed to start:', error));
  registerWindowHandlers();
  registerDownloadHandler();
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  configurePackagedEnvironment();
  if (!process.env.FARON_DATA_DIR) {
    process.env.FARON_DATA_DIR = path.join(app.getPath('userData'), 'data');
  }
  (REMOTE_API_URL ? Promise.resolve(null) : startApiServer())
    .then((server) => {
      apiServer = server;
      createWindow();
      if (app.isPackaged) {
        setTimeout(() => { checkForGitHubUpdates(false); }, 5000);
      }
    })
    .catch((error) => {
      console.error('FARON API server failed:', error);
      createWindow();
      reportServerError(error);
    });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  adblockManager?.dispose();
  for (const id of activeDownloads.keys()) cleanupDownload(id);
  if (apiServer) apiServer.close();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});