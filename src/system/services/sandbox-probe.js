/* NovaOS 服务 —— 沙箱 guest 文档装配与元数据探测
 *
 * 不透明源 iframe 取不到同源 URL，guest 引导脚本、主题样式、包内 style.css
 * 都必须读成文本后内联进 srcdoc；本文件负责这些文本的缓存、srcdoc 拼装，以及
 * "只 import 应用模块读 default 导出的标量、不调用 setup"的元数据探针。
 *
 * 约束（tools/test_sandbox.mjs 有断言）：
 *   - guest 引导脚本的读取方式必须保持"抓 sandbox-guest.js 源文本"再整段内联；
 *     它不能有顶层 import 或外链，否则内联进 srcdoc 后无法执行。
 *   - 包内样式要挡掉 @import 外联，脚本要防提前闭合 <\/script> 标签。
 */
import { vfs } from './fs.js';
import { PROTOCOL, PROBE_TIMEOUT, sanitizeMeta } from './sandbox-protocol.js';

/* ---------------- 静态资源文本（不透明源取不到同源 URL，必须内联） ---------------- */
let _guestSrc = null;
export async function guestSource() {
  if (_guestSrc == null) {
    const url = new URL('./sandbox-guest.js', import.meta.url).href;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`沙箱引导脚本读取失败: ${res.status}`);
    _guestSrc = await res.text();
  }
  return _guestSrc;
}

let _themeCss = null;
async function themeCssText() {
  if (_themeCss == null) {
    try {
      const res = await fetch(new URL('../styles/theme.css', import.meta.url).href);
      _themeCss = res.ok ? await res.text() : '';
    } catch { _themeCss = ''; }
  }
  return _themeCss;
}

export const GUEST_BASE_CSS = `
html, body { background: transparent; overflow: auto; }
body { user-select: text; -webkit-user-select: text; }
`;

/** 内联进 srcdoc 时防止提前闭合 script 标签 */
function escapeInlineScript(src) { return String(src).replace(/<\/script/gi, '<\\/script'); }

/** 包内 style.css 直接内联：不透明源无法 fetch 同源地址，且要挡掉 @import 外联 */
function sanitizeCss(css) {
  return String(css || '')
    .replace(/@import[^;]*;/gi, '')
    .replace(/<\/style/gi, '<\\/style');
}

function buildSrcdoc({ guestSrc, themeCss, appCss }) {
  const css = [themeCss, GUEST_BASE_CSS, sanitizeCss(appCss)].join('\n');
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><title>NovaOS 应用</title>` +
    `<style>${css}</style></head><body>` +
    `<script type="module">${escapeInlineScript(guestSrc)}<\/script></body></html>`;
}

/** hostLaunch 用：guest 引导脚本 + 主题 + 包内样式 → 完整 srcdoc */
export async function guestSrcdoc({ appCss = '' } = {}) {
  const [guestSrc, themeCss] = await Promise.all([guestSource(), themeCssText()]);
  return buildSrcdoc({ guestSrc, themeCss, appCss });
}

/**
 * 元数据探针：在沙箱里 import 应用模块，只回读 default 导出的标量字段，不调用 setup。
 * 扫描 /apps 时用它替代 realm 内 import——未授权的代码从此不在系统 realm 里执行。
 */
export async function probe({ code, appCss = '', idHint = '' }) {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.style.cssText = 'position:absolute;left:-99999px;width:320px;height:240px;border:0';
  frame.srcdoc = await guestSrcdoc({ appCss });
  const target = () => frame.contentWindow;
  const result = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('应用元数据探测超时')), PROBE_TIMEOUT);
    const wait = (e) => {
      if (e.source !== target() || e.data?.t !== 'nova') return;
      const d = e.data;
      if (d.k === 'meta') { clearTimeout(timer); removeEventListener('message', wait); resolve(sanitizeMeta(d.meta) || {}); }
      else if (d.k === 'error') { clearTimeout(timer); removeEventListener('message', wait); reject(new Error(String(d.message || '应用加载失败').slice(0, 300))); }
    };
    addEventListener('message', wait);
  });
  document.body.append(frame);
  const post = (m) => { try { target()?.postMessage({ t: 'nova', protocol: PROTOCOL, ...m }, '*'); } catch { /* noop */ } };
  const waitReady = new Promise((resolve) => {
    const on = (e) => {
      if (e.source !== target() || e.data?.t !== 'nova' || e.data?.k !== 'ready') return;
      removeEventListener('message', on);
      post({ k: 'init', protocol: PROTOCOL, mode: 'probe', idHint: String(idHint || ''), code });
      resolve();
    };
    addEventListener('message', on);
  });
  try {
    await waitReady;
    return await result;
  } finally {
    frame.remove();
  }
}

/** vfs 里的包内样式（不存在返回空串） */
export async function readPackageCss(pkgDir) {
  try {
    const node = vfs.stat(`${pkgDir}/style.css`);
    if (node && node.type === 'file') return await vfs.read(`${pkgDir}/style.css`);
  } catch { /* 无样式 */ }
  return '';
}
