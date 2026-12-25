# Confirmation preferences and observed status

The ChatBox confirmation preference controls the existing prompt interaction,
not the available data scope, system permissions, authorization for a particular
operation or scientific validity. Older configurations still use their original
stored values. The formerly named **Full access** display is now
**No confirmation prompts**. The existing safeguards remain in effect.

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

## Workflow progress and Copy debug report

The recorded confirmation preference describes the beginning of the current
turn. Preference observations and recent confirmation summaries are bounded,
read-only local metadata. The timestamps and counts describe observations, not
authorization receipts. Candidate suppression counts may differ from blocked
execution records. A **Data context consistency check failed** category reports
an existing data consistency rejection; it does not establish that the data
contents changed or that permission was refused. The check remains independent
of the confirmation preference. Earlier calls may have reported success even
if a later request ends blocked, failed or incomplete.

The debug report copies the currently displayed conversation and the latest
bounded runtime receipt. It does not copy raw tool arguments, undisclosed tool
results or hidden reasoning. Review the report before sharing: ordinary
conversation text may still contain private information.

A configuration save, a confirmation observation, a tool-reported outcome and a
scientific conclusion have different meanings. Do not interpret one as proof of
another. For review and test evidence levels, see
[Review metadata QA](../developer-guides/REVIEW_METADATA_QA.md).
