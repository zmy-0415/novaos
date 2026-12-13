/* NovaOS 批量查找替换 —— 核心引擎（纯函数 + 依赖注入，无 DOM，node 可测）
 * fs 注入约定：{ list(path, {hidden}) → nodes[], read(path) → string }
 * record/write 注入约定：applyReplacements 接收 { record(path, content), write(path, content) }
 *（应用侧传 vfs/history，测试侧传桩，库本身不 import 任何服务，kernel/vfs 只取纯判定函数）。
 */
import { isBinaryNode, isDataUrl } from '../../../system/sdk/vfs-model.js';

import { compileGlobs, matchAny, matchDirPrune, splitPatternList } from './glob.js';

export const LIMITS = {
  MAX_PATTERN_LEN: 2000,       // 搜索串长度上限（缓解灾难性回溯的输入面）
  MAX_CONTENT_LEN: 4 * 1024 * 1024, // 单文件内容硬上限（超过直接跳过，不入替换）
  MAX_HITS_PER_FILE: 1000,     // 单文件命中上限：超限该文件禁止应用（防误伤 + 防卡死）
  DEFAULT_MAX_BYTES: 512 * 1024,
  DEFAULT_MAX_FILES: 3000,
};

export const DEFAULT_TODO_TAGS = ['TODO', 'FIXME', 'HACK', 'XXX', 'BUG', '@deprecated'];

const msgOf = (e) => String(e?.message || e || '未知错误');

/** 范围选项归一化：字符串 glob 自动按逗号拆分，补默认值 */
export function normalizeScope(o = {}) {
  const toList = (v) => Array.isArray(v) ? v.map(String).map(s => s.trim()).filter(Boolean) : splitPatternList(v);
  return {
    root: String(o.root || '/'),
    includes: toList(o.includes),
    excludes: toList(o.excludes),
    maxFileBytes: Number(o.maxFileBytes) > 0 ? Number(o.maxFileBytes) : LIMITS.DEFAULT_MAX_BYTES,
    maxFiles: Number(o.maxFiles) > 0 ? Number(o.maxFiles) : LIMITS.DEFAULT_MAX_FILES,
    includeHidden: !!o.includeHidden,
    skipBinary: o.skipBinary !== false,
  };
}

export function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 编译搜索选项 → RegExp。
 * 返回 { ok:true, re } 或 { ok:false, error }（非法正则/空串返回结构化错误，不抛异常）。
 * 全词边界按 ASCII 词字符判定（CJK 之间不阻断，中文整句视为一段，符合直觉）。
 */
export function buildMatcher(opts = {}) {
  const { search, regex = false, caseSensitive = true, wholeWord = false, multiline = false } = opts;
  const q = String(search ?? '');
  if (!q) return { ok: false, error: '搜索内容不能为空' };
  if (q.length > LIMITS.MAX_PATTERN_LEN) return { ok: false, error: `搜索内容过长（上限 ${LIMITS.MAX_PATTERN_LEN} 字符）` };
  let core;
  if (regex) {
    core = q;
  } else {
    core = escapeRegExp(q);
  }
  let src = core;
  if (wholeWord) {
    src = `(?<![A-Za-z0-9_$])(?:${core})(?![A-Za-z0-9_$])`;
  }
  const flags = 'g' + (caseSensitive ? '' : 'i') + (multiline ? 'm' : '');
  try {
    return { ok: true, re: new RegExp(src, flags) };
  } catch (e) {
    return { ok: false, error: `正则表达式无效：${msgOf(e)}` };
  }
}

/**
 * 替换串预处理：\n/\t/\r/\\ 展开（两种模式都做）；
 * 字面量模式下再把 $ 转成 $$，防止 "$&" 被当成"插入原文"。
 * 正则模式保留 $1/$& 语义（由 String.replace 原生处理）。
 */
export function expandReplacement(text, { regex = false } = {}) {
  let s = String(text ?? '')
    .replace(/\\r/g, '\r')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\\\/g, '\\');
  if (!regex) s = s.replace(/\$/g, '$$$$');
  return s;
}

/** 计算 offset 所在行（lineStarts 升序，游标随命中单调前进） */
function locate(lines, lineStarts, offset, cursor) {
  let i = cursor;
  while (i + 1 < lineStarts.length && lineStarts[i + 1] <= offset) i++;
  return i;
}

function splitWithStarts(content) {
  const lines = content.split('\n');
  const starts = new Array(lines.length);
  let acc = 0;
  for (let i = 0; i < lines.length; i++) { starts[i] = acc; acc += lines[i].length + 1; }
  return { lines, starts };
}

/**
 * 对单文件内容计算命中列表。
 * → { hits: [{ lineNo, col, match, line }], count, truncated }
 * truncated：命中数达到 maxHits（默认 1000）即停止，该文件应禁止直接应用替换。
 * 零宽命中（如 x*）自动前进 lastIndex，防止死循环。
 */
