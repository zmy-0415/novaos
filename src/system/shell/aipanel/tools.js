/* AI 面板：Agent 工具（docs/ai-design.md §11，v1）
 * 两块内容：
 *   1. 执行卡渲染 —— 把 nova-tool 块变成「AI 请求…」卡片（预览 + 执行/忽略按钮）；
 *   2. 工具执行 —— 默认每张卡经用户点「执行」才生效；开启「AI 自动审批」后自动顺次执行。
 */
import { el, dirname } from '../../sdk/dom.js';
import { ipc } from '../../../kernel/bus.js';
import { vfs } from '../../services/fs.js';
import { users } from '../../services/users.js';
import { settings } from '../../services/settings.js';
import { MAX_TOOL_ROUNDS, TOOL_MAX_CONTENT, checkToolPath, normalizeToolCall, parseToolJson, listToolCards } from '../../services/ai.js';
import { modal } from '../../sdk/modal.js';
import { notify } from '../../services/notify.js';
import { wm } from '../../services/wm.js';
import { registry } from '../../services/apps.js';
import { listAppsText, listWindowsText, runWindowTool, runWorkspaceTool, windowTitle } from './window-tools.js';
import { runUiTool } from './ui-tools.js';
import { listAppFunctions, callAppFunction } from './app-functions.js';

/* 工具执行卡：解析 nova-tool 块 → 「AI 请求…」卡片，用户点「执行」才生效 */
export function buildToolCard(codeJson, onTool, meta = {}) {
  const call = normalizeToolCall(parseToolJson(codeJson));   // 宽松解析：正文带裸换行/尾逗号也认
  if (!call) {
    return el('div', { class: 'ai-tool' },
      el('div', { class: 'ai-tool-head', text: '⚠️ 无效的工具调用' }),
      el('pre', { class: 'ai-tool-preview mono', text: String(codeJson).slice(0, 500) }));
  }
  const args = call.args;   // 顶层参数与 args 包装已在 normalizeToolCall 里统一
  const desc = {
    write_file: 'AI 请求写入文件',
    read_file: 'AI 请求读取文件',
    list_dir: 'AI 请求列出目录',
    search: 'AI 请求搜索文件内容',
    open_app: 'AI 请求打开应用',
    open_file: 'AI 请求在工作台打开文件',
    exec: 'AI 请求执行本机命令',
    list_apps: 'AI 请求查看应用清单',
    list_windows: 'AI 请求查看窗口列表',
    window: 'AI 请求调整窗口',
    workspace: 'AI 请求操作虚拟桌面',
    ui: 'AI 请求操作应用界面',
    list_app_functions: 'AI 请求查看应用方法清单',
    app_call: 'AI 请求调用应用方法',
  }[call.action] || `AI 请求调用 ${call.action}`;
  let pathText = String(args.path || args.app || args.query || args.cmdline || '');
  if (!pathText && call.action === 'window') pathText = [args.op || 'focus', args.window || 'active'].join(' ');
  if (!pathText && call.action === 'workspace') pathText = [args.op || 'list', args.index ?? args.workspace ?? ''].filter(v => v !== '').join(' ');
  if (!pathText && call.action === 'ui') pathText = [args.op || 'snapshot', args.window || 'active', args.ref || args.selector || args.text || ''].filter(Boolean).join(' ');
  if (!pathText && call.action === 'list_app_functions') pathText = args.app ? String(args.app) : '全部应用';
  if (!pathText && call.action === 'app_call') pathText = `${args.app || '?'}.${args.method || '?'}`;
  const resultEl = el('div', { class: 'ai-tool-result' });
  const btns = el('div', { class: 'ai-tool-btns' });
  const finish = (r) => {
    btns.remove();
    resultEl.textContent = `${r && r.ok ? '✅' : '❌'} ${r.summary || r.message || ''}`;
  };
  if (meta.prev) {
    resultEl.textContent = `${meta.prev.ok ? '✅' : '❌'} ${meta.prev.summary || ''}`;
  } else if (meta.auto && typeof onTool === 'function') {
    btns.append(el('span', { class: 'hint', text: meta.running ? '⚡ 自动审批 · 正在执行…' : '⚡ 自动审批 · 等待自动执行…' }));
  } else if (meta.running && typeof onTool === 'function') {
    btns.append(el('span', { class: 'hint', text: '正在执行…' }));
  } else if (typeof onTool === 'function') {
    const run = async (extra) => {
      for (const b of btns.children) b.disabled = true;   // 执行期间不允许再点「忽略」，否则同一张卡会被处理两次
      try { finish(await onTool(call, { index: meta.index, manual: true, ...extra })); }
      catch (e) { finish({ ok: false, summary: String(e?.message || e) }); }
    };
    const btnRun = el('button', {
      class: 'btn primary', text: '执行', onclick: async () => {
        btnRun.disabled = true; btnRun.textContent = '执行中…';
        await run();
      },
    });
    btns.append(
      btnRun,
      el('button', { class: 'btn', text: '忽略', onclick: () => run({ skip: true }) }),
    );
  } else {
    btns.append(el('span', { class: 'hint', text: '生成完成后可执行' }));
  }
  return el('div', { class: 'ai-tool' },
    el('div', { class: 'ai-tool-head', text: desc }),
    pathText ? el('div', { class: 'ai-tool-path mono', text: pathText }) : null,
    call.action === 'write_file' ? el('pre', { class: 'ai-tool-preview mono', text: String(args.content || '').slice(0, 4000) }) : null,
    call.action === 'exec' ? el('pre', { class: 'ai-tool-preview mono', text: [String(args.cmdline || args.command || ''), args.cwd ? '(cwd: ' + args.cwd + ')' : ''].filter(Boolean).join('\n') }) : null,
    call.action === 'ui' && ['set_value', 'fill', 'type', 'set'].includes(String(args.op || '').toLowerCase()) ? el('pre', { class: 'ai-tool-preview mono', text: String(args.value ?? '').slice(0, 500) }) : null,
    call.action === 'app_call' ? el('pre', { class: 'ai-tool-preview mono', text: JSON.stringify(args.args || {}, null, 2).slice(0, 1200) }) : null,
    btns,
    resultEl,
  );
}

