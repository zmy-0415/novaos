/* NovaOS Shell：开机引导画面
 *
 * 设计原则：**引导画面不制造等待**。
 * 旧实现在这里写死了 700ms 的下限（真实工作只要 ~450ms），把开机时间人为拉长；
 * 现在只有真实进度：每一行日志来自一个真实启动阶段，全部结束立刻淡出。
 * 淡出只是视觉过渡，不阻塞后续流程（登录界面在淡出同帧就开始渲染）。
 */
import { el } from '../sdk/dom.js';
import { appIcon } from '../sdk/icons.js';

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const FADE_MS = 240;

export function bootScreen() {
  const scr = document.getElementById('boot-screen');
  scr.hidden = false;
  scr.innerHTML = '';
  const barFill = el('div', { class: 'boot-bar-fill' });
  const log = el('div', { class: 'boot-log mono' });
  scr.append(
    el('div', { class: 'boot-center' },
      el('div', { class: 'boot-logo', html: appIcon('about', 88) }),
      el('div', { class: 'boot-name', text: 'NovaOS' }),
      el('div', { class: 'boot-sub', text: '网页操作系统 · 底层基于浏览器' }),
      el('div', { class: 'boot-bar' }, barFill),
      log,
    ),
    el('div', { class: 'boot-foot', text: '点击任意位置可跳过' }),
  );

  let done = 0;
  let finished = false;
  const total = 9;   // 仅用于进度条观感，不参与任何计时

  const finish = () => {
    if (finished) return;
    finished = true;
    barFill.style.width = '100%';
    scr.classList.add('fade');
    if (reducedMotion()) { scr.hidden = true; return; }
    setTimeout(() => { scr.hidden = true; }, FADE_MS);
  };
  scr.addEventListener('click', finish, { once: true });

  return {
    appendLog(text, style) {
      if (finished) return;
      log.append(el('div', { text, style: style || {} }));
      done = Math.min(total, done + 1);
      barFill.style.width = `${Math.round((done / total) * 100)}%`;
    },
    /** 真实工作结束即完成：没有任何固定等待 */
    async waitReady() { finish(); },
    /** 启动失败时把错误直接显示在引导屏上 */
    showFatal(message) {
      finished = true;
      scr.hidden = false;
      scr.innerHTML = '';
      scr.append(el('div', { class: 'boot-center' },
        el('h2', { style: { marginBottom: '10px' }, text: '启动错误' }),
        el('pre', {
          class: 'mono',
          style: {
            color: '#f66', whiteSpace: 'pre-wrap', textAlign: 'left',
            maxWidth: '80vw', maxHeight: '60vh', overflow: 'auto', fontSize: '12px',
          },
          text: String(message),
        }),
      ));
    },
  };
}
