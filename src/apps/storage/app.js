import ai from './ai.js';
/* NovaOS 应用：存储检查器 —— VFS 节点 / 设置 JSON / 快照 / 搜索索引的只读诊断入口
 *
 * 开发时最常问的三个问题：文件到底存在哪 -> 节点页；当前设置是什么 -> 设置 JSON；
 * 数据什么时候备份过 -> 快照页。这里只读，修改仍走设置/编辑器/资源管理器。
 */
import { el } from '../../system/sdk/dom.js';
import { env, fmtBytes, fmtTime } from '../../system/sdk/env.js';
import { vfs } from '../../system/sdk/fs.js';
import { icon } from '../../system/sdk/icons.js';
import { clipboard } from '../../system/sdk/clipboard.js';
import { registry } from '../../system/sdk/apps.js';
import { settings } from '../../system/sdk/settings.js';
import { listSnapshots, snapshot } from '../../system/sdk/backup.js';
import { indexStats } from '../../system/sdk/fsindex.js';
import { notify } from '../../system/sdk/notify.js';
import { useStyle } from '../../system/sdk/style.js';

useStyle(import.meta.url);

const TABS = [['overview', '概览'], ['nodes', '节点'], ['settings', '设置 JSON'], ['snapshots', '快照']];
const MAX_ROWS = 300;

