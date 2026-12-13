/* NovaOS 系统服务：AI Provider 预设与请求体构造
 * 设计文档：docs/ai-design.md §3.3
 *
 * 为什么单列：openai 与 anthropic 两种协议的差异（URL / header / body 结构）只在这里出现，
 * 上层（ai.js / 面板 / 终端 / 编辑器）一律无感。本模块无状态、不读 settings、不发请求。
 */

/* ---------------- 内置 Provider 预设（§3.3） ----------------
 * browserDirect: true 已知可直连 | null 以实测为准（仅提示，以「测试连接」实测为准） */
export const AI_PROVIDERS = [
  { id: 'deepseek', name: 'DeepSeek', endpoint: 'https://api.deepseek.com/v1', protocol: 'openai', defaultModel: 'deepseek-chat', browserDirect: true },
  { id: 'moonshot', name: 'Kimi', endpoint: 'https://api.moonshot.cn/v1', protocol: 'openai', defaultModel: 'moonshot-v1-8k', browserDirect: true },
  { id: 'dashscope', name: '通义千问', endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1', protocol: 'openai', defaultModel: 'qwen-plus', browserDirect: null },
  { id: 'openai', name: 'OpenAI', endpoint: 'https://api.openai.com/v1', protocol: 'openai', defaultModel: 'gpt-4o-mini', browserDirect: true },
  { id: 'anthropic', name: 'Anthropic', endpoint: 'https://api.anthropic.com/v1', protocol: 'anthropic', defaultModel: 'claude-sonnet-4-20250514', browserDirect: true },
  { id: 'ollama', name: 'Ollama（本地）', endpoint: 'http://localhost:11434/v1', protocol: 'openai', defaultModel: 'qwen2.5:7b', browserDirect: true, keyOptional: true },
  { id: 'custom', name: '自定义', endpoint: '', protocol: 'openai', defaultModel: '', browserDirect: null, keyOptional: true },
];

export function providerPreset(id) {
  return AI_PROVIDERS.find(p => p.id === id) || null;
}

/**
 * 构造一次对话请求：{ url, headers, body }。
 * anthropic：system 提到顶层、消息列表里剔除 system、max_tokens 必填；
 * openai：system 作为普通消息、流式时带 stream_options.include_usage 拿用量。
 */
export function buildRequest(c, messages, { stream, temperature, maxTokens } = {}) {
  const headers = { 'Content-Type': 'application/json' };

  if (c.protocol === 'anthropic') {
    if (c.apiKey) headers['x-api-key'] = c.apiKey;
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
    const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
    const body = {
      model: c.model,
      max_tokens: maxTokens || 2048,
      stream,
      ...(system ? { system } : {}),
      messages: messages.filter(m => m.role !== 'system').map(m => ({ role: m.role, content: m.content })),
    };
    return { url: `${c.endpoint.replace(/\/+$/, '')}/messages`, headers, body };
  }

  if (c.apiKey) headers.Authorization = `Bearer ${c.apiKey}`;
  const body = {
    model: c.model,
    messages,
    stream,
    ...(temperature != null ? { temperature } : {}),
    ...(stream ? { stream_options: { include_usage: true } } : { max_tokens: maxTokens || 2048 }),
  };
  return { url: `${c.endpoint.replace(/\/+$/, '')}/chat/completions`, headers, body };
}
