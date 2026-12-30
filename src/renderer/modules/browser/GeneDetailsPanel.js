/* global notify, EnhancedCitationDisplay */
const GENE_FEATURE_TYPES = [
  'gene',
  'CDS',
  'mRNA',
  'tRNA',
  'rRNA',
  'ncRNA',
  'regulatory',
  'promoter',
  'terminator',
  'misc_feature',
  'repeat_region',
  'mobile_element',
];

class GeneDetailsPanel {
  static _getState(browser) {
    if (!browser._geneDetailsEditState) {
      browser._geneDetailsEditState = {
        isEditing: false,
        saving: false,
        gene: null,
        operonInfo: null,
        snapshot: null,
        preservedQualifiers: null,
        hasCompoundLocation: false,
        cleanup: null,
      };
    }
    return browser._geneDetailsEditState;
  }

  static _getHeaderButtons() {
    if (typeof document === 'undefined') return { editBtn: null, saveBtn: null };
    return {
      editBtn: document.getElementById('geneDetailsEditBtn'),
      saveBtn: document.getElementById('geneDetailsSaveBtn'),
    };
  }

  static _bindHeaderButtons(browser) {
    const { editBtn, saveBtn } = GeneDetailsPanel._getHeaderButtons();
    if (editBtn) {
      if (editBtn._genePanelHandler) {
        editBtn.removeEventListener('click', editBtn._genePanelHandler);
      }
      const onEdit = () => GeneDetailsPanel.toggleInlineEdit(browser);
      editBtn.addEventListener('click', onEdit);
      editBtn._genePanelHandler = onEdit;
    }
    if (saveBtn) {
      if (saveBtn._genePanelHandler) {
        saveBtn.removeEventListener('click', saveBtn._genePanelHandler);
      }
      const onSave = () => {
        void GeneDetailsPanel.saveInlineEdit(browser);
      };
      saveBtn.addEventListener('click', onSave);
      saveBtn._genePanelHandler = onSave;
    }
  }

  static _syncHeaderButtons(browser) {
    const state = GeneDetailsPanel._getState(browser);
    const { editBtn, saveBtn } = GeneDetailsPanel._getHeaderButtons();
    const hasGene = Boolean(state.gene);
    if (editBtn) {
      editBtn.disabled = !hasGene;
      editBtn.classList.toggle('active', state.isEditing);
      editBtn.setAttribute('aria-pressed', state.isEditing ? 'true' : 'false');
      editBtn.title = state.isEditing ? 'Exit Edit Mode (Esc)' : 'Edit Annotation';
    }
    if (saveBtn) {
      const canSave = state.isEditing && !state.saving && GeneDetailsPanel._isDirty(browser);
      saveBtn.disabled = !canSave;
    }
  }

  static _isOtherTabQualifier(key, val) {
    const lowerKey = key.toLowerCase();
    const normalizedKey = lowerKey.replace(/[\s-]+/g, '_');
    if (normalizedKey === 'translation' || normalizedKey === 'codon_start') return true;
    const looksLikeEcValue = /\b(?:EC[:\s]*)?\d{1,2}\.\d{1,3}\.\d{1,3}\.(?:\d{1,3}|-)\b/i.test(String(val));
    const isEcQualifier =
      normalizedKey === 'ec' ||
      normalizedKey === 'ec_number' ||
      normalizedKey === 'ec_numbers' ||
      normalizedKey.includes('enzyme_commission') ||
      (normalizedKey.includes('ec') && looksLikeEcValue);
    if (
      lowerKey.startsWith('go_') ||
      lowerKey.startsWith('go ') ||
      lowerKey === 'ontology_term' ||
      lowerKey.includes('go process') ||
      key === 'GO Process'
    ) {
      return true;
    }
    if (isEcQualifier) return true;
    if (lowerKey === 'ko' || lowerKey === 'kegg' || lowerKey === 'pathway') return true;
    if (lowerKey === 'db_xref') return true;
    return false;
  }

  static _firstQualifierString(qualifiers, key) {
    const value = qualifiers?.[key];
    if (Array.isArray(value)) return value[0] != null ? String(value[0]) : '';
    return value != null ? String(value) : '';
  }

