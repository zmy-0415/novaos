/* Host-side toolchain discovery for NovaOS host bridge.
 * Pure Node built-ins: JDK / Node / Maven / Gradle / IDEA + recent IDEA projects.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const HOME = os.homedir();
const ENV = process.env;
const AGENT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}
function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}
function exe(...names) { return names.flat().filter(Boolean); }
function listDirs(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => path.join(dir, d.name)); }
  catch { return []; }
}
function findOnPath(names) {
  const dirs = String(ENV.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of names) {
      const p = path.join(dir, name);
      if (isFile(p)) return p;
    }
  }
  return null;
}
function runText(file, args = [], timeout = 5000) {
  try {
    let r;
    if (WIN && /\.(cmd|bat)$/i.test(file)) {
      const quote = s => /[\s&()]/.test(s) ? `"${String(s).replace(/"/g, '\\"')}"` : s;
      const cmdline = `call ${quote(file)}${args.length ? ' ' + args.map(quote).join(' ') : ''}`;
      r = spawnSync(ENV.ComSpec || 'cmd.exe', ['/d', '/c', cmdline], {
        encoding: 'utf8', timeout, windowsHide: true, windowsVerbatimArguments: true,
      });
    } else {
      r = spawnSync(file, args, { encoding: 'utf8', timeout, windowsHide: true });
    }
    return `${r.stdout || ''}${r.stderr || ''}`;
  } catch { return ''; }
}
function firstMatch(text, re) {
  const m = re.exec(text || '');
  return m ? (m[1] || '').trim() : '';
}
function dedupeBy(items, keyFn) {
  const seen = new Set(), out = [];
  for (const item of items) {
    if (!item) continue;
    const key = keyFn(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/* ---------------- JDK ---------------- */
function jdkVersion(home) {
  const rel = path.join(home, 'release');
  if (isFile(rel)) {
    const text = fs.readFileSync(rel, 'utf8');
    const v = firstMatch(text, /^JAVA_VERSION="([^"]+)"/m);
    if (v) return v;
  }
  const java = path.join(home, 'bin', WIN ? 'java.exe' : 'java');
  const text = runText(java, ['-version'], 4000);
  return firstMatch(text, /version "([^"]+)"/) || '';
}

function addJdk(list, seen, home, source) {
  if (!home) return;
  let full;
  try { full = path.resolve(home); } catch { return; }
  const java = path.join(full, 'bin', WIN ? 'java.exe' : 'java');
  const javac = path.join(full, 'bin', WIN ? 'javac.exe' : 'javac');
  if (!isFile(java)) return;
  const key = WIN ? full.toLowerCase() : full;
  if (seen.has(key)) return;
  seen.add(key);
  list.push({
    home: full,
    java,
    javac: isFile(javac) ? javac : null,
    hasJavac: isFile(javac),
    version: jdkVersion(full),
    source,
  });
}

function scanJavaTree(root, source, depth, list, seen) {
  if (!root || !isDir(root)) return;
  addJdk(list, seen, root, source);
  if (depth <= 0) return;
  for (const child of listDirs(root)) {
    const direct = path.join(child, 'bin', WIN ? 'java.exe' : 'java');
    if (isFile(direct)) {
      addJdk(list, seen, child, source);
      // Android Studio / JetBrains installs keep a bundled JBR.
      const jbr = path.join(child, 'jbr');
      if (isDir(jbr)) addJdk(list, seen, jbr, source + ' · JBR');
    } else {
      scanJavaTree(child, source, depth - 1, list, seen);
    }
  }
}

