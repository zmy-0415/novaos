/* AI 可调用的计算器方法（静态声明，handler 操作窗口 DOM）。 */
function normKey(k) {
  const map = { '×': '*', '÷': '/', '−': '-', 'Enter': '=', '=': '=', 'Backspace': 'back', 'Escape': 'c', 'Esc': 'c', 'C': 'c', 'c': 'c' };
  return map[k] ?? k;
}

export default {
  summary: '计算器：数学表达式求值、按键和历史。',
  methods: {
    press: {
      description: '按下一个计算器按键',
      params: { key: '按键字符：0-9、+ - * / % ( ) .、=、C、Backspace' },
      returns: '当前表达式与结果',
      handler: ({ args, $$, text }) => {
        const k = normKey(String(args.key ?? ''));
        const btn = $$('.calc-key').find(b => b.dataset.k === k);
        if (!btn) throw new Error(`没有按键 ${args.key}；可用 0-9、+ - * / % ( ) .、=、C、Backspace`);
        btn.click();
        return `表达式 ${text('.calc-expr') || '（空）'} → 结果 ${text('.calc-result')}`;
      },
    },
    set_expression: {
      description: '清空后依次输入整个表达式并按等号求值',
      params: { expression: '例如 (12+3)*4；支持 + - * / % ( ) 与小数' },
      returns: '计算结果与表达式',
      handler: ({ args, $$, text }) => {
        const expr = String(args.expression ?? '').replace(/\s+/g, '');
        if (!expr) throw new Error('expression 不能为空');
        const keys = $$('.calc-key');
        const find = k => keys.find(b => b.dataset.k === k);
        find('c')?.click();
        for (const ch of expr) {
          const k = normKey(ch);
          const btn = find(k);
          if (!btn) throw new Error(`表达式含不支持的字符：${ch}`);
          btn.click();
        }
        find('=')?.click();
        return `${text('.calc-expr')} = ${text('.calc-result')}`;
      },
    },
    clear: {
      description: '清空当前表达式',
      handler: ({ $$, text }) => { $$('.calc-key').find(b => b.dataset.k === 'c')?.click(); return `结果：${text('.calc-result')}`; },
    },
    get_state: {
      description: '读取当前表达式、结果以及历史记录',
      handler: ({ text, $$ }) => {
        const hist = $$('.calc-hist-row').map(x => x.textContent.trim());
        return `表达式：${text('.calc-expr') || '（空）'}；结果：${text('.calc-result')}；历史：${hist.join(' | ') || '（无）'}`;
      },
    },
  },
};