export function findHits(content, re, { maxHits = LIMITS.MAX_HITS_PER_FILE } = {}) {
  const text = String(content ?? '');
  const rx = new RegExp(re.source, re.flags);
  const { lines, starts } = splitWithStarts(text);
  const hits = [];
  let cursor = 0;
  let truncated = false;
  let m;
  while ((m = rx.exec(text)) !== null) {
    if (m[0] === '') rx.lastIndex++;           // 零宽命中防死循环
    if (hits.length >= maxHits) { truncated = true; break; }
    cursor = locate(lines, starts, m.index, cursor);
    hits.push({
      lineNo: cursor + 1,
      col: m.index - starts[cursor] + 1,
      match: m[0],
      line: lines[cursor],
    });
  }
  return { hits, count: hits.length, truncated };
}

/**
 * 对单文件内容计算替换结果（试运行核心）。
 * → { newContent, count, changed, truncated }
 * 命中数超过 maxHits 时不产出新内容（truncated:true），由调用方决定跳过。
 */
export function replaceIn(content, re, replacement, { maxHits = LIMITS.MAX_HITS_PER_FILE } = {}) {
  const text = String(content ?? '');
  const { count, truncated } = findHits(text, re, { maxHits: maxHits + 1 });
  if (truncated) return { newContent: text, count, changed: false, truncated: true };
  const rx = new RegExp(re.source, re.flags);
  const newContent = text.replace(rx, replacement);
  return { newContent, count, changed: newContent !== text, truncated: false };
}

/**
 * 遍历扫描：目录栈式迭代，glob/大小/二进制/隐藏过滤 + 分批让帧 + 进度 + 取消。
 * handlers:
 *   onFile({ path, rel, node, content, size })  每个纳入文件回调（可 async）
 *   onProgress(summary)                         每 yieldEvery 个文件回调一次
 *   shouldStop() → boolean                      取消判定
 *   yieldEvery = 200                            每处理 N 个文件让出一帧（挂载宿主目录建议 50）
 *   tick = () => Promise                        让帧原语（默认 setTimeout 0）
 * 只读标签/桥接错误：fs.list / fs.read 抛错记入 summary.errors，不中断整体扫描。
 */
export async function scanFiles(scope, fs, handlers = {}) {
  const s = normalizeScope(scope);
  const inc = compileGlobs(s.includes);
  const exc = compileGlobs(s.excludes);
  const onFile = handlers.onFile || (() => { });
  const onProgress = handlers.onProgress || null;
  const shouldStop = handlers.shouldStop || (() => false);
  const yieldEvery = Math.max(1, handlers.yieldEvery ?? 200);
  const tick = handlers.tick || (() => new Promise(r => setTimeout(r, 0)));
  const root = String(s.root || '/').replace(/\/+$/, '') || '/';
  const summary = {
    files: 0, dirs: 0, bytes: 0, truncated: false, cancelled: false,
    skipped: { binary: 0, size: 0, exclude: 0, hidden: 0, other: 0 },
    errors: [],
  };
  let processed = 0;
  let sinceYield = 0;
  const stack = [{ path: root, rel: '' }];

  outer:
  while (stack.length) {
    const dir = stack.pop();
    if (shouldStop()) { summary.cancelled = true; break; }
    let entries = [];
    try { entries = await fs.list(dir.path, { hidden: true }) || []; }
    catch (e) { summary.errors.push({ path: dir.path, error: msgOf(e) }); continue; }
    summary.dirs++;
    for (const e of entries) {
      const name = String(e?.name || '');
      if (!name) continue;
      if (!s.includeHidden && (e.hidden || name.startsWith('.'))) { summary.skipped.hidden++; continue; }
      const cpath = dir.path === '/' ? `/${name}` : `${dir.path}/${name}`;
      const crel = dir.rel ? `${dir.rel}/${name}` : name;
      if (e.type === 'dir') {
        if (matchDirPrune(exc, crel)) { summary.skipped.exclude++; continue; }
        stack.push({ path: cpath, rel: crel });
        continue;
      }
      processed++;
      if (processed > s.maxFiles) { summary.truncated = true; break outer; }
      if (inc.length && !matchAny(inc, crel)) { summary.skipped.exclude++; continue; }
      if (matchAny(exc, crel)) { summary.skipped.exclude++; continue; }
      if ((Number(e.size) || 0) > s.maxFileBytes || (Number(e.size) || 0) > LIMITS.MAX_CONTENT_LEN) { summary.skipped.size++; continue; }
      if (s.skipBinary && isBinaryNode(name, e.mime)) { summary.skipped.binary++; continue; }
      let content;
      try { content = await fs.read(cpath); }
      catch (err) { summary.errors.push({ path: cpath, error: msgOf(err) }); continue; }
      if (typeof content !== 'string') { summary.skipped.other++; continue; }
      if (content.length > s.maxFileBytes) { summary.skipped.size++; continue; }
      if (s.skipBinary && isDataUrl(content)) { summary.skipped.binary++; continue; }
      summary.files++;
      summary.bytes += content.length;
      try { await onFile({ path: cpath, rel: crel, node: e, content, size: content.length }); }
      catch (err) { summary.errors.push({ path: cpath, error: msgOf(err) }); }
      if (shouldStop()) { summary.cancelled = true; break outer; }
      if (++sinceYield >= yieldEvery) {
        sinceYield = 0;
        if (onProgress) onProgress(summary);
        await tick();
      }
    }
  }
  if (onProgress) onProgress(summary);
  return summary;
}

