/* Markdown 编辑器专项：大纲 / 统计 / 任务切换 + 渲染器关键回归 */
import { outlineOf, statsOf, toggleTaskAt } from '../src/apps/markdown/outline.js';

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) { fail++; process.exitCode = 1; }
}

const md = '# 标题一\n\n正文\n\n## 标题二\n\n```md\n# 这不是标题\n```\n\n### 标题三 ##\n';
const ol = outlineOf(md);
check('大纲：抽取 3 个标题且跳过代码块', ol.length === 3, JSON.stringify(ol));
check('大纲：级别与文本正确', ol[0].level === 1 && ol[0].text === '标题一' && ol[1].level === 2 && ol[2].level === 3);
check('大纲：行号从 1 开始', ol[0].line === 1 && ol[1].line === 5 && ol[2].line === 11);
check('大纲：去掉标题尾部的 #', ol[2].text === '标题三');
check('大纲：引用块中的标题也可抽取', outlineOf('> ## 引用标题').some(h => h.level === 2 && h.text === '引用标题'));
check('大纲：行内格式清洗', outlineOf('## **粗体** 与 `代码` 和 [链接](https://a.b)').at(0).text === '粗体 与 代码 和 链接');
check('大纲：空文档/无标题安全', outlineOf('').length === 0 && outlineOf('#').length === 0);

const st = statsOf('# 标题\n\nHello world 你好！\n');
check('统计：行数与字符数', st.lines === 4 && st.chars === 22, JSON.stringify(st));
check('统计：中英文词数', st.words === 6, JSON.stringify(st));
check('统计：阅读时间至少 1 分钟', st.minutes === 1);
check('统计：标题数', st.headings === 1);
check('统计：空文档为 0', statsOf('').lines === 0 && statsOf('').words === 0 && statsOf('').minutes === 0);

check('任务切换：未完成 → 完成', toggleTaskAt('- [ ] 待办', 0) === '- [x] 待办');
check('任务切换：完成 → 未完成（大写 X）', toggleTaskAt('- [X] 完成', 0) === '- [ ] 完成');
check('任务切换：只改指定序号', toggleTaskAt('- [ ] 一\n- [ ] 二', 1) === '- [ ] 一\n- [x] 二');
check('任务切换：有序列表也可用', toggleTaskAt('1. [ ] 项', 0) === '1. [x] 项');
check('任务切换：越界返回 null', toggleTaskAt('- [ ] 一', 3) === null);

console.log(fail === 0 ? '\nMARKDOWN 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
