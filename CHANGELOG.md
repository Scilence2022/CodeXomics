# Changelog

All notable changes to CodeXomics will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]


### Fixed

- Consolidate the redundant Service URLs page into External Tools, preserving configured built-in URLs, custom tools and legacy settings navigation/import. Save and reset behavior now respects the canonical settings and validates web URLs before persistence.

- Separate the Skills inventory from Agents settings: a peer Skills page keeps existing immediate enablement, reload, folder access and on-demand workflow previews. Agents retains the execution, generation, context and runtime cache tabs; legacy Skills links still work.

- Benchmark scoring v6: accept the documented region argument alternative in the lacZ workflow only when a prior successful, ID-linked lookup proves the same named target and exact coordinates. Persist compact lookup evidence, distinguish unresolved upstream references from actual downstream mismatches, and keep wrong-target and wrong-result cases failing.

- Separate persistent assistant memory and research knowledge throughout settings, storage, management, and prompt recall. Migrate existing records in place without deleting content; ambiguous legacy entries await explicit classification. Clearing or disabling one domain no longer affects the other. Domain-tagged exports and imports, separate project views and preserved provenance prevent accidental mixing.

- Agent Execution Policy now uses one normalized configuration in both genome and Workspace Chat, with an actual 1–100 model-round limit, the configured per-request provider timeout, turn-local total/per-tool/identical-argument/failed-attempt budgets (queued calls reserve capacity), and explicit multi-view limits in English and Chinese. Fixed invalid-value saves and Agent Settings reset, and replaced the English keyword completion percentage with verified tool receipts and normal provider completion. Existing permissions, capability checks and non-retryable side-effect protection remain independent. Benchmark interactions now retain their effective execution settings and stop reason.

### Added

- **Settings tab and Sidebar Panels settings**: Settings now opens as a single, app-level workspace tab that keeps its search, scroll position and unsaved edits while you switch between genomes, and can be popped out to a separate window and docked back. It never counts as a genome or a tool-routing target. Closing with unsaved edits offers Save, Discard or Cancel. Track settings apply only to the genome and view they were opened from, and fail visibly if that genome or view has since closed. The new **General → Sidebar Panels** page configures sidebar position, width, startup visibility, default/remembered panel, panel and Explore-section visibility and order, auto-follow and auto-open. Existing `localStorage` layout values migrate on first use.
- **Structured Protocol Manager & Built-In Kit Catalog**: Added `ProtocolRegistryService`, `ProtocolManagerUI`, `ProtocolRecipeEvaluator`, 29 built-in commercial kit and enzyme YAML protocols across 6 categories (`cloning_assembly`, `pcr_polymerase`, `restriction_digest`, `mutagenesis`, `crispr_oligo`, `transformation_screening`), active lab presets, custom user protocols, design-time integration with Primer Designer and Molecular Cloning, and 5 `protocol_management` tools (`list_protocols`, `get_protocol`, `select_experiment_protocols`, `calculate_protocol_mix`, `save_custom_protocol`). See [Protocol Manager](docs/user-guides/PROTOCOL_MANAGER.md).
- **`@` Protocol & Linked Project File Mentions in Workspace Chat**: Added inline `@` picker (`WorkspaceProtocolReferences`) to reference wet-lab protocols and linked project files in AI chat using whitelisted bibliographic/catalog metadata without mutating lab presets or workspace tab scope.
- **Versioned Protocol References in Project Manager**: Added insertion and storage of versioned protocol references (`id`, `version`, `source`) inside Project Manager manifests (`ProjectProtocolReferences`, `ProjectXMLHandler`).
- **Read-Only Protocol Catalog Skills & Experiment Templates**: Added `protocol_catalog` and `protocol_reference_audit` built-in skills, 6 inactive experiment-catalog category templates under `.agent/skills/templates/experiments/`, and on-demand `experiment_id` lookup with inherited protocol references via `get_skill`.
- **Autonomous Molecular Cloning & Experimental Design Reports**: Added end-to-end closed-loop molecular cloning (`CloningStrategyPlanner`, `CloningVerificationEngine`, `ClosedLoopRefiner`, `CloningArtifactStore`, `CloningProtocolGenerator`, 11 `cloning` tools + `check_primer_dimer`, and the `molecular_cloning` skill) covering restriction insertion, Gibson/NEBuilder/In-Fusion, Golden Gate, SDM, CRISPR oligo annealing, and Gateway BP/LR, with 6 deterministic verification gates, multi-CDS operon/flanked-gene/non-coding insert verification, and full experimental design reports with embedded diagnostic gel SVG opened directly in a workspace Markdown tab. See [Autonomous Molecular Cloning](docs/user-guides/MOLECULAR_CLONING.md).
- **Markdown Report Active Tab & `write_markdown_file`**: Allowed workspace Markdown report tabs to act as the Active Tab with ChatBox content access and added the `write_markdown_file` utility tool.
- **Opt-In Full Access & Confirmation Preferences**: Added opt-in **Full Access** mode, persistent tool approval prompts that stay visible until decided, uncertain-intent confirmation, full conversation + Agent Activity + retained workflow record copying (**… → Copy Context**), collapsed workflow progress with aspect status blocks, and bottom-docked Active Tasks. See [Confirmation Preferences](docs/user-guides/CONFIRMATION_PREFERENCES.md).
- **Project Manager File Management & Details Panel Redesign**: Added file multi-select, drag-and-drop moves on disk, semantic folder icons, expanded standard folders, safe delete, auto-refresh of external file changes, direct open in a new genome tab, and a redesigned Details Panel with a draggable splitter and bottom selection bar.
- **Independent Evidence Review, Design Review & Provenance Inspector**: Added local Design Review, Simulation Evidence, project association, trusted status/source identity checks, Project History & Provenance evidence inspector, and Benchmark 2.0 evidence/usage reporting. See [Independent Evidence Review](docs/user-guides/INDEPENDENT_EVIDENCE_REVIEW.md).
- **Welcome Screen, Plasmid View, Gel & File UX**: Added Plasmid and missing file-type quick-load buttons to the Welcome Screen, four dedicated settings panes for Plasmid View, expanded gel stains with grouped color previews and standalone workspace tab layout, full local path display with **Save As**, and activating existing genome/plasmid tabs on repeated opens.
- **SQLite Hybrid Storage Layer**: Built on Electron's bundled `node:sqlite` (zero native addons) with reusable idle-timeout worker pools (`SqliteWorkerClient`), cross-process locking, crash-safe two-phase switching (`enable` / `disable` / `resume`), and automatic SQLite initialization for fresh user profiles.
- **Project Catalog Revisions, Provenance & Handoff Bundles**: Added per-project versioned updates, crash recovery for Save / Save As, revision history browsing & safe rollback, `compact` + `VACUUM` history pruning, linked chat/analysis input provenance (`genomeId` + `sourceSha256`), a unified **Research Timeline** in the Project Manager Details Panel, and SHA-256 verified **Portable Handoff Bundles** (export & import).
- **Workspace Chat FTS5 Full-Text Search**: Added dual-backend SQLite + FTS5 (`unicode61`) storage for workspace chat sessions with conflict-copy preservation and an in-drawer **Search chats...** bar.
- **Persistent AI Long-Term Memory (SQLite + FTS5)**: Added global and project-scoped persistent memory storage, benchmark-safe prompt recall, built-in ChatBox tools (`remember_memory`, `recall_memory`, `forget_memory`), JSON export/import, and unified Storage & Memory management panels in Settings. See [Workspace Storage & Memory](docs/user-guides/STORAGE_AND_MEMORY.md).

