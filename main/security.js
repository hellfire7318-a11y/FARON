'use strict';

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

function rawFileSystem() {
  try {
    return require('original-fs');
  } catch {
    return fs;
  }
}

const DEBUG_ARG = /^--(inspect|inspect-brk|remote-debugging-port|remote-debugging-pipe)(=|$)/;
const NODE_OPTIONS_INJECTION = /(^|\s)--(require|import|inspect|inspect-brk|loader|experimental-loader)\b/;

const LEAKED_SOURCE = /^(main|preload)\/.+\.js$|^(server|storage)\.js$/;
const ELECTRON_PACKAGE_DIR = path.join('node_modules', 'electron', 'dist');

let installed = false;
let asarVerified = false;

function fail(reason) {
  console.error(`[security] ${reason
}`);
  try {
    const { app } = require('electron');
    if (app.isReady()) app.exit(1);
  } catch {

  }
  process.exit(1);
}

function denyDebugging(app) {
  if (!app.isPackaged) return;

  if (process.env.ELECTRON_RUN_AS_NODE) fail('переменная окружения ELECTRON_RUN_AS_NODE запрещена');
  if (process.env.NODE_OPTIONS && NODE_OPTIONS_INJECTION.test(process.env.NODE_OPTIONS)) {
    fail('в NODE_OPTIONS переданы отладочные или загружающие флаги');
  }

  const args = [...process.execArgv, ...process.argv.slice(1)];
  if (args.some((arg) => DEBUG_ARG.test(arg))) fail('обнаружен отладочный флаг');

  try {
    const inspector = require('node:inspector');
    if (inspector.url()) fail('обнаружен активный inspector');
  } catch {

  }
}

function assertPackagedLayout(app) {
  if (!app.isPackaged) return;
  if (!__dirname.includes('app.asar')) fail('код запущен вне app.asar');
}

function assertElectronOrigin(app) {
  if (!app.isPackaged) return;
  const execPath = String(process.execPath || '').toLowerCase();
  const mainModule = String(require.main?.filename || '').toLowerCase();
  const resources = String(process.resourcesPath || '').toLowerCase();
  if (!execPath || !resources) fail('не удалось определить каталог ресурсов Electron');
  for (const candidate of [execPath, mainModule]) {
    if (candidate.includes(ELECTRON_PACKAGE_DIR)) fail('приложение запущено из node_modules/electron');
  }
}

function verifyAsarIntegrity(app) {
  if (!app.isPackaged || asarVerified) return;
  const asarPath = path.join(process.resourcesPath, 'app.asar');
  const manifestPath = path.join(process.resourcesPath, 'integrity.json');
  if (!fs.existsSync(manifestPath)) return;
  let manifest = null;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    fail(`манифест целостности повреждён: ${error.message
}`);
  }
  if (!manifest || typeof manifest.appAsarSha256 !== 'string') fail('манифест целостности некорректен');
  const actual = crypto.createHash('sha256').update(rawFileSystem().readFileSync(asarPath)).digest('hex');
  if (actual !== manifest.appAsarSha256) fail('контрольная сумма app.asar не совпадает');
  asarVerified = true;
}

function readAsarHeader(asarPath) {
  const buffer = rawFileSystem().readFileSync(asarPath);
  if (buffer.length < 16) throw new Error('app.asar пуст');
  const jsonSize = buffer.readUInt32LE(12);
  if (jsonSize < 2 || buffer.length < 16 + jsonSize) throw new Error('заголовок app.asar некорректен');
  return JSON.parse(buffer.subarray(16, 16 + jsonSize).toString('utf8'));
}

function assertAsarLayout(app) {
  if (!app.isPackaged) return;
  if (!fs.existsSync(path.join(process.resourcesPath, 'integrity.json'))) return;
  const asarPath = path.join(process.resourcesPath, 'app.asar');
  const leaks = [];
  try {
    const header = readAsarHeader(asarPath);
    const walk = (node, prefix) => {
      if (!node || typeof node !== 'object') return;
      if (node.files) {
        for (const [name, child] of Object.entries(node.files)) walk(child, `${prefix
}/${name
}`);
        return;
      }
      if (LEAKED_SOURCE.test(prefix.slice(1))) {
        leaks.push(prefix);
        return;
      }
      if (/\.(jsc|cjs)$/.test(prefix) && !prefix.startsWith('/main/') && !/^\/(server|storage)\.cjs$/.test(prefix)) {
        leaks.push(`${prefix
} (байткод вне app-модулей)`);
        return;
      }

    };
    walk(header, '');
  } catch (error) {
    fail(`не удалось проверить содержимое app.asar: ${error.message
}`);
  }
  if (leaks.length) fail(`в app.asar найдено лишнее: ${leaks.slice(0, 5).join(', ')
}`);
}

function hardenErrorStacks(app) {
  if (!app.isPackaged) return;
  const isLeaky = (file) => typeof file === 'string' && (file.includes('app.asar') || file.includes('node:'));
  Error.prepareStackTrace = (error, frames) => {
    try {
      const lines = frames.map((frame) => {
        const name = frame.getFunctionName() || frame.getMethodName() || '<anonymous>';
        const file = frame.getFileName();
        if (!file || isLeaky(file)) return `    at ${name
}`;
        return `    at ${name
} (${path.basename(file)
}:${frame.getLineNumber() || 0
})`;
      });
      const head = error && error.name ? `${error.name
}: ${error.message
}` : String(error);
      return [head, ...lines].join('\n');
    } catch {
      return String(error);
    }
  };
}

function installWindowGuards(window, app) {
  if (!app.isPackaged) return;
  const contents = window.webContents;

  contents.on('devtools-opened', () => {
    contents.closeDevTools();
    fail('попытка открыть DevTools в релизной сборке');
  });

  contents.on('before-input-event', (event, input) => {
    const key = String(input.key || '').toLowerCase();
    const devtoolsHotkey = key === 'f12' ||
      (input.control && input.shift && ['i', 'j', 'c'].includes(key)) ||
      (input.control && input.alt && ['i', 'j', 'c'].includes(key));
    if (devtoolsHotkey) event.preventDefault();
  });

  contents.on('will-attach-webview', (event) => event.preventDefault());
}

function isMainUiFrame(frame) {
  if (!frame) return false;
  try {
    if (frame.parent !== null) return false;
    return typeof frame.url === 'string' && frame.url.startsWith('file://');
  } catch {

    return false;
  }
}

function installSecurity() {
  if (installed) return;
  installed = true;

  const { app } = require('electron');

  app.enableSandbox();
  denyDebugging(app);
  assertPackagedLayout(app);
  assertElectronOrigin(app);
  hardenErrorStacks(app);

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });

  app.whenReady().then(() => {
    if (!app.isPackaged) return;
    const { Menu } = require('electron');
    Menu.setApplicationMenu(null);
    verifyAsarIntegrity(app);
    assertAsarLayout(app);
  }).catch((error) => fail(`не удалось применить защиту: ${error.message
}`));
}

module.exports = {
  readAsarHeader,
  installSecurity,
  installWindowGuards,
  verifyAsarIntegrity,
  assertAsarLayout,
  isMainUiFrame
};