/* Git 工作台专项测试：命令行 quoting / git 输出解析 / unified diff 行模型
 * 运行: node tools/test_gitkit.mjs
 */
import {
  quoteArg, joinCmd, buildGit, statusArgs, logArgs, diffArgs, commitArgs,
  splitCommitMessage, branchListArgs, showArgs, cleanArgs, unstageArgs,
} from '../src/apps/gitkit/lib/shell.js';
import {
  unquoteGitPath, parseStatus, parseLog, parseBranches, parseDiffStat,
  parsePackageScripts, statusLabel, GS,
} from '../src/apps/gitkit/lib/parse.js';
import { buildDiffModel, parseHunkHeader, diffWords, modelToText } from '../src/apps/gitkit/lib/diffview.js';

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) { process.exitCode = 1; fail++; }
}
const eq = (name, got, want) => check(name + (got === want ? '' : ` (got=${JSON.stringify(got)} want=${JSON.stringify(want)})`), got === want);
const j = (v) => JSON.stringify(v);

/* CommandLineToArgvW 规则模拟器：验证 quoteArg 产物能还原原始参数（语义级断言） */
function winParse(cmdline) {
  const args = [];
  let i = 0;
  while (i < cmdline.length) {
    while (i < cmdline.length && /\s/.test(cmdline[i])) i++;
    if (i >= cmdline.length) break;
    let arg = '', q = false, back = '';
    while (i < cmdline.length) {
      const c = cmdline[i];
      if (q) {
        if (c === '\\') { back += c; i++; continue; }
        if (c === '"') {
          if (back.length % 2) { arg += '\\'.repeat(back.length >> 1) + '"'; i++; q = true; back = ''; continue; }
          arg += '\\'.repeat(back.length >> 1); back = ''; q = false; i++; continue;
        }
        arg += back + c; back = ''; i++; continue;
      }
      if (/\s/.test(c)) { arg += back; back = ''; i++; break; }
      if (c === '"') { arg += back; back = ''; q = true; i++; continue; }
      arg += back + c; back = ''; i++; continue;
    }
    if (back) arg += back;
    args.push(arg);
  }
  return args;
}
/* cmd 层预演：引号外的 ^X → X；引号内字符原样；再交给 winParse */
function cmdLayer(cmdline) {
  let out = '', q = false;
  for (let i = 0; i < cmdline.length; i++) {
    const c = cmdline[i];
    if (c === '"') { q = !q; out += c; continue; }
    if (!q && c === '^' && i + 1 < cmdline.length) { out += cmdline[++i]; continue; }
    out += c;
  }
  return out;
}
const rt = (s) => winParse(cmdLayer(quoteArg(s)))[0] === s;

/* ---------------- shell.js：Windows cmd quoting ---------------- */
eq('quoteArg 纯 flag 不加引号', quoteArg('--no-pager'), '--no-pager');
eq('quoteArg 空格加引号', quoteArg('my file.txt'), '"my file.txt"');
eq('quoteArg 中文', quoteArg('中文文件.txt'), '"中文文件.txt"');
eq('quoteArg 双引号转义', quoteArg('a"b'), '"a\\"b"');
eq('quoteArg 与号在引号内失活', quoteArg('a&b|c'), '"a&b|c"');
eq('quoteArg % 拆段用 ^%', quoteArg('100%done'), '"100"^%"done"');
eq('quoteArg 尖括号脱字符转义（引号内）', quoteArg('<x>^y'), '"<x>^y"');
eq('quoteArg 换行压成空格', quoteArg('a\nb\r\nc\rd'), '"a b c d"');
eq('quoteArg 空串保留为 ""', quoteArg(''), '""');
eq('quoteArg 结尾反斜杠翻倍', quoteArg('C:\\repo\\'), '"C:\\repo\\\\"');
eq('quoteArg 反斜杠串按 argv 规则往返', quoteArg('a\\\\b"c'), '"a\\\\b\\"c"');
eq('quoteArg posix 单引号', quoteArg("it's", { platform: 'linux' }), `'it'\\''s'`);
check('quoteArg 往返 空格中文引号', rt('my 文件 "x".txt'));
check('quoteArg 往返 反斜杠+引号', rt('a\\b"c'));
check('quoteArg 往返 cmd 特殊字符', rt('x&y|z<w>^q(r)%s!'));
check('quoteArg 往返 结尾反斜杠', rt('C:\\repo\\'));
check('joinCmd 多参数往返', (() => {
  const parts = ['git', 'commit', '-m', '消息 & "引号" 100%'];
  return j(winParse(cmdLayer(joinCmd(parts)))) === j(parts);
})());
eq('buildGit 自动加 --no-pager', buildGit(['status']), 'git --no-pager status');
eq('joinCmd 拼多参数', joinCmd(['git', 'commit', '-m', '修复 a&b']), 'git commit -m "修复 a&b"');
check('statusArgs 完整命令行',
  buildGit(statusArgs()) === 'git --no-pager status --porcelain=v1 -b --untracked-files=all');
