/* NovaOS 系统服务：窗口管理器 WM
   窗口生命周期 / z 序焦点 / 最大化 / 贴边分屏 / 虚拟桌面工作区
   指针手势、几何与窗口外壳细节在 wm-interact.js：构造时 installInteraction(this)
   注入，内部通过 this.interact.xxx() 委托调用。 */
import { clamp } from '../sdk/dom.js';
import { ipc } from '../../kernel/bus.js';
import { createDisplay } from '../../driver/display.dom.js';
import { installInteraction } from './wm-interact.js';

export const TASKBAR_H = 48;
export const WS_COUNT = 4;     // 虚拟桌面工作区数量
let seq = 0;

/* 视口与媒体查询走显示驱动：系统层不再直接读 window.innerWidth，测试可注入固定视口 */
const display = createDisplay();

class WindowManager {
  windows = new Map();
  order = [];            // z 序，末位在最上（跨工作区全局，展示层按工作区过滤）
  _deskSaved = null;
  /* 工作区：当前实现为单显示器的 N 个编号容器。
     多显示器预留缝：workspaces 的元素是"容器"概念，将来扩展为
     { id, monitor, bounds } 即可让窗口跨显示器（浏览器多窗口 postMessage）迁移，
     窗口侧只需把 workspace 序号换成容器引用，_syncWorkspaceVisibility 换成按容器挂载。 */
  wsCount = WS_COUNT;
  workspaces = [];
  current = 0;           // 当前工作区序号

  constructor() { this.interact = installInteraction(this); }

  init(root) {
    this._root = root;
    this._snapEl = document.getElementById('snap-preview');
    if (!this.workspaces.length) {
      for (let i = 0; i < this.wsCount; i++) this.workspaces.push({ id: i, monitor: 0, label: `工作区 ${i + 1}` });
    }
    window.addEventListener('resize', () => {
      for (const w of this.windows.values()) if (w.state !== 'minimized') this.interact.clampWin(w);
    });
  }
  get workArea() {
    const { w, h } = display.viewport();
    return { w, h: h - TASKBAR_H };
  }

