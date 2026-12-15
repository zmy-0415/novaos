/* NovaOS 批量查找替换 —— 三页签的 DOM 装配与渲染片段
 * 纯逻辑：engine / diff / stats；结果口径与文案：report.js；命中明细：diffview.js。
 * 本文件只做控件、列表与交互；状态（state）与回调由 app.js 注入。
 */
import { el } from '../../../system/sdk/dom.js';
import { fmtBytes } from '../../../system/sdk/env.js';
import { openPath } from '../../../system/sdk/fileops.js';
import { icon } from '../../../system/sdk/icons.js';
import { DEFAULT_TODO_TAGS } from './engine.js';
import { aggregateByExt, topFiles, topDirs, HYGIENE_LABELS } from './stats.js';
import { selectedResults, todoChips, statsTotals, groupHygiene } from './report.js';
import { renderFileDetail } from './diffview.js';

const RENDER_HIT_CAP = 2000;    // 一次最多渲染 2000 条命中（超出提示截断）
const RENDER_FILE_CAP = 500;    // 结果列表最多渲染 500 个文件

/** 复选框（标签 + 方框）：{ wrap, box, value } */
function mkSwitch(label, checked) {
  const box = el('input', { type: 'checkbox', class: 'co-check' });
  box.checked = !!checked;
  const wrap = el('label', { class: 'co-check-label' }, box, el('span', { text: label }));
  return { wrap, box, get value() { return box.checked; } };
}

/** 顶部扫描范围栏（根目录 / 包含 / 排除 / 上限 / 开关 + 宿主目录提示） */
export function createScopeBar({ savedScope = {}, state, defaultExcludes, onPick }) {
  const rootInp = el('input', { class: 'input mono co-grow', value: state.scope.root, placeholder: '扫描根目录，如 /home 或 /mnt/项目', spellcheck: false });
  const incInp = el('input', { class: 'input mono co-grow', value: savedScope.includes ?? '', placeholder: '*.js,*.ts,*.vue（留空 = 全部文本文件）', spellcheck: false });
  const excInp = el('input', { class: 'input mono co-grow', value: savedScope.excludes ?? defaultExcludes, placeholder: 'node_modules/**,*.min.js', spellcheck: false });
  const kbInp = el('input', { class: 'input co-num', type: 'number', min: '1', max: '4096', value: String(state.maxFileKB) });
  const cntInp = el('input', { class: 'input co-num', type: 'number', min: '1', max: '100000', value: String(state.maxFiles) });
  const hiddenSw = mkSwitch('包含隐藏文件', state.scope.includeHidden);
  const binSw = mkSwitch('跳过二进制', state.scope.skipBinary !== false);
  const hostHint = el('div', { class: 'hint co-host-hint', html: `${icon('alert', 12)} 挂载的本机目录走网络桥接，读写慢且量大：扫描将串行并每 50 个文件让出一帧，请缩小范围。`, style: { display: 'none' } });
  const root = el('div', { class: 'co-scope' },
    el('div', { class: 'co-srow' },
      el('span', { class: 'co-k', text: '根目录' }), rootInp,
      el('button', { class: 'btn co-btn-sm', html: icon('folder', 13) + ' 选择…', onclick: onPick })),
    el('div', { class: 'co-srow' },
      el('span', { class: 'co-k', text: '包含' }), incInp,
      el('span', { class: 'co-k', text: '排除' }), excInp),
    el('div', { class: 'co-srow' },
      el('span', { class: 'co-k', text: '单文件≤' }), kbInp, el('span', { class: 'hint', text: 'KB' }),
      el('span', { class: 'co-k', text: '最多' }), cntInp, el('span', { class: 'hint', text: '个文件' }),
      hiddenSw.wrap, binSw.wrap, el('span', { class: 'grow' })),
    hostHint);
  return { root, rootInp, incInp, excInp, kbInp, cntInp, hiddenSw, binSw, hostHint };
}

