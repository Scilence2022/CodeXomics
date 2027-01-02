# CodeXomics AI Agent Rules - v0.800.0

This file is the operational contract for AI coding assistants working in the CodeXomics repository. For architectural background and project memory, read `Memory.md`.

## 1. Documentation And GitHub Pages

- The public documentation source is `docs/`; the site is configured by `mkdocs.yml`.
- Do not edit generated `site/` output directly. Change Markdown under `docs/` and rebuild from source.
- Root-level `README.md`, `Agents.md`, and `Memory.md` are canonical repository documents. If public Pages content repeats their guidance, keep the public page shorter and link back to the canonical root file.
- Keep MkDocs navigation paths relative to `docs/`. Root files such as `Agents.md` and `Memory.md` are not valid nav targets unless mirrored under `docs/`.
- Preserve YAML indentation in `mkdocs.yml`.
- Markdown artifacts should use standard GitHub Flavored Markdown unless a MkDocs Material extension is intentionally used.
- Run `npm run docs:validate` after changing canonical docs, public docs, version metadata, MkDocs configuration, or the Pages workflow.
- The live site is generated from the same `docs/` source. Never patch the `gh-pages` branch or generated `site/` files by hand; use `npm run docs:deploy` when an online publication is requested.

Versioned documentation must agree on all of the following:

- Semantic application version: `0.800.0` in `package.json`, `src/version.js`, `CHANGELOG.md`, and current release notes.
- Display version: `v0.800` where the compact in-app label is being described.
- Documentation release label: `v0.800.0` in `mkdocs.yml` and the public documentation release selector.
- Public version markers in `docs/index.md`, `docs/zh/index.md`, and both pages under `docs/landing/`.
- Runtime baseline: Electron `43.8.7`, Node.js 22.12+ and npm 10+ for installs and builds, with Node.js 20 and 22 exercised by the standalone tests.

## 2. Adding Or Changing Tools

When adding a new AI-callable tool, update every relevant registry. Missing one of these is the most common cause of invisible tools, incorrect "External" classification, or `Policy blocked` behavior.

1. Create the YAML schema in `tools_registry/<category>/<tool_name>.yaml` with a non-empty `description`, `parameters`, `keywords` (English + Chinese terms when applicable for `DynamicToolsSnapshotAdapter` retrieval), and optional `sample_usages`.
2. Add the tool to `builtInToolsMap` in `tools_registry/builtin_tools_integration.js` when it is a local built-in ChatBox tool.
3. Wire execution through `ChatManager.executeLocalTool()` or the appropriate service under `src/renderer/modules/chat/services/`. If it is a ChatBox-local tool (no genome window target), add it to both `ToolExecutionService.chatboxLocalTools` and `DynamicToolsSnapshotAdapter.WINDOW_ROUTING_EXCLUDED`.
4. Add an explicit policy in `src/renderer/modules/chat/services/ToolCapabilityPolicy.js` (used by `ToolExecutionPolicy` / `LLMContextService.shouldAllowToolExecution()`) so repeated legitimate calls are not blocked by the default "allow once per same parameters" rule.
5. Verify read-only side-effect classification in `src/shared/tool-side-effects.js` if the tool is read-only and its name does not start with a `READ_ONLY_TOOL_PREFIXES` verb.
6. If adding a brand-new category directory, register it in `tools_registry/tool_categories.yaml` (`tools_count` is computed dynamically by `ToolRegistryService`). `FunctionCallsOrganizer` ingests tools and aliases automatically from the registry snapshot via `registerToolRegistrySnapshot()`.
7. If external MCP clients should see it, either set `mcp_auto_expose: true` in its YAML (for standard `ToolGateway`-delegated tools derived from the manifest) or add a custom module handler under `src/mcp-tools/` and wire it in `ToolsIntegrator`.
8. Decide which entry points offer it. Without a `surfaces` key the tool is offered everywhere it can run; add `surfaces: [chatbox]` (or another subset of `chatbox`, `mcp`, `cli`) to its YAML to narrow that. Both the CLI and MCP (`ToolsIntegrator.combineAllTools()`) enforce `surfaces` from the manifest.
9. Run `npm run tool-registry:generate` to regenerate `tools_registry/generated/tool-registry-manifest.json` and `src/renderer/modules/chat/constants/ToolNames.js` (do not hand-edit `ToolNames.js`).
10. Run `npm run tool-registry:validate` to verify bidirectional consistency (policy coverage, YAML metadata/keywords, `ToolNames.js` coverage, `chatboxLocalTools`/`WINDOW_ROUTING_EXCLUDED` parity, and manifest freshness). Note: `tools_registry/registry_manager.js` and `tools_registry/system_integration.js` are legacy modules retained only for historical tests; live renderer retrieval uses `ToolRegistryService` + `DynamicToolsSnapshotAdapter`.

