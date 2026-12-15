/* NovaOS 系统层 —— 用户应用加载器
 * 只负责"加载"：扫描 /apps、解析应用包清单、预拼接模块图、沙箱探针回读元数据。
 * 注册表状态由 AppRegistry 持有并传入；这里不需要指向软件层的 import，应用清单只在 apps/catalog.js。
 */
import { vfs } from './fs.js';
import { notify } from './notify.js';
import { perms } from './perms.js';
import { validateManifest, MANIFEST_NAME } from './pkgmanifest.js';
import { registerAppIcon, sanitizeSvgIcon } from '../sdk/icons.js';
import { sandbox } from './sandbox.js';
import { basename } from '../sdk/dom.js';
export const USER_APPS_DIR = '/apps';
export const USER_SCAN_DELAY = 800;   // vfs-change 防抖

/* 应用源码 → data: URL（base64；浏览器与 Node 通用） */
export function toDataUrl(code) {
  const bytes = new TextEncoder().encode(code);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const b64 = typeof btoa === 'function' ? btoa(bin) : Buffer.from(bin, 'binary').toString('base64');
  return `data:text/javascript;base64,${b64}`;
}
/** 把注释替换为等长空白：位置不变，正则扫描不会误把文档里的 import 字样当依赖 */
function maskComments(src) {
  const chars = String(src).split('');
  const blank = (from, to) => {
    for (let k = from; k < to && k < chars.length; k++) if (chars[k] !== '\n') chars[k] = ' ';
  };
  let i = 0;
  while (i < src.length) {
    if (src[i] === '/' && src[i + 1] === '/') {
      let j = i + 2;
      while (j < src.length && src[j] !== '\n') j++;
      blank(i, j); i = j; continue;
    }
    if (src[i] === '/' && src[i + 1] === '*') {
      let j = i + 2;
      while (j < src.length && !(src[j] === '*' && src[j + 1] === '/')) j++;
      blank(i, j + 2); i = j + 2; continue;
    }
    i++;
  }
  return chars.join('');
}
/**
 * 扫描 /apps（代码一律在沙箱 iframe 内执行，见 services/sandbox.js）：
 * 1. 单文件 /apps/xxx.js：沙箱探针回读元数据，要求自包含；
 * 2. 目录包 /apps/<包名>/app.json + 入口：元数据取自清单，launch 时按依赖图预拼接后注入沙箱。
 * 系统模块不可导入；permissions 在此归一化，授权在 launch 时进行；无 iframe 的 Node 桩退回旧 realm 加载。
 */
export async function loadUserApps(reg) {
  if (!(await vfs.stat(USER_APPS_DIR))) return;
  const items = await vfs.list(USER_APPS_DIR).catch(() => []);
  const seen = new Set();
  for (const node of items) {
    if (node.type === 'dir') { await loadPackage(reg, node, seen); continue; }
    if (node.type !== 'file' || !/\.js$/i.test(node.name)) continue;
    seen.add(node.id);
    const prev = reg._userFiles.get(node.id);
    if (prev && prev._fileRev === node.modified) continue;   // 内容未变，跳过
    try {
      const code = await vfs.read(`${USER_APPS_DIR}/${node.name}`);
      const def = sandbox.supported()
        /* 浏览器：模块在沙箱 realm 里求值，只回读元数据——未授权代码不进系统 realm */
        ? await probeSingleFile(node, code)
        : (await import(toDataUrl(rewriteSingleFile(code, node.name)))).default;
      if (!def?.id) throw new Error('应用模块缺少 default 导出或 id');
      /* 声明式权限：归一化后同步到权限中心（未知权限名忽略并告警） */
      def.permissions = perms.normalize(def.permissions);
      def._user = true;
      def._sandbox = sandbox.supported();
      def._srcFile = `${USER_APPS_DIR}/${node.name}`;
      def._code = code;
      const result = reg.register(def);
      if (result === 'conflict') {
        console.warn(`[registry] 用户应用 "${node.name}" 的 id "${def?.id}" 与内置应用冲突，已跳过`);
        continue;
      }
      const declaredChanged = perms.syncDeclared(def.id, def.permissions);
      if (declaredChanged && def.permissions.length) {
        console.log(`[registry] 用户应用 "${def.id}" 权限声明变更: [${def.permissions.join(', ')}]（下次启动时需确认）`);
      }
      def._fileRev = node.modified;
      reg._userFiles.set(node.id, def);
      console.log(`[registry] 用户应用${result === 'replaced' ? '更新' : '已安装'}: ${def.id} ← ${node.name}`);
    } catch (e) {
      reg._recordError(`${USER_APPS_DIR}/${node.name}`, e);
      console.warn(`[registry] 用户应用加载失败 (${node.name}):`, e?.message || e);
      notify.push({ title: '用户应用加载失败', body: `${node.name}: ${e?.message || e}`, icon: 'alert', source: '应用注册表' });
    }
  }
  /* 文件已被删除 → 注销对应应用。
   * 注意：包更新会先删旧 app.json 再写新 app.json（节点 id 变化），
   * 旧映射失效但文件仍在 → 只清映射，不注销应用（新映射已由本次扫描登记）。 */
  for (const [fileId, def] of [...reg._userFiles]) {
    if (!seen.has(fileId)) {
      reg._userFiles.delete(fileId);
      const stillThere = def._srcFile && vfs.stat(def._srcFile);
      if (!stillThere) {
        reg.unregister(def.id);
        console.log(`[registry] 用户应用已移除: ${def.id}`);
      }
    }
  }
}

