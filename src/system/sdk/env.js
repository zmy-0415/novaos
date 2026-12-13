/* NovaOS HAL —— 运行环境信息（关于本机 / neofetch / 任务管理器共用） */

function browserName() {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return 'Microsoft Edge';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/OPR\//.test(ua)) return 'Opera';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua)) return 'Safari';
  return '浏览器';
}

export const env = {
  ua: navigator.userAgent,
  browser: browserName(),
  platform: navigator.userAgentData?.platform || navigator.platform || '未知平台',
  cores: navigator.hardwareConcurrency || 4,
  memoryGB: navigator.deviceMemory || null,
  screen: () => ({ w: screen.width, h: screen.height, dpr: window.devicePixelRatio || 1 }),
  lang: navigator.language,
  secure: () => window.isSecureContext,
  touch: 'ontouchstart' in window || navigator.maxTouchPoints > 0,
  bootTime: Date.now(),
  uptimeMs: () => Date.now() - (window.__NOVA_BOOT_TS || (window.__NOVA_BOOT_TS = Date.now())),
  async storage() {
    try { return await navigator.storage?.estimate?.() ?? {}; } catch { return {}; }
  },
};

export function fmtBytes(n) {
  if (n == null || isNaN(n)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function fmtDuration(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (h) return `${h} 小时 ${m} 分`;
  if (m) return `${m} 分 ${sec} 秒`;
  return `${sec} 秒`;
}

export function fmtTime(ts) {
  const d = new Date(ts);
  const p = x => String(x).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
