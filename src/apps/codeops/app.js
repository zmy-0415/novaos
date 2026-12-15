import ai from './ai.js';
/* NovaOS 应用：批量查找替换 —— 跨文件查找替换（试运行/diff 预览/历史回滚）+ TODO 扫描 + 代码统计
 * 纯逻辑在 lib/（node 可测）：engine/diff/stats 算法、report 结果口径与文案、panes 页签渲染、diffview 命中明细。
 * 本文件只做 setup：状态、布局装配、扫描编排（分批异步 + 进度 + 取消）与引擎调用。
 */
import { ipc } from '../../system/sdk/bus.js';
import { el, escapeHtml, dirname } from '../../system/sdk/dom.js';
import { openPath } from '../../system/sdk/fileops.js';
import { vfs } from '../../system/sdk/fs.js';
import { history } from '../../system/sdk/history.js';
import { icon } from '../../system/sdk/icons.js';
import { modal } from '../../system/sdk/modal.js';
import { settings } from '../../system/sdk/settings.js';
import { useStyle } from '../../system/sdk/style.js';
import { wm } from '../../system/sdk/wm.js';
import { workspace } from '../../system/sdk/workspace.js';
import {
  LIMITS, DEFAULT_TODO_TAGS, normalizeScope, buildMatcher, expandReplacement,
  findHits, replaceIn, scanFiles, applyReplacements, undoBatch,
  buildTodoRegex, collectTodos,
} from './lib/engine.js';
import { extOf, classifyLines, checkFileHygiene } from './lib/stats.js';
import { replaceTotals, selectedResults, STATUS, NOTIFY } from './lib/report.js';
import { createScopeBar, createStatusBar, createReplacePane, createTodoPane, createStatsPane } from './lib/panes.js';

useStyle(import.meta.url);

/** 结果跳转：工作台已开 → 定位到行；否则走常规打开方式 */
function jumpToFile(path, line = 0, node = null) {
  const wins = wm.windowsOf('workbench');
  if (wins.length) { ipc.emit('workbench/open', { path, line }); wins[wins.length - 1].focus(); }
  else openPath(path, node);
}

const SCOPE_KEY = 'codeops.scope';
const PATTERN_KEY = 'codeops.pattern';
const EXCLUDE_DEFAULT = 'node_modules/**,.git/**,dist/**,build/**,*.min.js,*.min.css';

