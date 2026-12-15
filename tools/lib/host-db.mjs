/* NovaOS host-side database execution.
 * - SQLite: Node built-in node:sqlite (Node 22.5+), no external dependency.
 * - MySQL / PostgreSQL / SQL Server / Oracle / DM: JDBC via tools/JdbcRunner.java.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { findOnPath, HOME, WIN } from './host-toolchains.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNNER = path.resolve(HERE, '..', 'JdbcRunner.java');
const DEFAULT_PORTS = { mysql: 3306, postgresql: 5432, mssql: 1433, oracle: 1521, dm: 5236 };
const ENGINE_GROUPS = {
  mysql: ['com.mysql/mysql-connector-j', 'mysql/mysql-connector-java', 'com.mysql/mysql-connector-java'],
  postgresql: ['org.postgresql/postgresql'],
  mssql: ['com.microsoft.sqlserver/mssql-jdbc'],
  oracle: ['com.oracle.database.jdbc/ojdbc8', 'com.oracle.database.jdbc/ojdbc11', 'com.oracle.database.jdbc/ojdbc6'],
  dm: ['com.dameng/DmJdbcDriver18'],
};

function encode(s) {
  const b = Buffer.from(String(s ?? ''), 'utf8').toString('base64');
  return b || '-';
}
function normalizeValue(v) {
  if (v == null) return null;
  if (typeof v === 'bigint') return v.toString();
  if (v instanceof Uint8Array) return Buffer.from(v).toString('base64');
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return v;
  try { return String(v); } catch { return ''; }
}
function okQuery({ columns, rows, updateCount = null, truncated = false, elapsedMs = 0 }) {
  return {
    ok: true, action: 'query', columns, rows,
    rowCount: rows.length, truncated, updateCount, elapsedMs,
  };
}

/* ---------------- SQLite ---------------- */
async function runSqlite(req) {
  const t0 = Date.now();
  const file = String(req.file || req.database || '').trim();
  if (!file) return { ok: false, error: 'SQLite 需要数据库文件路径（file）' };
  const abs = file === ':memory:' ? file : path.resolve(file);
  if (abs !== ':memory:') {
    try { fs.mkdirSync(path.dirname(abs), { recursive: true }); } catch { /* SQLite will report */ }
  }
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); }
  catch (e) {
    return { ok: false, error: `当前 Node.js 不支持内置 SQLite（需要 Node 22.5+）：${e.message}` };
  }
  let db = null;
  try {
    db = new DatabaseSync(abs);
    if (req.action === 'test') {
      const row = db.prepare('SELECT sqlite_version() AS version').get();
      return {
        ok: true, action: 'test', databaseProductName: 'SQLite',
        databaseProductVersion: String(row?.version || ''),
        elapsedMs: Date.now() - t0,
      };
    }
    const sql = String(req.sql || '').trim();
    if (!sql) return { ok: false, error: 'SQL 为空' };
    const stmt = db.prepare(sql);
    let cols = [];
    try { cols = stmt.columns() || []; } catch { cols = []; }
    const looksQuery = cols.length > 0 || /^\s*(select|pragma|with|explain)\b/i.test(sql) || /\breturning\b/i.test(sql);
    if (looksQuery) {
      const rawRows = stmt.all();
      if (!cols.length && rawRows.length) {
        cols = Object.keys(rawRows[0]).map(name => ({ name, type: '' }));
      }
      const rows = rawRows.map(row => cols.map(c => normalizeValue(row[c.name])));
      return okQuery({
        columns: cols.map(c => ({ name: c.name, type: c.type || '' })),
        rows,
        elapsedMs: Date.now() - t0,
      });
    }
    const info = stmt.run();
    return okQuery({
      columns: [], rows: [],
      updateCount: typeof info?.changes === 'number' ? info.changes : null,
      elapsedMs: Date.now() - t0,
    });
  } catch (e) {
    return { ok: false, error: String(e?.message || e), elapsedMs: Date.now() - t0 };
  } finally { try { db?.close(); } catch { /* ignore */ } }
}