Current local facts to keep in mind:

- [Generated surface inventory](tools_registry/generated/tool-surfaces.json) lists shipped schema, category, mapping and distinct built-in counts, plus the CLI, ChatBox-only, administrative MCP and agent tool names. Regenerate and validate it with the manifest. Mapping counts include aliases and need not equal distinct schema counts.
- Scoped MCP credentials receive a filtered list. The CLI offers built-ins whose `surfaces` include `cli`.
- MCP agent mode exposes only `codexomics_chat`, `list_genome_tabs`, and `switch_genome_tab`.

## 3. Keyword Regex Rules

- Use lazy gaps between verbs and nouns, for example `\b(open|create)\s+.*?\b(tabs?)\b`.
- Support plural forms, for example `(tabs?|windows?)`.
- Support common prepositions and natural phrasing, for example `\b(switch|go\s+to)\s+.*?\b(tabs?)\b`.
- Avoid strict adjacency patterns such as `\b(search)\s+(gene)\b`; they fail on natural phrasing like "search for the gene".

## 4. Dynamic Tool Registry Rules

- Keep ChatBox built-in descriptors in `tools_registry/` and MCP schemas in `src/mcp-tools/` synchronized when a capability is shared.
- Never mark a local built-in tool as `is_external: true`.
- A tool present in both `builtInToolsMap` and the MCP server should be classified as built-in with MCP availability metadata.
- Built-in parameter descriptions should come from YAML registry definitions where available.
- Every built-in tool that should appear in dynamic prompts needs a keyword detection rule.

## 4a. Agent Skill Rules

Skills are multi-step workflow documents, not tools. See `docs/developer-guides/AGENT_SKILLS.md`.

- Built-in skills live in `.agent/skills/`; user skills live in `skills/` under `userData`. Both roots
  are inventoried by `SkillRegistryService` in the main process.
- Two formats are supported: Anthropic bundles (`<dir>/SKILL.md` with `name`/`description`) and the
  CodeXomics native format (`<skill_id>.md` plus `SKILL_REGISTRY.yaml` metadata).
- In native frontmatter, `steps`, `parallel_groups`, and `outputs` are top-level keys. A
  `parallel_groups:` mapping nested inside the `steps:` sequence is invalid YAML and the skill is
  skipped.
- Snapshots carry metadata only. Never add skill bodies to the snapshot; `get_skill` loads them on
  demand so unused skills cost only their index line in the prompt.
- The renderer must not read skill directories directly. Go through the `skill-registry:*` IPC channels,
  the same boundary the tool registry uses.
- A user skill may not reuse a built-in skill id; the loader emits an error diagnostic and keeps the
  built-in.
- Enable/disable state lives in `skills.disabledIds` via `ConfigManager` and is enforced by
  `SkillService`, not by the main-process registry.
- `.agent/skills/**/*` must stay in the electron-builder `files` list, or built-in skills will not ship.
- Skills must stay out of benchmark runs. `getSkillsContextString()` returns `''` when
  `ChatManager.isBenchmarkMode()` is true, so benchmark prompts and the oracle baseline are unaffected
  by installed skills. Do not add benchmark cases for `list_skills` / `get_skill`; they are listed in
  `BUILTIN_TOOL_EXEMPTIONS` instead.
- Five built-in skills ship in `.agent/skills/`: `autonomous_experiment_design`, `primer_design`,
  `molecular_cloning`, `protocol_catalog`, and `protocol_reference_audit`. Six inactive
  experiment-catalog parent templates live under `.agent/skills/templates/experiments/`.
- Read-only experiment catalogs (`experiment_catalog: true` in frontmatter, parsed by
  `src/main/skill-experiment-catalog.js`) index only the parent in the prompt; `get_skill` lists child
  experiment IDs/titles first and loads an individual record plus inherited protocol references on
  demand via `experiment_id`.

The Skills Manager workspace tab (`src/skills-manager.html`, `SkillsManagerUI`) supports authoring,
validation, import and export. Keep built-ins read-only and fork edits into the user directory.
Check both the workbench and `SkillsSettingsManager` when changing inventory or enablement.

