/* Custom toolchain loading for the Java run panel.
 * - user-picked JDK/Node/Maven/Gradle/IDEA paths
 * - .ps1 / .bat / .cmd scripts that set *_HOME env vars and/or print a JSON manifest
 * Pure helpers except the adapter parameter (stat/read/exec), so Node tests can use a fake adapter.
 */
export const CUSTOM_KINDS = [
  { id: 'jdk', label: 'JDK' }, { id: 'node', label: 'Node' },
  { id: 'maven', label: 'Maven' }, { id: 'gradle', label: 'Gradle' }, { id: 'idea', label: 'IDEA' },
];
export const ENV_BEGIN = '__NOVA_TOOLCHAIN_ENV_BEGIN__';
export const ENV_END = '__NOVA_TOOLCHAIN_ENV_END__';
const ENV_KINDS = {
  JAVA_HOME: 'jdk', JDK_HOME: 'jdk', NODE_HOME: 'node', NODEJS_HOME: 'node',
  MAVEN_HOME: 'maven', M2_HOME: 'maven', GRADLE_HOME: 'gradle', IDEA_HOME: 'idea',
};
const LISTS = ['jdks', 'nodes', 'maven', 'gradle', 'ideas'];
const CATEGORY = { jdk: 'jdks', node: 'nodes', maven: 'maven', gradle: 'gradle', idea: 'ideas' };
const ALIASES = {
  jdks: ['jdks', 'jdk'], nodes: ['nodes', 'node'], maven: ['maven'], gradle: ['gradle'], ideas: ['ideas', 'idea'],
};

