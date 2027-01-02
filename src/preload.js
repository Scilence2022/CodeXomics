const { contextBridge, ipcRenderer, shell, webUtils } = require('electron');

const allowedInvokeChannels = [
  'backup-recovery:status',
  'backup-recovery:choose-location',
  'backup-recovery:configure',
  'backup-recovery:run',
  'backup-recovery:restore',
  'project-manager-action',
  'project-directory-watch:start',
  'project-directory-watch:stop',
  'backup-plugin-package',
  'restore-plugin-package',
  'evo2:settings',
  'evo2:save-settings',
  'evo2:generate',
  'evo2:result',
  'evo2:cancel',
  'checkpoints:list',
  'checkpoints:add',
  'checkpoints:remove',
  'checkpoints:import-legacy',
  'mcp-server-start',
  'mcp-server-stop',
  'mcp-server-status',
  'mcp-server-get-settings',
  'mcp-server-save-settings',
  'mcp-server-check-port',
  'dgr-mcp-request',
  'gene-pathways:lookup',
  'gene-pathways:open-entry',
  'dgr-upload-research-document',
  'archive-dgr-task-result',
  'open-dgr-json-viewer',
  'publish-ui-theme',
  'request-current-theme',
  'screenshot:capture',
  'open-image-file',
  'show-save-dialog',
  'show-open-file-dialog',
  'write-file',
  'overwrite-genome-file',
  'write-markdown-file',
  'read-file',
  'configure-genome-cache',
  'genome-cache:status',
  'sam-reader:get-region',
  'sam-reader:cancel-region',
  'get-file-info',
  'authorize-file-load',
  'authorize-file-drop',
  'getFileInfo',
  'get-app-paths',
  'benchmark:circle-path',
  'checkFileExists',
  'check-file-exists',
  'check-gene-research-report',
  'save-gene-research-report',
  'read-gene-research-report',
  'open-gene-research-report',
  'load-sidecar-file',
  'save-sidecar-file',
  'check-sidecar-file',
  'copy-plugin-directory',
  'copy-plugin-file',
  'createNewMainWindow',
  'openProjectFile',
  'ensure-directory',
  'approve-working-directory',
  'extract-plugin-zip',
  'get-plugin-file-info',
  'open-markdown-viewer',
  'open-cli-console',
  'openFolderInExplorer',
  'download-internet-file',
  'cancel-internet-download',
  'read-plugin-file',
  'scan-plugin-directory',
  'select-plugin-file',
  'selectFastaFile',
  'selectMultipleFiles',
  'show-directory-dialog',
  'write-plugin-file',
  'tool-registry:get-snapshot',
  'tool-registry:get-metadata',
  'tool-registry:get-tool',
  'tool-registry:reload',
  'skill-registry:get-snapshot',
  'skill-registry:get-metadata',
  'skill-registry:get-skill',
  'skill-registry:get-resource',
  'skill-registry:get-raw',
  'skill-registry:list-templates',
  'skill-registry:validate-draft',
  'skill-registry:save',
  'skill-registry:fork',
  'skill-registry:delete',
  'skill-registry:import',
  'skill-registry:export',
  'skill-registry:open-manager',
  'skill-registry:reload',
  'skill-registry:open-user-folder',
  'protocol-registry:get-snapshot',
  'protocol-registry:get',
  'protocol-registry:save',
  'protocol-registry:save-batch',
  'protocol-registry:fork',
  'protocol-registry:delete',
  'protocol-registry:reload',
  'protocol-registry:import',
  'protocol-registry:ai-extract',
  'protocol-registry:pick-pdf-files',
  'protocol-registry:parse-pdf-buffers',
  'protocol-registry:export',
  'protocol-registry:open-user-folder',
  'protocol-registry:open-manager',
  'i18n:getCurrentLanguage',
  'i18n:changeLanguage',
  'get-locale-data',
  'get-locale-languages',
  'get-sanitizer-config',
  'config:load',
  'config:save',
  'config:recent-genomes',
  'bigwig:read',
  'bam-reader:initialize',
  'bam-reader:get-records-for-range',
  'bam-reader:get-depth-for-range',
  'bam-reader:cancel-range-query',
  'bam-reader:destroy',
  'blast:detect-installation',
  'blast:run-command',
  'blast:select-executable',
  'blast:verify-executable',
  'get-window-id',
  'list-genome-windows',
  'focus-genome-window',
  'workspace-chat:cancel-delegations',
  'workspace-chat:submit',
  'workspace-chat:protocol',
  'workspace-chat:accept',
  'workspace-chat:protocol-result',
  'protocol-registry:cancel-ai-extract',
  'workspace-chat:agent-ready',
  'workspace-chat:ask-agent',
  'workspace-chat:agent-reply',
  'workspace-chat:get-state',
  'workspace-chat:list-headless-genomes',
  'workspace-chat:load-headless-genomes',
  'workspace-chat:load-headless-genome-path',
  'workspace-chat:load-project-headless-genomes',
  'workspace-chat:unload-headless-genome',
  'workspace-chat:compare-genomes',
  'workspace-chat:analysis-runs:list',
  'workspace-chat:analysis-runs:get',
  'workspace-chat:analysis-runs:delete',
  'workspace-chat:analysis-runs:export',
  'workspace-chat:capture-summary',
  'workspace-chat:observe-preview',
  'workspace-chat:begin-turn',
  'workspace-chat:adopt-turn-target',
  'workspace-chat:end-turn',
  'workspace-chat:benchmark-display',
  'workspace-chat:get-benchmark-display',
  'workspace-chat:toggle',
  'workspace-devtools:toggle',
  'workspace-chat:set-visible',
  'workspace-chat:set-side',
  'workspace-chat:set-detached',
  'workspace-chat:toggle-detached',
  'workspace-chat:set-width',
  'workspace-chat:execute-tool',
  'workspace-chat:cancel-tool',
  'workspace-chat:run-on-windows',
  'workspace-chat:open-settings',
  'workspace-chat:broadcast-config-changed',
  'workspace-chat:projects:list',
  'workspace-chat:project-files',
  'workspace-chat:project-protocols',
  'workspace-chat:sessions:list',
  'workspace-chat:sessions:get',
  'workspace-chat:sessions:save',
  'workspace-chat:sessions:delete',
  'workspace-chat:sessions:clear',
  'workspace-chat:sessions:search',
  'workspace-search:settings',
  'workspace-search:run',
  'workspace-search:files',
  'workspace-search:cancel',
  'read-document',
  'parse-chat-attachment',
  'storage:chat-sessions:health',
  'project-defaults:read',
  'project-defaults:choose-directory',
  'project-defaults:update',
  'project-defaults:open-maintenance',
  'storage:chat-sessions:switch',
  'memory:health',
  'memory:list',
  'memory:get',
  'memory:add',
  'memory:upsert',
  'memory:update',
  'memory:review',
  'memory:archive',
  'memory:restore',
  'memory:delete',
  'memory:clear',
  'memory:classify',
  'memory:revisions',
  'memory:rollback',
  'memory:find-duplicates',
  'memory:merge',
  'memory:bulk-update',
  'memory:unlink-project',
  'memory:project-counts',
  'memory:list-facets',
  'memory:list-projects',
  'memory:sync-project-folder',
  'memory:search',
  'memory:recall',
  'memory:export',
  'memory:import',
  'memory:import-bookmarks',
  'memory:open-manager',
  'memory:navigate-provenance',
  'window-tabs:list',
  'window-tabs:switch',
  'window-tabs:detach',
  'window-tabs:detach-at',
  'window-tabs:reorder',
  'window-tabs:attach-to-window',
  'window-tabs:close',
  'window-tabs:toggle-fullscreen',
  'window-tabs:attach-all',
  'window-tabs:new-tab',
  'window-tabs:new-tab-menu',
  'window-tabs:context-menu',
  'window-chrome:popup-menu',
  'window-chrome:set-titlebar-overlay',
];

