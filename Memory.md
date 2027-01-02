# CodeXomics Project Memory - v0.800.0

This document preserves project context, architectural decisions, implementation constraints, and discovered knowledge for agents working on CodeXomics.

## 1. Project Context

CodeXomics is an AI-native genome browser (a bioinformatics desktop application) built with Electron, Node.js, vanilla JavaScript, vanilla CSS, D3, and specialized bioinformatics libraries. It combines genome visualization, AI-assisted tool execution, MCP integration, plugin infrastructure, and documentation through MkDocs.

Current version sources:

- `package.json`: `0.800.0`
- `src/version.js`: major `0`, minor `800`, patch `0`, no prerelease suffix
- Display version: `v0.800`
- Documentation release label: `v0.800.0`
- Runtime baseline: Electron `43.8.7`, Node.js 22.12+ and npm 10+ for installs and builds. Standalone tests run on Node.js 20 and 22.

Core entry points:

- Electron main process: `src/main.js`
- Extracted main-process modules: `src/main/`
- Preload/context bridge: `src/preload.js`
- Renderer bootstrap: `src/renderer/renderer-modular.js`
- Main UI: `src/renderer/index.html`
- MCP server: `src/mcp-server.js`
- Public documentation source: `docs/`
- GitHub Pages config: `mkdocs.yml`

## 2. Repository Structure

- `src/main.js` - Electron startup, BrowserWindow creation, and app lifecycle.
- `src/main/` - Extracted main-process modules:
  - `window-registry.js`
  - `menu-builder.js`
  - `window-management.js`
  - `mcp-lifecycle.js`
  - `ipc-handlers.js`
  - `project-ipc.js`
  - `tool-gateway.js` - shared genome dispatch for Workspace Chat, MCP and CLI.
  - `cli-control-server.js` - the CLI's local socket; starts with the app.
  - `cli-console.js` - the in-app Command Line window.
  - `protocol-registry-service.js` - main-process registry for built-in and user wet-lab protocols (`src/data/protocols/` + `<userData>/protocols/`).
  - `skill-registry-service.js`, `skill-experiment-catalog.js` - main-process Agent Skills and read-only experiment catalog indexing/parsing.
  - `ipc-workspace-chat.js`, `workspace-host-manager.js`, `workspace-projects.js` - unified Workspace Chat, multi-tab workspace host, and project catalog coordination.
- `src/cli/` - the `codexomics` client (`codexomics-cli.js`) and command-line tokenizer; `bin/codexomics.js` is the entry point.
- `src/shared/` - modules shared by main, renderer and CLI (`tool-side-effects.js`, `cli-control-paths.js`, …).
- `src/renderer/modules/` - Renderer application logic.
  - `ChatManager.js` - LLM orchestration and dynamic tool injection.
  - `MultiAgentSystem.js` - Agent selection, scoring, and routing.
  - `MemorySystem.js` - Multi-layer memory/caching.
  - `TrackRenderer.js`, `CanvasGenesRenderer.js`, `CanvasReadsRenderer.js`, `CanvasSequenceRenderer.js` - Genome rendering.
  - `GenomeTabManager.js` groups independent genome windows into tabs.
  - `GenomeViewManager.js`, `GenomeNavigationBar.js`, `NavigationManager.js` - navigation and per-genome view state.
  - `ThemeManager.js`, `GeneralSettingsManager.js` - style presets and UI settings.
  - `SettingsCenter.js` - the Settings window; adopts every settings modal (see Agents.md section 9a).
  - `PluginManagerV2.js`, `PluginMarketplace.js`, `PluginFunctionCallsIntegrator.js` - plugin lifecycle and AI-callable plugin functions.
  - `BenchmarkManager.js`, `BenchmarkUI.js`, `BenchmarkReportGenerator.js` - benchmark orchestration and reporting.
- `src/renderer/modules/chat/`
  - `constants/ToolNames.js` - central tool-name constants.
  - `constants/DefaultSettings.js` - default app/LLM settings.
  - `services/` - extracted services for tool execution (`ToolExecutionService`, `GenomeToolExecutor`), workspace conversations (`WorkspaceConversation`, `WorkspaceProtocolReferences`, `WorkspaceFileService`), context, files, annotations, protein, BLAST, genome analysis, cloning (`CloningService`), protocols (`ProtocolService`), UI, tasks, and primer/digest/gel logic.
