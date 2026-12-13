/* 架构测试 —— 分层规则的可执行版本
 *
 * 断言（任一不满足即失败）：
 *   1. 违规依赖边 0 条（白名单只允许「系统层读应用清单」这一条）
 *   2. 静态循环依赖 0 组
 *   3. 内核层不出现宿主 API（DOM / IndexedDB / OPFS / fetch / WebAudio / localStorage）
 *   4. 软件层只 import 软件层与 system/sdk/**
 *   5. 平台模块行数预算（内核/驱动/系统服务）
 *   6. 能力表单一事实来源（perms 门面 == 沙箱白名单）
 *
 * 前 4 条是硬约束；第 5 条先做"报告 + 已知豁免"，随拆分逐步收紧。
 * 运行: node tools/test_arch.mjs
 */
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { scan } from './lib/arch.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

let fail = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
  if (!cond) { fail++; process.exitCode = 1; }
}

/* ---------------- 1~3: 与 arch-scan 共用同一份分析（避免两套解析逻辑） ---------------- */
const report = scan(root);

check('违规依赖边为 0', report.violations.length === 0,
  report.violations.slice(0, 5).map(v => `${v.from}→${v.to}`).join('; '));
check('静态循环依赖为 0', report.cycles.length === 0,
  report.cycles[0] ? report.cycles[0].slice(0, 3).join(' ⇄ ') : '');

/* 懒加载天然形成"注册表 → 应用 → SDK → 注册表"的动态环：允许存在，
 * 但绝不允许把内核/驱动卷进来——那会破坏内核可测试性与加载顺序。 */
const dynCross = report.dynamicCycles.flat().filter(f => /^\/src\/(kernel|driver)\//.test(f));
check('动态依赖环不涉及内核/驱动', dynCross.length === 0,
  `${report.dynamicCycles.length} 组动态环 / ${dynCross.length} 个内核或驱动模块在内`);

/* 内核纯度：直接扫描符号，比 import 图更严格（防止有人写全局访问） */
const HOST_API = [
  { name: 'DOM', re: /\b(document|window)\./ },
  { name: 'indexedDB', re: /\bindexedDB\b/ },
  { name: 'OPFS', re: /navigator\.storage/ },
  { name: 'fetch', re: /\bfetch\s*\(/ },
  { name: 'WebAudio', re: /AudioContext/ },
  { name: 'localStorage', re: /\blocalStorage\b/ },
];
const kernelHits = [];
for (const f of walk(path.join(root, 'src', 'kernel'))) {
  const code = readFileSync(f, 'utf8');
  for (const api of HOST_API) {
    /* 契约文件只写注释，允许出现 API 名字 */
    if (/ports\.js$/.test(f)) continue;
    if (api.re.test(code)) kernelHits.push(`${path.relative(root, f)}:${api.name}`);
  }
}
check('内核层不含宿主 API', kernelHits.length === 0, kernelHits.join(', '));

/* 软件层：只允许 software 与 system/sdk */
const appImports = [];
for (const f of walk(path.join(root, 'src', 'apps'))) {
  const code = readFileSync(f, 'utf8');
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]+)\1/g;
  let m;
  while ((m = re.exec(code))) {
    const abs = '/' + path.relative(root, path.resolve(path.dirname(f), m[2])).split(path.sep).join('/');
    if (abs.startsWith('/src/apps/')) continue;
    if (abs.startsWith('/src/system/sdk/')) continue;
    appImports.push(`${path.relative(root, f)} → ${abs}`);
  }
}
check('软件层只依赖自身与 sdk/', appImports.length === 0, appImports.slice(0, 3).join('; '));

/* 应用不允许静态导入 SDK barrel：barrel 会 re-export 整个平台，
 * 一个 `import { vfs } from 'sdk/index.js'` 就能把 80+ 模块拉进开机图。
 * 正确做法是按域导入（sdk/fs.js、sdk/notify.js…）。 */
const barrelUsers = [];
for (const f of walk(path.join(root, 'src', 'apps'))) {
  const code = readFileSync(f, 'utf8');
  const re = /^[ \t]*import\s*\{[^}]*\}\s*from\s*'[^']*system\/sdk\/index\.js'/m;
  if (re.test(code)) barrelUsers.push(path.relative(root, f).split(path.sep).join('/'));
}
check('应用不静态导入 SDK barrel', barrelUsers.length === 0, barrelUsers.slice(0, 5).join(', '));

