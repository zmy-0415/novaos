/* NovaOS 驱动层 —— 时钟/动画驱动（ClockPort）
 *
 * 内核与系统层不直接摸全局定时器：测试可以注入可控时钟，
 * 浏览器里则由本驱动落到 setTimeout / requestAnimationFrame。
 */

export const meta = { id: 'clock.dom', port: 'clock', capabilities: ['now', 'timeout', 'animation'] };

export function available() {
  return typeof setTimeout === 'function';
}

export function createClock() {
  const raf = typeof requestAnimationFrame === 'function'
    ? (fn) => requestAnimationFrame(fn)
    : (fn) => setTimeout(() => fn(Date.now()), 16);
  const caf = typeof cancelAnimationFrame === 'function'
    ? (h) => cancelAnimationFrame(h)
    : (h) => clearTimeout(h);

  return {
    now: () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()),
    wall: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (h) => clearInterval(h),
    requestAnimationFrame: raf,
    cancelAnimationFrame: caf,
  };
}
