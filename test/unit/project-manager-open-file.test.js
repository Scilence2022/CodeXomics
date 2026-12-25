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

describe('Project Manager double-click and always-open-in-new-tab behavior', () => {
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

  it('ProjectManagerWindow.openFileInMainWindow always opens files in a new genome tab', async () => {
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

  it('project-ipc openFileInMainWindow and createNewMainWindow both open in a new genome tab', () => {
    const content = read('src/main/project-ipc.js');
    expect(content).toContain('const openFileInNewGenomeTab =');
    expect(content).toContain("ipcMain.handle('openFileInMainWindow'");
    expect(content).toContain('return openFileInNewGenomeTab(safeFilePath, options);');
    expect(content).toContain('preferCurrentWorkspace: true');
  });
});
