/* NovaOS 内核 —— VFS 宿主挂载：/mnt 下的真实磁盘目录
 *
 * 挂载点本身是普通 VFS 节点（可落盘、可备份）；其下的宿主条目是合成节点：
 * 不进内存树、不落盘、不进备份，只按 adapter 的实时结果生成并缓存在 _nodes 里。
 * 本模块只负责"挂载表 + 宿主侧读写"，树与持久化仍归 vfs.js（通过 v 回调）。
 */
import { basename, dirname } from '../path.js';
import { guessMime, isBinaryNode } from './model.js';

export class HostMounts {
  constructor(v) {
    this.v = v;
    this.map = new Map();    // vfsPath -> { vfsPath, adapter, hostPath, rootId }
    this.nodes = new Map();  // vfsPath -> 合成节点（同步 stat/exists 的缓存，list/statAsync 时刷新）
  }

  clean(path) { return this.v._clean(path); }

  /** 路径命中的挂载（最长前缀）；不在任何挂载下返回 null */
  at(path) {
    const p = this.clean(path);
    let best = null;
    for (const m of this.map.values()) {
      if (p === m.vfsPath || p.startsWith(m.vfsPath + '/')) {
        if (!best || m.vfsPath.length > best.vfsPath.length) best = m;
      }
    }
    return best;
  }
  isHost(path) { return !!this.at(path); }
  /** 挂载路径对应的本机路径；不在挂载下返回 null */
  hostPathOf(path) {
    const m = this.at(path);
    return m ? this.hostPath(m, this.clean(path)) : null;
  }
  list() {
    return [...this.map.values()].map(m => ({ vfsPath: m.vfsPath, hostPath: m.hostPath, kind: m.adapter.kind }));
  }
  hostPath(m, vfsPath) { return m.hostPath.replace(/[\\/]+$/, '') + vfsPath.slice(m.vfsPath.length); }

  hostNode(vfsPath, e, parentId) {
    const type = e.type === 'dir' ? 'dir' : 'file';
    const mime = guessMime(e.name, type);
    return {
      id: `h:${vfsPath}`, parentId, name: e.name, type, mime,
      content: '', size: type === 'file' ? (e.size || 0) : 0,
      hidden: !!e.hidden, origin: null, opfsRef: null,
      created: e.created || e.modified || Date.now(), modified: e.modified || Date.now(),
      host: true, _path: vfsPath,
    };
  }
  parentIdOf(m, vfsPath) {
    const parent = vfsPath.slice(0, vfsPath.lastIndexOf('/')) || '/';
    return parent === m.vfsPath ? m.rootId : `h:${parent}`;
  }
  dropCache(prefix) {
    for (const p of [...this.nodes.keys()]) {
      if (p === prefix || p.startsWith(prefix + '/')) this.nodes.delete(p);
    }
  }
  remapCache(oldPath, newPath) {
    for (const p of [...this.nodes.keys()]) {
      if (p !== oldPath && !p.startsWith(oldPath + '/')) continue;
      const n = this.nodes.get(p);
      this.nodes.delete(p);
      const np = newPath + p.slice(oldPath.length);
      n._path = np;
      n.id = `h:${np}`;
      n.parentId = this.parentIdOf(this.at(np) || { vfsPath: '', rootId: null }, np);
      this.nodes.set(np, n);
    }
  }
  assertWritable() {
    if (this.v.readOnly) throw new Error('当前标签页为只读（另一标签页已接管存储），不能修改本机文件');
  }

  /** 把宿主目录挂到 vfsPath（挂载点不存在则创建；已存在且为空才允许） */
  async mount(vfsPath, adapter, hostPath = '') {
    const v = this.v;
    const clean = this.clean(vfsPath);
    if (clean === '/' || this.map.has(clean)) throw new Error(`挂载点无效或已挂载: ${clean}`);
    let node = v.nodeByPath(clean);
    if (node && node.type !== 'dir') throw new Error(`挂载点不是目录: ${clean}`);
    if (node && (v.children.get(node.id)?.size || 0)) throw new Error(`挂载点必须为空目录: ${clean}`);
    if (!node) node = await v.mkdir(clean, { recursive: true });
    this.map.set(clean, { vfsPath: clean, adapter, hostPath: String(hostPath || ''), rootId: node.id });
    v._emit('mount', clean, node);
    return node;
  }

  async unmount(vfsPath) {
    const v = this.v;
    const clean = this.clean(vfsPath);
    const m = this.map.get(clean);
    if (!m) throw new Error(`未挂载: ${clean}`);
    this.map.delete(clean);
    this.dropCache(clean);
    const root = v.nodes.get(m.rootId);
    /* 挂载点下的 VFS 子节点在挂载时已被拒绝，这里只会是空目录：顺手回收 */
    if (root && !(v.children.get(root.id)?.size)) await v._hardDelete(root);
    v._emit('unmount', clean, root || null);
  }

  /** 异步 stat：宿主路径会真正问一次磁盘并刷新缓存（同步 stat 只能查缓存） */
  async statAsync(path) {
    const v = this.v;
    const m = this.at(path);
    if (m && this.clean(path) !== m.vfsPath) {
      const p = this.clean(path);
      const st = await m.adapter.stat(this.hostPath(m, p));
      const node = this.hostNode(p, { name: basename(p), ...st }, this.parentIdOf(m, p));
      this.nodes.set(p, node);
      return node;
    }
    return v.nodeByPath(path);
  }

