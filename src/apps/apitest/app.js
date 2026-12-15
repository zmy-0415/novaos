import ai from './ai.js';
/* NovaOS 应用：接口调试台 —— 内置 HTTP API 客户端（零依赖）
 * 集合/环境持久化到 VFS：~/接口调试/集合.json；发送走 ctx.net.fetch；
 * CORS 失败时可选经宿主桥接调用本机 curl 兜底。
 * 本文件只保留布局、事件绑定与生命周期；数据/校验/发送/面板见 lib/（Node 可测）。
 */
import { el, uid, debounce, joinPath } from '../../system/sdk/dom.js';
import { vfs } from '../../system/sdk/fs.js';
import { hostfs } from '../../system/sdk/hostfs.js';
import { icon } from '../../system/sdk/icons.js';
import { modal } from '../../system/sdk/modal.js';
import { settings } from '../../system/sdk/settings.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';
import { bytesToDataUrl } from '../../system/sdk/vfs-model.js';
import { DEFAULT_TIMEOUT, stamp } from './lib/model.js';
import { preflight } from './lib/assert.js';
import { createSession } from './lib/session.js';
import { createRunner } from './lib/runner.js';
import { createReqView } from './lib/reqview.js';
import { createRespView } from './lib/respview.js';
import { createSideView } from './lib/sideview.js';
import { ic } from './lib/ui.js';

useStyle(import.meta.url);