- `src/renderer/modules/cloning/` - closed-loop molecular cloning planner, 6-gate verifier, refiner, artifact store, and bench protocol/report generator.
- `src/renderer/modules/protocol/` - deterministic `ProtocolRecipeEvaluator` for wet-lab reaction mix calculations.
- `src/data/protocols/` - 29 built-in commercial kit and enzyme YAML protocols across 6 categories.
- `.agent/skills/` - 5 built-in Agent Skills (`autonomous_experiment_design`, `primer_design`, `molecular_cloning`, `protocol_catalog`, `protocol_reference_audit`) and 6 inactive experiment catalog templates under `templates/experiments/`.
- `src/renderer/modules/core/` - VS Code-inspired extension infrastructure:
  - `ExtensionService.js`, `ExtensionHost.js`, `ExtensionContext.js`
  - `ContributionRegistry.js`, `CommandRegistry.js`
  - `ActivationEventsService.js`, `ExtensionManifest.js`
  - `ServiceContainer.js`, `Disposable.js`, `ErrorHandler.js`, `NotificationService.js`
- `src/renderer/modules/security/SanitizeService.js` - DOMPurify-backed HTML sanitization.
- `src/renderer/modules/tracks/` - extracted track-rendering helpers:
  - `GeneShapeCreators.js`
  - `CanvasRendererBase.js`
- `src/renderer/modules/export/GenBankExporter.js` - consolidated GenBank export.
- `src/mcp-tools/` - MCP tool definitions and routing modules.
- `tools_registry/` - dynamic YAML tool registry at repository root.
- `packages/marketplace-server/` - plugin marketplace package.
- `docs/` - MkDocs/GitHub Pages Markdown source.
- `test/` - Vitest unit and integration tests.

## 3. Dynamic Tool Registry

The registry is rooted at `tools_registry/`, not under `src/`.

Important files:

- `src/renderer/modules/DynamicToolsSnapshotAdapter.js` - merges built-in, registry, MCP, and plugin tools; deduplicates; builds prompts.
- `tools_registry/builtin_tools_integration.js` - authoritative `builtInToolsMap` for local built-in tools.
- `src/main/tool-registry-service.js` - loads and validates the runtime YAML registry. The legacy registry manager and system integration modules remain for historical tests.
- `tools_registry/tool_categories.yaml` - category metadata.

[Generated surface inventory](tools_registry/generated/tool-surfaces.json) records the shipped counts. A mapping can be an alias, a schema can lack a local handler, and the administrative MCP list can exceed a scoped client’s list. Use `npm run tool-registry:validate` to compare the generated files with live registrations.

Tool classification rules:

1. If a tool name exists in `builtInToolsMap`, classify it as built-in.
2. Tools not in `builtInToolsMap` are extended/external unless another source promotes them.
3. Built-in source wins during deduplication.
4. Built-in parameter descriptions should be enriched from YAML definitions.

## 4. Tool Execution Pipeline

`ChatManager.executeToolByName()` delegates to `ToolExecutionService.execute()`.

Workspace Chat pins its target at turn start. `ToolExecutionService._dispatch()` checks caller restrictions and routes genome calls through the gateway before resolving local handlers. Registered services precede optional agent routing. Once an agent accepts a call, even an error or empty response ends that invocation. Remaining lookups cover MCP servers, eligible plugin functions, actions and local fallbacks.

`LLMContextService.shouldAllowToolExecution()` delegates repeat decisions to `ToolExecutionPolicy`, which uses `ToolCapabilityPolicy` for categories. `ToolCallReview` handles user confirmation separately. A repeatable tool can still require approval.

Key policy memory:

- Unknown tools fall through to a same-parameters duplicate block.
- Re-runnable tools need explicit policy categories.
- Primer design and benchmark tools need explicit policies because users commonly re-run them.
- `wasToolExecutedSuccessfully()` reads structured execution records from `ConversationTranscriptService`. Assistant calls and matching results replay together in the provider's native protocol when all call IDs are available.

### Turn lifecycle and failure diagnosis

- `ChatManager` owns target binding, cancellation and receipt finalization. `ChatTurnRunner` runs provider rounds. `ConversationTranscriptService` groups calls with their results, records executions and trims history against the current model budget.
- For a missing tool, inspect the snapshot, selected names and target scope. A rejected unadvertised name can trigger bounded expansion. Opening a genome during the turn can also unlock previously inapplicable tools and refresh target schemas.
- For a target mismatch, compare the turn’s window IDs and load IDs in `src/main/ipc-workspace-chat.js`. An authorized in-turn load can change the pinned load, including when `open_construct_in_tab` populates a blank tab. A load outside the turn still invalidates stale context.
- `TurnRequirements` and `DesignTaskEvidence` distinguish a requested effect from a completed invocation. A successful design can still lack a requested tab or saved report. Keep failed substeps and diagnostic codes available to `TurnRecovery`. `RuntimeReceipt` exposes bounded observations and excludes arbitrary tool payloads.

