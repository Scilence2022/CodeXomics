import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import ProjectUtils from '../../src/renderer/modules/ProjectUtils.js';
import '../../src/renderer/modules/ProjectPersistenceService.js';
import '../../src/renderer/modules/ProjectManagerWindow.js';

describe('Project Manager multi-select and file management UX', () => {
  let manager;
  let project;
  let api;

  beforeEach(() => {
    vi.stubGlobal('ProjectUtils', ProjectUtils);
    api = {
      saveFile: vi.fn(),
      setActiveProject: vi.fn().mockResolvedValue(true),
      deletePhysicalFile: vi.fn().mockResolvedValue({ success: true }),
      trashPhysicalFile: vi.fn().mockResolvedValue({ success: true }),
      showItemInFolder: vi.fn().mockResolvedValue({ success: true }),
      openFolderInExplorer: vi.fn().mockResolvedValue({ success: true }),
      openFileInMainWindow: vi.fn().mockResolvedValue({ success: true }),
      createNewMainWindow: vi.fn().mockResolvedValue({ success: true, reused: false }),
      moveFileInProject: vi.fn().mockImplementation(async (currentPath, _projectId, targetFolder) => {
        const fileName = currentPath.split('/').pop();
        const relativePath = targetFolder ? `${targetFolder}/${fileName}` : fileName;
        return {
          success: true,
          newPath: `/proj/${relativePath}`,
          relativePath,
          fileName,
          moved: true,
        };
      }),
      renameFileInProject: vi.fn().mockImplementation(async (currentPath, newFileName) => {
        const parts = currentPath.split('/');
        parts[parts.length - 1] = newFileName;
        return {
          success: true,
          oldPath: currentPath,
          newPath: parts.join('/'),
        };
      }),
    };
    vi.stubGlobal('electronAPI', api);
    vi.stubGlobal('NotificationService', { confirmAction: vi.fn().mockResolvedValue(true) });
    vi.spyOn(window.ProjectManagerWindow.prototype, 'initialize').mockResolvedValue();

    const html = fs.readFileSync('src/project-manager.html', 'utf8');
    const page = new DOMParser().parseFromString(html, 'text/html');
    page.querySelectorAll('script').forEach(script => script.remove());
    document.body.replaceChildren(...page.body.children);

    manager = new window.ProjectManagerWindow();
    project = ProjectUtils.normalizeProject({
      id: 'proj-1',
      name: 'Genomics Study',
      dataFolderPath: '/proj',
      projectFilePath: '/proj/Project.GAI',
      folders: [
        { name: 'Genomes', path: ['genomes'] },
        { name: 'Archive', path: ['genomes', 'archive'], custom: true },
        { name: 'Annotations', path: ['annotations'] },
        { name: 'Variants', path: ['variants'] },
      ],
      files: [
        {
          id: 'f1',
          name: 'alpha.fasta',
          path: 'genomes/alpha.fasta',
          absolutePath: '/proj/genomes/alpha.fasta',
          locationKind: 'internal',
          folder: ['genomes'],
          size: 1000,
          modified: '2026-01-01T00:00:00Z',
        },
        {
          id: 'f2',
          name: 'beta.gbk',
          path: 'genomes/beta.gbk',
          absolutePath: '/proj/genomes/beta.gbk',
          locationKind: 'internal',
          folder: ['genomes'],
          size: 3000,
          modified: '2026-03-01T00:00:00Z',
        },
        {
          id: 'f3',
          name: 'gamma.gff3',
          path: '/external/gamma.gff3',
          absolutePath: '/external/gamma.gff3',
          locationKind: 'external',
          folder: ['genomes'],
          size: 500,
          modified: '2026-02-01T00:00:00Z',
        },
        {
          id: 'f4',
          name: 'delta.vcf',
          path: 'variants/delta.vcf',
          absolutePath: '/proj/variants/delta.vcf',
          locationKind: 'internal',
          folder: ['variants'],
          size: 2000,
          modified: '2026-04-01T00:00:00Z',
          fileExists: false,
        },
      ],
    });
    manager.projects.set(project.id, project);
    manager.currentProject = project;
    manager.currentPath = ['genomes'];
    manager.expandedProjects.add(project.id);
    manager.expandedFolders.add('genomes');
    manager.saveProjectAndAutoUpdateFile = vi.fn().mockResolvedValue(true);
    manager.saveProjects = vi.fn().mockResolvedValue(true);
    manager.showNotification = vi.fn();
    manager.updateSaveButtonState = vi.fn();
    manager.renderProjectTree();
    manager.renderProjectContent();
  });

  afterEach(() => {
    document.body.replaceChildren();
    document.body.className = '';
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const makeDragEvent = (target, transfer = null, trusted = true) => ({
    target,
    isTrusted: trusted,
    dataTransfer: transfer || {
      types: [],
      files: [],
      values: new Map(),
      setDragImage: vi.fn(),
      setData(type, value) {
        this.types.push(type);
        this.values.set(type, value);
      },
      getData(type) {
        return this.values.get(type);
      },
    },
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  });

  it('supports checkbox toggling, Shift+Click range selection, multi-select mode, invert, and action bar state', () => {
    const bar = document.getElementById('selectionActionBar');
    const masterCheck = document.getElementById('selectAllCheckbox');
    expect(bar.hidden).toBe(true);

    // Click f1 -> single selection
    manager.selectFile('f1', false, false);
    expect([...manager.selectedFiles]).toEqual(['f1']);
    expect(bar.hidden).toBe(false);
    expect(masterCheck.checked).toBe(false);
    expect(masterCheck.indeterminate).toBe(true);
    expect(document.getElementById('selectionBarSummary').textContent).toContain('1 selected');

    // Shift+Click f3 -> selects f1, f2, f3 (ordered by name: alpha, beta, gamma)
    manager.selectFile('f3', false, true);
    expect([...manager.selectedFiles].sort()).toEqual(['f1', 'f2', 'f3']);
    expect(masterCheck.checked).toBe(true);
    expect(masterCheck.indeterminate).toBe(false);
    expect(document.getElementById('selectionBarSummary').textContent).toContain('3 selected');

    // Checkbox toggle unchecks f2 without clearing f1 and f3
    manager.toggleFileSelection('f2');
    expect([...manager.selectedFiles].sort()).toEqual(['f1', 'f3']);
    expect(document.querySelector('#fileGrid [data-file-id="f2"] .file-select-checkbox').checked).toBe(false);
    expect(document.querySelector('#fileGrid [data-file-id="f1"] .file-select-checkbox').checked).toBe(true);

    // Invert selection -> only f2 selected
    manager.invertSelection();
    expect([...manager.selectedFiles]).toEqual(['f2']);

    // Multi-select mode lets plain clicks toggle without holding Ctrl/Cmd
    manager.toggleMultiSelectMode(true);
    expect(document.body.classList.contains('multi-select-mode')).toBe(true);
    manager.selectFile('f3', false, false);
    expect([...manager.selectedFiles].sort()).toEqual(['f2', 'f3']);

    // Exit selection mode clears both selection and multi-select mode
    manager.exitSelectionMode();
    expect(manager.selectedFiles.size).toBe(0);
    expect(manager.multiSelectMode).toBe(false);
    expect(bar.hidden).toBe(true);
  });

  it('shows inline subfolders alongside files in Grid, List, and Details views and lets multi-selected files drop onto them', async () => {
    // Grid view shows Archive subfolder card alongside the 3 files
    const gridFolder = document.querySelector('#fileGrid .subfolder-card[data-project-folder-drop]');
    expect(gridFolder).not.toBeNull();
    expect(gridFolder.textContent).toContain('Archive');

    // List view shows subfolder row
    manager.setViewMode('list');
    expect(document.querySelector('#fileList .subfolder-list-item[data-project-folder-drop]')).not.toBeNull();

    // Details view shows master checkbox, sortable columns, and subfolder row
    manager.setViewMode('details');
    expect(document.getElementById('detailsSelectAllCheckbox')).not.toBeNull();
    expect(document.querySelector('#fileDetails .subfolder-details-row[data-project-folder-drop]')).not.toBeNull();

    // Switch back to grid, multi-select f1 & f3, and drag-drop onto the inline Archive subfolder card
    manager.setViewMode('grid');
    manager.selectFile('f1', false, false);
    manager.selectFile('f3', true, false);

    const zone = document.querySelector('.main-container');
    const sourceCard = document.querySelector('#fileGrid [data-file-id="f1"]');
    const targetSubfolder = document.querySelector('#fileGrid .subfolder-card[data-project-folder-drop]');
    const start = makeDragEvent(sourceCard);

    manager.startCatalogFileDrag(start, zone);
    expect(sourceCard.classList.contains('dragging')).toBe(true);
    expect(document.querySelector('#fileGrid [data-file-id="f3"]').classList.contains('dragging')).toBe(true);
    expect(start.dataTransfer.setDragImage).toHaveBeenCalledOnce();

    const drop = makeDragEvent(targetSubfolder, start.dataTransfer);
    manager.updateCatalogDropHighlight(drop, zone);
    expect(targetSubfolder.classList.contains('catalog-drop-target')).toBe(true);

    expect(await manager.finishCatalogFileDrag(drop, zone)).toBe(true);
    expect(project.files.find(f => f.id === 'f1').folder).toEqual(['genomes', 'archive']);
    expect(project.files.find(f => f.id === 'f3').folder).toEqual(['genomes', 'archive']);
    expect(project.files.find(f => f.id === 'f2').folder).toEqual(['genomes']);
    // Internal f1 moved physically on disk; external f3 updated catalog-only
    expect(api.moveFileInProject).toHaveBeenCalledOnce();
    expect(api.moveFileInProject).toHaveBeenCalledWith('/proj/genomes/alpha.fasta', 'proj-1', 'genomes/archive');
    // Moved files were pruned from selection since they left currentPath
    expect(manager.selectedFiles.size).toBe(0);
    expect(document.querySelectorAll('.dragging')).toHaveLength(0);
  });

  it('deletes multi-selected files safely via the Delete Files modal (catalog-only vs Trash)', async () => {
    // Select internal f1, internal f2, external f3
    manager.selectFile('f1', false, false);
    manager.selectFile('f2', true, false);
    manager.selectFile('f3', true, false);

    manager.deleteSelectedFiles();
    const modal = document.getElementById('deleteFilesModal');
    expect(modal.style.display).toBe('block');
    expect(document.getElementById('deleteFilesDiskOptionGroup').hidden).toBe(false);
    expect(document.getElementById('deleteFilesPreviewList').textContent).toContain('alpha.fasta');
    expect(document.getElementById('deleteFilesPreviewList').textContent).toContain('gamma.gff3');

    // Choose disk/trash mode and confirm
    modal.querySelector('input[value="disk"]').checked = true;
    expect(await manager.confirmDeleteFilesFromModal()).toBe(true);

    // Only internal project files f1 & f2 moved to trash; external f3 untouched on disk
    expect(api.trashPhysicalFile).toHaveBeenCalledTimes(2);
    expect(api.trashPhysicalFile).toHaveBeenCalledWith('/proj/genomes/alpha.fasta');
    expect(api.trashPhysicalFile).toHaveBeenCalledWith('/proj/genomes/beta.gbk');
    expect(api.deletePhysicalFile).not.toHaveBeenCalled();
    expect(project.files.map(f => f.id)).toEqual(['f4']);
    expect(manager.selectedFiles.size).toBe(0);
  });

  it('keeps files in catalog when Trash fails for one file in a batch delete', async () => {
    api.trashPhysicalFile
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: false, error: 'File in use' });

    manager.selectFile('f1', false, false);
    manager.selectFile('f2', true, false);
    manager.deleteSelectedFiles();
    document.querySelector('#deleteFilesModal input[value="disk"]').checked = true;

    await manager.confirmDeleteFilesFromModal();
    expect(project.files.some(f => f.id === 'f1')).toBe(false);
    expect(project.files.some(f => f.id === 'f2')).toBe(true);
    expect(manager.showNotification).toHaveBeenCalledWith(expect.stringContaining('File in use'), 'warning');
  });

  it('supports interactive Batch Move modal including inline new folder creation', async () => {
    manager.selectFile('f1', false, false);
    manager.selectFile('f2', true, false);

    await manager.showBatchMoveDialog();
    const modal = document.getElementById('batchMoveModal');
    expect(modal.style.display).toBe('block');

    manager.selectBatchMoveFolder(['annotations']);
    document.getElementById('batchMoveNewFolderName').value = 'Curated';
    await manager.createFolderInMoveModal();
    expect(manager.batchMoveTargetPath).toEqual(['annotations', 'curated']);

    expect(await manager.confirmBatchMoveFromModal()).toBe(true);
    expect(project.files.find(f => f.id === 'f1').folder).toEqual(['annotations', 'curated']);
    expect(project.files.find(f => f.id === 'f2').folder).toEqual(['annotations', 'curated']);
    expect(api.moveFileInProject).toHaveBeenCalledTimes(2);
  });

  it('supports interactive Batch Rename modal with pattern padding, find/replace, prefix/suffix, validation, and disk rename', async () => {
    manager.selectFile('f1', false, false);
    manager.selectFile('f2', true, false);
    await manager.showBatchRenameDialog();

    // Pattern mode with zero-padded {n:3}
    document.getElementById('batchRenamePatternInput').value = 'seq_{n:3}';
    manager.updateBatchRenamePreview();
    expect(document.getElementById('batchRenamePreview').textContent).toContain('seq_001.fasta');
    expect(document.getElementById('batchRenamePreview').textContent).toContain('seq_002.gbk');
    expect(document.getElementById('confirmBatchRenameBtn').disabled).toBe(false);

    // Duplicate collision disables Apply button
    document.getElementById('batchRenamePatternInput').value = 'same.fa';
    manager.updateBatchRenamePreview();
    expect(document.getElementById('confirmBatchRenameBtn').disabled).toBe(true);

    // Prefix / Suffix mode + disk rename
    manager.setBatchRenameMode('affix');
    document.getElementById('batchRenamePrefixInput').value = 'v2_';
    document.getElementById('batchRenameSuffixInput').value = '_clean';
    manager.updateBatchRenamePreview();
    expect(document.getElementById('batchRenamePreview').textContent).toContain('v2_alpha_clean.fasta');
    document.getElementById('batchRenameOnDiskCheckbox').checked = true;

    await manager.confirmBatchRenameFromModal();
    expect(api.renameFileInProject).toHaveBeenCalledWith('/proj/genomes/alpha.fasta', 'v2_alpha_clean.fasta');
    expect(api.renameFileInProject).toHaveBeenCalledWith('/proj/genomes/beta.gbk', 'v2_beta_clean.gbk');
    expect(project.files.find(f => f.id === 'f1').name).toBe('v2_alpha_clean.fasta');
    expect(project.files.find(f => f.id === 'f1').path).toBe('genomes/v2_alpha_clean.fasta');
  });

  it('filters by file type, searches across all folders with folder badges, and toggles sort direction', () => {
    // Filter to genomes (FASTA/GenBank): excludes gamma.gff3
    manager.setFileTypeFilter('genomes');
    expect([...document.querySelectorAll('#fileGrid [data-file-id]')].map(el => el.dataset.fileId)).toEqual([
      'f1',
      'f2',
    ]);

    // Enable cross-folder search + Missing Files filter -> finds delta.vcf in variants folder
    manager.toggleSearchAllFolders(true);
    manager.setFileTypeFilter('missing');
    const cards = [...document.querySelectorAll('#fileGrid [data-file-id]')];
    expect(cards.map(el => el.dataset.fileId)).toEqual(['f4']);
    expect(cards[0].querySelector('.file-folder-badge').textContent).toContain('variants');

    // Reset filter and sort descending by size in Details View
    manager.toggleSearchAllFolders(false);
    manager.setFileTypeFilter('all');
    manager.setViewMode('details');
    manager.sortByColumn('size'); // default desc for size: f2 (3000), f1 (1000), f3 (500)
    expect([...document.querySelectorAll('#fileDetails tbody tr[data-file-id]')].map(el => el.dataset.fileId)).toEqual([
      'f2',
      'f1',
      'f3',
    ]);
    manager.sortByColumn('size'); // click again flips to asc: f3, f1, f2
    expect([...document.querySelectorAll('#fileDetails tbody tr[data-file-id]')].map(el => el.dataset.fileId)).toEqual([
      'f3',
      'f1',
      'f2',
    ]);
  });

  it('adapts file context menu for multi-selection, reveals files, and moves cut files on disk when pasting', async () => {
    manager.selectFile('f1', false, false);
    manager.selectFile('f2', true, false);

    // Right-clicking an already-selected item preserves multi-selection and hides single-only items
    manager.showFileContextMenu({ preventDefault: vi.fn(), clientX: 20, clientY: 20 }, 'f1');
    expect(manager.selectedFiles.size).toBe(2);
    expect(document.getElementById('fileContextMenuHeader').hidden).toBe(false);
    expect(document.getElementById('fileContextPreviewItem').hidden).toBe(true);
    expect(document.getElementById('fileContextRevealItem').hidden).toBe(true);
    expect(document.querySelector('#fileContextDeleteItem span').textContent).toContain('2');

    // Right-clicking an unselected item switches to single selection and shows single-only items
    manager.showFileContextMenu({ preventDefault: vi.fn(), clientX: 20, clientY: 20 }, 'f3');
    expect([...manager.selectedFiles]).toEqual(['f3']);
    expect(document.getElementById('fileContextMenuHeader').hidden).toBe(true);
    expect(document.getElementById('fileContextPreviewItem').hidden).toBe(false);
    expect(document.getElementById('fileContextRevealItem').hidden).toBe(false);

    // Reveal in File Manager calls showItemInFolder
    await manager.revealFileInExplorer('f3');
    expect(api.showItemInFolder).toHaveBeenCalledWith('/external/gamma.gff3');

    // Cut f1 -> marks .cut-pending and shows Paste button -> Paste into annotations folder moves on disk
    manager.selectFile('f1', false, false);
    manager.cutSelectedFiles();
    expect(document.querySelector('#fileGrid [data-file-id="f1"]').classList.contains('cut-pending')).toBe(true);
    expect(document.getElementById('toolbarPasteBtn').hidden).toBe(false);

    manager.currentContextFolderPath = ['annotations'];
    await manager.pasteIntoContextFolder();
    expect(api.moveFileInProject).toHaveBeenCalledWith('/proj/genomes/alpha.fasta', 'proj-1', 'annotations');
    expect(project.files.find(f => f.id === 'f1').folder).toEqual(['annotations']);
    expect(document.getElementById('toolbarPasteBtn').hidden).toBe(true);
  });

  it('supports marquee rubber-band selection on empty background', () => {
    manager.setupMarqueeSelection();
    const container = document.getElementById('fileViewContainer');
    const card1 = document.querySelector('#fileGrid [data-file-id="f1"]');
    const card2 = document.querySelector('#fileGrid [data-file-id="f2"]');
    const card3 = document.querySelector('#fileGrid [data-file-id="f3"]');
    card1.getBoundingClientRect = () => ({ left: 10, top: 10, right: 110, bottom: 110, width: 100, height: 100 });
    card2.getBoundingClientRect = () => ({ left: 120, top: 10, right: 220, bottom: 110, width: 100, height: 100 });
    card3.getBoundingClientRect = () => ({ left: 300, top: 200, right: 400, bottom: 300, width: 100, height: 100 });

    container.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 5, clientY: 5 }));
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 150, clientY: 80 }));
    expect(document.querySelector('.marquee-selection-box')).not.toBeNull();
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 150, clientY: 80 }));

    expect(document.querySelector('.marquee-selection-box')).toBeNull();
    expect([...manager.selectedFiles].sort()).toEqual(['f1', 'f2']);

    // Plain click on empty background clears selection
    container.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 5, clientY: 5 }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 5, clientY: 5 }));
    expect(manager.selectedFiles.size).toBe(0);
  });

  it('places the selection action bar below the file view container so file positions never shift downward', () => {
    const pane = document.querySelector('.content-body > .file-view-pane');
    expect(pane).not.toBeNull();
    const fileView = pane.querySelector('#fileViewContainer');
    const bar = pane.querySelector('#selectionActionBar');
    expect(fileView).not.toBeNull();
    expect(bar).not.toBeNull();
    // Selection action bar must appear after #fileViewContainer in DOM order
    expect(fileView.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('supports draggable, keyboard-accessible, and persistent Details Panel left splitter', () => {
    localStorage.removeItem('projectManager_detailsPanelWidth');
    const detailsPanel = document.getElementById('detailsPanel');
    const splitter = document.getElementById('detailsSplitter');
    const contentBody = document.querySelector('.content-body');
    Object.defineProperty(contentBody, 'clientWidth', { configurable: true, value: 1000 });

    expect(detailsPanel.hidden).toBe(true);
    expect(splitter.hidden).toBe(true);

    // Opening Details Panel reveals both panel and splitter
    manager.toggleDetailsPanel();
    expect(detailsPanel.hidden).toBe(false);
    expect(splitter.hidden).toBe(false);

    // Drag left by 100px from 300px -> widens to 400px
    Object.defineProperty(detailsPanel, 'offsetWidth', { configurable: true, value: 300 });
    splitter.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 700 }));
    expect(splitter.classList.contains('active')).toBe(true);
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 600 }));
    expect(detailsPanel.style.width).toBe('400px');

    Object.defineProperty(detailsPanel, 'offsetWidth', { configurable: true, value: 400 });
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(splitter.classList.contains('active')).toBe(false);
    expect(localStorage.getItem('projectManager_detailsPanelWidth')).toBe('400px');

    // Drag right past minimum clamps at 240px
    splitter.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 600 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 900 }));
    expect(detailsPanel.style.width).toBe('240px');
    Object.defineProperty(detailsPanel, 'offsetWidth', { configurable: true, value: 240 });
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(localStorage.getItem('projectManager_detailsPanelWidth')).toBe('240px');

    // Keyboard ArrowLeft widens by 16px, ArrowRight narrows by 16px, Home resets
    splitter.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }));
    expect(detailsPanel.style.width).toBe('256px');
    Object.defineProperty(detailsPanel, 'offsetWidth', { configurable: true, value: 256 });
    splitter.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    expect(detailsPanel.style.width).toBe('240px');

    // Double-click resets custom width and clears persistence
    splitter.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(detailsPanel.style.width).toBe('');
    expect(localStorage.getItem('projectManager_detailsPanelWidth')).toBeNull();

    // Closing Details Panel hides the splitter again
    manager.toggleDetailsPanel();
    expect(detailsPanel.hidden).toBe(true);
    expect(splitter.hidden).toBe(true);
  });

  it('renders rich Selection Info, proportional statistics, collapsible sections, and filterable Research Timeline', async () => {
    localStorage.removeItem('projectManager_detailsCollapsedSections');
    api.listProjectRevisions = vi.fn().mockResolvedValue({
      revisions: [{ version: 3, name: 'Genomics Study', fileCount: 4, lastModified: '2026-04-01T10:00:00Z' }],
    });
    api.getProjectHistory = vi.fn().mockResolvedValue({
      linked: [{ kind: 'session', record_id: 'chat-42', updatedAt: '2026-04-02T10:00:00Z' }],
    });
    api.listLongTermMemories = vi.fn().mockImplementation(async ({ domain }) => ({
      success: true,
      memories:
        domain === 'knowledge'
          ? [{ id: 'kb-1', entryType: 'finding', title: 'dapA clone result', summary: 'Verified insert.' }]
          : [{ id: 'mem-1', category: 'fact', content: 'Use PBR322 backbone' }],
    }));
    api.openKnowledgeBaseManager = vi.fn();

    manager.toggleDetailsPanel();
    // Single-file rich metadata card
    manager.selectFile('f1', false, false);
    const selectionInfo = document.getElementById('selectionInfo');
    expect(selectionInfo.querySelector('.details-file-card')).not.toBeNull();
    expect(selectionInfo.textContent).toContain('alpha.fasta');
    expect(selectionInfo.textContent).toContain('Project file');
    expect(document.getElementById('selectionCountBadge').textContent).toBe('1');
    expect(document.getElementById('detailsClearSelectionBtn').disabled).toBe(false);

    // Multi-file summary card with breakdown chips and file preview
    manager.selectFile('f2', true, false);
    manager.selectFile('f3', true, false);
    expect(selectionInfo.querySelector('.details-multi-card')).not.toBeNull();
    expect(selectionInfo.textContent).toContain('3 files selected');
    expect(selectionInfo.querySelectorAll('.details-multi-preview li')).toHaveLength(3);

    // Proportional distribution bars in Project Statistics
    const distRows = document.querySelectorAll('#fileTypeDistribution .details-dist-row');
    expect(distRows.length).toBeGreaterThan(0);
    expect(distRows[0].querySelector('.details-dist-fill')).not.toBeNull();

    // Collapsible sections persist to localStorage
    manager.toggleDetailsSection('statistics');
    const statsSection = document.querySelector('.details-section[data-section-id="statistics"]');
    expect(statsSection.classList.contains('collapsed')).toBe(true);
    expect(statsSection.querySelector('.details-section-toggle').getAttribute('aria-expanded')).toBe('false');
    expect(JSON.parse(localStorage.getItem('projectManager_detailsCollapsedSections'))).toContain('statistics');
    manager.toggleDetailsSection('statistics');
    expect(statsSection.classList.contains('collapsed')).toBe(false);

    // Filterable Research Timeline + styled Knowledge cards
    await manager.renderProjectTimeline(project.id);
    const filterBar = document.getElementById('projectTimelineFilters');
    expect(filterBar.hidden).toBe(false);
    expect(document.getElementById('projectTimelineCount').textContent).toBe('4');
    expect(document.querySelectorAll('#projectTimelineList .details-timeline-item')).toHaveLength(4);

    manager.setTimelineFilter('revision');
    const revItems = document.querySelectorAll('#projectTimelineList .details-timeline-item');
    expect(revItems).toHaveLength(1);
    expect(revItems[0].textContent).toContain('[Revision]');

    manager.setTimelineFilter('all');
    expect(document.querySelectorAll('#projectTimelineList .details-timeline-item')).toHaveLength(4);

    await manager.renderProjectKnowledgeList(project.id, '');
    const kbCards = document.querySelectorAll('#projectKnowledgeList .details-kb-card');
    expect(kbCards).toHaveLength(1);
    expect(document.getElementById('projectKnowledgeCount').textContent).toBe('1');
    kbCards[0].click();
    expect(api.openKnowledgeBaseManager).toHaveBeenCalledWith({ projectId: project.id, itemId: 'kb-1' });
  });

  it('renders resizable List View column headers with mouse drag, keyboard resize, double-click reset, and persistence', () => {
    localStorage.removeItem('projectManager_listColumnWidths');
    manager.listColumnWidths = {};
    manager.setViewMode('list');

    const fileList = document.getElementById('fileList');
    const header = fileList.querySelector('.file-list-header');
    expect(header).not.toBeNull();
    expect(header.querySelectorAll('.list-col-resizer[data-resize-col]')).toHaveLength(5);

    // Master checkbox syncs with selection state
    const listCheckAll = document.getElementById('listSelectAllCheckbox');
    expect(listCheckAll).not.toBeNull();
    expect(listCheckAll.checked).toBe(false);
    manager.selectFile('f1', false, false);
    expect(listCheckAll.indeterminate).toBe(true);
    manager.toggleSelectAllVisible(true);
    expect(listCheckAll.checked).toBe(true);
    expect(listCheckAll.indeterminate).toBe(false);

    // Dragging the Size column resizer updates CSS variable and persists to localStorage
    const sizeCell = header.querySelector('.file-list-header-cell[data-list-col="size"]');
    const sizeResizer = sizeCell.querySelector('.list-col-resizer[data-resize-col="size"]');
    vi.spyOn(sizeCell, 'getBoundingClientRect').mockReturnValue({
      width: 84,
      height: 32,
      left: 300,
      top: 0,
      right: 384,
      bottom: 32,
    });

    const sortSpy = vi.spyOn(manager, 'sortByColumn');
    sizeResizer.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 384 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 434 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 434 }));

    expect(fileList.style.getPropertyValue('--list-col-size')).toBe('134px');
    expect(sizeResizer.getAttribute('aria-valuenow')).toBe('134');
    expect(JSON.parse(localStorage.getItem('projectManager_listColumnWidths'))).toEqual({ size: 134 });
    // Post-drag click does not accidentally trigger sort
    manager.handleListHeaderSort('size');
    expect(sortSpy).not.toHaveBeenCalled();

    // Dragging Name column switches it from minmax(160px, 1fr) to explicit pixels and clamps to bounds
    const nameCell = header.querySelector('.file-list-header-cell[data-list-col="name"]');
    const nameResizer = nameCell.querySelector('.list-col-resizer[data-resize-col="name"]');
    vi.spyOn(nameCell, 'getBoundingClientRect').mockReturnValue({
      width: 240,
      height: 32,
      left: 60,
      top: 0,
      right: 300,
      bottom: 32,
    });
    nameResizer.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 380 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 380 }));
    expect(fileList.style.getPropertyValue('--list-col-name')).toBe('320px');

    // Keyboard ArrowRight / ArrowLeft / Shift+ArrowRight adjust column width
    const modifiedResizer = header.querySelector('.list-col-resizer[data-resize-col="modified"]');
    modifiedResizer.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    expect(fileList.style.getPropertyValue('--list-col-modified')).toBe('112px');
    modifiedResizer.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight', shiftKey: true }));
    expect(fileList.style.getPropertyValue('--list-col-modified')).toBe('136px');
    modifiedResizer.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }));
    expect(fileList.style.getPropertyValue('--list-col-modified')).toBe('124px');

    // New instance restores persisted widths from localStorage
    const restored = new window.ProjectManagerWindow();
    expect(restored.listColumnWidths).toEqual({ size: 134, name: 320, modified: 124 });

    // Double-click and Home key reset individual columns back to defaults
    nameResizer.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(fileList.style.getPropertyValue('--list-col-name')).toBe('minmax(160px, 1fr)');
    modifiedResizer.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Home' }));
    expect(fileList.style.getPropertyValue('--list-col-modified')).toBe('100px');
    sizeResizer.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(fileList.style.getPropertyValue('--list-col-size')).toBe('84px');
    expect(localStorage.getItem('projectManager_listColumnWidths')).toBeNull();
  });

  it('supports resizable Details View table columns with drag, keyboard, reset, and persistence', () => {
    localStorage.removeItem('projectManager_detailsColumnWidths');
    manager.detailsColumnWidths = {};
    manager.setViewMode('details');

    const fileDetails = document.getElementById('fileDetails');
    const table = fileDetails.querySelector('.file-details-table');
    expect(table).not.toBeNull();
    expect(table.querySelectorAll('.details-col-resizer[data-resize-col]')).toHaveLength(6);
    expect(table.style.width).toBe('100%');

    // Drag Type column resizer wider and verify persistence + sort click suppression
    const typeTh = table.querySelector('th[data-details-col="type"]');
    const typeResizer = typeTh.querySelector('.details-col-resizer[data-resize-col="type"]');
    const typeCol = table.querySelector('col[data-details-col="type"]');
    vi.spyOn(typeTh, 'getBoundingClientRect').mockReturnValue({
      width: 82,
      height: 32,
      left: 300,
      top: 0,
      right: 382,
      bottom: 32,
    });

    const sortSpy = vi.spyOn(manager, 'sortByColumn');
    typeResizer.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 382 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 442 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 442 }));

    expect(typeCol.style.width).toBe('142px');
    expect(typeResizer.getAttribute('aria-valuenow')).toBe('142');
    expect(JSON.parse(localStorage.getItem('projectManager_detailsColumnWidths'))).toEqual({ type: 142 });
    manager.handleDetailsHeaderSort('type');
    expect(sortSpy).not.toHaveBeenCalled();

    // Drag Name column switches table to explicit pixel width
    const nameTh = table.querySelector('th[data-details-col="name"]');
    const nameResizer = nameTh.querySelector('.details-col-resizer[data-resize-col="name"]');
    const nameCol = table.querySelector('col[data-details-col="name"]');
    vi.spyOn(nameTh, 'getBoundingClientRect').mockReturnValue({
      width: 260,
      height: 32,
      left: 100,
      top: 0,
      right: 360,
      bottom: 32,
    });
    nameResizer.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 360 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 460 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 460 }));
    expect(nameCol.style.width).toBe('360px');
    expect(table.style.width).not.toBe('100%');

    // Keyboard resize on Size column
    const sizeResizer = table.querySelector('.details-col-resizer[data-resize-col="size"]');
    const sizeCol = table.querySelector('col[data-details-col="size"]');
    sizeResizer.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    expect(sizeCol.style.width).toBe('94px');
    sizeResizer.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight', shiftKey: true }));
    expect(sizeCol.style.width).toBe('118px');
    sizeResizer.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }));
    expect(sizeCol.style.width).toBe('106px');

    // Restores persisted Details column widths in a new instance
    const restored = new window.ProjectManagerWindow();
    expect(restored.detailsColumnWidths).toEqual({ type: 142, name: 360, size: 106 });

    // Double-click and Home reset columns back to defaults and clean up localStorage
    nameResizer.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(nameCol.style.width).toBe('');
    expect(table.style.width).toBe('100%');
    sizeResizer.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Home' }));
    expect(sizeCol.style.width).toBe('82px');
    typeResizer.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(typeCol.style.width).toBe('82px');
    expect(localStorage.getItem('projectManager_detailsColumnWidths')).toBeNull();
  });

  it('renders distinct professional icons and labels for bioinformatics and document file types', () => {
    expect(ProjectUtils.getFileIconMeta({ name: 'ecoli.fasta', folder: ['genomes'] })).toMatchObject({
      type: 'fasta',
      iconClass: 'fa-solid fa-dna',
      label: 'FA',
      missing: false,
    });
    expect(ProjectUtils.getFileIconMeta({ name: 'pBR322.gbk', folder: ['plasmids'] })).toMatchObject({
      type: 'genbank',
      iconClass: 'fa-solid fa-circle-notch',
      label: 'GB',
      title: 'Plasmid Construct',
    });
    expect(ProjectUtils.getFileIconMeta({ name: 'genes.gff3' })).toMatchObject({
      iconClass: 'fa-solid fa-tags',
      label: 'GFF',
    });
    expect(ProjectUtils.getFileIconMeta({ name: 'calls.vcf' })).toMatchObject({
      iconClass: 'fa-solid fa-code-branch',
      label: 'VCF',
    });
    expect(ProjectUtils.getFileIconMeta({ name: 'reads.fastq' })).toMatchObject({
      iconClass: 'fa-solid fa-wave-square',
      label: 'FQ',
    });
    expect(ProjectUtils.getFileIconMeta({ name: 'notes.md' })).toMatchObject({
      iconClass: 'fa-regular fa-file-lines',
      label: 'MD',
    });
    expect(ProjectUtils.getFileIconMeta({ name: 'missing.vcf', fileExists: false })).toMatchObject({
      iconClass: 'fa-solid fa-triangle-exclamation',
      label: '!',
      missing: true,
    });

    manager.setViewMode('details');
    const badges = document.querySelectorAll('#fileDetails .file-icon-small');
    expect(badges.length).toBeGreaterThan(0);
    expect(badges[0].querySelector('i.fa-dna')).not.toBeNull();
    expect(badges[0].querySelector('.file-badge-label').textContent).toBe('FA');
  });
});
