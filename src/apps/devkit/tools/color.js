/* 开发者工具箱：颜色（HEX / RGB / HSL 互转 + 预览） */
import { el, inp, row, btn, hint, copy } from '../ui.js';
import { parseColor, rgbToHsl, rgbToHex, formatRgb, formatHsl } from '../lib/g1_color.js';

export default {
  id: 'color',
  name: '颜色',
  setup(box) {
    const input = inp({ placeholder: '#ff7a45 / rgb(255,122,69) / hsl(18, 100%, 64%)', class: 'mono grow' });
    const swatch = el('div', { style: { width: '56px', height: '56px', 'border-radius': '8px', border: '1px solid rgba(255,255,255,.2)', flex: 'none' } });
    const outGrid = el('div', { class: 'dev-table-wrap' });
    const msg = el('div', { class: 'hint', text: '' });

    const render = () => {
      outGrid.textContent = '';
      const c = parseColor(input.value);
      if (!c.ok) {
        msg.textContent = '⚠ ' + c.error; msg.className = 'hint err';
        swatch.style.background = 'transparent';
        return;
      }
      msg.textContent = ''; msg.className = 'hint';
      swatch.style.background = formatRgb(c.r, c.g, c.b, c.a);
      const hsl = rgbToHsl(c.r, c.g, c.b);
      const rows = [
        ['HEX', rgbToHex(c.r, c.g, c.b, c.a)],
        ['RGB', formatRgb(c.r, c.g, c.b, c.a)],
        ['HSL', formatHsl(hsl.h, hsl.s, hsl.l, c.a)],
        ['十进制 R,G,B', `${c.r}, ${c.g}, ${c.b}`],
      ];
      const tbl = el('table', { class: 'dev-table' });
      for (const [k, v] of rows) {
        tbl.append(el('tr', {},
          el('td', { class: 'hint', text: k }),
          el('td', { class: 'mono', text: v }),
          el('td', {}, btn('复制', false, () => copy(v), { mini: true })),
        ));
      }
      outGrid.append(tbl);
    };

    box.append(
      hint('颜色格式互转 · 支持 #hex / rgb() / rgba() / hsl() / hsla()'),
      row(input, swatch, btn('转换', true, render), btn('复制 HEX', false, () => { const c = parseColor(input.value); if (c.ok) copy(rgbToHex(c.r, c.g, c.b, c.a)); })),
      outGrid,
      msg,
    );
    input.value = '#ff7a45';
    render();
  },
};