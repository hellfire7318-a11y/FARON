const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { isMainUiFrame, readAsarHeader } = require('./security');

function frame({ parent, url }) {
  return { parent, url };
}

test('IPC разрешён только главному фрейму со схемой file:', () => {
  const mainFrame = frame({ parent: null, url: 'file:///C:/app/renderer/index.html' });
  assert.equal(isMainUiFrame(mainFrame), true);
});

test('IPC запрещён подфрейму, даже если он тоже file://', () => {
  const mainFrame = frame({ parent: null, url: 'file:///C:/app/renderer/index.html' });
  const child = frame({ parent: mainFrame, url: 'file:///C:/app/renderer/index.html' });
  assert.equal(isMainUiFrame(child), false);
});

test('IPC запрещён фрейму без file:// (data:, https:, пустой)', () => {
  for (const url of ['data:text/html,<script></script>', 'https://example.com/', '', undefined]) {
    assert.equal(isMainUiFrame(frame({ parent: null, url })), false);
  }
});

test('IPC запрещён при отсутствии рамки или при исключении из API', () => {
  assert.equal(isMainUiFrame(undefined), false);
  assert.equal(isMainUiFrame(null), false);
  const throwing = {
    get parent() {
      throw new Error('frame destroyed');
    }
  };
  assert.equal(isMainUiFrame(throwing), false);
});

test('заголовок asar читается по правильному смещению', (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'faron-asar-test-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const header = JSON.stringify({ files: { 'main': { files: { 'index.jsc': { size: 10 } } } } });
  const headerBuffer = Buffer.from(header, 'utf8');
  const prelude = Buffer.alloc(16);
  prelude.writeUInt32LE(4, 0);
  prelude.writeUInt32LE(8 + headerBuffer.length, 4);
  prelude.writeUInt32LE(headerBuffer.length, 8);
  prelude.writeUInt32LE(headerBuffer.length, 12);
  const asarPath = path.join(directory, 'app.asar');
  fs.writeFileSync(asarPath, Buffer.concat([prelude, headerBuffer, Buffer.alloc(8)]));

  const parsed = readAsarHeader(asarPath);
  assert.equal(parsed.files.main.files['index.jsc'].size, 10);
});

test('внутри app.asar главный фрейм считается доверенным', () => {
  const mainFrame = frame({ parent: null, url: 'file:///C:/Users/user/AppData/Local/faron/app.asar/renderer/index.html' });
  assert.equal(isMainUiFrame(mainFrame), true);
});
