/* NovaOS Shell：开始菜单 —— 应用列表 / 全局搜索（应用/文件名/文件内容）/ 电源 */
import { el } from '../sdk/dom.js';
import { icon, appIcon, nodeIcon, avatarSvg } from '../sdk/icons.js';
import { ipc } from '../../kernel/bus.js';
import { registry } from '../services/apps.js';
import { vfs } from '../services/fs.js';
import { users } from '../services/users.js';
import { settings } from '../services/settings.js';
import { showMenu } from '../sdk/menu.js';
import { openPath } from '../services/fileops.js';
import { searchContent } from '../services/search.js';
import { matchCommands } from './commands.js';
import { avatarSvg as avatar } from '../sdk/icons.js';

class StartMenu {
  init() {
    this.root = document.getElementById('start-menu');
    this.root.innerHTML = '';
    this._searchTimer = 0;

    this.searchInput = el('input', {
      class: 'sm-input',
      placeholder: '搜索应用、文件、设置与命令',
      oninput: () => this._scheduleSearch(),
      onkeydown: e => {
        if (e.isComposing) return;   // 中文输入法候选期间不抢回车/方向键
        if (e.key === 'ArrowDown') { e.preventDefault(); this._moveNav(1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); this._moveNav(-1); }
        else if (e.key === 'Enter') {
          if (this._navIdx >= 0 || this.searchInput.value.trim()) { e.preventDefault(); this._activateNav(); }
        } else if (e.key === 'Escape') { e.preventDefault(); this.close(); }
      },
    });
    const search = el('div', { class: 'sm-search' }, el('span', { class: 'sm-search-ic', html: icon('search', 14) }), this.searchInput);

    this.pinned = el('div', { class: 'sm-pinned' });
    this.results = el('div', { class: 'sm-results', hidden: true });
    this.body = el('div', { class: 'sm-body' }, this.pinned, this.results);
    this._navItems = [];
    this._navIdx = -1;

    /* 用户按钮：头像/昵称随登录用户变化，抽成 renderUser() 供 user-changed 刷新 */
    this.userBtn = el('button', { class: 'sm-user', onclick: () => this._launch('settings', { section: 'users' }) });
    this.renderUser();
    const footer = el('div', { class: 'sm-footer' },
      this.userBtn,
      el('button', {
        class: 'sm-power', title: '电源', html: icon('power', 16),
        onclick: e => {
          const r = e.currentTarget.getBoundingClientRect();
          showMenu(r.left - 60, r.top - 150, [
            { label: '锁定', icon: 'lock', shortcut: 'Meta+L', action: () => ipc.emit('sys/session', { action: 'lock' }) },
            { label: '注销', icon: 'users', action: () => ipc.emit('sys/session', { action: 'logout' }) },
            { sep: true },
            { label: '重启', icon: 'refresh', action: () => ipc.emit('sys/session', { action: 'restart' }) },
            { label: '关机', icon: 'power', action: () => ipc.emit('sys/session', { action: 'shutdown' }) },
          ]);
        },
      }),
    );

    this.root.append(search, this.body, footer);

    ipc.on('shell/toggle-start', () => this.toggle());
    ipc.on('shell/close-popups', () => this.close());
    ipc.on('shell/open-start-search', () => this.open(true));
    ipc.on('sys/user-changed', () => this.renderUser());   // 换用户登录后刷新底部用户信息
    window.addEventListener('pointerdown', e => {
      if (this.root.classList.contains('open') && !this.root.contains(e.target) && !e.target.closest('.tb-start, .tb-search')) this.close();
    }, true);

    this.renderPinned();
  }

  open() {
    ipc.emit('shell/close-popups');
    this.renderPinned();          // 最近使用可能已变化
    this.root.classList.add('open');
    this.searchInput.value = '';
    clearTimeout(this._searchTimer); this._searchTimer = 0;
    this._search();
    /* 无论鼠标点开始按钮还是快捷键唤起，都自动聚焦搜索框：开门即可打字或用方向键选择 */
    setTimeout(() => this.searchInput.focus(), 60);
  }
  close() { clearTimeout(this._searchTimer); this._searchTimer = 0; this.root.classList.remove('open'); }
  toggle() { this.root.classList.contains('open') ? this.close() : this.open(); }

  _launch(id, args) { registry.launch(id, args); this.close(); }
  _scheduleSearch() {
    clearTimeout(this._searchTimer);
    this._searchTimer = setTimeout(() => { this._searchTimer = 0; this._search(); }, 70);
  }

  /* ---------- 键盘导航：方向键移动高亮，Enter 执行，Esc 关闭 ---------- */
  _bindNav() {
    const box = this.searchInput.value.trim() ? this.results : this.pinned;
    this._navItems = [...box.querySelectorAll('.sm-app, .sm-file, .sm-cmd, .sm-recent-item')];
    this._navIdx = -1;
  }
  _moveNav(step) {
    if (!this._navItems.length) return;
    const prev = this._navItems[this._navIdx];
    if (prev) prev.classList.remove('kb');
    if (this._navIdx < 0) this._navIdx = step > 0 ? 0 : this._navItems.length - 1;
    else this._navIdx = (this._navIdx + step + this._navItems.length) % this._navItems.length;
    const cur = this._navItems[this._navIdx];
    cur.classList.add('kb');
    cur.scrollIntoView?.({ block: 'nearest' });
  }
  _activateNav() {
    const item = this._navIdx >= 0 ? this._navItems[this._navIdx] : this._navItems[0];
    item?.click();
  }

