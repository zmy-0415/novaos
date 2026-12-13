/* NovaOS 服务 —— 本机开发端口监听（dev-server 闭环）
 * 宿主桥接可用时轮询 /host/ports：首次成功轮询的快照作基线（系统常驻端口不打扰），
 * 之后新出现的回环 LISTEN 端口 → 通知 + 任务栏端口条，点击直接用 browser 应用打开预览。
 * 事件：ipc 'devports/change' → [{ port, address, pid, proc, url }]（按端口去重、升序）
 */
import { hostfs } from './hostfs.js';
import { createClock } from '../../driver/clock.js';

/* 轮询定时器走时钟驱动：测试可注入可控时钟，不必等真实 4 秒 */
const clock = createClock();
import { notify } from './notify.js';
import { ipc } from '../../kernel/bus.js';

const POLL_MS = 4000;

/** 地址是否可本机预览：回环或全网卡监听（0.0.0.0 / ::） */
export function isPreviewable(address) {
  const a = String(address || '').toLowerCase().replace(/^\[(.*)\]$/, '$1');
  return a === 'localhost' || a === '::1' || a === '::' || a === '' || a === '0.0.0.0' || a.startsWith('127.');
}

/** 归一化列表：只留可预览地址，按端口去重（回环优先），升序 */
export function normalizePorts(rows) {
  const byPort = new Map();
  for (const r of rows || []) {
    const port = Number(r.port);
    if (!port || port < 1) continue;
    if (!isPreviewable(r.address)) continue;
    const loop = !/^0\.0\.0\.0$|^::$/.test(String(r.address || ''));
    const prev = byPort.get(port);
    if (!prev || (loop && !prev.loopback)) {
      byPort.set(port, { port, address: r.address, pid: r.pid, proc: r.proc, loopback: loop });
    }
  }
  return [...byPort.values()]
    .sort((a, b) => a.port - b.port)
    .map(p => ({ port: p.port, address: p.address, pid: p.pid, proc: p.proc, url: `http://127.0.0.1:${p.port}/` }));
}

export const devports = {
  ports: [],       // 全部可预览端口
  devs: [],        // 基线之后新出现的端口（= 更像用户起的 dev server，任务栏只展示这些）
  available: false,
  _baseline: null,   // Set<port>：首次快照，视为环境背景噪音
  _timer: null,

  async start() {
    await hostfs.probe();
    if (!hostfs.available) return;
    this.available = true;
    await this.refresh().catch(() => { });
    this._timer = clock.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      this.refresh().catch(() => { });
    }, POLL_MS);
  },

  stop() {
    if (this._timer) clock.clearInterval(this._timer);
    this._timer = null;
  },

  /** 拉一次端口表；返回本轮新增的端口条目（也用于测试断言） */
  async refresh() {
    const ad = hostfs.adapter();
    if (!ad.ports) return [];
    const list = normalizePorts(await ad.ports());
    const prevSet = new Set(this.ports.map(p => p.port));
    this.ports = list;
    const recompute = () => {
      const base = this._baseline || new Set();
      this.devs = list.filter(p => !base.has(p.port));
    };
    if (!this._baseline) {
      this._baseline = new Set(list.map(p => p.port));
      recompute();
      ipc.emit('devports/change', this.devs);
      return [];
    }
    const added = list.filter(p => !prevSet.has(p.port));
    recompute();
    if (added.length) {
      for (const p of added) {
        notify.push({
          title: '检测到本机服务',
          body: `${p.url}${p.proc ? ' · ' + p.proc : ''}（任务栏端口条可预览）`,
          icon: 'browser', source: '开发端口',
        });
      }
      ipc.emit('devports/change', this.devs);
    } else if (list.length !== this._count) {
      ipc.emit('devports/change', this.devs);
    }
    this._count = list.length;
    return added;
  },
};
