# 项目管理与工作区存储联合评审

适用于 CodeXomics v0.800.0，应用源码基线 `a43ade94`。这是[原存储规划](README.md)的补充。保留原方案对离线桌面、用户级 SQLite、文件授权和可逆迁移的约束，调整投入顺序。这里的“项目目录表”指本机登记的项目列表，与磁盘上的项目文件夹分开。

## 第十一轮实现进度

完成 P1（完整项目交接包、项目科研时间线、全新配置默认启用 SQLite）与 P2（公开文档、变更日志与文档校验收口）：

- **完整项目交接包**。新增 [project-handoff-bundle.js](../../src/main/project-handoff-bundle.js) 与 `exportProjectHandoffBundle` / `importProjectHandoffBundle` IPC，导出带 manifest 和分块 SHA-256 校验和的 `.codexomics-bundle.json`（含可移植项目记录、关联聊天、分析摘要与溯源、项目级长期记忆）；导入时校验完整性并分配新项目 ID，避免覆盖现有项目。
- **项目科研时间线**。在项目管理器右侧 **Details Panel（F9）** 新增 **Research Timeline**，聚合展示近期版本、关联对话/分析与项目级长期记忆，并提供快速入口按钮。
- **全新配置默认启用 SQLite**。[project-catalog-migration.js](../../src/main/project-catalog-migration.js) 与 [workspace-chat-session-migration.js](../../src/main/workspace-chat-session-migration.js) 新增 `ensureDefaultSqliteStorage` / `ensureDefaultChatSqliteStorage`，由 [main.js](../../src/main.js) 在启动时为全新空配置自动启用 SQLite（存量配置保持兼容且支持随时在设置中一键切换）。
- **文档与版本收口**。新增公开用户指南 [STORAGE_AND_MEMORY.md](../../docs/user-guides/STORAGE_AND_MEMORY.md)，更新 [mkdocs.yml](../../mkdocs.yml) 与 [CHANGELOG.md](../../CHANGELOG.md)。

## 第十轮实现进度

补齐 AI 对话内主动读写长期记忆工具、记忆导入/导出、项目管理器关联历史与输入溯源视图，以及应用退出时的工作线程池统一关闭：

- **AI 长期记忆内置工具**。新增 `remember_memory`、`recall_memory`、`forget_memory`（`surfaces: [chatbox]`，见 [tools_registry/system/remember_memory.yaml](../../tools_registry/system/remember_memory.yaml) 等），完成全套注册表、关键词检索、策略分类（`system_utility`）与 `ChatManager` 执行接线，Benchmark 模式或关闭设置时自动拒绝；在设置面板补充 JSON 导出与去重导入（`memory:export` / `memory:import`）。
- **项目关联历史与输入溯源 UI**。[project-ipc.js](../../src/main/project-ipc.js) 新增 `getProjectHistory`（同步并查询项目关联聊天与分析运行，支持按 `genomeId` + `sha256` 过滤输入版本），[project-manager.html](../../src/project-manager.html) 与 [ProjectManagerWindow.js](../../src/renderer/modules/ProjectManagerWindow.js) 在项目右键菜单新增 **Linked History（关联历史与溯源）** 弹窗。
- **`before-quit` 统一清理**。[main.js](../../src/main.js) 在 `app.once('before-quit')` 中显式关闭项目目录、聊天会话和长期记忆三个 SQLite Worker 复用池。

## 第九轮实现进度

补齐**持久化 AI 长期记忆（SQLite + FTS5）**以及**应用设置中的统一存储管理与长期记忆管理界面**，完成规划中的核心数据域闭环。

- **持久化长期记忆引擎**。新增[长期记忆 SQLite 引擎](../../src/main/long-term-memory-sqlite.js)（复用 `SqliteWorkerClient` 线程池，落盘于受保护的 `workspace-storage/long-term-memory.sqlite`），支持全局用户偏好与项目级科研事实隔离（`global` / `project`）、精确去重、每作用域上限裁剪（500 条）、`memories_fts`（`unicode61`）全文检索、`recall` 字符预算截断（默认 1500 字符）与完整性健康检查。
- **IPC 与基准测试隔离**。新增[存储与记忆 IPC 模块](../../src/main/ipc-storage-memory.js)并在 [main.js](../../src/main.js) 和 [preload.js](../../src/preload.js) 注册 `storage:chat-sessions:health|switch` 与 `memory:*` 参数化接口；[LLMContextService](../../src/renderer/modules/chat/services/LLMContextService.js) 与 [ChatManager](../../src/renderer/modules/ChatManager.js) 在每轮对话前按需检索长期记忆注入系统提示词，**Benchmark 模式下严格返回空字符串**，不影响评测基线。
- **统一设置 UI**。新增[存储与记忆设置控制器](../../src/renderer/modules/StorageMemorySettingsManager.js)并接入[主页面](../../src/renderer/index.html)（含中文国际化）：
  - **常规设置 → Caching 标签页**：新增 **Workspace SQLite Storage** 面板，统一展示项目目录、聊天会话（FTS5）和长期记忆（FTS5）的后端状态、健康检查与磁盘占用，支持界面一键启用 SQLite / 无损回退 JSON / 历史清理。
  - **ChatBox 设置 → Memory 标签页**：新增 **Persistent Long-Term Memory (SQLite)** 面板，支持启用开关、注入范围选择（全局+当前项目 / 仅当前项目 / 仅全局）、手动添加、实时检索、单条删除与清空。
