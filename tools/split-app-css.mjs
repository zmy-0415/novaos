/* 一次性脚本：把 src/styles/apps.css 按应用拆到 src/apps/<id>/style.css
 * 系统级片段（通用/时光机/锁拦截页/编辑器高亮/终端 AI）单独归位。
 * 运行: node tools/split-app-css.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const SRC = 'src/styles/apps.css';
const lines = readFileSync(SRC, 'utf8').split('\n');

// 应用段落：起始标记 → 目标目录
const APP_SECTIONS = [
  ['文件资源管理器', 'explorer'],
  ['终端', 'terminal'],
  ['文本编辑器', 'editor'],
  ['计算器', 'calculator'],
  ['画图', 'paint'],
  ['浏览器', 'browser'],
  ['相册', 'gallery'],
  ['音乐', 'music'],
  ['日历', 'calendar'],
  ['设置', 'settings'],
  ['任务管理器', 'taskmgr'],
  ['扫雷', 'minesweeper'],
  ['贪吃蛇', 'snake'],
  ['关于', 'about'],
  ['Hello', 'hello'],
  ['开发者工具箱', 'devkit'],
  ['番茄钟', 'pomodoro'],
  ['Markdown 编辑器', 'markdown'],
  ['轻量表格', 'sheet'],
  ['视频播放器', 'video'],
];

// 找到每个 "/* ----...---- <name> ---- */" 标记的行号
function findSectionLine(name) {
  const re = new RegExp(`^/\\* -+ ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*-+ \\*/`);
  for (let i = 0; i < lines.length; i++) if (re.test(lines[i])) return i;
  return -1;
}

const marks = APP_SECTIONS.map(([name, dir]) => ({ name, dir, line: findSectionLine(name) }))
  .filter(m => m.line >= 0);
marks.sort((a, b) => a.line - b.line);

// 段落边界：从标记行到下一个标记行之前（或文件尾）
const out = {};
for (let i = 0; i < marks.length; i++) {
  const start = marks[i].line;
  const end = i + 1 < marks.length ? marks[i + 1].line : lines.length;
  let chunk = lines.slice(start, end).join('\n');
  // 时光机(tp-)属于系统 shell，从 calendar 段剥离
  if (marks[i].dir === 'calendar') {
    const tpIdx = chunk.indexOf('/* 时光机（以前的版本） */');
    if (tpIdx >= 0) {
      const tpBlock = chunk.slice(tpIdx);
      chunk = chunk.slice(0, tpIdx);
      out.__timeportal = tpBlock.trim();
    }
  }
  out[marks[i].dir] = chunk.trimEnd() + '\n';
}

// 通用段（.app-body-pad 等）→ 系统 base
const commonIdx = lines.findIndex(l => /^\/\* -+ 通用 -+ \*\//.test(l));
const firstApp = marks[0].line;
if (commonIdx >= 0) out.__common = lines.slice(commonIdx, firstApp).join('\n').trimEnd() + '\n';

for (const [dir, css] of Object.entries(out)) {
  if (dir.startsWith('__')) continue;
  const p = join('src/apps', dir, 'style.css');
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `/* 应用样式：${dir} —— 由 kernel/appstyle 随模块注入 */\n` + css);
  console.log('wrote', p, css.split('\n').length, 'lines');
}
console.log('\n系统片段:');
console.log('  __common:', (out.__common || '').split('\n').length, 'lines');
console.log('  __timeportal:', (out.__timeportal || '').split('\n').length, 'lines');
writeFileSync('.cssplit-common.txt', out.__common || '');
writeFileSync('.cssplit-timeportal.txt', out.__timeportal || '');
