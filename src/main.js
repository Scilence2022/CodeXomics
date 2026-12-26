'use strict';

const { app, BrowserWindow, dialog, ipcMain, nativeTheme, session } = require('electron');

const path = require('path');
const fs = require('fs');

const codeXomicsRPC = require('./codexomics-rpc');
const VERSION_INFO = require('./version');
const i18n = require('./i18n/i18n-main');

// =============================================================================
// Extracted module imports
// =============================================================================
const wr = require('./main/window-registry');
const mb = require('./main/menu-builder');
const wm = require('./main/window-management');
const wt = require('./main/window-tabs');
const workspaceHostManager = require('./main/workspace-host-manager');
const mcp = require('./main/mcp-lifecycle');
const { registerIpcHandlers, readInterfaceLanguage } = require('./main/ipc-handlers');
const { registerProjectIpcHandlers } = require('./main/project-ipc');
const { registerStorageMemoryIpcHandlers } = require('./main/ipc-storage-memory');
const {
  registerRendererContentSecurityPolicy,
  rememberApprovedPath,
  assertAllowedFileAccess,
} = require('./main/security-utils');
const { isGenomeSource } = require('./main/genome-source');
const { createGenomeFileTabs } = require('./main/genome-file-tabs');
const logging = require('./main/logging');
const { initUpdater } = require('./main/updater');
const { ToolGateway } = require('./main/tool-gateway');
const { HeadlessGenomeClient } = require('./main/headless-genome-client');
const { CliControlServer } = require('./main/cli-control-server');
const { ToolRegistryService } = require('./main/tool-registry-service');
const { registerCliConsole } = require('./main/cli-console');

// =============================================================================
// Crash capture + structured logging — initialize as early as possible so that
// startup errors and native crashes are recorded. console.* in the main process
// is routed to a rotating log file from here on.
// =============================================================================
logging.startCrashReporter();
logging.initLogging();

// =============================================================================
// Application constants
// =============================================================================
const APP_NAME = VERSION_INFO.appName;
const PROJECT_DIRECTORY_NAME = 'CodeXomics Projects';
const { MCP_SETTINGS_DEFAULTS } = mcp;

// =============================================================================
// Application state (owned by main orchestrator, shared via deps)
// =============================================================================
let mainWindow = null;

// Unified Claude MCP Server
let unifiedMCPServer = null;
let unifiedServerStatus = 'stopped'; // 'stopped', 'starting', 'running', 'stopping'

// Tool menu templates
const toolMenuTemplates = new Map();

// Active window tracking
const currentActiveWindow = null;

// Queue for files opened before app is ready
const fileOpenQueue = [];
const genomeFileTabs = createGenomeFileTabs(wr.windowRegistry);

// Shared tool execution: the MCP server and the CLI control socket both reach
// genome windows through this gateway (see src/main/tool-gateway.js).
const headlessGenomeService = new HeadlessGenomeClient();
app.once('will-quit', event => {
  headlessGenomeService.close();
  const pending = require('./main/config-persistence').pendingConfigOperations();
  if (pending) {
    event.preventDefault();
    pending.then(() => app.quit());
  }
});
const toolGateway = new ToolGateway({
  getWindowRegistry: () => wr.windowRegistry,
  getFallbackWindow: () => wm.getCurrentMainWindow?.() || mainWindow,
  headlessGenomeService,
});
let toolRegistryService = null;
let cliControlServer = null;
let cliControlStatus = { status: 'starting', socketPath: null };
let cliConsole = null;

// =============================================================================
// Stub window creation functions (registered but not yet implemented)
// =============================================================================
function createResourceManagerWindow() {
  console.log('[Main] createResourceManagerWindow: not yet implemented');
}

function createDebugWindow() {
  console.log('[Main] createDebugWindow: not yet implemented');
}

// =============================================================================
// Helper functions
// =============================================================================

/**
 * Set up environment variables for system command execution.
 * Adds common BLAST+ installation paths to PATH and sets BLASTDB.
 */
