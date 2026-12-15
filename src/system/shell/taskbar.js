/* NovaOS Shell：任务栏 —— 开始按钮 / 搜索 / 固定与运行应用 / 工作区条 / 系统托盘
 * 托盘弹层见 tray-popups.js，窗口缩略图见 taskbar-thumbs.js；
 * 本文件只保留任务栏本体的布局与按钮状态。
 */
import { el } from '../sdk/dom.js';
import { icon, appIcon } from '../sdk/icons.js';
import { ipc } from '../../kernel/bus.js';
import { wm } from '../services/wm.js';
import { registry } from '../services/apps.js';
import { settings } from '../services/settings.js';
import { devports } from '../services/devports.js';
import { showMenu } from '../sdk/menu.js';
import { buildFlyout, syncClock } from './tray-popups.js';
import { thumbnails } from './taskbar-thumbs.js';

const DEFAULT_PINS = ['explorer', 'terminal', 'editor', 'browser', 'settings'];

class Taskbar {
  init() {
    this.root = document.getElementById('taskbar');
    this.root.innerHTML = '';
    this._fly = null;

    this.appsEl = el('div', { class: 'tb-apps' });
    const center = el('div', { class: 'tb-center' },
      el('button', { class: 'tb-btn tb-start', title: '开始 (Meta)', html: appIcon('about', 20), onclick: () => ipc.emit('shell/toggle-start') }),
      el('button', { class: 'tb-btn tb-search', title: '搜索', html: icon('search', 16), onclick: () => ipc.emit('shell/open-start-search') }),
      el('button', { class: 'tb-btn tb-taskview', title: '任务视图 (Ctrl+Alt+Tab)', html: icon('taskview', 17), onclick: () => ipc.emit('shell/toggle-taskview') }),
      this.appsEl,
    );

    /* 工作区切换条：点击切换，当前高亮（Ctrl+Alt+←/→ 或 Ctrl+Alt+1-4 同效） */
    this.wsEl = el('div', { class: 'tb-ws', role: 'tablist', title: '虚拟桌面工作区' });

    this.clockHm = el('div', { class: 'tb-clock-hm', text: '--:--' });
    this.clockD = el('div', { class: 'tb-clock-d', text: '----/--/--' });
    const clockBtn = el('button', { class: 'tb-btn tb-clock', title: '日历', onclick: () => this._popup('clock') }, this.clockHm, this.clockD);

    this.bellBadge = el('span', { class: 'tb-badge', hidden: true, text: '0' });
    const bellBtn = el('button', { class: 'tb-btn tb-bell', title: '通知中心' }, this.bellBadge);
    bellBtn.insertAdjacentHTML('afterbegin', icon('bell', 15));
    bellBtn.addEventListener('click', () => ipc.emit('shell/toggle-action'));

    /* 本机 dev server 端口条：点击用浏览器应用打开预览 */
    this.devPortsEl = el('div', { class: 'tb-devports', title: '本机监听端口（点击预览）' });

    const tray = el('div', { class: 'tb-tray' },
      this.devPortsEl,
      this.wsEl,
      el('button', { class: 'tb-btn tb-traybtn tb-aibtn', title: 'AI 助手 (Meta+A)', html: icon('sparkle', 15), onclick: () => ipc.emit('shell/toggle-ai') }),
      el('button', { class: 'tb-btn tb-traybtn', title: '网络', html: icon('wifi', 15), onclick: () => this._popup('net') }),
      el('button', { class: 'tb-btn tb-traybtn', title: '音量', html: icon('volume', 15), onclick: () => this._popup('vol') }),
      el('button', { class: 'tb-btn tb-traybtn', title: '电源', html: icon('battery', 15), onclick: () => this._popup('bat') }),
      clockBtn,
      bellBtn,
      el('div', { class: 'tb-desk', title: '显示桌面', onclick: () => wm.showDesktop() }),
    );

    this.root.append(el('div', { class: 'tb-inner' }, center, tray));

    /* 事件订阅 */
    ipc.on('sys/window', ({ type, win }) => {
      this.renderApps();
      if (type === 'workspace') {
        this.renderWs();
        settings.set('activeWorkspace', wm.current);
      }
      if (type === 'open' && win?.appId) this._rememberRecent(win.appId);
    });
    ipc.on('sys/notify-list', items => {
      this.bellBadge.hidden = items.length === 0;
      this.bellBadge.textContent = String(items.length);
    });
    ipc.on('sys/settings', ({ key }) => {
      if (key === 'pinned' || key === 'taskbarAlign') this.renderApps();
    });
    ipc.on('shell/close-popups', () => { this._closeFly(); this._closeThumb(); });
    ipc.on('devports/change', () => this.renderDevPorts());

    /* 点击外部关闭弹出 */
    window.addEventListener('pointerdown', e => {
      if (this._fly && !this._fly.contains(e.target) && !e.target.closest('.tb-traybtn, .tb-clock')) this._closeFly();
      thumbnails.closeIfOutside(e.target);
    }, true);

    this._tick();
    setInterval(() => this._tick(), 5000);
    this.renderApps();
    this.renderWs();
    this.renderDevPorts();
  }

