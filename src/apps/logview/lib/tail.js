/* 日志检视器 —— 尾部读取状态机（纯逻辑，零依赖，Node 可直接 import 测试）
 *
 * 职责：把"轮询拿到的原始文本增量"变成"完整行序列"，并处理三类真实场景：
 *   1) 半行缓冲：日志写入常常一行没写完就被轮询读到，未遇换行的部分留在 partial 里等下一次拼接；
 *   2) 行数上限：保留最近 maxLines 行，超出的最旧行丢弃并计入 dropped（UI 据此提示"仅保留最后 N 行"）；
 *   3) 轮转/截断：文件变短说明被 logrotate 或 truncate 动过，必须重置从头再来，否则增量偏移全错。
 *
 * 状态字段：
 *   lines     已完成行（不含 partial），长度 <= maxLines
 *   partial   尚未遇到换行的尾部缓冲（下次 applyChunk 会接在最前面）
 *   consumed  已消费的源文本长度（字符数；跟随轮询据此切片取增量）
 *   total     累计读到的完整行数（含被上限丢弃的）
 *   dropped   被上限丢弃的行数
 *   rotations 检测到的轮转/截断次数
 */

export const TAIL_MAX_DEFAULT = 5000;

/** 新建一个尾部状态 */
export function createTailState({ maxLines = TAIL_MAX_DEFAULT } = {}) {
  const cap = Number.isFinite(maxLines) && maxLines > 0 ? Math.floor(maxLines) : TAIL_MAX_DEFAULT;
  return {
    lines: [],
    partial: '',
    consumed: 0,
    total: 0,
    dropped: 0,
    rotations: 0,
    maxLines: cap,
  };
}

/** 清空行数据（保留 maxLines / rotations 计数） */
export function resetTail(state) {
  state.lines = [];
  state.partial = '';
  state.consumed = 0;
  state.total = 0;
  state.dropped = 0;
  return state;
}

/** 调整保留上限，并立即裁剪到最新上限 */
export function setMaxLines(state, maxLines) {
  const cap = Number.isFinite(maxLines) && maxLines > 0 ? Math.floor(maxLines) : TAIL_MAX_DEFAULT;
  state.maxLines = cap;
  const over = state.lines.length - cap;
  if (over > 0) {
    state.lines.splice(0, over);
    state.dropped += over;
  }
  return state;
}

/** 首行 BOM 清理（VFS 导入的文本常带 ﻿） */
function stripBom(line) {
  return line.charCodeAt(0) === 0xFEFF ? line.slice(1) : line;
}

/** 去掉行尾残留的 \\r（CRLF 日志在按 \\n 切分后每行末尾会多一个 \\r） */
function rstripCr(line) {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

/**
 * 追加一段新文本（轮询拿到的增量），返回本次新增的完整行。
 * 半行留在 state.partial 中，不会出现在返回值里。
 */
export function applyChunk(state, chunk) {
  const added = [];
  const text = String(chunk ?? '');
  if (!text) return { added, dropped: 0 };

  const first = state.total === 0 && state.partial === '';
  let buf = state.partial + text;
  let cut = 0;
  let at = 0;
  /* 逐行切分：一次 indexOf 比 split 更适合"只取增量"的场景（不复制整段历史） */
  for (;;) {
    const nl = buf.indexOf('\n', at);
    if (nl < 0) break;
    let line = buf.slice(at, nl);
    if (first && added.length === 0) line = stripBom(line);
    added.push(rstripCr(line));
    at = nl + 1;
  }
  cut = at;
  state.partial = cut ? buf.slice(cut) : buf;
  state.consumed += text.length;
  if (!added.length) return { added, dropped: 0 };

  const before = state.lines.length;
  if (before + added.length > state.maxLines) {
    /* 跨上限：只保留最新的 maxLines 行，其余计入 dropped */
    const keep = state.maxLines - added.length;
    if (keep > 0) {
      state.dropped += before - keep;
      state.lines = state.lines.slice(before - keep).concat(added);
    } else {
      state.dropped += before;
      state.lines = added.slice(-state.maxLines);
      state.dropped += added.length - state.lines.length;
    }
  } else {
    state.lines = state.lines.concat(added);
  }
  state.total += added.length;
  return { added, dropped: state.lines.length - before - added.length };
}

/**
 * 初次加载：从完整文本直接取末尾 limit 行（不重建整行数组，超大日志只反向扫一段）。
 * 没有换行结尾的最后一段算作 partial（尚未写完的一行），后续增量会接着它拼。
 */
export function primeTail(state, text, limit = state.maxLines) {
  resetTail(state);
  const src = String(text ?? '');
  state.consumed = src.length;
  /* 完整行数 = 换行符个数（末尾没换行的那一段算半行，不算完整行） */
  let newlines = 0;
  for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) newlines++;
  state.total = newlines;

  const cap = Math.max(1, Math.min(limit | 0, state.maxLines));
  const out = [];
  /* end = 尚未取用的最后一行其终止换行之后的位置 */
  let end = src.length;
  if (end > 0 && src[end - 1] !== '\n') {
    const nl = src.lastIndexOf('\n');
    state.partial = src.slice(nl + 1);
    end = Math.max(0, nl + 1);
  }
  while (end > 0 && out.length < cap) {
    const nl = src.lastIndexOf('\n', end - 2);
    let line = src.slice(Math.max(0, nl + 1), end - 1);
    if (nl < 0) line = stripBom(line);
    out.push(rstripCr(line));
    end = nl >= 0 ? nl + 1 : 0;
  }
  out.reverse();
  state.lines = out;
  state.dropped = Math.max(0, state.total - out.length);
  return state;
}

/**
 * 轮转检测：新长度比已消费长度小即视为文件被截断/轮转。
 * 命中时重置状态并返回 true（调用方需要重新从头加载）。
 */
export function noteSize(state, size) {
  const n = Number(size);
  if (!Number.isFinite(n) || n >= state.consumed) return false;
  state.rotations++;
  resetTail(state);
  return true;
}

/** 取当前状态里的行副本（可只要末尾 n 行） */
export function linesOf(state, n) {
  return Number.isFinite(n) && n >= 0 ? state.lines.slice(-n) : state.lines.slice();
}
