import { summarize } from './lib/stats.js';

/* AI 面板通过 list_app_functions / app_call 调用这组语义方法。
 * 方法清单在注册时由沙箱探针读取；handler 始终在 iframe 内执行。 */
const ai = {
  summary: '外部应用示例：读取草稿、改写草稿，并保存到当前用户主目录的文档。',
  methods: {
    get_state: {
      description: '读取当前草稿文本、字符数和行数',
      returns: '{ text, chars, lines }',
      handler: ({ api }) => api.getState(),
    },
    set_note: {
      description: '把草稿文本替换为指定内容，并触发草稿自动记忆',
      params: { text: '新的草稿文本（字符串）' },
      returns: '更新后的字符数与行数',
      handler: ({ args, api }) => api.setText(args.text),
    },
    save_note: {
      description: '把当前草稿保存到当前用户主目录的 文档/hello-external-note.txt',
      returns: '保存的 VFS 路径',
      handler: async ({ api }) => await api.save(),
    },
  },
};

export default {
  id: 'hello-external',
  ai,

  setup(ctx) {
    const root = document.createElement('main');
    root.className = 'hello';
    root.innerHTML = `
      <header class="hello-head">
        <div>
          <h1>外部应用示例</h1>
          <p class="hello-sub">运行在 NovaOS 沙箱 iframe 中</p>
        </div>
        <span class="chip accent">.napkg</span>
      </header>
      <label class="hello-label" for="hello-note">草稿（自动记住，保存到主目录的「文档」）</label>
      <textarea id="hello-note" class="input hello-note" placeholder="在这里输入…"></textarea>
      <div class="hello-actions">
        <button id="hello-save" class="btn primary" type="button">保存到文档</button>
        <button id="hello-clear" class="btn" type="button">清空</button>
        <span id="hello-count" class="hello-count"></span>
        <span id="hello-status" class="hello-status" role="status"></span>
      </div>
    `;

    const note = root.querySelector('#hello-note');
    const count = root.querySelector('#hello-count');
    const status = root.querySelector('#hello-status');
    const saved = ctx.settings.get('draft', '');
    note.value = typeof saved === 'string' ? saved : '';

    let settingTimer = 0;
    const showError = (prefix, err) => {
      status.textContent = `${prefix}：${err?.message || err}`;
    };
    const refresh = () => {
      const s = summarize(note.value);
      count.textContent = `${s.chars} 字符 · ${s.lines} 行`;
    };
    const rememberDraft = () => {
      clearTimeout(settingTimer);
      settingTimer = setTimeout(() => {
        ctx.settings.set('draft', note.value)
          .then(() => { status.textContent = '草稿已自动记住'; })
          .catch((err) => showError('草稿记忆失败', err));
      }, 300);
    };

    const getState = () => {
      const s = summarize(note.value);
      return { text: note.value, chars: s.chars, lines: s.lines };
    };
    const setText = (value) => {
      note.value = String(value ?? '');
      refresh();
      rememberDraft();
      const s = summarize(note.value);
      return `已更新草稿（${s.chars} 字符 / ${s.lines} 行）`;
    };
    const save = async () => {
      const path = `${ctx.home}/文档/${ctx.app.id}-note.txt`;
      await ctx.vfs.ensureDir(`${ctx.home}/文档`);
      await ctx.vfs.write(path, note.value);
      status.textContent = `已保存：${path}`;
      if (ctx.has('notify')) await ctx.notify.push({ title: '已保存', body: path });
      return path;
    };

    note.addEventListener('input', () => {
      refresh();
      rememberDraft();
    });

    root.querySelector('#hello-save').addEventListener('click', async () => {
      try {
        await save();
      } catch (err) {
        showError('保存失败', err);
      }
    });

    root.querySelector('#hello-clear').addEventListener('click', async () => {
      note.value = '';
      refresh();
      clearTimeout(settingTimer);
      try {
        await ctx.settings.set('draft', '');
        status.textContent = '已清空草稿';
      } catch (err) {
        showError('清空失败', err);
      }
      note.focus();
    });

    ctx.win.body.append(root);
    refresh();

    return {
      destroy() {
        clearTimeout(settingTimer);
      },
      getState,
      setText,
      save,
    };
  },
};
