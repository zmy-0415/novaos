/* 终端：宿主桥接类命令（host / ports / run）
 * run 的流式任务与取消句柄经 core 暴露给应用层（关窗时要能停掉本机进程）。 */
import { escapeHtml } from '../../../system/sdk/dom.js';
import { vfs } from '../../../system/sdk/fs.js';

/** 轮询 /host/job，把新增输出按整行刷到终端；Ctrl+C 时取消任务 */
async function streamJob(core, adapter, jobId) {
  const mk = () => ({ buf: '' });
  const feed = (st, text, cls) => {
    st.buf += text.replace(/\r\n?/g, '\n');
    const i = st.buf.lastIndexOf('\n');
    if (i < 0) return;
    const chunk = st.buf.slice(0, i);
    st.buf = st.buf.slice(i + 1);
    if (cls) core.print(`<span class="${cls}">${escapeHtml(chunk)}</span>`); else core.printText(chunk);
  };
  const flush = (st, cls) => {
    if (!st.buf) return;
    const chunk = st.buf;
    st.buf = '';
    if (cls) core.print(`<span class="${cls}">${escapeHtml(chunk)}</span>`); else core.printText(chunk);
  };
  const o = mk(), e = mk();
  let cancelled = false;
  core.setJobAbort(() => { cancelled = true; adapter.cancelJob(jobId).catch(() => { }); });
  try {
    for (;;) {
      const r = await adapter.pollJob(jobId);
      if (r.out) feed(o, r.out);
      if (r.err) feed(e, r.err, 't-warn');
      if (r.done) {
        flush(o); flush(e, 't-warn');
        if (cancelled) core.print('<span class="t-warn">^C 已中止</span>');
        else if (r.timedOut) core.print('<span class="t-warn">（超时已终止）</span>');
        else if (r.code) core.print(`<span class="t-dim">退出码 ${r.code}</span>`);
        return;
      }
      await new Promise(res => setTimeout(res, 120));
    }
  } catch (err) {
    core.printText(`run: ${err?.message || err}`);
  } finally {
    core.setJobAbort(null);
  }
}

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
      desc: '在本机执行命令（流式输出，Ctrl+C 中止）', usage: 'run <命令行>',
      async run(a, raw) {
        const line = raw.replace(/^\s*run\s+/, '').trim();
        if (!line) return core.printText('用法: run <命令行>（例如 run git status）');
        const { hostfs } = await import('../../../system/sdk/index.js');
        const info = await hostfs.probe();
        if (!info) return core.print('<span class="t-warn">run: 未检测到宿主桥接</span> —— 需要用 start.ps1 启动');
        const hostCwd = vfs.hostPathOf(core.cwd) || info.home || undefined;
        const adapter = hostfs.adapter();
        core.print(`<span class="t-dim">$ ${escapeHtml(line)}</span>`);
        /* 优先走 /host/job 流式任务；老服务器没有这个端点时回退到一次性 exec */
        if (!core.jobApiDisabled()) {
          let jobId = null;
          try { jobId = await adapter.startJob(line, { cwd: hostCwd, timeoutMs: 120000 }); }
          catch (e) {
            if (/404|未知桥接端点/.test(String(e?.message || e))) core.disableJobApi();
            else return core.printText(`run: ${e.message}`);
          }
          if (jobId) return streamJob(core, adapter, jobId);
        }
        try {
          const r = await adapter.exec(line, { cwd: hostCwd, timeoutMs: 120000 });
          if (r.stdout) core.printText(r.stdout.replace(/\n$/, ''));
          if (r.stderr) core.print(`<span class="t-warn">${escapeHtml(r.stderr.replace(/\n$/, ''))}</span>`);
          if (r.timedOut) core.print('<span class="t-warn">（超时已终止）</span>');
          else if (r.code) core.print(`<span class="t-dim">退出码 ${r.code}</span>`);
        } catch (e) { core.printText(`run: ${e.message}`); }
      },
    },
  };
}
