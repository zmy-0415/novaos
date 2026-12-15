/** 纯函数放在 lib/：不依赖 DOM，可脱离 NovaOS 单独测试。 */
export function summarize(text) {
  const s = String(text ?? '');
  return {
    chars: Array.from(s).length,
    lines: s.length ? s.split(/\r?\n/).length : 0,
  };
}
