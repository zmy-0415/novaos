/* NovaOS 驱动层 —— 加密驱动（CryptoPort）
 *
 * 只负责"平台提供什么"：WebCrypto 的摘要与 PBKDF2，以及不可用时的原因说明。
 * 口令与账户语义在内核（kernel/auth.js 的算法 + system/services/users.js 的策略），
 * 驱动不参与任何策略判断。
 */

export const meta = { id: 'crypto.web', port: 'crypto', capabilities: ['digest', 'pbkdf2'] };

/** 非安全上下文 / 老浏览器下 SubtleCrypto 不可用 —— 旧实现曾静默降级，这里必须能上报 */
export function weakness() {
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle) return '当前环境没有 WebCrypto（需要 https 或 localhost）';
    if (typeof isSecureContext === 'boolean' && !isSecureContext) return '当前不是安全上下文（需要 https 或 localhost）';
    return null;
  } catch { return 'WebCrypto 探测失败'; }
}

export function available() {
  return weakness() === null;
}

export function createCrypto() {
  const subtle = () => globalThis.crypto?.subtle;

  return {
    weakness,
    available: available(),
    /** 原始平台对象：供内核设置加密提供者（kernel/auth.js 的 setCryptoProvider） */
    get subtle() { return subtle(); },
    /** 安全随机填充；不可用时返回 null（内核会退化为伪随机并上报降级） */
    randomBytes(bytes) {
      if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') return null;
      crypto.getRandomValues(bytes);
      return bytes;
    },
    async digest(algo, bytes) {
      const s = subtle();
      if (!s) throw new Error('WebCrypto 不可用');
      return new Uint8Array(await s.digest(algo, bytes));
    },
    /**
     * PBKDF2-SHA256 派生
     * @param {string} password
     * @param {Uint8Array} salt
     * @param {number} iterations
     * @returns {Promise<Uint8Array>} 32 字节
     */
    async derive(password, salt, iterations = 120000) {
      const s = subtle();
      if (!s) throw new Error('WebCrypto 不可用');
      const key = await s.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
      const bits = await s.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256);
      return new Uint8Array(bits);
    },
  };
}