  static _buildEditDraft(gene) {
    const qualifiers = gene.qualifiers || {};
    const strandNum = { '+': 1, '-': -1 }[gene.strand] ?? Number(gene.strand ?? 1);
    const customQualifiers = [];
    const preservedQualifiers = {};

    Object.entries(qualifiers).forEach(([key, value]) => {
      if (key === 'gene' || key === 'product' || key === 'locus_tag' || key === 'note') return;
      const items = Array.isArray(value) ? value : [value];
      const preservedItems = [];
      items.forEach(item => {
        if (item == null || item === false) return;
        const strVal = String(item);
        if (GeneDetailsPanel._isOtherTabQualifier(key, strVal)) {
          preservedItems.push(item);
        } else if (strVal.trim() !== '' && strVal !== 'Unknown') {
          customQualifiers.push({ key, value: strVal });
        }
      });
      if (preservedItems.length) {
        preservedQualifiers[key] =
          preservedItems.length === 1 && !Array.isArray(value) ? preservedItems[0] : preservedItems;
      }
    });

    const featureLocation = gene.genbankLocation || gene.location;
    const hasCompoundLocation =
      typeof featureLocation === 'string' && /(join|order|complement\(|:)/i.test(featureLocation);

    const draft = {
      gene: GeneDetailsPanel._firstQualifierString(qualifiers, 'gene'),
      type: gene.type || 'gene',
      strand: strandNum === -1 ? -1 : 1,
      start: String(gene.start ?? ''),
      end: String(gene.end ?? ''),
      product: GeneDetailsPanel._firstQualifierString(qualifiers, 'product'),
      locus_tag: GeneDetailsPanel._firstQualifierString(qualifiers, 'locus_tag'),
      note: GeneDetailsPanel._firstQualifierString(qualifiers, 'note'),
      customQualifiers,
    };

    return { draft, preservedQualifiers, hasCompoundLocation };
  }

  static _readDraftFromDom(container) {
    if (!container) return null;
    const geneEl = container.querySelector('[data-field="gene"]');
    if (!geneEl) return null;
    const customQualifiers = [];
    container.querySelectorAll('.gene-inline-qualifier-row').forEach(row => {
      const key = row.querySelector('[data-field="qualifier-key"]')?.value.trim() || '';
      const value = row.querySelector('[data-field="qualifier-value"]')?.value ?? '';
      if (key || value.trim()) {
        customQualifiers.push({ key, value: value.trim() });
      }
    });

    return {
      gene: geneEl.value.trim(),
      type: container.querySelector('[data-field="type"]')?.value || '',
      strand: Number(container.querySelector('[data-field="strand"]')?.value ?? 1),
      start: container.querySelector('[data-field="start"]')?.value.trim() ?? null,
      end: container.querySelector('[data-field="end"]')?.value.trim() ?? null,
      product: container.querySelector('[data-field="product"]')?.value.trim() ?? '',
      locus_tag: container.querySelector('[data-field="locus_tag"]')?.value.trim() ?? '',
      note: container.querySelector('[data-field="note"]')?.value.trim() ?? '',
      customQualifiers,
    };
  }

  static _isDirty(browser) {
    const state = GeneDetailsPanel._getState(browser);
    if (!state.isEditing || !state.snapshot) return false;
    const container = document.getElementById('geneDetailsContent');
    const current = GeneDetailsPanel._readDraftFromDom(container);
    if (!current) return false;
    const snap = state.snapshot;
    if (
      current.gene !== snap.gene.trim() ||
      current.type !== snap.type ||
      current.strand !== snap.strand ||
      current.product !== snap.product.trim() ||
      current.locus_tag !== snap.locus_tag.trim() ||
      current.note !== snap.note.trim()
    ) {
      return true;
    }
    if (!state.hasCompoundLocation && (current.start !== snap.start || current.end !== snap.end)) {
      return true;
    }
    const snapCustom = snap.customQualifiers.map(item => ({ key: item.key.trim(), value: item.value.trim() }));
    if (current.customQualifiers.length !== snapCustom.length) return true;
    return current.customQualifiers.some(
      (item, idx) => item.key !== snapCustom[idx].key || item.value !== snapCustom[idx].value
    );
  }

  static toggleInlineEdit(browser) {
    const state = GeneDetailsPanel._getState(browser);
    if (!state.gene) return false;
    if (state.isEditing) {
      GeneDetailsPanel.closeInlineEdit(browser);
      return false;
    }
    return GeneDetailsPanel.openInlineEdit(browser);
  }

  static openInlineEdit(browser) {
    const state = GeneDetailsPanel._getState(browser);
    if (!state.gene) return false;
    const { draft, preservedQualifiers, hasCompoundLocation } = GeneDetailsPanel._buildEditDraft(state.gene);
    state.isEditing = true;
    state.saving = false;
    state.snapshot = draft;
    state.preservedQualifiers = preservedQualifiers;
    state.hasCompoundLocation = hasCompoundLocation;

    GeneDetailsPanel._render(browser, state.gene, state.operonInfo, draft);
    GeneDetailsPanel._syncHeaderButtons(browser);

    const container = document.getElementById('geneDetailsContent');
    container?.querySelector('[data-field="gene"]')?.focus();
    return true;
  }

  static closeInlineEdit(browser) {
    const state = GeneDetailsPanel._getState(browser);
    state.cleanup?.();
    state.cleanup = null;
    if (!state.isEditing) {
      GeneDetailsPanel._syncHeaderButtons(browser);
      return;
    }
    state.isEditing = false;
    state.saving = false;
    state.snapshot = null;
    state.preservedQualifiers = null;
    if (state.gene) {
      GeneDetailsPanel._render(browser, state.gene, state.operonInfo, null);
    }
    GeneDetailsPanel._syncHeaderButtons(browser);
  }

  static async saveInlineEdit(browser) {
    const state = GeneDetailsPanel._getState(browser);
    if (!state.isEditing || state.saving || !state.gene || !GeneDetailsPanel._isDirty(browser)) return false;

    const container = document.getElementById('geneDetailsContent');
    const draft = GeneDetailsPanel._readDraftFromDom(container);
    if (!draft) return false;

    const gene = state.gene;
    const start = state.hasCompoundLocation ? gene.start : Number(draft.start);
    const end = state.hasCompoundLocation ? gene.end : Number(draft.end);
    if (
      !state.hasCompoundLocation &&
      (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start)
    ) {
      const message = 'Enter positive whole-number positions with start at or before end.';
      const text = window.i18nManager?.copy(message) ?? message;
      if (typeof notify === 'function') notify(text, 'error');
      else browser.showNotification?.(text, 'error');
      return false;
    }

    const qualifiers = { ...(state.preservedQualifiers || {}) };
    const reservedKeys = new Set(['gene', 'product', 'locus_tag', 'note']);

    const customMap = new Map();
    draft.customQualifiers.forEach(({ key, value }) => {
      if (!key || !value || reservedKeys.has(key)) return;
      if (!customMap.has(key)) customMap.set(key, []);
      customMap.get(key).push(value);
    });
    customMap.forEach((values, key) => {
      qualifiers[key] = values.length === 1 ? values[0] : values;
    });

    const mergePrimaryQualifier = (key, newVal) => {
      const original = gene.qualifiers?.[key];
      if (Array.isArray(original)) {
        const rest = original.slice(1);
        if (newVal) {
          rest.unshift(newVal === String(original[0] ?? '') ? original[0] : newVal);
        }
        if (rest.length) qualifiers[key] = rest.length === 1 ? rest[0] : rest;
      } else if (newVal) {
        qualifiers[key] = newVal === String(original ?? '') ? original : newVal;
      }
    };

    mergePrimaryQualifier('gene', draft.gene);
    mergePrimaryQualifier('product', draft.product);
    mergePrimaryQualifier('locus_tag', draft.locus_tag);
    mergePrimaryQualifier('note', draft.note);

    const formData = {
      type: draft.type || gene.type || 'gene',
      start,
      end,
      strand: draft.strand === -1 ? -1 : 1,
      qualifiers,
    };

    state.saving = true;
    GeneDetailsPanel._syncHeaderButtons(browser);

    try {
      if (typeof browser.updateGeneData === 'function') {
        browser.updateGeneData(gene, formData);
      } else {
        Object.assign(gene, formData);
      }

      const operonInfo = state.operonInfo;
      state.isEditing = false;
      state.saving = false;
      state.snapshot = null;
      state.preservedQualifiers = null;

      GeneDetailsPanel.populateGeneDetails(browser, gene, operonInfo);
      browser.viewManager?.clearAllCache?.();
      browser.plasmidView?.refresh?.(true);
      await browser.refreshTrackDisplay?.();

      const name =
        browser.getQualifierValue?.(gene.qualifiers, 'gene') ||
        browser.getQualifierValue?.(gene.qualifiers, 'locus_tag') ||
        gene.type;
      browser.uiManager?.updateStatus?.(
        'Updated annotation for {{gene}}. Export as GenBank to save the changes to a file.',
        { values: { gene: name } }
      );
      return true;
    } catch (error) {
      state.saving = false;
      GeneDetailsPanel._syncHeaderButtons(browser);
      console.error('Error saving inline gene annotation edit:', error);
      const message = 'Annotation updated. The genome view could not refresh.';
      const text = window.i18nManager?.copy(message) ?? message;
      if (typeof notify === 'function') notify(text, 'error');
      else browser.showNotification?.(text, 'error');
      return false;
    }
  }

  static populateGeneDetails(browser, gene, operonInfo = null) {
    const state = GeneDetailsPanel._getState(browser);
    state.cleanup?.();
    state.cleanup = null;
    state.isEditing = false;
    state.saving = false;
    state.gene = gene;
    state.operonInfo = operonInfo;
    state.snapshot = null;
    state.preservedQualifiers = null;

    GeneDetailsPanel._bindHeaderButtons(browser);
    GeneDetailsPanel._render(browser, gene, operonInfo, null);
    GeneDetailsPanel._syncHeaderButtons(browser);
  }

  static _render(browser, gene, operonInfo = null, editDraft = null) {
    const geneDetailsContent = document.getElementById('geneDetailsContent');
    if (!geneDetailsContent) return;

    const state = GeneDetailsPanel._getState(browser);
    state.cleanup?.();
    state.cleanup = null;

    // Get basic gene information
    const geneNameQualifier = ['gene', 'label', 'locus_tag', 'product'].find(key => gene.qualifiers?.[key]);
    const geneName = String(gene.qualifiers?.[geneNameQualifier] || 'Unknown Gene');
    const geneType = gene.type;
    const plasmidEntry = browser.plasmidView?.getFeatureEntry(gene);
    const featureLocation = gene.genbankLocation || gene.location;
    const position = browser.escapeHtml(
      typeof featureLocation === 'string' && featureLocation
        ? featureLocation
        : `${gene.start.toLocaleString()}-${gene.end.toLocaleString()}`
    );
    const length = (plasmidEntry?.totalLength ?? gene.end - gene.start + 1).toLocaleString();
    const isReverse = gene.strand === -1 || gene.strand === '-';
    const strand = isReverse ? 'Reverse (-)' : 'Forward (+)';
    const strandIcon = isReverse ? 'fa-long-arrow-alt-left' : 'fa-long-arrow-alt-right';

    const currentChr = browser.currentChromosome || document.getElementById('chromosomeSelect')?.value;

    // Initialize unified citation system
    browser.citationCollector = new Map();
    browser.citationCounter = 0;

    if (!browser.enhancedCitationDisplay && window.EnhancedCitationDisplay && window.LiteratureAPIService) {
      try {
        browser.enhancedCitationDisplay = new EnhancedCitationDisplay(browser);
        browser.enhancedCitationDisplay.init();
        window.enhancedCitationDisplay = browser.enhancedCitationDisplay;
      } catch (error) {
        console.error('Error initializing enhanced citation display on demand:', error);
      }
    }

    // Parse qualifiers to separate General, GO, EC, Pathways and Resources attributes
    let generalAttributesHtml = '';
    let functionAttributesHtml = '';
    let ecAttributesHtml = '';
    let pathwayAttributesHtml = '';
    let resourceAttributesHtml = '';

    if (gene.qualifiers && Object.keys(gene.qualifiers).length > 0) {
      Object.entries(gene.qualifiers).forEach(([key, value]) => {
        let valuesToDisplay = [];
        if (Array.isArray(value)) {
          valuesToDisplay = value.filter(v => {
            const stringValue = v != null ? String(v) : '';
            return stringValue && stringValue !== 'Unknown' && stringValue.trim() !== '';
          });
        } else {
          const stringValue = value != null ? String(value) : '';
          if (stringValue && stringValue !== 'Unknown' && stringValue.trim() !== '') {
            valuesToDisplay = [stringValue];
          }
        }

        valuesToDisplay.forEach((val, index) => {
          const lowerKey = key.toLowerCase();
          const normalizedKey = lowerKey.replace(/[\s-]+/g, '_');

          if (normalizedKey === 'note') return;
          if (key === geneNameQualifier || normalizedKey === 'translation' || normalizedKey === 'codon_start') return;

          const displayLabel = index === 0 ? browser.escapeHtml(key.replace(/_/g, ' ')) : '';
          const attrHtml = `
                        <div class="gene-attribute">
                            <div class="gene-attribute-label">${displayLabel}</div>
                            <div class="gene-attribute-value" data-selectable-text tabindex="0" aria-label="${browser.escapeHtml(key.replace(/_/g, ' '))}">${browser.processUnifiedCitations(browser.enhanceGeneAttributeWithLinks(String(val)))}</div>
                        </div>
                    `;
          const looksLikeEcValue = /\b(?:EC[:\s]*)?\d{1,2}\.\d{1,3}\.\d{1,3}\.(?:\d{1,3}|-)\b/i.test(String(val));
          const isEcQualifier =
            normalizedKey === 'ec' ||
            normalizedKey === 'ec_number' ||
            normalizedKey === 'ec_numbers' ||
            normalizedKey.includes('enzyme_commission') ||
            (normalizedKey.includes('ec') && looksLikeEcValue);
          if (
            lowerKey.startsWith('go_') ||
            lowerKey.startsWith('go ') ||
            lowerKey === 'ontology_term' ||
            lowerKey.includes('go process') ||
            key === 'GO Process'
          ) {
            functionAttributesHtml += attrHtml;
          } else if (isEcQualifier) {
            ecAttributesHtml += attrHtml;
          } else if (lowerKey === 'ko' || lowerKey === 'kegg' || lowerKey === 'pathway') {
            pathwayAttributesHtml += attrHtml;
          } else if (lowerKey === 'db_xref') {
            resourceAttributesHtml += attrHtml;
          } else {
            generalAttributesHtml += attrHtml;
          }
        });
      });
    }

    if (editDraft) {
      const customRowsHtml = editDraft.customQualifiers
        .map(
          item => `
            <div class="gene-inline-qualifier-row">
              <input type="text" class="inline-edit-input inline-edit-field-input" data-field="qualifier-key" value="${browser.escapeHtml(item.key)}" placeholder="Key" />
              <input type="text" class="inline-edit-input inline-edit-field-input" data-field="qualifier-value" value="${browser.escapeHtml(item.value)}" placeholder="Value" />
              <button type="button" class="gene-inline-remove-btn" data-action="remove-qualifier" title="Remove qualifier" aria-label="Remove qualifier">
                <i class="fas fa-times" aria-hidden="true"></i>
              </button>
            </div>`
        )
        .join('');

      generalAttributesHtml = `
        <div class="gene-attributes gene-general-attributes">
          <div class="gene-attribute">
            <div class="gene-attribute-label">Product</div>
            <input type="text" class="inline-edit-input inline-edit-field-input" data-field="product" value="${browser.escapeHtml(editDraft.product)}" placeholder="Product description" />
          </div>
          <div class="gene-attribute">
            <div class="gene-attribute-label">Locus tag</div>
            <input type="text" class="inline-edit-input inline-edit-field-input" data-field="locus_tag" value="${browser.escapeHtml(editDraft.locus_tag)}" placeholder="Locus tag" />
          </div>
          <div class="gene-inline-qualifiers-list" data-role="custom-qualifiers">${customRowsHtml}</div>
          <button type="button" class="gene-inline-add-qualifier-btn" data-action="add-qualifier">
            <i class="fas fa-plus" aria-hidden="true"></i> Add Qualifier
          </button>
        </div>`;
    } else if (generalAttributesHtml) {
      generalAttributesHtml = `<div class="gene-attributes gene-general-attributes">${generalAttributesHtml}</div>`;
    }

    if (functionAttributesHtml) {
      functionAttributesHtml = `<div class="gene-attributes"><h4>GO Annotations</h4>${functionAttributesHtml}</div>`;
    }
    if (ecAttributesHtml) {
      ecAttributesHtml = `<div class="gene-attributes"><h4>Enzyme Commission</h4>${ecAttributesHtml}</div>`;
    }
    if (pathwayAttributesHtml) {
      pathwayAttributesHtml = `<div class="gene-attributes"><h4>Recorded Pathway Annotations</h4>${pathwayAttributesHtml}</div>`;
    }
    if (resourceAttributesHtml) {
      resourceAttributesHtml = `<div class="gene-attributes"><h4>Database Cross-References</h4>${resourceAttributesHtml}</div>`;
    }

    // Build identity card HTML
    const typeOptions = GENE_FEATURE_TYPES.includes(editDraft?.type)
      ? GENE_FEATURE_TYPES
      : [...GENE_FEATURE_TYPES, editDraft?.type].filter(Boolean);

    const nameBlock = editDraft
      ? `<input
          type="text"
          class="inline-edit-input inline-edit-name-input"
          data-field="gene"
          value="${browser.escapeHtml(editDraft.gene)}"
          aria-label="Gene name"
          placeholder="Gene name"
        />`
      : browser.escapeHtml(geneName);

    const badgesBlock = editDraft
      ? `
        <select class="inline-edit-select" data-field="type" aria-label="Feature type">
          ${typeOptions
            .map(
              t =>
                `<option value="${browser.escapeHtml(t)}"${t === editDraft.type ? ' selected' : ''}>${browser.escapeHtml(t)}</option>`
            )
            .join('')}
        </select>
        <select class="inline-edit-select" data-field="strand" aria-label="Strand">
          <option value="1"${editDraft.strand === 1 ? ' selected' : ''}>Forward (+)</option>
          <option value="-1"${editDraft.strand === -1 ? ' selected' : ''}>Reverse (-)</option>
        </select>`
      : `
        <span class="gene-type-badge">${browser.escapeHtml(geneType)}</span>
        <span class="primer-strand-badge ${isReverse ? 'reverse' : 'forward'}">
          <i class="fas ${strandIcon}"></i> ${strand}
        </span>`;

    const positionBlock =
      editDraft && !state.hasCompoundLocation
        ? `
          <input type="number" min="1" step="1" class="inline-edit-input inline-edit-coord-input" data-field="start" value="${browser.escapeHtml(editDraft.start)}" aria-label="Start position" />
          <span>–</span>
          <input type="number" min="1" step="1" class="inline-edit-input inline-edit-coord-input" data-field="end" value="${browser.escapeHtml(editDraft.end)}" aria-label="End position" />`
        : `<span class="gene-position">${position}</span><span class="primer-length-badge">${length} bp</span>`;

    let html = `
            <div class="gene-details-info">
                <div class="gene-basic-info${editDraft ? ' is-editing' : ''}">
                    <div class="gene-name" data-selectable-text tabindex="0">${nameBlock}</div>
                    <div class="gene-badges-row">
                        ${badgesBlock}
                        ${
                          operonInfo
                            ? `
                            <div class="gene-operon-tag" style="display: flex; align-items: center; gap: 6px; padding: 1px 8px; background: var(--bg-hover); border-radius: 4px; border: 1px solid var(--border-color); font-size: 11px; font-weight: 600; color: var(--text-color);">
                                <div class="gene-operon-color" style="width: 8px; height: 8px; border-radius: 2px; border: 1px solid rgba(0,0,0,0.2);"></div>
                                <span>Operon: ${browser.escapeHtml(String(operonInfo.operonName || operonInfo.name))}</span>
                            </div>
                        `
                            : ''
                        }
                    </div>
                    <div class="gene-position-row">
                        <i class="fas fa-map-marker-alt"></i>
                        ${positionBlock}
                        <button type="button" class="details-zoom-inline-btn gene-zoom-btn" title="Zoom to feature">
                            <i class="fas fa-search-plus" aria-hidden="true"></i> Zoom
                        </button>
                    </div>
                </div>
            </div>`;

    // Compact action pills bar (Edit moved to header, Zoom moved to identity card)
    html += `
            <div class="gene-actions gene-actions-compact">
                ${
                  plasmidEntry?.segments.length > 1
                    ? plasmidEntry.segments
                        .map(
                          (segment, index) => `
                <button class="btn gene-segment-btn gene-action-btn" data-segment-index="${index}" title="Go to GenBank segment ${index + 1}">
                    <i class="fas fa-location-arrow"></i> ${segment.start.toLocaleString()}–${segment.end.toLocaleString()}
                </button>`
                        )
                        .join('')
                    : ''
                }
                <div id="deep-research-report-container" style="display: contents;"></div>
                <button class="btn gene-deep-research-btn gene-action-btn" title="Open Deep Research for this gene">
                    <i class="fas fa-microscope" aria-hidden="true"></i> Deep Research
                </button>`;

    if (geneType === 'CDS' || geneType === 'gene') {
      html += `
                <button class="btn gene-search-pdb-btn gene-action-btn" title="Search experimental structures in PDB">
                    <i class="fas fa-cube" aria-hidden="true"></i> PDB
                </button>
                <button class="btn gene-search-alphafold-btn gene-action-btn" title="Search AI-predicted structures in AlphaFold">
                    <i class="fas fa-brain"></i> AlphaFold
                </button>`;
    }

    if (plasmidEntry) {
      html += `
                <button class="btn gene-delete-btn gene-action-btn" title="Delete this annotation from the current record">
                    <i class="fas fa-trash"></i> Delete
                </button>`;
    }

    html += `</div>`;

    // Calculate geneId for notes and attachments
    const geneId = browser.geneAttachmentsManager
      ? browser.geneAttachmentsManager.getGeneIdentifier(gene)
      : gene.qualifiers?.locus_tag || gene.qualifiers?.gene || `${gene.type}_${gene.start}_${gene.end}`;

    const renderTabEmptyState = message => `<div class="gene-tab-empty">${message}</div>`;

    const annotationNoteValues = browser
      .getAllQualifierValues(gene.qualifiers, 'note')
      .filter(value => value != null && String(value).trim());
    const hasResearchNote = annotationNoteValues.some(value => browser.getAnnotationNoteResearchDate(value));
    const annotationNoteBody = editDraft
      ? `<textarea class="inline-edit-textarea" data-field="note" rows="3" aria-label="Annotation note" placeholder="GenBank /note">${browser.escapeHtml(editDraft.note)}</textarea>`
      : annotationNoteValues.length > 0
        ? annotationNoteValues
            .map(value => {
              const researchDate = browser.getAnnotationNoteResearchDate(value);
              const sourceBadge = researchDate
                ? `<span class="gene-annotation-note-source-badge research" title="Added by Deep Gene Research"><i class="fas fa-microscope" aria-hidden="true"></i> Deep Gene Research &middot; ${researchDate}</span>`
                : hasResearchNote
                  ? '<span class="gene-annotation-note-source-badge original">Original annotation</span>'
                  : '';
              const valueClass = researchDate
                ? 'gene-annotation-note-value research-note'
                : 'gene-annotation-note-value';
              return `<div class="${valueClass}">${sourceBadge}${browser.renderAnnotationNoteBody(String(value))}</div>`;
            })
            .join('')
        : '<div class="gene-tab-empty">No annotation note.</div>';

    const annotationNoteHtml = `
      <div class="gene-annotation-note-section">
        <div class="gene-annotation-note-header">
          <h4><i class="fas fa-file-signature"></i> Annotation Note</h4>
          <span class="gene-annotation-note-badge">GenBank /note</span>
        </div>
        <div class="gene-annotation-note-content">${annotationNoteBody}</div>
      </div>`;

    // ---------------- General Tab ----------------
    const citationList = browser.generateUnifiedCitationList();
    let generalTabHtml = generalAttributesHtml + annotationNoteHtml;
    if (citationList) {
      generalTabHtml += citationList;
    }
    if (!generalTabHtml) {
      generalTabHtml = renderTabEmptyState('No general annotation qualifiers available.');
    }

    // ---------------- GO Tab ----------------
    const goTabHtml = functionAttributesHtml || renderTabEmptyState('No GO annotations available for this gene.');

    // ---------------- EC Tab ----------------
    const ecTabHtml =
      ecAttributesHtml || renderTabEmptyState('No Enzyme Commission annotations available for this gene.');

    // ---------------- Pathways Tab ----------------
    const pathwaysTabHtml = '<div class="gene-pathway-lookup"></div>' + pathwayAttributesHtml;

    // ---------------- User Notes Tab ----------------
    let userNotesTabHtml = '';
    if (browser.geneNotesManager) {
      userNotesTabHtml = browser.geneNotesManager.renderNotesSection(geneId);
    } else {
      userNotesTabHtml = `
                <div class="gene-notes-section gene-user-notes-section">
                    <div class="gene-notes-header">
                        <h4><i class="fas fa-sticky-note"></i> User Notes</h4>
                    </div>
                    <div class="gene-notes-content">
                        <p style="color: var(--text-muted);">User notes are initializing...</p>
                    </div>
                </div>
            `;
    }

    // ---------------- Resources Tab ----------------
    let resourcesTabHtml = '';
    if (browser.geneAttachmentsManager) {
      resourcesTabHtml += browser.geneAttachmentsManager.renderAttachmentsSection(geneId);
    } else {
      resourcesTabHtml += `
                <div class="gene-attachments">
                    <div class="gene-attachments-header">
                        <h4><i class="fas fa-paperclip"></i> Attachments</h4>
                        <button class="btn btn-sm gene-add-attachment-btn" disabled title="Attachments system not available">
                            <i class="fas fa-plus"></i> Add
                        </button>
                    </div>
                    <div class="gene-attachments-empty">
                        <p>Attachments system initializing...</p>
                    </div>
                </div>
            `;
    }
    resourcesTabHtml += resourceAttributesHtml;

    // ---------------- Review Tab ----------------
    const reviewTabHtml = `
      <div id="geneAnnotationReviewContent">
        <div class="annotation-review-loading"><i class="fas fa-spinner fa-spin"></i> Loading review status…</div>
      </div>`;

    const geneTabs = [
      { id: 'general', label: 'General', content: generalTabHtml },
      { id: 'go', label: 'GO', content: goTabHtml },
      { id: 'ec', label: 'EC', content: ecTabHtml },
      { id: 'pathways', label: 'Pathways', content: pathwaysTabHtml },
      { id: 'sequence', label: 'Sequence', content: '' },
      { id: 'user-notes', label: 'User Notes', content: userNotesTabHtml },
      { id: 'resources', label: 'Resources', content: resourcesTabHtml },
      { id: 'review', label: 'Review', content: reviewTabHtml },
    ];

    html += `
        <div class="gene-tabs-container">
            <div class="gene-tabs-select-wrap">
                <select class="gene-tabs-select select" aria-label="Gene detail section">
                    ${geneTabs
                      .map((tab, index) => `<option value="${tab.id}"${index === 0 ? ' selected' : ''}>${tab.label}</option>`)
                      .join('')}
                </select>
            </div>
            <div class="gene-tabs-header">
                ${geneTabs
                  .map(
                    (tab, index) =>
                      `<button class="gene-tab-btn${index === 0 ? ' active' : ''}" data-tab="${tab.id}">${tab.label}</button>`
                  )
                  .join('')}
            </div>
            ${geneTabs
              .map(
                (tab, index) =>
                  `<div class="gene-tab-content${index === 0 ? ' active' : ''}" id="tab-${tab.id}">${tab.content}</div>`
              )
              .join('')}
        </div>`;

    geneDetailsContent.innerHTML = html;
    const operonColor = geneDetailsContent.querySelector('.gene-operon-color');
    if (operonColor) operonColor.style.backgroundColor = operonInfo.color;
    const actions = [
      ['.gene-zoom-btn', () => browser.zoomToGene()],
      ['.gene-deep-research-btn', () => browser.openDeepGeneResearch(geneName)],
      ['.gene-search-pdb-btn', () => browser.searchPDBStructures(geneName)],
      ['.gene-search-alphafold-btn', () => browser.searchAlphaFoldStructures(geneName)],
      ['.gene-add-attachment-btn', () => browser.addGeneAttachment()],
    ];
    for (const [selector, handler] of actions) {
      geneDetailsContent.querySelector(selector)?.addEventListener('click', handler);
    }
    geneDetailsContent.querySelectorAll('.gene-segment-btn').forEach(button => {
      button.addEventListener('click', () => {
        const segment = plasmidEntry?.segments[Number(button.dataset.segmentIndex)];
        if (segment) browser.plasmidView.navigateToSegment(segment);
      });
    });
    geneDetailsContent.querySelector('.gene-delete-btn')?.addEventListener('click', () => {
      browser.plasmidView.deleteSelectedAnnotation(gene);
    });
    geneDetailsContent.querySelector('#geneNoteTextarea')?.addEventListener('blur', () => browser.saveGeneNote(geneId));
    geneDetailsContent.querySelector('#geneAttachmentsList')?.addEventListener('click', event => {
      const button = event.target.closest('.gene-attachment-btn');
      const item = button?.closest('[data-attachment-id]');
      if (!item) return;
      const { attachmentId } = item.dataset;
      if (button.classList.contains('open-btn')) browser.openGeneAttachment(attachmentId, geneId);
      if (button.classList.contains('delete-btn')) browser.removeGeneAttachment(attachmentId, geneId);
    });

    if (editDraft) {
      const onFieldChange = event => {
        if (event.target?.dataset?.field) {
          GeneDetailsPanel._syncHeaderButtons(browser);
        }
      };
      const onClick = event => {
        const removeBtn = event.target.closest('[data-action="remove-qualifier"]');
        if (removeBtn) {
          removeBtn.closest('.gene-inline-qualifier-row')?.remove();
          GeneDetailsPanel._syncHeaderButtons(browser);
          return;
        }
        const addBtn = event.target.closest('[data-action="add-qualifier"]');
        if (addBtn) {
          const list = geneDetailsContent.querySelector('[data-role="custom-qualifiers"]');
          if (!list) return;
          const row = document.createElement('div');
          row.className = 'gene-inline-qualifier-row';
          row.innerHTML = `
            <input type="text" class="inline-edit-input inline-edit-field-input" data-field="qualifier-key" placeholder="Key" />
            <input type="text" class="inline-edit-input inline-edit-field-input" data-field="qualifier-value" placeholder="Value" />
            <button type="button" class="gene-inline-remove-btn" data-action="remove-qualifier" title="Remove qualifier" aria-label="Remove qualifier">
              <i class="fas fa-times" aria-hidden="true"></i>
            </button>`;
          list.appendChild(row);
          row.querySelector('[data-field="qualifier-key"]')?.focus();
          GeneDetailsPanel._syncHeaderButtons(browser);
        }
      };
      const onKeyDown = event => {
        if (!state.isEditing) return;
        if (event.key === 'Escape') {
          event.stopPropagation();
          GeneDetailsPanel.closeInlineEdit(browser);
        } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          void GeneDetailsPanel.saveInlineEdit(browser);
        }
      };

      geneDetailsContent.addEventListener('input', onFieldChange);
      geneDetailsContent.addEventListener('change', onFieldChange);
      geneDetailsContent.addEventListener('click', onClick);
      geneDetailsContent.addEventListener('keydown', onKeyDown);
      state.cleanup = () => {
        geneDetailsContent.removeEventListener('input', onFieldChange);
        geneDetailsContent.removeEventListener('change', onFieldChange);
        geneDetailsContent.removeEventListener('click', onClick);
        geneDetailsContent.removeEventListener('keydown', onKeyDown);
      };
    }

    const reportContainer = geneDetailsContent.querySelector('#deep-research-report-container');
    browser.annotationReviewManager?.addGeneResearchReportButtons(reportContainer, gene.qualifiers);
    void browser.addGeneResearchReportButton(geneName, reportContainer);

    browser.setupGeneDetailsTabs();
    geneDetailsContent
      .querySelector('[data-tab="sequence"]')
      .addEventListener(
        'click',
        () =>
          browser.renderGeneSequences(geneDetailsContent.querySelector('#tab-sequence'), gene, geneName, currentChr),
        { once: true }
      );
    geneDetailsContent
      .querySelector('[data-tab="pathways"]')
      .addEventListener(
        'click',
        () =>
          browser.setupGenePathwayLookup(geneDetailsContent.querySelector('.gene-pathway-lookup'), gene, currentChr),
        { once: true }
      );
    if (browser.annotationReviewManager) {
      void browser.annotationReviewManager.renderGeneReview(geneId);
    }

    if (browser.enhancedCitationDisplay && browser.citationCollector.size > 0) {
      browser.enhancedCitationDisplay.loadLiteratureDataIfNeeded();
    }

    if (browser.viewManager) {
      const geneDetailsSection = document.getElementById('geneDetailsSection');
      if (geneDetailsSection && geneDetailsSection.style.display !== 'none') {
        browser.viewManager.updateCurrentViewSidebarPanel('geneDetailsSection', true, null);
      }
    }
  }

