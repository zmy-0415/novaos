/* NovaOS 壁纸库：CSS 渐变艺术壁纸 */

export const WALLPAPERS = [
  { id: 'snow', name: '初雪', css: 'radial-gradient(1100px 700px at 15% -10%, #ffffff 0%, transparent 55%),radial-gradient(1000px 800px at 110% 15%, #dfe9f5 0%, transparent 55%),radial-gradient(900px 700px at 50% 120%, #e9f0f7 0%, transparent 60%),linear-gradient(160deg, #f8fafd 0%, #eff3f9 50%, #e9eef6 100%)' },
  { id: 'aurora', name: '极光', css: 'radial-gradient(1200px 700px at 15% -10%, #103b6e 0%, transparent 60%),radial-gradient(1000px 800px at 110% 20%, #4b1d6e 0%, transparent 55%),radial-gradient(900px 700px at 50% 120%, #0a4f4f 0%, transparent 55%),linear-gradient(160deg, #0b1526 0%, #101b33 45%, #1a1030 100%)' },
  { id: 'sunset', name: '暮色', css: 'radial-gradient(1000px 600px at 80% 0%, #ff9a56 0%, transparent 55%),radial-gradient(900px 700px at 10% 20%, #b23a67 0%, transparent 55%),linear-gradient(180deg, #45164c 0%, #22103c 50%, #131a35 100%)' },
  { id: 'mint', name: '薄荷', css: 'radial-gradient(1000px 700px at 0% 0%, #0f5e5a 0%, transparent 55%),radial-gradient(900px 600px at 100% 100%, #14524f 0%, transparent 50%),linear-gradient(150deg, #07211f 0%, #0a3230 60%, #0c2c3c 100%)' },
  { id: 'dune', name: '沙丘', css: 'radial-gradient(1100px 600px at 85% 10%, #c98a4b 0%, transparent 50%),radial-gradient(900px 500px at 15% 90%, #7c4a2d 0%, transparent 55%),linear-gradient(150deg, #3a2318 0%, #55301c 50%, #2a1a14 100%)' },
  { id: 'ocean', name: '深海', css: 'radial-gradient(1200px 700px at 20% 110%, #0d3a66 0%, transparent 60%),radial-gradient(800px 600px at 110% -10%, #0a6c8c 0%, transparent 50%),linear-gradient(180deg, #06131f 0%, #0a2a44 100%)' },
  { id: 'graphite', name: '石墨', css: 'radial-gradient(1000px 700px at 80% 100%, #2c3242 0%, transparent 60%),linear-gradient(160deg, #14161c 0%, #1c2029 60%, #232838 100%)' },
  { id: 'blossom', name: '花信', css: 'radial-gradient(900px 600px at 10% 0%, #6e2b52 0%, transparent 55%),radial-gradient(900px 700px at 100% 90%, #35406e 0%, transparent 55%),linear-gradient(160deg, #1c0f22 0%, #33163a 55%, #1a1230 100%)' },
];

export function wallpaperStyle(settingsData) {
  if (settingsData.wallpaper === 'custom' && settingsData.customWallpaper) {
    return `url("${settingsData.customWallpaper}") center/cover no-repeat`;
  }
  const wp = WALLPAPERS.find(w => w.id === settingsData.wallpaper) || WALLPAPERS[0];
  return wp.css;
}
