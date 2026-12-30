'use strict';

const { app, dialog } = require('electron');
const { rememberApprovedDialogPaths } = require('../security-utils');

const DEFAULT_PROJECT_MANAGER_MENU_STATE = Object.freeze({
  hasProject: false,
  hasSelection: false,
  hasClipboard: false,
  viewMode: 'grid',
  sortBy: 'name',
  showHiddenFiles: false,
  showFileExtensions: true,
  sidebarVisible: true,
  detailsPanelVisible: false,
  compactTreeMode: false,
  simpleMode: false,
  headerVisible: true,
});

const VIEW_MODES = new Set(['grid', 'list', 'details', 'gallery']);
const SORT_FIELDS = new Set(['name', 'modified', 'size', 'type']);

const PROJECT_REQUIRED_ITEM_IDS = [
  'pm-save-project',
  'pm-save-project-as',
  'pm-export-xml',
  'pm-export-json',
  'pm-export-handoff-bundle',
  'pm-import-files',
  'pm-close-project',
  'pm-find-files',
  'pm-find-replace',
  'pm-project-properties',
  'pm-project-statistics',
  'pm-analyze-project',
  'pm-project-chats',
  'pm-project-knowledge',
  'pm-sync-knowledge-folder',
  'pm-revision-history',
  'pm-linked-history',
  'pm-create-folder',
  'pm-auto-organize',
  'pm-group-by-date',
  'pm-clean-empty-folders',
  'pm-rename-project',
  'pm-duplicate-project',
  'pm-backup-project',
  'pm-restore-backup',
  'pm-archive-project',
  'pm-delete-project',
  'pm-validate-files',
  'pm-find-duplicates',
  'pm-check-integrity',
  'pm-open-genome-viewer',
  'pm-open-external-editor',
  'pm-open-file-explorer',
];

const SELECTION_REQUIRED_ITEM_IDS = [
  'pm-clear-selection',
  'pm-batch-rename',
  'pm-batch-move',
  'pm-batch-delete',
];

function normalizeProjectManagerMenuState(rawState = {}) {
  const s = rawState && typeof rawState === 'object' ? rawState : {};
  return {
    hasProject: Boolean(s.hasProject),
    hasSelection: Boolean(s.hasSelection),
    hasClipboard: Boolean(s.hasClipboard),
    viewMode: VIEW_MODES.has(s.viewMode) ? s.viewMode : DEFAULT_PROJECT_MANAGER_MENU_STATE.viewMode,
    sortBy: SORT_FIELDS.has(s.sortBy) ? s.sortBy : DEFAULT_PROJECT_MANAGER_MENU_STATE.sortBy,
    showHiddenFiles:
      typeof s.showHiddenFiles === 'boolean'
        ? s.showHiddenFiles
        : DEFAULT_PROJECT_MANAGER_MENU_STATE.showHiddenFiles,
    showFileExtensions:
      typeof s.showFileExtensions === 'boolean'
        ? s.showFileExtensions
        : DEFAULT_PROJECT_MANAGER_MENU_STATE.showFileExtensions,
    sidebarVisible:
      typeof s.sidebarVisible === 'boolean' ? s.sidebarVisible : DEFAULT_PROJECT_MANAGER_MENU_STATE.sidebarVisible,
    detailsPanelVisible:
      typeof s.detailsPanelVisible === 'boolean'
        ? s.detailsPanelVisible
        : DEFAULT_PROJECT_MANAGER_MENU_STATE.detailsPanelVisible,
    compactTreeMode:
      typeof s.compactTreeMode === 'boolean'
        ? s.compactTreeMode
        : DEFAULT_PROJECT_MANAGER_MENU_STATE.compactTreeMode,
    simpleMode:
      typeof s.simpleMode === 'boolean' ? s.simpleMode : DEFAULT_PROJECT_MANAGER_MENU_STATE.simpleMode,
    headerVisible:
      typeof s.headerVisible === 'boolean' ? s.headerVisible : DEFAULT_PROJECT_MANAGER_MENU_STATE.headerVisible,
  };
}