  /** 底部用户按钮内容（头像 + 昵称），随当前登录用户变化 */
  renderUser() {
    if (!this.userBtn) return;
    const u = users.currentUser();
    this.userBtn.innerHTML = '';
    this.userBtn.append(
      el('span', { class: 'sm-user-av', html: avatarSvg(u?.name || 'U', u?.avatarHue ?? 205, 30) }),
      el('span', { text: u?.name || '用户' }),
    );
  }

  _search() {
    const q = this.searchInput.value.trim().toLowerCase();
    if (!q) {
      this.pinned.hidden = false;
      this.results.hidden = true;
      this._bindNav();
      return;
    }
    this.pinned.hidden = true;
    this.results.hidden = false;
    this.results.innerHTML = '';

    const apps = registry.list().filter(m => m.title.toLowerCase().includes(q));
    const cmds = matchCommands(q);
    const files = vfs.search(q, '/', 8);                       // 文件名：全盘
    const contents = searchContent(q, { limit: 5 })            // 内容：文本文件行匹配
      .filter(r => !files.some(f => f.node.id === r.node.id)); // 已在文件名结果里的不再重复

    if (!apps.length && !cmds.length && !files.length && !contents.length) {
      this.results.append(el('div', { class: 'sm-empty', text: `没有与 “${this.searchInput.value}” 匹配的结果` }));
      this._bindNav();
      return;
    }
    if (apps.length) {
      this.results.append(el('div', { class: 'sm-group', text: '应用' }));
      const grid = el('div', { class: 'sm-grid' });
      for (const m of apps) {
        grid.append(el('button', { class: 'sm-app', onclick: () => this._launch(m.id) },
          el('span', { class: 'sm-app-ic', html: appIcon(m.id, 34) }),
          el('span', { class: 'sm-app-name', text: m.title }),
        ));
      }
      this.results.append(grid);
    }
    if (cmds.length) {
      this.results.append(el('div', { class: 'sm-group', text: '命令' }));
      const list = el('div', { class: 'sm-cmds' });
      for (const c of cmds) {
        list.append(el('button', {
          class: 'sm-cmd',
          title: c.title,
          onclick: () => c.run({
            launch: (id, args) => this._launch(id, args),
            close: () => this.close(),
          }),
        },
          el('span', { class: 'sm-cmd-ic', html: icon(c.icon, 16) }),
          el('span', { class: 'sm-cmd-title', text: c.title }),
        ));
      }
      this.results.append(list);
    }
    if (files.length) {
      this.results.append(el('div', { class: 'sm-group', text: '文件' }));
      const list = el('div', { class: 'sm-files' });
      for (const { node, path } of files) {
        list.append(el('button', {
          class: 'sm-file',
          onclick: () => { openPath(path, node); this.close(); },
        },
          el('span', { class: 'sm-file-ic', html: nodeIcon(node, 22) }),
          el('div', { class: 'sm-file-txt' },
            el('div', { class: 'sm-file-name', text: node.name }),
            el('div', { class: 'sm-file-path hint', text: path }),
          ),
        ));
      }
      this.results.append(list);
    }
    if (contents.length) {
      this.results.append(el('div', { class: 'sm-group', text: '文件内容' }));
      const list = el('div', { class: 'sm-files' });
      for (const r of contents) {
        list.append(el('button', {
          class: 'sm-file sm-content',
          onclick: () => { openPath(r.path, r.node); this.close(); },
        },
          el('span', { class: 'sm-file-ic', html: nodeIcon(r.node, 22) }),
          el('div', { class: 'sm-file-txt' },
            el('div', { class: 'sm-file-name', text: `${r.node.name}` }),
            el('div', { class: 'sm-file-snippet mono', text: `L${r.lineNo}  ${r.line}` }),
          ),
        ));
      }
      this.results.append(list);
    }
    this._bindNav();
  }

  renderPinned() {
    this.pinned.innerHTML = '';
    const recent = settings.get('recentApps', []).filter(id => registry.get(id)).slice(0, 6);
    if (recent.length) {
      this.pinned.append(el('div', { class: 'sm-group', text: '最近使用' }));
      const row = el('div', { class: 'sm-recent' });
      for (const id of recent) {
        const mod = registry.get(id);
        row.append(el('button', {
          class: 'sm-recent-item', title: mod.title,
          onclick: () => this._launch(id),
        },
          el('span', { class: 'sm-recent-ic', html: appIcon(id, 20) }),
          el('span', { class: 'sm-recent-name', text: mod.title }),
        ));
      }
      this.pinned.append(row);
    }
    this.pinned.append(el('div', { class: 'sm-group', text: '全部应用' }));
    const grid = el('div', { class: 'sm-grid' });
    for (const m of registry.list()) {
      grid.append(el('button', { class: 'sm-app', onclick: () => this._launch(m.id) },
        el('span', { class: 'sm-app-ic', html: appIcon(m.id, 38) }),
        el('span', { class: 'sm-app-name', text: m.title }),
      ));
    }
    this.pinned.append(grid);
  }
}

export const startMenu = new StartMenu();
