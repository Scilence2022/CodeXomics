# Workspace Storage, Memory & Knowledge Base

CodeXomics uses a hybrid storage architecture built on Electron's bundled `node:sqlite` (zero native database addons required) combined with portable project files on disk.

## Hybrid Storage Overview

| Data Category | Storage Layer | Notes |
|---|---|---|
| Project catalog, revisions, drafts, recent visits | SQLite (`workspace-storage/<id>/workspace.sqlite`) or JSON | Fresh profiles default to SQLite; lossless reversible switching to JSON is supported |
| Workspace chat sessions & full-text search | SQLite + FTS5 (`workspace-storage/<id>/chat-sessions.sqlite`) or JSON | Fresh profiles default to SQLite with `unicode61` FTS5 search and conflict-copy recovery |
| Persistent AI long-term memory | SQLite + FTS5 (`workspace-storage/long-term-memory.sqlite`) | User preferences, workflow rules and project conversation context; independent memory domain |
| Knowledge Base | Same local SQLite database, separate knowledge domain | Research notes, sources, evidence and reviewed entries; independent settings and lifecycle |
| Portable project descriptors | `Project.GAI` in project folder | Keeps project folders independently movable and shareable |
| Genome, alignment, and sequence files | Local filesystem | Managed via CodeXomics file permission broker |
| API keys & credentials | Electron `safeStorage` | Never stored in SQLite or exported bundles |

## Managing Storage in Settings

Open **Settings → Projects & Storage → Storage** (`Workspace SQLite Storage`) to:

- Inspect live backend status, integrity checks, reported disk usage and row counts for **Project Catalog**, **Chat Sessions (FTS5)**, and shared **Memory & Knowledge Base (SQLite + FTS5)**. The current-window RAM file cache is shown separately.
- Switch **Chat Sessions** between `JSON` and `SQLite` with confirmation.
- Open **Project Manager Maintenance…** to switch the project catalog backend or compact project revisions using existing controls.

## Project files and copies

New projects store a `Project.GAI` descriptor in the project folder. Project Manager hides this file from its file lists. Normal file and folder edits update it automatically. To create a missing descriptor, right-click the project and choose **Create Missing Project.GAI**. This leaves an existing file untouched. For projects without their own directory, the manager creates a folder in the default projects directory and retains links to the original data.

**Duplicate Project** creates a separate directory under the default projects directory and copies tracked internal files. External links still point to their original locations. Allow enough space for the copy. Choose another name if the destination already exists.

Restoring a JSON backup or importing a handoff bundle in Project Manager creates a new folder and descriptor. These formats contain references only. Keep the original data available or supply missing files separately. To transfer a project with its internal data, copy the whole folder and open `Project.GAI` at the destination. Transfer external files separately.

## Project Manager: standard project folders

New projects use one shared folder catalog: **Genomes**, **Plasmids**, **Annotations**, **Variants**, **Reads**, **Alignments**, **Metadata**, **Analysis**, and **Documents**. Plasmids is a separate user-chosen category, because a file extension alone does not establish whether a record is a plasmid. Alignments separates SAM/BAM/CRAM files from raw reads; Metadata is for sample records and manifests; Documents is for notes, papers and reports.

Existing projects keep their current folder layout and file references. To add missing standard categories, open the project's **More options → Add missing standard folders**. This adds catalog folders only, preserves any existing case variants/custom labels, and never relocates or changes files. The existing, explicitly invoked Auto-organize command may categorize alignment and PDF references; it preserves files already assigned to the four new categories. No file content is inspected to infer a new category.

Drag a file from the project tree or grid/list/details view onto a folder row, a folder link, or a breadcrumb in the same project. Drop onto the project's root row to move it back to the root. Dragging a selected file moves the selected files together. The drop target is highlighted: files stored inside the project directory are physically moved on disk to the target folder and their existing catalog record is updated in place (no duplicate record is added), while external file references outside the project directory update only their folder assignment in the catalog. Dropping from the operating system continues to use the existing import dialog. The existing batch-move command remains available.

