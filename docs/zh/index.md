# CodeXomics 中文入门

## 标签页与视图

顶部的 **标签页（Tab）** 用于分别打开基因组或质粒，可以拆分到独立窗口。下方的 **视图（View）** 用于在同一份数据中浏览不同染色体或位置。各视图分别保留坐标、轨道和高亮。关闭视图不会关闭基因组，最后一个视图会保留。命令行使用 `codexomics tabs` 列出标签页，再用 `codexomics views --tab <id>` 查看其中的视图。

## AI 原生基因组浏览器

CodeXomics 是一个跨平台 Electron 基因组工作台。你可以加载基因组数据，用 ChatBox 直接提问，让 AI 代理驱动视图、调用真实生物信息学工具并返回可复核的结果。

当前源码版本为 `0.800.0`，应用内显示为 `v0.800`。源码中尚未随安装包发布的改动见[变更记录](https://github.com/Scilence2022/CodeXomics/blob/main/CHANGELOG.md#unreleased)。

- [下载最新版本](https://github.com/Scilence2022/CodeXomics/releases)
- [查看 GitHub 源码](https://github.com/Scilence2022/CodeXomics)
- [中文产品介绍页](../landing/index-zh.html)
- [English documentation](../index.md)

## 安装与首次启动

### 下载发行版

从 [GitHub Releases](https://github.com/Scilence2022/CodeXomics/releases) 下载适合 macOS、Windows 或 Linux 的安装包并启动应用。

### 从源码安装

源码构建需要 Node.js 22.x（至少 22.12）和 npm 10 或更高版本。

```bash
git clone https://github.com/Scilence2022/CodeXomics.git
cd CodeXomics
npm install
npm start
```

首次启动后可按以下步骤打开基因组并启用 ChatBox。

1. 打开 **File → Load File → Genome File** 加载基因组，或用 **File → Open Project** 打开 `.prj.GAI` 项目。
2. 按 <kbd>⌘,</kbd>（Windows/Linux 为 <kbd>Ctrl+,</kbd>）打开 **Settings → Model Providers**，保存服务商配置，在 **Default Model** 选项卡选择默认模型。所有设置都集中在这个窗口里，左侧可按类别浏览或直接搜索。
3. 在 ChatBox 中提出一个具体问题，让助手导航、可视化或分析当前数据。

完整的英文步骤见 [Getting Started Guide](../user-guides/GETTING_STARTED.md)。

## 支持的数据格式

CodeXomics 可加载核苷酸 FASTA 和 GenBank（含 `.gz`），并叠加 GFF/GTF、BED、VCF、SAM/BAM 和 WIG、BigWig 和 BedGraph 数据。加载 BAM 前先打开对应的参考基因组，并将 `.bai` 或 `.csi` 索引放在 BAM 文件旁。KGML 可在通路查看器中打开。完整列表见[数据格式表](../user-guides/GETTING_STARTED.md#load-data)。

## 配置 AI provider

支持 OpenAI、Google、DeepSeek、Moonshot（Kimi）、GLM（智谱）、Qwen（通义千问）、xAI（Grok）、Mistral、Groq、Together AI、豆包（火山方舟）、Fireworks AI、Perplexity、NVIDIA NIM、SiliconFlow、OpenRouter、MiniMax（全球及中国）、Zhongkeyu 和兼容 OpenAI API 的 **Custom Endpoint**。保存服务商配置后，可以用 ChatBox 输入框旁的模型选择器为当前会话切换模型。

API key 仅应填写在本机应用的配置中，不要提交到源码仓库。provider 的详细字段和故障排查请参阅英文 [LLM Configuration Guide](../user-guides/GETTING_STARTED.md) 与 [Troubleshooting Guide](../user-guides/TROUBLESHOOTING_GUIDE.md)。

## ChatBox 示例

用户对话统一在 **Workspace Chat** 中进行（启动时默认定位到最近使用的项目），并可在输入框中键入 `@` 引用**实验方案**或**项目关联文件**。加载基因组后，可以直接用自然语言提出请求：

```text
查找所有 DNA polymerase 基因，并跳转到第一个结果。
计算当前选中区域的 GC 含量。
围绕 lacZ 设计引物，并在序列轨道上显示。
将 lacZ 克隆到当前加载的质粒载体中，运行 6 项仿真验证并生成带凝胶电泳 SVG 的实验设计报告。
使用 @NEB Q5 2X Master Mix 为 @plasmid.gbk 计算 25 uL PCR 体系。
查询当前蛋白的 AlphaFold 结构。
为当前基因组创建本地 BLAST 数据库。
用 EcoRI 做虚拟酶切，并模拟琼脂糖凝胶电泳。
```

助手会根据请求选择工具，更新当前视图，并在 ChatBox 中返回结果。生成的 Markdown 实验报告会在工作区标签页中直接打开，并可作为 Active Tab 供 ChatBox 继续阅读和修改。复杂任务可以由多个专用 agent 协作完成。更多操作见英文 [User Guide](../user-guides/USER_GUIDE.md)。

## 自主分子克隆与实验方案管理

- **自主分子克隆（Autonomous Molecular Cloning）**：支持单片段酶切连接、Gibson / NEBuilder / In-Fusion 无缝组装、2–8 片段 Golden Gate、定点突变（SDM）、CRISPR sgRNA 退火克隆和 Gateway BP/LR；内置 6 道确定性仿真验证门控与自动修复闭环，并导出包含诊断凝胶 SVG 的完整 Markdown 实验设计报告。详见 [Autonomous Molecular Cloning](../user-guides/MOLECULAR_CLONING.md)。
- **结构化实验方案管理（Protocol Manager）**：内置覆盖 6 大类共 29 个商业试剂盒与酶切方案（NEB、诺唯赞 Vazyme、Takara、Thermo、Agilent 等），支持实验室默认套装、自定义方案、确定性体系配比计算，以及在 Project Manager 中插入带版本号的方案引用。详见 [Protocol Manager](../user-guides/PROTOCOL_MANAGER.md)。
- **存储、记忆与知识库**：基于 Electron 内置 `node:sqlite` 的混合存储层提供项目版本历史、溯源检查、便携式交接包（Handoff Bundle）、Workspace Chat FTS5 全文搜索，以及相互独立的持久化 **Memory** 与 **Knowledge Base**。详见 [Workspace Storage & Memory](../user-guides/STORAGE_AND_MEMORY.md)。

## 命令行（CLI）

CodeXomics 的工具有三个并列入口：应用内的 ChatBox、供外部 AI 客户端使用的 MCP Server，以及面向用户和脚本的命令行。三者通过同一个执行器运行工具，同一条调用的结果一致。命令行只要应用在运行就可用，不需要启动 MCP Server，也不需要密钥。

**在应用内使用**：点击基因组工具栏右端的 **CLI**（`>_`）按钮，或选择 **Tools → Command Line…**，快捷键 <kbd>⌘⌥⇧C</kbd>（Windows/Linux 为 <kbd>Ctrl+Alt+Shift+C</kbd>）。命令行窗口提供：

- Tab 补全命令、工具名、参数名（必填项优先）和参数值（当前基因组的染色体、枚举值、`true`/`false`），灰色内联提示按 <kbd>→</kbd> 接受；
- 历史记录（<kbd>↑</kbd> <kbd>↓</kbd>）、彩色 JSON 输出、每条命令的退出码与耗时；
- 选中即复制、右键菜单（复制、粘贴、复制命令、复制输出、重新运行等）、中键粘贴；粘贴时自动去掉 `$ ` 和 `codexomics` 前缀；
- **Stop** 或 <kbd>Ctrl+C</kbd> 取消正在运行的命令。

**在终端或脚本中使用**（源码目录中先运行一次 `npm link`，或直接用 `node bin/codexomics.js`）：

```bash
codexomics status
codexomics call navigate_to_position --param chromosome=COLI-K12 --param start=360000 --param end=368000 --json
codexomics chat "lacZ 在哪里？"
```

加上 `--json` 后，标准输出只有一个 JSON 结果，并带固定的退出码（例如 `3` 表示应用或基因组窗口不可用，`7` 表示 ChatBox 正在修改该基因组，可稍后重试）。完整说明见 [Command-Line Interface](../user-guides/CLI.md)。

## MCP Server

如果客户端需要操作已加载的基因组，请同时启动 Electron 和带认证的 MCP 服务。

```bash
export CODEXOMICS_MCP_MASTER_KEY='replace-with-at-least-16-random-characters'
npm run start-with-mcp
```

在客户端使用 `http://127.0.0.1:3002/mcp`，并发送 `Authorization: Bearer <key>`。默认的工具模式按密钥权限提供工具。若要让 ChatBox 处理自然语言任务，请启动 agent 模式。

```bash
CODEXOMICS_MCP_MODE=agent npm run start-with-mcp
```

Agent 模式提供 `codexomics_chat`、`list_genome_tabs` 和 `switch_genome_tab`。配置示例和协议细节见 [MCP Server Guide](../user-guides/MCP_SERVER_GUIDE.md)。

## 英文详细指南

- [Getting Started](../user-guides/GETTING_STARTED.md)
- [User Guide](../user-guides/USER_GUIDE.md)
- [Autonomous Molecular Cloning](../user-guides/MOLECULAR_CLONING.md)
- [Protocol Manager](../user-guides/PROTOCOL_MANAGER.md)
- [Workspace Storage & Memory](../user-guides/STORAGE_AND_MEMORY.md)
- [Confirmation Preferences](../user-guides/CONFIRMATION_PREFERENCES.md)
- [MCP Server Guide](../user-guides/MCP_SERVER_GUIDE.md)
- [Command-Line Interface](../user-guides/CLI.md)
- [BLAST Guide](../reference/BLAST_GUIDE.md)
- [Developer Guide](../developer-guides/DEVELOPER_GUIDE.md)
- [Agent Skills](../developer-guides/AGENT_SKILLS.md)
- [Benchmark Testing](../user-guides/USER_GUIDE.md#benchmark-testing)
- [Release Notes v0.800.0](../release-notes/RELEASE_NOTES_v0.800.md)
