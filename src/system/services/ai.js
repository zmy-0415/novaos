/* NovaOS 系统服务：AI Hub —— provider 配置 · 密钥管理 · 会话确认 · 用量审计
 * 设计文档：docs/ai-design.md §3
 * 原则：浏览器直连 LLM API（零后端）；上层（面板/终端/编辑器/用户应用）一律经本服务，
 * 不直接 fetch LLM。拆分后各司其职：
 *   ai-providers.js 预设表与请求体（openai/anthropic 差异）
 *   ai-stream.js    SSE 分帧、中止、错误分类
 *   ai-tools.js     Agent 工具协议（nova-tool 代码块 · 路径授权）
 *   ai-usage.js     用量统计与 /system/ai-usage.json 落盘
 *   ai-text.js      token 估算与上下文包裹
 * 状态（配置 / 会话 / 用量 / 进行中的请求）只有这一份，子模块不持有状态。
 */
import { ipc } from '../../kernel/bus.js';
import { settings } from './settings.js';
import { secrets, SECRETS_PATH } from './secrets.js';
import { AI_PROVIDERS, buildRequest, providerPreset } from './ai-providers.js';
import { aiError, classifyHttpError, readStream, readWhole, IDLE_TIMEOUT_MS } from './ai-stream.js';
import { estimateTokens, contextBlock } from './ai-text.js';
import { appendUsage, loadUsage, monthUsage as summarizeUsage, saveUsage, USAGE_SAVE_DELAY } from './ai-usage.js';
import { createNet } from '../../driver/net.fetch.js';

/* 网络细节（中止/超时/错误归一）交给驱动；AI 层只关心成功/失败与流式读取 */
const net = createNet();
import {
  TOOL_FENCE, MAX_TOOL_ROUNDS, TOOL_MAX_CALLS, TOOL_MAX_CONTENT,
  toolPathAllowed, checkToolPath, cleanToolPath, normalizeToolCall, parseToolJson,
  toolSystemPrompt, TOOL_SYSTEM_PROMPT, firstBalancedJson, parseToolCalls, listToolCards,
} from './ai-tools.js';

/* 对外导出全部保留（名字与语义与拆分前一致）：上层与 tools/test_ai.mjs 按名取用 */
export { AI_PROVIDERS, estimateTokens, contextBlock };
export {
  TOOL_FENCE, MAX_TOOL_ROUNDS, TOOL_MAX_CALLS, TOOL_MAX_CONTENT,
  toolPathAllowed, checkToolPath, cleanToolPath, normalizeToolCall, parseToolJson,
  toolSystemPrompt, TOOL_SYSTEM_PROMPT, firstBalancedJson, parseToolCalls, listToolCards,
};

const RETRY_BACKOFF_MS = 1500;      // 429 / 网络错误自动重试 1 次

class AiHub {
  constructor() {
    this.usage = [];            // { ts, appId, provider, model, inTokens, outTokens }
    this.activeController = null;
    this._sessionOk = new Set();   // 本次登录内已二次确认的用户应用
    this._confirm = null;          // shell 层会话级确认对话框
    this._saveTimer = null;
    this._usageLoaded = false;
  }

  async init() {
    if (this._usageLoaded) return this;
    this._usageLoaded = true;
    const [rows] = await Promise.all([
      loadUsage(),
      secrets.init().then(() => this._migrateLegacyKeys()),
    ]);
    this.usage = rows;
    return this;
  }

  /** 一次性迁移：老版本把 apiKey 混在 settings 的 ai.providers 里 */
  _migrateLegacyKeys() {
    const all = settings.get('ai.providers', {}) || {};
    let moved = 0;
    const next = {};
    for (const [id, rec] of Object.entries(all)) {
      const { apiKey, ...rest } = rec || {};
      if (apiKey && !secrets.get(id)) { secrets.set(id, 'apiKey', apiKey); moved++; }
      if (Object.keys(rest).length) next[id] = rest;
    }
    if (moved) {
      settings.set('ai.providers', next);
      console.log(`[ai] ${moved} 个 API Key 已从 settings 迁移到密钥仓 ${SECRETS_PATH}`);
    }
  }

