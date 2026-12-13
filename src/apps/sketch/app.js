/* NovaOS 应用：设计白板 —— 架构图/流程图/脑图草图，数据存为 *.sketch.json
 * 形状节点 + 连线 + 文本便签；网格吸附；导出 PNG；文件可被资源管理器/终端/AI 读写。
 */
import { ipc } from '../../system/sdk/bus.js';
import { el, escapeHtml } from '../../system/sdk/dom.js';
import { pickFile } from '../../system/sdk/filepicker.js';
import { vfs } from '../../system/sdk/fs.js';
import { icon } from '../../system/sdk/icons.js';
import { modal } from '../../system/sdk/modal.js';
import { notify } from '../../system/sdk/notify.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';







import { newSketch, parseSketch, addNode, removeNode, addEdge, removeEdge, moveNode, snap, center, bounds, DEFAULTS } from './lib/model.js';


useStyle(import.meta.url);

const WORLD = { w: 2400, h: 1600 };
const TOOLS = [
  ['rect', '矩形', 'chrome-max'], ['ellipse', '椭圆', 'globe'], ['diamond', '判断', 'minus'],
  ['note', '便签', 'file-text'], ['text', '文本', 'pencil'],
];
const sketchDir = () => `${users.homeOf()}/文档/设计`;

