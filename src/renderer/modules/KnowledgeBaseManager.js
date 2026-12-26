'use strict';

/**
 * KnowledgeBaseManager - Theme-native 3-pane Knowledge Base Management workbench.
 * Runs as a Workspace Document Tab (or standalone fallback window) with project
 * association, provenance navigation, review inbox, Markdown preview + structured
 * editing, revision history + rollback, duplicate detection/merge, bulk ops,
 * multi-format export/import, and keyboard shortcuts.
 */

const ENTRY_TYPE_LABELS = {
  genome_fact: 'Genome Fact',
  gene_note: 'Gene Note',
  literature: 'Literature (PDF)',
  webpage: 'Webpage / DB',
  protocol: 'Protocol',
  finding: 'Finding',
  decision: 'Decision',
  preference: 'Preference',
  workflow: 'Workflow',
  fact: 'Fact',
  general: 'General',
};

const SOURCE_LABELS = {
  genome: 'Genome',
  pdf: 'PDF Literature',
  webpage: 'Webpage',
  chat: 'ChatBox',
  manual: 'Manual',
};

const STATUS_LABELS = {
  verified: 'Verified',
  pending_review: 'Pending Review',
  ai_extracted: 'AI Extracted',
  archived: 'Archived',
};

const POLICY_LABELS = {
  pinned: 'Pinned',
  auto: 'Auto',
  manual: 'Manual Only',
};

class KnowledgeBaseManager {
  constructor() {
    this.api = typeof window !== 'undefined' ? window.electronAPI : null;
    this.projects = [];
    this.projectNames = new Map();
    this.entries = [];
    this.selectedId = null;
    this.selectedBulk = new Set();
    this.view = 'all'; // 'all' | 'global' | 'pending' | 'archived' | 'project:<id>'
    this.filterType = 'all';
    this.filterSource = 'all';
    this.filterTag = '';
    this.sortBy = 'importance';
    this.query = '';
    this.detailTab = 'overview'; // 'overview' | 'edit' | 'revisions'
    this.detailMode = 'entry'; // 'entry' | 'new' | 'duplicates'
    this.isDirty = false;
    this._activeSaveHandler = null;
    this._searchTimer = null;
    this._listRequest = 0;
    this._deleteArmedId = null;
    this._deleteArmedTimer = null;
    this._revisionsCache = new Map();
    this._initFromUrl();
    this.bindEvents();
    this._initResponsiveSidebar();
    this._initResizer();
    this.refreshAll();
  }

  t(text) {
    if (!text) return '';
    return window.i18nManager?.copy?.(text) || text;
  }

