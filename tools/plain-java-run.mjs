/* Plain-java fallback for IDEA "Application" configurations.
 * Compiles Java sources under src/ with the selected JDK (javac), then runs mainClass.
 * Args: projectRootB64 mainClassB64 argsJsonB64 vmArgsJsonB64 javaHomeB64 workingDirB64
 * Output goes straight through (stdio inherit) so /host/job can stream it.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const dec = (s) => {
  if (!s || s === '-') return '';
  return Buffer.from(s, 'base64').toString('utf8');
};
const args = process.argv.slice(2).map(dec);
const [projectRootRaw, mainClass, argsJson, vmJson, javaHome, workingDirRaw] = args;
if (!projectRootRaw || !mainClass) {
  process.stderr.write('plain-java-run: 缺少项目路径或主类\n');
  process.exit(2);
}
const projectRoot = path.resolve(projectRootRaw);
let programArgs = [], vmArgs = [];
try { programArgs = JSON.parse(argsJson || '[]'); } catch { /* ignore */ }
try { vmArgs = JSON.parse(vmJson || '[]'); } catch { /* ignore */ }
if (!Array.isArray(programArgs)) programArgs = [programArgs];
if (!Array.isArray(vmArgs)) vmArgs = [vmArgs];

function findJavaTools() {
  const candidates = [];
  if (javaHome) candidates.push(javaHome);
  if (process.env.JAVA_HOME) candidates.push(process.env.JAVA_HOME);
  for (const home of candidates) {
    const javac = path.join(home, 'bin', process.platform === 'win32' ? 'javac.exe' : 'javac');
    const java = path.join(home, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
    if (fs.existsSync(javac) && fs.existsSync(java)) return { javac, java };
  }
  return null;
}
function pickJavaTools() {
  const found = findJavaTools();
  if (found) return found;
  // fall back to commands on PATH
  const probe = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [process.platform === 'win32' ? 'javac.exe' : 'javac'], { encoding: 'utf8' });
  if (probe.status === 0 && probe.stdout.trim()) {
    const javac = probe.stdout.trim().split(/\r?\n/)[0];
    const java = path.join(path.dirname(javac), process.platform === 'win32' ? 'java.exe' : 'java');
    if (fs.existsSync(java)) return { javac, java };
  }
  return null;
}
function walkSources(dir, out, depth) {
  if (depth < 0) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name === '.git' || e.name === 'target' || e.name === 'build' || e.name === 'out' || e.name === '.idea' || e.name === '.gradle') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkSources(p, out, depth - 1);
    else if (e.isFile() && e.name.endsWith('.java')) out.push(p);
  }
}
function collectSources() {
  const preferred = [path.join(projectRoot, 'src', 'main', 'java'), path.join(projectRoot, 'src')];
  for (const dir of preferred) {
    if (!fs.existsSync(dir)) continue;
    const out = [];
    walkSources(dir, out, 12);
    if (out.length) return out;
  }
  const out = [];
  walkSources(projectRoot, out, 6);
  return out;
}
function collectJars() {
  const out = [];
  for (const dirName of ['lib', 'libs']) {
    const dir = path.join(projectRoot, dirName);
    if (!fs.existsSync(dir)) continue;
    const walk = (d, depth) => {
      if (depth < 0) return;
      let entries;
      try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p, depth - 1);
        else if (/\.jar$/i.test(e.name)) out.push(p);
      }
    };
    walk(dir, 4);
  }
  return out;
}

const tools = pickJavaTools();
if (!tools) {
  process.stderr.write('plain-java-run: 找不到 JDK（javac/java）。请选择已扫描的 JDK。\n');
  process.exit(2);
}
const sources = collectSources();
if (!sources.length) {
  process.stderr.write(`plain-java-run: 在 ${projectRoot} 下没有找到 .java 源文件\n`);
  process.exit(2);
}
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-java-run-'));
const outDir = path.join(work, 'classes');
fs.mkdirSync(outDir, { recursive: true });
const argFile = path.join(work, 'sources.txt');
fs.writeFileSync(argFile, sources.map(p => `"${p.replace(/\\/g, '/').replace(/"/g, '\\"')}"`).join('\n'), 'utf8');
process.stdout.write(`[NovaOS] javac ${sources.length} 个源文件 → ${outDir}\n`);
let r = spawnSync(tools.javac, ['-encoding', 'UTF-8', '-d', outDir, `@${argFile}`], {
  cwd: projectRoot, stdio: 'inherit', windowsHide: true,
});
if (r.error) process.stderr.write(`plain-java-run: javac 启动失败: ${r.error.message}\n`);
if (r.status !== 0) process.exit(r.status || 1);
const jars = collectJars();
const cp = [outDir, ...jars].join(path.delimiter);
const cwd = workingDirRaw && fs.existsSync(workingDirRaw) ? workingDirRaw : projectRoot;
process.stdout.write(`[NovaOS] java ${mainClass}${programArgs.length ? ' ' + programArgs.join(' ') : ''}\n`);
r = spawnSync(tools.java, [...vmArgs, '-cp', cp, mainClass, ...programArgs], {
  cwd, stdio: 'inherit', windowsHide: true,
});
if (r.error) process.stderr.write(`plain-java-run: java 启动失败: ${r.error.message}\n`);
try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
process.exit(r.status ?? (r.error ? 1 : 0));
