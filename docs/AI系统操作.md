# AI 系统与应用操作

AI 面板（`Meta+A`）除了读写文件、搜索、执行命令与打开应用，现在还提供窗口、虚拟桌面与任意应用界面的操作工具。
所有工具默认遵循原规则：模型输出 `nova-tool` 代码块 → 面板显示确认卡 → 用户点「执行」才生效 → 结果回传模型继续。可在 设置 → AI 服务 → Agent 工具 或 AI 面板顶部开启 **AI 自动审批**，开启后不再逐张点「执行」。

## 新工具

| action | 参数 | 用途 |
|---|---|---|
| `list_apps` | — | 列出可用应用的真实 `id`、标题、已打开窗口数 |
| `list_windows` | — | 列出窗口 `id`、appId、标题、状态、工作区、位置尺寸 |
| `window` | `op`、`window`（省略=active）、`x/y/w/h/zone/workspace` | 焦点、最小化、恢复、最大化、还原、关闭、移动、缩放、吸附、移到工作区 |
| `workspace` | `op`、`index` | 查看/切换虚拟桌面（1–4）、下一个/上一个、显示桌面 |
| `ui` | `op`、`window`、`ref`/`selector`/`text`、`value`、`key`、`modifiers` | 通用应用界面自动化：`snapshot`、`click`、`set_value`、`key`、`focus`、`scroll` |

### 窗口工具

```json
{"action":"list_windows"}
{"action":"window","op":"focus","window":"w3"}
{"action":"window","op":"maximize","window":"w3"}
{"action":"window","op":"set_rect","window":"w3","x":40,"y":60,"w":900,"h":620}
{"action":"window","op":"snap","window":"w3","zone":"right"}
{"action":"window","op":"to_workspace","window":"w3","workspace":2}
{"action":"workspace","op":"switch","index":2}
```

- `window` 省略时默认操作当前活动窗口；也支持传 appId（取该应用最上层窗口）。
- 聚焦/操作别的虚拟桌面上的窗口时，会先切到它所在的工作区。
- `close` 通过窗口管理器触发应用的 `onCloseRequest`，有未保存内容时仍由用户确认。

## 通用界面操作

对任何打开的窗口先 `snapshot`，结果包含窗口信息、界面文字预览，以及带 `ref`（如 `e3`）的可见交互元素：

```json
{"action":"ui","op":"snapshot"}
{"action":"ui","op":"click","ref":"e16"}
{"action":"ui","op":"set_value","ref":"e23","value":"新的文本"}
{"action":"ui","op":"key","ref":"e23","key":"Enter"}
{"action":"ui","op":"click","selector":".ed-tab-add"}
```

- `ref` 在下一次对同一窗口 `snapshot` 前有效；界面重绘后请重新 snapshot。
- 目标是下拉框时 `set_value` 会校验选项；`key` 支持 `modifiers:["ctrl","shift"]`（Enter/Escape/Tab/方向键常用）。
- 快照只读取窗口内部，不包含 AI 面板自身；`input[type=password]`、名称/提示含 password / API key / token / 密码 / 密钥 的字段，其 value 会显示为 `[hidden]`。
- 不能只靠点击完成的操作（窗口最大化/关闭/切桌面）用 `window` / `workspace` 工具；`open_app` 会返回新窗口 id 并聚焦，`open_file` 在代码工作台打开文件。

### 模型工作流

1. `list_windows` 或直接 `ui snapshot`（默认当前活动窗口），必要时先 `list_apps` / `open_app`。
2. 从快照找到按钮、标签页、输入框的 `ref`。
3. `ui click` / `ui set_value` / `ui key`，或者窗口级 `window` / `workspace`。
4. 再次 `ui snapshot` 验证界面结果，再决定下一步。

每次请求的 system prompt 还会自动附带一行 `[当前桌面]`：当前工作区、活动窗口与窗口 id 摘要。

## AI 自动审批

- **开关**：设置 → AI 服务 → Agent 工具 →「AI 自动审批」，或 AI 面板头部「自动审批：关 / 开」按钮。
  设置存于 `/system/settings.json` 的 `ai.agent.autoApprove`，默认关闭，可随时切换。
- **开启后**：回复里的每张 `nova-tool` 卡片不再显示「执行 / 忽略」按钮，面板按卡片顺序自动执行
  （与手动执行共用 `execTool` 入口，主目录 / Agent 项目模式的路径授权、`/system` 只读、512KB 写入上限等约束不变），
  结果直接写入卡片，并自动作为 `[工具执行结果]` 回传模型续写；一轮仍最多 `MAX_TOOL_ROUNDS`（5）轮。
- **卡片状态**：等待时显示「⚡ 自动审批 · 等待自动执行…」，执行中显示「⚡ 自动审批 · 正在执行…」，完成后显示 ✅ / ❌ 结果。
  面板底部状态条会标注「自动审批已开」，system prompt 也会同步告知模型。
- **随时收回**：关闭自动审批后，本轮尚未执行的卡片恢复为手动「执行 / 忽略」（已完成的保留）；
  自动执行期间发送键为「停止」：正在进行的工具完成后停止自动执行，余下卡片退回手动确认。
