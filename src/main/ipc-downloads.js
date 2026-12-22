// @ts-check
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const {
  createSecureWebPreferences,
  rememberApprovedDialogPaths,
  getDefaultWritableRoots,
  assertAllowedFileAccess,
} = require('./security-utils');

function sourceFailure(message) {
  return Object.assign(new Error(message), { errorCode: 'DOWNLOAD_SOURCE_FAILED' });
}

async function validatePdf(bytes) {
  if (bytes.subarray(0, 5).toString() !== '%PDF-' || !bytes.subarray(-1024).includes('%%EOF')) {
    throw sourceFailure('Expected a complete PDF, received invalid content');
  }
  try {
    const { PDFDocument } = require('pdf-lib');
    const document = await PDFDocument.load(bytes, { updateMetadata: false });
    if (!document.getPageCount()) throw new Error('No pages');
  } catch {
    throw sourceFailure('Cannot read PDF pages');
  }
}

function registerDownloadsIpcHandlers({
  ipcMain,
  app,
  writeFileAtomically,
  assertWriteDeadline,
  withFileWriteLock,
  BrowserWindow,
}) {
  const downloadsBySender = new WeakMap();

  ipcMain.handle('cancel-internet-download', (event, requestId) => {
    downloadsBySender.get(event.sender)?.get(requestId)?.abort(new Error('Download cancelled'));
  });

  ipcMain.handle('download-internet-file', async (event, options = {}) => {
    const sender = event.sender;
    const controller = new AbortController();
    let downloads;
    let requestId;
    let deadlineTimer;

    try {
      const { url, destinationPath, filename } = options;
      const deadline = Date.now() + 120000;
      const commitNotAfter = Number.isFinite(options.commitNotAfter)
        ? Math.min(options.commitNotAfter, deadline)
        : deadline;
      const assertCanWrite = () => {
        controller.signal.throwIfAborted();
        assertWriteDeadline(commitNotAfter);
      };
      assertCanWrite();
      if (typeof url !== 'string' || !url) throw new Error('Invalid URL provided');
      const urlObj = new URL(url);
      if (!['http:', 'https:'].includes(urlObj.protocol)) {
        throw new Error('Only HTTP and HTTPS downloads are allowed');
      }
      const protocol = urlObj.protocol === 'https:' ? require('https') : require('http');

      const extractedFilename = path.basename(filename || path.basename(urlObj.pathname) || 'downloaded_file');
      const safeDestDir = assertAllowedFileAccess(app, destinationPath || app.getPath('downloads'), {
        operation: 'download destination',
      });
      const requestedPath = path.join(safeDestDir, extractedFilename);
      const access = { operation: 'download target', resolvePhysical: true };
      const destination = assertAllowedFileAccess(app, requestedPath, access);
      const validateTarget = () => {
        assertCanWrite();
        if (assertAllowedFileAccess(app, requestedPath, access) !== destination) {
          throw new Error('The download destination changed before publication');
        }
      };

      const id = options.requestId ?? crypto.randomUUID();
      if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) {
        throw new Error('Invalid download request identifier');
      }
      downloads = downloadsBySender.get(sender);
      if (!downloads) {
        const activeDownloads = new Map();
        downloads = activeDownloads;
        downloadsBySender.set(sender, activeDownloads);
        sender.once('destroyed', () => {
          for (const active of activeDownloads.values()) active.abort(new Error('Download window closed'));
        });
      }
      if (downloads.has(id)) throw new Error('A download already has this identifier');
      downloads.set(id, controller);
      requestId = id;
      const remainingMs = Number.isFinite(commitNotAfter) ? commitNotAfter - Date.now() : 0;
      if (remainingMs > 0 && remainingMs <= 2 ** 31 - 1) {
        deadlineTimer = setTimeout(() => {
          controller.abort(new Error('Download deadline elapsed before publication'));
        }, remainingMs);
      }

      await fs.promises.mkdir(safeDestDir, { recursive: true });
      validateTarget();
      let downloadedBytes = 0;
      await writeFileAtomically(
        destination,
        async handle => {
          const response = await new Promise((resolve, reject) => {
            const request = protocol.get(urlObj, { signal: controller.signal }, resolve);
            request.on('error', error => reject(sourceFailure(error.message)));
            request.setTimeout(60000, () => request.destroy(new Error('Download timeout (60 seconds)')));
          });
          try {
            const { statusCode, statusMessage, headers } = response;
            if (statusCode >= 300 && statusCode < 400 && headers.location) {
              throw Object.assign(sourceFailure('Redirected downloads must be retried with the final HTTPS URL'), {
                redirectUrl: headers.location,
              });
            }
            if (statusCode !== 200) throw sourceFailure(`HTTP Error: ${statusCode} ${statusMessage}`);
            const totalBytes = Number.parseInt(headers['content-length'], 10);
            const pdf =
              /\.pdf$/i.test(extractedFilename) ||
              /\/pdf\/?$|\.pdf$/i.test(urlObj.pathname) ||
              urlObj.searchParams.get('blobtype') === 'pdf' ||
              /^application\/pdf\b/i.test(headers['content-type'] || '');
            const chunks = [];
            const maxPdfBytes = 64 * 1024 * 1024;
            const downloadChunks = async function* () {
              for await (const chunk of response) {
                downloadedBytes += chunk.length;
                if (pdf) {
                  if (downloadedBytes > maxPdfBytes) throw new Error('PDF exceeds the 64 MiB validation limit');
                  chunks.push(chunk);
                }
                if (totalBytes && !sender.isDestroyed()) {
                  sender.send('download-progress', {
                    url,
                    progress: Math.round((downloadedBytes / totalBytes) * 100),
                    downloadedBytes,
                    totalBytes,
                  });
                }
                yield chunk;
              }
            };
            await handle.writeFile(downloadChunks(), { signal: controller.signal });
            if (!response.complete || (Number.isFinite(totalBytes) && totalBytes !== downloadedBytes)) {
              throw sourceFailure('Download ended before the response was complete');
            }
            if (pdf) await validatePdf(Buffer.concat(chunks));
          } finally {
            response.destroy();
          }
        },
        commitNotAfter,
        {
          validateTarget,
          // Leave other writes free to proceed while the network transfer is still running.
          commit: publish =>
            withFileWriteLock(destination, async () => {
              validateTarget();
              const previous = await fs.promises.stat(destination).catch(error => {
                if (error.code === 'ENOENT') return null;
                throw error;
              });
              if (previous && !previous.isFile()) throw new Error('The download destination is not a regular file');
              if (previous) await fs.promises.access(destination, fs.constants.W_OK);
              await publish(previous ? previous.mode & 0o777 : 0o666 & ~process.umask());
            }),
        }
      );
      return { success: true, filePath: requestedPath, filename: extractedFilename, fileSize: downloadedBytes, url };
    } catch (error) {
      const failure = controller.signal.reason || error;
      return {
        success: false,
        error: failure.message,
        ...(failure.errorCode ? { errorCode: failure.errorCode } : {}),
        ...(failure.redirectUrl ? { redirectUrl: failure.redirectUrl } : {}),
      };
    } finally {
      clearTimeout(deadlineTimer);
      if (requestId) downloads.delete(requestId);
    }
  });

  /**
   * Open a markdown file in a dedicated viewer window
   */
  ipcMain.handle('open-markdown-viewer', async (event, options) => {
    const { filePath, title } = options;

    try {
      const safeFilePath = assertAllowedFileAccess(app, filePath, {
        operation: 'open markdown viewer',
        mustExist: true,
        allowedRoots: [app.getAppPath(), ...getDefaultWritableRoots(app)],
      });
      console.log(`[Markdown Viewer] Opening: ${safeFilePath}`);

      // Validate file path
      if (!safeFilePath || typeof safeFilePath !== 'string') {
        return { success: false, error: 'Invalid file path provided' };
      }

      // Check if file exists
      if (!fs.existsSync(safeFilePath)) {
        return { success: false, error: `File not found: ${safeFilePath}` };
      }

      // Check file extension
      const ext = path.extname(safeFilePath).toLowerCase();
      if (ext !== '.md' && ext !== '.markdown') {
        console.warn(`[Markdown Viewer] File is not a markdown file: ${ext}`);
      }

      // Read the file content
      const content = fs.readFileSync(safeFilePath, 'utf8');
      const fileName = path.basename(safeFilePath);
      const windowTitle = title || `${fileName} - Markdown Viewer`;

      // Create viewer window
      const viewerWindow = new BrowserWindow({
        width: 900,
        height: 700,
        webPreferences: createSecureWebPreferences(),
        title: windowTitle,
        icon: path.join(__dirname, '..', 'assets', 'icon.png'),
        resizable: true,
        minimizable: true,
        maximizable: true,
        show: false,
      });

      // Send markdown content once window is ready
      viewerWindow.webContents.on('did-finish-load', () => {
        viewerWindow.webContents.send('load-markdown', {
          content: content,
          filePath: safeFilePath,
          fileName: fileName,
          title,
        });
      });

      viewerWindow.once('ready-to-show', () => {
        viewerWindow.show();
      });

      await viewerWindow.loadFile(path.join(__dirname, '..', 'markdown-viewer.html'));

      console.log(`[Markdown Viewer] Window opened for: ${fileName}`);

      return {
        success: true,
        filePath: filePath,
        fileName: fileName,
        windowTitle: windowTitle,
      };
    } catch (error) {
      console.error(`[Markdown Viewer] Error:`, error);
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('show-directory-dialog', async (event, options = {}) => {
    try {
      const { dialog } = require('electron');
      const result = await dialog.showOpenDialog(null, {
        properties: ['openDirectory'],
        title: options.title || 'Select Directory',
        defaultPath: options.defaultPath || undefined,
      });

      if (!result.canceled && result.filePaths.length > 0) {
        rememberApprovedDialogPaths(result, {
          source: 'user-load-file-dialog',
          operation: 'select-and-load-file',
        });
        return {
          success: true,
          canceled: false,
          filePaths: result.filePaths,
        };
      }

      return {
        success: true,
        canceled: true,
        filePaths: [],
      };
    } catch (error) {
      console.error('Error in show-directory-dialog:', error);
      return {
        success: false,
        error: error.message,
        canceled: true,
        filePaths: [],
      };
    }
  });
}

module.exports = { registerDownloadsIpcHandlers };
