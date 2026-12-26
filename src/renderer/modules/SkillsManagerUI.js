'use strict';
// @ts-check
/**
 * SkillsManagerUI - Theme-native 3-pane Agent Skills Workbench.
 *
 * Lets scientists browse, filter, enable/disable, inspect structured workflows,
 * explore read-only experiment catalogs (with Protocol Manager cross-links),
 * preview sanitized Markdown guides & bundled resources, inspect registry
 * diagnostics, and author/fork/validate/import/export user skills.
 */
class SkillsManagerUI {
  constructor() {
    this.api = typeof window !== 'undefined' ? window.electronAPI : null;
    this.snapshot = null;
    this.toolNames = null; // Set<string> from tool-registry snapshot (best-effort)
    this.templates = [];
    this.disabledIds = new Set();
    this.detailCache = new Map();
    this.rawCache = new Map();
    this.resourceCache = new Map();

    this.view = 'all'; // 'all' | 'enabled' | 'disabled' | 'builtin' | 'user' | 'catalogs' | 'diagnostics' | 'category:<name>'
    this.formatFilter = '';
    this.requirementFilter = '';
    this.query = '';
    this.selectedId = null;
    this.selectedExperimentId = null;
    this.selectedResource = null;
    this.detailTab = 'overview'; // 'overview' | 'workflow' | 'catalog' | 'guide' | 'edit'
    this.isNewMode = false;
    this.selectedTemplateId = null;
    this.editorDirty = false;
    this.lastValidation = null;

    this._initFromUrl();
    this.bindEvents();
    this.refreshAll();
  }

  _initFromUrl() {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search || '');
    const skillId = params.get('skillId');
    const category = params.get('category');
    const view = params.get('view');
    const tab = params.get('tab');

