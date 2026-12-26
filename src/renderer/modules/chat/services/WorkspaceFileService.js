class WorkspaceFileService {
  static async downloadInternetFile(chat, parameters = {}) {
    const context = parameters.__executionContext;
    const signal = context?.signal;
    const commitNotAfter = context?.commitNotAfter ?? context?.requestDeadline;
    const assertCanStart = () => {
      signal?.throwIfAborted();
      if (Number.isFinite(commitNotAfter) && Date.now() >= commitNotAfter) {
        throw new Error('The MCP request deadline elapsed before the download began');
      }
    };
    try {
      assertCanStart();
      let { url, destinationPath, destination_path, savePath, save_path, filename, fileName, file_name } = parameters;
      destinationPath = destinationPath || destination_path || savePath || save_path;
      filename = filename || fileName || file_name;
      if (url) url = url.replace(/[`\s]/g, '');
      console.log(`📥 [WorkspaceFileService] Downloading file from: ${url}`);
      if (!url) throw new Error('URL is required for download');

      await chat.workingDirectoryReady;
      assertCanStart();
      const implicit = !destinationPath || destinationPath === '.' || destinationPath === './';
      const win = typeof window !== 'undefined' ? window : null;
      const candidates = implicit ? [chat.currentWorkingDirectory, chat.defaultDownloadDirectory] : [destinationPath];
      let reason = 'No working directory available';
      destinationPath = null;
      for (const candidate of new Set(candidates)) {
        assertCanStart();
        if (!WorkspaceFileService.isUsablePath(candidate)) {
          if (candidate) reason = 'Invalid working directory: ' + candidate;
          continue;
        }
        const approval = await win?.electronAPI?.approveWorkingDirectory?.(candidate);
        if (approval?.success) {
          destinationPath = approval.path || candidate;
          break;
        }
        reason = approval?.error || 'Directory is not approved';
      }
      assertCanStart();
      if (!destinationPath) {
        return {
          success: false,
          tool: 'download_internet_file',
          errorCode: 'INVALID_WORKING_DIRECTORY',
          phase: 'destination_validation',
          sideEffectsOccurred: false,
          recoverable: true,
          resolvedPath: candidates[0] || null,
          suggestedTools: ['get_working_directory'],
          error: reason + '. Select an approved folder before downloading. No download started.',
        };
      }

      assertCanStart();
      const electronAPI = win?.electronAPI;
      const ipcRenderer = win?.ipcRenderer;
      const download =
        electronAPI?.downloadInternetFile ||
        (ipcRenderer && (options => ipcRenderer.invoke('download-internet-file', options)));
      if (!download) throw new Error('electronAPI.downloadInternetFile not available');
      const requestId = signal ? globalThis.crypto.randomUUID() : undefined;
      const cancelDownload = () => {
        const cancellation = electronAPI?.cancelInternetDownload
          ? electronAPI.cancelInternetDownload(requestId)
          : ipcRenderer?.invoke('cancel-internet-download', requestId);
        cancellation?.catch(error => console.warn('Could not cancel download:', error));
      };
      signal?.addEventListener('abort', cancelDownload, { once: true });
      try {
        const result = await download({ url, destinationPath, filename, commitNotAfter, requestId });
        if (!result?.success)
          {return {
            ...result,
            success: false,
            error: result?.error || 'Download failed',
            tool: 'download_internet_file',
          };}
        return {
          success: true,
          message: `Successfully downloaded file to: ${result.filePath}`,
          filePath: result.filePath,
          filename: result.filename,
          fileSize: result.fileSize,
          url,
          tool: 'download_internet_file',
        };
      } finally {
        signal?.removeEventListener('abort', cancelDownload);
      }
    } catch (error) {
      signal?.throwIfAborted();
      console.error('❌ [WorkspaceFileService] downloadInternetFile failed:', error);
      return { success: false, error: error.message, tool: 'download_internet_file' };
    }
  }

  static async viewMarkdownFile(parameters = {}) {
    try {
      const { filePath, title, openInWindow } = parameters;

      if (!filePath) {
        throw new Error('File path is required');
      }

      if (!window.electronAPI?.openMarkdownViewer) {
        throw new Error('Markdown viewer IPC bridge is unavailable');
      }

      const result = await window.electronAPI.openMarkdownViewer({
        filePath,
        title,
        ...(openInWindow !== undefined ? { openInWindow: Boolean(openInWindow) } : {}),
      });

      if (result.success) {
        return {
          success: true,
          message: `Opened markdown viewer for: ${result.fileName}`,
          filePath: result.filePath,
          fileName: result.fileName,
          windowTitle: result.windowTitle,
          ...(result.openedInTab !== undefined ? { openedInTab: result.openedInTab } : {}),
          ...(result.documentId !== undefined ? { documentId: result.documentId } : {}),
          ...(result.contextId ? { contextId: result.contextId } : {}),
          tool: 'view_markdown_file',
        };
      }

      throw new Error(result.error || 'Failed to open markdown viewer');
    } catch (error) {
      console.error('❌ [ChatManager] Error opening markdown viewer:', error);
      return {
        success: false,
        error: error.message,
        tool: 'view_markdown_file',
      };
    }
  }

  static async readDocument(parameters = {}) {
    try {
      const electronAPI = typeof window !== 'undefined' ? window.electronAPI : null;
      const ipcRenderer = typeof window !== 'undefined' ? window.ipcRenderer : null;
      const reader =
        electronAPI?.readDocument ||
        (ipcRenderer && (options => ipcRenderer.invoke('read-document', options)));
      if (!reader) {
        throw new Error('Document reader IPC bridge is unavailable');
      }

      const payload = {
        documentId: parameters.documentId || parameters.document_id || undefined,
        filePath: parameters.filePath || parameters.file_path || parameters.path || undefined,
        startPage: parameters.startPage ?? parameters.start_page,
        endPage: parameters.endPage ?? parameters.end_page,
        sheet: parameters.sheet ?? parameters.sheetName ?? parameters.sheet_name,
        search: parameters.search ?? parameters.query,
        offset: parameters.offset,
        maxChars: parameters.maxChars ?? parameters.max_chars,
      };

      const result = await reader(payload);
      if (result?.success) {
        return {
          ...result,
          tool: 'read_document',
        };
      }
      throw new Error(result?.error || 'Failed to read document');
    } catch (error) {
      console.error('❌ [WorkspaceFileService] Error reading document:', error);
      return {
        success: false,
        error: error.message,
        tool: 'read_document',
      };
    }
  }
  static async getLoadedFilesList(chat, parameters = {}) {
    try {
      const { includeMetadata = true } = parameters;

      if (!chat.app) {
        throw new Error('Application not available');
      }

      const loadedFiles = chat.app.loadedFiles || [];
      const filesList = loadedFiles.map(file => {
        const baseInfo = {
          name: file.name,
          path: file.path,
          type: file.type,
        };

        if (includeMetadata) {
          return {
            ...baseInfo,
            size: file.size,
            sizeFormatted: file.size ? `${(file.size / 1024 / 1024).toFixed(2)} MB` : 'Unknown',
            loadedAt: file.loadedAt,
          };
        }

        return baseInfo;
      });

      return {
        success: true,
        message: `Found ${filesList.length} loaded file(s)`,
        filesCount: filesList.length,
        files: filesList,
        tool: 'get_loaded_files_list',
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
        filesCount: 0,
        files: [],
        tool: 'get_loaded_files_list',
        timestamp: new Date().toISOString(),
      };
    }
  }

  /**
   * Set working directory - Built-in function tool
   * @param {Object} parameters - Tool parameters
   * @param {string} parameters.directory_path - Absolute or relative path to set as working directory
   * @param {boolean} parameters.use_home_directory - Set to true to use user home directory
   * @param {boolean} parameters.create_if_missing - Create directory if it doesn't exist (default: false)
   * @param {boolean} parameters.validate_permissions - Validate read/write permissions (default: true)
   * @returns {Object} Set directory result
   */
  static async setWorkingDirectory(chat, parameters = {}) {
    // Support both parameter names for compatibility
    const directory_path = parameters.directory_path || parameters.working_directory;
    const { use_home_directory = false, create_if_missing = false, validate_permissions = true } = parameters;

    try {
      await chat.workingDirectoryReady;
      let targetPath;
      const previousDirectory = chat.getCurrentWorkingDirectory();
      const pathModule = chat.getPathModule();
      const isAbsolutePath = candidatePath => {
        if (pathModule && typeof pathModule.isAbsolute === 'function') {
          return pathModule.isAbsolute(candidatePath);
        }
        return /^(?:\/|[A-Za-z]:[\\/])/.test(String(candidatePath || ''));
      };

      if (use_home_directory) {
        targetPath = (await window.electronAPI?.getAppPaths?.())?.paths?.home;
        if (!targetPath) throw new Error('Home directory unavailable');
      } else if (directory_path) {
        if (!isAbsolutePath(directory_path) && !previousDirectory)
          {throw new Error('Select an absolute directory first');}
        targetPath = isAbsolutePath(directory_path)
          ? directory_path
          : pathModule && typeof pathModule.resolve === 'function'
            ? pathModule.resolve(chat.getCurrentWorkingDirectory(), directory_path)
            : `${chat.getCurrentWorkingDirectory().replace(/\/+$/g, '')}/${directory_path}`;
      } else {
        throw new Error('Either directory_path or use_home_directory must be provided');
      }

      let createdDirectory = false;
      const permissions = { readable: false, writable: false };

      if (typeof window !== 'undefined' && window.electronAPI?.approveWorkingDirectory) {
        const approvalResult = await window.electronAPI.approveWorkingDirectory(targetPath, {
          createIfMissing: create_if_missing,
        });
        if (!approvalResult?.success) {
          throw new Error(approvalResult?.error || `Directory '${targetPath}' is not available`);
        }

        targetPath = approvalResult.path || targetPath;
        createdDirectory = !!approvalResult.created;
        permissions.readable = !!approvalResult.permissions?.readable;
        permissions.writable = validate_permissions ? !!approvalResult.permissions?.writable : false;
      } else if (typeof window !== 'undefined' && window.electronAPI?.getSelectedFileInfo) {
        let infoResult = await window.electronAPI.getSelectedFileInfo(targetPath);
        if ((!infoResult || !infoResult.success) && create_if_missing && window.electronAPI.ensureDirectory) {
          const createResult = await window.electronAPI.ensureDirectory(targetPath);
          if (!createResult?.success) {
            throw new Error(createResult?.error || `Failed to create directory '${targetPath}'`);
          }
          createdDirectory = true;
          infoResult = await window.electronAPI.getSelectedFileInfo(targetPath);
        }

        if (!infoResult || !infoResult.success) {
          throw new Error(infoResult?.error || `Directory '${targetPath}' does not exist`);
        }

        if (!infoResult.info?.isDirectory) {
          throw new Error(`Path '${targetPath}' is not a directory`);
        }

        permissions.readable = true;
        permissions.writable = validate_permissions ? true : false;
        targetPath = infoResult.info.path || targetPath;
      } else {
        throw new Error('Working directory validation requires electronAPI.approveWorkingDirectory');
      }

      if (chat.configManager?.setAndSaveImmediate) {
        if (!(await chat.configManager.setAndSaveImmediate('workingDirectory', targetPath))) {
          throw new Error('Could not persist working directory');
        }
      } else {
        await chat.configManager?.set('workingDirectory', targetPath);
      }
      chat.directoryWarning = null;
      chat.currentWorkingDirectory = targetPath;
      chat.configuredDirectory = targetPath;

      return {
        success: true,
        message: createdDirectory
          ? `Working directory set to ${targetPath} (created)`
          : `Working directory set to ${targetPath}`,
        current_directory: targetPath,
        previous_directory: previousDirectory,
        permissions: permissions,
        tool: 'set_working_directory',
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
        attempted_path: directory_path || (use_home_directory ? 'user home directory' : 'undefined'),
        tool: 'set_working_directory',
        timestamp: new Date().toISOString(),
      };
    }
  }

  static isUsablePath(value) {
    return typeof value === 'string' && /^(?:[A-Za-z]:)?[\\/]/.test(value) && !/^(?:[A-Za-z]:)?[\\/]+$/.test(value);
  }

  static getCurrentWorkingDirectory(chat) {
    return [chat.currentWorkingDirectory, chat.defaultDownloadDirectory].find(this.isUsablePath) || null;
  }

  static async inspect(chat) {
    await chat.workingDirectoryReady;
    const currentDirectory = this.getCurrentWorkingDirectory(chat);
    const configuredDirectory = chat.configuredDirectory ?? null;
    const info =
      currentDirectory &&
      (await window.electronAPI?.approveWorkingDirectory?.(currentDirectory, { inspectOnly: true }));
    return {
      success: true,
      currentDirectory,
      configuredDirectory,
      defaultDownloadDirectory: chat.defaultDownloadDirectory || null,
      source: currentDirectory
        ? currentDirectory === configuredDirectory
          ? 'configured'
          : currentDirectory === chat.defaultDownloadDirectory
            ? 'system_downloads'
            : 'genome'
        : 'unset',
      valid: !!info?.success,
      approved: !!info?.success,
      writable: !!info?.permissions?.writable,
      reason: info?.error || chat.directoryWarning || (!currentDirectory ? 'Select an approved directory' : null),
    };
  }

  static getPathModule() {
    if (typeof window !== 'undefined' && window.path) {
      return window.path;
    }
    return {
      isAbsolute: filePath => /^(?:\/|[A-Za-z]:[\\/])/.test(String(filePath || '')),
      resolve: (...parts) => {
        const joined = parts.filter(part => part !== undefined && part !== null && part !== '').join('/');
        const normalized = joined.replace(/\\/g, '/').replace(/\/+/g, '/');
        return /^(?:\/|[A-Za-z]:[\\/])/.test(normalized) ? normalized : `/${normalized}`;
      },
    };
  }

  /**
   * Initialize working directory on startup
   */
  static async initializeWorkingDirectory(chat) {
    try {
      await chat.configManager?.waitForInit?.();
      const api = typeof window !== 'undefined' && window.electronAPI;
      const saved = chat.configManager?.get?.('workingDirectory', null);
      chat.currentWorkingDirectory = null;
      chat.directoryWarning = null;
      chat.configuredDirectory = saved || null;
      let downloads;
      try {
        downloads = (await api?.getAppPaths?.())?.paths?.downloads;
      } catch (error) {
        chat.directoryWarning = error.message;
      }
      chat.defaultDownloadDirectory = this.isUsablePath(downloads) ? downloads : null;
      for (const candidate of new Set([saved, downloads])) {
        if (!candidate) continue;
        const info =
          this.isUsablePath(candidate) && (await api?.approveWorkingDirectory?.(candidate, { inspectOnly: true }));
        if (info?.success) {
          chat.currentWorkingDirectory = info.path || candidate;
          return;
        }
        chat.directoryWarning = info?.error || 'Invalid working directory: ' + candidate;
      }
    } catch (error) {
      chat.directoryWarning = error.message;
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = WorkspaceFileService;
} else {
  window.WorkspaceFileService = WorkspaceFileService;
}
