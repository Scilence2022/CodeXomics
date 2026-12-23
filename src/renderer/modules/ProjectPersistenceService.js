/* global ProjectUtils, ProjectXMLHandler */
/**
 * Coordinates project files and the project list for one Project Manager.
 * The window owns the current selection and the views. Save attempts and
 * edit revisions live here so pending writes stay bound to their project.
 */
class ProjectPersistenceService {
  constructor(manager, api = window.electronAPI) {
    this.manager = manager;
    this.api = api;
    this.projectListLoadFailed = false;
    this.projectListSaveAttempt = 0;
    this.projectListSaveState = 'idle';
    this.projectRevisions = new WeakMap();
    this.catalogVersions = new Map();
    this.catalogQueue = Promise.resolve();
    this.pendingChanges = new Map();
    this.pendingRecent = [];
  }

  async saveProjectAsXML(
    isAutoSave = false,
    forceDialog = false,
    project = this.manager.currentProject,
    destination = null
  ) {
    if (!project) return null;
    const revision = this.projectRevisions.get(project);
    const { api } = this;
    try {
      const existingPath = project.projectFilePath || project.xmlFilePath;
      const direct = !destination && !forceDialog && existingPath && api?.saveProjectFileDirect;
      // The loader uses the extension to choose its parser. Preserve legacy
      // JSON on direct writes, and use the current XML format for Save As.
      const json = direct && ProjectUtils.detectProjectFormat(existingPath) === 'json';
      const content = json
        ? JSON.stringify({ ...project, hasUnsavedChanges: false }, null, 2)
        : (this.manager.xmlHandler ??= new ProjectXMLHandler()).projectToXML(project);
      const suggested = project.xmlFileName?.replace(/\.(json|genomeproj)$/i, '.GAI') || `${project.name}.prj.GAI`;
      // Under one interprocess lock, reject stale edits before replacing the
      // manifest, then publish the matching catalog entry.
      const coordinated = this.backend === 'sqlite' && api?.patchProjectCatalog;
      if (coordinated || (direct && api.patchProjectCatalog && this.catalogVersions.has(project.id))) {
        const snapshot = JSON.parse(JSON.stringify({ ...project, hasUnsavedChanges: false }));
        delete snapshot.justLoaded;
        const manifest = { id: project.id, content };
        if (!direct) {
          const choice = destination
            ? { success: true, filePath: destination }
            : await api.chooseProjectSavePath(suggested);
          if (choice?.canceled) return null;
          if (!choice?.success || !choice.filePath) throw new Error(choice?.error || 'Missing project destination');
          manifest.destination = choice.filePath;
          manifest.createOnly = Boolean(destination);
        }
        if (!(await this.saveProjects(snapshot, false, manifest))) {
          project.hasUnsavedChanges = true;
          return null;
        }
        if (!direct) {
          project.projectFilePath = project.xmlFilePath = manifest.destination;
          project.xmlFileName = ProjectUtils.getBaseName(manifest.destination);
          if (project.filePath) project.filePath = manifest.destination;
          if (this.manager.currentProject === project) await this.manager.notifyProjectChange(project);
          await this.updateRecentProjectsMenu();
        }
        if (this.projectRevisions.get(project) === revision) {
          project.hasUnsavedChanges = false;
          delete project.justLoaded;
          if (this.manager.currentProject === project) {
            this.manager.updateSaveButtonState();
            if (!isAutoSave) this.manager.showNotification('Project saved successfully', 'success');
          }
        } else if (!(await this.saveProjects(project))) return null;
        return manifest.destination || existingPath;
      }
      const result = destination
        ? await api.saveProjectFileDirect(destination, content, true)
        : direct
          ? await api.saveProjectFileDirect(existingPath, content)
          : await api.saveProjectFile(suggested, content);
      if (result?.canceled) return null;
      if (!result?.success || !result.filePath) throw new Error(result?.error || 'Project file was not saved');

      // Direct writes never redirect a later Save As to the old destination.
      if (!direct) {
        project.projectFilePath = result.filePath;
        project.xmlFilePath = result.filePath;
        project.xmlFileName = ProjectUtils.getBaseName(result.filePath);
        if (project.filePath) project.filePath = result.filePath;
      }
      if (this.projectRevisions.get(project) === revision) {
        project.hasUnsavedChanges = false;
        delete project.justLoaded;
        if (this.manager.currentProject === project) this.manager.updateSaveButtonState();
      }
      if (!direct && this.manager.currentProject === project) await this.manager.notifyProjectChange(project);
      // Persist the final destination and dirty state, including edits that
      // arrived while the file write was pending.
      if (!(await this.saveProjects(project))) return null;
      if (!isAutoSave && this.manager.currentProject === project && !project.hasUnsavedChanges) {
        this.manager.showNotification('Project saved successfully', 'success');
      }
      return result.filePath;
    } catch (error) {
      if (!destination) project.hasUnsavedChanges = true;
      if (this.manager.currentProject === project) this.manager.updateSaveButtonState();
      this.manager.showNotification(`Failed to save project "${project.name}": ${error.message}`, 'error');
      if (destination) throw error;
      return null;
    }
  }