## 4b. Protocol Registry And Workspace Reference Rules

Structured wet-lab protocols live in `src/data/protocols/<category>/*.yaml` (29 built-in commercial kit
and enzyme definitions across 6 categories) and `<userData>/protocols/` (user custom copies).

- `ProtocolRegistryService` (`src/main/protocol-registry-service.js`) owns filesystem reads/writes and
  caching, mirroring `SkillRegistryService`'s `protocol-registry:*` IPC boundary. Never read protocol
  directories directly from the renderer.
- Protocol definitions are validated by `src/shared/protocol-schema.js` and evaluated deterministically
  by `ProtocolRecipeEvaluator` (`src/renderer/modules/protocol/ProtocolRecipeEvaluator.js`).
- `@` references in Workspace Chat (`WorkspaceProtocolReferences`) allow users to reference protocols
  and linked project files. Always whitelist bibliographic/catalog metadata only — never leak full
  file bytes, auto-change the active lab preset, or alter the selected workspace tab scope.
- Project Manager versioned protocol references (`ProjectProtocolReferences`, `ProjectXMLHandler`)
  record explicit protocol ID, version, and source (`builtin` / `user`) without copying protocol bodies
  into `.prj.GAI` manifests.
- Treat PDF recognition in `src/shared/protocol-pdf-parser.js` as a draft. Preserve the review and
  validation step before saving a user copy. Resolve message references before project references
  and lab defaults. A turn-scoped choice must expire with the turn.

## 4c. Project Records and Handoff

- Keep the active project and expected record version bound through save. Reject stale edits and
  retain drafts on failure. A review applies only to its record version. Preserve dispute and
  withdrawal history when rendering or exporting evidence.
- `ReportEvidence.reference()` derives a lookup key from project ID, record ID and version. Never
  substitute a matching title or treat the key as proof of content integrity or human approval.
- Use `ReportEvidence.reviewedChecks()` when displaying archived reports. A six-gate pass with
  missing metrics must render as unevaluated. Preserve the original archive and the separate
  four-check format.
- Respect `project-storage-route.js` and the existing catalog migration path. Test fresh and
  existing profiles separately. Copies and restores need independent manifests. Verify handoff
  bundles before import and keep imported project identity separate from the source.

## 5. Tool Execution Policy Rules

- `LLMContextService.shouldAllowToolExecution()` delegates to `ToolExecutionPolicy`. Define categories in `ToolCapabilityPolicy`. Keep repeat decisions separate from user approval in `ToolCallReview` and caller restrictions in `ToolExecutionService`.
- Add new tools to an explicit policy category. Unknown tools fall through to the default same-parameters block.
- Primer tools (`design_primers`, `calculate_primer_properties`, `find_primer_binding_sites`, `save_primer`, `list_primers`, `delete_primers`) belong in a `primer_design` policy category with parameter-sensitive behavior. The old `*_primer_annotation` names remain as back-compat aliases via `ToolExecutionService.legacyAliases`.
- Benchmark tools belong in a system/utility policy path and should not be routed through agents.
- Offline CLI benchmarks run `oracle-assisted` by default and `production-parity` with
  `--production-parity`. Only production-parity numbers are comparable to in-app behaviour;
  every report records which mode produced it in `harness_mode`. Never pool the two.
- The in-app harness runs only in `production-parity`. Each test runs inside
  `startConversation()`/`endConversation(requestId)` and uses the user's ChatBox settings.
  The only request override is `disableFallback`. Keep expected calls confined to scoring
  and preserve the recorded mode when reading historical reports.
- When debugging `Policy blocked: <tool_name>`, check the explicit policy and the prior successful calls with identical parameters in the structured execution ledger.
- Keep outcome scoring separate from strict trace matching. Call-only benchmarks record even a
  wrong selection without dispatching it. Keep multi-turn workspace fixtures isolated.

## 5a. Tool Result Protocol Rules

- The round loop keeps one canonical transcript in the OpenAI shape: assistant turns carry
  `tool_calls`, results come back as `role: 'tool'` messages bound to a `tool_call_id`.
  Provider adapters translate at the boundary (`toGoogleContents()`);
  do not add provider-specific message shapes to `ChatManager`.
- `appendToolRoundToHistory()` is the only place a completed tool round is written into the
  transcript. It replays natively when every call in the round carries a `tool_call_id` and
  every id came back with a result; otherwise the whole round falls back to the prose
  `[Tool Result]` envelope. A partially native round is a protocol violation — never emit one.
