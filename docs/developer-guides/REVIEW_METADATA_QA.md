# Review metadata assurance and acceptance

This guide covers **software behavior**, not the correctness or suitability of
any scientific result. It supplements the
[testing strategy](TESTING_AND_DECOMPOSITION.md). A passing test, an agent
activity badge, a notebook save or a completed tool call cannot substitute for
independent evaluation of a scientific claim.

## Evidence levels

| Level | What it establishes | What it does not establish |
| --- | --- | --- |
| Unit | One data contract or guard behaves as asserted on its fixture. | Cross-process behavior, real desktop interaction. |
| Integration | Multiple shipped boundaries preserve an asserted invariant with controlled inputs and mocked OS/transport boundaries. | Actual native OS behavior, scientific validity. |
| Desktop | User interaction observed on the named OS, application build, screen configuration and isolated profile. | Other platforms or scientific validity. |
| Independent review | A named reviewer assessed the applicability of the supplied evidence to the specific recorded claim. | Unrecorded claims, unreviewed revisions, other applications of the evidence. |

A row without direct observation is **Not run**. Use **Blocked** for attempted
checks that could not be completed. Do not substitute one level for another,
and do not interpret the absence of reported errors as successful execution.

## Automated regression matrix

Use a fresh checkout with locked dependencies (`npm ci`). Do not use live
model credentials, real projects, production profiles, or confidential data
for the following QA checks. The fixtures contain ordinary invented metadata
and marker strings.

| ID | Check | Evidence source |
| --- | --- | --- |
| M1 | A protected workbench returns metadata only; focus changes and unknown or stale IDs do not widen a pinned read. A stale document payload is re-sanitized before prompt construction. | `workspace-document-privacy.test.js`, `reviewer-qa-boundaries.test.js` |
| M2 | Import flags do not grant approval; cancellation or expiration clears a pending review, and changed queue metadata receives a new revision. | `reviewer-qa-boundaries.test.js` (native dialog API substituted in JSDOM) |
| M3 | Explicit notebook export can include intentionally selected local content; it is distinct from a current-conversation debug copy. Imported archive has no automatic catalog association, history or approval receipt. | `reviewer-qa-boundaries.test.js` |
| M4 | Interrupted turn, unknown status, and late updates are distinguished from reported success; a stale record cannot mark the new turn complete or leak into its export. | `reviewer-qa-boundaries.test.js`, `runtime-receipt.test.js` |
| M5 | Observed progress, approval and terminal metadata are labeled accurately; no fabricated completion, pause/resume or unverified details. | `workflow-progress-view.test.js`, `chat-debug-report.test.js` |
| M6 | Debug copy retains visible conversation and bounded activity/receipt summaries while excluding unrelated sessions, undisclosed/private payloads, attachments and hidden reasoning. | `chat-debug-report.test.js`, `reviewer-qa-boundaries.test.js` |
| M7 | Association storage refuses stale writes and invalid archives; imports remain independent, and explicit unlinking preserves other catalog records. | `action-notebook-association.test.js` |
| M8 | Both confirmation preference save surfaces require an acknowledged write; rejected writes leave the last displayed preference intact and notification failures remain explicit. Stale notification replies cannot replace a more recent observation. | `confirmation-preference-persistence.test.js` |
| M9 | Captured preference observations and confirmation summary transitions are bounded, read-only and detached from source objects. Unknown values cannot become claims of authorization. | `runtime-receipt.test.js`, `status-presentation.test.js`, `chat-debug-report.test.js` |
| M10 | Workspace status reflects local preference observations and notification uncertainty without changing existing scope or execution state. | `workspace-context-ui.test.js`, `workflow-progress-view.test.js` |

Run the narrow cross-platform suite locally:

```sh
npm test -- test/unit/reviewer-qa-boundaries.test.js test/unit/workspace-document-privacy.test.js test/unit/chat-debug-report.test.js test/unit/workflow-progress-view.test.js test/unit/confirmation-preference-persistence.test.js test/unit/runtime-receipt.test.js test/unit/status-presentation.test.js test/unit/workspace-context-ui.test.js test/unit/action-design-review.test.js test/unit/action-evidence-index.test.js test/unit/action-notebook-association.test.js
```

