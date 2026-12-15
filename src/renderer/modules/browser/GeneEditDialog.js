/* global notify */
const EDIT_GENE_QUALIFIER_FIELDS = {
  gene: 'editGeneName',
  product: 'editGeneProduct',
  locus_tag: 'editGeneLocusTag',
  note: 'editGeneNote',
};

class GeneEditDialog {
  // Edit gene annotation functionality
  static editGeneAnnotation(browser, annotation = null) {
    const gene = annotation || browser.selectedGene?.gene;
    if (!gene) {
      console.warn('No gene selected for editing');
      return;
    }

    const modal = document.getElementById('editGeneModal');

    if (!modal) {
      console.error('Edit gene modal not found');
      return;
    }

    if (annotation && !browser.currentAnnotations?.[browser.currentChromosome]?.includes(annotation)) {
      browser.plasmidView?.refresh(true);
      return;
    }
    browser.plasmidAnnotationEdit = annotation
      ? {
          gene,
          chromosome: browser.currentChromosome,
          sequences: browser.currentSequence,
          qualifiers: JSON.stringify(gene.qualifiers),
        }
      : null;

    browser.populateEditModal(gene, Boolean(annotation));

    // Show the modal
    modal.classList.add('show');

    // Enable movement and resizing after the modal becomes visible so the
    // resize manager can preserve its current dimensions.
    browser.initializeEditModalBehavior();

    // Set up event listeners for the modal
    browser.setupEditModalEventListeners();
  }
  static initializeEditModalBehavior() {
    if (window.modalDragManager) {
      window.modalDragManager.makeDraggable('#editGeneModal');
    }
    if (window.resizableModalManager) {
      window.resizableModalManager.makeResizable('#editGeneModal');
    }
  }
  static populateEditModal(browser, gene, qualifiersOnly = false) {
    const geneType = document.getElementById('editGeneType');
    const geneStart = document.getElementById('editGeneStart');
    const geneEnd = document.getElementById('editGeneEnd');
    const geneStrand = document.getElementById('editGeneStrand');

    for (const field of [geneType, geneStart, geneEnd, geneStrand]) {
      if (field) field.disabled = qualifiersOnly;
    }
    if (geneType) geneType.value = gene.type || 'gene';
    if (geneStart) geneStart.value = gene.start || '';
    if (geneEnd) geneEnd.value = gene.end || '';
    if (geneStrand) {
      const strand = { '+': 1, '-': -1 }[gene.strand] ?? gene.strand;
      geneStrand.value = strand ?? 1;
    }
    for (const [key, id] of Object.entries(EDIT_GENE_QUALIFIER_FIELDS)) {
      const field = document.getElementById(id);
      const value = gene.qualifiers?.[key];
      if (field) field.value = (qualifiersOnly && Array.isArray(value) ? value[0] : value) ?? '';
    }

    browser.populateAdditionalQualifiers(gene.qualifiers || {});
  }
  static populateAdditionalQualifiers(browser, qualifiers) {
    const qualifiersList = document.getElementById('editGeneQualifiers');
    if (!qualifiersList) return;

    qualifiersList.replaceChildren();
    browser.editQualifierValues = new WeakMap();
    for (const [key, value] of Object.entries(qualifiers)) {
      if (!Object.hasOwn(EDIT_GENE_QUALIFIER_FIELDS, key)) {
        for (const item of Array.isArray(value) ? value : [value]) {
          if (item != null && item !== false) browser.addQualifierRow(key, item);
        }
      }
    }
  }
  static addQualifierRow(browser, key = '', value) {
    const qualifiersList = document.getElementById('editGeneQualifiers');
    if (!qualifiersList) return;

    const qualifierDiv = document.createElement('div');
    qualifierDiv.className = 'qualifier-row';
    qualifierDiv.innerHTML = `
            <div class="qualifier-inputs">
                <input type="text" class="qualifier-key input-full" placeholder="Qualifier name">
                <input type="text" class="qualifier-value input-full" placeholder="Qualifier value">
                <button type="button" class="btn btn-sm btn-danger remove-qualifier-btn" title="Remove qualifier">
                    <i class="fas fa-times"></i>
                </button>
            </div>
        `;

    qualifierDiv.querySelector('.qualifier-key').defaultValue = key;
    const valueInput = qualifierDiv.querySelector('.qualifier-value');
    valueInput.defaultValue = value ?? '';
    if (value !== undefined) browser.editQualifierValues.set(valueInput, { text: valueInput.value, value });

    // Add event listener for remove button
    const removeBtn = qualifierDiv.querySelector('.remove-qualifier-btn');
    removeBtn.addEventListener('click', () => {
      qualifierDiv.remove();
    });

    qualifiersList.appendChild(qualifierDiv);
  }
  static setupEditModalEventListeners(browser) {
    if (!browser.editModalEventHandlers) {
      browser.editModalEventHandlers = {
        addQualifier: browser.handleAddQualifier.bind(browser),
        save: browser.handleSaveGeneEdit.bind(browser),
        close: browser.handleCloseEditModal.bind(browser),
      };
    }

    // Add qualifier button
    const addQualifierBtn = document.getElementById('addQualifierBtn');
    if (addQualifierBtn) {
      addQualifierBtn.removeEventListener('click', browser.editModalEventHandlers.addQualifier);
      addQualifierBtn.addEventListener('click', browser.editModalEventHandlers.addQualifier);
    }

    // Save button
    const saveBtn = document.getElementById('saveGeneEditBtn');
    if (saveBtn) {
      saveBtn.removeEventListener('click', browser.editModalEventHandlers.save);
      saveBtn.addEventListener('click', browser.editModalEventHandlers.save);
    }

    // Modal close buttons
    const modal = document.getElementById('editGeneModal');
    const closeButtons = modal.querySelectorAll('.modal-close');
    closeButtons.forEach(btn => {
      btn.removeEventListener('click', browser.editModalEventHandlers.close);
      btn.addEventListener('click', browser.editModalEventHandlers.close);
    });
  }
  static handleAddQualifier(browser) {
    browser.addQualifierRow();
  }
  static handleCloseEditModal(browser) {
    browser.plasmidAnnotationEdit = null;
    const modal = document.getElementById('editGeneModal');
    if (modal) {
      modal.classList.remove('show');
    }
  }
  static async handleSaveGeneEdit(browser) {
    const pinned = browser.plasmidAnnotationEdit;
    const { gene, operonInfo } = pinned || browser.selectedGene || {};
    if (!gene) {
      console.warn('No gene selected for saving');
      return;
    }

    if (
      pinned &&
      (pinned.chromosome !== browser.currentChromosome ||
        pinned.sequences !== browser.currentSequence ||
        !browser.currentAnnotations?.[pinned.chromosome]?.includes(gene) ||
        pinned.qualifiers !== JSON.stringify(gene.qualifiers))
    ) {
      browser.handleCloseEditModal();
      browser.plasmidView?.refresh(true);
      const message = 'This annotation changed while the editor was open. Reopen it to edit the current version.';
      notify(window.i18nManager?.copy(message) ?? message);
      return;
    }

    const formData = browser.collectEditFormData(gene, Boolean(pinned));
    if (!formData) return;

    browser.updateGeneData(gene, formData);
    browser.handleCloseEditModal();

    try {
      if (!pinned || browser.selectedGene?.gene === gene) {
        browser.populateGeneDetails(gene, pinned ? browser.selectedGene.operonInfo : operonInfo);
      }
      browser.viewManager?.clearAllCache();
      browser.plasmidView?.refresh(true);
      await browser.refreshTrackDisplay();
    } catch (error) {
      console.error('Error refreshing the genome view after updating the annotation:', error);
      const message = 'Annotation updated. The genome view could not refresh.';
      notify(window.i18nManager?.copy(message) ?? message, 'error');
    }

    const name =
      browser.getQualifierValue(gene.qualifiers, 'gene') ||
      browser.getQualifierValue(gene.qualifiers, 'locus_tag') ||
      gene.type;
    browser.uiManager?.updateStatus(
      'Updated annotation for {{gene}}. Export as GenBank to save the changes to a file.',
      {
        values: { gene: name },
      }
    );
  }
  static collectEditFormData(browser, gene, qualifiersOnly = false) {
    try {
      const type = qualifiersOnly ? gene.type : document.getElementById('editGeneType').value || gene.type || 'gene';
      const start = qualifiersOnly ? gene.start : document.getElementById('editGeneStart').valueAsNumber;
      const end = qualifiersOnly ? gene.end : document.getElementById('editGeneEnd').valueAsNumber;
      const strand = qualifiersOnly ? gene.strand : Number(document.getElementById('editGeneStrand').value);

      if (!qualifiersOnly && (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start)) {
        const message = 'Enter positive whole-number positions with start at or before end.';
        notify(window.i18nManager?.copy(message) ?? message);
        return null;
      }

      const qualifierValues = new Map();
      for (const row of document.querySelectorAll('#editGeneQualifiers .qualifier-row')) {
        const key = row.querySelector('.qualifier-key').value.trim();
        const valueInput = row.querySelector('.qualifier-value');
        if (!key || Object.hasOwn(EDIT_GENE_QUALIFIER_FIELDS, key)) continue;
        const previous = browser.editQualifierValues.get(valueInput);
        const value = previous?.text === valueInput.value ? previous.value : valueInput.value.trim() || undefined;
        if (value === undefined) continue;
        if (!qualifierValues.has(key)) qualifierValues.set(key, []);
        qualifierValues.get(key).push(value);
      }

      const qualifiers = Object.fromEntries(
        [...qualifierValues].map(([key, values]) => [key, values.length === 1 ? values[0] : values])
      );
      for (const [key, id] of Object.entries(EDIT_GENE_QUALIFIER_FIELDS)) {
        const field = document.getElementById(id);
        const original = gene.qualifiers?.[key];
        if (qualifiersOnly && Array.isArray(original)) {
          const values = original.slice(1);
          if (field.value.trim()) {
            values.unshift(field.value === String(original[0] ?? '') ? original[0] : field.value);
          }
          if (values.length) qualifiers[key] = values.length === 1 ? values[0] : values;
        } else if (field.value.trim()) {
          qualifiers[key] = field.value === String(original ?? '') ? original : field.value;
        }
      }

      return { type, start, end, strand, qualifiers };
    } catch (error) {
      console.error('Error collecting form data:', error);
      notify('Error collecting form data. Please check your inputs.');
      return null;
    }
  }
  static updateGeneData(browser, gene, formData) {
    Object.assign(gene, formData);
    if (!gene.genbankLocationBounds) return;

    // Keep the GenBank parser's derived fields in sync with the edited qualifiers.
    const { qualifiers } = formData;
    const product = browser.getQualifierValue(qualifiers, 'product');
    gene.name =
      browser.getQualifierValue(qualifiers, 'gene') || browser.getQualifierValue(qualifiers, 'locus_tag') || product;
    gene.product = product;
    gene.note = browser.getQualifierValue(qualifiers, 'note');
  }
  static async refreshTrackDisplay(browser) {
    const chromosome = browser.currentChromosome || document.getElementById('chromosomeSelect')?.value;
    const sequence = browser.currentSequence?.[chromosome];
    if (sequence) {
      browser.sequenceUtils?.clearRenderCache?.();
      await browser.displayGenomeView(chromosome, sequence);
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = GeneEditDialog;
} else {
  window.GeneEditDialog = GeneEditDialog;
}