  stageRemoval(id) {
    if (this.api?.patchProjectCatalog) this.pendingChanges.set(id, null);
    this.pendingRecent = this.pendingRecent.filter(item => item !== id);
  }

  async commitCatalog(project, recentOnly, manifest, reopen) {
    if (project && !manifest) this.pendingChanges.set(project.id, project);
    const ids = recentOnly ? [] : [...this.pendingChanges.keys()];
    const changes = manifest
      ? [{ id: project.id, project }]
      : ids.map(id => ({ id, project: this.pendingChanges.get(id) }));
    if (reopen && project) {
      const entry = changes.find(change => change.id === project.id);
      if (entry) entry.reopen = true;
    }
    const actions = this.pendingRecent.splice(0);
    if (
      project &&
      !this.catalogVersions.has(project.id) &&
      !actions.length &&
      this.manager.recentProjects.includes(project.id)
    ) {
      actions.push(project.id);
    }
    const commit = async () => {
      const recent = actions.length
        ? { clear: actions.includes(null), touch: actions.slice(actions.lastIndexOf(null) + 1) }
        : null;
      try {
        const result = await this.api.patchProjectCatalog({
          changes: changes.map(change => ({ ...change, expected: this.catalogVersions.get(change.id) ?? null })),
          recent,
          manifest,
        });
        if (!result?.success) {
          if (manifest && result?.revisions?.[manifest.id]) {
            this.catalogVersions.set(manifest.id, result.revisions[manifest.id]);
          }
          throw new Error(result?.error || 'Project storage returned no result');
        }
        for (const { id, project: record } of changes) {
          if (record) this.catalogVersions.set(id, result.revisions[id]);
          else this.catalogVersions.delete(id);
          if (this.pendingChanges.get(id) === record) this.pendingChanges.delete(id);
        }
        this.manager.recentProjects = result.recentProjects.filter(id => this.manager.projects.has(id));
      } catch (error) {
        if (changes.length && !manifest) {
          this.pendingRecent.unshift(...actions.filter(id => id === null || this.manager.projects.has(id)));
        }
        throw error;
      }
    };
    const write = this.catalogQueue.then(commit);
    this.catalogQueue = write.catch(() => {});
    await write;
  }

  async saveProjects(project = null, recentOnly = false, manifest = null, reopen = false) {
    const attempt = ++this.projectListSaveAttempt;
    this.projectListSaveState = 'pending';
    try {
      if (this.api?.patchProjectCatalog) {
        await this.commitCatalog(project, recentOnly, manifest, reopen);
      } else {
        const projectsData = {
          projects: Object.fromEntries(this.manager.projects),
          recentProjects: this.manager.recentProjects,
          lastSaved: new Date().toISOString(),
        };

        if (this.api && this.api.saveProjectsData) {
          const result = await this.api.saveProjectsData(projectsData);
          if (!result?.success) {
            throw new Error(result?.error || 'Project storage returned no result');
          }
        } else {
          // In a browser environment, save to localStorage
          localStorage.setItem('genomeExplorer_projects', JSON.stringify(projectsData));
        }
      }

      if (attempt === this.projectListSaveAttempt) {
        this.projectListSaveState = this.pendingChanges.size ? 'failed' : 'saved';
        this.manager.updateSaveButtonState();
        await this.updateRecentProjectsMenu();
      }
      return true;
    } catch (error) {
      console.error('Error saving projects:', error);
      if (attempt === this.projectListSaveAttempt) {
        this.projectListSaveState = 'failed';
        this.manager.updateSaveButtonState();
        this.manager.showNotification(
          `Could not save project changes: ${error.message}. Press Ctrl/Cmd+S to retry.`,
          'error'
        );
      }
      return false;
    }
  }

  async saveProjectAndAutoUpdateFile(project = this.manager.currentProject) {
    const needsFile = project?.projectFilePath || project?.xmlFilePath;
    if (!needsFile) return this.saveProjects(project);
    this.markProjectAsModified(project);
    const saved = await this.saveProjectAsXML(true, false, project);
    if (!saved && project.hasUnsavedChanges && !this.catalogVersions.has(project.id)) await this.saveProjects(project);
    return Boolean(saved);
  }