- **验证覆盖**。新增[长期记忆与设置测试](../../test/unit/long-term-memory-sqlite.test.js)并扩展[打包门禁脚本](../../scripts/verify-storage-packaging.cjs)（23 个打包模块 + 项目目录/聊天会话/长期记忆三端门禁）。

## 第八轮实现进度

针对代码层面的四个深层瓶颈与安全缺口完成专项加固与体验闭环：

- **SQLite 工作线程复用池**。新增[工作线程客户端](../../src/main/sqlite-worker-pool.js)，让[项目目录引擎](../../src/main/project-catalog-sqlite.js)与[聊天会话引擎](../../src/main/workspace-chat-session-sqlite.js)复用长驻工作线程（空闲 30 秒自动释放，请求期间 `ref()` 保活、空闲 `unref()` 放行退出），同时保持每事务独立打开并关闭 `DatabaseSync` 连接，既消除每次调用 ~25 ms 的 V8 Worker 启动开销，又不长期占用文件句柄。
- **聊天会话两阶段锁迁移加固**。[聊天迁移服务](../../src/main/workspace-chat-session-migration.js)与[命令行脚本](../../scripts/migrate-chat-sessions.cjs)补齐跨进程 `proper-lockfile` 互斥锁及两阶段切换日志（`enable` / `disable` / `resume`），先落盘切换载荷与路由标记再替换 `workspace-chat-sessions.json`，任意时刻中断均可通过 `resume` 校验摘要并恢复。
- **应用内一键切换后端**。[主进程 IPC](../../src/main/project-ipc.js)、[preload](../../src/preload.js)、[项目管理器页面](../../src/project-manager.html)与[项目管理器](../../src/renderer/modules/ProjectManagerWindow.js)新增 `switchProjectStorageBackend`，在存储健康弹窗内直接提供 **Enable SQLite / Switch to JSON / Resume Switch** 操作并在切换后自动重载项目列表。
- **工作区聊天 FTS5 搜索栏**。[工作区聊天页面](../../src/renderer/workspace-chat.html)与[聊天宿主](../../src/renderer/modules/WorkspaceChatHost.js)在会话抽屉内接入防抖搜索框（支持中文国际化），联动 `workspace-chat:sessions:search` 与项目过滤，直接展示 FTS5 高亮摘要片段。

## 第七轮实现进度

按三个方向完成项目管理器可视化维护 UI、聊天会话 SQLite + FTS5 全文检索双后端与可逆迁移、以及默认启用评估与跨平台打包验证门禁。默认仍保持 JSON 为正式数据源，不自动迁移用户数据。

- **项目管理器 UI 接入**。[项目管理器页面](../../src/project-manager.html)与[交互模块](../../src/renderer/modules/ProjectManagerWindow.js)新增工具栏 **Storage** 按钮（打开存储健康与空间清理弹窗）和项目右键 **Revision History** 菜单项（查看历史版本并一键安全回滚为未保存草稿，再由用户显式保存更新 `.GAI`）。
- **聊天会话 SQLite + FTS5**。新增[聊天会话 SQLite 引擎](../../src/main/workspace-chat-session-sqlite.js)与[迁移服务](../../src/main/workspace-chat-session-migration.js)，在独立工作线程维护 `chat-sessions.sqlite`、`session_projects` 与 `session_fts`（`unicode61` 分词），完整保留乐观锁冲突副本（`Copy of ...` + `checkpointId` 恢复）与 100 条上限。[会话存储](../../src/main/workspace-chat-session-store.js)统一支持 JSON 与 SQLite 双后端，并在 [IPC](../../src/main/ipc-workspace-chat.js)、[preload](../../src/preload.js) 和[维护脚本](../../scripts/migrate-chat-sessions.cjs)开放 `workspace-chat:sessions:search` 检索与 `enable`/`disable`/`health` 命令；[安全模块](../../src/main/security-utils.js)同步禁止普通文件接口直接改写 `workspace-chat-sessions.json`。
- **打包验证与默认启用评估**。新增[打包与双端门禁验证脚本](../../scripts/verify-storage-packaging.cjs)和[上线就绪评估报告](rollout-readiness.md)，在 Electron 43.8.7（Node 24.22.1 / SQLite 3.53.4）下实测通过零原生插件校验、19 个打包模块核对及项目目录 + 聊天会话端到端升级/检索/清理/降级门禁。

```sh
node scripts/migrate-chat-sessions.cjs enable "/path/to/userData"
node scripts/migrate-chat-sessions.cjs search "/path/to/userData" "lacZ"
node scripts/migrate-chat-sessions.cjs disable "/path/to/userData"
ELECTRON_RUN_AS_NODE=1 "$(node -p "require('electron')")" scripts/verify-storage-packaging.cjs
```

## 第六轮实现进度

补齐 SQLite 目录库的空间控制、版本历史回滚、健康诊断与输入溯源同步，并通过参数化 IPC 与离线维护命令对外开放（不暴露任意 SQL 接口）。默认仍保持 JSON 为正式数据源。

