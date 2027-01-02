/* global ProjectUtils */
// One queue per Project Manager. All callers operate on the same live selection
// and clipboard, and an individual call waits for the associated save to finish.
class ProjectManagerTool {
  constructor(manager) {
    this.manager = manager;
    this.tail = Promise.resolve();
  }

  execute(input, deadline = Infinity, defaultProjectId = null) {
    const run = async () => {
      const m = this.manager;
      const { action } = input;
      let targetId;
      const receipt = () => {
        const activeProjectId = m.currentProject?.id ?? null;
        return targetId !== undefined && targetId !== activeProjectId
          ? { projectId: targetId, activeProjectId }
          : { projectId: activeProjectId };
      };
      try {
        await m.ready;
        if (m.persistence.projectListLoadFailed && !['refresh', 'help', 'set_view'].includes(action)) {
          throw new Error('Project list could not be read. Check storage and use refresh before proceeding.');
        }
        if (Date.now() >= deadline) throw new Error('Project action expired before it started');
        // When invoked from a ChatBox bound to a project and Project Manager has
        // no active project selected yet, activate the bound project automatically.
        const skipAutoSelect = [
          'select_project',
          'create_project',
          'open_project',
          'list_projects',
          'list_recent',
          'describe_actions',
        ];
        if (
          !m.currentProject &&
          defaultProjectId &&
          !skipAutoSelect.includes(action) &&
          (input.projectId === undefined || input.projectId === defaultProjectId) &&
          m.projects?.has?.(defaultProjectId)
        ) {
          await m.selectProject(defaultProjectId);
        }
        if (action !== 'select_project' && input.projectId !== undefined && input.projectId !== m.currentProject?.id) {
          throw new Error('Active project changed. Check state and select_project first.');
        }
        // Capture after automatic selection and validation. Project lifecycle
        // commands intentionally return the resulting selection.
        const changesSelection = [
          'select_project',
          'open_project',
          'create_project',
          'restore',
          'duplicate_project',
          'close_project',
          'delete_project',
          'archive',
        ].includes(action);
        if (!changesSelection) targetId = m.currentProject?.id;
        const result = await this.run(input, deadline);
        return { success: true, action, ...receipt(), ...result };
      } catch (error) {
        return { success: false, action, ...receipt(), error: error.message };
      }
    };
    this.tail = this.tail.then(run, run);
    return this.tail;
  }

  page(items, { offset = 0, limit = 50 }, format = item => item) {
    const end = offset + limit;
    return {
      total: items.length,
      nextOffset: end < items.length ? end : null,
      items: items.slice(offset, end).map(format),
    };
  }

  projectInfo(project) {
    if (!project) return null;
    const { id, name, description, location, dataFolderPath, created, modified } = project;
    return {
      id,
      name,
      description,
      location,
      dataFolderPath,
      created,
      modified,
      projectFilePath: project.projectFilePath || project.xmlFilePath || null,
      lastOpened: project.metadata?.lastOpened,
      unsaved: Boolean(project.hasUnsavedChanges),
      files: project.files?.length ?? 0,
      folders: project.folders?.length ?? 0,
      ...(project.template ? { template: project.template } : {}),
      ...(project.primers?.length ? { primers: project.primers.length } : {}),
      ...(project.strains?.length ? { strains: project.strains.length } : {}),
      ...(project.constructs?.length ? { constructs: project.constructs.length } : {}),
      ...(project.samples?.length ? { samples: project.samples.length } : {}),
    };
  }

  fileInfo(file, project = this.manager.currentProject) {
    const { id, name, type, size, modified, fileExists } = file;
    return {
      id,
      name,
      type,
      size,
      modified,
      fileExists,
      folder: file.folder?.join('/') || '/',
      path: this.manager.getFileAbsolutePath(file, project),
      selected: this.manager.currentProject === project && this.manager.selectedFiles.has(id),
    };
  }

  required(value, key) {
    if (!value?.trim()) throw new Error('Specify ' + key);
    return value;
  }

