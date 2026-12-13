/* NovaOS 批量查找替换 —— 单文件明细：命中行列表 + 改动前后行级 diff（DOM 片段，不持有状态）
 *
 * 由 panes.js 在展开文件时调用；diff 算法在 diff.js，命中数上限在 engine.js。
 * 渲染上限只影响 DOM 体积，不改变统计结果。
 */
import { el, escapeHtml } from '../../../system/sdk/dom.js';
import { LIMITS } from './engine.js';
import { diffLines, diffHunks } from './diff.js';

const HIT_CAP = 30;        // 单文件最多列出的命中行
const DIFF_LINE_CAP = 400; // 单文件 diff 最多渲染的行数

/**
 * 渲染一个文件的命中明细与 diff 预览。
 * @param {object} r   结果项 { path, node, oldContent, newContent, hits, changed, truncated }
 * @param {object} box 容器（会被清空后填充）
 * @param {Function} jump 行跳转 (path, lineNo, node)
 */
export function renderFileDetail(r, box, jump) {
  box.innerHTML = '';
  const hitRows = r.hits.slice(0, HIT_CAP).map(h => {
    const line = (h.line ?? '').slice(0, 220);
    let htmlLine = escapeHtml(line);
    if (h.match) {
      const from = h.col - 1, to = from + h.match.length;
      htmlLine = escapeHtml(line.slice(0, from)) + `<mark class="co-mark">${escapeHtml(line.slice(from, to)) || '∅'}</mark>` + escapeHtml(line.slice(to));
    }
    const row = el('div', { class: 'co-hit mono', title: '点击跳转到代码工作台定位此行' },
      el('span', { class: 'co-hit-pos', text: `${h.lineNo}:${h.col}` }),
      el('span', { class: 'co-hit-line', html: htmlLine }));
    row.addEventListener('click', () => jump(r.path, h.lineNo, r.node));
    return row;
  });
  if (r.hits.length > HIT_CAP) hitRows.push(el('div', { class: 'hint', text: `该文件还有 ${r.hits.length - HIT_CAP} 处命中未列出。` }));
  box.append(el('div', { class: 'co-hits' }, ...hitRows));

  /* 改动前后 diff（行级，hunk 折叠） */
  if (r.changed && !r.truncated) {
    const diff = diffLines(r.oldContent, r.newContent);
    const hunks = diffHunks(diff, { context: 2 });
    const dv = el('div', { class: 'co-diff mono' });
    let shown = 0, hunkIdx = 0;
    for (const hunk of hunks) {
      if (shown >= DIFF_LINE_CAP) { dv.append(el('div', { class: 'hint', text: 'diff 行数已达渲染上限，其余省略。' })); break; }
      if (hunkIdx++) dv.append(el('div', { class: 'co-diff-gap', text: '…' }));
      for (const op of hunk.slice(0, DIFF_LINE_CAP - shown)) {
        const cls = op.t === '+' ? 'co-d-add' : op.t === '-' ? 'co-d-del' : 'co-d-ctx';
        dv.append(el('div', { class: `co-dline ${cls}` },
          el('span', { class: 'co-dno', text: `${op.aNo ?? ''}\u00a0${op.bNo ?? ''}` }),
          el('span', { class: 'co-dsign', text: op.t }),
          el('span', { text: op.text })));
        shown++;
      }
    }
    box.append(el('div', { class: 'co-diff-title', text: `改动预览（+${diff.stats.add} / -${diff.stats.del}${diff.degraded ? '，改动过大已降级为整块显示' : ''}）` }), dv);
  } else if (r.truncated) {
    box.append(el('div', { class: 'co-warn', text: `命中达到 ${LIMITS.MAX_HITS_PER_FILE} 上限，本文件被排除出应用列表（请细化搜索词）。` }));
  }
}
