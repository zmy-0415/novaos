import ai from './ai.js';
/* NovaOS 应用：数据库工作台
 * 连接配置保存在 /system/database.json（不写密码）；密码仅放 sessionStorage。
 * SQL 执行走宿主 /host/db：SQLite 用 Node 内置 sqlite，其他数据库走 JDBC。
 */
import { el } from '../../system/sdk/dom.js';
import { vfs } from '../../system/sdk/fs.js';
import { hostfs } from '../../system/sdk/hostfs.js';
import { settings } from '../../system/sdk/settings.js';
import { useStyle } from '../../system/sdk/style.js';
import {
  ENGINES, engineLabel, defaultPort, isSqlite, splitSqlStatements, listTablesSql,
  toCSV, toTSV, toJSON, cellText, validateProfile, defaultQuery,
} from './lib/sql.js';

useStyle(import.meta.url);

const STORE = '/system/database.json';
const PW_PREFIX = 'nova.database.password.';
const LAST_KEY = 'database.last';
const SAVE_TIMEOUT = 15000;
const FIELD_DEFS = [
  ['name', '名称', 'text'], ['engine', '引擎', 'engine'], ['file', 'SQLite 文件', 'file'],
  ['host', '主机', 'text'], ['port', '端口', 'number'], ['database', '数据库', 'text'],
  ['user', '用户名', 'text'], ['password', '密码', 'password'], ['driverJar', 'JDBC 驱动 jar（可选）', 'text'],
];

function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
function pwKey(id) { return PW_PREFIX + id; }
function b64Text(text) { return 'data:text/plain;charset=utf-8,' + encodeURIComponent(text); }
function downloadText(filename, text) {
  const a = document.createElement('a');
  a.href = b64Text(text); a.download = filename;
  document.body.append(a); a.click(); a.remove();
}

