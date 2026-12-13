/* 日志检视器 —— Hex 页签的纯渲染片段（零依赖，Node 可直接 import 测试）
 *
 * 大文件不建整表：滚动位置 → 可见行区间 → 只生成这一段的 HTML。
 * 这里只做换算（不碰 DOM）：窗口区间、十六进制/ASCII 单元格、选中与命中着色、状态栏文案。
 */
import { formatRows, asciiChar, looksLikeHex, parseHexInput } from './hex.js';
import { escapeHtml } from './filter.js';

export const HEX_ROW_H = 22;            // 与 CSS .lv-hrow 行高一致（窗口化滚动换算用）
export const HEX_PAINT_MAX = 400;       // 单次绘制的行数上限

/** 滚动位置 → 可见行区间（上下各留少量余量，避免快速滚动露白） */
export function paintWindow(scrollTop, clientHeight, rows, rowH = HEX_ROW_H) {
  const first = Math.max(0, Math.min(Math.floor(scrollTop / rowH) - 3, Math.max(0, rows - 1)));
  const count = Math.min(HEX_PAINT_MAX, Math.ceil(clientHeight / rowH) + 6);
  return { first, count };
}

/** 选区（a/b 拖选端点，任意顺序）→ [lo, hi]；未选中返回 [-1, -1] */
export function selRange(a, b) {
  if (a < 0 || b < 0) return [-1, -1];
  return [Math.min(a, b), Math.max(a, b)];
}

/** 搜索框内容 → 待搜索字节；空串返回 null */
export function patternOf(raw) {
  if (!raw) return null;
  if (looksLikeHex(raw)) return parseHexInput(raw);
  return new TextEncoder().encode(raw);
}

/**
 * 生成可见区间的行 HTML。
 * @param {Uint8Array} buf
 * @param {Array} painted formatRows 的结果行
 * @param {{cols:number, lo:number, hi:number, cur:number, hitLen:number}} o
 */
export function rowsHtml(buf, painted, { cols, lo, hi, cur, hitLen }) {
  let html = '';
  for (const r of painted) {
    let cells = '';
    let chars = '';
    for (let k = 0; k < cols; k++) {
      const i = r.offset + k;
      if (i >= buf.length) break;
      const inSel = hi >= 0 && i >= lo && i <= hi;
      const cls = inSel ? ' sel' : '';
      const isCur = cur >= 0 && i >= cur && i < cur + (hitLen || 1);
      cells += `<span class="lv-hb${cls}${isCur ? ' hit' : ''}" data-i="${i}">${buf[i].toString(16).toUpperCase().padStart(2, '0')}</span>`;
      chars += `<span class="lv-ha${cls}" data-i="${i}">${escapeHtml(asciiChar(buf[i]))}</span>`;
      if (cols === 32 && k % 8 === 7) cells += '<span class="lv-hgap"></span>';
    }
    html += `<div class="lv-hrow${cur >= 0 && cur >= r.offset && cur < r.offset + cols ? ' cur' : ''}"><span class="lv-hoff">${r.offsetText}</span><span class="lv-hcells">${cells}</span><span class="lv-hchars">${chars}</span></div>`;
  }
  return html;
}

/** 底栏文案：字节/行数、选中区间、当前命中序号 */
export function footText({ len, rows, cols, slo, shi, hits, at }) {
  const bits = [`${len.toLocaleString()} 字节 · ${rows.toLocaleString()} 行 × ${cols}`];
  if (shi >= 0) bits.push(`选中 ${shi - slo + 1} 字节 · ${slo.toString(16).toUpperCase()}–${shi.toString(16).toUpperCase()}`);
  if (hits.length) bits.push(`命中 ${hits.length}（第 ${at + 1} 个）`);
  return bits.join(' · ');
}

/** 无字节可画时的底栏文案 */
export function emptyFoot(binary) {
  return binary ? '二进制文件已就绪' : '打开文件后在此按字节检视';
}

/** 无字节可画时的占位文案 */
export function emptyText(path) {
  return path ? '此文件没有可读内容' : '尚未打开文件';
}

/** 右键复制用的字节段：有选区取整段，否则取指针下 1 字节 */
export function pickedBytes(buf, a, b, i) {
  const [lo, hi] = selRange(a, b);
  return hi >= 0 ? buf.subarray(lo, hi + 1) : buf.subarray(i, i + 1);
}

/** 命中跳转的目标滚动位置（把命中行移到视野上方 1/3 处） */
export function scrollTopForRow(row, clientHeight, rowH = HEX_ROW_H) {
  return Math.max(0, row * rowH - Math.floor(clientHeight / 3));
}

/** 偏移跳转的目标滚动位置（上方留两行余量） */
export function scrollTopForOffset(offset, cols, rowH = HEX_ROW_H) {
  return Math.max(0, Math.floor(offset / cols) * rowH - rowH * 2);
}

/** 便捷：只要 HTML（内部算 totalRows / formatRows） */
export function visibleHtml(buf, cols, first, count, sel) {
  const { rows } = formatRows(buf, first, count, cols);
  return rowsHtml(buf, rows, { cols, ...sel });
}
