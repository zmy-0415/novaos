/* NovaOS 开发者工具箱：SHA 纯 JS 实现（SHA-1 / SHA-256 / SHA-384 / SHA-512）
 * SHA-2 的初始值与 K 表按标准定义由前 N 个素数的平方根/立方根小数部分精确推导
 * （BigInt 整数开方，Newton 迭代），避免手抄常量出错。
 * 无 DOM 依赖，node 可 import。Node 14 语法（BigInt 可用）。
 */
import { hex } from './md5.js';

/* ---------- BigInt 精确整数开方 ---------- */
function bpow(b, e) { let r = 1n; for (let i = 0n; i < e; i++) r *= b; return r; }
/** floor(n^(1/k))，Newton 迭代自上而下收敛 */
function iroot(n, k) {
  if (n <= 0n) return 0n;
  const kb = BigInt(k);
  let x = 1n << (BigInt(n.toString(2).length) / kb + 1n);
  for (;;) {
    const y = ((kb - 1n) * x + n / bpow(x, kb - 1n)) / kb;
    if (y >= x) break;
    x = y;
  }
  return x;
}

/* 前 80 个素数（SHA-512 K 表需要 80 个） */
function primesUpTo(n) {
  const out = [];
  outer: for (let c = 2; c <= n; c++) {
    for (let d = 2; d * d <= c; d++) if (c % d === 0) continue outer;
    out.push(c);
  }
  return out;
}
const PRIMES = primesUpTo(420);

const M32 = 0xffffffffn;
/** floor(frac(cbrt p) · 2^32) */
const K32 = (p) => Number(iroot(BigInt(p) << 96n, 3n) & M32);
/** floor(frac(sqrt p) · 2^32) */
const H32 = (p) => Number(iroot(BigInt(p) << 64n, 2n) & M32);
const MASK64 = (1n << 64n) - 1n;
/** floor(frac(cbrt p) · 2^64) */
const K64 = (p) => iroot(BigInt(p) << 192n, 3n) & MASK64;
/** floor(frac(sqrt p) · 2^64) */
const H64 = (p) => iroot(BigInt(p) << 128n, 2n) & MASK64;

const SHA256_IV = PRIMES.slice(0, 8).map(H32);
const SHA256_K = PRIMES.slice(0, 64).map(K32);
const SHA512_IV = PRIMES.slice(0, 8).map(H64);
const SHA512_K = PRIMES.slice(0, 80).map(K64);

