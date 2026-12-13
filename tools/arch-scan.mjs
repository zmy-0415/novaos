/* NovaOS 架构扫描器 —— 人读报告（分析与断言逻辑在 tools/lib/arch.mjs）
 *
 * 用法: node tools/arch-scan.mjs [--json] [--root <dir>]
 *   默认扫描本脚本上一级目录（nova2）；加 --root .. 可扫描旧实现做对照。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scan } from './lib/arch.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const JSON_OUT = argv.includes('--json');
const rootArg = argv.indexOf('--root');
const root = path.resolve(rootArg >= 0 ? argv[rootArg + 1] : path.join(here, '..'));

const report = scan(root);

if (JSON_OUT) {
  console.log(JSON.stringify(report, null, 1));
  process.exit(0);
}

const pad = (s, n) => String(s).padEnd(n);
console.log(`\nNovaOS 架构扫描 — ${report.root}（${report.layout === 'new' ? '四层布局' : '旧布局'}）`);
console.log(`扫描 ${report.scannedFiles} 个 ES 模块\n`);

console.log('【1】分层规模');
console.log(pad('层', 12) + pad('文件', 8) + pad('行数', 10) + '字节');
for (const [l, s] of Object.entries(report.layers)) {
  console.log(pad(l, 12) + pad(s.files, 8) + pad(s.lines, 10) + (s.bytes / 1024).toFixed(0) + ' KB');
}

console.log('\n【2】层间依赖矩阵（行 = 依赖方，列 = 被依赖方）');
const LAYERS = Object.keys(report.layers);
console.log(pad('', 12) + LAYERS.map(l => pad(l, 10)).join(''));
for (const a of LAYERS) console.log(pad(a, 12) + LAYERS.map(b => pad(report.matrix[a]?.[b] ?? 0, 10)).join(''));

const byPair = new Map();
for (const v of report.violations) {
  const k = `${v.fromLayer} → ${v.toLayer}`;
  byPair.set(k, (byPair.get(k) || 0) + 1);
}
console.log(`\n【3】违规依赖边 ${report.violations.length} 条`);
for (const [k, n] of [...byPair].sort((a, b) => b[1] - a[1])) console.log(`  ${pad(k, 24)} ${n} 条`);
if (report.whitelist.length) {
  console.log('  白名单:');
  for (const w of report.whitelist) console.log(`    ${w.from} → ${w.to}  （${w.why}）`);
}

console.log(`\n【4】静态循环依赖 ${report.cycles.length} 组`);
for (const c of report.cycles.slice(0, 8)) console.log('  ' + c.join(' ⇄ '));
if (report.cycles.length > 8) console.log(`  … 另有 ${report.cycles.length - 8} 组`);
/* 动态环是懒加载的固有形态：只要不涉及内核/驱动就是安全的 */
const dynLayers = new Set();
for (const c of report.dynamicCycles) for (const f of c) {
  const m = f.match(/^\/src\/(apps|system|kernel|driver|main)/);
  if (m) dynLayers.add(m[1]);
}
console.log(`    含动态 import 的依赖环 ${report.dynamicCycles.length} 组`
  + (report.dynamicCycles.length ? `（涉及层：${[...dynLayers].join(', ')}）` : ''));

console.log(`\n【5】巨型模块（>300 行）${report.bigFiles.length} 个`);
for (const f of report.bigFiles.slice(0, 15)) console.log(`  ${pad(f.lines, 6)} 行  ${f.path}`);

console.log('\n【6】平台能力泄漏（模块数，按层）');
for (const [name, dist] of Object.entries(report.leaks)) {
  console.log(`  ${pad(name, 26)} ${Object.entries(dist).map(([l, n]) => `${l}:${n}`).join('  ')}`);
}
console.log('\n【7】重复实现候选');
for (const [fn, list] of Object.entries(report.duplicates)) {
  if (list.length > 1) console.log(`  ${pad(fn, 24)} ${list.length} 处  ${list.slice(0, 4).join(', ')}${list.length > 4 ? ' …' : ''}`);
}
console.log('');
