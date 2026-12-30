/**
 * AdvancedSearchManager - Handles advanced search functionality with multiple search modes
 */
class AdvancedSearchManager {
  constructor(genomeBrowser) {
    this.genomeBrowser = genomeBrowser;
    this.modal = null;
    this.activeTab = 'gene';
    this.searchResults = [];
    this.searchHistory = [];

    this.resizableInitialized = false;

    // IUPAC nucleotide codes for motif search
    this.iupacCodes = {
      A: 'A',
      C: 'C',
      G: 'G',
      T: 'T',
      R: '[AG]',
      Y: '[CT]',
      S: '[GC]',
      W: '[AT]',
      K: '[GT]',
      M: '[AC]',
      B: '[CGT]',
      D: '[AGT]',
      H: '[ACT]',
      V: '[ACG]',
      N: '[ACGT]',
    };

    // Common motif presets
    this.motifPresets = [
      { name: 'TATA Box', pattern: 'TATAAA' },
      { name: 'Kozak', pattern: 'GCCGCCACCATGG' },
      { name: 'Shine-Dalgarno', pattern: 'AGGAGG' },
      { name: 'Promoter -10', pattern: 'TATAAT' },
      { name: 'Promoter -35', pattern: 'TTGACA' },
    ];

    this.initializeModal();
    this.initializeKeyboardShortcuts();
    this.loadSearchHistory();
  }

  /**
   * Translate a UI copy string via I18nManager with English interpolation fallback
   */
  tCopy(source, values = {}) {
    if (typeof window !== 'undefined' && window.i18nManager?.copy) {
      return window.i18nManager.copy(source, values);
    }
    return String(source).replace(/\{\{(\w+)\}\}/g, (match, name) => String(values[name] ?? match));
  }

  /**
   * Bind a live-translatable interpolated message to an element
   */
  bindCopyMessage(element, source, values = {}) {
    if (!element) return;
    if (typeof window !== 'undefined' && window.i18nManager?.bindMessage) {
      window.i18nManager.bindMessage(element, source, values);
    } else {
      element.textContent = this.tCopy(source, values);
    }
  }

  /**
   * Initialize the advanced search modal
   */
  initializeModal() {
    // Check if modal already exists
    if (document.getElementById('advancedSearchModal')) {
      this.modal = document.getElementById('advancedSearchModal');
      this.attachEventListeners();
      window.i18nManager?.updateDOM?.(this.modal);
      return;
    }

    // Create modal HTML
    const modalHtml = this.createModalHtml();
    document.body.insertAdjacentHTML('beforeend', modalHtml);

    this.modal = document.getElementById('advancedSearchModal');
    this.attachEventListeners();
    window.i18nManager?.updateDOM?.(this.modal);

    // Make modal draggable using ModalDragManager
    if (window.modalDragManager) {
      window.modalDragManager.makeDraggable('#advancedSearchModal');
    } else if (typeof ModalDragManager !== 'undefined') {
      // Fallback: create new instance if global not available
      setTimeout(() => {
        if (window.modalDragManager) {
          window.modalDragManager.makeDraggable('#advancedSearchModal');
        }
      }, 200);
    }
  }

  _el(id) {
    return this.modal?.ownerDocument?.getElementById(id) || document.getElementById(id);
  }