  name(value) {
    const name = this.required(value, 'name').trim();
    if (!this.manager.validFolderName(name)) throw new Error('Invalid name');
    return name;
  }

  folder(value) {
    if (value === '/') return [];
    const parts = this.required(value, 'folder').split('/');
    const m = this.manager;
    if (
      parts.some(part => !m.validFolderName(part)) ||
      !m.currentProject.folders.some(folder => m.arraysEqual(folder.path, parts))
    ) {
      throw new Error('Invalid folder. Use a path from list_folders or / for root.');
    }
    return parts;
  }

  saved(result) {
    if (result === false) throw new Error('Could not save changes. Check state before retrying.');
    if (!result) throw new Error('Operation cancelled or could not be completed');
    return result;
  }

  checked(result) {
    if (!result?.success) throw new Error(result?.error || 'Desktop operation failed');
    return result;
  }

  view() {
    const m = this.manager;
    const sidebar = document.querySelector('.sidebar');
    return {
      view: m.currentViewMode,
      sortBy: m.sortBy,
      sortDirection: m.sortDirection,
      query: document.getElementById('searchBox').value,
      showHiddenFiles: m.showHiddenFiles,
      showFileExtensions: m.showFileExtensions,
      sidebar: sidebar.style.display !== 'none',
      sidebarWidth: parseInt(sidebar.style.width, 10) || 0,
      header: !m.headerCollapsed,
      details: m.detailsOpen,
      simpleMode: m.isCompactMode,
      treeDensity: m.ultraCompactMode ? 'ultra' : m.compactTreeMode ? 'compact' : 'normal',
    };
  }

  setView(input) {
    const m = this.manager;
    const current = this.view();
    if (input.sidebar === false && (input.header === false || (input.simpleMode ?? current.simpleMode))) {
      throw new Error('Keep the sidebar visible when hiding the header or using simple mode');
    }
    if (input.simpleMode === false && m.isCompactMode) m.toggleCompactMode();
    const sidebar = input.simpleMode || input.header === false ? true : input.sidebar;
    if (sidebar !== undefined && sidebar !== current.sidebar) m.toggleSidebar();
    if (input.simpleMode && !m.isCompactMode) m.toggleCompactMode();
    if (input.header !== undefined && input.header === m.headerCollapsed) m.toggleHeaderCollapse();
    if (input.details !== undefined && input.details !== m.detailsOpen) m.toggleDetailsPanel();
    if (input.treeDensity) {
      if ((input.treeDensity !== 'normal') !== m.compactTreeMode) m.toggleCompactTreeMode();
      if ((input.treeDensity === 'ultra') !== m.ultraCompactMode) m.toggleUltraCompactMode();
    }
    if (input.sidebarWidth !== undefined) {
      const style = document.querySelector('.sidebar').style;
      const pixels = Math.max(200, Math.min(input.sidebarWidth, Math.floor(window.innerWidth / 2)));
      style.flexBasis = style.width = input.sidebarWidth ? pixels + 'px' : '';
      if (input.sidebarWidth) localStorage.setItem('projectManager_sidebarWidth', style.width);
      else localStorage.removeItem('projectManager_sidebarWidth');
    }
    if (input.query !== undefined) {
      document.getElementById('searchBox').value = input.query;
      m.searchTerm = input.query.toLowerCase();
    }
    if (input.view) m.setViewMode(input.view);
    if (input.sortBy) m.sortBy = input.sortBy;
    if (input.sortDirection) m.sortDirection = input.sortDirection;
    if (input.showFileExtensions !== undefined) m.showFileExtensions = input.showFileExtensions;
    if (input.showHiddenFiles !== undefined) m.showHiddenFiles = input.showHiddenFiles;
    m.renderProjectContent();
    return { settings: this.view() };
  }

