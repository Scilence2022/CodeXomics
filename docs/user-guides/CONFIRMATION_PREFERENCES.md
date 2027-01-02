# Confirmation preferences and observed status

CodeXomics offers scoped confirmation preferences for local ChatBox turns:

- **Ask by risk (default)**: Pure read-only queries and reversible UI navigation run immediately; artifact creation, file writes, and data changes prompt for confirmation.
- **Autonomous Design (`design_auto`)**: Provides a **review-free autonomous design, optimization, and execution route** for non-destructive experiment design workflows (`run_experiment_design_workflow`, `design_and_verify_cloning`, `optimize_pcr_primers`, `optimize_diagnostic_digest`, cloning/PCR simulation and verification, diagnostic gel rendering, isolated construct/amplicon tabs, primer saving, Markdown design report & oligo CSV export, and additive project registry/experiment logging). Destructive file or project deletions, source genome sequence mutations (`execute_actions`), annotation commits, unknown tools, and manual review sign-off (`submit_experiment_review`) remain gated behind confirmation. Explicit user phrases requesting confirmation (for example *"ask before applying"*) are still honored.
- **Ask before changes**: Prompts before every non-read-only action, including reversible UI navigation.
- **Read only**: Allows pure read-only queries and blocks all state-changing calls.
- **Full Access**: Allows local ChatBox turns to use all open workspace tabs and
  skip ChatBox confirmations, intent filtering, duplicate checks and tool execution
  budgets. This can change files and data without further prompts. The selected
  scope is preserved for other modes. System and service permissions, tool argument
  validation and tool-specific requirements still apply. Remote and delegated
  requests do not inherit this override. Previously saved **No confirmation prompts**
  preferences retain their original behavior until you explicitly select Full Access.

When Full Access is active the scope bar also shows **Full Access · All Open**.
“This tab” refers to the visible tab when the request began. For example, on the
Circular Genome Plotter, ChatBox prioritizes plot controls when its associated
genome is in scope. A document association alone grants no access to genome data.

## Interpreting the four independent observations

| Display | Meaning |
| --- | --- |
| Confirmation preference | The currently displayed local configuration; not an operation authorization. |
| Scope | The recorded selected context; not proof that data was read. |
| Confirmation | An observed summary of the application's confirmation status and count. |
| Request outcome | The observed turn lifecycle, separate from reported per-tool outcomes. |

The Workspace context bar also displays when the preference was loaded, when a
local write was confirmed, or when the write failed. A notification sent to
other windows is **not** proof they have applied a new configuration. If an
observation is missing, it remains unknown; it does not imply success.

## Progress and Copy Context

The recorded confirmation preference describes the beginning of the current
turn. Preference observations and recent confirmation summaries are bounded,
read-only local metadata. The timestamps and counts describe observations, not
authorization receipts. Candidate suppression counts may differ from blocked
execution records. A **Data context consistency check failed** category reports
an existing data consistency rejection; it does not establish that the data
contents changed or that permission was refused. The check remains independent
of the confirmation preference. Earlier calls may have reported success even
if a later request ends blocked, failed or incomplete.

Choose **… → Copy Context** to copy the current conversation in display order,
including Agent Activity, tool parameters, results, errors and Progress.
You can leave rounds and details collapsed. The copy includes any model reasoning
shown in Agent Activity and all retained workflow records for the latest request,
even when the panel shows only the last eight.

For the latest local ChatBox turn, the copy also includes the visible tab at
request start, its in-scope genome association, selected and effective scopes,
initial tool selection reasons, the latest model request text and calls, and
structured tool results. These diagnostics are kept in memory until the next
turn or conversation reset. Oversized diagnostics are marked as omitted.
Attachment bodies and hidden provider reasoning are excluded. Common credentials
and local paths are masked. **Review before sharing.** Model input and results
can contain private project text, document excerpts and research data.

A configuration save, a confirmation observation, a tool-reported outcome and a
scientific conclusion have different meanings. Do not interpret one as proof of
another. For review and test evidence levels, see
[Review metadata QA](../developer-guides/REVIEW_METADATA_QA.md).
