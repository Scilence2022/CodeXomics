// @ts-check
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { setTimeout: delay } = require('node:timers/promises');
const {
  createSecureWebPreferences,
  rememberApprovedDialogPaths,
  getDefaultWritableRoots,
  assertAllowedFileAccess,
} = require('./security-utils');

function sourceFailure(message) {
  return Object.assign(new Error(message), { errorCode: 'DOWNLOAD_SOURCE_FAILED' });
}

const transientCodes = new Set([
  'EAI_AGAIN',
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EPIPE',
]);

function networkFailure(error) {
  // Node may report multiple address attempts with an empty AggregateError.message.
  const attempts = error.errors?.length ? error.errors : [error];
  const codes = [...new Set(attempts.map(item => item.code).filter(Boolean))];
  const details = [...new Set(attempts.map(item => item.message || item.code).filter(Boolean))];
  const phase = codes.some(code => code === 'ENOTFOUND' || code === 'EAI_AGAIN')
    ? 'DNS lookup failed'
    : codes.includes('ETIMEDOUT')
      ? 'Network timeout'
      : 'Network request failed';
  const message = details.join(' | ') || error.message || error.code || 'Unknown network error';
  const label = codes.length ? ' (' + codes.join(', ') + ')' : '';
  return Object.assign(sourceFailure(phase + label + ': ' + message), {
    retryable: attempts.every(item => transientCodes.has(item.code)),
  });
}

async function* readResponse(response) {
  try {
    yield* response;
  } catch (error) {
    throw networkFailure(error);
  }
}