Project Manager also supports **multi-select** with a bottom selection bar, **safe delete**, **auto-refresh** when files change on disk, opening files directly in a new genome tab, **inserting versioned protocol references** (`id`, `version`, `source`) from the [Protocol Manager](PROTOCOL_MANAGER.md), and a redesigned **Details Panel** (`F9`) with a draggable splitter.

## Project Manager: Revisions, Timeline & Handoff Bundles

- **Storage Health**: Click **Storage** in the Project Manager toolbar to inspect health, switch backends, or compact revision history.
- **Revision History**: Right-click any project and choose **Revision History** to view saved versions and restore an earlier revision as an unsaved draft (explicit **Save** is required before updating `.GAI` on disk).
- **Linked History & Provenance**: Open a project’s **More options** menu and choose **Linked History** to view linked workspace chats, comparative analysis records and recorded provenance evidence. The inspector shows captured source IDs and SHA-256 values only when the ID is in that project’s catalog; it withholds missing/outside-project input identities. Multiple distinct recorded versions indicate differing captures, not the current file version. Enter an existing catalog source ID and a reference SHA-256 to compare recorded hashes. A match is against the supplied reference, not a new file check. Run IDs and recorded run digests identify the source records used by report generation; they do not verify independent exported report files or link a run to a specific catalog revision. No source bytes, report files, or transcript contents are opened and no new analysis is executed.
- **Research Timeline**: Open the **Details Panel** (`F9`) to view a unified timeline of recent revisions, linked chats/analyses, and project-scoped memory and knowledge records.
- **Portable Handoff Bundles**: Right-click a project → **Export Handoff Bundle** to create a SHA-256 verified `.codexomics-bundle.json` containing the portable project record, linked chats, analysis summaries with provenance, and project-scoped memory and knowledge records. Use **Import Bundle** in the toolbar to import into a new project ID without overwriting existing projects.

If analysis history cannot be read, **Cancel** leaves the destination unchanged. Choose **Export partial handoff** to continue with a warning that travels with the bundle. On import, Project Manager distinguishes unreadable history, deliberately excluded history, and a search that found no retained records. A **Partial handoff** warning stays beside the imported project in the tree when the history was unreadable. Older bundles with no summaries may have unknown coverage. Keep the bundle to consult included analysis summaries. Ordinary import records the coverage and count in the project and leaves the summaries in the bundle.

Backups that include context stop if analysis history cannot be read. On both JSON and SQLite storage, recovery creates a separate copy and checks its revision before marking it complete. An intervening edit leaves the copy marked incomplete and preserves the edit. Existing incomplete copies are left alone.

## Workspace Chat FTS5 Search

Open the **Workspace Sessions** drawer in Workspace Chat and type in **Search chats...** to search across session titles and messages (including CJK and Unicode terms), optionally narrowed by the active project filter.

## Workspace AI context privacy

For chats linked to projects, Workspace Chat asks before sending messages, attachments, context or tool results to a remote model endpoint. Check the destination and linked projects before approving. Approval applies to that endpoint and those projects in the current window. To withdraw it, expand the project list and choose **Revoke model access** on a project. This stops the current turn and cannot recall data already sent. Changing the provider or its base URL requires fresh approval for remote access.

The loopback hosts `localhost`, `127.0.0.1` and `[::1]` need no remote approval. A custom remote address in the Local LLM tab still requires approval for linked projects. ChatBox stays with the selected provider for the turn, even if the request fails. You can still inspect local records in Project Manager. This control covers model requests. Other online tools and any onward connections made by a local service have their own network behavior.

When asking to open, submit for review, check the history of or export specific experiment records, give each project ID, record ID and applicable version explicitly. ChatBox tracks the requested targets separately. If a project name matches multiple linked projects, it asks for a project ID before contacting the model. If a successful record operation leaves targets unverified, check the listed gaps before repeating an action.

On startup, Workspace AI defaults to the most recently worked project. New Chat (including a chat linked to one or more projects) starts in **Active Tab** mode. Project association does not preselect other open tabs or change an explicitly chosen scope. Use **Select** or **All Open** deliberately; saved conversations restore their own saved scope.