  /**
   * Create the modal HTML structure
   */
  createModalHtml() {
    return `
        <div id="advancedSearchModal" class="modal floating-tool-window">
            <div class="modal-content large resizable" data-min-width="560" data-min-height="500" data-max-width="1600">
                <div class="modal-header">
                    <h3 data-i18n-copy><i class="fas fa-binoculars" aria-hidden="true"></i> Advanced Search</h3>
                    <div class="modal-controls">
                        <span class="keyboard-shortcut-hint">
                            <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>
                        </span>
                        <button class="modal-close" aria-label="Close" data-i18n-copy-attrs="aria-label" data-search-action="close">&times;</button>
                    </div>
                </div>
                <div class="modal-body">
                    <!-- Search Type Tabs -->
                    <div class="search-tabs">
                        <button class="search-tab active" data-tab="gene" data-i18n-copy>
                            <i class="fas fa-dna"></i> Gene Search
                        </button>
                        <button class="search-tab" data-tab="sequence" data-i18n-copy>
                            <i class="fas fa-align-left"></i> Sequence Search
                        </button>
                        <button class="search-tab" data-tab="protein" data-i18n-copy>
                            <i class="fas fa-flask"></i> Protein Search
                        </button>
                        <button class="search-tab" data-tab="motif" data-i18n-copy>
                            <i class="fas fa-puzzle-piece"></i> Motif Search
                        </button>
                        <button class="search-tab" data-tab="regex" data-i18n-copy>
                            <i class="fas fa-asterisk"></i> Regex Search
                        </button>
                    </div>
                    
                    <!-- Gene Search Tab -->
                    <div class="search-tab-content active" data-tab="gene">
                        <div class="search-main-input">
                            <input type="text" id="geneSearchInput" autocomplete="off" list="recentGeneQueries" placeholder="Enter gene name, locus tag, or product keyword..." data-i18n-copy-attrs="placeholder">
                            <button class="btn btn-primary btn-search" data-i18n-copy data-search-action="search" data-search-type="gene">
                                <i class="fas fa-search"></i> Search
                            </button>
                        </div>
                        
                        <div class="search-options">
                            <div class="search-options-header">
                                <h4 data-i18n-copy><i class="fas fa-sliders-h"></i> Search Options</h4>
                                <i class="fas fa-chevron-down"></i>
                            </div>
                            <div class="search-options-grid">
                                <div class="search-option">
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="geneSearchCaseSensitive">
                                        Case sensitive
                                    </label>
                                </div>
                                <div class="search-option">
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="geneSearchExactMatch">
                                        Exact match only
                                    </label>
                                </div>
                                <div class="search-option">
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="geneSearchProduct" checked>
                                        Search in product descriptions
                                    </label>
                                </div>
                                <div class="search-scope-select">
                                    <label for="geneSearchScope" data-i18n-copy>Scope:</label>
                                    <select id="geneSearchScope">
                                        <option value="current" data-i18n-copy>Current chromosome</option>
                                        <option value="all" data-i18n-copy>All chromosomes</option>
                                    </select>
                                </div>
                            </div>
                        </div>
                        
                        <!-- Results Preview -->
                        <div class="search-results-preview" id="geneResultsPreview">
                            <div class="search-results-preview-empty">
                                <i class="fas fa-dna"></i>
                                <p data-i18n-copy>Enter a search term to find genes</p>
                            </div>
                        </div>
                        
                        <!-- Search History -->
                        <div class="search-history">
                            <div class="search-history-header">
                                <h4 data-i18n-copy><i class="fas fa-history"></i> Recent Searches</h4>
                                <button class="btn-clear-history" data-i18n-copy data-search-action="clear-history">Clear</button>
                            </div>
                            <div class="search-history-list" id="geneSearchHistory">
                                <div class="search-history-empty" data-i18n-copy>No recent searches</div>
                            </div>
                        </div>
                    </div>
                    
                    <!-- Sequence Search Tab -->
                    <div class="search-tab-content" data-tab="sequence">
                        <div class="search-main-input">
                            <input type="text" id="sequenceSearchInput" placeholder="Enter DNA sequence (e.g., ATGATG)..." data-i18n-copy-attrs="placeholder">
                            <button class="btn btn-primary btn-search" data-i18n-copy data-search-action="search" data-search-type="sequence">
                                <i class="fas fa-search"></i> Search
                            </button>
                        </div>
                        
                        <div class="search-options">
                            <div class="search-options-header">
                                <h4 data-i18n-copy><i class="fas fa-sliders-h"></i> Search Options</h4>
                            </div>
                            <div class="search-options-grid">
                                <div class="search-option">
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="seqSearchCaseSensitive">
                                        Case sensitive
                                    </label>
                                </div>
                                <div class="search-option">
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="seqSearchReverseComplement" checked>
                                        Include reverse complement
                                    </label>
                                </div>
                                <div class="search-option">
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="seqSearchHighlight" checked>
                                        Highlight matches in view
                                    </label>
                                </div>
                                <div class="search-scope-select">
                                    <label for="seqSearchScope" data-i18n-copy>Scope:</label>
                                    <select id="seqSearchScope">
                                        <option value="current" data-i18n-copy>Current chromosome</option>
                                        <option value="all" data-i18n-copy>All chromosomes</option>
                                    </select>
                                </div>
                            </div>
                        </div>
                        
                        <div class="search-results-preview" id="sequenceResultsPreview">
                            <div class="search-results-preview-empty">
                                <i class="fas fa-align-left"></i>
                                <p data-i18n-copy>Enter a DNA sequence to search</p>
                            </div>
                        </div>
                        
                        <div class="search-history">
                            <div class="search-history-header">
                                <h4 data-i18n-copy><i class="fas fa-history"></i> Recent Searches</h4>
                            </div>
                            <div class="search-history-list" id="sequenceSearchHistory">
                                <div class="search-history-empty" data-i18n-copy>No recent searches</div>
                            </div>
                        </div>
                    </div>

                    <!-- Protein Search Tab -->
                    <div class="search-tab-content" data-tab="protein">
                        <div class="search-main-input">
                            <input type="text" id="proteinSearchInput" placeholder="Enter protein sequence (e.g., MKTAYIAKQRQISFVKSHFSRQ)..." data-i18n-copy-attrs="placeholder">
                            <button class="btn btn-primary btn-search" data-i18n-copy data-search-action="search" data-search-type="protein">
                                <i class="fas fa-search"></i> Search
                            </button>
                        </div>

                        <div class="search-options">
                            <div class="search-options-header">
                                <h4 data-i18n-copy><i class="fas fa-sliders-h"></i> Search Options</h4>
                            </div>
                            <div class="search-options-grid">
                                <div class="search-option">
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="proteinSearchCaseSensitive">
                                        Case sensitive
                                    </label>
                                </div>
                                <div class="search-option">
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="proteinSearchHighlight" checked>
                                        Highlight coding region
                                    </label>
                                </div>
                                <div class="search-scope-select">
                                    <label for="proteinSearchScope" data-i18n-copy>Scope:</label>
                                    <select id="proteinSearchScope">
                                        <option value="current" data-i18n-copy>Current chromosome</option>
                                        <option value="all" data-i18n-copy>All chromosomes</option>
                                    </select>
                                </div>
                            </div>
                        </div>

                        <div class="search-results-preview" id="proteinResultsPreview">
                            <div class="search-results-preview-empty">
                                <i class="fas fa-flask"></i>
                                <p data-i18n-copy>Enter a protein sequence to search translated CDS features</p>
                            </div>
                        </div>

                        <div class="search-history">
                            <div class="search-history-header">
                                <h4 data-i18n-copy><i class="fas fa-history"></i> Recent Searches</h4>
                            </div>
                            <div class="search-history-list" id="proteinSearchHistory">
                                <div class="search-history-empty" data-i18n-copy>No recent searches</div>
                            </div>
                        </div>
                    </div>
                    
                    <!-- Motif Search Tab -->
                    <div class="search-tab-content" data-tab="motif">
                        <div class="search-main-input">
                            <input type="text" id="motifSearchInput" placeholder="Enter motif using IUPAC codes (e.g., TATAWW for TATA box)..." data-i18n-copy-attrs="placeholder">
                            <button class="btn btn-primary btn-search" data-i18n-copy data-search-action="search" data-search-type="motif">
                                <i class="fas fa-search"></i> Search
                            </button>
                        </div>
                        
                        <div class="motif-options">
                            <span style="font-size: 12px; color: var(--text-secondary); margin-right: 8px;" data-i18n-copy>Quick presets:</span>
                            ${this.motifPresets
                              .map(
                                preset => `
                                <button class="motif-preset" data-pattern="${preset.pattern}" title="${preset.pattern}" data-i18n-copy>
                                    ${preset.name}
                                </button>
                            `
                              )
                              .join('')}
                        </div>
                        
                        <div class="search-options">
                            <div class="search-options-header">
                                <h4 data-i18n-copy><i class="fas fa-sliders-h"></i> Search Options</h4>
                            </div>
                            <div class="search-options-grid">
                                <div class="search-option">
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="motifSearchReverseComplement" checked>
                                        Include reverse complement
                                    </label>
                                </div>
                                <div class="search-option">
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="motifSearchHighlight" checked>
                                        Highlight matches
                                    </label>
                                </div>
                            </div>
                        </div>
                        
                        <div class="search-results-preview" id="motifResultsPreview">
                            <div class="search-results-preview-empty">
                                <i class="fas fa-puzzle-piece"></i>
                                <p data-i18n-copy>Enter a motif pattern to search</p>
                            </div>
                        </div>
                    </div>
                    
                    <!-- Regex Search Tab -->
                    <div class="search-tab-content" data-tab="regex">
                        <div class="search-main-input">
                            <input type="text" id="regexSearchInput" placeholder="Enter regular expression pattern..." data-i18n-copy-attrs="placeholder">
                            <button class="btn btn-primary btn-search" data-i18n-copy data-search-action="search" data-search-type="regex">
                                <i class="fas fa-search"></i> Search
                            </button>
                        </div>
                        
                        <div class="regex-help">
                            <h5 data-i18n-copy><i class="fas fa-info-circle"></i> Regex Quick Reference</h5>
                            <div class="regex-examples">
                                <div class="regex-example" data-i18n-copy><code>ATG.*TAA</code> Start to stop codon</div>
                                <div class="regex-example" data-i18n-copy><code>[AT]{6,}</code> AT-rich region (6+ bp)</div>
                                <div class="regex-example" data-i18n-copy><code>GC{3,5}</code> G followed by 3-5 Cs</div>
                                <div class="regex-example" data-i18n-copy><code>(CAG){10,}</code> CAG repeat expansion</div>
                            </div>
                        </div>
                        
                        <div class="search-options">
                            <div class="search-options-header">
                                <h4 data-i18n-copy><i class="fas fa-sliders-h"></i> Search Options</h4>
                            </div>
                            <div class="search-options-grid">
                                <div class="search-option">
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="regexSearchCaseInsensitive" checked>
                                        Case insensitive
                                    </label>
                                </div>
                                <div class="search-option">
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="regexSearchHighlight" checked>
                                        Highlight matches
                                    </label>
                                </div>
                            </div>
                        </div>
                        
                        <div class="search-results-preview" id="regexResultsPreview">
                            <div class="search-results-preview-empty">
                                <i class="fas fa-asterisk"></i>
                                <p data-i18n-copy>Enter a regex pattern to search</p>
                            </div>
                        </div>
                    </div>
                    
                    <!-- Loading State -->
                    <div class="search-loading" id="searchLoading">
                        <div class="spinner"></div>
                        <span data-i18n-copy>Searching...</span>
                    </div>
                </div>
                <div class="resize-handle resize-handle-n"></div>
                <div class="resize-handle resize-handle-s"></div>
                <div class="resize-handle resize-handle-e"></div>
                <div class="resize-handle resize-handle-w"></div>
                <div class="resize-handle resize-handle-ne"></div>
                <div class="resize-handle resize-handle-nw"></div>
                <div class="resize-handle resize-handle-se"></div>
                <div class="resize-handle resize-handle-sw"></div>
            </div>
        </div>
        `;
  }

