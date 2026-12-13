/* NovaOS Shell：桌面图标层 —— 网格摆放 / 图标渲染 / 右键菜单 / 橡皮框多选
 * 从 desktop.js 拆出：这里只处理图标网格与指针交互。
 * 桌面模块保留初始化、VFS 数据加载、壁纸与根图层接线，
 * 通过传入的 desk 实例读取选中集与打开动作，不复制任何状态。
 */
import { el } from '../sdk/dom.js';
import { vfs } from '../services/fs.js';
import { settings } from '../services/settings.js';
import { showMenu } from '../sdk/menu.js';
import { modal } from '../sdk/modal.js';
import { createNew, pasteInto, buildFileMenu, fileClip } from '../services/fileops.js';

const CELL_W = 96, CELL_H = 108;

/** 图标网格：先按用户自定义摆放占位，再顺序补空位，最后去重 */
function place(items, rows) {
  const custom = settings.get('deskIcons', {});
  const placed = [];
  for (const it of items) {
    const c = custom[it.key];
    if (c && Number.isInteger(c.c) && Number.isInteger(c.r)) it._cell = { c: c.c, r: c.r };
  }
  for (const it of items) {
    if (it._cell) { placed.push(it); continue; }
    let c = 0, r = 0, guard = 0;
    while (guard++ < 800 && placed.some(p => p._cell.c === c && p._cell.r === r)) {
      if (++r >= rows) { r = 0; c++; }
    }
    it._cell = { c, r };
    placed.push(it);
  }
  const seen = new Set();
  for (const it of placed) {
    let { c, r } = it._cell;
    while (seen.has(`${c},${r}`)) { if (++r >= rows) { r = 0; c++; } }
    seen.add(`${c},${r}`);
    it._cell = { c, r };
  }
}

/** 渲染图标按钮（含单击 / 双击 / 右键 / 拖动摆放的事件接线） */
export function renderIcons(desk) {
  const iconsEl = desk.iconsEl;
  const deskH = iconsEl.clientHeight || window.innerHeight - 48;
  const rows = Math.max(1, Math.floor((deskH - 16) / CELL_H));
  place(desk.items, rows);

  iconsEl.innerHTML = '';
  for (const it of desk.items) {
    const btn = el('button', {
      class: 'desk-icon' + (desk.selected.has(it.key) ? ' sel' : '') + (it.node?.mime === 'app/shortcut' ? ' shortcut' : ''),
      style: { left: `${8 + it._cell.c * CELL_W}px`, top: `${8 + it._cell.r * CELL_H}px` },
      'data-key': it.key,
    },
      el('span', { class: 'desk-thumb', html: it.iconHtml }),
      el('span', { class: 'desk-label', text: it.name }),
    );
    btn.addEventListener('click', e => onIconClick(desk, btn, it, e));
    btn.addEventListener('dblclick', () => {
      if (settings.get('deskOpenMode', 'single') === 'dbl') it.open?.();
    });
    btn.addEventListener('contextmenu', e => {
      e.preventDefault(); e.stopPropagation();
      if (!desk.selected.has(it.key)) { desk._clearSel(); desk.selected.add(it.key); btn.classList.add('sel'); }
      desk._iconMenu(e, it);
    });
    btn.addEventListener('pointerdown', e => iconDrag(desk, e, btn, it));
    iconsEl.append(btn);
  }
}

function onIconClick(desk, btn, it, e) {
  if (desk._suppressClick) return;   // 拖动摆放后的 click 尾巴：不打开应用
  if (e.ctrlKey) { /* Ctrl 多选切换 */
    if (desk.selected.has(it.key)) { desk.selected.delete(it.key); btn.classList.remove('sel'); }
    else { desk.selected.add(it.key); btn.classList.add('sel'); }
    return;
  }
  desk._clearSel();
  desk.selected.add(it.key);
  btn.classList.add('sel');
  if (settings.get('deskOpenMode', 'single') === 'single') {
    /* 单击模式下双击会触发两次 click：350ms 内同一图标的第二次点击忽略，避免开出两个窗口 */
    const now = Date.now();
    if (desk._lastOpen?.key === it.key && now - desk._lastOpen.t < 350) return;
    desk._lastOpen = { key: it.key, t: now };
    it.open?.();
  }
}

export function clearSelection(desk) {
  desk.selected.clear();
  desk.iconsEl.querySelectorAll('.sel').forEach(x => x.classList.remove('sel'));
}

/** 拖动摆放：松手后写回 deskIcons 自定义格子，并抑制随后的 click */
export function iconDrag(desk, e, btn, it) {
  if (e.button !== 0) return;
  const sx = e.clientX, sy = e.clientY;
  let moved = false;
  const move = (ev) => {
    if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
    moved = true;
    btn.classList.add('dragging');
    btn.style.left = `${ev.clientX - CELL_W / 2}px`;
    btn.style.top = `${Math.max(2, ev.clientY - 34)}px`;
  };
  const up = (ev) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    if (!moved) return;
    /* 拖动结束后浏览器仍会在原按钮上派发一次 click：
       置抑制标志，避免"摆图标"被当成"单击打开"误启动应用 */
    desk._suppressClick = true;
    btn.classList.remove('dragging');
    const deskH = desk.iconsEl.clientHeight || window.innerHeight - 56;
    const rows = Math.max(1, Math.floor((deskH - 16) / CELL_H));
    const c = Math.max(0, Math.round((ev.clientX - 8 - CELL_W / 2) / CELL_W));
    const r = Math.max(0, Math.min(rows - 1, Math.round((ev.clientY - 8 - CELL_H / 2) / CELL_H)));
    const custom = { ...settings.get('deskIcons', {}) };
    custom[it.key] = { c, r };
    settings.set('deskIcons', custom);
    desk.render();
    setTimeout(() => { desk._suppressClick = false; }, 0);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up, { once: true });
  e.stopPropagation();
}