Local storage, visible tabs, AI context and provider transmission are distinct. A window title, owner reference, project link or tool directory entry is not permission to read its contents. The workspace scope captures a target at the start of a turn and cannot silently switch to a different tab. Missing, unqueried, out-of-scope and verified-empty context are reported separately.

Private internal workbench content is not automatically read from a visible panel or copied into the AI transcript. Use the reviewed excerpt workflow in [Actions Workspace](ACTIONS_WORKSPACE.md) when you deliberately want to discuss a note or report. Check the draft before submitting to the configured provider. Project/knowledge linking and record storage do not automatically authorize such sharing.

## Memory and Knowledge Base

**Memory** helps the assistant maintain continuity across conversations; **Knowledge Base** is a curated research reference collection. They have separate Settings pages under AI Assistant, alongside Agents and Skills.

- **Memory**: enable/disable persistent assistant memory, select its global/current-project recall scope, add or manage preference and workflow notes, and export/import or clear memory records. The built-in tools `remember_memory`, `recall_memory` and `forget_memory` operate within the memory domain only.
- **Knowledge Base**: independently control knowledge recall, its scope and existing retrieval/write policies. Open the Knowledge Base Manager to inspect, search, review, revise and export research notes and references with provenance. Use knowledge operations to manage these records, not the memory tools.
- **Agents**: execution, runtime context and transient memory controls; not the persistent records manager.
- Disabling either domain stops its use by the assistant, not the user's ability to manage saved records. Benchmark runs continue to suppress persistent recall. The two domains cannot clear or overwrite one another.

### Upgrading existing records

The existing SQLite database is upgraded in place, keeping record IDs, content, project links, revisions and provenance. Clearly identifiable preference and research entries receive their appropriate domain. Generic facts, workflows and decisions without clear attribution may be ambiguous because the old knowledge editor used those labels too. Ambiguous legacy records stay available for explicit classification; they are not automatically injected into chat. Review them in Memory settings and assign Memory or Knowledge Base as appropriate. No migration requires deleting old records.

For JSON backups, use the corresponding domain's import/export controls. Old mixed or unclassified records must be explicitly reviewed; the importer reports skipped types rather than silently converting research knowledge into assistant memory. Domain JSON exports and project handoff bundles retain record classifications, but are record-level exports, not a complete database backup (for example, the full revision history and embedding index are not included). Back up the original research files and closed-app profile separately. The optional project knowledge folder mirror indexes only knowledge records. Older mixed or manually modified Markdown files are retained, not automatically deleted.

## Offline Maintenance CLI

When the app is closed, you can also run offline migration and health checks using Electron's Node runtime:

```sh
node scripts/migrate-project-catalog.cjs health "/path/to/userData"
node scripts/migrate-project-catalog.cjs compact "/path/to/userData" 20
node scripts/migrate-chat-sessions.cjs health "/path/to/userData"
node scripts/migrate-chat-sessions.cjs search "/path/to/userData" "lacZ"
```

### Local notebook association metadata

In Project Manager, select a project and choose **Local Notebook Associations**. This read-only index shows only opaque local notebook IDs, their recorded saved revision, and whether the indexed notebook key still exists. It does not read notebook content, notes, reports, names, source files or paths, and does not open a notebook or grant access to it. Index entries are written on ordinary notebook saves; legacy notebooks are not scanned or automatically indexed. Empty or unavailable index results are not evidence that no other notebook exists. The list is limited to 100 validated index entries for the exact selected project; invalid or additional rows are marked as omitted.

Portable project handoff and Backup & Recovery do not include local notebooks, their association index, or source file bytes. A handoff import is an independent catalog record with a new project ID, detached from the source manifest and its save/open flags. Existing handoff file references remain references, not verified files or copied bytes. Recovery copies retain historical references as documented in the recovery guide. Neither kind of copy automatically associates a local notebook. Checksummed project-context records that do not belong to the declared source project are rejected; checksums verify package integrity, not trust or completeness.