  /**
   * Attach event listeners to modal elements
   */
  attachEventListeners() {
    // Tab switching
    this.modal.querySelectorAll('.search-tab').forEach(tab => {
      tab.addEventListener('click', e => {
        this.switchTab(e.target.closest('.search-tab').dataset.tab);
      });
    });

    // Enter key to search
    this.modal.querySelectorAll('input[type="text"]').forEach(input => {
      input.addEventListener('keypress', e => {
        if (e.key === 'Enter') {
          this.performSearch(this.activeTab);
        }
      });
    });

    // Delegated actions (work in both main document and Workspace Document windows)
    this.modal.addEventListener('click', e => {
      const actionBtn = e.target.closest('[data-search-action]');
      if (!actionBtn) return;
      const action = actionBtn.dataset.searchAction;
      if (action === 'close') this.hideModal();
      else if (action === 'clear-history') this.clearHistory();
      else if (action === 'search' && actionBtn.dataset.searchType) {
        this.performSearch(actionBtn.dataset.searchType);
      }
    });

    // Motif preset buttons
    this.modal.querySelectorAll('.motif-preset').forEach(btn => {
      btn.addEventListener('click', e => {
        const pattern = e.target.dataset.pattern;
        const motifInput = this._el('motifSearchInput');
        if (motifInput) motifInput.value = pattern;
        this.performSearch('motif');
      });
    });

    // Close on Escape key
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && this.modal.classList.contains('show')) {
        this.hideModal();
      }
    });
  }

  /**
   * Initialize keyboard shortcuts
   */
  initializeKeyboardShortcuts() {
    document.addEventListener('keydown', e => {
      // Ctrl+Shift+F to open advanced search
      if (e.ctrlKey && e.shiftKey && e.key === 'F') {
        e.preventDefault();
        this.showModal();
      }
      // Ctrl+F to focus quick search (if not in modal)
      if (e.ctrlKey && !e.shiftKey && e.key === 'f' && !this.modal.classList.contains('show')) {
        e.preventDefault();
        const quickSearch = document.getElementById('searchInput');
        if (quickSearch) {
          quickSearch.focus();
          quickSearch.select();
        }
      }
    });
  }

  /**
   * Switch between search tabs
   */
  switchTab(tabName) {
    this.activeTab = tabName;

    // Update tab buttons
    this.modal.querySelectorAll('.search-tab').forEach(tab => {
      tab.classList.toggle('active', tab.dataset.tab === tabName);
    });

    // Update tab content panels
    this.modal.querySelectorAll('.search-tab-content').forEach(content => {
      content.classList.toggle('active', content.dataset.tab === tabName);
    });

    // Focus the input for the active tab
    const inputId = `${tabName}SearchInput`;
    const input = this._el(inputId);
    if (input) {
      setTimeout(() => input.focus(), 100);
    }
  }

  /**
   * Show the advanced search modal
   */
  showModal() {
    this.modal.classList.add('show');
    const hosted = Boolean(window.openWorkspacePanel?.(this.modal, 'advanced-search'));
    if (!hosted) {
      window.modalDragManager?.raiseFloatingWindow?.(this.modal);
      this.initializeResizable();
    }
    window.i18nManager?.updateDOM?.(this.modal);
    this.updateHistoryDisplay();

    // Focus the current tab's input
    const inputId = `${this.activeTab}SearchInput`;
    const input = this._el(inputId);
    if (input) {
      setTimeout(() => {
        input.focus();
        input.select();
      }, 100);
    }
  }

  /**
   * Hide the advanced search modal
   */
  hideModal() {
    this.modal.classList.remove('show');
    window.closeWorkspacePanel?.(this.modal);
  }

  /**
   * Make the modal resizable via ResizableModalManager.
   * Runs on first show, not at construction: the modal is display: none until
   * shown, and its CSS width is a percentage, so an earlier call would measure
   * the hidden element and pin a viewport-relative width as the initial size.
   */
  initializeResizable() {
    if (this.resizableInitialized) return;
    if (!window.resizableModalManager) {
      // Manager not loaded yet; retry on the next showModal()
      return;
    }

    try {
      window.resizableModalManager.makeResizable('#advancedSearchModal');
      this.resizableInitialized = true;
    } catch (error) {
      console.error('AdvancedSearchManager: Error initializing resizable modal:', error);
    }
  }

  invalidateResults() {
    this.searchRequest = null;
    if (!this.searchResults.length) return;
    this.searchResults = [];
    for (const type of ['gene', 'sequence', 'protein', 'motif', 'regex']) {
      this._el(type + 'ResultsPreview')?.replaceChildren();
    }
  }

  /**
   * Perform search based on active tab
   */
  performSearch(searchType) {
    const inputId = `${searchType}SearchInput`;
    const input = this._el(inputId);
    if (!input || !input.value.trim()) return;

    const query = input.value.trim();

    // Show loading state
    this.showLoading(true);

    // Add to history
    this.addToHistory(query, searchType);

    const request = this.searchRequest = {};
    const vm = this.genomeBrowser.viewManager;
    const view = vm?.activeViewId;
    const revision = vm?.searchRevision?.();
    setTimeout(() => {
      if (request !== this.searchRequest || view !== vm?.activeViewId || revision !== vm?.searchRevision?.()) {
        if (!this.searchRequest || request === this.searchRequest) this.showLoading(false);
        return;
      }
      let results = [];

      switch (searchType) {
        case 'gene':
          results = this.searchByGene(query);
          break;
        case 'sequence':
          results = this.searchBySequence(query);
          break;
        case 'protein':
          results = this.searchByProtein(query);
          break;
        case 'motif':
          results = this.searchByMotif(query);
          break;
        case 'regex':
          results = this.searchByRegex(query);
          break;
      }

      this.searchResults = results;
      this.showLoading(false);
      this.displayResults(results, searchType);
      this.genomeBrowser.activityLog?.record('searchRun', 'success', { action: 'advanced', total: results.length });

      // Also populate NavigationManager results for sidebar display
      if (results.length > 0 && this.genomeBrowser.navigationManager) {
        this.genomeBrowser.navigationManager.searchResults = results;
        this.genomeBrowser.navigationManager.populateSearchResults(results, query);
      }
    }, 100);
  }

  /**
   * Search by gene name, locus tag, or product
   */
  static oneEditApart(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    return a.slice(i + Number(a.length >= b.length)) === b.slice(i + Number(b.length >= a.length));
  }

  searchByGene(query) {
    const results = [];
    const currentChr = document.getElementById('chromosomeSelect')?.value;
    const annotations = this.genomeBrowser.currentAnnotations;

    if (!annotations) return results;

    const caseSensitive = this._el('geneSearchCaseSensitive')?.checked || false;
    const fuzzy = query.length >= 4 && this.genomeBrowser.configManager?.getSearchSettings?.()?.enableFuzzySearch;
    const exactMatch = this._el('geneSearchExactMatch')?.checked || false;
    const searchProduct = this._el('geneSearchProduct')?.checked !== false;
    const scope = this._el('geneSearchScope')?.value || 'current';

    const searchTerm = caseSensitive ? query : query.toUpperCase();
    const chromosomes = scope === 'all' ? Object.keys(annotations) : [currentChr];

    chromosomes.forEach(chr => {
      if (!annotations[chr]) return;

      annotations[chr].forEach(annotation => {
        if (!annotation.qualifiers) return;

        const geneName = this.genomeBrowser.getQualifierValue(annotation.qualifiers, 'gene') || '';
        const locusTag = this.genomeBrowser.getQualifierValue(annotation.qualifiers, 'locus_tag') || '';
        const product = searchProduct
          ? this.genomeBrowser.getQualifierValue(annotation.qualifiers, 'product') || ''
          : '';

        const searchFields = [geneName, locusTag, product].join(' ');
        const fieldToSearch = caseSensitive ? searchFields : searchFields.toUpperCase();

        let isMatch = false;
        if (exactMatch) {
          isMatch = fieldToSearch.split(/\s+/).some(word => word === searchTerm);
        } else {
          isMatch =
            fieldToSearch.includes(searchTerm) ||
            (fuzzy &&
              [geneName, locusTag].some(value =>
                AdvancedSearchManager.oneEditApart(searchTerm, caseSensitive ? value : value.toUpperCase())
              ));
        }

        if (isMatch) {
          results.push({
            type: 'gene',
            position: annotation.start,
            end: annotation.end,
            name: geneName || locusTag || annotation.type,
            details: `${annotation.type}: ${product || this.tCopy('No description')}`,
            chromosome: chr,
            annotation: annotation,
          });
        }
      });
    });

    return results.sort((a, b) => a.position - b.position);
  }

  /**
   * Search by DNA sequence
   */
  searchBySequence(query) {
    const results = [];
    const currentChr = document.getElementById('chromosomeSelect')?.value;
    const sequences = this.genomeBrowser.currentSequence;

    if (!sequences || !currentChr) return results;

    const caseSensitive = this._el('seqSearchCaseSensitive')?.checked || false;
    const includeRC = this._el('seqSearchReverseComplement')?.checked !== false;
    const scope = this._el('seqSearchScope')?.value || 'current';

    const chromosomes = scope === 'all' ? Object.keys(sequences) : [currentChr];
    const searchTerm = caseSensitive ? query : query.toUpperCase();

    chromosomes.forEach(chr => {
      const sequence = sequences[chr];
      if (!sequence) return;

      const seqToSearch = caseSensitive ? sequence : sequence.toUpperCase();

      // Forward strand
      let index = seqToSearch.indexOf(searchTerm);
      while (index !== -1 && results.length < 1000) {
        results.push({
          type: 'sequence',
          position: index,
          end: index + searchTerm.length,
          name: this.tCopy('Sequence match'),
          details: this.tCopy('Forward strand at position {{position}}', { position: index + 1 }),
          chromosome: chr,
          strand: '+',
        });
        index = seqToSearch.indexOf(searchTerm, index + 1);
      }

      // Reverse complement
      if (includeRC && query.match(/^[ATGCN]+$/i)) {
        const rc = this.getReverseComplement(searchTerm);
        let rcIndex = seqToSearch.indexOf(rc);
        while (rcIndex !== -1 && results.length < 1000) {
          results.push({
            type: 'sequence',
            position: rcIndex,
            end: rcIndex + rc.length,
            name: this.tCopy('Reverse complement'),
            details: this.tCopy('Reverse strand at position {{position}}', { position: rcIndex + 1 }),
            chromosome: chr,
            strand: '-',
          });
          rcIndex = seqToSearch.indexOf(rc, rcIndex + 1);
        }
      }
    });

    return results.sort((a, b) => a.position - b.position);
  }

  /**
   * Search translated CDS protein sequences and map peptide hits to genomic coordinates
   */
  searchByProtein(query, options = {}) {
    const results = [];
    const currentChr = document.getElementById('chromosomeSelect')?.value;
    const sequences = this.genomeBrowser.currentSequence || {};
    const annotations = this.genomeBrowser.currentAnnotations;

    if (!annotations || !currentChr) return results;

    const normalizedQuery = this.normalizeProteinSequence(query);
    if (!normalizedQuery) {
      this.genomeBrowser.updateStatus?.(this.tCopy('Enter a valid protein sequence to search'));
      return results;
    }

    const caseSensitive =
      options.caseSensitive ?? this._el('proteinSearchCaseSensitive')?.checked ?? false;
    const scope = options.scope ?? this._el('proteinSearchScope')?.value ?? 'current';
    const searchTerm = caseSensitive ? normalizedQuery : normalizedQuery.toUpperCase();
    const chromosomes = scope === 'all' ? Object.keys(annotations) : [currentChr];
    const processedFeatures = new Set();
    const maxResults = options.maxResults ?? 1000;

    for (const chr of chromosomes) {
      const features = annotations[chr] || [];
      const chromosomeSequence = sequences[chr] || '';

      for (const feature of features) {
        if (results.length >= maxResults) break;
        if (!this.isProteinSearchFeature(feature)) continue;

        const featureId = `${chr}_${feature.start}_${feature.end}_${feature.strand || '+'}`;
        if (processedFeatures.has(featureId)) continue;
        processedFeatures.add(featureId);

        const proteinSequences = this.getProteinSequencesForFeature(chromosomeSequence, feature);
        if (proteinSequences.length === 0) continue;

        for (const proteinCandidate of proteinSequences) {
          if (results.length >= maxResults) break;

          const proteinSequence = proteinCandidate.sequence;
          const proteinToSearch = caseSensitive ? proteinSequence : proteinSequence.toUpperCase();
          let index = proteinToSearch.indexOf(searchTerm);

          while (index !== -1 && results.length < maxResults) {
            const genomicRange = this.mapProteinHitToGenomicRange(feature, index, searchTerm.length);
            if (genomicRange) {
              const geneName =
                this.getFeatureQualifier(feature, 'gene') || this.getFeatureQualifier(feature, 'locus_tag');
              const product =
                this.getFeatureQualifier(feature, 'product') || feature.product || this.tCopy('Translated CDS');
              const label = geneName || feature.name || feature.id || product;
              const proteinStart = index + 1;
              const proteinEnd = index + searchTerm.length;
              const matchedProteinSequence = proteinSequence.substring(index, index + searchTerm.length);

              results.push({
                type: 'protein',
                position: genomicRange.start,
                end: genomicRange.end,
                name: this.tCopy('{{name}} protein match', { name: label }),
                details: this.tCopy('{{product}}; aa {{start}}-{{end}} ({{sequence}}) on {{strand}} strand', {
                  product,
                  start: proteinStart,
                  end: proteinEnd,
                  sequence: matchedProteinSequence,
                  strand: feature.strand || '+',
                }),
                chromosome: chr,
                strand: feature.strand || '+',
                annotation: feature,
                proteinStart,
                proteinEnd,
                matchedProteinSequence,
                proteinSequence,
                proteinSource: proteinCandidate.source,
              });
            }

            index = proteinToSearch.indexOf(searchTerm, index + 1);
          }
        }
      }
    }

    return results.sort((a, b) => {
      const chrCompare = String(a.chromosome || '').localeCompare(String(b.chromosome || ''));
      return chrCompare || a.position - b.position;
    });
  }

  /**
   * Normalize pasted protein text, including FASTA records, into a searchable sequence
   */
  normalizeProteinSequence(sequence) {
    return String(sequence || '')
      .split(/\r?\n/)
      .filter(line => !line.trim().startsWith('>'))
      .join('')
      .replace(/[^A-Za-z*]/g, '');
  }

  /**
   * Return true when a feature can provide a protein sequence
   */
  isProteinSearchFeature(feature) {
    if (!feature) return false;
    return feature.type === 'CDS' || !!this.getFeatureQualifier(feature, 'translation');
  }

  /**
   * Get searchable protein sequence candidates for a CDS feature
   */
  getProteinSequencesForFeature(chromosomeSequence, feature) {
    const candidates = [];
    const addCandidate = (sequence, source) => {
      const normalizedSequence = this.normalizeProteinSequence(sequence).replace(/\*+$/, '');
      const normalizedKey = normalizedSequence.toUpperCase();
      if (!normalizedSequence || candidates.some(candidate => candidate.sequence.toUpperCase() === normalizedKey)) {
        return;
      }
      candidates.push({ sequence: normalizedSequence, source });
    };

    if (chromosomeSequence && Number.isFinite(Number(feature.start)) && Number.isFinite(Number(feature.end))) {
      try {
        const cdsSequence = this.extractFeatureSequence(chromosomeSequence, feature);
        addCandidate(this.translateDNA(cdsSequence, feature), 'computed');
      } catch (error) {
        console.warn('Could not translate CDS for protein search:', error);
      }
    }

    addCandidate(this.getFeatureQualifier(feature, 'translation') || '', 'qualifier');

    return candidates;
  }

  /**
   * Extract feature DNA in coding orientation
   */
  extractFeatureSequence(sequence, feature) {
    const start = Math.max(0, feature.start - 1);
    const end = Math.min(sequence.length, feature.end);
    let featureSequence = sequence.substring(start, end);

    if (this.isReverseStrand(feature.strand)) {
      featureSequence = this.getReverseComplement(featureSequence);
    }

    return featureSequence;
  }

  /**
   * Translate DNA using the app's unified translator when available
   */
  translateDNA(sequence, feature = null) {
    const node = typeof module !== 'undefined' && module.exports;
    const codes = node ? require('./GeneticCodes') : window.GeneticCodes;
    const translator = node ? require('./UnifiedDNATranslation') : window.UnifiedDNATranslation;
    const codonStartValue = feature?.qualifiers?.codon_start;
    const codonStart = Number(Array.isArray(codonStartValue) ? codonStartValue[0] : codonStartValue) || 1;
    const result = translator.translateDNA({
      sequence,
      // Hits are mapped back to the genome from the feature start, so the frame stays fixed.
      frame: 0,
      strand: 1,
      // The CDS's own /transl_table; a table the app does not carry falls back to the standard code
      // here because the annotated /translation is searched as well.
      geneticCode: (codes.forFeature(feature) || codes.resolve(1)).id,
      includeStops: false,
      cds: codonStart === 1,
      validateInput: true,
    });

    return result.success ? result.protein : '';
  }

  /**
   * Convert amino-acid hit coordinates back to a genomic nucleotide interval
   */
  mapProteinHitToGenomicRange(feature, proteinStartIndex, proteinLength) {
    const featureStart = Number(feature.start);
    const featureEnd = Number(feature.end);

    if (!Number.isFinite(featureStart) || !Number.isFinite(featureEnd) || proteinLength <= 0) {
      return null;
    }

    const aaStart = proteinStartIndex;
    const aaEnd = proteinStartIndex + proteinLength;
    let range;

    if (this.isReverseStrand(feature.strand)) {
      range = {
        start: Math.max(featureStart - 1, featureEnd - aaEnd * 3),
        end: Math.min(featureEnd, featureEnd - aaStart * 3),
      };
    } else {
      const codingStart = featureStart - 1;
      range = {
        start: Math.max(codingStart, codingStart + aaStart * 3),
        end: Math.min(featureEnd, codingStart + aaEnd * 3),
      };
    }

    if (range.start >= range.end) {
      return { start: featureStart - 1, end: featureEnd };
    }

    return range;
  }

  /**
   * Determine whether a feature strand is reverse-oriented
   */
  isReverseStrand(strand) {
    return strand === '-' || strand === -1 || strand === '-1';
  }

  /**
   * Safely read a feature qualifier value
   */
  getFeatureQualifier(feature, key) {
    if (this.genomeBrowser.getQualifierValue) {
      return this.genomeBrowser.getQualifierValue(feature.qualifiers, key) || '';
    }

    const value = feature.qualifiers?.[key];
    if (Array.isArray(value)) {
      return value[0] || '';
    }

    return value || '';
  }

  /**
   * Search by motif pattern (IUPAC codes)
   */
  searchByMotif(query) {
    // Convert IUPAC to regex
    let regexPattern = '';
    for (const char of query.toUpperCase()) {
      regexPattern += this.iupacCodes[char] || char;
    }

    return this.searchByRegex(regexPattern);
  }

  /**
   * Search by regular expression
   */
  searchByRegex(pattern) {
    const results = [];
    const currentChr = document.getElementById('chromosomeSelect')?.value;
    const sequences = this.genomeBrowser.currentSequence;

    if (!sequences || !currentChr) return results;

    const caseInsensitive = this._el('regexSearchCaseInsensitive')?.checked !== false;
    const flags = caseInsensitive ? 'gi' : 'g';

    try {
      const regex = new RegExp(pattern, flags);
      const sequence = sequences[currentChr];

      if (!sequence) return results;

      let match;
      while ((match = regex.exec(sequence)) !== null && results.length < 1000) {
        results.push({
          type: 'regex',
          position: match.index,
          end: match.index + match[0].length,
          name: this.tCopy('Pattern match'),
          details: this.tCopy('"{{match}}" at position {{position}}', {
            match: match[0],
            position: match.index + 1,
          }),
          chromosome: currentChr,
          matchedText: match[0],
        });

        // Prevent infinite loop for zero-length matches
        if (match[0].length === 0) regex.lastIndex++;
      }
    } catch (e) {
      console.error('Invalid regex pattern:', e);
      this.genomeBrowser.updateStatus(this.tCopy('Invalid regex pattern: {{message}}', { message: e.message }));
    }

    return results.sort((a, b) => a.position - b.position);
  }

  /**
   * Get reverse complement of a sequence
   */
  getReverseComplement(sequence) {
    const processing =
      typeof module !== 'undefined' && module.exports
        ? require('./UnifiedSequenceProcessing')
        : window.UnifiedSequenceProcessing;
    return processing.reverseComplement(sequence, { caseSensitive: true, validateInput: false }).sequence;
  }

  /**
   * Display search results in preview panel
   */
  displayResults(results, searchType) {
    const previewId = `${searchType}ResultsPreview`;
    const preview = this._el(previewId);

    if (!preview) return;

    if (results.length === 0) {
      preview.innerHTML = `
                <div class="search-results-preview-empty">
                    <i class="fas fa-search"></i>
                    <p data-i18n-copy>No matches found</p>
                </div>
            `;
      window.i18nManager?.updateDOM?.(preview);
      return;
    }

    const iconClass = {
      gene: 'fas fa-dna',
      sequence: 'fas fa-align-left',
      protein: 'fas fa-flask',
      motif: 'fas fa-puzzle-piece',
      regex: 'fas fa-asterisk',
    };
    const text = value => this.genomeBrowser.escapeHtml(String(value ?? ''));

    preview.innerHTML = `
            <div class="search-results-preview-header">
                <span data-i18n-copy>Results</span>
                <span class="search-results-preview-count"></span>
            </div>
            <div class="search-results-preview-list">
                ${results
                  .slice(0, 50)
                  .map(
                    (result, index) => `
                    <div class="search-results-preview-item" data-index="${index}">
                        <div class="search-result-icon ${Object.hasOwn(iconClass, result.type) ? result.type : ''}">
                            <i class="${Object.hasOwn(iconClass, result.type) ? iconClass[result.type] : 'fas fa-circle'}"></i>
                        </div>
                        <div class="search-result-info">
                            <div class="search-result-name">${text(result.name)}</div>
                            <div class="search-result-details">${text(result.details)}</div>
                        </div>
                        <div class="search-result-position">${text(result.position + 1)}-${text(result.end)}</div>
                    </div>
                `
                  )
                  .join('')}
                ${
                  results.length > 50
                    ? `
                    <div class="search-results-preview-more" style="text-align: center; padding: 12px; color: var(--text-secondary); font-size: 12px;"></div>
                `
                    : ''
                }
            </div>
        `;

    this.bindCopyMessage(preview.querySelector('.search-results-preview-count'), '{{count}} found', {
      count: results.length,
    });
    if (results.length > 50) {
      this.bindCopyMessage(preview.querySelector('.search-results-preview-more'), 'Showing 50 of {{count}} results', {
        count: results.length,
      });
    }
    window.i18nManager?.updateDOM?.(preview);

    // Add click handlers to navigate to results
    preview.querySelectorAll('.search-results-preview-item').forEach(item => {
      item.addEventListener('click', () => {
        const index = parseInt(item.dataset.index);
        this.navigateToResult(index);

        // Mark as selected
        preview.querySelectorAll('.search-results-preview-item').forEach(i => i.classList.remove('selected'));
        item.classList.add('selected');
      });
    });
  }

  /**
   * Navigate to a specific search result
   */
  navigateToResult(index) {
    if (index < 0 || index >= this.searchResults.length) return;

    const result = this.searchResults[index];
    const currentChr = document.getElementById('chromosomeSelect')?.value;
    const sequence = this.genomeBrowser.currentSequence?.[result.chromosome || currentChr];

    if (!sequence) return;

    // Switch chromosome if needed
    if (result.chromosome && result.chromosome !== currentChr) {
      const chrSelect = document.getElementById('chromosomeSelect');
      if (chrSelect) {
        chrSelect.value = result.chromosome;
        chrSelect.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    // Calculate view range with context
    const start = Math.max(0, result.position - 500);
    const end = Math.min(sequence.length, result.end + 500);

    this.genomeBrowser.currentPosition = { start, end };
    this.genomeBrowser.updateStatistics(result.chromosome || currentChr, sequence);
    this.genomeBrowser.displayGenomeView(result.chromosome || currentChr, sequence);

    if (this.genomeBrowser.genomeNavigationBar) {
      this.genomeBrowser.genomeNavigationBar.update();
    }

    // Highlight the match
    if (this.genomeBrowser.navigationManager) {
      this.genomeBrowser.navigationManager.highlightSearchMatches([result]);
    }

    this.genomeBrowser.updateStatus(
      this.tCopy('Navigated to: {{name}} at position {{position}}', {
        name: result.name,
        position: result.position + 1,
      })
    );
  }

  /**
   * Show/hide loading state
   */
  showLoading(show) {
    const loading = this._el('searchLoading');
    if (loading) {
      loading.classList.toggle('active', show);
    }
  }

  /**
   * Load search history from storage
   */
  loadSearchHistory() {
    try {
      const stored = localStorage.getItem('advancedSearchHistory');
      if (stored) {
        this.searchHistory = JSON.parse(stored);
      }
    } catch (e) {
      console.warn('Could not load search history:', e);
      this.searchHistory = [];
    }
  }

  /**
   * Save search history to storage
   */
  saveSearchHistory() {
    try {
      localStorage.setItem('advancedSearchHistory', JSON.stringify(this.searchHistory));
    } catch (e) {
      console.warn('Could not save search history:', e);
    }
  }

  /**
   * Add query to search history
   */
  addToHistory(query, type) {
    const settings = this.genomeBrowser?.configManager?.getSearchSettings?.() || {};
    if (settings.saveHistory === false) return;
    const limit = settings.historyLimit || 50;
    // Remove duplicates
    this.searchHistory = this.searchHistory.filter(item => !(item.query === query && item.type === type));

    // Add to beginning
    this.searchHistory.unshift({
      query: query,
      type: type,
      timestamp: Date.now(),
    });

    // Limit size
    if (this.searchHistory.length > limit) {
      this.searchHistory = this.searchHistory.slice(0, limit);
    }

    this.saveSearchHistory();
    this.updateHistoryDisplay();
  }

  /**
   * Clear search history
   */
  clearHistory() {
    this.searchHistory = [];
    this.saveSearchHistory();
    this.updateHistoryDisplay();
  }

  /**
   * Update the history display in the modal
   */
  updateHistoryDisplay() {
    const settings = this.genomeBrowser?.configManager?.getSearchSettings?.() || {};
    const history = settings.saveHistory === false ? [] : this.searchHistory.slice(0, settings.historyLimit || 50);
    const input = this._el('geneSearchInput');
    if (input) {
      let list = this._el('recentGeneQueries');
      if (!list) {
        list = (input.ownerDocument || document).createElement('datalist');
        list.id = 'recentGeneQueries';
        input.after(list);
      }
      list.replaceChildren();
      if (settings.enableAutoComplete !== false) {
        for (const item of history.filter(item => item.type === 'gene')) {
          const option = (input.ownerDocument || document).createElement('option');
          option.value = item.query;
          list.append(option);
        }
      }
    }
    const historyContainers = ['geneSearchHistory', 'sequenceSearchHistory', 'proteinSearchHistory'];
    const historyIcons = {
      gene: 'dna',
      sequence: 'align-left',
      protein: 'flask',
      motif: 'puzzle-piece',
      regex: 'asterisk',
    };

    historyContainers.forEach(containerId => {
      const container = this._el(containerId);
      if (!container) return;

      const relevantHistory = history.slice(0, 10);

      if (relevantHistory.length === 0) {
        container.innerHTML = '<div class="search-history-empty" data-i18n-copy>No recent searches</div>';
        window.i18nManager?.updateDOM?.(container);
        return;
      }

      const items = relevantHistory.map(({ query, type }) => {
        const ownerDoc = container.ownerDocument || document;
        const item = ownerDoc.createElement('div');
        item.className = 'search-history-item';
        const icon = ownerDoc.createElement('i');
        icon.className = `fas fa-${Object.hasOwn(historyIcons, type) ? historyIcons[type] : 'search'}`;
        item.append(icon, ` ${query}`);
        item.addEventListener('click', () => {
          const inputId = `${type}SearchInput`;
          const input = this._el(inputId);
          if (input) {
            input.value = query;
            this.switchTab(type);
            this.performSearch(type);
          }
        });
        return item;
      });
      container.replaceChildren(...items);
    });
  }
}

// Export for use
if (typeof module !== 'undefined' && module.exports) {
  module.exports = AdvancedSearchManager;
}
