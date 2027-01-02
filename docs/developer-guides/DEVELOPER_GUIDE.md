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

| Command                          | Purpose                                                   |
| -------------------------------- | --------------------------------------------------------- |
| `npm start`                      | Launch the Electron app                                   |
| `npm run dev`                    | Launch with developer tools                               |
| `npm run mcp-server`             | Start the standalone MCP server                           |
| `npm run start-with-mcp`         | Start Electron and MCP together                           |
| `npm run cli -- <command>`       | Run the `codexomics` CLI against the open app             |
| `npm run marketplace:start`      | Start the plugin marketplace server                       |
| `npm run start-full`             | Start Electron, MCP, and marketplace together             |
| `npm test`                       | Run Vitest tests                                          |
| `npm run lint`                   | Run ESLint                                                |
| `npm run tool-registry:generate` | Regenerate the manifest, surface inventory and tool names |
| `npm run tool-registry:validate` | Check live registrations and generated files              |
| `npm run version-sync`           | Synchronize version fields                                |
| `npm run version-validate`       | Validate version consistency                              |
| `npm run docs:serve`             | Preview the MkDocs site locally                           |
| `npm run docs:validate`          | Validate docs and build the site strictly                 |
| `npm run build`                  | Build the current platform                                |
| `npm run build:mac`              | Build macOS packages                                      |
| `npm run build:win`              | Build Windows packages                                    |
| `npm run build:linux`            | Build Linux packages                                      |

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
│           ├── chat/services/ # turn state, policy, dispatch and evidence
│           ├── editing/     # working copy and queued edit coordination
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
- `FileManager.js`, `MultiFileManager.js`, `ProjectManagerWindow.js`, `ProjectPersistenceService.js` - file and project workflows.
- `TrackRenderer.js` plus Canvas renderers - genome visualization.
- `PluginManagerV2.js`, `PluginMarketplace.js`, `PluginFunctionCallsIntegrator.js` - plugin lifecycle and AI-callable plugins.
- `LLMConfigManager.js`, `MultiAgentSettingsManager.js` - provider and agent settings.
- `BenchmarkManager.js`, `BenchmarkUI.js`, `benchmark-suites/` - benchmark execution and reporting.

### Following a Workspace Chat request

1. `WorkspaceChatHost` hosts user chat. `WorkspaceConversation` binds queued saves to a session ID and revision, even after the user switches conversations. The main process coordinates sessions in `workspace-chat-session-store.js`.
2. `ChatManager` binds the current turn to its targets. `ChatTurnRunner` requests each model round. `ConversationTranscriptService` budgets history and keeps assistant calls together with matching tool results. Provider translation belongs in `LLMConfigManager`. Compatible providers share one request builder. Model-specific effort settings live in `LLMReasoningProfiles`.
3. `ToolCallReview` handles confirmation. `LLMContextService` delegates repeat checks to `ToolExecutionPolicy`. `ToolExecutionService` dispatches approved calls. Workspace-local operations can run without a genome. Each live genome uses its own `GenomeToolExecutor`.
4. `TurnRequirements` compares requested effects with observed results. For a compound request, check each deliverable in `DesignTaskEvidence`. A report can fail to save even when an earlier step succeeded. `TurnRecovery` bounds retries. Use `RuntimeReceipt` for status and diagnostic codes without exposing raw arguments or private file paths.

For a stale target, compare the pinned `turnId`, `windowId` and `loadId` with the state returned by `src/main/ipc-workspace-chat.js`. A successful in-turn load can update the binding. An external reload must invalidate the old context. Document previews have an identity separate from their owner. Local search stays offline. Online results retain source references through `WorkspaceSearch` and `src/main/workspace-search.js`.

### Project records and workspace documents

| Change               | Start here                                                                        | Regression to check                                                                                       |
| -------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Project storage      | `ProjectXMLHandler`, `project-storage-route.js`, `project-catalog-migration.js`   | Open an existing JSON catalog and a fresh SQLite profile separately.                                      |
| Record review        | `ProjectExperiments`, `ProjectExperimentHistory`, `src/shared/report-evidence.js` | Switch projects during a draft save. Verify that a decision stays with its original version.              |
| Copy and handoff     | `project-handoff-bundle.js`, `project-lineage.js`                                 | Reject altered content and give an imported copy an independent identity.                                 |
| Skills and protocols | `SkillsManagerUI`, `SkillService`, `protocol-registry-service.js`                 | Inspect metadata before loading a guide. Review PDF import drafts before saving a user copy.              |
| Genome views         | `GenomeViewManager`, `editing/SequenceEditingCoordinator.js`                      | New views inherit display state and then diverge. Editing mode and undo history stay with the genome tab. |

