# AI 系统与应用操作

AI 面板（`Meta+A`）除了读写文件、搜索、执行命令与打开应用，现在还提供窗口、虚拟桌面与任意应用界面的操作工具。
所有工具仍遵循原规则：模型输出 `nova-tool` 代码块 → 面板显示确认卡 → 用户点「执行」才生效 → 结果回传模型继续。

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

## 应用级 AI 方法（`list_app_functions` / `app_call`）

通用 `ui` 操作面对复杂应用时仍然要逐控件点。现在每个内置应用都在自己的 `src/apps/<id>/ai.js`
声明一组语义化 AI 方法，并由 `app.js` 顶部的 `import ai from './ai.js'` + `export default { ai, ... }` 提供。
沙箱用户应用（`/apps` 下的单文件应用）没有宿主 realm 的可调用函数，仍用通用 `ui snapshot`/`click`/`set_value` 操作。

```json
{"action":"list_app_functions"}
{"action":"list_app_functions","app":"calculator"}
{"action":"app_call","app":"calculator","method":"set_expression","args":{"expression":"(12+3)*4"}}
```

- 不带 `app`：列出全部应用及其方法签名（如 `calculator — 计算器：press(key), set_expression(expression), clear(), get_state()`）；
  带 `app`：返回该应用的摘要、每个方法的参数说明、返回值与调用示例。
- `app_call` 的 `args` 是方法参数；`window` 可指定窗口 id，省略时用该应用当前活动/最上层窗口，没有窗口时自动打开应用。
- 方法声明形状：`methods.<name>.handler({ args, win, body, $, $$, text, click, clickText, setValue, press, fire, dblclick, wait, api })`；
  `api` 是应用 `setup()` 返回的运行时 API，可读取内部状态。
- 33 个内置应用都声明了方法，覆盖计算器、编辑器、工作台、终端、资源管理器、看板、白板、表格、浏览器、相册、音乐、视频、画图、扫雷、贪吃蛇、番茄钟、设置、任务管理器、事件监视器、性能监视器、存储检查器、开发者工具箱、API 调试台、Git、codeops、日志、数据库、SSH、Java 运行台、Markdown 等。

## 实现位置

- `src/system/shell/aipanel/window-tools.js`：窗口/桌面/应用清单纯逻辑（接收 wm，可 Node 单测）
- `src/system/shell/aipanel/ui-tools.js`：DOM 快照、控件识别、ref 映射与操作执行
- `src/system/shell/aipanel/app-functions.js`：`list_app_functions` / `app_call` 的方法发现、窗口选择与 DOM 环境
- `src/apps/<id>/ai.js`：每个内置应用自己的 AI 方法声明与 handler
- `src/system/shell/aipanel/tools.js`：工具卡与 `execTool` 分发
- `src/system/services/ai-tools.js`：工具协议提示词
- `tools/test_ai.mjs`：窗口/桌面/应用方法声明/提示词单测；`tools/test_browser.mjs` 在真实 Chrome 中验证
  `list_app_functions`、`app_call` 以及通用界面操作。

## 已验证场景

- 在计算器中 `open_app → ui snapshot → click 7 + 5 = → snapshot`，结果为 `12`。
- 在文本编辑器 `ui snapshot` → 找到题面 textarea 的 ref → `set_value` 修改内容并标脏 → 点击保存按钮写回磁盘。
- `app_call` 调用计算器 `set_expression` 得到 `(12+3)*4 = 60`；表格 `set_cell A1=42` 后再 `get_cell` 回读；
  `app_call` 的 50 个跨应用代表动作（看板添加卡片、白板加节点、表格写公式、终端 help 等）均通过。
- `window` 的 resize / maximize / unmaximize / minimize / focus、`workspace next/switch` 与活动窗口恢复。
- `node tools/test_ai.mjs` 与 `node tools/test_arch.mjs` 通过。