function setupEnvironmentVariables() {
  console.log('[Main] Setting up environment variables for system command execution...');

  const os = require('os');
  const path = require('path');
  const fs = require('fs');

  // Get user's home directory
  const homeDir = os.homedir();

  // Common BLAST+ installation paths
  const commonBlastPaths = [
    '/usr/local/bin',
    '/usr/bin',
    '/opt/homebrew/bin',
    '/usr/local/blast+/bin',
    path.join(homeDir, 'Applications', 'blast+', 'bin'),
    path.join(homeDir, '.local', 'blast+', 'bin'),
    path.join(homeDir, '.local', 'bin'),
    '/opt/blast+/bin',
  ];

  // Add common BLAST+ paths to PATH
  const existingPath = process.env.PATH || '';
  const additionalPaths = commonBlastPaths.filter(blastPath => {
    try {
      return fs.existsSync(blastPath);
    } catch (error) {
      return false;
    }
  });

  if (additionalPaths.length > 0) {
    const newPath = additionalPaths.join(path.delimiter) + path.delimiter + existingPath;
    process.env.PATH = newPath;
    console.log('[Main] Added BLAST+ paths to environment:', additionalPaths);
  }

  // Set BLASTDB environment variable if not already set
  if (!process.env.BLASTDB) {
    const blastDbPath = path.join(homeDir, 'blast', 'db');
    process.env.BLASTDB = blastDbPath;
    console.log('[Main] Set BLASTDB environment variable:', blastDbPath);
  }

  // Log current environment for debugging
  console.log('[Main] Current PATH:', process.env.PATH);
  console.log('[Main] Current BLASTDB:', process.env.BLASTDB);
}

/**
 * Open a genome file in the main window.
 * @param {string} filePath - Path to the genome file to open
 */
function openGenomeFile(filePath) {
  console.log('[Main] Opening genome file:', filePath);

  // Validate file extension
  if (!isGenomeSource(filePath)) {
    console.warn('[Main] File is not a supported genome source:', filePath);
    return;
  }

  // Check if file exists
  if (!fs.existsSync(filePath)) {
    console.error('[Main] File not found:', filePath);
    dialog.showErrorBox('File Not Found', `The file "${filePath}" could not be found.`);
    return;
  }
  rememberApprovedPath(filePath);

  const targetWindow = wm.getCurrentMainWindow() || mainWindow;
  if (!targetWindow || targetWindow.isDestroyed()) {
    fileOpenQueue.push(filePath);
    return;
  }
  dispatchGenomeFile(filePath, targetWindow);
}

async function dispatchGenomeFile(filePath, source, useInitialTab = false) {
  try {
    await genomeFileTabs.open(filePath, () => {
      const tab = useInitialTab
        ? source
        : wm.createWindow({
            workspaceSourceWindow: source,
            preferCurrentWorkspace: true,
          });
      const send = () => {
        if (tab.isDestroyed()) return;
        tab.webContents.send('file-opened', filePath);
        tab.focus();
      };
      if (tab.webContents.isLoading()) tab.webContents.once('did-finish-load', send);
      else send();
      return tab;
    });
  } catch (error) {
    dialog.showErrorBox('Open File', error.message);
  }
}

async function processFileQueue() {
  const initial = mainWindow;
  if (!initial || initial.isDestroyed() || initial.webContents.isLoading()) return;
  const files = fileOpenQueue.splice(0);
  for (const [index, filePath] of files.entries()) {
    await dispatchGenomeFile(filePath, initial, index === 0);
  }
}

// =============================================================================
// Standalone IPC handlers (not in any extracted module)
// =============================================================================

// Handle getting project directory name
ipcMain.handle('getProjectDirectoryName', async () => {
  try {
    const documentsPath = app.getPath('documents');

    // Check which project directory exists
    const possibleNames = ['CodeXomics Projects', 'GenomeExplorer Projects', 'Genome Explorer Projects'];

    for (const name of possibleNames) {
      const testPath = path.join(documentsPath, name);
      if (fs.existsSync(testPath)) {
        console.log(`[Main] Found existing project directory: ${name}`);
        return { success: true, directoryName: name };
      }
    }

    // If none exist, use the default
    const defaultName = PROJECT_DIRECTORY_NAME;
    console.log(`[Main] Using default project directory name: ${defaultName}`);
    return { success: true, directoryName: defaultName };
  } catch (error) {
    console.error('[Main] Error getting project directory name:', error);
    return { success: false, error: error.message };
  }
});

// =============================================================================
// Dependency wiring helper
// =============================================================================

