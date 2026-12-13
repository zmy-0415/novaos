/* 日志检视器 —— 表格页签的纯渲染片段（零依赖，Node 可直接 import 测试）
 *
 * 只做"表格模型 → HTML/文案"的换算，不碰 DOM：
 *   viewIndices  列过滤 / 全局搜索 / 排序后的行下标
 *   autoWidths   按内容估算列宽
 *   tableHtml    表头（排序箭头）+ 列过滤行 + 数据行
 *   infoText     工具条右侧的规模摘要
 *   footText     数值列统计摘要
 */
import { escapeHtml } from './filter.js';
import { filterRows, sortRows, columnStats } from './table.js';

/** 过滤 + 排序后的行下标（顺序即显示顺序） */
export function viewIndices(model, { global = '', columns = {}, sort = { col: -1, dir: 1 } } = {}) {
  if (!model?.headers?.length) return [];
  const idx = filterRows(model.rows, { global, columns });
  if (sort.col < 0) return idx;
  return sortRows(idx.map(i => model.rows[i]), sort.col, sort.dir).map(k => idx[k]);
}

/** 按抽样内容估算列宽（70~300px） */
export function autoWidths(headers, rows) {
  return headers.map((h, i) => {
    let w = h.length;
    for (let n = 0; n < rows.length; n += 3) w = Math.max(w, String(rows[n]?.[i] ?? '').length);
    return Math.max(70, Math.min(300, Math.round(w * 7.2) + 26));
  });
}

/**
 * 表格 HTML。
 * @param {{model:object, slice:number[], widths:number[], sort:{col:number,dir:number}, colQ:object}} o
 *   slice 为当前页的行下标（已按显示顺序排好）
 */
export function tableHtml({ model, slice, widths, sort, colQ }) {
  const head = model.headers.map((h, i) => {
    const on = sort.col === i;
    return `<th class="lv-th${on ? ' on' : ''}" style="width:${widths[i]}px" data-c="${i}" title="点击排序（数字感知）">${escapeHtml(h)}${on ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}</th>`;
  }).join('');
  const fil = model.headers.map((h, i) => `<th class="lv-thf"><input class="input lv-tfin" data-c="${i}" placeholder="列过滤" value="${escapeHtml(colQ[i] || '')}" spellcheck="false"></th>`).join('');
  let tb = '';
  for (let n = 0; n < slice.length; n++) {
    const r = model.rows[slice[n]];
    let tds = '';
    for (let i = 0; i < model.headers.length; i++) {
      const v = r[i] ?? '';
      const num = v !== '' && Number.isFinite(Number(v));
      tds += `<td class="${num ? 'num' : ''}" style="width:${widths[i]}px" title="${escapeHtml(String(v))}">${escapeHtml(String(v))}</td>`;
    }
    tb += `<tr${n % 2 ? ' class="odd"' : ''}><td class="lv-tno">${n + 1}</td>${tds}</tr>`;
  }
  return `<table class="lv-table"><thead><tr><th class="lv-th lv-tno">#</th>${head}</tr><tr class="lv-frow">${fil}</tr></thead><tbody>${tb || `<tr><td class="lv-empty hint" colspan="${model.headers.length + 1}">没有匹配的行</td></tr>`}</tbody></table>`;
}

/** 占位文案（无模型时） */
export function emptyText(binary, path) {
  return binary ? '二进制文件不适合表格视图' : path ? '表格数据未就绪' : '打开 .csv / .tsv / .json / .ndjson 文件后在此浏览';
}

/** 「显示 N/M 行 + 解析告警」摘要 */
export function infoText(model, limit, total) {
  const warn = model.warnings?.length ? ` · ${model.warnings[0]}` : '';
  return `${String(model.kind).toUpperCase()} · ${model.headers.length} 列 · 显示 ${limit}/${total.toLocaleString()} 行（共 ${model.rows.length.toLocaleString()} 行）${model.ragged ? ` · ${model.ragged} 行列数不齐已补齐` : ''}${warn}`;
}

/** 数值列统计摘要（最多 6 列） */
export function footText(model, idx) {
  const parts = [];
  for (let i = 0; i < model.headers.length && parts.length < 6; i++) {
    const s = columnStats(idx.map(n => model.rows[n]), i);
    if (!s.count || s.numeric < Math.max(1, Math.floor(s.count * 0.6))) continue;
    parts.push(`${model.headers[i]} n=${s.count} min=${s.min} max=${s.max} Σ=${s.sum} 唯一=${s.unique}`);
  }
  return parts.length ? `数值列摘要：${parts.join('　|　')}` : '当前视图没有可统计的数值列';
}