/* ---------------- JDBC ---------------- */
function newestJar(dir) {
  let best = null, bestTime = -1;
  const walk = (d, depth) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (depth > 0) walk(p, depth - 1); continue; }
      if (!/\.jar$/i.test(e.name) || /sources|javadoc/i.test(e.name)) continue;
      try {
        const st = fs.statSync(p);
        if (st.mtimeMs > bestTime) { best = p; bestTime = st.mtimeMs; }
      } catch { /* ignore */ }
    }
  };
  walk(dir, 4);
  return best;
}
function findDriverJar(engine) {
  const groups = ENGINE_GROUPS[engine] || [];
  const roots = [
    { root: path.join(HOME, '.m2', 'repository'), layout: 'm2' },
    { root: path.join(HOME, '.gradle', 'caches', 'modules-2', 'files-2.1'), layout: 'gradle' },
  ];
  for (const { root, layout } of roots) {
    for (const group of groups) {
      const [g, artifact] = group.split('/');
      if (!g || !artifact) continue;
      const dir = layout === 'm2'
        ? path.join(root, ...g.split('.'), artifact)
        : path.join(root, g, artifact);
      const jar = newestJar(dir);
      if (jar) return jar;
    }
  }
  return null;
}
function pickJava(req) {
  const candidates = [];
  if (req.java) candidates.push(req.java);
  if (req.javaHome) candidates.push(path.join(req.javaHome, 'bin', WIN ? 'java.exe' : 'java'));
  if (process.env.JAVA_HOME) candidates.push(path.join(process.env.JAVA_HOME, 'bin', WIN ? 'java.exe' : 'java'));
  const onPath = findOnPath(WIN ? ['java.exe', 'java'] : ['java']);
  if (onPath) candidates.push(onPath);
  for (const p of candidates) { try { if (fs.statSync(p).isFile()) return p; } catch { /* next */ } }
  return null;
}
function jdbcUrl(req) {
  if (req.url) return String(req.url);
  const host = req.host || '127.0.0.1';
  const port = Number(req.port) || DEFAULT_PORTS[req.engine];
  const db = req.database || '';
  const timeout = Math.max(1, Math.round((Number(req.timeoutMs) || 15000) / 1000));
  switch (req.engine) {
    case 'mysql':
      return `jdbc:mysql://${host}:${port}/${encodeURIComponent(db)}?useUnicode=true&characterEncoding=utf8&serverTimezone=UTC&useSSL=false&allowPublicKeyRetrieval=true&connectTimeout=${timeout * 1000}`;
    case 'postgresql':
      return `jdbc:postgresql://${host}:${port}/${encodeURIComponent(db)}?connectTimeout=${timeout}`;
    case 'mssql':
      return `jdbc:sqlserver://${host}:${port};databaseName=${db};encrypt=false;loginTimeout=${timeout}`;
    case 'oracle':
      return `jdbc:oracle:thin:@//${host}:${port}/${db}`;
    case 'dm':
      return `jdbc:dm://${host}:${port}/${db}`;
    default:
      throw new Error(`不支持的数据库引擎: ${req.engine}`);
  }
}
function runJdbc(req) {
  const t0 = Date.now();
  const engine = req.engine;
  if (!req.url && !req.host && !DEFAULT_PORTS[engine]) {
    return { ok: false, error: `不支持的数据库引擎: ${engine}` };
  }
  let url;
  try { url = jdbcUrl(req); }
  catch (e) { return { ok: false, error: e.message }; }
  if (req.driverJar) {
    if (!fs.existsSync(req.driverJar)) return { ok: false, error: `JDBC 驱动不存在: ${req.driverJar}` };
  }
  const driver = req.driverJar || findDriverJar(engine);
  if (!driver) {
    return { ok: false, error: `未找到 ${engine} 的 JDBC 驱动。请把驱动 jar 放到 ~/.m2/repository 或填写 driverJar。` };
  }
  const java = pickJava(req);
  if (!java) return { ok: false, error: '找不到 java 可执行文件（请先安装 JDK 并配置 JAVA_HOME）' };
  if (!fs.existsSync(RUNNER)) return { ok: false, error: '缺少 tools/JdbcRunner.java' };
  const args = [
    '-cp', driver, RUNNER,
    req.action === 'test' ? 'test' : 'query',
    encode(url), encode(req.user || ''), encode(req.password || ''),
    encode(req.sql || ''), String(Math.min(5000, Math.max(1, Number(req.maxRows) || 500))),
  ];
  let r;
  try {
    r = spawnSync(java, args, {
      encoding: 'utf8', timeout: Math.min(600000, Math.max(1000, Number(req.timeoutMs) || 60000)),
      windowsHide: true, maxBuffer: 32 * 1024 * 1024,
    });
  } catch (e) {
    return { ok: false, error: `启动 Java 失败: ${e.message}` };
  }
  const out = String(r.stdout || '').trim();
  const err = String(r.stderr || '').trim();
  if (!out) {
    return { ok: false, error: `JDBC 执行失败（退出码 ${r.status ?? 'null'}）${err ? ': ' + err.slice(0, 500) : ''}` };
  }
  try {
    const parsed = JSON.parse(out);
    if (parsed && typeof parsed === 'object') {
      parsed.elapsedMs = parsed.elapsedMs || (Date.now() - t0);
      return parsed;
    }
  } catch { /* fall through */ }
  return { ok: false, error: `JDBC 返回了无法解析的输出: ${out.slice(0, 500)}${err ? ' / ' + err.slice(0, 300) : ''}` };
}

export async function runDb(req) {
  if (!req || typeof req !== 'object') return { ok: false, error: '缺少请求体' };
  const engine = String(req.engine || 'sqlite');
  if (engine === 'sqlite') return runSqlite(req);
  try { return runJdbc({ ...req, engine }); }
  catch (e) { return { ok: false, error: String(e?.message || e) }; }
}
