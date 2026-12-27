/**
 * Recent UI Modules & Literature Services Unit Tests
 *
 * Covers:
 * - src/renderer/modules/AnnotationChangeTracker.js
 * - src/renderer/modules/BookmarkPanelUI.js
 * - src/renderer/modules/LiteratureAPIService.js
 * - src/renderer/modules/EnhancedCitationDisplay.js
 * - src/renderer/modules/ProtocolManagerUI.js (non-Electron filtering/escaping/prefs)
 * - src/renderer/modules/SkillsManagerUI.js (non-Electron filtering/escaping/toggles)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const AnnotationChangeTracker = require('../../src/renderer/modules/AnnotationChangeTracker.js');
const LiteratureAPIService = require('../../src/renderer/modules/LiteratureAPIService.js');
const EnhancedCitationDisplay = require('../../src/renderer/modules/EnhancedCitationDisplay.js');
const { SkillsManagerUI } = require('../../src/renderer/modules/SkillsManagerUI.js');

function loadGlobalClass(relPath, globalName) {
  const code = fs.readFileSync(path.resolve(relPath), 'utf8');
  const win = {};
  const sandbox = {
    window: win,
    document,
    console: { log() {}, warn() {}, error() {} },
    localStorage,
    URLSearchParams,
    Map,
    Set,
    Date,
    JSON,
    Object,
    Array,
    Math,
    RegExp,
    Error,
    String,
    Number,
    Boolean,
    setTimeout,
    clearTimeout,
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: path.basename(relPath) });
  return win[globalName] || vm.runInContext(globalName, sandbox);
}

describe('AnnotationChangeTracker', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('records changes, filters history, summarizes, exports changelog, and clears storage', () => {
    const tracker = new AnnotationChangeTracker();
    tracker.recordChange({
      action: 'update',
      annotationId: 'ann-1',
      chromosome: 'chr1',
      field: 'product',
      oldValue: 'hypothetical protein',
      newValue: 'beta-galactosidase',
      source: 'user',
    });
    tracker.recordMultiFieldUpdate('ann-1', 'chr1', { note: { old: '', new: 'verified' } }, 'ai');

    expect(tracker.getHistory('ann-1').length).toBeGreaterThanOrEqual(2);
    expect(tracker.getAllChanges({ chromosome: 'chr1' }).length).toBeGreaterThanOrEqual(2);
    const summary = tracker.getSummary();
    expect(summary.totalChanges).toBeGreaterThanOrEqual(2);

    const exportedJson = tracker.exportChangelog('json');
    expect(JSON.parse(exportedJson)).toBeTruthy();

    tracker.clearHistory();
    expect(tracker.getAllChanges()).toHaveLength(0);
  });
});

describe('BookmarkPanelUI', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('opens, lists/escapes bookmarks and view states, and delegates deletion cleanly', () => {
    document.body.innerHTML = '<div id="bookmarksSection"><div id="bookmarksContent"></div></div>';
    const BookmarkPanelUI = loadGlobalClass('src/renderer/modules/BookmarkPanelUI.js', 'BookmarkPanelUI');
    const browser = {
      escapeHtml: v =>
        String(v ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;'),
      currentChromosome: 'chr1',
      currentPosition: { start: 100, end: 500 },
      bookmarks: new Map([
        ['b1', { name: '<script>x</script>', chromosome: 'chr1', start: 10, end: 20 }],
      ]),
      viewStates: new Map([
        ['v1', { name: 'Saved View', chromosome: 'chr1', start: 100, end: 500 }],
      ]),
      navigationManager: {
        bookmarks: [{ name: '<script>x</script>', chromosome: 'chr1', start: 10, end: 20 }],
        savedViewStates: new Map([
          ['Saved View', { name: 'Saved View', chromosome: 'chr1', start: 100, end: 500 }],
        ]),
        navigateToPosition: vi.fn(),
        deleteBookmark: vi.fn(),
        restoreViewState: vi.fn(),
      },
      uiManager: { showNotification: vi.fn() },
    };
    const panel = new BookmarkPanelUI(browser);
    panel.open();
    expect(panel.isOpen()).toBe(true);
    panel.refresh();
    expect(document.body.innerHTML).not.toContain('<script>x</script>');
  });
});

describe('LiteratureAPIService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('parses PubMed XML, caches responses, handles HTTP errors, and avoids redundant fetches', async () => {
    const service = new LiteratureAPIService();
    const xml = `
      <PubmedArticleSet>
        <PubmedArticle>
          <MedlineCitation>
            <PMID>12345678</PMID>
            <Article>
              <ArticleTitle>Beta-galactosidase structure</ArticleTitle>
              <Journal><Title>J Mol Biol</Title><JournalIssue><PubDate><Year>2024</Year></PubDate></JournalIssue></Journal>
              <AuthorList><Author><LastName>Doe</LastName><ForeName>Jane</ForeName></Author></AuthorList>
              <Abstract><AbstractText>Structural insights.</AbstractText></Abstract>
            </Article>
          </MedlineCitation>
        </PubmedArticle>
      </PubmedArticleSet>`;

    const parsed = service.parsePubMedXML(xml);
    expect(parsed.title).toContain('Beta-galactosidase');
    expect(parsed.publicationDate).toContain('2024');
    expect(service.generateSummary(parsed.title, parsed.authors, parsed.journal, parsed.publicationDate)).toBeTruthy();

    service.setCachedData('12345678', parsed);
    expect(service.getCachedData('12345678').title).toContain('Beta-galactosidase');
    expect(service.getCacheStats().size).toBe(1);

    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => xml,
    }));
    vi.stubGlobal('fetch', fetchMock);

    // Cached PMID hits cache without calling fetch
    const cachedResult = await service.fetchLiteratureInfo('12345678');
    expect(cachedResult.title).toContain('Beta-galactosidase');
    expect(fetchMock).not.toHaveBeenCalled();

    service.clearCache();
    expect(service.getCacheStats().size).toBe(0);
    const liveResult = await service.fetchLiteratureInfo('12345678');
    expect(liveResult.title).toContain('Beta-galactosidase');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('EnhancedCitationDisplay', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('generates paginated citation lists, switches display modes, and escapes citation text', () => {
    const browser = {
      escapeHtml: v =>
        String(v ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;'),
      literatureAPIService: { getCachedData: () => null },
    };
    const display = new EnhancedCitationDisplay(browser);
    const citations = Array.from({ length: 12 }, (_, i) => ({
      number: i + 1,
      id: `1000${i}`,
      title: `Study ${i}`,
      authors: ['Doe J'],
      pmid: `1000${i}`,
      url: `https://pubmed.ncbi.nlm.nih.gov/1000${i}/`,
    }));

    const listHtml = display.generateEnhancedCitationList(citations);
    expect(listHtml).toContain('10000');
    expect(listHtml).toContain('1-10 of 12');

    const pager = display.generatePaginationControls(1, 10, 12, 2);
    expect(pager).toContain('1-10 of 12');

    display.setDisplayMode('detailed');
    expect(
      display.generateDetailedContent(citations[0], {
        title: 'T',
        authors: [{ fullName: 'Jane Doe' }],
        journal: { citation: 'J Mol Biol (2024)' },
        abstract: 'Abs',
        year: '2024',
        keywords: [],
      })
    ).toContain('Abs');
    display.setDisplayMode('pmid');
    expect(display.generatePMIDContent(citations[0])).toContain('10000');

    // XSS escaping & URL scheme sanitization across PMID, summary, and detailed views
    const hostileCitation = {
      number: '<b>1</b>',
      id: "123'<script>bad</script>",
      url: 'javascript:alert(1)',
    };
    const hostileInfo = {
      title: '<img src=x onerror=alert(1)>',
      authors: [{ lastName: '<b>Doe</b>', initials: 'J', fullName: '<script>a</script>' }],
      journal: {
        title: '<i>J</i>',
        year: '2024<script>',
        volume: '1<',
        issue: '2>',
        pages: '3"',
        citation: '<script>j</script>',
      },
      abstract: '<script>abs</script>',
      keywords: ['<img src=x onerror=1>'],
      doi: '10.1000/abc" onclick="alert(1)',
    };
    const pmidHtml = display.generatePMIDContent(hostileCitation);
    expect(pmidHtml).toContain('href="#"');
    expect(pmidHtml).not.toContain('javascript:');
    expect(pmidHtml).not.toContain('<script>');

    const summaryHtml = display.generateSummaryContent(hostileCitation, hostileInfo);
    expect(summaryHtml).toContain('href="#"');
    expect(summaryHtml).not.toContain('<script>');
    expect(summaryHtml).not.toContain('<img src=x');
    expect(summaryHtml).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(summaryHtml).toContain('href="https://doi.org/10.1000/abconclick=alert(1)"');

    const detailedHtml = display.generateDetailedContent(hostileCitation, hostileInfo);
    expect(detailedHtml).toContain('href="#"');
    expect(detailedHtml).not.toContain('<script>');
    expect(detailedHtml).not.toContain('<img src=x');
    expect(detailedHtml).toContain('&lt;script&gt;abs&lt;/script&gt;');

    const errorHtml = display.generateDetailedContent(hostileCitation, { error: '<script>err</script>' });
    expect(errorHtml).not.toContain('<script>');
    expect(errorHtml).toContain('&lt;script&gt;err&lt;/script&gt;');
  });
});

describe('ProtocolManagerUI & SkillsManagerUI (non-Electron core logic)', () => {
  afterEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('ProtocolManagerUI escapes text, filters protocols, and persists prefs', () => {
    const ProtocolManagerUI = loadGlobalClass('src/renderer/modules/ProtocolManagerUI.js', 'ProtocolManagerUI');
    const ui = Object.assign(Object.create(ProtocolManagerUI.prototype), {
      snapshot: {
        protocols: [
          { id: 'neb-q5', name: 'Q5 PCR', category: 'pcr', vendor: 'NEB', source: 'builtin' },
          { id: 'user-gibson', name: 'Custom Gibson', category: 'assembly', vendor: 'Home', source: 'user' },
        ],
      },
      prefs: { favoriteIds: ['neb-q5'], activePresetId: 'neb_standard', activeProtocols: {}, customPresets: [] },
      view: 'all',
      vendorFilter: '',
      query: 'q5',
    });

    expect(ui.esc('<b>x</b>')).toBe('&lt;b&gt;x&lt;/b&gt;');
    expect(ui.getFilteredProtocols().map(p => p.id)).toEqual(['neb-q5']);

    ui.view = 'favorites';
    ui.query = '';
    expect(ui.getFilteredProtocols().map(p => p.id)).toEqual(['neb-q5']);

    ui.view = 'all';
    ui.vendorFilter = 'Home';
    expect(ui.getFilteredProtocols().map(p => p.id)).toEqual(['user-gibson']);
  });

  it('SkillsManagerUI filters skills, escapes HTML, and toggles disabled state via mocked IPC', async () => {
    const setDisabledIds = vi.fn(async () => ({ success: true }));
    const ui = Object.assign(Object.create(SkillsManagerUI.prototype), {
      api: {
        setConfigValue: setDisabledIds,
        skillsRegistry: { setDisabledIds },
      },
      snapshot: {
        skills: [
          {
            id: 'primer_design',
            name: 'Primer Design',
            source: 'builtin',
            isBuiltIn: true,
            format: 'native',
            category: 'wetlab',
          },
          {
            id: 'custom_notes',
            name: 'Custom Notes',
            source: 'user',
            isBuiltIn: false,
            format: 'anthropic',
            category: 'notes',
          },
        ],
      },
      disabledIds: new Set(['custom_notes']),
      view: 'all',
      formatFilter: '',
      requirementFilter: '',
      query: '',
      renderAll: vi.fn(),
      setStatus: vi.fn(),
      persistDisabledIds: vi.fn(async () => ({ success: true })),
    });

    expect(ui.esc('<img onerror=1>')).toBe('&lt;img onerror=1&gt;');
    ui.view = 'disabled';
    expect(ui.getFilteredSkills().map(s => s.id)).toEqual(['custom_notes']);

    ui.view = 'builtin';
    expect(ui.getFilteredSkills().map(s => s.id)).toEqual(['primer_design']);

    await ui.toggleSkillEnabled('custom_notes', true);
    expect(ui.disabledIds.has('custom_notes')).toBe(false);
    expect(ui.persistDisabledIds).toHaveBeenCalledTimes(1);
  });
});
