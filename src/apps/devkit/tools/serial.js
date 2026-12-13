/* 开发者工具箱：序列化（对象 ↔ query string / form-urlencoded / 扁平化） */
import { ta, row, mainRow, btn, hint, copy } from '../ui.js';
import { toQueryString, toFormUrlEncoded, fromQueryString } from '../lib/g1_serial.js';

export default {
  id: 'serial',
  name: '序列化',
  setup(box) {
    const input = ta('JSON 对象，例如 {"user":{"name":"nova","age":3},"tags":["a","b"]}', 'grow');
    const out = ta('结果', 'grow out');
    const run = (fn, ok) => {
      try {
        const v = JSON.parse(input.value);
        out.value = fn(v);
        hintEl.textContent = ok; hintEl.className = 'hint ok';
      } catch (e) {
        out.value = '';
        hintEl.textContent = '⚠ ' + e.message; hintEl.className = 'hint err';
      }
    };
    const hintEl = hint('对象 → query / form；query/form → 嵌套对象（点键展开）');
    box.append(
      hintEl,
      mainRow(input, out),
      row(
        btn('→ Query String', true, v => run(() => toQueryString(v), '已序列化为 query string')),
        btn('→ Form Urlencoded', false, v => run(() => toFormUrlEncoded(v), '已序列化为 form-urlencoded')),
        btn('Query → 对象', false, () => { try { out.value = JSON.stringify(fromQueryString(input.value, false), null, 2); hintEl.textContent = '✓ 已解析'; hintEl.className = 'hint ok'; } catch (e) { hintEl.textContent = '⚠ ' + e.message; hintEl.className = 'hint err'; } }),
        btn('Form → 对象', false, () => { try { out.value = JSON.stringify(fromQueryString(input.value, true), null, 2); hintEl.textContent = '✓ 已解析（+ 视为空格）'; hintEl.className = 'hint ok'; } catch (e) { hintEl.textContent = '⚠ ' + e.message; hintEl.className = 'hint err'; } }),
        btn('复制结果', false, () => copy(out.value)),
      ),
    );
  },
};