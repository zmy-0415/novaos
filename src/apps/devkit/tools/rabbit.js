/* 开发者工具箱：Rabbit（重构版）- 加密/解密（XOR 流密码，对称运算） */
import { el, ta, inp, row, mainRow, btn, hint, copy, seg } from '../ui.js';
import { rabbit } from '../lib/rabbit.js';
import { hexToBytes, bytesToHex } from '../lib/des.js';

const b64enc = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
const b64dec = (s) => { const bin = atob(String(s).trim()); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
const utf8enc = (s) => new TextEncoder().encode(s);
const utf8dec = (b) => new TextDecoder().decode(b);

export default {
  id: 'rabbit',
  name: 'Rabbit',
  setup(box, ctx) {
    const tab = ctx && ctx.args && ctx.args.tab === 'dec' ? 'dec' : 'enc';

    const keyIn = inp({ placeholder: 'Rabbit 密钥（16 字节 = 32 hex 字符）', value: '000102030405060708090a0b0c0d0e0f', class: 'mono grow' });
    const ivIn = inp({ placeholder: 'IV（16 字节 = 32 hex 字符）', value: '00000000000000000000000000000000', class: 'mono', style: { width: '280px' } });
    const srcSeg = seg([['text', '文本 UTF-8'], ['hex', 'HEX'], ['b64', 'Base64']], 'text');
    const input = ta('输入…', 'grow');
    const outTA = ta('结果', 'grow out');
    const msg = el('div', { class: 'hint', text: '' });

    const run = (decrypt) => {
      try {
        const key = hexToBytes(keyIn.value);
        if (key.length !== 16) throw new Error(`Rabbit 密钥长度须为 16 字节（当前 ${key.length}）`);
        const iv = hexToBytes(ivIn.value);
        if (iv.length !== 16) throw new Error(`IV 长度须为 16 字节（当前 ${iv.length}）`);
        const src = srcSeg.value;
        const data = src === 'hex' ? hexToBytes(input.value) : src === 'b64' ? b64dec(input.value) : utf8enc(input.value);
        // XOR 流密码：加解密同一运算
        const out = rabbit(bytesToHex(key), bytesToHex(iv), data);
        let text = '';
        if (decrypt) { try { text = utf8dec(out); } catch { text = ''; } }
        outTA.value = 'HEX: ' + bytesToHex(out) + '\nBASE64: ' + b64enc(out) + (text ? '\nTEXT: ' + text : '');
        msg.textContent = (decrypt ? '✓ 解密成功' : '✓ 加密成功') + '（XOR 流密码，加解密同运算）';
        msg.className = 'hint ok';
      } catch (e) {
        msg.textContent = '⚠ ' + e.message;
        msg.className = 'hint err';
      }
    };

    box.append(
      hint('Rabbit（重构版，非标准比特兼容，见 lib/rabbit.js 说明）· 密钥/IV 按 hex 输入 · 文本输入自动 UTF-8 编码'),
      row(el('span', { class: 'hint', text: '密钥' }), keyIn),
      row(el('span', { class: 'hint', text: 'IV' }), ivIn, srcSeg.el),
      mainRow(input, outTA),
      row(
        btn('加密', tab === 'enc', () => run(false)),
        btn('解密', tab === 'dec', () => run(true)),
        btn('复制 HEX', false, () => { const m = /^HEX: ([0-9A-F]+)/.exec(outTA.value); if (m) copy(m[1]); }),
      ),
      msg,
    );
    if (tab === 'dec') {
      msg.textContent = '已按深链定位到“解密”';
    }
  },
};