/** 目录形态应用包：/apps/<目录>/app.json（见 docs/应用开发指南.md） */
export async function loadPackage(reg, dirNode, seen) {
  const pkgDir = `${USER_APPS_DIR}/${dirNode.name}`;
  const manifestPath = `${pkgDir}/${MANIFEST_NAME}`;
  const mNode = vfs.stat(manifestPath);
  if (!mNode || mNode.type !== 'file') return;   // 无清单 → 视为普通文件夹
  seen.add(mNode.id);
  try {
    /* 修订号 = 清单 + 包内全部文件的最新 modified（改任何一个文件都会触发重载） */
    const rev = await packageRev(pkgDir);
    const prev = reg._userFiles.get(mNode.id);
    if (prev && prev._fileRev === rev) return;

    const manifest = validateManifest(JSON.parse(await vfs.read(manifestPath)));
    const entryPath = `${pkgDir}/${manifest.entry}`;
    if (!vfs.stat(entryPath)) throw new Error(`入口文件缺失: ${manifest.entry}`);
    /* 浏览器：隐藏沙箱探针读取元数据（含 ai 方法清单），handler 不回到宿主；Node 桩无 iframe。 */
    const probeMeta = sandbox.supported()
      ? await sandbox.probe({ code: toDataUrl(await bundlePackageModule(pkgDir, manifest.entry)), idHint: manifest.id })
      : null;
    const declared = perms.normalize(manifest.permissions || []);

    const entry = {
      id: manifest.id,
      title: manifest.title,
      version: manifest.version,
      description: manifest.description || '',
      permissions: declared,
      width: manifest.window.width, height: manifest.window.height,
      resizable: manifest.window.resizable,
      singleton: manifest.window.singleton,
      ai: probeMeta?.ai || null,
      _user: true,
      _pkg: pkgDir,
      _entry: manifest.entry,
      _srcFile: manifestPath,
      /* 浏览器：入口清单已给出全部元数据，代码留到 launch 时在沙箱 realm 内执行 */
      _sandbox: sandbox.supported(),
      load: async () => {
        const code = await bundlePackageModule(pkgDir, manifest.entry);
        const mod = await import(toDataUrl(code));
        const def = mod.default;
        if (!def?.id || typeof def.setup !== 'function') throw new Error(`应用包 ${manifest.id} 入口缺少 default 导出或 setup()`);
        def._pkg = pkgDir;
        def._entry = manifest.entry;
        def._srcFile = manifestPath;
        def.permissions = perms.normalize(declared.length ? declared : def.permissions);
        if (manifest.title) def.title = manifest.title;
        def.version = def.version || manifest.version;
        return { default: def };   // 统一模块形状，交给 resolve()
      },
    };
    applyPackageIcon(manifest, pkgDir);
    const result = reg.register(entry);
    if (result === 'conflict') {
      console.warn(`[registry] 应用包 "${dirNode.name}" 的 id "${manifest.id}" 与内置应用冲突，已跳过`);
      return;
    }
    perms.syncDeclared(manifest.id, declared);
    entry._fileRev = rev;
    reg._userFiles.set(mNode.id, entry);
    console.log(`[registry] 应用包${result === 'replaced' ? '更新' : '已安装'}: ${manifest.id} v${manifest.version} ← ${dirNode.name}/`);
  } catch (e) {
    reg._recordError(pkgDir, e);
    console.warn(`[registry] 应用包加载失败 (${dirNode.name}/):`, e?.message || e);
    notify.push({ title: '应用包加载失败', body: `${dirNode.name}: ${e?.message || e}`, icon: 'alert', source: '应用注册表' });
  }
}

/** 包内 app.json + 全部 .js 的最新修改时间（任一文件变化都触发重扫重载） */
export async function packageRev(pkgDir) {
  let rev = '';
  const walk = async (dir) => {
    for (const n of await vfs.list(dir).catch(() => [])) {
      if (n.type === 'dir') { await walk(`${dir}/${n.name}`); continue; }
      if (/\.js$/i.test(n.name) || n.name === MANIFEST_NAME) rev = `${rev}|${n.modified}`;
    }
  };
  await walk(pkgDir);
  return rev;
}

