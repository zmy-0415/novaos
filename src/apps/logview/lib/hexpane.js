/* 日志检视器 —— Hex 页签（工具条 + 窗口化绘制 + 搜索/跳转/拖选）
 *
 * 只渲染可见行区间：滚动位置换算出首行与行数，交给 hexrender 生成 HTML。
 * 查询词、命中表和选区状态都挂在传入的 hex 对象上（app.js 换文件时会整体重置）。
 */
import { el } from '../../../system/sdk/dom.js';
import { fmtBytes } from '../../../system/sdk/env.js';
import { icon } from '../../../system/sdk/icons.js';
import { showMenu } from '../../../system/sdk/menu.js';
import { settings } from '../../../system/sdk/settings.js';
import { searchBytes, parseOffset, totalRows, HEX_BYTES_LIMIT } from './hex.js';
import { HEX_ROW_H, paintWindow, visibleHtml, footText, emptyFoot, emptyText, pickedBytes, patternOf, scrollTopForRow, scrollTopForOffset, selRange } from './hexrender.js';
import { SK } from './consts.js';

/**
 * @param {{hex:object, src:object, loader:object, copyText:Function}} ctx
 *   hex    选区/命中/字节等页内状态
 *   src    loader.state（path/binary）
 *   loader 提供 readBody(path)
 */
