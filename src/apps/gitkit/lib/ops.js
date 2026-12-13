/* NovaOS Git 工作台 —— git 调用编排（本文件不 import DOM/sdk，node 可直接 import 测试）
 *
 * 分工：命令行构造在 lib/shell.js，输出解析在 lib/parse.js，本文件只负责
 * 「调哪条命令、按什么顺序调、超时与退出码怎么变成异常」——即调用序列与错误处理。
 * 宿主适配器由应用层注入（hostfs.adapter()），这里因此没有任何 I/O 实现，
 * 换一套桥接实现不需要动本文件。
 */
import {
  buildGit, joinCmd, statusArgs, diffArgs, logArgs, showArgs, messageArgs, addArgs,
  unstageArgs, cleanArgs, checkoutArgs, branchListArgs, remoteListArgs, branchCreateArgs,
  branchDeleteArgs, revParseArgs, commitCmdline, fetchArgs, pushArgs,
} from './shell.js';
import {
  parseStatus, parseLog, parseBranches, parseDiffStat, parsePackageScripts,
} from './parse.js';

export const LOG_CAP = 300;      // 一次最多加载的提交数
export const RENDER_CAP = 2000;  // 差异 / 控制台渲染行数上限

/** 路径分批：单条命令行不超过 limit 字符（命令行长度有上限，取保守值） */
export function chunkPaths(paths, limit = 4000) {
  const batches = [];
  let cur = [];
  for (const p of paths) {
    cur.push(p);
    if (cur.join(' ').length > limit) { batches.push(cur); cur = []; }
  }
  if (cur.length) batches.push(cur);
  return batches;
}

/** 宿主 git 客户端：cmd 构命令行；exec 取原始结果（超时→异常）；out 只要 stdout（失败→异常） */
export function createGitClient({ getAdapter, getRepo, getPlatform }) {
  const cmd = (args) => buildGit(args, { platform: getPlatform() });

  async function exec(args, { timeoutMs = 20000 } = {}) {
    const r = await getAdapter().exec(cmd(args), { cwd: getRepo(), timeoutMs });
    if (r.timedOut) throw new Error('git 执行超时');
    return r;
  }

  async function out(args, opts) {
    const r = await exec(args, opts);
    if (r.code !== 0) throw new Error((r.stderr || r.stdout || `git 退出码 ${r.code}`).trim());
    return r.stdout || '';
  }

  return { cmd, exec, out };
}

/** 用户输入（/mnt 挂载点或本机绝对路径）→ 宿主绝对路径 */
export async function resolveRepo(input, { adapter, hostPathOf, exists }) {
  const raw = String(input || '').trim().replace(/^"|"$/g, '');
  if (!raw) throw new Error('请先填写仓库路径');
  if (raw.startsWith('/mnt/') || exists(raw)) {
    const host = hostPathOf(raw.replace(/\/+$/, ''));
    if (!host) throw new Error(`${raw} 不是已挂载的本机目录`);
    return host;
  }
  if (!/^([a-zA-Z]:[\\/]|\/)/.test(raw)) throw new Error('请填本机绝对路径（如 D:\\projects\\x）或 /mnt 下的挂载点');
  const entry = await adapter.stat(raw).catch(() => null);
  if (!entry) throw new Error(`路径不存在：${raw}`);
  return raw;
}

/** 校验候选目录是 git 仓库并返回仓库根（此时 repo 还没确定，命令在候选目录执行） */
export async function detectRepo(adapter, platform, host) {
  const run = (args, timeoutMs) => adapter.exec(buildGit(args, { platform }), { cwd: host, timeoutMs });
  const check = await run(revParseArgs(), 15000);
  if (check.code !== 0) throw new Error(`${host} 不是 git 仓库（${(check.stderr || '').trim() || 'rev-parse 失败'}）`);
  const top = (await run(['rev-parse', '--show-toplevel'], 15000)).stdout.trim();
  return top || host;
}

