/* NovaOS HAL —— OPFS 大对象驱动
 *
 * 面向 vfs 大文件后端:按 id 一文件存入 Origin Private File System(OPFS),
 * IndexedDB 只保留元数据与引用,避免大 blob 撑爆 IndexedDB/内存。
 * 从 storage.idb.js 拆出,storage.idb.js 只保留 IndexedDB 封装并 re-export 本模块。
 *
 * 接口(blob = { available, write, read, delete, usage, clear }):
 * - available         -> boolean  feature-detect:navigator.storage.getDirectory 是否存在。
 *                                  getter 惰性求值,测试桩可运行时安装/拆除。
 * - write(id, uint8)  -> boolean  写入 <OPFS根>/novaos-opfs/blob-<id>;失败返回 false(不抛出,
 *                                  由调用方回退内联存储,保证数据不丢)。
 * - read(id)          -> Uint8Array 读回字节;对象不存在/IO 失败时抛出异常(调用方处理)。
 * - delete(id)        -> boolean  删除 blob-<id>,不存在也视为成功。
 * - usage()           -> { files, bytes } 扫描 novaos-opfs 目录内本系统 blob 的总个数与总字节,
 *                                  供 df 分类显示。失败返回 { files: 0, bytes: 0 }。
 * - clear()           -> boolean  清空全部 blob(重置系统时用)。
 *
 * 兼容性:OPFS 需要 secure context(https/localhost)且 Chrome 102+/Safari 15.2+ 等;
 * Node/旧浏览器没有 getDirectory → available 为 false,vfs 自动回退 IndexedDB 现状。
 * 真实 OPFS 行为(getDirectory → getDirectoryHandle(create) → getFileHandle(create)
 * → createWritable → write → close;getFile → arrayBuffer)在下方逐条对应实现,
 * Node 中以同构内存桩验证调用序列(见 tools/test_zip.mjs)。
 */
const OPFS_DIR_NAME = 'novaos-opfs';
const OPFS_FILE_PREFIX = 'blob-';

export const blob = {
  _root: null,
  _rootPromise: null,

  /* feature-detect:getDirectory 存在即视为可用;真正的 IO 失败在操作层兜底 */
  get available() {
    return typeof navigator !== 'undefined'
      && !!navigator.storage
      && typeof navigator.storage.getDirectory === 'function';
  },

  /* 惰性获取(并缓存)工作目录 <OPFS根>/novaos-opfs;失败时抛错由调用方兜底 */
  _dir() {
    if (this._root) return Promise.resolve(this._root);
    if (!this._rootPromise) {
      this._rootPromise = (async () => {
        const root = await navigator.storage.getDirectory();
        try {
          this._root = await root.getDirectoryHandle(OPFS_DIR_NAME, { create: true });
        } catch (e) {
          /* 个别环境禁止子目录:直接用 OPFS 根,前缀保证不与其他数据混淆 */
          this._root = root;
        }
        return this._root;
      })().catch((e) => { this._rootPromise = null; throw e; });
    }
    return this._rootPromise;
  },

  async write(id, uint8) {
    if (!this.available) return false;
    try {
      const dir = await this._dir();
      const fh = await dir.getFileHandle(OPFS_FILE_PREFIX + id, { create: true });
      const w = await fh.createWritable();   // 默认截断从头写,单次 write 即整文件替换
      await w.write(uint8);
      await w.close();
      return true;
    } catch (e) {
      console.error('[db] OPFS 写入失败:', id, e);
      return false;
    }
  },

  async read(id) {
    if (!this.available) throw new Error('[db] OPFS 不可用');
    const dir = await this._dir();
    const fh = await dir.getFileHandle(OPFS_FILE_PREFIX + id);   // 不 create:缺失即抛 NotFound
    const file = await fh.getFile();
    return new Uint8Array(await file.arrayBuffer());
  },

  async delete(id) {
    if (!this.available) return false;
    try {
      const dir = await this._dir();
      await dir.removeEntry(OPFS_FILE_PREFIX + id);
      return true;
    } catch (e) {
      if (e && e.name === 'NotFoundError') return true;   // 幂等
      console.warn('[db] OPFS 删除失败:', id, e);
      return false;
    }
  },

  async usage() {
    if (!this.available) return { files: 0, bytes: 0 };
    try {
      const dir = await this._dir();
      let files = 0, bytes = 0;
      if (typeof dir.entries !== 'function') return { files: 0, bytes: 0 };
      for await (const [name, handle] of dir.entries()) {
        if (!name.startsWith(OPFS_FILE_PREFIX)) continue;
        try { bytes += (await handle.getFile()).size; files++; } catch { /* 竞态删除,忽略 */ }
      }
      return { files, bytes };
    } catch (e) {
      console.warn('[db] OPFS usage 统计失败:', e);
      return { files: 0, bytes: 0 };
    }
  },

  async clear() {
    if (!this.available) return false;
    try {
      const dir = await this._dir();
      if (typeof dir.entries === 'function') {
        const names = [];
        for await (const [name] of dir.entries()) {
          if (name.startsWith(OPFS_FILE_PREFIX)) names.push(name);
        }
        for (const name of names) {
          try { await dir.removeEntry(name); } catch { /* 尽力而为 */ }
        }
      }
      return true;
    } catch (e) {
      console.warn('[db] OPFS 清空失败:', e);
      return false;
    }
  },
};
