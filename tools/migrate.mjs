/* P0 搬运器（一次性使用，保留供审计）
 *
 * 把旧实现按四层架构重新落位：
 *   src/kernel  → src/kernel          （内核层，部分模块更名/下沉）
 *   src/hal     → src/driver          （驱动层）
 *   src/services→ src/system/services （系统层）
 *   src/shell   → src/system/shell    （系统层·外壳）
 *   src/ui      → src/system/sdk      （系统层·SDK）
 *   src/apps    → src/apps            （软件层，位置不变）
 *
 * 依赖改写规则：
 *   - 软件层文件：任何指向 kernel/services/hal/ui 的导入 → 统一改道 system/sdk/index.js
 *   - 其余文件：按「旧路径 → 新路径」映射解析后重新计算相对路径
 *
 * 用法: node nova2/tools/migrate.mjs [--dry]
 *
 * 注意：这是**一次性**搬运脚本，留档用于审计。旧实现已归档到仓库根目录的
 * archive/v1/，所以 oldRoot 指向那里；若目录结构再变，改下面一行即可。
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const oldRoot = path.resolve(root, '..', 'archive', 'v1');
const OLD_SRC = path.join(oldRoot, 'src');
const NEW_SRC = path.join(root, 'src');
const DRY = process.argv.includes('--dry');

/** 单文件映射：旧相对路径（相对 src/）→ 新相对路径（相对 src/） */
const FILE_MAP = {
  'kernel/ipc.js': 'kernel/bus.js',
  'kernel/pbkdf2.js': 'kernel/auth.js',
  'kernel/vfs.js': 'kernel/vfs/kernel.js',
  'kernel/vfs-model.js': 'kernel/vfs/model.js',
  'kernel/vfs-host.js': 'kernel/vfs/host.js',
  'kernel/vfs-heal.js': 'kernel/vfs/heal.js',
  'kernel/appstyle.js': 'system/sdk/style.js',
  'kernel/users.js': 'kernel/users.js',
  'kernel/process.js': 'kernel/process.js',
  'hal/db.js': 'driver/storage.idb.js',
  'hal/sound.js': 'driver/audio.web.js',
  'hal/clipboard.js': 'driver/clipboard.web.js',
  'hal/env.js': 'system/sdk/env.js',
  'ui/utils.js': 'system/sdk/dom.js',
  'ui/icons.js': 'system/sdk/icons.js',
  'ui/modal.js': 'system/sdk/modal.js',
  'ui/contextmenu.js': 'system/sdk/menu.js',
  'main.js': 'main.js',
};

function newPathOf(rel) {
  if (FILE_MAP[rel]) return FILE_MAP[rel];
  if (rel.startsWith('services/')) return 'system/' + rel;
  if (rel.startsWith('shell/')) return 'system/' + rel;
  if (rel.startsWith('apps/')) return rel;
  if (rel.startsWith('styles/')) return rel;
  return rel;
}

const isPlatform = (rel) => /^(kernel|services|hal|ui)\//.test(rel);
const isApp = (rel) => rel.startsWith('apps/');

/* ---------------- 1. 收集旧文件 ---------------- */
const oldFiles = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else oldFiles.push(path.relative(OLD_SRC, p).split(path.sep).join('/'));
  }
})(OLD_SRC);

/* ---------------- 2. 逐文件复制 + 改写 ---------------- */
const report = { copied: 0, rewritten: 0, unresolved: [], redirects: 0 };

function relFrom(fromNewRel, toNewRel) {
  const fromDir = path.posix.dirname(fromNewRel);
  let r = path.posix.relative('/' + fromDir, '/' + toNewRel);
  if (!r.startsWith('.')) r = './' + r;
  return r;
}

const IMPORT_RE = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]+)\2/g;

for (const rel of oldFiles) {
  const code = readFileSync(path.join(OLD_SRC, rel), 'utf8');
  const newRel = newPathOf(rel);
  const newAbs = path.join(NEW_SRC, newRel);

  const rewrite = (whole, pre, q, spec) => {
    const targetOld = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
    const targetNew = newPathOf(targetOld);
    let outSpec;

    if (isApp(rel) && isPlatform(targetOld)) {
      outSpec = relFrom(newRel, 'system/sdk/index.js');
      if (outSpec !== spec) report.redirects++;
    } else {
      outSpec = relFrom(newRel, targetNew);
      if (!existsSync(path.join(OLD_SRC, targetOld))) report.unresolved.push(`${rel} → ${spec}`);
    }
    return pre + q + outSpec + q;
  };

  const before = code;
  const after = code.replace(IMPORT_RE, rewrite);
  if (after !== before) report.rewritten++;

  if (!DRY) {
    mkdirSync(path.dirname(newAbs), { recursive: true });
    writeFileSync(newAbs, after);
  }
  report.copied++;
}

/* ---------------- 3. 根目录静态文件 ---------------- */
if (!DRY) {
  for (const f of ['index.html', 'manifest.webmanifest', 'sw.js', 'start.ps1', 'start.bat', 'jsconfig.json']) {
    const src = path.join(oldRoot, f);
    if (existsSync(src)) copyFileSync(src, path.join(root, f));
  }
  const iconsSrc = path.join(oldRoot, 'icons');
  if (existsSync(iconsSrc)) {
    mkdirSync(path.join(root, 'icons'), { recursive: true });
    for (const f of readdirSync(iconsSrc)) copyFileSync(path.join(iconsSrc, f), path.join(root, 'icons', f));
  }
  /* 测试套件：只搬 .mjs 与辅助脚本，不覆盖本目录已有文件（arch-scan/migrate 等） */
  const toolsSrc = path.join(oldRoot, 'tools');
  for (const f of readdirSync(toolsSrc)) {
    if (!/\.(mjs|ps1|json|html)$/.test(f)) continue;
    const dst = path.join(root, 'tools', f);
    if (existsSync(dst)) continue;
    copyFileSync(path.join(toolsSrc, f), dst);
  }
}

console.log(`搬运 ${report.copied} 个模块，改写 ${report.rewritten} 个文件的导入`);
console.log(`软件层改道 SDK ${report.redirects} 处`);
if (report.unresolved.length) {
  console.log(`\n未解析的导入 ${report.unresolved.length} 条：`);
  for (const u of [...new Set(report.unresolved)]) console.log('  ' + u);
}
