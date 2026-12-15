/* NovaOS 主引导 —— 组合根（Composition Root）
 *
 * 这是**唯一**同时认识四个层的地方：它挑选驱动、注入内核端口、按阶段拉起系统层，
 * 最后把桌面交给用户。其余模块只允许按 kernel → driver → system → software 的方向依赖。
 *
 * 启动顺序是声明式的（system/boot/pipeline.js）：
 *   每个阶段可并发跑互不依赖的任务，单个任务失败不拖垮整条链，
 *   关键任务失败才进入致命错误屏。阶段耗时由管线自动打点。
 */
import { db } from './driver/storage.idb.js';
import { vfs } from './system/services/fs.js';
import { users } from './system/services/users.js';
import { ipc } from './kernel/bus.js';
import { settings } from './system/services/settings.js';
import { registry } from './system/services/apps.js';
import { wm } from './system/services/wm.js';
import { initHotkeys } from './system/services/hotkeys.js';
import { notify } from './system/services/notify.js';
import { setLauncher } from './system/services/fileops.js';
import { sound, setVolume } from './driver/audio.web.js';
import { bootScreen } from './system/shell/boot.js';
import { Login } from './system/shell/login.js';
import { desktop } from './system/shell/desktop.js';
import { taskbar } from './system/shell/taskbar.js';
import { startMenu } from './system/shell/startmenu.js';
import { actionCenter } from './system/shell/actioncenter.js';
import { power } from './system/shell/power.js';
import { seedFirstRun, ensureUserDirs } from './system/shell/seed.js';
import { tabLock } from './system/services/tablock.js';
import { perms } from './system/services/perms.js';
import { bootPerf } from './system/services/bootperf.js';
import { crashlog } from './system/services/crashlog.js';
import { initPermsUI } from './system/shell/permsui.js';
import { installProcessHost } from './system/services/process-host.js';
import { processMgr } from './kernel/process.js';
import { runPipeline, task } from './system/boot/pipeline.js';

const $id = (x) => document.getElementById(x);

/* AI 面板（800+ 行）不进开机模块图：首次唤起时才 import，再原样重放这次唤起 */
let aiPanelLoading = null;
function lazyAiPanel(payload) {
  if (!aiPanelLoading) {
    aiPanelLoading = import('./system/shell/aipanel.js').then(m => { m.aiPanel.init(); return m.aiPanel; });
  }
  aiPanelLoading
    .then(() => ipc.emit('shell/toggle-ai', payload))
    .catch(e => { aiPanelLoading = null; console.warn('[nova] AI 面板加载失败:', e); });
}

/* 任务视图仅在第一次唤起时加载：小但非首屏必需，不占开机模块图 */
let taskViewLoading = null;
function toggleTaskView() {
  if (!taskViewLoading) {
    taskViewLoading = import('./system/shell/taskview.js').then(m => {
      m.taskView.init();
      return m.taskView;
    });
  }
  taskViewLoading
    .then(tv => tv.toggle())
    .catch(e => { taskViewLoading = null; console.warn('[nova] 任务视图加载失败:', e); });
}

