/* NovaOS 系统服务：Agent 工具协议（纯文本 nova-tool 代码块）
 * 设计文档：docs/ai-design.md §11
 *
 * 模型在回复中输出 ```nova-tool 代码块（JSON），面板解析为动作卡：
 * 默认每张卡都要用户点「执行」确认；开启「AI 自动审批」后由面板自动顺次执行并回传模型续写。
 * 纯文本协议：不依赖服务商 tools API，任何 openai/anthropic 兼容模型都能用。
 * 本模块只有纯函数与常量，不持有状态，也不碰网络。
 */

export const TOOL_FENCE = 'nova-tool';
export const MAX_TOOL_ROUNDS = 5;         // 一次提问最多自动续跑 5 轮工具（agent 循环：改→跑→修）
export const TOOL_MAX_CALLS = 2;          // 单轮回复最多工具块
export const TOOL_MAX_CONTENT = 512 * 1024;  // write_file 内容上限 512KB

/* ---------------- 路径：净化 · 主目录纠正 · 授权 ----------------
 * 历史缺陷：提示词里写死的示例路径是 /home/User，用户改过名（或换了账号）之后，
 * 模型照抄示例 → 写入被判定"越出授权范围" → 还给了句"请开启项目模式访问 /mnt"的误导文案，
 * 用户点了「执行」却什么都没保存。现在三层兜底：示例路径按真实主目录生成、
 * 路径先净化再判定、/home/<别人的用户名> 直接纠正到自己的主目录。 */

/** 净化模型给的路径：零宽字符 / 前后空白 / 全角斜杠 / 反斜杠 / 重复斜杠 */
export function cleanToolPath(path) {
  return String(path ?? '')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '')   // 零宽与方向控制符（模型偶发输出）
    .replace(/[／⁄∕]/g, '/')                                      // 全角/特殊斜杠
    .replace(/\\/g, '/')                                          // 反斜杠（Windows 习惯写法）
    .trim()
    .replace(/\/{2,}/g, '/');                                     // 重复斜杠
}

/**
 * 校验路径并给出「真正会用的路径」。
 * @returns {{ ok:boolean, path:string, raw:string, corrected:boolean, reason:string }}
 *   ok=false 时 reason 是给模型与用户看的拒绝原因（必须说明该怎么办，模型据此自我纠正）。
 * 规则：主目录恒可用（/home/<别人>、~/x、相对路径 x 都会纠正到当前用户主目录）；
 *       /system 永远只读；/mnt 仅在「Agent 项目模式」开启后可用。
 */
export function checkToolPath(path, { home, hostScope = false } = {}) {
  const raw = String(path ?? '');
  const p = cleanToolPath(raw);
  /* scope=true：越出授权范围（会以「越出授权范围」开头提示）；false：参数本身不合法 */
  const fail = (reason, extra = {}, scope = true) => ({ ok: false, path: p, raw, corrected: false, reason, scope, ...extra });
  if (!p) return fail('缺少 path 参数（path 字段为空或没写）', {}, false);
  if (p.split('/').includes('..')) return fail('path 不能包含 ..（禁止跳出主目录）');

  /* 未登录（home='/home'）时不做任何主目录改写：此时 /home/<x> 本身就在"主目录内"，
     ~ / 相对路径又没有可信基准，硬拼会造出 /home/桌面 这类游离目录。 */
  const canMap = Boolean(home) && home.startsWith('/home/') && home !== '/home';

  /* 主目录纠正（模型最常见的几种写法）：
       ~/x、相对路径 x      → <主目录>/x
       /home/<别人的用户名>/x → <主目录>/x（越权读别人的主目录本来也拿不到，纠正才能把活干完） */
  let out = p;
  if (canMap) {
    if (out === '~') out = home;
    else if (out.startsWith('~/')) out = home + out.slice(1);
    else if (!out.startsWith('/')) out = `${home}/${out}`;
  }
  if (!out.startsWith('/')) return fail(`path 必须是绝对路径或以 ~ 开头，例如 ${home || '/home/<用户名>'}/文档/名字.md`, {}, false);
  if (out === '/system' || out.startsWith('/system/')) return fail('/system 是系统目录，只能读，不能写');

  const m = /^\/home\/([^/]+)(\/.*)?$/.exec(out);
  if (m && canMap && `/home/${m[1]}` !== home) out = home + (m[2] || '');
  const corrected = out !== p;

  const inHome = Boolean(home) && (out === home || out.startsWith(home + '/'));
  const inMnt = Boolean(hostScope) && (out === '/mnt' || out.startsWith('/mnt/'));
  if (inHome || inMnt) return { ok: true, path: out, raw, corrected, reason: '', scope: false };

  if (out === '/mnt' || out.startsWith('/mnt/')) {
    return fail('访问 /mnt 需要先在 设置 → AI 服务 开启「Agent 项目模式」', { path: out, corrected });
  }
  const root = home || '/home/<用户名>';
  return fail(`只能访问你自己的主目录 ${root}${hostScope ? '（以及 /mnt）' : ''}；请把 path 改成 ${root}/… 再试一次`, { path: out, corrected });
}

