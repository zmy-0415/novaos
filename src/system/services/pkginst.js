/* NovaOS 服务 —— 应用包安装器（.napkg）
 *
 * .napkg = zip(store) 档案，根目录含 app.json 清单 + main.js 入口（可多文件）。
 * 本服务负责：读档 → 解包 → 校验清单 → 用户确认 → 落盘到 /apps/<id>/ 。
 * 注册表（apps.js）监听 /apps 变化后自动扫描 app.json 并懒加载，无需重启。
 * 规范与文档：docs/应用打包与分发.md
 */
import { vfs } from './fs.js';
import { guessMime } from '../../kernel/vfs/model.js';
import { users } from './users.js';
import { modal } from '../sdk/modal.js';
import { notify } from './notify.js';
import { unzip, decodeText } from './zip.js';
import { perms, PERMISSIONS } from './perms.js';
import { registry } from './apps.js';
import { validateManifest, ManifestError, MANIFEST_NAME, PKG_EXT } from './pkgmanifest.js';

const ZIP_MAGIC = 0x504b0304;   // "PK\x03\x04"

/** base64(dataURL) → Uint8Array（浏览器与 Node 通用） */
function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** VFS 节点内容 → 字节（dataURL 或纯文本均可） */
function contentToBytes(content) {
  if (typeof content === 'string' && content.startsWith('data:')) {
    const comma = content.indexOf(',');
    if (comma > 0) return base64ToBytes(content.slice(comma + 1));
  }
  return new TextEncoder().encode(String(content ?? ''));
}

/** 节点是否为可安装的应用包文件 */
export function isPackageNode(n) {
  return !!n && n.type === 'file' && typeof n.name === 'string' && n.name.toLowerCase().endsWith(PKG_EXT);
}

/**
 * 解出包字节 → { manifest, files: [{ path, data(Uint8Array) }] }。
 * 兼容两种布局：根目录直接放 app.json，或只有一个顶层目录把 app.json 放在里面。
 */
function unpack(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) throw new Error('空文件或不是有效的包');
  const magic = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, false);
  if (magic !== ZIP_MAGIC) throw new Error('不是有效的 .napkg 应用包（应为 zip 档案）');
  const entries = unzip(bytes).filter(e => !e.dir);
  if (!entries.length) throw new Error('应用包内没有文件');

  let root = '';
  const at = entries.find(e => e.path === MANIFEST_NAME);
  if (!at) {
    /* 唯一顶层目录包：xxx/app.json */
    const tops = new Set(entries.map(e => e.path.split('/')[0]));
    if (tops.size === 1) {
      root = [...tops][0] + '/';
      if (!entries.some(e => e.path === `${root}${MANIFEST_NAME}`)) {
        throw new Error(`应用包内缺少 ${MANIFEST_NAME} 清单`);
      }
    } else {
      throw new Error(`应用包内缺少 ${MANIFEST_NAME} 清单`);
    }
  }
  const files = entries
    .map(e => ({ path: root ? e.path.slice(root.length) : e.path, data: e.data }))
    .filter(f => f.path);
  const manifest = validateManifest(JSON.parse(decodeText(files.find(f => f.path === MANIFEST_NAME).data)));
  if (!files.some(f => f.path === manifest.entry)) {
    throw new ManifestError(`入口文件 "${manifest.entry}" 不在包内。请检查清单 entry 字段或重新打包。`);
  }
  return { manifest, files };
}

/** 在确认弹窗里展示的包信息（纯文本） */
function manifestSummary(m, updating) {
  const permsText = (m.permissions || []).length
    ? m.permissions.map(p => PERMISSIONS[p]?.label || p).join('、')
    : '未声明（按最小权限运行）';
  return [
    `${m.icon && !m.icon.startsWith('<') ? m.icon + ' ' : ''}${m.title}  v${m.version}`,
    m.author ? `作者：${m.author}` : null,
    m.description || null,
    '',
    `${updating ? '更新目标' : '安装位置'}：/apps/${m.id}/`,
    `权限：${permsText}`,
  ].filter(x => x !== null).join('\n');
}

