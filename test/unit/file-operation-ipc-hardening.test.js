import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const FILE_OPERATION_SERVICE = 'src/renderer/modules/chat/services/FileOperationService.js';
const { loadScript } = require('../helpers/load-script');

function loadFileOperationService(electronAPI) {
  const { sandbox } = loadScript(FILE_OPERATION_SERVICE, { window: { electronAPI }, console, process });
  return sandbox.window.FileOperationService;
}

describe('file operation IPC hardening', () => {
  it('decodes GFF3 percent-escaped identifiers as UTF-8', async () => {
    const FileManager = require('../../src/renderer/modules/FileManager.js');
    const genomeBrowser = {
      currentSequence: null,
      updateStatus() {},
    };
    const manager = new FileManager(genomeBrowser);
    let parsedAnnotations = null;
    manager.createNewAnnotationTrack = annotations => {
      parsedAnnotations = annotations;
    };
    manager.currentFile = {
      data: 'chr1\tRefSeq\tgene\t1\t10\t.\t+\t.\tID=gene-1;Name=%CE%B1-factor',
      info: { name: 'unicode.gff3' },
    };
    const chromosomeSelect = document.createElement('select');
    chromosomeSelect.id = 'chromosomeSelect';
    document.body.appendChild(chromosomeSelect);

    try {
      await manager.parseGFF({ mergeWithExisting: false });
    } finally {
      chromosomeSelect.remove();
    }

    expect(parsedAnnotations.chr1[0].name).toBe('α-factor');
    expect(parsedAnnotations.chr1[0].qualifiers.Name).toBe('α-factor');
  });

  it('requests read-only authorization before executing every direct-path load', async () => {
    const authorizationCalls = [];
    const electronAPI = {
      async authorizeFileLoad(filePath, toolName) {
        authorizationCalls.push([filePath, toolName]);
        return { success: true, filePath };
      },
      async getSelectedFileInfo(filePath) {
        return {
          success: true,
          info: { path: filePath, isDirectory: false },
        };
      },
    };
    const fileManager = {
      async loadFile() {},
      async loadMultipleWIGFiles() {},
      async loadOperonFile() {},
    };
    const FileOperationService = loadFileOperationService(electronAPI);
    const service = new FileOperationService({ fileManager }, {});

    await service.loadGenomeFile({ filePath: '/outside/genome.fa' });
    await service.loadAnnotationFile({ filePath: '/outside/annotation.gff' });
    await service.loadVariantFile({ filePath: '/outside/variants.vcf' });
    await service.loadReadsFile({ filePath: '/outside/reads.bam' });
    await service.loadWigTracks({ filePaths: ['/outside/a.wig', '/outside/b.bedgraph.gz'] });
    await service.loadOperonFile({ filePath: '/outside/operons.tsv' });

    expect(authorizationCalls).toEqual([
      ['/outside/genome.fa', 'load_genome_file'],
      ['/outside/annotation.gff', 'load_annotation_file'],
      ['/outside/variants.vcf', 'load_variant_file'],
      ['/outside/reads.bam', 'load_reads_file'],
      ['/outside/a.wig', 'load_wig_tracks'],
      ['/outside/b.bedgraph.gz', 'load_wig_tracks'],
      ['/outside/operons.tsv', 'load_operon_file'],
    ]);
  });

  it('fails cleanly when writeFile IPC is unavailable instead of touching renderer fs', async () => {
    const FileOperationService = loadFileOperationService({});
    const service = new FileOperationService({}, { currentWorkingDirectory: '/approved' });
    await expect(service.writeFileDirectly('/approved/out.txt', 'data')).rejects.toThrow(/unavailable/i);
  });

  it('authorizes experiment sequence tools in main-process FILE_LOAD_TOOLS for read-only file loading', () => {
    const fs = require('fs');
    const source = fs.readFileSync('src/main/ipc-handlers.js', 'utf8');
    const match = source.match(/const FILE_LOAD_TOOLS = new Set\(\[([\s\S]*?)\]\);/);
    expect(match).toBeTruthy();
    for (const toolName of [
      'design_primers',
      'find_primer_binding_sites',
      'find_restriction_sites',
      'virtual_digest',
      'design_cloning_primers',
      'design_verification_primers',
      'domesticate_sequence',
    ]) {
      expect(match[1]).toContain(`'${toolName}'`);
    }
  });
});
