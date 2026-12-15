// @ts-check
const path = require('path');
const fs = require('fs');
const workspaceHostManager = require('./workspace-host-manager');
const { FILE_CAPABILITIES, rememberApprovedDialogPaths } = require('./security-utils');
const { resolveCaptureRect } = require('./screenshot-rect');

function registerScreenshotsIpcHandlers({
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
}) {
  const sanitizeScreenshotFormat = format => {
    const normalized = String(format || 'png')
      .trim()
      .toLowerCase();
    if (['jpg', 'jpeg'].includes(normalized)) return 'jpeg';
    return 'png';
  };

  const DEFAULT_SCREENSHOT_MAX_IMAGE_BYTES = 16 * 1024 * 1024;
  const ABSOLUTE_SCREENSHOT_MAX_IMAGE_BYTES = 64 * 1024 * 1024;

  const getScreenshotExtension = format => (format === 'jpeg' ? 'jpg' : 'png');
  const getScreenshotMimeType = format => (format === 'jpeg' ? 'image/jpeg' : 'image/png');

  const getDefaultScreenshotDirectory = () => {
    for (const appPathName of ['downloads', 'documents', 'userData', 'temp']) {
      try {
        const basePath = app.getPath(appPathName);
        if (basePath) {
          return path.join(basePath, 'CodeXomics Screenshots');
        }
      } catch (_) {
        // Try the next writable Electron app path.
      }
    }
    return path.resolve('CodeXomics Screenshots');
  };

  const hasScreenshotImageExtension = filePath => /\.(?:png|jpe?g)$/i.test(String(filePath || ''));

  const withScreenshotExtension = (filePath, format) => {
    if (path.parse(filePath).ext) {
      return filePath;
    }
    return `${filePath}.${getScreenshotExtension(format)}`;
  };

  const isAbsoluteFilePath = filePath => /^(?:\/|[A-Za-z]:[\\/])/.test(String(filePath || '').trim());

  const resolveRelativeScreenshotPath = requestedPath => {
    const defaultDirectory = getDefaultScreenshotDirectory();
    const normalizedRelativePath = String(requestedPath || '')
      .trim()
      .replace(/[\\/]+/g, path.sep);
    const resolvedPath = path.resolve(defaultDirectory, normalizedRelativePath);
    if (!isSubPathSafe(defaultDirectory, resolvedPath)) {
      throw new Error('Screenshot path must stay inside the default screenshots directory');
    }
    return resolvedPath;
  };

  const isRootLevelGeneratedScreenshotPath = requestedPath => {
    const trimmedPath = String(requestedPath || '').trim();
    if (!isAbsoluteFilePath(trimmedPath) || !hasScreenshotImageExtension(trimmedPath)) {
      return false;
    }
    const parsedPath = path.parse(path.resolve(trimmedPath));
    return parsedPath.dir === parsedPath.root && /^codexomics-/i.test(parsedPath.base);
  };

  const shouldRedirectGeneratedRootScreenshot = (requestedPath, options = {}) =>
    (options.auto_save || options.autoSave || isAiInitiatedRequest(options)) &&
    isRootLevelGeneratedScreenshotPath(requestedPath);

  const shouldReturnScreenshotImageData = options =>
    Boolean(
      options.returnImageData ||
      options.return_image_data ||
      options.includeImageData ||
      options.include_image_data ||
      options.embedImage ||
      options.embed_image
    );

  const normalizeScreenshotMaxImageBytes = options => {
    const requested =
      options.maxImageBytes ||
      options.max_image_bytes ||
      options.maxReturnedImageBytes ||
      options.max_returned_image_bytes;
    const numeric = Number(requested);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      return DEFAULT_SCREENSHOT_MAX_IMAGE_BYTES;
    }
    return Math.min(Math.trunc(numeric), ABSOLUTE_SCREENSHOT_MAX_IMAGE_BYTES);
  };

  const getScreenshotBuffer = (image, format, quality) => {
    if (!image || image.isEmpty()) {
      throw new Error('Captured screenshot image is empty');
    }

    if (format === 'jpeg') {
      const normalizedQuality = Number.isFinite(Number(quality))
        ? Math.max(1, Math.min(Math.trunc(Number(quality)), 100))
        : 92;
      return image.toJPEG(normalizedQuality);
    }

    return image.toPNG();
  };

  const getWorkspaceHandleForSender = event => {
    if (!event?.sender) return null;

    for (const handle of workspaceHostManager.getAllViewHandles()) {
      if (!handle || handle.isDestroyed() || handle.webContents !== event.sender) continue;
      return handle;
    }

    return null;
  };

  const resolveScreenshotHostWindow = event =>
    BrowserWindow.fromWebContents(event.sender) ||
    getWorkspaceHandleForSender(event)?.getNativeWindow() ||
    workspaceHostManager.getNativeWindow(getMainGenomeTarget());

  const resolveScreenshotSavePath = async (event, options, format) => {
    if (options.save === false || options.saveFile === false) {
      return null;
    }

    const explicitPath =
      options.filePath ||
      options.file_path ||
      options.outputPath ||
      options.output_path ||
      options.savePath ||
      options.save_path ||
      options.filename ||
      options.fileName ||
      null;

    if (explicitPath) {
      const requestedPath = String(explicitPath).trim();
      const candidatePath = isAbsoluteFilePath(requestedPath)
        ? shouldRedirectGeneratedRootScreenshot(requestedPath, options)
          ? path.join(getDefaultScreenshotDirectory(), path.basename(requestedPath))
          : requestedPath
        : resolveRelativeScreenshotPath(requestedPath);
      const safeFilePath = resolveIpcFileAccess(candidatePath, {
        operation: 'write screenshot',
        aiInitiated: options.aiInitiated,
        ai_initiated: options.ai_initiated,
        source: options.source,
      });
      return withScreenshotExtension(safeFilePath, format);
    }

    if (options.auto_save || options.autoSave) {
      const extension = getScreenshotExtension(format);
      const defaultFilename = String(options.defaultFilename || `codexomics-screenshot.${extension}`);
      return withScreenshotExtension(
        path.join(getDefaultScreenshotDirectory(), path.basename(defaultFilename)),
        format
      );
    }

    const parentWindow = resolveScreenshotHostWindow(event);
    const extension = getScreenshotExtension(format);
    const defaultFilename = String(options.defaultFilename || `codexomics-screenshot.${extension}`);
    const result = await dialog.showSaveDialog(parentWindow, {
      title: options.title || 'Save Screenshot',
      defaultPath: defaultFilename,
      filters: [
        format === 'jpeg'
          ? { name: 'JPEG Image', extensions: ['jpg', 'jpeg'] }
          : { name: 'PNG Image', extensions: ['png'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });

    rememberApprovedDialogPaths(result, {
      source: 'user-save-dialog',
      capabilities: [FILE_CAPABILITIES.READ, FILE_CAPABILITIES.WRITE],
      operation: 'save-screenshot',
    });

    return result.canceled ? null : result.filePath;
  };

  const createScreenshotImage = async (event, options) => {
    if (options.imageDataUrl || options.imageDataURL) {
      const dataUrl = String(options.imageDataUrl || options.imageDataURL);
      if (!/^data:image\/(png|jpeg|jpg);base64,/i.test(dataUrl)) {
        throw new Error('Screenshot image data must be a PNG or JPEG data URL');
      }

      const image = nativeImage.createFromDataURL(dataUrl);
      if (image.isEmpty()) {
        throw new Error('Renderer-composited screenshot image is empty');
      }
      return image;
    }

    if (
      event.sender &&
      typeof event.sender.isDestroyed === 'function' &&
      !event.sender.isDestroyed() &&
      typeof event.sender.capturePage === 'function'
    ) {
      // Renderers report rects in CSS pixels; capturePage() works in the view's own pixels.
      const image = await event.sender.capturePage(resolveCaptureRect(options.rect, event.sender));
      if (!image || image.isEmpty()) {
        throw new Error('Captured screenshot image is empty');
      }
      return image;
    }

    const targetWindow = resolveScreenshotHostWindow(event);
    if (!targetWindow || targetWindow.isDestroyed()) {
      throw new Error('No active application window is available for screenshot capture');
    }

    return targetWindow.webContents.capturePage(resolveCaptureRect(options.rect, targetWindow.webContents));
  };

  ipcMain.handle('screenshot:capture', async (event, options = {}) => {
    try {
      const format = sanitizeScreenshotFormat(options.format);
      const returnImageData = shouldReturnScreenshotImageData(options);
      const image = await createScreenshotImage(event, options);
      const buffer = getScreenshotBuffer(image, format, options.quality);
      const imageSize = image.getSize();
      const imageSizeBytes = buffer.length;
      const maxImageBytes = normalizeScreenshotMaxImageBytes(options);

      if (returnImageData && imageSizeBytes > maxImageBytes) {
        throw new Error(
          `Screenshot image is too large to return (${imageSizeBytes.toLocaleString()} bytes; maxImageBytes ${maxImageBytes.toLocaleString()}). ` +
            `Save to a file or increase maxImageBytes up to ${ABSOLUTE_SCREENSHOT_MAX_IMAGE_BYTES.toLocaleString()}.`
        );
      }

      let copiedToClipboard = false;
      if (options.copyToClipboard || options.copy_to_clipboard) {
        clipboard.writeImage(image);
        copiedToClipboard = true;
      }

      let filePath = null;
      let fileSize = 0;
      const savePath = await resolveScreenshotSavePath(event, options, format);
      if (savePath) {
        const safeFilePath = resolveIpcFileAccess(savePath, {
          operation: 'write screenshot',
          aiInitiated: options.aiInitiated,
          ai_initiated: options.ai_initiated,
          source: options.source,
        });
        const directory = path.dirname(safeFilePath);
        await fs.promises.mkdir(directory, { recursive: true });
        await fs.promises.writeFile(safeFilePath, buffer);
        const stats = await fs.promises.stat(safeFilePath);
        filePath = safeFilePath;
        fileSize = stats.size;
      }

      let opened = false;
      if (
        filePath &&
        (options.autoOpen || options.auto_open || options.openAfterCapture || options.open_after_capture)
      ) {
        const openError = await shell.openPath(filePath);
        if (openError) {
          throw new Error(openError);
        }
        opened = true;
      }

      if (!filePath && !copiedToClipboard && !returnImageData) {
        return { success: false, canceled: true, error: 'Screenshot capture was canceled' };
      }

      return {
        success: true,
        filePath,
        fileName: filePath ? path.basename(filePath) : null,
        fileSize,
        format,
        mimeType: getScreenshotMimeType(format),
        width: imageSize.width,
        height: imageSize.height,
        imageSizeBytes,
        imageData: returnImageData ? buffer.toString('base64') : undefined,
        imageDataEncoding: returnImageData ? 'base64' : undefined,
        maxImageBytes: returnImageData ? maxImageBytes : undefined,
        copiedToClipboard,
        opened,
        target: options.target || 'full_application',
        mode: options.mode || null,
      };
    } catch (error) {
      console.error('Error capturing screenshot:', error);
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('open-image-file', async (event, options = {}) => {
    try {
      const requestedPath = getRequestedImagePath(options);
      if (!requestedPath) {
        throw new Error('Image file path is required');
      }

      const safeFilePath = resolveIpcFileAccess(String(requestedPath), {
        operation: 'open image',
        mustExist: true,
        aiInitiated: options.aiInitiated,
        ai_initiated: options.ai_initiated,
        source: options.source,
      });
      assertSupportedImagePath(safeFilePath);

      const openError = await shell.openPath(safeFilePath);
      if (openError) {
        throw new Error(openError);
      }

      return {
        success: true,
        filePath: safeFilePath,
        fileName: path.basename(safeFilePath),
      };
    } catch (error) {
      console.error('Error opening image file:', error);
      return { success: false, error: error.message };
    }
  });
}

module.exports = { registerScreenshotsIpcHandlers };
