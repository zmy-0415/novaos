import ai from './ai.js';
/* NovaOS 应用：任务管理器 —— 系统概况 / 可排序进程表 / 结束任务 */
import { el } from '../../system/sdk/dom.js';
import { env, fmtDuration, fmtBytes } from '../../system/sdk/env.js';
import { appIcon, icon } from '../../system/sdk/icons.js';
import { modal } from '../../system/sdk/modal.js';
import { notify } from '../../system/sdk/notify.js';
import { processMgr } from '../../system/sdk/process.js';
import { useStyle } from '../../system/sdk/style.js';







useStyle(import.meta.url);

const COLS = [
  { key: 'app', label: '进程', sortable: true },
  { key: 'pid', label: 'PID', num: true, sortable: true },
  { key: 'wins', label: '窗口', num: true, sortable: true },
  { key: 'dom', label: '界面节点', num: true, sortable: true },
  { key: 'state', label: '状态' },
  { key: 'up', label: '运行时长', num: true, sortable: true },
  { key: 'act', label: '' },
];
const STATE_LABEL = { running: '运行中', starting: '启动中', crashed: '已崩溃', stopped: '已停止' };

export default {
  ai,
  id: 'taskmgr',
  title: '任务管理器',
  width: 720, height: 520,

  setup(ctx) {
    const { win } = ctx;
    let timer = null;
    let sortKey = 'app';
    let sortAsc = true;

    const statsEl = el('div', { class: 'tm-stats' });
    const tableWrap = el('div', { class: 'tm-table' });
    const foot = el('div', { class: 'tm-foot' });
    const btnRefresh = el('button', { class: 'btn sm ghost', html: icon('refresh', 13) + ' 刷新', onclick: render });

    win.body.classList.add('app-taskmgr');
    win.body.append(statsEl, tableWrap, foot);

    /** 窗口正文的 DOM 节点总数：真实、可排序；沙箱应用只统计到 iframe 宿主节点 */
    function domNodes(p) {
      let n = 0;
      for (const w of p.windows) {
        try { n += 1 + (w.body?.querySelectorAll('*').length || 0); } catch { /* 窗口已关闭 */ }
      }
      return n;
    }

    /* 浏览器 JS 堆内存（Chrome 系可用），拿不到就不装样子 */
    function heapBytes() {
      try { return performance.memory?.usedJSHeapSize || 0; } catch { return 0; }
    }

    function renderStats(list) {
      const heap = heapBytes();
      statsEl.innerHTML = '';
      const cells = [
        { t: '进程', v: String(list.length), d: '运行中的应用' },
        { t: '已运行', v: fmtDuration(env.uptimeMs()), d: '自本次开机' },
        { t: '界面节点', v: String(list.reduce((s, r) => s + r.dom, 0)), d: '全部窗口 DOM 元素' },
        heap ? { t: 'JS 堆内存', v: fmtBytes(heap), d: 'performance.memory' } : null,
      ].filter(Boolean);
      for (const c of cells) {
        statsEl.append(el('div', { class: 'tm-stat' },
          el('div', { class: 'tm-stat-v', text: c.v }),
          el('div', { class: 'tm-stat-t', text: c.t }),
          el('div', { class: 'tm-stat-d hint', text: c.d })));
      }
    }

    function render() {
      const list = processMgr.list().map(p => ({
        p,
        app: p.app.title,
        pid: p.pid,
        dom: domNodes(p),
        state: p.state,
        wins: p.windows.length,
        up: Date.now() - p.startedAt,
      }));
      renderStats(list);

      if (sortKey) {
        list.sort((a, b) => {
          const x = a[sortKey], y = b[sortKey];
          const r = typeof x === 'string' ? x.localeCompare(y) : x - y;
          return sortAsc ? r : -r;
        });
      }

      const table = el('table', { class: 'table' });
      const thead = el('thead');
      const htr = el('tr');
      for (const c of COLS) {
        const th = el('th', {
          class: [c.num ? 'num' : '', c.sortable ? 'sortable' : '', sortKey === c.key ? 'sorted' : '', sortKey === c.key && sortAsc ? 'asc' : ''].filter(Boolean).join(' '),
          text: c.label,
        });
        if (c.sortable) th.addEventListener('click', () => {
          if (sortKey === c.key) sortAsc = !sortAsc;
          else { sortKey = c.key; sortAsc = c.key === 'app'; }
          render();
        });
        htr.append(th);
      }
      thead.append(htr);
      const tbody = el('tbody');
      for (const r of list) {
        tbody.append(el('tr', null,
          el('td', null, el('span', { class: 'tm-app' },
            el('span', { html: appIcon(r.p.app.id, 16) }), el('span', { text: r.app }))),
          el('td', { class: 'num', text: String(r.pid) }),
          el('td', { class: 'num', text: String(r.wins) }),
          el('td', { class: 'num', text: r.dom ? String(r.dom) : '—' }),
          el('td', null, el('span', {
            class: 'chip ' + (r.state === 'running' ? 'ok' : r.state === 'crashed' ? 'bad' : 'warn'),
            text: STATE_LABEL[r.state] || r.state,
          })),
          el('td', { class: 'num', text: fmtDuration(r.up) }),
          el('td', null, el('button', { class: 'btn sm ghost tm-kill', text: '结束', onclick: () => kill(r.p) })),
        ));
      }
      table.append(thead, tbody);
      tableWrap.innerHTML = '';
      if (!list.length) {
        tableWrap.append(el('div', { class: 'empty' },
          el('span', { class: 'empty-ic', html: icon('cpu', 44) }),
          el('div', { class: 'empty-t', text: '当前没有运行中的应用' }),
          el('div', { class: 'empty-d hint', text: '从开始菜单或桌面打开应用，它们会出现在这里。' })));
      } else tableWrap.append(table);

      foot.innerHTML = '';
      foot.append(
        el('span', { text: `共 ${list.length} 个进程 · 2 秒自动刷新` }),
        el('span', { class: 'grow' }),
        btnRefresh,
      );
    }

    async function kill(p) {
      const ok = await modal.confirm({ title: '结束任务', message: `确定要结束“${p.app.title}”（PID ${p.pid}）吗？未保存的数据将丢失。`, okText: '结束任务', danger: true });
      if (!ok) return;
      processMgr.kill(p.pid);
      notify.push({ title: '任务已结束', body: `${p.app.title} (PID ${p.pid})`, icon: 'monitor', source: '任务管理器' });
      render();
    }

    timer = setInterval(render, 2000);
    render();

    return { destroy() { if (timer) clearInterval(timer); } };
  },
};
