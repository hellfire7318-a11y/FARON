const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { ExtensionManager } = require('./extensions');

class TestExtensionSession {
  constructor() {
    this.extensions = [];
  }

  async loadExtension(extensionDirectory, options) {
    assert.equal(options.allowFileAccess, false);
    const manifest = JSON.parse(fs.readFileSync(path.join(extensionDirectory, 'manifest.json'), 'utf8'));
    const extension = {
      id: 'a'.repeat(32),
      name: manifest.name,
      version: manifest.version
    };
    this.extensions.push(extension);
    return extension;
  }

  getAllExtensions() {
    return this.extensions;
  }

  removeExtension(extensionId) {
    this.extensions = this.extensions.filter((extension) => extension.id !== extensionId);
  }
}

function createExtensionDirectory(directory, manifest = {
  manifest_version: 3,
  name: 'Test extension',
  version: '1.0.0',
  permissions: ['storage']
}) {
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(directory, 'worker.js'), 'chrome.runtime.onInstalled.addListener(() => {});');
}

function createZip(entries) {
  const checksum = (data) => {
    let crc = 0xffffffff;
    for (const byte of data) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) {
        crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
      }
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  let offset = 0;
  const localEntries = [];
  const directoryEntries = [];
  for (const [fileName, content] of entries) {
    const name = Buffer.from(fileName);
    const data = Buffer.from(content);
    const crc = checksum(data);
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(name.length, 26);
    localEntries.push(localHeader, name, data);

    const directoryHeader = Buffer.alloc(46);
    directoryHeader.writeUInt32LE(0x02014b50, 0);
    directoryHeader.writeUInt16LE(20, 4);
    directoryHeader.writeUInt16LE(20, 6);
    directoryHeader.writeUInt32LE(crc, 16);
    directoryHeader.writeUInt32LE(data.length, 20);
    directoryHeader.writeUInt32LE(data.length, 24);
    directoryHeader.writeUInt16LE(name.length, 28);
    directoryHeader.writeUInt32LE(offset, 42);
    directoryEntries.push(directoryHeader, name);
    offset += localHeader.length + name.length + data.length;
  }
  const directory = Buffer.concat(directoryEntries);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localEntries, directory, end]);
}

test('extensions require explicit confirmation and persist across restarts', async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'faron-extensions-test-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const source = path.join(directory, 'source');
  const userData = path.join(directory, 'user-data');
  createExtensionDirectory(source);

  const session = new TestExtensionSession();
  const manager = new ExtensionManager(session, userData);
  const result = await manager.install(source, async (extension) => {
    assert.equal(extension.name, 'Test extension');
    assert.deepEqual(extension.permissions, ['storage']);
    return true;
  });
  assert.equal(result.cancelled, false);
  assert.equal(manager.list()[0].name, 'Test extension');

  const restoredSession = new TestExtensionSession();
  const restoredManager = new ExtensionManager(restoredSession, userData);
  await restoredManager.loadSaved();
  assert.equal(restoredManager.list()[0].name, 'Test extension');
  assert.equal(restoredManager.remove(result.extension.id), true);
  assert.deepEqual(restoredManager.list(), []);
});

test('ZIP extension packages install from a single top-level folder', async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'faron-extensions-test-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const archivePath = path.join(directory, 'extension.zip');
  const manifest = JSON.stringify({
    manifest_version: 3,
    name: 'ZIP extension',
    version: '1.0.0'
  });
  fs.writeFileSync(archivePath, createZip([
    ['extension/manifest.json', manifest],
    ['extension/worker.js', 'chrome.runtime.onInstalled.addListener(() => {});']
  ]));
  const manager = new ExtensionManager(
    new TestExtensionSession(),
    path.join(directory, 'user-data')
  );
  const result = await manager.install(archivePath, async () => true);
  assert.equal(result.extension.name, 'ZIP extension');
  assert.equal(manager.list().length, 1);
});

test('ZIP extension packages cannot write outside their staging folder', async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'faron-extensions-test-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const archivePath = path.join(directory, 'unsafe.zip');
  fs.writeFileSync(archivePath, createZip([
    ['../outside/manifest.json', JSON.stringify({
      manifest_version: 3,
      name: 'Unsafe extension',
      version: '1.0.0'
    })]
  ]));
  const manager = new ExtensionManager(
    new TestExtensionSession(),
    path.join(directory, 'user-data')
  );
  await assert.rejects(manager.install(archivePath, async () => true), /недопустимый путь|invalid relative path/i);
  assert.equal(fs.existsSync(path.join(directory, 'outside')), false);
  assert.deepEqual(manager.list(), []);
});

test('extensions cannot carry bytecode or native binaries', async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'faron-extensions-test-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const source = path.join(directory, 'source');
  createExtensionDirectory(source);
  fs.writeFileSync(path.join(source, 'payload.jsc'), Buffer.from([0x01, 0x46, 0x56, 0x38]));
  const manager = new ExtensionManager(
    new TestExtensionSession(),
    path.join(directory, 'user-data')
  );
  await assert.rejects(manager.install(source, async () => true), /недопустимые для установки/);

  const archivePath = path.join(directory, 'bytecode.zip');
  fs.writeFileSync(archivePath, createZip([
    ['extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      name: 'Bytecode extension',
      version: '1.0.0'
    })],
    ['extension/main.jsc', 'junk']
  ]));
  await assert.rejects(manager.install(archivePath, async () => true), /недопустимые для установки/);
  assert.deepEqual(manager.list(), []);
});

test('cancelled or invalid extensions are not installed', async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'faron-extensions-test-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const source = path.join(directory, 'source');
  createExtensionDirectory(source);

  const session = new TestExtensionSession();
  const manager = new ExtensionManager(session, path.join(directory, 'user-data'));
  const result = await manager.install(source, async () => false);
  assert.equal(result.cancelled, true);
  assert.deepEqual(manager.list(), []);

  const invalidSource = path.join(directory, 'invalid');
  createExtensionDirectory(invalidSource, {
    manifest_version: 1,
    name: 'Unsupported extension',
    version: '1.0.0'
  });
  await assert.rejects(manager.install(invalidSource, async () => true), /manifest_version/);
  assert.deepEqual(manager.list(), []);
});