  async loadProjects() {
    if (this.projectListSaveState === 'failed' || this.projectListSaveState === 'pending') {
      this.manager.showNotification('Save your current project changes before reloading the project list', 'warning');
      return false;
    }
    try {
      const attempt = this.projectListSaveAttempt;
      let projectsData = null;
      let versions = new Map();

      if (this.api && this.api.loadProjectsData) {
        const result = await this.api.loadProjectsData();
        if (!result?.success) throw new Error(result?.error || 'Project storage returned no result');
        if (result.data) {
          projectsData = JSON.parse(result.data);
          this.backend = result.backend;
          versions = new Map(Object.entries(result.revisions || {}));
        }
      } else {
        // In a browser environment, load from localStorage
        const data = localStorage.getItem('genomeExplorer_projects');
        if (data) {
          projectsData = JSON.parse(data);
        }
      }

      // A save started during the read. Its in-memory state is newer.
      if (attempt !== this.projectListSaveAttempt) return false;
      if (projectsData) {
        const { projects, recentProjects = [] } = projectsData;
        if (!projects || typeof projects !== 'object' || Array.isArray(projects) || !Array.isArray(recentProjects)) {
          throw new Error('Invalid project list');
        }
        const next = new Map(Object.entries(projects));
        for (const [id, project] of next) {
          if (!project || typeof project !== 'object' || Array.isArray(project)) {
            throw new Error('Invalid project record');
          }
          // Earlier Save As versions updated only xmlFilePath.
          if (project.xmlFilePath) project.projectFilePath = project.xmlFilePath;
          project.id = id;
        }
        // Keep live references (including staged imports and edits) attached to the list.
        for (const [id, project] of this.manager.projects) {
          if (project === this.manager.currentProject || project.hasUnsavedChanges) {
            next.set(id, project);
            if (this.catalogVersions.has(id)) versions.set(id, this.catalogVersions.get(id));
          }
        }
        this.catalogVersions = versions;
        this.manager.projects = next;
        this.manager.recentProjects = [...new Set(recentProjects)].filter(id => next.has(id)).slice(0, 10);

        // Update the menu with recent projects
        await this.updateRecentProjectsMenu();
      }

      this.projectListLoadFailed = false;
      console.log(`Loaded ${this.manager.projects.size} projects`);
      return true;
    } catch (error) {
      this.projectListLoadFailed = true;
      console.error('Error loading projects:', error);
      this.manager.showNotification(`Could not load the project list: ${error.message}`, 'error');
      return false;
    }
  }

  /**
   * Add to recent projects
   */
  addToRecentProjects(projectId) {
    if (this.api?.patchProjectCatalog) this.pendingRecent.push(projectId);
    this.manager.recentProjects = this.manager.recentProjects.filter(id => id !== projectId);
    this.manager.recentProjects.unshift(projectId);
    this.manager.recentProjects = this.manager.recentProjects.slice(0, 10); // keep only the 10 most recent
  }

  /**
   * Clear recent projects
   */
  async clearRecentProjects() {
    if (this.api?.patchProjectCatalog) this.pendingRecent.push(null);
    this.manager.recentProjects = [];
    if (!(await this.saveProjects())) return;
    this.manager.showNotification('Recent projects cleared', 'success');
    return true;
  }

  /**
   * Update the recent-projects menu
   */
  async updateRecentProjectsMenu() {
    try {
      if (!this.api || !this.api.updateRecentProjects) {
        return;
      }

      // Convert recent project IDs to project objects with needed info
      const recentProjectsData = this.manager.recentProjects
        .map(id => this.manager.projects.get(id))
        .filter(project => project != null)
        .map(project => ({
          id: project.id,
          name: project.name,
          filePath: project.projectFilePath || project.xmlFilePath || project.filePath,
          location: project.location,
        }));

      await this.api.updateRecentProjects(recentProjectsData);
      console.log('Recent projects menu updated');
    } catch (error) {
      console.error('Error updating recent projects menu:', error);
    }
  }

  /**
   * Mark project as modified
   */
  markProjectAsModified(project = this.manager.currentProject) {
    if (!project) return;
    this.projectRevisions.set(project, (this.projectRevisions.get(project) || 0) + 1);
    project.hasUnsavedChanges = true;
    project.modified = new Date().toISOString();
    if (this.manager.currentProject === project) this.manager.updateSaveButtonState();
  }
}

if (typeof window !== 'undefined') window.ProjectPersistenceService = ProjectPersistenceService;
if (typeof module !== 'undefined' && module.exports) module.exports = ProjectPersistenceService;
