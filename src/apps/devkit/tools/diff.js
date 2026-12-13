/* 开发者工具箱：文本比对（LCS 行级 diff，+ 新增 / − 删除 着色 + 统计） */
import { el, ta, row, mainRow, btn, hint, copy } from '../ui.js';
import { diffLines } from '../lib/g2_diff.js';

const COLOR = { '+': 'var(--ok, #3fb950)', '-': 'var(--danger, #f85149)', ' ': '' };
const MARK = { '+': '+ ', '-': '− ', ' ': '  ' };

export default {
  id: 'diff',
  name: '文本比对',
  setup(box) {
    const a = ta('文本 A（旧）', 'grow');
    const b = ta('文本 B（新）', 'grow');
    const stat = hint('行级比对：+ 新增 · − 删除 · 相同行不着色');
    const res = el('div', { class: 'dev-out-pre' });

    const run = () => {
      try {
        const r = diffLines(a.value, b.value);
        res.textContent = '';
        for (const ln of r.lines) {
          const style = COLOR[ln.type] ? { color: COLOR[ln.type] } : undefined;
          res.append(el('div', { text: MARK[ln.type] + ln.text, style }));
        }
        stat.textContent = '+ 新增 ' + r.stats.add + ' · − 删除 ' + r.stats.del + ' · 相同 ' + r.stats.same;
        stat.className = 'hint';
      } catch (e) {
        res.textContent = '';
        stat.textContent = '⚠ ' + e.message;
        stat.className = 'hint err';
      }
    };

    box.append(
      stat,
      row(btn('比对', true, run), btn('清空', false, () => { a.value = ''; b.value = ''; run(); })),
      mainRow(a, b),
      res,
    );
    run();
  },
};