/* 终端专项测试：路径 / 管道解析 / Tab 补全纯函数 + 模块契约（行数、分层、命令表顺序）
 * 纯函数模块不依赖 DOM，可直接在 node 里跑；命令表要摸 SDK，只做源码级契约断言。
 * 运行: node tools/test_terminal.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePath, prettyPath } from '../src/apps/terminal/lib/paths.js';
import { splitPipe, parseCommand, htmlToText } from '../src/apps/terminal/lib/parse.js';
import {
  commonPrefix, commandCandidates, pathFragment, pathCandidates, pickCompletion,
} from '../src/apps/terminal/lib/complete.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const termDir = path.join(root, 'src', 'apps', 'terminal');

let fail = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
  if (!cond) { fail++; process.exitCode = 1; }
}
const HOME = '/home/User';

/* ---------------- 1. 路径解析 ---------------- */
check('resolvePath：空输入回 cwd', resolvePath('', '/home/User/文档', HOME) === '/home/User/文档');
check('resolvePath：~ 回主目录', resolvePath('~', '/home/User/文档', HOME) === HOME);
check('resolvePath：~/ 展开', resolvePath('~/a.txt', '/', HOME) === '/home/User/a.txt');
check('resolvePath：相对 cwd', resolvePath('sub', '/home/User', HOME) === '/home/User/sub');
check('resolvePath：.. 上跳', resolvePath('../x', '/home/User/文档', HOME) === '/home/User/x');
check('resolvePath：. 与多余斜杠归一', resolvePath('./a//b/', '/', HOME) === '/a/b');
check('resolvePath：根目录下相对路径', resolvePath('sub', '/', HOME) === '/sub');
check('prettyPath：主目录缩成 ~', prettyPath(HOME, HOME) === '~');
check('prettyPath：主目录子路径', prettyPath(HOME + '/文档/a.txt', HOME) === '~/文档/a.txt');
check('prettyPath：前缀相似但不同名不缩写', prettyPath('/home/User2', HOME) === '/home/User2');
check('prettyPath：系统路径原样', prettyPath('/system', HOME) === '/system');

/* ---------------- 2. 管道与命令解析 ---------------- */
check('splitPipe：基本管道', JSON.stringify(splitPipe('cat a.txt | ai 总结')) === JSON.stringify(['cat a.txt', 'ai 总结']));
check('splitPipe：不切开双引号内的 |', JSON.stringify(splitPipe('echo "a|b" | cat')) === JSON.stringify(['echo "a|b"', 'cat']));
check('splitPipe：不切开单引号内的 |', JSON.stringify(splitPipe("echo 'x|y'")) === JSON.stringify(["echo 'x|y'"]));
check('splitPipe：空段丢弃', JSON.stringify(splitPipe('a||b')) === JSON.stringify(['a', 'b']));
check('splitPipe：首尾空白清理', JSON.stringify(splitPipe('  ls  ')) === JSON.stringify(['ls']));

const p1 = parseCommand('ls -la');
check('parseCommand：命令与参数', p1.name === 'ls' && p1.args.length === 1 && p1.args[0] === '-la');
check('parseCommand：key 小写、name 保留原写法', (() => {
  const p = parseCommand('LS');
  return p.name === 'LS' && p.key === 'ls' && p.args.length === 0;
})());
check('parseCommand：多空格参数', JSON.stringify(parseCommand('run git   status').args) === JSON.stringify(['git', 'status']));

check('htmlToText：去标签 + 反转义', htmlToText('<span class="t-cyan">a</span> &lt;b&gt; &amp;') === 'a <b> &');
check('htmlToText：br 不产生换行（与原实现一致）', htmlToText('<b>x</b><br>y') === 'xy');

/* ---------------- 3. Tab 补全 ---------------- */
check('commonPrefix：两个候选', commonPrefix(['abc', 'abd']) === 'ab');
check('commonPrefix：单候选', commonPrefix(['abc']) === 'abc');
check('commonPrefix：空列表', commonPrefix([]) === '');
check('commandCandidates：前缀补空格', JSON.stringify(commandCandidates('ne', ['ls', 'neofetch', 'net'])) === JSON.stringify(['neofetch ', 'net ']));
check('commandCandidates：大小写不敏感', JSON.stringify(commandCandidates('LS', ['ls', 'cd'])) === JSON.stringify(['ls ']));
check('commandCandidates：无匹配', commandCandidates('zzz', ['ls']).length === 0);

const frag1 = pathFragment('~/doc/a');
check('pathFragment：目录与文件名', frag1.dirPart === '~/doc/' && frag1.base === 'a');
check('pathFragment：无斜杠', (() => { const f = pathFragment('abc'); return f.dirPart === '' && f.base === 'abc'; })());

