import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const CloningProtocolGenerator = require('../../src/renderer/modules/cloning/CloningProtocolGenerator.js');
const CloningService = require('../../src/renderer/modules/chat/services/CloningService.js');
const { registerDownloadsIpcHandlers } = require('../../src/main/ipc-downloads.js');

const tempDirs = [];

function makeTempDir(prefix = 'cx-report-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeRichConstruct() {
  return {
    constructId: 'cst_demo_report_1',
    name: 'pBR322-dapA',
    sequence: 'ATG' + 'GCT'.repeat(1745) + 'TAA',
    length: 5240,
    topology: 'circular',
    sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    operation: 'nebuilder',
    warnings: ['Verify single PCR band before assembly.'],
    primers: [
      {
        name: 'dapA_clone_F',
        role: 'forward',
        sequence: 'CACGAGGCCCTTTCGTCTTCAAGAATGTTCACGGGAAGTATTGTC',
        fivePrimeTail: 'CACGAGGCCCTTTCGTCTTCAAGA',
        annealingCore: 'ATGTTCACGGGAAGTATTGTC',
        tm: 58.14,
        gcContent: 48.9,
        purpose: 'NEBuilder HiFi forward',
      },
      {
        name: 'dapA_clone_R',
        role: 'reverse',
        sequence: 'TGATAAGCTGTCAAACATGAGAATTTACAGCAAACCGGCATG',
        fivePrimeTail: 'TGATAAGCTGTCAAACATGAGAAT',
        annealingCore: 'TTACAGCAAACCGGCATG',
        tm: 58.47,
        gcContent: 45.2,
        purpose: 'NEBuilder HiFi reverse',
      },
    ],
    iterations: [
      {
        iteration: 1,
        method: 'restriction_insertion',
        status: 'warn',
        diagnostics: ['SELFDIMER_MODERATE'],
        repairAction: 'Escalated to nebuilder',
      },
      {
        iteration: 2,
        method: 'nebuilder',
        status: 'pass',
        diagnostics: [],
        repairAction: 'Converged (6/6 gates passed)',
      },
    ],
    metadata: {
      initialMethod: 'restriction_insertion',
      strategyEscalated: true,
      escalationReason: 'Unresolved SELFDIMER_MODERATE in restriction primer pair',
      vectorLengthBp: 4361,
      insertLengthBp: 879,
      ampliconLengthBp: 927,
      insertInterval: { start: 4362, end: 5240, length: 879 },
      sourceFiles: {
        vectorFilePath: '/tmp/MolecularCloning/plasmids/PBR322.gb',
        insertFilePath: '/tmp/MolecularCloning/genomes/ECOLI.gbk',
      },
      domestication: [
        { enzyme: 'BsaI', position: 412, originalCodon: 'GGT', mutatedCodon: 'GGC', aminoAcid: 'Gly' },
      ],
      verificationPrimers: {
        colonyPcrPairs: [
          {
            label: 'Junction Colony PCR',
            recommendedTa: 59.5,
            expectedConstructBandBp: 486,
            expectedEmptyVectorBandBp: 0,
            forward: { sequence: 'GGCGACACGGAAATGTTG', tm: 59.6 },
            reverse: { sequence: 'TTCCGCAGTAGCGTTAGC', tm: 60.0 },
          },
          {
            label: 'Flanking Colony PCR',
            recommendedTa: 59.5,
            expectedConstructBandBp: 1321,
            expectedEmptyVectorBandBp: 442,
            forward: { sequence: 'GGCGACACGGAAATGTTG', tm: 59.6 },
            reverse: { sequence: 'ATGCTGTCGGAATGGACG', tm: 60.0 },
          },
        ],
        sangerPrimers: [
          { name: 'Seq_Walk_1_F', sequence: 'GCGTGTAAACCAGATCAAAGAG', tm: 59.7, coversFrom: 4300, coversTo: 5240 },
        ],
      },
    },
    verificationReport: {
      status: 'pass',
      passed: true,
      passCount: 6,
      warnCount: 0,
      failCount: 0,
      checks: [
        {
          gate: 'G1_structure_frame',
          name: 'Structure & Reading Frame',
          status: 'pass',
          summary: '5240 bp circular · ORF verified (293 aa)',
          metrics: { frameCheck: { valid: true, translatedLength: 293, startsWithMet: true, endsWithStop: true } },
        },
        { gate: 'G2_pcr_specificity', name: 'PCR Specificity', status: 'pass', summary: 'Unique 927 bp amplicon' },
        { gate: 'G6_diagnostic_gel', name: 'Diagnostic Digest & Gel', status: 'pass', summary: 'BamHI 5240 vs 4361 bp' },
      ],
      diagnostics: [],
      recommendedDiagnosticDigest: {
        enzymes: ['BamHI'],
        gelPercentage: 1.0,
        constructBandsBp: [5240],
        emptyVectorBandsBp: [4361],
        resolvable: true,
      },
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  delete window.electronAPI;
  while (tempDirs.length) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe('CloningProtocolGenerator complete experimental design report and diagnostic gel SVG', () => {
  it('renders a deterministic agarose gel SVG where smaller fragments migrate farther than larger fragments', () => {
    const svg = CloningProtocolGenerator.renderDiagnosticGelSvg({
      constructName: 'pBR322-thrA',
      gelPercentage: 1.0,
      digestEnzymes: ['PvuII'],
      lanes: [
        { label: 'pBR322-thrA (PvuII)', fragments: [4705, 2094] },
        { label: 'Empty Vector (PvuII)', fragments: [4361] },
        { label: 'Junction PCR (+)', fragments: [486] },
      ],
    });

    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(svg).toContain('In-Silico Diagnostic Gel — pBR322-thrA');
    expect(svg).toContain('1 kb DNA Ladder');
    expect(svg).toContain('4705 bp');
    expect(svg).toContain('2094 bp');
    expect(svg).toContain('4361 bp');
    expect(svg).toContain('486 bp');

    // Verify logarithmic migration physics: 486 bp label/band y > 2094 bp y > 4705 bp y
    const yOf = label => {
      const match = new RegExp(`y="([0-9.]+)"[^>]*>${label}<`).exec(svg);
      expect(match, label).toBeTruthy();
      return Number(match[1]);
    };
    expect(yOf('486 bp')).toBeGreaterThan(yOf('2094 bp'));
    expect(yOf('2094 bp')).toBeGreaterThan(yOf('4705 bp'));
  });

  it('generates a complete 6-section experimental design report with embedded gel figure and all design details', () => {
    const record = makeRichConstruct();
    const report = CloningProtocolGenerator.generate({
      construct: record,
      method: record.operation,
      vectorLengthBp: record.metadata.vectorLengthBp,
      insertLengthBp: record.metadata.insertLengthBp,
      ampliconLengthBp: record.metadata.ampliconLengthBp,
      primers: record.primers,
      verificationPrimers: record.metadata.verificationPrimers,
      verificationReport: record.verificationReport,
    });

    expect(report.success).toBe(true);
    expect(report.gelSvg).toContain('<svg ');
    expect(report.gelLanes.length).toBeGreaterThanOrEqual(4); // digest construct + empty + colony PCR lanes
    expect(report.markdown).toContain('# pBR322-dapA — Experimental Design Report');
    expect(report.markdown).toContain('## 1. Executive Summary & Provenance');
    expect(report.markdown).toContain('## 2. Independent 6-Gate Verification Results');
    expect(report.markdown).toContain('G1_structure_frame');
    expect(report.markdown).toContain('## 3. Closed-Loop Design & Refinement History');
    expect(report.markdown).toContain('SELFDIMER_MODERATE');
    expect(report.markdown).toContain('Synonymous Domestication Edits');
    expect(report.markdown).toContain('## 4. In-Silico Diagnostic Gel Electrophoresis');
    expect(report.markdown).toContain('data:image/svg+xml;base64,');
    expect(report.markdown).toContain('## 5. Oligo Order Sheet');
    expect(report.markdown).toContain('### Cloning Primer Architecture');
    expect(report.markdown).toContain('### Sanger Sequencing Walk Coverage');
    expect(report.markdown).toContain('## 6. Wet-Lab Bench Protocol');
  });

  it('places the localized process figure before the summary, independently of the gel', () => {
    const construct = {
      name: 'Demo', length: 1200, topology: 'circular', operation: 'in_fusion',
      metadata: { vectorName: 'Vector A', vectorLengthBp: 800, parts: [
        { name: 'A & B', lengthBp: 300 }, { name: '<C>', lengthBp: 100 },
      ] },
    };
    const checks = Array.from({ length: 6 }, (_, i) => ({
      gate: `G${i + 1}_test`, status: i === 3 ? 'not_applicable' : 'pass', metrics: { recorded: true },
    }));
    const options = {
      construct, partCount: 2, vectorPreparation: 'pcr', reportTitle: '克隆设计与验证报告', includeGelFigure: false,
      verificationReport: { status: 'pass', checks },
    };
    const { processSvg, markdown, gelSvg } = CloningProtocolGenerator.generate(options);
    const doc = new DOMParser().parseFromString(processSvg, 'image/svg+xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    expect(doc.querySelectorAll('script, image, foreignObject')).toHaveLength(0);
    expect(processSvg).not.toContain('pathLength=');
    for (const label of ['Vector A', '800 bp · PCR', 'A & B', '<C>', '1,200 bp', '环状', 'In-Fusion', 'G4 · 不适用', '通过']) {
      expect(doc.documentElement.textContent).toContain(label);
    }
    expect(markdown.split('## 1.')[0]).toContain('![克隆设计过程示意图');
    expect(markdown).toContain(CloningProtocolGenerator.svgToDataUri(processSvg));
    expect(gelSvg).toBeFalsy();
    expect(CloningProtocolGenerator.generate(options).processSvg).toBe(processSvg);
  });

  it('uses reviewed evidence and keeps incomplete or unverified inputs out of the pass state', () => {
    const record = makeRichConstruct();
    const { processSvg } = CloningProtocolGenerator.generate({
      construct: record, verificationReport: record.verificationReport,
    });
    expect(processSvg).toContain('Incomplete');
    expect(processSvg).toContain('G2 · Unevaluated');
    expect(processSvg).not.toContain('/tmp/');
    expect(record.verificationReport.checks[1].status).toBe('pass');
    const linear = CloningProtocolGenerator.generate({
      construct: { ...record, topology: 'linear' },
      parts: Array.from({ length: 8 }, () => ({ name: 'X'.repeat(100), lengthBp: 10 })),
    });
    expect(linear.processSvg).toContain('Linear');
    expect(linear.processSvg).toContain('Unverified');
    expect(linear.processSvg).toContain('+5 more');
    expect(linear.processSvg).not.toContain('X'.repeat(20));
  });

  it('accurately reports array-valued off-target and self-priming amplicons in PCR verification and bench protocol', () => {
    const service = new CloningService({}, null);
    const offTargetAmplicons = [
      { pairLabel: 'F+R', start: 1240520, end: 1250155, length: 9654, score: 100, mismatches: 0 },
    ];
    const verification = service._buildPcrVerificationReport(
      {
        sequence: 'ATGC'.repeat(350),
        features: [{ type: 'CDS', name: 'lysC', start: 59, end: 1408, strand: 1 }],
        ampliconCount: 2,
        offTargetAmplicons,
        selfPrimingAmplicons: [],
        thermodynamics: { tmDifference: 0.1 },
      },
      []
    );

    const g2 = verification.checks.find(c => c.gate === 'G2_pcr_specificity');
    expect(g2.status).toBe('warn');
    expect(g2.summary).toContain('2 product(s): 1 off-target, 0 self-priming');
    expect(verification.diagnostics.some(d => d.code === 'PCR_OFF_TARGET_AMPLICON')).toBe(true);

    const report = CloningProtocolGenerator.generate({
      construct: {
        constructId: 'cst_pcr_offtarget',
        name: 'lysC_PCR_amplicon',
        operation: 'pcr',
        topology: 'linear',
        length: 1400,
        sequence: 'ATGC'.repeat(350),
        sha256: 'b'.repeat(64),
        metadata: { ampliconLengthBp: 1400, offTargetAmplicons },
        primers: [],
        verificationReport: verification,
      },
      method: 'pcr',
      ampliconLengthBp: 1400,
      primers: [],
      verificationReport: verification,
    });

    expect(report.markdown).toContain('Caution: 1 predicted off-target amplicon(s)');
    expect(report.processSvg).toBeNull();
    expect(report.markdown).not.toContain('Cloning design overview');
    expect(report.markdown).not.toContain('0 predicted off-target products');
  });
});

describe('CloningService.exportCloningProtocol persistence and workspace Markdown tab opening', () => {
  it('saves report .md, gel .svg, and oligos .csv into the project reports/ directory and opens the report in a new workspace tab', async () => {
    const record = makeRichConstruct();
    const written = [];
    const openMarkdownViewer = vi.fn(async opts => ({
      success: true,
      openedInTab: true,
      documentId: 42,
      windowTitle: opts.title,
    }));
    window.electronAPI = {
      writeFile: vi.fn(async (filePath, content) => {
        written.push({ filePath, content });
        return { success: true, filePath };
      }),
      openMarkdownViewer,
    };

    const service = new CloningService({}, null);
    service.store.artifacts.set(record.constructId, record);

    const res = await service.exportCloningProtocol({
      constructId: record.constructId,
      format: 'all',
    });

    expect(res.success).toBe(true);
    expect(res.reportFilePath).toBe('/tmp/MolecularCloning/reports/pBR322-dapA_cloning_report.md');
    expect(res.gelSvgFilePath).toBe('/tmp/MolecularCloning/reports/pBR322-dapA_gel.svg');
    expect(res.processSvgFilePath).toBe('/tmp/MolecularCloning/reports/pBR322-dapA_process.svg');
    expect(res.delivery.processFigure).toBe('saved');
    expect(res.oligoCsvFilePath).toBe('/tmp/MolecularCloning/reports/pBR322-dapA_oligos.csv');
    expect(res.openedInTab).toBe(true);
    expect(res.documentId).toBe(42);

    const savedMd = written.find(f => f.filePath.endsWith('_cloning_report.md'));
    const savedSvg = written.find(f => f.filePath.endsWith('_gel.svg'));
    expect(savedSvg.content).toContain('<svg ');
    expect(written.find(f => f.filePath === res.processSvgFilePath).content).toBe(res.processSvg);
    expect(savedMd.content).toContain('](./pBR322-dapA_process.svg)');
    expect(savedMd.content).not.toContain('data:image/');
    expect(savedMd.content).toContain('](./pBR322-dapA_gel.svg)');

    expect(openMarkdownViewer).toHaveBeenCalledWith({
      filePath: '/tmp/MolecularCloning/reports/pBR322-dapA_cloning_report.md',
      title: 'pBR322-dapA — Experimental Design Report',
      openInWindow: false,
    });
  });

  it('embeds a missing process SVG while keeping the versioned gel reference', async () => {
    const record = makeRichConstruct();
    const files = new Map();
    vi.stubGlobal('ProjectArtifacts', { versionedBase: () => 'example__v2' });
    window.electronAPI = {
      writeNewFile: async (filePath, content) => {
        if (filePath.endsWith('_process.svg')) throw new Error('Unavailable');
        files.set(filePath, content);
        return { success: true, filePath };
      },
    };
    try {
      const service = new CloningService({}, null);
      service.store.artifacts.set(record.constructId, record);
      const result = await service.exportCloningProtocol({ constructId: record.constructId, format: 'markdown' });
      expect(result.processSvgFilePath).toBeNull();
      expect(result.delivery.processFigure).toBe('not_saved');
      const saved = files.get(result.reportFilePath);
      expect(saved).toContain(CloningProtocolGenerator.svgToDataUri(result.processSvg));
      expect(saved).toContain('](./example__v2_gel.svg)');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('respects cancellation when writing the process SVG', async () => {
    const record = makeRichConstruct();
    const service = new CloningService({}, null);
    service.store.artifacts.set(record.constructId, record);
    const writeFile = vi.fn(async () => ({ canceled: true }));
    const openMarkdownViewer = vi.fn();
    window.electronAPI = { writeFile, openMarkdownViewer };
    const result = await service.exportCloningProtocol({ constructId: record.constructId });
    expect(result.delivery.processFigure).toBe('cancelled');
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(openMarkdownViewer).not.toHaveBeenCalled();
  });
});

describe('open-markdown-viewer IPC workspace tab integration and safe local image resolution', () => {
  it('opens markdown reports in a workspace tab and resolves only local images inside the report directory', async () => {
    const rootDir = makeTempDir('cx-md-tab-');
    const reportsDir = path.join(rootDir, 'reports');
    fs.mkdirSync(reportsDir, { recursive: true });
    const gelPath = path.join(reportsDir, 'demo_gel.svg');
    const secretPath = path.join(rootDir, 'outside.svg');
    const mdPath = path.join(reportsDir, 'demo_report.md');

    fs.writeFileSync(gelPath, '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>');
    fs.writeFileSync(secretPath, '<svg xmlns="http://www.w3.org/2000/svg"><text>secret</text></svg>');
    fs.writeFileSync(
      mdPath,
      '# Demo Report\n\n![Diagnostic Gel](./demo_gel.svg)\n\n![Traversal](../outside.svg)\n'
    );

    const handlers = new Map();
    const openMarkdownTab = vi.fn(async args => ({
      documentId: 77,
      contextId: 'document-77',
      workspaceId: 'ws_1',
      title: args.title,
    }));
    const BrowserWindow = vi.fn();

    registerDownloadsIpcHandlers({
      ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
      app: { getAppPath: () => rootDir, getPath: () => rootDir },
      writeFileAtomically: vi.fn(),
      assertWriteDeadline: vi.fn(),
      withFileWriteLock: vi.fn(),
      BrowserWindow,
      workspaceHostManager: { openMarkdownTab },
    });

    const res = await handlers.get('open-markdown-viewer')(
      { sender: { id: 9 } },
      { filePath: mdPath, title: 'Demo Report' }
    );

    expect(res).toMatchObject({
      success: true,
      openedInTab: true,
      documentId: 77,
      windowTitle: 'Demo Report',
    });
    expect(BrowserWindow).not.toHaveBeenCalled();
    expect(openMarkdownTab).toHaveBeenCalledTimes(1);

    const payload = openMarkdownTab.mock.calls[0][0].payload;
    expect(payload.resolvedImages['./demo_gel.svg']).toMatch(/^data:image\/svg\+xml;base64,/);
    // Parent directory traversal must never be resolved.
    expect(payload.resolvedImages['../outside.svg']).toBeUndefined();
  });

  it('sanitizes markdown HTML in markdown-viewer.html while rendering resolved SVG gel images safely', () => {
    const htmlSource = fs.readFileSync(path.resolve(process.cwd(), 'src/markdown-viewer.html'), 'utf8');
    expect(htmlSource).toContain('workspace-document');
    expect(htmlSource).toContain('data:image\\/(?:png|jpeg|jpg|gif|webp|svg\\+xml);base64,');
    expect(htmlSource).toContain('applyResolvedImages');
    expect(htmlSource).toContain('exportHtmlReport');
  });
});