- **历史版本清理与空间回收**。[目录库](../../src/main/project-catalog-sqlite.js)新增 `compact` 事务操作，按 `keepRevisions`（默认 20）清理旧的 `project_revisions` 与 `project_files` 快照，始终保留每个活跃/已移除项目的当前头版本及 `pendingManifestSaves` 引用的版本，可选在事务提交后执行 `VACUUM` 回收磁盘空间。
- **存储健康诊断**。[目录服务](../../src/main/project-catalog.js)提供 `ProjectRepository.health()`，统一返回当前后端（`json` / `sqlite` / `error`）、`node:sqlite` 可用性、磁盘占用字节数、项目/草稿/待确认保存/历史版本/成员行数；SQLite 模式下额外执行 `PRAGMA integrity_check` 与 `PRAGMA foreign_key_check`，切换中断或旧客户端冲突时返回结构化告警。
- **项目版本列表与安全回滚**。新增 `listRevisions` 与 `restoreRevision`：版本列表仅返回轻量元数据（版本号、名称、成员数、草稿标记、摘要）；回滚校验 `expected` 乐观锁与待确认保存状态，通过校验和读取历史快照后以 `version + 1` 追加为新头版本，并标记 `hasUnsavedChanges: true`，避免在用户显式保存前静默覆盖磁盘上的 `.GAI` 文件。
- **分析输入溯源同步**。[分析历史存储](../../src/main/analysis-run-store.js)新增轻量 `listRunProvenance()`，[工作区项目服务](../../src/main/workspace-projects.js)在 `workspaceOverview()` 中同步 `inputs` 溯源表，并提供 `projectHistory()` 在 JSON 与 SQLite 两种后端下按 `(genomeId, sourceSha256)` 精确区分“归属于本项目的报告”和“实际使用该版本输入的报告”。
- **IPC 与 CLI 维护入口**。[主进程 IPC](../../src/main/project-ipc.js)与 [preload](../../src/preload.js)暴露 `getProjectStorageHealth`、`listProjectRevisions`、`restoreProjectRevision`、`compactProjectStorage`；[维护脚本](../../scripts/migrate-project-catalog.cjs)新增 `health` 与 `compact` 子命令，[维护测试](../../test/unit/project-storage-maintenance.test.js)覆盖上述全部场景。

```sh
node scripts/migrate-project-catalog.cjs health "/path/to/userData"
node scripts/migrate-project-catalog.cjs compact "/path/to/userData" 20
```

## 第五轮实现进度

已完成统一存储接口、项目管理器 IPC 接入、SQLite 与外部 `.GAI` 发布协调、显式切换与降级保护，以及聊天会话、分析历史和项目工作区的联合读取。默认仍保留 JSON 为正式数据源，不自动迁移用户数据，需显式执行切换命令。

- **统一存储接口**。[目录服务](../../src/main/project-catalog.js)提供 `ProjectRepository`，由[路由状态管理](../../src/main/project-storage-route.js)根据 `workspace-storage/catalog-route.json` 决定读写 JSON 或 SQLite。项目管理器、工作区列表、项目文件和后台索引共享同一读取与提交契约。
- **项目管理器 IPC 与新建/另存保护**。[主进程 IPC](../../src/main/project-ipc.js)、[preload](../../src/preload.js)、[持久化服务](../../src/renderer/modules/ProjectPersistenceService.js)和[项目管理器](../../src/renderer/modules/ProjectManagerWindow.js)统一走 `ProjectRepository`；新建与另存为纳入同一发布流程，先选路径并按 `createOnly` 独占创建，写入失败保留草稿且不错误改绑目标路径。
- **SQLite 与 `.GAI` 发布协调**。[SQLite 发布协调器](../../src/main/project-sql-publication.js)与[目录库](../../src/main/project-catalog-sqlite.js)先提交草稿与待确认记录（目标路径、字节数、SHA-256 和是否改绑路径），再发布外部 `.GAI` 文件，最后确认提交。重启加载时仅在磁盘文件内容与版本完全匹配时确认保存；存在未确认保存时拒绝降级。
- **显式切换、中断恢复与降级保护**。[迁移工具](../../scripts/migrate-project-catalog.cjs)新增 `enable`、`disable`、`resume` 命令（见[迁移服务](../../src/main/project-catalog-migration.js)）。启用 SQLite 后记录旧 `projects.json` 指针与 `recent-projects.json` 摘要，旧客户端改写或数据库缺失时直接阻断写入，不会静默重建空库；切换中断后可通过 `resume` 恢复。
- **联合聊天、分析与工作区**。[工作区项目服务](../../src/main/workspace-projects.js)、[项目引用提取](../../src/main/project-references.js)、[聊天主进程 IPC](../../src/main/ipc-workspace-chat.js)、[工作区聊天宿主](../../src/renderer/modules/WorkspaceChatHost.js)与[项目选择器](../../src/renderer/modules/chat/services/WorkspaceProjectPicker.js)统一读取活跃目录并汇总项目关联的聊天会话与分析运行计数，不将聊天正文或完整路径泄露进目录索引。
- **验证覆盖**。[仓储集成测试](../../test/unit/project-repository.test.js)与[持久化测试](../../test/unit/project-manager-persistence.test.js)覆盖切换与降级、另存中断恢复、跨模块关联同步、旧客户端冲突、中断切换恢复与独占创建；[复现脚本](project-probe.cjs)在 Electron 43.8.7 下通过独立进程并发写 SQLite、写完 `.GAI` 后 `SIGKILL` 重启恢复及无损降级回 JSON 的实测。

