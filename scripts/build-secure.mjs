import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';
import JavaScriptObfuscator from 'javascript-obfuscator';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stage = path.join(root, 'build', 'secure');
const fast = process.env.FARON_SECURE_FAST === '1';

const log = (message) => console.log(`[secure] ${message}`);

/** Electron должен запускаться как приложение, а не как Node (в окружении бывает ELECTRON_RUN_AS_NODE). */
function cleanEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  return env;
}

/**
 * Windows любит держать handle на файлах из ещё не завершившихся процессов
 * (Electron, AV-сканер). Если каталог удалить не вышло — не валим сборку, а
 * переoptimизовываем файлы по одному там, где получится, и пишем поверх.
 */
async function rimraf(target) {
  try {
    await fsp.rm(target, { recursive: true, force: true });
  } catch (error) {
    console.warn(`[secure] предупреждение: не удалось полностью удалить ${target} (${error.code}). Продолжаю.`);
  }
}

function electronBinary() {
  const candidate = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
  return fs.existsSync(candidate) ? candidate : null;
}

const RENDERER_OPTIONS = {
  target: 'browser',
  compact: true,
  simplify: true,
  identifierNamesGenerator: 'hexadecimal',
  renameGlobals: false,
  stringArray: true,
  stringArrayThreshold: 0.8,
  stringArrayEncoding: ['base64'],
  stringArrayRotate: true,
  stringArrayShuffle: true,
  splitStrings: true,
  splitStringsChunkLength: 6,
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.3,
  deadCodeInjection: true,
  deadCodeInjectionThreshold: 0.1,
  numbersToExpressions: true,
  transformObjectKeys: true,
  selfDefending: true,
  debugProtection: false,
  disableConsoleOutput: false,
  unicodeEscapeSequence: false,
  sourceMap: false,
  seed: 1337
};

const PRELOAD_OPTIONS = {
  ...RENDERER_OPTIONS,
  stringArrayThreshold: 0.6,
  controlFlowFlattening: false,
  deadCodeInjection: false,
  splitStrings: false,
  transformObjectKeys: false
};

async function obfuscate(code, options) {
  if (fast) return code;
  return JavaScriptObfuscator.obfuscate(code, options).getObfuscatedCode();
}

async function buildRenderer() {
  const source = await fsp.readFile(path.join(root, 'renderer', 'ui.js'), 'utf8');
  const minified = fast ? source : (await transform(source, { minify: true, target: 'chrome120' })).code;
  const obfuscated = await obfuscate(minified, RENDERER_OPTIONS);
  await fsp.mkdir(path.join(stage, 'renderer'), { recursive: true });
  await fsp.writeFile(path.join(stage, 'renderer', 'ui.js'), obfuscated);
  await fsp.copyFile(path.join(root, 'renderer', 'index.html'), path.join(stage, 'renderer', 'index.html'));
  log(`renderer/ui.js: ${(source.length / 1024).toFixed(0)} КБ -> ${(obfuscated.length / 1024).toFixed(0)} КБ`);
}

async function buildPreload() {
  const source = await fsp.readFile(path.join(root, 'preload', 'index.js'), 'utf8');
  const obfuscated = await obfuscate(source, PRELOAD_OPTIONS);
  await fsp.mkdir(path.join(stage, 'preload'), { recursive: true });
  await fsp.writeFile(path.join(stage, 'preload', 'index.js'), obfuscated);
  await fsp.copyFile(path.join(root, 'preload', 'empty.js'), path.join(stage, 'preload', 'empty.js'));
  log('preload/index.js обфусцирован');
}

function compileBytecode() {
  const electron = electronBinary();
  if (!electron) throw new Error('electron.exe не найден в node_modules/electron/dist');
  const script = path.join(root, 'scripts', 'compile-bytecode.js');
  const result = spawnSync(electron, [script], {
    cwd: root,
    env: cleanEnv({ FARON_BUILD_ROOT: root, FARON_BUILD_STAGE: stage }),
    encoding: 'utf8',
    stdio: 'pipe'
  });
  const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
  if (result.status !== 0) {
    throw new Error(`компиляция байткода не удалась:\n${output}`);
  }
  for (const line of output.split(/\r?\n/)) {
    if (line.trim()) log(line.replace(/^\s+/, ''));
  }
}

