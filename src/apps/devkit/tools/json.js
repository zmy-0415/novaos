/* 开发者工具箱：JSON 工具 —— 格式化 / 压缩 / 校验 / 转义 */
import { el, ta, row, mainRow, btn, hint, copy } from '../ui.js';

export default {
  id: 'json',
  name: 'JSON工具',
  setup(box) {
    const input = ta('粘贴 JSON，例如 {"name":"NovaOS","tags":["浏览器","桌面"]}', 'grow');
    const out = ta('结果（可编辑、可复制）', 'grow out');
    const msg = el('div', { class: 'hint', text: '' });
    let indent = 2;
    const indentBtns = [];

    const run = (fn, okMsg) => {
      if (!input.value.trim()) {
        out.value = '';
        msg.textContent = '';
        msg.className = 'hint';
        return;
      }
      try {
        const v = JSON.parse(input.value);
        out.value = fn(v);
        msg.textContent = okMsg;
        msg.className = 'hint ok';
      } catch (e) {
        const pos = (/\bposition (\d+)/.exec(e.message) || [])[1];
        msg.textContent = e.message + (pos !== undefined ? `（出错位置附近：…${input.value.slice(Math.max(0, pos - 20), +pos + 20)}…）` : '');
        msg.className = 'hint err';
      }
    };
    const fmt = () => run(v => JSON.stringify(v, null, indent), `JSON 有效 ✓（缩进 ${indent} 空格）`);
    const min = () => run(v => JSON.stringify(v), '已压缩');

    box.append(
      hint('JSON 工具 · 格式化 / 压缩 / 校验 / 字符串转义与还原'),
      mainRow(input, out),
      row(
        btn('格式化', true, fmt),
        btn('压缩', false, min),
        el('span', { class: 'dev-sep' }),
        el('label', { class: 'hint', text: '缩进' }),
        ...[2, 4].map(n => {
          const b = el('button', { class: 'btn mini' + (indent === n ? ' primary' : ''), text: String(n), onclick: () => { indent = n; for (const x of indentBtns) x.classList.toggle('primary', x === b); fmt(); } });
          indentBtns.push(b);
          return b;
        }),
        el('span', { class: 'dev-sep' }),
        btn('转义', false, () => run(v => JSON.stringify(JSON.stringify(v)), '已转义为 JSON 字符串字面量')),
        btn('反转义', false, () => run(v => {
          if (typeof v !== 'string') throw new Error('输入不是 JSON 字符串字面量');
          return JSON.stringify(JSON.parse(v), null, indent);
        }, '已还原为对象')),
        el('span', { class: 'flex1' }),
        btn('复制结果', false, () => copy(out.value)),
        btn('交换 ↑↓', false, () => { const t = input.value; input.value = out.value; out.value = t; }),
      ),
      msg,
    );
    /* 不在初始化时自动解析：空输入不是错误，不显示红字 */
  },
};
