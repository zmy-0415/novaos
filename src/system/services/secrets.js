/* NovaOS 服务 —— 密钥仓（/system/secrets.json）
 *
 * 为什么单列：AI apiKey 以前混在 /system/settings.json 里，于是它会随设置被
 * 快照/导出/搜索索引/任何拿到 settings 的代码读到。拆出来后可以三件事一起成立：
 *   1) 权限层硬阻断：用户应用即使授予 vfs.read/vfs.write 也读不到、写不了这个路径；
 *   2) 备份导出默认剥除（键名就叫 apiKey，沿用 backup.js 的脱敏规则）；
 *   3) 设置界面与 AI Hub 仍按同一个 cfg() 视图使用，调用方无需感知。
 *
 * 边界（诚实说明）：数据仍在同源 IndexedDB 里，能执行系统 realm 代码的东西自然能读到它。
 * 这里防的是"落到备份文件 / 被用户应用 / 被索引与搜索带出"，不是防本机浏览器 profile 本身。
 */
import { vfs } from './fs.js';

export const SECRETS_PATH = '/system/secrets.json';
const SAVE_DELAY = 300;

class Secrets {
  data = {};
  _timer = null;
  _loaded = false;

  async init() {
    try {
      this.data = JSON.parse(await vfs.read(SECRETS_PATH)) || {};
    } catch { this.data = {}; }
    this._loaded = true;
    return this;
  }

  _scheduleSave() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => {
      vfs.write(SECRETS_PATH, JSON.stringify(this.data, null, 2))
        .catch(e => console.warn('[secrets] 持久化失败', e));
    }, SAVE_DELAY);
  }

  /** 读取密钥：providerId → apiKey 的扁平视图 */
  get(providerId, field = 'apiKey') {
    return this.data[providerId]?.[field] ?? '';
  }
  set(providerId, field, value) {
    const rec = this.data[providerId] || (this.data[providerId] = {});
    if (value === undefined || value === null || value === '') delete rec[field];
    else rec[field] = String(value);
    if (!Object.keys(rec).length) delete this.data[providerId];
    this._scheduleSave();
  }
  remove(providerId) {
    if (delete this.data[providerId]) this._scheduleSave();
  }
  providers() { return Object.keys(this.data); }
  hasAny() { return Object.keys(this.data).some(id => Object.keys(this.data[id] || {}).length); }
  /** 序列化整库（仅供系统内部落盘，不经 ctx 暴露） */
  raw() { return JSON.parse(JSON.stringify(this.data)); }
  async flush() {
    clearTimeout(this._timer);
    await vfs.write(SECRETS_PATH, JSON.stringify(this.data, null, 2));
  }
}

export const secrets = new Secrets();
