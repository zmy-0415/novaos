import ai from './ai.js';
/* NovaOS 应用：画图 —— Canvas 画笔/形状/油漆桶/吸管/撤销，保存到「图片」目录 */
import { el } from '../../system/sdk/dom.js';
import { vfs } from '../../system/sdk/fs.js';
import { icon } from '../../system/sdk/icons.js';
import { notify } from '../../system/sdk/notify.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';






useStyle(import.meta.url);

const PALETTE = ['#1b1d20', '#ffffff', '#e5484d', '#e8722d', '#e8a33d', '#46c26e', '#2ba8a0', '#4c7dff', '#7c5cff', '#e359a8', '#8d6a3a', '#8d9094'];

function hexToRgb(hex) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [0, 0, 0];
}

export default {
  ai,
  id: 'paint',
  title: '画图',
  width: 900, height: 620,

  setup(ctx) {
    const { win } = ctx;
    const state = { tool: 'brush', color: '#1b1d20', size: 4 };
    let drawing = false;
    let startPos = null;
    let snapshot = null;
    const undoStack = [];
    const redoStack = [];

    const canvas = el('canvas', { width: 920, height: 580, class: 'paint-canvas' });
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, canvas.width, canvas.height);

    /* 工具栏 */
    const TOOLS = [
      ['brush', '画笔', 'pencil'], ['eraser', '橡皮', 'x'], ['line', '直线', 'minus'],
      ['rect', '矩形', 'chrome-max'], ['ellipse', '椭圆', 'globe'], ['fill', '填充', 'paint'], ['pick', '吸管', 'search'],
    ];
    const toolRow = el('div', { class: 'row', style: { gap: '4px' } });
    for (const [id, name, ic] of TOOLS) {
      const b = el('button', {
        class: 'paint-tool' + (id === state.tool ? ' on' : ''), title: name, html: icon(ic, 15),
        onclick: () => {
          state.tool = id;
          toolRow.querySelectorAll('.paint-tool').forEach(x => x.classList.remove('on'));
          b.classList.add('on');
        },
      });
      toolRow.append(b);
    }

    const colorInput = el('input', { type: 'color', value: state.color, class: 'paint-color', title: '颜色' });
    colorInput.addEventListener('input', () => { state.color = colorInput.value; });

    const swatches = el('div', { class: 'paint-swatches' });
    for (const c of PALETTE) {
      swatches.append(el('button', {
        class: 'paint-swatch' + (c === state.color ? ' on' : ''), style: { background: c }, title: c,
        onclick: () => {
          state.color = c; colorInput.value = c;
          swatches.querySelectorAll('.paint-swatch').forEach(x => x.classList.remove('on'));
          swatches.querySelector(`[title="${c}"]`)?.classList.add('on');
        },
      }));
    }

    const sizeInput = el('input', { type: 'range', min: 1, max: 40, value: state.size, style: { width: '110px' }, title: '笔刷粗细' });
    const sizeLabel = el('span', { class: 'hint', text: `${state.size}px` });
    sizeInput.addEventListener('input', () => { state.size = +sizeInput.value; sizeLabel.textContent = `${state.size}px`; });

    function pushUndo() {
      undoStack.push(g.getImageData(0, 0, canvas.width, canvas.height));
      if (undoStack.length > 18) undoStack.shift();
      redoStack.length = 0;
      btnUndo.disabled = false;
      btnRedo.disabled = true;
    }
    function undo() {
      const img = undoStack.pop();
      if (img) { redoStack.push(g.getImageData(0, 0, canvas.width, canvas.height)); g.putImageData(img, 0, 0); }
      btnUndo.disabled = undoStack.length === 0;
      btnRedo.disabled = redoStack.length === 0;
    }
    function redo() {
      const img = redoStack.pop();
      if (img) { undoStack.push(g.getImageData(0, 0, canvas.width, canvas.height)); g.putImageData(img, 0, 0); }
      btnRedo.disabled = redoStack.length === 0;
      btnUndo.disabled = undoStack.length === 0;
    }
    const btnUndo = el('button', { class: 'btn', text: '撤销', title: 'Ctrl+Z', onclick: undo, disabled: true });
    const btnRedo = el('button', { class: 'btn', text: '重做', title: 'Ctrl+Y', onclick: redo, disabled: true });
    const btnClear = el('button', {
      class: 'btn', text: '清空',
      onclick: () => { pushUndo(); g.fillStyle = '#ffffff'; g.fillRect(0, 0, canvas.width, canvas.height); },
    });

    async function save() {
      const name = `画图-${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36)}.png`;
      const dir = `${users.homeOf()}/图片`;
      try {
        await vfs.ensureDir(dir);
        await vfs.write(`${dir}/${name}`, canvas.toDataURL('image/png'), { mime: 'image/png' });
        notify.push({ title: '画图已保存', body: `${name} 已存入「图片」`, icon: 'image', source: '画图' });
      } catch (e) {
        notify.push({ title: '保存失败', body: String(e.message || e), icon: 'alert', source: '画图' });
      }
    }
    const btnSave = el('button', { class: 'btn primary', text: '保存到图片', onclick: save });
    const actions = el('div', { class: 'paint-actions' }, btnUndo, btnRedo, btnClear, btnSave);

    win.body.classList.add('app-paint');
    win.body.append(
      el('div', { class: 'paint-bar row' },
        toolRow,
        el('span', { class: 'paint-sep' }),
        colorInput, swatches,
        el('span', { class: 'paint-sep' }),
        sizeInput, sizeLabel,
        el('span', { class: 'grow' }),
        actions,
      ),
      el('div', { class: 'paint-wrap' }, canvas),
    );

    const keyH = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    };
    win.el.addEventListener('keydown', keyH);

    /* 指针绘制 */
    const pos = (e) => {
      const r = canvas.getBoundingClientRect();
      return {
        x: Math.round((e.clientX - r.left) * canvas.width / r.width),
        y: Math.round((e.clientY - r.top) * canvas.height / r.height),
      };
    };
    const stroke = (c) => { g.strokeStyle = c; g.lineWidth = state.size; g.lineCap = 'round'; g.lineJoin = 'round'; };

    canvas.addEventListener('pointerdown', e => {
      const p = pos(e);
      if (state.tool === 'pick') {
        const d = g.getImageData(p.x, p.y, 1, 1).data;
        state.color = `#${[d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('')}`;
        colorInput.value = state.color;
        return;
      }
      if (state.tool === 'fill') {
        pushUndo();
        floodFill(p.x, p.y, state.color);
        return;
      }
      drawing = true;
      startPos = p;
      canvas.setPointerCapture(e.pointerId);
      try { snapshot = g.getImageData(0, 0, canvas.width, canvas.height); } catch { snapshot = null; }
      pushUndo();
      if (state.tool === 'brush' || state.tool === 'eraser') {
        g.fillStyle = state.tool === 'eraser' ? '#ffffff' : state.color;
        g.beginPath();
        g.arc(p.x, p.y, state.size / 2, 0, Math.PI * 2);
        g.fill();
        stroke(state.tool === 'eraser' ? '#ffffff' : state.color);
        g.beginPath();
        g.moveTo(p.x, p.y);
      }
    });

    canvas.addEventListener('pointermove', e => {
      if (!drawing) return;
      const p = pos(e);
      if (state.tool === 'brush' || state.tool === 'eraser') {
        g.lineTo(p.x, p.y);
        g.stroke();
        return;
      }
      if (snapshot) g.putImageData(snapshot, 0, 0);
      stroke(state.color);
      g.beginPath();
      if (state.tool === 'line') {
        g.moveTo(startPos.x, startPos.y); g.lineTo(p.x, p.y);
      } else if (state.tool === 'rect') {
        g.rect(startPos.x, startPos.y, p.x - startPos.x, p.y - startPos.y);
      } else if (state.tool === 'ellipse') {
        g.ellipse((startPos.x + p.x) / 2, (startPos.y + p.y) / 2,
          Math.abs(p.x - startPos.x) / 2, Math.abs(p.y - startPos.y) / 2, 0, 0, Math.PI * 2);
      }
      g.stroke();
    });

    const endStroke = () => { drawing = false; startPos = null; snapshot = null; };
    canvas.addEventListener('pointerup', endStroke);
    canvas.addEventListener('pointercancel', endStroke);

    /* 油漆桶（4 连通填充，容差 6） */
    function floodFill(sx, sy, hex) {
      const w = canvas.width, h = canvas.height;
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) return;
      const img = g.getImageData(0, 0, w, h);
      const d = img.data;
      const si = (sy * w + sx) * 4;
      const sr = d[si], sg = d[si + 1], sb = d[si + 2];
      const [fr, fgc, fb] = hexToRgb(hex);
      if (Math.abs(sr - fr) < 3 && Math.abs(sg - fgc) < 3 && Math.abs(sb - fb) < 3) return;
      const near = i => Math.abs(d[i] - sr) < 6 && Math.abs(d[i + 1] - sg) < 6 && Math.abs(d[i + 2] - sb) < 6;
      /* visited 集合必不可少：填充色与种子色的差落在 [3,6) 时，填完的像素仍满足 near()，
         没有 visited 会反复重填并互相推入邻点，栈无限增长 → 死循环冻结整个标签页 */
      const seen = new Set();
      const stack = [[sx, sy]];
      while (stack.length) {
        const [x, y] = stack.pop();
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = (y * w + x) * 4;
        if (seen.has(i) || !near(i)) continue;
        seen.add(i);
        d[i] = fr; d[i + 1] = fgc; d[i + 2] = fb; d[i + 3] = 255;
        stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
      }
      g.putImageData(img, 0, 0);
    }

    return { destroy() { win.el.removeEventListener('keydown', keyH); } };
  },
};
