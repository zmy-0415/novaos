/* AI 应用界面操作：只作用于 NovaOS 窗口内部 DOM；snapshot 生成 ref，click/set_value/key 操作。 */
import { resolveWindow, windowTitle } from './window-tools.js';

const REFS = new Map();                   // windowId → Map<ref, Element>
const MAX_REFS = 100;
const MAX_OUT = 5800;
const INTERACTIVE_SELECTOR = [
  'button', 'input', 'textarea', 'select', 'a[href]', 'summary',
  '[role="button"]', '[role="tab"]', '[role="checkbox"]', '[role="menuitem"]', '[role="option"]',
  '[contenteditable="true"]', '[tabindex]:not([tabindex="-1"])',
].join(',');
const SENSITIVE_RE = /password|passwd|secret|api.?key|access.?token|密码|密钥/i;

function clean(s, n = 120) { return String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n); }
function attr(el, name) { try { return el.getAttribute?.(name) || ''; } catch { return ''; } }
function tagOf(el) { return String(el?.tagName || 'el').toLowerCase(); }

function isSensitive(el) {
  if (String(attr(el, 'type')).toLowerCase() === 'password') return true;
  const hint = [attr(el, 'name'), attr(el, 'id'), attr(el, 'placeholder'), attr(el, 'aria-label'), attr(el, 'autocomplete'), el.id || ''].join(' ');
  return SENSITIVE_RE.test(hint);
}

function visible(el) {
  if (!el || el.hidden || el.isConnected === false) return false;
  try {
    const r = el.getBoundingClientRect?.();
    if (r && r.width <= 0 && r.height <= 0) return false;
    const view = el.ownerDocument?.defaultView;
    const cs = view?.getComputedStyle?.(el);
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')) return false;
  } catch { /* 某些 SVG / 桩环境 */ }
  return true;
}

function labelOf(el) {
  const tag = tagOf(el);
  const aria = clean(attr(el, 'aria-label'), 90);
  const ph = clean(attr(el, 'placeholder'), 90);
  const title = clean(el.title || attr(el, 'title'), 90);
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    return aria || ph || title || clean(attr(el, 'name') || attr(el, 'id'), 90) || tag;
  }
  return clean(el.innerText ?? el.textContent ?? '', 90) || aria || title || clean(attr(el, 'name') || attr(el, 'id'), 60) || '(无文字)';
}

function describeElement(el) {
  const tag = tagOf(el);
  const type = tag === 'input' ? (attr(el, 'type') || 'text').toLowerCase() : '';
  const role = attr(el, 'role');
  let out = `<${tag}${type ? `[${type}]` : ''}${role ? ` role=${role}` : ''}>`;
  const label = labelOf(el);
  if (tag === 'input' || tag === 'textarea') {
    const secret = isSensitive(el);
    out += ` ${JSON.stringify(label)}`;
    if (secret || String(el.value ?? '')) out += ` value=${JSON.stringify(secret ? '[hidden]' : clean(el.value, 120))}`;
  } else if (tag === 'select') {
    const opts = [...(el.options || [])].slice(0, 10).map(o => `${o.value}${o.selected ? '*' : ''}:${clean(o.textContent, 26)}`).join(' | ');
    out += ` ${JSON.stringify(label)} value=${JSON.stringify(clean(el.value, 60))} options=[${opts}]`;
  } else {
    out += ` ${JSON.stringify(label)}`;
  }
  const state = [];
  if (el.disabled) state.push('disabled');
  if (el.checked) state.push('checked');
  if (el.readOnly) state.push('readonly');
  if (attr(el, 'aria-expanded') === 'true') state.push('expanded');
  if (state.length) out += ` [${state.join(',')}]`;
  return out;
}

function collectCandidates(win) {
  const root = win.body;
  if (!root?.querySelectorAll) return [];
  const set = new Set();
  try {
    for (const el of root.querySelectorAll(INTERACTIVE_SELECTOR)) if (visible(el)) set.add(el);
  } catch { /* 桩 DOM */ }
  /* 很多应用的标签/卡片是带 click 监听的 div（class 不一定带 role），用 cursor:pointer 兜底 */
  let all = [];
  try { all = root.querySelectorAll('*'); } catch { /* ignore */ }
  const view = root.ownerDocument?.defaultView;
  const limit = Math.min(all.length, 2500);
  const skipTags = new Set(['svg', 'path', 'use', 'g', 'polyline', 'circle', 'rect', 'line', 'defs']);
  for (let i = 0; i < limit && set.size < MAX_REFS; i++) {
    const el = all[i];
    if (set.has(el) || !visible(el)) continue;
    if (skipTags.has(tagOf(el))) continue;
    let nested = false;
    for (let p = el.parentElement; p && p !== root; p = p.parentElement) if (set.has(p)) { nested = true; break; }
    if (nested) continue;
    if (el.children && el.children.length > 6) continue;
    let cs = null;
    try { cs = view?.getComputedStyle?.(el); } catch { /* ignore */ }
    if (cs?.cursor === 'pointer') set.add(el);
  }
  const arr = [...set];
  try { arr.sort((a, b) => (a === b ? 0 : (a.compareDocumentPosition?.(b) & 4 ? -1 : 1))); } catch { /* ignore */ }
  return arr.slice(0, MAX_REFS);
}

