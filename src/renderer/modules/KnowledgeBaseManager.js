'use strict';

/**
 * KnowledgeBaseManager - Standalone 3-pane Knowledge Base Management workbench.
 * Drives src/knowledge-base.html with project association, provenance navigation,
 * review inbox, revision history + rollback, duplicate detection/merge, bulk ops,
 * and multi-format export/import.
 */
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
    this._searchTimer = null;
    this._initFromUrl();
    this.bindEvents();
    this.refreshAll();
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

  setStatus(msg) {
    const el = document.getElementById('kbStatusText');
    if (el) el.textContent = String(msg || '');
  }

  bindEvents() {
    document.querySelectorAll('[data-kb-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.view = btn.dataset.kbView;
        this.filterTag = '';
        this.updateNavActive();
        this.refreshEntries();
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
    document.getElementById('kbSearchInput')?.addEventListener('input', e => {
      this.query = e.target.value.trim();
      clearTimeout(this._searchTimer);
      this._searchTimer = setTimeout(() => this.refreshEntries(), 160);
    });
    document.getElementById('kbRefreshBtn')?.addEventListener('click', () => this.refreshAll());
    document.getElementById('kbNewEntryBtn')?.addEventListener('click', () => this.renderNewEntryEditor());
    document.getElementById('kbFindDuplicatesBtn')?.addEventListener('click', () => this.showDuplicatesView());

    document.getElementById('kbImportBookmarksBtn')?.addEventListener('click', async () => {
      if (!this.api?.importCitationBookmarksToKnowledge) return;
      const res = await this.api.importCitationBookmarksToKnowledge();
      if (res?.success) {
        this.setStatus(`Imported ${res.imported} bookmark(s) (${res.deduplicated} existing).`);
        await this.refreshAll();
      }
    });

    document.getElementById('kbSyncFolderBtn')?.addEventListener('click', async () => {
      if (!this.api?.syncProjectKnowledgeFolder) return;
      const projectId = this.view.startsWith('project:')
        ? this.view.slice('project:'.length)
        : this.projects[0]?.id || null;
      if (!projectId) {
        this.setStatus('Select a project in the left sidebar first to sync its folder.');
        return;
      }
      const res = await this.api.syncProjectKnowledgeFolder(projectId);
      if (res?.success && res.synced) {
        this.setStatus(`Synced ${res.count} entries to ${res.directory}`);
      } else {
        this.setStatus(`Folder sync skipped: ${res?.reason || res?.error || 'project has no folder on disk'}`);
      }
    });

    document.getElementById('kbExportBtn')?.addEventListener('click', async () => {
      if (!this.api?.exportLongTermMemories) return;
      const format = document.getElementById('kbExportFormatSelect')?.value || 'json';
      const projectId = this.view.startsWith('project:') ? this.view.slice('project:'.length) : undefined;
      const res = await this.api.exportLongTermMemories({ format, projectId });
      if (res?.success && !res.canceled) {
        this.setStatus(`Exported ${res.exported} entries as ${format.toUpperCase()}.`);
      }
    });

    document.getElementById('kbImportBtn')?.addEventListener('click', async () => {
      if (!this.api?.importLongTermMemories) return;
      const res = await this.api.importLongTermMemories();
      if (res?.success && !res.canceled) {
        this.setStatus(`Imported ${res.imported} entries (${res.deduplicated} deduplicated).`);
        await this.refreshAll();
      }
    });

    document.querySelectorAll('[data-bulk-op]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const ids = [...this.selectedBulk];
        if (!ids.length || !this.api?.bulkUpdateLongTermMemories) return;
        const op = btn.dataset.bulkOp;
        if (op === 'delete' && !window.confirm(`Permanently delete ${ids.length} selected entries?`)) return;
        await this.api.bulkUpdateLongTermMemories({ ids, operation: op });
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

    this.api?.onKnowledgeChanged?.(() => this.refreshAll());
    this.api?.onKnowledgeFocusFilter?.(opts => {
      if (opts?.projectId) this.view = `project:${opts.projectId}`;
      else if (opts?.tab === 'pending') this.view = 'pending';
      if (opts?.itemId) this.selectedId = opts.itemId;
      this.updateNavActive();
      this.refreshAll();
    });
  }

  async refreshAll() {
    if (!this.api) return;
    const [projRes, healthRes, facetsRes] = await Promise.all([
      this.api.listKnowledgeProjects ? this.api.listKnowledgeProjects().catch(() => null) : null,
      this.api.getLongTermMemoryHealth ? this.api.getLongTermMemoryHealth().catch(() => null) : null,
      this.api.listMemoryFacets ? this.api.listMemoryFacets().catch(() => null) : null,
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
      p.style.cssText = 'font-size:12px;opacity:0.65;padding:4px 8px;';
      p.textContent = 'No projects yet';
      container.appendChild(p);
      return;
    }
    for (const proj of this.projects) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'kb-nav-item';
      btn.dataset.kbView = `project:${proj.id}`;
      const label = document.createElement('span');
      label.textContent = proj.name || proj.id;
      label.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      const badge = document.createElement('span');
      badge.className = 'kb-badge';
      badge.textContent = String(counts[proj.id] || 0);
      btn.append(label, badge);
      btn.addEventListener('click', () => {
        this.view = `project:${proj.id}`;
        this.filterTag = '';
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
    for (const { tag, count } of tags.slice(0, 24)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'kb-chip';
      btn.style.cssText = 'border:none;cursor:pointer;color:inherit;';
      if (this.filterTag === tag) btn.style.outline = '1px solid var(--accent-color, #3b82f6)';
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

  updateBulkBar() {
    const bar = document.getElementById('kbBulkBar');
    const countEl = document.getElementById('kbBulkCount');
    if (!bar || !countEl) return;
    bar.hidden = this.selectedBulk.size === 0;
    countEl.textContent = `${this.selectedBulk.size} selected`;
  }

  async refreshEntries() {
    if (!this.api) return;
    const isProject = this.view.startsWith('project:');
    const projectId = isProject ? this.view.slice('project:'.length) : undefined;
    let res;
    if (this.query) {
      res = await this.api.searchLongTermMemories({
        query: this.query,
        projectId,
        scopeMode: isProject ? 'project_only' : this.view === 'global' ? 'global_only' : 'all',
        entryType: this.filterType === 'all' ? undefined : this.filterType,
        tag: this.filterTag || undefined,
        includeArchived: this.view === 'archived',
        limit: 150,
      });
    } else {
      res = await this.api.listLongTermMemories({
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
    this.entries = Array.isArray(res?.memories) ? res.memories : [];
    if (this.view === 'pending') {
      this.entries = this.entries.filter(
        e => e.pendingUpdate || e.status === 'pending_review' || e.status === 'ai_extracted'
      );
    }
    this.renderEntryList();
    if (this.selectedId) {
      const found = this.entries.find(e => e.id === this.selectedId);
      if (found) this.renderDetail(found);
    } else if (this.entries.length > 0) {
      this.selectedId = this.entries[0].id;
      this.renderEntryList();
      this.renderDetail(this.entries[0]);
    }
  }

  sourceIcon(sourceKind) {
    if (sourceKind === 'pdf') return '📄';
    if (sourceKind === 'webpage') return '🌐';
    if (sourceKind === 'genome') return '🧬';
    if (sourceKind === 'chat') return '💬';
    return '📝';
  }

  renderEntryList() {
    const container = document.getElementById('kbListContainer');
    if (!container) return;
    container.textContent = '';
    if (!this.entries.length) {
      const empty = document.createElement('p');
      empty.style.cssText = 'opacity:0.7;font-size:13px;padding:12px;';
      empty.textContent = 'No matching knowledge entries found.';
      container.appendChild(empty);
      return;
    }

    for (const entry of this.entries) {
      const card = document.createElement('div');
      card.className = `kb-card${entry.id === this.selectedId ? ' selected' : ''}`;

      const titleRow = document.createElement('div');
      titleRow.className = 'kb-card-title';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = this.selectedBulk.has(entry.id);
      cb.addEventListener('click', e => {
        e.stopPropagation();
        if (cb.checked) this.selectedBulk.add(entry.id);
        else this.selectedBulk.delete(entry.id);
        this.updateBulkBar();
      });
      const icon = document.createElement('span');
      icon.textContent = this.sourceIcon(entry.provenance?.sourceKind);
      const titleText = document.createElement('span');
      titleText.textContent = entry.title || entry.content.slice(0, 60);
      titleText.style.flex = '1';
      titleRow.append(cb, icon, titleText);
      if (entry.injectionPolicy === 'pinned' || entry.importance >= 5) {
        const star = document.createElement('span');
        star.textContent = '★';
        star.title = 'Pinned';
        titleRow.appendChild(star);
      }

      const summary = document.createElement('div');
      summary.className = 'kb-card-summary';
      summary.textContent = entry.summary || entry.content.slice(0, 140);

      const chips = document.createElement('div');
      chips.className = 'kb-chips';
      const typeChip = document.createElement('span');
      typeChip.className = 'kb-chip';
      typeChip.textContent = entry.entryType || entry.category;
      chips.appendChild(typeChip);

      const statusChip = document.createElement('span');
      statusChip.className = `kb-chip status-${entry.status || 'verified'}`;
      statusChip.textContent = entry.pendingUpdate ? 'Update Pending' : entry.status || 'verified';
      chips.appendChild(statusChip);

      if (entry.scope === 'global') {
        const gChip = document.createElement('span');
        gChip.className = 'kb-chip';
        gChip.textContent = 'Global';
        chips.appendChild(gChip);
      } else {
        for (const pid of (entry.projectIds || [entry.projectId]).filter(Boolean)) {
          const pChip = document.createElement('span');
          pChip.className = 'kb-chip';
          pChip.textContent = this.projectNames.get(pid) || pid;
          chips.appendChild(pChip);
        }
      }

      card.append(titleRow, summary, chips);
      card.addEventListener('click', () => {
        this.selectedId = entry.id;
        this.renderEntryList();
        this.renderDetail(entry);
      });
      container.appendChild(card);
    }
  }

  async renderDetail(entry) {
    const heading = document.getElementById('kbDetailHeading');
    const actions = document.getElementById('kbDetailActions');
    const banner = document.getElementById('kbReviewBanner');
    const body = document.getElementById('kbDetailBody');
    if (!heading || !actions || !banner || !body) return;

    heading.textContent = entry.title || 'Knowledge Entry';
    actions.textContent = '';

    const archiveBtn = document.createElement('button');
    archiveBtn.type = 'button';
    archiveBtn.className = 'btn btn-secondary btn-sm';
    archiveBtn.textContent = entry.status === 'archived' ? 'Restore' : 'Archive';
    archiveBtn.addEventListener('click', async () => {
      if (entry.status === 'archived') await this.api.restoreLongTermMemory(entry.id);
      else await this.api.archiveLongTermMemory(entry.id);
      await this.refreshAll();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-secondary btn-sm';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', async () => {
      if (!window.confirm('Permanently delete this knowledge entry?')) return;
      await this.api.deleteLongTermMemory(entry.id);
      this.selectedId = null;
      await this.refreshAll();
    });

    actions.append(archiveBtn, delBtn);

    // Review banner if pending update or ai_extracted / pending_review
    if (entry.pendingUpdate || entry.status === 'pending_review' || entry.status === 'ai_extracted') {
      banner.hidden = false;
      banner.textContent = '';
      const msg = document.createElement('div');
      msg.style.marginBottom = '6px';
      msg.textContent = entry.pendingUpdate
        ? `Proposed AI update (${entry.pendingUpdate.changeNote || 'merge'}): ${entry.pendingUpdate.summary || ''}`
        : `Status: ${entry.status}. Review and verify this AI-extracted knowledge entry.`;
      const btnRow = document.createElement('div');
      btnRow.className = 'kb-row';
      const approveBtn = document.createElement('button');
      approveBtn.type = 'button';
      approveBtn.className = 'btn btn-primary btn-sm';
      approveBtn.textContent = entry.pendingUpdate ? 'Approve Update' : 'Mark Verified';
      approveBtn.addEventListener('click', async () => {
        await this.api.reviewLongTermMemory({ id: entry.id, decision: 'approve' });
        await this.refreshAll();
      });
      const rejectBtn = document.createElement('button');
      rejectBtn.type = 'button';
      rejectBtn.className = 'btn btn-secondary btn-sm';
      rejectBtn.textContent = entry.pendingUpdate ? 'Reject Update' : 'Reject';
      rejectBtn.addEventListener('click', async () => {
        await this.api.reviewLongTermMemory({ id: entry.id, decision: 'reject' });
        await this.refreshAll();
      });
      btnRow.append(approveBtn, rejectBtn);
      banner.append(msg, btnRow);
    } else {
      banner.hidden = true;
    }

    body.textContent = '';

    // Provenance Card
    const prov = entry.provenance || {};
    if (Object.keys(prov).length > 0) {
      const pBox = document.createElement('div');
      pBox.className = 'kb-provenance-box';
      const pLines = [];
      if (prov.sourceKind) pLines.push(`Source: ${prov.sourceKind}`);
      if (prov.genomeName) pLines.push(`Genome: ${prov.genomeName}`);
      if (prov.geneName || prov.locusTag) pLines.push(`Gene: ${[prov.geneName, prov.locusTag].filter(Boolean).join(' / ')}`);
      if (prov.chromosome) pLines.push(`Region: ${prov.chromosome}:${prov.start || 1}-${prov.end || ''}`);
      if (prov.documentTitle) pLines.push(`Document: ${prov.documentTitle}`);
      if (prov.pageRange) pLines.push(`Pages: ${prov.pageRange}`);
      if (prov.entityId) pLines.push(`Identifier: ${prov.entityType || ''}:${prov.entityId}`);
      if (prov.url) pLines.push(`URL: ${prov.url}`);
      const pText = document.createElement('div');
      pText.textContent = pLines.join(' · ');
      pBox.appendChild(pText);

      if (prov.url || prov.filePath || prov.geneName || prov.locusTag || prov.chromosome) {
        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'btn btn-secondary btn-sm';
        openBtn.style.marginTop = '6px';
        openBtn.textContent = 'Open Source Context';
        openBtn.addEventListener('click', async () => {
          const res = await this.api.navigateKnowledgeProvenance(prov);
          if (!res?.success) this.setStatus(res?.error || 'Unable to navigate to source');
        });
        pBox.appendChild(openBtn);
      }
      body.appendChild(pBox);
    }

    // Editable Form
    const form = this._buildEntryForm(entry, async payload => {
      const res = await this.api.updateLongTermMemory({ id: entry.id, ...payload, actor: 'user' });
      if (res?.success) {
        this.setStatus(`Saved "${payload.title}" (v${res.memory?.version || entry.version})`);
        await this.refreshAll();
      } else {
        this.setStatus(res?.error || 'Save failed');
      }
    });
    body.appendChild(form);

    // Revision History
    const revRes = await this.api.listLongTermMemoryRevisions({ id: entry.id, limit: 15 });
    const revisions = Array.isArray(revRes?.revisions) ? revRes.revisions : [];
    if (revisions.length) {
      const revSec = document.createElement('div');
      revSec.style.marginTop = '16px';
      const h = document.createElement('h4');
      h.style.cssText = 'margin:0 0 8px;font-size:13px;';
      h.textContent = `Revision History (${revisions.length})`;
      revSec.appendChild(h);
      for (const rev of revisions) {
        const row = document.createElement('div');
        row.style.cssText =
          'display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 8px;border:1px solid var(--border-color,#2b3040);border-radius:6px;margin-bottom:6px;font-size:12px;';
        const info = document.createElement('div');
        info.textContent = `v${rev.version} · ${rev.actor} · ${String(rev.createdAt || '').slice(0, 16).replace('T', ' ')}${rev.changeNote ? ` · ${rev.changeNote}` : ''}`;
        const rbBtn = document.createElement('button');
        rbBtn.type = 'button';
        rbBtn.className = 'btn btn-secondary btn-sm';
        rbBtn.textContent = 'Rollback';
        rbBtn.addEventListener('click', async () => {
          await this.api.rollbackLongTermMemory({ id: entry.id, version: rev.version });
          this.setStatus(`Rolled back to v${rev.version}`);
          await this.refreshAll();
        });
        row.append(info, rbBtn);
        revSec.appendChild(row);
      }
      body.appendChild(revSec);
    }
  }

  renderNewEntryEditor() {
    const heading = document.getElementById('kbDetailHeading');
    const actions = document.getElementById('kbDetailActions');
    const banner = document.getElementById('kbReviewBanner');
    const body = document.getElementById('kbDetailBody');
    if (!heading || !actions || !banner || !body) return;
    heading.textContent = 'New Knowledge Entry';
    actions.textContent = '';
    banner.hidden = true;
    body.textContent = '';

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
      const res = await this.api.addLongTermMemory({ ...payload, source: 'user' });
      if (res?.success && res.memory) {
        this.selectedId = res.memory.id;
        this.setStatus(`Created "${res.memory.title}"`);
        await this.refreshAll();
      } else {
        this.setStatus(res?.error || 'Create failed');
      }
    });
    body.appendChild(form);
  }

  _buildEntryForm(entry, onSave) {
    const wrap = document.createElement('div');
    const mkField = (labelText, el) => {
      const d = document.createElement('div');
      d.className = 'kb-field';
      const l = document.createElement('label');
      l.textContent = labelText;
      d.append(l, el);
      return d;
    };

    const titleIn = document.createElement('input');
    titleIn.className = 'input-full';
    titleIn.value = entry.title || '';

    const summaryIn = document.createElement('textarea');
    summaryIn.className = 'input-full';
    summaryIn.rows = 2;
    summaryIn.value = entry.summary || '';

    const contentIn = document.createElement('textarea');
    contentIn.className = 'input-full';
    contentIn.rows = 9;
    contentIn.value = entry.content || '';

    const tagsIn = document.createElement('input');
    tagsIn.className = 'input-full';
    tagsIn.placeholder = 'comma-separated tags (e.g. lacZ, regulation, PDF)';
    tagsIn.value = (entry.tags || []).join(', ');

    const row1 = document.createElement('div');
    row1.className = 'kb-row';
    row1.style.marginBottom = '10px';

    const scopeSel = document.createElement('select');
    scopeSel.className = 'input-full';
    for (const [v, l] of [
      ['project', 'Project-Scoped'],
      ['global', 'Global'],
    ]) {
      const o = new Option(l, v, false, (entry.scope || 'global') === v);
      scopeSel.add(o);
    }

    const typeSel = document.createElement('select');
    typeSel.className = 'input-full';
    for (const t of [
      'genome_fact',
      'gene_note',
      'literature',
      'webpage',
      'protocol',
      'finding',
      'decision',
      'preference',
      'workflow',
      'fact',
      'general',
    ]) {
      typeSel.add(new Option(t, t, false, (entry.entryType || entry.category || 'general') === t));
    }

    const policySel = document.createElement('select');
    policySel.className = 'input-full';
    for (const [v, l] of [
      ['pinned', 'Inject: Pinned'],
      ['auto', 'Inject: Auto'],
      ['manual', 'Inject: Manual Only'],
    ]) {
      policySel.add(new Option(l, v, false, (entry.injectionPolicy || 'auto') === v));
    }

    const impSel = document.createElement('select');
    impSel.className = 'input-full';
    for (let i = 5; i >= 1; i--) {
      impSel.add(new Option(`Importance ${i}`, String(i), false, Number(entry.importance ?? 3) === i));
    }
    row1.append(scopeSel, typeSel, policySel, impSel);

    // Multi-project checkboxes
    const projBox = document.createElement('div');
    projBox.className = 'kb-chips';
    const linkedSet = new Set(entry.projectIds || (entry.projectId ? [entry.projectId] : []));
    const projCheckboxes = [];
    for (const p of this.projects) {
      const lbl = document.createElement('label');
      lbl.className = 'kb-chip';
      lbl.style.cssText = 'display:inline-flex;align-items:center;gap:4px;cursor:pointer;';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = p.id;
      cb.checked = linkedSet.has(p.id);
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

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-primary';
    saveBtn.textContent = 'Save Entry';
    saveBtn.addEventListener('click', () => {
      const selectedProjects = projCheckboxes.filter(c => c.checked).map(c => c.value);
      const scope = scopeSel.value;
      if (scope === 'project' && selectedProjects.length === 0) {
        this.setStatus('Select at least one project or switch scope to Global.');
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
    });

    wrap.append(
      mkField('Title', titleIn),
      row1,
      projField,
      mkField('Summary (compact text injected into ChatBox prompt)', summaryIn),
      mkField('Content (Markdown)', contentIn),
      mkField('Tags', tagsIn),
      saveBtn
    );
    return wrap;
  }

  async showDuplicatesView() {
    const heading = document.getElementById('kbDetailHeading');
    const actions = document.getElementById('kbDetailActions');
    const banner = document.getElementById('kbReviewBanner');
    const body = document.getElementById('kbDetailBody');
    if (!heading || !body) return;
    heading.textContent = 'Duplicate Detection & Merge';
    actions.textContent = '';
    banner.hidden = true;
    body.textContent = 'Scanning for duplicate entries...';

    const res = await this.api?.findDuplicateMemories?.();
    const groups = Array.isArray(res?.groups) ? res.groups : [];
    body.textContent = '';
    if (!groups.length) {
      const p = document.createElement('p');
      p.textContent = 'No duplicate clusters detected.';
      body.appendChild(p);
      return;
    }

    for (const group of groups) {
      const box = document.createElement('div');
      box.className = 'kb-provenance-box';
      const title = document.createElement('strong');
      title.textContent = `${group.reason} (${group.items.length} entries)`;
      box.appendChild(title);

      const ul = document.createElement('ul');
      for (const item of group.items) {
        const li = document.createElement('li');
        li.textContent = `${item.title || item.id} — ${(item.summary || item.content).slice(0, 100)}`;
        ul.appendChild(li);
      }
      box.appendChild(ul);

      const mergeBtn = document.createElement('button');
      mergeBtn.type = 'button';
      mergeBtn.className = 'btn btn-primary btn-sm';
      mergeBtn.textContent = `Merge into "${group.items[0].title || group.items[0].id}"`;
      mergeBtn.addEventListener('click', async () => {
        const targetId = group.items[0].id;
        const sourceIds = group.items.slice(1).map(i => i.id);
        await this.api.mergeLongTermMemories({ targetId, sourceIds });
        this.setStatus(`Merged ${sourceIds.length} duplicate(s).`);
        await this.refreshAll();
        await this.showDuplicatesView();
      });
      box.appendChild(mergeBtn);
      body.appendChild(box);
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    window.knowledgeBaseManager = new KnowledgeBaseManager();
  });
}
