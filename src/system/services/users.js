/* NovaOS 系统层 —— 用户与认证（存于 /system/users.json）
 * 密码存储：PBKDF2-SHA256 加盐慢哈希（≥10 万次迭代，随机 16 字节盐）。
 * 新条目格式：pass: { algo, salt, iterations, hash }；旧条目 passHash 为裸 hex（无盐 SHA-256）。
 * 兼容迁移：旧格式登录校验成功后立即用新算法重哈希并落盘。
 *
 * 分层说明：口令算法在内核（kernel/auth.js，纯计算），账户与主目录属于系统策略，
 * 因此本模块住在系统层，依赖文件系统服务而不是内核单例。
 */
import { vfs } from './fs.js';
import { hashPassword, verifyPassword, secureCryptoAvailable } from '../../kernel/auth.js';
import { setCryptoProvider } from '../../kernel/auth.js';
import { createCrypto } from '../../driver/crypto.web.js';

const USERS_PATH = '/system/users.json';
const PBKDF2_ITERATIONS = 120000;

/* 认证降级原因（null = 正常）。以前是静默的：非安全上下文下没人知道自己其实在用
   伪随机盐和 djb2 摘要，看起来"登录正常"。现在统一记录，由外壳提示。 */
let authWeakness = null;

/* 旧版无盐摘要（仅用于存量用户迁移校验，不再对外新增） */
async function legacyDigest(text) {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  } catch {
    authWeakness = '当前不是安全上下文（https 或回环之外），旧账号摘要退化为 djb2';
    return 'djb2_' + (() => { let h = 5381; for (const c of text) h = ((h << 5) + h + c.charCodeAt(0)) >>> 0; return h.toString(16); })();
  }
}

class Users {
  current = null;
  async init() {
    /* 把平台加密能力注入内核（非安全上下文时内核会记录降级原因） */
    try { setCryptoProvider(createCrypto()); } catch { /* 旧环境忽略 */ }
    let users = [];
    try {
      const raw = await vfs.read(USERS_PATH);
      users = JSON.parse(raw);
    } catch { /* 首次开机 */ }
    if (!Array.isArray(users) || users.length === 0) {
      users = [{ id: 'u1', name: 'User', pass: await hashPassword(''), avatarHue: 205, created: Date.now() }];
      this.users = users;   // 先挂内存态再落盘：_save 序列化 this.users
      await this._save();
    }
    this.users = users;
  }
  async _save(list) { await vfs.write(USERS_PATH, JSON.stringify(list ?? this.users, null, 2)); }
  list() { return this.users.map(u => ({ ...u, passHash: undefined, pass: undefined })); }
  get(id) { return this.users.find(u => u.id === id); }
  hashPass(pw) { return hashPassword(pw, { iterations: PBKDF2_ITERATIONS }); }

  /** 认证降级原因（null 表示 WebCrypto 可用且未触发旧摘要回退） */
  authWeakness() {
    if (!authWeakness && !secureCryptoAvailable()) {
      authWeakness = '当前不是安全上下文，密码盐来自伪随机数（Math.random）';
    }
    return authWeakness;
  }

  async verify(name, pass) {
    const u = this.users.find(x => x.name.toLowerCase() === String(name).toLowerCase());
    if (!u) return null;
    if (u.pass && u.pass.algo === 'PBKDF2-SHA256') {
      return (await verifyPassword(pass, u.pass)) ? u : null;
    }
    /* 旧格式（裸 hex / djb2）：校验通过后立即升级为加盐慢哈希并落盘 */
    const ok = u.passHash === await legacyDigest(pass);
    if (!ok) return null;
    try {
      u.pass = await this.hashPass(pass);
      delete u.passHash;
      await this._save();
      console.log(`[users] 用户 "${u.name}" 密码已迁移为 PBKDF2 加盐哈希`);
    } catch (e) { console.warn('[users] 密码迁移失败（登录不受影响）:', e); }
    return u;
  }

  async create(name, pass, avatarHue = Math.floor(Math.random() * 360)) {
    if (!name?.trim()) throw new Error('用户名不能为空');
    if (this.users.some(u => u.name.toLowerCase() === name.toLowerCase())) throw new Error('用户已存在');
    const u = { id: `u${Date.now().toString(36)}`, name: name.trim(), pass: await this.hashPass(pass ?? ''), avatarHue, created: Date.now() };
    this.users.push(u);
    await this._save();
    await vfs.ensureDir(this.homeOf(u));
    await vfs.ensureDir(`${this.homeOf(u)}/桌面`);
    return { ...u, pass: undefined };
  }
  async setPassword(id, newPass) {
    const u = this.users.find(x => x.id === id);
    if (!u) throw new Error('用户不存在');
    u.pass = await this.hashPass(newPass ?? '');
    delete u.passHash;
    await this._save();
  }
  async rename(id, newName) {
    const u = this.users.find(x => x.id === id);
    if (!u) throw new Error('用户不存在');
    newName = String(newName).trim();
    if (!newName) throw new Error('用户名不能为空');
    if (this.users.some(x => x.id !== id && x.name.toLowerCase() === newName.toLowerCase())) throw new Error('用户已存在');
    const oldHome = this.homeOf(u);
    u.name = newName;
    const newHome = this.homeOf(u);
    try { await vfs.rename(oldHome, newHome); } catch { /* 旧主目录不存在则跳过迁移 */ }
    await vfs.ensureDir(newHome);
    await this._save();
    return u;
  }
  async remove(id) {
    if (this.users.length <= 1) throw new Error('至少保留一个用户');
    this.users = this.users.filter(u => u.id !== id);
    if (this.current?.id === id) this.current = null;
    await this._save();
  }
  homeOf(user) {
    const u = user || this.current;
    return u ? `/home/${u.name}` : '/home';
  }
  setCurrent(user) { this.current = user; }
  currentUser() { return this.current; }
}

export const users = new Users();