```sh
node scripts/migrate-project-catalog.cjs enable "/path/to/userData"
node scripts/migrate-project-catalog.cjs resume "/path/to/userData"
node scripts/migrate-project-catalog.cjs disable "/path/to/userData"
```

## 第四轮实现进度

[离线迁移工具](../../scripts/migrate-project-catalog.cjs)将目录副本写入独立的 workspace.sqlite。应用仍使用原 JSON 文件，启动时不会迁移或切换数据源。已有的 index-v1.sqlite 仍只负责查询缓存，不能用于恢复项目。

### 演练步骤

关闭所有应用实例。使用安装好项目依赖且支持 `node:sqlite` 的运行时，指定一个包含 projects.json 的目录和一个尚不存在的输出目录。输出包含路径和草稿，选用个人可控的本地位置。命令不打开外部项目文件，不扫描数据文件夹。

```sh
node scripts/migrate-project-catalog.cjs import "/path/to/userData" "/path/to/rehearsal"
node scripts/migrate-project-catalog.cjs export "/path/to/rehearsal" "/path/to/new-export"
```

1. [迁移服务](../../src/main/project-catalog-migration.js)把 projects.json 和存在的 recent-projects.json 原样复制到 original/，再用原目录读取逻辑合并有效的最近访问列表。重复或不再登记的访问记录按原逻辑清理，完整输入仍留在副本中。
2. [目录库](../../src/main/project-catalog-sqlite.js)在事务中写入项目、版本、按原顺序排列的成员和最近访问列表。草稿视图只展示当前有效版本。遇到项目 ID 不一致、成员结构异常或仍有待确认的项目保存时终止。先处理原目录的问题，再用新目录重试。
3. 导出时检查数据库完整性、外键和当前项目内容摘要，重置 catalogGeneration，防止旧的最近访问覆盖文件覆盖新顺序。初次导出的 rollback/projects.json 用旧读取逻辑回读，逐项比对完整目录和项目摘要，并再次检查源文件内容。成功后才写入 verified.json，记录当次输入摘要和数量。该报告仅证明当次演练结果，不能证明当前源文件仍与副本一致。
4. 第二条命令可单独导出库中最新的有效项目、草稿和最近访问顺序。JSON 无法承载库内的全部历史版本和已移除项目，保留数据库和原始副本。两条命令都拒绝覆盖现有目录。

### 写入边界

- 目录库接口支持创建、保存、移除和恢复。保存检查版本并追加新版本，保留旧成员记录。移除后保留 ID 和最后一个版本，不能通过创建或普通保存复活。显式恢复会推进版本，使移除前的旧窗口无法覆盖恢复结果。当前每次保存都复制该项目完整成员列表，尚无历史清理策略。
- [回归测试](../../test/unit/project-catalog-migration.test.js)覆盖旧访问列表残留、同名项目、未知字段、失效成员、事务回滚、版本冲突和移除后的恢复。离线迁移不核实外部文件是否在线或与目录一致，未切换项目管理器的 IPC，也未解决新旧客户端并发写入和外部项目文件发布协议。

## 第三轮实现进度

- **可重建的磁盘索引**。工作线程按需打开用户数据目录下的 `workspace-storage/index-v1.sqlite`，保存项目引用、分析历史列表摘要、项目关联和源文件标识。空闲 60 秒后释放线程，下一次打开可复用磁盘记录。项目路径仍从原目录读取并单独授权。分析摘要可能含用户数据，数据库没有额外加密。删除或淘汰分析记录后后台请求刷新，若刷新失败或应用退出，旧摘要可能保留到下一次成功刷新。项目摘要在下次查询时刷新。
- **版本与回退**。[数据库初始化](../../src/main/workspace-index-db.js)检查应用标识、版本和 SQLite 结构完整性。摘要格式或表结构不兼容时应同时提升文件名版本和 user_version，由 JSON 重建，保留旧库供旧客户端使用。现有 JSON 写入协议保持不变。遇到未知版本、损坏、锁超时或运行环境缺少 SQLite 时回到 JSON 查询。要重建索引，先退出所有实例，单独移走 index-v1.sqlite 和同名日志文件，保留备份文件。不要移走整个 workspace-storage 目录。
- **项目目录备份**。更新非空目录的项目记录前，在目录锁内合并最近访问列表，将快照写入临时文件，同步后替换 `workspace-storage/projects.previous.json`。备份失败会中止本次修改。只保留一次写入前的状态，可能包含已移除项目、路径和未发布草稿。仅切换项目和自动确认中断保存不会轮换备份。此备份不包含外部文件内容、分析归档或项目文件的历史版本。摘要校验用于发现意外损坏，无法证明来源。
- **离线恢复**。退出所有实例，运行下列命令导出到尚不存在的文件。核对项目、草稿和路径后，先另存当前 projects.json，再用导出文件替换该清单。导出会重置目录代次，避免旧的最近访问列表覆盖恢复结果。恢复不会回写外部项目文件。

```sh
node scripts/export-previous-catalog.cjs "/path/to/userData" "/path/to/recovered-projects.json"
```