### Changed

- **Unified Workspace Chat & Isolated Genome Tool Execution**: Unified all user conversations in Workspace Chat (`WorkspaceChatHost`, `WorkspaceConversation`), retired floating genome chat panels, defaulted Workspace AI to the most recently worked project on startup, gave each live genome tab its own `GenomeToolExecutor`, enforced multi-genome `windowId` targeting with confirmation dialogs, and opened external tools in workspace readers.
- **Project Manager Header Cleanup**: Removed the redundant Project Manager stats strip and Chats header button.

- **Genome Toolbar Cleanup**: Removed the ChatBox toggle button from the genome toolbar and its ChatBox control entry from toolbar customization. Workspace Chat stays reachable from the workspace action bar (with the <kbd>⌘/Ctrl</kbd>+<kbd>B</kbd> shortcut), the `toggle_chatbox` tool, and benchmark/workflow automation.

- Add Projects & Storage settings: persistent future-project defaults and interactive import mode; move existing workspace storage diagnostics and cache controls, distinguish configuration export from data backup.

- Simplify the Options menu to Settings and five direct links to the Model Providers, ChatBox, Agents, Skills and MCP Servers pages. General settings remain in the full Settings window; platform-specific Settings shortcuts and existing settings entry points are retained.

- Regenerate every application icon from one source with `npm run icons:build`. The macOS icon now follows the Apple icon grid, so it shows at the same size as other apps in the Dock, and includes the 1024px Retina size it was missing. Windows builds use a real multi-size `build/icon.ico`, the background noise in the artwork is cleaned up, and the documentation site loads a 64px favicon instead of the 1024px logo. Duplicate and unused icon files are removed.

## [0.800.0] - 2026-12-20

### Added

- Add the `codexomics` command line, a third way to run CodeXomics tools next to ChatBox and the MCP server. It works whenever the app is open, with no MCP server or key: the app listens on a local socket in `~/.codexomics` that only your account can use. Commands: `status`, `windows`, `tools list`, `tools describe`, `call <tool>` and `chat <prompt>` (with progress). `--json` prints one envelope with stable error codes and exit statuses, `--param key=value` is coerced and checked against the tool's schema before anything runs, and a timeout or Ctrl-C stops the work in the app. While a ChatBox turn runs, the CLI may read a genome but not change it (`BUSY`, exit 7). `--url` sends the same commands to an MCP server instead. See [Command-Line Interface](docs/user-guides/CLI.md).
- The Command Line window completes parameter values (chromosomes, enums, booleans), shows grey inline suggestions and a parameter checklist, copies selected output automatically, has a right-click menu and middle-click paste, and cleans up pasted commands. It now has its own Edit menu, so ⌘/Ctrl+C, V and A act on the console instead of the genome window.
- Add a **Command Line** window: the **CLI** button on the genome toolbar, **Tools → Command Line…**, or <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd>. It runs the same `codexomics` commands against this app with Tab completion of commands, tool names and parameters, history, coloured JSON, per-command exit status, Copy as shell command, and Stop.
- Tool YAML definitions accept a `surfaces` list (`chatbox`, `mcp`, `cli`) naming the entry points that offer the tool. The benchmark, task-checklist, skill and tool-discovery tools are marked ChatBox-only. The MCP `/health` endpoint now reports `appVersion` and `mode`.
- Add a single **Settings** window for every preference, opened with <kbd>⌘,</kbd> / <kbd>Ctrl+,</kbd> or **Options → Settings…**. A sidebar groups sections under General, Genome View, AI Assistant, Tools and System, and a search box finds individual settings across all of them (English labels or Chinese keywords) and highlights the match. The existing panels move into the window unchanged; every older entry point (menus, toolbar, track gears, the `toggle_settings_modal` tool) opens the matching section. New sections cover Literature and the BLAST+ installation.
- Export and import every setting from **System → Import, Export & Backup**. Exports never contain API keys, tokens or Authorization headers; importing keeps the credentials already stored on the computer. Older General Settings exports still import.

### Changed

- Make the Restriction Enzyme Browser and the DNA Marker / Ladder Browser resizable from every edge and corner, using the same resize handles as the other floating tool windows, and align the Gel Electrophoresis window header with the two browsers (neutral header background, shared title typography, and icon and close-button hover styling).
- Make Midnight the default style for new settings. The left sidebar groups track controls, details, exploration, and file information into separate views. The overview ruler offers Full, Compact, and Minimal display modes.
- Use a shared model catalog for the ChatBox picker and the **Default Model** tab. Both show friendly model names and include saved custom models.

### Fixed

