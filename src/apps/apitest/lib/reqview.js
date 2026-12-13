/* 接口调试台：请求编辑器（Params / Headers / Body / Auth / 设置 + 代码导出）
 * 只管渲染与输入回写；数据在 lib/session.js，发送前校验在 lib/assert.js。
 */
import { el } from '../../../system/sdk/dom.js';
import { icon } from '../../../system/sdk/icons.js';
import { modal } from '../../../system/sdk/modal.js';
import { DEFAULT_TIMEOUT, METHODS } from './model.js';
import { resolveRequest, resolvedForSend } from './assert.js';
import { toCurl, toFetch, toPython } from './exporters.js';
import { ic } from './ui.js';

const REQ_TABS = [['params', 'Params'], ['headers', 'Headers'], ['body', 'Body'], ['auth', 'Auth'], ['settings', '设置']];

/** 通用键值表编辑器；rebuild=true 时结构性变化才重渲染，避免输入丢焦点 */
export function kvEditor(container, list, afterChange) {
  container.innerHTML = '';
  list.forEach((item, i) => {
    const chk = el('input', { type: 'checkbox', checked: item.on !== false, onchange: (e) => { item.on = e.target.checked; afterChange(true); } });
    const kIn = el('input', { class: 'input api-k mono', value: item.k ?? '', placeholder: '键', spellcheck: 'false', oninput: (e) => { item.k = e.target.value; afterChange(false); } });
    const vIn = el('input', { class: 'input api-v mono', value: item.v ?? '', placeholder: '值', spellcheck: 'false', oninput: (e) => { item.v = e.target.value; afterChange(false); } });
    const del = el('button', { class: 'api-icon-btn', html: icon('x', 12), title: '删除该行', onclick: () => { list.splice(i, 1); afterChange(true); } });
    container.append(el('div', { class: 'api-kvrow' }, chk, kIn, vIn, del));
  });
  container.append(el('button', { class: 'btn api-addrow', html: ic('plus') + '<span>添加一行</span>', onclick: () => { list.push({ k: '', v: '', on: true }); afterChange(true); } }));
}

