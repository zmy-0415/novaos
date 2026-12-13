/* NovaOS 开发者工具箱：颜色转换纯算法（HEX / RGB(A) / HSL）
 * 解析失败不抛异常，返回 { ok:false, error }。Node 14 语法。
 */

function errMsg(e) { return String((e && e.message) || e || 'unknown error'); }

function clampNum(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

function num(s) {
  const n = Number(s);
  return isFinite(n) ? n : NaN;
}

/**
 * 解析任意支持格式：#rgb #rgba #rrggbb #rrggbbaa、rgb(r,g,b)、rgba(r,g,b,a)、
 * hsl(h,s%,l%)、hsla(h,s%,l%,a)。
 * 成功返回 { ok:true, r,g,b,a(0-1), source }，失败 { ok:false, error }。
 */
export function parseColor(input) {
  const s = String(input == null ? '' : input).trim().toLowerCase();
  if (!s) return { ok: false, error: '输入为空' };

  /* HEX */
  let m = /^#?([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) {
      h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
      if (m[1].length === 4) h += h.charAt(6) + h.charAt(6);
    }
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { ok: true, r: r, g: g, b: b, a: a, source: 'hex' };
  }

  /* rgb()/rgba() */
  m = /^rgba?\(\s*([^,()]+)\s*,\s*([^,()]+)\s*,\s*([^,()]+)\s*(?:[,/]\s*([^,()]+)\s*)?\)$/.exec(s);
  if (m) {
    const r = num(m[1]); const g = num(m[2]); const b = num(m[3]);
    if (isNaN(r) || isNaN(g) || isNaN(b)) return { ok: false, error: 'rgb 分量不是数字' };
    if (r < 0 || r > 255 || g < 0 || g > 255 || b < 0 || b > 255) return { ok: false, error: 'rgb 分量超出 0-255' };
    let a = 1;
    if (m[4] != null && m[4] !== '') {
      a = num(m[4].trim().replace(/%$/, '') / (/%$/.test(m[4]) ? 100 : 1));
      if (isNaN(a)) return { ok: false, error: 'alpha 不是数字' };
    }
    return { ok: true, r: Math.round(r), g: Math.round(g), b: Math.round(b), a: clampNum(a, 0, 1), source: 'rgb' };
  }

  /* hsl()/hsla() */
  m = /^hsla?\(\s*([^,()]+)\s*,\s*([^,()]+)\s*,\s*([^,()]+)\s*(?:[,/]\s*([^,()]+)\s*)?\)$/.exec(s);
  if (m) {
    const h = num(m[1]);
    const sv = num(m[2].trim().replace(/%$/, ''));
    const lv = num(m[3].trim().replace(/%$/, ''));
    if (isNaN(h) || isNaN(sv) || isNaN(lv)) return { ok: false, error: 'hsl 分量不是数字' };
    let a = 1;
    if (m[4] != null && m[4] !== '') {
      a = num(m[4].trim().replace(/%$/, '') / (/%$/.test(m[4]) ? 100 : 1));
      if (isNaN(a)) return { ok: false, error: 'alpha 不是数字' };
    }
    const rgb = hslToRgb(h, sv, lv);
    return { ok: true, r: rgb.r, g: rgb.g, b: rgb.b, a: clampNum(a, 0, 1), source: 'hsl' };
  }

  return { ok: false, error: '无法识别的颜色格式（支持 #hex / rgb() / rgba() / hsl() / hsla()）' };
}

/** RGB(0-255) → HSL：h 0-360，s/l 0-100（四舍五入到 1 位小数再按需取整由调用方决定） */
export function rgbToHsl(r, g, b) {
  const rr = clampNum(r, 0, 255) / 255;
  const gg = clampNum(g, 0, 255) / 255;
  const bb = clampNum(b, 0, 255) / 255;
  const max = Math.max(rr, gg, bb);
  const min = Math.min(rr, gg, bb);
  const l = (max + min) / 2;
  let h = 0; let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rr) h = ((gg - bb) / d + (gg < bb ? 6 : 0));
    else if (max === gg) h = (bb - rr) / d + 2;
    else h = (rr - gg) / d + 4;
    h *= 60;
  }
  return { h: Math.round(h * 10) / 10, s: Math.round(s * 1000) / 10, l: Math.round(l * 1000) / 10 };
}

/** HSL(h 0-360, s 0-100, l 0-100) → RGB(0-255 整数) */
export function hslToRgb(h, s, l) {
  let hh = ((h % 360) + 360) % 360;
  const ss = clampNum(s, 0, 100) / 100;
  const ll = clampNum(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * ll - 1)) * ss;
  const x = c * (1 - Math.abs((hh / 60) % 2 - 1));
  const m2 = ll - c / 2;
  let r = 0; let g = 0; let b = 0;
  if (hh < 60) { r = c; g = x; }
  else if (hh < 120) { r = x; g = c; }
  else if (hh < 180) { g = c; b = x; }
  else if (hh < 240) { g = x; b = c; }
  else if (hh < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return {
    r: Math.round((r + m2) * 255),
    g: Math.round((g + m2) * 255),
    b: Math.round((b + m2) * 255),
  };
}

function hex2(n) {
  const v = clampNum(Math.round(n), 0, 255).toString(16);
  return v.length < 2 ? '0' + v : v;
}

/** RGB → HEX 字符串；a<1 时输出 #rrggbbaa */
export function rgbToHex(r, g, b, a) {
  let s = '#' + hex2(r) + hex2(g) + hex2(b);
  if (a != null && a < 1) s += hex2(clampNum(a, 0, 1) * 255);
  return s;
}

/** 格式化 rgb()/rgba() 字符串 */
export function formatRgb(r, g, b, a) {
  const R = clampNum(Math.round(r), 0, 255);
  const G = clampNum(Math.round(g), 0, 255);
  const B = clampNum(Math.round(b), 0, 255);
  if (a != null && a < 1) return 'rgba(' + R + ', ' + G + ', ' + B + ', ' + (Math.round(a * 1000) / 1000) + ')';
  return 'rgb(' + R + ', ' + G + ', ' + B + ')';
}

/** 格式化 hsl()/hsla() 字符串 */
export function formatHsl(h, s, l, a) {
  const H = Math.round(((h % 360) + 360) % 360);
  const S = Math.round(s * 10) / 10;
  const L = Math.round(l * 10) / 10;
  if (a != null && a < 1) return 'hsla(' + H + ', ' + S + '%, ' + L + '%, ' + (Math.round(a * 1000) / 1000) + ')';
  return 'hsl(' + H + ', ' + S + '%, ' + L + '%)';
}