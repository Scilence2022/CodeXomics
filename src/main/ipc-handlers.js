// @ts-check
/**
 * IPC Handlers Module for CodeXomics
 *
 * Contains all non-Project-Manager IPC handlers extracted from main.js.
 * This module exports a registerIpcHandlers(deps) function that registers
 * all handlers with the ipcMain object.
 *
 * @module ipc-handlers
 */

const { ipcMain, app, dialog, BrowserWindow, nativeImage, clipboard, shell } = require('electron');
const { SkillRegistryService } = require('./skill-registry-service');
const { ProtocolRegistryService } = require('./protocol-registry-service');
const { ToolRegistryService } = require('./tool-registry-service');
const { assertAllowedFileAccess } = require('./security-utils');
const workspaceHostManager = require('./workspace-host-manager');
const { registerPluginVersionIpc } = require('./plugin-version-ipc');
const { ConfigStore } = require('./config-persistence');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { registerRegistryIpcHandlers } = require('./ipc-registry');
const { registerPluginsIpcHandlers } = require('./ipc-plugins');
const { registerSidecarsIpcHandlers } = require('./ipc-sidecars');
const { registerFilesIpcHandlers } = require('./ipc-files');
const { registerScreenshotsIpcHandlers } = require('./ipc-screenshots');
const { registerAlignmentsIpcHandlers } = require('./ipc-alignments');
const { registerPreferencesIpcHandlers } = require('./ipc-preferences');
const { registerPathwaysIpcHandlers } = require('./ipc-pathways');
const { registerAttachmentsIpcHandlers } = require('./ipc-attachments');
const { registerDownloadsIpcHandlers } = require('./ipc-downloads');
const { registerMcpIpcHandlers } = require('./ipc-mcp');
const { registerWindowsIpcHandlers } = require('./ipc-windows');
const { registerResourcesIpcHandlers } = require('./ipc-resources');
const { registerCircosIpcHandlers } = require('./ipc-circos');
const { registerToolsIpcHandlers } = require('./ipc-tools');
const { registerChatIpcHandlers } = require('./ipc-chat');
const { registerWorkspaceChatIpcHandlers } = require('./ipc-workspace-chat');
const { registerSettingsIpcHandlers } = require('./ipc-settings');
const { registerSystemIpcHandlers } = require('./ipc-system');

let BamReaderClass = null;
const BLAST_EXECUTABLES = new Set(['blastdbcmd', 'makeblastdb', 'blastn', 'blastp', 'blastx', 'tblastn', 'tblastx']);
// Upper bound for a single BLAST subprocess. Generous enough for makeblastdb over a
// large genome, but finite so a stalled process can never hang the caller.
const BLAST_COMMAND_DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const BLAST_COMMAND_MAX_TIMEOUT_MS = 60 * 60 * 1000;
const FILE_LOAD_TOOLS = new Set([
  'load_genome_file',
  'load_annotation_file',
  'load_variant_file',
  'load_reads_file',
  'load_wig_tracks',
  'load_operon_file',
  'design_primers',
  'find_primer_binding_sites',
  'find_restriction_sites',
  'virtual_digest',
  'plan_cloning_strategy',
  'design_cloning_primers',
  'design_verification_primers',
  'simulate_cloning',
  'verify_cloning_construct',
  'design_and_verify_cloning',
  'domesticate_sequence',
  'optimize_pcr_primers',
  'optimize_diagnostic_digest',
  'run_experiment_design_workflow',
]);
const LOCALE_NAMESPACES = new Set(['common', 'menu', 'dialogs', 'notifications', 'tracks', 'settings', 'ui']);
const LOCALE_CODE_PATTERN = /^[A-Za-z]{2}(?:-[A-Za-z0-9]+)?$/;

function getBamReaderClass() {
  if (!BamReaderClass) {
    BamReaderClass = require('../renderer/modules/BamReader');
  }
  return BamReaderClass;
}

