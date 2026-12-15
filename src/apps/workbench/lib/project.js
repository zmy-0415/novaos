/* Project file index for the workbench: Ctrl+P + explorer filtering.
 * The walker is injected with a directory lister, so it works for both host
 * mounts and in-memory VFS and can be unit-tested without a browser.
 */
export const IGNORED_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', '.idea', '.vscode', '.gradle', '.next', '.nuxt',
  '.venv', 'venv', '__pycache__', 'dist', 'build', 'target', 'out', 'coverage', 'logs',
  '.pytest_cache', '.mypy_cache', '.turbo', '.cache',
]);
export function isIgnoredDir(name) {
  return IGNORED_DIRS.has(String(name)) || String(name || '').startsWith('.');
}
function joinVfs(base, name) {
  return (base === '/' ? '' : String(base).replace(/\/+$/, '')) + '/' + name;
}

/**
 * @param {string} root
 * @param {(path:string)=>Promise<Array<{name:string,type:string,size?:number}>>} lister
 * @param {{maxFiles?:number, maxDepth?:number}} [opts]
 * @returns {Promise<{files:Array<{path:string,rel:string,name:string,size:number}>, truncated:boolean, dirs:number}>}
 */
export async function buildFileIndex(root, lister, { maxFiles = 3000, maxDepth = 8 } = {}) {
  const rootPath = String(root || '/').replace(/\/+$/, '') || '/';
  const files = [];
  let truncated = false, dirs = 0;
  const stack = [{ path: rootPath, depth: 0, rel: '' }];
  while (stack.length && files.length < maxFiles) {
    const cur = stack.pop();
    let nodes;
    try { nodes = await lister(cur.path); } catch { continue; }
    if (!Array.isArray(nodes)) continue;
    dirs++;
    const childDirs = [];
    for (const n of nodes) {
      if (!n || !n.name) continue;
      if (n.type === 'dir') {
        if (isIgnoredDir(n.name) || cur.depth >= maxDepth) continue;
        childDirs.push({ path: joinVfs(cur.path, n.name), depth: cur.depth + 1, rel: cur.rel ? cur.rel + '/' + n.name : n.name });
      } else if (n.type === 'file') {
        if (files.length >= maxFiles) { truncated = true; break; }
        files.push({
          path: joinVfs(cur.path, n.name),
          rel: cur.rel ? cur.rel + '/' + n.name : n.name,
          name: n.name, size: Number(n.size) || 0,
        });
      }
    }
    for (let i = childDirs.length - 1; i >= 0; i--) stack.push(childDirs[i]);
  }
  if (files.length >= maxFiles) truncated = true;
  files.sort((a, b) => a.rel.localeCompare(b.rel));
  return { files, truncated, dirs };
}

/**
 * Lazy cache around buildFileIndex. A root change automatically invalidates it.
 * @param {{getRoot:()=>string, lister:(path:string)=>Promise<any[]>, maxFiles?:number}} opts
 */
export function createProjectIndex({ getRoot, lister, maxFiles = 3000 }) {
  let state = { root: null, files: [], truncated: false, dirs: 0, loading: false, loaded: false, error: '' };
  let pending = null;
  function clear() { pending = null; state = { ...state, root: null, files: [], truncated: false, dirs: 0, loading: false, loaded: false, error: '' }; }
  async function ensure(force = false) {
    const root = getRoot();
    if (!force && pending && state.root === root) return pending;
    if (!force && state.loaded && state.root === root) return state;
    const previous = state;
    state = { root, files: previous.root === root ? previous.files : [], truncated: false, dirs: 0, loading: true, loaded: false, error: '' };
    pending = (async () => {
      try {
        const res = await buildFileIndex(root, lister, { maxFiles });
        if (state.root === root) state = { ...state, ...res, loading: false, loaded: true, error: '' };
        return state;
      } catch (e) {
        if (state.root === root) state = { ...state, loading: false, loaded: true, error: e?.message || String(e) };
        return state;
      } finally { pending = null; }
    })();
    return pending;
  }
  return {
    ensure, clear,
    get files() { return state.files; },
    get loaded() { return state.loaded; },
    get state() { return state; },
  };
}
