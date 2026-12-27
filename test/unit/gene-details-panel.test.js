import { describe, it, expect, vi, beforeEach } from 'vitest';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const GeneDetailsPanel = require(path.join(process.cwd(), 'src/renderer/modules/browser/GeneDetailsPanel.js'));

function createMockBrowser() {
  return {
    currentChromosome: 'chr1',
    escapeHtml: value =>
      String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;'),
    enhanceGeneAttributeWithLinks: value => value,
    processUnifiedCitations: value => value,
    generateUnifiedCitationList: () => '',
    getAllQualifierValues: (qualifiers, key) => {
      const val = qualifiers?.[key];
      if (val == null) return [];
      return Array.isArray(val) ? val : [val];
    },
    getQualifierValue: (qualifiers, key) => {
      const val = qualifiers?.[key];
      return Array.isArray(val) ? val[0] : val;
    },
    getAnnotationNoteResearchDate: () => null,
    renderAnnotationNoteBody: value => value,
    setupGeneDetailsTabs: () => GeneDetailsPanel.setupGeneDetailsTabs(),
    addGeneResearchReportButton: vi.fn(async () => {}),
    updateGeneData: vi.fn((gene, formData) => Object.assign(gene, formData)),
    refreshTrackDisplay: vi.fn(async () => {}),
    showNotification: vi.fn(),
    zoomToGene: vi.fn(),
    viewManager: { clearAllCache: vi.fn(), updateCurrentViewSidebarPanel: vi.fn() },
    uiManager: { updateStatus: vi.fn() },
  };
}

describe('GeneDetailsPanel in-place editing', () => {
  let browser;
  let gene;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="geneDetailsSection">
        <div class="section-header">
          <h3>Gene Details</h3>
          <div class="section-header-buttons">
            <button type="button" id="geneDetailsEditBtn" disabled></button>
            <button type="button" id="geneDetailsSaveBtn" disabled></button>
          </div>
        </div>
        <div id="geneDetailsContent"></div>
      </div>`;
    browser = createMockBrowser();
    gene = {
      type: 'CDS',
      start: 100,
      end: 400,
      strand: 1,
      qualifiers: {
        gene: 'lacZ',
        product: 'beta-galactosidase',
        locus_tag: 'b0344',
        note: 'original note',
        old_qualifier: 'remove me',
        db_xref: ['EcoGene:EG10527', 'GeneID:945006'],
      },
    };
  });

  it('enables header Edit, keeps Save disabled until dirty, and saves in-place edits while preserving other-tab qualifiers', async () => {
    GeneDetailsPanel.populateGeneDetails(browser, gene);

    const editBtn = document.getElementById('geneDetailsEditBtn');
    const saveBtn = document.getElementById('geneDetailsSaveBtn');
    expect(editBtn.disabled).toBe(false);
    expect(saveBtn.disabled).toBe(true);
    expect(document.querySelector('#geneDetailsContent .gene-edit-btn')).toBeNull();

    // Enter edit mode
    editBtn.click();
    expect(editBtn.getAttribute('aria-pressed')).toBe('true');
    expect(saveBtn.disabled).toBe(true);

    const nameInput = document.querySelector('#geneDetailsContent .gene-name [data-field="gene"]');
    const noteInput = document.querySelector('#geneDetailsContent [data-field="note"]');
    expect(nameInput.value).toBe('lacZ');
    expect(noteInput.value).toBe('original note');

    // Edit name -> Save activates
    nameInput.value = 'lacZ_edited';
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(saveBtn.disabled).toBe(false);

    // Clear note and remove old_qualifier
    noteInput.value = '';
    noteInput.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-action="remove-qualifier"]').click();

    // Save via header Save button
    saveBtn.click();
    await vi.waitFor(() => {
      expect(browser.updateGeneData).toHaveBeenCalledTimes(1);
    });

    expect(gene.qualifiers.gene).toBe('lacZ_edited');
    expect(gene.qualifiers.note).toBeUndefined();
    expect(gene.qualifiers.old_qualifier).toBeUndefined();
    expect(gene.qualifiers.db_xref).toEqual(['EcoGene:EG10527', 'GeneID:945006']);
    expect(document.querySelector('#geneDetailsContent .gene-name').textContent).toBe('lacZ_edited');
    expect(editBtn.getAttribute('aria-pressed')).toBe('false');
    expect(saveBtn.disabled).toBe(true);
    expect(browser.refreshTrackDisplay).toHaveBeenCalledTimes(1);
  });

  it('keeps compound genbankLocation coordinates read-only during in-place edit', () => {
    gene.genbankLocation = 'join(2..4,AB123.1:500..510)';
    GeneDetailsPanel.populateGeneDetails(browser, gene);

    document.getElementById('geneDetailsEditBtn').click();

    expect(document.querySelector('#geneDetailsContent [data-field="start"]')).toBeNull();
    expect(document.querySelector('#geneDetailsContent [data-field="end"]')).toBeNull();
    expect(document.querySelector('#geneDetailsContent .gene-position').textContent).toBe(
      'join(2..4,AB123.1:500..510)'
    );
  });

  it('renders note qualifier in the dedicated annotation note section instead of General attributes', () => {
    GeneDetailsPanel.populateGeneDetails(browser, gene);

    const generalText = document.querySelector('#geneDetailsContent .gene-attributes')?.textContent || '';
    const noteSection = document.querySelector('#geneDetailsContent .gene-annotation-note-section');
    expect(generalText).not.toContain('original note');
    expect(noteSection).not.toBeNull();
    expect(noteSection.textContent).toContain('original note');
  });

  it('cancels in-place editing on Escape without modifying the gene', () => {
    GeneDetailsPanel.populateGeneDetails(browser, gene);
    const editBtn = document.getElementById('geneDetailsEditBtn');
    const saveBtn = document.getElementById('geneDetailsSaveBtn');

    editBtn.click();
    const nameInput = document.querySelector('#geneDetailsContent [data-field="gene"]');
    nameInput.value = 'unsaved_name';
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(saveBtn.disabled).toBe(false);

    nameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(gene.qualifiers.gene).toBe('lacZ');
    expect(editBtn.getAttribute('aria-pressed')).toBe('false');
    expect(saveBtn.disabled).toBe(true);
    expect(document.querySelector('#geneDetailsContent .gene-name').textContent).toBe('lacZ');
  });
});
