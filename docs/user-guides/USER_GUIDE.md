# CodeXomics User Guide

## Genome tabs and views

A **tab** holds an independent genome or plasmid. Use the top + button to open a genome tab. Detach a tab to work in a separate window. The + button below the header creates a **view** of the same genome. Each view keeps its own chromosome, position, tracks and highlights. Closing a view leaves the genome loaded. The last view stays open. Use Settings → General → Views to configure caching and position indicators.

## Table of Contents

1. [Introduction](#introduction)
2. [Installation](#installation)
3. [Getting Started](#getting-started)
4. [Core Features](#core-features)
5. [AI Assistant](#ai-assistant)
6. [External Tools](#external-tools)
7. [Benchmark Testing](#benchmark-testing)
8. [Advanced Features](#advanced-features)
9. [Troubleshooting](#troubleshooting)
10. [FAQ](#faq)

---

## Introduction

CodeXomics is an AI-native genome browser that combines traditional genomic analysis tools with a multi-agent AI assistant you can talk to — one that drives the browser and runs analyses for you. This guide will help you get the most out of CodeXomics.

### What Can CodeXomics Do?

- 🧬 **Genome Visualization** - Interactive visualization of genomes, genes, and annotations
- 🤖 **AI-Powered Analysis** - Natural language queries powered by multiple AI agents
- 🔬 **Protein Analysis** - Structure prediction, network analysis, and pathway visualization
- 📊 **Data Management** - Project-based organization with support for multiple file formats
- 🔌 **Extensible Platform** - Plugin system and external tool integration
- 📈 **Benchmark Testing** - Comprehensive AI performance evaluation

---

## Installation

### Pre-built Binaries

Download the latest available build from the [GitHub Releases](https://github.com/Scilence2022/CodeXomics/releases) page.

#### macOS

1. Download the Intel or Apple Silicon DMG for the latest release
2. Open the DMG file
3. Drag CodeXomics to your Applications folder
4. Right-click and select "Open" the first time (macOS security)

#### Windows

1. Download the Windows installer or portable executable
2. Run the installer and follow the prompts
3. Launch from Start Menu or Desktop shortcut

#### Linux

1. Download the AppImage, Debian package, or Snap package
2. For AppImage: `chmod +x CodeXomics-*.AppImage && ./CodeXomics-*.AppImage`
3. For Debian: `sudo dpkg -i codexomics_*_amd64.deb`

### Building from Source

Use Node.js 22.12 or newer in the 22.x line and npm 10 or newer. See [Build Instructions](../developer-guides/build-instructions.md).

```bash
# Clone the repository
git clone https://github.com/Scilence2022/CodeXomics.git
cd CodeXomics

# Install dependencies
npm install

# Launch the app
npm start

# Build for your platform
npm run build:mac     # macOS
npm run build:win     # Windows
npm run build:linux   # Linux
```

---

## Getting Started

### First Launch

When you first launch CodeXomics, you'll see the main interface with:

- **Header Bar** - File operations, tools menu, and settings
- **Genome Viewer** - Central visualization area
- **ChatBox** - AI assistant interface (right sidebar)
- **Sidebar** - Left or right dockable panel with an icon rail that switches between five views: **Display** (track controls, feature-type filters, and plasmid map controls), **Inspect** (details of the selected gene, primer, read or variant), **Explore** (search results, protein structures, operons, bookmarks, and plasmid analysis in Plasmid View), **Add Feature** (create new annotation features with draft protection) and **Info** (file metadata and genome statistics, optionally pinned to the bottom of the rail). Click a section header to collapse it; click the active rail icon to hide the sidebar.

### Settings

Every preference lives in one **Settings** tab. Click **Settings** at the far right of the
header, or press <kbd>⌘,</kbd> on macOS or <kbd>Ctrl+,</kbd> on Windows and Linux.

- Settings opens as a tab beside your genome tabs, one per workspace. Opening it again
  switches to the existing tab, and switching back to a genome keeps the search text, scroll
  position and unsaved edits. Settings is not a genome: it is never the active genome for
  ChatBox, MCP or CLI tool routing.
- The button beside the close button opens Settings in a separate window (useful on a second
  display) and returns it to the workspace. Track settings opened from a genome apply only to
  that genome and view; if it was closed in the meantime, saving reports an error and keeps your edits.
- The sidebar groups the sections: **General** (Appearance, Toolbar, Sidebar Panels),
  **Genome View** (Navigation, Sequence Features, Views, Visualization, Tracks, Search), **AI Assistant** (Model
  Providers, ChatBox, Agents, Skills, Memory, Knowledge Base, MCP Servers, Literature), **Tools** (External Tools,
  BLAST+, Plugins), **Projects & Storage** (Projects, Storage) and **System** (Security, Import & Export Settings, About).
- The search box at the top of the sidebar finds individual settings across every section,
  in English or by Chinese keywords. Use the arrow keys and <kbd>Enter</kbd> to open a result;
  the setting is highlighted in its section.
- **Options → Settings…** opens the full Settings window, including General settings.
  The **Model Providers…**, **ChatBox…**, **Agents…**, **Skills…** and **MCP Servers…** shortcuts
  in the same menu open those pages directly. A track header's gear, the ChatBox settings
  button and the assistant's `toggle_settings_modal` tool also open their matching sections.
- **Projects & Storage → Projects** sets the default directory for future projects and the initial Copy/Reference choice in interactive file imports. Existing projects are not moved. Each import dialog can override the default, and assistant calls keep their existing behavior.
- **Projects & Storage → Storage** shows catalog, chat, and shared Memory/Knowledge database usage and status, alongside the separate in-memory file cache. Project catalog maintenance opens the existing Project Manager dialog.
- Configuration export is not a project or research-data backup.
- Configure built-in service URLs and custom menu entries together under **Tools → External Tools**.
  Former Service URLs links open this page, and resetting General settings does not reset these URLs.
- **General → Sidebar Panels** provides a visual sidebar manager with live layout preview. Reorder panels by dragging or keyboard arrows, show or hide rail entries and Explore sections (Search results, Protein structures, Operons, Bookmarks; Plasmid Analysis is controlled by Plasmid View), pin or unpin **Info** at the bottom, dock the sidebar left or right, set its preferred width (200–600 px, automatically clamped to half the viewport and restored when the window widens), choose between three auto-follow modes (**Stay on current panel**, **Follow when open**, **Follow and expand**), configure startup visibility and memory, undo recent changes, or restore defaults. Changes save automatically and apply to open genomes immediately.
- General pages save automatically. Sections that have a **Save** button keep their edits until
  you save (<kbd>⌘S</kbd> / <kbd>Ctrl+S</kbd>). Closing Settings with unsaved edits asks whether
  to save, discard or keep editing.
- Settings persist across restarts, including search options, track settings, agents, MCP
  servers, skills and external tools.
- **System → Import & Export Settings → Export All Settings** writes portable configuration to a JSON
  file you can import on another computer. API keys, tokens and Authorization headers are
  never included, and importing keeps the keys already stored on the computer. Machine-specific project defaults are saved locally and are not included in the configuration export.

### Quick Start Workflow

#### 1. Configure AI Models (Essential)

Before using AI features, configure your LLM providers:

```
Settings → Model Providers      (⌘, on macOS, Ctrl+, on Windows and Linux)
```

**Add API Keys:**

- **OpenAI**: Get key from https://platform.openai.com/api-keys
- **Anthropic**: Get key from https://console.anthropic.com/
- **Google**: Get key from https://ai.google.dev/
- **SiliconFlow**: Get key from https://siliconflow.cn/

Provider keys use OS-backed credential storage. If that storage is unavailable,
newly entered keys are available for the current session and the provider settings
display a warning. Previously saved keys remain available when the OS store recovers.

**Enable Providers:**

- Each provider tab has an **Enabled** checkbox. Only enabled providers' models appear in the ChatBox model list
- A provider can stay enabled only while its required fields (API key and default model) are saved; disabling a provider hides its models without deleting the stored key
- Each provider tab also lists its models with **Enabled models** checkboxes — uncheck one to hide that model from the ChatBox list

**Model Lists Stay Current:**

- Each provider tab fetches its live model list once credentials are saved, so newly released models appear without an app update
- A successful refresh updates the provider tab to show the reported models. **Other (specify below)** remains available for custom model IDs
- The line under the dropdown shows how many models were reported and when the list was last updated
- Lists refresh automatically when you open a provider tab (cached for 6 hours) and immediately after you change an API key or endpoint; **Refresh** re-fetches on demand
- The built-in list is the fallback when a live list is unavailable

**Configure Agent Settings:**

- **Mode** — leave multi-agent mode off for a single assistant that plans and calls tools directly, or turn it on to route requests to the specialised agents; enable or disable individual agents here
- **Generation** — temperature, token limit, and the default thinking level, applied in both modes. The model itself is chosen from the picker beside the ChatBox input box; its _Auto_ entry follows the default in **Settings → Model Providers**
- **Execution** — function-call rounds, early completion, tool-repetition limits, and timeouts
- **Context** — system prompt composition and dynamic tool selection
- **Memory** and **Skills** — memory system and installed agent skills

**Test Connection:**

- Click "Test Connection" for each provider
- Verify successful connection before proceeding

#### 2. Load Your First Genome

```
File → Load File → Genome File
```

The source checkout includes `test_data/ECOLI.gbk` as a sample genome. For a plasmid, choose **File → Load File → Plasmid File** to open it straight in the circular map. See the [format table](GETTING_STARTED.md#load-data) for reference and supporting files.

#### 3. Start Exploring

**Navigate the Genome:**

- Use the overview ruler to pan or resize the viewport. Its display control cycles **Full**, **Compact**, and **Minimal** and saves the selected mode.
- Drag in the coordinate ruler to select a sequence range. Use **Full** or **Compact** to show this ruler.
- Enter coordinates in the position input or use the zoom and paging buttons in the toolbar.
- To save the visible range, open **Explore → Bookmarks → Current View**, enter a name, and save. Select the bookmark later to return to its coordinates.

**Search for Genes:**

- Type gene name in search box (e.g., "lacZ")
- Press Enter to jump to gene location
- View detailed information in the tabbed **Gene Details** sidebar (Left Panel)

**Ask the AI:**

- Type questions in ChatBox (e.g., "What does the lacZ gene do?")
- AI will use appropriate tools to answer
- View conversation history and AI reasoning process

---

## Core Features

### Genome Visualization

![Genome browser overview](../figures/genome-browser-overview.png)

_The genome browser combines a feature track, GC content and skew, multi-track WIG data, the gene details sidebar, and a protein/sequence view._

#### Tracks

**Gene Track** 🧬

- Shows annotated genes and features
- Color-coded by type (CDS, tRNA, rRNA, etc.)
- Directional arrows indicate strand
- Click to view detailed information

**Sequence Track** 🔤

- Displays DNA sequence
- Adaptive density based on zoom level
- Color-coded nucleotides (A, T, G, C)

**GC Content & Skew Track** 📊

- Dynamic SVG visualization
- Adaptive window sizing
- Shows GC percentage and skew values
- Useful for identifying genomic features

**Variant Track** 🔬

- Shows SNPs and mutations from VCF files
- Quality scores and annotations
- Filter by type and quality

**Read Alignment Track** 📋

- Visualizes BAM/SAM alignments
- BAM and SAM coverage display the mean number of aligned bases per reference position in each bin.
  Depth follows the mapping-quality and secondary/supplementary alignment settings and is calculated independently of read display sampling.
  Deletions and skipped reference intervals contribute zero depth.
- The coverage label identifies views that show read overlaps per bin, including sampled overlaps when only a sample is available.
- Mismatch highlighting

![Read alignment pileup](../figures/read-alignment-pileup.png)

_Base-level read pileup over a selected gene, with coverage depth shown above the aligned reads._

![Aligned reads and references](../figures/reads-and-references.png)

_Coverage and base-resolution read tracks alongside gene references and operons in the side panel._

**Protein Track** ⚗️

- Translated sequences
- Protein features and domains
- Link to structure prediction

**Primer Track** 🧪

- Designed primers rendered directly on the sequence view
- Forward and reverse orientation indicated by arrow direction
- Click a primer to open its details

![Primer design on the sequence track](../figures/primer-design.png)

_Designed primers (e.g. `Test-P1`) drawn over the sequence view, aligned to their target coordinates._

#### Track Controls

**Resize Tracks:**

- Click and drag track headers to adjust height
- Settings persist across sessions

**Reorder Tracks:**

- Drag track headers to reorder
- Customize your preferred layout

**Toggle Tracks:**

- Click eye icon to show/hide tracks
- Right-click for track-specific options

### Gene Details Sidebar

The Gene Details sidebar provides a comprehensive, tabbed intelligence panel for exploring annotated genomic features.

#### Pinned Header

The header remains static, providing immediate access to core identifiers:

- **Gene Identifiers:** Displays the gene name, locus tag, and feature type (e.g., CDS, mRNA).
- **Location Data:** Shows exact genomic coordinates, strand orientation, and sequence length.
- **Operon Integration:** Displays a color-coded operon badge for genes that are part of a coordinated transcriptional unit.

#### Global Actions

These buttons are always accessible above the tabs:

- **Edit Annotation:** Modify gene metadata or structure.
- **Zoom to:** Center the genome viewer on the selected feature.
- **Deep Research:** Launch advanced AI analysis for functional discovery.
- **Search PDB / AlphaFold:** Search for 3D protein structures (experimental or AI-predicted).

#### Tabbed Information Architecture

- **General Tab:** Essential attributes, product descriptions, and unified literature citations.
- **GO Tab:** Dedicated Gene Ontology terms for functional classification.
- **Pathways Tab:** Metabolic context, including EC numbers, KEGG orthology (KO), and pathway maps.
- **Sequence Tab:** High-quality rendering of DNA, CDS, and Protein sequences with line numbering.
- **Notes Tab:** A workspace for user-defined qualitative notes.
- **Resources Tab:** External database cross-references (`db_xref`) and project attachments.

### Project Management

#### Creating Projects

```
File → New Project
```

**Project Structure:**

```
Documents/GenomeExplorer Projects/
└── MyProject/
    ├── data/                    # Project data files
    ├── MyProject.prj.GAI        # Project configuration
    └── metadata.json            # Project metadata
```

**Project Files Include:**

- Genome sequences and annotations
- AI conversation history
- Custom annotations and features
- Visualization preferences
- Analysis results

#### Project View Modes

**Grid View** - Visual thumbnail layout
**List View** - Compact file listing
**Details View** - Full metadata display

Switch modes using: `View → Grid/List/Details`

### File Operations

#### Loading Files

Choose the file role under **File → Load File**. To overlay reads, load the reference FASTA or GenBank first, then choose **Reads File**. Keep a BAM's `.bai` or `.csi` index beside it for indexed regional queries. For alignment troubleshooting, see [Reads Track Is Empty](TROUBLESHOOTING_GUIDE.md#reads-track-is-empty).

#### Exporting Data

**Export Sequences:**

```
Tools → Export → FASTA/GenBank/Protein
```

**Export Features:**

```
Tools → Export → GFF/BED
```

**Export Analysis Results:**

- AI conversation logs
- Benchmark test results
- Network analysis data
- Pathway visualizations

### Copy an existing file on disk

Use **File → Save As → Existing File Copy…** to choose an existing file, then choose a new destination. The copy preserves the saved file bytes without rewriting the original or an existing destination. It does not include unsaved viewer changes or alter the current tab. Project saving and format-specific exports retain their separate existing commands.

### Sequence Editing

To open a plasmid directly in its circular map, choose **File → Load File → Plasmid File** (or **Plasmid File** in the workspace **Load File** dropdown). It loads the GenBank or FASTA record and switches to the plasmid view; a FASTA record, which declares no topology, is marked as circular. For a record that is already open, use the **Genome / Plasmid** switch in the sequence toolbar, choose **View → Toggle Plasmid Map**, or enable **Show Circular Map** in the existing **Display → Plasmid Map** panel. For a FASTA record opened another way, open the map and explicitly mark the record as circular in the same panel. The circular map draws directional feature arrows across collision-free concentric lanes, coordinate scale ticks, radial callout labels, restriction enzyme cut sites, bound primers, and an optional inner GC% ring. Display also contains the layer, color, rotation, zoom, and annotation-navigation controls. Click any feature, enzyme cut site, primer, or backbone coordinate—or drag along the backbone ring—to navigate and select bases in the linear view.

Feature and primer clicks open the existing **Inspect → Gene Details** or **Primer Details** panel, so qualifiers, annotation editing, notes, sequence copying, and translation use the same tools as linear-track selections. Compound annotations retain their original GenBank location and offer a separate jump button for each local segment. Choose **View → Show Plasmid Analysis Panel** to open **Explore → Plasmid Analysis**. Its **Enzymes**, **Digest**, and **Primers** tabs provide circular-aware restriction sites (including unique cutters, common cloning sets, and Type IIS/Golden Gate enzymes), virtual circular digests with an inline agarose gel, and bound-primer navigation. Use **File → Export As** for **Current Plasmid (GenBank)**, **Plasmid Map (SVG)**, or **Plasmid Map (PNG)**; the same exports are available in the workspace Export As dropdown. Add annotations and manage base edits through the existing Sequence Editing menu and Edit Queue.

Choose **File → Export As → Current View Snapshot** to save an image of the active Genome or Plasmid view. In ChatBox, MCP, and the CLI, use `capture_snapshot` with `target: "current_view"` to capture the visible view, or `target: "plasmid_view"` to capture the open plasmid view directly. Existing calls to `capture_screenshot` still work.

Genome track and plasmid snapshots exclude overlapping floating tool windows. Use `target: "full_application"` when the tool windows should appear in the image.

### Choose when sequence edits take effect

The **Browse / Immediate / Queue** mode switcher and **Undo / Redo** controls live in the Genome Toolbar next to **Sequence Editing** and belong to the active genome tab. Genome View, Plasmid View and the bottom sequence panel share that mode. **Browse** allows navigation and copying without showing an extra bar. Choose **Immediate** or **Queue** before changing bases; a contextual status strip appears above the view whenever Immediate or Queue mode is active, unsaved or queued changes exist, or the tab holds a Molecular Actions product. On the single-line track, right-click to open the corresponding position in the sequence panel. At low zoom, use that panel for precise edits.

| Mode | What changes | Undo and save |
| --- | --- | --- |
| **Immediate** | The working copy changes as you type. INS inserts before the cursor and OVR replaces the current base. The record must retain at least one base and stay within 100,000 bp. | Undo and Redo change the working copy. **Save as** adopts a new file. The panel's overwrite command requires confirmation and creates a backup. **Revert** discards unsaved edits to the current record. |
| **Queue** | Menu edits add steps. Typing opens a draft that becomes one step when confirmed. Ordinary Copy just copies, while **Queue copy step** creates an ordered clipboard operation. | Undo and Redo change the plan. **Preview steps** shows an intermediate result without writing a file. **Review and run** saves a separate GenBank file and attempts to open it. |

Immediate editing suspends pending steps. To resume, undo or revert changes and choose **Queue**. A plan bound to a different file version cannot run against the new version. With an empty queue and one modified record, **Convert to queue** checks that replay reproduces the working sequence and annotations, then restores the original and creates a sequential group. Run that group separately from other edits on the same record.

Queue coordinates refer to the source record. For edits across the circular origin, use Immediate and convert the verified changes as a group. Individual queue commands require a linear selection. The preview shows the adjusted positions and a sequence excerpt. Unresolvable targets stop execution. Review the whole queue even when the list is filtered. ChatBox and external sequence-editing commands still use the queue. Resolve unsaved changes before requesting new steps.

In Molecular Actions, **Compare with current record** shows independent coordinates. **Open in new genome tab** keeps the product separate from the source. Save a temporary product with **Save as** to keep it. A product's own unsaved changes and pending edits belong to that tab. Reference tracks remain tied to the original coordinates. The browser hides reference overlays when edits shift coordinates. Reload matching reference data with the updated document before using these tracks again.

**Session Checkpoints** restore the pending queue, sequence clipboard and saved view for the loaded genome. To return to the original bases after a successful export, open the original genome file.

For compound GenBank features, the exporter preserves segment structure and checks CDS translation when an edit affects coding sequence. See [GenBank feature preservation](../developer-guides/ACTIONS_SYSTEM_DOCUMENTATION.md#genbank-feature-preservation) for review and export behavior.

---

## AI Assistant

### ChatBox Interface

The ChatBox is your interface to CodeXomics' multi-agent AI system.

![AlphaFold protein structure viewer](../figures/protein-structure-alphafold.png)

_The ChatBox can drive analyses such as AlphaFold structure lookup, opening an interactive 3D protein viewer for the selected gene._

#### Workspace AI context and scope

User conversations are unified in **Workspace Chat**, while each live genome tab runs its own isolated tool executor. On startup, Workspace AI defaults to the most recently worked project.

Workspace AI separates the active tab from the scope used for a request. Choose **Active**, **Selected**, or **All** in the workspace scope bar (hover the scope icon for scope help). Active means the visible tab — including open **Markdown report tabs**, which ChatBox can read and write (`read_document`, `view_markdown_file`, `write_markdown_file`) — not a previously visible genome hidden behind another document. Selected means the explicitly selected tab identities; an empty or missing selection is not silently replaced by another tab. All deliberately includes the eligible open contexts. A request keeps its captured scope; changing focus does not redirect an already submitted request, while genomes opened mid-turn can be adopted into the active turn when needed.

Type `@` (or click **+**) in the Workspace Chat input to reference **wet-lab protocols** from the [Protocol Manager](PROTOCOL_MANAGER.md) or **linked project files**. References pass only whitelisted bibliographic/catalog metadata and never change your lab preset or workspace scope.

The scope bar differentiates an unqueried context, an unavailable context, a tab outside the selected scope, and an actual verified result (including a verified empty result). An unknown count is not zero. Opening a document or internal tool does not imply access to the associated genome; the owner reference is informational, not a permission grant.

The tool directory distinguishes registered tools, tools eligible in the current scope, and tools actually selected for a request. A blocked tool lookup shows the registered name and reason in the tool result, even when zero eligible tools are returned. A missing name, unverified eligibility and a blocked match are different outcomes. A completed lookup is not execution approval or proof that any operation has run; do not retry the same blocked lookup without an explicit scope or configuration change.

Internal workbenches (including Project Manager, Knowledge Base, Research, Molecular Actions and other internal views) expose only their type and limited context metadata, not their private notes, filenames, reports, form data or page content. To share reviewed material from Molecular Actions, choose **Review for ChatBox**, check and edit the excerpt, then **Add to ChatBox draft**. The draft is not sent until you submit it. Sending it may share that text with the configured model provider. Supported citation documents and explicitly attached or approved local documents remain readable subject to the existing scope and file-access rules. Unknown internal tab types are also metadata-only.

#### Workspace AI search

Use the search menu beside **Sources** in Workspace AI. **Auto search** lets the model choose sources. **Local only** limits the search tool to documents, knowledge and enabled project records. **Web search** uses Brave. **Literature** searches selected scholarly indexes. **Deep search** asks for multiple searches and a cited Markdown synthesis. **Search off** removes this tool from future requests. These controls leave other tools, automatic memory recall and the configured model connection unchanged.

1. In **Settings → AI Assistant → AI Search**, opt in to online search. Web search requires a Brave LLM Context key, stored using OS credential encryption. Review each proposed outgoing query and its destinations. Declining blocks further online searches for that turn. Other scholarly sources work without a Brave key and may impose usage limits.
2. In **Sources**, select documents, knowledge, web or literature services. For local files, choose up to 24 files or explicitly approve linked project documents. Each selection replaces the previous file set. It remains available to chats with the same bound project in this workspace until cleared or closed. Chats without a project share the unbound selection. The in-memory index checks changes on the next search. It reads up to 25 MB and indexes about 1.5 million characters per file. Scans without searchable text require OCR elsewhere.
3. To search project chat excerpts, enable history in both settings and **Sources**. Analysis summaries are independently selectable. The current tab scope controls searches of open documents. Private workbenches remain excluded. File grants are separate from tab selection. **Local only** can still send retrieved text to the configured chat model. The optional local Ollama embedding model receives a sample of up to 48 passages on loopback and falls back to keyword matching if unavailable.
4. Ask a question such as “Compare the publication dates in my selected reports and PubMed. Cite each source.” Open **Sources** to inspect the current turn's progress, passages and source records. The assistant can request related PubMed records or passages of available open full text by reference. Web results contain excerpts. Search results are bounded samples. A missing, declined or timed-out source does not establish that no matches exist.
5. Check the numbered references against their passages. A valid reference identifies a returned record and does not establish the accuracy of the claim. Use **Save Markdown report** in **Sources** before starting another turn to save the answer and its references. Clearing the temporary file index does not erase excerpts already included in a chat or report.

#### Progress and execution evidence

Workspace AI and ChatBox show the observed request lifecycle separately from the conversational answer. Workflow progress starts collapsed by default with aspect status blocks, and **Active Tasks** dock at the bottom of the chat panel. Tool approval dialogs remain visible until you explicitly approve or cancel them. The workflow summary distinguishes requests in progress, pending approval, blocked, cancelled, failed, ended and unknown outcomes. Its separate Request outcome field uses the same fixed vocabulary as the local debug report. A known incomplete response or unverified requested action is distinguished from an unknown termination; the underlying recorded state remains unchanged. Approval, individual tool-reported success and an overall request outcome have separate labels. A completed request or successful tool receipt is not a scientific validation or proof that the user's overall objective was achieved. The panel distinguishes tool/skill/plugin and agent-related records using the existing execution ledger, without exposing private inputs, result payloads or model reasoning. It does not change tool availability, permissions, scope, agent configuration or dispatch behavior.

Review requested changes through the existing ChatBox approval dialog; use the existing Stop control to cancel a running request. A stopped request does not establish that previous operations were undone, and the panel does not automatically retry, resume or run tasks. The summary is local to the current conversation and current request; changing conversations clears the in-memory receipt. Historical chat and existing stored activity are unchanged.

#### Panel layout

Ask ChatBox to move the **sidebar** or **ChatBox** to the left or right, or dock the **Sequence Track** to the right or bottom. For example: “Move ChatBox to the left and dock the sequence track at the bottom.” The `set_panel_layout` tool sets one panel at a time and reports its resulting position. Moving a panel does not show or hide it, and moving a popped-out ChatBox docks the same conversation back into the workspace.

#### Tool intent and approvals

In **Settings → ChatBox → Behavior**, set **Tool intent detection** to **Model (default)** or **Keywords**. Model mode uses the current ChatBox provider to verify the intent behind proposed changes; if the model check is unavailable, CodeXomics uses its local rules.

**Tool permissions** is independent of intent. Use the shield selector above the ChatBox message input to switch modes directly. It shows and saves the same choice as ChatBox Settings. Choosing Full access from the composer asks for confirmation before switching.

- **Ask based on risk (default):** read-only and reversible panel/navigation operations run directly; other changes need approval.
- **Ask before changes:** ChatBox asks before carrying out any change, including panel and navigation changes.
- **Read only:** ChatBox may consult data, but cannot make changes or ask to override this mode.
- **Full access:** skip ChatBox approval dialogs. The intent check, tool-specific safeguards, and system permissions are not bypassed. Enable this only when you trust the tools and workspace.

For actions needing approval, the dialog shows the proposed tools and parameters. Approval is for that batch only. Cancelling leaves its pending actions unexecuted. Asking how to do something does not authorize a change. Existing tool safeguards remain in effect in every mode.

#### Basic Queries

**Gene Information:**

```
"What does the lacZ gene do?"
"Find all DNA polymerase genes"
"Show me genes involved in DNA repair"
```

**Sequence Analysis:**

```
"Calculate GC content of this region"
"Find ORFs in this sequence"
"Analyze codon usage for lacZ"
```

**Navigation:**

```
"Jump to position 1000"
"Show me the lac operon region"
"Find genes between 1000 and 5000"
```

#### Advanced Multi-Agent Queries

**Complex Analysis:**

```
"Perform a comprehensive analysis of the lac operon including:
- Gene annotation
- Protein structure prediction
- Pathway integration
- Regulatory elements"
```

**Comparative Analysis:**

```
"Compare GC content across multiple genomic regions"
"Find similar genes in other organisms"
```

**Workflow Automation:**

```
"Load E. coli genome, find ribosomal genes, export to FASTA"
"Analyze all genes in region 1000-10000 and generate summary"
```

#### Long-Running Research

Some requests — Deep Gene Research above all — start a background task that runs for several minutes rather than answering in one turn. CodeXomics polls those tasks for you; you do not need to ask "is it done yet?", and the assistant is told not to poll them either.

While a run is active, a **research progress dock** sits between the conversation and the input box and never scrolls away:

- **Gene and status** — `Queued`, `Researching`, `Completed`, `Failed`, or `Cancelled`
- **Progress bar and percentage** — an animated indeterminate bar until the server reports a figure
- **Current step** — for example _Gene search_ or _Literature full text_
- **Elapsed time** — a ticking clock, so a run whose percentage has not moved for a while is still visibly alive
- **Actions** — jump back to the run's full status message in the conversation, cancel the run, or dismiss the row

Click the dock header to collapse it to a single line; the summary still shows gene, percentage, and current step. Several runs can be tracked at once. Completed runs disappear on their own after a short pause; failed runs stay until you dismiss them, with the reason shown inline.

The conversation also keeps a detailed status message for each run, updated in place, which is where the final report, download links, and outcome are delivered when the run finishes.

### Understanding AI Responses

**Thinking Process:**

- Click "Show Thinking" to see AI reasoning
- Understand tool selection decisions
- View intermediate steps

**Tool Calls:**

- AI automatically selects appropriate tools
- View which tools were used
- See tool parameters and results

**Multi-Agent Coordination:**

- Coordinator assigns tasks to specialized agents
- Workers execute specific analysis
- Results are integrated and presented

### AI Configuration

**Default Model:**

- Set in the **Default Model** tab under **Settings → Model Providers**
- Used whenever the ChatBox model selector is set to Auto; the Auto entry shows which model that currently is
- Leave its Model on Auto to use the **Provider default model** chosen on that provider's tab
- The selector beside the ChatBox input box overrides it per conversation. It lists every enabled provider's models, including ones entered through "Other (specify below)"

**Thinking Level:**

- Set beside the model selector in the ChatBox, or as a default under Agent Settings → Generation
- _Default_ leaves the model's own behaviour; _Off_, _Low_, _Medium_ and _High_ set how much it reasons before answering
- Adjustable for models with a thinking control: Claude, Gemini 2.5 and later, OpenAI reasoning models, DeepSeek (directly or through Zhongkeyu), Qwen3 hybrid models on SiliconFlow, and OpenRouter. Levels a model does not accept are greyed out — some models always think, so they have no _Off_
- For any other model the control reads _Thinking: fixed_ and is disabled; hover it to see why
- Higher levels give better plans on multi-step requests at the cost of latency and tokens; the output limit is raised automatically while thinking is on

**Temperature Settings:**

- Lower (0.0-0.3): Precise, factual responses
- Medium (0.4-0.7): Balanced creativity and accuracy
- Higher (0.8-1.0): More creative, exploratory

**Context Management:**

- AI maintains conversation context
- Reference previous queries
- Build on earlier analysis

---

## External Tools

External web tools open inside **workspace reader tabs** alongside your genomes and reports. For NVIDIA arc/evo2-40b sequence generation, see the [Evo 2 DNA Generation guide](EVO2.md) (**Tools → Evo 2 DNA Generation**). For closed-loop molecular cloning and wet-lab kit protocols, see [Autonomous Molecular Cloning](MOLECULAR_CLONING.md) and [Protocol Manager](PROTOCOL_MANAGER.md).

CodeXomics integrates with several powerful external tools.

### ProGenFixer 🔧

**Purpose:** Protein engineering and sequence optimization

**Access:**

```
Tools → External Tools → ProGenFixer
Keyboard: Cmd/Ctrl+Shift+P
```

**Use Cases:**

- Optimize protein sequences
- Fix problematic sequences
- Predict stability
- Design mutations

### Deep Gene Research 🧬

**Purpose:** Advanced gene analysis and research

**Access:**

```
Tools → External Tools → Deep Gene Research
Keyboard: Cmd/Ctrl+Shift+D
```

**Features:**

- Exact CDS target binding through locus/protein identifiers
- Identity-aware literature retrieval and citation filtering
- Separate direct abstract-supported findings from exact GeneID-linked contextual bibliography; contextual papers are never used as annotation claims
- Citation-bound proposal facts with exact PMID/DOI links and verified abstract spans
- Concise, evidence-linked annotation proposals for curator review
- Automatic storage of the completed full JSON report in the associated gene's **Resources → Attachments** list
- A built-in searchable JSON viewer that expands and pages large reports on demand
- Safe import of externally started DGR tasks through `archive_annotation_research`; CodeXomics re-derives and verifies the exact current CDS qualifier snapshot together with the task, citations, proposal, and target binding before allowing a ChangeSet

Research does not edit the genome directly. When direct literature evidence is available, the proposal includes a compact, citation-rich CDS Note that summarizes the report's key functional, pathway, regulatory, structural, and phenotype findings. Each literature sentence is bound to a verified PubMed abstract span. Review the proposed qualifier diff and its citations before approving a ChangeSet. The full report attachment is integrity checked each time it is opened.

**While the research runs**

A run typically takes several minutes. CodeXomics polls it for you and shows live progress in the ChatBox — see [Long-Running Research](#long-running-research) for the progress dock, its status fields, and how to cancel a run.

**When the research finishes**

The run's status message in the ChatBox becomes the result summary: confidence, research time, source count, download links for the report and the detailed research data, and the proposed annotation terms.

CodeXomics then **creates the annotation ChangeSet for you**. You no longer have to ask for the proposal to be turned into a reviewable change — the completion message names the ChangeSet directly:

```
📋 Annotation ChangeSet: cs_… (awaiting_approval)
- Qualifiers: product, note, go_terms, EC_number, …
- Risk: medium
```

!!! warning "A ChangeSet is a proposal, not an edit"

    The ChangeSet is created `awaiting_approval` and is **never applied automatically**. Your genome is unchanged until you review the diff and approve it — in the **Review** panel in the toolbar, or with the `request_annotation_approval` and `apply_annotation_changeset` tools. Approval always requires a curator, and the ChangeSet's creator cannot approve their own proposal.

Research that cannot be turned into a safe change says so instead of proposing one. The completion message reports the reason, and nothing is written:

| Message                                              | What it means                                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `draft_requires_evidence`                            | The research found no evidence-backed claims safe enough to propose                         |
| `draft_requires_target`                              | The proposal could not be bound to an exact gene in the loaded genome                       |
| `no genome annotations are loaded`                   | Load the genome first, then merge the report with `merge_gene_research_report`              |
| `not needed`                                         | The gene already carries everything the research proposed                                   |
| `Archive DGR research task … as a gene report first` | The run was not target-bound; start it with `start_annotation_research` for full provenance |

Re-running or re-checking a completed task returns the ChangeSet that already exists rather than adding a duplicate to your review queue.

### CHOPCHOP 🔬

**Purpose:** CRISPR design and analysis

**Access:**

```
Tools → External Tools → CHOPCHOP
Keyboard: Cmd/Ctrl+Alt+H
```

**Capabilities:**

- sgRNA design
- Off-target prediction
- Primer design
- Validation

### KGML Pathway Viewer 🛤️

**Purpose:** KEGG pathway visualization

**Access:**

```
Tools → KGML Pathway Viewer
Keyboard: Cmd/Ctrl+Shift+K
```

**Features:**

- Interactive pathway maps
- Gene highlighting
- Metabolite information
- Pathway export

### STRING Networks 🔗

**Purpose:** Protein-protein interaction analysis

**Access:**

```
Tools → Bioinformatics Tools → STRING Networks
```

**Analysis:**

- Interaction networks
- Functional enrichment
- Cluster analysis
- Network export

---

## Benchmark Testing

The benchmark runs ChatBox tool-calling cases and records their calls, arguments, and execution results.

Click **Benchmark** in the header to open the LLM Benchmark window.
**Tools → Debug Tools** in the main menu opens **Performance Monitor** and **Console Logger**.

### Test Suites

**Automatic Simple** covers 164 cases, including navigation, view management, file import, Project Manager, Actions, and annotation review. **Automatic Complex** covers 38 cases, including per-view display-mode isolation, reusing primer-design results, updating a specific gel window, configuring the Circular Genome Plotter, and capturing tracks while a tool window is open. Run the 28 Multi-Agent Collaboration cases separately with Multi-Agent and CoordinatorAgent enabled.

**Benchmark v4 · Simulated workspace** adds 120 cases across Multi-Turn Conversation, Workspace Context, Agentic Workflow, Feature Integration, and Safety & Reliability. Select one or more of these suites together, separately from the earlier suites. Use the gear beside a suite to choose individual cases. Each case keeps its own conversation across two to four messages and starts with fresh test data. Only the configured model is contacted. Workspace operations are simulated in memory and require no test directory. Allow enough time for all messages in a case. Provider usage charges may apply.

For **Workspace and Display Management**, choose the directory containing the bundled `test_data/benchmark-circle.gbk` fixture. The app opens temporary tabs and returns to the original tab after each case. See the [interactive QA checklist](../reference/benchmark-suites/interactive-qa.md) for dialog and export checks.

### Running Tests

1. Configure the ChatBox provider and model, then select the suites or cases to run.
2. For file-based cases, set **Default File Directory** to the folder containing the named fixtures. The BAM, BED, VCF, operon TSV, and Markdown inputs must be supplied separately. Some individual cases also require the E. coli benchmark genome to be loaded.
3. Review your ChatBox settings. The app always runs in **Production parity** mode. Oracle assistance is available only in offline CLI runs.
4. Select **Start Benchmark**.

### Viewing Results

**Progress Tracking:**

- Real-time progress bars
- Test status indicators
- Success/failure counts

**Detailed Reports:**

- Individual test results
- LLM interaction logs
- Performance metrics
- Error analysis

**Export Options:**

- CSV export
- JSON export
- HTML reports
- LLM conversation logs

Automatic tests award partial credit per step. A passing case requires schema-valid calls with the intended arguments, plus successful execution and the checked outcomes when the case runs real tools. Workflows can require the exact sequence, identifier, or fragment sizes returned by an earlier step. Call-only cases score the submitted calls. Compare reports from the same harness mode, suite version and scoring version. Benchmark execution evidence reports the observed runtime outcome separately from evaluator status. Submitted and returned record counts are not matched pairs; call-only receipts do not establish execution. Actual test elapsed time and final-response timing are separate. Provider-reported token subtotals include coverage counts; partial telemetry or attempted-input estimates are not billing totals. Unknown permission/approval evidence stays unknown: a configured mode alone cannot prove approval. No additional tool calls or task scoring changes are made by this report. [Benchmark Methods](../reference/BENCHMARK_METHODS.md)

---

## Advanced Features

### Conversation Evolution v2

Track AI reasoning and decision-making across conversations.

**Features:**

- Conversation state tracking
- Decision point analysis
- Tool usage patterns
- Performance metrics

**Access:**

```
Tools → Conversation Evolution
```

### Plugin System

Extend CodeXomics with community plugins.

**Plugin Marketplace:**

```
Plugins → Marketplace
```

**Available Plugins:**

- Biological Networks
- Comparative Genomics
- Metabolic Pathways
- Structural Genomics
- Population Genomics

**Installing Plugins:**

1. Browse marketplace
2. Click "Install" on desired plugin
3. Plugin automatically integrates
4. Access through Tools menu

### Command Line

Every built-in tool can also be run by name, without the ChatBox and without an MCP server.

- **In the app**: click **CLI** (`>_`) at the right end of the genome toolbar, choose **Tools → Command Line…**, or press <kbd>⌘⌥⇧C</kbd> (<kbd>Ctrl+Alt+Shift+C</kbd> on Windows and Linux). Type a command such as `call get_current_state`; <kbd>Tab</kbd> completes tool names, parameters and values, <kbd>↑</kbd>/<kbd>↓</kbd> recall history, and selecting output copies it. Right-click for Copy command, Copy output, Edit command and Run again.
- **In a terminal or script**: the same commands work as `codexomics <command>` while the app is open. Add `--json` for one machine-readable result with a stable exit code.
- **While the ChatBox is working** on a genome, the command line can read it but not change it; a changing tool reports `BUSY` (exit code 7) until the turn ends.

[Command-Line Interface](CLI.md)

### MCP Integration

Use the authenticated Electron MCP listener to let external clients call tools against the current workspace or send a prompt to the ChatBox. [MCP Server Guide](MCP_SERVER_GUIDE.md)

### Custom Annotations

Create your own genomic features.

**Adding Features:**

1. Select sequence region
2. Right-click → "Create Feature"
3. Enter feature details
4. Save to project

**Feature Types:**

- CDS (Coding Sequence)
- Gene
- Regulatory Element
- Repeat Region
- Custom Type

---

## Troubleshooting

### Common Issues

#### AI Not Responding

**Symptoms:** ChatBox doesn't respond to queries

**Solutions:**

1. Check API key configuration (Settings → Model Providers)
2. Verify internet connection
3. Test connection using "Test Connection" button
4. Check API quota/billing
5. Try a different model provider

#### File Won't Load

**Symptoms:** Error loading genome file

**Solutions:**

1. Verify file format is supported
2. Check file isn't corrupted (open in text editor)
3. Ensure file permissions allow reading
4. Try smaller file first
5. Check console for specific errors (View → Developer Tools)

#### Slow Performance

**Symptoms:** Interface feels sluggish

**Solutions:**

1. Reduce number of visible tracks
2. Close unused external tool windows
3. Clear conversation history
4. Restart application
5. Check system resources (RAM, CPU)

#### Benchmark Tests Failing

**Symptoms:** Tests don't complete or fail unexpectedly

**Solutions:**

1. Verify test data files are accessible
2. Check LLM configuration
3. Ensure working directory is correct
4. Review test logs for specific errors
5. Try individual tests instead of full suite

### Getting Help

**Check Documentation:**

- This user guide
- Developer guide
- API reference
- Fix summaries in docs/

**Report Issues:**

- GitHub Issues: https://github.com/Scilence2022/CodeXomics/issues
- Include: Version, OS, steps to reproduce, error messages

**Contact:**

- Email: songlf@tib.cas.cn
- GitHub Discussions: https://github.com/Scilence2022/CodeXomics/discussions

---

## FAQ

### General Questions

**Q: What file formats are supported?**

A: FASTA, GenBank, GFF/GTF, BED, VCF, BAM/SAM, KGML, WIG, and .prj.GAI project files.

**Q: Do I need an API key to use CodeXomics?**

A: AI features require API keys from providers (OpenAI, Anthropic, etc.). Basic visualization and analysis tools work without API keys.

**Q: Can I use local LLMs?**

A: Yes! Configure a local LLM endpoint (e.g., Ollama) in LLM settings.

**Q: Is my data sent to AI providers?**

A: Only your queries and relevant context are sent to AI providers. Your genome data stays local unless explicitly requested in a query.

### Technical Questions

**Q: How much RAM do I need?**

A: Minimum 6GB, recommended 12GB for large genomes and multi-agent mode.

**Q: Can I run CodeXomics on older computers?**

A: It depends on the genome size and features used. Try reducing active tracks and disabling multi-agent mode.

**Q: How do I update CodeXomics?**

A: Open **Help → Check for Updates…**. Installed release builds also check after
startup and every six hours. The update window shows the available version and
release notes. Choose **Download Update** to see progress; you can cancel or close
the window and return through Help. When verification finishes, save your work in
all windows and choose **Restart and Install**. On macOS, a staged update also
applies on the next normal quit; on Windows and Linux, use the restart button.

Development builds, portable Windows editions and store-managed packages explain
their update method in that window. If the release feed is unavailable, use the
[official releases page](https://github.com/Scilence2022/CodeXomics/releases) or
your package manager. In-app updates require release metadata as well as the
installer; not every historical release includes that metadata.

**Q: Where are my projects saved?**

A: By default in `Documents/GenomeExplorer Projects/`. You can change this in settings.

### Feature Questions

**Q: Can I compare multiple genomes?**

A: Yes, through the Comparative Genomics plugin and multi-file loading.

**Q: How do I export my analysis results?**

A: Use Tools → Export or save the entire project (.prj.GAI format).

**Q: Can I create my own plugins?**

A: Yes! See the Developer Guide for plugin development instructions.

**Q: How accurate is the AI analysis?**

A: AI provides helpful insights but should be validated. Use benchmark tests to evaluate performance for your specific use cases.

---

## Next Steps

**Explore More:**

- [Developer Guide](../developer-guides/DEVELOPER_GUIDE.md) - Create plugins and contribute
- [Developer Guide](../developer-guides/DEVELOPER_GUIDE.md) - Technical documentation
- [Current Release Notes](../release-notes/RELEASE_NOTES_v0.800.md) - What's new in the current release

**Join the Community:**

- GitHub Discussions
- Report bugs
- Request features
- Share your analysis workflows

**Stay Updated:**

- Star the repository
- Watch for releases
- Follow changelog

---

Made with ❤️ by the CodeXomics Team