- Let the **Settings** window be widened after the app window grows. Its width limit was read once when the app started, from the size the window had at that moment, so after maximizing the app the Settings window still stopped at the startup width. The limit is now read when a drag starts, and the default width follows the viewport too. Other resizable dialogs with a viewport-relative limit behave the same way.
- Let the plasmid map fill its map area. The map was capped at 90% of the available height, which left an empty strip above and below it, and it sat inside a bordered card. The map now uses the whole area between the toolbar and the legend, the card border is gone, and the toolbar, map and legend share one background. The expand button is removed, because it only lifted the 90% cap.
- Capture the area that is actually on screen. A track screenshot in `visible` mode now stops at the edge of the track area instead of taking in the sequence panel, splitter or status bar below a partly hidden track, and the scroll it uses to bring a track into view is undone afterwards; it used to leave the track area scrolled, and it has no scrollbar to scroll it back. `full` mode keeps the scroll position of panels inside the target, so a scrolled sequence panel shows the rows on screen instead of the first ones, and it renders at the display's pixel density like the other screenshots. Asking for a track that is not displayed reports that instead of saving a blank 1×1 image, `visible_tracks` reports `mode: "visible"`, and capture edges are rounded after the UI zoom is applied, so a zoomed capture no longer picks up a stray pixel row.
- Report a failed Deep Gene Research run as failed. DGR's task status carries the failure reason in its `error` field, and the MCP result unwrapper threw it as a tool error. The ChatBox retried the poll and then said the server could not be reached, and `get_annotation_research_workflow` never recorded the run as failed, so it stayed "active", counted against the per-researcher run limit, and `repeatPolicy: "skip-covered"` kept resuming it.
- Turn a target-bound direct `deep-gene-research` run into a reviewable ChangeSet, as documented. The ChatBox archived the report without its target, which the archiver always rejects, and nothing registered the report as a gene attachment, so every real DGR proposal was refused with "Archive DGR research task … as a gene report". The ChatBox now archives the run through `archive_annotation_research` with its correlation id and the exact feature the proposal names, and creates the ChangeSet bound to that feature. Direct submissions without a `correlationId` get one, so they can be archived later. A run that cannot be archived and verified is reported in the chat; no ChangeSet is created for it.
- Poll research runs one request at a time. A fixed 5 s interval kept firing while a status request (up to 120 s) or the completing archive was still running, so requests stacked up when DGR was slow. Failed polls now back off from 5 s to 60 s, and polling stops only after eight failures in a row, several minutes, which is long enough for DGR to restart. The progress dock shows that a status check is being retried.
- Poll, fetch and cancel a research run without connecting Deep Gene Research by hand first. After a restart, `get_annotation_research_workflow`, `cancel_annotation_research`, ChatBox polling and the dock's Cancel button failed with "HTTP server deep-gene-research not connected", because DGR does not auto-connect. They now connect it on demand, as `start_annotation_research` already did.
- Report a completed workflow run that CodeXomics could not archive or turn into a ChangeSet as completed, with the reason. It used to be retried as a lost connection. The chat now shows that the research finished, why it could not be processed, and that `get_annotation_research_workflow` retries the step.
- Resume tracking unfinished Deep Gene Research runs when their genome is opened, after a restart included. The ChatBox kept its runs in memory only, so a restart lost them: a workflow run stayed "in progress" in the companion file until someone asked about it, and a direct run's result was never fetched. Opening another genome pauses the runs of the previous one instead of failing their polls. Opening that genome again resumes them. Only runs the ChatBox started are resumed; runs from MCP or CLI callers are left to them.
- End a research run that Deep Gene Research no longer has (`Task … not found`, after its result expired or with another access token) on the first answer. Polling used to retry it until the error budget ran out, and its workflow record stayed active.
- Show DGR's `cancel_requested` state as **Cancelling…** in the progress dock, without offering Cancel again.
- Stop rendering DGR report download links that cannot open. DGR serves them only with its bearer token, which never leaves the main process, so the links always returned 401. The chat now lists the server URLs as text and notes that they need the token; the local report copy and the archived gene attachment remain the way to open a report. Archived reports are in the gene's **Resources** tab.
- Finish `analyze_interpro_domains` within its declared 120 s. Its InterProScan poll allowed five minutes on its own, as long as a whole benchmark test, and its UniProt, submission and result requests had no timeout, so a busy EBI queue or a stalled connection held the round until the test timed out with no tool result. Every request is now bounded and cancellable, and a job still queued at the deadline comes back as a `TIMEOUT` failure with its EBI job id. `get_uniprot_entry` uses the same bounded requests.
- Report timed-out benchmark tests accurately. The recovered record counted each finished call twice, dropped which tool was still running, and showed 0 rounds and a 0 ms response time. It now lists each call once, marks the tools still running (`pendingTools`), and records the rounds and how long the turn ran.
- Score a highlight removed by id as removing that highlight. Function-call benchmark results dropped the call id, so the scorer could not match the removal to its result and failed a correct `list_highlights` → `remove_highlight(id)` run on missing coordinates.
- Say that `simulate_gel_electrophoresis` opens the Gel Electrophoresis window. Its description and result never mentioned it, so models followed a finished simulation with a redundant `toggle_gel_electrophoresis` call.
- Deliver agent progress from `codexomics_chat`. The preload bridge did not allow the `mcp-agent-progress` channel, so every progress update was dropped and MCP clients in agent mode never received one.
- Answer MCP genome tool calls after a slow start. The renderer created its internal MCP handler after a fixed 200 ms delay, while the handler's script loads at the end of a chain of seven; on a cold start the delay lost, the handler was never created, and every genome tool from every MCP client (`navigate_to_position`, `get_current_state`, `codexomics_chat`, ...) waited out its 30 s timeout. The handler now starts once its script has loaded, and a call that arrives before then gets an immediate "not ready" error.
- Remove the System → Memory page. Its sequence-length and global rendering controls saved values that the genome loader and renderer never used. Tracks with a rendering mode expose it in their own settings.
- Translate with the genetic code that was asked for. `translate_dna` advertised `genetic_code` and `include_stop_codons` but dropped both on every execution path, so a mitochondrial or Mycoplasma translation silently came back in the standard code. The ChatBox, the multi-agent route and MCP clients now share one implementation backed by 20 NCBI translation tables (`GeneticCodes.js`), addressed by id (`11`, `4`) or name (`bacterial`, `vertebrate_mitochondrial`, `mycoplasma`). An unknown code is an error instead of a fallback to the standard code.
- Fix the Analysis agent's local fallback for `translate_dna`, which returned an empty protein in reading frame 1 because it passed the frame to a function that expects a strand.
- Restore `codon_usage_analysis`. The single-gene implementation was lost when ChatManager was split into services, so every call failed. It is back in `GenomeAnalysisService`, matches an exact gene name or locus tag before a partial one, splices joined CDS locations and honours `/codon_start`.
- Count reverse-strand genes on their coding strand in `genome_codon_usage_analysis`. Features carry a numeric strand, the check compared it with `'-'`, and so every reverse-strand gene was counted in the wrong orientation.
- Read a genome with the genetic code it is annotated with. Codon usage, variant effect prediction, the protein rows of the sequence view, gene details, protein search and BLAST six-frame translation used the standard code whatever `/transl_table` said; they now use the CDS's own table, else the one most CDS features of the chromosome carry. Both codon usage tools accept `genetic_code` to override it.
- `findORFs` takes a genetic code for its stop codons and can start ORFs at the table's alternative initiation codons; the default stays ATG with the standard stops.
- Translate CDS features under their own `/transl_table`. Adding a CDS annotation and exporting protein FASTA used the standard code for every table, and export refused any CDS without a `/translation` unless it was table 1 — including bacterial table 11. A GTG or TTG initiation codon is now written as Met, and an auto-generated `/translation` no longer ends in `*`. `export_protein_fasta` reads the `genetic_code` parameter its schema declares.
- Translate RNA input and resolve ambiguous codons that encode one residue whatever the ambiguous base is (`GCN` is Ala rather than `X`).
- Make `npm run lint` work inside a git worktree. ESLint cascaded to the parent checkout's configuration and ignored every file; the configuration is now marked as the root.
- Persist settings that were lost on restart: search options, track settings, gene details, agent and skill state, external MCP servers, MCP and bridge toggles, custom external tools and plugin options now live in `preferences.json`. Managers that read them at startup wait for the stored values, and the MCP server list is no longer overwritten with the defaults before it loads. Authorization headers are encrypted like other credentials.
- General Settings: **Reset to Defaults** restored an unrelated settings shape and then failed; it now restores the real defaults. **Clear Cache** no longer deletes saved custom endpoints, the BLAST+ setup, literature settings, style hints or chat history from local storage. About shows the real version and system information instead of overwriting the Security panel, and its documentation links open.
- Give Tab Settings its own Clear Cache button id; it shared one with General Settings, so its button did nothing and the General one also cleared the tab cache.
- Literature settings move from local storage into the app configuration, so they are backed up, exported and kept by Clear Cache.
- Keep queued sequence edits anchored to source coordinates and write results to a separate GenBank file. Compound features retain their segments and accession references, and affected CDS translations are checked during export.
- Use bounded regional BAM and SAM reads and cancel work superseded by navigation. Coverage uses aligned bases from the CIGAR operations when depth is available. Empty BAM track diagnostics check the full reference list.
- Score automatic benchmarks from the current request's calls and execution results. Accept declared search and GenBank alternatives, allow showing Reads after a successful import, and check that restriction digest, gel simulation, and track visibility workflows reach their requested steps.
- Propagate MCP request cancellation and deadlines to active tool execution, and mark structured tool failures as errors in MCP replies.

