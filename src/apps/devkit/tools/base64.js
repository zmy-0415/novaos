/* 开发者工具箱：Base64 编解码（Unicode 安全） */
import { ta, row, mainRow, btn, hint, copy } from '../ui.js';

export default {
  id: 'base64',
  name: 'Base64',
  setup(box, ctx) {
    const tab = ctx.args?.tab === 'dec' ? 'dec' : 'enc';
    const input = ta('输入要编码/解码的文本', 'grow');
    const out = ta('结果', 'grow out');
    const err = (e) => { out.value = '⚠ ' + e.message; };
    const doEnc = () => { try { const bytes = new TextEncoder().encode(input.value); let bin = ''; for (const b of bytes) bin += String.fromCharCode(b); out.value = btoa(bin); } catch (e) { err(e); } };
    const doDec = () => { try { const bin = atob(input.value.trim()); const bytes = Uint8Array.from(bin, c => c.charCodeAt(0)); out.value = new TextDecoder().decode(bytes); } catch (e) { err(e); } };
    box.append(
      hint('Base64 编码 / 解码 · UTF-8 文本安全（中文可用）'),
      mainRow(input, out),
      row(btn('编码 →', tab === 'enc', doEnc), btn('← 解码', tab === 'dec', doDec), btn('复制结果', false, () => copy(out.value))),
    );
    if (tab === 'dec') doDec(); else doEnc();
  },
};