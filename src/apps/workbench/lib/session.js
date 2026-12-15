/* 代码工作台 —— 标签会话状态机（打开/关闭/脏标记/外部改动/会话持久化）
 *
 * 文档模型只有一份：tabs[] + active。视图重绘全部委托 lib/view.js，
 * 文件 IO 只走 sdk 的 vfs，写回 textarea 仍用 execCommand 保住原生撤销栈。
 * 会话文件 /system/workbench.json 只存路径与命令历史，不存未保存内容。
 */
import { basename } from '../../../system/sdk/dom.js';
import { vfs } from '../../../system/sdk/fs.js';
import { modal } from '../../../system/sdk/modal.js';
import { notify } from '../../../system/sdk/notify.js';
import { langOf } from '../../editor/highlight.js';
import { createFsWatch } from './watch.js';

const SESSION_PATH = '/system/workbench.json';

/**
 * @param {object} deps
 * @param {object} deps.view lib/view.js 实例
 * @param {() => string} deps.getRoot
 * @param {(p: string) => void} deps.setRoot
 * @param {() => void} deps.onRootChanged 会话还原改了根之后刷工具栏与树
 * @param {() => string[]} deps.getCmds 命令历史（落盘用）
 * @param {() => {indentUnit: string, git: object, hostHint: string}} deps.getUi
 * @param {() => void} deps.paintMarks 重新画查找命中方块
 * @param {() => void} deps.onExternalFsChange 宿主目录变化 → 刷树 + 作废索引 + 刷 git
 * @param {(list: string[]) => void} deps.setHistory 还原命令历史
 */