function findJdks() {
  const list = [], seen = new Set();
  // 1. Current java on PATH → ask its own JVM for java.home.
  const javaOnPath = findOnPath(WIN ? ['java.exe', 'java'] : ['java']);
  if (javaOnPath) {
    const props = runText(javaOnPath, ['-XshowSettings:properties', '-version'], 6000);
    const home = firstMatch(props, /^\s*java\.home = (.+)$/m);
    if (home) addJdk(list, seen, home, 'PATH');
    else addJdk(list, seen, path.resolve(path.dirname(javaOnPath), '..'), 'PATH');
  }
  // 2. Environment variables and known roots.
  addJdk(list, seen, ENV.JAVA_HOME, 'JAVA_HOME');
  addJdk(list, seen, ENV.JDK_HOME, 'JDK_HOME');
  if (WIN) {
    const roots = [
      path.join(HOME, '.jdks'),
      ENV.ProgramFiles && path.join(ENV.ProgramFiles, 'Java'),
      ENV['ProgramFiles(x86)'] && path.join(ENV['ProgramFiles(x86)'], 'Java'),
      ENV.ProgramFiles && path.join(ENV.ProgramFiles, 'Eclipse Adoptium'),
      ENV.ProgramFiles && path.join(ENV.ProgramFiles, 'AdoptOpenJDK'),
      ENV.ProgramFiles && path.join(ENV.ProgramFiles, 'Microsoft'),
      ENV.ProgramFiles && path.join(ENV.ProgramFiles, 'Amazon Corretto'),
      ENV.ProgramFiles && path.join(ENV.ProgramFiles, 'BellSoft'),
      ENV.ProgramFiles && path.join(ENV.ProgramFiles, 'Zulu'),
      ENV.ProgramFiles && path.join(ENV.ProgramFiles, 'JetBrains'),
      ENV.ProgramFiles && path.join(ENV.ProgramFiles, 'Android', 'Android Studio'),
      ENV.ProgramFiles && path.join(ENV.ProgramFiles, 'Android'),
      ENV.LOCALAPPDATA && path.join(ENV.LOCALAPPDATA, 'Programs', 'Eclipse Adoptium'),
    ];
    for (const r of roots) scanJavaTree(r, path.basename(r) || 'scan', 2, list, seen);
  } else {
    const roots = [
      path.join(HOME, '.jdks'),
      path.join(HOME, '.sdkman', 'candidates', 'java'),
      '/usr/lib/jvm',
      '/usr/java',
      '/opt',
      '/Library/Java/JavaVirtualMachines',
    ];
    for (const r of roots) scanJavaTree(r, path.basename(r) || 'scan', 2, list, seen);
  }
  return list.sort((a, b) => String(a.home).localeCompare(String(b.home)));
}

