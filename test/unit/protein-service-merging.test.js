/* eslint-disable no-new-func */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import I18nManager from '../../src/renderer/modules/I18nManager.js';
import UIManager from '../../src/renderer/modules/UIManager.js';
import common from '../../src/locales/zh-CN/common.json';
import ui from '../../src/locales/zh-CN/ui.json';

const SERVICE_PATH = path.join(process.cwd(), 'src/renderer/modules/chat/services/ProteinService.js');
const ChatManager = createRequire(import.meta.url)('../../src/renderer/modules/ChatManager');
const WORKSPACE = new DOMParser().parseFromString(
  fs.readFileSync(path.join(process.cwd(), 'src/renderer/index.html'), 'utf-8'),
  'text/html'
);
const TEST_PDB = [
  'HEADER    TEST PROTEIN',
  'ATOM      1  CA  ALA A   1      11.104  13.207   9.447  1.00 95.00           C',
  'ATOM      2  CA  GLY A   2      12.104  14.207  10.447  1.00 75.00           C',
  'END',
].join('\n');

function createService(mockApp, mockChatManager) {
  const code = fs.readFileSync(SERVICE_PATH, 'utf-8').replace('window.ProteinService = ProteinService;', '');
  const body = `${code}; return new ProteinService(mockApp, mockChatManager);`;
  const fn = new Function('mockApp', 'mockChatManager', body);
  return fn(mockApp, mockChatManager);
}

function createBareChatManager() {
  return Object.create(ChatManager.prototype);
}

