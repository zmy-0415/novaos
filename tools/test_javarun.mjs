/* Java 运行台：IDEA 配置解析 / 启动命令生成 / 宿主辅助接口 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseIdeaRuns, parseConfiguration, decodeXml, parseAttrs, expandMacros } from '../src/apps/javarun/lib/idea.js';
import { buildRunPlan, splitArgs, resolveWorkingDir, nodeScriptConfigs } from '../src/apps/javarun/lib/runplan.js';
import { scanToolchains } from './lib/host-toolchains.mjs';
import { readIdeaProject } from './lib/host-idea.mjs';
import {
  CUSTOM_KINDS, ENV_BEGIN, ENV_END, normalizeCustomConfig, mergeToolchainData,
  inspectCustomPath, buildScriptCommand, parseScriptOutput, runToolchainScript,
} from '../src/apps/javarun/lib/custom.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
let fail = 0;
function check(name, cond, extra) {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${extra ? `  (${extra})` : ''}`);
  if (!cond) { fail++; process.exitCode = 1; }
}

/* ---------------- 1. XML/IDEA 解析 ---------------- */
check('decodeXml：实体反转义', decodeXml('&lt;a&gt; &amp; &quot;b&quot;') === '<a> & "b"');
const attrs = parseAttrs('name="Main" type="Application" temporary="true"');
check('parseAttrs：属性表', attrs.name === 'Main' && attrs.type === 'Application' && attrs.temporary === 'true');

const applicationXml = `<component name="RunManager">
<configuration name="DemoApplication" type="Application" factoryName="Application">
<option name="MAIN_CLASS_NAME" value="com.example.DemoApplication" />
<module name="demo" />
<option name="VM_PARAMETERS" value="-Xmx1g -Dspring.profiles.active=dev" />
<option name="PROGRAM_PARAMETERS" value="--server.port 8080" />
<option name="WORKING_DIRECTORY" value="$PROJECT_DIR$" />
<option name="ALTERNATIVE_JRE_PATH" value="C:/jdk-17" />
<option name="ALTERNATIVE_JRE_PATH_ENABLED" value="true" />
<option name="ENV_VARIABLES"><envs><env name="APP_ENV" value="dev" /><env name="SPACE" value="a b" /></envs></option>
</configuration>
<configuration name="demo [clean]" type="MavenRunConfiguration" factoryName="Maven">
  <MavenSettings><option name="myRunnerParameters"><MavenRunnerParameters>
    <option name="goals"><list><option value="clean" /><option value="compile" /></list></option>
    <option name="profiles"><set><option value="dev" /></set></option>
    <option name="cmdOptions" value="-DskipTests" />
    <option name="workingDirPath" value="$PROJECT_DIR$" />
  </MavenRunnerParameters></option></MavenSettings>
</configuration>
<configuration name="bootRun" type="GradleRunConfiguration" factoryName="Gradle">
  <ExternalSystemSettings>
    <option name="externalProjectPath" value="$PROJECT_DIR$" />
    <option name="taskNames"><list><option value="bootRun" /><option value="--args=--debug" /></list></option>
    <option name="scriptParameters" value="--stacktrace" />
    <option name="vmOptions" value="-Xmx512m" />
  </ExternalSystemSettings>
</configuration>
<configuration name="boot" type="SpringBootApplicationConfigurationType" factoryName="Spring Boot">
  <option name="MAIN_CLASS_NAME" value="com.example.Boot" />
</configuration>
<configuration default="true" type="Application" factoryName="Application">
  <option name="MAIN_CLASS_NAME" value="should.be.ignored" />
</configuration>
</component>`;

