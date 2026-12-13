/* 开发者工具箱：单位换算（长度/面积/体积/质量/速度/温度/数据存储/时间/角度） */
import { el, inp, sel, row, btn, hint, copy } from '../ui.js';

/* 各类别单位表：[标签, 相对基准单位的系数]；温度特殊处理 */
const CATS = {
  '长度': [['纳米 nm', 1e-9], ['微米 μm', 1e-6], ['毫米 mm', 1e-3], ['厘米 cm', 1e-2], ['米 m', 1], ['千米 km', 1e3], ['里（市）', 500], ['英寸 in', 0.0254], ['英尺 ft', 0.3048], ['yard yd', 0.9144], ['英里 mi', 1609.344], ['海里 nmi', 1852]],
  '面积': [['平方米 m²', 1], ['平方千米 km²', 1e6], ['公顷 ha', 1e4], ['亩', 2000 / 3], ['英亩 acre', 4046.8564224], ['平方英尺 ft²', 0.09290304], ['平方英寸 in²', 0.00064516]],
  '体积': [['升 L', 1], ['毫升 mL', 1e-3], ['立方米 m³', 1e3], ['立方厘米 cm³', 1], ['加仑(美)', 3.785411784], ['加仑(英)', 4.54609], ['品脱(美)', 0.473176473]],
  '质量': [['毫克 mg', 1e-6], ['克 g', 1e-3], ['千克 kg', 1], ['吨 t', 1e3], ['斤（市）', 0.5], ['两（市）', 0.05], ['磅 lb', 0.45359237], ['盎司 oz', 0.028349523125], ['carat', 2e-4]],
  '速度': ['m/s', 'km/h', 'mph', '节 kn', '英尺/秒'].map((n, i) => [n, [1, 1 / 3.6, 0.44704, 0.514444444, 0.3048][i]]),
  '温度': null, /* 特殊 */
  '数据存储': [['bit', 1 / 8], ['Byte B', 1], ['KB', 1e3], ['MB', 1e6], ['GB', 1e9], ['TB', 1e12], ['KiB', 1024], ['MiB', 1024 ** 2], ['GiB', 1024 ** 3], ['TiB', 1024 ** 4]],
  '时间': [['毫秒 ms', 1e-3], ['秒 s', 1], ['分钟 min', 60], ['小时 h', 3600], ['天 d', 86400], ['周 wk', 604800], ['年（365天）', 31536000]],
  '角度': [['度 °', 1], ['弧度 rad', 180 / Math.PI], ['百分度 grad', 0.9], ['角分 ′', 1 / 60], ['角秒 ″', 1 / 3600]],
};
const TEMP_UNITS = [['摄氏度 °C', 'c'], ['华氏度 °F', 'f'], ['开尔文 K', 'k'], ['兰氏度 °R', 'r']];

export default {
  id: 'units',
  name: '单位换算',
  setup(box) {
    const catSel = sel(Object.keys(CATS).map(k => [k, k]));
    const fromSel = sel([]);
    const toSel = sel([]);
    const numIn = inp({ type: 'number', value: '1', class: 'mono', style: { width: '140px' } });
    const out = inp({ readonly: true, class: 'mono grow' });
    const note = el('div', { class: 'hint', text: '' });

    const fillUnits = () => {
      const cat = catSel.value;
      const units = cat === '温度' ? TEMP_UNITS : CATS[cat];
      for (const s of [fromSel, toSel]) {
        s.textContent = '';
        units.forEach((u, i) => s.append(el('option', { value: String(i), text: u[0] })));
      }
      convert();
    };
    const toC = (v, u) => (u === 'c' ? v : u === 'f' ? (v - 32) * 5 / 9 : u === 'k' ? v - 273.15 : v - 459.67);
    const fromC = (v, u) => (u === 'c' ? v : u === 'f' ? v * 9 / 5 + 32 : u === 'k' ? v + 273.15 : v * 9 / 5);
    const convert = () => {
      const cat = catSel.value;
      const v = Number(numIn.value);
      if (!isFinite(v)) { out.value = ''; return; }
      if (cat === '温度') {
        const fu = TEMP_UNITS[Number(fromSel.value)][1];
        const tu = TEMP_UNITS[Number(toSel.value)][1];
        const r = fromC(toC(v, fu), tu);
        out.value = String(Math.round(r * 1e6) / 1e6);
        note.textContent = '';
        return;
      }
      const units = CATS[cat];
      const f = units[Number(fromSel.value)][1];
      const t = units[Number(toSel.value)][1];
      const r = v * f / t;
      out.value = String(Math.round(r * 1e10) / 1e10);
      note.textContent = `1 ${units[Number(fromSel.value)][0]} = ${Math.round(f / t * 1e10) / 1e10} ${units[Number(toSel.value)][0]}`;
    };

    catSel.addEventListener('change', fillUnits);
    fromSel.addEventListener('change', convert);
    toSel.addEventListener('change', convert);
    numIn.addEventListener('input', convert);

    box.append(
      hint('单位换算 · 双向 · 温度支持摄氏/华氏/开尔文/兰氏'),
      row(el('span', { class: 'hint', text: '类别' }), catSel),
      row(fromSel, el('span', { class: 'hint', text: '=' }), numIn, toSel, btn('复制结果', false, () => copy(out.value))),
      row(out),
      note,
    );
    fillUnits();
  },
};