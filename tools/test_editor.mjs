/* 文本编辑器专项：标签会话序列化 / 恢复校验 + diff */
import { serializeSession, parseSession, isDirtyTab, MAX_TABS } from '../src/apps/editor/lib/session.js';
import { lineDiff } from '../src/apps/editor/lib/diff.js';

let fail = 0;
function check(name, cond) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (!cond) { fail++; process.exitCode = 1; }
}

const clean = { id: 1, path: '/home/User/文档/a.txt', value: 'abc', saved: 'abc' };
const dirty = { id: 2, path: '/home/User/文档/b.txt', value: 'new', saved: 'old' };
const untitled = { id: 3, path: null, value: '草稿', saved: '' };
check('会话：dirty 判定', isDirtyTab(clean) === false && isDirtyTab(dirty) === true && isDirtyTab(untitled) === true);

const s = serializeSession([clean, dirty, untitled], 1);
check('会话：只存元数据时干净标签不带正文', s.tabs[0].path === clean.path && !('value' in s.tabs[0]));
check('会话：脏标签保存正文与已保存版本', s.tabs[1].value === 'new' && s.tabs[1].saved === 'old');
check('会话：未命名草稿保存正文', s.tabs[2].value === '草稿' && s.tabs[2].saved === '');
check('会话：active 下标正确', s.active === 1);
check('会话：版本号', s.version === 1);

const back = parseSession(JSON.stringify(s));
check('恢复：解析后数量与路径', back.tabs.length === 3 && back.tabs[1].path === dirty.path);
check('恢复：脏正文保留', back.tabs[1].value === 'new' && back.tabs[1].saved === 'old');
check('恢复：active 保留', back.active === 1);
check('恢复：坏 JSON 安全', parseSession('{bad').tabs.length === 0);
check('恢复：非数组安全', parseSession('{"tabs":1}').tabs.length === 0);
check('恢复：过滤空条目', parseSession({ tabs: [{}, null, { path: '/a' }] }).tabs.length === 1);

const cleanOnly = serializeSession([clean, dirty, untitled], 0, { includeDirty: false });
check('关闭并放弃：干净标签保留路径', cleanOnly.tabs.some(t => t.path === clean.path));
check('关闭并放弃：脏标签只留路径', cleanOnly.tabs.some(t => t.path === dirty.path && !('value' in t)));
check('关闭并放弃：未命名草稿被丢弃', !cleanOnly.tabs.some(t => t.path == null));

const many = Array.from({ length: MAX_TABS + 5 }, (_, i) => ({ path: `/f${i}`, value: 'x', saved: 'x' }));
check('会话：标签数量上限', serializeSession(many, 0).tabs.length === MAX_TABS);
check('会话：active 越界夹紧', serializeSession([clean], 99).active === 0);

const rows = lineDiff('a\nb\nc', 'a\nB\nc');
check('diff：相同行 + 删 + 增', rows.some(r => r.t === '-' && r.s === 'b') && rows.some(r => r.t === '+' && r.s === 'B'));
check('diff：相同文本无增删', lineDiff('same', 'same').every(r => r.t === ' '));

/* 输入性能回归：整篇高亮/行号/状态必须走调度器，输入不再重建整条标签栏 */
{
  const fs = await import('node:fs');
  const appSrc = fs.readFileSync(new URL('../src/apps/editor/app.js', import.meta.url), 'utf8');
  const perfSrc = fs.readFileSync(new URL('../src/apps/editor/lib/perf.js', import.meta.url), 'utf8');
  check('perf: editor uses typing scheduler and partial tab indicator', appSrc.includes('createTypingScheduler') && appSrc.includes('updateTabIndicator') && appSrc.includes('typing.scheduleHighlight()') && appSrc.includes('typing.schedulePaint()'));
  check('perf: debounced highlight and plain text while typing', perfSrc.includes('setTimeout') && perfSrc.includes("classList.add('ed-typing')") && fs.readFileSync(new URL('../src/apps/editor/style.css', import.meta.url), 'utf8').includes('ed-typing'));
}

console.log(fail === 0 ? '\nEDITOR tests passed' : `\n${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
