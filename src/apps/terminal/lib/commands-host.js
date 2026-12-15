/* 终端：宿主桥接类命令（host / ports / run）
 * 真正的宿主执行在 hostexec.js；app.js 对未内置的命令也走同一套流式任务 / 取消逻辑。 */
import { escapeHtml } from '../../../system/sdk/dom.js';
import { runHostLine } from './hostexec.js';

export function createHostCommands(core) {
  return {
    host: {
      desc: '本机桥接：状态 / 挂载 / 卸载', usage: 'host [status|mount <本机目录> [挂载点]|pick|unmount <挂载点>]',
      async run(a) {
        const { hostfs } = await import('../../../system/sdk/index.js');
        const { mounts } = await import('../../../system/sdk/index.js');
        const sub = a[0] || 'status';
        if (sub === 'status') {
          const info = await hostfs.probe();
          if (!info) {
            core.print('<span class="t-warn">未检测到宿主桥接</span> —— 需要用 start.ps1 启动（它提供 /host API）。');
            if (hostfs.canPickDirectory()) core.printText('可用 host pick 通过目录选择器挂载（只读写，不能执行命令）。');
            return;
          }
          core.printText(`宿主桥接：可用 · ${info.platform || 'unknown'} · 主目录 ${info.home || '-'}`);
          const list = mounts.list();
          if (!list.length) return core.printText('（当前没有挂载。用法: host mount <本机目录>）');
          for (const m of list) {
            core.print(`<span class="t-cyan">${escapeHtml(m.vfsPath)}</span> → ${escapeHtml(m.hostPath || '(目录句柄)')} <span class="t-dim">${m.kind}</span>`);
          }
          return;
        }
        if (sub === 'mount') {
          if (!a[1]) return core.printText('用法: host mount <本机目录> [挂载点]');
          if (!(await hostfs.probe())) return core.print('<span class="t-warn">未检测到宿主桥接</span>：请用 start.ps1 启动，或改用 host pick');
          try {
            const target = await mounts.mount(a[1], { vfsPath: a[2] ? core.resolvePath(a[2]) : null });
            core.print(`已挂载 <span class="t-cyan">${escapeHtml(a[1])}</span> → ${escapeHtml(target)}`);
          } catch (e) { core.printText(`host: ${e.message}`); }
          return;
        }
        if (sub === 'pick') {
          if (!hostfs.canPickDirectory()) return core.printText('host: 当前浏览器不支持目录选择器（File System Access API）');
          try { core.printText(`已挂载 → ${await mounts.pickAndMount()}`); }
          catch (e) { core.printText(`host: ${e.message}`); }
          return;
        }
        if (sub === 'unmount') {
          if (!a[1]) return core.printText('用法: host unmount <挂载点>');
          try { await mounts.unmount(core.resolvePath(a[1])); core.printText('已卸载'); }
          catch (e) { core.printText(`host: ${e.message}`); }
          return;
        }
        core.printText(`host: 未知子命令: ${sub}（可用 status/mount/pick/unmount）`);
      },
    },
    ports: {
      desc: '列出本机 TCP LISTEN 端口（可预览的回环服务）', usage: 'ports',
      async run() {
        const { hostfs } = await import('../../../system/sdk/index.js');
        if (!(await hostfs.probe())) return core.print('<span class="t-warn">ports: 未检测到宿主桥接</span> —— 需要用 start.ps1 启动');
        const ad = hostfs.adapter();
        if (!ad.ports) return core.printText('ports: 当前服务器版本不支持（请用最新 start.ps1 重启）');
        try {
          const { isPreviewable } = await import('../../../system/sdk/index.js');
          const rows = (await ad.ports()).filter(p => isPreviewable(p.address));
          if (!rows.length) return core.printText('(没有监听中的回环端口)');
          for (const p of rows) {
            core.print(`<span class="t-cyan">:${p.port}</span> ${escapeHtml(String(p.address))} · ${escapeHtml(p.proc || '未知进程')} <span class="t-dim">pid ${p.pid || '-'}</span> → http://127.0.0.1:${p.port}/`);
          }
          core.print('<span class="t-dim">提示: 任务栏端口条或 browser 应用可直接预览</span>');
        } catch (e) { core.printText(`ports: ${e.message}`); }
      },
    },
    run: {
      desc: '在真实宿主 shell 执行命令（流式输出，Ctrl+C 中止；等同 !命令）', usage: 'run <命令行>',
      async run(a, raw) {
        const line = raw.replace(/^\s*run\s+/, '').trim();
        if (!line) return core.printText('用法: run <命令行>（例如 run git status）');
        core.print(`<span class="t-dim">$ ${escapeHtml(line)}</span>`);
        await runHostLine(core, line, { timeoutMs: 0, label: false, prefix: 'run' });
      },
    },
  };
}
