# CodeXomics 实验设计逻辑与免审自主设计、优化和执行改进方案

**聚焦核心设计求解器、闭环多目标优化引擎、协议约束同源下发与 `design_auto` 端到端免审执行路线**

2027 年 1 月 2 日 · v0.800.0 · 源码基线 `80055002`（分支 `t3/experiment-design-workflow`） · 架构与算法改进报告

> **范围说明**：本次仅做源码深度剖析、Node.js 只读脚本复现与架构方案设计，**不修改任何应用源码**。所有缺陷定位与改造设计均严格对应仓库现行实现，聚焦**实验设计生成、闭环自主优化与免审端到端执行**本身。

**目录**

- [1. 执行摘要与四大结构性短板](#1-执行摘要与四大结构性短板)
- [2. 现有实验设计全链路剖析与实测复现缺陷](#2-现有实验设计全链路剖析与实测复现缺陷)
- [3. 六类实验核心设计逻辑改进方案](#3-六类实验核心设计逻辑改进方案)
- [4. 闭环优化引擎升级：从局部修补到多目标自主寻优](#4-闭环优化引擎升级从局部修补到多目标自主寻优)
- [5. 商业试剂协议到设计参数的同源闭环](#5-商业试剂协议到设计参数的同源闭环)
- [6. 免审自主设计、优化与执行路线（Autonomous Route v2）](#6-免审自主设计优化与执行路线autonomous-route-v2)
- [7. 验证回归矩阵与量化验收指标](#7-验证回归矩阵与量化验收指标)
- [8. 分阶段工程落地路线图与改动清单](#8-分阶段工程落地路线图与改动清单)

---

## 1. 执行摘要与四大结构性短板

CodeXomics 在 v0.800.0 已初步搭起统一自主实验设计框架：入口由 [ExperimentDesignEngine.runWorkflow](../src/renderer/modules/cloning/ExperimentDesignEngine.js#L954) 统一调度 6 类工作流（`cloning`、`multi_part_cloning`、`mutagenesis`、`oligo_annealing`、`pcr`、`diagnostic_digest`），底层包含 [CloningStrategyPlanner](../src/renderer/modules/cloning/CloningStrategyPlanner.js#L211)、[ClosedLoopRefiner](../src/renderer/modules/cloning/ClosedLoopRefiner.js#L37)、[CloningVerificationEngine](../src/renderer/modules/cloning/CloningVerificationEngine.js#L1) 与 29 套商业试剂协议 YAML，并在交互层提供 [`design_auto`](../docs/user-guides/CONFIRMATION_PREFERENCES.md#L6) 免审权限路线。

但通过对核心求解器、闭环优化器、试剂协议消费链路以及免审执行管道的逐行审阅和 Node.js 只读实测复现，当前体系在**真正实现高可靠、零打断的「自主设计 → 自主优化 → 自主执行」**上存在四大结构性短板：

| 维度 | 核心短板 | 严重级别 | 典型后果（已实测复现） |
| --- | --- | :---: | --- |
| **设计求解正确性** | Type IIS 酶接头/间隔硬编码、非编码区误驯化、无切点载体未自动走反向 PCR、缺少全模板脱靶校验、SDM 未自动定位 CDS | **P0** | 5 种 Golden Gate 酶中 `BbsI`/`SapI`/`PaqCI` 全部组装失败（通过率仅 40%）；多片段组装直接把 T7 启动子按编码框做密码子突变 |
| **闭环优化能力** | 单轨静态策略打分、多片段全局标量重叠臂振荡、PCR 未利用 `excludeIntervals` 跳过重复区、SDM 无同义密码子/诊断酶切协同、Stage 3 升级未同步 Gate 6 | **P1** | 富 AT 与富 GC 接头来回振荡；重复区浪费迭代预算；已自动选出最优诊断酶切但 Gate 6 仍显示 `warn` |
| **协议-设计同源性** | 协议 YAML 中声明的 `primerStyle`、`tmConditions`、`clampBases`、`compatibleEnzymes`、`overlapLength.min/max`、`maxConstructBp` 未贯通至求解与验证器 | **P0** | `@agilent_quikchange_lightning` 要求互补重叠引物（25–45 nt），引擎却生成 Q5 背靠背引物（18–28 nt），设计与配液单自相矛盾 |
| **免审自主执行路线** | 8 阶段流水线无 `AbortSignal` 取消、无阶段进度回调、工作流迭代轨迹与报告字段键名失配、多标签页下仍易触发多余确认、缺少增量迭代与批量设计路由 | **P1** | 长流程无法中途干净终止；报告中驯化密码子全显示 `` `?` → `?` ``、修复动作列空白；同一批多基因克隆需反复多轮调用 |

**核心改造方向**：不推翻现有六类工作流与 `design_auto` 权限分层，而是围绕**「设计求解严谨化 → 闭环优化多目标化 → 协议参数强绑定 → 免审执行可观测/可取消/可续跑/支持批量与增量派生」**四条主线完成升级，让用户一次说明实验意图后，系统在软件内部完成高可信的自主设计、多策略择优、迭代修复与全套交付物落地。

---

## 2. 现有实验设计全链路剖析与实测复现缺陷

### 2.1 当前端到端架构与控制流

```mermaid
flowchart TD
    U["用户自然语言请求 / @协议引用"] --> R["ToolCallReview<br/>design_auto 免审判定"]
    R --> S["CloningService.runExperimentDesignWorkflow"]
    S --> W["ExperimentDesignEngine.runWorkflow (8阶段)"]

    subgraph Core["设计、仿真与闭环优化核心"]
        W --> S1["Stage 1: planCloningStrategy<br/>静态启发式策略评分"]
        S1 --> S2{"Stage 2: 按 experimentType 分流"}
        S2 -->|"cloning"| C1["ClosedLoopRefiner.run<br/>6门验证 + 贪婪修复"]
        S2 -->|"multi_part"| C2["ClosedLoopRefiner.runMultiPart<br/>Golden Gate / 无缝组装"]
        S2 -->|"mutagenesis"| C3["ClosedLoopRefiner.runMutagenesis<br/>固定Q5背靠背遍历"]
        S2 -->|"oligo_annealing"| C4["ClosedLoopRefiner.runOligoAnnealing<br/>单轮无闭环"]
        S2 -->|"pcr"| C5["ExperimentDesignEngine.optimizePcrPrimers<br/>4门验证 + 序列排除"]
        S2 -->|"diagnostic_digest"| C6["ExperimentDesignEngine.optimizeDiagnosticDigest<br/>28酶×5胶浓度"]
        C1 & C2 & C3 & C4 --> V["CloningVerificationEngine.verify (G1-G6)"]
    end

    V & C5 & C6 --> G{"发布门禁<br/>passed && 无 not_evaluated"}
    G -->|"通过"| S3["Stage 3: 诊断酶切二次优化<br/>(未回写 G6 状态)"]
    S3 --> EX["Stage 4-8: 凝胶渲染 -> 开构建体标签页 -> 保存引物 -> 导出报告/SVG/CSV -> 可选项目登记"]
    G -->|"失败/不完整"| F["拦截交付并返回失败报告"]
```

### 2.2 本次源码核查与 Node.js 只读实测复现的 7 个关键缺陷

以下全部缺陷均在当前工作区（Node.js v22.21.1）通过直接调用源码模块复现验证，无代码改动：

| 编号 | 缺陷现象（实测结果） | 精确源码位置 | 根因分析 | 生物学与工程影响 |
| :---: | --- | --- | --- | --- |
| **D1** | Golden Gate 5 种官方声明 Type IIS 酶中，`BbsI`、`SapI`、`PaqCI` 全部返回 `success: false` (`LOW_GG_FIDELITY: overhangs cannot assemble`)，仅 `BsaI`/`BsmBI` 通过 | [CloningStrategyPlanner.js#L85](../src/renderer/modules/cloning/CloningStrategyPlanner.js#L85)、[PrimerDesigner.js#L2508](../src/renderer/modules/PrimerDesigner.js#L2508)、[ClosedLoopRefiner.js#L745](../src/renderer/modules/cloning/ClosedLoopRefiner.js#L745)、[ClosedLoopRefiner.js#L1471](../src/renderer/modules/cloning/ClosedLoopRefiner.js#L1471) | `PrimerDesigner` 与 `ClosedLoopRefiner` 将间隔区硬编码为 1 bp `'A'`、粘性末端硬编码为 4 bp `HIGH_FIDELITY_4BP_OVERHANGS`。而数据库实际切口为：`BbsI` 间隔 2 bp、`PaqCI` 间隔 4 bp、`SapI` 悬垂 3 bp | 当插入片段或载体含 `BsaI`/`BsmBI` 位点、系统自动换酶时必然全线失败，被迫放弃 Golden Gate |
| **D2** | 多片段 Golden Gate 遇到含 `BsaI` 位点的非编码 T7 启动子时，对其第 91 bp 执行 `GGT → GGC (G)` “同义密码子驯化” | [ClosedLoopRefiner.js#L1713](../src/renderer/modules/cloning/ClosedLoopRefiner.js#L1713) vs [ClosedLoopRefiner.js#L1137](../src/renderer/modules/cloning/ClosedLoopRefiner.js#L1137) | `runMultiPart` 调用 `domesticateSequence` 时未传入 `cdsFeatures`，而单片段 `run()` 已有 `resolveDomesticationOptions()` 保护非编码区 | **静默破坏启动子、RBS、终止子或反向链 CDS**，导致湿实验无表达 |
| **D3** | 无任何常见唯一酶切位点的载体，`planStrategy` 正确判定 `linearizationMode: 'inverse_pcr'`，但 `ClosedLoopRefiner.run({ method: 'auto' })` 仍输出 `vectorPreparation: 'linearized'` 且 `vectorPrimers: null` | [CloningStrategyPlanner.js#L454](../src/renderer/modules/cloning/CloningStrategyPlanner.js#L454)、[ClosedLoopRefiner.js#L119](../src/renderer/modules/cloning/ClosedLoopRefiner.js#L119)、[ClosedLoopRefiner.js#L879](../src/renderer/modules/cloning/ClosedLoopRefiner.js#L879) | 仅当调用方显式传 `vectorPreparation: 'pcr'` 时才触发 `_prepareVectorByPcr`；`'auto'` 下直接内存拼接线性载体，未遵循规划结论 | 报告与引物订购单缺失载体线性化反向 PCR 引物和 DpnI 消化步骤，实验无法按单执行 |
| **D4** | 选用 `@agilent_quikchange_lightning`（YAML 声明 `primerStyle: complementary_overlapping`, `25–45 nt`, `Tm 78°C`），实测 `runMutagenesis` 仍生成 Q5 `back_to_back` 引物（31/28 nt）且 Gate 2 标记 `not_applicable` | [agilent_quikchange_lightning.yaml#L27](../src/data/protocols/mutagenesis/agilent_quikchange_lightning.yaml#L27)、[ClosedLoopRefiner.js#L1896](../src/renderer/modules/cloning/ClosedLoopRefiner.js#L1896)、[CloningVerificationEngine.js#L221](../src/renderer/modules/cloning/CloningVerificationEngine.js#L221) | `buildSdmPair` 硬编码 Q5 背靠背模式与 18–28 nt 长度枚举，未读取协议 `primerStyle`；`CloningOperations.mutagenesisPrimers` 明明已支持重叠模式却未被调用 | **引物设计与湿实验试剂盒步骤严重矛盾**，且跳过全质粒 PCR 脱靶验证 |
| **D5** | 质粒自带完整 `CDS` 注释，用户仅指定 `aaMutation: 'K12A'`（未手填 `cdsStart`/`cdsEnd`）时直接抛出 `Residue mismatch at codon 12: expected K, found I (ATC)` | [CloningService.js#L1047](../src/renderer/modules/chat/services/CloningService.js#L1047)、[ClosedLoopRefiner.js#L1876](../src/renderer/modules/cloning/ClosedLoopRefiner.js#L1876)、[CloningStrategyPlanner.js#L901](../src/renderer/modules/cloning/CloningStrategyPlanner.js#L901) | `cdsStart` 默认回退到 `1`（载体原点），未从 `template.features` 中自动检索匹配的 `CDS` 特征 | 免审自主设计中用户说“把质粒上的 targetGene 做 K42A 突变”几乎必败 |
| **D6** | 克隆报告第 3 节的同义驯化表格全部渲染为 `` `?` → `?` ``，且工作流回执 `optimization.actionsTaken` 与报告修复动作列在克隆分支恒为空 | [CloningStrategyPlanner.js#L735](../src/renderer/modules/cloning/CloningStrategyPlanner.js#L735)、[CloningProtocolGenerator.js#L1500](../src/renderer/modules/cloning/CloningProtocolGenerator.js#L1500)、[CloningProtocolGenerator.js#L1515](../src/renderer/modules/cloning/CloningProtocolGenerator.js#L1515)、[ExperimentDesignEngine.js#L1062](../src/renderer/modules/cloning/ExperimentDesignEngine.js#L1062) | 驯化输出键名为 `oldCodon`/`newCodon`，报告生成器读取 `originalCodon`/`mutatedCodon`；闭环迭代输出数组 `actionsTaken`，汇总和报告只读标量 `repairAction`/`action` | 用户无法从自主设计报告中核查到底改了哪几个密码子、每一轮修复了什么问题 |
| **D7** | 单片段与多片段克隆在用户提供 `insertFilePath` + `insertGeneName` 时，`pcrTemplate` 为 `null`，Gate 2 仅在截取出的单个基因序列上做 PCR 仿真，完全不查源基因组脱靶 | [CloningService.js#L1342](../src/renderer/modules/chat/services/CloningService.js#L1342)、[ClosedLoopRefiner.js#L605](../src/renderer/modules/cloning/ClosedLoopRefiner.js#L605) vs [CloningService.js#L2290](../src/renderer/modules/chat/services/CloningService.js#L2290) | `optimizePcrPrimers` 自动从 `sourceFilePath` 或活动基因组加载完整模板，但 `designAndVerifyCloning` 单/多片段分支未同步实现该回溯 | 从 4.6 Mb 细菌基因组扩增插入片段时，脱靶风险被完全漏检 |

---

## 3. 六类实验核心设计逻辑改进方案

### 3.1 Golden Gate 与限制性内切酶克隆：数据驱动的酶几何建模

#### 1）彻底消除 Type IIS 间隔与悬垂硬编码
在 [CloningOperations](../src/renderer/modules/CloningOperations.js#L31) 与 [PrimerDesigner.designCloningPrimers](../src/renderer/modules/PrimerDesigner.js#L2479) 中，严禁假定“1 bp 间隔 + 4 bp 粘性末端”。所有接头与引物 5' 尾必须直接从 `RestrictionEnzymeDatabase` 的切口元数据推导：

```js
// 从酶目录实时推导 Type IIS 几何参数
function resolveTypeIIsGeometry(enzyme) {
  const recLen = enzyme.recognition.length;
  const nearCut = Math.min(enzyme.topCut, enzyme.bottomCut);
  const farCut = Math.max(enzyme.topCut, enzyme.bottomCut);
  const spacerLen = Math.max(0, nearCut - recLen);      // BsaI/BsmBI/SapI=1, BbsI=2, PaqCI=4
  const overhangLen = Math.abs(enzyme.bottomCut - enzyme.topCut); // SapI=3, 其余=4
  const is5PrimeOverhang = enzyme.topCut < enzyme.bottomCut;
  return { spacerLen, overhangLen, is5PrimeOverhang };
}
```

- **动态间隔序列生成**：按 `spacerLen` 生成 GC 均衡、无回文且不构成新识别位点的中性间隔（如 1 bp `'A'`、2 bp `'AC'`、4 bp `'ACGT'` 经位点冲突校验后使用），替代固定 `'A'`/`'T'`。
- **按悬垂长度分表分配正交高保真粘性末端**：
  - `overhangLen === 4`（`BsaI`/`BsmBI`/`BbsI`/`PaqCI`）：使用 Potapov/Pryor 4-bp 高保真集（`HIGH_FIDELITY_4BP_OVERHANGS`），并校验不包含回文、重复或互为反向互补的对。
  - `overhangLen === 3`（`SapI`/`BspQI`）：新增专用 3-bp 非回文正交高保真悬垂表（如 `['ATG', 'GGA', 'CCT', 'TCA', 'CGT', 'AAC', 'GTG', 'TGC', 'CAT', 'GCA']`，基于 NEB SapI 连接保真度研究），避免 4-bp 截断导致的 1-bp 移码或错配。
- **载体侧 Type IIS 位点自动换酶**：在 `runMultiPart` 与 `run` 中，若载体骨干存在 >2 个当前 Type IIS 位点，先按 `['BsaI', 'BsmBI', 'BbsI', 'PaqCI', 'SapI']`（若未协议锁酶）遍历载体清洁酶，再决定是否驯化片段或升级无缝组装。

#### 2）限制性内切酶保护碱基与相容缓冲液
- [PrimerDesigner.designCloningPrimers](../src/renderer/modules/PrimerDesigner.js#L2500) 中的 5' 保护碱基不再硬编码 4 bp `'GCAT'`，而是按 `max(protocol.designConstraints.primer.clampBases, ENZYME_MIN_END_CLEAVAGE_BP[enzyme])` 动态生成（例如 `NdeI`/`SalI`/`HindIII` 至少 6–8 bp，同时避开在 `clamp + recognition` 拼接处产生自身二聚体或发夹）。
- 在 [CloningStrategyPlanner.planStrategy](../src/renderer/modules/cloning/CloningStrategyPlanner.js#L350) 筛选双酶切组合时，接入 `protocols.digest.compatibility.compatibleEnzymes`（如 NEB rCutSmart 兼容清单）与酶切反应温度约束（如 `SmaI` 为 25°C 而非 37°C），优先选出真正可单管共切的酶对。

---

### 3.2 单片段与多片段克隆：载体线性化、模板脱靶与融合框自动感知

#### 1）`vectorPreparation: 'auto'` 与规划器闭环联动
当调用方保持 `vectorPreparation: 'auto'` 时，[ClosedLoopRefiner.run](../src/renderer/modules/cloning/ClosedLoopRefiner.js#L235) 与 `runMultiPart` 必须自动读取 `planStrategy` 给出的 `linearizationMode`：
- 若 `insertionPosition` 附近（如 ±150 bp 内）存在非关键区（非 `ori`/抗性基因）唯一切点酶（`linearizeEnzyme`），则执行**真实单酶切线性化仿真**（而非简单字符串切片），记录酶切线性化步骤并在报告中生成对应的限制性酶切体系；同时检查切口突出端对无缝同源臂的影响。
- 若载体无可用单切点（`linearizationMode === 'inverse_pcr'`），自动将 `state.vectorPreparation` 解析为 `'pcr'`，调用 `_prepareVectorByPcr` 自动设计反向 PCR 引物、纳入 Gate 2/3 验证、并在报告和配液单中自动加入载体 PCR 反应 + DpnI 模板消化步骤。

#### 2）单/多片段克隆自动绑定全长基因组/质粒 PCR 模板
改造 [CloningService.designAndVerifyCloning](../src/renderer/modules/chat/services/CloningService.js#L1342)（单片段与多片段 Mode B）：
- 若调用方未显式传入 `pcrTemplate`，自动沿 `insert.sourceFilePath`（或各 `part.sourceFilePath`）或活动工作区 `app.currentSequence[chr]` 解析完整染色体/质粒序列作为 `pcrTemplate`。
- 由此，Gate 2（`G2_pcr_specificity`）在克隆闭环中真正对**全模板**执行脱靶扩增子与单引物自引检验；遇到脱靶时，闭环修复器自动排除失败引物对并逐步提高退火核心长度（`minPrimerLength += 2`）或切换策略。
- 性能保护：对 >1 Mb 的细菌基因组，在 [CloningOperations.findPrimerSites](../src/renderer/modules/CloningOperations.js#L1035) 内部使用 3' 端 k-mer 种子索引（如 8–10 nt 哈希表），将单次全基因组引物扫描从线性扫描降至毫秒级，确保闭环迭代不拖慢自主执行。

#### 3）多片段组装补齐非编码区保护与验证引物设计
- **统一驯化安全边界**：将 [ClosedLoopRefiner.run](../src/renderer/modules/cloning/ClosedLoopRefiner.js#L1137) 的 `resolveDomesticationOptions()` 抽取为共享静态方法 `_resolveDomesticationOptions(seq, features, sourceType, hasExplicitFusion)`，供 `runMultiPart` 逐片段调用。凡标注为 `promoter`、`terminator`、`RBS`、`rep_origin`、`misc_regulatory` 或无 CDS 特征的非编码片段，一律返回 `cdsFeatures: []` 禁止做密码子突变，强制改走换酶或无缝组装回退。
- **多片段自动生成菌落 PCR 与 Sanger 测序验证引物**：在 `runMultiPart` 返回前，针对每个片段接头（Vector→Part1、Part_i→Part_{i+1}、Part_k→Vector）调用升级版 `designVerificationPrimers`，自动产出跨接头菌落 PCR 对及覆盖全长的 Sanger 步移测序引物。

#### 4）载体融合标签与阅读框自动感知
当前 `ClosedLoopRefiner.run()` 只有在用户手动传入 `expectedProtein` / `fusionLeadingSeq` / `fusionTrailingSeq` 时才检查融合阅读框，且补齐碱基固定为 `'G'` / `'GG'`。建议改进为：
- **自动读取载体插入位点邻近注释**：扫描 `vecFeatures` 中跨越或紧邻 `insertionPosition`（上下游 150 bp 内）的 `CDS`、标签特征（如 `His6`、`GST`、`FLAG`、`GFP`、`mCherry`、`lacZα`）及上游 `promoter`/`RBS`，当 `goal` 为 `fusion_n_term` / `fusion_c_term` / `expression` 时自动推断阅读框相位、链方向与是否需去终止密码子。
- **生物安全型帧补齐（Smart Frame Padding）**：替代盲加 `'G'`/`'GG'`，枚举全部 1-bp（4 种）或 2-bp（16 种）补齐碱基，过滤掉会产生提前终止密码子（`TAA`/`TAG`/`TGA`）、稀有密码子、新内切酶识别位点或高发夹结构的组合，优先编码中性柔性残基（Gly/Ser/Ala）。

---

### 3.3 定点突变（SDM）引擎升级：双模式 + 自动定位 + 筛选酶切协同

针对 [ClosedLoopRefiner.runMutagenesis](../src/renderer/modules/cloning/ClosedLoopRefiner.js#L1858) 的四个核心缺口提出完整升级：

1. **自动 CDS 发现与消歧**：
   - 当 `mutationSpec` 包含 `aaMutation`（如 `K42A`）但省略 `cdsStart`/`cdsEnd` 时，自动遍历 `template.features` 中的全部 `CDS` 特征（若用户给了 `geneName` 则优先精确匹配名称）。
   - 对候选 `CDS` 校验第 `codonNum` 位是否翻译为 `expectedFrom`；若唯一命中则自动绑定 `cdsStart`/`cdsEnd`/`strand` 并在日志中明示命中的基因名；若命中多个 CDS 则列出候选基因名请求消歧，彻底解决 D5。
2. **协议驱动的双模式引物合成（Q5 Back-to-Back + QuikChange Overlapping）**：
   - 读取 `protocols.mutagenesis.designConstraints.primerStyle`（缺省按载体大小与突变长度自动选择：大缺失/长插入优先 `back_to_back`，单点/单密码子替换支持 `complementary_overlapping` 或 `back_to_back`）。
   - **`back_to_back` 模式**（NEB Q5 SDM / Vazyme Mut Express II）：延续当前背靠背设计，长度范围和目标 Tm 从协议读取，并支持突变位于正向引物 5' 端或两端分摊（减少过长 5' 尾导致的二聚体）。
   - **`complementary_overlapping` 模式**（Agilent QuikChange Lightning）：以突变密码子为中心向左右对称或半对称扩展（两侧各 10–22 nt 完美配对、总长 25–45 nt、目标 Tm ≥78°C，符合 Agilent 公式 `Tm = 81.5 + 0.41(%GC) - 675/N - %mismatch`），正向与反向引物完全互补，交由 [CloningOperations.mutagenesisPrimers](../src/renderer/modules/CloningOperations.js#L1428) 已实现的 `isOverlapping` 分支独立仿真。
3. **启用 Gate 2 全质粒 PCR 特异性验证**：
   - 将 [CloningVerificationEngine.js#L221](../src/renderer/modules/cloning/CloningVerificationEngine.js#L221) 中 `mutagenesis` 从 Gate 2 `not_applicable` 列表移除，使用全质粒模板执行引物结合位点扫描，拦截在质粒重复区（如多拷贝启动子/标签）产生次级结合或错误截短扩增子的突变引物。
4. **同义密码子联合优化与「静默诊断酶切位点」筛选**：
   - 当前 [CloningStrategyPlanner.resolveAminoAcidMutation](../src/renderer/modules/cloning/CloningStrategyPlanner.js#L901) 只按最小海明距离固定挑出 1 个目标密码子。
   - 升级后枚举目标氨基酸的全部宿主高频同义密码子（及邻近 ±1 密码子的静默微调开关 `enableSilentScreeningSite`），在满足引物热力学最优的前提下，**优先奖励能新增或消除一个常见唯一诊断酶切位点的突变方案**，并在报告中直接标出“筛选酶切：新增 HindIII 位点，突变体切为 2 条带、野生型 1 条带”。
5. **批量多点突变路由**：支持传入 `mutations: ['K42A', 'D105N']`。当两位点间距 ≤15 bp 时合并在一对复合突变引物中一次引入；间距 >15 bp 时自动规划为多片段无缝组装（以突变点为分段接头，一次组装引入全部突变）或顺序级联 SDM，并在工作流中免审完成。

---

### 3.4 CRISPR sgRNA / 寡核苷酸退火闭环升级

针对 [ClosedLoopRefiner.runOligoAnnealing](../src/renderer/modules/cloning/ClosedLoopRefiner.js#L2030) 当前仅单轮执行、缺少生物学约束的问题：

- **增加 `G0_crispr_oligo_qc` 生物学检查项**：
  1. **Pol III 提前终止检查**：当 `prependGForU6` 为真或载体含 U6/H1 启动子时，若 spacer 含 `TTTT` 四聚体，触发 `POL3_TERMINATOR_RISK` 警告（或候选替换）。
  2. **极端 GC 与自互补检查**：标出 GC < 30% 或 > 75%、长同聚物（≥5 bp）、以及与常见 SpCas9 tracrRNA scaffold 5' 端形成强发夹（ΔG < -5 kcal/mol）的 spacer。
  3. **内源 Type IIS 冲突闭环修复**：若 spacer 内部意外含载体消化酶（如 `BbsI`）位点且用户给定的是目标基因区域而非固定 spacer，自动切换下一个候选 spacer 或建议改用 `BsmBI`/`Esp3I` 骨架。
- **从“目标基因 → 自主挑选 sgRNA → 退火入载体”的一体化扩展**：当用户指定 `experimentType: 'oligo_annealing'` 并给出 `targetGeneName`（而非手写 `spacerSequence`）时，自动在目标基因前 5%–65% 编码区扫描 PAM（默认 SpCas9 `NGG`），按 GC、无 `TTTT`、无内部 `BbsI`/`BsmBI` 位点、基因组脱靶最小化综合打分，自主择优 Top-1（附 Top-5 备选）进入退火克隆与报告交付。
- **修正 `repaired` 语义**：首轮自动加 5'-G 记为 `prependedG: true, repaired: false`，避免把常规预处理误报为“迭代修复成功”。

---

### 3.5 闭环 PCR / qPCR 引物优化升级

针对 [ExperimentDesignEngine.optimizePcrPrimers](../src/renderer/modules/cloning/ExperimentDesignEngine.js#L376) 的瓶颈：

1. **支持短靶标（< 150 bp）坐标外扩**：
   - 当用户选定的基因/外显子/区域短于 150 bp 但已解析出父级 `template`（且有 `targetMetadata` 坐标）时，自动向目标上下游各扩展 `flankBp = Math.max(200, 150 - targetLen)` 构建搜索序列，并设置 `requiredAmpliconStart`/`requiredAmpliconEnd` 锁定原目标区，不再直接抛出 `Target sequence must be at least 150 bp`。
2. **用 `excludeIntervals` 替代低效单条序列排除**：
   - [PrimerDesigner.designPrimerCandidates](../src/renderer/modules/PrimerDesigner.js#L285) 已经原生实现了 `excludeIntervals` 参数，但 `optimizePcrPrimers` 完全没传！
   - 改造后：一旦 Gate 2 检出 `PCR_OFF_TARGET_AMPLICON` 或 `PCR_SELF_PRIMING_AMPLICON`，立即将触发脱靶的引物结合坐标区间 `[bindStart - 10, bindEnd + 10]` 加入 `excludeIntervals`，下一轮迭代直接跳出重复区寻找唯一侧翼，显著提升收敛速度与成功率。
3. **多染色体/全工作区脱靶背景库**：
   - 在 [CloningService.optimizePcrPrimers](../src/renderer/modules/chat/services/CloningService.js#L2290) 中，若当前基因组加载了多条染色体或伴随质粒（`Object.keys(this.app.currentSequence)`），将全部序列纳入脱靶扫描背景，防止仅在单条染色体唯一但跨染色体/质粒脱靶。
4. **菌落 PCR 与敲除/敲入鉴别模式（`assayType: 'colony_pcr' | 'genotyping'`）**：
   - 允许同时传入 `wildTypeTemplate` 与 `mutantTemplate`，优化目标加入“野生型与突变型扩增条带在 1.0%–2.0% 琼脂糖凝胶上可清晰区分（或仅突变型出带）”，自动输出双泳道预期凝胶图。

---

### 3.6 诊断酶切与凝胶分辨率优化升级

针对 [ExperimentDesignEngine.optimizeDiagnosticDigest](../src/renderer/modules/cloning/ExperimentDesignEngine.js#L693) 与 `runWorkflow` Stage 3：

1. **缓冲液、温度与甲基化兼容性约束**：
   - 为常见诊断酶补全轻量元数据表：`{ buffer: 'rCutSmart' | 'NEB2.1' | 'NEB3.1', tempC: 37 | 25 | 50, damSensitive, dcmSensitive, cpgSensitive, starActivityRisk }`。
   - 组合双酶切 `[e1, e2]` 时，优先选择同缓冲液（如均 100% 兼容 `rCutSmart`）、同反应温度（37°C）、非 Dam/Dcm 阻断的组合；对不兼容双酶施加罚分并给出明确缓冲液提示。
2. **非定向克隆强制开启方向性鉴别**：
   - 当上游克隆构造标记 `construct.nonDirectional === true`（单酶切或平端连接）时，自动将 `distinguishesOrientation === true` 设为高权重硬指标，确保诊断酶切能一眼分辨正向插入与反向插入。
3. **Stage 3 升级结果同步回写 Gate 6（消除报告自相矛盾）**：
   - 当前 Stage 3 仅覆盖 `recommendedDiagnosticDigest`，但未重新评估 `verification.checks` 中的 `G6_diagnostic_gel` 与汇总 `warnCount`/`status`。
   - 改造后：提供纯函数 `CloningVerificationEngine.reconcileDiagnosticDigestGate(verification, upgradedDigest, hasVector)`，当 Stage 3 找到更优且可分辨、可区分空载的酶切方案时，清除旧的 `DIAGNOSTIC_BANDS_UNRESOLVABLE` / `CANNOT_DISTINGUISH_EMPTY_VECTOR` 警告，重算 `G6_diagnostic_gel`、`warnCount`、`penaltyScore` 与 `status`，并通过 `store.updateVerification()` 持久化，确保工作流回执、前端视图与 Markdown 报告三处完全一致。

---

## 4. 闭环优化引擎升级：从局部修补到多目标自主寻优

当前闭环优化的本质是**“静态选 1 条路 → 撞墙修补 → 修不好再单向降级”**。要让免审自主设计真正达到专家级设计质量，需将优化引擎从「单轨修补循环」升级为「多策略竞争 + 分接头自适应 + 统一可观测遥测」体系。

### 4.1 跨策略多目标帕累托寻优（Multi-Strategy Pareto Ranking）

当 `method: 'auto'`（且未被 `@` 协议硬锁定单一方法）时，不再仅凭 `planStrategy` 的静态经验分（如固定 92 分）武断放弃其他可行路线，而是引入**两阶段多策略竞争**：

```mermaid
flowchart LR
    P["planStrategy 筛选可行候选集<br/>(例: NEBuilder / 双酶切 / Golden Gate)"] --> T["Top-K (K≤3) 候选策略<br/>各自运行闭环仿真与 6 门评估"]
    T --> F["硬约束过滤<br/>failCount == 0 && notEvaluated == 0"]
    F --> S["多目标效用评分<br/>U(x) = 风险分 + 合成成本 + 操作复杂度 + 协议匹配"]
    S --> W["胜出方案进入自主交付<br/>同时输出 candidateComparison 备选对比表"]
```

建议的确定性多目标评分模型（本地纯内存计算，3 条策略总耗时 < 150 ms）：

| 维度 | 量化指标 | 权重逻辑 | 生物学意义 |
| --- | --- | --- | --- |
| **硬门禁合规** | `failCount`、`notEvaluatedCount` | 一票否决（必须为 0 才能进入优胜池） | 保证阅读框、特异性、连接保真度底线 |
| **软门禁质量** | `warnCount`、最差引物 ΔG、ΔTm | 每个 `warn` 扣 15 分，ΔTm > 2°C 线性扣分 | 降低湿实验 PCR 失败与非特异条带风险 |
| **无痕与驯化代价** | `domestication.length`、`scarless` | 每次同义突变扣 6 分，无痕加 4 分 | 避免非必要碱基改动，优先原生序列 |
| **寡核苷酸合成成本** | 引物总条数、最长引物长度（>60 nt 阶梯加罚） | 超长引物（>60 nt 需 PAGE 纯化）显著扣分 | 直接降低引物合成费用与错配率 |
| **载体制备复杂度** | `single_digest` vs `double_digest` vs `inverse_pcr` | 单/双酶切优于全质粒反向 PCR（后者需防 PCR 引入骨干突变 + DpnI） | 减少湿实验步骤与骨干突变风险 |
| **实验室试剂偏好** | 匹配用户常用协议/收藏夹 | 加 5 分 | 优先使用实验室手头已有试剂盒 |

结果输出新增 `candidateComparison` 数组，在 Markdown 报告中自动呈现一张简洁的“策略择优对比表”，用户无需反复询问“为什么选 NEBuilder 而不选双酶切”。

### 4.2 多片段分接头自适应优化与统一退火温度收敛

#### 1）分接头独立重叠臂状态（解决全局标量振荡）
当前 [ClosedLoopRefiner.runMultiPart](../src/renderer/modules/cloning/ClosedLoopRefiner.js#L1401) 仅维护单一标量 `state.overlapLength`，导致修复一个富 AT 接头（+6 bp）时把另一个富 GC 接头推高至 >72°C（`OVERLAP_TM_HIGH`），形成死循环振荡。

改造方案：
- 为 $k$ 个组装接头（Vector→P1, P1→P2, …, P_m→Vector）维护独立向量：
  - `state.junctionOverlapLengths = Array(k).fill(effOverlapLength)`（受协议 `[min, max]` 约束）
  - `state.junctionShifts = Array(k).fill(0)`
- 在 Gate 5 诊断回调中解析 `diag.data.junction.from` / `to` 定位具体接头索引 `idx`：
  - 仅对该接头执行 `OVERLAP_TM_LOW → +4 bp`、`OVERLAP_TM_HIGH → -4 bp`、`OVERLAP_HAIRPIN_CRITICAL → shift +4 bp`；
  - 其余已达标接头保持不动，单轮即可同时收敛多个异质 GC 接头。

#### 2）多反应联合退火温度收敛（Unified Ta Convergence）
在多片段组装或“载体反向 PCR + 插入片段 PCR”场景下，若片段 1 的 $T_a = 56^\circ\text{C}$ 而片段 3 的 $T_a = 67^\circ\text{C}$，湿实验必须分管分机跑 PCR。优化器增加全局协同目标：
- 当多组 PCR 引物存在跨反应 $\max(T_a) - \min(T_a) > 4^\circ\text{C}$ 时，以中位 $T_a$（受当前聚合酶协议推荐范围约束）为锚点微调偏离最远片段的退火长度，力争将全部 PCR 反应收敛到同一退火温度窗口内，实现单板同跑。

### 4.3 统一迭代遥测契约与报告保真修复

修复 D6 并统一四大优化器的迭代记录格式，定义标准 `OptimizationTelemetry` 结构：

```js
// 统一后的单轮迭代记录 Schema（适用于 Cloning / MultiPart / SDM / PCR / Digest）
{
  iteration: 2,
  method: 'golden_gate',
  status: 'pass',                    // 'pass' | 'warn' | 'fail' | 'incomplete'
  failCount: 0,
  warnCount: 0,
  penaltyScore: 0,
  deltaPenaltyFromPrev: -100,        // 相对上一轮的变化
  diagnostics: ['INTERNAL_TYPE_IIS_SITE'],
  actionsTaken: ['Domesticated insert (1 silent mutation: GAA->GAG at pos 10)'],
  stopReason: 'converged_clean'      // null | 'converged_clean' | 'budget_exhausted' | 'no_further_repair'
}
```

- **修复字段失配**：
  - [ExperimentDesignEngine.js#L1062](../src/renderer/modules/cloning/ExperimentDesignEngine.js#L1062) 统一读取 `Array.isArray(i.actionsTaken) ? i.actionsTaken : [i.repairAction || i.action].filter(Boolean)` 并扁平化汇总。
  - [CloningProtocolGenerator.js#L1500](../src/renderer/modules/cloning/CloningProtocolGenerator.js#L1500) 同样兼容读取 `it.actionsTaken` 数组。
  - [CloningProtocolGenerator.js#L1515](../src/renderer/modules/cloning/CloningProtocolGenerator.js#L1515) 修正驯化字段为 `dom.oldCodon || dom.originalCodon` 与 `dom.newCodon || dom.mutatedCodon`。
- **统一 `optimizationOutcome` 枚举**：替代各分支口径不一的布尔 `repaired`，明确输出：
  - `outcome`: `'first_pass_clean' | 'repaired_failures' | 'optimized_warnings' | 'escalated_and_passed' | 'best_effort_with_warnings' | 'failed'`
  - `initialPenaltyScore`、`finalPenaltyScore`、`improvementDelta` 全分支统一提供，不再只有 PCR 分支有初末罚分。
- **修复多片段最优解比较器**：[ClosedLoopRefiner.js#L1687](../src/renderer/modules/cloning/ClosedLoopRefiner.js#L1687) 改为与单片段一致的词典序 `(notEvaluatedCount, failCount, warnCount, penaltyScore)` 比较，杜绝低罚分但有未评估门的残缺解胜出。

---

## 5. 商业试剂协议到设计参数的同源闭环

当前 29 套商业试剂协议（[src/data/protocols/](../src/data/protocols/)）在报告生成期（配液表、热循环程序）发挥得很好，但在**上游设计求解期**存在大量参数被忽略。必须新增一层无副作用的 `ProtocolConstraintAdapter`，把协议 YAML 完整编译进设计与验证引擎：

| 协议字段（YAML 现有定义） | 当前使用状态 | 改造后消费方与生效逻辑 |
| --- | --- | --- |
| `pcr.designConstraints.tmConditions`（Na⁺/Mg²⁺/dNTP/引物浓度） | 仅 `optimizePcrPrimers` 传给候选生成，**未传给** `ClosedLoopRefiner`、`CloningOperations.pcr` 与 `CloningVerificationEngine` | 透传至全部引物设计、in-silico PCR 退火模拟与 Gate 3 热力学评估，使 Q5 / Phusion / Taq 各自盐离子条件下的 Tm 全程一致 |
| `mutagenesis.designConstraints.primerStyle` | **完全忽略**（硬编码 Q5 背靠背） | 驱动 `ClosedLoopRefiner.runMutagenesis` 切换 `back_to_back` vs `complementary_overlapping`，同时读取 `minAnnealingLength`/`maxAnnealingLength`/`targetTmC` |
| `digest.designConstraints.primer.clampBases`（如 `6`） | **完全忽略**（硬编码 4 bp `'GCAT'`） | 传入 `PrimerDesigner.designCloningPrimers({ clampLength })`，结合酶特异性最小保护长度生成 5' 端保护碱基 |
| `digest.compatibility.compatibleEnzymes` | **未用于**双酶切候选筛选 | 在 `planStrategy` 与 `optimizeDiagnosticDigest` 中优先从兼容酶清单选对，标记非兼容组合并提示分步酶切 |
| `assembly.designConstraints.overlapLength.{min,recommended,max}` | 仅读取 `recommended`，上下限被硬编码 `[15, 45]` 覆盖 | 严格约束 `ClosedLoopRefiner` 迭代时的同源臂伸缩上下界（如 In-Fusion 15–20 bp、NEBuilder 15–35 bp） |
| `assembly.compatibility.{partCountRange, maxConstructBp}` | **未校验** | 超过试剂盒推荐上限（如 7 片段或 >30 kb 构建体）时在 `planStrategy` 降权并触发自动策略换档或明确湿实验风险预警 |
| `*.designConstraints.primer.maxTmDiffC` | **未传入** `CloningVerificationEngine`（硬编码 3°C / 6°C） | Gate 2 / Gate 3 阈值按当前聚合酶协议动态绑定（如 Q5 允许 ≤4°C，qPCR 严格 ≤2°C） |

---

## 6. 免审自主设计、优化与执行路线（Autonomous Route v2）

### 6.1 端到端免审工作流目标体验

在用户选择 **`design_auto`（Autonomous Design）** 模式后，一次典型复杂实验请求（如：“把 ECOLI.gbk 里的 `lacZ` 用 `@neb_nebuilder_hifi_e2621` 克隆到 pBR322.gb，自动优化引物和诊断酶切，跑胶、打开构建体图谱并导出完整设计报告”）应在**零弹窗、1–2 个模型回合**内自主走完以下三层闭环：

```mermaid
stateDiagram-v2
    [*] --> AutoGround: 用户发起设计请求 (design_auto)
    AutoGround --> Clarify: 存在无法消歧的生物目标冲突
    Clarify --> AutoGround: 用户补充目标
    AutoGround --> Solve: 输入与 @协议 绑定完毕
    state Solve {
        [*] --> Plan: 自动推断类型 & 编译协议约束
        Plan --> MultiOpt: 多策略帕累托寻优 + 闭环迭代修复
        MultiOpt --> DiagOpt: 诊断酶切/凝胶优化 + 同步 Gate 6
        DiagOpt --> [*]
    }
    Solve --> Deliver: 全部必需门禁通过
    Solve --> Escalate: 预算耗尽仍有硬失败 (输出诊断 + 修复建议)
    state Deliver {
        [*] --> Gel: 多泳道凝胶模拟
        Gel --> Tab: 新建独立构建体标签页 + 质粒视图 + 挂引物轨
        Tab --> Export: 落盘报告 MD + 凝胶 SVG + 引物 CSV + 打开预览
        Export --> Project: 可选非破坏性项目登记 (Unreviewed)
        Project --> [*]
    }
    Deliver --> [*]: 输出完整回执与后续微调建议
    Escalate --> [*]
```

### 6.2 `design_auto` 免审权限矩阵精细化

现有 [src/shared/tool-side-effects.js#L82](../src/shared/tool-side-effects.js#L82) 已明确区分非破坏性设计工具与受控红线动作，但在实际端到端免审运行中存在 4 处衔接摩擦需要打通：

| 类别 | 当前行为 | 改进方案 | 安全边界保障 |
| --- | --- | --- | --- |
| **多标签页场景下的隐式窗口拦截** | 打开 2 个以上基因组标签页时，调用 `run_experiment_design_workflow` 若未传 `windowId`，即使参数已显式提供 `vectorFilePath` + `insertFilePath` + `insertGeneName`，仍可能触发 [ToolCallReview.canConfirmWindowTarget](../src/renderer/modules/chat/services/ToolCallReview.js#L169) 弹窗确认目标标签页 | 对 `run_experiment_design_workflow`、`design_and_verify_cloning`、`optimize_pcr_primers`、`optimize_diagnostic_digest` 纳入 `CONDITIONAL_WINDOW_TARGET_TOOLS`：当输入完全通过 `filePath`/`constructId`/`sequence` 自包含时无需绑定特定活动标签页，直接免弹窗执行 | 仅当依赖当前活动标签页的隐式染色体/基因且多窗歧义时，才要求确认目标标签页 |
| **只读输入发现与项目文件自动寻址** | 模型有时先调用 `manage_project(open_file)` 加载载体导致在 `design_auto` 弹出确认框，或者不知如何解析项目内质粒路径 | 明确提示词与工具契约：在 `design_auto` 下先用免审只读 `manage_project(list_files)` 获取绝对路径，直接传给 `run_experiment_design_workflow({ vectorFilePath, insertFilePath })`，由工作流在隔离上下文读取序列、交付时按需打开只读源标签页 | 绝不覆盖或修改用户现有基因组标签页 |
| **独立构建体新标签页创建** | 工作流内部调用 `openConstructInTab` → `createGenomeTab({ filePath })`，但若模型单独补调用 `create_genome_tab` 打开刚导出的 `.gbk` 会触发确认 | 保持 `create_genome_tab` 通用路径受控，所有构建体开页统一走免审白名单内的 `open_construct_in_tab`（并支持直接传 `constructId` 幂等重开） | 防止模型任意打开无关本地文件 |
| **批量与增量派生工具纳入免审** | 尚无原生批量设计或增量微调工具，复杂任务退化为模型手动循环 10+ 轮散装调用 | 新增 `run_batch_experiment_design_workflow` 与 `refine_experiment_design`（基于 `parentConstructId` 派生新版本），纳入 `AUTONOMOUS_DESIGN_WORKFLOW_TOOLS` 与 `ToolCapabilityPolicy.cloning_design` (`parameter_based`) | 严格保持非破坏性：每次派生生成新 `constructId`，绝不覆盖历史构建体、不改写源基因组、不自动提交 `submit_experiment_review` |

**严格保留的不可免审红线（永远 Gated）**：
- 源基因组序列编辑与注释落盘（`execute_actions`、`apply_annotation_changeset`、`edit_annotation`）
- 任何删除/移动/重命名操作（`delete_primers`、`delete_file`、`remove_files`、`delete_project`、`delete_construct`、`move_files`、`batch_rename`）
- 人工实验评审签核（`manage_project(action: 'submit_experiment_review')`）
- 用户显式要求暂停的指令（如“保存前先确认”、“只做设计不要导出”），以及无人值守/跨窗口委托请求（永远不自动提权至 `design_auto`）。

### 6.3 流水线工程健壮性：可取消、实时进度、交付隔离与断点续跑

#### 1）全链路 `AbortSignal` 取消支持
当前 `ExperimentDesignEngine`、`ClosedLoopRefiner` 与 `CloningService` 均未消费 `__executionContext?.signal`。需按 `AGENTS.md` 第 5b 节规范补全：
- 在 [CloningService.runExperimentDesignWorkflow](../src/renderer/modules/chat/services/CloningService.js#L2523) 中解构 `__executionContext` 并将 `signal` 透传给 `ExperimentDesignEngine.runWorkflow`。
- 在 `runStage` 入口、`ClosedLoopRefiner` 每次迭代前、`optimizePcrPrimers` 每次迭代前以及每个文件写入/标签页创建前执行 `signal?.throwIfAborted()`。
- 一旦用户在前端点击“停止”，立即中断尚未开始的阶段，返回 `aborted: true` 以及“已安全落盘的阶段列表 + 已跳过的后续阶段列表”，杜绝取消后幽灵写入。

#### 2）实时阶段进度推送至 `WorkflowProgressView`
- 在 `runStage(stage, fn)` 与闭环迭代内新增轻量进度回调 `onProgress({ workflowId, stage, stageIndex, totalStages, iteration, maxIterations, detail })`，接入 ChatBox 现有 `WorkflowProgressView` 与 MCP `onProgress` 通道（遵守 `try/catch` 防抛错规范）。
- 用户在免审执行期间可实时看到动态进度条与关键决策摘要（例如：“`[2/8] 闭环优化 (迭代 2/6)：检测到 lacZ 内部 EcoRI 位点 → 切换 NEBuilder HiFi 24 bp 同源臂`”），既保持零弹窗流畅度，又彻底消除黑盒等待焦虑。

#### 3）交付失败隔离与一键断点续跑（`resumeDeliverables`）
当前 `runWorkflow` 在所有交付阶段失败时仅把阶段记为 `skipped` 并拼出 `missingDeliveries`，用户若想补导出报告或重开构建体标签页，模型往往重跑整个 `run_experiment_design_workflow` 导致重复计算与产生冗余构建体。
- 改进方案：设计计算（Stage 1–3）产出的 `constructId` 经由 `CloningArtifactStore` 持久化后，若 Stage 4–8 任一交付失败或被跳过（如无头模式、目录权限不足、标签页被关闭），工作流回执附带可机读的 `resumeHint: { constructId, pendingStages: ['export_report', 'construct_tab'] }`。
- 支持调用 `run_experiment_design_workflow({ constructId, resumeDeliverablesOnly: true, executeExportReport: true, ... })` 直接跳过 Stage 1–3，幂等补齐缺失交付物，0 重复计算、0 重复引物写入。

### 6.4 面向真实科研场景的两条高价值自主路线扩展

#### 1）增量微调派生路线（Iterative Follow-Up Design）
科研设计很少一锤定音，用户常在拿到第一版自主设计后追加要求：“把刚设计的构建体换成 BsaI Golden Gate”、“把引物 Tm 调到 63°C”、“在 C 端去掉终止密码子做融合表达”、“改用 `@neb_q5_2x_master_mix`”。
- 在 `run_experiment_design_workflow` 中支持传入 `baseConstructId`（或自动引用本会话最新构建体）+ 局部覆盖参数。
- 引擎从 `baseConstructId` 的持久化 `metadata` 中自动恢复源载体、源插入片段、源协议与历史约束，仅覆盖用户变更项重新执行闭环求解，生成带 `parentIds: [baseConstructId]` 的新构建体，并在报告顶部自动附加**新旧设计变更对比表（方法、引物长度/Tm、驯化次数、诊断条带变化）**。

#### 2）批量/组合实验自主设计路线（Batch & Combinatorial Autonomous Route）
针对高频批量克隆/PCR 场景（如“将 `lacZ`、`thrA`、`dapA` 三个基因分别克隆到 `pET28a`”、“为操纵子 5 个基因批量设计同温 qPCR 引物”）：
- 新增批量入口模式（`targets: [...]` 或 `run_batch_experiment_design_workflow`）：
  1. **共享资源复用**：载体分析（`analyzeVector`）与载体线性化（单酶切或反向 PCR 引物）只计算一次并跨构建体共享。
  2. **跨构建体全局协同**：统一退火温度窗口、全局引物命名消歧、合并去重生成**一张总引物订购 CSV**（附按 96 孔板排布的孔位编号 `A1..H12`）。
  3. **单份汇总报告 + 多泳道合图**：在一次免审流程中输出批量设计总览 Markdown、统一的多构建体对照凝胶图与独立 `.gbk` 文件，将原本 15–20 轮交互压缩为 1 次免审执行。

### 6.5 LLM 系统提示词与动态工具召回协同

- 当 `chat.hasAutonomousDesignRoute()` 为 `true` 时，在系统提示词动态注入简明自主设计指令：
  1. 端到端实验设计优先单次调用 `run_experiment_design_workflow`（或批量模式），而非零散串联 6–8 个底层工具。
  2. 输入路径缺失时，仅调用只读工具（`get_current_state` / `manage_project(list_files)`）自动补全后直接进入设计，不要向用户反问本可从工作区查到的路径或参数。
  3. 仅在工作流返回明确的 `needs_clarification`（如多基因歧义、缺失关键生物参数）或 `VERIFICATION_FAILED` 时向用户呈现结构化决策选项。
- 同步更新 `.agent/skills/autonomous_experiment_design.md`、`.agent/skills/molecular_cloning.md` 与 `tools_registry/cloning/run_experiment_design_workflow.yaml` 的 `keywords`（确保中英文高频意图如“免审设计”“批量克隆”“改用 QuikChange”“重新优化引物”稳定命中动态工具召回）。

---

## 7. 验证回归矩阵与量化验收指标

### 7.1 核心自动化测试与回归矩阵

建议全部基于现有 Vitest 单元测试与 Playwright E2E 框架扩展（使用确定性合成序列与真实协议 YAML，不依赖外部网络）：

| 测试模块 | 扩展目标文件 | 必测用例集 | 预期验收标准 |
| --- | --- | --- | --- |
| **Type IIS 全酶系几何回归** | [test/unit/autonomous-experiment-design.test.js](../test/unit/autonomous-experiment-design.test.js) | `BsaI`、`BsmBI`、`BbsI`、`SapI`、`PaqCI` 单片段与 3 片段 Golden Gate 闭环（含载体/片段含内源位点自动换酶） | 5/5 种酶均 `success: true`、`status: 'pass'`、无移码、无残留位点 |
| **非编码区防误驯化与多片段接头优化** | 同上 | 启动子（含 `BsaI`）+ 反向链 CDS + 终止子多片段组装；富 AT（30% GC）+ 富 GC（70% GC）异质接头无缝组装 | 非编码启动子 0 突变；各接头独立收敛至 48–70°C 无振荡；自动输出验证引物 |
| **载体线性化与全模板脱靶** | 同上 | 无唯一切点载体 `vectorPreparation: 'auto'`；4 Mb 模拟基因组含重复区克隆与 PCR（含 <150 bp 短靶标） | 自动生成载体反向 PCR 引物 + DpnI 步骤；`excludeIntervals` 一步跳出重复区；Gate 2 脱靶 0 漏检 |
| **SDM 双模式与自动 CDS 定位** | 同上 | 仅传 `aaMutation` 自动命中带注释质粒 CDS；分别绑定 `@neb_q5_sdm_kld_e0554` 与 `@agilent_quikchange_lightning`；静默诊断酶切位点寻优 | 自动定位 CDS 成功；Q5 生成背靠背引物、QuikChange 生成 25–45 nt 重叠引物；Gate 2 实际执行 |
| **CRISPR 寡核苷酸生物质检** | 同上 | 含 `TTTT` 终止子 spacer、极端 GC spacer、含内部 `BbsI` spacer | 准确触发 `POL3_TERMINATOR_RISK` 等结构化诊断；首轮加 5'-G 不误标 `repaired: true` |
| **报告字段与 Gate 6 同步** | [test/unit/cloning-report-and-markdown-tab.test.js](../test/unit/cloning-report-and-markdown-tab.test.js) | 含驯化、多轮迭代修复、Stage 3 诊断酶切升级的完整报告导出 | 报告中驯化密码子显示 `GAA → GAG`（0 个 `?`）；迭代修复动作 100% 渲染；Stage 3 升级后 Gate 6 同步转 `pass` |
| **免审路由、取消与断点续跑** | [test/unit/autonomous-experiment-design.test.js](../test/unit/autonomous-experiment-design.test.js) & [test/e2e/workflow-progress.spec.js](../test/e2e/workflow-progress.spec.js) | 多标签页自包含路径免弹窗；中途触发 `AbortSignal` 停止；导出失败后 `resumeDeliverablesOnly` 续跑；破坏性工具与 `submit_experiment_review` 拦截 | 免审场景 0 确认弹窗；取消后 0 幽灵写入；续跑 0 重复构建体；红线动作 100% 拦截 |

### 7.2 量化工程验收指标（KPI）

| 指标 | 当前基线（实测/代码核查） | 目标验收值 |
| --- | --- | --- |
| Type IIS 五大常用酶 Golden Gate 闭环成功率 | 40%（2/5：`BsaI`/`BsmBI`） | **100%（5/5）** |
| 商业试剂协议核心设计约束采纳率（7 项约束） | 约 29%（2/7 生效） | **100%（7/7 全链路生效）** |
| 报告迭代动作与驯化密码子字段完整率 | 0%（克隆分支均丢字段或输出 `?`） | **100%** |
| 标准单/多片段/PCR/SDM 在 `design_auto` 下的端到端零弹窗完成率 | 多标签页或缺失 `cdsStart` 时易中断 | **≥ 98%**（仅真正生物歧义暂停） |
| 典型完整实验设计任务平均 LLM 回合数 | 3–6 轮（分散调用或报错重试） | **1–2 轮**（单次聚合工作流收敛） |
| 红线操作误放行 / 取消后幽灵写入 / 非编码元件误驯化 | 存在非编码误驯化与无取消保护 | **0 次** |

---

## 8. 分阶段工程落地路线图与改动清单

遵循仓库 `AGENTS.md` 规范：涉及新工具或参数扩展时须同步更新 YAML Schema、`builtin_tools_integration.js`、`ToolCapabilityPolicy.js`、`tool-side-effects.js`，并运行 `npm run tool-registry:generate`、`npm run tool-registry:validate` 与 `npm run docs:validate`。

### Phase 1：P0 设计正确性修复与协议同源打通（1–2 周）

**目标**：彻底根除本次复现的 D1–D7 缺陷，建立 `ProtocolConstraintAdapter`，确保所有已支持实验类型的设计产出与协议 100% 一致。

| 目标文件 | 核心改动要点 |
| --- | --- |
| [src/renderer/modules/PrimerDesigner.js](../src/renderer/modules/PrimerDesigner.js) | 动态读取 Type IIS `spacerLen`/`overhangLen`；支持协议 `clampBases` 与酶端距表；支持 QuikChange 重叠引物候选生成 |
| [src/renderer/modules/CloningOperations.js](../src/renderer/modules/CloningOperations.js) | 新增 3-bp 高保真悬垂表（`SapI`）；为 `findPrimerSites` 补充 k-mer 种子索引加速大基因组脱靶扫描 |
| [src/renderer/modules/cloning/ClosedLoopRefiner.js](../src/renderer/modules/cloning/ClosedLoopRefiner.js) | 修复 Type IIS 载体适配器硬编码；`runMultiPart` 接入 `_resolveDomesticationOptions` 非编码保护与验证引物；`vectorPreparation: 'auto'` 联动 `planStrategy.linearizationMode`；`runMutagenesis` 支持双模式与自动 CDS 定位 |
| [src/renderer/modules/cloning/CloningVerificationEngine.js](../src/renderer/modules/cloning/CloningVerificationEngine.js) | 开放 `mutagenesis` Gate 2 校验；接入协议 `tmConditions` 与 `maxTmDiffC`；新增 `reconcileDiagnosticDigestGate` 同步 Stage 3 升级 |
| [src/renderer/modules/cloning/CloningProtocolGenerator.js](../src/renderer/modules/cloning/CloningProtocolGenerator.js) | 修复 `oldCodon`/`newCodon` 与 `actionsTaken` 渲染缺陷；增加“备选策略对比”和“筛选酶切位点”小节 |
| [src/renderer/modules/chat/services/CloningService.js](../src/renderer/modules/chat/services/CloningService.js) | 单/多片段克隆自动解析源全长 `pcrTemplate`；引入 `ProtocolConstraintAdapter` 统一透传协议参数 |

### Phase 2：闭环优化引擎升级（2–3 周）

**目标**：实现跨策略帕累托寻优、多片段分接头自适应、联合退火温度收敛、PCR 重复区定向排除、SDM 静默筛选酶切与诊断双酶缓冲液兼容。

| 目标文件 | 核心改动要点 |
| --- | --- |
| [src/renderer/modules/cloning/CloningStrategyPlanner.js](../src/renderer/modules/cloning/CloningStrategyPlanner.js) | 接入协议 `compatibleEnzymes`/`maxConstructBp`/`partCountRange`；新增载体融合标签/阅读框自动感知与同义密码子静默酶切位点枚举 |
| [src/renderer/modules/cloning/ClosedLoopRefiner.js](../src/renderer/modules/cloning/ClosedLoopRefiner.js) | 实现 `runMultiStrategyPareto`（Top-K 仿真择优）；`runMultiPart` 升级分接头独立长度/位移向量与联合 $T_a$ 收敛；升级 CRISPR `G0_crispr_oligo_qc` |
| [src/renderer/modules/cloning/ExperimentDesignEngine.js](../src/renderer/modules/cloning/ExperimentDesignEngine.js) | `optimizePcrPrimers` 支持 <150 bp 外扩与 `excludeIntervals` 跳重复区；`optimizeDiagnosticDigest` 引入酶切缓冲液/温度/甲基化矩阵与非定向强制权重；统一 `OptimizationTelemetry` |
| [src/renderer/modules/chat/services/RestrictionEnzymeDatabase.js](../src/renderer/modules/chat/services/RestrictionEnzymeDatabase.js) | 为常用克隆与诊断酶补充轻量反应缓冲液、温度、端距保护与甲基化敏感元数据 |

### Phase 3：免审自主执行路线 v2、增量派生与批量工作流（2–3 周）

**目标**：打造零打断、可实时观测、可中途取消、可断点续跑且支持增量微调与批量克隆的成熟自主设计工作流。

| 目标文件 | 核心改动要点 |
| --- | --- |
| [src/renderer/modules/cloning/ExperimentDesignEngine.js](../src/renderer/modules/cloning/ExperimentDesignEngine.js) | 全链路透传 `AbortSignal`；发射 `onProgress` 阶段/迭代进度事件；支持 `resumeDeliverablesOnly` 幂等续跑与 `baseConstructId` 增量派生；新增批量组合设计编排器 |
| [src/shared/tool-side-effects.js](../src/shared/tool-side-effects.js) & [src/renderer/modules/chat/services/ToolCallReview.js](../src/renderer/modules/chat/services/ToolCallReview.js) | 自包含路径设计工具纳入 `CONDITIONAL_WINDOW_TARGET_TOOLS` 消除多标签页多余弹窗；注册批量/增量工作流白名单并坚守破坏性/审签红线 |
| [src/renderer/modules/chat/services/ToolCapabilityPolicy.js](../src/renderer/modules/chat/services/ToolCapabilityPolicy.js) & [tools_registry/cloning/run_experiment_design_workflow.yaml](../tools_registry/cloning/run_experiment_design_workflow.yaml) | 扩展 `baseConstructId`、`resumeDeliverablesOnly`、`targets[]` 等参数 Schema 并运行 `npm run tool-registry:generate && npm run tool-registry:validate` |
| [.agent/skills/autonomous_experiment_design.md](../.agent/skills/autonomous_experiment_design.md) & [src/renderer/modules/chat/services/WorkflowProgressView.js](../src/renderer/modules/chat/services/WorkflowProgressView.js) | 更新自主设计技能指导与实时阶段进度展示；同步扩展 Vitest 与 Playwright 回归套件 |

### 回退与灰度保护策略

1. **特性开关隔离**：Phase 2 的跨策略帕累托寻优（`multiStrategyRanking`）与 Phase 3 的批量编排通过显式参数/配置开关渐进启用，默认行为可单点回退到单轨闭环，不影响既有单工具调用（`design_and_verify_cloning`、`optimize_pcr_primers` 等）。
2. **协议约束向后兼容**：旧版自定义用户协议 YAML 若缺少 `tmConditions`、`primerStyle` 或 `clampBases`，`ProtocolConstraintAdapter` 平滑回退至经过验证的内置默认值，零破坏性升级。
3. **非破坏性交付不变量**：无论任何优化或免审模式，始终保持「只生成新构建体、只写新版本文件、只记 `Unreviewed` 实验草稿、绝不自动修改源基因组或代签人工评审」的底线契约。
