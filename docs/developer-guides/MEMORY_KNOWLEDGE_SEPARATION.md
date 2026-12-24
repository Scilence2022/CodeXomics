# Persistent memory and knowledge separation

## Motivation and design

Assistant memory (preferences, workflow instructions, conversational continuity) is not a research evidence collection. The previous schema exposed one set of rows to two managers and allowed Clear Memories to delete knowledge. The redesign retains the existing local SQLite/FTS5 engine to minimize storage risks, but introduces an explicit, mutually exclusive record domain.

| Component | Memory | Knowledge | Legacy review |
| --- | --- | --- | --- |
| Purpose | Assistant continuity | Curated reference records with source/provenance | Ambiguous migrated records |
| Domain | `memory` | `knowledge` | `unclassified` |
| User entry | Settings → AI Assistant → Memory | Settings → AI Assistant → Knowledge Base / manager | Memory settings, explicit classification |
| Context | Independent enable, scope and recall | Independent enable, scope and retrieval/write policy | Never automatically recalled |
| Lifecycle | Own CRUD, clear and JSON export/import | Own CRUD, revision, review, export/import | Read/explicit classification only |

## Implementation plan and boundaries

1. **Schema upgrade:** partition existing rows with a domain field, on the existing database, so stable IDs, source/provenance, status, project associations, revision history and search data survive. Classify conservatively from existing explicit metadata; preserve ambiguous rows without auto-recall. Existing v1/v2 data remains readable after upgrade. No deletion or lossy export is a migration step.
2. **Storage/API boundary:** every user-facing operation selects a domain; DB filters are applied before limits and ranking. Cross-domain ID mutations, clear, deduplication, merge, review, revision restoration and export are blocked or isolated. Only internal maintenance/handoff has deliberate all-domain reads. An explicit legacy classification operation is not an ordinary edit. Backups retain the domain; legacy import never silently rewrites classes.
3. **Settings:** Agents retains runtime/agent controls; Skills has its own management page. Memory and Knowledge Base own their distinct enable/scope, policy and management entry points. Absent independent knowledge settings inherit the prior shared enable/scope until saved, so upgrades preserve existing configuration. Disabled means do not use in assistant context, not erase data.
4. **Runtime and UI:** memory tools access memory; knowledge operations access knowledge. Clearly labeled prompt context blocks obey respective enable/scope and benchmark restrictions, preserve existing review and permissions, and exclude unclassified entries. Knowledge workbench, workspace drawer and project details query knowledge explicitly. A project's research timeline may display both labeled domains without mixing their editing controls.
5. **Verification and rollout:** run migration and storage isolation tests on temporary databases, explicit classification and round-trip tests, context tests for all enable combinations and scope constraints, real desktop settings/restart tests using a disposable profile, source validation, unit tests, documentation and Electron CI. Never test clear or migration against a user's actual profile. Merge only after the relevant checks pass.

The domain is a logical storage boundary, not a new database or access grant. The same existing project/access restrictions, approval rules, and knowledge provenance safeguards continue to apply. Use the System storage health view for aggregate physical SQLite status.