function applyProjectManagerMenuState(menu, rawState = {}) {
  if (!menu || typeof menu.getMenuItemById !== 'function') return;
  const state = normalizeProjectManagerMenuState(rawState);

  const setEnabled = (id, enabled) => {
    const item = menu.getMenuItemById(id);
    if (item) item.enabled = Boolean(enabled);
  };
  const setChecked = (id, checked) => {
    const item = menu.getMenuItemById(id);
    if (item) item.checked = Boolean(checked);
  };

  for (const id of PROJECT_REQUIRED_ITEM_IDS) {
    setEnabled(id, state.hasProject);
  }
  for (const id of SELECTION_REQUIRED_ITEM_IDS) {
    setEnabled(id, state.hasProject && state.hasSelection);
  }

  setChecked('pm-view-grid', state.viewMode === 'grid');
  setChecked('pm-view-list', state.viewMode === 'list');
  setChecked('pm-view-details', state.viewMode === 'details');
  setChecked('pm-view-gallery', state.viewMode === 'gallery');

  setChecked('pm-sort-name', state.sortBy === 'name');
  setChecked('pm-sort-modified', state.sortBy === 'modified');
  setChecked('pm-sort-size', state.sortBy === 'size');
  setChecked('pm-sort-type', state.sortBy === 'type');

  setChecked('pm-show-hidden', state.showHiddenFiles);
  setChecked('pm-show-extensions', state.showFileExtensions);
  setChecked('pm-toggle-sidebar', state.sidebarVisible);
  setChecked('pm-toggle-details', state.detailsPanelVisible);
  setChecked('pm-toggle-compact-tree', state.compactTreeMode);
  setChecked('pm-toggle-simple-mode', state.simpleMode);
  setChecked('pm-toggle-header', state.headerVisible);
}

