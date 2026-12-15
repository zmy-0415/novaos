/* AI 面板：骨架 + init + 事件绑定 + 发送主流程
 * 分片：markdown.js（Markdown/代码块）· tools.js（工具卡与执行）· auto-approve.js（自动审批）
 *       · stream.js（消息流/流式/中止）
 *       · usage.js（用量状态条）· session.js（会话列表与持久化）
 * 注意：DOM 只在方法内部访问（模块顶层不碰 document），因此 Node 里可直接 import 不报错。
 */
import { el } from '../../sdk/dom.js';
import { icon } from '../../sdk/icons.js';
import { ipc } from '../../../kernel/bus.js';
import { settings } from '../../services/settings.js';
import { ai } from '../../services/ai.js';
import { wm } from '../../services/wm.js';
import { notify } from '../../services/notify.js';
import { processMgr } from '../../../kernel/process.js';
import { streamMethods } from './stream.js';
import { toolMethods } from './tools.js';
import { usageMethods } from './usage.js';
import { sessionMethods } from './session.js';
import { autoApproveMethods } from './auto-approve.js';

export class AiPanel {
  constructor() {
    this.sessions = [];
    this.cur = -1;
    this.ctx = null;          // 当前吸附的上下文（单条 pill）
    this._busy = false;
    this._open = false;
    this._controller = null;
  }

