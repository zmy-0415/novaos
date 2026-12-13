/* NovaOS 内核 —— 虚拟文件系统：写通持久化（脏队列 / 大对象 / 备份）
 *
 * 与内存树解耦：本类只碰注入端口 v._storage（StoragePort）与 v._blob（BlobPort），
 * 不认识任何具体驱动；树本身的增删改在 ./tree.js，公开门面在 ./kernel.js。
 *
 * 责任：
 *   1) 脏队列（_dirtyPut / _dirtyDel）与合并落盘调度（flush）；
 *   2) 正文落位分派：超过 OPFS_THRESHOLD 走大对象驱动，node 只留 opfsRef；
 *   3) 启动装载（allNodes + 骨架自愈）与用量查询（blobUsage）；
 *   4) 备份导出 / 导入 / 清空（dump / importNodes / wipe）。
 */
import { OPFS_THRESHOLD, deepClone, newNode } from './model.js';
import { healDisk } from './heal.js';

const FLUSH_DELAY = 200;
const OPFS_ENCODER = new TextEncoder();
const OPFS_DECODER = new TextDecoder('utf-8');

export class VfsPersistence {
  _dirtyPut = new Map();     // id -> node（待写）
  _dirtyDel = new Set();     // id（待删）
  _flushTimer = null;
  _flushing = false;
  _flushQueued = false;
  _lastPutBatch = [];
  _lastDelBatch = [];

  constructor(v) { this.v = v; }

  /** 端口自身负责打开连接；重复调用必须是幂等的 */
  async init() {
    const v = this.v;
    if (typeof v._storage.init === 'function') await v._storage.init();
    for (const n of await v._storage.allNodes()) {
      v.nodes.set(n.id, n);
      if (!v.children.has(n.parentId)) v.children.set(n.parentId, new Set());
      v.children.get(n.parentId).add(n.id);
    }
    await healDisk(v);
  }

  /** 启动自愈（实现在 ./heal.js，只经 VFS 实例读写内存树） */
  async heal() { return healDisk(this.v); }

  /** 大对象驱动的用量（给 df 之类的系统工具用，不把驱动本身暴露出去） */
  async blobUsage() {
    if (!this.v._blob.available) return { available: false, files: 0, bytes: 0 };
    return { available: true, ...(await this.v._blob.usage()) };
  }

  /* ---------------- 正文落位（OPFS 大对象） ---------------- */

  /** 读回正文：opfsRef 节点从大对象驱动取，其余调用方直接用 node.content */
  async readContent(node, path) {
    const blob = this.v._blob;
    if (!blob.available) {
      console.warn(`[vfs] 节点 "${path}" 正文在 OPFS 中,但当前环境不支持 OPFS,返回空内容(引用已保留)`);
      return '';
    }
    try {
      return OPFS_DECODER.decode(await blob.read(node.opfsRef));
    } catch (e) {
      console.warn(`[vfs] OPFS 大文件读取失败: ${path}`, e);
      return '';
    }
  }

  /**
   * 内容落位:超过 OPFS_THRESHOLD 且 OPFS 可用时,正文写入 OPFS,
   * node.content 置空、node.opfsRef 指向对象 id;否则照旧内联。
   * - OPFS 写失败(配额/异常):回退内联,保证内容不丢;
   * - 只读模式(readOnly):不碰 OPFS 也不碰磁盘,仅内存生效;
   * - 已有 opfsRef 的节点改写时复用同一对象 id(原地覆写),不产生悬挂旧对象。
   */
  async writeContent(node, text) {
    const v = this.v;
    const useOPFS = !v.readOnly && v._blob.available && text.length > OPFS_THRESHOLD;
    if (node.opfsRef && !useOPFS) {
      /* 内容变小或 OPFS 不可用:清理旧大对象,回退内联 */
      const ref = node.opfsRef;
      node.opfsRef = null;
      if (v._blob.available) v._blob.delete(ref).catch(() => { });
    }
    if (useOPFS) {
      const ok = await v._blob.write(node.opfsRef || node.id, OPFS_ENCODER.encode(text));
      if (ok) {
        node.opfsRef = node.opfsRef || node.id;
        node.content = '';
        return;
      }
      node.opfsRef = null;   // 写失败:内联兜底
    }
    node.content = text;
  }

  /** 为副本复刻 OPFS 大对象（失败则告警,副本内容为空,不影响本体） */
  async copyBlobs(blobCopies) {
    const v = this.v;
    for (const { node: cn, ref } of blobCopies) {
      if (!v._blob.available) {
        console.warn(`[vfs] cp:节点 "${v.pathOf(cn)}" 的正文在 OPFS,当前环境不可用,副本无内容`);
        continue;
      }
      try {
        const ok = await v._blob.write(cn.id, await v._blob.read(ref));
        if (ok) { cn.opfsRef = cn.id; v._markDirty(cn); }
        else console.warn(`[vfs] cp:OPFS 大对象复制失败(引用 ${ref}),副本 "${v.pathOf(cn)}" 无内容`);
      } catch (e) {
        console.warn(`[vfs] cp:OPFS 大对象复制失败(引用 ${ref})`, e);
      }
    }
  }