const STUBS = [
  'main/index.js',
  'main/tabs.js',
  'main/extensions.js',
  'main/security.js',
  'server.js',
  'storage.js'
];

/**
 * Ни один исходник из корня не должен попасть в staging. Раньше compileBytecode
 * писал только `.jsc`, а маска `main` целиком из корневого пакета затягивала
 * и `.js` — с восстановимым кодом рядом с байткодом.
 * Заглушки пишутся в `.cjs` и подключаются через `main` пакета: `.js` в
 * релизе не бывает вообще.
 */
function stubFor(relative) {
  const target = relative.replace(/\.js$/, '.jsc');
  const base = path.basename(target);
  return `'use strict';\nrequire('bytenode');\nmodule.exports = require('./${base}');\n`;
}

async function writeStubs() {
  for (const relative of STUBS) {
    const file = path.join(stage, relative.replace(/\.js$/, '.cjs'));
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, stubFor(relative));
  }
  log(`заглушки для ${STUBS.length} модулей записаны (.cjs)`);
}

async function assertNoSources() {
  const offenders = [];
  const walk = async (dir) => {
    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
        await walk(full);
      } else if (/\.js$/.test(entry.name)) {
        const relative = path.relative(stage, full).split(path.sep).join('/');
        // `preload/index.js` писался на шаге buildPreload как обфусцированный.
        const allowed = relative === 'renderer/ui.js' ||
          relative === 'preload/index.js' ||
          relative === 'preload/empty.js';
        if (!allowed) offenders.push(relative);
      }
    }
  };
  await walk(stage);
  if (offenders.length) {
    throw new Error(`в staging остались исходники: ${offenders.join(', ')}`);
  }
  log('в staging нет .js кроме обфусцированных renderer/preload');
}

async function writePackageJson() {
  const pkg = JSON.parse(await fsp.readFile(path.join(root, 'package.json'), 'utf8'));
  const dependencies = { ...pkg.dependencies };
  dependencies.bytenode = pkg.devDependencies?.bytenode || '^2.1.0';

  const staged = {
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    main: 'main/index.cjs',
    private: true,
    dependencies,
    devDependencies: {
      electron: pkg.devDependencies?.electron,
      'electron-builder': pkg.devDependencies?.['electron-builder']
    },
    build: {
      ...pkg.build,
      // Только байткод и обфусцированные файлы. Исходники в asar не попадают.
      files: [
        'main/**/*.jsc',
        'main/**/*.cjs',
        'preload/**/*',
        'renderer/**/*',
        'server.jsc',
        'storage.jsc',
        'server.cjs',
        'package.json',
        '!**/*.test.js',
        '!**/.env',
        '!**/.env.*',
        '!**/data/**'
      ]
    }
  };
  await fsp.writeFile(path.join(stage, 'package.json'), JSON.stringify(staged, null, 2));
  log('package.json собран');
}

async function linkModules() {
  const from = path.join(root, 'node_modules');
  const to = path.join(stage, 'node_modules');
  try {
    await fsp.unlink(to);
  } catch {
    /* нет — и хорошо */
  }
  await fsp.symlink(from, to, 'junction');
  log('node_modules -> junction на корневой каталог');
}

async function copyHooks() {
  await fsp.mkdir(path.join(stage, 'scripts'), { recursive: true });
  await fsp.copyFile(path.join(root, 'scripts', 'after-pack.cjs'), path.join(stage, 'scripts', 'after-pack.cjs'));
}

async function main() {
  log(`корень: ${root}`);
  log(`staging: ${stage}${fast ? ' (FAST: без обфускации)' : ''}`);
  await rimraf(stage);
  await fsp.mkdir(stage, { recursive: true });

  await buildRenderer();
  await buildPreload();
  compileBytecode();
  await writeStubs();
  await assertNoSources();
  await fsp.copyFile(path.join(root, ".env.example"), path.join(stage, ".env.example")).catch(() => {});
  await writePackageJson();
  await linkModules();

  const sizes = await fsp.readdir(stage, { withFileTypes: true });
  log(`готово: ${sizes.map((entry) => entry.name).join(', ')}`);
  log('дальше: electron-builder --projectDir build/secure --dir');
}

main().catch((error) => {
  console.error('[secure] ошибка:', error.message);
  process.exit(1);
});
