/* NovaOS Shell：桌面 —— 初始化 / VFS 图标数据 / 壁纸与图层接线
 * 图标渲染、右键菜单与橡皮框框选见 desk-icons.js；
 * 本文件保留启动入口、桌面数据来源、键盘快捷键与拖入导入。
 */
import { appIcon, nodeIcon } from '../sdk/icons.js';
import { vfs } from '../services/fs.js';
import { ipc } from '../../kernel/bus.js';
import { users } from '../services/users.js';
import { settings } from '../services/settings.js';
import { notify } from '../services/notify.js';
import { wallpaperStyle, wallpaperTone, sampleWallpaperTone } from './wallpapers.js';
import {
  openPath, importFiles, deleteToTrash, renameWithPrompt, setClip, pasteInto,
} from '../services/fileops.js';
import {
  renderIcons, clearSelection, iconDrag, iconMenu, blankMenu, sortBy, bindSelection,
} from './desk-icons.js';

class Desktop {
  async init() {
    this.root = document.getElementById('desktop');
    this.iconsEl = document.getElementById('desk-icons');
    this.rubber = document.getElementById('desk-rubber');
    this.wall = document.getElementById('wallpaper');
    this.selected = new Set();
    this.items = [];

    this._deskPath = await this.deskPath();
    this.applyWallpaper();
    ipc.on('sys/settings', ({ key }) => {
      if (key === 'wallpaper' || key === 'customWallpaper') this.applyWallpaper();
    });
    /* 注销后换用户登录：桌面必须切到新用户的主目录，
       否则新建/导入/粘贴全部写进旧用户的桌面 */
    ipc.on('sys/user-changed', async () => {
      this.selected.clear();
      this._deskPath = await this.deskPath();
      this.render();
    });
    ipc.on('sys/vfs-change', () => this.render());
    this.render();
    this._bind();
  }

  async deskPath() {
    const p = `${users.homeOf()}/桌面`;
    await vfs.ensureDir(p).catch(() => {});
    return p;
  }

  applyWallpaper() {
    const data = settings.all();
    this.wall.style.background = wallpaperStyle(data);
    /* 图标配色跟随壁纸底色而不是主题：深色壁纸配浅字、浅色壁纸配深字。
       自定义图片异步采样平均亮度，采样完成前按 dark 渲染，避免出现"看不见的图标"。 */
    this.root.dataset.tone = wallpaperTone(data);
    if (data.wallpaper === 'custom' && data.customWallpaper) {
      const src = data.customWallpaper;
      sampleWallpaperTone(src, tone => {
        if (settings.get('wallpaper') === 'custom' && settings.get('customWallpaper') === src) {
          this.root.dataset.tone = tone;
        }
      });
    }
  }

  async render() {
    const items = [
      { key: '@thispc', name: '此电脑', iconHtml: appIcon('thispc'), open: () => this._launch('explorer', { path: '/' }) },
      { key: '@trash', name: '回收站', iconHtml: appIcon('trash'), open: () => this._launch('explorer', { trash: true }) },
    ];
    try {
      const nodes = await vfs.list(this._deskPath);
      for (const n of nodes) {
        const path = `${this._deskPath}/${n.name}`;
        items.push({
          key: path, node: n, name: n.name, path,
          iconHtml: nodeIcon(n),
          open: () => openPath(path, n),
        });
      }
    } catch { /* 桌面目录缺失 */ }
    /* 排序：此电脑/回收站固定最前，文件项按 deskSort 排序 */
    const sort = settings.get('deskSort', 'name');
    const fixed = items.splice(0, 2);
    items.sort((a, b) => sort === 'type'
      ? String(a.node?.mime || '').localeCompare(String(b.node?.mime || ''))
      : sort === 'modified'
        ? (b.node?.modified || 0) - (a.node?.modified || 0)
        : a.name.localeCompare(b.name, 'zh'));
    this.items = [...fixed, ...items];
    renderIcons(this);
  }

  /* 以下为图标层的对外方法：实现见 desk-icons.js，签名保持与拆分前一致 */
  _clearSel() { clearSelection(this); }
  _iconDrag(e, btn, it) { iconDrag(this, e, btn, it); }
  _iconMenu(e, it) { iconMenu(this, e, it); }
  _blankMenu(e) { blankMenu(this, e); }
  _sortBy(kind) { sortBy(this, kind); }

  _launch(id, args) {
    import('../services/apps.js').then(m => m.registry.launch(id, args)).catch(console.error);
  }

  _bind() {
    /* 桌面根级兜底右键：壁纸区/desk-layer 空隙等 iconsEl 覆盖不到的位置也弹空白菜单 */
    this.root.addEventListener('contextmenu', e => {
      if (e.defaultPrevented) return;
      if (e.target.closest('.desk-icon, #taskbar, #start-menu, #action-center, #modal-layer, #ctx-layer, .win, #alttab, #snap-preview, #dim-overlay')) return;
      e.preventDefault();
      this._clearSel();
      this._blankMenu(e);
    });

    bindSelection(this);

    /* 键盘操作 */
    window.addEventListener('keydown', (e) => {
      if (this.selected.size === 0) return;
      if (e.target.closest('input, textarea, [contenteditable]')) return;
      /* 焦点在窗口/任务栏/菜单等交互层内时不响应桌面快捷键，
         避免与资源管理器等应用自己的 Delete/F2 处理双重触发 */
      if (e.target.closest('.win, #taskbar, #start-menu, #action-center, .modal-mask, .ctx-menu, .altswitch')) return;
      const paths = [...this.selected].filter(k => !k.startsWith('@'));
      if (e.key === 'Delete') { e.preventDefault(); deleteToTrash(paths).then(() => this._clearSel()); }
      else if (e.key === 'F2' && paths.length === 1) { e.preventDefault(); renameWithPrompt(paths[0]).then(() => this._clearSel()); }
      else if (e.ctrlKey && (e.key === 'c' || e.key === 'C')) setClip('copy', paths);
      else if (e.ctrlKey && (e.key === 'x' || e.key === 'X')) setClip('cut', paths);
      else if (e.ctrlKey && (e.key === 'v' || e.key === 'V')) pasteInto(this._deskPath);
      else if (e.key === 'Enter') this.items.find(i => this.selected.has(i.key))?.open?.();
    });

    /* 从本机拖入文件 */
    this.root.addEventListener('dragover', e => e.preventDefault());
    this.root.addEventListener('drop', async (e) => {
      e.preventDefault();
      const files = e.dataTransfer?.files;
      if (!files?.length) return;
      const n = await importFiles(files, this._deskPath);
      if (n) notify.push({ title: '导入完成', body: `已将 ${n} 个文件保存到桌面`, icon: 'download', source: '桌面' });
    });
  }
}

export const desktop = new Desktop();
