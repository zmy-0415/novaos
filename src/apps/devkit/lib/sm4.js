/* SM4 分组密码算法 —— GB/T 32907.4-2016（128bit 分组 / 128bit 密钥，ECB/CBC，PKCS#7 填充）
 * 纯 JS 实现，无 DOM 依赖，可在 Node（>=14）与浏览器中 import。
 * S-Box 与系统参数 FK、不变量 CK 取自 GB/T 32907.4-2016 标准（实现参考 sm-crypto，MIT）。
 */

/* eslint-disable no-bitwise */

const SBOX = [
  0xd6, 0x90, 0xe9, 0xfe, 0xcc, 0xe1, 0x3d, 0xb7, 0x16, 0xb6, 0x14, 0xc2, 0x28, 0xfb, 0x2c, 0x05,
  0x2b, 0x67, 0x9a, 0x76, 0x2a, 0xbe, 0x04, 0xc3, 0xaa, 0x44, 0x13, 0x26, 0x49, 0x86, 0x06, 0x99,
  0x9c, 0x42, 0x50, 0xf4, 0x91, 0xef, 0x98, 0x7a, 0x33, 0x54, 0x0b, 0x43, 0xed, 0xcf, 0xac, 0x62,
  0xe4, 0xb3, 0x1c, 0xa9, 0xc9, 0x08, 0xe8, 0x95, 0x80, 0xdf, 0x94, 0xfa, 0x75, 0x8f, 0x3f, 0xa6,
  0x47, 0x07, 0xa7, 0xfc, 0xf3, 0x73, 0x17, 0xba, 0x83, 0x59, 0x3c, 0x19, 0xe6, 0x85, 0x4f, 0xa8,
  0x68, 0x6b, 0x81, 0xb2, 0x71, 0x64, 0xda, 0x8b, 0xf8, 0xeb, 0x0f, 0x4b, 0x70, 0x56, 0x9d, 0x35,
  0x1e, 0x24, 0x0e, 0x5e, 0x63, 0x58, 0xd1, 0xa2, 0x25, 0x22, 0x7c, 0x3b, 0x01, 0x21, 0x78, 0x87,
  0xd4, 0x00, 0x46, 0x57, 0x9f, 0xd3, 0x27, 0x52, 0x4c, 0x36, 0x02, 0xe7, 0xa0, 0xc4, 0xc8, 0x9e,
  0xea, 0xbf, 0x8a, 0xd2, 0x40, 0xc7, 0x38, 0xb5, 0xa3, 0xf7, 0xf2, 0xce, 0xf9, 0x61, 0x15, 0xa1,
  0xe0, 0xae, 0x5d, 0xa4, 0x9b, 0x34, 0x1a, 0x55, 0xad, 0x93, 0x32, 0x30, 0xf5, 0x8c, 0xb1, 0xe3,
  0x1d, 0xf6, 0xe2, 0x2e, 0x82, 0x66, 0xca, 0x60, 0xc0, 0x29, 0x23, 0xab, 0x0d, 0x53, 0x4e, 0x6f,
  0xd5, 0xdb, 0x37, 0x45, 0xde, 0xfd, 0x8e, 0x2f, 0x03, 0xff, 0x6a, 0x72, 0x6d, 0x6c, 0x5b, 0x51,
  0x8d, 0x1b, 0xaf, 0x92, 0xbb, 0xdd, 0xbc, 0x7f, 0x11, 0xd9, 0x5c, 0x41, 0x1f, 0x10, 0x5a, 0xd8,
  0x0a, 0xc1, 0x31, 0x88, 0xa5, 0xcd, 0x7b, 0xbd, 0x2d, 0x74, 0xd0, 0x12, 0xb8, 0xe5, 0xb4, 0xb0,
  0x89, 0x69, 0x97, 0x4a, 0x0c, 0x96, 0x77, 0x7e, 0x65, 0xb9, 0xf1, 0x09, 0xc5, 0x6e, 0xc6, 0x84,
  0x18, 0xf0, 0x7d, 0xec, 0x3a, 0xdc, 0x4d, 0x20, 0x79, 0xee, 0x5f, 0x3e, 0xd7, 0xcb, 0x39, 0x48,
];

/* 系统参数 FK */
const FK = [0xa3b1bac6, 0x56aa3350, 0x677d9197, 0xb27022dc];

/* 固定参数 CK */
const CK = [
  0x00070e15, 0x1c232a31, 0x383f464d, 0x545b6269,
  0x70777e85, 0x8c939aa1, 0xa8afb6bd, 0xc4cbd2d9,
  0xe0e7eef5, 0xfc030a11, 0x181f262d, 0x343b4249,
  0x50575e65, 0x6c737a81, 0x888f969d, 0xa4abb2b9,
  0xc0c7ced5, 0xdce3eaf1, 0xf8ff060d, 0x141b2229,
  0x30373e45, 0x4c535a61, 0x686f767d, 0x848b9299,
  0xa0a7aeb5, 0xbcc3cad1, 0xd8dfe6ed, 0xf4fb0209,
  0x10171e25, 0x2c333a41, 0x484f565d, 0x646b7279,
];

