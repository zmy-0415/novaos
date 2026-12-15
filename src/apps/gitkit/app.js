import ai from './ai.js';
/* NovaOS 应用：Git 工作台 —— 在真实仓库上跑 git（经宿主桥接）+ npm 脚本流式执行
 *
 * 五个页签：变更 / 差异 / 日志 / 分支 / 任务。
 * 所有 git 调用都通过 hostfs 的 server 适配器在宿主执行，页面本身不碰文件系统。
 * 本文件只留布局、工具栏、setup 与路由，其余在 lib/：
 *   ops.js      —— 调用序列与错误处理（命令行构造 shell.js、解析 parse.js）
 *   views.js    —— 变更 / 差异 / 日志 / 分支视图装配
 *   taskpane.js —— 任务页签视图装配
 *   diffview.js —— unified diff 行模型（纯函数，node 可测）
 */
import { el, basename } from '../../system/sdk/dom.js';
import { vfs } from '../../system/sdk/fs.js';
import { hostfs } from '../../system/sdk/hostfs.js';
import { icon } from '../../system/sdk/icons.js';
import { modal } from '../../system/sdk/modal.js';
import { mounts } from '../../system/sdk/mounts.js';
import { settings } from '../../system/sdk/settings.js';
import { useStyle } from '../../system/sdk/style.js';
import {
  createGitClient, resolveRepo, detectRepo, readStatus, readLog, readBranches, readDiff,
  readShow, readMessage, readScripts, writeStage, runClean, runCommit, runCheckout,
  runBranchCreate, runBranchDelete, fetchCmdline, pushCmdline,
} from './lib/ops.js';
import { createChangesView, createDiffView, createLogView, createBranchView } from './lib/views.js';
import { createTasksView } from './lib/taskpane.js';
useStyle(import.meta.url);
const TABS = ['变更', '差异', '日志', '分支', '任务'];
const POLL_MS = 150;

