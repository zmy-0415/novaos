/* NovaOS 内核 —— 虚拟文件系统：目录树变更
 *
 * 只操作宿主 VFS 实例的内存树（nodes / children），不做落盘与 OPFS：
 *   - 节点变更经 v._markDirty 进入 persist 的脏队列；
 *   - 大对象正文的复制/清理由 v.persist 负责；
 *   - 宿主挂载路径（/mnt 及以下）转交 ./host.js 的 HostMounts。
 * 公开门面仍在 ./kernel.js（同名方法一行转发，调用方无感知）。
 */
import { basename, dirname } from '../path.js';
import { NovaError } from '../errors.js';
import { TRASH_ID, deepClone, newNode } from './model.js';

export class VfsTree {
  constructor(v) {
    this.v = v;
  }

  /* 内存树可能被整表替换（测试里模拟冷启动会重建 Map），这里始终取当前实例字段 */
  get nodes() { return this.v.nodes; }
  get children() { return this.v.children; }
  get hosts() { return this.v.hosts; }
  get _blob() { return this.v._blob; }

  ensureParent(path) {
    const parentPath = dirname(path);
    const parent = this.v.nodeByPath(parentPath);
    if (!parent || parent.type !== 'dir') throw new NovaError('ENOENT', `父目录不存在: ${parentPath}`);
    return parent;
  }
  uniqueName(parentId, name) {
    if (!this.v._child(parentId, name)) return name;
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let i = 2; ; i++) {
      const cand = `${base} (${i})${ext}`;
      if (!this.v._child(parentId, cand)) return cand;
    }
  }
  _childrenOf(nodeOrId) { return this.children.get((nodeOrId.id) ? nodeOrId.id : nodeOrId) || new Set(); }

  _isDescendant(maybeChild, ancestor) {
    let cur = maybeChild;
    while (cur) {
      if (cur.id === ancestor.id) return true;
      cur = this.nodes.get(cur.parentId);
    }
    return false;
  }

  async mkdir(path, { recursive = false } = {}) {
    const v = this.v;
    const m = this.hosts.at(path);
    if (m && v._clean(path) !== m.vfsPath) {
      this.hosts.assertWritable();
      const p = v._clean(path);
      const hostP = this.hosts.hostPath(m, p);
      if (await m.adapter.stat(hostP).then(() => true, () => false)) throw new NovaError('EEXIST', `路径已存在: ${path}`);
      if (recursive && dirname(p) !== m.vfsPath) await this.mkdir(dirname(p), { recursive: true });
      await m.adapter.mkdir(hostP);
      const st = await m.adapter.stat(hostP).catch(() => ({ type: 'dir', size: 0, modified: Date.now() }));
      const node = this.hosts.hostNode(p, { name: basename(p), ...st, type: 'dir' }, this.hosts.parentIdOf(m, p));
      this.hosts.nodes.set(p, node);
      v._emit('create', p, node);
      return node;
    }
    if (v.nodeByPath(path)) throw new Error(`路径已存在: ${path}`);
    let parent;
    try { parent = this.ensureParent(path); }
    catch (e) {
      if (!recursive) throw e;
      await this.mkdir(dirname(path), { recursive: true });
      parent = this.ensureParent(path);
    }
    const name = basename(path);
    const node = newNode({ parentId: parent.id, name, type: 'dir' });
    this.nodes.set(node.id, node);
    if (!this.children.has(parent.id)) this.children.set(parent.id, new Set());
    this.children.get(parent.id).add(node.id);
    v._markDirty(node);
    v._emit('create', path, node);
    return node;
  }

  async ensureDir(path) {
    const v = this.v;
    const m = this.hosts.at(path);
    if (m && v._clean(path) !== m.vfsPath) {
      const p = v._clean(path);
      const st = await m.adapter.stat(this.hosts.hostPath(m, p)).catch(() => null);
      if (st) {
        if (st.type !== 'dir') throw new NovaError('EEXIST', `存在同名文件: ${path}`);
        const node = this.hosts.hostNode(p, { name: basename(p), ...st }, this.hosts.parentIdOf(m, p));
        this.hosts.nodes.set(p, node);
        return node;
      }
      return this.mkdir(p, { recursive: true });
    }
    if (v.exists(path)) {
      const n = v.nodeByPath(path);
      if (n.type !== 'dir') throw new Error(`存在同名文件: ${path}`);
      return n;
    }
    return this.mkdir(path, { recursive: true });
  }

  async rename(path, newName) {
    const v = this.v;
    const m = this.hosts.at(path);
    if (m && v._clean(path) !== m.vfsPath) {
      this.hosts.assertWritable();
      const p = v._clean(path);
      newName = String(newName).trim();
      if (!newName || newName.includes('/')) throw new NovaError('EINVAL', '无效名称');
      const dst = `${dirname(p)}/${newName}`;
      if (await m.adapter.stat(this.hosts.hostPath(m, dst)).then(() => true, () => false)) throw new NovaError('EEXIST', `同名项已存在: ${newName}`);
      await m.adapter.rename(this.hosts.hostPath(m, p), this.hosts.hostPath(m, dst));
      this.hosts.remapCache(p, dst);
      const node = await v.statAsync(dst).catch(() => null);
      v._emit('move', dst, node);
      return node;
    }
    const node = v.nodeByPath(path);
    if (!node || node.id === 'root') throw new NovaError('ENOENT', `路径不存在: ${path}`);
    newName = String(newName).trim();
    if (!newName || newName.includes('/')) throw new Error('无效名称');
    if (newName === node.name) return node;
    const sib = v._child(node.parentId, newName);
    if (sib && sib.id !== node.id) throw new NovaError('EEXIST', `同名项已存在: ${newName}`);
    node.name = newName;
    v._touch(node);
    v._emit('move', v.pathOf(node), node);
    return node;
  }

  async mv(src, dst) {
    const v = this.v;
    if (this.hosts.at(src) || this.hosts.at(dst)) return this.hosts.mvAny(src, dst);
    const node = v.nodeByPath(src);
    if (!node || node.id === 'root') throw new NovaError('ENOENT', `源不存在: ${src}`);
    const dstNode = v.nodeByPath(dst);
    let targetParent, targetName;
    if (dstNode && dstNode.type === 'dir' && dstNode.id !== node.id && !this._isDescendant(dstNode, node)) {
      targetParent = dstNode; targetName = node.name;
    } else if (dstNode) {
      throw new NovaError('EEXIST', `目标已存在: ${dst}`);
    } else {
      targetParent = this.ensureParent(dst); targetName = basename(dst);
    }
    if (targetParent.id === node.id || this._isDescendant(targetParent, node)) throw new NovaError('EINVAL', '不能移动到自身内部');
    const oldParent = node.parentId;
    node.parentId = targetParent.id;
    node.name = targetName;
    this._childrenOf(oldParent).delete(node.id);
    node.name = this.uniqueName(targetParent.id, targetName);
    if (!this.children.has(targetParent.id)) this.children.set(targetParent.id, new Set());
    this.children.get(targetParent.id).add(node.id);
    v._touch(node);
    v._emit('move', v.pathOf(node), node);
    return node;
  }

  async cp(src, dst) {
    const v = this.v;
    if (this.hosts.at(src) || this.hosts.at(dst)) return this.hosts.cpAny(src, dst);
    const node = v.nodeByPath(src);
    if (!node) throw new NovaError('ENOENT', `源不存在: ${src}`);
    const dstNode = v.nodeByPath(dst);
    let targetParent, targetName;
    if (dstNode && dstNode.type === 'dir') { targetParent = dstNode; targetName = node.name; }
    else { targetParent = this.ensureParent(dst); targetName = basename(dst); }
    /* 复制到自身内部会让 clone 无限递归（副本又被自己的子树遍历到） */
    if (targetParent.id === node.id || this._isDescendant(targetParent, node)) throw new NovaError('EINVAL', '不能复制到自身内部');
    targetName = this.uniqueName(targetParent.id, targetName);
    const blobCopies = [];
    const clone = (orig, parentId, name) => {
      /* 副本不共享 OPFS 大对象:先摘掉引用,稍后为副本复制独立 blob */
      const n = newNode({ ...deepClone(orig), id: undefined, parentId, name, opfsRef: null });
      this.nodes.set(n.id, n);
      if (!this.children.has(parentId)) this.children.set(parentId, new Set());
      this.children.get(parentId).add(n.id);
      v._markDirty(n);
      if (n.type === 'file' && orig.opfsRef) blobCopies.push({ node: n, ref: orig.opfsRef });
      if (n.type === 'dir') {
        for (const cid of [...(this.children.get(orig.id) || [])]) {
          const child = this.nodes.get(cid);
          if (child) clone(child, n.id, child.name);
        }
      }
      return n;
    };
    const result = clone(node, targetParent.id, targetName);
    await v.persist.copyBlobs(blobCopies);
    v._emit('create', v.pathOf(result), result);
    return result;
  }

  async rm(path, { toTrash = true } = {}) {
    const v = this.v;
    const m = this.hosts.at(path);
    if (m && v._clean(path) !== m.vfsPath) {
      /* 宿主目录没有回收站：删除即永久删除（UI 侧必须先确认） */
      this.hosts.assertWritable();
      const p = v._clean(path);
      await m.adapter.rm(this.hosts.hostPath(m, p));
      this.hosts.dropCache(p);
      v._emit('delete', p, null);
      return null;
    }
    const node = v.nodeByPath(path);
    if (!node || node.id === 'root') throw new NovaError('ENOENT', `路径不存在: ${path}`);
    if (node.id === TRASH_ID) throw new NovaError('EBUSY', '回收站不能删除');
    if (toTrash) {
      const oldPath = v.pathOf(node);
      node.origin = oldPath;
      node.parentId = TRASH_ID;
      /* 全树摘除：无论历史数据是否造成过双挂载，移入回收站前先从所有父级摘干净 */
      for (const [pid, ids] of this.children) {
        if (pid !== TRASH_ID && ids.has(node.id)) ids.delete(node.id);
      }
      if (!this.children.has(TRASH_ID)) this.children.set(TRASH_ID, new Set());
      this.children.get(TRASH_ID).add(node.id);
      v._touch(node);
      v._emit('trash', oldPath, node);
      return node;
    }
    return this.hardDelete(node);
  }

  async hardDelete(node) {
    const v = this.v;
    const path = v.pathOf(node);
    const ids = [node.id];
    const collect = (id) => { for (const cid of this.children.get(id) || []) { if (this.nodes.has(cid)) { ids.push(cid); collect(cid); } } };
    collect(node.id);
    /* 删除前先收集子树里的 OPFS 引用,节点销毁后引用就找不到了 */
    const opfsIds = [];
    for (const id of ids) {
      const n = this.nodes.get(id);
      if (n && n.opfsRef) opfsIds.push(n.opfsRef);
    }
    for (const id of ids) {
      const n = this.nodes.get(id);
      if (n) this.children.get(n.parentId)?.delete(id);
      this.nodes.delete(id);
      this.children.delete(id);
      v.persist.dropDirty(id);
    }
    v.persist._scheduleFlush();
    v.persist.dropBlobs(opfsIds);
    v._emit('delete', path, node);
  }

  /* ---------------- 回收站 ---------------- */
  async trashList() {
    const out = [];
    for (const id of this.children.get(TRASH_ID) || []) {
      const n = this.nodes.get(id);
      if (n) out.push(n);
    }
    out.sort((a, b) => b.modified - a.modified);
    return out;
  }

  async restore(id) {
    const v = this.v;
    const node = this.nodes.get(id);
    if (!node || node.parentId !== TRASH_ID) throw new NovaError('ENOENT', '条目不在回收站中');
    const origin = node.origin || '/home';
    let parent = v.nodeByPath(dirname(origin));
    if (!parent || parent.type !== 'dir') parent = v._child('root', 'home') || this.nodes.get('root');
    node.parentId = parent.id;
    node.name = this.uniqueName(parent.id, basename(origin));
    node.origin = null;
    this.children.get(TRASH_ID)?.delete(node.id);
    if (!this.children.has(parent.id)) this.children.set(parent.id, new Set());
    this.children.get(parent.id).add(node.id);
    v._touch(node);
    v._emit('restore', v.pathOf(node), node);
    return node;
  }

  async emptyTrash() {
    for (const id of [...(this.children.get(TRASH_ID) || [])]) {
      const n = this.nodes.get(id);
      if (n) await this.hardDelete(n);
    }
  }
}