export function createSession(deps) {
  const { view, getRoot, setRoot, onRootChanged, getCmds, getUi, paintMarks, onExternalFsChange, setHistory } = deps;
  const tabs = [];                    // { path, text, saved, lang, modified, gitLabel?, external? }
  let active = -1;
  let persistTimer = 0;
  let hlTimer = 0;
  let statusRaf = 0;
  const closedStack = [];

  const tabAt = (i) => tabs[i];
  const activeTab = () => tabs[active];

  /* ---------------- 视图重绘 ---------------- */
  function renderTabs() {
    view.renderTabs(tabs, active, {
      select,
      close: closeTab,
      closeOthers,
      closeAll: () => { for (let k = tabs.length - 1; k >= 0; k--) closeTab(k); },
    });
  }

  function statusInfo() {
    return { tab: activeTab(), tabsCount: tabs.length, ...getUi() };
  }

  function refreshStatus(forceLine) {
    view.updateStatus(statusInfo(), forceLine);
  }
  function scheduleRefreshStatus() {
    if (statusRaf) return;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb) => setTimeout(cb, 16);
    statusRaf = raf(() => { statusRaf = 0; refreshStatus(); });
  }

  function reHighlight() {
    const t = activeTab();
    if (t) view.reHighlight(t.text, t.lang);
  }

  function schedulePersist() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      vfs.write(SESSION_PATH, JSON.stringify({
        root: getRoot(),
        tabs: tabs.map(t => t.path),
        active: tabs[active]?.path || null,
        cmds: getCmds().slice(-50),
      })).catch(() => { });
    }, 800);
  }

  /* ---------------- 编辑写回（保住原生撤销栈） ----------------
   * textarea 的 value 直接赋值会清空浏览器撤销栈，用户 Ctrl+Z 会把整个文件抹掉。
   * 统一走"全选 + insertText"，让每次操作都成为一条可撤销记录。 */
  function setDoc(text, start, end) {
    const taEl = view.taEl;
    taEl.focus();
    let done = false;
    if (typeof document.execCommand === 'function') {
      try {
        taEl.setSelectionRange(0, taEl.value.length);
        done = document.execCommand('insertText', false, text);
      } catch { done = false; }
    }
    if (!done) taEl.value = text;
    const t = activeTab();
    if (t) t.text = taEl.value;
    if (start != null) taEl.setSelectionRange(start, end == null ? start : end);
    onEdit();
  }

  /** 局部替换（保留撤销粒度）：把 [from,to) 换成 str */
  function spliceDoc(from, to, str, caret) {
    const taEl = view.taEl;
    taEl.focus();
    taEl.setSelectionRange(from, to);
    let done = false;
    if (typeof document.execCommand === 'function') {
      try { done = document.execCommand('insertText', false, str); } catch { done = false; }
    }
    if (!done) {
      const t = activeTab();
      if (t) { t.text = t.text.slice(0, from) + str + t.text.slice(to); taEl.value = t.text; }
    }
    if (caret != null) taEl.setSelectionRange(caret, caret);
    onEdit();
  }

  function onEdit() {
    const t = activeTab(); if (!t) return;
    t.text = view.taEl.value;
    /* 不重建整条标签栏：只更新当前标签的脏点；状态栏合并到一帧 */
    view.updateTabState(active, t);
    scheduleRefreshStatus();
    clearTimeout(hlTimer);
    const delay = view.taEl.value.length > 160000 ? 360 : 160;
    view.setTyping?.(true);
    hlTimer = setTimeout(() => { reHighlight(); paintMarks(); }, delay);
  }

  /* ---------------- 打开 / 重载 / 保存 ---------------- */
  async function openFile(path, { line = 0 } = {}) {
    const existing = tabs.findIndex(t => t.path === path);
    if (existing >= 0) { if (line) gotoLine(line); return select(existing); }
    let text = '';
    let modified = 0;
    try {
      const st = vfs.isHostPath(path) ? await vfs.statAsync(path) : (vfs.stat(path) || await vfs.statAsync(path));
      if (st?.type !== 'file') return;
      if ((st?.size || 0) > 2 * 1024 * 1024) return modal.alert({ title: '文件过大', message: '工作台编辑上限 2MB，请在外部编辑器打开。' });
      modified = st?.modified || 0;
      text = await vfs.read(path);
    } catch (e) { return modal.alert({ title: '无法打开', message: String(e?.message || e) }); }
    tabs.push({ path, text, saved: text, lang: langOf(path), modified });
    select(tabs.length - 1);
    if (line) gotoLine(line);
    schedulePersist();
  }

  /** 从磁盘重载当前文件（丢弃未保存编辑）；force=调用方已确认过丢弃 */
  async function reloadActive({ force = false } = {}) {
    const t = activeTab(); if (!t) return;
    if (!force && t.text !== t.saved && !await modal.confirm({ title: '重新加载', message: '未保存的编辑将丢失，继续？', danger: true })) return;
    try {
      const st = await vfs.statAsync(t.path);
      t.text = t.saved = await vfs.read(t.path);
      t.modified = st?.modified || 0;
      view.taEl.value = t.text;
      renderTabs(); reHighlight(); refreshStatus();
    } catch (e) { modal.alert({ title: '重载失败', message: String(e?.message || e) }); }
  }

  async function saveActive() {
    const t = activeTab(); if (!t) return;
    try {
      /* 外部冲突检测：磁盘 mtime 变了且内容确实不同 → 让用户选覆盖还是重载 */
      if (t.text !== t.saved) {
        const st = await vfs.statAsync(t.path).catch(() => null);
        if (st && t.modified && st.modified !== t.modified) {
          const disk = await vfs.read(t.path).catch(() => null);
          if (disk !== null && disk !== t.saved) {
            const overwrite = await modal.confirm({
              title: '文件已被外部修改',
              message: `${t.path}\n磁盘内容与你打开时不同（AI / git / 其他编辑器改过）。`,
              okText: '覆盖保存', cancelText: '重载丢弃', danger: true,
            });
            if (!overwrite) return reloadActive({ force: true });
          }
        }
      }
      await vfs.write(t.path, t.text);
      t.saved = t.text;
      t.modified = (await vfs.statAsync(t.path).catch(() => null))?.modified || Date.now();
      renderTabs(); refreshStatus();
      notify.push({ title: '已保存', body: t.path, icon: 'check', source: '代码工作台' });
    } catch (e) { modal.alert({ title: '保存失败', message: String(e?.message || e) }); }
  }

  /** 保存全部脏标签；遇到外部改动冲突时跳过该文件并提示，不静默覆盖。 */
  async function saveAll() {
    let saved = 0, conflicts = 0, failed = 0;
    for (const t of tabs) {
      if (t.text === t.saved) continue;
      try {
        const st = await vfs.statAsync(t.path).catch(() => null);
        if (st && t.modified && st.modified !== t.modified) {
          const disk = await vfs.read(t.path).catch(() => null);
          if (disk !== null && disk !== t.saved) { conflicts++; continue; }
        }
        await vfs.write(t.path, t.text);
        t.saved = t.text; saved++;
        t.modified = (await vfs.statAsync(t.path).catch(() => null))?.modified || Date.now();
      } catch { failed++; }
    }
    renderTabs(); refreshStatus();
    if (saved || conflicts || failed) notify.push({
      title: conflicts || failed ? '保存全部完成（有跳过）' : '全部已保存',
      body: `${saved} 个文件已保存${conflicts ? ` · ${conflicts} 个外部冲突` : ''}${failed ? ` · ${failed} 个失败` : ''}`,
      icon: conflicts || failed ? 'alert' : 'check', source: '代码工作台',
    });
    return { saved, conflicts, failed };
  }

  /* ---------------- 选择 / 关闭 ---------------- */
  function select(i) {
    if (i < 0 || i >= tabs.length) return;
    active = i;
    const t = tabAt(i);
    view.taEl.value = t.text;
    view.emptyEl.hidden = true; view.editWrap.hidden = false;
    renderTabs(); view.renderCrumbs(t, getRoot()); reHighlight(); refreshStatus(); paintMarks(); view.paintCurLine();
    view.taEl.focus();
    view.taEl.setSelectionRange(0, 0);
    view.taEl.scrollTop = 0;
  }

  async function closeTab(i) {
    const t = tabAt(i);
    if (!t) return;
    if (t.text !== t.saved) {
      const ok = await modal.confirm({ title: '未保存', message: `${basename(t.path)} 有未保存修改，放弃？`, danger: true });
      if (!ok) return;
    }
    closedStack.push(t.path);
    if (closedStack.length > 30) closedStack.shift();
    tabs.splice(i, 1);
    schedulePersist();
    if (tabs.length) select(Math.min(i, tabs.length - 1));
    else {
      active = -1;
      view.editWrap.hidden = true; view.emptyEl.hidden = false; view.crumbsEl.hidden = true;
      renderTabs(); refreshStatus();
    }
  }

  /** 关闭除指定标签外的全部（右键菜单用） */
  async function closeOthers(i) {
    for (let k = tabs.length - 1; k >= 0; k--) if (k !== i) await closeTab(k);
  }

  /** 重新打开最近关闭的标签（Ctrl+Shift+T） */
  async function reopenClosed() {
    while (closedStack.length) {
      const path = closedStack.pop();
      if (tabs.some(t => t.path === path)) continue;
      const had = tabs.length;
      await openFile(path);
      if (tabs.length > had || tabs.some(t => t.path === path)) return path;
    }
    return null;
  }

  /* ---------------- 定位 ---------------- */
  async function gotoLinePrompt() {
    const t = activeTab(); if (!t) return;
    const total = t.text.split('\n').length;
    const v = await modal.prompt({ title: '跳转到行', label: `共 ${total} 行，输入行号`, placeholder: '例如 42' });
    const n = Number(String(v || '').trim());
    if (Number.isFinite(n) && n >= 1) gotoLine(Math.min(n, total));
  }

  function gotoLine(line) {
    const t = activeTab(); if (!t) return;
    view.gotoLine(t.text, line);
    refreshStatus(line);
    view.paintCurLine();
  }

  /** 外部传入路径（终端 file:line / AI open_file）：宿主绝对路径映射回 /mnt 挂载点 */
  function resolveIncoming(p) {
    const raw = String(p || '').replace(/\\/g, '/');
    if (!raw) return null;
    if (vfs.exists(raw) || raw.startsWith('/')) return raw;
    for (const m of vfs.listMounts()) {
      const hp = String(m.hostPath || '').replace(/\\/g, '/').replace(/\/+$/, '');
      if (hp && (raw === hp || raw.startsWith(hp + '/'))) return m.vfsPath + raw.slice(hp.length);
    }
    return raw;
  }

  /* ---------------- AI / 文件树等外部建标签 ---------------- */
  function addTab(entry) {
    tabs.push(entry);
    const idx = tabs.length - 1;
    select(idx);
    return idx;
  }

  const findTab = (path) => tabs.findIndex(t => t.path === path);

  /* ---------------- 宿主目录外部变更 + 会话持久化 ---------------- */
  const watch = createFsWatch({
    getRoot, tabs, activeTab, view, renderTabs, refreshStatus, onFsChange: onExternalFsChange,
  });
  const startWatch = () => watch.start();

  /** 会话还原：上次的项目目录 / 标签 / 命令历史（文件已不存在则静默跳过） */
  async function restore() {
    try {
      const raw = await vfs.read(SESSION_PATH);
      const sess = JSON.parse(raw);
      if (!sess || typeof sess !== 'object') return;
      if (Array.isArray(sess.cmds) && sess.cmds.length) {
        setHistory?.(sess.cmds);
      }
      if (typeof sess.root === 'string' && vfs.exists(sess.root)) { setRoot(sess.root); onRootChanged?.(); }
      if (Array.isArray(sess.tabs) && sess.tabs.length) {
        for (const p of sess.tabs.slice(0, 12)) {
          if (tabs.some(t => t.path === p)) continue;
          await openFile(p).catch(() => { });
        }
        if (sess.active) {
          const idx = tabs.findIndex(t => t.path === sess.active);
          if (idx >= 0) select(idx);
        }
        schedulePersist();
      }
    } catch { /* 首次无会话文件 */ }
  }

  function destroy() {
    clearTimeout(hlTimer);
    if (statusRaf) { try { (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout)(statusRaf); } catch { /* ignore */ } statusRaf = 0; }
    clearTimeout(persistTimer);
    watch.stop();
  }

  return {
    tabs,
    get active() { return active; },
    tabAt, activeTab, findTab, addTab,
    openFile, select, closeTab, closeOthers,
    reloadActive, saveActive, saveAll, reopenClosed, gotoLine, gotoLinePrompt,
    setDoc, spliceDoc, onEdit, resolveIncoming,
    renderTabs, refreshStatus, scheduleRefreshStatus, schedulePersist, startWatch, restore, destroy,
  };
}
