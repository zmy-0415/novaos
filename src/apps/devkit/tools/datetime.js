/* 开发者工具箱：时间日期 —— 实时时钟 + 日期多格式转换 */
import { el, ta, inp, btn, head, hint, copy, outTA, row } from '../ui.js';
import { formatDate, parseDateText, WEEKDAYS, pad2 } from '../lib/g1_datetime.js';

export default {
  id: 'datetime',
  name: '时间日期',
  setup(box) {
    box.append(head('时间日期', '实时时钟；输入日期文本 → 多格式输出'));

    const err = hint('', 'err');
    const guard = (fn) => () => {
      try { err.textContent = ''; fn(); }
      catch (e) { err.textContent = String((e && e.message) || e); err.className = 'hint err'; }
    };

    /* 实时时钟 */
    const clock = el('div', { class: 'dev-out-pre', style: { fontSize: '15px', textAlign: 'center', minHeight: '40px' } });
    const tick = () => {
      const d = new Date();
      clock.textContent = formatDate(d, 'YYYY-mm-dd HH:i:s') + '  ' + WEEKDAYS[d.getDay()];
    };
    tick();
    const timer = setInterval(tick, 1000);

    /* 输入区 */
    const textInp = inp({ placeholder: '日期文本，如 2024-05-01 13:05:09 或 2024/5/1' });
    const localInp = inp({ type: 'datetime-local' });
    const patternInp = inp({ value: 'YYYY-mm-dd HH:i:s', placeholder: 'pattern 记号 Y m d H i s' });
    box.append(row(
      el('span', { text: '日期文本', style: { alignSelf: 'center', fontSize: '12px' } }), textInp,
    ));
    box.append(row(
      el('span', { text: '选择器', style: { alignSelf: 'center', fontSize: '12px' } }), localInp,
      btn('现在', false, guard(() => {
        const d = new Date();
        const v = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
        localInp.value = v;
        textInp.value = formatDate(d, 'YYYY-mm-dd HH:i:s');
        render();
      })),
    ));
    box.append(row(
      el('span', { text: 'Pattern', style: { alignSelf: 'center', fontSize: '12px' } }), patternInp,
    ));

    /* 输出 */
    const out = outTA('结果');
    out.readOnly = true;
    box.append(out);
    box.append(row(btn('复制结果', true, guard(() => copy(out.value))), err));

    function localIso(d) {
      const off = -d.getTimezoneOffset();
      const sign = off < 0 ? '-' : '+';
      const a = Math.abs(off);
      return formatDate(d, 'YYYY-mm-dd') + 'T' + formatDate(d, 'HH:i:s') + sign + pad2(Math.floor(a / 60)) + ':' + pad2(a % 60);
    }

    function render() {
      const src = textInp.value.trim() || localInp.value.trim();
      if (!src) { out.value = ''; return; }
      const d = parseDateText(src);
      if (!d) {
        out.value = '';
        err.textContent = '无法解析日期：' + src;
        err.className = 'hint err';
        return;
      }
      const lines = [];
      lines.push('标准    ：' + formatDate(d, 'YYYY-mm-dd HH:i:s'));
      lines.push('ISO 8601：' + localIso(d));
      lines.push('UTC ISO ：' + d.toISOString());
      lines.push('斜杠    ：' + formatDate(d, 'YYYY/mm/dd HH:i:s'));
      lines.push('中文    ：' + d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + WEEKDAYS[d.getDay()]);
      lines.push('星期    ：' + WEEKDAYS[d.getDay()]);
      lines.push('时间戳  ：' + d.getTime() + ' ms / ' + Math.floor(d.getTime() / 1000) + ' s');
      const pat = patternInp.value.trim();
      if (pat) lines.push('Pattern ：' + formatDate(d, pat));
      out.value = lines.join('\n');
    }

    textInp.addEventListener('input', guard(render));
    localInp.addEventListener('change', guard(() => {
      if (localInp.value) textInp.value = localInp.value.replace('T', ' ');
      render();
    }));
    patternInp.addEventListener('input', guard(render));
    render();

    return { destroy() { clearInterval(timer); } };
  },
};