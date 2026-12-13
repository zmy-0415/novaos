/* 代码工作台 —— 项目目录树
 *
 * 懒加载（展开时才 list）、git 状态装饰（节点上的 M/U 小点）、右键菜单（新建/重命名/删除）。
 * 树本身不持有项目根：根由 app 通过 getRoot() 注入，避免与 session 的会话还原各存一份。
 */
import { basename, dirname, el, fileIconFor } from '../../../system/sdk/dom.js';
import { vfs } from '../../../system/sdk/fs.js';
import { icon } from '../../../system/sdk/icons.js';
import { showMenu } from '../../../system/sdk/menu.js';
import { modal } from '../../../system/sdk/modal.js';

/** 列目录：隐藏项过滤 + 目录优先按名排序（AI 上下文也复用它） */
export async function listDir(p) {
  try {
    const nodes = await vfs.list(p, { hidden: false });
    return nodes.filter(n => n.type === 'dir' || !n.hidden)
      .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
  } catch { return []; }
}

/**
 * @param {object} deps
 * @param {() => string} deps.getRoot 当前项目根（VFS 路径）
 * @param {(path: string, opts?: {line?: number}) => void} deps.openFile
 * @param {() => void} [deps.onAfterRender] 树重建后的联动（脚本芯片 + git 刷新）
 */
export function createTree({ getRoot, openFile, onAfterRender }) {
  const treeEl = el('div', { class: 'wb-tree' });
  let git = null;

  function render() {
    treeEl.innerHTML = '';
    treeEl.append(dirNode(getRoot(), 0));
    onAfterRender?.();
    decorate(git);
  }

  function dirNode(path, depth) {
    const box = el('div');
    const row = el('div', { class: 'wb-node', style: { paddingLeft: 6 + depth * 14 + 'px' } });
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
      el('span', { class: 'wb-nic', html: fileIconFor(node) || icon('file', 14) }),
      el('span', { class: 'wb-nname', text: node.name }),
      el('span', { class: 'wb-gitdot' }));
    row.addEventListener('click', () => openFile(path));
    row.addEventListener('contextmenu', (e) => nodeMenu(e, path, { type: 'file', name: node.name }));
    return row;
  }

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

  return { el: treeEl, render, decorate };
}
