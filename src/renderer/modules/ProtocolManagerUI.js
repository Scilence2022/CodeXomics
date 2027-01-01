'use strict';
// @ts-check
/**
 * ProtocolManagerUI - Theme-native 3-pane Protocol & Commercial Kit Workbench.
 *
 * Lets scientists browse/search standard commercial enzyme & reagent kit
 * protocols, star lab inventory favorites, switch active experimental design
 * presets, compute scaled N-reaction Master Mix tables, fork built-in kits
 * into custom lab SOPs, and import/export YAML/JSON definitions.
 */
class ProtocolManagerUI {
  constructor() {
    this.api = typeof window !== 'undefined' ? window.electronAPI : null;
    this.Evaluator = typeof window !== 'undefined' ? window.ProtocolRecipeEvaluator : null;
    this.snapshot = null;
    this.projectRefs = [];
    this.fullCache = new Map();
    this.prefs = {
      favoriteIds: [],
      activePresetId: 'neb_standard',
      activeProtocols: {},
      customPresets: [],
    };
    this.view = 'all'; // 'all' | 'favorites' | 'custom' | 'category:<id>'
    this.vendorFilter = '';
    this.query = '';
    this.selectedId = null;
    this.detailTab = 'overview'; // 'overview' | 'calculator' | 'edit'
    this.isNewMode = false;
    this.isPdfImportMode = false;
    this.pdfImportItems = [];
    this.pdfImportIndex = 0;
    this.pendingAction = null;
    this._llmConfigManager = null;
    this._llmInitPromise = null;
    this.calcInputs = {
      reactions: 4,
      overagePercent: 10,
      reactionVolumeUl: '',
      ampliconLengthBp: 1500,
      tmForward: 60,
      tmReverse: 61,
      vectorLengthBp: 4361,
      insertLengthBp: 1200,
      vectorMassNg: 50,
      vectorConcNgPerUl: '',
      insertConcNgPerUl: '',
      partCount: 1,
      hasSelfLigationRisk: false,
    };

    this._initFromUrl();
    this.bindEvents();
    this.refreshAll();
  }

