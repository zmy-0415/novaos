/* NovaOS 驱动层 —— 显示驱动（DisplayPort）
 *
 * 窗口管理器需要视口尺寸、媒体查询与动画能力。集中在这里的好处：
 *   - 系统层不直接读 window.innerWidth，测试可以注入固定视口；
 *   - 动画被节流（后台标签页）时的兜底只有一处实现。
 */

export const meta = { id: 'display.dom', port: 'display', capabilities: ['viewport', 'matchMedia', 'animate'] };

export function available() {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

export function createDisplay() {
  return {
    viewport() {
      if (typeof innerWidth !== 'number') return { w: 1280, h: 800 };
      return { w: innerWidth, h: innerHeight };
    },
    matchMedia(query) {
      try {
        return typeof matchMedia === 'function' && matchMedia(query).matches;
      } catch { return false; }
    },
    prefersReducedMotion() {
      return this.matchMedia('(prefers-reduced-motion: reduce)');
    },
    /**
     * 播放动画并返回一个一定会在 ms 内结束的 Promise：
     * Web Animations 的 finished 在动画被节流时可能永不兑现（旧实现踩过，
     * 结果是一次关窗口漏摘 DOM），这里用定时器兜底。
     */
    animate(el, frames, opts = {}, fallbackMs = 600) {
      if (!el || typeof el.animate !== 'function') return Promise.resolve(false);
      let anim;
      try { anim = el.animate(frames, opts); } catch { return Promise.resolve(false); }
      return new Promise((resolve) => {
        let done = false;
        const finish = (ok) => { if (done) return; done = true; resolve(ok); };
        if (anim && anim.finished && typeof anim.finished.then === 'function') {
          anim.finished.then(() => finish(true)).catch(() => finish(false));
        }
        setTimeout(() => finish(false), fallbackMs);
      });
    },
    /** 直接摘除动画节点的兜底（浏览器不支持 animate 时） */
    remove(el) {
      try { if (el && el.isConnected) el.remove(); } catch { /* 忽略 */ }
    },
  };
}