const configs = parseIdeaRuns({ workspace: applicationXml });
check('parseIdeaRuns：解析 Application / Maven / Gradle / Spring Boot', configs.length === 4 && configs[0].kind === 'application' && configs[1].kind === 'maven' && configs[2].kind === 'gradle' && configs[3].kind === 'springboot');
const ac = configs[0];
check('Application：字段/模块/宏/环境变量', ac.mainClass === 'com.example.DemoApplication' && ac.module === 'demo' && ac.workingDir === '$PROJECT_DIR$' && ac.jdk === 'C:/jdk-17' && ac.jdkEnabled && ac.env.APP_ENV === 'dev' && ac.env.SPACE === 'a b');
const mc = configs[1];
check('Maven：goals / profiles / cmdOptions / workingDir', mc.goals.join(',') === 'clean,compile' && mc.profiles.join(',') === 'dev' && mc.cmdOptions === '-DskipTests' && mc.workingDir === '$PROJECT_DIR$');
const gc = configs[2];
check('Gradle：taskNames / scriptParameters / vmOptions', gc.tasks.length === 2 && gc.tasks[0] === 'bootRun' && gc.scriptParameters === '--stacktrace' && gc.vmOptions === '-Xmx512m');
check('默认模板（default=true）被跳过', configs.every(c => c.name !== 'Application'));

check('parseConfiguration：单个配置', parseConfiguration(`<configuration name="A" type="Application" factoryName="Application"><option name="MAIN_CLASS_NAME" value="Main" /></configuration>`)?.mainClass === 'Main');
const dup = parseIdeaRuns({
  workspace: '<configuration name="Main" type="Application" factoryName="Application"><option name="MAIN_CLASS_NAME" value="Old" /></configuration>',
  runConfigurations: [{ name: 'Main.run.xml', xml: '<configuration name="Main" type="Application" factoryName="Application"><option name="MAIN_CLASS_NAME" value="New" /></configuration>' }],
});
check('共享 runConfiguration 覆盖 workspace 里的同名临时配置', dup.length === 1 && dup[0].mainClass === 'New' && dup[0].source.includes('runConfigurations'));
const multiCfg = parseIdeaRuns({ workspace: '<configuration name="Main" type="Application" factoryName="Application"><option name="MAIN_CLASS_NAME" value="A" /><module name="mod-a" /></configuration><configuration name="Main" type="Application" factoryName="Application"><option name="MAIN_CLASS_NAME" value="B" /><module name="mod-b" /></configuration>' });
check('多模块下同名的 Application 配置不会互相覆盖', multiCfg.length === 2 && multiCfg[0].module === 'mod-a' && multiCfg[1].module === 'mod-b');
check('expandMacros：$PROJECT_DIR$', expandMacros('$PROJECT_DIR$/data', 'C:/p') === 'C:/p/data');

/* ---------------- 2. 参数与工作目录 ---------------- */
check('splitArgs：引号与空格', JSON.stringify(splitArgs('--server.port 8080 "a b" -Dx=y')) === JSON.stringify(['--server.port', '8080', 'a b', '-Dx=y']));
check('splitArgs：空串安全', splitArgs('').length === 0 && splitArgs('   ').length === 0);
check('resolveWorkingDir：$PROJECT_DIR$', resolveWorkingDir('C:\\proj', '$PROJECT_DIR$', true) === 'C:\\proj');
check('resolveWorkingDir：相对目录', resolveWorkingDir('C:\\proj', 'sub/dir', true) === 'C:\\proj\\sub\\dir');
check('resolveWorkingDir：空值回落项目目录', resolveWorkingDir('/p', '', false) === '/p');

/* ---------------- 3. 启动命令生成 ---------------- */
const tc = {
  platform: 'win32', agentRoot: 'C:\\nova2', gradleInit: 'C:\\nova2\\tools\\gradle-nova-run.init.gradle',
  maven: [{ path: 'C:\\maven\\bin\\mvn.cmd' }], gradle: [{ path: 'C:\\gradle\\bin\\gradle.bat' }],
  packageManagers: [{ name: 'npm', path: 'C:\\Program Files\\nodejs\\npm.cmd' }, { name: 'pnpm', path: 'C:\\Program Files\\nodejs\\pnpm.cmd' }],
};
const jdk = { home: 'C:\\jdk', java: 'C:\\jdk\\bin\\java.exe', javac: 'C:\\jdk\\bin\\javac.exe' };
const node = { path: 'C:\\Program Files\\nodejs', exe: 'C:\\Program Files\\nodejs\\node.exe' };
const base = { projectPath: 'C:\\proj', toolchains: tc, jdk, node, platform: 'win32' };

