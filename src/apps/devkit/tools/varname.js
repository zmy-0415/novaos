/* 开发者工具箱：变量命名风格转换 */
import { el, inp, ta, row, mainRow, btn, hint, copy } from '../ui.js';
import { convert, guessStyle, STYLE_NAMES } from '../lib/varname.js';

const LABELS = {
  camel: 'camelCase', pascal: 'PascalCase', snake: 'snake_case', constant: 'CONSTANT_CASE',
  kebab: 'kebab-case', path: 'path/case', dot: 'dot.case', title: 'Title Case',
};

export default {
  id: 'varname',
  name: '变量名转换',
  setup(box) {
    const input = inp({ placeholder: '任意风格的变量名，如 user_name / userName / UserName', class: 'mono grow' });
    const outTA = ta('各风格结果', 'grow out');
    const msg = el('div', { class: 'hint', text: '' });

    const run = () => {
      try {
        const v = input.value;
        if (!v.trim()) throw new Error('请输入变量名');
        const guess = guessStyle(v);
        const lines = STYLE_NAMES.map(st => LABELS[st].padEnd(14) + convert(v, st));
        outTA.value = lines.join('\n');
        msg.textContent = '✓ 已转换（识别为 ' + guess + '）'; msg.className = 'hint ok';
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };

    box.append(
      hint('变量命名风格转换 · 支持 camel/Pascal/snake/CONSTANT/kebab/dot/path/Title'),
      row(input),
      mainRow(el('div', { class: 'hint', text: '（输出）' }), outTA),
      row(btn('转换', true, run), btn('复制', false, () => copy(outTA.value))),
      msg,
    );
  },
};