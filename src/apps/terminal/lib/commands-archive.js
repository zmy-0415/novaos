/* 终端：压缩包命令（zip / unzip）
 * 二进制在 VFS 里按 data URL 存；老版本终端 zip 写过 latin1 字符串，解压时两种都认。 */
import { escapeHtml } from '../../../system/sdk/dom.js';
import { fmtBytes } from '../../../system/sdk/env.js';
import { vfs } from '../../../system/sdk/fs.js';
import { guessMime, isBinaryNode, isDataUrl, bytesToDataUrl, dataUrlToBytes } from '../../../system/sdk/vfs-model.js';

/** 老版本终端 zip 把字节按 latin1 存进字符串，解压时仍要认 */
function latin1ToBytes(s) {
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i) & 0xFF;
  return u8;
}

export function createArchiveCommands(core) {
  return {
    zip: {
      desc: '打包目录/文件为 zip（store 模式）', usage: 'zip <路径> [输出.zip]',
      async run(a) {
        if (!a[0]) return core.printText('用法: zip <路径> [输出.zip]');
        const src = core.resolvePath(a[0]);
        const node = await vfs.statAsync(src).catch(() => null);
        if (!node) return core.printText(`zip: 路径不存在: ${a[0]}`);
        const { zipNodes } = await import('../../../system/sdk/index.js');
        const baseName = src.split('/').pop() || 'archive';
        const entries = [];
        const walk = async (p, rel) => {
          const n = await vfs.statAsync(p).catch(() => null);
          if (!n) return;
          if (n.type === 'dir') {
            entries.push({ path: rel, dir: true, modified: n.modified });
            const kids = await vfs.list(p).catch(() => []);
            for (const k of kids) await walk(`${p}/${k.name}`, `${rel}/${k.name}`);
          } else {
            /* 经 vfs.read 取内容（大文件正文在 OPFS 也能取到）；
               二进制在 VFS 里是 data URL，必须还原成字节，否则打出来的是 base64 文本 */
            const content = await vfs.read(p).catch(() => '');
            const bin = isDataUrl(content) || isBinaryNode(n.name, guessMime(n.name, n.type));
            entries.push({
              path: rel,
              data: bin ? dataUrlToBytes(content) : new TextEncoder().encode(content),
              modified: n.modified,
            });
          }
        };
        await walk(src, baseName);
        const bytes = zipNodes(entries);
        const outPath = a[1] ? core.resolvePath(a[1]) : `${core.home()}/下载/${baseName}.zip`;
        try {
          await vfs.ensureDir(outPath.split('/').slice(0, -1).join('/'));
          /* zip 是二进制：按 VFS 约定存 data URL（与导入/下载/相册一致） */
          await vfs.write(outPath, bytesToDataUrl(bytes, 'application/zip'), { mime: 'application/zip' });
          core.print(`已打包 <span class="t-cyan">${entries.length}</span> 个条目 → ${escapeHtml(outPath)}（${fmtBytes(bytes.length)}）`);
        } catch (e) { core.printText(`zip: ${e.message}`); }
      },
    },
    unzip: {
      desc: '解压 zip 到目录', usage: 'unzip <文件.zip> [目标目录]',
      async run(a) {
        if (!a[0]) return core.printText('用法: unzip <文件.zip> [目标目录]');
        const zp = core.resolvePath(a[0]);
        if (!(await vfs.statAsync(zp).catch(() => null))) return core.printText(`unzip: 文件不存在: ${a[0]}`);
        const raw = await vfs.read(zp).catch(() => '');
        const { unzip, decodeText } = await import('../../../system/sdk/index.js');
        let entries;
        try {
          /* 新约定是 data URL；老版本终端 zip 写的是 latin1 字符串，两种都认 */
          entries = unzip(isDataUrl(raw) ? dataUrlToBytes(raw) : latin1ToBytes(raw));
        } catch (e) { return core.printText(`unzip: ${e.message}`); }
        const zipName = (a[0].split('/').pop() || 'archive').replace(/\.zip$/i, '');
        const dest = a[1] ? core.resolvePath(a[1]) : `${core.home()}/下载/${zipName}`;
        let okFiles = 0;
        try {
          await vfs.ensureDir(dest);
          for (const en of entries) {
            const target = `${dest}/${en.path}`;
            if (en.dir) { await vfs.ensureDir(target); continue; }
            await vfs.ensureDir(target.split('/').slice(0, -1).join('/'));
            /* 图片/音视频/压缩包等二进制条目存 data URL（否则图片解出来是乱码、看不了）；
               文本条目按 UTF-8 还原 */
            const mime = guessMime(en.path, 'file');
            const content = isBinaryNode(en.path, mime) ? bytesToDataUrl(en.data, mime) : decodeText(en.data);
            await vfs.write(target, content, { mime });
            okFiles++;
          }
          core.print(`已解压 <span class="t-cyan">${okFiles}</span> 个文件 → ${escapeHtml(dest)}`);
        } catch (e) { core.printText(`unzip: ${e.message}`); }
      },
    },
  };
}
