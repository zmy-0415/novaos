/* NovaOS 内核 —— PBKDF2-HMAC-SHA256 密码哈希
 * 优先 WebCrypto（secure context），不可用（非 secure context / 测试桩）时
 * 回退到零依赖纯 JS 实现，两条路径输出字节级一致（由 test_security 以 Node crypto 对照验证）。
 */

/* ---------------- 纯 JS SHA-256 ---------------- */
const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function sha256Pure(bytes) {
  const l = bytes.length;
  const bitLenHi = Math.floor(l / 0x20000000);
  const bitLenLo = (l << 3) >>> 0;
  const padded = new Uint8Array(((l + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[l] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, bitLenHi);
  dv.setUint32(padded.length - 4, bitLenLo);

  const H = new Int32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Int32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));

  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + w[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) odv.setUint32(i * 4, H[i] >>> 0);
  return out;
}

function hmacSha256Pure(keyBytes, msgBytes) {
  let k = keyBytes;
  if (k.length > 64) k = sha256Pure(k);
  const block = new Uint8Array(64);
  block.set(k);
  const inner = new Uint8Array(64 + msgBytes.length);
  const outer = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) {
    inner[i] = block[i] ^ 0x36;
    outer[i] = block[i] ^ 0x5c;
  }
  inner.set(msgBytes, 64);
  outer.set(sha256Pure(inner), 64);
  return sha256Pure(outer);
}

/* PBKDF2-HMAC-SHA256，输出 dkLen 字节（纯 JS 路径） */
function pbkdf2Pure(password, salt, iterations, dkLen) {
  const blocks = Math.ceil(dkLen / 32);
  const out = new Uint8Array(dkLen);
  const pw = typeof password === 'string' ? new TextEncoder().encode(password) : password;
  for (let b = 1; b <= blocks; b++) {
    const ib = new Uint8Array(salt.length + 4);
    ib.set(salt);
    ib[salt.length] = (b >>> 24) & 0xff; ib[salt.length + 1] = (b >>> 16) & 0xff;
    ib[salt.length + 2] = (b >>> 8) & 0xff; ib[salt.length + 3] = b & 0xff;
    let u = hmacSha256Pure(pw, ib);
    const acc = u.slice();
    for (let i = 1; i < iterations; i++) {
      u = hmacSha256Pure(pw, u);
      for (let j = 0; j < 32; j++) acc[j] ^= u[j];
    }
    out.set(acc.subarray(0, Math.min(32, dkLen - (b - 1) * 32)), (b - 1) * 32);
  }
  return out;
}

/* ---------------- 对外接口 ---------------- */
const enc = new TextEncoder();
const toHex = (bytes) => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');

/* 平台能力由驱动层注入（依赖倒置）：内核只定义"需要什么"，
 * 不认 WebCrypto 之外的实现；未注入时退回全局 crypto，保持既有行为与测试兼容。 */
let provider = null;
/** @param {{subtle?: any, randomBytes?: (b: Uint8Array) => Uint8Array}|null} p */
export function setCryptoProvider(p) { provider = p || null; }

const getSubtle = () => provider?.subtle || (typeof crypto !== 'undefined' ? crypto.subtle : null);
const getRandom = () => {
  if (provider?.randomBytes) return (b) => provider.randomBytes(b);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') return (b) => crypto.getRandomValues(b);
  return null;
};

function hasWebCrypto() {
  try { const s = getSubtle(); return !!(s?.importKey && s?.deriveBits && getRandom()); }
  catch { return false; }
}

/** 当前环境是否有真正的安全随机与 PBKDF2 硬件加速（非安全上下文会为 false） */
export function secureCryptoAvailable() { return hasWebCrypto(); }

async function pbkdf2WebCrypto(password, salt, iterations, dkLen) {
  const s = getSubtle();
  const key = await s.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await s.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    key, dkLen * 8,
  );
  return new Uint8Array(bits);
}

/** 派生 bytes：WebCrypto 可用走 WebCrypto，否则纯 JS（结果一致） */
export async function pbkdf2(password, salt, iterations, dkLen = 32) {
  if (hasWebCrypto()) {
    try { return await pbkdf2WebCrypto(password, salt, iterations, dkLen); }
    catch { /* 落到纯 JS */ }
  }
  return pbkdf2Pure(password, salt, iterations, dkLen);
}

/** 随机盐：WebCrypto 不可用时降级（测试桩/受限环境） */
function randomSalt(n = 16) {
  const b = new Uint8Array(n);
  try {
    const rnd = getRandom();
    if (rnd) { rnd(b); return b; }
  } catch { /* 落到伪随机 */ }
  for (let i = 0; i < n; i++) b[i] = Math.floor(Math.random() * 256);
  return b;
}

/** 生成密码哈希条目 { algo, salt, iterations, hash } */
export async function hashPassword(pw, { iterations = 120000, salt = null } = {}) {
  const saltBytes = salt ?? randomSalt(16);
  const dk = await pbkdf2(String(pw ?? ''), saltBytes, iterations, 32);
  return {
    algo: 'PBKDF2-SHA256',
    salt: toHex(saltBytes),
    iterations,
    hash: toHex(dk),
  };
}

/** 校验密码与哈希条目是否匹配（旧格式条目请先走迁移逻辑） */
export async function verifyPassword(pw, entry) {
  if (!entry || entry.algo !== 'PBKDF2-SHA256' || typeof entry.salt !== 'string' || typeof entry.hash !== 'string') return false;
  const salt = hexToBytes(entry.salt);
  const iters = Number(entry.iterations) || 120000;
  const dk = await pbkdf2(String(pw ?? ''), salt, iters, 32);
  const expect = hexToBytes(entry.hash);
  if (expect.length !== dk.length) return false;
  let diff = 0;   // 常量时间比较
  for (let i = 0; i < dk.length; i++) diff |= dk[i] ^ expect[i];
  return diff === 0;
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}
