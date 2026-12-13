/* 接口调试台：响应面板（正文 / Headers / cURL 等价 / JSON 树 / 文本过滤高亮）
 * 只读响应视图模型（lib/runner.js 产出）与 ui.error，不参与发送。
 */
import { el, debounce, joinPath, dirname } from '../../../system/sdk/dom.js';
import { vfs } from '../../../system/sdk/fs.js';
import { icon } from '../../../system/sdk/icons.js';
import { modal } from '../../../system/sdk/modal.js';
import { TEXT_LINE_MAX, stamp } from './model.js';
import { toCurl } from './exporters.js';
import { formatBytes, statusClass, buildJsonTree } from './resp.js';
import { ic } from './ui.js';

const RESP_TABS = [['body', '正文'], ['headers', 'Headers'], ['curl', 'cURL 等价']];

export function createRespView(deps, els) {
  const { session, DIR, copyText, notify, getResp, onCurlRetry } = deps;
  const ui = session.ui;
  const { respStat, respTabs, respBody } = els;

  function render() {
    respTabs.innerHTML = '';
    for (const [id, label] of RESP_TABS) {
      respTabs.append(el('button', { class: 'api-tab' + (ui.respTab === id ? ' on' : ''), text: label, onclick: () => { ui.respTab = id; render(); } }));
    }
    respStat.innerHTML = '';
    respBody.innerHTML = '';
    if (ui.error) {
      respStat.append(el('span', { class: 'api-pill api-st-err', text: '失败' }));
      const box = el('div', { class: 'api-errbox' }, el('div', { text: ui.error.title }), el('div', { class: 'hint', text: ui.error.detail }));
      if (ui.error.curl) {
        box.append(el('button', {
          class: 'btn', html: ic('terminal-sm') + '<span>改用本机 curl 重试</span>',
          onclick: () => onCurlRetry(),
        }));
      }
      respBody.append(box);
      return;
    }
    const r = getResp();
    if (!r) { respStat.append(el('span', { class: 'hint', text: '尚未发送请求' })); respBody.append(el('div', { class: 'hint', text: '选择左侧请求，填好 URL 后点击「发送」。「{{变量}}」会按当前环境替换。' })); return; }
    if (r.aborted) {
      respStat.append(el('span', { class: 'api-pill api-st-err', text: r.timeout ? '超时已中止' : '已中止' }),
        el('span', { class: 'hint', text: `耗时 ${r.ms} ms · 超过设定超时会被自动中止（在「设置」页调整）` }));
      return;
    }
    respStat.append(...[
      el('span', { class: `api-pill api-st-${statusClass(r.status)}`, text: `${r.status}${r.statusText ? ' ' + r.statusText : ''}` }),
      el('span', { class: 'api-plain', text: `${r.ms} ms` }),
      el('span', { class: 'api-plain', text: formatBytes(r.size ?? (r.bodyText ? r.bodyText.length : 0)) }),
      r.via === 'curl' ? el('span', { class: 'api-plain', text: '经本机 curl' }) : null,
      r.truncated ? el('span', { class: 'api-pill api-st-client', text: `超过 1MB，已截断（实际 ${formatBytes(r.fullSize)}）` }) : null,
    ].filter(Boolean));
    if (r.note) respBody.append(el('div', { class: 'hint api-resp-note', text: r.note }));
    if (ui.respTab === 'headers') renderRespHeaders(r);
    else if (ui.respTab === 'curl') renderRespCurl(r);
    else renderRespBody(r);
  }

  function renderRespHeaders(r) {
    const table = el('div', { class: 'api-scroll' });
    for (const [k, v] of r.headers) {
      table.append(el('div', { class: 'api-hrow' },
        el('span', { class: 'api-hkey mono', text: k }),
        el('span', { class: 'api-hval mono grow', text: v }),
      ));
    }
    respBody.append(
      el('div', { class: 'row api-hdrbar' },
        el('span', { class: 'hint', text: `${r.headers.length} 个响应头` }),
        el('span', { class: 'spacer' }),
        el('button', { class: 'api-icon-btn', html: icon('copy', 12), title: '复制全部', onclick: () => copyText(r.headers.map(([k, v]) => `${k}: ${v}`).join('\n'), '响应头') }),
      ),
      table,
    );
  }

  function renderRespCurl(r) {
    const opts = { redact: ui.redact, auth: session.cur.auth };
    const text = toCurl(r.request || { method: 'GET', url: '', headers: [], body: null }, opts);
    respBody.append(
      el('div', { class: 'row api-hdrbar' },
        el('label', { class: 'hint row' }, el('input', { type: 'checkbox', checked: ui.redact, onchange: (e) => { ui.redact = e.target.checked; render(); } }), el('span', { text: '密钥用占位符' })),
        el('span', { class: 'spacer' }),
        el('button', { class: 'api-icon-btn', html: icon('copy', 12), title: '复制命令', onclick: () => copyText(text, 'cURL 命令') }),
      ),
      el('pre', { class: 'api-pre mono', text }),
    );
  }

  function renderRespBody(r) {
    if (r.kind === 'json') { renderJsonView(r); return; }
    if (r.kind === 'image' && r.dataUrl) {
      respBody.append(el('div', { class: 'api-imgwrap' }, el('img', { class: 'api-img', src: r.dataUrl, alt: '响应图片' })));
      return;
    }
    if (r.kind === 'binary') {
      respBody.append(
        el('div', { class: 'row' },
          el('span', { class: 'hint', text: `二进制内容 · ${r.ct || '未知类型'} · ${formatBytes(r.size)}` }),
          el('span', { class: 'spacer' }),
          el('button', { class: 'btn', html: ic('save') + '<span>保存到文件</span>', onclick: () => saveRespToFile(r) }),
        ),
      );
      if (r.truncated) respBody.append(el('div', { class: 'hint', text: '文件较大，VFS 中仅保留前 1MB。' }));
      return;
    }
    renderTextView(r);
  }

  function saveRespToFile(r) {
    const def = joinPath(DIR, `响应-${stamp()}.bin`);
    modal.prompt({ title: '保存到文件', label: 'VFS 路径', value: def }).then(async (p) => {
      if (!p) return;
      try {
        await vfs.ensureDir(dirname(p));
        await vfs.write(p, r.dataUrl || `data:${encodeURIComponent(r.ct || 'application/octet-stream')},${encodeURIComponent(r.bodyText || '')}`, { mime: r.ct || 'application/octet-stream' });
        notify('已保存', p);
      } catch (e) { notify('保存失败', String(e?.message || e)); }
    });
  }

  /* 文本视图：按行渲染 + 过滤框命中高亮 */
  function renderTextView(r) {
    const filter = el('input', { class: 'input api-filter mono', placeholder: '过滤 / 定位文本…' });
    const pre = el('pre', { class: 'api-pre mono api-textview' });
    const paint = () => {
      pre.innerHTML = '';
      const q = filter.value;
      const lines = String(r.bodyText ?? '').split('\n');
      const over = lines.length > TEXT_LINE_MAX;
      const shown = over ? lines.slice(0, TEXT_LINE_MAX) : lines;
      shown.forEach((line, i) => {
        const row = el('div', { class: 'api-lrow' }, el('span', { class: 'api-lineno', text: String(i + 1) }));
        if (!q) row.append(el('span', { text: line }));
        else {
          const low = line.toLowerCase(), ql = q.toLowerCase();
          let pos = 0, at;
          while ((at = low.indexOf(ql, pos)) >= 0) {
            if (at > pos) row.append(el('span', { text: line.slice(pos, at) }));
            row.append(el('mark', { class: 'api-hit', text: line.slice(at, at + q.length) }));
            pos = at + q.length;
          }
          if (pos < line.length) row.append(el('span', { text: line.slice(pos) }));
        }
        if (!q || row.querySelectorAll('.api-hit').length) pre.append(row);
      });
      if (over) pre.append(el('div', { class: 'hint', text: `行数超过 ${TEXT_LINE_MAX}，已截断显示（复制不受影响，可切到 cURL/原始文本）` }));
    };
    filter.addEventListener('input', debounce(paint, 150));
    respBody.append(
      el('div', { class: 'row api-hdrbar' }, filter,
        el('button', { class: 'api-icon-btn', html: icon('copy', 12), title: '复制正文', onclick: () => copyText(String(r.bodyText ?? ''), '响应正文') }),
      ),
    );
    paint();
    respBody.append(pre);
  }

  /* JSON 树视图 */
  function renderJsonView(r) {
    let parsed;
    try { parsed = JSON.parse(String(r.bodyText ?? '')); } catch {
      renderTextView({ ...r, kind: 'text', bodyText: r.bodyText, note: 'JSON 解析失败，按文本显示' });
      return;
    }
    const root_ = buildJsonTree(parsed);
    ui.jtExpanded.clear();
    (function seed(n, d) { if (d <= 1) { ui.jtExpanded.add(n.path ?? ''); for (const c of n.children) seed(c, d + 1); } })(root_, 0);
    const box = el('div', { class: 'api-jt mono' });
    const copyNode = (n) => {
      const val = n.type === 'prim' ? n.preview : (n.type === 'arr' ? '[…]' : '{…}');
      copyText(`${n.path || '(根)'} = ${val}`, '节点路径与值');
    };
    const rowOf = (n, isKey) => {
      const expandable = n.children.length > 0 || n.more;
      const open = ui.jtExpanded.has(n.path ?? '');
      const row = el('div', { class: 'api-jtrow' },
        el('span', {
          class: 'api-twist',
          html: expandable ? icon(open ? 'chev-d' : 'chev-r', 11) : '',
          onclick: () => { if (!expandable) return; const p = n.path ?? ''; ui.jtExpanded.has(p) ? ui.jtExpanded.delete(p) : ui.jtExpanded.add(p); box.innerHTML = ''; box.append(renderNode(root_, true)); },
        }),
        isKey && n.key != null ? el('span', { class: 'api-jtkey', text: n.key }) : null,
        isKey && n.key != null ? el('span', { class: 'api-jtcolon', text: ': ' }) : null,
        n.type === 'prim'
          ? el('span', { class: `api-jtv api-jtv-${n.primType}`, text: n.preview })
          : el('span', { class: 'api-jtv', text: open ? (n.type === 'arr' ? '[' : '{') : n.preview }),
        !open && expandable && n.countLabel ? el('span', { class: 'hint api-jthint', text: ' ' + n.countLabel }) : null,
        el('button', { class: 'api-icon-btn api-jtcopy', html: icon('copy', 11), title: '复制该节点路径与值', onclick: () => copyNode(n) }),
      );
      if (n.truncated && n.more) row.append(el('span', { class: 'hint', text: ' ' + n.more.preview }));
      return row;
    };
    const renderNode = (n, isRoot) => {
      const wrap = el('div', { class: isRoot ? 'api-jtnode' : 'api-jtnode api-jtchild' });
      wrap.append(rowOf(n, !isRoot));
      if (ui.jtExpanded.has(n.path ?? '')) {
        for (const c of n.children) wrap.append(renderNode(c, false));
        if (n.more && n.truncated) wrap.append(el('div', { class: 'api-jtrow api-jtmore', text: n.more.preview }));
        if (n.type === 'arr' || n.type === 'obj') wrap.append(el('div', { class: 'api-jtrow api-jtclose', text: n.type === 'arr' ? ']' : '}' }));
      }
      return wrap;
    };
    box.append(renderNode(root_, true));
    respBody.append(
      el('div', { class: 'row api-hdrbar' },
        el('span', { class: 'hint', text: '点击三角展开/收起；点击复制图标取节点路径与值' }),
        el('span', { class: 'spacer' }),
        el('button', { class: 'api-icon-btn', html: icon('copy', 12), title: '复制原始 JSON', onclick: () => copyText(String(r.bodyText ?? ''), 'JSON 原文') }),
      ),
      box,
    );
  }

  return { render };
}
