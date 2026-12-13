/* NovaOS Git 工作台 —— 页签视图（DOM 装配 + 渲染；不做 git 调用）
 *
 * 每个 createXView 负责一个页签的 DOM 与渲染函数，pane 由应用层挂进布局。
 * 数据从参数 / state 读取，交互一律回调 api（应用层的动作函数），
 * 于是 app.js 只剩布局、工具栏、setup 与路由。
 */
import { el, debounce } from '../../../system/sdk/dom.js';
import { jumpToWorkbench } from '../../../system/sdk/fileops.js';
import { icon } from '../../../system/sdk/icons.js';
import { settings } from '../../../system/sdk/settings.js';
import { buildDiffModel, modelToText } from './diffview.js';
import { RENDER_CAP } from './ops.js';

/* ================= 页签 1：变更 ================= */

/** 变更页签：状态列表 + 勾选框（暂存/取消暂存）+ 提交表单 */
export function createChangesView(api, tabBtn) {
  const pane = el('div', { class: 'gk-pane', 'data-tab': '变更' });
  const head = el('div', { class: 'gk-ch-head' });
  const list = el('div', { class: 'gk-list gk-ch-list' });
  const hint = el('span', { class: 'hint gk-ch-hint', text: '' });
  const msgBox = el('textarea', { class: 'input gk-msg', rows: '3', placeholder: '提交消息（多行会拆成多个 -m 段落）' });
  const btnCommit = el('button', { class: 'btn primary', text: '提交已暂存', onclick: () => api.commit(false) });
  const btnStageCommit = el('button', { class: 'btn', text: '全部暂存并提交', onclick: () => api.commit(true) });
  head.append(
    el('button', { class: 'btn sm', text: '全部暂存', onclick: () => api.stageAll(true) }),
    el('button', { class: 'btn sm', text: '全部取消暂存', onclick: () => api.stageAll(false) }),
    el('button', { class: 'btn sm', text: '清理未跟踪…', onclick: () => api.clean() }),
    hint,
  );
  pane.append(head, list, el('div', { class: 'gk-commit' },
    msgBox, el('div', { class: 'gk-commit-btns' }, btnCommit, btnStageCommit)));

  /** XY 状态码 → 徽章配色 */
  function badgeKind(e) {
    if (e.untracked) return 'gray';
    if (/[UD]/.test(e.x + e.y) && /U/.test(e.x + e.y)) return 'red';
    if (e.x === 'A' || e.y === 'A') return 'green';
    if (e.y === 'D' || e.x === 'D') return 'red';
    return 'amber';
  }

  function render(status) {
    list.innerHTML = '';
    if (!status) { hint.textContent = ''; return; }
    const bits = [];
    bits.push(status.detached ? `游离 HEAD` : (status.branch || '（无分支）'));
    if (status.upstream) bits.push(`↕ ${status.upstream}`);
    if (status.ahead) bits.push(`领先 ${status.ahead}`);
    if (status.behind) bits.push(`落后 ${status.behind}`);
    if (status.noCommits) bits.push('尚无提交');
    hint.textContent = bits.join(' · ');
    tabBtn.textContent = `变更${status.entries.length ? ' (' + status.entries.length + ')' : ''}`;
    if (!status.entries.length) {
      list.append(el('div', { class: 'hint gk-empty', text: '工作区干净，没有待提交的改动。' }));
      return;
    }
    for (const e of status.entries) {
      const box = el('input', { type: 'checkbox', class: 'gk-chk', checked: e.staged ? 'checked' : null });
      box.checked = !!e.staged;
      box.addEventListener('change', () => api.toggleStage(e));
      const row = el('div', { class: 'gk-row' + (e.conflict ? ' is-conflict' : '') },
        box,
        el('span', { class: 'gk-code mono', text: (e.x + e.y).replace(/ /g, '·') }),
        el('span', { class: 'gk-path mono', title: e.oldPath ? `${e.oldPath} → ${e.path}` : e.path, text: e.oldPath ? `${e.oldPath} → ${e.path}` : e.path }),
        el('span', { class: `gk-badge ${badgeKind(e)}`, text: e.label }),
      );
      row.addEventListener('click', (ev) => {
        if (ev.target === box) return;
        api.openDiff(e.path, e.staged);
      });
      list.append(row);
    }
  }

  return {
    pane,
    render,
    message: () => msgBox.value.trim(),
    clearMessage: () => { msgBox.value = ''; },
  };
}

