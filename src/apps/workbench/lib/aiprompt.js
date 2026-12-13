/* 代码工作台 · AI 编辑提示词组装（纯逻辑，无 DOM，便于单测）
 *
 * 目标：让模型只看到项目清单、当前文件、选区与其它打开文件，并按预算截断，
 * 避免用户打开几十个文件时请求体无限膨胀。协议本身在 lib/aiedit.js。
 */
export const AI_FILE_MAX = 30000;
export const AI_REF_MAX = 8000;
export const AI_REF_TOTAL = 40000;
export const AI_EDIT_SYSTEM = [
  '你是 NovaOS 代码工作台的编辑助手。用户会用自然语言要求修改代码。',
  '只输出一个 ```nova-edit 代码块，内容是 JSON：{"edits":[...],"note":"一句话说明"}。不要输出 diff 或其它代码块。',
  '每个 edit 二选一：',
  '- 精确替换：{"path":"相对项目根的路径","find":"原文片段（必须与文件逐字一致，含缩进，且在文件中唯一出现）","replace":"替换后的文本"}',
  '- 整文件写入：{"path":"...","content":"完整文件内容"}（用于新建文件或大范围重写，必须给完整内容，不能省略）',
  '路径一律相对项目根；可以返回多条 edits 完成跨文件修改；find 尽量短但能唯一定位；不确定的文件不要臆造。',
].join('\n');

/** 项目内相对路径（供提示词与预览卡片显示） */
export function projectRel(root, p) {
  const base = String(root || '').replace(/\/+$/, '') || '/';
  const s = String(p || '').replace(/\\/g, '/');
  return base !== '/' && s.startsWith(base + '/') ? s.slice(base.length + 1) : s.replace(/^\/+/, '');
}

/**
 * @param {object} p
 * @param {string} p.root 项目根
 * @param {{path: string, text: string}} p.tab 当前文件
 * @param {Array<{path: string, text: string}>} p.tabs 全部打开的文件
 * @param {string} [p.selection] 当前选区
 * @param {Array<{name: string, type: string}>} [p.listing] 项目根第一层条目
 * @param {string} [p.instruction] 用户指令
 * @returns {Array<{role: string, content: string}>}
 */
export function buildAiMessages({ root, tab, tabs = [], selection = '', listing = [], instruction = '' }) {
  const lines = [
    `项目根：${root}`,
    `当前文件：${projectRel(root, tab.path)}`,
    `用户指令：${instruction}`,
  ];
  if (listing.length) {
    lines.push(`<project>\n${listing.slice(0, 40).map(n => n.name + (n.type === 'dir' ? '/' : '')).join('\n')}\n</project>`);
  }
  lines.push(`<file path="${projectRel(root, tab.path)}">\n${tab.text.slice(0, AI_FILE_MAX)}\n</file>`);
  if (selection) lines.push(`<selection>\n${selection.slice(0, AI_FILE_MAX)}\n</selection>`);
  let budget = AI_REF_TOTAL;
  const refs = [];
  for (const o of tabs) {
    if (o === tab || budget <= 0) continue;
    const body = o.text.slice(0, Math.min(AI_REF_MAX, budget));
    budget -= body.length;
    refs.push(`<file path="${projectRel(root, o.path)}">\n${body}\n</file>`);
  }
  if (refs.length) lines.push(`<other_open_files>\n${refs.join('\n')}\n</other_open_files>`);
  return [
    { role: 'system', content: AI_EDIT_SYSTEM },
    { role: 'user', content: lines.join('\n\n') },
  ];
}