const allowedListenChannels = [
  'project-directory-changed',
  'checkpoints:changed',
  'knowledge:changed',
  'knowledge:focus-filter',
  'protocol-manager:focus-filter',
  'skills-manager:focus-filter',
  'collect-resource-info',
  'menu-new-project',
  'menu-open-project',
  'menu-save-project',
  'menu-save-project-as',
  'menu-export-xml',
  'menu-export-json',
  'menu-export-handoff-bundle',
  'menu-import-files',
  'menu-import-project',
  'menu-import-handoff-bundle',
  'menu-close-project',
  'menu-cut',
  'menu-copy',
  'menu-paste',
  'menu-select-all',
  'menu-clear-selection',
  'menu-find-files',
  'menu-find-replace',
  'menu-refresh',
  'menu-view-mode',
  'menu-sort-by',
  'menu-toggle-hidden-files',
  'menu-toggle-file-extensions',
  'menu-toggle-sidebar',
  'menu-toggle-details-panel',
  'menu-toggle-compact-tree',
  'menu-toggle-simple-mode',
  'menu-toggle-header',
  'menu-project-properties',
  'menu-project-statistics',
  'menu-analyze-project',
  'menu-project-chats',
  'menu-project-knowledge',
  'menu-sync-knowledge-folder',
  'menu-revision-history',
  'menu-linked-history',
  'menu-create-folder',
  'menu-auto-organize',
  'menu-group-by-date',
  'menu-clean-empty-folders',
  'menu-rename-project',
  'menu-duplicate-project',
  'menu-backup-project',
  'menu-restore-backup',
  'menu-archive-project',
  'menu-delete-project',
  'menu-storage-health',
  'menu-validate-files',
  'menu-find-duplicates',
  'menu-check-integrity',
  'menu-batch-rename',
  'menu-batch-move',
  'menu-batch-delete',
  'menu-open-genome-viewer',
  'menu-open-external-editor',
  'menu-open-file-explorer',
  'menu-preferences',
  'menu-help',
  'menu-keyboard-shortcuts',
  'menu-user-guide',
  'menu-file-formats',
  'menu-best-practices',
  'menu-report-issue',
  'menu-send-feedback',
  'menu-about',
  'request-current-project-for-download',
  'tool-menu-action',
  'mcp-server-manager-menu-action',
  'mcp-server-status-update',
  'mcp-server-status-changed',
  'mcp-server-log',
  'mcp-server-client-update',
  'sync-theme',
  'workspace-window-focus',
  'recent-genomes-changed',
  'set-window-id',
  'file-opened',
  'show-search',
  'show-goto',
  'show-panel',
  'toggle-command-palette',
  'toggle-plasmid-view',
  'show-plasmid-analysis',
  'show-all-panels',
  'show-plugin-management',
  'show-plugin-marketplace',
  'show-smart-execution-demo',
  'open-resource-manager',
  'open-performance-monitor',
  'open-console-logger',
  'configure-llms',
  'configure-external-tools',
  'open-action-reference',
  'open-enzyme-browser',
  'open-dna-marker-browser',
  'open-gel-electrophoresis',
  'open-evo2',
  'configure-search',
  'mcp-settings',
  'multi-agent-settings',

  'general-settings',
  'open-settings',
  'settings-document:event',
  'chatbox-settings',
  'check-file-status',
  'load-file',
  'open-project-file',
  'save-current-project',
  'save-project-as',
  'export-project-xml',
  'open-recent-project',
  'clear-recent-projects',
  'menu-load-genome',
  'menu-load-plasmid',
  'menu-load-annotation-merge',
  'menu-load-annotation-new',
  'menu-load-variant',
  'menu-load-reads',
  'menu-load-wig',
  'menu-load-operon',
  'menu-load-blast',
  'menu-load-any',
  'menu-export-fasta',
  'menu-export-genbank',
  'menu-export-plasmid-genbank',
  'menu-export-plasmid-svg',
  'menu-export-plasmid-png',
  'menu-export-cds',
  'menu-export-protein',
  'menu-export-gff',
  'menu-export-bed',
  'menu-export-current-view',
  'menu-export-configure',
  'menu-capture-full-screenshot',
  'menu-capture-current-view-snapshot',
  'action-copy-sequence',
  'action-copy-reverse-complement-sequence',
  'action-cut-sequence',
  'action-paste-sequence',
  'action-paste-sequence-reverse',
  'action-delete-sequence',
  'action-insert-sequence',
  'action-insert-sequence-reverse',
  'show-action-list',
  'execute-all-actions',
  'create-checkpoint',
  'rollback-checkpoint',
  'mcp-tool-call',
  'mcp-tool-cancel',
  'show-notification',
  'resource-update',
  'resource-removed',
  'resource-added',
  'create-new-project',
  'load-project-from-menu',
  'set-download-type',
  'set-active-project',
  'active-project-changed',
  'plugin-environments:changed',
  'before-window-close',
  'load-markdown',
  'download-progress',
  'file-read-progress',
  'tool-registry-updated',
  'skill-registry-updated',
  'protocol-registry-updated',
  'window-tabs-updated',
  'window-tabs:drag-state',
  'workspace-chat:splitter-active',
  'workspace-chat:benchmark-display',
  'workspace-chat:state-updated',
  'workspace-devtools:state-updated',
  'workspace-chat:agent-cancel',
  'workspace-chat:delivery',
  'workspace-chat:protocol-cancel',
  'workspace-chat:citation',
  'workspace-chat:protocol-draft',
  'citation-search',
  'citation-structure',
  'workspace-chat:agent-question',
  'workspace-chat:windows-updated',
  'workspace-chat:projects-updated',
  'workspace-chat:project-protocols-updated',
  'workspace-chat:sessions:changed',
  'workspace-chat:config-changed',
  'language-changed',
];