  /** 同步清理大对象（硬删 / 清空回收站都走这里）;尽力而为,失败仅告警 */
  dropBlobs(refs) {
    for (const ref of refs) this.v._blob.delete(ref).catch((e) => console.warn('[vfs] OPFS 大对象删除失败:', ref, e));
  }

  /* ---------------- 脏队列 / 落盘 ---------------- */

  _markDirty(node) {
    /* 只读模式（多标签互斥：本页已被另一标签接管）：写盘请求静默丢弃，防互相覆盖 */
    if (this.v.readOnly) return;
    this._dirtyPut.set(node.id, node);
    this._scheduleFlush();
  }
  /** 节点被销毁：从待写队列摘除，转入待删队列 */
  dropDirty(id) { this._dirtyPut.delete(id); this._dirtyDel.add(id); }

  /** 取消待执行的落盘并把队列清空（wipe 用） */
  cancel() {
    clearTimeout(this._flushTimer);
    this._dirtyPut.clear();
    this._dirtyDel.clear();
  }

  _scheduleFlush() {
    clearTimeout(this._flushTimer);
    this._flushTimer = setTimeout(() => this.flush().catch(console.error), FLUSH_DELAY);
  }

  async flush() {
    const v = this.v;
    if (this._flushing) { this._flushQueued = true; return; }
    this._flushing = true;
    try {
      if (this._dirtyPut.size) {
        const nodes = [...this._dirtyPut.values()];
        this._dirtyPut.clear();
        this._lastPutBatch = nodes;
        this._lastDelBatch = [];
        await v._storage.putNodes(nodes);
      }
      if (this._dirtyDel.size) {
        const ids = [...this._dirtyDel];
        this._dirtyDel.clear();
        this._lastDelBatch = ids;
        await v._storage.delNodes(ids);
      }
    } catch (e) {
      /* 落盘失败：把本批节点放回脏队列，下轮重试，避免数据静默丢失 */
      console.error('[vfs] flush 失败，已重新排队等待重试', e);
      for (const n of this._lastPutBatch || []) if (v.nodes.has(n.id)) this._dirtyPut.set(n.id, v.nodes.get(n.id));
      for (const id of this._lastDelBatch || []) if (!v.nodes.has(id)) this._dirtyDel.add(id);
      this._lastPutBatch = []; this._lastDelBatch = [];
    } finally {
      this._flushing = false;
      /* flush 期间若有新写入，重新排程，避免丢数据 */
      if (this._dirtyPut.size || this._dirtyDel.size || this._flushQueued) {
        this._flushQueued = false;
        this._scheduleFlush();
      }
    }
  }

  /* ---------------- 备份 / 恢复 / 清空 ---------------- */

  async dump() {
    /* 导出为纯 JSON 数据。opfsRef 节点透明读回正文,备份不丢内容:
     * - OPFS 可用:读回正文写入导出数据,并摘除引用(导入端按内容重新路由);
     * - OPFS 不可用:跳过正文但保留引用并 console.warn(备份内容缺失但不悬空)。
     * node 均为纯 JSON 数据，统一用 deepClone 拷贝（旧环境回退序列化拷贝） */
    const v = this.v;
    const nodes = [];
    for (const n of v.nodes.values()) {
      const c = deepClone(n);
      if (c.opfsRef) {
        if (v._blob.available) {
          try {
            c.content = OPFS_DECODER.decode(await v._blob.read(c.opfsRef));
            c.opfsRef = null;
          } catch (e) {
            console.warn(`[vfs] dump:节点 "${v.pathOf(c)}" 的 OPFS 正文读取失败,已跳过内容(保留引用)`, e);
          }
        } else {
          console.warn(`[vfs] dump:OPFS 不可用,节点 "${c.name || c.id}" 的正文被跳过(保留引用)`);
        }
      }
      nodes.push(c);
    }
    return { version: 1, exportedAt: Date.now(), nodes };
  }

  async importNodes(nodes) {
    const v = this.v;
    for (const n of nodes) {
      const node = newNode(n);
      /* 正文路由:大文件且 OPFS 可用则正文入 OPFS;正文与引用并存时以正文为准(引用重算) */
      if (node.type !== 'dir' && String(node.content ?? '').length > 0) {
        await this.writeContent(node, String(node.content));
      }
      v.nodes.set(node.id, node);
      if (!v.children.has(node.parentId)) v.children.set(node.parentId, new Set());
      v.children.get(node.parentId).add(node.id);
      this._dirtyPut.set(node.id, node);
    }
    this._scheduleFlush();
  }

  /** 清空内存态与待写队列，再清空磁盘与 OPFS 大对象，保证重置彻底 */
  async wipe() {
    const v = this.v;
    this.cancel();
    v.nodes.clear();
    v.children.clear();
    v.hosts.map.clear();
    v.hosts.nodes.clear();
    await v._storage.clearAll();
    if (v._blob.available) await v._blob.clear();
  }
}
