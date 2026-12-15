import ai from './ai.js';
/* NovaOS 应用：性能监视器 —— 实时 FPS / 帧时间 / JS 堆 / 进程与界面节点 / 开机耗时
 *
 * 与任务管理器分工：任务管理器看「哪个进程在跑」，这里看「跑得顺不顺」。
 * 所有数字都来自浏览器真实 API（rAF、performance.memory、processMgr、navigator.storage）。
 */
import { el } from '../../system/sdk/dom.js';
import { icon } from '../../system/sdk/icons.js';
import { env, fmtBytes } from '../../system/sdk/env.js';
import { processMgr } from '../../system/sdk/process.js';
import { settings } from '../../system/sdk/settings.js';
import { clipboard } from '../../system/sdk/clipboard.js';
import { useStyle } from '../../system/sdk/style.js';

useStyle(import.meta.url);

const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
const rafFn = (cb) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : setTimeout(cb, 16));
const cafFn = (id) => {
  if (!id) return;
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id);
  else clearTimeout(id);
};

export default {
  ai,
  id: 'perfmon',
  title: '性能监视器',
  width: 780, height: 580,

  setup(ctx) {
    const { win } = ctx;
    win.body.classList.add('app-perfmon');

    let paused = false;
    let rafId = 0;
    let lastTs = 0;
    let winStart = 0;
    let frames = 0;
    let curFps = 0;
    let curFrameMs = 0;
    let peakFrame = 0;
    let copyTimer = 0;
    const samples = [];

    const card = (title, desc) => {
      const value = el('div', { class: 'pf-card-v', text: '—' });
      return {
        value,
        el: el('div', { class: 'pf-card' },
          value,
          el('div', { class: 'pf-card-t', text: title }),
          el('div', { class: 'pf-card-d hint', text: desc })),
      };
    };
    const cFps = card('帧率 FPS', '1 秒采样');
    const cFrame = card('平均帧时间', '越低越顺');
    const cPeak = card('峰值帧时间', '自上次重置');
    const cHeap = card('JS 堆', 'performance.memory');
    const cProc = card('进程 / 窗口', '当前运行中');
    const cDom = card('界面节点', '全部窗口 DOM 元素');

    const statusEl = el('span', { class: 'hint pf-status', text: '采样中' });
    const pauseBtn = el('button', {
      class: 'btn sm', text: '暂停采样',
      onclick: () => {
        paused = !paused;
        pauseBtn.textContent = paused ? '继续采样' : '暂停采样';
        statusEl.textContent = paused ? '已暂停' : '采样中';
        if (paused) stop(); else start();
      },
    });
    const resetBtn = el('button', {
      class: 'btn sm ghost', text: '重置峰值',
      onclick: () => {
        samples.length = 0; peakFrame = 0; curFps = 0; curFrameMs = 0;
        frames = 0; lastTs = 0; winStart = 0;
        paintBars(); paintStats();
      },
    });
    const copyBtn = el('button', {
      class: 'btn sm ghost', html: `${icon('copy', 13)} 复制报告`,
      onclick: async () => {
        const ok = await clipboard.writeText(JSON.stringify(buildReport(), null, 2));
        copyBtn.textContent = ok ? '已复制' : '复制失败';
        clearTimeout(copyTimer);
        copyTimer = setTimeout(() => { try { copyBtn.textContent = '复制报告'; } catch { /* 窗口已关 */ } }, 1200);
      },
    });

    const bars = el('div', { class: 'pf-bars' });
    const graph = el('div', { class: 'pf-panel pf-graph' },
      el('div', { class: 'pf-panel-head' },
        el('span', { text: '最近 30 秒帧时间' }),
        el('span', { class: 'hint', text: '每根柱 = 1 秒均值（50ms 封顶）' })),
      bars);

    const bootPanel = buildBootPanel();
    const envPanel = buildEnvPanel();

    win.body.append(
      el('div', { class: 'pf-head' },
        el('div', { class: 'pf-title' },
          el('span', { class: 'pf-title-ic', html: icon('cpu', 16) }),
          el('span', { text: '实时性能' })),
        el('span', { class: 'grow' }),
        statusEl,
        pauseBtn, resetBtn, copyBtn),
      el('div', { class: 'pf-cards' }, cFps.el, cFrame.el, cPeak.el, cHeap.el, cProc.el, cDom.el),
      graph,
      el('div', { class: 'pf-grid' }, bootPanel, envPanel),
    );

    function frame() {
      rafId = 0;
      if (paused) return;
      const t = nowMs();
      if (!lastTs) { lastTs = t; winStart = t; }
      frames++;
      const elapsed = t - winStart;
      if (elapsed >= 1000) {
        curFps = frames * 1000 / elapsed;
        curFrameMs = elapsed / frames;
        if (curFrameMs > peakFrame) peakFrame = curFrameMs;
        samples.push(curFrameMs);
        if (samples.length > 30) samples.shift();
        frames = 0;
        winStart = t;
        paintStats();
        paintBars();
      }
      rafId = rafFn(frame);
    }
    function start() {
      if (paused || rafId) return;
      lastTs = 0; winStart = 0; frames = 0;
      rafId = rafFn(frame);
    }
    function stop() {
      if (rafId) { cafFn(rafId); rafId = 0; }
      lastTs = 0; winStart = 0; frames = 0;
    }

    function heapInfo() {
      try {
        const m = typeof performance !== 'undefined' ? performance.memory : null;
        if (!m) return null;
        return { used: m.usedJSHeapSize || 0, total: m.totalJSHeapSize || 0, limit: m.jsHeapSizeLimit || 0 };
      } catch { return null; }
    }
    function heapText() {
      const h = heapInfo();
      return h?.used ? `${fmtBytes(h.used)} / ${fmtBytes(h.limit || h.total)}` : '—';
    }
    function snapshotProcesses() {
      const procs = processMgr.list();
      let windows = 0, dom = 0;
      for (const p of procs) {
        for (const w of p.windows || []) {
          windows++;
          try { dom += 1 + (w.body?.querySelectorAll?.('*').length || 0); } catch { /* 窗口已关闭 */ }
        }
      }
      return { procs: procs.length, windows, dom };
    }
    function paintStats() {
      const sp = snapshotProcesses();
      cFps.value.textContent = curFps ? curFps.toFixed(0) : '—';
      cFrame.value.textContent = curFrameMs ? `${curFrameMs.toFixed(1)} ms` : '—';
      cPeak.value.textContent = peakFrame ? `${peakFrame.toFixed(1)} ms` : '—';
      cHeap.value.textContent = heapText();
      cProc.value.textContent = `${sp.procs} / ${sp.windows}`;
      cDom.value.textContent = String(sp.dom);
    }
    function paintBars() {
      bars.innerHTML = '';
      if (!samples.length) {
        bars.append(el('div', { class: 'pf-bars-empty hint', text: '采样中…' }));
        return;
      }
      for (const ms of samples) {
        const b = el('i', { class: 'pf-bar', title: `${ms.toFixed(1)} ms` });
        b.style.height = `${Math.max(4, Math.min(100, ms / 50 * 100))}%`;
        bars.append(b);
      }
    }

    function buildBootPanel() {
      const panel = el('div', { class: 'pf-panel' });
      const rec = settings.get('bootPerf', null);
      panel.append(el('div', { class: 'pf-panel-head' }, el('span', { text: '上次开机耗时' })));
      if (!rec || typeof rec !== 'object') {
        panel.append(el('div', { class: 'hint', text: '暂无开机计时（完成一次启动后写入）' }));
        return panel;
      }
      const total = Math.max(1, Number(rec.interactive) || 0);
      const segs = [
        ['模块', Number(rec.modules) || 0],
        ['服务', Math.max(0, (Number(rec.shell) || 0) - (Number(rec.modules) || 0))],
        ['桌面', Math.max(0, (Number(rec.desktop) || 0) - (Number(rec.shell) || 0))],
        ['就绪', Math.max(0, total - Math.max(Number(rec.desktop) || 0, Number(rec.shell) || 0))],
      ];
      const bar = el('div', { class: 'pf-segbar' });
      for (const [label, ms] of segs) {
        if (ms <= 0) continue;
        bar.append(el('i', { class: 'pf-seg', title: `${label} ${Math.round(ms)} ms`, style: { width: `${ms / total * 100}%` } }));
      }
      panel.append(
        el('div', { class: 'pf-boot-total', text: `${Math.round(total)} ms` }),
        bar,
        el('div', { class: 'pf-boot-legend' },
          ...segs.map(([label, ms]) => el('span', { class: 'pf-legend-item' },
            el('i', { class: 'pf-dot' }), `${label} ${Math.round(ms)} ms`))),
      );
      return panel;
    }

    function buildEnvPanel() {
      const panel = el('div', { class: 'pf-panel' },
        el('div', { class: 'pf-panel-head' }, el('span', { text: '运行环境' })));
      const quota = el('span', { class: 'mono', text: '统计中…' });
      const lines = [
        ['浏览器', env.browser],
        ['平台', env.platform],
        ['逻辑核心', String(env.cores)],
        ['设备内存', env.memoryGB ? `${env.memoryGB} GB` : '未知'],
        ['屏幕', `${env.screen().w} × ${env.screen().h} @${env.screen().dpr}x`],
        ['安全上下文', env.secure() ? '是' : '否'],
      ];
      for (const [k, v] of lines) {
        panel.append(el('div', { class: 'pf-env-row' },
          el('span', { class: 'pf-env-k', text: k }), el('span', { class: 'pf-env-v', text: String(v) })));
      }
      panel.append(el('div', { class: 'pf-env-row' },
        el('span', { class: 'pf-env-k', text: '存储配额' }), quota));
      env.storage().then(s => {
        quota.textContent = s.quota ? `${fmtBytes(s.usage || 0)} / ${fmtBytes(s.quota)}` : '未知';
      });
      return panel;
    }

    function buildReport() {
      const sp = snapshotProcesses();
      return {
        at: new Date().toISOString(),
        fps: +curFps.toFixed(1),
        frameMs: +curFrameMs.toFixed(2),
        peakFrameMs: +peakFrame.toFixed(2),
        samplesMs: samples.map(x => +x.toFixed(2)),
        heap: heapInfo(),
        processes: sp.procs,
        windows: sp.windows,
        domNodes: sp.dom,
        bootPerf: settings.get('bootPerf', null),
        env: {
          browser: env.browser, platform: env.platform, cores: env.cores,
          memoryGB: env.memoryGB, screen: env.screen(), secure: env.secure(),
        },
      };
    }

    paintStats();
    paintBars();
    start();
    return {
      destroy() {
        paused = true;
        stop();
        clearTimeout(copyTimer);
      },
    };
  },
};
