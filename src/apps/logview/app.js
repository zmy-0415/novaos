import ai from './ai.js';
/* NovaOS 应用：日志检视器 —— 跟随式日志 + Hex 字节检视 + 表格化浏览 三合一
 *
 * 与终端 head/tail/grep 的差别：这里是**持续观察**（轮询增量 + 半行缓冲 + 轮转检测）与
 * **结构化检视**（二进制 hex、大 JSON/CSV 表格），不是一次性输出。
 * 全部可测逻辑在 lib/ 下：tail/level/time/filter/hex/table（基础算法）、
 * loader（读取与刷新管线）、query（过滤状态机）、
 * logrender/hexrender/tablerender（纯渲染片段）、logpane/hexpane/tablepane（页签装配）。
 * 本文件只剩 setup：状态、顶部文件栏、页签切换与窗口级快捷键。
 * 渲染保护：日志一次最多 RENDER_CAP 行进 DOM，Hex 只画可见行区间，表格分页加载。
 */
import { el, basename, dirname } from '../../system/sdk/dom.js';
import { fmtBytes } from '../../system/sdk/env.js';
import { pickFile } from '../../system/sdk/filepicker.js';
import { vfs } from '../../system/sdk/fs.js';
import { hostfs } from '../../system/sdk/hostfs.js';
import { icon } from '../../system/sdk/icons.js';
import { showMenu } from '../../system/sdk/menu.js';
import { modal } from '../../system/sdk/modal.js';
import { settings } from '../../system/sdk/settings.js';
import { useStyle } from '../../system/sdk/style.js';
import { isDataUrl, dataUrlToBytes } from '../../system/sdk/vfs-model.js';
import { workspace } from '../../system/sdk/workspace.js';
import { createLoader } from './lib/loader.js';
import { createLogPane } from './lib/logpane.js';
import { createHexPane } from './lib/hexpane.js';
import { createTablePane } from './lib/tablepane.js';
import { TABLE_PAGE, FONT_MIN, FONT_MAX, SK } from './lib/consts.js';

useStyle(import.meta.url);