- Policy and duplicate-suppression checks must read the structured records attached by
  `attachToolExecutionRecords()` (`getMessageToolExecutions()`), not the prose phrase
  `"<tool> executed successfully"`. The native transcript does not contain that phrase, and
  external tool output can contain it.
- Gemini requires matching `functionResponse` parts for a turn to be grouped in one user
  message; the Gemini translator handles this.
- Provider reasoning state (Gemini thought signatures, DeepSeek `reasoning_content`) rides on
  the assistant tool-call message as the non-enumerable `__codexomicsReasoning`, from
  `extractReasoningReplayState()` via `appendToolRoundToHistory()`.
  Never make it enumerable: OpenAI-compatible payloads send the transcript objects as they are.
  The translators restore it only after the turn-start marker (`createTurnStartMessage()`), since
  the loop writes user-role messages of its own. Anything that edits earlier history must drop it
  from later messages, as `enforceConversationTokenBudget()` does.

## 5b. Cancellation And Timeout Rules

- Every provider request goes through `LLMConfigManager.fetchWithGuards()`, which applies both
  the caller's abort signal and `llm.requestTimeoutMs` (default 180000). Never call `fetch()`
  directly from a `send*MessageWithHistory()` path.
- A timeout surfaces as `name: 'TimeoutError'` / `isTimeout: true`, never as an abort, and
  `makeRequestWithRetry()` retries neither.
- Abort state is sticky: `abortCurrentConversation()` sets `conversationState.aborted` before
  tearing the state down, and the loop checks `throwIfConversationAborted()`. Do not
  re-create an AbortController mid-request; a missing controller means the turn was cancelled.
- `sendToLLM()` rethrows `AbortError`. `sendMessage()`, `sendMessageProgrammatically()` and
  `processAgentPrompt()` each render their own cancellation message from it.
- Tool requests are not provider requests, but a stalled `fetch()` inside a tool holds the whole
  round just the same. Bound every request a network tool makes and honour the turn's abort
  signal (`ProteinService.fetchBounded()` for UniProt and EBI calls), and keep a tool's total
  wait, polling included, within the `execution.timeout` its YAML declares.

## 5c. Context Budget Rules

- `enforceConversationTokenBudget()` runs immediately before every provider call and is the only
  thing bounding transcript growth across a turn; `sanitizeResultForLLM()` bounds a single result,
  not their sum. Use the selected deployment’s advertised context window, then the known model
  specification, then 120000. An explicit `llm.maxContextTokens` overrides automatic selection
  (`0` disables enforcement, invalid numbers use 120000, positive values have a 4000 floor).
  Reserve native schemas and output tokens. Recheck the actual model on fallback before sending.
- Trimming happens in two phases: compact old tool result bodies first (structure preserved), then
  drop whole exchanges. Never split an assistant `tool_calls` entry from its `tool` messages —
  `buildTranscriptGroups()` defines the spans that must move together.
- The system message, the user message that started the turn, and the most recent exchange are
  never trimmed. When nothing else is trimmable the function returns `null` and logs, rather than
  reporting a no-op trim.

## 5d. Mid-Turn Tool Retrieval Rules

- Initial retrieval runs before round 1. For rejected names, use
  `expandAdvertisedToolsForRejectedCalls()` only when a call was rejected with
  `UNADVERTISED_TOOL_REASON` — that constant is shared by the producer (`analyzeLLMResponse`) and
  the consumer; do not restate the string.
- Expansion appends to `currentNativeTools` and `lastSystemPromptMetadata.selectedTools`; it never
  reorders or removes. The advertised list is part of the request prefix, so growing it costs
  provider prompt caching — that is why it is on demand rather than per round.
- A turn may expand at most `MAX_TOOL_EXPANSIONS_PER_TURN` (3) times. A rejected name that the
  registry does not know is left alone, so the existing unavailable-tool handling still applies.
- A change to the turn’s genome scope has its own refresh path. Adopt newly opened tabs and
  refresh deferred tools and `windowId` schemas after successful adoption. Preserve rejection
  limits for ordinary calls.

## 5e. Provider Request Rules

- Every OpenAI-compatible provider shares one request path,
  `sendOpenAICompatibleMessageWithHistory()`. Register a new one in
  `OPENAI_COMPATIBLE_PROVIDERS`; entries carry only genuine deviations
  (`payloadExtra`, `normalize`, `fallbackModelStatuses`). Do not copy the request
  path per provider — that is how the earlier copies drifted into dropping error
  bodies and skipping retry.