## 第二轮实现进度

- **保存中断恢复**。已登记项目直接保存时，[目录服务](../../src/main/project-catalog.js)先原子写入草稿、草稿版本、目标内容摘要和字节数，成功后才发布项目文件并清理待确认状态。代价是正常直接保存要替换两次全局清单。新建、另存和导出的流程尚未覆盖。
- **重新打开**。项目管理器读取清单时在锁内核对草稿版本，并通过[文件权限检查](../../src/main/project-ipc.js)读取目标。完全匹配才标记已保存，不自动重写项目文件。未授权、文件离线、内容发生变化时保留草稿，手动打开同 ID 项目也不能直接覆盖待保存内容。这里保护的是本应用的保存流程，外部程序仍可能独立修改文件。
- **查询接入**。[工作区读取服务](../../src/main/workspace-read-index.js)按需启动[后台线程](../../src/main/workspace-read-worker.js)。比较历史摘要用内存 SQLite 按项目和会话过滤，项目选择器使用同线程缓存的无路径摘要。每次查询检查源文件标识、大小和变更时间。空闲 60 秒释放索引，失败或超时回到原读路径。详情、导出和内容校验仍读归档文件。没有持久化新的聊天正文、授予路径访问权或迁移原数据。
- **故障测试**。[复现脚本](project-probe.cjs)在临时目录写完项目文件后强制终止独立子进程，并立即重新加载，验证残留锁过期后清单得到确认。另有[目录测试](../../test/unit/project-catalog.test.js)和[读取索引测试](../../test/unit/workspace-read-index.test.js)覆盖草稿写入失败、同长度内容变化、无权限、跨实例替换、索引重建及回退。
- **耗时边界**。[新一轮样本](worker-sample.json)来自[同一组合成负载](reproduce.cjs)。以 49.2 MB 的归档为例，首次启动线程并构建索引的一次观测为 27.953 ms，热查询 30 次的 P95 为 0.101 ms，原文件路径的热查询 P95 为 21.163 ms。首次启动伴随额外开销，原文件变化也需重新构建。该实验包含工作线程往返，不含界面绘制、渲染器 IPC 或安装包启动。首查只有一个样本，不能据此承诺延迟。

## 第一轮实现进度

- 应用仍以 projects.json 登记项目。[目录服务](../../src/main/project-catalog.js)使用跨进程文件锁和每条记录的内容摘要校验局部更新。最近访问写入 recent-projects.json，主清单下次写入时合并并轮换代次。切换项目仍需读取目录以确认成员存在，但不会重写项目正文。旧客户端不读取最近访问覆盖文件，避免与旧客户端同时编辑。
- 已登记项目的常规直接保存先校验记录版本，在同一把锁内顺序发布项目文件和目录。文件发布失败保留带未保存标志的草稿，目录写入失败会报告部分成功。该锁不能阻止外部编辑器写入，也不能保证进程在两次替换间退出时自动恢复。新建和另存仍沿用原有文件操作流程。
- 复制导入和外部引用通过 locationKind 区分。移动项目后，打开时修正明确的内部文件和旧根目录加相对路径能精确匹配的旧扫描记录。仅有绝对路径且来源不明的旧成员不自动更改。已产生的重复条目不自动删除。
- [SQLite 试点](../../src/main/project-catalog-sqlite.js)只由验证脚本调用。独立 Worker 对临时库执行导入、访问排序、版本化保存、草稿标识、关联查询与导出。未接入应用正式写入路径，尚未实现发布日志、自动恢复或生产库迁移。
- 以下两项场景和写入规模是改动前的基线。运行本页命令会验证修复结果，并额外启动三个独立进程测试同一版本的竞争写入和无关项目的更新。目录移动后脚本要求只有一条成员记录。SQLite 校验还包括无效导入回滚、跨连接冲突、版本过滤、去重与反向导出。

## 一、决策变化

**把项目登记、最近访问和草稿保护提前到第一阶段。** 先解决“选择 B 不应改写 A”与“移动项目后仍能认出同一份文件”。分析归档继续作为查询试点，聊天正文延后。当前全局列表会影响项目树、启动菜单、聊天选择器和后台加载，错误会沿多条路径传播，优先级高于减少一次历史列表查询的耗时。

建议保留两种独立能力。用户把一个项目文件夹拷到新机器后，授权并打开项目文件就应能恢复项目结构和内部文件关系。用户在原机器重新启动时，即使某个项目位于离线磁盘，也应能看到项目名称、最后可用状态、本机草稿和与它关联的历史。前一种能力靠可移植的项目文件，后一种靠本机目录表和独立历史归档。

**先批准试验，暂不切换生产数据。** SQLite 最值得试的地方是让多个进程按项目更新、检查版本、维护独立的最近访问顺序。若仍把全部项目装进一个 JSON 字段，每次选择项目都覆盖它，即使写入事务完全成功，覆盖问题依然存在。

## 二、两个可复现的场景

[复现脚本](project-probe.cjs)以两个独立 VM 上下文加载实际的项目管理器、持久化服务和主进程 IPC 处理函数。二者看到同一个临时 userData。使用 jsdom 进行 XML 读写，替换了窗口绘制、菜单和 Electron 通信。文件落盘、重新打开、目录扫描和工作区查询使用仓库实现。所有输入均为临时合成数据。这里验证了可触发问题的操作顺序，未启动两个真实安装包进程或估计发生概率。

