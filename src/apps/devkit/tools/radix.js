/* 开发者工具箱：进制转换（BigInt，2-36 进制） */
import { el, inp, sel, btn, head, hint, copy, outTA, row } from '../ui.js';

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
const RADIXES = [2, 8, 10, 16, 32, 36];

const RADIX_OPTIONS = [];
for (let r = 2; r <= 36; r++) RADIX_OPTIONS.push([String(r), r + ' 进制']);

export default {
  id: 'radix',
  name: '进制转换',
  setup(box) {
    box.append(head('进制转换', '输入任意 2-36 进制数 → 全进制对照表（BigInt 精确）'));

    const err = hint('', 'err');
    const guard = (fn) => () => {
      try { err.textContent = ''; fn(); }
      catch (e) { err.textContent = String((e && e.message) || e); err.className = 'hint err'; }
    };

    const input = inp({ placeholder: '如 1010、ff、-1z…' });
    const radixSel = sel(RADIX_OPTIONS, { value: '10' });
    box.append(row(input, radixSel, btn('转换', true, guard(convert)), btn('复制', false, guard(() => copy(out.value)))));

    const out = outTA('结果');
    out.readOnly = true;
    box.append(out, err);

    function convert() {
      const raw = String(input.value || '').trim();
      if (!raw) { out.value = ''; return; }
      const radix = parseInt(radixSel.value, 10);
      const body = raw.charAt(0) === '-' ? raw.slice(1) : raw;
      if (!body) throw new Error('缺少数字部分');
      const lower = body.toLowerCase();
      for (const ch of lower) {
        const idx = DIGITS.indexOf(ch);
        if (idx < 0 || idx >= radix) {
          throw new Error('字符 "' + ch + '" 不是 ' + radix + ' 进制的合法数字');
        }
      }
      let value;
      try { value = BigInt(raw); } catch (e) { throw new Error('无法解析：' + raw); }
      if (value === 0n) {
        out.value = '0（所有进制下均为 0）';
        return;
      }
      const lines = [];
      for (const r of RADIXES) {
        lines.push((' ' + r).slice(-2) + ' 进制（' + (r === 10 ? '十进制' : r === 16 ? '十六进制' : r === 8 ? '八进制' : r === 2 ? '二进制' : 'base' + r) + '）：' + value.toString(r));
      }
      out.value = lines.join('\n');
    }

    return undefined;
  },
};