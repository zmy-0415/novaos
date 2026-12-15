import ai from './ai.js';
/* NovaOS 应用：关于 NovaOS —— 英雄区 / 系统统计 / 规格表 */
import { el } from '../../system/sdk/dom.js';
import { env, fmtBytes, fmtDuration } from '../../system/sdk/env.js';
import { vfs } from '../../system/sdk/fs.js';
import { appIcon, icon } from '../../system/sdk/icons.js';
import { modal } from '../../system/sdk/modal.js';
import { notify } from '../../system/sdk/notify.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';








useStyle(import.meta.url);

export default {
  ai,
  id: 'about',
  title: '关于 NovaOS',
  width: 560, height: 600,
  resizable: false,

  setup(ctx) {
    const { win } = ctx;
    const usage = vfs.usageStats('/');

    win.body.classList.add('app-about');
    win.body.append(el('div', { class: 'ab-wrap' },
      el('div', { class: 'ab-hero' },
        el('div', { class: 'ab-logo', html: appIcon('about', 84) }),
        el('h2', { class: 'ab-title' }, el('span', { class: 'ab-nova' }, 'Nova'), 'OS'),
        el('div', { class: 'ab-verline' },
          el('span', { class: 'chip accent', text: 'v2.0.0' }),
          el('span', { class: 'chip', text: '零依赖 · 原生 JavaScript' }, ),
          el('span', { class: 'chip', text: '本地运行 · 不上传数据' }),
        ),
      ),
      el('div', { class: 'ab-stats' },
        statCard(fmtBytes(usage.bytes), '虚拟磁盘占用', `${usage.files} 个文件`),
        statCard(fmtDuration(env.uptimeMs()), '本次运行', '自开机起计'),
        statCard(String(env.cores), '逻辑核心', env.browser || '浏览器'),
      ),
      el('div', { class: 'ab-specs' },
        specRow('内核', 'nova-kernel 1.0（虚拟 VFS · IPC · 进程管理）'),
        specRow('运行环境', env.browser || '-'),
        specRow('分辨率', `${env.screen().w} × ${env.screen().h} @${env.screen().dpr}x`),
        specRow('存储', 'IndexedDB + OPFS（大文件）'),
        specRow('当前用户', users.currentUser()?.name || '-'),
      ),
      el('div', { class: 'ab-btns' },
        el('button', { class: 'btn primary', html: icon('sparkle', 14) + ' 检查更新', onclick: checkUpdate }),
        el('button', { class: 'btn', html: icon('file-text', 14) + ' 使用指南', onclick: openGuide }),
        el('button', { class: 'btn ghost', text: '开源许可', onclick: () => modal.alert({ title: '开源许可', message: 'NovaOS 以 MIT 许可证发布。\n本系统完全运行于浏览器本地环境，不上传任何数据。' }) }),
      ),
      el('p', { class: 'hint ab-foot', text: '浏览器就是它的硬件 · 反馈问题请修改 src/apps/about 或联系作者' }),
    ));

    function statCard(v, t, d) {
      return el('div', { class: 'ab-stat' },
        el('div', { class: 'ab-stat-v', text: v }),
        el('div', { class: 'ab-stat-t', text: t }),
        el('div', { class: 'ab-stat-d hint', text: d }));
    }
    function specRow(k, v) {
      return el('div', { class: 'ab-row' }, el('span', { class: 'ab-key', text: k }), el('span', { text: v }));
    }
    async function checkUpdate() {
      notify.push({ title: 'NovaOS 更新', body: '你正在使用最新版本（1.0.0）', icon: 'about', source: '关于' });
    }
    async function openGuide() {
      /* 与 seed.js 种子文件名保持一致（早期版本叫"新手指南.md"，已改名） */
      import('../../system/sdk/index.js').then(m => m.registry.launch('editor', { path: `${users.homeOf()}/文档/NovaOS 指南.md` }));
    }

    return { destroy() {} };
  },
};