### 场景 1　另一个窗口仅选择项目，已保存的改动从清单消失

1. 两个管理器都加载 a、b、c。第一个把 a 改名为 renamed，并从项目列表移除 c，等待所有保存返回成功。
2. 调用工作区项目列表，得到 b、renamed。第二个管理器随后只选择 b。
3. 工作区列表变回 a、b、c。磁盘上的 Project.GAI 仍然叫 renamed。旧名称重新出现，已经移除的 c 也再次出现。实验没有删除或损坏任何原始数据文件。

[选择项目](../../src/renderer/modules/ProjectManagerWindow.js#L570)会更新最近访问并调用 [saveProjects](../../src/renderer/modules/ProjectPersistenceService.js#L74)，后者提交完整 Map。[主进程](../../src/main/project-ipc.js#L648)按文件名排队、原子替换，但没有校验发送者的基础版本。当前窗口的 WeakMap 编辑版本用于保护保存期间的本地编辑。另一个进程有自己的状态。[在新窗口打开](../../src/main/project-ipc.js#L189)确实可以启动独立进程。按顺序写入两个有效快照就足以触发问题，无需两个写操作同时落盘。

脚本同时用两个 SQLite 连接做了小范围对照。最近访问单独写表，改名使用条件更新，已移除项目拒绝访问更新。最终仍为 b、renamed，旧版本改名影响 0 行。**关键变化是缩小写入范围和检查版本。** 串行执行同一协议的文件方案也能做到，需要额外实现跨进程协调。

### 场景 2　项目整体移动后，一个内部文件在清单里出现两次

1. 项目文件记录同时包含相对路径 `one.fa` 和绝对路径 `original/one.fa`。将整个目录移动到 `moved`，旧目录不再存在。
2. 重新打开新位置的 Project.GAI。项目根目录已更新，但[项目管理器](../../src/renderer/modules/ProjectManagerWindow.js#L1385)和[工作区](../../src/main/workspace-projects.js#L8)都优先取旧绝对路径。
3. [自动扫描](../../src/renderer/modules/ProjectManagerWindow.js#L2044)把新位置识别成新增文件。最终磁盘只有一份数据，项目管理器和工作区返回新旧两条路径，保存后的 Project.GAI 中也有两条文件记录。

这会影响文件计数、后台加载候选和项目聊天的默认选择。如果原目录仍存在，还需测试误选旧副本的风险。数据库无法自行判定这是移动、复制还是有意引用外部文件，必须先确定成员身份与定位规则。

### 写入规模

仅调用选择项目，每个项目含 100 条合成文件描述。1、10、100 个项目时，重写后的 projects.json 分别为 21,147、208,296、2,080,029 字节。这里测的是完整清单的逻辑字节，未测耗时或物理写入量。首要验收条件是切换项目不再提交任何文件成员、草稿或其他项目正文。

在依赖已安装的仓库根目录复现，使用 Electron 43.8.7 的 Node 模式运行。

```sh
ELECTRON_RUN_AS_NODE=1 "$(node -p "require('electron')")" reports/storage-planning/project-probe.cjs
```

## 三、哪些数据归谁管理

今天的 projects.json 兼有登记簿、最近访问、完整项目副本、未落盘草稿等职责。[复制和从备份恢复](../../src/renderer/modules/ProjectManagerWindow.js#L2852)会换新 ID，并解除与原项目文件的绑定。部分项目只存在全局列表中。**迁移时删除旧列表并扫描所有 Project.GAI 会漏掉这类项目。**

| 数据                                                      | 建议的权威来源                              | 丢失或离线时的处理                                                     |
| --------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------- |
| 已保存项目的 ID、名称、逻辑文件夹、成员、标签和可移植设置 | Project.GAI，兼容旧 XML、JSON 和 genomeproj | 读取并验证后重建本地投影。外部更改有冲突时不直接回写。                 |
| 本机已登记项目、最近访问顺序、移除状态、当前文件位置      | 用户级 SQLite 目录表                        | 必须备份。重新发现项目文件不能推断全部本机选择。                       |
| 首次保存前的项目、复制或恢复的项目、未提交编辑            | 独立的持久草稿，记录基础版本与编辑版本      | 不可重建。仅在对应编辑版本全部保存并验证后清理。                       |
| 最近一次已验证的文件列表和统计                            | 可重建的本机投影                            | 离线时只读并显示上次验证时间，拒绝用旧路径直接执行。                   |
| 当前选中、展开节点、搜索、工具调用目标                    | 对应窗口或工作区                            | 不随文档在所有窗口同步。下载目标由发起窗口明确传递，切换后复核。       |
| 会话关联、比较归档和执行时输入                            | 各自的历史存储                              | 保留项目快照引用。取消关联或移除项目不级联删除历史。沿用各自保留上限。 |
| 原始文件、伴随文件、研究证据与凭据                        | 沿用现有文件及凭据存储                      | 项目登记不授予文件权限，导入项目不自动导入权限、聊天或密钥。           |

不要把数据库放进每个项目文件夹。一个会话可以关联多个项目，一次比较也可能跨项目。可移动磁盘离线时，本机仍需找回草稿。若未来需要可携带的历史，单独提供有范围选择、清单和内容校验的导出包。现有[备份](../../src/renderer/modules/ProjectManagerWindow.js#L2819)序列化项目对象，归档会先备份再从列表移除，并不打包原始数据、外部引用及全部聊天。界面应明确区分“备份项目描述”和“完整交接包”。

## 四、最小数据模型

表名是设计建议，与原规划的分析归档表共用本机库。先实现前四项，后续表随查询需求增加。业务层使用项目 ID，路径只用于定位。

| 表或关系                                         | 关键字段与约束                                                                                  | 生命周期                                                                       |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `project_catalog`                                | `project_id` 主键，当前项目文件位置、数据根、名称快照、`revision`、最近验证的文件摘要、登记状态 | 内容变化按版本更新。移除保留最小版本标记，禁止旧快照复活。                     |
| `project_recent`                                 | 项目 ID 唯一，单调访问序号                                                                      | 仅访问时原子调整并保留前 10 项。清空最近列表不会移除项目。                     |
| `project_drafts`                                 | 草稿 ID、项目 ID、基础版本和摘要、编辑版本、完整快照                                            | 允许并行草稿。冲突时保留两份。后台不得用旧窗口的草稿覆盖已保存项目。           |
| `project_operations`                             | 操作 ID、目标项目、预期版本、目标文件、旧摘要、待发布摘要、状态                                 | 记录保存、另存、复制等未完成操作。限制敏感路径留存，完成后按策略清除。         |
| `project_entries`                                | 主键为项目 ID 和成员 ID，另存定位方式、路径、逻辑文件夹、显示名、验证状态                       | 成员属于项目，同一源文件可属于多个项目。重建时保留成员 ID、顺序和标签。        |
| `source_versions`                                | 来源 ID、内容摘要、验证时间                                                                     | 版本须来自授权后的实际读取。未验证与已缺失要区分，不为打开列表而全盘计算摘要。 |
| `session_projects`、`run_projects`、`run_inputs` | 分别按项目和会话、项目和报告、输入来源和版本索引                                                | 当前关联、执行时归属、实际使用的输入分别记录。原报告正文与校验保持不变。       |

### 文件定位与项目身份

- **内部成员**用项目根加规范化相对路径。重新定位前检查合法目录边界和实际路径，再检查授权。绝对路径只作上次定位提示。**外部引用**保留外部位置，缺失时请求重新定位，不能按同名文件替换。
- 现有[导入](../../src/renderer/modules/ProjectManagerWindow.js#L1061)的复制与引用最终都可记录绝对路径，[XML](../../src/renderer/modules/ProjectXMLHandler.js#L107)允许同时存放两个路径字段。旧记录没有足够证据时标成待确认，暂停该成员的自动新增和回写。新记录应明确保存定位方式并验证 XML 和旧格式往返。逻辑文件夹重命名不触发物理搬移。
- 同一项目内保持成员 ID。不同项目的同一文件可共享已验证的来源版本，保留各自的成员与标签。文件移动会改变基于路径的 [genomeId](../../src/main/genome-source.js#L17)，历史输入仍保存原始身份。仅在重新验证并明确绑定后提供“此成员以前的位置”，不能重写旧报告或扩大工具范围。
- 另存为继续沿用当前 ID 并更新保存位置，不能假定同时复制了数据文件夹。复制与从备份恢复使用新 ID，允许记录来源项目，默认不继承聊天。若打开同 ID 的另一路径且旧文件也存在，提示选择重新定位、作为新副本或只读预览。不能直接覆盖现有登记或静默合并。

## 五、提交与恢复协议

建议引入主进程 `ProjectCatalogService`，通过现有 preload 暴露有明确类型的业务方法。渲染器保留交互和编辑草稿，项目内容、最近使用记录与目录扫描分开提交。禁止提供可任意覆盖全局清单的旧写入口与新写入口并存。

1. **选择项目**仅触发 `touchRecent(projectId)`。先核验项目仍登记，随后在同一事务内更新访问次序、裁剪前十并取回结果。接收方用返回的最新项目状态刷新，其他窗口在收到变更或重新聚焦时按版本重读。当前选择归窗口所有。
2. **保存内容**提交项目 ID、基础版本、对应文件摘要、编辑版本和操作 ID。先持久保存草稿。短事务内比较版本并登记待办，限制一个项目或同一个规范化目标同时只有一个发布者。版本过期返回冲突，不能等写完项目文件才检查。保留现有打开新进程的工作流，跨进程依赖共享的版本与待办约束。
3. **发布文件**复用现有授权、临时文件、同步和同目录原子替换。另存保持相应的用户确认或独占创建语义。写入前复核旧摘要，写后读取目标校验。文件操作在数据库事务外执行。对不参与协议的外部编辑器，摘要检查与替换之间仍有竞争窗口，保留旧版快照并允许冲突恢复。
4. **确认完成**再以短事务更新已验证投影、版本和操作状态。仅清理完全匹配的草稿。工作区、菜单和管理器读取同一版本，通知失败可重新查询。若项目文件成功、目录表更新失败，显示“文件已保存，登记待恢复”，不盲目重写文件。
5. **中断恢复**按操作记录核对实际文件。等于待发布摘要则补做登记，等于旧摘要则保留草稿、重试前重新验权。两者都不匹配时保留现场并报告冲突。目标离线或权限不足时挂起，不能当作删除。跨文件与 SQL 的操作不能由一条数据库事务保证。

若短期保留 JSON，第一步也应移出最近访问记录，对项目更新增加跨进程互斥、锁内重读、基础版本校验和局部合并。不能只新增一个进程内队列。若只实现上述两项即可满足实际负载，允许停止扩库。

## 六、贯通项目、聊天与分析

**建议用一个项目详情页验证收益。** 打开项目后先显示已保存版本、未保存草稿、缺失或待确认的文件、关联聊天及最近报告。选择某个文件时区分“归属于本项目的报告”和“实际使用这个文件版本的报告”。选择报告可查看当时输入与当前状态的差异，不触发自动重跑。用户应能在源文件离线、会话删除时继续阅读尚未被清理的归档。

- [项目选择器](../../src/renderer/modules/chat/services/WorkspaceProjectPicker.js)允许同一会话链接多个项目。链接和解除只影响组织关系。新建项目会话沿用唯一匹配的已打开标签，切换项目不改变已有会话或执行中请求的目标。
- [比较命令](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L363)从会话配置取得项目 ID，实际输入来自选中的窗口和比较结果。假设聊天关联 A、B，但只使用了 A 的一个文件和临时文件 X，B 的项目历史可以展示这份报告，却不能声称使用过 B 的数据。执行时保存项目归属快照。只有输入来源和版本匹配时才显示“使用此版本”。若需证明执行时的成员关系，还应保存当时的成员 ID 和项目版本，不能从今天的清单反推。
- [后台加载](../../src/main/ipc-workspace-chat.js#L440)逐项验证文件权限。[最近项目菜单](../../src/main/menu-builder.js#L105)、[工作区清单](../../src/main/workspace-projects.js)、项目管理器和下载目标应共享同一个目录服务。聊天列表只接收项目引用和必要的来源标识，不接收完整路径与草稿。应用内 [manage_project](../../src/main/project-manager-dispatch.js) 继续等待真实操作完成，超时后按操作 ID 核实结果。
- 移除项目只解除本机登记和最近访问，保留独立历史。归档先验证备份成功再移除，草稿未处理时不得隐式丢弃。重新登记需要显式打开项目。清除历史、物理删除文件和移除项目各自保留独立确认与权限。

## 七、迁移与验收顺序

以下是新的首轮估算，替代原规划首轮的 5–8 人日，不在原估算上叠加。按一位熟悉项目的工程师估算，正式发布、完整交接包、聊天正文迁移另估。

| 顺序          | 交付                                                                                               |     预算 | 放行条件                                                                                 |
| ------------- | -------------------------------------------------------------------------------------------------- | -------: | ---------------------------------------------------------------------------------------- |
| P0 业务规则   | 将两项复现实验转成产品回归测试，定义按项目提交、最近访问和文件定位的接口，明确离线、复制和冲突行为 | 2–3 人日 | 文件移动后只有一条文件记录，外部引用不被误改。选择另一项目不覆盖名称或复活已移除项。     |
| P1 目录表试点 | 在临时库实现目录表、最近访问、草稿、待办。旧数据只读导入。用两个进程模拟写入、退出及重启。         | 3–5 人日 | 同项目旧版本明确冲突，不同项目更新互不影响，未保存项目可恢复，过期扫描结果不发布。       |
| P2 联合查询   | 试接菜单、项目聊天选择器与比较归档摘要，验证一个跨项目查询和反向导出                               | 2–4 人日 | 同名项目、移动、离线、会话解除、多项目报告均可区分。归档不可越权打开文件，原格式可恢复。 |

**建议首轮投入 7–12 人日。** 若只能先做一项，就先把项目选择从全量保存中分离，并加上两份旧快照交错写入的测试。此项不依赖数据库选型。

### 上线前的硬条件

- 盘点旧清单每条记录，分为已保存且一致、草稿或无落盘文件、文件离线、同 ID 不同位置、外部已修改、结构损坏。保留原始快照、未知字段与旧保存路径。先比对可移植字段与成员，忽略 XML 保存时间和窗口状态。不能按最新时间直接覆盖冲突。
- 在试验阶段只导入副本，旧清单仍是正式来源。正式切换前排空所有实例，停用旧写入，核对全局清单摘要和项目版本，原子发布切换标记。旧客户端不会识别新协议，未解决同时运行或降级分叉前不发布。回退必须从最新库导出完整清单、草稿和访问顺序并用旧实现回读，无法无损回退时保全两个版本。
- 新增自动化场景覆盖双进程编辑、菜单更新、同 ID 另存、源位置仍存在的复制、外部引用、移动后重新扫描、目录离线恢复、保存后登记失败、崩溃后补登记、清单损坏、归档失败和未授权文件。加测 macOS、Windows、Linux 的路径和打包行为。
- 性能验收先看操作涉及的数据量。切换项目应不写项目正文，打开聊天选择器不读取全部项目文件元数据。目录递归遍历和[文件关系计算](../../src/renderer/modules/ProjectManagerWindow.js#L1474)单独计时，当前逐文件构造全量名称集合的开销不会因采用 SQLite 自动消失。