/* ---------------- 启动阶段声明 ---------------- */
function buildPhases(ctx) {
  return [
    /* 1. 内核底座：存储驱动 + 多标签互斥 */
    { id: 'storage', label: '挂载存储驱动 …', tasks: [task('db', async () => { ctx.storageOk = await db.init(); }, { critical: true })] },
    {
      id: 'lock', label: '获取存储锁 …', tasks: [task('tablock', async () => {
        const lock = await tabLock.acquire();
        if (!lock.acquired) {
          await tabLock.confirmTakeover();
          ctx.boot.appendLog('已接管存储（其他标签页转为只读）', { color: '#ffd166' });
        }
      })],
    },

    /* 2. 内核对象：文件系统 → 账户（后者依赖前者） */
    { id: 'fs', label: '挂载虚拟文件系统 …', tasks: [task('vfs', () => vfs.init(), { critical: true })] },
    { id: 'users', label: '加载用户账户 …', tasks: [task('users', () => users.init(), { critical: true })] },

    /* 3. 系统服务：设置 → 权限 → AI（串行，有数据依赖） */
    { id: 'settings', label: '读取系统设置 …', tasks: [task('settings', () => settings.init())] },
    { id: 'security', label: '装配权限中心 …', tasks: [task('perms', () => perms.init())] },
    /* AI 用量、宿主挂载、调度/备份/端口监听都不参与首屏：
     * 用动态 import 让它们离开开机静态模块图（拆分后模块数变多，这里补回来） */
    {
      id: 'ai', label: '载入 AI 用量 …', tasks: [task('ai', async () => {
        const { ai } = await import('./system/services/ai.js');
        await ai.init();
      })],
    },

    /* 4. 宿主桥：可用则恢复上次挂载的本机目录 */
    {
      id: 'host', label: '探测本机桥接 …', tasks: [task('mounts', async () => {
        const { mounts } = await import('./system/services/mounts.js');
        await mounts.init();
      })],
    },

    /* 5. 外壳骨架：窗口、通知、电源、快捷键、权限 UI、应用清单 */
    {
      id: 'shell',
      label: '启动桌面环境 …',
      tasks: [
        task('window-manager', () => { wm.init($id('windows')); installProcessHost(); }),
        task('workspace', () => { wm.setWorkspace(Number(settings.get('activeWorkspace', 0)) || 0); }),
        task('registry', () => registry.init()),
        task('notify', () => notify.init()),
        task('power', () => power.init()),
        task('task-view', () => { ipc.on('shell/toggle-taskview', toggleTaskView); }),
        task('hotkeys', () => initHotkeys()),
        task('perms-ui', () => initPermsUI()),
        task('launcher', () => setLauncher((id, args, opts) => registry.launch(id, args, opts))),
        task('audio', () => {
          const apply = () => setVolume(settings.get('muted', false) ? 0 : settings.get('volume', 0.7));
          apply();
          ipc.on('sys/settings', ({ key }) => { if (key === 'volume' || key === 'muted') apply(); });
        }),
        task('ai-panel', () => {
          let off = ipc.on('shell/toggle-ai', (payload) => { off(); off = null; lazyAiPanel(payload); });
          ctx.offLazyAi = () => off?.();
        }),
      ],
    },

    /* 6. 登录：引导屏只反映真实进度，不再有固定等待 */
    {
      id: 'login',
      label: '等待用户登录 …',
      tasks: [task('login', async () => {
        /* 高优应用随登录界面并行预取（不建窗口） */
        Promise.allSettled([registry.resolve('explorer'), registry.resolve('terminal')]);
        await ctx.boot.waitReady();
        ctx.user = await Login.show({ mode: 'login' });
      }, { critical: true })],
    },

    /* 7. 用户数据：种子文件、标准目录、/apps 用户应用扫描（必须在登录后） */
    {
      id: 'seed',
      label: '准备用户目录 …',
      tasks: [task('seed', async () => {
        if (settings.get('firstRun', true)) {
          await seedFirstRun();
          settings.set('firstRun', false);
        }
        try { await ensureUserDirs(); } catch (e) { console.warn('[nova] 标准用户目录补建失败:', e); }
        try { await registry.loadUserApps(); } catch (e) { console.warn('[nova] 用户应用扫描失败:', e); }
      })],
    },

    /* 8. 桌面 */
    {
      id: 'desktop',
      label: '渲染桌面 …',
      tasks: [task('desktop', () => {
        desktop.init();
        taskbar.init();
        startMenu.init();
        startMenu.renderPinned();
        actionCenter.init();
        $id('desktop').hidden = false;
      })],
    },

    /* 9. 后台：全文索引预热（空闲时做，不阻塞开机） */
    {
      id: 'idle',
      label: '后台预热 …',
      tasks: [task('warm', () => {
        const idle = (fn) => (typeof requestIdleCallback === 'function'
          ? requestIdleCallback(fn, { timeout: 8000 })
          : setTimeout(fn, 1500));
        idle(async () => {
          for (const id of ['editor', 'calculator', 'settings', 'taskmgr', 'gallery', 'about']) {
            registry.resolve(id).catch(() => { });
          }
          try {
            const { warmIndex } = await import('./system/services/fsindex.js');
            warmIndex();
          } catch (e) { console.warn('[nova] 全文索引预热失败:', e); }
        });
      })],
    },

    /* 10. 常驻服务：定时任务、自动快照、端口监听 */
    {
      id: 'agents',
      label: '启动系统服务 …',
      tasks: [
        task('scheduler', async () => { const { scheduler } = await import('./system/services/scheduler.js'); await scheduler.init(); }),
        task('backup', async () => { const { startAutoBackup } = await import('./system/services/backup.js'); startAutoBackup(); }),
        task('devports', async () => { const { devports } = await import('./system/services/devports.js'); devports.start(); }),
      ],
    },
  ];
}

