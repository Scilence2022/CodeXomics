# Testing Strategy & Module Decomposition Plan

Use this guide to locate the implementation behind a public method, choose a
test boundary, and verify that a refactor preserves application behavior.

## Current state

- `npm test` runs the Vitest unit and integration suites under Node.js 20 and
  22 in CI. Run `npm run test:coverage` to apply the coverage gates.
- `npm run test:e2e` launches Electron through Playwright. The suite covers
  startup and file replacement, chat restoration, the download window, and
  text selection.
- Some legacy tests still search source text. Prefer testing the public method
  with realistic inputs. String matches cannot detect a broken delegation or
  a missing script at runtime.

## Target testing pyramid

1. **Behavioral unit tests** — import the module and assert on its return values
   / side effects. New code must ship with these. Examples added recently:
   - `test/unit/secret-store.test.js` (encrypt/decrypt round-trips, migration,
     fail-soft, recursion).
   - `test/unit/content-security-policy.test.js` (CSP invariants).
2. **Integration tests** — exercise a handler or service with its real
   collaborators (mock only the OS/Electron boundary).
3. **E2E smoke tests** — launch the real app with Playwright and assert the UI
   boots (`test/e2e/smoke.spec.js`, `npm run test:e2e`).

### Testing main-process modules

`require('electron')` returns a path string outside an Electron runtime, so main
modules that touch Electron APIs are awkward to import in Vitest. Two patterns:

- **Test seam** — resolve the Electron dependency through a small injectable
  accessor with a `__setXForTesting()` export (see `src/main/secret-store.js`).
- **Mock module** — `vi.mock('electron', () => ({ ... }))` with a `vi.hoisted`
  state object; reserve for modules that capture the API lazily.

Prefer extracting pure logic into a dependency-free helper that can be tested
directly, leaving a thin Electron-bound shell.

### Coverage gate

`vitest.config.mjs` enforces global minimums of 27% for statements and lines,
28% for functions, and 25% for branches. Run coverage on both supported Node
versions. The V8 versions can report different totals for the same tests.

### Migrating a source-grep test

1. Identify the behavior the `toContain` assertions were proxying for.
2. Import the module (use a seam/mock for Electron).
3. Assert on inputs → outputs / state changes.
4. Delete the string assertions.

### Viewport filtering baseline

Run `node scripts/benchmark-genome-viewport.cjs` after installing the repository dependencies.
On Linux, launch it with `xvfb-run -a`. The script starts the Electron genome view
with a temporary profile and emits JSON to standard output.

The fixture measures the first query and 40 subsequent queries for each of
10,000, 100,000 and 1,000,000 synthetic features. It exercises both linear
viewports and viewports spanning a circular origin. The JSON includes p50,
p95, the number of returned features, the runtime, and Electron's current
and process-lifetime peak working sets where the platform exposes them.

Compare runs on the same machine and runtime. These timings cover feature
filtering and are separate from file import, data IPC, layout and painting.
The first-query measurement starts after fixture generation and renderer startup.

## Module boundaries

Paths below are relative to `src/`. Public manager methods remain available to
plugins, menus, and tests. The renderer passes the current manager into helpers
that need window state. Helpers that only transform arguments can run directly.

| Entry point | Responsibility retained | Implementation modules |
| --- | --- | --- |
| `renderer/modules/ChatManager.js` | Conversation lifecycle, provider rounds, and tool dispatch | `renderer/modules/chat/services/` contains transcript and history services, tool review, turn requirements and recovery, queue processing, workspace commands, and chat views. |
| `renderer/modules/LLMConfigManager.js` | Provider configuration and request dispatch | `renderer/modules/llm/` contains model discovery, connection tests, request guards, response normalization, transcript translation, and local provider settings. |
| `renderer/modules/TrackRenderer.js` | Shared viewport, track controls, settings state, and canvas lifecycle | `renderer/modules/tracks/` contains per-track rendering, read layout, rulers, settings templates, dialogs, and refresh logic. |
| `renderer/renderer-modular.js` | Startup, manager wiring, and shared browser state | `renderer/modules/browser/` contains panels, selection, layout controls, tab track state, and MCP settings. |
| `renderer/modules/ActionManager.js` | Queue state and execution | `renderer/modules/actions/` contains dialogs, history, snapshots, conflicts, file export, and command adapters. |
| `renderer/modules/ProjectManagerWindow.js` | Current project selection and views | `renderer/modules/ProjectPersistenceService.js` tracks save attempts, project revisions, XML files, and recent projects per window. |
| `main/ipc-handlers.js` | Registration, sender resolution, and shared write coordination | The `main/ipc-*.js` registration modules group related channels. `main/config-persistence.js` owns profile storage and migration. |
| `main/menu-builder.js` | Active window, localization, and shared commands | `main/menus/` contains the template builders for each window type. |

### Testing a boundary

- In the renderer, add feature scripts to `renderer/index.html` before their
  manager. Keep the CommonJS imports in sync where the manager supports Node.
  Use `test/helpers/renderer-scripts.js` for classic-script tests. Its
  `runRendererScripts` helper executes each file with its own filename in a
  shared VM context, preserving stack traces and coverage attribution.
- For chat orchestration, `test/helpers/agent-loop-harness.js` drives the real
  `sendToLLM()` loop against a scripted provider. Keep transcript replay,
  execution records, and token budgeting in `ConversationTranscriptService`.
  Use `Object.create(ChatManager.prototype)` for a method that only needs a
  few explicitly supplied collaborators.
- For IPC, register the module from `main/ipc-handlers.js` and exercise its
  handlers with a fake Electron boundary. `test/unit/ipc-handlers.test.js`
  checks registration at runtime. `test/helpers/ipc-source.js` supports
  legacy checks that inspect declarations across the imported modules.

### Approach (per module)

1. Pick one cohesive responsibility (e.g. ChatManager's sequence-search helpers).
2. Extract it into a new module under the matching `services/` directory with a
   focused public API.
3. Add **behavioral tests for the extracted unit** before wiring it back in.
4. Replace the original code with a delegating call.
5. Keep each extraction a small, independently reviewable PR — never a big-bang
   rewrite. Verify with `npm test` and `npm run test:e2e` after each step.

### Guardrails

- Do not change behavior during an extraction; refactor and feature work are
  separate commits.
- Because the renderer cannot be fully unit-tested, run the Playwright smoke test
  after structural changes.
