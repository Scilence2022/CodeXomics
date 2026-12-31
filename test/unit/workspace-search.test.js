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

it.runIf(process.getBuiltinModule?.('node:sqlite'))(
  'selects one passage per file before limiting results and covers long exact matches',
  () => {
    const docs = Array.from({ length: 24 }, (_, i) => String(i));
    const run = ids => {
      const index = new SearchIndex();
      try {
        for (const id of ids) index.add(id, id, Array(id === '0' ? 20 : 1).fill('atlas'), {});
        const rows = index.search('atlas');
        expect(rows).toHaveLength(24);
        const query = '中'.repeat(319) + '!';
        index.add('boundary', 'case', ['x'.repeat(1099) + query], {});
        expect(index.search(query)[0].id).toBe('boundary');
        index.add('title', 'atlas', ['no', 'atlas'], {});
        expect(index.search('atlas').find(row => row.id === 'title').page).toBe(2);
        return rows.map(r => r.id);
      } finally {
        index.db.close();
      }
    };
    expect(run(docs)).toEqual(run([...docs].reverse()));
  }
);

it('keeps identity and provenance across providers and separates contradictory identifiers', async () => {
  const a = { doi: '10.0/test', pmid: '123', pmc: 'PMC5', text: 'short', kind: 'abstract' };
  const b = { doi: '10.0/TEST', text: 'longer abstract', kind: 'abstract' };
  const c = { pmid: '123', text: 'duplicate' };
  for (const rows of [
    { pubmed: [a], scholar: [b], other: [c] },
    { other: [c], scholar: [b], pubmed: [a] },
  ]) {
    const hits = fuseSearchResults(rows);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ pmid: '123', pmc: 'PMC5', text: b.text });
    expect(hits[0].origins).toHaveLength(3);
  }
  const conflict = fuseSearchResults({ pubmed: [a], scholar: [{ ...a, doi: 'different' }] });
  expect(conflict).toHaveLength(2);
  expect(conflict.every(hit => hit.identityConflict)).toBe(true);
});

it.runIf(process.getBuiltinModule?.('node:sqlite'))(
  'pages all 24 authorized files, refreshes changed files and handles cancellation',
  async () => {
    const tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-page-')));
    const ipc = {};
    const event = { senderFrame: { url: pathToFileURL(path.resolve('src/renderer/workspace-chat.html')).href } };
    event.sender = { mainFrame: event.senderFrame, once: vi.fn() };
    const turns = new WeakMap();
    const files = Array.from({ length: 24 }, (_, i) => path.join(tmp, 'sample' + i + '.txt'));
    const capture = registerSearch({
      ipcMain: { handle: (k, fn) => (ipc[k] = fn) },
      app: { getPath: () => tmp },
      turns,
      hostManager: { getWorkspaceForChatWebContents: () => true },
      dialog: { showOpenDialog: async () => ({ filePaths: files }) },
    });
    const select = action => ipc['workspace-search:files'](event, { action, projectId: 'p' });
    try {
      await Promise.all(files.map((f, i) => fs.writeFile(f, 'atlas '.repeat(i === 0 ? 5000 : 1))));
      await select('choose');
      turns.set(event.sender, {
        id: 't',
        documentTargets: new Set(),
        ...capture(event.sender, { searchProject: 'p', searchMode: 'deep' }),
      });
      const session = new SearchSession(
        {
          mode: { value: 'deep' },
          enabled: () => ['documents', 'web'],
          show() {},
          host: { ipc: { invoke: async (key, job) => ipc[key](event, job) } },
        },
        { getBoundProjectId: () => 'p' }
      );
      const run = filePage => session.run({ query: 'atlas', filePage }, 't', new AbortController().signal);
      const docs = new Set();
      for (const page of [1, 2, 3]) {
        const result = await run(page);
        expect(result.fileCoverage, JSON.stringify(result.issues)).toMatchObject({
          matched: 24,
          authorized: 24,
          pages: 3,
          shown: page === 3 ? 4 : 10,
        });
        for (const row of result.results) docs.add(row.title);
      }
      expect(docs.size).toBe(24);
      expect(session.completedQueries.size).toBe(1);
      const [first] = (await run(1)).results;
      const read = () => session.run({ ref: first.ref }, 't', new AbortController().signal);
      expect((await read()).success).toBe(true);
      await fs.writeFile(files[0], 'different');
      expect((await read()).success).toBe(false);
      await fs.unlink(files[1]);
      expect((await run(1)).fileCoverage).toMatchObject({ matched: 22, failed: 1, readable: 23 });
      ipc['workspace-search:cancel'](event, 't');
      expect((await run(1)).success).toBe(false);
    } finally {
      await select('clear');
      await fs.rm(tmp, { recursive: true, force: true });
    }
  }
);