- `sendMessageWithProvider()` dispatches through the per-provider
  `historyMethod`, which stays the override seam. The named methods themselves
  should remain one-line delegations.
- Every provider — Gemini included — throws through
  `createProviderHttpError()` so the provider's own body survives, and retries
  through `makeRequestWithRetry()`.
- The Gemini key travels in the `x-goog-api-key` header, never the query string.
- `chatboxLLMTemperature` defaults to 0.3 because nearly every request carries
  native tool schemas and is judged on schema-exact arguments. Keep the two
  defaults in `ChatBoxSettingsManager` and `DEFAULT_LLM_TEMPERATURE` in sync.
- MCP system prompts are fetched through `getCachedMcpPrompt()`. Anything that
  changes a server's prompt content must call `invalidateMcpPromptCache()`.
- The ChatBox thinking level (`chatboxReasoningEffort`) is mapped per provider by
  `LLMReasoningProfiles`, applied inside `buildOpenAICompatiblePayload()` and
  `buildGooglePayload()` only. A level a model does not accept resolves to `default`
  and sends nothing. New model families get a profile there, with a test, rather than
  provider-specific code in the request path. `getRequestOutputTokens()` is what the
  context trimmer reserves.
- Gemini streaming and non-streaming requests share their payload builder; never
  assemble the payload inline again.

## 5f. Transcript Service Rules

- Everything about the transcript the model sees lives in
  `ConversationTranscriptService`: tool-round replay, the structured execution
  ledger, and the context budget. ChatManager keeps one-line delegations; add new
  transcript logic to the service, not back into ChatManager.
- Reach it through `ChatManager.getTranscriptService()`, which constructs the
  service lazily so a ChatManager built without the full registry (tests,
  benchmark harnesses) still works.
- The service must stay in the `index.html` script list ahead of
  `modules/ChatManager.js`, and registered in `initializeServices()`.

## 5g. Annotation Research Binding Rules

A Deep Gene Research proposal is a structured, citation-verified artifact. It must never make
the trip through a model's prose — a paraphrase loses the target binding, invents qualifier
names, and drops the fields the verification chain keys on.

- When `create_annotation_changeset` receives a `researchRun` that names a stored task, the
  archived proposal is authoritative. A caller may still pass `annotationProposal`, but only
  byte for byte; anything else is rejected, never silently downgraded. Operations are derived
  from the resolved proposal, not from the request.
- `_requireArchivedDgrReport()` keys on the research run, not on the proposal's shape. Naming a
  real task demands the archived report, citation validation, current-annotation binding, and a
  matching `proposalSha256`. Gating on `proposal.researchSummary.schema` alone meant dropping one
  field turned the whole chain off in silence. Synthetic run ids that name no task
  (`rollback:<id>`) stay exempt.
- `getStoredResearchProposal()` reads the runs sidecar without taking the runs lock, on purpose:
  the caller already holds the ledger lock, and the workflow materialization path takes them in
  the opposite order. Do not "fix" it by adding the lock.
- `EC_number` is the one writable qualifier that is not lower-case; it keeps the GenBank spelling.
  The free-form `updates` map resolves field names case-insensitively via
  `_normaliseUpdateField()`; an explicit `operations` list names its qualifier deliberately and
  stays strict. Rejections name the writable vocabulary and the near-miss field.
- `updates` always produces `addQualifier`, which merges rather than overwrites. A replacement
  needs an explicit `replaceQualifier` operation, and replacing a non-placeholder product sets
  `requiresHumanReview`.

## 5h. Workspace Turns, Evidence and Recovery

- `ChatTurnRunner` owns round state. Keep binding, cancellation and receipt finalization in
  `ChatManager`. Pin the visible document separately from its owner. Tab metadata alone grants
  no document content access. Keep local search offline and reject stale search references.
- Validate a batch against the pinned targets before dispatch. If a required target is missing or
  outside scope, withhold the other calls. Never infer a genome from a document or earlier result.
- `ipc-workspace-chat.js` owns the turn’s load IDs. After a committed in-turn load, including a
  construct opening that populates a blank tab, sync returned `workspaceState` only for the same
  `turnId`. A file picker opening is insufficient. Keep external changes detectable and invalidate
  stale empty-tab receipts. Cover both paths in `mid-turn-scope-and-recovery.test.js`.
