# NovaOS 文档索引

> 当前代码基线：NovaOS 2.0，**33 个内置应用 / 53 个测试套件**（`node tools/check.mjs`）。
> 历史设计稿中的 27 / 30 个应用、36 / 45 个套件是重构当时的数据，现状以 [README](../README.md) 为准。

## 按角色阅读

### 外部应用开发者（不修改 NovaOS 仓库，以 `.napkg` 交付）

1. **[应用开发指南](应用开发指南.md)**：清单、入口契约、沙箱 `ctx`、AI 方法暴露（`ai.methods` / `list_app_functions` / `app_call`）、权限、样式、打包、安装、调试与验收清单。
2. [hello-external 完整示例](examples/hello-external/app.json)：可直接复制改名、打包安装的最小应用。
3. [设计规范](设计规范.md)：主题令牌、通用控件与可访问性约定（沙箱文档同样注入 `theme.css`）。
4. [AI 系统操作](AI系统操作.md)：AI 面板的窗口/界面自动化与内置应用语义方法（外部应用只使用 `ctx.ai` 与通用 UI 操作）。

### NovaOS 平台 / 内置应用贡献者

| 文档 | 内容 |
|---|---|
| [架构设计](架构设计.md) | 四层架构、依赖方向、启动管线、关键机制与设计取舍（重构设计稿） |
| [迁移记录](迁移记录.md) | 旧实现 → NovaOS 2.0 的落位、偏差与验证记录 |
| [分层规则](分层规则.md) | 一页纸规则：模块预算、允许的依赖边、新增内置应用 / 服务 / 驱动 / 事件的方法 |
| [设计规范](设计规范.md) | 颜色、字体、间距、圆角、组件、主题、壁纸对比度与动效 |
| [开发运行工具](开发运行工具.md) | 宿主桥接（`start.ps1`）、数据库 / SSH / Java 运行台、终端真实命令 |
| [代码工作台](代码工作台.md) | 项目索引、快速打开、分栏、终端和快捷键 |
| [性能优化](性能优化.md) | 输入与交互性能优化、实测数据 |
| [开发辅助应用](开发辅助应用.md) | 存储检查器、性能监视器、事件监视器（`storage` / `perfmon` / `ipcmon`） |

## 常用入口

| 需求 | 入口 |
|---|---|
| 写一个外部应用并打包 | `node tools/pack.mjs <应用目录> -o <输出.napkg>`，规范见 [应用开发指南](应用开发指南.md) |
| 在 NovaOS 里搭脚手架 / 看加载错误 | 开发者工具箱 → 应用开发 →「应用脚手架」/「应用调试」 |
| 运行全量测试 | `node tools/check.mjs` |
| 只跑外部应用相关平台回归 | `node tools/test_pkg.mjs`、`node tools/test_sandbox.mjs`、`node tools/test_userapps.mjs` |
| 核对架构 / 静态完整性 | `node tools/test_arch.mjs`、`node tools/test_static.mjs` |
| 启动 NovaOS | `.\start.bat`（含宿主桥接）或 `node serve.mjs`（仅静态服务） |
