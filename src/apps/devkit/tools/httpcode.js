/* 开发者工具箱：Http 请求代码（六语言片段生成） */
import { el, inp, ta, row, btn, hint, copy, seg } from '../ui.js';
import { genSnippets } from '../lib/g2_http.js';

export default {
  id: 'httpcode',
  name: 'Http请求代码',
  setup(box) {
    const methodSel = seg([['GET', 'GET'], ['POST', 'POST'], ['PUT', 'PUT'], ['PATCH', 'PATCH'], ['DELETE', 'DELETE'], ['HEAD', 'HEAD']], 'POST');
    const urlIn = inp({ placeholder: 'https://api.example.com/users', class: 'mono grow' });
    const headersIn = ta('请求头，每行一条 Key: Value，例如：\nAuthorization: Bearer token123', 'one');
    const bodyIn = ta('请求体（可选）', 'one');
    const ctIn = inp({ placeholder: 'Content-Type', value: 'application/json', class: 'mono', style: { width: '220px' } });
    const outPre = el('pre', { class: 'dev-out-pre', text: '' });
    const langSeg = seg([['curl', 'cURL'], ['fetch', 'JS fetch'], ['xhr', 'XHR'], ['python', 'Python'], ['java', 'Java'], ['go', 'Go']], 'curl', v => render());

    const render = () => {
      const headers = {};
      for (const line of headersIn.value.split('\n')) {
        const idx = line.indexOf(':');
        if (idx > 0) headers[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
      }
      const sn = genSnippets({ method: methodSel.value, url: urlIn.value, headers, body: bodyIn.value, contentType: ctIn.value });
      outPre.textContent = sn[langSeg.value] || '';
    };

    box.append(
      hint('HTTP 请求代码生成 · cURL / fetch / XHR / Python / Java / Go'),
      row(el('span', { class: 'hint', text: '方法' }), methodSel.el, urlIn),
      row(headersIn),
      row(bodyIn, el('span', { class: 'hint', text: 'CT' }), ctIn),
      row(langSeg.el, btn('生成', true, render), btn('复制', false, () => copy(outPre.textContent))),
      outPre,
    );
    urlIn.value = 'https://api.example.com/users';
    headersIn.value = 'Authorization: Bearer token123';
    bodyIn.value = '{"name": "nova"}';
    render();
  },
};