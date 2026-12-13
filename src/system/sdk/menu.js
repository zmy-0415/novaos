/* NovaOS UI：右键菜单服务 —— 桌面/文件/任务栏/应用统一复用
   能力：子菜单 / 分组标题 / 勾选(radio) / 危险色 / 禁用 / 快捷键 / hint /
         外点自动关闭 / Esc 关闭（仅最上层）/ ↑↓ Enter 键盘导航 */
import { el } from './dom.js';
import { icon } from './icons.js';

let root = null;
let sub = null;
let docDown = null;      // 外点关闭监听
let navIdx = -1;         // 当前键盘高亮行
let leaveTimer = null;   // 延迟关闭计时器

function clearSub() {
  clearTimeout(leaveTimer);
  leaveTimer = null;
  sub?.remove();
  sub = null;
}

/** 子菜单：挂到 ctx-layer 顶层（fixed 定位），避免被根菜单 overflow 裁剪 */
function openSub(row, items) {
  clearSub();
  const layer = document.getElementById('ctx-layer');
  const m = buildMenu(items);
  m.classList.add('submenu');
  layer.append(m);
  sub = m;
  const r = row.getBoundingClientRect();
  const sr = m.getBoundingClientRect();
  let px = r.right - 4, py = r.top - 6;
  if (px + sr.width > innerWidth - 6) px = Math.max(4, r.left - sr.width + 4);
  if (py + sr.height > innerHeight - 6) py = Math.max(4, innerHeight - sr.height - 6);
  m.style.left = px + 'px';
  m.style.top = py + 'px';
  /* 移出子菜单时延迟关闭，给鼠标回到根菜单或移入子菜单留时间 */
  m.addEventListener('pointerleave', () => {
    leaveTimer = setTimeout(clearSub, 300);
  });
  m.addEventListener('pointerenter', () => {
    clearTimeout(leaveTimer);
    leaveTimer = null;
  });
}

export function closeMenu() {
  if (docDown) { window.removeEventListener('pointerdown', docDown, true); docDown = null; }
  window.removeEventListener('keydown', onKey, true);
  clearSub();
  root?.remove(); root = null;
  navIdx = -1;
}

function buildMenu(items) {
  const menu = el('div', { class: 'ctx-menu' });
  const rows = [];
  for (const it of items) {
    if (!it) continue;
    if (it.sep) { menu.append(el('div', { class: 'ctx-sep' })); continue; }
    if (it.section) { menu.append(el('div', { class: 'ctx-section', text: it.section })); continue; }
    const lead = it.radio
      ? el('span', { class: 'ctx-ic', html: it.checked ? icon('check', 14) : '' })
      : el('span', { class: 'ctx-ic', html: it.icon ? icon(it.icon, 15) : '' });
    const row = el('div', {
      class: 'ctx-item'
        + (it.danger ? ' danger' : '')
        + (it.disabled ? ' disabled' : '')
        + (it.checked ? ' checked' : '')
        + (it.submenu ? ' has-sub' : ''),
    },
      lead,
      el('span', { class: 'ctx-label', text: it.label }),
      it.hint && !it.shortcut ? el('span', { class: 'ctx-key', text: it.hint }) : null,
      it.shortcut ? el('span', { class: 'ctx-key', text: it.shortcut }) : null,
      it.submenu ? el('span', { class: 'ctx-key ctx-arrow', html: icon('chev-r', 11) }) : null,
    );
    if (it.disabled) { menu.append(row); continue; }
    if (it.submenu) {
      row.addEventListener('pointerenter', () => openSub(row, it.submenu));
    } else {
      /* 只关闭"别的菜单"的子菜单：子菜单内部行悬停时，sub === 本菜单，
         不能把自己所在的菜单关掉（这正是此前二级菜单悬停即消失的根因） */
      row.addEventListener('pointerenter', () => { if (sub && sub !== menu) clearSub(); });
      row.addEventListener('click', e => {
        e.stopPropagation();
        closeMenu();
        try { it.action?.(); } catch (err) { console.error('[ctx]', err); }
      });
    }
    rows.push(row);
    menu.append(row);
  }
  menu._rows = rows;
  return menu;
}

/** 键盘导航目标：子菜单优先，否则根菜单 */
function navRows() { return (sub || root)?._rows || []; }

function onKey(e) {
  if (!root) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); return; }
  const rows = (sub || root)?._rows || [];
  if (!rows.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    navIdx = e.key === 'ArrowDown'
      ? (navIdx + 1) % rows.length
      : (navIdx <= 0 ? rows.length - 1 : navIdx - 1);
    rows.forEach((r, i) => r.classList.toggle('kbd', i === navIdx));
    rows[navIdx]?.scrollIntoView?.({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    if (navIdx < 0 || !rows[navIdx]) return;
    e.preventDefault();
    rows[navIdx].dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }
}

export function showMenu(x, y, items) {
  closeMenu();
  const layer = document.getElementById('ctx-layer');
  root = buildMenu(items);
  layer.append(root);
  const r = root.getBoundingClientRect();
  let px = x, py = y;
  if (px + r.width > innerWidth - 6) px = Math.max(4, innerWidth - r.width - 6);
  if (py + r.height > innerHeight - 6) py = Math.max(4, innerHeight - r.height - 6);
  root.style.left = px + 'px'; root.style.top = py + 'px';

  /* 点击菜单外任意位置关闭（捕获 + 延迟一拍，避免触发本次菜单的按下事件误关） */
  docDown = (e) => { if (root && !root.contains(e.target) && !sub?.contains(e.target)) closeMenu(); };
  window.addEventListener('pointerdown', docDown, true);
  window.addEventListener('keydown', onKey, true);
  return root;
}
