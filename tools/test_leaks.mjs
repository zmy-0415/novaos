/* NovaOS 资源回收回归测试 —— 反复开合应用，验证不留残骸
 *
 * 检查三类真实泄漏源（不是"addEventListener 数量"这种表面指标）：
 *   1) 窗口 DOM：关闭后 .win 节点与总节点数应回到基线；
 *   2) IPC 订阅：应用必须经 ctx.ipc 订阅，进程退出即退订（裸订阅会永久留在总线上，
 *      第二次开同一应用就会双份处理、且回调指向已销毁的 DOM）；
 *   3) 沙箱 iframe：kill 后必须为 0。
 * 环境不满足时打印 SKIP 并以 0 退出。
 */
import { openPage, repoRoot, SkipError } from './cdp.mjs';

const CYCLES = 10;
const APPS = ['explorer', 'terminal', 'kanban', 'sketch', 'workbench', 'logview'];
const CHANNELS = ['sys/vfs-change', 'browser/open-url', 'kanban/open', 'sketch/open', 'workbench/open', 'sys/window'];

let page = null;
let fail = 0;
function check(name, cond, extra) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (extra && !cond) console.log(`     ↳ ${String(extra).slice(0, 300)}`);
  if (!cond) fail++;
}

const snapshot = () => page.evaluate(`
  const { ipc } = await import('/src/kernel/bus.js');
  return {
    dom: document.querySelectorAll('*').length,
    wins: document.querySelectorAll('.win').length,
    frames: document.querySelectorAll('iframe.nova-sandbox').length,
    procs: (await import('/src/kernel/process.js')).processMgr.list().length,
    listeners: ${JSON.stringify(CHANNELS)}.map(ch => ipc.listenerCount(ch)),
  };
`);

try {
  page = await openPage({ root: repoRoot });
} catch (e) {
  if (e instanceof SkipError) { console.log(`SKIP  资源回收回归：${e.message}`); process.exit(0); }
  throw e;
}

try {
  await page.goto(page.url);
  await page.waitFor('!!document.querySelector("#lock-screen .lc-go")', 30000, '开机到登录界面');
  await page.evaluate('const b=document.querySelector("#lock-screen .lc-go"); if (b) b.click(); return 1;');
  await page.waitFor('!document.getElementById("desktop").hidden', 15000, '进入桌面');
  await new Promise(r => setTimeout(r, 1500));

  const base = await snapshot();
  console.log(`基线：DOM ${base.dom} · 窗口 ${base.wins} · 订阅 ${JSON.stringify(base.listeners)}`);

  for (const id of APPS) {
    const t = Date.now();
    for (let i = 0; i < CYCLES; i++) {
      await page.evaluate(`
        const { registry } = await import('/src/system/services/apps.js');
        const { processMgr } = await import('/src/kernel/process.js');
        const p = await registry.launch('${id}');
        await new Promise(r => setTimeout(r, 120));
        /* 窗口关闭有 130ms 退场动画，等它真正从 DOM 摘掉再进下一轮 */
        if (p) { processMgr.kill(p.pid); await new Promise(r => setTimeout(r, 220)); }
      `);
    }
    const s = await snapshot();
    check(`${id}：${CYCLES} 次开合后窗口归零`, s.wins === base.wins, `wins=${s.wins}`);
    check(`${id}：IPC 订阅数未增长`, JSON.stringify(s.listeners) === JSON.stringify(base.listeners),
      `${JSON.stringify(s.listeners)} vs ${JSON.stringify(base.listeners)}`);
    check(`${id}：DOM 节点回到基线（容差 60）`, s.dom - base.dom <= 60, `dom ${base.dom} → ${s.dom}`);
    console.log(`     ${id} 单轮开合 ≈ ${Math.round((Date.now() - t) / CYCLES)} ms`);
  }

  const end = await snapshot();
  check('总体：无残留进程', end.procs === 0, `procs=${end.procs}`);
  check('总体：无残留沙箱 iframe', end.frames === 0, `frames=${end.frames}`);

  const noise = page.consoleEvents.filter(e => !/\/host\/|favicon|manifest.webmanifest/i.test(JSON.stringify(e)));
  check('运行期：无未预期控制台错误', noise.length === 0, noise.slice(0, 3).map(e => String(e.text).slice(0, 140)).join(' | '));
} catch (e) {
  console.log('FAIL 资源回收回归执行异常: ' + (e && e.message));
  fail++;
} finally {
  try { await page.close(); } catch { /* noop */ }
}

console.log(fail === 0 ? '\nLEAKS 全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
