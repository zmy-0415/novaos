import ai from './ai.js';
/* NovaOS 应用：视频播放器 —— VFS 媒体库扫描 + 播放列表 + 本地文件临时播放
 * VFS 中的视频以 dataURL 存储（大文件走 OPFS 引用，经 vfs.read 统一取回）；
 * "打开本地文件"仅生成会话级 objectURL，不写入磁盘
 */
import { el, basename } from '../../system/sdk/dom.js';
import { vfs } from '../../system/sdk/fs.js';
import { icon } from '../../system/sdk/icons.js';
import { modal } from '../../system/sdk/modal.js';
import { notify } from '../../system/sdk/notify.js';
import { settings } from '../../system/sdk/settings.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';








useStyle(import.meta.url);

const VIDEO_RE = /\.(mp4|m4v|webm|mov|mkv|ogv|avi)$/i;
const isVideo = n => n.type === 'file' && (n.mime?.startsWith('video/') || VIDEO_RE.test(n.name));
export default {
  ai,
  id: 'video',
  title: '视频播放器',
  width: 860, height: 560,

  setup(ctx) {
    const { win } = ctx;
    let playlist = [];          // [{path, name}]
    let current = -1;           // playlist 下标
    let localUrl = null;        // 本地文件 objectURL（不落盘）

    const video = el('video', { controls: '', playsinline: '', class: 'vd-player' });
    video.preload = 'metadata';

    const titleEl = el('div', { class: 'vd-title', text: '未播放' });
    const btnPrev = el('button', { class: 'btn', html: icon('skip-b', 14), title: '上一个' });
    const btnPlay = el('button', { class: 'btn primary', html: icon('play', 14), title: '播放/暂停（空格）' });
    const btnNext = el('button', { class: 'btn', html: icon('skip-f', 14), title: '下一个' });
    const btnOpenVfs = el('button', { class: 'btn', text: '打开 VFS 路径…', title: '按路径播放 VFS 中的视频' });
    const btnLocal = el('button', { class: 'btn', text: '本地文件（不保存）', title: '播放本机视频文件（仅本次会话）' });
    const listEl = el('div', { class: 'vd-list' });
    const refreshBtn = el('button', { class: 'btn vd-refresh', html: icon('refresh', 13), title: '重新扫描媒体库' });

    /* 隐藏的本地文件选择器 */
    const fileInput = el('input', { type: 'file', accept: 'video/*', style: { display: 'none' } });
    fileInput.addEventListener('change', () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      try { if (localUrl) URL.revokeObjectURL(localUrl); } catch { /* 忽略 */ }
      localUrl = URL.createObjectURL(f);
      video.src = localUrl;
      current = -1;
      titleEl.textContent = `${f.name}（本地 · 不保存）`;
      win.setTitle(`${f.name} — 视频播放器`);
      play();
    });

    win.body.classList.add('app-video');
    win.body.append(
      el('div', { class: 'vd-side' },
        el('div', { class: 'vd-side-head' },
          el('span', { class: 'vd-side-title', text: '媒体库' }),
          el('span', { class: 'grow' }), refreshBtn),
        listEl),
      el('div', { class: 'vd-main' },
        el('div', { class: 'vd-stage' }, video,
          el('div', { class: 'vd-empty' },
            el('div', { class: 'vd-empty-ic', html: icon('video', 46) }),
            el('div', { class: 'vd-empty-t', text: '还没有在播放的视频' }),
            el('div', { class: 'vd-empty-d hint', text: '从左侧媒体库选择 · 拖入视频文件 · 或点下方「本地文件」' }))),
        el('div', { class: 'vd-bar' },
          btnPrev, btnPlay, btnNext,
          el('span', { class: 'paint-sep' }),
          btnOpenVfs, btnLocal,
          el('span', { class: 'grow' }), titleEl),
      ),
      fileInput,
    );

    const emptyEl = () => win.body.querySelector('.vd-empty');

    function play() {
      try { const p = video.play?.(); if (p?.catch) p.catch(() => { }); } catch { /* 桩环境 */ }
    }
    function toggle() {
      if (video.paused) play();
      else video.pause?.();
    }
    function updatePlayBtn() {
      btnPlay.innerHTML = icon(video.paused ? 'play' : 'pause', 14);
    }
    video.addEventListener?.('play', updatePlayBtn);
    video.addEventListener?.('pause', updatePlayBtn);
    video.addEventListener?.('ended', () => { step(1); });

    async function playIndex(i) {
      if (!playlist.length) return;
      current = (i + playlist.length) % playlist.length;
      const item = playlist[current];
      try {
        const src = await vfs.read(item.path);
        video.src = src;
        titleEl.textContent = item.path;
        win.setTitle(`${item.name} — 视频播放器`);
        emptyEl()?.style.setProperty('display', 'none');
        settings.set('video.last', item.path);
        renderList();
        play();
      } catch (e) {
        modal.alert({ title: '无法播放', message: `${item.path}\n${e?.message || e}` });
      }
    }
    const step = d => playIndex(current + d);

    function renderList() {
      listEl.innerHTML = '';
      if (!playlist.length) {
        listEl.append(el('div', { class: 'vd-list-empty hint', text: '媒体库为空。把视频文件拖入资源管理器导入，或点下方「本地文件」。' }));
        return;
      }
      playlist.forEach((it, i) => {
        listEl.append(el('button', {
          class: 'vd-item' + (i === current ? ' on' : ''),
          onclick: () => playIndex(i),
        },
          el('span', { class: 'vd-item-ic', html: icon('play', 12) }),
          el('span', { class: 'vd-item-name', text: it.name, title: it.path })));
      });
    }

    async function scan() {
      const home = users.homeOf();
      const found = [];
      async function walk(dir, depth) {
        if (depth > 6 || found.length > 200) return;
        let items = [];
        try { items = await vfs.list(dir); } catch { return; }
        for (const n of items) {
          if (n.hidden) continue;
          const p = `${dir}/${n.name}`;
          if (n.type === 'dir') await walk(p, depth + 1);
          else if (isVideo(n)) found.push({ path: p, name: n.name });
        }
      }
      await walk(home, 0);
      playlist = found.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
      renderList();
    }

    btnPlay.addEventListener('click', toggle);
    btnPrev.addEventListener('click', () => step(-1));
    btnNext.addEventListener('click', () => step(1));
    refreshBtn.addEventListener('click', () => scan());
    btnOpenVfs.addEventListener('click', async () => {
      const p = await modal.prompt({
        title: '播放 VFS 视频', label: '视频文件路径',
        value: settings.get('video.last', '') || `${users.homeOf()}/视频/示例.mp4`, required: false,
      });
      if (!p) return;
      const node = vfs.stat(p);
      if (!node || node.type !== 'file') { modal.alert({ title: '未找到文件', message: p }); return; }
      const idx = playlist.findIndex(x => x.path === p);
      if (idx >= 0) playIndex(idx);
      else { playlist.push({ path: p, name: node.name }); current = playlist.length - 1; playIndex(playlist.length - 1); }
    });
    btnLocal.addEventListener('click', () => fileInput.click());

    /* 键盘：空格播放/暂停 */
    win.el.addEventListener('keydown', e => {
      if (e.key === ' ' && !/input|textarea/i.test(e.target?.tagName || '')) { e.preventDefault(); toggle(); }
    });

    /* 拖入视频文件 → 临时播放 */
    win.body.addEventListener('dragover', e => e.preventDefault());
    win.body.addEventListener('drop', e => {
      e.preventDefault();   // 必须先拦截：否则拖入非视频文件时浏览器默认行为会整页跳转，丢失当前会话
      const f = e.dataTransfer?.files?.[0];
      if (!f || !VIDEO_RE.test(f.name)) return;
      fileInput.files = null;
      try { if (localUrl) URL.revokeObjectURL(localUrl); } catch { /* 忽略 */ }
      localUrl = URL.createObjectURL(f);
      video.src = localUrl;
      current = -1;
      titleEl.textContent = `${f.name}（本地 · 不保存）`;
      win.setTitle(`${f.name} — 视频播放器`);
      play();
    });

    video.volume = Math.min(1, Math.max(0, Number(settings.get('video.volume', 1)) || 1));
    video.addEventListener?.('volumechange', () => settings.set('video.volume', video.volume));

    updatePlayBtn();
    renderList();

    /* 初始化：先扫描媒体库，再处理启动参数/上次播放（仅定位，不自动播放） */
    (async () => {
      await scan();
      const p = ctx.args?.path ? String(ctx.args.path) : null;
      if (p) {
        let idx = playlist.findIndex(x => x.path === p);
        if (idx < 0) {
          const node = vfs.stat(p);
          if (!node) { notify.push({ title: '视频播放器', body: `未找到视频文件：${p}`, icon: 'alert', source: '视频播放器' }); return; }
          playlist.push({ path: p, name: node.name });
          idx = playlist.length - 1;
          renderList();
        }
        playIndex(idx);
      }
    })();

    return {
      destroy() {
        try { video.pause?.(); } catch { /* 忽略 */ }
        try { if (localUrl) URL.revokeObjectURL(localUrl); } catch { /* 忽略 */ }
        video.removeAttribute?.('src');
        /* 不 load() 的话媒体元素会一直占着已解码的缓冲（blob 已撤销也释放不掉） */
        try { video.load?.(); } catch { /* 忽略 */ }
      },
    };
  },
};
