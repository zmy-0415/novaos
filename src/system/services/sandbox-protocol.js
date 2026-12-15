/* NovaOS 服务 —— 沙箱 RPC 协议与共享基元
 *
 * 从 services/sandbox.js 拆出：协议版本、超时与配额上限、guest 方法白名单，
 * 以及跨 realm 消息必须经过的编解码/校验（可结构化克隆值、元数据、频道命名空间、
 * 设置前缀）。本文件不碰 DOM、也不持有 iframe 生命周期，host 与 probe 都从这里取。
 */
import { CAPABILITIES } from '../capabilities.js';
import { settings } from './settings.js';

export const PROTOCOL = 1;
/** 启动 handshake 与元数据探测的最长等待（ms） */
export const PROBE_TIMEOUT = 5000;
/** 关闭否决的最长等待：guest 不回即视为不否决（ms） */
export const CLOSE_VETO_TIMEOUT = 800;
/** AI 应用方法：等待应用启动 / 方法执行的上限（ms） */
export const AI_CALL_TIMEOUT = 10000;
/** 设置键名 / 值上限：防止 guest 用设置项把 IndexedDB 撑爆 */
export const SETTING_KEY_MAX = 120;
export const SETTING_VALUE_MAX = 1024 * 1024;

/** guest 可调用的方法白名单 —— 唯一事实来源在 system/capabilities.js，
 *  与内置应用的 ctx 门面共用同一张表（见 tools/test_arch.mjs 的一致性断言）。
 *  这里保留 SURFACE 这个名字是因为 host 分发与 guest 门面都按它生成。 */
export const SURFACE = CAPABILITIES.ctxSurface;

/** 沙箱内应用可回传给注册表的元数据字段（标量 + permissions 数组） */
export const META_KEYS = ['id', 'title', 'version', 'description', 'author', 'icon', 'color',
  'width', 'height', 'resizable', 'singleton', 'permissions', 'ai'];

export function settingPrefix(appId) { return `app.${appId}.`; }

/** 沙箱应用能看到的设置快照（剥掉 app.<id>. 前缀） */
export function appSettingsOf(appId) {
  const pre = settingPrefix(appId);
  const out = {};
  for (const [k, v] of Object.entries(settings.all())) {
    if (k.startsWith(pre)) out[k.slice(pre.length)] = v;
  }
  return out;
}

/** 频道命名空间：sys/* 只读透传；其余一律落到 app.<id>/ 下，杜绝跨应用伪造与窃听 */
export function channelOf(appId, ch) {
  const c = String(ch ?? '');
  if (c.startsWith('sys/')) return c;
  const pre = `app.${appId}/`;
  return c.startsWith(pre) ? c : pre + c.replace(/^\/+/, '');
}

/** postMessage 只能传可结构化克隆的值：剔除函数/Proxy，避免整轮 RPC 抛 DataCloneError */
export function cloneable(v) {
  if (v === null || typeof v !== 'object') return typeof v === 'function' ? null : v;
  if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return v;
  try { return JSON.parse(JSON.stringify(v)); } catch { return null; }
}

/** 元数据只接受标量与字符串数组，长度受限 */
export function sanitizeMeta(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string') out[k] = v.slice(0, 4000);
    else if (Array.isArray(v) && v.every(x => typeof x === 'string')) out[k] = v.map(x => x.slice(0, 80)).slice(0, 32);
    else if (v && typeof v === 'object') { const s = sanitizeMeta(v); if (s) out[k] = s; }
  }
  return out;
}
