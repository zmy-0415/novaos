import ai from './ai.js';
/* NovaOS 应用：任务看板 —— 规划开发工作，数据是普通 JSON 文件（*.board.json）
 * 列/卡片拖拽、标签与优先级、截止日逾期提醒、文本过滤；文件可被资源管理器/终端/AI 读写。
 */
import { ipc } from '../../system/sdk/bus.js';
import { el, escapeHtml } from '../../system/sdk/dom.js';
import { pickFile } from '../../system/sdk/filepicker.js';
import { vfs } from '../../system/sdk/fs.js';
import { icon } from '../../system/sdk/icons.js';
import { modal } from '../../system/sdk/modal.js';
import { notify } from '../../system/sdk/notify.js';
import { useStyle } from '../../system/sdk/style.js';
import { users } from '../../system/sdk/users.js';







import {
  newBoard, parseBoard, uid, addColumn, removeColumn, addCard, removeCard,
  moveCard, filterCards, allTags, boardStats, findCard, cardChecklistStats, normalizeChecklist,
} from './lib/model.js';


useStyle(import.meta.url);

const PRIO = ['', '中', '高'];
const boardDir = () => `${users.homeOf()}/文档/看板`;

export default {
  ai,
  id: 'kanban', title: '任务看板', width: 1120, height: 700,
  singleton: true,   // 同屏编辑同一看板文件会互相覆盖，统一单窗口 + kanban/open 频道换文件

  setup(ctx) {
    const { win } = ctx;
    let board = newBoard('开发看板');
    let path = null;              // 当前文件；null = 未保存
    let dirty = false;
    let saveTimer = 0;
    let filter = { q: '', tag: '' };
    let drag = null;              // { cardId, fromCol }

    /* ---------------- 头部 ---------------- */
    const nameEl = el('span', { class: 'kb-name', title: '点击重命名看板' });
    const fileEl = el('span', { class: 'kb-file hint' });
    const statsEl = el('span', { class: 'kb-stats' });
    const qInp = el('input', { class: 'input kb-q', placeholder: '过滤卡片…', value: '' });
    let filterRaf = 0;
    qInp.addEventListener('input', () => {
      filter.q = qInp.value;
      if (filterRaf) return;
      const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb) => setTimeout(cb, 16);
      filterRaf = raf(() => { filterRaf = 0; render(); });
    });
    const tagSel = el('select', { class: 'input kb-tag-sel' });
    tagSel.addEventListener('change', () => { filter.tag = tagSel.value; render(); });

    const btnNew = el('button', { class: 'btn sm', html: icon('plus', 13) + ' 新建', onclick: newBoardDialog });
    const btnOpen = el('button', { class: 'btn sm', html: icon('folder', 13) + ' 打开', onclick: openDialog });
    const btnSave = el('button', { class: 'btn sm primary', html: icon('save', 13) + ' 保存', onclick: () => save(true) });

    win.body.classList.add('app-kanban');
    win.body.append(
      el('div', { class: 'kb-head' },
        el('span', { class: 'kb-ic', html: icon('grid', 18) }),
        nameEl, fileEl,
        el('span', { class: 'grow' }),
        statsEl, qInp, tagSel,
        btnNew, btnOpen, btnSave,
      ),
      el('div', { class: 'kb-cols', id: 'kb-cols' }),
      el('div', { class: 'kb-foot hint' }, '拖拽卡片跨列移动 · 点卡片编辑 · 数据存为 ~/文档/看板/*.board.json'),
    );
    nameEl.addEventListener('click', async () => {
      const v = await modal.prompt({ title: '看板名称', value: board.name });
      if (v) { board.name = v; markDirty(); render(); }
    });

    /* ---------------- 渲染 ---------------- */
    function render() {
      nameEl.textContent = board.name;
      fileEl.textContent = path ? path.replace(/^.*\/文档\//, '') : '（未保存）';
      const st = boardStats(board);
      statsEl.innerHTML = '';
      for (const chip of [
        el('span', { class: 'chip', text: `${st.total} 任务` }),
        st.overdue ? el('span', { class: 'chip bad', text: `${st.overdue} 逾期` }) : null,
        st.checklistTotal ? el('span', { class: 'chip', text: `子任务 ${st.checklistDone}/${st.checklistTotal}` }) : null,
      ]) if (chip) statsEl.append(chip);
      /* 标签下拉 */
      const tags = allTags(board);
      tagSel.innerHTML = '';
      tagSel.append(el('option', { value: '', text: '全部标签' }));
      for (const t of tags) tagSel.append(el('option', { value: t, text: `#${t}` }));
      tagSel.value = tags.includes(filter.tag) ? filter.tag : '';

      const wrap = win.body.querySelector('#kb-cols');
      wrap.innerHTML = '';
      const view = filterCards(board, filter);
      for (const { column, cards } of view) {
        wrap.append(colEl(column, cards, filter.q || filter.tag));
      }
      wrap.append(el('button', { class: 'kb-addcol', html: icon('plus', 14) + ' 添加列', onclick: addColDialog }));
    }

    function colEl(col, cards, filtering) {
      const body = el('div', { class: 'kb-cards' });
      for (const k of cards) body.append(cardEl(col, k));
      if (filtering && !cards.length && col.cards.length) {
        body.append(el('div', { class: 'kb-col-empty hint', text: `（${col.cards.length} 张不匹配）` }));
      }
      const quick = el('input', { class: 'kb-quick', placeholder: '+ 快速添加卡片，回车确认' });
      quick.addEventListener('keydown', e => {
        if (e.key === 'Enter' && quick.value.trim()) {
          addCard(board, col.id, { title: quick.value.trim() });
          quick.value = '';
          markDirty(); render();
        }
      });
      const head = el('div', { class: 'kb-col-head' },
        el('span', { class: 'kb-col-title', text: col.title, title: '点击重命名' }),
        el('span', { class: 'chip', text: String(col.cards.length) }),
        el('span', { class: 'grow' }),
        el('button', { class: 'kb-col-x', html: icon('trash', 12), title: '删除此列', onclick: async () => {
          if (col.cards.length && !await modal.confirm({ title: '删除列', message: `「${col.title}」里有 ${col.cards.length} 张卡片，一并删除？`, danger: true })) return;
          removeColumn(board, col.id); markDirty(); render();
        } }),
      );
      head.querySelector('.kb-col-title').addEventListener('click', async () => {
        const v = await modal.prompt({ title: '列名', value: col.title });
        if (v) { col.title = v; markDirty(); render(); }
      });
      const colElm = el('div', { class: 'kb-col' }, head, body, quick);
      colElm.addEventListener('dragover', e => {
        if (!drag) return;
        e.preventDefault();
        colElm.classList.add('drop');
      });
      colElm.addEventListener('dragleave', () => colElm.classList.remove('drop'));
      colElm.addEventListener('drop', e => {
        e.preventDefault();
        colElm.classList.remove('drop');
        if (!drag) return;
        const target = e.target.closest('.kb-card');
        let idx = -1;
        if (target && target !== drag.el) {
          idx = [...body.children].indexOf(target);
        }
        moveCard(board, drag.cardId, col.id, idx);
        drag = null;
        markDirty(); render();
      });
      return colElm;
    }

    function cardEl(col, k) {
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const overdue = k.due && new Date(k.due + 'T23:59:59') < today;
      const checks = cardChecklistStats(k);
      const c = el('div', { class: 'kb-card' + (k.prio === 2 ? ' hi' : k.prio === 1 ? ' mid' : ''), draggable: 'true', tabindex: '0' },
        el('div', { class: 'kb-card-t', text: k.title }),
        k.note ? el('div', { class: 'kb-card-n hint', text: k.note.slice(0, 80) }) : null,
        checks.total ? el('div', { class: 'kb-progress' },
          el('div', { class: 'kb-progress-bar' }, el('div', { class: 'kb-progress-fill', style: { width: `${checks.pct}%` } })),
          el('span', { class: 'kb-progress-text', text: `${checks.done}/${checks.total}` })) : null,
        checks.total ? (() => {
          const box = el('div', { class: 'kb-checks' });
          for (const item of (k.checklist || []).slice(0, 3)) {
            const cb = el('input', { type: 'checkbox', class: 'kb-check-card' });
            cb.checked = !!item.done;
            cb.addEventListener('pointerdown', e => e.stopPropagation());
            cb.addEventListener('click', e => {
              e.stopPropagation();
              item.done = cb.checked;
              markDirty();
              render();
            });
            box.append(el('div', { class: 'kb-check-item' + (item.done ? ' done' : '') }, cb, el('span', { class: 'kb-check-text', text: item.text })));
          }
          if (checks.total > 3) box.append(el('div', { class: 'kb-check-more hint', text: `还有 ${checks.total - 3} 项` }));
          return box;
        })() : null,
        el('div', { class: 'kb-card-meta' },
          ...(k.tags || []).map(t => el('span', { class: 'kb-tag', text: '#' + t, onclick: (e) => { e.stopPropagation(); filter.tag = t; render(); } })),
          k.due ? el('span', { class: 'kb-due' + (overdue ? ' bad' : ''), text: k.due.slice(5) }) : null,
          k.prio ? el('span', { class: 'kb-prio', text: PRIO[k.prio] }) : null,
        ),
      );
      c.addEventListener('dragstart', () => { drag = { cardId: k.id, fromCol: col.id, el: c }; });
      c.addEventListener('dragend', () => { drag = null; });
      c.addEventListener('click', () => editCard(col, k));
      return c;
    }

    /* ---------------- 卡片编辑弹层 ---------------- */
    let panel = null;
    function editCard(col, k) {
      closePanel();
      const tInp = el('input', { class: 'input', value: k.title });
      const nInp = el('textarea', { class: 'input kb-note', rows: 5, placeholder: '备注 / 验收标准 / 关联文件路径…' });
      nInp.value = k.note;
      const tagInp = el('input', { class: 'input', value: (k.tags || []).join(', '), placeholder: '标签，逗号分隔' });
      const prioSel = el('select', { class: 'input' },
        el('option', { value: '0', text: '普通' }), el('option', { value: '1', text: '中优先' }), el('option', { value: '2', text: '高优先' }));
      prioSel.value = String(k.prio || 0);
      const dueInp = el('input', { class: 'input', type: 'date', value: k.due || '' });
      const colSel = el('select', { class: 'input' },
        ...board.columns.map(c => el('option', { value: c.id, text: c.title, selected: c.id === col.id })));
      const checkDraft = (k.checklist || []).map(x => ({ ...x }));
      const checkList = el('div', { class: 'kb-check-list' });
      const checkInp = el('input', { class: 'input', placeholder: '添加子任务，回车确认' });
      function renderCheckDraft() {
        checkList.innerHTML = '';
        if (!checkDraft.length) {
          checkList.append(el('div', { class: 'hint kb-check-empty', text: '还没有子任务' }));
          return;
        }
        checkDraft.forEach((item, idx) => {
          const cb = el('input', { type: 'checkbox', class: 'kb-check' });
          cb.checked = !!item.done;
          cb.addEventListener('change', () => { item.done = cb.checked; });
          const inp = el('input', { class: 'input', value: item.text, placeholder: '子任务内容' });
          inp.addEventListener('input', () => { item.text = inp.value; });
          const del = el('button', {
            class: 'btn ghost sm kb-check-del', text: '×', title: '删除子任务',
            onclick: () => { checkDraft.splice(idx, 1); renderCheckDraft(); },
          });
          checkList.append(el('div', { class: 'kb-check-row' }, cb, inp, del));
        });
      }
      const addCheck = () => {
        const text = checkInp.value.trim();
        if (!text) return;
        checkDraft.push({ id: '', text, done: false });
        checkInp.value = '';
        renderCheckDraft();
        checkInp.focus();
      };
      checkInp.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); addCheck(); }
      });
      const btnAddCheck = el('button', { class: 'btn sm', text: '添加', onclick: addCheck });
      renderCheckDraft();
      const btns = el('div', { class: 'kb-edit-btns' },
        el('button', { class: 'btn danger sm', text: '删除卡片', onclick: () => { removeCard(board, k.id); closePanel(); markDirty(); render(); } }),
        el('span', { class: 'grow' }),
        el('button', { class: 'btn sm', text: '取消', onclick: closePanel }),
        el('button', {
          class: 'btn primary sm', text: '应用', onclick: () => {
            if (!tInp.value.trim()) return;
            k.title = tInp.value.trim();
            k.note = nInp.value;
            k.tags = tagInp.value.split(/[,，]/).map(s => s.trim()).filter(Boolean);
            k.prio = Number(prioSel.value) || 0;
            k.due = dueInp.value || '';
            k.checklist = normalizeChecklist(checkDraft);
            if (colSel.value !== col.id) moveCard(board, k.id, colSel.value);
            closePanel(); markDirty(); render();
          },
        }),
      );
      panel = el('div', { class: 'kb-mask' },
        el('div', { class: 'kb-edit card' },
          el('div', { class: 'card-title', text: `编辑卡片 · ${col.title}` }),
          el('div', { class: 'kb-field' }, el('label', { text: '标题' }), tInp),
          el('div', { class: 'kb-field' }, el('label', { text: '所属列' }), colSel),
          el('div', { class: 'kb-field kb-field-row' },
            el('div', { class: 'kb-field grow' }, el('label', { text: '优先级' }), prioSel),
            el('div', { class: 'kb-field grow' }, el('label', { text: '截止日' }), dueInp),
          ),
          el('div', { class: 'kb-field' }, el('label', { text: '标签' }), tagInp),
          el('div', { class: 'kb-field' }, el('label', { text: '子任务' }), checkList,
            el('div', { class: 'kb-check-add' }, checkInp, btnAddCheck)),
          el('div', { class: 'kb-field' }, el('label', { text: '备注' }), nInp),
          btns,
        ));
      panel.addEventListener('click', e => { if (e.target === panel) closePanel(); });
      win.body.append(panel);
      tInp.focus(); tInp.select();
    }
    function closePanel() { if (panel) { panel.remove(); panel = null; } }

    /* ---------------- 文件 ---------------- */
    function markDirty() {
      dirty = true;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => save(false), 1500);   // 自动落盘（已有文件时）
    }
    async function save(explicit) {
      try {
        if (!path) {
          const v = await modal.prompt({ title: '保存看板', label: '存为（~/文档/看板/ 下）', value: `${board.name}.board.json` });
          if (!v) return;
          path = `${boardDir()}/${v.replace(/\.board\.json$/i, '')}.board.json`;
        }
        await vfs.ensureDir(boardDir());
        await vfs.write(path, JSON.stringify(board, null, 2));
        dirty = false;
        render();
        if (explicit) notify.push({ title: '看板已保存', body: path, icon: 'grid', source: '任务看板' });
      } catch (e) { modal.alert({ title: '保存失败', message: String(e?.message || e) }); }
    }
    async function openDialog() {
      /* 统一文件选择器：默认落在看板目录，但可以切到任意目录去找 */
      const p = await pickFile({
        title: '打开看板', accept: ['.board.json'], startDir: boardDir(),
        hintText: '看板文件是 *.board.json；没有的话点「新建」创建一个',
      });
      if (p) await loadFile(p);
    }
    async function newBoardDialog() {
      const v = await modal.prompt({ title: '新建看板', label: '名称', value: '新看板' });
      if (!v) return;
      board = newBoard(v); path = null; dirty = true; render();
      save(false);
    }

    /* ---------------- 启动 ---------------- */
    async function addColDialog() {
      const v = await modal.prompt({ title: '新列', label: '列名' });
      if (v) { addColumn(board, v); markDirty(); render(); }
    }

    async function loadFile(p) {
      try {
        board = parseBoard(await vfs.read(p));
        path = p; dirty = false;
        render();
      /* 打不开要挡住用户：只闪一条 toast，看起来就像"点了没反应" */
      } catch (e) { modal.alert({ title: '看板打开失败', message: `${p}\n${String(e?.message || e)}` }); }
    }

    (async () => {
      const p = ctx.args?.path;
      if (p) return loadFile(p);
      /* 默认拉起最近的一个看板文件 */
      try {
        const nodes = (await vfs.list(boardDir())).filter(n => /\.board\.json$/i.test(n.name))
          .sort((a, b) => (b.modified || 0) - (a.modified || 0));
        if (nodes.length) return loadFile(`${boardDir()}/${nodes[0].name}`);
      } catch { /* 首次使用：空白默认看板 */ }
      render();
    })();

    /* 单例模式下的换文件入口（资源管理器双击 / openPath 路由） */
    const offOpen = ctx.ipc.on('kanban/open', ({ path: p } = {}) => { if (p) loadFile(p); });

    /* 外部改了当前文件（AI/终端）时提示重载 */
    const offVfs = ctx.ipc.on('sys/vfs-change', ({ type, path: p }) => {
      if (type === 'write' && p && p === path && !dirty) render();
    });

    render();
    return {
      destroy() { clearTimeout(saveTimer); offVfs(); offOpen(); },
      onCloseRequest() { return dirty; },
    };
  },
};