/* ---------------- 读取：调用序列 + 解析 ---------------- */

export async function readStatus(client) {
  return parseStatus(await client.out(statusArgs(), { timeoutMs: 30000 }));
}

/** 日志：n 被钳制在 LOG_CAP 以内（下拉框最大值与之相同） */
export async function readLog(client, n) {
  return parseLog(await client.out(logArgs(Math.min(LOG_CAP, n)), { timeoutMs: 30000 }));
}

/** 分支：先取远程名，再列分支（远程名参与「本地 / 远程」判定） */
export async function readBranches(client) {
  const remotes = (await client.out(remoteListArgs(), { timeoutMs: 15000 }))
    .split('\n').map(s => s.trim()).filter(Boolean);
  return parseBranches(await client.out(branchListArgs(), { timeoutMs: 20000 }), remotes);
}

export async function readDiff(client, path, cached) {
  return client.out(diffArgs(path, { cached }), { timeoutMs: 30000 });
}

export async function readMessage(client, sha) {
  return client.out(messageArgs(sha), { timeoutMs: 15000 });
}

/** git show 全文 → { stat, meta, body, hasDiff }：hasDiff=false 表示没有 diff 正文 */
export function splitShowText(text) {
  const stat = parseDiffStat(text);
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const cut = lines.findIndex(l => l.startsWith('diff --git') || l.startsWith('--- '));
  const meta = (cut < 0 ? lines : lines.slice(0, cut)).slice(0, 200).join('\n');
  return { stat, meta, body: cut >= 0 ? lines.slice(cut).join('\n') : '', hasDiff: cut >= 0 };
}

export async function readShow(client, sha) {
  return splitShowText(await client.out(showArgs(sha), { timeoutMs: 30000 }));
}

/** 仓库根 package.json → scripts 模型；Windows 反斜杠路径优先，失败再试正斜杠（POSIX 宿主） */
export async function readScripts(adapter, repo) {
  let text = '';
  try { text = await adapter.read(repo.replace(/\//g, '\\') + '\\package.json', { text: true }); }
  catch {
    try { text = await adapter.read(repo + '/package.json', { text: true }); } catch { text = ''; }
  }
  return parsePackageScripts(text);
}

/* ---------------- 写入：暂存 / 清理 / 提交 / 检出 / 分支 ---------------- */

/** 暂存或取消暂存：一次调用带上全部路径，过长分批；单文件操作沿用默认 20s 超时 */
export async function writeStage(client, paths, toStaged, { timeoutMs = 20000 } = {}) {
  for (const batch of chunkPaths(paths)) {
    await client.out(toStaged ? addArgs(batch) : unstageArgs(batch), { timeoutMs });
  }
}

export function runClean(client) {
  return client.exec(cleanArgs(), { timeoutMs: 60000 });
}

/** 提交走独立命令行（多行消息已被 shell.js 拆成多个 -m，见其注释的头注说明） */
export function runCommit(adapter, platform, repo, msg) {
  return adapter.exec(commitCmdline(msg, { platform }), { cwd: repo, timeoutMs: 60000 });
}

export function runCheckout(client, ref, { timeoutMs = 60000 } = {}) {
  return client.exec(checkoutArgs(ref), { timeoutMs });
}

export function runBranchCreate(client, name, from) {
  return client.exec(branchCreateArgs(name, from), { timeoutMs: 30000 });
}

export function runBranchDelete(client, name) {
  return client.exec(branchDeleteArgs(name), { timeoutMs: 30000 });
}

/* 工具命令：在任务页签里流式执行，不经过 git 客户端（与其它命令一样要带 --no-pager） */
export function fetchCmdline(platform) {
  return joinCmd(['git', '--no-pager', ...fetchArgs()], { platform });
}

export function pushCmdline(platform) {
  return joinCmd(['git', '--no-pager', ...pushArgs()], { platform });
}
