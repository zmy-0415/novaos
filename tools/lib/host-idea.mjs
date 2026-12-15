/* Read IntelliJ project metadata + raw run configuration XML for the host bridge.
 * Parsing run configurations lives in the browser app (pure JS, unit-tested).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function readText(p, max = 4 * 1024 * 1024) {
  const st = fs.statSync(p);
  if (st.size > max) throw new Error(`文件过大: ${p} (${st.size} 字节)`);
  return fs.readFileSync(p, 'utf8');
}
function existsFile(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }
function existsDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }
function gradleWrapperStatus(root) {
  const propsPath = path.join(root, 'gradle', 'wrapper', 'gradle-wrapper.properties');
  if (!existsFile(propsPath)) return null;
  let text = '';
  try { text = readText(propsPath, 256 * 1024); } catch { return null; }
  const m = /^distributionUrl\s*=\s*(.+)$/m.exec(text);
  if (!m) return null;
  const raw = m[1].trim();
  const url = raw.replace(/\\:/g, ':');
  const name = url.split('/').pop().split('?')[0].replace(/\.zip$/i, '');
  if (!name) return null;
  const distRoot = path.join(os.homedir(), '.gradle', 'wrapper', 'dists', name);
  let ready = false;
  const walk = (dir, depth) => {
    if (ready || depth < 0) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isFile()) {
        if (e.name.endsWith('.ok') || e.name === 'gradle.bat' || e.name === 'gradle') { ready = true; return; }
      } else if (e.isDirectory() && depth > 0) walk(path.join(dir, e.name), depth - 1);
    }
  };
  walk(distRoot, 3);
  return { name, ready };
}
function mavenArtifactId(xml) {
  let s = String(xml || '').replace(/<!--[\s\S]*?-->/g, '');
  for (const tag of ['parent', 'dependencies', 'dependencyManagement', 'build', 'profiles', 'reporting', 'modules']) {
    s = s.replace(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, 'g'), '');
  }
  const m = /<artifactId>\s*([^<]+?)\s*<\/artifactId>/.exec(s);
  return m ? m[1].trim() : '';
}
function mavenModules(root) {
  const rootPom = path.join(root, 'pom.xml');
  if (!existsFile(rootPom)) return [];
  const out = [], seen = new Set();
  const walk = (pomPath, relBase, depth) => {
    let text;
    try { text = readText(pomPath, 3 * 1024 * 1024); } catch { return; }
    const block = /<modules\b[^>]*>([\s\S]*?)<\/modules>/i.exec(text);
    if (!block) return;
    for (const m of block[1].matchAll(/<module>\s*([^<]+?)\s*<\/module>/g)) {
      const rel = String(m[1]).trim();
      if (!rel || rel.includes('${')) continue;
      const relDir = path.posix.join(relBase, rel.replace(/\\/g, '/')); // path.posix.join resolves both separators
      const abs = path.resolve(root, relDir);
      if (abs !== root && !abs.startsWith(root + path.sep)) continue;
      const key = relDir.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      let artifactId = '';
      try { artifactId = mavenArtifactId(readText(path.join(abs, 'pom.xml'), 3 * 1024 * 1024)); } catch { /* ignore */ }
      out.push({ path: relDir, name: path.posix.basename(relDir), artifactId });
      if (depth > 0) {
        const childPom = path.join(abs, 'pom.xml');
        if (existsFile(childPom)) walk(childPom, relDir, depth - 1);
      }
    }
  };
  walk(rootPom, '', 3);
  return out;
}

export function readIdeaProject(projectPath) {
  if (!projectPath) throw new Error('缺少项目路径');
  const root = path.resolve(String(projectPath));
  if (!existsDir(root)) throw new Error(`项目目录不存在: ${root}`);
  const idea = path.join(root, '.idea');
  const workspacePath = path.join(idea, 'workspace.xml');
  const workspace = existsFile(workspacePath) ? readText(workspacePath) : null;
  const runConfigurations = [];
  const runDirs = [
    { dir: path.join(idea, 'runConfigurations'), prefix: 'runConfigurations/' },
    { dir: path.join(root, '.run'), prefix: '.run/' },
  ];
  for (const { dir, prefix } of runDirs) {
    if (!existsDir(dir)) continue;
    const names = fs.readdirSync(dir).filter(n => /\.xml$/i.test(n)).sort();
    for (const name of names) {
      try {
        runConfigurations.push({ name: prefix + name, xml: readText(path.join(dir, name)) });
      } catch { /* skip unreadable config */ }
    }
  }
  let packageJson = null;
  const pkgPath = path.join(root, 'package.json');
  if (existsFile(pkgPath)) {
    try { packageJson = readText(pkgPath, 1024 * 1024); } catch { /* ignore */ }
  }
  const wrappers = [
    'mvnw', 'mvnw.cmd', 'gradlew', 'gradlew.bat',
  ].filter(n => existsFile(path.join(root, n)));
  const lockfiles = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb']
    .filter(n => existsFile(path.join(root, n)));
  return {
    projectPath: root,
    name: path.basename(root),
    hasIdea: existsDir(idea),
    workspace,
    workspacePath,
    runConfigurations,
    meta: {
      hasPom: existsFile(path.join(root, 'pom.xml')),
      hasGradle: ['build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts']
        .some(n => existsFile(path.join(root, n))),
      mavenModules: mavenModules(root),
      hasPackageJson: !!packageJson,
      packageJson,
      wrappers,
      lockfiles,
      nodeModules: existsDir(path.join(root, 'node_modules')),
      gradleWrapper: gradleWrapperStatus(root),
    },
  };
}
