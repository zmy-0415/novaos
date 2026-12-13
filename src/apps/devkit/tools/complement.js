/* 开发者工具箱：原码/反码/补码 */
import { el, inp, sel, row, btn, hint, copy } from '../ui.js';
import { complements } from '../lib/g2_complement.js';

export default {
  id: 'complement',
  name: '原码/反码/补码',
  setup(box) {
    const numIn = inp({ type: 'number', value: '-5', class: 'mono', style: { width: '160px' } });
    const bitsSel = sel([['8', '8 位'], ['16', '16 位'], ['32', '32 位'], ['64', '64 位']]);
    const table = el('div', { class: 'dev-scroll' });
    const msg = el('div', { class: 'hint', text: '' });

    const render = () => {
      table.textContent = '';
      try {
        const r = complements(Number(numIn.value), Number(bitsSel.value));
        msg.textContent = ''; msg.className = 'hint';
        const note = el('div', { class: 'hint', text: r.negative ? '负数：原码符号位 1 + 数值位；反码数值位取反；补码 = 反码 + 1' : '正数：原码/反码/补码相同（符号位 0）' });
        const rows = [
          ['原码', r.orig ? r.orig.bin : '—（最小负值无法用原码表示）', r.orig ? r.orig.hex : '—'],
          ['反码', r.inverse ? r.inverse.bin : '—（最小负值无法用反码表示）', r.inverse ? r.inverse.hex : '—'],
          ['补码', r.twos.bin, r.twos.hex],
        ];
        const tbl = el('table', { class: 'dev-table' });
        tbl.append(el('tr', {}, el('th', { text: '' }), el('th', { text: '二进制' }), el('th', { text: 'Hex' })));
        for (const [k, bin, hex] of rows) {
          tbl.append(el('tr', {},
            el('td', { class: 'hint', text: k }),
            el('td', { class: 'mono', text: bin.replace(/(.{4})(?=.)/g, '$1 ') }),
            el('td', { class: 'mono', text: hex }),
          ));
        }
        table.append(note, tbl);
      } catch (e) {
        msg.textContent = '⚠ ' + e.message; msg.className = 'hint err';
      }
    };

    box.append(
      hint('原码/反码/补码 · 整数 + 位宽（8/16/32/64）'),
      row(el('span', { class: 'hint', text: '整数' }), numIn, el('span', { class: 'hint', text: '位宽' }), bitsSel, btn('计算', true, render), btn('复制补码', false, () => { try { copy(complements(Number(numIn.value), Number(bitsSel.value)).twos.hex); } catch { /* ignore */ } })),
      table,
      msg,
    );
    render();
  },
};