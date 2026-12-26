# CodeXomics

**The AI-native genome browser**

_Talk to your genome — AI agents drive the view and run the analysis._

[![Version](https://img.shields.io/badge/version-0.800.0-blue.svg)](https://github.com/Scilence2022/CodeXomics/releases)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](https://github.com/Scilence2022/CodeXomics/blob/main/LICENSE)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey.svg)](https://github.com/Scilence2022/CodeXomics/releases)

[简体中文入口](zh/index.md) · [中文产品介绍页](landing/index-zh.html)

CodeXomics is an AI-native genome browser — a cross-platform Electron workspace where conversational AI agents drive the visualization and run real biological analyses, with plugin development, benchmark testing, and Model Context Protocol (MCP) integration.

This site documents the current source, version `0.800.0` (`v0.800` display). See [GitHub Releases](https://github.com/Scilence2022/CodeXomics/releases) for available installers and the [changelog](https://github.com/Scilence2022/CodeXomics/blob/main/CHANGELOG.md#unreleased) for changes since the release tag.

<div class="grid cards" markdown>

- :material-rocket-launch:{ .lg .middle } **Get Started**

  ***

  Install CodeXomics, configure an AI provider, and load your first genome.

  [:octicons-arrow-right-24: Getting Started](user-guides/GETTING_STARTED.md)

- :material-book-open-variant:{ .lg .middle } **User Guide**

  ***

  Learn the genome browser, ChatBox, plugins, BLAST, and benchmark workflows.

  [:octicons-arrow-right-24: User Guide](user-guides/USER_GUIDE.md)

- :material-lan-connect:{ .lg .middle } **MCP Server**

  ***

  Connect CodeXomics tools to MCP-compatible clients in tools or agent mode.

  [:octicons-arrow-right-24: MCP Server](user-guides/MCP_SERVER_GUIDE.md)

- :material-console:{ .lg .middle } **Command Line**

  ***

  Run the same tools from a shell, a script, or the in-app Command Line window, with JSON output.

  [:octicons-arrow-right-24: Command Line](user-guides/CLI.md)

- :material-code-tags:{ .lg .middle } **Developer Guide**

  ***

  Understand the codebase, tool registry, agents, plugins, and tests.

  [:octicons-arrow-right-24: Developer Guide](developer-guides/DEVELOPER_GUIDE.md)

</div>

## Install And Start

For a source checkout, use Node.js 22.12 or newer in the 22.x line and npm 10 or newer.

```bash
git clone https://github.com/Scilence2022/CodeXomics.git
cd CodeXomics
npm install
npm start
```

Load a genome with **File → Load File → Genome File**. To use the ChatBox, open **Settings → Model Providers** (<kbd>⌘,</kbd> / <kbd>Ctrl+,</kbd>), save a provider, and select a default model. [Getting Started](user-guides/GETTING_STARTED.md)

### Genome Visualization

- Browse FASTA and GenBank genomes with annotations, variants, SAM/BAM alignments, and WIG, BigWig, and BedGraph tracks. [Supported inputs](user-guides/GETTING_STARTED.md#load-data)
- Queue sequence edits and export a separate GenBank file. [Sequence editing](user-guides/USER_GUIDE.md#sequence-editing)

### AI-Assisted Analysis

- Ask unified **Workspace Chat** to navigate, search, design primers, run BLAST, or simulate restriction digest and gel electrophoresis. Type `@` to reference wet-lab protocols or linked project files directly in the prompt. [User Guide](user-guides/USER_GUIDE.md#ai-assistant) · [Protocol Manager](user-guides/PROTOCOL_MANAGER.md)
- Run **Autonomous Molecular Cloning** with 6-gate in-silico simulation verification, automatic repair, and full experimental design reports with diagnostic gel SVGs opened in workspace Markdown tabs. [Autonomous Molecular Cloning](user-guides/MOLECULAR_CLONING.md)
- Manage 29 built-in commercial wet-lab kit protocols across 6 categories, custom lab copies, and deterministic reaction mix calculations. [Protocol Manager](user-guides/PROTOCOL_MANAGER.md)
- Track Deep Gene Research in the ChatBox and review evidence-backed annotation ChangeSets in the Review Center. [Deep Gene Research](user-guides/USER_GUIDE.md#deep-gene-research)
- Organize projects with SQLite/FTS5 catalog history, provenance, portable handoff bundles, and separate persistent Memory vs. Knowledge Base domains. [Workspace Storage & Memory](user-guides/STORAGE_AND_MEMORY.md)
- Run automatic benchmarks with your ChatBox settings. [Benchmark Methods](reference/BENCHMARK_METHODS.md)

### Extensibility

- Build plugins with the VS Code-inspired extension host and Plugin API `2.0.0`.
- Expose plugin functions to AI tool calling.
- Serve and test marketplace plugins through `packages/marketplace-server/`.

### Command Line

- Run any built-in tool from a shell or script with `codexomics call <tool>`, or ask the agent with `codexomics chat`. `--json` prints one envelope with stable exit codes. It works whenever the app is open, with no MCP server or key. [Command-Line Interface](user-guides/CLI.md)
- Open the in-app **Command Line** window from the **CLI** toolbar button or **Tools → Command Line…** for completion, history, copy on select, and a shell command for every run. [Command Line Window](user-guides/CLI.md#command-line-window)

### MCP Integration

- Start Electron with the authenticated MCP listener to give clients access to genome windows. Use tools mode for direct calls or agent mode to delegate natural-language prompts to the ChatBox. [MCP Server Guide](user-guides/MCP_SERVER_GUIDE.md)
- ChatBox, MCP clients and the command line run tools through the same executor. [Tool Entry Points](architecture/TOOL_ENTRY_POINTS.md)

## Screenshots

### Genome browser

Feature track, GC content and skew, multi-track WIG data, the gene details sidebar, and the protein/sequence view.

![Genome browser overview](figures/genome-browser-overview.png)

### Read alignment and references

Coverage and base-resolution sequencing-read tracks alongside gene references and operons in the side panel.

![Aligned reads and references](figures/reads-and-references.png)

Base-level read pileup over a selected gene:

![Read alignment pileup](figures/read-alignment-pileup.png)

### Protein structures

AlphaFold structure lookup and an interactive 3D protein viewer, driven from the AI ChatBox.

![AlphaFold protein structure viewer](figures/protein-structure-alphafold.png)

### Primer design

Designed primers rendered directly on the sequence view.

![Primer design on the sequence track](figures/primer-design.png)

## Documentation Map

| Section              | Start here                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------- |
| New users            | [Getting Started](user-guides/GETTING_STARTED.md)                                           |
| Daily usage          | [User Guide](user-guides/USER_GUIDE.md)                                                     |
| Molecular cloning    | [Autonomous Molecular Cloning](user-guides/MOLECULAR_CLONING.md)                            |
| Wet-lab protocols    | [Protocol Manager](user-guides/PROTOCOL_MANAGER.md)                                         |
| Storage & memory     | [Workspace Storage & Memory](user-guides/STORAGE_AND_MEMORY.md)                             |
| Approvals & scope    | [Confirmation Preferences](user-guides/CONFIRMATION_PREFERENCES.md)                         |
| MCP clients          | [MCP Server Guide](user-guides/MCP_SERVER_GUIDE.md)                                         |
| Shell and scripts    | [Command-Line Interface](user-guides/CLI.md)                                                |
| Plugin users         | [Plugin Marketplace Guide](user-guides/PLUGIN_MARKETPLACE_GUIDE.md)                         |
| Developers           | [Developer Guide](developer-guides/DEVELOPER_GUIDE.md)                                      |
| AI coding assistants | [AI Assistant Guidelines](developer-guides/AI_ASSISTANT_GUIDELINES.md)                      |
| Architecture         | [Multi-Agent System](architecture/CodeXomics_Multi_Agent_System_Technical_Specification.md) |
| BLAST                | [BLAST Guide](reference/BLAST_GUIDE.md)                                                     |
| Benchmarks           | [Benchmark Methods](reference/BENCHMARK_METHODS.md)                                         |
| Current release      | [v0.800.0 Release Notes](release-notes/RELEASE_NOTES_v0.800.md)                             |

## Repository Links

- [GitHub Repository](https://github.com/Scilence2022/CodeXomics)
- [Issues](https://github.com/Scilence2022/CodeXomics/issues)
- [Discussions](https://github.com/Scilence2022/CodeXomics/discussions)
- [Releases](https://github.com/Scilence2022/CodeXomics/releases)
