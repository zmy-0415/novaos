/* 日志检视器 —— 加载与刷新管线（纯逻辑 + 依赖注入，Node 可直接 import 测试）
 *
 * 把"文件 → 行缓冲"的链路集中在这里：
 *   - 打开文件：路径归一、长度预检、二进制分流、首屏取末尾 N 行；
 *   - 跟随轮询：长度预检（无变化不读正文）、增量切片、半行续写；
 *   - 轮转检测：文件变短时重置缓冲并通知调用方重绘；
 *   - 行对象：每行在入缓冲时算好 level / stamp / gap，渲染与统计不再重跑正则。
 *
 * 宿主能力（读文件 / stat / 通知 / 字节格式化）全部由调用方注入，
 * 因此本文件零依赖、纯内存可测；尾部队列与轮转判定复用 tail.js。
 */
import { createTailState, primeTail, applyChunk, noteSize } from './tail.js';
import { detectLevel } from './level.js';
import { parseStamp, gapMs } from './time.js';

export const DEFAULT_FOLLOW_MS = 1000;

/** 路径归一：折叠重复斜杠并保证以单个 / 开头（与 VFS 约定一致） */
export function normalizePath(path) {
  return '/' + String(path).replace(/\/{2,}/g, '/').replace(/^\/+/, '');
}

/** 单行 → 行对象；lastStamp 用于算与上一行的时间增量 */
export function makeRow(text, lastStamp) {
  const stamp = parseStamp(text);
  return { text, level: detectLevel(text), stamp, gap: gapMs(lastStamp, stamp) };
}

/**
 * 把新增文本行转成行对象追加进 rows，并维持 maxLines 上限。
 * @returns {{added:number, shifted:number}} shifted 为被挤掉的最旧行数
 */
export function appendRows(rows, added, maxLines) {
  let last = rows.length ? rows[rows.length - 1].stamp : null;
  let shifted = 0;
  for (const text of added) {
    const row = makeRow(text, last);
    rows.push(row);
    if (row.stamp) last = row.stamp;
    if (rows.length > maxLines) { rows.shift(); shifted++; }
  }
  return { added: added.length, shifted };
}

/** 用 tail.lines 重建行对象数组（原地清空，保持数组引用稳定），返回首行行号 */
export function rebuildRows(rows, tail) {
  rows.length = 0;
  appendRows(rows, tail.lines, tail.maxLines);
  return Math.max(1, tail.total - rows.length + 1);
}

/** 首屏/重读后的状态栏文案（host 无桥接时的提示由调用方另行给出） */
export function loadedSummary({ fmt, size, total, buffered, dropped, maxLines, reason }) {
  return `${fmt(size)} · 共 ${total.toLocaleString()} 行 · 缓冲 ${buffered} 行`
    + `${dropped ? `（只留末尾 ${maxLines}）` : ''}${reason ? ` · ${reason}` : ''}`;
}

/**
 * 创建加载器。注入项：
 *   readBody(path)            → {text, bytes, size, binary}
 *   stat(path)                → node|null（VFS 长度预检；宿主文件可返回 null）
 *   isHostPath(path)          → 是否 /mnt 下的本机文件
 *   resolveAdapter(path)      → 本机适配器或 null
 *   notify                    → {push({title, body, icon})}
 *   fmt(n)                    → 字节格式化
 *   located(info)             → 已 stat 到文件（读正文之前：更新标题/最近文件）
 *   status(text, cls)         → 状态栏回调
 *   appended(count)           → 跟随拿到新行（增量渲染）
 *   rotated({rotations,size}) → 检测到轮转（整段重绘）
 */
