/* AI 系统操作：窗口 / 应用清单 / 虚拟桌面。纯函数接收 wm，便于 Node 单测。 */
function clampN(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function numOr(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }
function short(s, n = 80) { return String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n); }

export function windowTitle(win) {
  if (!win) return '';
  try {
    const t = win.el?.querySelector?.('.win-title')?.textContent;
    if (t) return short(t, 100);
  } catch { /* DOM 桩 */ }
  return short(win.title || win.appId || '窗口', 100);
}

export function windowRectText(win) {
  const r = win?._rect || {};
  return `${Math.round(numOr(r.x, 0))},${Math.round(numOr(r.y, 0))} ${Math.round(numOr(r.w, 0))}×${Math.round(numOr(r.h, 0))}`;
}

/** 接受 active（默认）/ 真实窗口 id（w3）/ appId（取该应用最上面的窗口）。 */
export function resolveWindow(wm, spec) {
  if (!wm) return null;
  const s = String(spec ?? '').trim();
  if (!s || s === 'active' || s === '当前' || s === 'current') return wm.active?.() || null;
  if (wm.windows?.has?.(s)) return wm.windows.get(s);
  if (/^w\d+$/i.test(s) && wm.windows?.has?.(s.toLowerCase())) return wm.windows.get(s.toLowerCase());
  const byApp = wm.windowsOf?.(s);
  if (byApp?.length) return byApp[byApp.length - 1];
  return null;
}

export function listWindowsText(wm) {
  const all = wm?.allWindows?.() || [...(wm?.windows?.values?.() || [])];
  const active = wm?.active?.() || null;
  if (!all.length) return '当前没有打开的窗口。';
  const lines = all.map(w => {
    const state = w.state || 'normal';
    const activeMark = w === active ? ' | 活动' : '';
    return `${w.id} | ${w.appId} | "${windowTitle(w)}" | ${state}${activeMark} | 工作区 ${numOr(w.workspace, 0) + 1} | ${windowRectText(w)}`;
  });
  return `工作区 ${numOr(wm?.current, 0) + 1}/${wm?.wsCount || 1}，活动窗口 ${active ? active.id : '无'}。窗口共 ${all.length} 个：\n${lines.join('\n')}`;
}

export function listAppsText(registry, wm) {
  const list = registry?.list?.() || [];
  if (!list.length) return '没有可用的应用。';
  const open = new Map();
  for (const w of wm?.allWindows?.() || []) open.set(w.appId, (open.get(w.appId) || 0) + 1);
  const rows = list.slice().sort((a, b) => String(a.id).localeCompare(String(b.id))).map(a => {
    const count = open.get(a.id) || 0;
    return `${a.id} — ${a.title || a.id}${count ? `（已打开 ${count} 个窗口）` : ''}${a._user ? '（用户应用）' : ''}`;
  });
  return `可用应用 ${list.length} 个（open_app 的 app 字段填 id）：\n${rows.join('\n')}`;
}

function focusInWorkspace(wm, w) {
  if (Number.isInteger(w.workspace) && wm.current !== w.workspace && typeof wm.setWorkspace === 'function') wm.setWorkspace(w.workspace);
  wm.focus(w);
}

function applyRect(wm, w, next) {
  if (w.state === 'minimized') wm.restore(w);
  if (w.state === 'maximized') wm.toggleMax(w);
  const area = wm.workArea || { w: 1280, h: 700 };
  const width = clampN(Math.round(numOr(next.w, w._rect?.w || 600)), 240, Math.max(240, Math.floor(area.w)));
  const height = clampN(Math.round(numOr(next.h, w._rect?.h || 400)), 140, Math.max(140, Math.floor(area.h)));
  const x = clampN(Math.round(numOr(next.x, w._rect?.x || 0)), 0, Math.max(0, Math.floor(area.w) - width));
  const y = clampN(Math.round(numOr(next.y, w._rect?.y || 0)), 0, Math.max(0, Math.floor(area.h) - height));
  w._rect = { x, y, w: width, h: height };
  wm.interact?.applyRect?.(w);
  w.emit?.('layout');
  wm._emit?.('state', w);
  return { x, y, w: width, h: height };
}

