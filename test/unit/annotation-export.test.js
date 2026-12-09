import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const renderer = path.join(process.cwd(), 'src/renderer');
const annotationScripts = new Set([
  '../shared/genome-file-formats.js',
  'modules/FileManager.js',
  'modules/export/AnnotationExporter.js',
  'modules/ExportManager.js',
  'modules/chat/services/FileOperationService.js',
]);

function createHarness() {
  const files = new Map();
  const electronAPI = {
    async writeFile(filePath, content) {
      files.set(filePath, content);
      return { success: true, filePath };
    },
  };
  const sandbox = vm.createContext({
    window: { electronAPI },
    document: { getElementById: id => (id === 'chromosomeSelect' ? { value: '' } : null) },
    localStorage: { getItem: () => null },
    console: { log: vi.fn(), error: vi.fn() },
    ipcRenderer: {
      on: vi.fn(),
      removeListener: vi.fn(),
      async invoke(channel, filePath) {
        const data = files.get(filePath);
        if (channel === 'get-file-info') {
          return {
            success: true,
            info: {
              name: path.basename(filePath),
              path: filePath,
              extension: path.extname(filePath),
              size: data.length,
            },
          };
        }
        if (channel === 'read-file') return { success: true, data };
        throw new Error(`Unexpected IPC call: ${channel}`);
      },
    },
  });

  // Execute the real scripts in Electron's renderer order without a Node
  // CommonJS loader, so a missing script tag also fails the test.
  const html = readFileSync(path.join(renderer, 'index.html'), 'utf8');
  for (const [, src] of html.matchAll(/<script defer src="([^"]+)"/g)) {
    if (annotationScripts.has(src)) vm.runInContext(readFileSync(path.join(renderer, src), 'utf8'), sandbox);
  }
  const FileManager = vm.runInContext('FileManager', sandbox);
  const { ExportManager, FileOperationService } = sandbox.window;
  const app = {
    currentAnnotations: {},
    visibleTracks: new Set(),
    updateVisibleTracks: vi.fn(),
    updateStatus: vi.fn(),
    showLoading: vi.fn(),
    updateFileInfo: vi.fn(),
    hideWelcomeScreen: vi.fn(),
  };
  const manager = new FileManager(app);
  const ui = new ExportManager(app);
  const chat = new FileOperationService(app, {});
  ui.downloadFile = vi.fn();
  const importAnnotation = (filePath, content) => {
    files.set(filePath, content);
    return manager.loadFile(filePath, {
      expectedFileGroup: 'annotation',
      mergeWithExisting: true,
      reportErrors: false,
    });
  };

  return { app, ui, chat, files, importAnnotation };
}

