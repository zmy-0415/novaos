/* 开发者工具箱：GZIP 编码/压缩 · 解码/解压（CompressionStream / DecompressionStream） */
import { el, ta, row, mainRow, btn, hint, copy, seg } from '../ui.js';

export default {
  id: 'gzip',
  name: 'GZIP',
  setup(box, ctx) {
    const supported = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
    const input = ta('输入文本（压缩）或 base64/hex（解压）…', 'grow');
    const out = ta('结果', 'grow out');
    const msg = el('div', { class: 'hint', text: supported ? '' : '⚠ 当前浏览器不支持 CompressionStream/DecompressionStream（需 Chrome 80+ / Edge 80+ / Firefox 113+）', });
    if (!supported) msg.className = 'hint err';
    let mode = ctx.args?.tab === 'dec' ? 'dec' : 'comp';
    const segEl = seg([['comp', '编码/压缩'], ['dec', '解码/解压']], mode, v => { mode = v; });

    const toHex = (bytes) => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
    const fromHex = (s) => {
      const clean = String(s).replace(/[^0-9a-fA-F]/g, '');
      const bytes = new Uint8Array(clean.length >> 1);
      for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.substr(i * 2, 2), 16);
      return bytes;
    };
    const b64enc = (bytes) => { let bin = ''; for (const b of bytes) bin += String.fromCharCode(b); return btoa(bin); };
    const b64dec = (s) => { const bin = atob(String(s).trim()); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); return bytes; };

    const compress = async () => {
      try {
        const cs = new CompressionStream('gzip');
        const stream = new Blob([new TextEncoder().encode(input.value)]).stream().pipeThrough(cs);
        const buf = new Uint8Array(await new Response(stream).arrayBuffer());
        out.value = 'base64: ' + b64enc(buf) + '\nhex: ' + toHex(buf) + `\n（原文 ${input.value.length} 字符 → ${buf.length} 字节）`;
        msg.textContent = '✓ 压缩完成'; msg.className = 'hint ok';
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    };
    const decompress = async () => {
      try {
        const s = input.value.trim();
        let bytes;
        if (/^[0-9a-fA-F\s]+$/.test(s) && s.length % 2 === 0 && !/[^0-9a-fA-F]/.test(s)) bytes = fromHex(s);
        else bytes = b64dec(s);
        const ds = new DecompressionStream('gzip');
        const stream = new Blob([bytes]).stream().pipeThrough(ds);
        const text = await new Response(stream).text();
        out.value = text;
        msg.textContent = `✓ 解压完成（${bytes.length} 字节 → ${text.length} 字符）`; msg.className = 'hint ok';
      } catch (e) { msg.textContent = '⚠ 解压失败（输入不是合法 gzip 数据？）：' + e.message; msg.className = 'hint err'; }
    };

    box.append(
      segEl.el,
      mainRow(input, out),
      row(
        btn('压缩 →', true, () => { if (supported) compress(); }),
        btn('← 解压', false, () => { if (supported) decompress(); }),
        btn('复制结果', false, () => copy(out.value)),
        btn('下载 .gz', false, () => {
          try {
            const s = input.value.trim();
            const bytes = /%/.test(s) ? new TextEncoder().encode(s) : b64dec(s);
            const url = URL.createObjectURL(new Blob([bytes], { type: 'application/gzip' }));
            const a = document.createElement('a');
            a.href = url; a.download = 'devkit.gz'; a.click();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
          } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
        }),
      ),
      msg,
    );
    if (supported && mode === 'dec') decompress();
  },
};