describe('ProteinService - PDB & AlphaFold Merging', () => {
  let service;
  let mockApp;
  let mockChatManager;

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<main class="main-content sidebar-collapsed"></main>';
    const main = document.querySelector('main');
    for (const id of ['sidebarRail', 'sidebar', 'sidebarSplitter']) {
      main.appendChild(WORKSPACE.getElementById(id).cloneNode(true));
    }
    mockApp = { viewManager: { updateCurrentViewSidebarPanel: vi.fn() } };
    mockApp.uiManager = new UIManager(mockApp);
    clearTimeout(mockApp.uiManager._uiInitializationTimer);
    mockApp.uiManager.initializeSidebarViews();
    mockChatManager = {
      performAlphaFoldSearch: vi.fn(),
      openProteinViewer: vi.fn().mockResolvedValue({ success: true }),
      services: {},
    };

    service = createService(mockApp, mockChatManager);
  });

  afterEach(() => {
    mockApp.uiManager._sidebarViewObserver?.disconnect();
    document.body.replaceChildren();
    document.documentElement.lang = 'en';
    delete window.electronAPI;
    delete window.proteinStructureViewer;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('should initialize service with empty tabs', () => {
    expect(service.tabs).toEqual([]);
    expect(service.activeTabId).toBeNull();
  });

  it('returns per-residue AlphaFold confidence scores without exposing raw PDB data', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: vi.fn().mockResolvedValue([
            {
              uniprotAccession: 'P04637',
              modelEntityId: 'AF-P04637-F1',
              latestVersion: 7,
              modelCreatedDate: '2026-01-01T00:00:00Z',
              globalMetricValue: 85,
              pdbUrl: 'https://alphafold.example/AF-P04637-F1-model_v7.pdb',
            },
          ]),
        })
        .mockResolvedValueOnce({
          ok: true,
          text: vi.fn().mockResolvedValue(TEST_PDB),
        })
    );

    const result = await service.fetchAlphaFoldStructure({
      uniprot_id: 'P04637',
      format: 'pdb',
      include_confidence: true,
    });

    expect(result.success).toBe(true);
    expect(result.pdbData).toBeUndefined();
    expect(result._dataRef).toMatch(/^alphafold_P04637_/);
    expect(result.downloadUrl).toBe('https://alphafold.example/AF-P04637-F1-model_v7.pdb');
    expect(result.modelVersion).toBe(7);
    expect(result.confidence).toEqual({
      average: 85,
      min: 75,
      max: 95,
      residueCount: 2,
      interpretation: 'Confident (pLDDT 70-90)',
    });
    expect(result.confidenceScores).toHaveLength(2);
    expect(result.confidenceScores[0]).toMatchObject({ residueName: 'ALA', residueNumber: 1, plddt: 95 });
    expect(service.getCachedStructureData(result._dataRef)).toBe(TEST_PDB);
  });

  it('resolves snake-case UniProt viewer input through AlphaFold and preserves viewer options', async () => {
    vi.spyOn(service, 'fetchAlphaFoldStructure').mockImplementation(async () => {
      service._cacheStructureData('alphafold_test', TEST_PDB);
      return { success: true, _dataRef: 'alphafold_test' };
    });

    const result = await service.resolveStructureViewerInput({
      uniprot_id: 'P04637',
      representation: 'cartoon',
      color_scheme: 'temperature',
      show_ligands: false,
    });

    expect(result).toMatchObject({
      success: true,
      source: 'AlphaFold',
      uniprotId: 'P04637',
      structureId: 'AF-P04637-F1',
      viewerOptions: {
        representation: 'cartoon',
        colorScheme: 'temperature',
        showLigands: false,
      },
    });
    expect(result.pdbData).toBe(TEST_PDB);
  });

  it('recognizes a UniProt accession passed through the legacy pdb_id field', async () => {
    const fetchAlphaFold = vi.spyOn(service, 'fetchAlphaFoldStructure').mockImplementation(async () => {
      service._cacheStructureData('legacy_uniprot', TEST_PDB);
      return { success: true, _dataRef: 'legacy_uniprot' };
    });

    const result = await service.resolveStructureViewerInput({ pdb_id: 'P04637' });

    expect(result.success).toBe(true);
    expect(result.source).toBe('AlphaFold');
    expect(fetchAlphaFold).toHaveBeenCalledWith(expect.objectContaining({ uniprotId: 'P04637', format: 'pdb' }));
  });

  it('resolves a geneName-only viewer request to an AlphaFold structure', async () => {
    mockChatManager.performAlphaFoldSearch.mockResolvedValue([
      {
        uniprotId: 'P04637',
        proteinName: 'Cellular tumor antigen p53',
      },
    ]);
    vi.spyOn(service, 'fetchAlphaFoldStructure').mockImplementation(async () => {
      service._cacheStructureData('gene_lookup', TEST_PDB);
      return { success: true, _dataRef: 'gene_lookup', structureId: 'AF-P04637-F1' };
    });

    const result = await service.resolveStructureViewerInput({
      geneName: 'p53',
      organism: 'Homo sapiens',
      representation: 'cartoon',
    });

    expect(mockChatManager.performAlphaFoldSearch).toHaveBeenCalledWith('p53', 'Homo sapiens', 1);
    expect(result).toMatchObject({
      success: true,
      source: 'AlphaFold gene lookup',
      uniprotId: 'P04637',
      structureId: 'AF-P04637-F1',
      proteinName: 'Cellular tumor antigen p53',
    });
  });

  it('opens local PDB files through the hardened renderer file API', async () => {
    window.electronAPI = {
      readFile: vi.fn().mockResolvedValue({ success: true, data: TEST_PDB }),
    };

    const result = await service.resolveStructureViewerInput({
      file_path: '/tmp/AF-P04637-F1-model_v6.pdb',
      protein_name: 'p53 local model',
    });

    expect(window.electronAPI.readFile).toHaveBeenCalledWith('/tmp/AF-P04637-F1-model_v6.pdb');
    expect(result).toMatchObject({
      success: true,
      source: 'Local PDB file',
      structureId: 'AF-P04637-F1-model_v6',
      proteinName: 'p53 local model',
    });
  });

  it('downloads and opens an online PDB URL', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        text: vi.fn().mockResolvedValue(TEST_PDB),
      })
    );

    const result = await service.resolveStructureViewerInput({
      structure_url: 'https://example.org/structures/p53.pdb?download=1',
    });

    expect(result).toMatchObject({
      success: true,
      source: 'Online PDB URL',
      structureId: 'p53',
    });
    expect(fetch).toHaveBeenCalledWith('https://example.org/structures/p53.pdb?download=1', {
      signal: expect.any(AbortSignal),
    });
  });

  it('routes open_protein_viewer through the unified resolver before opening the UI', async () => {
    const chatManager = createBareChatManager();
    const resolveStructureViewerInput = vi.fn().mockResolvedValue({
      success: true,
      pdbData: TEST_PDB,
      proteinName: 'Cellular tumor antigen p53',
      pdbId: null,
      uniprotId: 'P04637',
      structureId: 'AF-P04637-F1',
      source: 'AlphaFold',
      viewerOptions: { representation: 'cartoon', colorScheme: 'temperature' },
    });
    chatManager.services = { protein: { resolveStructureViewerInput } };
    window.proteinStructureViewer = { openStructureViewer: vi.fn() };

    const parameters = { uniprot_id: 'P04637', representation: 'cartoon', color_scheme: 'temperature' };
    const result = await chatManager.openProteinViewer(parameters);

    expect(resolveStructureViewerInput).toHaveBeenCalledWith(parameters);
    expect(window.proteinStructureViewer.openStructureViewer).toHaveBeenCalledWith(
      TEST_PDB,
      'Cellular tumor antigen p53',
      'AF-P04637-F1',
      { representation: 'cartoon', colorScheme: 'temperature' }
    );
    expect(result).toMatchObject({
      success: true,
      uniprotId: 'P04637',
      structureId: 'AF-P04637-F1',
      source: 'AlphaFold',
      representationUsed: 'cartoon',
    });
  });

  it('should create a new tab for AlphaFold results if no tab exists', async () => {
    const results = [
      { uniprotId: 'P04637', proteinName: 'Cellular tumor antigen p53', geneNames: ['TP53'], organism: 'Homo sapiens' },
    ];

    const renderResult = await service.renderProteinStructureResults({
      results,
      searchType: 'AlphaFold',
      geneName: 'TP53',
    });

    expect(renderResult.success).toBe(true);
    expect(service.tabs.length).toBe(1);
    expect(service.tabs[0].searchType).toBe('AlphaFold');
    expect(service.tabs[0].title).toBe('TP53 (AlphaFold)');
    expect(service.tabs[0].geneName).toBe('TP53');
    expect(service.tabs[0].results.length).toBe(1);
    expect(service.tabs[0].results[0].structureType).toBe('AlphaFold');
    expect(service.activeTabId).toBe(service.tabs[0].id);

    const panel = document.querySelector('#sidebarViewExplore > #proteinStructuresSection');
    expect(panel.style.display).toBe('block');
    expect(mockApp.uiManager.getActiveSidebarView()).toBe('explore');
    expect(document.getElementById('sidebar').classList.contains('collapsed')).toBe(false);
    expect(mockApp.viewManager.updateCurrentViewSidebarPanel).not.toHaveBeenCalled();
  });

  it('should create a new tab for PDB results if no tab exists', async () => {
    const results = [{ pdbId: '1A2B', title: 'Structure of tumor suppressor p53', organism: 'Homo sapiens' }];

    const renderResult = await service.renderProteinStructureResults({
      results,
      searchType: 'PDB',
      geneName: 'TP53',
    });

    expect(renderResult.success).toBe(true);
    expect(service.tabs.length).toBe(1);
    expect(service.tabs[0].searchType).toBe('PDB');
    expect(service.tabs[0].title).toBe('TP53 (PDB)');
    expect(service.tabs[0].results.length).toBe(1);
    expect(service.tabs[0].results[0].structureType).toBe('PDB');
  });

  it('should create separate tabs for PDB and AlphaFold searches of the same gene', async () => {
    // 1. Initial AlphaFold search
    const afResults = [{ uniprotId: 'P04637', proteinName: 'p53', geneNames: ['TP53'], organism: 'Homo sapiens' }];
    await service.renderProteinStructureResults({
      results: afResults,
      searchType: 'AlphaFold',
      geneName: 'TP53',
    });

    // 2. Incoming PDB search for the same gene, with different case ("tp53")
    const pdbResults = [{ pdbId: '1A2B', title: 'Structure of p53', organism: 'Homo sapiens' }];
    const pdbResult = await service.renderProteinStructureResults({
      results: pdbResults,
      searchType: 'PDB',
      geneName: 'tp53',
    });

    expect(pdbResult.success).toBe(true);
    expect(service.tabs.length).toBe(2); // Two separate tabs in the same sidebar
    expect(service.tabs[0].searchType).toBe('AlphaFold');
    expect(service.tabs[0].title).toBe('TP53 (AlphaFold)');
    expect(service.tabs[1].searchType).toBe('PDB');
    expect(service.tabs[1].title).toBe('tp53 (PDB)');
    expect(service.activeTabId).toBe(service.tabs[1].id); // The latest search tab is active
  });

  it('should update results if same search type runs for same gene (case-insensitive)', async () => {
    // 1. Initial PDB search
    const initialPdbResults = [{ pdbId: '1A2B', title: 'Structure of p53', organism: 'Homo sapiens' }];
    await service.renderProteinStructureResults({
      results: initialPdbResults,
      searchType: 'PDB',
      geneName: 'TP53',
    });

    expect(service.tabs.length).toBe(1);
    expect(service.tabs[0].results.length).toBe(1);
    expect(service.tabs[0].results[0].pdbId).toBe('1A2B');

    // 2. New PDB search for the same gene with different case ("tp53") and different results
    const newPdbResults = [{ pdbId: '3C4D', title: 'New Structure of p53', organism: 'Homo sapiens' }];
    await service.renderProteinStructureResults({
      results: newPdbResults,
      searchType: 'PDB',
      geneName: 'tp53',
    });

    expect(service.tabs.length).toBe(1); // Still 1 tab since same searchType & geneName
    expect(service.tabs[0].results.length).toBe(1);
    expect(service.tabs[0].results[0].pdbId).toBe('3C4D'); // Replaced
  });

  it('should render distinct badges for PDB and AlphaFold items in their respective tabs', async () => {
    // 1. AlphaFold search
    await service.renderProteinStructureResults({
      results: [{ uniprotId: 'P04637', proteinName: 'p53 AF' }],
      searchType: 'AlphaFold',
      geneName: 'TP53',
    });

    // 2. PDB search
    await service.renderProteinStructureResults({
      results: [{ pdbId: '1A2B', title: 'p53 PDB' }],
      searchType: 'PDB',
      geneName: 'TP53',
    });

    // Verify UI matches active tab (PDB)
    service.refreshSidebarUI();
    let resultItems = document.querySelectorAll('.protein-result-item');
    expect(resultItems.length).toBe(1);
    let badge = resultItems[0].querySelector('.structure-badge');
    expect(badge.classList.contains('badge-pdb')).toBe(true);
    expect(badge.textContent).toContain('PDB');

    // Switch to AlphaFold tab
    document.querySelector('.protein-tab-button').click();
    resultItems = document.querySelectorAll('.protein-result-item');
    expect(resultItems.length).toBe(1);
    badge = resultItems[0].querySelector('.structure-badge');
    expect(badge.classList.contains('badge-alphafold')).toBe(true);
    expect(badge.textContent).toContain('AlphaFold');
  });

  it('should pass correct viewer parameters when clicking View 3D Structure for either type of tab', async () => {
    // 1. AlphaFold search
    await service.renderProteinStructureResults({
      results: [{ uniprotId: 'P04637', proteinName: 'p53 AF', geneName: 'TP53' }],
      searchType: 'AlphaFold',
      geneName: 'TP53',
    });

    // 2. PDB search
    await service.renderProteinStructureResults({
      results: [{ pdbId: '1A2B', title: 'p53 PDB', geneName: 'TP53' }],
      searchType: 'PDB',
      geneName: 'TP53',
    });

    // View PDB structure (active tab by default after second search)
    service.refreshSidebarUI();
    let resultItems = document.querySelectorAll('.protein-result-item');
    let viewBtn = resultItems[0].querySelector('.view-structure');
    await viewBtn.click();
    expect(mockChatManager.openProteinViewer).toHaveBeenLastCalledWith({
      geneName: 'TP53',
      pdbId: '1A2B',
    });

    // Switch to AlphaFold tab and view
    service.activeTabId = service.tabs[0].id;
    service.refreshSidebarUI();
    resultItems = document.querySelectorAll('.protein-result-item');
    viewBtn = resultItems[0].querySelector('.view-structure');
    await viewBtn.click();
    expect(mockChatManager.openProteinViewer).toHaveBeenLastCalledWith({
      geneName: 'TP53',
      uniprotId: 'P04637',
    });
  });

  it('should close sidebar tabs and update activeTabId', async () => {
    await service.renderProteinStructureResults({
      results: [{ uniprotId: 'P04637', proteinName: 'p53' }],
      searchType: 'AlphaFold',
      geneName: 'TP53',
    });
    const tab1Id = service.activeTabId;

    await service.renderProteinStructureResults({
      results: [{ pdbId: '2H1L', title: 'BRCA1 structure' }],
      searchType: 'PDB',
      geneName: 'BRCA1',
    });
    const tab2Id = service.activeTabId;

    expect(service.tabs.length).toBe(2);
    expect(service.activeTabId).toBe(tab2Id);

    // Close active tab
    service.closeProteinSidebarTab(tab2Id);
    expect(service.tabs.length).toBe(1);
    expect(service.activeTabId).toBe(tab1Id);

    // Close remaining tab
    document.querySelector('.protein-tab-close').click();
    expect(service.tabs.length).toBe(0);
    expect(service.activeTabId).toBeNull();

    const panel = document.getElementById('proteinStructuresSection');
    expect(panel.style.display).toBe('none');
    expect(panel.dataset.restorable).toBe('false');
  });

  it('should display different genes as separate tabs in the same sidebar', async () => {
    // 1. Search for TP53
    await service.renderProteinStructureResults({
      results: [{ uniprotId: 'P04637', proteinName: 'p53' }],
      searchType: 'AlphaFold',
      geneName: 'TP53',
    });

    // 2. Search for BRCA1
    await service.renderProteinStructureResults({
      results: [{ pdbId: '2H1L', title: 'BRCA1 structure' }],
      searchType: 'PDB',
      geneName: 'BRCA1',
    });

    const tabButtons = document.querySelectorAll('#proteinStructuresSection .protein-tab-button');
    expect(tabButtons.length).toBe(2);
    expect(tabButtons[0].textContent).toContain('TP53');
    expect(tabButtons[1].textContent).toContain('BRCA1');
  });

  it('restores the closed panel with the selected search and its database action', async () => {
    const pdbUrl = 'https://www.rcsb.org/structure/1TUP';
    await service.renderProteinStructureResults({
      results: [{ pdbId: '1TUP', pdbUrl }],
      searchType: 'PDB',
      geneName: 'TP53',
    });
    const activeTabId = service.activeTabId;
    const panel = document.getElementById('proteinStructuresSection');
    mockApp.uiManager.closePanel(panel.id);
    await Promise.resolve();

    expect(panel.style.display).toBe('none');
    document.querySelector('.sidebar-restore-chip[data-panel="proteinStructuresSection"]').click();
    expect(panel.style.display).toBe('block');
    expect(service.activeTabId).toBe(activeTabId);
    expect(mockApp.viewManager.updateCurrentViewSidebarPanel).not.toHaveBeenCalled();
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    panel.querySelector('.view-page-btn').click();
    expect(open).toHaveBeenCalledWith(pdbUrl, '_blank', 'noopener,noreferrer');
  });

  it('updates panel text in Chinese while preserving search data and existing controls', async () => {
    const i18n = new I18nManager();
    vi.stubGlobal('i18nManager', i18n);
    const title = '<p>Example structure</p>';
    await service.renderProteinStructureResults({
      results: [{ pdbId: '1TUP', title }],
      searchType: 'PDB',
      geneName: 'TP53',
    });
    const panel = document.getElementById('proteinStructuresSection');
    const viewerButton = panel.querySelector('.view-structure');

    i18n.commitLanguage('zh-CN', { ui, common }, {});

    expect(panel.querySelector('h3').textContent).toBe('蛋白质结构');
    expect(panel.querySelector('.protein-title').textContent).toBe(title);
    expect(panel.querySelector('.protein-title p')).toBeNull();
    expect(panel.querySelector('.protein-tab-close').getAttribute('aria-label')).toBe('关闭搜索：TP53 (PDB)');
    expect(viewerButton.textContent).toContain('查看三维结构');
    viewerButton.click();
    expect(mockChatManager.openProteinViewer).toHaveBeenCalledWith({ geneName: '1TUP', pdbId: '1TUP' });
  });

  it('should reuse persistent ProteinService instance inside ToolExecutionService', async () => {
    window.ToolResult = (await import('../../src/shared/tool-result.js')).default;
    const execServicePath = path.join(process.cwd(), 'src/renderer/modules/chat/services/ToolExecutionService.js');
    const execCode = fs
      .readFileSync(execServicePath, 'utf-8')
      .replace('window.ToolExecutionService = ToolExecutionService;', '');
    const execBody = `${execCode}; return new ToolExecutionService(mockApp, mockChatManager);`;
    const execFn = new Function('mockApp', 'mockChatManager', execBody);

    // Set up window.ProteinService mock constructor/class
    const mockProteinServiceInstance = service;
    window.ProteinService = vi.fn().mockImplementation(() => mockProteinServiceInstance);
    window.FileOperationService = vi.fn();
    window.AnnotationService = vi.fn();
    window.BlastService = vi.fn();
    window.GenomeAnalysisService = vi.fn();

    // Attach service to mockChatManager.services.protein
    mockChatManager.services.protein = mockProteinServiceInstance;

    const execService = execFn(mockApp, mockChatManager);

    // Spy on searchPdbStructures
    vi.spyOn(mockProteinServiceInstance, 'searchPdbStructures').mockResolvedValue({ success: true });

    // Execute tool search_pdb_structures
    await execService.execute('search_pdb_structures', { geneName: 'TP53' });

    // Verify it called searchPdbStructures on the persistent instance
    expect(mockProteinServiceInstance.searchPdbStructures).toHaveBeenCalledWith({ geneName: 'TP53' });

    // Clean up window globals
    delete window.ProteinService;
    delete window.FileOperationService;
    delete window.AnnotationService;
    delete window.BlastService;
    delete window.GenomeAnalysisService;
  });
});