- Use `TurnRequirements` and `DesignTaskEvidence` to verify each requested effect. Preserve partial
  failures, diagnostic codes and effective arguments in their intended records. Keep private
  arguments, paths and raw exceptions out of `RuntimeReceipt`. Progress alone proves no delivery.
- Route retries through `TurnRecovery.canAutomaticallyRetryToolFailures()`. Never replay uncertain
  writes to recover a missing answer. Respect text-only instructions and outstanding approvals.
  `design_auto` uses the scoped allowlists in `src/shared/tool-side-effects.js`. Keep deletions,
  source edits and human sign-off outside that exemption.

## 6. Multi-Agent Routing Rules

- Sequential AI behavior belongs in an agent capability, not brittle UI callbacks.
- When a tool should route to a specialized agent, update both that agent's `toolMapping` or capabilities and `MultiAgentSystem.isSpecializedAgent()`.
- System, utility, and benchmark tools should not be added to agent `toolMapping`; they are handled by `ToolExecutionService` fallback paths.
- Never make `CoordinatorAgent.canExecute()` accept all tools unconditionally; that can recurse through `ToolExecutionService`.
- `ChatManager.builtInTools` may be undefined at runtime. The authoritative map lives on `BuiltInToolsIntegration`, not on `ChatManager`.

## 7. MCP Server Rules

- Agent mode tool lists must remain limited to `codexomics_chat`, `list_genome_tabs`, and `switch_genome_tab`.
- `_executeViaAgent()` should translate structured calls into natural-language prompts via `_buildAgentPromptFromToolCall()`.
- `processAgentPrompt` must use `sendToLLM()` and the same ChatBox pipeline as normal user input.
- `processAgentPrompt` must check `llmConfigManager.isConfigured()`.
- `onProgress` callbacks must never throw; wrap callback delivery in `try/catch`.
- Agent mode timeout is 120 seconds; tools mode timeout is 30 seconds.
- `setMode()` must call `sendToolListChanged()` so clients refresh the exposed tool list.
- When `conversationState.isProcessing` is true, agent prompt execution should return a busy error rather than starting a second ChatBox run.
- Client-delegated MCP calls should use `chatManager.executeToolByName()`. Legacy category switch routing is obsolete.
- In the app, genome-window calls go through the shared `ToolGateway` (section 7a); keep MCP-only state such as session window pins in the server.

## 7a. Command-Line And ToolGateway Rules

The CLI is an entry point of its own, parallel to ChatBox and MCP. See `docs/user-guides/CLI.md`.

- Every call into a genome window from outside the renderer goes through `ToolGateway`
  (`src/main/tool-gateway.js`): target resolution (`resolveWindowTarget()`), the `mcp-tool-call` /
  `mcp-tool-response` round trip, deadlines, cancellation and agent progress. The MCP server keeps its
  own window pins and active window but dispatches through the gateway. Do not add another
  main-to-renderer tool channel.
- The gateway owns the `mcp-tool-response` and `mcp-agent-progress` listeners. A second listener logs
  every gateway reply as unknown. Progress for a request nobody asked about goes to
  `onUnroutedProgress`, which the MCP server sets while running.
- The CLI never depends on the MCP server. `CliControlServer` (`src/main/cli-control-server.js`)
  starts with the app, listens on the socket from `src/shared/cli-control-paths.js`, and requires the
  per-launch token. Keep the directory 0700 and the socket and token 0600. Do not add a TCP listener
  or accept the token on the command line.
- CLI calls carry `executionContext.source === 'cli'` and a `mutating` flag from
  `isReadOnlyToolName()` (`src/shared/tool-side-effects.js`, also used by `run_on_tabs`).
  `InternalMCPServer.assertNotBusyForCli()` refuses mutating CLI calls while a ChatBox turn runs.
  Unknown tool names count as mutating.
- The LLM-only duplicate-call policy (`shouldAllowToolExecution()`) runs only in the ChatBox model
  loop. Do not apply it to CLI calls: a typed command is deliberate.
- The `--json` envelope, error codes and exit statuses are a public contract for scripts. Add codes;
  do not rename or renumber them.
- The Command Line window (`src/main/cli-console.js`, `src/cli-console.*`) runs the real CLI `main()`
  in the main process against this app's socket; it must not grow its own command handling. It passes
  only `CODEXOMICS_CLI_DIR` to the CLI, blocks user file reads, and refuses `--url` / `--key-file` so a
  typed address can never receive the app's MCP key. Its IPC answers only its own window.
