/* 开发者工具箱：Hex/String 转换（UTF-8） */
import { ta, btn, head, hint, copy, outTA, row } from '../ui.js';

export default {
  id: 'hexstr',
  name: 'Hex/String 转换',
  setup(box) {
    box.append(head('Hex/String 转换', '文本 ↔ UTF-8 十六进制'));

    const err = hint('', 'err');
    const guard = (fn) => () => {
      try { err.textContent = ''; fn(); }
      catch (e) { err.textContent = String((e && e.message) || e); err.className = 'hint err'; }
    };

    const input = ta('输入文本或 hex…');
    const out = outTA('结果');
    out.readOnly = true;
    box.append(input);
    box.append(row(
      btn('文本 → Hex', true, guard(toHex)),
      btn('Hex → 文本', false, guard(toText)),
      btn('交换', false, guard(() => { const v = out.value; out.value = ''; input.value = v; })),
      btn('复制结果', false, guard(() => copy(out.value))),
    ));
    box.append(out, err);

    function toHex() {
      const s = input.value;
      if (!s) { out.value = ''; return; }
      const bytes = new TextEncoder().encode(s);
      let hex = '';
      for (const b of bytes) hex += b.toString(16).padStart(2, '0');
      out.value = hex;
    }

    function toText() {
      const cleaned = input.value.replace(/\s+/g, '');
      if (!cleaned) { out.value = ''; return; }
      if (!/^[0-9a-fA-F]+$/.test(cleaned)) throw new Error('包含非法 hex 字符：' + cleaned.replace(/[0-9a-fA-F]/g, '').slice(0, 8));
      if (cleaned.length % 2 !== 0) throw new Error('hex 长度必须为偶数（当前 ' + cleaned.length + '）');
      const bytes = new Uint8Array(cleaned.length / 2);
      for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
      let text;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch (e) {
        throw new Error('非法 UTF-8 字节序列');
      }
      out.value = text;
    }

    return undefined;
  },
};