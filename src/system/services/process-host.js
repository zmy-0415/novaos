/* NovaOS 系统层 —— 进程宿主装配
 *
 * 内核的进程管理器只认端口（kernel/ports.js 风格的注入），
 * 本模块是这些端口的**唯一装配点**：把窗口管理器、权限、会话、崩溃上报、
 * 沙箱宿主、图标与提示音接到内核上。
 *
 * 以前这些依赖是 kernel/process.js 里直接 import 的（7 条反向依赖），
 * 现在反过来由系统层注入，内核因此可以脱离浏览器单测。
 */
import { configureProcessHost } from '../../kernel/process.js';
import { wm } from './wm.js';
import { perms } from './perms.js';
import { settings } from './settings.js';
import { crashlog } from './crashlog.js';
import { sandbox } from './sandbox.js';
import { appIcon } from '../sdk/icons.js';
import { el } from '../sdk/dom.js';
import { sound } from '../../driver/audio.web.js';

/** 启动失败时在窗口内渲染重试面板（表现层属于系统层，不属于内核） */
function crashPanel(win, mod, err, act) {
  win.body.innerHTML = '';
  win.body.append(
    el('div', { class: 'app-crash' },
      el('div', { class: 'app-crash-ic', html: '⚠️' }),
      el('h3', { text: `${mod.title} 无法启动` }),
      el('p', { class: 'hint', text: String(err?.message || err) }),
      el('div', { class: 'row', style: { gap: '8px', marginTop: '14px' } },
        el('button', { class: 'btn', text: '关闭窗口', onclick: () => act.close() }),
        el('button', { class: 'btn primary', text: '重新启动', onclick: () => act.retry() }),
      ),
    ),
  );
}

let installed = false;

/**
 * 装配内核端口。幂等：重复调用只会覆盖同一批函数。
 * @returns {void}
 */
export function installProcessHost() {
  if (installed) return;
  installed = true;
  configureProcessHost({
    windows: {
      create: (opts) => wm.createWindow(opts),
      has: (id) => wm.windows.has(id),
      closeNow: (win) => wm.closeNow(win),
    },
    auth: { ctxFor: (app) => perms.ctxFor(app) },
    session: {
      load: () => settings.get('session', []),
      save: (list) => settings.set('session', list),
    },
    crash: { report: (msg, detail) => crashlog.record(msg, detail) },
    crashUI: (win, mod, err, act) => crashPanel(win, mod, err, act),
    sound: { error: () => sound.error() },
    icon: (appId, size) => appIcon(appId, size),
    sandbox,
  });
}
