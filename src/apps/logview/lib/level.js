/* 日志检视器 —— 日志级别判定（纯函数，零依赖，Node 可直接 import 测试）
 *
 * 兼容常见写法：[ERROR] / (WARN) / {info} / <error> / 【错误】、level=error、
 * "severity":"warn"、行首裸大写 ERROR、行首中文"错误："、log4j 时间戳后跟 ERROR。
 * 关键约束：**不能把正文里的 error 单词当成级别**（如 "failed with error 500"），
 * 因此只有出现在结构位置（括号内、key=value、行首、大写独立词）的词才参与判定。
 */

export const LEVELS = ['error', 'warn', 'info', 'debug', 'trace'];

export const LEVEL_LABEL = {
  error: '错误',
  warn: '警告',
  info: '信息',
  debug: '调试',
  trace: '跟踪',
};

/* 各种别名 → 标准级别 */
const ALIAS = {
  err: 'error', error: 'error', errors: 'error', exception: 'error', fatal: 'error',
  panic: 'error', critical: 'error', severe: 'error', emergency: 'error', fail: 'error',
  错误: 'error', 严重: 'error', 致命: 'error', 异常: 'error', 失败: 'error', 报错: 'error',
  warn: 'warn', warning: 'warn', warnings: 'warn',
  警告: 'warn', 告警: 'warn',
  info: 'info', information: 'info', notice: 'info', log: 'info',
  信息: 'info', 提示: 'info', 通知: 'info',
  debug: 'debug', dbg: 'debug', verbose: 'debug', fine: 'debug',
  调试: 'debug', 详细: 'debug',
  trace: 'trace', trc: 'trace', finest: 'trace',
  跟踪: 'trace', 追踪: 'trace',
};

/** 别名归一：未知词返回 null */
export function levelOf(word) {
  if (word == null) return null;
  return ALIAS[String(word).toLowerCase()] || null;
}

/* key=value / key: value 形式的级别字段（JSON 里键也带引号，故键侧引号可选） */
const KV_RE = /(?:^|[\s,{[(])["']?(?:level|lvl|severity|prio|priority|loglevel)["']?\s*[=:]\s*["']?([A-Za-z\u4e00-\u9fa5]{2,12})["']?/i;

/* 括号包裹的词（中英文括号都认） */
const BRACKET_RE = /[[({<【（]\s*([A-Za-z\u4e00-\u9fa5]{2,12})\s*[\])}>】）]/g;

/* 行首（可带 -/=/>/# 装饰）的第一个词。
   注意不能用 \b 收尾：中文不是 \w，"错误:" 会匹配失败，改用"后面不再跟字母/汉字"的前瞻。 */
const LEAD_RE = /^\s*[-=>#*\s]*["']?([A-Za-z\u4e00-\u9fa5]{2,12})(?![A-Za-z\u4e00-\u9fa5])/;

/* 行首 "Error:" / "warning:" 这类带冒号的写法（大小写不限，冒号即结构标记） */
const LEAD_COLON_RE = /^\s*[-=>#*\s]*["']?([A-Za-z\u4e00-\u9fa5]{2,12})["']?\s*[:：]/;

/* 独立的大写级别词（log4j / 自建日志最常见的位置） */
const UPPER_RE = /(?:^|[\s,[({|;:-])(ERROR|WARNING|WARN|FATAL|NOTICE|DEBUG|TRACE|INFO|CRITICAL|PANIC)(?=$|[\s:,\-|[({|;=])/;

/* 全大写判定 */
function isUpperWord(w) { return /^[A-Z]{2,12}$/.test(w); }
function isCjk(w) { return /^[\u4e00-\u9fa5]{2,4}$/.test(w); }

/**
 * 判定一行日志的级别。
 * @returns {'error'|'warn'|'info'|'debug'|'trace'|'exception'|null}
 */
export function detectLevel(line) {
  const s = String(line ?? '');
  if (!s) return null;

  /* 1) 结构化字段优先（JSON / logfmt） */
  const kv = KV_RE.exec(s);
  if (kv) { const lv = levelOf(kv[1]); if (lv) return lv; }

  /* 2) 前 80 字符内被括号包起来的级别词 */
  BRACKET_RE.lastIndex = 0;
  const head = s.slice(0, 80);
  let m;
  while ((m = BRACKET_RE.exec(head))) {
    const lv = levelOf(m[1]);
    if (lv) return lv;
  }

  /* 3) 行首第一个词 */
  const lead = LEAD_RE.exec(s);
  if (lead) {
    const w = lead[1];
    if (isCjk(w) || isUpperWord(w)) { const lv = levelOf(w); if (lv) return lv; }
  }

  /* 3b) 行首带冒号：Error: / warning: / 错误： */
  const col = LEAD_COLON_RE.exec(s);
  if (col) { const lv = levelOf(col[1]); if (lv) return lv; }

  /* 4) 头部区段的独立大写词（时间戳之后跟 ERROR 的写法） */
  const up = UPPER_RE.exec(head);
  if (up) return levelOf(up[1]);

  return null;
}

/** 统计各级别行数；未被识别的行计入 none */
export function countLevels(lines) {
  const out = { error: 0, warn: 0, info: 0, debug: 0, trace: 0, none: 0 };
  for (const l of lines) {
    const lv = detectLevel(l);
    if (lv) out[lv] = (out[lv] || 0) + 1; else out.none++;
  }
  return out;
}