## 5. Multi-Agent System

Runtime agents:

- `CoordinatorAgent` - decomposition, workflow orchestration, integration.
- `AnalysisAgent` - sequence and region analysis.
- `DataAgent` - file/data retrieval and export workflows.
- `NavigationAgent` - browser state and genomic navigation.
- `ExternalAgent` - biological databases and external APIs.
- `PluginAgent` - plugin discovery and invocation.
- `DeepResearchAgent` - multi-source research synthesis.

Selection has two phases:

1. `AgentBase.canExecute()` filters candidate agents through `toolMapping` or capabilities.
2. `MultiAgentSystem.calculateAgentScore()` scores historical performance, resource availability, context relevance, and `isSpecializedAgent()` bonus.

Important distinction:

- Agent `toolMapping` determines eligibility.
- `MultiAgentSystem.isSpecializedAgent()` determines the +100 specialization bonus.
- Keep those mappings aligned when adding tools.

## 6. MCP Server

Entry point: `src/mcp-server.js`.

Tool modules:

- `navigation/NavigationTools.js`
- `sequence/SequenceTools.js`
- `evo2/`
- `protein/ProteinTools.js`
- `database/DatabaseTools.js`
- `data/DataTools.js`
- `pathway/PathwayTools.js`
- `action/ActionTools.js`
- `utility/UtilityTools.js`
- `file/FileTools.js`
- `track/TrackSettingsTools.js`
- `primer/PrimerTools.js`
- `annotation/AnnotationTools.js`
- `utility/AgentChatTools.js`

Modes:

- Tools mode exposes the MCP tool set, filtered by credential permissions.
- Agent mode exposes 3 tools: `codexomics_chat`, `list_genome_tabs`, `switch_genome_tab`.
- Mode priority: CLI argument, `CODEXOMICS_MCP_MODE`, `authConfig.mode`, then default `tools`.
- Agent mode uses the same ChatBox `sendToLLM()` pipeline as in-app user input.
- Agent mode timeout is 120 seconds; tools mode timeout is 30 seconds.

- Streamable HTTP uses `/mcp` and legacy SSE uses `/sse` on port `3002`. The WebSocket compatibility listener uses port `3003`.
- Start with `npm run start-with-mcp` for access to Electron genome windows through main-process IPC. The standalone server supports server-side development.

### Command Line And ToolGateway

- Workspace Chat, MCP and the CLI reach genome windows through `ToolGateway` and the target renderer’s `InternalMCPServer`. Workspace-local tools stay in the chat host. See [Tool Entry Points](docs/architecture/TOOL_ENTRY_POINTS.md).
- The default CLI transport works independently of MCP. Terminal users can select MCP with `--url`. `CliControlServer` listens on `~/.codexomics/cli.sock` (named pipe on Windows) with a per-launch token; over-long socket paths fall back to the user temp directory.
- The CLI catalog is built-in tools whose YAML `surfaces` include `cli` (see the [generated inventory](tools_registry/generated/tool-surfaces.json) for counts). MCP tools mode advertises administrative tools (enforcing `surfaces` from the manifest and including `mcp_auto_expose: true` tools).
- CLI calls are marked `source: 'cli'` and `mutating`; mutating ones are refused (`BUSY`) during a ChatBox turn.
- Fixed alongside: `InternalMCPServer` started after a fixed 200 ms delay and could miss its script on a cold start, leaving every MCP genome call to time out; it now waits for the script. The preload bridge blocked `mcp-agent-progress`, so agent progress never reached MCP clients. The dead `tool-execution` / `execute-tool-request` IPC route was removed.

## 7. LLM Configuration

Manager: `src/renderer/modules/LLMConfigManager.js`.

The provider modal supports OpenAI, Google, DeepSeek, Moonshot (Kimi), GLM (Zhipu), Qwen (DashScope), xAI (Grok), Mistral, Groq, Together AI, Doubao (Ark), Fireworks AI, Perplexity, NVIDIA NIM, SiliconFlow, OpenRouter, MiniMax (Global and CN), Zhongkeyu, and a custom OpenAI-compatible endpoint.

