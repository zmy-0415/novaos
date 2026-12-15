# NovaOS 2.0

浏览器里的桌面操作系统 —— **四层架构**重构版：内核层 / 驱动层 / 系统层 / 软件层。
零依赖、零构建、原生 ES Modules，数据全部留在本机（IndexedDB + OPFS）。

> 这是 `nova2/` 目录：与旧实现 `../src/` 并行存在、共享同一份数据格式。
> 旧实现可在迁移期随时启动做对照；两者互不干扰。

---

## 快速开始

```powershell
cd nova2
.\start.bat                  # 完整启动器（静态服务 + 站点代理 + 本机桥接）
# 或
node serve.mjs               # 零依赖静态服务器 http://127.0.0.1:8137
```

首次进入：引导 → 登录（默认用户 `User`，密码为空）→ 桌面。

## 开发文档与外部应用

- **外部应用开发**：见 [docs/应用开发指南.md](docs/应用开发指南.md)。应用以 `.napkg` 安装并在沙箱 iframe 中运行，不 import 平台模块，系统能力只经 `ctx` 门面；指南包含清单、完整 `ctx` 参考、权限、样式、打包、安装与测试清单。
- **可运行模板**：[docs/examples/hello-external/](docs/examples/hello-external/app.json)，复制改名后打包：
  `node tools/pack.mjs .\docs\examples\hello-external -o .\hello-external-1.0.0.napkg`
- **全部文档**：见 [docs/README.md](docs/README.md)（按外部开发者 / 平台贡献者分类）。
- **内置应用贡献者**：先读 [docs/分层规则.md](docs/分层规则.md)（分层、模块预算与新增内置应用步骤）。

## 效率与快捷键

- **开始菜单**：打开即聚焦搜索框，可直接输入应用名、文件名、文件内容，或系统操作/设置页关键词；
  `↑` / `↓` 选择、`Enter` 执行、`Esc` 关闭。顶部「最近使用」按最近打开顺序展示最多 6 个应用。
- **任务视图**：任务栏「任务视图」按钮或 `Ctrl+Alt+Tab` 打开跨工作区窗口总览；
  点击窗口切到所在工作区并聚焦，右键可移到其他工作区或关闭，数字键 `1-4` 直接切换工作区。
- **任务管理器**：展示真实进程状态、窗口数、DOM 节点数与 JS 堆（不再使用模拟 CPU 数据）。
- **落盘可靠性**：关闭/隐藏标签页时会跳过设置与会话的防抖窗口，立即落盘最后状态。

| 快捷键 | 作用 |
|---|---|
| `Meta`（Windows 键） | 开始菜单 |
| `Meta+E` / `Meta+S` | 文件资源管理器 / 设置 |
| `Meta+A` | AI 助手 |
| `Meta+D` / `Meta+L` | 显示桌面 / 锁定 |
| `Alt+Tab` / `Alt+Q` | 在当前工作区切换窗口 |
| `Ctrl+Alt+Tab` | 任务视图（跨工作区窗口总览） |
| `Ctrl+Alt+←/→`、`Ctrl+Alt+1-4` | 切换工作区 |
| `Ctrl+Shift+Esc`、`Ctrl+Alt+Delete` | 任务管理器 |
| `Ctrl+Alt+T` | 终端 |
| `Alt+F4` | 关闭当前窗口 |

## 办公与创作应用