export default {
  ai,
  id: 'gitkit', title: 'Git 工作台', width: 1060, height: 700,

  setup(ctx) {
    const { win } = ctx;
    /* 全部可变状态集中一处：视图与动作共享同一个引用 */
    const state = {
      info: null,               // hostfs.probe() 结果
      ad: null,                 // 宿主适配器
      plat: 'win32',            // 影响命令行 quoting
      repo: '',                 // 仓库根的本机绝对路径
      repoErr: '',
      status: null,             // parseStatus 结果
      logRows: [],
      branchRows: [],
      scripts: [],
      tab: '变更',
      busy: false,
      noJobApi: false,
      curJob: null,             // { id, cancel() }
      pollTimer: null,
      runHistory: [],           // { label, cmdline, code, ms, at }
    };
    /* 适配器与仓库在 boot / setRepo 之后才就绪，故用 getter 注入 */
    const client = createGitClient({
      getAdapter: () => state.ad,
      getRepo: () => state.repo,
      getPlatform: () => state.plat,
    });

    /* ---------------- 骨架 ---------------- */
    const bar = el('div', { class: 'gk-bar' });
    const tabsEl = el('div', { class: 'gk-tabs' });
    const panes = el('div', { class: 'gk-panes' });
    win.body.classList.add('app-gitkit');
    win.body.append(bar, tabsEl, panes);

    const repoInput = el('input', { class: 'input gk-repo', type: 'text', placeholder: '仓库路径，如 D:\\projects\\nova 或 /mnt/nova', value: settings.get('gitkit.lastRepo', '') });
    const mountPick = el('select', { class: 'input gk-pick', title: '从已挂载的本机目录中选择' });
    const btnRefresh = el('button', { class: 'btn', html: icon('refresh', 13) + ' 刷新', title: '重新读取状态 / 日志 / 分支' });
    const pill = el('span', { class: 'gk-pill', text: '检测宿主桥接…' });
    bar.append(
      el('span', { class: 'gk-bar-label', text: '仓库' }), repoInput, mountPick,
      btnRefresh, pill,
    );
    for (const name of TABS) tabsEl.append(el('button', { class: 'gk-tab', text: name, onclick: () => showTab(name) }));

    const offline = el('div', { class: 'gk-offline' });
    offline.append(
      el('div', { class: 'gk-offline-title', text: '未检测到宿主桥接' }),
      el('div', { class: 'hint', text: 'Git 工作台要在真实仓库上执行 git，需要由 start.ps1 启动 NovaOS（它同时提供 /host 接口）。直接双击打开 index.html 或用别的静态服务器托管时，这里不会工作。' }),
      el('button', { class: 'btn', text: '重新检测', onclick: () => boot() }),
    );

    /* 动作表：视图只认这里的回调，不直接碰 git / 状态 */
    const api = {
      setPill,
      stageAll, toggleStage, clean: doClean, commit: doCommit,
      openDiff, copyMessage, showCommit,
      reloadLog: loadLog, reloadBranches: loadBranches,
      checkout: checkoutRef, createBranch, switchBranch, deleteBranch,
      fetch: doFetch, push: doPush, run: runInTasks, stop: stopRun,
    };

    const views = {
      ch: createChangesView(api, tabsEl.children[0]),
      df: createDiffView(ctx, state, api),
      lg: createLogView(ctx, state, api),
      br: createBranchView(state, api),
      tk: createTasksView(api),
    };
    const paneEls = {
      '变更': views.ch.pane, '差异': views.df.pane, '日志': views.lg.pane,
      '分支': views.br.pane, '任务': views.tk.pane,
    };
    for (const name of TABS) {
      paneEls[name].style.display = 'none';
      panes.append(paneEls[name]);
    }

    /* ---------------- 页签路由与状态 ---------------- */
    function showTab(name) {
      state.tab = name;
      for (const b of tabsEl.children) b.classList.toggle('on', b.textContent === name);
      for (const k of Object.keys(paneEls)) paneEls[k].style.display = (k === name ? '' : 'none');
      if (name === '日志' && !state.logRows.length && state.repo) loadLog();
      if (name === '分支' && !state.branchRows.length && state.repo) loadBranches();
      if (name === '任务' && !state.scripts.length && state.repo) loadScripts();
    }

    function setPill(text, kind = '') {
      pill.className = 'gk-pill' + (kind ? ' ' + kind : '');
      pill.textContent = text;
    }

    async function withBusy(fn) {
      if (state.busy) return;
      state.busy = true;
      bar.classList.add('is-busy');
      try { await fn(); }
      catch (e) { setPill(String(e?.message || e), 'bad'); }
      finally { state.busy = false; bar.classList.remove('is-busy'); }
    }

    function notify(title, body) {
      try { ctx.notify.push({ title, body, source: 'Git 工作台' }); } catch { /* 忽略 */ }
    }

    /* ---------------- 仓库定位 ---------------- */
    async function setRepo(input) {
      const host = await resolveRepo(input, {
        adapter: state.ad,
        hostPathOf: (p) => vfs.hostPathOf(p),
        exists: (p) => vfs.exists(p),
      });
      state.repo = await detectRepo(state.ad, state.plat, host);
      state.repoErr = '';
      settings.set('gitkit.lastRepo', state.repo);
      const rec = [state.repo, ...(settings.get('gitkit.recent', []) || [])].filter((v, i, a) => v && a.indexOf(v) === i).slice(0, 8);
      settings.set('gitkit.recent', rec);
      repoInput.value = state.repo;
      views.df.reset(); views.lg.reset();
      await refreshAll();
    }

    function fillMountPick() {
      mountPick.innerHTML = '';
      const list = mounts.list();
      /* 没有挂载目录时不要只留一个空占位符（用户会以为下拉框坏了） */
      mountPick.append(el('option', { value: '', text: list.length ? '已挂载目录…' : '未挂载本机目录（设置 → 系统 → 本机目录）' }));
      for (const m of list) {
        mountPick.append(el('option', { value: m.hostPath || m.vfsPath, text: `${m.vfsPath}${m.hostPath ? ' → ' + m.hostPath : ''}` }));
      }
      for (const r of settings.get('gitkit.recent', []) || []) {
        if (![...mountPick.options].some(o => o.value === r)) mountPick.append(el('option', { value: r, text: `最近：${r}` }));
      }
    }

    /* ---------------- 变更：暂存 / 清理 / 提交 ---------------- */
    async function loadStatus() {
      if (!state.repo) return;
      state.status = await readStatus(client);
      views.ch.render(state.status);
    }

    async function stagePaths(toStaged) {
      const targets = state.status ? state.status.entries.filter(e => toStaged ? !e.staged : e.staged) : [];
      if (!targets.length) { setPill(toStaged ? '没有需要暂存的文件' : '暂存区是空的'); return 0; }
      await writeStage(client, targets.map(e => e.path), toStaged, { timeoutMs: 60000 });
      await loadStatus();
      setPill(toStaged ? `已暂存 ${targets.length} 个文件` : `已取消 ${targets.length} 个文件`, 'ok');
      return targets.length;
    }

    async function stageAll(toStaged) {
      if (state.busy) return stagePaths(toStaged);
      await withBusy(() => stagePaths(toStaged));
    }

    /** 单个文件的勾选框：与批量暂存分开，沿用默认超时 */
    function toggleStage(e) {
      return withBusy(async () => {
        await writeStage(client, [e.path], !e.staged);
        await loadStatus();
      });
    }

    async function doClean() {
      const un = state.status ? state.status.entries.filter(e => e.untracked) : [];
      if (!un.length) return setPill('没有未跟踪文件');
      const ok = await modal.confirm({
        title: '清理未跟踪文件',
        message: `将永久删除 ${un.length} 个未跟踪文件/目录（git clean -fd），不进回收站、不可撤销。\n\n${un.slice(0, 12).map(e => e.path).join('\n')}${un.length > 12 ? '\n…' : ''}`,
        okText: '确认删除', danger: true,
      });
      if (!ok) return;
      await withBusy(async () => {
        const r = await runClean(client);
        await loadStatus();
        setPill(r.code === 0 ? '未跟踪文件已清理' : (r.stderr || '清理失败').trim(), r.code === 0 ? 'ok' : 'bad');
      });
    }

    async function doCommit(all) {
      const msg = views.ch.message();
      if (!msg) return modal.alert({ title: '提交', message: '请先写提交消息。' });
      if (all) await stageAll(true);
      const staged = state.status ? state.status.entries.filter(e => e.staged) : [];
      if (!staged.length) return setPill('暂存区为空，没有可提交的内容', 'bad');
      const ok = await modal.confirm({
        title: '确认提交',
        message: `提交 ${staged.length} 个文件到 ${state.status.detached ? '游离 HEAD' : '分支 ' + (state.status.branch || '?')}：\n\n${msg}`,
        okText: '提交',
      });
      if (!ok) return;
      await withBusy(async () => {
        const r = await runCommit(state.ad, state.plat, state.repo, msg);
        if (r.code !== 0) { modal.alert({ title: '提交失败', message: (r.stderr || r.stdout || String(r.code)).trim() }); return; }
        views.ch.clearMessage();
        notify('提交完成', msg.split('\n')[0].slice(0, 60));
        await loadStatus();
        state.logRows = []; if (state.tab === '日志') loadLog();
        setPill('提交成功', 'ok');
        /* 提交后自动跑测试（任务页签配置；留空关闭） */
        const pc = String(settings.get('gitkit.postCommitTest', '') || '').trim();
        if (pc) runInTasks(pc, '提交后自动测试').catch(() => { });
      });
    }

    /* ---------------- 差异 ---------------- */
    async function openDiff(path, cached = false) {
      if (!path) return;
      views.df.select(path, cached);
      showTab('差异');
      views.df.clear();
      await withBusy(async () => {
        views.df.setText(await readDiff(client, path, cached));
      });
    }

    /* ---------------- 日志 ---------------- */
    async function fetchLog() {
      if (!state.repo) return;
      state.logRows = await readLog(client, views.lg.count());
      views.lg.render();
    }

    /* withBusy 不可重入：已在忙时直接跑，避免刷新被静默跳过 */
    async function loadLog() {
      if (state.busy) return fetchLog();
      await withBusy(fetchLog);
    }

    async function showCommit(r) {
      views.lg.select(r.sha);
      views.lg.loading();
      await withBusy(async () => {
        views.lg.renderDetail(await readShow(client, r.sha), r);
      });
    }

    async function copyMessage(sha) {
      const msg = await readMessage(client, sha);
      await ctx.clipboard.writeText(msg);
      setPill('提交消息已复制', 'ok');
    }

    async function checkoutRef(ref) {
      const dirty = state.status && state.status.entries.length;
      const ok = await modal.confirm({
        title: '检出提交',
        message: `git checkout ${ref}\n\n当前有 ${state.status ? state.status.entries.length : 0} 个未提交改动${dirty ? '，检出可能失败或把改动带到游离 HEAD' : ''}。确认继续？`,
        okText: '检出', danger: !!dirty,
      });
      if (!ok) return;
      await withBusy(async () => {
        const r = await runCheckout(client, ref);
        setPill(r.code === 0 ? `已检出 ${ref}` : (r.stderr || '检出失败').trim(), r.code === 0 ? 'ok' : 'bad');
        await afterMutate();
      });
    }

    async function createBranch(from) {
      const name = await modal.prompt({ title: '新建分支', label: `基于 ${from} 的分支名`, placeholder: 'feature/xxx' });
      if (!name) return;
      await withBusy(async () => {
        const r = await runBranchCreate(client, name.trim(), from);
        if (r.code !== 0) return setPill((r.stderr || '建分支失败').trim(), 'bad');
        const c = await runCheckout(client, name.trim(), { timeoutMs: 30000 });
        setPill(c.code === 0 ? `已创建并切换到 ${name.trim()}` : `分支已建，切换失败：${(c.stderr || '').trim()}`, c.code === 0 ? 'ok' : 'bad');
        await afterMutate();
      });
    }

    /* ---------------- 分支 ---------------- */
    async function fetchBranches() {
      if (!state.repo) return;
      state.branchRows = await readBranches(client);
      views.br.render();
    }

    async function loadBranches() {
      if (state.busy) return fetchBranches();
      await withBusy(fetchBranches);
    }

    async function switchBranch(name) {
      const ok = await modal.confirm({ title: '切换分支', message: `git checkout ${name}\n\n未提交的改动会被带到目标分支（若有冲突 git 会拒绝）。` });
      if (!ok) return;
      await withBusy(async () => {
        const r = await runCheckout(client, name);
        setPill(r.code === 0 ? `已切换到 ${name}` : (r.stderr || '切换失败').trim(), r.code === 0 ? 'ok' : 'bad');
        await afterMutate();
      });
    }

    async function deleteBranch(b) {
      const ok = await modal.confirm({ title: '删除分支', message: `git branch -d ${b.name}\n\n分支上有未合并的提交时 git 会拒绝删除。`, okText: '删除', danger: true });
      if (!ok) return;
      await withBusy(async () => {
        const r = await runBranchDelete(client, b.name);
        setPill(r.code === 0 ? `已删除 ${b.name}` : (r.stderr || '删除失败').trim(), r.code === 0 ? 'ok' : 'bad');
        await loadBranches();
      });
    }

    /** 任何会改变 HEAD / 工作区的操作之后：清缓存并重读当前页签 */
    async function afterMutate() {
      state.logRows = []; state.branchRows = [];
      await loadStatus().catch(() => { });
      if (state.tab === '日志') await loadLog();
      if (state.tab === '分支') await loadBranches();
    }

    /* ---------------- 任务：脚本流式执行 ---------------- */
    async function loadScripts() {
      const r = await readScripts(state.ad, state.repo);
      if (r.ok) state.scripts = r.scripts;
      views.tk.renderScripts(r);
    }

    function doFetch() {
      return runInTasks(fetchCmdline(state.plat), 'git fetch');
    }

    function doPush() {
      return runInTasks(pushCmdline(state.plat), 'git push');
    }

    function stopRun() {
      if (state.curJob) state.curJob.cancel(); else setPill('没有正在运行的任务');
    }

    async function runInTasks(cmdline, label) {
      if (!state.repo) return setPill('先选择仓库');
      if (state.curJob) return setPill('已有任务在跑，先中止', 'bad');
      showTab('任务');
      views.tk.line(`$ ${cmdline}`, 'is-cmd');
      const started = Date.now();
      views.tk.setStopEnabled(true);
      let cancelled = false;
      let jobId = null;
      if (!state.noJobApi) {
        try { jobId = await state.ad.startJob(cmdline, { cwd: state.repo, timeoutMs: 600000 }); }
        catch (e) {
          const msg = String(e?.message || e);
          if (/404|未知桥接端点|not found/i.test(msg)) { state.noJobApi = true; views.tk.line('（本机 start.ps1 不支持流式任务，改用一次性执行：无法中途看到输出，也无法中止）', 'is-warn'); }
          else { views.tk.line('启动失败：' + msg, 'is-err'); views.tk.setStopEnabled(false); return; }
        }
      }
      if (jobId) {
        state.curJob = { id: jobId, cancel: () => { cancelled = true; state.ad.cancelJob(jobId).catch(() => { }); } };
        return pumpJob(jobId, started, label, () => cancelled);
      }
      await withBusy(async () => {
        try {
          const r = await state.ad.exec(cmdline, { cwd: state.repo, timeoutMs: 600000 });
          if (r.stdout) for (const l of r.stdout.replace(/\r\n?/g, '\n').split('\n')) views.tk.line(l);
          if (r.stderr) for (const l of r.stderr.replace(/\r\n?/g, '\n').split('\n')) views.tk.line(l, 'is-err');
          finishRun(label, cmdline, r.timedOut ? 'timeout' : r.code, Date.now() - started);
        } catch (e) { views.tk.line('执行失败：' + (e?.message || e), 'is-err'); }
      });
    }

    function pumpJob(jobId, started, label, isCancelled) {
      return new Promise((resolve) => {
        const buf = { out: '', err: '' };
        const feed = (text, cls) => {
          const key = cls === 'is-err' ? 'err' : 'out';
          buf[key] += text;
          const parts = buf[key].split('\n');
          buf[key] = parts.pop();
          for (const p of parts) views.tk.line(p.replace(/\r$/, ''), cls);
        };
        const tick = async () => {
          let d = null;
          try { d = await state.ad.pollJob(jobId); }
          catch (e) {
            state.curJob = null; views.tk.setStopEnabled(false);
            views.tk.line('（任务已结束或已被回收：' + (e?.message || e) + '）', 'is-warn');
            finishRun(label, jobId, -1, Date.now() - started);
            return resolve();
          }
          if (d.out) feed(d.out, '');
          if (d.err) feed(d.err, 'is-err');
          if (d.done) {
            if (buf.out) views.tk.line(buf.out);
            if (buf.err) views.tk.line(buf.err, 'is-err');
            state.curJob = null; state.pollTimer = null;
            views.tk.setStopEnabled(false);
            views.tk.line(isCancelled() ? '^C 已中止' : d.timedOut ? '（超时已终止）' : `退出码 ${d.code}`, isCancelled() || d.timedOut || d.code ? 'is-warn' : 'is-ok');
            finishRun(label, jobId, isCancelled() ? 'abort' : d.timedOut ? 'timeout' : d.code, Date.now() - started);
            return resolve();
          }
          state.pollTimer = setTimeout(tick, POLL_MS);
        };
        tick();
      });
    }

    function finishRun(label, cmdline, code, ms) {
      state.runHistory.unshift({ label, cmdline, code, ms, at: Date.now() });
      if (state.runHistory.length > 20) state.runHistory.pop();
      const mark = (c) => c === 0 ? '✓' : c === 'abort' ? '中止' : '✗' + c;
      views.tk.setHistory('最近：' + state.runHistory.map(h => `${h.label} ${mark(h.code)} ${(h.ms / 1000).toFixed(1)}s`).join('  ·  '));
      if (/commit|merge|rebase|reset|checkout/.test(String(cmdline))) loadStatus().catch(() => { });
    }

    /* ---------------- 启动 ---------------- */
    async function refreshAll() {
      fillMountPick();
      if (!state.repo) return;
      await loadStatus();
      state.logRows = []; state.branchRows = []; state.scripts = [];
      if (state.tab === '日志') await loadLog();
      if (state.tab === '分支') await loadBranches();
      if (state.tab === '任务') await loadScripts();
      setPill(basename(state.repo) + ' · 就绪', 'ok');
    }

    async function boot() {
      win.setTitle('Git 工作台');
      /* 先填挂载下拉：桥接没起来时它也不该是空白（以前 refreshAll 才填） */
      fillMountPick();
      state.info = await hostfs.probe({ force: true });
      if (!state.info) {
        panes.style.display = 'none';
        tabsEl.style.display = 'none';
        win.body.append(offline);
        setPill('桥接不可用', 'bad');
        return;
      }
      offline.remove();
      panes.style.display = '';
      tabsEl.style.display = '';
      state.plat = state.info.platform === 'win32' ? 'win32' : 'posix';
      state.ad = hostfs.adapter();
      setPill(`桥接可用 · ${state.plat === 'win32' ? 'Windows' : 'POSIX'}`);
      /* 深链：资源管理器右键「在 Git 工作台打开」会带 path（VFS 路径）或 repo（本机路径） */
      const seeded = ctx.args?.repo || (ctx.args?.path ? (vfs.hostPathOf(ctx.args.path) || ctx.args.path) : '');
      const saved = seeded || settings.get('gitkit.lastRepo', '');
      if (saved) {
        try { await setRepo(saved); return; } catch (e) { state.repoErr = String(e?.message || e); setPill(state.repoErr, 'bad'); }
      }
      showTab('变更');
      views.ch.render(state.status);
    }

    const onRepoEnter = (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      withBusy(() => setRepo(repoInput.value)).catch(err => setPill(String(err?.message || err), 'bad'));
    };
    repoInput.addEventListener('keydown', onRepoEnter);
    mountPick.addEventListener('change', () => { if (mountPick.value) withBusy(() => setRepo(mountPick.value)).catch(err => setPill(String(err?.message || err), 'bad')); });
    btnRefresh.addEventListener('click', () => withBusy(refreshAll).catch(err => setPill(String(err?.message || err), 'bad')));

    showTab('变更');
    boot();

    return {
      async destroy() {
        if (state.pollTimer) clearTimeout(state.pollTimer);
        if (state.curJob) { try { await state.ad.cancelJob(state.curJob.id); } catch { /* 忽略 */ } state.curJob = null; }
      },
    };
  },
};
