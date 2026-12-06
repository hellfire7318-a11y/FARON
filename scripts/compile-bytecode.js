'use strict';

/**
 * Компиляция Node-части приложения в V8-байткод (bytenode).
 * Запускается самим Electron, чтобы байткод совпал с его версией V8.
 *
 *   electron scripts/compile-bytecode.js
 *
 * Пути берутся из переменных окружения FARON_BUILD_ROOT / FARON_BUILD_STAGE.
 */

const path = require('node:path');
const fs = require('node:fs');
const bytenode = require('bytenode');

const root = process.env.FARON_BUILD_ROOT;
const stage = process.env.FARON_BUILD_STAGE;

if (!root || !stage) {
  console.error('FARON_BUILD_ROOT и FARON_BUILD_STAGE обязательны');
  process.exit(1);
}

const targets = [
  'main/index.js',
  'main/tabs.js',
  'main/extensions.js',
  'main/security.js',
  'server.js',
  'storage.js'
];

let compiled = 0;
for (const relative of targets) {
  const source = path.join(root, relative);
  const output = path.join(stage, relative.replace(/\.js$/, '.jsc'));
  if (!fs.existsSync(source)) {
    console.error('нет исходника:', source);
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(output), { recursive: true });
  bytenode.compileFile({ filename: source, output, compileAsModule: true });
  compiled += 1;
  console.log(`  bytecode ${relative} -> ${path.relative(stage, output)} (${fs.statSync(output).size} B)`);
}

console.log(`compiled ${compiled} files with Node ${process.versions.node} / V8 ${process.versions.v8}`);
process.exit(0);