  init() {
    this.root = document.getElementById('ai-panel');
    this.root.innerHTML = '';
    this.root.hidden = false;

    /* -- 会话条 -- */
    this.sessTxt = el('span', { class: 'ai-sess-txt', text: '新会话' });
    const btnNew = el('button', { class: 'ai-hbtn', title: '新建会话', html: icon('plus', 14) });
    btnNew.addEventListener('click', () => this.newSession());
    const btnList = el('button', { class: 'ai-hbtn ai-sess', title: '会话列表' }, this.sessTxt, el('span', { html: icon('chev-d', 12) }));
    btnList.addEventListener('click', () => this.showSessions());
    this.btnListEl = btnList;
    const btnClear = el('button', { class: 'ai-hbtn', title: '清空当前会话', html: icon('trash', 13) });
    btnClear.addEventListener('click', () => this.clearCurrent());
    /* 自动审批快捷开关：与 设置 → AI 服务 的开关共用 ai.agent.autoApprove */
    this.autoBtn = el('button', { class: 'ai-hbtn ai-auto-btn', title: '自动审批', 'aria-pressed': 'false' });
    this.autoBtn.addEventListener('click', () => {
      const next = !settings.get('ai.agent.autoApprove', false);
      settings.set('ai.agent.autoApprove', next);
      notify.push({
        title: next ? 'AI 自动审批已开启' : 'AI 自动审批已关闭',
        body: next ? '工具调用会自动执行，不再逐次弹出确认卡。' : '工具调用恢复为逐次确认。',
        icon: 'sparkle', source: 'AI 助手',
      });
    });
    const head = el('div', { class: 'ai-head' }, btnNew, btnList, el('span', { class: 'grow' }), this.autoBtn, btnClear);

    /* -- 上下文 pills -- */
    this.pillsEl = el('div', { class: 'ai-pills', hidden: true });

    /* -- 消息流 -- */
    this.msgsEl = el('div', { class: 'ai-msgs' });
    this.msgsEl.addEventListener('scroll', () => {
      const s = this.msgsEl;
      this._stick = s.scrollTop + s.clientHeight >= s.scrollHeight - 40;
    });

    /* -- 输入区 -- */
    this.input = el('textarea', { class: 'ai-input', rows: '1', placeholder: '有问题，尽管问…（Enter 发送 / Shift+Enter 换行）' });
    this.input.addEventListener('input', () => this.autogrow());
    this.input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.send(); }
    });
    this.sendBtn = el('button', { class: 'ai-send', title: '发送', html: icon('arrow-up', 15) });
    this.sendBtn.addEventListener('click', () => (this._busy ? this.stop() : this.send()));
    const composer = el('div', { class: 'ai-composer' }, this.input, this.sendBtn);

    /* -- 状态条 -- */
    this.statusEl = el('button', { class: 'ai-status', title: '打开 AI 设置' });
    this.statusEl.addEventListener('click', () => this.openSettings());

    /* -- 未配置提示 -- */
    this.setupHint = el('div', { class: 'ai-setup' },
      el('span', { text: '尚未配置 AI 服务：选择服务商并填入你自己的 API Key（密钥只保存在本机）。' }),
      el('button', { class: 'btn primary', text: '去设置', onclick: () => this.openSettings() }));

    /* -- 隐私告知浮层 -- */
    this.privacyEl = this.buildPrivacy();

    this.root.append(head, this.pillsEl, this.msgsEl, this.setupHint, composer, this.statusEl, this.privacyEl);

    /* -- 事件 -- */
    ipc.on('shell/toggle-ai', (p) => {
      if (p && (p.ask || p.ctx)) this.openWith(p);
      else this.toggle();
    });
    ipc.on('shell/close-popups', () => this.close());
    ipc.on('sys/ai-usage', () => this.renderStatus());
    ipc.on('sys/ai-status', () => this.renderStatus());
    ipc.on('sys/settings', (p) => {
      if (!p || p.key !== 'ai.agent.autoApprove') return;
      this.renderAutoBtn();
      this.renderStatus();
      if (p.value === true) {
        /* 已停在一轮待确认的工具卡上时，打开开关即自动继续执行 */
        const run = this._toolRun;
        if (run && !this._autoRun && this.sessions[this.cur] === run.s) this._autoRunTools(run);
      } else if (this._toolRun) {
        this.renderMsgs();
      }
    });
    ipc.on('sys/session', ({ action }) => {
      if (action === 'logout' || action === 'restart' || action === 'shutdown') { this.close(); this.burn(); }
    });

    /* 点击面板外部关闭（托盘 AI 按钮除外，交给 toggle 语义） */
    window.addEventListener('pointerdown', e => {
      if (this._open && !this.root.contains(e.target) && !e.target.closest('.tb-aibtn')) this.close();
    }, true);

    this.loadSessions().then(() => this.renderAll());
    this.renderStatus();
  }

  /* ---------- 上下文 pills ---------- */

  grabContext() {
    const w = wm.active();
    if (!w) return;
    const proc = processMgr.list().find(p => p.pid === w.pid);
    const api = proc?.ctx?.api;
    if (api && typeof api.aiContext === 'function') {
      try {
        const c = api.aiContext();
        if (c && (c.content || c.selection || c.path)) this.ctx = c;
      } catch { /* 应用钩子异常忽略 */ }
    }
  }

  renderPills() {
    const p = this.pillsEl;
    p.innerHTML = '';
    const c = this.ctx;
    if (!c) { p.hidden = true; return; }
    p.hidden = false;
    const label = `${c.kind === 'file' ? '📄' : '✨'} ${c.title || c.path || '上下文'}${c.selection ? ' · 选区' : ''}`;
    p.append(el('span', { class: 'ai-pill', title: c.path || c.title || '' },
      el('span', { class: 'ai-pill-t', text: label }),
      el('button', {
        class: 'ai-pill-x', title: '移除上下文', html: icon('chrome-close', 10),
        onclick: () => { this.ctx = null; this.renderPills(); },
      })));
  }

  /* ---------- 隐私告知 ---------- */

  buildPrivacy() {
    return el('div', { class: 'ai-privacy', hidden: true },
      el('div', { class: 'ai-privacy-card' },
        el('div', { class: 'ai-privacy-tt', text: '🔒 首次使用 AI 前，请了解这几件事' }),
        el('ul', {},
          el('li', { text: '选中的文字、当前文件内容或你输入的问题，会发送给你选择的服务商（如 DeepSeek），用于生成回答。' }),
          el('li', { text: 'API Key 与对话记录只保存在本机浏览器中；导出系统备份默认不包含密钥。' }),
          el('li', { text: 'AI 的改写建议都会先展示 diff，你确认后才会写入文件。' })),
        el('div', { class: 'row', style: { justifyContent: 'flex-end', marginTop: '12px' } },
          el('button', {
            class: 'btn primary', text: '我知道了',
            onclick: () => { settings.set('ai.privacyAcked', true); this.privacyEl.hidden = true; this.input.focus(); },
          }))));
  }

  showPrivacy() {
    if (!this.privacyEl) return;
    this.privacyEl.hidden = false;
    if (!this.privacyEl.isConnected) this.root.append(this.privacyEl);
  }

  /* ---------- 开合 ---------- */

  open() {
    if (this._open) return;
    this._open = true;
    this.root.hidden = false;
    requestAnimationFrame(() => this.root.classList.add('open'));
    this.grabContext();
    if (!settings.get('ai.privacyAcked', false)) this.showPrivacy();
    setTimeout(() => this.input.focus(), 180);
  }

  close() {
    if (!this._open) return;
    this._open = false;
    this.root.classList.remove('open');
    if (!settings.get('ai.history', true)) this.burn();   // 即焚模式：关面板即焚
  }

  toggle() { this._open ? this.close() : this.open(); }

  openWith({ ask, ctx }) {
    this.open();
    if (ctx) { this.ctx = ctx; this.renderPills(); }
    if (ask) {
      this.input.value = ask;
      this.autogrow();
      setTimeout(() => this.send(), 80);
    } else {
      setTimeout(() => this.input.focus(), 120);
    }
  }

  openSettings() {
    import('../../services/apps.js').then(m => m.registry.launch('settings', { section: 'ai' })).catch(() => { });
  }

  /* ---------- 发送（支持工具续跑） ---------- */

  send() {
    if (this._busy) return;
    if (!settings.get('ai.privacyAcked', false)) { this.showPrivacy(); return; }
    const q = this.input.value.trim();
    if (!q) return;
    if (!ai.ready()) { this.openSettings(); return; }

    const s = this.sessions[this.cur] || this.ensureSession();
    if (!s.project) this.currentProject().then(p => { if (p && !s.project) { s.project = p; } });
    const userMsg = { role: 'user', content: q, ts: Date.now() };
    if (this.ctx) userMsg.ctx = { ...this.ctx };
    s.messages.push(userMsg);
    if (s.title === '新会话') {
      s.title = q.slice(0, 24);
      this.sessTxt.textContent = s.title;
    }
    this.ctx = null;
    this.input.value = '';
    this.autogrow();
    this.renderPills();
    this._streamReply(s, 0);
  }

  autogrow() {
    const t = this.input;
    t.style.height = 'auto';
    t.style.height = `${Math.min(150, t.scrollHeight)}px`;
  }
}

/* 其余能力按职责分片，挂到同一个原型上（子模块只导出方法集合，不反向 import 本文件，避免静态环） */
Object.assign(AiPanel.prototype, streamMethods, toolMethods, autoApproveMethods, usageMethods, sessionMethods);
