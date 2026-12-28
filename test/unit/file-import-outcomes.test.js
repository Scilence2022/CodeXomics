import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const FileManager = require('../../src/renderer/modules/FileManager.js');
const ReadsManager = require('../../src/renderer/modules/ReadsManager.js');
require('../../src/renderer/modules/chat/services/FileOperationService.js');

function createImportFixture(ipc) {
  vi.stubGlobal('ipcRenderer', {
    on: vi.fn(),
    removeListener: vi.fn(),
    invoke: vi.fn(ipc),
  });
  const browser = {
    loadedGenomePath: '/previous.gbk',
    loadedGenomeSourceSha256: 'old-digest',
    currentSequence: { previous: 'ACGT' },
    currentAnnotations: { previous: [{ type: 'gene' }] },
    loadedOperons: [{ name: 'operon' }],
    showLoading: vi.fn(),
    showNotification: vi.fn(),
    updateStatus: vi.fn(),
    populateChromosomeSelect: vi.fn(),
  };
  const manager = new FileManager(browser);
  manager.currentFile = { path: browser.loadedGenomePath };
  browser.fileManager = manager;
  const service = new window.FileOperationService({ app: browser });
  service.app = browser;
  service.validateFilePath = vi.fn();
  return { browser, manager, service };
}

describe('file import outcomes', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows distinct recent genomes only after initialization and clears just the history', async () => {
    const { browser, manager } = createImportFixture();
    document.body.innerHTML = `<section id="welcomeRecents" hidden>
      <button id="clearRecentGenomes"></button><div id="recentGenomeList"></div></section>`;
    const recent = ['/work/<tag>.gbk', '/work/<tag>.gbk', '/reads.bam', '/ref/a.fa.gz', '/b.gb', '/c.fa'];
    const config = { waitForInit: vi.fn(), get: vi.fn(() => recent), updateRecentGenomes: vi.fn() };
    browser.configManager = config;
    const setup = manager.setupRecentGenomes();
    expect(config.get).not.toHaveBeenCalled();
    await setup;
    expect(document.querySelector('#welcomeRecents').hidden).toBe(false);
    expect([...document.querySelectorAll('#recentGenomeList span')].map(el => el.textContent)).toEqual([
      '<tag>.gbk', 'a.fa.gz', 'b.gb',
    ]);
    expect(document.querySelector('#recentGenomeList tag')).toBeNull();
    document.querySelector('#clearRecentGenomes').click();
    await Promise.resolve();
    expect(config.updateRecentGenomes).toHaveBeenCalledWith(null);
    expect(document.querySelector('#welcomeRecents').hidden).toBe(true);
    document.body.replaceChildren();
  });

  it('reconfirms expired access with the file picker and never loads on cancellation', async () => {
    const { manager } = createImportFixture(async () => ({ success: false }));
    const showOpenFileDialog = vi.fn(async () => ({ canceled: true }));
    vi.stubGlobal('electronAPI', { showOpenFileDialog });
    manager.loadFile = vi.fn();
    await manager.openRecentGenome('/old.gbk');
    expect(showOpenFileDialog).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: '/old.gbk' }));
    expect(manager.loadFile).not.toHaveBeenCalled();
    expect(ipcRenderer.invoke.mock.calls).toEqual([['get-file-info', '/old.gbk']]);
  });

  it('uses the normal genome loader for an accessible recent file', async () => {
    const { manager } = createImportFixture(async () => ({ success: true, info: { isFile: true } }));
    manager.tryOpenInNewTab = vi.fn(async () => false);
    manager.loadFile = vi.fn();
    await manager.openRecentGenome('/current.gbk');
    expect(manager.loadFile).toHaveBeenCalledWith('/current.gbk', { expectedGenomeFormat: 'auto' });
  });

  it('activates an existing plasmid without reading it or changing the requesting view', async () => {
    const { browser, manager } = createImportFixture();
    browser.plasmidView = { openLoadedPlasmid: vi.fn() };
    const finishGenomeOpen = vi.fn();
    vi.stubGlobal('electronAPI', {
      beginGenomeOpen: async () => ({ success: true, reused: true, windowId: 'other' }),
      finishGenomeOpen,
    });
    await expect(manager.loadPlasmidFile('/other.gbk')).resolves.toMatchObject({ status: 'activated' });
    expect(ipcRenderer.invoke).not.toHaveBeenCalled();
    expect(browser.plasmidView.openLoadedPlasmid).not.toHaveBeenCalled();
    expect(browser.loadedGenomePath).toBe('/previous.gbk');
    expect(finishGenomeOpen).toHaveBeenCalledOnce();
  });

  it('returns the loaded genome identity from the target renderer', async () => {
    const { browser, manager, service } = createImportFixture();
    manager.loadFile = async () => {
      browser.currentGenomeName = 'canonical.gbk';
      return { success: true };
    };
    await expect(service.loadGenomeFile({ filePath: '/alias.gbk' })).resolves.toMatchObject({
      success: true,
      genomeName: 'canonical.gbk',
    });
  });

  it('returns large file approval requirements without showing confirm or modifying the genome', async () => {
    vi.stubGlobal('confirm', vi.fn());
    const { browser, service } = createImportFixture(async () => ({
      success: true,
      info: { name: 'large.gbk', extension: '.gbk', size: 51 * 1024 * 1024 },
    }));
    expect(await service.loadGenomeFile({ filePath: '/large.gbk' })).toMatchObject({
      success: false,
      code: 'APPROVAL_REQUIRED',
      fileSizeMB: 51,
      streamingThreshold: 50,
    });
    expect(window.confirm).not.toHaveBeenCalled();
    expect(browser.loadedGenomePath).toBe('/previous.gbk');
    expect(browser.showLoading).toHaveBeenLastCalledWith(false);
  });

  it('reports a read failure to ChatBox and keeps the prior source and operons', async () => {
    const { browser, manager, service } = createImportFixture(async channel => {
      if (channel === 'get-file-info') {
        return { success: true, info: { name: 'new.gbk', extension: '.gbk', size: 100 } };
      }
      throw new Error('File disappeared');
    });

    await expect(service.loadGenomeFile({ filePath: '/new.gbk' })).resolves.toMatchObject({
      success: false,
      error: 'File disappeared',
    });
    expect(manager.currentFile.path).toBe('/previous.gbk');
    expect(browser.loadedOperons).toEqual([{ name: 'operon' }]);
    expect(ipcRenderer.removeListener).toHaveBeenCalledWith('file-read-progress', expect.any(Function));
  });

  it('rejects a second import during overlay verification and restores the previous genome on failure', async () => {
    let rejectOverlay;
    let startedOverlay;
    const pendingOverlay = new Promise((_, reject) => {
      rejectOverlay = reject;
    });
    const enteredOverlay = new Promise(resolve => {
      startedOverlay = resolve;
    });
    const { browser, manager } = createImportFixture(async channel => {
      if (channel === 'get-file-info') {
        return { success: true, info: { name: 'new.gbk', extension: '.gbk', size: 100 } };
      }
      return {
        success: true,
        data: 'LOCUS       new 4 bp DNA linear\nORIGIN\n        1 tgca\n//\n',
        sourceSha256: 'new-digest',
      };
    });
    browser.chatManager = {
      services: {
        annotation: {
          restoreCommittedAnnotationOverlay() {
            startedOverlay();
            return pendingOverlay;
          },
        },
      },
    };
    const first = manager.loadFile('/new.gbk', { reportErrors: false });
    await enteredOverlay;
    await expect(manager.loadFile('/other.gbk', { reportErrors: false })).resolves.toMatchObject({ status: 'busy' });
    rejectOverlay(new Error('Cannot restore overlay'));
    await expect(first).resolves.toMatchObject({ success: false, error: 'Cannot restore overlay' });
    expect(manager.currentFile.path).toBe('/previous.gbk');
    expect(browser.currentSequence).toEqual({ previous: 'ACGT' });
    expect(browser.loadedGenomePath).toBe('/previous.gbk');
    expect(browser.loadedGenomeSourceSha256).toBe('old-digest');
    expect(browser.populateChromosomeSelect).not.toHaveBeenCalled();
  });

  it('keeps the previous workspace when a GenBank import is cancelled during overlay replay', async () => {
    const controller = new AbortController();
    const { browser, manager, service } = createImportFixture(async channel =>
      channel === 'get-file-info'
        ? { success: true, info: { name: 'new.gbk', extension: '.gbk', size: 100 } }
        : {
            success: true,
            data: 'LOCUS       new 4 bp DNA linear\nORIGIN\n        1 tgca\n//\n',
            sourceSha256: 'new-digest',
          }
    );
    browser.chatManager = {
      services: {
        annotation: {
          async restoreCommittedAnnotationOverlay(beforePublish) {
            expect(browser.loadedGenomePath).toBe('/new.gbk');
            controller.abort(new Error('MCP request cancelled'));
            expect(beforePublish).toThrow('MCP request cancelled');
          },
        },
      },
    };

    await expect(
      service.loadGenomeFile({ filePath: '/new.gbk', __executionContext: { signal: controller.signal } })
    ).resolves.toMatchObject({ success: false, status: 'cancelled', error: 'MCP request cancelled' });
    expect(manager.currentFile.path).toBe('/previous.gbk');
    expect(browser.loadedGenomePath).toBe('/previous.gbk');
    expect(browser.loadedGenomeSourceSha256).toBe('old-digest');
    expect(browser.currentSequence).toEqual({ previous: 'ACGT' });
    expect(browser.populateChromosomeSelect).not.toHaveBeenCalled();
  });

  it('does not publish a FASTA genome whose request deadline elapsed during the file read', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(100);
    try {
      const { browser, service } = createImportFixture(async channel => {
        if (channel === 'get-file-info') {
          return { success: true, info: { name: 'new.fa', extension: '.fa', size: 12 } };
        }
        now.mockReturnValue(200);
        return { success: true, data: '>new\r\nACGT', sourceSha256: 'new-digest' };
      });

      await expect(
        service.loadGenomeFile({ filePath: '/new.fa', __executionContext: { requestDeadline: 200 } })
      ).resolves.toMatchObject({ success: false, status: 'cancelled', error: expect.stringContaining('deadline') });
      expect(browser.loadedGenomePath).toBe('/previous.gbk');
      expect(browser.currentSequence).toEqual({ previous: 'ACGT' });
      expect(browser.populateChromosomeSelect).not.toHaveBeenCalled();
      expect(ipcRenderer.removeListener).toHaveBeenCalledWith('file-read-progress', expect.any(Function));
    } finally {
      now.mockRestore();
    }
  });

  it('imports all FASTA records with CRLF and a final line without a newline', async () => {
    const { browser, manager } = createImportFixture(async () => {});
    manager.currentFile = { path: '/new.fa', data: '>first label\r\nac\r\ngt\r\n>last\r\ntgca' };
    browser.selectChromosome = vi.fn();
    manager.updateLoadedFilesList = vi.fn();

    await manager.parseFasta();
    expect(browser.currentSequence).toEqual({ first: 'ACGT', last: 'TGCA' });
    expect(browser.selectChromosome).toHaveBeenCalledWith('first');
  });

  it('rejects another data type before a direct genome import reads or changes the workspace', async () => {
    const { browser, service } = createImportFixture(async () => ({
      success: true,
      info: { name: 'variants.vcf', extension: '.vcf', size: 40 },
    }));
    await expect(service.loadGenomeFile({ filePath: '/variants.vcf' })).resolves.toMatchObject({
      success: false,
      error: 'Expected a FASTA or GenBank genome file',
    });
    expect(browser.loadedGenomePath).toBe('/previous.gbk');
    expect(ipcRenderer.invoke).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['loadAnnotationFile', 'genome.gbk.gz', '.gz', 'annotation'],
    ['loadVariantFile', 'track.wig', '.wig', 'variant'],
    ['loadReadsFile', 'variants.vcf', '.vcf', 'reads'],
    ['loadWigTracks', 'annotation.gff3', '.gff3', 'track'],
  ])('rejects mismatched extensions before %s reads or changes the workspace', async (tool, name, extension, group) => {
    const { browser, service } = createImportFixture(async () => ({
      success: true,
      info: { name, extension, size: 40 },
    }));
    await expect(service[tool]({ filePath: `/${name}` })).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining(`Expected a ${group} file`),
    });
    expect(browser.loadedGenomePath).toBe('/previous.gbk');
    expect(ipcRenderer.invoke).toHaveBeenCalledTimes(1);
  });

  it('reports unrecognized WIG content without adding a track', async () => {
    const { browser, manager, service } = createImportFixture(async channel =>
      channel === 'get-file-info'
        ? { success: true, info: { name: 'bad.wig', extension: '.wig', size: 32 } }
        : { success: true, data: 'unrecognized track contents' }
    );
    const original = { stable: { name: 'stable' } };
    browser.currentWIGTracks = original;
    await expect(service.loadWigTracks({ filePath: '/bad.wig' })).resolves.toMatchObject({
      success: false,
      error: 'No WIG track or step declaration found',
    });
    expect(browser.currentWIGTracks).toBe(original);
    expect(manager.currentFile.path).toBe('/previous.gbk');
  });

  it('loads valid compressed WIG files in a batch and reports mismatched members', async () => {
    const { browser, manager, service } = createImportFixture(async (channel, filePath) => {
      if (channel === 'get-file-info') {
        return { success: true, info: { name: filePath.slice(1), extension: '.gz', size: 32 } };
      }
      return { success: true, data: 'fixedStep chrom=chr1 start=1 step=1\n2\n' };
    });
    browser.updateFileInfo = vi.fn();
    browser.hideWelcomeScreen = vi.fn();
    manager.autoEnableTracksForFileType = vi.fn();
    const select = document.createElement('select');
    select.id = 'chromosomeSelect';
    document.body.append(select);
    try {
      await expect(service.loadWigTracks({ filePaths: ['/variants.vcf.gz', '/track.wig.gz'] })).resolves.toMatchObject({
        success: false,
        status: 'partial',
        successCount: 1,
        results: [
          { file: 'variants.vcf.gz', status: 'error', error: expect.stringContaining('Expected a track file') },
          { file: 'track.wig.gz', status: 'success', tracks: 1 },
        ],
      });
      expect(browser.currentWIGTracks.Default_Track.data.chr1).toEqual([{ start: 0, end: 1, value: 2 }]);
      expect(ipcRenderer.invoke).not.toHaveBeenCalledWith('read-file', '/variants.vcf.gz');
    } finally {
      select.remove();
    }
  });

  it('opens BedGraph through the normal file loader with named tracks and half-open intervals', async () => {
    const { browser, manager } = createImportFixture(async channel =>
      channel === 'get-file-info'
        ? { success: true, info: { name: 'coverage.bedGraph', extension: '.bedGraph', size: 170 } }
        : {
            success: true,
            data: [
              'browser position chr1:1-20',
              '# Comment',
              'track type=bedGraph name="Coverage signal" color=12,34,56',
              'chr1 10 20 -2.5',
              'chr1\t0\t5\t1e-2',
              'chr2 1 2 0',
              'track type=bedGraph name="Coverage signal"',
              'chr1 5 6 +3.5',
            ].join('\r\n'),
          }
    );
    browser.updateFileInfo = vi.fn();
    browser.hideWelcomeScreen = vi.fn();
    browser.updateVisibleTracks = vi.fn();
    browser.visibleTracks = new Set();
    browser.viewManager = { onAdditionalFileLoaded: vi.fn() };

    await expect(manager.loadFile('/coverage.bedGraph', { reportErrors: false })).resolves.toMatchObject({
      success: true,
    });
    expect(browser.wigTrackOrder).toEqual(['Coverage signal', 'Coverage signal_1']);
    expect(browser.visibleTracks.has('wigTracks')).toBe(true);
    expect(browser.currentWIGTracks['Coverage signal']).toMatchObject({
      type: 'bedGraph',
      color: '12,34,56',
      data: {
        chr1: [
          { start: 0, end: 5, value: 0.01 },
          { start: 10, end: 20, value: -2.5 },
        ],
        chr2: [{ start: 1, end: 2, value: 0 }],
      },
    });
    expect(browser.currentWIGTracks['Coverage signal_1'].data.chr1).toEqual([{ start: 5, end: 6, value: 3.5 }]);
    expect(browser.viewManager.onAdditionalFileLoaded).toHaveBeenCalledWith(
      'wig',
      browser.currentWIGTracks,
      '/coverage.bedGraph'
    );
    expect(browser.loadedFiles).toMatchObject([{ name: 'coverage.bedGraph', type: 'BedGraph' }]);
  });

  it('mixes compressed BedGraph and WIG in a batch and keeps malformed BedGraph out of the workspace', async () => {
    const files = {
      '/signal.bdg.gz': 'chr1 0 10 -1',
      '/signal.wig': 'track name=signal\nfixedStep chrom=chr1 start=1 step=1\n2',
      '/invalid.bedgraph': 'chr1 0 1 3\nchr1 1 2 Infinity',
    };
    const { browser, manager, service } = createImportFixture(async (channel, filePath) =>
      channel === 'get-file-info'
        ? { success: true, info: { name: filePath.slice(1), extension: filePath.match(/\.[^.]+$/)[0], size: 32 } }
        : { success: true, data: files[filePath] }
    );
    browser.updateFileInfo = vi.fn();
    browser.hideWelcomeScreen = vi.fn();
    manager.autoEnableTracksForFileType = vi.fn();

    expect(Object.keys(files).every(FileManager.isQuantitativeTrackFile)).toBe(true);
    await expect(service.loadWigTracks({ filePaths: Object.keys(files) })).resolves.toMatchObject({
      success: false,
      status: 'partial',
      successCount: 2,
      results: [
        { file: 'signal.bdg.gz', status: 'success', tracks: 1 },
        { file: 'signal.wig', status: 'success', tracks: 1 },
        { file: 'invalid.bedgraph', status: 'error', error: expect.stringContaining('line 2') },
      ],
    });
    expect(browser.wigTrackOrder).toEqual(['signal', 'signal_1']);
    expect(browser.currentWIGTracks.signal.data.chr1).toEqual([{ start: 0, end: 10, value: -1 }]);
    expect(browser.currentWIGTracks.signal_1.data.chr1).toEqual([{ start: 0, end: 1, value: 2 }]);
    expect(manager.currentFile.path).toBe('/signal.wig');
    expect(browser.loadedFiles).toMatchObject([{ type: 'BedGraph' }, { type: 'WIG' }]);
  });

  it('reports malformed operon data and honors an explicit format for files with another extension', async () => {
    let data = '{bad json';
    const { browser, service } = createImportFixture(async channel =>
      channel === 'get-file-info'
        ? { success: true, info: { name: 'regulon.txt', extension: '.txt' } }
        : { success: true, data }
    );
    const parameters = { filePath: '/regulon.txt', format: 'json' };

    await expect(service.loadOperonFile(parameters)).resolves.toMatchObject({
      success: false,
      status: 'failed',
      error: expect.stringContaining('JSON parsing error'),
    });
    expect(browser.loadedOperons).toEqual([{ name: 'operon' }]);
    expect(browser.showNotification).not.toHaveBeenCalled();

    data = '[{"name":"new-operon","start":1,"end":5}]';
    await expect(service.loadOperonFile(parameters)).resolves.toMatchObject({
      success: true,
      status: 'loaded',
      count: 1,
      format: 'json',
    });
    expect(browser.loadedOperons).toMatchObject([{ name: 'new-operon', start: 1, end: 5 }]);
  });

  it('does not publish operons when the calling request is cancelled while reading', async () => {
    const controller = new AbortController();
    const { browser, manager, service } = createImportFixture(async channel => {
      if (channel === 'get-file-info') return { success: true, info: { extension: '.json', name: 'operons.json' } };
      controller.abort(new Error('MCP request cancelled'));
      return { success: true, data: '[{"name":"too-late"}]' };
    });

    await expect(
      service.loadOperonFile({ filePath: '/operons.json', __executionContext: { signal: controller.signal } })
    ).resolves.toMatchObject({ success: false, status: 'cancelled', error: 'MCP request cancelled' });
    expect(browser.loadedOperons).toEqual([{ name: 'operon' }]);
    expect(manager.isLoadingFile).toBe(false);
  });

  it('applies display sampling on each read-cache hit and separates filter settings', async () => {
    const reads = Array.from({ length: 1200 }, (_, i) => ({ id: i, start: 1, end: 5 }));
    const manager = new ReadsManager({});
    manager.rawReadsData = 'fixture';
    manager.loadReadsForRegion = vi.fn(async () => reads);
    const sampled = await manager.getReadsForRegion('chr', 0, 10, { enableSampling: true, samplingThreshold: 1000 });
    const full = await manager.getReadsForRegion('chr', 0, 10, { enableSampling: false });
    expect(sampled).toHaveLength(240);
    expect(full).toHaveLength(1200);
    expect(manager.loadReadsForRegion).toHaveBeenCalledTimes(1);
    await manager.getReadsForRegion('chr', 0, 10, { ignoreChromosome: true });
    expect(manager.loadReadsForRegion).toHaveBeenCalledTimes(2);
  });
});
