/* Turn an IDEA run configuration (or an npm script) into a host shell command.
 * Pure JS: no DOM / VFS / host calls, so it is unit-testable.
 */
import { expandMacros } from './idea.js';

export function splitArgs(text) {
  const s = String(text ?? '');
  const out = [];
  let cur = '', quote = null, has = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === quote) { quote = null; continue; }
      if (quote === '"' && ch === '\\' && i + 1 < s.length && s[i + 1] === '"') { cur += '"'; i++; continue; }
      cur += ch;
    } else if (ch === '"' || ch === "'") { quote = ch; has = true; }
    else if (/\s/.test(ch)) {
      if (cur || has) { out.push(cur); cur = ''; has = false; }
    } else { cur += ch; }
  }
  if (cur || has) out.push(cur);
  return out;
}

function isAbs(p, win) {
  return /^([A-Za-z]:[\\/]|\\\\|\/)/.test(p) || (!win && p.startsWith('/'));
}
function joinHost(a, b, win) {
  const sep = win ? '\\' : '/';
  return String(a).replace(/[\\/]+$/, '') + sep + String(b).replace(/^[\\/]+/, '').replace(/[\\/]+/g, sep);
}
function collapse(p, win) {
  const sep = win ? '\\' : '/';
  let s = String(p).replace(win ? /\//g : /\\/g, sep);
  if (win) {
    const lead = /^[A-Za-z]:/.exec(s)?.[0] || '';
    const rest = s.slice(lead.length).split(sep);
    const stack = [];
    for (const seg of rest) {
      if (!seg || seg === '.') continue;
      if (seg === '..') stack.pop(); else stack.push(seg);
    }
    return lead + sep + stack.join(sep);
  }
  const abs = s.startsWith('/');
  const stack = [];
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') stack.pop(); else stack.push(seg);
  }
  return (abs ? '/' : '') + stack.join('/');
}
export function resolveWorkingDir(projectPath, raw, win) {
  let v = String(expandMacros(raw || '', projectPath) || '').trim();
  if (!v) return projectPath;
  v = v.replace(/\$PROJECT_DIR\$|\$MODULE_DIR\$/g, projectPath);
  if (v.includes('$')) return projectPath;
  if (!isAbs(v, win)) v = joinHost(projectPath, v, win);
  return collapse(v, win);
}