describe('ProteinService - cancelling long polls', () => {
  // The InterPro job poll can wait up to two minutes. When the turn is cancelled
  // the poll has to stop, otherwise it keeps the tool queue busy well into
  // whatever runs next.
  let service;
  let mockChatManager;
  let controller;

  beforeEach(() => {
    controller = new AbortController();
    mockChatManager = { conversationState: { abortController: controller } };
    service = createService({}, mockChatManager);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('polls queued InterPro jobs and reports HTTP errors separately from timeouts', async () => {
    vi.spyOn(service, 'waitUnlessAborted').mockResolvedValue(undefined);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, text: async () => 'job-1' })
      .mockResolvedValueOnce({ ok: true, text: async () => 'QUEUED\n' })
      .mockResolvedValueOnce({ ok: true, text: async () => 'RUNNING' })
      .mockResolvedValueOnce({ ok: true, text: async () => 'FINISHED\n' })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ results: [] }) })
      .mockResolvedValueOnce({ ok: true, text: async () => 'job-2' })
      .mockResolvedValueOnce({ ok: false, status: 503 });
    vi.stubGlobal('fetch', fetchMock);
    const parameters = { sequence: 'ACDEFGHIKLMNPQRSTVWY', applications: ['Pfam'] };

    await expect(service.analyzeInterProDomains(parameters)).resolves.toMatchObject({ success: true, job_id: 'job-1' });
    await expect(service.analyzeInterProDomains(parameters)).resolves.toMatchObject({
      success: false,
      error: 'InterPro status request failed (HTTP 503) for job job-2',
    });
  });

  it('uses the UniProt search fields sent by the native tool schema', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ results: [] }) });
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      service.searchUniProtDatabase({
        search_query: 'DapA',
        search_type: 'gene_name',
        organism: 'Escherichia coli',
        reviewed_only: true,
        max_results: 7,
      })
    ).resolves.toMatchObject({ success: true });

    const { searchParams } = new URL(fetchMock.mock.calls[0][0]);
    expect(searchParams.get('query')).toBe('(gene:DapA) AND (organism_name:"Escherichia coli") AND (reviewed:true)');
    expect(searchParams.get('size')).toBe('7');
  });

  it('reports the turn as aborted once it is cancelled', () => {
    expect(service.isConversationAborted()).toBe(false);
    controller.abort();
    expect(service.isConversationAborted()).toBe(true);
  });

  it('treats a turn with no abort controller as live', () => {
    const bare = createService({}, { conversationState: {} });
    expect(bare.getConversationAbortSignal()).toBeNull();
    expect(bare.isConversationAborted()).toBe(false);
  });

  it('returns from the wait as soon as the turn is aborted', async () => {
    vi.useFakeTimers();
    try {
      let settled = false;
      const wait = service.waitUnlessAborted(5000).then(() => {
        settled = true;
      });

      await vi.advanceTimersByTimeAsync(10);
      expect(settled).toBe(false);

      controller.abort();
      await wait;
      expect(settled).toBe(true);
      // The pending timer must not resolve a second time or leak.
      await vi.advanceTimersByTimeAsync(5000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('still waits the full interval when the turn stays live', async () => {
    vi.useFakeTimers();
    try {
      let settled = false;
      const wait = service.waitUnlessAborted(5000).then(() => {
        settled = true;
      });

      await vi.advanceTimersByTimeAsync(4999);
      expect(settled).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      await wait;
      expect(settled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('resolves immediately when the turn was already aborted', async () => {
    controller.abort();
    await expect(service.waitUnlessAborted(5000)).resolves.toBeUndefined();
  });
});

describe('ProteinService - PDB search with no hits', () => {
  // RCSB answers a zero-hit search with HTTP 204 and an empty body. response.ok
  // is true for 204, so calling response.json() on it threw "Unexpected end of
  // JSON input" and a gene with no structures (e.g. ygaQ) surfaced as a failure.
  let service;

  beforeEach(() => {
    service = createService({}, {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reports zero results instead of throwing when RCSB returns 204', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 204,
        text: async () => '',
        json: async () => {
          throw new SyntaxError('Unexpected end of JSON input');
        },
      })
    );

    const result = await service.searchPdbStructures({ geneName: 'ygaQ', organism: 'Escherichia coli' });

    expect(result.success).toBe(true);
    expect(result.count).toBe(0);
    expect(result.results).toEqual([]);
    expect(result.error).toBeUndefined();
    expect(result.message).toContain('ygaQ');
  });

  it('treats an empty 200 body as zero results', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '   ' }));

    const result = await service.searchPdbStructures({ geneName: 'ygaQ' });

    expect(result.success).toBe(true);
    expect(result.count).toBe(0);
  });

  it('honours the snake_case max_results parameter declared in the tool schema', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204, text: async () => '' });
    vi.stubGlobal('fetch', fetchMock);

    await service.searchPdbStructures({ geneName: 'lacZ', max_results: 25 });

    const requestedUrl = decodeURIComponent(fetchMock.mock.calls[0][0]);
    expect(requestedUrl).toContain('"rows":25');
  });

  it('clamps max_results to the schema maximum of 50', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204, text: async () => '' });
    vi.stubGlobal('fetch', fetchMock);

    await service.searchPdbStructures({ geneName: 'lacZ', max_results: 500 });

    const requestedUrl = decodeURIComponent(fetchMock.mock.calls[0][0]);
    expect(requestedUrl).toContain('"rows":50');
  });

  it('still surfaces a genuine HTTP failure as an error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, text: async () => '' }));

    const result = await service.searchPdbStructures({ geneName: 'lacZ' });

    expect(result.success).toBe(false);
    expect(result.error).toContain('500');
  });
});

