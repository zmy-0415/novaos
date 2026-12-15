import ai from './ai.js';
/* NovaOS 应用：文本编辑器 —— 多标签 / 会话恢复 / 行号 / 语法高亮 / 查找替换 / AI
 * 标签会话在 lib/session.js，AI 能力在 lib/ai.js，app.js 只负责装配与交互。
 */
import { el, basename } from '../../system/sdk/dom.js';
import { fmtTime } from '../../system/sdk/env.js';
import { pickFile as pickTextFile } from '../../system/sdk/filepicker.js';
import { vfs } from '../../system/sdk/fs.js';
import { history } from '../../system/sdk/history.js';
import { icon } from '../../system/sdk/icons.js';
import { showMenu } from '../../system/sdk/menu.js';
import { modal } from '../../system/sdk/modal.js';
import { notify } from '../../system/sdk/notify.js';
import { processMgr } from '../../system/sdk/process.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';
import { highlight, langOf, langLabel } from './highlight.js';
import { createEditorAi } from './lib/ai.js';
import { askUnsaved } from './lib/dialog.js';
import { serializeSession, parseSession, isDirtyTab, MAX_TABS } from './lib/session.js';
import { updateTabIndicator, createTypingScheduler } from './lib/perf.js';
export { lineDiff } from './lib/diff.js';
useStyle(import.meta.url);
const SESSION_PATH = '/system/editor.json';
const SESSION_DELAY = 650;
export default {
  ai,
  id: 'editor',
  title: '文本编辑器',
  width: 820, height: 580,
  setup(ctx) {
    const { win, args } = ctx;
    let tabs = [];
    let activeId = 0;
    let idSeq = 0, untitledSeq = 0;
    let lang = langOf('');
    let sessionTimer = 0, sessionReady = false;
    let gutterLines = -1;
    /* 多个编辑器窗口共用一份 /system/editor.json：只让最早的那个窗口持有会话，
       否则后开的窗口会恢复出重复标签，并把前一个窗口的草稿覆盖掉 */
    const ownsSession = ![...processMgr.procs.values()].some(p => p.appId === 'editor' && p.pid !== ctx.pid);
    const curTab = () => tabs.find(t => t.id === activeId) || tabs[0] || null;
    /* ---------- DOM ---------- */
    win.body.classList.add('app-editor');
    const tabsEl = el('div', { class: 'ed-tabs' });
    const btnAddTab = el('button', { class: 'ed-tab-add', type: 'button', title: '新建标签页', html: icon('plus', 13) });
    const gutter = el('div', { class: 'ed-gutter mono' });
    const area = el('textarea', { class: 'ed-area mono', spellcheck: 'false', placeholder: '开始输入…' });
    area.setAttribute('wrap', 'off');
    const hl = el('pre', { class: 'ed-hl mono', 'aria-hidden': 'true' });
    const btnNew = el('button', { class: 'ed-btn', title: '新建标签页', html: icon('file', 15) });
    const btnOpen = el('button', { class: 'ed-btn', title: '打开', html: icon('folder', 15) });
    const btnSave = el('button', { class: 'ed-btn', title: '保存 (Ctrl+S)', html: icon('save', 15) });
    const btnSaveAs = el('button', { class: 'ed-btn ed-wide', text: '另存为' });
    const btnFind = el('button', { class: 'ed-btn ed-wide', text: '查找' });
    const btnGoto = el('button', { class: 'ed-btn ed-wide', text: '转到行' });
    const toolbar = el('div', { class: 'ed-toolbar' }, btnNew, btnOpen, btnSave, btnSaveAs, btnFind, btnGoto,
      el('span', { class: 'grow' }));
    const findInput = el('input', { class: 'input', placeholder: '查找', style: { width: '150px' } });
    const repInput = el('input', { class: 'input', placeholder: '替换为', style: { width: '150px' } });
    const findCount = el('span', { class: 'hint ed-find-count', text: '' });
    const findBar = el('div', { class: 'ed-find', hidden: true },
      findInput, repInput, findCount,
      el('button', { class: 'btn', text: '下一个', onclick: findNext }),
      el('button', { class: 'btn', text: '替换', onclick: replaceOne }),
      el('button', { class: 'btn', text: '全部替换', onclick: replaceAll }),
      el('button', {
        class: 'btn', title: '关闭 (Esc)', html: icon('chrome-close', 10),
        onclick: () => { findBar.hidden = true; area.focus(); },
      }),
    );
    const status = el('div', { class: 'ed-status' });
    win.body.append(tabsEl, toolbar, findBar, el('div', { class: 'ed-body' }, gutter, hl, area), status);
    /* ---------- 标签模型 ---------- */
    function makeTab(init = {}) {
      const path = init.path || null;
      return {
        id: ++idSeq,
        path,
        value: String(init.value ?? ''),
        saved: String(init.saved ?? init.value ?? ''),
        selStart: Number(init.selStart) || 0,
        selEnd: Number(init.selEnd) || 0,
        scrollTop: Number(init.scrollTop) || 0,
        untitled: path ? 0 : (init.untitled || ++untitledSeq),
      };
    }
    function addTab(init = {}) {
      if (tabs.length >= MAX_TABS) {
        notify.push({ title: '文本编辑器', body: `最多同时打开 ${MAX_TABS} 个标签`, icon: 'info', source: '文本编辑器' });
        return null;
      }
      const t = makeTab(init);
      tabs.push(t);
      return t;
    }
    function tabName(t) {
      if (!t) return '未命名';
      if (t.path) return basename(t.path);
      return t.untitled ? `未命名 ${t.untitled}` : '未命名';
    }
    function saveViewState() {
      const t = curTab();
      if (!t) return;
      t.value = area.value;
      t.selStart = area.selectionStart || 0;
      t.selEnd = area.selectionEnd || 0;
      t.scrollTop = area.scrollTop || 0;
    }
    /* ---------- 渲染 ---------- */
    function renderTabs() {
      tabsEl.innerHTML = '';
      for (const t of tabs) {
        const dirty = isDirtyTab(t);
        const tab = el('div', {
          class: 'ed-tab' + (t.id === activeId ? ' on' : ''), title: t.path || tabName(t),
          onclick: () => switchTab(t.id),
        },
        el('span', { class: 'ed-tab-name', text: tabName(t) }),
        dirty ? el('span', { class: 'ed-tab-dot', text: '●', title: '未保存' }) : null,
        el('button', {
          class: 'ed-tab-x', type: 'button', title: '关闭标签',
          html: icon('chrome-close', 9),
          onclick: (e) => { e?.stopPropagation?.(); closeTab(t.id); },
        }));
        tabsEl.append(tab);
      }
      tabsEl.append(btnAddTab);
    }
    function syncTitle() {
      const t = curTab();
      win.setTitle(`${t && isDirtyTab(t) ? '• ' : ''}${t ? tabName(t) : '未命名'} - 文本编辑器`);
    }
    function updateGutter() {
      const n = area.value.split('\n').length;
      if (n !== gutterLines) {
        gutterLines = n;
        gutter.innerHTML = Array.from({ length: n }, (_, i) => `<div>${i + 1}</div>`).join('');
      }
      gutter.scrollTop = area.scrollTop;
    }
    function renderHl() {
      hl.innerHTML = highlight(area.value, lang) + '\n';
      hl.scrollTop = area.scrollTop;
      hl.scrollLeft = area.scrollLeft;
      win.body.classList.remove('ed-typing');
    }
    function updateStatus() {
      const t = curTab();
      const pos = area.value.slice(0, area.selectionStart);
      const ln = pos.split('\n').length;
      const col = pos.length - pos.lastIndexOf('\n');
      const st = t?.path ? (vfs.stat(t.path)?.modified || Date.now()) : 0;
      status.innerHTML = '';
      status.append(
        el('span', { text: `Ln ${ln}, Col ${col}` }),
        el('span', { text: `${area.value.length} 字符 / ${area.value.split('\n').length} 行` }),
        el('span', { class: 'ed-lang', text: langLabel(lang) }),
        t?.path
          ? el('span', { class: 'ed-path', title: t.path, text: `${t.path} · ${fmtTime(st)}` })
          : el('span', { class: 'ed-path', text: '未保存' }),
      );
    }
    function applyActive(restoreView = true) {
      const t = curTab();
      if (!t) return;
      lang = langOf(t.path || '');
      area.value = t.value;
      if (restoreView) {
        try {
          const len = area.value.length;
          area.setSelectionRange(Math.min(t.selStart, len), Math.min(t.selEnd, len));
          area.scrollTop = t.scrollTop;
        } catch { /* 桩环境 */ }
      }
      gutter.scrollTop = area.scrollTop;
      hl.scrollTop = area.scrollTop;
      hl.scrollLeft = area.scrollLeft;
      renderTabs(); syncTitle(); updateGutter(); renderHl(); updateStatus();
    }
    const typing = createTypingScheduler({
      body: win.body, getLength: () => area.value.length,
      onPaint: () => { updateGutter(); updateStatus(); syncTitle(); },
      onHighlight: renderHl,
    });
    const bump = () => {
      const t = curTab();
      if (t) t.value = area.value;
      updateTabIndicator({ tabsEl, tabs, tab: t, isDirty: isDirtyTab, nameOf: tabName });
      typing.schedulePaint();
      typing.scheduleHighlight();
      scheduleSession();
    };
    area.addEventListener('input', bump);
    area.addEventListener('scroll', () => {
      gutter.scrollTop = area.scrollTop;
      hl.scrollTop = area.scrollTop;
      hl.scrollLeft = area.scrollLeft;
    });
    area.addEventListener('keyup', typing.schedulePaint);
    area.addEventListener('click', typing.schedulePaint);
    /* ---------- 标签操作 ---------- */
    function newBlankTab() {
      saveViewState();
      const t = addTab({ value: '', saved: '' });
      if (!t) return;
      activeId = t.id;
      applyActive(false);
      area.focus();
      scheduleSession();
    }
    function switchTab(id) {
      if (id === activeId) return;
      saveViewState();
      activeId = id;
      applyActive(true);
      area.focus();
      scheduleSession();
    }
    async function openFile(p) {
      saveViewState();
      const existing = tabs.find(t => t.path === p);
      if (existing) { switchTab(existing.id); return; }
      let text;
      try { text = await vfs.read(p); }
      catch (e) { modal.alert({ title: '打开失败', message: e.message }); return; }
      const blank = tabs.length === 1 && !tabs[0].path && !tabs[0].value && !tabs[0].saved;
      if (blank) {
        const t = tabs[0];
        t.path = p; t.value = text; t.saved = text; t.selStart = 0; t.selEnd = 0; t.scrollTop = 0; t.untitled = 0;
        activeId = t.id;
      } else {
        const t = addTab({ path: p, value: text, saved: text });
        if (!t) return;
        activeId = t.id;
      }
      applyActive(false);
      area.focus();
      scheduleSession();
    }
    async function closeTab(id) {
      const t = tabs.find(x => x.id === id);
      if (!t) return;
      if (isDirtyTab(t)) {
        const action = await askUnsaved('关闭标签', `“${tabName(t)}”有未保存的修改。`);
        if (action === 'cancel') return;
        if (action === 'save' && !(await saveTab(t))) return;
      }
      const idx = tabs.findIndex(x => x.id === id);
      tabs.splice(idx, 1);
      if (!tabs.length) {
        const blankTab = addTab({ value: '', saved: '' });
        activeId = blankTab.id;
        applyActive(false);
      } else if (activeId === id) {
        activeId = tabs[Math.min(idx, tabs.length - 1)].id;
        applyActive(true);
      } else {
        renderTabs(); syncTitle(); updateStatus();
      }
      scheduleSession();
    }
    /* ---------- 会话持久化 ---------- */
    function scheduleSession() {
      if (!ownsSession || !sessionReady) return;
      clearTimeout(sessionTimer);
      /* 大量未保存内容写 IndexedDB 时稍微延后，避免每个输入停顿都触发重序列化 */
      let dirtySize = 0;
      for (const t of tabs) if (isDirtyTab(t)) dirtySize += t.value.length + t.saved.length;
      const delay = dirtySize > 200000 ? 1500 : dirtySize > 60000 ? 1000 : SESSION_DELAY;
      sessionTimer = setTimeout(() => persistSession(), delay);
    }
    function persistSession(opts = {}) {
      if (!ownsSession || !sessionReady) return;
      clearTimeout(sessionTimer);
      saveViewState();
      const activeIndex = Math.max(0, tabs.findIndex(t => t.id === activeId));
      const data = serializeSession(tabs, activeIndex, { includeDirty: opts.includeDirty !== false });
      try { vfs.write(SESSION_PATH, JSON.stringify(data)).catch(() => { }); } catch { /* 桩环境 */ }
    }
    async function restoreSession() {
      let sess;
      try { sess = parseSession(await vfs.read(SESSION_PATH)); } catch { return false; }
      if (!sess.tabs.length) return false;
      if (tabs.length !== 1 || tabs[0].path || tabs[0].value || tabs[0].saved) return false;
      const restored = [];
      for (const entry of sess.tabs) {
        let value = entry.value;
        if (value == null && entry.path) {
          try { value = await vfs.read(entry.path); } catch { continue; }
        }
        if (value == null) continue;
        const t = makeTab({
          path: entry.path, value,
          saved: entry.saved != null ? entry.saved : value,
          selStart: entry.selStart, selEnd: entry.selEnd, scrollTop: entry.scrollTop,
        });
        restored.push(t);
      }
      if (!restored.length) return false;
      tabs = restored;
      activeId = restored[Math.min(sess.active, restored.length - 1)].id;
      applyActive(true);
      return true;
    }
    /* ---------- AI ---------- */
    const aiCtl = createEditorAi({ area, getPath: () => curTab()?.path || null, bump });
    area.addEventListener('contextmenu', e => {
      e.preventDefault();
      const hasSel = area.value.slice(area.selectionStart, area.selectionEnd).length > 0;
      showMenu(e.clientX, e.clientY, [
        { label: '剪切', icon: 'scissors', shortcut: 'Ctrl+X', disabled: !hasSel, action: async () => {
          try { await navigator.clipboard.writeText(area.value.slice(area.selectionStart, area.selectionEnd)); } catch { /* 忽略 */ }
          area.setRangeText('', area.selectionStart, area.selectionEnd, 'end');
          bump();
        } },
        { label: '复制', icon: 'copy', shortcut: 'Ctrl+C', disabled: !hasSel, action: async () => {
          try { await navigator.clipboard.writeText(area.value.slice(area.selectionStart, area.selectionEnd)); } catch { /* 忽略 */ }
        } },
        { label: '粘贴', icon: 'clipboard', shortcut: 'Ctrl+V', action: async () => {
          try {
            const t = await navigator.clipboard.readText();
            area.setRangeText(t, area.selectionStart, area.selectionEnd, 'end');
            bump();
          } catch { /* 忽略 */ }
        } },
        { label: '全选', icon: 'grid', shortcut: 'Ctrl+A', action: () => area.select() },
        { sep: true },
        { label: 'AI', icon: 'sparkle', submenu: aiCtl.menuItems(hasSel) },
      ]);
    });
    /* ---------- 文件操作 ---------- */
    async function saveTab(tab) {
      if (!tab) return false;
      if (tab.id === activeId) tab.value = area.value;
      if (!tab.path) return saveAsTab(tab);
      try {
        await vfs.write(tab.path, tab.value);
        await history.record(tab.path, tab.value);
        tab.saved = tab.value;
        if (tab.id === activeId) { renderTabs(); syncTitle(); updateStatus(); }
        scheduleSession();
        return true;
      } catch (e) { modal.alert({ title: '保存失败', message: e.message }); return false; }
    }
    async function saveAsTab(tab) {
      if (!tab) return false;
      tab.value = tab.id === activeId ? area.value : tab.value;
      const def = tab.path || `${users.homeOf()}/文档/${tab.path ? basename(tab.path) : '未命名'}.txt`;
      const p = await modal.prompt({ title: '另存为', label: '保存路径', value: def, okText: '保存' });
      if (!p) return false;
      try {
        await vfs.write(p, tab.value);
        await history.record(p, tab.value);
        tab.path = p; tab.saved = tab.value; tab.untitled = 0;
        if (tab.id === activeId) { lang = langOf(p); renderTabs(); syncTitle(); updateGutter(); renderHl(); updateStatus(); }
        else renderTabs();
        scheduleSession();
        return true;
      } catch (e) { modal.alert({ title: '保存失败', message: e.message }); return false; }
    }
    const saveActive = () => saveTab(curTab());
    const saveAsActive = () => saveAsTab(curTab());
    async function pickFile() {
      return pickTextFile({
        title: '打开文件',
        accept: ['text/', 'txt', 'md', 'markdown', 'json', 'js', 'mjs', 'css', 'html', 'htm', 'csv', 'log', 'ini', 'xml', 'yml', 'yaml'],
        startDir: `${users.homeOf()}/文档`,
      });
    }
    /* ---------- 查找替换 ---------- */
    function countMatches() {
      const q = findInput.value;
      if (!q) { findCount.textContent = ''; return 0; }
      let n = 0, from = 0;
      for (;;) {
        const at = area.value.indexOf(q, from);
        if (at < 0) break;
        n++; from = at + Math.max(1, q.length);
      }
      findCount.textContent = n ? `${n} 处` : '无匹配';
      return n;
    }
    function findNext() {
      const q = findInput.value;
      countMatches();
      if (!q) return;
      const start = area.selectionEnd;
      let idx = area.value.indexOf(q, start);
      if (idx < 0) idx = area.value.indexOf(q);
      if (idx < 0) return;
      area.focus();
      area.setSelectionRange(idx, idx + q.length);
      const lineH = 21;
      area.scrollTop = Math.max(0, area.value.slice(0, idx).split('\n').length - 5) * lineH;
    }
    function replaceOne() {
      const q = findInput.value, r = repInput.value;
      if (!q) return;
      if (area.value.slice(area.selectionStart, area.selectionEnd) === q) {
        area.setRangeText(r, area.selectionStart, area.selectionEnd, 'end');
        bump();
      }
      findNext();
    }
    function replaceAll() {
      const q = findInput.value, r = repInput.value;
      if (!q) return;
      area.value = area.value.split(q).join(r);
      bump();
      countMatches();
    }
    for (const inp of [findInput, repInput]) {
      inp.addEventListener('input', countMatches);
      inp.addEventListener('keydown', e => {
        if (e.key === 'Enter') { findNext(); return; }
        if (e.key === 'Escape') { findBar.hidden = true; area.focus(); }
      });
    }
    /* ---------- 转到行 ---------- */
    async function gotoLinePrompt() {
      const v = await modal.prompt({ title: '转到行', label: '行号', value: '1' });
      const n = parseInt(v, 10);
      if (!Number.isFinite(n) || n < 1) return;
      const lines = area.value.split('\n');
      const line = Math.min(n, lines.length);
      let pos = 0;
      for (let i = 1; i < line; i++) pos += lines[i - 1].length + 1;
      area.focus();
      area.setSelectionRange(pos, pos);
      area.scrollTop = Math.max(0, (line - 1) * 21 - area.clientHeight / 3);
      gutter.scrollTop = area.scrollTop;
      updateStatus();
    }
    /* ---------- 事件 ---------- */
    btnAddTab.addEventListener('click', newBlankTab);
    btnNew.addEventListener('click', newBlankTab);
    btnOpen.addEventListener('click', async () => { const p = await pickFile(); if (p) openFile(p); });
    btnSave.addEventListener('click', saveActive);
    btnSaveAs.addEventListener('click', saveAsActive);
    btnFind.addEventListener('click', () => { findBar.hidden = !findBar.hidden; if (!findBar.hidden) findInput.focus(); });
    btnGoto.addEventListener('click', gotoLinePrompt);
    area.addEventListener('keydown', e => {
      const mod = e.ctrlKey || e.metaKey;
      const key = String(e.key).toLowerCase();
      if (mod && key === 's') { e.preventDefault(); if (e.shiftKey) saveAsActive(); else saveActive(); }
      else if (mod && key === 'f') { e.preventDefault(); findBar.hidden = false; findInput.focus(); }
      else if (mod && key === 'h') { e.preventDefault(); findBar.hidden = false; repInput.focus(); }
      else if (mod && key === 'g') { e.preventDefault(); gotoLinePrompt(); }
      else if (e.key === 'Tab') {
        e.preventDefault();
        area.setRangeText('    ', area.selectionStart, area.selectionEnd, 'end');
        bump();
      }
    });
    /* ---------- 初始化 ---------- */
    const initial = addTab({ value: '', saved: '' });
    activeId = initial.id;
    applyActive(false);
    if (args?.path) {
      sessionReady = ownsSession;
      openFile(args.path);
    } else if (ownsSession) {
      restoreSession().then(() => {
        sessionReady = true;
        persistSession();
      });
    }
    setTimeout(() => area.focus(), 120);
    return {
      destroy() {
        clearTimeout(sessionTimer);
        typing.cancel();
      },
      async onCloseRequest() {
        const dirty = tabs.filter(isDirtyTab);
        if (!dirty.length) {
          persistSession();
          return false;
        }
        const action = await askUnsaved('未保存的更改', `${dirty.length} 个标签有未保存的修改。`);
        if (action === 'cancel') return true;
        if (action === 'discard') {
          persistSession({ includeDirty: false });
          return false;
        }
        for (const t of dirty) {
          if (!(await saveTab(t))) return true;
        }
        persistSession();
        return false;
      },
      aiContext() { return aiCtl.context(); },
    };
  },
};