    if (category) this.view = `category:${category}`;
    else if (view) this.view = view;
    if (skillId) this.selectedId = skillId;
    if (tab && ['overview', 'workflow', 'catalog', 'guide', 'edit'].includes(tab)) {
      this.detailTab = tab;
    }
  }

  esc(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  setStatus(message) {
    const el = document.getElementById('smStatusText');
    if (el) el.textContent = String(message || '');
  }

  confirmDiscardIfDirty() {
    if (!this.editorDirty) return true;
    const msg = 'Discard unsaved edits in the skill editor?';
    const localized = window.i18nManager?.copy?.(msg) ?? msg;
    const confirmed = window.confirm(localized);
    if (confirmed) this.editorDirty = false;
    return confirmed;
  }

  bindEvents() {
    document.getElementById('smSidebarToggleBtn')?.addEventListener('click', () => {
      const ws = document.getElementById('smWorkspace');
      const btn = document.getElementById('smSidebarToggleBtn');
      if (!ws || !btn) return;
      const collapsed = ws.classList.toggle('sidebar-collapsed');
      btn.classList.toggle('active', !collapsed);
    });

    document.querySelectorAll('[data-sm-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (this.isNewMode && !this.confirmDiscardIfDirty()) return;
        this.isNewMode = false;
        this.view = btn.dataset.smView;
        this.updateSidebarActive();
        this.renderList();
        if (this.view === 'diagnostics') {
          this.renderDiagnosticsPane();
        } else {
          this.renderDetail();
        }
      });
    });

    document.getElementById('smFormatFilter')?.addEventListener('change', e => {
      this.formatFilter = e.target.value;
      this.renderList();
    });

    document.getElementById('smRequirementFilter')?.addEventListener('change', e => {
      this.requirementFilter = e.target.value;
      this.renderList();
    });

    document.getElementById('smSearchInput')?.addEventListener('input', e => {
      this.query = e.target.value.trim().toLowerCase();
      this.renderList();
    });

    document.querySelectorAll('[data-detail-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextTab = btn.dataset.detailTab;
        if (nextTab === this.detailTab && !this.isNewMode) return;
        if (this.detailTab === 'edit' && !this.confirmDiscardIfDirty()) return;
        this.isNewMode = false;
        this.detailTab = nextTab;
        this.updateDetailTabs();
        this.renderDetail();
      });
    });

    document.getElementById('smNewSkillBtn')?.addEventListener('click', async () => {
      if (!this.confirmDiscardIfDirty()) return;
      await this.ensureTemplatesLoaded();
      this.isNewMode = true;
      this.editorDirty = false;
      this.lastValidation = null;
      this.detailTab = 'edit';
      if (!this.selectedTemplateId && this.templates.length) {
        this.selectedTemplateId = this.templates[0].id;
      }
      this.renderNewSkillEditor();
    });

    document.getElementById('smImportBtn')?.addEventListener('click', async () => {
      if (!this.api?.importSkill) return;
      const res = await this.api.importSkill({});
      if (res?.canceled) return;
      if (res?.success) {
        if (res.snapshot) this.snapshot = res.snapshot;
        this.clearCaches();
        if (res.skill?.id) {
          this.selectedId = res.skill.id;
          this.isNewMode = false;
          this.detailTab = 'overview';
        }
        this.renderAll();
        this.setStatus(`Imported skill '${res.skill?.id || ''}'.`);
      } else {
        this.setStatus(`Import failed: ${res?.error || 'unknown error'}`);
      }
    });

    document.getElementById('smExportBtn')?.addEventListener('click', async () => {
      if (!this.api?.exportSkill || !this.selectedId) {
        this.setStatus('Select a skill to export.');
        return;
      }
      const res = await this.api.exportSkill({ skillId: this.selectedId });
      if (res?.canceled) return;
      if (res?.success) {
        this.setStatus(`Exported '${this.selectedId}' to ${res.filePath || 'file'}.`);
      } else {
        this.setStatus(`Export failed: ${res?.error || 'unknown error'}`);
      }
    });

    document.getElementById('smOpenFolderBtn')?.addEventListener('click', async () => {
      const res = await this.api?.openUserSkillsFolder?.();
      if (res && !res.success) {
        this.setStatus(res.error || 'Could not open user skills folder.');
      }
    });

    document.getElementById('smReloadBtn')?.addEventListener('click', async () => {
      this.clearCaches();
      const snapshot = await this.api?.reloadSkillRegistry?.();
      if (snapshot) this.snapshot = snapshot;
      await this.loadDisabledIds();
      this.renderAll();
      this.setStatus('Skill registry reloaded.');
    });

    this.api?.onSkillRegistryUpdated?.(snapshot => {
      if (snapshot && typeof snapshot === 'object') {
        this.snapshot = snapshot;
        this.clearCaches();
        this.renderAll();
      }
    });

    if (typeof window !== 'undefined' && window.ipcRenderer?.on) {
      window.ipcRenderer.on('workspace-chat:config-changed', (_event, payload) => {
        if (payload?.type !== 'skills-changed') return;
        const ids = payload.detail?.disabledIds;
        if (!Array.isArray(ids)) return;
        this.disabledIds = new Set(ids.filter(id => typeof id === 'string'));
        this.renderAll();
      });
    }

    this.api?.onSkillsManagerFocusFilter?.(opts => {
      if (!this.confirmDiscardIfDirty()) return;
      this.isNewMode = false;
      if (opts?.skillId) {
        this.view = 'all';
        this.formatFilter = '';
        this.requirementFilter = '';
        this.query = '';
        const search = document.getElementById('smSearchInput');
        if (search) search.value = '';
        this.selectedId = opts.skillId;
        this.selectedExperimentId = null;
      }
      if (opts?.category) this.view = `category:${opts.category}`;
      else if (opts?.view) this.view = opts.view;
      if (opts?.tab && ['overview', 'workflow', 'catalog', 'guide', 'edit'].includes(opts.tab)) {
        this.detailTab = opts.tab;
      }
      this.renderAll();
    });
  }

  clearCaches() {
    this.detailCache.clear();
    this.rawCache.clear();
    this.resourceCache.clear();
  }

  async loadDisabledIds() {
    try {
      if (typeof window.ipcRenderer?.invoke === 'function') {
        const loaded = await window.ipcRenderer.invoke('config:load', 'preferences');
        const configured = loaded?.success ? loaded.data?.skills?.disabledIds : null;
        if (Array.isArray(configured)) {
          this.disabledIds = new Set(configured.filter(id => typeof id === 'string'));
          return;
        }
      }
    } catch {
      /* Fallback empty */
    }
    this.disabledIds = new Set();
  }

  async persistDisabledIds() {
    const ids = [...this.disabledIds];
    try {
      if (typeof window.ipcRenderer?.invoke === 'function') {
        const loaded = await window.ipcRenderer.invoke('config:load', 'preferences');
        const current = (loaded?.success && loaded.data && typeof loaded.data === 'object' ? loaded.data : {}) || {};
        current.skills = {
          ...(current.skills && typeof current.skills === 'object' ? current.skills : {}),
          disabledIds: ids,
        };
        const saved = await window.ipcRenderer.invoke('config:save', 'preferences', current);
        if (saved?.success === false) {
          throw new Error(saved.error || 'Failed to save skill preferences');
        }
        await window.ipcRenderer.invoke('workspace-chat:broadcast-config-changed', {
          type: 'skills-changed',
          detail: { disabledIds: ids },
        });
      }
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  async toggleSkillEnabled(skillId, enabled) {
    const had = this.disabledIds.has(skillId);
    if (enabled) this.disabledIds.delete(skillId);
    else this.disabledIds.add(skillId);

    const res = await this.persistDisabledIds();
    if (!res.success) {
      if (had) this.disabledIds.add(skillId);
      else this.disabledIds.delete(skillId);
      this.setStatus(`Could not update '${skillId}': ${res.error}`);
    } else {
      this.setStatus(`${enabled ? 'Enabled' : 'Disabled'} skill '${skillId}'.`);
    }
    this.renderCounts();
    this.renderList();
    if (!this.isNewMode && this.selectedId === skillId && this.view !== 'diagnostics') {
      this.renderDetailHeaderQuickActions(this.getSkillById(skillId));
    }
  }

  async ensureTemplatesLoaded() {
    if (this.templates.length > 0) return this.templates;
    try {
      const res = await this.api?.listSkillTemplates?.();
      if (res?.success && Array.isArray(res.templates)) {
        this.templates = res.templates;
      }
    } catch {
      this.templates = [];
    }
    return this.templates;
  }

  async loadToolRegistryNames() {
    try {
      const snap = await this.api?.getToolRegistrySnapshot?.();
      if (snap?.toolsByName && typeof snap.toolsByName === 'object') {
        this.toolNames = new Set(Object.keys(snap.toolsByName));
      } else if (Array.isArray(snap?.tools)) {
        this.toolNames = new Set(snap.tools.map(t => t.name).filter(Boolean));
      }
    } catch {
      this.toolNames = null;
    }
  }

  async refreshAll() {
    await Promise.all([
      this.loadDisabledIds(),
      this.loadToolRegistryNames(),
      (async () => {
        if (this.api?.getSkillRegistrySnapshot) {
          this.snapshot = await this.api.getSkillRegistrySnapshot();
        }
      })(),
    ]);
    this.renderAll();
  }

  getAllSkills() {
    const raw = Array.isArray(this.snapshot?.skills) ? this.snapshot.skills : [];
    return raw.map(skill => ({ ...skill, enabled: !this.disabledIds.has(skill.id) }));
  }

  getSkillById(skillId) {
    if (!skillId) return null;
    return this.getAllSkills().find(s => s.id === skillId) || null;
  }

  getDiagnostics() {
    return (this.snapshot?.diagnostics || []).filter(d => d && (d.severity === 'error' || d.severity === 'warning'));
  }

  getFilteredSkills() {
    let skills = this.getAllSkills();
    if (this.view === 'enabled') skills = skills.filter(s => s.enabled);
    else if (this.view === 'disabled') skills = skills.filter(s => !s.enabled);
    else if (this.view === 'builtin') skills = skills.filter(s => s.isBuiltIn);
    else if (this.view === 'user') skills = skills.filter(s => !s.isBuiltIn);
    else if (this.view === 'catalogs') skills = skills.filter(s => Boolean(s.experimentCatalog));
    else if (this.view.startsWith('category:')) {
      const cat = this.view.slice('category:'.length);
      skills = skills.filter(s => (s.category || 'general') === cat);
    }

    if (this.formatFilter) {
      skills = skills.filter(s => s.format === this.formatFilter);
    }
    if (this.requirementFilter === 'genome') {
      skills = skills.filter(s => s.requiresGenome);
    } else if (this.requirementFilter === 'network') {
      skills = skills.filter(s => s.requiresNetwork);
    }

    if (this.query) {
      skills = skills.filter(skill =>
        [
          skill.id,
          skill.name,
          skill.description,
          skill.category,
          ...(skill.tags || []),
          ...(skill.triggers || []),
          ...(skill.toolsUsed || []),
        ]
          .join(' ')
          .toLowerCase()
          .includes(this.query)
      );
    }
    return skills;
  }

  renderAll() {
    this.renderCounts();
    this.renderCategories();
    this.updateSidebarActive();
    this.renderList();
    if (this.isNewMode) {
      this.renderNewSkillEditor();
    } else if (this.view === 'diagnostics') {
      this.renderDiagnosticsPane();
    } else {
      const current = this.getSkillById(this.selectedId);
      if (!current) {
        const list = this.getFilteredSkills();
        this.selectedId = list[0]?.id || null;
      }
      this.renderDetail();
    }
  }

  renderCounts() {
    const all = this.getAllSkills();
    const enabled = all.filter(s => s.enabled).length;
    const disabled = all.length - enabled;
    const builtin = all.filter(s => s.isBuiltIn).length;
    const user = all.length - builtin;
    const catalogs = all.filter(s => s.experimentCatalog).length;
    const diagnostics = this.getDiagnostics();
    const errorCount = diagnostics.filter(d => d.severity === 'error').length;

    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val);
    };

    setText('smCountAll', all.length);
    setText('smCountEnabled', enabled);
    setText('smCountDisabled', disabled);
    setText('smCountBuiltin', builtin);
    setText('smCountUser', user);
    setText('smCountCatalogs', catalogs);
    setText('smCountDiagnostics', diagnostics.length);

    const diagBadge = document.getElementById('smCountDiagnostics');
    if (diagBadge) {
      diagBadge.classList.toggle('sm-badge-error', errorCount > 0);
      diagBadge.classList.toggle('sm-badge-warn', errorCount === 0 && diagnostics.length > 0);
    }

    const topStats = document.getElementById('smTopStats');
    if (topStats) {
      const parts = [`${all.length} installed`, `${enabled} enabled`, `${user} user`];
      if (diagnostics.length > 0) parts.push(`${diagnostics.length} diagnostic${diagnostics.length === 1 ? '' : 's'}`);
      topStats.textContent = parts.join(' · ');
    }
  }

  renderCategories() {
    const container = document.getElementById('smCategoryList');
    if (!container) return;

    const counts = new Map();
    for (const skill of this.getAllSkills()) {
      const cat = skill.category || 'general';
      counts.set(cat, (counts.get(cat) || 0) + 1);
    }

    const sorted = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    if (!sorted.length) {
      container.innerHTML = '';
      return;
    }

    container.innerHTML = sorted
      .map(([cat, count]) => {
        const viewId = `category:${cat}`;
        const active = this.view === viewId ? ' active' : '';
        return `<button type="button" class="sm-nav-item${active}" data-sm-cat="${this.esc(cat)}">
          <span class="sm-nav-label"><i class="fas fa-tag" aria-hidden="true"></i> ${this.esc(cat)}</span>
          <span class="sm-badge">${count}</span>
        </button>`;
      })
      .join('');

    container.querySelectorAll('[data-sm-cat]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (this.isNewMode && !this.confirmDiscardIfDirty()) return;
        this.isNewMode = false;
        this.view = `category:${btn.dataset.smCat}`;
        this.updateSidebarActive();
        this.renderList();
        this.renderDetail();
      });
    });
  }

  updateSidebarActive() {
    document.querySelectorAll('[data-sm-view]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.smView === this.view);
    });
    document.querySelectorAll('[data-sm-cat]').forEach(btn => {
      btn.classList.toggle('active', `category:${btn.dataset.smCat}` === this.view);
    });
  }

  renderList() {
    const container = document.getElementById('smSkillList');
    const countEl = document.getElementById('smListCount');
    if (!container) return;

    const skills = this.getFilteredSkills();
    if (countEl) {
      countEl.textContent = `${skills.length} skill${skills.length === 1 ? '' : 's'}`;
    }

    const exportBtn = document.getElementById('smExportBtn');
    if (exportBtn) {
      exportBtn.disabled = !this.selectedId || this.isNewMode;
    }

    if (skills.length === 0) {
      container.innerHTML = `<div class="sm-empty">
        <i class="fas fa-filter" aria-hidden="true"></i>
        <p>${this.esc(this.query ? 'No skills match the current search and filters.' : 'No skills in this view.')}</p>
      </div>`;
      return;
    }

    container.innerHTML = skills
      .map(skill => {
        const selected = !this.isNewMode && this.view !== 'diagnostics' && this.selectedId === skill.id;
        const pills = [
          `<span class="sm-pill ${skill.isBuiltIn ? 'sm-pill-builtin' : 'sm-pill-user'}">${
            skill.isBuiltIn ? 'Built-in' : 'User'
          }</span>`,
          skill.experimentCatalog ? '<span class="sm-pill sm-pill-catalog">Catalog</span>' : '',
          skill.format === 'anthropic' ? '<span class="sm-pill">Anthropic</span>' : '',
          skill.category ? `<span class="sm-pill">${this.esc(skill.category)}</span>` : '',
        ]
          .filter(Boolean)
          .join('');

        return `<div class="sm-card${selected ? ' selected' : ''}${skill.enabled ? '' : ' disabled-skill'}" role="option" aria-selected="${selected}" data-skill-id="${this.esc(skill.id)}">
          <div class="sm-card-top">
            <div class="sm-card-title-row">
              <input type="checkbox" class="sm-card-toggle" data-toggle-skill="${this.esc(skill.id)}" ${
                skill.enabled ? 'checked' : ''
              } title="${skill.enabled ? 'Disable skill' : 'Enable skill'}" aria-label="Toggle ${this.esc(skill.id)}" />
              <div style="min-width:0">
                <div class="sm-card-title">${this.esc(skill.name || skill.id)}</div>
                <div class="sm-card-id">${this.esc(skill.id)}</div>
              </div>
            </div>
          </div>
          <div class="sm-card-desc">${this.esc(skill.description || 'No description provided.')}</div>
          <div class="sm-card-meta">${pills}</div>
        </div>`;
      })
      .join('');

    container.querySelectorAll('.sm-card-toggle').forEach(checkbox => {
      checkbox.addEventListener('click', e => e.stopPropagation());
      checkbox.addEventListener('change', async e => {
        const target = e.target;
        const skillId = target.dataset.toggleSkill;
        target.disabled = true;
        try {
          await this.toggleSkillEnabled(skillId, target.checked);
        } finally {
          target.disabled = false;
        }
      });
    });

    container.querySelectorAll('.sm-card').forEach(card => {
      card.addEventListener('click', () => {
        const id = card.dataset.skillId;
        if (!id) return;
        if ((this.isNewMode || this.editorDirty) && !this.confirmDiscardIfDirty()) return;
        this.isNewMode = false;
        if (this.view === 'diagnostics') {
          this.view = 'all';
          this.updateSidebarActive();
        }
        this.selectedId = id;
        this.selectedExperimentId = null;
        this.selectedResource = null;
        this.lastValidation = null;
        this.renderList();
        this.renderDetail();
      });
    });
  }

  updateDetailTabs(skill = null) {
    const isCatalog = Boolean(skill?.experimentCatalog);
    const wfBtn = document.getElementById('smWorkflowTabBtn');
    const catBtn = document.getElementById('smCatalogTabBtn');
    const guideBtn = document.getElementById('smGuideTabBtn');

    if (wfBtn) wfBtn.hidden = isCatalog;
    if (catBtn) catBtn.hidden = !isCatalog;
    if (guideBtn) guideBtn.hidden = isCatalog;

    if (isCatalog && (this.detailTab === 'workflow' || this.detailTab === 'guide')) {
      this.detailTab = 'catalog';
    } else if (!isCatalog && this.detailTab === 'catalog') {
      this.detailTab = 'overview';
    }

    document.querySelectorAll('[data-detail-tab]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.detailTab === this.detailTab);
    });
  }

  renderDetailHeaderQuickActions(skill) {
    const actions = document.getElementById('smDetailQuickActions');
    if (!actions) return;
    if (!skill) {
      actions.innerHTML = '';
      return;
    }

    actions.innerHTML = `
      <button type="button" class="sm-btn sm-btn-sm" id="smQuickToggleBtn">
        <i class="fas ${skill.enabled ? 'fa-toggle-on' : 'fa-toggle-off'}" aria-hidden="true"></i>
        ${skill.enabled ? 'Enabled' : 'Disabled'}
      </button>
      <button type="button" class="sm-btn sm-btn-sm" id="smQuickForkBtn" title="Create an editable user copy">
        <i class="fas fa-code-branch" aria-hidden="true"></i> Fork
      </button>
      ${
        !skill.isBuiltIn
          ? `<button type="button" class="sm-btn sm-btn-sm sm-btn-danger" id="smQuickDeleteBtn" title="Delete user skill">
              <i class="fas fa-trash" aria-hidden="true"></i>
            </button>`
          : ''
      }
    `;

    document.getElementById('smQuickToggleBtn')?.addEventListener('click', () => {
      this.toggleSkillEnabled(skill.id, !skill.enabled);
    });

    document.getElementById('smQuickForkBtn')?.addEventListener('click', async () => {
      await this.handleForkSkill(skill.id);
    });

    document.getElementById('smQuickDeleteBtn')?.addEventListener('click', async () => {
      await this.handleDeleteSkill(skill.id);
    });
  }

  async handleForkSkill(sourceId, customId = '') {
    if (!this.api?.forkSkill) return;
    const res = await this.api.forkSkill(sourceId, customId ? { newId: customId } : {});
    if (res?.success) {
      if (res.snapshot) this.snapshot = res.snapshot;
      this.clearCaches();
      this.editorDirty = false;
      this.isNewMode = false;
      this.selectedId = res.skill?.id || null;
      this.detailTab = 'edit';
      this.renderAll();
      this.setStatus(`Forked '${sourceId}' into editable user skill '${res.skill?.id}'.`);
    } else {
      this.setStatus(`Fork failed: ${res?.error || 'unknown error'}`);
    }
  }

  async handleDeleteSkill(skillId) {
    if (!this.api?.deleteUserSkill) return;
    const confirmed = window.confirm(`Delete user skill '${skillId}'? This removes the file from your user skills folder.`);
    if (!confirmed) return;
    const res = await this.api.deleteUserSkill(skillId);
    if (res?.success) {
      if (res.snapshot) this.snapshot = res.snapshot;
      this.clearCaches();
      this.editorDirty = false;
      if (this.selectedId === skillId) this.selectedId = null;
      this.renderAll();
      this.setStatus(`Deleted user skill '${skillId}'.`);
    } else {
      this.setStatus(`Delete failed: ${res?.error || 'unknown error'}`);
    }
  }

  async loadSkillDetails(skillId) {
    if (this.detailCache.has(skillId)) return this.detailCache.get(skillId);
    const res = await this.api?.getSkill?.(skillId);
    if (res?.success) this.detailCache.set(skillId, res);
    return res;
  }

  async loadSkillRaw(skillId) {
    if (this.rawCache.has(skillId)) return this.rawCache.get(skillId);
    const res = await this.api?.getSkillRaw?.(skillId);
    if (res?.success) this.rawCache.set(skillId, res);
    return res;
  }

  renderMarkdownSafe(markdownText) {
    const rawText = String(markdownText || '');
    if (!rawText.trim()) return '<p class="sm-hero-desc">No Markdown guide provided.</p>';

    if (typeof window !== 'undefined' && window.marked && typeof window.marked.parse === 'function') {
      const html = window.marked.parse(rawText, { gfm: true, breaks: false });
      if (window.SanitizeService?.sanitize) {
        return window.SanitizeService.sanitize(html);
      }
      if (window.DOMPurify?.sanitize) {
        return window.DOMPurify.sanitize(html);
      }
    }
    return `<pre class="sm-code-block">${this.esc(rawText)}</pre>`;
  }

  async renderDetail() {
    const header = document.getElementById('smDetailHeader');
    const body = document.getElementById('smDetailBody');
    if (!header || !body) return;

    const skill = this.getSkillById(this.selectedId);
    const exportBtn = document.getElementById('smExportBtn');
    if (exportBtn) exportBtn.disabled = !skill;

    if (!skill) {
      header.hidden = true;
      body.innerHTML = `<div class="sm-empty">
        <i class="fas fa-list-check" aria-hidden="true"></i>
        <p>Select a skill to inspect its workflow, guide, resources, or experiment catalog, or click New Skill to author one from a template.</p>
      </div>`;
      return;
    }

    header.hidden = false;
    this.updateDetailTabs(skill);
    this.renderDetailHeaderQuickActions(skill);

    if (this.detailTab === 'overview') {
      this.renderOverviewTab(body, skill);
    } else if (this.detailTab === 'workflow') {
      await this.renderWorkflowTab(body, skill);
    } else if (this.detailTab === 'catalog') {
      await this.renderCatalogTab(body, skill);
    } else if (this.detailTab === 'guide') {
      await this.renderGuideTab(body, skill);
    } else if (this.detailTab === 'edit') {
      await this.renderEditTab(body, skill);
    }
  }

  renderOverviewTab(body, skill) {
    const pills = [
      `<span class="sm-pill ${skill.isBuiltIn ? 'sm-pill-builtin' : 'sm-pill-user'}">${
        skill.isBuiltIn ? 'Built-in' : 'User'
      }</span>`,
      skill.experimentCatalog ? '<span class="sm-pill sm-pill-catalog">Read-Only Experiment Catalog</span>' : '',
      `<span class="sm-pill">${skill.format === 'anthropic' ? 'Anthropic Bundle' : 'Native Format'}</span>`,
      skill.category ? `<span class="sm-pill">${this.esc(skill.category)}</span>` : '',
      skill.version ? `<span class="sm-pill">v${this.esc(skill.version)}</span>` : '',
      skill.requiresGenome ? '<span class="sm-pill">Needs Genome</span>' : '',
      skill.requiresNetwork ? '<span class="sm-pill">Needs Network</span>' : '',
    ]
      .filter(Boolean)
      .join('');

    const triggersHtml =
      skill.triggers?.length > 0
        ? `<div class="sm-section">
            <div class="sm-section-title"><i class="fas fa-bolt" aria-hidden="true"></i> Trigger Phrases</div>
            <div class="sm-trigger-list">
              ${skill.triggers
                .map(
                  (t, i) => `<div class="sm-trigger-item">
                    <span>${this.esc(t)}</span>
                    <button type="button" class="sm-btn sm-btn-sm" data-copy-trigger="${i}" title="Copy trigger phrase">
                      <i class="fas fa-copy" aria-hidden="true"></i> Copy
                    </button>
                  </div>`
                )
                .join('')}
            </div>
          </div>`
        : '';

    const toolsHtml =
      skill.toolsUsed?.length > 0
        ? `<div class="sm-section">
            <div class="sm-section-title"><i class="fas fa-wrench" aria-hidden="true"></i> Referenced Tools (${skill.toolsUsed.length})</div>
            <div class="sm-tool-chips">
              ${skill.toolsUsed
                .map(tool => {
                  const missing = this.toolNames && !this.toolNames.has(tool);
                  return `<span class="sm-tool-chip${missing ? ' missing' : ''}" title="${
                    missing ? 'Not found in current tool registry' : 'Registered in tool registry'
                  }">
                    <i class="fas ${missing ? 'fa-triangle-exclamation' : 'fa-check'}" aria-hidden="true"></i>
                    ${this.esc(tool)}
                  </span>`;
                })
                .join('')}
            </div>
          </div>`
        : '';

    const tagsHtml =
      skill.tags?.length > 0
        ? `<div class="sm-section">
            <div class="sm-section-title"><i class="fas fa-tags" aria-hidden="true"></i> Tags</div>
            <div class="sm-tool-chips">
              ${skill.tags.map(tag => `<span class="sm-pill">${this.esc(tag)}</span>`).join('')}
            </div>
          </div>`
        : '';

    body.innerHTML = `
      <div class="sm-hero">
        <div class="sm-hero-title">
          <h2>${this.esc(skill.name || skill.id)}</h2>
          ${pills}
        </div>
        <p class="sm-hero-desc">${this.esc(skill.description || 'No description provided.')}</p>
      </div>

      <div class="sm-section">
        <div class="sm-section-title"><i class="fas fa-table-cells-large" aria-hidden="true"></i> Metadata</div>
        <div class="sm-meta-grid">
          <div class="sm-meta-box"><div class="sm-meta-label">Skill ID</div><div class="sm-meta-value"><code>${this.esc(skill.id)}</code></div></div>
          <div class="sm-meta-box"><div class="sm-meta-label">Source File</div><div class="sm-meta-value"><code>${this.esc(skill.sourceFile)}</code></div></div>
          <div class="sm-meta-box"><div class="sm-meta-label">Status</div><div class="sm-meta-value">${skill.enabled ? 'Active in prompt index' : 'Disabled (hidden from assistant)'}</div></div>
          <div class="sm-meta-box"><div class="sm-meta-label">Typical Duration</div><div class="sm-meta-value">${Number.isFinite(skill.typicalDurationSeconds) ? `~${skill.typicalDurationSeconds}s` : 'Unspecified'}</div></div>
          ${skill.license ? `<div class="sm-meta-box"><div class="sm-meta-label">License</div><div class="sm-meta-value">${this.esc(skill.license)}</div></div>` : ''}
          ${skill.resources?.length ? `<div class="sm-meta-box"><div class="sm-meta-label">Bundled Resources</div><div class="sm-meta-value">${skill.resources.length} file(s)</div></div>` : ''}
        </div>
      </div>

      ${triggersHtml}
      ${toolsHtml}
      ${tagsHtml}
    `;

    body.querySelectorAll('[data-copy-trigger]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const idx = Number(btn.dataset.copyTrigger);
        const text = skill.triggers?.[idx];
        if (!text) return;
        try {
          await navigator.clipboard.writeText(text);
          this.setStatus(`Copied trigger: "${text}"`);
        } catch {
          this.setStatus('Could not copy to clipboard.');
        }
      });
    });
  }

  async renderWorkflowTab(body, skill) {
    body.innerHTML = '<div class="sm-empty"><p>Loading workflow…</p></div>';
    const data = await this.loadSkillDetails(skill.id);
    if (!data?.success) {
      body.innerHTML = `<div class="sm-banner sm-banner-error">Could not load workflow: ${this.esc(data?.error || 'unknown error')}</div>`;
      return;
    }

    const wf = data.workflow;
    if (!wf) {
      body.innerHTML = `<div class="sm-empty">
        <i class="fas fa-book-open" aria-hidden="true"></i>
        <p>This skill defines its procedure in Markdown rather than a structured YAML step plan.</p>
        <button type="button" class="sm-btn sm-btn-primary" id="smJumpToGuideBtn">Open Guide &amp; Resources</button>
      </div>`;
      document.getElementById('smJumpToGuideBtn')?.addEventListener('click', () => {
        this.detailTab = 'guide';
        this.updateDetailTabs(skill);
        this.renderDetail();
      });
      return;
    }

    const sections = [];

    if (wf.preconditions) {
      const items = Array.isArray(wf.preconditions) ? wf.preconditions : [wf.preconditions];
      sections.push(`<div class="sm-section">
        <div class="sm-section-title"><i class="fas fa-shield-halved" aria-hidden="true"></i> Preconditions</div>
        <div class="sm-step-list">
          ${items
            .map(p => {
              if (typeof p === 'string') return `<div class="sm-step-card">${this.esc(p)}</div>`;
              return `<div class="sm-step-card">
                <div class="sm-step-header">
                  <span class="sm-step-id">${this.esc(p.condition || 'condition')}</span>
                  <div>
                    ${p.check_tool ? `<span class="sm-tool-chip">${this.esc(p.check_tool)}</span>` : ''}
                    ${p.required === true ? '<span class="sm-pill sm-pill-catalog">Required</span>' : '<span class="sm-pill">Optional</span>'}
                  </div>
                </div>
                ${p.description ? `<div class="sm-step-desc">${this.esc(p.description)}</div>` : ''}
              </div>`;
            })
            .join('')}
        </div>
      </div>`);
    }

    if (wf.inputs) {
      sections.push(`<div class="sm-section">
        <div class="sm-section-title"><i class="fas fa-right-to-bracket" aria-hidden="true"></i> Inputs</div>
        <pre class="sm-code-block">${this.esc(JSON.stringify(wf.inputs, null, 2))}</pre>
      </div>`);
    }

    if (Array.isArray(wf.steps) && wf.steps.length) {
      sections.push(`<div class="sm-section">
        <div class="sm-section-title"><i class="fas fa-list-ol" aria-hidden="true"></i> Steps (${wf.steps.length})</div>
        <div class="sm-step-list">
          ${wf.steps
            .map((step, i) => {
              const toolMissing = step.tool && this.toolNames && !this.toolNames.has(step.tool);
              const metaBadges = [
                step.tool
                  ? `<span class="sm-tool-chip${toolMissing ? ' missing' : ''}">${this.esc(step.tool)}</span>`
                  : '',
                step.on_error ? `<span class="sm-pill">on_error: ${this.esc(step.on_error)}</span>` : '',
                step.store_result_as ? `<span class="sm-pill">→ ${this.esc(step.store_result_as)}</span>` : '',
                Array.isArray(step.depends_on) && step.depends_on.length
                  ? `<span class="sm-pill">depends: ${this.esc(step.depends_on.join(', '))}</span>`
                  : '',
                step.condition ? `<span class="sm-pill sm-pill-catalog">if: ${this.esc(step.condition)}</span>` : '',
              ]
                .filter(Boolean)
                .join(' ');

              return `<div class="sm-step-card">
                <div class="sm-step-header">
                  <div style="display:flex;align-items:center;gap:8px">
                    <span class="sm-step-num">${i + 1}</span>
                    <span class="sm-step-id">${this.esc(step.id || `step_${i + 1}`)}</span>
                  </div>
                  <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">${metaBadges}</div>
                </div>
                ${step.description ? `<div class="sm-step-desc">${this.esc(step.description)}</div>` : ''}
                ${
                  step.parameters && Object.keys(step.parameters).length
                    ? `<pre class="sm-code-block">${this.esc(JSON.stringify(step.parameters, null, 2))}</pre>`
                    : ''
                }
              </div>`;
            })
            .join('')}
        </div>
      </div>`);
    }

    if (Array.isArray(wf.parallel_groups) && wf.parallel_groups.length) {
      sections.push(`<div class="sm-section">
        <div class="sm-section-title"><i class="fas fa-code-fork" aria-hidden="true"></i> Parallel Groups</div>
        <div class="sm-step-list">
          ${wf.parallel_groups
            .map(
              g => `<div class="sm-step-card">
                <div class="sm-step-header">
                  <span class="sm-step-id">${this.esc(g.group_id || 'group')}</span>
                  <div class="sm-tool-chips">${(g.steps || []).map(s => `<span class="sm-pill">${this.esc(s)}</span>`).join('')}</div>
                </div>
              </div>`
            )
            .join('')}
        </div>
      </div>`);
    }

    if (wf.outputs) {
      sections.push(`<div class="sm-section">
        <div class="sm-section-title"><i class="fas fa-file-lines" aria-hidden="true"></i> Outputs</div>
        <pre class="sm-code-block">${this.esc(
          typeof wf.outputs === 'string' ? wf.outputs : JSON.stringify(wf.outputs, null, 2)
        )}</pre>
      </div>`);
    }

    if (wf.agent_notes) {
      sections.push(`<div class="sm-section">
        <div class="sm-section-title"><i class="fas fa-robot" aria-hidden="true"></i> Agent Notes</div>
        <pre class="sm-code-block">${this.esc(
          typeof wf.agent_notes === 'string' ? wf.agent_notes : JSON.stringify(wf.agent_notes, null, 2)
        )}</pre>
      </div>`);
    }

    body.innerHTML = sections.join('');
  }

  async renderCatalogTab(body, skill) {
    body.innerHTML = '<div class="sm-empty"><p>Loading experiment catalog…</p></div>';
    const indexRes = await this.loadSkillDetails(skill.id);
    if (!indexRes?.success) {
      body.innerHTML = `<div class="sm-banner sm-banner-error">Could not load experiment catalog: ${this.esc(indexRes?.error || 'unknown error')}</div>`;
      return;
    }

    const experiments = indexRes.experiments || [];
    if (!experiments.length) {
      body.innerHTML = `<div class="sm-empty">
        <i class="fas fa-flask" aria-hidden="true"></i>
        <p>This read-only experiment catalog currently has no experiment entries under <code>## Experiments</code>.</p>
      </div>`;
      return;
    }

    if (!this.selectedExperimentId || !experiments.some(e => e.id === this.selectedExperimentId)) {
      this.selectedExperimentId = experiments[0].id;
    }

    body.innerHTML = `
      <div class="sm-section">
        <div class="sm-section-title"><i class="fas fa-flask" aria-hidden="true"></i> Read-Only Experiment Catalog (${experiments.length})</div>
        <div class="sm-catalog-layout">
          <div class="sm-catalog-list" id="smCatalogEntries">
            ${experiments
              .map(
                entry => `<button type="button" class="sm-catalog-entry-btn${entry.id === this.selectedExperimentId ? ' active' : ''}" data-exp-id="${this.esc(entry.id)}">
                  <div>${this.esc(entry.title)}</div>
                  <div class="sm-card-id">${this.esc(entry.id)}</div>
                </button>`
              )
              .join('')}
          </div>
          <div id="smCatalogRecordPane"><div class="sm-empty"><p>Loading experiment record…</p></div></div>
        </div>
      </div>
    `;

    body.querySelectorAll('[data-exp-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.selectedExperimentId = btn.dataset.expId;
        body.querySelectorAll('[data-exp-id]').forEach(el => {
          el.classList.toggle('active', el.dataset.expId === this.selectedExperimentId);
        });
        this.renderCatalogRecord(skill.id, this.selectedExperimentId);
      });
    });

    await this.renderCatalogRecord(skill.id, this.selectedExperimentId);
  }

  async renderCatalogRecord(skillId, experimentId) {
    const pane = document.getElementById('smCatalogRecordPane');
    if (!pane) return;

    const res = await this.api?.getSkill?.(skillId, experimentId);
    if (!res?.success || !res.experiment) {
      pane.innerHTML = `<div class="sm-banner sm-banner-error">Could not load experiment '${this.esc(experimentId)}': ${this.esc(res?.error || 'unknown error')}</div>`;
      return;
    }

    const exp = res.experiment;
    const refs = exp.protocol_references || [];

    pane.innerHTML = `
      <div class="sm-step-card">
        <div class="sm-hero-title" style="margin-bottom:8px">
          <h3 style="font-size:15px">${this.esc(exp.title)}</h3>
          <span class="sm-pill"><code>${this.esc(exp.id)}</code></span>
          ${exp.category ? `<span class="sm-pill">${this.esc(exp.category)}</span>` : ''}
          ${exp.skill_version ? `<span class="sm-pill">v${this.esc(exp.skill_version)}</span>` : ''}
        </div>
        ${
          exp.tags?.length
            ? `<div class="sm-tool-chips" style="margin-bottom:10px">${exp.tags.map(t => `<span class="sm-pill">${this.esc(t)}</span>`).join('')}</div>`
            : ''
        }
        <div class="sm-section-title" style="margin-top:10px">Effective Protocol References (${refs.length})</div>
        ${
          refs.length
            ? `<table class="sm-table">
                <thead>
                  <tr>
                    <th>Protocol ID</th>
                    <th>Version</th>
                    <th>Source</th>
                    <th>Origin</th>
                  </tr>
                </thead>
                <tbody>
                  ${refs
                    .map(
                      ref => `<tr>
                        <td>
                          <button type="button" class="sm-link-btn" data-open-protocol="${this.esc(ref.id)}" title="Inspect in Protocol Manager">
                            ${this.esc(ref.id)}
                          </button>
                        </td>
                        <td>${this.esc(ref.version)}</td>
                        <td><span class="sm-pill">${this.esc(ref.source)}</span></td>
                        <td><span class="sm-pill ${ref.inherited ? '' : 'sm-pill-user'}">${ref.inherited ? 'Inherited' : 'Local override'}</span></td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
              </table>`
            : '<p class="sm-hero-desc">No protocol references declared for this experiment.</p>'
        }
      </div>
    `;

    pane.querySelectorAll('[data-open-protocol]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const protocolId = btn.dataset.openProtocol;
        if (!protocolId) return;
        const opened = await this.api?.openProtocolManager?.({ protocolId, tab: 'overview' });
        if (opened && !opened.success) {
          this.setStatus(`Could not open Protocol Manager: ${opened.error}`);
        } else {
          this.setStatus(`Opened '${protocolId}' in Protocol Manager.`);
        }
      });
    });
  }

  async renderGuideTab(body, skill) {
    body.innerHTML = '<div class="sm-empty"><p>Loading guide…</p></div>';
    const data = await this.loadSkillDetails(skill.id);
    if (!data?.success) {
      body.innerHTML = `<div class="sm-banner sm-banner-error">Could not load guide: ${this.esc(data?.error || 'unknown error')}</div>`;
      return;
    }

    const resources = skill.resources || [];
    const resourceSection = resources.length
      ? `<div class="sm-section">
          <div class="sm-section-title"><i class="fas fa-paperclip" aria-hidden="true"></i> Bundled Resources (${resources.length})</div>
          <div class="sm-resource-bar">
            ${resources
              .map(
                resPath => `<button type="button" class="sm-btn sm-btn-sm${this.selectedResource === resPath ? ' sm-btn-primary' : ''}" data-resource-path="${this.esc(resPath)}">
                  <i class="fas fa-file-code" aria-hidden="true"></i> ${this.esc(resPath)}
                </button>`
              )
              .join('')}
          </div>
          <div id="smResourceViewer"></div>
        </div>`
      : '';

    body.innerHTML = `
      ${resourceSection}
      <div class="sm-section">
        <div class="sm-section-title"><i class="fas fa-book-open" aria-hidden="true"></i> Documentation &amp; Guide</div>
        <div class="sm-markdown">${this.renderMarkdownSafe(data.body)}</div>
      </div>
    `;

    body.querySelectorAll('[data-resource-path]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const resPath = btn.dataset.resourcePath;
        this.selectedResource = resPath;
        body.querySelectorAll('[data-resource-path]').forEach(el => {
          el.classList.toggle('sm-btn-primary', el.dataset.resourcePath === resPath);
        });
        await this.renderResourcePreview(skill.id, resPath);
      });
    });

    if (this.selectedResource && resources.includes(this.selectedResource)) {
      await this.renderResourcePreview(skill.id, this.selectedResource);
    }
  }

  async renderResourcePreview(skillId, resourcePath) {
    const viewer = document.getElementById('smResourceViewer');
    if (!viewer) return;
    viewer.innerHTML = '<pre class="sm-code-block">Loading resource…</pre>';

    const cacheKey = `${skillId}::${resourcePath}`;
    let res = this.resourceCache.get(cacheKey);
    if (!res) {
      res = await this.api?.getSkillResource?.(skillId, resourcePath);
      if (res?.success) this.resourceCache.set(cacheKey, res);
    }

    if (!res?.success) {
      viewer.innerHTML = `<div class="sm-banner sm-banner-error">${this.esc(res?.error || 'Could not read resource')}</div>`;
      return;
    }
    viewer.innerHTML = `<pre class="sm-code-block">${this.esc(res.content)}</pre>`;
  }

  async renderEditTab(body, skill) {
    body.innerHTML = '<div class="sm-empty"><p>Loading skill source…</p></div>';
    const raw = await this.loadSkillRaw(skill.id);
    if (!raw?.success) {
      body.innerHTML = `<div class="sm-banner sm-banner-error">Could not read skill source: ${this.esc(raw?.error || 'unknown error')}</div>`;
      return;
    }

    if (skill.isBuiltIn) {
      const suggestedForkId = `${skill.id}_custom`;
      body.innerHTML = `
        <div class="sm-editor-shell">
          <div class="sm-fork-banner">
            <div>
              <strong>Built-in skills are read-only.</strong>
              <div class="sm-template-desc">Fork this skill into your user skills folder with a new ID to customize it.</div>
            </div>
            <div class="sm-fork-controls">
              <input type="text" id="smForkIdInput" class="sm-input" value="${this.esc(suggestedForkId)}" placeholder="new_skill_id" />
              <button type="button" id="smForkConfirmBtn" class="sm-btn sm-btn-primary">
                <i class="fas fa-code-branch" aria-hidden="true"></i> Fork to User Skill
              </button>
            </div>
          </div>
          <textarea class="sm-textarea" readonly spellcheck="false">${this.esc(raw.rawContent)}</textarea>
        </div>
      `;

      document.getElementById('smForkConfirmBtn')?.addEventListener('click', async () => {
        const nextId = document.getElementById('smForkIdInput')?.value.trim();
        await this.handleForkSkill(skill.id, nextId);
      });
      return;
    }

    this.mountEditableSkillForm(body, {
      mode: 'edit',
      skillId: skill.id,
      format: skill.format,
      rawContent: raw.rawContent,
    });
  }

  renderNewSkillEditor() {
    const header = document.getElementById('smDetailHeader');
    const body = document.getElementById('smDetailBody');
    if (!header || !body) return;

    header.hidden = true;
    const exportBtn = document.getElementById('smExportBtn');
    if (exportBtn) exportBtn.disabled = true;

    const activeTemplate =
      this.templates.find(t => t.id === this.selectedTemplateId) || this.templates[0] || {
        id: 'blank',
        name: 'Blank Native Skill',
        format: 'native',
        suggestedId: 'my_custom_skill',
        content: '---\nname: my_custom_skill\ndescription: Describe what this skill does.\n---\n\n## Overview\n',
      };

    this.mountEditableSkillForm(body, {
      mode: 'new',
      skillId: activeTemplate.suggestedId || 'my_custom_skill',
      format: activeTemplate.format || 'native',
      rawContent: activeTemplate.content || '',
      templates: this.templates,
      selectedTemplateId: activeTemplate.id,
    });
  }

  mountEditableSkillForm(body, config) {
    const isNew = config.mode === 'new';
    const templateHtml =
      isNew && Array.isArray(config.templates) && config.templates.length
        ? `<div class="sm-section" style="margin-bottom:4px">
            <div class="sm-section-title"><i class="fas fa-wand-magic-sparkles" aria-hidden="true"></i> Choose a Starter Template</div>
            <div class="sm-template-grid">
              ${config.templates
                .map(
                  tpl => `<button type="button" class="sm-template-card${tpl.id === config.selectedTemplateId ? ' selected' : ''}" data-tpl-id="${this.esc(tpl.id)}">
                    <div class="sm-template-name">${this.esc(tpl.name)}</div>
                    <div class="sm-template-desc">${this.esc(tpl.description)}</div>
                  </button>`
                )
                .join('')}
            </div>
          </div>`
        : '';

    body.innerHTML = `
      <div class="sm-editor-shell">
        <div class="sm-hero" style="margin-bottom:4px">
          <div class="sm-hero-title">
            <h2>${isNew ? 'Create New User Skill' : `Edit User Skill: ${this.esc(config.skillId)}`}</h2>
            <span class="sm-pill sm-pill-user">User Skills</span>
          </div>
          <p class="sm-hero-desc">
            User skills are saved to your userData skills folder and validated before writing. Built-in skill IDs cannot be reused.
          </p>
        </div>

        ${templateHtml}

        <div class="sm-form-row">
          <div class="sm-field">
            <label for="smEditId">Skill ID (<code>^[a-z0-9][a-z0-9_-]*$</code>)</label>
            <input id="smEditId" type="text" class="sm-input" value="${this.esc(config.skillId)}" autocomplete="off" spellcheck="false" />
          </div>
          <div class="sm-field">
            <label for="smEditFormat">Storage Format</label>
            <select id="smEditFormat" class="sm-select">
              <option value="native"${config.format === 'native' ? ' selected' : ''}>CodeXomics Native (&lt;id&gt;.md)</option>
              <option value="anthropic"${config.format === 'anthropic' ? ' selected' : ''}>Anthropic Bundle (&lt;id&gt;/SKILL.md)</option>
            </select>
          </div>
        </div>

        <div id="smValidationOutput"></div>

        <div class="sm-field">
          <label for="smEditContent">Markdown Document (YAML Frontmatter + Body)</label>
          <textarea id="smEditContent" class="sm-textarea" spellcheck="false">${this.esc(config.rawContent)}</textarea>
        </div>

        <div class="sm-editor-actions">
          <div class="sm-editor-actions-left">
            <button type="button" id="smValidateBtn" class="sm-btn">
              <i class="fas fa-check-double" aria-hidden="true"></i> Validate
            </button>
            <button type="button" id="smRevertBtn" class="sm-btn">
              <i class="fas fa-rotate-left" aria-hidden="true"></i> ${isNew ? 'Cancel' : 'Revert'}
            </button>
          </div>
          <div class="sm-editor-actions-right">
            ${
              !isNew
                ? `<button type="button" id="smDeleteBtn" class="sm-btn sm-btn-danger">
                    <i class="fas fa-trash" aria-hidden="true"></i> Delete Skill
                  </button>`
                : ''
            }
            <button type="button" id="smSaveBtn" class="sm-btn sm-btn-primary">
              <i class="fas fa-save" aria-hidden="true"></i> ${isNew ? 'Create Skill' : 'Save Changes'}
            </button>
          </div>
        </div>
      </div>
    `;

    const idInput = document.getElementById('smEditId');
    const formatSelect = document.getElementById('smEditFormat');
    const contentArea = document.getElementById('smEditContent');

    const markDirty = () => {
      this.editorDirty = true;
    };
    idInput?.addEventListener('input', markDirty);
    formatSelect?.addEventListener('change', markDirty);
    contentArea?.addEventListener('input', markDirty);

    // Allow Tab indentation in the Markdown editor
    contentArea?.addEventListener('keydown', e => {
      if (e.key !== 'Tab') return;
      e.preventDefault();
      const start = contentArea.selectionStart;
      const end = contentArea.selectionEnd;
      contentArea.value = `${contentArea.value.slice(0, start)}  ${contentArea.value.slice(end)}`;
      contentArea.selectionStart = contentArea.selectionEnd = start + 2;
      this.editorDirty = true;
    });

    body.querySelectorAll('[data-tpl-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (this.editorDirty && !this.confirmDiscardIfDirty()) return;
        this.selectedTemplateId = btn.dataset.tplId;
        this.editorDirty = false;
        this.renderNewSkillEditor();
      });
    });

    const runValidate = async () => {
      const targetId = idInput?.value.trim() || '';
      const format = formatSelect?.value || 'native';
      const rawContent = contentArea?.value || '';
      const res = await this.api?.validateSkillDraft?.({
        id: targetId,
        format,
        rawContent,
        allowExistingUserId: !isNew,
      });
      this.lastValidation = res || null;
      this.renderValidationBanner(res);
      return res;
    };

    document.getElementById('smValidateBtn')?.addEventListener('click', async () => {
      const res = await runValidate();
      this.setStatus(res?.valid ? 'Validation passed.' : `Validation found ${res?.errors?.length || 1} error(s).`);
    });

    document.getElementById('smRevertBtn')?.addEventListener('click', () => {
      this.editorDirty = false;
      this.lastValidation = null;
      if (isNew) {
        this.isNewMode = false;
        this.detailTab = 'overview';
        this.renderAll();
      } else {
        this.renderDetail();
      }
    });

    document.getElementById('smDeleteBtn')?.addEventListener('click', async () => {
      await this.handleDeleteSkill(config.skillId);
    });

    document.getElementById('smSaveBtn')?.addEventListener('click', async () => {
      const targetId = idInput?.value.trim() || '';
      const format = formatSelect?.value || 'native';
      const rawContent = contentArea?.value || '';

      const res = await this.api?.saveUserSkill?.({
        id: targetId,
        format,
        rawContent,
        overwrite: !isNew,
        syncName: true,
        previousId: !isNew && targetId !== config.skillId ? config.skillId : null,
      });

      if (res?.success) {
        if (res.snapshot) this.snapshot = res.snapshot;
        this.clearCaches();
        this.editorDirty = false;
        this.isNewMode = false;
        this.selectedId = res.skill?.id || targetId;
        this.detailTab = 'overview';
        this.renderAll();
        this.setStatus(`Saved user skill '${this.selectedId}'.`);
      } else {
        this.renderValidationBanner({
          valid: false,
          errors: res?.errors || [res?.error || 'Could not save skill.'],
          warnings: res?.warnings || [],
        });
        this.setStatus(`Save failed: ${res?.error || 'validation error'}`);
      }
    });
  }

  renderValidationBanner(result) {
    const box = document.getElementById('smValidationOutput');
    if (!box || !result) return;

    const parts = [];
    if (result.errors?.length) {
      parts.push(`<div class="sm-banner sm-banner-error">
        <strong>Validation Errors</strong>
        ${result.errors.map(err => `<div>• ${this.esc(err)}</div>`).join('')}
      </div>`);
    } else if (result.valid) {
      const extra = Number.isInteger(result.catalogExperimentCount)
        ? ` · ${result.catalogExperimentCount} experiment record(s) verified`
        : '';
      parts.push(`<div class="sm-banner sm-banner-success">
        <strong>Valid ${this.esc(result.format)} skill '${this.esc(result.id)}'${extra}.</strong>
      </div>`);
    }

    if (result.warnings?.length) {
      parts.push(`<div class="sm-banner sm-banner-warning" style="margin-top:6px">
        <strong>Warnings</strong>
        ${result.warnings.map(w => `<div>• ${this.esc(w)}</div>`).join('')}
      </div>`);
    }

    box.innerHTML = parts.join('');
  }

  renderDiagnosticsPane() {
    const header = document.getElementById('smDetailHeader');
    const body = document.getElementById('smDetailBody');
    if (!header || !body) return;

    header.hidden = true;
    const diagnostics = this.getDiagnostics();

    if (!diagnostics.length) {
      body.innerHTML = `<div class="sm-empty">
        <i class="fas fa-circle-check" aria-hidden="true" style="color:var(--sm-success);opacity:0.8"></i>
        <p>All installed skills loaded cleanly with zero parse errors or warnings.</p>
      </div>`;
      return;
    }

    body.innerHTML = `
      <div class="sm-hero">
        <div class="sm-hero-title">
          <h2>Registry Diagnostics</h2>
          <span class="sm-pill sm-pill-danger">${diagnostics.length} issue${diagnostics.length === 1 ? '' : 's'}</span>
        </div>
        <p class="sm-hero-desc">
          Malformed or conflicting skill files are skipped automatically so the rest of the skill registry keeps working. Fix the files below and click Reload.
        </p>
      </div>
      <div class="sm-diagnostic-list">
        ${diagnostics
          .map(
            d => `<div class="sm-banner ${d.severity === 'error' ? 'sm-banner-error' : 'sm-banner-warning'}">
              <div><strong>${this.esc(String(d.severity || 'warning').toUpperCase())}</strong>${d.file ? ` · <code>${this.esc(d.file)}</code>` : ''}${d.skill ? ` · <code>${this.esc(d.skill)}</code>` : ''}</div>
              <div>${this.esc(d.message)}</div>
              ${d.error ? `<div class="sm-card-id">${this.esc(d.error)}</div>` : ''}
            </div>`
          )
          .join('')}
      </div>
    `;
  }
}

if (typeof window !== 'undefined') {
  window.SkillsManagerUI = SkillsManagerUI;
  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => {
      window.skillsManagerUI = new SkillsManagerUI();
    });
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { SkillsManagerUI };
}
