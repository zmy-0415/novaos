/* 开发者工具箱：二维码生成（lib/qrbundle.js，移植自 node-qrcode MIT） */
import { el, inp, ta, row, mainRow, btn, hint, copy, seg } from '../ui.js';
import { qrcode } from '../lib/qrbundle.js';

const QUIET = 4; /* 静区模块数 */

export default {
  id: 'qr',
  name: '二维码',
  setup(box) {
    const input = ta('输入文本/URL…', 'one');
    const ecSeg = seg([['L', 'L 7%'], ['M', 'M 15%'], ['Q', 'Q 25%'], ['H', 'H 30%']], 'M');
    const scaleIn = inp({ type: 'number', min: '2', max: '20', value: '6', class: 'mono', style: { width: '80px' } });
    const canvas = el('canvas', { style: { imageRendering: 'pixelated', border: '1px solid var(--border, #ccc)', background: '#fff', maxWidth: '100%' } });
    const info = el('div', { class: 'hint', text: '输入后自动渲染' });
    const msg = el('div', { class: 'hint', text: '' });

    const render = () => {
      try {
        const text = input.value;
        if (!text) { info.textContent = '请输入内容'; return; }
        const sym = qrcode.create(text, { errorCorrectionLevel: ecSeg.value });
        const m = sym.modules;
        const n = m.size;
        const scale = Math.min(20, Math.max(2, Number(scaleIn.value) || 6));
        const total = (n + QUIET * 2) * scale;
        canvas.width = total;
        canvas.height = total;
        const g = canvas.getContext('2d');
        g.fillStyle = '#ffffff';
        g.fillRect(0, 0, total, total);
        g.fillStyle = '#000000';
        for (let r = 0; r < n; r++) {
          for (let c = 0; c < n; c++) {
            if (m.get(c, r)) {
              g.fillRect((c + QUIET) * scale, (r + QUIET) * scale, scale, scale);
            }
          }
        }
        info.textContent = `版本 ${Math.floor((n - 17) / 4)} · ${n}×${n} 模块 · EC=${ecSeg.value} · ${text.length} 字符`;
        msg.textContent = '✓ 已生成'; msg.className = 'hint ok';
      } catch (e) {
        msg.textContent = '⚠ ' + e.message; msg.className = 'hint err';
      }
    };

    ecSeg.el.addEventListener('click', () => setTimeout(render, 0));
    input.addEventListener('input', () => setTimeout(render, 150));
    scaleIn.addEventListener('change', render);

    box.append(
      hint('二维码生成 · 基于 node-qrcode（MIT）打包 · 支持中文（UTF-8 字节模式）· 自动选择最优版本'),
      mainRow(input, el('div', {}, ecSeg.el, row(el('span', { class: 'hint', text: '缩放' }), scaleIn), info, canvas, msg)),
      row(
        btn('生成', true, render),
        btn('下载 PNG', false, () => {
          const a = el('a', { download: 'qrcode.png', href: canvas.toDataURL('image/png') });
          a.click();
        }),
        btn('复制内容', false, () => copy(input.value)),
      ),
    );
    input.value = 'https://novaos.example/devkit';
    setTimeout(render, 0);
  },
};