/* ================= 页签 2：差异 ================= */

/** 差异页签：路径标签 + 工作区/已暂存分段 + 行级渲染（复制走 clipboard） */
export function createDiffView(ctx, state, api) {
  const pane = el('div', { class: 'gk-pane', 'data-tab': '差异' });
  const head = el('div', { class: 'gk-df-head' });
  const body = el('div', { class: 'gk-df-body mono' });
  const dfPath = el('span', { class: 'gk-df-path mono', text: '（在「变更」或「日志」里点一个文件）' });
  const segWork = el('button', { class: 'gk-seg on', text: '工作区' });
  const segCached = el('button', { class: 'gk-seg', text: '已暂存' });
  let selFile = null;        // { path, cached }
  let lastDiffText = '';

  head.append(
    dfPath,
    el('span', { class: 'gk-seg-wrap' }, segWork, segCached),
    el('button', { class: 'btn sm', text: '复制', onclick: () => copyDiff() }),
    el('button', {
      class: 'btn sm', text: '工作台打开', title: '在代码工作台中打开该文件（挂载目录自动映射 /mnt）',
      onclick: () => {
        if (!selFile || !state.repo) return;
        jumpToWorkbench(state.repo.replace(/\\/g, '/').replace(/\/+$/, '') + '/' + selFile.path);
      },
    }),
    el('button', { class: 'btn sm', html: icon('refresh', 12), title: '重新读取差异', onclick: () => api.openDiff(selFile?.path, selFile?.cached) }),
  );
  segWork.addEventListener('click', () => api.openDiff(selFile?.path, false));
  segCached.addEventListener('click', () => api.openDiff(selFile?.path, true));
  pane.append(head, body);

  /** 切换目标文件：更新路径标签与分段按钮（正文由应用层取数后 setText） */
  function select(path, cached) {
    selFile = { path, cached: !!cached };
    segWork.classList.toggle('on', !cached);
    segCached.classList.toggle('on', !!cached);
    dfPath.textContent = path + (cached ? '（已暂存）' : '');
  }

  function clear() {
    body.innerHTML = '';
    body.append(el('div', { class: 'hint', text: '读取差异…' }));
  }

  function renderDiff(text) {
    body.innerHTML = '';
    const model = buildDiffModel(text, { maxLines: RENDER_CAP });
    if (!model.sections.length || (!model.adds && !model.dels)) {
      body.append(el('div', { class: 'hint', text: '这个文件当前没有差异（可能已提交，或改动在暂存区——切换上面的「已暂存」看看）。' }));
      return;
    }
    for (const s of model.sections) {
      body.append(el('div', { class: 'gk-df-file' },
        el('span', { text: `${s.oldPath || '（新文件）'} → ${s.newPath || '（已删除）'}` }),
        el('span', { class: 'gk-df-count add', text: `+${s.adds}` }),
        el('span', { class: 'gk-df-count del', text: `−${s.dels}` })));
      for (const h of s.hunks) for (const l of h.lines) {
        const no = [l.oldNo == null ? '' : l.oldNo, l.newNo == null ? '' : l.newNo].join(' ');
        body.append(el('div', { class: 'gk-df-line ' + l.kind },
          el('span', { class: 'gk-df-no', text: no }),
          el('span', { class: 'gk-df-txt', text: (l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' ') + l.text })));
      }
    }
    if (model.truncated) body.append(el('div', { class: 'hint', text: `差异超过 ${RENDER_CAP} 行，已截断显示。` }));
  }

  async function copyDiff() {
    if (!lastDiffText) return api.setPill('没有可复制的差异');
    try {
      await ctx.clipboard.writeText(modelToText(buildDiffModel(lastDiffText, { maxLines: RENDER_CAP })));
      api.setPill('差异已复制到剪贴板', 'ok');
    } catch (e) { api.setPill('复制失败：' + (e?.message || e), 'bad'); }
  }

  return {
    pane,
    select,
    clear,
    setText: (text) => { lastDiffText = text; renderDiff(text); },
    reset: () => { selFile = null; lastDiffText = ''; },
  };
}

