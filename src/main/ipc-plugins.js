// @ts-check
const path = require('path');
const fs = require('fs');
const { inspectPluginPackage } = require('./plugin-package-inspector');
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
  safePluginJoin,
  sanitizePluginId,
} = require('./security-utils');

function registerPluginsIpcHandlers({ ipcMain, resolvePluginPaths, app, dialog, isSubPathSafe }) {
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

      const items = fs.readdirSync(safePluginPath, { withFileTypes: true });
      const plugins = items
        .filter(item => item.isDirectory())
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

        const items = fs.readdirSync(directory, { withFileTypes: true });

        for (const item of items) {
          const itemPath = path.join(directory, item.name);

          // Check for plugin directories with plugin.json
          if (item.isDirectory()) {
            try {
              const manifestPath = assertInsideRoot(itemPath, path.join(itemPath, 'plugin.json'), 'plugin manifest');
              if (fs.existsSync(manifestPath)) {
                const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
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
      const safeDestPath = assertPluginPath(app, destPath, 'plugin destination');
      if (isSubPathSafe(resolveFileAccessPath(safeSourcePath), resolveFileAccessPath(safeDestPath))) {
        throw new Error('Plugin destination must be outside the source directory');
      }
      // Recursive directory copy
      const copyRecursive = (src, dest) => {
        if (!fs.existsSync(dest)) {
          fs.mkdirSync(dest, { recursive: true });
        }

        const entries = fs.readdirSync(src, { withFileTypes: true });

        for (const entry of entries) {
          const srcPath = assertInsideRoot(safeSourcePath, path.join(src, entry.name), 'plugin source');
          const destPath = assertInsideRoot(safeDestPath, path.join(dest, entry.name), 'plugin destination');

          if (entry.isDirectory()) {
            copyRecursive(srcPath, destPath);
          } else {
            fs.copyFileSync(srcPath, destPath);
          }
        }
      };

      copyRecursive(safeSourcePath, safeDestPath);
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
      const safeDestPath = assertPluginPath(app, destPath, 'plugin destination file');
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
      const safeFilePath = assertPluginPath(app, filePath, 'plugin file');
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
    const pluginId = sanitizePluginId(options.pluginId);
    const installPath = assertPluginPath(app, options.installPath, 'plugin install path');
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(pluginId) || path.basename(installPath) !== pluginId) {
      throw new Error('Plugin install path must match its id');
    }
    return installPath;
  };
  ipcMain.handle('write-plugin-files', async (event, options) => {
    try {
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
        options.snapshotId
      );
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  /**
   * Load plugin from disk for restoration
   */
  ipcMain.handle('load-plugin-from-disk', async (event, options) => {
    const { pluginId, installPath } = options;
    const safePluginId = sanitizePluginId(pluginId);
    const safeInstallPath = assertPluginPath(app, installPath, 'plugin install path');

    console.log(`[Main] Loading plugin ${safePluginId} from ${safeInstallPath}`);

    try {
      // Check if plugin directory exists
      if (!fs.existsSync(safeInstallPath)) {
        return {
          success: false,
          error: `Plugin directory not found: ${safeInstallPath}`,
        };
      }

      // Read manifest
      const manifestPath = safePluginJoin(app, safeInstallPath, 'plugin.json', 'plugin manifest');
      if (!fs.existsSync(manifestPath)) {
        return {
          success: false,
          error: `Plugin manifest not found: ${manifestPath}`,
        };
      }

      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

      // List all files in plugin directory
      const files = fs.readdirSync(safeInstallPath);

      // Read index.js if exists
      let indexContent = null;
      const indexPath = safePluginJoin(app, safeInstallPath, 'index.js', 'plugin index');
      if (fs.existsSync(indexPath)) {
        indexContent = fs.readFileSync(indexPath, 'utf8');
      }

      console.log(`[Main] Loaded plugin ${safePluginId} with ${files.length} files`);

      return {
        success: true,
        pluginId: safePluginId,
        manifest,
        files,
        indexContent,
        installPath: safeInstallPath,
      };
    } catch (error) {
      console.error(`[Main] Failed to load plugin ${safePluginId}:`, error);
      return {
        success: false,
        error: error.message,
      };
    }
  });

  /**
   * Delete plugin files from disk (for uninstallation)
   */
  ipcMain.handle('delete-plugin-files', async (event, options) => {
    const { pluginId, installPath } = options;
    const safePluginId = sanitizePluginId(pluginId);
    const safeInstallPath = assertPluginPath(app, installPath, 'plugin install path');

    console.log(`[Main] Deleting plugin ${safePluginId} from ${safeInstallPath}`);

    try {
      // Check if plugin directory exists
      if (!fs.existsSync(safeInstallPath)) {
        console.log(`[Main] Plugin directory doesn't exist, nothing to delete: ${safeInstallPath}`);
        return {
          success: true,
          message: 'Plugin directory already deleted',
        };
      }

      // Recursively delete the plugin directory
      const deleteRecursive = dirPath => {
        if (fs.existsSync(dirPath)) {
          fs.readdirSync(dirPath).forEach(file => {
            const curPath = path.join(dirPath, file);
            if (fs.lstatSync(curPath).isDirectory()) {
              deleteRecursive(curPath);
            } else {
              fs.unlinkSync(curPath);
            }
          });
          fs.rmdirSync(dirPath);
        }
      };

      deleteRecursive(safeInstallPath);

      console.log(`[Main] Deleted plugin directory: ${safeInstallPath}`);

      return {
        success: true,
        pluginId: safePluginId,
        deletedPath: safeInstallPath,
      };
    } catch (error) {
      console.error(`[Main] Failed to delete plugin ${safePluginId}:`, error);
      return {
        success: false,
        error: error.message,
      };
    }
  });
}

module.exports = { registerPluginsIpcHandlers };