### Security

- Upgrade the desktop runtime to Electron 43.8.7. Source installs and packaging require Node.js 22.12 or later in the 22.x line. The standalone test suite remains covered on Node.js 20 and 22.

### Performance

- Gate verbose renderer console output behind a debug flag. The renderer carried roughly 4,000 `console.log`/`debug`/`info` calls, many inside per-frame render loops and per-read draw loops; in Electron each one marshals its arguments to the DevTools protocol even with DevTools closed. Verbose channels are now no-ops unless debug logging is enabled — `warn` and `error` are never suppressed. Enabled automatically in development, and toggleable at runtime with `CodeXomicsDebug.enable()` / `.disable()`.
- Stop serializing LLM request payloads and responses for logging. 21 `JSON.stringify(payload, null, 2)` calls ran on every LLM round, serializing the whole growing conversation on the UI thread; because they are call arguments, gating the console alone would not have removed them. Objects are now passed directly to the console, which DevTools renders lazily.
- Coalesce wheel-zoom rendering into one commit per animation frame. A trackpad emits wheel events far faster than the display refreshes, and each one previously triggered a full synchronous track re-render, stacking several rebuilds into a single frame.
- Append to the AI thinking log instead of rebuilding it. `updateThinkingMessage` used `innerHTML +=`, which re-serialized and re-parsed the entire accumulated log on every step — quadratic over a round that appends dozens of times.
- Vendor Font Awesome locally instead of loading it from a CDN. The remote stylesheet blocked first paint on network latency and left every icon broken offline. Applied across all 15 application windows.

- Stream LLM responses token-by-token in the AI ChatBox. Replies now render as they are generated instead of appearing only after the entire multi-round agent loop resolves, which was the single largest source of perceived latency in the chat. Supported for all providers: OpenAI, Anthropic, Google Gemini, DeepSeek, SiliconFlow, OpenRouter, MiniMax (global and CN), and local OpenAI-compatible runtimes.
- Coalesce streamed tokens into one DOM write per animation frame and append them through a single text node, avoiding the quadratic re-parse cost of growing `innerHTML`.

### Changed

- **The two genome rulers share one display setting.** The overview ruler carried three buttons (collapse, sequence selection, show/hide the coordinate ruler) and the coordinate ruler its own selection button, giving five independent states that reset on every launch. The overview ruler now has a single control that cycles **Full** (both rulers, overview expanded), **Compact** (slim overview plus coordinate ruler — the new default) and **Minimal** (slim overview only). The choice is saved as `ui.rulerDisplayMode` and restored on restart. Sequence selection lives only on the coordinate ruler, which is aligned with the tracks and precise to the base; the overview ruler is for navigation (click to jump, drag or resize the viewport, double-click to zoom).
- **The left sidebar is grouped into views behind an icon rail.** Its 12 panels used to stack in one scrolling column, so opening Gene Details pushed Track Control and Show Features off screen. A rail on the left now switches between four views: **Display** (Track Control, Show Features), **Inspect** (Gene, Primer, Read and Variant Details — opens automatically on a selection and returns to the previous view when the details close), **Explore** (Search Results, Operons in View, Bookmarks, with a result-count badge) and **Info** (File Information, Statistics). Clicking the active rail icon hides the sidebar. Section headers collapse on click, closed panels can be reopened from a "Hidden panels" row in their view, and each genome tab remembers its view. The redundant sidebar Navigation panel (the toolbar has the same Previous/Next buttons) is now hidden by default.
- **Model selection now has one home per concern.** Four surfaces previously decided which model answered: the Configure LLMs provider tabs, Configure LLMs → Model Selection, Agent Settings → Model, and the ChatBox composer picker — with the last two writing the _same_ two settings. Agent Settings → Model is now **Generation** and keeps only temperature, token limit, timeout, system-prompt and function-calling toggles; its provider/model dropdowns are gone. Configure LLMs owns credentials and the default model; the composer picker owns the per-conversation override, and its _Auto_ entry follows that default.
- Removed the ChatBox "Primary Model Type" selector. `getProviderForModelType()` resolves reasoning, task, and code from the same `modelTypes.main` entry, so four of its five options were indistinguishable once a main model was configured. The setting stays at `auto`, which resolves exactly as before for anyone who never changed it.

- **Multi-Agent Settings is now Agent Settings**, covering both execution modes rather than only the multi-agent one. Single-agent and multi-agent are now presented as a mode choice inside one panel; everything the assistant thinks with — model, execution limits, context/prompt composition, memory, and skills — applies to both modes and lives here. Tabs: Mode, Generation, Execution, Context, Memory, Skills.
- **ChatBox Settings now covers only presentation.** It had accumulated the agent's brain: `functionCallRounds`, tool-repetition limits and early completion sat under "Behavior"; all 15 prompt-composition and dynamic-tool controls sat under "System Prompt"; temperature and token limits sat under "Models". None of that describes the ChatBox as a UI — it governs the agent loop in both modes, so those 36 controls moved to Agent Settings. Remaining tabs: Display, Chat, Advanced, Examples. Storage keys did not move, so existing configuration is preserved and no migration runs — only the panel a control is rendered in changed.

### Added

