/* 数据库工作台：SQL 拆分 / 导出 / 校验 / 宿主 SQLite 执行 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ENGINES, engineLabel, defaultPort, splitSqlStatements, listTablesSql, defaultQuery,
  toCSV, toTSV, toJSON, cellText, validateProfile,
} from '../src/apps/database/lib/sql.js';
import { runDb } from './lib/host-db.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
let fail = 0;
function check(name, cond, extra) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`);
  if (!cond) { fail++; process.exitCode = 1; }
}

/* ---------------- 1. SQL 拆分 ---------------- */
check('引擎默认端口', defaultPort('mysql') === 3306 && defaultPort('postgresql') === 5432 && defaultPort('sqlite') === 0);
check('引擎标签', engineLabel('sqlite') === 'SQLite' && engineLabel('dm') === '达梦');
check('列表查询按引擎生成', listTablesSql('sqlite').includes('sqlite_master') && listTablesSql('mysql').includes('SHOW FULL TABLES') && defaultQuery('postgresql').includes('information_schema.tables'));
check('分号拆分', splitSqlStatements('SELECT 1; SELECT 2').length === 2);
check('去掉空语句与尾部空白', splitSqlStatements(' ; ;SELECT 1;  ').length === 1);
check('单引号中的分号不拆', splitSqlStatements("INSERT INTO t VALUES ('a;b'); SELECT 1").length === 2);
check("双引号/反引号中的分号不拆", splitSqlStatements('SELECT "a;b", `c;d` FROM t').length === 1);
check('注释中的分号不拆', splitSqlStatements('SELECT 1 -- a;b\n; /* x;y */ SELECT 2').length === 2);
check('块注释跨行', splitSqlStatements('SELECT 1; /* a\nb;c */ SELECT 2;').length === 2);
check('PostgreSQL dollar quote', splitSqlStatements("CREATE FUNCTION f() RETURNS int AS $$ SELECT 1; $$ LANGUAGE sql; SELECT 2").length === 2);
check('SQL Server [brackets]', splitSqlStatements('SELECT [a;b] FROM t; SELECT 2').length === 2);
check('转义单引号', splitSqlStatements("SELECT 'it''s;ok'; SELECT 2").length === 2);
check('Windows 反斜杠不被当转义', splitSqlStatements("SELECT 'C:\\\\data'; SELECT 2").length === 2);
check('空 SQL 安全检查', splitSqlStatements('').length === 0 && splitSqlStatements('  -- only comment').length === 0);

/* ---------------- 2. 导出 / 显示 ---------------- */
const cols = [{ name: 'id', type: 'INTEGER' }, { name: 'name', type: 'TEXT' }];
const rows = [[1, 'Ada'], [2, 'a,"b"\nline'], [3, null]];
check('toCSV：BOM 与换行', toCSV(cols, rows).startsWith('\uFEFF') && toCSV(cols, rows).includes('\r\n'));
check('toCSV：引号/逗号/换行按 CSV 规则转义', toCSV(cols, rows).includes('"a,""b""\nline"'));
check('toCSV：NULL 导出为空', toCSV(cols, rows).endsWith(','));
check('toTSV：换行替换为空格', toTSV(cols, rows).includes('Ada') && toTSV(cols, rows).includes('a,"b" line'));
check('toJSON：按列名生成对象', JSON.parse(toJSON(cols, rows))[0].name === 'Ada' && JSON.parse(toJSON(cols, rows))[2].name === null);
check('cellText：NULL/对象', cellText(null) === 'NULL' && cellText('x') === 'x' && cellText({ a: 1 }) === '{"a":1}');
check('validateProfile：SQLite 需要文件', validateProfile({ name: 'x', engine: 'sqlite', file: '' }).length === 1);
check('validateProfile：服务器需要 host/database/port', validateProfile({ name: 'x', engine: 'mysql', host: '', database: '', port: 0 }).length === 3);
check('validateProfile：合法 SQLite 通过', validateProfile({ name: 'x', engine: 'sqlite', file: 'C:/a.db' }).length === 0);
check('validateProfile：合法 MySQL 通过', validateProfile({ name: 'x', engine: 'mysql', host: 'localhost', database: 'db', port: 3306 }).length === 0);

/* ---------------- 3. 宿主 SQLite 集成 ---------------- */
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-db-test-'));
const file = path.join(temp, 'test.sqlite');
try {
  const test = await runDb({ engine: 'sqlite', action: 'test', file });
  if (!test.ok && /不支持内置 SQLite/.test(test.error)) {
    console.log('SKIP  node:sqlite 不可用');
  } else {
    check('宿主 SQLite：测试连接', test.ok === true && /SQLite/.test(test.databaseProductName) && !!test.databaseProductVersion);
    let r = await runDb({ engine: 'sqlite', action: 'query', file, sql: 'CREATE TABLE t(id INTEGER PRIMARY KEY, name TEXT)' });
    check('宿主 SQLite：DDL 成功', r.ok === true && r.updateCount === 0);
    r = await runDb({ engine: 'sqlite', action: 'query', file, sql: "INSERT INTO t(name) VALUES ('Ada'), ('林纳斯')" });
    check('宿主 SQLite：INSERT 影响行数', r.ok === true && r.updateCount === 2);
    r = await runDb({ engine: 'sqlite', action: 'query', file, sql: 'SELECT id, name FROM t ORDER BY id' });
    check('宿主 SQLite：SELECT 返回列/行', r.ok === true && r.columns.length === 2 && JSON.stringify(r.rows) === JSON.stringify([[1, 'Ada'], [2, '林纳斯']]));
    r = await runDb({ engine: 'sqlite', action: 'query', file, sql: 'SELECT * FROM nope' });
    check('宿主 SQLite：错误返回 {ok:false,error}', r.ok === false && /no such table/.test(r.error));
    r = await runDb({ engine: 'sqlite', action: 'query', file, sql: 'UPDATE t SET no_such_column = 1' });
    check('宿主 SQLite：无效 SQL 返回错误而非崩溃', r.ok === false && typeof r.error === 'string');
    r = await runDb({ engine: 'mysql', action: 'test', host: '127.0.0.1', user: 'u', password: 'p', database: 'd', timeoutMs: 1000 });
    check('JDBC：无可用连接/驱动时返回明确错误', r.ok === false && typeof r.error === 'string');
  }
} finally { try { fs.rmSync(temp, { recursive: true, force: true }); } catch { /* ignore */ } }

/* ---------------- 4. 应用契约 ---------------- */
const appSrc = fs.readFileSync(path.join(root, 'src', 'apps', 'database', 'app.js'), 'utf8');
check('database/app.js ≤ 500 行', appSrc.split('\n').length <= 500, `${appSrc.split('\n').length}`);
check('database 已注册 catalog', fs.readFileSync(path.join(root, 'src', 'apps', 'catalog.js'), 'utf8').includes("id: 'database'"));
check('应用入口：useStyle + setup', appSrc.includes('useStyle(import.meta.url)') && /setup\(ctx\)/.test(appSrc));
check('连接配置持久化到 /system/database.json', appSrc.includes("'/system/database.json'"));
check('密码仅 sessionStorage，不写入连接文件', appSrc.includes('sessionStorage') && appSrc.includes('PW_PREFIX') && !appSrc.includes('password: p.password'));

console.log(fail === 0 ? '\nDATABASE 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