const allowedSendChannels = [
  'resource-info-response',
  'close-resource-manager',
  'project-manager-current-project-response',
  'project-manager-menu-state',
  'main-window-status-response',
  'mcp-tool-response',
  'mcp-agent-progress',
  'internal-mcp-server-ready',
  'internal-mcp-server-stopped',
  'open-blast-config-window',
  'open-blast-downloader-window',
  'open-chopchop-window',
  'open-custom-external-tool',
  'open-deep-gene-research-window',
  'open-progenfixer-window',
  'open-project-manager',
  'open-resource-manager',
  'update-external-tools-menu',
  'update-window-genome-name',
];

const safeIpcRenderer = {
  invoke: (channel, ...args) => {
    if (allowedInvokeChannels.includes(channel)) {
      return ipcRenderer.invoke(channel, ...args);
    }
    return Promise.reject(new Error(`Blocked IPC invoke for unapproved channel: ${channel}`));
  },
  on: (channel, listener) => {
    if (allowedListenChannels.includes(channel)) {
      ipcRenderer.on(channel, listener);
    } else {
      console.warn(`[preload] Blocked IPC listener for unapproved channel: ${channel}`);
    }
  },
  send: (channel, ...args) => {
    if (allowedSendChannels.includes(channel)) {
      ipcRenderer.send(channel, ...args);
    } else {
      console.warn(`[preload] Blocked IPC send for unapproved channel: ${channel}`);
    }
  },
  removeListener: (channel, listener) => {
    if (allowedListenChannels.includes(channel)) {
      ipcRenderer.removeListener(channel, listener);
    }
  },
  removeAllListeners: channel => {
    const allowedChannels = [...allowedListenChannels, ...allowedSendChannels, ...allowedInvokeChannels];
    if (allowedChannels.includes(channel)) {
      ipcRenderer.removeAllListeners(channel);
    } else {
      console.warn(`[preload] Blocked removeAllListeners for unapproved channel: ${channel}`);
    }
  },
};

const safePath = {
  basename: filePath =>
    String(filePath || '')
      .replace(/\\/g, '/')
      .split('/')
      .filter(Boolean)
      .pop() || '',
  dirname: filePath => {
    const normalized = String(filePath || '').replace(/\\/g, '/');
    const index = normalized.lastIndexOf('/');
    return index <= 0 ? (index === 0 ? '/' : '.') : normalized.slice(0, index);
  },
  extname: filePath => {
    const base = safePath.basename(filePath);
    const index = base.lastIndexOf('.');
    return index > 0 ? base.slice(index) : '';
  },
  join: (...parts) => {
    const joined = parts.filter(part => part !== undefined && part !== null && part !== '').join('/');
    return joined.replace(/\/+/g, '/').replace(/([^:])\/+$/g, '$1');
  },
  isAbsolute: filePath => /^(?:\/|[A-Za-z]:[\\/])/.test(String(filePath || '')),
  resolve: (...parts) => {
    const joined = safePath.join(...parts);
    if (!joined) return '.';
    const normalized = String(joined).replace(/\\/g, '/');
    if (/^(?:\/|[A-Za-z]:\/)/.test(normalized)) return normalized;
    return `/${normalized}`.replace(/\/+/g, '/');
  },
};

const safeOs = {
  arch: () => process.arch,
  homedir: () => '',
  platform: () => process.platform,
  release: () => {
    if (typeof process.getSystemVersion === 'function') {
      return process.getSystemVersion();
    }
    return '';
  },
  tmpdir: () => '',
};

const safeRequire = moduleName => {
  switch (moduleName) {
    case 'electron':
      return {
        ipcRenderer: safeIpcRenderer,
        shell: {
          openExternal: url => shell.openExternal(url),
        },
        webUtils: {
          // File objects cross the context bridge by reference, so this is the
          // sanctioned way to resolve dropped-file paths (Electron >= 32
          // removed File.path).
          getPathForFile: file => webUtils.getPathForFile(file),
        },
      };
    case 'path':
      return safePath;
    case 'os':
      return safeOs;
    default:
      throw new Error(`Blocked renderer require('${moduleName}') after security hardening`);
  }
};

// Expose protected methods that allow the renderer process to use
// the ipcRenderer without exposing the entire object
let projectManagerActionHandler;
const pendingProjectManagerActions = [];
ipcRenderer.on('project-manager-action', (event, request) => {
  if (projectManagerActionHandler) projectManagerActionHandler(request);
  else if (pendingProjectManagerActions.length < 20) pendingProjectManagerActions.push(request);
});

