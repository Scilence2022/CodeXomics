import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import I18nManager from '../../src/renderer/modules/I18nManager.js';
import ProjectUtils from '../../src/renderer/modules/ProjectUtils.js';
import '../../src/renderer/modules/ProjectPersistenceService.js';
import '../../src/renderer/modules/ProjectManagerWindow.js';

const LOCALES_PATH = path.join(process.cwd(), 'src', 'locales');

function loadCatalog(language) {
  return {
    common: JSON.parse(fs.readFileSync(path.join(LOCALES_PATH, language, 'common.json'), 'utf8')),
    ui: JSON.parse(fs.readFileSync(path.join(LOCALES_PATH, language, 'ui.json'), 'utf8')),
  };
}

describe('Project Manager localization', () => {
  let manager;
  let i18n;
  let project;

  beforeEach(() => {
    vi.stubGlobal('ProjectUtils', ProjectUtils);
    i18n = new I18nManager();
    i18n.commitLanguage('zh-CN', loadCatalog('zh-CN'), loadCatalog('en'));
    vi.stubGlobal('i18nManager', i18n);
    vi.stubGlobal('electronAPI', {});
    vi.spyOn(window.ProjectManagerWindow.prototype, 'initialize').mockResolvedValue();

    document.body.innerHTML = `
      <span id="projectCount"></span>
      <div id="recentProjects"><div id="recentList"></div></div>
      <div id="projectTree"></div>
      <div id="contentTitle"></div>
      <div id="fileGrid"></div>
      <div id="fileList"></div>
      <div id="fileDetails"></div>
      <div id="fileGallery"></div>
      <div id="statusText"></div>
      <div id="fileCount"></div>
      <div id="projectTimelineList"></div>
      <div id="batchMoveModal" style="display: none">
        <div id="batchMoveSummary"></div>
        <input id="batchMoveFolderSearch" />
        <div id="batchMoveFolderList"></div>
      </div>
    `;

    manager = new window.ProjectManagerWindow();
    project = ProjectUtils.normalizeProject({
      id: 'proj-1',
      name: 'MolecularCloning',
      folders: [
        ...ProjectUtils.createStandardFolders(),
        { name: 'reports', path: ['reports'], custom: true },
        { name: 'amplicons', path: ['amplicons'], custom: true },
      ],
      files: [
        { id: 'f0', name: 'README.md', path: 'README.md', folder: [], size: 42 },
        { id: 'f1', name: 'ecoli.gb', path: 'genomes/ecoli.gb', folder: ['genomes'], size: 120 },
        { id: 'f2', name: 'pUC19.gb', path: 'plasmids/pUC19.gb', folder: ['plasmids'], size: 80 },
      ],
    });
    manager.projects.set(project.id, project);
    manager.currentProject = project;
    manager.expandedProjects.add(project.id);
    manager.currentPath = [];
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('localizes standard project folders in the sidebar tree and empty-folder quick links while keeping custom folders unchanged', () => {
    manager.renderProjectTree();
    const treeLabels = Array.from(document.querySelectorAll('#projectTree .tree-item.folder .tree-label')).map(
      el => el.textContent
    );

    expect(treeLabels).toEqual([
      '基因组',
      '质粒',
      '注释',
      '变异',
      '测序读段',
      '比对',
      '元数据',
      '分析',
      '文档',
      'reports',
      'amplicons',
    ]);

    const grid = document.getElementById('fileGrid');
    manager.renderEmptyFolder(grid);
    const pillLabels = Array.from(grid.querySelectorAll('.folder-links .file-name')).map(el => el.textContent);
    expect(pillLabels).toEqual(treeLabels);
  });

  it('localizes breadcrumbs, list/details/grid subfolder views, cross-folder badges, and batch move picker', () => {
    manager.currentPath = ['genomes'];
    manager.updateContentTitle();
    expect(Array.from(document.querySelectorAll('#contentTitle button, #contentTitle span')).map(el => el.textContent)).toEqual([
      'MolecularCloning',
      '基因组',
    ]);

    manager.currentPath = [];
    const cardHtml = manager.generateSubfolderCardHTML(project.folders[0]);
    expect(cardHtml).toContain('>基因组<');

    manager.renderFileList();
    const listFolderNames = Array.from(document.querySelectorAll('#fileList .subfolder-list-item .file-name')).map(
      el => el.textContent
    );
    expect(listFolderNames[0]).toBe('基因组');
    expect(listFolderNames[1]).toBe('质粒');
    expect(listFolderNames).toContain('reports');

    manager.renderFileDetails();
    const detailsFolderNames = Array.from(
      document.querySelectorAll('#fileDetails .subfolder-details-row .file-name')
    ).map(el => el.textContent);
    expect(detailsFolderNames[0]).toBe('基因组');
    expect(detailsFolderNames[1]).toBe('质粒');

    manager.searchAllFolders = true;
    manager.searchTerm = 'ecoli';
    const badgeHtml = manager.renderFileFolderBadge(project.files[1]);
    expect(badgeHtml).toContain('基因组');

    manager.renderBatchMoveFolderList();
    const pickerNames = Array.from(document.querySelectorAll('#batchMoveFolderList .file-name')).map(
      el => el.textContent
    );
    expect(pickerNames[0]).toBe('MolecularCloning（根目录）');
    expect(pickerNames).toContain('基因组');
    expect(pickerNames).toContain('质粒');
    expect(pickerNames).toContain('reports');
  });

  it('localizes status bar and timeline empty text and updates live on app-language-changed', () => {
    manager.setupEventListeners();
    manager.renderProjectTree();
    manager.renderFiles();
    manager.updateStatusBar('Opened: {{name}}', { name: project.name });
    expect(document.getElementById('statusText').textContent).toBe('已打开：MolecularCloning');

    manager.currentProject = null;
    manager.renderProjectTimeline();
    expect(document.getElementById('projectTimelineList').textContent).toBe('选择一个项目以查看其科研时间线。');

    manager.currentProject = project;
    i18n.commitLanguage('en', loadCatalog('en'), loadCatalog('en'));

    const treeLabelsEn = Array.from(document.querySelectorAll('#projectTree .tree-item.folder .tree-label')).map(
      el => el.textContent
    );
    expect(treeLabelsEn.slice(0, 9)).toEqual([
      'Genomes',
      'Plasmids',
      'Annotations',
      'Variants',
      'Reads',
      'Alignments',
      'Metadata',
      'Analysis',
      'Documents',
    ]);
    expect(document.getElementById('statusText').textContent).toBe('Opened: MolecularCloning');
  });
});
