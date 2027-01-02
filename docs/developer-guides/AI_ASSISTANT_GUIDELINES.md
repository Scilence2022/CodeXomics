# AI Assistant Guidelines

This page summarizes the repository rules that matter most to AI coding assistants and contributors. The canonical, stricter contract is the root-level [`Agents.md`](https://github.com/Scilence2022/CodeXomics/blob/main/Agents.md); architectural background lives in [`Memory.md`](https://github.com/Scilence2022/CodeXomics/blob/main/Memory.md).

## Documentation Rules

- The GitHub Pages source is `docs/`; `mkdocs.yml` controls the site.
- Do not edit generated `site/` output directly.
- Keep MkDocs nav paths relative to `docs/`.
- Keep root `README.md`, `Agents.md`, and `Memory.md` synchronized with public docs when behavior changes.
- Keep the semantic release version, compact app display label, and MkDocs release label synchronized with the [canonical version rules](https://github.com/Scilence2022/CodeXomics/blob/main/Agents.md#1-documentation-and-github-pages).
- Validate documentation changes with `npm run docs:validate`; publish requested online updates with `npm run docs:deploy`.

## Tool Changes

Use the [registration checklist](https://github.com/Scilence2022/CodeXomics/blob/main/Agents.md#2-adding-or-changing-tools) for schema, mapping, routing, policy and surface changes. Define retrieval keywords in YAML. `ToolRegistryService` supplies the snapshot to `DynamicToolsSnapshotAdapter` and `FunctionCallsOrganizer`.

Run `npm run tool-registry:generate` followed by `npm run tool-registry:validate`. Check the [generated inventory](https://github.com/Scilence2022/CodeXomics/blob/main/tools_registry/generated/tool-surfaces.json) for surface names and counts. Generate `ToolNames.js` with the manifest.

MCP agent mode intentionally exposes only `codexomics_chat`, `list_genome_tabs`, and `switch_genome_tab`.

## Entry Point Rules

- Workspace Chat, MCP and the CLI reach genome windows through `src/main/tool-gateway.js`; do not add another main-to-renderer tool channel. [Tool Entry Points](../architecture/TOOL_ENTRY_POINTS.md)
- The CLI must not depend on the MCP server, and its `--json` envelope, error codes and exit statuses are a public contract.
- The Command Line window runs the real CLI and stays limited to it: no file reads, no `--url` or `--key-file`.

## Coding Rules

- Use vanilla JavaScript and vanilla CSS.
- Do not introduce TypeScript, React, TailwindCSS, Bootstrap, or atomic CSS frameworks unless explicitly requested.
- Use robust IPC, file, and network error handling.
- Keep changes scoped and do not revert unrelated user work.
- Do not leave placeholders or TODO-only implementations.

## Routing Rules

- Specialized agent tools need both agent-side capability mapping and `MultiAgentSystem.isSpecializedAgent()` alignment.
- System, utility, and benchmark tools should not be added to agent mappings.
- Client-delegated MCP calls should use `chatManager.executeToolByName()`.

## Policy Rules

- `ToolCapabilityPolicy` defines categories. `ToolExecutionPolicy` handles repeat checks for the model loop. `ToolCallReview` handles approval separately.
- Keep target changes bound to the active turn. Preserve failed steps and verify requested effects before claiming completion. See [Workspace turns and recovery](https://github.com/Scilence2022/CodeXomics/blob/main/Agents.md#5h-workspace-turns-evidence-and-recovery).
- Keep review decisions tied to record versions. Treat imported protocol drafts and user skills as user-owned data. Preserve read-only built-ins.
- See the [Developer Guide](DEVELOPER_GUIDE.md#testing) for focused regression checks.
