const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const yauzl = require('yauzl');

const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 100 * 1024 * 1024;
const MAX_FILE_COUNT = 5000;
const MAX_MANIFEST_BYTES = 1024 * 1024;

function getArchiveEntryPath(rootDirectory, fileName) {
  const normalizedName = fileName.replace(/\\/g, '/');
  const directoryEntry = normalizedName.endsWith('/');
  const segments = normalizedName.split('/');
  if (directoryEntry) segments.pop();
  if (!segments.length || path.posix.isAbsolute(normalizedName) ||
      /^[a-z]:/i.test(normalizedName) ||
      segments.some((segment) => !segment || segment === '.' || segment === '..' ||
        /[<>:"|?*]/.test(segment) || /[. ]$/.test(segment) ||
        /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment))) {
    throw new Error('ZIP-архив содержит недопустимый путь.');
  }
  const destination = path.resolve(rootDirectory, ...segments);
  const relativePath = path.relative(rootDirectory, destination);
  if (path.isAbsolute(relativePath) || relativePath.startsWith('..')) {
    throw new Error('ZIP-архив содержит недопустимый путь.');
  }
  return { destination, directoryEntry };
}

function isUnsupportedZipFileType(entry) {
  const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
  return unixMode !== 0 && unixMode !== 0o100000 && unixMode !== 0o040000;
}

/**
 * Папка расширений — единственное место, куда попадают чужие файлы. Модуль
 * приложения туда не грузится никогда, но V8-байткод (.jsc) рядом с кодом —
 * готовый вектор подмены, а .node — исполняемый код в процессе main без
 * проверки целостности asar. Поэтому такие файлы в расширениях запрещены.
 */
const FORBIDDEN_EXTENSION_FILE = /\.(?:jsc|node|dll|exe|msi|bat|cmd|ps1|vbs|scr|cpl|asar)$/i;

function assertAllowedExtensionEntry(fileName) {
  const normalized = String(fileName || '').replace(/\\/g, '/');
  const segments = normalized.split('/').filter(Boolean);
  const last = segments[segments.length - 1] || '';
  if (FORBIDDEN_EXTENSION_FILE.test(last)) {
    throw new Error('Расширение содержит файлы, недопустимые для установки.');
  }
}

function assertAllowedExtensionTree(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (FORBIDDEN_EXTENSION_FILE.test(entry.name)) {
      throw new Error('Расширение содержит файлы, недопустимые для установки.');
    }
    if (entry.isDirectory()) assertAllowedExtensionTree(full);
  }
}

function inspectDirectory(directory) {
  assertAllowedExtensionTree(directory);
  const rootStat = fs.lstatSync(directory);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw new Error('Папка расширения имеет недопустимый формат.');
  }
  let bytes = 0;
  let fileCount = 0;
  const visit = (currentDirectory) => {
    for (const entry of fs.readdirSync(currentDirectory, { withFileTypes: true })) {
      const entryPath = path.join(currentDirectory, entry.name);
      const entryStat = fs.lstatSync(entryPath);
      if (entryStat.isSymbolicLink()) {
        throw new Error('Расширение не должно содержать символические ссылки.');
      }
      if (entryStat.isDirectory()) {
        visit(entryPath);
      } else if (entryStat.isFile()) {
        fileCount += 1;
        bytes += entryStat.size;
        if (fileCount > MAX_FILE_COUNT || bytes > MAX_EXTRACTED_BYTES) {
          throw new Error('Расширение превышает допустимый размер или содержит слишком много файлов.');
        }
      } else {
        throw new Error('Расширение содержит неподдерживаемый тип файла.');
      }
    }
  };
  visit(directory);
}

function readExtensionManifest(directory) {
  inspectDirectory(directory);
  const manifestPath = path.join(directory, 'manifest.json');
  const manifestStat = fs.lstatSync(manifestPath);
  if (!manifestStat.isFile() || manifestStat.isSymbolicLink() ||
      manifestStat.size > MAX_MANIFEST_BYTES) {
    throw new Error('В расширении отсутствует корректный manifest.json.');
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    throw new Error(`Не удалось прочитать manifest.json: ${error.message}`);
  }
  if (!manifest || typeof manifest !== 'object' ||
      ![2, 3].includes(manifest.manifest_version) ||
      typeof manifest.name !== 'string' || !manifest.name.trim() ||
      typeof manifest.version !== 'string' || !manifest.version.trim()) {
    throw new Error('Поддерживаются только расширения Chrome/Chromium с корректным manifest_version, name и version.');
  }
  const permissions = [
    ...(Array.isArray(manifest.permissions) ? manifest.permissions : []),
    ...(Array.isArray(manifest.optional_permissions) ? manifest.optional_permissions : []),
    ...(Array.isArray(manifest.host_permissions) ? manifest.host_permissions : []),
    ...(Array.isArray(manifest.optional_host_permissions) ? manifest.optional_host_permissions : []),
    ...(Array.isArray(manifest.content_scripts)
      ? manifest.content_scripts.flatMap((script) => Array.isArray(script.matches) ? script.matches : [])
      : [])
  ];
  return {
    manifest,
    name: manifest.name.trim().slice(0, 100),
    version: manifest.version.trim().slice(0, 50),
    permissions: [...new Set(permissions.filter((value) => typeof value === 'string')
      .map((value) => value.slice(0, 200)))].slice(0, 30)
  };
}