  /* ---------------- 配置 ---------------- */

  /** 预设 + 用户改写合并后的 provider 描述 */
  cfg(id = this.activeId()) {
    const preset = providerPreset(id) || AI_PROVIDERS[0];
    const user = (settings.get('ai.providers', {}) || {})[preset.id] || {};
    return {
      ...preset,
      endpoint: user.endpoint ?? preset.endpoint,
      model: user.model ?? preset.defaultModel,
      apiKey: secrets.get(preset.id) || user.apiKey || '',
      keyOptional: preset.keyOptional || preset.id === 'ollama',
    };
  }
  activeId() { return settings.get('ai.provider', 'deepseek'); }
  list() { return AI_PROVIDERS.map(p => this.cfg(p.id)); }

  /** 当前 provider 描述 { id, name, model } */
  active() {
    const c = this.cfg();
    return { id: c.id, name: c.name, model: c.model, endpoint: c.endpoint, protocol: c.protocol };
  }

  /** 是否已配置可用的 provider（本地 Ollama / 自定义反代允许无 key） */
  ready() {
    const c = this.cfg();
    return Boolean(c.endpoint) && (c.keyOptional || Boolean(c.apiKey));
  }

  saveProvider(id, patch) {
    /* 密钥走密钥仓（/system/secrets.json），其余配置留在 settings：settings 会被快照、
       导出、搜索索引碰到，密钥不该跟着到处走 */
    if ('apiKey' in (patch || {})) secrets.set(id, 'apiKey', patch.apiKey);
    const { apiKey, ...cfgPatch } = patch || {};
    const all = { ...(settings.get('ai.providers', {}) || {}) };
    all[id] = { ...(all[id] || {}), ...cfgPatch };
    delete all[id].apiKey;
    /* 值与预设相同时清存用户覆盖，保持配置最小化 */
    const preset = providerPreset(id);
    if (all[id].endpoint === preset?.endpoint) delete all[id].endpoint;
    if (all[id].model === preset?.defaultModel) delete all[id].model;
    if (!Object.keys(all[id]).length) delete all[id];
    settings.set('ai.providers', all);
    ipc.emit('sys/ai-status', { event: 'provider-changed', id });
  }
  setActive(id) {
    settings.set('ai.provider', id);
    ipc.emit('sys/ai-status', { event: 'provider-changed', id });
  }

  /* ---------------- 会话级二次确认（用户应用） ---------------- */

  /** shell 层注册确认 UI：async ({ appId, title }) → boolean；未注册（无头环境）默认放行 */
  setConfirmHandler(fn) { this._confirm = typeof fn === 'function' ? fn : null; }

  async _confirmOnce(appId, title) {
    if (!appId) return true;
    if (this._sessionOk.has(appId)) return true;
    if (!this._confirm) return true;
    const ok = await this._confirm({ appId, title: title || appId });
    if (ok) this._sessionOk.add(appId);
    return ok;
  }

  /** 注销/锁屏清理：本次登录内的确认记忆作废，进行中的请求中止 */
  endSession() {
    this._sessionOk.clear();
    this.activeController?.abort();
    this.activeController = null;
  }

  /* ---------------- 核心对话 ---------------- */

