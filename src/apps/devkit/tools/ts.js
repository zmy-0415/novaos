/* 开发者工具箱：时间戳转换 */
import { el, ta, row, mainRow, btn, hint, copy } from '../ui.js';

export default {
  id: 'ts',
  name: '时间戳',
  setup(box) {
    const tsIn = ta('粘贴时间戳（10 位秒 / 13 位毫秒自动识别）', 'one');
    const dateIn = el('input', { type: 'datetime-local', class: 'dev-input' });
    const out = ta('结果', 'grow out');

    const fmtDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;

    const fromTs = () => {
      const n = Number(tsIn.value.trim());
      if (!Number.isFinite(n) || tsIn.value.trim() === '') { out.value = ''; return; }
      const ms = String(Math.trunc(Math.abs(n))).length <= 10 ? n * 1000 : n;
      const d = new Date(ms);
      if (isNaN(d)) { out.value = '⚠ 无法识别的时间戳'; return; }
      out.value = `本地时间：${fmtDate(d)}\nISO 8601：${d.toISOString()}\n毫秒时间戳：${d.getTime()}\n秒时间戳：${Math.floor(d.getTime() / 1000)}\n星期：${'日一二三四五六'[d.getDay()]}`;
    };
    const fromDate = () => {
      if (!dateIn.value) return;
      const d = new Date(dateIn.value);
      if (isNaN(d)) { out.value = '⚠ 无法识别的日期'; return; }
      out.value = `秒时间戳：${Math.floor(d.getTime() / 1000)}\n毫秒时间戳：${d.getTime()}\n本地时间：${fmtDate(d)}\nISO 8601：${d.toISOString()}`;
    };
    const now = () => {
      const d = new Date();
      tsIn.value = String(d.getTime());
      fromTs();
    };

    box.append(
      hint('时间戳转换 · 秒/毫秒互转 · 本地时间 ↔ ISO 8601'),
      row(tsIn, btn('→ 日期', true, fromTs)),
      row(el('span', { class: 'hint', text: '日期选择' }), dateIn, btn('→ 时间戳', false, fromDate), btn('当前时间', false, now), btn('复制结果', false, () => copy(out.value))),
      mainRow(out),
    );
    now();
  },
};