/** 布尔版（兼容旧调用与测试）：语义同 checkToolPath().ok */
export function toolPathAllowed(path, opts = {}) {
  return checkToolPath(path, opts).ok;
}

/* ---------------- 系统提示词（按当前用户/设置生成，示例路径必须是真的） ---------------- */

/**
 * 工具协议提示词。home 用当前登录用户的真实主目录（不再是写死的 /home/User），
 * hostScope/project 决定要不要提 /mnt 与项目根——模型看到什么就用什么，别让它猜。
 */
export function toolSystemPrompt({ home = '/home/<用户名>', hostScope = false, project = '', autoApprove = false } = {}) {
  const h = home || '/home/<用户名>';
  return [
    '你可以通过 nova-tool 代码块调用系统工具，帮用户真正完成任务（而不只是给文字建议）。',
    '格式：输出一个 ```nova-tool 代码块，内容为一个 JSON 对象，字段：action、以及该工具的参数。',
    `当前登录用户的主目录是 ${h}：写文件一律放在这个目录下，路径直接写 ${h}/…（不要照抄别人的用户名或任何示例路径）。`,
    autoApprove
      ? '「AI 自动审批」已开启：发出的工具调用会自动执行，不再逐张弹出确认卡，执行结果仍会回传给你。请只在完成用户请求所必需时调用工具。'
      : '「AI 自动审批」未开启：每次工具调用都会先显示确认卡，由用户决定是否执行；不要假设用户已经同意。',
    hostScope
      ? '「Agent 项目模式」已开启：除主目录外，还可以读写 /mnt 下挂载的本机项目并执行命令。'
      : '「Agent 项目模式」未开启：/mnt 下的本机项目不可访问；确实需要时先提示用户去 设置 → AI 服务 开启。',
    project ? `当前项目根：${project}。` : '',
    '可用工具：',
    `- write_file：{"action":"write_file","path":"${h}/文档/名字.md","content":"完整文件内容"} —— 创建/覆盖文件（${autoApprove ? '自动审批开启，直接写入' : '写入前会向用户弹卡确认'}）。`,
    `- read_file：{"action":"read_file","path":"${h}/文档/名字.md"} —— 读取文件内容。`,
    `- list_dir：{"action":"list_dir","path":"${h}"} —— 列目录。`,
    '- search：{"action":"search","query":"关键词"} —— 在主目录里搜索文件内容。',
    '- open_app：{"action":"open_app","app":"editor"} —— 打开应用（如 editor/explorer/workbench）。',
    hostScope
      ? `- open_file：{"action":"open_file","path":"${project || '/mnt/proj'}/src/a.js","line":42} —— 在代码工作台打开文件并定位到行。`
      : `- open_file：{"action":"open_file","path":"${h}/文档/笔记.md","line":10} —— 在代码工作台打开文件并定位到行。`,
    '- list_apps：{"action":"list_apps"} —— 列出可用应用 id 与标题；不确定 app id 时先看。',
    '- list_windows：{"action":"list_windows"} —— 列出窗口 id、appId、标题、状态、工作区与位置尺寸。',
    '- window：{"action":"window","op":"focus|minimize|restore|maximize|unmaximize|close|move|resize|set_rect|snap|to_workspace","window":"w3"} —— 窗口控制；省略 window 为活动窗口。move/resize/set_rect 带 x/y/w/h；snap 的 zone=left|right|max|nw|ne|sw|se；to_workspace 带 workspace（1 起）。',
    '- workspace：{"action":"workspace","op":"list|switch|next|prev|show_desktop","index":2} —— 虚拟桌面（1–4）；switch 的 index 从 1 起。',
    '- ui：{"action":"ui","op":"snapshot|click|set_value|key|focus|scroll","window":"active","ref":"e3","value":"...","key":"Enter"} —— 通用应用界面操作。先 snapshot 读取界面文字与带 ref 的交互元素，再 click / set_value / key；ref 仅在下一次 snapshot 前有效，也可传 selector。操作后重新 snapshot 验证界面变化。',
    '- list_app_functions：{"action":"list_app_functions"} —— 列出每个应用为 AI 声明的高层方法；带 {"app":"calculator"} 查看该应用的完整说明、参数与调用示例。',
    '- app_call：{"action":"app_call","app":"calculator","method":"press","args":{"key":"7"}} —— 调用应用自己的语义化 AI 方法（比逐控件点 ui 更稳更快）。省略 window 时使用该应用当前活动 / 最上层窗口，没有窗口时会自动打开应用。',
    '操作应用的顺序：优先 list_app_functions → app_call；应用方法没覆盖的界面操作用 ui snapshot（默认当前活动窗口）→ 找目标 ref → ui click/set_value/key → 再 snapshot 验证；窗口级动作（关闭/最大化/切桌面）用 window / workspace，不用点标题栏。open_app 会返回新窗口 id 并自动聚焦；open_file 会在代码工作台打开文件。',
    hostScope
      ? `- exec：{"action":"exec","cmdline":"npm test"${project ? `,"cwd":"${project}"` : ''}} —— 在本机执行命令（${autoApprove ? '自动审批开启，直接执行' : '每次执行都会向用户确认'}；输出会回传给你）。`
      : `- exec：{"action":"exec","cmdline":"node --version"} —— 在本机执行命令（需要宿主桥接；${autoApprove ? '自动审批开启，直接执行' : '每次执行都会向用户确认'}；输出会回传给你）。`,
    '规则：仅当用户的请求确实需要操作系统（建文件/读文件/查文件/开应用/跑命令）时才用工具；写文件必须一次性给出完整内容，禁止让用户手动复制；JSON 里一律用双引号、不要注释和尾逗号，正文换行写成 \\n；不要问用户"路径是什么"，自己按上面的主目录拼；中文文件名可以放心用，不要因为一次失败就怀疑编码；工具失败时照返回的原因改参数重试一次，仍失败再向用户说明，不要臆测"桥接没接好/权限没开"；修 bug 的标准流程：read_file 看代码 → write_file 改 → exec 跑测试 → 根据输出继续修；一次回复最多 2 个工具块；收到 [工具执行结果] 后继续完成用户任务。',
  ].filter(Boolean).join('\n');
}

