/* 开发者工具箱：应用脚手架 —— 填表生成 /apps/<id>/（app.json + main.js），写完即可启动
 * 模板只用 ctx 提供的受守卫能力（ctx.vfs / ctx.notify / ctx.ipc…），不直接 import 内核模块，
 * 这样生成的应用天然符合权限模型。
 */
import { el, inp, row, btn, hint, sel, check, ta } from '../ui.js';
import { registry } from '../../../system/sdk/apps.js';
import { vfs } from '../../../system/sdk/fs.js';
import { modal } from '../../../system/sdk/modal.js';
import { notify } from '../../../system/sdk/notify.js';
import { validateManifest, ManifestError } from '../../../system/sdk/pkgmanifest.js';

const APPS_DIR = '/apps';
const PERM_OPTS = [
  ['vfs.read', '读文件（主目录之外）'],
  ['vfs.write', '写文件（主目录之外）'],
  ['net', '网络访问'],
  ['notify', '系统通知'],
  ['sound', '播放声音'],
  ['clipboard', '剪贴板'],
  ['ai', 'AI 调用'],
  ['host', '本机文件（/mnt）'],
];

const TPL_BLANK = (m) => `/* ${m.title} —— 由「开发者工具箱 → 应用脚手架」生成
 * 入口约定：default 导出 { id, setup(ctx) }；setup 返回的对象可带 destroy()/onCloseRequest()。
 * 能力一律走 ctx（已按授权守卫）：ctx.vfs / ctx.notify / ctx.sound / ctx.clipboard / ctx.net / ctx.ai / ctx.ipc
 */
export default {
  id: ${JSON.stringify(m.id)},
  title: ${JSON.stringify(m.title)},

  setup(ctx) {
    const { win } = ctx;
    const root = document.createElement('div');
    root.style.cssText = 'padding:16px;font-size:13px;line-height:1.7';
    root.innerHTML = '<h3>${m.title}</h3><p>把这里换成你的界面。</p>';
    win.body.append(root);

    return {
      destroy() { /* 窗口关闭时清理定时器/监听 */ },
    };
  },
};
`;

const TPL_TOOL = (m) => `/* ${m.title} —— 由「开发者工具箱 → 应用脚手架」生成
 * 典型小工具：输入 → 处理 → 输出。文件读写用 ctx.vfs（主目录内自由，主目录外需声明权限）。
 * 应用运行在沙箱 iframe 内：不能 import 系统模块，也不能 import 包外文件；
 * 系统能力只经 ctx 下发（ctx.vfs / ctx.settings / ctx.notify / ctx.net.fetch / ctx.ipc）。
 */

export default {
  id: ${JSON.stringify(m.id)},
  title: ${JSON.stringify(m.title)},

  setup(ctx) {
    const { win } = ctx;
    const box = document.createElement('div');
    box.style.cssText = 'display:flex;flex-direction:column;gap:8px;padding:12px;height:100%;box-sizing:border-box';
    box.innerHTML = \`
      <textarea class="input" style="flex:1;resize:none" placeholder="在这里输入…"></textarea>
      <div style="display:flex;gap:8px">
        <button class="btn primary">处理</button>
        <button class="btn">保存结果</button>
      </div>
      <pre class="mono" style="flex:1;margin:0;overflow:auto;white-space:pre-wrap"></pre>
    \`;
    const input = box.querySelector('textarea');
    const [btnRun, btnSave] = box.querySelectorAll('button');
    const out = box.querySelector('pre');

    const run = () => {
      /* TODO: 把 input.value 换成你的处理逻辑 */
      out.textContent = input.value.toUpperCase();
    };
    btnRun.addEventListener('click', run);
    btnSave.addEventListener('click', async () => {
      const target = \`\${ctx.home}/文档/${m.id}-输出.txt\`;
      try {
        await ctx.vfs.write(target, out.textContent);
        ctx.notify.push({ title: '已保存', body: target, icon: 'save' });
      } catch (e) {
        out.textContent = '保存失败：' + e.message;
      }
    });

    win.body.append(box);
    return { destroy() { /* 无需清理 */ } };
  },
};
`;

const TEMPLATES = [
  ['blank', '空白窗口', TPL_BLANK],
  ['tool', '输入 → 处理 → 输出小工具', TPL_TOOL],
];

