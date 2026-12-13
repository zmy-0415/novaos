/* NovaOS 服务 —— 工作区：把"项目目录 + 最近文件"组织成开发上下文
 * 数据存在 IndexedDB KV（不进 VFS、不进备份导出）：
 *   workspace.list   → [{ id, name, root, createdAt }]
 *   workspace.recent → [{ path, at }]，新→旧，最多 MAX_RECENT 条
 * 工作区只是"常用目录的快捷入口"，真正的文件仍在 VFS 或挂载的本机目录里。
 */
import { kv } from './kv.js';

const KEY_LIST = 'workspace.list';
const KEY_RECENT = 'workspace.recent';
const MAX_RECENT = 30;

const lastSeg = (p) => String(p || '').split('/').filter(Boolean).pop() || '/';
/* 同一毫秒内加两个工作区时，时间戳不足以区分：补一个进程内序号 */
let idSeq = 0;
const readList = async (key) => {
  const v = await kv.get(key);
  return Array.isArray(v) ? v : [];
};

export const workspace = {
  async list() { return readList(KEY_LIST); },

  /** 加入工作区；同目录已存在则直接返回原条目 */
  async add(root, name = null) {
    const list = await this.list();
    const hit = list.find(w => w.root === root);
    if (hit) return hit;
    const ws = { id: `ws-${Date.now().toString(36)}-${(idSeq++).toString(36)}`, name: name || lastSeg(root), root, createdAt: Date.now() };
    await kv.set(KEY_LIST, [...list, ws]);
    return ws;
  },

  async remove(id) {
    await kv.set(KEY_LIST, (await this.list()).filter(w => w.id !== id));
  },

  async recent() { return readList(KEY_RECENT); },

  /** 记录一次打开（同路径去重并置顶） */
  async touch(path) {
    if (!path) return;
    const list = (await this.recent()).filter(x => x.path !== path);
    list.unshift({ path, at: Date.now() });
    await kv.set(KEY_RECENT, list.slice(0, MAX_RECENT));
  },

  async forget(path) {
    await kv.set(KEY_RECENT, (await this.recent()).filter(x => x.path !== path));
  },

  async clearRecent() { await kv.set(KEY_RECENT, []); },
};