- 自动审批只免去 AI 面板工具卡的逐张点击，不改变 AI 的路径授权范围，也不影响应用自己的确认流程
  （编辑器 / 工作台的 diff 确认、用户应用权限授权、`ctx.ai.chat` 的二次确认）。

## 应用级 AI 方法（`list_app_functions` / `app_call`）

通用 `ui` 操作面对复杂应用时仍然要逐控件点。现在每个内置应用都在自己的 `src/apps/<id>/ai.js`
声明一组语义化 AI 方法，并由 `app.js` 顶部的 `import ai from './ai.js'` + `export default { ai, ... }` 提供。
外部/沙箱用户应用（`/apps` 下的单文件或目录包）也可以在入口 `export default` 对象的 `ai` 字段声明 `ai.summary` / `ai.methods`：注册时的沙箱探针只读取方法清单，`handler` 始终留在 iframe 内执行（参数为 `{ args, ctx, api }`，不是内置应用的宿主 DOM helpers），`list_app_functions` / `app_call` 同样可发现并调用它们。完整契约见 [应用开发指南](应用开发指南.md) §4。沙箱用户应用自己的大模型调用仍走 `ctx.ai`，没有 `ai.methods` 时 AI 面板也可继续用通用 `ui snapshot`/`click`/`set_value` 操作。

```json
{"action":"list_app_functions"}
{"action":"list_app_functions","app":"calculator"}
{"action":"app_call","app":"calculator","method":"set_expression","args":{"expression":"(12+3)*4"}}
```

- 不带 `app`：列出全部应用及其方法签名（如 `calculator — 计算器：press(key), set_expression(expression), clear(), get_state()`）；
  带 `app`：返回该应用的摘要、每个方法的参数说明、返回值与调用示例。
- `app_call` 的 `args` 是方法参数；`window` 可指定窗口 id，省略时用该应用当前活动/最上层窗口，没有窗口时自动打开应用。
- 内置应用的方法声明形状：`methods.<name>.handler({ args, win, body, $, $$, text, click, clickText, setValue, press, fire, dblclick, wait, api })`；
  `api` 是应用 `setup()` 返回的运行时 API，可读取内部状态。外部沙箱应用的方法在 iframe 内执行，只有 `{ args, ctx, api }`（见 [应用开发指南](应用开发指南.md) §4）。
- 33 个内置应用都声明了方法，覆盖计算器、编辑器、工作台、终端、资源管理器、看板、白板、表格、浏览器、相册、音乐、视频、画图、扫雷、贪吃蛇、番茄钟、设置、任务管理器、事件监视器、性能监视器、存储检查器、开发者工具箱、API 调试台、Git、codeops、日志、数据库、SSH、Java 运行台、Markdown 等。

## 实现位置

- `src/system/shell/aipanel/window-tools.js`：窗口/桌面/应用清单纯逻辑（接收 wm，可 Node 单测）
- `src/system/shell/aipanel/ui-tools.js`：DOM 快照、控件识别、ref 映射与操作执行
- `src/system/shell/aipanel/app-functions.js`：`list_app_functions` / `app_call` 的方法发现、窗口选择与 DOM 环境
- `src/apps/<id>/ai.js`：每个内置应用自己的 AI 方法声明与 handler
- `src/system/services/sandbox-ai.js` / `sandbox-guest.js`：沙箱用户应用的 AI 方法清单探针与 iframe 内 handler RPC 调用桥
- `src/system/services/sandbox-probe.js`：注册时在隐藏沙箱里回读 `ai.summary` / `ai.methods` 清单（不含 handler 代码）
- `src/system/shell/aipanel/tools.js`：工具卡（含自动审批状态）与 `execTool` 分发
- `src/system/shell/aipanel/auto-approve.js`：`autoApproveEnabled` / `_autoRunTools`（自动审批顺序执行、停止与关闭后的回退）
- `src/system/services/ai-tools.js`：工具协议提示词（`toolSystemPrompt({ autoApprove })`）与 `listToolCards`
- `tools/test_ai.mjs`：窗口/桌面/应用方法声明/提示词/自动审批流程单测；`tools/test_browser.mjs` 在真实 Chrome 中验证
  `list_app_functions`、`app_call`、通用界面操作与 AI 自动审批。

## 已验证场景

- 在计算器中 `open_app → ui snapshot → click 7 + 5 = → snapshot`，结果为 `12`。
- 在文本编辑器 `ui snapshot` → 找到题面 textarea 的 ref → `set_value` 修改内容并标脏 → 点击保存按钮写回磁盘。
- `app_call` 调用计算器 `set_expression` 得到 `(12+3)*4 = 60`；表格 `set_cell A1=42` 后再 `get_cell` 回读；
  `app_call` 的 50 个跨应用代表动作（看板添加卡片、白板加节点、表格写公式、终端 help 等）均通过。
- `window` 的 resize / maximize / unmaximize / minimize / focus、`workspace next/switch` 与活动窗口恢复。
- 开启「AI 自动审批」后，模型回复里的 `write_file` 卡片无需点「执行」：自动写入 → 结果回传 → 模型续写完成。
- `node tools/test_ai.mjs` 与 `node tools/test_arch.mjs` 通过。
