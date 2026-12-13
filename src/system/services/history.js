/* NovaOS 服务 —— 单文件版本历史（细粒度）
 * 全量快照（services/backup.js）粒度是"整盘每 30 分钟一份"，找单个文件的中间版本很粗。
 * 本服务在每次保存时把正文追加到 IndexedDB KV（不进 VFS、不进备份导出），按路径分桶：
 *   key = `history:<路径>`，值 = [{ t, size, source, content }]，新→旧，最多 MAX_VERSIONS 条。
 * 与上一版内容完全相同时不记（"打开又保存"不产生垃圾版本）；单版超过 MAX_BYTES 不记（由快照兜底）。
 */
import { kv } from './kv.js';
import { vfs } from './fs.js';

const MAX_VERSIONS = 20;
const MAX_BYTES = 512 * 1024;
const keyOf = (path) => `history:${path}`;

/* 同一毫秒内连存多次时，仅靠时间戳无法区分版本：补一个进程内序号 */
let seq = 0;
const newId = () => `${Date.now().toString(36)}-${(seq++).toString(36)}`;

export const history = {
  /** 记一版；返回是否真的新增 */
  async record(path, content, { source = '保存' } = {}) {
    if (!path || typeof content !== 'string' || content.length > MAX_BYTES) return false;
    const list = await this.list(path);
    if (list.length && list[0].content === content) return false;
    list.unshift({ id: newId(), t: Date.now(), size: content.length, source, content });
    await kv.set(keyOf(path), list.slice(0, MAX_VERSIONS));
    return true;
  },

  /** 新→旧 */
  async list(path) {
    const v = await kv.get(keyOf(path));
    return Array.isArray(v) ? v : [];
  },

  /** 恢复到指定版本；先记下当前内容，避免"恢复"本身丢一版 */
  async restore(path, id) {
    const target = (await this.list(path)).find(x => x.id === id);
    if (!target) throw new Error('该版本已不存在');
    const cur = await vfs.read(path).catch(() => null);
    if (typeof cur === 'string' && cur !== target.content) await this.record(path, cur, { source: '恢复前' });
    await vfs.write(path, target.content);
    await this.record(path, target.content, { source: '恢复' });
    return target;
  },

  async clear(path) { await kv.del(keyOf(path)); },
};
