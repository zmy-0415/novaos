/* NovaOS 内核 —— 虚拟文件系统：门面（内存树 + 写通持久化）
 *
 * 分层约束：本模块不认识任何具体存储实现，只依赖注入的端口：
 *   storage ∈ StoragePort（nodes / kv）
 *   blob    ∈ BlobPort   （大文件正文）
 * 具体实现由 system/services/fs.js（系统层）从 driver/ 取来注入。
 *
 * 拆分：树变更见 ./tree.js，脏队列/落盘/大对象/备份见 ./persist.js，
 * 纯数据层（节点形状 / MIME / 二进制判定 / data URL 编解码）见 ./model.js。
 */
import { ipc } from '../bus.js';
import { basename } from '../path.js';
import { NovaError } from '../errors.js';
import { guessMime, isBinaryNode, newNode } from './model.js';
import { HostMounts } from './host.js';
import { VfsPersistence } from './persist.js';
import { VfsTree } from './tree.js';

export class VFS {
  nodes = new Map();       // id -> node
  children = new Map();    // parentId -> Set<id>
  readOnly = false;        // 多标签互斥：被另一标签接管后置 true，停止一切写盘

  /**
   * @param {object} deps
   * @param {import('../ports.js').StoragePort} deps.storage
   * @param {import('../ports.js').BlobPort} deps.blob
   */
  constructor({ storage, blob } = {}) {
    if (!storage) throw new NovaError('EINVAL', '[vfs] 缺少 storage 端口');
    if (!blob) throw new NovaError('EINVAL', '[vfs] 缺少 blob 端口');
    this._storage = storage;
    this._blob = blob;
    /* 宿主挂载：vfsPath -> { vfsPath, adapter, hostPath, rootId }
       挂载点本身是普通内存节点（可落盘），其下的宿主条目是合成节点（不入内存树、不落盘、不进备份） */
    this.hosts = new HostMounts(this);
    this.persist = new VfsPersistence(this);   // 脏队列 / 落盘 / OPFS 大对象 / 备份
    this.tree = new VfsTree(this);             // 目录树变更（mkdir/rename/mv/cp/rm/回收站）
  }

  /* 脏队列与落盘状态仍以原名可读写：既有的内部调用与测试不感知拆分 */
  get _dirtyPut() { return this.persist._dirtyPut; }
  set _dirtyPut(v) { this.persist._dirtyPut = v; }
  get _dirtyDel() { return this.persist._dirtyDel; }
  set _dirtyDel(v) { this.persist._dirtyDel = v; }
  get _flushing() { return this.persist._flushing; }
  set _flushing(v) { this.persist._flushing = v; }

  async init() { return this.persist.init(); }

  /** 大对象驱动的用量（给 df 之类的系统工具用，不把驱动本身暴露出去） */
  async blobUsage() { return this.persist.blobUsage(); }

  /** 启动自愈（实现见 kernel/vfs/heal.js）：骨架补建 / 孤儿收容 / 双挂载与 mime 回填 */
  async _healDisk() { return this.persist.heal(); }

  /* ---------------- 路径解析 ---------------- */
  _resolveParts(path) {
    const parts = [];
    for (const seg of String(path || '/').split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop(); else parts.push(seg);
    }
    return parts;
  }
  _clean(path) { return '/' + this._resolveParts(path).join('/'); }
  _child(parentId, name) {
    for (const id of this.children.get(parentId) || []) {
      const n = this.nodes.get(id);
      if (n && n.name === name) return n;
    }
    return null;
  }
  nodeByPath(path) {
    const parts = this._resolveParts(path);
    let cur = this.nodes.get('root');
    let acc = '';
    for (let i = 0; i < parts.length; i++) {
      if (!cur || cur.type !== 'dir') return null;
      const here = acc || '/';
      /* 走到挂载点：剩余路径只能从宿主缓存里查（同步接口无法访问磁盘） */
      if (this.hosts.map.has(here)) {
        return this.hosts.nodes.get(`${here === '/' ? '' : here}/${parts.slice(i).join('/')}`) || null;
      }
      cur = this._child(cur.id, parts[i]);
      acc = `${acc}/${parts[i]}`;
    }
    return cur;
  }
  pathOf(node) {
    if (node && node._path) return node._path;
    const parts = [];
    let cur = typeof node === 'string' ? this.nodes.get(node) : node;
    while (cur && cur.id !== 'root') { parts.unshift(cur.name); cur = this.nodes.get(cur.parentId); }
    return '/' + parts.join('/');
  }
  node(path) { return this.nodeByPath(path); }
  exists(path) { return !!this.nodeByPath(path); }
  stat(path) { return this.nodeByPath(path); }
  byId(id) { return this.nodes.get(id) || null; }
  async rmNode(node) { return node?.host ? this.rm(node._path, { toTrash: false }) : this._hardDelete(node); }

