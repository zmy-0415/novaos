import ai from './ai.js';
/* NovaOS 应用：相册 —— 目录缩略图浏览 + 灯箱（滚轮缩放 / 拖拽平移 / 旋转 / 失败原因）+ 设为壁纸 */
import { el, dirname, joinPath } from '../../system/sdk/dom.js';
import { fmtBytes } from '../../system/sdk/env.js';
import { vfs } from '../../system/sdk/fs.js';
import { icon } from '../../system/sdk/icons.js';
import { notify } from '../../system/sdk/notify.js';
import { settings } from '../../system/sdk/settings.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';
import { isImageNode, isDataUrl } from '../../system/sdk/vfs-model.js';










useStyle(import.meta.url);

const ZOOM_MIN = 0.1, ZOOM_MAX = 16, ZOOM_STEP = 1.25;

/** 图片正文的实际字节数：data URL 按 base64 长度折算，否则用节点记录的大小 */
function bytesOf(src, node) {
  if (isDataUrl(src)) {
    const comma = src.indexOf(',');
    if (/;base64/i.test(src.slice(0, comma))) {
      return Math.floor(src.slice(comma + 1).replace(/=+$/, '').length * 3 / 4);
    }
  }
  return node?.size || 0;
}

/** 解不开时给用户看得懂的原因 */
function failReason(src, err) {
  if (err) return `读取失败：${err?.message || err}`;
  if (typeof src !== 'string' || !src) return '文件内容为空。';
  if (!isDataUrl(src)) return '文件内容不是有效的图片数据（导入或解压时被按文本处理过）。请删除后重新拖入导入。';
  return '浏览器无法解码这张图片：格式不受支持，或文件已损坏。';
}