  async ensureHostDir(m, vfsPath) {
    if (vfsPath === m.vfsPath || this.nodes.has(vfsPath)) return;
    const st = await m.adapter.stat(this.hostPath(m, vfsPath)).catch(() => null);
    if (!st || st.type !== 'dir') throw new Error(`父目录不存在: ${vfsPath}`);
    this.nodes.set(vfsPath, this.hostNode(vfsPath, { name: basename(vfsPath), ...st }, this.parentIdOf(m, vfsPath)));
  }

  async listHost(m, vfsPath, hidden) {
    const entries = await m.adapter.list(this.hostPath(m, vfsPath));
    for (const p of [...this.nodes.keys()]) {
      if ((p.slice(0, p.lastIndexOf('/')) || '/') === vfsPath) this.nodes.delete(p);
    }
    const out = [];
    for (const e of entries) {
      const childPath = `${vfsPath}/${e.name}`;
      const node = this.hostNode(childPath, e, this.parentIdOf(m, childPath));
      this.nodes.set(childPath, node);
      if (hidden || !node.hidden) out.push(node);
    }
    out.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, 'zh') : a.type === 'dir' ? -1 : 1));
    return out;
  }

  async writeHost(m, p, content, mime) {
    const v = this.v;
    this.assertWritable();
    const name = basename(p);
    const type = mime || guessMime(name, 'file');
    const existed = this.nodes.has(p);
    await this.ensureHostDir(m, dirname(p));
    await m.adapter.write(this.hostPath(m, p), String(content ?? ''), { binary: isBinaryNode(name, type), mime: type });
    const st = await m.adapter.stat(this.hostPath(m, p)).catch(() => ({ type: 'file', size: 0, modified: Date.now() }));
    const node = this.hostNode(p, { name, ...st, type: st.type === 'dir' ? 'dir' : 'file' }, this.parentIdOf(m, p));
    this.nodes.set(p, node);
    v._emit(existed ? 'write' : 'create', p, node);
    return node;
  }

  async deleteAny(path) {
    const v = this.v;
    const m = this.at(path);
    if (m && this.clean(path) !== m.vfsPath) {
      this.assertWritable();
      await m.adapter.rm(this.hostPath(m, this.clean(path)));
      this.dropCache(this.clean(path));
      v._emit('delete', this.clean(path), null);
      return;
    }
    const node = v.nodeByPath(path);
    if (node) await v._hardDelete(node);
  }

  /** 跨 VFS / 宿主的递归复制（read/write/list 已透明支持两种路径） */
  async copyTree(src, dst) {
    const v = this.v;
    const node = await v.statAsync(src);
    if (!node) throw new Error(`源不存在: ${src}`);
    if (node.type !== 'dir') { await v.write(dst, await v.read(src), { mime: node.mime }); return; }
    await v.ensureDir(dst);
    for (const c of await v.list(src)) await this.copyTree(`${src}/${c.name}`, `${dst}/${c.name}`);
  }

  async uniqueTarget(path) {
    const v = this.v;
    const exists = async (p) => !!(await v.statAsync(p).catch(() => null));
    if (!(await exists(path))) return path;
    const dir = dirname(path), name = basename(path);
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
    for (let i = 2; ; i++) {
      const cand = `${dir}/${base} (${i})${ext}`;
      if (!(await exists(cand))) return cand;
    }
  }

  async targetOf(src, dst) {
    const v = this.v;
    const srcNode = await v.statAsync(src);
    if (!srcNode) throw new Error(`源不存在: ${src}`);
    const dstNode = await v.statAsync(dst).catch(() => null);
    if (dstNode && dstNode.type === 'dir') return { srcNode, target: `${this.clean(dst)}/${srcNode.name}` };
    if (dstNode) throw new Error(`目标已存在: ${dst}`);
    return { srcNode, target: this.clean(dst) };
  }

  async cpAny(src, dst) {
    const v = this.v;
    const { target } = await this.targetOf(src, dst);
    const t = await this.uniqueTarget(target);
    await this.copyTree(this.clean(src), t);
    const node = await v.statAsync(t).catch(() => null);
    v._emit('create', t, node);
    return node;
  }

  async mvAny(src, dst) {
    const v = this.v;
    const s = this.clean(src);
    const { target } = await this.targetOf(src, dst);
    if (target === s || target.startsWith(s + '/')) throw new Error('不能移动到自身内部');
    const t = await this.uniqueTarget(target);
    const ms = this.at(s), md = this.at(t);
    if (ms || md) this.assertWritable();
    if (ms && md && ms.adapter === md.adapter) {
      try {
        await ms.adapter.rename(this.hostPath(ms, s), this.hostPath(md, t));
        this.remapCache(s, t);
        const node = await v.statAsync(t).catch(() => null);
        v._emit('move', t, node);
        return node;
      } catch (e) {
        /* 跨卷 / 权限等改名失败：退化为复制 + 删除 */
        console.warn('[vfs] 宿主改名失败，改为复制后删除:', e?.message || e);
      }
    }
    await this.copyTree(s, t);
    await this.deleteAny(s);
    const node = await v.statAsync(t).catch(() => null);
    v._emit('move', t, node);
    return node;
  }
}
