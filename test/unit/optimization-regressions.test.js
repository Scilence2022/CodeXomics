import { describe, expect, it, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { HeadlessGenomeService } from '../../src/main/headless-genome-service';
import { ToolGateway } from '../../src/main/tool-gateway';
import { parseFastaText, parseGenBankLocation } from '../../src/main/headless-genome-parser';
const require = createRequire(import.meta.url);
const FileManager = require('../../src/renderer/modules/FileManager.js');
const GeneTrack = require('../../src/renderer/modules/tracks/GeneTrackRenderer.js');
const LLM = require('../../src/renderer/modules/LLMConfigManager.js');

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function target() {
  const service = new HeadlessGenomeService({
    readSource: async () => ({ text: '>chr1\nAAACCCCTTT\n', genomeId: 'fixture', sha256: 'fixture' }),
  });
  const { windowId } = await service.loadFromFile('/sample.fa');
  const gateway = new ToolGateway({ getWindowRegistry: () => new Map(), headlessGenomeService: service });
  return { gateway, windowId, service };
}
function importer(data) {
  const browser = {
    currentAnnotations: { chr1: [{ id: 'original' }] },
    loadedFiles: [],
    visibleTracks: new Set(),
    updateStatus() {},
    updateVisibleTracks() {},
    showLoading() {},
    updateFileInfo() {},
    hideWelcomeScreen() {},
    populateChromosomeSelect() {},
    selectChromosome() {},
  };
  const manager = new FileManager(browser);
  manager.currentFile = { data, info: { name: 'sample.fa', extension: '.fa' } };
  document.body.innerHTML = '<select id="chromosomeSelect"></select>';
  return { manager, browser };
}
describe('optimization report regressions', () => {
  it('never reports out-of-scope headless hits or silently drops unsupported constraints', async () => {
    const { gateway, windowId } = await target();
    const run = parameters =>
      gateway.execute({ windowId, toolName: 'search_sequence_motif', parameters: { motif: 'AAA', ...parameters } });
    expect((await run({ start: 4, end: 7, strand: '+' })).result.matches).toEqual([]);
    expect((await run({ start: 8, end: 10, strand: '-' })).result.matches).toMatchObject([
      { start: 8, end: 10, strand: '-' },
    ]);
    await expect(run({ max_mismatches: 1 })).rejects.toThrow(/unsupported/i);
    await expect(run({ start: 0 })).rejects.toThrow();
  });
  it('separates a valid empty lookup from a failed execution', async () => {
    const { gateway, windowId } = await target();
    const r = await gateway.executeOnWindows({
      windowIds: [windowId],
      toolName: 'get_gene_details',
      parameters: { geneName: 'missing' },
    });
    expect(r.results[0].result.result).toMatchObject({ success: true, found: false });
    expect(r.succeeded).toBe(1);
  });
  it('keeps the original workspace visible until an import commits, including retries', async () => {
    const { manager, browser } = importer('');
    const original = browser.currentAnnotations;
    vi.stubGlobal('ipcRenderer', {
      on() {},
      removeListener() {},
      invoke: async channel =>
        channel === 'get-file-info'
          ? { success: true, info: { name: 'x.gff', extension: '.gff', size: 100 } }
          : { success: true, data: 'chr1\ttest\tgene\t2\t4\t.\t+\t.\tID=added' },
    });
    const restore = vi.fn(async () => {
      expect(browser.currentAnnotations).toBe(original);
      throw Error('overlay failed');
    });
    browser.chatManager = { services: { annotation: { restoreCommittedAnnotationOverlay: restore } } };
    const run = () => manager.loadFile('/x.gff', { reportErrors: false, mergeWithExisting: true });
    expect(await run()).toMatchObject({ status: 'failed', error: 'overlay failed' });
    expect(original.chr1).toHaveLength(1);
    expect(browser.loadedFiles).toEqual([]);
    restore.mockResolvedValueOnce({ success: true });
    expect((await run()).success).toBe(true);
    expect(browser.currentAnnotations.chr1.map(x => x.id)).toEqual(['original', 'added']);
    expect(browser.loadedFiles).toHaveLength(1);
  });
  it('uses the same record and location rules in both parsers', async () => {
    const input = '>chr1\tlabel\nAC GT\n';
    const { manager, browser } = importer(input);
    await manager.parseFasta();
    expect(browser.currentSequence).toEqual(parseFastaText(input).sequences);
    const duplicate = '>chr1\nAA\n>chr1\nTT\n';
    manager.currentFile.data = duplicate;
    await expect(manager.parseFasta()).rejects.toThrow(/duplicate/i);
    expect(() => parseFastaText(duplicate)).toThrow(/duplicate/i);
    expect(parseGenBankLocation('J00194.1:100..200')).toMatchObject({ start: 100, end: 200 });
  });
  it.each(['bad\t7', '9\t2', '0x2\t10'])('rejects invalid BED before creating a track (%s)', async fields => {
    const { manager, browser } = importer('chr1\t0\t10\nchr1\t' + fields);
    await expect(manager.parseBED()).rejects.toThrow(/line 2/i);
    expect(browser.annotationTracks).toBeUndefined();
  });
  it('rejects empty or malformed annotation imports before publication', async () => {
    for (const data of ['##gff-version 3', 'chr1\ttest\tgene\t4\t2\t.\t+\t.\tID=bad']) {
      const { manager, browser } = importer(data);
      await expect(manager.parseGFF()).rejects.toThrow(/no.*records|invalid/i);
      expect(browser.annotationTracks).toBeUndefined();
    }
    const { manager } = importer('chr1\t2\t2');
    await expect(manager.parseBED()).rejects.toThrow(/unsupported.*line 1/i);
  });
  it('cleans up every pending call on target loss', async () => {
    const { gateway } = await target();
    const webContents = Object.assign(new EventEmitter(), { send() {} });
    const p = gateway.sendToWindow({ webContents }, { toolName: 'get_current_state', timeoutMs: 50 });
    webContents.emit('destroyed');
    await expect(p).rejects.toThrow(/closed/i);
    expect(gateway.pending.size).toBe(0);
    expect(webContents.listenerCount('render-process-gone')).toBe(0);
  });
  it('does not charge base64 transport as model text', async () => {
    const m = Object.create(LLM.prototype);
    m.fetchWithGuards = vi.fn(async () => ({ ok: true }));
    const payload = {
      messages: [
        {
          role: 'user',
          content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,' + 'A'.repeat(524288) } }],
        },
      ],
      max_tokens: 4096,
    };
    await m.requestHistoryPayload(
      'offline',
      {},
      'openai',
      'fixture',
      payload,
      { contextTokenBudget: 120000 },
      false,
      () => {}
    );
    expect(m.fetchWithGuards).toHaveBeenCalledOnce();
  });
  it('does linear work for an ordered single row and preserves buffer boundaries', () => {
    const genes = Array.from({ length: 1000 }, (_, i) => ({ start: i * 20 + 1, end: i * 20 + 11 }));
    const genesOverlap = vi.fn(GeneTrack.genesOverlap);
    expect(GeneTrack.arrangeGenesCompactly({ genesOverlap }, genes, [], {})).toEqual([genes]);
    expect(genesOverlap.mock.calls.length).toBeLessThanOrEqual(1000);
  });
});

describe('boundary cases from the optimization report', () => {
  it('distinguishes complete pages from truncated pages and selects the requested record', async () => {
    const { service, windowId } = await target();
    const { data } = service.get(windowId);
    data.chromosomes.push('chr2');
    data.sequences.chr2 = 'AAAA';
    const feature = { type: 'gene', start: 1, end: 2, qualifiers: { gene: 'item' } };
    data.annotations.chr1 = Array(1000).fill(feature);
    data.annotations.chr2 = [{ ...feature, start: 2 }];
    const query = (name, args) => service.query(windowId, name, args).result;
    const search = chromosome => query('search_features', { query: 'item', max_results: 1000, chromosome });
    expect(search('chr1')).toMatchObject({ count: 1000, truncated: false });
    expect(search()).toMatchObject({ count: 1000, truncated: true });
    expect(query('get_gene_details', { geneName: 'item', chromosome: 'chr2' })).toMatchObject({
      found: true,
      start: 2,
      chromosome: 'chr2',
    });
    expect(() => query('search_features', { query: 'item', max_results: 35, maxResults: 20 })).toThrow(/conflicting/i);
  });
  it('counts execution failures separately from missing results', async () => {
    const list = ['hit', 'empty', 'failed'].map(windowId => ({ windowId }));
    const service = {
      get: id => list.find(x => x.windowId === id),
      list: () => list,
      query: async id => {
        if (id === 'failed') throw Error('unavailable');
        return { success: true, result: { success: true, found: id === 'hit' } };
      },
    };
    const gateway = new ToolGateway({ getWindowRegistry: () => new Map(), headlessGenomeService: service });
    expect(
      await gateway.executeOnWindows({ toolName: 'get_gene_details', parameters: { geneName: 'item' } })
    ).toMatchObject({
      executionStatus: 'partial',
      failed: 1,
      succeeded: 2,
      found: 1,
      notFound: 1,
    });
  });
  it('honors abort at publication and keeps committed records after a display error', async () => {
    const { manager, browser } = importer('');
    const initial = browser.currentAnnotations;
    vi.stubGlobal('ipcRenderer', {
      on() {},
      removeListener() {},
      invoke: async channel =>
        channel === 'get-file-info'
          ? { success: true, info: { name: 'x.gff', extension: '.gff', size: 100 } }
          : { success: true, data: 'chr1\ttest\tgene\t2\t4\t.\t+\t.\tID=added' },
    });
    const controller = new AbortController();
    const restore = vi.fn(async () => {
      controller.abort();
    });
    browser.chatManager = { services: { annotation: { restoreCommittedAnnotationOverlay: restore } } };
    const run = signal => manager.loadFile('/x.gff', { reportErrors: false, mergeWithExisting: true, signal });
    expect(await run(controller.signal)).toMatchObject({ status: 'cancelled' });
    expect(browser.currentAnnotations).toBe(initial);
    expect(browser.loadedFiles).toHaveLength(0);
    restore.mockResolvedValueOnce({ success: true });
    browser.updateFileInfo = () => {
      throw Error('refresh failed');
    };
    const result = await run();
    expect(result.success).toBe(true);
    expect(result.warnings[0]).toContain('refresh failed');
    expect(browser.currentAnnotations.chr1).toHaveLength(2);
    expect(browser.loadedFiles).toHaveLength(1);
  });
  it('does not charge inline media as text and reports real context rejections before transport', async () => {
    const Transcript = require('../../src/renderer/modules/chat/services/ConversationTranscriptService');
    const data = 'A'.repeat(524288);
    for (const payload of [
      {
        messages: [
          { content: [{ type: 'tool_result', content: [{ type: 'image', source: { type: 'base64', data } }] }] },
        ],
      },
      { contents: [{ parts: [{ inlineData: { mimeType: 'image/png', data } }] }] },
    ]) {
      const estimate = Transcript.estimatePayloadTokens(payload, Buffer.byteLength(JSON.stringify(payload)));
      expect(estimate).toBeGreaterThanOrEqual(1024);
      expect(estimate).toBeLessThan(1100);
    }
    const m = Object.create(LLM.prototype);
    m.fetchWithGuards = vi.fn();
    const onProviderRequest = vi.fn();
    await expect(
      m.requestHistoryPayload(
        'offline',
        {},
        'openai',
        'fixture',
        { messages: [{ role: 'user', content: 'data:image/png;base64,' + data }] },
        { contextTokenBudget: 4000, onProviderRequest },
        false,
        () => {}
      )
    ).rejects.toMatchObject({ code: 'LLM_CONTEXT_BUDGET' });
    expect(onProviderRequest.mock.calls[0][0].failure.kind).toBe('context_budget');
    await expect(
      m.requestHistoryPayload(
        'offline',
        {},
        'openai',
        'fixture',
        { messages: [{ role: 'user', content: '中文' }] },
        { contextTokenBudget: 0, maxRequestBytes: 5, onProviderRequest },
        false,
        () => {}
      )
    ).rejects.toMatchObject({ code: 'LLM_REQUEST_SIZE' });
    expect(onProviderRequest.mock.calls[1][0].failure.kind).toBe('request_size');
    expect(m.fetchWithGuards).not.toHaveBeenCalled();
  });
  it('matches full row scans at exact gaps and overlapping spans', () => {
    const genes = Array.from({ length: 300 }, (_, i) => ({
      start: (i * 137) % 613,
      end: ((i * 137) % 613) + 1 + (i % 61),
    }));
    const expected = [];
    for (const gene of [...genes].sort((a, b) => a.start - b.start)) {
      const row = expected.find(items => !items.some(item => GeneTrack.genesOverlap(gene, item)));
      if (row) row.push(gene);
      else expected.push([gene]);
    }
    expect(GeneTrack.arrangeGenesCompactly(GeneTrack, genes, [], { maxRows: 500 })).toEqual(expected);
  });
  it.each([true, false])('initializes plugins once across concurrent requests, preloaded=%s', async preloaded => {
    const ChatManager = require('../../src/renderer/modules/ChatManager');
    const chat = Object.create(ChatManager.prototype);
    const registered = vi.fn();
    class Plugins extends EventEmitter {
      async waitForInitialization() {
        this.isInitialized = true;
      }
    }
    vi.stubGlobal('PluginManagerV2', preloaded ? Plugins : undefined);
    chat.loadPluginManager = vi.fn(async () => {
      vi.stubGlobal('PluginManagerV2', Plugins);
    });
    chat.dynamicTools = {
      pluginBridge: {},
      setPluginManager: vi.fn(),
      integrationStatus: {},
      invalidatePluginCache: vi.fn(),
    };
    chat.smartExecutor = { organizer: { registerPluginTools: registered } };
    const [a, b] = await Promise.all([chat.initializePluginManager(), chat.initializePluginManager()]);
    expect(a).toBeInstanceOf(Plugins);
    expect(a).toBe(b);
    expect(chat.loadPluginManager).toHaveBeenCalledTimes(preloaded ? 0 : 1);
    expect(registered).toHaveBeenCalledTimes(1);
    a.emit('plugin-registered');
    expect(registered).toHaveBeenCalledTimes(2);
    expect(chat.dynamicTools.invalidatePluginCache).toHaveBeenCalledOnce();
  });
  it('does not expose an unready plugin manager and allows a clean retry', async () => {
    const ChatManager = require('../../src/renderer/modules/ChatManager');
    const chat = Object.create(ChatManager.prototype);
    vi.stubGlobal(
      'PluginManagerV2',
      class extends EventEmitter {
        async waitForInitialization() {
          throw Error('timed out');
        }
      }
    );
    expect(await chat.initializePluginManager()).toBeNull();
    expect(chat.pluginInitializationError).toBe('timed out');
    vi.stubGlobal(
      'PluginManagerV2',
      class extends EventEmitter {
        async waitForInitialization() {
          this.isInitialized = true;
        }
      }
    );
    chat.initializePluginManager();
    await chat.waitForPluginManager();
    expect(chat.pluginManager?.isInitialized).toBe(true);
    expect(chat.pluginInitializationError).toBeNull();
  });
});

it('prunes off-screen blocks without losing long ranges, edits, restored arrays or local projections', () => {
  const data = Array.from({ length: 8192 }, (_, i) => ({ type: 'gene', start: i * 10 + 1, end: i * 10 + 3 }));
  data[0].end = 53000;
  const viewport = { start: 51000, end: 51300 };
  const renderer = {
    getTrackSettings: () => ({}),
    isCircularModeEnabled: () => false,
    overlapsLinearViewport: vi.fn((start, end, view) => start < view.end && end > view.start),
    projectLocalGenBankFeature: GeneTrack.projectLocalGenBankFeature,
    genomeBrowser: { shouldShowGeneType: () => true },
  };
  const check = (rows, view = viewport) => {
    const visible = GeneTrack.filterGeneAnnotations(renderer, rows, view);
    const expected = rows
      .flatMap(GeneTrack.projectLocalGenBankFeature)
      .filter(row => row.start - 1 < view.end && row.end > view.start);
    expect(visible).toEqual(expected);
  };
  check(data);
  expect(renderer.overlapsLinearViewport.mock.calls.length).toBeLessThan(512);
  data[220].end = 51001;
  check(data);
  data[220].end = 2203;
  data[550].genbankLocalSegments = [{ start: 51010, end: 51020 }];
  check(data);
  check(data.concat({ start: 51100, end: 51105, type: 'gene' }));
  check(data);
  data.reverse();
  for (let i = 0; i < 20; i++) {
    const start = (i * 9323) % 80000;
    check(data, { start, end: start + 800 });
  }
  check(data, { start: 0, end: 90000 });
});

it('settles pending requests once on main navigation and ignores subframe activity', async () => {
  const { gateway } = await target();
  const owner = Object.assign(new EventEmitter(), { send() {} });
  const other = Object.assign(new EventEmitter(), { send() {} });
  const send = webContents => gateway.sendToWindow({ webContents }, { toolName: 'get_current_state', timeoutMs: 2000 });
  const calls = [send(owner), send(owner), send(other)];
  owner.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
  owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  expect(gateway.pending.size).toBe(3);
  expect(owner.listenerCount('did-start-navigation')).toBe(1);
  owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  expect(gateway.pending.size).toBe(1);
  expect(owner.listenerCount('did-start-navigation')).toBe(0);
  other.emit('render-process-gone');
  expect((await Promise.allSettled(calls)).every(x => x.reason?.code === 'WINDOW_TARGET_UNAVAILABLE')).toBe(true);
  expect(gateway.pending.size).toBe(0);
});
