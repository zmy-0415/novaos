/* 开发者工具箱：ARM/HEX（机器码字 ↔ 字节序列） */
import { el, inp, row, btn, hint, copy, seg } from '../ui.js';
import { wordToBytes, bytesToWord, wordToBin, wordFields } from '../lib/g2_armhex.js';

export default {
  id: 'armhex',
  name: 'ARM/HEX',
  setup(box, ctx) {
    const initial = ctx.args?.tab === 'h2a' ? 'h2a' : 'a2h';
    const modeSeg = seg([['a2h', 'ARM → HEX/字节'], ['h2a', 'HEX/字节 → ARM']], initial, () => render());
    const endianSeg = seg([['le', '小端 LE'], ['be', '大端 BE']], 'le', () => render());
    const wordIn = inp({ placeholder: 'E59F0000', value: 'E59F0000', class: 'mono grow' });
    const outPre = el('pre', { class: 'dev-out-pre', text: '' });
    const msg = el('div', { class: 'hint', text: '' });

    const render = () => {
      try {
        const v = wordIn.value.trim();
        if (modeSeg.value === 'a2h') {
          const le = wordToBytes(v, 'le');
          const be = wordToBytes(v, 'be');
          const f = wordFields(v);
          outPre.textContent =
            `二进制：${wordToBin(v)}\n` +
            `小端字节序列：${le.map(b => '0x' + b.toString(16).padStart(2, '0')).join(' ')}\n` +
            `大端字节序列：${be.map(b => '0x' + b.toString(16).padStart(2, '0')).join(' ')}\n\n` +
            `字段拆解（ARM 数据处理指令通用布局）：\n` +
            `  word      = ${f.word}\n` +
            `  bits[31:25] = ${f.bits31_25}\n` +
            `  bits[24:20] = ${f.bits24_20}\n` +
            `  bits[19:15] = ${f.bits19_15}\n` +
            `  bits[11:10] = ${f.bits11_10}\n` +
            `  bits[9:4]   = ${f.bits9_4}\n` +
            `  bits[3:0]   = ${f.bits3_0}`;
        } else {
          const word = bytesToWord(v, endianSeg.value);
          outPre.textContent =
            `32 位字（${endianSeg.value === 'le' ? '小端' : '大端'}解读）：0x${word}\n` +
            `二进制：${wordToBin(word)}`;
        }
        msg.textContent = ''; msg.className = 'hint';
      } catch (e) {
        msg.textContent = '⚠ ' + e.message; msg.className = 'hint err';
      }
    };

    box.append(
      hint('ARM 机器码字与字节序列互转 · 32 位字（8 个 hex 字符）· LE/BE 端序'),
      row(modeSeg.el, endianSeg.el),
      row(wordIn, btn('转换', true, render), btn('复制结果', false, () => copy(outPre.textContent))),
      outPre,
      msg,
    );
    render();
  },
};