function rotl(x, n) {
  const s = n & 31;
  return s === 0 ? x >>> 0 : ((x << s) | (x >>> (32 - s))) >>> 0;
}

/* 非线性变换 τ：对 32bit 字的 4 个字节分别过 S-Box */
function tau(x) {
  return (((SBOX[(x >>> 24) & 0xff] << 24) |
    (SBOX[(x >>> 16) & 0xff] << 16) |
    (SBOX[(x >>> 8) & 0xff] << 8) |
    SBOX[x & 0xff]) >>> 0);
}

/* 加密轮函数中的线性变换 L */
function lRound(x) {
  return (x ^ rotl(x, 2) ^ rotl(x, 10) ^ rotl(x, 18) ^ rotl(x, 24)) >>> 0;
}

/* 密钥扩展中的线性变换 L' */
function lKey(x) {
  return (x ^ rotl(x, 13) ^ rotl(x, 23)) >>> 0;
}

/**
 * 密钥扩展：128bit 密钥 → 32 个轮密钥
 * @param {number[]} key 16 字节
 * @param {boolean} forDecrypt true 时输出反序轮密钥（解密用）
 * @returns {number[]} 32 个轮密钥
 */
export function sm4ExpandKey(key, forDecrypt) {
  if (!Array.isArray(key) || key.length !== 16) throw new Error('SM4 密钥必须为 16 字节');
  const x = new Array(4);
  for (let i = 0; i < 4; i++) {
    x[i] = ((key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3]) >>> 0;
    x[i] = (x[i] ^ FK[i]) >>> 0;
  }
  const rk = new Array(32);
  /* 滚动窗口：x[0..3] 依次对应当前 x[i..i+3]；rk[i] = x[i] ^ L'(τ(x[i+1]^x[i+2]^x[i+3]^CK[i])) */
  for (let i = 0; i < 32; i++) {
    const t = (x[1] ^ x[2] ^ x[3] ^ CK[i]) >>> 0;
    const tmp = (x[0] ^ lKey(tau(t))) >>> 0;
    rk[i] = tmp;
    x[0] = x[1]; x[1] = x[2]; x[2] = x[3]; x[3] = tmp;
  }
  if (forDecrypt) rk.reverse();
  return rk;
}

/**
 * 单块加解密（32 轮，Feistel 结构）
 * @param {number[]} input 16 字节
 * @param {number[]} rk 32 个轮密钥
 * @returns {number[]} 16 字节
 */
export function sm4CryptBlock(input, rk) {
  const x = new Array(36);
  for (let i = 0; i < 4; i++) {
    x[i] = ((input[4 * i] << 24) | (input[4 * i + 1] << 16) | (input[4 * i + 2] << 8) | input[4 * i + 3]) >>> 0;
  }
  for (let i = 0; i < 32; i++) {
    const t = (x[i + 1] ^ x[i + 2] ^ x[i + 3] ^ rk[i]) >>> 0;
    x[i + 4] = (x[i] ^ lRound(tau(t))) >>> 0;
  }
  const out = new Array(16);
  for (let j = 0; j < 4; j++) {
    const w = x[35 - j]; // 反序输出 (x[35], x[34], x[33], x[32])
    out[j * 4] = (w >>> 24) & 0xff;
    out[j * 4 + 1] = (w >>> 16) & 0xff;
    out[j * 4 + 2] = (w >>> 8) & 0xff;
    out[j * 4 + 3] = w & 0xff;
  }
  return out;
}

/* ---------- 工具：hex / utf8 转换 ---------- */

export function hexToBytes(hex) {
  const s = String(hex).trim();
  if (!/^[0-9a-fA-F]*$/.test(s)) throw new Error('非法的十六进制字符串');
  if (s.length % 2 !== 0) throw new Error('十六进制字符串长度必须为偶数');
  const out = [];
  for (let i = 0; i < s.length; i += 2) out.push(parseInt(s.substr(i, 2), 16));
  return out;
}

export function bytesToHex(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    s += (bytes[i] >>> 4).toString(16);
    s += (bytes[i] & 0x0f).toString(16);
  }
  return s;
}

function utf8ToBytes(str) {
  if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(str));
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let cp = str.codePointAt(i);
    if (cp > 0xffff) i++;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return out;
}

function bytesToUtf8(bytes) {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(bytes));
  }
  let s = '';
  for (let i = 0; i < bytes.length;) {
    const b = bytes[i];
    let cp;
    if (b < 0x80) { cp = b; i += 1; }
    else if (b < 0xe0) { cp = ((b & 0x1f) << 6) | (bytes[i + 1] & 0x3f); i += 2; }
    else if (b < 0xf0) { cp = ((b & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f); i += 3; }
    else { cp = ((b & 0x07) << 18) | ((bytes[i + 1] & 0x3f) << 12) | ((bytes[i + 2] & 0x3f) << 6) | (bytes[i + 3] & 0x3f); i += 4; }
    s += String.fromCodePoint(cp);
  }
  return s;
}

/* ---------- PKCS#7 ---------- */

