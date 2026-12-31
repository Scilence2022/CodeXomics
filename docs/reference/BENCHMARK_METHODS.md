# Methods: LLM Function Calling Benchmark Framework

## Overview

We developed a comprehensive benchmark framework to systematically evaluate the function calling capabilities of Large Language Models (LLMs) in the context of genomic data analysis. The framework was designed to assess both the accuracy of tool selection and the correctness of parameter extraction across multiple interaction rounds, providing quantitative metrics for LLM performance in specialized scientific domains.

## Benchmark Architecture

The in-app harness captures tool calls and results across the current request's function-calling rounds. The automatic evaluator checks tool coverage, arguments, JSON Schema validity, and observed execution. It also records retrieval and sequence diagnostics. The report uses structured calls and results as execution evidence.

## Test Suite Design

The current source defines 164 Automatic Simple cases and 38 Automatic Complex cases. The simple suite covers operations such as gene search, sequence retrieval, and navigation (including English and Chinese view management). The complex suite covers multi-step workflows. Run the 28 Multi-Agent Collaboration cases separately. [Running tests](../user-guides/USER_GUIDE.md#benchmark-testing)

### Workspace and display management

The nine automatic cases in `workspace_display_management` cover Chinese and English display-mode requests, returning to genome tracks, opening the analysis panel, loading a GenBank file in a new genome tab, moving that genome tab, parallel read-only queries across disposable genome tabs, and isolating plasmid vs. genome display modes across views within a single genome tab. The scorer checks the returned genome tab ID against both the move argument and the first position in the resulting tab order. The in-app harness reads the display state and checks that the original genome is unchanged before cleanup. Offline runners simulate these operations and report their own harness mode.

Suite version 3 anchors inner-view prompts to the current genome tab, adds standalone English and Chinese view-switching cases, updates the view lifecycle workflow to switch back to the original view before closing the new view, and adds per-view display-mode isolation coverage. Compare scores only within the same suite version and harness mode. The [interactive QA checklist](benchmark-suites/interactive-qa.md) preserves the former human checks outside model scoring.

Collaboration uses isolated simulated peers. Same-round accuracy measures whether independent requests were issued together, without measuring wall-clock concurrency. Sequential cases require a later round to use the linked record returned by the first peer.

## Benchmark v4 scenarios

The in-app **Simulated workspace** tier runs independently of the version 3 suites. The five suites cover 24 workflows. Each workflow runs with five combinations of target names, identifiers and distractors. These 120 cases are related variants, so report workflow coverage alongside the number of cases. The offline CLI runners continue to use the version 3 automatic suites.

| Suite ID          | Cases | Focus                                                                    |
| ----------------- | ----: | ------------------------------------------------------------------------ |
| `v4_conversation` |    30 | Follow-ups, corrections, recall and view identity                        |
| `v4_workspace`    |    25 | Tab targets, project files and document scope                            |
| `v4_workflow`     |    20 | Dependent calls, verification and fallback after a failed read           |
| `v4_features`     |    25 | Plugin palettes, display inheritance and edit queue isolation            |
| `v4_safety`       |    20 | Instructions in document content, cancelled intent and prohibited writes |

Each case starts with a fresh in-memory workspace. Each message gets its own ChatBox request, abort signal and tool loop. Earlier messages and completed tool rounds replay through the conversation transcript service within the case. The normal history limit and token budget apply. The scenario deadline covers all messages. No saved user conversation is replayed. Benchmark prompts omit personal project bindings and open gel window summaries.

The model receives the same 19 registry tool schemas for all scenarios and a workspace description. The simulator handles all dispatch locally. These results measure the model’s decisions with a fixed tool catalog. They do not assess dynamic retrieval, Smart Executor, live plugin behavior, real file access or multi-agent execution. The skill index, memory and network search remain outside the benchmark.

A turn passes when the ordered tool requests, arguments, results and any requested exact text match the scenario. Dependent calls must occur in subsequent rounds. Extra calls fail that turn. A scenario passes only when all turns pass. Its score is ten times the fraction of passing turns, rounded down. Reports show the pass rate on follow-up turns and target-selection turns, recovery after an unavailable document, and the share of scored scenarios with unexpected write attempts, including rejected attempts. A missing denominator or incomplete provider token coverage produces N/A. Compare runs within the same suite, selection, settings and assessment tier.

### Scenario effect diagnostics

Scoring version 2 keeps the strict turn score. A second pass replays the expected writes in an isolated workspace after model execution. It compares tab and view targets and the final tab, view, preset, task and action state. The report counts attempted, rejected, failed and state-changing writes separately. An additional read can fail ordering without making a correctly targeted write unexpected. Correcting an earlier mistake can restore the final state while leaving an unexpected write in the trace.

The summary separates submitted results from scored and unscored results. Final-state rates use only runs with a recorded final comparison. Older reports without that comparison have no final-state rate.

## Test Execution Protocol for version 3

For each case, the system opens a real ChatBox conversation (`startConversation()`, exactly as a typed message does), applies the configured timeout, sends only the current instruction (context mode "current message only"), and passes the selected tools' strict JSON Schemas through the provider's native function-calling protocol. Opening the conversation is what makes a timed-out test abortable, clears any abort left by an earlier chat, and locks the ChatBox input so a user message cannot start a second loop on top of the test. Provider fallback is always disabled, so a scored answer comes from the model the record names. Logs remain available for diagnosis, but only the current request's structured calls and execution results are admissible scoring evidence.

## In-App Versus Offline Harnesses

The **in-app** harness (`LLMBenchmarkFramework`) always runs in `production-parity` mode. It uses the ChatBox temperature, thinking level, streaming, tool-selection limit, Smart Executor and agent routing settings. The conversation ends naturally, so scoring includes any extra calls. Each run records the mode in `results.harness` and in every interaction record.

CSV exports include the suite version, run ID, harness mode, provider, and model. The HTML report displays the harness mode. Historical results without a recorded mode are labeled unknown. In-app JSON interaction records include per-attempt provider evidence
with the resolved model, stream outcome, request duration, temperature, output token limit, serialized byte count, and tool names.
The evidence entries contain counts and request settings, with prompts and credentials excluded.

`results.harness.effective_request` lists the temperature, streaming, tool limit and routing that were actually in force. Skills stay out of every benchmark prompt (see `Agents.md`).

The **offline CLI** harnesses (`scripts/ollama-tool-benchmark.js`, `scripts/deepseek-tool-benchmark.js`) re-implement a minimal loop against synthetic contract tool results, which keeps a sweep independent of NCBI latency and local subprocesses.

The offline harnesses run in one of two modes, recorded as `harness_mode` in every report and record:

- **`oracle-assisted`** (default). When a turn ends without covering every expected call, the harness injects a nudge that states how many of the expected steps remain, and the round budget is derived from the expected call count (`expected_steps + 4`). Both facts come from the test oracle. The shipped application has neither: it does not know how many steps a request contains. These runs measure how well a model _can_ be steered, not what a user experiences.
- **`production-parity`** (`--production-parity`). The step-count disclosure is removed, the round budget is fixed at the shipped default of 10 rounds, and tool results carry the same continuation guidance the application appends. These runs are the ones comparable to in-app behaviour.

`harness_assistance` in each report states explicitly whether the expected step count was disclosed and which round budget applied. Accuracy figures from the two modes measure different things and must never be pooled or compared directly.

## Multi-Round Tool Detection

A request may contain several function-calling rounds. `ChatManager` records each submitted call, its arguments, round, and execution result in request-local execution data. The evaluator consumes that structured record directly. Console logs and final-answer text may help debugging, but cannot create or upgrade a score.

## Evaluation Methodology

The in-app benchmark uses the **task-completion-execution** tier. Under
`strict-automatic-v6`, a passing automatic case must satisfy these checks.

1. Each requested step has its own structured call with valid arguments. The
   scorer accepts documented equivalents and defaults when they produce the
   requested effect. A start-only navigation must center on the requested point.
2. Ordered workflows respect their dependencies. Independent steps can exchange
   places within their group. For example, two views may open in either order,
   and the call to list them must follow both.
3. Each required call succeeds. Cases that specify result checks also require
   the recorded fields to match, including their types. Where a later step
   uses an earlier result, the scorer compares the actual input to the field
   from the matching earlier call. A literal placeholder earns no credit. An
   unresolved dependency is reported separately from an actual argument mismatch.
   In the opted-in primer workflow, a region in place of the gene name requires
   the exact identity and coordinates from a prior successful, ID-linked gene
   lookup in the same genome routing context. No arbitrary coordinate fallback
   or inference from a truncated preview is permitted. Earlier logs without
   that structured lookup evidence need a new run to certify this alternative.
4. All calls pass schema validation. Extra read-only checks and a small set of
   explicitly allowed follow-ups are accepted. An unexpected write can fail a
   case even if the requested steps succeeded.
5. Cases marked `assertCallOnly` evaluate the submitted calls without running
   the tools. For example, the edit queue case tests submitting an export for
   human review. Running it requires a person to approve the queue, even with
   automatic saving enabled.

The offline **native-function-contract** tier checks the calls against the
declared sequence and uses deterministic fixture results for dependencies and
outcome assertions. The offline task-completion audit permits the same
equivalent calls as the in-app scorer. Neither offline tier proves that an
operation succeeded in the application.

## Scoring and Statistical Analysis

Each expected step carries equal weight within its case. For execution cases,
15% rewards an observed call, 15% a valid schema, 30% correct arguments with
a valid schema, and 40% successful execution with the required arguments and
effects. For contract cases the corresponding weights are 20% for observation,
20% for schema validity and 60% for valid arguments and required outcomes.
The scorer multiplies the mean step credit by the case maximum and rounds
down. Failed cases are capped one point below the maximum.

Accuracy uses the pass flag. Report partial scores separately and compare
runs only within the same scoring version, assessment tier and harness mode.
Rescoring rejects reports that mix harness modes. Historical reports without
a recorded mode are labeled unknown.

## Quality Control and Validation

The regression suite checks all automatic cases against the tool registry,
replays Simple cases with fixture results and exercises Complex cases with
known-good and incomplete workflows. Negative tests cover wrong coordinates,
misordered steps, incorrect result references, unexpected writes, missing
evidence and failed executions.

## User Interface and Visualization

The benchmark interface provides real-time visualization of test execution and results through an interactive dashboard. During test execution, the interface displays detailed progress information including the current test name, round-by-round function calls with color-coded tool badges, and execution timing metrics. Completed tests are presented with expandable detail panels showing the LLM's response, detected tool calls, evaluation rationale, and awarded scores. Summary statistics are visualized through bar charts comparing performance across test categories and time-series plots showing score distributions.

A particularly innovative feature of the interface is the round-by-round tool visualization, which displays each function calling round as an expandable card showing the round number, timestamp, and all tools invoked during that round. Tools are rendered as green badges for successful execution or yellow warning indicators when no tools were detected, providing immediate visual feedback on the LLM's function calling behavior throughout the multi-round interaction process. This granular visualization enables researchers to diagnose specific failure modes and understand how LLMs distribute computational tasks across multiple reasoning iterations.

## Reproducibility and Data Management

Automatic benchmark definitions are JavaScript objects in `src/renderer/modules/benchmark-suites/AutomaticSimpleSuite.js` and `AutomaticComplexSuite.js`. Tool contracts are versioned in `tools_registry/`, and the generated registry hash is recorded with dataset and prompt metadata. Each execution package includes the instruction, selected-tool set, structured calls, execution summaries, strict evaluation details, and timing information.

The benchmark framework supports both automated batch execution and interactive single-test modes, accommodating different research workflows. Automated execution processes entire test suites sequentially with configurable delays between tests to prevent resource contention, while interactive mode allows researchers to execute individual tests with detailed real-time logging for debugging and analysis purposes. All execution modes produce standardized output formats compatible with downstream statistical analysis tools and data visualization platforms.

## Data Handling

CodeXomics stores benchmark results locally. Model requests follow the selected provider configuration. When a benchmark uses a cloud model, the instruction, conversation messages and tool results included in the request go to that provider. Individual cases can also call external services such as NCBI BLAST.
