import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';

const require = createRequire(import.meta.url);
const WorkspaceActions = require('../../src/renderer/modules/WorkspaceActions.js');
const ChatWindowCommands = require('../../src/renderer/modules/chat/services/ChatWindowCommands.js');
const BuiltInToolsIntegration = require('../../tools_registry/builtin_tools_integration.js');
const UtilityTools = require('../../src/mcp-tools/utility/UtilityTools.js');
const ToolCapabilityPolicy = require('../../src/renderer/modules/chat/services/ToolCapabilityPolicy.js');
const { isReadOnlyToolName } = require('../../src/shared/tool-side-effects.js');
const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');

// Load browser-style classes used alongside WorkspaceActions
require('../../src/renderer/modules/GenomeToolbar.js');

function buildWorkspaceDom() {
  document.body.innerHTML = `
    <header class="header">
      <button id="blastBtn" title="Open BLAST Search"></button>
      <button id="advancedSearchBtn" title="Advanced Search"></button>
      <button id="annotationReviewHeaderBtn" title="Open Annotation Review"></button>
      <button id="benchmarkBtn" title="Open LLM Benchmark"></button>
    </header>
    <button id="newViewButton" title="New View"></button>
    <aside id="sidebar"></aside>
    <div id="genomeToolbar">
      <div data-control="sidebar"><input id="toggleSidebar" type="checkbox" checked /></div>
      <div data-control="chromosome"><select id="chromosomeSelect"><option value="chr1" selected>chr1</option></select></div>
      <div data-control="navigation">
        <button id="goToStartBtn" data-tooltip="Jump to start of sequence"></button>
        <button id="pagePrevBtn" data-tooltip="Previous page"></button>
        <button id="pageNextBtn" data-tooltip="Next page"></button>
        <button id="goToEndBtn" data-tooltip="Jump to end of sequence"></button>
      </div>
      <div data-control="zoom">
        <button id="zoomInBtn" data-tooltip="Zoom in"></button>
        <button id="zoomOutBtn" data-tooltip="Zoom out"></button>
        <button id="resetZoomBtn" data-tooltip="Reset view to the first 10 kb"></button>
      </div>
      <div data-control="labels">
        <button id="toggleGenomeToolbarDisplay" data-tooltip="Show only toolbar icons"></button>
      </div>
      <div data-control="editing"><button id="showActionListBtn" title="Show Edit Queue"></button><button id="rollbackBtn" title="Manage Session Checkpoints"></button></div>
      <div data-control="tracks">
        <div id="trackCheckboxes">
          <label><input type="checkbox" id="trackGenes" value="genes" checked /> Genes & Features</label>
          <label><input type="checkbox" id="trackGC" value="gc" checked /> GC Content</label>
          <label><input type="checkbox" id="trackVariants" value="variants" /> VCF Variants</label>
        </div>
      </div>
      <div data-control="filters">
        <div id="featureFilterCheckboxes">
          <label><input type="checkbox" id="showGenes" /> Genes</label>
          <label><input type="checkbox" id="showCDS" checked /> CDS</label>
          <label><input type="checkbox" id="showPromoter" checked /> Promoters</label>
        </div>
      </div>
      <div data-control="add"></div>
      <div data-control="primers"><button id="openPrimerLibraryBtn">Primer Library</button></div>
      <div data-control="bookmarks"><button id="bookmarksBtn" data-tooltip="Manage bookmarks"></button></div>
      <div data-control="highlights"><button id="highlightsBtn" data-tooltip="Manage highlights"></button></div>
      <div data-control="plasmid"><button id="plasmidModeBtn" aria-label="Plasmid View"></button></div>
      <div data-control="cli"><button id="cliConsoleBtn" data-tooltip="Run tools from the command line"></button></div>
      <div data-control="chat"></div>
      <div data-control="search"><button id="toolbarSearch"></button></div>
      <div data-control="trackSettings"><button id="toolbarTracks"></button></div>
      <div class="toolbar-customize"><button id="customizeGenomeToolbar"></button></div>
    </div>
    <div id="sidebarFeatureFilters">
      <input type="checkbox" id="sidebarShowGenes" />
      <input type="checkbox" id="sidebarShowCDS" checked />
      <input type="checkbox" id="sidebarShowPromoter" checked />
    </div>
    <div id="toolbar-tab">
      <div id="toolbarControls"></div>
      <button type="button" data-layout="browse">Browse</button>
      <button type="button" data-layout="edit">Edit</button>
      <button type="button" data-layout="all">All</button>
      <button type="button" data-layout="reset">Reset</button>
      <select id="toolbarSpacing">
        <option value="compact">Compact</option>
        <option value="normal" selected>Standard</option>
        <option value="roomy">Spacious</option>
      </select>
    </div>
    <div id="settingsCenterModal">
      <button class="settings-center-close" aria-label="Close settings"></button>
    </div>
    <dialog id="activityLogDialog"></dialog>
    <dialog id="workspaceActions">
      <header>
        <h3 id="workspaceActionsTitle">Workspace Actions</h3>
        <button type="button" class="workspace-actions-close" aria-label="Close">&times;</button>
      </header>
      <input type="search" />
      <div class="workspace-action-groups"></div>
      <div class="workspace-action-list"></div>
      <footer><output role="status"></output></footer>
    </dialog>
  `;

  // Polyfill showModal / close for JSDOM <dialog>
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.open = false;
    dialog.showModal = vi.fn(() => {
      dialog.open = true;
    });
    dialog.close = vi.fn(() => {
      dialog.open = false;
    });
  }
}