  _initFromUrl() {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search || '');
    const pid = params.get('projectId');
    const itemId = params.get('itemId');
    const tab = params.get('tab');
    if (pid) this.view = `project:${pid}`;
    else if (tab === 'pending') this.view = 'pending';
    if (itemId) this.selectedId = itemId;
  }

  _initResponsiveSidebar() {
    const workspace = document.getElementById('kbWorkspace');
    const toggleBtn = document.getElementById('kbSidebarToggleBtn');
    if (!workspace || !toggleBtn) return;
    if (window.innerWidth <= 820) {
      workspace.classList.add('sidebar-collapsed');
      toggleBtn.classList.remove('active');
    }
  }

  _initResizer() {
    const resizer = document.getElementById('kbListResizer');
    if (!resizer) return;
    let dragging = false;
    let startX = 0;
    let startWidth = 328;

    resizer.addEventListener('pointerdown', e => {
      const listPane = document.querySelector('.kb-list-pane');
      if (!listPane) return;
      dragging = true;
      startX = e.clientX;
      startWidth = listPane.getBoundingClientRect().width;
      resizer.classList.add('dragging');
      resizer.setPointerCapture?.(e.pointerId);
      e.preventDefault();
    });

    resizer.addEventListener('pointermove', e => {
      if (!dragging) return;
      const next = Math.max(220, Math.min(520, Math.round(startWidth + (e.clientX - startX))));
      document.documentElement.style.setProperty('--kb-list-width', `${next}px`);
    });

    const stop = e => {
      if (!dragging) return;
      dragging = false;
      resizer.classList.remove('dragging');
      resizer.releasePointerCapture?.(e.pointerId);
    };
    resizer.addEventListener('pointerup', stop);
    resizer.addEventListener('pointercancel', stop);
  }

  _closeToolsPopover() {
    const pop = document.getElementById('kbToolsPopover');
    if (pop && typeof pop.hidePopover === 'function') {
      try {
        pop.hidePopover();
      } catch {
        // Ignore if not open
      }
    }
  }

  setDirty(dirty) {
    this.isDirty = Boolean(dirty);
    const badge = document.getElementById('kbDirtyBadge');
    if (badge) badge.hidden = !this.isDirty;
  }

  setStatus(msg) {
    const el = document.getElementById('kbStatusText');
    if (el) el.textContent = String(msg || '');
  }

  bindEvents() {
    document.getElementById('kbSidebarToggleBtn')?.addEventListener('click', () => {
      const workspace = document.getElementById('kbWorkspace');
      const btn = document.getElementById('kbSidebarToggleBtn');
      if (!workspace || !btn) return;
      const collapsed = workspace.classList.toggle('sidebar-collapsed');
      btn.classList.toggle('active', !collapsed);
    });

    document.querySelectorAll('[data-kb-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.view = btn.dataset.kbView;
        this.filterTag = '';
        this.detailMode = 'entry';
        this.updateNavActive();
        this.refreshEntries();
      });
    });

    document.querySelectorAll('[data-detail-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextTab = btn.dataset.detailTab;
        if (nextTab === this.detailTab) return;
        this.detailTab = nextTab;
        this.updateDetailTabsActive();
        const entry = this.entries.find(e => e.id === this.selectedId);
        if (entry) this.renderDetail(entry);
      });
    });

    document.getElementById('kbFilterType')?.addEventListener('change', e => {
      this.filterType = e.target.value;
      this.refreshEntries();
    });

    document.getElementById('kbFilterSource')?.addEventListener('change', e => {
      this.filterSource = e.target.value;
      this.refreshEntries();
    });

    document.getElementById('kbSortSelect')?.addEventListener('change', e => {
      this.sortBy = e.target.value;
      this.refreshEntries();
    });

    const searchInput = document.getElementById('kbSearchInput');
    const searchClearBtn = document.getElementById('kbSearchClearBtn');
    const syncSearchClear = () => {
      if (searchClearBtn) searchClearBtn.hidden = !searchInput?.value;
    };
    searchInput?.addEventListener('input', e => {
      this.query = e.target.value.trim();
      syncSearchClear();
      clearTimeout(this._searchTimer);
      this._searchTimer = setTimeout(() => this.refreshEntries(), 160);
    });
    searchClearBtn?.addEventListener('click', () => {
      if (!searchInput) return;
      searchInput.value = '';
      this.query = '';
      syncSearchClear();
      this.refreshEntries();
      searchInput.focus();
    });

    document.getElementById('kbRefreshBtn')?.addEventListener('click', () => this.refreshAll());
    document.getElementById('kbNewEntryBtn')?.addEventListener('click', () => this.renderNewEntryEditor());
    document.getElementById('kbFindDuplicatesBtn')?.addEventListener('click', () => {
      this._closeToolsPopover();
      this.showDuplicatesView();
    });

    document.getElementById('kbImportBookmarksBtn')?.addEventListener('click', async () => {
      this._closeToolsPopover();
      if (!this.api?.importCitationBookmarksToKnowledge) return;
      const res = await this.api.importCitationBookmarksToKnowledge({ domain: 'knowledge' });
      if (res?.success && !res.canceled) {
        this.setStatus(`Imported ${res.imported} bookmark(s) (${res.deduplicated} existing).`);
        await this.refreshAll();
      } else if (!res?.canceled) this.setStatus(res?.error || this.t('Import failed'));
    });

    document.getElementById('kbSyncFolderBtn')?.addEventListener('click', async () => {
      this._closeToolsPopover();
      if (!this.api?.syncProjectKnowledgeFolder) return;
      const projectId = this.view.startsWith('project:') ? this.view.slice('project:'.length) : null;
      if (!projectId) {
        this.setStatus(this.t('Select a project in the left sidebar first to sync its folder.'));
        return;
      }
      const res = await this.api.syncProjectKnowledgeFolder({ projectId, domain: 'knowledge' });
      if (res?.success && res.synced) {
        this.setStatus(
          `Synced ${res.count} knowledge entries to ${res.directory}${res.preserved ? `; preserved ${res.preserved} legacy or edited files` : ''}`
        );
      } else {
        this.setStatus(`Folder sync skipped: ${res?.reason || res?.error || 'project has no folder on disk'}`);
      }
    });

    document.getElementById('kbExportBtn')?.addEventListener('click', async () => {
      this._closeToolsPopover();
      if (!this.api?.exportLongTermMemories) return;
      const format = document.getElementById('kbExportFormatSelect')?.value || 'json';
      const projectId = this.view.startsWith('project:') ? this.view.slice('project:'.length) : undefined;
      const res = await this.api.exportLongTermMemories({
        format,
        projectId,
        scope: this.view === 'global' ? 'global' : undefined,
        domain: 'knowledge',
      });
      if (res?.success && !res.canceled) {
        this.setStatus(`Exported ${res.exported} entries as ${format.toUpperCase()}.`);
      } else if (!res?.canceled && !res?.success) this.setStatus(res?.error || this.t('Export failed'));
    });

    document.getElementById('kbImportBtn')?.addEventListener('click', async () => {
      this._closeToolsPopover();
      if (!this.api?.importLongTermMemories) return;
      const res = await this.api.importLongTermMemories({ domain: 'knowledge' });
      if (res?.success && !res.canceled) {
        const skipped = Number(res.skippedDomain || 0);
        const unclassified = Number(res.legacyUnclassified || 0);
        const details = [
          skipped ? `${skipped} legacy entries belong to a different domain; import them in Memory settings.` : '',
          unclassified ? `${unclassified} ambiguous legacy entries require review in Memory settings.` : '',
        ]
          .filter(Boolean)
          .join(' ');
        this.setStatus(`Imported ${res.imported} entries (${res.deduplicated} deduplicated). ${details}`.trim());
        await this.refreshAll();
      } else if (!res?.canceled && !res?.success) this.setStatus(res?.error || this.t('Import failed'));
    });

    document.getElementById('kbBulkSelectAllBtn')?.addEventListener('click', () => {
      for (const entry of this.entries) this.selectedBulk.add(entry.id);
      this.updateBulkBar();
      this.renderEntryList();
    });

    document.querySelectorAll('[data-bulk-op]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const ids = [...this.selectedBulk];
        if (!ids.length || !this.api?.bulkUpdateLongTermMemories) return;
        const op = btn.dataset.bulkOp;
        if (op === 'delete' && !window.confirm(`Permanently delete ${ids.length} selected entries?`)) return;
        const res = await this.api.bulkUpdateLongTermMemories({ ids, operation: op, domain: 'knowledge' });
        if (!res?.success) {
          this.setStatus(res?.error || this.t('Bulk update failed'));
          return;
        }
        this.selectedBulk.clear();
        this.updateBulkBar();
        await this.refreshAll();
      });
    });

    document.getElementById('kbBulkClearBtn')?.addEventListener('click', () => {
      this.selectedBulk.clear();
      this.updateBulkBar();
      this.renderEntryList();
    });

    // Global keyboard shortcuts
    window.addEventListener('keydown', e => {
      const mod = e.metaKey || e.ctrlKey;
      const tag = e.target?.tagName?.toLowerCase() || '';
      const isEditing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable;

      if (mod && e.key.toLowerCase() === 's') {
        if (this._activeSaveHandler && (this.detailMode === 'new' || this.detailTab === 'edit')) {
          e.preventDefault();
          this._activeSaveHandler();
        }
        return;
      }

      if (mod && !e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        this.renderNewEntryEditor();
        return;
      }

      if (isEditing) return;

      if (e.key === '/') {
        e.preventDefault();
        searchInput?.focus();
        searchInput?.select();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!this.entries.length) return;
        e.preventDefault();
        const idx = this.entries.findIndex(item => item.id === this.selectedId);
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        const nextIdx = idx < 0 ? 0 : Math.max(0, Math.min(this.entries.length - 1, idx + delta));
        const next = this.entries[nextIdx];
        if (next && next.id !== this.selectedId) {
          this.selectedId = next.id;
          this.detailMode = 'entry';
          this.renderEntryList();
          this.renderDetail(next);
          document.querySelector('.kb-card.selected')?.scrollIntoView({ block: 'nearest' });
        }
      }
    });

    this.api?.onKnowledgeChanged?.(() => this.refreshAll());
    this.api?.onKnowledgeFocusFilter?.(opts => {
      if (opts?.projectId) this.view = `project:${opts.projectId}`;
      else if (opts?.tab === 'pending') this.view = 'pending';
      if (opts?.itemId) this.selectedId = opts.itemId;
      this.detailMode = 'entry';
      this.updateNavActive();
      this.refreshAll();
    });
  }

  async refreshAll() {
    if (!this.api) return;
    const [projRes, healthRes, facetsRes] = await Promise.all([
      this.api.listKnowledgeProjects ? this.api.listKnowledgeProjects({ domain: 'knowledge' }).catch(() => null) : null,
      this.api.getLongTermMemoryHealth
        ? this.api.getLongTermMemoryHealth({ domain: 'knowledge' }).catch(() => null)
        : null,
      this.api.listMemoryFacets ? this.api.listMemoryFacets({ domain: 'knowledge' }).catch(() => null) : null,
    ]);

    this.projects = Array.isArray(projRes?.projects) ? projRes.projects : [];
    this.projectNames = new Map(this.projects.map(p => [p.id, p.name || p.id]));

    if (healthRes?.success) {
      const setText = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = String(val ?? 0);
      };
      setText('kbCountAll', healthRes.memoryCount);
      setText('kbCountGlobal', healthRes.globalCount);
      setText('kbCountPending', healthRes.pendingReviewCount);
      setText('kbCountArchived', healthRes.archivedCount);

      const pendingBadge = document.getElementById('kbCountPending');
      if (pendingBadge) {
        pendingBadge.classList.toggle('kb-badge-warn', Number(healthRes.pendingReviewCount || 0) > 0);
      }

      const topStats = document.getElementById('kbTopStats');
      if (topStats) {
        topStats.hidden = false;
        topStats.textContent = `${healthRes.memoryCount || 0} ${this.t('active')} · ${healthRes.embeddingCount || 0} ${this.t('embedded')}`;
      }

      const hEl = document.getElementById('kbHealthText');
      if (hEl) {
        hEl.textContent = `SQLite v${healthRes.schemaVersion || 2} · ${healthRes.memoryCount || 0} active · ${healthRes.embeddingCount || 0} embedded`;
      }
    }

    this.renderProjectsNav(facetsRes?.projectCounts || {});
    this.renderTagsNav(facetsRes?.tags || []);
    this.updateNavActive();
    await this.refreshEntries();
  }

  renderProjectsNav(counts = {}) {
    const container = document.getElementById('kbProjectsNav');
    if (!container) return;
    container.textContent = '';
    if (!this.projects.length) {
      const p = document.createElement('div');
      p.style.cssText = 'font-size:12px;color:var(--kb-text-muted);padding:4px 9px;';
      p.textContent = this.t('No projects yet');
      container.appendChild(p);
      return;
    }
    for (const proj of this.projects) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'kb-nav-item';
      btn.dataset.kbView = `project:${proj.id}`;

      const labelWrap = document.createElement('span');
      labelWrap.className = 'kb-nav-item-label';
      const icon = document.createElement('i');
      icon.className = 'fas fa-folder';
      icon.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.textContent = proj.name || proj.id;
      labelWrap.append(icon, label);

      const badge = document.createElement('span');
      badge.className = 'kb-badge';
      badge.textContent = String(counts[proj.id] || 0);

      btn.append(labelWrap, badge);
      btn.addEventListener('click', () => {
        this.view = `project:${proj.id}`;
        this.filterTag = '';
        this.detailMode = 'entry';
        this.updateNavActive();
        this.refreshEntries();
      });
      container.appendChild(btn);
    }
  }

  renderTagsNav(tags = []) {
    const container = document.getElementById('kbTagsNav');
    if (!container) return;
    container.textContent = '';
    if (!tags.length) {
      const p = document.createElement('div');
      p.style.cssText = 'font-size:12px;color:var(--kb-text-muted);padding:2px 6px;';
      p.textContent = this.t('No tags yet');
      container.appendChild(p);
      return;
    }
    for (const { tag, count } of tags.slice(0, 24)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `kb-chip kb-chip-btn${this.filterTag === tag ? ' active' : ''}`;
      btn.textContent = `#${tag} (${count})`;
      btn.addEventListener('click', () => {
        this.filterTag = this.filterTag === tag ? '' : tag;
        this.renderTagsNav(tags);
        this.refreshEntries();
      });
      container.appendChild(btn);
    }
  }

  updateNavActive() {
    document.querySelectorAll('[data-kb-view]').forEach(el => {
      el.classList.toggle('active', el.dataset.kbView === this.view);
    });
  }

  updateDetailTabsActive() {
    document.querySelectorAll('[data-detail-tab]').forEach(el => {
      el.classList.toggle('active', el.dataset.detailTab === this.detailTab);
    });
  }

  updateBulkBar() {
    const bar = document.getElementById('kbBulkBar');
    const countEl = document.getElementById('kbBulkCount');
    if (!bar || !countEl) return;
    bar.hidden = this.selectedBulk.size === 0;
    countEl.textContent = `${this.selectedBulk.size} ${this.t('selected')}`;
  }

  renderActiveFilters() {
    const bar = document.getElementById('kbActiveFilters');
    if (!bar) return;
    bar.textContent = '';

    const pills = [];
    if (this.filterType !== 'all') {
      pills.push({
        label: `${this.t('Type')}: ${this.t(ENTRY_TYPE_LABELS[this.filterType] || this.filterType)}`,
        clear: () => {
          this.filterType = 'all';
          const sel = document.getElementById('kbFilterType');
          if (sel) sel.value = 'all';
          this.refreshEntries();
        },
      });
    }
    if (this.filterSource !== 'all') {
      pills.push({
        label: `${this.t('Source')}: ${this.t(SOURCE_LABELS[this.filterSource] || this.filterSource)}`,
        clear: () => {
          this.filterSource = 'all';
          const sel = document.getElementById('kbFilterSource');
          if (sel) sel.value = 'all';
          this.refreshEntries();
        },
      });
    }
    if (this.filterTag) {
      pills.push({
        label: `#${this.filterTag}`,
        clear: () => {
          this.filterTag = '';
          this.refreshAll();
        },
      });
    }

    if (!pills.length) {
      bar.hidden = true;
      return;
    }

    bar.hidden = false;
    for (const pill of pills) {
      const span = document.createElement('span');
      span.className = 'kb-filter-pill';
      span.textContent = pill.label;
      const x = document.createElement('button');
      x.type = 'button';
      x.setAttribute('aria-label', 'Remove filter');
      x.textContent = '×';
      x.addEventListener('click', pill.clear);
      span.appendChild(x);
      bar.appendChild(span);
    }

    const clearAll = document.createElement('button');
    clearAll.type = 'button';
    clearAll.className = 'kb-btn kb-btn-sm kb-btn-ghost';
    clearAll.style.marginLeft = 'auto';
    clearAll.textContent = this.t('Clear');
    clearAll.addEventListener('click', () => {
      this.filterType = 'all';
      this.filterSource = 'all';
      this.filterTag = '';
      const tSel = document.getElementById('kbFilterType');
      const sSel = document.getElementById('kbFilterSource');
      if (tSel) tSel.value = 'all';
      if (sSel) sSel.value = 'all';
      this.refreshAll();
    });
    bar.appendChild(clearAll);
  }

  async refreshEntries() {
    if (!this.api) return;
    this.renderActiveFilters();
    const requestId = ++this._listRequest;

    const isProject = this.view.startsWith('project:');
    const projectId = isProject ? this.view.slice('project:'.length) : undefined;
    let res;
    if (this.query) {
      res = await this.api.searchLongTermMemories({
        domain: 'knowledge',
        query: this.query,
        projectId,
        scopeMode: isProject ? 'project_only' : this.view === 'global' ? 'global_only' : 'all',
        entryType: this.filterType === 'all' ? undefined : this.filterType,
        tag: this.filterTag || undefined,
        sourceKind: this.filterSource === 'all' ? undefined : this.filterSource,
        status: this.view === 'archived' ? 'archived' : undefined,
        includeArchived: this.view === 'archived',
        pendingOnly: this.view === 'pending',
        sortBy: this.sortBy,
        limit: 150,
      });
    } else {
      res = await this.api.listLongTermMemories({
        domain: 'knowledge',
        scope: this.view === 'global' ? 'global' : undefined,
        projectId,
        entryType: this.filterType === 'all' ? undefined : this.filterType,
        sourceKind: this.filterSource === 'all' ? undefined : this.filterSource,
        tag: this.filterTag || undefined,
        status: this.view === 'archived' ? 'archived' : undefined,
        includeArchived: this.view === 'archived',
        pendingOnly: this.view === 'pending',
        sortBy: this.sortBy,
        limit: 200,
      });
    }
    if (requestId !== this._listRequest) return;
    if (!res?.success) this.setStatus(res?.error || this.t('Could not load knowledge entries'));
    this.entries =
      res?.success && Array.isArray(res.memories) ? res.memories.filter(entry => entry.domain === 'knowledge') : [];
    if (this.view === 'archived') this.entries = this.entries.filter(entry => entry.status === 'archived');
    else this.entries = this.entries.filter(entry => entry.status !== 'archived');
    if (this.filterSource !== 'all') {
      this.entries = this.entries.filter(entry => (entry.provenance?.sourceKind || 'manual') === this.filterSource);
    }
    if (this.view === 'pending') {
      this.entries = this.entries.filter(
        e => e.pendingUpdate || e.status === 'pending_review' || e.status === 'ai_extracted'
      );
    }
    // Clear stale selections when navigation, classification, or another window changes the list.
    const visibleIds = new Set(this.entries.map(entry => entry.id));
    this.selectedBulk = new Set([...this.selectedBulk].filter(id => visibleIds.has(id)));
    this.updateBulkBar();
    this.renderEntryList();

    if (this.detailMode !== 'entry') return;

    if (this.selectedId) {
      const found = this.entries.find(e => e.id === this.selectedId);
      if (found) {
        this.renderDetail(found);
        return;
      }
    }
    if (this.entries.length > 0) {
      this.selectedId = this.entries[0].id;
      this.renderEntryList();
      this.renderDetail(this.entries[0]);
    } else {
      this.selectedId = null;
      this.renderEmptyDetail();
    }
  }

  sourceIconClass(sourceKind) {
    if (sourceKind === 'pdf') return 'fa-file-pdf';
    if (sourceKind === 'webpage') return 'fa-globe';
    if (sourceKind === 'genome') return 'fa-dna';
    if (sourceKind === 'chat') return 'fa-comments';
    return 'fa-note-sticky';
  }

  formatTypeLabel(type) {
    return this.t(ENTRY_TYPE_LABELS[type] || type || 'General');
  }

  formatStatusLabel(status, hasPendingUpdate) {
    if (hasPendingUpdate) return this.t('Update Pending');
    return this.t(STATUS_LABELS[status] || status || 'Verified');
  }

  renderEntryList() {
    const container = document.getElementById('kbListContainer');
    if (!container) return;
    container.textContent = '';

    if (!this.entries.length) {
      const empty = document.createElement('div');
      empty.className = 'kb-empty';
      const icon = document.createElement('i');
      icon.className = 'fas fa-book-open';
      icon.setAttribute('aria-hidden', 'true');
      const h = document.createElement('h3');
      h.textContent = this.t('No matching knowledge entries');
      const p = document.createElement('p');
      const hasFilters = this.query || this.filterType !== 'all' || this.filterSource !== 'all' || this.filterTag;
      p.textContent = hasFilters
        ? this.t('Try adjusting your search or clearing active filters.')
        : this.t('Create a new entry or import bookmarks to start building your knowledge base.');
      const cta = document.createElement('button');
      cta.type = 'button';
      cta.className = 'kb-btn kb-btn-primary kb-btn-sm';
      if (hasFilters) {
        cta.textContent = this.t('Reset Filters');
        cta.addEventListener('click', () => {
          this.query = '';
          this.filterType = 'all';
          this.filterSource = 'all';
          this.filterTag = '';
          const si = document.getElementById('kbSearchInput');
          const sc = document.getElementById('kbSearchClearBtn');
          const ft = document.getElementById('kbFilterType');
          const fs = document.getElementById('kbFilterSource');
          if (si) si.value = '';
          if (sc) sc.hidden = true;
          if (ft) ft.value = 'all';
          if (fs) fs.value = 'all';
          this.refreshAll();
        });
      } else {
        cta.textContent = this.t('New Entry');
        cta.addEventListener('click', () => this.renderNewEntryEditor());
      }
      empty.append(icon, h, p, cta);
      container.appendChild(empty);
      return;
    }

    for (const entry of this.entries) {
      const card = document.createElement('div');
      card.className = `kb-card${entry.id === this.selectedId ? ' selected' : ''}`;

      const header = document.createElement('div');
      header.className = 'kb-card-header';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'kb-card-checkbox';
      cb.checked = this.selectedBulk.has(entry.id);
      cb.setAttribute('aria-label', 'Select entry');
      cb.addEventListener('click', e => {
        e.stopPropagation();
        if (cb.checked) this.selectedBulk.add(entry.id);
        else this.selectedBulk.delete(entry.id);
        this.updateBulkBar();
      });

      const icon = document.createElement('i');
      icon.className = `fas ${this.sourceIconClass(entry.provenance?.sourceKind)} kb-card-source-icon`;
      icon.setAttribute('aria-hidden', 'true');

      const titleText = document.createElement('span');
      titleText.className = 'kb-card-title';
      titleText.textContent = entry.title || (entry.content || '').slice(0, 60) || this.t('Untitled Entry');

      header.append(cb, icon, titleText);

      if (entry.injectionPolicy === 'pinned' || entry.importance >= 5) {
        const pin = document.createElement('i');
        pin.className = 'fas fa-thumbtack kb-card-pin';
        pin.title = this.t('Pinned');
        header.appendChild(pin);
      }

      const summary = document.createElement('div');
      summary.className = 'kb-card-summary';
      summary.textContent = entry.summary || (entry.content || '').slice(0, 140);

      const chips = document.createElement('div');
      chips.className = 'kb-chips';

      const typeChip = document.createElement('span');
      typeChip.className = 'kb-chip';
      typeChip.textContent = this.formatTypeLabel(entry.entryType || entry.category);
      chips.appendChild(typeChip);

      const statusChip = document.createElement('span');
      statusChip.className = `kb-chip status-${entry.status || 'verified'}`;
      statusChip.textContent = this.formatStatusLabel(entry.status, Boolean(entry.pendingUpdate));
      chips.appendChild(statusChip);

      if (entry.scope === 'global') {
        const gChip = document.createElement('span');
        gChip.className = 'kb-chip';
        gChip.textContent = this.t('Global');
        chips.appendChild(gChip);
      } else {
        for (const pid of (entry.projectIds || [entry.projectId]).filter(Boolean).slice(0, 2)) {
          const pChip = document.createElement('span');
          pChip.className = 'kb-chip kb-chip-project';
          pChip.textContent = this.projectNames.get(pid) || pid;
          chips.appendChild(pChip);
        }
      }

      card.append(header, summary, chips);
      card.addEventListener('click', () => {
        this.selectedId = entry.id;
        this.detailMode = 'entry';
        this.setDirty(false);
        this.renderEntryList();
        this.renderDetail(entry);
      });
      container.appendChild(card);
    }
  }

  clearReviewBanner(banner) {
    if (!banner) return;
    banner.hidden = true;
    // Discard actions bound to the previous entry, not merely their visibility.
    banner.replaceChildren();
  }

  renderEmptyDetail() {
    const heading = document.getElementById('kbDetailHeading');
    const actions = document.getElementById('kbDetailActions');
    const tabs = document.getElementById('kbDetailTabs');
    const banner = document.getElementById('kbReviewBanner');
    const body = document.getElementById('kbDetailBody');
    if (!heading || !actions || !body) return;

    this._activeSaveHandler = null;
    this.setDirty(false);
    heading.textContent = this.t('Select or create a knowledge entry');
    actions.textContent = '';
    if (tabs) tabs.hidden = true;
    this.clearReviewBanner(banner);
    body.textContent = '';

    const empty = document.createElement('div');
    empty.className = 'kb-empty';
    const icon = document.createElement('i');
    icon.className = 'fas fa-layer-group';
    icon.setAttribute('aria-hidden', 'true');
    const h = document.createElement('h3');
    h.textContent = this.t('No entry selected');
    const p = document.createElement('p');
    p.textContent = this.t('Choose an entry from the list to inspect or edit, or create a new knowledge entry.');
    const btnRow = document.createElement('div');
    btnRow.className = 'kb-row';
    const newBtn = document.createElement('button');
    newBtn.type = 'button';
    newBtn.className = 'kb-btn kb-btn-primary';
    newBtn.textContent = this.t('New Entry');
    newBtn.addEventListener('click', () => this.renderNewEntryEditor());
    btnRow.appendChild(newBtn);
    empty.append(icon, h, p, btnRow);
    body.appendChild(empty);
  }

  async renderDetail(entry) {
    const heading = document.getElementById('kbDetailHeading');
    const actions = document.getElementById('kbDetailActions');
    const tabs = document.getElementById('kbDetailTabs');
    const banner = document.getElementById('kbReviewBanner');
    const body = document.getElementById('kbDetailBody');
    if (!heading || !actions || !banner || !body) return;

    this.detailMode = 'entry';
    this._activeSaveHandler = null;
    this.setDirty(false);
    heading.textContent = entry.title || this.t('Knowledge Entry');
    if (tabs) {
      tabs.hidden = false;
      this.updateDetailTabsActive();
    }

    // Header Actions: Pin/Unpin, Archive/Restore, 2-step Delete
    actions.textContent = '';

    const isPinned = entry.injectionPolicy === 'pinned';
    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = `kb-btn kb-btn-sm${isPinned ? ' kb-btn-primary' : ''}`;
    pinBtn.title = isPinned ? this.t('Unpin from ChatBox context') : this.t('Pin to ChatBox context');
    const pinIcon = document.createElement('i');
    pinIcon.className = 'fas fa-thumbtack';
    pinIcon.setAttribute('aria-hidden', 'true');
    pinBtn.append(pinIcon, document.createTextNode(isPinned ? this.t('Pinned') : this.t('Pin')));
    pinBtn.addEventListener('click', async () => {
      const res = await this.api.updateLongTermMemory({
        id: entry.id,
        domain: 'knowledge',
        injectionPolicy: isPinned ? 'auto' : 'pinned',
        actor: 'user',
      });
      if (!res?.success) {
        this.setStatus(res?.error || this.t('Update failed'));
        return;
      }
      this.setStatus(isPinned ? this.t('Unpinned entry') : this.t('Pinned entry to ChatBox context'));
      await this.refreshAll();
    });

    const archiveBtn = document.createElement('button');
    archiveBtn.type = 'button';
    archiveBtn.className = 'kb-btn kb-btn-sm';
    archiveBtn.textContent = entry.status === 'archived' ? this.t('Restore') : this.t('Archive');
    archiveBtn.addEventListener('click', async () => {
      const res =
        entry.status === 'archived'
          ? await this.api.restoreLongTermMemory({ id: entry.id, domain: 'knowledge' })
          : await this.api.archiveLongTermMemory({ id: entry.id, domain: 'knowledge' });
      if (!res?.success) {
        this.setStatus(res?.error || this.t('Update failed'));
        return;
      }
      await this.refreshAll();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'kb-btn kb-btn-sm kb-btn-danger';
    const updateDelLabel = () => {
      delBtn.textContent = this._deleteArmedId === entry.id ? this.t('Confirm Delete') : this.t('Delete');
    };
    updateDelLabel();
    delBtn.addEventListener('click', async () => {
      if (this._deleteArmedId !== entry.id) {
        this._deleteArmedId = entry.id;
        updateDelLabel();
        clearTimeout(this._deleteArmedTimer);
        this._deleteArmedTimer = setTimeout(() => {
          if (this._deleteArmedId === entry.id) {
            this._deleteArmedId = null;
            updateDelLabel();
          }
        }, 3500);
        return;
      }
      this._deleteArmedId = null;
      clearTimeout(this._deleteArmedTimer);
      const res = await this.api.deleteLongTermMemory({ id: entry.id, domain: 'knowledge' });
      if (!res?.success || res.deleted === false) {
        this.setStatus(res?.error || this.t('Delete failed'));
        updateDelLabel();
        return;
      }
      this.selectedId = null;
      this.setStatus(this.t('Entry deleted'));
      await this.refreshAll();
    });

    actions.append(pinBtn, archiveBtn, delBtn);

    // Review banner
    this.clearReviewBanner(banner);
    if (entry.pendingUpdate || entry.status === 'pending_review' || entry.status === 'ai_extracted') {
      const msg = document.createElement('div');
      msg.textContent = entry.pendingUpdate
        ? `Proposed AI update (${entry.pendingUpdate.changeNote || 'merge'}): ${entry.pendingUpdate.summary || ''}`
        : `${this.formatStatusLabel(entry.status, false)} · ${this.t('Review and verify this AI-extracted knowledge entry.')}`;
      const btnRow = document.createElement('div');
      btnRow.className = 'kb-row';
      const approveBtn = document.createElement('button');
      approveBtn.type = 'button';
      approveBtn.className = 'kb-btn kb-btn-primary kb-btn-sm';
      approveBtn.textContent = entry.pendingUpdate ? this.t('Approve Update') : this.t('Mark Verified');
      approveBtn.addEventListener('click', async () => {
        const res = await this.api.reviewLongTermMemory({ id: entry.id, domain: 'knowledge', decision: 'approve' });
        if (!res?.success) {
          this.setStatus(res?.error || this.t('Review failed'));
          return;
        }
        await this.refreshAll();
      });
      const rejectBtn = document.createElement('button');
      rejectBtn.type = 'button';
      rejectBtn.className = 'kb-btn kb-btn-sm';
      rejectBtn.textContent = entry.pendingUpdate ? this.t('Reject Update') : this.t('Reject');
      rejectBtn.addEventListener('click', async () => {
        const res = await this.api.reviewLongTermMemory({ id: entry.id, domain: 'knowledge', decision: 'reject' });
        if (!res?.success) {
          this.setStatus(res?.error || this.t('Review failed'));
          return;
        }
        await this.refreshAll();
      });
      btnRow.append(approveBtn, rejectBtn);
      banner.append(msg, btnRow);
      banner.hidden = false;
    }

    // Fetch revisions count in background / for revisions tab
    this._loadRevisionCount(entry.id);

    body.textContent = '';
    if (this.detailTab === 'overview') {
      this._renderOverviewTab(body, entry);
    } else if (this.detailTab === 'edit') {
      this._renderEditTab(body, entry);
    } else {
      await this._renderRevisionsTab(body, entry);
    }
  }

  async _loadRevisionCount(entryId) {
    const badge = document.getElementById('kbRevCountBadge');
    if (!badge || !this.api?.listLongTermMemoryRevisions) return;
    try {
      const res = await this.api.listLongTermMemoryRevisions({ id: entryId, domain: 'knowledge', limit: 25 });
      const revisions = Array.isArray(res?.revisions) ? res.revisions : [];
      this._revisionsCache.set(entryId, revisions);
      if (this.selectedId === entryId) {
        badge.textContent = String(revisions.length);
        badge.hidden = revisions.length === 0;
      }
    } catch {
      // Best-effort badge update
    }
  }

  _buildProvenanceCard(entry) {
    const prov = entry.provenance || {};
    if (!Object.keys(prov).length) return null;

    const pBox = document.createElement('div');
    pBox.className = 'kb-provenance-box';

    const meta = document.createElement('div');
    meta.className = 'kb-provenance-meta';
    const addPair = (k, v) => {
      if (!v) return;
      const item = document.createElement('span');
      const strong = document.createElement('strong');
      strong.textContent = `${this.t(k)}: `;
      item.append(strong, document.createTextNode(String(v)));
      meta.appendChild(item);
    };

    addPair('Source', prov.sourceKind ? this.t(SOURCE_LABELS[prov.sourceKind] || prov.sourceKind) : '');
    addPair('Genome', prov.genomeName);
    addPair('Gene', [prov.geneName, prov.locusTag].filter(Boolean).join(' / '));
    if (prov.chromosome) addPair('Region', `${prov.chromosome}:${prov.start || 1}-${prov.end || ''}`);
    addPair('Document', prov.documentTitle);
    addPair('Pages', prov.pageRange);
    if (prov.entityId) addPair('Identifier', `${prov.entityType || ''}:${prov.entityId}`);
    addPair('URL', prov.url);

    pBox.appendChild(meta);

    if (prov.url || prov.filePath || prov.geneName || prov.locusTag || prov.chromosome) {
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'kb-btn kb-btn-sm';
      const ic = document.createElement('i');
      ic.className = 'fas fa-external-link-alt';
      ic.setAttribute('aria-hidden', 'true');
      openBtn.append(ic, document.createTextNode(this.t('Open Source Context')));
      openBtn.addEventListener('click', async () => {
        const res = await this.api.navigateKnowledgeProvenance(prov);
        if (!res?.success) this.setStatus(res?.error || this.t('Unable to navigate to source'));
      });
      pBox.appendChild(openBtn);
    }

    return pBox;
  }

  _renderOverviewTab(body, entry) {
    // Metadata strip
    const meta = document.createElement('div');
    meta.className = 'kb-meta-strip';

    const addChip = (text, cls = 'kb-chip') => {
      const s = document.createElement('span');
      s.className = cls;
      s.textContent = text;
      meta.appendChild(s);
    };

    addChip(this.formatTypeLabel(entry.entryType || entry.category));
    addChip(
      this.formatStatusLabel(entry.status, Boolean(entry.pendingUpdate)),
      `kb-chip status-${entry.status || 'verified'}`
    );
    addChip(`${this.t('Inject')}: ${this.t(POLICY_LABELS[entry.injectionPolicy || 'auto'] || entry.injectionPolicy)}`);
    addChip(`${this.t('Importance')} ${entry.importance ?? 3}/5`);

    if (entry.scope === 'global') {
      addChip(this.t('Global'));
    } else {
      for (const pid of (entry.projectIds || [entry.projectId]).filter(Boolean)) {
        addChip(this.projectNames.get(pid) || pid, 'kb-chip kb-chip-project');
      }
    }

    if (entry.updatedAt) {
      addChip(`${this.t('Updated')} ${String(entry.updatedAt).slice(0, 16).replace('T', ' ')}`);
    }
    body.appendChild(meta);

    // Provenance card
    const provCard = this._buildProvenanceCard(entry);
    if (provCard) body.appendChild(provCard);

    // Summary callout
    if (entry.summary) {
      const callout = document.createElement('div');
      callout.className = 'kb-summary-callout';
      const lbl = document.createElement('div');
      lbl.className = 'kb-summary-callout-label';
      lbl.textContent = this.t('Prompt Summary');
      const txt = document.createElement('div');
      txt.textContent = entry.summary;
      callout.append(lbl, txt);
      body.appendChild(callout);
    }

    // Markdown body
    const mdWrap = document.createElement('div');
    mdWrap.className = 'kb-markdown';
    mdWrap.title = this.t('Double-click to edit');
    mdWrap.addEventListener('dblclick', () => {
      this.detailTab = 'edit';
      this.updateDetailTabsActive();
      this.renderDetail(entry);
    });
    this._renderMarkdownSafe(mdWrap, entry.content || '');
    body.appendChild(mdWrap);

    // Tags
    if (Array.isArray(entry.tags) && entry.tags.length > 0) {
      const tagWrap = document.createElement('div');
      tagWrap.className = 'kb-chips';
      tagWrap.style.marginTop = '16px';
      for (const tag of entry.tags) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'kb-chip kb-chip-btn';
        btn.textContent = `#${tag}`;
        btn.addEventListener('click', () => {
          this.filterTag = tag;
          this.refreshAll();
        });
        tagWrap.appendChild(btn);
      }
      body.appendChild(tagWrap);
    }

    // Quick edit footer
    const footer = document.createElement('div');
    footer.className = 'kb-form-footer';
    footer.style.marginTop = '18px';
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'kb-btn kb-btn-primary';
    const ic = document.createElement('i');
    ic.className = 'fas fa-pen';
    ic.setAttribute('aria-hidden', 'true');
    editBtn.append(ic, document.createTextNode(this.t('Edit Entry')));
    editBtn.addEventListener('click', () => {
      this.detailTab = 'edit';
      this.updateDetailTabsActive();
      this.renderDetail(entry);
    });
    footer.appendChild(editBtn);
    body.appendChild(footer);
  }

  _renderEditTab(body, entry) {
    const provCard = this._buildProvenanceCard(entry);
    if (provCard) body.appendChild(provCard);

    const form = this._buildEntryForm(entry, async payload => {
      const res = await this.api.updateLongTermMemory({ id: entry.id, ...payload, actor: 'user', domain: 'knowledge' });
      if (res?.success) {
        this.setDirty(false);
        this.setStatus(`Saved "${payload.title}" (v${res.memory?.version || entry.version})`);
        await this.refreshAll();
      } else {
        this.setStatus(res?.error || this.t('Save failed'));
      }
    });
    body.appendChild(form);
  }

  async _renderRevisionsTab(body, entry) {
    let revisions = this._revisionsCache.get(entry.id);
    if (!revisions && this.api?.listLongTermMemoryRevisions) {
      const revRes = await this.api.listLongTermMemoryRevisions({ id: entry.id, domain: 'knowledge', limit: 25 });
      revisions = Array.isArray(revRes?.revisions) ? revRes.revisions : [];
      this._revisionsCache.set(entry.id, revisions);
    }
    revisions = revisions || [];

    if (!revisions.length) {
      const empty = document.createElement('div');
      empty.className = 'kb-empty';
      const ic = document.createElement('i');
      ic.className = 'fas fa-history';
      ic.setAttribute('aria-hidden', 'true');
      const p = document.createElement('p');
      p.textContent = this.t('No revision history recorded yet.');
      empty.append(ic, p);
      body.appendChild(empty);
      return;
    }

    for (const rev of revisions) {
      const card = document.createElement('div');
      card.className = 'kb-rev-card';

      const header = document.createElement('div');
      header.className = 'kb-rev-header';

      const info = document.createElement('div');
      const ver = document.createElement('strong');
      ver.textContent = `v${rev.version}`;
      const metaText = ` · ${rev.actor || 'system'} · ${String(rev.createdAt || '')
        .slice(0, 16)
        .replace('T', ' ')}${rev.changeNote ? ` · ${rev.changeNote}` : ''}`;
      info.append(ver, document.createTextNode(metaText));

      const btns = document.createElement('div');
      btns.className = 'kb-row';

      const preview = document.createElement('div');
      preview.className = 'kb-rev-preview';
      preview.hidden = true;
      const snap = rev.snapshot || rev;
      preview.textContent =
        [snap.title, snap.summary, snap.content].filter(Boolean).join('\n\n') || '(No snapshot preview available)';

      const previewBtn = document.createElement('button');
      previewBtn.type = 'button';
      previewBtn.className = 'kb-btn kb-btn-sm kb-btn-ghost';
      previewBtn.textContent = this.t('Preview');
      previewBtn.addEventListener('click', () => {
        preview.hidden = !preview.hidden;
        previewBtn.textContent = preview.hidden ? this.t('Preview') : this.t('Hide');
      });

      const rbBtn = document.createElement('button');
      rbBtn.type = 'button';
      rbBtn.className = 'kb-btn kb-btn-sm';
      rbBtn.textContent = this.t('Rollback');
      rbBtn.addEventListener('click', async () => {
        const res = await this.api.rollbackLongTermMemory({ id: entry.id, version: rev.version, domain: 'knowledge' });
        if (!res?.success) {
          this.setStatus(res?.error || this.t('Rollback failed'));
          return;
        }
        this._revisionsCache.delete(entry.id);
        this.setStatus(`Rolled back to v${rev.version}`);
        await this.refreshAll();
      });

      btns.append(previewBtn, rbBtn);
      header.append(info, btns);
      card.append(header, preview);
      body.appendChild(card);
    }
  }

  /**
   * Minimal, XSS-safe DOM Markdown renderer (no innerHTML).
   */
  _renderMarkdownSafe(container, markdown) {
    container.textContent = '';
    const lines = String(markdown || '')
      .replace(/\r\n/g, '\n')
      .split('\n');
    let i = 0;

    const appendInline = (parent, text) => {
      const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
      let last = 0;
      let m;
      while ((m = tokenRe.exec(text)) !== null) {
        if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
        const tok = m[0];
        if (tok.startsWith('`')) {
          const code = document.createElement('code');
          code.textContent = tok.slice(1, -1);
          parent.appendChild(code);
        } else if (tok.startsWith('**')) {
          const strong = document.createElement('strong');
          strong.textContent = tok.slice(2, -2);
          parent.appendChild(strong);
        } else if (tok.startsWith('*')) {
          const em = document.createElement('em');
          em.textContent = tok.slice(1, -1);
          parent.appendChild(em);
        }
        last = tokenRe.lastIndex;
      }
      if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
    };

    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }

      // Fenced code block
      if (line.trim().startsWith('```')) {
        const codeLines = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = codeLines.join('\n');
        pre.appendChild(code);
        container.appendChild(pre);
        continue;
      }

      // Heading
      const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        const h = document.createElement(`h${hMatch[1].length}`);
        appendInline(h, hMatch[2].trim());
        container.appendChild(h);
        i++;
        continue;
      }

      // Blockquote
      if (line.trim().startsWith('> ')) {
        const bq = document.createElement('blockquote');
        const parts = [];
        while (i < lines.length && lines[i].trim().startsWith('> ')) {
          parts.push(lines[i].trim().slice(2));
          i++;
        }
        appendInline(bq, parts.join(' '));
        container.appendChild(bq);
        continue;
      }

      // Unordered list
      if (/^\s*[-*+]\s+/.test(line)) {
        const ul = document.createElement('ul');
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          const li = document.createElement('li');
          appendInline(li, lines[i].replace(/^\s*[-*+]\s+/, ''));
          ul.appendChild(li);
          i++;
        }
        container.appendChild(ul);
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const ol = document.createElement('ol');
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          const li = document.createElement('li');
          appendInline(li, lines[i].replace(/^\s*\d+\.\s+/, ''));
          ol.appendChild(li);
          i++;
        }
        container.appendChild(ol);
        continue;
      }

      // Paragraph
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].trim().startsWith('```') &&
        !/^(#{1,4})\s+/.test(lines[i]) &&
        !lines[i].trim().startsWith('> ') &&
        !/^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i])
      ) {
        pLines.push(lines[i]);
        i++;
      }
      const p = document.createElement('p');
      appendInline(p, pLines.join('\n'));
      container.appendChild(p);
    }
  }

  renderNewEntryEditor() {
    const heading = document.getElementById('kbDetailHeading');
    const actions = document.getElementById('kbDetailActions');
    const tabs = document.getElementById('kbDetailTabs');
    const banner = document.getElementById('kbReviewBanner');
    const body = document.getElementById('kbDetailBody');
    if (!heading || !actions || !banner || !body) return;

    this.detailMode = 'new';
    this.setDirty(false);
    heading.textContent = this.t('New Knowledge Entry');
    actions.textContent = '';
    if (tabs) tabs.hidden = true;
    this.clearReviewBanner(banner);
    body.textContent = '';

    if (this.selectedId) {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'kb-btn kb-btn-sm kb-btn-ghost';
      cancelBtn.textContent = this.t('Cancel');
      cancelBtn.addEventListener('click', () => {
        this.detailMode = 'entry';
        const found = this.entries.find(e => e.id === this.selectedId);
        if (found) this.renderDetail(found);
        else this.renderEmptyDetail();
      });
      actions.appendChild(cancelBtn);
    }

    const defaultPid = this.view.startsWith('project:') ? this.view.slice('project:'.length) : null;
    const draft = {
      title: '',
      summary: '',
      content: '',
      scope: defaultPid ? 'project' : 'global',
      projectId: defaultPid,
      projectIds: defaultPid ? [defaultPid] : [],
      entryType: 'finding',
      importance: 4,
      injectionPolicy: 'auto',
      status: 'verified',
      tags: [],
    };
    const form = this._buildEntryForm(draft, async payload => {
      const res = await this.api.addLongTermMemory({ ...payload, source: 'user', domain: 'knowledge' });
      if (res?.success && res.memory) {
        this.selectedId = res.memory.id;
        this.detailMode = 'entry';
        this.detailTab = 'overview';
        this.setDirty(false);
        this.setStatus(`Created "${res.memory.title}"`);
        await this.refreshAll();
      } else {
        this.setStatus(res?.error || this.t('Create failed'));
      }
    });
    body.appendChild(form);
    form.querySelector('input')?.focus();
  }

  _buildEntryForm(entry, onSave) {
    const wrap = document.createElement('div');
    wrap.className = 'kb-form';

    const markDirty = () => this.setDirty(true);

    const mkField = (labelText, el) => {
      const d = document.createElement('div');
      d.className = 'kb-field';
      const l = document.createElement('label');
      l.textContent = this.t(labelText);
      d.append(l, el);
      return d;
    };

    const titleIn = document.createElement('input');
    titleIn.className = 'kb-input';
    titleIn.placeholder = this.t('Concise title for this knowledge entry');
    titleIn.value = entry.title || '';
    titleIn.addEventListener('input', markDirty);

    const summaryIn = document.createElement('textarea');
    summaryIn.className = 'kb-textarea';
    summaryIn.rows = 2;
    summaryIn.placeholder = this.t('Compact 1–2 sentence summary injected into ChatBox prompts');
    summaryIn.value = entry.summary || '';
    summaryIn.addEventListener('input', markDirty);

    const contentIn = document.createElement('textarea');
    contentIn.className = 'kb-textarea kb-mono';
    contentIn.rows = 10;
    contentIn.placeholder = this.t('Detailed notes, findings, citations, or protocol steps (Markdown supported)');
    contentIn.value = entry.content || '';
    contentIn.addEventListener('input', markDirty);

    const tagsIn = document.createElement('input');
    tagsIn.className = 'kb-input';
    tagsIn.placeholder = this.t('Comma-separated tags (e.g. lacZ, regulation, PDF)');
    tagsIn.value = (entry.tags || []).join(', ');
    tagsIn.addEventListener('input', markDirty);

    const grid = document.createElement('div');
    grid.className = 'kb-form-grid';

    const scopeSel = document.createElement('select');
    scopeSel.className = 'kb-select';
    for (const [v, l] of [
      ['project', this.t('Project-Scoped')],
      ['global', this.t('Global')],
    ]) {
      scopeSel.add(new Option(l, v, false, (entry.scope || 'global') === v));
    }
    scopeSel.addEventListener('change', markDirty);

    const typeSel = document.createElement('select');
    typeSel.className = 'kb-select';
    for (const t of Object.keys(ENTRY_TYPE_LABELS)) {
      typeSel.add(
        new Option(this.formatTypeLabel(t), t, false, (entry.entryType || entry.category || 'general') === t)
      );
    }
    typeSel.addEventListener('change', markDirty);

    const policySel = document.createElement('select');
    policySel.className = 'kb-select';
    for (const [v, l] of [
      ['pinned', this.t('Pinned (Always Inject)')],
      ['auto', this.t('Auto (Relevance-Based)')],
      ['manual', this.t('Manual Only')],
    ]) {
      policySel.add(new Option(l, v, false, (entry.injectionPolicy || 'auto') === v));
    }
    policySel.addEventListener('change', markDirty);

    const impSel = document.createElement('select');
    impSel.className = 'kb-select';
    for (let i = 5; i >= 1; i--) {
      impSel.add(new Option(`${this.t('Importance')} ${i} / 5`, String(i), false, Number(entry.importance ?? 3) === i));
    }
    impSel.addEventListener('change', markDirty);

    grid.append(
      mkField('Scope', scopeSel),
      mkField('Entry Type', typeSel),
      mkField('Context Injection', policySel),
      mkField('Importance', impSel)
    );

    // Multi-project pill picker
    const projBox = document.createElement('div');
    projBox.className = 'kb-project-picker';
    const linkedSet = new Set(entry.projectIds || (entry.projectId ? [entry.projectId] : []));
    const projCheckboxes = [];
    for (const p of this.projects) {
      const lbl = document.createElement('label');
      lbl.className = 'kb-project-pill';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = p.id;
      cb.checked = linkedSet.has(p.id);
      cb.addEventListener('change', markDirty);
      projCheckboxes.push(cb);
      lbl.append(cb, document.createTextNode(p.name || p.id));
      projBox.appendChild(lbl);
    }
    const projField = mkField('Linked Projects (multi-select supported)', projBox);
    const syncProjVis = () => {
      projField.style.display = scopeSel.value === 'project' ? 'block' : 'none';
    };
    scopeSel.addEventListener('change', syncProjVis);
    syncProjVis();

    const triggerSave = () => {
      const selectedProjects = projCheckboxes.filter(c => c.checked).map(c => c.value);
      const scope = scopeSel.value;
      if (scope === 'project' && selectedProjects.length === 0) {
        this.setStatus(this.t('Select at least one project or switch scope to Global.'));
        return;
      }
      onSave({
        title: titleIn.value.trim(),
        summary: summaryIn.value.trim(),
        content: contentIn.value.trim(),
        scope,
        projectId: scope === 'project' ? selectedProjects[0] : null,
        projectIds: scope === 'project' ? selectedProjects : [],
        entryType: typeSel.value,
        category: typeSel.value,
        injectionPolicy: policySel.value,
        importance: Number(impSel.value),
        tags: tagsIn.value
          .split(',')
          .map(t => t.trim())
          .filter(Boolean),
      });
    };
    this._activeSaveHandler = triggerSave;

    const footer = document.createElement('div');
    footer.className = 'kb-form-footer';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'kb-btn kb-btn-primary';
    const saveIcon = document.createElement('i');
    saveIcon.className = 'fas fa-save';
    saveIcon.setAttribute('aria-hidden', 'true');
    saveBtn.append(saveIcon, document.createTextNode(this.t('Save Entry')));
    saveBtn.addEventListener('click', triggerSave);

    const hint = document.createElement('span');
    hint.className = 'kb-shortcut-hint';
    hint.textContent = navigator.platform?.includes('Mac') ? '⌘S' : 'Ctrl+S';

    footer.append(saveBtn, hint);

    wrap.append(
      mkField('Title', titleIn),
      grid,
      projField,
      mkField('Summary (compact text injected into ChatBox prompt)', summaryIn),
      mkField('Content (Markdown)', contentIn),
      mkField('Tags', tagsIn),
      footer
    );
    return wrap;
  }

  async showDuplicatesView() {
    const heading = document.getElementById('kbDetailHeading');
    const actions = document.getElementById('kbDetailActions');
    const tabs = document.getElementById('kbDetailTabs');
    const banner = document.getElementById('kbReviewBanner');
    const body = document.getElementById('kbDetailBody');
    if (!heading || !body) return;

    this.detailMode = 'duplicates';
    this._activeSaveHandler = null;
    this.setDirty(false);
    heading.textContent = this.t('Duplicate Detection & Merge');
    actions.textContent = '';
    if (tabs) tabs.hidden = true;
    this.clearReviewBanner(banner);

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'kb-btn kb-btn-sm';
    const backIc = document.createElement('i');
    backIc.className = 'fas fa-arrow-left';
    backIc.setAttribute('aria-hidden', 'true');
    backBtn.append(backIc, document.createTextNode(this.t('Back to Entries')));
    backBtn.addEventListener('click', () => {
      this.detailMode = 'entry';
      const found = this.entries.find(e => e.id === this.selectedId) || this.entries[0];
      if (found) {
        this.selectedId = found.id;
        this.renderEntryList();
        this.renderDetail(found);
      } else {
        this.renderEmptyDetail();
      }
    });
    actions.appendChild(backBtn);

    body.textContent = this.t('Scanning for duplicate entries...');

    const res = await this.api?.findDuplicateMemories?.({ domain: 'knowledge' });
    const groups =
      res?.success && Array.isArray(res.groups)
        ? res.groups
            .map(group => ({ ...group, items: (group.items || []).filter(item => item.domain === 'knowledge') }))
            .filter(group => group.items.length > 1)
        : [];
    body.textContent = '';
    if (!res?.success) {
      body.textContent = res?.error || this.t('Could not scan knowledge entries');
      return;
    }

    if (!groups.length) {
      const empty = document.createElement('div');
      empty.className = 'kb-empty';
      const ic = document.createElement('i');
      ic.className = 'fas fa-check-circle';
      ic.setAttribute('aria-hidden', 'true');
      const h = document.createElement('h3');
      h.textContent = this.t('No duplicate clusters detected');
      const p = document.createElement('p');
      p.textContent = this.t('Your knowledge base entries are clean and deduplicated.');
      empty.append(ic, h, p);
      body.appendChild(empty);
      return;
    }

    groups.forEach((group, groupIdx) => {
      const box = document.createElement('div');
      box.className = 'kb-dup-card';

      const title = document.createElement('strong');
      title.style.display = 'block';
      title.style.marginBottom = '8px';
      title.textContent = `${group.reason} (${group.items.length} entries)`;
      box.appendChild(title);

      let chosenTargetId = group.items[0]?.id;
      const radioName = `kb-dup-target-${groupIdx}`;

      for (const item of group.items) {
        const row = document.createElement('label');
        row.className = 'kb-dup-item';
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = radioName;
        radio.value = item.id;
        radio.checked = item.id === chosenTargetId;
        radio.addEventListener('change', () => {
          chosenTargetId = item.id;
        });

        const textWrap = document.createElement('div');
        const tStrong = document.createElement('strong');
        tStrong.textContent = item.title || item.id;
        const tSub = document.createElement('div');
        tSub.style.cssText = 'color:var(--kb-text-secondary);font-size:12px;';
        tSub.textContent = (item.summary || item.content || '').slice(0, 120);
        textWrap.append(tStrong, tSub);

        row.append(radio, textWrap);
        box.appendChild(row);
      }

      const mergeBtn = document.createElement('button');
      mergeBtn.type = 'button';
      mergeBtn.className = 'kb-btn kb-btn-primary kb-btn-sm';
      mergeBtn.style.marginTop = '8px';
      mergeBtn.textContent = this.t('Merge into Selected Target');
      mergeBtn.addEventListener('click', async () => {
        const sourceIds = group.items.map(i => i.id).filter(id => id !== chosenTargetId);
        const res = await this.api.mergeLongTermMemories({ targetId: chosenTargetId, sourceIds, domain: 'knowledge' });
        if (!res?.success) {
          this.setStatus(res?.error || this.t('Merge failed'));
          return;
        }
        this.setStatus(`Merged ${sourceIds.length} duplicate(s).`);
        await this.refreshAll();
        await this.showDuplicatesView();
      });
      box.appendChild(mergeBtn);
      body.appendChild(box);
    });
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    window.knowledgeBaseManager = new KnowledgeBaseManager();
  });
}