export default {
  ai,
  id: 'apitest',
  title: '接口调试台',
  width: 1120, height: 720,

  setup(ctx) {
    const { win } = ctx;
    const home = users.homeOf();
    const DIR = joinPath(home, '接口调试');
    const FILE = joinPath(DIR, '集合.json');

    /* ---------------- 状态 / 持久化 ---------------- */
    const session = createSession({ uid });
    const ui = session.ui;
    session.curEnvId = settings.get('apitest.env', null);
    let hostOk = false;
    let failedBuilt = null;      // 最近一次失败请求（供 curl 兜底重试）
    const views = {};            // 跨视图回调（视图创建后填充，避免静态循环依赖）

    const notify = (title, body) => { try { ctx.notify.push({ title, body, source: '接口调试台' }); } catch { /* 忽略 */ } };
    const scheduleSave = debounce(() => { saveNow(); }, 300);
    async function saveNow() {
      try {
        await vfs.ensureDir(DIR);
        await vfs.write(FILE, JSON.stringify(session.savePayload(), null, 2), { mime: 'application/json' });
      } catch (e) { notify('保存失败', String(e?.message || e)); }
    }
    const dirty = () => scheduleSave();

    async function copyText(t, label) {
      try { await ctx.clipboard.writeText(t); notify('已复制', label); } catch (e) { notify('复制失败', String(e?.message || e)); }
    }

    const runner = createRunner({
      netFetch: (url, init) => ctx.net.fetch(url, init),
      adapter: () => hostfs.adapter(),
      toDataUrl: (bytes, mime) => bytesToDataUrl(bytes, mime),
      hasHost: () => hostOk,
    });

    /* ---------------- 骨架 DOM ---------------- */
    const root = el('div', { class: 'api-layout' });
    const sideEl = el('div', { class: 'api-side' });
    const centerEl = el('div', { class: 'api-center' });
    const respEl = el('div', { class: 'api-resp' });

    const treeBox = el('div', { class: 'api-scroll api-tree' });
    const envSel = el('select', { class: 'input api-envsel' });
    const envVarsBox = el('div', { class: 'api-scroll api-envvars' });
    const histBox = el('div', { class: 'api-scroll api-histlist' });

    const methodSel = el('select', { class: 'input api-method' });
    const urlIn = el('input', { class: 'input api-url mono', placeholder: '{{baseUrl}}/api/users?id=1', spellcheck: 'false' });
    const sendBtn = el('button', { class: 'btn primary api-send', html: ic('refresh', 14) + '<span>发送</span>' });
    const stopBtn = el('button', { class: 'btn danger', text: '中止', style: { display: 'none' } });
    const warnBox = el('div', { class: 'api-warn', style: { display: 'none' } });
    const tabsBar = el('div', { class: 'api-tabs' });
    const tabBody = el('div', { class: 'api-tabbody api-scroll' });
    const bodyTa = el('textarea', { class: 'input api-ta mono', spellcheck: 'false', placeholder: '请求体…' });
    const authSel = el('select', { class: 'input' });

    const respStat = el('div', { class: 'api-resp-stat' });
    const respTabs = el('div', { class: 'api-tabs' });
    const respBody = el('div', { class: 'api-scroll api-resp-body' });

    sendBtn.onclick = () => send();
    stopBtn.onclick = () => runner.abort();
    urlIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
    urlIn.addEventListener('input', () => { session.cur.url = urlIn.value; dirty(); });

    root.append(
      el('div', { class: 'api-toolbar' },
        el('button', { class: 'btn', html: ic('folder-plus') + '<span>新建集合</span>', onclick: () => views.addCollection() }),
        el('button', { class: 'btn', html: ic('plus') + '<span>新建请求</span>', onclick: () => views.addRequest() }),
        el('span', { class: 'spacer' }),
        el('button', { class: 'btn', html: ic('download') + '<span>导出到文件</span>', onclick: exportToFile }),
        el('button', { class: 'btn', html: ic('upload') + '<span>从文件导入</span>', onclick: importFromFile }),
        el('span', { class: 'hint api-hoststat', text: '宿主桥接：检测中…' }),
      ),
      sideEl, centerEl, respEl,
    );
    const hostStatEl = root.querySelector('.api-hoststat');

    sideEl.append(
      el('div', { class: 'api-side-title', text: '集合' }),
      treeBox,
      el('div', { class: 'api-side-title' }, el('span', { text: '环境变量' }),
        el('span', { class: 'spacer' }),
        el('button', { class: 'api-icon-btn', html: icon('plus', 12), title: '新建环境', onclick: () => views.addEnv() }),
        el('button', { class: 'api-icon-btn', html: icon('pencil', 12), title: '重命名环境', onclick: () => views.renameEnv() }),
        el('button', { class: 'api-icon-btn', html: icon('trash', 12), title: '删除环境', onclick: () => views.deleteEnv() }),
      ),
      envSel, envVarsBox,
      el('div', { class: 'api-side-title' }, el('span', { text: '历史（最近 50 条）' }),
        el('span', { class: 'spacer' }),
        el('button', { class: 'api-icon-btn', html: icon('trash', 12), title: '清空历史', onclick: () => views.clearHistory() }),
      ),
      histBox,
    );

    centerEl.append(
      el('div', { class: 'api-sendrow' }, methodSel, urlIn, sendBtn, stopBtn),
      warnBox,
      tabsBar, tabBody,
    );
    respEl.append(
      el('div', { class: 'api-side-title', text: '响应' }),
      respStat, respTabs, respBody,
    );

    win.body.classList.add('app-apitest');
    win.body.append(root);
    win.setTitle('接口调试台');

    /* ---------------- 视图（请求编辑器 / 响应面板 / 左侧面板） ---------------- */
    const reqView = createReqView(
      { session, host: views, dirty, copyText },
      { tabsBar, tabBody, methodSel, urlIn, bodyTa, authSel, warnBox },
    );
    const respView = createRespView(
      { session, DIR, copyText, notify, getResp: () => runner.lastResp, onCurlRetry: () => sendViaCurl() },
      { respStat, respTabs, respBody },
    );
    const sideView = createSideView(
      { session, host: views, uid, dirty },
      { treeBox, envSel, envVarsBox, histBox },
    );
    Object.assign(views, {
      renderEditor: () => reqView.renderEditor(),
      renderResp: () => respView.render(),
      renderTree: () => sideView.renderTree(),
      addCollection: () => sideView.addCollection(),
      addRequest: () => sideView.addRequest(),
      addEnv: () => sideView.addEnv(),
      renameEnv: () => sideView.renameEnv(),
      deleteEnv: () => sideView.deleteEnv(),
      clearHistory: () => sideView.clearHistory(),
    });

    /* ---------------- 发送 ---------------- */
    function pushHistory(built, status, ms) {
      session.pushHistory({ built, status, ms });
      dirty();
    }

    async function send() {
      if (runner.running) return;
      const req = session.cur;
      const p = preflight(req, session.envVars());
      if (p.code === 'no-url') {
        ui.error = null; ui.missing = []; ui.sendNote = '';
        reqView.renderWarn();
        modal.alert({ title: '无法发送', message: '请先填写请求 URL。' });
        return;
      }
      ui.missing = p.missing;
      ui.sendNote = p.code === 'ok' ? p.note : '';
      if (p.code === 'missing-vars') {
        reqView.renderWarn();
        await modal.alert({ title: '环境变量缺失', message: `以下变量在当前环境「${session.curEnv()?.name || '未选择'}」中未定义：\n${p.missing.map(m => '{{' + m + '}}').join('、')}\n\n请补充变量或移除引用后再发送。` });
        return;
      }
      reqView.renderWarn();
      if (p.code === 'invalid') { modal.alert({ title: '请求不合法', message: p.error }); return; }
      const built = p.built;
      failedBuilt = built;
      ui.error = null;
      sendBtn.disabled = true;
      stopBtn.style.display = '';
      respStat.innerHTML = '';
      respStat.append(el('span', { class: 'hint', text: '请求发送中…' }));
      respBody.innerHTML = '';
      let res = { lastResp: null, error: null, ms: 0 };
      try {
        res = await runner.send(built, Number(req.opts?.timeoutMs) > 0 ? Number(req.opts.timeoutMs) : DEFAULT_TIMEOUT) || res;
      } finally {
        sendBtn.disabled = false;
        stopBtn.style.display = 'none';
      }
      ui.error = res.error || null;
      pushHistory(built, res.lastResp?.aborted ? 0 : (res.lastResp?.status ?? 0), res.ms);
      sideView.renderHistory();
      respView.render();
    }

    /* 经宿主桥接跑本机 curl（绕 CORS） */
    async function sendViaCurl() {
      if (!failedBuilt || !hostOk) return;
      const req = session.cur;
      respStat.innerHTML = '';
      respStat.append(el('span', { class: 'hint', text: '正在经本机 curl 执行…' }));
      const tMs = Number(req.opts?.timeoutMs) > 0 ? Number(req.opts.timeoutMs) : DEFAULT_TIMEOUT;
      const isWin = /windows/i.test(navigator.userAgent || '');
      const res = await runner.viaCurl(failedBuilt, { follow: req.opts?.follow !== false, timeoutMs: tMs, shell: isWin ? 'cmd' : 'posix' });
      ui.error = res.error || null;
      if (!res.error) {
        pushHistory(failedBuilt, res.lastResp.status, res.ms);
        sideView.renderHistory();
      }
      respView.render();
    }

    /* ---------------- 导入 / 导出 ---------------- */
    async function exportToFile() {
      const path = joinPath(DIR, `导出-${stamp()}.json`);
      try {
        await vfs.ensureDir(DIR);
        await vfs.write(path, JSON.stringify({ version: 1, collections: session.data.collections, envs: session.data.envs }, null, 2), { mime: 'application/json' });
        notify('导出完成', path);
      } catch (e) { notify('导出失败', String(e?.message || e)); }
    }
    async function importFromFile() {
      const p = await modal.prompt({ title: '从文件导入', label: '集合 JSON 的 VFS 路径', value: FILE, placeholder: '/home/User/接口调试/导出-….json' });
      if (!p) return;
      try {
        const raw = await vfs.read(p);
        const parsed = session.normalizeData(JSON.parse(raw));
        if (!await modal.confirm({ title: '确认导入', message: `将替换当前全部集合与环境（集合 ${parsed.collections.length} 个 / 环境 ${parsed.envs.length} 个），历史记录保留。继续？`, danger: true })) return;
        session.data = parsed;
        session.cur = parsed.collections[0]?.requests[0] || null;
        if (!session.cur) { sideView.addRequest(session.data.collections[0]); return; }
        dirty();
        sideView.renderTree(); sideView.renderEnvSel(); sideView.renderEnvVars(); reqView.renderEditor();
        notify('导入完成', p);
      } catch (e) { modal.alert({ title: '导入失败', message: String(e?.message || e) }); }
    }

    /* ---------------- 启动加载 ---------------- */
    (async () => {
      try {
        session.loadFromText(await vfs.read(FILE));
      } catch {
        /* 首次使用：保持种子数据，稍后落盘；环境 id 失效时回退首个（与旧版一致） */
        saveNow();
        if (!session.data.envs.some(e => e.id === session.curEnvId)) session.curEnvId = session.data.envs[0]?.id ?? null;
      }
      sideView.renderTree(); sideView.renderEnvSel(); sideView.renderEnvVars();
      reqView.renderEditor(); sideView.renderHistory(); respView.render();
    })();
    hostfs.probe().then(info => {
      hostOk = !!info;
      hostStatEl.textContent = hostOk ? '宿主桥接：可用（支持 curl 兜底）' : '宿主桥接：不可用（start.ps1 未开启 /host）';
    });

    const offLayout = win.on('layout', () => {
      const w = win.el?.clientWidth || window.innerWidth;
      root.classList.toggle('api-narrow', w < 920);
    });

    return {
      destroy() {
        offLayout?.();
        runner.cancel();
        scheduleSave.cancel();
        saveNow();
      },
    };
  },
};
