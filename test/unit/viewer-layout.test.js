import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const UIManager = require('../../src/renderer/modules/UIManager.js');
const ChatWindowCommands = require('../../src/renderer/modules/chat/services/ChatWindowCommands.js');
const BuiltInToolsIntegration = require('../../tools_registry/builtin_tools_integration.js');
const UtilityTools = require('../../src/mcp-tools/utility/UtilityTools.js');
const ToolCapabilityPolicy = require('../../src/renderer/modules/chat/services/ToolCapabilityPolicy.js');
const { isReadOnlyToolName } = require('../../src/shared/tool-side-effects.js');
const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');

describe('viewer layout preset tools', () => {
  let chat;
  let browser;
  let config;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="viewerLayouts">
        <button data-view="genes" data-dock="bottom" aria-pressed="false"></button>
        <button data-view="genes" data-dock="right" aria-pressed="false"></button>
        <button data-view="plasmid" data-dock="bottom" aria-pressed="false"></button>
        <button data-view="plasmid" data-dock="right" aria-pressed="false"></button>
      </div>
      <div id="viewerContainer">
        <div id="sequenceDisplaySection"></div>
        <div id="splitter"></div>
      </div>
    `;
    config = new Map();
    const plasmidView = {
      available: true,
      active: false,
      needsLargeRecordApproval: false,
      setOpen: vi.fn(function setOpen(open) {
        if (open && this.needsLargeRecordApproval) return false;
        this.active = Boolean(open) && this.available;
        return this.active;
      }),
    };
    browser = {
      currentChromosome: 'chr1',
      currentSequence: { chr1: 'ATGCGTACGT' },
      visibleTracks: new Set(['genes', 'sequence']),
      plasmidView,
      sequenceUtils: {
        toggleSequenceTrackCollapse: vi.fn(collapsed => {
          document.getElementById('sequenceDisplaySection').classList.toggle('collapsed', Boolean(collapsed));
        }),
      },
      configManager: {
        get: key => config.get(key),
        set: vi.fn(async (key, value) => config.set(key, value)),
      },
    };
    window.SidebarControls = {
      applyVisibleTracks: vi.fn((targetBrowser, tracks) => {
        targetBrowser.visibleTracks = new Set(tracks);
      }),
    };
    browser.uiManager = Object.assign(Object.create(UIManager.prototype), { genomeBrowser: browser });
    chat = { app: browser, configManager: browser.configManager };
  });

  afterEach(() => {
    document.body.innerHTML = '';
    delete window.SidebarControls;
  });

  it('reports the active preset, availability, and custom states via get_viewer_layout', () => {
    expect(ChatWindowCommands.getViewerLayout(chat)).toMatchObject({
      success: true,
      activePreset: 'genes_bottom',
      view: 'genes',
      sequenceDock: 'bottom',
      sequenceVisible: true,
      sequenceCollapsed: false,
    });

    // Collapsing sequence panel puts the viewer into a custom state (activePreset: null).
    document.getElementById('sequenceDisplaySection').classList.add('collapsed');
    expect(ChatWindowCommands.getViewerLayout(chat)).toMatchObject({
      success: true,
      activePreset: null,
      sequenceCollapsed: true,
    });

    // Linear record where plasmid view is unavailable disables only plasmid presets.
    browser.plasmidView.available = false;
    const state = ChatWindowCommands.getViewerLayout(chat);
    expect(state.presets.map(p => [p.id, p.available])).toEqual([
      ['genes_bottom', true],
      ['genes_right', true],
      ['plasmid_bottom', false],
      ['plasmid_right', false],
    ]);
  });

  it('applies all 4 presets atomically, uncollapses sequence, and enables genes/sequence tracks', async () => {
    browser.visibleTracks = new Set();
    document.getElementById('sequenceDisplaySection').classList.add('collapsed');

    expect(await ChatWindowCommands.setViewerLayout(chat, { preset: 'genes_right' })).toMatchObject({
      success: true,
      preset: 'genes_right',
      view: 'genes',
      sequenceDock: 'right',
      sequenceVisible: true,
      sequenceCollapsed: false,
    });
    expect(window.SidebarControls.applyVisibleTracks).toHaveBeenCalled();
    expect(browser.visibleTracks.has('genes')).toBe(true);
    expect(browser.visibleTracks.has('sequence')).toBe(true);
    expect(document.getElementById('viewerContainer').dataset.sequenceDock).toBe('right');
    expect(document.getElementById('splitter').getAttribute('aria-orientation')).toBe('vertical');

    expect(await ChatWindowCommands.setViewerLayout(chat, { preset: 'plasmid_right' })).toMatchObject({
      success: true,
      preset: 'plasmid_right',
      view: 'plasmid',
      sequenceDock: 'right',
    });
    expect(browser.plasmidView.setOpen).toHaveBeenCalledWith(true, { interactive: false });

    expect(await ChatWindowCommands.setViewerLayout(chat, { preset: 'plasmid_bottom' })).toMatchObject({
      success: true,
      preset: 'plasmid_bottom',
      view: 'plasmid',
      sequenceDock: 'bottom',
    });
    expect(document.getElementById('splitter').getAttribute('aria-orientation')).toBe('horizontal');

    expect(await ChatWindowCommands.setViewerLayout(chat, { preset: 'genes_bottom' })).toMatchObject({
      success: true,
      preset: 'genes_bottom',
      view: 'genes',
      sequenceDock: 'bottom',
    });
    expect(browser.plasmidView.setOpen).toHaveBeenCalledWith(false, { interactive: false });
  });

  it('guards invalid presets, missing sequences, unavailable plasmid mode, large-record approval, and aborts', async () => {
    expect(await ChatWindowCommands.setViewerLayout(chat, { preset: 'unknown' })).toMatchObject({ success: false });

    // Large record approval leaves sequence dock untouched.
    browser.plasmidView.needsLargeRecordApproval = true;
    expect(await ChatWindowCommands.setViewerLayout(chat, { preset: 'plasmid_right' })).toMatchObject({
      success: false,
      code: 'APPROVAL_REQUIRED',
    });
    expect(config.has('ui.sequencePanelDock')).toBe(false);

    // Plasmid unavailable.
    browser.plasmidView.needsLargeRecordApproval = false;
    browser.plasmidView.available = false;
    expect(await ChatWindowCommands.setViewerLayout(chat, { preset: 'plasmid_bottom' })).toMatchObject({
      success: false,
    });

    // No genome sequence loaded.
    browser.currentSequence = {};
    expect(await ChatWindowCommands.setViewerLayout(chat, { preset: 'genes_bottom' })).toMatchObject({
      success: false,
    });

    // Aborted signal throws AbortError without touching config.
    const signal = AbortSignal.abort();
    await expect(
      ChatWindowCommands.setViewerLayout(chat, { preset: 'genes_right', __executionContext: { signal } })
    ).rejects.toMatchObject({ name: 'AbortError' });
    await expect(() => ChatWindowCommands.getViewerLayout(chat, { __executionContext: { signal } })).toThrow();
    expect(browser.configManager.set).not.toHaveBeenCalled();
  });

  it('is discoverable in English and Chinese with matching registry, MCP, policy, and read-only contracts', () => {
    const builtIn = new BuiltInToolsIntegration();
    const mcpTools = new UtilityTools({}).getTools();
    const policy = new ToolCapabilityPolicy();

    for (const query of [
      'Switch to plasmid view with sequence on the right',
      'Show the genes track with sequence below',
      'Apply viewer layout preset plasmid_bottom',
      '切换到质粒视图并把序列放在右侧',
    ]) {
      expect(builtIn.analyzeBuiltInToolRelevance(query).map(r => r.name)).toContain('set_viewer_layout');
    }
    expect(
      builtIn.analyzeBuiltInToolRelevance('What viewer layout preset is currently active?').map(r => r.name)
    ).toContain('get_viewer_layout');

    expect(builtIn.builtInToolsMap.get('get_viewer_layout').method).toBe('getViewerLayout');
    expect(builtIn.builtInToolsMap.get('set_viewer_layout').method).toBe('setViewerLayout');
    expect(mcpTools.get_viewer_layout.parameters).toEqual(manifest.toolsByName.get_viewer_layout.parameters);
    expect(mcpTools.set_viewer_layout.parameters).toEqual(manifest.toolsByName.set_viewer_layout.parameters);
    expect(policy.getPolicyForTool('get_viewer_layout').name).toBe('system_utility');
    expect(policy.getPolicyForTool('set_viewer_layout').name).toBe('system_utility');
    expect(isReadOnlyToolName('get_viewer_layout')).toBe(true);
    expect(isReadOnlyToolName('set_viewer_layout')).toBe(false);
  });
});

describe('Viewer layout UI controls', () => {
  const fs = require('node:fs');
  const UIManager = require('../../src/renderer/modules/UIManager.js');
  const SequenceUtils = require('../../src/renderer/modules/SequenceUtils.js');
  const SidebarControls = require('../../src/renderer/modules/browser/SidebarControls.js');
  const page = new DOMParser().parseFromString(fs.readFileSync('src/renderer/index.html', 'utf8'), 'text/html');
  const preset = (view, dock) => document.querySelector(`#viewerLayouts [data-view="${view}"][data-dock="${dock}"]`);
  let browser;
  let ui;

  function mountUi() {
    document.body.innerHTML =
      page.getElementById('viewerLayouts').outerHTML +
      `
      <select id="chromosomeSelect"><option>record</option></select>
      <div id="viewerContainer"><div id="splitter"></div>
        <div id="sequenceDisplaySection" class="collapsed"><div id="sequenceDisplay" class="collapsed">
          ${page.getElementById('toggleSequenceCollapseBtn').parentElement.outerHTML}
        </div></div>
      </div>`;
    vi.stubGlobal('SidebarControls', SidebarControls);
    browser = {
      currentChromosome: 'record',
      currentSequence: { record: 'ACGT' },
      configManager: new Map(),
      visibleTracks: new Set(['gc']),
      trackVisibility: {},
      updateTrackVisibilityUI: () => SidebarControls.updateTrackVisibilityUI(browser),
      displayGenomeView: vi.fn(),
      plasmidView: {
        available: true,
        active: false,
        setOpen(open) {
          this.active = open;
          return open;
        },
      },
    };
    ui = browser.uiManager = Object.assign(Object.create(UIManager.prototype), { genomeBrowser: browser });
    browser.sequenceUtils = Object.assign(Object.create(SequenceUtils.prototype), { genomeBrowser: browser });
    ui.initializeSplitter();
    ui.updateSequencePanelLayout();
  }

  it('switches all four layouts, restores hidden tracks and follows manual dock changes', async () => {
    mountUi();
    try {
      for (const view of ['plasmid', 'genes']) {
        for (const dock of ['right', 'bottom']) {
          const button = preset(view, dock);
          button.click();
          await Promise.resolve();
          expect(browser.plasmidView.active).toBe(view === 'plasmid');
          expect(document.getElementById('viewerContainer').dataset.sequenceDock).toBe(dock);
          expect(document.getElementById('splitter').style.display).toBe('flex');
          expect([...document.querySelectorAll('[aria-pressed="true"]')]).toEqual([button]);
          const collapse = document.getElementById('toggleSequenceCollapseBtn');
          const locked = view === 'plasmid' && dock === 'right';
          expect(collapse.disabled).toBe(locked);
          expect(collapse.hidden).toBe(locked);
          expect(collapse.parentElement.style.display).toBe(locked ? 'none' : '');
          if (view === 'plasmid') expect(browser.visibleTracks).toEqual(new Set(['gc']));
        }
      }
      expect(browser.visibleTracks).toEqual(new Set(['gc', 'sequence', 'genes']));
      expect(browser.trackVisibility).toMatchObject({ genes: true, sequence: true });
      await ui.setSequencePanelDock('right');
      expect(preset('genes', 'right').getAttribute('aria-pressed')).toBe('true');
      browser.sequenceUtils.toggleSequenceTrackCollapse(true);
      expect(document.querySelector('[aria-pressed="true"]')).toBeNull();

      browser.plasmidView.setOpen(true);
      ui.updateSequencePanelLayout();
      ui.toggleSequencePanel();
      browser.sequenceUtils.toggleSequenceTrackCollapse(true);
      expect(ui.getViewerLayoutState().activePreset).toBe('plasmid_right');
      expect(document.getElementById('toggleSequenceCollapseBtn').getAttribute('aria-expanded')).toBe('true');
      expect(document.getElementById('splitter').style.display).toBe('flex');
    } finally {
      vi.unstubAllGlobals();
      document.body.replaceChildren();
    }
  });

  it('leaves the panel alone when map opening is cancelled or unavailable', async () => {
    mountUi();
    try {
      browser.plasmidView.setOpen = vi.fn(() => false);
      await ui.applyViewerLayout('plasmid', 'right');
      expect(browser.plasmidView.setOpen).toHaveBeenCalledWith(true, { interactive: true });
      expect(browser.configManager.size).toBe(0);
      expect(document.getElementById('sequenceDisplaySection').classList.contains('collapsed')).toBe(true);
      browser.plasmidView.available = false;
      ui.updateSequencePanelLayout();
      expect(preset('plasmid', 'right').disabled).toBe(true);
      expect(preset('genes', 'right').disabled).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      document.body.replaceChildren();
    }
  });
});