  _initFromUrl() {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search || '');
    this.inWorkspace = params.get('workspaceDocument') === '1';
    const pid = params.get('protocolId');
    const cat = params.get('category');
    const tab = params.get('tab');
    const action = params.get('action');
    if (cat) this.view = `category:${cat}`;
    if (pid) this.selectedId = pid;
    if (tab && ['overview', 'calculator', 'edit'].includes(tab)) this.detailTab = tab;
    if (action) this.pendingAction = action;
  }

  copy(text, values = {}) {
    return window.i18nManager?.copy?.(text, values) ?? text;
  }

  esc(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  setStatus(msg) {
    const el = document.getElementById('pmStatusText');
    if (el) el.textContent = String(msg || '');
  }

  bindEvents() {
    if (this.inWorkspace) {
      window.ipcRenderer?.on?.('workspace-chat:project-protocols-updated', (_event, refs) => {
        this.setProjectRefs(refs);
      });
      window.addEventListener('focus', () => this.refreshProjectRefs());
      this.refreshProjectRefs();
    }

    this.bindPaneLayout();
    this.bindPdfDropZone();

    document.querySelectorAll('[data-pm-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.view = btn.dataset.pmView;
        this.updateSidebarActive();
        this.renderList();
      });
    });

    document.getElementById('pmVendorFilter')?.addEventListener('change', e => {
      this.vendorFilter = e.target.value;
      this.renderList();
    });

    document.getElementById('pmSearchInput')?.addEventListener('input', e => {
      this.query = e.target.value.trim().toLowerCase();
      this.renderList();
    });

    document.getElementById('pmPresetSelect')?.addEventListener('change', async e => {
      const presetId = e.target.value;
      if (!presetId) return;
      this.prefs.activePresetId = presetId;
      this.prefs.activeProtocols = {};
      await this.persistPrefs();
      this.renderActiveSummary();
      this.renderList();
      if (this.selectedId && !this.isNewMode && !this.isPdfImportMode) this.renderDetail();
      this.setStatus(`Lab suite: ${presetId}`);
    });

    document.querySelectorAll('[data-detail-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.detailTab = btn.dataset.detailTab;
        this.isNewMode = false;
        this.isPdfImportMode = false;
        this.updateDetailTabs();
        this.renderDetail();
      });
    });

    document.getElementById('pmNewProtocolBtn')?.addEventListener('click', () => {
      this.isNewMode = true;
      this.isPdfImportMode = false;
      document.getElementById('pmDetailQuickActions')?.replaceChildren();
      this.updateWorkspaceProtocol(null);
      this.detailTab = 'edit';
      this.updateDetailTabs();
      this.renderEditor(null);
    });

    document.getElementById('pmImportPdfBtn')?.addEventListener('click', () => {
      this.startPdfImport({ append: this.isPdfImportMode && this.pdfImportItems.length > 0 });
    });

    document.getElementById('pmImportBtn')?.addEventListener('click', async () => {
      if (!this.api?.importProtocols) return;
      const res = await this.api.importProtocols({});
      if (res?.canceled) return;
      if (res?.success) {
        this.setStatus(`Imported ${res.importedCount} protocol(s).`);
        await this.refreshAll();
      } else {
        this.setStatus(`Import failed: ${res?.error || (res?.errors || []).join('; ')}`);
      }
    });

    document.getElementById('pmExportBtn')?.addEventListener('click', async () => {
      if (!this.api?.exportProtocols) return;
      const res = await this.api.exportProtocols({ format: 'yaml' });
      if (res?.canceled) return;
      if (res?.success) {
        this.setStatus(`Exported ${res.count} protocol(s) to ${res.filePath || 'file'}.`);
      } else {
        this.setStatus(`Export failed: ${res?.error || 'unknown error'}`);
      }
    });

    document.getElementById('pmOpenFolderBtn')?.addEventListener('click', async () => {
      const res = await this.api?.openUserProtocolsFolder?.();
      if (res && !res.success) this.setStatus(res.error || 'Could not open folder');
    });

    document.getElementById('pmReloadBtn')?.addEventListener('click', async () => {
      this.fullCache.clear();
      await this.api?.reloadProtocolRegistry?.();
      await this.refreshAll();
      this.setStatus('Protocol catalog reloaded.');
    });

    this.api?.onProtocolRegistryUpdated?.(snap => {
      if (snap) {
        this.snapshot = snap;
        this.fullCache.clear();
        this.renderAll();
      }
    });

    this.api?.onProtocolManagerFocusFilter?.(opts => {
      if (opts?.action === 'import-pdf') {
        this.startPdfImport({ append: this.isPdfImportMode && this.pdfImportItems.length > 0 });
        return;
      }
      const editorFields = document.querySelectorAll('#pmDetailBody [id^="ed"]:is(input, textarea, select)');
      const dirty = [...editorFields].some(field =>
        field.tagName === 'SELECT' ? !field.selectedOptions[0]?.defaultSelected : field.value !== field.defaultValue
      );
      const question = 'Discard unsaved edits and open the referenced protocol?';
      if (dirty && !window.confirm(window.i18nManager?.copy(question) ?? question)) return;
      if (opts?.protocolId) {
        this.isNewMode = false;
        this.isPdfImportMode = false;
        this.view = 'all';
        this.vendorFilter = this.query = '';
        document.getElementById('pmSearchInput').value = '';
      }
      if (opts?.category) this.view = `category:${opts.category}`;
      if (opts?.protocolId) this.selectedId = opts.protocolId;
      if (opts?.tab) this.detailTab = opts.tab;
      this.renderAll();
    });
  }

  bindPdfDropZone() {
    if (typeof document === 'undefined' || !document.body) return;
    const overlay = document.getElementById('pmDropOverlay');
    let dragDepth = 0;

    const hasFileDrag = event => {
      const types = event.dataTransfer?.types;
      return Boolean(types && [...types].includes('Files'));
    };

    document.body.addEventListener('dragenter', event => {
      if (!hasFileDrag(event)) return;
      event.preventDefault();
      dragDepth++;
      if (overlay) overlay.hidden = false;
    });

    document.body.addEventListener('dragover', event => {
      if (!hasFileDrag(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    });

    document.body.addEventListener('dragleave', event => {
      if (!hasFileDrag(event)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0 && overlay) overlay.hidden = true;
    });

    document.body.addEventListener('drop', async event => {
      if (!hasFileDrag(event)) return;
      event.preventDefault();
      dragDepth = 0;
      if (overlay) overlay.hidden = true;

      const dropped = [...(event.dataTransfer?.files || [])];
      const pdfFiles = dropped.filter(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
      if (!pdfFiles.length) {
        this.setStatus(this.copy('Please drop PDF files (.pdf) to import protocols.'));
        return;
      }
      await this.importDroppedPdfFiles(pdfFiles, { append: this.isPdfImportMode && this.pdfImportItems.length > 0 });
    });
  }

  bindPaneLayout() {
    const workspace = document.getElementById('pmWorkspace');
    const sidebar = document.getElementById('pmSidebar');
    const sidebarToggle = document.getElementById('pmSidebarToggleBtn');
    const sidebarSplitter = document.getElementById('pmSidebarSplitter');
    const listSplitter = document.getElementById('pmListSplitter');
    if (!workspace || !sidebar || !sidebarToggle || !sidebarSplitter || !listSplitter) return;

    const styles = getComputedStyle(workspace);
    const panes = [
      { splitter: sidebarSplitter, name: 'sidebar' },
      { splitter: listSplitter, name: 'list' },
    ].map(({ splitter, name }) => {
      const property = `--pm-${name}-width`;
      const storageKey = `codexomics.protocols.${name}Width`;
      const defaultWidth = parseFloat(styles.getPropertyValue(property));
      let preferredWidth = defaultWidth;
      try {
        const savedWidth = Number(localStorage.getItem(storageKey));
        if (Number.isFinite(savedWidth) && savedWidth > 0) preferredWidth = savedWidth;
      } catch {
        // The layout still works when storage is unavailable.
      }
      return { splitter, property, storageKey, defaultWidth, preferredWidth, width: 0, min: 0, max: 0 };
    });
    const [sidebarPane, listPane] = panes;
    const clampWidth = (width, min, max) => Math.round(Math.min(Math.max(width, min), max));

    const updateLayout = () => {
      const available = Math.max(0, workspace.clientWidth - sidebarSplitter.offsetWidth - listSplitter.offsetWidth);
      const sidebarMinimum = sidebar.hidden ? 0 : 160;
      const listMinimum = 200;
      const detailMinimum = 320;
      const scale = Math.min(1, available / (sidebarMinimum + listMinimum + detailMinimum));
      sidebarPane.min = Math.floor(sidebarMinimum * scale);
      listPane.min = Math.floor(listMinimum * scale);
      const detailMin = Math.floor(detailMinimum * scale);

      sidebarPane.width = sidebar.hidden
        ? 0
        : clampWidth(sidebarPane.preferredWidth, sidebarPane.min, available - listPane.min - detailMin);
      listPane.max = available - sidebarPane.width - detailMin;
      listPane.width = clampWidth(listPane.preferredWidth, listPane.min, listPane.max);
      sidebarPane.max = sidebar.hidden ? 0 : available - listPane.width - detailMin;

      for (const pane of panes) {
        workspace.style.setProperty(pane.property, `${pane.width}px`);
        pane.splitter.setAttribute('aria-valuemin', String(pane.min));
        pane.splitter.setAttribute('aria-valuemax', String(pane.max));
        pane.splitter.setAttribute('aria-valuenow', String(pane.width));
      }
    };

    sidebarToggle.addEventListener('click', () => {
      sidebar.hidden = !sidebar.hidden;
      sidebarSplitter.hidden = sidebar.hidden;
      sidebarToggle.classList.toggle('active', !sidebar.hidden);
      sidebarToggle.setAttribute('aria-expanded', String(!sidebar.hidden));
      updateLayout();
    });

    for (const pane of panes) {
      const { splitter } = pane;
      let drag;
      const saveWidth = () => {
        try {
          localStorage.setItem(pane.storageKey, String(pane.preferredWidth));
        } catch {
          // The current window keeps the new width.
        }
      };
      const resize = width => {
        const nextWidth = clampWidth(width, pane.min, pane.max);
        if (nextWidth === pane.width) return;
        pane.preferredWidth = nextWidth;
        updateLayout();
      };
      const reset = () => {
        pane.preferredWidth = pane.defaultWidth;
        updateLayout();
        saveWidth();
      };

      splitter.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0) return;
        drag = { pointerId: event.pointerId, x: event.clientX, width: pane.width, preferredWidth: pane.preferredWidth };
        splitter.setPointerCapture(event.pointerId);
        splitter.classList.add('dragging');
        splitter.focus({ preventScroll: true });
        event.preventDefault();
      });
      splitter.addEventListener('pointermove', event => {
        if (drag?.pointerId === event.pointerId) resize(drag.width + event.clientX - drag.x);
      });
      splitter.addEventListener('lostpointercapture', event => {
        if (drag?.pointerId !== event.pointerId) return;
        if (drag.preferredWidth !== pane.preferredWidth) saveWidth();
        drag = null;
        splitter.classList.remove('dragging');
      });
      splitter.addEventListener('dblclick', reset);
      splitter.addEventListener('keydown', event => {
        switch (event.key) {
          case 'ArrowLeft':
            resize(pane.width - 10);
            saveWidth();
            break;
          case 'ArrowRight':
            resize(pane.width + 10);
            saveWidth();
            break;
          case 'Home':
            reset();
            break;
          default:
            return;
        }
        event.preventDefault();
      });
    }

    updateLayout();
    new ResizeObserver(updateLayout).observe(workspace);
  }

  setProjectRefs(refs) {
    this.projectRequest = null;
    const next = Array.isArray(refs) ? refs : [];
    if (JSON.stringify(next) === JSON.stringify(this.projectRefs)) return;
    this.projectRefs = next;
    // A binding update must leave unsaved edits in the detail pane intact.
    if (this.snapshot) this.renderList();
  }

  async refreshProjectRefs() {
    const request = Symbol();
    this.projectRequest = request;
    try {
      const refs = await window.ipcRenderer.invoke('workspace-chat:project-protocols');
      if (this.projectRequest === request) this.setProjectRefs(refs);
    } catch (error) {
      if (this.projectRequest === request) this.setProjectRefs([]);
      console.warn('[Protocol Manager] Could not load project links:', error.message);
    }
  }

  async loadPrefs() {
    try {
      if (typeof window.ipcRenderer?.invoke === 'function') {
        const loaded = await window.ipcRenderer.invoke('config:load', 'preferences');
        if (loaded?.success && loaded.data?.protocols && typeof loaded.data.protocols === 'object') {
          this.prefs = {
            favoriteIds: [],
            activePresetId: 'neb_standard',
            activeProtocols: {},
            customPresets: [],
            ...loaded.data.protocols,
          };
          return;
        }
      }
    } catch {
      /* Fallback to localStorage */
    }
    try {
      const raw = localStorage.getItem('codexomics.protocols.prefs');
      if (raw) this.prefs = { ...this.prefs, ...JSON.parse(raw) };
    } catch {
      /* ignore */
    }
  }

  async persistPrefs() {
    try {
      localStorage.setItem('codexomics.protocols.prefs', JSON.stringify(this.prefs));
    } catch {
      /* ignore */
    }
    try {
      if (typeof window.ipcRenderer?.invoke === 'function') {
        const loaded = await window.ipcRenderer.invoke('config:load', 'preferences');
        const current = (loaded?.success && loaded.data && typeof loaded.data === 'object' ? loaded.data : {}) || {};
        current.protocols = this.prefs;
        await window.ipcRenderer.invoke('config:save', 'preferences', current);
        await window.ipcRenderer.invoke('workspace-chat:broadcast-config-changed', {
          type: 'protocols-changed',
          detail: this.prefs,
        });
      }
    } catch {
      /* Non-fatal outside full workspace */
    }
  }

  async refreshAll() {
    await this.loadPrefs();
    if (this.api?.getProtocolRegistrySnapshot) {
      this.snapshot = await this.api.getProtocolRegistrySnapshot();
    }
    this.renderAll();
    if (this.pendingAction === 'import-pdf') {
      this.pendingAction = null;
      this.startPdfImport();
    }
  }

  getActiveProtocolMap() {
    const presets = [...(this.snapshot?.builtinPresets || []), ...(this.prefs.customPresets || [])];
    const preset = presets.find(p => p.id === this.prefs.activePresetId) || presets[0];
    return {
      ...(preset?.protocols || {}),
      ...(this.prefs.activeProtocols || {}),
    };
  }

  renderAll() {
    if (!this.snapshot) return;
    const total = this.snapshot.counts?.total || 0;
    const custom = this.snapshot.counts?.user || 0;
    const favCount = (this.prefs.favoriteIds || []).filter(id => this.snapshot.protocolsById?.[id]).length;

    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val);
    };
    setText('pmTopStats', `${total} protocols (${custom} custom)`);
    setText('pmCountAll', total);
    setText('pmCountFav', favCount);
    setText('pmCountCustom', custom);

    // Preset dropdown
    const presetSelect = document.getElementById('pmPresetSelect');
    if (presetSelect) {
      const presets = [...(this.snapshot.builtinPresets || []), ...(this.prefs.customPresets || [])];
      presetSelect.innerHTML = presets
        .map(p => `<option value="${this.esc(p.id)}"${p.id === this.prefs.activePresetId ? ' selected' : ''}>${this.esc(p.name)}</option>`)
        .join('');
    }

    // Category sidebar list
    const catList = document.getElementById('pmCategoryList');
    if (catList) {
      const cats = Object.values(this.snapshot.categories || {});
      const byCat = this.snapshot.counts?.byCategory || {};
      catList.innerHTML = cats
        .map(
          c => `<button type="button" class="pm-nav-item${this.view === `category:${c.id}` ? ' active' : ''}" data-pm-cat="${this.esc(c.id)}">
            <span class="pm-nav-label"><i class="fas ${this.esc(c.icon || 'fa-flask')}" style="color:${this.esc(c.color || 'inherit')}"></i> ${this.esc(c.name)}</span>
            <span class="pm-badge">${byCat[c.id] || 0}</span>
          </button>`
        )
        .join('');
      catList.querySelectorAll('[data-pm-cat]').forEach(btn => {
        btn.addEventListener('click', () => {
          this.view = `category:${btn.dataset.pmCat}`;
          this.updateSidebarActive();
          this.renderList();
        });
      });
    }

    // Vendor dropdown
    const vendorSelect = document.getElementById('pmVendorFilter');
    if (vendorSelect) {
      const vendors = this.snapshot.vendors || [];
      vendorSelect.innerHTML =
        '<option value="">All Vendors</option>' +
        vendors
          .map(v => `<option value="${this.esc(v)}"${v === this.vendorFilter ? ' selected' : ''}>${this.esc(v)}</option>`)
          .join('');
    }

    this.updateSidebarActive();
    this.renderActiveSummary();
    this.renderList();

    if (!this.isNewMode && !this.isPdfImportMode) {
      if (!this.selectedId && this.snapshot.protocols?.length) {
        this.selectedId = this.snapshot.protocols[0].id;
      }
      this.renderDetail();
    }
  }

  updateSidebarActive() {
    document.querySelectorAll('[data-pm-view]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.pmView === this.view);
    });
    document.querySelectorAll('[data-pm-cat]').forEach(btn => {
      btn.classList.toggle('active', `category:${btn.dataset.pmCat}` === this.view);
    });
  }

  renderActiveSummary() {
    const box = document.getElementById('pmActiveSummary');
    if (!box || !this.snapshot) return;
    const activeMap = this.getActiveProtocolMap();
    const byId = this.snapshot.protocolsById || {};
    const slots = [
      ['pcr_polymerase', 'PCR Polymerase'],
      ['cloning_assembly', 'Seamless Assembly'],
      ['golden_gate', 'Golden Gate'],
      ['restriction_digest', 'Restriction & Ligation'],
      ['mutagenesis', 'Mutagenesis'],
      ['transformation_screening', 'Transformation'],
    ];
    box.innerHTML = slots
      .map(([slot, label]) => {
        const pid = activeMap[slot];
        const info = pid ? byId[pid] : null;
        return `<div class="pm-active-slot" data-jump-id="${this.esc(pid || '')}">
          <div class="pm-active-slot-label">${this.esc(label)}</div>
          <div class="pm-active-slot-name">${this.esc(info ? info.shortName : pid || 'Not set')}</div>
        </div>`;
      })
      .join('');
    box.querySelectorAll('[data-jump-id]').forEach(el => {
      el.addEventListener('click', () => {
        const pid = el.dataset.jumpId;
        if (!pid) return;
        this.selectedId = pid;
        this.isNewMode = false;
        this.detailTab = 'overview';
        this.renderList();
        this.renderDetail();
      });
    });
  }

  getFilteredProtocols() {
    const all = this.snapshot?.protocols || [];
    const favSet = new Set(this.prefs.favoriteIds || []);
    return all.filter(p => {
      if (this.view === 'favorites' && !favSet.has(p.id)) return false;
      if (this.view === 'custom' && p.source !== 'user') return false;
      if (this.view.startsWith('category:') && p.category !== this.view.slice('category:'.length)) return false;
      if (this.vendorFilter && p.vendor !== this.vendorFilter) return false;
      if (this.query) {
        const hay = [p.id, p.name, p.shortName, p.vendor, p.catalogNumber, p.description, ...(p.tags || []), ...(p.keywords || [])]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(this.query)) return false;
      }
      return true;
    });
  }

  renderList() {
    const container = document.getElementById('pmProtocolList');
    const countEl = document.getElementById('pmListCount');
    if (!container) return;

    const list = this.getFilteredProtocols();
    if (countEl) countEl.textContent = `${list.length} protocol${list.length === 1 ? '' : 's'}`;

    if (!list.length) {
      container.innerHTML = '<div class="pm-empty"><i class="fas fa-search"></i><p>No protocols match your current filter.</p></div>';
      return;
    }

    const favSet = new Set(this.prefs.favoriteIds || []);
    const activeIds = new Set(Object.values(this.getActiveProtocolMap()));
    const projectIds = window.ProtocolSchema.matchingProjectProtocolIds(this.snapshot, this.projectRefs);

    container.innerHTML = list
      .map(p => {
        const isSel = p.id === this.selectedId && !this.isNewMode && !this.isPdfImportMode;
        const isFav = favSet.has(p.id);
        const isActive = activeIds.has(p.id);
        const highlights = (p.highlights || [])
          .slice(0, 2)
          .map(h => `<span class="pm-pill">${this.esc(h)}</span>`)
          .join('');
        return `<article class="pm-card${isSel ? ' selected' : ''}" data-protocol-id="${this.esc(p.id)}" role="option" aria-selected="${isSel}">
          <div class="pm-card-top">
            <div class="pm-card-title">${this.esc(p.name)}</div>
            <button type="button" class="pm-star-btn${isFav ? ' active' : ''}" data-star-id="${this.esc(p.id)}" title="Toggle Lab Favorite">
              <i class="${isFav ? 'fas' : 'far'} fa-star"></i>
            </button>
          </div>
          <div class="pm-card-meta">
            <span class="pm-pill">${this.esc(p.vendor)}</span>
            ${p.catalogNumber ? `<span class="pm-pill">${this.esc(p.catalogNumber)}</span>` : ''}
            ${projectIds.has(p.id) ? '<span class="pm-pill pm-pill-project"><i class="fas fa-folder" aria-hidden="true"></i> <span data-i18n-copy>Project linked</span></span>' : ''}
            ${isActive ? '<span class="pm-pill pm-pill-active"><i class="fas fa-check" aria-hidden="true"></i> <span data-i18n-copy>Lab Default</span></span>' : ''}
            ${p.source === 'user' ? '<span class="pm-pill pm-pill-custom">Custom</span>' : ''}
            ${highlights}
          </div>
          <div class="pm-card-desc">${this.esc(p.description)}</div>
        </article>`;
      })
      .join('');

    window.i18nManager?.updateDOM(container);
    container.querySelectorAll('[data-protocol-id]').forEach(card => {
      card.addEventListener('click', e => {
        if (e.target.closest('[data-star-id]')) return;
        this.selectedId = card.dataset.protocolId;
        this.isNewMode = false;
        this.isPdfImportMode = false;
        this.renderList();
        this.renderDetail();
      });
    });

    container.querySelectorAll('[data-star-id]').forEach(btn => {
      btn.addEventListener('click', async e => {
        e.stopPropagation();
        const pid = btn.dataset.starId;
        const set = new Set(this.prefs.favoriteIds || []);
        if (set.has(pid)) set.delete(pid);
        else set.add(pid);
        this.prefs.favoriteIds = [...set];
        await this.persistPrefs();
        this.renderAll();
      });
    });
  }

  updateDetailTabs() {
    document.querySelectorAll('[data-detail-tab]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.detailTab === this.detailTab);
    });
  }

  async loadFullProtocol(id) {
    if (!id) return null;
    if (this.fullCache.has(id)) return this.fullCache.get(id);
    if (!this.api?.getProtocol) return null;
    const res = await this.api.getProtocol(id);
    if (res?.success && res.protocol) {
      this.fullCache.set(id, res.protocol);
      return res.protocol;
    }
    return null;
  }

  async updateWorkspaceProtocol(protocolId, action = 'select') {
    if (!this.inWorkspace) return;
    try {
      const result = await window.ipcRenderer.invoke('workspace-chat:protocol', { action, protocolId });
      if (!result?.success) this.setStatus(result?.error || 'Workspace AI is unavailable.');
    } catch (error) {
      this.setStatus(error.message);
    }
  }

  async renderDetail() {
    const header = document.getElementById('pmDetailHeader');
    const body = document.getElementById('pmDetailBody');
    const quick = document.getElementById('pmDetailQuickActions');
    if (!body || !header) return;

    const id = this.selectedId;
    let proto;
    try {
      proto = id ? await this.loadFullProtocol(id) : null;
    } catch (error) {
      this.setStatus(error.message);
    }
    if (id !== this.selectedId || this.isNewMode || this.isPdfImportMode) return;
    this.updateWorkspaceProtocol(proto?.id || null);
    if (!proto) {
      quick.replaceChildren();
      header.hidden = true;
      body.innerHTML = '<div class="pm-empty"><i class="fas fa-flask"></i><p>Select a protocol to view details.</p></div>';
      return;
    }

    header.hidden = false;
    this.updateDetailTabs();

    const activeMap = this.getActiveProtocolMap();
    const isActive = Object.values(activeMap).includes(proto.id);
    quick.innerHTML = `
      ${this.inWorkspace ? '<button type="button" class="pm-btn pm-btn-sm" id="pmAskAiBtn" data-i18n-copy-attrs="title" title="Reference this saved protocol in Workspace AI"><i class="fas fa-comment" aria-hidden="true"></i> <span data-i18n-copy>Ask AI</span></button>' : ''}
      <button type="button" class="pm-btn pm-btn-sm ${isActive ? '' : 'pm-btn-primary'}" id="pmUseInDesignBtn">
        <i class="fas fa-check-circle"></i> <span data-i18n-copy>${isActive ? 'Lab Default' : 'Set as Lab Default'}</span>
      </button>
      <button type="button" class="pm-btn pm-btn-sm" id="pmForkBtn" title="Fork a customizable laboratory copy">
        <i class="fas fa-code-branch"></i> Fork
      </button>
      <button type="button" class="pm-btn pm-btn-sm" id="pmExportOneBtn" title="Export this protocol as YAML">
        <i class="fas fa-download"></i>
      </button>
      ${proto.source === 'user' ? '<button type="button" class="pm-btn pm-btn-sm pm-btn-danger" id="pmDeleteBtn" title="Delete custom protocol"><i class="fas fa-trash"></i></button>' : ''}
    `;

    window.i18nManager?.updateDOM(quick);
    const ask = document.getElementById('pmAskAiBtn');
    if (ask) {
      ask.addEventListener('click', () => this.updateWorkspaceProtocol(proto.id, 'ask'));
    }
    document.getElementById('pmUseInDesignBtn')?.addEventListener('click', async () => {
      const slot =
        proto.category === 'cloning_assembly' && proto.subcategory === 'golden_gate' ? 'golden_gate' : proto.category;
      this.prefs.activeProtocols = { ...(this.prefs.activeProtocols || {}), [slot]: proto.id };
      await this.persistPrefs();
      this.renderActiveSummary();
      this.renderList();
      this.renderDetail();
      this.setStatus(`Assigned "${proto.name}" as lab default for ${slot}.`);
    });

    document.getElementById('pmForkBtn')?.addEventListener('click', async () => {
      if (!this.api?.forkProtocol) return;
      const res = await this.api.forkProtocol(proto.id, {});
      if (res?.success && res.protocol) {
        this.fullCache.clear();
        if (res.snapshot) this.snapshot = res.snapshot;
        this.selectedId = res.protocol.id;
        this.detailTab = 'edit';
        this.renderAll();
        this.setStatus(`Forked "${proto.id}" → "${res.protocol.id}".`);
      } else {
        this.setStatus(`Fork failed: ${res?.error || 'unknown error'}`);
      }
    });

    document.getElementById('pmExportOneBtn')?.addEventListener('click', async () => {
      const res = await this.api?.exportProtocols?.({ protocolIds: [proto.id], format: 'yaml' });
      if (res?.success && !res.canceled) this.setStatus(`Exported ${proto.id} to ${res.filePath}.`);
    });

    document.getElementById('pmDeleteBtn')?.addEventListener('click', async () => {
      if (!window.confirm(`Delete custom protocol "${proto.name}"?`)) return;
      const res = await this.api?.deleteUserProtocol?.(proto.id);
      if (res?.success) {
        this.fullCache.clear();
        if (res.snapshot) this.snapshot = res.snapshot;
        this.selectedId = this.snapshot?.protocols?.[0]?.id || null;
        this.detailTab = 'overview';
        this.renderAll();
        this.setStatus(`Deleted custom protocol "${proto.id}".`);
      } else {
        this.setStatus(`Delete failed: ${res?.error || 'unknown error'}`);
      }
    });

    if (this.detailTab === 'calculator') {
      this.renderCalculator(proto);
    } else if (this.detailTab === 'edit') {
      this.renderEditor(proto);
    } else {
      this.renderOverview(proto);
    }
  }

  renderOverview(proto) {
    const body = document.getElementById('pmDetailBody');
    if (!body) return;
    const dc = proto.designConstraints || {};
    const bt = proto.benchTemplate || {};
    const mix = this.Evaluator ? this.Evaluator.calculateMix(proto, { reactions: 1 }) : null;

    const kvItems = [
      ['Protocol ID', proto.id],
      ['Vendor', proto.vendor],
      ['Catalog #', proto.catalogNumber || '—'],
      ['Category', this.snapshot?.categories?.[proto.category]?.name || proto.category],
      ['Reaction Volume', bt.reactionVolumeUl ? `${bt.reactionVolumeUl} µL` : '—'],
      ['Extension Speed', bt.extensionSecPerKb ? `${bt.extensionSecPerKb} s/kb` : '—'],
      [
        'Overlap Range',
        dc.overlapLength ? `${dc.overlapLength.min}–${dc.overlapLength.max} bp (rec. ${dc.overlapLength.recommended} bp)` : '—',
      ],
      [
        'Part Count Range',
        proto.compatibility?.partCountRange ? `${proto.compatibility.partCountRange[0]}–${proto.compatibility.partCountRange[1]} insert(s)` : '—',
      ],
      ['Buffer / End Type', proto.compatibility?.bufferName || proto.compatibility?.endType || '—'],
    ].filter(([, v]) => v && v !== '—');

    const compRows = (mix?.components || [])
      .map(
        c => `<tr>
          <td>${this.esc(c.name)}</td>
          <td class="num">${c.perReactionUl !== null ? `${c.perReactionUl} µL` : 'variable'}</td>
          <td>${this.esc(c.finalConc || '')}</td>
        </tr>`
      )
      .join('');

    const tcSteps = [...(mix?.thermocyclerSteps || []), ...(mix?.incubationSteps || [])]
      .map(s => `<li>${this.esc(s)}</li>`)
      .join('');

    const procedureSteps = (Array.isArray(bt.procedureSteps) ? bt.procedureSteps : [])
      .filter(s => typeof s === 'string' && s.trim())
      .map(s => `<li><span>${this.esc(s)}</span></li>`)
      .join('');

    const mitigations = (bt.mitigations || [])
      .map(m => `<div class="pm-callout"><strong>${this.esc(m.when || 'Note')}:</strong> ${this.esc(m.note)}</div>`)
      .join('');

    const troubleshooting = (bt.troubleshooting || [])
      .map(t => `<li><strong>${this.esc(t.issue)}:</strong> ${this.esc(t.advice)}</li>`)
      .join('');

    body.innerHTML = `
      <div>
        <h2 style="font-size:17px;font-weight:700;margin-bottom:4px;">${this.esc(proto.name)}</h2>
        <p style="color:var(--pm-text-secondary);font-size:13px;">${this.esc(proto.description)}</p>
        <div class="pm-kv-grid">
          ${kvItems
            .map(
              ([k, v]) => `<div class="pm-kv"><div class="pm-kv-label">${this.esc(k)}</div><div class="pm-kv-val">${this.esc(v)}</div></div>`
            )
            .join('')}
        </div>
      </div>

      ${dc.annealingRule?.note ? `<div class="pm-callout"><strong>Annealing Rule:</strong> ${this.esc(dc.annealingRule.note)}</div>` : ''}

      <div class="pm-section">
        <h3><i class="fas fa-vial"></i> Standard 1× Reaction Mix</h3>
        <table class="pm-table">
          <thead><tr><th>Component</th><th class="num">Volume</th><th>Final Conc. / Amount</th></tr></thead>
          <tbody>${compRows || '<tr><td colspan="3">No fixed components listed.</td></tr>'}</tbody>
        </table>
      </div>

      ${
        tcSteps
          ? `<div class="pm-section"><h3><i class="fas fa-thermometer-half"></i> Thermocycler / Incubation Program</h3><ul class="pm-step-list">${tcSteps}</ul></div>`
          : ''
      }

      ${
        procedureSteps
          ? `<div class="pm-section"><h3><i class="fas fa-list-ol"></i> <span data-i18n-copy>Experimental Method Steps</span></h3><ol class="pm-ordered-steps">${procedureSteps}</ol></div>`
          : ''
      }

      ${mitigations ? `<div class="pm-section"><h3><i class="fas fa-shield-alt"></i> Wet-Lab Mitigations</h3>${mitigations}</div>` : ''}

      ${
        troubleshooting
          ? `<div class="pm-section"><h3><i class="fas fa-tools"></i> Troubleshooting</h3><ul class="pm-step-list">${troubleshooting}</ul></div>`
          : ''
      }

      ${
        proto.notes
          ? `<div class="pm-section"><h3><i class="fas fa-sticky-note"></i> <span data-i18n-copy>Notes</span></h3><div class="pm-callout" style="border-left-color:var(--pm-accent);background:var(--pm-accent-soft);white-space:pre-wrap;">${this.esc(proto.notes)}</div></div>`
          : ''
      }
    `;
    window.i18nManager?.updateDOM(body);
  }

  renderCalculator(proto) {
    const body = document.getElementById('pmDetailBody');
    const c = this.calcInputs;
    const isPcr = proto.category === 'pcr_polymerase';
    const isAssembly = proto.category === 'cloning_assembly' || proto.category === 'restriction_digest';

    body.innerHTML = `
      <h2 style="font-size:16px;font-weight:700;margin-bottom:10px;">Master Mix & Stoichiometry Calculator — ${this.esc(proto.shortName || proto.name)}</h2>
      <div class="pm-form-grid" id="pmCalcForm">
        <div class="pm-field">
          <label>Reactions (N)</label>
          <input type="number" min="1" max="384" data-calc="reactions" value="${this.esc(c.reactions)}" />
        </div>
        <div class="pm-field">
          <label>Overage (%)</label>
          <input type="number" min="0" max="50" data-calc="overagePercent" value="${this.esc(c.overagePercent)}" />
        </div>
        <div class="pm-field">
          <label>Rxn Volume (µL, optional)</label>
          <input type="number" min="5" max="200" step="1" placeholder="${this.esc(proto.benchTemplate?.reactionVolumeUl || 20)}" data-calc="reactionVolumeUl" value="${this.esc(c.reactionVolumeUl)}" />
        </div>
        ${
          isPcr
            ? `<div class="pm-field"><label>Amplicon Length (bp)</label><input type="number" min="50" data-calc="ampliconLengthBp" value="${this.esc(c.ampliconLengthBp)}" /></div>
               <div class="pm-field"><label>Fwd Primer Tm (°C)</label><input type="number" step="0.5" data-calc="tmForward" value="${this.esc(c.tmForward)}" /></div>
               <div class="pm-field"><label>Rev Primer Tm (°C)</label><input type="number" step="0.5" data-calc="tmReverse" value="${this.esc(c.tmReverse)}" /></div>`
            : ''
        }
        ${
          isAssembly
            ? `<div class="pm-field"><label>Vector Length (bp)</label><input type="number" min="500" data-calc="vectorLengthBp" value="${this.esc(c.vectorLengthBp)}" /></div>
               <div class="pm-field"><label>Insert Length (bp)</label><input type="number" min="50" data-calc="insertLengthBp" value="${this.esc(c.insertLengthBp)}" /></div>
               <div class="pm-field"><label>Vector Mass (ng)</label><input type="number" min="5" data-calc="vectorMassNg" value="${this.esc(c.vectorMassNg)}" /></div>
               <div class="pm-field"><label>Insert Parts</label><input type="number" min="1" max="12" data-calc="partCount" value="${this.esc(c.partCount)}" /></div>
               <div class="pm-field"><label>Vector Conc. (ng/µL)</label><input type="number" step="1" placeholder="optional" data-calc="vectorConcNgPerUl" value="${this.esc(c.vectorConcNgPerUl)}" /></div>
               <div class="pm-field"><label>Insert Conc. (ng/µL)</label><input type="number" step="1" placeholder="optional" data-calc="insertConcNgPerUl" value="${this.esc(c.insertConcNgPerUl)}" /></div>`
            : ''
        }
      </div>
      <div style="margin-top:12px;display:flex;gap:8px;">
        <button type="button" class="pm-btn pm-btn-primary pm-btn-sm" id="pmCopyMixMdBtn"><i class="fas fa-copy"></i> Copy Bench Sheet (Markdown)</button>
      </div>
      <div id="pmCalcOutput" class="pm-section"></div>
    `;

    const recompute = () => {
      if (!this.Evaluator) return;
      const mix = this.Evaluator.calculateMix(proto, {
        reactions: Number(this.calcInputs.reactions) || 1,
        overagePercent: Number(this.calcInputs.overagePercent),
        reactionVolumeUl: this.calcInputs.reactionVolumeUl ? Number(this.calcInputs.reactionVolumeUl) : undefined,
        ampliconLengthBp: Number(this.calcInputs.ampliconLengthBp) || 1500,
        tmForward: Number(this.calcInputs.tmForward) || 60,
        tmReverse: Number(this.calcInputs.tmReverse) || 60,
        vectorLengthBp: Number(this.calcInputs.vectorLengthBp) || 4000,
        insertLengthBp: Number(this.calcInputs.insertLengthBp) || 1000,
        vectorMassNg: Number(this.calcInputs.vectorMassNg) || 50,
        vectorConcNgPerUl: this.calcInputs.vectorConcNgPerUl ? Number(this.calcInputs.vectorConcNgPerUl) : undefined,
        insertConcNgPerUl: this.calcInputs.insertConcNgPerUl ? Number(this.calcInputs.insertConcNgPerUl) : undefined,
        partCount: Number(this.calcInputs.partCount) || 1,
      });
      this._lastCalcMarkdown = mix.markdown;

      const out = document.getElementById('pmCalcOutput');
      if (!out) return;
      out.innerHTML = `
        <div class="pm-kv-grid" style="margin-bottom:12px;">
          <div class="pm-kv"><div class="pm-kv-label">Master Mix Scale</div><div class="pm-kv-val">×${mix.scaleFactor} (${mix.reactions} rxns + ${mix.overagePercent}%)</div></div>
          <div class="pm-kv"><div class="pm-kv-label">Per-Rxn Volume</div><div class="pm-kv-val">${mix.reactionVolumeUl} µL</div></div>
          ${isPcr ? `<div class="pm-kv"><div class="pm-kv-label">Recommended Ta</div><div class="pm-kv-val">${mix.recommendedTa} °C</div></div><div class="pm-kv"><div class="pm-kv-label">Extension Time</div><div class="pm-kv-val">${mix.extensionSec} s</div></div>` : ''}
          ${mix.stoichiometry ? `<div class="pm-kv"><div class="pm-kv-label">Molar Ratio</div><div class="pm-kv-val">${this.esc(mix.stoichiometry.molarRatio)}</div></div><div class="pm-kv"><div class="pm-kv-label">Insert Needed</div><div class="pm-kv-val">${mix.stoichiometry.insertMassNg} ng (${mix.stoichiometry.insertPmol} pmol)</div></div>` : ''}
        </div>
        <table class="pm-table">
          <thead><tr><th>Component</th><th class="num">1× Rxn (µL)</th><th class="num">Master Mix (µL)</th><th>Final Conc. / Amount</th></tr></thead>
          <tbody>
            ${mix.components
              .map(
                row => `<tr>
                  <td>${this.esc(row.name)}</td>
                  <td class="num">${row.perReactionUl !== null ? row.perReactionUl : 'variable'}</td>
                  <td class="num">${row.masterMixUl !== null ? `<strong>${row.masterMixUl}</strong>` : '—'}</td>
                  <td>${this.esc(row.finalConc || '')}</td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>
        ${
          mix.thermocyclerSteps.length || mix.incubationSteps.length
            ? `<div class="pm-section"><h3>Program</h3><ul class="pm-step-list">${[...mix.thermocyclerSteps, ...mix.incubationSteps].map(s => `<li>${this.esc(s)}</li>`).join('')}</ul></div>`
            : ''
        }
      `;
    };

    body.querySelectorAll('[data-calc]').forEach(input => {
      input.addEventListener('input', () => {
        this.calcInputs[input.dataset.calc] = input.value;
        recompute();
      });
    });

    document.getElementById('pmCopyMixMdBtn')?.addEventListener('click', async () => {
      if (!this._lastCalcMarkdown) return;
      try {
        await navigator.clipboard.writeText(this._lastCalcMarkdown);
        this.setStatus('Copied Master Mix bench sheet (Markdown) to clipboard.');
      } catch {
        this.setStatus('Clipboard write unavailable.');
      }
    });

    recompute();
  }

  renderEditor(proto) {
    const header = document.getElementById('pmDetailHeader');
    const body = document.getElementById('pmDetailBody');
    if (header && this.isNewMode) header.hidden = false;

    const isBuiltin = proto && proto.source === 'builtin';
    const draft = proto
      ? {
          id: isBuiltin ? `${proto.id}_lab` : proto.id,
          name: isBuiltin ? `${proto.name} (Lab Custom)` : proto.name,
          vendor: proto.vendor || 'Custom',
          catalogNumber: proto.catalogNumber || '',
          category: proto.category || 'pcr_polymerase',
          description: proto.description || '',
          designConstraints: proto.designConstraints || {},
          benchTemplate: proto.benchTemplate || { reactionVolumeUl: 20, components: [] },
        }
      : {
          id: '',
          name: '',
          vendor: 'Lab Custom',
          catalogNumber: '',
          category: 'pcr_polymerase',
          description: '',
          designConstraints: { overlapLength: { recommended: 18, min: 15, max: 20 } },
          benchTemplate: {
            reactionVolumeUl: 20,
            components: [{ name: '2X Master Mix', volumeUl: 10, finalConc: '1X', inMasterMix: true }],
            fillToVolumeReagent: 'ddH2O',
          },
        };

    const categories = Object.values(this.snapshot?.categories || {});
    body.innerHTML = `
      <h2 style="font-size:16px;font-weight:700;margin-bottom:6px;">${
        this.isNewMode ? 'Create Custom Protocol' : isBuiltin ? `Fork Built-in Protocol (${this.esc(proto.id)})` : `Edit Custom Protocol (${this.esc(proto.id)})`
      }</h2>
      ${isBuiltin ? '<div class="pm-callout" style="margin-bottom:12px;">Built-in protocols are read-only. Saving will create a customized copy in your user library.</div>' : ''}
      <div class="pm-form-grid">
        <div class="pm-field"><label>Protocol ID *</label><input id="edId" value="${this.esc(draft.id)}" placeholder="e.g., lab_q5_20ul" /></div>
        <div class="pm-field"><label>Name *</label><input id="edName" value="${this.esc(draft.name)}" placeholder="Full protocol or kit name" /></div>
        <div class="pm-field"><label>Vendor</label><input id="edVendor" value="${this.esc(draft.vendor)}" /></div>
        <div class="pm-field"><label>Catalog #</label><input id="edCatalog" value="${this.esc(draft.catalogNumber)}" /></div>
        <div class="pm-field">
          <label>Category *</label>
          <select id="edCategory">${categories.map(c => `<option value="${this.esc(c.id)}"${c.id === draft.category ? ' selected' : ''}>${this.esc(c.name)}</option>`).join('')}</select>
        </div>
      </div>
      <div class="pm-field" style="margin-top:10px;">
        <label>Description</label>
        <input id="edDesc" value="${this.esc(draft.description)}" />
      </div>
      <div class="pm-field" style="margin-top:10px;">
        <label>Design Constraints (JSON — overlapLength, tmConditions, annealingRule, stoichiometry)</label>
        <textarea id="edConstraints">${this.esc(JSON.stringify(draft.designConstraints, null, 2))}</textarea>
      </div>
      <div class="pm-field" style="margin-top:10px;">
        <label>Bench Template (JSON — reactionVolumeUl, extensionSecPerKb, components, thermocycler, incubation)</label>
        <textarea id="edBench">${this.esc(JSON.stringify(draft.benchTemplate, null, 2))}</textarea>
      </div>
      <div style="margin-top:14px;display:flex;gap:8px;align-items:center;">
        <button type="button" class="pm-btn pm-btn-primary" id="edSaveBtn"><i class="fas fa-save"></i> Save Protocol</button>
        <span id="edError" style="color:var(--pm-danger);font-size:12px;"></span>
      </div>
    `;

    document.getElementById('edSaveBtn')?.addEventListener('click', async () => {
      const errEl = document.getElementById('edError');
      if (errEl) errEl.textContent = '';
      let designConstraints;
      let benchTemplate;
      try {
        designConstraints = JSON.parse(document.getElementById('edConstraints').value || '{}');
        benchTemplate = JSON.parse(document.getElementById('edBench').value || '{}');
      } catch (parseErr) {
        if (errEl) errEl.textContent = `Invalid JSON: ${parseErr.message}`;
        return;
      }

      const payload = {
        id: document.getElementById('edId').value.trim(),
        name: document.getElementById('edName').value.trim(),
        vendor: document.getElementById('edVendor').value.trim(),
        catalogNumber: document.getElementById('edCatalog').value.trim(),
        category: document.getElementById('edCategory').value,
        description: document.getElementById('edDesc').value.trim(),
        basedOn: isBuiltin ? proto.id : proto?.basedOn || null,
        compatibility: proto?.compatibility || {},
        tags: proto?.tags || [],
        designConstraints,
        benchTemplate,
      };

      const res = await this.api?.saveUserProtocol?.(payload, { overwrite: true });
      if (res?.success && res.protocol) {
        this.fullCache.clear();
        if (res.snapshot) this.snapshot = res.snapshot;
        this.isNewMode = false;
        this.selectedId = res.protocol.id;
        this.detailTab = 'overview';
        this.renderAll();
        this.setStatus(`Saved custom protocol "${res.protocol.id}".`);
      } else {
        if (errEl) errEl.textContent = res?.error || 'Failed to save protocol.';
      }
    });
  }

  // --- PDF Protocol Import & Auto-Recognition Workbench ----------------------

  async startPdfImport({ append = false } = {}) {
    if (!this.api?.pickAndParseProtocolPdfs) {
      this.setStatus(this.copy('PDF protocol import is unavailable in this environment.'));
      return;
    }
    this.setStatus(this.copy('Selecting and parsing protocol PDF(s)…'));
    const res = await this.api.pickAndParseProtocolPdfs({});
    if (res?.canceled) {
      this.setStatus(this.copy('PDF import canceled.'));
      return;
    }
    this._ingestParsedPdfBatch(res, { append });
  }

  async importDroppedPdfFiles(fileList, { append = false } = {}) {
    if (!this.api?.parseProtocolPdfBuffers) {
      this.setStatus(this.copy('PDF protocol import is unavailable in this environment.'));
      return;
    }
    this.setStatus(this.copy('Reading and parsing dropped PDF(s)…'));
    try {
      const payloads = [];
      for (const file of fileList.slice(0, 20)) {
        const buf = await file.arrayBuffer();
        payloads.push({ fileName: file.name, data: new Uint8Array(buf) });
      }
      const res = await this.api.parseProtocolPdfBuffers(payloads);
      this._ingestParsedPdfBatch(res, { append });
    } catch (error) {
      this.setStatus(`PDF import failed: ${error.message}`);
    }
  }

  _ingestParsedPdfBatch(res, { append = false } = {}) {
    const rawItems = Array.isArray(res?.items) ? res.items : [];
    if (!rawItems.length) {
      this.setStatus(res?.error || this.copy('No PDF protocols could be parsed.'));
      return;
    }

    const mapped = rawItems.map(item => ({
      ...item,
      saved: false,
      aiEnhanced: false,
      aiBusy: false,
      aiError: '',
      draft: item.protocol ? JSON.parse(JSON.stringify(item.protocol)) : null,
    }));

    if (append && this.pdfImportItems.length > 0) {
      this.syncCurrentPdfDraftFromForm();
      const startIndex = this.pdfImportItems.length;
      this.pdfImportItems.push(...mapped);
      this.pdfImportIndex = startIndex;
    } else {
      this.pdfImportItems = mapped;
      this.pdfImportIndex = 0;
    }

    this.isNewMode = false;
    this.isPdfImportMode = true;
    this.updateWorkspaceProtocol(null);
    this.renderList();
    this.renderPdfImportWorkbench();
    this.setStatus(
      this.copy('Parsed {{parsed}} of {{total}} PDF protocol(s). Review and save below.', {
        parsed: res.parsedCount ?? mapped.filter(i => i.draft).length,
        total: rawItems.length,
      })
    );
  }

  async _ensureHeadlessLlm() {
    if (this._llmConfigManager) return this._llmConfigManager;
    if (typeof window === 'undefined' || !window.LLMConfigManager) return null;
    if (!this._llmInitPromise) {
      this._llmInitPromise = (async () => {
        const cfg = window.ConfigManager ? new window.ConfigManager() : null;
        if (cfg?.waitForInitialization) await cfg.waitForInitialization();
        else if (cfg?.waitForInit) await cfg.waitForInit();
        const llm = new window.LLMConfigManager(null, cfg);
        if (llm.waitForInitialization) await llm.waitForInitialization();
        this._llmConfigManager = llm;
        return llm;
      })().catch(error => {
        this._llmInitPromise = null;
        console.warn('[Protocol Manager] Headless LLM initialization failed:', error);
        return null;
      });
    }
    return this._llmInitPromise;
  }

  async runAiExtractForCurrentPdf() {
    const item = this.pdfImportItems[this.pdfImportIndex];
    const Parser = typeof window !== 'undefined' ? window.ProtocolPdfParser : null;
    if (!item || !item.rawTextExcerpt || !Parser) return;

    this.syncCurrentPdfDraftFromForm();
    item.aiBusy = true;
    item.aiError = '';
    this.renderPdfImportWorkbench();
    this.setStatus(this.copy('Running AI deep extraction on {{file}}…', { file: item.fileName }));

    try {
      const llm = await this._ensureHeadlessLlm();
      if (!llm || !llm.isConfigured?.()) {
        item.aiBusy = false;
        item.aiError = this.copy('No LLM provider is configured. Configure an AI model in Settings, or edit the auto-detected fields directly.');
        this.renderPdfImportWorkbench();
        this.setStatus(item.aiError);
        return;
      }

      const messages = Parser.buildAiProtocolExtractionMessages(item.rawTextExcerpt, item.draft || {}, item.fileName);
      const reply = await llm.sendMessageWithHistory(messages, null, null, {
        nativeFunctionCalling: false,
        constrainedToolOutput: false,
        disableStreaming: true,
        temperatureOverride: 0.1,
        maxOutputTokensOverride: 3000,
      });

      const rawText =
        typeof llm.extractProviderText === 'function'
          ? llm.extractProviderText(typeof reply === 'string' ? reply : reply?.content)
          : typeof reply === 'string'
            ? reply
            : String(reply?.content || '');

      const existingIds = Object.keys(this.snapshot?.protocolsById || {});
      const merged = Parser.mergeAiExtractedProtocol(item.draft || {}, rawText, { existingIds });
      if (!merged.success || !merged.protocol) {
        item.aiError = merged.error || this.copy('AI extraction returned an invalid protocol format.');
        this.setStatus(item.aiError);
      } else {
        item.draft = merged.protocol;
        item.aiEnhanced = true;
        item.aiError = '';
        if (item.extractionMeta) {
          item.extractionMeta.method = 'ai';
          item.extractionMeta.confidence = {
            ...(item.extractionMeta.confidence || {}),
            vendor: 'high',
            category: 'high',
            hasCatalogNumber: Boolean(merged.protocol.catalogNumber),
            componentCount: (merged.protocol.benchTemplate?.components || []).length,
            stepCount: (merged.protocol.benchTemplate?.procedureSteps || []).length,
            incubationCount: (merged.protocol.benchTemplate?.incubation || []).length,
            hasThermocycler: Boolean(merged.protocol.benchTemplate?.thermocycler),
          };
        }
        this.setStatus(this.copy('AI deep extraction completed for {{file}}.', { file: item.fileName }));
      }
    } catch (error) {
      item.aiError = `AI extraction failed: ${error.message}`;
      this.setStatus(item.aiError);
    } finally {
      item.aiBusy = false;
      this.renderPdfImportWorkbench();
    }
  }

  syncCurrentPdfDraftFromForm() {
    const item = this.pdfImportItems[this.pdfImportIndex];
    if (!item || !item.draft) return { ok: true };
    const idEl = document.getElementById('pdfEdId');
    if (!idEl) return { ok: true };

    const draft = item.draft;
    draft.id = idEl.value.trim();
    draft.name = document.getElementById('pdfEdName')?.value.trim() || '';
    draft.shortName = draft.name.length > 42 ? `${draft.name.slice(0, 39).trim()}…` : draft.name;
    draft.vendor = document.getElementById('pdfEdVendor')?.value.trim() || 'Custom';
    draft.catalogNumber = document.getElementById('pdfEdCatalog')?.value.trim() || '';
    draft.category = document.getElementById('pdfEdCategory')?.value || draft.category || 'pcr_polymerase';
    draft.subcategory = document.getElementById('pdfEdSubcategory')?.value.trim() || '';
    draft.officialUrl = document.getElementById('pdfEdUrl')?.value.trim() || '';
    draft.description = document.getElementById('pdfEdDesc')?.value.trim() || '';
    draft.notes = document.getElementById('pdfEdNotes')?.value.trim() || '';

    const bt = { ...(draft.benchTemplate || {}) };
    const rxnVol = Number(document.getElementById('pdfEdVol')?.value);
    if (Number.isFinite(rxnVol) && rxnVol > 0) bt.reactionVolumeUl = rxnVol;
    const extSpeed = Number(document.getElementById('pdfEdExtSpeed')?.value);
    if (Number.isFinite(extSpeed) && extSpeed > 0) bt.extensionSecPerKb = extSpeed;
    else delete bt.extensionSecPerKb;
    const fillReagent = document.getElementById('pdfEdFillReagent')?.value.trim() || '';
    if (fillReagent) bt.fillToVolumeReagent = fillReagent;
    else delete bt.fillToVolumeReagent;

    // Collect component table rows
    const compRows = [...document.querySelectorAll('#pdfComponentsBody tr[data-comp-row]')];
    bt.components = compRows
      .map(row => {
        const name = row.querySelector('[data-comp-field="name"]')?.value.trim() || '';
        const volRaw = row.querySelector('[data-comp-field="volumeUl"]')?.value.trim() || '';
        const finalConc = row.querySelector('[data-comp-field="finalConc"]')?.value.trim() || '';
        const inMasterMix = Boolean(row.querySelector('[data-comp-field="inMasterMix"]')?.checked);
        const role = row.dataset.compRole || '';
        if (!name) return null;
        const vol = volRaw !== '' ? Number(volRaw) : NaN;
        return {
          name,
          ...(Number.isFinite(vol) && vol > 0 ? { volumeUl: vol } : {}),
          ...(finalConc ? { finalConc } : {}),
          ...(role && role !== 'reagent' ? { role } : {}),
          inMasterMix,
        };
      })
      .filter(Boolean);

    // Collect procedure steps
    const stepInputs = [...document.querySelectorAll('#pdfStepsEditor textarea[data-step-idx]')];
    const procedureSteps = stepInputs.map(el => el.value.trim()).filter(Boolean);
    if (procedureSteps.length) bt.procedureSteps = procedureSteps;
    else delete bt.procedureSteps;

    // Advanced JSON blocks
    const parseJsonBlock = (elId, label) => {
      const el = document.getElementById(elId);
      if (!el) return { ok: true, value: undefined };
      const raw = el.value.trim();
      if (!raw) return { ok: true, value: undefined };
      try {
        return { ok: true, value: JSON.parse(raw) };
      } catch (err) {
        return { ok: false, error: `${label}: ${err.message}` };
      }
    };

    const dcRes = parseJsonBlock('pdfEdConstraints', 'Design Constraints JSON');
    if (!dcRes.ok) return dcRes;
    if (dcRes.value && typeof dcRes.value === 'object') draft.designConstraints = dcRes.value;

    const tcRes = parseJsonBlock('pdfEdThermocycler', 'Thermocycler JSON');
    if (!tcRes.ok) return tcRes;
    if (tcRes.value && typeof tcRes.value === 'object' && Object.keys(tcRes.value).length) bt.thermocycler = tcRes.value;
    else delete bt.thermocycler;

    const incRes = parseJsonBlock('pdfEdIncubation', 'Incubation JSON');
    if (!incRes.ok) return incRes;
    if (Array.isArray(incRes.value) && incRes.value.length) bt.incubation = incRes.value;
    else delete bt.incubation;

    draft.benchTemplate = bt;
    return { ok: true };
  }

  renderPdfImportWorkbench() {
    const header = document.getElementById('pmDetailHeader');
    const body = document.getElementById('pmDetailBody');
    const quick = document.getElementById('pmDetailQuickActions');
    if (!body) return;
    if (header) header.hidden = true;
    quick?.replaceChildren();

    const item = this.pdfImportItems[this.pdfImportIndex];
    if (!item) {
      this.isPdfImportMode = false;
      this.renderDetail();
      return;
    }

    const validUnsavedCount = this.pdfImportItems.filter(i => i.draft && !i.saved).length;
    const queueHtml = this.pdfImportItems
      .map((entry, idx) => {
        const active = idx === this.pdfImportIndex;
        const icon = entry.saved
          ? 'fa-check-circle'
          : !entry.draft
            ? 'fa-exclamation-circle'
            : entry.aiEnhanced
              ? 'fa-magic'
              : 'fa-file-pdf';
        const cls = ['pm-pdf-tab', active ? 'active' : '', entry.saved ? 'saved' : '', !entry.draft ? 'error' : '']
          .filter(Boolean)
          .join(' ');
        const vendorTag = entry.draft?.vendor ? `<span class="pm-pill">${this.esc(entry.draft.vendor)}</span>` : '';
        return `<button type="button" class="${cls}" data-pdf-tab="${idx}" title="${this.esc(entry.fileName)}">
          <i class="fas ${icon}" aria-hidden="true"></i>
          <span class="pm-pdf-tab-name">${this.esc(entry.fileName)}</span>
          ${vendorTag}
        </button>`;
      })
      .join('');

    if (!item.draft) {
      body.innerHTML = `
        <div class="pm-pdf-toolbar">
          <h2 style="font-size:16px;font-weight:700;"><i class="fas fa-file-pdf" style="color:var(--pm-accent);"></i> <span data-i18n-copy>Import Protocol PDFs</span></h2>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="pm-btn pm-btn-sm" id="pdfAddMoreBtn"><i class="fas fa-plus"></i> <span data-i18n-copy>Add PDFs</span></button>
            <button type="button" class="pm-btn pm-btn-sm" id="pdfCancelBtn"><span data-i18n-copy>Close</span></button>
          </div>
        </div>
        <div class="pm-pdf-queue">${queueHtml}</div>
        <div class="pm-callout pm-callout-danger">
          <strong>${this.esc(item.fileName)}</strong>: ${this.esc(item.error || 'Could not parse this PDF file.')}
        </div>
      `;
      this._bindPdfQueueButtons(body);
      window.i18nManager?.updateDOM(body);
      return;
    }

    const draft = item.draft;
    const bt = draft.benchTemplate || {};
    const components = Array.isArray(bt.components) ? bt.components : [];
    const steps = Array.isArray(bt.procedureSteps) ? bt.procedureSteps : [];
    const meta = item.extractionMeta || {};
    const warnings = Array.isArray(meta.warnings) ? meta.warnings : [];
    const categories = Object.values(this.snapshot?.categories || window.ProtocolSchema?.PROTOCOL_CATEGORIES || {});

    const compRowsHtml = components
      .map(
        (c, idx) => `<tr data-comp-row="${idx}" data-comp-role="${this.esc(c.role || 'reagent')}">
          <td><input type="text" data-comp-field="name" value="${this.esc(c.name || '')}" placeholder="Reagent name" /></td>
          <td style="width:92px;"><input type="number" step="0.1" min="0" data-comp-field="volumeUl" value="${c.volumeUl !== undefined && c.volumeUl !== null ? this.esc(c.volumeUl) : ''}" placeholder="µL" /></td>
          <td style="width:140px;"><input type="text" data-comp-field="finalConc" value="${this.esc(c.finalConc || '')}" placeholder="e.g. 1X / 0.5 µM" /></td>
          <td style="width:68px;text-align:center;"><input type="checkbox" data-comp-field="inMasterMix"${c.inMasterMix ? ' checked' : ''} /></td>
          <td style="width:40px;text-align:center;"><button type="button" class="pm-icon-btn" data-remove-comp="${idx}" title="Remove component"><i class="fas fa-times"></i></button></td>
        </tr>`
      )
      .join('');

    const stepsHtml = steps
      .map(
        (s, idx) => `<div class="pm-step-edit-row">
          <span class="pm-step-num">${idx + 1}</span>
          <textarea data-step-idx="${idx}" rows="2">${this.esc(s)}</textarea>
          <div class="pm-step-row-actions">
            <button type="button" class="pm-icon-btn" data-move-step-up="${idx}" title="Move up"${idx === 0 ? ' disabled' : ''}><i class="fas fa-chevron-up"></i></button>
            <button type="button" class="pm-icon-btn" data-move-step-down="${idx}" title="Move down"${idx === steps.length - 1 ? ' disabled' : ''}><i class="fas fa-chevron-down"></i></button>
            <button type="button" class="pm-icon-btn" data-remove-step="${idx}" title="Remove step"><i class="fas fa-trash"></i></button>
          </div>
        </div>`
      )
      .join('');

    body.innerHTML = `
      <div class="pm-pdf-toolbar">
        <h2 style="font-size:16px;font-weight:700;">
          <i class="fas fa-file-pdf" style="color:var(--pm-accent);"></i>
          <span data-i18n-copy>Import Protocol PDFs</span>
        </h2>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="pm-btn pm-btn-sm" id="pdfAddMoreBtn"><i class="fas fa-plus"></i> <span data-i18n-copy>Add PDFs</span></button>
          ${
            this.pdfImportItems.length > 1 && validUnsavedCount > 1
              ? `<button type="button" class="pm-btn pm-btn-sm pm-btn-primary" id="pdfSaveAllBtn"><i class="fas fa-save"></i> <span data-i18n-copy>Save All</span> (${validUnsavedCount})</button>`
              : ''
          }
          <button type="button" class="pm-btn pm-btn-sm" id="pdfCancelBtn"><span data-i18n-copy>Close</span></button>
        </div>
      </div>

      <div class="pm-pdf-queue">${queueHtml}</div>

      <div class="pm-pdf-banner">
        <div class="pm-pdf-banner-meta">
          <span class="pm-pill"><i class="fas fa-building"></i> ${this.esc(draft.vendor || 'Custom')}</span>
          ${draft.catalogNumber ? `<span class="pm-pill"><i class="fas fa-barcode"></i> ${this.esc(draft.catalogNumber)}</span>` : ''}
          <span class="pm-pill"><i class="fas fa-file-alt"></i> ${this.esc(item.pageCount || 0)}p</span>
          <span class="pm-pill"><i class="fas fa-vial"></i> ${components.length} reagents</span>
          <span class="pm-pill"><i class="fas fa-list-ol"></i> ${steps.length} steps</span>
          ${
            item.aiEnhanced
              ? '<span class="pm-pill pm-pill-active"><i class="fas fa-magic"></i> <span data-i18n-copy>AI Enhanced</span></span>'
              : '<span class="pm-pill"><i class="fas fa-bolt"></i> <span data-i18n-copy>Auto-Detected</span></span>'
          }
          ${item.saved ? '<span class="pm-pill pm-pill-active"><i class="fas fa-check"></i> <span data-i18n-copy>Saved</span></span>' : ''}
        </div>
        <div class="pm-pdf-banner-actions">
          <button type="button" class="pm-btn pm-btn-sm" id="pdfAiExtractBtn"${item.aiBusy || !item.rawTextExcerpt ? ' disabled' : ''}>
            <i class="fas ${item.aiBusy ? 'fa-spinner fa-spin' : 'fa-magic'}"></i>
            <span data-i18n-copy>${item.aiBusy ? 'AI Extracting…' : 'AI Deep Extract'}</span>
          </button>
        </div>
      </div>

      ${item.aiError ? `<div class="pm-callout pm-callout-danger" style="margin-bottom:10px;">${this.esc(item.aiError)}</div>` : ''}
      ${
        warnings.length
          ? `<div class="pm-callout" style="margin-bottom:10px;">${warnings.map(w => `<div>${this.esc(w)}</div>`).join('')}</div>`
          : ''
      }

      <div class="pm-form-grid">
        <div class="pm-field"><label><span data-i18n-copy>Protocol ID</span> *</label><input id="pdfEdId" value="${this.esc(draft.id || '')}" /></div>
        <div class="pm-field"><label><span data-i18n-copy>Protocol Name</span> *</label><input id="pdfEdName" value="${this.esc(draft.name || '')}" /></div>
        <div class="pm-field"><label><span data-i18n-copy>Vendor / Company</span> *</label><input id="pdfEdVendor" value="${this.esc(draft.vendor || '')}" placeholder="NEB, Vazyme, Takara, Thermo Fisher…" /></div>
        <div class="pm-field"><label><span data-i18n-copy>Catalog #</span></label><input id="pdfEdCatalog" value="${this.esc(draft.catalogNumber || '')}" /></div>
        <div class="pm-field">
          <label><span data-i18n-copy>Category</span> *</label>
          <select id="pdfEdCategory">${categories
            .map(c => `<option value="${this.esc(c.id)}"${c.id === draft.category ? ' selected' : ''}>${this.esc(c.name)}</option>`)
            .join('')}</select>
        </div>
        <div class="pm-field"><label><span data-i18n-copy>Subcategory</span></label><input id="pdfEdSubcategory" value="${this.esc(draft.subcategory || '')}" /></div>
        <div class="pm-field"><label><span data-i18n-copy>Reaction Volume (µL)</span></label><input id="pdfEdVol" type="number" step="0.5" min="1" value="${this.esc(bt.reactionVolumeUl ?? 20)}" /></div>
        <div class="pm-field"><label><span data-i18n-copy>Extension Speed (s/kb)</span></label><input id="pdfEdExtSpeed" type="number" step="1" min="1" value="${this.esc(bt.extensionSecPerKb ?? '')}" placeholder="optional" /></div>
        <div class="pm-field"><label><span data-i18n-copy>Fill-to-Volume Reagent</span></label><input id="pdfEdFillReagent" value="${this.esc(bt.fillToVolumeReagent || '')}" placeholder="e.g. Nuclease-free Water" /></div>
      </div>

      <div class="pm-form-grid" style="margin-top:10px;grid-template-columns:2fr 1fr;">
        <div class="pm-field"><label><span data-i18n-copy>Description</span></label><input id="pdfEdDesc" value="${this.esc(draft.description || '')}" /></div>
        <div class="pm-field"><label><span data-i18n-copy>Official URL</span></label><input id="pdfEdUrl" value="${this.esc(draft.officialUrl || '')}" placeholder="https://…" /></div>
      </div>

      <div class="pm-section">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
          <h3 style="margin-bottom:0;"><i class="fas fa-vial"></i> <span data-i18n-copy>Reaction Mix Components</span></h3>
          <button type="button" class="pm-btn pm-btn-sm" id="pdfAddCompBtn"><i class="fas fa-plus"></i> <span data-i18n-copy>Add Reagent</span></button>
        </div>
        <div class="pm-edit-table-wrap">
          <table class="pm-edit-table">
            <thead>
              <tr>
                <th data-i18n-copy>Component</th>
                <th data-i18n-copy>Vol (µL)</th>
                <th data-i18n-copy>Final Conc.</th>
                <th style="text-align:center;" data-i18n-copy>Mix</th>
                <th></th>
              </tr>
            </thead>
            <tbody id="pdfComponentsBody">
              ${compRowsHtml || '<tr><td colspan="5" style="color:var(--pm-text-muted);text-align:center;">No components yet — click Add Reagent.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>

      <div class="pm-section">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
          <h3 style="margin-bottom:0;"><i class="fas fa-list-ol"></i> <span data-i18n-copy>Experimental Method Steps</span></h3>
          <button type="button" class="pm-btn pm-btn-sm" id="pdfAddStepBtn"><i class="fas fa-plus"></i> <span data-i18n-copy>Add Step</span></button>
        </div>
        <div id="pdfStepsEditor" class="pm-steps-editor">
          ${stepsHtml || '<div style="color:var(--pm-text-muted);font-size:12px;">No steps detected yet — click Add Step or run AI Deep Extract.</div>'}
        </div>
      </div>

      <div class="pm-field" style="margin-top:12px;">
        <label><span data-i18n-copy>Notes</span></label>
        <input id="pdfEdNotes" value="${this.esc(draft.notes || '')}" />
      </div>

      <details class="pm-collapsible">
        <summary><i class="fas fa-sliders-h"></i> <span data-i18n-copy>Advanced: Thermocycler, Incubation & Design Constraints (JSON)</span></summary>
        <div class="pm-collapsible-body">
          <div class="pm-field">
            <label>Thermocycler (JSON)</label>
            <textarea id="pdfEdThermocycler" style="min-height:95px;">${this.esc(bt.thermocycler ? JSON.stringify(bt.thermocycler, null, 2) : '')}</textarea>
          </div>
          <div class="pm-field" style="margin-top:8px;">
            <label>Incubation Steps (JSON)</label>
            <textarea id="pdfEdIncubation" style="min-height:95px;">${this.esc(Array.isArray(bt.incubation) && bt.incubation.length ? JSON.stringify(bt.incubation, null, 2) : '')}</textarea>
          </div>
          <div class="pm-field" style="margin-top:8px;">
            <label>Design Constraints (JSON)</label>
            <textarea id="pdfEdConstraints" style="min-height:95px;">${this.esc(JSON.stringify(draft.designConstraints || {}, null, 2))}</textarea>
          </div>
        </div>
      </details>

      ${
        item.rawTextExcerpt
          ? `<details class="pm-collapsible">
              <summary><i class="fas fa-file-alt"></i> <span data-i18n-copy>Extracted PDF Text Preview</span> (${item.fullTextLength || item.rawTextExcerpt.length} chars)</summary>
              <div class="pm-collapsible-body">
                <pre class="pm-pdf-raw-preview">${this.esc(item.rawTextExcerpt.slice(0, 8000))}</pre>
              </div>
            </details>`
          : ''
      }

      <div style="margin-top:16px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <button type="button" class="pm-btn pm-btn-primary" id="pdfSaveOneBtn">
          <i class="fas fa-save"></i> <span data-i18n-copy>${item.saved ? 'Update Saved Protocol' : 'Save Protocol'}</span>
        </button>
        ${
          this.pdfImportItems.length > 1 && validUnsavedCount > 1
            ? `<button type="button" class="pm-btn" id="pdfSaveAllFooterBtn"><i class="fas fa-layer-group"></i> <span data-i18n-copy>Save All</span> (${validUnsavedCount})</button>`
            : ''
        }
        <span id="pdfSaveError" style="color:var(--pm-danger);font-size:12px;"></span>
      </div>
    `;

    this._bindPdfQueueButtons(body);

    document.getElementById('pdfAiExtractBtn')?.addEventListener('click', () => {
      this.runAiExtractForCurrentPdf();
    });

    document.getElementById('pdfAddCompBtn')?.addEventListener('click', () => {
      this.syncCurrentPdfDraftFromForm();
      item.draft.benchTemplate = item.draft.benchTemplate || {};
      item.draft.benchTemplate.components = [...(item.draft.benchTemplate.components || []), { name: '', volumeUl: 1, finalConc: '', inMasterMix: true }];
      this.renderPdfImportWorkbench();
    });

    body.querySelectorAll('[data-remove-comp]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.syncCurrentPdfDraftFromForm();
        const idx = Number(btn.dataset.removeComp);
        if (Array.isArray(item.draft.benchTemplate?.components)) {
          item.draft.benchTemplate.components.splice(idx, 1);
          this.renderPdfImportWorkbench();
        }
      });
    });

    document.getElementById('pdfAddStepBtn')?.addEventListener('click', () => {
      this.syncCurrentPdfDraftFromForm();
      item.draft.benchTemplate = item.draft.benchTemplate || {};
      item.draft.benchTemplate.procedureSteps = [...(item.draft.benchTemplate.procedureSteps || []), ''];
      this.renderPdfImportWorkbench();
    });

    body.querySelectorAll('[data-remove-step]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.syncCurrentPdfDraftFromForm();
        const idx = Number(btn.dataset.removeStep);
        if (Array.isArray(item.draft.benchTemplate?.procedureSteps)) {
          item.draft.benchTemplate.procedureSteps.splice(idx, 1);
          this.renderPdfImportWorkbench();
        }
      });
    });

    body.querySelectorAll('[data-move-step-up]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.syncCurrentPdfDraftFromForm();
        const idx = Number(btn.dataset.moveStepUp);
        const list = item.draft.benchTemplate?.procedureSteps;
        if (Array.isArray(list) && idx > 0) {
          [list[idx - 1], list[idx]] = [list[idx], list[idx - 1]];
          this.renderPdfImportWorkbench();
        }
      });
    });

    body.querySelectorAll('[data-move-step-down]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.syncCurrentPdfDraftFromForm();
        const idx = Number(btn.dataset.moveStepDown);
        const list = item.draft.benchTemplate?.procedureSteps;
        if (Array.isArray(list) && idx < list.length - 1) {
          [list[idx], list[idx + 1]] = [list[idx + 1], list[idx]];
          this.renderPdfImportWorkbench();
        }
      });
    });

    document.getElementById('pdfSaveOneBtn')?.addEventListener('click', async () => {
      await this.saveCurrentPdfDraft();
    });

    document.getElementById('pdfSaveAllFooterBtn')?.addEventListener('click', async () => {
      await this.saveAllPdfDrafts();
    });

    window.i18nManager?.updateDOM(body);
  }

  _bindPdfQueueButtons(body) {
    body.querySelectorAll('[data-pdf-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextIdx = Number(btn.dataset.pdfTab);
        if (nextIdx === this.pdfImportIndex) return;
        this.syncCurrentPdfDraftFromForm();
        this.pdfImportIndex = nextIdx;
        this.renderPdfImportWorkbench();
      });
    });

    document.getElementById('pdfAddMoreBtn')?.addEventListener('click', () => {
      this.startPdfImport({ append: true });
    });

    document.getElementById('pdfSaveAllBtn')?.addEventListener('click', () => {
      this.saveAllPdfDrafts();
    });

    document.getElementById('pdfCancelBtn')?.addEventListener('click', () => {
      this.isPdfImportMode = false;
      this.pdfImportItems = [];
      this.pdfImportIndex = 0;
      this.renderAll();
    });
  }

  async saveCurrentPdfDraft() {
    const item = this.pdfImportItems[this.pdfImportIndex];
    const errEl = document.getElementById('pdfSaveError');
    if (errEl) errEl.textContent = '';
    if (!item?.draft) return;

    const synced = this.syncCurrentPdfDraftFromForm();
    if (!synced.ok) {
      if (errEl) errEl.textContent = synced.error;
      return;
    }

    const res = await this.api?.saveUserProtocol?.(item.draft, { overwrite: true });
    if (res?.success && res.protocol) {
      item.saved = true;
      item.draft = res.protocol;
      this.fullCache.clear();
      if (res.snapshot) this.snapshot = res.snapshot;
      this.selectedId = res.protocol.id;
      this.setStatus(this.copy('Saved imported protocol "{{id}}".', { id: res.protocol.id }));

      // If single PDF (or all PDFs are now saved), exit review mode and display the saved protocol!
      const remaining = this.pdfImportItems.findIndex(entry => entry.draft && !entry.saved);
      if (remaining === -1) {
        this.isPdfImportMode = false;
        this.pdfImportItems = [];
        this.pdfImportIndex = 0;
        this.detailTab = 'overview';
        this.renderAll();
      } else {
        this.pdfImportIndex = remaining;
        this.renderAll();
        this.renderPdfImportWorkbench();
      }
    } else if (errEl) {
      errEl.textContent = res?.error || this.copy('Failed to save protocol.');
    }
  }

  async saveAllPdfDrafts() {
    const errEl = document.getElementById('pdfSaveError');
    if (errEl) errEl.textContent = '';
    const synced = this.syncCurrentPdfDraftFromForm();
    if (!synced.ok) {
      if (errEl) errEl.textContent = synced.error;
      return;
    }

    const pending = this.pdfImportItems.filter(entry => entry.draft && !entry.saved);
    if (!pending.length) return;

    const drafts = pending.map(entry => entry.draft);
    let res;
    if (typeof this.api?.saveUserProtocolsBatch === 'function') {
      res = await this.api.saveUserProtocolsBatch(drafts, { overwrite: true });
    } else {
      const savedIds = [];
      const errors = [];
      let lastSnap = null;
      for (const draft of drafts) {
        const single = await this.api?.saveUserProtocol?.(draft, { overwrite: true });
        if (single?.success && single.protocol?.id) {
          savedIds.push(single.protocol.id);
          if (single.snapshot) lastSnap = single.snapshot;
        } else {
          errors.push(`${draft.id || draft.name}: ${single?.error || 'failed'}`);
        }
      }
      res = { success: savedIds.length > 0 && errors.length === 0, savedCount: savedIds.length, savedIds, errors, snapshot: lastSnap };
    }

    if (res?.snapshot) {
      this.fullCache.clear();
      this.snapshot = res.snapshot;
    }
    const savedSet = new Set(res?.savedIds || []);
    for (const entry of pending) {
      if (savedSet.has(entry.draft.id)) entry.saved = true;
    }

    if (res?.savedCount > 0) {
      this.selectedId = res.savedIds[res.savedIds.length - 1];
      this.setStatus(this.copy('Saved {{count}} imported protocol(s).', { count: res.savedCount }));
    }

    if (res?.errors?.length) {
      if (errEl) errEl.textContent = res.errors.join('; ');
      this.renderAll();
      this.renderPdfImportWorkbench();
    } else {
      this.isPdfImportMode = false;
      this.pdfImportItems = [];
      this.pdfImportIndex = 0;
      this.detailTab = 'overview';
      this.renderAll();
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  window.protocolManagerUI = new ProtocolManagerUI();
});
