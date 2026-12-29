// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
const { registerSearch } = require('../../src/main/workspace-search');
const { SearchIndex } = require('../../src/main/search-index');
const { providers, parseArticles } = require('../../src/main/search-providers');
const { SearchSession, fuseSearchResults } = require('../../src/renderer/modules/WorkspaceSearch');

afterEach(() => vi.unstubAllGlobals());

describe('Workspace search evidence', () => {
  it('keeps PMID, DOI, preprint label and structured abstract together', () => {
    const records = parseArticles(
      '<PubmedArticleSet><PubmedArticle><PMID>102</PMID><ArticleTitle>One</ArticleTitle><PublicationType>Preprint</PublicationType><AbstractText>first</AbstractText><AbstractText>second</AbstractText><ArticleId IdType="doi">10.1/sample</ArticleId></PubmedArticle></PubmedArticleSet>'
    );
    expect(records[0]).toMatchObject({
      text: 'first second',
      pmid: '102',
      doi: '10.1/sample',
      preprint: true,
      kind: 'abstract',
    });
    expect(() => parseArticles('<ERROR>unavailable</ERROR>')).toThrow();
  });
  it('ranks duplicate sources first and keeps the richer record', () => {
    const rows = fuseSearchResults({
      pubmed: [
        { pmid: '1', text: 'first' },
        { doi: 'D', text: 'longer', url: 'javascript:bad' },
      ],
      crossref: [{ doi: 'd', text: '', pmc: 'PMC3' }],
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ doi: 'D', text: 'longer', pmc: 'PMC3', url: undefined });
  });
  it('keeps Brave authentication out of search URLs and limits requests to its API', async () => {
    const fetch = vi.fn(async () =>
      Response.json({ grounding: { generic: [{ title: 'Sample', url: 'https://example.org', snippets: ['a', 'b'] }] } })
    );
    vi.stubGlobal('fetch', fetch);
    const result = await providers.web('a + b', AbortSignal.timeout(4000), 'dummy-key');
    expect(result[0].text).toBe('a\nb');
    const [url, opts] = fetch.mock.calls[0];
    expect(url.hostname).toBe('api.search.brave.com');
    expect(url.searchParams.get('q')).toBe('a + b');
    expect(url.href).not.toContain('dummy-key');
    expect(opts.headers['X-Subscription-Token']).toBe('dummy-key');
    expect(opts.redirect).toBe('error');
  });
  it('does not call external sources in local mode and rejects forged references', async () => {
    const invoke = vi.fn();
    const session = new SearchSession(
      { mode: { value: 'local' }, enabled: () => ['web', 'documents'], host: { ipc: { invoke } }, show() {} },
      { getBoundProjectId: () => null }
    );
    const signal = new AbortController().signal;
    expect((await session.run({ query: 'sample', sources: ['web'] }, 'turn', signal)).success).toBe(false);
    expect((await session.run({ ref: 'S900' }, 'turn', signal)).success).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
    session.refs.set('S1', { url: 'https://example.org/', title: 'Example' });
    expect(session.finish('[S1](https://fake.org) [S2]')).toContain('[S1](https://example.org/) [unverified source]');
  });
  it('disallows stale turns, untrusted frames, silent online requests and unapproved history', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'search-check-'));
    try {
      const ipc = {};
      const event = { senderFrame: { url: pathToFileURL(path.resolve('src/renderer/workspace-chat.html')).href } };
      event.sender = { mainFrame: event.senderFrame };
      const turns = new WeakMap();
      const dialog = { showMessageBox: vi.fn(async () => ({ response: 0 })) };
      const store = { searchSessions: vi.fn() };
      const capture = registerSearch({
        ipcMain: { handle: (key, fn) => (ipc[key] = fn) },
        app: { getPath: () => tmp },
        dialog,
        turns,
        store,
        hostManager: { getWorkspaceForChatWebContents: () => true },
      });
      turns.set(event.sender, { id: 'A', ...capture(event.sender, { searchMode: 'auto', searchProject: 'p' }) });
      const run = ipc['workspace-search:run'];
      const job = { query: 'test', sources: ['pubmed', 'history'], turnId: 'A' };
      await expect(run(event, { ...job, turnId: 'stale' })).rejects.toThrow();
      await expect(run({ ...event, senderFrame: {} }, job)).rejects.toThrow();
      expect((await run(event, job)).issues).toContain('Online search disabled');
      expect(dialog.showMessageBox).not.toHaveBeenCalled();
      expect(store.searchSessions).not.toHaveBeenCalled();
      await fs.writeFile(path.join(tmp, 'workspace-search.json'), '{"online":true}');
      expect((await run(event, job)).issues).toContain('Online search declined');
      await expect(run(event, job)).rejects.toThrow('declined');
      expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
      ipc['workspace-search:cancel'](event, 'A');
      await expect(run(event, { ...job, sources: [] })).rejects.toThrow();

      turns.set(event.sender, { id: 'B', ...capture(event.sender, { searchMode: 'literature' }) });
      dialog.showMessageBox.mockResolvedValue({ response: 1 });
      vi.stubGlobal(
        'fetch',
        vi.fn(async url =>
          url.hostname === 'api.crossref.org'
            ? Response.json({ message: { items: [{ title: ['Test source'], DOI: '10.1/sample' }] } })
            : new Response('', { status: 429 })
        )
      );
      const partial = await run(event, { turnId: 'B', query: 'publication', sources: ['crossref', 'scholar'] });
      expect(partial.groups.crossref[0].title).toBe('Test source');
      expect(partial.issues).toContain('scholar — HTTP 429');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
  it.runIf(process.getBuiltinModule?.('node:sqlite'))(
    'isolates file membership and supports CJK substrings, punctuation and local embeddings',
    async () => {
      const index = new SearchIndex();
      index.add('doc', 'title', ['a', '测试全文检索 ABC-123'], 'v1');
      expect(index.search('全文')[0].page).toBe(2);
      expect(index.search('ABC-123')[0].id).toBe('doc');
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          Response.json({
            embeddings: [
              [1, 0],
              [0, 1],
              [1, 0],
            ],
          })
        )
      );
      expect((await index.semantic('similar', 'example'))[0].page).toBe(2);
      expect((await index.run({ files: [], query: '全文' })).rows).toEqual([]);
      index.db.close();
    }
  );
});