/** 窗口操作。op: focus|minimize|restore|maximize|unmaximize|close|move|resize|set_rect|snap|to_workspace */
export function runWindowTool(wm, args = {}) {
  const op = String(args.op || args.operation || 'focus').toLowerCase().replace(/-/g, '_');
  if (op === 'list') return { ok: true, summary: listWindowsText(wm) };
  const w = resolveWindow(wm, args.window ?? args.windowId ?? args.target ?? args.id);
  if (!w) {
    return { ok: false, summary: `未找到窗口“${short(args.window ?? args.target ?? 'active', 40)}”。请先用 list_windows 查看真实窗口 id。` };
  }
  const label = `${w.id} · ${w.appId} · “${windowTitle(w)}”`;
  try {
    if (op === 'focus') { focusInWorkspace(wm, w); return { ok: true, summary: `已聚焦窗口 ${label}。` }; }
    if (op === 'minimize') { wm.minimize(w); return { ok: true, summary: `已最小化窗口 ${label}。` }; }
    if (op === 'restore') { if (w.state === 'minimized') focusInWorkspace(wm, w); else wm.focus(w); return { ok: true, summary: `已恢复/聚焦窗口 ${label}。` }; }
    if (op === 'maximize') {
      if (w.state === 'minimized') focusInWorkspace(wm, w);
      if (w.state !== 'maximized') wm.toggleMax(w);
      return { ok: true, summary: `已最大化窗口 ${label}。` };
    }
    if (op === 'unmaximize' || op === 'restore_size') {
      if (w.state === 'maximized') wm.toggleMax(w);
      return { ok: true, summary: `已还原窗口大小 ${label}。` };
    }
    if (op === 'close') {
      wm.requestClose(w);
      return { ok: true, summary: `已请求关闭窗口 ${label}。若应用弹出未保存确认，请用户在界面处理。` };
    }
    if (op === 'move' || op === 'resize' || op === 'set_rect') {
      const r = w._rect || {};
      const next = { x: r.x, y: r.y, w: r.w, h: r.h };
      if (op === 'move' || op === 'set_rect') { next.x = numOr(args.x, next.x); next.y = numOr(args.y, next.y); }
      if (op === 'resize' || op === 'set_rect') {
        next.w = numOr(args.w ?? args.width, next.w);
        next.h = numOr(args.h ?? args.height, next.h);
      }
      const rr = applyRect(wm, w, next);
      return { ok: true, summary: `窗口 ${label} 已设为 ${rr.x},${rr.y} ${rr.w}×${rr.h}。` };
    }
    if (op === 'snap') {
      const zone = String(args.zone || args.pos || '').toLowerCase();
      if (!['left', 'right', 'max', 'nw', 'ne', 'sw', 'se'].includes(zone)) {
        return { ok: false, summary: 'snap 需要 zone=left|right|max|nw|ne|sw|se。' };
      }
      if (w.state === 'minimized') focusInWorkspace(wm, w);
      if (Number.isInteger(w.workspace) && wm.current !== w.workspace) wm.setWorkspace?.(w.workspace);
      wm.snapTo(w, zone);
      return { ok: true, summary: `已把窗口 ${label} 吸附到 ${zone}。` };
    }
    if (op === 'to_workspace' || op === 'move_to_workspace') {
      const n = Math.round(numOr(args.workspace ?? args.index, NaN));
      const count = wm.wsCount || 4;
      if (!Number.isFinite(n) || n < 1 || n > count) return { ok: false, summary: `工作区序号应为 1–${count}。` };
      wm.moveToWorkspace(w, n - 1);
      return { ok: true, summary: `已把窗口 ${label} 移到工作区 ${n}。` };
    }
    return { ok: false, summary: `未知窗口操作“${op}”。支持：focus minimize restore maximize unmaximize close move resize set_rect snap to_workspace。` };
  } catch (e) {
    return { ok: false, summary: `窗口操作失败：${String(e?.message || e)}` };
  }
}

function workspaceText(wm) {
  const n = wm?.wsCount || 1;
  const rows = [];
  for (let i = 0; i < n; i++) {
    const wins = wm.windowsOn ? wm.windowsOn(i) : [...(wm.windows?.values?.() || [])].filter(w => w.workspace === i);
    rows.push(`${i + 1}${i === wm.current ? '（当前）' : ''} — ${wins.length} 个窗口${wins.length ? '：' + wins.map(w => `${w.id} ${w.appId}`).join(', ') : ''}`);
  }
  return `虚拟桌面 ${n} 个，当前位置 ${numOr(wm?.current, 0) + 1}：\n${rows.join('\n')}`;
}

/** 虚拟桌面。op: list|switch（index=1 起）|next|prev|show_desktop */
export function runWorkspaceTool(wm, args = {}) {
  const op = String(args.op || args.operation || 'list').toLowerCase().replace(/-/g, '_');
  try {
    if (op === 'list') return { ok: true, summary: workspaceText(wm) };
    if (op === 'switch' || op === 'goto') {
      const n = Math.round(numOr(args.index ?? args.workspace, NaN));
      const count = wm.wsCount || 1;
      if (!Number.isFinite(n) || n < 1 || n > count) return { ok: false, summary: `工作区序号应为 1–${count}。` };
      wm.setWorkspace(n - 1);
      return { ok: true, summary: `已切换到工作区 ${n}。\n${workspaceText(wm)}` };
    }
    if (op === 'next' || op === 'prev') {
      wm.switchWorkspace(op === 'next' ? 1 : -1);
      return { ok: true, summary: `已切换到${op === 'next' ? '下一' : '上一'}个工作区（${numOr(wm.current, 0) + 1}）。` };
    }
    if (op === 'show_desktop') {
      const shown = wm.showDesktop();
      return { ok: true, summary: shown ? '已最小化当前桌面所有窗口（显示桌面）。' : '已恢复显示桌面时最小化的窗口。' };
    }
    return { ok: false, summary: `未知桌面操作“${op}”。支持：list switch next prev show_desktop。` };
  } catch (e) {
    return { ok: false, summary: `桌面操作失败：${String(e?.message || e)}` };
  }
}

/** 每次 AI 请求附带的轻量桌面状态：让模型知道当前工作区、活动窗口与窗口 id。 */
export function desktopContextLine(wm) {
  if (!wm || typeof wm.active !== 'function') return '';
  const active = wm.active?.() || null;
  const all = wm.allWindows?.() || [];
  const brief = all.slice(0, 12).map(w => `${w.id}:${w.appId}${w.state === 'minimized' ? '(最小化)' : ''}${w === active ? '(活动)' : ''}`).join(', ');
  return `[当前桌面] 工作区 ${numOr(wm.current, 0) + 1}/${wm.wsCount || 1}；活动窗口：${active ? `${active.id} ${active.appId} “${windowTitle(active)}”` : '无'}；打开窗口 ${all.length} 个${brief ? `（${brief}${all.length > 12 ? '…' : ''}）` : ''}。`;
}
