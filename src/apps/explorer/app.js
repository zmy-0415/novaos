import ai from './ai.js';
/* NovaOS 应用：文件资源管理器 */
import { el } from '../../system/sdk/dom.js';
import { fmtBytes, fmtTime } from '../../system/sdk/env.js';
import { openPath, importFiles, createNew, pasteInto, setClip, fileClip, renameWithPrompt, deleteToTrash, hardDelete, buildFileMenu, showProps } from '../../system/sdk/fileops.js';
import { vfs } from '../../system/sdk/fs.js';
import { hostfs } from '../../system/sdk/hostfs.js';
import { icon, nodeIcon, appIcon } from '../../system/sdk/icons.js';
import { showMenu } from '../../system/sdk/menu.js';
import { modal } from '../../system/sdk/modal.js';
import { mounts, MOUNT_ROOT } from '../../system/sdk/mounts.js';
import { notify } from '../../system/sdk/notify.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';
import { isImageNode, isDataUrl, TRASH_ID } from '../../system/sdk/vfs-model.js';
import { workspace } from '../../system/sdk/workspace.js';















useStyle(import.meta.url);

function launch(id, args) {
  import('../../system/sdk/index.js').then(m => m.registry.launch(id, args)).catch(console.error);
}

/* 超过这个大小的图片不生成缩略图（整张 base64 进内存太贵） */
const THUMB_MAX_BYTES = 6 * 1024 * 1024;