  static showAnnotationReviewCenter(browser, changeSetId = null) {
    if (!browser.annotationReviewManager) {
      browser.showNotification('Annotation Review is not available.', 'error');
      return;
    }
    browser.annotationReviewManager.showReviewCenter({ changeSetId });
  }

  static async addGeneResearchReportButton(browser, geneName, container) {
    if (!container) return;
    try {
      const api = window.electronAPI;
      if (
        !api ||
        typeof api.checkGeneResearchReport !== 'function' ||
        typeof api.openGeneResearchReport !== 'function' ||
        typeof api.readGeneResearchReport !== 'function'
      ) {
        return;
      }

      const report = await api.checkGeneResearchReport(geneName || 'Unknown', {
        genomePath: browser.loadedGenomePath || undefined,
      });
      if (!report || !report.success || !report.exists) {
        return;
      }

      if (!container.isConnected || container.querySelector('.gene-research-report-btn')) {
        return;
      }

      const btn = document.createElement('button');
      btn.className = 'btn gene-action-btn gene-research-report-btn';
      btn.style.backgroundColor = '#e3f2fd';
      btn.style.color = '#1565C0';
      btn.style.borderColor = '#90CAF9';
      btn.style.fontWeight = '600';
      const label = container.childElementCount ? 'View Local Research Report' : 'View Research Report';
      btn.innerHTML = `<i class="fas fa-file-alt"></i> ${label}`;
      btn.title = `Open report: ${report.fileName || 'Gene research report'}`;

      btn.onclick = async () => {
        try {
          const result = await api.openGeneResearchReport(geneName || 'Unknown', {
            genomePath: browser.loadedGenomePath || undefined,
          });
          if (!result || !result.success) {
            notify(result?.error || 'Failed to open report file.', 'error');
          }
        } catch (error) {
          console.error('Failed to open report:', error);
          notify('Failed to open report file.', 'error');
        }
      };

      container.appendChild(btn);

      const mergeBtn = document.createElement('button');
      mergeBtn.className = 'btn gene-action-btn gene-research-report-merge-btn';
      mergeBtn.style.backgroundColor = '#e8f5e9';
      mergeBtn.style.color = '#1b5e20';
      mergeBtn.style.borderColor = '#a5d6a7';
      mergeBtn.style.fontWeight = '600';
      mergeBtn.innerHTML = '<i class="fas fa-code-merge"></i> Merge Research Report';
      mergeBtn.title = `Merge report evidence into ${geneName || 'selected gene'} annotation`;

      mergeBtn.onclick = async () => {
        await browser.mergeDeepGeneResearchReport(geneName || 'Unknown');
      };

      container.appendChild(mergeBtn);
    } catch (error) {
      console.warn('Unable to check gene research report:', error.message || error);
    }
  }

