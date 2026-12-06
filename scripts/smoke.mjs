import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Дымовой тест собранного приложения: запускает его, подключается по CDP,
 * перезагружает страницу и собирает ошибки JS + проверяет API-сервер.
 *
 *   node scripts/smoke.mjs [путь-к-каталогу-приложения]
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electron = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const appDir = process.argv[2] || path.join(root, 'build', 'secure');
const cdpPort = 9333;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const childEnv = { ...process.env };
delete childEnv.ELECTRON_RUN_AS_NODE;
delete childEnv.NODE_OPTIONS;

const child = spawn(electron, [appDir, `--remote-debugging-port=${cdpPort}`], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: childEnv
});
let processLog = '';
child.stdout.on('data', (chunk) => { processLog += chunk; });
child.stderr.on('data', (chunk) => { processLog += chunk; });

async function firstPageTarget() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const targets = await response.json();
      const page = targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl && target.url.startsWith('file://')) ||
        targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl);
      if (page) return page;
    } catch {
      /* приложение ещё поднимается */
    }
    await sleep(500);
  }
  return null;
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.addEventListener('open', () => resolve(socket), { once: true });
    socket.addEventListener('error', () => reject(new Error('CDP websocket error')), { once: true });
  });
}

async function main() {
  const target = await firstPageTarget();
  if (!target) throw new Error('страница приложения не появилась за 30 секунд');

  const socket = await connect(target.webSocketDebuggerUrl);
  const errors = [];
  const networkLog = [];
  let nextId = 1;
  const send = (method, params = {}) => socket.send(JSON.stringify({ id: nextId++, method, params }));

  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails;
      errors.push(details.exception?.description || details.text);
    }
    // Сетевые 401/403 — это ответы API без входа, а не ошибки кода: только в лог.
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      networkLog.push(message.params.entry.text);
    }
  });

  send('Runtime.enable');
  send('Log.enable');
  send('Page.enable');
  await sleep(500);
  send('Page.reload', { ignoreCache: true });
  await sleep(9000);

  const evaluate = await new Promise((resolve) => {
    const id = nextId++;
    const onMessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id === id) {
        socket.removeEventListener('message', onMessage);
        resolve(message.result?.result?.value);
      }
    };
    socket.addEventListener('message', onMessage);
    socket.send(JSON.stringify({
      id,
      method: 'Runtime.evaluate',
      params: {
        expression: `JSON.stringify({
          ready: document.readyState,
          title: document.title,
          hasBridge: Boolean(window.electron && window.electron.tabs),
          nodes: document.body ? document.body.children.length : 0,
          url: location.href
        })`,
        returnByValue: true
      }
    }));
  });

  let health = null;
  try {
    health = await (await fetch('http://127.0.0.1:3000/api/health')).json();
  } catch (error) {
    health = { error: error.message };
  }

  socket.close();
  console.log('STATE', evaluate);
  console.log('HEALTH', JSON.stringify(health));
  console.log('JS_ERRORS', JSON.stringify(errors, null, 2));
  if (networkLog.length) console.log('NETWORK_LOG', JSON.stringify(networkLog, null, 2));

  if (errors.length) {
    console.error('[smoke] обнаружены ошибки JS');
    process.exitCode = 1;
  }
  if (!health || health.ok !== true) {
    console.error('[smoke] API-сервер не ответил');
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error('[smoke] ошибка:', error.message);
    if (processLog) console.error(processLog.slice(-3000));
    process.exitCode = 1;
  })
  .finally(async () => {
    await sleep(500);
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  });