- **文本编辑器**：多标签页、未保存提示、标签级关闭确认；会话自动保存，重开时恢复未保存草稿；查找计数、转到行、另存为；AI 能力集中到 `lib/ai.js`。
- **Markdown 编辑器**：点击大纲跳转、查找替换、三视图切换（编辑 / 分栏 / 预览）、任务复选框与源码双向联动、字数与阅读时间统计、另存为与 HTML 导出。
- **轻量表格**：区域拖选与 Shift 扩展、撤销 / 重做、列宽拖动并随文档保存、选区数值统计、公式栏、CSV 导入导出；计算模型、文档读写与历史栈拆分为 `lib/` 模块。
- **设计白板**：撤销 / 重做、节点复制、缩放 / 适应内容（底部缩放条与 Ctrl + 滚轮）、选中节点的 8 向缩放手柄；PNG 导出与文件对话框移到 `lib/`。
- **任务看板**：卡片支持子任务清单、进度条与完成统计，可直接在卡片上勾选；看板顶部汇总子任务完成数；子任务文本也参与搜索。
- **AI 系统操作**：AI 面板新增窗口 / 虚拟桌面管理与通用应用界面自动化（`list_apps` / `list_windows` / `window` / `workspace` / `ui`），以及每个应用自己声明的语义方法（`list_app_functions` / `app_call`：33 个内置应用共 194 个方法；外部 `.napkg` 也可在入口 `ai.methods` 中暴露方法，handler 在沙箱内执行）；默认每个动作需在确认卡上点「执行」，也可在 设置 → AI 服务 或 AI 面板顶部开启「自动审批」后自动执行。详见 [docs/AI系统操作.md](docs/AI系统操作.md) 与 [docs/应用开发指南.md](docs/应用开发指南.md)。
- **代码工作台**：见 [docs/代码工作台.md](docs/代码工作台.md)。新增项目文件索引（Ctrl+P 覆盖真实宿主项目）、资源管理器头部操作与项目文件筛选、带方向键的快速打开、可折叠底部终端、可拖动分栏、保存全部 / 重新打开关闭标签、欢迎页行动按钮；同时扩展 Java / Kotlin / Python / SQL / Shell / YAML / Vue 语法高亮。

## 开发辅助应用

内置三个面向 NovaOS 开发的只读诊断应用（实现见 [docs/开发辅助应用.md](docs/开发辅助应用.md)）：

- **存储检查器**（`storage`）：VFS 节点表、设置 JSON、自动快照、全文索引状态一屏查看；支持过滤节点与复制 JSON。
- **性能监视器**（`perfmon`）：实时 FPS/帧时间/JS 堆/进程与界面节点、开机四阶段耗时、环境与存储配额，可复制 JSON 报告。
- **事件监视器**（`ipcmon`）：实时 IPC 事件流、按频道过滤、事件 JSON 详情、频道订阅者快照；基于新的只读旁路 `ipc.tap()`。

## 开发运行工具

详见 [docs/开发运行工具.md](docs/开发运行工具.md)。需要从 `start.ps1` 启动（真实现磁盘/进程桥接），升级后请重启原来打开着的启动器窗口。

- **数据库工作台**（`database`）：SQLite / MySQL / PostgreSQL / SQL Server / Oracle / 达梦连接管理；SQL 控制台、多条语句执行、结果表格与 CSV/TSV/JSON 导出。SQLite 直接用 Node 内置 `node:sqlite`；其他数据库通过自动发现的 JDBC 驱动在宿主执行；密码仅保存在当前浏览器会话。
- **SSH 工作台**（`ssh`）：主机配置、流式远程命令、`ssh -N -L` 本地端口转发（独立启停）、SFTP/SCP 远端目录浏览与上传/下载。使用 OpenSSH 密钥或 ssh-agent 认证；不保存密码。
- **Java 运行台**（`javarun`）：自动扫描 JDK / Node / Maven / Gradle / IDEA 和最近 IDEA 项目；工具链还支持手动添加路径或加载 PS1 / BAT / CMD 脚本（脚本设置 `JAVA_HOME` 等环境变量或输出 JSON 清单）；自动解析 `.idea` 与 `.run` 中的 Application、Spring Boot、Maven、Gradle 运行配置，也可运行 package.json scripts；通过 `/host/job` 输出日志并可停止。Application 会按项目类型选择 Maven `exec:java`、Gradle `JavaExec` 或普通 `javac` 回退；Maven/Gradle 多模块的 Application 按 IDEA module 定位目标子模块。
- **终端真实命令**：非内置命令自动交给宿主 shell（保留引号、重定向、管道），`!命令` 强制走宿主，`run` 作为显式别名；支持流式输出、Ctrl+C 取消、长期任务与挂载目录 cwd 映射。

## 架构