export default {
  ai,
  id: 'codeops',
  title: '批量查找替换',
  width: 1000, height: 660,
  resizable: true,

  setup(ctx) {
    const { win, args, notify } = ctx;
    win.body.classList.add('app-codeops');

    /* ---------------- 状态 ---------------- */
    const savedScope = settings.get(SCOPE_KEY, null) || {};
    const savedPattern = settings.get(PATTERN_KEY, null) || {};
    const state = {
      scope: normalizeScope({
        root: args?.dir || savedScope.root || '/home',
        includes: savedScope.includes ?? '',
        excludes: savedScope.excludes ?? EXCLUDE_DEFAULT,
        maxFileKB: savedScope.maxFileKB ?? Math.round(LIMITS.DEFAULT_MAX_BYTES / 1024),
        maxFiles: savedScope.maxFiles ?? LIMITS.DEFAULT_MAX_FILES,
        includeHidden: !!savedScope.includeHidden,
        skipBinary: savedScope.skipBinary !== false,
      }),
      maxFileKB: savedScope.maxFileKB ?? Math.round(LIMITS.DEFAULT_MAX_BYTES / 1024),
      tab: 'replace',
      scanning: false,
      cancel: false,
      replace: { results: [], summary: null, matcherError: '' },   // [{path,rel,node,oldContent,newContent,count,hits,truncated,changed,applied}]
      todos: { results: [], summary: null, counts: {} },
      stats: { files: [], summary: null },
      lastBatch: null,                                             // { files, since }
    };

    /* ---------------- 布局装配 ---------------- */
    const scopeBar = createScopeBar({ savedScope, state, defaultExcludes: EXCLUDE_DEFAULT, onPick: () => pickRoot() });
    const TABS = [['replace', '查找替换'], ['todo', 'TODO 扫描'], ['stats', '代码统计']];
    const tabBtns = TABS.map(([id, label]) =>
      el('button', { class: 'co-tab', text: label, onclick: () => switchTab(id) }));
    const tabBar = el('div', { class: 'co-tabs' }, ...tabBtns);

    const replacePane = createReplacePane({
      state, savedPattern,
      onScan: () => runReplaceScan(), onApply: () => applyAll(), onUndo: () => undoLast(), onJump: jumpToFile,
    });
    const todoPane = createTodoPane({ state, savedPattern, onScan: () => runTodoScan(), onJump: jumpToFile });
    const statsPane = createStatsPane({ state, onScan: () => runStats() });
    const paneEls = { replace: replacePane.root, todo: todoPane.root, stats: statsPane.root };

    const statusBar = createStatusBar({ onCancel: () => { state.cancel = true; statusBar.setStatus('正在取消…'); } });
    win.body.append(tabBar, scopeBar.root, el('div', { class: 'co-body' }, ...Object.values(paneEls)), statusBar.root);

    /* ---------------- 工具函数 ---------------- */
    function readScope() {
      state.scope = normalizeScope({
        root: scopeBar.rootInp.value.trim() || '/',
        includes: scopeBar.incInp.value,
        excludes: scopeBar.excInp.value,
        maxFileBytes: Math.max(1, Number(scopeBar.kbInp.value) || 512) * 1024,
        maxFiles: Math.max(1, Number(scopeBar.cntInp.value) || 3000),
        includeHidden: scopeBar.hiddenSw.value,
        skipBinary: scopeBar.binSw.value,
      });
      const host = state.scope.root === '/mnt' || state.scope.root.startsWith('/mnt/');
      scopeBar.hostHint.style.display = host ? '' : 'none';
      return state.scope;
    }

    function persist() {
      settings.set(SCOPE_KEY, {
        root: scopeBar.rootInp.value.trim(), includes: scopeBar.incInp.value, excludes: scopeBar.excInp.value,
        maxFileKB: scopeBar.kbInp.value, maxFiles: scopeBar.cntInp.value,
        includeHidden: scopeBar.hiddenSw.value, skipBinary: scopeBar.binSw.value,
      });
      settings.set(PATTERN_KEY, {
        search: replacePane.searchInp.value, replace: replacePane.replaceInp.value,
        regex: replacePane.optRegex.value, caseSensitive: replacePane.optCase.value,
        wholeWord: replacePane.optWord.value, multiline: replacePane.optMulti.value,
        todoTags: todoPane.tagsInp.value,
      });
    }

    function switchTab(id) {
      state.tab = id;
      tabBtns.forEach((b, i) => b.classList.toggle('on', TABS[i][0] === id));
      for (const [k, pane] of Object.entries(paneEls)) pane.classList.toggle('on', k === id);
    }

    /* 根目录选择：最近文件目录 + 挂载 + /home */
    async function pickRoot() {
      const recents = (await workspace.recent().catch(() => [])).map(r => dirname(r.path));
      const mountPaths = vfs.listMounts().map(m => m.vfsPath);
      const dirs = [...new Set([...mountPaths, ...recents, '/home', '/'])].slice(0, 24);
      modal.open((card, close) => {
        card.append(el('h3', { text: '选择扫描目录' }));
        const list = el('div', { class: 'co-pick' });
        for (const d of dirs) {
          list.append(el('button', {
            class: 'co-pick-row', html: `${icon('folder', 13)} <span class="mono">${escapeHtml(d)}</span>`,
            onclick: () => { scopeBar.rootInp.value = d; close(d); },
          }));
        }
        card.append(list, el('div', { class: 'modal-btns' },
          el('button', { class: 'btn', text: '取消', onclick: () => close(null) })));
      });
    }

    /* ---------------- 扫描骨架（分批异步 + 进度 + 取消） ---------------- */
    async function withScan(kind, onFile, done) {
      if (state.scanning) { modal.alert({ title: '请稍候', message: '当前已有扫描在进行，可先点「取消」。' }); return; }
      const scope = readScope();
      state.scanning = true;
      state.cancel = false;
      replacePane.scanBtn.disabled = todoPane.scanBtn.disabled = statsPane.scanBtn.disabled = true;
      statusBar.cancelBtn.style.display = '';
      statusBar.setProgress(0);
      statusBar.setStatus(STATUS.scanStart(kind, scope.root));
      const fs = { list: (p, o) => vfs.list(p, o), read: p => vfs.read(p) };
      const host = scope.root === '/mnt' || scope.root.startsWith('/mnt/');
      const t0 = Date.now();
      let seen = 0;
      const cap = scope.maxFiles;
      const summary = await scanFiles(scope, fs, {
        yieldEvery: host ? 50 : 200,
        onFile,
        onProgress: (s) => { seen = s.files + Object.values(s.skipped).reduce((a, b) => a + b, 0); statusBar.setProgress(Math.min(1, seen / Math.max(1, cap))); },
        shouldStop: () => state.cancel,
      });
      state.scanning = false;
      replacePane.scanBtn.disabled = todoPane.scanBtn.disabled = statsPane.scanBtn.disabled = false;
      statusBar.cancelBtn.style.display = 'none';
      statusBar.setProgress(summary.cancelled ? 0 : 1);
      persist();
      done(summary, Date.now() - t0);
    }

    /* ---------------- 页签 1：查找替换 ---------------- */
    async function runReplaceScan() {
      const q = replacePane.searchInp.value;
      if (!q.trim()) { replacePane.err.textContent = '请先填写搜索内容。'; return; }
      const built = buildMatcher({
        search: q, regex: replacePane.optRegex.value, caseSensitive: replacePane.optCase.value,
        wholeWord: replacePane.optWord.value, multiline: replacePane.optMulti.value,
      });
      if (!built.ok) { replacePane.err.textContent = built.error; return; }
      replacePane.err.textContent = '';
      const re = built.re;
      const replacement = expandReplacement(replacePane.replaceInp.value, { regex: replacePane.optRegex.value });
      state.replace = { results: [], summary: null, matcherError: '' };
      await withScan('扫描替换命中', async (f) => {
        const { hits, truncated } = findHits(f.content, re);
        if (!hits.length) return;
        const r = replaceIn(f.content, re, replacement);
        state.replace.results.push({
          path: f.path, rel: f.rel, node: f.node, oldContent: f.content,
          newContent: r.newContent, count: r.count, hits, truncated: truncated || r.truncated,
          changed: r.changed, applied: false,
        });
        if (truncated) statusBar.setStatus(`注意：${f.rel} 命中超过 ${LIMITS.MAX_HITS_PER_FILE} 处，已标记为不可自动应用。`);
      }, (summary, ms) => {
        state.replace.summary = summary;
        replacePane.render();
        statusBar.setStatus(STATUS.replaceDone(ms, state.replace.results, summary));
      });
    }

    async function applyAll() {
      const files = selectedResults(state.replace.results);
      if (!files.length) return;
      const total = replaceTotals(files).hits;
      const ok = await modal.confirm({
        title: '应用批量替换',
        message: `将修改 ${files.length} 个文件、共 ${total} 处替换。\n每个文件写入前会先记录旧版（来源「批量替换」），可一键撤销。\n确认继续？`,
        okText: '写入',
        danger: true,
      });
      if (!ok) return;
      const since = Date.now() - 1000;   // 容忍毫秒抖动：取"不早于 since"的版本
      const res = await applyReplacements(files, {
        record: (p, c, o) => history.record(p, c, o),
        write: (p, c) => vfs.write(p, c),
        source: '批量替换',
      });
      state.lastBatch = {
        files: files.filter(f => !res.failed.some(x => x.path === f.path)).map(f => ({ path: f.path, node: f.node, oldContent: f.oldContent })),
        since,
      };
      for (const f of files) if (!res.failed.some(x => x.path === f.path)) f.applied = true;
      replacePane.applyBtn.disabled = true;
      replacePane.undoBtn.style.display = res.applied ? '' : 'none';
      replacePane.renderState();
      notify.push(NOTIFY.applyDone(res));
      statusBar.setStatus(STATUS.applyDone(res));
    }

    async function undoLast() {
      const b = state.lastBatch;
      if (!b?.files?.length) return;
      const ok = await modal.confirm({
        title: '撤销本次批量替换',
        message: `将通过版本历史恢复 ${b.files.length} 个文件到替换前的内容（当前版本也会留档）。继续？`,
        okText: '撤销',
      });
      if (!ok) return;
      const res = await undoBatch(b.files, { history, since: b.since, source: '批量替换' });
      replacePane.undoBtn.style.display = 'none';
      state.lastBatch = null;
      notify.push(NOTIFY.undoDone(res));
      statusBar.setStatus(STATUS.undoDone(res));
      state.replace = { results: [], summary: null, matcherError: '' };
      replacePane.showUndone();
    }

    /* ---------------- 页签 2：TODO 扫描 ---------------- */
    async function runTodoScan() {
      const tags = String(todoPane.tagsInp.value || '').split(/[,，]/).map(s => s.trim().toUpperCase()).filter(Boolean);
      const rx = buildTodoRegex(tags.length ? tags : DEFAULT_TODO_TAGS);
      if (!rx) { todoPane.setMessage('关键字无效。'); return; }
      state.todos = { results: [], summary: null, counts: {} };
      await withScan('扫描 TODO', async (f) => {
        const hits = collectTodos(f.content, rx);
        if (hits.length) {
          state.todos.results.push({ path: f.path, rel: f.rel, node: f.node, todos: hits });
          for (const h of hits) state.todos.counts[h.tag] = (state.todos.counts[h.tag] || 0) + 1;
        }
      }, (summary, ms) => {
        state.todos.summary = summary;
        todoPane.render();
        statusBar.setStatus(STATUS.todoDone(ms, state.todos.results, summary));
      });
    }

    /* ---------------- 页签 3：代码统计 ---------------- */
    async function runStats() {
      state.stats = { files: [], summary: null };
      await withScan('统计', async (f) => {
        const ext = extOf(f.path);
        const cls = classifyLines(f.content, ext);
        state.stats.files.push({ path: f.path, ext, bytes: f.size, lines: cls.total, code: cls.code, comment: cls.comment, blank: cls.blank });
        /* 卫生问题即时归组，不留正文，避免大目录吃内存 */
        const issues = checkFileHygiene(f.path, f.content);
        if (issues.length) (state.stats.hygiene = state.stats.hygiene || []).push({ path: f.path, issues });
      }, (summary, ms) => {
        state.stats.summary = summary;
        statsPane.render();
        statusBar.setStatus(STATUS.statsDone(ms, summary));
      });
    }

    /* ---------------- 生命周期 ---------------- */
    switchTab('replace');
    if (state.scope.root.startsWith('/mnt')) scopeBar.hostHint.style.display = '';
    const offLayout = win.on('layout', () => { /* 弹性布局由 CSS 承担；保留订阅以便未来按尺寸重排 */ });
    /* Ctrl/Cmd+Enter：按当前页签触发扫描 */
    const onKey = (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        if (state.tab === 'replace') runReplaceScan();
        else if (state.tab === 'todo') runTodoScan();
        else runStats();
      }
    };
    win.body.addEventListener('keydown', onKey);

    return {
      destroy() {
        state.cancel = true;      // 终止进行中的扫描
        offLayout();
        win.body.removeEventListener('keydown', onKey);
      },
    };
  },
};