  createWindow(opts = {}) {
    const wa = this.workArea;
    const width = Math.min(opts.width || 780, wa.w - 20);
    const height = Math.min(opts.height || 540, wa.h - 20);
    const cascade = (this.windows.size % 8) * 30;
    const chrome = this.interact.chrome(opts);

    const win = {
      id: `w${++seq}`,
      pid: opts.pid ?? 0,
      appId: opts.appId || 'app',
      el: chrome.winEl, body: chrome.body, titlebar: chrome.titlebar,
      state: 'normal',
      workspace: Number.isInteger(opts.workspace) ? clamp(opts.workspace, 0, this.wsCount - 1) : this.current,
      _rect: { x: 0, y: 0, w: width, h: height },
      _restoreRect: null,
      _prevState: 'normal',
      _subs: {},
      args: opts.args ?? {},
      get focused() { return wm.order[wm.order.length - 1] === win; },
      setTitle(t) { chrome.titleEl.textContent = String(t); },
      setIcon(html) { chrome.icEl.innerHTML = html; },
      on(ev, fn) { if (!win._subs[ev]) win._subs[ev] = new Set(); win._subs[ev].add(fn); return () => win._subs[ev]?.delete(fn); },
      emit(ev, data) { win._subs[ev]?.forEach(fn => { try { fn(data); } catch (e) { console.error('[win]', e); } }); },
      focus: () => wm.focus(win),
      requestClose: () => wm.requestClose(win),
      minimize: () => wm.minimize(win),
      restore: () => wm.restore(win),
      toggleMax: () => wm.toggleMax(win),
    };
    win.setTitle(opts.title || '窗口');
    if (opts.iconHtml) win.setIcon(opts.iconHtml);
    this.interact.bindChrome(win, chrome);

    win._rect = {
      x: clamp(opts.x ?? Math.round((wa.w - width) / 2 + cascade - 80), 0, Math.max(0, wa.w - width)),
      y: clamp(opts.y ?? Math.round((wa.h - height) / 2 + cascade - 70), 0, Math.max(0, wa.h - 44)),
      w: width, h: height,
    };
    this.interact.applyRect(win);

    this.windows.set(win.id, win);
    this._root.append(chrome.winEl);
    chrome.winEl.classList.toggle('ws-off', win.workspace !== this.current);   // 非当前工作区：DOM 隐藏
    if (opts.state === 'maximized') this.toggleMax(win);
    if (win.workspace === this.current) {
      chrome.winEl.animate([{ transform: 'scale(.94)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }],
        { duration: 170, easing: 'cubic-bezier(.2,.8,.3,1)' });
    }
    this.focus(win);
    this._emit('open', win);
    return win;
  }

  focus(w) {
    if (!w || !this.windows.has(w.id)) return;
    if (w.state === 'minimized') return this.restore(w);
    this.order = this.order.filter(x => x !== w);
    this.order.push(w);
    this._applyZ();
    w.el.focus({ preventScroll: true });
    this._emit('focus', w);
  }
  _applyZ() {
    this.order.forEach((w, i) => {
      w.el.style.zIndex = 10 + i;
      w.el.classList.toggle('focused', i === this.order.length - 1);
    });
  }
  active() {
    /* 焦点语义按工作区收敛：全局 z 序顶窗若不属于当前工作区（如空工作区切换后）不参与 */
    const inWs = this.order.filter(w => w.workspace === this.current);
    return inWs[inWs.length - 1] || null;
  }

  requestClose(w) {
    w.emit('close-request');
    if (!w._subs['close-request']?.size) this.closeNow(w);
  }
  closeNow(w) {
    if (!this.windows.has(w.id)) return;
    this.windows.delete(w.id);
    this.order = this.order.filter(x => x !== w);
    this._applyZ();
    /* 退场动画只是修饰：动画被节流（后台标签页、同时关闭大量窗口）或浏览器不支持时，
       节点必须仍然被摘掉，否则每次开合都往 #windows 里留一个死窗口 */
    const drop = () => { if (w.el.isConnected) w.el.remove(); };
    const anim = (!matchMedia || !matchMedia('(prefers-reduced-motion: reduce)').matches)
      && w.el.animate
      && w.el.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(.92)', opacity: 0 }],
        { duration: 130, easing: 'ease-in' });
    if (anim && anim.finished) { anim.finished.then(drop).catch(drop); setTimeout(drop, 600); }
    else drop();
    this._emit('close', w);
  }

  minimize(w) {
    if (w.state === 'minimized') return;
    const btn = document.querySelector(`.tb-app[data-app="${w.appId}"]`);
    const from = w.el.getBoundingClientRect();
    const vp = display.viewport();
    const to = btn ? btn.getBoundingClientRect() : { left: vp.w / 2, top: vp.h - 24, width: 0, height: 0 };
    const dx = to.left + to.width / 2 - (from.left + from.width / 2);
    const dy = to.top + to.height / 2 - (from.top + from.height / 2);
    w._prev = w.state;
    w.state = 'minimized';
    w.el.animate(
      [{ transform: 'none', opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(.12)`, opacity: .15 }],
      { duration: 200, easing: 'cubic-bezier(.4,0,.6,1)' }
    ).finished.then(() => { if (w.state === 'minimized') w.el.style.display = 'none'; }).catch(() => { w.el.style.display = 'none'; });
    this.order = this.order.filter(x => x !== w);
    this._applyZ();
    this._emit('minimize', w);
  }
  restore(w) {
    if (w.state !== 'minimized') { this.focus(w); return; }
    w.state = w._prev === 'maximized' ? 'maximized' : 'normal';
    w.el.classList.toggle('maximized', w.state === 'maximized');
    w.el.style.display = 'flex';
    w.el.animate([{ transform: 'translateY(26px) scale(.92)', opacity: 0 }, { transform: 'none', opacity: 1 }],
      { duration: 180, easing: 'cubic-bezier(.2,.8,.3,1)' });
    this.focus(w);
    this._emit('restore', w);
  }

  toggleMax(w) {
    if (w.state === 'maximized') {
      w.state = 'normal';
      w.el.classList.remove('maximized');
      this.interact.applyRect(w);
    } else {
      if (w.state === 'normal') w._restoreRect = { ...w._rect };
      w.state = 'maximized';
      w.el.classList.add('maximized');
    }
    this.interact.syncMaxCap(w);
    w.emit('layout');
    this._emit('state', w);
  }

  /** 贴边落位（zone: max/left/right/nw/ne/sw/se）—— 几何细节见 wm-interact.js */
  snapTo(w, zone) { return this.interact.snapTo(w, zone); }

  windowsOf(appId) { return [...this.windows.values()].filter(w => w.appId === appId && w.workspace === this.current); }
  visibleWindows() { return this.order.filter(w => w.workspace === this.current && w.state !== 'minimized'); }

  /* ================= 虚拟桌面工作区 ================= */

  /** 所有工作区里的窗口（供会话保存等系统级用途，与展示无关） */
  allWindows() { return [...this.windows.values()]; }

  _syncWorkspaceVisibility() {
    /* 非当前工作区窗口仅切 display（绝对定位元素，无回流抖动）；
       若将来做滑动过渡，用 transform/合成层动画，不改布局属性 */
    for (const w of this.windows.values()) {
      w.el.classList.toggle('ws-off', w.workspace !== this.current);
    }
  }

  /** 切换到指定工作区（越界自动收敛） */
  setWorkspace(i) {
    const idx = clamp(Number(i) || 0, 0, this.wsCount - 1);
    if (idx === this.current) return idx;
    this.current = idx;
    this._syncWorkspaceVisibility();
    const top = this.order.filter(w => w.workspace === idx).pop();
    if (top) this.focus(top);
    this._emit('workspace', null);
    return idx;
  }

  /** 相对切换：Ctrl+Alt+←/→，循环 */
  switchWorkspace(delta) {
    const n = this.wsCount || 1;
    this.setWorkspace((this.current + delta % n + n) % n);
  }

  /** 把窗口移到指定工作区（序号）。目标非当前工作区时窗口就地隐藏。 */
  moveToWorkspace(w, idx) {
    if (!w || !this.windows.has(w.id)) return;
    const target = clamp(Number(idx) || 0, 0, this.wsCount - 1);
    if (target === w.workspace) return;
    const wasTop = this.active() === w;
    w.workspace = target;
    if (target === this.current) {
      w.el.classList.remove('ws-off');
      this.focus(w);
    } else {
      w.el.classList.add('ws-off');
      if (wasTop) {
        const next = this.order.filter(x => x.workspace === this.current).pop();
        if (next) this.focus(next);
      }
    }
    this._emit('state', w);
    this._emit('workspace', null);
  }

  windowsOn(idx) {
    return [...this.windows.values()].filter(w => w.workspace === idx);
  }

  cycleFocus(step = 1) {
    /* Alt+Tab 只在当前工作区循环 */
    const list = this.order.filter(w => w.workspace === this.current);
    if (list.length < 2) { if (list[0]) this.focus(list[0]); return; }
    const top = list[list.length - 1];
    const idx = list.indexOf(top);
    this.focus(list[(idx - step + list.length * 2) % list.length]);
  }
  showDesktop() {
    const visible = this.visibleWindows();
    if (visible.length) {
      this._deskSaved = visible.slice();
      visible.forEach(w => this.minimize(w));
      return true;
    }
    (this._deskSaved || []).forEach(w => {
      if (this.windows.has(w.id) && w.workspace === this.current) this.restore(w);
    });
    this._deskSaved = null;
    return false;
  }

  _emit(type, win) { ipc.emit('sys/window', { type, win }); }
}

export const wm = new WindowManager();