function createMockContext() {
  buildWorkspaceDom();

  const settingsState = { isOpen: false, activePaneId: null };
  window.SettingsCenter = {
    PANES: [
      { id: 'general.appearance', label: 'Appearance', keywords: ['theme', '外观'] },
      { id: 'general.toolbar', label: 'Toolbar', keywords: ['toolbar', '工具栏'] },
      { id: 'tools.blast', label: 'BLAST+', keywords: ['blast', '比对'] },
    ],
  };
  window.settingsCenter = {
    get isOpen() {
      return settingsState.isOpen;
    },
    get activePaneId() {
      return settingsState.activePaneId;
    },
    paneLabel: pane => pane.label,
    open: vi.fn(paneId => {
      settingsState.isOpen = true;
      settingsState.activePaneId = paneId;
      return true;
    }),
    close: vi.fn(() => {
      settingsState.isOpen = false;
      settingsState.activePaneId = null;
      return true;
    }),
  };

  const manager = {
    settings: { genomeToolbarIconsOnly: false, genomeToolbarLayout: {} },
    updateSetting(key, value) {
      this.settings[key] = value;
    },
    setGenomeToolbarIconsOnly(value) {
      this.settings.genomeToolbarIconsOnly = Boolean(value);
    },
  };
  manager.toolbar = new window.GenomeToolbar(manager);
  manager.toolbar.apply();

  const browser = {
    currentChromosome: 'chr1',
    currentSequence: { chr1: 'ATGC'.repeat(5000) },
    currentPosition: { start: 1000, end: 5000 },
    geneFilters: { genes: false, CDS: true, promoter: true },
    featureVisibility: { genes: false, CDS: true, promoter: true },
    generalSettingsManager: manager,
    navigationManager: {
      navigateToStart: vi.fn(() => {
        browser.currentPosition = { start: 0, end: 4000 };
      }),
      navigatePrevious: vi.fn(() => {
        browser.currentPosition = { start: 0, end: 4000 };
      }),
      navigateNext: vi.fn(() => {
        browser.currentPosition = { start: 5000, end: 9000 };
      }),
      navigateToEnd: vi.fn(() => {
        browser.currentPosition = { start: 16000, end: 20000 };
      }),
      zoomIn: vi.fn(() => {
        browser.currentPosition = { start: 2000, end: 4000 };
      }),
      zoomOut: vi.fn(() => {
        browser.currentPosition = { start: 0, end: 8000 };
      }),
      resetZoom: vi.fn(() => {
        browser.currentPosition = { start: 0, end: 10000 };
      }),
    },
    uiManager: {
      setSidebarCollapsed: vi.fn(collapsed => {
        document.getElementById('sidebar').classList.toggle('collapsed', collapsed);
        return true;
      }),
    },
    viewManager: {
      bannerCollapsed: false,
      setBannerCollapsed: vi.fn(collapsed => {
        browser.viewManager.bannerCollapsed = collapsed;
        return true;
      }),
      createNewView: vi.fn(() => true),
      onTrackSettingsChanged: vi.fn(),
    },
    plasmidView: {
      available: true,
      active: false,
      setOpen: vi.fn(open => {
        browser.plasmidView.active = open;
        return open;
      }),
    },
    advancedSearchManager: { showModal: vi.fn() },
    blastManager: { showBlastModal: vi.fn() },
    bookmarkPanelUI: { open: vi.fn() },
    highlightsUI: { open: vi.fn() },
    primerLibraryUI: { open: vi.fn() },
    actionManager: { showActionList: vi.fn() },
    checkpointManager: { showCheckpointList: vi.fn() },
    annotationReviewManager: { showReviewCenter: vi.fn() },
    activityLog: { dialog: document.getElementById('activityLogDialog'), open: vi.fn(() => true) },
    openBenchmarkInterface: vi.fn(),
    updateVisibleTracks: vi.fn(),
    updateGeneDisplay: vi.fn(),
    setFeatureFilter: vi.fn((id, value) => {
      const box = document.getElementById(id);
      if (!box) return false;
      box.checked = Boolean(value);
      const sidebarBox = document.getElementById(id.replace(/^show/, 'sidebarShow'));
      if (sidebarBox) sidebarBox.checked = Boolean(value);
      return true;
    }),
  };

  window.electronAPI = { openCliConsole: vi.fn(() => Promise.resolve()) };
  const actions = new WorkspaceActions(browser);
  browser.workspaceActions = actions;
  return { browser, manager, actions };
}

