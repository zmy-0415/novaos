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

## 架构

```
L4 软件层  apps/            27 个内置应用 + 第三方 .napkg（只 import system/sdk）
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
| 测试套件 | 36 | **45** |

## 测试

```powershell
node tools/check.mjs        # 全部套件
node tools/test_arch.mjs    # 架构规则（依赖方向 / 循环 / 内核纯度 / 能力表）
node tools/test_kernel.mjs  # 内核单测（纯内存驱动，无浏览器桩）
node tools/test_drivers.mjs # 驱动层端口契约（时钟/显示/网络/宿主/PBKDF2）
node tools/test_boot.mjs    # 启动管线（并发 / 失败隔离 / 无固定等待）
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
├─ docs/       架构设计.md · 迁移记录.md
├─ src/        kernel/ driver/ system/ apps/ styles/ main.js
└─ tools/      check.mjs · test_arch.mjs · test_kernel.mjs · test_boot.mjs · lib/ · harness/
```
