/* NovaOS 系统服务：统一文件选择器（各应用的「打开」共用）
 *
 * 为什么要有它：以前每个应用各写一套「打开」——有的只有一个路径输入框（用户不知道能输什么），
 * 有的只列死一个目录（目录空就只剩一句"还没有文件"），有的干脆什么都不弹。
 * 于是同一个功能在不同应用里表现各异，用户看到的就是"打开菜单都有问题"。
 *
 * 这里给唯一实现，保证三件事：
 *   1. 点「打开」一定有弹窗（绝不静默返回）；
 *   2. 弹窗里一定有内容：最近文件 + 目录浏览 + 可编辑路径（哪都能去）+ 类型过滤；
 *   3. 出错就地显示原因（路径不存在 / 目录读不了），而不是让用户猜。
 *
 * 只依赖 sdk/dom、sdk/modal、sdk/env 与文件系统/工作区服务，不 import 任何应用。
 */
import { vfs } from './fs.js';
import { modal } from '../sdk/modal.js';
import { el, dirname } from '../sdk/dom.js';
import { users } from './users.js';
import { workspace } from './workspace.js';
import { fmtBytes } from '../sdk/env.js';

const homeDir = () => users.homeOf();
const isHidden = n => n.hidden || String(n?.name || '').startsWith('.');

/** accept 匹配：'md' / '.board.json' / 'text/' / 'text/markdown' 都认；空表示全放行 */
export function matchAccept(node, accept) {
  if (!accept || !accept.length) return true;
  const name = String(node?.name || '').toLowerCase();
  const mime = String(node?.mime || '');
  return accept.some(raw => {
    const a = String(raw || '').toLowerCase().trim();
    if (!a) return true;
    if (a.startsWith('.')) return name.endsWith(a);
    if (a.endsWith('/')) return mime.startsWith(a);
    if (a.includes('/')) return mime === a;
    return name.endsWith('.' + a);
  });
}

/** 目录在前，名称按中文序（数字感知），与资源管理器一致 */
export function sortEntries(nodes) {
  return [...nodes].sort((a, b) => {
    if ((a.type === 'dir') !== (b.type === 'dir')) return a.type === 'dir' ? -1 : 1;
    return String(a.name).localeCompare(String(b.name), 'zh-Hans-CN', { numeric: true });
  });
}

/** 去掉隐藏项，并按 accept 过滤文件（目录永远显示，方便继续浏览） */
export function visibleEntries(nodes, accept) {
  return sortEntries((nodes || []).filter(n => n && !isHidden(n) && (n.type === 'dir' || matchAccept(n, accept))));
}

/** 把用户输入变成绝对路径：~ → 主目录，相对路径 → 以 base 为基准 */
export function resolvePath(input, base = homeDir()) {
  const raw = String(input ?? '').trim();
  if (!raw) return base;
  if (raw === '~') return homeDir();
  if (raw.startsWith('~/')) return homeDir() + raw.slice(1);
  if (raw.startsWith('/')) return raw.replace(/\/{2,}/g, '/');
  return `${base}/${raw}`.replace(/\/{2,}/g, '/');
}

/**
 * 弹出文件选择器。
 * @param {object} o
 *   title      弹窗标题
 *   accept     允许的扩展名/类型（目录不受限）；null 表示全部
 *   startDir   起始目录（默认主目录）
 *   hintText   顶部说明（可省略）
 * @returns {Promise<string|null>} 选中的文件路径；取消为 null
 */
