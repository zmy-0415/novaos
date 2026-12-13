/* 开发者工具箱：SQL 格式化 */
import { ta, row, mainRow, btn, hint, copy } from '../ui.js';
import { formatSql } from '../sqlfmt.js';

export default {
  id: 'sql',
  name: 'SQL 格式化',
  setup(box) {
    const input = ta('粘贴 SQL 语句…', 'grow');
    const out = ta('格式化结果', 'grow out');
    box.append(
      hint('SQL 格式化 · 关键字大写 · 子句换行 · 支持子查询与字符串/注释保护'),
      mainRow(input, out),
      row(
        btn('格式化 SQL', true, () => {
          try { out.value = formatSql(input.value); } catch (e) { out.value = '⚠ 格式化失败: ' + e.message; }
        }),
        btn('复制结果', false, () => copy(out.value)),
      ),
    );
    input.value = "select u.id, u.name, count(o.id) as orders\nfrom users u left join orders o on o.user_id = u.id\nwhere u.age > 18 and u.city in ('北京', '上海') group by u.id, u.name having count(o.id) > 0 order by orders desc limit 20";
    try { out.value = formatSql(input.value); } catch { /* 预填失败不影响使用 */ }
  },
};