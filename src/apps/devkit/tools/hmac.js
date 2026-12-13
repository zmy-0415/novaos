/* 开发者工具箱：HMAC */
import { ta, inp, sel, row, mainRow, btn, hint, copy } from '../ui.js';
import { hmac, HMAC_ALGS } from '../lib/hmac.js';

export default {
  id: 'hmac',
  name: 'HMAC',
  setup(box) {
    const keyIn = inp({ placeholder: '密钥 key', class: 'mono', style: { width: '220px' } });
    const algSel = sel(HMAC_ALGS.map(a => [a, a.toUpperCase()]));
    const msgIn = ta('消息 message…', 'grow');
    const out = ta('结果（hex）', 'grow out');
    const calc = () => {
      try { out.value = hmac(algSel.value, keyIn.value, msgIn.value); }
      catch (e) { out.value = '⚠ ' + e.message; }
    };
    box.append(
      hint('HMAC · RFC 2104 · 基于纯 JS MD5/SHA 实现'),
      row(keyIn, algSel, btn('计算', true, calc), btn('复制结果', false, () => copy(out.value))),
      mainRow(msgIn, out),
    );
    keyIn.value = 'your-256-bit-secret';
    msgIn.value = 'Hello, NovaOS';
    calc();
  },
};