/* 开发者工具箱：条形码（lib/barcode.js，已过 jsbarcode 交叉验证） */
import { el, inp, row, mainRow, btn, hint, copy, seg } from '../ui.js';
import { ean13, ean8, code39, itf, code128b } from '../lib/barcode.js';

const ENCODERS = { ean13, ean8, code39, itf, code128b };
const LABELS = { ean13: 'EAN-13', ean8: 'EAN-8', code39: 'Code 39', itf: 'ITF(交插25)', code128b: 'Code 128-B' };
const PLACEHOLDERS = {
  ean13: '12 或 13 位数字，如 978030640615（自动补/校验位）',
  ean8: '7 或 8 位数字，如 4017414',
  code39: '0-9 A-Z - . 空格 $ / + %，如 HELLO-123',
  itf: '偶数位数字，如 123456',
  code128b: 'ASCII 可见字符（32-126），如 Hello 123!',
};

export default {
  id: 'barcode',
  name: '条形码',
  setup(box, ctx) {
    const typeSeg = seg(Object.keys(ENCODERS).map(k => [k, LABELS[k]]), ctx.args?.type && ENCODERS[ctx.args.type] ? ctx.args.type : 'ean13');
    const dataIn = inp({ placeholder: PLACEHOLDERS[typeSeg.value], class: 'mono grow' });
    const heightIn = inp({ type: 'number', min: '20', max: '300', value: '100', class: 'mono', style: { width: '90px' } });
    const showText = el('label', { class: 'dev-check' }, el('input', { type: 'checkbox', checked: true }), el('span', { text: '显示文本' }));
    const canvas = el('canvas', { style: { border: '1px solid var(--border, #ccc)', background: '#fff', maxWidth: '100%' } });
    const msg = el('div', { class: 'hint', text: '选择码制后输入数据（各码制校验位自动处理）' });

    const render = () => {
      try {
        const type = typeSeg.value;
        const data = dataIn.value.trim();
        if (!data) throw new Error('请输入数据');
        let opts = {};
        if (type === 'code39') opts = { mod43: false };
        const { modules, text } = ENCODERS[type](data, opts);
        const h = Math.min(300, Math.max(20, Number(heightIn.value) || 100));
        const withText = showText.querySelector('input').checked;
        const textH = withText ? 24 : 0;
        const quiet = 10;
        canvas.width = modules.length + quiet * 2;
        canvas.height = h + textH;
        const g = canvas.getContext('2d');
        g.fillStyle = '#ffffff';
        g.fillRect(0, 0, canvas.width, canvas.height);
        g.fillStyle = '#000000';
        for (let i = 0; i < modules.length; i++) {
          if (modules[i] === '1') g.fillRect(i + quiet, 0, 1, h);
        }
        if (withText) {
          g.font = '16px monospace';
          g.textAlign = 'center';
          g.fillText(text, canvas.width / 2, h + 17);
        }
        msg.textContent = `✓ 已生成（${LABELS[type]}，${modules.length} 模块，内容 "${text}"）`;
        msg.className = 'hint ok';
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };

    typeSeg.el.addEventListener('click', () => setTimeout(() => {
      dataIn.placeholder = PLACEHOLDERS[typeSeg.value];
      render();
    }, 0));
    heightIn.addEventListener('change', render);

    box.append(
      hint('条形码 · EAN-13/EAN-8/Code39/ITF/Code128-B · 编码已与 jsbarcode 逐位对照验证'),
      row(typeSeg.el),
      row(dataIn),
      row(el('span', { class: 'hint', text: '条高' }), heightIn, showText),
      mainRow(el('div', { class: 'hint', text: '（预览）' }), canvas),
      row(btn('生成', true, render), btn('下载 PNG', false, () => {
        const a = el('a', { download: 'barcode.png', href: canvas.toDataURL('image/png') });
        a.click();
      }), btn('复制数据', false, () => copy(dataIn.value))),
      msg,
    );
    dataIn.value = '978030640615';
    setTimeout(render, 0);
  },
};