import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import ProjectResources from '../../src/renderer/modules/ProjectResources.js';
import ProjectRegistries from '../../src/renderer/modules/ProjectRegistries.js';
import ProjectExperiments from '../../src/renderer/modules/ProjectExperiments.js';
import ProjectUtils from '../../src/renderer/modules/ProjectUtils.js';
import ProjectProtocolReferences from '../../src/renderer/modules/ProjectProtocolReferences.js';
import ProjectXMLHandler from '../../src/renderer/modules/ProjectXMLHandler.js';
import ProtocolSchema from '../../src/shared/protocol-schema.js';
import '../../src/renderer/modules/ProjectPersistenceService.js';
import '../../src/renderer/modules/ProjectManagerWindow.js';

describe('Project Manager actions', () => {
  let manager;
  let project;
  let api;
  beforeEach(() => {
    vi.stubGlobal('ProjectUtils', ProjectUtils);
    api = {
      saveFile: vi.fn(),
      setActiveProject: vi.fn().mockResolvedValue(true),
      deletePhysicalFile: vi.fn(),
      moveFileInProject: vi.fn().mockImplementation(async (currentPath, _projectId, targetFolder) => {
        const fileName = currentPath.split('/').pop();
        const relativePath = targetFolder ? `${targetFolder}/${fileName}` : fileName;
        return {
          success: true,
          newPath: `/alpha/${relativePath}`,
          relativePath,
          fileName,
          moved: true,
        };
      }),
    };
    vi.stubGlobal('electronAPI', api);
    vi.stubGlobal('NotificationService', { confirmAction: vi.fn().mockResolvedValue(true) });
    vi.spyOn(window.ProjectManagerWindow.prototype, 'initialize').mockResolvedValue();
    manager = new window.ProjectManagerWindow();
    project = ProjectUtils.normalizeProject({
      id: 'a',
      name: 'Alpha',
      dataFolderPath: '/alpha',
      projectFilePath: '/alpha/Project.GAI',
      folders: [
        { name: 'Data', path: ['data'], custom: true },
        { name: 'Child', path: ['data', 'child'], custom: true },
        { name: 'Deep', path: ['data', 'child', 'deep'], custom: true },
        { name: 'Database', path: ['database'] },
      ],
      files: [
        { id: '1', name: 'sample.fa', path: 'data/sample.fa', folder: ['data', 'child', 'deep'], size: 10 },
        { id: '2', name: 'other', path: 'other', folder: ['database'], size: 5 },
      ],
    });
    manager.currentProject = project;
    manager.projects.set('a', project);
    manager.recentProjects = ['a'];
    manager.currentContextFolderPath = ['data'];
    manager.currentPath = ['data', 'child', 'deep'];
    manager.expandedFolders = new Set(['data', 'data/child', 'data/child/deep']);
    manager.selectedFiles.add('1');
    manager.saveProjectAndAutoUpdateFile = vi.fn().mockResolvedValue(true);
    manager.saveProjects = vi.fn().mockResolvedValue(true);
    manager.showNotification = vi.fn();
    manager.updateSaveButtonState = vi.fn();
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('adds missing standard folders to only the explicitly targeted existing project without relocating files', async () => {
    const oldFolders = project.folders.map(folder => ({ ...folder }));
    const oldFiles = structuredClone(project.files);
    const other = ProjectUtils.normalizeProject({ id: 'b', name: 'Beta', files: [], folders: [] });
    manager.projects.set('b', other);
    project.folders.push({ name: 'My Plasmids', path: ['Plasmids'], custom: true });
    manager.currentContextProjectId = 'a';
    const oldTimestamp = project.modified;
    expect(await manager.addMissingStandardFoldersFromUI()).toBe(true);
    expect(project.folders.slice(0, oldFolders.length)).toEqual(oldFolders);
    expect(project.folders.filter(folder => folder.path[0].toLowerCase() === 'plasmids')).toHaveLength(1);
    for (const name of ['alignments', 'metadata', 'documents']) {
      expect(project.folders.some(folder => folder.path[0] === name)).toBe(true);
    }
    expect(project.files).toEqual(oldFiles);
    expect(other.folders).toEqual([]);
    expect(project.history[0].action).toBe('standard-folders-added');
    expect(manager.saveProjectAndAutoUpdateFile).toHaveBeenCalledTimes(1);
    expect(manager.saveProjectAndAutoUpdateFile).toHaveBeenCalledWith(project);
    expect(project.modified).not.toBe(oldTimestamp);
    expect(await manager.addMissingStandardFoldersFromUI()).toBe(false);
    expect(manager.saveProjectAndAutoUpdateFile).toHaveBeenCalledTimes(1);
  });

  it('preserves explicit semantic folders during existing organize-by-type action', async () => {
    project.folders = ProjectUtils.createStandardFolders();
    project.files = [
      { id: 'p', name: 'opaque.txt', folder: ['plasmids', 'notes'], size: 1 },
      { id: 'm', name: 'sample.csv', folder: ['metadata'], size: 3 },
      { id: 'd', name: 'note.txt', folder: ['documents'], size: 2 },
      { id: 'r', name: 'alignment.bam', path: 'existing/alignment.bam', folder: [], size: 5 },
    ];
    const before = structuredClone(project.files.slice(0, 3));
    await manager.autoOrganizeFiles();
    expect(project.files.slice(0, 3)).toEqual(before);
    expect(project.files[3].folder).toEqual(['alignments']);
    expect(project.files[3].path).toBe('existing/alignment.bam');
    expect(manager.smartFileClassification(project.files).plasmids.map(file => file.id)).toEqual(['p']);
    expect(manager.smartFileClassification(project.files).metadata.map(file => file.id)).toEqual(['m']);
    expect(manager.smartFileClassification(project.files).documents.map(file => file.id)).toEqual(['d']);
    expect(manager.smartFileClassification(project.files).alignments.map(file => file.id)).toEqual(['r']);
  });

  describe('Project Manager window', () => {
    beforeEach(() => {
      const html = fs.readFileSync('src/project-manager.html', 'utf8');
      const page = new DOMParser().parseFromString(html, 'text/html');
      page.querySelectorAll('script').forEach(script => script.remove());
      document.body.replaceChildren(...page.body.children);
      manager.expandedProjects.add(project.id);
      manager.renderProjectTree();
      manager.renderProjectContent();
    });

    function setupResources() {
      vi.stubGlobal('ProtocolSchema', ProtocolSchema);
      vi.stubGlobal('ProjectXMLHandler', ProjectXMLHandler);
      manager.registries = new ProjectRegistries(manager);
      manager.experiments = new ProjectExperiments(manager);
      manager.protocolReferences = new ProjectProtocolReferences(manager);
      manager.resources = new ProjectResources(manager);
      manager.renderProjectTree();
      return document.getElementById('resourceContent');
    }

    it('keeps resource navigation separate from disk paths, selections and folder expansion', () => {
      project.primers = [{ id: 'p', name: 'One' }, { id: 'q', name: 'Two' }];
      project.primerPairs = [{ id: 'pair', name: 'Pair', forwardPrimerId: 'p', reversePrimerId: 'q' }];
      project.samples = [{ id: 's', name: 'Sample' }];
      const before = JSON.stringify(project);
      const panel = setupResources();
      const nav = document.querySelector('#projectTree #resourceNavigation');
      document.querySelector('.file-group').open = false;
      nav.querySelector('#projectPrimers').click();
      expect(panel.hidden).toBe(false);
      expect(manager.selectedFiles.size).toBe(0);
      expect(manager.currentPath).toEqual(['data', 'child', 'deep']);
      expect(nav.querySelector('[data-folder-path]')).toBeNull();
      expect(nav.querySelector('#projectPrimersCount').textContent).toBe('2');
      expect(nav.querySelector('#projectLabRegistriesCount').textContent).toBe('1');
      expect(panel.querySelector('aside').textContent).toContain('One');
      const search = panel.querySelector('input[type=search]');
      search.value = 'Two';
      search.oninput();
      expect(panel.querySelector('aside').textContent).toContain('Two');
      nav.querySelector('[aria-controls=primerChildren]').click();
      nav.querySelector('[data-resource=primerPairs]').click();
      expect(panel.querySelector('aside').textContent).toContain('Reverse primerTwo');
      nav.querySelector('[data-resource=samples]').click();
      expect(panel.querySelector('aside').textContent).toContain('Sample');
      expect(document.querySelector('.file-group').open).toBe(false);
      expect(JSON.stringify(project)).toBe(before);
      manager.navigateToFolder(['data']);
      expect(panel.hidden).toBe(true);
      expect(document.getElementById('projectContent').style.display).toBe('flex');
      manager.isCompactMode = true;
      manager.registries.open = vi.fn();
      nav.querySelector('#projectPrimers').click();
      expect(manager.registries.open).toHaveBeenCalledWith('primers');
      expect(panel.hidden).toBe(true);
    });

    it('counts unique experiments and browses archived snapshots without opening the editor', () => {
      const base = { id: 'x', category: 'Group', objective: '', results: '', files: [], protocols: [] };
      project.experimentRecords = [
        { ...base, title: 'Current', version: 2 },
        { ...base, title: 'Old', version: 1 },
      ];
      const panel = setupResources();
      document.querySelector('#projectExperiments').click();
      expect(document.querySelector('#projectExperiments small').textContent).toBe('1');
      expect(panel.querySelector('h3').textContent).toBe('Current');
      const versions = panel.querySelector('aside select');
      versions.value = '1';
      versions.onchange();
      expect(panel.querySelector('h3').textContent).toBe('Old');
      expect(manager.experiments.dialog.open).toBe(false);
      project.protocolReferences = [{ id: 'ref_a', name: '<img>', version: '1', source: 'user', body: 'private' }];
      manager.resources.refresh(project);
      document.querySelector('[data-resource=protocols]').click();
      expect(panel.querySelector('aside').textContent).toContain('<img>');
      expect(panel.querySelector('img')).toBeNull();
      expect(panel.textContent).not.toContain('private');
      manager.selectProject('a', { saveRecent: false });
      expect(panel.hidden).toBe(true);
    });

    it('keeps a missing protocol and replaces an older version only on explicit selection', async () => {
      vi.stubGlobal('ProtocolSchema', ProtocolSchema);
      vi.stubGlobal('ProjectXMLHandler', ProjectXMLHandler);
      const saved = { id: 'record_a', name: 'Record A', version: '1', source: 'user' };
      const missing = { ...saved, id: 'record_b', name: 'Record B' };
      const latest = { ...saved, version: '2' };
      project.protocolReferences = [saved, missing];
      api.getProtocolRegistrySnapshot = vi.fn().mockResolvedValue({
        success: true,
        protocols: [{ ...latest, notes: 'private' }],
      });
      const picker = (manager.protocolReferences = new ProjectProtocolReferences(manager));
      picker.dialog.showModal = () => (picker.dialog.open = true);
      picker.dialog.close = () => (picker.dialog.open = false);
      await picker.open();
      expect(picker.options.querySelectorAll('.unavailable')).toHaveLength(2);
      picker.options.querySelector('input:not(:checked)').click();
      expect(picker.options.querySelectorAll(':checked')).toHaveLength(2);
      expect(project.protocolReferences).toEqual([saved, missing]);
      api.getProtocolRegistrySnapshot.mockResolvedValueOnce({ success: true, protocols: [] });
      await picker.save();
      expect(picker.error.hidden).toBe(false);
      expect(project.protocolReferences).toEqual([saved, missing]);
      expect(manager.saveProjectAndAutoUpdateFile).not.toHaveBeenCalled();
      await picker.save();
      expect(project.protocolReferences).toEqual([latest, missing]);
      expect(manager.saveProjectAndAutoUpdateFile).toHaveBeenCalledWith(project);
      expect(picker.references(project.protocolReferences).size).toBe(2);

      await picker.open();
      picker.options.querySelector('input').click();
      await picker.save();
      expect(project.protocolReferences).toEqual([missing]);

      await picker.open();
      picker.options.querySelector('input').click();
      manager.saveProjectAndAutoUpdateFile.mockResolvedValueOnce(false);
      await picker.save();
      expect(project.protocolReferences).toEqual([missing]);
      expect(picker.error.hidden).toBe(false);
    });

    afterEach(() => {
      document.body.classList.remove('has-project', 'compact-mode');
      localStorage.removeItem('projectManager-detailsPanel');
      localStorage.removeItem('projectManager_compactMode');
      localStorage.removeItem('projectManagerHeaderCollapsed');
      localStorage.removeItem('projectManager_sidebarHidden');
    });

    const drag = (target, transfer = null, trusted = true) => ({
      target,
      isTrusted: trusted,
      dataTransfer: transfer || {
        types: [],
        files: [],
        values: new Map(),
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

    it('physically moves internal project files while updating external references in-place with one save', async () => {
      project.files[0].absolutePath = '/alpha/data/child/deep/sample.fa';
      project.files[0].path = 'data/child/deep/sample.fa';
      project.files[0].locationKind = 'internal';
      project.files[1].absolutePath = '/external/other';
      project.files[1].locationKind = 'external';
      manager.selectedFiles.add('2');
      manager.renderProjectTree();
      manager.renderProjectContent();
      const zone = document.querySelector('.main-container');
      const from = document.querySelector('#projectTree [data-file-id="1"]');
      const to = document.querySelector(`#projectTree [data-folder-path='["data"]'] > .tree-item-content`);
      expect(from.draggable).toBe(true);
      const beforeExternal = structuredClone(project.files[1]);
      const start = drag(from);
      manager.startCatalogFileDrag(start, zone);
      expect(start.dataTransfer.effectAllowed).toBe('move');
      expect(start.dataTransfer.types).toEqual(['application/x-codexomics-project-catalog-drag']);
      expect(start.dataTransfer.getData(start.dataTransfer.types[0])).not.toContain('sample.fa');
      const over = drag(to, start.dataTransfer);
      manager.updateCatalogDropHighlight(over, zone);
      expect(to.classList.contains('catalog-drop-target')).toBe(true);
      expect(start.dataTransfer.dropEffect).toBe('move');
      expect(await manager.finishCatalogFileDrag(over, zone)).toBe(true);
      expect(manager.catalogFileDrag).toBeNull();
      expect(to.classList.contains('catalog-drop-target')).toBe(false);
      // Record count stays identical (updated in-place, never duplicated).
      expect(project.files).toHaveLength(2);
      expect(project.files.map(file => file.folder)).toEqual([['data'], ['data']]);
      // Internal file was physically moved on disk and its paths were updated.
      expect(api.moveFileInProject).toHaveBeenCalledTimes(1);
      expect(api.moveFileInProject).toHaveBeenCalledWith('/alpha/data/child/deep/sample.fa', 'a', 'data');
      expect(project.files[0].path).toBe('data/sample.fa');
      expect(project.files[0].absolutePath).toBe('/alpha/data/sample.fa');
      // External reference kept its original disk path.
      expect({
        ...project.files[1],
        folder: beforeExternal.folder,
        modified: beforeExternal.modified,
      }).toEqual(beforeExternal);
      expect(manager.saveProjectAndAutoUpdateFile).toHaveBeenCalledTimes(1);
      expect(manager.saveProjectAndAutoUpdateFile).toHaveBeenCalledWith(project);
      expect(api.deletePhysicalFile).not.toHaveBeenCalled();
      expect(manager.showNotification).toHaveBeenCalledWith(
        expect.stringContaining('Moved 1 file(s) on disk and updated 1 reference(s)'),
        'success'
      );
    });

    it('leaves catalog unchanged and reports an error when physical move fails', async () => {
      project.files[0].absolutePath = '/alpha/data/child/deep/sample.fa';
      project.files[0].path = 'data/child/deep/sample.fa';
      project.files[0].locationKind = 'internal';
      api.moveFileInProject.mockResolvedValueOnce({ success: false, error: 'Permission denied' });
      const before = structuredClone(project.files);
      const zone = document.querySelector('.main-container');
      const start = drag(document.querySelector('#projectTree [data-file-id="1"]'));
      manager.startCatalogFileDrag(start, zone);
      const to = document.querySelector(`#projectTree [data-folder-path='["data"]'] > .tree-item-content`);
      expect(await manager.finishCatalogFileDrag(drag(to, start.dataTransfer), zone)).toBe(false);
      expect(project.files).toEqual(before);
      expect(manager.saveProjectAndAutoUpdateFile).not.toHaveBeenCalled();
      expect(manager.showNotification).toHaveBeenCalledWith(expect.stringContaining('Permission denied'), 'error');
    });

    it('renders distinctive semantic icons for standard folder types in tree and empty-folder links', () => {
      project.folders = ProjectUtils.createStandardFolders();
      project.folders.push({ name: 'Custom Misc', path: ['custom_misc'], custom: true });
      project.files = [];
      manager.currentPath = [];
      manager.renderProjectTree();
      manager.renderProjectContent();

      const expected = {
        genomes: 'fa-dna',
        plasmids: 'fa-circle-notch',
        annotations: 'fa-tags',
        variants: 'fa-code-branch',
        reads: 'fa-wave-square',
        alignments: 'fa-bars-staggered',
        metadata: 'fa-table-list',
        analysis: 'fa-chart-line',
        documents: 'fa-file-lines',
      };
      for (const [folderKey, iconClass] of Object.entries(expected)) {
        const treeIcon = document.querySelector(
          `#projectTree [data-folder-path='["${folderKey}"]'] .tree-icon .folder-type-icon`
        );
        expect(treeIcon, `Missing tree icon for ${folderKey}`).not.toBeNull();
        expect(treeIcon.classList.contains(iconClass)).toBe(true);
        expect(treeIcon.classList.contains(`folder-type-${folderKey}`)).toBe(true);

        const linkIcon = document.querySelector(
          `#fileGrid .folder-links [data-project-folder-drop='["${folderKey}"]'] .folder-type-icon`
        );
        expect(linkIcon, `Missing folder-link icon for ${folderKey}`).not.toBeNull();
        expect(linkIcon.classList.contains(iconClass)).toBe(true);
      }

      const customIcon = document.querySelector(
        `#projectTree [data-folder-path='["custom_misc"]'] .tree-icon .folder-type-icon`
      );
      expect(customIcon).not.toBeNull();
      expect(customIcon.classList.contains('fa-folder')).toBe(true);
    });

    it('drags only the unselected source record and supports dropping to the root breadcrumb', async () => {
      const zone = document.querySelector('.main-container');
      manager.navigateToFolder(['database']);
      manager.selectedFiles.add('1');
      const from = document.querySelector('#fileGrid [data-file-id="2"]');
      const root = document.querySelector('#contentTitle [data-project-folder-drop="[]"]');
      expect(from.draggable).toBe(true);
      const start = drag(from);
      manager.startCatalogFileDrag(start, zone);
      expect(await manager.finishCatalogFileDrag(drag(root, start.dataTransfer), zone)).toBe(true);
      expect(project.files[0].folder).toEqual(['data', 'child', 'deep']);
      expect(project.files[1].folder).toEqual([]);
      expect(project.files[1].path).toBe('other');
      expect(
        document.querySelector('#projectTree .tree-item.project > .tree-children > [data-file-id="2"]').draggable
      ).toBe(true);
      expect(manager.saveProjectAndAutoUpdateFile).toHaveBeenCalledTimes(1);
    });

    it('rejects forged, stale, cross-project and no-op drops without partial changes', async () => {
      const otherProject = ProjectUtils.normalizeProject({ id: 'b', name: 'Beta', files: [], folders: [] });
      manager.projects.set('b', otherProject);
      manager.renderProjectTree();
      const zone = document.querySelector('.main-container');
      const source = () => document.querySelector('#projectTree [data-file-id="1"]');
      const target = () => document.querySelector(`#projectTree [data-folder-path='["data"]'] > .tree-item-content`);
      const old = structuredClone(project.files);
      let start = drag(source(), null, false);
      manager.startCatalogFileDrag(start, zone);
      expect(manager.catalogFileDrag).toBeNull();

      start = drag(source());
      manager.startCatalogFileDrag(start, zone);
      start.dataTransfer.setData('application/x-codexomics-project-catalog-drag', 'forged');
      expect(await manager.finishCatalogFileDrag(drag(target(), start.dataTransfer), zone)).toBe(false);
      expect(project.files).toEqual(old);

      start = drag(source());
      manager.startCatalogFileDrag(start, zone);
      const otherRow = document.querySelector('[data-project-id="b"] > .tree-item-content');
      expect(await manager.finishCatalogFileDrag(drag(otherRow, start.dataTransfer), zone)).toBe(false);
      expect(project.files).toEqual(old);

      start = drag(source());
      manager.startCatalogFileDrag(start, zone);
      const noOp = document.querySelector(
        `#projectTree [data-folder-path='["data","child","deep"]'] > .tree-item-content`
      );
      expect(await manager.finishCatalogFileDrag(drag(noOp, start.dataTransfer), zone)).toBe(false);
      expect(project.files).toEqual(old);

      manager.selectedFiles.add('2');
      start = drag(source());
      manager.startCatalogFileDrag(start, zone);
      project.files[1] = { ...project.files[1] };
      expect(await manager.finishCatalogFileDrag(drag(target(), start.dataTransfer), zone)).toBe(false);
      expect(project.files).toEqual(old);
      expect(otherProject.files).toEqual([]);
      expect(manager.saveProjectAndAutoUpdateFile).not.toHaveBeenCalled();
    });

    it('keeps external operating-system drop import separate from internal catalog drag data', async () => {
      const zone = document.querySelector('.main-container');
      api.getPathForFile = vi.fn(() => '/external/neutral.txt');
      manager.populateAddFilesModal = vi.fn().mockResolvedValue();
      manager.showModal = vi.fn();
      manager.setupDragAndDrop();
      const fakeDrop = ({ types, files }) => {
        const event = new Event('drop', { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'dataTransfer', { value: { types, files, getData: () => 'forged' } });
        zone.dispatchEvent(event);
      };
      const file = new File(['neutral'], 'neutral.txt');
      fakeDrop({ types: ['application/x-codexomics-project-catalog-drag', 'Files'], files: [file] });
      expect(api.getPathForFile).not.toHaveBeenCalled();
      fakeDrop({ types: ['Files'], files: [file] });
      await vi.waitFor(() => expect(manager.showModal).toHaveBeenCalledWith('addFilesModal'));
      expect(manager.pendingFilesToAdd).toEqual(['/external/neutral.txt']);
      expect(manager.pendingAddProject).toBe(project);
      expect(manager.pendingAddFolder).toEqual(['data', 'child', 'deep']);
      expect(manager.saveProjectAndAutoUpdateFile).not.toHaveBeenCalled();
    });

    it('retains an unsaved move on persistence failure without reporting success', async () => {
      manager.saveProjectAndAutoUpdateFile.mockResolvedValueOnce(false);
      const zone = document.querySelector('.main-container');
      const start = drag(document.querySelector('#projectTree [data-file-id="1"]'));
      manager.startCatalogFileDrag(start, zone);
      const to = document.querySelector(`#projectTree [data-folder-path='["data"]'] > .tree-item-content`);
      expect(await manager.finishCatalogFileDrag(drag(to, start.dataTransfer), zone)).toBe(false);
      expect(project.files[0].folder).toEqual(['data']);
      expect(manager.showNotification).toHaveBeenCalledWith('Move is unsaved. Use Save to retry.', 'warning');
      expect(manager.showNotification.mock.calls.some(([, type]) => type === 'success')).toBe(false);
    });

    it('opens a recent project and navigates through subfolders and breadcrumbs using the display names', () => {
      project.name = 'Alpha <b>Beta</b>';
      manager.closeCurrentProject(false);
      const recent = document.querySelector('#recentList button');
      expect(recent.querySelector('.recent-name').textContent).toBe(project.name);
      expect(recent.querySelector('b')).toBeNull();
      expect(document.getElementById('projectOverview').hidden).toBe(false);
      recent.click();
      expect(manager.currentProject).toBe(project);
      expect(document.getElementById('projectOverview').hidden).toBe(true);
      document.querySelector('#fileGrid .folder-links button').click();
      document.querySelector('#fileGrid .folder-links button').click();
      expect(manager.currentPath).toEqual(['data', 'child']);
      expect(document.querySelector('.folder.active .tree-label').textContent).toBe('Child');
      expect(document.querySelector('#contentTitle span').textContent).toBe('Child');
      document.querySelector('#contentTitle button').click();
      expect(manager.currentPath).toEqual([]);
      expect(document.querySelector('#contentTitle span').textContent).toBe(project.name);
    });

    it('synchronizes details with the selected files and project totals', () => {
      manager.toggleDetailsPanel();
      const selection = document.getElementById('selectionInfo');
      expect(selection.textContent).toContain('sample.fa');
      expect(document.getElementById('totalFilesCount').textContent).toBe('2');
      expect(document.getElementById('totalSizeValue').textContent).toBe('15 B');
      expect(document.getElementById('fileTypeDistribution').textContent).toContain('FASTA');
      manager.selectFile('2', true);
      expect(selection.textContent).toContain('2 files selected');
      expect(selection.textContent).toContain('15 B');
      manager.clearSelection();
      expect(selection.textContent).toBe('No files selected');
      manager.selectAllFiles();
      expect(selection.textContent).toContain('sample.fa');
      manager.navigateToFolder([]);
      expect(selection.textContent).toBe('No files selected');
      manager.toggleDetailsPanel();
      expect(document.getElementById('detailsPanel').hidden).toBe(true);
      expect(document.getElementById('detailsButton').getAttribute('aria-pressed')).toBe('false');
    });

    it('retains selection and missing file warnings across all three file views', () => {
      project.files[0].fileExists = false;
      for (const [view, id] of [
        ['list', 'fileList'],
        ['details', 'fileDetails'],
        ['grid', 'fileGrid'],
      ]) {
        manager.setViewMode(view);
        const root = document.getElementById(id);
        expect(root.style.display).not.toBe('none');
        expect(document.querySelector('.view-mode-btn[aria-pressed="true"]').dataset.mode).toBe(view);
        expect(root.querySelector('.file-deleted.selected .file-action-btn').disabled).toBe(true);
        manager.searchTerm = 'no match';
        manager.renderFiles();
        expect(root.querySelector('.empty-state h3').textContent).toBe('No files found');
        manager.searchTerm = '';
      }
    });

    it('labels format examples before the sample and leaves other file types without sample data', () => {
      manager.createPreviewModal(project.files[0], 'fasta');
      expect(document.querySelector('.preview-content :first-child').textContent).toContain('format example');
      expect(document.querySelector('.preview-content pre').textContent).toContain('>Sequence_1');
      manager.createPreviewModal(project.files[1], 'unknown');
      expect(document.querySelector('.preview-content pre')).toBeNull();
    });

    it('keeps a way to restore the header and shows the tree in simple mode', () => {
      manager.toggleSidebar();
      manager.toggleHeaderCollapse();
      expect(document.querySelector('.sidebar').style.display).not.toBe('none');
      manager.toggleSidebar();
      expect(manager.headerCollapsed).toBe(false);
      manager.toggleCompactMode();
      expect(document.body.classList.contains('compact-mode')).toBe(true);
      expect(document.querySelector('.folder .tree-label').getAttribute('onclick')).toContain('toggleFolderExpansion');
      manager.toggleCompactMode();
      expect(document.querySelector('.folder .tree-label').getAttribute('onclick')).toContain('navigateToFolder');
    });
  });

  it('shows descendants once, only under expanded ancestors, and treats folder icons as text', () => {
    project.folders[3].icon = '<b>text</b>';
    const render = () => {
      document.body.innerHTML = manager.renderFolderTree(project.folders, project.files);
    };
    render();
    expect(document.querySelectorAll('.folder')).toHaveLength(4);
    expect(document.querySelectorAll('[data-file-id="1"]')).toHaveLength(1);
    expect(document.querySelector('b')).toBeNull();
    manager.expandedFolders.delete('data');
    render();
    expect(document.querySelectorAll('.folder')).toHaveLength(2);
    expect(document.body.textContent).not.toContain('Deep');
  });

  it('renames an entire subtree without rewriting physical locations', async () => {
    manager.requestText = async () => 'Results';
    await manager.renameFolder();
    expect(project.folders[2].parent).toEqual(['results', 'child']);
    expect(project.files[0].path).toBe('data/sample.fa');
    expect(project.files[0].folder).toEqual(['results', 'child', 'deep']);
    expect(manager.currentPath).toEqual(project.files[0].folder);
    expect(manager.expandedFolders.has('results/child')).toBe(true);
    expect(manager.saveProjectAndAutoUpdateFile).toHaveBeenCalledWith(project);
  });

  it.each(['Database', '../other', '..', 'a/b'])('rejects conflicting or invalid folder name %s', async name => {
    manager.requestText = async () => name;
    await manager.renameFolder();
    expect(project.folders[0].name).toBe('Data');
    expect(manager.saveProjectAndAutoUpdateFile).not.toHaveBeenCalled();
  });

  it('keeps occupied ancestors during cleanup and removes a subtree by segment', async () => {
    await manager.cleanEmptyFolders();
    expect(project.folders).toHaveLength(4);
    await manager.deleteFolder();
    expect(project.folders.map(item => item.name)).toEqual(['Database']);
    expect(project.files.map(item => item.id)).toEqual(['2']);
    expect(project.metadata.totalSize).toBe(5);
    expect(manager.selectedFiles.size).toBe(0);
    expect(manager.currentPath).toEqual([]);
    expect(api.deletePhysicalFile).not.toHaveBeenCalled();
  });

  it('discards late scan results and resets a cut selection on switch', async () => {
    api.scanProjectFolder = vi.fn().mockResolvedValue({ success: true, newFiles: [{ name: 'late', path: 'late' }] });
    manager.cutSelectedFiles();
    const scan = manager.scanAndAddNewFiles();
    const other = { id: 'b', name: 'Beta', files: [] };
    manager.projects.set('b', other);
    manager.selectProject('b');
    expect(await scan).toBe(false);
    expect(other.files).toEqual([]);
    expect(manager.clipboard).toBeNull();
    expect(manager.selectedFiles.size).toBe(0);
    expect(manager.saveProjectAndAutoUpdateFile).not.toHaveBeenCalled();
  });

  it.each([{ canceled: true }, { success: false, error: 'disk full' }])(
    'keeps projects when archive backup fails or is cancelled (%j)',
    async result => {
      api.saveFile.mockResolvedValue(result);
      await manager.archiveProject();
      expect(manager.projects.get('a')).toBe(project);
      expect(manager.saveProjects).not.toHaveBeenCalled();
      expect(manager.showNotification).not.toHaveBeenCalledWith(expect.anything(), 'success');
    }
  );

  it('keeps edits made while the backup dialog was open', async () => {
    api.saveFile.mockResolvedValue({ success: true, filePath: 'backup.json' });
    const pending = manager.archiveProject();
    project.name = 'Edited';
    await pending;
    expect(manager.currentProject).toBe(project);
    expect(manager.projects.has('a')).toBe(true);
  });

  it('clears the active project and recent menu after a confirmed archive', async () => {
    api.saveFile.mockResolvedValue({ success: true, filePath: 'backup.json' });
    await manager.archiveProject();
    expect(JSON.parse(api.saveFile.mock.calls[0][1]).id).toBe('a');
    expect(manager.recentProjects).toEqual([]);
    expect(manager.currentProject).toBeNull();
    expect(api.setActiveProject).toHaveBeenCalledWith(null);
    expect(manager.saveProjects).toHaveBeenCalledOnce();
  });

  it('exports XML separately without changing the destination or dirty state', async () => {
    manager.xmlHandler = { projectToXML: () => '<project/>' };
    project.hasUnsavedChanges = true;
    api.saveFile.mockResolvedValue({ canceled: true });
    await manager.exportProjectAsXML();
    expect(api.saveFile).toHaveBeenCalledWith('Alpha.xml', '<project/>');
    expect(project.projectFilePath).toBe('/alpha/Project.GAI');
    expect(project.hasUnsavedChanges).toBe(true);
    expect(manager.showNotification).not.toHaveBeenCalled();
  });

  it('never unlinks a project manifest left over from an older scan', async () => {
    project.files[0].path = 'Project.GAI';
    await manager.deleteFile('1');
    expect(api.deletePhysicalFile).not.toHaveBeenCalled();
    expect(project.files).toHaveLength(1);
  });

  it('renames files with dotted stems and no extension and persists each batch once', async () => {
    project.files[0].name = 'sample.v2.fa';
    manager.selectedFiles.add('2');
    await manager.batchRenameFiles('{n}_{name}');
    expect(project.files.map(file => file.name)).toEqual(['1_sample.v2.fa', '2_other']);
    expect(manager.saveProjectAndAutoUpdateFile).toHaveBeenCalledOnce();
    await manager.batchDeleteFiles();
    expect(project.files).toEqual([]);
    expect(manager.saveProjectAndAutoUpdateFile).toHaveBeenCalledTimes(2);
    expect(api.deletePhysicalFile).not.toHaveBeenCalled();
  });

  it('selects only filtered files and synchronizes every visible representation', () => {
    document.body.innerHTML =
      '<div class="file-list-item" data-file-id="1"></div><div data-file-id="1"></div><div data-file-id="2"></div>';
    manager.selectedFiles.add('2');
    manager.searchTerm = 'sample';
    manager.selectAllFiles();
    expect([...manager.selectedFiles]).toEqual(['1']);
    expect(document.querySelectorAll('.selected')).toHaveLength(2);
  });

  it('keeps a file record when disk deletion fails', async () => {
    api.deletePhysicalFile.mockResolvedValue({ success: false, error: 'denied' });
    await manager.deleteFile('1');
    expect(project.files).toHaveLength(2);
    expect(manager.showNotification).toHaveBeenCalledWith(expect.stringContaining('denied'), 'error');
  });

  it('removes only the reference to a shared file', async () => {
    manager.projects.set('clone', ProjectUtils.deepClone(project));
    await manager.deleteFile('1');
    expect(api.deletePhysicalFile).not.toHaveBeenCalled();
    expect(project.files).toHaveLength(1);
  });

  it('cancels disk deletion when the project changes before approval', async () => {
    const pending = manager.deleteFile('1');
    manager.currentProject = { id: 'b', files: [{ id: '1' }] };
    await pending;
    expect(api.deletePhysicalFile).not.toHaveBeenCalled();
    expect(project.files).toHaveLength(2);
  });

  it('binds disk deletion to its source even if another project uses the same file id', async () => {
    api.deletePhysicalFile.mockResolvedValue({ success: true });
    const pending = manager.deleteFile('1');
    await Promise.resolve(); // Switch after approval, while the write is in flight.
    manager.currentProject = { id: 'b', files: [{ id: '1' }] };
    await pending;
    expect(manager.currentProject.files).toHaveLength(1);
    expect(project.files.map(file => file.id)).toEqual(['2']);
    expect(manager.saveProjectAndAutoUpdateFile).toHaveBeenCalledWith(project);
  });

  it('uses the dialog return value and supports cancelling a second request', async () => {
    const html = fs.readFileSync('src/project-manager.html', 'utf8');
    document.body.innerHTML = html.match(/<dialog id="projectTextDialog"[\s\S]*?<\/dialog>/)[0];
    const dialog = document.querySelector('dialog');
    dialog.showModal = () => {
      dialog.open = true;
    };
    const finish = value => {
      dialog.returnValue = value;
      dialog.open = false;
      dialog.dispatchEvent(new Event('close'));
    };
    const first = manager.requestText('Name', 'Alpha');
    expect(dialog.querySelector('input').value).toBe('Alpha');
    dialog.querySelector('input').value = 'Beta';
    finish('ok');
    expect(await first).toBe('Beta');
    const second = manager.requestText('Name');
    finish('');
    expect(await second).toBeNull();
  });
});
