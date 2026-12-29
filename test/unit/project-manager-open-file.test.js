import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const root = path.resolve(__dirname, '../..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function loadClass(rel, className, extraContext = {}) {
  const ctx = vm.createContext({ console, window: {}, ...extraContext });
  vm.runInContext(read(rel) + `\nglobalThis.__Exported = ${className};`, ctx);
  return { Cls: ctx.__Exported, ctx };
}

describe('Project Manager double-click and genome tab selection', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('double-clicking a file card in Project Manager opens it directly instead of showing preview', () => {
    const ProjectUtils = {
      escapeHtml: s => String(s ?? ''),
      escapeJsString: s => String(s ?? ''),
    };
    const { Cls: ProjectManagerWindow } = loadClass('src/renderer/modules/ProjectManagerWindow.js', 'ProjectManagerWindow', {
      ProjectUtils,
      document: { addEventListener: vi.fn() },
    });

    const pm = Object.create(ProjectManagerWindow.prototype);
    pm.selectedFiles = new Set();
    pm.fileTypes = { genbank: { icon: 'GB', color: '#2563eb' } };
    pm.detectFileType = () => 'genbank';
    pm.getDisplayFileName = f => f.name;
    pm.formatFileSize = () => '24.7 MB';
    pm.formatDate = () => '12/25/2026';

    const html = pm.generateFileCardHTML({
      id: 'file-ecoli',
      name: 'ECOLI.gbk',
      size: 25900000,
      modified: '2026-12-25',
      fileExists: true,
    });

    expect(html).toContain(`ondblclick="projectManagerWindow.openFileInMainWindow('file-ecoli')"`);
    expect(html).not.toContain(`ondblclick="projectManagerWindow.showFilePreview('file-ecoli')"`);
    // Explicit preview eye button stays available
    expect(html).toContain(`projectManagerWindow.showFilePreview('file-ecoli')`);
  });

  it('ProjectManagerWindow.openFileInMainWindow reports new and reused tabs', async () => {
    const createNewMainWindow = vi.fn(async () => ({ success: true, windowId: 'win-2' }));
    const openFileInMainWindow = vi.fn(async () => ({ success: true }));
    const checkMainWindowStatus = vi.fn(async () => ({ hasOpenFile: false }));

    const { Cls: ProjectManagerWindow } = loadClass('src/renderer/modules/ProjectManagerWindow.js', 'ProjectManagerWindow', {
      window: {
        electronAPI: { createNewMainWindow, openFileInMainWindow, checkMainWindowStatus },
      },
      document: { addEventListener: vi.fn() },
    });

    const pm = Object.create(ProjectManagerWindow.prototype);
    pm.findFileById = id => (id === 'f1' ? { id: 'f1', name: 'ECOLI.gbk' } : null);
    pm.getFileAbsolutePath = () => '/projects/MolecularCloning/Genomes/ECOLI.gbk';
    pm.showNotification = vi.fn();

    await pm.openFileInMainWindow('f1');

    expect(createNewMainWindow).toHaveBeenCalledExactlyOnceWith('/projects/MolecularCloning/Genomes/ECOLI.gbk');
    expect(openFileInMainWindow).not.toHaveBeenCalled();
    expect(checkMainWindowStatus).not.toHaveBeenCalled();
    expect(pm.showNotification).toHaveBeenCalledWith(expect.stringContaining('ECOLI.gbk'), 'success');
    createNewMainWindow.mockResolvedValueOnce({ success: true, reused: true, windowId: 'win-2' });
    await pm.openFileInMainWindow('f1');
    expect(pm.showNotification).toHaveBeenLastCalledWith('Switched to "ECOLI.gbk"', 'success');
  });

  it('FileManager.openSpecificFileType opens new genome/plasmid files in a new tab when a genome is already loaded', async () => {
    const createNewMainWindow = vi.fn(async () => ({ success: true, windowId: 'win-new' }));
    const formats = require('../../src/shared/genome-file-formats');
    const { Cls: FileManager } = loadClass('src/renderer/modules/FileManager.js', 'FileManager', {
      window: { electronAPI: { createNewMainWindow } },
      genomeFileFormats: formats,
    });

    const loader = Object.create(FileManager.prototype);
    loader.currentFile = { path: '/loaded/ECOLI.gbk' };
    loader.genomeBrowser = {
      uiManager: { closeFileDropdown: vi.fn() },
      updateStatus: vi.fn(),
      plasmidView: { openLoadedPlasmid: vi.fn() },
    };
    loader.loadFile = vi.fn(async () => ({ success: true }));
    loader.loadPlasmidFile = vi.fn(async () => ({ success: true }));

    // Genome file -> new tab
    loader.showOpenFileDialog = vi.fn(async () => ({ canceled: false, filePaths: ['/other/genome2.fasta'] }));
    await loader.openSpecificFileType('genome');
    expect(createNewMainWindow).toHaveBeenCalledWith('/other/genome2.fasta');
    expect(loader.loadFile).not.toHaveBeenCalled();

    // Plasmid file -> new tab with openPlasmidView option
    loader.showOpenFileDialog = vi.fn(async () => ({ canceled: false, filePaths: ['/other/pUC19.gbk'] }));
    await loader.openSpecificFileType('plasmid');
    expect(createNewMainWindow).toHaveBeenCalledWith('/other/pUC19.gbk', { openPlasmidView: true });
    expect(loader.loadPlasmidFile).not.toHaveBeenCalled();

    // "any" dialog selecting a genome file -> new tab
    loader.showOpenFileDialog = vi.fn(async () => ({ canceled: false, filePaths: ['/other/third.gb'] }));
    await loader.openSpecificFileType('any');
    expect(createNewMainWindow).toHaveBeenCalledWith('/other/third.gb');
    expect(loader.loadFile).not.toHaveBeenCalled();

    // Companion annotation file -> stays in current tab
    loader.showOpenFileDialog = vi.fn(async () => ({ canceled: false, filePaths: ['/other/features.gff3'] }));
    await loader.openSpecificFileType('annotation');
    expect(loader.loadFile).toHaveBeenCalledExactlyOnceWith('/other/features.gff3', {});
  });

  it('classifies all project file types to their adapted viewers and handlers', () => {
    const { classifyProjectFileOpen } = require('../../src/shared/project-file-opener');

    expect(classifyProjectFileOpen('/proj/genomes/ecoli.gbk')).toMatchObject({
      target: 'genome',
      viewer: 'genome-viewer',
      openPlasmidView: false,
      actionLabel: 'Open in Genome Viewer',
    });
    expect(classifyProjectFileOpen('/proj/genomes/ecoli.fasta.gz')).toMatchObject({
      target: 'genome',
      isGzipped: true,
    });
    expect(classifyProjectFileOpen({ name: 'pUC19.gbk', folder: ['plasmids'] })).toMatchObject({
      target: 'genome',
      viewer: 'plasmid-viewer',
      openPlasmidView: true,
      actionLabel: 'Open in Plasmid View',
    });
    expect(classifyProjectFileOpen('/proj/annotations/genes.gff3')).toMatchObject({
      target: 'genome-track',
      actionLabel: 'Load Track in Genome Viewer',
    });
    expect(classifyProjectFileOpen('/proj/variants/calls.vcf.gz')).toMatchObject({
      target: 'genome-track',
      isGzipped: true,
    });
    expect(classifyProjectFileOpen('/proj/analysis/signal.bedgraph.gz')).toMatchObject({
      target: 'genome-track',
      isGzipped: true,
    });
    expect(classifyProjectFileOpen('/proj/documents/report.md')).toMatchObject({
      target: 'markdown',
      viewer: 'markdown-viewer',
      actionLabel: 'Open in Markdown Viewer',
    });
    expect(classifyProjectFileOpen('/proj/analysis/plasmid_map.svg')).toMatchObject({
      target: 'svg',
      viewer: 'svg-viewer',
      mimeType: 'image/svg+xml',
      actionLabel: 'Open in SVG Viewer',
    });
    expect(classifyProjectFileOpen('/proj/assays/gel.png')).toMatchObject({
      target: 'image',
      viewer: 'svg-viewer',
      mimeType: 'image/png',
      actionLabel: 'Open in Image Viewer',
    });
    expect(classifyProjectFileOpen('/proj/analysis/metrics.json')).toMatchObject({
      target: 'json',
      viewer: 'json-viewer',
      actionLabel: 'Open in JSON Viewer',
    });
    expect(classifyProjectFileOpen('/proj/metadata/samples.csv')).toMatchObject({
      target: 'table',
      viewer: 'text-viewer',
      delimiter: ',',
      actionLabel: 'Open in Table Viewer',
    });
    expect(classifyProjectFileOpen('/proj/metadata/counts.tsv')).toMatchObject({
      target: 'table',
      viewer: 'text-viewer',
      delimiter: '\t',
    });
    expect(classifyProjectFileOpen('/proj/reads/sample_R1.fastq')).toMatchObject({
      target: 'text',
      viewer: 'text-viewer',
      actionLabel: 'Open in Text Viewer',
    });
    expect(classifyProjectFileOpen('/proj/Project.GAI')).toMatchObject({
      target: 'project',
      actionLabel: 'Open Project',
    });
    expect(classifyProjectFileOpen('/proj/documents/paper.pdf')).toMatchObject({
      target: 'external',
      actionLabel: 'Open with Default App',
    });
    expect(classifyProjectFileOpen('/proj/proteins/1crn.pdb')).toMatchObject({
      target: 'external',
    });
  });

  it('ProjectManagerWindow.openFileInMainWindow dispatches via openProjectFile with type-aware feedback', async () => {
    const openProjectFile = vi.fn(async filePath => {
      if (filePath.endsWith('.svg')) return { success: true, target: 'svg', viewerName: 'SVG Viewer', openedInTab: true };
      if (filePath.endsWith('.vcf')) {
        return { success: true, target: 'genome-track', loadedIntoActiveTab: true, reused: true };
      }
      if (filePath.endsWith('.pdf')) return { success: true, target: 'external', openedExternally: true };
      return { success: true, target: 'markdown', viewerName: 'Markdown Viewer', reused: true };
    });
    const ProjectFileOpener = require('../../src/shared/project-file-opener');

    const { Cls: ProjectManagerWindow } = loadClass('src/renderer/modules/ProjectManagerWindow.js', 'ProjectManagerWindow', {
      ProjectFileOpener,
      window: { electronAPI: { openProjectFile }, ProjectFileOpener },
      document: { addEventListener: vi.fn() },
    });

    const pm = Object.create(ProjectManagerWindow.prototype);
    const files = {
      svg1: { id: 'svg1', name: 'map.svg', folder: ['analysis'] },
      vcf1: { id: 'vcf1', name: 'snps.vcf', folder: ['variants'] },
      pdf1: { id: 'pdf1', name: 'paper.pdf', folder: ['documents'] },
      md1: { id: 'md1', name: 'notes.md', folder: ['documents'] },
      prj1: { id: 'prj1', name: 'Project.GAI', folder: [] },
    };
    pm.findFileById = id => files[id] || null;
    pm.getFileAbsolutePath = f => `/proj/${f.name}`;
    pm.showNotification = vi.fn();
    pm.loadProjectFromFile = vi.fn(async () => {});

    await pm.openFileInMainWindow('svg1');
    expect(openProjectFile).toHaveBeenCalledWith('/proj/map.svg', { folder: ['analysis'] });
    expect(pm.showNotification).toHaveBeenLastCalledWith('Opened "map.svg" in SVG Viewer', 'success');

    await pm.openFileInMainWindow('vcf1');
    expect(pm.showNotification).toHaveBeenLastCalledWith('Loaded "snps.vcf" into active GenomeExplorer tab', 'success');

    await pm.openFileInMainWindow('pdf1');
    expect(pm.showNotification).toHaveBeenLastCalledWith('Opened "paper.pdf" with default application', 'success');

    await pm.openFileInMainWindow('md1');
    expect(pm.showNotification).toHaveBeenLastCalledWith('Switched to "notes.md"', 'success');

    await pm.openFileInMainWindow('prj1');
    expect(pm.loadProjectFromFile).toHaveBeenCalledExactlyOnceWith('/proj/Project.GAI');
  });

  it('ships dedicated SVG and text/table viewers with strict CSP, hidden-state CSS, buffered preloads, and SVG icon metadata', () => {
    const svgHtml = read('src/svg-viewer.html');
    const svgCss = read('src/svg-viewer.css');
    const textHtml = read('src/text-viewer.html');
    const textCss = read('src/text-viewer.css');
    expect(svgHtml).toContain("default-src 'none'");
    expect(svgHtml).toContain("object-src 'none'");
    expect(svgHtml).toContain('svg-viewer.js');
    expect(svgCss).toMatch(/\[hidden\]\s*\{\s*display:\s*none\s*!important;/);
    expect(textHtml).toContain("default-src 'none'");
    expect(textHtml).toContain('papaparse.min.js');
    expect(textHtml).toContain('text-viewer.js');
    expect(textCss).toMatch(/\[hidden\]\s*\{\s*display:\s*none\s*!important;/);

    const ProjectUtils = require('../../src/renderer/modules/ProjectUtils');
    expect(ProjectUtils.getFileIconMeta({ name: 'plasmid_map.svg' })).toMatchObject({
      type: 'image',
      label: 'SVG',
      title: 'SVG Vector Graphic',
    });
  });

  it('delivers buffered SVG and CSV payloads even when IPC arrives before onData subscribes', async () => {
    const testPreload = async (rel, globalName, channel, samplePayload) => {
      const listeners = new Map();
      const exposed = {};
      const fakeRequire = mod => {
        if (mod === 'electron') {
          return {
            contextBridge: { exposeInMainWorld: (name, api) => (exposed[name] = api) },
            ipcRenderer: {
              on: (ch, fn) => listeners.set(ch, fn),
              removeListener: vi.fn(),
              invoke: vi.fn(),
            },
          };
        }
        return require(mod);
      };
      const ctx = vm.createContext({ require: fakeRequire, console, Promise });
      vm.runInContext(read(rel), ctx);
      // Emit data BEFORE renderer registers onData()
      listeners.get(channel)({}, samplePayload);
      const received = await new Promise(resolve => exposed[globalName].onData(resolve));
      return received;
    };

    const svgData = await testPreload('src/svg-viewer-preload.js', 'svgViewer', 'svg-viewer:data', {
      mode: 'svg',
      dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      svgText: '<svg></svg>',
      fileName: 'map.svg',
      size: 11,
    });
    expect(svgData).toMatchObject({ mode: 'svg', fileName: 'map.svg', svgText: '<svg></svg>' });

    const csvData = await testPreload('src/text-viewer-preload.js', 'textViewer', 'text-viewer:data', {
      mode: 'table',
      content: 'a,b\n1,2\n',
      fileName: 'data.csv',
      delimiter: ',',
      size: 8,
    });
    expect(csvData).toMatchObject({ mode: 'table', fileName: 'data.csv', delimiter: ',', content: 'a,b\n1,2\n' });
  });

  it('supports opening single or multiple files with the system default app', async () => {
    const openFileInExternalEditor = vi.fn(async () => ({ success: true }));
    const { Cls: ProjectManagerWindow } = loadClass('src/renderer/modules/ProjectManagerWindow.js', 'ProjectManagerWindow', {
      ProjectUtils: { escapeHtml: s => String(s ?? ''), escapeJsString: s => String(s ?? '') },
      window: { electronAPI: { openFileInExternalEditor } },
      document: { addEventListener: vi.fn() },
    });

    const pm = Object.create(ProjectManagerWindow.prototype);
    pm.selectedFiles = new Set(['f1', 'f2']);
    pm.findFileById = id => ({ f1: { id: 'f1', name: 'chart.svg' }, f2: { id: 'f2', name: 'table.csv' } })[id] || null;
    pm.getFileAbsolutePath = f => `/proj/${f.name}`;
    pm.showNotification = vi.fn();

    await pm.openInExternalEditor();
    expect(openFileInExternalEditor).toHaveBeenCalledTimes(2);
    expect(openFileInExternalEditor).toHaveBeenNthCalledWith(1, '/proj/chart.svg');
    expect(openFileInExternalEditor).toHaveBeenNthCalledWith(2, '/proj/table.csv');

    const actionsHtml = pm.fileActions('f1', false);
    expect(actionsHtml).toContain(`projectManagerWindow.openFileWithSystemApp('f1')`);
  });
});
