# 业务成功条件逐项审计

[范围、信号含义和风险编号](README.md) · 基线 `b404035f`。

## annotation (30)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `apply_annotation_changeset` | YBMC | 已授权的变更实际落地并有审计记录 | [AnnotationService:114](../../src/renderer/modules/chat/services/AnnotationService.js#L114) | 转交或数据 | — |
| `archive_annotation_research` | YBMC | 目标研究已归档且可回读 | [AnnotationResearchWorkflowService:1417](../../src/renderer/modules/chat/services/AnnotationResearchWorkflowService.js#L1417) | T / 抛错 | — |
| `assess_annotation_quality` | YBMC | 指定范围有质量评估与覆盖信息 | [AnnotationService:549](../../src/renderer/modules/chat/services/AnnotationService.js#L549) | T / 抛错 | — |
| `batch_create_annotations` | YBMC | 非空合法批次全部创建，计数与实际一致 | [AnnotationService:1400](../../src/renderer/modules/chat/services/AnnotationService.js#L1400) | T / 抛错 | R2 |
| `bulk_update_annotations` | YBMC | 每项已产生待审提案或确认无变化，不能当成应用 | [AnnotationService:1181](../../src/renderer/modules/chat/services/AnnotationService.js#L1181) | 条件 / 抛错 | R2 |
| `cancel_annotation_research` | YBMC | 目标工作流已确认取消或明确终态 | [AnnotationResearchWorkflowService:1516](../../src/renderer/modules/chat/services/AnnotationResearchWorkflowService.js#L1516) | T / 抛错 | — |
| `create_annotation_changeset` | YBMC | 产生可回读且绑定目标的待审提案 | [AnnotationService:84](../../src/renderer/modules/chat/services/AnnotationService.js#L84) | 转交或数据 | — |
| `delete_annotation` | YBMC | 目标记录已删除，其他目标不受影响 | [AnnotationService:1345](../../src/renderer/modules/chat/services/AnnotationService.js#L1345) | T / 抛错 | — |
| `edit_annotation` | YBMC | 目标字段按编辑约定更新并可回读 | [AnnotationService:1276](../../src/renderer/modules/chat/services/AnnotationService.js#L1276) | T / 抛错 | — |
| `find_intergenic_regions` | YBC | 返回指定范围内的区间集合，允许为空 | [ChatManager:9981](../../src/renderer/modules/ChatManager.js#L9981) | 抛错 | — |
| `get_annotation` | YBMC | 返回唯一对应记录 | [AnnotationService:223](../../src/renderer/modules/chat/services/AnnotationService.js#L223) | T / 抛错 | — |
| `get_annotation_audit` | YBMC | 审计查询完成，空历史合法 | [AnnotationService:122](../../src/renderer/modules/chat/services/AnnotationService.js#L122) | 转交或数据 | — |
| `get_annotation_changeset` | YBMC | 返回同一变更 ID 和状态 | [AnnotationService:88](../../src/renderer/modules/chat/services/AnnotationService.js#L88) | 转交或数据 | — |
| `get_annotation_history` | YBMC | 目标历史可读取，允许为空 | [AnnotationService:1231](../../src/renderer/modules/chat/services/AnnotationService.js#L1231) | T | — |
| `get_annotation_research_workflow` | YBMC | 对应工作流状态可读 | [AnnotationResearchWorkflowService:1266](../../src/renderer/modules/chat/services/AnnotationResearchWorkflowService.js#L1266) | T / 抛错 | — |
| `get_gene_details` | YBC | 返回匹配实体的详情 | [ChatManager:9395](../../src/renderer/modules/ChatManager.js#L9395) | 抛错 | — |
| `get_nearby_features` | YBC | 指定范围检索完成，允许为空 | [ChatManager:9932](../../src/renderer/modules/ChatManager.js#L9932) | 抛错 | — |
| `get_operons` | YBC | 指定范围检索完成，允许为空 | [ChatManager:9562](../../src/renderer/modules/ChatManager.js#L9562) | 抛错 | — |
| `list_annotation_changesets` | YBMC | 过滤和分页生效，允许为空 | [AnnotationService:92](../../src/renderer/modules/chat/services/AnnotationService.js#L92) | 转交或数据 | — |
| `list_annotation_quality_candidates` | YBMC | 候选列表符合筛选范围 | [AnnotationService:569](../../src/renderer/modules/chat/services/AnnotationService.js#L569) | T / 抛错 | — |
| `list_annotation_research_history` | YBMC | 目标研究历史可读 | [AnnotationResearchWorkflowService:497](../../src/renderer/modules/chat/services/AnnotationResearchWorkflowService.js#L497) | T | — |
| `list_annotations` | YBMC | 清单与当前范围一致 | [AnnotationService:127](../../src/renderer/modules/chat/services/AnnotationService.js#L127) | T / 抛错 | — |
| `merge_gene_research_report` | YBMC | 合并结果与已存研究和目标绑定一致 | [AnnotationService:1106](../../src/renderer/modules/chat/services/AnnotationService.js#L1106) | 抛错 | — |
| `reject_annotation_changeset` | YBMC | 目标变更进入拒绝状态 | [AnnotationService:110](../../src/renderer/modules/chat/services/AnnotationService.js#L110) | 转交或数据 | — |
| `request_annotation_approval` | YBMC | 审批请求已受理，未等同批准 | [AnnotationService:106](../../src/renderer/modules/chat/services/AnnotationService.js#L106) | 转交或数据 | — |
| `resolve_annotation_target` | YBMC | 目标无歧义或返回明确待选择状态 | [AnnotationService:76](../../src/renderer/modules/chat/services/AnnotationService.js#L76) | 转交或数据 | — |
| `rollback_annotation_changeset` | YBMC | 回滚结果绑定原变更且可追溯 | [AnnotationService:118](../../src/renderer/modules/chat/services/AnnotationService.js#L118) | 转交或数据 | — |
| `search_annotations` | YBMC | 检索完成，允许为空 | [AnnotationService:262](../../src/renderer/modules/chat/services/AnnotationService.js#L262) | T / 抛错 | — |
| `start_annotation_research` | YBMC | 工作流已登记并可按 ID 查询 | [AnnotationResearchWorkflowService:1010](../../src/renderer/modules/chat/services/AnnotationResearchWorkflowService.js#L1010) | T / 抛错 | — |
| `update_annotation` | YBMC | 已创建待审变更或明确无变化 | [AnnotationService:1060](../../src/renderer/modules/chat/services/AnnotationService.js#L1060) | 抛错 | — |

## benchmark (8)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `export_benchmark_results` | YB | 报告已交付且运行模式正确 | [ChatBenchmarkCommands:320](../../src/renderer/modules/chat/services/ChatBenchmarkCommands.js#L320) | T / F | P5 |
| `get_benchmark_results` | YB | 读取对应运行结果，测试通过率单列 | [ChatBenchmarkCommands:230](../../src/renderer/modules/chat/services/ChatBenchmarkCommands.js#L230) | T / F | — |
| `get_benchmark_status` | YB | 状态与目标运行一致 | [ChatBenchmarkCommands:285](../../src/renderer/modules/chat/services/ChatBenchmarkCommands.js#L285) | T | — |
| `open_benchmark` | YB | 面板可见 | [ChatBenchmarkCommands:16](../../src/renderer/modules/chat/services/ChatBenchmarkCommands.js#L16) | T / F | — |
| `pause_benchmark` | YB | 目标运行进入暂停状态 | [ChatBenchmarkCommands:192](../../src/renderer/modules/chat/services/ChatBenchmarkCommands.js#L192) | T / F | P2 |
| `resume_benchmark` | YB | 目标运行恢复执行 | [ChatBenchmarkCommands:211](../../src/renderer/modules/chat/services/ChatBenchmarkCommands.js#L211) | T / F | P2 |
| `start_benchmark` | YB | 新运行被接受，未等同测试通过 | [ChatBenchmarkCommands:38](../../src/renderer/modules/chat/services/ChatBenchmarkCommands.js#L38) | T / F | R11 |
| `stop_benchmark` | YB | 目标运行已停止或明确正在停止 | [ChatBenchmarkCommands:173](../../src/renderer/modules/chat/services/ChatBenchmarkCommands.js#L173) | T / F | P2 |

## coordination (15)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `assign_task_to_agent` | Y | 指定代理实际完成子任务 | [CoordinatorAgent:290](../../src/renderer/modules/Agents/CoordinatorAgent.js#L290) | T / F / 抛错 | R4 |
| `balance_load` | Y | 返回实际可用的代理 | [CoordinatorAgent:348](../../src/renderer/modules/Agents/CoordinatorAgent.js#L348) | T / F | — |
| `cache_strategy` | Y | 策略操作生效或返回所请求的计划 | [CoordinatorAgent:457](../../src/renderer/modules/Agents/CoordinatorAgent.js#L457) | T / F / 抛错 | — |
| `coordinate_task` | Y | 协调结果满足所需子任务 | [CoordinatorAgent:102](../../src/renderer/modules/Agents/CoordinatorAgent.js#L102) | 转交或数据 | — |
| `create_workflow` | Y | 工作流已登记且依赖有效 | [CoordinatorAgent:167](../../src/renderer/modules/Agents/CoordinatorAgent.js#L167) | T / F / 抛错 | — |
| `decompose_task` | Y | 返回非空可执行子任务 | [CoordinatorAgent:73](../../src/renderer/modules/Agents/CoordinatorAgent.js#L73) | F / 条件 | — |
| `execute_workflow` | Y | 所有必需步骤完成 | [CoordinatorAgent:197](../../src/renderer/modules/Agents/CoordinatorAgent.js#L197) | T / F / 抛错 | R4 |
| `fallback_strategy` | Y | 主任务或某个替代任务实际成功 | [CoordinatorAgent:381](../../src/renderer/modules/Agents/CoordinatorAgent.js#L381) | T / F / 抛错 | R4 |
| `get_agent_status` | Y | 返回存在的代理状态 | [CoordinatorAgent:307](../../src/renderer/modules/Agents/CoordinatorAgent.js#L307) | T / F / 抛错 | — |
| `get_workflow_status` | Y | 返回对应工作流状态，失败状态也可被成功查询 | [CoordinatorAgent:225](../../src/renderer/modules/Agents/CoordinatorAgent.js#L225) | T / F / 抛错 | — |
| `handle_error` | Y | 返回恢复建议，不能声称恢复已执行 | [CoordinatorAgent:354](../../src/renderer/modules/Agents/CoordinatorAgent.js#L354) | T / F | — |
| `integrate_results` | Y | 必需输入均成功且整合完成 | [CoordinatorAgent:115](../../src/renderer/modules/Agents/CoordinatorAgent.js#L115) | F / 条件 / 抛错 | — |
| `optimize_execution` | Y | 返回有效执行计划，区分计划与执行 | [CoordinatorAgent:399](../../src/renderer/modules/Agents/CoordinatorAgent.js#L399) | T / F / 抛错 | — |
| `parallel_execution` | Y | 逐项核对结果并报告部分失败 | [CoordinatorAgent:483](../../src/renderer/modules/Agents/CoordinatorAgent.js#L483) | F / 条件 / 抛错 | R4 |
| `retry_failed_task` | Y | 实际尝试成功且尝试次数准确 | [CoordinatorAgent:361](../../src/renderer/modules/Agents/CoordinatorAgent.js#L361) | T / F / 抛错 | R4 |

## data_management (7)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `blast_detect_sequence_type` | YBC | 返回有效分类或明确未知 | [BlastService:78](../../src/renderer/modules/chat/services/BlastService.js#L78) | 转交或数据 | — |
| `blast_export_results` | YBC | 结果已写入或清楚标记仅触发下载 | [BlastService:74](../../src/renderer/modules/chat/services/BlastService.js#L74) | 转交或数据 | — |
| `blast_filter_results` | YBC | 过滤条件生效，允许空集 | [BlastService:70](../../src/renderer/modules/chat/services/BlastService.js#L70) | 转交或数据 | — |
| `codon_usage_analysis` | YBMC | 输出覆盖请求对象且计数自洽 | [GenomeAnalysisService:253](../../src/renderer/modules/chat/services/GenomeAnalysisService.js#L253) | 抛错 | — |
| `create_annotation` | YBMC | 创建的记录可按标识回读 | [ChatManager:2851](../../src/renderer/modules/ChatManager.js#L2851) | T / 抛错 | — |
| `export_data` | YBMC | 目标格式产物已交付，取消除外 | [ChatManager:3075](../../src/renderer/modules/ChatManager.js#L3075) | 转交或数据 | — |
| `genome_codon_usage_analysis` | YBMC | 统计范围与目标数据集一致 | [GenomeAnalysisService:413](../../src/renderer/modules/chat/services/GenomeAnalysisService.js#L413) | T / 抛错 | — |

## database (13)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `advanced_uniprot_search` | YBMC | 约束筛选生效且响应可解析 | [ProteinService:1744](../../src/renderer/modules/chat/services/ProteinService.js#L1744) | T / F / 抛错 | — |
| `analyze_interpro_domains` | YBMC | 分析任务完成并有可解析结果，提交 ID 只证明受理 | [ProteinService:1111](../../src/renderer/modules/chat/services/ProteinService.js#L1111) | T / F / 抛错 | — |
| `blast_create_database` | YBC | 目标库已创建并可列出 | [BlastService:37](../../src/renderer/modules/chat/services/BlastService.js#L37) | 转交或数据 | — |
| `blast_create_db_from_genome` | YBC | 目标来源对应的库已可用 | [BlastService:52](../../src/renderer/modules/chat/services/BlastService.js#L52) | 转交或数据 | — |
| `blast_create_protein_db_from_genome` | YBC | 目标蛋白库已可用 | [BlastService:56](../../src/renderer/modules/chat/services/BlastService.js#L56) | 转交或数据 | — |
| `blast_create_quick_db_for_current_genome` | YBC | 当前上下文的临时库已就绪 | [BlastService:60](../../src/renderer/modules/chat/services/BlastService.js#L60) | 转交或数据 | — |
| `blast_delete_database` | YBC | 目标库已移除 | [BlastService:48](../../src/renderer/modules/chat/services/BlastService.js#L48) | 转交或数据 | — |
| `blast_list_databases` | YBC | 返回可读数据库清单 | [BlastService:41](../../src/renderer/modules/chat/services/BlastService.js#L41) | 转交或数据 | — |
| `blast_validate_database` | YBC | 校验已执行，库是否有效单列 | [BlastService:64](../../src/renderer/modules/chat/services/BlastService.js#L64) | 转交或数据 | — |
| `get_interpro_entry_details` | YBMC | 返回匹配编号的详情 | [ProteinService:1846](../../src/renderer/modules/chat/services/ProteinService.js#L1846) | T / F / 抛错 | — |
| `get_uniprot_entry` | YBMC | 记录与请求 accession 相符 | [ChatManager:6302](../../src/renderer/modules/ChatManager.js#L6302) | T / F / 抛错 | — |
| `search_interpro_entry` | YBMC | 检索完成，空集与网络失败分开 | [ProteinService:1801](../../src/renderer/modules/chat/services/ProteinService.js#L1801) | T / F / 抛错 | — |
| `search_uniprot_database` | YBMC | 检索完成，零命中合法 | [ProteinService:1645](../../src/renderer/modules/chat/services/ProteinService.js#L1645) | T / F / 抛错 | — |

## external_apis (17)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `alphafold_get_structure` | Y | 返回目标记录的可读结构 | [ExternalAgent:335](../../src/renderer/modules/Agents/ExternalAgent.js#L335) | T / F / 抛错 | — |
| `alphafold_search` | Y | 查询完成，允许空集 | [ExternalAgent:291](../../src/renderer/modules/Agents/ExternalAgent.js#L291) | T / F / 抛错 | — |
| `blast_protein` | Y | 收到对应查询的终态结果 | [ExternalAgent:165](../../src/renderer/modules/Agents/ExternalAgent.js#L165) | 转交或数据 | — |
| `blast_search` | YBMC | 实际后端完成查询，允许零命中 | [BlastService:15](../../src/renderer/modules/chat/services/BlastService.js#L15) | 转交或数据 | — |
| `blast_search_batch` | YBC | 每项均有终态，混合失败须分项 | [BlastService:27](../../src/renderer/modules/chat/services/BlastService.js#L27) | 转交或数据 | — |
| `blast_search_local` | YBC | 本地后端完成且结果可解析 | [BlastService:23](../../src/renderer/modules/chat/services/BlastService.js#L23) | 转交或数据 | — |
| `blast_search_online` | YBC | 远端任务完成，排队状态不代表完成 | [BlastService:19](../../src/renderer/modules/chat/services/BlastService.js#L19) | 转交或数据 | — |
| `blast_sequence` | Y | 请求有对应终态响应 | [ExternalAgent:158](../../src/renderer/modules/Agents/ExternalAgent.js#L158) | 转交或数据 | — |
| `blast_sequence_from_region` | YBC | 目标区间请求有终态响应 | [BlastService:31](../../src/renderer/modules/chat/services/BlastService.js#L31) | 转交或数据 | — |
| `evo2_cancel` | YBMC | 后端确认取消，区分已结束 | [Evo2Service:14](../../src/renderer/modules/chat/services/Evo2Service.js#L14) | 转交或数据 | — |
| `evo2_generate` | YBMC | 返回有效任务凭据或完成结果 | [Evo2Service:8](../../src/renderer/modules/chat/services/Evo2Service.js#L8) | 转交或数据 | — |
| `evo2_get_result` | YBMC | 返回对应任务状态，区分查询成功与作业成功 | [Evo2Service:11](../../src/renderer/modules/chat/services/Evo2Service.js#L11) | 转交或数据 | — |
| `interpro_search` | Y | 响应可解析，允许零命中 | [ExternalAgent:399](../../src/renderer/modules/Agents/ExternalAgent.js#L399) | T / F / 抛错 | — |
| `kegg_search` | Y | 响应可解析，允许零命中 | [ExternalAgent:472](../../src/renderer/modules/Agents/ExternalAgent.js#L472) | T / F / 抛错 | — |
| `uniprot_get_annotation` | Y | 目标记录的注释查询完成 | [ExternalAgent:256](../../src/renderer/modules/Agents/ExternalAgent.js#L256) | T / F / 抛错 | — |
| `uniprot_get_protein` | Y | 取回对应记录 | [ExternalAgent:218](../../src/renderer/modules/Agents/ExternalAgent.js#L218) | T / F / 抛错 | — |
| `uniprot_search` | Y | 查询完成并返回可解析集合 | [ExternalAgent:173](../../src/renderer/modules/Agents/ExternalAgent.js#L173) | T / F / 抛错 | — |

## extra (8)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `advanced_blast_search` | B | 在线查询终态有结果或明确零命中 | [BlastService:96](../../src/renderer/modules/chat/services/BlastService.js#L96) | 转交或数据 | — |
| `batch_blast_search` | B | 每个输入均有终态，混合成功须保留明细 | [BlastService:92](../../src/renderer/modules/chat/services/BlastService.js#L92) | 转交或数据 | — |
| `codexomics_chat` | M | 目标窗口完成本轮并返回答复，忙碌和取消除外 | [ChatManager:843](../../src/renderer/modules/ChatManager.js#L843) | T / F / 抛错 | — |
| `find_gene` | BM | 沿用 find_gene_by_name，检查匹配与导航选项 | [FeatureSearchService:66](../../src/renderer/modules/chat/services/FeatureSearchService.js#L66) | T | R9 |
| `get_blast_databases` | B | 数据库清单可读，空库合法 | [BlastService:88](../../src/renderer/modules/chat/services/BlastService.js#L88) | 转交或数据 | — |
| `render_protein_structure_results` | M | 指定结果已交给可用的渲染器 | [ProteinService:810](../../src/renderer/modules/chat/services/ProteinService.js#L810) | T / F | — |
| `search_alphafold_by_sequence` | M | 远端查询完成且响应可解析，允许零命中 | [ChatManager:10780](../../src/renderer/modules/ChatManager.js#L10780) | T / F / 抛错 | — |
| `toggle_annotation_track` | B | 注释层实际可见性符合请求 | [ChatManager:2846](../../src/renderer/modules/ChatManager.js#L2846) | 转交或数据 | — |

## file_loading (7)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `get_loaded_files_list` | YBC | 清单与已加载数据一致 | [ChatManager:1173](../../src/renderer/modules/ChatManager.js#L1173) | 转交或数据 | — |
| `load_annotation_file` | YBMC | 目标注释被接纳并关联正确上下文 | [FileOperationService:135](../../src/renderer/modules/chat/services/FileOperationService.js#L135) | T / F / 抛错 | P3 |
| `load_genome_file` | YBMC | 目标数据已载入对应标签 | [FileOperationService:76](../../src/renderer/modules/chat/services/FileOperationService.js#L76) | T / F / 抛错 | P3 |
| `load_operon_file` | YBMC | 目标数据已载入且计数可核对 | [FileOperationService:797](../../src/renderer/modules/chat/services/FileOperationService.js#L797) | T / F / 抛错 | R6 |
| `load_reads_file` | YBMC | 目标读取数据可用 | [FileOperationService:723](../../src/renderer/modules/chat/services/FileOperationService.js#L723) | T / F / 抛错 | P3 |
| `load_variant_file` | YBMC | 目标变异数据可用 | [FileOperationService:692](../../src/renderer/modules/chat/services/FileOperationService.js#L692) | T / F / 抛错 | P3 |
| `load_wig_tracks` | YBMC | 逐文件核对实际载入结果，混合失败须分项 | [FileOperationService:749](../../src/renderer/modules/chat/services/FileOperationService.js#L749) | T / F / 抛错 | P3 |

## file_operations (10)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `capture_snapshot` | YBMC | 目标视图已捕获且产物可用 | [ChatManager:3115](../../src/renderer/modules/ChatManager.js#L3115) | 转交或数据 | — |
| `configure_export_settings` | YBC | 导出配置已应用并可回读 | [ChatManager:3083](../../src/renderer/modules/ChatManager.js#L3083) | 转交或数据 | — |
| `export_bed_format` | YBC | 目标文件写入且有效记录数符合范围 | [FileOperationService:594](../../src/renderer/modules/chat/services/FileOperationService.js#L594) | T / F / 抛错 | R3 |
| `export_cds_fasta` | YBC | 指定范围产物交付 | [FileOperationService:505](../../src/renderer/modules/chat/services/FileOperationService.js#L505) | T / 抛错 | R3 |
| `export_current_view_fasta` | YBC | 当前视图对应产物交付 | [FileOperationService:403](../../src/renderer/modules/chat/services/FileOperationService.js#L403) | T / 抛错 | R3 |
| `export_fasta_sequence` | YBC | 目标范围产物交付 | [FileOperationService:283](../../src/renderer/modules/chat/services/FileOperationService.js#L283) | T / 抛错 | R3 |
| `export_genbank_format` | YBC | 目标格式产物交付 | [FileOperationService:462](../../src/renderer/modules/chat/services/FileOperationService.js#L462) | T / 抛错 | R3 |
| `export_gff_annotations` | YBC | 指定注释范围产物交付 | [FileOperationService:552](../../src/renderer/modules/chat/services/FileOperationService.js#L552) | T / 抛错 | R3 |
| `export_protein_fasta` | YBC | 目标范围产物交付 | [FileOperationService:330](../../src/renderer/modules/chat/services/FileOperationService.js#L330) | T / 抛错 | R3 |
| `open_image_file` | YBC | 图片已解码并在目标视图可用 | [ChatManager:3127](../../src/renderer/modules/ChatManager.js#L3127) | 转交或数据 | — |

## navigation (47)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `batch_set_track_settings` | YBMC | 所有轨道更新均生效，分项错误计入失败 | [ChatTrackSettings:715](../../src/renderer/modules/chat/services/ChatTrackSettings.js#L715) | F / 条件 / 抛错 | P2 |
| `bookmark_position` | YBMC | 书签已保存且坐标一致 | [SavedViewService:3](../../src/renderer/modules/chat/services/SavedViewService.js#L3) | T / 抛错 | — |
| `clear_highlights` | YBMC | 指定范围的高亮已清除 | [ChatSelectionService:660](../../src/renderer/modules/chat/services/ChatSelectionService.js#L660) | T / 抛错 | — |
| `close_genome_tab` | YB | 目标标签已关闭，取消须单列 | [ChatWindowCommands:2](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L2) | F / 抛错 | — |
| `close_view` | YBMC | 目标视图已关闭 | [ChatViewService:145](../../src/renderer/modules/chat/services/ChatViewService.js#L145) | T / F / 抛错 | — |
| `compare_genomes` | YB | 所有指定对象纳入比较并返回结果 | [ChatWindowCommands:297](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L297) | F / 抛错 | — |
| `create_genome_tab` | YBMC | 新标签 ID 存在于清单中 | [ChatWindowCommands:91](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L91) | F / 抛错 | — |
| `detach_genome_tab` | YBMC | 独立窗口可用且源状态正确 | [ChatWindowCommands:26](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L26) | 转交或数据 | — |
| `export_plasmid_map` | YBMC | 目标图谱完成导出，明确保存或仅触发下载 | [ChatWindowCommands:67](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L67) | F | — |
| `find_gene_by_name` | YBMC | 匹配对象符合查询，如要求导航则位置同步 | [FeatureSearchService:66](../../src/renderer/modules/chat/services/FeatureSearchService.js#L66) | T | R9 |
| `get_all_track_settings` | YBMC | 返回各轨道可读设置，缺项须注明 | [ChatTrackSettings:141](../../src/renderer/modules/chat/services/ChatTrackSettings.js#L141) | T | R1 |
| `get_analysis_run` | YB | 返回指定运行记录 | [ChatWindowCommands:367](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L367) | F | — |
| `get_bookmarks` | YBMC | 书签列表可读 | [SavedViewService:39](../../src/renderer/modules/chat/services/SavedViewService.js#L39) | 转交或数据 | — |
| `get_chromosome_list` | YBC | 染色体清单对应当前数据 | [ChatSelectionService:672](../../src/renderer/modules/chat/services/ChatSelectionService.js#L672) | 转交或数据 | — |
| `get_current_state` | YBMC | 返回目标窗口状态并注明缓存来源 | [ChatManager:2560](../../src/renderer/modules/ChatManager.js#L2560) | 抛错 | — |
| `get_genome_info` | YM | 元数据对应目标数据集 | [GenomeAnalysisService:11](../../src/renderer/modules/chat/services/GenomeAnalysisService.js#L11) | T / 抛错 | — |
| `get_track_settings` | YBMC | 返回指定轨道设置 | [ChatTrackSettings:50](../../src/renderer/modules/chat/services/ChatTrackSettings.js#L50) | T / 抛错 | — |
| `get_track_settings_schema` | YBMC | 返回支持的字段和约束 | [ChatTrackSettings:297](../../src/renderer/modules/chat/services/ChatTrackSettings.js#L297) | T | — |
| `get_track_status` | YBC | 可见轨道与实际状态一致 | [ChatSelectionService:694](../../src/renderer/modules/chat/services/ChatSelectionService.js#L694) | 抛错 | — |
| `highlight_region` | YBMC | 高亮记录在目标范围可查 | [ChatSelectionService:581](../../src/renderer/modules/chat/services/ChatSelectionService.js#L581) | T / 抛错 | — |
| `jump_to_gene` | YBMC | 目标已定位且视口包含目标 | [MicrobeGenomicsFunctions:49](../../src/renderer/modules/MicrobeGenomicsFunctions.js#L49) | 转交或数据 | — |
| `list_analysis_runs` | YB | 记录清单可读 | [ChatWindowCommands:349](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L349) | F | — |
| `list_genome_tabs` | YBMC | 标签 ID 和活动项一致 | [ChatWindowCommands:189](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L189) | T / F / 抛错 | — |
| `list_highlights` | YBMC | 高亮清单与当前状态一致 | [ChatSelectionService:644](../../src/renderer/modules/chat/services/ChatSelectionService.js#L644) | T / 抛错 | — |
| `list_views` | YBMC | 视图清单及活动项一致 | [ChatManager:2697](../../src/renderer/modules/ChatManager.js#L2697) | T | — |
| `navigate_to_position` | YBMC | 视口与有效目标区间一致 | [ChatManager:2409](../../src/renderer/modules/ChatManager.js#L2409) | T / F / 抛错 | — |
| `open_new_view` | YBMC | 新视图已创建，按请求激活 | [ChatViewService:2](../../src/renderer/modules/chat/services/ChatViewService.js#L2) | T / 抛错 | — |
| `open_plasmid_analysis` | YBMC | 目标分析界面已打开 | [ChatWindowCommands:55](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L55) | T / F | — |
| `pan_left` | YBMC | 视口向左移动或说明边界 | [ChatWindowCommands:166](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L166) | T / 抛错 | P1 |
| `pan_right` | YBMC | 视口向右移动或说明边界 | [ChatWindowCommands:177](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L177) | T / 抛错 | P1 |
| `remove_highlight` | YBMC | 对应高亮已移除 | [ChatSelectionService:621](../../src/renderer/modules/chat/services/ChatSelectionService.js#L621) | 条件 / 抛错 | — |
| `reorder_genome_tabs` | YBMC | 标签顺序与请求一致 | [ChatWindowCommands:30](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L30) | 转交或数据 | — |
| `reset_track_settings` | YBMC | 目标轨道均恢复默认值 | [ChatTrackSettings:193](../../src/renderer/modules/chat/services/ChatTrackSettings.js#L193) | T / F / 抛错 | P1 |
| `restore_view_state` | YBMC | 目标视图位置和选项已恢复 | [SavedViewService:120](../../src/renderer/modules/chat/services/SavedViewService.js#L120) | T / 抛错 | — |
| `run_on_tabs` | YBMC | 全部目标成功，混合结果为 partial | [ChatWindowCommands:242](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L242) | F / 抛错 | R10 |
| `save_view_state` | YBMC | 状态已保存且可按标识恢复 | [SavedViewService:64](../../src/renderer/modules/chat/services/SavedViewService.js#L64) | T | — |
| `search_features` | YBMC | 匹配集合可读，空集合法 | [FeatureSearchService:2](../../src/renderer/modules/chat/services/FeatureSearchService.js#L2) | 抛错 | — |
| `select_gene` | YBMC | 所选对象与目标匹配 | [ChatSelectionService:203](../../src/renderer/modules/chat/services/ChatSelectionService.js#L203) | T / 抛错 | — |
| `select_sequence_region` | YBMC | 实际选区与请求范围一致 | [ChatSelectionService:481](../../src/renderer/modules/chat/services/ChatSelectionService.js#L481) | T / 抛错 | — |
| `set_display_mode` | YBMC | 当前模式切换生效 | [ChatWindowCommands:77](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L77) | T / F | — |
| `set_track_settings` | YBMC | 支持的设置已应用并可读回 | [ChatTrackSettings:90](../../src/renderer/modules/chat/services/ChatTrackSettings.js#L90) | T / 抛错 | R8 |
| `switch_genome_tab` | YBMC | 活动标签 ID 与目标一致 | [ChatWindowCommands:389](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L389) | F / 抛错 | — |
| `switch_to_view` | YBMC | 活动视图 ID 与目标一致 | [ChatViewService:264](../../src/renderer/modules/chat/services/ChatViewService.js#L264) | T / 抛错 | — |
| `toggle_track` | YBMC | 实际可见性符合请求 | [ChatManager:2710](../../src/renderer/modules/ChatManager.js#L2710) | T / 抛错 | — |
| `zoom_in` | YBMC | 显示跨度减小或说明边界 | [ChatWindowCommands:123](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L123) | T / F / 抛错 | — |
| `zoom_out` | YBMC | 显示跨度增大或说明边界 | [ChatWindowCommands:143](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L143) | T / F / 抛错 | — |
| `zoom_to_gene` | YBC | 视口已覆盖匹配目标并调整尺度 | [ChatSelectionService:148](../../src/renderer/modules/chat/services/ChatSelectionService.js#L148) | T / F | — |

## pathway (2)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `find_pathway_genes` | YM | 查询覆盖目标范围，允许空集 | [ChatManager:11486](../../src/renderer/modules/ChatManager.js#L11486) | T / F | — |
| `show_metabolic_pathway` | YM | 指定通路视图可用 | [UIService:385](../../src/renderer/modules/chat/services/UIService.js#L385) | T / F | — |

## plugin_management (12)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `call_plugin_function` | Y | 目标函数实际返回成功结果 | [PluginAgent:295](../../src/renderer/modules/Agents/PluginAgent.js#L295) | 转交或数据 | P2 |
| `create_plugin` | Y | 新插件有有效标识和产物 | [PluginAgent:339](../../src/renderer/modules/Agents/PluginAgent.js#L339) | T / F / 抛错 | — |
| `disable_plugin` | Y | 目标插件已停用 | [PluginAgent:235](../../src/renderer/modules/Agents/PluginAgent.js#L235) | T / F / 抛错 | R5 |
| `enable_plugin` | Y | 目标插件已启用 | [PluginAgent:206](../../src/renderer/modules/Agents/PluginAgent.js#L206) | T / F / 抛错 | R5 |
| `execute_plugin` | Y | 目标函数完成且内部失败未被包装成成功 | [PluginAgent:264](../../src/renderer/modules/Agents/PluginAgent.js#L264) | T / F / 抛错 | P2 |
| `get_plugin_functions` | Y | 目标插件的函数清单可读 | [PluginAgent:302](../../src/renderer/modules/Agents/PluginAgent.js#L302) | T / F / 抛错 | — |
| `get_plugin_info` | Y | 返回同一插件元数据 | [PluginAgent:97](../../src/renderer/modules/Agents/PluginAgent.js#L97) | T / F / 抛错 | — |
| `install_plugin` | Y | 安装完成且可被管理器发现 | [PluginAgent:142](../../src/renderer/modules/Agents/PluginAgent.js#L142) | T / F / 抛错 | R5 |
| `list_plugins` | Y | 插件清单可读 | [PluginAgent:62](../../src/renderer/modules/Agents/PluginAgent.js#L62) | T / F / 抛错 | — |
| `search_plugins` | Y | 查询完成，空集合法 | [PluginAgent:452](../../src/renderer/modules/Agents/PluginAgent.js#L452) | T / F / 抛错 | — |
| `uninstall_plugin` | Y | 目标插件已移除 | [PluginAgent:177](../../src/renderer/modules/Agents/PluginAgent.js#L177) | T / F / 抛错 | R5 |
| `validate_plugin` | Y | 验证完成，另报验证是否通过 | [PluginAgent:382](../../src/renderer/modules/Agents/PluginAgent.js#L382) | T / F / 抛错 | — |

## primer_design (6)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `calculate_primer_properties` | YBMC | 返回有效计算结果 | [PrimerService:21](../../src/renderer/modules/chat/services/PrimerService.js#L21) | 转交或数据 | — |
| `delete_primers` | YBMC | 分析完成并明确有无候选 | [PrimerService:191](../../src/renderer/modules/chat/services/PrimerService.js#L191) | T / 抛错 | — |
| `design_primers` | YBMC | 查询完成，允许空集 | [PrimerService:28](../../src/renderer/modules/chat/services/PrimerService.js#L28) | 转交或数据 | — |
| `find_primer_binding_sites` | YBMC | 指定记录已删除且计数正确 | [PrimerService:42](../../src/renderer/modules/chat/services/PrimerService.js#L42) | 抛错 | — |
| `list_primers` | YBMC | 目标范围清单可读 | [PrimerService:139](../../src/renderer/modules/chat/services/PrimerService.js#L139) | T | — |
| `save_primer` | YBMC | 新增记录可按标识回读 | [PrimerService:98](../../src/renderer/modules/chat/services/PrimerService.js#L98) | T / 抛错 | — |

## protein (5)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `fetch_alphafold_structure` | YBMC | 目标结构响应完整且可读取 | [ProteinService:75](../../src/renderer/modules/chat/services/ProteinService.js#L75) | T / F / 抛错 | — |
| `fetch_protein_structure` | YM | 目标结构响应完整且可读取 | [ProteinService:584](../../src/renderer/modules/chat/services/ProteinService.js#L584) | T / F / 抛错 | — |
| `open_protein_viewer` | YBMC | 目标查看器可用且装载所请求对象 | [ChatManager:10578](../../src/renderer/modules/ChatManager.js#L10578) | T / F | — |
| `search_alphafold_structures` | YBMC | 查询完成，允许零命中 | [ProteinService:31](../../src/renderer/modules/chat/services/ProteinService.js#L31) | T / F / 抛错 | — |
| `search_pdb_structures` | YBMC | 查询完成，允许零命中 | [ProteinService:671](../../src/renderer/modules/chat/services/ProteinService.js#L671) | T / F / 抛错 | — |

## sequence (18)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `calc_region_gc` | YBMC | 结果对应有效区间，零值合法 | [GenomeAnalysisService:102](../../src/renderer/modules/chat/services/GenomeAnalysisService.js#L102) | T / 抛错 | — |
| `calculate_entropy` | YBMC | 有效输入返回有限数值，零值合法 | [MicrobeGenomicsFunctions:211](../../src/renderer/modules/MicrobeGenomicsFunctions.js#L211) | 转交或数据 | — |
| `calculate_molecular_weight` | YBMC | 返回有限数值及正确单位 | [MicrobeGenomicsFunctions:256](../../src/renderer/modules/MicrobeGenomicsFunctions.js#L256) | 转交或数据 | — |
| `compute_gc` | YBMC | 返回有限比例，零值合法 | [MicrobeGenomicsFunctions:82](../../src/renderer/modules/MicrobeGenomicsFunctions.js#L82) | 转交或数据 | — |
| `find_restriction_sites` | YBMC | 检索完成，允许零命中 | [ChatManager:10011](../../src/renderer/modules/ChatManager.js#L10011) | 转交或数据 | — |
| `get_coding_sequence` | YBMC | 返回与目标对应的数据 | [ChatManager:9466](../../src/renderer/modules/ChatManager.js#L9466) | 转交或数据 | — |
| `get_dna_marker_info` | YBC | 返回指定标记详情 | [ChatManager:8085](../../src/renderer/modules/ChatManager.js#L8085) | 转交或数据 | — |
| `get_sequence` | YBMC | 返回请求范围对应的数据 | [GenomeAnalysisService:82](../../src/renderer/modules/chat/services/GenomeAnalysisService.js#L82) | 抛错 | R7 |
| `list_dna_markers` | YBC | 标记清单可读 | [ChatManager:8084](../../src/renderer/modules/ChatManager.js#L8084) | 转交或数据 | — |
| `list_restriction_enzymes` | YBMC | 酶清单可读 | [ChatManager:10019](../../src/renderer/modules/ChatManager.js#L10019) | 转交或数据 | — |
| `predict_promoter` | YBC | 分析完成且结果可解析 | [MicrobeGenomicsFunctions:300](../../src/renderer/modules/MicrobeGenomicsFunctions.js#L300) | 转交或数据 | — |
| `reverse_complement` | YBMC | 输出符合变换约定 | [GenomeAnalysisService:180](../../src/renderer/modules/chat/services/GenomeAnalysisService.js#L180) | 转交或数据 | — |
| `search_pattern` | YBC | 搜索完成，允许零命中 | [ChatManager:9892](../../src/renderer/modules/ChatManager.js#L9892) | 抛错 | — |
| `search_sequence_motif` | YBMC | 搜索完成，允许零命中 | [MicrobeGenomicsFunctions:482](../../src/renderer/modules/MicrobeGenomicsFunctions.js#L482) | T / 抛错 | — |
| `simulate_gel_electrophoresis` | YBMC | 返回完整模拟结果或可用视图 | [ChatManager:8083](../../src/renderer/modules/ChatManager.js#L8083) | 转交或数据 | — |
| `translate_dna` | YBMC | 有效输入得到对应结果 | [MicrobeGenomicsFunctions:117](../../src/renderer/modules/MicrobeGenomicsFunctions.js#L117) | 转交或数据 | — |
| `translate_sequence` | YBC | 与同类翻译入口结果一致 | [ChatManager:9449](../../src/renderer/modules/ChatManager.js#L9449) | 转交或数据 | — |
| `virtual_digest` | YBMC | 分析完整，区分无匹配与失败 | [ChatManager:10015](../../src/renderer/modules/ChatManager.js#L10015) | 转交或数据 | — |

## sequence_editing (11)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `clear_actions` | YBMC | 指定队列内容已清除 | [ActionManager:4102](../../src/renderer/modules/ActionManager.js#L4102) | 转交或数据 | — |
| `copy_sequence` | YBMC | 复制动作已受理，区分暂存与实际复制 | [ActionManager:4051](../../src/renderer/modules/ActionManager.js#L4051) | 转交或数据 | — |
| `cut_sequence` | YBMC | 剪切动作已入队，区分执行 | [ActionManager:4055](../../src/renderer/modules/ActionManager.js#L4055) | 转交或数据 | — |
| `delete_sequence` | YBMC | 删除动作已入队，区分执行 | [ActionManager:4063](../../src/renderer/modules/ActionManager.js#L4063) | 转交或数据 | — |
| `execute_actions` | YBMC | 目标动作均完成，所请求的保存也已成功 | [ActionManager:1620](../../src/renderer/modules/ActionManager.js#L1620) | T / F | R3 |
| `get_action_list` | YBMC | 返回目标上下文队列 | [ActionManager:4094](../../src/renderer/modules/ActionManager.js#L4094) | 转交或数据 | — |
| `get_clipboard_content` | YBMC | 返回剪贴板当前状态，空值须明确 | [ActionManager:4106](../../src/renderer/modules/ActionManager.js#L4106) | 转交或数据 | — |
| `insert_sequence` | YBMC | 插入动作已入队，区分执行 | [ActionManager:4067](../../src/renderer/modules/ActionManager.js#L4067) | F | — |
| `paste_sequence` | YBMC | 粘贴动作已入队，区分执行 | [ActionManager:4059](../../src/renderer/modules/ActionManager.js#L4059) | 转交或数据 | — |
| `replace_sequence` | YBMC | 替换动作已入队，区分执行 | [ActionManager:4081](../../src/renderer/modules/ActionManager.js#L4081) | 转交或数据 | — |
| `show_action_list` | YBMC | 动作清单界面可见 | [ActionManager:4098](../../src/renderer/modules/ActionManager.js#L4098) | 转交或数据 | — |

## system (26)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `blast_get_installation_status` | YBC | 完成状态检查，未安装可为合法结果 | [BlastService:82](../../src/renderer/modules/chat/services/BlastService.js#L82) | 转交或数据 | — |
| `get_circular_genome_settings` | YBMC | 返回有效环形视图设置 | [UIService:25](../../src/renderer/modules/chat/services/UIService.js#L25) | 转交或数据 | — |
| `get_skill` | YB | 返回指定且启用的技能内容 | [SkillService:273](../../src/renderer/modules/chat/services/SkillService.js#L273) | T / F | — |
| `list_action_reports` | YB | 报告列表可读 | [ChatManager:1197](../../src/renderer/modules/ChatManager.js#L1197) | 转交或数据 | — |
| `list_action_test_runs` | YB | 对应运行或列表可读，测试失败不等于读取失败 | [ChatManager:1214](../../src/renderer/modules/ChatManager.js#L1214) | 转交或数据 | — |
| `list_action_topics` | YB | 主题清单可读 | [ChatManager:1193](../../src/renderer/modules/ChatManager.js#L1193) | 转交或数据 | — |
| `list_available_tools` | YB | 返回当前允许的工具集合 | [ChatManager:1259](../../src/renderer/modules/ChatManager.js#L1259) | 转交或数据 | — |
| `list_skills` | YB | 仅列出启用且当前可用的技能 | [SkillService:224](../../src/renderer/modules/chat/services/SkillService.js#L224) | T | — |
| `list_ui_actions` | YBMC | 可用动作与当前作用域一致 | [ChatWindowCommands:1058](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L1058) | F | — |
| `open_action_topic` | YB | 目标主题已打开 | [ChatManager:1218](../../src/renderer/modules/ChatManager.js#L1218) | 转交或数据 | — |
| `run_action_safety_test` | YB | 测试运行有终态和断言明细，区分执行与断言 | [ChatManager:1201](../../src/renderer/modules/ChatManager.js#L1201) | 转交或数据 | — |
| `run_ui_action` | YBMC | 指定动作执行并有对应效果 | [ChatWindowCommands:1072](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L1072) | F | — |
| `set_chatbox_layout` | YBMC | 布局实际改变或已符合请求 | [ChatWindowCommands:785](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L785) | T / F | — |
| `set_chatbox_minimized` | YBMC | 最小化状态符合请求 | [ChatWindowCommands:845](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L845) | T / F | — |
| `set_circular_genome_settings` | YBMC | 设置可读回并对目标视图生效 | [UIService:29](../../src/renderer/modules/chat/services/UIService.js#L29) | 转交或数据 | — |
| `set_working_directory` | YBC | 目标目录被接受且成为当前目录 | [ChatManager:1177](../../src/renderer/modules/ChatManager.js#L1177) | 转交或数据 | — |
| `switch_ui_style` | YBC | 有效主题已应用 | [ChatWindowCommands:1087](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L1087) | T / F | — |
| `toggle_chatbox` | YBMC | 聊天区可见性符合请求 | [ChatWindowCommands:736](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L736) | T / F | — |
| `toggle_circular_genome_plotter` | YBMC | 环形视图可见性符合请求 | [UIService:43](../../src/renderer/modules/chat/services/UIService.js#L43) | F | — |
| `toggle_dna_marker_browser` | YBMC | 标记浏览器可见性符合请求 | [UIService:15](../../src/renderer/modules/chat/services/UIService.js#L15) | 转交或数据 | — |
| `toggle_gel_electrophoresis` | YBMC | 目标窗口可见性符合请求 | [UIService:11](../../src/renderer/modules/chat/services/UIService.js#L11) | 转交或数据 | — |
| `toggle_restriction_enzyme_browser` | YBMC | 浏览器可见性符合请求 | [UIService:21](../../src/renderer/modules/chat/services/UIService.js#L21) | 转交或数据 | — |
| `toggle_settings_modal` | YBMC | 设置窗口和目标面板状态正确 | [ChatWindowCommands:415](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L415) | T / F | — |
| `toggle_sidebar` | YBMC | 侧栏可见性符合请求 | [ChatWindowCommands:896](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L896) | T / F | — |
| `toggle_sidebar_panel` | YBMC | 指定面板可见性符合请求 | [ChatWindowCommands:934](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L934) | T / F | — |
| `toggle_top_banner` | YBMC | 横幅可见性符合请求 | [ChatWindowCommands:1022](../../src/renderer/modules/chat/services/ChatWindowCommands.js#L1022) | T / F | — |

## task_management (5)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `add_task` | YB | 新 ID 可在清单查到 | [TaskService:60](../../src/renderer/modules/chat/services/TaskService.js#L60) | T / F / 抛错 | — |
| `clear_tasks` | YB | 目标范围清空且其他任务保留 | [TaskService:203](../../src/renderer/modules/chat/services/TaskService.js#L203) | T / F | — |
| `delete_task` | YB | 目标 ID 已移除 | [TaskService:150](../../src/renderer/modules/chat/services/TaskService.js#L150) | T / F / 抛错 | — |
| `list_tasks` | YB | 筛选结果和任务状态一致，允许空集 | [TaskService:181](../../src/renderer/modules/chat/services/TaskService.js#L181) | T / F | — |
| `update_task` | YB | 同一 ID 更新符合状态和进度约束 | [TaskService:104](../../src/renderer/modules/chat/services/TaskService.js#L104) | T / F / 抛错 | P4 |

## utility (3)

| 工具 | 来源 | 业务成功条件 | 源码检查点 | 返回信号 | 重点 |
|---|---|---|---|---|---|
| `download_internet_file` | YBMC | 下载完成且有目标文件凭据 | [FileOperationService:842](../../src/renderer/modules/chat/services/FileOperationService.js#L842) | T / F / 抛错 | — |
| `manage_project` | YBMC | 逐操作检查项目标识、持久化或查询结果 | [ChatManager:8340](../../src/renderer/modules/ChatManager.js#L8340) | F | — |
| `view_markdown_file` | YBMC | 目标文档已读取并可查看 | [ChatManager:1169](../../src/renderer/modules/ChatManager.js#L1169) | 转交或数据 | — |

## 别名索引

按目标归组。Y 为注册表声明，E 为执行器显式改写。仅在 Y 出现不保证所有入口都进行别名转换。

| 目标 | Y | E |
|---|---|---|
| `capture_snapshot` | `capture_screenshot` | `capture_screenshot` |
| `close_view` | `delete_view`, `dismiss_view`, `remove_view` | — |
| `delete_primers` | `clear_primer_annotations` | `clear_primer_annotations` |
| `download_internet_file` | `utility_download_internet_file` | `utility_download_internet_file` |
| `export_benchmark_results` | `download_benchmark_report`, `save_benchmark_results` | — |
| `find_gene_by_name` | `find_gene` | `find_gene`, `search_gene_by_name` |
| `get_benchmark_results` | `benchmark_history`, `benchmark_results`, `benchmark_stats`, `get_benchmark_stats` | — |
| `get_benchmark_status` | `benchmark_state`, `benchmark_status`, `check_benchmark` | — |
| `get_circular_genome_settings` | — | `get_circos_settings` |
| `list_primers` | `list_primer_annotations` | `list_primer_annotations` |
| `load_annotation_file` | — | `load_annotation`, `load_bed`, `load_bed_file`, `load_gff`, `load_gff3`, `load_gff3_file`, `load_gff_file`, `load_gtf`, `load_gtf_file` |
| `load_genome_file` | — | `load_fasta`, `load_fasta_file`, `load_gbk`, `load_gbk_file`, `load_genbank`, `load_genbank_file`, `load_genome` |
| `load_operon_file` | — | `load_operon`, `load_operons` |
| `load_reads_file` | — | `load_bam`, `load_bam_file`, `load_reads`, `load_sam`, `load_sam_file` |
| `load_variant_file` | — | `load_variant`, `load_vcf`, `load_vcf_file` |
| `load_wig_tracks` | — | `load_bedgraph`, `load_bedgraph_file`, `load_bigwig`, `load_bigwig_file`, `load_track`, `load_track_file`, `load_tracks`, `load_wig`, `load_wig_file` |
| `open_benchmark` | `launch_benchmark`, `open_benchmark_ui`, `show_benchmark` | — |
| `pause_benchmark` | `hold_benchmark`, `suspend_benchmark` | — |
| `resume_benchmark` | `continue_benchmark`, `unpause_benchmark` | — |
| `save_primer` | `add_primer_annotation` | `add_primer_annotation` |
| `set_circular_genome_settings` | — | `set_circos_settings` |
| `set_working_directory` | `cd`, `change_directory`, `change_working_dir`, `set_dir` | — |
| `start_benchmark` | `execute_benchmark`, `launch_benchmark_run`, `run_benchmark` | — |
| `stop_benchmark` | `abort_benchmark`, `cancel_benchmark`, `halt_benchmark` | — |
| `switch_to_view` | `activate_view`, `change_view`, `goto_view`, `select_view` | — |
| `toggle_circular_genome_plotter` | — | `toggle_circos_genome_plotter` |
