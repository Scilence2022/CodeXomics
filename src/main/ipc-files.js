// @ts-check
const path = require('path');
const { createHash } = require('node:crypto');
const { getGenomeFileFormat, genbankBlocks } = require('../shared/genome-file-formats');
const fs = require('fs');
const workspaceHostManager = require('./workspace-host-manager');
const {
  permissionBroker,
  ALL_FILE_CAPABILITIES,
  FILE_CAPABILITIES,
  rememberApprovedDialogPaths,
  assertAllowedFileAccess,
  grantReadOnlyFileLoadPath,
} = require('./security-utils');
const { isGenomeSource, readGenomeSource, GenomeTextCache } = require('./genome-source');

function registerFilesIpcHandlers({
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
}) {
  const caches = new WeakMap();
  ipcMain.handle('configure-genome-cache', (event, megabytes, clear) => {
    const limit = Number.isInteger(megabytes) && megabytes > 0 && megabytes <= 2000 ? megabytes * 1024 ** 2 : 0;
    const current = caches.get(event.sender);
    if (clear || !limit || current?.limit !== limit) {
      caches.set(event.sender, new GenomeTextCache(limit));
    }
  });

  ipcMain.handle('genome-cache:status', event => {
    const cache = caches.get(event.sender);
    return {
      enabled: Boolean(cache?.limit),
      bytes: cache?.bytes ?? 0,
      limit: cache?.limit ?? 0,
      entries: cache?.entries.size ?? 0,
    };
  });

  // IPC handlers
  ipcMain.handle('read-file', async (event, filePath) => {
    try {
      const safeFilePath = assertAllowedFileAccess(app, filePath, {
        operation: 'read file',
        mustExist: true,
      });
      // Check file size first
      const stats = await fs.promises.stat(safeFilePath);
      const fileSizeMB = stats.size / (1024 * 1024);
      const extension = path.extname(safeFilePath).toLowerCase();

      // For BAM files, don't try to read as text
      if (extension === '.bam') {
        return {
          success: false,
          error: 'BAM files are binary format and should be handled by specialized BAM reader.',
          isBamFile: true,
          fileSize: stats.size,
        };
      }

      // For files larger than 500MB, refuse to read entirely into memory
      // JavaScript has a string length limit of ~512MB
      if (fileSizeMB > 500) {
        return {
          success: false,
          error: `File is too large (${fileSizeMB.toFixed(1)} MB) to read into memory. Use streaming mode instead.`,
          requiresStreaming: true,
          fileSize: stats.size,
        };
      }

      // For files larger than 100MB, warn but allow
      if (fileSizeMB > 100) {
        console.warn(`Reading large file into memory: ${fileSizeMB.toFixed(1)} MB`);
      }

      // Check if this is a gzip compressed file
      const isGzipped = extension === '.gz';

      if (isGenomeSource(safeFilePath)) {
        const source = await readGenomeSource(safeFilePath, { includeText: true, textCache: caches.get(event.sender) });
        return { success: true, data: source.text, genomeId: source.genomeId, sourceSha256: source.sha256, isGzipped };
      }

      if (isGzipped) {
        const { pipeline } = require('node:stream/promises');
        const { createGunzip } = require('node:zlib');
        const limit = 256 * 1024 * 1024;
        const decoder = new TextDecoder();
        const chunks = [];
        let bytes = 0;
        await pipeline(fs.createReadStream(safeFilePath), createGunzip(), async stream => {
          for await (const chunk of stream) {
            bytes += chunk.length;
            if (bytes > limit) throw new Error('Gzip output exceeds the 256 MiB import limit');
            chunks.push(decoder.decode(chunk, { stream: true }));
          }
          chunks.push(decoder.decode());
        });
        return { success: true, data: chunks.join(''), isGzipped: true };
      } else {
        const data = await fs.promises.readFile(safeFilePath, 'utf8');
        return { success: true, data };
      }
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Handle save dialog requests
  ipcMain.handle('show-save-dialog', async (event, options) => {
    try {
      const parentWindow =
        BrowserWindow.fromWebContents(event.sender) || workspaceHostManager.getNativeWindow(getMainGenomeTarget());
      const result = await dialog.showSaveDialog(parentWindow, options);
      return rememberApprovedDialogPaths(result, {
        source: 'user-save-dialog',
        capabilities: [FILE_CAPABILITIES.READ, FILE_CAPABILITIES.WRITE],
        operation: 'show-save-dialog',
      });
    } catch (error) {
      console.error('Error showing save dialog:', error);
      return { canceled: true, error: error.message };
    }
  });

  ipcMain.handle('show-open-file-dialog', async (event, options = {}) => {
    try {
      const ownerWindow =
        BrowserWindow.fromWebContents(event.sender) || workspaceHostManager.getNativeWindow(getMainGenomeTarget());
      const result = await dialog.showOpenDialog(ownerWindow, sanitizeOpenFileDialogOptions(options));

      if (result.canceled) {
        return { success: false, canceled: true, filePaths: [] };
      }

      rememberApprovedDialogPaths(result, {
        source: 'user-open-dialog',
        capabilities: [FILE_CAPABILITIES.READ, FILE_CAPABILITIES.WRITE],
        operation: 'show-open-file-dialog',
      });
      return {
        success: true,
        canceled: false,
        filePaths: result.filePaths,
      };
    } catch (error) {
      console.error('Error showing open file dialog:', error);
      return { success: false, canceled: false, filePaths: [], error: error.message };
    }
  });

  // Handle direct file write requests
  ipcMain.handle(
    'write-file',
    async (event, filePath, content, commitNotAfter, sourceGenomePath, exclusive = false) => {
      try {
        const access = { operation: 'write file', resolvePhysical: true };
        const destination = assertAllowedFileAccess(app, filePath, access);
        const requestedPath = path.resolve(filePath);
        const validateTarget = () => {
          if (assertAllowedFileAccess(app, requestedPath, access) !== destination) {
            throw new Error('The file write destination changed before export');
          }
          if (sourceGenomePath) {
            const source = assertAllowedFileAccess(app, sourceGenomePath, {
              operation: 'read source genome',
              resolvePhysical: true,
            });
            const sourceStat = fs.statSync(source, { throwIfNoEntry: false });
            const outputStat = fs.statSync(destination, { throwIfNoEntry: false });
            if (
              source === destination ||
              (sourceStat && outputStat && sourceStat.dev === outputStat.dev && sourceStat.ino === outputStat.ino)
            ) {
              throw new Error('Choose a different output file to preserve the source genome');
            }
          }
        };
        assertWriteDeadline(commitNotAfter);
        return await withFileWriteLock(destination, async () => {
          assertWriteDeadline(commitNotAfter);
          validateTarget();
          await fs.promises.mkdir(path.dirname(destination), { recursive: true });
          const previous = await fs.promises.stat(destination).catch(error => {
            if (error.code === 'ENOENT') return null;
            throw error;
          });
          if (previous && exclusive) return { success: false, errorCode: 'FILE_EXISTS', error: 'File already exists' };
          if (previous && !previous.isFile()) throw new Error('The export destination is not a regular file');
          if (previous) await fs.promises.access(destination, fs.constants.W_OK);
          await writeFileAtomically(destination, content, commitNotAfter, {
            mode: previous ? previous.mode & 0o777 : 0o666 & ~process.umask(),
            validateTarget,
            exclusive: exclusive === true,
          });
          const { size } = await fs.promises.stat(destination);
          return {
            success: true,
            filePath: requestedPath,
            fileName: path.basename(requestedPath),
            fileSize: size,
          };
        });
      } catch (error) {
        console.error('Error writing file:', error);
        return { success: false, error: error.message };
      }
    }
  );

  // Two-step confirmed in-place genome/plasmid overwrite.
  // Never bypasses write-file's sourceGenomePath guard; requires a registered
  // genome renderer sender, matching SHA-256 fingerprint, native dialog approval,
  // and writes a .bak backup atomically before replacing the original file.
  ipcMain.handle('overwrite-genome-file', async (event, payload = {}) => {
    try {
      if (typeof isRegisteredGenomeSender === 'function' && !isRegisteredGenomeSender(event)) {
        return {
          success: false,
          errorCode: 'UNAUTHORIZED',
          error: 'Unauthorized sender for genome overwrite',
        };
      }

      const { filePath, content, expectedSourceSha256 = null, summary = '' } = payload || {};
      if (typeof filePath !== 'string' || !filePath.trim()) {
        return { success: false, errorCode: 'INVALID_PATH', error: 'filePath is required' };
      }
      if (typeof content !== 'string' || !content.length) {
        return { success: false, errorCode: 'EMPTY_CONTENT', error: 'Non-empty sequence file content is required' };
      }
      if (/\.gz$/i.test(filePath.trim())) {
        return {
          success: false,
          errorCode: 'COMPRESSED_FILE',
          error: 'Compressed .gz files cannot be overwritten in place. Use Save Copy instead.',
        };
      }

      const access = {
        operation: 'write genome file',
        capability: FILE_CAPABILITIES.WRITE,
        mustExist: true,
        resolvePhysical: true,
      };
      const destination = assertAllowedFileAccess(app, filePath, access);
      const requestedPath = path.resolve(filePath);
      const validateTarget = () => {
        if (assertAllowedFileAccess(app, requestedPath, access) !== destination) {
          throw new Error('The overwrite destination changed before saving');
        }
      };

      const initialStat = await fs.promises.stat(destination);
      if (!initialStat.isFile()) {
        return { success: false, errorCode: 'NOT_A_FILE', error: 'The overwrite target is not a regular file' };
      }
      await fs.promises.access(destination, fs.constants.W_OK);

      if (expectedSourceSha256) {
        const currentIdentity = await readGenomeSource(destination, { includeText: false });
        if (currentIdentity.sha256 !== expectedSourceSha256) {
          return {
            success: false,
            errorCode: 'SOURCE_CHANGED',
            error: 'The file changed on disk since it was loaded. Use Save Copy to avoid overwriting external changes.',
          };
        }
      }

      const parentWindow =
        BrowserWindow.fromWebContents(event.sender) || workspaceHostManager.getNativeWindow(getMainGenomeTarget());
      const requestedBackupPath = `${requestedPath}.bak`;
      const backupAccess = {
        operation: 'write genome backup',
        capability: FILE_CAPABILITIES.WRITE,
        resolvePhysical: true,
      };
      const backupPath = assertAllowedFileAccess(app, requestedBackupPath, backupAccess);
      const detailLines = [requestedPath, '', `A backup copy will be written to:\n${backupPath}`];
      if (typeof summary === 'string' && summary.trim()) {
        detailLines.push('', summary.trim());
      }
      const confirmResult = await dialog.showMessageBox(parentWindow, {
        type: 'warning',
        buttons: ['Cancel', 'Overwrite Original File'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        title: 'Confirm Overwriting Original File',
        message: `Overwrite "${path.basename(requestedPath)}"?`,
        detail: detailLines.join('\n'),
      });
      if (!confirmResult || confirmResult.response !== 1) {
        return { success: false, canceled: true };
      }

      return await withFileWriteLock(destination, async () => {
        validateTarget();
        const previous = await fs.promises.stat(destination);
        if (!previous.isFile()) {
          throw new Error('The overwrite target is not a regular file');
        }
        await fs.promises.access(destination, fs.constants.W_OK);
        if (expectedSourceSha256) {
          const verifiedIdentity = await readGenomeSource(destination, { includeText: false });
          if (verifiedIdentity.sha256 !== expectedSourceSha256) {
            return {
              success: false,
              errorCode: 'SOURCE_CHANGED',
              error:
                'The file changed on disk since it was loaded. Use Save Copy to avoid overwriting external changes.',
            };
          }
        }

        const format = getGenomeFileFormat(requestedPath);
        if (!format || (format === 'fasta' ? !content.startsWith('>') : !/^LOCUS\s/.test(content))) {
          return { success: false, errorCode: 'FORMAT_MISMATCH', error: 'Output format does not match the source.' };
        }
        const originalBuffer = await fs.promises.readFile(destination);
        // Compare under the write lock, before replacing even the previous backup.
        if (format === 'genbank' && Array.isArray(payload.editedRecords)) {
          const source = genbankBlocks(originalBuffer.toString('utf8'));
          const candidate = genbankBlocks(content);
          const edited = new Set(payload.editedRecords);
          const order = [...candidate.keys()];
          if (
            source.size !== candidate.size ||
            [...source].some(
              ([name, block], i) => order[i] !== name || (!edited.has(name) && candidate.get(name) !== block)
            )
          ) {
            return {
              success: false,
              errorCode: 'RECORD_MISMATCH',
              error: 'An unedited GenBank record or the record order changed. Original preserved.',
            };
          }
        }
        if (assertAllowedFileAccess(app, requestedBackupPath, backupAccess) !== backupPath) {
          throw new Error('The backup destination changed before saving');
        }
        await writeFileAtomically(
          backupPath,
          async handle => {
            await handle.writeFile(originalBuffer);
          },
          undefined,
          {
            mode: previous.mode & 0o777,
          }
        );

        await writeFileAtomically(destination, content, undefined, {
          mode: previous.mode & 0o777,
          validateTarget,
        });

        caches.get(event.sender)?.remove(JSON.stringify([destination, false]));
        let updatedIdentity;
        let size;
        try {
          updatedIdentity = await readGenomeSource(destination, { includeText: false });
          if (updatedIdentity.sha256 !== createHash('sha256').update(content).digest('hex')) {
            throw new Error('Saved contents do not match the requested output.');
          }
          ({ size } = await fs.promises.stat(destination));
        } catch (error) {
          return {
            success: false,
            written: true,
            filePath: requestedPath,
            backupPath,
            errorCode: 'VERIFY_FAILED',
            error: error.message,
          };
        }

        return {
          success: true,
          verified: true,
          filePath: requestedPath,
          backupPath,
          sourceSha256: updatedIdentity.sha256,
          genomeId: updatedIdentity.genomeId,
          fileSize: size,
        };
      });
    } catch (error) {
      console.error('Error overwriting genome file:', error);
      return { success: false, error: error.message };
    }
  });

  // Handle safe Markdown (.md / .markdown) report/document writes
  const MAX_MARKDOWN_WRITE_BYTES = 10 * 1024 * 1024;
  ipcMain.handle('write-markdown-file', async (event, options = {}) => {
    try {
      const { filePath, content, overwrite = false, commitNotAfter } = options || {};
      if (typeof filePath !== 'string' || !filePath.trim()) {
        return { success: false, errorCode: 'INVALID_PATH', error: 'filePath is required' };
      }
      if (typeof content !== 'string' || !content.trim()) {
        return { success: false, errorCode: 'EMPTY_CONTENT', error: 'Non-empty Markdown content is required' };
      }
      if (Buffer.byteLength(content, 'utf8') > MAX_MARKDOWN_WRITE_BYTES) {
        return {
          success: false,
          errorCode: 'CONTENT_TOO_LARGE',
          error: 'Markdown content exceeds the 10 MiB limit',
        };
      }

      let targetPath = filePath.trim();
      if (/[\\/]$/.test(targetPath)) {
        return {
          success: false,
          errorCode: 'INVALID_PATH',
          error: 'filePath must include a filename, not end with a directory separator',
        };
      }

      const ext = path.extname(targetPath).toLowerCase();
      if (!ext) {
        targetPath = `${targetPath}.md`;
      } else if (ext !== '.md' && ext !== '.markdown') {
        return {
          success: false,
          errorCode: 'INVALID_EXTENSION',
          error: `write_markdown_file only supports .md or .markdown files (received "${ext}")`,
        };
      }

      const baseStem = path.basename(targetPath, path.extname(targetPath));
      if (!baseStem || baseStem === '.' || baseStem === '..') {
        return { success: false, errorCode: 'INVALID_PATH', error: 'Invalid Markdown filename' };
      }

      const access = { operation: 'write markdown file', resolvePhysical: true };
      const destination = assertAllowedFileAccess(app, targetPath, access);
      const requestedPath = path.resolve(targetPath);
      const validateTarget = () => {
        if (assertAllowedFileAccess(app, requestedPath, access) !== destination) {
          throw new Error('The Markdown write destination changed before saving');
        }
      };

      assertWriteDeadline(commitNotAfter);
      return await withFileWriteLock(destination, async () => {
        assertWriteDeadline(commitNotAfter);
        validateTarget();
        const previous = await fs.promises.stat(destination).catch(error => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
        if (previous && !previous.isFile()) {
          throw new Error('The Markdown destination is not a regular file');
        }
        if (previous && !overwrite) {
          return {
            success: false,
            errorCode: 'FILE_EXISTS',
            filePath: requestedPath,
            fileName: path.basename(requestedPath),
            error: `File already exists: ${requestedPath}. Choose a different filename (for example, append "_zh.md") or pass overwrite=true to replace it.`,
          };
        }
        if (previous) await fs.promises.access(destination, fs.constants.W_OK);
        await fs.promises.mkdir(path.dirname(destination), { recursive: true });
        await writeFileAtomically(destination, content, commitNotAfter, {
          mode: previous ? previous.mode & 0o777 : 0o666 & ~process.umask(),
          validateTarget,
        });
        const { size } = await fs.promises.stat(destination);
        return {
          success: true,
          filePath: requestedPath,
          fileName: path.basename(requestedPath),
          fileSize: size,
          overwritten: Boolean(previous),
        };
      });
    } catch (error) {
      console.error('Error writing markdown file:', error);
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('approve-working-directory', async (event, directoryPath, options = {}) => {
    try {
      if (!directoryPath || typeof directoryPath !== 'string') {
        throw new Error('Working directory approval requires a valid directory path');
      }

      const resolvedPath = path.resolve(directoryPath);
      const rootPath = path.parse(resolvedPath).root;
      if (resolvedPath === rootPath) {
        throw new Error('Refusing to approve filesystem root as a working directory');
      }

      // Diagnostics must never create a directory or grant new permissions.
      if (options.inspectOnly) {
        const physical = assertAllowedFileAccess(app, resolvedPath, {
          operation: 'inspect working directory',
          capability: FILE_CAPABILITIES.WRITE,
          resolvePhysical: true,
        });
        if (physical === path.parse(physical).root) throw new Error('Filesystem root is not a working directory');
        if (!(await fs.promises.stat(physical)).isDirectory()) throw new Error('Expected a directory');
        await fs.promises.access(physical, fs.constants.R_OK | fs.constants.W_OK);
        return { success: true, path: resolvedPath, permissions: { readable: true, writable: true } };
      }

      let created = false;
      const existingGrant =
        permissionBroker.findGrant(resolvedPath, { capability: FILE_CAPABILITIES.WRITE }) ||
        permissionBroker.findGrant(resolvedPath, { capability: FILE_CAPABILITIES.READ });
      let insideDefaultRoot = false;
      try {
        assertAllowedFileAccess(app, resolvedPath, {
          operation: 'approve working directory',
          allowApproved: false,
        });
        insideDefaultRoot = true;
      } catch (error) {
        insideDefaultRoot = false;
      }

      if (!insideDefaultRoot && !existingGrant) {
        throw new Error(
          `Working directory outside approved application directories requires prior user selection: ${resolvedPath}`
        );
      }

      if (!fs.existsSync(resolvedPath)) {
        if (!options.createIfMissing) {
          throw new Error(`Directory does not exist: ${resolvedPath}`);
        }

        const allowedCreatePath = assertAllowedFileAccess(app, resolvedPath, {
          operation: 'create working directory',
          allowApproved: true,
        });
        fs.mkdirSync(allowedCreatePath, { recursive: true });
        created = true;
      }

      const stats = fs.statSync(resolvedPath);
      if (!stats.isDirectory()) {
        throw new Error(`Path is not a directory: ${resolvedPath}`);
      }

      try {
        fs.accessSync(resolvedPath, fs.constants.R_OK | fs.constants.W_OK);
      } catch (error) {
        throw new Error(`Working directory is not readable and writable: ${resolvedPath}`);
      }

      permissionBroker.grantPath(resolvedPath, {
        source: existingGrant?.source || (insideDefaultRoot ? 'app-default-root' : 'prior-user-approval'),
        reason: 'Working directory approved after path validation',
        capabilities: ALL_FILE_CAPABILITIES,
        recursive: true,
        operation: 'approve-working-directory',
      });
      return {
        success: true,
        path: resolvedPath,
        created,
        permissions: {
          readable: true,
          writable: true,
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  });

  ipcMain.handle('get-file-info', async (event, filePath) => {
    try {
      const safeFilePath = assertAllowedFileAccess(app, filePath, {
        operation: 'inspect file',
        mustExist: true,
      });
      const stats = fs.statSync(safeFilePath);
      return {
        success: true,
        info: {
          size: stats.size,
          modified: stats.mtime,
          name: path.basename(safeFilePath),
          extension: path.extname(safeFilePath),
          isDirectory: stats.isDirectory(),
          isFile: stats.isFile(),
          path: safeFilePath,
        },
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('authorize-file-load', async (event, filePath, toolName) => {
    try {
      if (!FILE_LOAD_TOOLS.has(toolName)) {
        throw new Error(`Unsupported file-loading tool: ${toolName || 'unknown'}`);
      }

      const safeFilePath = grantReadOnlyFileLoadPath(filePath, {
        source: 'ai-file-load-tool',
        reason: `Explicit read-only file load requested by ${toolName}`,
        operation: toolName,
      });

      return { success: true, filePath: safeFilePath };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Drag-and-drop is an explicit user gesture, equivalent in trust to picking
  // the same files in an open dialog: grant read-only access to the dropped
  // paths so FileManager's broker-checked reads succeed.
  ipcMain.handle('authorize-file-drop', async (event, filePaths) => {
    try {
      if (!Array.isArray(filePaths) || filePaths.length === 0 || filePaths.length > 32) {
        throw new Error('File drop authorization expects between 1 and 32 file paths');
      }
      const grantedPaths = filePaths.map(filePath =>
        grantReadOnlyFileLoadPath(filePath, {
          source: 'user-file-drop',
          reason: 'Read-only access granted by an explicit user drag-and-drop gesture',
          operation: 'drop file',
        })
      );
      return { success: true, filePaths: grantedPaths };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // Fixed, read-only bundled fixture. The renderer cannot choose a source path.
  ipcMain.handle('benchmark:circle-path', () => {
    const root = app.isPackaged ? process.resourcesPath : app.getAppPath();
    return grantReadOnlyFileLoadPath(path.join(root, 'test_data', 'benchmark-circle.gbk'), {
      source: 'benchmark-fixture',
    });
  });

  ipcMain.handle('get-app-paths', async () => {
    const safeGetPath = name => {
      try {
        return app.getPath(name);
      } catch (error) {
        return '';
      }
    };

    return {
      success: true,
      paths: {
        appPath: app.getAppPath(),
        userData: safeGetPath('userData'),
        temp: safeGetPath('temp'),
        downloads: safeGetPath('downloads'),
        home: safeGetPath('home'),
        documents: safeGetPath('documents'),
      },
    };
  });
}

module.exports = { registerFilesIpcHandlers };
