/* 代码工作台 —— 项目资源管理器
 * 懒加载目录树 + 项目文件筛选（由工作台文件索引提供数据）+ 新建/刷新快捷操作。
 * 树本身不持有项目根：根由 app 通过 getRoot() 注入。
 */
import { basename, dirname, el, escapeHtml, fileIconFor } from '../../../system/sdk/dom.js';
import { vfs } from '../../../system/sdk/fs.js';
import { icon } from '../../../system/sdk/icons.js';
import { showMenu } from '../../../system/sdk/menu.js';
import { modal } from '../../../system/sdk/modal.js';
import { fuzzyFilter } from './model.js';
import { isIgnoredDir } from './project.js';

/** 列目录：隐藏项过滤 + 目录优先按名排序（AI 上下文也复用它） */
export async function listDir(p) {
  try {
    const nodes = await vfs.list(p, { hidden: false });
    return nodes.filter(n => (n.type === 'dir' ? !isIgnoredDir(n.name) : !n.hidden))
      .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
  } catch { return []; }
}

/**
 * @param {object} deps
 * @param {() => string} deps.getRoot 当前项目根（VFS 路径）
 * @param {(path: string, opts?: {line?: number}) => void} deps.openFile
 * @param {() => void} [deps.onAfterRender] 树重建后的联动（脚本芯片 + git 刷新）
 * @param {() => Promise<{files:Array,truncated?:boolean,error?:string}>} [deps.getFiles]
 */
