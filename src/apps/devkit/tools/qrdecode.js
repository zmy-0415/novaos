/* 开发者工具箱：二维码解析（浏览器 BarcodeDetector API，零依赖） */
import { el, inp, row, mainRow, btn, hint, copy } from '../ui.js';

export default {
  id: 'qrdecode',
  name: '二维码解析',
  setup(box) {
    const fileIn = el('input', { type: 'file', accept: 'image/*' });
    const urlIn = inp({ placeholder: '或输入图片 URL（跨域图片可能受 CORS 限制）', class: 'mono grow' });
    const canvas = el('canvas', { style: { maxWidth: '240px', maxHeight: '240px', border: '1px solid var(--border, #ccc)', display: 'none' } });
    const outTA = el('textarea', { class: 'grow out', readonly: true, placeholder: '解析结果…' });
    const msg = el('div', { class: 'hint', text: '选择/粘贴含二维码的图片即可解析（浏览器原生 BarcodeDetector）' });

    const supported = typeof globalThis.BarcodeDetector !== 'undefined';

    const detectFromCanvas = async () => {
      if (!supported) throw new Error('当前浏览器不支持 BarcodeDetector（需 Chrome/Edge 等）');
      const detector = new globalThis.BarcodeDetector({ formats: ['qr_code'] });
      const codes = await detector.detect(canvas);
      if (!codes.length) throw new Error('未检测到二维码');
      return codes.map(c => c.rawValue).join('\n');
    };

    const loadAndDetect = (src) => new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = async () => {
        try {
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          canvas.style.display = '';
          canvas.getContext('2d').drawImage(img, 0, 0);
          resolve(await detectFromCanvas());
        } catch (e) { reject(e); }
      };
      img.onerror = () => reject(new Error('图片加载失败'));
      img.src = src;
    });

    fileIn.addEventListener('change', async () => {
      const f = fileIn.files && fileIn.files[0];
      if (!f) return;
      try {
        const result = await loadAndDetect(URL.createObjectURL(f));
        outTA.value = result;
        msg.textContent = '✓ 解析成功'; msg.className = 'hint ok';
      } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
    });

    box.append(
      hint('二维码解析 · 浏览器原生 BarcodeDetector · 支持文件选择与 URL 两种方式'),
      row(fileIn),
      row(urlIn, btn('解析 URL', false, async () => {
        try {
          const result = await loadAndDetect(urlIn.value.trim());
          outTA.value = result;
          msg.textContent = '✓ 解析成功'; msg.className = 'hint ok';
        } catch (e) { msg.textContent = '⚠ ' + e.message; msg.className = 'hint err'; }
      })),
      mainRow(el('div', {}, canvas, msg), outTA),
      row(btn('复制结果', false, () => copy(outTA.value))),
    );
    if (!supported) {
      msg.textContent = '⚠ 当前浏览器不支持 BarcodeDetector，无法解析（生成请使用“二维码”工具）';
      msg.className = 'hint err';
    }
  },
};