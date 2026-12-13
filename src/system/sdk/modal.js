/* NovaOS UI：模态对话框（替代原生 alert/confirm/prompt） */
import { el } from './dom.js';

/* 模态栈：叠加多个模态时只有最上层响应 Escape */
const modalStack = [];

function open(build) {
  return new Promise(resolve => {
    const layer = document.getElementById('modal-layer');
    let settled = false;
    const entry = {};
    const onKey = e => {
      if (e.key !== 'Escape') return;
      if (modalStack[modalStack.length - 1] !== entry) return;   // 仅最上层响应 Esc
      e.preventDefault();
      e.stopPropagation();
      close(null);
    };
    const close = (val) => {
      if (settled) return;
      settled = true;
      const i = modalStack.indexOf(entry);
      if (i >= 0) modalStack.splice(i, 1);
      mask.remove();
      window.removeEventListener('keydown', onKey, true);
      resolve(val);
    };
    entry.close = close;
    const mask = el('div', { class: 'modal-mask' });
    const card = el('div', { class: 'modal' });
    mask.append(card);
    build(card, close);
    mask.addEventListener('pointerdown', e => { if (e.target === mask) close(null); });
    window.addEventListener('keydown', onKey, true);
    modalStack.push(entry);
    layer.append(mask);
    setTimeout(() => (card.querySelector('input, button:not(.btn[disabled])') || card).focus(), 40);
  });
}

export const modal = {
  open,
  alert({ title = '提示', message = '', okText = '确定', icon: ic = null } = {}) {
    return open((card, close) => {
      card.append(
        el('h3', { text: title }),
        el('div', { class: 'modal-msg', text: message }),
        el('div', { class: 'modal-btns' },
          el('button', { class: 'btn primary', text: okText, onclick: () => close(true) })),
      );
    });
  },
  confirm({ title = '确认', message = '', okText = '确定', cancelText = '取消', danger = false } = {}) {
    return open((card, close) => {
      card.append(
        el('h3', { text: title }),
        el('div', { class: 'modal-msg', text: message }),
        el('div', { class: 'modal-btns' },
          el('button', { class: 'btn', text: cancelText, onclick: () => close(false) }),
          el('button', { class: `btn ${danger ? 'danger' : 'primary'}`, text: okText, onclick: () => close(true) })),
      );
    });
  },
  prompt({ title = '输入', label = '', value = '', placeholder = '', okText = '确定', required = true, password = false }) {
    return open((card, close) => {
      const input = el('input', { class: 'input', value, placeholder, style: { width: '100%' }, type: password ? 'password' : 'text' });
      const submit = () => {
        const v = input.value;
        if (required && !v.trim()) { input.classList.add('shake'); setTimeout(() => input.classList.remove('shake'), 400); return; }
        close(password ? v : v.trim());   // 密码保留原样，普通输入去首尾空白
      };
      input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
      card.append(
        el('h3', { text: title }),
        el('div', { class: 'field', style: { margin: '12px 0 18px' } }, el('label', { text: label }), input),
        el('div', { class: 'modal-btns' },
          el('button', { class: 'btn', text: '取消', onclick: () => close(null) }),
          el('button', { class: 'btn primary', text: okText, onclick: submit })),
      );
    });
  },
};