function assertWriteDeadline(commitNotAfter) {
  if (Number.isFinite(commitNotAfter) && Date.now() >= commitNotAfter) {
    throw new Error('The MCP request deadline elapsed before the durable write');
  }
}

function parseCommandLine(command) {
  const args = [];
  let current = '';
  let quote = null;
  let escaped = false;

  for (const char of String(command || '')) {
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }

    if (char === '\\') {
      escaped = true;
      continue;
    }

    if (quote) {
      if (char === quote) {
        quote = null;
      } else {
        current += char;
      }
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }

    if (/\s/.test(char)) {
      if (current) {
        args.push(current);
        current = '';
      }
      continue;
    }

    current += char;
  }

  if (escaped) current += '\\';
  if (current) args.push(current);
  return args;
}

function getBlastExecutableName(executablePath) {
  return path.basename(String(executablePath || ''), path.extname(String(executablePath || ''))).toLowerCase();
}

function findExecutableOnPath(executableName) {
  if (!executableName || /[\\/]/.test(executableName)) return null;

  const searchPaths = String(process.env.PATH || '')
    .split(path.delimiter)
    .filter(Boolean);
  const extensions =
    process.platform === 'win32'
      ? String(process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM')
          .split(';')
          .filter(Boolean)
      : [''];

  for (const searchPath of searchPaths) {
    for (const extension of extensions) {
      const candidateName = executableName.endsWith(extension.toLowerCase())
        ? executableName
        : executableName + extension;
      const candidate = path.join(searchPath, candidateName);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return path.resolve(candidate);
      } catch (_) {
        // Keep searching PATH entries.
      }
    }
  }

  return null;
}

function isTrustedBlastExecutablePath(executablePath) {
  if (!executablePath || typeof executablePath !== 'string') return false;
  const resolvedPath = path.resolve(executablePath);
  const trustedDirs = ['/usr/bin', '/usr/local/bin', '/opt/homebrew/bin', '/usr/local/blast+/bin', '/opt/blast+/bin'];
  return trustedDirs.some(dirPath => isSubPathSafe(dirPath, resolvedPath));
}

function isSubPathSafe(parentPath, targetPath) {
  const relative = path.relative(path.resolve(parentPath), path.resolve(targetPath));
  return relative === '' || (!!relative && !relative.startsWith('..') && !path.isAbsolute(relative));
}

function resolvePluginPaths() {
  const isDevelopment = !app.isPackaged;

  if (isDevelopment) {
    const builtinPluginsPath = path.join(__dirname, '..', 'renderer', 'modules', 'Plugins');
    return {
      isDevelopment,
      builtinPluginsPath,
      userPluginsPath:
        process.env.NODE_ENV === 'test' && process.env.CODEXOMICS_E2E === '1'
          ? path.join(app.getPath('userData'), 'plugins')
          : path.join(builtinPluginsPath, 'UserInstalled'),
    };
  }

  return {
    isDevelopment,
    builtinPluginsPath: path.join(process.resourcesPath, 'app.asar', 'src', 'renderer', 'modules', 'Plugins'),
    userPluginsPath: path.join(app.getPath('userData'), 'plugins'),
  };
}

function sanitizeOpenFileDialogOptions(options = {}) {
  const allowedProperties = new Set(['openFile', 'multiSelections', 'showHiddenFiles']);
  const properties = Array.isArray(options.properties)
    ? options.properties.filter(property => allowedProperties.has(property))
    : ['openFile'];

  if (!properties.includes('openFile')) {
    properties.unshift('openFile');
  }

  const filters = Array.isArray(options.filters)
    ? options.filters
        .map(filter => {
          const name =
            typeof filter.name === 'string' && filter.name.trim() ? filter.name.trim().slice(0, 80) : 'Files';
          const extensions = Array.isArray(filter.extensions)
            ? filter.extensions
                .map(extension =>
                  String(extension || '')
                    .trim()
                    .replace(/^\./, '')
                )
                .filter(extension => extension === '*' || /^[A-Za-z0-9]+$/.test(extension))
                .slice(0, 50)
            : [];
          return extensions.length > 0 ? { name, extensions } : null;
        })
        .filter(Boolean)
        .slice(0, 12)
    : [];

  return {
    title: typeof options.title === 'string' && options.title.trim() ? options.title.trim().slice(0, 120) : 'Open File',
    properties,
    // This only selects the initial location. Access still requires a confirmed dialog result.
    ...(typeof options.defaultPath === 'string' && path.isAbsolute(options.defaultPath) &&
      !options.defaultPath.includes('\0') && !/^[\\/]{2}/.test(options.defaultPath)
      ? { defaultPath: options.defaultPath } : {}),
    filters: filters.length > 0 ? filters : [{ name: 'All Files', extensions: ['*'] }],
  };
}

