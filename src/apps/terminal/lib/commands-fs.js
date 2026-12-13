/* 终端：文件系统类命令（ls / cd / cat / grep / …）
 * 所有终端私有状态都从 core 显式取：cwd、home、resolvePath、print/printText。 */
import { escapeHtml } from '../../../system/sdk/dom.js';
import { fmtBytes, fmtTime } from '../../../system/sdk/env.js';
import { openPath } from '../../../system/sdk/fileops.js';
import { vfs } from '../../../system/sdk/fs.js';
import { TRASH_ID, isDataUrl, dataUrlToBytes } from '../../../system/sdk/vfs-model.js';

/** 读文本文件；是二进制（data URL）时打印提示并返回 null */
async function readText(core, p, label) {
  let t;
  try { t = await vfs.read(p); }
  catch (e) { core.printText(`${label}: ${e.message}`); return null; }
  if (isDataUrl(t)) { core.printText(`${label}: ${p} 是二进制文件（${fmtBytes(dataUrlToBytes(t).length)}）`); return null; }
  return t;
}

/** head / tail 共用：-n 行数 或 -行数，缺省 10 行 */
async function headTail(core, a, which) {
  let n = 10;
  const files = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '-n' && a[i + 1]) n = Math.max(1, parseInt(a[++i], 10) || 10);
    else if (/^-\d+$/.test(a[i])) n = Math.max(1, parseInt(a[i].slice(1), 10) || 10);
    else files.push(a[i]);
  }
  if (!files.length) return core.printText(`用法: ${which} [-n 行数] <文件>`);
  for (const f of files) {
    const text = await readText(core, core.resolvePath(f), which);
    if (text === null) continue;
    if (files.length > 1) core.print(`<span class="t-dim">==> ${escapeHtml(f)} <==</span>`);
    const lines = text.split('\n');
    core.printText((which === 'head' ? lines.slice(0, n) : lines.slice(-n)).join('\n'));
  }
}

