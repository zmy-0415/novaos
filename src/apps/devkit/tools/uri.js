/* 开发者工具箱：Uri 解析（URL 拆解 + 重建） */
import { el, ta, inp, row, btn, hint, copy } from '../ui.js';
import { parseUri, buildUri } from '../lib/g1_uri.js';

export default {
  id: 'uri',
  name: 'Uri解析',
  setup(box) {
    const urlIn = inp({ placeholder: 'https://user:pass@example.com:8080/a/b?x=1&y=中文#top', class: 'mono grow' });
    const table = el('div', { class: 'dev-scroll' });
    const msg = el('div', { class: 'hint', text: '' });

    const render = () => {
      table.textContent = '';
      const r = parseUri(urlIn.value, { decode: true });
      if (!r.ok) { msg.textContent = '⚠ ' + r.error; msg.className = 'hint err'; return; }
      msg.textContent = '✓ 解析成功（query 参数已解码）'; msg.className = 'hint ok';
      const rows = [
        ['完整 URL', r.href], ['scheme', r.scheme], ['host', r.host],
        ['hostname', r.hostname], ['port', r.port || '(默认)'],
        ['username', r.username || '(无)'], ['password', r.password ? '••••' : '(无)'],
        ['pathname', r.pathname], ['search', r.search || '(无)'], ['hash', r.hash || '(无)'],
      ];
      const tbl = el('table', { class: 'dev-table' });
      for (const [k, v] of rows) {
        tbl.append(el('tr', {}, el('td', { class: 'hint', text: k }), el('td', { class: 'mono', text: String(v) })));
      }
      table.append(tbl);
      if (r.params.length) {
        const pt = el('table', { class: 'dev-table' });
        pt.append(el('tr', {}, el('th', { text: '参数' }), el('th', { text: '值' })));
        for (const p of r.params) pt.append(el('tr', {}, el('td', { class: 'mono', text: p.name }), el('td', { class: 'mono', text: p.value })));
        table.append(el('div', { class: 'hint', text: 'Query 参数' }), pt);
      }
    };

    box.append(
      hint('URL 解析 · scheme/host/port/path/query/hash 拆解（WHATWG URL）'),
      row(urlIn, btn('解析', true, render), btn('复制 URL', false, () => copy(urlIn.value))),
      table,
      msg,
    );
    urlIn.value = 'https://api.novaos.dev/v1/users?page=2&size=10&tag=%E4%B8%AD%E6%96%87#list';
    render();
  },
};