function buildModuleDeps() {
  return {
    // Core state (values captured at call time — use getters for mutable state below)
    mainWindow,
    currentActiveWindow,
    fileOpenQueue,
    toolMenuTemplates,

    // Shared tool execution
    toolGateway,
    headlessGenomeService,
    toolRegistryService,
    openCliConsoleWindow: () => cliConsole?.openCliConsoleWindow(),

    // Mutable state getters (always return live value when called)
    getUnifiedMCPServer: () => unifiedMCPServer,
    setUnifiedMCPServer: v => {
      unifiedMCPServer = v;
      wr.setDependencies({ unifiedMCPServer: v });
    },
    getUnifiedServerStatus: () => unifiedServerStatus,
    setUnifiedServerStatus: v => {
      unifiedServerStatus = v;
    },

    // Constants
    APP_NAME,
    VERSION_INFO,
    PROJECT_DIRECTORY_NAME,
    MCP_SETTINGS_DEFAULTS,
    i18n,
    onLanguageChange: language => {
      const windows = [
        ...BrowserWindow.getAllWindows(),
        ...workspaceHostManager.getToolDocuments(),
        ...Array.from(wr.windowRegistry.values(), entry => entry.window || entry),
      ];
      const contents = new Set([
        ...windows.map(win => win.webContents),
        ...(workspaceHostManager.getAllChatWebContents?.() || []),
      ]);
      for (const target of contents) {
        if (!target || target.isDestroyed()) continue;
        try {
          target.send('language-changed', language);
        } catch (error) {
          console.warn('[Main] Could not notify a window of the language change:', error);
        }
      }
      try {
        mb.refreshActiveMenu();
      } catch (error) {
        console.error('[Main] Could not rebuild the localized menu:', error);
      }
    },

    // Window registry
    windowRegistry: wr.windowRegistry,
    openGenomeTab: genomeFileTabs.open,
    pendingRegistrations: wr.pendingRegistrations,
    generateWindowId: wr.generateWindowId,
    registerGenomeWindow: wr.registerGenomeWindow,
    unregisterGenomeWindow: wr.unregisterGenomeWindow,
    cleanupWindowRegistration: wr.cleanupWindowRegistration,
    getWindowRegistryStatus: wr.getWindowRegistryStatus,
    syncWindowsWithMCPServer: wr.syncWindowsWithMCPServer,
    startWindowCleanupInterval: wr.startWindowCleanupInterval,
    stopWindowCleanupInterval: wr.stopWindowCleanupInterval,

    // Window-level genome tabs
    registerWindowTab: wt.registerWindowTab,
    unregisterWindowTab: wt.unregisterWindowTab,
    switchToWindowTab: wt.switchToWindowTab,
    detachWindowTab: wt.detachWindowTab,
    closeWindowTab: wt.closeWindowTab,
    attachAllWindowsToGroup: wt.attachAllWindowsToGroup,
    notifyWindowGenomeNameChanged: wt.notifyWindowGenomeNameChanged,

    // Window management (window creation functions)
    createWindow: wm.createWindow,
    getCurrentMainWindow: wm.getCurrentMainWindow,
    getCurrentActiveWindow: wm.getCurrentActiveWindow,
    setCurrentActiveWindow: wm.setCurrentActiveWindow,
    sendToCurrentMainWindow: wm.sendToCurrentMainWindow,
    getProjectManagerWindow: wm.getProjectManagerWindow,
    createProjectManagerWindow: wm.createProjectManagerWindow,
    createProtocolManagerWindow: wm.createProtocolManagerWindow,
    createSkillsManagerWindow: wm.createSkillsManagerWindow,
    createCircosWindow: wm.createCircosWindow,
    setCircosWindowVisibility: wm.setCircosWindowVisibility,
    accessCircosSettings: wm.accessCircosSettings,
    createBlastDownloaderWindow: wm.createBlastDownloaderWindow,
    createBlastConfigWindow: wm.createBlastConfigWindow,
    createProGenFixerWindow: wm.createProGenFixerWindow,
    createDeepGeneResearchWindow: wm.createDeepGeneResearchWindow,
    createChopchopWindow: wm.createChopchopWindow,
    createCustomExternalToolWindow: wm.createCustomExternalToolWindow,
    createGenomicDownloadWindow: wm.createGenomicDownloadWindow,
    createResourceManagerWindow,
    createDebugWindow,
    getCustomExternalToolsMenuItems: wm.getCustomExternalToolsMenuItems,
    arrangeWindowsOptimal: wm.arrangeWindowsOptimal,
    arrangeWindowsSideBySide: wm.arrangeWindowsSideBySide,
    arrangeMainWindowFocus: wm.arrangeMainWindowFocus,
    arrangeProjectManagerFocus: wm.arrangeProjectManagerFocus,
    arrangeWindowsVertical: wm.arrangeWindowsVertical,
    arrangeWindowsCascade: wm.arrangeWindowsCascade,
    resetWindowPositions: wm.resetWindowPositions,

    // Menu functions
    createMenu: mb.createMenu,
    createCircosPlotterMenu: mb.createCircosPlotterMenu,
    createWorkspacePanelMenu: mb.createWorkspacePanelMenu,
    createToolWindowMenu: mb.createToolWindowMenu,
    createProjectManagerMenu: mb.createProjectManagerMenu,
    createMCPServerManagerMenu: mb.createMCPServerManagerMenu,
    updateMCPServerMenu: mcp.updateMCPServerMenu,

    // MCP lifecycle
    startUnifiedMCPServer: mcp.startUnifiedMCPServer,
    stopUnifiedMCPServer: mcp.stopUnifiedMCPServer,
    createMCPServerManagerWindow: mcp.createMCPServerManagerWindow,
    loadMCPServerSettings: mcp.loadMCPServerSettings,
    saveMCPServerSettings: mcp.saveMCPServerSettings,
    checkPortAvailable: mcp.checkPortAvailable,

    // RPC interface
    codeXomicsRPC,

    // File queue
    processFileQueue,
  };
}

