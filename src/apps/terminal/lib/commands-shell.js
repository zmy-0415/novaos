/* 终端：shell 自身与系统集成命令（clear / cron / history / pkg / theme / 彩蛋 / exit）
 * 清屏、历史、字符雨、关窗等副作用都从 core 调用，避免命令表摸应用的闭包变量。 */
import { escapeHtml } from '../../../system/sdk/dom.js';
import { vfs } from '../../../system/sdk/fs.js';
import { settings } from '../../../system/sdk/settings.js';
import { power } from '../../../system/sdk/power.js';

export function createShellCommands(core) {
  return {
    clear: { desc: '清屏', run() { core.clearScreen(); } },
    cron: {
      desc: '定时任务 list/add/rm/run', usage: 'cron add <分 时 日 月 周> <notify|open|command|backup> [参数…]',
      async run(a) {
        const { scheduler } = await import('../../../system/sdk/index.js');
        const [sub, ...rest] = a;
        if (!sub || sub === 'list') {
          const rows = scheduler.list();
          if (!rows.length) return core.printText('（无定时任务。用法: cron add "*/5 * * * *" notify 提醒 喝水）');
          for (const t of rows) {
            core.print(`<span class="t-cyan">${escapeHtml(t.id)}</span>  <span class="t-dim">[${escapeHtml(t.owner)}]</span> ${escapeHtml(t.cron)}  ${escapeHtml(t.type)} · ${escapeHtml(t.name)} <span class="t-dim">下次 ${escapeHtml(t.nextText)}${t.valid ? '' : ' · 表达式无效'}</span>`);
          }
          return;
        }
        if (sub === 'add') {
          const expr = rest.slice(0, 5).join(' ');
          const type = rest[5];
          const args1 = rest.slice(6);
          if (!type) return core.printText('用法: cron add "<分 时 日 月 周>" <notify|open|command|backup> [参数…]\n  notify <标题> [正文] · open <应用ID> [JSON参数] · command <命令…> · backup');
          let payload = {};
          if (type === 'notify') payload = { title: args1[0] || '定时提醒', body: args1.slice(1).join(' ') };
          else if (type === 'open') {
            payload = { appId: args1[0] };
            try { if (args1[1]) payload.args = JSON.parse(args1.slice(1).join(' ')); } catch { return core.printText('cron: 应用参数必须是合法 JSON'); }
          }
          else if (type === 'command') payload = { command: args1.join(' ') };
          else if (type === 'backup') payload = {};
          else return core.printText(`cron: 未知任务类型: ${type}（可用 notify/open/command/backup）`);
          try {
            const t = await scheduler.add({ cron: expr, type, payload });
            core.print(`已添加 <span class="t-cyan">${escapeHtml(t.id)}</span>  ${escapeHtml(t.name)} <span class="t-dim">${escapeHtml(t.cron)} · 下次 ${escapeHtml(t.nextText)}</span>`);
          } catch (e) { core.printText(`cron: ${e.message}`); }
          return;
        }
        if (sub === 'rm' || sub === 'remove') {
          if (!rest[0]) return core.printText('用法: cron rm <任务ID>（先 cron list 查看ID）');
          try { await scheduler.remove(rest[0]); core.printText('任务已删除'); }
          catch (e) { core.printText(`cron: ${e.message}`); }
          return;
        }
        if (sub === 'run') {
          if (!rest[0]) return core.printText('用法: cron run <任务ID>');
          try { await scheduler.runNow(rest[0]); core.printText('已触发一次'); }
          catch (e) { core.printText(`cron: ${e.message}`); }
          return;
        }
        core.printText(`cron: 未知子命令: ${sub}（可用 list/add/rm/run）`);
      },
    },
    history: {
      desc: '命令历史（-c 清空）', usage: 'history [-c]',
      run(a) {
        if (a[0] === '-c') { core.clearHistory(); return core.printText('历史已清空'); }
        core.historyLines().forEach((h, i) => core.print(`<span class="t-dim">${String(i + 1).padStart(3)}</span>  ${escapeHtml(h)}`));
      },
    },
    pkg: {
      desc: '应用包：pkg install <文件.napkg> / pkg list / pkg remove <id>', usage: 'pkg install|list|remove',
      async run(a) {
        const sub = a[0] || 'list';
        const { installDialog } = await import('../../../system/sdk/index.js');
        if (sub === 'install') {
          const p = a[1] && core.resolvePath(a[1]);
          if (!p || !/\.napkg$/i.test(p)) return core.printText('用法: pkg install <路径.napkg>');
          if (!vfs.stat(p)) return core.printText(`pkg: 文件不存在: ${p}`);
          const r = await installDialog(p);
          if (r) core.printText(`✔ 已${r.replaced ? '更新' : '安装'} ${r.id} v${r.version} — 在开始菜单启动`);
          return;
        }
        if (sub === 'remove' || sub === 'uninstall') {
          const { registry } = await import('../../../system/sdk/index.js');
          const app = registry.get(a[1]);
          if (!app || !app._user) return core.printText(`pkg: 未找到用户应用: ${a[1] || '(缺 id)'}`);
          const target = app._pkg || app._srcFile;
          await vfs.rm(target, { toTrash: false });
          core.printText(`已卸载: ${app.title || app.id}`);
          return;
        }
        if (sub === 'list') {
          const { registry } = await import('../../../system/sdk/index.js');
          const userApps = registry.list().filter(x => x._user);
          if (!userApps.length) return core.printText('（没有已安装的用户应用 / 应用包）');
          for (const app of userApps) {
            core.printText(`${app.id.padEnd(20)} ${app.version ? 'v' + app.version : 'v-'}  ${app._pkg ? '包' : '单文件'}  ${app.title}`);
          }
          return;
        }
        core.printText(`pkg: 未知子命令: ${sub}（可用 install/list/remove）`);
      },
    },
    theme: {
      desc: '切换主题 dark|light', usage: 'theme <dark|light>',
      run(a) {
        const t = a[0] === 'light' ? 'light' : 'dark';
        settings.set('theme', t);
        core.printText(`主题已切换为 ${t === 'dark' ? '深色' : '浅色'}`);
      },
    },
    sudo: { desc: '（彩蛋）', run() { core.print('<span class="t-warn">nova user 不在 sudoers 文件中。该事件已被报告。（其实并没有）</span>'); } },
    matrix: { desc: '（彩蛋）字符雨', run() { core.matrix(); } },
    bsod: { desc: '（彩蛋）你确定？', run() { power.bsod(); } },
    lock: { desc: '锁屏', run() { power.lock(); } },
    reboot: { desc: '重启系统', run() { power.restart(); } },
    shutdown: { desc: '关机', run() { power.shutdown(); } },
    exit: { desc: '关闭终端', run() { core.closeWindow(); } },
  };
}