check('logArgs 的 % 格式串拆段转义',
  buildGit(logArgs(120)) === 'git --no-pager log "--date=format:"^%"Y-"^%"m-"^%"d "^%"H:"^%"M" "--pretty=format:"^%"H"^%"x1f"^%"h"^%"x1f"^%"an"^%"x1f"^%"ad"^%"x1f"^%"s" -n 120');
eq('logArgs 行数钳制', logArgs(0)[4], '1');
check('diffArgs 暂存区含 --cached', diffArgs('f.txt', { cached: true })[2] === '--cached');
eq('diffArgs 路径含空格', buildGit(diffArgs('a b.txt')), 'git --no-pager diff --unified=3 -- "a b.txt"');
eq('splitCommitMessage 多行', j(splitCommitMessage('标题\n\n正文 1\n正文 2\r\n\n  \n尾行')), j(['标题', '正文 1', '正文 2', '尾行']));
eq('commitArgs 多 -m', j(commitArgs('a\nb')), j(['commit', '-m', 'a', '-m', 'b']));
check('commitArgs 空消息抛错', (() => { try { commitArgs('  \n\n'); return false; } catch { return true; } })());
check('commitCmdline 引号内换行不存在',
  !/[\r\n]/.test(buildGit(commitArgs('第一行\n第二行 & 特殊'))));
eq('showArgs 保留 --pretty=fuller', j(showArgs('abc123')), j(['show', '--stat', '--pretty=fuller', 'abc123']));
eq('cleanArgs', j(cleanArgs()), j(['clean', '-fd']));
eq('unstageArgs 多文件', j(unstageArgs(['a.txt', 'b c.txt'])), j(['restore', '--staged', '--', 'a.txt', 'b c.txt']));
check('branchListArgs 含 %1f 分隔符', branchListArgs()[2].includes('%1f'));

/* ---------------- parse.js：porcelain v1 ---------------- */
const st1 = [
  '## master...origin/master [ahead 2, behind 1]',
  ' M src/app.js',
  'A  src/new.txt',
  '?? "my file.txt"',
  'RM f1.txt -> renamed.txt',
  'D  "\\344\\270\\255\\346\\226\\207\\346\\226\\207\\344\\273\\266.txt"',
  '?? "\\344\\270\\255\\346\\226\\207\\346\\226\\207\\344\\273\\266.txt"',
  'UU src/conflict.js',
].join('\n');
const p1 = parseStatus(st1);
eq('status 分支名', p1.branch, 'master');
eq('status 上游', p1.upstream, 'origin/master');
eq('status ahead', p1.ahead, 2);
eq('status behind', p1.behind, 1);
eq('status 条目数', p1.entries.length, 7);
eq('status 未暂存修改 staged=false', p1.entries[0].staged, false);
eq('status 已暂存新增 staged=true', p1.entries[1].staged, true);
eq('status 引号+空格路径还原', p1.entries[2].path, 'my file.txt');
eq('status 重命名 oldPath', p1.entries[3].oldPath, 'f1.txt');
eq('status 重命名 path', p1.entries[3].path, 'renamed.txt');
eq('status 中文八进制路径还原', p1.entries[4].path, '中文文件.txt');
eq('status 删除暂存行 label', p1.entries[4].label, '删除(暂存)');
eq('status 未跟踪行 untracked', p1.entries[5].untracked, true);
eq('status 冲突 label', p1.entries[6].label, '冲突');

