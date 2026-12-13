/* 代码工作台 —— 项目脚本芯片 + 内嵌命令面板
 *
 * package.json scripts 一键跑、命令输出（file:line 可点跳转）、任务轮询与停止、
 * 跑完检测新端口给预览按钮。命令历史由 session 持久化（getHistory/setHistory）。
 */
import { registry } from '../../../system/sdk/apps.js';
import { ipc } from '../../../system/sdk/bus.js';
import { devports } from '../../../system/sdk/devports.js';
import { el, escapeHtml } from '../../../system/sdk/dom.js';
import { vfs } from '../../../system/sdk/fs.js';
import { hostfs } from '../../../system/sdk/hostfs.js';
import { icon } from '../../../system/sdk/icons.js';
import { wm } from '../../../system/sdk/wm.js';
import { linkifyFileLines } from './model.js';

/**
 * @param {object} deps
 * @param {() => string} deps.getRoot 当前项目根（VFS 路径）
 * @param {(p: string) => string|null} deps.resolveIncoming 外部路径 → VFS 路径
 * @param {(path: string, opts?: {line?: number}) => void} deps.openFile
 * @param {() => void} [deps.onPersist] 历史变化后落盘
 */
export function createTasks({ getRoot, resolveIncoming, openFile, onPersist }) {
  /* ---------------- 项目脚本芯片 ---------------- */
  const scriptsEl = el('div', { class: 'wb-scripts', hidden: true });

  async function loadScripts() {
    let pkg = null;
    const rootPath = getRoot();
    const manifest = rootPath.replace(/\/+$/, '') + '/package.json';
    try {
      const st = vfs.isHostPath(manifest) ? await vfs.statAsync(manifest) : vfs.stat(manifest);
      if (st && st.type === 'file') pkg = JSON.parse(await vfs.read(manifest));
    } catch { pkg = null; }
    const names = pkg && pkg.scripts && typeof pkg.scripts === 'object' ? Object.keys(pkg.scripts).slice(0, 12) : [];
    scriptsEl.innerHTML = '';
    if (!names.length) { scriptsEl.hidden = true; return; }
    scriptsEl.hidden = false;
    scriptsEl.append(el('span', { class: 'wb-scripts-label', text: '脚本' }));
    for (const n of names) {
      scriptsEl.append(el('button', {
        class: 'wb-chip', title: pkg.scripts[n], text: n,
        onclick: () => { termIn.value = 'npm run ' + n; runCmd(); },
      }));
    }
  }

  /* ---------------- 命令面板 ---------------- */
  const termLog = el('pre', { class: 'wb-term-log' });
  const termIn = el('input', { class: 'wb-term-in', placeholder: '在本机执行命令（Enter 运行 · ↑ 历史）', spellcheck: 'false' });
  const runBtn = el('button', { class: 'wb-btn', text: '运行' });
  const stopBtn = el('button', { class: 'wb-btn wb-stop', hidden: true, text: '停止' });
  const hist = []; let histIdx = -1;
  let job = null;   // { adapter, jobId, timer, cancelled }

  function mount() {
    const bar = el('div', { class: 'wb-term-bar' },
      el('span', { class: 'wb-term-title', html: icon('terminal', 13) + ' 命令' }),
      el('div', { class: 'wb-grow' }),
      el('button', { class: 'wb-btn wb-mini', text: '清空', onclick: () => { termLog.textContent = ''; } }),
      stopBtn, runBtn);
    const wrap = el('div', { class: 'wb-term' }, termLog, bar, termIn);
    runBtn.addEventListener('click', runCmd);
    stopBtn.addEventListener('click', stopCmd);
    termIn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); runCmd(); }
      else if (e.key === 'ArrowUp' && !termIn.value.slice(0, termIn.selectionStart).includes('\n')) {
        if (histIdx < hist.length - 1) { histIdx++; termIn.value = hist[hist.length - 1 - histIdx]; e.preventDefault(); }
      } else if (e.key === 'ArrowDown' && histIdx >= 0) {
        histIdx--; termIn.value = histIdx < 0 ? '' : hist[hist.length - 1 - histIdx]; e.preventDefault();
      }
    });
    return wrap;
  }

  function print(text, cls = '') {
    const span = el('span', { class: cls, html: linkifyFileLines(escapeHtml(text.replace(/\n$/, '')), 'wb-jump') + '\n' });
    termLog.append(span);
    termLog.scrollTop = termLog.scrollHeight;
  }

  function cmdCwd() {
    const host = vfs.hostPathOf(getRoot());
    return host || undefined;
  }

  async function runCmd() {
    const line = termIn.value.trim();
    if (!line || job) return;
    const ad = hostfs.adapter();
    if (!hostfs.available || !ad.startJob) return print('未检测到宿主桥接：请用 start.ps1 启动 NovaOS。', 'wb-warn');
    termIn.value = ''; histIdx = -1;
    hist.push(line);
    onPersist?.();
    print('$ ' + line, 'wb-cmdline');
    try {
      const jobId = await ad.startJob(line, { cwd: cmdCwd(), timeoutMs: 600000 });
      job = { adapter: ad, jobId, cancelled: false, timer: 0 };
      runBtn.disabled = true; stopBtn.hidden = false;
      pollLoop();
    } catch (e) { print('启动失败: ' + (e?.message || e), 'wb-warn'); }
  }

  function pollLoop() {
    job.timer = setTimeout(async () => {
      if (!job) return;
      let d = null;
      try { d = await job.adapter.pollJob(job.jobId); }
      catch (e) { print('（任务已失去: ' + (e?.message || e) + '）', 'wb-warn'); return finishJob(); }
      if (d.out) print(d.out);
      if (d.err) print(d.err, 'wb-err');
      if (d.done) {
        print(`[退出码 ${d.code}${d.timedOut ? ' · 超时终止' : ''}]`, 'wb-dim');
        await hintPorts();
        finishJob();
      } else pollLoop();
    }, 160);
  }

  function stopCmd() {
    if (!job) return;
    job.cancelled = true;
    job.adapter.cancelJob(job.jobId).catch(() => { });
    print('[已请求停止]', 'wb-warn');
  }

  function finishJob() {
    if (job) clearTimeout(job.timer);
    job = null;
    runBtn.disabled = false; stopBtn.hidden = true;
  }

  /* 命令输出里的 file:line → 编辑区定位（相对路径按项目根解析） */
  termLog.addEventListener('click', (e) => {
    const a = e.target.closest?.('.wb-jump');
    if (!a) return;
    const raw = a.dataset.path;
    let p = raw;
    if (!/^(?:[A-Za-z]:[\\/]|\/|~\/|\.\/)/.test(raw)) p = (getRoot().replace(/\/+$/, '')) + '/' + raw.replace(/^\.\/?/, '');
    openFile(resolveIncoming(p), { line: Number(a.dataset.line) || 0 });
  });

  /* 命令跑完后如果冒出新的本机端口，直接给预览按钮 */
  async function hintPorts() {
    if (!devports.available) return;
    try {
      const added = await devports.refresh();
      for (const p of added) {
        const line = el('div', { class: 'wb-previewline' });
        line.append(
          el('span', { class: 'wb-dim', text: `检测到本机服务 http://127.0.0.1:${p.port}/ · ` }),
          el('button', {
            class: 'wb-btn wb-mini', text: '预览',
            onclick: () => {
              const wins = wm.windowsOf('browser');
              if (wins.length) { ipc.emit('browser/open-url', { url: p.url }); wins[wins.length - 1].focus(); }
              else registry.launch('browser', { url: p.url });
            },
          }));
        termLog.append(line);
        termLog.scrollTop = termLog.scrollHeight;
      }
    } catch { /* 端口探测失败不影响命令输出 */ }
  }

  return {
    scriptsEl, termLog,
    mount, loadScripts, print, runCmd, stop: stopCmd,
    getHistory: () => hist,
    setHistory(list) {
      hist.length = 0;
      if (Array.isArray(list)) hist.push(...list.filter(c => typeof c === 'string'));
    },
    destroy() {
      if (job) { clearTimeout(job.timer); job.adapter.cancelJob(job.jobId).catch(() => { }); job = null; }
    },
  };
}
