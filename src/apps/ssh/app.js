import ai from './ai.js';
/* NovaOS 应用：SSH 工作台
 * 主机配置、远端命令（流式）、-L 本地端口转发、SFTP/SCP 文件浏览与传输。
 * 依赖宿主 OpenSSH；认证使用密钥或 ssh-agent（不保存密码）。
 */
import { el } from '../../system/sdk/dom.js';
import { vfs } from '../../system/sdk/fs.js';
import { hostfs } from '../../system/sdk/hostfs.js';
import { settings } from '../../system/sdk/settings.js';
import { useStyle } from '../../system/sdk/style.js';
import {
  targetOf, validateHost, validateTunnel, buildSshCommand, buildTunnelCommand,
  buildScpUpload, buildScpDownload, parseRemoteListing, remoteLsCommand,
  joinRemotePath, parentRemotePath,
} from './lib/ssh.js';

useStyle(import.meta.url);

const STORE = '/system/ssh.json';
const LAST_KEY = 'ssh.lastHost';
const TABS = [{ id: 'command', label: '远程命令' }, { id: 'tunnel', label: '端口转发' }, { id: 'sftp', label: 'SFTP 文件' }];
const HOST_FIELDS = [['name', '名称'], ['host', '主机'], ['port', '端口'], ['user', '用户名'], ['identityFile', '私钥文件（可选）']];