function getLocalesRoot() {
  return path.join(__dirname, '..', 'locales');
}

function sanitizeLocaleCode(language) {
  const locale = String(language || '').trim();
  return LOCALE_CODE_PATTERN.test(locale) ? locale : 'en';
}

function sanitizeLocaleNamespace(namespace) {
  const safeNamespace = String(namespace || '').trim();
  if (!LOCALE_NAMESPACES.has(safeNamespace)) {
    throw new Error(`Unsupported locale namespace: ${safeNamespace}`);
  }
  return safeNamespace;
}

function readLocaleNamespace(language, namespace) {
  const localeRoot = getLocalesRoot();
  const safeLanguage = sanitizeLocaleCode(language);
  const safeNamespace = sanitizeLocaleNamespace(namespace);
  const candidatePath = path.join(localeRoot, safeLanguage, `${safeNamespace}.json`);
  const fallbackPath = path.join(localeRoot, 'en', `${safeNamespace}.json`);
  const selectedPath = fs.existsSync(candidatePath) ? candidatePath : fallbackPath;

  if (!fs.existsSync(selectedPath)) {
    return { language: safeLanguage, namespace: safeNamespace, data: {} };
  }

  return {
    language: path.basename(path.dirname(selectedPath)),
    namespace: safeNamespace,
    data: JSON.parse(fs.readFileSync(selectedPath, 'utf8')),
  };
}

function getConfigStore() {
  return new ConfigStore(app.getPath('userData'));
}

function readInterfaceLanguage() {
  return getConfigStore().readInterfaceLanguage();
}

function isAiInitiatedRequest(options = {}) {
  return options.aiInitiated === true || options.ai_initiated === true || options.source === 'ai';
}

function resolveIpcFileAccess(targetPath, options = {}) {
  // Renderer-supplied AI flags are routing hints, never file grants.
  return assertAllowedFileAccess(app, targetPath, options);
}

function getRequestedImagePath(options = {}) {
  if (typeof options === 'string') {
    return options;
  }

  return (
    options.filePath ||
    options.file_path ||
    options.path ||
    options.imagePath ||
    options.image_path ||
    options.filename ||
    options.fileName ||
    null
  );
}

function assertSupportedImagePath(filePath) {
  const extension = path.extname(String(filePath || '')).toLowerCase();
  const supportedExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.tif', '.tiff']);
  if (!supportedExtensions.has(extension)) {
    throw new Error(`Unsupported image file type: ${extension || 'none'}`);
  }
}

