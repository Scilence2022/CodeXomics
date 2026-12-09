import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { createRequire } from 'node:module';

const ExportManager = createRequire(import.meta.url)('../../src/renderer/modules/ExportManager.js');

const FILE_OPERATION_SERVICE = path.join(process.cwd(), 'src/renderer/modules/chat/services/FileOperationService.js');
const ANNOTATION_EXPORTER = path.join(process.cwd(), 'src/renderer/modules/export/AnnotationExporter.js');

function loadFileOperationService(electronAPI) {
  const sandbox = { window: { electronAPI }, console, process };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(ANNOTATION_EXPORTER, 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(FILE_OPERATION_SERVICE, 'utf8'), sandbox);
  return sandbox.window.FileOperationService;
}

function createHarness({ benchmark = false, dialogResult = { canceled: true } } = {}) {
  const calls = { writeFile: [], showSaveDialog: [] };
  const electronAPI = {
    async writeFile(filePath, content) {
      calls.writeFile.push({ filePath, content });
      return { success: true, filePath };
    },
    async showSaveDialog(options) {
      calls.showSaveDialog.push(options);
      return dialogResult;
    },
  };

  const sequence = 'ATGAAACGCATTAGCACCACCATTACCACCACCATCACCATTACCACAGGTAACGGTGCGGGCTGA';
  const features = [
    { type: 'gene', start: 1, end: sequence.length, strand: '+', attributes: { name: 'thrL' } },
    {
      type: 'CDS',
      start: 1,
      end: sequence.length,
      strand: '+',
      attributes: { name: 'thrL' },
      name: 'thrL',
      qualifiers: { translation: 'MKRISTTITTTITTGNGAG' },
    },
  ];
  const app = {
    currentSequence: { U00096: sequence },
    currentAnnotations: { U00096: features },
  };
  app.exportManager = new ExportManager(app);
  const chatManager = {
    benchmarkAutomationActive: benchmark,
    getCurrentState: () => ({
      currentChromosome: 'U00096',
      currentPosition: { start: 1, end: sequence.length },
      sequenceLength: sequence.length,
    }),
    showNotification: () => {},
  };

  const FileOperationService = loadFileOperationService(electronAPI);
  return { service: new FileOperationService(app, chatManager), calls };
}

function loadExportDataClass() {
  const source = fs.readFileSync(path.join(process.cwd(), 'src/renderer/modules/ChatManager.js'), 'utf8');
  const start = source.indexOf('  async exportData(params = {}) {');
  const end = source.indexOf('\n  /**\n   * Open the export configuration dialog', start);
  if (start === -1 || end === -1) throw new Error('Unable to extract ChatManager.exportData');
  const methods = source.slice(start, end);
  // eslint-disable-next-line no-new-func -- loads the real source methods into an isolated class
  return new Function(`return class ExportDataSupport {\n${methods}\n}`)();
}

const EXPORT_TOOLS = [
  { method: 'exportFastaSequence', file: 'exported_sequences.fasta' },
  { method: 'exportGenBankFormat', file: 'exported_data.gbk' },
  { method: 'exportGffAnnotations', file: 'exported_annotations.gff3' },
  { method: 'exportBedFormat', file: 'exported_features.bed' },
  { method: 'exportCdsFasta', file: 'exported_cds.fasta' },
  { method: 'exportProteinFasta', file: 'exported_proteins.fasta' },
  { method: 'exportCurrentViewFasta', file: 'exported_region.fasta' },
];