export default {
  ai,
  id: 'explorer',
  title: '文件资源管理器',
  width: 900, height: 560,

  setup(ctx) {
    const { win, args, ipc } = ctx;
    let cwd = args?.trash ? '@trash' : (args?.path || users.homeOf());
    let history = [cwd];
    let hIdx = 0;
    let view = 'grid';
    let query = '';
    let rows = [];              // {node, key, path}
    let listError = '';         // 宿主目录读取失败时的原因（显示在空状态里）
    const sel = new Set();

    /* ---------------- DOM 骨架 ---------------- */
    const crumbsEl = el('div', { class: 'ex-crumbs' });
    let searchRaf = 0;
    const searchInput = el('input', {
      class: 'input ex-search', placeholder: '搜索当前文件夹',
      oninput: e => {
        query = e.target.value.trim().toLowerCase();
        if (searchRaf) return;
        const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb) => setTimeout(cb, 16);
        searchRaf = raf(() => { searchRaf = 0; renderFiles(); });
      },
    });
    const filesEl = el('div', {
      class: 'ex-files', tabindex: '0',
      oncontextmenu: e => { if (!e.target.closest('.ex-item')) { e.preventDefault(); blankMenu(e); } },
    });
    const statusEl = el('div', { class: 'ex-status' });
    const sidebar = el('div', { class: 'ex-side' });

    const btnBack = el('button', { class: 'ex-tbtn', title: '后退', html: icon('chev-l', 15), onclick: goBack });
    const btnFwd = el('button', { class: 'ex-tbtn', title: '前进', html: icon('chev-r', 15), onclick: goFwd });
    const btnUp = el('button', { class: 'ex-tbtn', title: '上一级 (Backspace)', html: icon('chev-u', 15), onclick: goUp });
    const btnRefresh = el('button', { class: 'ex-tbtn', title: '刷新', html: icon('refresh', 14), onclick: () => render() });
    const btnView = el('button', { class: 'ex-tbtn', title: '切换视图', html: icon('list', 15), onclick: toggleView });
    const btnNew = el('button', { class: 'btn ex-new', onclick: e => {
      const r = e.currentTarget.getBoundingClientRect();
      showMenu(r.left, r.bottom + 6, [
        { label: '文件夹', icon: 'folder-plus', action: () => createNew(cwd, 'dir') },
        { label: '文本文档', icon: 'file-text', action: () => createNew(cwd, 'txt') },
        { label: 'Markdown 文档', icon: 'markdown', action: () => createNew(cwd, 'md') },
      ]);
    } }, el('span', { html: icon('plus', 13) }), '新建');

    const toolbar = el('div', { class: 'ex-toolbar' },
      btnBack, btnFwd, btnUp, btnRefresh, crumbsEl, searchInput, btnView, btnNew);
    const main = el('div', { class: 'ex-main' }, sidebar, filesEl);
    win.body.append(toolbar, main, statusEl);

    /* ---------------- 侧栏 ---------------- */
    let wsList = [];
    let recentList = [];

    async function refreshWorkspace() {
      try {
        [wsList, recentList] = await Promise.all([workspace.list(), workspace.recent()]);
      } catch { wsList = []; recentList = []; }
    }

    async function addWorkspaceHere() {
      if (cwd === '@trash' || cwd === '/') return;
      try {
        const ws = await workspace.add(cwd);
        await refreshWorkspace(); renderSidebar();
        notify.push({ title: '已加入工作区', body: `${ws.name} · ${ws.root}`, icon: 'star', source: '资源管理器' });
      } catch (e) { modal.alert({ title: '加入工作区失败', message: String(e?.message || e) }); }
    }

    async function removeWorkspace(id) {
      await workspace.remove(id).catch(() => { });
      await refreshWorkspace(); renderSidebar();
    }

    function renderSidebar() {
      sidebar.innerHTML = '';
      const home = users.homeOf();
      const entries = [
        { label: '此电脑', path: '/', ic: appIcon('thispc', 16) },
        { label: '桌面', path: `${home}/桌面` },
        { label: '文档', path: `${home}/文档` },
        { label: '图片', path: `${home}/图片` },
        { label: '音乐', path: `${home}/音乐` },
        { label: '下载', path: `${home}/下载` },
        { sep: true },
        { label: '回收站', path: '@trash', ic: appIcon('trash', 16) },
      ];
      if (wsList.length) {
        entries.push({ sep: true });
        for (const w of wsList) entries.push({ label: w.name, path: w.root, ic: icon('star', 16), title: `工作区：${w.root}`, wsId: w.id });
      }
      entries.push(
        { sep: true },
        { label: '本机目录', path: MOUNT_ROOT, ic: icon('disk', 16) },
        ...mounts.list().map(m => ({ label: m.vfsPath.split('/').pop(), path: m.vfsPath, ic: icon('disk', 16), title: m.hostPath || '（目录选择器授权）' })),
      );
      const recents = recentList.filter(r => vfs.exists(r.path) || vfs.isHostPath(r.path)).slice(0, 5);
      if (recents.length) {
        entries.push({ sep: true });
        for (const r of recents) entries.push({ label: r.path.split('/').pop(), path: r.path, ic: icon('clock', 16), title: `最近打开：${r.path}`, recent: true });
      }
      for (const s of entries) {
        if (s.sep) { sidebar.append(el('div', { class: 'ex-side-sep' })); continue; }
        const btn = el('button', {
          class: 'ex-side-item' + (cwd === s.path ? ' on' : ''),
          title: s.title || s.path,
          onclick: () => (s.recent ? openPath(s.path) : navigate(s.path)),
        }, el('span', { class: 'ex-side-ic', html: s.ic || icon('folder', 16) }), el('span', { class: 'ex-side-label', text: s.label }));
        if (s.wsId) {
          btn.append(el('span', {
            class: 'ex-side-x', title: '从工作区移除', html: icon('x', 12),
            onclick: e => { e.stopPropagation(); removeWorkspace(s.wsId); },
          }));
        }
        sidebar.append(btn);
      }
      sidebar.append(el('button', {
        class: 'ex-side-item ex-side-add',
        title: hostfs.available ? '把本机目录挂到 /mnt（可读写真实文件、可用终端 run 执行命令）' : '用目录选择器授权一个本机目录',
        onclick: mountHost,
      }, el('span', { class: 'ex-side-ic', html: icon('plus', 14) }), el('span', { text: '挂载本机目录…' })));
    }

    async function mountHost() {
      try {
        if (hostfs.available) {
          const p = await modal.prompt({
            title: '挂载本机目录',
            label: '本机目录的完整路径（如 D:\\projects\\my-app）',
            value: '', okText: '挂载',
          });
          if (!p || !p.trim()) return;
          const target = await mounts.mount(p.trim());
          await navigate(target);
        } else if (hostfs.canPickDirectory()) {
          const target = await mounts.pickAndMount();
          await navigate(target);
        } else {
          modal.alert({
            title: '无法挂载',
            message: '请用 start.ps1 启动 NovaOS（提供 /host 桥接），或换用支持目录选择器的 Chromium 内核浏览器。',
          });
          return;
        }
        notify.push({ title: '已挂载本机目录', body: vfs.hostPathOf(cwd) || cwd, icon: 'disk', source: '资源管理器' });
      } catch (e) {
        if (e?.name === 'AbortError') return;   // 用户取消了目录选择器
        modal.alert({ title: '挂载失败', message: String(e?.message || e) });
      }
    }

    async function unmountHere() {
      const real = vfs.hostPathOf(cwd);
      if (!real) return;
      if (!await modal.confirm({
        title: `卸载“${cwd.split('/').pop()}”？`,
        message: `仅从 NovaOS 移除挂载，本机目录 ${real} 及其文件不受影响。`,
        okText: '卸载',
      })) return;
      try { await mounts.unmount(cwd); } catch (e) { modal.alert({ title: '卸载失败', message: String(e?.message || e) }); return; }
      navigate(MOUNT_ROOT);
    }

    /* ---------------- 导航 ---------------- */
    async function navigate(path, { noHistory = false } = {}) {
      if (path !== '@trash' && path !== '/') {
        /* 宿主路径的同步 stat 只能查缓存，必须走 statAsync 真正问一次磁盘 */
        const exists = vfs.isHostPath(path)
          ? await vfs.statAsync(path).then(() => true, () => false)
          : vfs.exists(path);
        if (!exists) path = users.homeOf();
      }
      cwd = path;
      sel.clear();
      query = ''; searchInput.value = '';
      if (!noHistory) { history = history.slice(0, hIdx + 1); history.push(cwd); hIdx = history.length - 1; }
      win.setTitle(cwd === '@trash' ? '回收站' : `资源管理器 — ${cwd === '/' ? '此电脑' : cwd.split('/').pop()}`);
      btnFwd.disabled = hIdx >= history.length - 1;
      btnBack.disabled = hIdx <= 0;
      await render();
    }
    function goBack() { if (hIdx > 0) { hIdx--; navigate(history[hIdx], { noHistory: true }); } }
    function goFwd() { if (hIdx < history.length - 1) { hIdx++; navigate(history[hIdx], { noHistory: true }); } }
    function goUp() { if (cwd !== '@trash' && cwd !== '/') navigate(cwd === users.homeOf() ? '/' : cwd.split('/').slice(0, -1).join('/') || '/'); }
    function toggleView() {
      view = view === 'grid' ? 'list' : 'grid';
      filesEl.classList.toggle('list', view === 'list');
      btnView.innerHTML = icon(view === 'list' ? 'grid' : 'list', 15);
    }

    /* ---------------- 渲染 ---------------- */
    async function render() {
      await refreshWorkspace();
      renderSidebar();
      crumbsEl.innerHTML = '';
      listError = '';
      try {
        if (cwd === '@trash') {
          crumbsEl.append(el('span', { class: 'ex-crumb on', text: '回收站' }));
          rows = (await vfs.trashList()).map(n => ({ node: n, key: n.id, path: null }));
        } else {
          const parts = cwd.split('/').filter(Boolean);
          crumbsEl.append(el('button', { class: 'ex-crumb' + (parts.length ? '' : ' on'), text: '此电脑', onclick: () => navigate('/') }));
          let acc = '';
          for (const p of parts) {
            acc += '/' + p;
            crumbsEl.append(el('span', { class: 'ex-crumb-sep', html: icon('chev-r', 10) }));
            const target = acc;
            crumbsEl.append(el('span', { class: 'ex-crumb' + (acc === cwd ? ' on' : ''), text: p, onclick: () => navigate(target) }));
          }
          rows = (await vfs.list(cwd)).map(n => ({ node: n, key: `${cwd}/${n.name}`, path: `${cwd}/${n.name}` }));
        }
      } catch (e) {
        /* 当前目录被其它窗口删除/移走：回退主目录，
           避免 render 抛未捕获拒绝导致界面永久停更。
           宿主目录读失败（无权限/磁盘拔出）则原地报错，不把人弹回主目录 */
        if (vfs.isHostPath(cwd)) { rows = []; listError = String(e?.message || e); }
        else if (cwd !== users.homeOf() && cwd !== '@trash') { navigate(users.homeOf()); return; }
        else rows = [];
      }
      renderFiles();
      renderStatus();
    }

    function renderFiles() {
      filesEl.innerHTML = '';
      const q = query.toLowerCase();
      const list = q ? rows.filter(r => r.node.name.toLowerCase().includes(q)) : rows;
      for (const r of list) filesEl.append(itemEl(r));
      if (!list.length) {
        const title = listError ? `无法读取此目录：${listError}`
          : query ? '没有匹配的项目' : cwd === '@trash' ? '回收站是空的' : '此文件夹为空';
        const hint = listError ? '' : query ? '换个关键词试试' : cwd === '@trash' ? '删除的文件会先保留在这里' : '可从其它目录拖入或粘贴文件';
        filesEl.append(el('div', { class: 'ex-empty' },
          el('div', { class: 'ex-empty-ic', html: cwd === '@trash' ? appIcon('trash', 64) : appIcon('explorer', 64) }),
          el('div', { class: 'ex-empty-t', text: title }),
          hint ? el('div', { class: 'hint', text: hint }) : null));
      }
    }

    function renderStatus() {
      const files = rows.filter(r => r.node.type === 'file');
      const bytes = files.reduce((s, r) => s + (r.node.size || 0), 0);
      statusEl.textContent = sel.size
        ? `已选中 ${sel.size} 个项目${sel.size === 1 && [...sel][0] && vfs.stat([...sel][0])?.type === 'file' ? ` · ${fmtBytes(vfs.stat([...sel][0]).size)}` : ''}`
        : `${rows.length} 个项目${files.length ? ` · ${fmtBytes(bytes)}` : ''}`;
    }

    function itemEl(r) {
      const { node, key } = r;
      const isTrash = cwd === '@trash';
      const item = el('div', { class: 'ex-item' + (sel.has(key) ? ' sel' : ''), draggable: isTrash ? null : 'true', dataset: { path: key } },
        el('div', { class: 'ex-thumb', html: nodeIcon(node, isTrash ? 32 : 42) }),
        el('div', { class: 'ex-meta-col' },
          el('div', { class: 'ex-name', text: node.name, title: isTrash ? `原始位置：${node.origin || ''}` : node.name }),
          el('div', { class: 'ex-sub', text: isTrash ? (node.origin || '—') : fmtTime(node.modified) }),
        ),
      );
      item.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        if (!e.ctrlKey) clearSel();
        if (e.ctrlKey && sel.has(key)) { sel.delete(key); item.classList.remove('sel'); }
        else { sel.add(key); item.classList.add('sel'); }
        renderStatus();
      });
      item.addEventListener('dblclick', () => {
        if (isTrash) return;
        if (node.type === 'dir') navigate(key);
        else openPath(key, node);
      });
      item.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); itemMenu(e, node, key, isTrash); });
      /* 图片直接显示缩略图；解不开就保留文件图标 */
      if (!isTrash && node.type === 'file' && isImageNode(node) && (node.size || 0) <= THUMB_MAX_BYTES) {
        const thumbEl = item.querySelector('.ex-thumb');
        vfs.read(key).then(src => {
          if (!isDataUrl(src) || !thumbEl.isConnected) return;
          const img = el('img', { class: 'ex-thumb-img', alt: '', draggable: 'false' });
          img.onerror = () => img.remove();
          img.src = src;
          thumbEl.replaceChildren(img);
        }).catch(() => { });
      }
      if (!isTrash) {
        item.addEventListener('dragstart', e => {
          const paths = sel.has(key) ? [...sel] : [key];
          e.dataTransfer.setData('text/nova-paths', paths.join('\n'));
          e.dataTransfer.effectAllowed = 'move';
        });
      }
      return item;
    }

    function clearSel() {
      sel.clear();
      filesEl.querySelectorAll('.sel').forEach(x => x.classList.remove('sel'));
    }

    /* ---------------- 右键菜单 ---------------- */
    function itemMenu(e, node, key, isTrash) {
      if (!sel.has(key)) { clearSel(); sel.add(key); e.currentTarget?.classList?.add('sel'); }
      const multi = sel.size > 1;
      const targets = multi ? [...sel] : [key];
      if (isTrash) {
        showMenu(e.clientX, e.clientY, buildFileMenu({ targets, isTrash: true }));
        renderStatus();
        return;
      }
      showMenu(e.clientX, e.clientY, buildFileMenu({
        targets,
        node: multi ? null : node,
        onDirOpen: navigate,
      }));
      renderStatus();
    }

    function blankMenu(e) {
      /* 回收站空白处：只对"清空"提供操作，不能对回收站容器本身用 isTrash 菜单
         （「彻底删除」会连回收站目录一起删掉，「还原」必然失败） */
      if (cwd === '@trash') {
        showMenu(e.clientX, e.clientY, [
          { label: '清空回收站', icon: 'trash', danger: true, action: async () => {
            if (await modal.confirm({ title: '清空回收站', message: '将永久删除回收站中的所有项目。', okText: '清空', danger: true })) await vfs.emptyTrash();
          } },
        ]);
        return;
      }
      const node = vfs.stat(cwd);
      showMenu(e.clientX, e.clientY, [
        { label: '刷新', icon: 'refresh', action: render },
        { sep: true },
        { label: '新建', icon: 'folder-plus', submenu: [
          { label: '文件夹', icon: 'folder-plus', action: () => createNew(cwd, 'dir') },
          { label: '文本文档', icon: 'file-text', action: () => createNew(cwd, 'txt') },
        ] },
        { label: '粘贴', icon: 'clipboard', shortcut: 'Ctrl+V', disabled: !fileClip.paths?.length, action: () => pasteInto(cwd) },
        { sep: true },
        { label: '在终端中打开', icon: 'terminal-sm', action: () => launch('terminal', { cwd }) },
        ...(cwd !== '/' ? [{ label: '设为工作区', icon: 'star', action: addWorkspaceHere }] : []),
        ...(mounts.list().some(m => m.vfsPath === cwd) ? [{ sep: true }, { label: '卸载此本机目录', icon: 'x', action: unmountHere }] : []),
        ...(node ? [{ sep: true }, { label: '属性', icon: 'info', action: () => showProps(cwd, node) }] : []),
      ]);
    }

    /* ---------------- 键盘 ---------------- */
    filesEl.addEventListener('keydown', e => {
      if (e.key === 'Delete') {
        e.preventDefault();
        if (cwd === '@trash') hardDelete([...sel]); else deleteToTrash([...sel]).then(clearSel);
      } else if (e.key === 'F2' && sel.size === 1 && cwd !== '@trash') { e.preventDefault(); renameWithPrompt([...sel][0]); }
      else if (e.key === 'Enter' && sel.size >= 1 && cwd !== '@trash') {
        const p = [...sel][0];
        const n = vfs.stat(p);
        if (n?.type === 'dir') navigate(p); else if (n) openPath(p, n);
      }
      else if (e.key === 'Backspace') goUp();
      else if (e.ctrlKey && (e.key === 'a' || e.key === 'A')) {
        e.preventDefault();
        rows.forEach(r => sel.add(r.key));
        filesEl.querySelectorAll('.ex-item').forEach(x => x.classList.add('sel'));
        renderStatus();
      }
      else if (e.ctrlKey && (e.key === 'c' || e.key === 'C') && sel.size && cwd !== '@trash') setClip('copy', [...sel]);
      else if (e.ctrlKey && (e.key === 'x' || e.key === 'X') && sel.size && cwd !== '@trash') setClip('cut', [...sel]);
      else if (e.ctrlKey && (e.key === 'v' || e.key === 'V') && cwd !== '@trash') pasteInto(cwd);
    });

    /* ---------------- 空白区拖放 / 拖入 ---------------- */
    filesEl.addEventListener('dragover', e => e.preventDefault());
    filesEl.addEventListener('drop', async e => {
      e.preventDefault();
      /* 落在文件夹项（高亮 drop-target）上时由后面的专用 handler 处理，
         否则这里会先把文件移进 cwd，导致"拖到子文件夹"落点错误 */
      if (e.target.closest('.ex-item.drop-target')) return;
      const novaPaths = e.dataTransfer.getData('text/nova-paths');
      if (novaPaths) {
        for (const p of novaPaths.split('\n')) {
          if (!p) continue;
          const n = vfs.stat(p);
          if (!n || n.parentId === vfs.stat(cwd)?.id) continue;
          await vfs.mv(p, cwd).catch(() => {});
        }
        return;
      }
      if (e.dataTransfer.files?.length && cwd !== '@trash') {
        const n = await importFiles(e.dataTransfer.files, cwd);
        if (n) ctx.win.setTitle && notify.push({ title: '导入完成', body: `已将 ${n} 个文件保存到此文件夹`, icon: 'download', source: '资源管理器' });
      }
    });

    /* 单项目拖到文件夹项上 */
    filesEl.addEventListener('dragover', e => {
      const item = e.target.closest('.ex-item');
      if (!item) return;
      const node = cwd === '@trash' ? null : vfs.stat(item.dataset.path);
      filesEl.querySelectorAll('.drop-target').forEach(x => x.classList.remove('drop-target'));
      if (node?.type === 'dir') { e.preventDefault(); item.classList.add('drop-target'); }
    });
    filesEl.addEventListener('drop', async e => {
      const item = e.target.closest('.ex-item.drop-target');
      if (!item) return;
      e.stopPropagation();
      const paths = (e.dataTransfer.getData('text/nova-paths') || '').split('\n').filter(Boolean);
      const dst = vfs.stat(item.dataset.path);
      for (const p of paths) {
        if (!p || p === item.dataset.path) continue;
        const n = vfs.stat(p);
        /* 已在目标文件夹内（含拖到自己所在的文件夹）则跳过，避免产生 "(2)" 副本 */
        if (!n || !dst || n.parentId === dst.id) continue;
        await vfs.mv(p, item.dataset.path).catch(() => {});
      }
    });

    const off = ctx.ipc.on('sys/vfs-change', () => render());
    render();

    return {
      destroy() { off(); },
    };
  },
};
