import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createReaderActions } from '../../src/main/citation-reader';
import {
  CitationBookmarkStore,
  resolveCitationAddress,
  extractCitationEntity,
} from '../../src/main/citation-reader-utils';

describe('citation reader', () => {
  it.each([
    'PMID:28533366',
    'PMC1234',
    'DOI:10.1038/example',
    'PDB:1VB3',
    'UniProt:P0A6Y8',
    'GO:0000001',
    'EC:1.2.3.4',
    'KEGG:abc',
  ])('recognizes %s', input => {
    const resolved = resolveCitationAddress(input);
    expect(extractCitationEntity(resolved.url.href).label).toBe(input);
  });

  it('rejects unsafe navigation and handles malformed percent encoding', () => {
    for (const input of ['javascript:alert(1)', 'file:///tmp/data', 'https://a:b@example.com', 'not a url']) {
      expect(resolveCitationAddress(input)).toBeNull();
    }
    expect(resolveCitationAddress('www.ncbi.nlm.nih.gov').url.protocol).toBe('https:');
    expect(extractCitationEntity('https://doi.org/10.1234/%xx').id).toBe('10.1234/%xx');
    expect(extractCitationEntity('https://rcsb.org.example.org/structure/1abc')).toBeNull();
  });

  it('serializes simultaneous saves, deduplicates within a project and restores after restart', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'citation-test-'));
    try {
      const store = new CitationBookmarkStore(dir);
      const ref = { url: 'https://example.org/', title: 'Paper' };
      await Promise.all(['global', 'project:a', 'project:a'].map(scope => store.set(scope, ref, true)));
      expect(await store.list()).toHaveLength(2);
      await store.set('global', ref, false);
      expect(await new CitationBookmarkStore(dir).list()).toEqual([{ ...ref, scope: 'project:a' }]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('opens a saved project reference from a genome without an existing reader', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'citation-menu-'));
    try {
      await writeFile(path.join(dir, 'projects.json'), JSON.stringify({ projects: { one: { name: 'Study' } } }));
      const source = { isDestroyed: () => false, getNativeWindow: () => ({}) };
      let template;
      const electron = {
        app: { getPath: () => dir },
        Menu: {
          buildFromTemplate: items => {
            template = items;
            return { popup: vi.fn() };
          },
        },
      };
      const openReader = vi.fn();
      const { library } = createReaderActions({ electron, copy: text => text, openReader });
      await library(source, { title: 'Paper', url: 'https://example.org/' });
      await template[1].submenu[0].click();
      await library(source);
      expect(template[0].label).toBe('Global (0)');
      expect(template[1].label).toBe('Study (1)');
      template[1].submenu[0].click();
      expect(openReader).toHaveBeenCalledWith(source, expect.objectContaining({ href: 'https://example.org/' }));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('preserves DOI through redirects, queues drafts and targets the original genome', async () => {
    const source = { windowId: 1, webContents: { send: vi.fn() }, isDestroyed: () => false };
    const page = Object.assign(new EventEmitter(), {
      getURL: vi.fn(() => 'https://publisher.example/paper'),
      loadURL: vi.fn(),
      navigationHistory: { canGoBack: () => true, canGoForward: () => false },
      isLoading: () => false,
    });
    const workspace = { activeDocumentId: 2, chatView: { webContents: { send: vi.fn() } } };
    const doc = { id: 2, workspace, webContents: page, source, isDestroyed: () => false };
    const hosts = {
      publishDocuments: vi.fn(),
      setWorkspaceChatVisible: () => ({ success: true }),
      getViewHandle: vi.fn(() => source),
      activateGenomeView: vi.fn(),
    };
    createReaderActions({ hosts, electron: {} }).attach(doc);
    page.emit('did-start-navigation', { isMainFrame: true, url: 'https://doi.org/10.1234/paper' });
    page.emit('did-navigate');
    expect(doc.readerState().entity.label).toBe('DOI:10.1234/paper');
    await doc.readerAction('ask', { selectionText: 'Quoted text' });
    expect(workspace.pendingCitations[0]).toContain('> Quoted text');
    workspace.agentReady = true;
    await doc.readerAction('ask');
    expect(workspace.chatView.webContents.send).toHaveBeenCalledWith(
      'workspace-chat:citation',
      expect.stringContaining('DOI:10.1234/paper')
    );
    await doc.readerAction('search', { selectionText: 'DnaK' });
    expect(source.webContents.send).toHaveBeenCalledWith('citation-search', 'DnaK');
    page.getURL.mockReturnValue('https://www.rcsb.org/structure/1abc');
    await doc.readerAction('structure');
    expect(source.webContents.send).toHaveBeenCalledWith('citation-structure', expect.objectContaining({ id: '1ABC' }));
    hosts.getViewHandle.mockReturnValue(null);
    expect(await doc.readerAction('source')).toBe(false);
    expect(await doc.readerAction('navigate', { value: 'file:///etc' })).toBe(false);
    expect(page.loadURL).not.toHaveBeenCalled();
  });

  it('preserves an address being typed and hides the toolbar outside readers', async () => {
    document.body.innerHTML = '<button id="referenceLibrary"></button><nav id="citationToolbar"></nav>';
    const action = vi.fn().mockResolvedValue(true);
    window.electronAPI = { documentTabAction: action };
    await import('../../src/renderer/modules/CitationToolbar.js');
    const tab = { id: 7, reader: { url: 'https://example.org/', loading: true } };
    window.renderCitationToolbar(tab);
    expect(document.getElementById('referenceLibrary').hidden).toBe(false);
    const ask = document.querySelector('[data-action=ask]');
    expect(ask.querySelector('i').classList.contains('fa-file-circle-question')).toBe(true);
    expect(ask.getAttribute('aria-label')).toBe('Ask AI about this page');
    ask.click();
    expect(action).toHaveBeenCalledWith('reader', 7, expect.objectContaining({ action: 'ask' }));
    const input = document.querySelector('input');
    input.focus();
    input.value = 'PMID:123';
    window.renderCitationToolbar(tab);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(action).toHaveBeenCalledWith('reader', 7, { action: 'navigate', value: 'PMID:123' });
    document.querySelector('[data-action=reload]').click();
    expect(action).toHaveBeenCalledWith('reader', 7, expect.objectContaining({ action: 'stop' }));
    window.renderCitationToolbar({ id: 8, kind: 'settings' });
    expect(document.querySelector('nav').hidden).toBe(true);
    expect(document.getElementById('referenceLibrary').hidden).toBe(false);
    window.renderCitationToolbar(null);
    expect(document.querySelector('nav').hidden).toBe(true);
    expect(document.getElementById('referenceLibrary').hidden).toBe(false);
  });
});