function resolveBlastExecutable(appInstance, commandToken, configuredBlastPath) {
  const commandName = getBlastExecutableName(commandToken);
  if (!BLAST_EXECUTABLES.has(commandName)) {
    throw new Error(`Blocked non-BLAST command: ${commandName}`);
  }

  if (configuredBlastPath && typeof configuredBlastPath === 'string') {
    const trimmedConfiguredPath = configuredBlastPath.trim();
    if (!trimmedConfiguredPath || !/[\\/]/.test(trimmedConfiguredPath)) {
      return commandName;
    }

    let safeConfiguredPath = null;
    try {
      safeConfiguredPath = assertAllowedFileAccess(appInstance, trimmedConfiguredPath, {
        operation: 'execute configured BLAST binary',
        mustExist: true,
      });
    } catch (error) {
      if (isTrustedBlastExecutablePath(trimmedConfiguredPath) && fs.existsSync(trimmedConfiguredPath)) {
        safeConfiguredPath = path.resolve(trimmedConfiguredPath);
      } else {
        return commandName;
      }
    }

    const configuredName = getBlastExecutableName(trimmedConfiguredPath);
    if (configuredName === 'blastn') {
      const executable = path.join(
        path.dirname(safeConfiguredPath),
        `${commandName}${process.platform === 'win32' ? '.exe' : ''}`
      );
      if (fs.existsSync(executable)) {
        return executable;
      }
      return commandName;
    }
  }

  return commandName;
}

function runBlastVersionCheck(executablePath) {
  const { execFile } = require('child_process');
  return new Promise(resolve => {
    const commandName = getBlastExecutableName(executablePath);
    if (!BLAST_EXECUTABLES.has(commandName)) {
      resolve({ found: false, error: `Not a supported BLAST executable: ${executablePath}` });
      return;
    }

    execFile(executablePath, ['-version'], { timeout: 15000, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        resolve({ found: false, error: error.message, stderr });
        return;
      }

      const output = stdout || stderr || '';
      const versionMatch = output.match(/(?:blastn|blastp|blastx|tblastn|tblastx|makeblastdb|blastdbcmd):\s*([\d.]+)/i);
      resolve({
        found: true,
        version: versionMatch ? versionMatch[1] : 'Unknown',
        path: executablePath,
        output,
      });
    });
  });
}

async function findBlastExecutable() {
  const os = require('os');
  const homeDir = os.homedir();
  const commonPaths = [
    '/usr/local/bin/blastn',
    '/usr/bin/blastn',
    '/opt/homebrew/bin/blastn',
    '/usr/local/blast+/bin/blastn',
    path.join(homeDir, 'Applications', 'blast+', 'bin', 'blastn'),
    path.join(homeDir, '.local', 'blast+', 'bin', 'blastn'),
    path.join(homeDir, '.local', 'bin', 'blastn'),
    '/opt/blast+/bin/blastn',
  ];

  const pathBlastn = findExecutableOnPath('blastn');
  if (pathBlastn) {
    const result = await runBlastVersionCheck(pathBlastn);
    if (result.found) return { ...result, method: 'PATH' };
  }

  const pathResult = await runBlastVersionCheck('blastn');
  if (pathResult.found) return { ...pathResult, method: 'PATH' };

  for (const blastPath of commonPaths) {
    if (!fs.existsSync(blastPath)) continue;
    const result = await runBlastVersionCheck(blastPath);
    if (result.found) return { ...result, method: 'Common Path' };
  }

  return { found: false, error: 'BLAST+ not found in PATH or common installation locations' };
}

function toIpcSafeValue(value, seen = new WeakSet(), depth = 0) {
  if (value === null) return null;

  const valueType = typeof value;
  if (valueType === 'string' || valueType === 'boolean') return value;
  if (valueType === 'number') return Number.isFinite(value) ? value : null;
  if (valueType === 'bigint') return value.toString();
  if (valueType === 'undefined' || valueType === 'function' || valueType === 'symbol') return undefined;

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Buffer.isBuffer(value)) {
    return value.toString('base64');
  }

  if (ArrayBuffer.isView(value)) {
    return Array.from(value);
  }

  if (value instanceof ArrayBuffer) {
    return Array.from(new Uint8Array(value));
  }

  if (depth > 8 || typeof value !== 'object') {
    return undefined;
  }

  if (seen.has(value)) {
    return undefined;
  }

  seen.add(value);

  if (Array.isArray(value)) {
    const safeArray = value.map(item => toIpcSafeValue(item, seen, depth + 1)).filter(item => item !== undefined);
    seen.delete(value);
    return safeArray;
  }

  const safeObject = {};
  Object.entries(value).forEach(([key, item]) => {
    const safeItem = toIpcSafeValue(item, seen, depth + 1);
    if (safeItem !== undefined) {
      safeObject[key] = safeItem;
    }
  });
  seen.delete(value);
  return safeObject;
}