/* ---------------- Node / package managers ---------------- */
function nodeVersion(exePath) {
  const text = runText(exePath, ['-v'], 3000);
  return firstMatch(text, /^v?([0-9][^\s]*)/m);
}
function addNode(list, seen, home, source) {
  if (!home) return;
  let full;
  try { full = path.resolve(home); } catch { return; }
  const exePath = WIN ? path.join(full, 'node.exe') : path.join(full, 'bin', 'node');
  if (!isFile(exePath)) return;
  const key = WIN ? full.toLowerCase() : full;
  if (seen.has(key)) return;
  seen.add(key);
  list.push({ path: full, exe: exePath, version: nodeVersion(exePath), source });
}
function scanNodeTree(root, source, depth, list, seen) {
  if (!root || !isDir(root)) return;
  addNode(list, seen, root, source);
  if (depth <= 0) return;
  for (const child of listDirs(root)) {
    if (WIN && isFile(path.join(child, 'node.exe'))) addNode(list, seen, child, source);
    else if (!WIN && isFile(path.join(child, 'bin', 'node'))) addNode(list, seen, child, source);
    else scanNodeTree(child, source, depth - 1, list, seen);
  }
}
function findNodes() {
  const list = [], seen = new Set();
  const onPath = findOnPath(WIN ? ['node.exe', 'node'] : ['node']);
  if (onPath) {
    if (WIN) addNode(list, seen, path.dirname(onPath), 'PATH');
    else addNode(list, seen, path.dirname(path.dirname(onPath)), 'PATH');
  }
  if (WIN) {
    const roots = [
      ENV.ProgramFiles && path.join(ENV.ProgramFiles, 'nodejs'),
      ENV['ProgramFiles(x86)'] && path.join(ENV['ProgramFiles(x86)'], 'nodejs'),
      ENV.NVM_HOME,
      ENV.NVM_SYMLINK,
      ENV.APPDATA && path.join(ENV.APPDATA, 'nvm'),
      ENV.APPDATA && path.join(ENV.APPDATA, 'fnm', 'node-versions'),
      ENV.USERPROFILE && path.join(ENV.USERPROFILE, '.nvm', 'versions', 'node'),
      ENV.LOCALAPPDATA && path.join(ENV.LOCALAPPDATA, 'Volta', 'tools', 'image', 'node'),
      ENV.USERPROFILE && path.join(ENV.USERPROFILE, 'scoop', 'apps', 'nodejs', 'current'),
      ENV.USERPROFILE && path.join(ENV.USERPROFILE, 'scoop', 'apps', 'nodejs-lts', 'current'),
    ];
    for (const r of roots) scanNodeTree(r, 'scan', 3, list, seen);
  } else {
    const roots = [
      '/usr/local', '/opt/homebrew/bin', '/usr/bin', '/opt',
      path.join(HOME, '.nvm', 'versions', 'node'),
      path.join(HOME, '.volta', 'tools', 'image', 'node'),
      path.join(HOME, '.local', 'share', 'fnm'),
    ];
    for (const r of roots) scanNodeTree(r, 'scan', 3, list, seen);
  }
  return list.sort((a, b) => String(a.path).localeCompare(String(b.path)));
}

function packageManagers() {
  const names = WIN
    ? [['npm.cmd', 'npm'], ['pnpm.cmd', 'pnpm'], ['yarn.cmd', 'yarn']]
    : [['npm'], ['pnpm'], ['yarn']];
  return names.map(([file, label]) => {
    const p = findOnPath([file, label]);
    if (!p) return null;
    const text = runText(p, ['-v'], 4000);
    return { name: label, path: p, version: firstMatch(text, /^([0-9][^\s]*)/m) };
  }).filter(Boolean);
}