describe('annotation import and export', () => {
  it('preserves GFF3 phase zero, strands and escaped qualifiers through both export paths', async () => {
    const { app, ui, chat, files, importAnnotation } = createHarness();
    const gff = [
      '##gff-version 3',
      'chr%201\t.\tgene\t1\t20\t.\t.\t.\tID=a%2Cb',
      'chr%201\t.\tgene\t1\t20\t2.5\t+\t.\tID=b',
      'chr%201\tref%25test\tCDS\t4\t9\t0\t-\t0\tParent=a%2Cb,b;Name="α+name";Note=x%25%3B%3D%26%2C%09%0A%0D;custom=',
      'chr%201\t.\tregion\t1\t20\t.\t?\t.\t.',
      '',
    ].join('\n');
    const loaded = await importAnnotation('/tmp/synthetic.gff3', gff);
    expect(loaded).toMatchObject({ success: true });
    expect(app.currentAnnotations['chr 1'][2]).toMatchObject({
      score: 0,
      phase: 0,
      strand: -1,
      qualifiers: { Parent: 'a,b,b', Name: '"α+name"', Note: 'x%;=&,\t\n\r' },
    });

    ui.exportAsGFF();
    expect(ui.downloadFile).toHaveBeenCalledWith(gff, 'features.gff3', 'text/plain');
    const filename = '/tmp/chat.gff3';
    const result = await chat.exportGffAnnotations({ filename });
    expect(result).toMatchObject({ success: true, total_features: 4, feature_types: ['gene', 'CDS', 'region'] });
    expect(files.get(filename)).toBe(gff);
  });

  it('writes standard GFF3 feature fields for annotations not loaded from GFF', async () => {
    const { app, ui, chat, files } = createHarness();
    app.currentAnnotations.chr1 = [
      {
        type: 'CDS',
        start: 3,
        end: 10,
        strand: '-1',
        score: '0',
        attributes: { ID: 'row-1', custom_key: 'one,two' },
        qualifiers: { codon_start: '2', note: 'synth;etic', db_xref: ['fixture:A,B', 'fixture:C'] },
      },
      { type: 'region', start: 1, end: 30, strand: null },
    ];
    const expected = [
      '##gff-version 3',
      'chr1\t.\tCDS\t3\t10\t0\t-\t1\tID=row-1;custom_key=one%2Ctwo;codon_start=2;db_xref=fixture:A%2CB,fixture:C;Note=synth%3Betic',
      'chr1\t.\tregion\t1\t30\t.\t.\t.\t.',
      '',
    ].join('\n');
    ui.exportAsGFF();
    expect(ui.downloadFile).toHaveBeenCalledWith(expected, 'features.gff3', 'text/plain');
    await chat.exportGffAnnotations({ filename: '/tmp/chat.gff3' });
    expect(files.get('/tmp/chat.gff3')).toBe(expected);
  });

  it('preserves imported BED name, coordinates, score, strand and block metadata in requested variants', async () => {
    const { ui, chat, files, importAnnotation } = createHarness();
    const bed = 'chr1\t0\t10\tsynthetic gap\t0\t-\t2\t8\t12,34,56\t2\t3,4,\t0,6,\n';
    expect(await importAnnotation('/tmp/synthetic.bed', bed)).toMatchObject({ success: true });
    const bed6 = 'chr1\t0\t10\tsynthetic gap\t0\t-\n';
    ui.exportAsBED();
    expect(ui.downloadFile).toHaveBeenCalledWith(
      'track name="Genome Features" description="Exported genome features"\n' + bed6,
      'features.bed',
      'text/plain'
    );

    const cases = [
      ['bed3', 'chr1\t0\t10\n'],
      ['bed6', bed6],
      ['bed9', 'chr1\t0\t10\tsynthetic gap\t0\t-\t2\t8\t12,34,56\n'],
      ['bed12', 'chr1\t0\t10\tsynthetic gap\t0\t-\t2\t8\t12,34,56\t2\t3,4\t0,6\n'],
    ];
    for (const [format, expected] of cases) {
      const filename = `/tmp/${format}.bed`;
      const result = await chat.exportBedFormat({ filename, bed_format: format, feature_types: ['all'] });
      expect(result).toMatchObject({ success: true, exported_count: 1, bed_format: format });
      expect(files.get(filename)).toBe(expected);
    }
  });

  it('does not invent a strand and writes BED scores as integers in range', async () => {
    const { app, chat, files } = createHarness();
    app.currentAnnotations.chr1 = [
      { type: 'gene', start: 1, end: 3, name: 'a\tb\nc', score: -1, strand: 0 },
      { type: 'gene', start: 4, end: 6, id: 'next', score: 2000, strand: 1 },
      { type: 'gene', start: 7, end: 9, score: 25.7, strand: '?' },
    ];
    await chat.exportBedFormat({ filename: '/tmp/scores.bed' });
    expect(files.get('/tmp/scores.bed')).toBe(
      'chr1\t0\t3\ta b c\t0\t.\nchr1\t3\t6\tnext\t1000\t+\nchr1\t6\t9\tgene\t26\t.\n'
    );
  });
});
