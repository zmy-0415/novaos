/* 开发者工具箱：RC4 - 加密/解密（对称） */
import { inp, sel, ta, row, mainRow, btn, hint, copy } from '../ui.js';
import { rc4Bytes } from '../lib/rc4.js';
import { hex } from '../lib/md5.js';

function b64enc(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
function b64dec(s) {
  const bin = atob(String(s).trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function hexToBytes(h) {
  const s = String(h || '').replace(/[^0-9a-fA-F]/g, '');
  const out = new Uint8Array(s.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}

export default {
  id: 'rc4',
  name: 'RC4 - 加密/解密',
  setup(box, ctx) {
    const keyIn = inp({ placeholder: '密钥（hex，如 4B6579）', class: 'mono', style: { width: '260px' } });
    const fmtSel = sel([['hex', 'hex'], ['b64', 'base64']]);
    const inTA = ta('明文…', 'grow');
    const out = ta('密文/明文（对称）', 'grow out');
    const run = () => {
      try {
        const key = hexToBytes(keyIn.value);
        if (!key.length) throw new Error('密钥不能为空（hex）');
        const enc = new TextEncoder();
        let data;
        if (fmtSel.value === 'hex') data = hexToBytes(inTA.value);
        else data = b64dec(inTA.value);
        const r = rc4Bytes(key, data);
        out.value = fmtSel.value === 'hex' ? hex(r) : b64enc(r);
      } catch (e) { out.value = '⚠ ' + e.message; }
    };
    box.append(
      hint('RC4 流密码 · 加解密为同一操作 · 文本按 UTF-8 字节处理（hex/base64 输入按字节）'),
      row(keyIn, fmtSel, btn('加/解密', true, run), btn('复制结果', false, () => copy(out.value))),
      mainRow(inTA, out),
    );
    keyIn.value = '4b6579';   // "Key"
    inTA.value = '506c61696e74657874';   // "Plaintext" hex
    run();
  },
};