export default {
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
    const btnPng = el('button', { class: 'btn sm', html: icon('image', 13) + ' 导出 PNG', onclick: exportPng });
    const btnNew = el('button', { class: 'btn sm', html: icon('plus', 13) + ' 新建', onclick: newDialog });
    const btnOpen = el('button', { class: 'btn sm', html: icon('folder', 13) + ' 打开', onclick: openDialog });
    const btnSave = el('button', { class: 'btn sm primary', html: icon('save', 13) + ' 保存', onclick: () => save(true) });

    const world = el('div', { class: 'sk-world' });
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'sk-edges');
    svg.setAttribute('width', WORLD.w); svg.setAttribute('height', WORLD.h);
    const layer = el('div', { class: 'sk-nodes' });
    world.append(svg, layer);
    const canvas = el('div', { class: 'sk-canvas' }, world);

    win.body.classList.add('app-sketch');
    win.body.append(
      el('div', { class: 'sk-head' },
        el('span', { class: 'sk-ic', html: icon('palette', 18) }), nameEl, fileEl,
        el('span', { class: 'grow' }),
        ...TOOLS.map(([t]) => toolBtns[t]), btnConnect, btnDel,
        el('span', { class: 'sk-sep' }), btnPng, btnNew, btnOpen, btnSave,
      ),
      canvas,
      el('div', { class: 'sk-foot' }, hintEl),
    );
    nameEl.addEventListener('click', async () => {
      const v = await modal.prompt({ title: '白板名称', value: sk.name });
      if (v) { sk.name = v; markDirty(); render(); }
    });

    /* ---------------- 渲染 ---------------- */
    function render() {
      nameEl.textContent = sk.name;
      fileEl.textContent = path ? path.replace(/^.*\/文档\//, '') : '（未保存）';
      hintEl.textContent = connecting
        ? (connectFrom ? '连线：起点已选，点击目标节点完成' : '连线：点击起点节点')
        : (sel ? 'Del 删除所选 · 双击编辑文字 · 拖拽移动' : '点工具加形状 · 拖拽移动 · 双击编辑 · 「连线」后依次点两个节点');
      layer.innerHTML = '';
      for (const n of sk.nodes) layer.append(nodeEl(n));
      renderEdges();
    }

    function nodeEl(n) {
      const d = el('div', {
        class: `sk-node sk-${n.type}` + (sel?.kind === 'node' && sel.id === n.id ? ' sel' : '') + (connectFrom === n.id ? ' src' : ''),
        style: { left: n.x + 'px', top: n.y + 'px', width: n.w + 'px', height: n.h + 'px', background: n.fill, borderColor: n.stroke },
        'data-id': n.id,
      }, el('div', { class: 'sk-node-t', text: n.text || '' }));
      d.addEventListener('pointerdown', e => onNodePointer(e, n, d));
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
          if (v !== null) { e.label = v; markDirty(); render(); }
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
      const x = snap(c.scrollLeft + c.clientWidth / 2 - DEFAULTS[type].w / 2 + (Math.random() * 60 - 30));
      const y = snap(c.scrollTop + c.clientHeight / 2 - DEFAULTS[type].h / 2 + (Math.random() * 60 - 30));
      const n = addNode(sk, type, x, y, type === 'note' ? '' : '');
      sel = { kind: 'node', id: n.id };
      markDirty(); render();
      if (type !== 'text') editText(n, layer.querySelector(`[data-id="${n.id}"]`));
    }

    function onNodePointer(e, n, d) {
      e.stopPropagation();
      if (connecting) {
        if (!connectFrom) { connectFrom = n.id; render(); }
        else if (connectFrom !== n.id) {
          addEdge(sk, connectFrom, n.id);
          connectFrom = null;
          markDirty(); render();
        }
        return;
      }
      sel = { kind: 'node', id: n.id };
      /* 只切选中类，不 render()：重建会让闭包里的 d 脱离 DOM，拖拽位移就看不见了 */
      layer.querySelectorAll('.sk-node.sel').forEach(x => x.classList.remove('sel'));
      d.classList.add('sel');
      const sx = e.clientX, sy = e.clientY, ox = n.x, oy = n.y;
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
          n.x = snap(ox + last.clientX - sx);
          n.y = snap(oy + last.clientY - sy);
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
        if (ev.clientX !== sx || ev.clientY !== sy) markDirty();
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
        if (commit) { n.text = tEl.textContent.trim(); markDirty(); }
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
      if (sel.kind === 'node') removeNode(sk, sel.id);
      else removeEdge(sk, sel.id);
      sel = null;
      markDirty(); render();
    }

    canvas.addEventListener('pointerdown', () => { sel = null; render(); });
    /* 滚动画布同样会触发窗口毛玻璃重合成：滚动期间临时关闭，停 250ms 后恢复 */
    let scrollTimer = 0;
    canvas.addEventListener('scroll', () => {
      win.el.style.backdropFilter = 'none';
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => { win.el.style.backdropFilter = ''; }, 250);
    }, { passive: true });
    const keyH = (e) => {
      if (e.target.isContentEditable) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { deleteSel(); }
      else if (e.key === 'Escape') { connecting = false; connectFrom = null; btnConnect.classList.remove('on'); sel = null; render(); }
    };
    win.el.addEventListener('keydown', keyH);

    /* ---------------- PNG 导出 ---------------- */
    async function exportPng() {
      if (!sk.nodes.length) return modal.alert({ title: '导出 PNG', message: '白板还是空的。' });
      const pad = 40;
      const bb = bounds(sk);
      const cv = document.createElement('canvas');
      cv.width = Math.ceil(bb.w + pad * 2); cv.height = Math.ceil(bb.h + pad * 2);
      const g = cv.getContext('2d');
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, cv.width, cv.height);
      g.translate(pad - bb.x, pad - bb.y);
      const byId = new Map(sk.nodes.map(n => [n.id, n]));
      g.strokeStyle = '#7d8590'; g.lineWidth = 1.6;
      for (const e of sk.edges) {
        const a = byId.get(e.from), b = byId.get(e.to);
        if (!a || !b) continue;
        const p1 = center(a), p2 = center(b);
        g.beginPath(); g.moveTo(p1.x, p1.y); g.lineTo(p2.x, p2.y); g.stroke();
        const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
        g.beginPath();
        g.moveTo(p2.x, p2.y);
        g.lineTo(p2.x - 12 * Math.cos(ang - 0.4), p2.y - 12 * Math.sin(ang - 0.4));
        g.lineTo(p2.x - 12 * Math.cos(ang + 0.4), p2.y - 12 * Math.sin(ang + 0.4));
        g.closePath(); g.fillStyle = '#7d8590'; g.fill();
        if (e.label) { g.fillStyle = '#57606a'; g.font = '12px sans-serif'; g.textAlign = 'center'; g.fillText(e.label, (p1.x + p2.x) / 2, (p1.y + p2.y) / 2 - 6); }
      }
      for (const n of sk.nodes) {
        g.fillStyle = n.fill === 'transparent' ? 'rgba(0,0,0,0)' : n.fill;
        g.strokeStyle = n.stroke === 'transparent' ? 'rgba(0,0,0,0)' : n.stroke;
        g.beginPath();
        if (n.type === 'ellipse') g.ellipse(n.x + n.w / 2, n.y + n.h / 2, n.w / 2, n.h / 2, 0, 0, Math.PI * 2);
        else if (n.type === 'diamond') { g.moveTo(n.x + n.w / 2, n.y); g.lineTo(n.x + n.w, n.y + n.h / 2); g.lineTo(n.x + n.w / 2, n.y + n.h); g.lineTo(n.x, n.y + n.h / 2); g.closePath(); }
        else if (g.roundRect) g.roundRect(n.x, n.y, n.w, n.h, n.type === 'note' ? 4 : 8);
        else g.rect(n.x, n.y, n.w, n.h);
        if (n.type !== 'text') { g.fill(); g.stroke(); }
        if (n.text) {
          g.fillStyle = '#1b1d20'; g.font = `${n.type === 'note' ? 13 : 13}px sans-serif`; g.textAlign = 'center';
          const words = n.text.split('\n');
          words.slice(0, 5).forEach((w, i) => g.fillText(w.length > 18 ? w.slice(0, 18) + '…' : w, n.x + n.w / 2, n.y + n.h / 2 + (i - (words.length - 1) / 2) * 16 + 4));
        }
      }
      const name = `${sk.name}-${Date.now().toString(36)}.png`;
      const dir = `${users.homeOf()}/图片`;
      try {
        await vfs.ensureDir(dir);
        await vfs.write(`${dir}/${name}`, cv.toDataURL('image/png'), { mime: 'image/png' });
        notify.push({ title: '已导出 PNG', body: `${name} 存入「图片」`, icon: 'image', source: '设计白板' });
      } catch (e) { modal.alert({ title: '导出失败', message: String(e?.message || e) }); }
    }

    /* ---------------- 文件 ---------------- */
    function markDirty() {
      dirty = true;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => save(false), 1500);
    }
    async function save(explicit) {
      try {
        if (!path) {
          const v = await modal.prompt({ title: '保存白板', label: '存为（~/文档/设计/ 下）', value: `${sk.name}.sketch.json` });
          if (!v) return;
          path = `${sketchDir()}/${v.replace(/\.sketch\.json$/i, '')}.sketch.json`;
        }
        await vfs.ensureDir(sketchDir());
        await vfs.write(path, JSON.stringify(sk, null, 2));
        dirty = false;
        render();
        if (explicit) notify.push({ title: '白板已保存', body: path, icon: 'palette', source: '设计白板' });
      } catch (e) { modal.alert({ title: '保存失败', message: String(e?.message || e) }); }
    }
    async function openDialog() {
      /* 统一文件选择器：默认落在白板目录，但可以切到任意目录去找 */
      const p = await pickFile({
        title: '打开白板', accept: ['.sketch.json'], startDir: sketchDir(),
        hintText: '白板文件是 *.sketch.json；没有的话点「新建」开始',
      });
      if (p) await loadFile(p);
    }
    async function newDialog() {
      const v = await modal.prompt({ title: '新建白板', label: '名称', value: '新白板' });
      if (!v) return;
      sk = newSketch(v); path = null; dirty = true; sel = null; render(); save(false);
    }
    async function loadFile(p) {
      try { sk = parseSketch(await vfs.read(p)); path = p; dirty = false; sel = null; render(); }
      /* 打不开要挡住用户：只闪一条 toast，看起来就像"点了没反应" */
      catch (e) { modal.alert({ title: '白板打开失败', message: `${p}\n${String(e?.message || e)}` }); }
    }

    (async () => {
      if (ctx.args?.path) return loadFile(ctx.args.path);
      /* 默认拉起最近的一块白板（与看板行为一致） */
      try {
        const nodes = (await vfs.list(sketchDir())).filter(n => /\.sketch\.json$/i.test(n.name))
          .sort((a, b) => (b.modified || 0) - (a.modified || 0));
        if (nodes.length) return loadFile(`${sketchDir()}/${nodes[0].name}`);
      } catch { /* 首次使用：空白白板 */ }
      render();
    })();
    const offOpen = ctx.ipc.on('sketch/open', ({ path: p } = {}) => { if (p) loadFile(p); });

    render();
    return {
      destroy() { clearTimeout(saveTimer); clearTimeout(scrollTimer); offOpen(); win.el.removeEventListener('keydown', keyH); },
      onCloseRequest() { return dirty; },
    };
  },
};
