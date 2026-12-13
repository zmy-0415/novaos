/* NovaOS 系统层 —— KV 门面（持久化的单一入口，键值部分）
 *
 * 之前 history / workspace / mounts / tablock 各自 `import { db }` 直接读存储驱动，
 * 于是"谁拥有持久化"没有答案：换后端要改 5 处（加上 fs.js），也没法统一做降级与容错。
 *
 * 现在系统层只有两个地方碰存储驱动：
 *   - system/services/fs.js  节点 + 大对象（文件系统语义）
 *   - system/services/kv.js  键值（服务自己的小状态）
 * 其余模块一律通过这两个门面。
 */
import { db as storage } from '../../driver/storage.idb.js';

export const kv = {
  /**
   * 读一个键。缺失或读失败都返回 fallback（服务层不需要写 try/catch）。
   * @param {string} key
   * @param {any} [fallback]
   */
  async get(key, fallback = undefined) {
    try {
      const v = await storage.getKV(key);
      return v === undefined || v === null ? fallback : v;
    } catch (e) {
      console.warn('[kv] 读取失败:', key, e?.message || e);
      return fallback;
    }
  },

  /** 写一个键（失败会抛，调用方自行决定是否提示） */
  async set(key, value) { await storage.setKV(key, value); },

  /** 删一个键（幂等） */
  async del(key) { await storage.delKV(key); },
};

export default kv;
