import ai from './ai.js';
/* NovaOS 应用：Java 运行台
 * 自动扫描 JDK / Node / Maven / Gradle / IDEA，读取 IDEA 运行配置并启动；
 * 运行日志走 /host/job 流式任务，可随时停止。项目解析/启动命令在 lib/ 中（纯函数，可单测）。
 */
import { el, escapeHtml } from '../../system/sdk/dom.js';
import { vfs } from '../../system/sdk/fs.js';
import { hostfs } from '../../system/sdk/hostfs.js';
import { settings } from '../../system/sdk/settings.js';
import { useStyle } from '../../system/sdk/style.js';
import { parseIdeaRuns } from './lib/idea.js';
import { buildRunPlan, nodeScriptConfigs } from './lib/runplan.js';
import { normalizeCustomConfig, inspectCustomPath, runToolchainScript, mergeToolchainData } from './lib/custom.js';
import { createToolchainManager } from './lib/custommanager.js';

useStyle(import.meta.url);

const SET_JDK = 'javarun.jdk';
const SET_NODE = 'javarun.node';
const CUSTOM_STORE = '/system/toolchains.json';
const KIND_LABEL = {
  application: 'Application', springboot: 'Spring Boot', maven: 'Maven', gradle: 'Gradle', npm: 'Node',
};
const KIND_ORDER = ['application', 'springboot', 'maven', 'gradle', 'npm'];

function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function configKey(c) { return `${c.kind}:${c.module || ''}:${c.name}`; }
function describeConfig(c) {
  if (c.kind === 'maven') return [...(c.goals || [])].join(' ') || '未设置 goals';
  if (c.kind === 'gradle') return [...(c.tasks || [])].join(' ') || '未设置任务';
  if (c.kind === 'npm') return c.commandText || c.script || '';
  return c.mainClass || '未设置主类';
}

