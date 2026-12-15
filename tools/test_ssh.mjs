/* SSH 工作台：命令生成 / 目录解析 / 校验 / 应用契约 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  q, shQuote, targetOf, validateHost, validateTunnel, buildSshCommand, buildTunnelCommand,
  buildScpUpload, buildScpDownload, joinRemotePath, collapseRemote, parentRemotePath,
  parseRemoteListing, remoteLsCommand,
} from '../src/apps/ssh/lib/ssh.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
let fail = 0;
function check(name, cond, extra) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`);
  if (!cond) { fail++; process.exitCode = 1; }
}

const host = { id: 'h1', name: 'Prod', host: 'example.com', port: 2222, user: 'deploy', identityFile: '/home/me/.ssh/id ed25519' };
check('targetOf：user@host', targetOf(host) === 'deploy@example.com');
check('targetOf：无用户名只留 host', targetOf({ host: 'example.com' }) === 'example.com');
check('validateHost：合法配置', validateHost(host).length === 0);
check('validateHost：缺名称/主机/错误端口', validateHost({ name: '', host: '', port: 0 }).length === 3);
check('validateTunnel：合法配置', validateTunnel({ localPort: 8080, remoteHost: '127.0.0.1', remotePort: 80 }).length === 0);
check('validateTunnel：端口与目标校验', validateTunnel({ localPort: 0, remoteHost: '', remotePort: 70000 }).length === 3);

check('q：POSIX 空格引号', q('a b', false) === "'a b'" && q("it's", false) === "'it'\\''s'");
check('q：Windows 路径引号', q('C:\\Program Files\\nodejs\\node.exe', true) === '"C:\\Program Files\\nodejs\\node.exe"');
check('shQuote：远端 POSIX 单引号', shQuote("a'b") === "'a'\\''b'");

const ssh = buildSshCommand({ sshPath: 'C:\\Windows\\System32\\OpenSSH\\ssh.exe', host, remoteCommand: 'uname -a', platform: 'win32' });
check('SSH 命令：端口/私钥/BatchMode', ssh.includes('-p 2222') && ssh.includes('-i "/home/me/.ssh/id ed25519"') && ssh.includes('BatchMode=yes') && ssh.includes('StrictHostKeyChecking=accept-new'));
check('SSH 命令：目标与远端命令', ssh.includes('deploy@example.com') && ssh.endsWith('"uname -a"'));
check('SSH 命令：POSIX 引号', buildSshCommand({ host: { host: 'h', user: 'u', port: 22 }, remoteCommand: 'echo "a b"', platform: 'linux' }).includes(`'echo "a b"'`));

const tun = buildTunnelCommand({ sshPath: '/usr/bin/ssh', host: { host: 'h', user: 'u', port: 22 }, localPort: 8080, remoteHost: 'db.internal', remotePort: 5432, platform: 'linux' });
check('端口转发：-N -L 与 ExitOnForwardFailure', tun.includes('-N -L 127.0.0.1:8080:db.internal:5432') && tun.includes('ExitOnForwardFailure=yes') && tun.includes('u@h'));

const up = buildScpUpload({ sshPath: 'C:\\Windows\\System32\\OpenSSH\\ssh.exe', host, localPath: 'C:\\work\\a b.txt', remotePath: '/srv/app', platform: 'win32' });
check('SCP 上传：从 ssh 推导 scp 路径，-P（大写）与目标', up.includes('scp.exe') && up.includes('-P 2222') && up.includes('C:\\work\\a b.txt') && up.includes('deploy@example.com:/srv/app'));
const down = buildScpDownload({ sshPath: '/usr/bin/ssh', host: { host: 'h', user: 'u', port: 22 }, remotePath: '/srv/a b.txt', localDir: '/tmp/out', platform: 'linux' });
check('SCP 下载：远端路径与本地目录', down.includes('/usr/bin/scp') && down.includes('u@h:/srv/a b.txt') && down.includes('/tmp/out'));

check('joinRemotePath / collapse / parent', joinRemotePath('/srv/app', 'dist') === '/srv/app/dist' && joinRemotePath('/srv', '../x') === '/x' && parentRemotePath('/srv/app/') === '/srv' && parentRemotePath('/') === '/');

const listing = [
  '/home/deploy',
  'total 24',
  'drwxr-xr-x  2 deploy deploy 4096 Jan  1 10:00 .',
  'drwxr-xr-x  3 root   root   4096 Jan  1 09:00 ..',
  '-rw-r--r--  1 deploy deploy  123 Jan  2 10:00 app.js',
  'drwxr-xr-x  2 deploy deploy 4096 Jan  2 11:00 src',
  'lrwxrwxrwx  1 deploy deploy    8 Jan  2 11:00 latest -> releases/1',
  '-rw-r--r--  1 deploy deploy   99 Jan  2 11:00 with space.txt',
].join('\n');
const parsed = parseRemoteListing(listing);
check('远端 ls 解析：cwd', parsed.cwd === '/home/deploy');
check('远端 ls 解析：过滤 . 与 ..、目录优先', parsed.entries.length === 4 && parsed.entries[0].isDir && parsed.entries[0].name === 'src');
check('远端 ls 解析：文件大小/名字带空格', parsed.entries.some(e => e.name === 'with space.txt' && e.size === 99) && parsed.entries.some(e => e.name === 'app.js' && e.size === 123));
check('远端 ls 解析：符号链接', parsed.entries.some(e => e.name === 'latest' && e.isLink && e.link === 'releases/1'));
check('remoteLsCommand：路径 shell 引号', remoteLsCommand('/a b').startsWith("cd -- '/a b' && pwd && LC_ALL=C ls -la"));
check('remoteLsCommand：默认 .', remoteLsCommand('').startsWith("cd -- '.'"));

const appSrc = fs.readFileSync(path.join(root, 'src', 'apps', 'ssh', 'app.js'), 'utf8');
check('ssh/app.js ≤ 500 行', appSrc.split('\n').length <= 500, `${appSrc.split('\n').length}`);
check('ssh 已注册 catalog', fs.readFileSync(path.join(root, 'src', 'apps', 'catalog.js'), 'utf8').includes("id: 'ssh'"));
check('应用入口：useStyle + setup', appSrc.includes('useStyle(import.meta.url)') && /setup\(ctx\)/.test(appSrc));
check('不保存 SSH 密码（只用密钥/agent）', !/password/i.test(appSrc) && appSrc.includes('BatchMode=yes'));
check('端口转发用 -N -L 并走 host job', appSrc.includes('buildTunnelCommand') && appSrc.includes('startJob') && appSrc.includes('cancelJob'));
check('支持 SFTP 文件浏览/上传/下载', appSrc.includes('loadSftp') && appSrc.includes('buildScpUpload') && appSrc.includes('buildScpDownload'));

console.log(fail === 0 ? '\nSSH 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
