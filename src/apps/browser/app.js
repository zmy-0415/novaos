import ai from './ai.js';
/* NovaOS 应用：Nova 浏览器 —— 多标签页 / 历史 / 收藏 / 内部页(nova://) / 白名单 iframe */
import { ipc } from '../../system/sdk/bus.js';
import { el } from '../../system/sdk/dom.js';
import { vfs } from '../../system/sdk/fs.js';
import { icon } from '../../system/sdk/icons.js';
import { showMenu } from '../../system/sdk/menu.js';
import { notify } from '../../system/sdk/notify.js';
import { settings } from '../../system/sdk/settings.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';










useStyle(import.meta.url);

/* 推荐站点（起始页展示 + 默认白名单） */
const SITES = [
  { name: '维基百科', url: 'https://www.wikipedia.org', ic: 'globe' },
  { name: 'MDN Web Docs', url: 'https://developer.mozilla.org/zh-CN/', ic: 'file-text' },
  { name: 'GitHub', url: 'https://github.com', ic: 'monitor' },
  { name: 'Bing 搜索', url: 'https://www.bing.com', ic: 'search' },
  { name: '网易云音乐', url: 'https://music.163.com', ic: 'music' },
  { name: '中国天气网', url: 'https://www.weather.com.cn', ic: 'sun' },
  { name: '产品生命周期', url: 'https://pma-int2.sinolifeamc.com', ic: 'external' },
];

/* X-Frame-Options 拦截站：这些站点设置了同源嵌入限制，直连 iframe 会被 Chrome 拒显。
   走本机 start.ps1 的 /proxy 路由（代理剥掉限制头）后即可嵌入；
   白名单与服务端一致，见 start.ps1 的 $ProxyAllowedHosts（可用 NOVA_PROXY_HOSTS 扩展）。 */
const PROXY_HOSTS = ['pma-int2.sinolifeamc.com'];

/**
 * 代理页必须与系统**不同源**：iframe 带 allow-same-origin 时，同源意味着被代理的内网页面
 * 能直接读我们的 IndexedDB / localStorage / 父窗口 DOM（内网站点并不比第三方可信）。
 * 127.0.0.1 与 localhost 指向同一台本机服务却是两个 origin，所以代理地址一律换成兄弟 origin：
 * 被代理站点只拥有自己的 cookie 罐，跨源 fetch 也拿不到我们的 /host 桥。
 * 注意：切换后原有登录态（旧 origin 的 cookie）需要重新登录一次。
 */
const LOOPBACK_RE = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;
function proxyBase() {
  const origin = globalThis.location?.origin || '';
  const m = origin.match(LOOPBACK_RE);
  if (!m) {
    console.warn('[browser] 非回环部署无法拆分代理 origin，被框架页面将与系统同源');
    return '/proxy/';
  }
  const sibling = origin.includes('127.0.0.1') ? origin.replace('127.0.0.1', 'localhost') : origin.replace('localhost', '127.0.0.1');
  return `${sibling}/proxy/`;
}
const needsProxy = (url) => { try { return PROXY_HOSTS.includes(new URL(url).hostname); } catch { return false; } };
const toProxyUrl = (url) => (url && needsProxy(url) ? proxyBase() + url : url);

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return url; } };
const isInternal = (u) => /^nova:\/\//i.test(u || '');
const trustedHosts = () => {
  const list = settings.get('browserTrusted', []);
  return Array.isArray(list) ? list : [];
};
const isAllowed = (url) => {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    return SITES.some(s => { try { return new URL(s.url).hostname === u.hostname; } catch { return false; } })
      || trustedHosts().includes(u.hostname);
  } catch { return false; }
};
const normalize = (input) => {
  const s = (input || '').trim();
  if (!s) return null;
  if (/^nova:\/\//i.test(s)) return s.toLowerCase();
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[\w-]+(\.[\w-]+)+(\/.*)?$/.test(s)) return 'https://' + s;
  return 'https://www.bing.com/search?q=' + encodeURIComponent(s);
};

/* 数据存取（VFS：~/.nova/browser/） */
const dataDir = () => `${users.homeOf()}/.nova/browser`;
async function loadJson(name, fallback) {
  try { const raw = await vfs.read(`${dataDir()}/${name}.json`); const v = raw ? JSON.parse(raw) : null; return Array.isArray(v) ? v : fallback; }
  catch { return fallback; }
}
async function saveJson(name, data) {
  try {
    await vfs.ensureDir(dataDir());
    await vfs.write(`${dataDir()}/${name}.json`, JSON.stringify(data, null, 1), { mime: 'application/json' });
  } catch (e) { console.warn('[browser] 保存失败', e); }
}