export default {
  ai,
  id: 'javarun',
  title: 'Java 运行台',
  width: 1160, height: 740, resizable: true,

  setup(ctx) {
    const { win, args } = ctx;
    win.body.classList.add('app-javarun');

    const st = {
      host: null, tc: null, recent: [],
      jdkHome: settings.get(SET_JDK, '') || '', nodePath: settings.get(SET_NODE, '') || '',
      projectPath: '', project: null, configs: [], selectedKey: '',
      plan: null, job: null, seq: 0, loading: false, scanning: false,
      autoTried: false, disposed: false,
      custom: { paths: [], scripts: [] }, customLoaded: false, customLogs: [], autoTc: null,
    };

    /* ---------------- 布局 ---------------- */
    const root = el('div', { class: 'jr-root' });
    const pathInput = el('input', { class: 'jr-input jr-path', placeholder: '宿主项目路径，例如 C:\\work\\demo', spellcheck: 'false' });
    const loadBtn = el('button', { class: 'jr-btn', text: '加载' });
    const recentSel = el('select', { class: 'jr-select jr-recent', title: '最近的 IDEA 项目' });
    const refreshBtn = el('button', { class: 'jr-btn jr-ghost', text: '刷新环境' });
    const hostBadge = el('span', { class: 'jr-host-badge', text: '检查宿主…' });
    const top = el('div', { class: 'jr-top' },
      el('div', { class: 'jr-brand' }, el('span', { class: 'jr-dot' }), el('span', { text: 'Java 运行台' })),
      pathInput, loadBtn, recentSel, refreshBtn, hostBadge);
    root.appendChild(top);

    const jdkSel = el('select', { class: 'jr-select' });
    const nodeSel = el('select', { class: 'jr-select' });
    const envInfo = el('div', { class: 'jr-env-info' });
    const customBtn = el('button', { class: 'jr-btn jr-ghost jr-small', text: '自定义…', title: '手动添加工具链路径，或加载 PS1 / BAT / CMD 脚本' });
    const envHead = el('div', { class: 'jr-card-head' }, el('h3', { text: '工具链' }), customBtn);
    const envBox = el('section', { class: 'jr-card' },
      envHead,
      el('label', { class: 'jr-field' }, el('span', { text: 'JDK' }), jdkSel),
      el('label', { class: 'jr-field' }, el('span', { text: 'Node' }), nodeSel),
      envInfo);
    const projectBox = el('section', { class: 'jr-card' });
    const cfgBox = el('section', { class: 'jr-card jr-cfg-card' }, el('h3', { text: '运行配置' }));
    const side = el('aside', { class: 'jr-side' }, envBox, projectBox, cfgBox);

    const selName = el('span', { class: 'jr-sel-name', text: '未选择运行配置' });
    const selBadge = el('span', { class: 'jr-badge', text: '—' });
    const runBtn = el('button', { class: 'jr-btn jr-primary', text: '▶ 运行' });
    const stopBtn = el('button', { class: 'jr-btn jr-danger', text: '■ 停止' });
    const clearBtn = el('button', { class: 'jr-btn jr-ghost', text: '清空' });
    const cmdBox = el('div', { class: 'jr-cmd', text: '等待选择配置…' });
    const consoleBox = el('div', { class: 'jr-console' });
    const statusLine = el('div', { class: 'jr-status', text: '就绪' });
    const main = el('section', { class: 'jr-main' },
      el('div', { class: 'jr-main-head' }, selName, selBadge, el('span', { class: 'jr-spacer' }), runBtn, stopBtn, clearBtn),
      cmdBox,
      consoleBox,
      statusLine);
    root.appendChild(el('div', { class: 'jr-body' }, side, main));
    win.body.appendChild(root);

    /* ---------------- 自定义工具链（路径 / PS1 / BAT / CMD 脚本） ---------------- */
    function platformNow() {
      const p = st.autoTc?.platform || st.tc?.platform || st.host?.platform;
      return p === 'win32' ? 'win32' : (p === 'posix' ? 'linux' : (p || 'linux'));
    }
    async function loadCustomConfig() {
      try { st.custom = normalizeCustomConfig(JSON.parse(await vfs.read(CUSTOM_STORE))); }
      catch { st.custom = { paths: [], scripts: [] }; }
      st.customLoaded = true;
    }
    async function saveCustomConfig() {
      try { await vfs.write(CUSTOM_STORE, JSON.stringify({ version: 1, ...st.custom }, null, 2), { mime: 'application/json' }); }
      catch (e) { setStatus('保存自定义工具链失败：' + (e?.message || e), 'error'); }
    }
    async function ensureCustomHost() {
      if (st.host) return true;
      st.host = await hostfs.probe({ force: true });
      return !!st.host;
    }
    async function collectCustomExtras() {
      const extras = [], logs = [];
      const adapter = hostfs.adapter(), platform = platformNow();
      for (const p of st.custom.paths) {
        const r = await inspectCustomPath(adapter, p.kind, p.path, platform);
        if (r.ok) { extras.push({ [r.category]: [r.entry] }); logs.push(`已加载自定义 ${p.kind}：${p.path}`); }
        else logs.push(`自定义 ${p.kind} 加载失败：${r.error}`);
      }
      for (const s of st.custom.scripts) {
        const r = await runToolchainScript(adapter, s.path, platform);
        if (r.ok) {
          extras.push(r.lists); logs.push(r.message);
          for (const n of r.notes || []) logs.push('  ' + n);
          if (r.stdout) logs.push('  ' + r.stdout.split(/\r?\n/).slice(0, 3).join(' | ').slice(0, 300));
        } else logs.push(`脚本 ${s.name || s.path} 执行失败：${r.error}`);
      }
      st.customLogs = logs;
      return extras;
    }
    const customMgr = createToolchainManager({
      async onAddPath(kind, path) {
        if (!await ensureCustomHost()) return { ok: false, message: '未连接宿主桥接。' };
        const value = String(path || '').trim().replace(/^"(.*)"$/, '$1');
        if (!value) return { ok: false, message: '路径为空' };
        if (st.custom.paths.some(p => p.kind === kind && p.path.toLowerCase() === value.toLowerCase())) return { ok: false, message: '这个路径已在自定义列表中。' };
        const r = await inspectCustomPath(hostfs.adapter(), kind, value, platformNow());
        if (!r.ok) return { ok: false, message: r.error };
        st.custom.paths.push({ kind, path: value });
        await saveCustomConfig(); await refreshEnvironment();
        return { ok: true, message: `已添加自定义 ${kind}：${value}`, clearInput: 'path' };
      },
      async onRemovePath(i) {
        st.custom.paths.splice(i, 1); await saveCustomConfig(); await refreshEnvironment();
        return { ok: true, message: '已移除自定义路径。' };
      },
      async onAddScript(path) {
        if (!await ensureCustomHost()) return { ok: false, message: '未连接宿主桥接。' };
        const value = String(path || '').trim().replace(/^"(.*)"$/, '$1');
        if (!/\.(ps1|bat|cmd)$/i.test(value)) return { ok: false, message: '只支持 .ps1 / .bat / .cmd 脚本。' };
        try { const stFile = await hostfs.adapter().stat(value); if (stFile?.type !== 'file') return { ok: false, message: '找不到这个脚本文件。' }; }
        catch { return { ok: false, message: '找不到这个脚本文件：' + value }; }
        if (st.custom.scripts.some(s => s.path.toLowerCase() === value.toLowerCase())) return { ok: false, message: '这个脚本已在列表中。' };
        const name = value.replace(/\\/g, '/').split('/').pop() || value;
        st.custom.scripts.push({ id: 'script-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, path: value });
        await saveCustomConfig(); await refreshEnvironment();
        const scriptLog = [...st.customLogs].reverse().find(l => l.startsWith('脚本 ') && l.includes(name));
        return { ok: true, message: scriptLog || `已保存脚本 ${name}`, clearInput: 'script' };
      },
      async onRemoveScript(i) {
        st.custom.scripts.splice(i, 1); await saveCustomConfig(); await refreshEnvironment();
        return { ok: true, message: '已移除脚本。' };
      },
      async onReload() {
        await refreshEnvironment();
        return { ok: true, message: '已重新扫描并加载自定义工具链。' };
      },
    });
    root.appendChild(customMgr.el);
    customBtn.addEventListener('click', () => { customMgr.render(st.custom, st.customLogs); customMgr.open(); });

    function setStatus(text, cls = '') {
      statusLine.textContent = text;
      statusLine.className = 'jr-status' + (cls ? ' ' + cls : '');
    }
    function logLine(text, cls = '') {
      const line = el('div', { class: 'jr-logline' + (cls ? ' ' + cls : '') });
      line.textContent = text;
      consoleBox.appendChild(line);
      consoleBox.scrollTop = consoleBox.scrollHeight;
      return line;
    }
    function appendChunk(text, isErr) {
      if (!text) return;
      const span = el('span', { class: isErr ? 'jr-stderr' : 'jr-stdout' });
      span.textContent = text;
      consoleBox.appendChild(span);
      consoleBox.scrollTop = consoleBox.scrollHeight;
    }
    function currentJdk() {
      return (st.tc?.jdks || []).find(j => j.home === st.jdkHome) || null;
    }
    function currentNode() {
      return (st.tc?.nodes || []).find(n => n.path === st.nodePath) || null;
    }
    function checkSelection() {
      const jdks = st.tc?.jdks || [];
      if (!jdks.some(j => j.home === st.jdkHome)) {
        const pick = jdks.find(j => /JAVA_HOME/i.test(j.source || '') && j.hasJavac)
          || jdks.find(j => j.hasJavac) || jdks[0] || null;
        st.jdkHome = pick?.home || '';
        if (pick) settings.set(SET_JDK, pick.home);
      }
      const nodes = st.tc?.nodes || [];
      if (!nodes.some(n => n.path === st.nodePath)) {
        st.nodePath = nodes[0]?.path || '';
        if (st.nodePath) settings.set(SET_NODE, st.nodePath);
      }
    }

    function renderEnv() {
      clear(jdkSel); clear(nodeSel); clear(envInfo);
      const tc = st.tc;
      if (!tc) {
        jdkSel.appendChild(el('option', { value: '' }, '（宿主未连接）'));
        nodeSel.appendChild(el('option', { value: '' }, '（宿主未连接）'));
        envInfo.appendChild(el('div', { class: 'jr-hint', text: '用 start.ps1 启动 NovaOS 后可自动扫描本机工具链。' }));
        jdkSel.disabled = true; nodeSel.disabled = true;
        return;
      }
      jdkSel.disabled = false; nodeSel.disabled = false;
      for (const j of tc.jdks || []) {
        jdkSel.appendChild(el('option', { value: j.home }, `${j.version || '自定义'} · ${j.source || ''}${j.hasJavac ? '' : '（无 javac）'}`));
      }
      if (!(tc.jdks || []).length) jdkSel.appendChild(el('option', { value: '' }, '未发现 JDK'));
      jdkSel.value = st.jdkHome;
      for (const n of tc.nodes || []) nodeSel.appendChild(el('option', { value: n.path }, `${n.version ? 'v' + n.version : '自定义'} · ${n.path}`));
      if (!(tc.nodes || []).length) nodeSel.appendChild(el('option', { value: '' }, '未发现 Node'));
      nodeSel.value = st.nodePath;
      const j = currentJdk();
      const n = currentNode();
      envInfo.appendChild(el('div', { class: 'jr-env-main', text: j ? `JDK ${j.version || '自定义'}${j.hasJavac ? '' : '（仅运行）'}` : '未选择 JDK' }));
      if (j) envInfo.appendChild(el('div', { class: 'jr-env-path', text: j.home, title: j.home }));
      const extra = [];
      if ((tc.maven || []).length) extra.push(`Maven ${tc.maven[0].version || ''}`);
      if ((tc.gradle || []).length) extra.push(`Gradle ${tc.gradle[0].version || ''}`);
      if ((tc.ideas || []).length) extra.push(`IDEA ${tc.ideas[0].version || ''}`);
      if (n) extra.push(`Node ${n.version}`);
      envInfo.appendChild(el('div', { class: 'jr-hint', text: extra.join(' · ') || 'Maven / Gradle / IDEA 未发现（项目内 Wrapper 仍可使用）' }));
      const pms = (tc.packageManagers || []).map(p => `${p.name} ${p.version || ''}`).join(' · ');
      if (pms) envInfo.appendChild(el('div', { class: 'jr-hint', text: pms }));
      const nCustom = st.custom.paths.length + st.custom.scripts.length;
      if (nCustom) envInfo.appendChild(el('div', { class: 'jr-hint', text: `自定义工具链来源：${st.custom.paths.length} 个路径 · ${st.custom.scripts.length} 个脚本` }));
    }

    function renderRecent() {
      clear(recentSel);
      recentSel.appendChild(el('option', { value: '' }, st.recent.length ? '最近的 IDEA 项目…' : '没有最近的 IDEA 项目'));
      for (const p of st.recent) {
        recentSel.appendChild(el('option', { value: p.path }, `${p.name} · ${p.path}`));
      }
      recentSel.value = st.recent.some(p => p.path === st.projectPath) ? st.projectPath : '';
    }

    function renderProject() {
      clear(projectBox);
      projectBox.appendChild(el('h3', { text: '项目' }));
      if (!st.project) {
        projectBox.appendChild(el('div', { class: 'jr-hint', text: '选择最近项目或输入宿主目录后加载。会自动读取 .idea 与 .run 中的运行配置。' }));
        return;
      }
      const p = st.project;
      projectBox.appendChild(el('div', { class: 'jr-proj-name', text: p.name || '项目' }));
      projectBox.appendChild(el('div', { class: 'jr-proj-path', text: p.projectPath, title: p.projectPath }));
      const badges = [];
      if (p.meta?.hasPom) badges.push('Maven');
      if (p.meta?.hasGradle) badges.push('Gradle');
      if (p.meta?.hasPackageJson) badges.push('Node');
      if (!p.hasIdea) badges.push('无 .idea');
      for (const b of badges) projectBox.appendChild(el('span', { class: 'jr-badge jr-badge-soft', text: b }));
      projectBox.appendChild(el('div', { class: 'jr-hint', text: `${st.configs.length} 个可运行配置 · ${(p.meta?.wrappers || []).join(', ') || '无 Wrapper'}` }));
    }

    function configsSorted() {
      return [...st.configs].sort((a, b) => {
        const ia = KIND_ORDER.indexOf(a.kind), ib = KIND_ORDER.indexOf(b.kind);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      });
    }
    function renderConfigs() {
      clear(cfgBox);
      cfgBox.appendChild(el('h3', { text: `运行配置（${st.configs.length}）` }));
      if (!st.configs.length) {
        cfgBox.appendChild(el('div', { class: 'jr-hint', text: st.project
          ? '未找到 Application / Maven / Gradle 配置或 npm scripts。在 IDEA 中添加后会出现在这里。'
          : '尚未加载项目。' }));
        return;
      }
      for (const c of configsSorted()) {
        const btn = el('button', { class: 'jr-cfg' + (configKey(c) === st.selectedKey ? ' active' : '') },
          el('span', { class: 'jr-cfg-top' },
            el('span', { class: 'jr-cfg-name', text: c.name }),
            el('span', { class: 'jr-badge jr-kind-' + c.kind, text: KIND_LABEL[c.kind] || c.kind })),
          el('span', { class: 'jr-cfg-desc', text: describeConfig(c) }));
        btn.addEventListener('click', () => selectConfig(configKey(c)));
        cfgBox.appendChild(btn);
      }
    }
    function selectConfig(key) {
      if (st.job) { setStatus('已有进程在运行，请先停止再切换配置。', 'warn'); return; }
      st.selectedKey = key;
      renderConfigs();
      updatePlan();
    }
    function selectedConfig() { return st.configs.find(c => configKey(c) === st.selectedKey) || null; }

    function updatePlan() {
      const c = selectedConfig();
      if (!c) {
        st.plan = null; selName.textContent = '未选择运行配置'; selBadge.textContent = '—';
        cmdBox.textContent = '等待选择配置…'; runBtn.disabled = true;
        return;
      }
      selName.textContent = c.name;
      selBadge.textContent = KIND_LABEL[c.kind] || c.kind;
      selBadge.className = 'jr-badge jr-kind-' + c.kind;
      if (!st.project || !st.tc) {
        st.plan = null; cmdBox.textContent = '需要先连接宿主并加载项目'; runBtn.disabled = true; return;
      }
      st.plan = buildRunPlan({
        config: c, projectPath: st.projectPath, meta: st.project.meta || {},
        toolchains: st.tc, jdk: currentJdk(), node: currentNode(),
        agentRoot: st.tc.agentRoot, gradleInit: st.tc.gradleInit,
        platform: st.tc.platform || st.host?.platform || 'linux',
      });
      cmdBox.textContent = st.plan.ok ? st.plan.command : (st.plan.error || '无法生成启动命令');
      cmdBox.title = st.plan.ok && st.plan.note ? st.plan.note : '';
      cmdBox.classList.toggle('jr-cmd-error', !st.plan.ok);
      runBtn.disabled = !st.plan.ok || !!st.job;
    }
    function updateButtons() {
      const running = !!st.job;
      runBtn.disabled = running || !st.plan?.ok;
      stopBtn.disabled = !running;
    }

    async function loadProject(rawPath, { quiet = false } = {}) {
      const p = String(rawPath || '').trim();
      if (!p) { setStatus('请输入或选择一个项目目录。', 'warn'); return; }
      if (!st.host) { setStatus('未连接宿主桥接，请用 start.ps1 启动 NovaOS。', 'warn'); return; }
      const seq = ++st.seq;
      st.loading = true;
      setStatus('正在读取项目与运行配置…', 'busy');
      try {
        const data = await hostfs.adapter().ideaRuns(p);
        if (seq !== st.seq || st.disposed) return;
        if (!data?.ok) throw new Error(data?.error || '读取项目失败');
        st.projectPath = data.projectPath || p;
        pathInput.value = st.projectPath;
        st.project = data;
        const ideaConfigs = parseIdeaRuns({ workspace: data.workspace, runConfigurations: data.runConfigurations || [] });
        st.configs = [...ideaConfigs, ...nodeScriptConfigs(data.meta || {})];
        const old = st.configs.find(c => configKey(c) === st.selectedKey);
        st.selectedKey = old ? configKey(old) : (configsSorted()[0] ? configKey(configsSorted()[0]) : '');
        renderProject(); renderRecent(); renderConfigs(); updatePlan(); updateButtons();
        if (!quiet) setStatus(`已加载 ${data.name || '项目'}：${ideaConfigs.length} 个 IDEA 配置${data.meta?.hasPackageJson ? ' · npm scripts 已列出' : ''}`, 'ok');
      } catch (e) {
        if (seq !== st.seq) return;
        st.project = null; st.projectPath = p; st.configs = []; st.selectedKey = ''; st.plan = null;
        renderProject(); renderConfigs(); updatePlan();
        setStatus(`加载失败：${e?.message || e}`, 'error');
      } finally { if (seq === st.seq) st.loading = false; }
    }

    async function refreshEnvironment() {
      if (st.scanning) return;
      st.scanning = true; setStatus('正在扫描 JDK / Node / Maven / Gradle / IDEA…', 'busy');
      try {
        st.host = await hostfs.probe({ force: true });
        if (!st.host) {
          hostBadge.textContent = '宿主未连接'; hostBadge.className = 'jr-host-badge bad';
          st.tc = null; st.recent = []; renderEnv(); renderRecent(); renderProject(); updatePlan();
          setStatus('未检测到宿主桥接：请用 start.ps1 启动 NovaOS。', 'warn');
          return;
        }
        hostBadge.textContent = '宿主在线 · v' + (st.host.version || '?'); hostBadge.className = 'jr-host-badge ok';
        if (!st.customLoaded) await loadCustomConfig();
        const tc = await hostfs.adapter().toolchains();
        if (!tc?.ok) throw new Error(tc?.error || '工具链扫描失败');
        st.autoTc = tc;
        const extras = await collectCustomExtras();
        st.tc = mergeToolchainData(tc, extras);
        st.recent = tc.recentProjects || [];
        customMgr.render(st.custom, st.customLogs);
        checkSelection();
        renderEnv(); renderRecent(); renderProject();
        if (st.project) { await loadProject(st.projectPath, { quiet: true }); if (st.project) setStatus(`环境已刷新 · ${st.project.name || '项目'}`, 'ok'); }
        else {
          const initial = args?.path || args?.root || st.recent[0]?.path || '';
          if (initial && !st.autoTried) {
            st.autoTried = true; pathInput.value = initial;
            await loadProject(initial, { quiet: true });
            if (st.project) setStatus(`已加载 ${st.project.name || '项目'} · ${st.configs.length} 个配置`, 'ok');
          } else updatePlan();
        }
        if (!st.project) setStatus('环境已扫描，选择项目以加载 IDEA 运行配置。', 'ok');
      } catch (e) {
        setStatus(`扫描失败：${e?.message || e}`, 'error');
      } finally { st.scanning = false; }
    }

    async function startRun() {
      if (st.job) return;
      if (!st.plan?.ok) { setStatus(st.plan?.error || '当前配置无法运行', 'warn'); return; }
      const plan = st.plan;
      const adapter = hostfs.adapter();
      logLine(`── ${new Date().toLocaleTimeString('zh-CN')} · ${plan.name} ──`, 'jr-loghead');
      if (plan.note) logLine('# ' + plan.note, 'jr-logdim');
      logLine('$ ' + plan.command, 'jr-cmdlog');
      setStatus('正在启动…', 'busy');
      let jobId;
      const jobTimeout = Number(st.host?.version) >= 2 ? 0 : 600000;
      try { jobId = await adapter.startJob(plan.command, { cwd: plan.cwd, timeoutMs: jobTimeout }); }
      catch (e) {
        logLine(`启动失败：${e?.message || e}`, 'jr-logerror');
        setStatus('启动失败：' + (e?.message || e), 'error'); return;
      }
      const job = { id: jobId, name: plan.name, stopped: false };
      st.job = job; updateButtons(); setStatus(`运行中 · ${plan.name}${plan.description ? ' · ' + plan.description : ''}`, 'busy');
      let lastErr = '';
      for (;;) {
        if (st.disposed || st.job !== job) break;
        let r;
        try { r = await adapter.pollJob(jobId); }
        catch (e) {
          if (st.job === job) { st.job = null; updateButtons(); lastErr = e?.message || String(e); }
          break;
        }
        if (st.job !== job) break;
        if (r.out) appendChunk(r.out, false);
        if (r.err) appendChunk(r.err, true);
        if (r.done) {
          st.job = null; updateButtons();
          const code = r.code ?? -1;
          if (job.stopped) { logLine('进程已停止。', 'jr-logdim'); setStatus('已停止', 'warn'); }
          else if (r.timedOut) { logLine('进程超时已终止。', 'jr-logerror'); setStatus('运行超时', 'error'); }
          else if (code !== 0) { logLine(`进程退出，退出码 ${code}`, 'jr-logerror'); setStatus(`进程退出 · 退出码 ${code}`, 'error'); }
          else { logLine('进程退出，退出码 0', 'jr-logdim'); setStatus('运行结束（退出码 0）', 'ok'); }
          break;
        }
        await sleep(140);
      }
      if (lastErr) { logLine(`连接中断：${lastErr}`, 'jr-logerror'); setStatus('连接中断：' + lastErr, 'error'); }
    }
    function stopRun() {
      const job = st.job;
      if (!job) return;
      job.stopped = true; setStatus('正在停止…', 'busy');
      hostfs.adapter().cancelJob(job.id).catch(e => setStatus('停止失败：' + (e?.message || e), 'error'));
    }

    pathInput.value = args?.path || args?.root || '';
    loadBtn.addEventListener('click', () => { void loadProject(pathInput.value).catch(e => setStatus(String(e?.message || e), 'error')); });
    pathInput.addEventListener('keydown', e => { if (e.key === 'Enter') void loadProject(pathInput.value).catch(() => { }); });
    recentSel.addEventListener('change', () => {
      if (recentSel.value) { pathInput.value = recentSel.value; void loadProject(recentSel.value).catch(() => { }); }
    });
    refreshBtn.addEventListener('click', () => { void refreshEnvironment().catch(e => setStatus('扫描失败：' + (e?.message || e), 'error')); });
    jdkSel.addEventListener('change', () => { st.jdkHome = jdkSel.value; settings.set(SET_JDK, st.jdkHome); renderEnv(); updatePlan(); });
    nodeSel.addEventListener('change', () => { st.nodePath = nodeSel.value; settings.set(SET_NODE, st.nodePath); renderEnv(); updatePlan(); });
    runBtn.addEventListener('click', () => { void startRun().catch(e => { setStatus('运行失败：' + (e?.message || e), 'error'); }); });
    stopBtn.addEventListener('click', stopRun);
    clearBtn.addEventListener('click', () => { clear(consoleBox); });

    renderEnv(); renderRecent(); renderProject(); renderConfigs(); updatePlan(); updateButtons();
    void refreshEnvironment().catch(e => setStatus('扫描失败：' + (e?.message || e), 'error'));

    return {
      destroy() {
        st.disposed = true;
        if (st.job) { try { hostfs.adapter().cancelJob(st.job.id).catch(() => { }); } catch { /* ignore */ } st.job = null; }
      },
    };
  },
};
