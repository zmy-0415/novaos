/* NovaOS 系统服务：窗口交互手势与几何
   拖动（dragStart）/ 8 向缩放（resizeStart）/ 贴边检测（detectSnap）/
   贴边预览（showSnapPreview）/ 落位（snapTo）/ 窗口外壳（标题栏、按钮、右键菜单）构建。
   wm.js 构造时 installInteraction(wm) 拿到本对象，内部以 this.interact.xxx() 委托，
   使「指针手势 + 几何」与「窗口生命周期 + 工作区」分属两个模块（各自守住 300 行预算）。 */
import { el, clamp } from '../sdk/dom.js';
import { icon } from '../sdk/icons.js';
import { showMenu } from '../sdk/menu.js';

const RS_DIRS = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const MIN_W = 320, MIN_H = 180;

/** 贴边区域 → 目标矩形：落位与拖动预览共用同一张表，避免两处几何漂移 */
function snapRect(zone, W, H) {
  const hw = W / 2, hh = H / 2;
  return {
    max: { x: 0, y: 0, w: W, h: H },
    left: { x: 0, y: 0, w: hw, h: H }, right: { x: hw, y: 0, w: hw, h: H },
    nw: { x: 0, y: 0, w: hw, h: hh }, ne: { x: hw, y: 0, w: hw, h: hh },
    sw: { x: 0, y: hh, w: hw, h: hh }, se: { x: hw, y: hh, w: hw, h: hh },
  }[zone] || null;
}

/**
 * 把交互与几何方法挂到 wm 上。
 * @param {object} wm WindowManager 实例（wm.js 内部用法：this.interact.*）
 * @returns {object} wm.interact
 */
