// @ts-check
/**
 * PrimerLibraryUI - Management panel for the primer library.
 *
 * Presents primers as first-class oligos (not annotations): list/search, view
 * computed properties and live binding-site counts, create pairs, locate the best
 * binding site, import/export (CSV/FASTA), tune prediction stringency, and an
 * explicit opt-in export of binding sites to a separate GFF / GenBank file (the
 * source genome file is never modified).
 */
class PrimerLibraryUI {
  /** Minimum flanking sequence (bp) shown on each side of a located primer site. */
  static LOCATE_MIN_FLANK_BP = 100;

  constructor(genomeBrowser) {
    this.gb = genomeBrowser;
    this.modalId = 'primerLibraryModal';
    this.editId = 'primerEditModal';
    this.searchTerm = '';

    const svc = this.gb?.primerManager?.bindingService;
    if (svc && typeof svc.onSitesUpdated === 'function') {
      svc.onSitesUpdated(() => this.refreshIfOpen());
    }
  }

  get manager() {
    return this.gb?.primerManager || null;
  }
  get designer() {
    return (typeof window !== 'undefined' && window.PrimerDesigner) || null;
  }
  get currentChromosome() {
    return document.getElementById('chromosomeSelect')?.value || this.gb?.currentChromosome || null;
  }

  // --- Open / close --------------------------------------------------------

  _getModal() {
    return this.modal || document.getElementById(this.modalId);
  }

  open() {
    if (!this.manager) {
      alert('Primer manager is not available');
      return;
    }
    this.ensureModal();
    this.refresh();
    const panel = this._getModal();
    panel.classList.add('show');
    if (!window.openWorkspacePanel?.(panel, 'primers')) {
      window.modalDragManager?.raiseFloatingWindow(panel);
    }
    panel.querySelector('[data-role="search"]')?.focus();
  }

  close() {
    const panel = this._getModal();
    panel?.classList.remove('show');
    if (panel) window.closeWorkspacePanel?.(panel);
  }

  isOpen() {
    return Boolean(this._getModal()?.classList.contains('show'));
  }

  refreshIfOpen() {
    if (this.isOpen()) this.refresh();
  }

  // --- Modal construction --------------------------------------------------

  ensureModal() {
    if (this._getModal()) {
      this.modal = this._getModal();
      return;
    }

    const modal = document.createElement('div');
    modal.id = this.modalId;
    modal.className = 'modal floating-tool-window primer-floating-panel primer-library-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-labelledby', 'primerLibraryTitle');
    // The shared drag and resize managers handle these controls through document-level listeners.
    modal.innerHTML = `
      <div class="modal-content large draggable resizable">
        <div class="modal-header draggable-handle" data-modal-content="#${this.modalId}">
          <h3 id="primerLibraryTitle"><i class="fas fa-vials"></i> Primer library</h3>
          <div class="modal-controls">
            <button class="modal-close" data-action="close" title="Close">&times;</button>
          </div>
        </div>
        <div class="modal-body">
          <div class="primer-lib-toolbar">
            <button class="btn btn-primary btn-sm" data-action="add"><i class="fas fa-plus"></i> Add primer</button>
            <button class="btn btn-secondary btn-sm" data-action="import-csv"><i class="fas fa-file-csv"></i> Import CSV</button>
            <button class="btn btn-secondary btn-sm" data-action="import-fasta"><i class="fas fa-dna"></i> Import FASTA</button>
            <button class="btn btn-secondary btn-sm" data-action="export-csv"><i class="fas fa-download"></i> Export CSV</button>
            <button class="btn btn-secondary btn-sm" data-action="export-fasta"><i class="fas fa-download"></i> Export FASTA</button>
            <button class="btn btn-secondary btn-sm" data-action="export-gff" title="Export predicted + pinned binding sites as a separate GFF file">Sites → GFF</button>
            <button class="btn btn-secondary btn-sm" data-action="export-gbk" title="Export an annotated genome copy with primer_bind features (separate file)">Genome + primers → GBK</button>
            <button class="btn btn-secondary btn-sm" data-action="open-protocols" title="Open Protocol Manager to select PCR polymerase & cloning kits"><i class="fas fa-flask"></i> Protocols</button>
            <input type="search" class="input-full primer-lib-search" placeholder="Search primers…" data-role="search" />
          </div>
          <div class="primer-lib-stringency" data-role="stringency"></div>
          <div class="primer-lib-table-wrap">
            <table class="primer-lib-table">
              <thead>
                <tr>
                  <th>Name</th><th>Sequence (5'→3')</th><th>Len</th><th>Tm</th><th>GC%</th>
                  <th>Tags</th><th>Sites</th><th>Pair</th><th></th>
                </tr>
              </thead>
              <tbody data-role="primer-rows"></tbody>
            </table>
          </div>
          <div class="primer-lib-pairs" data-role="pairs"></div>
        </div>
        ${this._resizeHandles()}
      </div>`;

    document.body.appendChild(modal);
    this.modal = modal;

    // Hidden file input for imports.
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.csv,.tsv,.txt,.fa,.fasta,.fna';
    fileInput.style.display = 'none';
    fileInput.addEventListener('change', e => this._handleImportFile(e));
    modal.appendChild(fileInput);
    this._fileInput = fileInput;