export function createLoader({
  readBody, stat, isHostPath, resolveAdapter, notify, basename,
  fmt = n => String(n),
  followMs = DEFAULT_FOLLOW_MS,
  maxLines = 500,
  located = () => {},
  status = () => {},
  appended = () => {},
  rotated = () => {},
} = {}) {
  const nameOf = basename || (p => String(p).replace(/\/+$/, '').slice(String(p).replace(/\/+$/, '').lastIndexOf('/') + 1) || '/');
  const st = {
    path: '', text: '', binary: false, size: 0, host: false, adapter: null,
    tail: createTailState({ maxLines }),
    rows: [], firstNo: 1,
    follow: false, followMs, timer: null, polling: false, destroyed: false,
  };

  /** 全文重建缓冲（初次加载 / 改行数上限 / 轮转后） */
  function prime(text) {
    primeTail(st.tail, text, st.tail.maxLines);
    st.firstNo = rebuildRows(st.rows, st.tail);
    return st.rows;
  }

  /** 追加增量行并同步首行行号 */
  function addRows(added) {
    const r = appendRows(st.rows, added, st.tail.maxLines);
    st.firstNo += r.shifted;
    return r.added;
  }

  async function open(path, { reason = '' } = {}) {
    if (!path) return null;
    stopFollow();                       // 切文件先停旧定时器
    const clean = normalizePath(path);
    let node = null;
    try { node = await stat(clean); } catch (e) { status(`读取失败：${e.message}`, 'err'); return null; }
    if (!node) { status(`文件不存在：${clean}`, 'err'); return null; }
    if (node.type === 'dir') { status('这是目录，请选一个文件', 'err'); return null; }

    st.path = clean;
    st.host = isHostPath(clean);
    /* 跟随本机文件要走宿主桥接：优先用挂载点自带的适配器（FSA 也可用），否则退回 /host API */
    st.adapter = null;
    if (st.host) st.adapter = await resolveAdapter(clean);
    located({ clean, node, host: st.host, adapter: st.adapter });
    status(st.host ? '本机文件 · 读取中…' : `${fmt(node.size)} · 读取中…`);

    let body;
    try { body = await readBody(clean); } catch (e) { status(`读取失败：${e.message}`, 'err'); return null; }
    if (st.destroyed) return null;
    st.binary = !!body.binary;
    st.text = body.text || '';
    st.size = body.size;

    if (st.binary) {
      st.text = '';
      status(`二进制 · ${fmt(body.size)} · 请用 Hex 页签`);
      return { clean, node, binary: true, size: st.size, host: st.host, reason };
    }
    prime(st.text);
    if (st.host && !st.adapter) status(`本机文件 · ${fmt(st.size)}（无本机桥接，跟随按 VFS 缓存读取）`, 'warn');
    else status(loadedSummary({ fmt, size: st.size, total: st.tail.total, buffered: st.rows.length, dropped: st.tail.dropped, maxLines: st.tail.maxLines, reason }));
    return { clean, node, binary: false, size: st.size, host: st.host, adapter: st.adapter, reason };
  }

  function startFollow() {
    stopFollow();
    if (!st.path) return;
    st.timer = setInterval(() => poll().catch(e => status(`跟随失败：${e.message}`, 'err')), st.followMs);
    poll().catch(() => { });
  }

  function stopFollow() {
    if (st.timer) { clearInterval(st.timer); st.timer = null; }
  }

  async function poll() {
    if (!st.path || st.polling || st.binary) return;
    st.polling = true;
    try {
      /* 长度预检：VFS 先问 statAsync（挂载目录必须走异步 stat），无变化不读正文 */
      if (!st.host) {
        const node = await stat(st.path).catch(() => null);
        if (!node) return status('文件已被删除', 'err');
        if (node.size === st.tail.consumed) return;
      }
      const body = await readBody(st.path);
      if (st.destroyed) return;
      if (body.binary) return status('文件内容已变成二进制，请改用 Hex 页签', 'err');
      const size = body.size;
      if (noteSize(st.tail, size)) {
        /* 变短 = logrotate / truncate：偏移已失效，整段重来 */
        prime(body.text);
        rotated({ rotations: st.tail.rotations, size });
        status(`文件已轮转（第 ${st.tail.rotations} 次）· ${fmt(size)}`, 'warn');
        notify?.push({ title: '文件已轮转', body: `${nameOf(st.path)} 被截断或轮转，缓冲已重置`, icon: 'alert' });
        return;
      }
      if (size <= st.tail.consumed) return;
      const { added } = applyChunk(st.tail, body.text.slice(st.tail.consumed));
      if (!added.length) return;
      st.text = body.text;
      addRows(added);
      appended(added.length);
      status(`${fmt(size)} · ${st.tail.total.toLocaleString()} 行${st.tail.dropped ? ` · 缓冲末 ${st.rows.length}` : ''} · 跟随中`);
    } finally {
      st.polling = false;
    }
  }

  /** 改保留行数上限：换新 tail 并用当前全文重建；无全文时返回 false（调用方回退到重读） */
  function setMaxLines(n) {
    st.tail = createTailState({ maxLines: n });
    if (!st.text) return false;
    prime(st.text);
    return true;
  }

  function destroy() {
    st.destroyed = true;
    stopFollow();
  }

  return { state: st, readBody, prime, addRows, open, poll, startFollow, stopFollow, setMaxLines, destroy };
}
