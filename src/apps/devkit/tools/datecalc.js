/* 开发者工具箱：时间日期 - 计算器（日期加减 / 日期差） */
import { el, inp, sel, btn, head, hint, copy, check, seg, outTA, row } from '../ui.js';
import { parseDateText, addDays, addMonths, addYears, diffDays, diffWeeksDays, diffYMD, pad2 } from '../lib/g1_datetime.js';

function toDateInput(d) {
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

export default {
  id: 'datecalc',
  name: '时间日期 - 计算器',
  setup(box) {
    box.append(head('日期计算器', '日期 ± N 天/月/年（可月末钳制）；两日期差分解'));

    const err = hint('', 'err');
    const guard = (fn) => () => {
      try { err.textContent = ''; fn(); }
      catch (e) { err.textContent = String((e && e.message) || e); err.className = 'hint err'; }
    };

    const today = new Date();
    const todayStr = toDateInput(today);

    /* ---- 模式切换 ---- */
    let addPanel; let diffPanel;
    const applyMode = (id) => {
      const isAdd = id === 'add';
      if (addPanel) addPanel.style.display = isAdd ? 'flex' : 'none';
      if (diffPanel) diffPanel.style.display = isAdd ? 'none' : 'flex';
    };
    const modeSeg = seg([['add', '加减'], ['diff', '日期差']], 'add', applyMode);
    box.append(modeSeg.el);

    /* ---- 加减面板 ---- */
    addPanel = el('div', { class: 'flex1', style: { display: 'flex', flexDirection: 'column', gap: '10px', minHeight: '0' } });
    const dateInp = inp({ type: 'date', value: todayStr });
    const numInp = inp({ type: 'number', value: '1', step: '1' });
    const unitSel = sel([['day', '天'], ['month', '月'], ['year', '年']]);
    const signSel = sel([['1', '＋ 加'], ['-1', '－ 减']]);
    const clampChk = check('月末钳制（如 1-31 加 1 月 → 2-28）', true);
    const addOut = outTA('结果');
    addOut.readOnly = true;
    addPanel.append(
      row(el('span', { text: '起始日期', style: { alignSelf: 'center', fontSize: '12px' } }), dateInp),
      row(
        el('span', { text: '数量', style: { alignSelf: 'center', fontSize: '12px' } }), numInp,
        unitSel, signSel, clampChk,
        btn('计算', true, guard(calcAdd)),
        btn('复制', false, guard(() => copy(addOut.value))),
      ),
      addOut,
    );

    /* ---- 日期差面板 ---- */
    diffPanel = el('div', { class: 'flex1', style: { display: 'none', flexDirection: 'column', gap: '10px', minHeight: '0' } });
    const aInp = inp({ type: 'date', value: todayStr });
    const bInp = inp({ type: 'date', value: toDateInput(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 100)) });
    const diffOut = outTA('结果');
    diffOut.readOnly = true;
    diffPanel.append(
      row(el('span', { text: '日期 A', style: { alignSelf: 'center', fontSize: '12px' } }), aInp),
      row(el('span', { text: '日期 B', style: { alignSelf: 'center', fontSize: '12px' } }), bInp),
      row(btn('计算差值', true, guard(calcDiff)), btn('复制', false, guard(() => copy(diffOut.value)))),
      diffOut,
    );

    box.append(addPanel, diffPanel, err);

    function calcAdd() {
      const d = parseDateText(dateInp.value);
      if (!d) throw new Error('无效日期：' + dateInp.value);
      let n = Number(numInp.value);
      if (!isFinite(n)) throw new Error('无效数量：' + numInp.value);
      n = Math.trunc(n) * (signSel.value === '-1' ? -1 : 1);
      const unit = unitSel.value;
      const clamp = clampChk.querySelector('input').checked;
      let r;
      if (unit === 'day') r = addDays(d, n);
      else if (unit === 'month') r = addMonths(d, n, clamp);
      else r = addYears(d, n, clamp);
      const sign = signSel.value === '-1' ? '－' : '＋';
      const unitName = unit === 'day' ? '天' : (unit === 'month' ? '个月' : '年');
      addOut.value = toDateInput(d) + ' ' + sign + ' ' + Math.abs(n) + ' ' + unitName +
        (unit !== 'day' && clamp ? '（月末钳制）' : '') + '\n= ' + toDateInput(r) +
        '（' + ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][r.getDay()] + '）';
    }

    function calcDiff() {
      const a = parseDateText(aInp.value);
      const b = parseDateText(bInp.value);
      if (!a) throw new Error('无效日期 A：' + aInp.value);
      if (!b) throw new Error('无效日期 B：' + bInp.value);
      const total = diffDays(a, b);
      const wd = diffWeeksDays(a, b);
      const ymd = diffYMD(a, b);
      const lines = [];
      lines.push('总天数：' + (total < 0 ? '-' : '') + Math.abs(total) + ' 天');
      lines.push('周 + 天：' + (wd.sign < 0 ? '-' : '') + wd.weeks + ' 周 ' + wd.days + ' 天');
      lines.push('年/月/天：' + (ymd.sign < 0 ? '-' : '') + ymd.years + ' 年 ' + ymd.months + ' 个月 ' + ymd.days + ' 天');
      diffOut.value = lines.join('\n');
    }

    applyMode('add');
    calcAdd();

    return undefined;
  },
};