// =============================================================================
// App event listeners
// =============================================================================

app.whenReady().then(async () => {
  nativeTheme.themeSource = 'light';
  registerRendererContentSecurityPolicy(session);

  // Set up environment variables for system command execution
  setupEnvironmentVariables();

  // Initialize i18n system before creating windows
  let language;
  try {
    language = readInterfaceLanguage();
  } catch (error) {
    console.warn('[Main] Could not read the interface language:', error);
  }
  try {
    await i18n.init(language);
  } catch (error) {
    console.error('[Main] i18n initialization failed:', error);
  }

  // Check if app was launched with --open-project argument
  const args = process.argv.slice(1);
  const openProjectIndex = args.indexOf('--open-project');
  let projectToOpen = null;

  if (openProjectIndex !== -1 && args[openProjectIndex + 1]) {
    projectToOpen = args[openProjectIndex + 1];
    rememberApprovedPath(projectToOpen);
    console.log('[Main] App launched with project file:', projectToOpen);
  }

  // Wire all modules BEFORE creating windows (so deps like generateWindowId exist)
  toolRegistryService = new ToolRegistryService({ app });
  toolGateway.attachIpc(ipcMain);
  const deps = buildModuleDeps();
  mb.setMenuDependencies(deps);
  wm.setWindowMgmtDependencies(deps);
  wt.setWindowTabsDependencies(deps);
  wt.registerWindowTabIpcHandlers();
  ipcMain.handle('begin-genome-open', (event, filePath) => {
    if (!genomeFileTabs.findSender(event.sender)) throw new Error('Genome tab unavailable');
    const safePath = assertAllowedFileAccess(app, filePath, { operation: 'open genome', mustExist: true });
    return genomeFileTabs.open(safePath, null, event.sender);
  });
  ipcMain.on('finish-genome-open', event => genomeFileTabs.finish(event.sender));
  mcp.setMCPDependencies(deps);
  const ipcHandlers = registerIpcHandlers(deps);
  registerProjectIpcHandlers(deps);
  require('./main/backup-recovery-ipc').registerBackupRecovery({ ipcMain, app, dialog, BrowserWindow, sessionStore: ipcHandlers.workspaceChatSessionStore, analysisRunStore: ipcHandlers.workspaceAnalysisRunStore });
  registerStorageMemoryIpcHandlers({ ipcMain, app, BrowserWindow, deps });
  Promise.allSettled([
    require('./main/project-catalog-migration').ensureDefaultSqliteStorage(app.getPath('userData')),
    require('./main/workspace-chat-session-migration').ensureDefaultChatSqliteStorage(app.getPath('userData')),
  ]).catch(() => {});
  app.once('before-quit', () => {
    try {
      require('./main/project-catalog-sqlite').closeCatalogWorker?.();
      require('./main/workspace-chat-session-sqlite').closeChatSessionWorker?.();
      require('./main/long-term-memory-sqlite').closeLongTermMemoryWorker?.();
    } catch {
      // Best-effort worker pool shutdown on quit.
    }
  });

  // Create the main application window
  mainWindow = wm.createWindow();

  // Warm main-process caches the renderer will ask for, while it loads.
  ipcHandlers.prewarmStartupCaches();

  // Wire window registry (needs mainWindow reference)
  wr.setDependencies({ mainWindow, unifiedMCPServer });

  // Create initial menu
  await mb.loadRecentProjectsMenu();
  mb.createMenu();

  // The combined launcher uses the in-process MCP server so authenticated
  // external calls route to genome windows over Electron IPC. No privileged
  // localhost WebSocket bridge credential is exposed to the renderer.
  if (args.includes('--start-mcp')) {
    const result = await mcp.startUnifiedMCPServer();
    if (!result.success) {
      const message = result.message || 'The MCP server could not be started.';
      console.error(`[Main] MCP auto-start failed: ${message}`);
      dialog.showErrorBox('CodeXomics MCP startup failed', message);
      app.exit(1);
      return;
    } else {
      wr.setDependencies({ mainWindow, unifiedMCPServer });
    }
  }

  // The CLI is an entry point of its own: it listens whenever the app runs,
  // whatever the MCP server is doing.
  cliControlServer = new CliControlServer({
    gateway: toolGateway,
    toolRegistryService,
    appVersion: VERSION_INFO.version,
    getMcpStatus: () => ({ status: unifiedServerStatus, mode: unifiedMCPServer?.mode || null }),
  });
  cliControlServer
    .start()
    .then(result => {
      cliControlStatus = result;
      console.log(`[Main] Command-line control: ${result.status} (${result.socketPath})`);
    })
    .catch(error => {
      cliControlStatus = { status: 'failed', socketPath: null, error: error.message };
      console.error('[Main] Command-line control failed to start:', error);
    });
  // The Command Line window runs the same CLI against this app's socket.
  cliConsole = registerCliConsole({
    registerReadOnlyLocale: i18n.registerReadOnlyWindow,
    ipcMain,
    BrowserWindow,
    getControlStatus: () => cliControlStatus,
    getCatalog: () => cliControlServer.getCatalog(),
    listWindows: () => toolGateway.listWindows(),
    // Read-only lookup for `chromosome=` completion; it runs like any read-only CLI call.
    listChromosomes: async windowId => {
      const reply = await toolGateway.execute({
        toolName: 'get_chromosome_list',
        parameters: {},
        windowId,
        executionContext: { source: 'cli', authenticated: true, principal: 'cli:console', mutating: false },
        timeoutMs: 5000,
      });
      const list = reply?.result?.chromosomes || reply?.chromosomes || [];
      return list.map(entry => (typeof entry === 'string' ? entry : entry?.name)).filter(Boolean);
    },
    onWindowCreated: window => mb.createCliConsoleMenu(window),
    appVersion: VERSION_INFO.version,
    isGenomeWindowSender: event =>
      [...wr.windowRegistry.values()].some(entry => (entry.window || entry)?.webContents === event.sender),
  });

  // Process queued files from file associations
  processFileQueue();

  // Kick off a background auto-update check (packaged builds only)
  initUpdater();

  // If a project file was specified, open Project Manager with that project
  if (projectToOpen) {
    setTimeout(() => {
      const pmWindow = wm.createProjectManagerWindow();
      if (pmWindow) {
        pmWindow.webContents.once('did-finish-load', () => {
          pmWindow.webContents.send('menu-open-project', projectToOpen);
          console.log('[Main] Sent open-project command to Project Manager');
        });
      }
    }, 1000);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = wm.createWindow();
      // Re-wire with new mainWindow reference
      wr.setDependencies({ mainWindow, unifiedMCPServer });
      const updatedDeps = buildModuleDeps();
      mb.setMenuDependencies(updatedDeps);
      wm.setWindowMgmtDependencies(updatedDeps);
      wt.setWindowTabsDependencies(updatedDeps);
    }
  });
});

// =============================================================================
// File Association Handlers
// =============================================================================

// Handle files opened via OS file association on macOS
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  console.log('[Main] macOS open-file event:', filePath);
  openGenomeFile(filePath);
});

// Handle files passed as command-line arguments on Windows/Linux
const commandLineFiles = process.argv.slice(1).filter(arg => !arg.startsWith('--') && isGenomeSource(arg));

if (commandLineFiles.length > 0) {
  console.log('[Main] Command-line genome files:', commandLineFiles);
  commandLineFiles.forEach(filePath => {
    rememberApprovedPath(filePath);
    fileOpenQueue.push(filePath);
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// Clean up Unified MCP server when app is quitting
app.on('before-quit', async () => {
  if (cliControlServer) {
    try {
      await cliControlServer.stop();
    } catch (error) {
      console.error('[Main] Error stopping command-line control:', error);
    }
  }

  // Clean up Unified Claude MCP server
  if (unifiedMCPServer) {
    console.log('[Main] Shutting down Unified Claude MCP Server...');
    try {
      await mcp.stopUnifiedMCPServer();
    } catch (error) {
      console.error('[Main] Error stopping Unified Claude MCP Server:', error);
    }
  }
});