/** 默认提示词（无用户上下文时，例如测试与首屏）：真实调用时由 toolSystemPrompt() 重新生成 */
export const TOOL_SYSTEM_PROMPT = toolSystemPrompt();

/**
 * 统一工具调用形状 → { action, args }。
 * 模型有两种写法都会出现，必须都接受：
 *   {"action":"write_file","path":"…","content":"…"}          参数在顶层
 *   {"action":"write_file","args":{"path":"…","content":"…"}}  参数在 args 下
 * 此前卡片按顶层兜底渲染、执行器却只读 call.args：模型写顶层时，卡片上明明有路径，
 * 点「执行」却报"缺少 path 参数"（真机 bug）。形状统一只在入口做一次。
 */
export function normalizeToolCall(obj) {
  if (!obj || typeof obj.action !== 'string' || !obj.action) return null;
  const nested = obj.args && typeof obj.args === 'object' && !Array.isArray(obj.args) ? obj.args : null;
  const args = nested ? { ...obj, ...nested, action: obj.action } : { ...obj };
  delete args.args;              // 合并后不再保留包装层，避免下游再猜
  return { action: obj.action, args };
}

/** 提取首个平衡的 JSON 对象文本（容忍模型在代码块里加说明文字）
 *  只把双引号当字符串边界：旧实现把 ' 也当边界，正文里带撇号（英文 it's、诗句）会算错括号 */