contextBridge.exposeInMainWorld('electronAPI', {
  circosSettings: (action, parameters, deadline) => ipcRenderer.invoke('circos:settings', action, parameters, deadline),
  setCircosWindowVisibility: action => ipcRenderer.invoke('circos:set-window-visibility', action),
  listCircosGenomes: () => ipcRenderer.invoke('list-genome-windows'),
  getCircosGenome: windowId => ipcRenderer.invoke('get-circos-genome-data', windowId),
  getCircosTracks: request => ipcRenderer.invoke('get-circos-tracks', request),
  navigateFromCircos: target => ipcRenderer.invoke('circos-navigate', target),
  onCircosMenuAction: callback => ipcRenderer.on('circos-menu-action', (_event, action) => callback(action)),
  projectManagerAction: options => ipcRenderer.invoke('project-manager-action', options),
  onProjectManagerAction: callback => {
    projectManagerActionHandler = async request => {
      if (request.action !== 'manage_project') return callback(request);
      try {
        const result = await callback(request);
        ipcRenderer.send('project-manager-tool-result', request.requestId, result);
      } catch (error) {
        ipcRenderer.send('project-manager-tool-result', request.requestId, { success: false, error: error.message });
      }
    };
    for (const request of pendingProjectManagerActions.splice(0)) projectManagerActionHandler(request);
  },
  // Resource management APIs
  getLoadedResources: () => ipcRenderer.invoke('get-loaded-resources'),
  refreshResources: () => ipcRenderer.invoke('refresh-resources'),
  removeResource: resourceId => ipcRenderer.invoke('remove-resource', resourceId),
  exportResource: (resourceId, options) => ipcRenderer.invoke('export-resource', resourceId, options),
  openResourceInBrowser: resourceId => ipcRenderer.invoke('open-resource-in-browser', resourceId),

  // File operations
  selectAndLoadFile: () => ipcRenderer.invoke('select-and-load-file'),
  showOpenFileDialog: options => ipcRenderer.invoke('show-open-file-dialog', options),
  beginGenomeOpen: filePath => ipcRenderer.invoke('begin-genome-open', filePath),
  finishGenomeOpen: () => ipcRenderer.send('finish-genome-open'),
  getSelectedFileInfo: filePath => ipcRenderer.invoke('get-file-info', filePath),
  authorizeFileLoad: (filePath, toolName) => ipcRenderer.invoke('authorize-file-load', filePath, toolName),

  // Directory selection for benchmark
  showDirectoryDialog: options => ipcRenderer.invoke('show-directory-dialog', options),

  // File save dialog for exports
  showSaveDialog: options => ipcRenderer.invoke('show-save-dialog', options),
  writeFile: (filePath, content, commitNotAfter, sourceGenomePath) =>
    ipcRenderer.invoke('write-file', filePath, content, commitNotAfter, sourceGenomePath),
  overwriteGenomeFile: payload => ipcRenderer.invoke('overwrite-genome-file', payload),
  writeNewFile: (filePath, content) => ipcRenderer.invoke('write-file', filePath, content, undefined, undefined, true),
  captureScreenshot: options => ipcRenderer.invoke('screenshot:capture', options),
  openImageFile: options => ipcRenderer.invoke('open-image-file', options),

  // Project Manager APIs
  selectProjectDirectory: () => ipcRenderer.invoke('selectProjectDirectory'),
  getGenomeCacheStatus: () => ipcRenderer.invoke('genome-cache:status'),
  getProjectDefaults: () => ipcRenderer.invoke('project-defaults:read'),
  chooseProjectDefaultDirectory: () => ipcRenderer.invoke('project-defaults:choose-directory'),
  updateProjectDefaults: patch => ipcRenderer.invoke('project-defaults:update', patch),
  openProjectStorageMaintenance: () => ipcRenderer.invoke('project-defaults:open-maintenance'),
  selectProjectFile: () => ipcRenderer.invoke('selectProjectFile'),
  selectMultipleFiles: () => ipcRenderer.invoke('selectMultipleFiles'),
  // Resolve the on-disk path of a dropped File object (Electron >= 32 removed File.path)
  getPathForFile: file => webUtils.getPathForFile(file),
  createProjectDirectory: (location, projectName) =>
    ipcRenderer.invoke('createProjectDirectory', location, projectName),
  loadProjectFile: filePath => ipcRenderer.invoke('loadProjectFile', filePath),
  openFileInMainWindow: filePath => ipcRenderer.invoke('openFileInMainWindow', filePath),
  openProjectFile: (filePath, options) => ipcRenderer.invoke('openProjectFile', filePath, options),
  openFolderInExplorer: folderPath => ipcRenderer.invoke('openFolderInExplorer', folderPath),
  showItemInFolder: filePath => ipcRenderer.invoke('showItemInFolder', filePath),
  moveFileInProject: (currentPath, projectName, targetFolderPath) =>
    ipcRenderer.invoke('moveFileInProject', currentPath, projectName, targetFolderPath),
  renameFileInProject: (currentPath, newFileName) =>
    ipcRenderer.invoke('renameFileInProject', currentPath, newFileName),
  scanProjectFolder: (projectPath, existingFileIds, existingFolderStructure) =>
    ipcRenderer.invoke('scanProjectFolder', projectPath, existingFileIds, existingFolderStructure),
  watchProjectDirectory: (projectId, projectPath) =>
    ipcRenderer.invoke('project-directory-watch:start', { projectId, projectPath }),
  unwatchProjectDirectory: () => ipcRenderer.invoke('project-directory-watch:stop'),
  onProjectDirectoryChanged: listener => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('project-directory-changed', wrapped);
    return () => ipcRenderer.removeListener('project-directory-changed', wrapped);
  },

  // Project file locking APIs
  lockProjectFile: filePath => ipcRenderer.invoke('lockProjectFile', filePath),
  unlockProjectFile: (filePath, lockId) => ipcRenderer.invoke('unlockProjectFile', filePath, lockId),

  // Path utilities
  getDocumentsPath: () => ipcRenderer.invoke('getDocumentsPath'),
  getProjectDirectoryName: () => ipcRenderer.invoke('getProjectDirectoryName'),
  createProjectFolder: (projectId, folderName) => ipcRenderer.invoke('createProjectFolder', projectId, folderName),
  patchProjectCatalog: patch => ipcRenderer.invoke('saveProjectsData', patch),
  loadProjectsData: () => ipcRenderer.invoke('loadProjectsData'),
  getProjectStorageHealth: () => ipcRenderer.invoke('getProjectStorageHealth'),
  listProjectRevisions: (projectId, limit) => ipcRenderer.invoke('listProjectRevisions', projectId, limit),
  restoreProjectRevision: (projectId, targetVersion, expectedRevision) =>
    ipcRenderer.invoke('restoreProjectRevision', projectId, targetVersion, expectedRevision),
  compactProjectStorage: options => ipcRenderer.invoke('compactProjectStorage', options),
  switchProjectStorageBackend: action => ipcRenderer.invoke('switchProjectStorageBackend', action),
  getProjectHistory: (projectId, filter) => ipcRenderer.invoke('getProjectHistory', projectId, filter),
  exportProjectHandoffBundle: (projectId, options) =>
    ipcRenderer.invoke('exportProjectHandoffBundle', projectId, options),
  importProjectHandoffBundle: options => ipcRenderer.invoke('importProjectHandoffBundle', options),
  getChatSessionStorageHealth: () => ipcRenderer.invoke('storage:chat-sessions:health'),
  switchChatSessionStorage: action => ipcRenderer.invoke('storage:chat-sessions:switch', action),
  getLongTermMemoryHealth: options => ipcRenderer.invoke('memory:health', options),
  listLongTermMemories: options => ipcRenderer.invoke('memory:list', options),
  getLongTermMemory: options => ipcRenderer.invoke('memory:get', options),
  addLongTermMemory: entry => ipcRenderer.invoke('memory:add', entry),
  upsertLongTermMemory: entry => ipcRenderer.invoke('memory:upsert', entry),
  updateLongTermMemory: entry => ipcRenderer.invoke('memory:update', entry),
  reviewLongTermMemory: options => ipcRenderer.invoke('memory:review', options),
  archiveLongTermMemory: id => ipcRenderer.invoke('memory:archive', id),
  restoreLongTermMemory: id => ipcRenderer.invoke('memory:restore', id),
  deleteLongTermMemory: id => ipcRenderer.invoke('memory:delete', id),
  clearLongTermMemories: options => ipcRenderer.invoke('memory:clear', options),
  classifyLongTermMemory: options => ipcRenderer.invoke('memory:classify', options),
  listLongTermMemoryRevisions: options => ipcRenderer.invoke('memory:revisions', options),
  rollbackLongTermMemory: options => ipcRenderer.invoke('memory:rollback', options),
  findDuplicateMemories: options => ipcRenderer.invoke('memory:find-duplicates', options),
  mergeLongTermMemories: options => ipcRenderer.invoke('memory:merge', options),
  bulkUpdateLongTermMemories: options => ipcRenderer.invoke('memory:bulk-update', options),
  unlinkProjectMemories: options => ipcRenderer.invoke('memory:unlink-project', options),
  getProjectMemoryCounts: options => ipcRenderer.invoke('memory:project-counts', options),
  listMemoryFacets: options => ipcRenderer.invoke('memory:list-facets', options),
  listKnowledgeProjects: () => ipcRenderer.invoke('memory:list-projects'),
  syncProjectKnowledgeFolder: projectId => ipcRenderer.invoke('memory:sync-project-folder', projectId),
  searchLongTermMemories: options => ipcRenderer.invoke('memory:search', options),
  recallLongTermMemories: options => ipcRenderer.invoke('memory:recall', options),
  exportLongTermMemories: options => ipcRenderer.invoke('memory:export', options),
  importLongTermMemories: options => ipcRenderer.invoke('memory:import', options),
  importCitationBookmarksToKnowledge: options => ipcRenderer.invoke('memory:import-bookmarks', options),
  openKnowledgeBaseManager: options => ipcRenderer.invoke('memory:open-manager', options),
  navigateKnowledgeProvenance: provenance => ipcRenderer.invoke('memory:navigate-provenance', provenance),
  onKnowledgeChanged: listener => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('knowledge:changed', wrapped);
    return () => ipcRenderer.removeListener('knowledge:changed', wrapped);
  },
  onKnowledgeFocusFilter: listener => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('knowledge:focus-filter', wrapped);
    return () => ipcRenderer.removeListener('knowledge:focus-filter', wrapped);
  },
  saveProjectSettings: settings => ipcRenderer.invoke('saveProjectSettings', settings),
  loadProjectSettings: () => ipcRenderer.invoke('loadProjectSettings'),

  // Enhanced File Opening APIs
  checkMainWindowStatus: () => ipcRenderer.invoke('checkMainWindowStatus'),
  createNewMainWindow: (filePath, options) => ipcRenderer.invoke('createNewMainWindow', filePath, options),

  // File Save APIs
  saveFile: (fileName, content) => ipcRenderer.invoke('saveFile', fileName, content),
  chooseProjectSavePath: fileName => ipcRenderer.invoke('saveProjectFile', fileName, null, true),
  saveProjectFile: (fileName, content) => ipcRenderer.invoke('saveProjectFile', fileName, content),
  saveProjectFileDirect: (filePath, content, createOnly = false) =>
    ipcRenderer.invoke('saveProjectFileDirect', filePath, content, createOnly),
  createTempFile: (fileName, content) => ipcRenderer.invoke('createTempFile', fileName, content),
  previewProjectFile: filePath => ipcRenderer.invoke('project-file-preview', filePath),
  getFileInfo: filePath => ipcRenderer.invoke('getFileInfo', filePath),
  checkFileExists: filePath => ipcRenderer.invoke('checkFileExists', filePath),
  checkFilesExist: filePaths => ipcRenderer.invoke('checkFilesExist', filePaths),
  openFileInExternalEditor: filePath => ipcRenderer.invoke('openFileInExternalEditor', filePath),
  getAppPaths: () => ipcRenderer.invoke('get-app-paths'),
  getLocaleData: (language, namespace) => ipcRenderer.invoke('get-locale-data', language, namespace),
  getLocaleLanguages: () => ipcRenderer.invoke('get-locale-languages'),
  getCurrentLanguage: () => ipcRenderer.invoke('i18n:getCurrentLanguage'),
  changeLanguage: language => ipcRenderer.invoke('i18n:changeLanguage', language),
  onLanguageChanged: callback => {
    const listener = (_event, language) => callback(language);
    ipcRenderer.on('language-changed', listener);
    return () => ipcRenderer.removeListener('language-changed', listener);
  },
  getWindowId: () => ipcRenderer.invoke('get-window-id'),
  getWindowTabs: () => ipcRenderer.invoke('window-tabs:list'),
  switchWindowTab: windowId => ipcRenderer.invoke('window-tabs:switch', windowId),
  detachWindowTab: windowId => ipcRenderer.invoke('window-tabs:detach', windowId),
  beginWindowTabDrag: (windowId, dragId, offset) =>
    ipcRenderer.invoke('window-tabs:drag-start', windowId, dragId, offset),
  hoverWindowTabDrag: targetIndex => ipcRenderer.invoke('window-tabs:drag-over', targetIndex),
  endWindowTabDrag: (dragId, cancelled) => ipcRenderer.invoke('window-tabs:drag-end', dragId, cancelled),
  detachWindowTabAt: (windowId, screenPoint, dragId) =>
    ipcRenderer.invoke('window-tabs:detach-at', windowId, screenPoint, dragId),
  reorderWindowTab: (windowId, targetIndex) => ipcRenderer.invoke('window-tabs:reorder', windowId, targetIndex),
  attachWindowTabToCurrent: (windowId, targetIndex, dragId) =>
    ipcRenderer.invoke('window-tabs:attach-to-window', windowId, targetIndex, dragId),
  closeWindowTab: windowId => ipcRenderer.invoke('window-tabs:close', windowId),
  toggleWindowTabFullScreen: () => ipcRenderer.invoke('window-tabs:toggle-fullscreen'),
  attachAllGenomeWindows: () => ipcRenderer.invoke('window-tabs:attach-all'),
  createWindowLevelTab: () => ipcRenderer.invoke('window-tabs:new-tab'),
  showNewTabMenu: options => ipcRenderer.invoke('window-tabs:new-tab-menu', options),
  showWindowTabContextMenu: options => ipcRenderer.invoke('window-tabs:context-menu', options),
  onWindowTabDragState: listener => {
    const wrapped = (_event, state) => listener(state);
    ipcRenderer.on('window-tabs:drag-state', wrapped);
    return () => ipcRenderer.removeListener('window-tabs:drag-state', wrapped);
  },
  settingsDocument: (action, payload) => ipcRenderer.invoke('settings-document:action', action, payload),
  documentTabAction: (action, id, payload) => ipcRenderer.invoke('document-tabs:action', action, id, payload),
  onDocumentTabsUpdated: listener => ipcRenderer.on('document-tabs-updated', (_event, tabs) => listener(tabs)),
  popupApplicationMenu: position => ipcRenderer.invoke('window-chrome:popup-menu', position),
  setTitleBarOverlay: options => ipcRenderer.invoke('window-chrome:set-titlebar-overlay', options),
  onWindowTabsUpdated: listener => {
    ipcRenderer.on('window-tabs-updated', listener);
  },
  loadConfigData: () => ipcRenderer.invoke('config:load'),
  saveConfigData: config => ipcRenderer.invoke('config:save', config),
  checkGeneResearchReport: (geneSymbol, options) =>
    ipcRenderer.invoke('check-gene-research-report', geneSymbol, options),
  saveGeneResearchReport: (geneSymbol, report, options) =>
    ipcRenderer.invoke('save-gene-research-report', geneSymbol, report, options),
  readGeneResearchReport: (geneSymbol, options) => ipcRenderer.invoke('read-gene-research-report', geneSymbol, options),
  openGeneResearchReport: (geneSymbol, options) => ipcRenderer.invoke('open-gene-research-report', geneSymbol, options),
  readDgrReportAttachment: (genomePath, taskId, sourceSha256) =>
    ipcRenderer.invoke('read-dgr-report-attachment', genomePath, taskId, sourceSha256),
  loadSidecarFile: (genomePath, sourceSha256) => ipcRenderer.invoke('load-sidecar-file', genomePath, sourceSha256),
  saveSidecarFile: (genomePath, data, sourceSha256, commitNotAfter) =>
    ipcRenderer.invoke('save-sidecar-file', genomePath, data, sourceSha256, commitNotAfter),
  checkSidecarFile: (genomePath, sourceSha256) => ipcRenderer.invoke('check-sidecar-file', genomePath, sourceSha256),
  deletePhysicalFile: filePath => ipcRenderer.invoke('deletePhysicalFile', filePath),
  trashPhysicalFile: filePath => ipcRenderer.invoke('trashPhysicalFile', filePath),
  updateRecentProjects: recentProjects => ipcRenderer.invoke('updateRecentProjects', recentProjects),

  // File copying APIs
  copyFileToProject: (sourcePath, projectId, folderPath) =>
    ipcRenderer.invoke('copyFileToProject', sourcePath, projectId, folderPath),

  // New project structure APIs
  createNewProjectStructure: (location, projectName, templateId, options) =>
    ipcRenderer.invoke('createNewProjectStructure', location, projectName, templateId, options),
  getProjectPrimersForFile: filePath => ipcRenderer.invoke('project:get-primers-for-file', filePath),
  saveProjectToSpecificFile: (filePath, content) => ipcRenderer.invoke('saveProjectToSpecificFile', filePath, content),
  saveProjectAs: defaultProjectName => ipcRenderer.invoke('saveProjectAs', defaultProjectName),
  checkProjectExists: (directory, projectName) => ipcRenderer.invoke('checkProjectExists', directory, projectName),
  copyProject: (sourceProjectFile, sourceDataFolder, targetDirectory, projectName) =>
    ipcRenderer.invoke('copyProject', sourceProjectFile, sourceDataFolder, targetDirectory, projectName),

  // Communication with main window
  sendToMainWindow: (channel, data) => ipcRenderer.invoke('send-to-main-window', channel, data),

  // Debug Tools API
  openDebugTool: fileName => ipcRenderer.invoke('openDebugTool', fileName),

  // Window management
  closeWindow: () => ipcRenderer.send('close-resource-manager'),

  // Plugin management APIs
  scanPluginDirectory: () => ipcRenderer.invoke('scan-plugin-directory'),
  loadPluginMetadata: pluginPath => ipcRenderer.invoke('load-plugin-metadata', pluginPath),
  approveWorkingDirectory: (directoryPath, options) =>
    ipcRenderer.invoke('approve-working-directory', directoryPath, options),

  // Event listeners
  onResourceUpdate: callback => {
    ipcRenderer.on('resource-update', callback);
  },

  onResourceRemoved: callback => {
    ipcRenderer.on('resource-removed', callback);
  },

  onResourceAdded: callback => {
    ipcRenderer.on('resource-added', callback);
  },

  onMenuAction: callback => {
    if (typeof callback !== 'function') {
      return;
    }
    safeIpcRenderer.on('tool-menu-action', (event, action, data) => {
      callback(action, data);
    });
  },

  // Project Manager specific event listeners
  onCreateNewProject: callback => {
    ipcRenderer.on('create-new-project', callback);
  },

  onLoadProjectFromMenu: callback => {
    ipcRenderer.on('load-project-from-menu', (event, filePath) => callback(filePath));
  },

  // Remove listeners
  removeAllListeners: channel => {
    safeIpcRenderer.removeAllListeners(channel);
  },

  // Genomic Data Download APIs
  selectDirectory: () => ipcRenderer.invoke('selectDirectory'),
  downloadFile: (url, outputPath, projectInfo) => ipcRenderer.invoke('downloadFile', url, outputPath, projectInfo),
  getCurrentProject: () => ipcRenderer.invoke('getCurrentProject'),
  setActiveProject: projectInfo => ipcRenderer.invoke('setActiveProject', projectInfo),
  onActiveProjectChanged: callback => {
    const listener = (_event, projectInfo) => callback(projectInfo);
    ipcRenderer.on('active-project-changed', listener);
    return () => ipcRenderer.removeListener('active-project-changed', listener);
  },

  // Project opening options
  showProjectOpenDialog: projectName => ipcRenderer.invoke('show-project-open-dialog', projectName),
  openProjectInNewProcess: filePath => ipcRenderer.invoke('open-project-in-new-process', filePath),

  // Event listeners for genomic downloader
  onSetDownloadType: callback => {
    ipcRenderer.on('set-download-type', (event, downloadType) => {
      callback(downloadType);
    });
  },

  onSetActiveProject: callback => {
    ipcRenderer.on('set-active-project', (event, projectInfo) => {
      callback(projectInfo);
    });
  },

  // Window close handling
  onBeforeWindowClose: callback => {
    ipcRenderer.on('before-window-close', callback);
  },

  // File reading API for project manager
  readFile: filePath => ipcRenderer.invoke('read-file', filePath),

  // BAM reader APIs
  getSamReadsForRange: (filePath, chromosome, start, end, settings, requestId) =>
    ipcRenderer.invoke('sam-reader:get-region', filePath, chromosome, start, end, settings, requestId),
  cancelSamRegionQuery: requestId => ipcRenderer.invoke('sam-reader:cancel-region', requestId),

  bamReader: {
    initialize: (filePath, options) => ipcRenderer.invoke('bam-reader:initialize', filePath, options),
    getRecordsForRange: (readerId, chromosome, start, end, settings, requestId) =>
      ipcRenderer.invoke('bam-reader:get-records-for-range', readerId, chromosome, start, end, settings, requestId),
    getDepthForRange: (readerId, chromosome, start, end, viewport, settings, requestId) =>
      ipcRenderer.invoke(
        'bam-reader:get-depth-for-range',
        readerId,
        chromosome,
        start,
        end,
        viewport,
        settings,
        requestId
      ),
    cancelRangeQuery: (readerId, requestId) => ipcRenderer.invoke('bam-reader:cancel-range-query', readerId, requestId),
    destroy: readerId => ipcRenderer.invoke('bam-reader:destroy', readerId),
  },

  // BLAST local runtime APIs
  blast: {
    detectInstallation: () => ipcRenderer.invoke('blast:detect-installation'),
    runCommand: options => ipcRenderer.invoke('blast:run-command', options),
    selectExecutable: () => ipcRenderer.invoke('blast:select-executable'),
    verifyExecutable: executablePath => ipcRenderer.invoke('blast:verify-executable', executablePath),
  },

  // Plugin path resolution APIs
  getPluginPaths: () => ipcRenderer.invoke('get-plugin-paths'),
  ensureDirectory: dirPath => ipcRenderer.invoke('ensure-directory', dirPath),
  listPlugins: pluginPath => ipcRenderer.invoke('list-plugins', pluginPath),

  // Plugin file loading APIs
  selectPluginFile: () => ipcRenderer.invoke('select-plugin-file'),
  projectPluginVersions: () => ipcRenderer.invoke('plugins:project-versions'),
  projectPluginEnvironmentStatus: options => ipcRenderer.invoke('plugins:project-environment-status', options),
  restoreProjectPluginEnvironment: options => ipcRenderer.invoke('plugins:restore-project-environment', options),
  clearProjectPluginEnvironment: options => ipcRenderer.invoke('plugins:clear-project-environment', options),
  syncMarketplaceSources: sources => ipcRenderer.invoke('plugins:sync-marketplace-sources', sources),
  pluginEnvironments: {
    snapshot: () => ipcRenderer.invoke('plugins:environments-snapshot'),
    subscribe: callback => {
      const listener = (_event, revision) => callback(revision);
      ipcRenderer.on('plugin-environments:changed', listener);
      return () => ipcRenderer.removeListener('plugin-environments:changed', listener);
    },
  },
  pluginInstallations: {
    snapshot: legacy => ipcRenderer.invoke('plugin-installations:snapshot', legacy),
    commit: change => ipcRenderer.invoke('plugin-installations:commit', change),
    subscribe: callback => {
      const listener = (_event, revision) => callback(revision);
      ipcRenderer.on('plugin-installations:changed', listener);
      return () => ipcRenderer.removeListener('plugin-installations:changed', listener);
    },
  },
  readLocalPluginPackage: () => ipcRenderer.invoke('read-local-plugin-package'),
  getPluginFileInfo: filePath => ipcRenderer.invoke('get-plugin-file-info', filePath),
  backupPluginPackage: options => ipcRenderer.invoke('backup-plugin-package', options),
  restorePluginPackage: options => ipcRenderer.invoke('restore-plugin-package', options),
  inspectPluginPackage: options => ipcRenderer.invoke('inspect-plugin-package', options),
  readPluginFile: filePath => ipcRenderer.invoke('read-plugin-file', filePath),
  checkPluginFileExists: filePath => ipcRenderer.invoke('check-file-exists', filePath),
  extractPluginZip: zipPath => ipcRenderer.invoke('extract-plugin-zip', zipPath),
  copyPluginDirectory: (sourcePath, destPath) => ipcRenderer.invoke('copy-plugin-directory', sourcePath, destPath),
  copyPluginFile: (sourcePath, destPath) => ipcRenderer.invoke('copy-plugin-file', sourcePath, destPath),
  writePluginFile: (filePath, content) => ipcRenderer.invoke('write-plugin-file', filePath, content),

  // Plugin installation and persistence APIs
  writePluginFiles: options => ipcRenderer.invoke('write-plugin-files', options),
  loadPluginFromDisk: options => ipcRenderer.invoke('load-plugin-from-disk', options),
  deletePluginFiles: options => ipcRenderer.invoke('delete-plugin-files', options),

  // Utility Tools APIs
  downloadInternetFile: options => ipcRenderer.invoke('download-internet-file', options),
  cancelInternetDownload: requestId => ipcRenderer.invoke('cancel-internet-download', requestId),
  openMarkdownViewer: options => ipcRenderer.invoke('open-markdown-viewer', options),
  writeMarkdownFile: options => ipcRenderer.invoke('write-markdown-file', options),
  readDocument: options => ipcRenderer.invoke('read-document', options),
  parseChatAttachment: options => ipcRenderer.invoke('parse-chat-attachment', options),
  openCliConsole: () => ipcRenderer.invoke('open-cli-console'),

  // Dynamic tool registry APIs
  getToolRegistrySnapshot: () => ipcRenderer.invoke('tool-registry:get-snapshot'),
  getToolRegistryMetadata: () => ipcRenderer.invoke('tool-registry:get-metadata'),
  getToolDefinition: toolName => ipcRenderer.invoke('tool-registry:get-tool', toolName),
  reloadToolRegistry: () => ipcRenderer.invoke('tool-registry:reload'),
  onToolRegistryUpdated: callback => {
    if (typeof callback !== 'function') {
      return;
    }
    safeIpcRenderer.on('tool-registry-updated', (event, snapshot) => {
      callback(snapshot);
    });
  },

  // Agent skill registry APIs
  getSkillRegistrySnapshot: () => ipcRenderer.invoke('skill-registry:get-snapshot'),
  getSkillRegistryMetadata: () => ipcRenderer.invoke('skill-registry:get-metadata'),
  getSkill: (skillId, experimentId) => ipcRenderer.invoke('skill-registry:get-skill', skillId, experimentId),
  getSkillResource: (skillId, resourcePath) => ipcRenderer.invoke('skill-registry:get-resource', skillId, resourcePath),
  getSkillRaw: skillId => ipcRenderer.invoke('skill-registry:get-raw', skillId),
  listSkillTemplates: () => ipcRenderer.invoke('skill-registry:list-templates'),
  validateSkillDraft: draft => ipcRenderer.invoke('skill-registry:validate-draft', draft),
  saveUserSkill: options => ipcRenderer.invoke('skill-registry:save', options),
  forkSkill: (sourceId, options) => ipcRenderer.invoke('skill-registry:fork', sourceId, options),
  deleteUserSkill: skillId => ipcRenderer.invoke('skill-registry:delete', skillId),
  importSkill: options => ipcRenderer.invoke('skill-registry:import', options),
  exportSkill: options => ipcRenderer.invoke('skill-registry:export', options),
  openSkillsManager: options => ipcRenderer.invoke('skill-registry:open-manager', options),
  reloadSkillRegistry: () => ipcRenderer.invoke('skill-registry:reload'),
  openUserSkillsFolder: () => ipcRenderer.invoke('skill-registry:open-user-folder'),
  onSkillRegistryUpdated: callback => {
    if (typeof callback !== 'function') {
      return () => {};
    }
    const wrapped = (_event, snapshot) => callback(snapshot);
    ipcRenderer.on('skill-registry-updated', wrapped);
    return () => ipcRenderer.removeListener('skill-registry-updated', wrapped);
  },
  onSkillsManagerFocusFilter: callback => {
    if (typeof callback !== 'function') {
      return () => {};
    }
    const wrapped = (_event, payload) => callback(payload);
    ipcRenderer.on('skills-manager:focus-filter', wrapped);
    return () => ipcRenderer.removeListener('skills-manager:focus-filter', wrapped);
  },

  // Experimental Protocol registry APIs
  getProtocolRegistrySnapshot: () => ipcRenderer.invoke('protocol-registry:get-snapshot'),
  getProtocol: protocolId => ipcRenderer.invoke('protocol-registry:get', protocolId),
  saveUserProtocol: (protocol, options) => ipcRenderer.invoke('protocol-registry:save', protocol, options),
  saveUserProtocolsBatch: (protocols, options) =>
    ipcRenderer.invoke('protocol-registry:save-batch', protocols, options),
  forkProtocol: (sourceId, overrides) => ipcRenderer.invoke('protocol-registry:fork', sourceId, overrides),
  deleteUserProtocol: protocolId => ipcRenderer.invoke('protocol-registry:delete', protocolId),
  reloadProtocolRegistry: () => ipcRenderer.invoke('protocol-registry:reload'),
  importProtocols: options => ipcRenderer.invoke('protocol-registry:import', options),
  cancelProtocolExtraction: () => ipcRenderer.invoke('protocol-registry:cancel-ai-extract'),
  extractProtocolWithAI: input => ipcRenderer.invoke('protocol-registry:ai-extract', input),
  pickAndParseProtocolPdfs: options => ipcRenderer.invoke('protocol-registry:pick-pdf-files', options),
  parseProtocolPdfBuffers: files => ipcRenderer.invoke('protocol-registry:parse-pdf-buffers', files),
  exportProtocols: options => ipcRenderer.invoke('protocol-registry:export', options),
  openUserProtocolsFolder: () => ipcRenderer.invoke('protocol-registry:open-user-folder'),
  openProtocolManager: options => ipcRenderer.invoke('protocol-registry:open-manager', options),
  onProtocolRegistryUpdated: callback => {
    if (typeof callback !== 'function') {
      return () => {};
    }
    const wrapped = (_event, snapshot) => callback(snapshot);
    ipcRenderer.on('protocol-registry-updated', wrapped);
    return () => ipcRenderer.removeListener('protocol-registry-updated', wrapped);
  },
  onProtocolManagerFocusFilter: callback => {
    if (typeof callback !== 'function') {
      return () => {};
    }
    const wrapped = (_event, payload) => callback(payload);
    ipcRenderer.on('protocol-manager:focus-filter', wrapped);
    return () => ipcRenderer.removeListener('protocol-manager:focus-filter', wrapped);
  },

  // Gene Attachments APIs
  selectAttachmentFiles: options => ipcRenderer.invoke('select-attachment-files', options),
  copyAttachmentFile: (sourcePath, targetDir, filename) =>
    ipcRenderer.invoke('copy-attachment-file', sourcePath, targetDir, filename),
  deleteAttachmentFile: filePath => ipcRenderer.invoke('delete-attachment-file', filePath),
  openAttachmentFile: filePath => ipcRenderer.invoke('open-attachment-file', filePath),
  getAttachmentsStoragePath: () => ipcRenderer.invoke('get-attachments-storage-path'),

  // MCP Server APIs
  dgrMcpRequest: request => ipcRenderer.invoke('dgr-mcp-request', request),
  uploadDgrResearchDocument: options => ipcRenderer.invoke('dgr-upload-research-document', options),
  archiveDgrTaskResult: options => ipcRenderer.invoke('archive-dgr-task-result', options),
  openDgrJsonViewer: options => ipcRenderer.invoke('open-dgr-json-viewer', options),
  invoke: (channel, ...args) => {
    if (allowedInvokeChannels.includes(channel)) {
      return ipcRenderer.invoke(channel, ...args);
    }
  },
  on: (channel, callback) => {
    if (allowedListenChannels.includes(channel)) {
      ipcRenderer.on(channel, (event, ...args) => callback(...args));
    }
  },

  // Event listener for markdown viewer content loading
  onLoadMarkdown: callback => {
    ipcRenderer.on('load-markdown', (event, data) => callback(data));
  },

  // Event listener for download progress
  onDownloadProgress: callback => {
    ipcRenderer.on('download-progress', (event, data) => callback(data));
  },

  // Expose ipcRenderer for menu system event handling
  ipcRenderer: {
    on: (channel, listener) => {
      safeIpcRenderer.on(channel, listener);
    },
    send: (channel, ...args) => {
      safeIpcRenderer.send(channel, ...args);
    },
    invoke: (channel, ...args) => {
      return safeIpcRenderer.invoke(channel, ...args);
    },
    removeListener: (channel, listener) => {
      safeIpcRenderer.removeListener(channel, listener);
    },
    removeAllListeners: channel => {
      safeIpcRenderer.removeAllListeners(channel);
    },

    // ===========================================================================
    // Application Infrastructure APIs (P1 — contextIsolation migration)
    // ===========================================================================

    // Locale data loading (replaces fs-based loading in renderer)
    getLocaleData: (language, namespace) => ipcRenderer.invoke('get-locale-data', language, namespace),

    // List available locale languages
    getLocaleLanguages: () => ipcRenderer.invoke('get-locale-languages'),

    // Application paths (replaces __dirname usage in renderer)
    getAppPaths: () => ipcRenderer.invoke('get-app-paths'),

    // DOMPurify configuration (for sanitization in contextIsolation mode)
    getSanitizerConfig: () => ipcRenderer.invoke('get-sanitizer-config'),

    // Notification relay (for error reporting from main process)
    onAppNotification: callback => {
      const validTypes = ['error', 'warning', 'info', 'success'];
      ipcRenderer.on('app-notification', (event, data) => {
        if (validTypes.includes(data.type)) {
          callback(data);
        }
      });
    },
  },
});

