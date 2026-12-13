/* NovaOS 应用：开发者工具箱 —— 轻量 SQL 格式化器（零依赖）
 * 策略：分词（保留字符串/注释原样）→ 主子句换行 → 逗号/AND/OR 断行 → 括号缩进（区分函数括号与子查询括号）
 */

const TWO_WORD = new Set([
  'GROUP BY', 'ORDER BY', 'INSERT INTO', 'DELETE FROM', 'UNION ALL', 'LEFT JOIN', 'RIGHT JOIN',
  'FULL JOIN', 'INNER JOIN', 'OUTER JOIN', 'CROSS JOIN', 'CREATE TABLE', 'CREATE VIEW', 'CREATE INDEX',
  'ALTER TABLE', 'DROP TABLE', 'DROP VIEW', 'DROP INDEX',
]);

/* 换行开始的子句头 */
const CLAUSE = new Set([
  'SELECT', 'FROM', 'WHERE', 'GROUP BY', 'ORDER BY', 'HAVING', 'LIMIT', 'OFFSET',
  'INSERT INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE FROM', 'CREATE TABLE', 'CREATE VIEW', 'CREATE INDEX',
  'ALTER TABLE', 'DROP TABLE', 'DROP VIEW', 'DROP INDEX', 'LEFT JOIN', 'RIGHT JOIN', 'FULL JOIN',
  'INNER JOIN', 'OUTER JOIN', 'CROSS JOIN', 'JOIN', 'UNION ALL', 'UNION', 'EXCEPT', 'INTERSECT',
]);

/* 关键字大写集合（其余标识符保持原样） */
const KEYWORDS = new Set([
  ...CLAUSE, 'AND', 'OR', 'NOT', 'NULL', 'IS', 'IN', 'AS', 'ON', 'BY', 'ALL', 'DISTINCT', 'ASC', 'DESC',
  'LIKE', 'BETWEEN', 'EXISTS', 'PRIMARY', 'KEY', 'FOREIGN', 'REFERENCES', 'DEFAULT', 'UNIQUE', 'CONSTRAINT',
  'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'IF', 'AUTO_INCREMENT', 'INT', 'INTEGER', 'BIGINT', 'VARCHAR', 'CHAR',
  'TEXT', 'DATE', 'DATETIME', 'TIMESTAMP', 'BOOLEAN', 'DECIMAL', 'FLOAT', 'DOUBLE', 'BLOB',
]);

function lex(src) {
  const toks = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '-' && src[i + 1] === '-') {
      let j = src.indexOf('\n', i); if (j < 0) j = src.length;
      toks.push({ t: 'comment', v: src.slice(i, j) }); i = j; continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      let j = src.indexOf('*/', i + 2); j = j < 0 ? src.length : j + 2;
      toks.push({ t: 'comment', v: src.slice(i, j) }); i = j; continue;
    }
    if (c === "'") {
      let j = i + 1;
      while (j < src.length) { if (src[j] === "'" && src[j + 1] === "'") { j += 2; continue; } if (src[j] === "'") { j++; break; } j++; }
      toks.push({ t: 'str', v: src.slice(i, j) }); i = j; continue;
    }
    if (c === '"' || c === '`') {
      const q = c; let j = i + 1;
      while (j < src.length && src[j] !== q) j++;
      j = Math.min(j + 1, src.length);
      toks.push({ t: 'ident', v: src.slice(i, j) }); i = j; continue;
    }
    if (/[0-9]/.test(c)) {
      const m = /^[0-9][0-9a-fx._]*/i.exec(src.slice(i));
      toks.push({ t: 'num', v: m[0] }); i += m[0].length; continue;
    }
    if (/[A-Za-z_$#]/.test(c)) {
      const m = /^[A-Za-z0-9_$#]+/.exec(src.slice(i));
      toks.push({ t: 'word', v: m[0] }); i += m[0].length; continue;
    }
    if ('<>=!+-*/%|&~^'.includes(c)) {
      const m = /^[<>=!+\-*/%|&~^]+/.exec(src.slice(i));
      toks.push({ t: 'op', v: m[0] }); i += m[0].length; continue;
    }
    toks.push({ t: c, v: c }); i++;
  }
  return toks;
}