function snapshotWindow(wm, w) {
  if (w.workspace !== undefined && wm.current !== undefined && w.workspace !== wm.current) {
    return { ok: false, summary: `窗口 ${w.id} 不在当前工作区（它在工作区 ${Number(w.workspace) + 1}）。先用 window focus 或 workspace switch 切过去。` };
  }
  if (!w.body?.querySelectorAll) return { ok: false, summary: `窗口 ${w.id} 没有可读取的界面。` };
  const candidates = collectCandidates(w);
  const map = new Map();
  const lines = candidates.map((el, i) => { const ref = 'e' + (i + 1); map.set(ref, el); return `${ref} ${describeElement(el)}`; });
  REFS.set(w.id, map);
  const text = clean(w.body.innerText ?? '', 420);
  let out = `窗口 ${w.id} · ${w.appId} · “${windowTitle(w)}” · ${w.state || 'normal'}${wm.active?.() === w ? ' · 当前焦点' : ''}\n`;
  if (text) out += `界面文字：${text}\n`;
  out += `可交互元素 ${candidates.length} 个（ref 在下次 snapshot 前有效）：\n${lines.join('\n') || '（没有找到可见按钮、输入框或可点击元素）'}`;
  if (out.length > MAX_OUT) out = out.slice(0, MAX_OUT).replace(/\n?[^\n]*$/, '') + '\n…（快照已截断；可用更精确的 selector，或先操作缩小范围）';
  return { ok: true, summary: out };
}

function findTarget(win, args, allowActive = false) {
  const map = REFS.get(win.id) || new Map();
  if (args.ref) {
    const el = map.get(String(args.ref));
    if (!el || el.isConnected === false) return { error: `ref ${args.ref} 无效或已随界面重建失效，请重新 snapshot。` };
    return { el, ref: String(args.ref) };
  }
  if (args.selector) {
    let el;
    try { el = win.body.querySelector(String(args.selector)); } catch (e) { return { error: `selector 无效：${String(e?.message || e)}` }; }
    if (!el) return { error: `窗口内找不到 selector：${String(args.selector).slice(0, 80)}` };
    return { el };
  }
  if (args.text) {
    const q = clean(args.text, 90).toLowerCase();
    if (q) {
      const el = collectCandidates(win).find(x => (labelOf(x) + ' ' + clean(x.textContent, 120)).toLowerCase().includes(q));
      if (el) return { el, ref: [...(REFS.get(win.id) || new Map()).entries()].find(([, x]) => x === el)?.[0] };
      return { error: `找不到文字包含“${q}”的可点击元素；请先 snapshot 用 ref。` };
    }
  }
  if (allowActive && typeof document !== 'undefined') {
    const a = document.activeElement;
    if (a && win.el?.contains?.(a)) return { el: a };
  }
  return { error: '缺少目标：请传 snapshot 返回的 ref（或 selector/text）。' };
}

function fire(el, type) {
  const view = el.ownerDocument?.defaultView || (typeof window !== 'undefined' ? window : null);
  const Ev = view?.Event || globalThis.Event;
  if (Ev) el.dispatchEvent(new Ev(type, { bubbles: true }));
}

function markChanged(el) {
  fire(el, 'input');
  fire(el, 'change');
}

function targetLabel(t, el) { return `${t.ref ? t.ref + ' ' : ''}<${tagOf(el)}> ${JSON.stringify(labelOf(el))}`; }

export function resetUiRefs() { REFS.clear(); }

