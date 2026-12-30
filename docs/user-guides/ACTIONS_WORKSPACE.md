# Actions workspace

Open a topic from **Actions**. The workspace starts in **Session only** mode. Closing the floating panel keeps your work available until the genome window closes or reloads.

## Compare and open a product

Use **Compare with current record** in a product preview to inspect separate sequence excerpts. The two start positions are independent. The display does not establish alignment or ancestry. A changed source requires refreshing the topic. Unverified sources are preview-only.

**Open in new genome tab** creates an isolated target for subsequent editing. If a new tab cannot be opened, export the product and open the saved file separately. Use **Save as** for a temporary product. See [Sequence editing modes](USER_GUIDE.md#choose-when-sequence-edits-take-effect).

## Resume a project

1. Open **Library**, enter a unique project name and select **Save as project**. This creates a local copy of the current workspace, including private notes.
2. Check that the footer says **Saved** before closing the window. Changes now save automatically. If another window has changed this project, use a new project name to keep both copies.
3. After relaunch, open any topic, choose the saved project in **Library** and select **Open**. To start with a blank workspace, choose **New session**.

Projects live in this application's local browser storage on this device. Clearing that storage removes the projects. **Delete project** removes the stored copy. The open workspace remains in memory until replaced or closed.

## Navigate and inspect

- Use **Ctrl/Cmd + K** to focus search or the compact topic selector. In search, use the arrow keys and Enter. Escape clears a query before closing the window.
- Open topics in tabs and switch with **Ctrl/Cmd + Page Up** or **Page Down**. The star pins a shortcut. Closing a tab keeps its notes and reports.
- **Inspector** shows a schematic of the current Genome Browser record and up to 50 annotations in view, plus the selected annotation. Click a feature to navigate. Use **Refresh** after changing records. Zoom changes the drawing. **Export SVG** saves a vector copy of the displayed features.
- **History** shows up to 100 recent topic, version and report events. For virtual checks and their separate audit log, use **View → Actions Diagnostics**.

## Review reports and notes

**Reports** accepts TXT, Markdown, JSON, CSV and TSV files up to 2 MiB each. The limit is 100 files per workspace. Text reports are copied into saved projects. Use **Compare with** to inspect two text reports together. Tables support sorting and filtering. Large or irregular tables fall back to plain text. **Library** lets you restore the last ten removed files.

The **Simulation Evidence** section of Library indexes existing reports by local ID, topic, format and size. It distinguishes the currently displayed source from report provenance, which is **not recorded** for imported notebook reports. Reviewing a report opens the existing local viewer only when you choose it. The index does not scan report contents, calculate anything, or assert that the report is scientifically valid. Save status refers to the local notebook revision, not to a verified result; unsaved, pending or failed saves are shown separately.

Each topic has a private note of up to 8,000 characters. **Save version** keeps a checkpoint. The workspace retains the most recent 50 checkpoints across topics. Restoring a version also saves the current nonempty note. Markdown previews support headings, list items, bold text and inline code.

**Export archive** includes private notes and versions, tabs, favorites and up to 20 MB of text reports with their original names. The JSON archive is unencrypted. Removed files, activity history, genome data, temporary form inputs and ChatBox suggestions are excluded. **Import archive** opens a temporary session. Save it under a new name to keep it. **Export index** produces a Markdown report inventory and activity log, including filenames.

## Work with ChatBox

Ask ChatBox to show the Actions workspace history, open a topic's notes, find an imported report by format or suggest a note. Suggestions require **Append to notes**. The workspace tools expose topic identifiers, pane names, recent activity metadata, report IDs, formats and sizes. They do not return private notes, filenames or report contents.

Opening Molecular Actions as a workspace tab does not provide its private contents to Workspace AI. The internal workbench is represented by limited, non-executable context metadata; it is not a genome target. The general document reader cannot bypass this privacy boundary.

To discuss content, choose **Review for ChatBox** on a note or text report. Edit the excerpt and select **Add to ChatBox draft**. Check the draft before sending. Sending may share it with the configured model provider.

## Local design record review

In a saved local notebook, open **Library → Design record review**. Add a short title and opaque reference label for a record that you already maintain yourself. The index does not open the referenced material or read, generate, simulate, or validate experimental content. Do not enter sequences, private research content, credentials, file paths or URLs.

A record starts as **Draft**. Mark it ready for local record review; a human can then enter a self-reported reviewer label and explicitly acknowledge reviewing that metadata version. **Reviewed (record only)** records that acknowledgement and its time, not a scientific check or permission to perform an operation. If the referenced material changes, add a new version manually, even if the labels remain the same: earlier reviews remain historical, and the new version is an unreviewed draft. Archiving a record retains its historical metadata locally and prevents further edits.

The index stays in this named notebook on the current device and is not included in ChatBox context, the notebook's portable archive or index export, or project backup. Save as a new notebook starts an empty review index without altering the source notebook. Conflicting writes fail without replacing the last displayed record; reopen the notebook and retry after verifying its current version. Review labels are local administrative metadata, not authenticated signatures.
