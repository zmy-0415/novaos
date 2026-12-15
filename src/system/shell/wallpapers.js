/* NovaOS 壁纸库：CSS 渐变艺术壁纸
 *
 * 每张壁纸带 tone 字段，描述背景的明暗（light / dark），
 * 桌面据此刻度图标文字与描边，保证在任意壁纸上都清晰可读。
 * 自定义图片不做预设，改为在小画布上采样平均亮度推断 tone（按图片缓存）。
 */

export const WALLPAPERS = [
  {
    id: 'snow', name: '初雪', tone: 'light',
    css: 'radial-gradient(1200px 820px at 12% -12%, #ffffff 0%, rgba(255,255,255,0) 58%),radial-gradient(900px 700px at 105% 8%, #d7e8ff 0%, rgba(215,232,255,0) 58%),radial-gradient(760px 560px at 72% 105%, #ffe7ef 0%, rgba(255,231,239,0) 62%),radial-gradient(620px 420px at 38% 52%, rgba(76,194,255,.15) 0%, rgba(76,194,255,0) 70%),linear-gradient(155deg, #f7faff 0%, #eaf2fd 50%, #dde8f8 100%)',
  },
  {
    id: 'aurora', name: '极光', tone: 'dark',
    css: 'radial-gradient(1100px 760px at 10% -14%, #0e4479 0%, rgba(14,68,121,0) 60%),radial-gradient(900px 700px at 108% 6%, #4b1e78 0%, rgba(75,30,120,0) 56%),radial-gradient(820px 620px at 48% 116%, #0b5a55 0%, rgba(11,90,85,0) 60%),conic-gradient(from 205deg at 62% 42%, rgba(76,194,255,.16), rgba(139,92,246,.14), rgba(45,212,191,.10), rgba(76,194,255,.16)),linear-gradient(160deg, #07111f 0%, #0c1730 45%, #150d2b 100%)',
  },
  {
    id: 'sunset', name: '暮色', tone: 'dark',
    css: 'radial-gradient(1050px 680px at 82% -6%, #ffb070 0%, rgba(255,176,112,0) 52%),radial-gradient(880px 640px at 6% 24%, #c0405f 0%, rgba(192,64,95,0) 56%),radial-gradient(920px 640px at 55% 118%, #3b1d6e 0%, rgba(59,29,110,0) 62%),linear-gradient(180deg, #3b123c 0%, #210f3a 52%, #0d1530 100%)',
  },
  {
    id: 'mint', name: '薄荷', tone: 'dark',
    css: 'radial-gradient(1050px 740px at -4% -8%, #0f766e 0%, rgba(15,118,110,0) 56%),radial-gradient(920px 660px at 104% 102%, #0e7490 0%, rgba(14,116,144,0) 56%),radial-gradient(620px 460px at 68% 6%, rgba(45,212,191,.16) 0%, rgba(45,212,191,0) 70%),linear-gradient(150deg, #041a18 0%, #072a2a 56%, #0a2638 100%)',
  },
  {
    id: 'dune', name: '沙丘', tone: 'dark',
    css: 'radial-gradient(1080px 640px at 86% 4%, #e8a05c 0%, rgba(232,160,92,0) 54%),radial-gradient(860px 560px at 10% 92%, #8a4b2a 0%, rgba(138,75,42,0) 56%),radial-gradient(600px 420px at 40% 40%, rgba(255,214,153,.10) 0%, rgba(255,214,153,0) 70%),linear-gradient(150deg, #2b1911 0%, #4a2a17 52%, #20120e 100%)',
  },
  {
    id: 'ocean', name: '深海', tone: 'dark',
    css: 'radial-gradient(1180px 760px at 16% 114%, #0b4a7a 0%, rgba(11,74,122,0) 62%),radial-gradient(820px 620px at 108% -8%, #0e7490 0%, rgba(14,116,144,0) 54%),radial-gradient(620px 420px at 52% 38%, rgba(56,189,248,.14) 0%, rgba(56,189,248,0) 70%),linear-gradient(180deg, #04101f 0%, #07233c 58%, #0a3350 100%)',
  },
  {
    id: 'graphite', name: '石墨', tone: 'dark',
    css: 'radial-gradient(1020px 720px at 82% 104%, #2d3343 0%, rgba(45,51,67,0) 62%),radial-gradient(760px 560px at 4% -12%, #1f2937 0%, rgba(31,41,55,0) 58%),radial-gradient(520px 360px at 60% 20%, rgba(148,163,184,.08) 0%, rgba(148,163,184,0) 70%),linear-gradient(165deg, #0e1117 0%, #171b24 55%, #202535 100%)',
  },
  {
    id: 'blossom', name: '花信', tone: 'dark',
    css: 'radial-gradient(920px 660px at 6% -6%, #7b2d5c 0%, rgba(123,45,92,0) 56%),radial-gradient(920px 720px at 104% 94%, #36427e 0%, rgba(54,66,126,0) 56%),radial-gradient(560px 400px at 70% 40%, rgba(244,114,182,.08) 0%, rgba(244,114,182,0) 70%),linear-gradient(160deg, #170c1d 0%, #2a1336 55%, #141a30 100%)',
  },
];

export function wallpaperStyle(settingsData) {
  if (settingsData.wallpaper === 'custom' && settingsData.customWallpaper) {
    return `url("${settingsData.customWallpaper}") center/cover no-repeat`;
  }
  return _preset(settingsData).css;
}

function _preset(settingsData) {
  return WALLPAPERS.find(w => w.id === settingsData.wallpaper) || WALLPAPERS[0];
}

/** 壁纸底色明暗（预设直接取 tone；自定义图先按 dark 兜底，采样后再修正） */
export function wallpaperTone(settingsData) {
  if (settingsData.wallpaper === 'custom' && settingsData.customWallpaper) return 'dark';
  return _preset(settingsData).tone || 'dark';
}

/** 下一张预设壁纸 id：从当前预设顺延；当前是自定义或未知值时回到第一张 */
export function nextWallpaperId(currentId) {
  const ids = WALLPAPERS.map(w => w.id);
  const idx = ids.indexOf(currentId);
  return ids[(idx + 1) % ids.length];
}

const _toneCache = new Map();

/** 采样自定义壁纸的平均亮度，异步回调 'light' / 'dark'；跨域图片或环境不支持时保守用 dark */
export function sampleWallpaperTone(src, done) {
  if (typeof document === 'undefined' || typeof Image === 'undefined') { done('dark'); return; }
  if (_toneCache.has(src)) { done(_toneCache.get(src)); return; }
  const img = new Image();
  img.onload = () => {
    let tone = 'dark';
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 24; canvas.height = 14;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, 24, 14);
      const d = ctx.getImageData(0, 0, 24, 14).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) {
        sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      }
      tone = (sum / (d.length / 4)) > 160 ? 'light' : 'dark';
    } catch { tone = 'dark'; }
    _toneCache.set(src, tone);
    done(tone);
  };
  img.onerror = () => done('dark');
  img.src = src;
}