// Restart with a fresh temporary file, including when a connection breaks mid-stream.
async function downloadWithRetry(writeAttempt, signal, deadline) {
  const retryDelayMs = 500;
  try {
    return await writeAttempt();
  } catch (error) {
    if (error.errorCode !== 'DOWNLOAD_SOURCE_FAILED' || !error.retryable || Date.now() + retryDelayMs >= deadline) {
      throw error;
    }
    await delay(retryDelayMs, undefined, { signal });
    signal.throwIfAborted();
    return writeAttempt();
  }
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

const MARKDOWN_IMAGE_MIME = Object.freeze({
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
});
const MAX_MARKDOWN_EMBEDDED_IMAGE_BYTES = 5 * 1024 * 1024;

function resolveLocalMarkdownImages(app, markdownContent, markdownFilePath) {
  const resolvedImages = {};
  if (!markdownContent || !markdownFilePath) return resolvedImages;
  const baseDir = path.resolve(path.dirname(markdownFilePath));
  const imagePattern = /!\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
  let match;
  while ((match = imagePattern.exec(markdownContent)) !== null) {
    const rawRef = match[1].replace(/^<|>$/g, '').trim();
    if (!rawRef || /^(?:https?:|data:|blob:|file:|#|\/)/i.test(rawRef)) continue;
    if (Object.prototype.hasOwnProperty.call(resolvedImages, rawRef)) continue;
    let decodedRef = rawRef;
    try {
      decodedRef = decodeURIComponent(rawRef);
    } catch {
      decodedRef = rawRef;
    }
    const ext = path.extname(decodedRef).toLowerCase();
    const mime = MARKDOWN_IMAGE_MIME[ext];
    if (!mime) continue;
    const candidatePath = path.resolve(baseDir, decodedRef);
    // Strict containment within the markdown document's own directory subtree.
    const rel = path.relative(baseDir, candidatePath);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    try {
      const safeImagePath = assertAllowedFileAccess(app, candidatePath, {
        operation: 'load markdown embedded image',
        mustExist: true,
        allowedRoots: [baseDir],
      });
      const stat = fs.statSync(safeImagePath);
      if (!stat.isFile() || stat.size > MAX_MARKDOWN_EMBEDDED_IMAGE_BYTES) continue;
      const bytes = fs.readFileSync(safeImagePath);
      resolvedImages[rawRef] = `data:${mime};base64,${bytes.toString('base64')}`;
    } catch {
      // Skip missing or disallowed local image references safely.
    }
  }
  return resolvedImages;
}

function registerDownloadsIpcHandlers({
  ipcMain,
  app,
  writeFileAtomically,
  assertWriteDeadline,
  withFileWriteLock,
  BrowserWindow,
  workspaceHostManager = null,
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
      const writeAttempt = async () => {
        validateTarget();
        let downloadedBytes = 0;
        await writeFileAtomically(
          destination,
          async handle => {
            const response = await new Promise((resolve, reject) => {
              const request = protocol.get(urlObj, { signal: controller.signal }, resolve);
              request.on('error', error => reject(networkFailure(error)));
              request.setTimeout(60000, () =>
                request.destroy(Object.assign(new Error('Download timeout (60 seconds)'), { code: 'ETIMEDOUT' }))
              );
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
                for await (const chunk of readResponse(response)) {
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
                throw Object.assign(sourceFailure('Download ended before the response was complete'), {
                  retryable: true,
                });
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
        return downloadedBytes;
      };
      const downloadedBytes = await downloadWithRetry(writeAttempt, controller.signal, commitNotAfter);
      return { success: true, filePath: requestedPath, filename: extractedFilename, fileSize: downloadedBytes, url };
    } catch (error) {
      const failure = controller.signal.reason || error;
      return {
        success: false,
        error:
          failure.syscall && failure.code && !failure.errorCode
            ? 'Download file operation failed: ' + failure.message
            : failure.message || failure.code || 'Unknown download error',
        ...(failure.errorCode ? { errorCode: failure.errorCode } : {}),
        ...(failure.redirectUrl ? { redirectUrl: failure.redirectUrl } : {}),
      };
    } finally {
      clearTimeout(deadlineTimer);
      if (requestId) downloads.delete(requestId);
    }
  });

  /**
   * Open a markdown file (or inline markdown content) in a new workspace tab,
   * falling back to a dedicated viewer window when no workspace host is active
   * or when options.openInWindow === true.
   */
  ipcMain.handle('open-markdown-viewer', async (event, options = {}) => {
    const { filePath, content: inlineContent, title, openInWindow = false } = options || {};

    try {
      let content = '';
      let safeFilePath = null;
      let fileName = null;
      let resolvedImages = {};

      if (filePath) {
        safeFilePath = assertAllowedFileAccess(app, filePath, {
          operation: 'open markdown viewer',
          mustExist: true,
          allowedRoots: [app.getAppPath(), ...getDefaultWritableRoots(app)],
        });
        console.log(`[Markdown Viewer] Opening: ${safeFilePath}`);

        if (!safeFilePath || typeof safeFilePath !== 'string') {
          return { success: false, error: 'Invalid file path provided' };
        }
        if (!fs.existsSync(safeFilePath)) {
          return { success: false, error: `File not found: ${safeFilePath}` };
        }

        const ext = path.extname(safeFilePath).toLowerCase();
        if (ext !== '.md' && ext !== '.markdown') {
          console.warn(`[Markdown Viewer] File is not a markdown file: ${ext}`);
        }

        content = fs.readFileSync(safeFilePath, 'utf8');
        fileName = path.basename(safeFilePath);
        resolvedImages = resolveLocalMarkdownImages(app, content, safeFilePath);
      } else if (typeof inlineContent === 'string' && inlineContent.trim()) {
        content = inlineContent;
        fileName = (title ? String(title).replace(/[^a-zA-Z0-9._-]+/g, '_') : 'report') + '.md';
      } else {
        return { success: false, error: 'filePath or content is required' };
      }

      const windowTitle = title || `${fileName} - Markdown Viewer`;
      const htmlPath = path.join(__dirname, '..', 'markdown-viewer.html');
      const payload = {
        content,
        filePath: safeFilePath || '',
        fileName,
        title,
        resolvedImages,
      };

      // Prefer opening inside the workspace tab bar so experimental design
      // reports sit cleanly alongside genome/plasmid tabs.
      if (!openInWindow && typeof workspaceHostManager?.openMarkdownTab === 'function') {
        const tabInfo = await workspaceHostManager.openMarkdownTab({
          sender: event?.sender,
          title: title || fileName,
          webPreferences: createSecureWebPreferences(),
          htmlPath,
          payload,
        });
        if (tabInfo) {
          console.log(`[Markdown Viewer] Workspace tab opened for: ${fileName} (doc ${tabInfo.documentId})`);
          return {
            success: true,
            openedInTab: true,
            documentId: tabInfo.documentId,
            contextId: tabInfo.contextId,
            workspaceId: tabInfo.workspaceId,
            filePath: filePath || safeFilePath || null,
            fileName,
            windowTitle: tabInfo.title || windowTitle,
          };
        }
      }

      // Standalone window fallback
      const viewerWindow = new BrowserWindow({
        width: 980,
        height: 760,
        webPreferences: createSecureWebPreferences(),
        title: windowTitle,
        icon: path.join(__dirname, '..', 'assets', 'icon.png'),
        backgroundColor: '#ffffff',
        resizable: true,
        minimizable: true,
        maximizable: true,
        show: false,
      });

      viewerWindow.webContents.on('did-finish-load', () => {
        viewerWindow.webContents.send('load-markdown', payload);
      });

      viewerWindow.once('ready-to-show', () => {
        viewerWindow.show();
      });

      await viewerWindow.loadFile(htmlPath);

      console.log(`[Markdown Viewer] Window opened for: ${fileName}`);

      return {
        success: true,
        openedInTab: false,
        filePath: filePath || safeFilePath || null,
        fileName,
        windowTitle,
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
