import { describe, expect, it, vi } from 'vitest';
import ChatManager from '../../src/renderer/modules/ChatManager.js';
import DynamicToolsSnapshotAdapter from '../../src/renderer/modules/DynamicToolsSnapshotAdapter.js';
import registry from '../../tools_registry/generated/tool-registry-manifest.json';

function createChat({ plasmid = true } = {}) {
  const trackSettings = {
    genes: { showRestrictionSites: true },
    sequence: { showRestrictionSites: true, showPrimers: true },
  };
  const plasmidView = {
    active: plasmid,
    circular: true,
    showEnzymes: true,
    displaySettings: { showEnzymes: true, showPrimers: true },
    applyDisplaySettings: vi.fn(settings => {
      plasmidView.displaySettings = settings;
      plasmidView.showEnzymes = settings.showEnzymes;
    }),
  };
  const trackRenderer = {
    getTrackSettings: type => trackSettings[type],
    saveTrackSettings: vi.fn((type, settings) => {
      trackSettings[type] = settings;
    }),
    applySettingsToTrack: vi.fn(),
  };
  const app = {
    windowId: 'plasmid-tab',
    currentChromosome: 'pUC19',
    visibleTracks: new Set(['genes', 'sequence']),
    plasmidView,
    trackRenderer,
  };
  const chat = Object.assign(Object.create(ChatManager.prototype), {
    app,
    genomeBrowser: app,
    getVisibleTracks: () => [...app.visibleTracks],
    getCurrentWorkingDirectory: () => null,
  });
  return { chat, plasmidView, trackRenderer };
}

describe('restriction-site overlay tools', () => {
  const adapter = new DynamicToolsSnapshotAdapter(registry, { agentSystemEnabled: false });

  it.each(['hidden the enzymes', 'hide the enzymes', '隐藏酶切位点'])(
    'advertises the display action for "%s"',
    async query => {
      const { nativeTools, systemPrompt } = await adapter.generateDynamicSystemPrompt(
        query,
        {
          genomeBrowser: {
            displayMode: 'plasmid',
            activeViewId: 'view1',
            restrictionSiteOverlays: { plasmid_map: true, sequence: true },
          },
        },
        { selectionLimit: 5 }
      );
      expect(nativeTools[0].function.name).toBe('toggle_track');
      expect(nativeTools.map(tool => tool.function.name)).not.toContain('find_restriction_sites');
      expect(nativeTools.map(tool => tool.function.name)).not.toContain('toggle_restriction_enzyme_browser');
      expect(systemPrompt).toContain('Display mode: plasmid');
      expect(systemPrompt).toContain('Active view ID: view1');
      expect(systemPrompt).toContain('{"plasmid_map":true,"sequence":true}');
      expect(adapter.validateToolCall('toggle_track', { track_name: 'restriction_sites', visible: false }).valid).toBe(
        true
      );
    }
  );

  it('offers the existing state tools for status and preserves enzyme catalog lookup', () => {
    expect(adapter.selectRelevantTools('Are restriction sites visible?', {}, 1)[0].name).toBe('get_track_status');
    expect(adapter.selectRelevantTools('Show the current tab status', {}, 1)[0].name).toBe('get_current_state');
    expect(adapter.selectRelevantTools('List available restriction enzymes', {}, 1)[0].name).toBe(
      'list_restriction_enzymes'
    );
  });

  it('hides both plasmid view overlays and reports the resulting settings', async () => {
    const { chat, plasmidView, trackRenderer } = createChat();
    expect(await chat.executeLocalTool('get_track_status', {})).toMatchObject({
      restrictionSiteOverlays: { plasmid_map: true, sequence: true },
    });
    const hide = { track_name: 'restriction_sites', visible: false };
    expect(await chat.executeLocalTool('toggle_track', hide)).toMatchObject({
      success: true,
      visible: false,
      restrictionSiteOverlays: { plasmid_map: false, sequence: false },
    });
    expect(plasmidView.applyDisplaySettings).toHaveBeenCalledWith(
      { showEnzymes: false, showPrimers: true },
      { save: true }
    );
    expect(trackRenderer.applySettingsToTrack).toHaveBeenCalledWith('sequence', {
      showRestrictionSites: false,
      showPrimers: true,
    });
    expect(await chat.executeLocalTool('get_current_state', {})).toMatchObject({
      windowId: 'plasmid-tab',
      displayMode: 'plasmid',
      visibleTracks: ['genes', 'sequence'],
      restrictionSiteOverlays: { plasmid_map: false, sequence: false },
    });
    expect(await chat.executeLocalTool('toggle_track', hide)).toMatchObject({ noChangeNeeded: true });
    expect(plasmidView.applyDisplaySettings).toHaveBeenCalledOnce();
    expect(trackRenderer.saveTrackSettings).toHaveBeenCalledOnce();
  });

  it('controls the sequence overlay when plasmid mode forces the sequence panel open', async () => {
    const { chat } = createChat();
    chat.app.visibleTracks.delete('sequence');
    const result = await chat.executeLocalTool('toggle_track', {
      track_name: 'restriction_sites',
      visible: false,
    });
    expect(result.restrictionSiteOverlays).toEqual({ plasmid_map: false, sequence: false });
  });

  it('can hide only the genes overlay in genome mode', async () => {
    const { chat, plasmidView, trackRenderer } = createChat({ plasmid: false });
    const result = await chat.executeLocalTool('toggle_track', {
      track_name: 'restriction_sites',
      visible: false,
      surface: 'genes',
    });
    expect(result.restrictionSiteOverlays).toEqual({ genes: false, sequence: true });
    expect(plasmidView.applyDisplaySettings).not.toHaveBeenCalled();
    expect(trackRenderer.applySettingsToTrack).toHaveBeenCalledExactlyOnceWith('genes', {
      showRestrictionSites: false,
    });
  });

  it('uses the workspace target snapshot for current state and retrieval context', () => {
    const chat = Object.assign(Object.create(ChatManager.prototype), {
      app: {
        __isWorkspaceChat: true,
        _cachedGenomeState: {
          windowId: 'plasmid-tab',
          displayMode: 'plasmid',
          activeViewId: 'view1',
          restrictionSiteOverlays: { plasmid_map: true, sequence: false },
        },
      },
      getCurrentWorkingDirectory: () => null,
    });
    expect(chat.getCurrentState()).toMatchObject({
      windowId: 'plasmid-tab',
      activeViewId: 'view1',
      restrictionSiteOverlays: { plasmid_map: true, sequence: false },
    });
    expect(chat.getCurrentState({ include_tracks: false })).not.toHaveProperty('restrictionSiteOverlays');
    expect(chat.getCurrentContextForDynamicTools().genomeBrowser).toMatchObject({
      displayMode: 'plasmid',
      activeViewId: 'view1',
      restrictionSiteOverlays: { plasmid_map: true, sequence: false },
    });
  });
});
