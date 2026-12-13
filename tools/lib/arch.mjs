/* 架构分析库 —— 供 arch-scan.mjs（人读报告）与 test_arch.mjs（断言）共用
 *
 * 为什么是库而不是命令行：测试环境禁止子进程捕获管道输出（spawn EPERM），
 * 而且两处各解析一遍导入图容易得出不一致的结论。
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';

/** 布局识别：新实现有 src/kernel/vfs/ 目录或 src/driver/index.js */
function detectLayout(srcDir) {
  return existsSync(path.join(srcDir, 'kernel', 'vfs')) || existsSync(path.join(srcDir, 'driver', 'index.js'));
}

const LAYER_RULES = {
  new: {
    layers: ['kernel', 'driver', 'sdk', 'system', 'software', 'boot'],
    of(rel) {
      if (rel.startsWith('/src/apps/')) return 'software';
      if (rel === '/src/main.js') return 'boot';
      if (rel.startsWith('/src/kernel/')) return 'kernel';
      if (rel.startsWith('/src/driver/')) return 'driver';
      if (rel.startsWith('/src/system/sdk/')) return 'sdk';
      if (rel.startsWith('/src/system/')) return 'system';
      if (rel.startsWith('/src/styles/')) return 'system';
      return 'other';
    },
    allowed: {
      kernel: ['kernel'],
      driver: ['driver'],
      sdk: ['sdk', 'system', 'kernel', 'driver'],
      system: ['system', 'sdk', 'kernel', 'driver'],
      software: ['software', 'sdk'],
      boot: ['kernel', 'driver', 'sdk', 'system', 'software', 'boot'],
    },
    whitelist: [{
      from: '/src/system/services/apps.js',
      to: '/src/apps/catalog.js',
      why: '应用清单是纯数据（动态加载器，无副作用）',
    }],
  },
  legacy: {
    layers: ['kernel', 'driver', 'system', 'software', 'boot'],
    of(rel) {
      if (rel.startsWith('/src/apps/')) return 'software';
      if (rel === '/src/main.js') return 'boot';
      if (rel.startsWith('/src/kernel/')) return 'kernel';
      if (rel.startsWith('/src/hal/')) return 'driver';
      if (rel.startsWith('/src/services/')) return 'system';
      if (rel.startsWith('/src/shell/')) return 'system';
      if (rel.startsWith('/src/ui/')) return 'system';
      if (rel.startsWith('/src/styles/')) return 'system';
      return 'other';
    },
    allowed: {
      kernel: ['kernel', 'driver'],
      driver: ['driver'],
      system: ['system', 'kernel', 'driver'],
      software: ['software', 'system'],
      boot: ['kernel', 'driver', 'system', 'software', 'boot'],
    },
    whitelist: [],
  },
};

const STATIC_RE = /(?:^|[^\w$.])(?:import\s+(?:[\w$*{}\s,]+\s+from\s+)?|export\s+[\w$*{}\s,]+\s+from\s+)['"]([^'"]+)['"]/g;
const DYN_RE = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

/**
 * 扫描一个 NovaOS 源码根（含 src/）。
 * @param {string} root 项目根目录（其下有 src/）
 */