export default {
  ai,
  id: 'gallery',
  title: '相册',
  width: 880, height: 600,

  setup(ctx) {
    const { win, args, ipc } = ctx;
    let dir = args?.dir || (args?.view ? dirname(args.view) : `${users.homeOf()}/图片`);
    let path = args?.view || null;   // 当前查看的图片路径（null = 浏览模式）
    let list = [];
    let idx = -1;
    let suppressClick = false;
    const view = { scale: 1, rot: 0, x: 0, y: 0 };   // scale 1 = 适应窗口；x/y 相对窗口中心

    const grid = el('div', { class: 'gal-grid' });
    const viewer = el('div', { class: 'gal-viewer' });
    const main = el('div', { class: 'gal-main' }, grid, viewer);

    const btnBack = el('button', { class: 'btn', html: icon('chev-l', 14), title: '上一张（←）' });
    const btnNext = el('button', { class: 'btn', html: icon('chev-r', 14), title: '下一张（→）' });
    const btnGrid = el('button', { class: 'btn', html: icon('grid', 14), title: '缩略图（Esc）' });
    const btnZoomOut = el('button', { class: 'btn', text: '－', title: '缩小（-）' });
    const btnZoomFit = el('button', { class: 'btn', text: '适应', title: '适应窗口（0）' });
    const btnZoomIn = el('button', { class: 'btn', text: '＋', title: '放大（+）' });
    const btnRot = el('button', { class: 'btn', text: '旋转', title: '旋转 90°（R）' });
    const btnWall = el('button', { class: 'btn', html: icon('image', 14), title: '设为壁纸' });
    const label = el('span', { class: 'hint gal-label', text: '' });

    win.body.classList.add('app-gallery');
    win.body.append(
      el('div', { class: 'gal-bar row' },
        btnGrid, btnBack, btnNext,
        el('span', { class: 'paint-sep' }),
        btnZoomOut, btnZoomFit, btnZoomIn, btnRot,
        el('span', { class: 'grow' }), label,
        el('span', { class: 'grow' }), btnWall,
      ),
      main,
    );

    async function load() {
      let nodes = [];
      try { nodes = await vfs.list(dir); } catch { /* 目录不存在 */ }
      list = nodes.filter(n => n.type === 'file' && isImageNode(n));
      if (path) {
        idx = list.findIndex(n => joinPath(dir, n.name) === path);
        if (idx < 0) path = null;
      }
      render();
    }

    function render() {
      if (path && idx >= 0) renderViewer(); else renderGrid();
    }

    function back() { path = null; renderGrid(); }

    function renderGrid() {
      viewer.classList.remove('is-open');
      grid.style.display = '';
      grid.innerHTML = '';
      grid.classList.toggle('empty', !list.length);
      label.textContent = `${dir} · ${list.length} 张图片`;
      win.setTitle('相册');
      if (!list.length) {
        grid.append(el('div', { class: 'gal-empty' },
          el('div', { class: 'gal-empty-ic', html: icon('image', 56) }),
          el('div', { class: 'gal-empty-t', text: '还没有图片' }),
          el('div', { class: 'hint', text: '把图片拖入资源管理器导入，或保存到「图片」目录' })));
        return;
      }
      list.forEach((n, i) => {
        const p = joinPath(dir, n.name);
        const img = el('img', { alt: n.name, loading: 'lazy', draggable: 'false' });
        const btn = el('button', {
          class: 'gal-thumb', title: n.name,
          onclick: () => { path = p; idx = i; renderViewer(); },
        },
          img,
          el('div', { class: 'gal-thumb-broken', html: icon('image', 28) }),
          el('span', { class: 'gal-thumb-name', text: n.name }),
        );
        const broken = () => btn.classList.add('is-broken');
        img.onerror = broken;
        vfs.read(p).then(src => { img.src = src; }).catch(broken);
        grid.append(btn);
      });
    }

    function apply() {
      const img = viewer.querySelector('.gal-img');
      if (!img) return;
      const swap = view.rot % 180 !== 0;
      img.style.transform = `translate(${view.x}px, ${view.y}px) rotate(${view.rot}deg) scale(${view.scale})`;
      /* 旋转 90°/270° 时可视宽高互换，按窗口另一轴限制才能完整显示 */
      img.style.maxWidth = swap ? `${viewer.clientHeight}px` : '100%';
      img.style.maxHeight = swap ? `${viewer.clientWidth}px` : '100%';
    }

    function resetView() { view.scale = 1; view.rot = 0; view.x = 0; view.y = 0; }

    /** 以 (cx, cy) 为锚点缩放；省略坐标则绕窗口中心 */
    function zoomTo(next, cx, cy) {
      const target = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next));
      const k = target / view.scale;
      const r = viewer.getBoundingClientRect();
      const ox = cx === undefined ? 0 : cx - (r.left + r.width / 2);
      const oy = cy === undefined ? 0 : cy - (r.top + r.height / 2);
      view.x = ox - (ox - view.x) * k;
      view.y = oy - (oy - view.y) * k;
      view.scale = target;
      apply();
    }

    function setLabel(node, img, src) {
      const parts = [node.name, `${idx + 1}/${list.length}`];
      if (img?.naturalWidth) parts.push(`${img.naturalWidth}×${img.naturalHeight}`);
      const bytes = bytesOf(src, node);
      if (bytes) parts.push(fmtBytes(bytes));
      label.textContent = parts.join(' · ');
    }

    function renderViewer() {
      grid.style.display = 'none';
      viewer.classList.add('is-open');
      viewer.innerHTML = '';
      const node = list[idx];
      if (!node) { back(); return; }
      const p = joinPath(dir, node.name);
      resetView();
      const img = el('img', { class: 'gal-img', alt: node.name, draggable: 'false' });
      const errBox = el('div', { class: 'gal-err' });
      errBox.style.display = 'none';
      viewer.append(img, errBox);
      win.setTitle(`${node.name} - 相册`);
      setLabel(node, null, null);

      let src = null;
      const fail = (e) => {
        img.style.display = 'none';
        errBox.style.display = '';
        errBox.replaceChildren(el('span', { class: 'gal-err-name', text: node.name }), failReason(src, e));
        label.textContent = `${node.name} · 无法显示`;
      };
      img.onload = () => { setLabel(node, img, src); apply(); };
      img.onerror = () => fail(null);
      /* 大文件正文在 OPFS（node.content 为空引用），一律经 vfs.read 取内容 */
      vfs.read(p).then(s => { src = s; img.src = s; }).catch(fail);

      let drag = null;
      img.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        drag = { x: e.clientX - view.x, y: e.clientY - view.y, moved: false };
        img.setPointerCapture(e.pointerId);
        img.classList.add('is-drag');
      });
      img.addEventListener('pointermove', e => {
        if (!drag) return;
        const nx = e.clientX - drag.x, ny = e.clientY - drag.y;
        if (!drag.moved && Math.hypot(nx - view.x, ny - view.y) > 2) drag.moved = true;
        view.x = nx; view.y = ny;
        apply();
      });
      const endDrag = e => {
        if (!drag) return;
        if (drag.moved) suppressClick = true;
        drag = null;
        img.classList.remove('is-drag');
        try { img.releasePointerCapture(e.pointerId); } catch { /* 指针已释放 */ }
      };
      img.addEventListener('pointerup', endDrag);
      img.addEventListener('pointercancel', endDrag);
      img.addEventListener('dblclick', () => {
        if (view.scale === 1) zoomTo(2); else { resetView(); apply(); }
      });
    }

    function step(d) {
      if (!list.length) return;
      idx = (idx + d + list.length) % list.length;
      path = joinPath(dir, list[idx].name);
      renderViewer();
    }

    btnBack.addEventListener('click', () => step(-1));
    btnNext.addEventListener('click', () => step(1));
    btnGrid.addEventListener('click', back);
    btnZoomIn.addEventListener('click', () => zoomTo(view.scale * ZOOM_STEP));
    btnZoomOut.addEventListener('click', () => zoomTo(view.scale / ZOOM_STEP));
    btnZoomFit.addEventListener('click', () => { resetView(); apply(); });
    btnRot.addEventListener('click', () => { view.rot = (view.rot + 90) % 360; apply(); });
    btnWall.addEventListener('click', async () => {
      const node = list[idx];
      if (!node || !path) { notify.push({ title: '相册', body: '请先打开一张图片', icon: 'image', source: '相册' }); return; }
      const content = await vfs.read(joinPath(dir, node.name)).catch(() => '');
      if (!isDataUrl(content)) {
        notify.push({ title: '无法设为壁纸', body: `${node.name}：内容不是可用的图像数据`, icon: 'alert', source: '相册' });
        return;
      }
      settings.set('customWallpaper', content);
      settings.set('wallpaper', 'custom');
      notify.push({ title: '壁纸已更新', body: node.name, icon: 'image', source: '相册' });
    });

    viewer.addEventListener('pointerdown', () => { suppressClick = false; });
    viewer.addEventListener('click', e => {
      if (e.target !== viewer) return;         // 只有点空白处才回到缩略图
      if (suppressClick) { suppressClick = false; return; }
      back();
    });
    viewer.addEventListener('wheel', e => {
      if (!path) return;
      e.preventDefault();
      zoomTo(view.scale * (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP), e.clientX, e.clientY);
    }, { passive: false });

    win.body.addEventListener('keydown', e => {
      if (!path) return;
      if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'Escape') back();
      else if (e.key === '+' || e.key === '=') zoomTo(view.scale * ZOOM_STEP);
      else if (e.key === '-') zoomTo(view.scale / ZOOM_STEP);
      else if (e.key === '0') { resetView(); apply(); }
      else if (e.key === 'r' || e.key === 'R') { view.rot = (view.rot + 90) % 360; apply(); }
    });

    const offChange = ctx.ipc.on('sys/vfs-change', () => { if (!path) load(); });
    const offLayout = win.on('layout', () => apply());
    load();

    return { destroy() { offChange(); offLayout(); } };
  },
};