/** 清单图标：icon 字段（emoji）或包内 icon.svg，注册到图标表 */
export function applyPackageIcon(manifest, pkgDir) {
  (async () => {
    let inner = null;
    const svgNode = vfs.stat(`${pkgDir}/icon.svg`);
    if (svgNode) inner = sanitizeSvgIcon(await vfs.read(`${pkgDir}/icon.svg`));
    else if (typeof manifest.icon === 'string' && manifest.icon) {
      if (manifest.icon.startsWith('<')) inner = sanitizeSvgIcon(manifest.icon);
      else inner = `<rect x="3" y="3" width="42" height="42" rx="10" fill="${manifest.color || '#7c5cff'}"/>` +
        `<text x="24" y="33" text-anchor="middle" font-size="24" fill="#fff">${manifest.icon.replace(/[<>&"]/g, '')}</text>`;
    }
    if (inner) registerAppIcon(manifest.id, inner);
  })().catch(() => { /* 图标失败不阻断安装 */ });
}

/**
 * 用户代码模块图预拼接：相对 import 递归解析为 data: URL（浏览器按 URL 缓存模块，天然去重）。
 * 沙箱化后的硬约束（见 docs/应用开发指南.md）：
 * - 包外/系统模块一律不可导入（绝对路径 /src/... 直接拒绝）——系统能力只经 ctx 门面下发；
 * - 不支持循环导入；动态 import 需字面量相对路径。
 */
export async function bundle({ entryPath, rootDir }) {
  const cache = new Map();     // path -> 重写后的代码
  const pending = new Set();
  const within = (p) => p === rootDir || p.startsWith(rootDir + '/');
  const normJoin = (base, rel) => {
    const out = [];
    for (const seg of `${base}/${rel}`.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') out.pop();
      else out.push(seg);
    }
    return '/' + out.join('/');
  };
  const dirOf = (p) => p.slice(0, p.lastIndexOf('/'));

  const bundleOne = async (fromDir, spec) => {
    const target = normJoin(fromDir, spec);
    if (!within(target)) throw new Error(`导入越出应用目录: ${spec}`);
    if (cache.has(target)) return cache.get(target);
    if (pending.has(target)) throw new Error(`应用存在循环导入: ${spec}`);
    pending.add(target);
    try {
      const code = await vfs.read(target);
      if (code == null) throw new Error(`导入的文件不存在: ${target}`);
      const rewritten = await rewrite(code, target);
      cache.set(target, rewritten);
      return rewritten;
    } finally {
      pending.delete(target);
    }
  };
  const rewrite = async (code, fromPath) => {
    /* 只在注释被抹平的副本上匹配，避免文档注释里的 import 字样被当成真实依赖 */
    const scan = maskComments(code);
    const re = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]+|\/[^'"]+)\2/g;
    const jobs = [];
    let m;
    while ((m = re.exec(scan))) {
      jobs.push({ index: m.index, len: m[0].length, pre: m[1], q: m[2], spec: m[3] });
    }
    if (!jobs.length) return code;
    /* 先解析全部被导入模块（各自递归改写），再按原位置回填 data: URL */
    const urls = [];
    for (const job of jobs) {
      /* 根相对路径 = 系统模块：沙箱内不可达，且在 host 侧绕过权限门面，一律拒绝 */
      if (job.spec.startsWith('/')) {
        throw new Error(`不允许导入系统模块 "${job.spec}"（${fromPath}）。请改用 ctx 能力：ctx.vfs / ctx.settings / ctx.notify / ctx.net.fetch …`);
      }
      urls.push(toDataUrl(await bundleOne(dirOf(fromPath), job.spec)));
    }
    let out = '', last = 0;
    jobs.forEach((job, i) => {
      out += code.slice(last, job.index) + job.pre + job.q + urls[i] + job.q;
      last = job.index + job.len;
    });
    return out + code.slice(last);
  };
  return await bundleOne(dirOf(entryPath), `./${basename(entryPath)}`);
}

/** 应用包入口 → 可 import 的代码文本 */
export async function bundlePackageModule(pkgDir, entryRel) {
  return bundle({ entryPath: `${pkgDir}/${entryRel.replace(/^\.\//, '')}`, rootDir: pkgDir });
}

/** 单文件应用（Node 回退路径）：拦截系统模块导入，其余原样交给 data:URL import */
export function rewriteSingleFile(code, fileName) {
  const re = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\/[^'"]+)\2/g;
  const hit = re.exec(maskComments(code));
  if (hit) {
    throw new Error(`单文件应用 "${fileName}" 导入了系统模块 ${hit[3]}；沙箱内不可用，请改用 ctx 能力（见 docs/应用开发指南.md）`);
  }
  return code;
}

/** 沙箱探针：在 iframe realm 里求值模块，只取 default 导出的标量元数据 */
export async function probeSingleFile(node, code) {
  const meta = await sandbox.probe({ code: toDataUrl(code), idHint: node.name });
  return { ...meta };
}

/** 供 launch 使用：产出沙箱内可 import 的入口 data:URL 与包内样式 */
export async function sandboxPayload(app) {
  let code;
  if (app._pkg) code = await bundlePackageModule(app._pkg, app._entry || 'main.js');
  else if (app._srcFile) code = await bundle({ entryPath: app._srcFile, rootDir: USER_APPS_DIR });
  else throw new Error(`应用 ${app.id} 找不到源码入口`);
  const appCss = app._pkg ? await sandbox.readPackageCss(app._pkg) : '';
  return { code: toDataUrl(code), appCss };
}