```
L4 软件层  apps/            33 个内置应用（只 import system/sdk） + 第三方 .napkg（沙箱 iframe，只经 ctx）
L3 系统层  system/          服务 · 外壳 · SDK · 能力表 · 启动管线
L2 驱动层  driver/          IndexedDB / OPFS / WebAudio / 剪贴板 / 内存降级
L1 内核层  kernel/          进程 · VFS · 事件 · 路径 · 认证 · cron（无宿主 API）
```

四条硬约束（由 `tools/test_arch.mjs` 强制）：

1. 软件层只能 `import system/sdk/**`；
2. 内核层不出现 `document` / `indexedDB` / `navigator.storage` / `fetch` / `AudioContext`；
3. 驱动层只实现内核端口（`kernel/ports.js`），不 import 内核实现；
4. 系统层不 import 应用实现（唯一例外：`apps/catalog.js` 应用清单）。

完整设计见 [docs/架构设计.md](docs/架构设计.md)，迁移细节见 [docs/迁移记录.md](docs/迁移记录.md)。
日常开发看 [docs/分层规则.md](docs/分层规则.md)（一页纸规则 + 新增应用/服务/驱动的放法）。
界面视觉看 [docs/设计规范.md](docs/设计规范.md)（色彩/字体/组件/壁纸对比度/动效的一页纸约定）。

## 与旧实现的差异

| 指标 | 旧实现 | 2.0 |
|---|---|---|
| 违规依赖边 | 140 | **0** |
| 静态循环依赖 | 0 组 | **0 组** |
| 跨层依赖环（含动态 import） | 1 组 / 22 模块 | **0 组跨层**（仅 software+sdk 内的懒加载环） |
| 软件层直达内核/驱动 | 102 处 | **0** |
| 内核可脱离浏览器单测 | ✗ | ✓（内存驱动） |
| 启动编排 | 218 行手工剧本 | 10 阶段声明式管线 |
| 开机固定等待 | 700 ms | **0**（真实进度即完成） |
| 开机请求 / JS 模块 | 122 / 107 | **93 / 86** |
| 开机到登录 | 1094 ms | **736 ms** |
| 测试套件 | 36 | **53** |

## 测试

```powershell
node tools/check.mjs        # 全部套件
node tools/test_arch.mjs    # 架构规则（依赖方向 / 循环 / 内核纯度 / 能力表）
node tools/test_kernel.mjs  # 内核单测（纯内存驱动，无浏览器桩）
node tools/test_drivers.mjs # 驱动层端口契约（时钟/显示/网络/宿主/PBKDF2）
node tools/test_boot.mjs    # 启动管线（并发 / 失败隔离 / 无固定等待）
node tools/test_features.mjs # 功能优化（开始菜单命令 / 壁纸循环 / 设置与会话落盘）
node tools/test_javarun.mjs # Java 运行台（IDEA 配置 / 启动命令 / 工具链扫描）
node tools/test_database.mjs # 数据库工作台（SQL 拆分 / CSV / 宿主 SQLite）
node tools/test_ssh.mjs     # SSH 工作台（命令 / 端口转发 / SFTP 目录解析）
node tools/test_static.mjs  # 静态完整性（导入路径 / 页面引用 / SW 清单 / manifest）
node tools/arch-scan.mjs    # 架构报告（加 --root .. 扫描旧实现做对照）
```

## 端到端数据兼容

库名、`nodes`/`kv` 结构、`/system/*.json` 路径、迁移数组语义均未改变，
因此同一浏览器里旧实现写入的数据，2.0 打开后可直接使用（反之亦然）。

## 目录

```
nova2/
├─ index.html  manifest.webmanifest  sw.js  serve.mjs  start.bat
├─ docs/       README.md · 应用开发指南.md · 架构设计.md · 迁移记录.md · 分层规则.md · 设计规范.md · 开发辅助应用.md · 开发运行工具.md · 代码工作台.md · 性能优化.md · AI系统操作.md
│  └─ examples/hello-external/   可直接打包的外部应用模板（app.json · main.js · style.css · icon.svg）
├─ src/        kernel/ driver/ system/ apps/ styles/ main.js
└─ tools/      check.mjs · test_arch.mjs · test_kernel.mjs · test_boot.mjs · lib/ · harness/
```
