/* 宿主命令执行：流式 /host/job + 同步 /host/exec 回退。
 * 终端内置命令找不到时也走这里，让 mvn / npm / git / ssh 等真实命令可用。
 */
import { escapeHtml } from '../../../system/sdk/dom.js';
import { vfs } from '../../../system/sdk/fs.js';
import { hostfs } from '../../../system/sdk/hostfs.js';

/** 轮询 /host/job，按整行刷到终端；Ctrl+C 时取消任务 */
export async function streamJob(core, adapter, jobId, { prefix = 'run' } = {}) {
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
    core.printText(`${prefix}: ${err?.message || err}`);
  } finally {
    core.setJobAbort(null);
  }
}

export function hostCwdFor(core, info) {
  return vfs.hostPathOf(core.cwd) || info.home || undefined;
}

/** 在真实宿主 shell 中执行一整行；不解析管道（宿主 shell 自己处理）。 */
export async function runHostLine(core, line, { timeoutMs = 0, label = true, prefix = 'host' } = {}) {
  const cmdline = String(line ?? '').trim();
  if (!cmdline) return false;
  const info = await hostfs.probe();
  if (!info) {
    core.print(`<span class="t-warn">${escapeHtml(prefix)}: 未检测到宿主桥接</span> —— 需要用 start.ps1 启动（它提供 /host API，可在本机 shell 执行命令）。`);
    return false;
  }
  const hostCwd = hostCwdFor(core, info);
  /* v2 宿主允许 timeoutMs=0 表示长期运行；老服务器会把 0 夹成 1s，需回退默认值 */
  const effectiveTimeout = timeoutMs === 0 ? (Number(info.version) >= 2 ? 0 : 120000) : timeoutMs;
  if (label) core.print(`<span class="t-dim">[host] ${escapeHtml(hostCwd || '')} · $ ${escapeHtml(cmdline)}</span>`);
  const adapter = hostfs.adapter();
  if (!core.jobApiDisabled()) {
    let jobId = null;
    try { jobId = await adapter.startJob(cmdline, { cwd: hostCwd, timeoutMs: effectiveTimeout }); }
    catch (e) {
      if (/404|未知桥接端点/.test(String(e?.message || e))) core.disableJobApi();
      else { core.printText(`${prefix}: ${e?.message || e}`); return false; }
    }
    if (jobId) { await streamJob(core, adapter, jobId, { prefix }); return true; }
  }
  try {
    const r = await adapter.exec(cmdline, { cwd: hostCwd, timeoutMs: effectiveTimeout || 120000 });
    if (r.stdout) core.printText(r.stdout.replace(/\n$/, ''));
    if (r.stderr) core.print(`<span class="t-warn">${escapeHtml(r.stderr.replace(/\n$/, ''))}</span>`);
    if (r.timedOut) core.print('<span class="t-warn">（超时已终止）</span>');
    else if (r.code) core.print(`<span class="t-dim">退出码 ${r.code}</span>`);
    return true;
  } catch (e) { core.printText(`${prefix}: ${e?.message || e}`); return false; }
}