export function scan(root) {
  const srcDir = path.join(root, 'src');
  const layoutName = detectLayout(srcDir) ? 'new' : 'legacy';
  const rules = LAYER_RULES[layoutName];
  const layerOf = rules.of;
  const whitelisted = (from, to) => rules.whitelist.some(w => w.from === from && w.to === to);

  /* ---- 收集模块 ---- */
  const files = [];
  (function walk(dir) {
    for (const name of readdirSync(dir)) {
      const p = path.join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) files.push(p);
    }
  })(srcDir);

  const byRel = new Map();
  for (const p of files) {
    const rel = '/' + path.relative(root, p).split(path.sep).join('/');
    const code = readFileSync(p, 'utf8');
    const imports = [];
    const staticImports = [];
    const collect = (re, dynamic) => {
      let m;
      re.lastIndex = 0;
      while ((m = re.exec(code))) {
        const spec = m[1];
        if (!spec.startsWith('.')) continue;
        const abs = '/' + path.relative(root, path.resolve(path.dirname(p), spec)).split(path.sep).join('/');
        imports.push({ abs, dynamic });
        if (!dynamic) staticImports.push(abs);
      }
    };
    collect(STATIC_RE, false);
    collect(DYN_RE, true);
    byRel.set(rel, {
      rel, lines: code.split('\n').length, size: Buffer.byteLength(code),
      imports, staticImports, layer: layerOf(rel), code,
    });
  }

  /* ---- 分层规模 ---- */
  const layers = {};
  for (const l of rules.layers) layers[l] = { files: 0, lines: 0, bytes: 0 };
  for (const f of byRel.values()) {
    const s = layers[f.layer];
    if (!s) continue;
    s.files++; s.lines += f.lines; s.bytes += f.size;
  }

  /* ---- 依赖矩阵 + 违规 ---- */
  const matrix = {};
  for (const a of rules.layers) { matrix[a] = {}; for (const b of rules.layers) matrix[a][b] = 0; }
  const violations = [];
  for (const f of byRel.values()) {
    for (const imp of f.imports) {
      const target = byRel.get(imp.abs);
      if (!target) continue;
      if (matrix[f.layer] && matrix[target.layer] != null) matrix[f.layer][target.layer]++;
      if (!rules.allowed[f.layer]?.includes(target.layer) && !whitelisted(f.rel, imp.abs)) {
        violations.push({ from: f.rel, to: imp.abs, fromLayer: f.layer, toLayer: target.layer, dynamic: imp.dynamic });
      }
    }
  }

  /* ---- 循环依赖（Tarjan）----
   * 两种口径：
   *   staticCycles  只算静态 import —— 决定 ESM 链接期能否解析，必须是 0；
   *   allCycles     含动态 import —— 反映运行期依赖环。懒加载天然会成环
   *                 （注册表 → 应用 → SDK → 注册表），只要不跨到内核/驱动就安全。 */
  const sccOf = (edgeOf) => {
    const index = new Map(), low = new Map(), onStack = new Set(), stack = [];
    const out = [];
    let idx = 0;
    function strongconnect(v) {
      index.set(v, idx); low.set(v, idx); idx++;
      stack.push(v); onStack.add(v);
      for (const w of edgeOf(v)) {
        if (!byRel.has(w)) continue;
        if (!index.has(w)) { strongconnect(w); low.set(v, Math.min(low.get(v), low.get(w))); }
        else if (onStack.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
      }
      if (low.get(v) === index.get(v)) {
        const comp = [];
        let w;
        do { w = stack.pop(); onStack.delete(w); comp.push(w); } while (w !== v);
        if (comp.length > 1) out.push(comp.sort());
      }
    }
    for (const v of byRel.keys()) if (!index.has(v)) strongconnect(v);
    return out;
  };
  const staticCycles = sccOf(v => byRel.get(v)?.staticImports || []);
  const allCycles = sccOf(v => (byRel.get(v)?.imports || []).map(i => i.abs));

  /* ---- 巨型模块 ---- */
  const bigFiles = [...byRel.values()].filter(f => f.lines > 300).sort((a, b) => b.lines - a.lines)
    .map(f => ({ path: f.rel, lines: f.lines, layer: f.layer }));

  /* ---- 平台泄漏 ---- */
  const LEAK_PATTERNS = [
    { name: 'DOM (document./window.)', re: /\b(document|window)\.\w/ },
    { name: '直接 indexedDB', re: /\bindexedDB\b/ },
    { name: 'navigator.storage / OPFS', re: /navigator\.storage/ },
    { name: 'fetch / XHR', re: /\bfetch\s*\(|XMLHttpRequest/ },
    { name: 'WebAudio', re: /AudioContext/ },
    { name: 'timer 泄漏面', re: /\bsetInterval\s*\(/ },
  ];
  const leaks = {};
  for (const f of byRel.values()) {
    for (const p of LEAK_PATTERNS) {
      if (!p.re.test(f.code)) continue;
      if (!leaks[p.name]) leaks[p.name] = {};
      leaks[p.name][f.layer] = (leaks[p.name][f.layer] || 0) + 1;
    }
  }

  /* ---- 重复实现候选 ---- */
  const DUP_FNS = ['function el(', 'function escapeHtml', 'function debounce', 'function clamp(',
    'function basename', 'function fmtBytes', 'function pad', 'function uuid', 'function download'];
  const duplicates = {};
  for (const f of byRel.values()) {
    for (const d of DUP_FNS) {
      if (!f.code.includes(d)) continue;
      if (!duplicates[d]) duplicates[d] = [];
      duplicates[d].push(f.rel);
    }
  }

  return {
    root, layout: layoutName, scannedFiles: byRel.size,
    files: [...byRel.values()].map(f => ({ path: f.rel, lines: f.lines, layer: f.layer })),
    layers, matrix, violations,
    cycles: staticCycles, dynamicCycles: allCycles,
    bigFiles, leaks, duplicates,
    whitelist: rules.whitelist,
  };
}
