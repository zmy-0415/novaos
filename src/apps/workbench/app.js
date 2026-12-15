import ai from './ai.js';
/* NovaOS 应用：代码工作台 —— 目录树 + 多标签编辑 + 内嵌命令面板，三栏一体
 * 面向挂载的本机项目（/mnt/*）：改文件、跑命令、看到 dev server 端口一键预览，不出窗口。
 *
 * 拆分后的职责边界（app.js 只做布局装配、事件转发与 setup）：
 *   lib/view.js    编辑视图层：标签栏/面包屑/行号/当前行/状态栏
 *   lib/session.js 标签会话状态机：打开/关闭/脏标记/外部改动/会话持久化（含文档写回）
 *   lib/tree.js    目录树：懒加载、git 装饰、右键菜单
 *   lib/tasks.js   package.json 脚本芯片 + 命令面板 + file:line 跳转
 *   lib/aiview.js  AI 内联编辑（Ctrl+K）的输入条与 diff 审核面板
 */
import { registry } from '../../system/sdk/apps.js';
import { ipc } from '../../system/sdk/bus.js';
import { basename, el, escapeHtml } from '../../system/sdk/dom.js';
import { vfs } from '../../system/sdk/fs.js';
import { invalidateIndex } from '../../system/sdk/fsindex.js';
import { hostfs } from '../../system/sdk/hostfs.js';
import { icon } from '../../system/sdk/icons.js';
import { showMenu } from '../../system/sdk/menu.js';
import { modal } from '../../system/sdk/modal.js';
import { mounts } from '../../system/sdk/mounts.js';
import { settings } from '../../system/sdk/settings.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';
import { wm } from '../../system/sdk/wm.js';
import { langLabel } from '../editor/highlight.js';
import {
  commentPrefix, deleteLine, duplicateLine, indentLines, moveLines,
  onBackspace, onEnter, onPair, selectWordOrNext, toggleComment,
} from './lib/edit.js';
import { scrollForLine } from './lib/model.js';
import { createFindbar } from './lib/findbar.js';
import { createPalette } from './lib/palette.js';
import { fetchGitStatus, repoRelPath, clearGitCache } from './lib/gitdeco.js';
import { createView } from './lib/view.js';
import { createSession } from './lib/session.js';
import { createTree, listDir } from './lib/tree.js';
import { createTasks } from './lib/tasks.js';
import { createAi } from './lib/aiview.js';
import { createProjectIndex } from './lib/project.js';
import { createQuickOpen } from './lib/quickopen.js';

useStyle(import.meta.url);

