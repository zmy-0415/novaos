/* NovaOS 系统服务：AI 用量审计盘（/system/ai-usage.json）
 * 设计文档：docs/ai-design.md §3.7
 *
 * 为什么单列：落盘格式、滚动封顶、按月聚合都只在这里定义一次。
 * 内存里那份 rows 由 AiHub 持有（状态只有一份），本模块全部是纯函数 + 一次 vfs 往返。
 */
import { vfs } from './fs.js';

export const USAGE_PATH = '/system/ai-usage.json';
export const USAGE_KEEP = 1000;      // 只留最近 1000 条
export const USAGE_SAVE_DELAY = 500; // 防抖落盘

/** 读取历史用量；首次无文件 / 内容损坏都返回空数组 */
export async function loadUsage() {
  try {
    const arr = JSON.parse(await vfs.read(USAGE_PATH));
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

/** 追加一条并滚动封顶（返回新数组，不改入参） */
export function appendUsage(rows, entry) {
  const next = [...(rows || []), entry];
  return next.length > USAGE_KEEP ? next.slice(-USAGE_KEEP) : next;
}

export function saveUsage(rows) {
  return vfs.write(USAGE_PATH, JSON.stringify(rows));
}

/** 本月用量统计：{ count, inTokens, outTokens, byApp: { appId: { count, inTokens, outTokens } } } */
export function monthUsage(rows, now = new Date()) {
  const from = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const list = rows || [];
  const inMonth = list.filter(u => (u.ts ?? 0) >= from);
  const byApp = {};
  for (const u of inMonth) {
    const k = u.appId || 'system';
    if (!byApp[k]) byApp[k] = { count: 0, inTokens: 0, outTokens: 0 };
    byApp[k].count++;
    byApp[k].inTokens += u.inTokens || 0;
    byApp[k].outTokens += u.outTokens || 0;
  }
  return {
    count: inMonth.length,
    inTokens: inMonth.reduce((s, u) => s + (u.inTokens || 0), 0),
    outTokens: inMonth.reduce((s, u) => s + (u.outTokens || 0), 0),
    byApp,
  };
}
