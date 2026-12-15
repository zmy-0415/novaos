import ai from './ai.js';
/* NovaOS 应用：终端 —— 内建 shell（30+ 命令 / Tab 补全 / 持久化历史 / 流式 run / ai 命令 / 彩蛋）
 * 本文件只留窗口渲染与输入处理：命令表在 lib/commands.js，纯函数（路径/解析/补全）在 lib/ 下并有单测。 */
import { registry } from '../../system/sdk/apps.js';
import { el, escapeHtml } from '../../system/sdk/dom.js';
import { vfs } from '../../system/sdk/fs.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';
import { wm } from '../../system/sdk/wm.js';
import { createCommands } from './lib/commands.js';
import { resolvePath as resolvePathIn, prettyPath } from './lib/paths.js';
import { splitPipe, parseCommand, htmlToText } from './lib/parse.js';
import { commandCandidates, pathCandidates, pathFragment, pickCompletion } from './lib/complete.js';
import { neofetch, startMatrix } from './lib/extras.js';
import { runHostLine } from './lib/hostexec.js';

useStyle(import.meta.url);

const HISTORY_MAX = 500;
const HIST_KEY = 'nova.term.history';
const MAX_ROWS = 2000;   // 回滚上限：超出后丢弃最旧的行，避免长会话越跑越卡

