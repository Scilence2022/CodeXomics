/* global ProjectPersistenceService */
/**
 * ProjectManagerWindow - core class for the standalone project manager window
 * A feature module designed specifically for the project manager window
 */
class ProjectManagerWindow {
  constructor() {
    this.projects = new Map();
    this.currentProject = null;
    this.currentPath = [];
    this.selectedFiles = new Set();
    this.lastSelectedFileId = null;
    this.multiSelectMode = false;
    this.recentProjects = []; // Track recent projects
    this.sortBy = 'name';
    this.sortDirection = 'asc';
    this.fileTypeFilter = 'all';
    this.searchAllFolders = false;
    this.showHiddenFiles = false;
    this.showFileExtensions = true;
    this.isCompactMode = false;
    this.compactTreeMode = false;
    this.ultraCompactMode = false;
    this.headerCollapsed = false;
    this.detailsOpen = false;
    this.currentViewMode = 'grid'; // Add view mode tracking
    this.viewMode = 'grid'; // For compatibility
    this.listColumnWidths = this.loadListColumnWidths();
    this.listColumnJustResized = false;
    this.detailsColumnWidths = this.loadDetailsColumnWidths();
    this.detailsColumnJustResized = false;

    // Shared inline preview & thumbnail cache
    this._previewCache = new Map();
    this._previewInFlight = new Map();
    this._previewCacheMaxEntries = 80;
    this._detailsPreviewToken = 0;
    this._galleryStageToken = 0;
    this._galleryActiveFileId = null;
    this._galleryRenderedFileId = null;
    this._galleryThumbObserver = null;

    // Enhanced project management features
    this.fileRelationships = new Map(); // Track file relationships
    this.searchIndex = new Map(); // Search index for files

    // File type configurations (single source of truth lives in ProjectUtils;
    // the extensions arrays are required for detectFileType to work)
    this.fileTypes = ProjectUtils.FILE_TYPES;

    this.expandedProjects = new Set();
    this.expandedFolders = new Set();
    this.currentContextFolderPath = null;
    this.clipboard = null;
    this.catalogFileDrag = null;
    this.catalogDropHighlight = null;
    this.catalogDragExpandTimer = null;
    this.catalogDragExpandKey = null;
    this.batchMoveTargetPath = null;
    this.batchRenameMode = 'pattern';
    this.pendingDeleteFileIds = [];
    this.marqueeState = null;
    this.projectWatchGeneration = 0;
    this.projectWatchProjectId = null;
    this.projectWatchUnsubscribe = null;
    this.projectWatchFocusHandler = null;
    this.projectRefreshTimer = null;
    this.projectRefreshPromise = null;
    this.projectRefreshQueued = false;
    this.projectWatchErrorShown = false;

    this.ready = this.initialize();
  }

  async initialize() {
    console.log('Initializing Project Manager Window...');

    // Load the project data
    await Promise.all([this.loadProjects(), this.setDefaultProjectLocation()]);

    // Initialize the UI
    this.setupEventListeners();
    this.initializeProjectDirectoryAutoRefresh();
    this.renderProjectTree();
    this.updateStatusBar('Ready');
    this.updateSaveButtonState();

    // Initialize minimal mode
    this.initializeCompactMode();

    // Initialize tree-view events and settings
    this.initializeTreeViewEvents();

    // Initialize header events and settings
    this.initializeHeaderEvents();

    // Initialize the sidebar and details panel splitters
    this.initializeSidebarSplitter();
    this.initializeDetailsSplitter();
    this.initializeListColumnResizers();
    this.initializeDetailsColumnResizers();
    this.restoreDetailsSectionStates();

    // A virtual grid needs new column sizes after resizing either pane.
    const grid = document.getElementById('fileGrid');
    if (grid && typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => {
        const scroller = grid.querySelector('.virtual-scroll-container');
        if (!grid.clientWidth || !scroller) return;
        const { columns, rowHeight } = this.virtualScrolling;
        const first = Math.floor(scroller.scrollTop / rowHeight) * columns;
        this.renderFileGrid();
        const resized = grid.querySelector('.virtual-scroll-container');
        if (resized) {
          resized.scrollTop = Math.floor(first / this.virtualScrolling.columns) * this.virtualScrolling.rowHeight;
        }
      }).observe(grid);
    }

    // Re-apply the persisted sidebar visibility
    this.loadSidebarPreference();

    // Enable internal catalog moves and external file import
    this.setupDragAndDrop();

    // Sync initial menu checked/enabled states with main process
    this.syncMenuState();

    console.log('Project Manager Window initialized successfully');
  }

  /**
   * Synchronize live Project Manager state (open project, selection, view/sort/panel toggles)
   * with the native application and popup menus.
   */
  syncMenuState() {
    const ipc = window.electronAPI?.ipcRenderer;
    if (!ipc || typeof ipc.send !== 'function') return;
    const sidebar = typeof document !== 'undefined' ? document.querySelector?.('.sidebar') : null;
    ipc.send('project-manager-menu-state', {
      hasProject: Boolean(this.currentProject),
      hasSelection: (this.selectedFiles?.size || 0) > 0,
      hasClipboard: Boolean(this.clipboard?.files?.length),
      viewMode: this.currentViewMode || this.viewMode || 'grid',
      sortBy: this.sortBy || 'name',
      showHiddenFiles: Boolean(this.showHiddenFiles),
      showFileExtensions: this.showFileExtensions !== false,
      sidebarVisible: sidebar?.style ? sidebar.style.display !== 'none' : true,
      detailsPanelVisible: Boolean(this.detailsOpen),
      compactTreeMode: Boolean(this.compactTreeMode),
      simpleMode: Boolean(this.isCompactMode),
      headerVisible: !this.headerCollapsed,
    });
  }

  setupEventListeners() {
    // Search feature
    const searchBox = document.getElementById('searchBox');
    if (searchBox) {
      searchBox.addEventListener('input', e => {
        this.searchTerm = e.target.value.toLowerCase();
        this.renderFiles();
      });
    }

    // Keyboard shortcuts
    document.addEventListener('keydown', e => {
      if (e.target.closest?.('input, textarea, select, [contenteditable], dialog, .modal') || e.defaultPrevented) {
        return;
      }
      // Keep project and window shortcuts, but don't operate on the hidden file view.
      if (this.resources?.active) {
        const modified = e.ctrlKey || e.metaKey;
        if (modified && (['1', '2', '3', '4'].includes(e.key) || (e.shiftKey && e.key.toLowerCase() === 'n'))) return;
        if (!modified && e.key.startsWith('Arrow')) return;
      }
      if (e.key === 'Escape' && document.getElementById('viewOptions')?.matches(':popover-open')) return;
      if (e.ctrlKey || e.metaKey) {
        switch (e.key.toLowerCase()) {
          case 'n':
            e.preventDefault();
            if (e.shiftKey) {
              this.showCreateSubfolderModal(); // Ctrl+Shift+N
            } else {
              this.createNewProject(); // Ctrl+N
            }
            break;
          case 'o':
            e.preventDefault();
            this.openProject(); // Ctrl+O
            break;
          case 's':
            e.preventDefault();
            if (e.shiftKey) {
              this.saveProjectAs(); // Ctrl+Shift+S
            } else {
              this.saveCurrentProject(); // Ctrl+S
            }
            break;
          case 'a':
            e.preventDefault();
            if (this.currentProject) {
              this.selectAllFiles(); // Ctrl+A
            } else {
              this.addFiles(); // Ctrl+A (when no project)
            }
            break;
          case 'c':
            if (this.currentProject && this.selectedFiles.size > 0) {
              e.preventDefault();
              this.copySelectedFiles();
            }
            break;
          case 'x':
            if (this.currentProject && this.selectedFiles.size > 0) {
              e.preventDefault();
              this.cutSelectedFiles();
            }
            break;
          case 'v':
            if (this.currentProject && this.clipboard?.files?.length) {
              e.preventDefault();
              this.pasteFiles();
            }
            break;
          case '1':
            e.preventDefault();
            this.setViewMode('grid');
            break;
          case '2':
            e.preventDefault();
            this.setViewMode('list');
            break;
          case '3':
            e.preventDefault();
            this.setViewMode('details');
            break;
          case '4':
            e.preventDefault();
            this.setViewMode('gallery');
            break;
        }
      } else {
        switch (e.key) {
          case 'ArrowLeft':
          case 'ArrowUp':
            if (this.currentProject && this.currentViewMode === 'gallery') {
              e.preventDefault();
              this.navigateGallery(-1);
            }
            break;
          case 'ArrowRight':
          case 'ArrowDown':
            if (this.currentProject && this.currentViewMode === 'gallery') {
              e.preventDefault();
              this.navigateGallery(1);
            }
            break;
          case 'F2':
            if (this.currentProject && this.selectedFiles.size > 0) {
              e.preventDefault();
              this.renameSelectedFiles();
            }
            break;
          case 'F5':
            e.preventDefault();
            this.manualRefreshProjects();
            break;
          case 'F8':
            e.preventDefault();
            this.toggleSidebar();
            break;
          case 'F9':
            e.preventDefault();
            this.toggleDetailsPanel();
            break;
          case 'F1':
            e.preventDefault();
            this.showDocumentation();
            break;
          case 'Escape':
            e.preventDefault();
            this.exitSelectionMode();
            break;
          case 'Delete':
          case 'Backspace':
            if (this.currentProject && this.selectedFiles.size > 0) {
              e.preventDefault();
              this.deleteSelectedFiles();
            }
            break;
        }
      }
    });

    // Marquee rubber-band selection & click-empty-to-clear in file views
    this.setupMarqueeSelection();

    // Close the modal when clicking outside
    window.addEventListener('click', e => {
      const modals = document.querySelectorAll('.modal');
      modals.forEach(modal => {
        if (e.target === modal) {
          modal.style.display = 'none';
        }
      });
    });

    // Re-render localized folder names and dynamic labels when the interface language initializes or switches
    window.addEventListener('app-language-changed', () => {
      this.renderProjectTree();
      if (this.currentProject) {
        this.updateContentTitle();
        this.renderFiles();
        if (Array.isArray(this._timelineEntries)) {
          this._renderTimelineEntries(this._timelineEntries);
        } else {
          this.renderProjectTimeline();
        }
      } else {
        this.renderProjectTimeline();
      }
      const batchMoveModal = document.getElementById('batchMoveModal');
      if (batchMoveModal && batchMoveModal.style.display && batchMoveModal.style.display !== 'none') {
        this.renderBatchMoveFolderList();
      }
    });
  }

  setupMarqueeSelection() {
    const container = document.getElementById('fileViewContainer');
    if (!container || container.dataset.marqueeBound === '1') return;
    container.dataset.marqueeBound = '1';

    container.addEventListener('mousedown', event => {
      if (event.button !== 0 || !this.currentProject) return;
      if (
        event.target.closest?.(
          '[data-file-id], [data-project-folder-drop], button, input, select, a, th, .file-list-header, .list-col-resizer, .details-col-resizer, .empty-state, .gallery-stage'
        )
      ) {
        return;
      }

      const startX = event.clientX;
      const startY = event.clientY;
      const additive = event.ctrlKey || event.metaKey;
      const baseSelection = additive ? new Set(this.selectedFiles) : new Set();
      let box = null;
      let dragged = false;

      const onMouseMove = moveEvent => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        if (!dragged && Math.hypot(dx, dy) < 6) return;

        if (!dragged) {
          dragged = true;
          box = document.createElement('div');
          box.className = 'marquee-selection-box';
          document.body.appendChild(box);
        }

        const left = Math.min(startX, moveEvent.clientX);
        const top = Math.min(startY, moveEvent.clientY);
        const width = Math.abs(moveEvent.clientX - startX);
        const height = Math.abs(moveEvent.clientY - startY);
        box.style.left = `${left}px`;
        box.style.top = `${top}px`;
        box.style.width = `${width}px`;
        box.style.height = `${height}px`;

        const right = left + width;
        const bottom = top + height;
        const nextSelection = new Set(baseSelection);
        container.querySelectorAll('[data-file-id]').forEach(el => {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) return;
          const intersects = !(rect.right < left || rect.left > right || rect.bottom < top || rect.top > bottom);
          if (intersects && el.dataset.fileId) {
            nextSelection.add(el.dataset.fileId);
          }
        });

        this.selectedFiles = nextSelection;
        this.updateFileCardSelection();
        this.updateStatusBar();
      };

      const onMouseUp = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        if (box) {
          box.remove();
          box = null;
          this.syncMenuState();
        } else if (!additive && !event.shiftKey && !this.multiSelectMode && this.selectedFiles.size > 0) {
          this.clearSelection();
        }
      };

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    });
  }

  initializeProjectDirectoryAutoRefresh() {
    const api = window.electronAPI;
    if (!this.projectWatchUnsubscribe && typeof api?.onProjectDirectoryChanged === 'function') {
      this.projectWatchUnsubscribe = api.onProjectDirectoryChanged(payload => {
        this.handleProjectDirectoryChange(payload);
      });
    }
    if (!this.projectWatchFocusHandler) {
      this.projectWatchFocusHandler = () => {
        if (this.currentProject && this.projectWatchProjectId === this.currentProject.id) {
          this.scheduleAutomaticProjectRefresh();
        }
      };
      window.addEventListener('focus', this.projectWatchFocusHandler);
    }
  }

  handleProjectDirectoryChange(payload) {
    if (!payload || payload.projectId !== this.currentProject?.id) return;
    if (payload.type === 'error') {
      console.warn('Project directory watch error:', payload.error);
      if (!this.projectWatchErrorShown) {
        this.projectWatchErrorShown = true;
        this.showNotification('Some project changes may require manual refresh', 'warning');
      }
      return;
    }
    if (payload.type !== 'changed') return;
    this.projectWatchErrorShown = false;
    this.scheduleAutomaticProjectRefresh();
  }

  async watchProjectDirectory(project) {
    const api = window.electronAPI;
    if (!project || typeof api?.watchProjectDirectory !== 'function') return false;
    this.initializeProjectDirectoryAutoRefresh();
    const projectPath =
      project.dataFolderPath ||
      (project.location && project.name ? ProjectUtils.joinPath(project.location, project.name) : null);
    if (!projectPath) return false;

    const generation = ++this.projectWatchGeneration;
    try {
      const result = await api.watchProjectDirectory(project.id, projectPath);
      if (generation !== this.projectWatchGeneration || this.currentProject !== project) return false;
      if (!result?.success) throw new Error(result?.error || 'Could not watch the project directory');
      if (result.active === false) return false;
      this.projectWatchProjectId = project.id;
      this.projectWatchErrorShown = false;
      this.scheduleAutomaticProjectRefresh(0);
      return true;
    } catch (error) {
      if (generation !== this.projectWatchGeneration) return false;
      this.projectWatchProjectId = null;
      console.warn('Automatic project refresh is unavailable:', error);
      if (!this.projectWatchErrorShown) {
        this.projectWatchErrorShown = true;
        this.showNotification('Automatic project refresh is unavailable; use manual refresh', 'warning');
      }
      return false;
    }
  }

  stopProjectDirectoryWatch() {
    this.projectWatchGeneration++;
    this.projectWatchProjectId = null;
    this.clearScheduledProjectRefresh();
    this.projectRefreshQueued = false;
    const api = window.electronAPI;
    if (typeof api?.unwatchProjectDirectory !== 'function') return Promise.resolve();
    return api.unwatchProjectDirectory().catch(error => {
      console.warn('Could not stop the project directory watch:', error);
    });
  }

  disposeProjectDirectoryAutoRefresh() {
    this.projectWatchUnsubscribe?.();
    this.projectWatchUnsubscribe = null;
    if (this.projectWatchFocusHandler) {
      window.removeEventListener('focus', this.projectWatchFocusHandler);
      this.projectWatchFocusHandler = null;
    }
    return this.stopProjectDirectoryWatch();
  }

  clearScheduledProjectRefresh() {
    clearTimeout(this.projectRefreshTimer);
    this.projectRefreshTimer = null;
  }

  scheduleAutomaticProjectRefresh(delay = 450) {
    if (!this.currentProject || this.projectWatchProjectId !== this.currentProject.id) return;
    this.clearScheduledProjectRefresh();
    this.projectRefreshTimer = setTimeout(() => {
      this.projectRefreshTimer = null;
      this.flushAutomaticProjectRefresh().catch(error => {
        console.warn('Automatic project refresh failed:', error);
      });
    }, delay);
  }

  async flushAutomaticProjectRefresh() {
    if (!this.currentProject || this.projectWatchProjectId !== this.currentProject.id) return false;
    if (this.projectRefreshPromise) {
      this.projectRefreshQueued = true;
      return this.projectRefreshPromise;
    }

    const project = this.currentProject;
    const task = (async () => {
      await this.checkFilesExistence(false, { silent: true });
      if (this.currentProject !== project) return false;
      const refreshed = await this.scanAndAddNewFiles({ silent: true });
      if (!refreshed || this.currentProject !== project) return false;
      this.renderProjectTree();
      this.renderProjectContent();
      this.updateStatusBar('Opened: {{name}}', { name: project.name });
      return true;
    })();
    this.projectRefreshPromise = task;
    try {
      return await task;
    } catch (error) {
      console.warn('Automatic project refresh failed:', error);
      if (!this.projectWatchErrorShown) {
        this.projectWatchErrorShown = true;
        this.showNotification('Automatic project refresh failed; use manual refresh', 'warning');
      }
      return false;
    } finally {
      if (this.projectRefreshPromise === task) this.projectRefreshPromise = null;
      if (this.projectRefreshQueued) {
        this.projectRefreshQueued = false;
        this.scheduleAutomaticProjectRefresh(50);
      }
    }
  }

  // ====== Project management features ======

  async setDefaultProjectLocation() {
    try {
      if (window.electronAPI && window.electronAPI.getProjectDirectoryName && window.electronAPI.getDocumentsPath) {
        const [dirResult, documentsPath] = await Promise.all([
          window.electronAPI.getProjectDirectoryName(),
          window.electronAPI.getDocumentsPath(),
        ]);
        if (dirResult.success && documentsPath) {
          // `process.env`/`navigator.platform` are unavailable or deprecated in
          // a context-isolated renderer — paths come from the main process.
          const preferences = await window.electronAPI.getProjectDefaults?.();
          const defaultLocation =
            preferences?.success && preferences.directory
              ? preferences.directory
              : ProjectUtils.joinPath(documentsPath, dirResult.directoryName);
          this.defaultProjectsDir = defaultLocation;
          const locationInput = document.getElementById('projectLocation');
          if (locationInput && !locationInput.value) locationInput.value = defaultLocation;
        }
      }
    } catch (error) {
      console.warn('Failed to set default project location:', error);
    }
  }

  async selectProjectLocation() {
    try {
      if (window.electronAPI && window.electronAPI.selectProjectDirectory) {
        const result = await window.electronAPI.selectProjectDirectory();
        if (result.success && !result.canceled) {
          document.getElementById('projectLocation').value = result.filePath;
        }
      } else {
        console.log('electronAPI selectProjectDirectory not available');
        // Fallback for the browser environment
        const input = document.createElement('input');
        input.type = 'file';
        input.webkitdirectory = true;
        input.onchange = e => {
          if (e.target.files.length > 0) {
            const path = e.target.files[0].webkitRelativePath.split('/')[0];
            document.getElementById('projectLocation').value = path;
          }
        };
        input.click();
      }
    } catch (error) {
      console.error('Error selecting project location:', error);
      this.showNotification('Failed to select project location', 'error');
    }
  }

  async createProject(input = null) {
    const name = (input ? input.name : document.getElementById('projectName').value).trim();
    const description = (input ? input.description : document.getElementById('projectDescription').value).trim();
    const location = (input ? input.location : document.getElementById('projectLocation').value).trim();
    const rawTemplate = input ? input.template : document.getElementById('projectTemplate')?.value;
    const template =
      typeof rawTemplate === 'string' && rawTemplate.trim() && ProjectUtils.PROJECT_TEMPLATES?.[rawTemplate.trim()]
        ? rawTemplate.trim()
        : 'genomics';

    if (!name) {
      this.showNotification('Project name is required', 'warning');
      return;
    }

    if (!location) {
      this.showNotification('Project location is required', 'warning');
      return;
    }

    try {
      const projectId = this.generateId();

      // Step 1: Create physical project structure
      console.log(`🏗️ Creating project structure for "${name}" at "${location}"`);

      if (window.electronAPI && window.electronAPI.createNewProjectStructure) {
        const structureResult = await window.electronAPI.createNewProjectStructure(location, name, template);

        if (!structureResult.success) {
          throw new Error(`Failed to create project structure: ${structureResult.error}`);
        }

        console.log(`✅ Project structure created: ${structureResult.projectFilePath}`);

        // Step 2: Create project object with correct paths
        const project = {
          id: projectId,
          name: name,
          description: description,
          location: location,
          ...(template !== 'genomics' ? { template } : {}),
          projectFilePath: structureResult.projectFilePath,
          dataFolderPath: structureResult.dataFolderPath,
          created: new Date().toISOString(),
          modified: new Date().toISOString(),
          files: [],
          folders:
            typeof ProjectUtils.createTemplateFolders === 'function'
              ? ProjectUtils.createTemplateFolders(template)
              : ProjectUtils.createStandardFolders(),
          metadata: {
            totalFiles: 0,
            totalSize: 0,
            lastOpened: new Date().toISOString(),
          },
          history: [
            {
              timestamp: new Date().toISOString(),
              action: 'created',
              description: `Project "${name}" created at ${location}`,
            },
          ],
        };

        // Step 3: Generate and save Project.GAI file
        console.log(`💾 Creating Project.GAI file...`);

        if (!this.xmlHandler) {
          this.xmlHandler = new ProjectXMLHandler();
        }

        const xmlContent = this.xmlHandler.projectToXML(project);
        const coordinated = this.persistence.backend === 'sqlite';
        if (!coordinated) {
          const result = await window.electronAPI.saveProjectToSpecificFile(
            structureResult.projectFilePath,
            xmlContent
          );
          if (!result.success) throw new Error(`Failed to save project file: ${result.error}`);
        }
        this.projects.set(projectId, project);
        this.addToRecentProjects(projectId);
        const saved = coordinated
          ? await this.persistence.saveProjects(project, false, {
              id: projectId,
              content: xmlContent,
              createOnly: true,
            })
          : await this.saveProjects(project);
        if (!saved && coordinated) project.hasUnsavedChanges = true;

        this.renderProjectTree();
        await this.selectProject(projectId, { saveRecent: false });
        if (input) {
          if (!saved) throw new Error('Could not finish saving the project and its catalog entry');
          return project;
        }
        this.closeModal('newProjectModal');

        if (saved) this.showNotification(`Project "${name}" created successfully at ${location}`, 'success');

        console.log(`🎉 Project creation completed successfully!`);
        console.log(`📁 Project directory: ${structureResult.dataFolderPath}`);
        console.log(`📄 Project file: ${structureResult.projectFilePath}`);
      } else {
        throw new Error('Project creation API not available');
      }
    } catch (error) {
      if (input) throw error;
      console.error('Error creating project:', error);
      this.showNotification(`Failed to create project: ${error.message}`, 'error');
    }
  }

  async openProject() {
    try {
      if (window.electronAPI && window.electronAPI.selectProjectFile) {
        const result = await window.electronAPI.selectProjectFile();
        if (result.success && !result.canceled) {
          await this.loadProjectFromFile(result.filePath);
        }
      } else {
        this.showNotification('Open project feature requires Electron API', 'warning');
      }
    } catch (error) {
      console.error('Error opening project:', error);
      this.showNotification('Failed to open project', 'error');
    }
  }

  // ====== UI rendering features ======

  renderProjectTree() {
    const projectTree = document.getElementById('projectTree');
    if (!projectTree) return;

    const count = document.getElementById('projectCount');
    if (count) count.textContent = this.projects.size;
    if (!this.currentProject) this.renderRecentProjects();

    let html = '';
    if (this.projects.size === 0) {
      html = '<p class="tree-empty" data-i18n-copy>No projects yet</p>';
    } else {
      this.projects.forEach((project, projectId) => {
        const isActive = this.currentProject?.id === projectId;
        const isExpanded = this.expandedProjects && this.expandedProjects.has(projectId);
        const hasChildren = Boolean(this.resources || project.folders?.length || project.files?.length);

        // Project names/descriptions/ids are user- or file-controlled —
        // escape them before interpolating into markup. Ids embedded in
        // inline handler strings need JS-string escaping AND HTML escaping.
        const safeProjectId = ProjectUtils.escapeHtml(projectId);
        const safeProjectIdJs = ProjectUtils.escapeHtml(ProjectUtils.escapeJsString(projectId));
        const safeProjectName = ProjectUtils.escapeHtml(project.name);
        const safeProjectTitle = ProjectUtils.escapeHtml(project.description || project.name);
        const handoffWarning = project.metadata?.handoffAnalysis?.scope === 'unreadable'
          ? '<span class="tree-handoff-warning" title="Partial handoff. Analysis history was unreadable at export." data-i18n-copy-attrs="title" data-i18n-copy>⚠ Partial handoff</span>'
          : '';

        html += `
                    <div class="tree-item project ${isActive ? 'active' : ''}" 
                         data-project-id="${safeProjectId}">
                        <div class="tree-item-content">
                            <button class="tree-icon" onclick="projectManagerWindow.toggleProjectExpansion('${safeProjectIdJs}')"
                                aria-expanded="${isActive && isExpanded}" aria-label="${safeProjectName}" ${hasChildren ? '' : 'disabled'}>
                                <i class="fa-solid fa-chevron-right"></i><i class="fa-solid fa-layer-group"></i>
                            </button>
                            <button class="tree-label" title="${safeProjectTitle}" onclick="projectManagerWindow.selectProject('${safeProjectIdJs}')">${safeProjectName}</button>
                            ${handoffWarning}
                            <div class="tree-actions">
                                <button class="tree-action-btn" onclick="event.stopPropagation(); projectManagerWindow.showProjectContextMenu(event, '${safeProjectIdJs}')" title="More options" data-i18n-copy-attrs="title"><i class="fa-solid fa-ellipsis"></i></button>
                            </div>
                        </div>
                `;

        // Show the project content (if the project is selected and expanded)
        if (isActive && isExpanded) {
          html += '<div class="tree-children">';
          if (this.resources) html += '<details class="project-group file-group"><summary data-i18n-copy>Project files</summary>';
          html += this.renderFolderTree(project.folders || [], (project.files || []).filter(file => !this.isProjectManifest(file, project)));
          if (this.resources) html += '</details>';
          html += '</div>';
        }

        html += '</div>';
      });
    }

    this.resources?.park();
    projectTree.innerHTML = html;
    this.resources?.mount(projectTree);
  }

  renderRecentProjects() {
    const list = document.getElementById('recentList');
    if (!list) return;
    list.replaceChildren();
    for (const id of this.recentProjects.slice(0, 4)) {
      const project = this.projects.get(id);
      if (!project) continue;
      const button = document.createElement('button');
      button.innerHTML =
        '<i class="fa-regular fa-folder" aria-hidden="true"></i><span class="recent-name"></span><small></small>';
      button.querySelector('span').textContent = project.name;
      button.querySelector('small').textContent = this.formatDate(project.metadata?.lastOpened || project.modified);
      button.title = project.projectFilePath || project.location || project.name;
      button.onclick = () => this.selectProject(id);
      list.append(button);
    }
    document.getElementById('recentProjects').hidden = !list.childElementCount;
  }

  /**
   * Render the folder-tree structure
   */
  renderFolderTree(folders, files, index = null, parent = '[]') {
    if (!index) {
      index = { children: new Map(), files: new Map() };
      const append = (map, key, item) => {
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(item);
      };
      const paths = new Set(folders.map(folder => JSON.stringify(folder.path)));
      for (const folder of folders) {
        if (!folder.path?.length) continue;
        const key = JSON.stringify(folder.path.slice(0, -1));
        append(index.children, paths.has(key) ? key : '[]', folder);
      }
      for (const file of files) append(index.files, JSON.stringify(file.folder || []), file);
    }
    let html = '';
    // Render folders first
    (index.children.get(parent) || []).forEach(folder => {
      const isCurrentPath = !this.resources?.active && this.arraysEqual(this.currentPath, folder.path);
      const folderId = folder.path.join('/');
      const isExpanded = this.expandedFolders && this.expandedFolders.has(folderId);

      const key = JSON.stringify(folder.path);
      const folderFiles = index.files.get(key) || [];
      const subFolders = index.children.get(key) || [];

      const hasChildren = folderFiles.length > 0 || subFolders.length > 0;

      const icon = this.renderFolderIcon(folder, isExpanded);

      // Folder paths/names and file ids/names are user-controlled strings.
      // JSON payloads embedded in attributes are HTML-escaped; ids embedded
      // in inline handler strings get JS-string + HTML escaping.
      const folderPathJson = ProjectUtils.escapeHtml(JSON.stringify(folder.path));
      const safeFolderIdJs = ProjectUtils.escapeHtml(ProjectUtils.escapeJsString(folderId));
      const safeFolderName = ProjectUtils.escapeHtml(this.getFolderDisplayName(folder));

      html += `
                <div class="tree-item folder ${isCurrentPath ? 'active' : ''}" 
                     data-folder-path="${folderPathJson}">
                    <div class="tree-item-content">
                        <button class="tree-icon" onclick="projectManagerWindow.toggleFolderExpansion('${safeFolderIdJs}', ${folderPathJson})"
                                aria-expanded="${isExpanded}" aria-label="${safeFolderName}" ${hasChildren ? '' : 'disabled'}>
                            <i class="fa-solid fa-chevron-right"></i>${icon}
                        </button>
                        <button class="tree-label" title="${safeFolderName}" onclick="${this.isCompactMode ? `projectManagerWindow.toggleFolderExpansion('${safeFolderIdJs}', ${folderPathJson})` : `projectManagerWindow.navigateToFolder(${folderPathJson})`}">${safeFolderName}</button>
                        <div class="tree-file-count">${folderFiles.length}</div>
                        <div class="tree-actions">
                            <button class="tree-action-btn" onclick="event.stopPropagation(); projectManagerWindow.showFolderContextMenu(event, ${folderPathJson})" title="More options" data-i18n-copy-attrs="title"><i class="fa-solid fa-ellipsis"></i></button>
                        </div>
                    </div>
            `;

      // If the folder is expanded, show its contents
      if (isExpanded && hasChildren) {
        html += '<div class="tree-children">';

        // Show subfolders
        if (subFolders.length > 0) {
          html += this.renderFolderTree(folders, files, index, key);
        }

        // Show files
        folderFiles.forEach(file => {
          html += this.renderTreeFileRow(file);
        });

        html += '</div>';
      }

      html += '</div>';
    });

    // Root-level files must be visible in the tree too, especially in the
    // compact layout where there is no separate file grid.
    if (parent === '[]') {
      for (const file of index.files.get(parent) || []) html += this.renderTreeFileRow(file);
    }
    return html;
  }

  getFolderDisplayName(folder) {
    return ProjectUtils.getFolderDisplayName(folder, window.i18nManager);
  }

  getFolderDisplayPath(folderPath = []) {
    if (!Array.isArray(folderPath) || folderPath.length === 0) return [];
    const folders = this.currentProject?.folders || [];
    return folderPath.map((segment, i) => {
      const prefix = folderPath.slice(0, i + 1);
      const matched = folders.find(folder => this.arraysEqual(folder.path, prefix));
      return this.getFolderDisplayName(matched || { name: segment, path: prefix });
    });
  }

  renderFolderIcon(folder, isExpanded = false) {
    if (folder?.custom && folder.icon && folder.icon !== '📁') {
      return `<span class="folder-custom-icon" aria-hidden="true">${ProjectUtils.escapeHtml(folder.icon)}</span>`;
    }
    const meta = ProjectUtils.getFolderIconMeta(folder, isExpanded);
    return `<i class="${meta.iconClass}" aria-hidden="true"></i>`;
  }

  isFileInCutClipboard(fileId) {
    return this.clipboard?.operation === 'cut' && Boolean(this.clipboard.files?.some(f => f.id === fileId));
  }

  renderTreeFileRow(file) {
    const isSelected = this.selectedFiles.has(file.id);
    const isCut = this.isFileInCutClipboard(file.id);
    const safeFileId = ProjectUtils.escapeHtml(file.id);
    const safeFileIdJs = ProjectUtils.escapeHtml(ProjectUtils.escapeJsString(file.id));
    const safeFileName = ProjectUtils.escapeHtml(file.name);
    const displayName = ProjectUtils.escapeHtml(this.getDisplayFileName(file));
    return `
      <div class="tree-item file ${isSelected ? 'selected' : ''} ${isCut ? 'cut-pending' : ''}" data-file-id="${safeFileId}" aria-selected="${isSelected}" draggable="true">
        <div class="tree-item-content"
             onclick="projectManagerWindow.selectFile('${safeFileIdJs}', event.ctrlKey || event.metaKey, event.shiftKey)"
             ondblclick="projectManagerWindow.openFileInMainWindow('${safeFileIdJs}')"
             oncontextmenu="projectManagerWindow.showFileContextMenu(event, '${safeFileIdJs}')">
          <input type="checkbox" class="file-select-checkbox" ${isSelected ? 'checked' : ''}
                 aria-label="Select ${safeFileName}"
                 onclick="event.stopPropagation(); projectManagerWindow.toggleFileSelection('${safeFileIdJs}', event)" />
          ${this.fileBadge(file)}
          <span class="tree-label" title="${safeFileName}">${displayName}</span>
          <div class="tree-file-size">${this.formatFileSize(file.size || 0)}</div>
          <div class="tree-actions">
            <button class="tree-action-btn" onclick="event.stopPropagation(); projectManagerWindow.showFilePreview('${safeFileIdJs}')" title="Preview" data-i18n-copy-attrs="title"><i class="fa-regular fa-eye"></i></button>
          </div>
        </div>
      </div>
    `;
  }

  /**
   * Toggle the project expand state
   */
  toggleProjectExpansion(projectId) {
    if (projectId !== this.currentProject?.id) return this.selectProject(projectId);
    if (!this.expandedProjects) {
      this.expandedProjects = new Set();
    }

    if (this.expandedProjects.has(projectId)) {
      this.expandedProjects.delete(projectId);
    } else {
      this.expandedProjects.add(projectId);
    }

    this.renderProjectTree();
  }

  /**
   * Toggle the folder expand state
   * In Simple Mode, clicking a folder automatically expands it and shows the files in the tree
   */
  toggleFolderExpansion(folderId, folderPath = null) {
    if (!this.expandedFolders) {
      this.expandedFolders = new Set();
    }

    if (this.expandedFolders.has(folderId)) {
      this.expandedFolders.delete(folderId);
    } else {
      this.expandedFolders.add(folderId);

      // In Simple Mode, navigate to the folder when expanding it
      if (this.isCompactMode && folderPath) {
        this.selectedFiles.clear();
        this.currentPath = folderPath;
        this.renderProjectContent();
      }
    }

    this.renderProjectTree();
  }

  /**
   * Auto-expand when a project is selected
   */
  selectProject(projectId, { saveRecent = true } = {}) {
    const project = this.projects.get(projectId);
    if (!project) return;
    if (this.currentProject !== project) {
      document.getElementById('projectPluginDialog')?.close?.();
      this.experiments?.close();
      this.registries?.close();
      if (this.currentProject) this.currentProject.isCurrentlyOpen = false;
      this.resetProjectSelection();
    }
    this.resources?.reset();
    this.currentProject = project;
    project.isCurrentlyOpen = true;
    this.selectedFiles.clear();
    this.lastSelectedFileId = null;
    this.currentPath = [];

    ProjectUtils.normalizeProject(project);
    if (saveRecent) {
      project.metadata.lastOpened = new Date().toISOString();
      this.addToRecentProjects(projectId);
    }
    const notified = this.notifyProjectChange(project);
    const watched = this.watchProjectDirectory(project);
    this.expandedProjects.add(projectId);
    this.renderProjectTree();
    this.renderProjectContent();
    this.updateStatusBar();
    const saved = saveRecent ? this.persistence.saveProjects(null, true) : true;
    this.updateSaveButtonState();
    return Promise.all([notified, saved, watched]).then(([, ok]) => ok);
  }

  /**
   * Context-menu-related methods
   */
  showProjectContextMenu(event, projectId) {
    event.preventDefault();
    this.currentContextProjectId = projectId;
    const menu = document.getElementById('projectContextMenu');
    this.showContextMenu(menu, event);
  }

  showFolderContextMenu(event, folderPath) {
    event.preventDefault();
    this.currentContextFolderPath = folderPath;
    const pasteItem = document.getElementById('folderContextPasteItem');
    if (pasteItem) {
      pasteItem.hidden = !(this.clipboard?.files?.length > 0);
    }
    const menu = document.getElementById('folderContextMenu');
    this.showContextMenu(menu, event);
  }

  showContextMenu(menu, event) {
    if (!menu) return;

    // Hide all context menus
    document.querySelectorAll('.context-menu').forEach(m => (m.style.display = 'none'));

    // Show the specified menu
    menu.style.display = 'block';
    const anchor = event.currentTarget?.getBoundingClientRect();
    const x = event.clientX || anchor?.left || 0;
    const y = event.clientY || anchor?.bottom || 0;
    menu.style.left = `${Math.max(4, Math.min(x + 4, window.innerWidth - menu.offsetWidth - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(y + 4, window.innerHeight - menu.offsetHeight - 4))}px`;
  }

  hideContextMenus() {
    document.querySelectorAll('.context-menu').forEach(menu => {
      menu.style.display = 'none';
    });
  }

  navigateToFolder(path) {
    this.resources?.reset();
    this.selectedFiles.clear();
    this.lastSelectedFileId = null;
    this.currentPath = path;
    // Folder links can go deeper than the currently expanded tree.
    this.expandedProjects.add(this.currentProject.id);
    for (let depth = 1; depth < path.length; depth++) {
      this.expandedFolders.add(path.slice(0, depth).join('/'));
    }
    this.renderProjectContent();
    this.renderProjectTree();
    this.syncMenuState();
  }

  renderProjectContent() {
    if (!this.currentProject) this.resources?.reset();
    this.resources?.render();

    const projectOverview = document.getElementById('projectOverview');
    const projectContent = document.getElementById('projectContent');

    const active = Boolean(this.currentProject);
    if (projectContent) {
      document.body.classList.toggle('has-project', active);
      projectContent.style.display = active && !this.resources?.active ? 'flex' : 'none';
    }
    if (projectOverview) projectOverview.hidden = active;
    if (!active) {
      this.updateSelectionToolbar();
      return;
    }

    if (this.resources?.active) {
      this.updateSelectionToolbar();
      return;
    }
    this.updateContentTitle();
    this.syncToolbarControls();
    this.renderFiles();
    this.updateDetailsPanel();
    this.updateSelectionToolbar();
  }

  getImmediateSubfolders(parentPath = this.currentPath) {
    if (!this.currentProject?.folders) return [];
    return this.currentProject.folders.filter(
      folder =>
        Array.isArray(folder?.path) && folder.path.length > 0 && this.arraysEqual(folder.path.slice(0, -1), parentPath)
    );
  }

  getFolderFileCount(folderPath) {
    if (!this.currentProject?.files) return 0;
    return this.currentProject.files.filter(file => this.inFolder(file.folder, folderPath)).length;
  }

  isCrossFolderViewActive() {
    return Boolean(
      this.searchAllFolders && (this.searchTerm || (this.fileTypeFilter && this.fileTypeFilter !== 'all'))
    );
  }

  renderEmptyFolder(container) {
    this.updateFileCountDisplay(0);
    const hasFilter = Boolean(this.searchTerm || (this.fileTypeFilter && this.fileTypeFilter !== 'all'));
    container.innerHTML = `<div class="empty-state">
      <i class="fa-solid fa-${hasFilter ? 'magnifying-glass' : 'folder-open'}" aria-hidden="true"></i>
      <h3 data-i18n-copy>${hasFilter ? 'No files found' : 'No files in this folder'}</h3>
      <p data-i18n-copy>${hasFilter ? 'Try a different search or filter.' : 'Drag files here or use Add Files.'}</p>
      <div class="folder-links"></div>
    </div>`;
    const links = container.querySelector('.folder-links');
    if (hasFilter) {
      const clear = document.createElement('button');
      clear.className = 'btn';
      clear.setAttribute('data-i18n-copy', '');
      clear.textContent = 'Clear filters';
      clear.onclick = () => {
        const search = document.getElementById('searchBox');
        if (search) search.value = '';
        this.searchTerm = '';
        this.fileTypeFilter = 'all';
        const filterSelect = document.getElementById('fileTypeFilter');
        if (filterSelect) filterSelect.value = 'all';
        this.renderFiles();
        search?.focus();
      };
      links.append(clear);
      return;
    }
    for (const folder of this.getImmediateSubfolders()) {
      const displayName = this.getFolderDisplayName(folder);
      const button = document.createElement('button');
      button.className = 'btn';
      button.innerHTML = `${this.renderFolderIcon(folder, false)}<span class="file-name"></span>`;
      button.querySelector('span').textContent = displayName;
      button.title = displayName;
      button.dataset.projectFolderDrop = JSON.stringify(folder.path);
      button.onclick = () => this.navigateToFolder(folder.path);
      button.oncontextmenu = event => this.showFolderContextMenu(event, folder.path);
      links.append(button);
    }
  }

  generateSubfolderCardHTML(folder) {
    const folderPathJson = ProjectUtils.escapeHtml(JSON.stringify(folder.path));
    const safeName = ProjectUtils.escapeHtml(this.getFolderDisplayName(folder));
    const count = this.getFolderFileCount(folder.path);
    const countLabel =
      window.i18nManager?.copy?.('{{count}} files', { count }) ?? `${count} ${count === 1 ? 'file' : 'files'}`;
    return `
      <div class="subfolder-card"
           data-project-folder-drop="${folderPathJson}"
           onclick="projectManagerWindow.navigateToFolder(${folderPathJson})"
           oncontextmenu="projectManagerWindow.showFolderContextMenu(event, ${folderPathJson})"
           title="${safeName}">
        ${this.renderFolderIcon(folder, false)}
        <div class="subfolder-card-info">
          <div class="file-name">${safeName}</div>
          <div class="subfolder-card-meta">${ProjectUtils.escapeHtml(countLabel)}</div>
        </div>
      </div>
    `;
  }

  renderFileGrid() {
    this.hideAllViews();
    const container = document.getElementById('fileGrid');
    if (!container) return;
    container.style.display = 'grid';
    const filteredFiles = this.getVisibleOrderedFiles();
    if (!filteredFiles.length) return this.renderEmptyFolder(container);

    // Use virtual scrolling for better performance with large file lists
    if (filteredFiles.length > 100) {
      this.renderVirtualFileGrid(container, filteredFiles);
    } else {
      this.renderFullFileGrid(container, filteredFiles);
    }
  }

  renderFullFileGrid(container, filteredFiles) {
    const subfolders =
      !this.isCrossFolderViewActive() && !this.searchTerm && (!this.fileTypeFilter || this.fileTypeFilter === 'all')
        ? this.getImmediateSubfolders()
        : [];
    const folderMarkup = subfolders.map(folder => this.generateSubfolderCardHTML(folder)).join('');
    const fileMarkup = filteredFiles.map(file => this.generateFileCardHTML(file)).join('');
    container.innerHTML = folderMarkup + fileMarkup;

    this.updateFileCountDisplay(filteredFiles.length);
  }

  /**
   * Render a large file list with virtual scrolling
   * @param {HTMLElement} container - the container element
   * @param {Array} filteredFiles - the filtered file list
   */
  renderVirtualFileGrid(container, filteredFiles) {
    // Measure the real grid geometry. The previous implementation assumed a
    // single column of 120px rows, which made the scrollable area several
    // times too tall for a multi-column grid.
    const geometry = this.measureGridGeometry(container, filteredFiles);
    if (!geometry) {
      // Container not measurable (e.g. hidden) — fall back to plain rendering
      this.renderFullFileGrid(container, filteredFiles);
      return;
    }

    this.virtualScrolling = {
      columns: geometry.columns,
      rowHeight: geometry.rowHeight,
      scrollTop: 0,
      startIndex: 0,
      endIndex: 0,
      totalItems: filteredFiles.length,
    };

    // Calculate the visible range
    this.updateVirtualScrollRange(container);

    const totalRows = Math.ceil(filteredFiles.length / geometry.columns);

    // Create the virtual-scroll container structure
    const virtualContainer = document.createElement('div');
    virtualContainer.className = 'virtual-scroll-container';
    virtualContainer.style.cssText = `
            grid-column: 1 / -1;
            min-width: 0;
            height: 100%;
            overflow-y: auto;
            position: relative;
        `;

    // Create the content wrapper
    const contentWrapper = document.createElement('div');
    contentWrapper.className = 'virtual-content-wrapper';
    contentWrapper.style.cssText = `
            height: ${totalRows * geometry.rowHeight}px;
            position: relative;
        `;

    // Create the visible-items container (a grid itself, so cards keep the
    // same multi-column layout as the plain grid)
    const visibleContainer = document.createElement('div');
    visibleContainer.className = 'virtual-visible-container';
    visibleContainer.style.cssText = `
            position: absolute;
            top: ${Math.floor(this.virtualScrolling.startIndex / geometry.columns) * geometry.rowHeight}px;
            width: 100%;
            display: grid;
            grid-template-columns: repeat(${geometry.columns}, minmax(0, 1fr));
            gap: ${geometry.gap};
        `;

    // Render the visible items
    const visibleFiles = filteredFiles.slice(this.virtualScrolling.startIndex, this.virtualScrolling.endIndex);

    visibleContainer.innerHTML = visibleFiles
      .map(file => {
        return this.generateFileCardHTML(file);
      })
      .join('');

    // Assemble the virtual-scroll structure
    contentWrapper.appendChild(visibleContainer);
    virtualContainer.appendChild(contentWrapper);

    // Add the scroll event listener
    virtualContainer.addEventListener('scroll', e => {
      this.handleVirtualScroll(e, container, filteredFiles);
    });

    // Clear the container and add the virtual-scroll structure
    container.innerHTML = '';
    container.appendChild(virtualContainer);

    this.updateFileCountDisplay(filteredFiles.length);
  }

  /**
   * Measure the grid's column count, row height and gap. Returns null when
   * the container is not laid out (zero size) so callers can fall back.
   */
  measureGridGeometry(container, files) {
    if (!container || !container.isConnected || container.clientHeight === 0 || container.clientWidth === 0) {
      return null;
    }

    const computed = window.getComputedStyle(container);
    const gridTemplateColumns = computed.gridTemplateColumns || 'none';
    const columns =
      gridTemplateColumns === 'none' ? 1 : gridTemplateColumns.split(' ').filter(track => track !== '').length || 1;
    const gap = parseFloat(computed.rowGap) || 0;

    // Probe the real card height with an offscreen sample card
    let cardHeight = 0;
    if (files.length > 0) {
      const probe = document.createElement('div');
      probe.style.cssText = 'visibility: hidden; position: absolute; pointer-events: none; width: 100%;';
      probe.innerHTML = this.generateFileCardHTML(files[0]);
      container.appendChild(probe);
      const card = probe.firstElementChild;
      if (card) {
        cardHeight = card.getBoundingClientRect().height;
      }
      probe.remove();
    }

    return {
      columns,
      rowHeight: (cardHeight > 0 ? cardHeight : 120) + gap,
      gap: computed.rowGap || '0px',
    };
  }

  /**
   * Update the virtual-scroll visible range (row-snapped for a grid layout)
   * @param {HTMLElement} container - the container element
   */
  updateVirtualScrollRange(container) {
    const vs = this.virtualScrolling;
    const containerHeight = container.clientHeight || 600;

    const startRow = Math.max(0, Math.floor(vs.scrollTop / vs.rowHeight) - 1);
    const visibleRows = Math.ceil(containerHeight / vs.rowHeight) + 2;

    vs.startIndex = startRow * vs.columns;
    vs.endIndex = Math.min(vs.totalItems, (startRow + visibleRows) * vs.columns);
  }

  /**
   * Handle the virtual-scroll event
   * @param {Event} e - the scroll event
   * @param {HTMLElement} container - the container element
   * @param {Array} filteredFiles - the file list
   */
  handleVirtualScroll(e, container, filteredFiles) {
    const scrollTop = e.target.scrollTop;

    // Throttle to avoid overly frequent re-rendering
    if (Math.abs(scrollTop - this.virtualScrolling.scrollTop) < 10) {
      return;
    }

    this.virtualScrolling.scrollTop = scrollTop;

    const oldStartIndex = this.virtualScrolling.startIndex;
    this.updateVirtualScrollRange(container);

    // Re-render when the visible range moved by at least one row
    if (Math.abs(this.virtualScrolling.startIndex - oldStartIndex) >= this.virtualScrolling.columns) {
      this.updateVirtualVisibleItems(e.target, filteredFiles);
    }
  }

  /**
   * Update the virtual-scroll visible items
   * @param {HTMLElement} scrollContainer - the scroll container
   * @param {Array} filteredFiles - the file list
   */
  updateVirtualVisibleItems(scrollContainer, filteredFiles) {
    const visibleContainer = scrollContainer.querySelector('.virtual-visible-container');
    if (!visibleContainer) return;

    const vs = this.virtualScrolling;

    // Update the container position (row-snapped)
    visibleContainer.style.top = `${Math.floor(vs.startIndex / vs.columns) * vs.rowHeight}px`;

    // Render the new visible items
    const visibleFiles = filteredFiles.slice(vs.startIndex, vs.endIndex);

    visibleContainer.innerHTML = visibleFiles
      .map(file => {
        return this.generateFileCardHTML(file);
      })
      .join('');
  }

  fileBadge(file) {
    if (typeof ProjectUtils?.getFileIconMeta === 'function') {
      const meta = ProjectUtils.getFileIconMeta(file);
      const safeType = ProjectUtils.escapeHtml(meta.type);
      const safeTitle = ProjectUtils.escapeHtml(meta.title);
      const safeLabel = ProjectUtils.escapeHtml(meta.label);
      return `<span class="file-icon-small file-type-${safeType}${meta.missing ? ' is-missing' : ''}" style="--file-color: ${meta.color}" title="${safeTitle}"><i class="${meta.iconClass}" aria-hidden="true"></i><span class="file-badge-label">${safeLabel}</span></span>`;
    }
    const type = this.fileTypes?.[this.detectFileType(file.name)];
    const missing = file.fileExists === false;
    const color = missing ? 'var(--pm-danger)' : type?.color || 'var(--pm-text-secondary)';
    const iconClass = missing ? 'fa-solid fa-triangle-exclamation' : type?.faIcon || 'fa-regular fa-file';
    const label = missing ? '!' : type?.icon || 'FILE';
    return `<span class="file-icon-small" style="--file-color: ${color}"><i class="${iconClass}" aria-hidden="true"></i><span class="file-badge-label">${label}</span></span>`;
  }

  fileActions(safeFileIdJs, missing) {
    return `<div class="file-actions" ondblclick="event.stopPropagation()">
      <button class="file-action-btn" onclick="event.stopPropagation(); projectManagerWindow.showFilePreview('${safeFileIdJs}')" title="Preview" data-i18n-copy-attrs="title" ${missing ? 'disabled' : ''}><i class="fa-regular fa-eye"></i></button>
      <button class="file-action-btn" onclick="event.stopPropagation(); projectManagerWindow.openFileWithSystemApp('${safeFileIdJs}')" title="Open with System App" data-i18n-copy-attrs="title" ${missing ? 'disabled' : ''}><i class="fa-solid fa-up-right-from-square"></i></button>
      <button class="file-action-btn" onclick="event.stopPropagation(); projectManagerWindow.renameFile('${safeFileIdJs}')" title="Rename" data-i18n-copy-attrs="title"><i class="fa-solid fa-pen"></i></button>
      <button class="file-action-btn" onclick="event.stopPropagation(); projectManagerWindow.deleteFile('${safeFileIdJs}')" title="Delete" data-i18n-copy-attrs="title"><i class="fa-regular fa-trash-can"></i></button>
    </div>`;
  }

  renderFileFolderBadge(file) {
    if (!this.isCrossFolderViewActive()) return '';
    const folderPath = Array.isArray(file.folder) ? file.folder : [];
    const folderPathJson = ProjectUtils.escapeHtml(JSON.stringify(folderPath));
    const displayPath = this.getFolderDisplayPath(folderPath);
    const label = displayPath.length ? displayPath.join(' / ') : '/';
    const safeLabel = ProjectUtils.escapeHtml(label);
    return `<button type="button" class="file-folder-badge" onclick="event.stopPropagation(); projectManagerWindow.navigateToFolder(${folderPathJson})" title="${safeLabel}"><i class="fa-regular fa-folder" aria-hidden="true"></i>${safeLabel}</button>`;
  }

  generateFileCardHTML(file) {
    const isSelected = this.selectedFiles.has(file.id);
    const isDeleted = file.fileExists === false; // Check if file was marked as deleted
    const isCut = this.isFileInCutClipboard(file.id);

    const safeFileId = ProjectUtils.escapeHtml(file.id);
    const safeFileIdJs = ProjectUtils.escapeHtml(ProjectUtils.escapeJsString(file.id));
    const safeFileName = ProjectUtils.escapeHtml(file.name);
    const displayName = ProjectUtils.escapeHtml(this.getDisplayFileName(file));

    return `
            <div class="file-card ${isSelected ? 'selected' : ''} ${isDeleted ? 'file-deleted' : ''} ${isCut ? 'cut-pending' : ''}" 
                 data-file-id="${safeFileId}" aria-selected="${isSelected}" draggable="true"
                 onclick="projectManagerWindow.selectFile('${safeFileIdJs}', event.ctrlKey || event.metaKey, event.shiftKey)"
                 ondblclick="projectManagerWindow.openFileInMainWindow('${safeFileIdJs}')"
                 oncontextmenu="projectManagerWindow.showFileContextMenu(event, '${safeFileIdJs}')">
                <input type="checkbox" class="file-select-checkbox" ${isSelected ? 'checked' : ''}
                       aria-label="Select ${safeFileName}"
                       onclick="event.stopPropagation(); projectManagerWindow.toggleFileSelection('${safeFileIdJs}', event)" />
                ${this.fileBadge(file)}
                <div class="file-info">
                    <div class="file-name" title="${safeFileName}${isDeleted ? ' (File not found on disk)' : ''}">
                        ${displayName}${isDeleted ? ' <span data-i18n-copy>(Missing)</span>' : ''}
                    </div>
                    ${this.renderFileFolderBadge(file)}
                    <div class="file-details">
                        <span class="file-size">${this.formatFileSize(file.size)}</span>
                        <span class="file-date">${this.formatDate(file.modified)}</span>
                    </div>
                </div>
                ${this.fileActions(safeFileIdJs, isDeleted)}
            </div>
        `;
  }

  // ====== File management features ======

  async addFiles(folderOverride = null) {
    if (!this.currentProject) {
      this.showNotification('Please select a project first', 'warning');
      return;
    }

    try {
      const project = this.currentProject;
      const targetFolder = folderOverride ? [...folderOverride] : [...this.currentPath];
      if (window.electronAPI && window.electronAPI.selectMultipleFiles) {
        const result = await window.electronAPI.selectMultipleFiles();
        if (result.success && !result.canceled && result.filePaths.length > 0 && this.currentProject === project) {
          // Stage the selection and the target folder, then let the user
          // choose copy vs. reference in the Add Files modal (confirmed via
          // processFilesWithOptions)
          this.pendingFilesToAdd = result.filePaths;
          this.pendingAddFolder = targetFolder;
          this.pendingAddProject = project;
          await this.populateAddFilesModal(result.filePaths);
          this.showModal('addFilesModal');
        }
      } else {
        // Fallback for the browser environment
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        input.accept = '.fasta,.fa,.gff,.gtf,.vcf,.bam,.sam,.wig,.bedgraph,.bdg,.bedgraph.gz,.bdg.gz,.bed,.gb,.gbk';
        input.onchange = e => {
          const files = Array.from(e.target.files);
          this.processFileObjects(files);
        };
        input.click();
      }
    } catch (error) {
      console.error('Error adding files:', error);
      this.showNotification('Failed to add files', 'error');
    }
  }

  /**
   * Populate the Add Files modal with the staged selection
   */
  async populateAddFilesModal(filePaths) {
    try {
      const preferences = await window.electronAPI?.getProjectDefaults?.();
      const mode = preferences?.success && preferences.importMode === 'reference' ? 'reference' : 'copy';
      const radio = document.querySelector(`input[name="fileHandling"][value="${mode}"]`);
      if (radio) radio.checked = true;
    } catch {
      /* Preserve the existing copy default when unavailable. */
    }
    const listElement = document.getElementById('selectedFilesList');
    if (!listElement) return;

    listElement.innerHTML = filePaths
      .map(
        filePath =>
          `<div>${ProjectUtils.escapeHtml(ProjectUtils.getBaseName(filePath))}<small>${ProjectUtils.escapeHtml(filePath)}</small></div>`
      )
      .join('');
  }

  /**
   * Confirm handler of the Add Files modal: add the staged files either by
   * copying them into the project data folder or by referencing them in place
   */
  async processFilesWithOptions() {
    const stagedFiles = this.pendingFilesToAdd;
    const stagedFolder = this.pendingAddFolder;
    const project = this.pendingAddProject;
    this.pendingFilesToAdd = null;
    this.pendingAddFolder = null;
    this.pendingAddProject = null;
    this.closeModal('addFilesModal');

    if (!project || !stagedFiles || stagedFiles.length === 0) {
      return;
    }
    if (this.currentProject !== project) {
      this.showNotification('The selected project changed. Choose the files again.', 'warning');
      return;
    }

    const handlingOption = document.querySelector('input[name="fileHandling"]:checked');
    const handling = handlingOption ? handlingOption.value : 'reference';
    const targetPath = stagedFolder || this.currentPath;
    return this.importProjectFiles(stagedFiles, targetPath, handling, project);
  }

  async importProjectFiles(stagedFiles, targetPath, handling, project) {
    if (handling === 'copy') {
      if (!window.electronAPI?.copyFileToProject) {
        this.showNotification('Copying files into the project is not available', 'error');
        return;
      }
      const copiedPaths = [];
      const failures = [];
      const targetFolder = targetPath.join('/');

      for (const sourcePath of stagedFiles) {
        try {
          const copyResult = await window.electronAPI.copyFileToProject(sourcePath, project.id, targetFolder);
          if (copyResult && copyResult.success && copyResult.newPath) {
            copiedPaths.push(copyResult.newPath);
          } else {
            failures.push({ filePath: sourcePath, error: copyResult?.error || 'Unknown error' });
          }
        } catch (error) {
          failures.push({ filePath: sourcePath, error: error.message });
        }
      }

      const imported = copiedPaths.length
        ? await this.processSelectedFiles(copiedPaths, targetPath, project, 'internal')
        : { added: [], saved: false };
      if (failures.length > 0) {
        this.showNotification(
          `Failed to copy ${failures.length} file(s). ${copiedPaths.length} copied. ${failures[0].error}`,
          'warning'
        );
      }
      return { ...imported, failures: [...failures, ...(imported.failures || [])] };
    } else {
      // Reference mode: register the files at their original location
      return this.processSelectedFiles(stagedFiles, targetPath, project);
    }
  }

  async processSelectedFiles(
    filePaths,
    folderOverride = null,
    project = this.currentProject,
    locationKind = 'external'
  ) {
    if (!project) return;
    const added = [];
    const failures = [];
    ProjectUtils.normalizeProject(project);
    const targetFolder = folderOverride ? [...folderOverride] : [...this.currentPath];

    for (const filePath of filePaths) {
      try {
        let fileInfo;
        if (window.electronAPI && window.electronAPI.getFileInfo) {
          const result = await window.electronAPI.getFileInfo(filePath);
          if (!result?.success || !result.info) throw new Error(result?.error || 'Missing file metadata');
          fileInfo = result.info;
          if (fileInfo.isFile === false) throw new Error('Expected a regular file');
        } else {
          // Extract basic info from the path
          const fileName = filePath.split('/').pop() || filePath.split('\\').pop();
          fileInfo = {
            name: fileName,
            size: 0,
            modified: new Date().toISOString(),
          };
        }

        if (fileInfo && fileInfo.isFile !== false) {
          const file = {
            id: this.generateId(),
            name: fileInfo.name,
            path: filePath,
            locationKind,
            size: fileInfo.size || 0,
            type: this.detectFileType(fileInfo.name),
            folder: [...targetFolder],
            added: new Date().toISOString(),
            modified: fileInfo.modified || fileInfo.mtime || new Date().toISOString(),
          };

          project.files.push(file);
          added.push(file.id);
        }
      } catch (error) {
        failures.push({ filePath, error: error.message });
        console.error('Error processing file:', filePath, error);
      }
    }

    if (added.length < filePaths.length) {
      this.showNotification(`Could not read ${filePaths.length - added.length} file(s)`, 'warning');
    }
    const saved =
      added.length > 0 && (await this.persistProjectEdit(`Added ${added.length} file(s) to project`, project));
    return { added, saved, failures };
  }

  async persistProjectEdit(message, project = this.currentProject) {
    project.modified = new Date().toISOString();
    project.metadata.totalFiles = project.files.length;
    project.metadata.totalSize = project.files.reduce((total, file) => total + (Number(file.size) || 0), 0);
    if (project === this.currentProject) {
      this.renderProjectTree();
      this.renderProjectContent();
    }
    const saved = await this.saveProjectAndAutoUpdateFile(project);
    if (saved) this.showNotification(message, 'success');
    return saved;
  }

  async processFileObjects(files) {
    let addedCount = 0;
    ProjectUtils.normalizeProject(this.currentProject);

    for (const file of files) {
      const fileObj = {
        id: this.generateId(),
        name: file.name,
        path: file.name, // use the file name as the path in the browser environment
        size: file.size,
        type: this.detectFileType(file.name),
        folder: [...this.currentPath],
        added: new Date().toISOString(),
        modified: new Date(file.lastModified).toISOString(),
      };

      this.currentProject.files.push(fileObj);
      addedCount++;
    }

    if (addedCount > 0) {
      this.currentProject.modified = new Date().toISOString();
      this.currentProject.metadata.totalFiles = this.currentProject.files.length;

      const saved = await this.saveProjectAndAutoUpdateFile();
      this.renderProjectContent();
      if (saved) this.showNotification(`Added ${addedCount} file(s) to project`, 'success');
    }
  }

  createFolder() {
    if (this.resources?.active) return;
    this.showCreateSubfolderModal();
  }

  // Electron does not implement window.prompt. The native dialog handles
  // focus trapping, Enter and Escape without blocking the renderer.
  requestText(message, initial = '') {
    const dialog = document.getElementById('projectTextDialog');
    if (dialog.open) return Promise.resolve(null);
    const project = this.currentProject;
    const input = dialog.querySelector('input');
    dialog.querySelector('label').textContent = message;
    input.value = initial;
    dialog.returnValue = '';
    return new Promise(resolve => {
      dialog.addEventListener(
        'close',
        () => {
          resolve(dialog.returnValue === 'ok' && this.currentProject === project ? input.value : null);
        },
        { once: true }
      );
      dialog.showModal();
      input.select();
    });
  }

  get persistence() {
    this.persistenceService ??= new ProjectPersistenceService(this);
    return this.persistenceService;
  }

  saveProjectAsXML(isAutoSave = false, forceDialog = false, project = this.currentProject) {
    return this.persistence.saveProjectAsXML(isAutoSave, forceDialog, project);
  }

  /**
   * Save current project (Ctrl+S handler)
   */
  async saveCurrentProject() {
    if (!this.currentProject) {
      if (this.persistence.projectListSaveState === 'failed') {
        if (await this.saveProjects()) this.showNotification('Project list saved', 'success');
      } else {
        this.showNotification('No project to save', 'warning');
      }
      return;
    }

    try {
      const project = this.currentProject;
      // Update project modification time
      project.modified = new Date().toISOString();

      if (!project.projectFilePath && !project.xmlFilePath && !(await this.saveProjects(project))) return;
      await this.saveProjectAsXML(false, false, project);
    } catch (error) {
      console.error('Error saving current project:', error);
      this.showNotification(`Failed to save project: ${error.message}`, 'error');
    }
  }

  /**
   * Save project as (for menu) — always shows the file dialog
   */
  async saveProjectAs() {
    if (!this.currentProject) {
      this.showNotification('No project to save', 'warning');
      return;
    }

    await this.saveProjectAsXML(false, true);
  }

  selectFile(fileId, ctrlKey = false, shiftKey = false) {
    if (this.resources?.active) {
      const file = this.currentProject.files.find(entry => entry.id === fileId);
      if (!file) return;
      this.navigateToFolder(file.folder || []);
    }
    if (shiftKey && this.lastSelectedFileId && this.currentProject) {
      const visible = this.getVisibleOrderedFiles();
      const fromIndex = visible.findIndex(file => file.id === this.lastSelectedFileId);
      const toIndex = visible.findIndex(file => file.id === fileId);
      if (fromIndex !== -1 && toIndex !== -1) {
        if (!ctrlKey) this.selectedFiles.clear();
        const start = Math.min(fromIndex, toIndex);
        const end = Math.max(fromIndex, toIndex);
        for (let i = start; i <= end; i++) {
          this.selectedFiles.add(visible[i].id);
        }
        this.updateFileCardSelection();
        this.updateStatusBar();
        this.syncMenuState();
        return;
      }
    }

    if (ctrlKey || this.multiSelectMode) {
      if (this.selectedFiles.has(fileId)) {
        this.selectedFiles.delete(fileId);
      } else {
        this.selectedFiles.add(fileId);
      }
    } else {
      this.selectedFiles.clear();
      this.selectedFiles.add(fileId);
    }

    this.lastSelectedFileId = fileId;
    this.updateFileCardSelection();
    this.updateStatusBar();
    this.syncMenuState();
  }

  toggleFileSelection(fileId, event = null) {
    if (event?.shiftKey && this.lastSelectedFileId) {
      this.selectFile(fileId, true, true);
      return;
    }
    if (this.selectedFiles.has(fileId)) {
      this.selectedFiles.delete(fileId);
    } else {
      this.selectedFiles.add(fileId);
    }
    this.lastSelectedFileId = fileId;
    this.updateFileCardSelection();
    this.updateStatusBar();
    this.syncMenuState();
  }

  toggleMultiSelectMode(force = null) {
    if (!this.currentProject) {
      this.showNotification('Please select a project first', 'warning');
      return;
    }
    const next = typeof force === 'boolean' ? force : !this.multiSelectMode;
    this.multiSelectMode = next;
    if (!next && this.selectedFiles.size === 0) {
      this.lastSelectedFileId = null;
    }
    this.updateSelectionToolbar();
  }

  exitSelectionMode() {
    this.multiSelectMode = false;
    this.selectedFiles.clear();
    this.lastSelectedFileId = null;
    this.updateFileCardSelection();
    this.updateStatusBar();
    this.syncMenuState();
  }

  toggleSelectAllVisible(checked) {
    if (checked) {
      this.selectAllFiles({ silent: true });
    } else {
      this.clearSelection();
    }
  }

  invertSelection() {
    if (!this.currentProject) return;
    const visibleFiles = this.getVisibleOrderedFiles();
    const next = new Set();
    for (const file of visibleFiles) {
      if (!this.selectedFiles.has(file.id)) {
        next.add(file.id);
      }
    }
    this.selectedFiles = next;
    this.updateFileCardSelection();
    this.updateStatusBar();
    this.syncMenuState();
  }

  /**
   * Select all files in the current folder view (Ctrl+A)
   */
  selectAllFiles({ silent = false } = {}) {
    if (this.resources?.active) return;
    if (!this.currentProject) {
      this.showNotification('Please select a project first', 'warning');
      return;
    }

    const visibleFiles = this.getVisibleOrderedFiles();
    this.selectedFiles.clear();
    visibleFiles.forEach(file => this.selectedFiles.add(file.id));
    this.lastSelectedFileId = visibleFiles.length ? visibleFiles[visibleFiles.length - 1].id : null;

    this.updateFileCardSelection();
    this.updateStatusBar();
    this.syncMenuState();
    if (!silent) {
      this.showNotification(`Selected ${visibleFiles.length} files`, 'info');
    }
  }

  /**
   * Clear the current file selection (Escape)
   */
  clearSelection() {
    if (this.selectedFiles.size === 0 && !this.multiSelectMode) return;

    this.selectedFiles.clear();
    this.lastSelectedFileId = null;
    this.updateFileCardSelection();
    this.updateStatusBar();
    this.syncMenuState();
  }

  /**
   * Delete the selected files (Delete / Backspace / Selection Action Bar)
   */
  deleteSelectedFiles() {
    if (!this.currentProject) return;
    if (this.selectedFiles.size === 0) {
      this.showNotification('No files selected to delete', 'warning');
      return;
    }

    if (document.getElementById('deleteFilesModal')) {
      this.showDeleteFilesModal(Array.from(this.selectedFiles));
      return;
    }

    // Fallback when modal DOM is absent (e.g. headless unit test)
    this.batchDeleteFiles();
  }

  async openSelectedFiles() {
    if (!this.currentProject || this.selectedFiles.size === 0) {
      this.showNotification('Please select files to open', 'warning');
      return;
    }
    const ids = Array.from(this.selectedFiles);
    for (const id of ids) {
      await this.openFileInMainWindow(id);
    }
  }

  async duplicateSelectedFiles() {
    if (!this.currentProject || this.selectedFiles.size === 0) {
      this.showNotification('Please select files to duplicate', 'warning');
      return;
    }
    const files = Array.from(this.selectedFiles)
      .map(id => this.findFileById(id))
      .filter(Boolean);
    if (!files.length) return;

    const existingNames = new Set(this.currentProject.files.map(f => f.name.toLowerCase()));
    const created = [];
    for (const file of files) {
      const newName = this.generateUniqueCopyName(file.name, existingNames);
      existingNames.add(newName.toLowerCase());
      const duplicate = {
        ...ProjectUtils.deepClone(file),
        id: this.generateId(),
        name: newName,
        created: new Date().toISOString(),
        modified: new Date().toISOString(),
      };
      this.currentProject.files.push(duplicate);
      created.push(duplicate);
    }
    const saved = await this.persistProjectEdit(`Duplicated ${created.length} file reference(s)`);
    return saved && created;
  }

  generateUniqueCopyName(fileName, existingLowerNames = new Set()) {
    const dot = fileName.lastIndexOf('.');
    const ext = dot > 0 ? fileName.slice(dot) : '';
    const base = dot > 0 ? fileName.slice(0, dot) : fileName;
    let candidate = `${base}_copy${ext}`;
    let index = 2;
    while (existingLowerNames.has(candidate.toLowerCase())) {
      candidate = `${base}_copy_${index}${ext}`;
      index++;
    }
    return candidate;
  }

  renameSelectedFiles() {
    if (!this.currentProject || this.selectedFiles.size === 0) {
      this.showNotification('Please select files to rename', 'warning');
      return;
    }
    if (this.selectedFiles.size === 1) {
      const [fileId] = Array.from(this.selectedFiles);
      return this.renameFile(fileId);
    }
    return this.showBatchRenameDialog();
  }

  getFileOpenDescriptor(file) {
    const opener =
      (typeof window !== 'undefined' && window.ProjectFileOpener) ||
      (typeof globalThis !== 'undefined' ? globalThis.ProjectFileOpener : null);
    if (opener && typeof opener.classifyProjectFileOpen === 'function') {
      return opener.classifyProjectFileOpen(file);
    }
    return {
      target: 'genome',
      viewer: 'genome-viewer',
      actionLabel: 'Open in Genome Viewer',
      viewerName: 'GenomeExplorer',
      openPlasmidView: false,
    };
  }

  async openFileInMainWindow(fileId) {
    const file = this.findFileById(fileId);
    if (!file) return;

    try {
      if (window.electronAPI) {
        // Get the absolute path for file operations
        const filePath = this.getFileAbsolutePath(file);
        const descriptor = this.getFileOpenDescriptor(file);

        if (descriptor.target === 'project' && typeof this.loadProjectFromFile === 'function') {
          await this.loadProjectFromFile(filePath);
          return;
        }

        if (window.electronAPI.openProjectFile) {
          const openOptions = {};
          if (file.folder) openOptions.folder = file.folder;
          if (this.currentProject?.id) openOptions.projectId = this.currentProject.id;
          const result = await window.electronAPI.openProjectFile(filePath, openOptions);
          if (result.success) {
            if (result.loadedIntoActiveTab) {
              this.showNotification(`Loaded "${file.name}" into active GenomeExplorer tab`, 'success');
            } else if (result.reused) {
              this.showNotification(`Switched to "${file.name}"`, 'success');
            } else if (result.openedExternally) {
              this.showNotification(`Opened "${file.name}" with default application`, 'success');
            } else {
              const viewerLabel = result.viewerName || descriptor.viewerName || 'GenomeExplorer';
              this.showNotification(`Opened "${file.name}" in ${viewerLabel}`, 'success');
            }
          } else {
            throw new Error(result.error || 'Failed to open file');
          }
        } else if (window.electronAPI.createNewMainWindow) {
          const result = await window.electronAPI.createNewMainWindow(filePath);
          if (result.success) {
            this.showNotification(
              result.reused ? `Switched to "${file.name}"` : `Opened "${file.name}" in new GenomeExplorer tab`,
              'success'
            );
          } else {
            throw new Error(result.error);
          }
        } else if (window.electronAPI.openFileInMainWindow) {
          const result = await window.electronAPI.openFileInMainWindow(filePath);
          if (result.success) {
            this.showNotification(`Opened "${file.name}" in GenomeExplorer`, 'success');
          } else {
            throw new Error(result.error);
          }
        } else {
          this.showNotification(`Would open "${file.name}" in main window`, 'info');
        }
      } else {
        this.showNotification(`Would open "${file.name}" in main window`, 'info');
      }
    } catch (error) {
      console.error('Error opening file in main window:', error);
      this.showNotification(`Failed to open "${file.name}": ${error.message || 'Unknown error'}`, 'error');
    }
  }

  // ====== Utility methods ======

  /**
   * Get the file's absolute path
   * @param {Object} file - the file object
   * @returns {string} the absolute path
   */
  getFileAbsolutePath(file, project = this.currentProject) {
    if (!file || !project) {
      return '';
    }

    // If the file has an absolute path, return it directly
    if (file.absolutePath) {
      return file.absolutePath;
    }

    // If the file path is already absolute, return it directly
    if (file.path && (file.path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(file.path))) {
      return file.path;
    }

    // If the file has a relative path, build the absolute path
    if (file.path && project.dataFolderPath) {
      return ProjectUtils.joinPath(project.dataFolderPath, file.path);
    }

    // Fallback: build from the cached default projects directory (populated
    // asynchronously via IPC; never from process.env, which is unavailable in
    // a context-isolated renderer)
    if (file.path && project.name && this.defaultProjectsDir) {
      return ProjectUtils.joinPath(this.defaultProjectsDir, project.name, file.path);
    }

    // The final fallback case
    return file.path || '';
  }

  /**
   * Get the file's project-relative path
   * @param {Object} file - the file object
   * @returns {string} the project-relative path
   */
  getFileProjectRelativePath(file) {
    if (!file) return '';

    // If there's already a project-relative path, return it directly
    if (file.path && !file.path.startsWith('/') && !file.path.includes(':\\')) {
      return file.path;
    }

    // If there's an absolute path, convert it to a relative path
    if (file.absolutePath && this.currentProject && this.currentProject.dataFolderPath) {
      // Use simple string operations instead of path.relative
      let relativePath = file.absolutePath;
      const basePath = this.currentProject.dataFolderPath;

      if (relativePath.startsWith(basePath)) {
        relativePath = relativePath.substring(basePath.length);
        // Remove the leading path separator
        if (relativePath.startsWith('/') || relativePath.startsWith('\\')) {
          relativePath = relativePath.substring(1);
        }
      }

      return relativePath.replace(/\\/g, '/');
    }

    return file.name || '';
  }

  /**
   * Normalize file-path storage
   * @param {Object} file - the file object
   * @returns {Object} the normalized file object
   */
  normalizeFilePaths(file) {
    if (!file || !this.currentProject) return file;

    const normalizedFile = { ...file };

    // Ensure there's a project-relative path
    normalizedFile.path = this.getFileProjectRelativePath(file);

    // If there's no absolute path, try to build one
    if (!normalizedFile.absolutePath && this.currentProject.dataFolderPath) {
      normalizedFile.absolutePath = ProjectUtils.joinPath(this.currentProject.dataFolderPath, normalizedFile.path);
    }

    return normalizedFile;
  }

  /**
   * Establish file relationships (e.g., paired reads files, annotation files)
   * @param {Array} files - the file array
   */
  buildFileRelationships(files) {
    if (!files || files.length === 0) return;

    this.fileRelationships.clear();

    files.forEach(file => {
      const relationships = this.detectFileRelationships(file, files);
      if (relationships.length > 0) {
        this.fileRelationships.set(file.id, relationships);
      }
    });
  }

  /**
   * Detect file relationships
   * @param {Object} file - the target file
   * @param {Array} allFiles - all files
   * @returns {Array} the list of related files
   */
  detectFileRelationships(file, allFiles) {
    const relationships = [];
    const fileName = file.name.toLowerCase();
    const baseName = fileName.replace(/\.[^/.]+$/, ''); // Remove extension

    // Detect paired reads files (R1/R2, _1/_2) via literal token replacement
    const lowerCaseNames = new Set(allFiles.map(f => f.name.toLowerCase()));
    const mateName = ProjectUtils.findPairedReadName(file.name, lowerCaseNames);
    if (mateName) {
      const pair = allFiles.find(f => f.name.toLowerCase() === mateName.toLowerCase());
      if (pair && pair.id !== file.id) {
        relationships.push({ type: 'paired_reads', file: pair });
      }
    }

    // Detect annotation-file relationships (same name, different extension)
    const annotationExtensions = ['.gff', '.gff3', '.gtf', '.bed', '.vcf'];
    const genomeExtensions = ['.fasta', '.fa', '.fas', '.gb', '.gbk'];

    if (genomeExtensions.some(ext => fileName.endsWith(ext))) {
      annotationExtensions.forEach(ext => {
        const annotationFile = allFiles.find(
          f => f.name.toLowerCase().startsWith(baseName) && f.name.toLowerCase().endsWith(ext)
        );
        if (annotationFile) {
          relationships.push({ type: 'annotation', file: annotationFile });
        }
      });
    }

    // Detect index-file relationships
    const indexFile = allFiles.find(
      f =>
        f.name.toLowerCase() === fileName + '.fai' ||
        f.name.toLowerCase() === fileName + '.bai' ||
        f.name.toLowerCase() === fileName + '.idx'
    );
    if (indexFile) {
      relationships.push({ type: 'index', file: indexFile });
    }

    return relationships;
  }

  /**
   * Smart file classification
   * @param {Array} files - the file array
   * @returns {Object} the classification result
   */
  smartFileClassification(files) {
    const classification = Object.fromEntries(
      [...ProjectUtils.DEFAULT_PROJECT_FOLDERS.map(folder => folder.path[0]), 'others'].map(key => [key, []])
    );

    files.forEach(file => {
      const fileName = file.name.toLowerCase();
      const fileType = file.type;
      const assigned = Array.isArray(file.folder) ? String(file.folder[0] || '').toLowerCase() : '';
      // Report the current explicit catalog organization, not a new biological
      // inference. Unassigned files continue through the existing fallback.
      if (assigned && Object.hasOwn(classification, assigned)) {
        classification[assigned].push(file);
        return;
      }

      // Genome files
      if (
        fileType === 'fasta' ||
        fileType === 'genbank' ||
        fileName.includes('genome') ||
        fileName.includes('reference')
      ) {
        classification.genomes.push(file);
      }
      // Annotation files
      else if (
        fileType === 'gff' ||
        fileType === 'bed' ||
        fileName.includes('annotation') ||
        fileName.includes('gene')
      ) {
        classification.annotations.push(file);
      }
      // Variant files
      else if (
        fileType === 'vcf' ||
        fileName.includes('variant') ||
        fileName.includes('snp') ||
        fileName.includes('indel')
      ) {
        classification.variants.push(file);
      } else if (fileType === 'bam' || fileType === 'sam') {
        classification.alignments.push(file);
      } else if (fileType === 'pdf') {
        classification.documents.push(file);
      }
      // Sequencing data
      else if (fileType === 'fastq' || fileName.includes('read') || fileName.includes('seq')) {
        classification.reads.push(file);
      }
      // Analysis results
      else if (
        fileName.includes('result') ||
        fileName.includes('output') ||
        fileName.includes('analysis') ||
        fileName.includes('report')
      ) {
        classification.analysis.push(file);
      }
      // Other
      else {
        classification.others.push(file);
      }
    });

    return classification;
  }

  /**
   * Build the search index
   * @param {Array} files - the file array
   */
  buildSearchIndex(files) {
    this.searchIndex.clear();

    files.forEach(file => {
      const searchTerms = [
        file.name.toLowerCase(),
        file.type,
        ...(file.tags || []),
        ...(file.folder || []),
        (file.path || '').toLowerCase(),
      ];

      // Add metadata search items
      if (file.metadata) {
        Object.values(file.metadata).forEach(value => {
          if (typeof value === 'string') {
            searchTerms.push(value.toLowerCase());
          }
        });
      }

      searchTerms
        .filter(term => typeof term === 'string' && term)
        .forEach(term => {
          if (!this.searchIndex.has(term)) {
            this.searchIndex.set(term, new Set());
          }
          this.searchIndex.get(term).add(file.id);
        });
    });
  }

  /**
   * Advanced search
   * @param {string} query - the search query
   * @returns {Array} the matching files
   */
  advancedSearch(query) {
    if (!query || query.trim() === '') return [];

    const searchTerms = query.toLowerCase().split(/\s+/);
    const matchingFileIds = new Set();

    searchTerms.forEach(term => {
      // Exact match
      if (this.searchIndex.has(term)) {
        this.searchIndex.get(term).forEach(fileId => matchingFileIds.add(fileId));
      }

      // Fuzzy match
      this.searchIndex.forEach((fileIds, indexTerm) => {
        if (indexTerm.includes(term)) {
          fileIds.forEach(fileId => matchingFileIds.add(fileId));
        }
      });
    });

    // Return the matching file objects
    return Array.from(matchingFileIds)
      .map(fileId => this.findFileById(fileId))
      .filter(file => file !== null);
  }

  static FILE_TYPE_FILTER_GROUPS = {
    genomes: ['fasta', 'genbank', 'snapgene'],
    annotations: ['gff', 'bed'],
    variants: ['vcf'],
    reads: ['fastq'],
    alignments: ['sam', 'bam'],
    signal: ['wig'],
    traces: ['trace'],
    proteins: ['protein', 'structure'],
    images: ['image'],
    tables: ['csv', 'tsv', 'spreadsheet'],
    documents: ['txt', 'json', 'xml', 'html', 'pdf', 'log'],
  };

  getCurrentFolderFiles() {
    if (!this.currentProject) return [];

    return this.currentProject.files.filter(file => {
      if (this.isProjectManifest(file, this.currentProject)) return false;
      if (this.currentPath.length === 0) {
        return !file.folder || file.folder.length === 0;
      }
      return file.folder && this.arraysEqual(file.folder, this.currentPath);
    });
  }

  getActiveScopeFiles() {
    if (!this.currentProject) return [];
    if (this.isCrossFolderViewActive()) {
      return (this.currentProject.files || []).filter(file => !this.isProjectManifest(file, this.currentProject));
    }
    return this.getCurrentFolderFiles();
  }

  getVisibleOrderedFiles() {
    return this.filterFiles(this.getActiveScopeFiles());
  }

  matchesFileFilter(file) {
    if (!this.showHiddenFiles && file.name.startsWith('.')) return false;
    if (this.searchTerm && !file.name.toLowerCase().includes(this.searchTerm)) return false;
    const filter = this.fileTypeFilter;
    if (filter && filter !== 'all') {
      if (filter === 'missing') {
        if (file.fileExists !== false) return false;
      } else {
        const allowed = ProjectManagerWindow.FILE_TYPE_FILTER_GROUPS[filter];
        if (allowed && !allowed.includes(this.detectFileType(file.name))) return false;
      }
    }
    return true;
  }

  filterFiles(files) {
    return this.sortFiles(files.filter(file => this.matchesFileFilter(file)));
  }

  setFileTypeFilter(filter = 'all') {
    this.fileTypeFilter = filter || 'all';
    this.syncToolbarControls();
    this.renderFiles();
    this.updateSelectionToolbar();
  }

  toggleSearchAllFolders(force = null) {
    this.searchAllFolders = typeof force === 'boolean' ? force : !this.searchAllFolders;
    this.syncToolbarControls();
    this.renderFiles();
    this.updateSelectionToolbar();
  }

  toggleSortDirection() {
    this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
    this.syncToolbarControls();
    this.renderFiles();
  }

  sortByColumn(column) {
    if (this.sortBy === column) {
      this.toggleSortDirection();
    } else {
      this.setSortBy(column);
    }
  }

  syncToolbarControls() {
    const scopeBtn = document.getElementById('searchScopeToggle');
    if (scopeBtn) {
      scopeBtn.setAttribute('aria-pressed', String(Boolean(this.searchAllFolders)));
    }
    const filterSelect = document.getElementById('fileTypeFilter');
    if (filterSelect) {
      filterSelect.value = this.fileTypeFilter || 'all';
    }
    const sortSelect = document.getElementById('sortBySelect');
    if (sortSelect) {
      const normalized = this.sortBy === 'date' ? 'modified' : this.sortBy || 'name';
      sortSelect.value = normalized;
    }
    const sortOrderBtn = document.getElementById('sortOrderBtn');
    if (sortOrderBtn) {
      const icon = sortOrderBtn.querySelector('i');
      if (icon) {
        icon.className =
          this.sortDirection === 'desc' ? 'fa-solid fa-arrow-down-wide-short' : 'fa-solid fa-arrow-up-short-wide';
      }
    }
    const multiBtn = document.getElementById('multiSelectToggleBtn');
    if (multiBtn) {
      multiBtn.setAttribute('aria-pressed', String(Boolean(this.multiSelectMode)));
      multiBtn.classList.toggle('active', Boolean(this.multiSelectMode));
    }
    this.syncPasteToolbarButton();
  }

  syncPasteToolbarButton() {
    const pasteBtn = document.getElementById('toolbarPasteBtn');
    const pasteLabel = document.getElementById('toolbarPasteLabel');
    const clipCount = this.clipboard?.files?.length || 0;
    if (pasteBtn) {
      pasteBtn.hidden = !this.currentProject || clipCount === 0;
    }
    if (pasteLabel && clipCount > 0) {
      const label = window.i18nManager?.copy?.('Paste ({{count}})', { count: clipCount }) ?? `Paste (${clipCount})`;
      pasteLabel.textContent = label;
    }
  }

  /**
   * Sort a file list according to the current sortBy and sortDirection settings,
   * or optional per-call overrides without mutating UI state.
   */
  sortFiles(files, options = null) {
    const sorted = [...files];
    const getTime = file => {
      const t = new Date(file.modified || file.added || file.created || 0).getTime();
      return Number.isNaN(t) ? 0 : t;
    };
    const sortBy = options?.sortBy || this.sortBy;
    const sortDirection = options?.sortDirection || this.sortDirection;
    const dir = sortDirection === 'desc' ? -1 : 1;

    switch (sortBy) {
      case 'size':
        sorted.sort((a, b) => ((a.size || 0) - (b.size || 0)) * dir || a.name.localeCompare(b.name));
        break;
      case 'type':
        sorted.sort(
          (a, b) =>
            ((a.type || this.detectFileType(a.name) || '').localeCompare(b.type || this.detectFileType(b.name) || '') ||
              a.name.localeCompare(b.name)) * dir
        );
        break;
      case 'modified': // menu sends 'modified'
      case 'date':
        sorted.sort((a, b) => (getTime(a) - getTime(b)) * dir || a.name.localeCompare(b.name));
        break;
      case 'name':
      default:
        sorted.sort((a, b) => a.name.localeCompare(b.name) * dir);
        break;
    }
    return sorted;
  }

  updateSelectionToolbar() {
    const count = this.selectedFiles?.size || 0;
    document.body?.classList?.toggle('has-selection', count > 0);
    document.body?.classList?.toggle('multi-select-mode', Boolean(this.multiSelectMode));

    const multiBtn = document.getElementById('multiSelectToggleBtn');
    if (multiBtn) {
      multiBtn.setAttribute('aria-pressed', String(Boolean(this.multiSelectMode)));
      multiBtn.classList.toggle('active', Boolean(this.multiSelectMode));
    }

    this.syncPasteToolbarButton();

    const bar = document.getElementById('selectionActionBar');
    if (!bar) return;

    const visible = Boolean(this.currentProject) && (count > 0 || this.multiSelectMode);
    bar.hidden = !visible;

    const visibleFiles = this.currentProject ? this.getVisibleOrderedFiles() : [];
    const selectedVisibleCount = visibleFiles.reduce((sum, file) => sum + (this.selectedFiles.has(file.id) ? 1 : 0), 0);
    const allSelected = visibleFiles.length > 0 && selectedVisibleCount === visibleFiles.length;
    const someSelected = selectedVisibleCount > 0 && selectedVisibleCount < visibleFiles.length;

    for (const checkId of ['selectAllCheckbox', 'listSelectAllCheckbox', 'detailsSelectAllCheckbox']) {
      const checkbox = document.getElementById(checkId);
      if (checkbox) {
        checkbox.checked = allSelected;
        checkbox.indeterminate = someSelected;
      }
    }

    const summary = document.getElementById('selectionBarSummary');
    if (summary) {
      const selectedObjects = this.currentProject
        ? this.currentProject.files.filter(file => this.selectedFiles.has(file.id))
        : [];
      const totalSize = selectedObjects.reduce((sum, file) => sum + (Number(file.size) || 0), 0);
      if (count > 0) {
        const sizeText = this.formatFileSize(totalSize);
        summary.textContent =
          window.i18nManager?.copy?.('{{count}} selected · {{size}}', { count, size: sizeText }) ??
          `${count} selected · ${sizeText}`;
      } else {
        summary.textContent = window.i18nManager?.copy?.('0 selected') ?? '0 selected';
      }
    }

    const disabled = count === 0;
    for (const id of [
      'selectionMoveBtn',
      'selectionOpenBtn',
      'selectionCopyBtn',
      'selectionCutBtn',
      'selectionDuplicateBtn',
      'selectionRenameBtn',
      'selectionDeleteBtn',
    ]) {
      const btn = document.getElementById(id);
      if (btn) btn.disabled = disabled;
    }
  }

  updateFileCardSelection() {
    this.updateSelectionInfo();
    this.updateSelectionToolbar();
    const fileCards = document.querySelectorAll('[data-file-id]');
    fileCards.forEach(card => {
      const fileId = card.dataset.fileId;
      const selected = this.selectedFiles.has(fileId);
      const cutPending = this.isFileInCutClipboard(fileId);
      card.classList.toggle('selected', selected);
      card.classList.toggle('cut-pending', cutPending);
      card.setAttribute('aria-selected', String(selected));
      const checkbox = card.querySelector('.file-select-checkbox');
      if (checkbox) checkbox.checked = selected;
    });
    if (this.currentViewMode === 'gallery') {
      this.syncGallerySelection();
    }
  }

  updateContentTitle() {
    const titleElement = document.getElementById('contentTitle');
    if (!titleElement || !this.currentProject) return;

    titleElement.replaceChildren();
    const names = [this.currentProject.name, ...this.getFolderDisplayPath(this.currentPath)];
    names.forEach((name, index) => {
      if (index) {
        const arrow = document.createElement('i');
        arrow.className = 'fa-solid fa-chevron-right';
        titleElement.append(arrow);
      }
      const current = index === names.length - 1;
      const item = document.createElement(current ? 'span' : 'button');
      item.textContent = name;
      item.title = name;
      item.dataset.projectFolderDrop = JSON.stringify(this.currentPath.slice(0, index));
      if (!current) item.onclick = () => this.navigateToFolder(this.currentPath.slice(0, index));
      titleElement.append(item);
    });
  }

  updateStatusBar(message = 'Ready', values = {}) {
    const statusText = document.getElementById('statusText');
    if (statusText) {
      const i18n = window.i18nManager;
      if (i18n?.bindMessage) {
        i18n.bindMessage(statusText, message, values || {});
      } else {
        statusText.setAttribute('data-i18n-copy', '');
        statusText.textContent = String(message).replace(/\{\{(\w+)\}\}/g, (match, key) =>
          String(values?.[key] ?? match)
        );
      }
    }

    this.updateFileCountDisplay();
  }

  updateFileCountDisplay(count = null) {
    const fileCountElement = document.getElementById('fileCount');
    if (!fileCountElement) return;

    if (this.resources?.active) count = this.resources.visibleCount;
    if (count === null && this.currentProject) {
      count = this.getActiveScopeFiles().filter(file => this.matchesFileFilter(file)).length;
    }

    let text = `${count || 0} items`;
    if (this.selectedFiles.size > 0) {
      text += ` (${this.selectedFiles.size} selected)`;
    }

    const i18n = window.i18nManager;
    if (!i18n) fileCountElement.textContent = text;
    else {
      const source = this.selectedFiles.size ? '{{count}} items ({{selected}} selected)' : '{{count}} items';
      i18n.bindMessage(fileCountElement, source, { count: count || 0, selected: this.selectedFiles.size });
    }
  }

  async refreshProjects() {
    // If there's a current project, scan its directory for new and updated files/folders
    if (this.currentProject && this.currentProject.location) {
      if (!(await this.scanAndAddNewFiles())) return;
      this.renderProjectTree();
      this.renderProjectContent();
      this.showNotification('Project directory scanned and refreshed', 'success');
    } else {
      // If there's no current project, load the project list normally
      if (!(await this.loadProjects())) return;
      this.renderProjectTree();
      this.showNotification('Projects list refreshed', 'success');
    }
  }

  closeModal(modalId) {
    if (modalId === 'projectNotebookAssociationsModal') {
      this._notebookAssociationRequest = (this._notebookAssociationRequest || 0) + 1;
      const body = document.getElementById('projectNotebookAssociationsBody');
      if (body) body.textContent = '';
    }
    if (modalId === 'projectHistoryModal') {
      this._historyProjectId = null;
      this._historyRequest = (this._historyRequest || 0) + 1;
    }
    const modal = document.getElementById(modalId);
    if (modal) {
      modal.style.display = 'none';
    }
  }

  // ====== Data persistence ======

  saveProjects(project = this.currentProject) {
    return this.persistence.saveProjects(project);
  }

  saveProjectAndAutoUpdateFile(project = this.currentProject) {
    return this.persistence.saveProjectAndAutoUpdateFile(project);
  }

  loadProjects() {
    return this.persistence.loadProjects();
  }

  addToRecentProjects(projectId) {
    this.persistence.addToRecentProjects(projectId);
  }

  async clearRecentProjects() {
    const saved = await this.persistence.clearRecentProjects();
    this.renderRecentProjects();
    return saved;
  }

  updateRecentProjectsMenu() {
    return this.persistence.updateRecentProjectsMenu();
  }

  // ====== Utility functions (delegating to the shared ProjectUtils module) ======

  generateId() {
    return ProjectUtils.generateId('pmw');
  }

  detectFileType(fileName) {
    return ProjectUtils.detectFileType(fileName);
  }

  formatFileSize(bytes) {
    return ProjectUtils.formatFileSize(bytes);
  }

  formatDate(dateString) {
    return ProjectUtils.formatDate(dateString);
  }

  /**
   * Display name honoring the "show file extensions" view toggle
   */
  getDisplayFileName(file) {
    if (this.showFileExtensions) return file.name;
    const ext = ProjectUtils.getExtension(file.name);
    return ext ? file.name.slice(0, file.name.length - ext.length) : file.name;
  }

  arraysEqual(a, b) {
    return a.length === b.length && a.every((val, i) => val === b[i]);
  }

  findFileById(fileId) {
    if (!this.currentProject) return null;
    return this.currentProject.files.find(f => f.id === fileId);
  }

  showNotification(message, type = 'info') {
    console.log(`[${type.toUpperCase()}] ${message}`);

    const notification = document.createElement('div');
    notification.className = `notification ${type}`;
    notification.setAttribute('role', type === 'error' ? 'alert' : 'status');
    notification.textContent = message;
    notification.setAttribute('data-i18n-copy', '');

    document.body.appendChild(notification);

    setTimeout(() => {
      if (notification.parentNode) {
        notification.parentNode.removeChild(notification);
      }
    }, 3000);
  }

  /**
   * Auto-refresh the Projects & Workspaces display
   */
  autoRefreshProjectsAndWorkspaces() {
    console.log('🔄 Auto-refreshing Projects & Workspaces...');

    // Refresh the project tree view
    this.renderProjectTree();

    // If a project is currently selected, refresh its content too
    if (this.currentProject) {
      this.renderProjectContent();
    }

    // Update the status bar
    const projectCount = this.projects.size;
    const activeProjectName = this.currentProject ? this.currentProject.name : 'None';
    this.updateStatusBar('Refreshed: {{count}} projects | Active: {{name}}', {
      count: projectCount,
      name: activeProjectName,
    });

    // Notify the user that the refresh is complete
    console.log('✅ Projects & Workspaces refreshed successfully');

    // Restore the normal status bar after 3 seconds
    setTimeout(() => {
      if (this.currentProject) {
        this.updateStatusBar('Opened: {{name}}', { name: this.currentProject.name });
      } else {
        this.updateStatusBar('Ready');
      }
    }, 3000);
  }

  /**
   * Manual refresh-button feature
   */
  async manualRefreshProjects() {
    this.clearFilePreviewCache();
    this.clearScheduledProjectRefresh();
    this.projectRefreshQueued = false;
    if (this.projectRefreshPromise) await this.projectRefreshPromise;
    if (!(await this.loadProjects())) return;

    // If a project is currently open, scan its folder for new files
    if (this.currentProject && this.currentProject.location) {
      // Check file existence for all files
      const project = this.currentProject;
      await this.checkFilesExistence();
      if (this.currentProject !== project) return;

      // Then scan for new files and updated metadata
      if (!(await this.scanAndAddNewFiles())) return;
    }

    this.autoRefreshProjectsAndWorkspaces();
    this.showNotification('Projects refreshed manually', 'success');
  }

  /**
   * Check if files exist on disk and mark missing ones
   */
  async checkFilesExistence(strict = false, { silent = false } = {}) {
    if (!this.currentProject || !this.currentProject.files) {
      return;
    }

    if (!window.electronAPI || (!window.electronAPI.checkFilesExist && !window.electronAPI.checkFileExists)) {
      if (strict) throw new Error('File checking is unavailable');
      console.warn('File existence check API not available');
      return;
    }

    // Resolve every path up front
    const entries = this.currentProject.files.map(file => ({
      file,
      path: this.getFileAbsolutePath(file),
    }));

    let missingCount = 0;

    if (window.electronAPI.checkFilesExist) {
      // Batch path: a single IPC round trip for the whole file list
      const paths = entries.filter(e => e.path).map(e => e.path);
      entries.forEach(e => {
        if (!e.path) {
          e.file.fileExists = false;
          missingCount++;
        }
      });

      try {
        const result = await window.electronAPI.checkFilesExist(paths);
        if (result.success) {
          entries.forEach(e => {
            if (!e.path) return;
            e.file.fileExists = result.results[e.path] === true;
            if (!e.file.fileExists) missingCount++;
          });
        } else {
          throw new Error(result.error || 'Batch existence check failed');
        }
      } catch (error) {
        if (strict) throw error;
        console.error('Batch file existence check failed:', error);
        entries.forEach(e => {
          if (e.path && e.file.fileExists === undefined) {
            e.file.fileExists = false;
            missingCount++;
          }
        });
      }
    } else {
      // Fallback: sequential per-file checks (older preload)
      for (const { file, path: filePath } of entries) {
        if (!filePath) {
          file.fileExists = false;
          missingCount++;
          continue;
        }

        try {
          const result = await window.electronAPI.checkFileExists(filePath);
          file.fileExists = result.exists;
          if (!result.exists) {
            missingCount++;
          }
        } catch (error) {
          if (strict) throw error;
          console.error(`Error checking file: ${file.name}`, error);
          file.fileExists = false;
          missingCount++;
        }
      }
    }

    if (missingCount > 0 && !silent) {
      this.showNotification(`Warning: ${missingCount} file(s) not found on disk (marked in red)`, 'warning');
    }
  }

  /**
   * Scan the project folder for new files/folders and synchronize file metadata
   */
  async scanAndAddNewFiles({ silent = false } = {}) {
    if (!this.currentProject || !window.electronAPI || !window.electronAPI.scanProjectFolder) {
      console.warn('Cannot scan project folder: missing project or API');
      return;
    }

    try {
      const project = this.currentProject;
      ProjectUtils.normalizeProject(project);
      const scan = Symbol();
      this.latestScan = scan;
      let projectPath;
      if (this.currentProject.dataFolderPath) {
        projectPath = this.currentProject.dataFolderPath;
      } else if (this.currentProject.location && this.currentProject.name) {
        projectPath = `${this.currentProject.location}/${this.currentProject.name}`;
      } else {
        console.warn('Cannot determine project path for scanning');
        return;
      }

      // Get existing file paths for comparison
      const existingFilePaths = project.files.map(file => file.absolutePath || file.path);

      // Get existing folder structure for comparison
      const existingFolderStructure = project.folders.map(({ path }) => ({ path }));

      console.log(`🔍 Scanning project folder: ${projectPath}`);
      console.log(`📋 Existing files: ${existingFilePaths.length}`);
      console.log(`📂 Existing folders: ${existingFolderStructure.length}`);

      // Scan project folder for both files and folders
      const scanResult = await window.electronAPI.scanProjectFolder(
        projectPath,
        existingFilePaths,
        existingFolderStructure
      );

      if (this.currentProject !== project || this.latestScan !== scan) return false;
      if (scanResult.success) {
        // An import or folder creation may have completed during the scan.
        const paths = new Set(project.files.map(file => this.getFileAbsolutePath(file)));
        const folders = new Set(project.folders.map(folder => JSON.stringify(folder.path)));
        const newFiles = (scanResult.newFiles || []).filter(file => !paths.has(this.getFileAbsolutePath(file)));
        const newFolders = (scanResult.newFolders || []).filter(folder => !folders.has(JSON.stringify(folder.path)));
        const scannedFileStats = new Map((scanResult.scannedFiles || []).map(file => [file.absolutePath, file]));
        let updatedFiles = 0;
        for (const file of project.files) {
          const stats = scannedFileStats.get(this.getFileAbsolutePath(file));
          if (!stats || (file.size === stats.size && file.modified === stats.modified)) continue;
          file.size = stats.size;
          file.modified = stats.modified;
          file.fileExists = true;
          if (file.metadata?.fileSystem) {
            file.metadata.fileSystem.size = stats.size;
            file.metadata.fileSystem.modified = stats.modified;
          }
          updatedFiles++;
        }
        const totalNewItems = newFiles.length + newFolders.length;
        const totalChanges = totalNewItems + updatedFiles;

        if (totalChanges > 0) {
          console.log(
            `🆕 Found ${newFiles.length} new files, ${newFolders.length} new folders and ${updatedFiles} updated files`
          );

          // Add new files to the project
          newFiles.forEach(file => {
            // Generate proper project-unique ID
            file.id = this.generateId();

            // Add metadata to indicate it was auto-discovered
            if (!file.metadata) {
              file.metadata = {};
            }
            file.metadata.autoDiscovered = true;
            file.metadata.discoveredDate = new Date().toISOString();

            // Normalize file paths to ensure consistent storage
            const normalizedFile = this.normalizeFilePaths(file);

            this.currentProject.files.push(normalizedFile);
          });

          // Add new folders to the project
          newFolders.forEach(folder => {
            // Ensure folder has proper structure
            if (!folder.files) {
              folder.files = [];
            }

            this.currentProject.folders.push(folder);
          });

          // Update project metadata
          this.currentProject.modified = new Date().toISOString();
          this.currentProject.metadata.totalFiles = this.currentProject.files.length;
          this.currentProject.metadata.totalSize = this.currentProject.files.reduce((sum, f) => sum + (f.size || 0), 0);
          this.projects.set(this.currentProject.id, this.currentProject);

          // Build enhanced project features
          this.buildFileRelationships(this.currentProject.files);
          this.buildSearchIndex(this.currentProject.files);

          const saved = await this.saveProjectAndAutoUpdateFile(project);
          if (this.currentProject !== project || this.latestScan !== scan) return false;
          this.renderProjectTree();
          this.renderProjectContent();
          if (!saved) return false;

          // Show smart classification summary
          const classification = this.smartFileClassification(this.currentProject.files);
          const classificationSummary = Object.entries(classification)
            .filter(([_, files]) => files.length > 0)
            .map(([category, files]) => `${category}: ${files.length}`)
            .join(', ');

          if (classificationSummary) {
            console.log(`📊 Smart Classification: ${classificationSummary}`);
          }

          console.log(`📊 Scan Summary:`, {
            newFiles: newFiles.length,
            newFolders: newFolders.length,
            updatedFiles,
            totalAdded: totalNewItems,
            projectPath: projectPath,
          });
        } else {
          console.log('✅ No new files or folders found during scan');
          if (!silent) this.showNotification('No new files or folders found in project directory', 'info');
        }
        return true;
      } else {
        console.error('Failed to scan project folder:', scanResult.error);
        if (!silent) this.showNotification(`Failed to scan project folder: ${scanResult.error}`, 'error');
      }
    } catch (error) {
      console.error('Error during enhanced project folder scan:', error);
      if (!silent) this.showNotification(`Error scanning project folder: ${error.message}`, 'error');
    }
    return false;
  }

  // ====== Menu-system feature implementation ======

  // ==================== FILE MENU METHODS ====================

  async exportProjectAsXML(project = this.currentProject) {
    return this.exportProjectCopy(project, 'xml');
  }

  async exportProjectAsJSON() {
    return this.exportProjectCopy(this.currentProject, 'json');
  }

  async saveProjectCopy(filename, content, format, destination) {
    if (destination) return window.electronAPI.saveProjectFileDirect(destination, content, true);
    if (window.electronAPI?.saveFile) return window.electronAPI.saveFile(filename, content);

    // A browser download can be requested, but cannot confirm a completed
    // write. In particular, it must never authorize removal during archive.
    const link = document.createElement('a');
    link.download = filename;
    link.href = URL.createObjectURL(new Blob([content], { type: `application/${format}` }));
    try {
      link.click();
      this.showNotification('Download requested. Archiving requires a confirmed backup in the desktop app.', 'info');
      return { canceled: true };
    } finally {
      URL.revokeObjectURL(link.href);
    }
  }

  async exportProjectCopy(project, format, destination) {
    if (!project) {
      this.showNotification('No project to export', 'warning');
      return;
    }
    try {
      const content =
        format === 'json'
          ? JSON.stringify(project, null, 2)
          : (this.xmlHandler ??= new ProjectXMLHandler()).projectToXML(project);
      const result = await this.saveProjectCopy(`${project.name}.${format}`, content, format, destination);
      if (result?.canceled) return;
      if (!result?.success) throw new Error(result?.error || 'No file was written');
      this.showNotification(`Project exported to ${result.filePath}`, 'success');
      return result.filePath;
    } catch (error) {
      if (destination) throw error;
      this.showNotification(`Failed to export project: ${error.message}`, 'error');
    }
  }

  async importFiles(filePaths) {
    if (!this.currentProject) {
      this.showNotification('Please select a project first', 'warning');
      return;
    }

    try {
      await this.processSelectedFiles(filePaths);
    } catch (error) {
      console.error('Error importing files:', error);
      this.showNotification('Failed to import some files', 'error');
    }
  }

  // ==================== EDIT MENU METHODS ====================

  cutSelectedFiles() {
    if (this.selectedFiles.size === 0) {
      this.showNotification('No files selected to cut', 'warning');
      return;
    }

    this.clipboard = {
      operation: 'cut',
      files: Array.from(this.selectedFiles)
        .map(id => this.findFileById(id))
        .filter(f => f),
    };

    this.updateFileCardSelection();
    this.syncMenuState();
    this.showNotification(`Cut ${this.clipboard.files.length} files`, 'info');
  }

  copySelectedFiles() {
    if (this.selectedFiles.size === 0) {
      this.showNotification('No files selected to copy', 'warning');
      return;
    }

    this.clipboard = {
      operation: 'copy',
      files: Array.from(this.selectedFiles)
        .map(id => this.findFileById(id))
        .filter(f => f),
    };

    this.updateFileCardSelection();
    this.syncMenuState();
    this.showNotification(`Copied ${this.clipboard.files.length} files`, 'info');
  }

  async pasteFiles(targetPathOverride = null) {
    if (this.resources?.active && !targetPathOverride) return;
    if (!this.clipboard || !this.clipboard.files || this.clipboard.files.length === 0) {
      this.showNotification('No files in clipboard to paste', 'warning');
      return;
    }

    if (!this.currentProject) {
      this.showNotification('No project selected', 'warning');
      return;
    }

    const destinationPath = Array.isArray(targetPathOverride) ? targetPathOverride.slice() : this.currentPath.slice();

    try {
      const count = this.clipboard.files.length;
      if (
        this.clipboard.operation === 'cut' &&
        this.clipboard.files.some(file => !this.currentProject.files.includes(file))
      ) {
        this.clipboard = null;
        this.updateFileCardSelection();
        this.syncMenuState();
        this.showNotification('The cut selection has changed. Select the files again.', 'warning');
        return;
      }

      if (this.clipboard.operation === 'cut') {
        const filesToMove = this.clipboard.files.slice();
        this.clipboard = null;
        const result = await this.moveFilesToFolder(filesToMove, destinationPath, {
          project: this.currentProject,
          treatAlreadyInFolderAsSuccess: true,
        });
        this.updateFileCardSelection();
        this.syncMenuState();
        return result;
      }

      const existingNames = new Set(this.currentProject.files.map(f => f.name.toLowerCase()));
      this.clipboard.files.forEach(file => {
        const newFile = ProjectUtils.deepClone(file);
        newFile.id = this.generateId();
        const candidate = `Copy of ${file.name}`;
        newFile.name = existingNames.has(candidate.toLowerCase())
          ? this.generateUniqueCopyName(file.name, existingNames)
          : candidate;
        existingNames.add(newFile.name.toLowerCase());
        newFile.folder = destinationPath.slice();
        newFile.created = new Date().toISOString();
        newFile.modified = new Date().toISOString();
        this.currentProject.files.push(newFile);
      });

      return this.persistProjectEdit(`Pasted ${count} file(s)`);
    } catch (error) {
      console.error('Error pasting files:', error);
      this.showNotification('Failed to paste files', 'error');
    }
  }

  async pasteIntoContextFolder() {
    this.hideContextMenus();
    if (!this.currentContextFolderPath || !this.currentProject) return;
    return this.pasteFiles(this.currentContextFolderPath);
  }

  async showFindDialog() {
    const searchTerm = await this.requestText('Enter search term to find files:');
    if (searchTerm && searchTerm.trim()) {
      this.searchFiles(searchTerm.trim());
    }
  }

  async showFindReplaceDialog() {
    const findTerm = await this.requestText('Enter term to find in file names:');
    if (!findTerm || !findTerm.trim()) return;

    const replaceTerm = await this.requestText('Enter replacement term:');
    if (replaceTerm === null) return;

    return this.findAndReplaceInFileNames(findTerm.trim(), replaceTerm.trim());
  }

  searchFiles(searchTerm) {
    if (!this.currentProject) {
      this.showNotification('No project selected', 'warning');
      return;
    }

    const matchingFiles = this.currentProject.files.filter(file =>
      file.name.toLowerCase().includes(searchTerm.toLowerCase())
    );

    if (matchingFiles.length === 0) {
      this.showNotification(`No files found matching "${searchTerm}"`, 'info');
    } else {
      // Select matching files
      this.selectedFiles.clear();
      matchingFiles.forEach(file => this.selectedFiles.add(file.id));
      this.updateFileCardSelection();
      this.showNotification(`Found ${matchingFiles.length} files matching "${searchTerm}"`, 'success');
    }
  }

  findAndReplaceInFileNames(findTerm, replaceTerm) {
    if (!this.currentProject) {
      this.showNotification('No project selected', 'warning');
      return;
    }

    let replacedCount = 0;
    const findPattern = new RegExp(ProjectUtils.escapeRegExp(findTerm), 'g');
    this.currentProject.files.forEach(file => {
      if (file.name.includes(findTerm)) {
        file.name = file.name.replace(findPattern, () => replaceTerm);
        file.modified = new Date().toISOString();
        replacedCount++;
      }
    });

    if (replacedCount > 0) {
      return this.persistProjectEdit(`Replaced "${findTerm}" with "${replaceTerm}" in ${replacedCount} file names`);
    } else {
      this.showNotification(`No files found containing "${findTerm}"`, 'info');
    }
  }

  // ==================== VIEW MENU METHODS ====================

  setSortBy(sortBy, direction = null) {
    this.sortBy = sortBy;
    if (direction === 'asc' || direction === 'desc') {
      this.sortDirection = direction;
    } else {
      this.sortDirection = sortBy === 'size' || sortBy === 'modified' || sortBy === 'date' ? 'desc' : 'asc';
    }
    this.renderProjectContent();
    this.syncMenuState();
    this.showNotification(`Sorted by ${sortBy}`, 'info');
  }

  /**
   * Set view mode (grid, list, details)
   */
  setViewMode(mode) {
    if (this.currentViewMode === mode) {
      this.syncMenuState();
      return;
    }

    this.currentViewMode = mode;
    this.viewMode = mode; // For compatibility

    document.querySelectorAll('.view-mode-btn').forEach(btn => {
      const selected = btn.dataset.mode === mode;
      btn.classList.toggle('active', selected);
      btn.setAttribute('aria-pressed', String(selected));
    });
    this.renderFiles();
    this.syncMenuState();
  }

  /**
   * Render files based on current view mode
   */
  renderFiles() {
    if (!this.currentProject) return;

    switch (this.currentViewMode) {
      case 'list':
        this.renderFileList();
        break;
      case 'details':
        this.renderFileDetails();
        break;
      case 'gallery':
        this.renderFileGallery();
        break;
      default:
        this.hideAllViews();
        this.renderFileGrid();
        break;
    }
    this.updateSelectionToolbar();
  }

  /**
   * Hide all view containers
   */
  hideAllViews() {
    const fileGrid = document.getElementById('fileGrid');
    const fileList = document.getElementById('fileList');
    const fileDetails = document.getElementById('fileDetails');
    const fileGallery = document.getElementById('fileGallery');

    if (fileGrid) fileGrid.style.display = 'none';
    if (fileList) fileList.style.display = 'none';
    if (fileDetails) fileDetails.style.display = 'none';
    if (fileGallery) fileGallery.style.display = 'none';
    if (this._galleryThumbObserver) {
      this._galleryThumbObserver.disconnect();
      this._galleryThumbObserver = null;
    }
  }

  /**
   * Column width definitions for Project Manager List View.
   */
  getListColumnSpecs() {
    return {
      badge: { defaultWidth: 58, min: 36, max: 160, label: 'Type' },
      name: { defaultWidth: null, fallbackMin: 160, min: 120, max: 1200, label: 'Name' },
      size: { defaultWidth: 84, min: 56, max: 360, label: 'File Size' },
      modified: { defaultWidth: 100, min: 72, max: 360, label: 'Modified' },
      actions: { defaultWidth: 84, min: 60, max: 240, label: 'Actions' },
    };
  }

  clampListColumnWidth(colKey, width) {
    const spec = this.getListColumnSpecs()[colKey];
    if (!spec) return null;
    const numeric = Number(width);
    if (!Number.isFinite(numeric)) return spec.defaultWidth;
    return Math.round(Math.min(spec.max, Math.max(spec.min, numeric)));
  }

  loadListColumnWidths() {
    const specs = this.getListColumnSpecs();
    const widths = {};
    if (typeof localStorage === 'undefined') return widths;
    try {
      const raw = localStorage.getItem('projectManager_listColumnWidths');
      if (!raw) return widths;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return widths;
      for (const key of Object.keys(specs)) {
        if (parsed[key] === null || parsed[key] === undefined) continue;
        const clamped = this.clampListColumnWidth(key, parsed[key]);
        if (Number.isFinite(clamped)) {
          widths[key] = clamped;
        }
      }
    } catch {
      // Ignore malformed persisted column widths
    }
    return widths;
  }

  saveListColumnWidths() {
    if (typeof localStorage === 'undefined') return;
    const entries = Object.entries(this.listColumnWidths || {}).filter(([, value]) => Number.isFinite(value));
    if (!entries.length) {
      localStorage.removeItem('projectManager_listColumnWidths');
      return;
    }
    localStorage.setItem('projectManager_listColumnWidths', JSON.stringify(Object.fromEntries(entries)));
  }

  setListColumnWidth(colKey, width, persist = true) {
    const clamped = this.clampListColumnWidth(colKey, width);
    if (!Number.isFinite(clamped)) return null;
    if (!this.listColumnWidths) this.listColumnWidths = {};
    this.listColumnWidths[colKey] = clamped;
    this.applyListColumnWidths();
    if (persist) this.saveListColumnWidths();
    return clamped;
  }

  resetListColumnWidth(colKey, persist = true) {
    if (this.listColumnWidths && Object.prototype.hasOwnProperty.call(this.listColumnWidths, colKey)) {
      delete this.listColumnWidths[colKey];
    }
    this.applyListColumnWidths();
    if (persist) this.saveListColumnWidths();
  }

  applyListColumnWidths() {
    const fileList = document.getElementById('fileList');
    if (!fileList) return;
    const specs = this.getListColumnSpecs();
    const widths = this.listColumnWidths || {};

    const badgeWidth = Number.isFinite(widths.badge) ? widths.badge : specs.badge.defaultWidth;
    const nameWidth = Number.isFinite(widths.name) ? widths.name : null;
    const sizeWidth = Number.isFinite(widths.size) ? widths.size : specs.size.defaultWidth;
    const modifiedWidth = Number.isFinite(widths.modified) ? widths.modified : specs.modified.defaultWidth;
    const actionsWidth = Number.isFinite(widths.actions) ? widths.actions : specs.actions.defaultWidth;

    fileList.style.setProperty('--list-col-badge', `${badgeWidth}px`);
    fileList.style.setProperty(
      '--list-col-name',
      nameWidth ? `${nameWidth}px` : `minmax(${specs.name.fallbackMin}px, 1fr)`
    );
    fileList.style.setProperty('--list-col-size', `${sizeWidth}px`);
    fileList.style.setProperty('--list-col-modified', `${modifiedWidth}px`);
    fileList.style.setProperty('--list-col-actions', `${actionsWidth}px`);

    // 15px checkbox + 5 gaps (10px each) + 16px horizontal padding
    const minRowWidth =
      15 + badgeWidth + (nameWidth || specs.name.fallbackMin) + sizeWidth + modifiedWidth + actionsWidth + 66;
    fileList.style.setProperty('--list-row-min-width', `${minRowWidth}px`);

    const resolvedValues = {
      badge: badgeWidth,
      name: nameWidth || specs.name.fallbackMin,
      size: sizeWidth,
      modified: modifiedWidth,
      actions: actionsWidth,
    };
    fileList.querySelectorAll('.list-col-resizer[data-resize-col]').forEach(resizer => {
      const colKey = resizer.dataset.resizeCol;
      if (colKey && Number.isFinite(resolvedValues[colKey])) {
        resizer.setAttribute('aria-valuenow', String(resolvedValues[colKey]));
      }
    });
  }

  handleListHeaderSort(column) {
    if (this.listColumnJustResized) {
      this.listColumnJustResized = false;
      return;
    }
    this.sortByColumn(column);
  }

  initializeListColumnResizers() {
    const fileList = document.getElementById('fileList');
    if (!fileList || fileList.dataset.listResizeBound === '1') return;
    fileList.dataset.listResizeBound = '1';

    const specs = this.getListColumnSpecs();
    const getClientX = event =>
      typeof event.clientX === 'number' ? event.clientX : (event.touches?.[0]?.clientX ?? 0);

    const startColumnResize = event => {
      const resizer = event.target?.closest?.('.list-col-resizer[data-resize-col]');
      if (!resizer) return;
      if (event.type === 'mousedown' && event.button !== 0) return;

      const colKey = resizer.dataset.resizeCol;
      const spec = specs[colKey];
      if (!spec) return;

      const headerCell = resizer.closest('.file-list-header-cell');
      const measuredWidth =
        headerCell?.getBoundingClientRect?.().width ||
        headerCell?.offsetWidth ||
        this.listColumnWidths?.[colKey] ||
        spec.defaultWidth ||
        spec.fallbackMin ||
        160;

      const startX = getClientX(event);
      const startWidth = Math.round(measuredWidth);
      let moved = false;

      resizer.classList.add('active');
      fileList.classList.add('is-resizing-columns');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      event.preventDefault();
      event.stopPropagation();

      const onMove = moveEvent => {
        const deltaX = getClientX(moveEvent) - startX;
        if (Math.abs(deltaX) > 0) moved = true;
        this.setListColumnWidth(colKey, startWidth + deltaX, false);
        moveEvent.preventDefault();
      };

      const onEnd = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onEnd);
        document.removeEventListener('touchmove', onMove);
        document.removeEventListener('touchend', onEnd);

        resizer.classList.remove('active');
        fileList.classList.remove('is-resizing-columns');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';

        if (moved) {
          this.saveListColumnWidths();
          this.listColumnJustResized = true;
          setTimeout(() => {
            this.listColumnJustResized = false;
          }, 0);
        }
      };

      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onEnd);
      document.addEventListener('touchmove', onMove, { passive: false });
      document.addEventListener('touchend', onEnd);
    };

    fileList.addEventListener('mousedown', startColumnResize);
    fileList.addEventListener('touchstart', startColumnResize, { passive: false });

    fileList.addEventListener('click', event => {
      if (event.target?.closest?.('.list-col-resizer')) {
        event.stopPropagation();
      }
    });

    fileList.addEventListener('dblclick', event => {
      const resizer = event.target?.closest?.('.list-col-resizer[data-resize-col]');
      if (!resizer) return;
      event.preventDefault();
      event.stopPropagation();
      this.resetListColumnWidth(resizer.dataset.resizeCol, true);
    });

    fileList.addEventListener('keydown', event => {
      const resizer = event.target?.closest?.('.list-col-resizer[data-resize-col]');
      if (!resizer) return;
      const colKey = resizer.dataset.resizeCol;
      const spec = specs[colKey];
      if (!spec) return;

      const step = event.shiftKey ? 24 : 12;
      if (event.key === 'Home') {
        event.preventDefault();
        this.resetListColumnWidth(colKey, true);
        return;
      }

      let delta = 0;
      if (event.key === 'ArrowRight') delta = step;
      else if (event.key === 'ArrowLeft') delta = -step;
      else return;

      event.preventDefault();
      const headerCell = resizer.closest('.file-list-header-cell');
      const currentWidth =
        this.listColumnWidths?.[colKey] ||
        Math.round(headerCell?.getBoundingClientRect?.().width || headerCell?.offsetWidth || 0) ||
        spec.defaultWidth ||
        spec.fallbackMin ||
        160;
      this.setListColumnWidth(colKey, currentWidth + delta, true);
    });
  }

  /**
   * Render files in list view
   */
  renderFileList() {
    this.hideAllViews();
    const fileList = document.getElementById('fileList');
    if (!fileList) return;

    fileList.style.display = 'block';

    const filteredFiles = this.getVisibleOrderedFiles();

    if (!filteredFiles.length) return this.renderEmptyFolder(fileList);

    const allSelected = filteredFiles.length > 0 && filteredFiles.every(file => this.selectedFiles?.has(file.id));
    const specs = this.getListColumnSpecs();
    const ariaSort = col => {
      const normalized = this.sortBy === 'date' ? 'modified' : this.sortBy || 'name';
      if (normalized !== col) return 'none';
      return this.sortDirection === 'desc' ? 'descending' : 'ascending';
    };
    const renderResizer = colKey => {
      const spec = specs[colKey];
      const currentVal = this.listColumnWidths?.[colKey] || spec.defaultWidth || spec.fallbackMin;
      return `<span class="list-col-resizer"
                    role="separator"
                    tabindex="0"
                    aria-orientation="vertical"
                    aria-label="Resize ${spec.label} column"
                    aria-valuemin="${spec.min}"
                    aria-valuemax="${spec.max}"
                    aria-valuenow="${currentVal}"
                    title="Drag to resize column (double-click to reset)"
                    data-resize-col="${colKey}"></span>`;
    };

    let html = `
      <div class="file-list-header" role="row">
        <div class="file-list-header-check">
          <input type="checkbox" id="listSelectAllCheckbox" class="details-master-check"
                 ${allSelected ? 'checked' : ''}
                 aria-label="Select all visible files"
                 onchange="projectManagerWindow.toggleSelectAllVisible(this.checked)" />
        </div>
        <div class="file-list-header-cell sortable" data-list-col="badge" role="columnheader"
             aria-sort="${ariaSort('type')}" onclick="projectManagerWindow.handleListHeaderSort('type')">
          <span class="file-list-header-label" data-i18n-copy>Type</span>${this.renderSortChevron('type')}
          ${renderResizer('badge')}
        </div>
        <div class="file-list-header-cell sortable" data-list-col="name" role="columnheader"
             aria-sort="${ariaSort('name')}" onclick="projectManagerWindow.handleListHeaderSort('name')">
          <span class="file-list-header-label" data-i18n-copy>Name</span>${this.renderSortChevron('name')}
          ${renderResizer('name')}
        </div>
        <div class="file-list-header-cell sortable" data-list-col="size" role="columnheader"
             aria-sort="${ariaSort('size')}" onclick="projectManagerWindow.handleListHeaderSort('size')">
          <span class="file-list-header-label" data-i18n-copy>File Size</span>${this.renderSortChevron('size')}
          ${renderResizer('size')}
        </div>
        <div class="file-list-header-cell sortable" data-list-col="modified" role="columnheader"
             aria-sort="${ariaSort('modified')}" onclick="projectManagerWindow.handleListHeaderSort('modified')">
          <span class="file-list-header-label" data-i18n-copy>Modified</span>${this.renderSortChevron('modified')}
          ${renderResizer('modified')}
        </div>
        <div class="file-list-header-cell" data-list-col="actions" role="columnheader">
          <span class="file-list-header-label" data-i18n-copy>Actions</span>
          ${renderResizer('actions')}
        </div>
      </div>
    `;
    if (
      !this.isCrossFolderViewActive() &&
      !this.searchTerm &&
      (!this.fileTypeFilter || this.fileTypeFilter === 'all')
    ) {
      for (const folder of this.getImmediateSubfolders()) {
        const folderPathJson = ProjectUtils.escapeHtml(JSON.stringify(folder.path));
        const safeName = ProjectUtils.escapeHtml(this.getFolderDisplayName(folder));
        const count = this.getFolderFileCount(folder.path);
        const countLabel =
          window.i18nManager?.copy?.('{{count}} files', { count }) ?? `${count} ${count === 1 ? 'file' : 'files'}`;
        html += `
          <div class="subfolder-list-item"
               data-project-folder-drop="${folderPathJson}"
               onclick="projectManagerWindow.navigateToFolder(${folderPathJson})"
               oncontextmenu="projectManagerWindow.showFolderContextMenu(event, ${folderPathJson})">
            <span></span>
            ${this.renderFolderIcon(folder, false)}
            <div class="file-name" title="${safeName}">${safeName}</div>
            <div class="file-size">${ProjectUtils.escapeHtml(countLabel)}</div>
            <div class="file-date">—</div>
            <div class="file-actions"></div>
          </div>
        `;
      }
    }

    filteredFiles.forEach(file => {
      const isDeleted = file.fileExists === false;
      const isSelected = this.selectedFiles && this.selectedFiles.has(file.id);
      const isCut = this.isFileInCutClipboard(file.id);

      const safeFileId = ProjectUtils.escapeHtml(file.id);
      const safeFileIdJs = ProjectUtils.escapeHtml(ProjectUtils.escapeJsString(file.id));
      const safeFileName = ProjectUtils.escapeHtml(file.name);
      const displayName = ProjectUtils.escapeHtml(this.getDisplayFileName(file));

      html += `
                <div class="file-list-item ${isSelected ? 'selected' : ''} ${isDeleted ? 'file-deleted' : ''} ${isCut ? 'cut-pending' : ''}"
                     draggable="true"
                     aria-selected="${isSelected}"
                     onclick="projectManagerWindow.selectFile('${safeFileIdJs}', event.ctrlKey || event.metaKey, event.shiftKey)"
                     ondblclick="projectManagerWindow.openFileInMainWindow('${safeFileIdJs}')"
                     oncontextmenu="projectManagerWindow.showFileContextMenu(event, '${safeFileIdJs}')"
                     data-file-id="${safeFileId}">
                    <input type="checkbox" class="file-select-checkbox" ${isSelected ? 'checked' : ''}
                           aria-label="Select ${safeFileName}"
                           onclick="event.stopPropagation(); projectManagerWindow.toggleFileSelection('${safeFileIdJs}', event)" />
                    ${this.fileBadge(file)}
                    <div class="file-list-name-wrap">
                      <div class="file-name" title="${safeFileName}">${displayName}${isDeleted ? ' <span data-i18n-copy>(Missing)</span>' : ''}</div>
                      ${this.renderFileFolderBadge(file)}
                    </div>
                    <div class="file-size">${this.formatFileSize(file.size || 0)}</div>
                    <div class="file-date">${this.formatDate(file.modified)}</div>
                    ${this.fileActions(safeFileIdJs, isDeleted)}
                </div>
            `;
    });

    fileList.innerHTML = html;
    this.initializeListColumnResizers();
    this.applyListColumnWidths();
    this.updateFileCountDisplay(filteredFiles.length);
  }

  renderSortChevron(column) {
    const normalized = this.sortBy === 'date' ? 'modified' : this.sortBy || 'name';
    if (normalized !== column) return '';
    return `<i class="fa-solid fa-chevron-${this.sortDirection === 'desc' ? 'down' : 'up'} sort-chevron" aria-hidden="true"></i>`;
  }

  /**
   * Column width definitions for Project Manager Details View.
   */
  getDetailsColumnSpecs() {
    return {
      badge: { defaultWidth: 64, min: 38, max: 160, label: 'Icon' },
      name: { defaultWidth: null, fallbackMin: 180, min: 120, max: 1200, label: 'Name' },
      type: { defaultWidth: 82, min: 56, max: 320, label: 'Type' },
      size: { defaultWidth: 82, min: 56, max: 360, label: 'File Size' },
      modified: { defaultWidth: 106, min: 72, max: 360, label: 'Modified' },
      actions: { defaultWidth: 106, min: 68, max: 240, label: 'Actions' },
    };
  }

  clampDetailsColumnWidth(colKey, width) {
    const spec = this.getDetailsColumnSpecs()[colKey];
    if (!spec) return null;
    const numeric = Number(width);
    if (!Number.isFinite(numeric)) return spec.defaultWidth;
    return Math.round(Math.min(spec.max, Math.max(spec.min, numeric)));
  }

  loadDetailsColumnWidths() {
    const specs = this.getDetailsColumnSpecs();
    const widths = {};
    if (typeof localStorage === 'undefined') return widths;
    try {
      const raw = localStorage.getItem('projectManager_detailsColumnWidths');
      if (!raw) return widths;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return widths;
      for (const key of Object.keys(specs)) {
        if (parsed[key] === null || parsed[key] === undefined) continue;
        const clamped = this.clampDetailsColumnWidth(key, parsed[key]);
        if (Number.isFinite(clamped)) {
          widths[key] = clamped;
        }
      }
    } catch {
      // Ignore malformed persisted column widths
    }
    return widths;
  }

  saveDetailsColumnWidths() {
    if (typeof localStorage === 'undefined') return;
    const entries = Object.entries(this.detailsColumnWidths || {}).filter(([, value]) => Number.isFinite(value));
    if (!entries.length) {
      localStorage.removeItem('projectManager_detailsColumnWidths');
      return;
    }
    localStorage.setItem('projectManager_detailsColumnWidths', JSON.stringify(Object.fromEntries(entries)));
  }

  setDetailsColumnWidth(colKey, width, persist = true) {
    const clamped = this.clampDetailsColumnWidth(colKey, width);
    if (!Number.isFinite(clamped)) return null;
    if (!this.detailsColumnWidths) this.detailsColumnWidths = {};
    this.detailsColumnWidths[colKey] = clamped;
    this.applyDetailsColumnWidths();
    if (persist) this.saveDetailsColumnWidths();
    return clamped;
  }

  resetDetailsColumnWidth(colKey, persist = true) {
    if (this.detailsColumnWidths && Object.prototype.hasOwnProperty.call(this.detailsColumnWidths, colKey)) {
      delete this.detailsColumnWidths[colKey];
    }
    this.applyDetailsColumnWidths();
    if (persist) this.saveDetailsColumnWidths();
  }

  applyDetailsColumnWidths() {
    const fileDetails = document.getElementById('fileDetails');
    if (!fileDetails) return;
    const table = fileDetails.querySelector('.file-details-table');
    if (!table) return;

    const specs = this.getDetailsColumnSpecs();
    const widths = this.detailsColumnWidths || {};

    const checkWidth = 34;
    const badgeWidth = Number.isFinite(widths.badge) ? widths.badge : specs.badge.defaultWidth;
    const nameWidth = Number.isFinite(widths.name) ? widths.name : null;
    const typeWidth = Number.isFinite(widths.type) ? widths.type : specs.type.defaultWidth;
    const sizeWidth = Number.isFinite(widths.size) ? widths.size : specs.size.defaultWidth;
    const modifiedWidth = Number.isFinite(widths.modified) ? widths.modified : specs.modified.defaultWidth;
    const actionsWidth = Number.isFinite(widths.actions) ? widths.actions : specs.actions.defaultWidth;

    const colMap = {
      check: `${checkWidth}px`,
      badge: `${badgeWidth}px`,
      name: nameWidth ? `${nameWidth}px` : '',
      type: `${typeWidth}px`,
      size: `${sizeWidth}px`,
      modified: `${modifiedWidth}px`,
      actions: `${actionsWidth}px`,
    };

    table.querySelectorAll('col[data-details-col]').forEach(col => {
      const key = col.dataset.detailsCol;
      if (key && Object.prototype.hasOwnProperty.call(colMap, key)) {
        col.style.width = colMap[key];
      }
    });

    const totalMinWidth =
      checkWidth +
      badgeWidth +
      (nameWidth || specs.name.fallbackMin) +
      typeWidth +
      sizeWidth +
      modifiedWidth +
      actionsWidth;

    if (nameWidth) {
      table.style.width = `${totalMinWidth}px`;
      table.style.minWidth = `${totalMinWidth}px`;
    } else {
      table.style.width = '100%';
      table.style.minWidth = `${Math.max(580, totalMinWidth)}px`;
    }

    const resolvedValues = {
      badge: badgeWidth,
      name: nameWidth || specs.name.fallbackMin,
      type: typeWidth,
      size: sizeWidth,
      modified: modifiedWidth,
      actions: actionsWidth,
    };
    table.querySelectorAll('.details-col-resizer[data-resize-col]').forEach(resizer => {
      const colKey = resizer.dataset.resizeCol;
      if (colKey && Number.isFinite(resolvedValues[colKey])) {
        resizer.setAttribute('aria-valuenow', String(resolvedValues[colKey]));
      }
    });
  }

  handleDetailsHeaderSort(column) {
    if (this.detailsColumnJustResized) {
      this.detailsColumnJustResized = false;
      return;
    }
    this.sortByColumn(column);
  }

  initializeDetailsColumnResizers() {
    const fileDetails = document.getElementById('fileDetails');
    if (!fileDetails || fileDetails.dataset.detailsResizeBound === '1') return;
    fileDetails.dataset.detailsResizeBound = '1';

    const specs = this.getDetailsColumnSpecs();
    const getClientX = event =>
      typeof event.clientX === 'number' ? event.clientX : (event.touches?.[0]?.clientX ?? 0);

    const startColumnResize = event => {
      const resizer = event.target?.closest?.('.details-col-resizer[data-resize-col]');
      if (!resizer) return;
      if (event.type === 'mousedown' && event.button !== 0) return;

      const colKey = resizer.dataset.resizeCol;
      const spec = specs[colKey];
      if (!spec) return;

      const headerCell = resizer.closest('th');
      const measuredWidth =
        headerCell?.getBoundingClientRect?.().width ||
        headerCell?.offsetWidth ||
        this.detailsColumnWidths?.[colKey] ||
        spec.defaultWidth ||
        spec.fallbackMin ||
        180;

      const startX = getClientX(event);
      const startWidth = Math.round(measuredWidth);
      let moved = false;

      resizer.classList.add('active');
      fileDetails.classList.add('is-resizing-columns');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      event.preventDefault();
      event.stopPropagation();

      const onMove = moveEvent => {
        const deltaX = getClientX(moveEvent) - startX;
        if (Math.abs(deltaX) > 0) moved = true;
        this.setDetailsColumnWidth(colKey, startWidth + deltaX, false);
        moveEvent.preventDefault();
      };

      const onEnd = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onEnd);
        document.removeEventListener('touchmove', onMove);
        document.removeEventListener('touchend', onEnd);

        resizer.classList.remove('active');
        fileDetails.classList.remove('is-resizing-columns');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';

        if (moved) {
          this.saveDetailsColumnWidths();
          this.detailsColumnJustResized = true;
          setTimeout(() => {
            this.detailsColumnJustResized = false;
          }, 0);
        }
      };

      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onEnd);
      document.addEventListener('touchmove', onMove, { passive: false });
      document.addEventListener('touchend', onEnd);
    };

    fileDetails.addEventListener('mousedown', startColumnResize);
    fileDetails.addEventListener('touchstart', startColumnResize, { passive: false });

    fileDetails.addEventListener('click', event => {
      if (event.target?.closest?.('.details-col-resizer')) {
        event.stopPropagation();
      }
    });

    fileDetails.addEventListener('dblclick', event => {
      const resizer = event.target?.closest?.('.details-col-resizer[data-resize-col]');
      if (!resizer) return;
      event.preventDefault();
      event.stopPropagation();
      this.resetDetailsColumnWidth(resizer.dataset.resizeCol, true);
    });

    fileDetails.addEventListener('keydown', event => {
      const resizer = event.target?.closest?.('.details-col-resizer[data-resize-col]');
      if (!resizer) return;
      const colKey = resizer.dataset.resizeCol;
      const spec = specs[colKey];
      if (!spec) return;

      const step = event.shiftKey ? 24 : 12;
      if (event.key === 'Home') {
        event.preventDefault();
        this.resetDetailsColumnWidth(colKey, true);
        return;
      }

      let delta = 0;
      if (event.key === 'ArrowRight') delta = step;
      else if (event.key === 'ArrowLeft') delta = -step;
      else return;

      event.preventDefault();
      const headerCell = resizer.closest('th');
      const currentWidth =
        this.detailsColumnWidths?.[colKey] ||
        Math.round(headerCell?.getBoundingClientRect?.().width || headerCell?.offsetWidth || 0) ||
        spec.defaultWidth ||
        spec.fallbackMin ||
        180;
      this.setDetailsColumnWidth(colKey, currentWidth + delta, true);
    });
  }

  /**
   * Render files in details view
   */
  renderFileDetails() {
    this.hideAllViews();
    const fileDetails = document.getElementById('fileDetails');
    if (!fileDetails) return;

    fileDetails.style.display = 'block';

    const filteredFiles = this.getVisibleOrderedFiles();

    if (!filteredFiles.length) return this.renderEmptyFolder(fileDetails);

    const allSelected = filteredFiles.length > 0 && filteredFiles.every(file => this.selectedFiles?.has(file.id));
    const specs = this.getDetailsColumnSpecs();
    const ariaSort = col => {
      const normalized = this.sortBy === 'date' ? 'modified' : this.sortBy || 'name';
      if (normalized !== col) return 'none';
      return this.sortDirection === 'desc' ? 'descending' : 'ascending';
    };
    const renderResizer = colKey => {
      const spec = specs[colKey];
      const currentVal = this.detailsColumnWidths?.[colKey] || spec.defaultWidth || spec.fallbackMin;
      return `<span class="details-col-resizer"
                    role="separator"
                    tabindex="0"
                    aria-orientation="vertical"
                    aria-label="Resize ${spec.label} column"
                    aria-valuemin="${spec.min}"
                    aria-valuemax="${spec.max}"
                    aria-valuenow="${currentVal}"
                    title="Drag to resize column (double-click to reset)"
                    data-resize-col="${colKey}"></span>`;
    };

    let html = `
            <div class="file-details-table-container">
                <table class="file-details-table">
                    <colgroup>
                        <col data-details-col="check" style="width: 34px" />
                        <col data-details-col="badge" />
                        <col data-details-col="name" />
                        <col data-details-col="type" />
                        <col data-details-col="size" />
                        <col data-details-col="modified" />
                        <col data-details-col="actions" />
                    </colgroup>
                    <thead>
                        <tr>
                            <th>
                              <input type="checkbox" id="detailsSelectAllCheckbox" class="details-master-check"
                                     ${allSelected ? 'checked' : ''}
                                     aria-label="Select all visible files"
                                     onchange="projectManagerWindow.toggleSelectAllVisible(this.checked)" />
                            </th>
                            <th data-details-col="badge">${renderResizer('badge')}</th>
                            <th class="sortable" data-details-col="name" aria-sort="${ariaSort('name')}" onclick="projectManagerWindow.handleDetailsHeaderSort('name')">
                              <span class="details-th-content"><span data-i18n-copy>Name</span>${this.renderSortChevron('name')}</span>
                              ${renderResizer('name')}
                            </th>
                            <th class="sortable" data-details-col="type" aria-sort="${ariaSort('type')}" onclick="projectManagerWindow.handleDetailsHeaderSort('type')">
                              <span class="details-th-content"><span data-i18n-copy>Type</span>${this.renderSortChevron('type')}</span>
                              ${renderResizer('type')}
                            </th>
                            <th class="sortable" data-details-col="size" aria-sort="${ariaSort('size')}" onclick="projectManagerWindow.handleDetailsHeaderSort('size')">
                              <span class="details-th-content"><span data-i18n-copy>File Size</span>${this.renderSortChevron('size')}</span>
                              ${renderResizer('size')}
                            </th>
                            <th class="sortable" data-details-col="modified" aria-sort="${ariaSort('modified')}" onclick="projectManagerWindow.handleDetailsHeaderSort('modified')">
                              <span class="details-th-content"><span data-i18n-copy>Modified</span>${this.renderSortChevron('modified')}</span>
                              ${renderResizer('modified')}
                            </th>
                            <th data-details-col="actions">
                              <span class="details-th-content"><span data-i18n-copy>Actions</span></span>
                              ${renderResizer('actions')}
                            </th>
                        </tr>
                    </thead>
                    <tbody>
        `;

    if (
      !this.isCrossFolderViewActive() &&
      !this.searchTerm &&
      (!this.fileTypeFilter || this.fileTypeFilter === 'all')
    ) {
      for (const folder of this.getImmediateSubfolders()) {
        const folderPathJson = ProjectUtils.escapeHtml(JSON.stringify(folder.path));
        const safeName = ProjectUtils.escapeHtml(this.getFolderDisplayName(folder));
        const count = this.getFolderFileCount(folder.path);
        const countLabel =
          window.i18nManager?.copy?.('{{count}} files', { count }) ?? `${count} ${count === 1 ? 'file' : 'files'}`;
        html += `
          <tr class="subfolder-details-row"
              data-project-folder-drop="${folderPathJson}"
              onclick="projectManagerWindow.navigateToFolder(${folderPathJson})"
              oncontextmenu="projectManagerWindow.showFolderContextMenu(event, ${folderPathJson})">
            <td></td>
            <td>${this.renderFolderIcon(folder, false)}</td>
            <td class="file-name" title="${safeName}">${safeName}</td>
            <td data-i18n-copy>FOLDER</td>
            <td>${ProjectUtils.escapeHtml(countLabel)}</td>
            <td>—</td>
            <td></td>
          </tr>
        `;
      }
    }

    filteredFiles.forEach(file => {
      const fileType = this.detectFileType(file.name);
      const isSelected = this.selectedFiles && this.selectedFiles.has(file.id);
      const isDeleted = file.fileExists === false;
      const isCut = this.isFileInCutClipboard(file.id);

      const safeFileId = ProjectUtils.escapeHtml(file.id);
      const safeFileIdJs = ProjectUtils.escapeHtml(ProjectUtils.escapeJsString(file.id));
      const safeFileName = ProjectUtils.escapeHtml(file.name);
      const displayName = ProjectUtils.escapeHtml(this.getDisplayFileName(file));

      html += `
                <tr class="${isSelected ? 'selected' : ''} ${isDeleted ? 'file-deleted' : ''} ${isCut ? 'cut-pending' : ''}"
                    draggable="true"
                    aria-selected="${isSelected}"
                    onclick="projectManagerWindow.selectFile('${safeFileIdJs}', event.ctrlKey || event.metaKey, event.shiftKey)"
                    ondblclick="projectManagerWindow.openFileInMainWindow('${safeFileIdJs}')"
                    oncontextmenu="projectManagerWindow.showFileContextMenu(event, '${safeFileIdJs}')"
                    data-file-id="${safeFileId}">
                    <td>
                      <input type="checkbox" class="file-select-checkbox" ${isSelected ? 'checked' : ''}
                             aria-label="Select ${safeFileName}"
                             onclick="event.stopPropagation(); projectManagerWindow.toggleFileSelection('${safeFileIdJs}', event)" />
                    </td>
                    <td>${this.fileBadge(file)}</td>
                    <td class="file-name" title="${safeFileName}${isDeleted ? ' (File not found on disk)' : ''}">
                        ${displayName}${isDeleted ? ' <span data-i18n-copy>(Missing)</span>' : ''} ${this.renderFileFolderBadge(file)}
                    </td>
                    <td>${fileType.toUpperCase()}</td>
                    <td>${this.formatFileSize(file.size || 0)}</td>
                    <td>${this.formatDate(file.modified)}</td>
                    <td>${this.fileActions(safeFileIdJs, isDeleted)}</td>
                </tr>
            `;
    });

    html += `
                </tbody>
            </table>
            </div>
        `;

    fileDetails.innerHTML = html;
    this.initializeDetailsColumnResizers();
    this.applyDetailsColumnWidths();
    this.updateFileCountDisplay(filteredFiles.length);
  }

  /**
   * Gallery / Thumbnail View — macOS Finder-style large live preview stage
   * above a horizontal scrollable thumbnail filmstrip.
   */
  renderFileGallery() {
    const fileGallery = document.getElementById('fileGallery');
    if (!fileGallery) return;

    this.hideAllViews();
    fileGallery.style.display = 'flex';

    const filteredFiles = this.getVisibleOrderedFiles();
    this.updateFileCountDisplay(filteredFiles.length);

    if (!filteredFiles.length) {
      this._galleryActiveFileId = null;
      this._galleryRenderedFileId = null;
      return this.renderEmptyFolder(fileGallery);
    }

    const activeFile = this.resolveGalleryActiveFile(filteredFiles);
    this._galleryActiveFileId = activeFile?.id || null;

    const t = (text, vars) => (window.i18nManager?.copy ? window.i18nManager.copy(text, vars) : text);

    const stage = document.createElement('div');
    stage.className = 'gallery-stage';

    const stageHeader = document.createElement('div');
    stageHeader.className = 'gallery-stage-header';

    const stageTitleGroup = document.createElement('div');
    stageTitleGroup.className = 'gallery-stage-title-group';
    stageTitleGroup.id = 'galleryStageTitleGroup';

    const stageActions = document.createElement('div');
    stageActions.className = 'gallery-stage-actions';
    stageActions.id = 'galleryStageActions';

    stageHeader.append(stageTitleGroup, stageActions);

    const viewport = document.createElement('div');
    viewport.className = 'gallery-stage-viewport';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'icon-btn gallery-nav-btn gallery-nav-prev';
    prevBtn.id = 'galleryPrevBtn';
    prevBtn.title = t('Previous file');
    prevBtn.setAttribute('aria-label', t('Previous file'));
    prevBtn.innerHTML = '<i class="fa-solid fa-chevron-left" aria-hidden="true"></i>';
    prevBtn.addEventListener('click', () => this.navigateGallery(-1));

    const stageBody = document.createElement('div');
    stageBody.className = 'gallery-stage-body';
    stageBody.id = 'galleryStageBody';

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'icon-btn gallery-nav-btn gallery-nav-next';
    nextBtn.id = 'galleryNextBtn';
    nextBtn.title = t('Next file');
    nextBtn.setAttribute('aria-label', t('Next file'));
    nextBtn.innerHTML = '<i class="fa-solid fa-chevron-right" aria-hidden="true"></i>';
    nextBtn.addEventListener('click', () => this.navigateGallery(1));

    viewport.append(prevBtn, stageBody, nextBtn);
    stage.append(stageHeader, viewport);

    const filmstripWrap = document.createElement('div');
    filmstripWrap.className = 'gallery-filmstrip-wrap';

    const filmstrip = document.createElement('div');
    filmstrip.className = 'gallery-filmstrip';
    filmstrip.id = 'galleryFilmstrip';
    filmstrip.setAttribute('role', 'listbox');
    filmstrip.setAttribute('aria-label', t('Gallery View'));

    // Translate vertical wheel scroll into horizontal filmstrip scroll
    filmstrip.addEventListener(
      'wheel',
      event => {
        if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && filmstrip.scrollWidth > filmstrip.clientWidth) {
          filmstrip.scrollLeft += event.deltaY;
          event.preventDefault();
        }
      },
      { passive: false }
    );

    const frag = document.createDocumentFragment();
    for (const file of filteredFiles) {
      frag.appendChild(this.createGalleryThumbCard(file, file.id === this._galleryActiveFileId));
    }
    filmstrip.appendChild(frag);
    filmstripWrap.appendChild(filmstrip);

    fileGallery.replaceChildren(stage, filmstripWrap);

    this.setupGalleryThumbObserver(filmstrip);
    this.updateGalleryStage(activeFile, filteredFiles);
  }

  resolveGalleryActiveFile(filteredFiles) {
    if (!Array.isArray(filteredFiles) || !filteredFiles.length) return null;
    if (this.lastSelectedFileId && this.selectedFiles.has(this.lastSelectedFileId)) {
      const last = filteredFiles.find(f => f.id === this.lastSelectedFileId);
      if (last) return last;
    }
    if (this.selectedFiles.size > 0) {
      const firstSelected = filteredFiles.find(f => this.selectedFiles.has(f.id));
      if (firstSelected) return firstSelected;
    }
    if (this._galleryActiveFileId) {
      const prevActive = filteredFiles.find(f => f.id === this._galleryActiveFileId);
      if (prevActive) return prevActive;
    }
    return filteredFiles[0];
  }

  createGalleryThumbCard(file, isActive = false) {
    const isSelected = this.selectedFiles.has(file.id);
    const isDeleted = file.fileExists === false;
    const isCut = this.isFileInCutClipboard(file.id);
    const displayName = this.getDisplayFileName(file);
    const isImage = !isDeleted && this.isImagePreviewCandidate(file);

    const card = document.createElement('div');
    card.className = `gallery-thumb-card${isSelected ? ' selected' : ''}${isActive ? ' active' : ''}${isDeleted ? ' file-deleted' : ''}${isCut ? ' cut-pending' : ''}`;
    card.dataset.fileId = file.id;
    card.setAttribute('role', 'option');
    card.setAttribute('aria-selected', String(isSelected));
    card.draggable = true;
    card.addEventListener('click', event => {
      this._galleryActiveFileId = file.id;
      this.selectFile(file.id, event.ctrlKey || event.metaKey, event.shiftKey);
    });
    card.addEventListener('dblclick', () => this.openFileInMainWindow(file.id));
    card.addEventListener('contextmenu', event => this.showFileContextMenu(event, file.id));

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'file-select-checkbox gallery-thumb-check';
    checkbox.checked = isSelected;
    checkbox.setAttribute('aria-label', `Select ${file.name}`);
    checkbox.addEventListener('click', event => {
      event.stopPropagation();
      this._galleryActiveFileId = file.id;
      this.toggleFileSelection(file.id, event);
    });

    const visual = document.createElement('div');
    visual.className = `gallery-thumb-visual${isImage ? ' is-image-slot' : ''}`;

    const cached = !isDeleted ? this.getCachedFilePreview(file) : null;
    if (isImage && cached?.imageDataUrl) {
      const img = document.createElement('img');
      img.className = 'gallery-thumb-img';
      img.src = cached.imageDataUrl;
      img.alt = file.name;
      img.loading = 'lazy';
      img.decoding = 'async';
      visual.classList.add('has-image');
      visual.appendChild(img);
    } else {
      visual.appendChild(this.createGalleryThumbFallback(file, isImage));
      if (isImage) {
        visual.dataset.thumbPending = '1';
      }
    }

    const nameEl = document.createElement('div');
    nameEl.className = 'gallery-thumb-name';
    nameEl.textContent = displayName;
    nameEl.title = `${file.name}${isDeleted ? ' (File not found on disk)' : ''}`;

    card.append(checkbox, visual, nameEl);
    return card;
  }

  createGalleryThumbFallback(file, isImageCandidate = false) {
    const missing = file.fileExists === false;
    const meta =
      typeof ProjectUtils?.getFileIconMeta === 'function'
        ? ProjectUtils.getFileIconMeta(file)
        : {
            color: missing ? 'var(--pm-danger)' : 'var(--pm-text-secondary)',
            iconClass: missing ? 'fa-solid fa-triangle-exclamation' : 'fa-regular fa-file',
            label: missing ? '!' : String(this.detectFileType(file.name) || 'FILE').toUpperCase(),
          };
    const tile = document.createElement('div');
    tile.className = `gallery-thumb-fallback${isImageCandidate ? ' is-loading-thumb' : ''}${missing ? ' is-missing' : ''}`;
    tile.style.setProperty('--file-color', meta.color);

    const icon = document.createElement('i');
    icon.className = meta.iconClass;
    icon.setAttribute('aria-hidden', 'true');

    const label = document.createElement('span');
    label.className = 'gallery-thumb-ext';
    label.textContent = meta.label;

    tile.append(icon, label);
    return tile;
  }

  setupGalleryThumbObserver(filmstrip) {
    if (this._galleryThumbObserver) {
      this._galleryThumbObserver.disconnect();
      this._galleryThumbObserver = null;
    }
    const pendingSlots = filmstrip.querySelectorAll('.gallery-thumb-visual[data-thumb-pending="1"]');
    if (!pendingSlots.length) return;

    const loadSlot = slot => {
      if (slot.dataset.thumbPending !== '1') return;
      delete slot.dataset.thumbPending;
      const card = slot.closest('[data-file-id]');
      const fileId = card?.dataset?.fileId;
      if (!fileId) return;
      const file = this.findFileById(fileId);
      if (file) this.loadGalleryThumbnail(file, slot);
    };

    if (typeof IntersectionObserver !== 'function') {
      pendingSlots.forEach(slot => loadSlot(slot));
      return;
    }

    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            observer.unobserve(entry.target);
            loadSlot(entry.target);
          }
        }
      },
      { root: filmstrip, rootMargin: '160px' }
    );
    pendingSlots.forEach(slot => observer.observe(slot));
    this._galleryThumbObserver = observer;
  }

  async loadGalleryThumbnail(file, slotEl) {
    if (!file || !slotEl || !slotEl.isConnected) return;
    const preview = await this.fetchFilePreviewData(file);
    if (!slotEl.isConnected) return;
    if (preview?.success && preview.imageDataUrl) {
      const img = document.createElement('img');
      img.className = 'gallery-thumb-img';
      img.src = preview.imageDataUrl;
      img.alt = file.name;
      img.decoding = 'async';
      slotEl.classList.add('has-image');
      slotEl.replaceChildren(img);
    } else {
      const fallback = slotEl.querySelector('.gallery-thumb-fallback');
      if (fallback) fallback.classList.remove('is-loading-thumb');
    }
  }

  syncGallerySelection() {
    const fileGallery = document.getElementById('fileGallery');
    if (!fileGallery || fileGallery.style.display === 'none') return;
    const filteredFiles = this.getVisibleOrderedFiles();
    if (!filteredFiles.length) return;

    const activeFile = this.resolveGalleryActiveFile(filteredFiles);
    const nextActiveId = activeFile?.id || null;
    const changed = nextActiveId !== this._galleryRenderedFileId;
    this._galleryActiveFileId = nextActiveId;

    const cards = fileGallery.querySelectorAll('.gallery-thumb-card');
    cards.forEach(card => {
      const isActive = card.dataset.fileId === nextActiveId;
      card.classList.toggle('active', isActive);
      if (isActive && typeof card.scrollIntoView === 'function') {
        card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    });

    if (changed || !document.getElementById('galleryStageBody')?.hasChildNodes()) {
      this.updateGalleryStage(activeFile, filteredFiles);
    }
  }

  navigateGallery(delta) {
    const filteredFiles = this.getVisibleOrderedFiles();
    if (!filteredFiles.length) return;
    const activeFile = this.resolveGalleryActiveFile(filteredFiles);
    const currentIndex = activeFile ? filteredFiles.findIndex(f => f.id === activeFile.id) : 0;
    const nextIndex = Math.max(0, Math.min(filteredFiles.length - 1, currentIndex + delta));
    const target = filteredFiles[nextIndex];
    if (!target) return;
    this._galleryActiveFileId = target.id;
    this.selectFile(target.id, false, false);
  }

  updateGalleryStage(file, filteredFiles = null) {
    const titleGroup = document.getElementById('galleryStageTitleGroup');
    const actionsEl = document.getElementById('galleryStageActions');
    const bodyEl = document.getElementById('galleryStageBody');
    const prevBtn = document.getElementById('galleryPrevBtn');
    const nextBtn = document.getElementById('galleryNextBtn');
    if (!bodyEl) return;

    const files = filteredFiles || this.getVisibleOrderedFiles();
    const index = file ? files.findIndex(f => f.id === file.id) : -1;
    if (prevBtn) prevBtn.disabled = index <= 0;
    if (nextBtn) nextBtn.disabled = index === -1 || index >= files.length - 1;

    if (!file) {
      this._galleryStageToken += 1;
      this._galleryRenderedFileId = null;
      if (titleGroup) titleGroup.replaceChildren();
      if (actionsEl) actionsEl.replaceChildren();
      bodyEl.replaceChildren();
      return;
    }

    this._galleryRenderedFileId = file.id;

    const t = (text, vars) => (window.i18nManager?.copy ? window.i18nManager.copy(text, vars) : text);
    const missing = file.fileExists === false;

    if (titleGroup) {
      const badgeWrap = document.createElement('span');
      badgeWrap.innerHTML = this.fileBadge(file);

      const title = document.createElement('strong');
      title.className = 'gallery-stage-name';
      title.textContent = file.name;
      title.title = file.name;

      const meta = document.createElement('span');
      meta.className = 'gallery-stage-meta';
      const parts = [this.formatFileSize(Number(file.size) || 0)];
      if (file.modified) parts.push(this.formatDate(file.modified));
      if (index !== -1) parts.push(`${index + 1} / ${files.length}`);
      meta.textContent = parts.join(' · ');

      titleGroup.replaceChildren(...badgeWrap.childNodes, title, meta);
    }

    if (actionsEl) {
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'btn btn-sm';
      openBtn.disabled = missing;
      openBtn.innerHTML = '<i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i><span></span>';
      openBtn.querySelector('span').textContent = t('Open');
      openBtn.addEventListener('click', () => this.openFileInMainWindow?.(file.id));

      const previewBtn = document.createElement('button');
      previewBtn.type = 'button';
      previewBtn.className = 'btn btn-sm';
      previewBtn.disabled = missing;
      previewBtn.innerHTML = '<i class="fa-solid fa-up-right-and-down-left-from-center" aria-hidden="true"></i><span></span>';
      previewBtn.querySelector('span').textContent = t('Preview');
      previewBtn.addEventListener('click', () => this.showFilePreview?.(file.id));

      const btns = [openBtn, previewBtn];
      if (file.absolutePath || file.path) {
        const revealBtn = document.createElement('button');
        revealBtn.type = 'button';
        revealBtn.className = 'btn btn-sm';
        revealBtn.innerHTML = '<i class="fa-regular fa-folder-open" aria-hidden="true"></i><span></span>';
        revealBtn.querySelector('span').textContent = t('Reveal');
        revealBtn.addEventListener('click', () => this.revealFileInExplorer?.(file.id));
        btns.push(revealBtn);
      }
      actionsEl.replaceChildren(...btns);
    }

    const token = ++this._galleryStageToken;
    this.renderInlinePreviewInto(bodyEl, file, {
      variant: 'gallery',
      isStale: () => token !== this._galleryStageToken || !bodyEl.isConnected,
    });
  }

  toggleHiddenFiles(show) {
    this.showHiddenFiles = show;
    this.renderProjectContent();
    this.syncMenuState();
    this.showNotification(`Hidden files ${show ? 'shown' : 'hidden'}`, 'info');
  }

  toggleFileExtensions(show) {
    this.showFileExtensions = show;
    this.renderProjectContent();
    this.syncMenuState();
    this.showNotification(`File extensions ${show ? 'shown' : 'hidden'}`, 'info');
  }

  /**
   * Show/hide the project sidebar (F8)
   */
  toggleSidebar() {
    const sidebar = document.querySelector('.sidebar');
    const splitter = document.querySelector('.sidebar-splitter');
    if (!sidebar) return;

    if (this.isCompactMode) {
      this.syncMenuState();
      return;
    }
    const show = sidebar.style.display === 'none';
    if (!show && this.headerCollapsed) this.toggleHeaderCollapse();
    document.getElementById('sidebarToggle').checked = show;
    sidebar.style.display = show ? '' : 'none';
    if (splitter) splitter.style.display = show ? '' : 'none';

    localStorage.setItem('projectManager_sidebarHidden', show ? 'false' : 'true');
    this.syncMenuState();
  }

  /**
   * Re-apply the persisted sidebar visibility at startup
   */
  loadSidebarPreference() {
    if (localStorage.getItem('projectManager_sidebarHidden') !== 'true') return;

    const sidebar = document.querySelector('.sidebar');
    const splitter = document.querySelector('.sidebar-splitter');
    if (this.headerCollapsed) return;
    document.getElementById('sidebarToggle').checked = false;
    if (sidebar) sidebar.style.display = 'none';
    if (splitter) splitter.style.display = 'none';
  }

  // ==================== PROJECT MENU METHODS ====================

  /**
   * Compute the statistics displayed by showProjectStatistics
   */
  calculateProjectStatistics() {
    const project = this.currentProject;
    const stats = {
      fileTypes: {},
      totalFiles: 0,
      totalSize: 0,
      averageFileSize: 0,
      oldestFile: null,
      newestFile: null,
      folderCount: project ? project.folders.length : 0,
      rootFiles: 0,
      folderFiles: 0,
    };
    if (!project) return stats;

    let oldestTime = null;
    let newestTime = null;

    project.files.forEach(file => {
      stats.totalFiles++;
      stats.totalSize += Number(file.size) || 0;

      const type = file.type || this.detectFileType(file.name);
      stats.fileTypes[type] = (stats.fileTypes[type] || 0) + 1;

      if (file.folder && file.folder.length > 0) {
        stats.folderFiles++;
      } else {
        stats.rootFiles++;
      }

      const timestamp = file.added || file.created || file.modified;
      const time = timestamp ? new Date(timestamp).getTime() : NaN;
      if (!Number.isNaN(time)) {
        if (oldestTime === null || time < oldestTime) {
          oldestTime = time;
          stats.oldestFile = timestamp;
        }
        if (newestTime === null || time > newestTime) {
          newestTime = time;
          stats.newestFile = timestamp;
        }
      }
    });

    stats.averageFileSize = stats.totalFiles > 0 ? Math.round(stats.totalSize / stats.totalFiles) : 0;
    return stats;
  }

  showProjectStatistics() {
    if (!this.currentProject) {
      this.showNotification('No project selected', 'warning');
      return;
    }

    const stats = this.calculateProjectStatistics();
    const statsText = `
📊 Project Statistics

📁 Files by Type:
${Object.entries(stats.fileTypes)
  .map(([type, count]) => `• ${type}: ${count}`)
  .join('\n')}

📈 Storage:
• Total Files: ${stats.totalFiles}
• Total Size: ${this.formatFileSize(stats.totalSize)}
• Average File Size: ${this.formatFileSize(stats.averageFileSize)}

📅 Timeline:
• Oldest File: ${stats.oldestFile ? this.formatDate(stats.oldestFile) : 'N/A'}
• Newest File: ${stats.newestFile ? this.formatDate(stats.newestFile) : 'N/A'}

📂 Organization:
• Folders: ${stats.folderCount}
• Files in Root: ${stats.rootFiles}
• Files in Folders: ${stats.folderFiles}
        `.trim();

    alert(statsText);
  }

  async addMissingStandardFoldersFromUI(projectId = this.currentContextProjectId || this.currentProject?.id) {
    this.hideContextMenus();
    const project = this.projects.get(projectId);
    if (!project) {
      this.showNotification('No project selected', 'warning');
      return false;
    }
    ProjectUtils.normalizeProject(project);
    const missing = ProjectUtils.missingStandardFolders(project.folders);
    if (!missing.length) {
      this.showNotification('All standard folders are already present', 'info');
      return false;
    }
    // Catalog entries only. Existing physical paths, file references, folder
    // names and selections are never moved or relabeled by this action.
    project.folders.push(...missing);
    project.history.unshift({
      timestamp: new Date().toISOString(),
      action: 'standard-folders-added',
      description: 'Added standard folders: ' + missing.map(folder => folder.name).join(', '),
    });
    const saved = await this.persistProjectEdit('Standard folders added (existing files unchanged)', project);
    if (project !== this.currentProject) this.renderProjectTree();
    return saved;
  }

  autoOrganizeFiles() {
    if (!this.currentProject) {
      this.showNotification('No project selected', 'warning');
      return;
    }

    let movedCount = 0;
    this.currentProject.files.forEach(file => {
      if (ProjectUtils.isExplicitCategoryFolder(file.folder)) return;
      const fileType = this.detectFileType(file.name);
      let targetFolder = null;

      // Auto-organize by file type. Target paths MUST match the canonical
      // lowercase folder paths created with the project — a case mismatch
      // makes files disappear from every folder view.
      switch (fileType) {
        case 'fasta':
        case 'genbank':
          targetFolder = ['genomes'];
          break;
        case 'gff':
        case 'bed':
          targetFolder = ['annotations'];
          break;
        case 'vcf':
          targetFolder = ['variants'];
          break;
        case 'bam':
        case 'sam':
          targetFolder = ['alignments'];
          break;
        case 'fastq':
          targetFolder = ['reads'];
          break;
        case 'pdf':
          targetFolder = ['documents'];
          break;
        case 'unknown':
          return; // leave unrecognized files where they are
        default:
          targetFolder = ['analysis'];
      }

      if (targetFolder) {
        const existing = this.currentProject.folders.find(
          folder => folder.path?.length === 1 && String(folder.path[0]).toLowerCase() === targetFolder[0]
        );
        if (existing) targetFolder = existing.path;
      }
      if (targetFolder && !this.arraysEqual(file.folder || [], targetFolder)) {
        if (!this.currentProject.folders.some(item => this.arraysEqual(item.path, targetFolder))) {
          const template = ProjectUtils.DEFAULT_PROJECT_FOLDERS.find(item => this.arraysEqual(item.path, targetFolder));
          this.currentProject.folders.push(ProjectUtils.deepClone(template));
        }
        file.folder = targetFolder;
        file.modified = new Date().toISOString();
        movedCount++;
      }
    });

    if (movedCount > 0) {
      return this.persistProjectEdit(`Auto-organized ${movedCount} files by type`);
    } else {
      this.showNotification('All files are already organized', 'info');
    }
  }

  groupFilesByDate() {
    if (!this.currentProject) {
      this.showNotification('No project selected', 'warning');
      return;
    }

    // Create date-based folders and move files. Files added through the UI
    // carry `added`, not `created` — accept both and skip invalid dates
    // instead of crashing on `new Date(undefined)`.
    const dateGroups = {};
    this.currentProject.files.forEach(file => {
      const rawDate = file.added || file.created || file.modified;
      const parsed = rawDate ? new Date(rawDate) : null;
      const date = parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString().split('T')[0] : 'undated';
      if (!dateGroups[date]) {
        dateGroups[date] = [];
      }
      dateGroups[date].push(file);
    });

    // Create folders for each date and move files
    Object.entries(dateGroups).forEach(([date, files]) => {
      const folderName = `Files_${date}`;
      const folderPath = [folderName.toLowerCase()];

      // Check if folder exists, if not create it
      if (!this.currentProject.folders.find(f => this.arraysEqual(f.path, folderPath))) {
        this.currentProject.folders.push({
          name: folderName,
          icon: '📅',
          path: folderPath,
          files: [],
          created: new Date().toISOString(),
          custom: true,
          autoGenerated: true,
        });
      }

      // Move files to date folder
      files.forEach(file => {
        file.folder = folderPath;
        file.modified = new Date().toISOString();
      });
    });

    return this.persistProjectEdit(`Grouped files into ${Object.keys(dateGroups).length} date-based folders`);
  }

  cleanEmptyFolders() {
    if (!this.currentProject) {
      this.showNotification('No project selected', 'warning');
      return;
    }

    const occupied = new Set();
    const keepAncestors = path => {
      for (let length = path?.length; length > 0; length--) {
        occupied.add(JSON.stringify(path.slice(0, length)));
      }
    };
    for (const file of this.currentProject.files) keepAncestors(file.folder);
    for (const folder of this.currentProject.folders) {
      if (!folder.custom) keepAncestors(folder.path);
    }
    let removedCount = 0;
    this.currentProject.folders = this.currentProject.folders.filter(folder => {
      if (folder.custom && !occupied.has(JSON.stringify(folder.path))) {
        removedCount++;
        this.expandedFolders.delete(folder.path.join('/'));
        if (this.inFolder(this.currentPath, folder.path)) this.currentPath = [];
        return false;
      }
      return true;
    });

    if (removedCount > 0) {
      return this.persistProjectEdit(`Removed ${removedCount} empty folders`);
    } else {
      this.showNotification('No empty folders found', 'info');
    }
  }

  async backupProject(destination) {
    const project = this.currentProject;
    if (!project) {
      this.showNotification('No project selected', 'warning');
      return false;
    }
    try {
      const snapshot = JSON.stringify(project, null, 2);
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const result = await this.saveProjectCopy(
        `${project.name}_backup_${timestamp}.json`,
        snapshot,
        'json',
        destination
      );
      if (result?.canceled) return false;
      if (!result?.success) throw new Error(result?.error || 'No backup was written');
      if (this.currentProject !== project || JSON.stringify(project, null, 2) !== snapshot) {
        this.showNotification(
          'Backup saved, but the active project changed. Please try again before archiving.',
          'warning'
        );
        return false;
      }
      this.showNotification(`Backup saved to ${result.filePath}`, 'success');
      return true;
    } catch (error) {
      if (destination) throw error;
      this.showNotification(`Backup failed: ${error.message}`, 'error');
      return false;
    }
  }

  // Only hide the descriptor owned by this project. Other projects can be linked as files.
  isProjectManifest(file, project) {
    const root = project.dataFolderPath;
    if (!root) return false;
    if (!/(?:^|[\\/])project[.]gai$/i.test(file?.absolutePath || file?.path)) return false;
    const absolute = this.getFileAbsolutePath(file, project).replace(/\\/g, '/');
    return ProjectUtils.getParentPath(absolute) === root.replace(/\\/g, '/').replace(/\/+$/, '') &&
      ProjectUtils.getBaseName(absolute).toLowerCase() === 'project.gai';
  }

  async createProjectCopy(project, copyMembers) {
    const location = this.defaultProjectsDir || (await window.electronAPI.getDocumentsPath());
    ProjectUtils.normalizeProject(project);
    const sourceRoot = project.dataFolderPath;
    const prefix = sourceRoot && sourceRoot.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
    const members = new Set();
    project.files = project.files.filter(file => !this.isProjectManifest(file, project));
    for (const file of project.files) {
      delete file.lockInfo;
      const absolute = this.getFileAbsolutePath(file, project);
      const normalized = absolute.replace(/\\/g, '/');
      if (copyMembers && this.isPathInsideProjectDir(absolute, project) && file.locationKind !== 'external') {
        file.path = normalized.slice(prefix.length);
        file.locationKind = 'internal';
        delete file.absolutePath;
        members.add(file.path);
      } else if (sourceRoot || file.absolutePath || /^(?:\/|[A-Za-z]:)/.test(file.path)) {
        // Metadata backups contain references only. Never copy arbitrary paths from a backup.
        file.path = absolute;
        file.locationKind = 'external';
      }
    }
    const structure = await window.electronAPI.createNewProjectStructure(location, project.name, project.template, {
      unique: !copyMembers,
      sourceRoot,
      members: [...members],
    });
    if (!structure?.success) throw new Error(structure?.error || 'Could not create project directory');
    project.location = location;
    project.dataFolderPath = structure.dataFolderPath;
    project.metadata.totalFiles = project.files.length;
    project.metadata.totalSize = project.files.reduce((sum, file) => sum + (Number(file.size) || 0), 0);
    ProjectUtils.relocateMembers(project, sourceRoot);
    return this.persistence.saveProjectAsXML(true, false, project, structure.projectFilePath);
  }

  async createMissingManifest(projectId = this.currentContextProjectId || this.currentProject?.id) {
    this.hideContextMenus();
    const project = this.projects.get(projectId);
    if (!project) return false;
    try {
      const root = project.dataFolderPath;
      const shared = root && [...this.projects.values()].some(other => other !== project && other.dataFolderPath === root);
      let saved;
      if (root && !shared) {
        const destination = ProjectUtils.joinPath(root, 'Project.GAI');
        const check = await window.electronAPI.checkFilesExist([root, destination]);
        if (check.success && !check.results[root]) throw new Error('Project directory is unavailable');
        if (!check.success) throw new Error(check.error);
        if (check.results[destination]) {
          this.showNotification(`Project.GAI already exists in ${root}`, 'info');
          return false;
        }
        saved = await this.persistence.saveProjectAsXML(true, false, project, destination);
      } else {
        const copy = ProjectUtils.deepClone(project);
        const originalFiles = JSON.stringify(project.files);
        this.detachProjectFile(copy);
        saved = await this.createProjectCopy(copy, false);
        if (saved) {
          // A newer edit may have arrived while the directory was being created.
          project.location = copy.location;
          project.dataFolderPath = copy.dataFolderPath;
          project.projectFilePath = project.xmlFilePath = copy.projectFilePath;
          project.xmlFileName = copy.xmlFileName;
          if (project.filePath) project.filePath = copy.projectFilePath;
          if (JSON.stringify(project.files) === originalFiles) project.files = copy.files;
          if (project.modified === copy.modified) project.hasUnsavedChanges = false;
          else if (!(await this.saveProjectAndAutoUpdateFile(project))) return false;
          if (this.currentProject === project) {
            await this.notifyProjectChange(project);
            await this.watchProjectDirectory(project);
          }
        }
      }
      if (saved) {
        this.renderProjectTree();
        this.updateSaveButtonState();
        this.showNotification(`Created ${saved}`, 'success');
      }
      return Boolean(saved);
    } catch (error) {
      this.showNotification(`Could not create Project.GAI: ${error.message}`, 'error');
      return false;
    }
  }

  detachProjectFile(project) {
    for (const key of ['projectFilePath', 'filePath', 'xmlFilePath', 'xmlFileName', 'justLoaded', 'loadedFromFile']) {
      delete project[key];
    }
    project.hasUnsavedChanges = true;
    project.isCurrentlyOpen = false;
  }

  restoreFromBackup() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async e => {
      const file = e.target.files[0];
      if (file) {
        try {
          const reader = new FileReader();
          reader.onload = async event => {
            try {
              const projectData = JSON.parse(event.target.result);
              await this.restoreProjectData(projectData);
            } catch (error) {
              console.error('Error parsing backup file:', error);
              this.showNotification(`Could not restore backup: ${error.message}`, 'error');
            }
          };
          reader.readAsText(file);
        } catch (error) {
          console.error('Error restoring backup:', error);
          this.showNotification('Failed to restore from backup', 'error');
        }
      }
    };
    input.click();
  }

  validateImportedHistory(project) {
    if (project?.experimentRecords === undefined) return;
    const indexHistory = typeof module !== 'undefined' && module.exports
      ? require('./ProjectExperimentHistory') : window.indexExperimentHistory;
    indexHistory(project.experimentRecords);
  }

  async restoreProjectData(projectData) {
    if (!projectData || typeof projectData.name !== 'string' || !projectData.name.trim()) {
      throw new Error('Not a project backup file');
    }
    this.validateImportedHistory(projectData);
    const newId = this.generateId();
    projectData.id = newId;
    projectData.name += ' (Restored)';
    this.detachProjectFile(projectData);
    // Older backups may lack metadata/containers — normalize first
    ProjectUtils.normalizeProject(projectData);
    projectData.metadata.lastOpened = new Date().toISOString();

    const saved = await this.createProjectCopy(projectData, false);
    if (!saved) return false;
    this.projects.set(newId, projectData);
    this.addToRecentProjects(newId);
    if (!(await this.persistence.saveProjects(null, true))) return false;
    this.renderProjectTree();
    await this.selectProject(newId, { saveRecent: false });
    this.showNotification('Project restored from backup', 'success');
    return true;
  }

  async archiveProject(destination, deadline = Infinity) {
    if (!this.currentProject) {
      this.showNotification('No project selected', 'warning');
      return;
    }

    const target = this.currentProject;
    const snapshot = JSON.stringify(target);
    const confirm = await window.NotificationService.confirmAction(
      `Archive project "${this.currentProject.name}"?\n\n` +
        'This will:\n' +
        '• Export the project as a backup\n' +
        '• Mark it as archived\n' +
        '• Remove it from active projects list',
      { deadline }
    );
    if (this.currentProject !== target || JSON.stringify(target) !== snapshot) return;

    if (confirm && Date.now() < deadline) {
      const project = this.currentProject;
      if (!(await this.backupProject(destination)) || this.currentProject !== project || Date.now() >= deadline) return;
      const projectName = project.name;
      this.removeProject(project);
      const saved = await this.saveProjects(null);
      if (saved) this.showNotification(`Project "${projectName}" archived successfully`, 'success');
      return saved;
    }
  }

  async deleteCurrentProject(deadline = Infinity) {
    if (!this.currentProject) {
      this.showNotification('No project selected', 'warning');
      return;
    }

    const target = this.currentProject;
    const snapshot = JSON.stringify(target);
    const confirmed = await window.NotificationService.confirmAction(
      `⚠️ DELETE PROJECT "${this.currentProject.name}"?\n\n` +
        'This action cannot be undone!\n\n' +
        'This will permanently delete:\n' +
        '• All project metadata\n' +
        '• File references (actual files remain on disk)\n' +
        '• Project configuration',
      { deadline }
    );
    if (this.currentProject !== target || JSON.stringify(target) !== snapshot) return;

    if (confirmed && Date.now() < deadline) {
      const projectName = this.currentProject.name;
      this.removeProject(this.currentProject);
      const saved = await this.saveProjects();
      if (saved) this.showNotification(`Project "${projectName}" deleted permanently`, 'success');
      return saved;
    } else {
      this.showNotification('Project deletion cancelled', 'info');
    }
  }

  /**
   * Analyze the current project and show a summary
   * (wired to the "Analyze Project" button in the overview)
   */
  analyzeProject() {
    if (!this.currentProject) {
      this.showNotification('Please select a project first', 'warning');
      return;
    }

    const stats = this.calculateProjectStatistics();
    const classification = this.smartFileClassification(this.currentProject.files);

    const report = `
🔬 Project Analysis: ${this.currentProject.name}

📊 Overview:
• Total Files: ${stats.totalFiles}
• Total Size: ${this.formatFileSize(stats.totalSize)}
• Folders: ${stats.folderCount}

🧬 Content Classification:
${ProjectUtils.DEFAULT_PROJECT_FOLDERS.map(folder => `• ${this.getFolderDisplayName(folder)}: ${classification[folder.path[0]].length}`).join('\n')}
• Others: ${classification.others.length}

📂 Organization:
• Files in Root: ${stats.rootFiles}
• Files in Folders: ${stats.folderFiles}
        `.trim();

    alert(report);
  }

  /**
   * Import a project from a file (menu: Import Project). When the menu
   * already carries a file path, load it directly; otherwise ask.
   */
  async importProject(filePath = null) {
    if (filePath) {
      await this.loadProjectFromFile(filePath);
    } else {
      await this.openProject();
    }
  }

  /**
   * Close the current project and return to the overview
   */
  closeCurrentProject(showMessage = true) {
    if (!this.currentProject) {
      this.showNotification('No project is currently open', 'warning');
      return;
    }

    const projectName = this.currentProject.name;
    const unwatch = this.stopProjectDirectoryWatch();
    this.currentProject.isCurrentlyOpen = false;
    this.currentProject = null;
    this.resetProjectSelection();

    // Clear the app-wide active project
    const cleared = window.electronAPI?.setActiveProject?.(null).catch(error => {
      console.error('Error clearing active project:', error);
      return false;
    });

    this.renderProjectTree();
    this.renderProjectContent();
    this.updateSaveButtonState();
    this.updateStatusBar('Ready');
    if (showMessage) this.showNotification(`Project "${projectName}" closed`, 'info');
    return Promise.all([cleared, unwatch]);
  }

  resetProjectSelection() {
    this.experiments?.close();
    this.registries?.close();
    this.protocolReferences?.close();
    this.clearCatalogFileDrag();
    this.currentPath = [];
    this.searchTerm = '';
    this.fileTypeFilter = 'all';
    this.searchAllFolders = false;
    this.multiSelectMode = false;
    this.lastSelectedFileId = null;
    this.batchMoveTargetPath = null;
    this.pendingDeleteFileIds = [];
    const searchBox = document.getElementById('searchBox');
    if (searchBox) searchBox.value = '';
    const filterSelect = document.getElementById('fileTypeFilter');
    if (filterSelect) filterSelect.value = 'all';
    this.selectedFiles.clear();
    this.expandedFolders.clear();
    this.clipboard = null;
    this.currentContextFolderPath = null;
    this.currentRenameFile = null;
    this.subfolderTarget = null;
    this.latestScan = null;
    document.getElementById('filePreviewModal')?.remove();
    this.fileRelationships.clear();
    this.searchIndex.clear();
    for (const id of [
      'createSubfolderModal',
      'renameFileModal',
      'addFilesModal',
      'projectNotebookAssociationsModal',
      'batchMoveModal',
      'batchRenameModal',
      'deleteFilesModal',
    ]) {
      this.closeModal(id);
    }
    this.updateSelectionToolbar();
  }

  removeProject(project) {
    this.persistence.stageRemoval(project.id);
    this.projects.delete(project.id);
    this.recentProjects = this.recentProjects.filter(id => id !== project.id);
    this.expandedProjects.delete(project.id);
    if (this.currentProject === project) this.closeCurrentProject(false);
    else this.renderProjectTree();
  }

  // ==================== TOOLS MENU METHODS ====================

  checkFileIntegrity(collectOnly = false) {
    if (!this.currentProject) {
      this.showNotification('No project selected', 'warning');
      return;
    }

    let checkedCount = 0;
    let issuesFound = 0;
    const issues = [];

    this.currentProject.files.forEach(file => {
      checkedCount++;

      // Check for common issues
      if (!file.name || file.name.trim() === '') {
        issues.push(`File ${file.id}: Missing or empty name`);
        issuesFound++;
      }

      if (!file.type || file.type === 'unknown') {
        issues.push(`File ${file.name}: Unknown or missing file type`);
        issuesFound++;
      }

      if (!Number.isFinite(file.size) || file.size < 0) {
        issues.push(`File ${file.name}: Invalid file size`);
        issuesFound++;
      }

      if (!(file.created || file.added) || !file.modified) {
        issues.push(`File ${file.name}: Missing timestamp information`);
        issuesFound++;
      }
    });

    if (collectOnly) return issues;
    if (issuesFound === 0) {
      this.showNotification(`File integrity check complete: ${checkedCount} files, no issues found`, 'success');
    } else {
      const issueReport = `
File Integrity Check Results:

Checked: ${checkedCount} files
Issues Found: ${issuesFound}

Issues:
${issues.slice(0, 10).join('\n')}
${issues.length > 10 ? `\n... and ${issues.length - 10} more issues` : ''}
            `.trim();

      alert(issueReport);
      this.showNotification(`Integrity check found ${issuesFound} issues`, 'warning');
    }
  }

  /**
   * Validate that all files of the current project still exist on disk
   * (menu: Tools → Validate Files)
   */
  async validateFiles() {
    if (!this.currentProject) {
      this.showNotification('No project selected', 'warning');
      return;
    }

    this.updateStatusBar('Validating files...');
    try {
      const project = this.currentProject;
      await this.checkFilesExistence();
      if (this.currentProject !== project) return;

      const missingFiles = this.currentProject.files.filter(file => file.fileExists === false);
      if (missingFiles.length === 0) {
        this.showNotification(`Validation complete: all ${this.currentProject.files.length} files found`, 'success');
      } else {
        const report = `
File Validation Results:

Total Files: ${this.currentProject.files.length}
Missing Files: ${missingFiles.length}

Missing:
${missingFiles
  .slice(0, 15)
  .map(file => `• ${file.name}`)
  .join('\n')}
${missingFiles.length > 15 ? `\n... and ${missingFiles.length - 15} more` : ''}
            `.trim();
        alert(report);
        this.showNotification(`Validation found ${missingFiles.length} missing file(s)`, 'warning');
      }

      this.renderProjectContent();
    } finally {
      this.updateStatusBar('Ready');
    }
  }

  /**
   * Find duplicate files (same name and size) in the current project
   * (menu: Tools → Find Duplicates)
   */
  findDuplicateFiles(collectOnly = false) {
    if (!this.currentProject) {
      this.showNotification('No project selected', 'warning');
      return;
    }

    const groups = new Map();
    this.currentProject.files.forEach(file => {
      const key = `${file.name.toLowerCase()}|${file.size || 0}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(file);
    });

    const duplicates = Array.from(groups.values()).filter(group => group.length > 1);
    if (!duplicates.length && !collectOnly) {
      this.showNotification('No duplicate files found', 'success');
      return;
    }
    // Do not leave an unrelated selection behind when a tool finds no matches.
    this.selectedFiles = new Set(duplicates.flatMap(group => group.slice(1).map(file => file.id)));
    this.updateFileCardSelection();
    this.updateStatusBar();
    if (collectOnly) return duplicates;

    const report = `
Duplicate Files Report:

Duplicate Groups: ${duplicates.length}
Redundant Copies (now selected): ${this.selectedFiles.size}

Groups:
${duplicates
  .slice(0, 10)
  .map(group => `• ${group[0].name} (${group.length} copies, ${this.formatFileSize(group[0].size || 0)} each)`)
  .join('\n')}
${duplicates.length > 10 ? `\n... and ${duplicates.length - 10} more groups` : ''}
        `.trim();

    alert(report);
    this.showNotification(`Found ${duplicates.length} duplicate group(s); redundant copies selected`, 'warning');
  }

  async showBatchRenameDialog() {
    if (!this.currentProject || this.selectedFiles.size === 0) {
      this.showNotification('Please select files to rename', 'warning');
      return;
    }

    const modal = document.getElementById('batchRenameModal');
    if (!modal) {
      const pattern = await this.requestText(
        `Batch Rename ${this.selectedFiles.size} files\n\n` +
          'Enter rename pattern (use {n} for number, {name} for original name):\n' +
          'Examples:\n' +
          '• "sample_{n}.fasta" → sample_1.fasta, sample_2.fasta\n' +
          '• "processed_{name}" → processed_original_name.ext'
      );
      if (pattern && pattern.trim()) {
        return this.batchRenameFiles(pattern.trim());
      }
      return;
    }

    const title = document.getElementById('batchRenameTitle');
    if (title) {
      title.textContent =
        window.i18nManager?.copy?.('Batch Rename ({{count}} files)', { count: this.selectedFiles.size }) ??
        `Batch Rename (${this.selectedFiles.size} files)`;
    }

    const selectedObjects = Array.from(this.selectedFiles)
      .map(id => this.findFileById(id))
      .filter(Boolean);
    const eligibleSet = new Set(selectedObjects);
    const hasDiskEligible =
      typeof window.electronAPI?.renameFileInProject === 'function' &&
      selectedObjects.some(file => this.isFileEligibleForDiskMutation(file, eligibleSet, this.currentProject));
    const diskGroup = document.getElementById('batchRenameOnDiskGroup');
    if (diskGroup) diskGroup.hidden = !hasDiskEligible;

    this.setBatchRenameMode('pattern');
    const patternInput = document.getElementById('batchRenamePatternInput');
    if (patternInput) patternInput.value = '{name}_{n}';
    const findInput = document.getElementById('batchRenameFindInput');
    if (findInput) findInput.value = '';
    const replaceInput = document.getElementById('batchRenameReplaceInput');
    if (replaceInput) replaceInput.value = '';
    const prefixInput = document.getElementById('batchRenamePrefixInput');
    if (prefixInput) prefixInput.value = '';
    const suffixInput = document.getElementById('batchRenameSuffixInput');
    if (suffixInput) suffixInput.value = '';

    this.updateBatchRenamePreview();
    this.showModal('batchRenameModal');
    setTimeout(() => {
      patternInput?.focus();
      patternInput?.select();
    }, 50);
  }

  setBatchRenameMode(mode = 'pattern') {
    this.batchRenameMode = mode;
    document.querySelectorAll('#batchRenameModal [data-rename-mode]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.renameMode === mode);
    });
    const patternFields = document.getElementById('batchRenamePatternFields');
    const replaceFields = document.getElementById('batchRenameReplaceFields');
    const affixFields = document.getElementById('batchRenameAffixFields');
    if (patternFields) patternFields.hidden = mode !== 'pattern';
    if (replaceFields) replaceFields.hidden = mode !== 'replace';
    if (affixFields) affixFields.hidden = mode !== 'affix';
    this.updateBatchRenamePreview();
  }

  applyBatchRenamePatternToName(originalName, pattern, counter) {
    const dot = originalName.lastIndexOf('.');
    const nameWithoutExt = dot > 0 ? originalName.slice(0, dot) : originalName;
    const extension = dot > 0 ? originalName.slice(dot + 1) : '';
    const hasExtToken = /\{ext\}/i.test(pattern);

    let newName = pattern
      .replace(/\{n(?::(\d+))?\}/g, (_match, pad) =>
        pad ? String(counter).padStart(Number(pad), '0') : String(counter)
      )
      .replace(/\{name\}/g, () => nameWithoutExt)
      .replace(/\{ext\}/gi, () => extension);

    if (!hasExtToken && !pattern.includes('.') && extension) {
      newName += '.' + extension;
    }
    return newName.trim();
  }

  computeBatchRenamePlan() {
    const files = Array.from(this.selectedFiles)
      .map(id => this.findFileById(id))
      .filter(Boolean);
    const mode = this.batchRenameMode || 'pattern';
    const pattern = document.getElementById('batchRenamePatternInput')?.value || '';
    const findTerm = document.getElementById('batchRenameFindInput')?.value || '';
    const replaceTerm = document.getElementById('batchRenameReplaceInput')?.value || '';
    const caseInsensitive = Boolean(document.getElementById('batchRenameCaseInsensitive')?.checked);
    const prefix = document.getElementById('batchRenamePrefixInput')?.value || '';
    const suffix = document.getElementById('batchRenameSuffixInput')?.value || '';

    const usedNames = new Map();
    const entries = files.map((file, idx) => {
      const originalName = file.name;
      const dot = originalName.lastIndexOf('.');
      const stem = dot > 0 ? originalName.slice(0, dot) : originalName;
      const extWithDot = dot > 0 ? originalName.slice(dot) : '';
      let nextName = originalName;

      if (mode === 'pattern') {
        nextName = pattern.trim()
          ? this.applyBatchRenamePatternToName(originalName, pattern.trim(), idx + 1)
          : originalName;
      } else if (mode === 'replace') {
        if (findTerm) {
          const regex = new RegExp(ProjectUtils.escapeRegExp(findTerm), caseInsensitive ? 'gi' : 'g');
          nextName = originalName.replace(regex, () => replaceTerm).trim();
        }
      } else if (mode === 'affix') {
        nextName = `${prefix}${stem}${suffix}${extWithDot}`.trim();
      }

      const invalidChars =
        !nextName ||
        nextName === '.' ||
        nextName === '..' ||
        /[\\/]/.test(nextName) ||
        [...nextName].some(char => char.charCodeAt(0) < 32);
      const key = `${(file.folder || []).join('/')}/${nextName.toLowerCase()}`;
      usedNames.set(key, (usedNames.get(key) || 0) + 1);
      return { file, originalName, nextName, key, invalid: invalidChars };
    });

    for (const entry of entries) {
      if (usedNames.get(entry.key) > 1) {
        entry.invalid = true;
        entry.duplicate = true;
      }
    }
    return entries;
  }

  updateBatchRenamePreview() {
    const preview = document.getElementById('batchRenamePreview');
    const confirmBtn = document.getElementById('confirmBatchRenameBtn');
    if (!preview) return;
    const plan = this.computeBatchRenamePlan();
    const hasInvalid = plan.some(entry => entry.invalid);
    const hasChange = plan.some(entry => entry.nextName !== entry.originalName);

    preview.innerHTML = plan
      .map(entry => {
        const changed = entry.nextName !== entry.originalName;
        const cls = entry.invalid ? 'invalid' : changed ? 'changed' : '';
        const suffix = entry.duplicate ? ' (duplicate)' : entry.invalid ? ' (invalid)' : '';
        return `<div class="batch-rename-row">
          <span class="rename-old" title="${ProjectUtils.escapeHtml(entry.originalName)}">${ProjectUtils.escapeHtml(entry.originalName)}</span>
          <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
          <span class="rename-new ${cls}" title="${ProjectUtils.escapeHtml(entry.nextName)}">${ProjectUtils.escapeHtml(entry.nextName || '—')}${suffix}</span>
        </div>`;
      })
      .join('');

    if (confirmBtn) confirmBtn.disabled = hasInvalid || !hasChange;
  }

  async confirmBatchRenameFromModal() {
    if (!this.currentProject) return;
    const plan = this.computeBatchRenamePlan();
    if (!plan.length || plan.some(entry => entry.invalid)) {
      this.showNotification('Fix invalid or duplicate file names before applying', 'warning');
      return;
    }
    const changed = plan.filter(entry => entry.nextName !== entry.originalName);
    if (!changed.length) {
      this.closeModal('batchRenameModal');
      return;
    }

    const renameOnDisk = Boolean(document.getElementById('batchRenameOnDiskCheckbox')?.checked);
    const changedSet = new Set(changed.map(entry => entry.file));
    let renamedCount = 0;
    const failures = [];

    for (const { file, nextName } of changed) {
      const canRenameOnDisk =
        renameOnDisk &&
        typeof window.electronAPI?.renameFileInProject === 'function' &&
        this.isFileEligibleForDiskMutation(file, changedSet, this.currentProject);

      if (canRenameOnDisk) {
        const absPath = this.getFileAbsolutePath(file, this.currentProject);
        try {
          const res = await window.electronAPI.renameFileInProject(absPath, nextName);
          if (!res?.success || !res.newPath) {
            failures.push({ file, error: res?.error || 'Could not rename file on disk' });
            continue;
          }
          this.applyRenamedDiskPath(file, res.newPath, nextName);
          renamedCount++;
        } catch (error) {
          failures.push({ file, error: error.message });
        }
      } else {
        file.name = nextName;
        file.modified = new Date().toISOString();
        renamedCount++;
      }
    }

    this.closeModal('batchRenameModal');
    if (renamedCount > 0) {
      await this.persistProjectEdit(`Batch renamed ${renamedCount} files`);
    }
    if (failures.length > 0) {
      this.showNotification(`Failed to rename ${failures.length} file(s): ${failures[0].error}`, 'warning');
    }
  }

  batchRenameFiles(pattern) {
    let renamedCount = 0;
    let counter = 1;

    Array.from(this.selectedFiles).forEach(fileId => {
      const file = this.findFileById(fileId);
      if (file) {
        file.name = this.applyBatchRenamePatternToName(file.name, pattern, counter);
        file.modified = new Date().toISOString();
        renamedCount++;
        counter++;
      }
    });

    if (renamedCount > 0) {
      return this.persistProjectEdit(`Batch renamed ${renamedCount} files`);
    }
  }

  async showBatchMoveDialog() {
    if (!this.currentProject || this.selectedFiles.size === 0) {
      this.showNotification('Please select files to move', 'warning');
      return;
    }

    const modal = document.getElementById('batchMoveModal');
    if (!modal) {
      if (!this.currentProject.folders || this.currentProject.folders.length === 0) {
        this.showNotification('No folders available. Create folders first.', 'warning');
        return;
      }
      const folderOptions = this.currentProject.folders
        .map(folder => `${this.getFolderDisplayName(folder)} (${folder.path.join('/')})`)
        .join('\n');
      const choice = await this.requestText(
        `Batch Move ${this.selectedFiles.size} files\n\n` +
          `Available folders:\n${folderOptions}\n\n` +
          'Enter the target folder path shown in parentheses:'
      );
      if (choice && choice.trim()) {
        return this.batchMoveFiles(choice.trim());
      }
      return;
    }

    const summary = document.getElementById('batchMoveSummary');
    if (summary) {
      summary.textContent =
        window.i18nManager?.copy?.('Choose a destination folder for {{count}} selected file(s):', {
          count: this.selectedFiles.size,
        }) ?? `Choose a destination folder for ${this.selectedFiles.size} selected file(s):`;
    }

    this.batchMoveTargetPath = this.currentPath.slice();
    const searchInput = document.getElementById('batchMoveFolderSearch');
    if (searchInput) searchInput.value = '';
    const newFolderInput = document.getElementById('batchMoveNewFolderName');
    if (newFolderInput) newFolderInput.value = '';

    this.renderBatchMoveFolderList();
    this.showModal('batchMoveModal');
    setTimeout(() => searchInput?.focus(), 50);
  }

  renderBatchMoveFolderList() {
    const list = document.getElementById('batchMoveFolderList');
    if (!list || !this.currentProject) return;
    const query = (document.getElementById('batchMoveFolderSearch')?.value || '').trim().toLowerCase();
    const rootCount = this.currentProject.files.filter(f => !f.folder || f.folder.length === 0).length;
    const rootLabel =
      window.i18nManager?.copy?.('{{name}} (Root)', { name: this.currentProject.name }) ??
      `${this.currentProject.name} (Root)`;
    const entries = [
      {
        name: rootLabel,
        rawName: this.currentProject.name,
        path: [],
        depth: 0,
        iconHtml: '<i class="fa-solid fa-layer-group" aria-hidden="true"></i>',
        count: rootCount,
      },
      ...(this.currentProject.folders || [])
        .filter(folder => Array.isArray(folder?.path) && folder.path.length > 0)
        .slice()
        .sort((a, b) => a.path.join('/').localeCompare(b.path.join('/')))
        .map(folder => ({
          name: this.getFolderDisplayName(folder),
          rawName: folder.name || '',
          path: folder.path,
          depth: folder.path.length,
          iconHtml: this.renderFolderIcon(folder, false),
          count: this.getFolderFileCount(folder.path),
        })),
    ].filter(
      entry =>
        !query ||
        entry.name.toLowerCase().includes(query) ||
        entry.rawName.toLowerCase().includes(query) ||
        entry.path.join('/').toLowerCase().includes(query)
    );

    list.innerHTML = entries
      .map(entry => {
        const isSelected =
          Array.isArray(this.batchMoveTargetPath) && this.arraysEqual(this.batchMoveTargetPath, entry.path);
        const pathJson = ProjectUtils.escapeHtml(JSON.stringify(entry.path));
        const pathLabel = entry.path.length ? `/${entry.path.join('/')}` : '/';
        return `<button type="button" class="folder-picker-item ${isSelected ? 'selected' : ''}" role="option" aria-selected="${isSelected}"
                  style="padding-left: ${10 + entry.depth * 16}px"
                  onclick="projectManagerWindow.selectBatchMoveFolder(${pathJson})">
          ${entry.iconHtml}
          <span class="file-name">${ProjectUtils.escapeHtml(entry.name)}</span>
          <span class="folder-picker-path">${ProjectUtils.escapeHtml(pathLabel)}</span>
          <span class="folder-picker-count">${entry.count}</span>
        </button>`;
      })
      .join('');
  }

  selectBatchMoveFolder(folderPath) {
    this.batchMoveTargetPath = Array.isArray(folderPath) ? folderPath.slice() : [];
    this.renderBatchMoveFolderList();
  }

  async createFolderInMoveModal() {
    const input = document.getElementById('batchMoveNewFolderName');
    const name = input?.value?.trim();
    if (!name || !this.currentProject) return;
    if (!this.validFolderName(name)) return;
    const parent = Array.isArray(this.batchMoveTargetPath) ? this.batchMoveTargetPath.slice() : [];
    const created = await this.createProjectFolder(parent, name, '📁', '');
    if (created) {
      if (input) input.value = '';
      this.batchMoveTargetPath = [...parent, name.toLowerCase()];
      this.renderBatchMoveFolderList();
    }
  }

  async confirmBatchMoveFromModal() {
    if (!this.currentProject || !Array.isArray(this.batchMoveTargetPath)) return;
    const targetPath = this.batchMoveTargetPath.slice();
    const files = Array.from(this.selectedFiles)
      .map(id => this.findFileById(id))
      .filter(Boolean);
    this.closeModal('batchMoveModal');
    if (!files.length) return false;
    return this.moveFilesToFolder(files, targetPath, { project: this.currentProject });
  }

  batchMoveFiles(targetFolderName) {
    if (targetFolderName === '/' || targetFolderName === '') {
      return this.moveSelectedFiles({ name: '/', path: [] });
    }
    const matches = this.currentProject.folders.filter(f => f.name === targetFolderName);
    const targetFolder =
      this.currentProject.folders.find(f => f.path.join('/') === targetFolderName.toLowerCase()) ||
      (matches.length === 1 && matches[0]);
    if (!targetFolder) {
      this.showNotification('Target folder not found', 'error');
      return;
    }

    return this.moveSelectedFiles(targetFolder);
  }

  async moveSelectedFiles(targetFolder) {
    if (!this.currentProject || !targetFolder || !Array.isArray(targetFolder.path)) return false;
    const files = Array.from(this.selectedFiles)
      .map(id => this.findFileById(id))
      .filter(Boolean);
    if (!files.length) return false;
    return this.moveFilesToFolder(files, targetFolder.path.slice(), {
      project: this.currentProject,
      treatAlreadyInFolderAsSuccess: true,
    });
  }

  isFileEligibleForDiskMutation(file, excludedFiles = new Set([file]), project = this.currentProject) {
    if (!file || !project) return false;
    const absPath = this.getFileAbsolutePath(file, project);
    return (
      file.locationKind !== 'external' &&
      Boolean(absPath) &&
      this.isPathInsideProjectDir(absPath, project) &&
      !this.isFilePathSharedOutsideSet(absPath, excludedFiles, project)
    );
  }

  applyRenamedDiskPath(file, newAbsPath, newName) {
    const project = this.currentProject;
    const wasAbsolute =
      typeof file.path === 'string' && (file.path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(file.path));
    if (wasAbsolute) {
      file.path = newAbsPath;
    } else if (project?.dataFolderPath) {
      const normRoot = String(project.dataFolderPath).replace(/\\/g, '/').replace(/\/+$/, '') + '/';
      const normNew = String(newAbsPath).replace(/\\/g, '/');
      file.path = normNew.startsWith(normRoot) ? normNew.slice(normRoot.length) : newAbsPath;
    } else {
      file.path = newAbsPath;
    }
    if (file.absolutePath) file.absolutePath = newAbsPath;
    file.name = newName;
    file.modified = new Date().toISOString();
  }

  showDeleteFilesModal(fileIds) {
    if (!this.currentProject) return;
    const files = fileIds.map(id => this.findFileById(id)).filter(Boolean);
    if (!files.length) return;

    this.pendingDeleteFileIds = files.map(f => f.id);
    const fileSet = new Set(files);
    const totalSize = files.reduce((sum, f) => sum + (Number(f.size) || 0), 0);
    const hasTrashApi = typeof window.electronAPI?.trashPhysicalFile === 'function';
    const hasDeleteApi = typeof window.electronAPI?.deletePhysicalFile === 'function';
    const diskEligible =
      hasTrashApi || hasDeleteApi
        ? files.filter(file => this.isFileEligibleForDiskMutation(file, fileSet, this.currentProject))
        : [];

    const title = document.getElementById('deleteFilesModalTitle');
    if (title) {
      title.textContent =
        files.length === 1
          ? (window.i18nManager?.copy?.('Delete File') ?? 'Delete File')
          : (window.i18nManager?.copy?.('Delete {{count}} Files', { count: files.length }) ??
            `Delete ${files.length} Files`);
    }
    const summary = document.getElementById('deleteFilesModalSummary');
    if (summary) {
      const sizeText = this.formatFileSize(totalSize);
      summary.textContent =
        window.i18nManager?.copy?.('{{count}} file(s) selected ({{size}} total).', {
          count: files.length,
          size: sizeText,
        }) ?? `${files.length} file(s) selected (${sizeText} total).`;
    }

    const list = document.getElementById('deleteFilesPreviewList');
    if (list) {
      const maxShown = 25;
      const rows = files.slice(0, maxShown).map(file => {
        const eligible = diskEligible.includes(file);
        const missing = file.fileExists === false;
        const badgeClass = missing ? 'missing' : eligible ? 'internal' : '';
        const badgeText = missing
          ? (window.i18nManager?.copy?.('Missing') ?? 'Missing')
          : eligible
            ? (window.i18nManager?.copy?.('Project file') ?? 'Project file')
            : (window.i18nManager?.copy?.('Reference') ?? 'Reference');
        return `<div class="delete-file-row">
          ${this.fileBadge(file)}
          <span class="file-name" title="${ProjectUtils.escapeHtml(file.name)}">${ProjectUtils.escapeHtml(file.name)}</span>
          <span class="file-origin-badge ${badgeClass}">${ProjectUtils.escapeHtml(badgeText)}</span>
          <span class="file-size">${this.formatFileSize(file.size || 0)}</span>
        </div>`;
      });
      if (files.length > maxShown) {
        const moreText =
          window.i18nManager?.copy?.('...and {{count}} more file(s)', { count: files.length - maxShown }) ??
          `...and ${files.length - maxShown} more file(s)`;
        rows.push(
          `<div class="delete-file-row"><span class="file-size">${ProjectUtils.escapeHtml(moreText)}</span></div>`
        );
      }
      list.innerHTML = rows.join('');
    }

    const diskGroup = document.getElementById('deleteFilesDiskOptionGroup');
    const diskTitle = document.getElementById('deleteFilesDiskOptionTitle');
    const diskHint = document.getElementById('deleteFilesDiskOptionHint');
    if (diskGroup) {
      diskGroup.hidden = diskEligible.length === 0;
      const catalogRadio = diskGroup.querySelector('input[value="catalog"]');
      if (catalogRadio) catalogRadio.checked = true;
    }
    if (diskTitle) {
      diskTitle.textContent = hasTrashApi
        ? (window.i18nManager?.copy?.('Remove from project and move eligible files to Trash') ??
          'Remove from project and move eligible files to Trash')
        : (window.i18nManager?.copy?.('Remove from project and permanently delete eligible files from disk') ??
          'Remove from project and permanently delete eligible files from disk');
    }
    if (diskHint) {
      const refOnlyCount = files.length - diskEligible.length;
      diskHint.textContent =
        refOnlyCount > 0
          ? (window.i18nManager?.copy?.(
              '{{diskCount}} project-owned file(s) will be removed from disk; {{refCount}} external/shared reference(s) will stay on disk.',
              { diskCount: diskEligible.length, refCount: refOnlyCount }
            ) ??
            `${diskEligible.length} project-owned file(s) will be removed from disk; ${refOnlyCount} external/shared reference(s) will stay on disk.`)
          : (window.i18nManager?.copy?.('{{diskCount}} project-owned file(s) will be removed from disk.', {
              diskCount: diskEligible.length,
            }) ?? `${diskEligible.length} project-owned file(s) will be removed from disk.`);
    }

    this.showModal('deleteFilesModal');
  }

  async confirmDeleteFilesFromModal() {
    const project = this.currentProject;
    const ids = (this.pendingDeleteFileIds || []).slice();
    this.pendingDeleteFileIds = [];
    const mode = document.querySelector('#deleteFilesModal input[name="deleteFilesMode"]:checked')?.value || 'catalog';
    this.closeModal('deleteFilesModal');

    if (!project || !ids.length) return false;
    const files = ids.map(id => project.files.find(f => f.id === id)).filter(Boolean);
    if (!files.length) return false;

    const deleteFromDisk = mode === 'disk';
    const fileSet = new Set(files);
    const removedSet = new Set();
    let diskRemovedCount = 0;
    const failures = [];

    for (const file of files) {
      const canDeleteOnDisk = deleteFromDisk && this.isFileEligibleForDiskMutation(file, fileSet, project);
      if (canDeleteOnDisk) {
        const absPath = this.getFileAbsolutePath(file, project);
        try {
          const remover = window.electronAPI?.trashPhysicalFile || window.electronAPI?.deletePhysicalFile;
          if (!remover) throw new Error('Disk deletion API unavailable');
          const res = await remover(absPath);
          if (!res?.success) {
            failures.push({ file, error: res?.error || 'Could not remove file on disk' });
            continue;
          }
          diskRemovedCount++;
          removedSet.add(file);
        } catch (error) {
          failures.push({ file, error: error.message });
        }
      } else {
        removedSet.add(file);
      }
    }

    if (!removedSet.size) {
      const reason = failures[0]?.error ? `: ${failures[0].error}` : '';
      this.showNotification(`Failed to delete file(s)${reason}`, 'error');
      return false;
    }

    project.files = project.files.filter(entry => !removedSet.has(entry));
    if (this.currentProject === project) {
      for (const file of removedSet) this.selectedFiles.delete(file.id);
      if (this.lastSelectedFileId && !this.selectedFiles.has(this.lastSelectedFileId)) {
        this.lastSelectedFileId = null;
      }
    }

    const message =
      diskRemovedCount > 0
        ? (window.i18nManager?.copy?.('Deleted {{count}} file(s) ({{disk}} moved to Trash/disk)', {
            count: removedSet.size,
            disk: diskRemovedCount,
          }) ?? `Deleted ${removedSet.size} file(s) (${diskRemovedCount} moved to Trash/disk)`)
        : (window.i18nManager?.copy?.('Removed {{count}} file(s) from project', { count: removedSet.size }) ??
          `Removed ${removedSet.size} file(s) from project`);

    const saved = await this.persistProjectEdit(message, project);
    this.updateSelectionToolbar();
    this.syncMenuState();
    if (failures.length > 0) {
      this.showNotification(`Failed to delete ${failures.length} file(s): ${failures[0].error}`, 'warning');
    }
    return saved;
  }

  async batchDeleteFiles(deadline = Infinity) {
    if (!this.currentProject || this.selectedFiles.size === 0) {
      this.showNotification('Please select files to delete', 'warning');
      return;
    }

    const project = this.currentProject;
    const snapshot = JSON.stringify([project.files, [...this.selectedFiles]]);
    const confirm = await window.NotificationService.confirmAction(
      `Remove ${this.selectedFiles.size} selected file references from this project? Files remain on disk.`,
      { deadline }
    );
    if (this.currentProject !== project || JSON.stringify([project.files, [...this.selectedFiles]]) !== snapshot) {
      return;
    }

    if (confirm && Date.now() < deadline) {
      const before = this.currentProject.files.length;
      this.currentProject.files = this.currentProject.files.filter(file => !this.selectedFiles.has(file.id));
      const deletedCount = before - this.currentProject.files.length;
      this.selectedFiles.clear();
      this.lastSelectedFileId = null;

      if (deletedCount > 0) {
        const saved = await this.persistProjectEdit(`Removed ${deletedCount} files from project`);
        this.updateSelectionToolbar();
        this.syncMenuState();
        return saved;
      }
    }
  }

  async openFileWithSystemApp(fileId) {
    const file = this.findFileById(fileId);
    if (!file) {
      this.showNotification('File not found', 'error');
      return;
    }

    const filePath = this.getFileAbsolutePath(file);
    if (!filePath) {
      this.showNotification('File path not available', 'error');
      return;
    }

    if (!window.electronAPI || !window.electronAPI.openFileInExternalEditor) {
      this.showNotification('System app opening not available in browser mode', 'warning');
      return;
    }

    try {
      const result = await window.electronAPI.openFileInExternalEditor(filePath);
      if (result && result.success) {
        this.showNotification(`Opened "${file.name}" with system default app`, 'info');
      } else {
        this.showNotification(`Failed to open with system app: ${(result && result.error) || 'unknown error'}`, 'error');
      }
    } catch (error) {
      console.error('Error opening file with system app:', error);
      this.showNotification('Failed to open file with system app', 'error');
    }
  }

  async openInExternalEditor() {
    if (this.selectedFiles.size === 0) {
      this.showNotification('Please select a file to open', 'warning');
      return;
    }

    const ids = Array.from(this.selectedFiles);
    for (const id of ids) {
      await this.openFileWithSystemApp(id);
    }
  }

  async openInGenomeViewer() {
    if (this.selectedFiles.size === 0) {
      this.showNotification('Please select a file to open in Genome Viewer', 'warning');
      return;
    }

    const fileId = Array.from(this.selectedFiles)[0];
    await this.openFileInMainWindow(fileId);
  }

  openProjectInExplorer() {
    if (!this.currentProject) {
      this.showNotification('No project selected', 'warning');
      return;
    }

    const folderPath = this.currentProject.dataFolderPath || this.currentProject.location;

    if (folderPath && window.electronAPI && window.electronAPI.openFolderInExplorer) {
      window.electronAPI.openFolderInExplorer(folderPath);
      this.showNotification('Opening project folder in file explorer', 'info');
    } else {
      this.showNotification('File explorer not available or project path not set', 'warning');
    }
  }

  showPreferences(asText = false) {
    const preferences = `
⚙️ Project Manager Preferences

Current Settings:
• View Mode: ${this.viewMode || 'grid'}
• Sort By: ${this.sortBy || 'name'}
• Show Hidden Files: ${this.showHiddenFiles ? 'Yes' : 'No'}
• Show File Extensions: ${this.showFileExtensions ? 'Yes' : 'No'}
• Auto-save: ${this.autoSave ? 'Enabled' : 'Disabled'}

Default Locations:
• Projects Directory: ${this.defaultProjectLocation || 'Not set'}
• Data Directory: ${this.currentProject?.dataFolderPath || 'Not set'}

Note: Full preferences dialog coming soon!
        `.trim();

    if (asText) return preferences;
    alert(preferences);
  }

  // ==================== HELP MENU METHODS ====================

  showHelp(asText = false) {
    const helpContent = `
📖 Project Manager Help

🎯 Quick Start:
1. Create a new project or open an existing one
2. Import files using drag & drop or File menu
3. Organize files into folders
4. Save your project regularly

⌨️ Essential Shortcuts:
• Ctrl+N - New Project
• Ctrl+O - Open Project
• Ctrl+S - Save Project
• Ctrl+I - Import Files
• Ctrl+F - Find Files
• F5 - Refresh
• F8 - Toggle Sidebar
• Del - Delete Selected

🔧 Features:
• File Management - Add, organize, and track files
• Project Organization - Folders and metadata
• Batch Operations - Rename, move, delete multiple files
• Export/Import - Backup and share projects
• File Validation - Check integrity and find duplicates

💡 Tips:
• Right-click for context menus
• Use Ctrl+Click for multiple selection
• Drag & drop files onto the workspace to import them
• Export projects regularly for backup

For more help, visit the User Guide or report issues.
        `.trim();

    if (asText) return helpContent;
    alert(helpContent);
  }

  /**
   * Open the documentation (F1) — maps to the built-in user guide
   */
  showDocumentation() {
    this.showUserGuide();
  }

  /**
   * List the keyboard shortcuts that are actually implemented
   */
  showKeyboardShortcuts(asText = false) {
    const shortcuts = `
⌨️ Keyboard Shortcuts

File Operations:
• Ctrl/Cmd+N — New Project
• Ctrl/Cmd+O — Open Project...
• Ctrl/Cmd+S — Save Project
• Ctrl/Cmd+Shift+S — Save Project As...
• Ctrl/Cmd+I — Import Files...
• Ctrl/Cmd+Shift+N — Create Folder
• Ctrl/Cmd+Shift+W — Close Project

Editing & Search:
• Ctrl/Cmd+Z / Shift+Z — Undo / Redo
• Ctrl/Cmd+X / C / V — Cut / Copy / Paste
• Ctrl/Cmd+A — Select All Files
• Ctrl/Cmd+F — Find Files...
• Cmd+Alt+F (macOS) / Ctrl+H — Find and Replace...
• Delete — Delete Selected Files
• Escape — Close Dialogs / Context Menus

View & Layout:
• F5 — Refresh Projects
• Ctrl/Cmd+1 / 2 / 3 / 4 — Grid / List / Details / Gallery View
• F8 — Toggle Sidebar
• F9 — Toggle Details Panel
• Ctrl/Cmd+Plus / - / 0 — Zoom In / Zoom Out / Actual Size

Tools & Window:
• Ctrl/Cmd+Shift+P — Project Properties
• Ctrl/Cmd+Shift+D — Bulk Download Manager
• Ctrl/Cmd+Alt+B — Download BLAST+ Tools
• Ctrl/Cmd+W — Close Window
• F1 — Project Manager Help
        `.trim();

    if (asText) return shortcuts;
    alert(shortcuts);
  }

  showUserGuide(asText = false) {
    const userGuide = `
📚 Project Manager User Guide

🚀 Getting Started:
1. PROJECT CREATION
   • File → New Project (Ctrl+N)
   • Choose project location and name
   • Project automatically creates standard folders

2. ADDING FILES
   • File → Import Files (Ctrl+I)
   • Drag & drop files directly
   • Files are automatically organized by type

3. PROJECT ORGANIZATION
   • Create custom folders (Project → Create Folder)
   • Move files with Edit → Cut/Paste or Batch Move
   • Use auto-organize features

📁 File Management:
• VIEW MODES: Grid, List, Details
• SORTING: Name, Date, Size, Type
• SEARCH: Find files by name (Ctrl+F)
• SELECTION: Single click, Ctrl+click, Select All (Ctrl+A)

🔧 Advanced Features:
• BATCH OPERATIONS: Rename, move, delete multiple files
• FILE VALIDATION: Check integrity and find duplicates
• PROJECT BACKUP: Export and import projects

⚙️ Project Settings:
• Project Properties: View metadata and statistics
• Preferences: Customize interface and behavior
• Auto-organize: Automatically sort files by type

🎯 Best Practices:
• Save projects regularly
• Use descriptive project names
• Organize files into logical folders
• Export backups before major changes
• Validate files periodically

For technical support, use Help → Report Issue
        `.trim();

    if (asText) return userGuide;
    alert(userGuide);
  }

  showFileFormatsInfo(asText = false) {
    const formats = `
📋 Supported File Formats

🧬 GENOME FILES:
• FASTA (.fasta, .fa, .fas) - Sequence data
• GenBank (.gb, .gbk, .gbff) - Annotated sequences
• EMBL (.embl) - European sequence format

📋 ANNOTATION FILES:
• GFF (.gff, .gff3) - Gene feature format
• GTF (.gtf) - Gene transfer format
• BED (.bed) - Browser extensible data
• PSL (.psl) - Pattern space layout

🔄 VARIANT FILES:
• VCF (.vcf) - Variant call format
• MAF (.maf) - Mutation annotation format

📊 READ/ALIGNMENT FILES:
• BAM (.bam) - Binary alignment map
• SAM (.sam) - Sequence alignment map
• FASTQ (.fastq, .fq) - Sequence with quality

📈 VISUALIZATION FILES:
• WIG (.wig) - Wiggle format
• BigWig (.bw, .bigwig) - Binary wiggle
• BedGraph (.bedgraph, .bdg, optionally .gz) - Quantitative intervals

📄 OTHER FORMATS:
• TSV (.tsv) - Tab-separated values
• CSV (.csv) - Comma-separated values
• TXT (.txt) - Plain text files
• JSON (.json) - Structured data

🔧 Conversion Support:
• FASTA ↔ GenBank
• GFF ↔ BED
• VCF → BED
• Custom conversions available

For format-specific help, consult the documentation.
        `.trim();

    if (asText) return formats;
    alert(formats);
  }

  showBestPractices(asText = false) {
    const practices = `
🌟 Project Manager Best Practices

📁 PROJECT ORGANIZATION:
• Use descriptive project names
• Create projects for each research topic
• Organize files into logical folders (Genomes, Annotations, etc.)
• Keep related files together

💾 DATA MANAGEMENT:
• Save projects frequently (Ctrl+S)
• Create backups before major changes
• Use version control for important projects
• Export archives for long-term storage

📋 FILE NAMING:
• Use consistent naming conventions
• Avoid spaces and special characters
• Include version numbers or dates
• Use descriptive, searchable names

🔍 QUALITY CONTROL:
• Validate files regularly (Tools → Validate Files)
• Check for duplicates periodically
• Verify file integrity before analysis
• Document file sources and processing

⚡ EFFICIENCY TIPS:
• Use batch operations for multiple files
• Set up auto-organization rules
• Utilize keyboard shortcuts
• Keep projects under 1000 files for performance

🔒 SECURITY & BACKUP:
• Export projects regularly
• Store backups in multiple locations
• Use meaningful project descriptions
• Document data provenance

🚀 COLLABORATION:
• Export projects for sharing
• Use standardized folder structures
• Include README files with descriptions
• Maintain consistent metadata

⚠️ TROUBLESHOOTING:
• Refresh project if files don't appear
• Check file permissions if imports fail
• Validate project integrity after crashes
• Report bugs with detailed information

Following these practices ensures reliable, efficient project management.
        `.trim();

    if (asText) return practices;
    alert(practices);
  }

  async sendFeedback(message) {
    const feedback =
      message ??
      (await this.requestText(
        'Send Feedback\n\n' +
          'Please share your thoughts, suggestions, or feature requests:\n' +
          '(This will prepare an email for you to send)'
      ));

    if (feedback && feedback.trim()) {
      const subject = 'Project Manager Feedback';
      const body = `
Project Manager Feedback:

${feedback.trim()}

---
System Information:
• User Agent: ${navigator.userAgent}
• Current Project: ${this.currentProject ? this.currentProject.name : 'None'}
• Projects Count: ${this.projects.size}
• Timestamp: ${new Date().toISOString()}
            `.trim();

      if (message) return { to: 'support@codexomics.com', subject, body };
      const mailtoLink = `mailto:support@codexomics.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

      // Try to open email client
      const a = document.createElement('a');
      a.href = mailtoLink;
      a.click();

      this.showNotification('Feedback email prepared - please send when ready', 'info');
    }
  }

  // ==================== ADDITIONAL MENU METHODS ====================

  /**
   * Load project from file (for menu system)
   */
  async loadProjectFromFile(filePath, { automated = false, newWindow = false } = {}) {
    if (!filePath) {
      this.showNotification('No file path provided', 'error');
      return;
    }

    try {
      if (window.electronAPI && window.electronAPI.loadProjectFile) {
        const result = await window.electronAPI.loadProjectFile(filePath);

        if (result.success) {
          // Parse the project file content
          let project;
          const content = result.content;
          // The IPC result may omit fileName — fall back to the path itself
          const fileName = result.fileName || ProjectUtils.getBaseName(filePath);

          // Unified format detection (file name + content based, case-insensitive)
          const format = ProjectUtils.detectProjectFormat(fileName, content);
          if (format === 'xml') {
            if (!this.xmlHandler) {
              this.xmlHandler = new ProjectXMLHandler();
            }
            project = this.xmlHandler.xmlToProject(content);
          } else {
            // JSON format (backward compatible)
            project = JSON.parse(content);
            this.validateImportedHistory(project);
          }

          // Validate project data
          if (
            !project ||
            !project.id ||
            !project.name ||
            (automated && (typeof project.id !== 'string' || typeof project.name !== 'string'))
          ) {
            throw new Error('Invalid project data structure');
          }

          // Normalize containers/metadata so legacy files cannot crash the UI
          ProjectUtils.normalizeProject(project);

          if (automated && newWindow) {
            const opened = await window.electronAPI.openProjectInNewProcess(filePath);
            if (!opened.success) throw new Error(opened.error || 'Could not start a new window');
            return { requested: true, newWindow: true };
          }
          if (this.projects.get(project.id)?.hasUnsavedChanges) {
            throw new Error('Save the pending changes to this project before reopening it');
          }
          if (!automated && this.currentProject && this.currentProject.name) {
            if (window.electronAPI.showProjectOpenDialog) {
              const dialogResult = await window.electronAPI.showProjectOpenDialog(project.name);

              if (!dialogResult.success) {
                throw new Error('Failed to show project open dialog');
              }

              // Handle user's choice
              switch (dialogResult.choice) {
                case 0: // Open in Current Window
                  break;

                case 1: // Open in New Window
                  if (window.electronAPI.openProjectInNewProcess) {
                    const newProcessResult = await window.electronAPI.openProjectInNewProcess(filePath);
                    if (newProcessResult.success) {
                      this.showNotification(`Opening "${project.name}" in new window...`, 'success');
                    } else {
                      throw new Error('Failed to open project in new window: ' + newProcessResult.error);
                    }
                  }
                  return; // Don't load in current window

                case 2: // Cancel
                default:
                  this.showNotification('Project opening cancelled', 'info');
                  return; // Don't load the project
              }
            }
          }

          // Set up project paths (separator-agnostic; the renderer cannot rely
          // on Node's path module under contextIsolation)
          project.projectFilePath = filePath;
          project.xmlFilePath = filePath;

          // New structure: Project.GAI inside the project directory
          // (name comparison is case-insensitive). Old structure:
          // <ProjectName>.prj.GAI alongside the data folder.
          const previousRoot = project.dataFolderPath;
          const projectDir = ProjectUtils.getParentPath(filePath);
          if (fileName.toLowerCase() === 'project.gai') {
            project.dataFolderPath = projectDir;
            project.location = ProjectUtils.getParentPath(projectDir);
          } else {
            project.dataFolderPath = ProjectUtils.joinPath(projectDir, project.name);
            project.location = projectDir;
          }

          ProjectUtils.relocateMembers(project, previousRoot);

          // Update project metadata
          project.xmlFileName = fileName;
          project.loadedFromFile = true;
          project.metadata.lastOpened = new Date().toISOString();
          project.isCurrentlyOpen = true;
          project.hasUnsavedChanges = false;
          project.justLoaded = true;

          // Select before awaiting persistence so a later user selection wins.
          this.projects.set(project.id, project);
          this.addToRecentProjects(project.id);
          const selected = this.selectProject(project.id, { saveRecent: false });
          const saved =
            this.persistence.backend === 'sqlite'
              ? await this.persistence.saveProjects(project, false, null, true)
              : await this.saveProjects(project);
          if (automated) {
            await selected;
            if (!saved || this.currentProject !== project) throw new Error('Could not finish opening project');
            const scanned = await this.scanAndAddNewFiles();
            return { scanned: Boolean(scanned) };
          }
          if (this.currentProject !== project) return;

          // Auto-scan the project directory after loading so the workspace
          // shows current files. The loaded object is captured so the
          // delayed scan aborts if the user switched projects meanwhile.
          setTimeout(async () => {
            if (this.currentProject !== project) {
              return; // user switched projects within the delay — do not clobber
            }
            try {
              await this.scanAndAddNewFiles();
            } catch (error) {
              console.error('Directory scan failed:', error);
              this.showNotification('Directory scan failed, but project loaded. Use manual refresh.', 'warning');
            }

            this.renderProjectTree();
            if (this.currentProject === project) {
              this.renderProjectContent();
            }
          }, 300);

          if (saved) this.showNotification(`Project "${project.name}" loaded successfully`, 'success');
        } else {
          throw new Error(result.error || 'Failed to load project file');
        }
      } else {
        this.showNotification('File loading not available in browser mode', 'warning');
      }
    } catch (error) {
      if (automated) throw error;
      console.error('Error loading project from file:', error);
      this.showNotification(`Failed to load project: ${error.message}`, 'error');
    }
  }

  /**
   * Create new project (for menu system)
   */
  async createNewProject() {
    const location = document.getElementById('projectLocation');
    if (location) location.value = '';
    await this.setDefaultProjectLocation();
    this.showModal('newProjectModal');
    document.getElementById('projectName')?.focus();
  }

  static CATALOG_DRAG_TYPE = 'application/x-codexomics-project-catalog-drag';

  clearCatalogDragExpandTimer() {
    if (this.catalogDragExpandTimer) {
      clearTimeout(this.catalogDragExpandTimer);
      this.catalogDragExpandTimer = null;
    }
    this.catalogDragExpandKey = null;
  }

  clearCatalogDropHighlight() {
    this.catalogDropHighlight?.classList.remove('catalog-drop-target');
    this.catalogDropHighlight = null;
    this.clearCatalogDragExpandTimer();
  }

  clearCatalogFileDrag() {
    this.clearCatalogDropHighlight();
    document.querySelectorAll('[data-file-id].dragging').forEach(el => el.classList.remove('dragging'));
    document.querySelectorAll('.catalog-drag-ghost').forEach(el => el.remove());
    this.catalogFileDrag = null;
  }

  isCatalogFileDrag(transfer) {
    return Array.from(transfer?.types || []).includes(ProjectManagerWindow.CATALOG_DRAG_TYPE);
  }

  startCatalogFileDrag(event, zone) {
    this.clearCatalogFileDrag();
    const source = event.target?.closest?.('[data-file-id][draggable="true"]');
    const project = this.currentProject;
    if (!event.isTrusted || !source || !zone.contains(source) || !project || !event.dataTransfer) return;
    // Only a rendered row from the currently selected project's tree or views.
    if (source.closest('#projectTree')) {
      if (source.closest('.tree-item.project')?.dataset.projectId !== project.id) return;
    } else if (!source.closest('#fileViewContainer')) return;
    if (this.projects.get(project.id) !== project) return;

    const fileId = source.dataset.fileId;
    const ids = this.selectedFiles.has(fileId) ? Array.from(this.selectedFiles) : [fileId];
    const files = [];
    const byId = new Map();
    for (const file of project.files) {
      if (!file || typeof file.id !== 'string') continue;
      byId.set(file.id, byId.has(file.id) ? null : file);
    }
    for (const id of ids) {
      const file = byId.get(id);
      if (!file || (file.folder != null && !Array.isArray(file.folder))) {
        event.preventDefault();
        return;
      }
      files.push({
        file,
        id,
        folder: [...(file.folder || [])],
        name: file.name,
        path: file.path,
        absolutePath: file.absolutePath,
        locationKind: file.locationKind,
        modified: file.modified,
      });
    }
    if (!files.length) return;
    try {
      // No file IDs, paths or payloads enter the native drag data. Only a
      // transient nonce referencing a locally captured drag session.
      const nonce = crypto.randomUUID();
      event.dataTransfer.setData(ProjectManagerWindow.CATALOG_DRAG_TYPE, nonce);
      event.dataTransfer.effectAllowed = 'move';
      this.catalogFileDrag = { project, nonce, files };

      const draggedIds = new Set(files.map(entry => entry.id));
      document.querySelectorAll('[data-file-id]').forEach(el => {
        if (draggedIds.has(el.dataset.fileId)) el.classList.add('dragging');
      });

      if (typeof event.dataTransfer.setDragImage === 'function' && document.body) {
        const ghost = document.createElement('div');
        ghost.className = 'catalog-drag-ghost';
        const label =
          files.length === 1
            ? files[0].name
            : (window.i18nManager?.copy?.('Moving {{count}} files', { count: files.length }) ??
              `Moving ${files.length} files`);
        ghost.innerHTML = `<i class="fa-solid fa-file-export" aria-hidden="true"></i><span></span>`;
        ghost.querySelector('span').textContent = label;
        document.body.appendChild(ghost);
        try {
          event.dataTransfer.setDragImage(ghost, 14, 14);
        } catch {
          // Ignore environments that disallow custom drag images
        }
        setTimeout(() => ghost.remove(), 0);
      }
    } catch {
      event.preventDefault();
      this.clearCatalogFileDrag();
    }
  }

  catalogDropDestination(event, zone) {
    const session = this.catalogFileDrag;
    if (
      !session ||
      session.project !== this.currentProject ||
      this.projects.get(session.project.id) !== session.project
    ) {
      return null;
    }
    const target = event.target;
    if (!target || !zone.contains(target)) return null;
    let row = target.closest?.('.tree-item-content');
    let encodedPath;
    if (row && row.closest('#projectTree')) {
      const item = row.parentElement;
      if (item?.closest('.tree-item.project')?.dataset.projectId !== session.project.id) return null;
      if (item.classList.contains('project')) encodedPath = '[]';
      else if (item.classList.contains('folder')) encodedPath = item.dataset.folderPath;
      else return null; // Never implicitly target the parent of a file.
    } else {
      row = target.closest?.('[data-project-folder-drop]');
      if (!row || !row.closest('#projectContent')) return null;
      encodedPath = row.dataset.projectFolderDrop;
    }

    let path;
    try {
      path = JSON.parse(encodedPath);
    } catch {
      return null;
    }
    if (!Array.isArray(path) || !path.every(segment => typeof segment === 'string')) return null;
    if (path.length === 0) return { path, row };
    // Match the actual live catalog, not a new or guessed filesystem path.
    const folders = session.project.folders.filter(
      folder => Array.isArray(folder?.path) && this.arraysEqual(folder.path, path)
    );
    return folders.length === 1 ? { path: folders[0].path.slice(), row } : null;
  }

  updateCatalogDropHighlight(event, zone) {
    event.preventDefault();
    event.stopPropagation();
    const destination = event.isTrusted ? this.catalogDropDestination(event, zone) : null;
    const prevKey = this.catalogDragExpandKey;
    const nextKey = destination?.path?.length ? destination.path.join('/') : null;
    this.catalogDropHighlight?.classList.remove('catalog-drop-target');
    this.catalogDropHighlight = null;
    if (prevKey !== nextKey) this.clearCatalogDragExpandTimer();

    event.dataTransfer.dropEffect = destination ? 'move' : 'none';
    if (destination) {
      this.catalogDropHighlight = destination.row;
      destination.row.classList.add('catalog-drop-target');

      // Auto-expand collapsed sidebar folders when hovering during a file drag
      if (
        nextKey &&
        destination.row.closest?.('#projectTree') &&
        !this.expandedFolders.has(nextKey) &&
        !this.catalogDragExpandTimer
      ) {
        this.catalogDragExpandKey = nextKey;
        this.catalogDragExpandTimer = setTimeout(() => {
          this.catalogDragExpandTimer = null;
          if (!this.catalogFileDrag) return;
          this.expandedFolders.add(nextKey);
          this.renderProjectTree();
        }, 650);
      }
    }
  }

  isPathInsideProjectDir(filePath, project = this.currentProject) {
    if (!filePath || !project?.dataFolderPath) return false;
    const normalize = value => String(value).replace(/\\/g, '/').replace(/\/+$/, '');
    const root = normalize(project.dataFolderPath);
    const target = normalize(filePath);
    if (!root || !target) return false;
    const isWin = /^[A-Za-z]:/.test(root) || /^[A-Za-z]:/.test(target);
    const a = isWin ? target.toLowerCase() : target;
    const b = isWin ? root.toLowerCase() : root;
    return a.startsWith(`${b}/`);
  }

  isFilePathSharedOutsideSet(filePath, excludedFiles, project = this.currentProject) {
    if (!filePath) return false;
    for (const other of this.projects.values()) {
      if ([other.projectFilePath, other.xmlFilePath, other.filePath].includes(filePath)) return true;
      if (
        other.files?.some(
          entry =>
            !(other === project && excludedFiles.has(entry)) && this.getFileAbsolutePath(entry, other) === filePath
        )
      ) {
        return true;
      }
    }
    return false;
  }

  async moveFilesToFolder(
    fileList,
    destinationPath,
    { project = this.currentProject, treatAlreadyInFolderAsSuccess = false } = {}
  ) {
    if (!project || !Array.isArray(destinationPath)) return false;
    const changed = fileList.filter(file => !this.arraysEqual(file.folder || [], destinationPath));
    if (!changed.length) {
      this.showNotification('Files are already in this folder.', 'info');
      return treatAlreadyInFolderAsSuccess;
    }

    const changedFileSet = new Set(changed);
    const targetFolderPath = destinationPath.join('/');
    const modified = new Date().toISOString();
    let movedCount = 0;
    let movedOnDiskCount = 0;
    let catalogOnlyCount = 0;
    const movedFiles = [];
    const failures = [];

    for (const file of changed) {
      const currentAbsPath = this.getFileAbsolutePath(file, project);
      const shouldMoveOnDisk =
        file.locationKind !== 'external' &&
        Boolean(currentAbsPath) &&
        this.isPathInsideProjectDir(currentAbsPath, project) &&
        !this.isFilePathSharedOutsideSet(currentAbsPath, changedFileSet, project) &&
        typeof window.electronAPI?.moveFileInProject === 'function';

      if (shouldMoveOnDisk) {
        let moveResult;
        try {
          moveResult = await window.electronAPI.moveFileInProject(currentAbsPath, project.id, targetFolderPath);
        } catch (error) {
          failures.push({ file, error: error.message });
          continue;
        }
        if (!moveResult?.success || !moveResult.newPath) {
          failures.push({ file, error: moveResult?.error || 'Could not move file on disk' });
          continue;
        }

        const wasAbsolute =
          typeof file.path === 'string' && (file.path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(file.path));
        if (wasAbsolute) {
          file.path = moveResult.newPath;
        } else if (moveResult.relativePath) {
          file.path = moveResult.relativePath;
        } else {
          file.path = moveResult.newPath;
        }
        if (file.absolutePath) {
          file.absolutePath = moveResult.newPath;
        }
        if (moveResult.fileName && moveResult.fileName !== file.name) {
          file.name = moveResult.fileName;
        }
        file.folder = destinationPath.slice();
        file.modified = modified;
        movedCount++;
        movedFiles.push(file);
        if (moveResult.moved !== false) {
          movedOnDiskCount++;
        } else {
          catalogOnlyCount++;
        }
      } else {
        file.folder = destinationPath.slice();
        file.modified = modified;
        movedCount++;
        movedFiles.push(file);
        catalogOnlyCount++;
      }
    }

    if (!movedCount) {
      const reason = failures[0]?.error ? ` ${failures[0].error}` : '';
      this.showNotification(`Failed to move file(s).${reason}`, 'error');
      return false;
    }

    if (destinationPath.length) this.expandedFolders.add(destinationPath.join('/'));

    // Clear moved files from selection if they moved out of the currently viewed folder
    if (project === this.currentProject && !this.arraysEqual(this.currentPath, destinationPath)) {
      for (const file of movedFiles) {
        this.selectedFiles.delete(file.id);
      }
      if (this.lastSelectedFileId && !this.selectedFiles.has(this.lastSelectedFileId)) {
        this.lastSelectedFileId = null;
      }
    }

    let message;
    if (movedOnDiskCount > 0 && catalogOnlyCount === 0) {
      message =
        window.i18nManager?.copy?.('Moved {{count}} file(s) to the target folder', {
          count: movedOnDiskCount,
        }) ?? `Moved ${movedOnDiskCount} file(s) to the target folder`;
    } else if (movedOnDiskCount > 0 && catalogOnlyCount > 0) {
      message =
        window.i18nManager?.copy?.('Moved {{moved}} file(s) on disk and updated {{catalog}} reference(s)', {
          moved: movedOnDiskCount,
          catalog: catalogOnlyCount,
        }) ?? `Moved ${movedOnDiskCount} file(s) on disk and updated ${catalogOnlyCount} reference(s)`;
    } else {
      message =
        window.i18nManager?.copy?.('Moved {{count}} file(s) in the project (disk paths unchanged)', {
          count: movedCount,
        }) ?? `Moved ${movedCount} file(s) in the project (disk paths unchanged)`;
    }

    let saved = false;
    try {
      saved = await this.persistProjectEdit(message, project);
    } catch {
      // The local edits stay available, as with other unsaved catalog edits.
    }
    this.updateSelectionToolbar();
    this.syncMenuState();
    if (failures.length > 0) {
      this.showNotification(`Failed to move ${failures.length} file(s): ${failures[0].error}`, 'warning');
    }
    if (!saved) this.showNotification('Move is unsaved. Use Save to retry.', 'warning');
    return saved;
  }

  async finishCatalogFileDrag(event, zone) {
    event.preventDefault();
    event.stopPropagation();
    const session = this.catalogFileDrag;
    const destination = event.isTrusted ? this.catalogDropDestination(event, zone) : null;
    let nonce = null;
    try {
      nonce = event.dataTransfer?.getData(ProjectManagerWindow.CATALOG_DRAG_TYPE);
    } catch {
      // Unreadable transfer data cannot authorize a move.
    }
    this.clearCatalogFileDrag();
    if (!session || !destination || nonce !== session.nonce || event.dataTransfer?.files?.length) return false;

    // All captured records must still refer to the same live objects in
    // the same source folders. Do not partially move a stale multiselection.
    const byId = new Map();
    for (const file of session.project.files) {
      if (!file || typeof file.id !== 'string') continue;
      byId.set(file.id, byId.has(file.id) ? null : file);
    }
    if (
      session.files.some(
        ({ file, id, folder, name, path, absolutePath, locationKind, modified }) =>
          byId.get(id) !== file ||
          (file.folder != null && !Array.isArray(file.folder)) ||
          !this.arraysEqual(file.folder || [], folder) ||
          file.name !== name ||
          file.path !== path ||
          file.absolutePath !== absolutePath ||
          file.locationKind !== locationKind ||
          file.modified !== modified
      )
    ) {
      this.showNotification('Files changed while dragging; no files moved.', 'warning');
      return false;
    }

    return this.moveFilesToFolder(
      session.files.map(entry => entry.file),
      destination.path,
      { project: session.project }
    );
  }

  /**
   * Drag & drop file import. Dropped File objects no longer carry a path
   * (Electron >= 32), so paths are resolved through webUtils in the preload.
   * The resolved files flow through the same staging + Add Files modal as
   * the file-picker path.
   */
  setupDragAndDrop() {
    const dropZone = document.querySelector('.main-container') || document.body;

    dropZone.addEventListener('dragstart', e => this.startCatalogFileDrag(e, dropZone));
    dropZone.addEventListener('dragend', () => this.clearCatalogFileDrag());
    dropZone.addEventListener('dragleave', e => {
      if (!this.catalogDropHighlight?.contains(e.relatedTarget)) this.clearCatalogDropHighlight();
    });
    dropZone.addEventListener('dragover', e => {
      if (this.isCatalogFileDrag(e.dataTransfer)) {
        this.updateCatalogDropHighlight(e, dropZone);
        return;
      }
      this.clearCatalogDropHighlight();
      e.preventDefault();
      e.stopPropagation();
    });

    dropZone.addEventListener('drop', async e => {
      if (e.target.closest?.('#resourceNavigation, #resourceContent') || (this.resources?.active && !this.isCatalogFileDrag(e.dataTransfer))) {
        e.preventDefault();
        this.clearCatalogFileDrag();
        return;
      }
      if (this.isCatalogFileDrag(e.dataTransfer)) {
        await this.finishCatalogFileDrag(e, dropZone);
        return;
      }
      this.clearCatalogFileDrag();
      e.preventDefault();
      e.stopPropagation();

      if (!this.currentProject) {
        this.showNotification('Please select a project first', 'warning');
        return;
      }

      if (!window.electronAPI || !window.electronAPI.getPathForFile) {
        this.showNotification('Drag & drop import is not available in this environment', 'warning');
        return;
      }

      const droppedFiles = Array.from(e.dataTransfer ? e.dataTransfer.files : []);
      if (droppedFiles.length === 0) return;

      const filePaths = [];
      for (const droppedFile of droppedFiles) {
        try {
          const resolvedPath = window.electronAPI.getPathForFile(droppedFile);
          if (resolvedPath) {
            filePaths.push(resolvedPath);
          }
        } catch (error) {
          console.error('Failed to resolve dropped file path:', droppedFile.name, error);
        }
      }

      if (filePaths.length === 0) {
        this.showNotification('Could not resolve any dropped file paths', 'warning');
        return;
      }

      this.pendingFilesToAdd = filePaths;
      this.pendingAddFolder = [...this.currentPath];
      this.pendingAddProject = this.currentProject;
      await this.populateAddFilesModal(filePaths);
      this.showModal('addFilesModal');
    });
  }

  /**
   * Show modal helper
   */
  showModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
      modal.style.display = 'block';
    }
  }

  /**
   * Format byte count for storage health display
   */
  formatStorageBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  }

  /**
   * Open the Storage Health & Maintenance modal
   */
  async openStorageHealthModal() {
    if (!window.electronAPI?.getProjectStorageHealth) {
      this.showNotification?.('Storage diagnostics are unavailable in this environment', 'warning');
      return null;
    }
    const body = document.getElementById('storageHealthBody');
    const compactBtn = document.getElementById('storageCompactBtn');
    if (body) {
      body.textContent = 'Checking storage health...';
    }
    if (compactBtn) {
      compactBtn.style.display = 'none';
    }
    this.showModal('storageHealthModal');
    const health = await window.electronAPI.getProjectStorageHealth();
    this.renderStorageHealth(health);
    return health;
  }

  renderStorageHealth(health) {
    const body = document.getElementById('storageHealthBody');
    const compactBtn = document.getElementById('storageCompactBtn');
    if (!body) return;
    body.textContent = '';
    if (!health || health.success === false) {
      const msg = document.createElement('p');
      msg.textContent = `Unable to inspect storage: ${health?.error || 'Unknown error'}`;
      body.appendChild(msg);
      return;
    }
    const rows = [
      ['Backend', String(health.backend || 'unknown').toUpperCase()],
      ['Status', health.ok ? 'Healthy' : `Attention required (${health.error || health.integrityCheck || 'error'})`],
      ['Disk Usage', this.formatStorageBytes(health.diskBytes)],
      ['Active Projects', String(health.activeProjects ?? 0)],
      ['Draft Projects', String(health.drafts ?? 0)],
      ['Pending Saves', String(health.pendingManifestSaves ?? 0)],
      ['Stored Revisions', String(health.revisions ?? 0)],
      ['Member Rows', String(health.fileRows ?? 0)],
    ];
    if (health.backend === 'sqlite') {
      rows.push(['Removed Projects', String(health.removedProjects ?? 0)]);
      rows.push(['Integrity Check', String(health.integrityCheck || 'unknown')]);
      rows.push(['Foreign Key Violations', String(health.foreignKeyViolations ?? 0)]);
      rows.push(['History Links / Inputs', `${health.historyLinks ?? 0} / ${health.inputRows ?? 0}`]);
    }
    const list = document.createElement('div');
    list.style.display = 'grid';
    list.style.gridTemplateColumns = '1fr 1fr';
    list.style.gap = '6px 12px';
    for (const [label, value] of rows) {
      const dt = document.createElement('strong');
      dt.textContent = label;
      const dd = document.createElement('span');
      dd.textContent = value;
      list.appendChild(dt);
      list.appendChild(dd);
    }
    body.appendChild(list);
    if (compactBtn) {
      compactBtn.style.display = health.backend === 'sqlite' && health.ok ? 'inline-block' : 'none';
    }
    const switchBtn = document.getElementById('storageSwitchBtn');
    if (switchBtn) {
      if (health.backend === 'json' && health.sqliteAvailable) {
        switchBtn.dataset.action = 'enable';
        switchBtn.textContent = 'Enable SQLite';
        switchBtn.style.display = 'inline-block';
      } else if (health.backend === 'sqlite' && health.ok && (health.pendingManifestSaves ?? 0) === 0) {
        switchBtn.dataset.action = 'disable';
        switchBtn.textContent = 'Switch to JSON';
        switchBtn.style.display = 'inline-block';
      } else if (health.backend === 'error' && /Interrupted/i.test(health.error || '')) {
        switchBtn.dataset.action = 'resume';
        switchBtn.textContent = 'Resume Switch';
        switchBtn.style.display = 'inline-block';
      } else {
        delete switchBtn.dataset.action;
        switchBtn.style.display = 'none';
      }
    }
  }

  async switchStorageBackendFromModal(explicitAction = null) {
    if (!window.electronAPI?.switchProjectStorageBackend) return null;
    const switchBtn = document.getElementById('storageSwitchBtn');
    const action = explicitAction || switchBtn?.dataset?.action;
    if (!['enable', 'disable', 'resume'].includes(action)) return null;
    const result = await window.electronAPI.switchProjectStorageBackend(action);
    if (!result?.success) {
      this.showNotification?.(`Storage switch failed: ${result?.error || 'Unknown error'}`, 'error');
      return result;
    }
    await this.loadProjects();
    this.showNotification?.(`Project storage switched to ${String(result.backend || '').toUpperCase()}.`, 'success');
    await this.openStorageHealthModal();
    return result;
  }

  async compactStorageFromModal(keepRevisions = 20) {
    if (!window.electronAPI?.compactProjectStorage) return null;
    const result = await window.electronAPI.compactProjectStorage({ keepRevisions, vacuum: true });
    if (!result?.success) {
      this.showNotification?.(`Compaction failed: ${result?.error || 'Unknown error'}`, 'error');
      return result;
    }
    this.showNotification?.(
      `Compacted storage: removed ${result.prunedRevisions} old revisions (${this.formatStorageBytes(result.beforeBytes)} -> ${this.formatStorageBytes(result.afterBytes)})`,
      'success'
    );
    await this.openStorageHealthModal();
    return result;
  }

  /**
   * Open the Revision History modal for a project
   */
  async openRevisionHistoryModal(projectId = null) {
    this.hideContextMenus?.();
    const targetId = projectId || this.contextProject?.id || this.currentProject?.id;
    if (!targetId) {
      this.showNotification?.('Select a project to view revision history', 'warning');
      return null;
    }
    if (!window.electronAPI?.listProjectRevisions) {
      this.showNotification?.('Revision history is unavailable in this environment', 'warning');
      return null;
    }
    const titleEl = document.getElementById('revisionHistoryTitle');
    const body = document.getElementById('revisionHistoryBody');
    const project = this.projects.get(targetId);
    if (titleEl) {
      titleEl.textContent = `Revision History — ${project?.name || targetId}`;
    }
    if (body) {
      body.textContent = 'Loading revisions...';
    }
    this.showModal('revisionHistoryModal');
    const result = await window.electronAPI.listProjectRevisions(targetId, 20);
    this.renderRevisionHistory(result);
    return result;
  }

  renderRevisionHistory(result) {
    const body = document.getElementById('revisionHistoryBody');
    if (!body) return;
    body.textContent = '';
    if (!result || result.success === false) {
      const err = document.createElement('p');
      err.textContent = `Unable to load revisions: ${result?.error || 'Unknown error'}`;
      body.appendChild(err);
      return;
    }
    if (!result.exists || !Array.isArray(result.revisions) || !result.revisions.length) {
      const empty = document.createElement('p');
      empty.textContent = 'No stored revisions found for this project.';
      body.appendChild(empty);
      return;
    }
    if (result.backend === 'json') {
      const note = document.createElement('p');
      note.textContent =
        'JSON storage keeps only the current snapshot. Enable SQLite storage to retain and restore historical revisions.';
      body.appendChild(note);
    }
    const list = document.createElement('div');
    list.style.display = 'flex';
    list.style.flexDirection = 'column';
    list.style.gap = '8px';
    for (const rev of result.revisions) {
      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.justifyContent = 'space-between';
      row.style.alignItems = 'center';
      row.style.padding = '8px';
      row.style.border = '1px solid var(--border-color, #444)';
      row.style.borderRadius = '6px';

      const info = document.createElement('div');
      const heading = document.createElement('strong');
      const badges = [rev.isCurrent ? 'Current' : null, rev.draft ? 'Draft' : null].filter(Boolean).join(', ');
      heading.textContent = `v${rev.version} · ${rev.name || result.id}${badges ? ` (${badges})` : ''}`;
      const meta = document.createElement('div');
      meta.style.fontSize = '12px';
      meta.style.opacity = '0.8';
      meta.textContent = `${rev.fileCount ?? 0} files · ${String(rev.checksum || '').slice(0, 12)}${rev.lastModified ? ` · ${rev.lastModified}` : ''}`;
      info.appendChild(heading);
      info.appendChild(meta);
      row.appendChild(info);

      if (result.backend === 'sqlite' && !rev.isCurrent && !result.removed) {
        const btn = document.createElement('button');
        btn.className = 'btn btn-secondary';
        btn.textContent = 'Restore';
        btn.onclick = () => this.restoreRevisionFromModal(result.id, rev.version, result.currentRevision);
        row.appendChild(btn);
      }
      list.appendChild(row);
    }
    body.appendChild(list);
  }

  async restoreRevisionFromModal(projectId, targetVersion, expectedRevision) {
    if (!window.electronAPI?.restoreProjectRevision) return null;
    const res = await window.electronAPI.restoreProjectRevision(projectId, targetVersion, expectedRevision);
    if (!res?.success) {
      this.showNotification?.(`Restore failed: ${res?.error || 'Unknown error'}`, 'error');
      return res;
    }
    await this.loadProjects();
    if (this.projects.has(projectId)) {
      await this.selectProject(projectId);
    }
    this.showNotification?.(
      `Restored revision v${targetVersion} as v${res.version} (unsaved draft). Save to update the .GAI file.`,
      'success'
    );
    await this.openRevisionHistoryModal(projectId);
    return res;
  }

  async openNotebookAssociationsModal(projectId = null) {
    this.hideContextMenus?.();
    const project = this.currentProject;
    const targetId = projectId ?? project?.id;
    // A catalog association query is always scoped to the current, still-live
    // project. A context menu on another project cannot expose its index here.
    if (!project || targetId !== project.id || this.projects.get(targetId) !== project) {
      this.closeModal('projectNotebookAssociationsModal');
      this.showNotification('Select the project before viewing its notebook associations.', 'warning');
      return;
    }
    const modal = document.getElementById('projectNotebookAssociationsModal');
    const title = document.getElementById('projectNotebookAssociationsProject');
    const body = document.getElementById('projectNotebookAssociationsBody');
    if (!modal || !title || !body) return;
    const request = (this._notebookAssociationRequest = (this._notebookAssociationRequest || 0) + 1);
    title.textContent = project.name;
    const text = source => window.i18nManager?.copy?.(source) ?? source;
    body.textContent = text('Loading local association metadata...');
    this.showModal('projectNotebookAssociationsModal');
    let result;
    try {
      result = await new window.ActionNotebookAssociationIndex().readProject(targetId);
    } catch {
      result = null;
    }
    // Never reuse results after a project switch, close, deletion or a newer
    // explicit refresh. The local index does not select or resolve anything.
    if (
      request !== this._notebookAssociationRequest ||
      this.currentProject !== project ||
      this.projects.get(targetId) !== project ||
      modal.style.display === 'none'
    ) {
      return;
    }
    body.replaceChildren();
    if (!result || !['indexed', 'unindexed'].includes(result.status)) {
      body.textContent = text('Local notebook association index unavailable.');
      return;
    }
    if (result.status === 'unindexed') {
      body.textContent = text('No association index is available yet.');
      return;
    }
    const entries = (Array.isArray(result.entries) ? result.entries : []).slice(0, 100);
    const list = document.createElement('ul');
    for (const entry of entries) {
      if (
        typeof entry?.id !== 'string' ||
        !/^notebook_[0-9a-f-]{36}$/.test(entry.id) ||
        !Number.isSafeInteger(entry.revision) ||
        entry.revision < 1 ||
        !['indexed', 'missing'].includes(entry.availability)
      ) {
        continue;
      }
      const item = document.createElement('li');
      item.textContent = `${entry.id} · ${text('Revision')} ${entry.revision} · ${text(
        entry.availability === 'missing' ? 'Notebook unavailable' : 'Indexed local association'
      )}`;
      list.appendChild(item);
    }
    if (!list.children.length) body.textContent = text('No indexed associations for this project.');
    else body.appendChild(list);
    if (result.omitted) {
      const note = document.createElement('p');
      note.textContent = text('Some invalid or additional index entries are not shown.');
      body.appendChild(note);
    }
  }

  /**
   * Open the Project Linked History & Input Provenance modal
   */
  async openProjectHistoryModal(projectId = null, filter = null) {
    this.hideContextMenus?.();
    const targetId = projectId || this.currentProject?.id;
    if (!targetId) {
      this.showNotification?.('Select a project to view linked history', 'warning');
      return null;
    }
    if (!window.electronAPI?.getProjectHistory) {
      this.showNotification?.('Project history lookup is unavailable in this environment', 'warning');
      return null;
    }
    if (this._historyProjectId !== targetId) {
      const genomeFilter = document.getElementById('projectHistoryGenomeIdInput');
      const shaFilter = document.getElementById('projectHistoryShaInput');
      if (genomeFilter) genomeFilter.value = filter?.genomeId || '';
      if (shaFilter) shaFilter.value = filter?.sha256 || '';
    }
    this._historyProjectId = targetId;
    const request = (this._historyRequest = (this._historyRequest || 0) + 1);
    const titleEl = document.getElementById('projectHistoryTitle');
    const body = document.getElementById('projectHistoryBody');
    const project = this.projects.get(targetId);
    if (titleEl) {
      titleEl.textContent = `Project History & Provenance — ${project?.name || targetId}`;
    }
    if (body) {
      body.textContent = 'Loading linked sessions and analysis runs...';
    }
    this.showModal('projectHistoryModal');
    let result;
    try {
      result = await window.electronAPI.getProjectHistory(targetId, { ...(filter || {}), includeEvidence: true });
    } catch {
      result = { success: false };
    }
    if (this._historyProjectId === targetId && this._historyRequest === request) {
      this.renderProjectHistory(result, filter || {});
    }
    return result;
  }

  async filterProjectHistoryFromModal() {
    if (!this._historyProjectId) return null;
    const genomeId = document.getElementById('projectHistoryGenomeIdInput')?.value?.trim() || '';
    const sha256 = document.getElementById('projectHistoryShaInput')?.value?.trim() || '';
    return this.openProjectHistoryModal(this._historyProjectId, { genomeId, sha256 });
  }

  renderProjectHistory(result, filter = {}) {
    const body = document.getElementById('projectHistoryBody');
    if (!body) return;
    body.textContent = '';
    if (!result || result.success === false) {
      const err = document.createElement('p');
      err.textContent = 'Unable to load recorded project history. Evidence is unavailable.';
      body.appendChild(err);
      return;
    }
    const linked = Array.isArray(result.linked) ? result.linked : [];
    const sessions = linked.filter(item => item.kind === 'session');
    const runs = linked.filter(item => item.kind === 'run');
    const matching = new Set(Array.isArray(result.matching) ? result.matching : []);

    const summary = document.createElement('p');
    summary.textContent = `Backend: ${String(result.backend || 'json').toUpperCase()} · ${sessions.length} linked chats · ${runs.length} linked analyses${
      filter.genomeId &&
      filter.sha256 &&
      (!result.evidence || result.evidence.comparisonStatus === 'reference_supplied')
        ? ` · ${matching.size} matched input version`
        : ''
    }`;
    body.appendChild(summary);

    const renderGroup = (headingText, items) => {
      const heading = document.createElement('strong');
      heading.textContent = headingText;
      body.appendChild(heading);
      if (!items.length) {
        const none = document.createElement('p');
        none.style.opacity = '0.75';
        none.textContent = 'None';
        body.appendChild(none);
        return;
      }
      const ul = document.createElement('ul');
      for (const item of items) {
        const li = document.createElement('li');
        li.textContent =
          item.kind === 'run' && matching.has(item.record_id)
            ? `${item.record_id} (used matching input version)`
            : item.record_id;
        ul.appendChild(li);
      }
      body.appendChild(ul);
    };

    renderGroup('Linked Workspace Chats', sessions);
    renderGroup('Linked Comparative Analysis Runs', runs);
    this.renderProjectEvidence(body, result.evidence);
  }

  /**
   * Existing project-linked metadata only. No source reads, report previews,
   * new output, links to external data, or claims of current verification.
   */
  renderProjectEvidence(body, evidence) {
    const section = document.createElement('section');
    section.id = 'projectEvidenceInspector';
    section.style.marginTop = '12px';
    section.style.overflowWrap = 'anywhere';
    const line = (parent, tag, text) => {
      const node = document.createElement(tag);
      node.textContent = text;
      parent.appendChild(node);
      return node;
    };
    line(section, 'h4', 'Recorded provenance evidence');
    if (!evidence || evidence.version !== 1) {
      line(section, 'p', 'Evidence unavailable. Linked history alone does not verify source versions.');
      body.appendChild(section);
      return;
    }
    line(
      section,
      'p',
      'Read-only captured metadata. Current file contents, saved report files and scientific results are not verified.'
    );
    line(
      section,
      'p',
      'Report references identify stored source runs only; no independent report or catalog revision linkage is recorded.'
    );
    if (evidence.comparisonStatus === 'unverified_reference') {
      line(
        section,
        'p',
        'Reference comparison unavailable: enter a project catalog source ID and a valid 64-character SHA-256.'
      );
    } else if (evidence.comparisonStatus === 'reference_supplied') {
      line(section, 'p', 'Comparison uses your supplied reference hash, not a live file checksum.');
    }

    const sources = Array.isArray(evidence.catalogSources) ? evidence.catalogSources : [];
    const catalog = document.createElement('details');
    line(catalog, 'summary', `Catalog sources: ${evidence.catalogSourceCount ?? 'unknown'} (captured versions)`);
    const sourceList = document.createElement('ul');
    for (const source of sources) {
      const count = source.capturedVersions;
      line(
        sourceList,
        'li',
        `${source.genomeId} — ${
          count === 0
            ? 'Unverified: no valid captured version'
            : count === 1
              ? 'One recorded version; current file not checked'
              : `${count} recorded versions differ; current file not checked`
        }`
      );
    }
    if (!sources.length) line(sourceList, 'li', 'No project catalog sources recorded.');
    if (evidence.omittedCatalogSourceCount > 0) {
      line(sourceList, 'li', `${evidence.omittedCatalogSourceCount} additional catalog sources not shown.`);
    }
    catalog.appendChild(sourceList);
    section.appendChild(catalog);

    const runRows = Array.isArray(evidence.runs) ? evidence.runs : [];
    line(section, 'h4', 'Analysis record / report references');
    if (!runRows.length) line(section, 'p', 'No linked analysis evidence recorded.');
    for (const run of runRows) {
      const card = document.createElement('details');
      line(card, 'summary', `${run.runId} · ${run.inputCount ?? 'unknown'} captured inputs`);
      if (run.recordedAt) line(card, 'p', `Recorded at: ${run.recordedAt}`);
      line(
        card,
        'p',
        run.reportStatus === 'recorded_run_reference'
          ? `Recorded source-run SHA-256: ${run.runSha256} (not rechecked)`
          : 'Unverified report reference: recorded source-run digest missing or invalid.'
      );
      line(
        card,
        'p',
        run.conversationStatus === 'linked'
          ? `Linked chat: ${run.conversationId}`
          : run.conversationStatus === 'missing_or_outside_project'
            ? 'Missing or outside-project chat reference (not resolved).'
            : 'No linked chat recorded.'
      );
      const list = document.createElement('ul');
      for (const input of Array.isArray(run.inputs) ? run.inputs : []) {
        let description;
        if (input.status === 'recorded') {
          const comparison =
            input.comparison === 'matches_reference'
              ? 'Matches supplied reference'
              : input.comparison === 'differs_from_reference'
                ? 'Differs from supplied reference'
                : 'Current source unverified';
          description = `${input.genomeId} · SHA-256 ${input.sourceSha256} · ${comparison}`;
        } else if (input.status === 'unlinked') {
          description = 'Missing or outside-project source reference (identity withheld).';
        } else {
          description = `Unverified recorded input: missing or invalid identity/digest${
            input.genomeId ? ` (${input.genomeId})` : ''
          }.`;
        }
        line(list, 'li', `Input ${input.ordinal}: ${description}`);
      }
      if (!run.inputCount) line(list, 'li', 'No captured input evidence recorded.');
      if (run.omittedInputCount > 0) line(list, 'li', `${run.omittedInputCount} additional inputs not shown.`);
      card.appendChild(list);
      section.appendChild(card);
    }
    if (evidence.omittedRunCount > 0) {
      line(section, 'p', `${evidence.omittedRunCount} additional or invalid run references not shown.`);
    }
    body.appendChild(section);
  }

  _formatCompactDetailsTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    try {
      return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    } catch {
      return date.toISOString().slice(0, 10);
    }
  }

  setTimelineFilter(group = 'all') {
    this.timelineFilter = group || 'all';
    this._renderTimelineEntries(this._timelineEntries || []);
  }

  _renderTimelineFilters(items) {
    const filterBar = document.getElementById('projectTimelineFilters');
    if (!filterBar) return;
    const availableGroups = new Set(items.map(item => item.group));
    if (availableGroups.size <= 1) {
      filterBar.hidden = true;
      filterBar.replaceChildren();
      return;
    }

    const activeFilter =
      this.timelineFilter && (this.timelineFilter === 'all' || availableGroups.has(this.timelineFilter))
        ? this.timelineFilter
        : 'all';
    this.timelineFilter = activeFilter;

    const defs = [
      { id: 'all', label: 'All' },
      { id: 'revision', label: 'Revisions' },
      { id: 'chat', label: 'Chats' },
      { id: 'analysis', label: 'Analysis' },
      { id: 'memory', label: 'Memory' },
      { id: 'knowledge', label: 'Knowledge' },
    ];

    filterBar.replaceChildren();
    for (const def of defs) {
      if (def.id !== 'all' && !availableGroups.has(def.id)) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `details-filter-pill${activeFilter === def.id ? ' active' : ''}`;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(activeFilter === def.id));
      btn.textContent = window.i18nManager?.copy?.(def.label) ?? def.label;
      btn.addEventListener('click', () => this.setTimelineFilter(def.id));
      filterBar.appendChild(btn);
    }
    filterBar.hidden = false;
  }

  _renderTimelineEntries(items) {
    const container = document.getElementById('projectTimelineList');
    if (!container) return;

    const countBadge = document.getElementById('projectTimelineCount');
    if (countBadge) {
      countBadge.textContent = String(items.length);
      countBadge.hidden = items.length === 0;
    }

    this._renderTimelineFilters(items);
    const activeFilter = this.timelineFilter || 'all';
    const visible = activeFilter === 'all' ? items : items.filter(item => item.group === activeFilter);

    container.textContent = '';
    if (!visible.length) {
      const empty = document.createElement('p');
      empty.className = 'details-empty-note';
      empty.textContent =
        window.i18nManager?.copy?.('No recorded timeline activity yet.') ?? 'No recorded timeline activity yet.';
      container.appendChild(empty);
      return;
    }

    const ul = document.createElement('ul');
    ul.className = 'details-timeline-list';
    for (const entry of visible.slice(0, 15)) {
      const li = document.createElement('li');
      li.className = 'details-timeline-item';
      li.dataset.tlKind = entry.group || 'revision';

      const badge = document.createElement('strong');
      badge.className = 'details-timeline-kind';
      badge.textContent = `[${entry.kind}] `;

      const text = document.createElement('span');
      text.className = 'details-timeline-text';
      text.textContent = entry.label;

      li.append(badge, text);

      const formattedTime = this._formatCompactDetailsTime(entry.time);
      if (formattedTime) {
        const timeEl = document.createElement('span');
        timeEl.className = 'details-timeline-time';
        timeEl.textContent = formattedTime;
        li.appendChild(timeEl);
      }

      ul.appendChild(li);
    }
    container.appendChild(ul);
  }

  /**
   * Render unified Research Timeline (revisions + linked chats/analyses + separate memory and knowledge records)
   * inside the Details Panel.
   */
  async renderProjectTimeline(projectId = null) {
    const container = document.getElementById('projectTimelineList');
    if (!container) return;
    const targetId = projectId || this.currentProject?.id;
    if (!targetId) {
      container.textContent =
        window.i18nManager?.copy?.('Select a project to inspect its timeline.') ??
        'Select a project to inspect its timeline.';
      return;
    }
    const api = window.electronAPI;
    if (!api) return;
    container.textContent = window.i18nManager?.copy?.('Loading timeline...') ?? 'Loading timeline...';

    const [revsRes, histRes, memRes, knowledgeRes] = await Promise.all([
      api.listProjectRevisions ? api.listProjectRevisions(targetId, 5).catch(() => null) : null,
      api.getProjectHistory ? api.getProjectHistory(targetId, {}).catch(() => null) : null,
      api.listLongTermMemories
        ? api
            .listLongTermMemories({ domain: 'memory', scope: 'project', projectId: targetId, limit: 10 })
            .catch(() => null)
        : null,
      api.listLongTermMemories
        ? api.listLongTermMemories({ domain: 'knowledge', projectId: targetId, limit: 10 }).catch(() => null)
        : null,
    ]);

    if (this.currentProject?.id && this.currentProject.id !== targetId) return;
    const items = [];
    for (const rev of revsRes?.revisions || []) {
      items.push({
        group: 'revision',
        kind: 'Revision',
        label: `v${rev.version} · ${rev.name || targetId} (${rev.fileCount ?? 0} files)`,
        time: rev.lastModified || '',
      });
    }
    for (const link of histRes?.linked || []) {
      const isSession = link.kind === 'session';
      items.push({
        group: isSession ? 'chat' : 'analysis',
        kind: isSession ? 'Chat' : 'Analysis',
        label: link.record_id,
        time: link.updatedAt || link.createdAt || '',
      });
    }
    for (const mem of memRes?.memories || []) {
      items.push({
        group: 'memory',
        kind: `Memory (${mem.category})`,
        label: mem.content,
        time: mem.updatedAt || '',
      });
    }

    for (const entry of knowledgeRes?.memories || []) {
      items.push({
        group: 'knowledge',
        kind: `Knowledge (${entry.entryType || entry.category})`,
        label: entry.title || entry.summary || entry.content,
        time: entry.updatedAt || '',
      });
    }

    if (this._timelineProjectId !== targetId) {
      this._timelineProjectId = targetId;
      this.timelineFilter = 'all';
    }
    this._timelineEntries = items;

    this.renderProjectKnowledgeList(targetId).catch(() => {});
    this._renderTimelineEntries(items);
  }

  async renderProjectKnowledgeList(projectId = null, query = null) {
    const container = document.getElementById('projectKnowledgeList');
    if (!container) return;
    const targetId = projectId || this.currentProject?.id;
    const searchInput = document.getElementById('projectKnowledgeSearchInput');
    if (searchInput && !searchInput.dataset.kbBound) {
      searchInput.dataset.kbBound = '1';
      let timer = null;
      searchInput.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => this.renderProjectKnowledgeList(null, searchInput.value.trim()), 150);
      });
    }
    if (!targetId) {
      container.textContent = 'Select a project to view its knowledge base.';
      return;
    }
    const api = window.electronAPI;
    if (!api?.listLongTermMemories) return;
    const effectiveQuery = query !== null ? query : searchInput?.value?.trim() || '';
    const res = effectiveQuery
      ? await api.searchLongTermMemories({
          domain: 'knowledge',
          query: effectiveQuery,
          projectId: targetId,
          scopeMode: 'project_only',
          limit: 30,
        })
      : await api.listLongTermMemories({ domain: 'knowledge', projectId: targetId, limit: 30 });
    if (this.currentProject?.id && this.currentProject.id !== targetId) return;
    const entries = Array.isArray(res?.memories) ? res.memories : [];

    const countBadge = document.getElementById('projectKnowledgeCount');
    if (countBadge) {
      countBadge.textContent = String(entries.length);
      countBadge.hidden = entries.length === 0;
    }

    container.textContent = '';
    if (!entries.length) {
      const empty = document.createElement('p');
      empty.className = 'details-empty-note';
      empty.textContent = effectiveQuery
        ? (window.i18nManager?.copy?.('No matching project knowledge.') ?? 'No matching project knowledge.')
        : (window.i18nManager?.copy?.('No project knowledge entries yet.') ?? 'No project knowledge entries yet.');
      container.appendChild(empty);
      return;
    }
    for (const item of entries) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'details-kb-card';

      const kindRaw = String(item.entryType || item.category || 'note');
      const top = document.createElement('div');
      top.className = 'details-kb-card-top';

      const badge = document.createElement('span');
      badge.className = 'details-kb-badge';
      badge.dataset.kind = kindRaw.toLowerCase();
      badge.textContent = kindRaw;
      top.appendChild(badge);

      const dateStr = this._formatCompactDetailsTime(item.updatedAt || item.createdAt);
      if (dateStr) {
        const dateEl = document.createElement('span');
        dateEl.className = 'details-kb-date';
        dateEl.textContent = dateStr;
        top.appendChild(dateEl);
      }

      const openIcon = document.createElement('i');
      openIcon.className = 'fa-solid fa-chevron-right details-kb-open-icon';
      openIcon.setAttribute('aria-hidden', 'true');
      top.appendChild(openIcon);

      const title = document.createElement('div');
      title.className = 'details-kb-title';
      title.textContent = item.title || String(item.content || '').slice(0, 72);

      const summaryText = String(item.summary || item.content || '').trim();
      card.append(top, title);
      if (summaryText && summaryText !== title.textContent) {
        const sum = document.createElement('div');
        sum.className = 'details-kb-summary';
        sum.textContent = summaryText;
        card.appendChild(sum);
      }

      card.addEventListener('click', () => {
        api.openKnowledgeBaseManager?.({ projectId: targetId, itemId: item.id });
      });
      container.appendChild(card);
    }
  }

  openProjectKnowledgeManager(projectId = null) {
    const targetId = projectId || this.currentProject?.id || null;
    window.electronAPI?.openKnowledgeBaseManager?.(targetId ? { projectId: targetId } : {});
  }

  async syncProjectKnowledgeFolderFromUI(projectId = null) {
    const targetId = projectId || this.currentProject?.id;
    if (!targetId || !window.electronAPI?.syncProjectKnowledgeFolder) return;
    const res = await window.electronAPI.syncProjectKnowledgeFolder(targetId);
    if (res?.success && res.synced) {
      this.showNotification?.(`Synced ${res.count} knowledge entries to ${res.directory}`, 'success');
    } else {
      this.showNotification?.(
        `Folder sync skipped: ${res?.reason || res?.error || 'project has no folder on disk'}`,
        'warning'
      );
    }
  }

  async exportHandoffBundleFromUI(projectId = null) {
    this.hideContextMenus?.();
    const targetId = projectId || this.contextProject?.id || this.currentProject?.id;
    if (!targetId) {
      this.showNotification?.('Select a project to export a handoff bundle', 'warning');
      return null;
    }
    if (!window.electronAPI?.exportProjectHandoffBundle) return null;
    const res = await window.electronAPI.exportProjectHandoffBundle(targetId, {
      includeChats: true,
      includeAnalyses: true,
      includeMemories: true,
    });
    if (res?.canceled) return res;
    if (!res?.success) {
      this.showNotification?.(`Handoff export failed: ${res?.error || 'Unknown error'}`, 'error');
      return res;
    }
    const m = res.manifest || {};
    const partial = m.analysisScope === 'unreadable';
    const analysisNotice = partial
      ? 'analysis history unreadable'
      : m.analysisScope === 'excluded'
        ? 'analyses excluded'
        : (m.analysisCount ?? 0) + ' retained analysis summaries';
    this.showNotification?.(
      `Exported ${partial ? 'partial ' : ''}handoff bundle (${m.fileCount ?? 0} file references, ${m.chatCount ?? 0} chats, ${analysisNotice}, ${m.memoryCount ?? 0} memories). Local notebooks and source-file bytes are not included.`,
      partial ? 'warning' : 'success'
    );
    return res;
  }

  async importHandoffBundleFromUI() {
    if (!window.electronAPI?.importProjectHandoffBundle) return null;
    const res = await window.electronAPI.importProjectHandoffBundle({
      importChats: true,
      importMemories: true,
    });
    if (res?.canceled) return res;
    if (!res?.success) {
      this.showNotification?.(`Handoff import failed: ${res?.error || 'Unknown error'}`, 'error');
      return res;
    }
    await this.loadProjects();
    if (res.projectId && this.projects.has(res.projectId)) {
      await this.selectProject(res.projectId);
      if (!(await this.createMissingManifest(res.projectId))) return res;
    }
    const partial = res.analysisScope === 'unreadable';
    const analysisNotice = partial
      ? 'Partial handoff. Analysis history was unreadable at export.'
      : res.analysisScope === 'excluded'
        ? 'Analysis history was excluded.'
        : res.analysisScope === 'empty'
          ? 'No retained analyses were found at export.'
          : res.analysisSummariesIncluded
            ? res.analysisSummariesIncluded + ' analysis summaries remain in the bundle only.'
            : 'Analysis coverage was not recorded in this older bundle.';
    this.showNotification?.(
      `Imported "${res.projectName}" (${res.importedChats ?? 0} chats, ${res.importedMemories ?? 0} memories) as a new catalog copy. ${analysisNotice} Local notebook associations are not transferred.`,
      partial ? 'warning' : 'success'
    );
    return res;
  }

  /**
   * Report issue (for help menu)
   */
  async reportIssue(message) {
    const issueDetails =
      message ??
      (await this.requestText(
        'Report an Issue\n\n' +
          'Please describe the issue you encountered:\n' +
          '(Include steps to reproduce, expected vs actual behavior)'
      ));

    if (issueDetails && issueDetails.trim()) {
      const subject = 'Project Manager Issue Report';
      const body = `
Project Manager Issue Report:

Issue Description:
${issueDetails.trim()}

Steps to Reproduce:
1. 
2. 
3. 

Expected Behavior:


Actual Behavior:


---
System Information:
• User Agent: ${navigator.userAgent}
• Current Project: ${this.currentProject ? this.currentProject.name : 'None'}
• Projects Count: ${this.projects.size}
• Files in Current Project: ${this.currentProject ? this.currentProject.files?.length || 0 : 0}
• Timestamp: ${new Date().toISOString()}
• CodeXomics Version: 0.800.0
            `.trim();

      if (message) return { to: 'support@codexomics.com', subject, body };
      const mailtoLink = `mailto:support@codexomics.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

      // Try to open email client
      const a = document.createElement('a');
      a.href = mailtoLink;
      a.click();

      this.showNotification('Issue report email prepared - please complete and send', 'info');
    }
  }

  /**
   * Enhanced about dialog
   */
  showAbout(asText = false) {
    const about = `
📁 Project Manager
Part of CodeXomics

Version: 0.800.0

🎯 Purpose:
Advanced project management for genomic data analysis and bioinformatics workflows.

✨ Key Features:
• Multi-format file support (FASTA, GenBank, GFF, VCF, BAM, etc.)
• Intelligent project organization
• Batch file operations
• Data validation and integrity checking
• Export/import capabilities
• Cross-platform compatibility

👥 Development Team:
CodeXomics Development Team

📖 Documentation:
Visit Help → User Guide for comprehensive documentation

🐛 Report Issues:
Use Help → Report Issue to submit bug reports

© 2026 CodeXomics. All rights reserved.

Built with ❤️ for the bioinformatics community.
        `.trim();

    if (asText) return about;
    alert(about);
  }

  // ====== Minimal-mode management ======

  toggleCompactMode() {
    if (this.resources?.active) this.navigateToFolder(this.currentPath);
    this.isCompactMode = !this.isCompactMode;
    document.body.classList.toggle('compact-mode', this.isCompactMode);
    document.getElementById('compactModeToggle').checked = this.isCompactMode;
    this.syncMenuState();
    this.renderProjectTree();
    this.saveCompactModePreference(this.isCompactMode);
  }

  saveCompactModePreference(isCompact) {
    try {
      localStorage.setItem('projectManager_compactMode', JSON.stringify(isCompact));
    } catch (error) {
      console.error('Failed to save compact mode preference:', error);
    }
  }

  initializeCompactMode() {
    if (localStorage.getItem('projectManager_compactMode') === 'true') this.toggleCompactMode();
  }

  /**
   * Initialize the sidebar splitter drag functionality
   */
  initializeSidebarSplitter() {
    console.log('🔧 Initializing sidebar splitter...');

    const splitter = document.getElementById('sidebarSplitter');
    const sidebar = document.querySelector('.sidebar');
    const contentArea = document.querySelector('.content-area');

    if (!splitter || !sidebar || !contentArea) {
      console.warn('⚠️ Sidebar splitter elements not found:', {
        splitter: !!splitter,
        sidebar: !!sidebar,
        contentArea: !!contentArea,
      });
      return;
    }

    console.log('✅ Sidebar splitter elements found, setting up drag functionality');

    let isResizing = false;
    let startX = 0;
    let startWidth = 0;

    const startResize = e => {
      isResizing = true;
      startX = e.clientX || (e.touches && e.touches[0].clientX);
      startWidth = sidebar.offsetWidth;

      // Add visual feedback
      splitter.classList.add('active');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      console.log('🖱️ Splitter drag started at', startX, 'sidebar width:', startWidth);

      e.preventDefault();
    };

    const doResize = e => {
      if (!isResizing) return;

      const currentX = e.clientX || (e.touches && e.touches[0].clientX);
      const deltaX = currentX - startX;
      const requestedWidth = startWidth + deltaX;

      // Constrain sidebar width between 200px and 50% of window width
      const minWidth = 200;
      const maxWidth = window.innerWidth * 0.5;
      const newWidth = Math.max(minWidth, Math.min(maxWidth, requestedWidth));

      // Update sidebar width
      sidebar.style.width = `${newWidth}px`;
      sidebar.style.flexBasis = `${newWidth}px`;

      e.preventDefault();
    };

    const stopResize = () => {
      if (!isResizing) return;

      isResizing = false;

      // Remove visual feedback
      splitter.classList.remove('active');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';

      // Save the new width to localStorage
      const finalWidth = sidebar.offsetWidth;
      localStorage.setItem('projectManager_sidebarWidth', `${finalWidth}px`);

      console.log('✅ Splitter drag ended, saved width:', finalWidth);

      // Trigger resize event for any dependent components
      window.dispatchEvent(new Event('resize'));
    };

    // Auto-reset to default width on double-click
    const autoResetWidth = () => {
      console.log('🔄 Resetting sidebar to default width');

      // Add visual feedback
      splitter.classList.add('auto-resetting');

      // Reset to default width with smooth transition
      sidebar.style.transition = 'width 0.3s ease, flex-basis 0.3s ease';
      sidebar.style.width = '';
      sidebar.style.flexBasis = '';
      localStorage.removeItem('projectManager_sidebarWidth');

      // Trigger resize event
      window.dispatchEvent(new Event('resize'));

      // Remove transition and animation classes after animation completes
      setTimeout(() => {
        sidebar.style.transition = '';
        splitter.classList.remove('auto-resetting');
      }, 300);
    };

    // Mouse events
    splitter.addEventListener('mousedown', startResize);
    document.addEventListener('mousemove', doResize);
    document.addEventListener('mouseup', stopResize);

    // Touch events for mobile/tablet
    splitter.addEventListener('touchstart', startResize, { passive: false });
    document.addEventListener('touchmove', doResize, { passive: false });
    document.addEventListener('touchend', stopResize);

    // Double-click for auto-reset
    splitter.addEventListener('dblclick', autoResetWidth);

    // Keyboard navigation for accessibility
    splitter.setAttribute('tabindex', '0');
    splitter.setAttribute('role', 'separator');
    splitter.setAttribute('aria-label', 'Resize sidebar');
    splitter.setAttribute('aria-orientation', 'vertical');
    splitter.setAttribute('data-i18n-copy-attrs', 'aria-label');

    splitter.addEventListener('keydown', e => {
      const step = 10; // pixels to move per keypress
      let deltaX = 0;

      switch (e.key) {
        case 'ArrowLeft':
          deltaX = -step;
          break;
        case 'ArrowRight':
          deltaX = step;
          break;
        case 'Home':
          autoResetWidth();
          e.preventDefault();
          return;
        default:
          return;
      }

      e.preventDefault();

      // Apply keyboard movement
      const currentWidth = sidebar.offsetWidth;
      const requestedWidth = currentWidth + deltaX;
      const minWidth = 200;
      const maxWidth = window.innerWidth * 0.5;
      const newWidth = Math.max(minWidth, Math.min(maxWidth, requestedWidth));

      sidebar.style.width = `${newWidth}px`;
      sidebar.style.flexBasis = `${newWidth}px`;
      localStorage.setItem('projectManager_sidebarWidth', `${newWidth}px`);
      window.dispatchEvent(new Event('resize'));
    });

    // Load saved sidebar width
    const savedWidth = localStorage.getItem('projectManager_sidebarWidth');
    if (savedWidth) {
      sidebar.style.width = savedWidth;
      sidebar.style.flexBasis = savedWidth;
      console.log('📏 Loaded saved sidebar width:', savedWidth);
    }

    console.log('✅ Sidebar splitter initialized successfully');
  }

  /**
   * Compute min/max horizontal bounds for the draggable Details Panel.
   */
  getDetailsPanelWidthBounds() {
    const contentBody = document.querySelector('.content-body');
    const containerWidth = contentBody?.clientWidth || window.innerWidth || 1000;
    const minWidth = 240;
    const maxByRatio = Math.floor(containerWidth * 0.58);
    const maxByRemaining = containerWidth > 540 ? containerWidth - 260 : maxByRatio;
    const maxWidth = Math.max(minWidth, Math.min(620, maxByRatio, maxByRemaining));
    return { minWidth, maxWidth };
  }

  /**
   * Apply a width (or restore the persisted width) to the Details Panel, clamped to safe bounds.
   */
  applyDetailsPanelWidth(requestedWidth = null, persist = false) {
    const detailsPanel = document.getElementById('detailsPanel');
    const splitter = document.getElementById('detailsSplitter');
    if (!detailsPanel) return null;

    let target = requestedWidth;
    if (target === null) {
      const saved =
        typeof localStorage !== 'undefined' ? localStorage.getItem('projectManager_detailsPanelWidth') : null;
      if (!saved) {
        if (splitter) {
          const { minWidth, maxWidth } = this.getDetailsPanelWidthBounds();
          splitter.setAttribute('aria-valuemin', String(minWidth));
          splitter.setAttribute('aria-valuemax', String(maxWidth));
          if (detailsPanel.offsetWidth) {
            splitter.setAttribute('aria-valuenow', String(detailsPanel.offsetWidth));
          }
        }
        return null;
      }
      target = parseFloat(saved);
    }

    if (!Number.isFinite(target)) return null;
    const { minWidth, maxWidth } = this.getDetailsPanelWidthBounds();
    const clamped = Math.round(Math.max(minWidth, Math.min(maxWidth, target)));
    detailsPanel.style.width = `${clamped}px`;
    detailsPanel.style.flexBasis = `${clamped}px`;

    if (splitter) {
      splitter.setAttribute('aria-valuemin', String(minWidth));
      splitter.setAttribute('aria-valuemax', String(maxWidth));
      splitter.setAttribute('aria-valuenow', String(clamped));
    }

    if (persist && typeof localStorage !== 'undefined') {
      localStorage.setItem('projectManager_detailsPanelWidth', `${clamped}px`);
    }
    return clamped;
  }

  /**
   * Initialize the draggable left splitter for the Details Panel.
   */
  initializeDetailsSplitter() {
    const splitter = document.getElementById('detailsSplitter');
    const detailsPanel = document.getElementById('detailsPanel');
    if (!splitter || !detailsPanel || splitter.dataset.splitterBound === '1') return;
    splitter.dataset.splitterBound = '1';

    let isResizing = false;
    let startX = 0;
    let startWidth = 0;

    const getClientX = event =>
      typeof event.clientX === 'number' ? event.clientX : (event.touches?.[0]?.clientX ?? 0);

    const startResize = event => {
      if (detailsPanel.hidden) return;
      isResizing = true;
      startX = getClientX(event);
      startWidth =
        detailsPanel.offsetWidth ||
        parseFloat(detailsPanel.style.width) ||
        parseFloat(getComputedStyle(detailsPanel).width) ||
        320;

      splitter.classList.add('active');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      event.preventDefault();
    };

    const doResize = event => {
      if (!isResizing) return;
      const currentX = getClientX(event);
      // Dragging the left edge of a right-hand panel to the left widens it.
      const deltaX = startX - currentX;
      this.applyDetailsPanelWidth(startWidth + deltaX, false);
      event.preventDefault();
    };

    const stopResize = () => {
      if (!isResizing) return;
      isResizing = false;
      splitter.classList.remove('active');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';

      const finalWidth = detailsPanel.offsetWidth || parseFloat(detailsPanel.style.width);
      if (Number.isFinite(finalWidth) && finalWidth > 0) {
        this.applyDetailsPanelWidth(finalWidth, true);
      }
      window.dispatchEvent(new Event('resize'));
    };

    const resetWidth = () => {
      splitter.classList.add('auto-resetting');
      detailsPanel.style.transition = 'width 0.25s ease, flex-basis 0.25s ease';
      detailsPanel.style.width = '';
      detailsPanel.style.flexBasis = '';
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('projectManager_detailsPanelWidth');
      }
      window.dispatchEvent(new Event('resize'));
      setTimeout(() => {
        detailsPanel.style.transition = '';
        splitter.classList.remove('auto-resetting');
      }, 260);
    };

    splitter.addEventListener('mousedown', startResize);
    document.addEventListener('mousemove', doResize);
    document.addEventListener('mouseup', stopResize);

    splitter.addEventListener('touchstart', startResize, { passive: false });
    document.addEventListener('touchmove', doResize, { passive: false });
    document.addEventListener('touchend', stopResize);

    splitter.addEventListener('dblclick', resetWidth);

    splitter.addEventListener('keydown', event => {
      const step = 16;
      let delta = 0;
      if (event.key === 'ArrowLeft') delta = step;
      else if (event.key === 'ArrowRight') delta = -step;
      else if (event.key === 'Home') {
        event.preventDefault();
        resetWidth();
        return;
      } else {
        return;
      }

      event.preventDefault();
      const currentWidth =
        detailsPanel.offsetWidth ||
        parseFloat(detailsPanel.style.width) ||
        parseFloat(getComputedStyle(detailsPanel).width) ||
        320;
      this.applyDetailsPanelWidth(currentWidth + delta, true);
      window.dispatchEvent(new Event('resize'));
    });

    window.addEventListener('resize', () => {
      if (this.detailsOpen && detailsPanel.style.width) {
        this.applyDetailsPanelWidth(parseFloat(detailsPanel.style.width), false);
      }
    });

    this.applyDetailsPanelWidth();
  }

  toggleDetailsSection(sectionId) {
    const section = document.querySelector(`.details-section[data-section-id="${sectionId}"]`);
    if (!section) return;
    const collapsed = section.classList.toggle('collapsed');
    const toggle = section.querySelector('.details-section-toggle');
    if (toggle) {
      toggle.setAttribute('aria-expanded', String(!collapsed));
    }
    if (typeof localStorage !== 'undefined') {
      try {
        const stored = JSON.parse(localStorage.getItem('projectManager_detailsCollapsedSections') || '[]');
        const set = new Set(Array.isArray(stored) ? stored : []);
        if (collapsed) set.add(sectionId);
        else set.delete(sectionId);
        localStorage.setItem('projectManager_detailsCollapsedSections', JSON.stringify([...set]));
      } catch {
        // Ignore storage parse failures
      }
    }
  }

  restoreDetailsSectionStates() {
    if (typeof localStorage === 'undefined') return;
    try {
      const stored = JSON.parse(localStorage.getItem('projectManager_detailsCollapsedSections') || '[]');
      if (!Array.isArray(stored)) return;
      for (const sectionId of stored) {
        const section = document.querySelector(`.details-section[data-section-id="${sectionId}"]`);
        if (!section) continue;
        section.classList.add('collapsed');
        const toggle = section.querySelector('.details-section-toggle');
        if (toggle) toggle.setAttribute('aria-expanded', 'false');
      }
    } catch {
      // Ignore storage parse failures
    }
  }

  /**
   * Show the enhanced subfolder-creation modal
   */
  showCreateSubfolderModal(parentPath = null) {
    if (!this.currentProject) {
      this.showNotification('Please select a project first', 'warning');
      return;
    }
    const basePath = [...(parentPath || this.currentPath)];
    this.subfolderTarget = { project: this.currentProject, basePath };

    // Update the current-path display in the modal
    const pathDisplay = document.getElementById('currentFolderPath');
    if (pathDisplay) {
      if (basePath && basePath.length > 0) {
        pathDisplay.textContent = `${this.currentProject.name}/${basePath.join('/')}`;
      } else {
        pathDisplay.textContent = `${this.currentProject.name} (root)`;
      }
    }

    // Clear the form
    document.getElementById('subfolderName').value = '';
    document.getElementById('subfolderIcon').value = '📁';
    document.getElementById('subfolderDescription').value = '';

    // Show the modal
    document.getElementById('createSubfolderModal').style.display = 'block';

    // Focus the name input field
    setTimeout(() => {
      document.getElementById('subfolderName').focus();
    }, 100);
  }

  /**
   * Create a subfolder from the enhanced modal
   */
  async createSubfolderFromModal() {
    const folderName = document.getElementById('subfolderName').value.trim();
    const folderIcon = document.getElementById('subfolderIcon').value;
    const folderDescription = document.getElementById('subfolderDescription').value.trim();

    if (!folderName) {
      this.showNotification('Please enter a folder name', 'warning');
      return;
    }

    if (!this.subfolderTarget || this.subfolderTarget.project !== this.currentProject) return;
    if (!this.validFolderName(folderName)) return;
    const { basePath } = this.subfolderTarget;
    const created = await this.createProjectFolder(basePath, folderName, folderIcon, folderDescription);
    if (created === undefined) return;
    this.subfolderTarget = null;
    this.closeModal('createSubfolderModal');
  }

  async createProjectFolder(basePath, folderName, folderIcon, folderDescription) {
    const newPath = [...basePath, folderName.toLowerCase()];

    const folder = {
      name: folderName,
      icon: folderIcon,
      path: newPath,
      files: [],
      description: folderDescription || null,
      created: new Date().toISOString(),
      custom: true,
      parent: basePath.length > 0 ? basePath : null,
    };

    // Check if folder already exists
    const existingFolder = this.currentProject.folders.find(f => this.arraysEqual(f.path, newPath));

    if (existingFolder) {
      this.showNotification(`Folder "${folderName}" already exists at this location`, 'warning');
      return;
    }

    this.currentProject.folders.push(folder);
    this.currentProject.modified = new Date().toISOString();

    // Auto-expand the parent folder
    if (basePath.length > 0) {
      if (!this.expandedFolders) {
        this.expandedFolders = new Set();
      }
      this.expandedFolders.add(basePath.join('/'));
    }

    // Add to project history
    if (!this.currentProject.history) {
      this.currentProject.history = [];
    }
    this.currentProject.history.unshift({
      timestamp: new Date().toISOString(),
      action: 'subfolder-created',
      description: `Created subfolder "${folderName}" (${folderIcon}) in ${basePath.length > 0 ? basePath.join('/') : 'root'}`,
    });

    const saved = await this.saveProjectAndAutoUpdateFile();
    this.renderProjectTree();
    this.renderProjectContent();
    if (saved) this.showNotification(`Subfolder "${folderName}" created successfully`, 'success');

    return saved;
  }

  /**
   * Improved addSubfolder method that uses the enhanced modal
   */
  addSubfolder() {
    this.hideContextMenus();
    if (!this.currentContextFolderPath || !this.currentProject) return;

    this.showCreateSubfolderModal(this.currentContextFolderPath);
  }

  /**
   * File context menu (single- and multi-selection aware)
   */
  showFileContextMenu(event, fileId) {
    event.preventDefault();
    this.currentContextFileId = fileId;

    if (!this.selectedFiles.has(fileId)) {
      this.selectedFiles.clear();
      this.selectedFiles.add(fileId);
      this.lastSelectedFileId = fileId;
      this.updateFileCardSelection();
      this.updateStatusBar();
      this.syncMenuState();
    }

    const menu = document.getElementById('fileContextMenu');
    if (!menu) return;

    const count = this.selectedFiles.size;
    const isMulti = count > 1;
    const header = document.getElementById('fileContextMenuHeader');
    if (header) {
      header.hidden = !isMulti;
      if (isMulti) {
        header.textContent =
          window.i18nManager?.copy?.('{{count}} files selected', { count }) ?? `${count} files selected`;
      }
    }

    menu.querySelectorAll('[data-single-only]').forEach(el => {
      el.hidden = isMulti;
    });

    const setLabel = (id, singleText, multiSource) => {
      const span = document.querySelector(`#${id} span`);
      if (!span) return;
      span.textContent = isMulti
        ? (window.i18nManager?.copy?.(multiSource, { count }) ?? multiSource.replace('{{count}}', count))
        : (window.i18nManager?.copy?.(singleText) ?? singleText);
    };
    const singleFile = !isMulti ? this.findFileById(fileId) : null;
    const openLabel = singleFile ? this.getFileOpenDescriptor(singleFile).actionLabel : 'Open in Genome Viewer';
    setLabel('fileContextOpenItem', openLabel, 'Open {{count}} Files');
    setLabel('fileContextExternalItem', 'Open with System App', 'Open {{count}} Files with System App');
    setLabel('fileContextMoveItem', 'Move to Folder...', 'Move {{count}} Files to...');
    setLabel('fileContextCutItem', 'Cut', 'Cut {{count}} Files');
    setLabel('fileContextCopyItem', 'Copy', 'Copy {{count}} Files');
    setLabel('fileContextDuplicateItem', 'Duplicate', 'Duplicate {{count}} Files');
    setLabel('fileContextRenameItem', 'Rename', 'Batch Rename {{count}} Files...');
    setLabel('fileContextCopyPathItem', 'Copy File Path', 'Copy {{count}} File Paths');
    setLabel('fileContextDeleteItem', 'Delete', 'Delete {{count}} Files...');

    this.showContextMenu(menu, event);
  }

  getContextFileIds() {
    if (this.currentContextFileId && this.selectedFiles.has(this.currentContextFileId)) {
      return Array.from(this.selectedFiles);
    }
    return this.currentContextFileId ? [this.currentContextFileId] : [];
  }

  openContextFiles() {
    const ids = this.getContextFileIds();
    if (ids.length > 1) return this.openSelectedFiles();
    if (ids.length === 1) return this.openFileInMainWindow(ids[0]);
  }

  moveContextFiles() {
    const ids = this.getContextFileIds();
    if (!ids.length) return;
    if (!this.selectedFiles.has(ids[0])) {
      this.selectedFiles = new Set(ids);
      this.updateFileCardSelection();
    }
    return this.showBatchMoveDialog();
  }

  cutContextFiles() {
    const ids = this.getContextFileIds();
    if (!ids.length) return;
    this.selectedFiles = new Set(ids);
    this.cutSelectedFiles();
  }

  copyContextFiles() {
    const ids = this.getContextFileIds();
    if (!ids.length) return;
    this.selectedFiles = new Set(ids);
    this.copySelectedFiles();
  }

  duplicateContextFiles() {
    const ids = this.getContextFileIds();
    if (ids.length > 1) return this.duplicateSelectedFiles();
    if (ids.length === 1) return this.duplicateFile(ids[0]);
  }

  renameContextFiles() {
    const ids = this.getContextFileIds();
    if (ids.length > 1) return this.showBatchRenameDialog();
    if (ids.length === 1) return this.renameFile(ids[0]);
  }

  openContextFileExternal() {
    const ids = this.getContextFileIds();
    if (!ids.length) return;
    this.selectedFiles = new Set(ids);
    return this.openInExternalEditor();
  }

  async revealFileInExplorer(fileId) {
    const file = this.findFileById(fileId);
    if (!file) return;
    const filePath = this.getFileAbsolutePath(file);
    if (!filePath) {
      this.showNotification('File path not available', 'warning');
      return;
    }
    try {
      if (window.electronAPI?.showItemInFolder) {
        const result = await window.electronAPI.showItemInFolder(filePath);
        if (result && result.success === false) {
          throw new Error(result.error || 'Could not reveal file');
        }
      } else if (window.electronAPI?.openFolderInExplorer) {
        const parentDir = ProjectUtils.getParentPath(filePath);
        const result = await window.electronAPI.openFolderInExplorer(parentDir);
        if (result && result.success === false) {
          throw new Error(result.error || 'Could not open containing folder');
        }
      } else {
        this.showNotification('File manager reveal is not available in browser mode', 'warning');
      }
    } catch (error) {
      this.showNotification(`Failed to reveal file: ${error.message}`, 'error');
    }
  }

  async copyContextFilePaths() {
    const ids = this.getContextFileIds();
    const paths = ids
      .map(id => this.findFileById(id))
      .filter(Boolean)
      .map(file => this.getFileAbsolutePath(file))
      .filter(Boolean);
    if (!paths.length) {
      this.showNotification('File path not available', 'warning');
      return;
    }
    const text = paths.join('\n');
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        area.remove();
      }
      this.showNotification(
        paths.length === 1 ? 'Copied file path to clipboard' : `Copied ${paths.length} file paths to clipboard`,
        'info'
      );
    } catch (error) {
      this.showNotification(`Failed to copy file path: ${error.message}`, 'error');
    }
  }

  deleteContextFiles() {
    const ids = this.getContextFileIds();
    if (!ids.length) return;
    if (ids.length > 1 || document.getElementById('deleteFilesModal')) {
      this.selectedFiles = new Set(ids);
      return this.deleteSelectedFiles();
    }
    return this.deleteFile(ids[0]);
  }

  hideFileContextMenu() {
    const menu = document.getElementById('fileContextMenu');
    if (menu) menu.style.display = 'none';
  }

  /**
   * File-rename method
   */
  async renameFile(fileId) {
    const file = this.findFileById(fileId);
    if (!file) return;

    // Store the file ID and file reference for later use in confirmRenameFile
    this.currentRenameFileId = fileId;
    this.currentRenameFile = file;

    // Update modal with current file name
    const currentFileNameDisplay = document.getElementById('currentFileName');
    const renameFileNameInput = document.getElementById('renameFileName');
    const diskGroup = document.getElementById('renameFileOnDiskGroup');
    const diskCheckbox = document.getElementById('renameFileOnDiskCheckbox');

    if (currentFileNameDisplay) {
      currentFileNameDisplay.textContent = file.name;
    }

    if (renameFileNameInput) {
      renameFileNameInput.value = file.name;
    }

    const canRenameOnDisk =
      typeof window.electronAPI?.renameFileInProject === 'function' &&
      this.isFileEligibleForDiskMutation(file, new Set([file]), this.currentProject);
    if (diskGroup) diskGroup.hidden = !canRenameOnDisk;
    if (diskCheckbox) diskCheckbox.checked = canRenameOnDisk;

    // Show the modal
    document.getElementById('renameFileModal').style.display = 'block';

    // Focus on the input field after a short delay
    setTimeout(() => {
      if (renameFileNameInput) {
        renameFileNameInput.focus();
        renameFileNameInput.select();
      }
    }, 100);
  }

  /**
   * Confirm rename file from modal
   */
  renameFileReference(file, newName) {
    file.name = newName;
    file.modified = new Date().toISOString();
    return this.persistProjectEdit(`File renamed to "${newName}"`);
  }

  async confirmRenameFile() {
    const newName = document.getElementById('renameFileName').value.trim();

    if (!newName) {
      this.showNotification('Please enter a file name', 'warning');
      return;
    }

    if (!this.validFolderName(newName)) {
      return;
    }

    if (!this.currentRenameFile || newName === this.currentRenameFile.name) {
      this.closeModal('renameFileModal');
      return;
    }

    try {
      const file = this.currentRenameFile;
      const diskCheckbox = document.getElementById('renameFileOnDiskCheckbox');
      const diskGroup = document.getElementById('renameFileOnDiskGroup');
      const shouldRenameOnDisk =
        Boolean(diskCheckbox?.checked) &&
        !diskGroup?.hidden &&
        typeof window.electronAPI?.renameFileInProject === 'function' &&
        this.isFileEligibleForDiskMutation(file, new Set([file]), this.currentProject);

      if (shouldRenameOnDisk) {
        const absPath = this.getFileAbsolutePath(file, this.currentProject);
        const result = await window.electronAPI.renameFileInProject(absPath, newName);
        if (!result?.success || !result.newPath) {
          throw new Error(result?.error || 'Could not rename file on disk');
        }
        this.applyRenamedDiskPath(file, result.newPath, newName);
        await this.persistProjectEdit(`File renamed to "${newName}"`);
      } else {
        await this.renameFileReference(file, newName);
      }

      // Close the modal and clean up
      this.closeModal('renameFileModal');
      this.currentRenameFileId = null;
      this.currentRenameFile = null;
    } catch (error) {
      console.error('Error renaming file:', error);
      this.showNotification(`Failed to rename file: ${error.message}`, 'error');
    }
  }

  /**
   * File-delete method
   */
  async deleteFile(fileId, deadline = Infinity) {
    const project = this.currentProject;
    const file = this.findFileById(fileId);
    if (!file) return;

    const filePath = this.getFileAbsolutePath(file);
    const isShared = () =>
      [...this.projects.values()].some(
        other =>
          [other.projectFilePath, other.xmlFilePath, other.filePath].includes(filePath) ||
          other.files?.some(entry => entry !== file && this.getFileAbsolutePath(entry, other) === filePath)
      );
    const deleteFromDisk = !isShared() && filePath && window.electronAPI?.deletePhysicalFile;
    const question = deleteFromDisk
      ? `Delete "${file.name}" from this project AND permanently delete the file at ${filePath}?`
      : `Remove "${file.name}" from this project? The file will remain on disk.`;
    if (
      !(await window.NotificationService.confirmAction(question, { deadline })) ||
      Date.now() >= deadline ||
      this.currentProject !== project ||
      this.findFileById(fileId) !== file ||
      this.getFileAbsolutePath(file) !== filePath ||
      (deleteFromDisk && isShared())
    ) {
      return;
    }

    try {
      if (deleteFromDisk) {
        const result = await window.electronAPI.deletePhysicalFile(filePath);
        if (!result?.success) throw new Error(result?.error || 'Could not delete file on disk');
      }
      project.files = project.files.filter(entry => entry !== file);
      if (this.currentProject === project) this.selectedFiles.delete(fileId);
      const saved = await this.persistProjectEdit(
        deleteFromDisk ? `Deleted "${file.name}" from project and disk` : `Removed "${file.name}" from project`,
        project
      );
      return saved && { deletedFromDisk: Boolean(deleteFromDisk) };
    } catch (error) {
      this.showNotification(`Failed to delete file: ${error.message}`, 'error');
    }
  }

  /**
   * File-copy method
   */
  async duplicateFile(fileId) {
    const file = this.findFileById(fileId);
    if (!file) return;

    try {
      const fileName = file.name;
      const fileExtension = fileName.lastIndexOf('.') > 0 ? fileName.substring(fileName.lastIndexOf('.')) : '';
      const baseName = fileExtension ? fileName.substring(0, fileName.lastIndexOf('.')) : fileName;
      const newName = `${baseName}_copy${fileExtension}`;

      const duplicatedFile = {
        ...ProjectUtils.deepClone(file),
        id: this.generateId(),
        name: newName,
        created: new Date().toISOString(),
        modified: new Date().toISOString(),
      };

      this.currentProject.files.push(duplicatedFile);
      const saved = await this.persistProjectEdit(`File reference duplicated as "${newName}"`);
      return saved && duplicatedFile;
    } catch (error) {
      console.error('Error duplicating file:', error);
      this.showNotification('Failed to duplicate file', 'error');
    }
  }

  /**
   * Enhanced folder-operation methods
   */
  async renameProject(projectId = this.currentContextProjectId || this.currentProject?.id, requestedName) {
    this.hideContextMenus();
    if (!projectId) return;

    const project = this.projects.get(projectId);
    if (!project) return;

    const newName = requestedName ?? (await this.requestText('Enter new project name:', project.name));
    if (this.projects.get(project.id) !== project) return;
    if (newName && newName.trim() && newName.trim() !== project.name) {
      project.name = newName.trim();
      project.modified = new Date().toISOString();
      if (project === this.currentProject) {
        this.renderProjectContent();
        await this.notifyProjectChange(project);
      }
      const saved = await this.saveProjectAndAutoUpdateFile(project);
      this.renderProjectTree();
      if (saved) this.showNotification(`Project renamed to "${newName}"`, 'success');
      return saved;
    }
  }

  async deleteProject() {
    this.hideContextMenus();
    if (!this.currentContextProjectId) return;

    const project = this.projects.get(this.currentContextProjectId);
    if (!project) return;

    if (confirm(`Are you sure you want to delete project "${project.name}"? This action cannot be undone.`)) {
      this.removeProject(project);
      const saved = await this.saveProjects(null);
      if (saved) this.showNotification(`Project "${project.name}" deleted`, 'success');
    }
  }

  async duplicateProject(projectId = this.currentContextProjectId || this.currentProject?.id, requestedName) {
    this.hideContextMenus();
    if (!projectId) return;

    const project = this.projects.get(projectId);
    if (!project) return;

    const newName =
      requestedName ?? (await this.requestText('Enter name for duplicated project:', project.name + ' Copy'));
    if (newName && newName.trim()) {
      // Deep-copy so the duplicate never shares files/folders/metadata arrays
      // with the original (a shallow {...project} copy mutates both projects)
      const newProject = ProjectUtils.deepClone(project);
      newProject.id = this.generateId();
      newProject.name = newName.trim();
      // The original descriptor must never be a save target for this copy.
      this.detachProjectFile(newProject);
      newProject.created = new Date().toISOString();
      newProject.modified = new Date().toISOString();

      try {
        if (!(await this.createProjectCopy(newProject, true))) return false;
      } catch (error) {
        if (requestedName) throw error;
        this.showNotification(`Could not duplicate project: ${error.message}`, 'error');
        return false;
      }
      this.projects.set(newProject.id, newProject);
      this.renderProjectTree();
      this.showNotification(`Project duplicated as "${newName}"`, 'success');
      return newProject;
    }
  }

  exportProjectAs() {
    this.hideContextMenus();
    const project = this.projects.get(this.currentContextProjectId);
    if (project) return this.exportProjectAsXML(project);
  }

  showProjectProperties() {
    this.hideContextMenus();
    if (!this.currentContextProjectId) return;

    const project = this.projects.get(this.currentContextProjectId);
    if (!project) return;

    const properties = `
Project: ${project.name}
Description: ${project.description || 'N/A'}
Location: ${project.location || 'N/A'}
Files: ${project.files?.length || 0}
Folders: ${project.folders?.length || 0}
Created: ${this.formatDate(project.created)}
Modified: ${this.formatDate(project.modified)}
        `.trim();

    alert(properties);
  }

  /**
   * Additional folder-related methods
   */
  validFolderName(name) {
    if (
      !name ||
      name === '.' ||
      name === '..' ||
      /[\\/]/.test(name) ||
      [...name].some(char => char.charCodeAt(0) < 32)
    ) {
      this.showNotification('Enter a folder name without path separators', 'warning');
      return false;
    }
    return true;
  }

  inFolder(path, root) {
    return Array.isArray(path) && root.length > 0 && root.every((segment, i) => path[i] === segment);
  }

  async renameFolder(root = this.currentContextFolderPath, requestedName) {
    this.hideContextMenus();
    const project = this.currentProject;
    if (!project || !root?.length) return;
    const folder = project.folders.find(f => this.arraysEqual(f.path, root));
    if (!folder) return;

    const name = (requestedName ?? (await this.requestText('Enter new project folder name:', folder.name)))?.trim();
    if (!name || name === folder.name || !this.validFolderName(name) || !project.folders.includes(folder)) return;
    const target = [...root.slice(0, -1), name.toLowerCase()];
    if (project.folders.some(f => f !== folder && this.arraysEqual(f.path, target))) {
      this.showNotification('A folder with that name already exists here', 'warning');
      return;
    }

    // Folder paths describe the project tree. Physical file locations stay unchanged.
    const remap = path => (this.inFolder(path, root) ? [...target, ...path.slice(root.length)] : path);
    folder.name = name;
    for (const item of project.folders) {
      if (!this.inFolder(item.path, root)) continue;
      const expanded = this.expandedFolders.delete(item.path.join('/'));
      item.path = remap(item.path);
      item.parent = item.path.length > 1 ? item.path.slice(0, -1) : null;
      if (expanded) this.expandedFolders.add(item.path.join('/'));
    }
    for (const file of project.files) file.folder = remap(file.folder);
    this.currentPath = remap(this.currentPath);
    this.currentContextFolderPath = target;
    return this.persistProjectEdit(`Folder renamed to "${name}"`);
  }

  async deleteFolder(root = this.currentContextFolderPath, deadline = Infinity) {
    this.hideContextMenus();
    const project = this.currentProject;
    if (!project || !root?.length) return;
    const folder = project.folders.find(f => this.arraysEqual(f.path, root));
    if (!folder) return;

    const snapshot = JSON.stringify([project.folders, project.files, root]);
    const removed = project.files.filter(file => this.inFolder(file.folder, root));
    if (
      !(await window.NotificationService.confirmAction(
        `Remove "${folder.name}", all subfolders and ${removed.length} file references from this project? Files remain on disk.`,
        { deadline }
      ))
    ) {
      return;
    }

    if (
      Date.now() >= deadline ||
      this.currentProject !== project ||
      JSON.stringify([project.folders, project.files, root]) !== snapshot
    ) {
      return;
    }
    for (const file of removed) this.selectedFiles.delete(file.id);
    project.files = project.files.filter(file => !this.inFolder(file.folder, root));
    project.folders = project.folders.filter(item => {
      if (!this.inFolder(item.path, root)) return true;
      this.expandedFolders.delete(item.path.join('/'));
      return false;
    });
    if (this.inFolder(this.currentPath, root)) this.currentPath = root.slice(0, -1);
    this.currentContextFolderPath = null;
    return this.persistProjectEdit(`Folder "${folder.name}" removed from project`);
  }

  addFilesToFolder() {
    this.hideContextMenus();
    if (!this.currentContextFolderPath || !this.currentProject) return;

    // Stage the target folder WITHOUT mutating currentPath — the Add Files
    // modal confirms asynchronously, and restoring currentPath early would
    // both clobber user navigation and misplace the added files.
    this.addFiles(this.currentContextFolderPath);
  }

  openFolderInExplorer() {
    this.hideContextMenus();
    if (!this.currentContextFolderPath || !this.currentProject) return;

    const folder = this.currentProject.folders.find(f => this.arraysEqual(f.path, this.currentContextFolderPath));

    if (!folder) return;

    // Resolve the folder's on-disk path and open it via the main process
    const basePath = this.currentProject.dataFolderPath || this.currentProject.location;
    if (!basePath) {
      this.showNotification('Project path not available', 'warning');
      return;
    }

    const folderPath = ProjectUtils.joinPath(basePath, folder.path.join('/'));

    if (window.electronAPI && window.electronAPI.openFolderInExplorer) {
      window.electronAPI
        .openFolderInExplorer(folderPath)
        .then(result => {
          if (result && result.success === false) {
            this.showNotification(`Failed to open folder: ${result.error || 'unknown error'}`, 'error');
          }
        })
        .catch(error => {
          console.error('Error opening folder in explorer:', error);
          this.showNotification('Failed to open folder in file explorer', 'error');
        });
      this.showNotification(`Opening folder "${folder.name}" in file explorer`, 'info');
    } else {
      this.showNotification('File explorer not available in browser mode', 'warning');
    }
  }

  /**
   * File-preview method - shows the file-preview popup
   */
  async showFilePreview(fileId) {
    const file = this.findFileById(fileId);
    if (!file) return;
    try {
      await this.previewProjectFile(file);
    } catch (error) {
      this.showNotification(`Failed to preview file: ${error.message}`, 'error');
    }
  }

  async previewProjectFile(file, deadline = Infinity) {
    const project = this.currentProject;
    const path = this.getFileAbsolutePath(file);
    const preview = window.electronAPI?.previewProjectFile ? await window.electronAPI.previewProjectFile(path) : null;
    if (preview && !preview.success) throw new Error(preview.error || 'Preview unavailable');
    if (Date.now() >= deadline) throw new Error('File preview expired');
    if (this.currentProject !== project || !project.files.includes(file) || this.getFileAbsolutePath(file) !== path) {
      throw new Error('Preview target changed');
    }
    this.createPreviewModal(file, this.detectFileType(file.name), preview);
    return preview;
  }

  /**
   * Create the file-preview modal
   */
  createPreviewModal(file, fileType, preview = null) {
    // Remove any existing preview modal
    const existingModal = document.getElementById('filePreviewModal');
    if (existingModal) {
      existingModal.remove();
    }

    // Create the preview modal
    const modal = document.createElement('div');
    modal.id = 'filePreviewModal';
    modal.dataset.previewFileId = file.id;
    modal.className = 'modal';
    modal.style.display = 'block';

    const modalContent = document.createElement('div');
    modalContent.className = 'modal-content';

    // Modal header
    const header = document.createElement('div');
    header.className = 'modal-header';

    const title = document.createElement('h3');
    title.textContent = file.name;
    title.title = file.name;

    const closeBtn = document.createElement('button');
    closeBtn.innerHTML = '×';
    closeBtn.className = 'modal-close';
    closeBtn.title = 'Close';
    closeBtn.setAttribute('data-i18n-copy-attrs', 'title');
    closeBtn.onclick = () => modal.remove();

    header.appendChild(title);
    header.appendChild(closeBtn);

    // File-info area
    const infoSection = document.createElement('div');
    infoSection.className = 'preview-info';

    infoSection.innerHTML = `
      <div><strong data-i18n-copy>Type</strong> ${ProjectUtils.escapeHtml(fileType.toUpperCase())}</div>
      <div><strong data-i18n-copy>File Size</strong> ${this.formatFileSize(preview?.size ?? file.size ?? 0)}</div>
      <div><strong data-i18n-copy>Modified</strong> ${this.formatDate(file.modified)}</div>
        `;

    // Preview-content area
    const previewContent = document.createElement('div');
    previewContent.className = 'preview-content';

    if (!preview) {
      this.generatePreviewContent(fileType, previewContent);
    } else if (preview.imageDataUrl) {
      const imgWrap = document.createElement('div');
      imgWrap.style.cssText =
        'display:flex;justify-content:center;align-items:center;padding:12px;background:var(--pm-bg-secondary,#f8fafc);border-radius:6px;max-height:360px;overflow:auto;';
      const img = document.createElement('img');
      img.src = preview.imageDataUrl;
      img.alt = file.name;
      img.style.cssText = 'max-width:100%;max-height:320px;object-fit:contain;display:block;';
      imgWrap.appendChild(img);
      previewContent.appendChild(imgWrap);
    } else if (preview.binary) {
      previewContent.textContent = 'Text preview unavailable for binary or non-UTF-8 files.';
    } else {
      const sample = document.createElement('pre');
      sample.textContent = preview.text || '(Empty file)';
      previewContent.append(sample);
      if (preview.truncated) previewContent.append('Showing the first 4 KiB only.');
    }

    // Button area
    const buttonSection = document.createElement('div');
    buttonSection.className = 'modal-footer';

    const openDescriptor = this.getFileOpenDescriptor(file);
    const openInMainBtn = document.createElement('button');
    openInMainBtn.textContent = openDescriptor.actionLabel || 'Open in Main Window';
    openInMainBtn.setAttribute('data-i18n-copy', '');
    openInMainBtn.className = 'btn btn-primary';
    openInMainBtn.onclick = () => {
      this.openFileInMainWindow(file.id);
      modal.remove();
    };

    const closeModalBtn = document.createElement('button');
    closeModalBtn.textContent = 'Close';
    closeModalBtn.setAttribute('data-i18n-copy', '');
    closeModalBtn.className = 'btn';
    closeModalBtn.onclick = () => modal.remove();

    if (openDescriptor.target !== 'external') {
      const openSystemBtn = document.createElement('button');
      openSystemBtn.textContent = 'Open with System App';
      openSystemBtn.setAttribute('data-i18n-copy', '');
      openSystemBtn.className = 'btn';
      openSystemBtn.onclick = () => {
        this.openFileWithSystemApp(file.id);
        modal.remove();
      };
      buttonSection.append(closeModalBtn, openSystemBtn, openInMainBtn);
    } else {
      buttonSection.append(closeModalBtn, openInMainBtn);
    }

    // Assemble the modal
    modalContent.appendChild(header);
    modalContent.appendChild(infoSection);
    modalContent.appendChild(previewContent);
    modalContent.appendChild(buttonSection);
    modal.appendChild(modalContent);

    // Add to the page
    document.body.appendChild(modal);

    // Close when clicking the background
    modal.onclick = e => {
      if (e.target === modal) {
        modal.remove();
      }
    };
  }

  /**
   * Generate the preview content
   */
  generatePreviewContent(fileType, container) {
    const examples = {
      fasta: `>Sequence_1
ATGCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATC
GATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATC
GATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATC
...`,

      gff: `##gff-version 3
##sequence-region ctg123 1 1497228
ctg123	.	gene	1000	9000	.	+	.	ID=gene00001;Name=EDEN
ctg123	.	mRNA	1050	9000	.	+	.	ID=mRNA00001;Parent=gene00001
ctg123	.	exon	1050	1500	.	+	.	ID=exon00001;Parent=mRNA00001
...`,

      vcf: `##fileformat=VCFv4.2
##contig=<ID=20,length=62435964>
#CHROM	POS	ID	REF	ALT	QUAL	FILTER	INFO
20	14370	rs6054257	G	A	29	PASS	NS=3;DP=14;AF=0.5
20	17330	.	T	A	3	q10	NS=3;DP=11;AF=0.017
...`,

      genbank: `LOCUS       SCU49845     5028 bp    DNA     linear   PLN 21-JUN-1999
DEFINITION  Saccharomyces cerevisiae TCP1-beta gene, partial cds; and Axl2p
ACCESSION   U49845
VERSION     U49845.1  GI:1293613
FEATURES             Location/Qualifiers
     source          1..5028
                     /organism="Saccharomyces cerevisiae"
...`,
    };

    const example = examples[fileType];
    const note = document.createElement('p');
    note.setAttribute('data-i18n-copy', '');
    note.textContent = example
      ? 'This is a format example. Open the file in the main window to see its contents.'
      : 'Open the file in the main window to see its contents.';
    container.replaceChildren(note);
    if (example) {
      const sample = document.createElement('pre');
      sample.textContent = example;
      container.append(sample);
    }
  }

  /**
   * Toggle compact tree-view mode
   */
  toggleCompactTreeMode() {
    this.compactTreeMode = !this.compactTreeMode;

    const sidebar = document.querySelector('.sidebar-content');
    const compactToggle = document.getElementById('compactTreeToggle');

    if (this.compactTreeMode) {
      sidebar.classList.add('compact-tree-mode');
      if (compactToggle) compactToggle.checked = true;
    } else {
      sidebar.classList.remove('compact-tree-mode');
      sidebar.classList.remove('ultra-compact-mode');
      if (compactToggle) compactToggle.checked = false;
      this.ultraCompactMode = false;
    }

    // Save the setting to localStorage
    this.saveTreeViewPreference();
    this.syncMenuState();

    console.log(`Tree view mode: ${this.compactTreeMode ? 'compact' : 'normal'}`);
  }

  /**
   * Toggle super-compact mode (triggered by double-clicking the compact-mode toggle button)
   */
  toggleUltraCompactMode() {
    if (!this.compactTreeMode) {
      this.toggleCompactTreeMode();
    }

    this.ultraCompactMode = !this.ultraCompactMode;
    const sidebar = document.querySelector('.sidebar-content');

    if (this.ultraCompactMode) {
      sidebar.classList.add('ultra-compact-mode');
    } else {
      sidebar.classList.remove('ultra-compact-mode');
    }

    this.saveTreeViewPreference();
    console.log(`Ultra compact mode: ${this.ultraCompactMode ? 'enabled' : 'disabled'}`);
  }

  /**
   * Save the tree-view preferences
   */
  saveTreeViewPreference() {
    const preferences = {
      compactTreeMode: this.compactTreeMode,
      ultraCompactMode: this.ultraCompactMode,
    };
    localStorage.setItem('projectManagerTreeViewPreferences', JSON.stringify(preferences));
  }

  /**
   * Load the tree-view preferences
   */
  loadTreeViewPreference() {
    try {
      const stored = localStorage.getItem('projectManagerTreeViewPreferences');
      if (stored) {
        const preferences = JSON.parse(stored);
        this.compactTreeMode = preferences.compactTreeMode || false;
        this.ultraCompactMode = preferences.ultraCompactMode || false;

        // Apply the settings to the UI
        const sidebar = document.querySelector('.sidebar-content');
        const compactToggle = document.getElementById('compactTreeToggle');

        if (this.compactTreeMode) {
          sidebar.classList.add('compact-tree-mode');
          if (compactToggle) compactToggle.checked = true;
        }

        if (this.ultraCompactMode) {
          sidebar.classList.add('ultra-compact-mode');
        }
      }
    } catch (error) {
      console.warn('Failed to load tree view preferences:', error);
      this.compactTreeMode = false;
      this.ultraCompactMode = false;
    }
  }

  /**
   * Initialize compact-mode event listeners
   */
  initializeTreeViewEvents() {
    const compactToggle = document.getElementById('compactTreeToggle');
    if (compactToggle) {
      // Double-click to toggle super-compact mode
      compactToggle.addEventListener('dblclick', () => {
        this.toggleUltraCompactMode();
      });

      // Add keyboard-shortcut support (Ctrl+Shift+T)
      document.addEventListener('keydown', event => {
        if (event.ctrlKey && event.shiftKey && event.key === 'T') {
          event.preventDefault();
          this.toggleCompactTreeMode();
        }
      });
    }

    // Load the saved settings
    this.loadTreeViewPreference();
  }

  /**
   * Toggle the header collapsed state
   */
  toggleHeaderCollapse() {
    if (!this.headerCollapsed && document.querySelector('.sidebar').style.display === 'none') this.toggleSidebar();
    this.headerCollapsed = !this.headerCollapsed;
    document.querySelector('.header').classList.toggle('header-collapsed', this.headerCollapsed);
    document.querySelector('.status-bar').classList.toggle('status-bar-collapsed', this.headerCollapsed);
    document.getElementById('headerToggle').classList.toggle('collapsed', this.headerCollapsed);
    localStorage.setItem('projectManagerHeaderCollapsed', String(this.headerCollapsed));
    this.syncMenuState();
  }

  /**
   * Initialize header-related event listeners
   */
  initializeHeaderEvents() {
    // Keyboard-shortcut support (Ctrl+Shift+H)
    document.addEventListener('keydown', event => {
      if (event.ctrlKey && event.shiftKey && event.key === 'H') {
        event.preventDefault();
        this.toggleHeaderCollapse();
      }
    });

    // Load the saved settings
    if (localStorage.getItem('projectManagerHeaderCollapsed') === 'true') this.toggleHeaderCollapse();
    if (localStorage.getItem('projectManager-detailsPanel') === 'open') this.toggleDetailsPanel();
  }

  /**
   * Shared preview cache & inline preview helpers for Details Panel and Gallery View
   */
  getFilePreviewCacheKey(file) {
    if (!file) return '';
    const absPath = this.getFileAbsolutePath(file) || file.path || file.id || '';
    return `${absPath}|${file.modified || ''}|${file.size ?? ''}`;
  }

  getCachedFilePreview(file) {
    if (!file || !this._previewCache) return null;
    const key = this.getFilePreviewCacheKey(file);
    if (!key || !this._previewCache.has(key)) return null;
    const value = this._previewCache.get(key);
    // Refresh LRU order
    this._previewCache.delete(key);
    this._previewCache.set(key, value);
    return value;
  }

  clearFilePreviewCache() {
    this._previewCache?.clear();
    this._previewInFlight?.clear();
  }

  isImagePreviewCandidate(file) {
    if (!file?.name) return false;
    const descriptor = this.getFileOpenDescriptor?.(file);
    if (descriptor && (descriptor.target === 'svg' || descriptor.target === 'image')) {
      return true;
    }
    return /\.(svg|png|jpe?g|gif|webp|bmp|ico)$/i.test(file.name);
  }

  async fetchFilePreviewData(file) {
    if (!file || file.fileExists === false) return null;
    const cached = this.getCachedFilePreview(file);
    if (cached) return cached;

    if (!window.electronAPI?.previewProjectFile) return null;
    const absPath = this.getFileAbsolutePath(file);
    if (!absPath) return null;

    const key = this.getFilePreviewCacheKey(file);
    if (this._previewInFlight?.has(key)) {
      return this._previewInFlight.get(key);
    }

    const promise = (async () => {
      try {
        const result = await window.electronAPI.previewProjectFile(absPath);
        if (result?.success) {
          if (this._previewCache.size >= (this._previewCacheMaxEntries || 80)) {
            const oldestKey = this._previewCache.keys().next().value;
            if (oldestKey !== undefined) this._previewCache.delete(oldestKey);
          }
          this._previewCache.set(key, result);
        }
        return result;
      } catch (error) {
        return { success: false, error: error?.message || 'Preview unavailable' };
      } finally {
        this._previewInFlight?.delete(key);
      }
    })();

    this._previewInFlight?.set(key, promise);
    return promise;
  }

  buildInlinePreviewNode(file, preview, { variant = 'details' } = {}) {
    const t = (text, vars) => (window.i18nManager?.copy ? window.i18nManager.copy(text, vars) : text);
    const wrap = document.createElement('div');
    wrap.className = `pm-inline-preview pm-inline-preview-${variant}`;

    if (file.fileExists === false) {
      const empty = document.createElement('div');
      empty.className = 'pm-preview-placeholder is-missing';
      empty.innerHTML = '<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span></span>';
      empty.querySelector('span').textContent = t('File not found on disk');
      wrap.appendChild(empty);
      return wrap;
    }

    if (!preview || !preview.success) {
      const placeholder = document.createElement('div');
      placeholder.className = 'pm-preview-placeholder';
      const meta = typeof ProjectUtils?.getFileIconMeta === 'function' ? ProjectUtils.getFileIconMeta(file) : null;
      const icon = document.createElement('i');
      icon.className = meta?.iconClass || 'fa-regular fa-file';
      icon.setAttribute('aria-hidden', 'true');
      if (meta?.color) icon.style.color = meta.color;
      const msg = document.createElement('span');
      msg.textContent = preview?.error || t('Preview unavailable');
      placeholder.append(icon, msg);
      wrap.appendChild(placeholder);
      return wrap;
    }

    if (preview.imageDataUrl) {
      const frame = document.createElement('div');
      frame.className = 'pm-preview-image-frame';
      const img = document.createElement('img');
      img.className = 'pm-preview-image';
      img.src = preview.imageDataUrl;
      img.alt = file.name;
      img.title = t('Enlarge preview');
      img.addEventListener('click', () => this.showFilePreview?.(file.id));

      const dimBadge = document.createElement('span');
      dimBadge.className = 'pm-preview-dim-badge';
      dimBadge.hidden = true;
      img.addEventListener('load', () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          dimBadge.textContent = `${img.naturalWidth} × ${img.naturalHeight}`;
          dimBadge.hidden = false;
        }
      });

      frame.append(img, dimBadge);
      wrap.appendChild(frame);
    } else if (preview.binary) {
      const placeholder = document.createElement('div');
      placeholder.className = 'pm-preview-placeholder pm-preview-binary';
      const meta = typeof ProjectUtils?.getFileIconMeta === 'function' ? ProjectUtils.getFileIconMeta(file) : null;
      const icon = document.createElement('i');
      icon.className = meta?.iconClass || 'fa-regular fa-file';
      icon.setAttribute('aria-hidden', 'true');
      if (meta?.color) icon.style.color = meta.color;
      const label = document.createElement('span');
      label.textContent = t('Binary file — preview unavailable');
      placeholder.append(icon, label);
      wrap.appendChild(placeholder);
    } else {
      const textWrap = document.createElement('div');
      textWrap.className = 'pm-preview-text-wrap';
      const pre = document.createElement('pre');
      pre.className = 'pm-preview-text';
      if (preview.text) {
        pre.textContent = preview.text;
      } else {
        pre.classList.add('is-empty');
        pre.textContent = t('Empty file');
      }
      textWrap.appendChild(pre);
      if (preview.truncated) {
        const foot = document.createElement('div');
        foot.className = 'pm-preview-truncated-note';
        foot.textContent = t('Showing first 4 KiB');
        textWrap.appendChild(foot);
      }
      wrap.appendChild(textWrap);
    }

    if (variant === 'details') {
      const expandBtn = document.createElement('button');
      expandBtn.type = 'button';
      expandBtn.className = 'icon-btn pm-preview-expand-btn';
      expandBtn.title = t('Enlarge preview');
      expandBtn.setAttribute('aria-label', t('Enlarge preview'));
      expandBtn.innerHTML = '<i class="fa-solid fa-up-right-and-down-left-from-center" aria-hidden="true"></i>';
      expandBtn.addEventListener('click', event => {
        event.stopPropagation();
        this.showFilePreview?.(file.id);
      });
      wrap.appendChild(expandBtn);
    }

    return wrap;
  }

  renderInlinePreviewInto(container, file, { variant = 'details', isStale = () => false } = {}) {
    if (!container || !file) return;
    const t = (text, vars) => (window.i18nManager?.copy ? window.i18nManager.copy(text, vars) : text);

    if (file.fileExists === false) {
      container.replaceChildren(this.buildInlinePreviewNode(file, null, { variant }));
      return;
    }

    const cached = this.getCachedFilePreview(file);
    if (cached) {
      container.replaceChildren(this.buildInlinePreviewNode(file, cached, { variant }));
      return;
    }

    if (!window.electronAPI?.previewProjectFile) {
      container.replaceChildren(this.buildInlinePreviewNode(file, null, { variant }));
      return;
    }

    const loading = document.createElement('div');
    loading.className = `pm-preview-loading pm-inline-preview-${variant}`;
    loading.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i><span></span>';
    loading.querySelector('span').textContent = t('Loading preview...');
    container.replaceChildren(loading);

    this.fetchFilePreviewData(file).then(preview => {
      if (isStale()) return;
      container.replaceChildren(this.buildInlinePreviewNode(file, preview, { variant }));
    });
  }

  updateSelectionInfo() {
    if (!this.detailsOpen || !this.currentProject) return;
    const selection = document.getElementById('selectionInfo');
    if (!selection) return;
    const selected = this.currentProject.files.filter(file => this.selectedFiles.has(file.id));

    const badge = document.getElementById('selectionCountBadge');
    if (badge) {
      badge.textContent = String(selected.length);
      badge.hidden = selected.length === 0;
    }
    const clearBtn = document.getElementById('detailsClearSelectionBtn');
    if (clearBtn) {
      clearBtn.disabled = selected.length === 0;
    }

    if (!selected.length) {
      this._detailsPreviewToken += 1;
      const empty = document.createElement('p');
      empty.className = 'details-empty-note';
      empty.setAttribute('data-i18n-copy', '');
      empty.textContent = window.i18nManager?.copy?.('No files selected') ?? 'No files selected';
      selection.replaceChildren(empty);
      return;
    }

    const t = (text, vars) => (window.i18nManager?.copy ? window.i18nManager.copy(text, vars) : text);

    if (selected.length === 1) {
      const file = selected[0];
      const detectedType = this.detectFileType(file.name);
      const fileTypeKey = (file.type && file.type !== 'unknown' ? file.type : null) || detectedType;
      const iconMeta = typeof ProjectUtils?.getFileIconMeta === 'function' ? ProjectUtils.getFileIconMeta(file) : null;
      const typeInfo = this.fileTypes?.[fileTypeKey];
      const missing = file.fileExists === false;
      const isInternal = file.locationKind === 'internal';
      const card = document.createElement('div');
      card.className = 'details-file-card';

      const header = document.createElement('div');
      header.className = 'details-file-header';

      const icon = document.createElement('span');
      icon.className = `file-icon-small${iconMeta?.type ? ` file-type-${iconMeta.type}` : ''}${missing ? ' is-missing' : ''}`;
      icon.style.setProperty(
        '--file-color',
        missing ? 'var(--pm-danger)' : iconMeta?.color || typeInfo?.color || 'var(--pm-text-secondary)'
      );
      if (iconMeta) {
        const fa = document.createElement('i');
        fa.className = iconMeta.iconClass;
        fa.setAttribute('aria-hidden', 'true');
        const lbl = document.createElement('span');
        lbl.className = 'file-badge-label';
        lbl.textContent = iconMeta.label;
        icon.append(fa, lbl);
      } else {
        icon.textContent = missing ? '!' : typeInfo?.icon || 'FILE';
      }

      const titleWrap = document.createElement('div');
      titleWrap.className = 'details-file-title-wrap';

      const nameEl = document.createElement('strong');
      nameEl.className = 'details-file-name';
      nameEl.textContent = file.name;
      nameEl.title = file.name;

      const pills = document.createElement('div');
      pills.className = 'details-file-pills';

      const typePill = document.createElement('span');
      typePill.className = 'details-pill';
      typePill.textContent = String(
        (iconMeta && iconMeta.type && iconMeta.type !== 'unknown' ? iconMeta.label || iconMeta.type : fileTypeKey) ||
          'unknown'
      ).toUpperCase();
      pills.appendChild(typePill);

      const statusPill = document.createElement('span');
      statusPill.className = `details-pill${missing ? ' missing' : isInternal ? ' internal' : ''}`;
      statusPill.textContent = missing ? t('Missing') : isInternal ? t('Project file') : t('External');
      pills.appendChild(statusPill);

      titleWrap.append(nameEl, pills);
      header.append(icon, titleWrap);

      const previewContainer = document.createElement('div');
      previewContainer.className = 'details-inline-preview';
      previewContainer.dataset.previewFileId = file.id;

      const meta = document.createElement('dl');
      meta.className = 'details-meta-grid';
      const folderLabel = Array.isArray(file.folder) && file.folder.length ? file.folder.join(' / ') : '/';
      const rows = [
        [t('Size'), this.formatFileSize(Number(file.size) || 0)],
        [t('Folder'), folderLabel],
      ];
      if (file.modified) {
        rows.push([t('Modified'), this.formatDate(file.modified)]);
      }
      if (file.path) {
        rows.push([t('Path'), file.path]);
      }
      for (const [k, v] of rows) {
        const dt = document.createElement('dt');
        dt.textContent = k;
        const dd = document.createElement('dd');
        dd.textContent = v;
        dd.title = v;
        meta.append(dt, dd);
      }

      const quickBar = document.createElement('div');
      quickBar.className = 'details-file-quick-bar';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'btn btn-sm';
      openBtn.disabled = missing;
      openBtn.innerHTML = `<i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i><span></span>`;
      openBtn.querySelector('span').textContent = t('Open');
      openBtn.addEventListener('click', () => this.openFileInMainWindow?.(file.id));

      const previewBtn = document.createElement('button');
      previewBtn.type = 'button';
      previewBtn.className = 'btn btn-sm';
      previewBtn.disabled = missing;
      previewBtn.innerHTML = `<i class="fa-regular fa-eye" aria-hidden="true"></i><span></span>`;
      previewBtn.querySelector('span').textContent = t('Preview');
      previewBtn.addEventListener('click', () => this.showFilePreview?.(file.id));

      quickBar.append(openBtn, previewBtn);

      if (file.absolutePath || file.path) {
        const revealBtn = document.createElement('button');
        revealBtn.type = 'button';
        revealBtn.className = 'btn btn-sm';
        revealBtn.innerHTML = `<i class="fa-regular fa-folder-open" aria-hidden="true"></i><span></span>`;
        revealBtn.querySelector('span').textContent = t('Reveal');
        revealBtn.addEventListener('click', () => this.revealFileInExplorer?.(file.id));
        quickBar.appendChild(revealBtn);
      }

      card.append(header, previewContainer, meta, quickBar);
      selection.replaceChildren(card);

      const token = ++this._detailsPreviewToken;
      this.renderInlinePreviewInto(previewContainer, file, {
        variant: 'details',
        isStale: () => token !== this._detailsPreviewToken || !previewContainer.isConnected,
      });
      return;
    }

    this._detailsPreviewToken += 1;

    const size = selected.reduce((sum, file) => sum + (Number(file.size) || 0), 0);
    const multiCard = document.createElement('div');
    multiCard.className = 'details-multi-card';

    const multiHeader = document.createElement('div');
    multiHeader.className = 'details-multi-header';

    const label = document.createElement('strong');
    if (window.i18nManager) {
      window.i18nManager.bindMessage(label, '{{count}} files selected', { count: selected.length });
    } else {
      label.textContent = `${selected.length} files selected`;
    }

    const sizeEl = document.createElement('span');
    sizeEl.className = 'details-multi-size';
    sizeEl.textContent = this.formatFileSize(size);
    multiHeader.append(label, sizeEl);

    const typeCounts = new Map();
    for (const file of selected) {
      const key = String(file.type || this.detectFileType(file.name) || 'unknown').toUpperCase();
      typeCounts.set(key, (typeCounts.get(key) || 0) + 1);
    }
    const chips = document.createElement('div');
    chips.className = 'details-multi-chips';
    for (const [typeName, typeCount] of [...typeCounts.entries()].sort((a, b) => b[1] - a[1])) {
      const chip = document.createElement('span');
      chip.className = 'details-pill';
      chip.textContent = `${typeName} · ${typeCount}`;
      chips.appendChild(chip);
    }

    const previewList = document.createElement('ul');
    previewList.className = 'details-multi-preview';
    const maxPreview = 4;
    for (const file of selected.slice(0, maxPreview)) {
      const li = document.createElement('li');
      const nameSpan = document.createElement('span');
      nameSpan.className = 'details-multi-preview-name';
      nameSpan.textContent = file.name;
      nameSpan.title = file.name;
      const sizeSpan = document.createElement('span');
      sizeSpan.className = 'details-multi-preview-size';
      sizeSpan.textContent = this.formatFileSize(Number(file.size) || 0);
      li.append(nameSpan, sizeSpan);
      previewList.appendChild(li);
    }
    if (selected.length > maxPreview) {
      const more = document.createElement('li');
      more.className = 'details-multi-preview-more';
      const remaining = selected.length - maxPreview;
      more.textContent = window.i18nManager?.copy?.('+ {{count}} more', { count: remaining }) ?? `+ ${remaining} more`;
      previewList.appendChild(more);
    }

    multiCard.append(multiHeader, chips, previewList);
    selection.replaceChildren(multiCard);
  }

  updateDetailsPanel() {
    if (!this.detailsOpen || !this.currentProject) return;
    this.updateSelectionInfo();
    const stats = this.calculateProjectStatistics();
    document.getElementById('totalFilesCount').textContent = stats.totalFiles;
    document.getElementById('totalSizeValue').textContent = this.formatFileSize(stats.totalSize);
    document.getElementById('fileTypesCount').textContent = Object.keys(stats.fileTypes).length;
    const distribution = document.getElementById('fileTypeDistribution');
    distribution.replaceChildren();
    const total = Math.max(1, stats.totalFiles);
    for (const [type, count] of Object.entries(stats.fileTypes).sort((a, b) => b[1] - a[1])) {
      const row = document.createElement('div');
      row.className = 'details-dist-row';
      const color = this.fileTypes?.[type]?.color || 'var(--pm-accent)';
      row.style.setProperty('--type-color', color);
      row.style.setProperty('--bar-pct', `${Math.max(4, Math.round((count / total) * 100))}%`);

      const dot = document.createElement('span');
      dot.className = 'details-dist-dot';
      dot.setAttribute('aria-hidden', 'true');

      const name = document.createElement('dt');
      name.textContent = type.toUpperCase();

      const value = document.createElement('dd');
      value.textContent = String(count);

      const track = document.createElement('div');
      track.className = 'details-dist-track';
      const fill = document.createElement('span');
      fill.className = 'details-dist-fill';
      track.appendChild(fill);

      row.append(dot, name, value, track);
      distribution.appendChild(row);
    }
  }

  toggleDetailsPanel() {
    const detailsPanel = document.getElementById('detailsPanel');
    if (!detailsPanel) return;
    this.detailsOpen = !this.detailsOpen;
    detailsPanel.hidden = !this.detailsOpen;
    const detailsSplitter = document.getElementById('detailsSplitter');
    if (detailsSplitter) {
      detailsSplitter.hidden = !this.detailsOpen;
    }
    document.getElementById('detailsPanelToggle').checked = this.detailsOpen;
    document.getElementById('detailsButton').setAttribute('aria-pressed', String(this.detailsOpen));
    if (this.detailsOpen) {
      this.initializeDetailsSplitter();
      this.applyDetailsPanelWidth();
    }
    this.updateDetailsPanel();
    if (this.detailsOpen) this.renderProjectTimeline().catch(() => {});
    localStorage.setItem('projectManager-detailsPanel', this.detailsOpen ? 'open' : 'closed');
    this.syncMenuState();
  }

  /**
   * Release every file lock recorded on project files. Called from the
   * window's beforeunload handler — must never reject.
   */
  async unlockAllProjectFiles() {
    if (!window.electronAPI || !window.electronAPI.unlockProjectFile) return;

    const unlockTasks = [];
    this.projects.forEach(project => {
      (project.files || []).forEach(file => {
        const lockId = file.lockInfo && file.lockInfo.lockId;
        if (!lockId) return;

        const filePath = this.getFileAbsolutePath(file);
        if (!filePath) return;

        unlockTasks.push(
          window.electronAPI
            .unlockProjectFile(filePath, lockId)
            .then(() => {
              delete file.lockInfo;
            })
            .catch(error => {
              console.warn(`Failed to unlock file ${file.name}:`, error);
            })
        );
      });
    });

    if (unlockTasks.length > 0) {
      await Promise.allSettled(unlockTasks);
    }
  }

  markProjectAsModified(project = this.currentProject) {
    this.persistence.markProjectAsModified(project);
  }

  /**
   * Reflect the dirty state on the save buttons (stable `.btn-save-project`
   * selector) and on the dedicated status-bar indicator.
   */
  updateSaveButtonState() {
    const listSaveFailed = this.persistence.projectListSaveState === 'failed';
    const hasChanges = listSaveFailed || !!this.currentProject?.hasUnsavedChanges;

    document.querySelectorAll('.btn-save-project').forEach(btn => {
      btn.setAttribute('data-i18n-copy', '');
      btn.setAttribute('data-i18n-copy-attrs', 'title');
      btn.title = hasChanges
        ? 'Save project - You have unsaved changes (Ctrl/Cmd+S)'
        : 'Save current project (Ctrl/Cmd+S)';
      btn.classList.toggle('has-unsaved-changes', hasChanges);
    });

    const indicator = document.getElementById('saveStateIndicator');
    if (indicator) {
      indicator.setAttribute('data-i18n-copy', '');
      indicator.textContent = listSaveFailed ? '● Project changes not saved' : hasChanges ? '● Unsaved changes' : '';
    }
    this.syncMenuState();
  }

  async openProjectChats() {
    if (!this.currentProject) return;
    try {
      const result = await window.ipcRenderer.invoke('workspace-chat:set-visible', {
        visible: true,
        projectId: this.currentProject.id,
      });
      if (!result?.success) throw new Error(result?.error || 'Workspace unavailable');
    } catch (error) {
      this.showNotification(`Could not open project chats: ${error.message}`, 'error');
    }
  }

  /**
   * Notify the rest of the app (main window, genomic-data downloader, ...)
   * about the currently active project.
   */
  async notifyProjectChange(project) {
    if (!project || !window.electronAPI || !window.electronAPI.setActiveProject) return;

    try {
      const projectInfo = {
        id: project.id,
        name: project.name,
        location: project.location,
        dataFolderPath:
          project.dataFolderPath ||
          (project.location && project.name ? ProjectUtils.joinPath(project.location, project.name) : null),
        projectFilePath: project.projectFilePath || project.xmlFilePath || project.filePath || null,
      };

      await window.electronAPI.setActiveProject(projectInfo);
    } catch (error) {
      console.error('Error notifying project change:', error);
    }
  }
}

// Ensure the class is available globally
if (typeof window !== 'undefined') {
  window.ProjectManagerWindow = ProjectManagerWindow;
}