  /* 本机 dev server 端口条 */
  renderDevPorts() {
    const box = this.devPortsEl;
    if (!box) return;
    box.innerHTML = '';
    const list = devports.devs || [];
    box.hidden = list.length === 0;
    for (const p of list) {
      box.append(el('button', {
        class: 'tb-portchip',
        title: `${p.url} · ${p.proc || '未知进程'}${p.pid ? ' (pid ' + p.pid + ')' : ''}\n点击在浏览器应用中预览`,
        text: ':' + p.port,
        onclick: () => {
          const wins = wm.windowsOf('browser');
          if (wins.length) {
            ipc.emit('browser/open-url', { url: p.url });
            wins[wins.length - 1].focus();
          } else {
            registry.launch('browser', { url: p.url });
          }
        },
      }));
    }
  }

  _tick() {
    syncClock(this.clockHm, this.clockD);
  }

  /** 记录最近使用的应用（供开始菜单顶部展示；只保留最近 8 个，避免设置文件无限增长） */
  _rememberRecent(appId) {
    const prev = settings.get('recentApps', []);
    const next = [appId, ...prev.filter(id => id !== appId)].slice(0, 8);
    if (next.length === prev.length && next.every((id, i) => id === prev[i])) return;
    settings.set('recentApps', next);
  }

  renderApps() {
    if (!this.appsEl) return;
    this.root.classList.toggle('align-center', settings.get('taskbarAlign', 'center') === 'center');
    this.appsEl.innerHTML = '';
    const pins = settings.get('pinned', DEFAULT_PINS);
    /* 任务栏只反映当前工作区：运行中判定与窗口列表都按 wm.current 过滤（windowsOf 已过滤） */
    const running = [...new Set([...wm.windows.values()]
      .filter(w => w.workspace === wm.current).map(w => w.appId))];
    const ids = [...new Set([...pins, ...running])];
    for (const id of ids) {
      const mod = registry.get(id);
      if (!mod) continue;
      const wins = wm.windowsOf(id);
      const active = wins.some(w => w.focused);
      const btn = el('button', {
        class: 'tb-btn tb-app' + (wins.length ? ' run' : '') + (active ? ' active' : ''),
        'data-app': id,
        title: mod.title,
        html: appIcon(id, 22),
      }, el('span', { class: 'tb-runline' }));
      btn.addEventListener('pointerenter', () => this._scheduleThumb(btn, id));
      btn.addEventListener('pointerleave', () => this._cancelThumb());
      btn.addEventListener('click', () => {
        this._cancelThumb();
        if (!wins.length) return registry.launch(id);
        const focused = wins.find(w => w.focused);
        if (focused && focused.state !== 'minimized') focused.minimize();
        else wm.restore(wins[0]);
      });
      btn.addEventListener('contextmenu', e => {
        e.preventDefault();
        const pinList = settings.get('pinned', DEFAULT_PINS);
        const pinned = pinList.includes(id);
        showMenu(e.clientX, e.clientY - 8, [
          { label: '打开新窗口', icon: 'external', action: () => registry.launch(id) },
          ...(wins.length ? [{
            label: `打开的窗口（${wins.length}）`, icon: 'grid',
            submenu: wins.map(w => ({
              label: w.el?.querySelector('.win-title')?.textContent || mod.title,
              icon: w.focused ? 'check' : 'monitor',
              hint: w.state === 'minimized' ? '已最小化' : '',
              action: () => { if (w.state === 'minimized') wm.restore(w); else w.focus(); },
            })),
          }] : []),
          { sep: true },
          {
            label: pinned ? '从任务栏取消固定' : '固定到任务栏', icon: 'pin',
            action: () => settings.set('pinned', pinned ? pinList.filter(x => x !== id) : [...pinList, id]),
          },
          ...(wins.length ? [{ label: '关闭所有窗口', icon: 'x', danger: true, action: () => wins.forEach(w => w.requestClose()) }] : []),
        ]);
      });
      this.appsEl.append(btn);
    }
  }

  _closeFly() {
    if (this._fly) { this._fly.remove(); this._fly = null; }
  }

  /* ---------- 工作区切换条 ---------- */
  renderWs() {
    if (!this.wsEl) return;
    this.wsEl.innerHTML = '';
    for (let i = 0; i < wm.wsCount; i++) {
      const n = wm.windowsOn(i).length;
      const dot = el('button', {
        class: 'tb-ws-dot' + (i === wm.current ? ' on' : '') + (n ? ' has-win' : ''),
        role: 'tab',
        title: `工作区 ${i + 1}${n ? `（${n} 个窗口）` : ''} · Ctrl+Alt+${i + 1}`,
        onclick: () => wm.setWorkspace(i),
      }, el('span', { class: 'tb-ws-n', text: String(i + 1) }));
      this.wsEl.append(dot);
    }
  }

  /* ---------- 任务栏窗口缩略图（悬停状态机与渲染见 taskbar-thumbs.js） ---------- */
  _scheduleThumb(btn, appId) { thumbnails.schedule(btn, appId); }
  _cancelThumb() { thumbnails.cancel(); }
  _closeThumb() { thumbnails.close(); }
  _showThumb(btn, appId) { thumbnails.show(btn, appId); }

  /* ---------- 托盘弹层（内容构造见 tray-popups.js） ---------- */
  _popup(kind) {
    if (this._flyKind === kind && this._fly) { this._closeFly(); return; }
    ipc.emit('shell/close-popups');
    this._closeFly();
    const fly = buildFlyout(kind);
    if (!fly) return;
    document.getElementById('popup-layer').append(fly);
    requestAnimationFrame(() => fly.classList.add('show'));
    this._fly = fly;
    this._flyKind = kind;
  }
}

export const taskbar = new Taskbar();
