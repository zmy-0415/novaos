/* 工作台 —— git 状态装饰（文件树/标签页的 M/U 标记与状态栏分支）
 *
 * 复用 gitkit 的 porcelain 解析，避免两处各写一份状态码语义。
 * 只在挂载了本机目录（/mnt）且宿主桥可用时生效；VFS 内的虚拟项目直接跳过。
 */
import { parseStatus } from '../../gitkit/lib/parse.js';

const TTL = 8000;   // 8 秒内的结果复用，避免每次刷新树都跑一遍 git

let cache = { key: '', at: 0, data: null };

/**
 * @param {object} adapter hostfs 适配器（需 exec）
 * @param {string} hostDir 本机项目目录
 * @returns {Promise<{branch, ahead, behind, toplevel, files: Map<string,string>} | null>}
 */
export async function fetchGitStatus(adapter, hostDir) {
  if (!adapter || typeof adapter.exec !== 'function' || !hostDir) return null;
  const key = hostDir;
  if (cache.key === key && Date.now() - cache.at < TTL) return cache.data;
  try {
    const [top, st] = await Promise.all([
      adapter.exec('git rev-parse --show-toplevel', { cwd: hostDir, timeoutMs: 8000 }),
      adapter.exec('git status --porcelain=v1 -b --untracked-files=all', { cwd: hostDir, timeoutMs: 8000 }),
    ]);
    const out = String((st && st.out) || '');
    if (!out.trim() && st && st.code !== 0) return null;   // 不是 git 仓库 / 没装 git
    const parsed = parseStatus(out);
    const toplevel = String((top && top.out) || '').trim().split('\n')[0].replace(/\\/g, '/').replace(/\/+$/, '');
    const files = new Map();
    for (const e of parsed.entries || []) {
      if (!e.path) continue;
      files.set(String(e.path).replace(/\\/g, '/'), e.label || '已修改');
    }
    const data = {
      branch: parsed.branch || null,
      ahead: parsed.ahead || 0,
      behind: parsed.behind || 0,
      toplevel,
      files,
    };
    cache = { key, at: Date.now(), data };
    return data;
  } catch {
    return null;   // 宿主桥断开时静默：装饰是锦上添花，不该挡住编辑
  }
}

/** 把本机绝对路径换算成"仓库根相对路径"，用于查状态表 */
export function repoRelPath(git, hostPath) {
  if (!git || !git.toplevel || !hostPath) return null;
  const p = String(hostPath).replace(/\\/g, '/');
  if (!p.startsWith(git.toplevel)) return null;
  return p.slice(git.toplevel.length).replace(/^\/+/, '');
}

export function clearGitCache() { cache = { key: '', at: 0, data: null }; }