/* ---------------- 启动后：会话恢复与提示 ---------------- */
function afterBoot(ctx) {
  bootPerf.finish().then(rec => {
    ctx.boot.appendLog(`桌面可交互 · ${bootPerf.describe(rec)}`);
    console.log(`%cNovaOS%c 开机计时: ${bootPerf.describe(rec)}`, 'color:#4cc2ff;font-weight:bold', '');
  }).catch(() => { });

  const session = settings.get('session', []);
  if (session.length) {
    setTimeout(async () => {
      for (const s of session) {
        try { await registry.launch(s.appId, s.args || {}, { rect: s.rect, state: s.state }); } catch (e) { console.warn(e); }
      }
      notify.push({ title: '会话已恢复', body: `已还原上次打开的 ${session.length} 个窗口`, icon: 'info', source: 'NovaOS' });
    }, 350);
  } else {
    setTimeout(() => notify.push({
      title: `欢迎来到 NovaOS，${ctx.user?.name || 'User'}`,
      body: '单击桌面图标开始探索；右键桌面可新建文件与更换壁纸。',
      icon: 'info', source: 'NovaOS',
    }), 700);
  }

  if (!ctx.storageOk) {
    setTimeout(() => notify.push({
      title: '持久化存储不可用',
      body: '浏览器未开放 IndexedDB（隐私模式或策略限制），新建的文件刷新后会丢失。',
      icon: 'info', source: 'NovaOS',
    }), 1500);
  }

  /* 认证降级必须可见：非安全上下文下会静默退化为伪随机盐 + 旧摘要 */
  const weakAuth = users.authWeakness();
  if (weakAuth) {
    setTimeout(() => notify.push({
      title: '登录凭据强度受限',
      body: `${weakAuth}。请改用 https 或 http://127.0.0.1 访问。`,
      icon: 'alert', source: 'NovaOS', timeout: 12000,
    }), 1800);
    console.warn('[nova] 认证降级:', weakAuth);
  }

  /* 兜底持久化：关闭、隐藏标签页时都尽力落盘。
     顺序：窗口会话 → 设置（两者都经过 300–500ms 防抖，直接退出会丢）→ VFS 脏节点。 */
  const flush = () => {
    try {
      if (tabLock.readOnly) return;
      processMgr.flushSession();
      settings.flush().then(() => vfs.flush()).catch(() => { });
    } catch { /* 退出路径不抛错 */ }
  };
  window.addEventListener('beforeunload', flush);
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
}

async function main() {
  const boot = bootScreen();
  bootPerf.mark('modules');   // 静态模块图（不含应用代码）求值完成

  crashlog.install((msg) => boot.showFatal(msg));

  /* 屏蔽浏览器原生右键菜单；输入框保留原生菜单（粘贴/拼写） */
  window.addEventListener('contextmenu', e => {
    if (e.defaultPrevented) return;
    if (e.target.closest?.('input, textarea, [contenteditable="true"]')) return;
    e.preventDefault();
  }, false);

  const ctx = { boot, storageOk: true, user: null, offLazyAi: null };

  /* 请求持久化存储：降低浏览器在空间紧张时清除 IndexedDB 的概率 */
  try { navigator.storage?.persist?.(); } catch { }

  const { failures } = await runPipeline(buildPhases(ctx), ctx, {
    log: (label) => boot.appendLog(label),
    mark: (phase) => {
      if (phase === 'shell') bootPerf.mark('shell');
      if (phase === 'desktop') bootPerf.mark('desktop');
    },
    onFailure: ({ phase, task: taskId, error }) => {
      /* 失败隔离：记日志 + 上报，继续跑后面的阶段 */
      console.warn(`[nova] 启动任务失败 ${phase}/${taskId}:`, error?.message || error);
      crashlog.record(`启动任务失败 ${phase}/${taskId}: ${error?.message || error}`, { source: 'boot', stack: error?.stack, toast: false });
    },
  });

  if (failures.length) boot.appendLog(`⚠ ${failures.length} 个启动任务降级运行`, { color: '#ffd166' });
  boot.appendLog(`内核与服务就绪 · 应用 ×${registry.list().length}`, { color: '#7ad' });

  afterBoot(ctx);

  console.log('%cNovaOS%c 已启动 · 进程就绪', 'color:#4cc2ff;font-weight:bold', '');
}

main().catch(err => {
  console.error('[nova] 启动失败', err);
  const boot = document.getElementById('boot-screen');
  boot.hidden = false;
  boot.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'boot-center';
  const h = document.createElement('h2');
  h.style.marginBottom = '10px';
  h.textContent = '启动失败';
  const pre = document.createElement('pre');
  pre.className = 'mono';
  pre.style.cssText = 'color:#9aa;white-space:pre-wrap;text-align:left;max-width:80vw;max-height:60vh;overflow:auto;font-size:12px';
  pre.textContent = String(err?.stack || err?.message || err);
  wrap.append(h, pre);
  boot.append(wrap);
});
