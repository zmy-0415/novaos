/* 日志检视器 —— 日志页签的纯渲染片段（零依赖，Node 可直接 import 测试）
 *
 * 只负责"状态 → HTML/文案"的换算，不碰 DOM：
 *   rowHtml     单行（行号 / 时间增量 / 命中高亮 / 级别配色）
 *   levelChips  级别统计 chips 的描述（顺序、文案、是否选中）
 *   footText    首次渲染的状态栏（含命中数、丢弃数、轮询提示）
 *   appendFoot  跟随增量的状态栏（渲染行数按 DOM 实际行数计）
 *   pillText    上滚时"新内容"提示
 */
import { escapeHtml, highlightHtml } from './filter.js';
import { fmtGap } from './time.js';
import { LEVELS, LEVEL_LABEL } from './level.js';

/** 单行 HTML；hit 为空条件时只做转义 */
export function rowHtml(v, hit, { lineNo = true, delta = false } = {}) {
  const r = v.row;
  const lv = r.level || 'none';
  const no = lineNo ? `<span class="lv-no">${v.no}</span>` : '';
  const gap = delta ? `<span class="lv-gap">${escapeHtml(fmtGap(r.gap) || (r.stamp ? '首行' : ''))}</span>` : '';
  const txt = hit.terms.length || hit.negates.length ? highlightHtml(r.text, hit) : escapeHtml(r.text);
  return `<div class="lv-row lv-lv-${lv}" data-lv="${lv}">${no}${gap}<span class="lv-text">${txt}</span></div>`;
}

/** 无行可渲染时的占位文案 */
export function emptyText(path, query) {
  return path ? (query ? '已加载行里没有匹配项' : '文件内容为空') : '先打开一个文件';
}

/**
 * 级别统计 chips（顺序：全部 → 各已知级别 → 其他）。
 * @returns {Array<{id:string, label:string, n:number, cls:string, title:string, on:boolean}>}
 */
export function levelChips(counts, levels = new Set()) {
  const total = counts.error + counts.warn + counts.info + counts.debug + counts.trace + counts.none;
  const list = [{
    id: 'all', label: '全部', n: total, cls: 'all', title: '清除级别过滤', on: levels.has('all'),
  }];
  for (const l of LEVELS) {
    if (!counts[l]) continue;
    list.push({ id: l, label: LEVEL_LABEL[l], n: counts[l], cls: l, title: `只看「${LEVEL_LABEL[l] || l}」行`, on: levels.has(l) });
  }
  if (counts.none) list.push({ id: 'none', label: '其他', n: counts.none, cls: 'none', title: '只看未识别级别的行', on: levels.has('none') });
  return list;
}

/**
 * 首次渲染的状态栏文案。
 * followMs 为 0 表示未跟随（文案里不出现轮询间隔）。
 */
export function footText({ buffered, hits, drawn, dropped, followMs, error }) {
  return `${buffered ? `已加载 ${buffered} 行` : '无缓冲'} · 过滤命中 ${hits} 行`
    + (hits > drawn ? ` · 仅渲染最后 ${drawn} 行` : '')
    + (dropped ? ` · ${dropped} 行超出缓冲已丢弃` : '')
    + (followMs ? ` · 每 ${followMs} ms 轮询` : '')
    + (error ? ` · ${error}` : '');
}

/** 跟随增量后的状态栏文案（drawn 传 DOM 里实际的行数） */
export function appendFoot({ buffered, hits, drawn, dropped, followMs }) {
  return `已加载 ${buffered} 行 · 过滤命中 ${hits} 行`
    + (hits > drawn ? ` · 仅渲染最后 ${drawn} 行` : '')
    + (dropped ? ` · ${dropped} 行超出缓冲已丢弃` : '')
    + ` · 每 ${followMs} ms 轮询`;
}

/** "回到底部"气泡文案 */
export function pillText(pending) {
  return `↓ 新内容 ${pending || 0} 行，点击回到底部`;
}
