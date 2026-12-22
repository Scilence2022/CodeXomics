# 工具弹窗与自动化等待审计

基线 `c2c207a8`。见[逐项清单](inventory.md)和[离线复现脚本](probes.cjs)。下文审计表记录改动前的行为，行号对应基线。

## 改进后的行为

- [工具分发入口](../../src/renderer/modules/chat/services/ToolExecutionService.js) 根据运行时来源和当前请求判断是否允许交互。缺参数返回 `INPUT_REQUIRED`，需人工决定时可返回 `APPROVAL_REQUIRED`。这些结果表示操作没有执行，不会在后台自动重试。已有的基准拦截和外部审核身份检查仍然生效。
- 本地 ChatBox 可明确请求 `showFileDialog: true`。打开选择器只表示等待选择。无人值守调用应传入路径。常规导出应指定文件名或 `auto_save`，质粒图导出应传入与格式匹配的 `filePath`。大文件需要在界面手动打开，超大质粒记录需要手动打开地图。
- [交互确认](../../src/renderer/modules/core/NotificationService.js) 最长等待 30 秒。取消、超时或缺少可信点击时不批准。超时后需重新发起操作。手动菜单、用户主动打开的系统文件选择器和第三方插件不在此限。
- 重新运行离线探针时三条路径均无 alert。缺染色体返回 `CHROMOSOME_REQUIRED` 和空结果，模拟网络失败保留原始错误。另见[交互回归测试](../../test/unit/tool-dialog-policy.test.js)。

## 范围与可信度

从 ToolRegistryService 默认快照（243）、BuiltInToolsIntegration（208）、ToolsIntegrator.allTools（147）取并集，共 251 个名称，包含别名。按 CliControlServer.getCatalog 的过滤条件标记 CLI（178）。这些是代码中的候选项，运行时还受模式、权限和配置限制。未加载用户插件。搜索 renderer、主进程及 MCP 的原生提示、文件选择、模态框、审批和通知回退，再从命中处向上追踪工具入口。未逐一运行 Electron、外部服务、第三方插件或破坏性操作。清单中的“未定位”不能证明所有动态分支都无弹窗。

从仓库根目录运行 `node reports/tool-dialog-audit/probes.cjs`。脚本用空的染色体选择器、预置的历史结果、模拟网络失败和记录消息的 alert 调用真实方法。三条路径均记录到 alert。快速建库探针直接调用管理器，绕过了工具预检。网络失败探针从最后一次尝试开始，无真实请求。

## 先处理会阻塞的错误

