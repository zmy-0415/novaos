/* AI 应用函数：发现每个应用声明的 ai.methods，并通过 app_call 调用。
 * 内置应用的 handler 在宿主 realm 执行（接收 DOM 辅助函数）；
 * 沙箱用户应用的 handler 在 iframe 内执行（由 SandboxHost.callAiMethod 转交）。
 */
import { registry } from '../../services/apps.js';
import { wm } from '../../services/wm.js';
import { processMgr } from '../../../kernel/process.js';
import { resolveWindow } from './window-tools.js';

function signature(name, def) {
  const p = def?.params;
  const names = Array.isArray(p) ? p.map(x => typeof x === 'string' ? x : x?.name).filter(Boolean) : Object.keys(p || {});
  return `${name}(${names.join(', ')})`;
}

async function resolveApp(appId) {
  const id = String(appId || '').trim();
  if (!id) return null;
  try { return await registry.resolve(id) || registry.get(id) || null; }
  catch { return registry.get(id) || null; }
}

function detailText(app, ai) {
  const lines = [`${app.id} — ${app.title || app.id}${ai.summary ? `：${ai.summary}` : ''}`];
  const methods = ai.methods || {};
  for (const [name, def] of Object.entries(methods)) {
    lines.push(`- ${signature(name, def)} — ${def.description || ''}`);
    if (def.params && typeof def.params === 'object' && !Array.isArray(def.params)) {
      for (const [k, v] of Object.entries(def.params)) lines.push(`  参数 ${k}：${v}`);
    }
    if (def.returns) lines.push(`  返回：${def.returns}`);
  }
  const first = Object.keys(methods)[0];
  if (first) lines.push(`调用：app_call {"app":"${app.id}","method":"${first}","args":{...}}`);
  return lines.join('\n');
}

/** 列出所有应用的 AI 方法（不传 app）或某个应用的完整用法（app 传字符串）。 */
export async function listAppFunctions(appId = '') {
  const id = String(appId || '').trim();
  if (id) {
    const app = await resolveApp(id);
    if (!app) return { ok: false, summary: `未知应用：${id}。先 list_apps 查看应用 id。` };
    const ai = app.ai;
    if (!ai?.methods || !Object.keys(ai.methods).length) return { ok: false, summary: `应用 ${id} 尚未声明 AI 方法（应用入口没有 ai 字段）。可先用 ui snapshot 或 get_state。` };
    return { ok: true, summary: detailText(app, ai) };
  }
  const metas = registry.list();
  const defs = await Promise.all(metas.map(async m => { try { return await registry.resolve(m.id) || m; } catch { return m; } }));
  const seen = new Set();
  const lines = [];
  const skipped = [];
  let methodCount = 0, declared = 0;
  for (const app of defs) {
    if (!app || seen.has(app.id)) continue;
    seen.add(app.id);
    const ai = app.ai;
    const methods = ai?.methods ? Object.keys(ai.methods) : [];
    if (!methods.length) { skipped.push(app.id); continue; }
    declared++; methodCount += methods.length;
    lines.push(`${app.id} — ${app.title || app.id}：${methods.map(n => signature(n, ai.methods[n])).join(', ')}`);
  }
  const head = `应用 AI 方法目录（${declared} 个应用声明，共 ${methodCount} 个方法）。`;
  const help = '调用：app_call {"app":"应用id","method":"方法名","args":{...}}；查看参数：list_app_functions {"app":"应用id"}。';
  let out = `${head}\n${lines.join('\n')}\n${help}`;
  if (skipped.length) out += `\n另有 ${skipped.length} 个应用没有应用级 ai 方法（${skipped.join(', ')}）；仍可用 ui snapshot/click 操作。`;
  if (out.length > 5600) out = out.slice(0, 5520).replace(/\n?[^\n]*$/, '') + '\n…（目录已截断；用 app 参数查看指定应用的完整用法）\n' + help;
  return { ok: true, summary: out };
}