const p2 = parseStatus('## HEAD (no branch)\n M x.txt');
check('status detached HEAD', p2.detached === true && p2.branch === null);
const p3 = parseStatus('## No commits yet on master\n?? README.md');
check('status 空仓库 noCommits', p3.noCommits === true && p3.branch === 'master');
const p4 = parseStatus('## main...origin/main [gone]');
check('status upstream gone', p4.upstreamGone === true);
const p5 = parseStatus('R100 "old name.txt" -> new name.txt');
eq('status R100 分数', p5.entries[0].score, 100);
eq('status R100 引号 oldPath', p5.entries[0].oldPath, 'old name.txt');
eq('status R100 path', p5.entries[0].path, 'new name.txt');
const p6 = parseStatus('?? dir -> not-a-rename.txt');
eq('status 普通路径含 -> 不误拆', p6.entries[0].path, 'dir -> not-a-rename.txt');
eq('status 空输出', parseStatus('').entries.length, 0);
eq('statusLabel 工作区修改', statusLabel(' ', 'M'), '已修改');
eq('statusLabel 仅暂存修改', statusLabel('M', ' '), '已修改(暂存)');
eq('statusLabel 暂存后又有工作区改动', statusLabel('M', 'M'), '已修改(暂存+工作区)');
eq('unquoteGitPath 非引号原样', unquoteGitPath('plain/path.txt'), 'plain/path.txt');
eq('unquoteGitPath 转义引号', unquoteGitPath('"a\\"b"'), 'a"b');
eq('unquoteGitPath \\303\\251→é', unquoteGitPath('"\\303\\251.txt"'), 'é.txt');

/* ---------------- parse.js：log / branch / stat / package.json ---------------- */
const log1 = [
  `aaaa1111${GS}aaaa111${GS}张三${GS}2026-01-02 10:00${GS}feat: 支持 A & B`,
  `bbbb2222${GS}bbbb222${GS}li${GS}2026-01-01 09:00${GS}fix: 含${GS}分隔符的标题`,
  `坏行缺字段${GS}x`,
  `cccc3333${GS}cccc333${GS}name${GS}d${GS}`,
].join('\n') + '\r\n';
const rows = parseLog(log1);
eq('log 行数（坏行剔除）', rows.length, 3);
eq('log 作者中文', rows[0].author, '张三');
eq('log 标题含分隔符并入 subject', rows[1].subject, `fix: 含${GS}分隔符的标题`);
eq('log 空标题', rows[2].subject, '');
eq('log 短 SHA', rows[0].short, 'aaaa111');

const br1 = [
  `feat\x1f*\x1f2026-12-12`,
  `master\x1f \x1f2026-12-10`,
  `origin/HEAD\x1f \x1f2026-12-10`,
  `origin/main\x1f \x1f2026-12-10`,
  `feature/nested\x1f \x1f2026-12-01`,
].join('\n');
const brs = parseBranches(br1, ['origin']);
eq('branch 行数', brs.length, 5);
eq('branch 当前标记', brs[0].head, true);
eq('branch 远程识别', brs[3].remote, true);
eq('branch 符号引用行', brs[2].symbolic, true);
check('branch 本地嵌套不误判远程', brs[4].remote === false && brs[4].name === 'feature/nested');

const stat1 = [
  ' src/app.js     | 5 +++--',
  ' "my file.txt"  | 2 ++',
  ' assets/x.bin   | Bin 0 -> 128 bytes',
  ' 3 files changed, 5 insertions(+), 2 deletions(-)',
].join('\n');
const stat = parseDiffStat(stat1);
eq('stat 文件数', stat.files.length, 3);
check('stat 增删图计数', j([stat.files[0].plus, stat.files[0].minus]) === j([3, 2]));
eq('stat 汇总 filesChanged', stat.filesChanged, 3);
eq('stat 二进制标记', stat.files[2].binary, true);
eq('stat 空文本', parseDiffStat('').filesChanged, 0);