export default {
  ai,
  id: 'browser',
  title: 'Nova 浏览器',
  width: 1000, height: 700,

  setup(ctx) {
    const { win } = ctx;

    /* ---------------- 状态 ---------------- */
    let tabs = [];          // { id, title, url, hist:[], hi }
    let activeId = null;
    let seq = 0;
    let bookmarks = [];
    let history = [];
    let histSaveTimer = null;

    const active = () => tabs.find(t => t.id === activeId) || null;
    const saveHistorySoon = () => {
      clearTimeout(histSaveTimer);
      histSaveTimer = setTimeout(() => saveJson('history', history.slice(0, 200)), 600);
    };
    const pushHistory = (url) => {
      history = history.filter(h => h.url !== url);
      history.unshift({ url, title: hostOf(url), time: Date.now() });
      history = history.slice(0, 200);
      saveHistorySoon();
    };

    /* ---------------- DOM ---------------- */
    const tabbarEl = el('div', { class: 'br-tabs' });
    const btnNewTab = el('button', { class: 'btn br-tab-new', title: '新建标签页 (Ctrl+T)', html: icon('plus', 13) });
    const btnBack = el('button', { class: 'btn', title: '后退 (Alt+←)', html: icon('chev-l', 14) });
    const btnFwd = el('button', { class: 'btn', title: '前进 (Alt+→)', html: icon('chev-r', 14) });
    const btnReload = el('button', { class: 'btn', title: '重新加载 (F5)', html: icon('refresh', 13) });
    const btnHome = el('button', { class: 'btn', title: '起始页', html: icon('home', 14) });
    const addr = el('input', { class: 'input br-addr', placeholder: '输入网址或搜索词；nova://home 返回起始页' });
    const btnStar = el('button', { class: 'btn', title: '收藏当前页面', html: icon('star', 14) });
    const btnExt = el('button', { class: 'btn', title: '在系统浏览器中打开', html: icon('external', 13) });
    const content = el('div', { class: 'br-content' });
    const statusMsg = el('span', { class: 'br-status-msg' });
    win.body.classList.add('app-browser');
    win.body.append(
      el('div', { class: 'br-tabbar' }, tabbarEl, btnNewTab),
      el('div', { class: 'br-bar row' }, btnBack, btnFwd, btnReload, btnHome, addr, btnStar, btnExt),
      content,
      el('div', { class: 'br-status' }, statusMsg),
    );

    /* ---------------- 起始页 ---------------- */
    const startEl = el('div', { class: 'br-start' });
    function renderStartPage() {
      startEl.innerHTML = '';
      const bmList = el('div', { class: 'br-grid' });
      for (const b of bookmarks.slice(0, 9)) {
        bmList.append(el('button', { class: 'br-site', title: b.url, onclick: () => navigate(b.url) },
          el('span', { class: 'br-site-ic', html: icon('star', 20) }),
          el('span', { class: 'br-site-name', text: b.title || hostOf(b.url) }),
          el('span', { class: 'hint br-site-url', text: hostOf(b.url) }),
        ));
      }
      startEl.append(
        el('div', { class: 'br-logo' }, el('span', { class: 'br-logo-nova' }, 'Nova'), ' 浏览器'),
        ...(bookmarks.length ? [el('div', { class: 'br-sec' }, '收藏'), bmList] : []),
        el('div', { class: 'br-sec' }, '快速访问'),
        el('div', { class: 'br-grid' },
          SITES.map(s => el('button', { class: 'br-site', onclick: () => navigate(s.url) },
            el('span', { class: 'br-site-ic', html: icon(s.ic, 22) }),
            el('span', { text: s.name }),
            el('span', { class: 'hint br-site-url', text: hostOf(s.url) }),
          ))),
        el('div', { class: 'br-quicklinks' },
          el('button', { class: 'btn', onclick: () => navigate('nova://history'), html: `${icon('clock', 13)} 历史` }),
          el('button', { class: 'btn', onclick: () => navigate('nova://bookmarks'), html: `${icon('star', 13)} 收藏夹` }),
          el('button', { class: 'btn', onclick: () => openExternal(), html: `${icon('external', 13)} 打开其它网站（新标签页）` }),
        ),
      );
    }

    /* ---------------- 历史页 ---------------- */
    function historyPage() {
      const list = el('div', { class: 'br-list' });
      if (!history.length) list.append(el('div', { class: 'hint', text: '暂无历史记录' }));
      for (const h of history.slice(0, 100)) {
        const path = (() => { try { return decodeURIComponent(new URL(h.url).pathname); } catch { return ''; } })();
        list.append(el('div', { class: 'br-hrow' },
          el('span', { class: 'br-site-ic', html: icon('clock', 13) }),
          el('a', { class: 'br-hlink', onclick: () => navigate(h.url) },
            el('span', { text: hostOf(h.url) }),
            path ? el('span', { class: 'hint', text: ' ' + path.slice(0, 60) }) : null,
          ),
          el('span', { class: 'hint br-htime', text: new Date(h.time).toLocaleString() }),
          el('button', { class: 'btn br-hdel', title: '删除', html: icon('x', 11), onclick: () => { history = history.filter(x => x !== h); saveHistorySoon(); historyPage(); } }),
        ));
      }
      content.append(el('div', { class: 'br-page' },
        el('div', { class: 'br-pagehead' },
          el('h3', { text: '历史记录' }),
          el('button', { class: 'btn', text: '清空历史', onclick: async () => { history = []; await saveJson('history', []); historyPage(); } }),
        ),
        list,
      ));
    }

    /* ---------------- 收藏页 ---------------- */
    function bookmarksPage() {
      const list = el('div', { class: 'br-list' });
      if (!bookmarks.length) list.append(el('div', { class: 'hint', text: '暂无收藏 — 打开网页后点击地址栏右侧 ★ 收藏' }));
      for (const b of bookmarks) {
        list.append(el('div', { class: 'br-hrow' },
          el('span', { class: 'br-site-ic', html: icon('star', 13) }),
          el('a', { class: 'br-hlink', onclick: () => navigate(b.url) }, el('span', { text: b.title || hostOf(b.url) })),
          el('span', { class: 'hint br-htime', text: hostOf(b.url) }),
          el('button', { class: 'btn br-hdel', html: icon('x', 11), title: '取消收藏', onclick: () => { bookmarks = bookmarks.filter(x => x.url !== b.url); saveJson('bookmarks', bookmarks); renderStartPage(); bookmarksPage(); } }),
        ));
      }
      content.append(el('div', { class: 'br-page' },
        el('div', { class: 'br-pagehead' }, el('h3', { text: '收藏夹' })),
        list,
      ));
    }

    /* ---------------- 视图渲染 ---------------- */
    function renderTabs() {
      tabbarEl.innerHTML = '';
      for (const t of tabs) {
        const tab = el('button', {
          class: 'br-tab' + (t.id === activeId ? ' on' : ''),
          title: t.url || '起始页',
          onclick: () => activate(t.id),
        },
          el('span', { class: 'br-tab-ic', html: icon(!t.url || /^nova:/i.test(t.url) ? 'home' : 'globe', 12) }),
          el('span', { class: 'br-tab-title', text: t.title }),
          el('span', { class: 'br-tab-x', html: icon('x', 10), title: '关闭标签页 (Ctrl+W)', onclick: (e) => { e.stopPropagation(); closeTab(t.id); } }),
        );
        tab.addEventListener('contextmenu', e => {
          e.preventDefault();
          e.stopPropagation();
          showMenu(e.clientX, e.clientY, [
            { label: '重新加载', icon: 'refresh', disabled: !t.url, action: () => { activate(t.id); reload(); } },
            { label: '复制网址', icon: 'copy', disabled: !t.url || /^nova:/i.test(t.url), action: () => copyText(t.url) },
            { label: '在系统浏览器中打开', icon: 'external', disabled: !t.url || /^nova:/i.test(t.url), action: () => openExternal(t.url) },
            { sep: true },
            { label: '关闭其它标签页', icon: 'x', disabled: tabs.length < 2, action: () => { tabs = tabs.filter(x => x.id === t.id || x.id === activeId); if (!tabs.some(x => x.id === activeId)) activeId = t.id; renderView(); } },
            { label: '关闭标签页', icon: 'x', danger: true, action: () => closeTab(t.id) },
          ]);
        });
        tabbarEl.append(tab);
      }
    }

    function renderNavState() {
      const t = active();
      const url = t?.url || '';
      btnBack.disabled = !t || t.hi <= 0;
      btnFwd.disabled = !t || t.hi >= (t.hist.length || 0) - 1;
      const starred = !/^nova:/i.test(url) && url && bookmarks.some(b => b.url === url);
      btnStar.style.color = starred ? 'var(--accent)' : '';
    }

    function renderView() {
      const t = active();
      if (!t) return;
      content.innerHTML = '';
      const url = t.url || '';
      addr.value = /^nova:/i.test(url) ? '' : url;
      if (!url || /^nova:\/\//i.test(url)) {
        if (url === 'nova://history') historyPage();
        else if (url === 'nova://bookmarks') bookmarksPage();
        else content.append(startEl);
        statusMsg.textContent = '起始页 — 选择站点，或输入网址 / 搜索词';
      } else {
        const frame = el('iframe', {
          class: 'br-frame',
          src: toProxyUrl(url),
          sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads',
          referrerpolicy: 'no-referrer',
        });
        const tip = el('div', { class: 'br-loadtip', text: '正在加载… 白名单内网站点已由本机代理接管（自动去除嵌入限制）；若长时间空白，说明该站点仍拒绝被框架显示，可右键选择「在系统浏览器中打开」。' });
        frame.addEventListener('load', () => tip.remove());
        content.append(frame, tip);
        statusMsg.textContent = hostOf(url);
        setTimeout(() => tip.remove(), 10000);
      }
      win.setTitle(`${t.title} - Nova 浏览器`);
      renderTabs();
      renderNavState();
    }

    /* ---------------- 导航 ---------------- */
    function navigate(input, { force = false } = {}) {
      const raw = String(input ?? addr.value ?? '').trim();
      if (!raw) return;
      let url;
      if (/^nova:\/\//i.test(raw)) url = raw.toLowerCase();
      else {
        url = normalize(raw);
        if (!url) return;
        if (!force && !isAllowed(url)) {
          blockedPage(url);
          addr.value = url;
          return;
        }
      }
      const t = active();
      if (!t) return;
      t.url = url;
      t.title = url === 'nova://history' ? '历史记录'
        : url === 'nova://bookmarks' ? '收藏夹'
          : /^nova:/i.test(url) ? '起始页' : hostOf(url);
      t.hist = t.hist.slice(0, t.hi + 1);
      t.hist.push(url);
      t.hi = t.hist.length - 1;
      if (!/^nova:/i.test(url)) {
        history = history.filter(h => h.url !== url);
        history.unshift({ url, title: t.title, time: Date.now() });
        history = history.slice(0, 200);
        clearTimeout(histSaveTimer);
        histSaveTimer = setTimeout(() => saveJson('history', history), 800);
      }
      renderView();
    }

    function go(delta) {
      const t = active();
      if (!t) return;
      const i = t.hi + delta;
      if (i < 0 || i >= t.hist.length) return;
      t.hi = i;
      t.url = t.hist[i];
      t.title = t.url === 'nova://history' ? '历史记录' : t.url === 'nova://bookmarks' ? '收藏夹' : /^nova:/i.test(t.url) ? '起始页' : hostOf(t.url);
      renderView();
    }

    function reload() {
      const t = active();
      if (!t) return;
      if (t.url && !/^nova:/i.test(t.url)) {
        const f = content.querySelector('iframe');
        if (f) { f.src = toProxyUrl(t.url); return; }
      }
      renderView();
    }

    function blockedPage(url) {
      content.innerHTML = '';
      addr.value = url;
      statusMsg.textContent = '站点未在允许列表中';
      content.append(el('div', { class: 'br-blocked' },
        el('div', { class: 'br-warn-ic', html: icon('alert', 48) }),
        el('h3', { text: '该站点不在推荐白名单内' }),
        el('p', { class: 'hint', text: url }),
        el('p', { class: 'hint', text: '推荐站点可稳定嵌入；其它站点可能拒绝被框架显示（页面空白）。你可以仍要尝试，或复制到系统浏览器打开。' }),
        el('div', { class: 'br-btns' },
          el('button', { class: 'btn primary', text: '仍要尝试嵌入', onclick: () => navigate(url, { force: true }) }),
          el('button', { class: 'btn', text: '在系统浏览器中打开', onclick: () => openExternal(url) }),
          el('button', { class: 'btn', text: '返回起始页', onclick: () => navigate('nova://home') }),
        ),
      ));
      win.setTitle(`${hostOf(url)} - Nova 浏览器`);
      renderTabs();
    }

    /* ---------------- 标签操作 ---------------- */
    function newTab(url = null, { focus = false } = {}) {
      const t = { id: ++seq, title: '起始页', url: null, hist: [], hi: -1 };
      tabs.push(t);
      activeId = t.id;
      renderView();
      if (url) navigate(url);
      else if (focus) addr.focus();
      else addr.focus();
    }

    function activate(id) {
      activeId = id;
      renderView();
    }

    function closeTab(id) {
      const idx = tabs.findIndex(t => t.id === id);
      if (idx < 0) return;
      tabs.splice(idx, 1);
      if (!tabs.length) { win.requestClose(); return; }
      if (activeId === id) activate(tabs[Math.max(0, idx - 1)].id);
      else renderView();
    }

    /* ---------------- 工具 ---------------- */
    async function copyText(text) {
      try { await navigator.clipboard.writeText(String(text || '')); notify.push({ title: '已复制', body: String(text || '').slice(0, 80), icon: 'copy', source: '浏览器' }); }
      catch { notify.push({ title: '复制失败', body: '剪贴板不可用', icon: 'copy', source: '浏览器' }); }
    }

    function openExternal(url) {
      const raw = typeof url === 'string' && url ? url : (active()?.url || addr.value || '');
      const u = normalize(raw);
      if (!u || /^nova:/i.test(u)) { notify.push({ title: 'Nova 浏览器', body: '请先输入要打开的网址', icon: 'globe', source: '浏览器' }); return; }
      window.open(u, '_blank', 'noopener');
    }

    function toggleStar() {
      const t = active();
      const url = t?.url;
      if (!url || /^nova:/i.test(url)) {
        notify.push({ title: 'Nova 浏览器', body: '当前页面（起始页/内部页）无法收藏', icon: 'star', source: '浏览器' });
        return;
      }
      if (bookmarks.some(b => b.url === url)) {
        bookmarks = bookmarks.filter(b => b.url !== url);
        notify.push({ title: '已取消收藏', body: hostOf(url), icon: 'star', source: '浏览器' });
      } else {
        bookmarks.unshift({ url, title: t.title || hostOf(url), time: Date.now() });
        notify.push({ title: '已收藏', body: hostOf(url), icon: 'star', source: '浏览器' });
      }
      saveJson('bookmarks', bookmarks);
      renderStartPage();
      renderNavState();
    }

    /* ---------------- 事件 ---------------- */
    addr.addEventListener('keydown', e => { if (e.key === 'Enter') { navigate(addr.value); addr.blur(); } });
    btnStar.addEventListener('click', toggleStar);
    btnBack.addEventListener('click', () => go(-1));
    btnFwd.addEventListener('click', () => go(1));
    btnReload.addEventListener('click', reload);
    btnHome.addEventListener('click', () => navigate('nova://home'));
    btnExt.addEventListener('click', () => openExternal(active()?.url || addr.value));
    btnNewTab.addEventListener('click', () => newTab());

    win.el.addEventListener('keydown', e => {
      if (e.altKey && !e.ctrlKey && e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); go(-1); return; }
      if (e.altKey && !e.ctrlKey && e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); go(1); return; }
      if (!e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'l') { e.preventDefault(); e.stopPropagation(); addr.focus(); addr.select(); }
      else if (k === 't') { e.preventDefault(); e.stopPropagation(); newTab(); }
      else if (k === 'w') { e.preventDefault(); e.stopPropagation(); if (activeId != null) closeTab(activeId); }
    });

    content.addEventListener('contextmenu', e => {
      if (e.target.closest('iframe')) return;
      e.preventDefault();
      const t = active();
      const url = t?.url || '';
      showMenu(e.clientX, e.clientY, [
        { label: '后退', icon: 'chev-l', disabled: !t || t.hi <= 0, action: () => go(-1) },
        { label: '前进', icon: 'chev-r', disabled: !t || t.hi >= (t.hist.length || 0) - 1, action: () => go(1) },
        { label: '重新加载', icon: 'refresh', action: reload },
        { sep: true },
        { label: '复制网址', icon: 'copy', disabled: !url || /^nova:/i.test(url), action: () => copyText(url) },
        { label: '在系统浏览器中打开', icon: 'external', disabled: !url || /^nova:/i.test(url), action: () => openExternal(url) },
        { sep: true },
        { label: '收藏此页', icon: 'star', disabled: !url || /^nova:/i.test(url), action: toggleStar },
        { label: '返回起始页', icon: 'home', action: () => navigate('nova://home') },
      ]);
    });

    /* ---------------- 启动 ---------------- */
    (async () => {
      bookmarks = await loadJson('bookmarks', []);
      history = await loadJson('history', []);
      renderStartPage();
      newTab(ctx.args?.url || null);
    })();

    /* 任务栏端口条等入口：已在运行的浏览器窗口收到后开新标签 */
    const offOpen = ctx.ipc.on('browser/open-url', ({ url } = {}) => { if (url) newTab(url, { focus: true }); });

    return {
      destroy() { clearTimeout(histSaveTimer); offOpen(); },
      /* 收藏/历史都是即时落盘的，没有需要拦截关闭的未保存状态。
         此前恒返回 true 会否决一切关闭请求（X/Alt+F4/关最后一个标签页全部失效） */
      onCloseRequest() { return false; },
    };
  },
};
