/* NovaOS 开发者工具箱：HMAC（RFC 2104），基于 lib/md5.js 与 lib/sha.js 的纯 JS 实现 */
import { md5Bytes, hex } from './md5.js';
import { sha1Bytes, sha256Bytes, sha384Bytes, sha512Bytes } from './sha.js';

const ALGS = {
  md5: { fn: md5Bytes, block: 64 },
  sha1: { fn: sha1Bytes, block: 64 },
  sha256: { fn: sha256Bytes, block: 64 },
  sha384: { fn: sha384Bytes, block: 128 },
  sha512: { fn: sha512Bytes, block: 128 },
};

function concat(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a); out.set(b, a.length);
  return out;
}

/** hmacBytes(alg, keyBytes, msgBytes) → Uint8Array 摘要 */
export function hmacBytes(alg, keyBytes, msgBytes) {
  const a = ALGS[alg];
  if (!a) throw new Error('未知算法: ' + alg);
  let key = keyBytes;
  if (key.length > a.block) key = a.fn(key);
  const k = new Uint8Array(a.block);
  k.set(key);
  const ipad = new Uint8Array(a.block);
  const opad = new Uint8Array(a.block);
  for (let i = 0; i < a.block; i++) { ipad[i] = k[i] ^ 0x36; opad[i] = k[i] ^ 0x5c; }
  const inner = a.fn(concat(ipad, msgBytes));
  return a.fn(concat(opad, inner));
}

/** hmac(alg, keyStr, msgStr) → hex */
export function hmac(alg, keyStr, msgStr) {
  const enc = new TextEncoder();
  return hex(hmacBytes(alg, enc.encode(String(keyStr == null ? '' : keyStr)), enc.encode(String(msgStr == null ? '' : msgStr))));
}

/** 支持的算法名列表（UI 用） */
export const HMAC_ALGS = Object.keys(ALGS);