  async run(input, deadline) {
    const m = this.manager;
    const api = window.electronAPI;
    const project = m.currentProject;
    const { action, projectId, filePath } = input;
    switch (action) {
      case 'state':
        return {
          project: this.projectInfo(project),
          projectCount: m.projects.size,
          unsaved:
            ['failed', 'pending'].includes(m.persistence.projectListSaveState) ||
            [...m.projects.values()].some(p => p.hasUnsavedChanges),
          folder: m.currentPath.join('/') || '/',
          expanded: m.expandedProjects.has(project?.id),
          listSaveState: m.persistence.projectListSaveState,
          selection: this.page([...m.selectedFiles], input),
          clipboard: m.clipboard && { operation: m.clipboard.operation, count: m.clipboard.files.length },
          previewFileId: document.getElementById('filePreviewModal')?.dataset.previewFileId ?? null,
          settings: this.view(),
        };
      case 'set_view':
        return this.setView(input);
      case 'list_projects':
      case 'list_recent': {
        const projects =
          action === 'list_recent'
            ? m.recentProjects.map(id => m.projects.get(id)).filter(Boolean)
            : [...m.projects.values()];
        return this.page(projects, input, p => this.projectInfo(p));
      }
      case 'clear_recent':
        this.saved(await m.clearRecentProjects());
        return {};
      case 'select_project':
        if (!m.projects.has(this.required(projectId, 'projectId'))) throw new Error('Unknown projectId');
        this.saved(await m.selectProject(projectId));
        if (m.currentProject?.id !== projectId) throw new Error('Active project changed');
        return { project: this.projectInfo(m.currentProject) };
      case 'create_project': {
        const name = this.name(input.name);
        const location = input.location ?? m.defaultProjectsDir ?? (await api.getDocumentsPath());
        this.required(location, 'location');
        const created = await m.createProject({
          name,
          location,
          description: input.description ?? '',
          template: input.template,
        });
        return { project: this.projectInfo(created) };
      }
      case 'open_project': {
        if (!/\.(gai|xml|json|genomeproj)$/i.test(filePath)) throw new Error('Specify a project filePath');
        const result = await m.loadProjectFromFile(filePath, { automated: true, newWindow: input.newWindow });
        if (!result) throw new Error('Opening projects is unavailable');
        return { ...result, project: this.projectInfo(m.currentProject) };
      }
      case 'restore': {
        if (!/\.json$/i.test(filePath)) throw new Error('Specify a .json backup filePath');
        const backup = this.checked(await api.loadProjectFile(filePath));
        this.saved(await m.restoreProjectData(JSON.parse(backup.content)));
        return { project: this.projectInfo(m.currentProject) };
      }
      case 'close_preview':
        document.getElementById('filePreviewModal')?.remove();
        return { closed: true };
      case 'refresh':
        if (!(await m.loadProjects())) throw new Error('Could not refresh projects');
        m.renderProjectTree();
        if (project) {
          if (m.currentProject !== project) throw new Error('Active project changed');
          await m.checkFilesExistence(true);
          if (m.currentProject !== project || !(await m.scanAndAddNewFiles())) {
            throw new Error('Project scan failed or interrupted');
          }
          m.renderProjectContent();
        }
        return { projectCount: m.projects.size, project: this.projectInfo(m.currentProject) };
      case 'help': {
        const topics = {
          help: 'showHelp',
          shortcuts: 'showKeyboardShortcuts',
          guide: 'showUserGuide',
          formats: 'showFileFormatsInfo',
          practices: 'showBestPractices',
          about: 'showAbout',
          preferences: 'showPreferences',
        };
        const topic = input.topic ?? 'help';
        if (!Object.hasOwn(topics, topic)) throw new Error('Unknown help topic');
        return { text: m[topics[topic]](true) };
      }
      case 'draft_feedback':
      case 'draft_issue': {
        const message = this.required(input.description, 'description');
        return {
          draft: await (action === 'draft_feedback' ? m.sendFeedback(message) : m.reportIssue(message)),
          sent: false,
        };
      }
    }

    if (!project && action === 'save' && m.persistence.projectListSaveState === 'failed') {
      this.saved(await m.saveProjects());
      return { savedProjectList: true };
    }
    if (!project) throw new Error('No active project. Use list_projects and select_project first.');
    if (['delete_project', 'archive', 'delete_folder', 'remove_files', 'delete_file'].includes(action)) {
      this.required(projectId, 'projectId');
    }
    switch (action) {
      case 'list_experiments':
      case 'experiment_history':
      case 'list_experiment_protocols':
      case 'create_experiment':
      case 'revise_experiment':
      case 'open_experiment':
      case 'submit_experiment_review':
      case 'export_experiment_report':
        return m.experiments.handleAction(input, this.page.bind(this));
      case 'list_primers':
      case 'save_primer':
      case 'delete_primer':
      case 'list_primer_pairs':
      case 'save_primer_pair':
      case 'delete_primer_pair':
      case 'list_strains':
      case 'save_strain':
      case 'delete_strain':
      case 'list_constructs':
      case 'save_construct':
      case 'delete_construct':
      case 'list_samples':
      case 'save_sample':
      case 'delete_sample':
        return m.registries.handleAction(input, this.page.bind(this));
      case 'properties':
        return { project: this.projectInfo(project) };
      case 'close_project':
        if ((await m.closeCurrentProject()) === false) throw new Error('Could not clear active project');
        return { closedProjectId: project.id };
      case 'rename_project':
        if (project.name !== this.name(input.name)) this.saved(await m.renameProject(project.id, input.name));
        return { project: this.projectInfo(project) };
      case 'duplicate_project':
        return { duplicate: this.projectInfo(this.saved(await m.duplicateProject(project.id, this.name(input.name)))) };
      case 'delete_project':
        this.saved(await m.deleteCurrentProject(deadline));
        return { removedProjectId: project.id };
      case 'save':
      case 'save_as': {
        if (action === 'save_as' && !/\.(gai|xml)$/i.test(filePath)) {
          throw new Error('Specify a new .GAI or .xml filePath');
        }
        if (action === 'save' && !project.projectFilePath && !project.xmlFilePath) {
          throw new Error('Use save_as with a new filePath first');
        }
        if (action === 'save') project.modified = new Date().toISOString();
        const savedPath = await m.persistence.saveProjectAsXML(
          false,
          false,
          project,
          action === 'save_as' ? filePath : null
        );
        return { filePath: this.saved(savedPath), unsaved: Boolean(project.hasUnsavedChanges) };
      }
      case 'export':
        if (!/\.(xml|json)$/i.test(filePath)) throw new Error('Specify a new .xml or .json filePath');
        return {
          filePath: this.saved(
            await m.exportProjectCopy(project, /\.json$/i.test(filePath) ? 'json' : 'xml', filePath)
          ),
        };
      case 'backup':
      case 'archive':
        if (!/\.json$/i.test(filePath)) throw new Error('Specify a new .json filePath');
        this.saved(await (action === 'archive' ? m.archiveProject(filePath, deadline) : m.backupProject(filePath)));
        return { filePath, archived: action === 'archive' };
      case 'statistics':
        return { statistics: m.calculateProjectStatistics() };
      case 'analyze': {
        const groups = m.smartFileClassification(project.files);
        return {
          statistics: m.calculateProjectStatistics(),
          classification: Object.fromEntries(Object.entries(groups).map(([key, files]) => [key, files.length])),
        };
      }
      case 'list_folders':
        return this.page(project.folders, input, folder => ({
          name: folder.name,
          path: folder.path.join('/'),
          description: folder.description,
          expanded: m.expandedFolders.has(folder.path.join('/')),
        }));
      case 'create_folder': {
        const parent = this.folder(input.folder ?? (m.currentPath.join('/') || '/'));
        const name = this.name(input.name);
        this.saved(await m.createProjectFolder(parent, name, input.icon || '📁', input.description));
        return { folder: [...parent, name.toLowerCase()].join('/') };
      }
      case 'rename_folder':
      case 'delete_folder': {
        const root = this.folder(input.folder);
        if (!root.length) throw new Error('Cannot rename or delete root');
        if (action === 'delete_folder') {
          this.saved(await m.deleteFolder(root, deadline));
          return { removedFolder: input.folder };
        }
        const name = this.name(input.name);
        this.saved(await m.renameFolder(root, name));
        return { folder: [...root.slice(0, -1), name.toLowerCase()].join('/') };
      }
      case 'navigate':
        m.navigateToFolder(this.folder(input.folder));
        return { folder: input.folder };
      case 'expand':
      case 'collapse': {
        const path = this.folder(input.folder ?? '/');
        const expanded = action === 'expand';
        if (path.length) {
          const key = path.join('/');
          if (expanded) {
            m.expandedProjects.add(project.id);
            for (let i = 1; i < path.length; i++) m.expandedFolders.add(path.slice(0, i).join('/'));
          }
          if (expanded !== m.expandedFolders.has(key)) m.toggleFolderExpansion(key, path);
        } else if (expanded !== m.expandedProjects.has(project.id)) m.toggleProjectExpansion(project.id);
        m.renderProjectTree();
        return { expanded };
      }
      case 'reveal_folder': {
        const folder = this.folder(input.folder ?? '/');
        const base = this.required(project.dataFolderPath || project.location, 'project location');
        const path = folder.length ? ProjectUtils.joinPath(base, folder.join('/')) : base;
        this.checked(await api.openFolderInExplorer(path));
        return { path };
      }
      default:
        return this.files(input, project, deadline);
    }
  }

