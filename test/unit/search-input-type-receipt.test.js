import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const NavigationManager = require('../../src/renderer/modules/NavigationManager');
const ChatManager = require('../../src/renderer/modules/ChatManager');
const AnnotationCitations = require('../../src/renderer/modules/browser/AnnotationCitations');

function setup(records) {
  document.body.innerHTML =
    '<select id="chromosomeSelect"><option selected>demo</option></select><input id="searchInput" value="previous-ui-query">';
  const navigation = Object.create(NavigationManager.prototype);
  navigation.searchResults = [{ name: 'stale-result' }];
  navigation.genomeBrowser = {
    currentSequence: { demo: 'placeholder-text' },
    currentAnnotations: { demo: records },
    getQualifierValue: AnnotationCitations.getQualifierValue,
    updateStatus: vi.fn(),
    showNotification: vi.fn(),
    activityLog: { record: vi.fn() },
    configManager: { addSearchToHistory: vi.fn() },
  };
  navigation.getCurrentSearchSettings = () => ({
    ...navigation.getDefaultSearchSettings(),
    searchSequence: false,
    searchProtein: false,
    highlightMatches: false,
  });
  navigation.clearSearchResults = vi.fn(() => {
    navigation.searchResults = [];
  });
  navigation.clearSearchHighlights = vi.fn();
  navigation.populateSearchResults = vi.fn();
  navigation.navigateToSearchResult = vi.fn();
  const chat = Object.create(ChatManager.prototype);
  chat.app = { navigationManager: navigation, scrollSidebarToSection: vi.fn() };
  return { navigation, chat };
}
const entry = (qualifiers, position = 2, type = 'label_type') => ({
  type,
  start: position,
  end: position + 1,
  qualifiers,
});

afterEach(() => {
  document.body.replaceChildren();
});

