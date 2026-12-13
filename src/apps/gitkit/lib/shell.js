/* NovaOS Git 工作台 —— 命令行构造纯函数（node 可直接 import，无 DOM 依赖）
 *
 * 背景：宿主桥接在 Windows 上用 `cmd.exe /d /c <cmdline>` 执行整条命令行，
 * 因此参数必须同时通过两道解析：
 *   1. cmd.exe 的特殊字符：空格与 " & | < > ^ ( ) % 在引号外会被截断/展开；
 *   2. 程序自己的 argv 解析（Windows 统一走 CommandLineToArgvW 规则：
 *      双引号内的 \" 表示字面量引号，反斜杠只在紧邻引号时有特殊含义）。
 *
 * quoting 规则（win32）：
 *   · 整体用双引号包裹；引号内 " & | < > ^ ( ) 都是字面量（cmd 在引号内不解析它们）。
 *   · 字面量双引号按 CommandLineToArgvW 转义为 \"，反斜杠串在引号前翻倍。
 *   · % 是唯一在双引号内仍会被 cmd 展开的字符（环境变量），无法用 ^ 在引号内转义。
 *     对策：把参数按 % 切开，普通段分别加引号，% 本体放在引号外写成 ^%（cmd 的
 *     脱字符转义在引号外对 % 有效）。
 *   · 换行：cmd 会把参数内的换行当作命令结束，无法安全传递。quoteArg 将 \r\n/\r
 *     归一为 \n 后把 \n 压成空格；多行提交消息因此改走 splitCommitMessage()，
 *     每个非空行单独一个 -m（git 会在段间补空行，段内换行会被放大成段落，这是
 *     cmd.exe 限制下的已知妥协）。
 *   · 空串输出 ""，保证空参数不会被 cmd 吞掉。
 *   · 仅由 [\w.\/:,@=+-] 组成的参数不加引号原样输出（可读性），其余一律引号化。
 *
 * quoting 规则（posix，服务器非 Windows 时）：单引号包裹，内部 ' 改写为 '\''.
 * 局限：不处理 NUL（直接丢弃）；cmd 的延迟展开（!var!）依赖 /d /c 未开启
 * /v:on，若宿主服务改用 /v:on 则 ! 需要同等对待（当前 host-api.ps1 未开启）。
 */

/** 判断参数是否安全到可以不加引号（不含空格与 cmd 特殊字符） */
function isBare(s) { return /^[\w.\/:,@=+-]+$/.test(s); }

/** 按 CommandLineToArgvW 规则把一段（不含 %）包成双引号字面量 */
function argvQuote(p) {
  let out = '"', back = 0;
  for (const ch of p) {
    if (ch === '\\') { back++; continue; }
    if (ch === '"') { out += '\\'.repeat(back * 2) + '\\"'; back = 0; continue; }
    out += '\\'.repeat(back) + ch; back = 0;
  }
  return out + '\\'.repeat(back * 2) + '"';
}

/** posix sh 单引号转义 */
function posixQuote(s) { return "'" + s.replace(/'/g, `'\\''`) + "'"; }

/**
 * 把单个参数拼成命令行片段。
 * @param {string} s 原始值（可含空格/中文/引号/&/%）
 * @param {{platform?: string}} opts platform!=='win32' 时走 posix 单引号
 */
export function quoteArg(s, { platform = 'win32' } = {}) {
  const text = String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\n\x00]/g, ' ');
  if (platform !== 'win32') return posixQuote(text);
  if (isBare(text)) return text;
  // % 段间用 ^% 连接（引号外），其余段整段加引号
  return text.split('%').map(argvQuote).join('^%');
}

/** 参数数组 → 一条完整命令行（每个参数独立 quoteArg） */
export function joinCmd(args, opts = {}) {
  return args.map(a => quoteArg(a, opts)).join(' ');
}

/** git --no-pager <子命令与参数…> → 命令行字符串 */
export function buildGit(args, opts = {}) {
  return joinCmd(['git', '--no-pager', ...args], opts);
}

/* ---------------- 各功能的参数构造（返回 args 数组，便于单测与复用） ---------------- */

export function statusArgs() {
  return ['status', '--porcelain=v1', '-b', '--untracked-files=all'];
}

export function diffArgs(file, { cached = false } = {}) {
  return ['diff', '--unified=3', ...(cached ? ['--cached'] : []), '--', file];
}

export function logArgs(n = 120) {
  return [
    'log',
    '--date=format:%Y-%m-%d %H:%M',
    '--pretty=format:%H%x1f%h%x1f%an%x1f%ad%x1f%s',
    '-n', String(Math.max(1, Math.floor(n) || 1)),
  ];
}

export function showArgs(sha) { return ['show', '--stat', '--pretty=fuller', sha]; }
export function messageArgs(sha) { return ['log', '-1', '--pretty=%B', sha]; }
export function addArgs(files) { return ['add', '--', ...files]; }
export function unstageArgs(files) { return ['restore', '--staged', '--', ...files]; }
export function cleanArgs() { return ['clean', '-fd']; }
export function checkoutArgs(ref) { return ['checkout', ref]; }
export function branchListArgs() {
  return ['branch', '-a', '--format=%(refname:short)%1f%(HEAD)%1f%(committerdate:short)'];
}
export function remoteListArgs() { return ['remote']; }
export function branchCreateArgs(name, from) { return from ? ['branch', name, from] : ['branch', name]; }
export function branchDeleteArgs(name, { remote = false, force = false } = {}) {
  return remote ? ['branch', '-dr', name] : ['branch', force ? '-D' : '-d', name];
}
export function fetchArgs() { return ['fetch', '--all', '--prune']; }
export function pushArgs() { return ['push']; }
export function revParseArgs() { return ['rev-parse', '--is-inside-work-tree']; }

/**
 * 多行提交消息 → 每行一个 -m 段落（见文件头注释的局限说明）。
 * 空行与全空白行被剔除；若结果为空返回 []，由调用方拒绝提交。
 */
export function splitCommitMessage(msg) {
  return String(msg ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(l => l.replace(/\s+$/, ''))
    .filter(l => l !== '');
}

/** 提交参数：subject/body 拆为多个 -m；消息为空时抛错 */
export function commitArgs(message) {
  const lines = splitCommitMessage(message);
  if (!lines.length) throw new Error('提交消息不能为空');
  const out = ['commit'];
  for (const l of lines) out.push('-m', l);
  return out;
}

/** 提交命令行（含空消息校验），供 app 直接 exec */
export function commitCmdline(message, opts) {
  return buildGit(commitArgs(message), opts);
}