it('keeps evidence gaps and stable refs when inspecting or following a publication', async () => {
  const paper = { title: 'Record', doi: 'example', pmid: '123', pmc: 'PMC2', text: 'text', kind: 'abstract' };
  const invoke = vi.fn(async (_, job) =>
    job.query === 'first'
      ? { groups: { pubmed: [paper], scholar: [{ doi: 'example', text: 'longer', kind: 'abstract' }] }, issues: [] }
      : { groups: { pubmed: [] }, issues: ['scholar — HTTP 429'] }
  );
  const session = new SearchSession(
    { mode: { value: 'deep' }, enabled: () => ['pubmed', 'scholar'], show() {}, host: { ipc: { invoke } } },
    { getBoundProjectId: () => null }
  );
  const run = p => session.run(p, 't', new AbortController().signal);
  await run({ query: 'first' });
  expect((await run({ ref: 'S1' })).text).toBe('longer');
  await run({ ref: 'S1', related: true });
  expect(invoke.mock.calls.at(-1)[1].query).toBe('123');
  await run({ ref: 'S1', fullText: true });
  expect(invoke.mock.calls.at(-1)[1].query).toBe('PMC2');
  expect(session.needsVerification()).toBe(true);
  expect(session.needsVerification()).toBe(false);
  const report = session.finish('Claim [S1]');
  expect(report).toContain('HTTP 429');
  expect(report).toContain('PMID 123');
  expect(report).toContain('distinct records 1');
  expect(report).toContain('passages inspected by ref 1');
});

it.runIf(process.getBuiltinModule?.('node:sqlite'))(
  'centers exact excerpts and keeps alternate evidence addressable',
  async () => {
    const index = new SearchIndex();
    const signal = new AbortController().signal;
    try {
      for (let position = 0; position < 2200; position += 25) {
        const text = '.'.repeat(position) + 'atlas' + '.'.repeat(2300 - position);
        index.add('a', 'demo', ['Background', text], { version: position });
        const files = index.search('atlas');
        const semantic = [
          { id: 'a', title: 'demo', page: 1, text: 'Background '.repeat(140), kind: 'semantic passage' },
        ];
        const session = new SearchSession(
          {
            mode: { value: 'local' },
            enabled: () => ['documents'],
            host: { ipc: { invoke: async () => ({ groups: { files, semantic }, issues: [] }) } },
            show() {},
          },
          { getBoundProjectId: () => null }
        );
        const [hit] = (await session.run({ query: 'atlas', sources: ['documents'] }, 'turn', signal)).results;
        expect(hit.text).toContain('atlas');
        expect(hit.text.length).toBeLessThanOrEqual(650);
        expect(hit.pageStart + hit.matchStart).toBe(position);
        expect(hit.page).toBe(2);
        expect((await session.run({ ref: hit.relatedRef }, 'turn', signal)).text).toContain('Background');
      }
      index.add('a', 'demo', ['😀样本 atlas'], { version: 'unicode' });
      expect(index.search('atlas')[0].matchStart).toBe('😀样本 '.length);
    } finally {
      index.db.close();
    }
  }
);
