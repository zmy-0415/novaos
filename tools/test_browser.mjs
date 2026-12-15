/* NovaOS 真浏览器冒烟测试 —— 零 npm 依赖（CDP 通道见 tools/cdp.mjs）
 *
 * 起临时静态服务器加载真实页面，验证：开机链 → 登录 → 开 3 个应用 →
 * 沙箱应用（iframe + ctx RPC + 关闭回收）→ 浏览器应用的代理 origin 隔离 → 控制台无异常。
 * 环境不满足时打印 SKIP 并以 0 退出（Node<22 / 无浏览器 / NOVA_SKIP_BROWSER=1）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openPage, repoRoot, SkipError } from './cdp.mjs';

let page = null;
let fail = 0;
function check(name, cond, extra) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`);
  if (extra && !cond) console.log(`     ↳ ${String(extra).slice(0, 300)}`);
  if (!cond) fail++;
}

try {
  page = await openPage({ root: repoRoot });
} catch (e) {
  if (e instanceof SkipError) { console.log(`SKIP  真浏览器冒烟：${e.message}`); process.exit(0); }
  throw e;
}

try {
  await page.goto(page.url);
  await page.waitFor('!!document.querySelector("#lock-screen .lc-go")', 30000, '开机到登录界面');
  check('开机链：boot → 登录界面就绪（无模块加载失败）', true);
  check('开机链：boot 屏未报错',
    (await page.evaluate('const t=document.getElementById("boot-screen").innerText; return !t.includes("启动错误") && !t.includes("启动失败")')) === true);

  await page.evaluate('const b=document.querySelector("#lock-screen .lc-go"); if (b) b.click(); return 1;');
  await page.waitFor('!document.getElementById("desktop").hidden', 15000, '进入桌面');
  check('登录：桌面已显示', true);

  const apps = await page.evaluate(`
    const { registry } = await import('/src/system/services/apps.js');
    for (const id of ['explorer', 'calculator', 'kanban']) await registry.launch(id);
    await new Promise(r => setTimeout(r, 600));
    return { windows: document.querySelectorAll('.win').length, titles: [...document.querySelectorAll('.win-title')].map(t => t.textContent) };
  `);
  check('窗口：三个内置应用已打开', apps.windows >= 3, JSON.stringify(apps));

  /* 开机埋点：modules 必须是真实值（曾因 t0 取在模块求值后而恒为 1ms） */
  const perf = await page.evaluate("const { settings } = await import('/src/system/services/settings.js'); return settings.get('bootPerf');");
  check('埋点：bootPerf.modules 记录的是真实模块耗时', perf && perf.modules > 5 && perf.modules < 5000, JSON.stringify(perf));
  check('埋点：开机总耗时在 5s 内（回归护栏）', perf && perf.interactive < 5000, JSON.stringify(perf));

  /* 应用显隐回归：全局 [hidden] 必须压过面板自己的 display:flex（编辑器查找栏曾常驻显示） */
  const findBar = await page.evaluate(`
    const { registry } = await import('/src/system/services/apps.js');
    const p = await registry.launch('editor');
    await new Promise(r => setTimeout(r, 400));
    const win = p && p.windows[p.windows.length - 1];
    const bar = win?.el.querySelector('.ed-find');
    const ta = win?.el.querySelector('.ed-area');
    const before = bar ? getComputedStyle(bar).display : 'missing';
    ta?.focus();
    ta?.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }));
    const after = bar ? getComputedStyle(bar).display : 'missing';
    win?.el.querySelector('.ed-find input')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    const closed = bar ? getComputedStyle(bar).display : 'missing';
    return { before, after, closed };
  `);
  check('编辑器：查找栏默认隐藏、Ctrl+F 打开、Esc 关闭',
    findBar.before === 'none' && findBar.after === 'flex' && findBar.closed === 'none', JSON.stringify(findBar));

  /* 沙箱应用：写包 → 扫描 → 启动 → 断言 iframe 与 RPC 往返 */
  const guest = [
    "export default {", "  id: 'smoke-sbx',", "  title: '冒烟沙箱',",
    "  ai: {", "    summary: '冒烟沙箱 AI 方法',", "    methods: {",
    "      ping: {", "        description: '回显文本并写入设置',", "        params: { text: '要回显的文本' },",
    "        returns: '回显结果',", "        handler: ({ args, ctx }) => { ctx.settings.set('aiPing', args.text); return `pong:${args.text}`; },",
    "      },", "    },", "  },",
    "  async setup(ctx) {",
    "    const out = { realm: window.parent !== window, origin: location.origin };",
    "    try { localStorage.setItem('a','1'); out.ls = 'LEAK'; } catch (e) { out.ls = 'blocked'; }",
    `    try { await import(${JSON.stringify(page.url + 'src/kernel/vfs.js')}); out.sysmod = 'LEAK'; } catch (e) { out.sysmod = 'blocked'; }`,
    "    ctx.settings.set('x', 7);",
    "    await ctx.vfs.write(ctx.home + '/冒烟.json', JSON.stringify(out));",
    "    document.body.textContent = out.origin;",
    "    ctx.win.setTitle('冒烟沙箱 OK');",
    "    return { destroy() {} };",
    "  },", "};",
  ].join('\n');
  const sbx = await page.evaluate(`
    const { vfs } = await import('/src/system/services/fs.js');
    const { registry } = await import('/src/system/services/apps.js');
    await vfs.ensureDir('/apps/smoke-sbx');
    await vfs.write('/apps/smoke-sbx/app.json', JSON.stringify({ id: 'smoke-sbx', title: '冒烟沙箱', version: '1.0.0', entry: 'main.js', window: { width: 360, height: 240 } }));
    await vfs.write('/apps/smoke-sbx/main.js', ${JSON.stringify(guest)});
    await registry.rescan();
    const entry = registry.get('smoke-sbx');
    const flagged = !!(entry && entry._sandbox) && typeof entry.setup !== 'function';
    const p = await registry.launch('smoke-sbx');
    await new Promise(r => setTimeout(r, 1500));
    const f = document.querySelector('iframe.nova-sandbox');
    let rep = null; try { rep = JSON.parse(await vfs.read('/home/User/冒烟.json')); } catch (e) { rep = 'no-report'; }
    const { settings } = await import('/src/system/services/settings.js');
    const { listAppFunctions, callAppFunction } = await import('/src/system/shell/aipanel/app-functions.js');
    const aiList = await listAppFunctions('smoke-sbx');
    const aiCall = await callAppFunction({ app: 'smoke-sbx', method: 'ping', args: { text: 'hi' } });
    return {
      flagged, state: p && p.state, attr: f && f.getAttribute('sandbox'), rep, setting: settings.get('app.smoke-sbx.x'),
      aiListed: aiList.ok && aiList.summary.includes('ping(text)'), aiCall: aiCall.ok && aiCall.summary.includes('pong:hi'),
      aiSetting: settings.get('app.smoke-sbx.aiPing'),
    };
  `);
  check('沙箱：应用注册为沙箱形态（系统 realm 无 setup）', sbx.flagged === true);
  check('沙箱：启动后窗口内是 allow-scripts iframe', /allow-scripts/.test(String(sbx.attr)) && !/allow-same-origin/.test(String(sbx.attr)), sbx.attr);
  check('沙箱：guest 运行在不透明源', sbx.rep && sbx.rep.origin === 'null' && sbx.rep.realm === true, JSON.stringify(sbx.rep));
  check('沙箱：localStorage 在 guest 内不可用', sbx.rep && sbx.rep.ls === 'blocked', JSON.stringify(sbx.rep));
  check('沙箱：计算式导入系统模块仍被挡（realm 隔离）', sbx.rep && sbx.rep.sysmod === 'blocked', JSON.stringify(sbx.rep));
  check('沙箱：ctx.vfs 写入主目录成功（报告可读回）', sbx.rep && typeof sbx.rep.origin === 'string', JSON.stringify(sbx.rep));
  check('沙箱：ctx.settings 落到 app.<id>. 命名空间', sbx.setting === 7);
  check('沙箱：ctx.win.setTitle 经 RPC 生效',
    (await page.evaluate('return [...document.querySelectorAll(".win-title")].map(t => t.textContent).includes("冒烟沙箱 OK")')) === true);
  check('沙箱：AI 方法清单来自探针，app_call 经 guest 执行 handler',
    sbx.aiListed === true && sbx.aiCall === true && sbx.aiSetting === 'hi', JSON.stringify(sbx));

  const gone = await page.evaluate(`
    const { processMgr } = await import('/src/kernel/process.js');
    for (const p of [...processMgr.procs.values()]) if (p.appId === 'smoke-sbx') processMgr.kill(p.pid);
    await new Promise(r => setTimeout(r, 300));
    return document.querySelectorAll('iframe.nova-sandbox').length;
  `);
  check('沙箱：kill 后 iframe 已回收', gone === 0, String(gone));

  /* 工作台 @ 跳符号 + package.json 脚本芯片：真实 UI 走一遍 */
  const symJump = await page.evaluate(`
    const { vfs } = await import('/src/system/services/fs.js');
    const { registry } = await import('/src/system/services/apps.js');
    const dir = '/home/User/符号演示';
    await vfs.ensureDir(dir + '/src');
    await vfs.write(dir + '/src/app.js', 'export function bootApp() {\\n  return 1;\\n}\\nexport class Panel {\\n  render() {}\\n}\\n');
    await vfs.write(dir + '/notes.md', '# 说明文档\\n## 安装步骤\\n');
    await vfs.write(dir + '/package.json', JSON.stringify({ name: 'demo', scripts: { dev: 'vite', test: 'node --test' } }));
    await vfs.write('/system/workbench.json', JSON.stringify({ root: dir, tabs: [], active: null, cmds: [] }));
    const p = await registry.launch('workbench');
    await new Promise(r => setTimeout(r, 900));
    const win = p && p.windows[p.windows.length - 1];
    if (!win) return { err: '工作台未启动' };
    const root = win.el.querySelector('.wb-root');
    const emptyEdit = win.el.querySelector('.wb-empty-edit');
    const editWrap = win.el.querySelector('.wb-editwrap');
    const initial = {
      empty: emptyEdit ? getComputedStyle(emptyEdit).display : 'missing',
      edit: editWrap ? getComputedStyle(editWrap).display : 'missing',
    };
    const chips = [...win.el.querySelectorAll('.wb-chip')].map(c => c.textContent.trim());
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true }));
    await new Promise(r => setTimeout(r, 200));
    const inp = win.el.querySelector('.wb-qo-inp');
    if (!inp) return { err: 'Ctrl+P 面板未出现', chips };
    inp.value = '@boot';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 900));
    const rows = [...win.el.querySelectorAll('.wb-qo-row')].map(r => r.textContent.trim());
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise(r => setTimeout(r, 500));
    const tabs = [...win.el.querySelectorAll('.wb-tab')].map(t => t.textContent.trim());
    await vfs.rm(dir, { toTrash: false });
    return { chips, rows, tabs, initial };
  `);
  check('工作台：未打开文件时只显示空引导，不露出空编辑区',
    symJump.initial?.empty === 'flex' && symJump.initial?.edit === 'none', JSON.stringify(symJump.initial));
  check('工作台：package.json scripts 渲染成一键芯片',
    Array.isArray(symJump.chips) && symJump.chips.includes('dev') && symJump.chips.includes('test'), JSON.stringify(symJump));
  check('工作台：@ 检索命中项目符号', Array.isArray(symJump.rows) && symJump.rows.some(r => /bootApp/.test(r)), JSON.stringify(symJump));
  check('工作台：回车后打开对应文件标签', Array.isArray(symJump.tabs) && symJump.tabs.some(t => /app\.js/.test(t)), JSON.stringify(symJump));

  /* 编辑器手感：查找替换 / 自动缩进 / 括号配对 / 注释 / 撤销 / 命令面板 */
  const ed = await page.evaluate(`
    const { vfs } = await import('/src/system/services/fs.js');
    const { registry } = await import('/src/system/services/apps.js');
    const { ipc } = await import('/src/kernel/bus.js');
    const { settings } = await import('/src/system/services/settings.js');
    const { processMgr } = await import('/src/kernel/process.js');
    const dir = '/home/User/编辑器验证';
    await vfs.ensureDir(dir);
    await vfs.write(dir + '/sample.js', 'alpha beta\\nbeta gamma\\nbeta');
    await vfs.write('/system/workbench.json', JSON.stringify({ root: dir, tabs: [], active: null, cmds: [] }));
    processMgr.killByApp('workbench');   // singleton 按进程判重：先杀进程，setup 才会重读项目根
    await registry.launch('workbench');
    await new Promise(r => setTimeout(r, 700));
    ipc.emit('workbench/open', { path: dir + '/sample.js' });
    await new Promise(r => setTimeout(r, 700));
    const win = [...document.querySelectorAll('.win')].find(w => w.querySelector('.wb-root'));
    const ta = win.querySelector('.wb-ta');
    const out = {};
    const key = (k, opts = {}) => ta.dispatchEvent(new KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, opts)));

    /* 查找 */
    key('f', { ctrlKey: true });
    await new Promise(r => setTimeout(r, 200));
    const fb = win.querySelector('.wb-fb');
    out.findVisible = !!fb && !fb.hidden;
    const q = fb.querySelector('.wb-fb-in');
    q.value = 'beta'; q.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 200));
    out.count = fb.querySelector('.wb-fb-count').textContent;
    out.marks = fb.parentElement.querySelectorAll('.wb-mark').length;
    q.focus();
    q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 150));
    out.countAfterNext = fb.querySelector('.wb-fb-count').textContent;
    out.selection = ta.value.slice(ta.selectionStart, ta.selectionEnd);

    /* 替换全部 */
    key('h', { ctrlKey: true });
    await new Promise(r => setTimeout(r, 150));
    const rIn = fb.querySelectorAll('.wb-fb-in')[1];
    rIn.value = 'BETA';
    [...fb.querySelectorAll('.wb-fb-btn')].find(b => b.textContent === '全部').click();
    await new Promise(r => setTimeout(r, 250));
    out.afterReplace = ta.value;

    /* 撤销：execCommand 写回必须保住原生撤销栈 */
    ta.focus();
    document.execCommand('undo');
    await new Promise(r => setTimeout(r, 200));
    out.afterUndo = ta.value;

    /* 自动缩进 + 撑开空括号 */
    ta.value = 'function f() {'; ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus(); ta.setSelectionRange(14, 14);
    key('Enter');
    await new Promise(r => setTimeout(r, 120));
    out.autoIndent = JSON.stringify(ta.value);
    ta.value = 'function g() {}'; ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus(); ta.setSelectionRange(14, 14);
    key('Enter');
    await new Promise(r => setTimeout(r, 120));
    out.expandBrace = JSON.stringify(ta.value);

    /* 括号配对与跳过 */
    ta.value = ''; ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus();
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: '(', bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 120));
    out.pair = JSON.stringify(ta.value);

    /* 注释开关 */
    ta.value = 'const a = 1;\\nconst b = 2;'; ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus(); ta.setSelectionRange(0, ta.value.length);
    key('/', { ctrlKey: true });
    await new Promise(r => setTimeout(r, 150));
    out.commented = ta.value;
    key('/', { ctrlKey: true });
    await new Promise(r => setTimeout(r, 150));
    out.uncommented = ta.value === 'const a = 1;\\nconst b = 2;';

    /* 命令面板（快捷键挂在 .wb-root 上，事件要从编辑区冒泡上去） */
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'P', ctrlKey: true, shiftKey: true, bubbles: true }));
    await new Promise(r => setTimeout(r, 250));
    const pal = win.querySelector('.wb-pal');
    out.paletteOpen = !!pal && !pal.hidden;
    out.paletteTotal = pal ? pal.querySelectorAll('.wb-pal-row').length : 0;
    out.paletteHints = pal ? [...pal.querySelectorAll('.wb-pal-hint')].map(h => h.textContent).filter(Boolean).length : 0;
    const pin = pal.querySelector('.wb-pal-in');
    pin.value = '替换'; pin.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 200));
    out.paletteRows = [...pal.querySelectorAll('.wb-pal-row')].map(r => r.textContent.trim()).slice(0, 3);

    /* 面包屑与状态栏 */
    out.crumbs = [...win.querySelectorAll('.wb-crumb')].map(c => c.textContent);
    out.status = win.querySelector('.wb-status').textContent.replace(/\\s+/g, ' ').slice(0, 90);

    /* AI 内联编辑入口：Ollama 预设允许无 key，Ctrl+K 应唤起指令条，Esc 关闭 */
    out.aiToolbar = [...win.querySelectorAll('.wb-toolbar .wb-btn')].some(b => b.textContent.trim() === 'AI 编辑');
    settings.set('ai.provider', 'ollama');
    key('k', { ctrlKey: true });
    await new Promise(r => setTimeout(r, 250));
    const bar = win.querySelector('.wb-ai-bar');
    out.aiBarOpen = !!bar;
    out.aiPlaceholder = bar ? (bar.querySelector('.wb-ai-inp')?.placeholder || '') : '';
    try {
      const inp = bar?.querySelector('.wb-ai-inp');
      inp?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    } catch (e) { out.aiBarErr = String(e && e.message || e); }
    await new Promise(r => setTimeout(r, 150));
    out.aiBarClosedByKey = !win.querySelector('.wb-ai-bar');
    if (!out.aiBarClosedByKey) {
      [...(win.querySelector('.wb-ai-bar')?.querySelectorAll('button') || [])].find(b => b.textContent.trim() === '取消')?.click();
      await new Promise(r => setTimeout(r, 150));
    }
    out.aiBarClosed = !win.querySelector('.wb-ai-bar');

    /* AI 编辑闭环（mock 模型）：生成 diff → 应用 → 编辑器更新 → Ctrl+Z 可撤销 */
    const aiMod = await import('/src/system/services/ai.js');
    const realChat = aiMod.ai.chat;
    aiMod.ai.chat = async () => ({
      text: '\`\`\`nova-edit\\n' + JSON.stringify({ edits: [{ path: 'sample.js', find: 'const a = 1;', replace: 'const a = 42;' }], note: 'mock 修改' }) + '\\n\`\`\`',
      model: 'mock',
    });
    ta.value = 'const a = 1;\\nconst b = 2;';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus(); ta.setSelectionRange(0, 0);
    key('k', { ctrlKey: true });
    await new Promise(r => setTimeout(r, 200));
    const aiInp = win.querySelector('.wb-ai-inp');
    aiInp.value = '把 a 改成 42';
    aiInp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 600));
    const review = win.querySelector('.wb-ai-review');
    out.aiReview = !!review;
    out.aiDiffRows = review ? review.querySelectorAll('.wb-ai-drow.add, .wb-ai-drow.del').length : 0;
    out.aiNote = review ? (review.querySelector('.wb-ai-note')?.textContent || '') : '';
    const applyBtn = review ? [...review.querySelectorAll('.wb-ai-card .btn')].find(b => b.textContent.trim() === '应用') : null;
    applyBtn?.click();
    await new Promise(r => setTimeout(r, 300));
    out.aiApplied = ta.value;
    out.aiDirty = !!win.querySelector('.wb-tab.dirty');
    ta.focus();
    document.execCommand('undo');
    await new Promise(r => setTimeout(r, 200));
    out.aiUndo = ta.value;
    out.aiStatus = review ? (review.querySelector('.wb-ai-dstatus')?.textContent || '') : '';
    [...(review?.querySelectorAll('.wb-ai-rhead .wb-btn') || [])].find(b => b.textContent.trim() === '关闭')?.click();
    await new Promise(r => setTimeout(r, 100));
    out.aiReviewClosed = !win.querySelector('.wb-ai-review');
    aiMod.ai.chat = realChat;

    await vfs.rm(dir, { toTrash: false });
    return out;
  `);
  check('编辑器：Ctrl+F 打开查找条并统计命中', ed.findVisible === true && /^1\/3$/.test(ed.count), JSON.stringify(ed).slice(0, 200));
  check('编辑器：命中处渲染覆盖层方块', ed.marks === 3, ed.marks);
  check('编辑器：Enter 跳到下一处并选中', /2\/3/.test(ed.countAfterNext) && ed.selection === 'beta', `${ed.countAfterNext} / ${ed.selection}`);
  check('编辑器：全部替换生效', ed.afterReplace === 'alpha BETA\nBETA gamma\nBETA', JSON.stringify(ed.afterReplace));
  check('编辑器：Ctrl+Z 能撤销替换（保住原生撤销栈）', ed.afterUndo === 'alpha beta\nbeta gamma\nbeta', JSON.stringify(ed.afterUndo));
  check('编辑器：回车继承缩进', ed.autoIndent === '"function f() {\\n  "', ed.autoIndent);
  check('编辑器：空括号回车撑成三行', ed.expandBrace === '"function g() {\\n  \\n}"', ed.expandBrace);
  check('编辑器：括号自动配对', ed.pair === '"()"', ed.pair);
  check('编辑器：Ctrl+/ 注释与还原', ed.commented === '//const a = 1;\n//const b = 2;' && ed.uncommented === true, JSON.stringify(ed.commented));
  check('编辑器：命令面板列出全部动作', ed.paletteTotal >= 18, ed.paletteTotal);
  check('编辑器：命令面板可打开并模糊过滤', ed.paletteOpen === true && ed.paletteRows.some(r => r.includes('替换')), JSON.stringify(ed));
  check('编辑器：命令面板显示快捷键提示', ed.paletteHints >= 10, ed.paletteHints);
  check('编辑器：面包屑显示路径分段', Array.isArray(ed.crumbs) && ed.crumbs.length >= 2 && ed.crumbs[ed.crumbs.length - 1] === 'sample.js', JSON.stringify(ed.crumbs));
  check('编辑器：状态栏含缩进/换行/语言控件', /缩进/.test(ed.status) && /换行/.test(ed.status) && /语言|JavaScript|纯文本/.test(ed.status), ed.status);
  check('编辑器：工具栏有 AI 编辑入口', ed.aiToolbar === true, JSON.stringify(ed).slice(0, 200));
  check('编辑器：Ctrl+K 唤起 AI 指令条、Esc 关闭', ed.aiBarOpen === true && ed.aiBarClosedByKey === true && ed.aiBarClosed === true, JSON.stringify({ open: ed.aiBarOpen, byKey: ed.aiBarClosedByKey, closed: ed.aiBarClosed, bar: ed.aiPlaceholder, err: ed.aiBarErr }));
  check('编辑器：AI 指令条提示选区/整文件范围', /选中|整文件/.test(ed.aiPlaceholder || ''), ed.aiPlaceholder);
  check('编辑器：AI 编辑生成逐行 diff 预览', ed.aiReview === true && ed.aiDiffRows >= 2 && /mock/.test(ed.aiNote || ''), JSON.stringify({ review: ed.aiReview, rows: ed.aiDiffRows, note: ed.aiNote }));
  check('编辑器：应用 AI 修改写入编辑器并标脏', ed.aiApplied === 'const a = 42;\nconst b = 2;' && ed.aiDirty === true, JSON.stringify({ v: ed.aiApplied, dirty: ed.aiDirty }));
  check('编辑器：AI 应用可 Ctrl+Z 撤销', ed.aiUndo === 'const a = 1;\nconst b = 2;', JSON.stringify(ed.aiUndo));
  check('编辑器：diff 审核面板可关闭', ed.aiReviewClosed === true, String(ed.aiReviewClosed));

  /* 应用全量：真实渲染 + 关闭无残留 */
  const sweep = await page.evaluate(`
    const { registry } = await import('/src/system/services/apps.js');
    const { processMgr } = await import('/src/kernel/process.js');
    const { wm } = await import('/src/system/services/wm.js');
    const ids = registry.list().filter(a => !a._user).map(a => a.id);
    const bad = [];
    for (const id of ids) {
      try {
        const p = await registry.launch(id);
        await new Promise(r => setTimeout(r, 220));
        const win = p && p.windows[p.windows.length - 1];
        /* 应用可挂 win.body（常规）或 win.el（工作台这类要占满窗口的布局），两者都算渲染 */
        const nodes = win ? win.el.querySelectorAll('*').length : -1;
        if (!p || p.state !== 'running' || nodes < 1) bad.push(id + '(' + (p ? p.state : 'null') + ',' + nodes + ')');
      } catch (e) { bad.push(id + '(throw:' + String(e.message).slice(0, 40) + ')'); }
    }
    const opened = document.querySelectorAll('.win').length;
    for (const p of [...processMgr.procs.values()]) processMgr.kill(p.pid);
    await new Promise(r => setTimeout(r, 900));
    return { total: ids.length, bad, opened, left: document.querySelectorAll('.win').length, wmLeft: wm.windows.size, procsLeft: processMgr.list().length };
  `);
  check(`应用全量：${sweep.total} 个内置应用真实渲染且关闭无残留`,
    sweep.bad.length === 0 && sweep.opened >= sweep.total && sweep.left === 0 && sweep.wmLeft === 0,
    `bad=${JSON.stringify(sweep.bad)} opened=${sweep.opened} left=${sweep.left} wm=${sweep.wmLeft} procs=${sweep.procsLeft}`);

  /* Nova 浏览器把内网站点走 /proxy 框架显示，且 iframe 带 allow-same-origin：
     若代理与系统同源，被框架的页面就能直读我们的 IndexedDB。修复方式是把代理放到兄弟
     origin（localhost ↔ 127.0.0.1）。这里验证隔离前提成立。 */
  /* AI 系统操作：窗口 / 虚拟桌面 / 通用界面 snapshot + ref 点击（真实计算器 7+5=12） */
  const aiOps = await page.evaluate(`
    const { toolMethods } = await import('/src/system/shell/aipanel/tools.js');
    const { wm } = await import('/src/system/services/wm.js');
    const open = await toolMethods.execTool.call(toolMethods, { action: 'open_app', app: 'calculator' });
    const wid = wm.windowsOf('calculator')[0]?.id;
    const snap = await toolMethods.execTool.call(toolMethods, { action: 'ui', op: 'snapshot', window: wid });
    const find = (s, label) => { for (const line of s.split('\\n')) { const m = line.match(/^(e\\d+) <button> "(.*?)"/); if (m && m[2] === label) return m[1]; } return null; };
    let ok = open.ok && snap.ok;
    let s = snap.summary;
    for (const label of ['7', '+', '5', '=']) {
      const ref = find(s, label);
      const r = ref ? await toolMethods.execTool.call(toolMethods, { action: 'ui', op: 'click', window: wid, ref }) : { ok: false, summary: 'missing ' + label };
      if (!r.ok) { ok = false; break; }
      s = (await toolMethods.execTool.call(toolMethods, { action: 'ui', op: 'snapshot', window: wid })).summary;
    }
    const win = wm.windows.get(wid);
    const state = win ? win.state : '';
    const mv = await toolMethods.execTool.call(toolMethods, { action: 'window', op: 'to_workspace', window: wid, workspace: 2 });
    const back = await toolMethods.execTool.call(toolMethods, { action: 'window', op: 'focus', window: wid });
    const ws = wm.current;
    const listed = await toolMethods.execTool.call(toolMethods, { action: 'list_windows' });
    wm.setWorkspace(0);
    return { ok, display: s.includes('12'), state, mv: mv.ok, back: back.ok, ws, listed: listed.ok, wid };
  `);
  check('AI 操作：窗口/桌面工具 + snapshot 后点击计算器 7+5=12',
    aiOps.ok && aiOps.display && aiOps.mv && aiOps.back && aiOps.listed && aiOps.ws === 1, JSON.stringify(aiOps));
  await page.evaluate(`
    const { processMgr } = await import('/src/kernel/process.js');
    for (const p of [...processMgr.procs.values()]) processMgr.kill(p.pid);
    await new Promise(r => setTimeout(r, 300));
    return true;
  `);

  /* AI 应用方法：list_app_functions + app_call（应用自己声明的语义方法，不再逐控件点击） */
  const appFn = await page.evaluate(`
    const { toolMethods } = await import('/src/system/shell/aipanel/tools.js');
    const list = await toolMethods.execTool.call(toolMethods, { action: 'list_app_functions' });
    const detail = await toolMethods.execTool.call(toolMethods, { action: 'list_app_functions', app: 'calculator' });
    const c1 = await toolMethods.execTool.call(toolMethods, { action: 'app_call', app: 'calculator', method: 'clear' });
    const c2 = await toolMethods.execTool.call(toolMethods, { action: 'app_call', app: 'calculator', method: 'set_expression', args: { expression: '(12+3)*4' } });
    return { listOk: list.ok, listed: list.summary.includes('calculator — 计算器：press(key)') && list.summary.includes('app_call {"app"'), declared: /个应用声明/.test(list.summary), detailOk: detail.ok && detail.summary.includes('press(key)') && detail.summary.includes('参数 key'), c1: c1.ok, c2: c2.ok, sixty: c2.summary.includes('60') };
  `);
  check('AI 应用方法：list_app_functions 目录 + app_call 计算器表达式得到 60',
    appFn.listOk && appFn.listed && appFn.declared && appFn.detailOk && appFn.c1 && appFn.c2 && appFn.sixty, JSON.stringify(appFn));
  await page.evaluate(`
    const { processMgr } = await import('/src/kernel/process.js');
    for (const p of [...processMgr.procs.values()]) processMgr.kill(p.pid);
    await new Promise(r => setTimeout(r, 300));
    return true;
  `);

  /* AI 自动审批：开启后无需逐张点「执行」，自动执行工具 → 回传结果 → 续写 */
  const autoApprove = await page.evaluate(`
    const { aiPanel } = await import('/src/system/shell/aipanel.js');
    const { ai } = await import('/src/system/services/ai.js');
    const { settings } = await import('/src/system/services/settings.js');
    const { vfs } = await import('/src/system/services/fs.js');
    if (!aiPanel.root) aiPanel.init();
    for (let i = 0; i < 60 && !aiPanel.autoBtn.textContent; i++) await new Promise(r => setTimeout(r, 50));
    const prevAuto = settings.get('ai.agent.autoApprove', false);
    const prevHistory = settings.get('ai.history', true);
    const prevCur = aiPanel.cur;
    const origChat = ai.chat;
    settings.set('ai.agent.autoApprove', false);
    const offText = aiPanel.autoBtn.textContent;
    aiPanel.autoBtn.click();
    const clickedOn = settings.get('ai.agent.autoApprove', false) === true;
    const onText = aiPanel.autoBtn.textContent;
    const path = '/home/User/自动审批-' + Date.now() + '.md';
    const fence = String.fromCharCode(96).repeat(3);
    const reply1 = '好的。\\n' + fence + 'nova-tool\\n' + JSON.stringify({ action: 'write_file', path, content: '自动审批通过' }) + '\\n' + fence;
    const calls = [];
    let n = 0;
    ai.chat = async (payload) => {
      calls.push(JSON.parse(JSON.stringify(payload)));
      n++;
      if (n === 1) return { text: reply1, model: 'mock-auto', inTokens: 10, outTokens: 5 };
      return { text: '已写入，完成。', model: 'mock-auto', inTokens: 8, outTokens: 3 };
    };
    const sess = { id: 'auto-e2e-' + Date.now(), title: '自动审批测试', created: Date.now(), messages: [] };
    let result = {};
    try {
      settings.set('ai.history', false);
      aiPanel.sessions.unshift(sess);
      aiPanel.cur = 0;
      aiPanel.renderAll();
      aiPanel._streamReply(sess, 0);
      for (let i = 0; i < 200 && !(sess.messages.length >= 3 && !aiPanel._busy); i++) await new Promise(r => setTimeout(r, 50));
      result = {
        offText, clickedOn, onText,
        chatCalls: calls.length,
        messages: sess.messages.length,
        toolResult: sess.messages[0]?.toolResults?.[0] || null,
        file: await vfs.read(path).catch(() => null),
        buttonsLeft: aiPanel.msgsEl.querySelectorAll('.ai-tool-btns button').length,
        resultText: aiPanel.msgsEl.querySelector('.ai-tool-result')?.textContent || '',
        sentBack: calls.some(arr => arr.some(m => typeof m.content === 'string' && m.content.includes('[工具执行结果]'))),
        promptMentionsAuto: (calls[0]?.[0]?.content || '').includes('「AI 自动审批」已开启'),
        idle: aiPanel._busy === false,
      };
    } finally {
      ai.chat = origChat;
      await vfs.rm(path, { toTrash: false }).catch(() => {});
      aiPanel.sessions = aiPanel.sessions.filter(x => x !== sess);
      aiPanel.cur = prevCur;
      aiPanel._toolRun = null; aiPanel._autoRun = null;
      settings.set('ai.agent.autoApprove', prevAuto);
      settings.set('ai.history', prevHistory);
      aiPanel.renderAll();
    }
    return result;
  `);
  check('AI 自动审批：面板头部按钮可切换开关，设置同步生效',
    autoApprove.offText === '自动审批：关' && autoApprove.clickedOn === true && autoApprove.onText === '自动审批：开', JSON.stringify(autoApprove));
  check('AI 自动审批：开启后无需点「执行」也能写入文件（确认卡没有按钮）',
    autoApprove.chatCalls === 2 && autoApprove.messages === 3 && autoApprove.toolResult?.ok === true
    && autoApprove.file === '自动审批通过' && autoApprove.buttonsLeft === 0 && autoApprove.idle === true,
    JSON.stringify(autoApprove).slice(0, 500));
  check('AI 自动审批：结果自动回传模型续写，系统提示声明自动审批已开启',
    autoApprove.sentBack === true && autoApprove.promptMentionsAuto === true && autoApprove.resultText.includes('已写入'),
    JSON.stringify(autoApprove).slice(0, 500));

  const frameOrigin = await page.evaluate(`
    const sib = location.origin.includes('127.0.0.1')
      ? location.origin.replace('127.0.0.1', 'localhost')
      : location.origin.replace('localhost', '127.0.0.1');
    const f = document.createElement('iframe');
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    f.src = sib + '/index.html';
    document.body.append(f);
    await new Promise(r => setTimeout(r, 1500));
    let readable = false;
    try { readable = !!f.contentDocument; } catch (e) { readable = false; }
    const loaded = !!f.contentWindow;
    f.remove();
    return { sib, readable, loaded };
  `);
  check('浏览器代理：兄弟 origin 与系统互相读不到 DOM（同源漏洞已闭合）',
    frameOrigin.readable === false, JSON.stringify(frameOrigin));

  /* 清理测试应用与文件 */
  await page.evaluate(`
    const { vfs } = await import('/src/system/services/fs.js');
    const { registry } = await import('/src/system/services/apps.js');
    await vfs.rm('/apps/smoke-sbx', { toTrash: false });
    if (vfs.stat('/home/User/冒烟.json')) await vfs.rm('/home/User/冒烟.json', { toTrash: false });
    await registry.loadUserApps();
    return true;
  `);

  const noise = page.consoleEvents.filter(e => !/\/host\/|favicon|manifest.webmanifest/i.test(JSON.stringify(e)));
  check('运行期：控制台无未预期错误', noise.length === 0, noise.slice(0, 2).map(e => String(e.text).slice(0, 160)).join(' | '));

  if (fail) {
    try {
      const out = path.join(os.tmpdir(), 'nova-browser-smoke.png');
      fs.writeFileSync(out, await page.screenshot());
      console.log('     失败现场截图: ' + out);
    } catch { /* 截图失败不影响结论 */ }
  }
} catch (e) {
  console.log('FAIL 真浏览器冒烟执行异常: ' + (e && e.message));
  fail++;
} finally {
  try { await page.close(); } catch { /* noop */ }
}

console.log(fail === 0 ? '\nBROWSER-SMOKE 全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
