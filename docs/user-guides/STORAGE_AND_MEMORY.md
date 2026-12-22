# Workspace Storage & Long-Term Memory

CodeXomics uses a hybrid storage architecture built on Electron's bundled `node:sqlite` (zero native database addons required) combined with portable project files on disk.

## Hybrid Storage Overview

| Data Category | Storage Layer | Notes |
|---|---|---|
| Project catalog, revisions, drafts, recent visits | SQLite (`workspace-storage/<id>/workspace.sqlite`) or JSON | Fresh profiles default to SQLite; lossless reversible switching to JSON is supported |
| Workspace chat sessions & full-text search | SQLite + FTS5 (`workspace-storage/<id>/chat-sessions.sqlite`) or JSON | Fresh profiles default to SQLite with `unicode61` FTS5 search and conflict-copy recovery |
| Persistent AI long-term memory | SQLite + FTS5 (`workspace-storage/long-term-memory.sqlite`) | Global preferences + project-scoped research facts; disabled during benchmarks |
| Portable project descriptors | `Project.GAI` in project folder | Keeps project folders independently movable and shareable |
| Genome, alignment, and sequence files | Local filesystem | Managed via CodeXomics file permission broker |
| API keys & credentials | Electron `safeStorage` | Never stored in SQLite or exported bundles |

## Managing Storage in Settings

Open **Settings → General → Caching** (`Workspace SQLite Storage`) to:

- Inspect live backend status, integrity checks, disk usage, and row counts for **Project Catalog**, **Chat Sessions (FTS5)**, and **Long-Term Memory (SQLite + FTS5)**.
- Switch **Project Catalog** or **Chat Sessions** between `JSON` and `SQLite` losslessly (`Enable SQLite` / `Switch to JSON` / `Resume Switch`).
- Compact old project revision snapshots (`Compact`) to reclaim disk space while keeping current heads and pending saves intact.

## Project Manager: Revisions, Timeline & Handoff Bundles

- **Storage Health**: Click **Storage** in the Project Manager toolbar to inspect health, switch backends, or compact revision history.
- **Revision History**: Right-click any project and choose **Revision History** to view saved versions and restore an earlier revision as an unsaved draft (explicit **Save** is required before updating `.GAI` on disk).
- **Linked History & Provenance**: Right-click a project and choose **Linked History** to view linked workspace chats and comparative analysis runs, and filter runs by `(genomeId, sourceSha256)` input provenance.
- **Research Timeline**: Open the **Details Panel** (`F9`) to view a unified timeline of recent revisions, linked chats/analyses, and project-scoped memories.
- **Portable Handoff Bundles**: Right-click a project → **Export Handoff Bundle** to create a SHA-256 verified `.codexomics-bundle.json` containing the portable project record, linked chats, analysis summaries with provenance, and project-scoped memories. Use **Import Bundle** in the toolbar to import into a new project ID without overwriting existing projects.

## Workspace Chat FTS5 Search

Open the **Workspace Sessions** drawer in Workspace Chat and type in **Search chats...** to search across session titles and messages (including CJK and Unicode terms), optionally narrowed by the active project filter.

## Persistent AI Long-Term Memory

Open **Settings → AI Assistant → Memory** (`Persistent Long-Term Memory (SQLite)`) to:

- Toggle persistent long-term memory on or off.
- Choose the injection scope: **Global + Current Project**, **Current Project Only**, or **Global Preferences Only**.
- Manually add, search, delete, clear, export, or import memories as JSON.

During normal conversations (automatically suppressed in benchmark runs), the assistant can also use built-in ChatBox tools (`remember_memory`, `recall_memory`, `forget_memory`) when asked to remember preferences, project facts, or forget outdated notes.

## Offline Maintenance CLI

When the app is closed, you can also run offline migration and health checks using Electron's Node runtime:

```sh
node scripts/migrate-project-catalog.cjs health "/path/to/userData"
node scripts/migrate-project-catalog.cjs compact "/path/to/userData" 20
node scripts/migrate-chat-sessions.cjs health "/path/to/userData"
node scripts/migrate-chat-sessions.cjs search "/path/to/userData" "lacZ"
```
