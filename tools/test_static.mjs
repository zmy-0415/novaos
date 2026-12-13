/* 静态完整性测试 —— 所有"写出来的路径"是否真的存在
 *
 * 这轮重构里踩过两次同类问题：
 *   1. g2_cron 的相对路径少了一层，只有运行到 devkit 才炸；
 *   2. 设计文档写了 serve.mjs，但文件从没被生成。
 * 单元测试只在执行到对应模块时才暴露这类错误，所以单独做一遍全量静态解析：
 *   - src 下每个模块的相对 import / 动态 import 都能解析到真实文件；
 *   - index.html 引用的脚本与样式都存在；
 *   - sw.js 预缓存清单、manifest 图标都存在。
 *
 * 运行: node tools/test_static.mjs
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

let fail = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
  if (!cond) { fail++; process.exitCode = 1; }
}

function walk(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

/** 把注释替换成等长空白：位置不变，避免把注释里提到的路径当成真实导入 */
function maskComments(code) {
  const chars = code.split('');
  const blank = (from, to) => { for (let k = from; k < to && k < chars.length; k++) if (chars[k] !== '\n') chars[k] = ' '; };
  let i = 0;
  while (i < code.length) {
    if (code[i] === '/' && code[i + 1] === '/') {
      let j = i + 2;
      while (j < code.length && code[j] !== '\n') j++;
      blank(i, j); i = j; continue;
    }
    if (code[i] === '/' && code[i + 1] === '*') {
      let j = i + 2;
      while (j < code.length && !(code[j] === '*' && code[j + 1] === '/')) j++;
      blank(i, j + 2); i = j + 2; continue;
    }
    i++;
  }
  return chars.join('');
}

const SRC = path.join(root, 'src');
const UNRESOLVED = [];
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]+)\1/g;

/* ---------------- 1. 模块导入可解析 ---------------- */
for (const file of walk(SRC).filter(f => f.endsWith('.js'))) {
  const code = maskComments(readFileSync(file, 'utf8'));
  let m;
  IMPORT_RE.lastIndex = 0;
  while ((m = IMPORT_RE.exec(code))) {
    const target = path.resolve(path.dirname(file), m[2]);
    if (!existsSync(target)) {
      UNRESOLVED.push(`${path.relative(root, file).split(path.sep).join('/')} → ${m[2]}`);
    }
  }
}
check('所有相对导入都能解析到真实文件', UNRESOLVED.length === 0, UNRESOLVED.slice(0, 5).join('; '));

/* ---------------- 2. index.html 引用 ---------------- */
{
  const html = readFileSync(path.join(root, 'index.html'), 'utf8');
  const refs = [];
  for (const m of html.matchAll(/<script[^>]+src="([^"]+)"/g)) refs.push(m[1]);
  for (const m of html.matchAll(/<link[^>]+href="([^"]+)"/g)) {
    if (m[1].startsWith('data:')) continue;
    refs.push(m[1]);
  }
  const missing = refs.filter(r => !/^https?:/.test(r) && !existsSync(path.join(root, r)));
  check('index.html 引用的脚本/样式都存在', missing.length === 0, missing.join(', '));
  check('index.html 指向 src/main.js', refs.includes('src/main.js'));
}

/* ---------------- 3. Service Worker 预缓存 ---------------- */
{
  const sw = readFileSync(path.join(root, 'sw.js'), 'utf8');
  const shellBlock = sw.match(/const SHELL\s*=\s*\[([\s\S]*?)\]/);
  const entries = shellBlock ? [...shellBlock[1].matchAll(/'([^']+)'/g)].map(m => m[1]) : [];
  check('sw.js 有 SHELL 预缓存清单', entries.length > 0, `${entries.length} 项`);
  const missing = entries
    .map(e => e.replace(/^\.\//, ''))
    .filter(e => e && e !== '' && !existsSync(path.join(root, e)));
  check('sw.js 预缓存项都存在', missing.length === 0, missing.join(', '));
}

/* ---------------- 4. PWA manifest ---------------- */
{
  const manifest = JSON.parse(readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  const missing = (manifest.icons || [])
    .map(i => i.src)
    .filter(src => !/^https?:/.test(src) && !existsSync(path.join(root, src)));
  check('manifest 图标都存在', missing.length === 0, missing.join(', '));
  check('manifest 有 start_url 与 display', !!manifest.start_url && !!manifest.display);
}

/* ---------------- 5. 启动器与文档入口 ---------------- */
{
  for (const f of ['start.bat', 'start.ps1', 'serve.mjs', 'package.json']) {
    check(`启动文件存在: ${f}`, existsSync(path.join(root, f)));
  }
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  check('package.json 脚本指向真实文件', ['test', 'check', 'arch', 'smoke'].every(k => {
    const cmd = pkg.scripts?.[k] || '';
    const m = cmd.match(/node\s+(\S+)/);
    return !m || existsSync(path.join(root, m[1]));
  }), JSON.stringify(pkg.scripts));
}

/* ---------------- 6. 测试脚本里"页面内动态导入"的绝对路径 ----------------
 * 真浏览器套件会在页面里 `await import('/src/...')`，这些字符串不经过模块解析，
 * 重构后最容易变成死路径（实测连续踩了 vfs.js、ipc.js 两次）。
 * 只检查 `import('/src/...')` 形式，避免误判 VFS 里的虚拟文件名与 glob 测试字符串。 */
{
  const stale = [];
  /* 跳过本文件：它的注释里就写着示例路径 */
  for (const f of walk(path.join(root, 'tools')).filter(p => p.endsWith('.mjs') && !p.endsWith('test_static.mjs'))) {
    const code = readFileSync(f, 'utf8');
    for (const m of code.matchAll(/import\s*\(\s*['"](\/src\/[^'"?]+)['"]/g)) {
      if (!existsSync(path.join(root, m[1]))) {
        stale.push(`${path.relative(root, f).split(path.sep).join('/')} → ${m[1]}`);
      }
    }
  }
  check('测试脚本里页面内 import 的绝对路径都存在', stale.length === 0, stale.slice(0, 5).join('; '));
}

console.log(fail ? `\nSTATIC 失败 ${fail} 项` : '\nSTATIC 全部通过');
process.exit(fail ? 1 : 0);