/** 运行界面操作。op: snapshot|click|set_value|key|focus|scroll */
export function runUiTool(wm, args = {}) {
  const op = String(args.op || args.operation || 'snapshot').toLowerCase().replace(/-/g, '_');
  const w = resolveWindow(wm, args.window ?? args.windowId ?? args.target);
  if (!w) return { ok: false, summary: '未找到目标窗口。先 list_windows 查看窗口 id，或省略 window 使用当前活动窗口。' };
  if (w.workspace !== undefined && wm.current !== undefined && w.workspace !== wm.current) {
    return { ok: false, summary: `窗口 ${w.id} 不在当前工作区（${Number(w.workspace) + 1}），先 window focus 或 workspace switch。` };
  }
  if (op === 'snapshot' || op === 'inspect' || op === 'read' || op === 'state') return snapshotWindow(wm, w);
  try {
    if (op === 'click') {
      const t = findTarget(w, args);
      if (t.error) return { ok: false, summary: t.error };
      if (t.el.disabled) return { ok: false, summary: `目标 ${targetLabel(t, t.el)} 已禁用。` };
      t.el.click?.();
      return { ok: true, summary: `已点击 ${targetLabel(t, t.el)}。界面可能已变化；如需继续操作请重新 snapshot。` };
    }
    if (op === 'set_value' || op === 'fill' || op === 'type' || op === 'set') {
      const t = findTarget(w, args);
      if (t.error) return { ok: false, summary: t.error };
      const el = t.el, tag = tagOf(el), value = String(args.value ?? '');
      if (el.isContentEditable) {
        el.textContent = value; markChanged(el);
      } else if (tag === 'select') {
        const opts = [...(el.options || [])].map(o => o.value);
        if (opts.length && !opts.includes(value)) return { ok: false, summary: `select 的 options 不含该值。可选：${opts.slice(0, 20).join(', ')}` };
        el.value = value; fire(el, 'change');
      } else if (tag === 'input' || tag === 'textarea') {
        const type = tag === 'input' ? (attr(el, 'type') || 'text').toLowerCase() : '';
        if (type === 'file') return { ok: false, summary: '不能通过 set_value 设置文件选择器。' };
        if (type === 'checkbox' || type === 'radio') { el.checked = ['true', '1', 'checked', 'on', 'yes'].includes(value.toLowerCase()); fire(el, 'change'); }
        else { el.value = value; markChanged(el); }
      } else return { ok: false, summary: `目标 ${targetLabel(t, el)} 不是输入框/文本域/下拉框。` };
      const shown = isSensitive(el) ? '[hidden]' : clean(value, 120);
      return { ok: true, summary: `已设置 ${targetLabel(t, el)} 为 ${JSON.stringify(shown)}。` };
    }
    if (op === 'key' || op === 'press') {
      const key = String(args.key || args.name || '').trim();
      if (!key) return { ok: false, summary: 'key 操作缺少 key（例如 Enter、Escape、Tab、ArrowDown）。' };
      const t = (args.ref || args.selector || args.text) ? findTarget(w, args) : findTarget(w, args, true);
      if (t.error) return { ok: false, summary: t.error };
      const el = t.el;
      let mods = args.modifiers ?? args.mods ?? [];
      if (typeof mods === 'string') mods = mods.split(/[+,\s]+/);
      const view = el.ownerDocument?.defaultView || window;
      const KE = view?.KeyboardEvent || globalThis.KeyboardEvent;
      if (!KE) return { ok: false, summary: '当前环境不支持 KeyboardEvent。' };
      const init = { key, code: args.code || key, bubbles: true, cancelable: true,
        ctrlKey: mods.includes('ctrl') || mods.includes('control'), shiftKey: mods.includes('shift'),
        altKey: mods.includes('alt'), metaKey: mods.includes('meta') || mods.includes('cmd') };
      const down = new KE('keydown', init);
      el.dispatchEvent(down);
      el.dispatchEvent(new KE('keyup', init));
      return { ok: true, summary: `已向 ${targetLabel(t, el)} 发送按键 ${mods.length ? mods.join('+') + '+' : ''}${key}${down.defaultPrevented ? '（已被应用处理）' : ''}。` };
    }
    if (op === 'focus') {
      const t = findTarget(w, args);
      if (t.error) return { ok: false, summary: t.error };
      t.el.focus?.();
      return { ok: true, summary: `已聚焦 ${targetLabel(t, t.el)}。` };
    }
    if (op === 'scroll') {
      let el = null, t = null;
      if (args.ref || args.selector) { t = findTarget(w, args); if (t.error) return { ok: false, summary: t.error }; el = t.el; }
      if (!el) {
        const all = w.body.querySelectorAll ? w.body.querySelectorAll('*') : [];
        for (let i = 0; i < Math.min(all.length, 1500); i++) {
          const x = all[i];
          if (x.clientHeight > 0 && x.scrollHeight > x.clientHeight + 4) { el = x; break; }
        }
        el = el || w.body;
      }
      const dy = Number(args.dy ?? args.deltaY ?? args.y ?? 400) || 0;
      const dx = Number(args.dx ?? args.deltaX ?? args.x ?? 0) || 0;
      el.scrollTop = (el.scrollTop || 0) + dy; el.scrollLeft = (el.scrollLeft || 0) + dx;
      return { ok: true, summary: `已滚动 ${t ? targetLabel(t, el) : '窗口内滚动容器'}（dy ${dy}, dx ${dx}）。` };
    }
    return { ok: false, summary: `未知界面操作“${op}”。支持：snapshot click set_value key focus scroll。` };
  } catch (e) {
    return { ok: false, summary: `界面操作失败：${String(e?.message || e)}` };
  }
}