- The CLI reads its token through `readToken`, separate from `readFile` (user-named files), so a
  caller that blocks file reads still connects.

## 8. LLM Configuration Rules

- The modal is titled "Configure LLM Providers". The "Default Model" tab
  (`data-provider="models"`) holds the global default and writes `modelTypes.main`
  via the `mainProvider` / `mainModel` / `mainCustomModel` element ids. Specialized
  model types (voice/image/multimodal) have no UI and no readers — do not
  reintroduce them without a consuming feature.
- New provider tabs must include the "Other (specify below)" option and matching `ModelOtherGroup` / `ModelOther` fields.
- The Local LLM tab uses `id="localEndpoint"` for base URL; cloud providers use `id="{provider}BaseUrl"`.
- `testConnection()` must guard against the Default Model tab (`activeTab === 'models'`).
- Each provider-specific test method needs a base URL fallback.
- Google tests use the `v1beta` API path to match `sendGoogleMessage`.
- `testLocal()` validates the configured model against the local `/models` response.

Model list auto-refresh (`LLMConfigManager`):

- A new provider tab needs a `refresh{Provider}ModelsBtn` button and a `{provider}ModelsStatus` element beside its model select; button ids follow the same capitalization as `save{Provider}ProviderBtn`.
- Add the listing endpoint to `buildModelListRequest()`. It returns `null` when credentials are missing, which is how auto-refresh skips unconfigured providers; only `local` may list models without an API key.
- Parse new response shapes in `extractModelIds()`. OpenAI-compatible providers use `{ data: [{ id }] }`; Google uses `{ models: [{ name: 'models/...' }] }`.
- A 404/405 from a listing endpoint means "provider has no model list", not a failure: `fetchProviderModels()` raises `MODEL_LIST_UNSUPPORTED` and the built-in list is kept.
- `populateProviderModelSelect()` is the only writer of the provider model selects. It rebuilds from the markup snapshot in `staticModelOptionsHtml`, so shipped `<option>` labels and the `other` entry must stay in `index.html`.
- Refreshed lists are cached in `provider.remoteModels` with `modelsSource: 'remote'`. `reconcileBuiltInModelLists()` discards any persisted list that did not come from a provider API, so shipped model updates are never shadowed by an old config file.
- Auto-refresh triggers are passive only: opening the modal, switching tabs, and saving changed credentials. Do not add refresh calls on app start or to the message-sending path.

Model pickers:

- Every model list outside a provider tab (the Default Model tab, the ChatBox composer picker) builds from `getModelCatalog()`. Friendly labels come from the provider tab's shipped `<option>` markup through `getShippedModelLabels()`; do not keep a second label table.
- The catalog adds the provider default and the global default when the list lacks them, which is how a model entered through "Other (specify below)" reaches the pickers.
- Saving provider configuration dispatches `llmConfigurationChanged`; ChatBox settings saves dispatch `chatbox-settingsChanged`. The composer controls listen to both.

## 8a. Plugin Environments

- Resolve plugin identities against the active project environment. A dotted name alone cannot
  establish a callable handler. Recheck eligibility at dispatch.
- Verify all locks before replacing a project binding in `plugin-project-environments.js`.
  Preserve the working environment on failure. Keep declarative `PluginUiThemes` and
  `PluginTrackPresets` data-only and downloaded JavaScript blocked.

## 9. UI, Styling, And Theme Rules

- Use vanilla CSS in `src/renderer/css/`. Do not add TailwindCSS, Bootstrap, or atomic CSS frameworks unless explicitly requested.
- Respect existing CSS variables, DOM structures, and theme files.
- UI style presets are managed by `ThemeManager.js`, `src/renderer/index.html`, and `src/renderer/css/themes/<preset>.css`.
- Use `ThemeManager.stylePresets` for built-in IDs, `switchStyle()` for scheme transitions and
  `setAppearance()` for appearance changes. Register new built-ins in the manager and the
  Appearance UI, including the stylesheet link where needed. Preserve plugin presets.
- Scope macOS Dark overrides to their preset. Keep Data Canvas independent of window chrome.
  Check Auto, Light and Dark on genome, plasmid and sequence surfaces and after switching schemes.
- Keep `GeneralSettingsManager.applySettings()` ordering and accent-color safeguards intact so non-default presets win over accent color overrides.

## 9a. Settings Window Rules

