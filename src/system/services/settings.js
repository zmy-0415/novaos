/* NovaOS 系统服务：设置（存于 /system/settings.json，变更即时广播） */
import { vfs } from './fs.js';
import { ipc } from '../../kernel/bus.js';

const SETTINGS_PATH = '/system/settings.json';

/** 强调色上的文字颜色：按相对亮度选深/白，浅青色配深字、深蓝紫配白字（始终满足对比度优先） */
function accentContrast(hex) {
  let h = String(hex || '').replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) return '#06131c';
  const lin = (v) => {
    const c = parseInt(v, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const L = 0.2126 * lin(h.slice(0, 2)) + 0.7152 * lin(h.slice(2, 4)) + 0.0722 * lin(h.slice(4, 6));
  return L > 0.19 ? '#06131c' : '#ffffff';
}

export const DEFAULT_SETTINGS = {
  theme: 'light',   // 默认白色（浅色）主题
  themeMigrated: true,   // 新装/重置系统不再触发一次性迁移
  accent: '#4cc2ff',
  wallpaper: 'snow',
  customWallpaper: null,
  taskbarAlign: 'center',
  volume: 0.7,
  muted: false,
  dnd: false,
  brightness: 1,
  firstRun: true,
  deskIcons: {},
  session: [],
  activeWorkspace: 0,
  recentApps: [],   // 最近成功打开的应用 id（开始菜单「最近使用」）
  /* AI 服务（docs/ai-design.md §3.5）：密钥明文存本机，访客/注销语义见 services/ai.js */
  'ai.provider': 'deepseek',
  'ai.providers': {},     // id → { endpoint, model, apiKey }（用户改写预设后落在这里）
  'ai.history': true,     // 会话历史默认保留
  'ai.privacyAcked': false,
  'ai.agent.autoApprove': false,   // AI 面板工具自动审批（默认仍逐张确认）
  'ai.backupIncludeKeys': false,   // 导出备份是否包含 API Key（默认剥除）
};

const _debounces = {};
let _dirty = false;   // data 有尚未落盘的修改（set 后 300ms 内或 flush 前）

export const settings = {
  data: { ...DEFAULT_SETTINGS },

  async init() {
    try {
      const raw = await vfs.read(SETTINGS_PATH);
      Object.assign(this.data, JSON.parse(raw));
    } catch { /* 首次开机使用默认值 */ }
    /* 一次性迁移：默认配色切换为白色主题时，把老用户已存的深色设置也切过去一次；
       之后用户手动选回深色会正常保留（themeMigrated 已置位，不再重复迁移） */
    if (this.data.themeMigrated !== true) {
      this.data.theme = 'light';
      this.data.themeMigrated = true;
      this.set('theme', 'light');   // 走 set 触发落盘与广播
    }
    this.applyTheme();
  },

  get(key, fallback) {
    return this.data[key] ?? fallback;
  },
  all() { return { ...this.data }; },

  set(key, value) {
    this.data[key] = value;
    _dirty = true;
    clearTimeout(_debounces[key] || (_debounces[key] = 0));
    _debounces[key] = setTimeout(() => {
      _debounces[key] = 0;
      _dirty = false;
      vfs.write(SETTINGS_PATH, JSON.stringify(this.data, null, 2)).catch(console.error);
    }, 300);
    ipc.emit('sys/settings', { key, value });
    if (['theme', 'accent'].includes(key)) this.applyTheme();
  },

  /** 立刻把待写设置落盘（pagehide / 退出前调用）；没有待写改动时不产生空写 */
  async flush() {
    for (const key of Object.keys(_debounces)) {
      if (_debounces[key]) { clearTimeout(_debounces[key]); _debounces[key] = 0; }
    }
    if (!_dirty) return;
    _dirty = false;
    try { await vfs.write(SETTINGS_PATH, JSON.stringify(this.data, null, 2)); }
    catch (e) { console.error(e); }
  },

  applyTheme() {
    const html = document.documentElement;
    html.dataset.theme = this.data.theme === 'light' ? 'light' : 'dark';
    html.style.setProperty('--accent', this.data.accent);
    html.style.setProperty('--on-accent', accentContrast(this.data.accent));
    /* 浏览器边框/PWA 标题栏颜色随主题联动 */
    try {
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', this.data.theme === 'light' ? '#f6f7fa' : '#0b1220');
    } catch { /* 测试桩环境无 meta */ }
    ipc.emit('sys/theme');
  },

  async reset() {
    for (const key of Object.keys(_debounces)) {
      if (_debounces[key]) { clearTimeout(_debounces[key]); _debounces[key] = 0; }
    }
    _dirty = false;
    this.data = { ...DEFAULT_SETTINGS, firstRun: false };
    await vfs.write(SETTINGS_PATH, JSON.stringify(this.data, null, 2));
    this.applyTheme();
    ipc.emit('sys/settings', { key: '*', value: null });
  },
};