- **A thinking level for the ChatBox.** A control beside the model picker (and **Thinking level** in Agent Settings → Generation) sets how much the model reasons before answering: _default_, _off_, _low_, _medium_ or _high_. It appears only for models with a thinking control and offers only the levels a model accepts. Each provider receives its own form: Claude adaptive thinking with an effort level (a token budget on older thinking models), Gemini `thinkingLevel` / `thinkingBudget`, OpenAI `reasoning_effort`, OpenRouter `reasoning`, DeepSeek thinking on/off, and SiliconFlow `enable_thinking` for Qwen3 hybrid models. While thinking is on, the output limit is raised to 8K–16K tokens so the reasoning does not consume the answer. Oracle-assisted benchmark runs ignore the setting.
- An inline model picker beside the ChatBox input box. It doubles as the active-model indicator: previously nothing in the ChatBox showed which model was answering, and switching meant opening Settings. Options are grouped by provider, disabled providers are omitted, and a selection whose provider is later disabled falls back to Auto. Its _Auto_ entry follows the default model set in Options → Configure LLMs.
- Agent Skills support. Skills are expert, multi-step workflows that teach the assistant the correct tool chain for a domain task, replacing improvised chains of ten or more tools. Skills load progressively: only a one-line-per-skill index enters the system prompt, and a skill's full workflow is fetched on demand through the new `get_skill` tool, so an installed-but-unused skill costs nothing beyond its index line. `get_skill` returns both the executable plan (steps, parallel groups, preconditions, agent notes, output template) and the Markdown guide explaining it. `list_skills` enumerates skills with optional category and free-text filters.
- A **Skills** button in the ChatBox action bar, next to MCP Tools and MCP Servers, opening the Skills settings panel directly.
- Rewritten `primer_design` skill (v2.0.0), the one workflow that ships built-in. Every tool name and parameter is now checked against the real tool registry by a unit test. The workflow calls `design_primers` once with `geneName` — that tool already performs gene lookup, sequence extraction with primer-binding buffer, and coordinate mapping — instead of the old five-step chain that hand-fetched sequence and lost the genomic mapping. Adds hairpin screening, thermodynamic genome-wide off-target scanning, and writes both primers to the Primers track.
- User-provided skills, in either the Anthropic Agent Skill bundle format (`<dir>/SKILL.md` with `name`/`description` frontmatter, plus bundled resource files) or the CodeXomics native format (`<skill_id>.md` with structured `steps`/`parallel_groups`/`outputs`). Drop them into the `skills/` folder under userData and press Reload. User skills cannot shadow built-in skill ids.
- Skills are suppressed during benchmark runs. The skill index is omitted from the system prompt whenever the app is in benchmark mode, so benchmark prompts stay identical to what they were before skills existed and installing or enabling a skill cannot move a benchmark score.
- Skills tab in Agent Settings: browse installed skills with their triggers, tool counts, and requirements; filter them; enable or disable individual skills (disabled skills leave the prompt entirely); rescan the skill folders; and open the user skills directory. Parse diagnostics for malformed skills are shown in the panel.

- Paging controls in the main toolbar, next to the zoom buttons: previous/next page (one screen at a time) and jump to the start or end of the sequence. All four preserve the current window width, so paging into either end of the sequence slides the view instead of shrinking it — which also fixes the next-page button in the sidebar and over the genome view collapsing the window when it reached the last partial page.
- New `enableStreaming` ChatBox setting (Behavior tab, on by default) to toggle streamed responses.
- Auto-refresh the model list of every LLM provider in Options → Configure LLMs. Each provider tab fetches its live catalogue from the provider's own listing endpoint — `/models` for OpenAI-compatible providers and the custom endpoint, `/v1/models` for Anthropic, `v1beta/models` for Google — so newly released models are selectable without shipping an app update. Lists refresh when a provider tab is opened (cached for 6 hours), immediately after an API key or endpoint changes, and on demand via a per-provider **Refresh** button; a status line reports the model count and age. A successful refresh replaces the shipped list outright — only models the provider actually reports are offered, so a retired model can no longer be selected and fail at request time; the shipped entries survive as the labels (pricing, sizes) of the models that came back, and a model the listing endpoint omits can still be entered through **Other (specify below)**. A failed or unsupported refresh keeps the built-in list rather than emptying the selection.

- A completed Deep Gene Research run now materializes its annotation proposal as a reviewable ChangeSet automatically. A direct `deep-gene-research` call previously ended at a chat message asking the curator to run `create_annotation_changeset` by hand, so research finished and nothing happened; target-bound `start_annotation_research` runs already created theirs. The ChangeSet is created `awaiting_approval` and is never applied — approval still gates every genome mutation — and a proposal DGR could not ground (`draft_requires_evidence`, `draft_requires_target`) or one whose provenance chain is incomplete is reported in the chat instead of being forced through. Re-processing the same completed task returns the existing ChangeSet rather than stacking duplicates in the review queue.
- A persistent research progress dock in the ChatBox, between the transcript and the input box. The Deep Gene Research status bubble is pinned where the run was submitted, so it scrolled out of view as soon as the conversation moved on and a multi-minute run looked stalled. The dock never scrolls away and shows each tracked run's gene, status, progress bar, current step, and a ticking elapsed-time clock, with buttons to cancel the run or jump back to its full status bubble.

### Removed

- The ChatBox **Timeout** field in Agent Settings → Generation. Nothing read it; provider requests are bounded by `llm.requestTimeoutMs`.
- ~25 non-functional controls from the old Multi-Agent Settings panel. An audit against their consumers found the entire LLM Configuration (6), Memory System (11), and Performance (4) tabs, plus 6 of the 8 System-tab controls, were written to config and never read by any code path. The Agent Management list also offered Sequence/Protein/Network toggles for agents that do not exist, while the registered DeepResearch and Coordinator agents had no toggle; the list now derives from a single `AGENT_TOGGLES` map so the UI cannot drift from the registered agents again.
- Five built-in agent skills (`automated_research`, `gene_annotation_improvement`, `operon_analysis`, `variant_context_analysis`, `multi_window_routing`). An audit against the tool registry found they referenced tools and parameters that do not exist, and each one costs a line in every system prompt. Only `primer_design` ships built-in; users can add their own skills to the user skills folder.

### Fixed

- **The ChatBox thinking control now works with DeepSeek, including through Zhongkeyu.** The control was hidden for every Zhongkeyu model except GPT-5, and DeepSeek only got an on/off switch. Measured against the live API, DeepSeek V4 takes `reasoning_effort` as well as `thinking`: _low_, _medium_ and _high_ used about 600, 880 and 2,100 reasoning tokens on the same problem, and _off_ none. DeepSeek levels now send both, and Zhongkeyu maps each model by family. For a model without a thinking control the composer shows a disabled _Thinking: fixed_ control that explains why, instead of hiding it.