const pkg = parsePackageScripts('{"name":"demo","scripts":{"dev":"vite build","bad":123}}');
check('pkg 正常解析', pkg.ok === true && pkg.name === 'demo' && pkg.scripts.length === 1 && pkg.scripts[0].command === 'vite build');
const pkgBad = parsePackageScripts('{ name: "x" ');
check('pkg 坏 JSON 容错', pkgBad.ok === false && typeof pkgBad.error === 'string');
const pkgNoScripts = parsePackageScripts('{"name":"x"}');
check('pkg 无 scripts', pkgNoScripts.ok === true && pkgNoScripts.scripts.length === 0);
check('pkg 数组顶层容错', parsePackageScripts('[1,2]').ok === false);
check('pkg BOM 容错', parsePackageScripts('\uFEFF{"scripts":{"a":"b"}}').ok === true);

/* ---------------- diffview.js：unified diff 行模型 ---------------- */
const diff1 = [
  'diff --git a/src/a.js b/src/a.js',
  'index 111..222 100644',
  '--- a/src/a.js',
  '+++ b/src/a.js',
  '@@ -10,4 +10,5 @@ function f() {',
  ' const x = 1;',
  '-const y = 2;',
  '+const y = 3;',
  '+const z = 4;',
  ' const w = 5;',
  '\\ No newline at end of file',
  'diff --git a/b.txt b/b.txt',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/b.txt',
  '@@ -0,0 +1 @@',
  '+hello',
].join('\n');
const dm = buildDiffModel(diff1);
eq('diff 区段数', dm.sections.length, 2);
eq('diff oldPath 剥前缀', dm.sections[0].oldPath, 'src/a.js');
eq('diff 删除 /dev/null', dm.sections[1].oldPath, null);
check('diff hunk 头行号', j([dm.sections[0].hunks[0].oldStart, dm.sections[0].hunks[0].newLines]) === j([10, 5]));
check('diff 省略计数默认 1', dm.sections[1].hunks[0].newLines === 1);
check('diff 增删计数', j([dm.adds, dm.dels]) === j([3, 1]));
const ln = dm.sections[0].hunks[0].lines;
eq('diff 上下文行号', ln.filter(l => l.kind === 'ctx')[0].oldNo, 10);
eq('diff 删除行 newNo=null', ln.find(l => l.kind === 'del').newNo, null);
eq('diff 新增行连续编号', ln.filter(l => l.kind === 'add').map(l => l.newNo).join(','), '11,12');
eq('diff no-newline 标记', ln.some(l => l.kind === 'msg'), true);
eq('diff 空文本', buildDiffModel('').sections.length, 0);
eq('hunk 头解析缺计数', (() => { const h = parseHunkHeader('@@ -5 +7 @@'); return h.oldLines === 1 && h.newLines === 1; })(), true);
check('hunk 头畸形返回 null', parseHunkHeader('@@ broken') === null);

const big = ['diff --git a/x b/x', '--- a/x', '+++ b/x', '@@ -1 +1,5 @@'].concat(['1', '2', '3', '4', '5'].map(s => '+' + s)).join('\n');
const dmCap = buildDiffModel(big, { maxLines: 4 });
check('diff 截断标记', dmCap.truncated === true && dmCap.totalLines <= 4);

const dmW = buildDiffModel(diff1, { wordDiff: true });
const wd = dmW.sections[0].hunks[0].lines.find(l => l.kind === 'add').words;
check('词级高亮 tokens', Array.isArray(wd) && wd.some(t => t.t === 'eq') && wd.some(t => t.t === 'ins'));
eq('diffWords 简单', diffWords('a b c', 'a x c').map(t => t.t + ':' + t.s).join('|'), 'eq:a |del:b|ins:x|eq: c');
eq('modelToText 往返可含标记', modelToText(buildDiffModel(diff1)).includes('@@ -10,4 +10,5 @@'), true);

/* ---------------- 汇总 ---------------- */
console.log(fail === 0 ? '\nGITKIT TESTS PASS' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