function inspectZipArchive(archivePath) {
  return new Promise((resolve, reject) => {
    yauzl.open(archivePath, { lazyEntries: true, autoClose: true }, (error, archive) => {
      if (error) {
        reject(error);
        return;
      }
      let totalBytes = 0;
      let fileCount = 0;
      let settled = false;
      const fail = (failure) => {
        if (settled) return;
        settled = true;
        archive.close();
        reject(failure);
      };
      archive.on('error', fail);
      archive.on('entry', (entry) => {
        fileCount += 1;
        totalBytes += entry.uncompressedSize;
        if (fileCount > MAX_FILE_COUNT || totalBytes > MAX_EXTRACTED_BYTES) {
          fail(new Error('ZIP-архив расширения слишком большой.'));
          return;
        }
        try {
          getArchiveEntryPath(path.dirname(archivePath), entry.fileName);
          assertAllowedExtensionEntry(entry.fileName);
        } catch (failure) {
          fail(failure);
          return;
        }
        if (isUnsupportedZipFileType(entry)) {
          fail(new Error('ZIP-архив содержит ссылки или неподдерживаемые типы файлов.'));
          return;
        }
        archive.readEntry();
      });
      archive.on('end', () => {
        if (settled) return;
        settled = true;
        resolve();
      });
      archive.readEntry();
    });
  });
}

function extractZipSafely(archivePath, targetDirectory) {
  return new Promise((resolve, reject) => {
    yauzl.open(archivePath, { lazyEntries: true, autoClose: false }, (error, archive) => {
      if (error) {
        reject(error);
        return;
      }
      let settled = false;
      const fail = (failure) => {
        if (settled) return;
        settled = true;
        archive.close();
        reject(failure);
      };
      archive.on('error', fail);
      archive.on('entry', (entry) => {
        let destination;
        let directoryEntry;
        try {
          ({ destination, directoryEntry } = getArchiveEntryPath(targetDirectory, entry.fileName));
          assertAllowedExtensionEntry(entry.fileName);
          if (isUnsupportedZipFileType(entry)) {
            throw new Error('ZIP-архив содержит ссылки или неподдерживаемые типы файлов.');
          }
          if (((entry.externalFileAttributes >>> 16) & 0o170000) === 0o040000) {
            directoryEntry = true;
          }
          if (directoryEntry) {
            fs.mkdirSync(destination, { recursive: true });
            archive.readEntry();
            return;
          }
          fs.mkdirSync(path.dirname(destination), { recursive: true });
          archive.openReadStream(entry, (streamError, readStream) => {
            if (streamError) {
              fail(streamError);
              return;
            }
            const writeStream = fs.createWriteStream(destination, { flags: 'wx', mode: 0o600 });
            pipeline(readStream, writeStream)
              .then(() => archive.readEntry())
              .catch(fail);
          });
        } catch (failure) {
          fail(failure);
        }
      });
      archive.on('end', () => {
        if (settled) return;
        settled = true;
        archive.close();
        resolve();
      });
      archive.readEntry();
    });
  });
}

function findExtensionDirectory(extractionDirectory) {
  if (fs.existsSync(path.join(extractionDirectory, 'manifest.json'))) return extractionDirectory;
  const candidates = fs.readdirSync(extractionDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(extractionDirectory, entry.name))
    .filter((directory) => fs.existsSync(path.join(directory, 'manifest.json')));
  if (candidates.length !== 1) {
    throw new Error('В ZIP-архиве не найдена одна папка расширения с manifest.json.');
  }
  return candidates[0];
}

class ExtensionManager {
  constructor(extensionSession, userDataDirectory) {
    this.extensionSession = extensionSession;
    this.rootDirectory = path.join(userDataDirectory, 'extensions');
    this.registryPath = path.join(this.rootDirectory, 'installed.json');
  }

  readRegistry() {
    if (!fs.existsSync(this.registryPath)) return [];
    const records = JSON.parse(fs.readFileSync(this.registryPath, 'utf8'));
    if (!Array.isArray(records) || records.some((record) =>
      !record || typeof record.id !== 'string' ||
      typeof record.directory !== 'string' ||
      !/^extension-[a-f0-9-]+$/i.test(record.directory)
    )) {
      throw new Error('Файл списка расширений повреждён.');
    }
    return records;
  }

