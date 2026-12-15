/* 设计白板 PNG 导出：把节点/连线画到离屏 Canvas 后写入「图片」目录 */
import { vfs } from '../../../system/sdk/fs.js';
import { modal } from '../../../system/sdk/modal.js';
import { notify } from '../../../system/sdk/notify.js';
import { users } from '../../../system/sdk/users.js';
import { bounds, center } from './model.js';

export async function exportSketchPng(sk) {
  if (!sk.nodes.length) {
    modal.alert({ title: '导出 PNG', message: '白板还是空的。' });
    return;
  }
  const pad = 40;
  const bb = bounds(sk);
  const cv = document.createElement('canvas');
  cv.width = Math.ceil(bb.w + pad * 2);
  cv.height = Math.ceil(bb.h + pad * 2);
  const g = cv.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, cv.width, cv.height);
  g.translate(pad - bb.x, pad - bb.y);
  const byId = new Map(sk.nodes.map(n => [n.id, n]));
  g.strokeStyle = '#7d8590';
  g.lineWidth = 1.6;
  for (const e of sk.edges) {
    const a = byId.get(e.from), b = byId.get(e.to);
    if (!a || !b) continue;
    const p1 = center(a), p2 = center(b);
    g.beginPath();
    g.moveTo(p1.x, p1.y);
    g.lineTo(p2.x, p2.y);
    g.stroke();
    const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
    g.beginPath();
    g.moveTo(p2.x, p2.y);
    g.lineTo(p2.x - 12 * Math.cos(ang - 0.4), p2.y - 12 * Math.sin(ang - 0.4));
    g.lineTo(p2.x - 12 * Math.cos(ang + 0.4), p2.y - 12 * Math.sin(ang + 0.4));
    g.closePath();
    g.fillStyle = '#7d8590';
    g.fill();
    if (e.label) {
      g.fillStyle = '#57606a';
      g.font = '12px sans-serif';
      g.textAlign = 'center';
      g.fillText(e.label, (p1.x + p2.x) / 2, (p1.y + p2.y) / 2 - 6);
    }
  }
  for (const n of sk.nodes) {
    g.fillStyle = n.fill === 'transparent' ? 'rgba(0,0,0,0)' : n.fill;
    g.strokeStyle = n.stroke === 'transparent' ? 'rgba(0,0,0,0)' : n.stroke;
    g.beginPath();
    if (n.type === 'ellipse') g.ellipse(n.x + n.w / 2, n.y + n.h / 2, n.w / 2, n.h / 2, 0, 0, Math.PI * 2);
    else if (n.type === 'diamond') {
      g.moveTo(n.x + n.w / 2, n.y); g.lineTo(n.x + n.w, n.y + n.h / 2);
      g.lineTo(n.x + n.w / 2, n.y + n.h); g.lineTo(n.x, n.y + n.h / 2); g.closePath();
    } else if (g.roundRect) g.roundRect(n.x, n.y, n.w, n.h, n.type === 'note' ? 4 : 8);
    else g.rect(n.x, n.y, n.w, n.h);
    if (n.type !== 'text') { g.fill(); g.stroke(); }
    if (n.text) {
      g.fillStyle = '#1b1d20';
      g.font = '13px sans-serif';
      g.textAlign = 'center';
      const words = n.text.split('\n');
      words.slice(0, 5).forEach((w, i) => g.fillText(
        w.length > 18 ? w.slice(0, 18) + '…' : w,
        n.x + n.w / 2, n.y + n.h / 2 + (i - (words.length - 1) / 2) * 16 + 4,
      ));
    }
  }
  const name = `${sk.name}-${Date.now().toString(36)}.png`;
  const dir = `${users.homeOf()}/图片`;
  try {
    await vfs.ensureDir(dir);
    await vfs.write(`${dir}/${name}`, cv.toDataURL('image/png'), { mime: 'image/png' });
    notify.push({ title: '已导出 PNG', body: `${name} 存入「图片」`, icon: 'image', source: '设计白板' });
  } catch (e) { modal.alert({ title: '导出失败', message: String(e?.message || e) }); }
}
