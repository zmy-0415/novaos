/* NovaOS 驱动层 —— 内存存储驱动（StoragePort + BlobPort）
 *
 * 用途有三：
 *   1. 隐私模式/不支持 IndexedDB 时的降级（数据只在本次会话有效）；
 *   2. 内核单测：不需要任何浏览器桩就能构造一个完整文件系统；
 *   3. 组合根的测试注入点：createDrivers({ storage: memoryStorage() })。
 */

/**
 * @param {{persist?: boolean}} [opts] persist=true 时模拟"同一个库被重新打开"（跨实例共享）
 */
export function createMemoryStorage(opts = {}) {
  const shared = opts.shared || { nodes: new Map(), kv: new Map(), blobs: new Map() };

  const blob = {
    get available() { return true; },
    async write(id, bytes) { shared.blobs.set(id, new Uint8Array(bytes)); return true; },
    async read(id) {
      const v = shared.blobs.get(id);
      if (!v) { const e = new Error(`OPFS blob 不存在: ${id}`); e.name = 'NotFoundError'; throw e; }
      return new Uint8Array(v);
    },
    async delete(id) { return shared.blobs.delete(id) || true; },
    async usage() { return { files: shared.blobs.size, bytes: [...shared.blobs.values()].reduce((a, b) => a + b.length, 0) }; },
    async clear() { shared.blobs.clear(); return true; },
  };

  const storage = {
    blob,
    _shared: shared,
    _ok: false,
    async init() { this._ok = true; return true; },
    get available() { return this._ok; },

    async allNodes() { return [...shared.nodes.values()].map(n => ({ ...n })); },
    async putNodes(nodes) { for (const n of nodes) shared.nodes.set(n.id, { ...n }); },
    async delNodes(ids) { for (const id of ids) shared.nodes.delete(id); },

    async getKV(key) { return shared.kv.get(key); },
    async setKV(key, value) { shared.kv.set(key, value); },
    async delKV(key) { shared.kv.delete(key); },

    async clearAll() { shared.nodes.clear(); shared.kv.clear(); },
    async estimate() { return { usage: 0, quota: 0 }; },
    async flush() { /* 内存驱动无需落盘 */ },
  };
  return storage;
}

/** 供测试：两个实例共享同一份数据，模拟"重新打开数据库" */
export function createMemoryStorageFactory() {
  const shared = { nodes: new Map(), kv: new Map(), blobs: new Map() };
  return () => createMemoryStorage({ shared });
}