let plan = buildRunPlan({ ...base, config: configs[1], meta: {} });
check('Maven 配置：profile + cmdOptions + goals', plan.ok && plan.command.includes('-Pdev') && plan.command.includes('-DskipTests') && plan.command.endsWith('clean compile'));
plan = buildRunPlan({ ...base, config: configs[1], meta: { wrappers: ['mvnw.cmd'] } });
check('Maven 配置：优先用项目 mvnw.cmd', plan.ok && plan.command.includes('C:\\proj\\mvnw.cmd'));
plan = buildRunPlan({ ...base, config: configs[2], meta: {} });
check('Gradle 配置：tasks + scriptParameters', plan.ok && plan.command.includes('bootRun --args=--debug --stacktrace'));
plan = buildRunPlan({ ...base, config: configs[2], meta: { wrappers: ['gradlew.bat'] } });
check('Gradle 配置：优先用项目 gradlew.bat', plan.ok && plan.command.includes('C:\\proj\\gradlew.bat'));
plan = buildRunPlan({ ...base, config: configs[0], meta: { hasPom: true } });
check('Application + Maven → mvn compile exec:java', plan.ok && plan.command.includes('compile exec:java') && plan.command.includes('-Dexec.mainClass=com.example.DemoApplication'));
plan = buildRunPlan({ ...base, config: configs[0], meta: { hasGradle: true } });
check('Application + Gradle → init 脚本 JavaExec', plan.ok && plan.command.includes('-I C:\\nova2\\tools\\gradle-nova-run.init.gradle') && plan.command.includes('novaRun') && plan.command.includes('-PnovaMainClassB64='));
plan = buildRunPlan({ ...base, config: { ...configs[0], module: 'springboot-demo.main' }, meta: { hasGradle: true } });
{
  const m = /-PnovaModuleB64=([^\s]+)/.exec(plan.command || '');
  check('IDEA 模块名 springboot-demo.main → Gradle 项目名 springboot-demo', plan.ok && m && Buffer.from(m[1], 'base64').toString('utf8') === 'springboot-demo');
}
plan = buildRunPlan({ ...base, config: configs[0], meta: { hasGradle: true, wrappers: ['gradlew.bat'], gradleWrapper: { ready: false } } });
check('wrapper 发行版未下载完成 → 自动改用系统 Gradle', plan.ok && plan.command.includes('C:\\gradle\\bin\\gradle.bat') && !plan.command.includes('gradlew.bat') && /系统 Gradle/.test(plan.note || ''));
plan = buildRunPlan({ ...base, config: configs[0], meta: { hasGradle: true, wrappers: ['gradlew.bat'], gradleWrapper: { ready: true } } });
check('wrapper 发行版已就绪 → 仍优先用项目 gradlew.bat', plan.ok && plan.command.includes('C:\\proj\\gradlew.bat'));
plan = buildRunPlan({ ...base, config: configs[0], meta: {} });
check('Application 普通项目 → plain-java-run.mjs', plan.ok && plan.command.includes('plain-java-run.mjs') && plan.command.includes('C:\\Program Files\\nodejs\\node.exe'));
check('Application 的 programParameters 被正确拆成参数', plan.ok && plan.command.includes(Buffer.from(JSON.stringify(['--server.port', '8080'])).toString('base64')));
plan = buildRunPlan({ ...base, config: configs[3], meta: { hasPom: true } });
check('Spring Boot 类型也走 Application 启动', plan.ok && plan.command.includes('exec:java') && plan.command.includes('com.example.Boot'));
const npmCfg = nodeScriptConfigs({ packageJson: JSON.stringify({ scripts: { dev: 'vite', build: 'vue-tsc && vite build' } }) });
check('package.json scripts → 可运行配置', npmCfg.length === 2 && npmCfg[0].script === 'dev' && npmCfg[0].kind === 'npm');
plan = buildRunPlan({ ...base, config: npmCfg[0], meta: { lockfiles: ['pnpm-lock.yaml'] } });
check('npm script：按 lockfile 选择 pnpm 并 prepend PATH', plan.ok && plan.command.includes('pnpm.cmd') && plan.command.includes('set "PATH=C:\\Program Files\\nodejs;%PATH%"'));
plan = buildRunPlan({ ...base, config: configs[1], meta: {}, toolchains: { ...tc, maven: [], gradle: [] } });
check('缺少 Maven 时给明确错误', plan.ok === false && /Maven/.test(plan.error));
plan = buildRunPlan({ ...base, config: configs[2], meta: {}, toolchains: { ...tc, gradle: [] } });
check('缺少 Gradle 时给明确错误', plan.ok === false && /Gradle/.test(plan.error));
plan = buildRunPlan({ ...base, config: configs[1], meta: {}, toolchains: { ...tc, maven: [] } });
check('不支持的配置类型给错误', buildRunPlan({ ...base, config: { kind: 'junit', name: 'x' }, meta: {} }).ok === false);
const mavenMods = [
  { path: 'ruoyi-admin', name: 'ruoyi-admin', artifactId: 'ruoyi-admin' },
  { path: 'ruoyi-modules/ruoyi-system', name: 'ruoyi-system', artifactId: 'ruoyi-system' },
];
plan = buildRunPlan({ ...base, config: { ...configs[0], module: 'ruoyi-admin' }, meta: { hasPom: true, mavenModules: mavenMods } });
check('Maven 多模块 Application：-pl 模块 -am install 后再 exec:java', plan.ok && plan.command.includes('-pl ruoyi-admin -am install') && plan.command.includes(' && ') && plan.command.includes('-f C:\\proj\\ruoyi-admin\\pom.xml exec:java') && plan.cwd === 'C:\\proj');
plan = buildRunPlan({ ...base, config: { ...configs[0], module: 'ruoyi-modules.ruoyi-system' }, meta: { hasPom: true, mavenModules: mavenMods } });
check('Maven 嵌套模块：匹配 module 名并传相对路径', plan.ok && plan.command.includes('-pl ruoyi-modules/ruoyi-system -am install') && plan.command.includes('-f C:\\proj\\ruoyi-modules\\ruoyi-system\\pom.xml'));
plan = buildRunPlan({ ...base, config: { ...configs[0], module: 'unknown-module' }, meta: { hasPom: true, mavenModules: mavenMods } });
check('Maven 多模块找不到 IDEA 模块名时给明确错误', plan.ok === false && /找不到 IDEA 模块/.test(plan.error));
plan = buildRunPlan({ ...base, config: { ...configs[0], module: 'stale-name' }, meta: { hasPom: true, mavenModules: [mavenMods[1]] } });
check('Maven 只有一个模块时旧模块名可无歧义回退', plan.ok && plan.command.includes('-pl ruoyi-modules/ruoyi-system -am install'));
plan = buildRunPlan({ ...base, config: { ...configs[0], module: 'gm.app.main' }, meta: { hasGradle: true, wrappers: ['gradlew.bat'] } });
check('Gradle 多模块：gm.app.main → 子项目 app', (() => { const m = /-PnovaModuleB64=([^\s]+)/.exec(plan.command || ''); return plan.ok && m && Buffer.from(m[1], 'base64').toString() === 'app'; })());

