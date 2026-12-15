/* NovaOS UI：图标库 —— 系统线性图标 + 彩色应用图标 + 文件节点图标 */
import { shortcutAppOf } from '../../kernel/vfs/model.js';

const LINE = 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';

const GLYPHS = {
  'app': '<rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/>',
  'search': '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.4-4.4"/>',
  'chrome-min': '<path d="M5 12h14"/>',
  'chrome-max': '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  'chrome-restore': '<rect x="8" y="8" width="10.5" height="10.5" rx="1.5"/><path d="M5.5 14.5v-8a1 1 0 0 1 1-1h9"/>',
  'chrome-close': '<path d="m6 6 12 12M18 6 6 18"/>',
  'chev-l': '<path d="m14.5 5.5-6.5 6.5 6.5 6.5"/>',
  'chev-r': '<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>',
  'chev-u': '<path d="m5.5 14.5 6.5-6.5 6.5 6.5"/>',
  'chev-d': '<path d="m5.5 9.5 6.5 6.5 6.5-6.5"/>',
  'refresh': '<path d="M20.5 12a8.5 8.5 0 1 1-2.5-6M20.5 3.5v5h-5"/>',
  'home': '<path d="m4 11 8-7.5L20 11"/><path d="M6 9.8V20h12V9.8"/>',
  'folder': '<path d="M3.5 7A2.5 2.5 0 0 1 6 4.5h4l2 2.5h6A2.5 2.5 0 0 1 20.5 9.5V17A2.5 2.5 0 0 1 18 19.5H6A2.5 2.5 0 0 1 3.5 17z"/>',
  'folder-plus': '<path d="M3.5 7A2.5 2.5 0 0 1 6 4.5h4l2 2.5h6A2.5 2.5 0 0 1 20.5 9.5V17A2.5 2.5 0 0 1 18 19.5H6A2.5 2.5 0 0 1 3.5 17z"/><path d="M12 10.5v5M9.5 13h5"/>',
  'file': '<path d="M6.5 3.5h7.5l4 4v13h-11.5z"/><path d="M13.5 3.5v4.5H18"/>',
  'file-text': '<path d="M6.5 3.5h7.5l4 4v13h-11.5z"/><path d="M13.5 3.5v4.5H18"/><path d="M9 12h6M9 15.5h6"/>',
  'markdown': '<rect x="2.5" y="5.5" width="19" height="13" rx="2"/><path d="m6 15v-5.5l3 3.5 3-3.5V15"/><path d="M17.5 9.5v5.5m0 0-2-2m2 2 2-2"/>',
  'sort': '<path d="M7 5.5v13M7 18.5 4.5 16M7 18.5l2.5-2.5M17 18.5v-13M17 5.5 14.5 8M17 5.5 19.5 8"/>',
  'image': '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m6 17.5 4.5-5 3.5 3.5 2.5-2.5 4 4"/>',
  'music': '<path d="M9.5 18V6l10-2.2v11.4"/><circle cx="7.2" cy="18.2" r="2.5"/><circle cx="17.2" cy="15.4" r="2.5"/>',
  'terminal-sm': '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="m7 9.5 3 3-3 3M12.5 15.5h4.5"/>',
  'gear': '<circle cx="12" cy="12" r="3.1"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.2.62.75 1.07 1.4 1.12H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  'bell': '<path d="M18 9.2a6 6 0 1 0-12 0c0 6.8-2.6 7.8-2.6 7.8h17.2S18 16 18 9.2"/><path d="M10.2 20.5a2 2 0 0 0 3.6 0"/>',
  'bell-off': '<path d="M18 9.2a6 6 0 1 0-12 0c0 6.8-2.6 7.8-2.6 7.8h17.2S18 16 18 9.2"/><path d="M10.2 20.5a2 2 0 0 0 3.6 0"/><path d="M4 4l16 16"/>',
  'wifi': '<path d="M2.5 9.3a15 15 0 0 1 19 0M5.3 12.8a11 11 0 0 1 13.4 0M8.4 16.2a6.5 6.5 0 0 1 7.2 0"/><circle cx="12" cy="19.4" r="1.4" fill="currentColor" stroke="none"/>',
  'volume': '<path d="M4 9.5v5h3.4L12 19V5L7.4 9.5H4z" fill="currentColor" stroke="none"/><path d="M15.5 9.2a4.2 4.2 0 0 1 0 5.6M18 6.8a8 8 0 0 1 0 10.4"/>',
  'volume-x': '<path d="M4 9.5v5h3.4L12 19V5L7.4 9.5H4z" fill="currentColor" stroke="none"/><path d="m16 9.5 5 5m0-5-5 5"/>',
  'battery': '<rect x="2.5" y="8" width="16.5" height="8.5" rx="2"/><path d="M21.5 10.5v3.5"/><rect x="4.5" y="10" width="9" height="4.5" rx="1" fill="currentColor" stroke="none"/>',
  'power': '<path d="M12 3.5V11"/><path d="M7 6.2a7.5 7.5 0 1 0 10 0"/>',
  'lock': '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  'user': '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
  'users': '<circle cx="9" cy="8.5" r="3.5"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 5.6a3.5 3.5 0 0 1 0 5.8M17.5 14.5a6 6 0 0 1 3.5 5.5"/>',
  'plus': '<path d="M12 5v14M5 12h14"/>',
  'minus': '<path d="M5 12h14"/>',
  'check': '<path d="m4.5 12.5 5 5L19.5 6.5"/>',
  'x': '<path d="m6 6 12 12M18 6 6 18"/>',
  'info': '<circle cx="12" cy="12" r="8.8"/><path d="M12 11v5.2M12 7.6v.5"/>',
  'alert': '<circle cx="12" cy="12" r="8.8"/><path d="M12 7.5v5.5M12 16.4v.5"/>',
  'trash': '<path d="M4 7h16M9.5 7V5.4A1.4 1.4 0 0 1 10.9 4h2.2a1.4 1.4 0 0 1 1.4 1.4V7"/><path d="m5.5 7 .9 12.1A2 2 0 0 0 8.4 21h7.2a2 2 0 0 0 2-1.9L18.5 7"/><path d="M10 11v6M14 11v6"/>',
  'pencil': '<path d="M14.5 5.5 18.5 9.5 8 20H4v-4z"/><path d="m12.5 7.5 4 4"/>',
  'copy': '<rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M5.5 15.5h-1a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  'scissors': '<circle cx="6" cy="6.5" r="2.5"/><circle cx="6" cy="17.5" r="2.5"/><path d="M8.1 8 20 19M8.1 16 20 5"/>',
  'clipboard': '<rect x="5" y="4.5" width="14" height="17" rx="2.5"/><path d="M9 4.5a3 3 0 0 1 6 0"/><path d="M9 11h6M9 15h4"/>',
  'download': '<path d="M12 4v10.5m0 0 4.2-4.2M12 14.5 7.8 10.3"/><path d="M4.5 19.5h15"/>',
  'upload': '<path d="M12 14.5V4m0 0 4.2 4.2M12 4 7.8 8.2"/><path d="M4.5 19.5h15"/>',
  'external': '<path d="M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4"/><path d="M14 4h6v6"/><path d="M20 4 11.5 12.5"/>',
  'grid': '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  'taskview': '<rect x="3.5" y="5" width="7.5" height="14" rx="2"/><rect x="13" y="5" width="7.5" height="6" rx="2"/><rect x="13" y="14" width="7.5" height="5" rx="2"/>',
  'list': '<path d="M8.5 6.5h12M8.5 12h12M8.5 17.5h12"/><circle cx="4.6" cy="6.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.6" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.6" cy="17.5" r="1.2" fill="currentColor" stroke="none"/>',
  'save': '<path d="M4.5 5.5A2 2 0 0 1 6.5 3.5h9l4 4v11a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2z"/><path d="M8 3.5v5h7v-5M8 20.5v-6h8v6"/>',
  'star': '<path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z"/>',
  'pin': '<path d="M9.5 3.5h5l-.6 6.2 3.1 3.8H7l3.1-3.8z"/><path d="M12 13.5V21"/>',
  'more-h': '<circle cx="5.5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
  'sun': '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M4.8 4.8l1.8 1.8M17.4 17.4l1.8 1.8M19.2 4.8l-1.8 1.8M6.6 17.4l-1.8 1.8"/>',
  'moon': '<path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z"/>',
  'monitor': '<rect x="3" y="4.5" width="18" height="13" rx="2"/><path d="M9 20.5h6M12 17.5v3"/>',
  'cpu': '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="10" y="10" width="4" height="4" fill="currentColor" stroke="none"/><path d="M9 2.5V6M15 2.5V6M9 18v3.5M15 18v3.5M2.5 9H6M2.5 15H6M18 9h3.5M18 15h3.5"/>',
  'disk': '<ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6"/><path d="M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3"/>',
  'clock': '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  'history': '<path d="M4.5 5.5v4h4"/><path d="M4.8 9.3A8.5 8.5 0 1 1 3.5 13"/><path d="M12 8v4.2l3 1.8"/>',
  'play': '<path d="M8 5.4v13.2L19 12z" fill="currentColor" stroke="none"/>',
  'pause': '<rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none"/><rect x="15.4" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none"/>',
  'skip-b': '<path d="M18.5 5.4v13.2L8 12z" fill="currentColor" stroke="none"/><rect x="5" y="5" width="2.6" height="14" rx="1.1" fill="currentColor" stroke="none"/>',
  'skip-f': '<path d="M5.5 5.4v13.2L16 12z" fill="currentColor" stroke="none"/><rect x="16.4" y="5" width="2.6" height="14" rx="1.1" fill="currentColor" stroke="none"/>',
  'stop': '<rect x="6.5" y="6.5" width="11" height="11" rx="1.6" fill="currentColor" stroke="none"/>',
  'flag': '<path d="M6 21V4"/><path d="M6 5c4.5-2.5 8 2.5 12.5 0v8C14 18.5 10.5 13.5 6 16z"/>',
  'globe': '<circle cx="12" cy="12" r="8.8"/><ellipse cx="12" cy="12" rx="4" ry="8.8"/><path d="M3.2 12h17.6M4.5 7.5h15M4.5 16.5h15"/>',
  'sliders': '<path d="M5 7h14M5 12h14M5 17h14"/><circle cx="9" cy="7" r="2.1" fill="var(--bg-window-solid)" stroke="currentColor"/><circle cx="15" cy="12" r="2.1" fill="var(--bg-window-solid)"/><circle cx="8" cy="17" r="2.1" fill="var(--bg-window-solid)"/>',
  'palette': '<path d="M12 3.5A8.5 8.5 0 1 0 12.3 20c1.5 0 2.2-1.2 1.7-2.4-.7-1.6.4-3.1 2-3.1h2A4.5 4.5 0 0 0 20.5 14 8.7 8.7 0 0 0 12 3.5z"/><circle cx="8" cy="10" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="7.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="16.4" cy="9.4" r="1.2" fill="currentColor" stroke="none"/>',
  'bomb': '<circle cx="10.5" cy="13.5" r="6.5"/><path d="M15 8.8l2.5-2.5"/><path d="M16 3.5l.01.01M19.5 7l.01.01M21 11l.01.01"/>',
  'arrow-up': '<path d="M12 19V5m0 0-6 6m6-6 6 6"/>',
  'arrow-down': '<path d="M12 5v14m0 0 6-6m-6 6-6-6"/>',
  'restore-bin': '<path d="M4 7h16M9.5 7V5.4A1.4 1.4 0 0 1 10.9 4h2.2a1.4 1.4 0 0 1 1.4 1.4V7"/><path d="m5.5 7 .9 12.1A2 2 0 0 0 8.4 21h7.2a2 2 0 0 0 2-1.9L18.5 7"/><path d="m10.5 12.5 2 2 3.5-3.5"/>',
  'paint': '<path d="m14 5.5 4.5 4.5L9 19.5l-5 1 1-5z"/><path d="m12.5 7 4.5 4.5"/><path d="M18.5 3.5a2.2 2.2 0 0 1 3 3L20 10l-4.5-4.5z"/>',
  'sparkle': '<path d="M12 4.5 13.6 9l4.4 1.6-4.4 1.6L12 16.7l-1.6-4.5L6 10.6 10.4 9z"/><path d="M18.5 15.5v3.6M16.7 17.3h3.6"/><path d="M6 17.5v2.6M4.7 18.8h2.6"/>',
};

