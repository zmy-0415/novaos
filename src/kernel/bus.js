/* NovaOS 内核 —— IPC 事件总线（进程间通信） */
const channels = new Map();

export const ipc = {
  on(channel, fn) {
    if (!channels.has(channel)) channels.set(channel, new Set());
    channels.get(channel).add(fn);
    return () => ipc.off(channel, fn);
  },
  once(channel, fn) {
    const off = ipc.on(channel, data => { off(); fn(data); });
    return off;
  },
  off(channel, fn) { channels.get(channel)?.delete(fn); },
  emit(channel, data) {
    const set = channels.get(channel);
    if (!set) return;
    for (const fn of [...set]) {
      try { fn(data); } catch (e) { console.error(`[ipc] ${channel} 订阅者出错:`, e); }
    }
  },
  listenerCount(channel) { return channels.get(channel)?.size ?? 0; },
};
