/* 开发者工具箱：AES - 加密/解密（WebCrypto：GCM / CBC） */
import { el, inp, ta, row, mainRow, btn, hint, copy, seg } from '../ui.js';
import { enc, dec, bytesToHex, hexToBytes, b64enc, b64dec, pad16, unpad16 } from './wcbits.js';

export default {
  id: 'aes',
  name: 'AES',
  setup(box) {
    const algoSeg = seg([['gcm', 'GCM（认证）'], ['cbc', 'CBC']], 'gcm');
    const fmtSeg = seg([['hex', 'HEX'], ['b64', 'Base64']], 'hex');
    const keyIn = inp({ placeholder: '密钥（16/24/32 字节，按下方格式输入）', class: 'mono grow' });
    const ivIn = inp({ placeholder: algoSeg.value === 'gcm' ? 'IV（12 字节推荐）' : 'IV（16 字节）', class: 'mono', style: { width: '240px' } });
    const input = ta('输入文本…', 'grow');
    const outTA = ta('结果', 'grow out');
    const msg = el('div', { class: 'hint', text: '' });

    const parseVal = (s) => (fmtSeg.value === 'b64' ? b64dec(String(s).trim()) : hexToBytes(s));

    const importKey = async (raw, usages) => {
      if (![16, 24, 32].includes(raw.length)) throw new Error('AES 密钥须为 16/24/32 字节');
      return crypto.subtle.importKey('raw', raw, { name: 'AES-' + algoSeg.value.toUpperCase() }, false, usages);
    };

    const run = async (decrypt) => {
      try {
        const key = parseVal(keyIn.value);
        const iv = parseVal(ivIn.value);
        const alg = algoSeg.value.toUpperCase();
        if (decrypt) {
          const blob = b64dec(input.value.trim().split('\n')[0].replace(/^(HEX|BASE64|TEXT):\s*/i, ''));
          const k = await importKey(key, ['decrypt']);
          let plain;
          if (alg === 'GCM') {
            /* 约定：输出 blob = 密文 || 16 字节 tag */
            if (blob.length < 17) throw new Error('GCM 数据过短');
            const ct = blob.subarray(0, blob.length - 16);
            const tag = blob.subarray(blob.length - 16);
            plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, tag }, k, ct);
          } else {
            const padded = await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, k, blob);
            plain = unpad16(new Uint8Array(padded));
          }
          outTA.value = 'TEXT: ' + dec.decode(plain) + '\nHEX: ' + bytesToHex(new Uint8Array(plain));
          msg.textContent = '✓ 解密成功'; msg.className = 'hint ok';
        } else {
          const k = await importKey(key, ['encrypt']);
          const data = enc.encode(input.value);
          let outBytes;
          if (alg === 'GCM') {
            const buf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, data);
            outBytes = new Uint8Array(buf); /* 已含 tag */
          } else {
            const buf = await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, k, pad16(data));
            outBytes = new Uint8Array(buf);
          }
          outTA.value = 'BASE64: ' + b64enc(outBytes) + '\nHEX: ' + bytesToHex(outBytes);
          msg.textContent = '✓ 加密成功' + (alg === 'GCM' ? '（末尾 16 字节为认证 tag）' : ''); msg.className = 'hint ok';
        }
      } catch (e) {
        msg.textContent = '⚠ ' + e.message; msg.className = 'hint err';
      }
    };

    algoSeg.el.addEventListener('click', () => setTimeout(() => {
      ivIn.placeholder = algoSeg.value === 'gcm' ? 'IV（12 字节推荐）' : 'IV（16 字节）';
    }, 0));

    box.append(
      hint('AES（WebCrypto）· GCM 提供认证加密；CBC 自动 PKCS#7 填充 · 密钥/IV 支持 HEX 或 Base64'),
      row(algoSeg.el, fmtSeg.el),
      row(el('span', { class: 'hint', text: '密钥' }), keyIn),
      row(el('span', { class: 'hint', text: 'IV' }), ivIn),
      mainRow(input, outTA),
      row(btn('加密', true, () => run(false)), btn('解密', false, () => run(true)), btn('复制结果', false, () => copy(outTA.value))),
      msg,
    );
    keyIn.value = '000102030405060708090a0b0c0d0e0f';
    ivIn.value = '000102030405060708090a0b';
  },
};