# Independent evidence review record

Use this optional record to document a human review of an existing result and
its evidence. It does not prescribe an experiment, create a new task, update a
workbench status, give permission to execute, establish scientific validity, or
replace institutional review requirements.

## Review checklist

- Identify the exact claim, artifact and revision under review; separate
  observed evidence from interpretation or an unverified plan.
- Confirm the cited evidence belongs to the same recorded claim, artifact and
  revision. Note unknown identity, missing source material, stale provenance
  or inconsistencies rather than assuming a match.
- Check that the available evidence addresses the claim as written. Record
  assumptions, limitations, contradictions and possible context mismatch.
- Inspect completeness: missing observations, interrupted execution, unknown
  results and omitted records remain unknown. A completion badge, model
  response, saved notebook, or a successful tool call is not independent
  evidence of the claim.
- Distinguish software receipts from independent review. Record whether the
  evidence was inspected directly, summarized by another source, or unavailable
  at the time of review.
- Declare any relevant conflict of interest or lack of independent expertise;
  if the claim cannot be assessed adequately, choose **Insufficient evidence**.
- Sign and date the review with explicit scope, and do not carry the decision
  over to a changed artifact or claim without a new review.

## Record template

Copy this blank template to an appropriate local review record, or an
institutionally approved review system. Keep sensitive data and credentials
out of shared summaries.

| Field | Entry |
| --- | --- |
| Review identifier | — |
| Claim as recorded (reference or short authorized statement) | — |
| Artifact identifier and revision | — |
| Evidence identifiers, revisions and access dates | — |
| What reviewer directly inspected | — |
| Evidence not inspected or unavailable | — |
| Evidence provenance and applicability | Unknown |
| Contradictions, uncertainties, limitations | — |
| Independence, qualifications and conflicts | — |
| Disposition (see below) | Not reviewed |
| Scope and reason for disposition; outstanding questions | — |
| Reviewer name / role; review date and time zone | — |
| Superseded or follow-up review identifier, where applicable | — |

Choose a disposition explicitly:

- **Not reviewed** — no independent assessment recorded.
- **Insufficient evidence** — applicability cannot be established from the
  submitted material.
- **Concerns recorded** — material limitations or inconsistencies require
  clarification; no favorable conclusion implied.
- **Evidence applicability confirmed within stated scope** — the reviewer
  explicitly concluded that the inspected evidence applies to the exact
  recorded claim and revision; no broader validity or execution approval implied.

If the artifact changes, preserve the old review as historical context. New
review, re-assessment, or an explicit decision of insufficient evidence is
required rather than copying the previous disposition.

For software-only acceptance evidence and platform testing, see the
[review metadata QA guide](../developer-guides/REVIEW_METADATA_QA.md).
