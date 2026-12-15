/* 终端命令表装配 —— 把各分组命令合并成一张表，并补齐 help / neofetch / dir。
 * 顺序即 help 的输出顺序：分组必须按原表的先后拼接。
 * core 是应用层显式传给命令的 API（打印、路径、cwd、清屏、退出…），命令不读全局变量。 */
import { escapeHtml } from '../../../system/sdk/dom.js';
import { env, fmtBytes, fmtDuration } from '../../../system/sdk/env.js';
import { vfs } from '../../../system/sdk/fs.js';
import { processMgr } from '../../../system/sdk/process.js';
import { users } from '../../../system/sdk/users.js';
import { createFsCommands } from './commands-fs.js';
import { createArchiveCommands } from './commands-archive.js';
import { createAiCommands } from './commands-ai.js';
import { createHostCommands } from './commands-host.js';
import { createShellCommands } from './commands-shell.js';
import { neofetch } from './extras.js';

/** 系统信息类命令（date / whoami / uptime / ps / kill / df） */
function systemInfoCommands(core) {
  return {
    date: { desc: '当前日期时间', run() { core.printText(new Date().toLocaleString('zh-CN', { dateStyle: 'full', timeStyle: 'medium' })); } },
    whoami: { desc: '当前用户', run() { core.printText(users.currentUser()?.name || '-'); } },
    uptime: { desc: '系统运行时长', run() { core.printText(`已运行 ${fmtDuration(env.uptimeMs())}，共 ${processMgr.list().length} 个进程`); } },
    ps: {
      desc: '进程列表',
      run() {
        const rows = processMgr.list().map(p =>
          `<span class="t-cyan">${String(p.pid).padEnd(6)}</span>${escapeHtml(p.app.title).padEnd(14)}<span class="t-dim">${p.state} · ${p.windows.length} 窗口 · ${fmtDuration(Date.now() - p.startedAt)}</span>`);
        core.print(rows.length ? rows.join('<br>') : '(无运行中的进程)');
      },
    },
    kill: {
      desc: '结束进程', usage: 'kill <pid>',
      run(a) {
        const pid = parseInt(a[0], 10);
        if (!pid) return core.printText('用法: kill <pid>');
        if (processMgr.procs.has(pid)) { processMgr.kill(pid); core.printText(`进程 ${pid} 已结束`); }
        else core.printText(`kill: 找不到进程 ${pid}`);
      },
    },
    df: {
      desc: '存储用量',
      async run() {
        const st = await env.storage();
        const u = vfs.usageStats('/');
        core.printText(`文件系统    已用        总量`);
        core.printText(`novaos      ${fmtBytes(st.usage || u.bytes).padEnd(10)}  ${st.quota ? fmtBytes(st.quota) : '未知'}`);
        if (u.largeFiles) core.printText(`大文件      ${u.largeFiles} 个 / ${fmtBytes(u.largeBytes)}（正文经 OPFS 直存，IndexedDB 仅存元数据）`);
        try {
          /* 走文件系统服务而不是直接摸驱动：内核负责把 blob 端口用量翻译回来 */
          const op = await vfs.blobUsage();
          if (op.available && op.files) core.printText(`OPFS        ${op.files} 个大对象 / ${fmtBytes(op.bytes)}`);
        } catch { /* OPFS 不可用 */ }
      },
    },
  };
}

export function createCommands(core) {
  const cmds = {
    help: {
      desc: '显示本帮助',
      run() {
        const rows = Object.entries(cmds)
          .filter(([k]) => k !== 'help')
          .map(([k, v]) => `<span class="t-cmd">${k.padEnd(10)}</span><span class="t-dim">${escapeHtml(v.desc || '')}</span>`);
        core.print(`<span class="t-cmd">help</span><span class="t-dim">显示本帮助</span>`);
        core.print(rows.join('<br>'));
        core.print('<span class="t-dim">非内置命令（git / mvn / npm / node …）会交给真实宿主 shell；!命令 可强制走宿主，run 也可执行。</span>');
      },
    },
    ...createFsCommands(core),
    ...systemInfoCommands(core),
    ...createArchiveCommands(core),
    ...createAiCommands(core),
    ...createHostCommands(core),
    ...createShellCommands(core),
  };
  cmds.neofetch = { desc: '系统信息', run: () => neofetch(core.print) };
  cmds.dir = { desc: '同 ls', run: (a) => cmds.ls.run(a) };
  return cmds;
}