/**
 * 应用替换结果。files: [{ path, node, oldContent, newContent, count }]
 * 防呆顺序：逐文件 record(old) → write(new)；record 失败/超限不阻断写入（返回 false 计数）。
 * → { applied, replaced, recorded, failed: [{ path, error }] }
 */
export async function applyReplacements(files, { record = null, write, source = '批量替换' } = {}) {
  const out = { applied: 0, replaced: 0, recorded: 0, failed: [] };
  for (const f of files || []) {
    try {
      if (record) {
        const ok = await record(f.path, f.oldContent, { source });
        if (ok) out.recorded++;
      }
      await write(f.path, f.newContent, f.node || undefined);
      out.applied++;
      out.replaced += f.count | 0;
    } catch (e) {
      out.failed.push({ path: f.path, error: msgOf(e) });
    }
  }
  return out;
}

/**
 * 撤销一次批量替换：在每个文件的 history 里找 source 匹配、时间不早于 since、
 * 内容等于替换前快照的版本（内容对不上则退而取最近一条匹配来源的），用 restore 恢复。
 * history: { list(path), restore(path, id) }
 */
export async function undoBatch(files, { history, since = 0, source = '批量替换' } = {}) {
  const out = { restored: [], skipped: [] };
  for (const f of files || []) {
    try {
      const versions = await history.list(f.path);
      const candidates = versions.filter(v => v.source === source && v.t >= since);
      const hit = candidates.find(v => v.content === f.oldContent) || candidates[0];
      if (!hit) { out.skipped.push(f.path); continue; }
      await history.restore(f.path, hit.id);
      out.restored.push(f.path);
    } catch (e) {
      out.skipped.push(f.path);
    }
  }
  return out;
}

/* ---------------- TODO 扫描 ---------------- */

/** 由标签集合构造逐行匹配正则（标签按长度降序，保证 @deprecated 优先于部分匹配） */
export function buildTodoRegex(tags = DEFAULT_TODO_TAGS, { caseSensitive = false } = {}) {
  const alts = [...new Set((tags || []).map(t => String(t).trim()).filter(Boolean))]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|');
  if (!alts) return null;
  const flags = 'g' + (caseSensitive ? '' : 'i');
  try {
    return new RegExp(`(?:^|[^\\w$.])(${alts})(?![A-Za-z])(?:\\s*[（(]\\s*([^）)]{1,60}?)\\s*[）)])?(?:\\s*\\[\\s*([^\\]]{1,60}?)\\s*\\])?\\s*[:：!！]?\\s*(?:@([A-Za-z0-9_.\\-]{1,40}))?\\s*(.*?)\\s*$`, flags);
  } catch { return null; }
}

/**
 * 扫描一段文本里的 TODO 标记。
 * → [{ lineNo, col, tag, owner, body }]
 * 兼容写法：// TODO: x、// TODO(张三): x、// TODO [P1] @alice x、# FIXME：x、<!-- @deprecated 说明 -->。
 * owner 依次从 (name) / [name] / @name 解析（[name] 视为优先级/分类也算负责人位）。
 */
export function collectTodos(content, tags = DEFAULT_TODO_TAGS, opts = {}) {
  const rx = typeof tags === 'object' && tags?.source !== undefined ? tags : buildTodoRegex(tags, opts);
  const out = [];
  if (!rx) return out;
  const lines = String(content ?? '').split('\n');
  for (let li = 0; li < lines.length && out.length < LIMITS.MAX_HITS_PER_FILE * 20; li++) {
    const line = lines[li].replace(/\r$/, '');
    rx.lastIndex = 0;
    let m;
    while ((m = rx.exec(line)) !== null) {
      const paren = (m[2] || '').trim();
      const bracket = (m[3] || '').trim();
      const at = (m[4] || '').trim();
      const owner = paren || at || bracket;
      out.push({
        lineNo: li + 1,
        col: m.index + 1 + (m[0].length > m[1].length ? m[0].indexOf(m[1]) : 0),
        tag: m[1].toUpperCase(),
        owner,
        body: (m[5] || '')
          .replace(/^[:：!！]\s*/, '')
          .replace(/\s*(?:-->|\*\/|\/\/|#)\s*$/, '')   // 去掉注释收尾符号（启发式）
          .trim(),
      });
    }
  }
  return out;
}

/** TODO 命中按标签计数 */
export function countTodoTags(hits) {
  const map = {};
  for (const h of hits || []) map[h.tag] = (map[h.tag] || 0) + 1;
  return map;
}
