<div align="center">

# CodeXomics

### The AI-native genome browser

_Talk to your genome — AI agents drive the view and run the analysis._

[![Version](https://img.shields.io/badge/version-v0.800-blue.svg)](https://github.com/Scilence2022/CodeXomics/releases)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey.svg)](https://github.com/Scilence2022/CodeXomics/releases)
[![Electron](https://img.shields.io/badge/Electron-43.8.7-47848f.svg)](https://www.electronjs.org/)

CodeXomics is an AI-native genome browser — a cross-platform Electron desktop app where conversational AI agents drive the visualization and run real biological analyses, with built-in tool execution, plugin metadata management, and Model Context Protocol (MCP) integration.

Current source release: `0.800.0` (shown as `v0.800` in the app). See the [changelog](CHANGELOG.md#unreleased) for changes in the current source. The source version does not indicate that installers have been published.

[Website](https://scilence2022.github.io/CodeXomics/landing/) •
[中文 Landing Page](https://scilence2022.github.io/CodeXomics/landing/index-zh.html) •
[中文文档](https://scilence2022.github.io/CodeXomics/zh/) •
[Documentation](https://scilence2022.github.io/CodeXomics/) •
[Getting Started](docs/user-guides/GETTING_STARTED.md) •
[Developer Guide](docs/developer-guides/DEVELOPER_GUIDE.md) •
[MCP Server](docs/user-guides/MCP_SERVER_GUIDE.md) •
[Releases](https://github.com/Scilence2022/CodeXomics/releases)

</div>

---

## What CodeXomics Provides

CodeXomics combines an interactive genome browser with executable AI analysis. Load a genome, ask a question in the ChatBox, and let the app navigate the view, call bioinformatics tools, and return results in the same workspace.

- Browse FASTA and GenBank genomes and circular plasmids, overlay annotations, variants, SAM/BAM alignments, WIG, BigWig, and BedGraph tracks and operons, and organize work in `.prj.GAI` projects with SQLite/FTS5 catalog history, provenance, and portable handoff bundles. [Supported inputs](docs/user-guides/GETTING_STARTED.md#load-data) · [Storage & Memory](docs/user-guides/STORAGE_AND_MEMORY.md)
- Run BLAST, primer design, virtual restriction digest, gel simulation, protein structure lookup, and **Autonomous Molecular Cloning** (closed-loop design, 6-gate in-silico verification, auto-refinement, and full experimental design reports with gel SVG in workspace Markdown tabs) from unified Workspace Chat. [User Guide](docs/user-guides/USER_GUIDE.md) · [Molecular Cloning](docs/user-guides/MOLECULAR_CLONING.md)
- Import PDF drafts for review and manage kits and lab presets in the **Protocol Manager** (29 built-in protocols across 6 categories plus custom lab copies), reference protocols and linked project files with `@` in Workspace Chat, and insert versioned protocol references in Project Manager. [Protocol Manager](docs/user-guides/PROTOCOL_MANAGER.md)
- Edit a working copy immediately or queue steps for review and export to a separate GenBank file. Genome and plasmid views share editing mode within a tab. Run Deep Gene Research to create evidence-backed annotation ChangeSets for curator review. [Sequence editing](docs/user-guides/USER_GUIDE.md#sequence-editing) · [Annotation review](docs/developer-guides/AUTONOMOUS_ANNOTATION.md)
- Choose a cloud or OpenAI-compatible local model with token streaming and thinking-level controls, separate persistent Memory from the Knowledge Base, run the in-app benchmark, script workflows via the `codexomics` CLI, or connect MCP services. Downloaded plugin JavaScript execution remains blocked. [CLI](docs/user-guides/CLI.md) · [MCP Server Guide](docs/user-guides/MCP_SERVER_GUIDE.md)
- Use Skills Manager to inspect built-in workflows and author user skills. Keep project record reviews tied to a specific version and restore project-specific plugin versions. [Agent Skills](docs/developer-guides/AGENT_SKILLS.md) · [Plugin environments](docs/developer-guides/PLUGIN_DEVELOPMENT_GUIDE.md)

For a map of the implementation and focused tests, see the [Developer Guide](docs/developer-guides/DEVELOPER_GUIDE.md).

## Screenshots

<div align="center">

![Genome browser overview](docs/figures/genome-browser-overview.png)

_Genome browser: feature track, GC content and skew, multi-track WIG data, gene details sidebar, and the protein/sequence view._

![Aligned reads and references](docs/figures/reads-and-references.png)

_Base-resolution and coverage read alignment tracks alongside gene references and operons in the side panel._

![AlphaFold protein structure viewer](docs/figures/protein-structure-alphafold.png)

_AlphaFold structure lookup and interactive 3D protein viewer, driven from the AI ChatBox._

![Read alignment pileup](docs/figures/read-alignment-pileup.png)

_Base-level sequencing-read pileup over a selected gene._

![Primer design on the sequence track](docs/figures/primer-design.png)

_Designed primers rendered directly on the sequence view._

</div>

## Install

### Download

No public installer is currently available. Draft releases are not public downloads. Once verified installer assets are published, they will appear under **Assets** on [GitHub Releases](https://github.com/Scilence2022/CodeXomics/releases). Until then, [run from source](#build-from-source).

### Build From Source

Source builds require Node.js 22.12 or newer in the 22.x line and npm 10 or newer. Standalone tests also run on Node.js 20 after dependencies are installed.

```bash
git clone https://github.com/Scilence2022/CodeXomics.git
cd CodeXomics
npm install
npm start
```

Useful run modes:

```bash
npm run dev                       # Electron app with developer tools
npm run mcp-server                # Standalone MCP server, tools mode
npm run mcp-server -- --mode=agent
npm run start-with-mcp            # Electron app + MCP server
npm run marketplace:start         # Plugin marketplace server
npm run start-with-marketplace    # Electron app + marketplace server
npm run start-full                # Electron app + MCP server + marketplace
```

Build commands:

```bash
npm run build
npm run build:mac
npm run build:win
npm run build:linux
npm run build:all
```

## Quick Start

1. Launch CodeXomics from the [source checkout](#build-from-source) or from a published installer when one is available.
2. Open **Settings → Model Providers** (<kbd>⌘,</kbd> / <kbd>Ctrl+,</kbd>), save a provider, and choose the **Default Model**. The ChatBox model picker can override it for a conversation.
3. Load a reference with **File → Load File → Genome File** or open a `.prj.GAI` project with **File → Open Project**.
4. Add optional annotation, variant, reads, quantitative track, or operon files.
5. Ask the assistant to run concrete analyses, for example:

```text
Find all DNA polymerase genes.
Calculate GC content for the selected region.
Design primers around lacZ.
Clone lacZ into our loaded plasmid vector, verify all 6 gates, and export the bench report.
Calculate a 25 uL PCR mix using @NEB Q5 2X Master Mix for @plasmid.gbk.
Search AlphaFold for the selected protein.
Create a local BLAST database from the current genome.
Run a virtual restriction digest with EcoRI and simulate an agarose gel.
```

## Command Line

The `codexomics` CLI runs the same tools as ChatBox from a shell or script whenever the app is open; it does not need the MCP server or a key. Add `--json` for machine-readable output with stable exit codes.

```bash
npm run cli -- status
npm run cli -- call navigate_to_position --param chromosome=COLI-K12 --param start=360000 --param end=368000 --json
npm run cli -- chat "Where is lacZ?"
```

See the [Command-Line Interface guide](docs/user-guides/CLI.md).

## MCP Server

To give external clients access to the loaded genome, start Electron with its authenticated MCP listener.

```bash
export CODEXOMICS_MCP_MASTER_KEY='replace-with-at-least-16-random-characters'
npm run start-with-mcp
```

To delegate natural-language requests to the configured ChatBox model, start the app in agent mode.

```bash
CODEXOMICS_MCP_MODE=agent npm run start-with-mcp
```

Use the Streamable HTTP endpoint and send the server key as a bearer token.

```json
{
  "mcpServers": {
    "CodeXomics": {
      "url": "http://127.0.0.1:3002/mcp",
      "transportType": "streamable-http",
      "headers": {
        "Authorization": "Bearer YOUR_CODEXOMICS_MCP_KEY"
      }
    }
  }
}
```

Tools mode is the default and filters tools by credential permissions. Agent mode exposes `codexomics_chat`, `list_genome_tabs`, and `switch_genome_tab`. Standalone server development, scoped credentials, and legacy transports are covered in the [MCP Server Guide](docs/user-guides/MCP_SERVER_GUIDE.md).

## Architecture At A Glance

```text
CodeXomics/
├── src/
│   ├── main.js                    # Electron entry point
│   ├── main/                      # Extracted main-process modules
│   ├── preload.js                 # Context bridge and IPC surface
│   ├── version.js                 # Centralized application version
│   ├── data/protocols/            # 29 built-in commercial kit YAML protocols
│   ├── mcp-server.js              # MCP server entry point
│   ├── mcp-tools/                 # MCP tool modules
│   ├── bioinformatics-tools/      # Standalone HTML analysis windows
│   └── renderer/
│       ├── index.html
│       ├── renderer-modular.js
│       ├── css/                   # Vanilla CSS and theme presets
│       └── modules/
│           ├── Agents/            # Multi-agent runtime
│           ├── chat/              # Chat services and constants
│           ├── cloning/           # Closed-loop molecular cloning engine
│           ├── protocol/          # Deterministic wet-lab recipe evaluator
│           ├── core/              # Extension host infrastructure
│           ├── security/          # Sanitization and safety services
│           ├── tracks/            # Shared renderer infrastructure
│           └── benchmark-suites/  # AI benchmark suites
├── .agent/skills/                 # Built-in Agent Skills & experiment templates
├── tools_registry/                # Tool schemas and generated inventories
├── packages/marketplace-server/   # Plugin marketplace server
├── docs/                          # MkDocs / GitHub Pages source
├── test/                          # Vitest unit and integration tests
├── scripts/                       # Build, version, and packaging scripts
├── Agents.md                      # AI coding-agent rules
├── Memory.md                      # Project architecture memory
└── mkdocs.yml                     # GitHub Pages configuration
```

## Tool Registry

`ToolRegistryService` reads the [YAML categories](tools_registry/tool_categories.yaml) in the main process. `DynamicToolsSnapshotAdapter` selects tools for each ChatBox turn. The [generated inventory](tools_registry/generated/tool-surfaces.json) lists exact names and counts for the CLI, MCP and ChatBox-only tools. Scoped MCP credentials can narrow the list further.

Follow the [registration checklist](Agents.md#2-adding-or-changing-tools) and run `npm run tool-registry:generate` followed by `npm run tool-registry:validate` when changing tools.

## Documentation

GitHub Pages is built from `docs/` using MkDocs Material and configured by [mkdocs.yml](mkdocs.yml). Root-level project context is maintained in:

- [Agents.md](Agents.md) for AI coding-agent operating rules.
- [Memory.md](Memory.md) for architectural context and historical decisions.
- [docs/index.md](docs/index.md) for the public documentation landing page.

Do not edit generated `site/` output directly. Update files under `docs/` and rebuild Pages from source.

Install the documentation dependencies in a Python environment, then preview or validate the site.

```bash
python -m pip install 'mkdocs>=1.6,<2' mkdocs-material mkdocs-minify-plugin
npm run docs:serve      # Preview at http://127.0.0.1:8000
npm run docs:validate   # Check version/docs consistency and build strictly
```

The [Documentation workflow](.github/workflows/docs.yml) validates pull requests and publishes the site from `main`. See the [Developer Guide](docs/developer-guides/DEVELOPER_GUIDE.md#documentation) for editing and release conventions.

## Development

```bash
npm test                  # Vitest unit and integration suites
npm run lint              # ESLint
npm run version-validate  # Version consistency checks
npm run docs:validate     # Documentation consistency and strict MkDocs build
```

The project uses vanilla JavaScript, vanilla CSS, Electron, Node.js, D3, DOMPurify, NGL, js-yaml, Vitest, and npm workspaces. TypeScript, React, TailwindCSS, Bootstrap, and atomic CSS frameworks are not part of the application stack.

## Contributing

Before making code changes, read:

- [Agents.md](Agents.md) for repository-specific AI assistant rules.
- [Memory.md](Memory.md) for current architecture and project history.
- [Developer Guide](docs/developer-guides/DEVELOPER_GUIDE.md) for setup and extension points.

Use conventional commit messages. For documentation-only changes, prefer `docs(scope): summary`.

## License

CodeXomics is released under the [MIT License](LICENSE).
