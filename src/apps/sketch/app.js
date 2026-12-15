import ai from './ai.js';
/* NovaOS 应用：设计白板 —— 架构图/流程图/脑图草图，数据存为 *.sketch.json
 * 形状节点 + 连线 + 文本便签；网格吸附；导出 PNG；文件可被资源管理器/终端/AI 读写。
 */
import { ipc } from '../../system/sdk/bus.js';
import { el } from '../../system/sdk/dom.js';
import { icon } from '../../system/sdk/icons.js';
import { modal } from '../../system/sdk/modal.js';
import { useStyle } from '../../system/sdk/style.js';
import { newSketch, parseSketch, addNode, removeNode, addEdge, removeEdge, snap, center, bounds, DEFAULTS } from './lib/model.js';
import { createHistory } from './lib/history.js';
import { exportSketchPng } from './lib/export.js';
import { createSketchFiles } from './lib/files.js';
useStyle(import.meta.url);

const WORLD = { w: 2400, h: 1600 };
const TOOLS = [
  ['rect', '矩形', 'chrome-max'], ['ellipse', '椭圆', 'globe'], ['diamond', '判断', 'minus'],
  ['note', '便签', 'file-text'], ['text', '文本', 'pencil'],
];
const HANDLE_CORNERS = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
export default {
  ai,
  id: 'sketch', title: '设计白板', width: 1160, height: 760,
  singleton: true,

  setup(ctx) {
    const { win } = ctx;
    let sk = newSketch('架构草图');
    let path = null, dirty = false, saveTimer = 0;
    let sel = null;                 // { kind:'node'|'edge', id }
    let connectFrom = null;         // 连线模式：起点节点 id
    let connecting = false;
    let dragging = false;           // 拖拽中：抑制文本 blur 提交触发的整层重建
    let zoom = 1;
    const history = createHistory(80);

    /* ---------------- 头部 ---------------- */
    const nameEl = el('span', { class: 'sk-name', text: sk.name, title: '点击重命名' });
    const fileEl = el('span', { class: 'hint sk-file' });
    const hintEl = el('span', { class: 'hint sk-mode' });
    const toolBtns = {};
    for (const [type, label, ic] of TOOLS) {
      toolBtns[type] = el('button', { class: 'btn sm', title: `添加${label}`, html: icon(ic, 13) + ' ' + label, onclick: () => placeNode(type) });
    }
    const btnConnect = el('button', { class: 'btn sm', title: '连线模式：依次点两个节点', html: icon('external', 13) + ' 连线', onclick: () => {
      connecting = !connecting; connectFrom = null;
      btnConnect.classList.toggle('on', connecting);
      render();
    } });
    const btnDel = el('button', { class: 'btn sm ghost', title: '删除所选 (Del)', html: icon('trash', 13), onclick: deleteSel });
    const btnUndo = el('button', { class: 'btn sm ghost', title: '撤销 (Ctrl+Z)', text: '↶', onclick: undo });
    const btnRedo = el('button', { class: 'btn sm ghost', title: '重做 (Ctrl+Y)', text: '↷', onclick: redo });
    const btnPng = el('button', { class: 'btn sm', html: icon('image', 13) + ' 导出 PNG', onclick: exportPng });
    const btnNew = el('button', { class: 'btn sm', html: icon('plus', 13) + ' 新建', onclick: () => newDialog() });
    const btnOpen = el('button', { class: 'btn sm', html: icon('folder', 13) + ' 打开', onclick: () => openDialog() });
    const btnSave = el('button', { class: 'btn sm primary', html: icon('save', 13) + ' 保存', onclick: () => save(true) });

    const stage = el('div', { class: 'sk-stage' });
    const world = el('div', { class: 'sk-world' }, stage);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'sk-edges');
    svg.setAttribute('width', WORLD.w); svg.setAttribute('height', WORLD.h);
    const layer = el('div', { class: 'sk-nodes' });
    stage.append(svg, layer);
    const canvas = el('div', { class: 'sk-canvas' }, world);
    const zoomLabel = el('span', { class: 'sk-zoom-label mono', text: '100%' });
    const btnZoomOut = el('button', { class: 'btn sm', title: '缩小 (Ctrl+-)', text: '−', onclick: () => setZoom(zoom / 1.25) });
    const btnZoomIn = el('button', { class: 'btn sm', title: '放大 (Ctrl+=)', text: '+', onclick: () => setZoom(zoom * 1.25) });
    const btnZoomFit = el('button', { class: 'btn sm', title: '适应内容 (Ctrl+0)', text: '适应', onclick: fitZoom });

    win.body.classList.add('app-sketch');
    win.body.append(
      el('div', { class: 'sk-head' },
        el('span', { class: 'sk-ic', html: icon('palette', 18) }), nameEl, fileEl,
        el('span', { class: 'grow' }),
        ...TOOLS.map(([t]) => toolBtns[t]), btnConnect, btnDel, btnUndo, btnRedo,
        el('span', { class: 'sk-sep' }), btnPng, btnNew, btnOpen, btnSave,
      ),
      canvas,
      el('div', { class: 'sk-foot' }, hintEl, el('span', { class: 'grow' }),
        btnZoomOut, zoomLabel, btnZoomIn, btnZoomFit),
    );
    nameEl.addEventListener('click', async () => {
      const v = await modal.prompt({ title: '白板名称', value: sk.name });
      if (v) { sk.name = v; markDirty(); render(); }
    });

    /* ---------------- 撤销 / 重做 ---------------- */
    function snapshot() { return JSON.stringify(sk); }
    function pushUndo(raw = snapshot()) {
      history.push(raw);
      updateUndoButtons();
    }
    function updateUndoButtons() {
      btnUndo.disabled = !history.canUndo;
      btnRedo.disabled = !history.canRedo;
    }
    function applySnapshot(raw) {
      try { sk = parseSketch(raw); } catch { return; }
      sel = null; connectFrom = null;
      render();
    }
    function undo() {
      const prev = history.undo(snapshot());
      if (!prev) return;
      applySnapshot(prev);
      updateUndoButtons();
      markDirty();
    }
    function redo() {
      const next = history.redo(snapshot());
      if (!next) return;
      applySnapshot(next);
      updateUndoButtons();
      markDirty();
    }

    /* ---------------- 缩放 ---------------- */
    function applyZoom() {
      stage.style.transform = `scale(${zoom})`;
      world.style.width = `${WORLD.w * zoom}px`;
      world.style.height = `${WORLD.h * zoom}px`;
      world.style.backgroundSize = `${20 * zoom}px ${20 * zoom}px`;
      zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
    }
    function setZoom(next) {
      const target = Math.min(2.5, Math.max(0.25, Math.round(next * 100) / 100));
      if (target === zoom) return;
      const cx = (canvas.scrollLeft + canvas.clientWidth / 2) / zoom;
      const cy = (canvas.scrollTop + canvas.clientHeight / 2) / zoom;
      zoom = target;
      applyZoom();
      canvas.scrollLeft = Math.max(0, cx * zoom - canvas.clientWidth / 2);
      canvas.scrollTop = Math.max(0, cy * zoom - canvas.clientHeight / 2);
    }
    function fitZoom() {
      if (!sk.nodes.length) {
        zoom = 1;
        applyZoom();
        canvas.scrollLeft = 0;
        canvas.scrollTop = 0;
        return;
      }
      const bb = bounds(sk);
      const pad = 70;
      const z = Math.min(
        (canvas.clientWidth - pad * 2) / Math.max(1, bb.w),
        (canvas.clientHeight - pad * 2) / Math.max(1, bb.h),
      );
      zoom = Math.min(1.5, Math.max(0.25, Math.floor(z * 100) / 100));
      applyZoom();
      canvas.scrollLeft = Math.max(0, bb.x * zoom - pad);
      canvas.scrollTop = Math.max(0, bb.y * zoom - pad);
    }

    /* ---------------- 渲染 ---------------- */
    function render() {
      nameEl.textContent = sk.name;
      fileEl.textContent = path ? path.replace(/^.*\/文档\//, '') : '（未保存）';
      hintEl.textContent = connecting
        ? (connectFrom ? '连线：起点已选，点击目标节点完成' : '连线：点击起点节点')
        : (sel ? 'Del 删除 · Ctrl+D 复制 · 双击编辑 · 拖动右下手柄缩放 · 滚轮/按钮缩放' : '点工具加形状 · 拖拽移动 · 双击编辑 · 「连线」后依次点两个节点');
      layer.innerHTML = '';
      for (const n of sk.nodes) layer.append(nodeEl(n));
      renderEdges();
    }

    function nodeEl(n) {
      const selected = sel?.kind === 'node' && sel.id === n.id;
      const kids = [el('div', { class: 'sk-node-t', text: n.text || '' })];
      if (selected && n.type !== 'diamond') {
        for (const corner of HANDLE_CORNERS) {
          kids.push(el('span', { class: `sk-handle sk-h-${corner}`, 'data-corner': corner, title: '拖动调整大小' }));
        }
      }
      const d = el('div', {
        class: `sk-node sk-${n.type}` + (sel?.kind === 'node' && sel.id === n.id ? ' sel' : '') + (connectFrom === n.id ? ' src' : ''),
        style: { left: n.x + 'px', top: n.y + 'px', width: n.w + 'px', height: n.h + 'px', background: n.fill, borderColor: n.stroke },
        'data-id': n.id,
      }, ...kids);
      d.addEventListener('pointerdown', e => {
        if (!connecting) {
          const handle = e.target?.closest?.('.sk-handle');
          if (handle) { e.stopPropagation(); startResize(e, n, handle.dataset.corner); return; }
        }
        onNodePointer(e, n, d);
      });
      d.addEventListener('dblclick', e => { e.stopPropagation(); editText(n, d); });
      return d;
    }

    let edgeEls = new Map();   // edge.id → { g, line, hit, t, a, b }
    function renderEdges() {
      svg.innerHTML = '';
      const defs = document.createElementNS(svg.namespaceURI, 'defs');
      defs.innerHTML = '<marker id="sk-arw" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#7d8590"/></marker>';
      svg.append(defs);
      const byId = new Map(sk.nodes.map(n => [n.id, n]));
      edgeEls = new Map();
      for (const e of sk.edges) {
        const a = byId.get(e.from), b = byId.get(e.to);
        if (!a || !b) continue;
        const g = document.createElementNS(svg.namespaceURI, 'g');
        g.setAttribute('class', 'sk-edge' + (sel?.kind === 'edge' && sel.id === e.id ? ' sel' : ''));
        const line = document.createElementNS(svg.namespaceURI, 'line');
        line.setAttribute('marker-end', 'url(#sk-arw)');
        const hit = document.createElementNS(svg.namespaceURI, 'line');
        hit.setAttribute('class', 'sk-edge-hit');
        g.append(line, hit);
        let t = null;
        if (e.label) {
          t = document.createElementNS(svg.namespaceURI, 'text');
          t.setAttribute('class', 'sk-edge-label'); t.setAttribute('text-anchor', 'middle');
          t.textContent = e.label;
          g.append(t);
        }
        hit.addEventListener('pointerdown', ev => { ev.stopPropagation(); sel = { kind: 'edge', id: e.id }; render(); });
        hit.addEventListener('dblclick', async ev => {
          ev.stopPropagation();
          const v = await modal.prompt({ title: '连线标注', value: e.label });
          if (v !== null && v !== e.label) { pushUndo(); e.label = v; markDirty(); render(); }
        });
        svg.append(g);
        const rec = { line, hit, t, a, b };
        edgeEls.set(e.id, rec);
        setEdgeXY(rec);
      }
    }
    function setEdgeXY(rec) {
      const p1 = center(rec.a), p2 = center(rec.b);
      rec.line.setAttribute('x1', p1.x); rec.line.setAttribute('y1', p1.y);
      rec.line.setAttribute('x2', p2.x); rec.line.setAttribute('y2', p2.y);
      rec.hit.setAttribute('x1', p1.x); rec.hit.setAttribute('y1', p1.y);
      rec.hit.setAttribute('x2', p2.x); rec.hit.setAttribute('y2', p2.y);
      if (rec.t) { rec.t.setAttribute('x', (p1.x + p2.x) / 2); rec.t.setAttribute('y', (p1.y + p2.y) / 2 - 6); }
    }
    /* 拖拽中只更新受影响连线的坐标，不重建 SVG */
    function refreshEdgesOf(nodeId) {
      for (const rec of edgeEls.values()) {
        if (rec.a.id === nodeId || rec.b.id === nodeId) setEdgeXY(rec);
      }
    }

    /* ---------------- 交互 ---------------- */
    function placeNode(type) {
      const c = canvas;
      const x = snap((c.scrollLeft + c.clientWidth / 2) / zoom - DEFAULTS[type].w / 2 + (Math.random() * 60 - 30));
      const y = snap((c.scrollTop + c.clientHeight / 2) / zoom - DEFAULTS[type].h / 2 + (Math.random() * 60 - 30));
      pushUndo();
      const n = addNode(sk, type, x, y, type === 'note' ? '' : '');
      sel = { kind: 'node', id: n.id };
      markDirty(); render();
      if (type !== 'text') editText(n, layer.querySelector(`[data-id="${n.id}"]`));
    }

    function startResize(e, n, corner) {
      if (connecting || !corner) return;
      e.preventDefault?.();
      const sx = e.clientX, sy = e.clientY;
      const ox = n.x, oy = n.y, ow = n.w, oh = n.h;
      const before = snapshot();
      let raf = 0, last = null, moved = false;
      const move = (ev) => {
        last = ev;
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
          if (!last) return;
          const dx = (last.clientX - sx) / zoom, dy = (last.clientY - sy) / zoom;
          let x = ox, y = oy, w = ow, h = oh;
          if (corner.includes('e')) w = ow + dx;
          if (corner.includes('s')) h = oh + dy;
          if (corner.includes('w')) { w = ow - dx; x = ox + dx; }
          if (corner.includes('n')) { h = oh - dy; y = oy + dy; }
          w = Math.max(24, snap(w));
          h = Math.max(24, snap(h));
          if (corner.includes('w')) x = snap(ox + ow - w);
          if (corner.includes('n')) y = snap(oy + oh - h);
          n.x = x; n.y = y; n.w = w; n.h = h;
          const el = layer.querySelector(`[data-id="${n.id}"]`);
          if (el) {
            el.style.left = x + 'px'; el.style.top = y + 'px';
            el.style.width = w + 'px'; el.style.height = h + 'px';
          }
          refreshEdgesOf(n.id);
          moved = true;
        });
      };
      const up = () => {
        if (raf) cancelAnimationFrame(raf);
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        dragging = false;
        if (!moved) return;
        pushUndo(before);
        markDirty();
        render();
      };
      dragging = true;
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    }

    function onNodePointer(e, n, d) {
      e.stopPropagation();
      if (connecting) {
        if (!connectFrom) { connectFrom = n.id; render(); }
        else if (connectFrom !== n.id) {
          pushUndo();
          addEdge(sk, connectFrom, n.id);
          connectFrom = null;
          markDirty(); render();
        }
        return;
      }
      sel = { kind: 'node', id: n.id };
      /* 只切选中类，不 render()：重建会让闭包里的 d 脱离 DOM，拖拽位移就看不见了 */
      layer.querySelectorAll('.sk-node.sel').forEach(x => x.classList.remove('sel'));
      layer.querySelectorAll('.sk-handle').forEach(x => x.remove());
      d.classList.add('sel');
      if (n.type !== 'diamond') {
        for (const corner of HANDLE_CORNERS) {
          d.append(el('span', { class: `sk-handle sk-h-${corner}`, 'data-corner': corner, title: '拖动调整大小' }));
        }
      }
      const sx = e.clientX, sy = e.clientY, ox = n.x, oy = n.y;
      const before = snapshot();
      /* 拖拽期间关闭窗口毛玻璃：backdrop-filter 每帧重合成是卡顿主因 */
      const bf = win.el.style.backdropFilter || getComputedStyle(win.el).backdropFilter;
      win.el.style.backdropFilter = 'none';
      win.el.style.webkitBackdropFilter = 'none';
      let raf = 0, last = null;
      /* 实时按 id 查活动元素：拖拽中可能因文本编辑 blur 等触发 render() 重建，闭包元素会失效 */
      const liveEl = () => layer.querySelector(`[data-id="${n.id}"]`);
      const move = (ev) => {
        last = ev;
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
          if (!last) return;
          n.x = snap(ox + (last.clientX - sx) / zoom);
          n.y = snap(oy + (last.clientY - sy) / zoom);
          const el = liveEl();
          if (el) { el.style.left = n.x + 'px'; el.style.top = n.y + 'px'; }
          refreshEdgesOf(n.id);
        });
      };
      const up = (ev) => {
        if (raf) cancelAnimationFrame(raf);
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        win.el.style.backdropFilter = bf && bf !== 'none' ? bf : '';
        win.el.style.webkitBackdropFilter = win.el.style.backdropFilter;
        dragging = false;
        if (ev.clientX !== sx || ev.clientY !== sy) {
          pushUndo(before);
          markDirty();
        }
      };
      dragging = true;
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    }

    function editText(n, d) {
      const tEl = d?.querySelector('.sk-node-t');
      if (!tEl) return;
      tEl.contentEditable = 'true';
      tEl.focus();
      const sel0 = window.getSelection(); const rng = document.createRange();
      rng.selectNodeContents(tEl); sel0.removeAllRanges(); sel0.addRange(rng);
      const done = (commit) => {
        tEl.contentEditable = 'false';
        if (commit) {
          const next = tEl.textContent.trim();
          if (next !== n.text) { pushUndo(); n.text = next; markDirty(); }
        }
        if (!dragging) render();
        tEl.removeEventListener('blur', onBlur); tEl.removeEventListener('keydown', onKey);
      };
      const onBlur = () => done(true);
      const onKey = (ev) => {
        if (ev.key === 'Escape') { ev.preventDefault(); tEl.textContent = n.text; done(false); }
        if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); tEl.blur(); }
        ev.stopPropagation();
      };
      tEl.addEventListener('blur', onBlur);
      tEl.addEventListener('keydown', onKey);
    }

    function deleteSel() {
      if (!sel) return;
      pushUndo();
      if (sel.kind === 'node') removeNode(sk, sel.id);
      else removeEdge(sk, sel.id);
      sel = null;
      markDirty(); render();
    }
    function duplicateSel() {
      if (sel?.kind !== 'node') return;
      const src = sk.nodes.find(n => n.id === sel.id);
      if (!src) return;
      const before = snapshot();
      const n = addNode(sk, src.type, snap(src.x + 20), snap(src.y + 20), src.text);
      n.w = src.w; n.h = src.h; n.fill = src.fill; n.stroke = src.stroke;
      sel = { kind: 'node', id: n.id };
      pushUndo(before);
      markDirty(); render();
    }

    canvas.addEventListener('pointerdown', () => { sel = null; render(); });
    canvas.addEventListener('wheel', e => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setZoom(zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12));
    }, { passive: false });
    /* 滚动画布同样会触发窗口毛玻璃重合成：滚动期间临时关闭，停 250ms 后恢复 */
    let scrollTimer = 0;
    canvas.addEventListener('scroll', () => {
      win.el.style.backdropFilter = 'none';
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => { win.el.style.backdropFilter = ''; }, 250);
    }, { passive: true });
    const keyH = (e) => {
      if (e.target.isContentEditable) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = String(e.key).toLowerCase();
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
      } else if (mod && key === 'y') {
        e.preventDefault();
        redo();
      } else if (mod && key === 'd') {
        e.preventDefault();
        duplicateSel();
      } else if (mod && (key === '=' || key === '+')) {
        e.preventDefault();
        setZoom(zoom * 1.25);
      } else if (mod && key === '-') {
        e.preventDefault();
        setZoom(zoom / 1.25);
      } else if (mod && key === '0') {
        e.preventDefault();
        fitZoom();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        deleteSel();
      } else if (e.key === 'Escape') {
        connecting = false; connectFrom = null; btnConnect.classList.remove('on'); sel = null; render();
      }
    };
    win.el.addEventListener('keydown', keyH);

    /* ---------------- PNG 导出 ---------------- */
    async function exportPng() {
      await exportSketchPng(sk);
    }

    /* ---------------- 文件 ---------------- */
    function markDirty() {
      dirty = true;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => save(false), 1500);
    }
    const sketchFiles = createSketchFiles({
      getSketch: () => sk,
      setSketch: (v) => { sk = v; },
      getPath: () => path,
      setPath: (p) => { path = p; },
      setDirty: (d) => { dirty = d; },
      onNew: () => {
        sel = null; history.clear(); updateUndoButtons();
        zoom = 1; applyZoom(); render();
      },
      onLoaded: () => {
        sel = null; connectFrom = null;
        history.clear(); updateUndoButtons();
        render(); fitZoom();
      },
      refresh: render,
    });
    const { save, openDialog, newDialog, loadFile, restoreLast } = sketchFiles;

    applyZoom();
    updateUndoButtons();
    if (ctx.args?.path) loadFile(ctx.args.path);
    else restoreLast().then(ok => { if (!ok) render(); });
    const offOpen = ctx.ipc.on('sketch/open', ({ path: p } = {}) => { if (p) loadFile(p); });

    render();
    return {
      destroy() { clearTimeout(saveTimer); clearTimeout(scrollTimer); offOpen(); win.el.removeEventListener('keydown', keyH); },
      onCloseRequest() { return dirty; },
    };
  },
};