describe('advanced_uniprot_search parameter normalization', () => {
  const load = () => require('../../src/shared/protein-database');

  it('flattens the nested snake_case shape models actually emit', () => {
    const normalized = load().normalizeAdvancedUniprotParameters({
      query_fields: { protein_name: 'beta-galactosidase', organism: 'Escherichia coli' },
      boolean_operator: 'AND',
      filters: { reviewed_only: true },
      max_results: 10,
    });

    expect(normalized).toMatchObject({
      proteinName: 'beta-galactosidase',
      organism: 'Escherichia coli',
      reviewedOnly: true,
      limit: 10,
    });
  });

  it('still accepts the declared camelCase schema', () => {
    const normalized = load().normalizeAdvancedUniprotParameters({
      proteinName: 'beta-galactosidase',
      geneName: 'lacZ',
      reviewedOnly: true,
      limit: 5,
    });

    expect(normalized).toMatchObject({
      proteinName: 'beta-galactosidase',
      geneName: 'lacZ',
      reviewedOnly: true,
      limit: 5,
    });
  });

  it('preserves separate keyword filters and defaults the limit', () => {
    const normalized = load().normalizeAdvancedUniprotParameters({ keywords: ['hydrolase', 'glycosidase'] });

    expect(normalized.keywords).toEqual(['hydrolase', 'glycosidase']);
    expect(normalized.limit).toBe(20);
  });

  it('yields no query fields for an empty call so the caller still errors', () => {
    const normalized = load().normalizeAdvancedUniprotParameters({});

    expect(normalized.proteinName).toBeUndefined();
    expect(normalized.geneName).toBeUndefined();
    expect(normalized.organism).toBeUndefined();
  });
});
