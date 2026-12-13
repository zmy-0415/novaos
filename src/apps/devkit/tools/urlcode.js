/* 开发者工具箱：URL 编解码 */
import { ta, row, mainRow, btn, hint, copy } from '../ui.js';

export default {
  id: 'urlcode',
  name: 'URL编码',
  setup(box, ctx) {
    const tab = ctx.args?.tab === 'dec' ? 'dec' : 'enc';
    const input = ta('输入要编码/解码的 URL 文本', 'grow');
    const out = ta('结果', 'grow out');
    const err = (e) => { out.value = '⚠ ' + e.message; };
    const doEnc = () => { try { out.value = encodeURIComponent(input.value); } catch (e) { err(e); } };
    const doDec = () => { try { out.value = decodeURIComponent(input.value.replace(/\+/g, '%20')); } catch (e) { err(e); } };
    box.append(
      hint('URL 编码 / 解码 · encodeURIComponent 语义'),
      mainRow(input, out),
      row(btn('编码 →', tab === 'enc', doEnc), btn('← 解码', tab === 'dec', doDec), btn('复制结果', false, () => copy(out.value))),
    );
    if (tab === 'dec') doDec(); else doEnc();
  },
};