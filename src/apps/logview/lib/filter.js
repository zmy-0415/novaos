/* 日志检视器 —— 行过滤与命中高亮（纯函数，零依赖，Node 可直接 import 测试）
 *
 * 过滤语法：空格分隔多个条件，全部 AND；`-词` 表示排除；开启正则后每个条件按正则处理。
 * 过滤只在**已加载的行**上做，不重新读文件（这是跟随式查看的基本前提）。
 */

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ESC[c]); }

/**
 * 解析过滤串。
 * @param {string} text
 * @param {{regex?:boolean, caseSensitive?:boolean}} opts
 * @returns {{raw:string, terms:Array, negates:Array, valid:boolean, error:string}}
 *   term = { text, re, negate }
 */
export function parseQuery(text, opts = {}) {
  const raw = String(text ?? '');
  const useRe = !!opts.regex;
  const ci = opts.caseSensitive !== true;
  const terms = [];
  const negates = [];
  let valid = true;
  let error = '';
  for (const tok of raw.trim().split(/\s+/).filter(Boolean)) {
    const negate = !useRe && tok.startsWith('-') && tok.length > 1;
    const body = negate ? tok.slice(1) : tok;
    if (useRe) {
      try {
        const re = new RegExp(body, ci ? 'gi' : 'g');
        (negate ? negates : terms).push({ text: body, re, negate: false });
      } catch (e) {
        valid = false;
        error = `正则无效：${body}（${e.message}）`;
      }
    } else {
      const key = ci ? body.toLowerCase() : body;
      (negate ? negates : terms).push({ text: key, re: null, negate });
    }
  }
  return { raw, terms, negates, valid, error, regex: useRe };
}

/** 单行是否命中（先排除，再要求所有正向条件成立） */
export function matchLine(query, line) {
  const s = String(line ?? '');
  const hay = query.caseSensitive === true || query.regex ? s : s.toLowerCase();
  for (const t of query.negates) {
    if (t.re) { t.re.lastIndex = 0; if (t.re.test(s)) return false; }
    else if (hay.includes(t.text)) return false;
  }
  for (const t of query.terms) {
    if (t.re) { t.re.lastIndex = 0; if (!t.re.test(s)) return false; }
    else if (!hay.includes(t.text)) return false;
  }
  return true;
}

/**
 * 过滤已加载的行。
 * @returns {{hits:Array<{n:number,text:string}>, dropped:number}} n 为原始行号（从 1 起）
 */
export function filterLines(lines, query, { limit = 0 } = {}) {
  const hits = [];
  let dropped = 0;
  for (let i = 0; i < lines.length; i++) {
    if (matchLine(query, lines[i])) {
      if (!limit || hits.length < limit) hits.push({ n: i + 1, text: lines[i] });
      else dropped++;
    }
  }
  return { hits, dropped };
}

/** 收集一行的命中区间（用于高亮），合并重叠 */
export function matchRanges(line, query, { max = 2000 } = {}) {
  const s = String(line ?? '');
  const spans = [];
  const push = (start, end) => {
    if (end <= start) return;
    const last = spans[spans.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else spans.push([start, end]);
  };
  for (const t of [...query.terms, ...query.negates]) {
    if (t.re) {
      t.re.lastIndex = 0;
      let m, guard = 0;
      while ((m = t.re.exec(s)) && guard++ < max) {
        if (!m[0].length) { t.re.lastIndex++; continue; }   // 防空匹配死循环
        push(m.index, m.index + m[0].length);
      }
    } else if (!t.negate) {
      const hay = query.caseSensitive === true ? s : s.toLowerCase();
      let at = hay.indexOf(t.text);
      while (at >= 0 && spans.length < max) { push(at, at + t.text.length); at = hay.indexOf(t.text, at + t.text.length); }
    }
  }
  return spans;
}

/** 生成带 <mark> 的高亮 HTML（自带转义） */
export function highlightHtml(line, query) {
  const s = String(line ?? '');
  const spans = matchRanges(s, query);
  if (!spans.length) return escapeHtml(s);
  let out = '';
  let at = 0;
  for (const [a, b] of spans) {
    out += escapeHtml(s.slice(at, a));
    out += `<mark class="lv-hit">${escapeHtml(s.slice(a, b))}</mark>`;
    at = b;
  }
  return out + escapeHtml(s.slice(at));
}

/** 过滤历史去重置顶（设置里存字符串数组） */
export function pushHistory(list, value, max = 12) {
  const v = String(value ?? '').trim();
  const arr = Array.isArray(list) ? list.filter(x => typeof x === 'string' && x !== v) : [];
  if (v) arr.unshift(v);
  return arr.slice(0, max);
}