function buildProjectManagerMenuTemplate(
  projectManagerWindow,
  deps,
  buildRecentProjectsSubmenu,
  executeFocusedWorkspaceChatEditCommand,
  rawState = {}
) {
  const isMac = process.platform === 'darwin';
  const appName = deps?.APP_NAME || (typeof app?.getName === 'function' ? app.getName() : 'CodeXomics');
  const state = normalizeProjectManagerMenuState(rawState);
  const send = (channel, ...args) => {
    const wc = projectManagerWindow?.webContents;
    if (wc && !wc.isDestroyed?.()) {
      wc.send(channel, ...args);
    }
  };
  const adjustZoom = delta => {
    const wc = projectManagerWindow?.webContents;
    if (!wc || wc.isDestroyed?.() || typeof wc.getZoomLevel !== 'function') return;
    if (delta === 0) {
      wc.setZoomLevel(0);
    } else {
      wc.setZoomLevel(Math.max(-5, Math.min(5, wc.getZoomLevel() + delta)));
    }
  };

  const template = [
    // File Menu
    {
      id: 'file',
      label: 'File',
      submenu: [
        {
          id: 'pm-new-project',
          label: 'New Project',
          accelerator: 'CmdOrCtrl+N',
          click: () => send('menu-new-project'),
        },
        {
          id: 'pm-open-project',
          label: 'Open Project...',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            const result = await dialog.showOpenDialog(
              projectManagerWindow.getNativeWindow?.() || projectManagerWindow,
              {
                properties: ['openFile'],
                filters: [
                  { name: 'CodeXomics Project Files', extensions: ['GAI', 'prj.GAI'] },
                  { name: 'XML Files', extensions: ['xml'] },
                  { name: 'Project Files', extensions: ['genomeproj', 'json'] },
                  { name: 'All Files', extensions: ['*'] },
                ],
                title: 'Open Project',
              }
            );
            rememberApprovedDialogPaths(result);

            if (!result.canceled && result.filePaths.length > 0) {
              send('menu-open-project', result.filePaths[0]);
            }
          },
        },
        {
          id: 'recent-projects',
          label: 'Open Recent',
          submenu: buildRecentProjectsSubmenu(),
        },
        { type: 'separator' },
        {
          id: 'pm-save-project',
          label: 'Save Project',
          accelerator: 'CmdOrCtrl+S',
          enabled: state.hasProject,
          click: () => send('menu-save-project'),
        },
        {
          id: 'pm-save-project-as',
          label: 'Save Project As...',
          accelerator: 'CmdOrCtrl+Shift+S',
          enabled: state.hasProject,
          click: () => send('menu-save-project-as'),
        },
        {
          label: 'Export Project',
          submenu: [
            {
              id: 'pm-export-xml',
              label: 'Export as XML',
              enabled: state.hasProject,
              click: () => send('menu-export-xml'),
            },
            {
              id: 'pm-export-json',
              label: 'Export as JSON',
              enabled: state.hasProject,
              click: () => send('menu-export-json'),
            },
            { type: 'separator' },
            {
              id: 'pm-export-handoff-bundle',
              label: 'Export Handoff Bundle...',
              enabled: state.hasProject,
              click: () => send('menu-export-handoff-bundle'),
            },
          ],
        },
        { type: 'separator' },
        {
          id: 'pm-import-files',
          label: 'Import Files...',
          accelerator: 'CmdOrCtrl+I',
          enabled: state.hasProject,
          click: async () => {
            const result = await dialog.showOpenDialog(
              projectManagerWindow.getNativeWindow?.() || projectManagerWindow,
              {
                properties: ['openFile', 'multiSelections'],
                filters: [
                  {
                    name: 'Genome Files',
                    extensions: [
                      'fasta',
                      'fa',
                      'fas',
                      'fna',
                      'gff',
                      'gff3',
                      'gtf',
                      'vcf',
                      'bam',
                      'sam',
                      'wig',
                      'bw',
                      'bigwig',
                      'bedgraph',
                      'bdg',
                      'bed',
                      'gb',
                      'gbk',
                      'gbff',
                      'genbank',
                    ],
                  },
                  { name: 'All Files', extensions: ['*'] },
                ],
                title: 'Import Files to Project',
              }
            );
            rememberApprovedDialogPaths(result);

            if (!result.canceled && result.filePaths.length > 0) {
              send('menu-import-files', result.filePaths);
            }
          },
        },
        {
          id: 'pm-import-project',
          label: 'Import Project...',
          click: async () => {
            const result = await dialog.showOpenDialog(
              projectManagerWindow.getNativeWindow?.() || projectManagerWindow,
              {
                properties: ['openFile'],
                filters: [
                  { name: 'Project Files', extensions: ['prj.GAI', 'GAI', 'xml', 'json', 'genomeproj'] },
                  { name: 'All Files', extensions: ['*'] },
                ],
                title: 'Import Project',
              }
            );
            rememberApprovedDialogPaths(result);

            if (!result.canceled && result.filePaths.length > 0) {
              send('menu-import-project', result.filePaths[0]);
            }
          },
        },
        {
          id: 'pm-import-handoff-bundle',
          label: 'Import Handoff Bundle...',
          click: () => send('menu-import-handoff-bundle'),
        },
        { type: 'separator' },
        {
          id: 'pm-close-project',
          label: 'Close Project',
          accelerator: 'CmdOrCtrl+Shift+W',
          enabled: state.hasProject,
          click: () => send('menu-close-project'),
        },
        ...(isMac
          ? []
          : [
              {
                id: 'exit',
                label: 'Exit',
                accelerator: 'Ctrl+Q',
                click: () => app.quit(),
              },
            ]),
      ],
    },

    // Edit Menu
    {
      id: 'edit',
      label: 'Edit',
      submenu: [
        {
          label: 'Undo',
          accelerator: 'CmdOrCtrl+Z',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('undo')) {
              projectManagerWindow?.webContents?.undo?.();
            }
          },
        },
        {
          label: 'Redo',
          accelerator: isMac ? 'Cmd+Shift+Z' : 'Ctrl+Y',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('redo')) {
              projectManagerWindow?.webContents?.redo?.();
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Cut',
          accelerator: 'CmdOrCtrl+X',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('cut')) {
              send('menu-cut');
            }
          },
        },
        {
          label: 'Copy',
          accelerator: 'CmdOrCtrl+C',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('copy')) {
              send('menu-copy');
            }
          },
        },
        {
          label: 'Paste',
          accelerator: 'CmdOrCtrl+V',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('paste')) {
              send('menu-paste');
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Select All Files',
          accelerator: 'CmdOrCtrl+A',
          click: () => {
            if (!executeFocusedWorkspaceChatEditCommand?.('selectAll')) {
              send('menu-select-all');
            }
          },
        },
        {
          id: 'pm-clear-selection',
          label: 'Clear Selection',
          enabled: state.hasProject && state.hasSelection,
          click: () => send('menu-clear-selection'),
        },
        { type: 'separator' },
        {
          id: 'pm-find-files',
          label: 'Find Files...',
          accelerator: 'CmdOrCtrl+F',
          enabled: state.hasProject,
          click: () => send('menu-find-files'),
        },
        {
          id: 'pm-find-replace',
          label: 'Find and Replace...',
          accelerator: isMac ? 'Cmd+Alt+F' : 'Ctrl+H',
          enabled: state.hasProject,
          click: () => send('menu-find-replace'),
        },
      ],
    },

    // View Menu
    {
      id: 'view',
      label: 'View',
      submenu: [
        {
          label: 'Refresh',
          accelerator: 'F5',
          click: () => send('menu-refresh'),
        },
        { type: 'separator' },
        {
          label: 'View Mode',
          submenu: [
            {
              id: 'pm-view-grid',
              label: 'Grid View',
              type: 'radio',
              accelerator: 'CmdOrCtrl+1',
              checked: state.viewMode === 'grid',
              click: () => send('menu-view-mode', 'grid'),
            },
            {
              id: 'pm-view-list',
              label: 'List View',
              type: 'radio',
              accelerator: 'CmdOrCtrl+2',
              checked: state.viewMode === 'list',
              click: () => send('menu-view-mode', 'list'),
            },
            {
              id: 'pm-view-details',
              label: 'Details View',
              type: 'radio',
              accelerator: 'CmdOrCtrl+3',
              checked: state.viewMode === 'details',
              click: () => send('menu-view-mode', 'details'),
            },
            {
              id: 'pm-view-gallery',
              label: 'Gallery View',
              type: 'radio',
              accelerator: 'CmdOrCtrl+4',
              checked: state.viewMode === 'gallery',
              click: () => send('menu-view-mode', 'gallery'),
            },
          ],
        },
        {
          label: 'Sort By',
          submenu: [
            {
              id: 'pm-sort-name',
              label: 'Name',
              type: 'radio',
              checked: state.sortBy === 'name',
              click: () => send('menu-sort-by', 'name'),
            },
            {
              id: 'pm-sort-modified',
              label: 'Date Modified',
              type: 'radio',
              checked: state.sortBy === 'modified',
              click: () => send('menu-sort-by', 'modified'),
            },
            {
              id: 'pm-sort-size',
              label: 'Size',
              type: 'radio',
              checked: state.sortBy === 'size',
              click: () => send('menu-sort-by', 'size'),
            },
            {
              id: 'pm-sort-type',
              label: 'Type',
              type: 'radio',
              checked: state.sortBy === 'type',
              click: () => send('menu-sort-by', 'type'),
            },
          ],
        },
        { type: 'separator' },
        {
          id: 'pm-show-hidden',
          label: 'Show Hidden Files',
          type: 'checkbox',
          checked: state.showHiddenFiles,
          click: menuItem => send('menu-toggle-hidden-files', menuItem.checked),
        },
        {
          id: 'pm-show-extensions',
          label: 'Show File Extensions',
          type: 'checkbox',
          checked: state.showFileExtensions,
          click: menuItem => send('menu-toggle-file-extensions', menuItem.checked),
        },
        { type: 'separator' },
        {
          id: 'pm-toggle-sidebar',
          label: 'Toggle Sidebar',
          type: 'checkbox',
          accelerator: 'F8',
          checked: state.sidebarVisible,
          click: () => send('menu-toggle-sidebar'),
        },
        {
          id: 'pm-toggle-details',
          label: 'Toggle Details Panel',
          type: 'checkbox',
          accelerator: 'F9',
          checked: state.detailsPanelVisible,
          click: () => send('menu-toggle-details-panel'),
        },
        {
          id: 'pm-toggle-compact-tree',
          label: 'Compact Tree View',
          type: 'checkbox',
          checked: state.compactTreeMode,
          click: () => send('menu-toggle-compact-tree'),
        },
        {
          id: 'pm-toggle-simple-mode',
          label: 'Simple Mode',
          type: 'checkbox',
          checked: state.simpleMode,
          click: () => send('menu-toggle-simple-mode'),
        },
        {
          id: 'pm-toggle-header',
          label: 'Show Header Bar',
          type: 'checkbox',
          checked: state.headerVisible,
          click: () => send('menu-toggle-header'),
        },
        { type: 'separator' },
        {
          label: 'Zoom In',
          accelerator: 'CmdOrCtrl+Plus',
          click: () => adjustZoom(0.5),
        },
        {
          label: 'Zoom Out',
          accelerator: 'CmdOrCtrl+-',
          click: () => adjustZoom(-0.5),
        },
        {
          label: 'Actual Size',
          accelerator: 'CmdOrCtrl+0',
          click: () => adjustZoom(0),
        },
        {
          id: 'fullscreen',
          label: 'Toggle Full Screen',
          accelerator: isMac ? 'Ctrl+Cmd+F' : 'F11',
          click: () => {
            const isFullScreen = projectManagerWindow.isFullScreen();
            projectManagerWindow.setFullScreen(!isFullScreen);
          },
        },
        { type: 'separator' },
        {
          label: 'Toggle Developer Tools',
          accelerator: isMac ? 'Cmd+Alt+I' : 'Ctrl+Shift+I',
          click: () => projectManagerWindow.webContents.toggleDevTools(),
        },
        {
          label: 'Reload',
          accelerator: 'CmdOrCtrl+R',
          click: () => projectManagerWindow.webContents.reload(),
        },
        {
          label: 'Force Reload',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: () => projectManagerWindow.webContents.reloadIgnoringCache(),
        },
      ],
    },

    // Project Menu
    {
      id: 'project',
      label: 'Project',
      submenu: [
        {
          id: 'pm-project-properties',
          label: 'Project Properties',
          accelerator: 'CmdOrCtrl+Shift+P',
          enabled: state.hasProject,
          click: () => send('menu-project-properties'),
        },
        {
          id: 'pm-project-statistics',
          label: 'Project Statistics',
          enabled: state.hasProject,
          click: () => send('menu-project-statistics'),
        },
        {
          id: 'pm-analyze-project',
          label: 'Analyze Project',
          enabled: state.hasProject,
          click: () => send('menu-analyze-project'),
        },
        { type: 'separator' },
        {
          id: 'pm-project-chats',
          label: 'Project Chats',
          enabled: state.hasProject,
          click: () => send('menu-project-chats'),
        },
        {
          id: 'pm-project-knowledge',
          label: 'Project Knowledge Base',
          enabled: state.hasProject,
          click: () => send('menu-project-knowledge'),
        },
        {
          id: 'pm-sync-knowledge-folder',
          label: 'Sync Knowledge Folder',
          enabled: state.hasProject,
          click: () => send('menu-sync-knowledge-folder'),
        },
        { type: 'separator' },
        {
          id: 'pm-revision-history',
          label: 'Revision History',
          enabled: state.hasProject,
          click: () => send('menu-revision-history'),
        },
        {
          id: 'pm-linked-history',
          label: 'Linked Research History',
          enabled: state.hasProject,
          click: () => send('menu-linked-history'),
        },
        { type: 'separator' },
        {
          id: 'pm-create-folder',
          label: 'Create Folder',
          accelerator: 'CmdOrCtrl+Shift+N',
          enabled: state.hasProject,
          click: () => send('menu-create-folder'),
        },
        {
          label: 'Organize Files',
          submenu: [
            {
              id: 'pm-auto-organize',
              label: 'Auto-organize by Type',
              enabled: state.hasProject,
              click: () => send('menu-auto-organize'),
            },
            {
              id: 'pm-group-by-date',
              label: 'Group by Date',
              enabled: state.hasProject,
              click: () => send('menu-group-by-date'),
            },
            {
              id: 'pm-clean-empty-folders',
              label: 'Clean Empty Folders',
              enabled: state.hasProject,
              click: () => send('menu-clean-empty-folders'),
            },
          ],
        },
        { type: 'separator' },
        {
          id: 'pm-rename-project',
          label: 'Rename Project',
          enabled: state.hasProject,
          click: () => send('menu-rename-project'),
        },
        {
          id: 'pm-duplicate-project',
          label: 'Duplicate Project',
          enabled: state.hasProject,
          click: () => send('menu-duplicate-project'),
        },
        {
          id: 'pm-backup-project',
          label: 'Backup Project',
          enabled: state.hasProject,
          click: () => send('menu-backup-project'),
        },
        {
          id: 'pm-restore-backup',
          label: 'Restore from Backup',
          enabled: state.hasProject,
          click: () => send('menu-restore-backup'),
        },
        { type: 'separator' },
        {
          id: 'pm-archive-project',
          label: 'Archive Project',
          enabled: state.hasProject,
          click: () => send('menu-archive-project'),
        },
        {
          id: 'pm-delete-project',
          label: 'Delete Project',
          enabled: state.hasProject,
          click: () => send('menu-delete-project'),
        },
      ],
    },

    // Tools Menu
    {
      id: 'tools',
      label: 'Tools',
      submenu: [
        {
          id: 'pm-storage-health',
          label: 'Storage Health & Maintenance',
          click: () => send('menu-storage-health'),
        },
        { type: 'separator' },
        {
          id: 'pm-validate-files',
          label: 'Validate Files',
          enabled: state.hasProject,
          click: () => send('menu-validate-files'),
        },
        {
          id: 'pm-find-duplicates',
          label: 'Find Duplicates',
          enabled: state.hasProject,
          click: () => send('menu-find-duplicates'),
        },
        {
          id: 'pm-check-integrity',
          label: 'Check File Integrity',
          enabled: state.hasProject,
          click: () => send('menu-check-integrity'),
        },
        { type: 'separator' },
        {
          label: 'Batch Operations',
          submenu: [
            {
              id: 'pm-batch-rename',
              label: 'Batch Rename',
              enabled: state.hasProject && state.hasSelection,
              click: () => send('menu-batch-rename'),
            },
            {
              id: 'pm-batch-move',
              label: 'Batch Move',
              enabled: state.hasProject && state.hasSelection,
              click: () => send('menu-batch-move'),
            },
            {
              id: 'pm-batch-delete',
              label: 'Batch Delete',
              enabled: state.hasProject && state.hasSelection,
              click: () => send('menu-batch-delete'),
            },
          ],
        },
        { type: 'separator' },
        {
          id: 'blast-download',
          label: 'Download BLAST+ Tools',
          accelerator: 'CmdOrCtrl+Alt+B',
          click: () => deps.createBlastDownloaderWindow(),
        },
        {
          id: 'blast-config',
          label: 'Configure BLAST Tools',
          click: () => deps.createBlastConfigWindow(),
        },
        { type: 'separator' },
        {
          label: 'External Tools',
          submenu: [
            {
              id: 'pm-open-genome-viewer',
              label: 'Open in Genome Viewer',
              enabled: state.hasProject,
              click: () => send('menu-open-genome-viewer'),
            },
            {
              id: 'pm-open-external-editor',
              label: 'Open in External Editor',
              enabled: state.hasProject,
              click: () => send('menu-open-external-editor'),
            },
            {
              id: 'pm-open-file-explorer',
              label: 'Open in File Explorer',
              enabled: state.hasProject,
              click: () => send('menu-open-file-explorer'),
            },
          ],
        },
        ...(isMac
          ? []
          : [
              { type: 'separator' },
              {
                id: 'preferences',
                label: 'Preferences...',
                accelerator: 'Ctrl+,',
                click: () => send('menu-preferences'),
              },
            ]),
      ],
    },

    // Download Menu
    {
      id: 'download',
      label: 'Download',
      submenu: [
        {
          label: 'NCBI Databases',
          click: () => deps.createGenomicDownloadWindow('ncbi-unified'),
        },
        {
          label: 'EMBL-EBI Databases',
          click: () => deps.createGenomicDownloadWindow('embl-unified'),
        },
        {
          label: 'DDBJ Sequences',
          click: () => deps.createGenomicDownloadWindow('ddbj-sequences'),
        },
        {
          label: 'UniProt Proteins',
          click: () => deps.createGenomicDownloadWindow('uniprot-proteins'),
        },
        {
          label: 'KEGG Pathways',
          click: () => deps.createGenomicDownloadWindow('kegg-pathways'),
        },
        { type: 'separator' },
        {
          label: 'Bulk Download Manager',
          accelerator: 'CmdOrCtrl+Shift+D',
          click: () => deps.createGenomicDownloadWindow('bulk-manager'),
        },
      ],
    },

    // Window Menu
    {
      label: 'Window',
      submenu: [
        {
          label: 'Minimize',
          accelerator: 'CmdOrCtrl+M',
          role: 'minimize',
        },
        {
          label: 'Close',
          accelerator: 'CmdOrCtrl+W',
          click: () => {
            if (projectManagerWindow && !projectManagerWindow.isDestroyed?.()) {
              projectManagerWindow.close();
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Window Layout',
          submenu: [
            {
              label: 'Optimal Layout (Main 75% + Project Manager 25%)',
              accelerator: 'CmdOrCtrl+Alt+L',
              click: () => deps.arrangeWindowsOptimal(),
            },
            {
              label: 'Side by Side (50% + 50%)',
              accelerator: 'CmdOrCtrl+Alt+S',
              click: () => deps.arrangeWindowsSideBySide(),
            },
            {
              label: 'Main Window Focus',
              accelerator: 'CmdOrCtrl+Alt+M',
              click: () => deps.arrangeMainWindowFocus(),
            },
            {
              label: 'Project Manager Focus',
              accelerator: 'CmdOrCtrl+Alt+P',
              click: () => deps.arrangeProjectManagerFocus(),
            },
            { type: 'separator' },
            {
              label: 'Stack Vertically',
              click: () => deps.arrangeWindowsVertical(),
            },
            {
              label: 'Cascade Windows',
              click: () => deps.arrangeWindowsCascade(),
            },
            { type: 'separator' },
            {
              label: 'Reset to Default Positions',
              click: () => deps.resetWindowPositions(),
            },
          ],
        },
        ...(isMac
          ? [
              { type: 'separator' },
              {
                label: 'Bring All to Front',
                role: 'front',
              },
            ]
          : []),
      ],
    },

    // Help Menu
    {
      id: 'help',
      label: 'Help',
      submenu: [
        {
          label: 'Project Manager Help',
          accelerator: 'F1',
          click: () => send('menu-help'),
        },
        {
          label: 'Keyboard Shortcuts',
          accelerator: 'CmdOrCtrl+/',
          click: () => send('menu-keyboard-shortcuts'),
        },
        {
          label: projectManagerWindow.kind ? 'Project Manager User Guide' : 'User Guide',
          click: () => send('menu-user-guide'),
        },
        { type: 'separator' },
        {
          label: 'File Format Support',
          click: () => send('menu-file-formats'),
        },
        {
          label: 'Best Practices',
          click: () => send('menu-best-practices'),
        },
        { type: 'separator' },
        {
          label: projectManagerWindow.kind ? 'Report Project Manager Issue' : 'Report Issue',
          click: () => send('menu-report-issue'),
        },
        {
          label: 'Send Feedback',
          click: () => send('menu-send-feedback'),
        },
        ...(isMac
          ? []
          : [
              { type: 'separator' },
              {
                label: 'About Project Manager',
                click: () => send('menu-about'),
              },
            ]),
      ],
    },
  ];

  // macOS App Menu
  if (isMac) {
    template.unshift({
      id: 'app',
      label: appName,
      submenu: [
        {
          id: 'about-tool',
          label: 'About Project Manager',
          click: () => send('menu-about'),
        },
        { type: 'separator' },
        {
          id: 'preferences',
          label: 'Preferences...',
          accelerator: 'Cmd+,',
          click: () => send('menu-preferences'),
        },
        { type: 'separator' },
        {
          label: `Hide ${appName}`,
          accelerator: 'Cmd+H',
          role: 'hide',
        },
        {
          label: 'Hide Others',
          accelerator: 'Cmd+Alt+H',
          role: 'hideothers',
        },
        {
          label: 'Show All',
          role: 'unhide',
        },
        { type: 'separator' },
        {
          label: `Quit ${appName}`,
          accelerator: 'Cmd+Q',
          click: () => app.quit(),
        },
      ],
    });
  }

  return template;
}

buildProjectManagerMenuTemplate.DEFAULT_STATE = DEFAULT_PROJECT_MANAGER_MENU_STATE;
buildProjectManagerMenuTemplate.normalizeProjectManagerMenuState = normalizeProjectManagerMenuState;
buildProjectManagerMenuTemplate.applyProjectManagerMenuState = applyProjectManagerMenuState;
buildProjectManagerMenuTemplate.PROJECT_REQUIRED_ITEM_IDS = PROJECT_REQUIRED_ITEM_IDS;
buildProjectManagerMenuTemplate.SELECTION_REQUIRED_ITEM_IDS = SELECTION_REQUIRED_ITEM_IDS;

module.exports = buildProjectManagerMenuTemplate;