describe('WorkspaceActions unified UI & LLM action catalog', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    delete window.settingsCenter;
    delete window.SettingsCenter;
    delete window.electronAPI;
    delete window.i18nManager;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists all trusted groups and filters by group, query (EN/ZH), and availability', () => {
    const { browser, actions } = createMockContext();
    const all = actions.list();
    expect(all.success).toBe(true);
    expect(all.groups).toEqual(
      expect.arrayContaining(['workspace', 'settings', 'navigation', 'filter', 'track', 'toolbar'])
    );

    const settingsOnly = actions.list({ group: 'settings' });
    expect(settingsOnly.actions.map(a => a.id)).toEqual([
      'settings.general.appearance',
      'settings.general.toolbar',
      'settings.tools.blast',
      'settings.close',
    ]);
    expect(settingsOnly.actions.find(a => a.id === 'settings.close').available).toBe(false);

    const zhSearch = actions.list({ query: '工具栏' });
    expect(zhSearch.actions.some(a => a.id === 'settings.general.toolbar')).toBe(true);
    expect(zhSearch.actions.some(a => a.id === 'toolbar.iconsOnly')).toBe(true);

    // Navigation becomes unavailable when no sequence is loaded
    browser.currentSequence = {};
    const availableNav = actions.list({ group: 'navigation', availableOnly: true });
    expect(availableNav.actions).toEqual([]);
  });

  it('executes settings panes, navigation, feature filters, tracks, toolbar presets, and workspace dialogs', async () => {
    const { browser, manager, actions } = createMockContext();

    // Settings pane + close
    await expect(actions.run({ id: 'settings.tools.blast' })).resolves.toMatchObject({
      success: true,
      id: 'settings.tools.blast',
      state: true,
    });
    expect(window.settingsCenter.open).toHaveBeenCalledWith('tools.blast');
    await expect(actions.run({ id: 'settings.close' })).resolves.toMatchObject({
      success: true,
      id: 'settings.close',
    });
    expect(window.settingsCenter.close).toHaveBeenCalled();

    // Navigation returns updated position
    await expect(actions.run({ id: 'navigation.reset' })).resolves.toMatchObject({
      success: true,
      id: 'navigation.reset',
      position: { start: 0, end: 10000 },
    });

    // Feature filter updates both toolbar and sidebar checkboxes
    await expect(actions.run({ id: 'filter.promoter', value: false })).resolves.toMatchObject({
      success: true,
      id: 'filter.promoter',
      state: false,
    });
    expect(document.getElementById('showPromoter').checked).toBe(false);
    expect(document.getElementById('sidebarShowPromoter').checked).toBe(false);

    // Track checkbox toggle
    await expect(actions.run({ id: 'track.variants', value: true })).resolves.toMatchObject({
      success: true,
      id: 'track.variants',
      state: true,
    });
    expect(browser.updateVisibleTracks).toHaveBeenCalled();

    // Toolbar preset, iconsOnly, spacing, and per-control toggle
    await expect(actions.run({ id: 'toolbar.preset.edit' })).resolves.toMatchObject({
      success: true,
      id: 'toolbar.preset.edit',
      state: true,
    });
    expect(manager.toolbar.layout.hidden).not.toContain('editing');
    expect(manager.toolbar.layout.hidden).toContain('bookmarks');

    await expect(actions.run({ id: 'toolbar.iconsOnly', value: true })).resolves.toMatchObject({
      success: true,
      state: true,
    });
    await expect(actions.run({ id: 'toolbar.spacing.compact' })).resolves.toMatchObject({
      success: true,
      state: true,
    });
    expect(manager.toolbar.layout.spacing).toBe('compact');

    await expect(actions.run({ id: 'toolbar.bookmarks', value: true })).resolves.toMatchObject({
      success: true,
      state: true,
    });
    expect(manager.toolbar.layout.hidden).not.toContain('bookmarks');

    // Workspace toggles & dialog launchers
    await expect(actions.run({ id: 'workspace.sidebar', value: false })).resolves.toMatchObject({
      success: true,
      state: false,
    });
    await expect(actions.run({ id: 'workspace.banner', value: false })).resolves.toMatchObject({
      success: true,
      state: false,
    });
    await expect(actions.run({ id: 'workspace.plasmidView', value: true })).resolves.toMatchObject({
      success: true,
      state: true,
    });
    await expect(actions.run({ id: 'workspace.activityLog' })).resolves.toMatchObject({ success: true });
    expect(browser.activityLog.open).toHaveBeenCalled();
  });

  it('enforces strict input validation and rejects untrusted or mismatched actions', async () => {
    const { actions } = createMockContext();

    // Never accepts DOM selectors, arbitrary method names, or unknown IDs
    await expect(actions.run({ id: '#deleteAllBtn' })).resolves.toMatchObject({ success: false });
    await expect(actions.run({ id: 'settings.close' })).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining('unavailable'),
    });

    // Toggle requires boolean; trigger rejects any value
    await expect(actions.run({ id: 'filter.CDS' })).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining('boolean'),
    });
    await expect(actions.run({ id: 'filter.CDS', value: 'true' })).resolves.toMatchObject({ success: false });
    await expect(actions.run({ id: 'settings.tools.blast', value: true })).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining('does not accept a value'),
    });

    // Non-string query is rejected
    expect(actions.list({ query: 123 })).toMatchObject({ success: false });
  });

  it('binds the #workspaceActions command palette dialog with search, group filters, toggles, and Cmd/Ctrl+K', async () => {
    const { actions } = createMockContext();
    actions.bindDialog();

    const dialog = document.getElementById('workspaceActions');
    const search = dialog.querySelector('input');

    // Opens via toggleDialog (used by View -> Command Palette… menu IPC)
    actions.toggleDialog();
    expect(dialog.open).toBe(true);
    expect(dialog.querySelectorAll('.workspace-action-item').length).toBeGreaterThan(10);

    // Filter by group chip
    dialog.querySelector('.workspace-action-group-btn[data-group="filter"]').click();
    const filterButtons = [...dialog.querySelectorAll('.workspace-action-item')];
    expect(filterButtons.every(btn => btn.dataset.actionId.startsWith('filter.'))).toBe(true);

    // Toggling a boolean filter keeps dialog open and flips aria-pressed
    const cdsBtn = dialog.querySelector('[data-action-id="filter.CDS"]');
    expect(cdsBtn.getAttribute('aria-pressed')).toBe('true');
    await cdsBtn.onclick();
    expect(dialog.open).toBe(true);
    expect(document.getElementById('showCDS').checked).toBe(false);
    expect(dialog.querySelector('[data-action-id="filter.CDS"]').getAttribute('aria-pressed')).toBe('false');

    // Search + trigger action closes dialog
    dialog.querySelector('.workspace-action-group-btn[data-group=""]').click();
    search.value = 'blast';
    search.oninput();
    const blastBtn = dialog.querySelector('[data-action-id="settings.tools.blast"]');
    expect(blastBtn).toBeTruthy();
    await blastBtn.onclick();
    expect(dialog.open).toBe(false);
    expect(window.settingsCenter.open).toHaveBeenCalledWith('tools.blast');

    // Cmd/Ctrl+K toggles dialog open and closed
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    expect(dialog.open).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
    expect(dialog.open).toBe(false);

    // Header toolbar no longer renders the Actions button; native View menu exposes Command Palette…
    const indexHtml = fs.readFileSync(path.resolve('src/renderer/index.html'), 'utf8');
    const genomeMenu = fs.readFileSync(path.resolve('src/main/menus/genome.js'), 'utf8');
    expect(indexHtml).not.toContain('id="openWorkspaceActions"');
    expect(genomeMenu).toContain("label: 'Command Palette…'");
    expect(genomeMenu).toContain("sendToCurrentMainWindow('toggle-command-palette')");
  });

  it('routes ChatWindowCommands, registers across built-in/MCP/policy/CLI surfaces, and detects EN/ZH queries', async () => {
    const { browser } = createMockContext();
    const chat = { app: browser };

    const listed = await ChatWindowCommands.listUiActions(chat, { group: 'toolbar' });
    expect(listed.success).toBe(true);
    expect(listed.actions.some(a => a.id === 'toolbar.preset.browse')).toBe(true);

    const ran = await ChatWindowCommands.runUiAction(chat, { id: 'toolbar.preset.browse' });
    expect(ran.success).toBe(true);

    // Registry, MCP, policy, and read-only side-effect classification
    const integration = new BuiltInToolsIntegration();
    const utilityTools = new UtilityTools({}).getTools();
    const policy = new ToolCapabilityPolicy();

    for (const toolName of ['list_ui_actions', 'run_ui_action']) {
      expect(integration.builtInToolsMap.has(toolName)).toBe(true);
      expect(utilityTools[toolName]).toBeDefined();
      expect(utilityTools[toolName].parameters).toEqual(manifest.toolsByName[toolName].parameters);
      expect(policy.getPolicyForTool(toolName).name).toBe('system_utility');
    }

    expect(isReadOnlyToolName('list_ui_actions')).toBe(true);
    expect(isReadOnlyToolName('run_ui_action')).toBe(false);

    // EN + ZH relevance detection
    expect(
      integration.analyzeBuiltInToolRelevance('Switch the toolbar layout preset to edit').map(t => t.name)
    ).toEqual(expect.arrayContaining(['list_ui_actions', 'run_ui_action']));
    expect(integration.analyzeBuiltInToolRelevance('打开活动日志并隐藏特征筛选里的启动子').map(t => t.name)).toEqual(
      expect.arrayContaining(['list_ui_actions', 'run_ui_action'])
    );
  });
});
