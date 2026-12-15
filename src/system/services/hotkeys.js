/* NovaOS 系统服务：全局快捷键 + Alt+Tab 切换器 */
import { el } from '../sdk/dom.js';
import { icon, appIcon } from '../sdk/icons.js';
import { ipc } from '../../kernel/bus.js';
import { wm } from './wm.js';

let altHeld = false;
let metaDownAt = 0;
let metaUsed = false;
let switcher = null;
let switcherIdx = 0;
let switcherWins = [];

function showSwitcher() {
  switcherWins = wm.visibleWindows();   // 只在当前工作区内切换
  if (switcherWins.length < 2) { wm.cycleFocus(1); return; }
  switcherIdx = switcherWins.length - 2; // 从当前窗口的下一个开始
  if (!switcher) {
    switcher = el('div', { class: 'altswitch' });
    document.getElementById('alttab').append(switcher);
  }
  renderSwitcher();
}
function renderSwitcher() {
  if (!switcher) return;
  switcher.innerHTML = '';
  switcherWins.forEach((w, i) => {
    const item = el('div', { class: 'altswitch-item' + (i === switcherIdx ? ' on' : '') },
      el('div', { class: 'altswitch-ic', html: appIcon(w.appId, 40) }),
      el('div', { class: 'altswitch-tt', text: w.el.querySelector('.win-title')?.textContent || w.appId }),
    );
    switcher.append(item);
  });
  switcher.style.display = 'flex';
}
function commitSwitcher() {
  const target = switcherWins[switcherIdx];
  switcher?.remove(); switcher = null;
  switcherWins = [];
  if (target && wm.windows.has(target.id)) wm.focus(target);
}
function cancelSwitcher() { switcher?.remove(); switcher = null; switcherWins = []; }

export function initHotkeys() {
  window.addEventListener('keydown', (e) => {
    const k = e.key;

    // Alt+Tab / Alt+Q 任务切换（浏览器内 Alt+Tab 可能被操作系统优先捕获，Alt+Q 为备用键）
    if (k === 'Alt') altHeld = true;
    // Ctrl+Alt+Tab → 任务视图（跨工作区窗口总览）；不抢占 Alt+Tab 切换器
    if (e.ctrlKey && e.altKey && k === 'Tab') {
      if (!e.repeat) { e.preventDefault(); ipc.emit('shell/toggle-taskview'); }
      return;
    }
    if (altHeld && (k === 'Tab' || k === 'q' || k === 'Q')) {
      e.preventDefault();
      /* 切换器已打开时每次按下都向前推进一格：按住不放（repeat）与松开再按（新按键）行为一致，
         否则重新按下会重置选中项，永远选不到第三个及之后的窗口 */
      if (switcher) {
        switcherIdx = (switcherIdx - 1 + switcherWins.length) % switcherWins.length;
        renderSwitcher();
      } else showSwitcher();
      return;
    }

    // Alt+F4 关闭当前窗口
    if (e.altKey && k === 'F4') {
      e.preventDefault();
      wm.active()?.requestClose();
      return;
    }

    // Meta 单击 → 开始菜单（组合键使用时不触发）
    if (k === 'Meta') {
      e.preventDefault();
      metaDownAt = Date.now();
      metaUsed = false;
      return;
    }
    if (metaDownAt && k !== 'Meta') metaUsed = true;
    if (e.ctrlKey && k === 'Escape') { e.preventDefault(); ipc.emit('shell/toggle-start'); return; }
    if (e.metaKey && (k === 'e' || k === 'E')) { e.preventDefault(); import('./apps.js').then(m => m.registry.launch('explorer')); return; }
    if (e.metaKey && (k === 'd' || k === 'D')) { e.preventDefault(); wm.showDesktop(); return; }
    if (e.metaKey && (k === 'l' || k === 'L')) { e.preventDefault(); ipc.emit('sys/session', { action: 'lock' }); return; }
    if (e.metaKey && (k === 's' || k === 'S')) { e.preventDefault(); import('./apps.js').then(m => m.registry.launch('settings')); return; }
    // Meta+A → AI 侧边栏（docs/ai-design.md §5）
    if (e.metaKey && (k === 'a' || k === 'A')) { e.preventDefault(); ipc.emit('shell/toggle-ai'); return; }

    // Ctrl+Alt+Delete → 任务管理器
    if (e.ctrlKey && e.altKey && k === 'Delete') {
      e.preventDefault();
      import('./apps.js').then(m => m.registry.launch('taskmgr'));
      return;
    }
    // Ctrl+Shift+Esc → 任务管理器（Windows 习惯键位）
    if (e.ctrlKey && e.shiftKey && (k === 'Escape' || k === 'Esc')) {
      e.preventDefault();
      import('./apps.js').then(m => m.registry.launch('taskmgr'));
      return;
    }
    // Ctrl+Alt+T → 终端（Linux 习惯键位）
    if (e.ctrlKey && e.altKey && (k === 't' || k === 'T')) {
      e.preventDefault();
      import('./apps.js').then(m => m.registry.launch('terminal'));
      return;
    }

    // Ctrl+Alt+←/→ 切换虚拟桌面工作区（循环）；与 Ctrl+Alt+Delete 不同键位，无冲突
    if (e.ctrlKey && e.altKey && (k === 'ArrowLeft' || k === 'ArrowRight')) {
      e.preventDefault();
      wm.switchWorkspace(k === 'ArrowLeft' ? -1 : 1);
      return;
    }
    // Ctrl+Alt+1-4 直达工作区
    if (e.ctrlKey && e.altKey && k >= '1' && k <= '9') {
      const n = Number(k);
      if (n >= 1 && n <= wm.wsCount) { e.preventDefault(); wm.setWorkspace(n - 1); return; }
    }

    // Escape 关闭弹出层
    if (k === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      ipc.emit('shell/close-popups');
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.key === 'Meta' && !metaUsed && Date.now() - metaDownAt < 600) {
      ipc.emit('shell/toggle-start');
      metaUsed = true;
    }
    if (e.key === 'Meta') { metaDownAt = 0; }
    if (e.key === 'Alt') {
      altHeld = false;
      if (switcher) { e.preventDefault(); commitSwitcher(); }
    }
  });
  window.addEventListener('blur', () => { altHeld = false; cancelSwitcher(); });
}