const entries = [
  { name: 'a.txt', type: 'file' },
  { name: 'abc', type: 'dir' },
  { name: 'xyz', type: 'file' },
];
check('pathCandidates：目录补斜杠', JSON.stringify(pathCandidates('ab', entries)) === JSON.stringify(['abc/']));
check('pathCandidates：保留已输入的目录前缀', JSON.stringify(pathCandidates('~/d/a', [{ name: 'a.txt', type: 'file' }])) === JSON.stringify(['~/d/a.txt']));
check('pathCandidates：只留匹配项', pathCandidates('a', entries).length === 2);

check('pickCompletion：无候选返回 null', pickCompletion([], 'a') === null);
check('pickCompletion：唯一候选直接填入', (() => {
  const r = pickCompletion(['ls '], 'l');
  return r?.kind === 'fill' && r.value === 'ls ';
})());
check('pickCompletion：公共前缀更长则先补前缀', (() => {
  const r = pickCompletion(['abc/', 'abd/'], 'a');
  return r?.kind === 'fill' && r.value === 'ab';
})());
check('pickCompletion：仍歧义则列出', pickCompletion(['abc/', 'abd/'], 'ab')?.kind === 'list');

/* ---------------- 4. 模块契约 ---------------- */
const libDir = path.join(termDir, 'lib');
const libFiles = readdirSync(libDir).filter(f => f.endsWith('.js')).sort();
const sources = new Map();
for (const f of ['app.js', ...libFiles.map(f => path.join('lib', f))]) {
  sources.set(f, readFileSync(path.join(termDir, f), 'utf8'));
}
const lines = (rel) => sources.get(rel).split('\n').length;

check('app.js 行数 ≤ 500', lines('app.js') <= 500, `${lines('app.js')} 行`);
const over = libFiles.filter(f => lines(path.join('lib', f)) > 300);
check('lib/*.js 单个 ≤ 300 行', over.length === 0, over.join(', '));

const app = sources.get('app.js');
check('应用契约：export default { id, title, setup }', /export default \{/.test(app) && app.includes("id: 'terminal'") && /setup\(ctx\)/.test(app));
check('应用契约：useStyle(import.meta.url)', app.includes('useStyle(import.meta.url)'));
check('应用契约：命令表来自 createCommands(core)', app.includes('createCommands(core)'));
check('命令表：导出 createCommands(core)', sources.get(path.join('lib', 'commands.js')).includes('export function createCommands(core)'));

/* 分层：软件层只能 import 自身目录与 system/sdk（含动态 import） */
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"]+)\1/g;
const outside = [];
for (const [rel, code] of sources) {
  let m;
  const file = path.join(termDir, rel);
  while ((m = IMPORT_RE.exec(code))) {
    if (!m[2].startsWith('.')) { outside.push(`${rel} → ${m[2]}`); continue; }
    const abs = path.resolve(path.dirname(file), m[2]);
    const r = path.relative(root, abs).split(path.sep).join('/');
    if (!(r.startsWith('src/apps/terminal/') || r.startsWith('src/system/sdk/'))) outside.push(`${rel} → ${r}`);
  }
}
check('终端只依赖自身目录与 sdk/', outside.length === 0, outside.slice(0, 3).join('; '));

/* help 的输出顺序就是命令表的拼接顺序：分组一旦调换会被抓到 */
const cmdSrc = sources.get(path.join('lib', 'commands.js'));
const order = ['createFsCommands', 'systemInfoCommands', 'createArchiveCommands', 'createAiCommands', 'createHostCommands', 'createShellCommands']
  .map(name => cmdSrc.indexOf(`...${name}(core)`));
check('命令表按原顺序拼接（help 输出顺序不变）', order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), order.join(','));
const hostexec = sources.get(path.join('lib', 'hostexec.js')) || '';
check('终端：非内置命令回退宿主 shell', app.includes('runHostLine') && app.includes('!commands[first.key]'));
check('终端：! 前缀强制宿主 shell', app.includes("trimmed.startsWith('!')") && app.includes("slice(1)"));
check('终端宿主执行：流式 job + 旧版 exec 回退 + Ctrl+C 取消', hostexec.includes('export async function runHostLine') && hostexec.includes('startJob') && hostexec.includes('adapter.exec') && hostexec.includes('setJobAbort') && hostexec.includes('adapter.cancelJob'));
check('终端宿主执行：v2 才能使用 timeoutMs=0 长任务', hostexec.includes('Number(info.version) >= 2 ? 0 : 120000'));
check('run 命令复用宿主执行模块', (sources.get(path.join('lib', 'commands-host.js')) || '').includes("from './hostexec.js'"));

console.log(fail === 0 ? '\nTERMINAL 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