function getBamReaderState(reader) {
  return toIpcSafeValue({
    filePath: reader.filePath,
    indexPath: reader.indexPath,
    isInitialized: reader.isInitialized,
    hasIndex: reader.hasIndex,
    indexType: reader.indexType,
    header: reader.header,
    references: reader.references,
    totalReads: reader.totalReads,
    fileSize: reader.fileSize,
    indexSize: reader.indexSize,
    performanceStats: { ...reader.performanceStats },
  });
}

/**
 * Register all non-Project-Manager IPC handlers.
 *
 * @param {Object} deps - Dependencies object containing shared state and functions
 * @param {BrowserWindow} deps.mainWindow - Main BrowserWindow instance
 * @param {Map} deps.windowRegistry - Window registry for multi-window support
 * @param {Map} deps.pendingRegistrations - Pending window registrations
 * @param {Function} deps.getUnifiedMCPServer - Getter for unified MCP server reference
 * @param {Function} deps.setUnifiedMCPServer - Setter for unified MCP server reference
 * @param {Function} deps.getUnifiedServerStatus - Getter for current MCP server status
 * @param {Function} deps.setUnifiedServerStatus - Setter for current MCP server status
 * @param {Map} deps.toolMenuTemplates - Tool menu templates
 * @param {BrowserWindow} deps.currentActiveWindow - Currently active window
 * @param {Array} deps.fileOpenQueue - Queue for file opening
 * @param {Function} deps.getWindowRegistryStatus - Get window registry diagnostics
 * @param {Function} deps.syncWindowsWithMCPServer - Sync windows with MCP server
 * @param {Function} deps.registerGenomeWindow - Register a genome window
 * @param {Function} deps.unregisterGenomeWindow - Unregister a genome window
 * @param {Function} deps.getCurrentMainWindow - Get current main window reference
 * @param {Function} deps.createMCPServerManagerWindow - Create MCP server manager window
 * @param {Function} deps.createResourceManagerWindow - Create resource manager window
 * @param {Function} deps.createDebugWindow - Create debug window
 * @param {Function} deps.accessCircosSettings - Read or change the source window’s plot settings
 * @param {Function} deps.setCircosWindowVisibility - Set the source genome window's Circular Genome Plotter state
 * @param {Function} deps.createBlastDownloaderWindow - Create BLAST+ downloader window
 * @param {Function} deps.createBlastConfigWindow - Create BLAST config window
 * @param {Function} deps.createProGenFixerWindow - Create ProGenFixer window
 * @param {Function} deps.createDeepGeneResearchWindow - Create Deep Gene Research window
 * @param {Function} deps.createChopchopWindow - Create CHOPCHOP window
 * @param {Function} deps.createCustomExternalToolWindow - Create custom external tool window
 * @param {Function} deps.createMenu - Menu creation function
 * @param {Function} deps.createCircosPlotterMenu - Circular Genome Plotter menu creation function
 * @param {Function} deps.updateMCPServerMenu - Update MCP server menu
 * @param {Function} deps.loadMCPServerSettings - Load MCP server settings
 * @param {Function} deps.saveMCPServerSettings - Save MCP server settings
 * @param {Function} deps.checkPortAvailable - Check if port is available
 * @param {Object} deps.MCP_SETTINGS_DEFAULTS - MCP server settings defaults
 * @param {string} deps.PROJECT_DIRECTORY_NAME - Project directory name
 * @param {Object} deps.VERSION_INFO - Version info
 * @param {Object} deps.i18n - Internationalization
 */
