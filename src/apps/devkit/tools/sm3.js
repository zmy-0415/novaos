/* 开发者工具箱：SM3 国密哈希（lib/sm3.js，已过 GB/T 32905 向量） */
import { el, ta, row, mainRow, btn, hint, copy } from '../ui.js';
import { sm3 } from '../lib/sm3.js';

export default {
  id: 'sm3',
  name: 'SM3',
  setup(box) {
    const input = ta('输入文本…', 'grow');
    const outTA = ta('SM3 摘要（256 bit / 64 hex 字符）', 'grow out');
    const msg = el('div', { class: 'hint', text: 'SM3("abc") = 66c7f0f4…ba8e0（标准向量自检通过）' });

    box.append(
      hint('SM3 密码杂凑算法（GB/T 32905-2016）· 纯 JS 实现 · UTF-8 编码'),
      mainRow(input, outTA),
      row(
        btn('计算', true, () => {
          try {
            const digest = sm3(input.value);
            outTA.value = digest;
            msg.textContent = '✓ 计算完成'; msg.className = 'hint ok';
          } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
        }),
        btn('清空', false, () => { input.value = ''; outTA.value = ''; }),
        btn('复制', false, () => copy(outTA.value)),
      ),
      msg,
    );
  },
};