export function firstBalancedJson(s) {
  const start = s.indexOf('{');
  if (start < 0) return null;
  let depth = 0, inStr = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') { inStr = true; continue; }
    if (c === '{') depth++;
    else if (c === '}') { if (--depth === 0) return s.slice(start, i + 1); }
  }
  return null;
}

/**
 * 宽松解析工具块的 JSON：模型常把换行/制表符直接写进字符串（写诗、写文件正文时尤其常见），
 * 也偶尔留尾逗号——严格 JSON.parse 一失败整张卡就作废，用户看到的是"无效的工具调用"。
 */
export function parseToolJson(text) {
  const jsonText = firstBalancedJson(String(text ?? ''));
  if (!jsonText) return null;
  try { return JSON.parse(jsonText); } catch { /* 修补后再试 */ }
  try { return JSON.parse(repairJsonText(jsonText)); } catch { return null; }
}

/** 修复模型常见的手写 JSON 问题：字符串内裸换行/制表符、对象数组尾逗号 */
function repairJsonText(s) {
  let out = '', inStr = false, esc = false;
  for (const c of s) {
    if (inStr) {
      if (esc) { out += c; esc = false; }
      else if (c === '\\') { out += c; esc = true; }
      else if (c === '"') { out += c; inStr = false; }
      else if (c === '\n') out += '\\n';
      else if (c === '\r') continue;
      else if (c === '\t') out += '\\t';
      else out += c;
      continue;
    }
    if (c === '"') { out += c; inStr = true; continue; }
    out += c;
  }
  /* 尾逗号只在字符串外清：字符串里的 ",}" 属于正文，不能动 */
  let res = '', inS = false, es = false;
  for (let i = 0; i < out.length; i++) {
    const c = out[i];
    if (inS) {
      res += c;
      if (es) es = false;
      else if (c === '\\') es = true;
      else if (c === '"') inS = false;
      continue;
    }
    if (c === '"') { inS = true; res += c; continue; }
    if (c === ',') {
      let j = i + 1;
      while (j < out.length && /\s/.test(out[j])) j++;
      if (out[j] === '}' || out[j] === ']') continue;
    }
    res += c;
  }
  return res;
}

/** 解析模型回复中的 ```nova-tool 工具块 → [{ action, args, raw }]；非法块跳过 */
export function parseToolCalls(text) {
  const out = [];
  const re = /```nova-tool[^\n]*\n([\s\S]*?)(?:```|$)/g;
  let m;
  while ((m = re.exec(String(text || ''))) && out.length < 4) {
    const body = m[1].trim();
    const obj = parseToolJson(body);
    if (!obj) continue;
    const call = normalizeToolCall(obj);
    if (!call) continue;
    out.push({ action: call.action, args: call.args, raw: m[0] });
  }
  return out;
}

/**
 * 消息里可执行的工具卡（序号与 renderMarkdown 给卡片分配的 index 一致）。
 * 无效的 nova-tool 块也会占用一个序号，所以不能直接拿合法调用数组的下标当卡片序号。
 */
export function listToolCards(text) {
  const parts = String(text ?? '').split('```');
  const cards = [];
  let index = 0;
  for (let i = 1; i < parts.length; i += 2) {
    const seg = parts[i];
    const nl = seg.indexOf('\n');
    const lang = (nl >= 0 ? seg.slice(0, nl) : seg).trim();
    if (lang !== 'nova-tool') continue;
    const code = (nl >= 0 ? seg.slice(nl + 1) : seg).replace(/\n$/, '');
    const call = normalizeToolCall(parseToolJson(code));
    if (call) cards.push({ index, call });
    index++;
  }
  return cards;
}