export function pickFile({ title = '打开文件', accept = null, startDir = null, hintText = '' } = {}) {
  /* 起始目录不存在（例如看板/白板目录还没建）就退到它的上级，再到主目录：
     否则第一次打开只会看到"读不了这个目录" */
  const dirOrNull = (p) => { try { return vfs.stat(p)?.type === 'dir' ? p : null; } catch { return null; } };
  const wanted = startDir || homeDir();
  let dir = dirOrNull(wanted) || dirOrNull(dirname(wanted)) || homeDir();
  let selected = null;
  return modal.open((card, close) => {
    card.classList.add('fp-card');
    const pathInput = el('input', { class: 'input fp-path mono', value: dir, spellcheck: 'false', 'aria-label': '路径' });
    const listEl = el('div', { class: 'fp-list' });
    const recentEl = el('div', { class: 'fp-recent' });
    const statusEl = el('div', { class: 'fp-status hint' });
    let showAll = !accept;

    const setStatus = (t) => { statusEl.textContent = t; };

    const paint = (nodes) => {
      listEl.innerHTML = '';
      const items = visibleEntries(nodes, showAll ? null : accept);
      if (!items.length) {
        listEl.append(el('div', { class: 'fp-empty', text: showAll ? '（这个目录是空的）' : '（这里没有可打开的文件；可换目录或点「显示全部」）' }));
        return;
      }
      for (const n of items) {
        const p = `${dir}/${n.name}`;
        const row = el('button', {
          class: 'fp-row' + (n.type === 'dir' ? ' dir' : '') + (p === selected ? ' sel' : ''),
          type: 'button',
        },
          el('span', { class: 'fp-name', text: (n.type === 'dir' ? '📁 ' : '📄 ') + n.name }),
          el('span', { class: 'fp-meta', text: n.type === 'dir' ? '' : fmtBytes(n.size || 0) }),
        );
        row.addEventListener('click', () => {
          if (n.type === 'dir') { go(p); return; }
          selected = p;
          setStatus('已选中：' + p);
          for (const r of listEl.children) r.classList?.toggle('sel', r === row);
        });
        row.addEventListener('dblclick', () => { if (n.type === 'dir') go(p); else close(p); });
        listEl.append(row);
      }
    };

    const load = async () => {
      pathInput.value = dir;
      setStatus(accept && !showAll ? `只显示 ${accept.join(' / ')}；目录不受限` : '');
      try {
        paint(await vfs.list(dir));
      } catch (e) {
        listEl.innerHTML = '';
        listEl.append(el('div', { class: 'fp-empty', text: `读不了这个目录：${e?.message || e}` }));
      }
    };

    const go = (p) => {
      dir = resolvePath(p, dir);
      selected = null;
      load();
    };

    const choose = () => {
      if (selected) return close(selected);
      const typed = resolvePath(pathInput.value, dir);
      const n = vfs.stat(typed);
      if (n?.type === 'file') return close(typed);
      if (n?.type === 'dir') { go(typed); return; }
      setStatus(`路径不存在：${typed}`);
    };

    pathInput.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const p = resolvePath(pathInput.value, dir);
      const n = vfs.stat(p);
      if (n?.type === 'dir') { go(p); return; }
      if (n?.type === 'file') { close(p); return; }
      setStatus(`路径不存在：${p}`);
    });

    /* 最近文件：给"主目录里没有文件"的场景一条活路 */
    (async () => {
      let list = [];
      try { list = (await workspace.recent()) || []; } catch { list = []; }
      const seen = new Set();
      const chips = [];
      for (const r of list) {
        const p = String(r?.path || '');
        if (!p || seen.has(p) || p === dir) continue;
        const n = vfs.stat(p);
        if (!n || n.type !== 'file') continue;
        if (accept && !showAll && !matchAccept(n, accept)) continue;
        seen.add(p);
        chips.push(el('button', {
          class: 'fp-chip', type: 'button', title: p, text: String(n.name || p),
          onclick: () => close(p),
        }));
        if (chips.length >= 6) break;
      }
      if (chips.length) {
        recentEl.append(el('span', { class: 'fp-recent-t', text: '最近：' }));
        recentEl.append(...chips);
      }
    })();

    const footBtns = [
      accept ? el('button', {
        class: 'btn ghost', text: showAll ? '只显示可打开的文件' : '显示全部', type: 'button',
        onclick: (e) => { showAll = !showAll; e.currentTarget.textContent = showAll ? '只显示可打开的文件' : '显示全部'; load(); },
      }) : null,
      el('span', { style: { flex: '1' } }),
      el('button', { class: 'btn', text: '取消', type: 'button', onclick: () => close(null) }),
      el('button', { class: 'btn primary', text: '打开', type: 'button', onclick: choose }),
    ].filter(Boolean);

    card.append(
      el('h3', { text: title }),
      hintText ? el('div', { class: 'hint', text: hintText, style: { marginBottom: '8px' } }) : null,
      el('div', { class: 'fp-path-row' },
        el('button', { class: 'btn', text: '↑', title: '上一级', type: 'button', onclick: () => go(dirname(dir)) }),
        el('button', { class: 'btn', text: '主目录', title: '回到主目录', type: 'button', onclick: () => go(homeDir()) }),
        pathInput),
      recentEl,
      listEl,
      statusEl,
      el('div', { class: 'modal-btns', style: { marginTop: '12px' } }, footBtns),
    );
    load();
    setTimeout(() => pathInput.focus(), 40);
  });
}