/** 消息里可执行的工具卡数量（分块规则与 renderMarkdown 一致，非法块不计入） */
export function countToolCards(text) {
  return listToolCards(text).length;
}

export const toolMethods = {
  /** Agent 可操作路径：主目录恒可用（/home/<别人> 自动纠正到自己的主目录）；「Agent 项目模式」开启后放行 /mnt */
  checkPath(p) {
    return checkToolPath(p, { home: users.homeOf(), hostScope: settings.get('ai.agent.hostScope', false) });
  },

  /** 越权拒绝：把"为什么"和"该改成什么路径"都写进结果，模型收到后能自己改对再试 */
  denyPath(r, prefix = '') {
    const got = r.raw ? `（请求的 path：${r.raw}）` : '';
    const head = r.scope ? `已拒绝：${prefix}越出授权范围——` : `已拒绝：${prefix}`;
    return { ok: false, summary: `${head}${r.reason}${got}` };
  },

  async execTool(rawCall) {
    /* 入口统一形状：模型常把参数写在顶层（{"action":"write_file","path":…}），
       这里不归一的话卡片上有路径、执行时却读到空参数（真机："缺少 path 参数"） */
    const call = normalizeToolCall(rawCall);
    if (!call) return { ok: false, summary: '已拒绝：无效的工具调用（缺少 action）' };
    const a = call.args;
    try {
      if (call.action === 'write_file') {
        const r = this.checkPath(a.path);
        if (!r.ok) return this.denyPath(r);
        const p = r.path;
        const fix = r.corrected ? `（已把 ${r.raw.trim() || r.raw} 纠正为 ${p}）` : '';
        const content = String(a.content ?? '');
        if (content.length > TOOL_MAX_CONTENT) return { ok: false, summary: '已拒绝：内容超过 512KB 上限' };
        await vfs.ensureDir(dirname(p));
        const existed = Boolean(vfs.stat(p));
        await vfs.write(p, content);
        notify.push({ title: 'AI 已写入文件', body: p, icon: 'sparkle', source: 'AI 助手' });
        return { ok: true, summary: `已${existed ? '覆盖' : ''}写入 ${p}（${content.length} 字符）${fix}` };
      }
      if (call.action === 'read_file') {
        const r = this.checkPath(a.path);
        if (!r.ok) return this.denyPath(r);
        const p = r.path;
        const text = await vfs.read(p);
        return { ok: true, summary: `已读取 ${p}：\n${String(text).slice(0, 6000)}` };
      }
      if (call.action === 'list_dir') {
        const r = this.checkPath(a.path || users.homeOf());
        if (!r.ok) return this.denyPath(r);
        const p = r.path;
        const items = await vfs.list(p);
        const lines = items.map(n => `${n.type === 'dir' ? '[目录]' : '[文件]'} ${n.name}`);
        return { ok: true, summary: `目录 ${p}：\n${lines.join('\n') || '（空）'}` };
      }
      if (call.action === 'search') {
        const { searchContent } = await import('../../services/search.js');
        const query = String(a.query || a.q || '');
        /* 只回传授权范围内的命中：全盘搜索会把 /system/settings.json（API Key）和其他用户文件送进模型上下文 */
        const rows = searchContent(query, { limit: 60 }).filter(x => this.checkPath(x.path).ok).slice(0, 5);
        const summary = rows.length
          ? rows.map(x => `${x.path}:${x.lineNo} → ${String(x.line || '').slice(0, 120)}`).join('\n')
          : '（无结果）';
        return { ok: true, summary: `搜索「${query}」结果：\n${summary}` };
      }
      if (call.action === 'open_app') {
        const appId = String(a.app || '');
        if (!registry.get(appId)) return { ok: false, summary: `未知应用：${appId}` };
        const before = new Set((wm.allWindows?.() || []).map(w => w.id));
        const launched = await registry.launch(appId, a.args || {});
        if (!launched) return { ok: false, summary: `启动应用失败：${appId}` };
        const fresh = (wm.allWindows?.() || []).filter(w => w.appId === appId && !before.has(w.id));
        const w = fresh[fresh.length - 1] || wm.windowsOf(appId).slice(-1)[0];
        return { ok: true, summary: `已打开应用 ${appId}${w ? `（窗口 ${w.id}，“${windowTitle(w)}”）` : ''}。可用 ui snapshot 查看并操作它的界面（window 省略=当前活动窗口）。` };
      }
      if (call.action === 'open_file') {
        const r = this.checkPath(a.path);
        if (!r.ok) return this.denyPath(r);
        const p = r.path;
        ipc.emit('workbench/open', { path: p, line: Number(a.line) || 0 });
        const wins = wm.windowsOf('workbench');
        if (!wins.length) await registry.launch('workbench', {});
        return { ok: true, summary: `已在工作台打开 ${p}${a.line ? ' 并定位到第 ' + a.line + ' 行' : ''}` };
      }
      if (call.action === 'list_apps') return { ok: true, summary: listAppsText(registry, wm) };
      if (call.action === 'list_windows') return { ok: true, summary: listWindowsText(wm) };
      if (call.action === 'window') return runWindowTool(wm, a);
      if (call.action === 'workspace') return runWorkspaceTool(wm, a);
      if (call.action === 'ui') return runUiTool(wm, a);
      if (call.action === 'list_app_functions') return await listAppFunctions(a.app || a.appId || '');
      if (call.action === 'app_call') return await callAppFunction(a);
      if (call.action === 'exec') {
        const cmdline = String(a.cmdline || a.command || '').trim();
        if (!cmdline) return { ok: false, summary: '已拒绝：缺少 cmdline' };
        let cwd = String(a.cwd || '');
        if (cwd) {
          const rc = this.checkPath(cwd);
          if (!rc.ok) return this.denyPath(rc, '工作目录');
          cwd = rc.path;
        }
        const { hostfs } = await import('../../services/hostfs.js');
        if (!(await hostfs.probe())) return { ok: false, summary: '执行失败：未检测到宿主桥接（需要 start.ps1 启动）' };
        const ad = hostfs.adapter();
        const hostCwd = cwd ? (vfs.hostPathOf(cwd) || cwd) : undefined;
        const r = await ad.exec(cmdline, { cwd: hostCwd, timeoutMs: 120000 });
        const out = [
          `[退出码 ${r.code}${r.timedOut ? ' · 超时终止' : ''}]`,
          r.stdout ? `stdout:\n${r.stdout.slice(0, 6000)}` : '',
          r.stderr ? `stderr:\n${r.stderr.slice(0, 2000)}` : '',
        ].filter(Boolean).join('\n');
        return { ok: r.code === 0, summary: `$ ${cmdline}\n${out}` };
      }
      return { ok: false, summary: `未知工具 ${call.action}` };
    } catch (e) {
      return { ok: false, summary: `执行失败：${String(e?.message || e)}` };
    }
  },

  /** 一轮回复结束后：登记本轮工具卡（全部「执行/忽略」后自动回传结果续写） */
  _afterReply(s, r, round) {
    const msg = s.messages[s.messages.length - 1];
    const cards = msg ? listToolCards(msg.content) : [];
    if (!cards.length || round >= MAX_TOOL_ROUNDS) return;
    /* 默认每张工具卡都需用户点「执行」；开启「AI 自动审批」后由 _autoRunTools 依次执行 */
    const run = this._toolRun = { s, msg, round, pending: cards.length, results: [], running: null, cancelled: false };
    this.renderMsgs();
    /* 用户已切到别的会话时不替旧会话偷偷执行；切回来仍是待确认卡 */
    if (this.autoApproveEnabled() && this.sessions[this.cur] === s) this._autoRunTools(run);
  },

  /** 工具卡「执行/忽略」回调：真实执行（忽略则只登记）+ 计入本轮结果；全部处理完则自动续写 */
  async onToolRun(call, o = {}) {
    const msg = o.msg;
    const prior = msg?.toolResults?.[o.index];
    if (prior) return prior;   // 同一张卡只执行一次：重渲染/重复回调不会重复写文件或执行命令
    const res = o.skip
      ? { ok: false, summary: '已忽略（已告知 AI 不执行）' }
      : await this.execTool(call);
    if (msg) (msg.toolResults || (msg.toolResults = []))[o.index] = { ok: res.ok, summary: res.summary };
    const run = this._toolRun;
    if (run && run.msg === msg && run.pending > 0) {
      run.results.push({ action: call.action, ok: res.ok, summary: res.summary });
      if (--run.pending === 0) {
        if (run.cancelled && !o.manual) {
          /* 自动审批被「停止」：结果已记下，但不再自动续写 */
          if (this._toolRun === run) this._toolRun = null;
          this.renderMsgs();
          if (typeof this.setGenerating === 'function') this.setGenerating(false);
        } else {
          this.continueAfterTools();
        }
      }
    }
    return res;
  },

  /** 把本轮工具结果作为 [工具执行结果] 消息回传，让模型接着干活 */
  continueAfterTools() {
    const run = this._toolRun;
    if (!run) return;
    this._toolRun = null;
    const s = this.sessions[this.cur];
    if (!s || s !== run.s) return;
    const summary = run.results
      .map(x => `[${x.action}] ${x.ok ? '成功' : '失败'}：${String(x.summary || '').slice(0, 6000)}`)
      .join('\n');
    s.messages.push({ role: 'user', tool: true, content: `[工具执行结果]\n${summary}`, ts: Date.now() });
    this.renderMsgs();
    this._streamReply(s, run.round + 1);
  },

  saveCodeAs(code, lang) {
    const home = users.homeOf();
    const def = `${home}/桌面/ai-片段.${lang && lang.length <= 5 && /^[a-z0-9]+$/i.test(lang) ? lang : 'txt'}`;
    modal.prompt({ title: '保存为文件', label: '保存位置', value: def, okText: '保存' }).then(async (p) => {
      if (!p) return;
      try {
        await vfs.ensureDir(dirname(p));
        await vfs.write(p, code);
        notify.push({ title: '已保存', body: p, icon: 'file-text', source: 'AI 助手' });
      } catch (e) {
        modal.alert({ title: '保存失败', message: String(e?.message || e) });
      }
    });
  },
};
