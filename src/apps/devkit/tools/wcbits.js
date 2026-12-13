/* WebCrypto 工具共享辅助（内部模块，非工具入口） */

export const enc = new TextEncoder();
export const dec = new TextDecoder();

export function bytesToHex(bytes) {
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}
export function hexToBytes(s) {
  const clean = String(s || '').replace(/[^0-9a-fA-F]/g, '');
  if (clean.length % 2 !== 0) throw new Error('hex 长度须为偶数');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}
export function b64enc(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
export function b64dec(s) {
  const bin = atob(String(s).trim().replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function b64urlEnc(bytes) {
  return b64enc(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64urlDec(s) {
  let t = String(s).replace(/-/g, '+').replace(/_/g, '/');
  while (t.length % 4) t += '=';
  return b64dec(t);
}

/** DER → PEM（pemHeader 如 'PUBLIC KEY'） */
export function derToPem(der, pemHeader) {
  const b64 = b64enc(der);
  const lines = b64.match(/.{1,64}/g) || [];
  return `-----BEGIN ${pemHeader}-----\n${lines.join('\n')}\n-----END ${pemHeader}-----`;
}
/** PEM → DER */
export function pemToDer(pem) {
  const m = /-----BEGIN [^-]+-----([\s\S]+?)-----END [^-]+-----/.exec(String(pem));
  if (!m) throw new Error('未找到 PEM 块');
  return b64dec(m[1]);
}

/** PKCS#7 填充（块长 16） */
export function pad16(bytes) {
  const padLen = 16 - (bytes.length % 16);
  const out = new Uint8Array(bytes.length + padLen);
  out.set(bytes);
  out.fill(padLen, bytes.length);
  return out;
}
export function unpad16(bytes) {
  if (!bytes.length || bytes.length % 16) throw new Error('长度非法');
  const p = bytes[bytes.length - 1];
  if (p < 1 || p > 16) throw new Error('填充非法');
  for (let i = bytes.length - p; i < bytes.length; i++) if (bytes[i] !== p) throw new Error('填充非法');
  return bytes.subarray(0, bytes.length - p);
}