export default {
  ai,
  id: 'terminal',
  title: '终端',
  width: 740, height: 470,

  setup(ctx) {
    const { win, args, ipc } = ctx;   // 这里的 ipc 是 ctx.ipc（应用进程的受管总线，关窗自动退订）
    let cwd = args?.cwd && (vfs.exists(args.cwd) || vfs.isHostPath(args.cwd)) ? args.cwd : users.homeOf();
    let prevCwd = null;            // cd - 回到上一个目录
    const loadHistory = () => {
      try {
        const a = JSON.parse(localStorage.getItem(HIST_KEY) || '[]');
        return Array.isArray(a) ? a.filter(x => typeof x === 'string').slice(-HISTORY_MAX) : [];
      } catch { return []; }
    };
    const saveHistory = () => { try { localStorage.setItem(HIST_KEY, JSON.stringify(history)); } catch { /* 隐私模式写不进去 */ } };
    const history = loadHistory();
    let hIdx = history.length;
    let draft = '';                // 上下翻历史时暂存还没提交的一行
    let busy = false;              // 有命令在执行：期间 Enter 不再插队，Ctrl+C 可中止
    let jobAbort = null;           // run 流式任务的取消句柄
    let noJobApi = false;          // 宿主服务器没有 /host/job（老版本 start.ps1）时回退同步 exec
    let matrixTimer = null;
    let aiAbort = null;            // ai 命令生成中的 AbortController（Ctrl+C 中止）

    const out = el('div', { class: 'term-out' });
    const scroll = el('div', { class: 'term-scroll' }, out);
    const promptEl = el('span', { class: 'term-prompt' });
    const input = el('input', { class: 'term-input', spellcheck: 'false', autocomplete: 'off' });
    const line = el('div', { class: 'term-line' }, promptEl, input);
    win.body.classList.add('app-terminal');
    win.body.append(scroll, line);

    const home = () => users.homeOf();
    const pretty = (p) => prettyPath(p, home());
    const resolvePath = (p) => resolvePathIn(p, cwd, home());
    const refreshPrompt = () => { promptEl.textContent = `${users.currentUser()?.name ?? 'user'}@nova:${pretty(cwd)}$`; };

    /* 管道捕获：cat x | ai 总结 时，前置命令的输出临时改道进缓冲区 */
    let _capture = null;
    const print = (html, cls = '') => {
      if (_capture) { _capture.push(html); return; }
      out.append(el('div', { class: `term-row ${cls}`, html }));
      while (out.childElementCount > MAX_ROWS) out.firstElementChild.remove();
      /* 用户往上翻看历史时不要把视图拽回底部 */
      if (scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 60) scroll.scrollTop = scroll.scrollHeight;
    };
    /* file:line 识别：报错行里的路径变成可点击跳转（→ 代码工作台） */
    const JUMP_RE = /((?:[A-Za-z]:[\\/]|~\/|\.\/|\/)?[^\s:<>"'|]+\.[A-Za-z][A-Za-z0-9]{0,5}):(\d{1,7})/g;
    const printText = (t = '') => print(escapeHtml(t).replace(JUMP_RE,
      (m, p, ln) => `<span class="t-jump" data-path="${p}" data-line="${ln}" title="点击在代码工作台打开">${m}</span>`));
    out.addEventListener('click', (e) => {
      const a = e.target.closest?.('.t-jump');
      if (!a) return;
      const raw = a.dataset.path;
      const path = /^(?:[A-Za-z]:[\\/]|\/|~\/|\.\/)/.test(raw) ? raw.replace(/^~(?=\/)/, home()) : resolvePath(raw);
      const line = Number(a.dataset.line) || 0;
      (async () => {
        try {
          if (!wm.windowsOf('workbench').length) await registry.launch('workbench', {});
          ipc.emit('workbench/open', { path, line });
        } catch { /* 工作台启动失败不影响终端 */ }
      })();
    });

    /* 命令的执行上下文：命令只能经由此处读写终端状态（显式 API，不摸闭包变量） */
    const core = {
      print, printText, resolvePath, home, pretty,
      get cwd() { return cwd; },
      get prevCwd() { return prevCwd; },
      setCwd(next) { prevCwd = cwd; cwd = next; refreshPrompt(); },
      clearScreen() { out.innerHTML = ''; },
      closeWindow() { win.requestClose(); },
      historyLines() { return history; },
      clearHistory() { history.length = 0; hIdx = 0; saveHistory(); },
      launchApp: (id, a = {}) => import('../../system/sdk/index.js').then(m => m.registry.launch(id, a)).catch(console.error),
      appendLiveRow(row) { out.append(row); scroll.scrollTop = scroll.scrollHeight; },
      scrollToBottom() { scroll.scrollTop = scroll.scrollHeight; },
      setAiAbort(ctl) { aiAbort = ctl; },
      setJobAbort(fn) { jobAbort = fn; },
      jobApiDisabled() { return noJobApi; },
      disableJobApi() { noJobApi = true; },
      neofetch() { return neofetch(print); },
      matrix() {
        const t = startMatrix(print, printText, () => { if (matrixTimer === t) matrixTimer = null; });
        matrixTimer = t;
      },
    };
    const commands = createCommands(core);

    /** 带捕获执行：print 改道缓冲区，命令完成后把输出还原成纯文本作为 stdin */
    function captureRun(c, args, raw, stdin) {
      return new Promise(resolve => {
        const buf = [];
        const prev = _capture;
        _capture = buf;
        try {
          const ret = c.run(args, raw, stdin);
          Promise.resolve(ret).catch(() => { }).finally(() => { _capture = prev; resolve(buf.map(htmlToText).join('\n')); });
        } catch (e) {
          _capture = prev;
          resolve(buf.map(htmlToText).join('\n'));
        }
      });
    }

    const unknownCommand = (name) => print(`nova-sh: 未找到命令: <span class="t-warn">${escapeHtml(name)}</span> · 输入 <span class="t-cyan">help</span> 查看可用命令`);

    async function exec(raw) {
      const trimmed = raw.trim();
      if (!trimmed) return;
      /* ! 前缀强制走真实宿主 shell，绕过同名内置命令（例如 !grep、!find） */
      if (trimmed.startsWith('!')) {
        const line = trimmed.slice(1).trim();
        if (!line) return print('<span class="t-dim">用法: !&lt;宿主命令&gt;（例如 !git status、!npm run dev）</span>');
        await runHostLine(core, line, { label: true, prefix: 'host' });
        return;
      }
      const segs = splitPipe(trimmed);
      const first = parseCommand(segs[0] || '');
      /* 不是内置命令：把整行交给宿主 shell（真实 cmd / sh），保留引号、重定向与管道 */
      if (first.name && !commands[first.key]) {
        await runHostLine(core, trimmed, { label: true, prefix: 'host' });
        return;
      }
      if (segs.length > 1) {
        /* 管道：前段输出 → stdin → 末段命令 */
        let pipeData = '';
        for (let i = 0; i < segs.length; i++) {
          const { name, key, args } = parseCommand(segs[i]);
          const c = commands[key];
          if (!c) { unknownCommand(name); return; }
          if (i < segs.length - 1) {
            pipeData = await captureRun(c, args, segs[i], pipeData);
          } else {
            try { await Promise.resolve(c.run(args, segs[i], pipeData)); }
            catch (e) { printText(`${name}: ${e.message}`); }
          }
        }
        return;
      }
      const { name, key, args } = parseCommand(trimmed);
      const c = commands[key];
      if (!c) { unknownCommand(name); return; }
      try { await Promise.resolve(c.run(args, trimmed)); }
      catch (e) { printText(`${name}: ${e.message}`); }
    }

    /* Tab 补全：命令名或路径参数；多个候选时先补到公共前缀，再按一次 Tab 才列出 */
    let lastTab = { frag: null, at: 0 };
    function applyComplete(candidates, frag, head) {
      const pick = pickCompletion(candidates, frag);
      if (!pick) return;
      if (pick.kind === 'fill') { input.value = head + pick.value; return; }
      if (lastTab.frag === frag && Date.now() - lastTab.at < 800) {
        printText(candidates.join('  '));
        lastTab = { frag: null, at: 0 };
      } else {
        lastTab = { frag, at: Date.now() };
      }
    }
    function tabComplete() {
      const val = input.value;
      const frag = (val.match(/(\S*)$/) || ['', ''])[1];
      const head = val.slice(0, val.length - frag.length);
      const firstWord = !/\s/.test(head);
      if (firstWord && !frag.includes('/') && !frag.startsWith('~')) {
        applyComplete(commandCandidates(frag, Object.keys(commands)), frag, head);
        return;
      }
      const { dirPart, base } = pathFragment(frag);
      let dirPath = dirPart.startsWith('~') ? resolvePath(dirPart) : (dirPart.startsWith('/') ? dirPart : resolvePath(dirPart || '.'));
      dirPath = dirPath.replace(/\/+$/, '') || '/';
      return vfs.list(dirPath, { hidden: base.startsWith('.') }).then(list => {
        applyComplete(pathCandidates(frag, list), frag, head);
      }).catch(() => { });
    }

    /* 串行执行：上一条没跑完时不让新命令插进输出里 */
    let chain = Promise.resolve();
    function submit(raw) {
      const v = String(raw ?? '').trim();
      if (!v) return;
      if (history[history.length - 1] !== v) {
        history.push(v);
        if (history.length > HISTORY_MAX) history.shift();
        saveHistory();
      }
      hIdx = history.length;
      draft = '';
      print(`<span class="t-dim">${escapeHtml(promptEl.textContent)}</span> ${escapeHtml(v)}`);
      chain = chain.then(async () => {
        busy = true;
        try { await exec(v); } finally { busy = false; }
      });
    }

    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const v = input.value;
        if (!v.trim()) return;
        if (busy) { print('<span class="t-dim">上一条命令仍在执行（Ctrl+C 可中止）</span>'); return; }
        input.value = '';
        submit(v);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!history.length) return;
        if (hIdx === history.length) draft = input.value;
        if (hIdx > 0) hIdx--;
        input.value = history[hIdx] ?? '';
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (hIdx < history.length - 1) { hIdx++; input.value = history[hIdx]; }
        else { hIdx = history.length; input.value = draft; }
      } else if (e.key === 'Tab') {
        e.preventDefault();
        tabComplete();
      } else if (e.ctrlKey && (e.key === 'c' || e.key === 'C')) {
        /* Ctrl+C：先中止正在跑的任务；没有任务时复制选中的输出 */
        if (jobAbort) { e.preventDefault(); jobAbort(); return; }
        if (aiAbort) { e.preventDefault(); aiAbort.abort(); return; }
        if (document.activeElement === input && input.selectionStart !== input.selectionEnd) return;   // 输入框内选区走默认复制
        const picked = String(window.getSelection?.() || '');
        if (picked) { e.preventDefault(); navigator.clipboard?.writeText(picked).catch(() => { }); return; }
        e.preventDefault();
        print('<span class="t-dim">^C</span>');
        input.value = '';
      } else if (e.ctrlKey && e.key === 'l') {
        e.preventDefault();
        out.innerHTML = '';
      }
    });

    print(`<span class="t-accent">NovaOS Terminal</span> — 输入 <span class="t-cyan">help</span> 查看命令，<span class="t-cyan">neofetch</span> 查看系统信息`);
    printText('');
    refreshPrompt();
    setTimeout(() => input.focus(), 140);
    win.body.addEventListener('click', e => { if (!e.target.closest('input, button, a')) input.focus(); });

    /* 定时任务 / 快捷方式带入的自动执行命令（scheduler 的 command 任务会带 args.run 打开终端） */
    if (args?.run) {
      const line = String(args.run);
      setTimeout(() => submit(line), 180);
    }

    return {
      destroy() {
        if (matrixTimer) { clearInterval(matrixTimer); matrixTimer = null; }   // 字符雨中断清理
        if (jobAbort) { jobAbort(); jobAbort = null; }                        // 关窗时别让本机进程继续跑
      },
    };
  },
};
