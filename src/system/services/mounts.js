/* NovaOS 服务 —— 挂载管理：把本机目录挂进 VFS（/mnt/…），持久化并在开机时自动恢复
 * server 挂载可跨会话恢复（需要 start.ps1 提供 /host API）；
 * fsa 挂载（目录选择器）仅本次会话有效——目录句柄无法跨刷新复用。
 */
import { vfs } from './fs.js';
import { kv } from './kv.js';
import { hostfs } from './hostfs.js';

const KV_KEY = 'host.mounts';
export const MOUNT_ROOT = '/mnt';

export const mounts = {
  async init() {
    await vfs.ensureDir(MOUNT_ROOT);
    const info = await hostfs.probe();
    const saved = (await kv.get(KV_KEY)) || [];
    if (!Array.isArray(saved)) return this;
    for (const m of saved) {
      if (!m || m.kind !== 'server' || !info) continue;
      try { await vfs.mount(m.vfsPath, hostfs.adapter(), m.hostPath); }
      catch (e) { console.warn('[mounts] 恢复挂载失败:', m.vfsPath, e?.message || e); }
    }
    return this;
  },

  list() { return vfs.listMounts(); },

  async _persist() {
    await kv.set(KV_KEY, vfs.listMounts().filter(m => m.kind === 'server'));
  },

  _freeName(hostPath) {
    const base = String(hostPath).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'host';
    let cand = `${MOUNT_ROOT}/${base}`;
    for (let i = 2; vfs.stat(cand); i++) cand = `${MOUNT_ROOT}/${base} (${i})`;
    return cand;
  },

  /** 挂载本机目录；vfsPath 省略时取 /mnt/<目录名>（重名自动加序号） */
  async mount(hostPath, { vfsPath = null, adapter = null } = {}) {
    const ad = adapter || hostfs.adapter();
    const st = await ad.stat(hostPath);
    if (st.type !== 'dir') throw new Error(`不是目录: ${hostPath}`);
    const target = vfsPath || this._freeName(hostPath);
    await vfs.mount(target, ad, hostPath);
    await this._persist();
    return target;
  },

  async unmount(vfsPath) {
    await vfs.unmount(vfsPath);
    await this._persist();
  },

  /** 弹出目录选择器挂载（File System Access API；只读写，不能执行命令） */
  async pickAndMount() {
    const { adapter, name } = await hostfs.pickDirectory();
    const target = this._freeName(name);
    await vfs.mount(target, adapter, '');
    return target;
  },
};
