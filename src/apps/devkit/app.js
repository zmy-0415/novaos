import ai from './ai.js';
/* NovaOS 应用：开发者工具箱 —— 分类工具调色板 + 工具工作区（零依赖）
 * 工具实现见 tools/<id>.js（UI）与 lib/<name>.js（纯算法，node 可测）。
 */
import { el } from '../../system/sdk/dom.js';
import { settings } from '../../system/sdk/settings.js';
import { useStyle } from '../../system/sdk/style.js';


import { ENTRIES, CATS, toolById } from './tools/index.js';

useStyle(import.meta.url);

const RECENT_KEY = 'devkitRecent';
const RECENT_MAX = 10;

export default {
  ai,
  id: 'devkit',
  title: '开发者工具箱',
  width: 1080, height: 680,
  resizable: true,

  setup(ctx) {
    const { win, args } = ctx;
    const paletteEl = el('div', { class: 'dev-palette' });
    const paneEl = el('div', { class: 'dev-pane' });
    let cleanup = null;

    const search = el('input', { class: 'dev-input dev-psearch', placeholder: '搜索工具…', spellcheck: false });
    paletteEl.append(search);

    const renderPalette = () => {
      for (const n of paletteEl.querySelectorAll('.dev-pgroup')) n.remove();
      const q = search.value.trim().toLowerCase();
      const groups = [];

      /* 最近使用（未搜索时显示） */
      const recents = (settings.get(RECENT_KEY, []) || []).filter(id => toolById(id));
      if (!q && recents.length) {
        groups.push(['最近使用', recents.map(id => {
          const e = ENTRIES.find(x => x.tool === id);
          return { label: e?.label || toolById(id).name, tool: id, tab: e?.tab };
        })]);
      }
      for (const cat of CATS) {
        const items = ENTRIES.filter(e => {
          if (e.cat !== cat) return false;
          if (!q) return true;
          const tn = toolById(e.tool)?.name || '';
          return e.label.toLowerCase().includes(q) || tn.toLowerCase().includes(q);
        });
        if (items.length) groups.push([cat, items]);
      }

      for (const [title, items] of groups) {
        const sec = el('div', { class: 'dev-pgroup' });
        sec.append(el('div', { class: 'dev-pgroup-title', text: title }));
        const chips = el('div', { class: 'dev-pchips' });
        for (const it of items) {
          chips.append(el('button', {
            class: 'dev-chip', text: it.label, dataset: { tool: it.tool },
            onclick: () => show(it.tool, it.tab),
          }));
        }
        sec.append(chips);
        paletteEl.append(sec);
      }
    };

    const show = (id, tab) => {
      const tool = toolById(id);
      if (!tool) return;
      for (const c of paletteEl.querySelectorAll('.dev-chip')) c.classList.toggle('on', c.dataset.tool === id);
      paneEl.innerHTML = '';
      if (cleanup) { try { cleanup(); } catch { } cleanup = null; }

      /* 最近使用记账 */
      const rec = (settings.get(RECENT_KEY, []) || []).filter(x => x !== id);
      rec.unshift(id);
      settings.set(RECENT_KEY, rec.slice(0, RECENT_MAX));

      const box = el('div', { class: 'dev-tool' });
      paneEl.append(box);
      const r = tool.setup(box, { args: { ...args, tool: id, tab } });
      if (typeof r === 'function') cleanup = r;
      else if (r && typeof r.destroy === 'function') cleanup = () => r.destroy();
      renderPalette();
    };

    search.addEventListener('input', renderPalette);

    win.body.classList.add('app-devkit');
    win.body.append(el('div', { class: 'dev-layout' }, paletteEl, paneEl));

    win.setTitle('开发者工具箱');
    show(ENTRIES.some(e => e.tool === args?.tool) ? args.tool : 'json', args?.tab);

    return { destroy() { if (cleanup) { try { cleanup(); } catch { } } } };
  },
};