export default {
  id: 'appscaffold',
  name: '应用脚手架',
  setup(box) {
    const idInp = inp({ value: 'my-tool', placeholder: '小写字母开头，2-32 位，如 my-tool' });
    const titleInp = inp({ value: '我的小工具', placeholder: '显示名称，1-40 字符' });
    const iconInp = inp({ value: '🛠️', placeholder: 'emoji 或单字符' });
    const verInp = inp({ value: '1.0.0', placeholder: '1.0.0' });
    const wInp = inp({ value: '520', type: 'number' });
    const hInp = inp({ value: '380', type: 'number' });
    const tplSel = sel(TEMPLATES.map(([v, l]) => [v, l]));
    const permBoxes = PERM_OPTS.map(([id, label]) => {
      const lab = check(label, false, refresh);   // check() 返回 <label>，勾选状态读其中的 input
      return { id, lab, get checked() { return lab.querySelector('input').checked; } };
    });
    const stat = hint('填写后自动预览；点「生成到 /apps」写盘');
    const preview = ta('', 'dev-ta');
    preview.readOnly = true;
    preview.style.height = '260px';

    let manifest = null;

    function current() {
      const perms = permBoxes.filter(p => p.checked).map(p => p.id);
      const raw = {
        id: idInp.value.trim(),
        title: titleInp.value.trim(),
        version: verInp.value.trim(),
        icon: iconInp.value.trim() || undefined,
        permissions: perms,
        window: { width: Number(wInp.value) || 520, height: Number(hInp.value) || 380, resizable: true },
      };
      if (!raw.icon) delete raw.icon;
      return raw;
    }

    function refresh() {
      try {
        manifest = validateManifest(current());
        const tpl = TEMPLATES.find(([v]) => v === tplSel.value)[2];
        preview.value = `// ${APPS_DIR}/${manifest.id}/app.json\n${JSON.stringify(manifest, null, 2)}\n\n` +
          `// ${APPS_DIR}/${manifest.id}/${manifest.entry}\n${tpl(manifest)}`;
        stat.textContent = `将写入 ${APPS_DIR}/${manifest.id}/（app.json + ${manifest.entry}）`;
        stat.className = 'hint ok';
        return true;
      } catch (e) {
        manifest = null;
        preview.value = '';
        stat.textContent = '⚠ ' + (e instanceof ManifestError ? e.message : String(e?.message || e));
        stat.className = 'hint err';
        return false;
      }
    }

    async function generate() {
      if (!refresh()) return;
      const dir = `${APPS_DIR}/${manifest.id}`;
      if (vfs.exists(`${dir}/app.json`)) {
        const ok = await modal.confirm({
          title: '覆盖已有应用？',
          message: `${dir} 已存在，继续会重写 app.json 与 ${manifest.entry}。`,
          okText: '覆盖', danger: true,
        });
        if (!ok) return;
      }
      const tpl = TEMPLATES.find(([v]) => v === tplSel.value)[2];
      try {
        await vfs.ensureDir(dir);
        await vfs.write(`${dir}/app.json`, JSON.stringify(manifest, null, 2));
        await vfs.write(`${dir}/${manifest.entry}`, tpl(manifest));
        const apps = await registry.rescan();
        stat.textContent = `已生成并注册：${apps.some(a => a.id === manifest.id) ? '成功' : '注册表里没找到（看下方错误）'}`;
        stat.className = 'hint ok';
        notify.push({ title: '应用已生成', body: dir, icon: 'grid', source: '应用脚手架' });
      } catch (e) {
        stat.textContent = '⚠ 写入失败：' + String(e?.message || e);
        stat.className = 'hint err';
      }
    }

    const openEditor = () => {
      if (!manifest) return;
      import('../../../system/sdk/index.js').then(m => m.openPath(`${APPS_DIR}/${manifest.id}/${manifest.entry}`)).catch(() => { });
    };
    const launchIt = () => { if (manifest) registry.launch(manifest.id).catch(() => { }); };

    box.append(
      row(el('span', { text: '应用 id' }), idInp, el('span', { text: '名称' }), titleInp),
      row(el('span', { text: '图标' }), iconInp, el('span', { text: '版本' }), verInp,
        el('span', { text: '宽' }), wInp, el('span', { text: '高' }), hInp),
      row(el('span', { text: '模板' }), tplSel),
      el('div', { class: 'dev-row', style: { flexWrap: 'wrap', gap: '10px' } },
        el('span', { text: '权限' }),
        ...permBoxes.map(p => p.lab),
      ),
      row(btn('生成到 /apps', true, generate), btn('打开入口文件', false, openEditor), btn('启动应用', false, launchIt)),
      stat,
      preview,
    );
    for (const i of [idInp, titleInp, iconInp, verInp, wInp, hInp]) i.addEventListener('input', refresh);
    tplSel.addEventListener('change', refresh);
    refresh();
  },
};