/* ---------------- 持久化入口收敛 ----------------
 * 系统层只允许两个模块直接持有存储驱动：fs（节点/大对象）与 kv（键值）。
 * 其他模块再直接 import 驱动就会退回"谁都能写库"的旧状态。 */
const STORAGE_OWNERS = new Set(['src/system/services/fs.js', 'src/system/services/kv.js']);
const storageSneaks = [];
for (const f of walk(path.join(root, 'src', 'system'))) {
  const code = readFileSync(f, 'utf8');
  if (!/driver\/storage\.idb\.js/.test(code)) continue;
  const rel = path.relative(root, f).split(path.sep).join('/');
  if (!STORAGE_OWNERS.has(rel)) storageSneaks.push(rel);
}
check('持久化只有 fs / kv 两个入口', storageSneaks.length === 0, storageSneaks.join(', '));

/* ---------------- 4: 行数预算 ---------------- */
const BUDGET = { kernel: 300, driver: 200, 'system/services': 300, 'system/shell': 300 };
/* 应用入口 app.js 的预算（lib/ 下的第三方库与纯逻辑模块不计入） */
const APP_BUDGET = 500;
/* 豁免清单：现在为空 —— 平台层与应用入口全部在预算内。
 * 新增超标模块请先拆分；确需临时豁免时在这里登记并写清原因与拆除计划。 */
const KNOWN_BIG = new Set([]);
const over = [];
for (const f of walk(path.join(root, 'src'))) {
  const rel = path.relative(root, f).split(path.sep).join('/');
  const dir = Object.keys(BUDGET).find(d => rel.startsWith('src/' + d + '/'));
  if (!dir) continue;
  const lines = readFileSync(f, 'utf8').split('\n').length;
  if (lines > BUDGET[dir] && !KNOWN_BIG.has(rel)) over.push(`${rel} ${lines}>${BUDGET[dir]}`);
}
check('平台模块行数在预算内（已知豁免除外）', over.length === 0, over.join(', '));
if (KNOWN_BIG.size) console.log(`     ⚠ 待拆分豁免 ${KNOWN_BIG.size} 个（目标：清零）`);

/* 应用入口单独一条预算：app.js 只做装配，业务逻辑应下沉到 lib/ */
const bigApps = [];
for (const f of walk(path.join(root, 'src', 'apps'))) {
  if (!/[\\/]app\.js$/.test(f)) continue;
  const rel = path.relative(root, f).split(path.sep).join('/');
  if (KNOWN_BIG.has(rel)) continue;
  const lines = readFileSync(f, 'utf8').split('\n').length;
  if (lines > APP_BUDGET) bigApps.push(`${rel} ${lines}>${APP_BUDGET}`);
}
check('应用入口 app.js 在预算内', bigApps.length === 0, bigApps.join(', '));

/* ---------------- 5: 能力表单一事实来源 ---------------- */
const { SURFACE } = await import('../src/system/services/sandbox.js');
const { CAPABILITIES } = await import('../src/system/capabilities.js');
const surfaceOf = (ns) => new Set(SURFACE[ns] || []);
const capsOf = (ns) => new Set((CAPABILITIES.ctxSurface[ns] || []));
const mismatched = [];
for (const ns of new Set([...Object.keys(SURFACE), ...Object.keys(CAPABILITIES.ctxSurface)])) {
  const a = [...surfaceOf(ns)].sort().join(',');
  const b = [...capsOf(ns)].sort().join(',');
  if (a !== b) mismatched.push(`${ns}: 沙箱[${a}] ≠ 能力表[${b}]`);
}
check('沙箱白名单与能力表一致', mismatched.length === 0, mismatched.join(' | '));

console.log(fail ? `\nARCH 失败 ${fail} 项` : '\nARCH 全部通过');
process.exit(fail ? 1 : 0);

/* ---------------- 工具 ---------------- */
function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (name.endsWith('.js')) out.push(p);
  }
  return out;
}
