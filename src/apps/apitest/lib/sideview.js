/* 接口调试台：左侧面板（集合树 / 环境变量 / 历史）与集合、环境操作 */
import { el } from '../../../system/sdk/dom.js';
import { icon } from '../../../system/sdk/icons.js';
import { modal } from '../../../system/sdk/modal.js';
import { settings } from '../../../system/sdk/settings.js';
import { clone, hhmmss } from './model.js';
import { statusClass } from './resp.js';
import { kvEditor } from './reqview.js';

export function createSideView(deps, els) {
  const { session, host, uid, dirty } = deps;
  const ui = session.ui;
  const { treeBox, envSel, envVarsBox, histBox } = els;

  function renderTree() {
    treeBox.innerHTML = '';
    for (const c of session.data.collections) {
      const open = ui.openColls.has(c.id);
      const head = el('div', { class: 'api-treenode api-collhead' },
        el('span', { class: 'api-twist', html: icon(open ? 'chev-d' : 'chev-r', 11), onclick: () => { open ? ui.openColls.delete(c.id) : ui.openColls.add(c.id); renderTree(); } }),
        el('span', { class: 'api-treelabel grow', text: c.name, onclick: () => { ui.openColls.add(c.id); renderTree(); } }),
        el('button', { class: 'api-icon-btn', html: icon('plus', 11), title: '在此集合新建请求', onclick: () => addRequest(c) }),
        el('button', { class: 'api-icon-btn', html: icon('pencil', 11), title: '重命名集合', onclick: async () => { const n = await modal.prompt({ title: '重命名集合', label: '名称', value: c.name }); if (n) { c.name = n; dirty(); renderTree(); } } }),
        el('button', { class: 'api-icon-btn', html: icon('trash', 11), title: '删除集合', onclick: async () => { if (await modal.confirm({ title: '删除集合', message: `删除「${c.name}」及其 ${c.requests.length} 个请求？`, danger: true })) { session.data.collections = session.data.collections.filter(x => x !== c); if (c.requests.some(r => r === session.cur)) openRequest(null); dirty(); renderTree(); } } }),
      );
      treeBox.append(head);
      if (open) for (const r of c.requests) {
        treeBox.append(el('div', { class: 'api-treenode api-req' + (r === session.cur ? ' on' : '') },
          el('span', { class: `api-mtag api-m-${r.method.toLowerCase()}`, text: r.method }),
          el('span', { class: 'api-treelabel grow', text: r.name, onclick: () => openRequest(r.id) }),
          el('button', { class: 'api-icon-btn', html: icon('copy', 11), title: '复制请求', onclick: () => { const dup = { ...clone(r), id: uid('q'), name: r.name + ' 副本' }; c.requests.push(dup); dirty(); renderTree(); openRequest(dup.id); } }),
          el('button', { class: 'api-icon-btn', html: icon('x', 11), title: '删除请求', onclick: () => { c.requests = c.requests.filter(x => x !== r); if (r === session.cur) openRequest(null); dirty(); renderTree(); } }),
        ));
      }
    }
  }

  function renderEnvSel() {
    envSel.innerHTML = '';
    envSel.append(el('option', { value: '', text: '（无环境）' }));
    for (const e of session.data.envs) envSel.append(el('option', { value: e.id, text: e.name, selected: e.id === session.curEnvId }));
    envSel.value = session.curEnvId ?? '';
  }
  envSel.onchange = () => {
    session.curEnvId = envSel.value || null;
    settings.set('apitest.env', session.curEnvId);
    renderEnvVars();
    host.renderResp();
  };

  function renderEnvVars() {
    envVarsBox.innerHTML = '';
    const env = session.curEnv();
    if (!env) { envVarsBox.append(el('div', { class: 'hint', text: '选择一个环境后可编辑 {{变量}}；变量在 URL/Params/Headers/Body/Auth 中以 {{名称}} 引用。' })); return; }
    kvEditor(envVarsBox, env.vars, (struct) => { dirty(); if (struct) renderEnvVars(); });
  }

  function renderHistory() {
    histBox.innerHTML = '';
    if (!session.history.length) { histBox.append(el('div', { class: 'hint', text: '（发送请求后自动记录）' })); return; }
    for (const h of session.history) {
      histBox.append(el('div', {
        class: 'api-histrow', title: `${h.ms} ms · 点击回填到编辑器`,
        onclick: () => {
          const found = h.reqId ? session.findReq(h.reqId) : null;
          if (found) openRequest(h.reqId);
          else { session.cur = clone(h.snapshot || session.newRequest()); host.renderEditor(); }
        },
      },
      el('span', { class: 'api-hist-time mono', text: hhmmss(h.at) }),
      el('span', { class: `api-mtag api-m-${String(h.method).toLowerCase()}`, text: h.method }),
      el('span', { class: `api-pill api-st-${h.status ? statusClass(h.status) : 'err'}`, text: h.status ? String(h.status) : '×' }),
      el('span', { class: 'api-hist-url grow mono', text: h.shown }),
      el('span', { class: 'api-hist-ms', text: h.ms >= 0 ? `${h.ms}ms` : '--' }),
      ));
    }
  }

  /* ---------------- 集合 / 环境 操作 ---------------- */
  async function addCollection() {
    const name = await modal.prompt({ title: '新建集合', label: '集合名称', value: '新建集合' });
    if (!name) return;
    const c = { id: uid('c'), name, requests: [] };
    session.data.collections.push(c);
    ui.openColls.add(c.id);
    const r = session.newRequest('GET 请求');
    c.requests.push(r);
    dirty();
    renderTree();
    openRequest(r.id);
  }
  function addRequest(coll) {
    const c = coll || session.data.collections.find(x => x.requests.some(r => r === session.cur)) || session.data.collections[0];
    if (!c) { addCollection(); return; }
    const r = session.newRequest();
    c.requests.push(r);
    ui.openColls.add(c.id);
    dirty();
    renderTree();
    openRequest(r.id);
  }
  function openRequest(id) {
    session.select(id);
    renderTree();
    host.renderEditor();
  }

  async function addEnv() {
    const name = await modal.prompt({ title: '新建环境', label: '环境名称', value: '新环境' });
    if (!name) return;
    const e = { id: uid('e'), name, vars: [{ k: 'baseUrl', v: 'http://localhost:8000', on: true }] };
    session.data.envs.push(e);
    session.curEnvId = e.id;
    settings.set('apitest.env', session.curEnvId);
    dirty();
    renderEnvSel(); renderEnvVars();
  }
  async function renameEnv() {
    const e = session.curEnv();
    if (!e) { modal.alert({ title: '提示', message: '请先选择一个环境。' }); return; }
    const name = await modal.prompt({ title: '重命名环境', label: '名称', value: e.name });
    if (name) { e.name = name; dirty(); renderEnvSel(); }
  }
  async function deleteEnv() {
    const e = session.curEnv();
    if (!e) return;
    if (!await modal.confirm({ title: '删除环境', message: `删除环境「${e.name}」及其全部变量？`, danger: true })) return;
    session.data.envs = session.data.envs.filter(x => x !== e);
    session.curEnvId = session.data.envs[0]?.id ?? null;
    settings.set('apitest.env', session.curEnvId);
    dirty();
    renderEnvSel(); renderEnvVars();
  }

  async function clearHistory() {
    if (!session.history.length) return;
    if (await modal.confirm({ title: '清空历史', message: `删除全部 ${session.history.length} 条历史记录？`, danger: true })) {
      session.clearHistory();
      dirty();
      renderHistory();
    }
  }

  return {
    renderTree, renderEnvSel, renderEnvVars, renderHistory,
    addCollection, addRequest, openRequest, addEnv, renameEnv, deleteEnv, clearHistory,
  };
}
