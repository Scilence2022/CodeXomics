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

      let usingWorkingDirectoryDestination = false;
      if (!destinationPath || destinationPath === '.' || destinationPath === './') {
        destinationPath = WorkspaceFileService.getCurrentWorkingDirectory(chat);
        usingWorkingDirectoryDestination = true;
        console.log(`📥 [WorkspaceFileService] No destinationPath given; using working directory: ${destinationPath}`);
      }

      const win = typeof window !== 'undefined' ? window : null;
      if (destinationPath && win?.electronAPI?.approveWorkingDirectory) {
        const approvalResult = await win.electronAPI.approveWorkingDirectory(destinationPath);
        if (!approvalResult?.success) {
          const directoryLabel = usingWorkingDirectoryDestination ? 'Working directory' : 'Download destination';
          throw new Error(approvalResult?.error || `${directoryLabel} is not approved: ${destinationPath}`);
        }
        destinationPath = approvalResult.path || destinationPath;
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
        if (!result?.success) throw new Error(result?.error || 'Download failed');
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
      console.error('❌ [WorkspaceFileService] downloadInternetFile failed:', error);
      return { success: false, error: error.message, tool: 'download_internet_file' };
    }
  }

  static async viewMarkdownFile(parameters = {}) {
    try {
      const { filePath, title } = parameters;

      if (!filePath) {
        throw new Error('File path is required');
      }

      if (!window.electronAPI?.openMarkdownViewer) {
        throw new Error('Markdown viewer IPC bridge is unavailable');
      }

      const result = await window.electronAPI.openMarkdownViewer({ filePath, title });

      if (result.success) {
        return {
          success: true,
          message: `Opened markdown viewer for: ${result.fileName}`,
          filePath: result.filePath,
          fileName: result.fileName,
          windowTitle: result.windowTitle,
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
        const osModule = typeof window !== 'undefined' ? window.os : null;
        targetPath =
          osModule && typeof osModule.homedir === 'function' && osModule.homedir()
            ? osModule.homedir()
            : chat.getCurrentWorkingDirectory();
      } else if (directory_path) {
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

      if (typeof process !== 'undefined' && typeof process.chdir === 'function') {
        process.chdir(targetPath);
      }

      chat.currentWorkingDirectory = targetPath;

      if (chat.configManager) {
        chat.configManager.set('workingDirectory', targetPath);
      }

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

  /**
   * Get current working directory
   * @returns {string} Current working directory path
   */
  static getCurrentWorkingDirectory(chat) {
    if (chat.currentWorkingDirectory) {
      return chat.currentWorkingDirectory;
    }

    if (typeof process !== 'undefined' && typeof process.cwd === 'function') {
      return process.cwd();
    }

    const os = typeof window !== 'undefined' ? window.os : null;
    const homeDir = os && typeof os.homedir === 'function' ? os.homedir() : '';
    if (homeDir) {
      return homeDir;
    }

    return '/';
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
  static initializeWorkingDirectory(chat) {
    try {
      // Check if there's a saved working directory
      let savedDirectory = null;
      if (chat.configManager) {
        savedDirectory = chat.configManager.get('workingDirectory', null);
      }

      if (savedDirectory) {
        chat.currentWorkingDirectory = savedDirectory;
        if (typeof process !== 'undefined' && typeof process.chdir === 'function') {
          process.chdir(savedDirectory);
        }
        // [ChatManager] Restored working directory
      } else {
        // Default to user home directory
        const os = typeof window !== 'undefined' ? window.os : null;
        const homeDir = os && typeof os.homedir === 'function' ? os.homedir() : chat.getCurrentWorkingDirectory();
        chat.currentWorkingDirectory = homeDir;
        if (typeof process !== 'undefined' && typeof process.chdir === 'function') {
          process.chdir(homeDir);
        }
        // [ChatManager] Initialized working directory to home
      }
    } catch (error) {
      // [ChatManager] Error initializing working directory
      // Fallback to a stable renderer-safe directory placeholder.
      chat.currentWorkingDirectory = chat.getCurrentWorkingDirectory();
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = WorkspaceFileService;
} else {
  window.WorkspaceFileService = WorkspaceFileService;
}
