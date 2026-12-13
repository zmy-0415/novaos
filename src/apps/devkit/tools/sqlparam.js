/* 开发者工具箱：SQL 参数填充（? 顺序占位 / :name 命名占位） */
import { ta, row, mainRow, btn, hint, copy, seg, outTA } from '../ui.js';
import { fillQuestion, fillNamed } from '../lib/g2_sqlparam.js';

/* 标量解析：整数/小数/布尔/null/数组 [a,b] / 去外层引号的字符串 */
function parseScalar(s) {
  s = String(s).trim();
  if (s === '') return '';
  if (/^-?\d+$/.test(s)) return Number(s);
  if (/^-?\d*\.\d+$/.test(s)) return Number(s);
  if (s === 'true' || s === 'false') return s === 'true';
  if (/^null$/i.test(s)) return null;
  if ((s[0] === "'" && s.endsWith("'") && s.length > 1) || (s[0] === '"' && s.endsWith('"') && s.length > 1)) return s.slice(1, -1);
  return s;
}
function parseVal(s) {
  s = String(s).trim();
  if (s.startsWith('[') && s.endsWith(']')) return s.slice(1, -1).split(',').map(x => parseScalar(x));
  return parseScalar(s);
}

export default {
  id: 'sqlparam',
  name: 'SQL参数填充',
  setup(box, ctx) {
    let mode = ctx?.args?.tab === 'named' ? 'n' : 'q';

    const tpl = ta('SQL 模板，如 select * from t where id in (?) and a=?', 'grow');
    const vals = ta('值：每行一个；[1,2,3] 表示数组（IN 展开）；命名模式用 key=value', 'grow');
    const out = outTA('填充后的 SQL');
    const stat = hint('? 模式：每行一个值，按顺序填充；数组行展开为 IN 列表');

    const modeSeg = seg([['q', '? 占位'], ['n', ':name 命名']], mode, (id) => {
      mode = id;
      stat.textContent = mode === 'q'
        ? '? 模式：每行一个值，按顺序填充；数组行展开为 IN 列表'
        : ':name 模式：每行 key=value，如 id=42、name=\'x\'';
      run();
    });

    const run = () => {
      try {
        if (tpl.value.trim() === '') { out.value = ''; stat.textContent = '请输入 SQL 模板'; stat.className = 'hint'; return; }
        if (mode === 'q') {
          const values = vals.value.split('\n').filter(l => l.trim() !== '').map(parseVal);
          out.value = fillQuestion(tpl.value, values);
        } else {
          const obj = {};
          for (const line of vals.value.split('\n')) {
            if (line.trim() === '') continue;
            const i = line.indexOf('=');
            if (i < 1) continue;
            obj[line.slice(0, i).trim()] = parseVal(line.slice(i + 1));
          }
          out.value = fillNamed(tpl.value, obj);
        }
        stat.textContent = '填充完成';
        stat.className = 'hint ok';
      } catch (e) {
        out.value = '';
        stat.textContent = '⚠ ' + e.message;
        stat.className = 'hint err';
      }
    };

    box.append(
      row(modeSeg.el),
      mainRow(tpl, vals),
      row(btn('填充', true, run), btn('复制结果', false, () => copy(out.value))),
      out,
      stat,
    );
    run();
  },
};