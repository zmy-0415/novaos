/* NovaOS 服务 —— 开机性能埋点
 * 三阶段计时：模块图加载 → 系统服务就绪 → 桌面可交互。
 * 结果存于 settings（key: bootPerf），开机日志与 neofetch 展示「上次开机耗时」。
 */
import { settings } from './settings.js';

const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

/* t0 固定为 0：performance.now() 本身就是"自导航开始"的毫秒数，
 * 若把 t0 取在模块求值那一刻，modules 会恒等于 1ms（测不到真正的模块图加载）。 */
class BootPerf {
  t0 = (typeof performance !== 'undefined' && performance.now) ? 0 : Date.now();
  marks = {};

  mark(name) { if (this.marks[name] == null) this.marks[name] = now() - this.t0; }

  /** 结束计时：落盘并返回 { modules, shell, desktop, interactive, at } */
  async finish() {
    this.mark('interactive');
    const rec = {
      modules: Math.round(this.marks.modules || 0),
      shell: Math.round(this.marks.shell || 0),
      desktop: Math.round(this.marks.desktop || 0),
      interactive: Math.round(this.marks.interactive || 0),
      at: Date.now(),
    };
    try { settings.set('bootPerf', rec); } catch { /* 忽略 */ }
    return rec;
  }

  /** 上次开机计时（可能为 null） */
  last() { return settings.get('bootPerf', null); }

  /** 人类可读描述 */
  describe(rec) {
    if (!rec) return null;
    return `开机 ${rec.interactive} ms（模块 ${rec.modules} ms · 服务 ${rec.shell} ms · 桌面 ${rec.desktop || rec.shell} ms）`;
  }
}

export const bootPerf = new BootPerf();
