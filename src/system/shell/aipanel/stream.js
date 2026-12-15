/* AI 面板：消息流渲染与流式回复
 * 负责「一条消息 → DOM」的两种形态：
 *   - 历史消息：renderMsgs（含工具结果行 / 错误气泡）；
 *   - 正在生成：_streamReply（打字机式增量更新，requestAnimationFrame 合并重绘，可中止）。
 */
import { el } from '../../sdk/dom.js';
import { icon } from '../../sdk/icons.js';
import { ai, contextBlock, toolSystemPrompt } from '../../services/ai.js';
import { users } from '../../services/users.js';
import { settings } from '../../services/settings.js';
import { wm } from '../../services/wm.js';
import { renderMarkdown } from './markdown.js';
import { metaText } from './usage.js';
import { desktopContextLine } from './window-tools.js';

const MAX_HISTORY_MSGS = 6;           // 携带的历史条数（user+assistant 合计）

export const streamMethods = {
  renderAll() {
    const s = this.sessions[this.cur];
    if (this.sessTxt) this.sessTxt.textContent = s?.title || '新会话';
    this.renderPills();
    this.renderMsgs();
    this.renderAutoBtn();
    this.renderStatus();
  },

  renderMsgs() {
    const s = this.sessions[this.cur];
    this.msgsEl.innerHTML = '';
    if (!s || !s.messages.length) {
      this.msgsEl.append(el('div', { class: 'ai-empty' },
        el('div', { class: 'ai-empty-ic', html: icon('sparkle', 34) }),
        el('div', { class: 'ai-empty-tt', text: 'NovaOS 助手' }),
        el('div', { class: 'hint', text: '写文件 · 跑命令 · 管窗口 · 操作应用界面 · 对话存本地' }),
      ));
      return;
    }
    for (const m of s.messages) {
      if (m.role === 'user' && m.tool) {
        /* 工具执行结果行（回传给模型续写） */
        this.msgsEl.append(el('div', { class: 'ai-toolmsg', text: m.content.split('\n')[0] + (m.content.includes('\n') ? ' …' : '') }));
        continue;
      }
      if (m.role === 'user') {
        this.msgsEl.append(el('div', { class: 'ai-msg user' }, el('div', { class: 'ai-bubble', text: m.content })));
      } else {
        this.msgsEl.append(el('div', { class: 'ai-msg ai' + (m.meta?.error ? ' err' : '') },
          el('div', { class: 'ai-bubble' },
            m.meta?.error
              ? el('div', { class: 'ai-err', text: m.meta.error })
              : renderMarkdown(m.content, {
                onTool: (call, o) => this.onToolRun(call, { ...o, msg: m }),
                toolResults: m.toolResults,
                autoApprove: Boolean(this._autoRun && this._autoRun.run === this._toolRun && this._toolRun.msg === m),
                runningTool: this._toolRun?.msg === m ? this._toolRun.running : -1,
                onSaveCode: (code, lang) => this.saveCodeAs(code, lang),
              })),
          m.meta ? el('div', { class: 'ai-meta', text: metaText(m.meta) }) : null,
        ));
      }
    }
    if (this._stick) this.scrollBottom();
  },

  scrollBottom() { this.msgsEl.scrollTop = this.msgsEl.scrollHeight; },

  /** 统一的「本轮进行中」状态：busy 时发送键变停止，状态条显示生成中 */
  setGenerating(on) {
    this._busy = Boolean(on);
    if (this.sendBtn) {
      this.sendBtn.innerHTML = this._busy ? icon('stop', 13) : icon('arrow-up', 15);
      this.sendBtn.title = this._busy ? '停止' : '发送';
    }
    if (this.statusEl) this.renderStatus();
  },

  /* 模型载荷：system（含工具协议）+ 截断后的历史（上下文只随所属消息携带） */
  buildPayload(s) {
    /* 工具协议每次按「当前登录用户的主目录 + 设置」现生成：写死的示例路径会在
       用户名不是 User 时让模型抄错路径，写入直接被拒（见 aipanel/tools.js 的授权逻辑） */
    const tools = toolSystemPrompt({
      home: users.homeOf(),
      hostScope: settings.get('ai.agent.hostScope', false),
      project: s?.project || '',
      autoApprove: settings.get('ai.agent.autoApprove', false) === true,
    });
    const desk = desktopContextLine(wm);
    const system = { role: 'system', content: `你是 NovaOS 内置助手。用与用户相同的语言回答，输出 Markdown；代码放在代码块中。\n${tools}${desk ? '\n' + desk : ''}` };
    const out = [];
    /* 历史规整：去空内容、合并连续同角色消息、保证首条是 user。Anthropic 对这三点都有硬性校验，
       而截断窗口、上一次请求失败（缺 assistant 消息）都会产生违反它的序列 */
    const push = (role, content) => {
      if (!String(content ?? '').trim()) return;
      const last = out[out.length - 1];
      if (last && last.role === role) last.content += `\n\n${content}`;
      else out.push({ role, content });
    };
    for (const m of s.messages.slice(-MAX_HISTORY_MSGS * 2)) {
      if (m.role === 'user') {
        const blk = m.tool ? '' : (m.ctx ? contextBlock(m.ctx) : '');
        push('user', blk ? `${blk}\n\n用户的问题：${m.content}` : m.content);
      } else {
        push('assistant', m.content);
      }
    }
    while (out.length && out[0].role !== 'user') out.shift();
    return [system, ...out];
  },

  /** 流式请求一轮回复；完成后解析 nova-tool 块进入工具流程 */
  _streamReply(s, round) {
    this._toolRun = null;   // 新一轮开始：上一轮未处理完的工具卡作废，避免跨轮误续写
    this._autoRun = null;   // 新一轮接管；旧的 _autoRunTools finally 按对象身份判断，不会误清状态
    this._controller = new AbortController();
    const controller = this._controller;
    this.setGenerating(true);

    const bubble = el('div', { class: 'ai-bubble streaming' });
    this.msgsEl.append(el('div', { class: 'ai-msg ai' }, bubble, el('div', { class: 'ai-meta', text: `${ai.active().name} · 生成中…` })));
    if (this._stick) this.scrollBottom();

    let text = '';
    let scheduled = false;
    const paint = () => {
      scheduled = false;
      bubble.innerHTML = '';
      bubble.append(renderMarkdown(text || '…'));
      if (this._stick) this.scrollBottom();
    };

    ai.chat(this.buildPayload(s), {
      signal: this._controller.signal,
      appId: 'ai-panel',
      onDelta: (_d, full) => {
        text = full;
        if (!scheduled) { scheduled = true; requestAnimationFrame(paint); }
      },
    }).then(r => {
      const last = s.messages[s.messages.length - 1];
      if (!last || last.role !== 'assistant') {
        s.messages.push({ role: 'assistant', content: r.text, ts: Date.now(), meta: { provider: ai.activeId(), model: r.model, inTokens: r.inTokens, outTokens: r.outTokens, interrupted: r.interrupted } });
      }
      this.renderMsgs();
      this.persistSession(s);
      this._afterReply(s, r, round);   // 工具块处理（可能自动续轮）
    }).catch(e => {
      this.renderMsgs();   // 先重建消息流（会清空流式气泡），错误提示必须在其后追加，否则会被抹掉
      if (e?.code !== 'AI_ABORTED') this.renderError(e);
    }).finally(() => {
      if (this._controller !== controller) return;   // 已被停止或新请求接管
      this._controller = null;
      if (this._autoRun) return;   // 自动审批正依次执行本轮工具：保持进行中，由 _autoRunTools 收尾
      this.setGenerating(false);
    });
  },

  stop() {
    if (this._controller) { this._controller.abort(); return; }
    const auto = this._autoRun;
    if (!auto) return;
    /* 自动审批执行中：不再自动跑余下工具；已完成的保留，未执行的卡片改回手动「执行 / 忽略」 */
    auto.cancelled = true;
    if (auto.run) auto.run.cancelled = true;
    this._autoRun = null;
    this.setGenerating(false);
    this.renderMsgs();
  },

  renderError(e) {
    const aborted = e?.code === 'AI_ABORTED';
    const go = el('button', { class: 'btn', text: '去设置', onclick: () => this.openSettings() });
    const msg = aborted ? '已停止生成。'
      : e?.code === 'AI_NOT_CONFIGURED' ? '尚未配置 AI 服务，点击「去设置」配置。'
        : (e?.message || String(e));
    this.msgsEl.append(el('div', { class: 'ai-msg ai err' },
      el('div', { class: 'ai-bubble' },
        el('div', { class: 'ai-err', text: msg }),
        e?.hint === 'settings' ? go : null)));
    this._stick = true;
    this.scrollBottom();
  },
};
