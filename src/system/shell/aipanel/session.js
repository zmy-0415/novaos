/* AI 面板：会话管理
 * 列表 / 新建 / 切换 / 按项目过滤 / 清空 / 持久化（/home/<user>/AI 会话/*.json）/ 即焚。
 * 隐私契约：ai.history=false 时不落盘，关面板即焚（burn）。
 */
import { vfs } from '../../services/fs.js';
import { users } from '../../services/users.js';
import { settings } from '../../services/settings.js';
import { showMenu } from '../../sdk/menu.js';
import { notify } from '../../services/notify.js';

const MAX_SESSIONS = 30;
const sessionDir = () => `${users.homeOf()}/AI 会话`;

function slug(text) {
  const s = String(text || '').trim().slice(0, 20).replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '');
  return s || '会话';
}

const newSessionObj = () => ({ id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, title: '新会话', created: Date.now(), messages: [] });

export const sessionMethods = {
  ensureSession() {
    if (this.cur < 0 || !this.sessions[this.cur]) {
      this.sessions.unshift(newSessionObj());
      this.cur = 0;
    }
    return this.sessions[this.cur];
  },

  newSession() {
    if (this._busy) this.stop();
    this.sessions.unshift(newSessionObj());
    this.cur = 0;
    this.ctx = null;
    this.renderAll();
    this.input.focus();
  },

  /** 当前项目根：读代码工作台的会话文件（未开过工作台则为 null） */
  async currentProject() {
    try {
      const d = JSON.parse(await vfs.read('/system/workbench.json'));
      return (d && typeof d.root === 'string') ? d.root : null;
    } catch { return null; }
  },

  showSessions() {
    const r = (this.btnListEl || this.root).getBoundingClientRect();
    const s = this.sessions[this.cur];
    const proj = this._projFilter;   // null=全部；字符串=只看该项目
    const pairs = this.sessions
      .map((x, i) => ({ x, i }))
      .filter(({ x }) => !proj || x.project === proj);
    showMenu(r.left, r.bottom + 6, [
      { label: '➕ 新建会话', icon: 'plus', action: () => this.newSession() },
      {
        label: proj ? `只看项目 ${proj.split('/').filter(Boolean).pop() || proj}（点击恢复全部）` : '只看当前项目',
        icon: 'search',
        action: async () => {
          if (proj) { this._projFilter = null; }
          else {
            const p = await this.currentProject();
            this._projFilter = p || null;
            if (!p) notify.push({ title: '未检测到项目', body: '先在代码工作台选择项目目录。', icon: 'info', source: 'AI 助手' });
          }
          this.showSessions();
        },
      },
      { sep: true },
      ...(pairs.length
        ? pairs.map(({ x, i }) => ({
          label: `${(x.title || '新会话').slice(0, 24)}${x.project ? ' · ' + x.project.split('/').filter(Boolean).pop() : ''}`,
          icon: i === this.cur ? 'check' : 'file-text',
          action: () => { this.cur = i; this.renderAll(); },
        }))
        : [{ label: proj === null ? '（暂无历史会话）' : '（该项目下没有会话）', icon: 'info', action: () => { } }]),
      ...(s?.messages?.length ? [{ sep: true }, { label: '清空当前会话', icon: 'trash', danger: true, action: () => this.clearCurrent() }] : []),
    ]);
  },

  /* ---------- 会话持久化 ---------- */

  async loadSessions() {
    this.sessions = [];
    try {
      const items = await vfs.list(sessionDir());
      const files = items.filter(n => n.type === 'file' && n.name.endsWith('.json'));
      const loaded = [];
      for (const f of files.slice(0, 40)) {
        try {
          const data = JSON.parse(await vfs.read(`${sessionDir()}/${f.name}`));
          if (data && Array.isArray(data.messages)) {
            data._file = f.name;
            loaded.push(data);
          }
        } catch { /* 单个损坏文件跳过 */ }
      }
      loaded.sort((a, b) => (b.created || 0) - (a.created || 0));
      this.sessions = loaded.slice(0, MAX_SESSIONS);
    } catch { /* 目录不存在 */ }
    this.cur = this.sessions.length ? 0 : -1;
  },

  async persistSession(s) {
    if (!settings.get('ai.history', true)) return;   // 即焚模式不落盘
    try {
      await vfs.ensureDir(sessionDir());
      const name = `${new Date(s.created).toISOString().slice(0, 19).replace(/[:T]/g, '-')}-${slug(s.title)}.json`;
      s._file = name;
      await vfs.write(`${sessionDir()}/${name}`,
        JSON.stringify({ version: 1, id: s.id, title: s.title, created: s.created, project: s.project || null, messages: s.messages }, null, 2));
    } catch (e) { console.warn('[ai] 会话落盘失败', e); }
  },

  clearCurrent() {
    const s = this.sessions[this.cur];
    if (!s) return;
    /* 落盘的会话文件也要删掉，否则刷新后被清空的对话会原样回来 */
    if (s._file) vfs.rm(`${sessionDir()}/${s._file}`, { toTrash: false }).catch(() => { });
    s._file = null;
    s.messages = [];
    this.renderMsgs();
  },

  burn() {
    this.sessions = [];
    this.cur = -1;
    this.ctx = null;
    this.renderMsgs();
    this.renderPills();
  },
};
