// @ts-check
const path = require('path');
const fs = require('fs');
const { inspectPluginPackage, parseArchive, MAX_PACKAGE_BYTES } = require('./plugin-package-inspector');
const AdmZip = require('adm-zip');
const pluginPackageStore = require('./plugin-package-store');
const { extractPluginArchive } = require('./plugin-archive');
const {
  permissionBroker,
  FILE_CAPABILITIES,
  rememberApprovedDialogPaths,
  findUserPluginRoot,
  assertInsideRoot,
  resolveFileAccessPath,
  assertAllowedFileAccess,
  assertPluginPath,
  sanitizePluginId,
  isMainFrameAtFile,
} = require('./security-utils');
const { PluginProjectEnvironmentManager } = require('./plugin-project-environments');

function registerPluginsIpcHandlers({ ipcMain, resolvePluginPaths, app, dialog, isSubPathSafe }) {
  const PluginInstallRegistry = require('./plugin-install-registry');
  const subscribers = new Set();
  const envSubscribers = new Set();
  let registry;
  let envManager;
  const genomePage = path.join(__dirname, '..', 'renderer', 'index.html');
  const projectManagerPage = path.join(__dirname, '..', 'project-manager.html');
  const workspaceChatPage = path.join(__dirname, '..', 'renderer', 'workspace-chat.html');

  async function readInstallState() {
    if (registry?.state) return registry.snapshot();
    try {
      return JSON.parse(
        await fs.promises.readFile(path.join(app.getPath('userData'), 'plugin-installations.json'), 'utf8')
      );
    } catch (error) {
      if (error.code === 'ENOENT') return { revision: 0, records: {} };
      throw error;
    }
  }

  function getEnvManager() {
    envManager ||= new PluginProjectEnvironmentManager({
      userData: app.getPath('userData'),
      userPluginsPath: resolvePluginPaths().userPluginsPath,
      readInstallState,
    });
    return envManager;
  }

  function broadcastEnvironmentChange(revision, excludeSender = null) {
    for (const sender of envSubscribers) {
      if (sender === excludeSender || sender.isDestroyed()) continue;
      try {
        sender.send('plugin-environments:changed', revision);
      } catch (error) {
        console.warn('Plugin environment notification failed', error.message);
      }
    }
  }

  // Project windows never seed migrations or receive plugin files, URLs or execution details.
  ipcMain.handle('plugins:project-versions', async () => {
    const state = await readInstallState();
    const versions = [];
    for (const [id, record] of Object.entries(state.records || {})) {
      if (!record?.installedSha256 || record.id !== id) continue;
      try {
        const target = checkedInstallPath({
          pluginId: id,
          installPath: path.join(resolvePluginPaths().userPluginsPath, id),
        });
        const disk = await pluginPackageStore.loadPackage(target, id);
        if (
          !disk.attested ||
          disk.installedSha256 !== record.installedSha256 ||
          disk.packageSha256 !== record.packageSha256 ||
          disk.manifest.version !== record.version
        ) {
          continue;
        }
        const sourceHash = require('node:crypto')
          .createHash('sha256')
          .update(record.sourceUrl || '')
          .digest('hex');
        versions.push({
          id,
          version: record.version,
          source: record.source,
          sourceHash,
          publisherId: record.publisherId || '',
          packageSha256: record.packageSha256,
        });
      } catch {
        /* Unverified records cannot satisfy project locks. */
      }
    }
    return versions;
  });
  ipcMain.handle('plugin-installations:snapshot', (event, legacy) => {
    if (!subscribers.has(event.sender)) {
      subscribers.add(event.sender);
      event.sender.once('destroyed', () => subscribers.delete(event.sender));
    }
    registry ||= new PluginInstallRegistry(app.getPath('userData'), async (id, record) => {
      const target = checkedInstallPath({
        pluginId: id,
        installPath: path.join(resolvePluginPaths().userPluginsPath, id),
      });
      if (!record) {
        try {
          await fs.promises.lstat(target);
        } catch (error) {
          if (error.code === 'ENOENT') return;
          throw error;
        }
        throw new Error('Package still exists');
      }
      const disk = await pluginPackageStore.loadPackage(target, id);
      if (
        !disk.attested ||
        id !== record.id ||
        disk.manifest.version !== record.version ||
        disk.packageSha256 !== record.packageSha256 ||
        disk.installedSha256 !== record.installedSha256
      ) {
        throw new Error('Installation receipt mismatch');
      }
    });
    return registry.snapshot(legacy);
  });
  ipcMain.handle('plugins:sync-marketplace-sources', (event, sources) => {
    if (!isMainFrameAtFile(event, genomePage) && !isMainFrameAtFile(event, workspaceChatPage)) {
      throw new Error('Marketplace source sync is unavailable in this window');
    }
    return { success: true, count: getEnvManager().syncRuntimeSources(sources) };
  });

  ipcMain.handle('plugins:project-environment-status', async (event, options = {}) => {
    if (!isMainFrameAtFile(event, projectManagerPage) && !isMainFrameAtFile(event, genomePage)) {
      throw new Error('Project plugin environment status is unavailable in this window');
    }
    return getEnvManager().getProjectStatus(options.projectId, options.locks || []);
  });

  ipcMain.handle('plugins:restore-project-environment', async (event, options = {}) => {
    if (!isMainFrameAtFile(event, projectManagerPage) && !isMainFrameAtFile(event, genomePage)) {
      throw new Error('Project plugin environment restore is unavailable in this window');
    }
    const result = await getEnvManager().restoreProjectEnvironment({
      projectId: options.projectId,
      locks: options.locks || [],
    });
    if (result?.success) {
      broadcastEnvironmentChange(result.revision);
    }
    return result;
  });

  ipcMain.handle('plugins:clear-project-environment', async (event, options = {}) => {
    if (!isMainFrameAtFile(event, projectManagerPage) && !isMainFrameAtFile(event, genomePage)) {
      throw new Error('Project plugin environment management is unavailable in this window');
    }
    const result = await getEnvManager().clearProjectEnvironment(options.projectId);
    if (result?.success) {
      broadcastEnvironmentChange(result.revision);
    }
    return result;
  });

  ipcMain.handle('plugins:environments-snapshot', async event => {
    if (
      !isMainFrameAtFile(event, genomePage) &&
      !isMainFrameAtFile(event, projectManagerPage) &&
      !isMainFrameAtFile(event, workspaceChatPage)
    ) {
      throw new Error('Project plugin environments are unavailable in this window');
    }
    if (!envSubscribers.has(event.sender)) {
      envSubscribers.add(event.sender);
      event.sender.once('destroyed', () => envSubscribers.delete(event.sender));
    }
    return getEnvManager().snapshot();
  });

  ipcMain.handle('plugin-installations:commit', async (event, change) => {
    if (!subscribers.has(event.sender)) throw new Error('Plugin registry unavailable');
    const state = await registry.commit(change);
    if (change?.record) {
      // Preserve verified package in immutable version vault for multi-version project coexistence.
      await getEnvManager()
        .archiveInstalledRecord(change.id, change.record)
        .catch(error => console.warn('Plugin version vault archive skipped', error.message));
    }
    for (const sender of subscribers) {
      if (sender === event.sender || sender.isDestroyed()) continue;
      try {
        sender.send('plugin-installations:changed', state.revision);
      } catch (error) {
        console.warn('Plugin notification failed', error.message);
      }
    }
    return state;
  });
  const isTransactionName = name =>
    name.startsWith('.package-txn-') || /\.(?:previous|staged|restore)-[A-Za-z0-9-]+$/.test(name);
  async function recoverAtRoot(root) {
    if (findUserPluginRoot(app, root) !== root) return;
    for (const item of fs.readdirSync(root, { withFileTypes: true })) {
      if (!item.name.startsWith('.package-txn-')) continue;
      const pluginId = item.name.slice('.package-txn-'.length);
      try {
        const target = checkedInstallPath({ pluginId, installPath: path.join(root, pluginId) });
        await pluginPackageStore.withTarget(target, pluginId, async () => {});
      } catch (error) {
        console.warn('[Plugins] Interrupted package transaction retained:', error.message);
      }
    }
  }

  function checkedLegacyDestination(filePath, directory = false) {
    const safe = assertPluginPath(app, filePath, 'plugin destination');
    const root = findUserPluginRoot(app, safe);
    const parts = path.relative(root, safe).split(path.sep);
    if (!parts[0] || (directory ? parts.length !== 1 : parts.length < 2)) {
      throw new Error('Plugin destination must be within a direct plugin child');
    }
    const target = checkedInstallPath({ pluginId: parts[0], installPath: path.join(root, parts[0]) });
    if (
      isTransactionName(parts[0]) ||
      pluginPackageStore.isBusy(target) ||
      parts.some(part => part.toLowerCase() === pluginPackageStore.RECEIPT_FILE) ||
      fs.existsSync(path.join(target, pluginPackageStore.RECEIPT_FILE)) ||
      fs.existsSync(path.join(root, '.package-txn-' + parts[0]))
    ) {
      throw new Error('Use inspected package installation to modify an installed package');
    }
    let candidate = root;
    for (const part of parts) {
      candidate = path.join(candidate, part);
      if (fs.existsSync(candidate) && fs.lstatSync(candidate).isSymbolicLink()) {
        throw new Error('Plugin destination escapes allowed root or is a symbolic link');
      }
    }
    return safe;
  }
  /**
   * Get plugin paths for both built-in and user-installed plugins
   * Returns different paths based on whether app is packaged
   */
  ipcMain.handle('get-plugin-paths', async () => {
    return resolvePluginPaths();
  });

  /**
   * Ensure a directory exists, creating it if necessary
   */
  ipcMain.handle('ensure-directory', async (event, dirPath) => {
    try {
      const safeDirPath =
        typeof dirPath === 'string' && findUserPluginRoot(app, dirPath)
          ? assertPluginPath(app, dirPath, 'plugin directory')
          : assertAllowedFileAccess(app, dirPath, { operation: 'create directory' });
      if (!fs.existsSync(safeDirPath)) {
        fs.mkdirSync(safeDirPath, { recursive: true });
        console.log('Created directory:', safeDirPath);
      }
      return { success: true, path: safeDirPath };
    } catch (error) {
      console.error('Failed to create directory:', error);
      return { success: false, error: error.message };
    }
  });

  /**
   * List all plugins in a given directory
   */
  ipcMain.handle('list-plugins', async (event, pluginPath) => {
    try {
      const safePluginPath = assertPluginPath(app, pluginPath);
      if (!fs.existsSync(safePluginPath)) {
        return { success: true, plugins: [] };
      }

      await recoverAtRoot(safePluginPath);
      const items = fs.readdirSync(safePluginPath, { withFileTypes: true });
      const plugins = items
        .filter(item => item.isDirectory() && !isTransactionName(item.name))
        .map(item => ({
          id: item.name,
          path: path.join(safePluginPath, item.name),
          hasManifest: fs.existsSync(path.join(safePluginPath, item.name, 'plugin.json')),
        }));

      return { success: true, plugins };
    } catch (error) {
      console.error('Failed to list plugins:', error);
      return { success: false, error: error.message, plugins: [] };
    }
  });

  /**
   * Select plugin file for manual installation
   */
  ipcMain.handle('select-plugin-file', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Select Plugin File or Directory',
      properties: ['openFile', 'openDirectory'],
      filters: [
        { name: 'Plugin Files', extensions: ['js', 'zip'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    return rememberApprovedDialogPaths(result, {
      source: 'user-plugin-file-dialog',
      operation: 'select-plugin-file',
    });
  });

  // A single native selection, not a renderer-supplied read path. No
  // temporary extraction or durable filesystem read grant is needed.
  ipcMain.handle('read-local-plugin-package', async () => {
    try {
      const selected = await dialog.showOpenDialog({
        title: 'Select Plugin Package',
        properties: ['openFile', 'openDirectory'],
        filters: [{ name: 'Plugin Packages', extensions: ['zip', 'js'] }],
      });
      if (selected.canceled || selected.filePaths.length !== 1) return { success: false, canceled: true };
      const source = selected.filePaths[0];
      const info = fs.lstatSync(source);
      if (info.isSymbolicLink()) throw new Error('Plugin source must not be a symbolic link');
      let files;
      let bytes;
      if (info.isDirectory()) {
        files = await pluginPackageStore.readDirectory(source);
      } else if (info.isFile() && source.toLowerCase().endsWith('.zip')) {
        bytes = await pluginPackageStore.readBounded(source, MAX_PACKAGE_BYTES);
        files = parseArchive(bytes);
      } else if (info.isFile() && source.toLowerCase().endsWith('.js')) {
        const code = await pluginPackageStore.readBounded(source, MAX_PACKAGE_BYTES);
        const id = path.basename(source).slice(0, -3);
        const header = code.toString('utf8').split('\n').slice(0, 50).join('\n');
        const metadata = key => header.match(new RegExp('@' + key + '\\s+([^\\r\\n]+)'))?.[1]?.trim();
        const manifest = {
          id,
          name: metadata('name') || id,
          version: metadata('version') || '1.0.0',
          description: metadata('description') || '',
          author: metadata('author') || 'Unknown',
          functions: [],
        };
        files = new Map([
          ['plugin.json', Buffer.from(JSON.stringify(manifest))],
          ['index.js', code],
        ]);
      } else throw new Error('Select a ZIP, JavaScript file or plugin directory');
      const manifests = [...files.keys()].filter(name =>
        ['plugin.json', 'manifest.json'].includes(path.posix.basename(name))
      );
      if (manifests.length !== 1) throw new Error('Plugin package must contain one plugin.json or manifest.json root');
      const rootManifest = manifests[0];
      const manifest = JSON.parse(files.get(rootManifest).toString('utf8'));
      sanitizePluginId(manifest?.id);
      if (rootManifest.includes('/')) {
        if (!bytes) throw new Error('Plugin folder must contain plugin.json at its root');
        const prefix = path.posix.dirname(rootManifest) + '/';
        if ([...files.keys()].some(name => !name.startsWith(prefix))) {
          throw new Error('Plugin archive contains files outside its plugin root');
        }
        files = new Map([...files].map(([name, data]) => [name.slice(prefix.length), data]));
        bytes = null;
      }
      if (!bytes) {
        const zip = new AdmZip();
        for (const [name, data] of files) zip.addFile(name, data);
        bytes = zip.toBuffer();
      }
      const evidence = inspectPluginPackage({
        data: bytes,
        manifest,
        pluginId: manifest.id,
        version: manifest.version,
      });
      return { success: true, canceled: false, data: new Uint8Array(bytes), manifest, evidence };
    } catch (error) {
      return { success: false, canceled: false, error: error.message };
    }
  });

  /**
   * Get plugin file information
   */
  ipcMain.handle('get-plugin-file-info', async (event, filePath) => {
    try {
      const safeFilePath = assertAllowedFileAccess(app, filePath, {
        operation: 'inspect plugin file',
        mustExist: true,
      });
      const stats = fs.statSync(safeFilePath);
      return {
        exists: true,
        isDirectory: stats.isDirectory(),
        isFile: stats.isFile(),
        size: stats.size,
        modified: stats.mtime,
      };
    } catch (error) {
      return {
        exists: false,
        error: error.message,
      };
    }
  });

  /**
   * Read plugin file content
   */
  ipcMain.handle('read-plugin-file', async (event, filePath) => {
    try {
      const safeFilePath = assertAllowedFileAccess(app, filePath, { operation: 'read plugin file', mustExist: true });
      return fs.readFileSync(safeFilePath, 'utf8');
    } catch (error) {
      throw new Error(`Failed to read plugin file: ${error.message}`);
    }
  });

  /**
   * Check if file exists
   */
  ipcMain.handle('check-file-exists', async (event, filePath) => {
    try {
      const safeFilePath = assertAllowedFileAccess(app, filePath, { operation: 'check file' });
      return fs.existsSync(safeFilePath);
    } catch (error) {
      return false;
    }
  });

  /**
   * Scan plugin directory for all plugin files
   * Looks for both directories with plugin.json and standalone .js files
   */
  ipcMain.handle('scan-plugin-directory', async () => {
    try {
      const paths = resolvePluginPaths();

      const plugins = [];

      // Scan both plugin directories
      const dirsToScan = [
        { path: paths.builtinPluginsPath, type: 'builtin' },
        { path: paths.userPluginsPath, type: 'user' },
      ];

      for (const dirInfo of dirsToScan) {
        const directory = dirInfo.type === 'user' ? assertPluginPath(app, dirInfo.path) : dirInfo.path;
        if (!fs.existsSync(directory)) {
          continue;
        }

        if (dirInfo.type === 'user') await recoverAtRoot(directory);
        const items = fs.readdirSync(directory, { withFileTypes: true });

        for (const item of items) {
          if (isTransactionName(item.name)) continue;
          const itemPath = path.join(directory, item.name);

          // Check for plugin directories with plugin.json
          if (item.isDirectory()) {
            try {
              const manifestPath = assertInsideRoot(itemPath, path.join(itemPath, 'plugin.json'), 'plugin manifest');
              if (fs.existsSync(manifestPath)) {
                const manifest =
                  dirInfo.type === 'user'
                    ? (
                        await pluginPackageStore.loadPackage(
                          checkedInstallPath({ pluginId: item.name, installPath: itemPath }),
                          item.name
                        )
                      ).manifest
                    : JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
                plugins.push({
                  id: manifest.id || item.name,
                  name: manifest.name || item.name,
                  description: manifest.description || 'No description available',
                  version: manifest.version || '1.0.0',
                  author: manifest.author || 'Unknown',
                  category: manifest.category || 'general',
                  type: dirInfo.type,
                  file: item.name,
                  path: itemPath,
                  hasManifest: true,
                  functions: manifest.functions || [],
                  main: manifest.main || 'index.js',
                });
              }
            } catch (error) {
              console.error(`Failed to read manifest for ${item.name}:`, error);
            }
          }
          // Check for standalone .js files that might be plugins
          else if (item.isFile() && item.name.endsWith('.js') && item.name !== 'index.js') {
            try {
              // Read first few lines to check for plugin metadata
              const content = fs.readFileSync(itemPath, 'utf8');
              const lines = content.split('\n').slice(0, 50);

              // Look for plugin metadata in comments or class definition
              let pluginName = item.name.replace('.js', '');
              let pluginDescription = 'JavaScript plugin file';
              let pluginVersion = '1.0.0';
              let pluginAuthor = 'Unknown';

              // Try to extract metadata from comments
              for (const line of lines) {
                const nameMatch = line.match(/@name\s+(.+)/);
                const descMatch = line.match(/@description\s+(.+)/);
                const versionMatch = line.match(/@version\s+(.+)/);
                const authorMatch = line.match(/@author\s+(.+)/);

                if (nameMatch) pluginName = nameMatch[1].trim();
                if (descMatch) pluginDescription = descMatch[1].trim();
                if (versionMatch) pluginVersion = versionMatch[1].trim();
                if (authorMatch) pluginAuthor = authorMatch[1].trim();
              }

              plugins.push({
                id: item.name.replace('.js', ''),
                name: pluginName,
                description: pluginDescription,
                version: pluginVersion,
                author: pluginAuthor,
                category: 'general',
                type: dirInfo.type,
                file: item.name,
                path: itemPath,
                hasManifest: false,
                isStandalone: true,
              });
            } catch (error) {
              console.error(`Failed to read plugin file ${item.name}:`, error);
            }
          }
        }
      }

      return {
        success: true,
        plugins,
        paths: {
          builtinPluginsPath: paths.builtinPluginsPath,
          userPluginsPath: paths.userPluginsPath,
        },
      };
    } catch (error) {
      console.error('Failed to scan plugin directory:', error);
      return {
        success: false,
        error: error.message,
        plugins: [],
      };
    }
  });

  /**
   * Load detailed metadata for a specific plugin
   */
  ipcMain.handle('load-plugin-metadata', async (event, pluginPath) => {
    try {
      const safePluginPath =
        typeof pluginPath === 'string' && findUserPluginRoot(app, pluginPath)
          ? assertPluginPath(app, pluginPath, 'plugin metadata path')
          : assertAllowedFileAccess(app, pluginPath, {
              operation: 'load plugin metadata',
              mustExist: true,
            });
      const stats = fs.statSync(safePluginPath);

      if (stats.isDirectory()) {
        // Try to load plugin.json
        const manifestPath = assertInsideRoot(
          safePluginPath,
          path.join(safePluginPath, 'plugin.json'),
          'plugin manifest'
        );
        if (fs.existsSync(manifestPath)) {
          const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
          return { success: true, metadata: manifest };
        }

        // Try to load from package.json
        const packagePath = assertInsideRoot(
          safePluginPath,
          path.join(safePluginPath, 'package.json'),
          'plugin package'
        );
        if (fs.existsSync(packagePath)) {
          const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
          return {
            success: true,
            metadata: {
              id: pkg.name,
              name: pkg.name,
              description: pkg.description || 'No description',
              version: pkg.version,
              author: pkg.author || 'Unknown',
              main: pkg.main || 'index.js',
            },
          };
        }
      } else if (stats.isFile() && safePluginPath.endsWith('.js')) {
        // Parse JavaScript file for metadata
        const content = fs.readFileSync(safePluginPath, 'utf8');
        const lines = content.split('\n');

        const metadata = {
          id: path.basename(safePluginPath, '.js'),
          name: path.basename(safePluginPath, '.js'),
          description: 'No description',
          version: '1.0.0',
          author: 'Unknown',
          functions: [],
        };

        // Extract metadata from JSDoc comments
        for (let i = 0; i < Math.min(100, lines.length); i++) {
          const line = lines[i];
          if (line.includes('@name')) metadata.name = line.split('@name')[1].trim();
          if (line.includes('@description')) metadata.description = line.split('@description')[1].trim();
          if (line.includes('@version')) metadata.version = line.split('@version')[1].trim();
          if (line.includes('@author')) metadata.author = line.split('@author')[1].trim();
        }

        // Try to extract function names
        const functionMatches = content.match(
          /(?:async\s+)?function\s+(\w+)|(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s+)?function|(?:async\s+)?(\w+)\s*\(/g
        );
        if (functionMatches) {
          metadata.functions = functionMatches.map(match => {
            const name = match.match(/\w+/g)[match.includes('function') ? 1 : 0];
            return { name };
          });
        }

        return { success: true, metadata };
      }

      return {
        success: false,
        error: 'Not a valid plugin file or directory',
      };
    } catch (error) {
      console.error('Failed to load plugin metadata:', error);
      return {
        success: false,
        error: error.message,
      };
    }
  });

  /**
   * Extract plugin zip file
   */
  ipcMain.handle('extract-plugin-zip', async (event, zipPath) => {
    try {
      assertAllowedFileAccess(app, zipPath, {
        operation: 'extract plugin zip',
        mustExist: true,
      });
      const result = await extractPluginArchive(zipPath, app.getPath('temp'));
      permissionBroker.grantPath(result.extractPath, {
        source: 'plugin-archive-extraction',
        capabilities: [FILE_CAPABILITIES.READ, FILE_CAPABILITIES.LIST],
        recursive: true,
      });
      return result;
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  /**
   * Copy plugin directory
   */
  ipcMain.handle('copy-plugin-directory', async (event, sourcePath, destPath) => {
    try {
      const safeSourcePath = assertAllowedFileAccess(app, sourcePath, {
        operation: 'copy plugin source',
        capability: FILE_CAPABILITIES.READ,
        mustExist: true,
      });
      const safeDestPath = checkedLegacyDestination(destPath, true);
      if (isSubPathSafe(resolveFileAccessPath(safeSourcePath), resolveFileAccessPath(safeDestPath))) {
        throw new Error('Plugin destination must be outside the source directory');
      }
      // Validate and bound every input before any writes, then resolve each
      // destination against its legacy directory. Verified packages cannot use this API.
      const files = await pluginPackageStore.readDirectory(safeSourcePath);
      checkedLegacyDestination(destPath, true);
      for (const [name] of files) {
        assertInsideRoot(safeDestPath, path.join(safeDestPath, name), 'plugin destination');
        checkedLegacyDestination(path.join(safeDestPath, name));
      }
      for (const [name, content] of files) {
        const destination = assertInsideRoot(safeDestPath, path.join(safeDestPath, name), 'plugin destination');
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.writeFileSync(destination, content);
      }
      return { success: true };
    } catch (error) {
      console.error('Failed to copy plugin directory:', error);
      return { success: false, error: error.message };
    }
  });

  /**
   * Copy single plugin file
   */
  ipcMain.handle('copy-plugin-file', async (event, sourcePath, destPath) => {
    try {
      const safeSourcePath = assertAllowedFileAccess(app, sourcePath, {
        operation: 'copy plugin file source',
        capability: FILE_CAPABILITIES.READ,
        mustExist: true,
      });
      const safeDestPath = checkedLegacyDestination(destPath);
      if (!fs.lstatSync(safeSourcePath).isFile() || fs.statSync(safeSourcePath).size > 32 * 1024 * 1024) {
        throw new Error('Invalid plugin file size');
      }
      const destDir = path.dirname(safeDestPath);
      if (!fs.existsSync(destDir)) {
        fs.mkdirSync(destDir, { recursive: true });
      }
      fs.copyFileSync(safeSourcePath, safeDestPath);
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  /**
   * Write plugin file (for creating manifests, etc.)
   */
  ipcMain.handle('write-plugin-file', async (event, filePath, content) => {
    try {
      const safeFilePath = checkedLegacyDestination(filePath);
      if (typeof content !== 'string' || Buffer.byteLength(content) > 32 * 1024 * 1024) {
        throw new Error('Invalid plugin file size');
      }
      const dir = path.dirname(safeFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(safeFilePath, content, 'utf8');
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  /**
   * Write complete plugin package to disk
   * Handles both JSON (mock packages) and ZIP (real packages) data
   */
  ipcMain.handle('inspect-plugin-package', async (event, options) => {
    try {
      return { success: true, evidence: inspectPluginPackage(options) };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  const checkedInstallPath = options => {
    const pluginId = sanitizePluginId(options?.pluginId);
    const installPath = assertPluginPath(app, options.installPath, 'plugin install path');
    const root = findUserPluginRoot(app, installPath);
    if (
      !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(pluginId) ||
      /[ .]$/.test(pluginId) ||
      /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(pluginId) ||
      path.dirname(installPath) !== root ||
      path.basename(installPath) !== pluginId
    ) {
      throw new Error('Plugin install path must match its id as a direct child of the plugin root');
    }
    if (fs.existsSync(root)) {
      for (const name of fs.readdirSync(root)) {
        if (name !== pluginId && name.normalize('NFC').toLowerCase() === pluginId.normalize('NFC').toLowerCase()) {
          throw new Error('Plugin install path collides with another package identity');
        }
      }
    }
    if (fs.existsSync(installPath) && !fs.lstatSync(installPath).isDirectory()) {
      throw new Error('Invalid plugin install directory');
    }
    return installPath;
  };
  ipcMain.handle('write-plugin-files', async (event, options) => {
    try {
      if (!/^[a-f0-9]{64}$/.test(options?.packageSha256 || '')) {
        throw new Error('Inspected plugin package digest is required');
      }
      return await pluginPackageStore.installPackage({ ...options, installPath: checkedInstallPath(options) });
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
  ipcMain.handle('backup-plugin-package', async (event, options) => {
    try {
      return await pluginPackageStore.backupPackage(
        checkedInstallPath(options),
        path.join(app.getPath('userData'), 'plugin-rollbacks'),
        options.pluginId,
        options.version
      );
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
  ipcMain.handle('restore-plugin-package', async (event, options) => {
    try {
      return await pluginPackageStore.restorePackage(
        checkedInstallPath(options),
        path.join(app.getPath('userData'), 'plugin-rollbacks'),
        options.pluginId,
        options.snapshotId,
        {
          expectedVersion: options.expectedVersion,
          expectedPackageSha256: options.expectedPackageSha256,
          expectedInstalledSha256: options.expectedInstalledSha256,
          expectedCurrentInstalledSha256: options.expectedCurrentInstalledSha256,
        }
      );
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  /**
   * Load plugin from disk for restoration
   */
  ipcMain.handle('load-plugin-from-disk', async (event, options) => {
    try {
      return await pluginPackageStore.loadPackage(checkedInstallPath(options), options.pluginId);
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('delete-plugin-files', async (event, options) => {
    try {
      return await pluginPackageStore.deletePackage(
        checkedInstallPath(options),
        options.pluginId,
        options.expectedInstalledSha256
      );
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
}

module.exports = { registerPluginsIpcHandlers };