/* ---------- SHA-1 ---------- */
const SHA1_IV = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
function sha1Bytes(bytes) {
  const n = bytes.length;
  const padded = (((n + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(padded);
  buf.set(bytes); buf[n] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(padded - 4, (n * 8) >>> 0);
  let H = SHA1_IV.slice();
  const W = new Uint32Array(80);
  const rotl = (x, c) => (x << c) | (x >>> (32 - c));
  for (let off = 0; off < padded; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 80; i++) W[i] = rotl(W[i - 3] ^ W[i - 8] ^ W[i - 14] ^ W[i - 16], 1);
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4];
    for (let i = 0; i < 80; i++) {
      let f, k;
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
      else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
      else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
      else { f = b ^ c ^ d; k = 0xca62c1d6; }
      const t = (rotl(a, 5) + f + e + k + W[i]) >>> 0;
      e = d; d = c; c = rotl(b, 30); b = a; a = t;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0; H[4] = (H[4] + e) >>> 0;
  }
  const out = new Uint8Array(20);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 5; i++) ov.setUint32(i * 4, H[i]);
  return out;
}

/* ---------- SHA-256 ---------- */
function sha256Bytes(bytes) {
  const n = bytes.length;
  const padded = (((n + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(padded);
  buf.set(bytes); buf[n] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(padded - 8, Math.floor(n * 8 / 4294967296));
  dv.setUint32(padded - 4, (n * 8) >>> 0);
  const H = SHA256_IV.slice();
  const W = new Uint32Array(64);
  const rotl = (x, c) => (x >>> c) | (x << (32 - c));
  for (let off = 0; off < padded; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotl(W[i - 15], 7) ^ rotl(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotl(W[i - 2], 17) ^ rotl(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const S1 = rotl(e, 6) ^ rotl(e, 11) ^ rotl(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + W[i]) >>> 0;
      const S0 = rotl(a, 2) ^ rotl(a, 13) ^ rotl(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i]);
  return out;
}

/* ---------- SHA-512（BigInt 64 位） ---------- */
function sha512Core(bytes, ivBig) {
  const n = bytes.length;
  const padded = (((n + 16) >> 7) + 1) << 7;
  const buf = new Uint8Array(padded);
  buf.set(bytes); buf[n] = 0x80;
  const dv = new DataView(buf.buffer);
  /* 128 位长度：高 64 位置 0（消息 < 2^64 字节），低 64 位 = n*8 */
  dv.setUint32(padded - 8, Math.floor(n * 8 / 4294967296));
  dv.setUint32(padded - 4, (n * 8) >>> 0);
  const H = ivBig.slice();
  const W = new Array(80).fill(0n);
  const rotR = (x, c) => ((x >> BigInt(c)) | (x << BigInt(64 - c))) & MASK64;
  for (let off = 0; off < padded; off += 128) {
    for (let i = 0; i < 16; i++) W[i] = (BigInt(dv.getUint32(off + i * 8)) << 32n) | BigInt(dv.getUint32(off + i * 8 + 4));
    for (let i = 16; i < 80; i++) {
      const s0 = rotR(W[i - 15], 1) ^ rotR(W[i - 15], 8) ^ (W[i - 15] >> 7n);
      const s1 = rotR(W[i - 2], 19) ^ rotR(W[i - 2], 61) ^ (W[i - 2] >> 6n);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) & MASK64;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 80; i++) {
      const S1 = rotR(e, 14) ^ rotR(e, 18) ^ rotR(e, 41);
      const ch = (e & f) ^ (~e & g & MASK64);
      const t1 = (h + S1 + ch + SHA512_K[i] + W[i]) & MASK64;
      const S0 = rotR(a, 28) ^ rotR(a, 34) ^ rotR(a, 39);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) & MASK64;
      h = g; g = f; f = e; e = (d + t1) & MASK64; d = c; c = b; b = a; a = (t1 + t2) & MASK64;
    }
    H[0] = (H[0] + a) & MASK64; H[1] = (H[1] + b) & MASK64; H[2] = (H[2] + c) & MASK64; H[3] = (H[3] + d) & MASK64;
    H[4] = (H[4] + e) & MASK64; H[5] = (H[5] + f) & MASK64; H[6] = (H[6] + g) & MASK64; H[7] = (H[7] + h) & MASK64;
  }
  const out = new Uint8Array(64);
  for (let i = 0; i < 8; i++) {
    const v = H[i];
    out[i * 8] = Number((v >> 56n) & 0xffn); out[i * 8 + 1] = Number((v >> 48n) & 0xffn);
    out[i * 8 + 2] = Number((v >> 40n) & 0xffn); out[i * 8 + 3] = Number((v >> 32n) & 0xffn);
    out[i * 8 + 4] = Number((v >> 24n) & 0xffn); out[i * 8 + 5] = Number((v >> 16n) & 0xffn);
    out[i * 8 + 6] = Number((v >> 8n) & 0xffn); out[i * 8 + 7] = Number(v & 0xffn);
  }
  return out;
}
function sha512Bytes(bytes) { return sha512Core(bytes, SHA512_IV); }
/* SHA-384 初始值 = 第 9~16 个素数平方根的小数部分（FIPS 180-4） */
const SHA384_IV = PRIMES.slice(8, 16).map(H64);
function sha384Bytes(bytes) { return sha512Core(bytes, SHA384_IV).slice(0, 48); }

/* ---------- 字符串入口 ---------- */
const enc = (s) => new TextEncoder().encode(String(s == null ? '' : s));
export const sha1 = (s) => hex(sha1Bytes(enc(s)));
export const sha256 = (s) => hex(sha256Bytes(enc(s)));
export const sha384 = (s) => hex(sha384Bytes(enc(s)));
export const sha512 = (s) => hex(sha512Bytes(enc(s)));
export { sha1Bytes, sha256Bytes, sha384Bytes, sha512Bytes };