/* ---------------- Maven / Gradle / IDEA ---------------- */
function findFilesUnder(dir, names, depth) {
  if (!dir || !isDir(dir) || depth < 0) return [];
  const out = [];
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...findFilesUnder(p, names, depth - 1));
    else if (e.isFile() && names.includes(e.name)) out.push(p);
  }
  return out;
}
function buildTool(kind, names, envVars, roots, extraPaths = []) {
  const found = [];
  const seen = new Set();
  const add = (exePath, source) => {
    if (!exePath || !isFile(exePath)) return;
    let home = path.resolve(path.dirname(exePath), '..');
    if (!WIN && (path.basename(exePath) === 'gradle' || path.basename(exePath) === 'mvn')) home = path.resolve(path.dirname(exePath), '..');
    const key = (WIN ? exePath.toLowerCase() : exePath);
    if (seen.has(key)) return;
    seen.add(key);
    const text = runText(exePath, ['--version'], 8000);
    const version = kind === 'gradle'
      ? firstMatch(text, /^Gradle\s+([0-9][^\s]*)/m)
      : firstMatch(text, /Apache Maven\s+([0-9][^\s]*)/);
    found.push({ path: exePath, home, version, source });
  };
  const onPath = findOnPath(names);
  if (onPath) add(onPath, 'PATH');
  for (const k of envVars) {
    const home = ENV[k];
    if (!home) continue;
    add(WIN ? path.join(home, 'bin', kind === 'gradle' ? 'gradle.bat' : 'mvn.cmd')
      : path.join(home, 'bin', kind), k);
  }
  for (const r of roots) {
    if (!r || !isDir(r)) continue;
    for (const child of listDirs(r)) {
      add(WIN ? path.join(child, 'bin', kind === 'gradle' ? 'gradle.bat' : 'mvn.cmd')
        : path.join(child, 'bin', kind), 'scan');
    }
  }
  for (const exePath of extraPaths) {
    if (WIN && !/\.(cmd|bat)$/i.test(exePath)) continue;
    add(exePath, 'wrapper');
  }
  return dedupeBy(found, x => x.path);
}
function findMaven() {
  const names = WIN ? ['mvn.cmd', 'mvn.bat', 'mvn'] : ['mvn'];
  return buildTool('maven', names, ['MAVEN_HOME', 'M2_HOME'], [
    ENV.ProgramFiles && path.join(ENV.ProgramFiles, 'apache-maven'),
    ENV['ProgramFiles(x86)'] && path.join(ENV['ProgramFiles(x86)'], 'apache-maven'),
  ], findFilesUnder(path.join(HOME, '.m2', 'wrapper', 'dists'), names, 4));
}
function findGradle() {
  const names = WIN ? ['gradle.bat', 'gradle.cmd', 'gradle'] : ['gradle'];
  return buildTool('gradle', names, ['GRADLE_HOME'], [
    ENV.ProgramFiles && path.join(ENV.ProgramFiles, 'gradle'),
    ENV.LOCALAPPDATA && path.join(ENV.LOCALAPPDATA, 'Programs', 'gradle'),
    path.join(HOME, '.gradle'),
  ], findFilesUnder(path.join(HOME, '.gradle', 'wrapper', 'dists'), names, 4));
}
function ideaInstall(home, source) {
  if (!home) return null;
  let full;
  try { full = path.resolve(home); } catch { return null; }
  const infoPath = path.join(full, 'product-info.json');
  if (!isFile(infoPath)) return null;
  let info = null;
  try { info = JSON.parse(fs.readFileSync(infoPath, 'utf8')); } catch { return null; }
  return { home: full, name: info.name || 'IntelliJ IDEA', version: info.version || '', source };
}
function findIdeas() {
  const list = [], seen = new Set();
  const add = (home, source) => {
    const info = ideaInstall(home, source);
    if (!info) return;
    const key = WIN ? info.home.toLowerCase() : info.home;
    if (seen.has(key)) return;
    seen.add(key);
    list.push(info);
  };
  const names = WIN ? ['idea64.exe', 'idea.bat', 'idea.cmd'] : ['idea', 'idea.sh'];
  const onPath = findOnPath(names);
  if (onPath) add(path.resolve(path.dirname(onPath), '..'), 'PATH');
  const roots = WIN
    ? [
      ENV.ProgramFiles && path.join(ENV.ProgramFiles, 'JetBrains'),
      ENV['ProgramFiles(x86)'] && path.join(ENV['ProgramFiles(x86)'], 'JetBrains'),
      ENV.LOCALAPPDATA && path.join(ENV.LOCALAPPDATA, 'Programs', 'IntelliJ IDEA'),
      ENV.LOCALAPPDATA && path.join(ENV.LOCALAPPDATA, 'JetBrains', 'Toolbox', 'apps'),
    ]
    : MAC ? ['/Applications'] : ['/opt', '/usr/local'];
  for (const r of roots) {
    if (!r || !isDir(r)) continue;
    for (const child of listDirs(r)) {
      add(child, 'scan');
      for (const grand of listDirs(child)) add(grand, 'scan');
    }
  }
  return dedupeBy(list, x => x.home);
}

