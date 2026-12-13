/* NovaOS 开发者工具箱：RC4 流密码（对称加解密） */

/** rc4Bytes(keyBytes, dataBytes) → 同长度 Uint8Array */
export function rc4Bytes(keyBytes, dataBytes) {
  const S = new Uint8Array(256);
  for (let i = 0; i < 256; i++) S[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + S[i] + keyBytes[i % keyBytes.length]) & 0xff;
    const t = S[i]; S[i] = S[j]; S[j] = t;
  }
  const out = new Uint8Array(dataBytes.length);
  let a = 0, b = 0;
  for (let i = 0; i < dataBytes.length; i++) {
    a = (a + 1) & 0xff;
    b = (b + S[a]) & 0xff;
    const t = S[a]; S[a] = S[b]; S[b] = t;
    out[i] = dataBytes[i] ^ S[(S[a] + S[b]) & 0xff];
  }
  return out;
}

import { hex } from './md5.js';

/** rc4(keyStr, dataStr) → hex 密文（对称：同操作即解密） */
export function rc4(keyStr, dataStr) {
  const enc = new TextEncoder();
  return hex(rc4Bytes(enc.encode(String(keyStr)), enc.encode(String(dataStr))));
}

/** rc4Hex(keyHex, dataHex) → hex（任意二进制安全） */
export function rc4Hex(keyHex, dataHex) {
  const toB = (h) => {
    const s = String(h || '').replace(/[^0-9a-fA-F]/g, '');
    const out = new Uint8Array(s.length >> 1);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
    return out;
  };
  return hex(rc4Bytes(toB(keyHex), toB(dataHex)));
}