/** 图标右键菜单：虚拟图标单列处理，真实文件统一走 buildFileMenu */
export function iconMenu(desk, e, it) {
  const isSpecial = it.key.startsWith('@');
  /* 右键图标即选中该图标（多选时保留全部选中项） */
  if (!desk.selected.has(it.key)) { desk._clearSel(); desk.selected.add(it.key); }
  const realPaths = [...desk.selected].filter(k => !k.startsWith('@'));
  const multi = realPaths.length > 1;

  /* 虚拟图标：此电脑 / 回收站
     注意：这里不能对 TRASH_ID 用 isTrash 文件菜单——那是给"回收站内的条目"用的，
     对回收站容器本身「还原」必失败、「彻底删除」会连回收站目录一起删掉 */
  if (it.key === '@trash') {
    showMenu(e.clientX, e.clientY, [
      { label: '打开', icon: 'trash', action: () => it.open?.() },
      { sep: true },
      { label: '清空回收站', icon: 'trash', danger: true, action: async () => {
        if (await modal.confirm({ title: '清空回收站', message: '将永久删除回收站中的所有项目。', okText: '清空', danger: true })) await vfs.emptyTrash();
      } },
    ]);
    return;
  }
  if (isSpecial) {
    showMenu(e.clientX, e.clientY, [{ label: '打开', icon: 'monitor', action: () => it.open?.() }]);
    return;
  }
  showMenu(e.clientX, e.clientY, buildFileMenu({
    targets: multi ? realPaths : realPaths.length ? realPaths : [it.path],
    node: multi ? null : it.node,
    onDirOpen: k => desk._launch('explorer', { path: k }),
  }));
}

/** 桌面空白区域右键菜单（desk-icons 与根级兜底共用） */
export function blankMenu(desk, e) {
  const sort = settings.get('deskSort', 'name');
  showMenu(e.clientX, e.clientY, [
    { label: '刷新', icon: 'refresh', action: () => desk.render() },
    { sep: true },
    { label: '新建', icon: 'folder-plus', submenu: [
      { label: '文件夹', icon: 'folder-plus', action: () => createNew(desk._deskPath, 'dir') },
      { label: '文本文档', icon: 'file-text', action: () => createNew(desk._deskPath, 'txt') },
      { label: 'Markdown 文档', icon: 'markdown', action: () => createNew(desk._deskPath, 'md') },
    ] },
    { label: '粘贴', icon: 'clipboard', shortcut: 'Ctrl+V', disabled: !fileClip.paths?.length, action: () => pasteInto(desk._deskPath) },
    { sep: true },
    {
      label: '排序方式', icon: 'sort', submenu: [
        { label: '名称', radio: true, checked: sort === 'name', action: () => desk._sortBy('name') },
        { label: '类型', icon: 'folder', radio: true, checked: sort === 'type', action: () => desk._sortBy('type') },
        { label: '修改日期', icon: 'clock', radio: true, checked: sort === 'modified', action: () => desk._sortBy('modified') },
      ],
    },
    { label: '在终端中打开', icon: 'terminal-sm', action: () => desk._launch('terminal', { cwd: desk._deskPath }) },
    { sep: true },
    { label: '个性化（壁纸）', icon: 'image', action: () => desk._launch('settings', { section: 'personal' }) },
    { label: '显示设置', icon: 'monitor', action: () => desk._launch('settings', { section: 'system' }) },
    { label: '任务管理器', icon: 'cpu', action: () => desk._launch('taskmgr') },
  ]);
}

/** 排序方式：清空自定义摆放并按所选方式重排 */
export function sortBy(desk, kind) {
  settings.set('deskSort', kind);
  settings.set('deskIcons', {});
  desk.render();
}

/** 图标层接线：空白右键 / 清除选中 / 橡皮框框选 */
export function bindSelection(desk) {
  const layer = desk.iconsEl;

  layer.addEventListener('contextmenu', e => {
    if (e.target !== layer) return;
    e.preventDefault();
    desk._blankMenu(e);
  });

  layer.addEventListener('pointerdown', e => { if (e.target === layer) desk._clearSel(); });
  layer.addEventListener('pointerdown', e => rubberSelect(desk, e));
}

function rubberSelect(desk, e) {
  const layer = desk.iconsEl;
  if (e.target !== layer || e.button !== 0) return;
  const sx = e.clientX, sy = e.clientY;
  const move = (ev) => {
    const x = Math.min(sx, ev.clientX), y = Math.min(sy, ev.clientY);
    const w = Math.abs(ev.clientX - sx), h = Math.abs(ev.clientY - sy);
    Object.assign(desk.rubber.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px', display: 'block' });
    desk._clearSel();
    for (const btn of desk.iconsEl.querySelectorAll('.desk-icon')) {
      const r = btn.getBoundingClientRect();
      if (r.right > x && r.left < x + w && r.bottom > y && r.top < y + h) {
        desk.selected.add(btn.dataset.key);
        btn.classList.add('sel');
      }
    }
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    desk.rubber.style.display = 'none';
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}
