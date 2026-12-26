# Confirmation preferences and observed status

**Full Access** allows local ChatBox turns to use all open workspace tabs and
skip ChatBox confirmations, intent filtering, duplicate checks and tool execution
budgets. This can change files and data without further prompts. The selected
scope is preserved for other modes. System and service permissions, tool argument
validation and tool-specific requirements still apply. Remote and delegated
requests do not inherit this override. Previously saved **No confirmation prompts**
preferences retain their original behavior until you explicitly select Full Access.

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

## Workflow progress and Copy Context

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
including Agent Activity, tool parameters, results, errors and Workflow progress.
You can leave rounds and details collapsed. The copy includes any model reasoning
shown in Agent Activity and all retained workflow records for the latest request,
even when the panel shows only the last eight. Attachments, other sessions and
unrendered model data are excluded. Common credential and local path patterns
are masked. Review the text for sensitive data before sharing.

A configuration save, a confirmation observation, a tool-reported outcome and a
scientific conclusion have different meanings. Do not interpret one as proof of
another. For review and test evidence levels, see
[Review metadata QA](../developer-guides/REVIEW_METADATA_QA.md).