- **Tool loops keep the model's thinking between rounds.** Each round rebuilt the assistant turn without what the provider produced before calling a tool: Anthropic thinking blocks and their signatures, Gemini thought signatures, DeepSeek's `reasoning_content`. Those providers need it back on the next round of the same turn, and with thinking enabled reject the round without it. It is now carried on the transcript and restored in each provider's own shape, only within the current turn, and dropped when context trimming has edited earlier history. A provider that still rejects it gets the round once more without it.
- The ChatBox model picker shows friendly model names, lists models entered through "Other (specify below)", and its _Auto_ entry names the model it resolves to. The Default Model tab builds from the same catalog. The picker now also refreshes when settings or the LLM configuration change; it listened for an event nothing fired.
- The shipped Claude model ids used dots (`claude-sonnet-4.6`) where the Anthropic API uses dashes (`claude-sonnet-4-6`), so requests to the default Anthropic model failed until the model list had been refreshed from the API. The shipped ids are corrected, saved configurations and ChatBox overrides are migrated on load, and the Anthropic request path rewrites any remaining dotted id. The Opus 4.7 and Haiku 4.5 price labels are corrected too.
- Temperature is no longer sent to Claude models that reject sampling parameters (Opus 4.7 and later, Sonnet and Haiku 5 and later).
- **The in-app benchmark now runs the ChatBox pipeline it claims to measure.** Each test runs inside a real ChatBox conversation (`startConversation()`), which it previously skipped. As a result a timed-out test could never be aborted and kept executing tools under later tests, a leftover abort from an earlier chat failed every test, and a user message could start a second loop on top of a running test. The default harness mode is now `production-parity`: the user's temperature, streaming, tool-selection limit, Smart Executor and agent routing apply, and the round loop ends on its own. The earlier controlled configuration (oracle early stop, temperature 0, no streaming, 24-tool pin, Smart Executor and agents off) is still available as `oracle-assisted`, chosen in the Benchmark panel or with `start_benchmark`'s `harness_mode`. Every run records `harness_mode` and the request settings that were in force, and interaction records now log the temperature actually sent instead of the provider's unused field.
- Smart Executor results keep `tool_call_id`, `tool_name` and `executionTime` and come back in call order. Smart Executor is on by default, and without the ids every round of native tool calls fell back to the prose transcript in normal ChatBox use. It also stops between tools once its request is cancelled, instead of re-queueing every call for the standard executor.
- A request that was aborted and is still unwinding can no longer end, or keep running tools under, the request that replaced it. Abort checks now use the request's own controller, and `endConversation(requestId)` only ends the request it names.
- Opening the Benchmark panel no longer removes the skill index from ordinary ChatBox requests; only an active run counts as benchmark mode.

- The ChatBox model picker only ever offered "Auto". It read `window.llmConfigManager`, which is never assigned — the live instance belongs to ChatManager — so the provider list was always empty. It now resolves the real manager, repopulates when opened (LLM config loads asynchronously and can change at any time), and says why the list is empty instead of silently showing a lone "Auto".
- Range-slider labels rendered as one run-on line ("0 (Deterministic) 0.7 2 (Creative)"). The only rule for them lived in the unlinked `css/legacy/` and was scoped to `#chatboxSettingsModal`; it is now unscoped in an active stylesheet.

- Repair the YAML frontmatter of five shipped agent skills. `parallel_groups:` was written as a mapping key inside the `steps:` sequence, which is invalid YAML, so every one of those skills failed to parse — the files had never been machine-read. Lifted to the top level, where the skill spec documents it.
- Restore tab switching in the Multi-Agent Settings modal. The rules that hide inactive tab panels lived only in `css/legacy/`, which is no longer linked, so every tab's content rendered stacked at once.
- Bind annotation ChangeSets to the archived research proposal. A Deep Gene Research proposal is a structured, citation-verified artifact, but nothing stopped one from making the trip through a model's prose and arriving paraphrased. Worse, the verification chain keyed off fields the paraphrase dropped: without `researchSummary.schema` the archived-report lookup was skipped, and without `schema` the v2 validation was skipped — so a paraphrase silently bypassed citation-to-abstract validation, the current-annotation binding, and the proposal hash check, then landed on the loose legacy path. `create_annotation_changeset` now resolves the proposal itself when `researchRun` names a stored task, treats the archived snapshot as authoritative, and rejects a supplied proposal that does not match byte for byte.
- Correct the screenshot capture region under UI zoom and in full-track mode. `capturePage()` expects device-independent pixels but the renderer measured targets in CSS pixels, so the two agreed only at zoom 1 and any zoomed capture grabbed the wrong or an empty region. Separately, `mode: "full"` composed a cloned DOM into an SVG `foreignObject` loaded from a `blob:` URL, which Chromium taints on export — every full capture silently fell back to a visible-only screenshot while still reporting `mode: "full"`. Full captures now use a `data:` URL, materialize `::before`/`::after` content, embed the web fonts in use, and report the mode actually captured when a fallback occurs.

### Documentation

- Document the Agent Skills subsystem: formats, progressive disclosure, architecture, safety limits, and how to add a skill (`docs/developer-guides/AGENT_SKILLS.md`).
- Synchronize the canonical repository documents and MkDocs site with version `0.722.0`.
- Document long-running Deep Gene Research end to end across the user and developer guides: the ChatBox progress dock, automatic task polling, automatic ChangeSet materialization and its fail-closed outcomes, ledger-based deduplication, and troubleshooting for a run that appears stalled or produced no ChangeSet.
- Add current production-readiness release notes, Node.js 20/22 build guidance, strict documentation validation, and a supported GitHub Pages deployment workflow.
- Correct the documented Electron runtime from `42.4.0` to the Node 20-compatible `41.7.1` restored after the release cut.

## [0.723.0] - 2026-10-29

### Added

- Complete application update status window with release notes, progress, cancellation, retry, package-specific guidance and confirmed restart.
- Signed multi-platform release workflow with update manifest, architecture, file-size and SHA512 validation before draft assembly.

### Fixed

- Silent update failures, duplicate checks and stale status replies.
- Electron network timeouts during connection setup and stalled responses.
- macOS update readiness before native signature verification finishes.
- Main menu actions and shortcut routing, including project-manager dispatch.
- Missing DMG background generation in clean local distribution builds.

## [0.722.0] - 2026-06-10 - PRODUCTION-READINESS RELEASE

**🚀 Milestone: Production hardening across security, release engineering, and CI**

### 🔒 Security

- Encrypt LLM API keys at rest using the OS keychain via Electron `safeStorage` (`src/main/secret-store.js`); legacy plaintext configs are migrated automatically on next save.
- Harden the renderer Content Security Policy: explicit CDN allowlist for `script-src`, TLS-only `style-src`/`font-src`, and new `frame-ancestors 'none'`, `form-action 'self'`, `worker-src`, `manifest-src` directives (no `unsafe-eval`).
- Remove the `com.apple.security.cs.debugger` macOS entitlement (must not ship in production).
- Add `SECURITY.md` with a private vulnerability-disclosure policy and tracked hardening follow-ups.

### 📦 Release Engineering

- Upgrade Electron `27.3.11` to `41.7.1` (off end-of-life) and electron-builder to `25.x`; production dependency audit is clean (0 vulnerabilities).
- Add auto-update via `electron-updater` with a background check on launch, a restart-to-install prompt, and a **Help → Check for Updates…** menu item.
- Add code-signing + Apple notarization support through an env-var-driven `afterSign` hook (`build/notarize.js`) and a GitHub Releases publish feed; document the process in `RELEASING.md`.
- Add structured logging and crash capture via `electron-log` + `crashReporter` (`src/main/logging.js`).

### ✅ Quality & CI

- Green CI baseline: fixed lint and a stale test, removed unused dependencies, and added version + tool-registry + coverage gates plus a packaging smoke job.
- Add a Vitest coverage floor and a Playwright Electron end-to-end smoke test harness (`npm run test:e2e`).
- Add `docs/developer-guides/TESTING_AND_DECOMPOSITION.md` documenting the testing strategy and a decomposition plan for the largest modules.

