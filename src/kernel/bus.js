/* NovaOS 内核 —— IPC 事件总线（进程间通信）
 *
 * on/once/off 是订阅；tap 是只读旁路，供事件监视器/诊断观察所有 emit，
 * 不影响订阅者语义，也不计入订阅计数（tap 自己出错会被隔离）。
 */
const CHANNELS = new Map();
const TAPS = new Set();

function call(fn, arg, channel) {
  try { fn(arg); } catch (e) { console.error(`[ipc] ${channel} 订阅者出错:`, e); }
}

export const ipc = {
  on(channel, fn) {
    if (!CHANNELS.has(channel)) CHANNELS.set(channel, new Set());
    CHANNELS.get(channel).add(fn);
    return () => ipc.off(channel, fn);
  },
  once(channel, fn) {
    const off = ipc.on(channel, data => { off(); fn(data); });
    return off;
  },
  off(channel, fn) { CHANNELS.get(channel)?.delete(fn); },
  emit(channel, data) {
    const set = CHANNELS.get(channel);
    if (set) for (const fn of [...set]) call(fn, data, channel);
    if (TAPS.size) {
      const event = { channel, data, at: Date.now() };
      for (const fn of [...TAPS]) call(fn, event, channel);
    }
  },
  /** 旁路观察所有 emit；返回退订函数（监听方关窗/销毁时必须调用） */
  tap(fn) {
    if (typeof fn !== 'function') return () => {};
    TAPS.add(fn);
    return () => TAPS.delete(fn);
  },
  /** 当前频道快照（频道 + 订阅者数），供调试/监视器界面展示 */
  channels() {
    return [...CHANNELS.entries()]
      .map(([channel, set]) => ({ channel, listeners: set.size }))
      .sort((a, b) => b.listeners - a.listeners || a.channel.localeCompare(b.channel));
  },
  listenerCount(channel) { return CHANNELS.get(channel)?.size ?? 0; },
};