See [Agent Skills](AGENT_SKILLS.md), [Storage and Memory](../user-guides/STORAGE_AND_MEMORY.md) and [Sequence Editing](../user-guides/USER_GUIDE.md#sequence-editing).

### Dynamic Tool Registry

The main process reads YAML under `tools_registry/` through `src/main/tool-registry-service.js`. The renderer consumes a snapshot through `DynamicToolsSnapshotAdapter`. YAML keywords drive retrieval. `FunctionCallsOrganizer` ingests names and aliases from the snapshot. `builtin_tools_integration.js` maps local handlers. The legacy `registry_manager.js` and `system_integration.js` remain for historical tests.

When a tool is missing, first check the [generated inventory](https://github.com/Scilence2022/CodeXomics/blob/main/tools_registry/generated/tool-surfaces.json). Then check the caller’s surface, credentials, active genome scope and selected tools for that turn. A mapping count includes aliases. The MCP inventory represents administrative access.

### MCP Server

Entry point: `src/mcp-server.js`.

`src/mcp-tools/ToolsIntegrator.js` combines custom modules with manifest tools marked `mcp_auto_expose: true`. Check both the YAML and any custom MCP schema when changing shared parameters.

Tools mode filters the MCP list by the authenticated key's permissions. Agent mode exposes only `codexomics_chat`, `list_genome_tabs`, and `switch_genome_tab`. Use the Electron listener for tools that need genome state. [MCP Server Guide](../user-guides/MCP_SERVER_GUIDE.md)

### Tool Entry Points

Workspace Chat, MCP and the CLI share `src/main/tool-gateway.js` for calls into genome windows. The gateway resolves targets, matches replies, handles deadlines and cancellation, and forwards agent progress. Calls delegated to a genome reach `ChatManager.executeToolByName()` there. Server-only MCP handlers and ChatBox-local tools stay with their respective hosts.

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

Project locks are resolved by `src/main/plugin-project-environments.js`. Validate the entire environment before replacing a binding. Test two projects using different versions of the same plugin. `PluginUiThemes` and `PluginTrackPresets` apply declarative data, including per-view palettes.

Plugin API version is `2.0.0` (an internal application interface). Downloaded JavaScript execution is blocked; metadata and trusted display fallbacks are not executable AI tools. See the [Plugin Development Guide](PLUGIN_DEVELOPMENT_GUIDE.md) for the current package contract.

## Adding A Tool

Follow the [canonical checklist](https://github.com/Scilence2022/CodeXomics/blob/main/Agents.md#2-adding-or-changing-tools).

1. Define the schema, keywords and intended surfaces in YAML. Register new categories in `tool_categories.yaml`.
2. Map local built-ins and add the service handler. For ChatBox-local calls, update both `chatboxLocalTools` and `WINDOW_ROUTING_EXCLUDED`. For MCP, choose manifest exposure or a custom handler.
3. Register the repeat policy in `ToolCapabilityPolicy`. Check read-only classification in `src/shared/tool-side-effects.js` and approval behavior separately.
4. Run `npm run tool-registry:generate` and `npm run tool-registry:validate`. Commit the generated manifest, surface inventory and `ToolNames.js` with their source changes.
5. Test retrieval, permitted calls and rejected calls for each affected entry point.

## Styling

Use vanilla CSS under `src/renderer/css/`. `ThemeManager.stylePresets` defines built-in styles. Midnight is the factory choice. Test macOS Light and macOS Dark independently. `themes/data-canvas.css` controls genome, plasmid and sequence backgrounds. Auto uses a light canvas under dark chrome and inherits light themes. Check explicit overrides across scheme changes.

Settings is a detachable workspace document. Add panels through `SettingsCenter.PANES` and `HOSTS`. Keep initialization in the existing manager and release resources in `leaveHost()`. Test reopening the pane after detaching the document and restarting the app.

## Testing

Vitest is configured by `vitest.config.mjs`.

Test folders:

- `test/unit/`
- `test/integration/`
- `test/mocks/`

Run focused tests from the repository root. Vitest accepts file paths after `--`.

```bash
npm test -- test/unit/mid-turn-scope-and-recovery.test.js test/unit/runtime-receipt.test.js
npm test -- test/unit/project-experiments.test.js test/unit/project-handoff-bundle.test.js
npm test -- test/unit/view-display-mode-inheritance.test.js test/unit/direct-sequence-edit.test.js
```

For benchmarks, compare results within the same `harness_mode`. In-app runs use production parity. Offline runs default to oracle assistance. Distinguish strict call traces from verified outcomes and keep multi-turn workspace fixtures isolated.

Broader checks:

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
