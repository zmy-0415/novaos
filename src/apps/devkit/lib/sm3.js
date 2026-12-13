/* SM3 密码杂凑算法 —— GB/T 32905-2016（与原国家标准化管理办法《SM3 密码杂凑算法》一致）
 * 纯 JS 实现，无 DOM 依赖，可在 Node（>=14）与浏览器中 import。
 * 语法限制：仅 ES2020（Node 14），不使用 replaceAll / Object.hasOwn / 顶层 await 等。
 */

const IV = [
  0x7380166f, 0x4914b2b9, 0x172442d7, 0xda8a0600,
  0xa96f30bc, 0x163138aa, 0xe38dee4d, 0xb0fb0e4e,
];

function rotl(x, n) {
  n &= 31;
  return n === 0 ? x >>> 0 : ((x << n) | (x >>> (32 - n))) >>> 0;
}

function P0(x) {
  return (x ^ rotl(x, 9) ^ rotl(x, 17)) >>> 0;
}

function P1(x) {
  return (x ^ rotl(x, 15) ^ rotl(x, 23)) >>> 0;
}

/* FF/XOR 与 GG/选择 函数（j < 16 与 j >= 16 两种形态） */
function FF0(x, y, z) { return (x ^ y ^ z) >>> 0; }
function FF1(x, y, z) { return ((x & y) | (x & z) | (y & z)) >>> 0; }
function GG0(x, y, z) { return (x ^ y ^ z) >>> 0; }
function GG1(x, y, z) { return ((x & y) | ((~x >>> 0) & z)) >>> 0; }

/**
 * 对字节数组做 SM3 摘要。
 * @param {number[]|Uint8Array} msg 字节数组
 * @returns {number[]} 32 字节摘要
 */
export function sm3Digest(msg) {
  const bytes = msg instanceof Uint8Array ? Array.from(msg) : msg;
  const bitLen = bytes.length * 8;

  /* --- 填充：0x80 + 0^k + 64bit 大端长度，总长对 512bit(64B) 取模为 0 --- */
  const padded = bytes.slice();
  padded.push(0x80);
  while (padded.length % 64 !== 56) padded.push(0x00);
  /* bitLen 用两个 32 位大端字表示（消息长度 < 2^53 bit 时高位为 0） */
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  padded.push((hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff);
  padded.push((lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff);

  /* --- 迭代压缩 --- */
  const V = IV.slice();
  const W = new Array(68);

  for (let b = 0; b < padded.length; b += 64) {
    for (let i = 0; i < 16; i++) {
      W[i] = ((padded[b + i * 4] << 24) | (padded[b + i * 4 + 1] << 16) |
        (padded[b + i * 4 + 2] << 8) | padded[b + i * 4 + 3]) >>> 0;
    }
    for (let j = 16; j < 68; j++) {
      W[j] = (P1((W[j - 16] ^ W[j - 9] ^ rotl(W[j - 3], 15)) >>> 0) ^
        rotl(W[j - 13], 7) ^ W[j - 6]) >>> 0;
    }

    let a = V[0], bb = V[1], c = V[2], d = V[3];
    let e = V[4], f = V[5], g = V[6], h = V[7];

    for (let j = 0; j < 64; j++) {
      const t = j < 16 ? 0x79cc4519 : 0x7a879d8a;
      const ff = j < 16 ? FF0(a, bb, c) : FF1(a, bb, c);
      const gg = j < 16 ? GG0(e, f, g) : GG1(e, f, g);
      const ss1 = rotl((rotl(a, 12) + e + rotl(t, j)) >>> 0, 7);
      const ss2 = (ss1 ^ rotl(a, 12)) >>> 0;
      const tt1 = (ff + d + ss2 + ((W[j] ^ W[j + 4]) >>> 0)) >>> 0;
      const tt2 = (gg + h + ss1 + W[j]) >>> 0;
      d = c;
      c = rotl(bb, 9);
      bb = a;
      a = tt1;
      h = g;
      g = rotl(f, 19);
      f = e;
      e = P0(tt2);
    }

    /* GB/T 32905-2016：V(i+1) = V(i) ⊕ ABCDEFGH */
    V[0] = (V[0] ^ a) >>> 0;
    V[1] = (V[1] ^ bb) >>> 0;
    V[2] = (V[2] ^ c) >>> 0;
    V[3] = (V[3] ^ d) >>> 0;
    V[4] = (V[4] ^ e) >>> 0;
    V[5] = (V[5] ^ f) >>> 0;
    V[6] = (V[6] ^ g) >>> 0;
    V[7] = (V[7] ^ h) >>> 0;
  }

  const out = [];
  for (let i = 0; i < 8; i++) {
    out.push((V[i] >>> 24) & 0xff, (V[i] >>> 16) & 0xff, (V[i] >>> 8) & 0xff, V[i] & 0xff);
  }
  return out;
}

function toHex(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    s += (bytes[i] >>> 4).toString(16);
    s += (bytes[i] & 0x0f).toString(16);
  }
  return s;
}

/** UTF-8 字符串 → 字节数组（优先用 TextEncoder，Node>=11 / 现代浏览器均可用） */
export function utf8Bytes(str) {
  if (typeof TextEncoder !== 'undefined') {
    return Array.from(new TextEncoder().encode(str));
  }
  /* 兜底实现（处理代理对） */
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

/**
 * SM3 摘要。
 * @param {string|number[]|Uint8Array} input 字符串按 UTF-8 处理；数组按字节处理
 * @returns {string} 64 位小写十六进制摘要
 */
export function sm3(input) {
  const bytes = typeof input === 'string' ? utf8Bytes(input) : input;
  return toHex(sm3Digest(bytes));
}

export default sm3;