  static async mergeDeepGeneResearchReport(browser, geneName) {
    try {
      const api = window.electronAPI;
      if (!api || typeof api.readGeneResearchReport !== 'function') {
        notify('Gene research report reader is not available.', 'error');
        return;
      }
      if (!browser.chatManager || typeof browser.chatManager.executeToolByName !== 'function') {
        notify('ChatManager tool execution is not available.', 'error');
        return;
      }

      const readResult = await api.readGeneResearchReport(geneName || 'Unknown', {
        genomePath: browser.loadedGenomePath || undefined,
      });
      if (!readResult || !readResult.success) {
        notify(readResult?.error || 'Failed to read gene research report.', 'error');
        return;
      }

      const normalizeIdentifier = value => (Array.isArray(value) ? value[0] : value);
      const selectedQualifiers = browser.selectedGene?.gene?.qualifiers || {};
      const identifier =
        normalizeIdentifier(selectedQualifiers.locus_tag) || normalizeIdentifier(selectedQualifiers.gene) || geneName;
      let parsedReport = null;
      if (typeof readResult.report === 'string') {
        const trimmedReport = readResult.report.trim();
        if (trimmedReport.startsWith('{') || trimmedReport.startsWith('[')) {
          try {
            parsedReport = JSON.parse(trimmedReport);
          } catch {
            parsedReport = null;
          }
        }
      }

      const reportPayload = parsedReport?.result || parsedReport;
      const result = await browser.chatManager.executeToolByName(
        'merge_gene_research_report',
        {
          identifier,
          geneName,
          chromosome: browser.currentChromosome,
          annotationProposal: reportPayload?.annotationProposal,
          report: reportPayload || readResult.report,
          sources: reportPayload?.sources,
          reportUrl: readResult.fileName ? `reports/${readResult.fileName}` : undefined,
          agent: 'deep-gene-research',
        },
        { bypassAgent: true }
      );

      if (!result || result.success === false) {
        notify(result?.error || 'Failed to merge gene research report.', 'error');
        return;
      }

      const updatedCount = result.updatedFields?.length || Object.keys(result.proposedUpdates || {}).length;
      notify(`Merged Deep Gene Research report into ${identifier} (${updatedCount} field updates).`, 'success');
    } catch (error) {
      console.error('Failed to merge Deep Gene Research report:', error);
      notify(`Failed to merge gene research report: ${error.message}`, 'error');
    }
  }

