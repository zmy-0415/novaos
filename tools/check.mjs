/* NovaOS 一键检查 —— 依次运行全部测试套件（冒烟 + 各专项），汇总结果
   用法: npm run check  （或 node tools/check.mjs）
   任一套件失败即以非零码退出 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const suites = [
  ['冒烟（启动链 + 全部应用）', 'smoke.mjs'],
  ['安全（密码哈希 + 应用权限）', 'test_security.mjs'],
  ['AI Hub（流式/错误/用量/权限/脱敏）', 'test_ai.mjs'],
  ['VFS 自愈', 'test_heal.mjs'],
  ['IndexedDB 封装（版本迁移 + 读写往返）', 'test_db.mjs'],
  ['运行期异常收集（去重/栈帧/落盘）', 'test_crashlog.mjs'],
  ['删除 / 回收站', 'test_delete.mjs'],
  ['多标签锁 + 自动备份', 'test_backup_lock.mjs'],
  ['用户应用注册', 'test_userapps.mjs'],
  ['用户应用沙箱（门面守卫/命名空间/导入拒绝）', 'test_sandbox.mjs'],
  ['真浏览器冒烟（headless Chrome/Edge + CDP，缺环境自动 SKIP）', 'test_browser.mjs'],
  ['资源回收回归（反复开合应用：窗口/订阅/iframe）', 'test_leaks.mjs'],
  ['系统定时任务（cron 调度）', 'test_scheduler.mjs'],
  ['窗口管理（工作区/缩略图）', 'test_wm.mjs'],
  ['zip + OPFS 后端', 'test_zip.mjs'],
  ['图片与二进制内容（MIME 兜底/导入/路由/zip）', 'test_media.mjs'],
  ['语法高亮', 'test_highlight.mjs'],
  ['图标自包含（无重复 id / 引用可解析）', 'test_icons.mjs'],
  ['全局搜索', 'test_search.mjs'],
  ['宿主桥接（挂载/执行/权限）', 'test_host.mjs'],
  ['工作区化文件系统（索引/历史/工作区）', 'test_fs.mjs'],
  ['接口调试台（变量/构造/导出/响应解析）', 'test_apitest.mjs'],
  ['Git 工作台（porcelain/diff/log/分支/命令行转义）', 'test_gitkit.mjs'],
  ['批量查找替换（glob/引擎/diff/统计/集成）', 'test_codeops.mjs'],
  ['代码工作台（模型函数/模块契约）', 'test_workbench.mjs'],
  ['工作台 AI 编辑（协议解析/路径授权/替换/diff）', 'test_aiedit.mjs'],
  ['任务看板（模型/序列化/路由）', 'test_kanban.mjs'],
  ['设计白板（模型/序列化/路由）', 'test_sketch.mjs'],
  ['日志检视器（tail/级别/时间/hex/表格）', 'test_logview.mjs'],
  ['新应用（表格公式/CSV/Markdown/注册）', 'test_apps5.mjs'],
  ['统一文件选择器（过滤/排序/路径/弹窗）', 'test_picker.mjs'],
  ['应用包（.napkg 打包/安装/加载）', 'test_pkg.mjs'],
  ['开发者工具箱 G1（基础工具）', 'test_devkit1.mjs'],
  ['开发者工具箱 G2a（文本/差异/cron/校验）', 'test_devkit2a.mjs'],
  ['开发者工具箱 G2b（网络/IP/ARM/代码）', 'test_devkit2b.mjs'],
  ['开发者工具箱 G3a（哈希/HMAC/RC4）', 'test_devkit3.mjs'],
  ['开发者工具箱 G3b（DES/3DES）', 'test_devkit3b.mjs'],
  ['开发者工具箱 G4（国密/Bcrypt/拼音/QR/条码）', 'test_devkit4.mjs'],
  ['架构（分层/循环/内核纯度/能力表）', 'test_arch.mjs'],
  ['启动管线（阶段/并发/失败隔离/无固定等待）', 'test_boot.mjs'],
  ['内核层（纯内存驱动，无浏览器桩）', 'test_kernel.mjs'],
  ['接口调试台拆分（模型/会话/发送前断言/执行引擎）', 'test_apitest2.mjs'],
  ['终端（路径/管道/补全纯函数）', 'test_terminal.mjs'],
  ['日志检视器拆分（loader/query/渲染片段）', 'test_logview_lib.mjs'],
  ['驱动层（端口契约 / NetError / 宿主协议 / PBKDF2）', 'test_drivers.mjs'],
  ['功能优化（开始菜单命令 / 壁纸循环 / 设置与会话落盘）', 'test_features.mjs'],
  ['Markdown 编辑器（大纲 / 统计 / 任务切换）', 'test_markdown.mjs'],
  ['文本编辑器（标签会话 / 恢复 / diff）', 'test_editor.mjs'],
  ['轻量表格（撤销重做 / 区域操作 / 文档）', 'test_sheet.mjs'],
  ['Java 运行台（IDEA 配置 / 启动命令 / 宿主扫描）', 'test_javarun.mjs'],
  ['数据库工作台（SQL 拆分 / 导出 / 宿主 SQLite）', 'test_database.mjs'],
  ['SSH 工作台（命令 / 端口转发 / SFTP / 目录解析）', 'test_ssh.mjs'],
  ['静态完整性（导入可解析 / 页面引用 / SW 清单 / manifest）', 'test_static.mjs'],
];

let failed = 0;
for (const [name, file] of suites) {
  process.stdout.write(`\n===== ${name}（${file}）=====\n`);
  const r = spawnSync(process.execPath, [path.join(here, file)], { stdio: 'inherit' });
  if (r.status !== 0) { failed++; console.log(`FAIL  ${name}（exit ${r.status}）`); }
  else console.log(`PASS  ${name}`);
}
console.log(failed
  ? `\nCHECK 失败：${failed}/${suites.length} 个套件未通过`
  : `\nCHECK OK：${suites.length} 个套件全部通过`);
process.exit(failed ? 1 : 0);