function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function fmtSize(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}
function tid() { return 'tun-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

export default {
  ai,
  id: 'ssh',
  title: 'SSH 工作台',
  width: 1080, height: 720, resizable: true,

  setup(ctx) {
    const { win } = ctx;
    win.body.classList.add('app-ssh');
    const st = {
      host: null, tc: null, platform: 'linux', hosts: [], activeHostId: '', tunnels: [],
      editing: null, tab: 'command', cmdJob: null, disposed: false,
      sftp: { cwd: '', entries: [], loading: false, loadedFor: '' },
      busyTunnel: new Set(),
    };

    const hostDot = el('span', { class: 'ssh-dot' });
    const hostBadge = el('span', { class: 'ssh-host-badge', text: '检查宿主…' });
    const hostSel = el('select', { class: 'ssh-select ssh-hostsel' });
    const newHostBtn = el('button', { class: 'ssh-btn ssh-primary', text: '+ 新建主机' });
    const editHostBtn = el('button', { class: 'ssh-btn', text: '编辑' });
    const delHostBtn = el('button', { class: 'ssh-btn ssh-danger-text', text: '删除' });
    const testHostBtn = el('button', { class: 'ssh-btn', text: '测试连接' });
    const top = el('div', { class: 'ssh-top' },
      el('div', { class: 'ssh-brand' }, hostDot, el('span', { text: 'SSH 工作台' })),
      hostSel, newHostBtn, editHostBtn, delHostBtn, testHostBtn, hostBadge);

    /* 主机表单 */
    const form = el('div', { class: 'ssh-form ssh-hidden' });
    const formTitle = el('div', { class: 'ssh-form-title' });
    const formGrid = el('div', { class: 'ssh-form-grid' });
    const hostInputs = {};
    for (const [key, label] of HOST_FIELDS) {
      const node = el('input', { class: 'ssh-input', type: key === 'port' ? 'number' : 'text', min: key === 'port' ? '1' : null, max: key === 'port' ? '65535' : null, spellcheck: 'false' });
      hostInputs[key] = node;
      formGrid.appendChild(el('label', { class: 'ssh-field' }, el('span', { text: label }), node));
    }
    const formError = el('div', { class: 'ssh-form-error' });
    const formHint = el('div', { class: 'ssh-form-hint', text: '认证使用 OpenSSH 私钥或 ssh-agent（BatchMode=yes，不弹密码）。首次连接自动接受新主机指纹（accept-new）。' });
    const saveHostBtn = el('button', { class: 'ssh-btn ssh-primary', text: '保存' });
    const cancelHostBtn = el('button', { class: 'ssh-btn', text: '取消' });
    form.append(formTitle, formGrid, el('div', { class: 'ssh-form-actions' }, saveHostBtn, cancelHostBtn, formError), formHint);

    /* Tabs */
    const tabBar = el('div', { class: 'ssh-tabs' });
    const panels = {};
    const stateLine = el('div', { class: 'ssh-status', text: '就绪' });
    for (const t of TABS) {
      const b = el('button', { class: 'ssh-tab', text: t.label });
      b.addEventListener('click', () => activateTab(t.id));
      tabBar.appendChild(b); t._btn = b;
    }
    function setStatus(text, cls = '') { stateLine.textContent = text; stateLine.className = 'ssh-status ' + cls; }

    /* ---- 远程命令 ---- */
    const cmdInput = el('input', { class: 'ssh-input ssh-cmd-input', placeholder: '远端 shell 命令，例如 uname -a；回车运行', spellcheck: 'false' });
    const runCmdBtn = el('button', { class: 'ssh-btn ssh-primary', text: '▶ 运行' });
    const stopCmdBtn = el('button', { class: 'ssh-btn ssh-danger', text: '■ 停止' });
    const cmdConsole = el('div', { class: 'ssh-console' });
    const commandPanel = el('section', { class: 'ssh-panel' },
      el('div', { class: 'ssh-row' }, cmdInput, runCmdBtn, stopCmdBtn),
      el('div', { class: 'ssh-hint', text: '命令在远端 shell 中执行，stdout / stderr 实时回传。不要运行需要交互输入的程序（如 vim、top）。' }),
      cmdConsole);
    panels.command = commandPanel;

    /* ---- 端口转发 ---- */
    const tunLocal = el('input', { class: 'ssh-input ssh-port', type: 'number', min: '1', max: '65535', placeholder: '本地端口' });
    const tunRemoteHost = el('input', { class: 'ssh-input', value: '127.0.0.1', placeholder: '远程主机' });
    const tunRemotePort = el('input', { class: 'ssh-input ssh-port', type: 'number', min: '1', max: '65535', placeholder: '远程端口' });
    const addTunnelBtn = el('button', { class: 'ssh-btn ssh-primary', text: '启动隧道' });
    const tunnelList = el('div', { class: 'ssh-tunnel-list' });
    const tunnelPanel = el('section', { class: 'ssh-panel' },
      el('div', { class: 'ssh-row' }, tunLocal, el('span', { class: 'ssh-dim', text: '→' }), tunRemoteHost, tunRemotePort, addTunnelBtn),
      el('div', { class: 'ssh-hint', text: '使用 ssh -N -L 127.0.0.1:<本地端口>:<远程主机>:<远程端口>，通过当前主机访问内网服务。关闭窗口会停止隧道。' }),
      tunnelList);
    panels.tunnel = tunnelPanel;

    /* ---- SFTP / SCP 文件 ---- */
    const sftpPath = el('input', { class: 'ssh-input ssh-sftp-path', placeholder: '远程目录（. 表示登录目录）', value: '.' });
    const refreshSftpBtn = el('button', { class: 'ssh-btn', text: '刷新' });
    const upSftpBtn = el('button', { class: 'ssh-btn', text: '上级' });
    const sftpInfo = el('span', { class: 'ssh-dim ssh-sftp-info', text: '未加载' });
    const sftpLocalFile = el('input', { class: 'ssh-input', placeholder: '本机文件路径（上传）' });
    const uploadBtn = el('button', { class: 'ssh-btn', text: '上传到当前目录' });
    const sftpLocalDir = el('input', { class: 'ssh-input', placeholder: '本机保存目录（下载）' });
    const sftpList = el('div', { class: 'ssh-sftp-list' });
    const sftpPanel = el('section', { class: 'ssh-panel' },
      el('div', { class: 'ssh-row' }, sftpPath, refreshSftpBtn, upSftpBtn, sftpInfo),
      el('div', { class: 'ssh-row' }, sftpLocalFile, uploadBtn, sftpLocalDir),
      el('div', { class: 'ssh-hint', text: '通过 SSH 会话浏览远端目录，scp 上传/下载文件。目录名可点击进入；本机目录留空则下载到宿主主目录。' }),
      sftpList);
    panels.sftp = sftpPanel;

    const root = el('div', { class: 'ssh-root' }, top, form, tabBar, commandPanel, tunnelPanel, sftpPanel, stateLine);
    win.body.appendChild(root);

    const isWin = () => st.platform === 'win32';
    function currentHost() { return st.hosts.find(h => h.id === st.activeHostId) || null; }
    function sshPath() { return st.tc?.tools?.ssh?.path || 'ssh'; }
    function longTimeout() { return Number(st.host?.version) >= 2 ? 0 : 600000; }
    function hostById(id) { return st.hosts.find(h => h.id === id) || null; }
    function activeHostLabel() {
      const h = currentHost();
      return h ? `${h.name} (${targetOf(h)}:${h.port})` : '';
    }
    function activateTab(id) {
      st.tab = id;
      for (const t of TABS) t._btn.classList.toggle('active', t.id === id);
      for (const [k, p] of Object.entries(panels)) p.classList.toggle('ssh-hidden', k !== id);
      if (id === 'sftp') maybeLoadSftp();
    }

    /* ---------------- 存储/主机 ---------------- */
    async function persist() {
      try {
        await vfs.write(STORE, JSON.stringify({
          version: 1, hosts: st.hosts,
          tunnels: st.tunnels.map(t => ({ id: t.id, hostId: t.hostId, localPort: t.localPort, remoteHost: t.remoteHost, remotePort: t.remotePort, bind: t.bind })),
        }, null, 2), { mime: 'application/json' });
      } catch (e) { setStatus('保存主机失败：' + (e?.message || e), 'error'); }
    }
    async function loadStore() {
      try {
        const d = JSON.parse(await vfs.read(STORE));
        if (Array.isArray(d?.hosts)) st.hosts = d.hosts.filter(h => h && h.id);
        if (Array.isArray(d?.tunnels)) {
          st.tunnels = d.tunnels.filter(t => t && t.id).map(t => ({ ...t, _jobId: null, _status: 'stopped', _error: '' }));
        }
      } catch { st.hosts = []; st.tunnels = []; }
      const last = settings.get(LAST_KEY, '');
      if (!st.hosts.some(h => h.id === st.activeHostId)) st.activeHostId = st.hosts.find(h => h.id === last)?.id || st.hosts[0]?.id || '';
    }
    function renderHosts() {
      clear(hostSel);
      hostSel.appendChild(el('option', { value: '' }, st.hosts.length ? '选择主机…' : '还没有主机'));
      for (const h of st.hosts) hostSel.appendChild(el('option', { value: h.id }, `${h.name} · ${targetOf(h)}:${h.port}`));
      hostSel.value = st.activeHostId;
      const has = !!currentHost();
      editHostBtn.disabled = !has; delHostBtn.disabled = !has; testHostBtn.disabled = !has;
    }
    function openHostForm(host = null) {
      st.editing = host ? { ...host } : { id: '', name: '', host: '', port: 22, user: '', identityFile: '' };
      formTitle.textContent = host ? `编辑主机 · ${host.name}` : '新建 SSH 主机';
      for (const [k] of HOST_FIELDS) hostInputs[k].value = st.editing[k] ?? '';
      formError.textContent = ''; form.classList.remove('ssh-hidden');
      setStatus(host ? '编辑主机后保存。' : '填写主机信息，使用密钥或 ssh-agent 认证。');
    }
    function closeHostForm() { st.editing = null; form.classList.add('ssh-hidden'); }
    function readHostForm() {
      const d = { ...(st.editing || {}) };
      for (const [k] of HOST_FIELDS) d[k] = k === 'port' ? Number(hostInputs[k].value) : hostInputs[k].value.trim();
      return d;
    }
    function selectHost(id) {
      st.activeHostId = id; settings.set(LAST_KEY, id); renderHosts();
      st.sftp = { cwd: '', entries: [], loading: false, loadedFor: '' };
      sftpPath.value = '.'; renderSftp();
      if (st.tab === 'sftp') maybeLoadSftp();
      const h = currentHost();
      setStatus(h ? `当前主机：${h.name} · ${targetOf(h)}:${h.port}` : '请选择或新建主机。');
    }
    async function probeHost() {
      st.host = await hostfs.probe({ force: true });
      if (!st.host) { hostBadge.textContent = '宿主未连接'; hostBadge.className = 'ssh-host-badge bad'; return false; }
      hostBadge.textContent = '宿主在线 · v' + (st.host.version || '?'); hostBadge.className = 'ssh-host-badge ok';
      if (st.host.platform === 'win32') st.platform = 'win32';
      if (!st.tc) {
        try {
          const r = await hostfs.adapter().toolchains();
          if (r?.ok) { st.tc = r; st.platform = r.platform || 'linux'; }
        } catch { /* ssh fallback */ }
      }
      return true;
    }
    async function ensureHost() {
      if (st.host) return true;
      if (!await probeHost()) { setStatus('未连接宿主桥接，请用 start.ps1 启动 NovaOS。', 'warn'); return false; }
      return true;
    }
    async function testHost() {
      const h = currentHost(); if (!h) { setStatus('请先选择主机。', 'warn'); return; }
      if (!await ensureHost()) return;
      setStatus(`正在测试 ${h.name}…`, 'busy');
      try {
        const r = await hostfs.adapter().exec(buildSshCommand({ sshPath: sshPath(), host: h, remoteCommand: 'echo NOVA_SSH_OK', platform: st.platform }), { cwd: st.host.home || undefined, timeoutMs: 30000 });
        if (r.code === 0 && /NOVA_SSH_OK/.test(r.stdout || '')) setStatus(`SSH 连接成功 · ${h.name}`, 'ok');
        else setStatus(`SSH 连接失败（退出码 ${r.code}）：${(r.stderr || r.stdout || '').trim().slice(0, 500)}`, 'error');
      } catch (e) { setStatus('SSH 连接失败：' + (e?.message || e), 'error'); }
    }

    /* ---------------- 远端命令 ---------------- */
    function appendCmdChunk(text, err) {
      if (!text) return;
      const span = el('span', { class: err ? 'ssh-stderr' : 'ssh-stdout' });
      span.textContent = text; cmdConsole.appendChild(span);
      cmdConsole.scrollTop = cmdConsole.scrollHeight;
    }
    function updateCmdButtons() {
      runCmdBtn.disabled = !!st.cmdJob; stopCmdBtn.disabled = !st.cmdJob;
    }
    async function runCommand() {
      if (st.cmdJob) return;
      const h = currentHost(); if (!h) { setStatus('请先选择或新建 SSH 主机。', 'warn'); return; }
      const command = cmdInput.value.trim(); if (!command) { setStatus('请输入远端命令。', 'warn'); return; }
      if (!await ensureHost()) return;
      const line = buildSshCommand({ sshPath: sshPath(), host: h, remoteCommand: command, platform: st.platform });
      const head = el('div', { class: 'ssh-loghead' }); head.textContent = `── ${new Date().toLocaleTimeString('zh-CN')} · ${h.name} ──`; cmdConsole.appendChild(head);
      const cmdLine = el('div', { class: 'ssh-cmdlog' }); cmdLine.textContent = '$ ' + line; cmdConsole.appendChild(cmdLine);
      setStatus('正在连接并执行远端命令…', 'busy');
      let jobId;
      try { jobId = await hostfs.adapter().startJob(line, { cwd: st.host.home || undefined, timeoutMs: longTimeout() }); }
      catch (e) { appendCmdChunk(`启动失败：${e?.message || e}\n`, true); setStatus('启动失败：' + (e?.message || e), 'error'); return; }
      const job = { id: jobId, stopped: false }; st.cmdJob = job; updateCmdButtons();
      for (;;) {
        if (st.disposed || st.cmdJob !== job) break;
        let r;
        try { r = await hostfs.adapter().pollJob(jobId); }
        catch (e) { appendCmdChunk(`\n连接中断：${e?.message || e}\n`, true); setStatus('连接中断', 'error'); st.cmdJob = null; updateCmdButtons(); break; }
        if (st.cmdJob !== job) break;
        if (r.out) appendCmdChunk(r.out, false);
        if (r.err) appendCmdChunk(r.err, true);
        if (r.done) {
          st.cmdJob = null; updateCmdButtons();
          if (job.stopped) setStatus('命令已停止', 'warn');
          else if (r.timedOut) setStatus('命令超时已终止', 'error');
          else if (r.code) setStatus(`命令退出 · 退出码 ${r.code}`, 'error');
          else setStatus('命令完成（退出码 0）', 'ok');
          appendCmdChunk(`\n[退出码 ${r.code ?? -1}]\n`, 'ssh-dim');
          break;
        }
        await sleep(130);
      }
    }
    function stopCommand() {
      const job = st.cmdJob; if (!job) return;
      job.stopped = true; setStatus('正在停止…', 'busy');
      hostfs.adapter().cancelJob(job.id).catch(e => setStatus('停止失败：' + (e?.message || e), 'error'));
    }

    /* ---------------- 端口转发 ---------------- */
    function updateTunnelViews() { renderTunnels(); }
    function renderTunnels() {
      clear(tunnelList);
      if (!st.tunnels.length) { tunnelList.appendChild(el('div', { class: 'ssh-empty', text: '还没有端口转发。填写本地端口与远程目标，点击“启动隧道”。' })); return; }
      for (const t of st.tunnels) {
        const h = hostById(t.hostId); const active = !!t._jobId;
        const status = active ? '运行中' : (t._status === 'error' ? '启动失败' : '已停止');
        const card = el('div', { class: 'ssh-tunnel' + (active ? ' active' : '') },
          el('div', { class: 'ssh-tunnel-main' },
            el('span', { class: 'ssh-tunnel-route' }, el('b', { class: 'ssh-mono', text: '127.0.0.1:' + t.localPort }), ' → ', el('span', { text: `${t.remoteHost}:${t.remotePort}` })),
            el('span', { class: 'ssh-tunnel-host', text: h ? `${h.name} · ${targetOf(h)}` : '（主机已删除）' }),
            el('span', { class: 'ssh-tunnel-state' + (active ? ' on' : '') , text: status }),
            el('span', { class: 'ssh-spacer' }),
            active ? el('button', { class: 'ssh-btn ssh-danger', text: '停止', onclick: () => stopTunnel(t) })
              : el('button', { class: 'ssh-btn', text: '启动', onclick: () => startSavedTunnel(t) }),
            el('button', { class: 'ssh-btn ssh-danger-text', text: '删除', onclick: () => removeTunnel(t) }),
          ));
        if (t._error) card.appendChild(el('div', { class: 'ssh-tunnel-error', text: t._error }));
        tunnelList.appendChild(card);
      }
    }
    async function startTunnelObject(t) {
      if (t._jobId) return;
      const h = hostById(t.hostId); if (!h) { setStatus('隧道所属主机不存在。', 'warn'); return; }
      if (!await ensureHost()) return;
      setStatus('正在启动端口转发…', 'busy');
      let jobId;
      try {
        jobId = await hostfs.adapter().startJob(buildTunnelCommand({ sshPath: sshPath(), host: h, ...t, platform: st.platform }), { cwd: st.host.home || undefined, timeoutMs: longTimeout() });
      } catch (e) { t._status = 'error'; t._error = '启动失败：' + (e?.message || e); setStatus(t._error, 'error'); renderTunnels(); return; }
      t._jobId = jobId; t._status = 'running'; t._error = ''; renderTunnels();
      setStatus(`隧道已启动：127.0.0.1:${t.localPort} → ${t.remoteHost}:${t.remotePort}`, 'ok');
      void watchTunnel(t);
    }
    async function startSavedTunnel(t) {
      if (!t.hostId) { t.hostId = st.activeHostId; }
      if (st.busyTunnel.has(t.id)) return; st.busyTunnel.add(t.id);
      try { await startTunnelObject(t); } finally { st.busyTunnel.delete(t.id); }
    }
    async function addTunnel() {
      const h = currentHost(); if (!h) { setStatus('请先选择主机。', 'warn'); return; }
      const t = { id: tid(), hostId: h.id, localPort: Number(tunLocal.value), remoteHost: tunRemoteHost.value.trim() || '127.0.0.1', remotePort: Number(tunRemotePort.value), bind: '127.0.0.1', _jobId: null, _status: 'stopped', _error: '' };
      const errors = validateTunnel(t); if (errors.length) { setStatus('端口转发：' + errors.join('；'), 'warn'); return; }
      st.tunnels.push(t); await persist();
      tunLocal.value = ''; tunRemotePort.value = '';
      await startTunnelObject(t);
    }
    function stopTunnel(t) {
      if (!t._jobId) return;
      t._stopping = true; setStatus('正在停止隧道…', 'busy');
      hostfs.adapter().cancelJob(t._jobId).catch(e => setStatus('停止隧道失败：' + (e?.message || e), 'error'));
    }
    function removeTunnel(t) {
      if (t._jobId) { setStatus('请先停止该隧道再删除。', 'warn'); return; }
      st.tunnels = st.tunnels.filter(x => x !== t); void persist(); renderTunnels();
    }
    async function watchTunnel(t) {
      const jobId = t._jobId;
      let lastErr = '';
      while (t._jobId === jobId && !st.disposed) {
        let r;
        try { r = await hostfs.adapter().pollJob(jobId); }
        catch (e) { if (t._jobId === jobId) { t._jobId = null; t._status = 'error'; t._error = '连接中断：' + (e?.message || e); renderTunnels(); } return; }
        if (t._jobId !== jobId) return;
        if (r.err) lastErr = (lastErr + r.err).slice(-500).trim();
        if (r.done) {
          t._jobId = null; t._status = (t._stopping || r.code === 0) ? 'stopped' : 'error';
          if (t._status === 'error') t._error = lastErr || `ssh 退出码 ${r.code ?? -1}`;
          t._stopping = false; renderTunnels();
          setStatus(t._status === 'error' ? `隧道 ${t.localPort} 已停止：${t._error.slice(0, 220)}` : `隧道 ${t.localPort} 已停止`, t._status === 'error' ? 'error' : '');
          return;
        }
        await sleep(500);
      }
    }

    /* ---------------- SFTP / SCP ---------------- */
    function renderSftp() {
      clear(sftpList);
      const s = st.sftp;
      sftpInfo.textContent = s.cwd ? s.cwd : (s.loading ? '加载中…' : '未加载');
      if (s.loading) { sftpList.appendChild(el('div', { class: 'ssh-empty', text: '正在读取远端目录…' })); return; }
      if (!s.entries.length) { sftpList.appendChild(el('div', { class: 'ssh-empty', text: currentHost() ? '目录为空，或点击“刷新”读取当前主机目录。' : '请先选择 SSH 主机。' })); return; }
      for (const e of s.entries) {
        const nameBtn = el('button', { class: 'ssh-sftp-name', title: e.link || e.name });
        nameBtn.textContent = (e.isDir ? '▸ ' : e.isLink ? '↪ ' : '· ') + e.name + (e.isLink && e.link ? ` → ${e.link}` : '');
        if (e.isDir) nameBtn.addEventListener('click', () => { sftpPath.value = joinRemotePath(s.cwd || s.cwd || '/', e.name); void loadSftp(); });
        else nameBtn.addEventListener('click', () => { sftpLocalFile.value = sftpLocalFile.value || ''; });
        const row = el('div', { class: 'ssh-sftp-row' }, nameBtn, el('span', { class: 'ssh-sftp-size', text: e.isDir ? '目录' : fmtSize(e.size) }));
        if (!e.isDir) row.appendChild(el('button', { class: 'ssh-btn ssh-small', text: '下载', onclick: () => downloadRemote(e) }));
        sftpList.appendChild(row);
      }
    }
    async function loadSftp() {
      const h = currentHost(); if (!h) { setStatus('请先选择 SSH 主机。', 'warn'); return; }
      if (!await ensureHost()) return;
      const path = sftpPath.value.trim() || '.';
      st.sftp.loading = true; renderSftp(); setStatus('正在读取远端目录…', 'busy');
      try {
        const r = await hostfs.adapter().exec(buildSshCommand({ sshPath: sshPath(), host: h, remoteCommand: remoteLsCommand(path), platform: st.platform }), { cwd: st.host.home || undefined, timeoutMs: 30000 });
        if (r.code !== 0) { st.sftp.loading = false; st.sftp.entries = []; renderSftp(); setStatus(`读取目录失败（${r.code}）：${(r.stderr || r.stdout || '').trim().slice(0, 500)}`, 'error'); return; }
        const parsed = parseRemoteListing(r.stdout);
        st.sftp.cwd = parsed.cwd || path; st.sftp.entries = parsed.entries; st.sftp.loading = false;
        sftpPath.value = st.sftp.cwd; renderSftp(); setStatus(`已加载 ${parsed.entries.length} 个项目 · ${st.sftp.cwd}`, 'ok');
      } catch (e) { st.sftp.loading = false; renderSftp(); setStatus('读取目录失败：' + (e?.message || e), 'error'); }
    }
    function maybeLoadSftp() { if (currentHost() && !st.sftp.loading && !st.sftp.cwd) void loadSftp(); else renderSftp(); }
    function remoteDir() { return st.sftp.cwd || sftpPath.value.trim() || '.'; }
    async function uploadFile() {
      const h = currentHost(); if (!h) { setStatus('请先选择 SSH 主机。', 'warn'); return; }
      const local = sftpLocalFile.value.trim(); if (!local) { setStatus('请输入宿主本机文件路径。', 'warn'); return; }
      if (!await ensureHost()) return;
      setStatus('正在上传 ' + local + ' …', 'busy');
      try {
        const r = await hostfs.adapter().exec(buildScpUpload({ sshPath: sshPath(), host: h, localPath: local, remotePath: remoteDir(), platform: st.platform }), { cwd: st.host.home || undefined, timeoutMs: 300000 });
        if (r.code !== 0) setStatus('上传失败：' + (r.stderr || r.stdout || '').trim().slice(0, 500), 'error');
        else { setStatus('上传完成 → ' + remoteDir(), 'ok'); await loadSftp(); }
      } catch (e) { setStatus('上传失败：' + (e?.message || e), 'error'); }
    }
    async function downloadRemote(e) {
      const h = currentHost(); if (!h) return;
      if (!await ensureHost()) return;
      let localDir = sftpLocalDir.value.trim() || st.host.home || '';
      if (!localDir) { setStatus('请输入本机保存目录。', 'warn'); return; }
      try { await hostfs.adapter().mkdir(localDir); } catch { /* scp will report */ }
      const remote = joinRemotePath(st.sftp.cwd || '.', e.name);
      setStatus(`正在下载 ${e.name} …`, 'busy');
      try {
        const r = await hostfs.adapter().exec(buildScpDownload({ sshPath: sshPath(), host: h, remotePath: remote, localDir, platform: st.platform }), { cwd: st.host.home || undefined, timeoutMs: 300000 });
        if (r.code !== 0) setStatus('下载失败：' + (r.stderr || r.stdout || '').trim().slice(0, 500), 'error');
        else setStatus(`下载完成 → ${localDir}`, 'ok');
      } catch (err) { setStatus('下载失败：' + (err?.message || err), 'error'); }
    }

    /* ---------------- 事件绑定 ---------------- */
    newHostBtn.addEventListener('click', () => { if (!st.editing) openHostForm(null); });
    editHostBtn.addEventListener('click', () => { const h = currentHost(); if (h) openHostForm(h); });
    delHostBtn.addEventListener('click', () => {
      const h = currentHost(); if (!h) return;
      if (typeof window.confirm === 'function' && !window.confirm(`删除主机「${h.name}」？`)) return;
      for (const t of st.tunnels) if (t.hostId === h.id && t._jobId) hostfs.adapter().cancelJob(t._jobId).catch(() => { });
      st.hosts = st.hosts.filter(x => x.id !== h.id);
      st.activeHostId = st.hosts[0]?.id || ''; closeHostForm(); renderHosts(); void persist(); setStatus('主机已删除。');
    });
    testHostBtn.addEventListener('click', () => { void testHost(); });
    hostSel.addEventListener('change', () => { if (hostSel.value) selectHost(hostSel.value); });
    cancelHostBtn.addEventListener('click', closeHostForm);
    saveHostBtn.addEventListener('click', async () => {
      const d = readHostForm(); const errors = validateHost(d);
      if (errors.length) { formError.textContent = errors.join('；'); return; }
      const h = { ...d, id: d.id || 'ssh-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5) };
      if (st.hosts.some(x => x.id === h.id)) st.hosts = st.hosts.map(x => x.id === h.id ? h : x); else st.hosts.push(h);
      st.activeHostId = h.id; closeHostForm(); renderHosts(); await persist(); selectHost(h.id); setStatus('主机已保存。', 'ok');
    });
    runCmdBtn.addEventListener('click', () => { void runCommand().catch(e => { st.cmdJob = null; updateCmdButtons(); setStatus(String(e?.message || e), 'error'); }); });
    stopCmdBtn.addEventListener('click', stopCommand);
    cmdInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); void runCommand().catch(() => { }); } });
    addTunnelBtn.addEventListener('click', () => { void addTunnel().catch(e => setStatus(String(e?.message || e), 'error')); });
    refreshSftpBtn.addEventListener('click', () => { void loadSftp(); });
    upSftpBtn.addEventListener('click', () => { sftpPath.value = parentRemotePath(st.sftp.cwd || sftpPath.value || '/'); void loadSftp(); });
    uploadBtn.addEventListener('click', () => { void uploadFile(); });
    sftpPath.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); void loadSftp(); } });

    /* ---------------- 初始化 ---------------- */
    activateTab('command'); updateCmdButtons(); updateTunnelViews();
    void (async () => {
      await probeHost(); await loadStore(); renderHosts(); renderTunnels(); renderSftp();
      const h = currentHost();
      if (h) sftpLocalDir.placeholder = `本机保存目录（默认 ${st.host?.home || '宿主主目录'}）`;
      setStatus(h ? `就绪 · ${h.name} · ${targetOf(h)}:${h.port}` : '新建一个 SSH 主机后即可运行远端命令、转发端口和管理文件。');
      if (!st.host) hostBadge.textContent = '宿主未连接（请用 start.ps1 启动）';
    })().catch(e => setStatus('初始化失败：' + (e?.message || e), 'error'));

    return {
      destroy() {
        st.disposed = true;
        if (st.cmdJob) { try { hostfs.adapter().cancelJob(st.cmdJob.id).catch(() => { }); } catch { /* ignore */ } st.cmdJob = null; }
        for (const t of st.tunnels) if (t._jobId) { try { hostfs.adapter().cancelJob(t._jobId).catch(() => { }); } catch { /* ignore */ } t._jobId = null; }
      },
    };
  },
};
