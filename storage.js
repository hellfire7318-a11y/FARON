const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const STORE_VERSION = 1;
const PRODUCT_NAME = 'faron-browser';

function getDefaultDataDirectory(env = process.env, platform = process.platform, home = os.homedir()) {
  const configuredDirectory = typeof env.FARON_DATA_DIR === 'string'
    ? env.FARON_DATA_DIR.trim()
    : '';
  if (configuredDirectory) return path.resolve(configuredDirectory);

  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.join(appData, PRODUCT_NAME, 'data');
  }
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', PRODUCT_NAME, 'data');
  }
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), PRODUCT_NAME, 'data');
}

function getLegacyProductDataDirectory(env = process.env, platform = process.platform, home = os.homedir()) {
  if (platform === 'win32') {
    return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'faron-os', 'data');
  }
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'faron-os', 'data');
  }
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'faron-os', 'data');
}

function parseJsonFile(filePath) {
  try {
    const value = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Expected a JSON object.');
    }
    return { data: value, modifiedAt: fs.statSync(filePath).mtimeMs };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`Could not read FARON data file "${filePath}": ${error.message}`);
  }
}

function mergeStores(primary, legacy, legacyIsNewer = true) {
  const users = new Map();
  const sources = legacyIsNewer
    ? [[primary, false], [legacy, true]]
    : [[legacy, false], [primary, true]];
  for (const [source, sourceIsNewer] of sources) {
    for (const user of Array.isArray(source.data.users) ? source.data.users : []) {
      if (!user || typeof user.id !== 'string') continue;
      const current = users.get(user.id);
      users.set(user.id, current && !sourceIsNewer ? { ...user, ...current } : { ...current, ...user });
    }
  }

  const messages = new Map();
  for (const source of [primary, legacy]) {
    for (const message of Array.isArray(source.data.supportMessages) ? source.data.supportMessages : []) {
      if (message && typeof message.id === 'string') messages.set(message.id, message);
    }
  }
  const supportMessages = Array.from(messages.values())
    .sort((left, right) => String(left.createdAt).localeCompare(String(right.createdAt)))
    .slice(-2000);

  const usage = new Map();
  for (const source of [primary, legacy]) {
    for (const entry of Array.isArray(source.data.usage) ? source.data.usage : []) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !Number.isInteger(entry[1])) continue;
      usage.set(entry[0], Math.max(usage.get(entry[0]) || 0, entry[1]));
    }
  }

  const sessions = new Map();
  for (const source of [primary, legacy]) {
    for (const entry of Array.isArray(source.data.sessions) ? source.data.sessions : []) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !entry[1] ||
          typeof entry[1].userId !== 'string' || !Number.isFinite(entry[1].expiresAt)) continue;
      sessions.set(entry[0], entry[1]);
    }
  }

  return {
    schemaVersion: STORE_VERSION,
    legacyMigrated: true,
    users: Array.from(users.values()),
    supportMessages,
    usage: Array.from(usage.entries()),
    sessions: Array.from(sessions.entries())
  };
}

function writeJsonFile(filePath, data) {
  const directory = path.dirname(filePath);
  fs.mkdirSync(directory, { recursive: true });

  const backupPath = `${filePath}.bak`;
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  const serialized = `${JSON.stringify({ ...data, schemaVersion: STORE_VERSION })}\n`;
  let descriptor;

  try {
    descriptor = fs.openSync(temporaryPath, 'wx', 0o600);
    fs.writeFileSync(descriptor, serialized, 'utf8');
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;

    if (fs.existsSync(filePath)) {
      if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
      fs.renameSync(filePath, backupPath);
    }

    try {
      fs.renameSync(temporaryPath, filePath);
    } catch (error) {
      if (!fs.existsSync(filePath) && fs.existsSync(backupPath)) {
        fs.renameSync(backupPath, filePath);
      }
      throw error;
    }
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
  }
}

function loadStore(filePath, legacyPaths = []) {
  const backupPath = `${filePath}.bak`;
  let primary = null;
  let backup = null;
  let primaryError = null;
  let backupError = null;

  try {
    primary = parseJsonFile(filePath);
  } catch (error) {
    primaryError = error;
  }
  try {
    backup = parseJsonFile(backupPath);
  } catch (error) {
    backupError = error;
  }

  if (!primary && backup) {
    fs.copyFileSync(backupPath, filePath);
    primary = backup;
  }

  const paths = (Array.isArray(legacyPaths) ? legacyPaths : [legacyPaths])
    .filter((legacyPath) => typeof legacyPath === 'string' &&
      path.resolve(legacyPath) !== path.resolve(filePath));
  const legacyStores = [];
  const legacyErrors = [];
  for (const legacyPath of paths) {
    try {
      const source = parseJsonFile(legacyPath);
      if (source) legacyStores.push(source);
    } catch (error) {
      legacyErrors.push(error);
    }
  }

  let legacy = null;
  for (const source of legacyStores) {
    legacy = legacy
      ? {
          data: mergeStores(legacy, source, source.modifiedAt >= legacy.modifiedAt),
          modifiedAt: Math.max(legacy.modifiedAt, source.modifiedAt)
        }
      : source;
  }
  if (legacyErrors.length) {
    for (const error of legacyErrors) console.warn(error.message);
  }

  if (!primary && legacy) {
    const migrated = { ...legacy.data, schemaVersion: STORE_VERSION, legacyMigrated: true };
    writeJsonFile(filePath, migrated);
    return migrated;
  }

  if (!primary && (primaryError || backupError) && !legacy) {
    throw new Error([
      primaryError && primaryError.message,
      backupError && backupError.message,
      ...legacyErrors.map((error) => error.message)
    ].filter(Boolean).join('; '));
  }

  if (!primary && !legacy) return {};
  if (primary && primary.data.legacyMigrated !== true && legacy) {
    const merged = mergeStores(primary, legacy, legacy.modifiedAt >= primary.modifiedAt);
    writeJsonFile(filePath, merged);
    return merged;
  }
  return primary ? primary.data : {};
}

function createPersistentSecret(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  try {
    const existing = fs.readFileSync(filePath, 'utf8').trim();
    if (existing.length >= 64) return existing;
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error(`Could not read FARON session secret: ${error.message}`);
  }

  const secret = require('node:crypto').randomBytes(48).toString('hex');
  try {
    fs.writeFileSync(filePath, `${secret}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    return secret;
  } catch (error) {
    if (error.code !== 'EEXIST') throw new Error(`Could not create FARON session secret: ${error.message}`);
    const existing = fs.readFileSync(filePath, 'utf8').trim();
    if (existing.length < 64) throw new Error('The saved FARON session secret is invalid.');
    return existing;
  }
}

module.exports = {
  createPersistentSecret,
  getDefaultDataDirectory,
  getLegacyProductDataDirectory,
  loadStore,
  mergeStores,
  writeJsonFile
};
