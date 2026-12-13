/* 开发者工具箱：文本处理（去重/排序/大小写/空行/行号/逆序 + 实时计数） */
import { ta, row, mainRow, btn, hint, copy } from '../ui.js';
import * as T from '../lib/g2_text.js';

export default {
  id: 'textproc',
  name: '文本处理',
  setup(box) {
    const input = ta('在此输入文本…', 'grow');
    const out = ta('处理结果', 'grow out');
    const stat = hint('字符 0 · 不含空白 0 · 词 0 · 行 0');

    const updateStat = () => {
      const c = T.counts(input.value);
      stat.textContent = '字符 ' + c.chars + ' · 不含空白 ' + c.charsNoWs + ' · 词 ' + c.words + ' · 行 ' + c.lines;
      stat.className = 'hint';
    };
    const apply = (fn) => {
      try { out.value = fn(input.value); }
      catch (e) { out.value = ''; stat.textContent = '⚠ ' + e.message; stat.className = 'hint err'; }
    };
    input.addEventListener('input', updateStat);

    box.append(
      stat,
      row(
        btn('去重', true, () => apply(T.dedupeLines)),
        btn('排序↑', false, () => apply(t => T.sortLines(t, 'asc'))),
        btn('排序↓', false, () => apply(t => T.sortLines(t, 'desc'))),
        btn('按长度', false, () => apply(t => T.sortLines(t, 'len'))),
        btn('大写', false, () => apply(t => T.toCase(t, 'upper'))),
        btn('小写', false, () => apply(t => T.toCase(t, 'lower'))),
        btn('去首尾空白', false, () => apply(T.trimLines)),
        btn('删空行', false, () => apply(T.removeEmpty)),
        btn('加行号', false, () => apply(t => T.addLineNumbers(t))),
        btn('行逆序', false, () => apply(T.reverse)),
        btn('复制结果', false, () => copy(out.value)),
      ),
      mainRow(input, out),
    );
    updateStat();
  },
};