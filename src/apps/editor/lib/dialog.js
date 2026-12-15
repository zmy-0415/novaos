/* 编辑器共用对话框：未保存修改的 取消 / 放弃 / 保存 三选一 */
import { el } from '../../../system/sdk/dom.js';
import { modal } from '../../../system/sdk/modal.js';

export function askUnsaved(title, message) {
  return new Promise(resolve => {
    modal.open((card, close) => {
      card.append(
        el('h3', { text: title }),
        el('div', { class: 'modal-msg', text: message }),
        el('div', { class: 'modal-btns' },
          el('button', { class: 'btn', text: '取消', onclick: () => close('cancel') }),
          el('button', { class: 'btn danger', text: '放弃修改', onclick: () => close('discard') }),
          el('button', { class: 'btn primary', text: '保存', onclick: () => close('save') })),
      );
    }).then(v => resolve(v || 'cancel'));
  });
}