export default {
  ai,
  id: 'logview',
  title: '日志检视器',
  width: 1080, height: 700,
  resizable: true,

  setup(ctx) {
    const { win, args, notify, clipboard } = ctx;

    /* ---------------- 状态（页内状态在各自 pane 里） ---------------- */
    const st = {
      tab: 'log',
      query: '', regex: false, levelOn: new Set(),
      view: { lineNo: settings.get(SK.lineNo, true), delta: settings.get(SK.timeDelta, false), wrap: settings.get(SK.wrap, false), font: settings.get(SK.fontSize, 13) },
      hex: { bytes: null, cols: settings.get(SK.hexCols, 16), hits: [], at: -1, len: 0, a: -1, b: -1, drag: false, loaded: false },
      tbl: { model: null, idx: [], shown: TABLE_PAGE, sort: { col: -1, dir: 1 }, colQ: {}, global: '', loaded: false },
    };

    /* ---------------- 读取（VFS / 宿主桥接） ---------------- */
    async function readBody(path) {
      if (src.host && src.adapter) {
        const hp = vfs.hostPathOf(path);
        const t = await src.adapter.read(hp, { text: true });
        return { text: t, bytes: null, size: t.length, binary: false };
      }
      const raw = await vfs.read(path);
      if (isDataUrl(raw)) {
        const bytes = dataUrlToBytes(raw);
        return { text: '', bytes, size: bytes.length, binary: true };
      }
      return { text: raw, bytes: null, size: raw.length, binary: false };
    }

    /* 加载与刷新管线（tail 状态 / 跟随轮询 / 轮转）在 lib/loader.js，宿主能力在这里注入 */
    const loader = createLoader({
      readBody,
      stat: path => vfs.statAsync(path),
      isHostPath: path => vfs.isHostPath(path),
      resolveAdapter: async clean => vfs.mountAt(clean)?.adapter || ((await hostfs.probe()) ? hostfs.adapter() : null),
      notify, basename, fmt: fmtBytes,
      followMs: settings.get(SK.followMs, 1000),
      maxLines: settings.get(SK.lines, 500),
      /* stat 成功、读正文之前：标题与最近文件按原顺序更新（读失败也保留路径） */
      located: info => {
        if (pathInput.value !== info.clean) pathInput.value = info.clean;
        win.setTitle(`${basename(info.clean)} - 日志检视器`);
        workspace.touch(info.clean).catch(() => { });
        settings.set(SK.lastDir, dirname(info.clean));
      },
      status: (txt, cls) => setSummary(txt, cls),
      appended: count => logPane.onAppend(count),
      rotated: () => logPane.render(),
    });
    const src = loader.state;

    /* ---------------- 顶部公共文件栏 ---------------- */
    const pathInput = el('input', { class: 'input lv-path', placeholder: '输入 VFS 路径，如 /home/User/日志/app.log（/mnt 下的本机文件也可以）', spellcheck: 'false' });
    const btnRecent = el('button', { class: 'btn lv-btn', title: '最近打开的文件', html: icon('list', 14) });
    const btnOpen = el('button', { class: 'btn primary lv-btn', html: `${icon('folder', 14)}<span>打开</span>` });
    const btnReload = el('button', { class: 'btn lv-btn', title: '重新读取当前文件', html: icon('refresh', 14) });
    const summary = el('span', { class: 'hint lv-summary', text: '未打开文件' });
    const bar = el('div', { class: 'lv-bar row' },
      el('span', { class: 'lv-bar-ic', html: icon('file-text', 15) }),
      pathInput, btnRecent, btnOpen, btnReload, summary);

    const mkTab = (id, label, ic) => el('button', { class: 'lv-tab', dataset: { tab: id }, html: `${icon(ic, 14)}<span>${label}</span>`, onclick: () => pick(id) });
    const tabLog = mkTab('log', '日志', 'file-text');
    const tabHex = mkTab('hex', 'Hex', 'grid');
    const tabTbl = mkTab('table', '表格', 'list');
    const tabs = el('div', { class: 'lv-tabs row' }, tabLog, tabHex, tabTbl,
      el('span', { class: 'grow' }), el('span', { class: 'hint lv-tip', text: '跟随模式按间隔轮询增量，文件轮转会重置缓冲' }));

    win.body.classList.add('app-logview');
    const logPane = createLogPane({ st, src, loader, load, setFont, copyText, setSummary, notify });
    const hexPane = createHexPane({ hex: st.hex, src, loader, copyText });
    const tblPane = createTablePane({ tbl: st.tbl, src, loader, copyText, setSummary, notify });
    const panes = el('div', { class: 'lv-panes' }, logPane.root, hexPane.root, tblPane.root);
    win.body.append(bar, tabs, panes);
    applyFont();
    pick('log');

    pathInput.addEventListener('keydown', e => { if (e.key === 'Enter') openTyped(); });
    btnOpen.addEventListener('click', openDialog);
    btnReload.addEventListener('click', () => load(src.path, { reason: '已重读' }));
    btnRecent.addEventListener('click', e => recentMenu(e.currentTarget));

    /** 打开：路径栏有内容就按路径打开；空的就弹统一选择器（以前空按时什么都不发生） */
    async function openDialog() {
      if (pathInput.value.trim()) return openTyped();
      const p = await pickFile({ title: '打开文件', startDir: src.path ? dirname(src.path) : null });
      if (!p) return;
      pathInput.value = p;
      load(p);
    }
    function openTyped() {
      const p = pathInput.value.trim();
      if (p) load(p.startsWith('/') ? p : `/${p}`);
    }
    function setSummary(txt, cls = '') {
      summary.className = `hint lv-summary ${cls}`;
      summary.textContent = txt;
    }
    function pick(id) {
      st.tab = id;
      for (const b of [tabLog, tabHex, tabTbl]) b.classList.toggle('on', b.dataset.tab === id);
      logPane.root.style.display = id === 'log' ? '' : 'none';
      hexPane.root.style.display = id === 'hex' ? '' : 'none';
      tblPane.root.style.display = id === 'table' ? '' : 'none';
      if (id === 'hex') hexPane.ensure();
      if (id === 'table') tblPane.ensure();
      if (id === 'log') logPane.render();
    }

    /** 打开 / 重读文件：读取交给 loader，这里只做窗口标题、最近文件与页签分流 */
    async function load(path, { reason = '' } = {}) {
      const res = await loader.open(path, { reason });
      if (!res) return;
      /* 换文件要丢掉上一份 Hex 字节与表格模型 */
      Object.assign(st.hex, { loaded: false, bytes: null, hits: [], at: -1, a: -1, b: -1 });
      Object.assign(st.tbl, { loaded: false, model: null, idx: [], shown: TABLE_PAGE, colQ: {}, global: '', sort: { col: -1, dir: 1 } });
      if (res.binary) {
        logPane.reset();
        pick('hex');
        return;
      }
      pick(/^(csv|tsv|json|ndjson|jsonl)$/i.test((/\.([a-z0-9]+)$/i.exec(res.clean) || [])[1] || '') ? 'table' : 'log');
      if (src.follow) loader.startFollow();
    }

    /** 最近文件下拉的时间提示 */
    function ago(ts) {
      if (!ts) return '';
      const m = Math.round((Date.now() - ts) / 60000);
      if (m < 1) return '刚刚';
      if (m < 60) return `${m} 分钟前`;
      if (m < 1440) return `${Math.round(m / 60)} 小时前`;
      return `${Math.round(m / 1440)} 天前`;
    }
    async function recentMenu(anchor) {
      let list = [];
      try { list = await workspace.recent(); } catch { /* 存储未就绪 */ }
      const files = list.filter(r => r.path && !/\.(png|jpe?g|gif|webp|bmp|svg|mp3|wav|ogg|mp4|webm|napkg|zip)$/i.test(r.path)).slice(0, 15);
      const r = anchor.getBoundingClientRect();
      const items = files.length
        ? files.map(f => ({ label: basename(f.path), icon: 'file-text', hint: ago(f.at || f.t), action: () => load(f.path) }))
        : [{ label: '暂无最近文件', disabled: true }];
      items.push({ sep: true }, { label: '选择文件…', icon: 'folder', action: () => openDialog() });
      showMenu(r.left, r.bottom + 4, items);
    }

    /* ---------------- 字号与系统级动作 ---------------- */
    function setFont(v) {
      st.view.font = Math.max(FONT_MIN, Math.min(FONT_MAX, Number(v) || 13));
      settings.set(SK.fontSize, st.view.font);
      applyFont();
    }
    function applyFont() {
      win.body.style.setProperty('--lv-font', `${st.view.font}px`);
    }
    async function copyText(t) {
      if (!t) return notify?.push({ title: '复制', body: '没有内容', icon: 'info' });
      try {
        await clipboard?.writeText(t);
        notify?.push({ title: '已复制到剪贴板', body: `${String(t).split('\n').length} 行 / ${fmtBytes(new TextEncoder().encode(t).length)}`, icon: 'check' });
      } catch (e) { modal.alert({ title: '复制失败', message: String(e?.message || e) }); }
    }
    const onWinKey = e => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'r') { e.preventDefault(); load(src.path, { reason: '已重读' }); }
      else if ((e.ctrlKey || e.metaKey) && e.key === 'f') { e.preventDefault(); pick('log'); logPane.focusQuery(); }
    };
    win.body.addEventListener('keydown', onWinKey);

    const initial = args?.view || args?.path || args?.file;
    if (initial) load(initial);
    /* 窗口尺寸变化时重算 Hex 可见行区间（日志/表格靠 CSS 自适应，无需重绘） */
    const offLayout = win.on('layout', () => { if (st.tab === 'hex') hexPane.paint(); });

    return {
      destroy() {
        loader.destroy();      // 标记销毁并回收跟随轮询定时器
        offLayout();
        win.body.removeEventListener('keydown', onWinKey);
      },
    };
  },
};