### ✨ New Features

- Added a dedicated Primers track with toolbar toggle, track settings support, and ChatBox/MCP primer annotation list/clear tools.

### 🐛 Bug Fixes

- Added the missing `get_operons` tool registry schema so dynamic system prompts and benchmark runs can load operon tool metadata.

## [0.7.0-beta] - 2026-05-08 - BETA UPDATE

**🔧 Milestone: Version Update to v0.7beta**

### ✅ Changes

- Updated version to v0.7beta
- Updated Agents.md to v0.7beta

## [0.6.0-beta] - 2026-05-04 - BETA UPDATE

**🔧 Milestone: Version Update to v0.6beta**

### ✅ Changes

- Updated version to v0.6beta
- Updated Agents.md to v0.6beta

## [0.533.0-beta] - 2026-04-09 - BETA UPDATE

**🎨 Milestone: Multi-Preset UI Style System**

### ✨ New Features

#### **UI Style Switcher**

CodeXomics now supports multiple interface style presets that can be switched at runtime via **General Settings → Appearance → UI Style**. The system uses CSS custom properties (`:root` variables) and `[data-ui-style]` attribute selectors for comprehensive theming.

| Style        | Accent Color       | Description                                  |
| ------------ | ------------------ | -------------------------------------------- |
| AI Dynamic   | Blue-violet        | Vibrant blue-purple gradient style (default) |
| Professional | Deep teal          | Clean teal-neutral tones for scientific work |
| Minimal      | Warm amber         | Elegant warm-gray with amber accent          |
| Pastel       | Soft lavender-rose | Soft lavender-rose with light airy tones     |

- `ThemeManager` module manages style presets, CSS variable injection, and dark mode overrides
- Per-preset CSS override files under `src/renderer/css/themes/` cover all hardcoded colors
- Style preset selection UI with color preview swatches in General Settings
- UI style preference persists across sessions via `configManager`
- Dark mode support with per-preset dark variable overrides

#### **Mac-style Toggle Switches**

- Replaced the Sidebar toggle button with a Mac-style toggle switch (`label.mac-toggle` + checkbox)
- MCP Bridge status toggle already uses the Mac-style component
- Both toggles follow the active UI style preset color

### 🐛 Bug Fixes

- **Fixed Save Settings reverting UI Style colors** — `applyAccentColor()` now guards against overriding preset primary colors when a non-default UI Style is active; execution order in `applySettings()` ensures `applyUIStyle()` runs last
- **Fixed General Settings modal footer position** — Moved `modal-footer` (Save Settings / Cancel) and resize handles inside `modal-content` so they follow drag operations
- **Fixed buttons not following style switching** — Added comprehensive CSS overrides for BLAST, Load File, New Chat, Send, Context toggle, Add Features, and toolbar Chat buttons across all preset themes
- **Fixed MCP Bridge toggle state persistence** — Status bar MCP toggle state now correctly saves and restores across sessions
- **Replaced hardcoded `rgba(59,130,246)` with `var(--primary-rgb)`** in `buttons.css` so button hover shadows follow theme colors

### 📚 Documentation

- Added **UI Style System (Multi-Preset Theming)** section to `Agents.md` with step-by-step guide for adding new presets
- Documented the critical `applyAccentColor` override pitfall

### 🔧 Technical Details

- `src/renderer/modules/ThemeManager.js` — New module: preset definitions, `applyStyle()`, `switchStyle()`, dark mode support
- `src/renderer/css/base.css` — Added CSS variables for gradients, accents, chat colors, button gradients, focus rings
- `src/renderer/css/themes/professional.css` — Professional theme override rules
- `src/renderer/css/themes/minimal.css` — Minimal theme override rules
- `src/renderer/css/themes/pastel.css` — Pastel theme override rules
- `src/renderer/modules/GeneralSettingsManager.js` — `applyUIStyle()` syncs accentColor with preset; `applyAccentColor()` guarded for non-default styles
- `src/renderer/renderer-modular.js` — Sidebar toggle event handler updated for checkbox `change` event

## [0.532.0-beta] - 2026-04-02 - BETA UPDATE

**🔧 Milestone: AI Assistant Guidelines & Build v0.532**

### 📚 Documentation

- Created `Agents.md` as a dedicated instruction set for autonomous AI coding helpers (Copilot, Cursor, etc.).
- Integrated AI coding guidelines into `README.md` contributing rules.
- Linked AI guidelines into developer documentation.

## [0.531.0-beta] - 2026-03-31 - BETA UPDATE

**🔧 Milestone: Multi-Agent System Core Improvements**

### 🤖 Multi-Agent System

- Enhanced agent coordination logic and tool routing.
- Improved performance tracking and caching for agent executions.

## [0.530.0-beta] - 2026-03-04 - BETA UPDATE

**🔧 Milestone: ChatBox Dock/Float Improvements and UI Fixes**

### ✅ New Features and Enhancements

#### **ChatBox Drag-and-Dock**

- Added drag-and-drop support for switching ChatBox between docked and floating modes
- Drag floating ChatBox to right edge to dock with visual "Dock Here" indicator
- Drag docked ChatBox left to undock with auto-trigger at 80px threshold
- Visual indicators for docking (blue) and undocking (green) actions

### 🐛 Bug Fixes

#### **UI Fixes**

- Fixed Options menu dropdown covering issue caused by banner hide/show mechanism
- Changed header overflow from hidden to visible to allow dropdowns to overflow
- Increased dropdown menu z-index to ensure menus appear above all elements

### 🔧 Technical Improvements

#### **Code Quality**

- Created comprehensive ChatManager.js refactoring plan (21,479 lines analyzed)
- Identified 360+ methods and proposed modular architecture

## [0.529.0-beta] - 2026-01-19 - BETA UPDATE

**🔧 Milestone: UI Improvements for Gene Details**

### ✅ Changes

- Updated version to v0.529beta
- Modified Gene Details sidebar attachment button to default to "All Files" filter instead of "Genome Files"

## [0.528.0-beta] - 2026-01-01 - BETA UPDATE

**🔧 Milestone: Version Update and Build**

### ✅ Changes

- Updated version to v0.528beta
- Build install packages

## [0.527.0-beta] - 2025-12-26 - ENHANCED BETA RELEASE

**✨ Milestone: Enhanced Beta with Improved Plugin System and UI Streamlining**

This release focuses on improving the plugin system, streamlining the user interface, and fixing critical bugs for better stability.

### ✅ New Features and Enhancements

#### **Plugin System Improvements**

- Improved plugin update check: Only checks updates when marketplace is opened
- Updated plugin download counts tracking
- Enhanced plugin system architecture

#### **UI/UX Enhancements**

- Menu structure optimization: Removed redundant Analysis Tools and Visualization Tools submenus
- Streamlined tool access with direct menu items
- Fixed CSS syntax errors and improved styling consistency