export default {
  ai,
  id: 'database',
  title: '数据库工作台',
  width: 1180, height: 760, resizable: true,

  setup(ctx) {
    const { win } = ctx;
    win.body.classList.add('app-database');

    const st = {
      host: null, profiles: [], activeId: '', connected: false, busy: false,
      editing: null, formError: '', results: [], activeResult: 0,
      drafts: {}, hostInfo: '', sequence: 0, disposed: false,
    };

    /* ---------------- DOM ---------------- */
    const root = el('div', { class: 'db-root' });
    const hostEl = el('span', { class: 'db-host', text: '检查宿主…' });
    const top = el('div', { class: 'db-top' },
      el('div', { class: 'db-brand' }, el('span', { class: 'db-dot' }), el('span', { text: '数据库工作台' })),
      el('span', { class: 'db-top-hint', text: 'SQLite · MySQL · PostgreSQL · SQL Server · Oracle · 达梦' }),
      hostEl);
    const newBtn = el('button', { class: 'db-btn db-primary', text: '+ 新建连接' });
    const connList = el('div', { class: 'db-list' });
    const side = el('aside', { class: 'db-side' }, newBtn, connList,
      el('div', { class: 'db-side-foot', text: '密码只保存在本次浏览器会话，不写入连接文件。' }));

    const connName = el('span', { class: 'db-conn-name', text: '未选择连接' });
    const connBadge = el('span', { class: 'db-badge', text: '—' });
    const stateBadge = el('span', { class: 'db-state-badge', text: '未连接' });
    const connectBtn = el('button', { class: 'db-btn', text: '连接' });
    const testBtn = el('button', { class: 'db-btn', text: '测试' });
    const editBtn = el('button', { class: 'db-btn', text: '编辑' });
    const deleteBtn = el('button', { class: 'db-btn db-danger-text', text: '删除' });
    const head = el('div', { class: 'db-head' }, connName, connBadge, stateBadge,
      el('span', { class: 'db-spacer' }), connectBtn, testBtn, editBtn, deleteBtn);

    /* 连接编辑表单 */
    const form = el('div', { class: 'db-form db-hidden' });
    const formTitle = el('div', { class: 'db-form-title' });
    const formGrid = el('div', { class: 'db-form-grid' });
    const inputs = {};
    for (const [key, label, type] of FIELD_DEFS) {
      let node;
      if (type === 'engine') {
        node = el('select', { class: 'db-input' });
        for (const e of ENGINES) node.appendChild(el('option', { value: e.id }, e.label));
      } else if (type === 'password') {
        node = el('input', { class: 'db-input', type: 'password', placeholder: '仅当前会话', autocomplete: 'off' });
      } else if (type === 'number') {
        node = el('input', { class: 'db-input', type: 'number', min: '1', max: '65535' });
      } else node = el('input', { class: 'db-input', type: 'text', spellcheck: 'false' });
      const wrap = el('label', { class: 'db-field', dataset: { field: key } }, el('span', { text: label }), node);
      inputs[key] = node; wrap._fieldKey = key;
      formGrid.appendChild(wrap);
    }
    const formHint = el('div', { class: 'db-form-hint' });
    const formError = el('div', { class: 'db-form-error' });
    const saveBtn = el('button', { class: 'db-btn db-primary', text: '保存' });
    const cancelBtn = el('button', { class: 'db-btn', text: '取消' });
    const formTestBtn = el('button', { class: 'db-btn', text: '测试连接' });
    const formActions = el('div', { class: 'db-form-actions' }, saveBtn, cancelBtn, formTestBtn, formError, formHint);
    form.append(formTitle, formGrid, formActions);

    const runBtn = el('button', { class: 'db-btn db-primary', text: '▶ 运行' });
    const tablesBtn = el('button', { class: 'db-btn', text: '列出表' });
    const clearBtn = el('button', { class: 'db-btn db-ghost', text: '清空 SQL' });
    const limitInput = el('input', { class: 'db-input db-limit', type: 'number', min: '1', max: '5000', value: '500', title: '最多返回行数' });
    const execBar = el('div', { class: 'db-exec-bar' }, runBtn, tablesBtn, clearBtn,
      el('span', { class: 'db-spacer' }), el('span', { class: 'db-dim', text: '行数上限' }), limitInput);
    const sqlEditor = el('textarea', { class: 'db-sql', spellcheck: 'false', placeholder: '在这里输入 SQL；Ctrl+Enter 运行，可选中部分 SQL 执行…' });
    const sqlWrap = el('div', { class: 'db-sql-wrap' }, execBar, sqlEditor);
    const resultInfo = el('span', { class: 'db-result-info', text: '尚未执行查询' });
    const copyBtn = el('button', { class: 'db-btn db-ghost', text: '复制 TSV' });
    const csvBtn = el('button', { class: 'db-btn db-ghost', text: '导出 CSV' });
    const jsonBtn = el('button', { class: 'db-btn db-ghost', text: '导出 JSON' });
    const resultBar = el('div', { class: 'db-result-bar' }, resultInfo, el('span', { class: 'db-spacer' }), copyBtn, csvBtn, jsonBtn);
    const resultTabs = el('div', { class: 'db-result-tabs' });
    const resultBox = el('div', { class: 'db-result' });
    const statusLine = el('div', { class: 'db-status', text: '就绪' });
    const main = el('section', { class: 'db-main' }, head, form, sqlWrap, resultBar, resultTabs, resultBox, statusLine);
    root.append(top, el('div', { class: 'db-body' }, side, main));
    win.body.appendChild(root);

    function setStatus(text, kind = '') { statusLine.textContent = text; statusLine.className = 'db-status ' + kind; }
    function activeProfile() { return st.profiles.find(p => p.id === st.activeId) || null; }
    function currentPassword(profile = activeProfile()) {
      try { return profile ? sessionStorage.getItem(pwKey(profile.id)) || '' : ''; } catch { return ''; }
    }
    function getDraft(profile) {
      if (!profile) return '';
      if (profile.id in st.drafts) return st.drafts[profile.id];
      return defaultQuery(profile.engine);
    }

    async function probeHost() {
      st.host = await hostfs.probe({ force: true });
      if (st.host) {
        st.hostInfo = `宿主在线 · v${st.host.version || '?'}`;
        hostEl.textContent = st.hostInfo;
        hostEl.className = 'db-host ok';
      } else {
        hostEl.textContent = '宿主未连接（请用 start.ps1 启动）';
        hostEl.className = 'db-host bad';
      }
      return !!st.host;
    }
    function ensureHost() {
      if (st.host) return true;
      setStatus('未连接宿主桥接：SQLite/JDBC 执行需要从 start.ps1 启动 NovaOS。', 'warn');
      return false;
    }
    async function persist() {
      try {
        await vfs.write(STORE, JSON.stringify({ version: 1, connections: st.profiles }, null, 2), { mime: 'application/json' });
      } catch (e) { setStatus('保存连接失败：' + (e?.message || e), 'error'); }
    }
    async function loadProfiles() {
      try { const d = JSON.parse(await vfs.read(STORE)); if (Array.isArray(d?.connections)) st.profiles = d.connections.filter(p => p && p.id); }
      catch { st.profiles = []; }
      if (!st.activeId) st.activeId = st.profiles.find(p => p.id === settings.get(LAST_KEY, ''))?.id || st.profiles[0]?.id || '';
    }
    function renderList() {
      clear(connList);
      if (!st.profiles.length) {
        connList.appendChild(el('div', { class: 'db-empty', text: '还没有连接。点击“新建连接”添加 SQLite 文件或 MySQL / PostgreSQL 服务器。' }));
        return;
      }
      for (const p of st.profiles) {
        const btn = el('button', { class: 'db-conn' + (p.id === st.activeId ? ' active' : '') },
          el('span', { class: 'db-conn-top' }, el('span', { class: 'db-conn-title', text: p.name || '(未命名)' }),
            el('span', { class: 'db-badge', text: engineLabel(p.engine) })),
          el('span', { class: 'db-conn-sub', text: isSqlite(p.engine) ? (p.file || '') : `${p.host || ''}:${p.port || defaultPort(p.engine)}/${p.database || ''}` }));
        btn.addEventListener('click', () => selectProfile(p.id));
        connList.appendChild(btn);
      }
    }
    function renderHead() {
      const p = activeProfile();
      connName.textContent = p ? p.name : '未选择连接';
      connBadge.textContent = p ? engineLabel(p.engine) : '—';
      stateBadge.textContent = st.connected ? '已连接' : '未连接';
      stateBadge.className = 'db-state-badge' + (st.connected ? ' on' : '');
      connectBtn.textContent = st.connected ? '断开' : '连接';
      const has = !!p;
      connectBtn.disabled = !has || !!st.editing; testBtn.disabled = !has || !!st.editing;
      editBtn.disabled = !has || !!st.editing; deleteBtn.disabled = !has || !!st.editing;
      runBtn.disabled = st.busy || !!st.editing; tablesBtn.disabled = st.busy || !!st.editing;
    }
    function setFieldVisible(key, visible) {
      for (const w of formGrid.children) if (w.dataset?.field === key) w.hidden = !visible;
    }
    function syncFormFields() {
      const engine = inputs.engine.value || 'sqlite';
      const sqlite = isSqlite(engine);
      setFieldVisible('file', sqlite);
      for (const k of ['host', 'port', 'database', 'user', 'password', 'driverJar']) setFieldVisible(k, !sqlite);
      formHint.textContent = sqlite
        ? 'SQLite 直接读写本机文件，可使用绝对路径；父目录会自动创建。密码不落盘。'
        : 'JDBC 驱动会自动在 ~/.m2 与 Gradle 缓存中查找；找不到时可在“驱动 jar”填绝对路径。密码不落盘。';
    }
    function openEditor(profile = null) {
      st.editing = profile ? { ...profile, password: currentPassword(profile) } : {
        id: '', name: '', engine: 'sqlite', file: '', host: '127.0.0.1',
        port: '', database: '', user: '', password: '', driverJar: '',
      };
      formTitle.textContent = profile ? `编辑连接 · ${profile.name}` : '新建连接';
      for (const [key] of FIELD_DEFS) inputs[key].value = st.editing[key] ?? '';
      inputs.port.value = st.editing.port || (st.editing.engine ? defaultPort(st.editing.engine) || '' : '');
      form.classList.remove('db-hidden');
      formError.textContent = ''; syncFormFields();
      renderHead();
    }
    function closeEditor() { st.editing = null; form.classList.add('db-hidden'); renderHead(); }
    function draftFromForm() {
      const d = { ...(st.editing || {}), engine: inputs.engine.value || 'sqlite' };
      for (const [key, , type] of FIELD_DEFS) d[key] = type === 'number' ? (inputs[key].value ? Number(inputs[key].value) : '') : inputs[key].value;
      return d;
    }
    function payloadFor(p, action, extra = {}) {
      const base = { engine: p.engine, action, timeoutMs: 30000, ...extra };
      if (isSqlite(p.engine)) base.file = p.file;
      else Object.assign(base, {
        host: p.host, port: Number(p.port) || defaultPort(p.engine), database: p.database,
        user: p.user || '', password: currentPassword(p), driverJar: p.driverJar || '',
      });
      return base;
    }
    function renderResult() {
      clear(resultTabs); clear(resultBox);
      if (!st.results.length) { resultInfo.textContent = '尚未执行查询'; return; }
      const results = st.results;
      const cur = results[Math.max(0, Math.min(st.activeResult, results.length - 1))] || results[results.length - 1];
      if (results.length > 1) {
        results.forEach((r, i) => {
          const b = el('button', { class: 'db-tab' + (i === st.activeResult ? ' active' : ''), text: `结果 ${i + 1}${r.result.columns?.length ? ` · ${r.result.rowCount} 行` : ' · 影响 ' + (r.result.updateCount ?? 0) + ' 行'}` });
          b.addEventListener('click', () => { st.activeResult = i; renderResult(); });
          resultTabs.appendChild(b);
        });
      }
      const r = cur?.result || {};
      if (r.error) { resultInfo.textContent = `第 ${cur.index + 1} 条失败`; resultBox.appendChild(el('div', { class: 'db-result-msg error', text: r.error })); return; }
      const cols = r.columns || [], rows = r.rows || [];
      resultInfo.textContent = `${cols.length ? `${rows.length} 行 · ${cols.length} 列` : `影响 ${r.updateCount ?? 0} 行`} · ${r.elapsedMs ?? 0} ms${r.truncated ? ' · 已截断' : ''}`;
      if (!cols.length) { resultBox.appendChild(el('div', { class: 'db-result-msg ok', text: `语句已执行，影响 ${r.updateCount ?? 0} 行。` })); return; }
      const table = el('table', { class: 'db-table' });
      const thead = el('thead'); const hr = el('tr');
      for (const c of cols) hr.appendChild(el('th', { title: c.type || '' }, c.name || '?'));
      thead.appendChild(hr); table.appendChild(thead);
      const tbody = el('tbody');
      for (const row of rows) {
        const tr = el('tr');
        for (let i = 0; i < cols.length; i++) {
          const v = row[i];
          tr.appendChild(el('td', { class: v == null ? 'null' : '', title: v == null ? '' : String(v) }, cellText(v)));
        }
        tbody.appendChild(tr);
      }
      table.appendChild(tbody); resultBox.appendChild(table);
    }
    function renderAll() {
      renderList(); renderHead(); renderResult();
      const p = activeProfile();
      if (p) {
        settings.set(LAST_KEY, p.id);
        if (!st.editing) sqlEditor.value = getDraft(p);
        sqlEditor.disabled = false;
      } else { sqlEditor.value = ''; sqlEditor.disabled = false; }
      if (!st.profiles.length) { connName.textContent = '未选择连接'; connBadge.textContent = '—'; }
    }
    function selectProfile(id) {
      if (st.activeId && activeProfile()) st.drafts[st.activeId] = sqlEditor.value;
      if (st.busy) { setStatus('正在执行查询，请稍候。', 'warn'); return; }
      st.activeId = id; st.connected = false; st.results = []; st.activeResult = 0;
      closeEditor(); renderAll();
      const p = activeProfile(); if (p) sqlEditor.value = getDraft(p);
      setStatus(p ? `已选择「${p.name}」，点击连接后运行 SQL。` : '就绪');
    }
    function newProfile() { st.drafts[''] = sqlEditor.value; openEditor(null); }
    function editProfile() { const p = activeProfile(); if (p) { st.drafts[p.id] = sqlEditor.value; openEditor(p); } }

    async function testConnection(p, usingForm = false) {
      if (!await probeHost()) return false;
      if (!p) return false;
      const payload = payloadFor(p, 'test');
      if (usingForm) { payload.password = inputs.password.value; payload.driverJar = inputs.driverJar.value; }
      try {
        const r = await hostfs.adapter().db(payload);
        if (!r?.ok) throw new Error(r?.error || '连接失败');
        const label = `${r.databaseProductName || engineLabel(p.engine)} ${r.databaseProductVersion || ''}`.trim();
        setStatus(`连接成功 · ${label}${r.elapsedMs ? ' · ' + r.elapsedMs + ' ms' : ''}`, 'ok');
        if (usingForm) formError.textContent = `✓ ${label}`;
        return true;
      } catch (e) {
        setStatus('连接失败：' + (e?.message || e), 'error');
        if (usingForm) formError.textContent = '✗ ' + (e?.message || e);
        return false;
      }
    }
    async function connect() {
      const p = activeProfile(); if (!p) return;
      if (st.connected) { st.connected = false; renderHead(); setStatus('已断开（连接配置仍保留）。'); return; }
      if (!ensureHost()) return;
      st.connected = false; stateBadge.textContent = '连接中…';
      const ok = await testConnection(p);
      if (ok) { st.connected = true; setStatus(`已连接「${p.name}」`, 'ok'); } else setStatus('连接失败，请检查配置或点击“编辑”。', 'error');
      renderHead();
    }
    function readQueryText() {
      let text = sqlEditor.value;
      try { if (sqlEditor.selectionStart !== sqlEditor.selectionEnd) text = text.slice(sqlEditor.selectionStart, sqlEditor.selectionEnd); } catch { /* ignore */ }
      return text;
    }
    async function runQuery() {
      if (st.busy) return;
      const p = activeProfile(); if (!p) { setStatus('请先选择或新建连接。', 'warn'); return; }
      if (st.editing) { setStatus('请先保存或取消连接编辑。', 'warn'); return; }
      const statements = splitSqlStatements(readQueryText());
      if (!statements.length) { setStatus('SQL 为空。', 'warn'); return; }
      if (!st.connected && !(await connect())) { if (!st.connected) return; }
      if (!ensureHost()) return;
      st.busy = true; renderHead(); setStatus(`执行中… ${statements.length} 条语句`, 'busy');
      const maxRows = Math.max(1, Math.min(5000, Number(limitInput.value) || 500));
      const col = []; let err = null;
      for (let i = 0; i < statements.length; i++) {
        let r;
        try { r = await hostfs.adapter().db(payloadFor(p, 'query', { sql: statements[i], maxRows })); }
        catch (e) { r = { ok: false, error: e?.message || String(e) }; }
        if (!r?.ok) { col.push({ index: i, statement: statements[i], result: { ok: false, error: r?.error || '执行失败' } }); err = `第 ${i + 1} 条：${r?.error || '执行失败'}`; break; }
        col.push({ index: i, statement: statements[i], result: r });
      }
      st.results = col; st.activeResult = col.length - 1;
      st.busy = false; renderHead(); renderResult();
      if (err) setStatus('执行失败 · ' + err, 'error');
      else { const last = col[col.length - 1]?.result; setStatus(`执行完成 · ${col.length} 条语句${last?.elapsedMs ? ' · ' + last.elapsedMs + ' ms' : ''}`, 'ok'); }
    }
    async function showTables() {
      const p = activeProfile(); if (!p) return;
      sqlEditor.value = listTablesSql(p.engine); st.drafts[p.id] = sqlEditor.value;
      await runQuery();
    }
    function activeResult() { return st.results[Math.max(0, Math.min(st.activeResult, st.results.length - 1))]?.result || null; }
    function exportResult(kind) {
      const r = activeResult();
      if (!r || !r.columns?.length) { setStatus('没有可导出的结果集。', 'warn'); return; }
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
      const name = `${(activeProfile()?.name || 'query').replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}-${stamp}.${kind}`;
      const text = kind === 'csv' ? toCSV(r.columns, r.rows) : kind === 'tsv' ? toTSV(r.columns, r.rows) : toJSON(r.columns, r.rows);
      downloadText(name, text); setStatus(`已导出 ${name}`, 'ok');
    }

    /* ---------------- 事件 ---------------- */
    newBtn.addEventListener('click', newProfile);
    connectBtn.addEventListener('click', () => { void connect().catch(e => setStatus(String(e?.message || e), 'error')); });
    testBtn.addEventListener('click', () => { const p = activeProfile(); if (p) void testConnection(p); });
    editBtn.addEventListener('click', editProfile);
    deleteBtn.addEventListener('click', () => {
      const p = activeProfile(); if (!p) return;
      if (typeof window.confirm === 'function' && !window.confirm(`删除连接「${p.name}」？`)) return;
      st.profiles = st.profiles.filter(x => x.id !== p.id);
      try { sessionStorage.removeItem(pwKey(p.id)); } catch { /* ignore */ }
      st.activeId = st.profiles[0]?.id || ''; st.connected = false; st.results = [];
      closeEditor(); void persist(); renderAll(); setStatus('连接已删除。');
    });
    inputs.engine.addEventListener('change', () => {
      if (st.editing) { st.editing.engine = inputs.engine.value; inputs.port.value = defaultPort(inputs.engine.value) || ''; }
      syncFormFields();
    });
    cancelBtn.addEventListener('click', () => { closeEditor(); const p = activeProfile(); if (p) sqlEditor.value = getDraft(p); });
    saveBtn.addEventListener('click', async () => {
      const draft = draftFromForm();
      const errors = validateProfile(draft);
      if (errors.length) { formError.textContent = '✗ ' + errors.join('；'); return; }
      const p = { ...draft, id: draft.id || 'db-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) };
      const existed = st.profiles.some(x => x.id === p.id);
      st.profiles = existed ? st.profiles.map(x => x.id === p.id ? p : x) : [...st.profiles, p];
      try { if (p.password) sessionStorage.setItem(pwKey(p.id), p.password); else sessionStorage.removeItem(pwKey(p.id)); } catch { /* ignore */ }
      delete p.password;
      st.activeId = p.id; st.connected = false; st.results = []; st.activeResult = 0; closeEditor();
      await persist(); await loadProfiles(); st.activeId = p.id;
      if (!(p.id in st.drafts)) st.drafts[p.id] = defaultQuery(p.engine);
      renderAll(); sqlEditor.value = getDraft(p); setStatus('连接已保存。', 'ok');
    });
    formTestBtn.addEventListener('click', async () => {
      const d = draftFromForm(); const errors = validateProfile(d);
      if (errors.length) { formError.textContent = '✗ ' + errors.join('；'); return; }
      formError.textContent = '正在测试…';
      const ok = await testConnection(d, true);
      if (ok) formError.textContent = '✓ 连接成功';
      else if (formError.textContent.startsWith('✓')) formError.textContent = '✗ 测试失败';
    });
    runBtn.addEventListener('click', () => { void runQuery().catch(e => { st.busy = false; renderHead(); setStatus('执行失败：' + (e?.message || e), 'error'); }); });
    tablesBtn.addEventListener('click', () => { void showTables().catch(e => setStatus(String(e?.message || e), 'error')); });
    clearBtn.addEventListener('click', () => { sqlEditor.value = ''; if (st.activeId) st.drafts[st.activeId] = ''; });
    sqlEditor.addEventListener('input', () => { if (st.activeId) st.drafts[st.activeId] = sqlEditor.value; });
    sqlEditor.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void runQuery().catch(() => { }); } });
    for (const [key, , type] of FIELD_DEFS) if (type !== 'engine') inputs[key].addEventListener('keydown', e => { if (e.key === 'Enter') saveBtn.click(); });
    copyBtn.addEventListener('click', async () => {
      const r = activeResult(); if (!r || !r.columns?.length) { setStatus('没有可复制的查询结果。', 'warn'); return; }
      try { await navigator.clipboard.writeText(toTSV(r.columns, r.rows)); setStatus('已复制 TSV 到剪贴板。', 'ok'); }
      catch (e) { setStatus('复制失败：' + (e?.message || e), 'error'); }
    });
    csvBtn.addEventListener('click', () => exportResult('csv'));
    jsonBtn.addEventListener('click', () => exportResult('json'));

    /* ---------------- 初始化 ---------------- */
    sqlEditor.value = '';
    void (async () => {
      await probeHost(); await loadProfiles();
      const last = settings.get(LAST_KEY, ''); if (st.profiles.some(p => p.id === last)) st.activeId = last;
      if (!st.profiles.some(p => p.id === st.activeId)) st.activeId = st.profiles[0]?.id || '';
      renderAll(); setStatus('就绪');
      if (st.activeId) { const p = activeProfile(); sqlEditor.value = getDraft(p); }
    })().catch(e => setStatus('初始化失败：' + (e?.message || e), 'error'));

    return {
      destroy() {
        st.disposed = true; st.sequence++;
        if (st.editing) closeEditor();
      },
    };
  },
};
