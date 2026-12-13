/* NovaOS Shell —— 用户应用权限授权对话框（复用 ui/modal） */
import { el } from '../sdk/dom.js';
import { modal } from '../sdk/modal.js';
import { appIcon, icon } from '../sdk/icons.js';
import { perms, PERMISSIONS } from '../services/perms.js';

const PERM_ICONS = {
  'vfs.read': 'folder',
  'vfs.write': 'file-text',
  'net': 'globe',
  'sound': 'bell',
  'clipboard': 'clipboard',
  'notify': 'bell',
};

export function initPermsUI() {
  perms.setUIHandler(async ({ app, requested }) => {
    const answer = await modal.open((card, close) => {
      card.append(
        el('div', { class: 'perm-head' },
          el('span', { class: 'perm-app-ic', html: appIcon(app.id, 40) }),
          el('div', {},
            el('h3', { text: `「${app.title || app.id}」申请系统权限` }),
            el('p', { class: 'hint', text: '拒绝后应用仍可启动，但只能访问您主目录内的文件。' }),
          ),
        ),
        el('div', { class: 'perm-list' },
          ...requested.map(p => {
            const meta = PERMISSIONS[p] || { label: p, desc: '' };
            return el('div', { class: 'perm-row' },
              el('span', { class: 'perm-ic', html: icon(PERM_ICONS[p] || 'bell', 16) }),
              el('div', { class: 'perm-txt' },
                el('div', { class: 'perm-name', text: meta.label }),
                el('div', { class: 'perm-desc', text: meta.desc }),
              ),
            );
          }),
        ),
        el('div', { class: 'modal-btns' },
          el('button', { class: 'btn', text: '拒绝（最小权限启动）', onclick: () => close('deny') }),
          el('button', { class: 'btn primary', text: '允许并启动', onclick: () => close('allow') }),
        ),
      );
    });
    return answer === 'allow' ? 'allow' : 'deny';
  });
}