function createEnv(win, appId, proc, args) {
  const body = win.body;
  const $ = (s) => body?.querySelector?.(s) || null;
  const $$ = (s) => [...(body?.querySelectorAll?.(s) || [])];
  const textOf = (el) => String(el?.innerText ?? el?.textContent ?? '').trim();
  const text = (s) => textOf(typeof s === 'string' ? $(s) : s);
  const resolveEl = (target, label = '控件') => {
    const el = typeof target === 'string' ? $(target) : target;
    if (!el) throw new Error(`找不到${label}：${typeof target === 'string' ? target : '(element)'}`);
    return el;
  };
  const fire = (target, type, init = {}) => {
    const el = resolveEl(target); const view = el.ownerDocument?.defaultView || (typeof window !== 'undefined' ? window : null);
    const Ev = view?.Event || globalThis.Event; if (!Ev) return false;
    return el.dispatchEvent(new Ev(type, { bubbles: true, ...init }));
  };
  const click = (target) => { const el = resolveEl(target); el.click?.(); return true; };
  const clickText = (needle, selector = 'button') => {
    const q = String(needle ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!q) throw new Error('clickText 需要文字');
    const list = $$(selector);
    const label = el => (textOf(el) + ' ' + (el.title || '') + ' ' + (el.getAttribute?.('aria-label') || '')).replace(/\s+/g, ' ').trim().toLowerCase();
    const el = list.find(x => textOf(x).replace(/\s+/g, ' ').trim().toLowerCase() === q) || list.find(x => label(x).includes(q));
    if (!el) throw new Error(`找不到文字含“${needle}”的 ${selector}`);
    el.click?.(); return true;
  };
  const setValue = (target, value) => {
    const el = resolveEl(target); const v = String(value ?? '');
    if (el.isContentEditable) el.textContent = v;
    else el.value = v;
    fire(el, 'input'); fire(el, 'change');
    return true;
  };
  const press = (key, targetOrMods = null, modsArg = undefined) => {
    let target = targetOrMods, modifiers = modsArg || [];
    if (Array.isArray(targetOrMods)) { modifiers = targetOrMods; target = null; }
    if (typeof modifiers === 'string') modifiers = modifiers.split(/[+,\s]+/);
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    const el = target ? resolveEl(target) : (active && body?.contains?.(active) ? active : win.el);
    el.focus?.();
    const view = el.ownerDocument?.defaultView || (typeof window !== 'undefined' ? window : null);
    const KE = view?.KeyboardEvent || globalThis.KeyboardEvent;
    if (!KE) throw new Error('当前环境不支持键盘事件');
    const init = { key, code: key, bubbles: true, cancelable: true,
      ctrlKey: modifiers.includes('ctrl') || modifiers.includes('control'), shiftKey: modifiers.includes('shift'),
      altKey: modifiers.includes('alt'), metaKey: modifiers.includes('meta') || modifiers.includes('cmd') };
    const down = new KE('keydown', init);
    el.dispatchEvent(down);
    el.dispatchEvent(new KE('keyup', init));
    return down.defaultPrevented;
  };
  const dblclick = (target) => {
    const el = resolveEl(target); const view = el.ownerDocument?.defaultView || window;
    const ME = view?.MouseEvent || globalThis.MouseEvent;
    if (!ME) throw new Error('当前环境不支持 MouseEvent');
    el.dispatchEvent(new ME('dblclick', { bubbles: true, cancelable: true, view }));
    return true;
  };
  const wait = (ms = 30) => new Promise(r => setTimeout(r, ms));
  return { win, body, appId, proc, api: proc?.ctx?.api || null, args, $, $$, text, click, clickText, setValue, press, fire, dblclick, wait };
}

function normalizeResult(appId, method, result) {
  if (result && typeof result === 'object' && typeof result.ok === 'boolean') {
    return { ok: result.ok, summary: String(result.summary || result.message || `${appId}.${method}`).slice(0, 5800) };
  }
  if (typeof result === 'string') return { ok: true, summary: `${appId}.${method}: ${result}`.slice(0, 5800) };
  if (result === undefined || result === null) return { ok: true, summary: `${appId}.${method}: 完成` };
  let text;
  try { text = JSON.stringify(result); } catch { text = String(result); }
  return { ok: true, summary: `${appId}.${method}: ${text}`.slice(0, 5800) };
}

/** 调用应用方法。app_call 参数：{ app, method, args?, window?, launchArgs? } */
export async function callAppFunction(callArgs = {}) {
  const appId = String(callArgs.app || callArgs.appId || '').trim();
  const method = String(callArgs.method || callArgs.fn || '').trim();
  if (!appId || !method) return { ok: false, summary: 'app_call 需要 app 和 method。先用 list_app_functions 查看应用与方法，并按其参数填 args。' };
  const app = await resolveApp(appId);
  if (!app) return { ok: false, summary: `未知应用：${appId}` };
  const methods = app.ai?.methods || {};
  const def = Object.prototype.hasOwnProperty.call(methods, method) ? methods[method] : null;
  const sandboxed = !!app._sandbox;
  if (!def || (!sandboxed && typeof def.handler !== 'function')) {
    const names = Object.keys(methods);
    return { ok: false, summary: `应用 ${appId} 没有方法 ${method}。可用：${names.join(', ') || '（该应用尚未声明 AI 方法）'}。先 list_app_functions 查看参数。` };
  }
  let win = null;
  if (callArgs.window) {
    win = resolveWindow(wm, callArgs.window);
    if (!win || win.appId !== appId) return { ok: false, summary: `指定窗口 ${callArgs.window} 不存在或不属于应用 ${appId}。` };
  } else {
    const active = wm.active?.();
    if (active?.appId === appId) win = active;
    else win = (wm.allWindows?.() || []).filter(w => w.appId === appId).pop() || null;
  }
  if (!win) {
    try { if (!(await registry.launch(appId, callArgs.launchArgs || {}))) return { ok: false, summary: `应用 ${appId} 启动失败。` }; } catch (e) { return { ok: false, summary: `启动 ${appId} 失败：${String(e?.message || e)}` }; }
    win = (wm.allWindows?.() || []).filter(w => w.appId === appId).pop() || null;
    if (!win) return { ok: false, summary: `应用 ${appId} 已启动但没有可用窗口。` };
  }
  let args = null;
  if (callArgs.args && typeof callArgs.args === 'object' && !Array.isArray(callArgs.args)) args = callArgs.args;
  else {
    args = {};
    for (const [k, v] of Object.entries(callArgs)) if (!['action', 'app', 'appId', 'method', 'fn', 'window', 'launchArgs', 'args'].includes(k)) args[k] = v;
  }
  const proc = processMgr.list?.().find(p => p.pid === win.pid) || null;
  if (sandboxed) {
    const box = proc?.sandbox;
    if (!box || typeof box.callAiMethod !== 'function') {
      return { ok: false, summary: `应用 ${appId} 的沙箱通道不可用，无法调用 ${method}。` };
    }
    try {
      return normalizeResult(appId, method, await box.callAiMethod(method, args));
    } catch (e) {
      return { ok: false, summary: `应用方法 ${appId}.${method} 失败：${String(e?.message || e)}` };
    }
  }
  const env = createEnv(win, appId, proc, args);
  try { return normalizeResult(appId, method, await def.handler(env)); }
  catch (e) { return { ok: false, summary: `应用方法 ${appId}.${method} 失败：${String(e?.message || e)}` }; }
}