/* ================= 页签 3：日志 ================= */

/** 日志页签：提交列表（本地过滤）+ 提交详情（stat 摘要 / 元信息 / 正文 diff） */
export function createLogView(ctx, state, api) {
  const pane = el('div', { class: 'gk-pane', 'data-tab': '日志' });
  const head = el('div', { class: 'gk-lg-head' });
  const countSel = el('select', { class: 'input gk-count' });
  for (const n of [50, 120, 300]) countSel.append(el('option', { value: String(n), text: `最近 ${n} 条` }));
  countSel.value = String(settings.get('gitkit.logN', 120));
  const filter = el('input', { class: 'input', type: 'text', placeholder: '在已加载的提交里过滤（标题/作者/SHA）' });
  const list = el('div', { class: 'gk-list gk-lg-list' });
  const detail = el('div', { class: 'gk-lg-detail mono' });
  const hint = el('span', { class: 'hint gk-lg-hint', text: '' });
  head.append(
    countSel, filter,
    el('button', { class: 'btn sm', html: icon('refresh', 12), title: '重新加载日志', onclick: () => api.reloadLog() }),
    hint,
  );
  pane.append(head, el('div', { class: 'gk-lg-split' }, list, detail));
  countSel.addEventListener('change', () => { settings.set('gitkit.logN', +countSel.value || 120); api.reloadLog(); });
  filter.addEventListener('input', debounce(() => render(), 160));
  let selSha = null;

  function render() {
    const q = filter.value.trim().toLowerCase();
    const rows = q ? state.logRows.filter(r => (r.subject + ' ' + r.author + ' ' + r.sha).toLowerCase().includes(q)) : state.logRows;
    list.innerHTML = '';
    list.append(el('div', { class: 'gk-lg-colhead' },
      el('span', { text: 'SHA' }), el('span', { text: '时间' }), el('span', { text: '作者' }), el('span', { text: '标题' })));
    for (const r of rows.slice(0, 500)) {
      const row = el('div', { class: 'gk-lg-row' + (selSha === r.sha ? ' on' : '') },
        el('span', { class: 'gk-lg-sha mono', text: r.short }),
        el('span', { class: 'gk-lg-date', text: r.date }),
        el('span', { class: 'gk-lg-author', text: r.author }),
        el('span', { class: 'gk-lg-subj', title: r.subject, text: r.subject }));
      row.addEventListener('click', () => api.showCommit(r));
      list.append(row);
    }
    hint.textContent = `${rows.length} 条${q ? `（已加载 ${state.logRows.length} 条）` : ''}${rows.length > 500 ? '，仅显示前 500 条' : ''}`;
    if (!rows.length) list.append(el('div', { class: 'hint gk-empty', text: state.logRows.length ? '没有匹配的提交。' : '这个仓库还没有提交。' }));
  }

  /** 高亮选中提交并重绘列表 */
  function select(sha) { selSha = sha; render(); }

  function loading() {
    detail.innerHTML = '';
    detail.append(el('div', { class: 'hint', text: '读取提交详情…' }));
  }

  /** d 来自 ops.readShow：{ stat, meta, body, hasDiff }；r 是列表行 { sha, short } */
  function renderDetail(d, r) {
    detail.innerHTML = '';
    const tools = el('div', { class: 'gk-lg-tools' });
    tools.append(
      el('button', { class: 'btn sm', text: '复制 SHA', onclick: () => ctx.clipboard.writeText(r.sha).then(() => api.setPill('SHA 已复制', 'ok')) }),
      el('button', { class: 'btn sm', text: '复制完整消息', onclick: () => api.copyMessage(r.sha) }),
      el('button', { class: 'btn sm', text: '检出此提交…', onclick: () => api.checkout(r.short) }),
      el('button', { class: 'btn sm', text: '基于此建分支…', onclick: () => api.createBranch(r.short) }),
    );
    detail.append(tools);
    const stat = d.stat;
    if (stat.filesChanged || stat.files.length) {
      detail.append(el('div', { class: 'gk-stat' },
        el('span', { text: `${stat.filesChanged} 个文件改动` }),
        el('span', { class: 'gk-df-count add', text: `+${stat.insertions}` }),
        el('span', { class: 'gk-df-count del', text: `−${stat.deletions}` })));
    }
    detail.append(el('pre', { class: 'gk-lg-meta', text: d.meta }));
    if (d.hasDiff) {
      detail.append(el('div', { class: 'gk-lg-diff' }));
      const model = buildDiffModel(d.body, { maxLines: RENDER_CAP });
      for (const s of model.sections) for (const h of s.hunks) for (const l of h.lines) {
        detail.append(el('div', { class: 'gk-df-line ' + l.kind },
          el('span', { class: 'gk-df-no', text: [l.oldNo ?? '', l.newNo ?? ''].join(' ') }),
          el('span', { class: 'gk-df-txt', text: (l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' ') + l.text })));
      }
      if (model.truncated) detail.append(el('div', { class: 'hint', text: '正文过长已截断。' }));
    }
  }

  return { pane, render, select, loading, renderDetail, reset: () => { selSha = null; }, count: () => +countSel.value || 120 };
}

