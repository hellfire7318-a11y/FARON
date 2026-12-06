import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

/**
 * После electron-builder: считаем SHA-256 app.asar и кладём integrity.json
 * в resources рядом с asar. Приложение сверяет его при старте.
 *
 *   node scripts/post-pack.mjs [каталог сборки]
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const searchRoot = path.resolve(process.argv[2] || path.join(root, 'build', 'secure', 'dist'));

function findAsar(dir) {
  if (!fs.existsSync(dir)) return [];
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...findAsar(full));
    else if (entry.name === 'app.asar') found.push(full);
  }
  return found;
}

const asars = findAsar(searchRoot);
if (!asars.length) {
  console.error(`[post-pack] app.asar не найден в ${searchRoot}`);
  process.exit(1);
}

for (const asarPath of asars) {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(asarPath)).digest('hex');
  const manifestPath = path.join(path.dirname(asarPath), 'integrity.json');
  fs.writeFileSync(manifestPath, JSON.stringify({
    appAsarSha256: hash,
    createdAt: new Date().toISOString()
  }, null, 2));
  console.log(`[post-pack] ${path.relative(root, manifestPath)} -> ${hash.slice(0, 16)}…`);
}
