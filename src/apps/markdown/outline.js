/* Markdown 文档辅助：标题大纲、字数统计、任务复选框切换
 * 纯函数，供编辑器 UI 与单元测试使用。
 */

function stripInline(s) {
  return String(s)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__|~~)(.*?)\1/g, '$2')
    .replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, '$1$2')
    .replace(/(^|[^_])_([^_\s][^_]*?)_(?!_)/g, '$1$2')
    .replace(/\\([\\`*{}[\]()#+\-.!_>])/g, '$1')
    .trim();
}

/** 抽取 ATX 标题（跳过围栏代码块，支持引用块里的标题） */
export function outlineOf(src) {
  const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let inFence = false;
  lines.forEach((raw, i) => {
    if (/^\s{0,3}```/.test(raw)) { inFence = !inFence; return; }
    if (inFence) return;
    const line = raw.replace(/^(?:\s{0,3}>\s*)+/, '');
    const m = /^(#{1,6})\s+(.*?)\s*$/.exec(line);
    if (!m) return;
    const text = stripInline(m[2].replace(/\s+#+\s*$/, '').trim());
    out.push({ level: m[1].length, text: text || '未命名标题', line: i + 1 });
  });
  return out;
}

/** 字数与预计阅读时间：中文按字、拉丁按词，约 300 单位/分钟 */
export function statsOf(src) {
  const text = String(src ?? '');
  const lines = text ? text.replace(/\r\n?/g, '\n').split('\n').length : 0;
  const cjk = (text.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  const latin = (text.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, ' ')
    .match(/[A-Za-z0-9]+(?:['’_-][A-Za-z0-9]+)*/g) || []).length;
  const words = cjk + latin;
  return {
    lines,
    chars: text.length,
    words,
    minutes: words ? Math.max(1, Math.ceil(words / 300)) : 0,
    headings: outlineOf(text).length,
  };
}

/** 切换第 index 个任务项（- [ ] / - [x]），返回新文本；找不到返回 null */
export function toggleTaskAt(src, index) {
  const re = /^(\s*(?:[-*+]|\d+[.)])\s+)\[( |x|X)\]/gm;
  let i = 0;
  const m = [...String(src ?? '').matchAll(re)];
  if (!m[index]) return null;
  const hit = m[index];
  const at = hit.index + hit[1].length + 1;
  const next = hit[2] === ' ' ? 'x' : ' ';
  const text = String(src);
  return text.slice(0, at) + next + text.slice(at + 1);
}