/** 底部状态条：状态文字 + 进度条 + 取消 */
export function createStatusBar({ onCancel }) {
  const fill = el('div', { class: 'co-prog-fill' });
  const prog = el('div', { class: 'co-prog' }, fill);
  const text = el('span', { class: 'hint co-status' });
  const cancelBtn = el('button', { class: 'btn co-btn-sm', text: '取消', style: { display: 'none' }, onclick: onCancel });
  const root = el('div', { class: 'co-statusbar' }, text, el('span', { class: 'grow' }), prog, cancelBtn);
  return {
    root, cancelBtn,
    setStatus(t) { text.textContent = t; },
    setProgress(frac) { fill.style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`; },
  };
}

/** 页签 1：查找替换（工具栏 + 结果列表 + 应用/撤销后的状态重绘） */
export function createReplacePane({ state, savedPattern = {}, onScan, onApply, onUndo, onJump }) {
  const searchInp = el('input', { class: 'input mono co-grow', value: savedPattern.search ?? '', placeholder: '搜索内容（字面量或正则）', spellcheck: false });
  const replaceInp = el('input', { class: 'input mono co-grow', value: savedPattern.replace ?? '', placeholder: '替换为（\n \t 会展开；正则模式支持 $1）', spellcheck: false });
  const optCase = mkSwitch('区分大小写', savedPattern.caseSensitive !== false);
  const optWord = mkSwitch('全词匹配', !!savedPattern.wholeWord);
  const optRegex = mkSwitch('正则', !!savedPattern.regex);
  const optMulti = mkSwitch('多行', !!savedPattern.multiline);
  const allowWrite = mkSwitch('允许写入文件', false);
  allowWrite.box.addEventListener('change', updateApplyBtn);
  const scanBtn = el('button', { class: 'btn primary', html: icon('search', 13) + ' 扫描（试运行）', onclick: onScan });
  const applyBtn = el('button', { class: 'btn danger', text: '应用替换', disabled: true, onclick: onApply });
  const undoBtn = el('button', { class: 'btn', text: '撤销本次', style: { display: 'none' }, onclick: onUndo });
  const err = el('div', { class: 'hint co-err' });
  const list = el('div', { class: 'co-list' },
    el('div', { class: 'hint co-empty', text: '填写搜索内容与扫描范围，点击「扫描（试运行）」查看结果。' }));
  const root = el('div', { class: 'co-pane' },
    el('div', { class: 'co-srow' }, el('span', { class: 'co-k', text: '搜索' }), searchInp),
    el('div', { class: 'co-srow' }, el('span', { class: 'co-k', text: '替换为' }), replaceInp),
    el('div', { class: 'co-srow co-opts' }, optCase.wrap, optWord.wrap, optRegex.wrap, optMulti.wrap,
      el('span', { class: 'grow' }), scanBtn, allowWrite.wrap, applyBtn, undoBtn),
    err, list);

  function selected() { return selectedResults(state.replace.results); }

  function updateApplyBtn() {
    applyBtn.disabled = !(allowWrite.value && selected().length) || state.scanning;
  }

  /** 扫描后 / 重绘结果列表 */
  function render() {
    list.innerHTML = '';
    const rs = state.replace.results;
    applyBtn.disabled = true;   // 重新扫描后必须重新勾选
    allowWrite.box.checked = false;
    if (!rs.length) {
      list.append(el('div', { class: 'hint co-empty', text: '没有命中。可调整搜索词或扫描范围。' }));
      updateApplyBtn();
      return;
    }
    let rendered = 0;
    for (const r of rs.slice(0, RENDER_FILE_CAP)) {
      const body = el('div', { class: 'co-file-body', style: { display: 'none' } });
      let expanded = false;
      const expBtn = el('button', { class: 'btn co-btn-sm', html: icon('chev-d', 12) });
      expBtn.addEventListener('click', () => {
        if (!expanded) { renderFileDetail(r, body, onJump); expanded = true; body.style.display = ''; expBtn.innerHTML = icon('chev-u', 12); }
        else { expanded = false; body.style.display = 'none'; body.innerHTML = ''; expBtn.innerHTML = icon('chev-d', 12); }
      });
      const pick = el('input', { class: 'co-check', type: 'checkbox', checked: true });
      r.selected = true;
      pick.addEventListener('change', () => { r.selected = pick.checked; updateApplyBtn(); });
      const warn = r.truncated ? el('span', { class: 'co-warn', text: '命中超限，不可应用' }) : null;
      list.append(el('div', { class: 'co-file' },
        el('div', { class: 'co-file-head' },
          pick,
          el('span', { class: 'co-file-path mono', title: r.path, text: r.path }),
          el('span', { class: 'co-badge', text: `${r.count} 处` }),
          warn,
          el('span', { class: 'grow' }),
          el('button', { class: 'btn co-btn-sm', html: icon('external', 12), title: '打开文件', onclick: () => openPath(r.path, r.node) }),
          expBtn),
        body));
      rendered += r.count;
      if (rendered >= RENDER_HIT_CAP) {
        list.append(el('div', { class: 'hint', text: `命中渲染已达 ${RENDER_HIT_CAP} 条上限，其余文件请展开逐个查看或缩小范围。` }));
        break;
      }
    }
    if (rs.length > RENDER_FILE_CAP) list.append(el('div', { class: 'hint', text: `仅列出前 ${RENDER_FILE_CAP} 个文件（共 ${rs.length} 个）。` }));
    updateApplyBtn();
  }

  /** 应用后重绘结果头行（去掉选择/展开交互，保留路径与"已写入"标记） */
  function renderState() {
    list.innerHTML = '';
    for (const r of state.replace.results) {
      const tag = r.applied ? el('span', { class: 'co-badge ok', text: '已写入' }) : r.selected ? null : el('span', { class: 'co-badge dim', text: '未选' });
      list.append(el('div', { class: 'co-file' },
        el('div', { class: 'co-file-head' },
          el('span', { class: 'co-file-path mono', title: r.path, text: r.path }),
          el('span', { class: 'co-badge', text: `${r.count} 处` }), tag,
          el('span', { class: 'grow' }),
          el('button', { class: 'btn co-btn-sm', html: icon('external', 12), title: '打开文件', onclick: () => openPath(r.path, r.node) }))));
    }
  }

  /** 撤销后清空列表并提示 */
  function showUndone() {
    list.innerHTML = '';
    list.append(el('div', { class: 'hint co-empty', text: '已撤销，结果已清空。可重新扫描验证。' }));
  }

  return { root, searchInp, replaceInp, optCase, optWord, optRegex, optMulti, allowWrite, scanBtn, applyBtn, undoBtn, err, render, renderState, showUndone };
}

/** 页签 2：TODO 扫描 */
export function createTodoPane({ state, savedPattern = {}, onScan, onJump }) {
  const tagsInp = el('input', { class: 'input mono co-tags', value: savedPattern.todoTags ?? DEFAULT_TODO_TAGS.join(','), placeholder: 'TODO,FIXME,HACK,XXX,BUG,@deprecated' });
  const scanBtn = el('button', { class: 'btn primary', html: icon('search', 13) + ' 扫描', onclick: onScan });
  const summary = el('div', { class: 'co-todo-summary' });
  const list = el('div', { class: 'co-list' });
  const root = el('div', { class: 'co-pane' },
    el('div', { class: 'co-srow' }, el('span', { class: 'co-k', text: '关键字' }), tagsInp, scanBtn),
    el('div', { class: 'hint', text: '兼容 // TODO(张三): …、# FIXME：…、<!-- @deprecated … --> 等写法；点击行可在编辑器中打开文件。' }),
    summary, list);

  function render() {
    summary.innerHTML = '';
    list.innerHTML = '';
    const chips = todoChips(state.todos.results)
      .map(([tag, n]) => el('span', { class: `co-chip co-tag-${tag.toLowerCase().replace(/[^a-z]/g, '')}`, text: `${tag} ${n}` }));
    if (chips.length) summary.append(...chips);
    if (!state.todos.results.length) { list.append(el('div', { class: 'hint co-empty', text: '没有找到待办标记。' })); return; }
    let rendered = 0;
    for (const r of state.todos.results) {
      const rows = r.todos.slice(0, 50).map(t => el('div', {
        class: 'co-hit co-todo-row mono', title: '点击跳转定位',
        onclick: () => onJump(r.path, t.lineNo, r.node),
      },
        el('span', { class: 'co-hit-pos', text: String(t.lineNo) }),
        el('span', { class: `co-todo-tag${t.tag === 'FIXME' || t.tag === 'BUG' ? ' hot' : ''}`, text: t.tag }),
        t.owner ? el('span', { class: 'co-todo-owner', text: `@${t.owner}` }) : null,
        el('span', { class: 'co-todo-body', text: t.body || '（无说明）' })));
      list.append(el('div', { class: 'co-file' },
        el('div', { class: 'co-file-head' },
          el('span', { class: 'co-file-path mono', title: r.path, text: r.path }),
          el('span', { class: 'co-badge', text: `${r.todos.length} 条` })),
        el('div', { class: 'co-file-body' }, ...rows)));
      rendered += r.todos.length;
      if (rendered >= RENDER_HIT_CAP) { list.append(el('div', { class: 'hint', text: `渲染已达 ${RENDER_HIT_CAP} 条上限，其余省略。` })); break; }
    }
  }

  return { root, tagsInp, scanBtn, render, setMessage: (text) => { summary.textContent = text; } };
}

/** 页签 3：代码统计 */
export function createStatsPane({ state, onScan }) {
  const scanBtn = el('button', { class: 'btn primary', html: icon('list', 13) + ' 统计', onclick: onScan });
  const box = el('div', { class: 'co-list' });
  const root = el('div', { class: 'co-pane' },
    el('div', { class: 'co-srow' }, scanBtn, el('span', { class: 'hint', text: '行数/注释按语言启发式判定；卫生检查含 CRLF 混用、行尾空白、缺尾换行、超长行、缩进混用、JSON 重复键。' })),
    box);

  function render() {
    box.innerHTML = '';
    const files = state.stats.files;
    if (!files.length) { box.append(el('div', { class: 'hint co-empty', text: '范围内没有可统计的文本文件。' })); return; }
    const t = statsTotals(files);
    box.append(el('div', { class: 'co-cards' },
      card('文件数', String(t.files)),
      card('总字节', fmtBytes(t.bytes)),
      card('总行数', String(t.lines)),
      card('代码行', String(t.code)),
      card('注释行', String(t.comment)),
      card('空行', String(t.blank))));
    /* 扩展名汇总 */
    const extTable = el('table', { class: 'co-table' });
    extTable.append(el('tr', {}, el('th', { text: '扩展名' }), el('th', { text: '文件' }), el('th', { text: '字节' }), el('th', { text: '行数' })));
    for (const e of aggregateByExt(files).slice(0, 40)) {
      extTable.append(el('tr', {}, el('td', { class: 'mono', text: e.ext }), el('td', { text: String(e.files) }), el('td', { text: fmtBytes(e.bytes) }), el('td', { text: String(e.lines) })));
    }
    box.append(sec('按扩展名汇总', extTable));
    /* Top 文件 / Top 目录 */
    const bigWrap = el('div', { class: 'co-two' });
    const t1 = el('table', { class: 'co-table' }, el('tr', {}, el('th', { text: '最大文件' }), el('th', { text: '字节' })));
    for (const f of topFiles(files, 10)) t1.append(el('tr', {}, el('td', { class: 'mono', title: f.path, text: f.path }), el('td', { text: fmtBytes(f.bytes) })));
    const t2 = el('table', { class: 'co-table' }, el('tr', {}, el('th', { text: '目录体积' }), el('th', { text: '字节' })));
    for (const d of topDirs(files, 10)) t2.append(el('tr', {}, el('td', { class: 'mono', text: d.dir }), el('td', { text: `${fmtBytes(d.bytes)}（${d.files} 个）` })));
    bigWrap.append(sec('最大文件 Top10', t1), sec('目录体积 Top10', t2));
    box.append(bigWrap);
    /* 卫生检查 */
    const byKey = groupHygiene(state.stats.hygiene || []);
    const hy = el('div', { class: 'co-hy' });
    for (const key of Object.keys(HYGIENE_LABELS)) {
      const list = byKey.get(key) || [];
      const row = el('div', { class: 'co-hy-row' },
        el('span', { class: 'co-hy-dot', 'data-hit': list.length ? '1' : '0' }),
        el('span', { class: 'co-hy-label', text: HYGIENE_LABELS[key] }),
        el('span', { class: 'co-badge', text: list.length ? `${list.length} 个文件` : '无' }));
      if (list.length) {
        const detail = el('div', { class: 'co-hy-detail', style: { display: 'none' } });
        for (const it of list.slice(0, 100)) {
          detail.append(el('div', { class: 'co-hit mono' },
            el('span', { class: 'co-file-path', title: it.path, text: it.path }),
            el('span', { class: 'co-hit-pos', text: it.sample || (it.n > 1 ? `×${it.n}` : '') })));
        }
        if (list.length > 100) detail.append(el('div', { class: 'hint', text: `其余 ${list.length - 100} 个文件省略。` }));
        row.addEventListener('click', () => { detail.style.display = detail.style.display === 'none' ? '' : 'none'; });
        row.append(detail);
      }
      hy.append(row);
    }
    box.append(sec('代码卫生检查（点击展开）', hy));
  }

  return { root, scanBtn, render };
}

function card(k, v) { return el('div', { class: 'co-card' }, el('div', { class: 'co-card-v mono', text: v }), el('div', { class: 'hint', text: k })); }
function sec(title, ...kids) { return el('div', { class: 'co-sec' }, el('div', { class: 'co-sec-title', text: title }), ...kids); }
