/* NovaOS 系统层 —— 能力表（能力面的唯一事实来源）
 *
 * 旧实现里"应用能调什么"写了两遍：
 *   - services/perms.js#ctxFor()     内置应用的同步门面
 *   - services/sandbox.js#SURFACE    沙箱应用的 RPC 白名单
 * 两份表必须手工保持一致，漏改就会出现"内置应用能用、沙箱应用报 EUNSUPPORTED"，
 * 而且没有任何测试能发现。
 *
 * 现在这张表同时驱动两面：
 *   1. perms 用它生成 ctx 门面（并叠加权限守卫）；
 *   2. sandbox 用它生成 guest 可调的 RPC 方法白名单。
 * tools/test_arch.mjs 断言两者完全一致。
 */

/* 声明式权限：id → 展示信息（授权对话框与「设置 → 应用管理」共用） */
export const PERMISSIONS = {
  'vfs.read': { label: '读取文件', desc: '读取您主目录之外的文件与目录' },
  'vfs.write': { label: '写入文件', desc: '在主目录之外创建、修改或删除文件' },
  'net': { label: '网络访问', desc: '通过网络加载或发送数据（fetch）' },
  'sound': { label: '播放声音', desc: '使用系统声卡播放提示音或音频' },
  'clipboard': { label: '剪贴板', desc: '读写系统剪贴板文本' },
  'notify': { label: '系统通知', desc: '弹出系统通知（Toast / 通知中心）' },
  'ai': { label: 'AI 调用', desc: '使用您配置的 AI 服务发起请求（将消耗您的 API 额度）' },
  'screenshot': { label: '屏幕截图', desc: '截取 NovaOS 当前画面（浏览器会要求您确认共享此标签页）' },
  'host': { label: '本机文件', desc: '读写挂载到 /mnt 的本机目录（真实磁盘上的文件）' },
};

/* ctx 命名空间 → 可用方法。沙箱 guest 门面与内置应用门面都由它生成。 */
export const CTX_SURFACE = {
  vfs: [
    'list', 'read', 'stat', 'node', 'exists', 'search', 'usageStats', 'trashList',
    'write', 'append', 'mkdir', 'ensureDir', 'rename', 'mv', 'cp', 'rm', 'restore', 'emptyTrash',
  ],
  notify: ['push'],
  sound: ['tone', 'notify', 'error', 'click'],
  clipboard: ['writeText', 'readText'],
  screen: ['capture'],
  net: ['fetch'],
  ai: ['chat', 'ready', 'active'],
  win: ['setTitle', 'requestClose'],
  settings: ['set'],
  ipc: ['emit'],
};

/* 每个 ctx 方法对应的权限要求（缺省 = 无要求）。
 * 沙箱侧在 host 分发处校验，内置侧在门面生成时包裹，两边同一份规则。 */
export const METHOD_PERMISSION = {
  'vfs.list': 'vfs.read', 'vfs.read': 'vfs.read', 'vfs.stat': 'vfs.read', 'vfs.node': 'vfs.read',
  'vfs.exists': 'vfs.read', 'vfs.search': 'vfs.read', 'vfs.usageStats': 'vfs.read', 'vfs.trashList': 'vfs.read',
  'vfs.write': 'vfs.write', 'vfs.append': 'vfs.write', 'vfs.mkdir': 'vfs.write',
  'vfs.ensureDir': 'vfs.write', 'vfs.rename': 'vfs.write', 'vfs.mv': 'vfs.write', 'vfs.cp': 'vfs.write',
  'vfs.rm': 'vfs.write', 'vfs.restore': 'vfs.write', 'vfs.emptyTrash': 'vfs.write',
  'notify.push': 'notify',
  'sound.tone': 'sound', 'sound.notify': 'sound', 'sound.error': 'sound', 'sound.click': 'sound',
  'clipboard.writeText': 'clipboard', 'clipboard.readText': 'clipboard',
  'screen.capture': 'screenshot',
  'net.fetch': 'net',
  'ai.chat': 'ai', 'ai.ready': 'ai', 'ai.active': 'ai',
};

export const CAPABILITIES = {
  permissions: PERMISSIONS,
  ctxSurface: CTX_SURFACE,
  methodPermission: METHOD_PERMISSION,
};

/** 已知权限名列表（授权校验用） */
export const KNOWN_PERMS = Object.keys(PERMISSIONS);

/** 某方法所需的权限（null = 不需要） */
export function permissionFor(ns, method) {
  return METHOD_PERMISSION[`${ns}.${method}`] || null;
}