  select(ids) {
    const m = this.manager;
    m.selectedFiles = new Set(ids);
    m.updateFileCardSelection();
    m.updateStatusBar();
  }

  async files(input, project, deadline) {
    const m = this.manager;
    const { action, fileIds, query, folder } = input;
    const api = window.electronAPI;
    switch (action) {
      case 'list_files':
      case 'find_files': {
        if (action === 'find_files') this.required(query, 'query');
        const path = folder === undefined ? null : this.folder(folder);
        const term = query?.toLowerCase();
        const candidates =
          input.scope === 'visible'
            ? m.getCurrentFolderFiles().filter(file => m.matchesFileFilter(file))
            : input.scope === 'selected'
              ? project.files.filter(file => m.selectedFiles.has(file.id))
              : project.files;
        const sortOptions =
          input.sortBy || input.sortDirection
            ? {
                sortBy: input.sortBy || m.sortBy,
                sortDirection:
                  input.sortDirection ||
                  (input.sortBy === 'modified' || input.sortBy === 'size'
                    ? 'desc'
                    : input.sortBy
                      ? 'asc'
                      : m.sortDirection),
              }
            : null;
        const sortedFiles = m.sortFiles(
          candidates.filter(
            file =>
              (!path || m.arraysEqual(file.folder || [], path)) && (!term || file.name.toLowerCase().includes(term))
          ),
          sortOptions
        );
        const artifacts = window.ProjectArtifacts?.index(
          project.files.map(file => ({
            id: file.id,
            name: file.name,
            path: file.absolutePath || file.path,
            folder: file.folder?.join('/') || '/',
          }))
        );
        // When searching by query without an explicit sort order, prioritize canonical
        // source files (and exact stem/name matches) ahead of generated versioned
        // artifacts so source genomes/plasmids are not buried behind historical outputs.
        let files = sortedFiles;
        if (term && !sortOptions && artifacts?.size) {
          const cleanTerm = term.replace(/\.+$/, '');
          const rankFile = file => {
            const art = artifacts.get(file.id);
            if (art) return art.status === 'current' ? 3 : 4;
            const lower = String(file.name || '').toLowerCase();
            const stem = lower.replace(/\.[^.]+$/, '');
            if (lower === term || (cleanTerm && stem === cleanTerm)) return 0;
            if (lower.startsWith(term)) return 1;
            return 2;
          };
          files = sortedFiles
            .map((file, idx) => ({ file, idx, rank: rankFile(file) }))
            .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
            .map(entry => entry.file);
        }
        if (action === 'find_files') this.select(files.map(file => file.id));
        const pageInput = input.limit === undefined ? { ...input, limit: 12 } : input;
        return this.page(files, pageInput, file => {
          const info = this.fileInfo(file);
          const artifact = artifacts?.get(file.id);
          if (artifact) info.artifact = artifact;
          return info;
        });
      }
      case 'add_files': {
        if (!input.filePaths?.length) throw new Error('Specify filePaths');
        const path = this.folder(folder ?? (m.currentPath.join('/') || '/'));
        const result = await m.importProjectFiles(input.filePaths, path, input.handling ?? 'reference', project);
        if (!result) throw new Error('File import unavailable');
        const { added, saved, failures } = result;
        if (!saved || added.length !== input.filePaths.length) {
          return {
            success: false,
            error:
              failures?.[0]?.error ||
              (added.length < input.filePaths.length
                ? 'Some files could not be read'
                : 'Could not save imported files'),
            failures: failures || [],
            added,
            saved,
          };
        }
        return { added, saved };
      }
      case 'select_all':
        m.selectAllFiles();
        return { selected: m.selectedFiles.size };
      case 'clear_selection':
        m.clearSelection();
        return { selected: 0 };
      case 'paste': {
        if (!m.clipboard?.files?.length) throw new Error('Clipboard is empty');
        if (folder !== undefined) m.navigateToFolder(this.folder(folder));
        const count = m.clipboard.files.length;
        this.saved(await m.pasteFiles());
        return { count };
      }
      case 'replace_names':
        this.required(query, 'query');
        if (
          input.replacement === undefined ||
          project.files.some(
            file =>
              file.name.includes(query) &&
              !m.validFolderName(file.name.replaceAll(query, () => input.replacement).trim())
          )
        ) {
          throw new Error('Invalid replacement');
        }
        return this.changed(await m.findAndReplaceInFileNames(query, input.replacement));
      case 'organize_by_type':
        return this.changed(await m.autoOrganizeFiles());
      case 'group_by_date':
        return this.changed(await m.groupFilesByDate());
      case 'clean_empty_folders':
        return this.changed(await m.cleanEmptyFolders());
      case 'validate_files':
        await m.checkFilesExistence(true);
        if (m.currentProject !== project) throw new Error('Active project changed');
        m.renderProjectTree();
        m.renderProjectContent();
        return {
          checked: project.files.length,
          missing: this.page(
            project.files.filter(file => !file.fileExists),
            input,
            file => this.fileInfo(file)
          ),
        };
      case 'check_integrity':
        return { checked: project.files.length, issues: this.page(m.checkFileIntegrity(true), input) };
      case 'find_duplicates':
        return this.page(m.findDuplicateFiles(true), input, group => ({
          name: group[0].name,
          count: group.length,
          fileIds: group.slice(0, 100).map(file => file.id),
        }));
    }

    if (['select_files', 'delete_file', 'remove_files'].includes(action) && !fileIds?.length) {
      throw new Error('Specify fileIds');
    }
    const ids = fileIds ?? [...m.selectedFiles];
    const wanted = new Set(ids);
    const files = project.files.filter(file => wanted.has(file.id));
    if (
      !ids.length ||
      wanted.size !== ids.length ||
      files.length !== ids.length ||
      new Set(files.map(file => file.id)).size !== ids.length
    ) {
      throw new Error('Specify valid, distinct fileIds from list_files');
    }
    if (['select_files', 'cut', 'copy', 'remove_files', 'batch_rename', 'move_files'].includes(action)) {
      const target = action === 'move_files' ? this.folder(folder) : null;
      if (action === 'batch_rename') this.name(this.required(input.pattern, 'pattern'));
      this.select(ids);
      if (action === 'cut') m.cutSelectedFiles();
      if (action === 'copy') m.copySelectedFiles();
      if (action === 'remove_files') {
        this.saved(await m.batchDeleteFiles(deadline));
        if (project.files.some(file => wanted.has(file.id))) throw new Error('Project removal could not be verified');
        return { count: ids.length, removedFileIds: ids, deletedFromDisk: false };
      }
      if (action === 'batch_rename') this.saved(await m.batchRenameFiles(input.pattern));
      if (action === 'move_files') this.saved(await m.moveSelectedFiles({ name: folder, path: target }));
      return { count: ids.length };
    }

    if (ids.length !== 1) throw new Error('Specify exactly one file ID in fileIds');
    const [file] = files;
    switch (action) {
      case 'rename_file':
        this.saved(await m.renameFileReference(file, this.name(input.name)));
        return { file: this.fileInfo(file, project) };
      case 'duplicate_file':
        return { file: this.fileInfo(this.saved(await m.duplicateFile(file.id)), project) };
      case 'delete_file': {
        const result = this.saved(await m.deleteFile(file.id, deadline));
        if (project.files.some(entry => entry.id === file.id)) throw new Error('Project deletion could not be verified');
        return { ...result, removedFileIds: [file.id] };
      }
      case 'preview_file': {
        const preview = await m.previewProjectFile(file, deadline);
        const info = this.fileInfo(file);
        if (!preview) {
          if (input.includeText) throw new Error('File contents unavailable');
          return { file: info, preview: { kind: 'format_example' } };
        }
        const result = { kind: preview.binary ? 'binary' : 'text', size: preview.size, truncated: preview.truncated };
        if (input.includeText && !preview.binary) {
          if (
            !(await window.NotificationService.confirmAction(
              `Share up to 4 KiB of text from this file with the AI tool caller?\n${info.path}`,
              { deadline }
            ))
          ) {
            return { success: false, canceled: true, error: 'File sharing cancelled' };
          }
          if (
            Date.now() >= deadline ||
            m.currentProject !== project ||
            !project.files.includes(file) ||
            this.fileInfo(file).path !== info.path
          ) {
            throw new Error('File preview expired or target changed');
          }
          result.text = preview.text;
        }
        return { file: info, preview: result };
      }
      case 'open_file':
      case 'open_external': {
        const path = m.getFileAbsolutePath(file);
        if (!path) throw new Error('No file path');
        if (action === 'open_external') {
          if (
            !(await window.NotificationService.confirmAction(
              'Open this file with its default external application?\n' + path,
              { deadline }
            )) ||
            m.currentProject !== project ||
            !project.files.includes(file) ||
            m.getFileAbsolutePath(file) !== path ||
            Date.now() >= deadline
          ) {
            throw new Error('External open cancelled');
          }
          this.checked(await api.openFileInExternalEditor(path));
        } else {
          const opened = this.checked(
            await (input.newWindow
              ? api.createNewMainWindow(path)
              : typeof api.openProjectFile === 'function'
                ? api.openProjectFile(path, file.folder ? { folder: file.folder } : {})
                : api.openFileInMainWindow(path))
          );
          return {
            requested: true,
            path,
            newWindow: Boolean(input.newWindow),
            windowId: opened.windowId,
            ...(opened.target ? { target: opened.target } : {}),
            ...(opened.viewer ? { viewer: opened.viewer } : {}),
            ...(opened.documentId ? { documentId: opened.documentId } : {}),
          };
        }
        return { requested: true, path };
      }
      default:
        throw new Error('Unsupported project action');
    }
  }

  // Organization and replacement commands can legitimately find nothing to change.
  changed(result) {
    if (result === false) this.saved(result);
    return { changed: Boolean(result) };
  }
}

if (typeof window !== 'undefined') window.ProjectManagerTool = ProjectManagerTool;
if (typeof module !== 'undefined' && module.exports) module.exports = ProjectManagerTool;
