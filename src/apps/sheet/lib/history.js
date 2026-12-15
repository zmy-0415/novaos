/* 轻量表格撤销 / 重做栈（快照由界面层负责生成与恢复） */
export function createHistory(limit = 100) {
  const undo = [], redo = [];
  return {
    push(snapshot) {
      undo.push(snapshot);
      if (undo.length > limit) undo.shift();
      redo.length = 0;
    },
    undo(current) {
      if (!undo.length) return null;
      redo.push(current);
      return undo.pop();
    },
    redo(current) {
      if (!redo.length) return null;
      undo.push(current);
      return redo.pop();
    },
    clear() { undo.length = 0; redo.length = 0; },
    get canUndo() { return undo.length > 0; },
    get canRedo() { return redo.length > 0; },
    get size() { return undo.length; },
  };
}