/* ================= 页签 4：分支 ================= */

/** 分支页签：本地 / 远程分组 + 切换 / 删除 / 建跟踪分支 */
export function createBranchView(state, api) {
  const pane = el('div', { class: 'gk-pane', 'data-tab': '分支' });
  const list = el('div', { class: 'gk-list gk-br-list' });
  const hint = el('span', { class: 'hint gk-br-hint', text: '' });
  pane.append(el('div', { class: 'gk-br-head' },
    el('button', { class: 'btn sm', text: '新建分支…', onclick: () => api.createBranch('HEAD') }),
    el('button', { class: 'btn sm', text: 'fetch', onclick: () => api.fetch() }),
    el('button', { class: 'btn sm', text: 'push', onclick: () => api.push() }),
    el('button', { class: 'btn sm', html: icon('refresh', 12), title: '重新加载分支', onclick: () => api.reloadBranches() }),
    hint,
  ), list);

  function render() {
    list.innerHTML = '';
    const local = state.branchRows.filter(b => !b.remote && !b.symbolic);
    const remote = state.branchRows.filter(b => b.remote && !b.symbolic);
    const group = (title, rows) => {
      list.append(el('div', { class: 'gk-br-group', text: `${title}（${rows.length}）` }));
      for (const b of rows) {
        const row = el('div', { class: 'gk-row' + (b.head ? ' is-head' : '') },
          el('span', { class: 'gk-br-mark', text: b.head ? '●' : '○' }),
          el('span', { class: 'gk-path mono', text: b.name }),
          el('span', { class: 'gk-br-date hint', text: b.date || '' }),
          el('span', { class: 'gk-br-acts' },
            b.head ? null : el('button', { class: 'btn sm', text: '切换', onclick: () => api.switchBranch(b.name) }),
            b.head || b.remote ? null : el('button', { class: 'btn sm danger', text: '删除', onclick: () => api.deleteBranch(b) }),
            b.remote ? el('button', { class: 'btn sm', text: '本地跟踪', onclick: () => api.createBranch(b.name) }) : null,
          ));
        list.append(row);
      }
    };
    group('本地分支', local);
    group('远程分支', remote);
    hint.textContent = `当前：${state.status?.detached ? '游离 HEAD' : (state.status?.branch || '-')}`;
    if (!local.length && !remote.length) list.append(el('div', { class: 'hint gk-empty', text: '没有分支。' }));
  }

  return { pane, render };
}