function registerIpcHandlers(deps) {
  registerPluginVersionIpc(ipcMain);
  const {
    mainWindow,
    windowRegistry,
    toolGateway,
    headlessGenomeService,

    getUnifiedMCPServer,
    getUnifiedServerStatus,

    getWindowRegistryStatus,
    syncWindowsWithMCPServer,
    switchToWindowTab,
    notifyWindowGenomeNameChanged,

    getCurrentMainWindow,
    setCircosWindowVisibility,
    accessCircosSettings,

    createBlastDownloaderWindow,
    createBlastConfigWindow,

    createProGenFixerWindow,
    createDeepGeneResearchWindow,
    createChopchopWindow,
    createCustomExternalToolWindow,
    createMenu,

    updateMCPServerMenu,
    startUnifiedMCPServer,
    stopUnifiedMCPServer,
    loadMCPServerSettings,
    saveMCPServerSettings,
    checkPortAvailable,
  } = deps;
  const getMainGenomeTarget = () =>
    (typeof getCurrentMainWindow === 'function' && getCurrentMainWindow()) || mainWindow || null;
  const getGenomeSender = event => {
    const sender = event?.sender;
    if (!sender || (typeof sender.isDestroyed === 'function' && sender.isDestroyed())) return null;
    const mainTarget = getMainGenomeTarget();
    if (mainTarget?.webContents === sender) return mainTarget;
    for (const [, entry] of windowRegistry.entries()) {
      const window = entry?.window || entry;
      if (window?.webContents === sender) return window;
    }
    for (const handle of workspaceHostManager.getAllViewHandles()) {
      if (handle?.webContents === sender) return handle;
    }
    return null;
  };
  const isRegisteredGenomeSender = event => Boolean(getGenomeSender(event));
  const isRegisteredChatSender = event =>
    Boolean(getGenomeSender(event) || workspaceHostManager.getWorkspaceForChatWebContents?.(event?.sender));

  require('./evo2-service').registerEvo2Ipc({ ipcMain, app, isRegisteredGenomeSender: isRegisteredChatSender });
  require('./checkpoint-store').registerCheckpointIpc({ ipcMain, app, isRegisteredGenomeSender });

  const writeFileAtomically = async (
    destinationPath,
    content,
    commitNotAfter,
    { mode = 0o600, validateTarget, commit, exclusive = false } = {}
  ) => {
    assertWriteDeadline(commitNotAfter);
    const tempPath = path.join(
      path.dirname(destinationPath),
      `.codexomics-${process.pid}-${crypto.randomBytes(8).toString('hex')}.tmp`
    );
    let handle;
    let created = false;
    try {
      handle = await fs.promises.open(tempPath, 'wx', 0o600);
      created = true;
      if (typeof content === 'function') await content(handle);
      else await handle.writeFile(content, 'utf8');
      const publish = async finalMode => {
        if (finalMode !== 0o600) await handle.chmod(finalMode);
        await handle.sync();
        await handle.close();
        handle = null;
        validateTarget?.();
        assertWriteDeadline(commitNotAfter);
        if (exclusive) {
          // Publish without replacing a concurrent writer between stat and commit.
          await fs.promises.link(tempPath, destinationPath);
          await fs.promises.unlink(tempPath).catch(error => console.warn('Temporary file cleanup failed', error));
        } else {
          await fs.promises.rename(tempPath, destinationPath);
        }
      };
      if (commit) await commit(publish);
      else await publish(mode);

      // The file contents and atomic rename are durable only after the parent
      // directory entry is flushed. Directory fsync is unavailable on some
      // platforms, so keep this final strengthening step best-effort.
      let directoryHandle;
      try {
        directoryHandle = await fs.promises.open(path.dirname(destinationPath), 'r');
        await directoryHandle.sync();
      } catch (syncError) {
        console.warn(`[File write] Could not fsync ${path.dirname(destinationPath)}: ${syncError.message}`);
      } finally {
        await directoryHandle?.close().catch(() => undefined);
      }
    } catch (error) {
      if (handle) await handle.close().catch(() => undefined);
      if (created) await fs.promises.rm(tempPath, { force: true }).catch(() => undefined);
      throw error;
    }
  };

  const fileWriteLocks = new Map();
  const withFileWriteLock = async (filePath, operation) => {
    const previous = fileWriteLocks.get(filePath) || Promise.resolve();
    let release;
    const gate = new Promise(resolve => {
      release = resolve;
    });
    const tail = previous.catch(() => undefined).then(() => gate);
    fileWriteLocks.set(filePath, tail);
    await previous.catch(() => undefined);
    try {
      return await operation();
    } finally {
      release();
      if (fileWriteLocks.get(filePath) === tail) fileWriteLocks.delete(filePath);
    }
  };

  const toolRegistryService = deps.toolRegistryService || new ToolRegistryService({ app });
  const broadcastToolRegistryUpdated = snapshot => {
    for (const [, entry] of windowRegistry.entries()) {
      const win = entry.window || entry;
      if (win && !win.isDestroyed()) {
        win.webContents.send('tool-registry-updated', snapshot);
      }
    }

    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send('tool-registry-updated', snapshot);
      }
    }
  };

  const skillRegistryService = deps.skillRegistryService || new SkillRegistryService({ app });
  const broadcastSkillRegistryUpdated = snapshot => {
    const sent = new Set();
    const sendTo = wc => {
      if (!wc || sent.has(wc) || wc.isDestroyed?.()) return;
      sent.add(wc);
      wc.send('skill-registry-updated', snapshot);
    };
    for (const chat of workspaceHostManager.getAllChatWebContents()) {
      sendTo(chat);
    }
    for (const doc of workspaceHostManager.getToolDocuments?.() || []) {
      sendTo(doc?.webContents);
    }
    for (const [, entry] of windowRegistry.entries()) {
      const win = entry.window || entry;
      if (win && !win.isDestroyed()) {
        sendTo(win.webContents);
      }
    }

    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        sendTo(window.webContents);
      }
    }
  };

  const protocolRegistryService = deps.protocolRegistryService || new ProtocolRegistryService({ app });
  const broadcastProtocolRegistryUpdated = snapshot => {
    for (const chat of workspaceHostManager.getAllChatWebContents()) {
      chat.send('protocol-registry-updated', snapshot);
    }
    for (const [, entry] of windowRegistry.entries()) {
      const win = entry.window || entry;
      if (win && !win.isDestroyed()) {
        win.webContents.send('protocol-registry-updated', snapshot);
      }
    }
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send('protocol-registry-updated', snapshot);
      }
    }
  };

  const genomePage = path.join(__dirname, '..', 'renderer', 'index.html');

  registerRegistryIpcHandlers({
    ipcMain,
    toolRegistryService,
    broadcastToolRegistryUpdated,
    skillRegistryService,
    broadcastSkillRegistryUpdated,
    protocolRegistryService,
    loadProtocolSettings: sender => getConfigStore().load(windowRegistry, sender),
    broadcastProtocolRegistryUpdated,
    dialog,
    shell,
  });
  registerPluginsIpcHandlers({ ipcMain, resolvePluginPaths, app, dialog, isSubPathSafe });
  registerSidecarsIpcHandlers({
    ipcMain,
    app,
    withFileWriteLock,
    genomePage,
    isRegisteredGenomeSender,
    writeFileAtomically,
    assertWriteDeadline,
  });
  registerFilesIpcHandlers({
    ipcMain,
    app,
    BrowserWindow,
    getMainGenomeTarget,
    dialog,
    sanitizeOpenFileDialogOptions,
    assertWriteDeadline,
    withFileWriteLock,
    writeFileAtomically,
    FILE_LOAD_TOOLS,
    isRegisteredGenomeSender,
  });
  registerScreenshotsIpcHandlers({
    ipcMain,
    app,
    isSubPathSafe,
    isAiInitiatedRequest,
    BrowserWindow,
    getMainGenomeTarget,
    dialog,
    resolveIpcFileAccess,
    nativeImage,
    clipboard,
    shell,
    getRequestedImagePath,
    assertSupportedImagePath,
  });
  registerAlignmentsIpcHandlers({ ipcMain, app, getBamReaderClass, getBamReaderState, toIpcSafeValue, genomePage });
  registerPreferencesIpcHandlers({
    ipcMain,
    deps,
    readLocaleNamespace,
    sanitizeLocaleCode,
    getLocalesRoot,
    LOCALE_CODE_PATTERN,
    genomePage,
    getConfigStore,
    windowRegistry,
  });
  registerPathwaysIpcHandlers({ ipcMain, genomePage, isRegisteredGenomeSender, shell });
  registerAttachmentsIpcHandlers({ ipcMain, app });
  registerDownloadsIpcHandlers({
    ipcMain,
    app,
    writeFileAtomically,
    assertWriteDeadline,
    withFileWriteLock,
    BrowserWindow,
    workspaceHostManager,
  });
  registerMcpIpcHandlers({
    ipcMain,
    updateMCPServerMenu,
    isRegisteredGenomeSender: isRegisteredChatSender,
    app,
    BrowserWindow,
    deps,
    loadMCPServerSettings,
    startUnifiedMCPServer,
    stopUnifiedMCPServer,
    getUnifiedServerStatus,
    getUnifiedMCPServer,
    saveMCPServerSettings,
    checkPortAvailable,
  });
  registerWindowsIpcHandlers({
    ipcMain,
    windowRegistry,
    getWindowRegistryStatus,
    syncWindowsWithMCPServer,
    switchToWindowTab,
    notifyWindowGenomeNameChanged,
    BrowserWindow,
    getMainGenomeTarget,
    getConfigStore,
  });
  registerResourcesIpcHandlers({ ipcMain, BrowserWindow, getMainGenomeTarget });
  registerCircosIpcHandlers({
    ipcMain,
    windowRegistry,
    genomePage,
    getGenomeSender,
    setCircosWindowVisibility,
    accessCircosSettings,
    getMainGenomeTarget,
  });
  registerToolsIpcHandlers({
    ipcMain,
    createBlastDownloaderWindow,
    createBlastConfigWindow,
    createDeepGeneResearchWindow,
    createMenu,
    createCustomExternalToolWindow,
    createChopchopWindow,
    createProGenFixerWindow,
  });
  registerChatIpcHandlers({
    ipcMain,
    getCurrentMainWindow,
    BrowserWindow,
  });
  const workspaceChat = registerWorkspaceChatIpcHandlers({
    ipcMain,
    app,
    dialog,
    BrowserWindow,
    windowRegistry,
    toolGateway,
    headlessGenomeService,
    getCurrentMainWindow,
  });
  registerSettingsIpcHandlers({ ipcMain, getCurrentMainWindow });
  registerSystemIpcHandlers({
    ipcMain,
    findBlastExecutable,
    dialog,
    runBlastVersionCheck,
    app,
    isTrustedBlastExecutablePath,
    resolveBlastExecutable,
    BLAST_COMMAND_MAX_TIMEOUT_MS,
    BLAST_COMMAND_DEFAULT_TIMEOUT_MS,
    parseCommandLine,
    getBlastExecutableName,
    getMainGenomeTarget,
  });

  return {
    workspaceChatSessionStore: workspaceChat?.store,
    workspaceAnalysisRunStore: workspaceChat?.runStore,
    /**
     * Start building the tool registry snapshot while the first genome window
     * is still loading. Parsing ~200 YAML descriptors takes ~150 ms; done here
     * it overlaps the renderer's own script loading instead of starting only
     * when ChatManager asks for it. getSnapshot() shares one in-flight load, so
     * the renderer's request simply awaits this one.
     */
    prewarmStartupCaches() {
      toolRegistryService.getSnapshot().catch(error => {
        console.warn('[Main] Tool registry prewarm failed:', error.message);
      });
    },
  };
}

module.exports = { registerIpcHandlers, readInterfaceLanguage };