export function createFsCommands(core) {
  return {
    ls: {
      desc: '列出目录内容（-l 详情 / -a 含隐藏）', usage: 'ls [-l] [-a] [路径]',
      run(a) {
        const flags = a.filter(x => x.startsWith('-'));
        const long = flags.some(f => f.includes('l'));
        const all = flags.some(f => f.includes('a'));
        const arg = a.find(x => !x.startsWith('-'));
        const target = arg ? core.resolvePath(arg) : core.cwd;
        return vfs.list(target, { hidden: all }).then(list => {
          if (!list.length) return core.printText('(空)');
          if (!long) {
            core.print(list.map(n => n.type === 'dir'
              ? `<span class="t-dir">${escapeHtml(n.name)}/</span>`
              : escapeHtml(n.name)).join('  '));
            return;
          }
          core.print(list.map(n => {
            const size = n.type === 'dir' ? '-' : fmtBytes(n.size || 0);
            const name = n.type === 'dir'
              ? `<span class="t-dir">${escapeHtml(n.name)}/</span>`
              : escapeHtml(n.name);
            return `<span class="t-dim">${escapeHtml(fmtTime(n.modified))}</span>  ${size.padStart(9)}  ${name}`;
          }).join('<br>'));
        }).catch(e => core.printText(`ls: ${e.message}`));
      },
    },
    cd: {
      desc: '切换目录（cd - 回到上一个目录）', usage: 'cd [目录]',
      async run(a) {
        const t = a[0] === '-' ? (core.prevCwd || core.cwd) : (a[0] ? core.resolvePath(a[0]) : core.home());
        /* 挂载目录的子路径可能还没进缓存，必须走 statAsync，同步 stat 会误报不存在 */
        const n = await vfs.statAsync(t).catch(() => null);
        if (!n) return core.printText(`cd: 路径不存在: ${a[0] || '~'}`);
        if (n.type !== 'dir') return core.printText(`cd: 不是目录: ${a[0]}`);
        core.setCwd(t);
      },
    },
    pwd: { desc: '显示当前目录', run() { core.printText(core.cwd); } },
    cat: {
      desc: '查看文件内容', usage: 'cat <文件…>',
      async run(a) {
        const files = a.filter(x => !x.startsWith('-'));
        if (!files.length) return core.printText('用法: cat <文件>');
        for (const f of files) {
          const text = await readText(core, core.resolvePath(f), 'cat');
          if (text === null) continue;
          core.printText(text.length > 20000 ? `${text.slice(0, 20000)}\n…（已截断，共 ${text.length} 字符）` : text);
        }
      },
    },
    echo: {
      desc: '输出文本（支持 > 与 >> 重定向）', usage: 'echo 文本 [>|>> 文件]',
      run(a, raw) {
        const m = raw.match(/^echo\s+([\s\S]*?)(?:\s(>>?)\s*(\S+))?$/);
        if (m && m[2]) {
          const text = m[1].replace(/^["']|["']$/g, '').replace(/\\n/g, '\n');
          const file = core.resolvePath(m[3]);
          (m[2] === '>>' ? vfs.append(file, text + '\n') : vfs.write(file, text))
            .catch(e => core.printText(`echo: ${e.message}`));
          return;
        }
        core.printText(m ? m[1].replace(/^["']|["']$/g, '') : '');
      },
    },
    touch: {
      desc: '创建空文件（已存在则不动内容）', usage: 'touch <文件>',
      async run(a) {
        if (!a[0]) return core.printText('用法: touch <文件>');
        const p = core.resolvePath(a[0]);
        const node = await vfs.statAsync(p).catch(() => null);
        if (node?.type === 'dir') return core.printText(`touch: ${a[0]} 是目录`);
        /* 已存在就什么都不做：宿主文件正文不在内存里，写空会把磁盘上的文件截断 */
        if (node) return;
        try { await vfs.write(p, ''); } catch (e) { core.printText(`touch: ${e.message}`); }
      },
    },
    mkdir: {
      desc: '创建目录', usage: 'mkdir <目录>',
      run(a) {
        if (!a[0]) return core.printText('用法: mkdir <目录>');
        vfs.mkdir(core.resolvePath(a[0]), { recursive: true }).catch(e => core.printText(`mkdir: ${e.message}`));
      },
    },
    rm: {
      desc: '删除（-r 删除目录；-f 彻底删除；本机目录须 -f）', usage: 'rm [-r] [-f] <路径>',
      async run(a) {
        const rec = a.some(x => /^-[a-z]*r/.test(x));
        const force = a.some(x => /^-[a-z]*f/.test(x));
        const target = a.find(x => !x.startsWith('-'));
        if (!target) return core.printText('用法: rm [-r] [-f] <路径>');
        const p = core.resolvePath(target);
        const node = await vfs.statAsync(p).catch(() => null);
        if (!node) return core.printText(`rm: 路径不存在: ${target}`);
        if (node.type === 'dir' && !rec) return core.printText(`rm: ${target} 是目录（使用 -r）`);
        /* 回收站容器本身不可删：普通 rm 会抛错（提示即可，别留未捕获拒绝），
           rm -f 走 rmNode 更是绕过回收站守卫直接硬删，必须同样拦截 */
        if (node.id === TRASH_ID) return core.printText('rm: 不能删除回收站本身（可在资源管理器回收站中清空）');
        /* 挂载的本机目录没有回收站，删了就是磁盘上永久消失：必须显式 -f */
        if (node.host && !force) {
          return core.printText(`rm: ${target} 在挂载的本机目录里，没有回收站，删除不可恢复；确认请加 -f`);
        }
        try {
          if (force && !node.host) await vfs.rmNode(node);
          else await vfs.rm(p, { toTrash: !force });
        } catch (e) { core.printText(`rm: ${e.message}`); }
      },
    },
    cp: {
      desc: '复制', usage: 'cp <源> <目标>',
      run(a) {
        if (a.length < 2) return core.printText('用法: cp <源> <目标>');
        vfs.cp(core.resolvePath(a[0]), core.resolvePath(a[1])).catch(e => core.printText(`cp: ${e.message}`));
      },
    },
    mv: {
      desc: '移动 / 重命名', usage: 'mv <源> <目标>',
      run(a) {
        if (a.length < 2) return core.printText('用法: mv <源> <目标>');
        vfs.mv(core.resolvePath(a[0]), core.resolvePath(a[1])).catch(e => core.printText(`mv: ${e.message}`));
      },
    },
    tree: {
      desc: '树形显示目录', usage: 'tree [路径]',
      run(a) {
        const base = core.resolvePath(a[0] || core.cwd);
        const lines = [escapeHtml(core.pretty(base))];
        const rec = async (path, prefix) => {
          let list = [];
          try { list = await vfs.list(path); } catch { return; }
          for (let i = 0; i < list.length; i++) {
            const n = list[i];
            const last = i === list.length - 1;
            lines.push(`${prefix}${last ? '└─ ' : '├─ '}${escapeHtml(n.name)}${n.type === 'dir' ? '/' : ''}`);
            if (n.type === 'dir') await rec(`${path}/${n.name}`, `${prefix}${last ? '   ' : '│  '}`);
          }
        };
        return rec(base, '').then(() => core.print(lines.join('<br>')));
      },
    },
    find: {
      desc: '按名称搜索文件', usage: 'find <关键词>',
      run(a) {
        if (!a[0]) return core.printText('用法: find <关键词>');
        const res = vfs.search(a[0], '/', 30);
        core.print(res.length ? res.map(r => `<span class="t-cyan">${escapeHtml(r.path)}</span>`).join('<br>') : '没有找到匹配项');
      },
    },
    grep: {
      desc: '在文本文件里搜索关键词（忽略大小写）', usage: 'grep <关键词> [文件|目录]',
      async run(a) {
        const q = a[0];
        if (!q) return core.printText('用法: grep <关键词> [文件|目录]');
        const target = a[1] ? core.resolvePath(a[1]) : core.cwd;
        const node = await vfs.statAsync(target).catch(() => null);
        if (node && node.type === 'file') {
          /* 指定单个文件：逐行搜（宿主文件也能搜） */
          const text = await readText(core, target, 'grep');
          if (text === null) return;
          const needle = q.toLowerCase();
          const hits = [];
          text.split('\n').forEach((line, i) => {
            if (line.toLowerCase().includes(needle)) hits.push({ no: i + 1, line: line.trim().slice(0, 300) });
          });
          if (!hits.length) return core.printText('（无匹配）');
          core.print(hits.slice(0, 200).map(h =>
            `<span class="t-dim">${h.no}:</span>  ${escapeHtml(h.line)}`).join('<br>'));
          if (hits.length > 200) core.printText(`…（共 ${hits.length} 处匹配，只显示前 200 处）`);
          return;
        }
        /* 目录：走全文索引（只覆盖 VFS 里的文本文件，挂载目录不在索引内） */
        const { searchContent } = await import('../../../system/sdk/index.js');
        const res = searchContent(q, { limit: 60 })
          .filter(r => !node || r.path === target || r.path.startsWith(`${target}/`));
        if (!res.length) return core.printText(node ? '（无匹配；挂载目录与超大文件不进全文索引，可 grep 指定单个文件）' : '（无匹配）');
        core.print(res.map(r =>
          `<span class="t-cyan">${escapeHtml(r.path)}</span><span class="t-dim">:${r.lineNo}</span>  ${escapeHtml(r.line)}`).join('<br>'));
      },
    },
    head: {
      desc: '显示文件开头', usage: 'head [-n 行数] <文件…>',
      run(a) { return headTail(core, a, 'head'); },
    },
    tail: {
      desc: '显示文件结尾', usage: 'tail [-n 行数] <文件…>',
      run(a) { return headTail(core, a, 'tail'); },
    },
    wc: {
      desc: '统计行数/词数/字节数', usage: 'wc <文件…>',
      async run(a) {
        const files = a.filter(x => !x.startsWith('-'));
        if (!files.length) return core.printText('用法: wc <文件>');
        for (const f of files) {
          let t;
          try { t = await vfs.read(core.resolvePath(f)); }
          catch (e) { core.printText(`wc: ${e.message}`); continue; }
          const bin = isDataUrl(t);
          const bytes = bin ? dataUrlToBytes(t).length : new TextEncoder().encode(t).length;
          const text = bin ? '' : t;
          core.printText(`${String(text ? text.split('\n').length : 0).padStart(6)} ${String((text.match(/\S+/g) || []).length).padStart(6)} ${String(bytes).padStart(9)}  ${f}`);
        }
      },
    },
    open: {
      desc: '打开文件或应用', usage: 'open <路径|应用ID>',
      async run(a) {
        if (!a[0]) return core.printText('用法: open <路径或应用ID>');
        const p = core.resolvePath(a[0]);
        const node = await vfs.statAsync(p).catch(() => null);
        if (node) return openPath(p, node);
        const { registry } = await import('../../../system/sdk/index.js');
        if (!registry.get(a[0])) core.printText(`open: 无法打开: ${a[0]}`);
        else registry.launch(a[0]);
      },
    },
    edit: {
      desc: '用编辑器打开文件', usage: 'edit <文件>',
      run(a) {
        const p = a[0] ? core.resolvePath(a[0]) : null;
        core.launchApp('editor', p ? { path: p } : {});
      },
    },
  };
}