  /**
   * Set up tab switching logic for the Gene Details sidebar
   */
  static setupGeneDetailsTabs() {
    const tabBtns = document.querySelectorAll('#geneDetailsContent .gene-tab-btn');
    const tabContents = document.querySelectorAll('#geneDetailsContent .gene-tab-content');
    const tabSelect = document.querySelector('#geneDetailsContent .gene-tabs-select');
    const notesBtn = document.getElementById('geneNotesBtn');
    const syncNotesShortcut = activeTab => {
      if (notesBtn) {
        notesBtn.classList.toggle('active', activeTab?.dataset.tab === 'user-notes');
      }
      if (tabSelect && activeTab?.dataset.tab && tabSelect.value !== activeTab.dataset.tab) {
        tabSelect.value = activeTab.dataset.tab;
      }
    };

    syncNotesShortcut(document.querySelector('#geneDetailsContent .gene-tab-btn.active'));

    tabBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        tabBtns.forEach(b => b.classList.remove('active'));
        tabContents.forEach(c => c.classList.remove('active'));

        btn.classList.add('active');

        const tabId = `tab-${btn.dataset.tab}`;
        const targetContent = document.getElementById(tabId);
        if (targetContent) {
          targetContent.classList.add('active');
        }

        syncNotesShortcut(btn);
      });
    });

    if (tabSelect) {
      tabSelect.addEventListener('change', () => {
        const targetBtn = Array.from(tabBtns).find(b => b.dataset.tab === tabSelect.value);
        targetBtn?.click();
      });
    }
  }

  /**
   * Add an attachment to the currently selected gene
   */
  static async addGeneAttachment(browser) {
    if (!browser.selectedGene || !browser.selectedGene.gene) {
      browser.showNotification('No gene selected', 'error');
      return;
    }

    if (!browser.geneAttachmentsManager) {
      browser.showNotification('Attachments system not available', 'error');
      return;
    }

    const gene = browser.selectedGene.gene;
    const geneId = browser.geneAttachmentsManager.getGeneIdentifier(gene);

    const result = await browser.geneAttachmentsManager.addAttachment(geneId);

    if (result) {
      browser.refreshGeneAttachments(geneId);
    }
  }

  /**
   * Remove an attachment from a gene
   */
  static async removeGeneAttachment(browser, attachmentId, geneId) {
    if (!browser.geneAttachmentsManager) {
      browser.showNotification('Attachments system not available', 'error');
      return;
    }

    const confirmed = confirm('Are you sure you want to remove this attachment?');
    if (!confirmed) return;

    const success = await browser.geneAttachmentsManager.removeAttachment(geneId, attachmentId);

    if (success) {
      browser.refreshGeneAttachments(geneId);
    }
  }

  /**
   * Open an attachment file
   */
  static async openGeneAttachment(browser, attachmentId, geneId) {
    if (!browser.geneAttachmentsManager) {
      browser.showNotification('Attachments system not available', 'error');
      return;
    }

    await browser.geneAttachmentsManager.openAttachment(attachmentId, geneId);
  }

  /**
   * Refresh the attachments section in the gene details panel
   */
  static refreshGeneAttachments(browser, geneId) {
    if (!browser.geneAttachmentsManager) return;

    const attachmentsList = document.getElementById('geneAttachmentsList');
    if (!attachmentsList) return;
    attachmentsList.innerHTML = browser.geneAttachmentsManager.renderAttachmentsList(geneId);
  }

  /**
   * Open User Notes from the shortcut button in the Gene Details header.
   */
  static toggleGeneNotes(browser) {
    const userNotesTab = document.querySelector('#geneDetailsContent .gene-tab-btn[data-tab="user-notes"]');
    const notesSection = document.querySelector('#tab-user-notes .gene-notes-section');
    if (!userNotesTab || !notesSection) {
      browser.showNotification('User Notes are not available. Please select a gene first.', 'warning');
      return;
    }

    userNotesTab.click();
    const textarea = notesSection.querySelector('.gene-notes-textarea');
    if (textarea) {
      textarea.focus();
    }
  }

  /**
   * Save the current gene note
   */
  static async saveGeneNote(browser, geneId) {
    if (!browser.geneNotesManager || !geneId) return;

    const textarea = document.getElementById('geneNoteTextarea');
    if (!textarea) return;

    const content = textarea.value;
    if (!(await browser.geneNotesManager.saveNote(geneId, content))) return;

    const updatedSpan = document.querySelector('.gene-notes-updated');
    if (updatedSpan) {
      updatedSpan.textContent = 'Updated just now';
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = GeneDetailsPanel;
} else {
  window.GeneDetailsPanel = GeneDetailsPanel;
}
