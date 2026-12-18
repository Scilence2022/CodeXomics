import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';

const require = createRequire(import.meta.url);
const ADVANCED_SEARCH_MANAGER_PATH = path.join(process.cwd(), 'src/renderer/modules/AdvancedSearchManager.js');
const I18N_MANAGER_PATH = path.join(process.cwd(), 'src/renderer/modules/I18nManager.js');
const ZH_UI_LOCALE_PATH = path.join(process.cwd(), 'src/locales/zh-CN/ui.json');

describe('AdvancedSearchManager protein search', () => {
  let AdvancedSearchManager;

  beforeEach(() => {
    document.body.innerHTML = `
      <select id="chromosomeSelect">
        <option value="chr1" selected>chr1</option>
        <option value="chr2">chr2</option>
      </select>
    `;
    localStorage.clear();
    AdvancedSearchManager = require(ADVANCED_SEARCH_MANAGER_PATH);
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  function createManager(overrides = {}) {
    const genomeBrowser = {
      currentSequence: {
        chr1: 'ATGAAAACGTAA',
        chr2: 'CGTTTTCAT',
      },
      currentAnnotations: {
        chr1: [
          {
            type: 'CDS',
            start: 1,
            end: 12,
            strand: '+',
            name: 'forwardGene',
            qualifiers: {
              gene: 'forwardGene',
              product: 'Forward protein',
            },
          },
        ],
        chr2: [
          {
            type: 'CDS',
            start: 1,
            end: 9,
            strand: '-',
            name: 'reverseGene',
            qualifiers: {
              gene: 'reverseGene',
              product: 'Reverse protein',
            },
          },
        ],
      },
      getQualifierValue(qualifiers, key) {
        const value = qualifiers?.[key];
        return Array.isArray(value) ? value[0] : value;
      },
      updateStatus: vi.fn(),
      ...overrides,
    };

    return new AdvancedSearchManager(genomeBrowser);
  }

  it('respects history storage, limits and completion independently', () => {
    const settings = { historyLimit: 10, enableAutoComplete: true };
    const manager = createManager({ configManager: { getSearchSettings: () => settings } });
    for (let i = 0; i < 15; i++) manager.addToHistory('query' + i, 'gene');
    expect(manager.searchHistory).toHaveLength(10);
    expect(document.querySelectorAll('#recentGeneQueries option')).toHaveLength(10);
    settings.enableAutoComplete = false;
    manager.updateHistoryDisplay();
    expect(document.querySelectorAll('#recentGeneQueries option')).toHaveLength(0);
    settings.saveHistory = false;
    manager.addToHistory('private', 'gene');
    expect(localStorage.getItem('advancedSearchHistory')).not.toContain('private');
  });

  it('keeps fuzzy name matching opt-in and respects exact mode', () => {
    const settings = { enableFuzzySearch: false };
    const manager = createManager({ configManager: { getSearchSettings: () => settings } });
    expect(manager.searchByGene('forwardGxne')).toHaveLength(0);
    settings.enableFuzzySearch = true;
    expect(manager.searchByGene('forwardGxne')).toHaveLength(1);
    document.getElementById('geneSearchExactMatch').checked = true;
    expect(manager.searchByGene('forwardGxne')).toHaveLength(0);
  });

  it('adds a protein search tab to the advanced search modal', () => {
    createManager();

    const proteinTab = document.querySelector('.search-tab[data-tab="protein"]');
    const proteinInput = document.getElementById('proteinSearchInput');

    expect(proteinTab?.textContent).toContain('Protein Search');
    expect(proteinInput?.placeholder).toContain('protein sequence');
  });

  it('finds protein subsequences in translated forward-strand CDS features', () => {
    const manager = createManager();

    const results = manager.searchByProtein('KT');

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      type: 'protein',
      chromosome: 'chr1',
      position: 3,
      end: 9,
      proteinStart: 2,
      proteinEnd: 3,
      matchedProteinSequence: 'KT',
    });
  });

  it('maps reverse-strand protein hits back to the matching genomic interval', () => {
    document.getElementById('chromosomeSelect').value = 'chr2';
    const manager = createManager();

    const results = manager.searchByProtein('KT');

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      type: 'protein',
      chromosome: 'chr2',
      position: 0,
      end: 6,
      strand: '-',
      proteinStart: 2,
      proteinEnd: 3,
    });
  });

  it('normalizes pasted FASTA protein queries before searching stored translations', () => {
    const manager = createManager({
      currentSequence: { chr1: '' },
      currentAnnotations: {
        chr1: [
          {
            type: 'CDS',
            start: 10,
            end: 36,
            strand: '+',
            qualifiers: {
              gene: 'storedGene',
              product: 'Stored translation protein',
              translation: 'MPEPTIDE',
            },
          },
        ],
      },
    });

    const results = manager.searchByProtein('>query\nPEP TIDE');

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      chromosome: 'chr1',
      position: 12,
      end: 33,
      matchedProteinSequence: 'PEPTIDE',
    });
  });

  it('opens as a non-blocking floating tool window and raises itself on show', () => {
    const raiseFloatingWindow = vi.fn();
    window.modalDragManager = { makeDraggable: vi.fn(), raiseFloatingWindow };

    try {
      const manager = createManager();
      const modal = document.getElementById('advancedSearchModal');

      expect(modal?.classList.contains('floating-tool-window')).toBe(true);

      manager.showModal();
      expect(modal?.classList.contains('show')).toBe(true);
      expect(raiseFloatingWindow).toHaveBeenCalledWith(modal);

      // Clicking the modal container itself must not dismiss a floating tool window
      modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(modal?.classList.contains('show')).toBe(true);
    } finally {
      delete window.modalDragManager;
    }
  });

  it('backs every i18n marker with zh-CN translations and switches languages live', () => {
    const I18nManager = require(I18N_MANAGER_PATH);
    const zhUi = JSON.parse(fs.readFileSync(ZH_UI_LOCALE_PATH, 'utf8'));
    const hasTranslation = source => Object.hasOwn(zhUi.messages, String(source).trim().replace(/\s+/g, ' '));

    const i18n = new I18nManager();
    window.i18nManager = i18n;

    try {
      const manager = createManager({
        escapeHtml: value => String(value),
      });
      const modal = document.getElementById('advancedSearchModal');

      for (const element of modal.querySelectorAll('[data-i18n-copy]')) {
        const texts = Array.from(element.childNodes).filter(
          node => node.nodeType === Node.TEXT_NODE && node.textContent.trim()
        );
        expect(
          texts.some(node => hasTranslation(node.textContent)),
          `Missing zh-CN translation for text: ${element.outerHTML}`
        ).toBe(true);
      }

      for (const element of modal.querySelectorAll('[data-i18n-copy-attrs]')) {
        for (const attr of element.getAttribute('data-i18n-copy-attrs').split(' ')) {
          expect(
            hasTranslation(element.getAttribute(attr)),
            `Missing zh-CN translation for ${attr}: ${element.outerHTML}`
          ).toBe(true);
        }
      }

      i18n.commitLanguage('zh-CN', { ui: zhUi }, {});
      expect(modal.querySelector('.modal-header h3')?.textContent).toContain('高级搜索');
      expect(modal.querySelector('.search-tab[data-tab="gene"]')?.textContent).toContain('基因搜索');
      expect(document.getElementById('geneSearchInput')?.placeholder).toBe('输入基因名、位点标签或产物关键词...');

      manager.displayResults([{ type: 'gene', name: 'lacZ', details: 'CDS: beta-gal', position: 0, end: 10 }], 'gene');
      expect(document.querySelector('#geneResultsPreview .search-results-preview-count')?.textContent).toBe(
        '找到 1 条'
      );

      i18n.commitLanguage('en', {}, {});
      expect(modal.querySelector('.modal-header h3')?.textContent).toContain('Advanced Search');
      expect(document.querySelector('#geneResultsPreview .search-results-preview-count')?.textContent).toBe('1 found');
    } finally {
      delete window.i18nManager;
    }
  });
});