export default {
  ai,
  id: 'workbench', title: '代码工作台', width: 1180, height: 760,
  singleton: true,   // IDE 工作台只应有一个窗口：再次启动聚焦现有窗口

  setup(ctx) {
    const root = el('div', { class: 'wb-root' });
    ctx.win.body.append(root);

    /* ---------------- 状态 ---------------- */
    let rootPath = '/';                                      // 树根（VFS 路径，通常在 /mnt 或 /home 下）
    let indentUnit = settings.get('wb.indent', '  ');        // '  ' | '    ' | '\t'
    let git = null;                                          // 当前项目的 git 状态（仅 /mnt 项目）
    let fontSize = Math.min(24, Math.max(10, Number(settings.get('wb.fontSize', 13)) || 13));
    const applyFontVars = (n) => {
      root.style.setProperty('--wb-fs', `${n}px`);
      root.style.setProperty('--wb-lh', `${Math.round(n * 1.55)}px`);
    };
    applyFontVars(fontSize);

    /* ---------------- 视图 / 查找条 ---------------- */
    const view = createView({ hasTabs: () => session.tabs.length > 0 });
    const findbar = createFindbar(view.codeEl, {
      getText: () => view.taEl.value,
      apply: (text, caret) => session.setDoc(text, caret, caret),
      reveal: (start, end) => {
        view.taEl.focus();
        view.taEl.setSelectionRange(start, end);
        const line = view.taEl.value.slice(0, start).split('\n').length;
        view.taEl.scrollTop = scrollForLine(line, view.taEl.clientHeight);
        view.syncOverlayScroll();
      },
      onMark: (matches) => view.paintMarks(matches, findbar.visible),
      focusEditor: () => view.taEl.focus(),
    });
    const paintMarks = () => view.paintMarks(findbar.matches, findbar.visible);

    /* ---------------- 会话 / 目录树 / 命令面板 / AI ---------------- */
    const session = createSession({
      view,
      getRoot: () => rootPath,
      setRoot: (p) => { rootPath = p; },
      onRootChanged: () => { renderRootBtn(); tree.render(); },
      getCmds: () => tasks.getHistory(),
      setHistory: (list) => tasks.setHistory(list),
      getUi: () => ({ indentUnit, git, hostHint: hostHint() }),
      paintMarks,
      onExternalFsChange: () => { tree.render(); invalidateIndex(); refreshGit(); },
    });

    const fileIndex = createProjectIndex({
      getRoot: () => rootPath,
      lister: (p) => vfs.list(p, { hidden: false }),
    });
    const quickOpen = createQuickOpen({
      root, getRoot: () => rootPath, index: fileIndex,
      getOpenPaths: () => session.tabs.map(t => t.path),
      openFile: (p, opts) => session.openFile(p, opts),
    });
    const tree = createTree({
      getRoot: () => rootPath,
      openFile: (p, opts) => session.openFile(p, opts),
      onAfterRender: () => { tasks.loadScripts(); refreshGit(); fileIndex.clear(); },
      getFiles: () => fileIndex.ensure(),
    });

    const tasks = createTasks({
      getRoot: () => rootPath,
      resolveIncoming: session.resolveIncoming,
      openFile: (p, opts) => session.openFile(p, opts),
      onPersist: session.schedulePersist,
    });

    const palette = createPalette(root, { commands: () => COMMANDS() });
    const ai = createAi({
      view, session,
      getRoot: () => rootPath,
      listDir,
      palette,
      refreshTree: () => tree.render(),
      refreshGit,
    });

    /* ---------------- 工具栏 ---------------- */
    const rootBtn = el('button', { class: 'wb-btn wb-rootbtn', title: '选择项目目录' });
    const renderRootBtn = () => { rootBtn.innerHTML = icon('folder', 14) + ' ' + escapeHtml(rootPath); };
    const chooseRoot = (p) => { rootPath = p; renderRootBtn(); tree.render(); session.schedulePersist(); };

    const pickRoot = () => {
      const mounted = mounts.list();
      const items = [
        /* 没挂载任何本机目录时给出可操作的说明，而不是只剩两项的菜单 */
        ...(mounted.length ? [] : [{ label: '未挂载本机目录 → 设置 → 系统 → 本机目录', icon: 'info', disabled: true }, { sep: true }]),
        ...mounted.map(m => ({ label: m.vfsPath, icon: 'disk', action: () => chooseRoot(m.vfsPath) })),
        { label: '/home/' + (users.current?.name || ''), icon: 'home', action: () => chooseRoot('/home/' + (users.current?.name || '')) },
        { sep: true },
        { label: '输入路径…', icon: 'pencil', action: async () => {
          const p = await modal.prompt({ title: '项目目录', label: 'VFS 路径（如 /mnt/proj）', value: rootPath });
          if (p && vfs.exists(p)) chooseRoot(p);
        } },
      ];
      const r = rootBtn.getBoundingClientRect();
      showMenu(r.left, r.bottom + 4, items);
    };
    /* 工具栏上那个"当前项目路径"按钮就是「选择项目目录」：以前只挂了 title 没挂点击，
       点了毫无反应（只能从命令面板里找到同名命令） */
    rootBtn.addEventListener('click', pickRoot);

    const saveBtn = el('button', { class: 'wb-btn', title: '保存当前文件 (Ctrl+S)', onclick: () => session.saveActive() }, '保存');

    /* 把当前文件（含选区）吸附为 AI 侧边栏上下文 */
    const askAiBtn = el('button', { class: 'wb-btn', title: '以当前文件为上下文询问 AI', onclick: () => {
      const t = session.activeTab();
      if (!t) return modal.alert({ title: '问 AI', message: '先打开一个文件。' });
      const selStart = view.taEl.selectionStart, selEnd = view.taEl.selectionEnd;
      const sel = selEnd > selStart ? t.text.slice(selStart, selEnd) : '';
      ipc.emit('shell/toggle-ai', { ask: '', ctx: { path: t.path, title: basename(t.path), content: t.text, selection: sel } });
    } }, '问 AI');

    const aiEditBtn = el('button', { class: 'wb-btn', title: 'AI 编辑：描述修改，先看 diff 再应用 (Ctrl+K)', onclick: () => ai.open() }, 'AI 编辑');
    const btnFontDown = el('button', { class: 'wb-btn wb-fontbtn', title: '减小编辑器字号', text: 'A−', onclick: () => setFontSize(fontSize - 1) });
    const btnFontUp = el('button', { class: 'wb-btn wb-fontbtn', title: '增大编辑器字号', text: 'A+', onclick: () => setFontSize(fontSize + 1) });

    root.append(el('div', { class: 'wb-toolbar' }, rootBtn,
      el('button', { class: 'wb-btn', title: '刷新目录树', html: icon('refresh', 14), onclick: () => tree.render() }),
      saveBtn, askAiBtn, aiEditBtn,
      el('button', { class: 'wb-btn', title: '在当前项目内全文检索 (Ctrl+Shift+F)', onclick: () => searchInProject() }, '搜文件内容'),
      el('button', { class: 'wb-btn', title: '从磁盘重新加载当前文件', onclick: () => session.reloadActive() }, '重载'),
      btnFontDown, btnFontUp,
      el('div', { class: 'wb-grow' }),
      el('span', { class: 'wb-hosthint' }),
    ));
    root.append(tasks.scriptsEl);
    const termPanel = tasks.mount();
    const sideSplitter = el('div', { class: 'wb-splitter wb-side-splitter', title: '拖动调整资源管理器宽度 · 双击恢复默认' });
    const termSplitter = el('div', { class: 'wb-splitter wb-term-splitter', title: '拖动调整终端高度 · 双击恢复默认' });
    const mainEl = el('div', { class: 'wb-main' }, tree.el, sideSplitter,
      el('div', { class: 'wb-right' }, view.tabsEl, view.crumbsEl, view.emptyEl, view.editWrap, termSplitter, termPanel));
    root.append(mainEl);
    root.append(view.statusEl);

    /* 可拖动分栏：左侧宽 / 底部高，记忆到设置 */
    const clampN = (v, a, b) => Math.max(a, Math.min(b, v));
    let sideW = clampN(Number(settings.get('wb.sideWidth', 266)) || 266, 190, 520);
    let termH = clampN(Number(settings.get('wb.termHeight', 216)) || 216, 120, 520);
    const applySplits = () => {
      root.style.setProperty('--wb-side-w', sideW + 'px');
      root.style.setProperty('--wb-term-h', termH + 'px');
    };
    applySplits();
    const bindSplitter = (handle, onMove, onEnd) => {
      handle.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const move = (ev) => onMove(ev);
        const up = () => {
          document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up);
          handle.classList.remove('dragging'); onEnd?.();
        };
        document.addEventListener('pointermove', move); document.addEventListener('pointerup', up);
        handle.classList.add('dragging');
        if (handle.setPointerCapture) { try { handle.setPointerCapture(e.pointerId); } catch { /* ignore */ } }
      });
    };
    bindSplitter(sideSplitter, (ev) => {
      const r = mainEl.getBoundingClientRect();
      sideW = clampN(ev.clientX - r.left, 190, 520); applySplits();
    }, () => settings.set('wb.sideWidth', sideW));
    bindSplitter(termSplitter, (ev) => {
      const r = mainEl.getBoundingClientRect();
      termH = clampN(r.bottom - ev.clientY, 120, 520); applySplits();
    }, () => settings.set('wb.termHeight', termH));
    sideSplitter.addEventListener('dblclick', () => { sideW = 266; applySplits(); settings.set('wb.sideWidth', sideW); });
    termSplitter.addEventListener('dblclick', () => { termH = 216; applySplits(); settings.set('wb.termHeight', termH); });

    /* ---------------- 状态栏可点项 ---------------- */
    view.statusEl.addEventListener('click', (e) => {
      const act = e.target.closest?.('[data-act]')?.dataset.act;
      if (!act) return;
      if (act === 'indent') {
        indentUnit = indentUnit === '  ' ? '    ' : indentUnit === '    ' ? '\t' : '  ';
        settings.set('wb.indent', indentUnit);
        session.refreshStatus();
      } else if (act === 'wrap') {
        view.setWrap(!view.wrapOn);
        session.refreshStatus();
      } else if (act === 'line') session.gotoLinePrompt();
      else if (act === 'lang') {
        const t = session.activeTab();
        modal.alert({ title: '语言模式', message: `${t?.path}\n由扩展名推断为 ${t?.lang ? langLabel(t.lang) : '纯文本'}。改扩展名即可切换。` });
      } else if (act === 'git') registry.launch('gitkit', { repo: vfs.hostPathOf(rootPath) || undefined });
    });
    view.emptyEl.addEventListener('click', (e) => {
      const act = e.target.closest?.('[data-welcome]')?.dataset.welcome;
      if (act === 'open') quickOpen.open();
      else if (act === 'cmd') palette.open('');
      else if (act === 'dir') pickRoot();
    });

    /* ---------------- 编辑区事件 ---------------- */
    view.taEl.addEventListener('input', () => { session.onEdit(); view.scheduleOverlayScroll(); });
    view.taEl.addEventListener('scroll', () => view.syncOverlayScroll());
    view.taEl.addEventListener('click', () => { view.scheduleOverlayScroll(); session.scheduleRefreshStatus(); });
    view.taEl.addEventListener('keyup', (e) => {
      if (e.key === 'Shift') return;
      view.scheduleOverlayScroll();
      session.scheduleRefreshStatus();
    });
    view.taEl.addEventListener('blur', () => view.curLineEl.classList.add('off'));
    view.taEl.addEventListener('focus', () => { view.curLineEl.classList.remove('off'); view.paintCurLine(); });

    /* ---------------- 编辑键位（对标 VSCode） ---------------- */
    const PAIR_KEYS = new Set(['(', '[', '{', "'", '"', '`', ')', ']', '}']);
    view.taEl.addEventListener('keydown', (e) => {
      if (findbar.keydown(e)) return;
      const mod = e.ctrlKey || e.metaKey;
      const s = view.taEl.selectionStart, en = view.taEl.selectionEnd;
      const ind = indentUnit;
      const run = (fn) => { e.preventDefault(); const r = fn(); if (!r) return; };

      if (e.key === 'Tab' || (e.key === 'Tab' && e.shiftKey)) {
        e.preventDefault();
        const r = indentLines(view.taEl.value, s, en, { indent: ind, outdent: e.shiftKey });
        if (r.insert) { session.spliceDoc(s, en, r.insert, s + r.insert.length); return; }
        session.setDoc(r.text, r.start, r.end);
        return;
      }
      if (e.key === 'Enter' && !mod && !e.shiftKey && !e.altKey) {
        run(() => {
          const r = onEnter(view.taEl.value, s, en, { indent: ind });
          session.spliceDoc(s, r.replaceEnd, r.insert, s + r.caret);
        });
        return;
      }
      if (e.key === 'Backspace' && !mod && !e.shiftKey) {
        const r = onBackspace(view.taEl.value, s, en);
        if (r) { e.preventDefault(); session.spliceDoc(r.from, r.to, '', r.from); return; }
        return;
      }
      if (e.key.length === 1 && !mod && !e.altKey && (PAIR_KEYS.has(e.key))) {
        const r = onPair(view.taEl.value, s, en, e.key);
        if (r) {
          e.preventDefault();
          if (r.skip) { view.taEl.setSelectionRange(s + 1, s + 1); return; }
          session.spliceDoc(s, r.replaceEnd, r.insert, s + r.caret);
          return;
        }
      }
      if (mod && e.key === '/') { e.preventDefault(); const r = toggleComment(view.taEl.value, s, en, commentPrefix(session.activeTab()?.lang)); if (r) session.setDoc(r.text, r.start, r.end); return; }
      if (mod && e.shiftKey && (e.key === 'K' || e.key === 'k')) { e.preventDefault(); const r = deleteLine(view.taEl.value, s, en); session.setDoc(r.text, r.caret); return; }
      if (mod && e.shiftKey && (e.key === 'D' || e.key === 'd')) { e.preventDefault(); const r = duplicateLine(view.taEl.value, s, en); session.setDoc(r.text, r.start, r.end); return; }
      if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        if (e.shiftKey) { const r = duplicateLine(view.taEl.value, s, en); session.setDoc(r.text, r.start, r.end); return; }
        const r = moveLines(view.taEl.value, s, en, dir);
        if (r) session.setDoc(r.text, r.start, r.end);
        return;
      }
      if (mod && (e.key === 'd' || e.key === 'D') && !e.shiftKey) {
        e.preventDefault();
        const r = selectWordOrNext(view.taEl.value, s, en);
        if (r) view.taEl.setSelectionRange(r.start, r.end);
        return;
      }
      if (mod && (e.key === 'g' || e.key === 'G')) { e.preventDefault(); session.gotoLinePrompt(); return; }
      if (mod && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); findbar.open('find'); return; }
      if (mod && (e.key === 'h' || e.key === 'H')) { e.preventDefault(); findbar.open('replace'); return; }
      if (e.key === 'F3') { findbar.open('find'); return; }
    });

    /** 在当前项目内全文检索：拉起批量查找替换（codeops）并带上项目根 */
    function searchInProject() {
      const wins = wm.windowsOf('codeops');
      if (wins.length) { wins[wins.length - 1].focus(); return; }
      registry.launch('codeops', { dir: rootPath });
    }

    /* ---------------- 命令面板（Ctrl+Shift+P） ---------------- */
    function setFontSize(n) {
      const next = Math.min(24, Math.max(10, Math.round(Number(n) || fontSize)));
      if (next === fontSize) return;
      fontSize = next;
      applyFontVars(fontSize);
      settings.set('wb.fontSize', fontSize);
      view.measure();
      view.paintCurLine();
      view.paintMarks(findbar.matches, findbar.visible);
      session.refreshStatus();
    }

    function COMMANDS() {
      return [
        { title: '保存文件', hint: 'Ctrl+S', run: () => session.saveActive() },
        { title: '保存全部文件', hint: 'Ctrl+Shift+S', run: () => session.saveAll() },
        { title: '重新打开最近关闭的标签', hint: 'Ctrl+Shift+T', run: () => session.reopenClosed() },
        { title: '展开 / 折叠底部终端', hint: 'Ctrl+`', run: () => tasks.togglePanel() },
        { title: '聚焦终端输入', hint: 'Ctrl+`', run: () => tasks.focusInput() },
        { title: '从磁盘重新加载当前文件', hint: '', run: () => session.reloadActive() },
        { title: '查找', hint: 'Ctrl+F', run: () => findbar.open('find') },
        { title: '替换', hint: 'Ctrl+H', run: () => findbar.open('replace') },
        { title: '跳转到行…', hint: 'Ctrl+G', run: () => session.gotoLinePrompt() },
        { title: '快速打开文件…', hint: 'Ctrl+P', run: () => quickOpen.open() },
        { title: '转到符号…', hint: 'Ctrl+Shift+O', run: () => quickOpen.open('@') },
        { title: '关闭当前标签', hint: 'Ctrl+W', run: () => session.active >= 0 && session.closeTab(session.active) },
        { title: '下一个标签', hint: 'Ctrl+Tab', run: () => session.tabs.length && session.select((session.active + 1) % session.tabs.length) },
        { title: '上一个标签', hint: 'Ctrl+Shift+Tab', run: () => session.tabs.length && session.select((session.active - 1 + session.tabs.length) % session.tabs.length) },
        { title: '切换整行注释', hint: 'Ctrl+/', run: () => { const r = toggleComment(view.taEl.value, view.taEl.selectionStart, view.taEl.selectionEnd, commentPrefix(session.activeTab()?.lang)); if (r) session.setDoc(r.text, r.start, r.end); } },
        { title: '删除当前行', hint: 'Ctrl+Shift+K', run: () => { const r = deleteLine(view.taEl.value, view.taEl.selectionStart, view.taEl.selectionEnd); session.setDoc(r.text, r.caret); } },
        { title: '复制当前行', hint: 'Ctrl+Shift+D', run: () => { const r = duplicateLine(view.taEl.value, view.taEl.selectionStart, view.taEl.selectionEnd); session.setDoc(r.text, r.start, r.end); } },
        { title: '上移/下移当前行', hint: 'Alt+↑ / Alt+↓', run: () => tasks.print('用 Alt+↑ / Alt+↓ 直接移动行', 'wb-dim') },
        { title: '切换软换行', hint: '', run: () => { view.setWrap(!view.wrapOn); session.refreshStatus(); } },
        { title: '增大编辑器字号', hint: '', run: () => setFontSize(fontSize + 1) },
        { title: '减小编辑器字号', hint: '', run: () => setFontSize(fontSize - 1) },
        { title: '切换缩进（2 / 4 / Tab）', hint: '', run: () => { indentUnit = indentUnit === '  ' ? '    ' : indentUnit === '    ' ? '\t' : '  '; settings.set('wb.indent', indentUnit); session.refreshStatus(); } },
        { title: '在项目内全文搜索', hint: 'Ctrl+Shift+F', run: () => searchInProject() },
        { title: '刷新目录树', hint: '', run: () => tree.render() },
        { title: '选择项目目录…', hint: '', run: () => pickRoot() },
        { title: '以当前文件问 AI', hint: '', run: () => askAiBtn.click() },
        { title: 'AI 编辑当前文件…', hint: 'Ctrl+K', run: () => ai.open() },
        { title: '打开 Git 工作台', hint: '', run: () => registry.launch('gitkit', { repo: vfs.hostPathOf(rootPath) || undefined }) },
        { title: '在终端打开当前目录', hint: '', run: () => registry.launch('terminal', { cwd: rootPath }) },
        { title: '清空命令输出', hint: '', run: () => { tasks.termLog.textContent = ''; } },
      ];
    }

    /* ---------------- 全局接线 ---------------- */
    root.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      const k = (e.key || '').toLowerCase();
      if (mod && e.shiftKey && k === 's') { e.preventDefault(); session.saveAll(); }
      else if (mod && k === 's') { e.preventDefault(); session.saveActive(); }
      else if (mod && e.shiftKey && k === 't') { e.preventDefault(); session.reopenClosed(); }
      else if (mod && (e.key === '`' || e.key === '~')) { e.preventDefault(); tasks.togglePanel(); }
      else if (mod && e.shiftKey && k === 'p') { e.preventDefault(); palette.open(''); }
      else if (mod && e.shiftKey && k === 'o') { e.preventDefault(); quickOpen.open('@'); }
      else if (mod && e.shiftKey && k === 'f') { e.preventDefault(); searchInProject(); }
      else if (mod && k === 'p') { e.preventDefault(); quickOpen.open(); }
      else if (mod && e.shiftKey && k === 'tab') { e.preventDefault(); if (session.tabs.length) session.select((session.active - 1 + session.tabs.length) % session.tabs.length); }
      else if (mod && k === 'tab') { e.preventDefault(); if (session.tabs.length) session.select((session.active + 1) % session.tabs.length); }
      else if (mod && k === 'w') { e.preventDefault(); if (session.active >= 0) session.closeTab(session.active); }
      else if (mod && k === 'k') { e.preventDefault(); ai.open(); }
    });

    /* file:line 跳转入口（终端/搜索结果/AI open_file 可 emit） */
    const offOpen = ctx.ipc.on('workbench/open', ({ path, line } = {}) => {
      const p = session.resolveIncoming(path);
      if (!p) return;
      session.openFile(p, { line: Number(line) || 0 });
    });

    renderRootBtn();
    if (vfs.exists(rootPath)) tree.render();
    else { rootPath = '/home/' + (users.current?.name || ''); renderRootBtn(); tree.render(); }
    session.refreshStatus();
    view.measure();
    session.startWatch();
    session.restore();

    /* ---------------- git 状态装饰 ---------------- */
    async function refreshGit() {
      const host = vfs.hostPathOf(rootPath);
      if (!host || !hostfs.available) { git = null; tree.decorate(null); session.refreshStatus(); return; }
      git = await fetchGitStatus(hostfs.adapter(), host);
      for (const t of session.tabs) {
        const rel = repoRelPath(git, vfs.hostPathOf(t.path));
        t.gitLabel = rel && git?.files.get(rel) ? git.files.get(rel) : '';
      }
      tree.decorate(git);
      session.renderTabs();
      session.refreshStatus();
    }

    function hostHint() { return hostfs.available ? '宿主桥接：可用' : '宿主桥接：不可用（命令面板需要 start.ps1）'; }

    return {
      destroy() {
        session.destroy();
        tasks.destroy();
        ai.destroy();
        offOpen();
        clearGitCache();
      },
      onCloseRequest() { return session.tabs.some(t => t.text !== t.saved); },
      /** AI 面板抓上下文：当前文件 + 选区（面板会缓存最新一份） */
      aiContext() {
        const t = session.activeTab();
        if (!t) return null;
        const sel = view.taEl.value.slice(view.taEl.selectionStart, view.taEl.selectionEnd);
        return { path: t.path, title: basename(t.path), content: t.text, selection: sel };
      },
    };
  },
};
