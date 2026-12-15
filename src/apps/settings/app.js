import ai from './ai.js';
/* NovaOS 应用：设置 —— 左侧导航 + 分区路由
 *
 * 六个分区各自独立成页（pages/<id>.js），页面契约 { id, title, render(ctx) }：
 *   ctx = { win, args, pane, ipc, rerender(), track(off) }
 * 本文件只负责窗口骨架、导航选中态与「换页时统一退订」。
 */
import { el } from '../../system/sdk/dom.js';
import { icon } from '../../system/sdk/icons.js';
import { useStyle } from '../../system/sdk/style.js';

import pagePersonal from './pages/personal.js';
import pageApps from './pages/apps.js';
import pageAI from './pages/ai.js';
import pageSystem from './pages/system.js';
import pageUsers from './pages/users.js';
import pageSound from './pages/sound.js';

useStyle(import.meta.url);

/* 导航栏（顺序即显示顺序；id 同时用于深链 section 参数） */
const SECTIONS = [
  ['personal', '个性化', 'image'],
  ['apps', '应用管理', 'grid'],
  ['ai', 'AI 服务', 'sparkle'],
  ['system', '系统', 'monitor'],
  ['users', '用户', 'users'],
  ['sound', '声音', 'volume'],
];
const PAGES = {
  personal: pagePersonal, apps: pageApps, ai: pageAI,
  system: pageSystem, users: pageUsers, sound: pageSound,
};

/* 深链别名：开始菜单/桌面可指定 section 直达某页 */
const SECTION_ALIAS = { account: 'users', personalize: 'personal', display: 'system' };

export default {
  ai,
  id: 'settings',
  title: '设置',
  width: 820, height: 560,

  setup(ctx) {
    const { win, args } = ctx;
    const nav = el('div', { class: 'set-nav' });
    const pane = el('div', { class: 'set-pane' });
    win.body.classList.add('app-settings');
    win.body.append(el('div', { class: 'set-main' }, nav, pane));

    let current = 'personal';
    const pageOffs = [];   // 各分区页注册的订阅，重渲染/关闭时统一退订

    const wantSection = SECTION_ALIAS[args?.section] || args?.section;
    if (wantSection && SECTIONS.some(([id]) => id === wantSection)) current = wantSection;

    /* 分区页上下文：页面只拿到容器、重渲染与订阅登记，不碰窗口结构 */
    const pageCtx = {
      win, args,
      pane,
      ipc: ctx.ipc,
      rerender: () => render(),
      track: (off) => { if (typeof off === 'function') pageOffs.push(off); },
    };

    function render() {
      for (const off of pageOffs.splice(0)) { try { off(); } catch { /* 忽略 */ } }
      nav.innerHTML = '';
      pane.innerHTML = '';
      for (const [id, name, ic] of SECTIONS) {
        nav.append(el('button', {
          class: 'set-nav-item' + (id === current ? ' on' : ''),
          onclick: () => { current = id; render(); },
        }, el('span', { html: icon(ic, 15) }), name));
      }
      PAGES[current]?.render(pageCtx);
    }

    render();
    return {
      destroy() {
        for (const off of pageOffs.splice(0)) { try { off(); } catch { /* 忽略 */ } }
      },
    };
  },
};
