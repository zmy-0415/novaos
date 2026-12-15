/* 设置 · AI 服务 —— 供应商与密钥（BYOK）/ 连接测试 / 用量审计 / Agent 工具 / 隐私
 * 说明见 docs/ai-design.md §7
 *
 * 页面契约：export default { id, title, render(ctx) }
 * ctx 由 app.js 提供：{ win, args, pane, ipc, rerender(), track(off) }
 */
import { ai, AI_PROVIDERS } from '../../../system/sdk/ai.js';
import { el } from '../../../system/sdk/dom.js';
import { notify } from '../../../system/sdk/notify.js';
import { settings } from '../../../system/sdk/settings.js';
import { users } from '../../../system/sdk/users.js';
import { section, row, pageEl } from './ui.js';

export default {
  id: 'ai',
  title: 'AI 服务',

  render(ctx) {
    const cur = ai.activeId();
    const c = ai.cfg(cur);
    /** 布尔设置开关按钮：文案与危险色随当前值切换，点击翻转后整页重渲染 */
    const toggle = (key, dflt, onText, offText, danger = false) => {
      const on = settings.get(key, dflt);
      return el('button', {
        class: 'btn' + (danger && on ? ' danger' : ''),
        text: on ? onText : offText,
        onclick: () => { settings.set(key, !settings.get(key, dflt)); ctx.rerender(); },
      });
    };

    const endpointInput = el('input', { class: 'input', value: c.endpoint || '', placeholder: 'https://…/v1', style: { width: '100%' } });
    const modelInput = el('input', { class: 'input', value: c.model || '', placeholder: c.defaultModel || '模型名', style: { width: '100%' } });
    const keyInput = el('input', { class: 'input', value: c.apiKey || '', placeholder: c.keyOptional ? '可留空（本地服务）' : 'sk-…', type: 'password', style: { width: '100%' } });
    const saveCfg = () => ai.saveProvider(cur, { endpoint: endpointInput.value.trim(), model: modelInput.value.trim(), apiKey: keyInput.value.trim() });
    endpointInput.addEventListener('change', saveCfg);
    modelInput.addEventListener('change', saveCfg);
    keyInput.addEventListener('change', saveCfg);
    const eyeBtn = el('button', { class: 'btn', text: '显示', onclick: () => {
      const isPw = keyInput.type === 'password';
      keyInput.type = isPw ? 'text' : 'password';
      eyeBtn.textContent = isPw ? '隐藏' : '显示';
    } });

    const testResult = el('div', { class: 'hint', style: { marginTop: '6px', minHeight: '18px' } });
    const testBtn = el('button', { class: 'btn primary', text: '测试连接', onclick: async () => {
      saveCfg();
      testBtn.disabled = true;
      testResult.textContent = '测试中…（浏览器直连服务商，几秒内应有回音）';
      const r = await ai.test(cur);
      testBtn.disabled = false;
      if (r.ok) testResult.textContent = `✅ 连接成功（${r.model}）：${r.reply}`;
      else {
        testResult.textContent = `❌ ${r.message}`;
        if (r.code === 'AI_NETWORK') testResult.textContent += ' 该服务商可能不支持浏览器直连，可换用 DeepSeek / OpenAI / Kimi，或本地 Ollama（需 OLLAMA_ORIGINS=*）。';
      }
    } });

    /* 用量统计 */
    const usageBox = el('div');
    function renderUsage() {
      const u = ai.monthUsage();
      usageBox.innerHTML = '';
      usageBox.append(el('div', { class: 'hint', text: `本月 ${u.count} 次 · 输入 ~${u.inTokens} tokens · 输出 ~${u.outTokens} tokens` }));
      const apps = Object.entries(u.byApp).sort((a, b) => b[1].count - a[1].count).slice(0, 6);
      for (const [app, s] of apps) {
        usageBox.append(el('div', { class: 'set-row', style: { padding: '4px 0' } },
          el('span', { text: app }),
          el('span', { class: 'mono hint', text: `${s.count} 次 · ~${s.inTokens + s.outTokens} tokens` }),
        ));
      }
    }
    renderUsage();
    ctx.track(ctx.ipc.on('sys/ai-usage', () => renderUsage()));

    ctx.pane.append(pageEl(
      section('服务提供商', 'BYOK：使用你自己的 API Key，密钥只保存在本机浏览器（/system/settings.json）。浏览器直连服务商，没有中转服务器。'),
      row(el('span', { text: '服务商' }),
        el('select', {
          class: 'input', style: { width: '260px' },
          onchange: e => { ai.setActive(e.target.value); ctx.rerender(); },
        }, AI_PROVIDERS.map(p => el('option', { value: p.id, selected: p.id === cur ? 'selected' : null, text: `${p.name}${p.browserDirect === false ? '（可能不支持直连）' : ''}` })))),
      row(el('span', { text: 'API 地址' }), endpointInput),
      row(el('span', { text: '模型' }), modelInput),
      row(el('span', { text: 'API Key' }),
        el('div', { class: 'row', style: { gap: '8px', width: '100%' } }, keyInput, eyeBtn)),
      row(el('span', { text: '连接测试' }),
        el('div', { class: 'row', style: { gap: '8px' } }, testBtn)),
      el('div', { style: { paddingLeft: '8px' } }, testResult),
      section('用量审计', '按应用统计本月调用（次数与 token 估算，存于 /system/ai-usage.json）。'),
      usageBox,
      section('Agent 工具', 'AI 侧边栏可经确认卡片操作文件、管理窗口/虚拟桌面，以及用界面快照点击、填写、按键操作任意应用；默认仅限当前登录用户的主目录。'),
      el('p', { class: 'hint', text: '窗口与桌面操作：list_apps / list_windows / window / workspace。应用界面操作：ui snapshot → click / set_value / key。默认每个动作都需在确认卡上点「执行」；密码类输入框的值在快照中会隐藏。' }),
      el('p', { class: 'hint', text: `AI 的写文件指令只会落在 ${users.homeOf()}/… 之下：模型给出 /home/<别的用户名> 之类路径时会自动纠正到这个目录，而不是直接拒绝。` }),
      row(el('span', { text: 'AI 自动审批（工具调用不再逐次确认）' }),
        toggle('ai.agent.autoApprove', false, '已开启（点击关闭）', '默认关闭（点击开启）', true)),
      el('p', { class: 'hint', text: '开启后，AI 面板发起的工具调用（写文件、执行命令、操作窗口/界面、调用应用方法）会自动依次执行并把结果回传模型，不再逐张弹出确认卡；路径授权范围、512KB 写入上限等限制仍然生效。请只在可信任务中开启；可随时在 AI 面板顶部或此处关闭，关闭后尚未执行的卡片恢复逐次确认。' }),
      row(el('span', { text: 'Agent 项目模式（读写 /mnt 挂载目录 + 本机执行命令）' }),
        toggle('ai.agent.hostScope', false, '已开启（点击关闭）', '默认关闭（点击开启）', true)),
      el('p', { class: 'hint', text: '开启后 AI 可读写 /mnt 下的本机项目并请求执行本机命令（exec 工具，需宿主桥接）。是否逐次确认由「AI 自动审批」开关决定；请只在可信项目上开启。' }),
      section('隐私'),
      row(el('span', { text: '保留 AI 会话历史' }),
        toggle('ai.history', true, '保留（点击改为即焚）', '关闭即焚（点击改为保留）')),
      row(el('span', { text: '导出备份包含 API Key' }),
        toggle('ai.backupIncludeKeys', false, '包含（有泄露风险）', '默认剥除', true)),
      row(el('span', { text: '首次使用隐私告知' }),
        el('button', { class: 'btn', text: '重新显示', onclick: () => { settings.set('ai.privacyAcked', false); notify.push({ title: 'AI 隐私告知', body: '下次打开 AI 侧边栏（Meta+A）时会再次显示。', icon: 'sparkle', source: '设置' }); } })),
      el('p', { class: 'hint', text: '风险提示：密钥为明文本机存储，请勿在共享设备保存；用户应用需先授权「AI 调用」权限，且每次登录后首次调用会再次向你确认。' }),
    ));
  },
};