export function icon(name, size = 16, cls = '') {
  const inner = GLYPHS[name] || GLYPHS.file;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" ${cls ? `class="${cls}"` : ''} ${LINE}>${inner}</svg>`;
}

/* ---------- 彩色应用图标（48 viewBox） ---------- */
/* 每次调用都给 defs 的 id 加唯一后缀，并同步改写 url(#…) 引用。
   同一图标会被桌面、任务栏、窗口标题栏、开始菜单各插一份，重复 id 使
   url(#ngx) 只认文档里的第一个；任务栏/开始菜单用 innerHTML='' 重建时把
   那个节点删掉，Chrome 不会为其余实例重新解析引用，图标就变空白，
   要刷新才恢复。让每份 SVG 自包含即可根治。 */
let tileSeq = 0;
const tile = (defs, body) => (s = 32) => {
  const ns = 'i' + (++tileSeq).toString(36);
  /* defs 与 body 一起改写：用户应用图标把 <defs> 也塞在 body 里 */
  const inner = String(defs || '') + String(body);
  const ids = [...inner.matchAll(/id="([^"]+)"/g)].map(m => m[1]);
  const out = ids.reduce((acc, id) => acc.split(`"${id}"`).join(`"${id}-${ns}"`), inner);
  const fixed = ids.reduce((acc, id) => acc.split(`url(#${id})`).join(`url(#${id}-${ns})`), out);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="${s}" height="${s}" aria-hidden="true">${fixed}</svg>`;
};

const APP = {
  explorer: tile(
    '<linearGradient id="ngx" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd977"/><stop offset="1" stop-color="#eda23b"/></linearGradient>',
    `<path d="M5 12a3.5 3.5 0 0 1 3.5-3.5h9.8l4 4.5H40a3 3 0 0 1 3 3V16H5z" fill="#e09a2f"/>
     <rect x="5" y="16.5" width="38" height="24.5" rx="3.5" fill="url(#ngx)"/>
     <path d="M5 20h38v1.6H5z" fill="#fff" opacity=".28"/>`),
  terminal: tile('',
    `<rect x="4" y="7" width="40" height="34" rx="6" fill="#23252f"/>
     <rect x="4" y="7" width="38" height="9" rx="4.5" fill="#2e3140"/>
     <circle cx="10" cy="11.5" r="1.7" fill="#ff5f57"/><circle cx="15" cy="11.7" r="1.7" fill="#febc2e"/><circle cx="20" cy="11.7" r="1.7" fill="#28c840"/>
     <path d="M12 23.5l6 5.5-6 5.5" stroke="#4ade80" stroke-width="3.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
     <path d="M23 32.5h10" stroke="#4ade80" stroke-width="3.2" stroke-linecap="round"/>`),
  editor: tile('',
    `<rect x="9" y="4" width="30" height="40" rx="4.5" fill="#eaf2ff"/>
     <path d="M29 4l10 10h-8a2 2 0 0 1-2-2z" fill="#b9d5ff"/>
     <path d="M15 21h18M15 27h18M15 33h11" stroke="#3b82f6" stroke-width="2.8" stroke-linecap="round"/>`),
  calculator: tile(
    '<linearGradient id="ngc" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a78bfa"/><stop offset="1" stop-color="#7c3aed"/></linearGradient>',
    `<rect x="9" y="4" width="30" height="40" rx="6" fill="url(#ngc)"/>
     <rect x="13" y="9" width="22" height="9" rx="2" fill="#17122b" opacity=".55"/>
     <g fill="#fff"><circle cx="16" cy="25.5" r="2.3"/><circle cx="24" cy="25.5" r="2.3"/><circle cx="32" cy="25.5" r="2.3"/><circle cx="16" cy="33.5" r="2.3"/><circle cx="24" cy="33.5" r="2.3"/><circle cx="32" cy="33.5" r="2.3"/></g>`),
  paint: tile('',
    `<circle cx="23" cy="24" r="18" fill="#f2f3f6"/>
     <circle cx="31" cy="35" r="5.5" fill="#f2f3f6"/>
     <circle cx="17" cy="17.5" r="2.7" fill="#ef4444"/><circle cx="24.5" cy="13.5" r="2.7" fill="#f59e0b"/>
     <circle cx="31.5" cy="17.5" r="2.7" fill="#3b82f6"/><circle cx="14" cy="25.5" r="2.7" fill="#22c55e"/>
     <path d="M27 35c4.5-1.2 7-4.5 7.5-8.5" stroke="#f59e0b" stroke-width="3.2" fill="none" stroke-linecap="round"/>`),
  browser: tile(
    '<radialGradient id="ngb" cx=".35" cy=".3" r="1"><stop offset="0" stop-color="#67d4ff"/><stop offset="1" stop-color="#1466c0"/></radialGradient>',
    `<circle cx="24" cy="24" r="18" fill="url(#ngb)"/>
     <ellipse cx="24" cy="24" rx="8.5" ry="18" fill="none" stroke="#fff" stroke-width="2.2"/>
     <path d="M6.5 24h35M9.5 15.5h29M9.5 32.5h29" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>`),
  gallery: tile(
    '<linearGradient id="ngg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffb56b"/><stop offset=".55" stop-color="#e05c88"/><stop offset="1" stop-color="#7a4fd0"/></linearGradient>',
    `<rect x="6" y="9" width="36" height="30" rx="5" fill="url(#ngg)"/>
     <circle cx="16.5" cy="19.5" r="4" fill="#ffffffcc"/>
     <path d="M9 36l10.5-11.5 7.5 7.5 5.5-4.5 9 8.5" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`),
  music: tile(
    '<linearGradient id="ngm" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f472b6"/><stop offset="1" stop-color="#8b5cf6"/></linearGradient>',
    `<circle cx="24" cy="24" r="18" fill="url(#ngm)"/>
     <path d="M20 33.5V17.5l14-3.2v13.2" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"/>
     <circle cx="17" cy="33.8" r="4.2" fill="#fff"/><circle cx="31" cy="27.8" r="3.9" fill="#fff"/>`),
  calendar: tile('',
    `<rect x="7" y="8" width="34" height="33" rx="5" fill="#fdfdfe"/>
     <path d="M7 16a5 5 0 0 1 5-5h24a5 5 0 0 1 5 5v5.5H7z" fill="#e5484d"/>
     <g fill="#c6cdd9"><rect x="12.5" y="27" width="6.5" height="5.5" rx="1.2"/><rect x="21" y="27" width="6.5" height="5.5" rx="1.2"/><rect x="29.5" y="27" width="6.5" height="5.5" rx="1.2"/><rect x="12.5" y="34.5" width="6.5" height="5" rx="1.2"/></g>
     <rect x="21" y="34.5" width="6.5" height="5" rx="1.2" fill="#4cc2ff"/>`),
  settings: tile('',
    `<circle cx="24" cy="24" r="7.5" fill="none" stroke="#9aa4b5" stroke-width="4.6"/>
     <g stroke="#9aa4b5" stroke-width="4.6" stroke-linecap="round">
       <path d="M24 5.5v6M24 36.5v6M5.5 24h6M36.5 24h6M10.6 10.6l4.2 4.2M33.2 33.2l4.2 4.2M37.4 10.6l-4.2 4.2M10.6 37.4l4.2-4.2"/>
     </g>`),
  taskmgr: tile('',
    `<rect x="5" y="5" width="38" height="38" rx="8" fill="#1f2937"/>
     <rect x="12" y="26" width="6.5" height="13" rx="1.8" fill="#4cc2ff"/>
     <rect x="20.7" y="18" width="6.5" height="21" rx="1.8" fill="#a78bfa"/>
     <rect x="29.4" y="11.5" width="6.5" height="27.5" rx="1.8" fill="#34d399"/>`),
  minesweeper: tile('',
    `<circle cx="21" cy="28" r="13" fill="#333846"/>
     <circle cx="16.5" cy="23.5" r="3.4" fill="#ffffff4d"/>
     <path d="M29.5 19.5 36 13" stroke="#fbbf24" stroke-width="3.4" stroke-linecap="round"/>
     <path d="M36.5 5.5v6M33.5 8.5h6" stroke="#fbbf24" stroke-width="2.6" stroke-linecap="round"/>`),
  snake: tile('',
    `<path d="M11 35.5c0-5.2 4.2-8.8 9.7-8.8H30c3.7 0 6.1-2.5 6.1-5.9 0-3.5-2.4-5.9-6.1-5.9H14.5" fill="none" stroke="#34d399" stroke-width="6.6" stroke-linecap="round"/>
     <circle cx="38.5" cy="35" r="4.6" fill="#f87171"/>`),
  pomodoro: tile(
    '<radialGradient id="ngpo" cx=".35" cy=".3" r="1"><stop offset="0" stop-color="#ff7a70"/><stop offset="1" stop-color="#dc2626"/></radialGradient>',
    `<circle cx="24" cy="27" r="16" fill="url(#ngpo)"/>
     <path d="M24 11c-3-3.5-8-3.8-11-1.5 2.2 3.6 6.4 5 11 3.5z" fill="#22c55e"/>
     <path d="M24 27V16" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>
     <path d="M24 21l5-3" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>
     <circle cx="24" cy="27" r="16" fill="none" stroke="#b91c1c" stroke-width="1.6" opacity=".6"/>`),
  markdown: tile('',
    `<rect x="4" y="9" width="40" height="30" rx="6" fill="#e8f0fe"/>
     <rect x="4" y="9" width="40" height="30" rx="6" fill="none" stroke="#3b82f6" stroke-width="2.4"/>
     <path d="M11 31V17l6.5 8L24 17v14" fill="none" stroke="#3b82f6" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
     <path d="M33 17v10m0 0-4-4m4 4 4-4" stroke="#3b82f6" stroke-width="3.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`),
  sheet: tile(
    '<linearGradient id="ngsh" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4ade80"/><stop offset="1" stop-color="#16a34a"/></linearGradient>',
    `<rect x="6" y="8" width="36" height="32" rx="5" fill="#f0fdf4"/>
     <rect x="4" y="9" width="40" height="30" rx="6" fill="none" stroke="#16a34a" stroke-width="2.4"/>
     <path d="M17 9v30M30 9v30M4 19h40M4 29h40" stroke="#16a34a" stroke-width="2"/>
     <rect x="5" y="10" width="12" height="9" rx="1" fill="#16a34a" opacity=".22"/>`),
  video: tile('',
    `<rect x="4" y="9" width="40" height="30" rx="6" fill="#1f2430"/>
     <g fill="#3d4657"><rect x="8" y="13" width="3.4" height="4" rx="1"/><rect x="8" y="22" width="3.4" height="4" rx="1"/><rect x="8" y="31" width="3.4" height="4" rx="1"/><rect x="37" y="13" width="3.4" height="4" rx="1"/><rect x="37" y="22" width="3.4" height="4" rx="1"/><rect x="37" y="31" width="3.4" height="4" rx="1"/></g>
     <path d="M20 17.5v13L31.5 24z" fill="#4cc2ff"/>`),
  about: tile(
    '<linearGradient id="nga" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4cc2ff"/><stop offset="1" stop-color="#0a63c9"/></linearGradient>',
    `<rect x="6" y="6" width="36" height="36" rx="9" fill="url(#nga)"/>
     <path d="M17 33V15l14 18V15" fill="none" stroke="#fff" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/>`),
  thispc: tile(
    '<linearGradient id="ngp" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5ec3f7"/><stop offset="1" stop-color="#2a7fd4"/></linearGradient>',
    `<rect x="5" y="8" width="38" height="26" rx="4" fill="url(#ngp)"/>
     <rect x="8.5" y="11.5" width="31" height="19" rx="2" fill="#0e2a44" opacity=".78"/>
     <path d="M17 40h14M24 34.5V40" stroke="#8fd3ff" stroke-width="3" stroke-linecap="round"/>`),
  trash: tile('',
    `<path d="M11 15h26M19.5 15v-2.8a2.2 2.2 0 0 1 2.2-2.2h4.6a2.2 2.2 0 0 1 2.2 2.2V15" fill="none" stroke="#9aa4b5" stroke-width="3" stroke-linecap="round"/>
     <path d="M13 15l2.4 25.4A4 4 0 0 0 19.4 44h9.2a4 4 0 0 0 4-3.6L35 15" fill="none" stroke="#9aa4b5" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
     <path d="M20 22v14M28 22v14" stroke="#9aa4b5" stroke-width="3" stroke-linecap="round"/>`),
  'file-text': tile(
    '<linearGradient id="ngf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f0f6ff"/><stop offset="1" stop-color="#dbe8fb"/></linearGradient>',
    `<path d="M10 9a4 4 0 0 1 4-4h13l11 11v23a4 4 0 0 1-4 4H14a4 4 0 0 1-4-4z" fill="url(#ngf)"/>
     <path d="M27 5l11 11h-9a2 2 0 0 1-2-2z" fill="#b4cdee"/>
     <path d="M17 24h14M17 30h14M17 36h9" stroke="#5b8def" stroke-width="2.6" stroke-linecap="round"/>`),
  'file-generic': tile('',
    `<path d="M10 9a4 4 0 0 1 4-4h13l11 11v23a4 4 0 0 1-4 4H14a4 4 0 0 1-4-4z" fill="#d7dbe2"/>
     <path d="M27 5l11 11h-9a2 2 0 0 1-2-2z" fill="#aab2bf"/>`),
  default: tile('',
    `<rect x="7" y="7" width="34" height="34" rx="8" fill="#5b6472"/>
     <circle cx="24" cy="24" r="5.5" fill="#fff"/>`),
  hello: tile('',
    `<rect x="7" y="7" width="34" height="34" rx="8" fill="#7c5cff"/>
     <path d="M16 19v11M16 24.5h7M23 19v11M28 19l4.5 5.5L32 30M32 19l4.5 5.5" stroke="#fff" stroke-width="2.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`),
  devkit: tile(
    '<linearGradient id="ngd" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3ec9a7"/><stop offset="1" stop-color="#1f8f77"/></linearGradient>',
    `<rect x="6" y="8" width="34" height="34" rx="7" fill="url(#ngd)"/>
     <path d="M19 18l-7 6.5L19 31M29 18l7 6.5L31 31" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`),
  gitkit: tile(
    '<linearGradient id="nggit" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f0883e"/><stop offset="1" stop-color="#c2571a"/></linearGradient>',
    `<rect x="6" y="6" width="36" height="36" rx="9" fill="url(#nggit)"/>
     <path d="M17 11v26M17 24c0-6 4-9 10-9.5" stroke="#fff" stroke-width="3.2" fill="none" stroke-linecap="round"/>
     <g fill="#fff"><circle cx="17" cy="14" r="3.4"/><circle cx="17" cy="34" r="3.4"/><circle cx="32" cy="14.5" r="3.4"/></g>
     <circle cx="32" cy="14.5" r="1.5" fill="#c2571a"/><circle cx="17" cy="14" r="1.5" fill="#c2571a"/><circle cx="17" cy="34" r="1.5" fill="#c2571a"/>`),
  apitest: tile(
    '<linearGradient id="ngapi" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5ec3f7"/><stop offset="1" stop-color="#4b3fd6"/></linearGradient>',
    `<rect x="5" y="8" width="38" height="32" rx="7" fill="url(#ngapi)"/>
     <path d="M14 17.5H9.5V31H14M34 17.5h4.5V31H34" stroke="#fff" stroke-width="2.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
     <path d="M18.5 28.5l6-8.5-2.5.5 2-5.5-6.5 8.5 2.5-.5z" fill="#ffe066"/>
     <path d="M27 24.5h8m0 0-3-3m3 3-3 3" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`),
  codeops: tile(
    '<linearGradient id="ngco" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a78bfa"/><stop offset="1" stop-color="#6d28d9"/></linearGradient>',
    `<rect x="5" y="6" width="28" height="36" rx="5" fill="#f4f1ff"/>
     <path d="M11 15h16M11 21h16M11 27h10" stroke="#a78bfa" stroke-width="2.6" stroke-linecap="round"/>
     <circle cx="31" cy="29" r="9.5" fill="none" stroke="url(#ngco)" stroke-width="4.2"/>
     <path d="M38 36l7 6" stroke="url(#ngco)" stroke-width="5" stroke-linecap="round"/>`),
  logview: tile(
    '<linearGradient id="nglv" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#34d399"/><stop offset="1" stop-color="#0f766e"/></linearGradient>',
    `<rect x="7" y="5" width="34" height="38" rx="6" fill="#0f1720"/>
     <path d="M13 13h12M13 19h8" stroke="#3d4f5c" stroke-width="2.6" stroke-linecap="round"/>
     <path d="M12 30h6l3-7 4 13 3.5-9 3 4h6.5" stroke="url(#nglv)" stroke-width="3.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
     <path d="M13 38h9" stroke="#3d4f5c" stroke-width="2.6" stroke-linecap="round"/>`),
  workbench: tile(
    '<linearGradient id="ngwb" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#38bdf8"/><stop offset="1" stop-color="#2563eb"/></linearGradient>',
    `<rect x="4" y="8" width="40" height="32" rx="5" fill="#0f1720"/>
     <path d="M4 14h40" stroke="url(#ngwb)" stroke-width="2.4"/>
     <rect x="4" y="14" width="11" height="26" fill="#141d29"/>
     <path d="M7 19h5M7 24h5M7 29h5" stroke="#3d5872" stroke-width="2" stroke-linecap="round"/>
     <path d="M20 21l4 4-4 4" stroke="url(#ngwb)" stroke-width="2.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
     <path d="M27 30h9" stroke="url(#ngwb)" stroke-width="2.6" stroke-linecap="round"/>`),
  kanban: tile(
    '<linearGradient id="ngkb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#60a5fa"/><stop offset="1" stop-color="#4f46e5"/></linearGradient>',
    `<rect x="5" y="7" width="38" height="34" rx="5" fill="#eef3fb"/>
     <rect x="9" y="12" width="8.5" height="20" rx="2.4" fill="url(#ngkb)"/>
     <rect x="19.7" y="12" width="8.5" height="14" rx="2.4" fill="#f59e0b"/>
     <rect x="30.4" y="12" width="8.5" height="24" rx="2.4" fill="#10b981"/>`),
  sketch: tile(
    '<linearGradient id="ngsk" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f472b6"/><stop offset="1" stop-color="#8b5cf6"/></linearGradient>',
    `<rect x="5" y="5" width="38" height="38" rx="6" fill="#fbfcfe" stroke="#dbe2ec" stroke-width="1.6"/>
     <circle cx="15" cy="15" r="5" fill="none" stroke="url(#ngsk)" stroke-width="2.6"/>
     <rect x="28" y="10" width="10" height="10" rx="2" fill="none" stroke="#38bdf8" stroke-width="2.4"/>
     <path d="M12 34l10-8 8 6 6-5" stroke="url(#ngsk)" stroke-width="2.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
     <circle cx="34" cy="30" r="3" fill="#10b981"/>`),
  storage: tile(
    '<linearGradient id="ngst" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#38bdf8"/><stop offset="1" stop-color="#0f766e"/></linearGradient>',
    `<rect x="5" y="5" width="38" height="38" rx="9" fill="#0b1f33"/>
     <path d="M11 15v8c0 3 5.8 5.5 13 5.5s13-2.5 13-5.5v-8z" fill="url(#ngst)"/>
     <path d="M11 25v8c0 3 5.8 5.5 13 5.5s13-2.5 13-5.5v-8z" fill="url(#ngst)" opacity=".78"/>
     <ellipse cx="24" cy="15" rx="13" ry="5.5" fill="#bae6fd"/>
     <path d="M11 25c0 3 5.8 5.5 13 5.5s13-2.5 13-5.5" fill="none" stroke="#e0f2fe" stroke-width="2" opacity=".8"/>
     <circle cx="33" cy="33" r="5" fill="#f8fafc" opacity=".92"/>
     <path d="m37 37 4 4" stroke="#f8fafc" stroke-width="3" stroke-linecap="round" opacity=".92"/>`),
  perfmon: tile(
    '<linearGradient id="ngpf" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fb923c"/><stop offset="1" stop-color="#c2410c"/></linearGradient>',
    `<rect x="5" y="5" width="38" height="38" rx="9" fill="#17131f"/>
     <path d="M13 31a11 11 0 0 1 22 0" fill="none" stroke="url(#ngpf)" stroke-width="4.4" stroke-linecap="round"/>
     <path d="M24 31l7-9" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
     <circle cx="24" cy="31" r="2.8" fill="#fff"/>
     <path d="M12 36h24" stroke="#fbbf24" stroke-width="2.6" stroke-linecap="round"/>`),
  ipcmon: tile(
    '<linearGradient id="ngip" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a78bfa"/><stop offset="1" stop-color="#4f46e5"/></linearGradient>',
    `<rect x="5" y="6" width="38" height="36" rx="8" fill="url(#ngip)"/>
     <path d="M9 26h7l3-8 5 16 4-10 3 2h8" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
     <circle cx="12" cy="13" r="2" fill="#fef08a"/>`),
  javarun: tile(
    '<linearGradient id="ngjr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fb923c"/><stop offset="1" stop-color="#d9480f"/></linearGradient>',
    `<rect x="5" y="5" width="38" height="38" rx="9" fill="#111827"/>
     <path d="M14 15h20v15a7 7 0 0 1-7 7h-6a7 7 0 0 1-7-7z" fill="url(#ngjr)"/>
     <path d="M14 15h20v4H14z" fill="#fed7aa" opacity=".8"/>
     <path d="M22 9c-2 3 2 4 0 7M28 9c-2 3 2 4 0 7" stroke="#fb923c" stroke-width="2.4" fill="none" stroke-linecap="round"/>
     <path d="M25 21v9m0 0-4-3m4 3 4-3" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`),
  database: tile(
    '<linearGradient id="ngdb" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#22d3ee"/><stop offset="1" stop-color="#2563eb"/></linearGradient>',
    `<rect x="5" y="5" width="38" height="38" rx="9" fill="#0b1729"/>
     <ellipse cx="24" cy="12" rx="12" ry="4.5" fill="#bae6fd"/>
     <path d="M12 12v9c0 2.6 5.4 4.7 12 4.7s12-2.1 12-4.7v-9z" fill="url(#ngdb)"/>
     <path d="M12 22v9c0 2.6 5.4 4.7 12 4.7s12-2.1 12-4.7v-9z" fill="url(#ngdb)" opacity=".8"/>
     <path d="M12 22c0 2.6 5.4 4.7 12 4.7s12-2.1 12-4.7" fill="none" stroke="#e0f2fe" stroke-width="2" opacity=".7"/>
     <path d="M18 11h12M18 20.5h12M18 30h7" stroke="#f8fafc" stroke-width="2" stroke-linecap="round" opacity=".88"/>`),
  ssh: tile(
    '<linearGradient id="ngssh" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#34d399"/><stop offset="1" stop-color="#0f766e"/></linearGradient>',
    `<rect x="5" y="5" width="38" height="38" rx="9" fill="#0c1d1c"/>
     <path d="M24 9l12 4.8v10.4C36 33.6 30.8 38 24 40c-6.8-2-12-6.4-12-15.8V13.8z" fill="url(#ngssh)"/>
     <circle cx="24" cy="22" r="4.2" fill="#eafff7"/>
     <path d="M24 25v7" stroke="#eafff7" stroke-width="3" stroke-linecap="round"/>
     <path d="M12 12l8 8M36 12l-8 8" stroke="#a7f3d0" stroke-width="1.6" fill="none" opacity=".4"/>`),
};