export function createTree({ getRoot, openFile, onAfterRender, getFiles }) {
  const sideEl = el('aside', { class: 'wb-side' });
  const rootLabel = el('div', { class: 'wb-side-root' });
  const filterIn = el('input', { class: 'wb-filter-in', placeholder: '筛选项目文件…', spellcheck: 'false', autocomplete: 'off' });
  const clearFilterBtn = el('button', { class: 'wb-iconbtn wb-filter-x', title: '清除筛选', html: icon('x', 12) });
  const filterBar = el('div', { class: 'wb-filter' },
    el('span', { class: 'wb-filter-ic', html: icon('search', 13) }), filterIn, clearFilterBtn);
  const filterMeta = el('div', { class: 'wb-filter-meta' });
  const filterList = el('div', { class: 'wb-filter-list' });
  const treeEl = el('div', { class: 'wb-tree' });
  filterList.hidden = true; filterMeta.hidden = true; clearFilterBtn.hidden = true;
  const treeWrap = el('div', { class: 'wb-tree-wrap' }, treeEl, filterMeta, filterList);

  const iconBtn = (title, ic, fn) => {
    const b = el('button', { class: 'wb-iconbtn', title, html: icon(ic, 14) });
    b.addEventListener('click', fn);
    return b;
  };
  const actions = el('div', { class: 'wb-side-actions' },
    iconBtn('在项目根目录新建文件', 'file', () => createAtRoot('file')),
    iconBtn('在项目根目录新建目录', 'folder-plus', () => createAtRoot('dir')),
    iconBtn('刷新目录树', 'refresh', () => { filterToken++; render(); if (filterIn.value.trim()) void applyFilter(); }));
  const head = el('div', { class: 'wb-side-head' },
    el('span', { class: 'wb-side-title', text: '资源管理器' }), actions);
  const filterBox = el('div', { class: 'wb-filter-box' }, rootLabel, filterBar);
  sideEl.append(head, filterBox, treeWrap);

  let git = null;
  let lastRoot = null;
  let filterToken = 0;

  async function createAtRoot(kind) {
    const root = getRoot();
    const name = await modal.prompt({
      title: kind === 'file' ? '新建文件' : '新建目录',
      label: '位于 ' + root,
      placeholder: kind === 'file' ? '文件名（含扩展名）' : '目录名',
    });
    if (!name || !String(name).trim()) return;
    if (/[\\/]/.test(name) || name === '.' || name === '..') return modal.alert({ title: '名称无效', message: '这里只填写单个名称；要建子目录请先在树中展开它。' });
    const p = (root === '/' ? '' : root.replace(/\/+$/, '')) + '/' + name;
    try {
      if (kind === 'file') { await vfs.write(p, ''); render(); openFile(p); }
      else { await vfs.mkdir(p); render(); }
    } catch (err) { modal.alert({ title: '失败', message: String(err?.message || err) }); }
  }

  function render() {
    const root = getRoot();
    rootLabel.textContent = basename(root) || root;
    rootLabel.title = root;
    treeEl.innerHTML = '';
    treeEl.append(dirNode(root, 0));
    if (lastRoot !== null && lastRoot !== root) { filterIn.value = ''; void applyFilter(); }
    lastRoot = root;
    onAfterRender?.();
    decorate(git);
  }

  function dirNode(path, depth) {
    const box = el('div');
    const row = el('div', { class: 'wb-node wb-dirnode', style: { paddingLeft: 4 + depth * 14 + 'px' } });
    const kids = el('div', { class: 'wb-kids', hidden: true });
    let loaded = false;
    row.append(el('span', { class: 'wb-arrow', html: icon('chev-r', 12) }),
      el('span', { class: 'wb-nic', html: icon('folder', 14) }),
      el('span', { class: 'wb-nname', text: depth === 0 ? basename(path) || path : basename(path) }));
    row.addEventListener('click', async () => {
      if (kids.hidden) {
        if (!loaded) {
          loaded = true;
          const nodes = await listDir(path);
          for (const n of nodes) kids.append(n.type === 'dir' ? dirNode(path + '/' + n.name, depth + 1) : fileNode(path + '/' + n.name, n, depth + 1));
          if (!nodes.length) kids.append(el('div', { class: 'wb-empty', style: { paddingLeft: 6 + (depth + 1) * 14 + 'px' }, text: '（空）' }));
        }
        kids.hidden = false;
        row.classList.add('open');
      } else { kids.hidden = true; row.classList.remove('open'); }
    });
    box.append(row, kids);
    row.addEventListener('contextmenu', (e) => nodeMenu(e, path, { type: 'dir', name: basename(path) }));
    if (depth === 0) { row.click(); }
    return box;
  }

  function fileNode(path, node, depth) {
    const rootPath = getRoot();
    const rel = path.startsWith(rootPath) ? path.slice(rootPath.length).replace(/^\/+/, '').replace(/\\/g, '/') : basename(path);
    const row = el('div', {
      class: 'wb-node', style: { paddingLeft: 20 + depth * 14 + 'px' }, title: path,
      dataset: { rel, full: path },
    },
      el('span', { class: 'wb-nic', html: icon(fileIconFor(node), 14) }),
      el('span', { class: 'wb-nname', text: node.name }),
      el('span', { class: 'wb-gitdot' }));
    row.addEventListener('click', () => openFile(path));
    row.addEventListener('contextmenu', (e) => nodeMenu(e, path, { type: 'file', name: node.name }));
    return row;
  }

  /* ---------------- 项目文件筛选（Ctrl+P 共用同一个索引） ---------------- */
  async function applyFilter() {
    const q = filterIn.value.trim();
    const my = ++filterToken;
    if (!q) {
      treeEl.hidden = false; filterList.hidden = true; filterMeta.hidden = true; clearFilterBtn.hidden = true;
      return;
    }
    treeEl.hidden = true; filterList.hidden = false; filterMeta.hidden = false; clearFilterBtn.hidden = false;
    filterList.innerHTML = '';
    filterList.append(el('div', { class: 'wb-filter-empty', text: '正在索引项目文件…' }));
    filterMeta.textContent = '';
    if (!getFiles) { filterList.innerHTML = ''; filterList.append(el('div', { class: 'wb-filter-empty', text: '当前工作台没有文件索引。' })); return; }
    let state;
    try { state = await getFiles(); } catch (e) { state = { files: [], error: e?.message || String(e) }; }
    if (my !== filterToken) return;
    filterList.innerHTML = '';
    if (state?.error) { filterMeta.textContent = '索引失败'; filterList.append(el('div', { class: 'wb-filter-empty', text: state.error })); return; }
    const all = state?.files || [];
    const rows = fuzzyFilter(q, all, f => f.rel).slice(0, 120);
    filterMeta.textContent = `${all.length} 个文件${state?.truncated ? '（已截断）' : ''} · ${rows.length} 个匹配${rows.length >= 120 ? '（只显示前 120 个）' : ''}`;
    if (!rows.length) { filterList.append(el('div', { class: 'wb-filter-empty', text: '没有匹配的项目文件。' })); return; }
    for (const f of rows) {
      const relDir = dirname(f.rel);
      const dirText = relDir === '/' || relDir === '.' ? '' : relDir;
      const row = el('div', { class: 'wb-filter-row', title: f.rel },
        el('span', { class: 'wb-nic', html: icon(fileIconFor({ name: f.name, type: 'file' }), 14) }),
        el('span', { class: 'wb-filter-name', text: f.name }),
        el('span', { class: 'wb-filter-dir', text: dirText }));
      row.addEventListener('click', () => { clearFilter(); openFile(f.path); });
      filterList.append(row);
    }
  }
  function clearFilter() {
    filterToken++; filterIn.value = ''; void applyFilter();
  }
  filterIn.addEventListener('input', () => { void applyFilter(); });
  filterIn.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); clearFilter(); filterIn.blur(); } });
  clearFilterBtn.addEventListener('click', () => { clearFilter(); filterIn.focus(); });

  /* ---------------- 树节点右键菜单 ---------------- */
  function nodeMenu(e, path, node) {
    e.preventDefault(); e.stopPropagation();
    const isDir = node.type === 'dir';
    const items = [
      { label: '打开', icon: 'external', disabled: isDir, action: () => openFile(path) },
      { label: '新建文件…', icon: 'file', action: async () => {
        const name = await modal.prompt({ title: '新建文件', label: '位于 ' + path, placeholder: '文件名（含扩展名）' });
        if (name) { try { await vfs.write(path + '/' + name, ''); render(); } catch (err) { modal.alert({ title: '失败', message: String(err?.message || err) }); } }
      } },
      { label: '新建目录…', icon: 'folder-plus', action: async () => {
        const name = await modal.prompt({ title: '新建目录', label: '位于 ' + path });
        if (name) { try { await vfs.mkdir(path + '/' + name); render(); } catch (err) { modal.alert({ title: '失败', message: String(err?.message || err) }); } }
      } },
      { sep: true },
      { label: '重命名…', icon: 'pencil', action: async () => {
        const name = await modal.prompt({ title: '重命名', label: path, value: basename(path) });
        if (name && name !== basename(path)) {
          try { await vfs.rename(path, dirname(path) + '/' + name); render(); }
          catch (err) { modal.alert({ title: '失败', message: String(err?.message || err) }); }
        }
      } },
      { label: '删除', icon: 'trash', danger: true, action: async () => {
        if (!await modal.confirm({ title: '删除', message: path + '\n（挂载目录为真删除，不进回收站）', danger: true })) return;
        try { await vfs.rm(path); render(); } catch (err) { modal.alert({ title: '失败', message: String(err?.message || err) }); }
      } },
      { label: '复制路径', icon: 'copy', action: () => {
        try { navigator.clipboard?.writeText(path); } catch { /* 忽略 */ }
      } },
    ];
    showMenu(e.clientX, e.clientY, items);
  }

  /* 树节点上挂 data-rel，git 到位后按路径补装饰（避免重建树） */
  function decorate(statuses) {
    git = statuses;
    const marks = treeEl.querySelectorAll('[data-rel]');
    for (const node of marks) {
      const rel = node.dataset.rel;
      const label = git?.files.get(rel);
      const badge = node.querySelector('.wb-gitdot');
      if (!badge) continue;
      badge.textContent = label ? label[0] : '';
      node.classList.toggle('wb-gm', !!label);
      node.title = label ? `${node.dataset.full} · git: ${label}` : (node.dataset.full || '');
    }
  }

  return { el: sideEl, render, decorate, revealFilter: () => filterIn.focus() };
}
