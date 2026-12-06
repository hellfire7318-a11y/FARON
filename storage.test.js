const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const {
  createPersistentSecret,
  getDefaultDataDirectory,
  getLegacyProductDataDirectory,
  loadStore,
  writeJsonFile
} = require('./storage');

function withTemporaryDirectory(run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'faron-storage-test-'));
  try {
    run(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test('default data directory matches Electron user data on Windows', () => {
  assert.equal(
    getDefaultDataDirectory({ APPDATA: 'C:\\Users\\test\\AppData\\Roaming' }, 'win32', 'C:\\Users\\test'),
    path.join('C:\\Users\\test\\AppData\\Roaming', 'faron-browser', 'data')
  );
});

test('default data directory matches Electron user data on Linux', () => {
  assert.equal(
    getDefaultDataDirectory({ XDG_CONFIG_HOME: '/home/test/.config' }, 'linux', '/home/test'),
    path.join('/home/test/.config', 'faron-browser', 'data')
  );
});

test('legacy Electron data directory resolves to the previous product folder', () => {
  assert.equal(
    getLegacyProductDataDirectory({ APPDATA: 'C:\\Users\\test\\AppData\\Roaming' }, 'win32', 'C:\\Users\\test'),
    path.join('C:\\Users\\test\\AppData\\Roaming', 'faron-os', 'data')
  );
});

test('existing project store migrates without removing the original', () => {
  withTemporaryDirectory((directory) => {
    const legacyPath = path.join(directory, 'project', 'faron-store.json');
    const destination = path.join(directory, 'profile', 'faron-store.json');
    fs.mkdirSync(path.dirname(legacyPath), { recursive: true });
    const legacy = { users: [{ id: '123', username: 'Saved profile' }], supportMessages: [] };
    fs.writeFileSync(legacyPath, JSON.stringify(legacy));

    const loaded = loadStore(destination, legacyPath);

    assert.equal(loaded.users[0].username, 'Saved profile');
    assert.equal(JSON.parse(fs.readFileSync(destination, 'utf8')).users[0].id, '123');
    assert.equal(fs.existsSync(legacyPath), true);
  });
});

test('a newer legacy store merges users and keeps the larger usage count', () => {
  withTemporaryDirectory((directory) => {
    const destination = path.join(directory, 'profile', 'faron-store.json');
    const legacyPath = path.join(directory, 'project', 'faron-store.json');
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.mkdirSync(path.dirname(legacyPath), { recursive: true });
    fs.writeFileSync(destination, JSON.stringify({
      users: [{ id: '1', username: 'Old name', roleOverride: 'moderator' }],
      usage: [['1:2026-11-20', 3]]
    }));
    fs.writeFileSync(legacyPath, JSON.stringify({
      users: [{ id: '1', username: 'New name' }, { id: '2', username: 'Second user' }],
      usage: [['1:2026-11-20', 5]]
    }));
    const future = new Date(Date.now() + 2000);
    fs.utimesSync(legacyPath, future, future);

    const loaded = loadStore(destination, legacyPath);

    assert.deepEqual(loaded.users.map((user) => user.username), ['New name', 'Second user']);
    assert.equal(loaded.users[0].roleOverride, 'moderator');
    assert.equal(loaded.usage[0][1], 5);
  });
});

test('multiple legacy store locations are merged during migration', () => {
  withTemporaryDirectory((directory) => {
    const destination = path.join(directory, 'current', 'faron-store.json');
    const oldProductStore = path.join(directory, 'old-app', 'faron-store.json');
    const projectStore = path.join(directory, 'project', 'faron-store.json');
    for (const filePath of [oldProductStore, projectStore]) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
    }
    fs.writeFileSync(oldProductStore, JSON.stringify({
      users: [{ id: '1', username: 'Old install' }],
      supportMessages: [{ id: 'message-1', createdAt: '2026-01-01T00:00:00.000Z' }]
    }));
    fs.writeFileSync(projectStore, JSON.stringify({
      users: [{ id: '2', username: 'Project install' }],
      supportMessages: [{ id: 'message-2', createdAt: '2026-01-02T00:00:00.000Z' }]
    }));

    const loaded = loadStore(destination, [oldProductStore, projectStore]);

    assert.deepEqual(loaded.users.map((user) => user.id).sort(), ['1', '2']);
    assert.deepEqual(loaded.supportMessages.map((message) => message.id).sort(), ['message-1', 'message-2']);
    assert.equal(loaded.legacyMigrated, true);
  });
});

test('a damaged current store is recovered from the backup', () => {
  withTemporaryDirectory((directory) => {
    const filePath = path.join(directory, 'faron-store.json');
    writeJsonFile(filePath, { users: [{ id: '5', username: 'Backup' }] });
    writeJsonFile(filePath, { users: [{ id: '5', username: 'Backup' }] });
    fs.writeFileSync(filePath, '{invalid');

    const loaded = loadStore(filePath);

    assert.equal(loaded.users[0].username, 'Backup');
    assert.equal(JSON.parse(fs.readFileSync(filePath, 'utf8')).users[0].id, '5');
  });
});

test('session signing secret remains stable across restarts', () => {
  withTemporaryDirectory((directory) => {
    const filePath = path.join(directory, '.session-secret');
    const first = createPersistentSecret(filePath);
    const second = createPersistentSecret(filePath);

    assert.equal(first, second);
    assert.equal(first.length, 96);
  });
});