/**
 * 安装一个应用包到 /apps/<id>/。
 * @param {Uint8Array} bytes 包字节
 * @param {object} opts { interactive: 弹确认框（默认 true）, sourceName: 来源提示 }
 * @returns {Promise<{id, version, replaced}>}
 */
export async function installFromBytes(bytes, opts = {}) {
  const { manifest, files } = unpack(bytes);
  const id = manifest.id;

  /* 与内置应用冲突 → 拒绝（用户应用优先级低于内置，装了也用不上） */
  const existing = registry.get(id);
  if (existing && existing._builtin) {
    throw new ManifestError(`应用 id "${id}" 与系统内置应用冲突，无法安装。请更换包 id。`);
  }
  const updating = !!(existing && existing._user);

  if (opts.interactive !== false) {
    const ok = await modal.confirm({
      title: updating ? '更新应用包' : '安装应用包',
      message: manifestSummary(manifest, updating) + '\n\n安装后可在 设置 → 应用管理 中查看与卸载。',
      okText: updating ? '更新' : '安装',
    });
    if (!ok) return null;
  }

  /* 更新时先清空旧目录（避免残留旧文件），再整包写入 */
  const dst = `/apps/${id}`;
  if (updating && vfs.stat(dst)) await vfs.rm(dst, { toTrash: false });
  await vfs.ensureDir(dst);

  for (const f of files) {
    if (f.path === MANIFEST_NAME) continue;   // 清单最后写（写完即触发注册表扫描）
    const p = `${dst}/${f.path}`;
    await vfs.ensureDir(p.slice(0, p.lastIndexOf('/')));   // 子目录按需创建（包内多级路径）
    /* v1 规范：包内文件一律按 UTF-8 文本写入（图片等资源请内联 data: URL，见文档） */
    await vfs.write(p, decodeText(f.data), { mime: guessMime(f.path, 'file') });
  }
  await vfs.write(`${dst}/${MANIFEST_NAME}`, JSON.stringify(manifest, null, 2), { mime: 'application/json' });

  notify.push({
    title: updating ? '应用包已更新' : '应用包已安装',
    body: `${manifest.title} v${manifest.version}${manifest.author ? ` · ${manifest.author}` : ''}`,
    icon: 'grid',
    source: '应用安装器',
  });
  return { id, version: manifest.version, replaced: updating };
}

/** 从 VFS 中的 .napkg 文件安装（资源管理器双击 / 右键 / 终端 pkg install） */
export async function installDialog(path) {
  const node = vfs.stat(path);
  if (!node) throw new Error(`找不到文件: ${path}`);
  const sourceName = node.name;
  try {
    const bytes = contentToBytes(await vfs.read(path));
    const r = await installFromBytes(bytes, { interactive: true });
    if (r) {
      notify.push({
        title: r.replaced ? '应用已更新' : '应用已安装',
        body: `${registry.get(r.id)?.title || r.id} v${r.version} · 可在开始菜单启动`,
        icon: 'grid', source: '应用安装器',
      });
    }
    return r;
  } catch (e) {
    modal.alert({
      title: '安装失败',
      message: `${node.name}：${e instanceof ManifestError ? e.message : (e?.message || String(e))}`,
    });
    return null;
  }
}

/** 设置 → 应用管理：从本机文件安装（File 对象） */
export async function installFromFile(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  try {
    return await installFromBytes(buf, { interactive: true });
  } catch (e) {
    modal.alert({ title: '安装失败', message: `${file.name}：${e?.message || e}` });
    return null;
  }
}

/** 当前登录用户的下载目录（安装包落地位置约定） */
export function downloadsDir() {
  const name = users.currentUser()?.name;
  return name ? `/home/${name}/下载` : null;
}
