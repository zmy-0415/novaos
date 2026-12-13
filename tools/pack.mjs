#!/usr/bin/env node
/* NovaOS 应用包打包工具（Node，无依赖）
 *
 * 用法:
 *   node tools/pack.mjs <应用目录> [-o 输出文件.napkg]
 *   node tools/pack.mjs --help
 *
 * 应用目录要求（见 docs/应用打包与分发.md）:
 *   <dir>/app.json      清单（必需）
 *   <dir>/main.js       入口（清单 entry 指定，默认 main.js）
 *   <dir>/**            其余源码/资源（相对 import 会被系统加载器解析）
 *
 * 产物是 zip(store) 档案，系统内通过 设置→应用管理 / 资源管理器右键 / 终端 pkg install 安装。
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve as resolvePath, sep } from 'node:path';
import { zipNodes } from '../src/system/services/zip.js';
import { validateManifest, MANIFEST_NAME, PKG_EXT } from '../src/system/services/pkgmanifest.js';

const TEXT_ENCODER = new TextEncoder();

function usage(code = 0) {
  console.log(`NovaOS 应用包打包工具

用法:
  node tools/pack.mjs <应用目录> [-o 输出.napkg]

应用目录必需包含 ${MANIFEST_NAME}（清单）与入口文件（默认 main.js）。
产物默认写到当前目录: <id>-<version>.napkg`);
  process.exit(code);
}

const args = process.argv.slice(2);
if (!args.length || args[0] === '--help' || args[0] === '-h') usage(args.length ? 0 : 1);

let outPath = null;
const rest = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '-o') outPath = args[++i];
  else rest.push(args[i]);
}
const srcDir = resolvePath(rest[0]);
let st;
try { st = statSync(srcDir); } catch { console.error(`错误: 目录不存在: ${srcDir}`); process.exit(1); }
if (!st.isDirectory()) { console.error(`错误: 不是目录: ${srcDir}`); process.exit(1); }

/* ---- 清单 ---- */
let manifest;
try {
  manifest = validateManifest(JSON.parse(readFileSync(join(srcDir, MANIFEST_NAME), 'utf8')));
} catch (e) {
  console.error(`清单校验失败: ${e.message}`);
  process.exit(1);
}

/* ---- 递归收集文件（排除隐藏文件/目录与 .napkg 产物） ---- */
const SKIP_DIRS = new Set(['.git', 'node_modules']);
const entries = [];
function walk(dir) {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const s = statSync(full);
    if (s.isDirectory()) {
      if (name.startsWith('.') || SKIP_DIRS.has(name)) continue;
      entries.push({ path: toRel(full), dir: true, data: new Uint8Array(0) });
      walk(full);
    } else {
      if (name.startsWith('.') || name.endsWith('.napkg')) continue;
      entries.push({ path: toRel(full), dir: false, data: new Uint8Array(readFileSync(full)) });
    }
  }
}
function toRel(full) {
  return relative(srcDir, full).split(sep).join('/');
}
walk(srcDir);

const hasManifest = entries.some(e => e.path === MANIFEST_NAME);
const entryFile = entries.find(e => e.path === manifest.entry);
if (!hasManifest) { console.error(`错误: 缺少 ${MANIFEST_NAME}`); process.exit(1); }
if (!entryFile) { console.error(`错误: 入口文件缺失: ${manifest.entry}`); process.exit(1); }

/* ---- 打包（store zip，标准工具可直接查看） ---- */
const bytes = zipNodes(entries);
outPath = resolvePath(outPath || `${manifest.id}-${manifest.version}${PKG_EXT}`);
writeFileSync(outPath, bytes);

const total = entries.filter(e => !e.dir).length;
console.log(`✔ 应用包已生成: ${outPath}`);
console.log(`  应用: ${manifest.title} (${manifest.id}) v${manifest.version}`);
console.log(`  文件: ${total} 个, ${(bytes.length / 1024).toFixed(1)} KiB`);
console.log(`  安装: 系统内双击该文件，或 设置→应用管理→安装应用包，或 终端 pkg install`);
