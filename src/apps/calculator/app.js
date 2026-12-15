import ai from './ai.js';
/* NovaOS 应用：计算器 —— 递归下降解析（安全无 eval）+ 历史 + 键盘 */
import { el } from '../../system/sdk/dom.js';
import { useStyle } from '../../system/sdk/style.js';


useStyle(import.meta.url);

/* 表达式求值：支持 + - * / % ( ) 与一元负号 */
export function evalExpr(src) {
  let i = 0;
  const s = src.replace(/\s+/g, '');
  const peek = () => s[i];
  function parseExpr() {
    let v = parseTerm();
    while (s[i] === '+' || s[i] === '-') {
      const op = s[i++];
      const r = parseTerm();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  function parseTerm() {
    let v = parseFactor();
    while (s[i] === '*' || s[i] === '/' || s[i] === '%') {
      const op = s[i++];
      const r = parseFactor();
      if ((op === '/' || op === '%') && r === 0) throw new Error('DIV0');
      v = op === '*' ? v * r : op === '/' ? v / r : v % r;
    }
    return v;
  }
  function parseFactor() {
    if (s[i] === '(') {
      i++;
      const v = parseExpr();
      if (s[i] !== ')') throw new Error('BRACKET');
      i++;
      return v;
    }
    if (s[i] === '-') { i++; return -parseFactor(); }
    if (s[i] === '+') { i++; return parseFactor(); }
    const m = /^\d*\.?\d+/.exec(s.slice(i));
    if (!m) throw new Error('SYNTAX');
    i += m[0].length;
    return parseFloat(m[0]);
  }
  const v = parseExpr();
  if (i < s.length) throw new Error('SYNTAX');
  if (!isFinite(v)) throw new Error('INF');
  return v;
}

export default {
  ai,
  id: 'calculator',
  title: '计算器',
  width: 330, height: 540,
  resizable: false,

  setup(ctx) {
    const { win } = ctx;
    let expr = '';
    const hist = [];

    const display = el('div', { class: 'calc-display' },
      el('div', { class: 'calc-expr mono', text: '' }),
      el('div', { class: 'calc-result mono', text: '0' }));
    const histEl = el('div', { class: 'calc-hist' });

    const keys = [
      ['C', 'c', 'fn'], ['⌫', 'back', 'fn'], ['%', 'mod', 'op'], ['÷', '/', 'op'],
      ['7', '7'], ['8', '8'], ['9', '9'], ['×', '*', 'op'],
      ['4', '4'], ['5', '5'], ['6', '6'], ['−', '-', 'op'],
      ['1', '1'], ['2', '2'], ['3', '3'], ['+', '+', 'op'],
      ['(', '('], ['0', '0'], [')', ')'], ['.', '.'],
    ];
    const pad = el('div', { class: 'calc-pad' });
    for (const [label, val, kind] of keys) {
      pad.append(el('button', { class: `calc-key${kind ? ' calc-' + kind : ''}`, 'data-k': val, text: label }));
    }
    const eq = el('button', { class: 'calc-key calc-eq', 'data-k': '=', text: '=' });

    const grid = el('div', { class: 'calc-grid' }, pad, eq);
    win.body.classList.add('app-calc');
    win.body.append(display, grid, el('div', { class: 'calc-hist-wrap' }, el('div', { class: 'calc-hist-title', text: '历史记录' }), histEl));

    function refresh() {
      display.querySelector('.calc-expr').textContent = expr || ' ';
      try {
        const v = expr ? evalExpr(expr) : null;
        display.querySelector('.calc-result').textContent = expr ? String(format(v)) : '0';
      } catch {
        display.querySelector('.calc-result').textContent = '…';
      }
    }
    function format(v) {
      if (Number.isInteger(v)) return v;
      return Math.round(v * 1e10) / 1e10;
    }
    function renderHist() {
      histEl.innerHTML = '';
      if (!hist.length) {
        histEl.append(el('div', { class: 'hint calc-hist-empty', text: '暂无计算记录' }));
        return;
      }
      for (const h of hist) {
        histEl.append(el('div', { class: 'calc-hist-row mono', text: h, onclick: () => { expr = h.split(' = ')[1] ?? ''; refresh(); } }));
      }
    }

    win.body.addEventListener('click', e => {
      const k = e.target.closest('.calc-key')?.dataset.k;
      if (!k) return;
      pressKey(k);
    });
    function pressKey(k) {
      if (k === 'c') expr = '';
      else if (k === 'back') expr = expr.slice(0, -1);
      else if ('0123456789.()+-*/%'.includes(k) && k.length === 1) expr += k;
      else if (k === '=') {
        try {
          const v = format(evalExpr(expr));
          if (expr) { hist.unshift(`${expr} = ${v}`); if (hist.length > 12) hist.pop(); renderHist(); }
          expr = String(v);
        } catch { return; }
      }
      refresh();
    }

    const keyHandler = (e) => {
      if (e.key >= '0' && e.key <= '9') pressKey(e.key);
      else if ('.+-*/%()'.includes(e.key) && e.key.length === 1) pressKey(e.key);
      else if (e.key === 'Enter') { pressKey('='); }
      else if (e.key === 'Backspace') pressKey('back');
      else if (e.key === 'Escape') pressKey('c');
      else return;
      e.preventDefault();
    };
    win.el.addEventListener('keydown', keyHandler);

    refresh();
    renderHist();
    return { destroy() {} };
  },
};
