/* DES 类工具共享 UI 构建器（内部模块，非工具入口）
 * cipher 接口：{ ecb(keyBytes, data, decrypt), cbc(keyBytes, ivBytes, data, decrypt), keyBytes: [合法密钥长度] }
 */
import { el, inp, ta, row, mainRow, btn, hint, copy, seg } from '../ui.js';
import { hexToBytes, bytesToHex } from '../lib/des.js';

const b64enc = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
const b64dec = (s) => { const bin = atob(String(s).trim()); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
const utf8enc = (s) => new TextEncoder().encode(s);
const utf8dec = (b) => new TextDecoder().decode(b);

export function buildBlockCipherTool(box, opts) {
  const { name, cipher, keyPlaceholder, defaultKey } = opts;

  const keyIn = inp({ placeholder: keyPlaceholder, value: defaultKey || '', class: 'mono grow' });
  const ivIn = inp({ placeholder: 'IV（16 hex 字符）', value: '0000000000000000', class: 'mono', style: { width: '180px' } });
  const srcSeg = seg([['hex', 'HEX'], ['text', '文本 UTF-8'], ['b64', 'Base64']], 'text');
  const modeSeg = seg([['ecb', 'ECB'], ['cbc', 'CBC']], 'cbc');
  const padCheck = el('label', { class: 'dev-check' },
    el('input', { type: 'checkbox', checked: true }),
    el('span', { text: 'PKCS#7 填充' }));
  const input = ta('输入…', 'grow');
  const outTA = ta('结果', 'grow out');
  const msg = el('div', { class: 'hint', text: '' });

  const readInput = () => {
    const src = srcSeg.value;
    if (src === 'hex') return hexToBytes(input.value);
    if (src === 'b64') return b64dec(input.value);
    return utf8enc(input.value);
  };

  const run = (decrypt) => {
    try {
      const key = hexToBytes(keyIn.value);
      if (!cipher.keyBytes.includes(key.length)) {
        throw new Error(`${name} 密钥长度须为 ${cipher.keyBytes.join('/')} 字节（当前 ${key.length}）`);
      }
      const data = readInput();
      const usePad = padCheck.querySelector('input').checked;
      let payload = data;
      let padded = false;
      if (!decrypt) {
        if (usePad && (srcSeg.value === 'text' || data.length % 8 !== 0)) {
          const padLen = 8 - (data.length % 8);
          payload = new Uint8Array(data.length + padLen);
          payload.set(data);
          payload.fill(padLen, data.length);
          padded = true;
        } else if (data.length % 8 !== 0) {
          throw new Error('数据长度不是 8 的倍数，请开启填充');
        }
      } else if (usePad && data.length % 8 !== 0) {
        throw new Error('解密输入长度非法');
      }
      const iv = modeSeg.value === 'cbc' ? hexToBytes(ivIn.value) : null;
      if (modeSeg.value === 'cbc' && iv.length !== 8) throw new Error('IV 须为 8 字节（16 hex 字符）');
      const out = modeSeg.value === 'cbc'
        ? cipher.cbc(key, iv, payload, decrypt)
        : cipher.ecb(key, payload, decrypt);
      let finalBytes = out;
      let text = '';
      if (decrypt && padded !== null && usePad && srcSeg.value !== 'hex') {
        try { finalBytes = unpad(out); } catch { finalBytes = out; }
      }
      if (srcSeg.value === 'text' || (decrypt && srcSeg.value !== 'hex')) {
        try { text = utf8dec(finalBytes); } catch { text = ''; }
      }
      outTA.value = 'HEX: ' + bytesToHex(out) + '\nBASE64: ' + b64enc(out) + (text ? '\nTEXT: ' + text : '');
      msg.textContent = (decrypt ? '✓ 解密成功' : '✓ 加密成功') + (padded ? '（已 PKCS#7 填充）' : '');
      msg.className = 'hint ok';
    } catch (e) {
      msg.textContent = '⚠ ' + e.message;
      msg.className = 'hint err';
    }
  };

  function unpad(bytes) {
    if (!bytes.length || bytes.length % 8) throw new Error('bad');
    const p = bytes[bytes.length - 1];
    if (p < 1 || p > 8) throw new Error('bad');
    for (let i = bytes.length - p; i < bytes.length; i++) if (bytes[i] !== p) throw new Error('bad');
    return bytes.subarray(0, bytes.length - p);
  }

  box.append(
    hint(`${name} · 密钥/IV/数据均按 hex 输入 · 文本输入自动 UTF-8 编码`),
    row(el('span', { class: 'hint', text: '密钥' }), keyIn),
    row(modeSeg.el, el('span', { class: 'hint', text: 'IV' }), ivIn, srcSeg.el, padCheck),
    mainRow(input, outTA),
    row(
      btn('加密', true, () => run(false)),
      btn('解密', false, () => run(true)),
      btn('复制 HEX', false, () => { const m = /^HEX: ([0-9A-F]+)/.exec(outTA.value); if (m) copy(m[1]); }),
    ),
    msg,
  );
  ivIn.style.display = '';
  modeSeg.el.addEventListener('click', () => setTimeout(() => { ivIn.parentElement.style.opacity = modeSeg.value === 'cbc' ? '' : '0.45'; }, 0));
}