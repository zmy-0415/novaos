/* NovaOS 服务 —— 系统 Cron / 定时任务
 * 任务持久化于 /system/cron.json（全局 + owner 归属字段，按用户隔离视图）。
 * 每分钟对齐检查：对每个任务用 devkit 的 cron 解析器（g2_cron.js）算"上次触发后的
 * 下一次触发时间"，到点即触发；标签页未开的错过任务按策略补发一次（超过容忍窗口则跳过）。
 * 与 tablock 协同：仅持锁标签执行任务，多标签/多实例不会重复触发。
 * 任务类型：notify（通知）/ open（打开应用）/ command（终端命令）/ backup（立即快照）。
 */
import { vfs } from './fs.js';
import { users } from './users.js';
import { tabLock } from './tablock.js';
import { parseCron, nextRuns } from '../../kernel/cron.js';

const CRON_PATH = '/system/cron.json';
const TICK_MS = 15000;                 // 每分钟至少对齐一次检查（余量 45s）
const CATCHUP_WINDOW_MS = 10 * 60000;  // 错过超过 10 分钟不再补发

export const TASK_TYPES = {
  notify: { label: '通知', desc: '弹出系统通知（标题 + 正文）' },
  open: { label: '打开应用', desc: '启动指定应用（可带参数）' },
  command: { label: '终端命令', desc: '在终端执行一条命令' },
  backup: { label: '立即快照', desc: '触发一次系统快照备份' },
};

class Scheduler {
  tasks = [];
  _timer = null;
  _started = false;

  async init() {
    await this._load();
    if (!this._started) {
      this._started = true;
      this._timer = setInterval(() => this.tick().catch(e => console.warn('[scheduler] tick', e)), TICK_MS);
    }
    return this;
  }

  stop() { clearInterval(this._timer); this._started = false; }

  async _load() {
    try {
      const data = JSON.parse(await vfs.read(CRON_PATH));
      this.tasks = Array.isArray(data?.tasks) ? data.tasks : [];
    } catch { this.tasks = []; }
  }
  async _save() {
    await vfs.ensureDir('/system');
    await vfs.write(CRON_PATH, JSON.stringify({ tasks: this.tasks }, null, 2));
  }

  /* ---------------- 对外 API ---------------- */

  /** 解析校验；返回 { ok, error } */
  validate(expr) {
    const p = parseCron(expr);
    return { ok: p.ok, error: p.error };
  }

  /** 任务列表（默认只看当前用户 + 全局任务） */
  list({ all = false } = {}) {
    const me = users.currentUser()?.name ?? null;
    return this.tasks
      .filter(t => all || t.owner == null || t.owner === me)
      .map(t => this.describe(t));
  }

  describe(t) {
    const p = parseCron(t.cron);
    const next = this.nextRun(t);
    return {
      id: t.id, name: t.name, cron: t.cron, type: t.type, payload: t.payload,
      owner: t.owner ?? '(全局)', valid: p.ok, error: p.error,
      lastFired: t.lastFired || null,
      next: next ? next.getTime() : null,
      nextText: next ? `${String(next.getHours()).padStart(2, '0')}:${String(next.getMinutes()).padStart(2, '0')}` : '—',
    };
  }

  nextRun(t, from = new Date()) {
    const runs = nextRuns(t.cron, new Date(t.lastFired || t.createdAt || Date.now() - 60000), 1);
    return runs[0] || null;
  }

