/* NovaOS Shell：通知中心 —— 快捷设置 + 通知列表 */
import { el } from '../sdk/dom.js';
import { icon } from '../sdk/icons.js';
import { ipc } from '../../kernel/bus.js';
import { settings } from '../services/settings.js';
import { notify } from '../services/notify.js';
import { WALLPAPERS } from './wallpapers.js';

const ACCENTS = ['#4cc2ff', '#7c8cff', '#b18cff', '#f472b6', '#f59e0b', '#34d399', '#38bdf8'];

class ActionCenter {
  init() {
    this.root = document.getElementById('action-center');
    this.root.innerHTML = '';

    this.quickGrid = el('div', { class: 'ac-grid' });
    this.bright = el('input', { type: 'range', min: 30, max: 100, value: Math.round(settings.get('brightness', 1) * 100) });
    this.bright.addEventListener('input', () => settings.set('brightness', this.bright.value / 100));

    this.listWrap = el('div', { class: 'ac-notis' });
    const header = el('div', { class: 'fly-title row', style: { marginTop: '14px' } },
      el('span', { text: '通知' }),
      el('span', { class: 'grow' }),
      el('button', { class: 'btn', style: { padding: '3px 10px' }, text: '全部清除', onclick: () => notify.clear() }),
    );

    this.root.append(
      el('div', { class: 'fly-title', text: '快捷设置' }),
      this.quickGrid,
      el('div', { class: 'ac-bright row' }, el('span', { html: icon('sun', 16) }), this.bright),
      header,
      this.listWrap,
    );

    ipc.on('shell/toggle-action', () => this.toggle());
    ipc.on('shell/close-popups', () => this.close());
    ipc.on('sys/settings', ({ key }) => { if (key === 'brightness' || key === 'dnd' || key === 'theme') this.syncTiles(); });
    ipc.on('sys/notify-list', () => this.renderList());

    window.addEventListener('pointerdown', e => {
      if (this.root.classList.contains('open') && !this.root.contains(e.target) && !e.target.closest('.tb-bell')) this.close();
    }, true);

    this.syncTiles();
    this.renderList();
    this._applyDim();
  }

  open() { this.root.classList.add('open'); this.syncTiles(); this.renderList(); }
  close() { this.root.classList.remove('open'); }
  toggle() { this.root.classList.contains('open') ? this.close() : this.open(); }

  _tiles() {
    return [
      {
        name: () => (settings.get('theme') === 'dark' ? '深色模式' : '浅色模式'),
        icon: () => icon(settings.get('theme') === 'dark' ? 'moon' : 'sun', 18),
        on: () => settings.get('theme') === 'dark',
        toggle: () => settings.set('theme', settings.get('theme') === 'dark' ? 'light' : 'dark'),
      },
      {
        name: () => '勿扰模式',
        icon: () => icon(settings.get('dnd') ? 'bell-off' : 'bell', 18),
        on: () => settings.get('dnd'),
        toggle: () => settings.set('dnd', !settings.get('dnd')),
      },
      {
        name: () => '下一张壁纸',
        icon: () => icon('image', 18),
        action: () => {
          const ids = WALLPAPERS.map(w => w.id);
          const idx = ids.indexOf(settings.get('wallpaper', 'snow'));
          settings.set('wallpaper', ids[(idx + 1) % ids.length]);
          settings.set('customWallpaper', null);
        },
      },
      {
        name: () => '更换主题色',
        icon: () => icon('palette', 18),
        action: () => {
          const cur = settings.get('accent', '#4cc2ff');
          settings.set('accent', ACCENTS[(ACCENTS.indexOf(cur) + 1) % ACCENTS.length]);
        },
      },
      {
        name: () => '任务栏居中',
        icon: () => icon('sliders', 18),
        on: () => settings.get('taskbarAlign', 'center') === 'center',
        toggle: () => settings.set('taskbarAlign', settings.get('taskbarAlign', 'center') === 'center' ? 'left' : 'center'),
      },
      {
        name: () => '锁屏',
        icon: () => icon('lock', 18),
        action: () => ipc.emit('sys/session', { action: 'lock' }),
      },
    ];
  }

  syncTiles() {
    this.quickGrid.innerHTML = '';
    for (const t of this._tiles()) {
      this.quickGrid.append(el('button', {
        class: 'ac-tile' + (t.on?.() ? ' on' : ''),
        onclick: () => { (t.toggle || t.action).call(t); this.syncTiles(); },
      },
        el('span', { class: 'ac-tile-ic', html: t.icon() }),
        el('span', { class: 'ac-tile-name', text: t.name() }),
      ));
    }
    this._applyDim();
  }

  _applyDim() {
    const b = Number(settings.get('brightness', 1));
    document.getElementById('dim-overlay').style.opacity = String(Math.max(0, (1 - b) * 0.55));
  }

  renderList() {
    this.listWrap.innerHTML = '';
    if (!notify.items.length) {
      this.listWrap.append(el('div', { class: 'ac-empty', text: '暂无新通知' }));
      return;
    }
    for (const n of notify.items) {
      this.listWrap.append(el('div', {
        class: 'ac-noti',
        onclick: () => { n.action?.(); notify.remove(n.id); this.renderList(); },
      },
        el('div', { class: 'ac-noti-ic', html: n.iconHtml || icon(n.icon, 17) }),
        el('div', { class: 'ac-noti-txt' },
          el('div', { class: 'ac-noti-title', text: n.title }),
          n.body ? el('div', { class: 'ac-noti-body', text: n.body }) : null,
          el('div', { class: 'ac-noti-src', text: `${n.source} · ${new Date(n.time).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}` }),
        ),
        el('button', {
          class: 'ac-noti-x', html: icon('chrome-close', 10),
          onclick: e => { e.stopPropagation(); notify.remove(n.id); this.renderList(); },
        }),
      ));
    }
  }
}

export const actionCenter = new ActionCenter();