Rules:

- The Custom Endpoint base URL field is `localEndpoint`.
- Cloud provider base URLs are `{provider}BaseUrl`.
- Provider model dropdowns use an "Other (specify below)" option plus a hidden custom model input group.
- The "Default Model" tab (`data-provider="models"`) writes `modelTypes.main` (`mainProvider` / `mainModel` / `mainCustomModel` element ids); `testConnection()` must not run against it.
- Google tests use `v1beta`. Gemini translates the canonical transcript at the provider boundary. Compatible providers share `OPENAI_COMPATIBLE_PROVIDERS` and the same request builder. `LLMReasoningProfiles` maps effort to supported model options.
- `getModelCatalog()` combines shipped labels, remote lists and custom defaults for the composer and Default Model pane. Opening provider settings from Workspace Chat targets the workspace Settings document.

## 8. Visualization And Track State

Rendering stack:

- SVG track rendering through `TrackRenderer.js`.
- Canvas paths for dense gene, read, and sequence displays.
- Shared boilerplate in `CanvasRendererBase.js`.
- Gene shapes extracted to `GeneShapeCreators.js`.

A new internal view inherits the current display mode, visible tracks, filters, plasmid geometry and panel layout. `GenomeViewManager` then keeps these independent, including across save and restore. The underlying sequence and edit history belong to the genome tab. Search results carry a revision so a restored sidebar can discard hits invalidated by edits.

Annotation track memory:

- Custom annotation tracks are stored in `genomeBrowser.annotationTracks`.
- Internal IDs look like `annotation_track_123`.
- Rendering and visibility use the prefixed ID `annotation_${at.id}`.
- `visibleTracks` must contain the full prefixed ID.
- DOM `data-track-type` must match the full prefixed ID to avoid losing custom tracks during order updates.
- `GenomeViewManager` must persist both annotation track data and `visibleTracks`.

View title/navigation memory:

- Position title mode: `Chromosome:start-end`.
- Gene title mode: `Gene: <name>`.
- `source === 'ruler'` switches to position mode.
- Zoom/drag/navigation should preserve gene mode unless intentionally switching.

## 9. Plugin And Extension System

CodeXomics uses a VS Code-inspired extension host and plugin lifecycle:

- `ExtensionService` handles activation.
- `ExtensionHost` and `ExtensionContext` provide execution context.
- `ContributionRegistry` and `CommandRegistry` manage contributions and commands.
- `PluginManagerV2` handles plugin lifecycle.
- `PluginFunctionCallsIntegrator` exposes plugin functions to AI tool calling.
- `PluginSecurityValidator`, `PluginDependencyResolver`, `PluginResourceManager`, and `PluginUpdateManager` support validation, dependencies, resources, and updates.
- `packages/marketplace-server/` serves marketplace data.

Plugin API version: `2.0.0`. The Settings marketplace persists sources across windows. `ProjectPluginLocks` and `src/main/plugin-project-environments.js` resolve versions per project and check integrity and publisher identity. `PluginUiThemes` and `PluginTrackPresets` consume declarative contributions. Installing a theme or palette grants no permission to run downloaded JavaScript.

## 10. UI Theme System

Theme manager: `src/renderer/modules/ThemeManager.js`.

CSS source:

- `src/renderer/css/base.css`
- `src/renderer/css/components.css`
- Feature-specific CSS files in `src/renderer/css/`
- Theme preset files in `src/renderer/css/themes/`

`ThemeManager` defines AI Dynamic, Professional, Minimal, Elegant Gray, Midnight, Glacier, Pastel, Amy, Red, macOS Light and macOS Dark presets. Midnight is the factory choice. Saved appearance takes precedence.

`data-canvas.css` styles genome, plasmid and sequence surfaces separately from application chrome. In Auto, dark styles use a light canvas and light styles inherit the theme. Switching between light and dark schemes via `switchStyle` resets an explicit canvas choice to Auto. `style-accents.css` supplies shared overrides.

## 11. Sequence Editing Vs. Task Checklist

`editing/SequenceEditingCoordinator.js` synchronizes Browse, Immediate and Queue across the genome toolbar, plasmid view and sequence panel. `DirectSequenceEditSession` holds the working copy. Immediate changes suspend pending steps. Converting changes into queued steps requires a successful replay check. ChatBox and external edit commands use the queue.

