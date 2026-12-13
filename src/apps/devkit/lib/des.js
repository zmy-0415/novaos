/* NovaOS 开发者工具箱：DES 纯 JS 实现（BigInt 64 位运算）
 * 算法与表移植自 passlib crypto/des.py（BSD-2-Clause）——表见 des_tables.js（生成）。
 * 与 node crypto 的 des-ecb / des-ede3 交叉验证（tools/test_devkit3b.mjs）。
 * 注意：DES 已被证明不安全（56 位密钥），仅供学习/兼容旧数据。
 */
import { PCXROT, IE3264, SPE, CF6464 } from './des_tables.js';

const KS_MASK = 0xfcfcfcfcffffffffn;

/* 按表置换：c 为 BigInt，p 为 行×16 表（行数决定消费位数：8 行=32bit，16 行=64bit） */
function permute(c, p) {
  let out = 0n;
  for (const r of p) {
    out |= BigInt(r[Number(c & 15n)]);
    c >>= 4n;
  }
  return out;
}

/* 8 个 S-box 联合查表（E 扩展 + S 替换 + P 置换已合并进 SPE 表） */
function speXor(B) {
  return BigInt(SPE[0][Number((B >> 58n) & 0x3fn)]) ^ BigInt(SPE[1][Number((B >> 50n) & 0x3fn)]) ^
    BigInt(SPE[2][Number((B >> 42n) & 0x3fn)]) ^ BigInt(SPE[3][Number((B >> 34n) & 0x3fn)]) ^
    BigInt(SPE[4][Number((B >> 26n) & 0x3fn)]) ^ BigInt(SPE[5][Number((B >> 18n) & 0x3fn)]) ^
    BigInt(SPE[6][Number((B >> 10n) & 0x3fn)]) ^ BigInt(SPE[7][Number((B >> 2n) & 0x3fn)]);
}

/* 核心：64 位整块加/解密（decrypt=true 时子密钥逆序）。key/input 为 64 位 BigInt。 */
function desCore(key, input, decrypt) {
  /* 密钥调度：8 对（偶,奇）子密钥 = 16 轮 */
  const ksList = [];
  let ksOdd = key;
  for (const pair of PCXROT) {
    const ksEven = permute(ksOdd, pair[0]);
    ksOdd = permute(ksEven, pair[1]);
    ksList.push([ksEven & KS_MASK, ksOdd & KS_MASK]);
  }
  /* 初始表示（位重排 + IP + E 已合并进表；input=0 时自然得 0） */
  let L = permute(((input >> 31n) & 0xaaaaaaaan) | (input & 0x55555555n), IE3264);
  let R = permute(((input >> 32n) & 0xaaaaaaaan) | ((input >> 1n) & 0x55555555n), IE3264);

  /* 解密 = 正向结构 + 子密钥逆序（且每对偶/奇交换）——经典 Feistel 可逆性 */
  const schedule = decrypt ? ksList.slice().reverse().map(p => [p[1], p[0]]) : ksList;
  for (let round = 0; round < 8; round++) {
    const [ksEven, ksOdd] = schedule[round];
    let B = R ^ ksEven;
    L ^= speXor(B);
    let B2 = L ^ ksOdd;
    R ^= speXor(B2);
  }
  { const t = L; L = R; R = t; }

  /* 最终合并（IP 逆 + 位重排已合并进 CF6464） */
  const C = ((L >> 3n) & 0x0f0f0f0f00000000n) | ((L << 33n) & 0xf0f0f0f000000000n) |
    ((R >> 35n) & 0x000000000f0f0f0fn) | ((R << 1n) & 0x00000000f0f0f0f0n);
  return permute(C, CF6464);
}

/* ---------- 字节级 API ---------- */

function bytesToBig(bytes) {
  let v = 0n;
  for (const b of bytes) v = (v << 8n) | BigInt(b);
  return v;
}
function bigToBytes(v, len) {
  const out = new Uint8Array(len);
  for (let i = len - 1; i >= 0; i--) { out[i] = Number(v & 0xffn); v >>= 8n; }
  return out;
}

/** DES 单块加/解密。keyBytes: 8 字节（奇偶校验位忽略）；block: 8 字节。 */
export function desBlock(keyBytes, blockBytes, decrypt = false) {
  if (keyBytes.length !== 8) throw new Error('DES 密钥须为 8 字节');
  if (blockBytes.length !== 8) throw new Error('DES 块须为 8 字节');
  const out = desCore(bytesToBig(keyBytes), bytesToBig(blockBytes), !!decrypt);
  return bigToBytes(out, 8);
}

/** DES ECB。数据长度须为 8 的倍数（调用方负责填充）。 */
export function desEcb(keyBytes, dataBytes, decrypt = false) {
  if (dataBytes.length % 8 !== 0) throw new Error('ECB 数据长度须为 8 的倍数');
  const out = new Uint8Array(dataBytes.length);
  for (let i = 0; i < dataBytes.length; i += 8) {
    out.set(desBlock(keyBytes, dataBytes.subarray(i, i + 8), decrypt), i);
  }
  return out;
}

/** DES CBC。数据长度须为 8 的倍数；IV 8 字节。 */
export function desCbc(keyBytes, ivBytes, dataBytes, decrypt = false) {
  if (ivBytes.length !== 8) throw new Error('IV 须为 8 字节');
  if (dataBytes.length % 8 !== 0) throw new Error('CBC 数据长度须为 8 的倍数');
  const out = new Uint8Array(dataBytes.length);
  let prev = ivBytes;
  for (let i = 0; i < dataBytes.length; i += 8) {
    const blk = dataBytes.subarray(i, i + 8);
    if (!decrypt) {
      const xored = new Uint8Array(8);
      for (let j = 0; j < 8; j++) xored[j] = blk[j] ^ prev[j];
      const enc = desBlock(keyBytes, xored, false);
      out.set(enc, i);
      prev = enc;
    } else {
      const dec = desBlock(keyBytes, blk, true);
      for (let j = 0; j < 8; j++) out[i + j] = dec[j] ^ prev[j];
      prev = blk;
    }
  }
  return out;
}

/* ---------- 编码辅助 ---------- */

export function hexToBytes(s) {
  const clean = String(s || '').replace(/[^0-9a-fA-F]/g, '');
  if (clean.length % 2 !== 0) throw new Error('hex 长度须为偶数');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}
export function bytesToHex(bytes) {
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** PKCS#7 填充（块长 8） */
export function pad8(bytes) {
  const padLen = 8 - (bytes.length % 8);
  const out = new Uint8Array(bytes.length + padLen);
  out.set(bytes);
  out.fill(padLen, bytes.length);
  return out;
}
/** PKCS#7 去填充（非法则抛错） */
export function unpad8(bytes) {
  if (bytes.length === 0 || bytes.length % 8 !== 0) throw new Error('数据长度非法');
  const padLen = bytes[bytes.length - 1];
  if (padLen < 1 || padLen > 8) throw new Error('填充非法');
  for (let i = bytes.length - padLen; i < bytes.length; i++) {
    if (bytes[i] !== padLen) throw new Error('填充非法');
  }
  return bytes.subarray(0, bytes.length - padLen);
}