/* global notify */
const EDIT_GENE_QUALIFIER_FIELDS = {
  gene: 'editGeneName',
  product: 'editGeneProduct',
  locus_tag: 'editGeneLocusTag',
  note: 'editGeneNote',
};

class GeneEditDialog {
  // Replaces the Gene Details panel content with the inline annotation editor.
  static editGeneAnnotation(browser, annotation = null) {
    const gene = annotation || browser.selectedGene?.gene;
    if (!gene) {
      console.warn('No gene selected for editing');
      return;
    }

    const panel = document.getElementById('geneDetailsContent');
    const template = document.getElementById('geneEditFormTemplate');
    if (!panel || !template) {
      console.error('Gene Details panel or gene edit form template not found');
      return;
    }

    if (annotation && !browser.currentAnnotations?.[browser.currentChromosome]?.includes(annotation)) {
      browser.plasmidView?.refresh(true);
      return;
    }

    const isSelectedGene = browser.selectedGene?.gene === gene;
    browser.geneDetailsEditSession = {
      gene,
      operonInfo: isSelectedGene ? (browser.selectedGene.operonInfo ?? null) : null,
    };
    browser.plasmidAnnotationEdit = annotation
      ? {
          gene,
          chromosome: browser.currentChromosome,
          sequences: browser.currentSequence,
          qualifiers: JSON.stringify(gene.qualifiers),
        }
      : null;

    panel.replaceChildren(template.content.firstElementChild.cloneNode(true));
    browser.populateEditForm(gene, Boolean(annotation));
    browser.setupEditFormEventListeners();
    window.i18nManager?.updateDOM(panel);
    panel.querySelector('#editGeneName')?.focus();
  }
  static populateEditForm(browser, gene, qualifiersOnly = false) {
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
  static setupEditFormEventListeners(browser) {
    const form = document.querySelector('#geneDetailsContent .gene-details-edit');
    if (!form) return;

    form.querySelector('#addQualifierBtn')?.addEventListener('click', browser.handleAddQualifier.bind(browser));
    form.querySelector('#saveGeneEditBtn')?.addEventListener('click', browser.handleSaveGeneEdit.bind(browser));
    form.querySelector('.gene-edit-cancel-btn')?.addEventListener('click', browser.handleCloseEditForm.bind(browser));
  }
  static handleAddQualifier(browser) {
    browser.addQualifierRow();
  }
  static handleCloseEditForm(browser) {
    const { gene, operonInfo } = browser.geneDetailsEditSession || {};
    browser.geneDetailsEditSession = null;
    browser.plasmidAnnotationEdit = null;
    if (gene) browser.populateGeneDetails(gene, operonInfo);
  }
  static async handleSaveGeneEdit(browser) {
    const session = browser.geneDetailsEditSession;
    const pinned = browser.plasmidAnnotationEdit;
    if (!session) {
      console.warn('No gene is being edited');
      return;
    }
    const { gene, operonInfo } = session;

    if (
      pinned &&
      (pinned.chromosome !== browser.currentChromosome ||
        pinned.sequences !== browser.currentSequence ||
        !browser.currentAnnotations?.[pinned.chromosome]?.includes(gene) ||
        pinned.qualifiers !== JSON.stringify(gene.qualifiers))
    ) {
      browser.handleCloseEditForm();
      browser.plasmidView?.refresh(true);
      const message = 'This annotation changed while the editor was open. Reopen it to edit the current version.';
      notify(window.i18nManager?.copy(message) ?? message);
      return;
    }

    const formData = browser.collectEditFormData(gene, Boolean(pinned));
    if (!formData) return;

    browser.updateGeneData(gene, formData);
    browser.geneDetailsEditSession = null;
    browser.plasmidAnnotationEdit = null;

    try {
      browser.populateGeneDetails(gene, operonInfo);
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