Two similarly named systems must remain separate:

- Queued sequence editing actions are managed by `ActionManager`.
- Task checklist items track AI workflow progress and are managed by `TaskService`.

Sequence tools include `copy_sequence`, `cut_sequence`, `paste_sequence`, `delete_sequence`, `insert_sequence`, `replace_sequence`, `get_action_list`, `clear_actions`, and `execute_actions`.

Task tools include `add_task`, `update_task`, `list_tasks`, `clear_tasks`, and `delete_task`.

Never use `execute_actions` for checklist items.

## 12. Documentation System

GitHub Pages is built from `docs/` through MkDocs Material.

Important files:

- `mkdocs.yml` - site metadata, theme, plugins, validation, and nav.
- `docs/index.md` - public landing page.
- `docs/user-guides/` - user-facing usage docs.
- `docs/developer-guides/` - contributor and implementation docs.
- `docs/architecture/` - deep technical architecture.
- `docs/reference/` - focused reference guides.
- `docs/release-notes/` - release materials.
- Root `README.md` - repository landing page.
- Root `Agents.md` - AI coding-agent rules.
- Root `Memory.md` - this architectural memory.

Do not treat `site/` as source.

Validation and deployment:

- `npm run docs:validate` checks canonical/public version alignment and runs `mkdocs build --strict`.
- `.github/workflows/docs.yml` runs the same checks on documentation pull requests and on `main`. The strict build rejects broken Markdown links and anchors. The workflow publishes to GitHub Pages from `main`.
- `npm run docs:deploy` builds the site and pushes the generated `gh-pages` branch. The repository's active Pages source is the Actions deployment from `main`.
- The live site is `https://scilence2022.github.io/CodeXomics/`.

## 13. Recent Engineering Memory

