/* NovaOS 批量查找替换 —— 结果统计与汇总文案（纯函数，无 DOM）
 * 口径集中在这里：文件数/命中数、可应用子集、TODO 标签计数、统计汇总、卫生归组，
 * 以及状态条与通知里的句子。app.js 只调用这些函数，不再自己拼文案。
 */
import { escapeHtml } from '../../../system/sdk/dom.js';
import { fmtBytes } from '../../../system/sdk/env.js';

const secs = (ms) => (ms / 1000).toFixed(1);

/** 扫描摘要里的跳过原因（空串 = 没有跳过） */
export function skipText(s) {
  const bits = [];
  if (s.skipped.exclude) bits.push(`按 glob 排除 ${s.skipped.exclude}`);
  if (s.skipped.size) bits.push(`超限 ${s.skipped.size}`);
  if (s.skipped.binary) bits.push(`二进制 ${s.skipped.binary}`);
  if (s.skipped.hidden) bits.push(`隐藏 ${s.skipped.hidden}`);
  if (s.truncated) bits.push('已达文件数上限（截断）');
  if (s.errors.length) bits.push(`错误 ${s.errors.length}`);
  return bits.join('，');
}

/** 替换结果汇总 → { files, hits, changed, truncated } */
export function replaceTotals(results = []) {
  const out = { files: results.length, hits: 0, changed: 0, truncated: 0 };
  for (const r of results) {
    out.hits += r.count;
    if (r.changed && !r.truncated) out.changed++;
    if (r.truncated) out.truncated++;
  }
  return out;
}

/** 可应用子集：已勾选、确有改动、命中未超限 */
export function selectedResults(results = []) {
  return results.filter(r => r.selected && r.changed && !r.truncated);
}

/** TODO 标签计数 → [[tag, n]]（按数量降序） */
export function todoChips(results = []) {
  const map = {};
  for (const r of results) for (const t of r.todos || []) map[t.tag] = (map[t.tag] || 0) + 1;
  return Object.entries(map).sort((a, b) => b[1] - a[1]);
}

/** TODO 标记总数 */
export function todoTotal(results = []) {
  return results.reduce((a, r) => a + (r.todos ? r.todos.length : 0), 0);
}

/** 统计页汇总 → { files, bytes, lines, code, comment, blank } */
export function statsTotals(files = []) {
  const t = { files: files.length, bytes: 0, lines: 0, code: 0, comment: 0, blank: 0 };
  for (const f of files) {
    t.bytes += f.bytes;
    t.lines += f.lines;
    t.code += f.code;
    t.comment += f.comment;
    t.blank += f.blank;
  }
  return t;
}

/** 卫生检查结果按问题 key 归组 → Map<key, [{ path, key, n, sample }]> */
export function groupHygiene(records = []) {
  const map = new Map();
  for (const rec of records) {
    for (const it of rec.issues || []) {
      if (!map.has(it.key)) map.set(it.key, []);
      map.get(it.key).push({ path: rec.path, ...it });
    }
  }
  return map;
}

/* ---------------- 状态条 / 通知文案 ---------------- */

export const STATUS = {
  /** 扫描开始 */
  scanStart: (kind, root) => `正在${kind}：${root} …`,
  /** 替换试运行完成 */
  replaceDone: (ms, results, summary) => {
    const t = replaceTotals(results);
    return `扫描完成（${secs(ms)}s）：${t.files} 个文件 / ${t.hits} 处命中，共查 ${summary.files} 个文件。${skipText(summary)}`;
  },
  /** TODO 扫描完成 */
  todoDone: (ms, results, summary) =>
    `TODO 扫描完成（${secs(ms)}s）：${results.length} 个文件 / ${todoTotal(results)} 条标记。${skipText(summary)}`,
  /** 统计完成 */
  statsDone: (ms, summary) => `统计完成（${secs(ms)}s）：${summary.files} 个文件 / ${fmtBytes(summary.bytes)}。${skipText(summary)}`,
  /** 批量替换写入完成（失败只报首个路径，与旧行为一致） */
  applyDone: (res) =>
    `已修改 ${res.applied} 个文件 / ${res.replaced} 处替换${res.failed.length ? `；失败 ${res.failed.length} 个：${escapeHtml(res.failed[0].path)}` : ''}。`,
  /** 撤销完成 */
  undoDone: (res) => `撤销完成：恢复 ${res.restored.length} 个文件。`,
};

export const NOTIFY = {
  /** 批量替换完成通知 */
  applyDone: (res) => ({
    title: '批量替换完成',
    body: `已修改 ${res.applied} 个文件 / ${res.replaced} 处${res.failed.length ? `，失败 ${res.failed.length}` : ''}${res.recorded < res.applied ? `（${res.applied - res.recorded} 个文件旧版过大未入历史）` : ''}`,
    icon: 'pencil', source: '批量查找替换',
  }),
  /** 撤销完成通知 */
  undoDone: (res) => ({
    title: '撤销完成',
    body: `已恢复 ${res.restored.length} 个文件${res.skipped.length ? `，${res.skipped.length} 个未找到可恢复版本` : ''}`,
    icon: 'refresh', source: '批量查找替换',
  }),
};
