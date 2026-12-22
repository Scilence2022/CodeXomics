# SQLite 存储层默认启用评估与跨平台打包验证清单

适用于 CodeXomics v0.800.0（Electron 43.8.7 / Node.js 24 内置 `node:sqlite`）。

## 一、架构就绪状态总览

| 模块 | 当前默认后端 | SQLite 就绪度 | 可逆降级 | 维护/诊断 |
|---|---|---|---|---|
| 项目目录与版本历史（`projects.json` -> `workspace.sqlite`） | 新配置默认 SQLite（存量兼容 JSON） | ✅ 已接入 `ProjectRepository`、IPC、项目管理器 UI、时间线与交接包 | ✅ `disable` + 指针校验 | ✅ 健康诊断、版本回滚、`compact + VACUUM` |
| 工作区聊天会话（`workspace-chat-sessions.json` -> `chat-sessions.sqlite`） | 新配置默认 SQLite（存量兼容 JSON） | ✅ 已接入 `WorkspaceChatSessionStore` + FTS5 全文检索 + 设置面板切换 | ✅ `disable` + 原始快照备份 | ✅ 健康诊断、FTS5 检索、冲突副本保留 |
| 持久化 AI 长期记忆（`long-term-memory.sqlite`） | SQLite + FTS5 | ✅ 已接入提示词注入、ChatBox 内置工具与设置管理 | ✅ JSON 导出/导入 | ✅ 健康诊断、Benchmark 隔离 |
| 分析历史与输入溯源（`workspace-analysis-runs.json` + `inputs` 索引） | JSON 权威 + SQLite 索引 | ✅ 磁盘查询索引 + 输入版本溯源 + 项目管理器溯源视图 | ✅ 索引可随时重建/回退 | ✅ 完整性检查 + 自动回退 |

## 二、零原生依赖优势与跨平台打包核查

1. **无需编译原生插件**：全部 SQLite 与 FTS5（`unicode61`）能力均来自 Electron 43.8.7 内置的 `node:sqlite`，`package.json` 不引入 `better-sqlite3` 或 `sqlite3`，避免 macOS（arm64/x64）、Windows（x64 NSIS/Portable）和 Linux（x64）上的 ABI 重编译与签名风险。
2. **打包文件覆盖**：`package.json` 的 `build.files` 包含 `src/**/*`，已覆盖全部主进程存储模块、Worker 脚本、`src/project-manager.html` 和 `src/preload.js`。可通过下列命令在 Electron 43.8.7 环境下执行自动化门禁验证：

```sh
ELECTRON_RUN_AS_NODE=1 "$(node -p "require('electron')")" scripts/verify-storage-packaging.cjs
```

3. **ASAR 与 `worker_threads` 注意事项**：
   - `project-catalog-sqlite.js`、`workspace-chat-session-sqlite.js` 和 `workspace-read-worker.js` 使用 `new Worker(__filename)` 在工作线程中执行事务。
   - Electron 43 的 `worker_threads` 支持从 `app.asar` 加载脚本；在正式发布 macOS/Windows/Linux 安装包前，仍需对 `npm run pack` 产出的真实打包二进制执行一次冷启动烟测（打开项目管理器 -> 打开 Storage Health 弹窗 -> 启用 SQLite -> 保存并重启）。
4. **Windows 与 Linux 文件锁/权限差异**：
   - POSIX 权限位（`0o700` / `0o600`）在 macOS/Linux 生效，在 Windows NTFS 上依赖用户配置文件目录 ACL。
   - Windows 上打开的文件句柄可能阻止覆盖重命名：SQLite Worker 采用“单事务短生命周期连接并在 `finally` 中 `db.close()`”，降低跨进程句柄占用；正式默认启用前需在 Windows x64 安装包上实测双窗口并发保存与降级替换。

## 三、默认启用（从 JSON 切换为默认 SQLite）的放行条件

当前保持 **JSON 为默认后端、SQLite 为显式开启**，满足以下全部条件后再考虑默认启用：

- [x] `scripts/verify-storage-packaging.cjs` 在目标 Electron 43.8.7 下全项通过。
- [x] 全量单元测试与多进程竞争/崩溃恢复探针（`reports/storage-planning/project-probe.cjs`）全部通过。
- [x] 项目管理器提供可视化健康状态、历史版本回滚与空间清理入口，无需命令行即可诊断与维护。
- [x] 聊天会话支持 FTS5 全文检索、项目筛选、冲突副本保留与无损降级。
- [ ] 在 macOS（arm64/x64）、Windows（x64）、Linux（x64）真实 `electron-builder` 打包产物上完成冷启动 + 升级 + 降级烟测。
- [ ] 在升级引导中明确旧版本客户端不兼容提示（已通过 `projects.json` 与 `workspace-chat-sessions.json` 指针摘要阻断静默分叉）。