export function formatSql(src) {
  /* 合并双词关键字 */
  const raw = lex(src);
  const toks = [];
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i], b = raw[i + 1];
    if (a.t === 'word' && b && b.t === 'word') {
      const pair = `${a.v.toUpperCase()} ${b.v.toUpperCase()}`;
      if (TWO_WORD.has(pair)) { toks.push({ t: 'kw', v: pair }); i++; continue; }
    }
    toks.push(a);
  }

  const lines = [];
  let line = '';
  let depth = 0;               // 子查询括号深度（决定缩进）
  const parens = [];           // 括号栈：{ kind:'sub'|'fn', base: 入栈时深度, inner: 栈内子句基准深度 }
  let prevWord = '';

  /* lineDepth：当前行开始时的缩进深度。flush 必须用它而不是"当前 depth"，
     否则子句头复位 depth 后，上一行（如 "SELECT b"）会被按新深度缩进 */
  let lineDepth = 0;
  const flush = () => { if (line.trim()) lines.push('  '.repeat(Math.max(0, lineDepth)) + line.trim()); line = ''; };
  const put = (s) => { if (!line.trim()) lineDepth = depth; line = line.trimEnd(); line += (line ? ' ' : '') + s; };
  /* 当前括号作用域内子句（FROM/WHERE…）应有的缩进深度：无括号时为 0 */
  const scopeInner = () => (parens.length ? parens[parens.length - 1].inner : 0);

  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    const U = tk.t === 'kw' ? tk.v : (tk.t === 'word' ? tk.v.toUpperCase() : null);

    if (tk.t === 'comment') { flush(); lines.push('  '.repeat(Math.max(0, depth)) + tk.v); continue; }

    if (U && (tk.t === 'kw' || CLAUSE.has(U) || JOIN_KW_CLAUSE(U))) {
      /* 子句头：换行 + 大写 */
      flush();
      /* 先把缩进复位到当前作用域的子句基准深度，否则 SELECT 累加的 depth
         会让 FROM/WHERE/ORDER BY 等永远多缩进（depth 此前只在子查询右括号回退） */
      depth = scopeInner();
      put(U);
      /* SELECT 之后进入列列表：缩进 +1，靠 depth+1 表达 */
      if (U === 'SELECT') { depth++; }
      prevWord = U;
      continue;
    }

    if (tk.t === 'word' && KEYWORDS.has(U) && U !== 'END') {
      if (U === 'AND' || U === 'OR') { flush(); put(U); prevWord = U; continue; }
      put(U); prevWord = U; continue;
    }
    if (tk.t === 'word') { put(tk.v); prevWord = U; continue; }

    if (tk.t === '(') {
      /* 判断函数括号：前一个词是标识符且非子查询引导词（如 IN(1,2) COUNT(*) 子查询(SELECT） */
      const isSub = prevWord === 'IN' || prevWord === 'EXISTS' || (toks[i + 1]?.t === 'word' && toks[i + 1].v.toUpperCase() === 'SELECT');
      put('(');
      if (isSub) {
        const base = depth;
        flush();               // "FROM (" / "WHERE x IN (" 先按原深度落行，再进入子查询深度
        depth++;
        parens.push({ kind: 'sub', base, inner: depth });
      } else {
        parens.push({ kind: 'fn', base: depth, inner: depth });
      }
      prevWord = '(';
      continue;
    }
    if (tk.t === ')') {
      const p = parens.pop();
      if (p?.kind === 'sub') { flush(); depth = Math.max(0, p.base); }
      if (!line.trim()) lineDepth = depth;
      line = line.trimEnd();
      line += ')';
      prevWord = '';
      continue;
    }
    if (tk.t === ',') {
      line = line.trimEnd() + ',';
      /* 函数参数内的逗号不断行；子查询/普通列列表的逗号断行 */
      if (parens[parens.length - 1]?.kind !== 'fn') flush();
      continue;
    }

    put(tk.v);
    if (tk.t === 'op' || tk.t === 'num' || tk.t === 'str' || tk.t === 'ident') prevWord = tk.v;
  }
  flush();
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function JOIN_KW_CLAUSE(U) { return /JOIN$/.test(U) || U === 'UNION'; }
