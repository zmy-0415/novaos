/* 启动管线与新引导屏的测试
 *
 * 断言三件事：
 *   1. 阶段串行、阶段内任务并发；
 *   2. 非关键任务失败不影响其他任务，关键任务失败才中断；
 *   3. 引导屏不制造等待：waitReady() 立即完成，没有固定计时器。
 *
 * 运行: node tools/test_boot.mjs
 */
import { installDom } from './harness/dom.mjs';

installDom(['boot-screen']);

const { runPipeline, task } = await import('../src/system/boot/pipeline.js');

let fail = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
  if (!cond) { fail++; process.exitCode = 1; }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/* ---------------- 1. 阶段串行 + 阶段内并发 ---------------- */
{
  const log = [];
  await runPipeline([
    {
      id: 'p1', tasks: [
        task('slow', async () => { log.push('slow:start'); await sleep(30); log.push('slow:end'); }),
        task('fast', async () => { log.push('fast'); }),
      ],
    },
    { id: 'p2', tasks: [task('after', async () => { log.push('after'); })] },
  ], {});
  check('阶段内并发：慢任务未阻塞快任务', log.indexOf('fast') < log.indexOf('slow:end'));
  check('阶段串行：下一阶段在上阶段完成后开始', log.indexOf('after') > log.indexOf('slow:end'));
}

/* ---------------- 2. 失败隔离 ---------------- */
{
  const ran = [];
  const marks = [];
  const failures = [];
  const { failures: got } = await runPipeline([
    {
      id: 'p1', tasks: [
        task('boom', async () => { throw new Error('故意失败'); }),
        task('ok', async () => { ran.push('ok'); }),
      ],
    },
    { id: 'p2', tasks: [task('next', async () => { ran.push('next'); })] },
  ], {}, {
    mark: (id) => marks.push(id),
    onFailure: (f) => failures.push(f.task),
  });

  check('非关键任务失败不中断同阶段其他任务', ran.includes('ok'));
  check('非关键任务失败不中断后续阶段', ran.includes('next'));
  check('失败被收集并上报', got.length === 1 && failures[0] === 'boom');
  check('每个阶段都自动打点', marks.join(',') === 'p1,p2');
}

/* ---------------- 3. 关键任务失败则中断 ---------------- */
{
  let afterRan = false;
  let threw = null;
  try {
    await runPipeline([
      { id: 'p1', tasks: [task('db', async () => { throw new Error('存储不可用'); }, { critical: true })] },
      { id: 'p2', tasks: [task('x', async () => { afterRan = true; })] },
    ], {});
  } catch (e) { threw = e; }
  check('关键任务失败抛出并带上阶段信息', !!threw && /p1/.test(threw.message), threw?.message);
  check('关键任务失败后不再执行后续阶段', afterRan === false);
}

/* ---------------- 4. 引导屏不制造等待 ---------------- */
{
  const { bootScreen } = await import('../src/system/shell/boot.js');
  const boot = bootScreen();
  boot.appendLog('测试日志');
  const t0 = Date.now();
  await boot.waitReady();
  const cost = Date.now() - t0;
  check('waitReady 立即完成（无固定等待）', cost < 30, `${cost}ms`);

  const scr = document.getElementById('boot-screen');
  check('引导屏被隐藏', scr.hidden === true || scr.classList.contains('fade'));
  check('日志写入引导屏', scr.children.length > 0);
}

/* 引导屏源码里不应再出现"固定下限"实现 */
{
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/system/shell/boot.js', import.meta.url), 'utf8');
  check('boot.js 不再包含固定动画下限', !/FLOOR_MS|minWait/.test(src));
}

console.log(fail ? `\nBOOT 失败 ${fail} 项` : '\nBOOT 全部通过');
process.exit(fail ? 1 : 0);