export function createReqView(deps, els) {
  const { session, host, dirty, copyText } = deps;
  const ui = session.ui;
  const { tabsBar, tabBody, methodSel, urlIn, bodyTa, authSel, warnBox } = els;

  function renderTabsBar() {
    const cur = session.cur;
    tabsBar.innerHTML = '';
    for (const [id, label] of REQ_TABS) {
      const count = id === 'params' ? (cur.params.filter(p => p.on !== false && String(p.k).trim()).length)
        : id === 'headers' ? (cur.headers.filter(p => p.on !== false && String(p.k).trim()).length) : 0;
      tabsBar.append(el('button', {
        class: 'api-tab' + (ui.reqTab === id ? ' on' : ''),
        text: label + (count ? ` (${count})` : ''),
        onclick: () => { ui.reqTab = id; renderTabsBar(); renderTabBody(); },
      }));
    }
  }

  function renderTabBody() {
    const cur = session.cur;
    tabBody.innerHTML = '';
    if (ui.reqTab === 'params') {
      kvEditor(tabBody, cur.params, (struct) => { dirty(); renderTabsBar(); if (struct) renderTabBody(); });
    } else if (ui.reqTab === 'headers') {
      kvEditor(tabBody, cur.headers, (struct) => { dirty(); renderTabsBar(); if (struct) renderTabBody(); });
    } else if (ui.reqTab === 'body') {
      const modeSel = el('select', { class: 'input api-bodysel' },
        ...['none', 'json', 'form', 'urlencoded', 'raw'].map(m => el('option', { value: m, text: { none: '无 body', json: 'JSON', form: 'form (multipart)', urlencoded: 'x-www-form-urlencoded', raw: '纯文本 raw' }[m], selected: cur.body.mode === m })));
      modeSel.onchange = () => { cur.body.mode = modeSel.value; dirty(); renderTabBody(); };
      bodyTa.value = cur.body.text ?? '';
      bodyTa.oninput = () => { cur.body.text = bodyTa.value; dirty(); };
      tabBody.append(el('div', { class: 'row' }, el('label', { class: 'hint', text: '类型' }), modeSel));
      if (cur.body.mode !== 'none') tabBody.append(bodyTa);
      if (cur.body.mode === 'form') tabBody.append(el('div', { class: 'hint', text: '注意：multipart 的 boundary 由浏览器自动生成，无法手工构造文件上传；此模式仅透传文本，建议改用 urlencoded。' }));
      if (cur.body.mode === 'urlencoded') tabBody.append(el('div', { class: 'hint', text: '每行一个 k=v（或用 & 分隔），发送前会自动 URL 编码。' }));
    } else if (ui.reqTab === 'auth') {
      const a = cur.auth;
      authSel.innerHTML = '';
      for (const [v, label] of [['none', '无'], ['bearer', 'Bearer Token'], ['basic', 'Basic Auth'], ['apikey', 'API Key']]) {
        authSel.append(el('option', { value: v, text: label, selected: a.type === v }));
      }
      authSel.onchange = () => { a.type = authSel.value; dirty(); renderTabBody(); };
      tabBody.append(el('div', { class: 'row' }, el('label', { class: 'hint', text: '类型' }), authSel));
      const field = (label, key, ph, type = 'text') => {
        const inp = el('input', { class: 'input grow mono', value: a[key] ?? '', placeholder: ph, type });
        inp.oninput = () => { a[key] = inp.value; dirty(); };
        return el('div', { class: 'field api-field' }, el('label', { text: label }), inp);
      };
      if (a.type === 'bearer') tabBody.append(field('Token', 'value', '访问令牌（放进 Authorization: Bearer …）'));
      else if (a.type === 'basic') tabBody.append(field('用户名', 'user', 'user'), field('密码', 'pass', 'password', 'password'));
      else if (a.type === 'apikey') {
        const inSel = el('select', { class: 'input' },
          el('option', { value: 'header', text: '放入 Header', selected: (a.in || 'header') === 'header' }),
          el('option', { value: 'query', text: '放入 Query', selected: a.in === 'query' }));
        inSel.onchange = () => { a.in = inSel.value; dirty(); };
        tabBody.append(
          field('Header / Query 名', 'key', 'X-API-Key'),
          field('值', 'value', '密钥值', 'password'),
          el('div', { class: 'row' }, el('label', { class: 'hint', text: '位置' }), inSel),
        );
      } else tabBody.append(el('div', { class: 'hint', text: '当前请求不带认证信息。' }));
    } else if (ui.reqTab === 'settings') {
      const toIn = el('input', { class: 'input mono', type: 'number', min: '0', step: '500', value: String(cur.opts?.timeoutMs ?? DEFAULT_TIMEOUT), style: { width: '120px' } });
      toIn.oninput = () => { cur.opts.timeoutMs = Math.max(0, Number(toIn.value) || 0); dirty(); };
      const followChk = el('input', { type: 'checkbox', checked: cur.opts?.follow !== false });
      followChk.onchange = () => { cur.opts.follow = followChk.checked; dirty(); };
      const redactChk = el('input', { type: 'checkbox', checked: ui.redact });
      redactChk.onchange = () => { ui.redact = redactChk.checked; host.renderResp(); };
      tabBody.append(
        el('div', { class: 'row' }, el('label', { class: 'hint', text: '超时（毫秒，0 为不限）' }), toIn),
        el('div', { class: 'row' }, followChk, el('span', { class: 'hint', text: '跟随重定向（浏览器 fetch 无法关闭，此项作用于本机 curl 兜底）' })),
        el('div', { class: 'row' }, redactChk, el('span', { class: 'hint', text: '导出与 cURL 片段中用占位符替换密钥类 Header' })),
        el('div', { class: 'api-side-title api-export-title', text: '代码导出（当前请求，已做变量替换）' }),
        renderExportBlock(),
      );
    }
  }

  function renderExportBlock() {
    const cur = session.cur;
    const box = el('div', { class: 'api-export' });
    const built = resolveRequest(cur, session.envVars());
    if (built.missing) { box.append(el('div', { class: 'hint', text: '存在未定义的环境变量，无法生成代码。' })); return box; }
    if (built.error) { box.append(el('div', { class: 'hint', text: built.error })); return box; }
    const { value } = resolvedForSend(cur, session.envVars());
    const opts = { redact: ui.redact, auth: { ...cur.auth, ...value.auth } };
    for (const [label, text] of [['curl', toCurl(built, opts)], ['fetch', toFetch(built, opts)], ['Python requests', toPython(built, opts)]]) {
      box.append(
        el('div', { class: 'api-export-head' },
          el('span', { class: 'hint', text: label }),
          el('span', { class: 'spacer' }),
          el('button', {
            class: 'api-icon-btn', html: icon('copy', 12), title: `复制 ${label} 片段`,
            onclick: () => copyText(text, label + ' 片段'),
          }),
        ),
        el('pre', { class: 'api-pre mono', text }),
      );
    }
    return box;
  }

  function renderMethodSel() {
    const cur = session.cur;
    methodSel.innerHTML = '';
    const list = [...METHODS];
    if (!list.includes(cur.method)) list.unshift(cur.method);
    for (const m of list) methodSel.append(el('option', { value: m, text: m, selected: m === cur.method }));
    methodSel.append(el('option', { value: '__custom', text: '自定义…' }));
  }
  methodSel.onchange = async () => {
    if (methodSel.value === '__custom') {
      const m = await modal.prompt({ title: '自定义方法', label: 'HTTP 方法', value: '', placeholder: '如 PURGE' });
      if (m) session.cur.method = m.trim().toUpperCase();
      renderMethodSel(); host.renderTree();
    } else session.cur.method = methodSel.value;
    dirty();
  };

  function renderWarn() {
    const has = ui.missing.length || ui.sendNote;
    warnBox.style.display = has ? '' : 'none';
    warnBox.innerHTML = '';
    if (ui.missing.length) warnBox.append(el('div', { class: 'api-miss', text: `缺少环境变量：${ui.missing.map(m => '{{' + m + '}}').join('、')}（已拦截发送）` }));
    if (ui.sendNote) warnBox.append(el('div', { class: 'hint', text: ui.sendNote }));
  }

  function renderEditor() {
    renderMethodSel();
    urlIn.value = session.cur.url ?? '';
    renderTabsBar();
    renderTabBody();
    renderWarn();
  }

  return { renderEditor, renderTabsBar, renderTabBody, renderMethodSel, renderExportBlock, renderWarn };
}
