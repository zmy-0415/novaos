/* 开发者工具箱：时间日期 - 时区转换 */
import { el, inp, sel, btn, head, hint, copy, outTA, row } from '../ui.js';
import { TIMEZONES, parseDateText, zonedTimeToInstant, tzOffsetMinutes, zoneParts, formatOffset, partsText, pad2, formatDate } from '../lib/g1_datetime.js';

const OPTIONS = [['Local', '本地（浏览器时区）']].concat(TIMEZONES.map(z => [z, z]));

export default {
  id: 'timezone',
  name: '时间日期 - 时区',
  setup(box) {
    box.append(head('时区转换', '源时区 → 目标时区；附各时区当前偏移表'));

    const err = hint('', 'err');
    const guard = (fn) => () => {
      try { err.textContent = ''; fn(); }
      catch (e) { err.textContent = String((e && e.message) || e); err.className = 'hint err'; }
    };

    const srcSel = sel(OPTIONS, { value: 'Asia/Shanghai' });
    const dstSel = sel(OPTIONS, { value: 'America/New_York' });
    const dtInp = inp({ type: 'datetime-local' });

    /* 默认填充当前本地时间 */
    const now = new Date();
    dtInp.value = now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate()) + 'T' + pad2(now.getHours()) + ':' + pad2(now.getMinutes());

    box.append(row(
      el('span', { text: '源', style: { alignSelf: 'center', fontSize: '12px' } }), srcSel,
      el('span', { text: '目标', style: { alignSelf: 'center', fontSize: '12px' } }), dstSel,
    ));
    box.append(row(
      el('span', { text: '时间', style: { alignSelf: 'center', fontSize: '12px' } }), dtInp,
      btn('转换', true, guard(convert)),
      btn('复制', false, guard(() => copy(resultEl.value))),
    ));

    const resultEl = outTA('转换结果');
    resultEl.readOnly = true;
    box.append(resultEl);

    const scroll = el('div', { class: 'dev-scroll' });
    box.append(scroll);
    box.append(err);

    function convert() {
      const raw = dtInp.value.trim();
      if (!raw) { resultEl.value = ''; scroll.textContent = ''; return; }
      const d = parseDateText(raw);
      if (!d) throw new Error('无法解析时间：' + raw);
      const parts = { y: d.getFullYear(), mo: d.getMonth() + 1, d: d.getDate(), h: d.getHours(), i: d.getMinutes(), s: d.getSeconds() };
      const src = srcSel.value; const dst = dstSel.value;
      const inst = zonedTimeToInstant(parts, src);
      if (isNaN(inst)) throw new Error('时区换算失败：' + src);
      const srcOff = tzOffsetMinutes(inst, src);
      const dstOff = tzOffsetMinutes(inst, dst);
      const dstP = zoneParts(inst, dst);
      if (!dstP) throw new Error('无效目标时区：' + dst);
      resultEl.value =
        partsText(parts) + '（' + (src === 'Local' ? '本地' : src) + '，' + formatOffset(srcOff) + '）\n' +
        '→\n' +
        partsText(dstP) + '（' + dst + '，' + formatOffset(dstOff) + '）';

      /* 偏移表 */
      scroll.textContent = '';
      const table = el('table', { class: 'dev-table' });
      const thead = el('tr', null,
        el('th', { text: '时区' }), el('th', { text: '偏移' }), el('th', { text: '该时区时间' }));
      table.append(el('thead', null, thead));
      const tbody = el('tbody');
      const zones = ['Local'].concat(TIMEZONES);
      for (const z of zones) {
        const off = tzOffsetMinutes(inst, z);
        const p = zoneParts(inst, z);
        tbody.append(el('tr', null,
          el('td', { text: z === 'Local' ? '本地（浏览器）' : z }),
          el('td', { text: formatOffset(off) }),
          el('td', { text: p ? partsText(p) : '?' }),
        ));
      }
      table.append(tbody);
      scroll.append(table);
    }

    convert();
    return undefined;
  },
};