export function installInteraction(wm) {
  const api = {
    RS_DIRS,

    /* ---------------- 几何 ---------------- */
    applyRect(w) {
      const r = w._rect;
      w.el.style.left = r.x + 'px'; w.el.style.top = r.y + 'px';
      w.el.style.width = r.w + 'px'; w.el.style.height = r.h + 'px';
    },
    clampWin(w) {
      const wa = wm.workArea;
      if (w.state === 'maximized') return;
      w._rect.w = Math.min(w._rect.w, wa.w);
      w._rect.h = Math.min(w._rect.h, wa.h);
      w._rect.x = clamp(w._rect.x, -(w._rect.w - 90), wa.w - 90);
      w._rect.y = clamp(w._rect.y, 0, wa.h - 40);
      api.applyRect(w);
    },
    /** 最大化按钮图标随窗口状态同步（状态也可能被拖动/贴边改写，不能只在 toggleMax 里更新） */
    syncMaxCap(w) {
      const cap = w.el.querySelector('.cap-max');
      if (cap) cap.innerHTML = icon(w.state === 'maximized' ? 'chrome-restore' : 'chrome-max', 10);
    },

    /* ---------------- 窗口外壳 ---------------- */
    /** 建 DOM（win 对象还不存在，事件在 bindChrome 里接） */
    chrome(opts) {
      const icEl = el('div', { class: 'win-ic' });
      const titleEl = el('div', { class: 'win-title' });
      const capMin = el('button', { class: 'cap cap-min', title: '最小化', html: icon('chrome-min', 10) });
      const capMax = el('button', { class: 'cap cap-max', title: '最大化', html: icon('chrome-max', 10) });
      const capClose = el('button', { class: 'cap cap-close', title: '关闭', html: icon('chrome-close', 11) });
      const titlebar = el('div', { class: 'win-tb' }, icEl, titleEl,
        el('div', { class: 'win-cap' }, capMin, capMax, capClose));
      const body = el('div', { class: 'win-body' });
      const winEl = el('div', { class: 'win', tabindex: '-1' }, titlebar, body);
      const handles = [];
      if (opts.resizable !== false) {
        for (const d of RS_DIRS) handles.push(el('div', { class: `rs rs-${d}`, 'data-rs': d }));
        winEl.append(...handles);
      }
      return { winEl, body, titlebar, icEl, titleEl, capMin, capMax, capClose, handles };
    },
    /** 外壳事件接到 wm（顺序与拆分前一致） */
    bindChrome(win, chrome) {
      win.el.addEventListener('pointerdown', () => wm.focus(win), true);
      win.titlebar.addEventListener('pointerdown', e => api.dragStart(win, e));
      win.titlebar.addEventListener('dblclick', e => { if (!e.target.closest('.cap')) wm.toggleMax(win); });
      win.titlebar.addEventListener('contextmenu', e => {
        if (e.target.closest('.cap')) return;
        e.preventDefault();
        showMenu(e.clientX, e.clientY, [
          { label: '最小化', icon: 'chrome-min', disabled: win.state === 'minimized', action: () => wm.minimize(win) },
          { label: win.state === 'maximized' ? '向下还原' : '最大化', icon: 'chrome-max', action: () => wm.toggleMax(win) },
          { sep: true },
          {
            label: '移动到工作区', icon: 'grid',
            submenu: wm.workspaces.map((ws, i) => ({
              label: ws.label,
              icon: i === win.workspace ? 'check' : 'monitor',
              hint: i === wm.current ? '当前' : '',
              disabled: i === win.workspace,
              action: () => wm.moveToWorkspace(win, i),
            })),
          },
          { sep: true },
          { label: '关闭', icon: 'chrome-close', shortcut: 'Alt+F4', danger: true, action: () => wm.requestClose(win) },
        ]);
      });
      chrome.capMin.addEventListener('click', () => wm.minimize(win));
      chrome.capMax.addEventListener('click', () => wm.toggleMax(win));
      chrome.capClose.addEventListener('click', () => wm.requestClose(win));
      for (const handle of chrome.handles) {
        handle.addEventListener('pointerdown', e => api.resizeStart(win, e, handle.dataset.rs));
      }
    },

    /* ---------------- 贴边分屏 ---------------- */
    /** 指针位置 → 贴边区域（顶边最大化，左右边缘按纵向位置分上/中/下三格） */
    detectSnap(cx, cy) {
      const h = wm.workArea.h;
      if (cy <= 3) return 'max';
      if (cx <= 8) return cy < h * 0.28 ? 'nw' : cy >= h * 0.72 ? 'sw' : 'left';
      if (cx >= wm.workArea.w - 9) return cy < h * 0.28 ? 'ne' : cy >= h * 0.72 ? 'se' : 'right';
      return null;
    },
    /** 半透明落位预览：null 收起，其余按 snapRect 摆位 */
    showSnapPreview(zone) {
      const elp = wm._snapEl;
      if (!zone) { elp.classList.remove('show'); return; }
      const { w, h } = wm.workArea;
      const r = snapRect(zone, w, h);
      Object.assign(elp.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
      elp.classList.add('show');
    },
    /** 把窗口落到指定贴边区域（zone = max 走最大化） */
    snapTo(w, zone) {
      const W = wm.workArea.w, h = wm.workArea.h;
      if (zone === 'max') { if (w.state !== 'maximized') wm.toggleMax(w); return; }
      if (w.state === 'maximized') { w.state = 'normal'; w.el.classList.remove('maximized'); api.syncMaxCap(w); }
      if (w.state === 'normal' && !w._restoreRect) w._restoreRect = { ...w._rect };
      const r = snapRect(zone, W, h);
      if (r) w._rect = r;
      api.applyRect(w);
      w.emit('layout');
      wm._emit('state', w);
    },

    /* ---------------- 拖动 ---------------- */
    dragStart(w, e) {
      if (e.button !== 0 || e.target.closest('.cap')) return;
      wm.focus(w);
      let grabDX, grabDY;
      if (w.state === 'maximized') {
        const r = w._restoreRect || { w: Math.round(wm.workArea.w * .62), h: Math.round(wm.workArea.h * .62) };
        w.state = 'normal'; w.el.classList.remove('maximized');
        api.syncMaxCap(w);
        w._rect = { w: r.w, h: r.h, x: e.clientX - r.w / 2, y: Math.max(0, e.clientY - 18) };
        grabDX = r.w / 2; grabDY = 18;
      } else {
        grabDX = e.clientX - w._rect.x; grabDY = e.clientY - w._rect.y;
      }
      api.applyRect(w);
      let pending = null, raf = 0, zone = null;
      const move = (ev) => {
        pending = { x: ev.clientX - grabDX, y: ev.clientY - grabDY, cx: ev.clientX, cy: ev.clientY };
        if (!raf) raf = requestAnimationFrame(apply);
      };
      const apply = () => {
        raf = 0;
        if (!pending) return;
        w._rect.x = pending.x; w._rect.y = Math.max(-6, pending.y);
        api.applyRect(w);
        const z = api.detectSnap(pending.cx, pending.cy);
        if (z !== zone) { zone = z; api.showSnapPreview(z); }
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        cancelAnimationFrame(raf);
        api.showSnapPreview(null);
        if (!wm.windows.has(w.id)) return;   // 拖动中窗口已被销毁
        if (zone) api.snapTo(w, zone); else api.clampWin(w);
        w.emit('layout');
        wm._emit('state', w);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
      e.preventDefault();
    },

    /* ---------------- 8 向缩放 ---------------- */
    resizeStart(w, e, dir) {
      if (w.state === 'maximized' || w.state === 'minimized') return;
      wm.focus(w);
      const start = { ...w._rect, mx: e.clientX, my: e.clientY };
      let pending = null, raf = 0;
      const apply = () => {
        raf = 0;
        if (!pending) return;
        const dx = pending.x - start.mx, dy = pending.y - start.my;
        let { x, y } = start, rw = start.w, rh = start.h;
        if (dir.includes('e')) rw = Math.max(MIN_W, start.w + dx);
        if (dir.includes('s')) rh = Math.max(MIN_H, start.h + dy);
        if (dir.includes('w')) { rw = Math.max(MIN_W, start.w - dx); x = start.x + (start.w - rw); }
        if (dir.includes('n')) {
          rh = Math.max(MIN_H, start.h - dy);
          y = start.y + (start.h - rh);
          if (y < 0) { rh += y; y = 0; }
        }
        w._rect = { x, y, w: rw, h: rh };
        api.applyRect(w);
      };
      const move = (ev) => {
        pending = { x: ev.clientX, y: ev.clientY };
        if (!raf) raf = requestAnimationFrame(apply);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        cancelAnimationFrame(raf);
        if (wm.windows.has(w.id) && pending) apply();
        if (!wm.windows.has(w.id)) return;   // 窗口在缩放中被销毁
        w.emit('layout');
        wm._emit('state', w);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
      e.preventDefault();
    },
  };
  return api;
}