export function quoteArg(value, win) {
  const s = String(value ?? '');
  if (win) {
    if (!/[\s&|<>^()"!]/.test(s) && s !== '') return s;
    return `"${s.replace(/"/g, '\\"')}"`;
  }
  if (/^[\w@%+=:,./-]+$/.test(s) && s !== '') return s;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
function quoteArgs(list, win) { return list.map(x => quoteArg(x, win)).join(' '); }
function envPrefix(env, pathDirs, win) {
  const finalEnv = {};
  for (const [k, v] of Object.entries(env || {})) {
    if (!k || v == null || v === '') continue;
    finalEnv[k] = String(v).replace(/\r?\n/g, ' ');
  }
  if (pathDirs && pathDirs.length) {
    if (win) {
      const merged = [...pathDirs, ...(finalEnv.PATH ? [finalEnv.PATH] : ['%PATH%'])].join(';');
      delete finalEnv.Path; delete finalEnv.path;
      finalEnv.PATH = merged;
    } else if (!finalEnv.PATH) finalEnv.PATH = [...pathDirs, '$PATH'].join(':');
  }
  if (win) {
    const pieces = Object.entries(finalEnv).map(([k, v]) => `set "${k}=${v.replace(/"/g, "'")}"`);
    return pieces.length ? pieces.join(' && ') + ' && ' : '';
  }
  const pieces = Object.entries(finalEnv).map(([k, v]) => {
    if (k === 'PATH' && pathDirs && pathDirs.length && !env?.PATH) {
      return `PATH=${pathDirs.map(d => quoteArg(d, false)).join(':')}:"$PATH"`;
    }
    return `${k}=${quoteArg(v, false)}`;
  });
  return pieces.length ? pieces.join(' ') + ' ' : '';
}
function b64(str) {
  const bytes = new TextEncoder().encode(String(str ?? ''));
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}
function wrap(buildPath, win) {
  if (win && /\.(cmd|bat)$/i.test(buildPath)) return `call ${quoteArg(buildPath, win)}`;
  return quoteArg(buildPath, win);
}
function wrapper(meta, platform, names) {
  const list = new Set(meta?.wrappers || []);
  for (const n of names) if (list.has(n)) return n;
  return null;
}
function firstTool(arr) { return Array.isArray(arr) && arr.length ? arr[0] : null; }
function pickGradle(meta, toolchains, projectPath, win, platform) {
  const wrapperName = wrapper(meta, platform, win ? ['gradlew.bat', 'gradlew'] : ['gradlew']);
  const wrapperPath = wrapperName ? joinHost(projectPath, wrapperName, win) : null;
  const systemPath = firstTool(toolchains.gradle)?.path || null;
  const ready = meta?.gradleWrapper?.ready;
  /* 项目 wrapper 的发行版没下载完时，优先用已安装的系统 Gradle，避免 wrapper 长时间下载 */
  if (wrapperPath && (ready !== false || !systemPath)) return { path: wrapperPath, note: '' };
  if (systemPath) {
    return {
      path: systemPath,
      note: wrapperPath && ready === false ? '项目 gradlew 的发行版尚未下载完成，已改用系统 Gradle。' : '',
    };
  }
  if (wrapperPath) return { path: wrapperPath, note: '' };
  return null;
}
/** IDEA Gradle 模块名常为 project.main / parent.sub.main；Gradle 项目名是末段。 */
function gradleModuleName(module) {
  let m = String(module || '').trim().replace(/\.(main|test)$/i, '');
  if (m.includes('.')) m = m.split('.').pop();
  return m;
}
function mavenModuleTarget(meta, module) {
  const mods = Array.isArray(meta?.mavenModules) ? meta.mavenModules : [];
  if (!mods.length) return null;
  const raw = String(module || '').trim().replace(/\.(main|test)$/i, '');
  if (!raw) return null;
  const last = raw.split('.').pop();
  const found = mods.find(m => raw === m.artifactId || raw === m.path || raw === m.name
      || last === m.artifactId || last === m.name || last === m.path || (m.path || '').endsWith('/' + last));
  /* IDEA 模块名可能停留在旧名称；只有一个 Maven 模块时没有歧义，直接用该模块。 */
  return found || (mods.length === 1 ? mods[0] : null);
}

function packageManagerFor(meta, toolchains) {
  const locks = meta?.lockfiles || [];
  let name = locks.includes('pnpm-lock.yaml') ? 'pnpm'
    : locks.includes('yarn.lock') ? 'yarn'
      : locks.includes('bun.lockb') ? 'bun' : 'npm';
  const found = (toolchains?.packageManagers || []).find(x => x.name === name);
  if (!found) name = 'npm';
  const found2 = (toolchains?.packageManagers || []).find(x => x.name === name);
  return { name, path: found2?.path || '', found: !!found2 };
}

/**
 * @param {object} p
 * @param {object} p.config normalized IDEA config or {kind:'npm', name, script}
 * @param {string} p.projectPath host absolute project path
 * @param {object} [p.meta] host-idea meta (hasPom, hasGradle, wrappers, lockfiles...)
 * @param {object} [p.toolchains] host toolchains response
 * @param {object|null} [p.jdk] selected JDK {home, java, javac, version}
 * @param {object|null} [p.node] selected Node {path, exe, version}
 * @param {string} [p.agentRoot]
 * @param {string} [p.gradleInit]
 * @param {string} [p.platform] 'win32' | 'linux' | 'darwin'
 */
export function buildRunPlan(p) {
  const { config, projectPath, meta = {}, toolchains = {}, jdk = null, node = null } = p;
  const platform = p.platform || toolchains.platform || 'linux';
  const win = platform === 'win32';
  const kind = config?.kind;
  const cwd = resolveWorkingDir(projectPath, config?.workingDir || '', win);
  const base = { ok: true, kind, name: config?.name || '', cwd, title: config?.name || '' };
  const env = { ...(config?.env || {}) };
  if (jdk?.home) env.JAVA_HOME = jdk.home;
  const javaFor = () => (jdk?.java || (jdk?.home ? joinHost(jdk.home, `bin/${win ? 'java.exe' : 'java'}`, win) : ''));

  try {
    if (kind === 'npm' || kind === 'node-script') {
      const pm = packageManagerFor(meta, toolchains);
      const nodeDirs = node?.path ? [node.path] : [];
      const pmExe = pm.path || pm.name;
      const cmd = `${envPrefix({ ...(config?.env || {}) }, nodeDirs, win)}${wrap(pmExe, win)} run ${quoteArg(config.script, win)}`;
      return { ...base, command: cmd, description: `${pm.name} run ${config.script}`, packageManager: pm.name };
    }

    if (kind === 'maven') {
      const wrapperName = wrapper(meta, platform, win ? ['mvnw.cmd', 'mvnw'] : ['mvnw']);
      const mavenPath = wrapperName ? joinHost(projectPath, wrapperName, win) : firstTool(toolchains.maven)?.path;
      if (!mavenPath) return { ok: false, error: '未找到 Maven（也没有项目 mvnw 包装器）。请先安装 Maven 或添加 Maven Wrapper。' };
      const goals = [...(config.goals || [])];
      if (!goals.length) return { ok: false, error: `Maven 配置「${config.name}」没有 goals` };
      const args = [];
      if (config.profiles?.length) args.push(`-P${config.profiles.join(',')}`);
      if (config.cmdOptions) args.push(...splitArgs(config.cmdOptions));
      args.push(...goals);
      if (config.vmOptions && !env.MAVEN_OPTS) env.MAVEN_OPTS = config.vmOptions;
      const command = `${envPrefix(env, null, win)}${wrap(mavenPath, win)} ${quoteArgs(args, win)}`;
      return { ...base, command, description: `Maven: ${goals.join(' ')}` };
    }

    if (kind === 'gradle') {
      const gradleChoice = pickGradle(meta, toolchains, projectPath, win, platform);
      if (!gradleChoice) return { ok: false, error: '未找到 Gradle（也没有项目 gradlew 包装器）。请先安装 Gradle 或添加 Gradle Wrapper。' };
      const tasks = [...(config.tasks || [])];
      if (!tasks.length) return { ok: false, error: `Gradle 配置「${config.name}」没有任务` };
      if (config.vmOptions && !env.GRADLE_OPTS) env.GRADLE_OPTS = config.vmOptions;
      const args = ['--console=plain', ...tasks, ...splitArgs(config.scriptParameters || '')];
      const command = `${envPrefix(env, null, win)}${wrap(gradleChoice.path, win)} ${quoteArgs(args, win)}`;
      return { ...base, command, description: `Gradle: ${tasks.join(' ')}`, note: gradleChoice.note };
    }

    if (kind === 'application' || kind === 'springboot') {
      const mainClass = config.mainClass || '';
      const progArgs = splitArgs(config.programParameters || '');
      const vmArgs = splitArgs(config.vmOptions || '');
      if (meta.hasPom) {
        const wrapperName = wrapper(meta, platform, win ? ['mvnw.cmd', 'mvnw'] : ['mvnw']);
        const mavenPath = wrapperName ? joinHost(projectPath, wrapperName, win) : firstTool(toolchains.maven)?.path;
        if (!mavenPath) return { ok: false, error: '项目包含 pom.xml，但没有 Maven。请安装 Maven 或添加 Maven Wrapper。' };
        if (!mainClass) return { ok: false, error: `Application 配置「${config.name}」缺少 MAIN_CLASS_NAME` };
        if (config.vmOptions) env.MAVEN_OPTS = [env.MAVEN_OPTS, config.vmOptions].filter(Boolean).join(' ');
        const mavenModule = mavenModuleTarget(meta, config.module);
        if (mavenModule) {
          /* 真正的 Maven 多模块：先在根 reactor 安装模块及依赖，再在目标模块上 exec:java。
             直接把 exec:java 加到 -am reactor 会在第一个依赖模块里找不到主类。 */
          const modulePath = String(mavenModule.path || '').replace(/\\/g, '/');
          const modulePom = joinHost(projectPath, modulePath.replace(/\//g, win ? '\\' : '/') + (win ? '\\' : '/') + 'pom.xml', win);
          const installArgs = ['-q', '-Dmaven.test.skip=true', '-pl', modulePath, '-am', 'install'];
          const runArgs = ['-q', '-f', modulePom, 'exec:java', `-Dexec.mainClass=${mainClass}`];
          if (config.programParameters) runArgs.push(`-Dexec.args=${config.programParameters}`);
          const command = `${envPrefix(env, null, win)}${wrap(mavenPath, win)} ${quoteArgs(installArgs, win)} && ${wrap(mavenPath, win)} ${quoteArgs(runArgs, win)}`;
          return { ...base, command, cwd: projectPath, description: `Application (Maven 多模块): ${mainClass}` };
        }
        if ((meta.mavenModules || []).length) {
          return { ok: false, error: `Maven 多模块项目里找不到 IDEA 模块「${config.module || '(未指定)'}」。请确认模块名或同步 Maven 项目。` };
        }
        const args = ['-q', '-DskipTests', 'compile', 'exec:java', `-Dexec.mainClass=${mainClass}`];
        if (config.programParameters) args.push(`-Dexec.args=${config.programParameters}`);
        const command = `${envPrefix(env, null, win)}${wrap(mavenPath, win)} ${quoteArgs(args, win)}`;
        return { ...base, command, description: `Application (Maven exec): ${mainClass}` };
      }
      if (meta.hasGradle) {
        const gradleChoice = pickGradle(meta, toolchains, projectPath, win, platform);
        const initPath = p.gradleInit || toolchains.gradleInit;
        if (!gradleChoice) return { ok: false, error: '项目包含 Gradle 构建，但没有 Gradle。请安装 Gradle 或添加 Gradle Wrapper。' };
        if (!initPath) return { ok: false, error: '缺少 Gradle 运行辅助脚本（重新扫描工具链以获取）' };
        if (!mainClass) return { ok: false, error: `Application 配置「${config.name}」缺少 MAIN_CLASS_NAME` };
        const args = [
          '--console=plain', '-q', '-I', initPath, 'novaRun',
          `-PnovaMainClassB64=${b64(mainClass)}`,
          `-PnovaArgsB64=${b64(progArgs.join('\0'))}`,
          `-PnovaVmArgsB64=${b64(vmArgs.join('\0'))}`,
          `-PnovaWorkDirB64=${b64(cwd)}`,
          `-PnovaModuleB64=${b64(gradleModuleName(config.module))}`,
          `-PnovaJavaB64=${b64(javaFor())}`,
        ];
        const command = `${envPrefix(env, null, win)}${wrap(gradleChoice.path, win)} ${quoteArgs(args, win)}`;
        return { ...base, command, cwd: projectPath, description: `Application (Gradle JavaExec): ${mainClass}`, runCwd: cwd, note: gradleChoice.note };
      }
      if (!mainClass) return { ok: false, error: `Application 配置「${config.name}」缺少 MAIN_CLASS_NAME` };
      const agentRoot = p.agentRoot || toolchains.agentRoot;
      if (!agentRoot) return { ok: false, error: '缺少 plain-java-run 辅助脚本路径（请重新扫描工具链）' };
      const runner = joinHost(joinHost(agentRoot, 'tools', win), 'plain-java-run.mjs', win);
      const nodeExe = node?.exe || 'node';
      const args = [runner, b64(projectPath), b64(mainClass), b64(JSON.stringify(progArgs)), b64(JSON.stringify(vmArgs)), b64(jdk?.home || ''), b64(cwd)];
      const command = `${envPrefix({ ...(config?.env || {}) }, null, win)}${quoteArg(nodeExe, win)} ${quoteArgs(args, win)}`;
      return { ...base, command, description: `Application (javac): ${mainClass}` };
    }

    return { ok: false, error: `不支持的运行配置类型: ${kind || '未知'}` };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

export function nodeScriptConfigs(meta = {}) {
  let pkg;
  try { pkg = JSON.parse(meta.packageJson || '{}'); } catch { return []; }
  const scripts = pkg?.scripts || {};
  if (!scripts || typeof scripts !== 'object') return [];
  return Object.entries(scripts).map(([name, script]) => ({
    kind: 'npm', name: `npm: ${name}`, script: String(name), commandText: String(script || ''),
    source: 'package.json', type: 'package.json', module: '', env: {},
  }));
}
