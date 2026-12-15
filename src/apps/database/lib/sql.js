/* Database workbench pure helpers: SQL splitting, engine defaults, export text. */

export const ENGINES = [
  { id: 'sqlite', label: 'SQLite', port: 0 },
  { id: 'mysql', label: 'MySQL', port: 3306 },
  { id: 'postgresql', label: 'PostgreSQL', port: 5432 },
  { id: 'mssql', label: 'SQL Server', port: 1433 },
  { id: 'oracle', label: 'Oracle', port: 1521 },
  { id: 'dm', label: '达梦', port: 5236 },
];

export function engineLabel(id) {
  return ENGINES.find(e => e.id === id)?.label || id || '未知';
}
export function defaultPort(id) {
  return ENGINES.find(e => e.id === id)?.port || 0;
}
export function isSqlite(engine) { return engine === 'sqlite'; }

/** Split a SQL script into single statements (SQLite/MySQL/PostgreSQL friendly).
 * Handles quotes, doubled quotes, backticks, [brackets], line/block comments
 * and PostgreSQL dollar-quoted bodies. Semicolons inside them never split.
 */
export function splitSqlStatements(text) {
  const s = String(text ?? '');
  const out = [];
  let cur = '';
  const push = () => { const t = cur.trim(); if (t) out.push(t); cur = ''; };
  for (let i = 0; i < s.length;) {
    const ch = s[i], next = s[i + 1];
    if (ch === '-' && next === '-') {
      let j = i + 2; while (j < s.length && s[j] !== '\n') j++;
      cur += '\n'; i = j; continue;
    }
    if (ch === '#') {
      let j = i + 1; while (j < s.length && s[j] !== '\n') j++;
      cur += '\n'; i = j; continue;
    }
    if (ch === '/' && next === '*') {
      let j = i + 2; while (j < s.length && !(s[j] === '*' && s[j + 1] === '/')) j++;
      cur += ' '; i = Math.min(s.length, j + 2); continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const q = ch; let j = i + 1; cur += ch;
      while (j < s.length) {
        cur += s[j];
        if (s[j] === '\\' && q !== '`' && j + 1 < s.length) { cur += s[j + 1]; j += 2; continue; }
        if (s[j] === q) {
          if (s[j + 1] === q) { cur += s[j + 1]; j += 2; continue; }
          j++; break;
        }
        j++;
      }
      i = j; continue;
    }
    if (ch === '[') {
      let j = i + 1; cur += ch;
      while (j < s.length) { cur += s[j]; if (s[j] === ']') { j++; break; } j++; }
      i = j; continue;
    }
    if (ch === '$') {
      const m = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/.exec(s.slice(i));
      if (m) {
        const tag = m[0], end = s.indexOf(tag, i + tag.length);
        if (end >= 0) { cur += s.slice(i, end + tag.length); i = end + tag.length; continue; }
      }
    }
    if (ch === ';') { push(); i++; continue; }
    cur += ch; i++;
  }
  push();
  return out;
}

export function listTablesSql(engine) {
  switch (engine) {
    case 'sqlite': return "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name;";
    case 'mysql': return 'SHOW FULL TABLES;';
    case 'postgresql': return "SELECT table_schema, table_name FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema') ORDER BY 1, 2;";
    case 'mssql': return 'SELECT TABLE_SCHEMA, TABLE_NAME FROM INFORMATION_SCHEMA.TABLES ORDER BY 1, 2;';
    case 'oracle': return "SELECT owner, table_name FROM all_tables WHERE owner NOT IN ('SYS','SYSTEM') ORDER BY 1, 2;";
    case 'dm': return 'SELECT owner, table_name FROM all_tables ORDER BY 1, 2;';
    default: return 'SELECT 1;';
  }
}

export function defaultQuery(engine) { return listTablesSql(engine); }

function csvCell(v) {
  if (v == null) return '';
  let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}
export function toCSV(columns, rows) {
  const lines = [columns.map(c => csvCell(c.name)).join(',')];
  for (const row of rows) lines.push(row.map(csvCell).join(','));
  return '\uFEFF' + lines.join('\r\n');
}
export function toTSV(columns, rows) {
  const clean = v => v == null ? '' : String(v).replace(/\t/g, ' ').replace(/\r?\n/g, ' ');
  const lines = [columns.map(c => clean(c.name)).join('\t')];
  for (const row of rows) lines.push(row.map(clean).join('\t'));
  return lines.join('\n');
}
export function toJSON(columns, rows) {
  return JSON.stringify(rows.map(row => Object.fromEntries(columns.map((c, i) => [c.name, row[i]]))), null, 2);
}
/** Tiny value preview for a result cell. */
export function cellText(v) {
  if (v == null) return 'NULL';
  if (typeof v === 'object') { try { return JSON.stringify(v); } catch { return String(v); } }
  return String(v);
}

export function validateProfile(p) {
  const errors = [];
  if (!String(p?.name || '').trim()) errors.push('连接名称不能为空');
  const engine = p?.engine || 'sqlite';
  if (!ENGINES.some(e => e.id === engine)) errors.push('未知数据库引擎');
  if (engine === 'sqlite') {
    if (!String(p?.file || '').trim()) errors.push('SQLite 需要数据库文件路径');
  } else {
    if (!String(p?.host || '').trim()) errors.push('需要主机地址');
    if (!String(p?.database || '').trim()) errors.push('需要数据库名');
    const port = Number(p?.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push('端口必须是 1–65535');
  }
  return errors;
}