describe('export tools never block on a save dialog', () => {
  EXPORT_TOOLS.forEach(({ method, file }) => {
    it(`${method} writes directly when auto_save and a filename are given`, async () => {
      const { service, calls } = createHarness();
      const filename = `/tmp/exported_files/${file}`;

      const result = await service[method]({ auto_save: true, filename, feature_types: ['all'] });

      expect(result.success).toBe(true);
      expect(calls.showSaveDialog).toHaveLength(0);
      expect(calls.writeFile.map(call => call.filePath)).toEqual([filename]);
      expect(result.file_path).toBe(filename);
    });

    it(`${method} writes directly when only a filename is given`, async () => {
      const { service, calls } = createHarness();
      const filename = `/tmp/exported_files/${file}`;

      await service[method]({ filename, feature_types: ['all'] });

      expect(calls.showSaveDialog).toHaveLength(0);
      expect(calls.writeFile.map(call => call.filePath)).toEqual([filename]);
    });

    it(`${method} fails fast instead of opening a dialog during benchmark automation`, async () => {
      const { service, calls } = createHarness({ benchmark: true });

      await expect(service[method]({ feature_types: ['all'] })).rejects.toThrow(
        /requires an explicit filename \(or auto_save\) during benchmark automation/
      );
      expect(calls.showSaveDialog).toHaveLength(0);
      expect(calls.writeFile).toHaveLength(0);
    });

    it(`${method} reports failure when the interactive save dialog is canceled`, async () => {
      const { service, calls } = createHarness({ dialogResult: { canceled: true } });

      await expect(service[method]({ feature_types: ['all'] })).rejects.toThrow(/export canceled/);
      expect(calls.showSaveDialog).toHaveLength(1);
      expect(calls.writeFile).toHaveLength(0);
    });
  });

  it('leaves the destination untouched if MCP cancels while the save dialog is open', async () => {
    let closeDialog;
    const dialogResult = new Promise(resolve => {
      closeDialog = resolve;
    });
    const { service, calls } = createHarness({ dialogResult });
    const controller = new AbortController();
    const exportTask = service.exportGenBankFormat({ __executionContext: { signal: controller.signal } });
    expect(calls.showSaveDialog).toHaveLength(1);
    controller.abort();
    closeDialog({ filePath: '/tmp/exported_files/cancelled.gbk' });
    await expect(exportTask).rejects.toThrow(/abort/i);
    expect(calls.writeFile).toHaveLength(0);
  });

  it('routes export_data through the same non-interactive export path', async () => {
    const { service, calls } = createHarness();
    const ExportDataSupport = loadExportDataClass();
    const manager = new ExportDataSupport();
    manager.services = { file: service };

    const formats = [
      ['genbank', '/tmp/exported_files/exported_data.gbk', 'export_genbank_format'],
      ['gff3', '/tmp/exported_files/exported_annotations.gff3', 'export_gff_annotations'],
      ['bed', '/tmp/exported_files/exported_features.bed', 'export_bed_format'],
      ['fasta', '/tmp/exported_files/exported_sequences.fasta', 'export_fasta_sequence'],
    ];

    for (const [format, filename, delegate] of formats) {
      const result = await manager.exportData({ format, filename, auto_save: true, feature_types: ['all'] });
      expect(result.success).toBe(true);
      expect(result.tool).toBe('export_data');
      expect(result.delegated_tool).toBe(delegate);
      expect(result.file_path).toBe(filename);
    }

    expect(calls.showSaveDialog).toHaveLength(0);
    expect(calls.writeFile.map(call => call.filePath)).toEqual(formats.map(([, filename]) => filename));
  });

  it('export_data fails fast during benchmark automation instead of opening a dialog', async () => {
    const { service, calls } = createHarness({ benchmark: true });
    const ExportDataSupport = loadExportDataClass();
    const manager = new ExportDataSupport();
    manager.services = { file: service };

    await expect(manager.exportData({})).rejects.toThrow(/during benchmark automation/);
    expect(calls.showSaveDialog).toHaveLength(0);
  });

  it('export_data returns a region FASTA inline when no destination is given', async () => {
    const { service, calls } = createHarness();
    const ExportDataSupport = loadExportDataClass();
    const manager = new ExportDataSupport();
    manager.services = { file: service };
    manager.app = { getSequenceForRegion: async () => 'ATGAAACGC' };

    const result = await manager.exportData({ format: 'fasta', chromosome: 'U00096', start: 1, end: 9 });

    expect(result.content).toBe('>U00096:1-9\nATGAAACGC\n');
    expect(calls.showSaveDialog).toHaveLength(0);
    expect(calls.writeFile).toHaveLength(0);
  });

  it('export_data writes a region FASTA when a destination is given', async () => {
    const { service, calls } = createHarness();
    const ExportDataSupport = loadExportDataClass();
    const manager = new ExportDataSupport();
    manager.services = { file: service };
    manager.app = { getSequenceForRegion: async () => 'ATGAAACGC' };

    const result = await manager.exportData({
      format: 'fasta',
      chromosome: 'U00096',
      start: 1,
      end: 9,
      filename: '/tmp/exported_files/region.fasta',
      auto_save: true,
    });

    expect(result.file_path).toBe('/tmp/exported_files/region.fasta');
    expect(calls.showSaveDialog).toHaveLength(0);
    expect(calls.writeFile.map(call => call.filePath)).toEqual(['/tmp/exported_files/region.fasta']);
  });

  it('writes qualifiers and honors GenBank feature and sequence controls', async () => {
    const { service, calls } = createHarness();
    const filename = '/tmp/exported_files/genome.gbk';
    await service.exportGenBankFormat({ filename, include_sequence: false });
    expect(calls.writeFile[0].content).toContain('/translation="MKRISTTITTTITTGNGAG"');
    expect(calls.writeFile[0].content).not.toContain('ORIGIN');

    const result = await service.exportGenBankFormat({ filename, include_features: false });
    expect(result.total_features).toBe(0);
    expect(calls.writeFile[1].content).toContain('ORIGIN');
    expect(calls.writeFile[1].content).not.toContain('CDS');
  });

  it('still offers the save dialog for an interactive export without a destination', async () => {
    const { service, calls } = createHarness({
      dialogResult: { canceled: false, filePath: '/Users/tester/Downloads/genome.gbk' },
    });

    const result = await service.exportGenBankFormat({});

    expect(calls.showSaveDialog).toHaveLength(1);
    expect(calls.showSaveDialog[0].defaultPath).toBe('genome.gbk');
    expect(result.file_path).toBe('/Users/tester/Downloads/genome.gbk');
  });
});

describe('BED region export', () => {
  it('filters the live viewport and an explicit range without including other chromosomes', async () => {
    const { service, calls } = createHarness();
    service.app.currentChromosome = 'chrA';
    service.app.currentPosition = { start: 9, end: 20 };
    const feature = (name, start, end, type = 'gene') => ({ type, start, end, attributes: { name } });
    service.app.currentAnnotations = {
      chrA: [feature('before', 1, 9), feature('inside', 10, 19, 'exon'), feature('after', 21, 23)],
      chrB: [feature('other', 10, 19)],
    };
    const args = { auto_save: true, filename: '/tmp/scope.bed', feature_types: ['all'] };
    const view = await service.exportBEDFormat({ ...args, export_range: 'current_view' });
    expect(view).toMatchObject({ success: true, exported_count: 1, range: { start: 10, end: 20 } });
    expect(calls.writeFile.at(-1).content).toBe('chrA\t9\t19\tinside\t0\t.\n');
    const custom = await service.exportBEDFormat({
      ...args,
      export_range: 'custom_range',
      chromosome: 'chrB',
      start_position: 10,
      end_position: 20,
    });
    expect(custom.exported_count).toBe(1);
    expect(calls.writeFile.at(-1).content).toContain('chrB\t9\t19\tother');
  });
});