| 入口 | 触发条件及影响 | 建议 |
|---|---|---|
| search_features、open_new_view 传 geneName、find_pathway_genes 的搜索分支 | [performSearch](../../src/renderer/modules/NavigationManager.js#L1184) 读 DOM 选择值。未选、未加载或对应序列不存在时 alert 后返回。[调用方](../../src/renderer/modules/chat/services/FeatureSearchService.js#L11) 随后读取共享结果。探针查询 new 得到 previous，count 为 1。空查询还可能读取搜索框旧值。 | 先验证本次查询和目标，失败直接返回错误。搜索结果通过本次调用返回。空匹配才返回 count 0。按名称开视图时禁止使用旧命中。 |
| blast_search、在线及其复用路径 | [NCBI 最终失败](../../src/renderer/modules/BlastManager.js#L2844) 先通知再返回 isError。[通知函数](../../src/renderer/modules/BlastManager.js#L2404) 只找 app.uiManager.showNotification，缺失时 error 走 alert。实际 [app.showNotification](../../src/renderer/renderer-modular.js#L3971) 可用也会漏掉。探针已复现。 | 服务直接返回失败，手动界面统一用已有非阻塞通知，通知不可用只记录日志。 |
| BLAST 当前基因组快速建库 | [工具入口](../../src/renderer/modules/BlastFunctionTools.js#L1235) 在无数据时先抛错。[管理器](../../src/renderer/modules/BlastManager.js#L1475) 在数据为空或建库异常时走错误通知。仅未选中但已有序列时可取首个名称。手动建库表单未选 genome 也会报错。 | 区分缺数据与缺选择，返回可操作原因。避免把界面提示当作工具结果。 |
| open_protein_viewer | [新窗口被拦截](../../src/renderer/modules/ProteinStructureViewer.js#L382) 时先 alert 再返回 false。无 WebGL 则展示说明框。 | 直接返回具体失败原因，界面显示内联说明。 |
| open_benchmark、start_benchmark | [界面初始化失败](../../src/renderer/modules/BenchmarkUI.js#L184)、[未选套件或用例](../../src/renderer/modules/BenchmarkUI.js#L1892)、运行异常均可 alert。启动后后台异常可能发生在启动工具已返回之后。 | 启动前验证，启动后写入运行状态并通知。 |

未找到“普通 BLAST 直接因未选染色体弹出 Please select a chromosome first”的证据。该文本只有导航定位和搜索两处。直接传序列的在线搜索无需染色体。[按区域查询](../../src/renderer/modules/BlastFunctionTools.js#L295) 缺参数会抛错，[使用可见区域](../../src/renderer/modules/BlastManager.js#L2530) 缺目标是 warning。要确定用户现场的调用顺序，需要记录工具名、窗口、错误码和弹窗来源，不记录序列或文件正文。

## 输入、系统对话框与跨工具影响

| 入口 | 条件 | 建议 |
|---|---|---|
| 六个 load_*、create_genome_tab | [加载服务](../../src/renderer/modules/chat/services/FileOperationService.js#L82) 缺路径或请求 showFileDialog 时可打开选择器并返回 dialog_opened，文件尚未加载。新标签无路径且未要求选择时创建空白页。基准模式有路径限制。 | 自动调用缺路径立即返回所需字段。明确要求选择时区分等待、取消和已加载，依赖任务只在加载完成后继续。 |
| 经 FileManager.loadFile 的文件导入 | [大文件确认](../../src/renderer/modules/FileManager.js#L719) 超过 reads.streamingThreshold（默认 50 MB），非 SAM/BAM 且未 gzip。reportErrors:false 只抑制失败 alert。 | 超限返回大小、阈值与待确认状态。保留用户选择权。 |
| blast_create_database | [显式输出目录需授权](../../src/renderer/modules/BlastFunctionTools.js#L353) 且自动批准失败时可能选目录。[无人值守标志](../../src/renderer/modules/BlastManager.js#L579) 只处理此分支，基准框架设置该标志。 | 无交互入口拒绝未授权目录，给出可用目录提示。 |
| 常规序列及注释导出、export_data 的文件写入 | [无目标且未自动保存](../../src/renderer/modules/chat/services/FileOperationService.js#L272) 时等待保存框。基准模式会拒绝。手动 ExportManager 菜单里的 12 个 alert 不能直接算到这些工具。 | 需要已授权目的地，保留取消结果，不自动覆盖。 |
| capture_snapshot、export_plasmid_map | [截图](../../src/renderer/modules/chat/services/ChatExportService.js#L205) 通常默认自动保存。要求写文件却无路径且关闭自动保存时主进程可弹框。[质粒图](../../src/renderer/modules/PlasmidView.js#L4521) 在 Electron 保存分支等待选择。 | 允许已授权路径或仅返回图像数据。 |
| set_display_mode、恢复或刷新已打开的质粒视图 | [记录超过 100000 bp](../../src/renderer/modules/PlasmidView.js#L1007)，当前视图未确认相同序列对象、染色体和长度时询问。可能由其他工具触发重绘。 | 自动调用保留原视图并返回原因，手动用内联确认。 |

## 必须保留的决策

- [execute_actions](../../src/renderer/modules/ActionManager.js#L1682) 执行前等待编辑审批，即使自动保存也需要。未解析保存路径时还会等待保存框。[clear_actions](../../src/renderer/modules/actions/ActionCommands.js#L698) 默认确认，forced 为真时跳过。不要自动填入强制参数。
- [close_genome_tab](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L2) 有效目标且通过范围检查后提示丢失未保存内容，基准模式拒绝。
- [manage_project](../../src/renderer/modules/ProjectManagerTool.js#L526) 的 preview_file 请求 includeText 且为文本时确认分享最多 4 KiB，open_external 确认外部程序。[归档、删除项目](../../src/renderer/modules/ProjectManagerWindow.js#L2915)、删除文件或文件夹也需确认。删除文件可能触及磁盘，删除文件夹仅移除引用。
- [request_annotation_approval 和 reject_annotation_changeset](../../src/renderer/modules/chat/services/AnnotationChangeSetService.js#L4010) 本地走可信审核界面或 confirm，外部身份验证另有路径。基准执行有专门拦截。保留身份、预览与目标绑定。
- [ChatBox 意图审批](../../src/renderer/modules/chat/services/ToolCallReview.js#L141) 跨工具生效。异步对话框仍会等待决定。run_on_tabs、codexomics_chat 和工作流还会继承子调用的交互风险。打开设置、分析面板、编辑队列等工具完成于展示界面，不代表等待提交。点击结果卡片后才触发的错误框另算。

## 建议实施顺序和验收

1. 优先修复搜索旧结果和错误提示回退。失败沿用 success:false 和 error，增补稳定错误码及所需字段。保持 CLI 现有退出码。不要全局替换 window.alert 或 window.confirm。
2. 从可信调用入口传递是否允许交互，覆盖转发、重试与跨窗口调用。缺输入立即返回，阻止依赖步骤，允许独立步骤继续。模型参数不能授予权限。
3. 必需审批改为可取消、有截止时间的任务卡。无人值守时返回待审批状态并释放当前调用。用户批准后重新核对目标、版本、授权和截止时间。取消、超时或目标改变均不得写入。仅用 Promise 包装 confirm 仍会阻塞。
4. 回归覆盖无选择但有历史结果、网络失败、无路径、大文件、权限拒绝、用户取消、审批过期和多标签并发。自动化测试将原生弹窗和文件选择器设为失败哨兵，检查返回内容与副作用；手动模式另测提示是否可见、审批是否有效。