#### **AI and Chatbox Improvements**

- Added chatbox thinking history for transparent AI reasoning
- Enhanced AI response formatting

#### **Tool and Feature Updates**

- Fixed PDB viewer functionality
- Swapped BLAST service positions for better accessibility
- Updated version format for better build compatibility

#### **Performance and Stability**

- GPU fixes for Windows systems
- Fixed typos in error messages
- Enhanced error reporting

### 🔧 Technical Improvements

#### **Build System Updates**

- Enhanced version compatibility for all platform builds
- Updated build scripts for better consistency

#### **Menu Structure Changes**

- Removed: Analysis Tools submenu from main menu
- Removed: Visualization Tools submenu from main menu

#### **Plugin Update Optimization**

- Reduced network calls by checking updates only when marketplace is opened

#### **CSS and Styling**

- Fixed CSS syntax errors in styles.css
- Improved styling consistency across the application

### 🐛 Bug Fixes

#### **Core Functionality Fixes**

- PDB viewer fix for protein structure visualization
- CSS syntax error fixes

#### **Platform-Specific Fixes**

- GPU acceleration fixes for Windows systems

#### **Plugin System Fixes**

- Improved plugin update checking mechanism

#### **Error Handling Fixes**

- Fixed typos in error messages
- Enhanced error reporting for better debugging

## [0.526.0-beta] - 2025-12-XX - BETA UPDATE

**🔧 Milestone: Version Update and Bug Fixes**

### ✅ Changes

- Updated version to v0.526beta

## [0.525.0-beta] - 2025-12-XX - BETA UPDATE

**🔧 Milestone: Version Update and Build Improvements**

### ✅ Changes

- Updated to v0.525beta
- Build packages for all platforms
- Swapped BLAST service positions

## [0.524.0-beta] - 2025-12-XX - BETA UPDATE

**🔧 Milestone: Bug Fixes and Minor Improvements**

### ✅ Changes

- Multiple improvements including chatbox thinking history and PDB viewer

## [0.523.0-beta] - 2025-12-XX - BETA UPDATE

**🔧 Milestone: Version Update**

### ✅ Changes

- Updated version to v0.523beta

## [0.522.0-beta] - 2025-10-12 - 🧪 FIRST BETA RELEASE

**🔬 Milestone: First Beta Release of CodeXomics**

We're excited to share the **first beta release** of CodeXomics, focusing on core genome visualization and basic AI integration, with several experimental features under active development for community testing and feedback.

### ✅ Stable Features Ready for Testing

#### **Core Genome Visualization**

- SVG-based genome browser with multi-track support
- Interactive navigation and zooming capabilities
- File format support (FASTA, GenBank, GFF, VCF, BAM)
- Project save/load functionality

#### **Basic AI Integration**

- LLM provider support (OpenAI, Anthropic, Google, SiliconFlow)
- Natural language query interface
- AI benchmark testing framework
- Configuration management system

### 🚧 Experimental Features (Under Development)

#### **Multi-Agent AI System** _(Early Development)_

- Basic framework implemented, needs extensive testing and refinement
- Simple AI coordination, limited agent specialization
- Not yet reliable for complex workflows

#### **External Tools Integration** _(Prototype Stage)_

- **KGML Pathway Viewer**: Basic implementation, needs UI improvements
- **STRING Networks**: Initial integration, requires better data handling
- **ProGenFixer**: Simple browser window integration
- **Deep Gene Research**: Basic external link integration
- **CHOPCHOP**: Basic external tool access
- Status: All tools require significant development for production use

#### **Plugin System** _(Basic Framework)_

- Simple plugin loading system implemented
- Basic API structure in place
- No marketplace or comprehensive security validation yet
- Requires significant development for production use

#### **MCP Integration** _(Experimental)_

- Initial Model Context Protocol implementation
- Limited tool interoperability
- Highly experimental and subject to major changes

### 🛠️ Platform Features

#### **Bioinformatics Engine**

- Genome visualization with SVG rendering
- Multi-track system (genes, sequences, variants, reads, proteins)
- Interactive navigation with context persistence
- Support for multiple file formats (FASTA, GenBank, GFF, VCF, BAM, etc.)

#### **Plugin Architecture**

- Plugin system with marketplace support
- AI integration for plugin utilization
- Security validation and sandboxing
- Community ecosystem support

#### **Engineering Practices**

- Cross-platform support (macOS, Windows, Linux)
- Modular, maintainable codebase
- Comprehensive documentation (1,500+ lines)
- Consistent version management

### 🔧 Technical Implementation

#### Added

- Multi-agent AI coordination system
- Dynamic tool registry with intelligent selection
- MCP protocol integration
- ProGenFixer external tool integration
- Kimi K2 Pro model support
- Comprehensive benchmark testing framework
- Enhanced documentation structure

#### Changed

- **LLM Model Organization**: Reorganized SiliconFlow models by source and parameter size
  - Grouped by provider: Qwen, DeepSeek, Kimi, GLM, Yi
  - Sorted within groups by model size (smallest to largest)
  - Added emoji identifiers for better visual distinction
- **Version Display Format**: Updated to show beta designation as `v0.522beta`
- **Test Suite Refactoring**: Renamed ManualSimpleSuite to ManualSuite for clarity
- **Version Management**: Centralized version configuration in version.js

#### Fixed

- **LLM Configuration Persistence**: Resolved synchronization issues across multiple configuration files
- **Benchmark UI**: Fixed test count display inconsistencies
- **Data Export Workflow**: Enhanced evaluation to handle edge cases
- **Legacy Code Cleanup**: Deep cleanup of deprecated `searchProteinByGene` functionality

#### Improved

- Enhanced log parsing capabilities for better debugging
- Improved code organization and maintainability
- Better error handling in tool parsing detection
- More accurate progress tracking in benchmark tests

### 📚 Documentation

- **User Guide**: 742 lines covering features and usage
- **Developer Guide**: 831 lines for contributors
- **Organized Structure**: 223 documentation files
- **Clear Navigation**: Documentation hub with cross-references

### 🔧 Quality & Testing

- Multi-platform testing and validation
- Test coverage across core features
- Configuration synchronization
- Structured release process

---

## Development History

### Note

CodeXomics development focused on creating an AI-integrated bioinformatics platform. This first beta release (v0.522beta) provides stable core genome visualization and basic AI integration, with several experimental features included for community testing and feedback. The experimental features require significant development before production readiness.

**Previous development focused on:**

- Core architecture design
- AI system integration
- Bioinformatics tool development
- Testing and validation
- Documentation preparation

---

## Release Links

- [v0.522beta](https://github.com/Scilence2022/CodeXomics/releases/tag/v0.522beta) - 🧪 **First Beta Release**
- [Release Notes](RELEASE_NOTES_v0.522beta.md) - Complete beta release documentation
- [User Guide](../user-guides/USER_GUIDE.md) - Comprehensive user manual
- [Developer Guide](../developer-guides/DEVELOPER_GUIDE.md) - Development documentation