/* ---------------- IDEA recent projects ---------------- */
function xmlDecode(s) {
  return String(s).replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function expandProjectKey(key) {
  let s = xmlDecode(key);
  s = s.replace(/\$USER_HOME\$/g, HOME).replace(/\$HOME\$/g, HOME);
  if (WIN) s = s.replace(/\//g, '\\');
  return s;
}
function recentIdeas() {
  const configs = WIN
    ? [ENV.APPDATA && path.join(ENV.APPDATA, 'JetBrains')]
    : MAC ? [path.join(HOME, 'Library', 'Application Support', 'JetBrains')]
      : [path.join(HOME, '.config', 'JetBrains'), path.join(HOME, '.local', 'share', 'JetBrains')];
  const rows = [];
  for (const base of configs) {
    if (!base || !isDir(base)) continue;
    const dirs = listDirs(base).filter(d => /IntelliJIDEA|IntelliJIdea|IdeaIC/i.test(path.basename(d)));
    for (const dir of dirs) {
      const file = path.join(dir, 'options', 'recentProjects.xml');
      if (!isFile(file)) continue;
      let xml = '';
      try { xml = fs.readFileSync(file, 'utf8'); } catch { continue; }
      const re = /<entry\s+key="([^"]+)">([\s\S]*?)<\/entry>/g;
      let m;
      while ((m = re.exec(xml))) {
        const projectPath = expandProjectKey(m[1]);
        if (!isDir(projectPath)) continue;
        const ts = firstMatch(m[2], /name="activationTimestamp"\s+value="(\d+)"/);
        rows.push({
          path: projectPath,
          name: path.basename(projectPath),
          lastOpened: ts ? Number(ts) : 0,
          source: path.basename(dir),
        });
      }
    }
  }
  return dedupeBy(rows.sort((a, b) => (b.lastOpened || 0) - (a.lastOpened || 0)),
    x => WIN ? x.path.toLowerCase() : x.path).slice(0, 60);
}

/* ---------------- misc tools ---------------- */
function toolInfo(names, args) {
  const p = findOnPath(names);
  if (!p) return null;
  return { path: p, version: firstMatch(runText(p, args, 4000), /([0-9]+\.[0-9]+(?:\.[0-9]+)?)/) };
}

export function scanToolchains() {
  const ideas = findIdeas();
  const jdks = findJdks();
  const nodes = findNodes();
  // IntelliJ bundled JBRs are useful for running Java even if not full JDKs.
  const jdkSeen = new Set(jdks.map(j => WIN ? j.home.toLowerCase() : j.home));
  for (const idea of ideas) {
    const jbr = path.join(idea.home, 'jbr');
    if (isDir(jbr)) {
      const key = WIN ? jbr.toLowerCase() : jbr;
      if (!jdkSeen.has(key) && isFile(path.join(jbr, 'bin', WIN ? 'java.exe' : 'java'))) {
        jdkSeen.add(key);
        jdks.push({
          home: jbr, java: path.join(jbr, 'bin', WIN ? 'java.exe' : 'java'),
          javac: isFile(path.join(jbr, 'bin', WIN ? 'javac.exe' : 'javac'))
            ? path.join(jbr, 'bin', WIN ? 'javac.exe' : 'javac') : null,
          hasJavac: isFile(path.join(jbr, 'bin', WIN ? 'javac.exe' : 'javac')),
          version: jdkVersion(jbr), source: 'IDEA JBR',
        });
      }
    }
  }
  return {
    platform: process.platform,
    home: HOME,
    agentRoot: AGENT_ROOT,
    gradleInit: path.join(AGENT_ROOT, 'tools', 'gradle-nova-run.init.gradle'),
    jdks,
    nodes,
    packageManagers: packageManagers(),
    maven: findMaven(),
    gradle: findGradle(),
    ideas,
    recentProjects: recentIdeas(),
    tools: {
      git: toolInfo(WIN ? ['git.exe', 'git'] : ['git'], ['--version']),
      docker: toolInfo(WIN ? ['docker.exe', 'docker'] : ['docker'], ['--version']),
      ssh: toolInfo(WIN ? ['ssh.exe', 'ssh'] : ['ssh'], ['-V']),
    },
  };
}

export { findOnPath, runText, HOME, WIN };