  /* ---------------- 宿主挂载（实现见 kernel/vfs/host.js） ---------------- */

  /** 路径命中的挂载（最长前缀）；不在任何挂载下返回 null */
  mountAt(path) { return this.hosts.at(path); }
  isHostPath(path) { return this.hosts.isHost(path); }
  /** 挂载路径对应的本机路径；不在挂载下返回 null */
  hostPathOf(path) { return this.hosts.hostPathOf(path); }
  listMounts() { return this.hosts.list(); }
  async mount(vfsPath, adapter, hostPath = '') { return this.hosts.mount(vfsPath, adapter, hostPath); }
  async unmount(vfsPath) { return this.hosts.unmount(vfsPath); }
  /** 异步 stat：宿主路径会真正问一次磁盘并刷新缓存（同步 stat 只能查缓存） */
  async statAsync(path) { return this.hosts.statAsync(path); }

  /* ---------------- 目录与读取 ---------------- */
  async list(path, { hidden = false } = {}) {
    const m = this.hosts.at(path);
    if (m) return this.hosts.listHost(m, this._clean(path), hidden);
    const node = this.nodeByPath(path);
    if (!node) throw new NovaError('ENOENT', `路径不存在: ${path}`);
    if (node.type !== 'dir') throw new NovaError('ENOTDIR', `不是目录: ${path}`);
    const out = [];
    for (const id of this.children.get(node.id) || []) {
      const n = this.nodes.get(id);
      if (n && (hidden || !n.hidden)) out.push(n);
    }
    out.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, 'zh') : a.type === 'dir' ? -1 : 1));
    return out;
  }
  async read(path) {
    const m = this.hosts.at(path);
    if (m && this._clean(path) !== m.vfsPath) {
      const p = this._clean(path);
      const name = basename(p);
      const mime = guessMime(name, 'file');
      return m.adapter.read(this.hosts.hostPath(m, p), { text: !isBinaryNode(name, mime), mime });
    }
    const node = this.nodeByPath(path);
    if (!node) throw new NovaError('ENOENT', `文件不存在: ${path}`);
    if (node.type === 'dir') throw new NovaError('EISDIR', `是目录: ${path}`);
    /* 大文件:正文在 OPFS,透明读回(调用方 API 不变,仍拿到字符串) */
    if (node.opfsRef) return this.persist.readContent(node, path);
    return node.content ?? '';
  }
  async append(path, text) {
    const cur = this.nodeByPath(path);
    /* 经 read() 取原文,兼容 opfsRef 大文件(直接 cur.content 对大文件是空串) */
    const base = cur && cur.type === 'file' ? await this.read(path) : '';
    /* 带上原 mime：否则自定义类型（如 app/shortcut）会被 write 重新推断成 octet-stream */
    return this.write(path, base + text, { mime: cur?.mime });
  }

  /* ---------------- 写入 ---------------- */
  _touch(node) { node.modified = Date.now(); this._markDirty(node); }
  _markDirty(node) { return this.persist._markDirty(node); }
  /** 兼容旧的私有名：正文落位（大对象/内联）统一走 persist */
  _applyContent(node, text) { return this.persist.writeContent(node, text); }
  _scheduleFlush() { return this.persist._scheduleFlush(); }
  flush() { return this.persist.flush(); }

  _emit(type, path, node) { ipc.emit('sys/vfs-change', { type, path, node }); }

  async write(path, content, { mime } = {}) {
    const m = this.hosts.at(path);
    if (m && this._clean(path) !== m.vfsPath) return this.hosts.writeHost(m, this._clean(path), content, mime);
    const parent = this.ensureParent(path);
    const name = basename(path);
    const text = String(content ?? '');
    let node = this._child(parent.id, name);
    if (node && node.type === 'dir') throw new NovaError('EEXIST', `同名目录已存在: ${path}`);
    if (node) {
      await this.persist.writeContent(node, text);   // 超阈值走 OPFS,节点只留引用
      node.size = text.length;
      if (mime) node.mime = mime;
      this._touch(node);
      this._emit('write', path, node);
    } else {
      node = newNode({ parentId: parent.id, name, content: text, mime, size: text.length });
      this.nodes.set(node.id, node);
      if (!this.children.has(parent.id)) this.children.set(parent.id, new Set());
      this.children.get(parent.id).add(node.id);
      await this.persist.writeContent(node, text);   // 先落位正文,再落盘元数据(引用最终态)
      this._markDirty(node);
      this._emit('create', path, node);
    }
    return node;
  }

  /* ---------------- 树变更：实现见 kernel/vfs/tree.js ---------------- */
  ensureParent(path) { return this.tree.ensureParent(path); }
  uniqueName(parentId, name) { return this.tree.uniqueName(parentId, name); }
  mkdir(path, opts) { return this.tree.mkdir(path, opts); }
  ensureDir(path) { return this.tree.ensureDir(path); }
  rename(path, newName) { return this.tree.rename(path, newName); }
  mv(src, dst) { return this.tree.mv(src, dst); }
  cp(src, dst) { return this.tree.cp(src, dst); }
  rm(path, opts) { return this.tree.rm(path, opts); }
  _hardDelete(node) { return this.tree.hardDelete(node); }
  trashList() { return this.tree.trashList(); }
  restore(id) { return this.tree.restore(id); }
  emptyTrash() { return this.tree.emptyTrash(); }

  /* ---------------- 搜索 / 统计 ---------------- */
  search(query, base = '/', limit = 20) {
    const q = query.toLowerCase();
    const out = [];
    const walk = (id, path) => {
      if (out.length >= limit) return;
      for (const cid of this.children.get(id) || []) {
        const n = this.nodes.get(cid);
        if (!n || n.hidden) continue;
        const p = path === '/' ? `/${n.name}` : `${path}/${n.name}`;
        if (n.name.toLowerCase().includes(q)) out.push({ node: n, path: p });
        if (n.type === 'dir') walk(cid, p);
      }
    };
    const baseNode = this.nodeByPath(base);
    if (baseNode) walk(baseNode.id, this.pathOf(baseNode));
    /* 宿主挂载：按缓存条目做文件名匹配（未列出过的目录不参与，list/statAsync 后才有） */
    const prefix = base === '/' ? '/' : this._clean(base) + '/';
    for (const n of this.hosts.nodes.values()) {
      if (out.length >= limit) break;
      if (n.hidden || !n._path.startsWith(prefix)) continue;
      if (n.name.toLowerCase().includes(q)) out.push({ node: n, path: n._path });
    }
    return out;
  }

  usageStats(path = '/') {
    let files = 0, dirs = 0, bytes = 0;
    /* OPFS 大文件分类统计(供 df 命令与设置显示):largeFiles 为 opfsRef 节点数,
     * largeBytes 为其内容量(沿用 node.size 的字符数口径,与 bytes 一致) */
    let largeFiles = 0, largeBytes = 0;
    const walk = (id) => {
      for (const cid of this.children.get(id) || []) {
        const n = this.nodes.get(cid);
        if (!n) continue;
        if (n.type === 'dir') { dirs++; walk(cid); }
        else {
          files++;
          bytes += n.size || 0;
          if (n.opfsRef) { largeFiles++; largeBytes += n.size || 0; }
        }
      }
    };
    const base = this.nodeByPath(path);
    if (base) walk(base.id);
    /* walk 从 base 的子节点开始计数，base 本身不在内，无需再减 1（原先 -1 是 off-by-one） */
    return { files, dirs, bytes, largeFiles, largeBytes };
  }

  /* ---------------- 备份 / 恢复 / 清空：实现见 kernel/vfs/persist.js ---------------- */
  dump() { return this.persist.dump(); }
  importNodes(nodes) { return this.persist.importNodes(nodes); }
  wipe() { return this.persist.wipe(); }
}

/**
 * 工厂：系统层用真实驱动构造，测试用内存驱动构造。
 * @param {{storage: import('../ports.js').StoragePort, blob: import('../ports.js').BlobPort}} deps
 */
export function createVfs(deps) {
  return new VFS(deps);
}
