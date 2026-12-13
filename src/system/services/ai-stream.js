/* NovaOS 系统服务：AI 流式解析（SSE 分帧 · 非流式聚合 · 中止 · 错误分类）
 * 设计文档：docs/ai-design.md §3.2 / §4
 *
 * 为什么单列：分帧与协议事件解析是最容易写错、也最值得单测的一段；
 * 它只依赖 Response 对象，不读配置、不落盘，ai.js 只负责编排与重试。
 */
import { estimateTokens } from './ai-text.js';

export const IDLE_TIMEOUT_MS = 60_000;   // 流式 60s 无新数据视为中断

export function aiError(code, message, extra = {}) {
  const e = new Error(message);
  e.code = code;
  Object.assign(e, extra);
  return e;
}

/** HTTP 状态 → 用户可读错误（401/403 密钥、404 endpoint·模型、429 限流、其余通用） */
export function classifyHttpError(c, status, bodyText = '') {
  if (status === 401 || status === 403) {
    return aiError('AI_AUTH', 'API Key 无效或已过期，请到 设置 → AI 服务 检查。', { status, hint: 'settings' });
  }
  if (status === 404) {
    return aiError('AI_NOT_FOUND', `endpoint 或模型名可能有误（请求了 ${c.endpoint} · ${c.model}）。`, { status });
  }
  if (status === 429) {
    return aiError('AI_RATE', '额度不足或触发限流，请稍后再试。', { status });
  }
  return aiError('AI_HTTP', `服务商返回 HTTP ${status}${bodyText ? `：${bodyText.slice(0, 160)}` : ''}`, { status });
}

/* 把 SSE 帧解析为 JSON 事件（无依赖，~40 行核心） */
function parseSseFrame(frame) {
  const dataLines = [];
  for (const line of frame.split('\n')) {
    if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  return dataLines.length ? dataLines.join('\n') : null;
}

export async function* sseFrames(body, signal) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  try {
    while (true) {
      if (signal?.aborted) throw aiError('AI_ABORTED', '已停止生成');
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      buf = buf.replace(/\r\n/g, '\n');   // SSE 允许 \r\n 分帧，统一成 \n 再找空行
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const data = parseSseFrame(frame);
        if (data) yield data;
      }
    }
    if (buf.trim()) {
      const data = parseSseFrame(buf);
      if (data) yield data;
    }
  } finally {
    try { reader.releaseLock?.(); } catch { /* 已关闭 */ }
  }
}

/* 非流式：测试连接 / 简短指令用 */
export async function readWhole(c, res) {
  let json;
  try { json = JSON.parse(await res.text()); }
  catch { return { text: '', model: c.model, inTokens: 0, outTokens: 0 }; }
  const text = c.protocol === 'anthropic'
    ? (json.content || []).filter(b => b.type === 'text').map(b => b.text).join('')
    : (json.choices?.[0]?.message?.content ?? '');
  const inTokens = json.usage?.prompt_tokens ?? json.usage?.input_tokens ?? estimateTokens(text);
  const outTokens = json.usage?.completion_tokens ?? json.usage?.output_tokens ?? estimateTokens(text);
  return { text, model: json.model || c.model, inTokens, outTokens };
}

/* 流式：SSE 分帧 → delta 回调（等待期不占 CPU，渲染分帧交给调用方） */
export async function readStream(c, res, { onDelta, signal, armIdle } = {}) {
  const isAnthropic = c.protocol === 'anthropic';
  let full = '';
  let inTokens = 0, outTokens = 0;
  let model = c.model;
  try {
    for await (const data of sseFrames(res.body, signal)) {
      armIdle?.();
      if (signal?.aborted) throw aiError('AI_ABORTED', '已停止生成');
      if (data === '[DONE]') break;
      let ev;
      try { ev = JSON.parse(data); } catch { continue; }
      if (isAnthropic) {
        if (ev.type === 'message_start') inTokens = ev.message?.usage?.input_tokens ?? inTokens;
        if (ev.type === 'message_delta') { outTokens = ev.usage?.output_tokens ?? outTokens; model = ev.model || model; }
        if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) {
          full += ev.delta.text;
          onDelta?.(ev.delta.text, full);
        }
      } else {
        if (ev.usage) { inTokens = ev.usage.prompt_tokens ?? inTokens; outTokens = ev.usage.completion_tokens ?? outTokens; }
        if (ev.model) model = ev.model;
        const delta = ev.choices?.[0]?.delta?.content;
        if (delta) { full += delta; onDelta?.(delta, full); }
      }
    }
  } catch (e) {
    const aborted = e.code === 'AI_ABORTED' || e.name === 'AbortError';
    if (aborted || full) {
      /* 连接中断 / 主动停止但已有部分回复：保留内容并标记 */
      if (!full) throw aiError('AI_ABORTED', '已停止生成');
      return { text: full, model, inTokens: inTokens || estimateTokens(full), outTokens, interrupted: true };
    }
    throw e;
  }
  return {
    text: full, model,
    inTokens: inTokens || estimateTokens(full), outTokens,
  };
}
