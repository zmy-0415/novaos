/* 设置 · 个性化 —— 主题 / 强调色 / 桌面壁纸 / 桌面图标 / 任务栏
 *
 * 页面契约：export default { id, title, render(ctx) }
 * ctx 由 app.js 提供：{ win, args, pane, ipc, rerender(), track(off) }
 */
import { el } from '../../../system/sdk/dom.js';
import { vfs } from '../../../system/sdk/fs.js';
import { settings } from '../../../system/sdk/settings.js';
import { users } from '../../../system/sdk/users.js';
import { WALLPAPERS } from '../../../system/sdk/wallpapers.js';
import { section, row, pageEl, seg } from './ui.js';

const ACCENTS = ['#4cc2ff', '#7c5cff', '#46c26e', '#e8a33d', '#e5484d', '#e359a8', '#8d9094'];

export default {
  id: 'personal',
  title: '个性化',

  render(ctx) {
    const theme = settings.get('theme', 'light');
    const align = settings.get('taskbarAlign', 'center');
    const wp = settings.get('wallpaper', 'snow');
    const cur = settings.get('customWallpaper', null);
    /** 改设置后整页重渲染（导航选中态一并刷新） */
    const pick = (key, value) => { settings.set(key, value); ctx.rerender(); };

    const themeSeg = seg([['dark', '深色'], ['light', '浅色']], theme, m => pick('theme', m));
    const alignSeg = seg([['center', '居中'], ['left', '靠左']], align, m => pick('taskbarAlign', m));

    const accentRow = el('div', { class: 'set-accents' });
    for (const c of ACCENTS) {
      accentRow.append(el('button', {
        class: 'set-accent' + (settings.get('accent', '#4cc2ff') === c ? ' on' : ''),
        style: { background: c }, title: c,
        onclick: () => pick('accent', c),
      }));
    }

    const wpGrid = el('div', { class: 'set-wall-grid' });
    for (const w of WALLPAPERS) {
      wpGrid.append(el('button', {
        class: 'set-wall' + (wp === w.id ? ' on' : ''),
        style: { background: w.css, backgroundSize: 'cover' },
        onclick: () => pick('wallpaper', w.id),
      }, el('span', { class: 'set-wall-name', text: w.name })));
    }

    const pics = vfs.search('', `${users.homeOf()}/图片`, 60)
      .filter(r => r.node.type === 'file' && ((r.node.mime || '').startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(r.node.name)))
      .slice(0, 8);
    let customGrid = null;
    if (pics.length) {
      customGrid = el('div', { class: 'set-wall-grid' });
      for (const { path: p, node } of pics) {
        /* 大文件正文在 OPFS（node.content 为空引用），经 vfs.read 取内容 */
        const btn = el('button', { class: 'set-wall', title: node.name });
        vfs.read(p).then(content => {
          btn.style.background = `url("${content}") center/cover no-repeat`;
          if (wp === 'custom' && cur === content) btn.classList.add('on');
          btn.dataset.content = content;
        }).catch(() => { });
        btn.addEventListener('click', () => {
          settings.set('customWallpaper', btn.dataset.content || node.content || '');
          settings.set('wallpaper', 'custom'); ctx.rerender();
        });
        customGrid.append(btn);
      }
    }

    ctx.pane.append(pageEl(
      section('主题'), row(el('span', { text: '显示模式' }), themeSeg),
      section('主题色'), row(el('span', { text: '强调色' }), accentRow),
      section('桌面壁纸'), wpGrid, customGrid,
      section('桌面图标'), row(el('span', { text: '打开方式' }), seg(
        [['single', '单击打开'], ['dbl', '双击打开']],
        settings.get('deskOpenMode', 'single'),
        m => pick('deskOpenMode', m))),
      section('任务栏'), row(el('span', { text: '对齐方式' }), alignSeg),
    ));
  },
};
