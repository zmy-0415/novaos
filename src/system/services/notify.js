/* NovaOS 系统服务：通知中心 —— toast 弹出 + 通知存储 */
import { el } from '../sdk/dom.js';
import { icon } from '../sdk/icons.js';
import { ipc } from '../../kernel/bus.js';
import { settings } from './settings.js';
import { sound } from '../../driver/audio.web.js';

class NotifyService {
  items = [];
  _c = null;

  init() {
    this._c = document.getElementById('toasts');
  }
  push({ title, body = '', icon: ic = 'bell', iconHtml = null, source = '系统', timeout = 4600, silent = false, action = null }) {
    const item = {
      id: `nt${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      title, body, icon: ic, iconHtml, source, time: Date.now(), action,
    };
    this.items.unshift(item);
    if (this.items.length > 40) this.items.pop();
    if (!silent) { try { sound.notify(); } catch { /* 无声卡环境忽略 */ } }
    if (!settings.get('dnd')) this._toast(item);
    ipc.emit('sys/notify-list', this.items);
    return item.id;
  }
  _toast(item) {
    if (!this._c) return;
    const t = el('div', { class: 'toast' },
      el('div', { class: 'toast-ic', html: item.iconHtml || icon(item.icon, 18) }),
      el('div', { class: 'toast-txt' },
        el('div', { class: 'toast-title', text: item.title }),
        item.body ? el('div', { class: 'toast-body', text: item.body }) : null,
        el('div', { class: 'toast-src', text: item.source }),
      ),
      el('button', { class: 'toast-x', html: icon('chrome-close', 10), onclick: e => { e.stopPropagation(); dismiss(); } }),
    );
    const dismiss = () => {
      t.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(48px)' }], { duration: 170 })
        .finished.then(() => t.remove()).catch(() => t.remove());
    };
    const timer = setTimeout(dismiss, item.timeout);
    t.addEventListener('click', () => { clearTimeout(timer); dismiss(); item.action?.(); });
    this._c.append(t);
    while (this._c.children.length > 4) this._c.firstChild.remove();
  }
  remove(id) {
    this.items = this.items.filter(i => i.id !== id);
    ipc.emit('sys/notify-list', this.items);
  }
  clear() {
    this.items = [];
    ipc.emit('sys/notify-list', this.items);
  }
}

export const notify = new NotifyService();