Settings opens as a detachable workspace document managed by `workspace-host-manager.js`.
Route requests to the owning workspace. Preference panels use the Settings window (`modules/SettingsCenter.js`,
`#settingsCenterModal`, `css/settings-center.css`).

- The window adopts existing settings modals at startup: they move into a host and keep their
  ids, listeners and managers. Panels and hosts are declared in `SettingsCenter.PANES` and
  `SettingsCenter.HOSTS`; a new settings panel needs an entry in both, and a modal built on first
  use is adopted when it is appended to `<body>`.
- Open a panel with `window.settingsCenter.open('<pane id>')`. A manager's own show method
  still works: any adopted modal gaining `.show` (or an inline `display: flex|block`) displays its
  panel. Keep loading values in the manager's show method; the window calls it on the first visit
  of each opening.
- A manager hiding its modal (after Save) does not close the window; only closing its workspace
  tab, Escape or `settingsCenter.close()` do. `toggle_settings_modal` closes through the window.
  The titlebar has no close button of its own.
- Footer Cancel/Close buttons are hidden inside the window. Do not rely on them for cleanup;
  use the host's leave hook in `SettingsCenter.leaveHost()` (View Settings stops its polling there).
- Dialogs opened from a panel must be ordinary `.modal` elements; while the window is open they
  are raised above it by `body.settings-center-open`.
- Settings are persisted only if their top-level config section has a file. Sections without one
  belong in `ConfigManager.PREFERENCE_SECTIONS` (stored in `preferences.json`). Code that reads a
  preference at construction must re-read it after `configManager.waitForInit()`, and must not
  write defaults before then: `ConfigManager.set()` waits for loading, so an early default write
  lands after, and replaces, the stored value.
- Settings export (`ConfigManager.buildSettingsExport()`) strips every credential field
  (`CONFIG_CREDENTIAL_FIELDS`, which includes `authorization`); import keeps local credentials.

## 10. Navigation, Genome Tabs And Views

- A genome tab is an independent genome or plasmid context. A view is a position and display state within that tab. Use Window for native Electron windows.
- Use `list_genome_tabs`, `switch_genome_tab` and `run_on_tabs` across genomes. Use `list_views`, `open_new_view`, `switch_to_view` and `close_view` within a genome.

- Any navigation, zoom, or drag code that updates view titles must call `updateCurrentViewPosition()` with an options object.
- Never call `updateCurrentViewPosition()` without `{ source: '...' }`.
- New views inherit display, filters, track visibility and layout. Copy mutable state so later changes stay local to each view. Invalidate restored search hits when the sequence revision changes.
- Reserve `{ source: 'ruler' }` for ruler interactions in `GenomeNavigationBar.js`. Preserve the current title mode during zoom, drag and exploratory navigation.

## 11. Sequence Editing Vs. Task Checklist Rules

- Keep one `SequenceEditingCoordinator` per genome browser. Browse, Immediate and Queue share
  toolbar and panel state across views. Bind undo and redo to the current load. Immediate edits
  suspend pending steps. Require replay equivalence before converting a working copy to a queue.
- ChatBox and external edits use `ActionManager` and `execute_actions`. Keep pending steps bound to the source version.
- Task checklist items are AI progress-tracking items managed by `TaskService`.
- Do not call `execute_actions` to run checklist items.
- Do not call task-management tools to mutate sequence data.

## 12. Coding Conventions

- Use vanilla JavaScript ES6+ classes/modules. The app is not TypeScript or React.
- Use robust `try/catch` around IPC, file operations, and network requests. Bubble errors sequentially.
- Do not leave placeholder logic or TODO stubs in delivered code.
- Internal file operations should use `fs.promises` and Node's `path` module for cross-platform paths.
- Use camelCase for variables and functions.
- Keep changes scoped; do not refactor unrelated systems during a targeted fix.
- Do not revert unrelated user changes in the working tree.

## 13. Editing And Release Reminders

- Commit completed changes with a concise conventional commit message.
- Maintain semantic version consistency in `package.json`, `src/version.js`, `CHANGELOG.md`, and release notes when doing release/version work.
- Update the current version references in `README.md`, `Agents.md`, `Memory.md`, the English and Chinese docs and landing pages, `docs/user-guides/GETTING_STARTED.md`, and `mkdocs.yml` when cutting a release.
- Do not manually edit `package-lock.json`; run `npm install` if dependencies change.
- If editing build or Pages config, validate with the relevant command before committing when tooling is available.
