/* NovaOS 图标生成器（零依赖）—— 生成 PWA 用的 192/512 PNG
 * 用法: node tools/gen-icons.mjs
 * 绘制逻辑与 index.html 的 SVG favicon 一致：渐变圆角方块 + 白色 "N"。
 * PNG 编码手写：RGBA → filter 0 → zlib.deflateSync → IHDR/IDAT/IEND + CRC32。
 */
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, '..', 'icons');
fs.mkdirSync(outDir, { recursive: true });

/* ---- PNG 编码 ---- */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crc]);
}
function encodePng(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;   // 8bit RGBA
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;   // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

/* ---- 几何：与 SVG(32 视窗) 同源，按 size 缩放 ---- */
function mix(a, b, t) { return a + (b - a) * t; }
function roundedRectSDF(x, y, half, r) {
  const qx = Math.abs(x) - half + r, qy = Math.abs(y) - half + r;
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
}
function segDist2(px, py, ax, ay, bx, by) {
  const abx = bx - ax, aby = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / (abx * abx + aby * aby)));
  const dx = px - (ax + abx * t), dy = py - (ay + aby * t);
  return Math.sqrt(dx * dx + dy * dy);
}
function drawLogo(size) {
  const s = size / 32;   // SVG 32 视窗 → 目标尺寸
  const buf = Buffer.alloc(size * size * 4);
  const ss = 3;          // 3x3 超采样抗锯齿
  const half = 16, r = 7, sw = 2.6;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let alpha = 0, white = 0;
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const px = (x + (sx + 0.5) / ss) / s - 16;   // 归一到 32 视窗坐标（中心原点）
        const py = (y + (0.5 + sy) / ss) / s - 16;
        if (roundedRectSDF(px, py, half, r) <= 0) {
          alpha++;
          // "N"：M9 23 V9（左竖）, L23 23（对角）, V9（右竖）
          const d1 = segDist2(px, py, -7, 7, -7, -7);
          const d2 = segDist2(px, py, -7, -7, 7, 7);
          const d3 = segDist2(px, py, 7, 7, 7, -7);
          if (Math.min(d1, d2, d3) <= (2.6 / 2) + 0.02) white++;
        }
      }
      const cov = alpha / (ss * ss);
      if (cov === 0) continue;
      const t = y / size;
      const R = Math.round(mix(0x4c, 0x00, t)), G = Math.round(mix(0xc2, 0x78, t)), B = Math.round(mix(0xff, 0xd4, t));
      const wRatio = alpha ? white / alpha : 0;
      const i = (y * size + x) * 4;
      buf[i] = Math.round(R + (255 - R) * wRatio);
      buf[i + 1] = Math.round(G + (255 - G) * wRatio);
      buf[i + 2] = Math.round(B + (255 - B) * wRatio);
      buf[i + 3] = Math.round(cov * 255);
    }
  }
  return buf;
}

for (const size of [192, 512]) {
  const png = encodePng(size, size, drawLogo(size));
  const file = path.join(outDir, `icon-${size}.png`);
  fs.writeFileSync(file, png);
  console.log(`OK  ${file}（${(png.length / 1024).toFixed(1)} KB）`);
}
