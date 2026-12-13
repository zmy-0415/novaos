/* NovaOS 驱动层 —— 驱动注册表与能力探测
 *
 * 组合根（src/main.js）只认识这个模块：它负责挑出当前环境可用的驱动实现，
 * 内核/系统层拿到的是"端口对象"，不知道背后是 IndexedDB 还是内存。
 *
 * 测试注入：createDrivers({ storage: memStorage }) 可整体替换某个驱动。
 */
import { db, blob as opfsBlob } from './storage.idb.js';
import { createClock } from './clock.js';
import { createDisplay } from './display.dom.js';
import { createNet } from './net.fetch.js';
import { createHost } from './host.http.js';
import { createCrypto } from './crypto.web.js';

/** 能力探测：返回当前环境能否使用各项驱动 */
export function detect() {
  return {
    indexedDB: typeof indexedDB !== 'undefined',
    opfs: !!(opfsBlob && opfsBlob.available),
    webAudio: typeof AudioContext !== 'undefined' || typeof webkitAudioContext !== 'undefined',
    clipboard: typeof navigator !== 'undefined' && !!navigator.clipboard,
    secure: typeof location !== 'undefined' && /^https?:$/.test(location.protocol || ''),
    webCrypto: typeof crypto !== 'undefined' && !!crypto.subtle,
  };
}

/**
 * 组装驱动集合。所有键都可以被 overrides 覆盖（测试用内存/替身实现替换）。
 * 返回的每个成员都实现 kernel/ports.js 里对应的端口契约。
 * @param {object} [overrides]
 */
export function createDrivers(overrides = {}) {
  const storage = overrides.storage || db;
  const blob = overrides.blob || (storage.blob ? storage.blob : opfsBlob);
  const net = overrides.net || createNet();
  return {
    storage,
    blob,
    clock: overrides.clock || createClock(),
    display: overrides.display || createDisplay(),
    net,
    host: overrides.host || createHost({ net }),
    crypto: overrides.crypto || createCrypto(),
  };
}
