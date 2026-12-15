import ai from './ai.js';
/* NovaOS 应用：事件监视器 —— 实时观察内核 IPC 事件流 + 频道订阅快照
 *
 * 用内核总线的只读旁路 ipc.tap()，不改变系统订阅者；关窗时在 destroy 里退订。
 * 开发时用来回答：某个按钮到底发了什么事件？这个频道谁在听？事件顺序是什么？
 */
import { el } from '../../system/sdk/dom.js';
import { icon } from '../../system/sdk/icons.js';
import { ipc } from '../../system/sdk/bus.js';
import { clipboard } from '../../system/sdk/clipboard.js';
import { useStyle } from '../../system/sdk/style.js';

useStyle(import.meta.url);

const MAX_EVENTS = 500;
const MAX_SHOWN = 200;
const pad = (n, w = 2) => String(n).padStart(w, '0');

function clock(at) {
  const d = new Date(at);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function pretty(value) {
  let text;
  try {
    const seen = new WeakSet();
    text = JSON.stringify(value, (k, v) => {
      if (v && typeof v === 'object') {
        if (seen.has(v)) return '[Circular]';
        seen.add(v);
      }
      return v;
    }, 2);
  } catch { text = String(value); }
  if (text == null) text = String(value);
  return text.length > 20000 ? `${text.slice(0, 20000)}\n…（已截断）` : text;
}

function summary(data) {
  if (data == null) return '';
  if (typeof data === 'string') return data.length > 140 ? `${data.slice(0, 140)}…` : data;
  if (typeof data !== 'object') return String(data);
  const parts = [];
  for (const k of ['type', 'path', 'key', 'action', 'title', 'appId', 'pid']) {
    if (data[k] != null) parts.push(`${k}=${data[k]}`);
  }
  if (parts.length) return parts.join(' ');
  try {
    const s = JSON.stringify(data);
    return s && s.length > 140 ? `${s.slice(0, 140)}…` : (s || '[object]');
  } catch { return '[object]'; }
}

export default {
  ai,
  id: 'ipcmon',
  title: '事件监视器',
  width: 920, height: 580,

  setup(ctx) {
    const { win } = ctx;
    win.body.classList.add('app-ipcmon');

    let paused = false;
    let filter = '';
    let total = 0;
    let selected = null;
    let flushTimer = 0;
    let chanTimer = 0;
    const events = [];

    const filterInput = el('input', {
      class: 'input im-filter', placeholder: '按频道过滤，如 sys/window',
      oninput: e => { filter = e.target.value.trim(); renderList(); },
    });
    const statEl = el('span', { class: 'hint im-stat' });
    const pauseBtn = el('button', {
      class: 'btn sm', text: '暂停',
      onclick: () => {
        paused = !paused;
        pauseBtn.textContent = paused ? '继续' : '暂停';
        renderStats();
      },
    });
    const clearBtn = el('button', {
      class: 'btn sm ghost', text: '清空',
      onclick: () => {
        events.length = 0;
        total = 0;
        selected = null;
        renderList();
        renderDetail();
        renderStats();
      },
    });
    const stream = el('div', { class: 'im-stream' });
    const detailTitle = el('span', { class: 'im-detail-title', text: '事件详情' });
    const detailMeta = el('span', { class: 'hint im-detail-meta' });
    const detailPre = el('pre', { class: 'im-json', text: '点击左侧事件查看数据。' });
    const channelList = el('div', { class: 'im-channels' });
    const copyBtn = el('button', {
      class: 'btn sm ghost', html: `${icon('copy', 13)} 复制`,
      onclick: () => { if (selected) clipboard.writeText(pretty({ channel: selected.channel, at: selected.at, data: selected.data })); },
    });
    const chanRefresh = el('button', { class: 'btn sm ghost', text: '刷新', onclick: () => renderChannels() });

    win.body.append(
      el('div', { class: 'im-head' }, pauseBtn, clearBtn, filterInput, statEl),
      el('div', { class: 'im-main' },
        el('div', { class: 'im-panel im-left' },
          el('div', { class: 'im-panel-head' },
            el('span', { text: '事件流' }),
            el('span', { class: 'hint', text: '最新在上 · 保留 500 条' })),
          stream),
        el('div', { class: 'im-side' },
          el('div', { class: 'im-panel' },
            el('div', { class: 'im-panel-head' }, detailTitle, el('span', { class: 'grow' }), copyBtn),
            detailMeta,
            detailPre),
          el('div', { class: 'im-panel' },
            el('div', { class: 'im-panel-head' },
              el('span', { text: '频道订阅' }), el('span', { class: 'grow' }), chanRefresh),
            channelList))),
    );

    function filtered() {
      const q = filter.toLowerCase();
      return q ? events.filter(e => e.channel.toLowerCase().includes(q)) : events;
    }
    function renderStats() {
      const shown = filtered().length;
      statEl.textContent = `${paused ? '已暂停' : '实时'} · 已捕获 ${total} · 保留 ${events.length}/${MAX_EVENTS} · 显示 ${shown}`;
    }
    function renderList() {
      const list = filtered().slice(0, MAX_SHOWN);
      stream.innerHTML = '';
      if (!list.length) {
        stream.append(el('div', {
          class: 'im-empty hint',
          text: events.length ? '没有匹配频道的事件' : '等待事件…（开关应用、切换设置都会产生事件）',
        }));
        renderStats();
        return;
      }
      for (const ev of list) {
        const row = el('div', {
          class: 'im-row' + (ev === selected ? ' on' : ''),
          role: 'button', tabindex: '0',
        },
          el('span', { class: 'im-time mono', text: clock(ev.at) }),
          el('span', { class: 'im-ch', text: ev.channel }),
          el('span', { class: 'im-sum', text: summary(ev.data) }),
        );
        const pick = () => { selected = ev; renderList(); renderDetail(); };
        row.addEventListener('click', pick);
        row.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
        stream.append(row);
      }
      renderStats();
    }
    function renderDetail() {
      detailTitle.textContent = selected ? selected.channel : '事件详情';
      detailMeta.textContent = selected
        ? `${clock(selected.at)} · 监听者 ${ipc.listenerCount(selected.channel)}`
        : '';
      detailPre.textContent = selected
        ? pretty(selected.data)
        : '点击左侧事件查看数据。';
    }
    function renderChannels() {
      const list = ipc.channels();
      channelList.innerHTML = '';
      if (!list.length) {
        channelList.append(el('div', { class: 'hint', text: '当前没有频道订阅者' }));
        return;
      }
      for (const c of list) {
        const row = el('div', {
          class: 'im-chrow' + (filter === c.channel ? ' on' : ''),
          role: 'button', tabindex: '0', title: '点击按此频道过滤',
        },
          el('span', { class: 'im-ch-name mono', text: c.channel }),
          el('span', { class: 'im-ch-n', text: String(c.listeners) }),
        );
        const pick = () => {
          filter = c.channel;
          filterInput.value = c.channel;
          renderList();
          renderChannels();
        };
        row.addEventListener('click', pick);
        row.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
        channelList.append(row);
      }
    }

    /* 只读旁路；高频事件合并到 120ms 一次重绘，避免事件风暴把界面拖垮 */
    const offTap = ipc.tap(event => {
      if (paused) return;
      total++;
      events.unshift(event);
      if (events.length > MAX_EVENTS) events.pop();
      if (!flushTimer) {
        flushTimer = setTimeout(() => {
          flushTimer = 0;
          renderList();
          renderStats();
        }, 120);
      }
    });

    renderList();
    renderDetail();
    renderStats();
    renderChannels();
    /* 频道订阅会随应用开关变化，低频重扫即可 */
    chanTimer = setInterval(() => { try { renderChannels(); } catch { /* 窗口已关 */ } }, 2500);

    return {
      destroy() {
        offTap();
        clearTimeout(flushTimer);
        clearInterval(chanTimer);
      },
    };
  },
};
