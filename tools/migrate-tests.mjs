/* 测试套件导入改写（P0 一次性）
 * 旧套件写死 `../src/hal/db.js` 之类的路径；分层重构后平台模块换了位置。
 * 这里按映射表重写，应用内部路径（apps/**）保持不变。
 *
 * 用法: node nova2/tools/migrate-tests.mjs
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = here;

const MAP = {
  'hal/db.js': 'driver/storage.idb.js',
  'hal/env.js': 'system/sdk/env.js',
  'hal/sound.js': 'driver/audio.web.js',
  'hal/clipboard.js': 'driver/clipboard.web.js',
  'kernel/vfs.js': 'system/services/fs.js',
  'kernel/vfs-model.js': 'kernel/vfs/model.js',
  'kernel/ipc.js': 'kernel/bus.js',
  'kernel/pbkdf2.js': 'kernel/auth.js',
  'ui/utils.js': 'system/sdk/dom.js',
  'ui/icons.js': 'system/sdk/icons.js',
  'ui/modal.js': 'system/sdk/modal.js',
  'ui/contextmenu.js': 'system/sdk/menu.js',
};

function mapTarget(rel) {
  if (MAP[rel]) return MAP[rel];
  if (rel.startsWith('services/')) return 'system/' + rel;
  if (rel.startsWith('shell/')) return 'system/' + rel;
  return rel;
}

const RE = /(['"])(\.\.\/src\/[^'"]+)\1/g;
let changed = 0;
for (const f of readdirSync(TOOLS)) {
  if (!f.endsWith('.mjs') || /^migrate|^arch-scan/.test(f)) continue;
  const p = path.join(TOOLS, f);
  const before = readFileSync(p, 'utf8');
  const after = before.replace(RE, (whole, q, spec) => {
    const rel = spec.slice('../src/'.length);
    return q + '../src/' + mapTarget(rel) + q;
  });
  if (after !== before) { writeFileSync(p, after); changed++; console.log('rewritten: ' + f); }
}
console.log(`\n共改写 ${changed} 个测试文件`);
