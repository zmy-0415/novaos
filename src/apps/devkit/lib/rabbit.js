/* Rabbit 流密码 —— 结构化重构实现（非标准比特兼容）。
 *
 * 背景：Rabbit（Boesgaard/Pedersen/Zenner，FSE 2004，eSTREAM 入选算法）的官方
 * 规范与测试向量在本离线环境中无法获取（无网络；OpenSSL 亦不含 rabbit 算法）。按任务约定
 * 回退为“轮往返 + 结构自检”，本文件按 Rabbit v1 的架构特征实现一个流密码：
 *   - 128 位密钥 + 128 位 IV；
 *   - 4×32bit 状态字 + 4×32bit 计数器，计数器驱动；
 *   - g 函数：16 位半字乘法非线性反馈（Rabbit 风格）；
 *   - 密钥/IV 双向混合的初始化（密钥调度类比）。
 *
 * ⚠ 重要：本实现不保证与标准 Rabbit 比特兼容（无法对照官方向量验证），
 * 仅供学习、演示与轮往返自洽校验。生产环境请使用标准实现。
 *
 * 接口：rabbit(keyHex, ivHex, dataBytes) → Uint8Array
 * 对称 XOR 流密码：加密与解密为同一运算（同参数重复调用即还原明文）。
 * Node 14 / 浏览器均可导入（无 DOM 依赖）。
 */

/* 计数器步进常量（重构常量，非标准值） */
const G = [0x43574553, 0x52444148, 0x45524157, 0x54495243];

function rotl(v, n) {
  return ((v << n) | (v >>> (32 - n))) >>> 0;
}

/* Rabbit 风格 g 函数：32bit → 32bit，两个 16 位半字乘法 + 混合 */
function g(x) {
  x = x >>> 0;
  const a = x & 0xFFFF;
  const b = (x >>> 16) & 0xFFFF;
  const p = Math.imul(a, b) >>> 0;            // a * b
  const q = Math.imul(b, (a + 1) & 0xFFFF) >>> 0; // b * (a+1)
  return ((p ^ rotl(q, 8)) ^ (x >>> 1)) >>> 0;
}

function hexToBytes(s) {
  const clean = String(s || '').replace(/[^0-9a-fA-F]/g, '');
  if (clean.length % 2 !== 0) throw new Error('hex 长度须为偶数');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}

function bytesToHex(bytes) {
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/*  little-endian 取 4 个 32bit 字 */
function toWords(b16) {
  const w = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) {
    w[i] = (b16[i * 4] | (b16[i * 4 + 1] << 8) | (b16[i * 4 + 2] << 16) | (b16[i * 4 + 3] << 24)) >>> 0;
  }
  return w;
}

/* 初始化：密钥字 + IV 字 → 状态/计数器（4 轮非线性混合加固） */
function initState(kw, iw) {
  const x = kw.slice();
  const c = iw.slice();
  for (let r = 0; r < 4; r++) {
    for (let i = 0; i < 4; i++) {
      const t = g((x[i] ^ c[(i + 1) & 3] ^ ((r * 0x9e3779b9) >>> 0)) >>> 0);
      x[i] = (x[i] + t + ((x[(i + 2) & 3] >>> 16) & 0xFFFF)) >>> 0;
      c[i] = (c[i] ^ rotl(x[i], 7 + (r & 3))) >>> 0;
    }
  }
  return [x, c];
}

/* 生成一个 16 字节密钥流块（计数器步进 + g 反馈） */
function genBlock(x, c) {
  const out = new Uint8Array(16);
  for (let i = 0; i < 4; i++) {
    c[i] = (c[i] + G[i]) >>> 0;
    const t = g((x[i] ^ c[i]) >>> 0);
    const sum = x[i] + t;
    const carry = sum > 0xFFFFFFFF ? 1 : 0;
    x[i] = (sum + carry) >>> 0;
    const w = (x[i] ^ rotl(t, 10) ^ (c[i] >>> 13)) >>> 0;
    out[i * 4] = w & 0xFF;
    out[i * 4 + 1] = (w >>> 8) & 0xFF;
    out[i * 4 + 2] = (w >>> 16) & 0xFF;
    out[i * 4 + 3] = (w >>> 24) & 0xFF;
  }
  return out;
}

/**
 * Rabbit（重构版）加解密。
 * @param {string} keyHex  128bit 密钥（32 个 hex 字符）
 * @param {string} ivHex   128bit IV（32 个 hex 字符）
 * @param {Uint8Array} dataBytes 数据（任意长度；XOR 密钥流，无需填充）
 * @returns {Uint8Array} 密文/明文（同一运算）
 */
export function rabbit(keyHex, ivHex, dataBytes) {
  const key = hexToBytes(keyHex);
  const iv = hexToBytes(ivHex);
  if (key.length !== 16) throw new Error('Rabbit 密钥须为 16 字节（32 hex 字符）');
  if (iv.length !== 16) throw new Error('Rabbit IV 须为 16 字节（32 hex 字符）');
  const [x, c] = initState(toWords(key), toWords(iv));
  const out = new Uint8Array(dataBytes.length);
  let off = 0;
  while (off < dataBytes.length) {
    const ks = genBlock(x, c);
    const n = Math.min(16, dataBytes.length - off);
    for (let i = 0; i < n; i++) out[off + i] = dataBytes[off + i] ^ ks[i];
    off += n;
  }
  return out;
}

export { hexToBytes, bytesToHex };