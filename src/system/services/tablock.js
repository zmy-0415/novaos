/* NovaOS 服务 —— 多标签互斥锁
 * IndexedDB 按 origin 共享，两个标签页各自持有独立内存树并互相覆盖写入，
 * 是数据被静默覆盖的主要风险。本模块用 kv 心跳锁 + BroadcastChannel 实现：
 *   - 后启动的标签默认拦截，提示改用已打开的标签（或明确"强制接管"）
 *   - 被接管的旧标签自动转为只读（停心跳、停写盘、弹通知），数据不再被覆盖
 */
import { kv } from './kv.js';

const KEY = 'tabLock';
const FRESH_MS = 6000;   // 心跳有效期：超过视为持有者已崩溃，可接管
const TICK_MS = 2000;    // 心跳间隔

export const tabLock = {
  tabId: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
  acquired: false,
  readOnly: false,
  _timer: null,
  _bc: null,

  /**
   * 尝试获取存储锁。
   * 返回 { acquired: true } 或 { acquired: false, holder }（holder 为持锁者信息）。
   */
  async acquire() {
    this.tabId = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const held = await this._isHeldByOther();
    if (held) return { acquired: false, holder: held };

    /* KV 锁只防"已有持锁者"，防不住两个标签同时启动（双方都判定无锁）。
       广播声明并等待异议：已持锁标签应答 holder，同时启动的标签按 tabId 决出唯一持有者。 */
    const rival = await this._claim();
    if (rival) return { acquired: false, holder: rival };

    await this._heartbeat();
    this._timer = setInterval(() => { this._heartbeat().catch(() => { }); }, TICK_MS);
    this._listen();
    window.addEventListener('pagehide', () => this.release());
    this.acquired = true;
    return { acquired: true };
  },

  /* 广播持锁声明并等待异议；返回异议者信息（无异议返回 null）。
     不支持 BroadcastChannel 的环境直接放行，退回 KV 单检。 */
  _claim() {
    if (!('BroadcastChannel' in window)) return Promise.resolve(null);
    return new Promise((resolve) => {
      const ch = new BroadcastChannel('novaos-lock');
      let settled = false, replied = false;
      const finish = (v) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { ch.close(); } catch { }
        resolve(v);
      };
      const timer = setTimeout(() => finish(null), 400);
      ch.onmessage = (e) => {
        const msg = e.data || {};
        if (msg.tabId === this.tabId) return;
        if (msg.type === 'holder' || (msg.type === 'claim' && msg.tabId < this.tabId)) {
          finish({ tabId: msg.tabId, at: Date.now() });   // 已有持锁者，或对方序号更小：让出
          return;
        }
        /* 对方没看到我的声明（它的通道开得比我晚）：回声一次，让它也能据此让出 */
        if (msg.type === 'claim' && !replied) {
          replied = true;
          try { ch.postMessage({ type: 'claim', tabId: this.tabId }); } catch { }
        }
      };
      ch.postMessage({ type: 'claim', tabId: this.tabId });
    });
  },

  /* 用户在拦截页明确选择"强制进入"后调用：广播接管并正式持锁 */
  async confirmTakeover() {
    try { this._bc?.postMessage({ type: 'takeover', tabId: this.tabId }); } catch { }
    await this._heartbeat();
    if (!this._timer) this._timer = setInterval(() => { this._heartbeat().catch(() => { }); }, TICK_MS);
    if (!this._bc) this._listen();
    window.addEventListener('pagehide', () => this.release());
    this.acquired = true;
    return true;
  },

  async _holder() {
    try {
      const cur = await kv.get(KEY);
      return cur && typeof cur === 'object' && cur.tabId ? cur : null;
    } catch { return null; }
  },

  /* 当前是否有一个"新鲜"的持锁者（排除自己） */
  async _isHeldByOther() {
    const cur = await this._holder();
    if (!cur) return null;
    if (cur.tabId === this.tabId) return null;
    if (Date.now() - (cur.at || 0) >= FRESH_MS) return null;   // 心跳过期：持有者已崩溃
    return cur;
  },

  async _heartbeat() {
    await kv.set(KEY, { tabId: this.tabId, at: Date.now() });
  },

  _listen() {
    if (!('BroadcastChannel' in window)) return;
    try { this._bc?.close(); } catch { }
    this._bc = new BroadcastChannel('novaos-lock');
    this._bc.onmessage = (e) => {
      const msg = e.data || {};
      if (msg.tabId === this.tabId) return;
      if (msg.type === 'takeover' && this.acquired && !this.readOnly) {
        this._makeReadOnly('另一个标签页已接管存储');
      } else if (msg.type === 'claim' && this.acquired && !this.readOnly) {
        /* 本标签已持锁：告知后来者，避免它重复持锁 */
        try { this._bc.postMessage({ type: 'holder', tabId: this.tabId }); } catch { }
      }
    };
  },

  forceTakeover() {
    try { this._bc?.postMessage({ type: 'takeover', tabId: this.tabId }); } catch { }
  },

  _makeReadOnly(reason) {
    this.readOnly = true;
    clearInterval(this._timer);
    import('./fs.js').then(({ vfs }) => { vfs.readOnly = true; }).catch(() => { });
    import('./notify.js').then(({ notify }) => {
      notify.push({ title: '本页已转为只读', body: reason + '。为避免数据互相覆盖，请关闭本标签页。', icon: 'alert', source: '系统' });
    }).catch(() => { });
    console.warn('[tablock] 本标签页已转为只读：' + reason);
  },

  release() {
    clearInterval(this._timer);
    /* delKV 是异步的：必须 catch，否则页面卸载前的 rejection 会触发全局错误浮层 */
    try { if (!this.readOnly) kv.del(KEY).catch(() => { }); } catch { }
    try { this._bc?.close(); } catch { }
    this._bc = null;
  },
};
