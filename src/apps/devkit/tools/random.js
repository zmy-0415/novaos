/* 开发者工具箱：随机字符生成 */
import { el, inp, ta, row, mainRow, btn, hint, copy, check } from '../ui.js';

const SETS = {
  digits: '0123456789',
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  symbols: '!@#$%^&*()-_=+[]{};:,.<>?',
  hex: '0123456789abcdef',
};
const AMBIGUOUS = '0O1lI';

export default {
  id: 'random',
  name: '随机字符生成',
  setup(box) {
    const lenIn = inp({ type: 'number', min: '1', max: '1024', value: '16', class: 'mono', style: { width: '90px' } });
    const countIn = inp({ type: 'number', min: '1', max: '1000', value: '5', class: 'mono', style: { width: '90px' } });
    const useDigits = check('数字', true);
    const useLower = check('小写', true);
    const useUpper = check('大写', false);
    const useSym = check('符号', false);
    const useHex = check('hex', false);
    const noAmb = check('排除易混淆(0O1lI)', false);
    const secure = check('安全随机(crypto)', true);
    const on = (labelEl) => labelEl.querySelector('input').checked;
    const outTA = ta('结果', 'grow out');
    const msg = el('div', { class: 'hint', text: '安全随机使用 crypto.getRandomValues；非安全模式仅供演示' });

    const randInt = (n) => {
      if (on(secure) && globalThis.crypto && crypto.getRandomValues) {
        /* 拒绝采样避免取模偏差 */
        const limit = Math.floor(0x100000000 / n) * n;
        const buf = new Uint32Array(1);
        for (;;) {
          crypto.getRandomValues(buf);
          if (buf[0] < limit) return buf[0] % n;
        }
      }
      return Math.floor(Math.random() * n);
    };

    const gen = () => {
      try {
        let pool = '';
        if (on(useDigits)) pool += SETS.digits;
        if (on(useLower)) pool += SETS.lower;
        if (on(useUpper)) pool += SETS.upper;
        if (on(useSym)) pool += SETS.symbols;
        if (on(useHex)) pool += SETS.hex;
        if (on(noAmb)) pool = [...pool].filter(c => !AMBIGUOUS.includes(c)).join('');
        if (!pool) throw new Error('请至少选择一种字符集');
        const len = Math.min(1024, Math.max(1, Number(lenIn.value) || 16));
        const count = Math.min(1000, Math.max(1, Number(countIn.value) || 5));
        const secureOn = on(secure) && globalThis.crypto && crypto.getRandomValues;
        const lines = [];
        for (let i = 0; i < count; i++) {
          let s = '';
          for (let j = 0; j < len; j++) s += pool[randInt(pool.length)];
          lines.push(s);
        }
        outTA.value = lines.join('\n');
        msg.textContent = `✓ 已生成 ${count} × ${len} 字符（${secureOn ? 'crypto' : 'Math.random'}）`;
        msg.className = 'hint ok';
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };

    box.append(
      hint('随机字符串生成 · 长度/数量/字符集可配 · 默认 crypto 安全随机（拒绝采样无取模偏差）'),
      row(
        el('span', { class: 'hint', text: '长度' }), lenIn,
        el('span', { class: 'hint', text: '数量' }), countIn,
      ),
      row(useDigits, useLower, useUpper, useSym, useHex, noAmb, secure),
      mainRow(el('div', { class: 'hint', text: '（输出）' }), outTA),
      row(btn('生成', true, gen), btn('复制', false, () => copy(outTA.value))),
      msg,
    );
  },
};