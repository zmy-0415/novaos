/* 开发者工具箱：Unicode 编码/解码（\uXXXX 互转 + 码点查询） */
import { el, ta, row, mainRow, btn, hint, copy, check } from '../ui.js';

export default {
  id: 'unicode',
  name: 'Unicode',
  setup(box, ctx) {
    const tab = ctx.args?.tab === 'dec' ? 'dec' : 'enc';
    const input = ta('输入文本', 'grow');
    const out = ta('结果', 'grow out');
    let allAscii = false;   // 是否把 ASCII 也转义
    const allBox = check('ASCII 也转义', false, v => { allAscii = v; doTab(); });

    const enc = (s) => {
      let r = '';
      for (const ch of s) {
        const cp = ch.codePointAt(0);
        const need = cp > 0x7f || allAscii;
        if (need) {
          if (cp > 0xffff) {
            /* 非 BMP：编码为 UTF-16 代理对 \uD800 系 + \uDC00 系 */
            const v = cp - 0x10000;
            r += '\\u' + (0xd800 + (v >> 10)).toString(16).padStart(4, '0');
            r += '\\u' + (0xdc00 + (v & 0x3ff)).toString(16).padStart(4, '0');
          } else {
            r += '\\u' + cp.toString(16).padStart(4, '0');
          }
        } else r += ch;
      }
      return r;
    };
    const dec = (s) => {
      try {
        return s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCodePoint(parseInt(h, 16)));
      } catch (e) { return '⚠ ' + e.message; }
    };
    const codepoints = (s) => [...s].map(ch => {
      const cp = ch.codePointAt(0);
      return `U+${cp.toString(16).toUpperCase().padStart(4, '0')}  ${cp}  ${JSON.stringify(ch)}`;
    }).join('\n');

    const doTab = () => {
      if (tab === 'dec') out.value = dec(input.value);
      else out.value = enc(input.value) + '\n\n— 码点明细 —\n' + codepoints(input.value.slice(0, 64));
    };

    box.append(
      row(
        btn('编码 \\uXXXX', tab === 'enc', () => { tab = 'enc'; doTab(); }),
        btn('解码 \\uXXXX', tab === 'dec', () => { tab = 'dec'; doTab(); }),
        allBox,
        btn('复制结果', false, () => copy(out.value)),
      ),
      mainRow(input, out),
    );
    input.value = '你好 NovaOS';
    doTab();
  },
};