The **Review metadata QA** GitHub Actions workflow runs this exact subset with
Node.js 22 on Linux, macOS and Windows. Use each matrix job's actual conclusion
and build SHA, not the presence of a matrix entry, as evidence. This workflow
does not launch Electron. The rest of the test suite continues to be covered by
the repository's ordinary CI; native Electron E2E remains a separate suite.

## Native desktop verification matrix

Run the applicable rows separately on every supported desktop OS approved for
testing. Use a disposable profile and blank/synthetic notebooks only; do not
connect providers or load real research material. Keep exact OS version,
architecture, Electron version, build SHA, display scale and zoom in the record.

| ID | Manual check | Expected observation |
| --- | --- | --- |
| D1 | Narrow attached ChatBox at minimum supported width; detached narrow window; keyboard navigation; 125% and 150% scaling where supported. | Progress text and action controls remain accessible, do not overlap the composer, and are not clipped without scroll or expansion. |
| D2 | Open the protected workbench, change focus, switch scopes deliberately and inspect scope indicators. | Protected content stays metadata only; active/selected/all labels agree with actual selection, and focus change alone does not broaden the already pinned turn. |
| D3 | Display a neutral review fixture; cancel, close or wait for expiry. Switch to a new version. | Cancel/expiry does not approve anything; revised review cannot inherit the previous decision. No actual operation is executed in this QA check. |
| D4 | Create a synthetic notebook with a short marker note. Save, relaunch isolated profile and open the notebook. | A successful save restores the correct committed note; otherwise show an explicit failure. Session-only content and transient decisions are not silently reactivated. |
| D5 | On a disposable notebook, provoke unavailable storage or a stale revision using the controlled QA fixture. | A rejected save is explicit; existing committed content remains intact. A retry must be intentional. |
| D6 | Copy a displayed synthetic conversation; export a separate synthetic notebook and inspect both locally. | Copy is current conversation plus bounded displayed observations. Export is explicit and may contain selected private notebook content; no credential or hidden payload marker appears in the copy. |
| D7 | Show a neutral in-progress state, stop it, and inspect its status. Close and relaunch. | Unknown/interrupted remains distinct from completed; no silent continuation or replay and no automatic claim of rollback or completion. |
| D8 | Switch between two independent synthetic sessions/notebooks and return to the first. | No other-session content or pending decision is inherited; each saved state retains its provenance. |
| D9 | With an isolated profile and no model call, observe the existing confirmation preference, save an ordinary more restrictive preference, restart, and compare the UI and stored preference. Simulate a failed local write using the non-executing desktop fixture. | Confirmed save persists on restart; a failed save is visible without reporting a new confirmed value. A notification attempt is not a receiver acknowledgement. |
| D10 | Use the synthetic neutral progress/copy fixture to review the captured preference and confirmation summaries, including missing observations. | The local snapshots show fixed labels, bounded counts and UTC timestamps without tool arguments, private data, or authorization claims. |

Do not run D3, D5 or D7 if a non-executing controlled fixture cannot be
established; record **Blocked** instead. No manual procedure requires actually
executing a workbench operation. In D6 inspect the local output rather than
pasting it into an online tool. Avoid retaining output with secret/private
details.

### Per-platform acceptance record

Duplicate this table for each build. Fill it from observations rather than a
planned test run.

| Field | Record |
| --- | --- |
| Build/commit; tester; timestamp/time zone | — |
| OS/version/architecture; Electron; Node; display scale | — |
| Profile isolation verified; provider disconnected | — |
| Automated suite run/CI link and result | Not run |
| D1–D10 results (each Pass / Fail / Blocked / Not run) | Not run |
| Observed failures, limitations and redacted evidence location | — |
| Release recommendation and follow-up owner | — |

Linux CI coverage is not evidence of a native macOS/Windows pass. This
checklist is a test plan, not a completed acceptance report.

For evidence applicability and independent reviewer documentation, use the
[review record template](../user-guides/INDEPENDENT_EVIDENCE_REVIEW.md).