describe('feature search handles malformed metadata without inventing searchable data', () => {
  it('searches type and label even with toolbar annotation search disabled', async () => {
    const { navigation, chat } = setup([
      entry({ label: ['DemoA'], note: 'private detail' }, 2, 'CDS'),
      { type: 'CDS', start: 8, end: 9 },
      entry({ label: 'DemoB' }, 12, 'misc_feature'),
    ]);
    navigation.getCurrentSearchSettings = () => ({ searchGeneNames: false, searchFeatures: false });
    const result = await chat.searchFeatures({ query: 'CDS', max_results: 20 });
    expect(result.results.map(row => row.position)).toEqual([2, 8]);
    expect(result.results[0]).toMatchObject({ name: 'DemoA', annotation: { qualifiers: { label: 'DemoA' } } });
    expect(JSON.stringify(result)).not.toContain('private detail');
    expect((await chat.searchFeatures({ query: 'demo', max_results: 1 })).count).toBe(1);
    expect((await chat.searchFeatures({ query: 'DemoB', exact_match: true })).count).toBe(1);
    expect((await chat.searchFeatures({ query: 'cds', case_sensitive: true })).count).toBe(0);
    expect(navigation.navigateToSearchResult).not.toHaveBeenCalled();
  });

  it('keeps banner search working across a valueless GenBank /note without indexing the flag', () => {
    const { navigation } = setup([entry({ note: true }), entry({ gene: 'lysC', note: [true] }, 8)]);
    document.getElementById('searchInput').value = 'lysC';
    navigation.quickSearch();

    expect(navigation.populateSearchResults).toHaveBeenCalledWith([expect.objectContaining({ name: 'lysC' })], 'lysC');
    expect(navigation.navigateToSearchResult).toHaveBeenCalledWith(0);
    expect(navigation.genomeBrowser.showNotification).not.toHaveBeenCalled();
    expect(navigation.performSearch('true', { searchFeatures: true })).toEqual({ success: true, results: [] });
  });

  it.each([
    ['numeric first value', { gene: [42] }],
    ['nested array', { gene: [['marker']] }],
    ['object', { product: { hidden: 'marker' } }],
    ['boolean scalar', { note: false }],
    ['numeric scalar zero', { locus_tag: 0 }],
  ])('reports an incomplete search for %s without publishing partial results', async (_label, qualifiers) => {
    const { navigation, chat } = setup([entry({ gene: 'marker' }), entry(qualifiers, 8)]);
    const result = await chat.searchFeatures({ query: 'marker', case_sensitive: false, exact_match: true });
    expect(result).toMatchObject({ success: false, code: 'INVALID_SEARCH_DATA', results: [], count: 0 });
    expect(result.error).toContain('No complete result is available');
    expect(JSON.stringify(result)).not.toContain('hidden');
    expect(navigation.searchResults).toEqual([]);
    expect(navigation.populateSearchResults).not.toHaveBeenCalled();
    expect(navigation.navigateToSearchResult).not.toHaveBeenCalled();
    expect(navigation.genomeBrowser.activityLog.record).not.toHaveBeenCalled();
    expect(navigation.genomeBrowser.configManager.addSearchToHistory).not.toHaveBeenCalled();
    expect(navigation.genomeBrowser.showNotification).not.toHaveBeenCalled();
    expect(navigation.genomeBrowser.updateStatus).toHaveBeenCalledWith(result.error);
  });

  it('rejects malformed fields even in case-sensitive/non-exact mode', async () => {
    const { navigation, chat } = setup([entry({ gene: { value: 'marker' } })]);
    const result = await chat.searchFeatures({ query: 'marker', case_sensitive: true });
    expect(result).toMatchObject({ success: false, code: 'INVALID_SEARCH_DATA' });
    expect(navigation.populateSearchResults).not.toHaveBeenCalled();
  });

  it('keeps the existing first-text-value policy without searching later entries', async () => {
    const { chat } = setup([
      entry({ gene: ['first-marker', 'unrelated'] }, 2),
      entry({ gene: ['unrelated', 'first-marker'] }, 8),
      entry({ gene: 'FIRST-MARKER' }, 12),
    ]);
    const result = await chat.searchFeatures({
      query: 'first-marker',
      case_sensitive: false,
      exact_match: true,
      feature_type: 'label_type',
    });
    expect(result.success).toBe(true);
    expect(result.results.map(item => item.position)).toEqual([2, 12]);
  });

  it('rejects malformed annotation type instead of coercing it into a match', async () => {
    const toString = vi.fn(() => 'label_type');
    const { chat } = setup([entry({ gene: 'marker' }, 2, { toString })]);
    await expect(chat.searchFeatures({ query: 'marker', feature_type: 'label_type' })).resolves.toMatchObject({
      success: false,
      code: 'INVALID_SEARCH_DATA',
    });
    expect(toString).not.toHaveBeenCalled();
  });
});

describe('feature search rejects malformed request metadata', () => {
  it('does not fall back to the previous UI query when a non-text query is passed', async () => {
    const toString = vi.fn(() => 'marker');
    const { navigation, chat } = setup([entry({ gene: 'marker' })]);
    expect(navigation.performSearch({ toString }, { toolSearch: true })).toMatchObject({
      success: false,
      code: 'INVALID_SEARCH_QUERY',
      results: [],
    });
    expect(toString).not.toHaveBeenCalled();
    await expect(chat.searchFeatures(null)).resolves.toMatchObject({ success: false, code: 'QUERY_REQUIRED' });
    await expect(chat.searchFeatures({ query: { toString } })).resolves.toMatchObject({
      success: false,
      code: 'QUERY_REQUIRED',
    });
    expect(navigation.clearSearchResults).not.toHaveBeenCalled();
  });

  it('reports a malformed feature filter before trying to lowercase it', async () => {
    const { navigation, chat } = setup([entry({ gene: 'marker' })]);
    const result = await chat.searchFeatures({ query: 'marker', feature_type: ['label_type'] });
    expect(result).toMatchObject({ success: false, code: 'INVALID_FEATURE_TYPE', results: [] });
    expect(navigation.clearSearchResults).not.toHaveBeenCalled();
  });

  it('shows a warning for malformed data via the UI path instead of throwing', () => {
    const { navigation } = setup([entry({ gene: [100] })]);
    const result = navigation.performSearch('marker');
    expect(result).toMatchObject({ success: false, code: 'INVALID_SEARCH_DATA' });
    expect(navigation.genomeBrowser.showNotification).toHaveBeenCalledWith(result.error, 'warning');
    expect(navigation.navigateToSearchResult).not.toHaveBeenCalled();
  });
});