  /**
   * chat(messages, opts) —— 上层唯一对话入口
   * @param messages [{ role: 'system'|'user'|'assistant', content }]
   * @param opts { stream=true, onDelta(text), signal, temperature, maxTokens,
   *               appId='system', appTitle }   // appId 用于用量审计与会话级确认
   * @returns { text, model, provider, inTokens, outTokens, interrupted }
   */
  async chat(messages, opts = {}) {
    const { stream = true, onDelta, signal, temperature, maxTokens, appId = 'system', appTitle } = opts;
    if (!this.ready()) {
      throw aiError('AI_NOT_CONFIGURED', '尚未配置 AI 服务：请在 设置 → AI 服务 里选择服务商并填入 API Key。');
    }
    if (appId && appId !== 'system') {
      const ok = await this._confirmOnce(appId, appTitle);
      if (!ok) throw aiError('AI_CONFIRM_DENIED', '用户拒绝了本次 AI 调用。');
    }
    const c = this.cfg();
    if (c.protocol === 'webllm') {
      throw aiError('AI_UNSUPPORTED', 'WebLLM 本地推理为预留接口，本期未实现。');
    }

    const controller = new AbortController();
    this.activeController = controller;
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', () => controller.abort(), { once: true });
    }
    /* 流式 60s 无新数据 → 中止（网络抖动兜底） */
    let idleTimer = 0;
    const armIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => controller.abort(new Error('idle-timeout')), IDLE_TIMEOUT_MS);
    };

    try {
      let lastNetErr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          armIdle();   // 等待响应头期间同样计时：服务端挂住时不能永远停在"生成中"
          const r = await this._attempt(c, messages, { stream, onDelta, signal: controller.signal, temperature, maxTokens, armIdle });
          clearTimeout(idleTimer);   // 停表
          this._record({ appId, provider: c.id, model: r.model, inTokens: r.inTokens, outTokens: r.outTokens });
          return r;
        } catch (e) {
          if (e.code === 'AI_ABORTED') throw e;
          const retryable = e.code === 'AI_RATE' || e.code === 'AI_NETWORK';
          if (retryable && attempt === 0 && !controller.signal.aborted) {
            lastNetErr = e;
            await new Promise(r => setTimeout(r, RETRY_BACKOFF_MS));
            if (controller.signal.aborted) throw aiError('AI_ABORTED', '已停止生成');
            continue;
          }
          throw e;
        }
      }
      throw lastNetErr || aiError('AI_NETWORK', '请求失败');
    } finally {
      clearTimeout(idleTimer);
      if (this.activeController === controller) this.activeController = null;
    }
  }

  /** 单次请求（重试由 chat 的循环负责）：协议构造 → fetch → 读流/读整体 */
  async _attempt(c, messages, { stream, onDelta, signal, temperature, maxTokens, armIdle }) {
    const { url, headers, body } = buildRequest(c, messages, { stream, temperature, maxTokens });
    let res;
    try {
      res = await net.fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
    } catch (e) {
      /* net 驱动把 fetch 的 AbortError 归一成 NetError，原始错误挂在 cause 上 */
      if (e.name === 'AbortError' || e?.cause?.name === 'AbortError') throw aiError('AI_ABORTED', '已停止生成');
      throw aiError('AI_NETWORK', '该服务商可能不允许浏览器直连，或网络不可用。', { cause: e });
    }
    if (!res.ok) {
      let bodyText = '';
      try { bodyText = (await res.text()).slice(0, 400); } catch { /* 忽略 */ }
      throw classifyHttpError(c, res.status, bodyText);
    }
    if (!stream) return readWhole(c, res);
    return readStream(c, res, { onDelta, signal, armIdle });
  }

  /* ---------------- 设置页「测试连接」 ---------------- */

  /** test(providerId) → { ok, model, reply? , message? }；providerId 省略则测当前激活 provider */
  async test(providerId) {
    try {
      const c = providerId ? this.cfg(providerId) : this.cfg();
      const res = await this._attempt(c, [{ role: 'user', content: '请用一句中文问候回复我（不超过 20 字），不要任何解释。' }],
        { stream: false, maxTokens: 64 });
      return { ok: true, model: res.model, reply: res.text.trim() };
    } catch (e) {
      return { ok: false, message: e.message, code: e.code };
    }
  }

  /* ---------------- 用量审计（§3.7） ---------------- */

  _record(entry) {
    this.usage = appendUsage(this.usage, { ts: Date.now(), ...entry });
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      saveUsage(this.usage).catch(e => console.warn('[ai] 用量落盘失败', e));
    }, USAGE_SAVE_DELAY);
    ipc.emit('sys/ai-usage', this.monthUsage());
    ipc.emit('sys/ai-status', { event: 'usage', ...entry });
  }

  /** 本月用量统计：{ count, inTokens, outTokens, byApp: { appId: { count, tokens } } } */
  monthUsage(now = new Date()) { return summarizeUsage(this.usage, now); }
}

export const ai = new AiHub();
