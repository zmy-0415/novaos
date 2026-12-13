/* NovaOS 系统服务：设置（存于 /system/settings.json，变更即时广播） */
import { vfs } from './fs.js';
import { ipc } from '../../kernel/bus.js';

const SETTINGS_PATH = '/system/settings.json';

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
  /* AI 服务（docs/ai-design.md §3.5）：密钥明文存本机，访客/注销语义见 services/ai.js */
  'ai.provider': 'deepseek',
  'ai.providers': {},     // id → { endpoint, model, apiKey }（用户改写预设后落在这里）
  'ai.history': true,     // 会话历史默认保留
  'ai.privacyAcked': false,
  'ai.backupIncludeKeys': false,   // 导出备份是否包含 API Key（默认剥除）
};

const _debounces = {};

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
    clearTimeout(_debounces[key] || (_debounces[key] = 0));
    _debounces[key] = setTimeout(() => {
      vfs.write(SETTINGS_PATH, JSON.stringify(this.data, null, 2)).catch(console.error);
    }, 300);
    ipc.emit('sys/settings', { key, value });
    if (['theme', 'accent'].includes(key)) this.applyTheme();
  },

  applyTheme() {
    const html = document.documentElement;
    html.dataset.theme = this.data.theme === 'light' ? 'light' : 'dark';
    html.style.setProperty('--accent', this.data.accent);
    /* 浏览器边框/PWA 标题栏颜色随主题联动 */
    try {
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', this.data.theme === 'light' ? '#f6f7fa' : '#0b1220');
    } catch { /* 测试桩环境无 meta */ }
    ipc.emit('sys/theme');
  },

  async reset() {
    this.data = { ...DEFAULT_SETTINGS, firstRun: false };
    await vfs.write(SETTINGS_PATH, JSON.stringify(this.data, null, 2));
    this.applyTheme();
    ipc.emit('sys/settings', { key: '*', value: null });
  },
};
