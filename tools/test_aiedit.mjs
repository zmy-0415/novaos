/* 工作台 AI 编辑纯逻辑测试：协议解析 / 路径授权 / 精确替换 / 行级 diff
 * 运行: node tools/test_aiedit.mjs
 */
import {
  parseAiEditReply, resolveProjectPath, applyEditToText, lineDiff, MAX_AI_EDITS,
} from '../src/apps/workbench/lib/aiedit.js';

let fail = 0;
function check(name, cond, extra = '') {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${cond ? '' : '  ' + extra}`);
  if (!cond) { process.exitCode = 1; fail++; }
}

/* ---------------- 1. 模型回复解析 ---------------- */
{
  const reply = [
    '好的，修改如下：',
    '```nova-edit',
    JSON.stringify({
      edits: [
        { path: 'src/a.js', find: 'const x = 1;', replace: 'const x = 2;' },
        { path: 'src/b.js', content: 'export const y = 1;\n' },
      ],
      note: '把 x 改为 2，并新增 b.js',
    }),
    '```',
  ].join('\n');
  const r = parseAiEditReply(reply);
  check('解析：nova-edit 块抽出 2 条', r.edits.length === 2, JSON.stringify(r.edits));
  check('解析：note 被提取', r.note.includes('新增 b.js'));
  check('解析：find/replace 字段正确', r.edits[0].find === 'const x = 1;' && r.edits[0].replace === 'const x = 2;');
  check('解析：content 整文件编辑', r.edits[1].content === 'export const y = 1;\n');
}

{
  const r = parseAiEditReply('```json\n' + JSON.stringify({ edits: [{ path: 'a.js', find: 'a', replace: 'b' }] }) + '\n```');
  check('解析：带 edits 的 json 块也接受', r.edits.length === 1 && r.edits[0].path === 'a.js');
}

{
  const r = parseAiEditReply('```nova-edit\n[{"path":"x.js","find":"a","replace":"b"}]\n```');
  check('解析：顶层数组', r.edits.length === 1 && r.edits[0].replace === 'b');
}

{
  const r = parseAiEditReply('```nova-edit\n{"path":"x.js","content":"hello"}\n```');
  check('解析：单个对象', r.edits.length === 1 && r.edits[0].content === 'hello');
}

{
  const r = parseAiEditReply('```nova-edit\n{"edits":[{"path":"x.js","search":"old","replacement":"new"},{"path":"x.js","old":"p","new":"q"}]}\n```');
  check('解析：search/replacement 别名', r.edits[0].find === 'old' && r.edits[0].replace === 'new');
  check('解析：old/new 别名', r.edits[1].find === 'p' && r.edits[1].replace === 'q');
}

{
  const r = parseAiEditReply('```nova-edit\n{"edits":[\n{"path":"x.js","find":"a","replace":"b"},\n{"path":"x.js","find":"a","replace":"b"},\n{"find":"no-path","replace":"x"},\n{"path":"y.js"}\n]}\n```');
  check('解析：重复条目去重', r.edits.length === 1, JSON.stringify(r.edits));
}

{
  const r = parseAiEditReply('```nova-edit\nnot json at all\n```');
  check('解析：非法内容返回空且不抛错', r.edits.length === 0);
  const many = '```nova-edit\n' + JSON.stringify({
    edits: Array.from({ length: 50 }, (_, i) => ({ path: `f${i}.js`, content: String(i) })),
  }) + '\n```';
  check(`解析：条数封顶 ${MAX_AI_EDITS}`, parseAiEditReply(many).edits.length === MAX_AI_EDITS);
}

{
  const r = parseAiEditReply('说明文字 {"path":"a.js","find":"x","replace":"y"} 结尾');
  check('解析：正文里的裸 JSON 兜底', r.edits.length === 1 && r.edits[0].path === 'a.js');
}