    // Event delegation for all controls.
    modal.addEventListener('click', e => this._onClick(e));
    modal.querySelector('[data-role="search"]').addEventListener('input', e => {
      this.searchTerm = String(e.target.value || '').toLowerCase();
      this.refresh();
    });
  }

  _resizeHandles() {
    return ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
      .map(edge => `<div class="resize-handle resize-handle-${edge}" aria-hidden="true"></div>`)
      .join('');
  }

  // --- Rendering -----------------------------------------------------------

  refresh() {
    const modal = this._getModal();
    if (!modal) return;
    this.libraryGenome = this.gb.currentSequence;
    this.libraryFilePath = this.manager.getCurrentFilePath?.();
    this._renderStringency(modal.querySelector('[data-role="stringency"]'));
    this._renderRows(modal.querySelector('[data-role="primer-rows"]'));
    this._renderPairs(modal.querySelector('[data-role="pairs"]'));
  }

  _renderStringency(container) {
    if (!container) return;
    const svc = this.manager.bindingService;
    const s = svc ? svc.getStringency() : null;
    if (!s) {
      container.innerHTML = '';
      return;
    }
    container.innerHTML = `
      <span class="primer-lib-stringency-label">Prediction stringency:</span>
      <label>max mismatches <input type="number" min="0" max="10" value="${s.maxMismatches}" data-role="str-maxmm" style="width:48px"></label>
      <label>max indels <input type="number" min="0" max="5" value="${Number.isFinite(s.maxIndels) ? s.maxIndels : 2}" data-role="str-maxindel" style="width:48px"></label>
      <label>max 3' mismatches <input type="number" min="0" max="5" value="${s.max3PrimeMismatches}" data-role="str-max3" style="width:48px"></label>
      <label>mode
        <select data-role="str-mode">
          <option value="fast" ${s.scoringMode === 'fast' ? 'selected' : ''}>fast</option>
          <option value="thermodynamic" ${s.scoringMode === 'thermodynamic' ? 'selected' : ''}>thermodynamic</option>
        </select>
      </label>
      <button class="btn btn-secondary btn-sm" data-action="apply-stringency">Apply</button>`;
  }

  _renderRows(tbody) {
    if (!tbody) return;
    const primers = this.manager.listPrimers().filter(p => this._matchesSearch(p));
    if (primers.length === 0) {
      tbody.innerHTML = `<tr><td colspan="9" class="primer-lib-empty">No primers yet. Use “Add primer”, import a CSV/FASTA, or design primers in the chat.</td></tr>`;
      return;
    }
    tbody.innerHTML = primers.map(primer => this._rowHtml(primer)).join('');
  }

  _rowHtml(primer) {
    const props = this._props(primer.sequence);
    const tm = props && Number.isFinite(props.tm) ? `${props.tm}°C` : '—';
    const gc = props && Number.isFinite(props.gcContent) ? `${props.gcContent}` : '—';
    const len = primer.sequence ? primer.sequence.length : 0;
    const tags = (primer.tags || []).map(t => `<span class="primer-tag">${this._esc(t)}</span>`).join(' ');
    const pair = this.manager.getPairForPrimer(primer.id);
    const pairLabel = pair ? this._esc(pair.name) : '—';
    const seq = primer.sequence
      ? `${this._esc(primer.sequence.slice(0, 28))}${primer.sequence.length > 28 ? '…' : ''}`
      : '<em>no sequence</em>';
    const phosphateBadge = primer.fivePrimePhosphate
      ? '<span class="primer-phosphate-badge" title="5&#39; phosphorylated">P</span>'
      : '';
    return `
      <tr data-primer-id="${this._esc(primer.id)}">
        <td class="primer-lib-name">${this._esc(primer.name)}</td>
        <td class="primer-lib-seq" title="${this._esc(primer.sequence || '')}">${phosphateBadge}${seq}</td>
        <td>${len || '—'}</td>
        <td>${tm}</td>
        <td>${gc}</td>
        <td class="primer-lib-tags">${tags || '—'}</td>
        <td class="primer-lib-sites">${this._siteSummary(primer)}</td>
        <td>${pairLabel}</td>
        <td class="primer-lib-actions">
          <button class="btn btn-xs" data-action="locate" title="Go to best binding site"><i class="fas fa-crosshairs"></i></button>
          <button class="btn btn-xs" data-action="edit" title="Edit primer"><i class="fas fa-pen"></i></button>
          <button class="btn btn-xs btn-danger" data-action="delete" title="Delete primer"><i class="fas fa-trash"></i></button>
        </td>
      </tr>`;
  }

  _renderPairs(container) {
    if (!container) return;
    const primers = this.manager.listPrimers();
    const pairs = this.manager.listPairs();
    const options = primers.map(p => `<option value="${this._esc(p.id)}">${this._esc(p.name)}</option>`).join('');

    const pairRows = pairs.length
      ? pairs
          .map(pair => {
            const fwd = this.manager.getPrimer(pair.forwardId);
            const rev = this.manager.getPrimer(pair.reverseId);
            const size = Number.isFinite(pair.expectedProductBp) ? `${pair.expectedProductBp} bp` : '—';
            return `<li data-pair-id="${this._esc(pair.id)}">
              <strong>${this._esc(pair.name)}</strong>: ${this._esc(fwd?.name || '?')} / ${this._esc(rev?.name || '?')} · ${size}
              <button class="btn btn-xs btn-danger" data-action="delete-pair" title="Delete pair"><i class="fas fa-trash"></i></button>
            </li>`;
          })
          .join('')
      : '<li class="primer-lib-empty">No pairs defined.</li>';

    container.innerHTML = `
      <h4>Primer pairs</h4>
      <ul class="primer-lib-pair-list">${pairRows}</ul>
      <div class="primer-lib-pair-create">
        <input type="text" placeholder="Pair name" data-role="pair-name" />
        <label>F <select data-role="pair-fwd">${options}</select></label>
        <label>R <select data-role="pair-rev">${options}</select></label>
        <button class="btn btn-secondary btn-sm" data-action="create-pair">Create pair</button>
      </div>`;
  }

  // --- Event handling ------------------------------------------------------

  async _onClick(e) {
    const actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.getAttribute('data-action');
    if (
      action !== 'close' &&
      (this.libraryGenome !== this.gb.currentSequence || this.libraryFilePath !== this.manager.getCurrentFilePath?.())
    ) {
      this.refresh();
      return;
    }
    const row = e.target.closest('[data-primer-id]');
    const primerId = row?.getAttribute('data-primer-id');

    try {
      switch (action) {
        case 'close':
          this.close();
          break;
        case 'open-protocols':
          window.electronAPI?.openProtocolManager?.({ category: 'pcr_polymerase' });
          break;
        case 'add':
          this.openEdit(null);
          break;
        case 'edit':
          this.openEdit(primerId);
          break;
        case 'delete':
          await this._deletePrimer(primerId);
          break;
        case 'locate':
          this._locate(primerId);
          break;
        case 'import-csv':
        case 'import-fasta':
          this._importKind = action === 'import-csv' ? 'csv' : 'fasta';
          this._fileInput?.click();
          break;
        case 'export-csv':
          this._download(this.manager.exportToCSV(), 'primers.csv', 'text/csv');
          break;
        case 'export-fasta':
          this._download(this.manager.exportToFasta(), 'primers.fasta', 'text/plain');
          break;
        case 'export-gff':
          this._download(this._buildSitesGFF(), 'primer_binding_sites.gff3', 'text/plain');
          break;
        case 'export-gbk':
          this._download(this._buildGenomeWithPrimersGenBank(), 'genome_with_primers.gbk', 'text/plain');
          break;
        case 'apply-stringency':
          this._applyStringency();
          break;
        case 'create-pair':
          await this._createPair();
          break;
        case 'delete-pair': {
          const pairId = e.target.closest('[data-pair-id]')?.getAttribute('data-pair-id');
          if (pairId) {
            await this.manager.removePair(pairId);
            this.refresh();
          }
          break;
        }
        default:
          break;
      }
    } catch (err) {
      console.error('PrimerLibraryUI action failed:', err);
      alert(`Action failed: ${err.message}`);
    }
  }

  async _deletePrimer(primerId) {
    if (!primerId) return;
    const primer = this.manager.getPrimer(primerId);
    if (!primer) return;
    if (!confirm(`Delete primer "${primer.name}"? This also removes any pair that uses it.`)) return;
    await this.manager.removePrimer(primerId);
    this.refresh();
  }

  _locate(primerId) {
    if (!primerId) return;
    const chr = this.currentChromosome;
    const svc = this.manager.bindingService;
    const primer = this.manager.getPrimer(primerId);
    if (!primer) return;

    let sites = (primer.pinnedSites || []).filter(s => !chr || s.chromosome === chr).slice();
    const cached = (svc && chr && svc.getCachedSites(primerId, chr)) || [];
    sites = sites.concat(cached);

    if (!sites.length) {
      if (svc && chr) svc.ensureSites(primer, chr);
      this.gb.updateStatus?.('Scanning for binding sites… try Locate again in a moment', { duration: 3000 });
      return;
    }
    const best = sites.sort(
      (a, b) =>
        (b.bindingScore || 0) - (a.bindingScore || 0) || (a.mismatches?.length || 0) - (b.mismatches?.length || 0)
    )[0];
    this._navigateToSite(best.chromosome || chr, best.start, best.end);
    this.close();
  }

  /**
   * Compute the view window for a binding site (1-based inclusive). A primer is
   * only ~20 bp, so jumping to exactly its span zooms in so far that the
   * surrounding context (template, partner primer, nearby features) is lost.
   * The site is centred in a window padded on both sides with
   * max(LOCATE_MIN_FLANK_BP, siteLength) of flanking sequence, then shifted (not
   * shrunk) to stay inside the chromosome.
   *
   * @param {number} start - 1-based inclusive site start
   * @param {number} end - 1-based inclusive site end
   * @param {number} [chromosomeLength] - clamp bound; omitted means unbounded
   * @returns {{start: number, end: number}} 1-based inclusive window
   */
  static siteViewWindow(start, end, chromosomeLength) {
    const lo = Math.min(start, end);
    const hi = Math.max(start, end);
    const flank = Math.max(PrimerLibraryUI.LOCATE_MIN_FLANK_BP, hi - lo + 1);
    let winStart = lo - flank;
    let winEnd = hi + flank;
    const maxEnd = Number.isFinite(chromosomeLength) && chromosomeLength > 0 ? chromosomeLength : Infinity;
    if (winStart < 1) {
      winEnd = Math.min(maxEnd, winEnd + (1 - winStart));
      winStart = 1;
    }
    if (winEnd > maxEnd) {
      winStart = Math.max(1, winStart - (winEnd - maxEnd));
      winEnd = maxEnd;
    }
    return { start: winStart, end: winEnd };
  }

  _navigateToSite(chr, start, end) {
    const nav = this.gb?.navigationManager;
    if (!nav || !chr) return;
    const resolved = typeof nav.resolveChromosomeName === 'function' ? nav.resolveChromosomeName(chr) : null;
    const seqLength = this.gb?.currentSequence?.[resolved?.name || chr]?.length;
    const win = PrimerLibraryUI.siteViewWindow(start, end, seqLength);
    nav.navigateToPosition(chr, win.start, win.end);
  }

  _applyStringency() {
    const modal = this._getModal();
    const maxmm = parseInt(modal.querySelector('[data-role="str-maxmm"]')?.value, 10);
    const maxIndels = parseInt(modal.querySelector('[data-role="str-maxindel"]')?.value, 10);
    const max3 = parseInt(modal.querySelector('[data-role="str-max3"]')?.value, 10);
    const mode = modal.querySelector('[data-role="str-mode"]')?.value;
    const profile = {};
    if (Number.isFinite(maxmm)) profile.maxMismatches = maxmm;
    if (Number.isFinite(maxIndels)) profile.maxIndels = maxIndels;
    if (Number.isFinite(max3)) profile.max3PrimeMismatches = max3;
    if (mode) profile.scoringMode = mode;
    this.manager.setStringency(profile);
    this.gb.configManager?.set?.('primers.stringency', this.manager.getStringency());
    this.manager.refreshPrimerViews();
    this.refresh();
  }

  async _createPair() {
    const modal = this._getModal();
    const name = modal.querySelector('[data-role="pair-name"]')?.value?.trim();
    const forwardId = modal.querySelector('[data-role="pair-fwd"]')?.value;
    const reverseId = modal.querySelector('[data-role="pair-rev"]')?.value;
    if (!forwardId || !reverseId || forwardId === reverseId) {
      alert('Select two different primers for the pair');
      return;
    }
    await this.manager.addPair({ name: name || undefined, forwardId, reverseId });
    this.refresh();
  }

  async _handleImportFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    let imported = 0;
    if (this._importKind === 'fasta' || /\.(fa|fasta|fna)$/i.test(file.name)) {
      imported = await this.manager.importFromFasta(text);
    } else {
      imported = await this.manager.importFromCSV(text);
    }
    this.gb.updateStatus?.(`Imported ${imported} primer${imported === 1 ? '' : 's'}`, { duration: 3000 });
    this.refresh();
  }

  // --- Add / edit dialog & inline editor -----------------------------------

  openEditForSite(site) {
    const primerId = site?.primerId || site?.sourcePrimer?.id || site?.id;
    return Boolean(primerId && this.openEdit(primerId));
  }

  _editorFormHtml() {
    return `
      <input type="hidden" data-role="f-id" />

      <div class="primer-edit-top">
        <div class="form-group primer-edit-name">
          <label>Name</label>
          <input type="text" class="input-full" data-role="f-name" placeholder="e.g. lacZ_F" />
        </div>
        <div class="primer-edit-stats" data-role="edit-stats">—</div>
        <div class="form-group primer-edit-color">
          <label>Color</label>
          <input type="color" data-role="f-color" value="#a21caf" />
        </div>
      </div>

      <div class="form-group">
        <label>Sequence (5'→3')</label>
        <div class="primer-seq-view" data-role="seq-view">
          <span class="primer-seq-end">5'</span>
          <span class="primer-seq-bases" data-role="seq-bases"></span>
          <span class="primer-seq-end">3'</span>
        </div>
        <input type="text" class="input-full primer-seq-input" data-role="f-seq" spellcheck="false"
          placeholder="ATGC… (the oligo as ordered, 5'→3')" />
      </div>

      <div class="primer-edit-actions-row">
        <label class="primer-edit-check"><input type="checkbox" data-role="f-phos" /> 5' Phosphorylated</label>
        <button type="button" class="btn btn-secondary btn-sm" data-action="edit-revcomp" title="Reverse complement the sequence">
          <i class="fas fa-exchange-alt"></i> Reverse complement
        </button>
        <button type="button" class="btn btn-secondary btn-sm" data-action="edit-use-selection" title="Fill from the current genome selection">
          <i class="fas fa-i-cursor"></i> Use selection
        </button>
      </div>

      <div class="primer-edit-grid">
        <div class="form-group">
          <label>5' tail (optional)</label>
          <input type="text" class="input-full" data-role="f-tail" spellcheck="false"
            placeholder="non-templated 5' extension (shown red), e.g. a restriction site" />
        </div>
        <div class="form-group">
          <label>Tags (comma-separated)</label>
          <input type="text" class="input-full" data-role="f-tags" placeholder="cloning, qPCR" />
        </div>
      </div>

      <div class="form-group"><label>Description / notes</label><textarea class="input-full" rows="2" data-role="f-notes"></textarea></div>

      <div class="primer-binding-preview" data-role="binding-preview"></div>

      <div class="help-text">Binding sites are predicted in real time on the current chromosome. Saving stores only the oligo — the genome file is never modified.</div>`;
  }

  _populateEditorFields(root, primer) {
    // When adding a new primer, auto-fill the sequence from an active genome
    // selection (a dragged sequence range or a clicked gene) so the user does not
    // have to retype it. Existing primers always show their stored sequence.
    const seq = primer?.sequence || (primer ? '' : this._selectionSequence()) || '';

    const chrLabel = this._genomeLabel();
    const titleEl = root.querySelector('[data-role="edit-title"]');
    if (titleEl) {
      titleEl.textContent = `${primer ? 'Edit' : 'Add'} primer${chrLabel ? ` in ${chrLabel}` : ''}`;
    }
    root.querySelector('[data-role="f-id"]').value = primer?.id || '';
    root.querySelector('[data-role="f-name"]').value = primer?.name || (primer ? '' : this._defaultPrimerName());
    root.querySelector('[data-role="f-seq"]').value = seq;
    root.querySelector('[data-role="f-tail"]').value = primer?.fivePrimeTail || '';
    root.querySelector('[data-role="f-tags"]').value = (primer?.tags || []).join(', ');
    root.querySelector('[data-role="f-notes"]').value = primer?.notes || '';
    root.querySelector('[data-role="f-color"]').value = primer?.color || '#a21caf';
    root.querySelector('[data-role="f-phos"]').checked = Boolean(primer?.fivePrimePhosphate);

    root._editGenome = this.gb.currentSequence;
    root._editFilePath = this.manager.getCurrentFilePath?.();

    this._refreshEditPreview(root);
    return seq;
  }

  _bindEditorEvents(root, { onCancel, onSaved } = {}) {
    this._bindSiteNavigation(root.querySelector('[data-role="binding-preview"]'));

    root.addEventListener('click', e => {
      const action = e.target.closest('[data-action]')?.getAttribute('data-action');
      if (action === 'edit-cancel') {
        clearTimeout(root._previewTimer);
        onCancel?.();
      } else if (action === 'edit-save') {
        if (this.savingEdit) return;
        this.savingEdit = true;
        this._saveEdit(root, { onSaved })
          .catch(error => this.gb.showNotification?.(error.message, 'error'))
          .finally(() => {
            this.savingEdit = false;
          });
      } else if (action === 'edit-revcomp') {
        this._reverseComplementField(root);
      } else if (action === 'edit-use-selection') {
        this._fillFromSelection(root);
      }
    });

    // Live updates as the sequence or tail changes.
    const onSeqInput = () => this._refreshEditPreview(root);
    root.querySelector('[data-role="f-seq"]').addEventListener('input', onSeqInput);
    root.querySelector('[data-role="f-tail"]').addEventListener('input', onSeqInput);
    root.querySelector('[data-role="f-phos"]').addEventListener('change', onSeqInput);
  }

  /**
   * Mount an inline Edit Primer form inside `host` (used by PrimerDetailsPanel).
   * Returns a cleanup handle `{ close }` or `null` if the primer is not in the library.
   */
  mountInlineEditor(host, siteOrPrimerId, { onClose, onSaved } = {}) {
    if (!host || !this.manager) return null;
    const primerId =
      typeof siteOrPrimerId === 'string'
        ? siteOrPrimerId
        : siteOrPrimerId?.primerId || siteOrPrimerId?.sourcePrimer?.id || siteOrPrimerId?.id;
    const primer = primerId ? this.manager.getPrimer(primerId) : null;
    if (!primer) return null;

    if (host._primerEditorCleanup) {
      host._primerEditorCleanup();
    }

    const editor = document.createElement('div');
    editor.className = 'primer-inline-editor';
    editor.setAttribute('role', 'region');
    editor.setAttribute('aria-label', 'Edit primer');
    editor.innerHTML = `
      <div class="primer-inline-editor-header">
        <span class="primer-inline-editor-title" data-role="edit-title">Edit primer</span>
        <button type="button" class="primer-inline-editor-close" data-action="edit-cancel" title="Close editor" aria-label="Close editor">&times;</button>
      </div>
      <div class="primer-inline-editor-body">
        ${this._editorFormHtml()}
      </div>
      <div class="primer-inline-editor-footer">
        <button type="button" class="btn btn-secondary btn-sm" data-action="edit-cancel">Cancel</button>
        <button type="button" class="btn btn-primary btn-sm" data-action="edit-save">Save</button>
      </div>`;

    host.innerHTML = '';
    host.appendChild(editor);

    const close = () => {
      clearTimeout(editor._previewTimer);
      if (host._primerEditorCleanup === cleanup) {
        host._primerEditorCleanup = null;
      }
      onClose?.();
    };
    const cleanup = () => {
      clearTimeout(editor._previewTimer);
    };
    host._primerEditorCleanup = cleanup;

    this._bindEditorEvents(editor, {
      onCancel: close,
      onSaved: updated => {
        clearTimeout(editor._previewTimer);
        if (host._primerEditorCleanup === cleanup) {
          host._primerEditorCleanup = null;
        }
        onSaved?.(updated);
      },
    });

    editor.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    });

    const seq = this._populateEditorFields(editor, primer);
    const focusEl = seq ? editor.querySelector('[data-role="f-name"]') : editor.querySelector('[data-role="f-seq"]');
    setTimeout(() => focusEl?.focus(), 0);
    return { close, element: editor };
  }

  openEdit(primerId) {
    if (this.savingEdit) return true;
    const primer = primerId ? this.manager?.getPrimer(primerId) : null;
    if (!this.manager || (primerId && !primer)) return false;

    this.editGenome = this.gb.currentSequence;
    this.editFilePath = this.manager.getCurrentFilePath?.();
    this._ensureEditModal();
    const modal = document.getElementById(this.editId);

    const seq = this._populateEditorFields(modal, primer);
    modal.classList.add('show');
    window.modalDragManager?.raiseFloatingWindow(modal);
    // Focus the name when a sequence is already present, otherwise the sequence.
    const focusEl = seq ? modal.querySelector('[data-role="f-name"]') : modal.querySelector('[data-role="f-seq"]');
    setTimeout(() => focusEl?.focus(), 0);
    return true;
  }

  _ensureEditModal() {
    if (document.getElementById(this.editId)) return;
    const modal = document.createElement('div');
    modal.id = this.editId;
    modal.className = 'modal floating-tool-window primer-floating-panel primer-edit-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-labelledby', 'primerEditTitle');
    modal.innerHTML = `
      <div class="modal-content draggable resizable">
        <div class="modal-header draggable-handle" data-modal-content="#${this.editId}">
          <h3 id="primerEditTitle" data-role="edit-title">Add primer</h3>
          <div class="modal-controls"><button class="modal-close" data-action="edit-cancel">&times;</button></div>
        </div>
        <div class="modal-body">
          ${this._editorFormHtml()}
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" data-action="edit-cancel">Cancel</button>
          <button class="btn btn-primary" data-action="edit-save">Save</button>
        </div>
        ${this._resizeHandles()}
      </div>`;
    document.body.appendChild(modal);
    this.modal = modal;
    this._bindEditorEvents(modal, {
      onCancel: () => modal.classList.remove('show'),
      onSaved: () => modal.classList.remove('show'),
    });
  }

  /** Recompute the live stats badge, sequence rendering, and binding preview. */
  _refreshEditPreview(root = document.getElementById(this.editId)) {
    if (!root) return;
    const sequence = this.manager.normalizeSequence(root.querySelector('[data-role="f-seq"]').value);
    const tail = this.manager.normalizeSequence(root.querySelector('[data-role="f-tail"]').value);
    const fivePrimePhosphate = root.querySelector('[data-role="f-phos"]')?.checked === true;

    this._renderSeqView(root.querySelector('[data-role="seq-bases"]'), sequence, tail, fivePrimePhosphate);
    this._renderEditStats(root.querySelector('[data-role="edit-stats"]'), sequence);

    // Debounce the (potentially heavier) binding scan.
    clearTimeout(root._previewTimer);
    root._previewTimer = setTimeout(() => this._renderBindingPreview(sequence, tail, root), 180);
  }

  _renderSeqView(host, sequence, tail, fivePrimePhosphate = false) {
    if (!host) return;
    if (!sequence) {
      host.innerHTML = '<span class="primer-seq-empty">enter a sequence…</span>';
      return;
    }
    // Color the leading 5' tail (non-annealing overhang) distinctly, à la SnapGene.
    const tailLen = tail && sequence.startsWith(tail) ? tail.length : 0;
    const tailPart = sequence.slice(0, tailLen);
    const bodyPart = sequence.slice(tailLen);
    host.innerHTML =
      (fivePrimePhosphate
        ? '<span class="primer-phosphate-badge primer-phosphate-badge-seq" title="5&#39; phosphorylated">P</span>'
        : '') +
      (tailPart ? `<span class="primer-seq-tail">${this._esc(tailPart)}</span>` : '') +
      `<span class="primer-seq-body">${this._esc(bodyPart)}</span>`;
  }

  _renderEditStats(host, sequence) {
    if (!host) return;
    if (!sequence) {
      host.textContent = '—';
      return;
    }
    const props = this._props(sequence);
    const mer = `${sequence.length}-mer`;
    const gc = props && Number.isFinite(props.gcContent) ? `${Math.round(props.gcContent)}% GC` : '';
    const tm = props && Number.isFinite(props.tm) ? `Tm ${props.tm}°C` : '';
    host.textContent = [mer, gc, tm].filter(Boolean).join('  /  ');
  }

  _renderBindingPreview(sequence, tail, root = document.getElementById(this.editId)) {
    if (!root || !root.isConnected) return;
    const host = root.querySelector('[data-role="binding-preview"]');
    if (!host) return;

    const chr = this.currentChromosome;
    if (!sequence || sequence.length < 6 || !chr) {
      host.innerHTML = '';
      return;
    }

    const result = this._computePreviewSites(sequence, tail, chr);
    if (result.tooLarge) {
      host.innerHTML = `<div class="primer-binding-preview-head">Binding sites on ${this._esc(chr)}</div>
        <div class="primer-binding-empty">Chromosome too large for a live preview — save the primer and use the track / Locate.</div>`;
      return;
    }

    this._renderSiteList(host, chr, result);
  }

  async renderSavedBindingSites(host, site) {
    const chr = site.chromosome || this.currentChromosome;
    const primer = this.manager?.getPrimer(site.primerId || site.sourcePrimer?.id || site.id);
    if (!host || !chr || !primer) return;

    const service = this.manager.bindingService;
    const genome = this.gb.currentSequence;
    if (service && primer.sequence && !service.getCachedSites(primer.id, chr)) {
      host.textContent = 'Loading binding sites…';
      await service.ensureSites(primer, chr);
    }
    if (!host.isConnected || this.gb.currentSequence !== genome) return;

    const sites = this.manager
      .getSitesForPrimer(primer, chr)
      .filter(binding => binding.chromosome === chr)
      .map(binding => {
        const mmCount = binding.mismatches?.length || 0;
        const indelCount = Number.isFinite(binding.indelCount)
          ? binding.indelCount
          : (binding.indels || []).reduce((sum, ind) => sum + (ind.length || 0), 0);
        const deletions = binding.deletions || 0;
        return {
          ...binding,
          mismatches: mmCount,
          indels: indelCount,
          annealed: Math.max(0, binding.end - binding.start + 1 - mmCount - deletions),
        };
      });
    this._renderSiteList(host, chr, { sites, total: sites.length });
    this._bindSiteNavigation(host);
  }

  _bindSiteNavigation(host) {
    host.addEventListener('click', event => {
      const site = event.target.closest('[data-site-chr]');
      if (site) {
        this._navigateToSite(site.dataset.siteChr, Number(site.dataset.siteStart), Number(site.dataset.siteEnd));
      }
    });
  }

  _renderSiteList(host, chr, result) {
    const sites = result.sites;
    if (!sites.length) {
      host.innerHTML = `<div class="primer-binding-preview-head">Binding sites on ${this._esc(chr)}</div>
        <div class="primer-binding-empty">No binding sites at the current stringency.</div>`;
      return;
    }

    const shown = sites.slice(0, 8);
    const rows = shown
      .map(s => {
        const arrow = s.strand === '-' ? '◀' : '▶';
        const indelCount = s.indels || 0;
        const editParts = [];
        if (s.mismatches > 0) editParts.push(`${s.mismatches} mm`);
        if (indelCount > 0) editParts.push(`${indelCount} indel`);
        const editLabel = editParts.length ? editParts.join(', ') : 'perfect';
        const tm = Number.isFinite(s.tm) ? `${s.tm}°C` : '—';
        return `<li><button type="button" class="primer-binding-site" data-site-chr="${this._esc(chr)}" data-site-start="${s.start}" data-site-end="${s.end}" title="Go to ${this._esc(chr)}:${s.start}-${s.end}">
          <span class="primer-binding-arrow">${arrow}</span>
          <span class="primer-binding-pos">${s.start.toLocaleString()}–${s.end.toLocaleString()}</span>
          <span class="primer-binding-meta">${s.annealed} annealed · ${editLabel} · Tm ${tm}</span>
        </button></li>`;
      })
      .join('');
    const more =
      result.total > shown.length ? `<div class="primer-binding-more">+${result.total - shown.length} more</div>` : '';
    host.innerHTML = `<div class="primer-binding-preview-head">Binding sites on ${this._esc(chr)} <span class="primer-binding-count">${result.total}</span></div>
      <ul class="primer-binding-list">${rows}</ul>${more}`;
  }

  /**
   * Compute predicted binding sites for the dialog preview on the current
   * chromosome. Searches with the annealing region (sequence minus 5' tail), using
   * the library's current stringency plus thermodynamic Tm. 1-based inclusive.
   */
  _computePreviewSites(sequence, tail, chromosome) {
    const Designer = this.designer;
    const template = this.gb?.currentSequence?.[chromosome];
    if (!Designer || !template) return { sites: [], total: 0, tooLarge: false };
    if (template.length > 12000000) return { sites: [], total: 0, tooLarge: true };

    const anneal = tail && sequence.startsWith(tail) ? sequence.slice(tail.length) : sequence;
    if (!anneal || anneal.length < 6) return { sites: [], total: 0, tooLarge: false };

    const s = this.manager.getStringency?.() || {};
    let raw;
    try {
      raw = Designer.findBindingSites(anneal, template, Number.isFinite(s.maxMismatches) ? s.maxMismatches : 3, {
        maxIndels: Number.isFinite(s.maxIndels) ? s.maxIndels : undefined,
        max3PrimeMismatches: Number.isFinite(s.max3PrimeMismatches) ? s.max3PrimeMismatches : 1,
        scoringMode: 'thermodynamic',
        naConcentration: s.naConcentration,
        mgConcentration: s.mgConcentration,
        dntpConcentration: s.dntpConcentration,
        primerConcentration: s.primerConcentration,
        maxSites: 200,
      });
    } catch (e) {
      return { sites: [], total: 0, tooLarge: false };
    }

    const sites = raw.map(site => ({
      start: site.start + 1, // 0-based → 1-based
      end: site.end, // half-open end == 1-based inclusive end
      strand: site.strand,
      mismatches: site.mismatches || 0,
      indels: site.indels || 0,
      annealed: Math.max(0, anneal.length - (site.mismatches || 0) - (site.insertions || 0)),
      tm: site.bindingTm,
    }));
    return { sites, total: raw.length, tooLarge: false };
  }

  _reverseComplementField(root = document.getElementById(this.editId)) {
    const input = root?.querySelector('[data-role="f-seq"]');
    if (!input) return;
    const seq = this.manager.normalizeSequence(input.value);
    if (!seq) return;
    input.value = this.manager.reverseComplement(seq);
    this._refreshEditPreview(root);
  }

  _fillFromSelection(root = document.getElementById(this.editId)) {
    const seq = this._selectionSequence();
    if (!seq) {
      this.gb.updateStatus?.('No genome sequence is selected', { duration: 2500 });
      return;
    }
    const input = root?.querySelector('[data-role="f-seq"]');
    if (input) {
      input.value = seq;
      this._refreshEditPreview(root);
    }
  }

  _genomeLabel() {
    return this.gb?.currentFile?.name || this.gb?.fileManager?.currentFileInfo?.name || this.currentChromosome || '';
  }

  _defaultPrimerName() {
    const taken = new Set(
      (this.manager?.listPrimers?.() || []).map(primer =>
        String(primer?.name || '')
          .trim()
          .toLowerCase()
      )
    );
    let n = 1;
    while (taken.has(`primer_${n}`)) n += 1;
    return `primer_${n}`;
  }

  async _saveEdit(root = document.getElementById(this.editId), { onSaved } = {}) {
    if (!root) return;
    if (root._editGenome !== this.gb.currentSequence || root._editFilePath !== this.manager.getCurrentFilePath?.()) {
      throw new Error('The active genome changed. Reopen the primer editor to continue.');
    }
    const id = root.querySelector('[data-role="f-id"]').value;
    const name = root.querySelector('[data-role="f-name"]').value.trim();
    const sequence = root.querySelector('[data-role="f-seq"]').value.trim();
    const fivePrimeTail = root.querySelector('[data-role="f-tail"]').value.trim();
    const color = root.querySelector('[data-role="f-color"]').value;
    const fivePrimePhosphate = root.querySelector('[data-role="f-phos"]').checked;
    const tags = root
      .querySelector('[data-role="f-tags"]')
      .value.split(',')
      .map(t => t.trim())
      .filter(Boolean);
    const notes = root.querySelector('[data-role="f-notes"]').value.trim();

    if (!sequence) {
      if (this.gb?.showNotification) {
        this.gb.showNotification('A primer sequence is required', 'error');
      } else {
        alert('A primer sequence is required');
      }
      return;
    }
    let savedPrimer = null;
    try {
      if (id) {
        savedPrimer = await this.manager.updatePrimer(id, {
          name,
          sequence,
          fivePrimeTail,
          color,
          fivePrimePhosphate,
          tags,
          notes,
        });
        this.gb.refreshSelectedPrimer?.(savedPrimer);
      } else {
        savedPrimer = await this.manager.addPrimer({
          name: name || undefined,
          sequence,
          fivePrimeTail,
          color,
          fivePrimePhosphate,
          tags,
          notes,
          source: 'library',
        });
      }
    } catch (error) {
      const msg = error?.message || 'Failed to save primer';
      if (this.gb?.showNotification) {
        this.gb.showNotification(msg, 'error');
      } else {
        alert(msg);
      }
      return;
    }
    onSaved?.(savedPrimer);
    this.refresh();
  }

  // --- Binding-site exports (opt-in, separate files) -----------------------

  _gatherSites() {
    const records = [];
    const svc = this.manager.bindingService;
    const chromosomes = Object.keys(this.gb.currentSequence || {});
    for (const primer of this.manager.listPrimers()) {
      (primer.pinnedSites || []).forEach(site => records.push(this._siteRecord(primer, site, 'pinned')));
      if (svc && primer.sequence) {
        chromosomes.forEach(chr => {
          const cached = svc.getCachedSites(primer.id, chr);
          if (cached) cached.forEach(site => records.push(this._siteRecord(primer, site, 'predicted')));
        });
      }
    }
    return records;
  }

  _siteRecord(primer, site, origin) {
    return {
      chromosome: site.chromosome,
      start: site.start,
      end: site.end,
      strand: site.strand === '-' ? '-' : '+',
      name: primer.name,
      primerSequence: primer.sequence || '',
      bindingSequence: site.bindingSequence || '',
      mismatches: site.mismatches?.length || 0,
      origin: site.origin || origin,
    };
  }

  _buildSitesGFF() {
    const sites = this._gatherSites();
    let gff = '##gff-version 3\n';
    sites.forEach((s, i) => {
      const attrs = [
        `ID=primer_site_${i + 1}`,
        `Name=${s.name}`,
        `primer_sequence=${s.primerSequence}`,
        `binding_sequence=${s.bindingSequence}`,
        `mismatches=${s.mismatches}`,
        `origin=${s.origin}`,
      ].join(';');
      gff += `${s.chromosome}\tCodeXomics\tprimer_bind\t${s.start}\t${s.end}\t.\t${s.strand}\t.\t${attrs}\n`;
    });
    return gff;
  }

  _buildGenomeWithPrimersGenBank() {
    // Full annotated-genome copy with primer_bind features appended. This is the
    // explicit opt-in interoperability path; the source genome file is untouched.
    const gb = this.gb;
    const sites = this._gatherSites();
    const sitesByChr = {};
    sites.forEach(s => {
      (sitesByChr[s.chromosome] = sitesByChr[s.chromosome] || []).push(s);
    });

    let content = '';
    const chromosomes = Object.keys(gb.currentSequence || {});
    chromosomes.forEach(chr => {
      const sequence = gb.currentSequence[chr];
      const exportable =
        gb.exportManager?.getExportableFeatures(chr) ||
        (gb.currentAnnotations?.[chr] || []).filter(f => {
          const t = String(f?.type || '').toLowerCase();
          return t !== 'primer' && t !== 'primer_bind';
        });

      content += `LOCUS       ${chr.padEnd(16)} ${sequence.length} bp    DNA     linear   UNK\n`;
      content += `DEFINITION  ${chr} (with predicted/pinned primers)\n`;
      content += `ACCESSION   ${chr}\nVERSION     ${chr}\nKEYWORDS    .\nSOURCE      .\n  ORGANISM  .\n`;
      content += `FEATURES             Location/Qualifiers\n`;
      content += `     source          1..${sequence.length}\n`;

      exportable.forEach(feature => {
        const location =
          feature.strand === '-' ? `complement(${feature.start}..${feature.end})` : `${feature.start}..${feature.end}`;
        content += `     ${String(feature.type).padEnd(15)} ${location}\n`;
        const gene = feature.qualifiers?.gene || feature.name;
        if (gene) content += `                     /gene="${gene}"\n`;
      });

      (sitesByChr[chr] || []).forEach(s => {
        const location = s.strand === '-' ? `complement(${s.start}..${s.end})` : `${s.start}..${s.end}`;
        content += `     ${'primer_bind'.padEnd(15)} ${location}\n`;
        content += `                     /label="${s.name}"\n`;
        if (s.primerSequence) content += `                     /sequence="${s.primerSequence}"\n`;
        content += `                     /note="origin=${s.origin}; mismatches=${s.mismatches}"\n`;
      });

      content += `ORIGIN\n`;
      for (let i = 0; i < sequence.length; i += 60) {
        const lineNum = (i + 1).toString().padStart(9);
        const seqLine = sequence.substring(i, i + 60).toLowerCase();
        const formatted = seqLine.match(/.{1,10}/g)?.join(' ') || seqLine;
        content += `${lineNum} ${formatted}\n`;
      }
      content += `//\n\n`;
    });
    return content;
  }

  // --- Small helpers -------------------------------------------------------

  _siteSummary(primer) {
    const chr = this.currentChromosome;
    const pinned = (primer.pinnedSites || []).filter(s => !chr || s.chromosome === chr).length;
    let predicted = '';
    const svc = this.manager.bindingService;
    if (svc && primer.sequence && chr) {
      const summary = svc.getOffTargetSummary(primer, chr);
      if (summary) {
        predicted = `${summary.total} pred`;
      } else {
        svc.ensureSites(primer, chr);
        predicted = '<span class="primer-lib-scanning">scanning…</span>';
      }
    }
    const parts = [];
    if (predicted) parts.push(predicted);
    if (pinned) parts.push(`${pinned} pinned`);
    return parts.join(' · ') || '—';
  }

  _props(sequence) {
    if (!sequence || !this.designer) return null;
    try {
      return this.designer.calculateProperties(sequence);
    } catch (e) {
      return null;
    }
  }

  _matchesSearch(primer) {
    if (!this.searchTerm) return true;
    const haystack = [primer.name, primer.sequence, (primer.tags || []).join(' '), primer.notes]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(this.searchTerm);
  }

  _selectionSequence() {
    // Prefill the sequence field from an active genome selection, if available.
    // Two selection states exist (both 1-based inclusive):
    //   • gb.currentSequenceSelection — a manual drag-select on the sequence track
    //     ({chromosome,start,end}); preferred because it is the most recent explicit pick.
    //   • gb.sequenceSelection — a clicked gene ({start,end,active,chromosome}).
    // Derive the substring from the loaded sequence for whichever is present.
    try {
      const manual = this.gb?.currentSequenceSelection;
      const gene = this.gb?.sequenceSelection;
      let chr;
      let start;
      let end;
      let segments;
      if (manual && Number.isFinite(Number.parseInt(manual.start, 10))) {
        chr = manual.chromosome || this.currentChromosome;
        start = Number.parseInt(manual.start, 10);
        end = Number.parseInt(manual.end, 10);
        segments = manual.segments;
      } else if (gene && gene.active) {
        chr = gene.chromosome || this.currentChromosome;
        start = Number.parseInt(gene.start, 10);
        end = Number.parseInt(gene.end, 10);
      } else {
        return '';
      }
      const seq = this.gb?.currentSequence?.[chr];
      if (!seq || !Number.isFinite(start) || !Number.isFinite(end)) return '';
      if (Array.isArray(segments) && segments.length > 0) {
        const offset = manual?.coordinateSystem === 'zero-based-inclusive' ? 0 : 1;
        return segments
          .map(segment =>
            seq.substring(Math.max(0, segment.start - offset), Math.min(seq.length, segment.end + 1 - offset))
          )
          .join('')
          .toUpperCase();
      }
      if (manual?.coordinateSystem === 'zero-based-inclusive') {
        return seq.substring(Math.max(0, Math.min(start, end)), Math.min(seq.length, Math.max(start, end) + 1));
      }
      const lo = Math.max(0, Math.min(start, end) - 1);
      const hi = Math.min(seq.length, Math.max(start, end));
      return seq.substring(lo, hi).toUpperCase();
    } catch (e) {
      return '';
    }
  }

  _download(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  _esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => {
      switch (ch) {
        case '&':
          return '&amp;';
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '"':
          return '&quot;';
        default:
          return '&#39;';
      }
    });
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = PrimerLibraryUI;
}
if (typeof window !== 'undefined') {
  window.PrimerLibraryUI = PrimerLibraryUI;
}
