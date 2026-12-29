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
    if (cat) this.view = `category:${cat}`;
    if (pid) this.selectedId = pid;
    if (tab && ['overview', 'calculator', 'edit'].includes(tab)) this.detailTab = tab;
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
      if (this.selectedId && !this.isNewMode) this.renderDetail();
      this.setStatus(`Lab suite: ${presetId}`);
    });

    document.querySelectorAll('[data-detail-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.detailTab = btn.dataset.detailTab;
        this.isNewMode = false;
        this.updateDetailTabs();
        this.renderDetail();
      });
    });

    document.getElementById('pmNewProtocolBtn')?.addEventListener('click', () => {
      this.isNewMode = true;
      document.getElementById('pmDetailQuickActions')?.replaceChildren();
      this.updateWorkspaceProtocol(null);
      this.detailTab = 'edit';
      this.updateDetailTabs();
      this.renderEditor(null);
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
      const editorFields = document.querySelectorAll('#pmDetailBody [id^="ed"]:is(input, textarea, select)');
      const dirty = [...editorFields].some(field =>
        field.tagName === 'SELECT' ? !field.selectedOptions[0]?.defaultSelected : field.value !== field.defaultValue
      );
      const question = 'Discard unsaved edits and open the referenced protocol?';
      if (dirty && !window.confirm(window.i18nManager?.copy(question) ?? question)) return;
      if (opts?.protocolId) {
        this.isNewMode = false;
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

    if (!this.isNewMode) {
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
        const isSel = p.id === this.selectedId && !this.isNewMode;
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
    if (id !== this.selectedId || this.isNewMode) return;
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

      ${mitigations ? `<div class="pm-section"><h3><i class="fas fa-shield-alt"></i> Wet-Lab Mitigations</h3>${mitigations}</div>` : ''}

      ${
        troubleshooting
          ? `<div class="pm-section"><h3><i class="fas fa-tools"></i> Troubleshooting</h3><ul class="pm-step-list">${troubleshooting}</ul></div>`
          : ''
      }
    `;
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
}

document.addEventListener('DOMContentLoaded', () => {
  window.protocolManagerUI = new ProtocolManagerUI();
});
