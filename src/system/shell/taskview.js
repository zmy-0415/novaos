/* NovaOS Shell：任务视图 —— 跨工作区窗口总览
 * 入口：任务栏「任务视图」按钮 / Ctrl+Alt+Tab。
 * 点击卡片切到所在工作区并聚焦；右键可移动工作区或关闭；Esc / 点击空白关闭。
 */
import { el } from '../sdk/dom.js';
import { icon, appIcon } from '../sdk/icons.js';
import { ipc } from '../../kernel/bus.js';
import { wm } from '../services/wm.js';
import { showMenu } from '../sdk/menu.js';

class TaskView {
  constructor() {
    this.root = null;
    this.panel = null;
    this.open = false;
    this._prevFocus = null;
  }

  init() {
    if (this.root) return;
    this.panel = el('div', { class: 'tv-panel', tabindex: '-1', role: 'document' });
    this.root = el('div', {
      class: 'tv-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': '任务视图', hidden: true,
    }, this.panel);
    document.body.append(this.root);
    this.root.addEventListener('pointerdown', e => { if (e.target === this.root) this.close(); });
    ipc.on('shell/toggle-taskview', () => this.toggle());
    ipc.on('shell/close-popups', () => this.close());
    ipc.on('sys/window', () => { if (this.open) this.render(); });
    window.addEventListener('keydown', e => {
      if (!this.open) return;
      if (e.key === 'Escape') { e.preventDefault(); this.close(); }
      else if (e.key >= '1' && e.key <= String(wm.wsCount)) {
        e.preventDefault();
        wm.setWorkspace(Number(e.key) - 1);
        this.close();
      }
    });
  }

  toggle() { this.open ? this.close() : this.show(); }

  show() {
    if (!this.root) return;
    ipc.emit('shell/close-popups');
    this._prevFocus = document.activeElement;
    this.open = true;
    this.root.hidden = false;
    this.render();
    requestAnimationFrame(() => this.root.classList.add('show'));
    setTimeout(() => this.panel.focus?.(), 30);
  }

  close() {
    if (!this.open || !this.root) return;
    this.open = false;
    this.root.classList.remove('show');
    setTimeout(() => { if (!this.open) this.root.hidden = true; }, 160);
    const prev = this._prevFocus;
    this._prevFocus = null;
    if (prev && prev !== document.body && prev.isConnected) {
      try { prev.focus({ preventScroll: true }); } catch { /* 忽略 */ }
    }
  }

  render() {
    if (!this.root || !this.open) return;
    this.panel.innerHTML = '';
    const total = wm.allWindows().length;
    this.panel.append(
      el('div', { class: 'tv-head' },
        el('div', { class: 'tv-title' },
          el('span', { class: 'tv-title-ic', html: icon('taskview', 18) }),
          el('span', { text: '任务视图' }),
        ),
        el('span', { class: 'tv-hint', text: `${total} 个窗口 · 点击窗口切换 · 右键移动工作区 · Esc 关闭` }),
      ),
    );
    const wrap = el('div', { class: 'tv-ws-wrap' });
    for (let i = 0; i < wm.wsCount; i++) {
      const wins = wm.windowsOn(i);
      const current = i === wm.current;
      const ws = el('div', { class: 'tv-ws' + (current ? ' current' : ''), dataset: { ws: String(i) } });
      const head = el('button', {
        class: 'tv-ws-head',
        title: `切换到工作区 ${i + 1}（数字键 ${i + 1}）`,
        onclick: () => { wm.setWorkspace(i); this.close(); },
      },
        el('span', { class: 'tv-ws-name', text: `工作区 ${i + 1}` }),
        el('span', { class: 'tv-ws-count', text: `${wins.length}` }),
        current ? el('span', { class: 'tv-ws-current', text: '当前' }) : null,
      );
      const body = el('div', { class: 'tv-ws-body' });
      if (!wins.length) body.append(el('div', { class: 'tv-empty', text: '空工作区' }));
      for (const w of wins) body.append(this._card(w));
      ws.append(head, body);
      wrap.append(ws);
    }
    this.panel.append(wrap);
  }

  _card(w) {
    const title = w.el?.querySelector('.win-title')?.textContent || w.appId;
    const active = w.workspace === wm.current && w.focused;
    const card = el('button', {
      class: 'tv-card' + (active ? ' focused' : '') + (w.state === 'minimized' ? ' minimized' : ''),
      title,
      onclick: () => this._go(w),
    },
      el('span', { class: 'tv-card-ic', html: appIcon(w.appId, 26) }),
      el('span', { class: 'tv-card-main' },
        el('span', { class: 'tv-card-title', text: title }),
        el('span', { class: 'tv-card-sub', text: (w.state === 'minimized' ? '已最小化' : active ? '当前窗口' : '窗口') }),
      ),
    );
    card.addEventListener('contextmenu', e => {
      e.preventDefault();
      e.stopPropagation();
      showMenu(e.clientX, e.clientY, [
        { label: '切换到该窗口', icon: 'monitor', action: () => this._go(w) },
        { label: '关闭窗口', icon: 'x', danger: true, action: () => w.requestClose() },
        { sep: true },
        ...Array.from({ length: wm.wsCount }, (_, i) => ({
          label: `移到工作区 ${i + 1}`,
          icon: 'grid',
          disabled: i === w.workspace,
          action: () => { wm.moveToWorkspace(w, i); this.render(); },
        })),
      ]);
    });
    return card;
  }

  _go(w) {
    if (w.state === 'minimized') wm.restore(w);
    if (w.workspace !== wm.current) wm.setWorkspace(w.workspace);
    wm.focus(w);
    this.close();
  }
}

export const taskView = new TaskView();
