/* NovaOS Shell：任务栏窗口缩略图 —— 悬停延时 / 移出缓冲 / 窗口 DOM 克隆缩放
 * 从 taskbar.js 拆出：这里只关心预览卡的生命周期与渲染；
 * 任务栏本体把按钮上的 schedule / cancel / close 委托给本类。
 */
import { el, clamp } from '../sdk/dom.js';
import { icon } from '../sdk/icons.js';
import { ipc } from '../../kernel/bus.js';
import { wm, TASKBAR_H } from '../services/wm.js';

const THUMB_DELAY = 400;      // 悬停多久后弹出预览
const THUMB_W = 216, THUMB_H = 132;   // 预览卡片视口尺寸

export class TaskbarThumbs {
  constructor() {
    this.pop = null;
    this.appId = null;
    this._timer = 0;
    this._hoverTimer = 0;
  }

  /** 指针进入图标：延时弹出；已有预览先撤掉 */
  schedule(btn, appId) {
    this.cancel();
    this._timer = setTimeout(() => { this._timer = null; this.show(btn, appId); }, THUMB_DELAY);
  }

  /** 指针离开图标：未弹出则直接撤；已弹出则多留一拍，给鼠标移入预览卡的机会 */
  cancel() {
    if (this._timer) { clearTimeout(this._timer); this._timer = null; }
    if (!this.pop) return;
    clearTimeout(this._hoverTimer);
    this._hoverTimer = setTimeout(() => this.close(), 220);
  }

  close() {
    if (this._timer) { clearTimeout(this._timer); this._timer = null; }
    if (this._hoverTimer) { clearTimeout(this._hoverTimer); this._hoverTimer = null; }
    if (this.pop) { this.pop.remove(); this.pop = null; }
    this.appId = null;
  }

  /** 点击外部关闭：供任务栏的全局 pointerdown 使用 */
  closeIfOutside(target) {
    if (this.pop && !this.pop.contains(target) && !target.closest?.('.tb-app')) this.close();
  }

  show(btn, appId) {
    const wins = wm.windowsOf(appId);
    if (!wins.length) return;
    ipc.emit('shell/close-popups');   // 关掉托盘弹层，避免互相遮挡
    this.close();
    const layer = document.getElementById('popup-layer');
    const pop = el('div', { class: 'tb-thumbs' }, wins.map(w => this.card(w)));
    pop.addEventListener('pointerenter', () => clearTimeout(this._hoverTimer));
    pop.addEventListener('pointerleave', () => this.close());
    layer.append(pop);
    /* 定位：锚定按钮上方，水平钳制在视口内（fixed 定位，视口坐标） */
    const r = btn.getBoundingClientRect();
    const pw = pop.offsetWidth || THUMB_W;
    const left = clamp(r.left + r.width / 2 - pw / 2, 8, Math.max(8, innerWidth - pw - 8));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.bottom = `${TASKBAR_H + 8}px`;
    requestAnimationFrame(() => pop.classList.add('show'));
    this.pop = pop;
    this.appId = appId;
  }

  /** 单个窗口预览卡：克隆窗口 DOM → transform:scale 塞进固定尺寸视口 */
  card(w) {
    const r = w._rect || { w: 780, h: 540 };
    const scale = Math.min(THUMB_W / Math.max(1, r.w), THUMB_H / Math.max(1, r.h));
    const clone = w.el.cloneNode(true);
    clone.classList.remove('ws-off', 'focused');
    /* 克隆体去功能化：去 id 防重复；iframe/video 换占位（避免重载）；
       canvas 内容 cloneNode 不带走，手绘一帧拷贝过去 */
    clone.removeAttribute?.('id');
    if (clone.querySelectorAll) {
      for (const n of clone.querySelectorAll('[id]')) n.removeAttribute?.('id');
      for (const n of clone.querySelectorAll('iframe, video')) {
        n.replaceWith(el('div', { class: 'thumb-ph', html: icon('monitor', 22) }));
      }
      const srcCanvases = w.el.querySelectorAll?.('canvas') || [];
      const dstCanvases = clone.querySelectorAll?.('canvas') || [];
      for (let i = 0; i < srcCanvases.length; i++) {
        try { dstCanvases[i]?.getContext('2d')?.drawImage(srcCanvases[i], 0, 0); } catch { /* 跨域画布忽略 */ }
      }
    }
    clone.setAttribute('style', `position:absolute;left:0;top:0;width:${Math.round(r.w)}px;height:${Math.round(r.h)}px;margin:0;inset:auto;`);
    const holder = el('div', { class: 'thumb-scale' });
    holder.style.width = `${Math.round(r.w)}px`;
    holder.style.height = `${Math.round(r.h)}px`;
    holder.style.transform = `scale(${scale})`;
    holder.append(clone);
    const title = w.el?.querySelector?.('.win-title')?.textContent || w.appId;
    return el('button', {
      class: 'tb-thumb',
      title: title + (w.state === 'minimized' ? '（已最小化）' : ''),
      onclick: () => { this.close(); if (w.state === 'minimized') wm.restore(w); else wm.focus(w); },
    },
      el('div', { class: 'thumb-vp', style: { width: THUMB_W + 'px', height: THUMB_H + 'px' } }, holder),
      el('div', { class: 'thumb-tt' },
        el('span', { class: 'thumb-tt-txt', text: title }),
        w.state === 'minimized' ? el('span', { class: 'thumb-tt-tag', text: '已最小化' }) : null,
      ),
    );
  }
}

export const thumbnails = new TaskbarThumbs();
