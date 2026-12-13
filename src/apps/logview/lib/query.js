/* 日志检视器 —— 查询条件组合与过滤状态机（纯函数，零依赖，Node 可直接 import 测试）
 *
 * 过滤框的文本 / 正则开关 / 级别勾选三者共同决定"当前视图"：
 *   compileQuery → 解析成条件（非法正则不抛异常）
 *   passRow      → 单行判定（先过级别，再过文本条件）
 *   selectRows   → 在已加载行上算出带原始行号的视图
 *   countLevels  → 级别统计（用行对象里已算好的 level，避免重跑判定正则）
 * 级别 chip 的点击语义（全部 / 切换 / 只看）也在这里，保持 UI 无状态。
 */
import { parseQuery, matchLine } from './filter.js';

/** 编译过滤条件（regex=true 时按正则解析） */
export function compileQuery(text, regex = false) {
  return parseQuery(text, { regex });
}

/** 单行是否通过当前条件：级别过滤优先，再交给文本/正则条件 */
export function passRow(row, qq, levels) {
  if (levels && levels.size && !levels.has(row.level || 'none')) return false;
  return matchLine(qq, row.text);
}

/**
 * 当前视图：过滤后的行（含在文件里的原始行号）。
 * @returns {Array<{no:number, row:object}>}
 */
export function selectRows(rows, firstNo, qq, levels) {
  const out = [];
  for (let i = 0; i < rows.length; i++) if (passRow(rows[i], qq, levels)) out.push({ no: firstNo + i, row: rows[i] });
  return out;
}

/** 视图里的纯文本行（复制 / 导出用） */
export function linesOf(selection) {
  return selection.map(v => v.row.text);
}

/** 视图末尾最多 cap 行（渲染上限保护） */
export function capRows(selection, cap) {
  return selection.slice(-cap);
}

/** 级别统计：未识别级别的行计入 none */
export function countLevels(rows) {
  const c = { error: 0, warn: 0, info: 0, debug: 0, trace: 0, none: 0 };
  for (const r of rows) {
    if (r.level) c[r.level] = (c[r.level] || 0) + 1; else c.none++;
  }
  return c;
}

/**
 * 级别 chip 点击后的新选中集：
 *   'all'  → 清空；点已选中的 → 清空；否则只选该级别。
 */
export function toggleLevel(current, id) {
  if (id === 'all') return new Set();
  return current.has(id) ? new Set() : new Set([id]);
}

/** 只看某一级别（右键菜单用） */
export function onlyLevel(id) {
  return new Set([id]);
}

/** 清空级别过滤 */
export function clearLevels() {
  return new Set();
}
