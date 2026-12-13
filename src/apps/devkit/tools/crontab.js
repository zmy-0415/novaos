/* 开发者工具箱：Crontab 表达式解析 + 未来执行时间 */
import { el, inp, row, btn, hint } from '../ui.js';
import { parseCron, nextRuns } from '../lib/g2_cron.js';

const p2 = (x) => String(x).padStart(2, '0');
const fmtRun = (d) => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' +
  p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds()) + ' 周' + '日一二三四五六'[d.getDay()];

function parseStart(s) {
  s = String(s == null ? '' : s).trim();
  if (!s) return new Date();
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

export default {
  id: 'crontab',
  name: 'Crontab',
  setup(box) {
    const exprInp = inp({ value: '*/15 9-17 * * 1-5', placeholder: '分 时 日 月 周，如 */15 9-17 * * 1-5' });
    exprInp.style.flex = '1';
    const startInp = inp({ value: '', placeholder: '起始时间（默认现在），如 2026-12-08 09:00:00' });
    startInp.style.flex = '1';
    const stat = hint('5 字段：分钟 小时 日 月 星期（0-7，0/7=日）；支持 * , - / 与列表');
    const tableBox = el('div', { class: 'dev-scroll' });
    const outPre = el('pre', { class: 'dev-out-pre' });

    const render = () => {
      tableBox.textContent = '';
      outPre.textContent = '';
      const p = parseCron(exprInp.value);
      if (!p.ok) { stat.textContent = '⚠ ' + p.error; stat.className = 'hint err'; return; }
      const from = parseStart(startInp.value);
      if (!from) { stat.textContent = '⚠ 起始时间无法解析'; stat.className = 'hint err'; return; }

      const tb = el('table', { class: 'dev-table' },
        el('tr', {}, el('th', { text: '字段' }), el('th', { text: '表达式' }), el('th', { text: '说明' })),
        ...p.fields.map(f => el('tr', {}, el('td', { text: f.desc.split('：')[0] }), el('td', { text: f.raw }), el('td', { text: f.desc.slice(f.desc.indexOf('：') + 1) }))),
      );
      tableBox.append(tb);

      const runs = nextRuns(exprInp.value, from, 5);
      stat.textContent = runs.length ? '表达式有效 · 未来 ' + runs.length + ' 次执行（自 ' + fmtRun(from) + ' 起）' : '表达式有效，但在可预见的 5 年内没有匹配时间';
      stat.className = 'hint ok';
      outPre.textContent = runs.length ? runs.map(fmtRun).join('\n') : '（无匹配）';
    };

    box.append(
      row(el('span', { text: '表达式' }), exprInp),
      row(el('span', { text: '起始时间' }), startInp),
      row(btn('解析 / 计算', true, render)),
      stat,
      tableBox,
      outPre,
    );
    render();
  },
};