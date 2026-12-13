/* 开发者工具箱：UUID 生成器 */
import { el, ta, row, mainRow, btn, hint, copy } from '../ui.js';

function fallbackUuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

export default {
  id: 'uuid',
  name: 'UUID',
  setup(box) {
    const count = el('input', { type: 'number', min: '1', max: '50', value: '5', class: 'dev-input', style: { width: '72px' } });
    const out = ta('点击「生成」…', 'grow out');
    const gen = () => {
      const n = Math.min(50, Math.max(1, Number(count.value) || 1));
      const list = [];
      for (let i = 0; i < n; i++) list.push(globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : fallbackUuid());
      out.value = list.join('\n');
    };
    box.append(
      hint('UUID 生成器 · RFC 4122 v4（crypto.randomUUID）'),
      row(el('span', { class: 'hint', text: '数量' }), count, btn('生成', true, gen), btn('复制全部', false, () => copy(out.value))),
      mainRow(out),
    );
    gen();
  },
};