export function createHexPane({ hex, src, loader, copyText }) {
  const selCols = el('select', { class: 'input lv-sel', title: '每行字节数' },
    el('option', { value: '16', text: '每行 16 字节' }), el('option', { value: '32', text: '每行 32 字节' }));
  selCols.value = String(hex.cols);
  selCols.addEventListener('change', () => { hex.cols = Number(selCols.value) || 16; settings.set(SK.hexCols, hex.cols); paint(true); });

  const q = el('input', { class: 'input lv-q', placeholder: '搜索文本，或十六进制序列（48 65 6c / 48656c）', spellcheck: 'false' });
  const btnFind = el('button', { class: 'btn lv-btn', html: `${icon('search', 13)}<span>查找</span>` });
  const btnPrev = el('button', { class: 'btn lv-btn lv-mini', title: '上一个命中', html: icon('chev-u', 12) });
  const btnNext = el('button', { class: 'btn lv-btn lv-mini', title: '下一个命中（Enter 循环）', html: icon('chev-d', 12) });
  const off = el('input', { class: 'input lv-off', placeholder: '跳转偏移：0x1a4 / 4200', spellcheck: 'false' });
  const btnGo = el('button', { class: 'btn lv-btn', text: '跳转' });
  const btnHead = el('button', { class: 'btn lv-btn lv-mini', text: '文件头' });
  const btnTail = el('button', { class: 'btn lv-btn lv-mini', text: '文件尾' });
  const note = el('span', { class: 'hint lv-hex-note' });
  const spacer = el('div', { class: 'lv-hex-spacer' });
  const view = el('div', { class: 'lv-hex-view' });
  const bodyEl = el('div', { class: 'lv-hex-body' }, spacer, view);
  const foot = el('div', { class: 'lv-foot hint' });
  const root = el('div', { class: 'lv-pane lv-pane-hex', style: { display: 'none' } },
    el('div', { class: 'lv-tools row' }, selCols, q, btnFind, btnPrev, btnNext, el('span', { class: 'lv-sep' }), off, btnGo, btnHead, btnTail, el('span', { class: 'grow' }), note),
    bodyEl, foot);

  btnFind.addEventListener('click', () => find());
  q.addEventListener('keydown', e => {
    if (e.key === 'Enter') { if (!hex.hits.length) find(); else goto(e.shiftKey ? hex.at - 1 : hex.at + 1); }
    else if (e.key === 'Escape') { q.value = ''; hex.hits = []; hex.at = -1; paint(true); }
  });
  btnNext.addEventListener('click', () => goto(hex.at + 1));
  btnPrev.addEventListener('click', () => goto(hex.at - 1));
  btnGo.addEventListener('click', () => jump(off.value));
  off.addEventListener('keydown', e => { if (e.key === 'Enter') jump(off.value); });
  btnHead.addEventListener('click', () => jump(0));
  btnTail.addEventListener('click', () => { if (hex.bytes) jump(hex.bytes.length - 1); });

  let raf = 0;
  bodyEl.addEventListener('scroll', () => {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; paint(); });
  });
  const idxOf = e => {
    const cell = e.target?.closest?.('[data-i]');
    return cell ? Number(cell.dataset.i) : -1;
  };
  view.addEventListener('pointerdown', e => {
    const i = idxOf(e);
    if (i < 0) return;
    hex.drag = true; hex.a = i; hex.b = i;
    paint();
  });
  view.addEventListener('pointermove', e => {
    if (!hex.drag) return;
    const i = idxOf(e);
    if (i < 0 || i === hex.b) return;
    hex.b = i;
    paint();
  });
  const stop = () => { hex.drag = false; };
  view.addEventListener('pointerup', stop);
  view.addEventListener('pointerleave', stop);
  view.addEventListener('contextmenu', e => {
    const i = idxOf(e);
    if (i < 0 || !hex.bytes) return;
    e.preventDefault();
    const seg = pickedBytes(hex.bytes, hex.a, hex.b, i);
    showMenu(e.clientX, e.clientY, [
      { label: `复制 ${seg.length} 字节（十六进制）`, icon: 'copy', action: () => copyText(Array.from(seg, b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')) },
      { label: '复制为文本（UTF-8）', icon: 'clipboard', action: () => copyText(new TextDecoder('utf-8').decode(seg)) },
    ]);
  });

  function find() {
    const buf = hex.bytes;
    const pat = patternOf(q.value);
    if (!buf || !pat || !pat.length) { note.textContent = buf ? '搜索内容为空' : '尚未加载字节'; hex.hits = []; hex.at = -1; return paint(true); }
    const res = searchBytes(buf, pat, { limit: 5000 });
    hex.hits = res.hits;
    hex.len = pat.length;
    note.textContent = res.hits.length ? `${res.hits.length} 处命中${res.truncated ? '（已达上限）' : ''}` : '无命中';
    goto(0, true);
  }

  function goto(i, force) {
    const hits = hex.hits;
    if (!hits.length) return;
    const at = ((i % hits.length) + hits.length) % hits.length;
    hex.at = at;
    bodyEl.scrollTop = scrollTopForRow(Math.floor(hits[at] / hex.cols), bodyEl.clientHeight);
    if (!force) paint(); else paint(true);
  }

  function jump(v) {
    const buf = hex.bytes;
    if (!buf) return;
    const o = parseOffset(String(v ?? ''), buf.length);
    if (o === null) { note.textContent = '偏移无效'; return; }
    note.textContent = '';
    bodyEl.scrollTop = scrollTopForOffset(o, hex.cols);
    hex.a = o; hex.b = o;
    paint(true);
  }

  function paint() {
    const buf = hex.bytes;
    if (!buf || !buf.length) {
      spacer.style.height = '0px';
      view.innerHTML = '';
      foot.textContent = emptyFoot(src.binary);
      view.innerHTML = `<div class="lv-empty hint">${emptyText(src.path)}</div>`;
      return;
    }
    const cols = hex.cols;
    const rows = totalRows(buf.length, cols);
    spacer.style.height = `${rows * HEX_ROW_H}px`;
    const { first, count } = paintWindow(bodyEl.scrollTop, bodyEl.clientHeight, rows);
    const [lo, hi] = selRange(hex.a, hex.b);
    const cur = hex.hits.length ? hex.hits[hex.at] : -1;
    view.innerHTML = visibleHtml(buf, cols, first, count, { lo, hi, cur, hitLen: hex.len });
    view.style.transform = `translateY(${first * HEX_ROW_H}px)`;
    foot.textContent = footText({ len: buf.length, rows, cols, slo: lo, shi: hi, hits: hex.hits, at: hex.at });
  }

  async function ensure() {
    if (hex.loaded || !src.path) return paint();
    hex.loaded = true;
    try {
      const body = await loader.readBody(src.path);
      const bytes = body.binary ? body.bytes : new TextEncoder().encode(body.text);
      if (bytes.length > HEX_BYTES_LIMIT) {
        hex.bytes = bytes.subarray(0, HEX_BYTES_LIMIT);
        note.textContent = `文件 ${fmtBytes(bytes.length)} 超过 ${fmtBytes(HEX_BYTES_LIMIT)}，只载入前段`;
      } else {
        hex.bytes = bytes;
        note.textContent = body.binary ? '二进制内容' : '文本按 UTF-8 字节展示';
      }
    } catch (e) {
      note.textContent = `读取失败：${e.message}`;
    }
    paint(true);
  }

  return { root, ensure, paint: () => paint(true) };
}