/* ---------------- 2. 路径授权 ---------------- */
{
  const root = '/mnt/proj';
  check('路径：相对路径拼到项目根', resolveProjectPath(root, 'src/a.js') === '/mnt/proj/src/a.js');
  check('路径：根内绝对路径放行', resolveProjectPath(root, '/mnt/proj/src/a.js') === '/mnt/proj/src/a.js');
  check('路径：Windows 反斜杠归一化', resolveProjectPath(root, 'src\\deep\\a.js') === '/mnt/proj/src/deep/a.js');
  check('路径：点段被折叠', resolveProjectPath(root, './src/../src/a.js') === '/mnt/proj/src/a.js');
  check('路径：.. 逃出项目根被拒绝', resolveProjectPath(root, '../outside.js') === null);
  check('路径：绕一圈逃出仍拒绝', resolveProjectPath(root, 'src/../../x.js') === null);
  check('路径：根外绝对路径被拒绝', resolveProjectPath(root, '/etc/passwd') === null);
  check('路径：盘符绝对路径被拒绝', resolveProjectPath(root, 'C:/Users/a.js') === null);
  check('路径：空路径被拒绝', resolveProjectPath(root, '') === null);
  check('路径：根自身不当作文件', resolveProjectPath(root, '.') === null);
  check('路径：根为 / 时拒绝（避免全盘授权）', resolveProjectPath('/', 'home/a.js') === null);
  check('路径：带尾斜杠的根也能匹配', resolveProjectPath('/mnt/proj/', 'a.js') === '/mnt/proj/a.js');
}

/* ---------------- 3. 精确替换 ---------------- */
{
  const base = 'const a = 1;\nconst b = 2;\n';
  const ok = applyEditToText(base, { find: 'const b = 2;', replace: 'const b = 3;' });
  check('替换：唯一命中成功', ok.ok && ok.text === 'const a = 1;\nconst b = 3;\n', JSON.stringify(ok));
  check('替换：返回可撤销的区间', ok.from === 13 && ok.to === 25 && ok.insert === 'const b = 3;');

  const dup = applyEditToText('x\nx\n', { find: 'x', replace: 'y' });
  check('替换：多次命中拒绝', !dup.ok && dup.error.includes('多次'));

  const miss = applyEditToText(base, { find: 'const c = 9;', replace: 'z' });
  check('替换：找不到原文拒绝', !miss.ok && miss.error.includes('找不到'));

  const del = applyEditToText('keep\nremove\nend', { find: 'remove\n', replace: '' });
  check('替换：空 replace 等于删除', del.ok && del.text === 'keep\nend', JSON.stringify(del.text));

  const whole = applyEditToText('anything', { content: 'brand new' });
  check('替换：content 整文件优先', whole.ok && whole.text === 'brand new');

  const noFind = applyEditToText('abc', { replace: 'x' });
  check('替换：缺 find 拒绝', !noFind.ok && noFind.error.includes('find'));
}

/* ---------------- 4. 行级 diff ---------------- */
{
  const rows = lineDiff('a\nb\nc\nd', 'a\nB\nc\nd');
  check('diff：行类型序列 ctx/del/add/ctx', rows.map(r => r.t).join('') === ' -+  ', JSON.stringify(rows));
  check('diff：行号一一对应', rows[0].o === 1 && rows[0].n === 1 && rows[1].o === 2 && rows[2].n === 2 && rows[3].o === 3 && rows[4].n === 4);
  check('diff：删除行没有新行号', rows[1].n === null);
  check('diff：新增行没有旧行号', rows[2].o === null);
}

{
  const rows = lineDiff('same', 'same');
  check('diff：内容一致只剩上下文', rows.length === 1 && rows[0].t === ' ');
}

{
  const rows = lineDiff('a\nb\nc', 'x\ny\nz', { maxCells: 1 });
  check('diff：超限退化为全删全加', rows.map(r => r.t).join('') === '---+++', rows.map(r => r.t).join(''));
  check('diff：退化后行号仍正确', rows[2].o === 3 && rows[5].n === 3);
}

{
  const head = Array.from({ length: 20 }, (_, i) => `l${i}`).join('\n');
  const rows = lineDiff(head + '\nold', head + '\nnew');
  check('diff：公共前缀被裁到上下文窗口', rows.length < 25, String(rows.length));
  check('diff：末尾改动仍可见', rows.some(r => r.t === '-' && r.s === 'old') && rows.some(r => r.t === '+' && r.s === 'new'));
}

{
  const rows = lineDiff('a\nb\n', 'a\nb');
  check('diff：尾部空行差异被识别', rows.some(r => r.t === '-' && r.s === ''), JSON.stringify(rows));
}

console.log(fail === 0 ? '\nAI EDIT 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