function pkcs7Pad(bytes) {
  const n = 16 - (bytes.length % 16);
  const out = bytes.slice();
  for (let i = 0; i < n; i++) out.push(n);
  return out;
}

function pkcs7Unpad(bytes) {
  if (bytes.length === 0 || bytes.length % 16 !== 0) throw new Error('密文长度非法（必须为 16 字节的倍数）');
  const n = bytes[bytes.length - 1];
  if (n < 1 || n > 16) throw new Error('PKCS#7 填充非法');
  for (let i = bytes.length - n; i < bytes.length; i++) {
    if (bytes[i] !== n) throw new Error('PKCS#7 填充非法');
  }
  return bytes.slice(0, bytes.length - n);
}

/* ---------- 模式封装 ---------- */

/**
 * SM4 加密（字节级）
 * @param {number[]} plain 明文字节
 * @param {number[]} key 16 字节密钥
 * @param {{mode?: 'ecb'|'cbc', iv?: number[]}} opts
 * @returns {number[]} 密文字节（含 PKCS#7 填充）
 */
export function sm4EncryptBytes(plain, key, opts = {}) {
  const mode = opts.mode || 'ecb';
  const rk = sm4ExpandKey(key, false);
  let data = pkcs7Pad(plain);
  const out = [];
  let prev = opts.iv || null;
  if (mode === 'cbc') {
    if (!prev || prev.length !== 16) throw new Error('CBC 模式需要 16 字节 IV');
  }
  for (let i = 0; i < data.length; i += 16) {
    let block = data.slice(i, i + 16);
    if (mode === 'cbc') {
      block = block.map((b, j) => b ^ prev[j]);
      prev = null; // 加密后由密文块充当下一 IV
    }
    const enc = sm4CryptBlock(block, rk);
    if (mode === 'cbc') prev = enc;
    for (let j = 0; j < 16; j++) out.push(enc[j]);
  }
  return out;
}

/**
 * SM4 解密（字节级）
 * @param {number[]} cipher 密文字节（16 的倍数）
 * @param {number[]} key 16 字节密钥
 * @param {{mode?: 'ecb'|'cbc', iv?: number[]}} opts
 * @returns {number[]} 明文字节（已去填充）
 */
export function sm4DecryptBytes(cipher, key, opts = {}) {
  const mode = opts.mode || 'ecb';
  if (!Array.isArray(cipher) || cipher.length === 0 || cipher.length % 16 !== 0) {
    throw new Error('密文长度非法（必须为 16 字节的倍数）');
  }
  const rk = sm4ExpandKey(key, true);
  let prev = opts.iv || null;
  if (mode === 'cbc' && (!prev || prev.length !== 16)) throw new Error('CBC 模式需要 16 字节 IV');
  const out = [];
  for (let i = 0; i < cipher.length; i += 16) {
    const block = cipher.slice(i, i + 16);
    const dec = sm4CryptBlock(block, rk);
    if (mode === 'cbc') {
      for (let j = 0; j < 16; j++) dec[j] = (dec[j] ^ prev[j]) & 0xff;
      prev = block;
    }
    for (let j = 0; j < 16; j++) out.push(dec[j]);
  }
  return pkcs7Unpad(out);
}

/**
 * SM4 加密：明文（UTF-8 字符串或字节数组）→ 十六进制密文
 * @param {string|number[]} text 明文
 * @param {string|number[]} key 16 字节密钥（hex 字符串或字节数组）
 * @param {{mode?: 'ecb'|'cbc', iv?: string|number[]}} opts
 */
export function sm4Encrypt(text, key, opts = {}) {
  const k = typeof key === 'string' ? hexToBytes(key) : key;
  const plain = typeof text === 'string' ? utf8ToBytes(text) : text;
  const iv = opts.iv != null ? (typeof opts.iv === 'string' ? hexToBytes(opts.iv) : opts.iv) : undefined;
  return bytesToHex(sm4EncryptBytes(plain, k, { mode: opts.mode || 'ecb', iv }));
}

/**
 * SM4 解密：十六进制密文 → 明文（UTF-8 字符串或字节数组）
 * @param {string|number[]} cipher hex 密文或字节数组
 * @param {string|number[]} key 16 字节密钥
 * @param {{mode?: 'ecb'|'cbc', iv?: string|number[], asString?: boolean}} opts
 */
export function sm4Decrypt(cipher, key, opts = {}) {
  const k = typeof key === 'string' ? hexToBytes(key) : key;
  const data = typeof cipher === 'string' ? hexToBytes(cipher) : cipher;
  const iv = opts.iv != null ? (typeof opts.iv === 'string' ? hexToBytes(opts.iv) : opts.iv) : undefined;
  const bytes = sm4DecryptBytes(data, k, { mode: opts.mode || 'ecb', iv });
  return opts.asString === false ? bytes : bytesToUtf8(bytes);
}

export default { sm4Encrypt, sm4Decrypt, sm4EncryptBytes, sm4DecryptBytes, sm4ExpandKey, sm4CryptBlock, hexToBytes, bytesToHex };