  saveRegistry(records) {
    fs.mkdirSync(this.rootDirectory, { recursive: true });
    const temporaryPath = `${this.registryPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporaryPath, JSON.stringify(records, null, 2), {
        flag: 'wx',
        mode: 0o600
      });
      fs.renameSync(temporaryPath, this.registryPath);
    } finally {
      if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    }
  }

  async loadSaved() {
    fs.mkdirSync(this.rootDirectory, { recursive: true });
    let records;
    try {
      records = this.readRegistry();
    } catch (error) {
      console.error('Could not read installed extensions:', error.message);
      return;
    }
    for (const record of records) {
      const extensionDirectory = path.resolve(this.rootDirectory, record.directory);
      if (path.dirname(extensionDirectory) !== this.rootDirectory ||
          !fs.existsSync(extensionDirectory)) {
        console.warn(`Skipping unavailable extension ${record.id}.`);
        continue;
      }
      try {
        const extension = await this.extensionSession.loadExtension(extensionDirectory, {
          allowFileAccess: false
        });
        if (extension.id !== record.id) {
          this.extensionSession.removeExtension(extension.id);
          console.warn(`Extension ID changed for ${record.id}; it was not loaded.`);
        }
      } catch (error) {
        console.warn(`Could not load extension ${record.id}: ${error.message}`);
      }
    }
  }

  list() {
    return this.extensionSession.getAllExtensions().map(({ id, name, version }) => ({
      id,
      name,
      version
    }));
  }

  async install(sourcePath, confirmInstall) {
    if (typeof sourcePath !== 'string' || !path.isAbsolute(sourcePath) ||
        typeof confirmInstall !== 'function') {
      throw new Error('Не удалось открыть выбранное расширение.');
    }
    fs.mkdirSync(this.rootDirectory, { recursive: true });
    const stagingDirectory = fs.mkdtempSync(path.join(this.rootDirectory, '.pending-'));
    let installedDirectory = null;
    let loadedExtension = null;
    try {
      const sourceStat = fs.lstatSync(sourcePath);
      let extensionSourceDirectory;
      if (sourceStat.isDirectory() && !sourceStat.isSymbolicLink()) {
        extensionSourceDirectory = sourcePath;
      } else if (sourceStat.isFile() && path.extname(sourcePath).toLowerCase() === '.zip') {
        if (sourceStat.size > MAX_ARCHIVE_BYTES) {
          throw new Error('ZIP-архив должен быть меньше 50 МБ.');
        }
        await inspectZipArchive(sourcePath);
        await extractZipSafely(sourcePath, stagingDirectory);
        extensionSourceDirectory = findExtensionDirectory(stagingDirectory);
      } else {
        throw new Error('Выберите папку расширения или ZIP-архив.');
      }

      const extensionInfo = readExtensionManifest(extensionSourceDirectory);
      const confirmed = await confirmInstall({
        name: extensionInfo.name,
        version: extensionInfo.version,
        permissions: extensionInfo.permissions
      });
      if (!confirmed) return { cancelled: true };

      if (this.list().some((extension) => extension.name === extensionInfo.name)) {
        throw new Error('Расширение с таким названием уже установлено.');
      }
      const directoryName = `extension-${crypto.randomUUID()}`;
      installedDirectory = path.join(this.rootDirectory, directoryName);
      fs.cpSync(extensionSourceDirectory, installedDirectory, {
        recursive: true,
        errorOnExist: true,
        filter: (entryPath) => {
          if (fs.lstatSync(entryPath).isSymbolicLink()) {
            throw new Error('Расширение не должно содержать символические ссылки.');
          }
          return true;
        }
      });
      const copiedInfo = readExtensionManifest(installedDirectory);
      if (copiedInfo.name !== extensionInfo.name || copiedInfo.version !== extensionInfo.version) {
        throw new Error('Файлы расширения изменились во время установки.');
      }
      loadedExtension = await this.extensionSession.loadExtension(installedDirectory, {
        allowFileAccess: false
      });
      const record = {
        id: loadedExtension.id,
        directory: directoryName,
        name: loadedExtension.name,
        version: loadedExtension.version
      };
      const records = this.readRegistry();
      if (records.some((item) => item.id === record.id)) {
        this.extensionSession.removeExtension(record.id);
        loadedExtension = null;
        throw new Error('Это расширение уже установлено.');
      }
      this.saveRegistry([...records, record]);
      return { cancelled: false, extension: record };
    } catch (error) {
      if (loadedExtension) this.extensionSession.removeExtension(loadedExtension.id);
      if (installedDirectory && fs.existsSync(installedDirectory)) {
        fs.rmSync(installedDirectory, { recursive: true, force: true });
      }
      throw error;
    } finally {
      fs.rmSync(stagingDirectory, { recursive: true, force: true });
    }
  }

  remove(extensionId) {
    if (typeof extensionId !== 'string') return false;
    const records = this.readRegistry();
    const record = records.find((item) => item.id === extensionId);
    if (!record) return false;
    this.extensionSession.removeExtension(extensionId);
    const extensionDirectory = path.resolve(this.rootDirectory, record.directory);
    if (path.dirname(extensionDirectory) !== this.rootDirectory) {
      throw new Error('Путь установленного расширения некорректен.');
    }
    if (fs.existsSync(extensionDirectory)) {
      fs.rmSync(extensionDirectory, { recursive: true, force: true });
    }
    this.saveRegistry(records.filter((item) => item.id !== extensionId));
    return true;
  }
}

module.exports = {
  ExtensionManager,
  inspectZipArchive,
  readExtensionManifest
};
