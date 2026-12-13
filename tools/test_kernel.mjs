/* 内核层单测 —— 不依赖浏览器、不依赖 IndexedDB 桩
 *
 * 这是分层重构最直接的收益：内核只认端口（StoragePort / BlobPort），
 * 用内存驱动就能构造一个完整的文件系统，验证语义而不受宿主环境影响。
 *
 * 运行: node tools/test_kernel.mjs
 */
import { createMemoryStorage, createMemoryStorageFactory } from '../src/driver/memory.js';
import { createVfs } from '../src/kernel/vfs/kernel.js';
import { NovaError } from '../src/kernel/errors.js';
import { basename, dirname, joinPath, normalize, isInside } from '../src/kernel/path.js';

let fail = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
  if (!cond) { fail++; process.exitCode = 1; }
}

/* ---------------- 1. 纯函数：路径 ---------------- */
check('path.basename', basename('/a/b/c.txt') === 'c.txt');
check('path.dirname', dirname('/a/b/c.txt') === '/a/b');
check('path.joinPath', joinPath('/a', 'b', 'c') === '/a/b/c');
check('path.normalize 消解 ..', normalize('/a/../b/./c') === '/b/c');
check('path.isInside 不含前缀相同的兄弟目录', isInside('/a', '/a/b') && !isInside('/a', '/ab'));

/* ---------------- 2. 内核：构造与骨架 ---------------- */
const vfs = createVfs({ storage: createMemoryStorage(), blob: createMemoryStorage().blob });
await vfs.init();
check('init：根节点就绪', !!(await vfs.stat('/')));
check('init：自动补建系统骨架', !!(await vfs.stat('/system')));

/* ---------------- 3. 基本读写 ---------------- */
await vfs.ensureDir('/home/User/文档');
await vfs.write('/home/User/文档/a.txt', '你好 NovaOS');
check('write/read 往返', (await vfs.read('/home/User/文档/a.txt')) === '你好 NovaOS');
check('stat 带 size/modified', (await vfs.stat('/home/User/文档/a.txt')).modified > 0);
await vfs.append('/home/User/文档/a.txt', ' 追加');
check('append 追加', (await vfs.read('/home/User/文档/a.txt')).endsWith('追加'));
check('list 返回子节点', (await vfs.list('/home/User/文档')).some(n => n.name === 'a.txt'));

/* ---------------- 4. 移动 / 复制 / 重命名 ---------------- */
await vfs.mkdir('/home/User/归档');
await vfs.mv('/home/User/文档/a.txt', '/home/User/归档/b.txt');
check('mv 后源消失', !(await vfs.exists('/home/User/文档/a.txt')));
check('mv 后目标存在且内容完整', (await vfs.read('/home/User/归档/b.txt')).includes('追加'));
await vfs.cp('/home/User/归档/b.txt', '/home/User/归档/c.txt');
check('cp 产生独立副本', (await vfs.read('/home/User/归档/c.txt')) === (await vfs.read('/home/User/归档/b.txt')));
await vfs.rename('/home/User/归档/c.txt', 'd.txt');
check('rename 生效', (await vfs.exists('/home/User/归档/d.txt')));

/* ---------------- 5. 回收站 ---------------- */
await vfs.rm('/home/User/归档/d.txt');
check('rm 默认进回收站', (await vfs.trashList()).some(n => n.name === 'd.txt'));
const trashed = (await vfs.trashList()).find(n => n.name === 'd.txt');
await vfs.restore(trashed.id);
check('restore 还原', (await vfs.exists('/home/User/归档/d.txt')));
await vfs.rm('/home/User/归档/d.txt');
await vfs.emptyTrash();
check('emptyTrash 清空回收站', (await vfs.trashList()).length === 0);

/* ---------------- 6. 搜索与用量（内核只做名字检索，正文检索在系统层 fsindex） ---------------- */
await vfs.write('/home/User/归档/note.md', '# 标题\nNovaOS 架构重构笔记');
const hits = vfs.search('note');
check('search 按名字命中并返回路径', hits.length > 0 && hits[0].path === '/home/User/归档/note.md', JSON.stringify(hits[0]));
check('usageStats 统计字节', vfs.usageStats('/').bytes > 0);

/* ---------------- 7. 大文件走 BlobPort ---------------- */
const blobStore = createMemoryStorage();
const vfs2 = createVfs({ storage: createMemoryStorage(), blob: blobStore.blob });
await vfs2.init();
await vfs2.ensureDir('/home/User');
const big = 'x'.repeat(1200 * 1024) + '尾部标记';
await vfs2.write('/home/User/big.txt', big);
const usage = await vfs2.blobUsage();
check('超过阈值写入大对象驱动', usage.available && usage.files === 1, JSON.stringify(usage));
check('大对象内容可完整读回', (await vfs2.read('/home/User/big.txt')).endsWith('尾部标记'));

/* ---------------- 8. 持久化：重新构造后数据仍在（端口层负责持久） ---------------- */
const factory = createMemoryStorageFactory();
const s1 = factory();
const vfsA = createVfs({ storage: s1, blob: s1.blob });
await vfsA.init();
await vfsA.ensureDir('/home/User/持久');
await vfsA.write('/home/User/持久/keep.txt', '跨会话');
await vfsA.flush();

const s2 = factory();   // 同一份底层数据，新的驱动实例
const vfsB = createVfs({ storage: s2, blob: s2.blob });
await vfsB.init();
check('flush 后重新打开仍能读到', (await vfsB.read('/home/User/持久/keep.txt')) === '跨会话');

/* ---------------- 9. 错误语义 ---------------- */
let err = null;
try { await vfs.read('/home/User/不存在.txt'); } catch (e) { err = e; }
check('读取不存在的文件抛错', !!err);
check('错误带 code（NovaError 契约）', err?.code === 'ENOENT' || err?.name === 'NovaError', err?.code || err?.name);

/* ---------------- 10. 端口形状断言 ---------------- */
const { assertPort } = await import('../src/kernel/ports.js');
let portErr = null;
try { assertPort('storage', { allNodes() { } }); } catch (e) { portErr = e; }
check('端口缺方法时早失败', !!portErr && /putNodes/.test(portErr.message));
check('内存驱动满足 StoragePort 契约', (() => {
  try { assertPort('storage', createMemoryStorage()); return true; } catch { return false; }
})());

console.log(fail ? `\nKERNEL 失败 ${fail} 项` : '\nKERNEL 全部通过（无浏览器桩）');
process.exit(fail ? 1 : 0);