export function emptyLists() { return { jdks: [], nodes: [], maven: [], gradle: [], ideas: [] }; }
export function normalizeCustomConfig(data) {
  const paths = Array.isArray(data?.paths) ? data.paths.filter(p => p && CUSTOM_KINDS.some(k => k.id === p.kind) && typeof p.path === 'string' && p.path.trim()).map(p => ({ kind: p.kind, path: p.path.trim() })) : [];
  const scripts = Array.isArray(data?.scripts) ? data.scripts.filter(s => s && typeof s.path === 'string' && s.path.trim()).map((s, i) => ({ id: s.id || `script-${i}-${Date.now().toString(36)}`, name: s.name || basename(s.path), path: s.path.trim() })) : [];
  return { paths, scripts };
}
function isWin(platform) { return platform === 'win32'; }
function joinP(platform, base, ...parts) {
  const sep = isWin(platform) ? '\\' : '/';
  return [String(base).replace(/[\\/]+$/, ''), ...parts.map(p => String(p).replace(/^[\\/]+/, ''))].join(sep);
}
function dirnameP(p) { const s = String(p); const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/')); return i > 0 ? s.slice(0, i) : s.slice(0, 1) || s; }
export function basename(p) { const s = String(p || '').replace(/[\\/]+$/, ''); const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/')); return i >= 0 ? s.slice(i + 1) : s; }
function normKey(v) { return String(v || '').replace(/\//g, '\\').toLowerCase(); }
function toolKey(category, x) {
  if (!x) return '';
  if (category === 'jdks') return normKey(x.home);
  if (category === 'nodes') return normKey(x.path || x.exe);
  if (category === 'ideas') return normKey(x.home);
  return normKey(x.path);
}
export function mergeToolchainData(base, extras = []) {
  const out = { ...base };
  for (const category of LISTS) {
    const arr = [...(base?.[category] || [])];
    const seen = new Set(arr.map(x => toolKey(category, x)));
    for (const extra of extras) for (const x of (extra?.[category] || [])) {
      const key = toolKey(category, x);
      if (!key || seen.has(key)) continue;
      seen.add(key); arr.push(x);
    }
    out[category] = arr;
  }
  return out;
}
async function statSafe(adapter, p) { try { return await adapter.stat(p); } catch { return null; } }
async function readSafe(adapter, p) { try { return await adapter.read(p, { text: true }); } catch { return ''; } }

/** Validate one path and turn it into the same object shape as the scanner's result. */
export async function inspectCustomPath(adapter, kind, rawPath, platform) {
  let raw = String(rawPath || '').trim().replace(/^"(.*)"$/, '$1');
  if (!raw) return { ok: false, error: '路径为空' };
  const win = isWin(platform);
  try {
    if (kind === 'jdk') {
      const m = /^(.*)[\\/]bin[\\/]javac?(?:\.exe)?$/i.exec(raw);
      const home = m ? m[1] : raw;
      const javaName = win ? 'java.exe' : 'java';
      const java = joinP(platform, home, 'bin', javaName);
      const javac = joinP(platform, home, 'bin', win ? 'javac.exe' : 'javac');
      if (!(await statSafe(adapter, java))) return { ok: false, error: `未找到 JDK: ${java}` };
      const rel = await readSafe(adapter, joinP(platform, home, 'release'));
      const vm = /^JAVA_VERSION="([^"]+)"/m.exec(rel);
      const hasJavac = !!(await statSafe(adapter, javac));
      return { ok: true, category: 'jdks', entry: { home, java, javac: hasJavac ? javac : null, hasJavac, version: vm ? vm[1] : '', source: '自定义' } };
    }
    if (kind === 'node') {
      const looksExe = win ? /(^|[\\/])node\.exe$/i.test(raw) : /(^|[\\/])node$/.test(raw);
      let exe, home;
      if (looksExe) {
        exe = raw; let d = dirnameP(raw);
        home = (!win && /[\\/]bin$/.test(d)) ? dirnameP(d) : d;
      } else {
        home = raw;
        if (win) exe = joinP(platform, raw, 'node.exe');
        else { exe = joinP(platform, raw, 'bin', 'node'); if (!(await statSafe(adapter, exe))) exe = joinP(platform, raw, 'node'); }
      }
      if (!(await statSafe(adapter, exe))) return { ok: false, error: `未找到 Node 可执行文件: ${exe}` };
      return { ok: true, category: 'nodes', entry: { path: home, exe, version: '', source: '自定义' } };
    }
    if (kind === 'maven' || kind === 'gradle') {
      const names = kind === 'maven'
        ? (win ? ['mvn.cmd', 'mvn.bat', 'mvn'] : ['mvn'])
        : (win ? ['gradle.bat', 'gradle.cmd', 'gradle'] : ['gradle']);
      const st = await statSafe(adapter, raw);
      let path = null;
      if (st?.type === 'file') path = raw;
      else if (st?.type === 'dir') {
        for (const n of names) { const c = joinP(platform, raw, 'bin', n); if (await statSafe(adapter, c)) { path = c; break; } }
        if (!path) for (const n of names) { const c = joinP(platform, raw, n); if (await statSafe(adapter, c)) { path = c; break; } }
      }
      if (!path) return { ok: false, error: `未找到 ${kind === 'maven' ? 'Maven' : 'Gradle'} 可执行文件: ${raw}` };
      let home = dirnameP(path);
      if (/[\\/]bin$/i.test(home)) home = dirnameP(home);
      return { ok: true, category: kind, entry: { path, home, version: '', source: '自定义' } };
    }
    if (kind === 'idea') {
      const st = await statSafe(adapter, raw);
      let home = raw;
      if (st?.type === 'file' && /[\\/]bin$/i.test(dirnameP(raw))) home = dirnameP(dirnameP(raw));
      else if (st?.type === 'file') home = dirnameP(raw);
      if (!(await statSafe(adapter, home))) return { ok: false, error: `未找到 IDEA 目录: ${home}` };
      let info = {};
      try { info = JSON.parse(await readSafe(adapter, joinP(platform, home, 'product-info.json'))) || {}; } catch { /* optional */ }
      return { ok: true, category: 'ideas', entry: { home, name: info.name || 'IntelliJ IDEA', version: info.version || '', source: '自定义' } };
    }
    return { ok: false, error: `未知工具链类型: ${kind}` };
  } catch (e) { return { ok: false, error: e?.message || String(e) }; }
}

export function utf16leB64(str) {
  const s = String(str); let bin = '';
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); bin += String.fromCharCode(c & 255, c >> 8); }
  return btoa(bin);
}
export function buildScriptCommand(scriptPath, platform) {
  const win = isWin(platform);
  const lower = String(scriptPath).toLowerCase();
  if (lower.endsWith('.ps1')) {
    const ps = win ? 'powershell.exe' : 'pwsh';
    const script = String(scriptPath).replace(/'/g, "''");
    const envExpr = Object.keys(ENV_KINDS).map(k => `${k}=$env:${k}`).join('; ');
    const cmd = [
      "$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
      `& '${script}'`,
      `Write-Output '${ENV_BEGIN}'`,
      `[ordered]@{ ${envExpr} } | ConvertTo-Json -Compress`,
      `Write-Output '${ENV_END}'`,
    ].join('; ');
    return `${ps} -NoProfile${win ? ' -ExecutionPolicy Bypass' : ''} -EncodedCommand ${utf16leB64(cmd)}`;
  }
  if (win && (lower.endsWith('.bat') || lower.endsWith('.cmd'))) {
    return `call "${scriptPath}" & echo ${ENV_BEGIN} & set & echo ${ENV_END}`;
  }
  throw new Error(win ? '只支持 .ps1 / .bat / .cmd 脚本' : '只支持 .ps1 脚本');
}
function parseEnvBlock(raw) {
  if (!raw) return {};
  const t = raw.trim();
  if (t.startsWith('{')) { try { const o = JSON.parse(t); return o && typeof o === 'object' ? o : {}; } catch { /* fall through */ } }
  const env = {};
  for (const line of t.split(/\r?\n/)) { const i = line.indexOf('='); if (i > 0) env[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  return env;
}
function extractJsonObject(text) {
  const s = String(text || '');
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '{' && s[i] !== '[') continue;
    const stack = []; let quote = null, esc = false;
    for (let j = i; j < s.length; j++) {
      const ch = s[j];
      if (quote) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === quote) quote = null; continue; }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '{' || ch === '[') stack.push(ch === '{' ? '}' : ']');
      else if (ch === '}' || ch === ']') {
        if (stack.pop() !== ch) break;
        if (!stack.length) {
          try { const obj = JSON.parse(s.slice(i, j + 1)); if (obj && typeof obj === 'object') return obj; } catch { /* next candidate */ }
          i = j; break;
        }
      }
    }
  }
  return null;
}
export function parseScriptOutput(stdout) {
  const text = String(stdout || '');
  let scriptText = text, envRaw = '';
  const b = text.indexOf(ENV_BEGIN);
  if (b >= 0) {
    const e = text.indexOf(ENV_END, b + ENV_BEGIN.length);
    if (e >= 0) { envRaw = text.slice(b + ENV_BEGIN.length, e).trim(); scriptText = text.slice(0, b); }
  }
  const env = parseEnvBlock(envRaw);
  const manifest = extractJsonObject(scriptText);
  return { scriptText: scriptText.trim(), env, manifest };
}
function pathOfObject(category, x) {
  if (!x) return '';
  if (category === 'jdks') return x.home || x.path || '';
  if (category === 'nodes') return x.path || x.home || '';
  return x.path || x.home || '';
}
async function normalizeManifest(manifest, label, platform, adapter) {
  const src = manifest?.toolchains && typeof manifest.toolchains === 'object' ? manifest.toolchains : manifest;
  const lists = emptyLists(); const notes = [];
  for (const category of LISTS) {
    let values = [];
    for (const alias of ALIASES[category]) if (src?.[alias] != null) { values = Array.isArray(src[alias]) ? src[alias] : [src[alias]]; break; }
    for (const st of values) {
      if (typeof st === 'string') {
        const r = await inspectCustomPath(adapter, category === 'jdks' ? 'jdk' : category === 'nodes' ? 'node' : category === 'ideas' ? 'idea' : category, st, platform);
        if (r.ok) lists[category].push({ ...r.entry, source: label });
        else notes.push(`脚本清单：${r.error}`);
      } else if (st && typeof st === 'object') {
        const raw = pathOfObject(category, st);
        let entry = null;
        if (raw) {
          const r = await inspectCustomPath(adapter, category === 'jdks' ? 'jdk' : category === 'nodes' ? 'node' : category === 'ideas' ? 'idea' : category, raw, platform);
          if (r.ok) entry = { ...r.entry, ...st };
        }
        if (!entry) entry = { ...st };
        if (pathOfObject(category, entry)) { entry.source = label; lists[category].push(entry); }
        else notes.push(`脚本清单：${category} 条目缺少路径`);
      }
    }
  }
  return { lists, notes };
}
export async function runToolchainScript(adapter, scriptPath, platform) {
  scriptPath = String(scriptPath || '').trim().replace(/^"(.*)"$/, '$1');
  let cmd;
  try { cmd = buildScriptCommand(scriptPath, platform); }
  catch (e) { return { ok: false, error: e.message, lists: emptyLists(), notes: [] }; }
  let r;
  try { r = await adapter.exec(cmd, { cwd: dirnameP(scriptPath), timeoutMs: 60000 }); }
  catch (e) { return { ok: false, error: e?.message || String(e), lists: emptyLists(), notes: [] }; }
  if (r.timedOut) return { ok: false, error: '脚本执行超时（60 秒）', lists: emptyLists(), notes: [] };
  if (r.code !== 0) return { ok: false, error: `脚本退出码 ${r.code}: ${String(r.stderr || r.stdout || '').trim().slice(0, 400)}`, lists: emptyLists(), notes: [] };
  const parsed = parseScriptOutput(r.stdout);
  const label = `脚本 · ${basename(scriptPath)}`;
  let lists = emptyLists(); const notes = [];
  if (parsed.manifest) {
    const m = await normalizeManifest(parsed.manifest, label, platform, adapter);
    for (const k of LISTS) lists[k].push(...m.lists[k]);
    notes.push(...m.notes);
  }
  for (const [key, val] of Object.entries(parsed.env || {})) {
    const kind = ENV_KINDS[String(key).toUpperCase()];
    if (!kind || !val) continue;
    const r2 = await inspectCustomPath(adapter, kind, String(val), platform);
    if (r2.ok) lists[r2.category].push({ ...r2.entry, source: label });
    else notes.push(`${key}=${val}: ${r2.error}`);
  }
  const found = LISTS.reduce((n, k) => n + lists[k].length, 0);
  return { ok: true, lists, notes, code: 0, stdout: parsed.scriptText, stderr: r.stderr || '', found, message: found ? `脚本 ${basename(scriptPath)} 加载了 ${found} 个工具链` : `脚本 ${basename(scriptPath)} 运行成功，但没有发现工具链` };
}
