/* NovaOS 服务 —— 应用包清单（manifest）校验与归一化
 * 被 pkginst(安装器)、registry(包加载)、tools/pack.mjs(命令行打包器) 共用；
 * 零 DOM / 零浏览器依赖，Node 与浏览器通用。
 */

export const MANIFEST_NAME = 'app.json';
export const PKG_EXT = '.napkg';
export const PKG_MIME = 'application/x-nova-app-package';

/* 与 services/perms.js 对齐的权限名（这里只做粗校验，归一化交给 perms.normalize） */
const KNOWN_PERMS = new Set(['fs', 'vfs.read', 'vfs.write', 'net', 'sound', 'clipboard', 'notify', 'ai']);

export class ManifestError extends Error { }

/**
 * 校验并归一化应用包清单。非法时抛 ManifestError（信息面向包作者，可读）。
 * 返回归一化后的清单（带默认值）。
 */
export function validateManifest(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ManifestError('清单 app.json 必须是 JSON 对象');
  const m = { ...raw };

  /* id：小写字母开头，小写字母/数字/连字符，2-32 位 */
  if (typeof m.id !== 'string' || !/^[a-z][a-z0-9-]{1,31}$/.test(m.id)) {
    throw new ManifestError(`清单字段 "id" 非法："${String(m.id)}"。要求 2-32 位、小写字母开头，只含小写字母/数字/连字符（如 "my-weather"）。`);
  }

  /* title */
  if (typeof m.title !== 'string' || !m.title.trim() || m.title.length > 40) {
    throw new ManifestError('清单字段 "title" 缺失或过长（1-40 字符）。');
  }

  /* version：宽松 semver（x.y 或 x.y.z，可带 -beta 后缀） */
  if (typeof m.version !== 'string' || !/^\d+\.\d+(\.\d+)?(-[\w.]+)?$/.test(m.version)) {
    throw new ManifestError(`清单字段 "version" 非法："${m.version}"。建议三段式，如 "1.0.0"、"1.2.0-beta.1"。`);
  }

  /* entry：相对包根，不允许逃逸 */
  if (m.entry === undefined) m.entry = 'main.js';
  if (typeof m.entry !== 'string' || !m.entry.trim()) throw new ManifestError('清单字段 "entry" 必须是非空文件名。');
  if (m.entry.includes('..') || /^[\\/]/.test(m.entry)) throw new ManifestError('清单字段 "entry" 必须是包内相对路径（如 "main.js" 或 "src/main.js"），不能以 / 开头或包含 ".."。');

  /* 可选字符串字段（homepage 另行校验协议） */
  for (const k of ['author', 'description', 'homepage']) {
    if (m[k] !== undefined && typeof m[k] !== 'string') throw new ManifestError(`清单字段 "${k}" 必须是字符串。`);
  }
  if (m.author !== undefined && m.author.length > 60) throw new ManifestError('清单字段 "author" 不能超过 60 字符。');

  /* icon：emoji 字符串（1-4 字符）或 SVG 片段（'<' 开头）；另支持包内 icon.svg */
  if (m.icon !== undefined && (typeof m.icon !== 'string' || m.icon.length > 8)) {
    throw new ManifestError('清单字段 "icon" 必须是 emoji/单字符字符串；矢量图标请提供包内 icon.svg 文件。');
  }

  /* color：可选 #rgb/#rrggbb */
  if (m.color !== undefined && !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(m.color))) {
    throw new ManifestError(`清单字段 "color" 非法："${m.color}"，应为 #rgb 或 #rrggbb。`);
  }

  /* permissions：可选字符串数组，粗校验由 perms.normalize 兜底 */
  if (m.permissions !== undefined) {
    if (!Array.isArray(m.permissions) || m.permissions.some(p => typeof p !== 'string')) {
      throw new ManifestError('清单字段 "permissions" 必须是字符串数组，例如 ["vfs.read","notify"]。');
    }
  }

  /* window：可选窗口参数 */
  if (m.window !== undefined) {
    const w = m.window || {};
    m.window = {
      width: Number.isFinite(w.width) ? Math.round(w.width) : 420,
      height: Number.isFinite(w.height) ? Math.round(w.height) : 320,
      resizable: w.resizable !== false,
      singleton: !!w.singleton,
    };
  } else {
    m.window = { width: 420, height: 320, resizable: true, singleton: false };
  }

  /* homepage/description 长度保护 */
  if (m.description && m.description.length > 200) m.description = m.description.slice(0, 197) + '…';
  if (m.homepage && !/^(https?:\/\/|nova:\/\/)/i.test(m.homepage)) m.homepage = null;
  return m;
}
