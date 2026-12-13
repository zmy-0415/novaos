/* 统一 DOM 桩 —— 新套件共用（旧套件各自复制了一份，逐步收敛到这里）
 *
 * 只实现 NovaOS 用到的子集：节点树、classList、style、事件、querySelector 的有限匹配。
 * 目的不是模拟浏览器，而是让"构建 DOM 不报错"这件事有统一保证。
 */

export function fakeEl(tag = 'div') {
  const el = {
    tagName: String(tag).toUpperCase(),
    nodeType: 1,
    children: [],
    parentNode: null,
    className: '',
    innerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    disabled: false,
    dataset: {},
    style: new Proxy({ setProperty() { }, removeProperty() { }, getPropertyValue() { return ''; } }, {
      get(t, k) { return k in t ? t[k] : ''; },
      set(t, k, v) { t[k] = v; return true; },
    }),
    _listeners: {},
    classList: {
      add(...c) { el.className = [...new Set([...el.className.split(/\s+/).filter(Boolean), ...c])].join(' '); },
      remove(...c) { el.className = el.className.split(/\s+/).filter(x => !c.includes(x)).join(' '); },
      toggle(c, f) {
        const has = el.className.split(/\s+/).includes(c);
        const on = f === undefined ? !has : f;
        if (on && !has) el.className += (el.className ? ' ' : '') + c;
        if (!on) el.classList.remove(c);
      },
      contains(c) { return el.className.split(/\s+/).includes(c); },
    },
    addEventListener(type, fn) {
      if (!el._listeners[type]) el._listeners[type] = new Set();   // Node 14 兼容：不用 ||=
      el._listeners[type].add(fn);
    },
    removeEventListener(type, fn) { el._listeners[type]?.delete(fn); },
    dispatch(type, ev = {}) {
      for (const fn of el._listeners[type] || []) {
        fn({ target: el, currentTarget: el, preventDefault() { }, stopPropagation() { }, ...ev });
      }
    },
    append(...cs) { for (const c of cs.flat(Infinity)) if (c) { c.parentNode = el; el.children.push(c); } },
    appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
    prepend(...cs) { el.children.unshift(...cs.filter(Boolean)); },
    removeChild(c) { el.children = el.children.filter(x => x !== c); },
    remove() { el.parentNode?.removeChild(el); },
    insertBefore(n) { el.children.unshift(n); return n; },
    setAttribute() { }, getAttribute() { return null; }, removeAttribute() { },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    contains() { return false; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }; },
    focus() { }, blur() { }, click() { el.dispatch('click'); },
    animate() { return { finished: Promise.resolve(), cancel() { } }; },
    getContext() { return new Proxy({}, { get: () => () => { } }); },
  };
  return el;
}

/**
 * 安装一个最小浏览器环境。
 * @param {string[]} ids 页面上"真实存在"的元素 id（模拟 index.html）
 */
export function installDom(ids = []) {
  const byId = new Map();
  const make = (id) => { const e = fakeEl('div'); e.id = id; return e; };
  globalThis.document = {
    getElementById(id) {
      if (!ids.includes(id)) return null;
      if (!byId.has(id)) byId.set(id, make(id));
      return byId.get(id);
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement: (t) => fakeEl(t),
    createElementNS: (ns, t) => { const e = fakeEl(t); e.namespaceURI = ns; return e; },
    createTextNode: (t) => ({ nodeType: 3, textContent: t }),
    addEventListener() { }, removeEventListener() { },
    documentElement: fakeEl('html'), body: fakeEl('body'), head: fakeEl('head'),
    title: '', activeElement: null, visibilityState: 'visible',
  };
  globalThis.window = globalThis;
  globalThis.matchMedia = () => ({ matches: false, addEventListener() { }, removeEventListener() { } });
  globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 16);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  return byId;
}
