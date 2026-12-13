/* NovaOS HAL：剪贴板（文本），失败降级 execCommand */

export const clipboard = {
  async writeText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;opacity:0';
        document.body.append(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        return true;
      } catch { return false; }
    }
  },
  async readText() {
    try { return await navigator.clipboard.readText(); }
    catch { return null; }
  },
};
