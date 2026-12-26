# CodeXomics Developer Guide

This guide summarizes the current CodeXomics development workflow and architecture. For agent-specific rules, read [AI Assistant Guidelines](AI_ASSISTANT_GUIDELINES.md) and the canonical root [`Agents.md`](https://github.com/Scilence2022/CodeXomics/blob/main/Agents.md).

## Prerequisites

- Node.js 22.12 or newer in the 22.x line.
- npm 10 or newer.
- Git.
- Platform build tools required by Electron Builder for your operating system.

Current source builds use Electron `43.8.7`. CI also runs standalone tests on Node.js 20 after installing dependencies with Node.js 22. See [Build Instructions](build-instructions.md).

## Setup

```bash
git clone https://github.com/Scilence2022/CodeXomics.git
cd CodeXomics
npm install
npm start
```

Development mode:

```bash
npm run dev
```

## Commands

| Command                     | Purpose                                       |
| --------------------------- | --------------------------------------------- |
| `npm start`                 | Launch the Electron app                       |
| `npm run dev`               | Launch with developer tools                   |
| `npm run mcp-server`        | Start the standalone MCP server               |
| `npm run start-with-mcp`    | Start Electron and MCP together               |
| `npm run cli -- <command>`  | Run the `codexomics` CLI against the open app |
| `npm run marketplace:start` | Start the plugin marketplace server           |
| `npm run start-full`        | Start Electron, MCP, and marketplace together |
| `npm test`                  | Run Vitest tests                              |
| `npm run lint`              | Run ESLint                                    |
| `npm run version-sync`      | Synchronize version fields                    |
| `npm run version-validate`  | Validate version consistency                  |
| `npm run docs:serve`        | Preview the MkDocs site locally               |
| `npm run docs:validate`     | Validate docs and build the site strictly     |
| `npm run build`             | Build the current platform                    |
| `npm run build:mac`         | Build macOS packages                          |
| `npm run build:win`         | Build Windows packages                        |
| `npm run build:linux`       | Build Linux packages                          |

## Source Tree

```text
CodeXomics/
├── src/
│   ├── main.js
│   ├── main/
│   ├── preload.js
│   ├── version.js
│   ├── cli/                 # codexomics CLI client and tokenizer
│   ├── cli-console.*        # in-app Command Line window
│   ├── shared/              # modules shared by main, renderer and CLI
│   ├── data/protocols/      # 29 built-in commercial kit YAML protocols
│   ├── mcp-server.js
│   ├── mcp-tools/
│   ├── bioinformatics-tools/
│   └── renderer/
│       ├── index.html
│       ├── renderer-modular.js
│       ├── css/
│       └── modules/
│           ├── cloning/     # closed-loop molecular cloning engine
│           └── protocol/    # deterministic wet-lab recipe evaluator
├── .agent/skills/           # built-in Agent Skills & experiment templates
├── bin/codexomics.js        # CLI entry point
├── tools_registry/          # dynamic YAML tool registry & generated manifest
├── packages/marketplace-server/
├── docs/
├── test/
├── scripts/
├── Agents.md
├── Memory.md
└── mkdocs.yml
```

## Architecture

### Electron Boundary

- `src/main.js` owns app lifecycle and BrowserWindow creation.
- `src/main/` contains extracted main-process modules for windows, menus, MCP lifecycle, IPC, project IPC, the shared `tool-gateway.js`, the CLI control socket (`cli-control-server.js`), the Command Line window (`cli-console.js`), `protocol-registry-service.js`, `skill-registry-service.js`, `skill-experiment-catalog.js`, and unified Workspace Chat/host coordination (`ipc-workspace-chat.js`, `workspace-host-manager.js`, `workspace-projects.js`).
- `src/preload.js` exposes safe APIs across the context bridge.
- Renderer code should not reach directly into Node APIs when a preload or IPC path exists.

### Renderer Modules

Most app behavior lives in `src/renderer/modules/`.

High-impact modules:

- `ChatManager.js` - LLM orchestration and dynamic tool prompt assembly.
- `MultiAgentSystem.js` - agent scoring and routing.
- `FileManager.js`, `MultiFileManager.js`, `ProjectManager.js` - file and project workflows.
- `TrackRenderer.js` plus Canvas renderers - genome visualization.
- `PluginManagerV2.js`, `PluginMarketplace.js`, `PluginFunctionCallsIntegrator.js` - plugin lifecycle and AI-callable plugins.
- `LLMConfigManager.js`, `MultiAgentSettingsManager.js` - provider and agent settings.
- `BenchmarkManager.js`, `BenchmarkUI.js`, `benchmark-suites/` - benchmark execution and reporting.

### Chat Services

Tool execution is split into focused services under `src/renderer/modules/chat/services/`:

- `ToolExecutionService.js` and `GenomeToolExecutor.js`
- `ConversationTranscriptService.js`
- `WorkspaceConversation.js`, `WorkspaceProtocolReferences.js`, `WorkspaceFileService.js`
- `LLMContextService.js`
- `IntentParserService.js`
- `TaskService.js`
- `FileOperationService.js`
- `AnnotationService.js`
- `ProteinService.js`
- `BlastService.js`
- `GenomeAnalysisService.js`
- `PrimerService.js`
- `CloningService.js` and `ProtocolService.js`
- `RestrictionDigestService.js`
- `GelElectrophoresisService.js`
- `UIService.js`

Use existing services before adding new ChatManager logic.

### Dynamic Tool Registry

The registry is rooted at `tools_registry/`.

Important files:

- `registry_manager.js` loads and scores YAML tools.
- `system_integration.js` merges built-in, registry, MCP, and plugin tools.
- `builtin_tools_integration.js` maps local built-ins to ChatManager/service methods.
- `tool_categories.yaml` describes categories.

The ChatBox registry and MCP tool set have separate inventories. See the current counts and tool registration checklist in [Agents.md](https://github.com/Scilence2022/CodeXomics/blob/main/Agents.md#2-adding-or-changing-tools).

### MCP Server

Entry point: `src/mcp-server.js`.

Tool modules live under `src/mcp-tools/`:

- navigation
- sequence
- evo2
- protein
- database
- data
- pathway
- action
- utility
- file
- track
- primer
- annotation

Tools mode filters the MCP list by the authenticated key's permissions. Agent mode exposes only `codexomics_chat`, `list_genome_tabs`, and `switch_genome_tab`. Use the Electron listener for tools that need genome state. [MCP Server Guide](../user-guides/MCP_SERVER_GUIDE.md)

### Tool Entry Points

Tools have three entry points: ChatBox (the in-app model), the MCP server (external AI clients), and the command line (people and scripts, in a terminal or the Command Line window). All of them end in `ChatManager.executeToolByName()` in a genome window; MCP and the CLI reach it through `src/main/tool-gateway.js`, which resolves the target window and owns the `mcp-tool-call` round trip, deadlines, cancellation and agent progress.

The CLI does not depend on the MCP server. `src/main/cli-control-server.js` listens on a per-user socket whenever the app runs and lists the built-in tools whose YAML `surfaces` include `cli`. See [Tool Entry Points](../architecture/TOOL_ENTRY_POINTS.md) for the design and the [Command-Line Interface](../user-guides/CLI.md) for the user contract.

### Plugin System

The plugin architecture is centered on:

- `src/renderer/modules/core/ExtensionService.js`
- `src/renderer/modules/core/ExtensionHost.js`
- `src/renderer/modules/core/ContributionRegistry.js`
- `src/renderer/modules/core/CommandRegistry.js`
- `src/renderer/modules/PluginManagerV2.js`
- `src/renderer/modules/PluginSecurityValidator.js`
- `packages/marketplace-server/`

Plugin API version is `2.0.0` (an internal application interface). Downloaded JavaScript execution is blocked; metadata and trusted display fallbacks are not executable AI tools. See the [Plugin Development Guide](PLUGIN_DEVELOPMENT_GUIDE.md) for the current package contract.

## Adding A Tool

Use the complete checklist in root `Agents.md`. The short version:

1. Add a YAML schema in `tools_registry/<category>/` with `description`, `parameters`, `keywords`, optional `surfaces`, and optional `mcp_auto_expose: true`.
2. Add the built-in mapping in `tools_registry/builtin_tools_integration.js` if the app can execute it locally.
3. Wire execution through an existing service under `src/renderer/modules/chat/services/` or `ChatManager.executeLocalTool()`.
4. Add an explicit policy in `ToolCapabilityPolicy.js` and verify read-only classification in `src/shared/tool-side-effects.js`.
5. Run `npm run tool-registry:generate` to regenerate `tools_registry/generated/tool-registry-manifest.json` and `ToolNames.js` (never hand-edit `ToolNames.js`).
6. Run `npm run tool-registry:validate` to verify bidirectional registry consistency.
8. Add an explicit policy in `LLMContextService.shouldAllowToolExecution()`.
9. Decide the entry points: without `surfaces` in the YAML the tool reaches ChatBox, MCP and the CLI; add `surfaces: [chatbox]` for tools that only make sense to the in-app model. Name tools that only read with a read-only prefix (`get_`, `list_`, `search_`, …) so the CLI can run them during a ChatBox turn.
10. Add focused tests for registry, routing, and execution behavior.

## Styling

CodeXomics uses vanilla CSS.

- Shared CSS lives in `src/renderer/css/`.
- Theme preset overrides live in `src/renderer/css/themes/`.
- Current preset CSS files: `professional.css`, `minimal.css`, `pastel.css`, `elegant.css`, `midnight.css`.
- Do not add TailwindCSS, Bootstrap, or atomic CSS frameworks unless explicitly requested.

## Testing

Vitest is configured by `vitest.config.mjs`.

Test folders:

- `test/unit/`
- `test/integration/`
- `test/mocks/`

Common focused checks:

```bash
npm test
npm run lint
npm run version-validate
```

## Documentation

MkDocs source lives in `docs/` and is configured by `mkdocs.yml`.

Do:

- Update `docs/index.md` for public landing-page changes.
- Add user content under `docs/user-guides/`.
- Add implementation content under `docs/developer-guides/`.
- Add deep architecture content under `docs/architecture/`.
- Keep root `README.md`, `Agents.md`, and `Memory.md` accurate.
- Keep semantic version, compact display version, and MkDocs release label distinct and synchronized.

Do not:

- Edit generated `site/` output directly.
- Point MkDocs nav at root-level files outside `docs/`.
- Hand-edit generated content on the `gh-pages` branch.

Install the Python dependencies used by the Documentation workflow. Run validation before committing documentation or release metadata changes.

```bash
python -m pip install 'mkdocs>=1.6,<2' mkdocs-material mkdocs-minify-plugin
npm run docs:validate
npm run docs:serve
```

Validation checks version and runtime markers, navigation targets, and Markdown links and anchors in the strict MkDocs build. The [Documentation workflow](https://github.com/Scilence2022/CodeXomics/blob/main/.github/workflows/docs.yml) runs the same command on pull requests and deploys the site from `main`.

## Contribution Notes

- Keep changes scoped.
- Preserve user changes in the working tree.
- Use conventional commit messages.
- For docs-only changes, use `docs(scope): summary`.
- Run the most relevant checks before committing.