/* ---------------- 4. 宿主 helper 读取项目 / 工具链 ---------------- */
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-javarun-test-'));
try {
  fs.mkdirSync(path.join(temp, '.idea', 'runConfigurations'), { recursive: true });
  fs.mkdirSync(path.join(temp, '.run'), { recursive: true });
  fs.writeFileSync(path.join(temp, '.idea', 'workspace.xml'), applicationXml);
  fs.writeFileSync(path.join(temp, '.idea', 'runConfigurations', 'One.xml'), '<configuration name="One" type="Application" factoryName="Application"><option name="MAIN_CLASS_NAME" value="One" /></configuration>');
  fs.writeFileSync(path.join(temp, '.run', 'Two.run.xml'), '<configuration name="Two" type="Application" factoryName="Application"><option name="MAIN_CLASS_NAME" value="Two" /></configuration>');
  fs.mkdirSync(path.join(temp, 'gradle', 'wrapper'), { recursive: true });
  fs.writeFileSync(path.join(temp, 'gradle', 'wrapper', 'gradle-wrapper.properties'), 'distributionUrl=https\\://example.invalid/gradle-nova-test-missing-bin.zip\n');
  fs.writeFileSync(path.join(temp, 'pom.xml'), '<project><modules><module>core</module><module>app</module></modules></project>');
  fs.mkdirSync(path.join(temp, 'core')); fs.mkdirSync(path.join(temp, 'app'));
  fs.writeFileSync(path.join(temp, 'core', 'pom.xml'), '<project><parent><artifactId>parent</artifactId></parent><artifactId>core</artifactId></project>');
  fs.writeFileSync(path.join(temp, 'app', 'pom.xml'), '<project><artifactId>app</artifactId></project>');
  fs.writeFileSync(path.join(temp, 'package.json'), '{"scripts":{"dev":"vite"}}');
  const read = readIdeaProject(temp);
  check('host-idea：同时读取 .idea 与 .run 项目配置', read.hasIdea && read.runConfigurations.length === 2 && read.runConfigurations.some(x => x.name.startsWith('.run/')));
  check('host-idea：meta 探测 pom/package/scripts', read.meta.hasPom === true && read.meta.hasPackageJson === true && read.meta.packageJson.includes('vite'));
  check('host-idea：Maven 多模块清单（路径/artifactId）', read.meta.mavenModules?.length === 2 && read.meta.mavenModules[0].path === 'core' && read.meta.mavenModules[1].artifactId === 'app');
  check('host-idea：识别未下载完成的 Gradle wrapper 发行版', read.meta.gradleWrapper?.name === 'gradle-nova-test-missing-bin' && read.meta.gradleWrapper.ready === false);
  check('host-idea 读出的 XML 能被浏览器解析器解析', parseIdeaRuns({ workspace: read.workspace, runConfigurations: read.runConfigurations }).length >= 5);
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
const scanned = scanToolchains();
check('host-toolchains：返回 JDK/Node 数组和 IDEA 最近项目', Array.isArray(scanned.jdks) && Array.isArray(scanned.nodes) && Array.isArray(scanned.recentProjects));
check('host-toolchains：包含 agentRoot/gradleInit 供运行台使用', !!scanned.agentRoot && scanned.gradleInit.endsWith('gradle-nova-run.init.gradle'));

/* ---------------- 5. 自定义工具链 / 脚本加载 ---------------- */
check('自定义类型覆盖 JDK/Node/Maven/Gradle/IDEA', CUSTOM_KINDS.map(k => k.id).join(',') === 'jdk,node,maven,gradle,idea');
const normalized = normalizeCustomConfig({ paths: [{ kind: 'jdk', path: ' C:/jdk ' }, { kind: 'bad', path: 'x' }, { kind: 'node', path: '' }], scripts: [{ path: 'C:/a.ps1' }, {}] });
check('自定义配置：过滤非法条目并补脚本名', normalized.paths.length === 1 && normalized.paths[0].path === 'C:/jdk' && normalized.scripts.length === 1 && normalized.scripts[0].name === 'a.ps1');
const psCmd = buildScriptCommand('C:\\tools\\my setup.ps1', 'win32');
check('PS1 命令：使用 -EncodedCommand，路径/标记编码在脚本中', psCmd.startsWith('powershell.exe ') && psCmd.includes('-EncodedCommand '));
{
  const b64 = psCmd.split(' ').pop();
  const buf = Buffer.from(b64, 'base64'); let decoded = '';
  for (let i = 0; i + 1 < buf.length; i += 2) decoded += String.fromCharCode(buf[i] | (buf[i + 1] << 8));
  check('PS1 编码脚本：调用原脚本并输出 env 标记', decoded.includes("& 'C:\\tools\\my setup.ps1'") && decoded.includes(ENV_BEGIN) && decoded.includes(ENV_END) && decoded.includes('JAVA_HOME=$env:JAVA_HOME'));
}
const batCmd = buildScriptCommand('C:\\tools\\load.bat', 'win32');
check('BAT 命令：call + set 捕获环境并带标记', batCmd.includes('call "C:\\tools\\load.bat"') && batCmd.includes('& set &') && batCmd.includes(ENV_BEGIN));
let batThrew = false; try { buildScriptCommand('x.bat', 'linux'); } catch { batThrew = true; }
check('非 Windows 拒绝 BAT/CMD 脚本', batThrew);
check('未知扩展名安全报错', (() => { try { buildScriptCommand('x.js', 'win32'); return false; } catch (e) { return /只支持/.test(e.message); } })());

const psParsed = parseScriptOutput(`script says hi\n${ENV_BEGIN}\n{"JAVA_HOME":"C:\\\\jdk17","GRADLE_HOME":"C:\\\\gradle"}\n${ENV_END}\nnoise\n`);
check('PS 输出解析：分离脚本 stdout 与 env JSON', psParsed.scriptText === 'script says hi' && psParsed.env.JAVA_HOME === 'C:\\jdk17' && psParsed.env.GRADLE_HOME === 'C:\\gradle');
const batParsed = parseScriptOutput(`hello\n${ENV_BEGIN}\r\nJAVA_HOME=C:\\jdk17\r\nMAVEN_HOME=C:\\maven\r\n${ENV_END}\r\n`);
check('BAT 输出解析：set 环境行', batParsed.env.JAVA_HOME === 'C:\\jdk17' && batParsed.env.MAVEN_HOME === 'C:\\maven' && batParsed.scriptText === 'hello');
check('脚本 stdout JSON 清单：允许前导日志', parseScriptOutput('loading...\n{"jdks":["C:\\\\jdk"]}\n').manifest?.jdks?.[0] === 'C:\\jdk');
check('无标记无 JSON 安全返回空', parseScriptOutput('not json at all').manifest === null && Object.keys(parseScriptOutput('x').env).length === 0);
check('拼接工具链清单时去重', (() => {
  const base = { jdks: [{ home: 'C:\\jdk' }], nodes: [] };
  const merged = mergeToolchainData(base, [{ jdks: [{ home: 'C:\\jdk' }, { home: 'C:\\jdk2' }], nodes: [{ path: 'C:\\node' }] }]);
  return merged.jdks.length === 2 && merged.nodes.length === 1;
})());

/* fake 宿主适配器：用真实形状的 fake fs 验证脚本解析和路径检查 */
const fakeFiles = new Map([
  ['C:\\custjdk\\bin\\java.exe', { type: 'file' }], ['C:\\custjdk\\bin\\javac.exe', { type: 'file' }],
  ['C:\\custjdk\\release', { type: 'file', text: 'JAVA_VERSION="21.0.4"\n' }],
  ['C:\\custnode\\node.exe', { type: 'file' }],
  ['C:\\custmaven', { type: 'dir' }],
  ['C:\\custmaven\\bin\\mvn.cmd', { type: 'file' }],
]);
let scriptReturn = { code: 0, stdout: '', stderr: '', timedOut: false };
const fakeAdapter = {
  async stat(p) { const f = fakeFiles.get(p); if (!f) throw new Error('no ' + p); return { type: f.type, size: 1 }; },
  async read(p) { const f = fakeFiles.get(p); if (!f || f.text == null) throw new Error('no ' + p); return f.text; },
  async exec(cmd) { fakeAdapter.lastCmd = cmd; return scriptReturn; },
};
const fakeJdk = await inspectCustomPath(fakeAdapter, 'jdk', 'C:\\custjdk', 'win32');
check('自定义 JDK 路径 → 结构化条目（含 release 版本）', fakeJdk.ok && fakeJdk.category === 'jdks' && fakeJdk.entry.version === '21.0.4' && fakeJdk.entry.hasJavac === true && fakeJdk.entry.java === 'C:\\custjdk\\bin\\java.exe');
const fakeNode = await inspectCustomPath(fakeAdapter, 'node', 'C:\\custnode', 'win32');
check('自定义 Node 目录 → path/exe', fakeNode.ok && fakeNode.entry.exe === 'C:\\custnode\\node.exe' && fakeNode.entry.source === '自定义');
const fakeMaven = await inspectCustomPath(fakeAdapter, 'maven', 'C:\\custmaven', 'win32');
check('自定义 Maven 目录 → bin/mvn.cmd', fakeMaven.ok && fakeMaven.entry.path === 'C:\\custmaven\\bin\\mvn.cmd' && fakeMaven.entry.home === 'C:\\custmaven');
check('不存在的自定义 JDK → 明确错误', (await inspectCustomPath(fakeAdapter, 'jdk', 'C:\\missing', 'win32')).ok === false);
scriptReturn = { code: 0, stdout: `loaded\n${ENV_BEGIN}\n{"JAVA_HOME":"C:\\\\custjdk","NODE_HOME":"C:\\\\custnode","MAVEN_HOME":"C:\\\\custmaven"}\n${ENV_END}\n`, stderr: '', timedOut: false };
const fakeScript = await runToolchainScript(fakeAdapter, 'C:\\scripts\\load.ps1', 'win32');
check('脚本加载：环境变量映射 JDK/Node/Maven', fakeScript.ok && fakeScript.found === 3 && fakeScript.lists.jdks[0].home === 'C:\\custjdk' && fakeScript.lists.nodes[0].path === 'C:\\custnode' && fakeScript.lists.maven[0].path === 'C:\\custmaven\\bin\\mvn.cmd');
check('脚本加载：source 标记脚本名', fakeScript.lists.jdks[0].source.includes('load.ps1'));
scriptReturn = { code: 0, stdout: '{"toolchains":{"jdks":["C:\\\\custjdk"],"nodes":[{"path":"C:\\\\custnode"}]}}', stderr: '', timedOut: false };
const fakeManifest = await runToolchainScript(fakeAdapter, 'C:\\scripts\\manifest.ps1', 'win32');
check('脚本加载：JSON manifest（字符串/对象混合）', fakeManifest.ok && fakeManifest.lists.jdks.length === 1 && fakeManifest.lists.nodes.length === 1);
scriptReturn = { code: 1, stdout: '', stderr: 'boom', timedOut: false };
check('脚本失败 → 错误包含退出码和 stderr', (await runToolchainScript(fakeAdapter, 'C:\\scripts\\bad.ps1', 'win32')).error.includes('退出码 1') === true);
scriptReturn = { code: 0, stdout: '', stderr: '', timedOut: true };
check('脚本超时 → 明确超时错误', /超时/.test((await runToolchainScript(fakeAdapter, 'C:\\scripts\\slow.ps1', 'win32')).error || ''));

/* ---------------- 6. 应用契约 ---------------- */
const appSrc = fs.readFileSync(path.join(root, 'src', 'apps', 'javarun', 'app.js'), 'utf8');
check('app.js 行数 ≤ 500', appSrc.split('\n').length <= 500, `${appSrc.split('\n').length} 行`);
check('javarun 已注册到 catalog', fs.readFileSync(path.join(root, 'src', 'apps', 'catalog.js'), 'utf8').includes("id: 'javarun'"));
check('应用入口契约：useStyle + setup', appSrc.includes('useStyle(import.meta.url)') && /setup\(ctx\)/.test(appSrc));
check('javarun 不裸用 ipc.on', !/(?<!ctx\.)\bipc\.on\(/.test(appSrc));
check('javarun 支持自定义路径与 PS1/BAT 脚本入口', appSrc.includes('createToolchainManager') && appSrc.includes('runToolchainScript') && appSrc.includes('/system/toolchains.json'));

console.log(fail === 0 ? '\nJAVARUN 测试全部通过' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