See the [changelog](CHANGELOG.md#unreleased) for changes since the `0.800.0` tag.

Release engineering memory:

- LLM API keys use Electron `safeStorage` through `src/main/secret-store.js`.
- Config sections without a file of their own persist through `preferences.json` (`ConfigManager.PREFERENCE_SECTIONS`); before it existed, search, track, agent, MCP-server and skill settings were lost on restart.
- Structured logging and crash capture live in `src/main/logging.js`.
- Auto-update support uses `electron-updater`, with release publishing configured for GitHub.
- CI validates lint, versions, tool-registry consistency, test coverage, and an unpacked packaging smoke build.
- The Playwright Electron smoke suite is available through `npm run test:e2e`; the Electron workflow runs on eligible pull requests and can also be started manually.

Security hardening and renderer boundary:

- Renderer `require()` is intentionally restricted in `src/preload.js`. The renderer may use safe compatibility shims for limited `path` and `os` helpers, but direct `fs` and `child_process` access must remain blocked.
- File and directory checks that need filesystem access should go through main-process IPC, especially `get-file-info`, `read-file`, `write-file`, and `ensure-directory`.
- `src/main/security-utils.js` now centralizes secure web preferences and renderer CSP injection. Do not reintroduce `unsafe-eval` or direct renderer Node access to make a feature work.
- `src/preload.js` maintains explicit allowlists for invoke/listen/send IPC channels. If a legitimate renderer channel is blocked, add it to the appropriate allowlist rather than exposing raw `ipcRenderer`.

Workspace startup and search:

- `workspace-host-manager.js` coordinates tab placement, including detachable Settings. The shared Workspace Chat host can run without genome services. Keep document identity separate from the owning genome and recheck selection before consuming a preview.
- `WorkspaceSearch.js` and `src/main/workspace-search.js` support local and online search. Local mode avoids outbound searches. Source identifiers and citation references stay attached to the selected results. Reject stale turns and unrecognized references.

Primer subsystem architecture (redesigned):

- Primers are oligos, NOT gene features. Identity (name, sequence, tags, notes, optional 5' tail, optional pinned sites, pairs) is owned by `PrimerManager` and persisted in the per-genome `.CodeXomics` sidecar (`primers` and `primerPairs` keys) — never written into the genome file. `ExportManager.getExportableFeatures()` and the `ActionManager` GBK exporters strip `primer`/`primer_bind` types defensively; legacy primer annotations are migrated into `PrimerManager` and removed from `currentAnnotations` on load.
- Binding sites are PREDICTED in real time, not stored. `PrimerBindingService` wraps `PrimerDesigner.findBindingSites`, scans the viewport synchronously for an immediate preview and the whole chromosome in a Web Worker (`modules/workers/primer-binding-worker.js`), caches per `(primerId, chromosome, stringency, sequenceVersion)`, and invalidates on file load / stringency change. `getRenderableBindingSites()` merges pinned + predicted sites (pinned wins on overlap); the track/sequence views distinguish them (predicted = dashed/0.72 opacity). "Pinned" sites are rare manual overrides (tailed/degenerate primers, legacy imports).
- `PrimerLibraryUI` (opened from the Primers dropdown) manages the library: list/search, properties, live binding counts, pairs, CSV/FASTA import-export, stringency, and an opt-in export of binding sites to a SEPARATE GFF / annotated-GBK file (the source genome is never modified).
- Tool renames (with back-compat aliases via `ToolExecutionService.legacyAliases` + YAML `aliases:`): `add_primer_annotation→save_primer`, `list_primer_annotations→list_primers`, `clear_primer_annotations→delete_primers`. Old names still route. Re-run `npm run tool-registry:generate` after editing primer YAML.
- Canonical Tm is the nearest-neighbor model (`PrimerDesigner.calculateTm`, used by `calculateProperties`, design output, and `findBindingSites`); the fast salt-adjusted/Wallace `_calculateTm` is retained only for candidate ranking in the design hot loop and as the <14 nt fallback.

Configuration and BLAST under hardened renderer:

- `ConfigManager` should not attempt file-based load/save in the renderer when filesystem access is unavailable. It should use localStorage fallback without first logging blocked `fs` errors.
- `BlastManager` must not run BLAST+ detection, `child_process`, or direct filesystem validation from the hardened renderer. Local BLAST command execution should eventually move through main-process IPC if full local BLAST support is needed.

Benchmark runtime:

- In-app runs use production parity. Offline reports distinguish `oracle-assisted` from `production-parity`. Compare like modes and keep strict call traces separate from outcome evidence. Call-only tests record arguments without dispatch. Multi-turn workspace cases use isolated fixtures.

- `LLMBenchmarkFramework` no longer depends on Node globals such as `global.gc`, direct `path.resolve`, or direct `fs`/`os` in the renderer.
- Benchmark working-directory setup uses `ChatManager.setWorkingDirectory()`, which validates directories through main-process path-info IPC.
- Benchmark automation sets `chatManager.benchmarkAutomationActive` and starts a run-level `ToolExecutionTracker` session. Individual tests set the current test id instead of ending the tracker session before evaluation.
- `FileOperationService` must not open file chooser dialogs during benchmark automation. Benchmark file-loading tests must provide explicit `filePath`/`filePaths`; otherwise the service returns a clear error instead of calling DOM file input or Electron dialogs without user activation.
- `BenchmarkReportGenerator` is defensive against failed suites with partial/minimal `stats`; setup failures should produce reportable error entries, not crash report generation.
- `ToolExecutionTracker.getSessionExecutions()` logs missing current sessions at debug level because empty-session queries can be valid during UI/reporting flows.

Benchmark and file-loading tool aliases:

- LLMs may emit common file-loading aliases such as `load_genome`, `load_bed_file`, `load_gff_file`, `load_vcf_file`, `load_bam_file`, or `load_wig_file`.
- `ToolExecutionService` canonicalizes these aliases to the built-in file-loading tools, for example `load_genome -> load_genome_file` and `load_bed_file -> load_annotation_file`.
- `FunctionCallsOrganizer`, `LLMContextService.shouldAllowToolExecution()`, and `BenchmarkEvaluatorBase.matchToolName()` must stay aligned with those aliases so planning, policy, execution, and benchmark scoring all agree.
- When adding new aliases, update execution routing, organizer category mapping, policy lists, benchmark matching, and tests together.

Regression tests:

- `test/unit/mid-turn-scope-and-recovery.test.js` covers allowed target changes and external drift.
- `test/unit/runtime-receipt.test.js` covers cancellation, approval and privacy boundaries.
- `test/unit/benchmark-report-generator.test.js` covers benchmark report generation from failed/minimal suite results.
- `test/unit/benchmark-runtime-hardening.test.js` covers hardened benchmark runtime behavior and path-info IPC expectations.
- `test/unit/file-loading-tool-aliases.test.js` covers file-loading alias routing, organizer classification, and benchmark alias matching.

## 14. Historical Decisions

- Main process extraction reduced `src/main.js` into focused modules under `src/main/`.
- `ServiceContainer.js` introduced lazy singleton caching and cycle detection.
- `ErrorHandler.js` and `NotificationService.js` centralized error and notification handling.
- `SanitizeService.js` introduced DOMPurify-backed sanitization for safe innerHTML.
- `GeneShapeCreators.js` extracted static SVG gene-shape methods from `TrackRenderer.js`.
- `CanvasRendererBase.js` removed duplicated canvas renderer boilerplate.
- Dynamic Tool Registry replaced static prompt-wide tool definitions.
- Tool execution was extracted from `ChatManager` into focused services.
- Tool execution policies remain hardcoded for auditability.
- Delegated tool routing was unified on `executeToolByName()` and `ToolExecutionService.execute()`.
- Formatting updates across the codebase led to unit test failures in string-match assertions in `blast-tools-consistency.test.js`. The test was refactored to use robust regular expressions (`new RegExp(...)`) instead of rigid string containment checks (`toContain`), making tests resilient to line wrapping.

## 14a. Autonomous Molecular Cloning & Closed-Loop Simulation

- Core cloning engine modules live under `src/renderer/modules/cloning/`:
  - `CloningArtifactStore.js` — session artifact store (`constructId` `cst_*` + SHA-256) with sidecar persistence (`persistToSidecar`/`loadFromSidecar`) and `openInBrowser()` (loads into genome browser, opens PlasmidView, auto-registers cloning primers into `PrimerManager`).
  - `CloningStrategyPlanner.js` — vector MCS/unique-cutter profiling, strategy ranking, synonymous codon domestication (`domesticateSequence`), amino-acid mutation resolution (`resolveAminoAcidMutation`, e.g., `K42A`), and PCR-simulated Colony PCR + Sanger verification primer design (`designVerificationPrimers`).
  - `CloningVerificationEngine.js` — deterministic 6-gate verifier (structure & reading frame, PCR off-target/self-priming specificity, primer/junction thermodynamics, digest/ligation/Golden Gate fidelity, essential backbone marker preservation, and diagnostic digest gel distinguishability).
  - `ClosedLoopRefiner.js` — autonomous design → independent simulation → 6-gate verification → feedback-driven auto-repair loop supporting single-insert (`restriction_insertion`, `nebuilder`, `gibson`, `in_fusion`, `golden_gate`, `gateway_bp`, `gateway_lr`), multi-part 2–8 fragment assembly (`runMultiPart`), site-directed mutagenesis (`runMutagenesis`), and CRISPR sgRNA/linker oligo duplex cloning (`runOligoAnnealing`).
  - `CloningProtocolGenerator.js` — deterministic wet-lab bench protocol (ng/pmol stoichiometries, PCR cycling, KLD/rSAP/PEG mitigations) and CSV oligo order sheet exporter.
  - `ExperimentDesignEngine.js` — unified autonomous experiment design, optimization, and execution engine providing closed-loop PCR/qPCR primer optimization (`optimize_pcr_primers`), multi-enzyme/multi-gel diagnostic restriction digest optimization (`optimize_diagnostic_digest`), and end-to-end deliverable orchestration (`run_experiment_design_workflow`).
- Review-free Autonomous Design permission route (`toolPermissionMode: 'design_auto'`) in `src/shared/tool-side-effects.js` (`AUTONOMOUS_DESIGN_WORKFLOW_TOOLS` / `AUTONOMOUS_DESIGN_PROJECT_ACTIONS`) and `ToolCallReview.js` executes non-destructive experiment design, closed-loop optimization, simulation, gel, construct tab, report, and additive project recording workflows without confirmation prompts while keeping destructive deletions, source genome edits, and manual review sign-offs gated.
- `CloningService.js` (`src/renderer/modules/chat/services/CloningService.js`) exposes 13 tools in `tools_registry/cloning/` (`mcp_auto_expose: true`) plus `optimize_pcr_primers` and `check_primer_dimer` in `tools_registry/primer_design/`, routed through `ToolExecutionService`, `AnalysisAgent` / `MultiAgentSystem`, MCP `ToolsIntegrator`, and CLI.
- Multi-lane diagnostic gel simulation (`GelElectrophoresisService.js` + `GelRenderer.js`) renders all `lanes[]` side-by-side with conformation factors (`supercoiled`/`nicked`/`linear`).
- Built-in Agent Skills: `.agent/skills/autonomous_experiment_design.md` and `.agent/skills/molecular_cloning.md` (registered in `.agent/skills/SKILL_REGISTRY.yaml`). User documentation: `docs/user-guides/MOLECULAR_CLONING.md` and `docs/user-guides/CONFIRMATION_PREFERENCES.md`.
- Full experimental design reports (with embedded diagnostic gel SVG) are generated via `export_cloning_protocol` and opened directly in a workspace Markdown tab (`markdown-viewer.html`). Multi-CDS operons, flanked genes, and non-coding inserts are verified alongside coding constructs.

## 14b. Structured Protocol Manager & Workspace References

- Built-in wet-lab protocol catalog: 29 commercial kit & enzyme YAML definitions under `src/data/protocols/` across 6 categories (`cloning_assembly`, `pcr_polymerase`, `restriction_digest`, `mutagenesis`, `crispr_oligo`, `transformation_screening`), plus user custom protocols in `<userData>/protocols/`.
- Main-process `ProtocolRegistryService` (`src/main/protocol-registry-service.js`) serves validated snapshots over `protocol-registry:*` IPC; `ProtocolManagerUI` (`src/protocol-manager.html`) provides browsing, active lab preset configuration, reaction mix calculation (`ProtocolRecipeEvaluator`), and custom protocol editing.
- PDF import uses `src/shared/protocol-pdf-parser.js`. Extracted fields are editable drafts for review in Protocol Manager. Skills Manager (`src/skills-manager.html`, `SkillsManagerUI`) supports inspection, validation and authoring of user skills.
- Five `protocol_management` tools (`list_protocols`, `get_protocol`, `select_experiment_protocols`, `calculate_protocol_mix`, `save_custom_protocol`) integrate protocols directly into Primer Designer, Autonomous Molecular Cloning, and ChatBox.
- Workspace Chat supports `@` mentions (`WorkspaceProtocolReferences`) for both wet-lab protocols and linked project files, passing only whitelisted metadata/paths without mutating lab presets or workspace tab scope. Project Manager supports inserting versioned protocol references (`ProjectProtocolReferences`, `ProjectXMLHandler`).
- Built-in protocol skills (`protocol_catalog`, `protocol_reference_audit`) and read-only experiment catalogs (`src/main/skill-experiment-catalog.js`, `experiment_catalog: true`, inherited protocol references) load experiment records on demand via `get_skill`.

## 14c. Unified Workspace Chat & Project Manager Redesign

- User conversations are unified in **Workspace Chat** (`WorkspaceChatHost`, `WorkspaceConversation`), retiring legacy floating genome chat panels. Each live genome tab owns an isolated `GenomeToolExecutor` and domain services; agent/benchmark runs stay isolated from user chat history.
- Workspace AI defaults to the most recently worked project on startup, supports Markdown report tabs as the Active Tab with ChatBox content access (`write_markdown_file`, `view_markdown_file`, `read_document`), and enforces explicit multi-genome `windowId` targeting with confirmation dialogs and opt-in **Full Access** mode.
- Project Manager supports file multi-select, drag-and-drop moves on disk, safe delete, auto-refresh of external file changes, versioned protocol references, and a redesigned Details Panel with a draggable splitter and bottom selection bar. External tools open in workspace readers, Plasmid View has four dedicated settings panes, and the Welcome Screen includes direct Plasmid and supporting file-type buttons.

### Project storage and review history

- `ProjectPersistenceService` and `ProjectXMLHandler` handle the project manifest. `project-storage-route.js` selects catalog storage. Fresh profiles can start with SQLite while existing JSON catalogs have a separate migration path. Check the active route before diagnosing a missing project.
- `ProjectRegistries` manages lab records. `ProjectExperiments` and `ProjectExperimentHistory` retain record versions and decisions. Review applies to the selected version. Withdrawal and dispute are recorded separately. `src/shared/report-evidence.js` handles report evidence, distinct from a reviewer’s decision.
- `project-handoff-bundle.js` verifies transferred content and imports into a new project identity. For a copy or restore, check that the new manifest is independent of the source and that linked evidence still resolves.

## 15. Common Commands

```bash
npm start
npm run dev
npm run mcp-server
npm run start-with-mcp
npm run cli -- status
npm run marketplace:start
npm run start-full
npm test
npm run lint
npm run tool-registry:generate
npm run tool-registry:validate
npm run version-sync
npm run version-validate
npm run docs:serve
npm run docs:validate
npm run docs:deploy
npm run build
npm run build:mac
npm run build:win
npm run build:linux
```
