/* SDK 细粒度化（一次性脚本，留档审计）
 *
 * 背景：软件层只允许 import `system/sdk/**`，所以我把所有平台能力挂在 sdk/index.js 上。
 * 但 barrel 是静态 re-export：应用 `import { vfs } from 'sdk/index.js'` 会把整个平台
 * （perms/ai/sandbox/fileops/zip/pkginst…）全部拉进模块图。实测开机 JS 模块 107 → 188。
 *
 * 做法：
 *   1. 按 sdk/index.js 的 re-export 来源，生成 1:1 的 SDK 子模块（sdk/fs.js、sdk/perms.js…）；
 *   2. 把应用里 `from '.../sdk/index.js'` 的具名导入按符号来源拆到对应子模块；
 *   3. sdk/index.js 保持不动 —— 第三方/用户应用仍可用这个便利入口。
 *
 * 用法: node tools/split-sdk.mjs [--dry]
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const SDK = path.join(root, 'src', 'system', 'sdk');
const INDEX = path.join(SDK, 'index.js');
const DRY = process.argv.includes('--dry');

/* ---------------- 1. 解析 index.js 的 re-export ---------------- */
const indexSrc = readFileSync(INDEX, 'utf8');
const RE = /export\s*\{([\s\S]*?)\}\s*from\s*'([^']+)';/g;

/** 已有的 SDK 子模块（源文件本身就在 sdk/ 下，不需要再生成） */
const existing = new Set(
  readdirSync(SDK).filter(f => f.endsWith('.js')).map(f => f.replace(/\.js$/, '')),
);

function aliasOf(source) {
  if (source.startsWith('./')) return source.replace(/^\.\//, '').replace(/\.js$/, '');
  if (source.includes('kernel/bus.js')) return 'bus';
  if (source.includes('kernel/process.js')) return 'process';
  if (source.includes('kernel/cron.js')) return 'cron';
  if (source.includes('vfs/model.js')) return 'vfs-model';
  if (source.includes('driver/audio.web.js')) return 'audio';
  if (source.includes('driver/clipboard.web.js')) return 'clipboard';
  const base = source.split('/').pop().replace(/\.js$/, '');
  return base;
}

const symbolAlias = new Map();      // 导出名 → 子模块名
const byAlias = new Map();          // 子模块名 → { source, names: [] }

for (const m of indexSrc.matchAll(RE)) {
  const names = m[1].split(',').map(s => s.trim()).filter(Boolean);
  const source = m[2];
  const alias = aliasOf(source);
  if (!byAlias.has(alias)) byAlias.set(alias, { source, names: [] });
  const bucket = byAlias.get(alias);
  for (const n of names) {
    symbolAlias.set(n, alias);
    if (!bucket.names.includes(n)) bucket.names.push(n);
  }
}

/* ---------------- 2. 生成子模块 ---------------- */
let created = 0;
for (const [alias, { source, names }] of byAlias) {
  if (existing.has(alias)) continue;               // dom/icons/modal/... 本身就是源文件
  const rel = source;                              // index.js 里的相对路径，对 sdk/ 同样有效
  const body = `/* NovaOS 系统层 —— SDK 子模块：${alias}
 *
 * 由 tools/split-sdk.mjs 按 sdk/index.js 的来源生成，只转发本域能力。
 * 应用按需导入（例如 sdk/fs.js），避免为一个模块把整个平台拉进开机模块图。
 */
export { ${names.join(', ')} } from '${rel}';
`;
  const file = path.join(SDK, `${alias}.js`);
  if (!DRY) writeFileSync(file, body);
  created++;
  console.log(`+ sdk/${alias}.js  (${names.length} 个导出)`);
}

/* ---------------- 3. 改写应用导入 ---------------- */
const APP_DIR = path.join(root, 'src', 'apps');
function walk(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (n.endsWith('.js')) out.push(p);
  }
  return out;
}

let rewritten = 0;
const unknown = new Set();

for (const file of walk(APP_DIR)) {
  const code = readFileSync(file, 'utf8');
  /* 行首锚定 + 禁止跨过 `}`：避免把 devkit 脚手架模板字符串里的示例代码当成真实导入 */
  const re = /^[ \t]*import\s*\{([^}]*)\}\s*from\s*'([^']*\/system\/sdk\/index\.js)';?[ \t]*\n?/gm;
  const matches = [...code.matchAll(re)].filter(m => !m[0].includes('`'));
  if (!matches.length) continue;

  const groups = new Map();   // alias → Set(name)
  const fallback = new Set();
  let prefix = '../../';

  for (const m of matches) {
    prefix = m[2].slice(0, m[2].indexOf('system/sdk/index.js'));
    for (const raw of m[1].split(',')) {
      const name = raw.trim();
      if (!name) continue;
      const bare = name.split(/\s+as\s+/)[0].trim();
      const alias = symbolAlias.get(bare);
      if (!alias) { fallback.add(name); unknown.add(bare); continue; }
      if (!groups.has(alias)) groups.set(alias, new Set());
      groups.get(alias).add(name);
    }
  }

  /* 从后往前删除旧的 index 导入，避免索引错位 */
  let next = code;
  for (let i = matches.length - 1; i >= 0; i--) {
    const m = matches[i];
    next = next.slice(0, m.index) + next.slice(m.index + m[0].length);
  }
  const insertAt = matches[0].index;
  const lines = [];
  for (const alias of [...groups.keys()].sort()) {
    lines.push(`import { ${[...groups.get(alias)].join(', ')} } from '${prefix}system/sdk/${alias}.js';`);
  }
  if (fallback.size) {
    lines.push(`import { ${[...fallback].join(', ')} } from '${prefix}system/sdk/index.js';`);
  }
  next = next.slice(0, insertAt) + lines.join('\n') + '\n' + next.slice(insertAt);

  if (!DRY) writeFileSync(file, next);
  rewritten++;
}

console.log(`\n生成 SDK 子模块 ${created} 个，改写应用文件 ${rewritten} 个`);
if (unknown.size) console.log(`未映射的符号（保留在 index.js 导入里）：${[...unknown].join(', ')}`);