  /**
   * 添加任务。type ∈ notify|open|command|backup；owner 缺省 = 当前用户（传 null 为全局）。
   * 返回任务描述对象；cron 非法抛错。
   */
  async add({ name, cron, type, payload = {}, owner }) {
    const p = parseCron(cron);
    if (!p.ok) throw new Error(`cron 表达式无效：${p.error}`);
    if (!TASK_TYPES[type]) throw new Error(`未知任务类型：${type}（可用：${Object.keys(TASK_TYPES).join('/')}）`);
    const me = users.currentUser()?.name ?? null;
    const task = {
      id: `cr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
      name: String(name || '').trim() || `${TASK_TYPES[type].label}·${cron}`,
      cron: String(cron).trim(),
      type,
      payload,
      owner: owner === undefined ? me : owner,
      createdAt: Date.now(),
      lastFired: 0,
    };
    this.tasks.push(task);
    await this._save();
    return this.describe(task);
  }

  /* 归属校验：/system/cron.json 全盘可读，任务 id 会泄露；只允许操作自己的任务与全局任务 */
  _assertOwner(t) {
    const me = users.currentUser()?.name ?? null;
    if (t.owner != null && t.owner !== me) throw new Error(`无权操作其他用户的任务：${t.id}`);
  }

  async remove(id) {
    const t = this.tasks.find(x => x.id === id);
    if (!t) throw new Error(`任务不存在：${id}`);
    this._assertOwner(t);
    this.tasks = this.tasks.filter(x => x.id !== id);
    await this._save();
  }

  /** 手动立即触发（不计入补发策略，等价于到点执行） */
  async runNow(id) {
    const t = this.tasks.find(x => x.id === id);
    if (!t) throw new Error(`任务不存在：${id}`);
    this._assertOwner(t);
    await this._fire(t, true);
    t.lastFired = Date.now();
    await this._save();
  }

  /* ---------------- 调度核心 ---------------- */

  /**
   * 对齐检查：对每个到期任务触发一次。
   * catch-up 策略：上次触发的下一次运行时间已过 → 立即补发一次；
   * 但错过超过 CATCHUP_MAX_MS 的任务视为过期，静默跳过（把 lastFired 推进到现在）。
   * @param nowMs 可注入的当前时间（测试用），缺省 Date.now()
   */
  async tick(nowMs = Date.now()) {
    if (this._busy) return;
    /* 多标签协同：只有持锁标签触发任务，只读标签绝不触发（避免重复 toast / 重复快照） */
    if (!tabLock.acquired || tabLock.readOnly) return;
    this._busy = true;
    try {
      if (!(await vfs.exists(CRON_PATH))) return;
      const me = users.currentUser()?.name ?? null;
      let dirty = false;
      for (const t of [...this.tasks]) {
        const p = parseCron(t.cron);
        if (!p.ok) continue;   // 表达式损坏：跳过不崩溃
        /* 只处理属于当前用户（或全局）的任务 */
        if (t.owner != null && t.owner !== users.currentUser()?.name) continue;
        const due = nextRuns(t.cron, new Date(t.lastFired || (t.createdAt || nowMs - 60000)), 1)[0];
        if (!due) continue;
        const dueMs = due.getTime();
        if (dueMs > nowMs) continue;   // 未到期
        if (nowMs - dueMs > CATCHUP_WINDOW_MS) {   // 错过太久：跳过并推进游标
          t.lastFired = nowMs;
          dirty = true;
          console.warn(`[scheduler] 任务 "${t.name}" 错过触发点超过容忍窗口，已跳过`);
          continue;
        }
        await this._fire(t);
        t.lastFired = nowMs;
        dirty = true;
      }
      if (dirty) await this._save();
    } finally {
      this._busy = false;
    }
  }

  async _fire(t, manual = false) {
    console.log(`[scheduler] 触发任务 "${t.name}"（${t.type}${manual ? ' · 手动' : ''}）`);
    try {
      switch (t.type) {
        case 'notify': {
          const { notify } = await import('./notify.js');
          notify.push({ title: t.payload?.title || t.name, body: t.payload?.body || '', icon: 'clock', source: '定时任务' });
          break;
        }
        case 'open': {
          const { registry } = await import('./apps.js');
          await registry.launch(t.payload?.appId, t.payload?.args || {});
          break;
        }
        case 'command': {
          const { registry } = await import('./apps.js');
          await registry.launch('terminal', { run: String(t.payload?.command || '') });
          break;
        }
        case 'backup': {
          const { snapshot } = await import('./backup.js');
          await snapshot();
          break;
        }
        default: console.warn('[scheduler] 未知任务类型', t.type);
      }
      t.lastFiredAt = Date.now();
    } catch (e) {
      console.warn(`[scheduler] 任务 "${t.name}" 执行失败:`, e?.message || e);
      const { notify } = await import('./notify.js');
      notify.push({ title: `定时任务失败：${t.name}`, body: String(e?.message || e), icon: 'alert', source: '定时任务' });
    }
  }
}

export const scheduler = new Scheduler();
