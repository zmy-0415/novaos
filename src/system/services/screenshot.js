/* NovaOS 系统服务 —— 系统内截图（浏览器标签页捕获）

 * 只在宿主顶层调用 getDisplayMedia：用户必须亲自在浏览器共享提示中确认；
 * 调用期间临时隐藏发起窗口，因此截到的画面里不会出现截图应用自己。
 * 由沙箱宿主在应用声明并已获授 `screenshot` 权限时经 ctx.screen.capture() 触发。
 */

let captureBusy = false;

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 等待视频轨道真正产出第一帧（不同 Chromium 版本可用 API 不同）。 */
async function firstFrame(video) {
  await new Promise((resolve, reject) => {
    if (video.readyState >= 2 && video.videoWidth > 0) return resolve();
    const timer = setTimeout(() => reject(new Error('等待系统画面超时，请重新截图。')), 6000);
    const ok = () => { clearTimeout(timer); resolve(); };
    const fail = () => { clearTimeout(timer); reject(new Error('无法读取系统截图画面。')); };
    video.addEventListener('loadeddata', ok, { once: true });
    video.addEventListener('error', fail, { once: true });
  });
  await video.play().catch(() => {});
  if (typeof video.requestVideoFrameCallback === 'function') {
    await new Promise((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      video.requestVideoFrameCallback(finish);
      setTimeout(finish, 1200);
    });
  } else {
    await wait(120);
  }
}

/**
 * 截取当前 NovaOS 标签页画面。
 * @param {object} [win] 发起调用的 NovaOS 窗口；会被短暂隐藏并在结束时恢复
 * @returns {Promise<{ok:boolean,dataUrl:string,width:number,height:number,surface:string}>}
 */
export async function captureForWindow(win = null) {
  if (captureBusy) throw new Error('已有一次系统截图正在进行，请先在浏览器共享窗口中完成或取消。');
  if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
    throw new Error('当前浏览器不支持系统截图（需要 getDisplayMedia）。');
  }
  if (!window.isSecureContext) throw new Error('当前页面不是安全上下文，无法使用系统截图。');

  captureBusy = true;
  const el = win?.el || null;
  const prevVisibility = el ? el.style.visibility : '';
  const prevPointerEvents = el ? el.style.pointerEvents : '';
  let stream = null;
  let video = null;
  try {
    if (el) {
      // 整个窗口隐藏（包括标题栏），这样截取 NovaOS 画面时不会把截图应用自己拍进去。
      el.style.visibility = 'hidden';
      el.style.pointerEvents = 'none';
      // 让隐藏后的第一帧完成布局，再弹出共享选择器。此时仍处于点击触发的用户激活时间内。
      await wait(70);
    }

    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: 'browser', frameRate: { ideal: 30, max: 30 } },
      audio: false,
      preferCurrentTab: true,
      selfBrowserSurface: 'include',
      surfaceSwitching: 'exclude',
      systemAudio: 'exclude',
    });
    const track = stream.getVideoTracks()[0];
    if (!track) throw new Error('没有获得屏幕画面轨道。');
    const settings = track.getSettings ? track.getSettings() : {};
    const surface = String(settings.displaySurface || '');
    if (surface && surface !== 'browser') {
      const e = new Error('请选择「此标签页 / NovaOS」来截取系统画面，而不是整个屏幕或其它窗口。');
      e.code = 'ECAPTURE_NOT_TAB';
      throw e;
    }

    video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.srcObject = stream;
    await firstFrame(video);

    const width = video.videoWidth || window.innerWidth;
    const height = video.videoHeight || window.innerHeight;
    if (!width || !height) throw new Error('系统截图尺寸为空。');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext('2d');
    g.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/png');
    if (!/^data:image\/png;base64,/.test(dataUrl)) throw new Error('系统截图编码失败。');
    return { ok: true, dataUrl, width, height, surface: surface || 'browser' };
  } catch (err) {
    if (err && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
      const e = new Error('已取消系统截图（未选择共享画面）。');
      e.code = 'ECAPTURE_CANCELLED';
      throw e;
    }
    if (err && err.code === 'ECAPTURE_NOT_TAB') throw err;
    throw new Error(`系统截图失败：${err?.message || err}`);
  } finally {
    try { if (video) { video.pause(); video.srcObject = null; } } catch { /* ignore */ }
    try { if (stream) for (const t of stream.getTracks()) t.stop(); } catch { /* ignore */ }
    if (el) {
      el.style.visibility = prevVisibility;
      el.style.pointerEvents = prevPointerEvents;
      try { win?.focus?.(); } catch { /* ignore */ }
      try { el.querySelector?.('iframe.nova-sandbox')?.focus?.(); } catch { /* ignore */ }
    }
    captureBusy = false;
  }
}