export function appIcon(id, size = 32) {
  const fn = APP[id] || USER_ICONS.get(id);
  return fn ? fn(size) : APP.default(size);
}

/* 应用包（.napkg）安装时注册的自定义图标（manifest.icon 或包内 icon.svg） */
const USER_ICONS = new Map();
export function registerAppIcon(id, svgInner) {
  if (typeof id !== 'string' || typeof svgInner !== 'string' || !svgInner.trim()) return;
  /* 包图标来自不可信来源：用 <img src=data:…> 渲染，SVG 在 img 上下文里不执行脚本、
     不加载外部资源，黑名单净化（sanitizeSvgIcon）之外的残留也构不成 XSS */
  USER_ICONS.set(id, (s = 32) => {
    const svg = tile('', svgInner)(s);
    return `<img src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}" width="${s}" height="${s}" alt="" draggable="false">`;
  });}
export function unregisterAppIcon(id) { USER_ICONS.delete(id); }

/** 应用包图标净化：去掉脚本/事件属性/javascript: 链接，只保留纯图形 */
export function sanitizeSvgIcon(text) {
  let s = String(text ?? '');
  const m = /<svg[\s\S]*?>([\s\S]*?)<\/svg\s*>/i.exec(s);
  if (m) s = m[1];   // 完整 svg 文件 → 取内部片段
  return s
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<\?[\s\S]*?\?>/gi, '')
    .replace(/<script[\s\S]*?<\/script\s*>/gi, '')
    .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|xlink:href)\s*=\s*(["']?)\s*javascript:[^"'>]*\2/gi, '');
}

/** 文件/目录节点 → 图标（桌面、资源管理器、搜索共用） */
export function nodeIcon(node, size = 34) {
  if (node.type === 'dir') return appIcon('explorer', size);
  /* 快捷方式：优先看 mime，自定义 mime 丢失时按正文 {"app":"id"} 兜底识别 */
  if (node.mime === 'app/shortcut' || shortcutAppOf(node.content)) {
    const app = shortcutAppOf(node.content);
    return appIcon(app || 'default', size);
  }
  if (node.mime?.startsWith('image/')) return appIcon('gallery', size);
  if (node.mime?.startsWith('audio/')) return appIcon('music', size);
  if (/\.(txt|md|json|log|js|mjs|css|html|htm|csv|ini)$/i.test(node.name || '') || node.mime?.startsWith('text/')) return appIcon('file-text', size);
  return appIcon('file-generic', size);
}

export function avatarSvg(name, hue = 205, size = 64) {
  const letter = (name || 'U').trim().charAt(0).toUpperCase();
  return `<svg viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true"><circle cx="24" cy="24" r="24" fill="hsl(${hue} 52% 42%)"/><text x="24" y="31.5" text-anchor="middle" font-size="21" font-family="Segoe UI, Microsoft YaHei, sans-serif" fill="#fff" font-weight="600">${letter}</text></svg>`;
}
