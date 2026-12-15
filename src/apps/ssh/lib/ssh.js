/* Pure helpers for the SSH / port forwarding / SFTP workbench. */

export function q(value, win) {
  const s = String(value ?? '');
  if (win) {
    if (s === '') return '""';
    if (!/[\s&|<>^()"!]/.test(s)) return s;
    return `"${s.replace(/"/g, '\\"')}"`;
  }
  if (/^[\w@%+=:,./-]+$/.test(s) && s !== '') return s;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
export function shQuote(s) {
  return `'${String(s ?? '').replace(/'/g, `'\\''`)}'`;
}
export function targetOf(host) {
  const user = String(host?.user || '').trim();
  const address = String(host?.host || '').trim();
  return user ? `${user}@${address}` : address;
}
export function validateHost(h) {
  const errors = [];
  if (!String(h?.name || '').trim()) errors.push('主机名称不能为空');
  if (!String(h?.host || '').trim()) errors.push('需要主机地址');
  const port = Number(h?.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push('SSH 端口必须是 1–65535');
  return errors;
}
export function validateTunnel(t) {
  const errors = [];
  for (const k of ['localPort', 'remotePort']) {
    const n = Number(t?.[k]);
    if (!Number.isInteger(n) || n < 1 || n > 65535) errors.push(k === 'localPort' ? '本地端口无效' : '远程端口无效');
  }
  if (!String(t?.remoteHost || '').trim()) errors.push('需要远程主机');
  return errors;
}
function sshOptions(host) {
  const args = [];
  args.push('-p', String(Number(host.port) || 22));
  if (host.identityFile) args.push('-i', String(host.identityFile));
  args.push('-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=accept-new');
  return args;
}
export function buildSshCommand({ sshPath = 'ssh', host, remoteCommand = '', platform = 'linux' }) {
  const win = platform === 'win32';
  const args = [...sshOptions(host)];
  const target = targetOf(host);
  if (!target) return '';
  args.push(target);
  if (remoteCommand) args.push(remoteCommand);
  return [sshPath, ...args].map(a => q(a, win)).join(' ');
}
export function buildTunnelCommand({ sshPath = 'ssh', host, localPort, remoteHost, remotePort, bind = '127.0.0.1', platform = 'linux' }) {
  const win = platform === 'win32';
  const args = ['-N', '-L', `${bind || '127.0.0.1'}:${localPort}:${remoteHost}:${remotePort}`,
    '-o', 'ExitOnForwardFailure=yes', ...sshOptions(host), targetOf(host)];
  return [sshPath, ...args].map(a => q(a, win)).join(' ');
}
function scpPathFor(sshPath) {
  const s = String(sshPath || 'ssh');
  return s.replace(/(^|[\\/])ssh(\.exe)?$/i, (_, lead) => lead + (String(sshPath).toLowerCase().endsWith('.exe') ? 'scp.exe' : 'scp'));
}
function scpOptions(host) {
  const args = [];
  args.push('-P', String(Number(host.port) || 22));
  if (host.identityFile) args.push('-i', String(host.identityFile));
  args.push('-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=accept-new');
  return args;
}
export function buildScpUpload({ sshPath = 'ssh', host, localPath, remotePath, platform = 'linux' }) {
  const win = platform === 'win32';
  const scp = scpPathFor(sshPath);
  const args = [...scpOptions(host), String(localPath), `${targetOf(host)}:${remotePath}`];
  return [scp, ...args].map(a => q(a, win)).join(' ');
}
export function buildScpDownload({ sshPath = 'ssh', host, remotePath, localDir, platform = 'linux' }) {
  const win = platform === 'win32';
  const scp = scpPathFor(sshPath);
  const args = [...scpOptions(host), `${targetOf(host)}:${remotePath}`, String(localDir)];
  return [scp, ...args].map(a => q(a, win)).join(' ');
}
export function joinRemotePath(base, name) {
  const b = String(base || '/');
  const n = String(name || '');
  if (n.startsWith('/')) return collapseRemote(n);
  if (b === '/' && !n) return '/';
  return collapseRemote(b.replace(/\/+$/, '') + '/' + n);
}
export function collapseRemote(p) {
  const abs = String(p || '/').startsWith('/');
  const out = [];
  for (const seg of String(p || '').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (out.length) out.pop(); }
    else out.push(seg);
  }
  return (abs ? '/' : '') + out.join('/') || (abs ? '/' : '.');
}
export function parentRemotePath(p) {
  const s = collapseRemote(p);
  if (!s || s === '/' || s === '.') return '/';
  const i = s.lastIndexOf('/');
  return i <= 0 ? '/' : s.slice(0, i);
}

/** Parse `cd -- <path> && pwd && LC_ALL=C ls -la` output into a dir listing. */
export function parseRemoteListing(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  let cwd = '';
  const entries = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!cwd && line.trim()) { cwd = line.trim(); continue; }
    if (!line.trim() || /^total\s+/i.test(line.trim())) continue;
    const m = /^([dl-])\S*\s+\d+\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\d+\s+\S+\s+(.*)$/.exec(line);
    if (!m) continue;
    let name = m[3];
    let link = '';
    const arrow = name.indexOf(' -> ');
    if (arrow >= 0) { link = name.slice(arrow + 4); name = name.slice(0, arrow); }
    if (name === '.' || name === '..') continue;
    entries.push({
      name, isDir: m[1] === 'd', isLink: m[1] === 'l', size: Number(m[2]) || 0, link,
    });
  }
  entries.sort((a, b) => (Number(b.isDir) - Number(a.isDir)) || a.name.localeCompare(b.name));
  return { cwd, entries };
}
export function remoteLsCommand(path) {
  return `cd -- ${shQuote(path || '.')} && pwd && LC_ALL=C ls -la`;
}
