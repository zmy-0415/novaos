/* IntelliJ IDEA run configuration parser (workspace.xml + runConfigurations/*.xml)
 * Pure JS: tolerant XML extraction tailored to JetBrains run configuration files.
 * No DOMParser dependency so it can be unit-tested under Node.
 */

const KIND_BY_TYPE = {
  Application: 'application',
  SpringBootApplicationConfigurationType: 'springboot',
  MavenRunConfiguration: 'maven',
  GradleRunConfiguration: 'gradle',
};

export function decodeXml(s) {
  return String(s ?? '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}
function escRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

export function parseAttrs(text) {
  const attrs = {};
  const re = /([\w:.-]+)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(String(text || '')))) attrs[m[1]] = decodeXml(m[2]);
  return attrs;
}

/** Find a nested <option name="..."> block, returning its inner XML or null */
function optionBlock(xml, name) {
  const re = new RegExp(`<option\\s+name="${escRe(name)}"[^>]*>([\\s\\S]*?)</option>`, 'g');
  let m;
  while ((m = re.exec(xml))) return m[1];
  return null;
}
/** Simple option value (self-closing or open/close with no useful body) */
function optionValue(xml, name) {
  const re = new RegExp(`<option\\s+name="${escRe(name)}"[^>]*\\bvalue="([^"]*)"`, 'g');
  const m = re.exec(xml);
  if (m) return decodeXml(m[1]);
  return null;
}
/** Extract value attributes from list-like option bodies */
function listValues(xml, name) {
  const body = optionBlock(xml, name);
  if (!body) return [];
  const out = [];
  const re = /<(?:option|item)\b[^>]*\bvalue="([^"]*)"/g;
  let m;
  while ((m = re.exec(body))) out.push(decodeXml(m[1]));
  return out;
}

function extractEnv(xml) {
  const env = {};
  const re = /<(?:env|entry)\b([^>]*?)\/?>/g;
  let m;
  while ((m = re.exec(xml))) {
    const a = parseAttrs(m[1]);
    const k = a.name ?? a.key;
    if (k && (a.value != null || a.key != null)) env[k] = a.value ?? '';
  }
  return env;
}

/**
 * Parse one <configuration> XML block.
 * @returns normalized run config or null for unsupported/default templates
 */
export function parseConfiguration(xml, source = '') {
  const clean = String(xml || '').replace(/<!--[\s\S]*?-->/g, '');
  const re = /<configuration\b([^>]*)>([\s\S]*?)<\/configuration>/g;
  const m = re.exec(clean);
  if (!m) return null;
  const attrs = parseAttrs(m[1]);
  if (attrs.default === 'true') return null;
  const kind = KIND_BY_TYPE[attrs.type]
    || (attrs.factoryName === 'Maven' ? 'maven' : attrs.factoryName === 'Gradle' ? 'gradle' : null)
    || (attrs.factoryName === 'Application' ? 'application' : null);
  if (!kind) return null;
  const body = m[2];
  const moduleMatch = /<module\b[^>]*\bname="([^"]*)"/.exec(body);
  const raw = {
    name: attrs.name || '(未命名)',
    kind,
    type: attrs.type || '',
    factoryName: attrs.factoryName || '',
    temporary: attrs.temporary === 'true',
    source,
    module: moduleMatch ? decodeXml(moduleMatch[1]) : '',
    env: extractEnv(body),
  };
  if (kind === 'application' || kind === 'springboot') {
    raw.mainClass = optionValue(body, 'MAIN_CLASS_NAME')
      || optionValue(body, 'SPRING_BOOT_MAIN_CLASS') || '';
    raw.vmOptions = optionValue(body, 'VM_PARAMETERS') || '';
    raw.programParameters = optionValue(body, 'PROGRAM_PARAMETERS') || '';
    raw.workingDir = optionValue(body, 'WORKING_DIRECTORY') || '';
    raw.jdk = optionValue(body, 'ALTERNATIVE_JRE_PATH') || '';
    raw.jdkEnabled = optionValue(body, 'ALTERNATIVE_JRE_PATH_ENABLED') === 'true';
  } else if (kind === 'maven') {
    raw.goals = listValues(body, 'goals');
    raw.profiles = listValues(body, 'profiles');
    raw.cmdOptions = optionValue(body, 'cmdOptions') || '';
    raw.vmOptions = optionValue(body, 'vmOptions') || '';
    raw.workingDir = optionValue(body, 'workingDirPath') || optionValue(body, 'WORKING_DIRECTORY') || '';
    raw.jdk = optionValue(body, 'jre') || optionValue(body, 'ALTERNATIVE_JRE_PATH') || '';
    raw.jdkEnabled = optionValue(body, 'ALTERNATIVE_JRE_PATH_ENABLED') === 'true';
    if (!raw.goals.length) {
      const v = optionValue(body, 'goals');
      if (v) raw.goals = v.split(/\s+/).filter(Boolean);
    }
  } else if (kind === 'gradle') {
    raw.tasks = listValues(body, 'taskNames');
    raw.scriptParameters = optionValue(body, 'scriptParameters') || '';
    raw.vmOptions = optionValue(body, 'vmOptions') || '';
    raw.workingDir = optionValue(body, 'workingDir') || optionValue(body, 'externalProjectPath') || '';
    raw.jdk = optionValue(body, 'gradleJvm') || '';
    if (!raw.tasks.length) {
      const v = optionValue(body, 'taskNames');
      if (v) raw.tasks = v.split(/\s+/).filter(Boolean);
    }
  }
  return raw;
}

/** Extract every run configuration from a document (workspace or runConfigurations file). */
export function parseConfigurationsFromXml(xml, source = '') {
  const clean = String(xml || '').replace(/<!--[\s\S]*?-->/g, '');
  const out = [];
  const re = /<configuration\b[^>]*>[\s\S]*?<\/configuration>/g;
  let m;
  while ((m = re.exec(clean))) {
    const c = parseConfiguration(m[0], source);
    if (c) out.push(c);
  }
  return out;
}

/**
 * @param {{workspace?: string|null, runConfigurations?: Array<{name:string, xml:string}>, meta?: object}} data
 */
export function parseIdeaRuns(data = {}) {
  const map = new Map();
  const configs = [];
  const add = (c) => {
    if (!c) return;
    const key = `${c.kind}|${c.module || ''}|${c.name}`;
    if (map.has(key)) {
      /* shared file config wins over workspace temporary duplicate */
      const old = map.get(key);
      if (c.source && /(runConfigurations|\.run\/)/.test(c.source) && !/(runConfigurations|\.run\/)/.test(old.source || '')) {
        const i = configs.indexOf(old);
        if (i >= 0) configs.splice(i, 1, c);
        map.set(key, c);
      }
      return;
    }
    map.set(key, c);
    configs.push(c);
  };
  if (data.workspace) {
    for (const c of parseConfigurationsFromXml(data.workspace, 'workspace.xml')) add(c);
  }
  for (const file of data.runConfigurations || []) {
    for (const c of parseConfigurationsFromXml(file.xml, `runConfigurations/${file.name}`)) add(c);
  }
  return configs;
}

/** Expand IntelliJ macros such as $PROJECT_DIR$ in a value. */
export function expandMacros(value, projectPath = '') {
  return String(value ?? '')
    .replace(/\$PROJECT_DIR\$/g, projectPath)
    .replace(/\$MODULE_DIR\$/g, projectPath);
}