// Provide access to node process information (for development)
// Sandboxed preloads cannot require npm packages. Keep the synchronous plugin
// resolver contract while delegating these bounded, in-memory operations to main.
const pluginVersionOperation = (operation, args) => {
  const result = ipcRenderer.sendSync('plugin-version-operation', operation, args);
  if (!result?.success) throw new Error(result?.error || 'Plugin version operation failed');
  return result.value;
};

contextBridge.exposeInMainWorld('nodeAPI', {
  pluginVersions: {
    compare: (a, b) => pluginVersionOperation('compare', [a, b]),
    validRange: range => pluginVersionOperation('validRange', [range]),
    satisfies: (version, range) => pluginVersionOperation('satisfies', [version, range]),
  },
  platform: process.platform,
  version: process.version,
  // Forwarded from the main process via webPreferences.additionalArguments.
  // Read synchronously by the renderer's debug-logging gate before any module
  // script runs, so it cannot use async IPC.
  isDevelopment: process.argv.includes('--codexomics-dev'),
});

contextBridge.exposeInMainWorld('ipcRenderer', safeIpcRenderer);
contextBridge.exposeInMainWorld('require', safeRequire);
contextBridge.exposeInMainWorld('path', safePath);
contextBridge.exposeInMainWorld('os', safeOs);

console.log('Resource Manager preload script loaded');