export default {
  ai,
  id: 'storage',
  title: '存储检查器',
  width: 920, height: 600,

  async setup(ctx) {
    const { win } = ctx;
    win.body.classList.add('app-storage');
    let tab = 'overview';
    let query = '';
    let kind = '';
    let selectedNode = null;
    let rows = [];
    let snaps = [];
    let timer = null;

    const tabsEl = el('div', { class: 'seg st-tabs' });
    const content = el('div', { class: 'st-content' });
    win.body.append(
      el('div', { class: 'st-head' },
        tabsEl,
        el('span', { class: 'grow' }),
        el('span', { class: 'hint st-path', text: '/ · IndexedDB + OPFS' }),
        el('button', { class: 'btn sm', html: icon('refresh', 13) + ' 刷新', onclick: () => reload() }),
      ),
      content,
    );

    function renderTabs() {
      tabsEl.innerHTML = '';
      for (const [id, label] of TABS) {
        tabsEl.append(el('button', {
          class: 'seg-btn' + (tab === id ? ' on' : ''), text: label,
          onclick: () => { tab = id; render(); },
        }));
      }
    }

    async function load() {
      rows = [...vfs.nodes.values()]
        .map(node => ({ node, path: vfs.pathOf(node) }))
        .sort((a, b) => a.path.localeCompare(b.path));
      snaps = await listSnapshots().catch(() => []);
    }

    async function reload() {
      await load();
      render();
    }

    function render() {
      renderTabs();
      content.innerHTML = '';
      if (tab === 'overview') renderOverview();
      else if (tab === 'nodes') renderNodes();
      else if (tab === 'settings') renderSettings();
      else renderSnapshots();
    }

    /* ---------------- 概览 ---------------- */
    function renderOverview() {
      const u = vfs.usageStats('/');
      const idx = indexStats();
      const quota = el('span', { class: 'hint', text: '配额统计中…' });
      env.storage().then(s => {
        quota.textContent = s.quota ? `已用 ${fmtBytes(s.usage || 0)} / 可用 ${fmtBytes(s.quota)}` : '配额未知';
      });
      content.append(
        el('div', { class: 'st-cards' },
          statCard('文件', String(u.files), '普通文件节点'),
          statCard('目录', String(u.dirs), '系统 + 用户目录'),
          statCard('占用', fmtBytes(u.bytes), u.largeFiles ? `OPFS 大文件 ${u.largeFiles} 个 / ${fmtBytes(u.largeBytes)}` : 'IndexedDB 存储'),
          statCard('快照', String(snaps.length), '/system/backups'),
        ),
        el('div', { class: 'st-panel' },
          el('div', { class: 'st-panel-head' },
            el('span', { text: '全文索引' }),
            el('button', {
              class: 'btn sm ghost', text: '立即预热',
              onclick: async () => {
                const { warmIndex } = await import('../../system/sdk/fsindex.js');
                const n = warmIndex();
                notify.push({ title: '索引已预热', body: `已索引 ${n} 个文本文件`, icon: 'search', source: '存储检查器' });
                render();
              },
            })),
          el('div', { class: 'st-kv' },
            kvRow('索引文件', String(idx.files)),
            kvRow('正文缓存', String(idx.cached)),
            kvRow('状态', idx.dirty ? '待重建（下次搜索或预热时重建）' : '已建立'),
          ),
        ),
        el('div', { class: 'st-panel' },
          el('div', { class: 'st-panel-head' }, el('span', { text: '常用位置' }), quota),
          el('div', { class: 'st-links' },
            linkBtn('设置 JSON', 'file-text', () => registry.launch('editor', { path: '/system/settings.json' })),
            linkBtn('用户数据', 'users', () => registry.launch('explorer', { path: '/home' })),
            linkBtn('应用目录 /apps', 'folder', () => registry.launch('explorer', { path: '/apps' })),
            linkBtn('快照目录', 'history', () => registry.launch('explorer', { path: '/system/backups' })),
            linkBtn('本机挂载 /mnt', 'disk', () => registry.launch('explorer', { path: '/mnt' })),
          ),
        ),
      );
    }

    /* ---------------- 节点 ---------------- */
    function renderNodes() {
      const search = el('input', {
        class: 'input st-search', placeholder: '按路径 / 名称 / id / MIME 过滤', value: query,
        oninput: e => { query = e.target.value; paintRows(); },
      });
      const kindSel = el('select', {
        class: 'input', onchange: e => { kind = e.target.value; paintRows(); },
      }, opt('', '全部节点'), opt('file', '文件'), opt('dir', '目录'), opt('hidden', '隐藏节点'));
      kindSel.value = kind;
      const countEl = el('span', { class: 'hint st-count' });
      const tableWrap = el('div', { class: 'st-tablewrap' });
      const detail = el('pre', {
        class: 'st-json st-detail',
        text: selectedNode ? nodeJson(selectedNode) : '点击节点查看原始字段（content 已截断）',
      });
      content.append(
        el('div', { class: 'st-toolbar' }, search, kindSel, countEl),
        el('div', { class: 'st-split' }, tableWrap, detail),
      );

      function filtered() {
        const q = query.trim().toLowerCase();
        return rows.filter(({ node, path }) => {
          if (kind === 'file' && node.type !== 'file') return false;
          if (kind === 'dir' && node.type !== 'dir') return false;
          if (kind === 'hidden' && !node.hidden) return false;
          if (!q) return true;
          return path.toLowerCase().includes(q)
            || String(node.id).toLowerCase().includes(q)
            || String(node.mime || '').toLowerCase().includes(q);
        });
      }

      function paintRows() {
        const list = filtered();
        countEl.textContent = `${list.length} 个节点${list.length > MAX_ROWS ? `（仅显示前 ${MAX_ROWS} 个）` : ''}`;
        tableWrap.innerHTML = '';
        const tbody = el('tbody');
        for (const r of list.slice(0, MAX_ROWS)) {
          const tr = el('tr', { class: r.node === selectedNode ? 'on' : '' },
            el('td', { class: 'mono', text: r.path, title: r.path }),
            el('td', { text: r.node.type === 'dir' ? '目录' : '文件' }),
            el('td', { class: 'num', text: r.node.type === 'file' ? fmtBytes(r.node.size || 0) : '—' }),
            el('td', { text: r.node.modified ? fmtTime(r.node.modified) : '—' }),
          );
          tr.addEventListener('click', () => {
            selectedNode = r.node;
            detail.textContent = nodeJson(r.node);
            paintRows();
          });
          tbody.append(tr);
        }
        tableWrap.append(el('table', { class: 'table st-table' },
          el('thead', {}, el('tr', {},
            el('th', { text: '路径' }), el('th', { text: '类型' }), el('th', { class: 'num', text: '大小' }),
            el('th', { text: '修改时间' }))),
          tbody,
        ));
        if (!list.length) tableWrap.append(el('div', { class: 'st-empty hint', text: '没有匹配的节点' }));
      }
      paintRows();
    }

    /* ---------------- 设置 JSON ---------------- */
    function renderSettings() {
      const json = JSON.stringify(settings.all(), null, 2);
      content.append(
        el('div', { class: 'st-toolbar' },
          el('span', { class: 'hint', text: '/system/settings.json · 当前内存中的生效值' }),
          el('span', { class: 'grow' }),
          el('button', { class: 'btn sm', text: '复制 JSON', onclick: () => copyText(json, '设置 JSON 已复制') }),
        ),
        el('pre', { class: 'st-json', text: json }),
      );
    }

    /* ---------------- 快照 ---------------- */
    function renderSnapshots() {
      content.append(
        el('div', { class: 'st-toolbar' },
          el('span', { class: 'hint', text: `共 ${snaps.length} 份快照 · 自动滚动保留最近若干份` }),
          el('span', { class: 'grow' }),
          el('button', { class: 'btn sm primary', text: '立即快照', onclick: makeSnapshot }),
          el('button', { class: 'btn sm', text: '打开目录', onclick: () => registry.launch('explorer', { path: '/system/backups' }) }),
        ),
      );
      if (!snaps.length) {
        content.append(el('div', { class: 'st-empty hint', text: '暂无快照。启动 10 秒后会自动生成，也可以点「立即快照」。' }));
        return;
      }
      const list = el('div', { class: 'st-snaps' });
      for (const s of snaps) {
        const node = vfs.stat(s.file);
        list.append(el('div', { class: 'st-snap' },
          el('span', { class: 'st-snap-name mono', text: s.name, title: s.file }),
          el('span', { class: 'hint', text: s.time ? fmtTime(s.time.getTime()) : '' }),
          el('span', { class: 'grow' }),
          el('span', { class: 'hint', text: node ? fmtBytes(node.size || 0) : '' }),
          el('button', { class: 'btn sm ghost', text: '查看', onclick: () => registry.launch('editor', { path: s.file }) }),
        ));
      }
      content.append(list);
    }

    async function makeSnapshot() {
      const file = await snapshot();
      if (!file) {
        notify.push({ title: '快照失败', body: '请查看控制台日志', icon: 'alert', source: '存储检查器' });
        return;
      }
      await load();
      render();
      notify.push({ title: '快照完成', body: file, icon: 'history', source: '存储检查器' });
    }

    function statCard(t, v, d) {
      return el('div', { class: 'st-card' },
        el('div', { class: 'st-card-v', text: v }),
        el('div', { class: 'st-card-t', text: t }),
        el('div', { class: 'st-card-d hint', text: d }));
    }
    function kvRow(k, v) {
      return el('div', { class: 'st-kv-row' },
        el('span', { class: 'st-kv-k', text: k }),
        el('span', { class: 'mono', text: v }));
    }
    function linkBtn(label, ic, action) {
      return el('button', { class: 'btn sm', html: `${icon(ic, 14)} <span>${label}</span>`, onclick: action });
    }
    function opt(value, label) { return el('option', { value, text: label }); }
    function nodeJson(node) {
      const copy = { ...node };
      if (typeof copy.content === 'string' && copy.content.length > 2000) {
        copy.content = copy.content.slice(0, 2000) + `… (共 ${node.content.length} 字符)`;
      }
      try { return JSON.stringify(copy, null, 2); } catch { return String(copy); }
    }
    async function copyText(text, label) {
      const ok = await clipboard.writeText(text);
      notify.push({
        title: ok ? '已复制' : '复制失败', body: label,
        icon: 'clipboard', source: '存储检查器',
      });
    }

    /* VFS/设置变化时刷新当前只读视图（防抖合并连续写入） */
    function scheduleReload() {
      if (tab === 'settings') return;
      clearTimeout(timer);
      timer = setTimeout(async () => { await load(); render(); }, 200);
    }
    ctx.ipc.on('sys/vfs-change', scheduleReload);
    ctx.ipc.on('sys/settings', () => { if (tab === 'settings') render(); });

    await load();
    render();
    return { destroy() { clearTimeout(timer); } };
  },
};
