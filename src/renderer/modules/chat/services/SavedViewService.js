class SavedViewService {
  // 5. BOOKMARK AND SESSION MANAGEMENT
  static async bookmarkPosition(chat, params) {
    const { name, chromosome, start, end, notes = '' } = params;

    const chr = chromosome || chat.app.currentChromosome;
    const currentPosition = chat.toExternalGenomePosition(chat.app.currentPosition);
    const bookmarkStart = start ?? currentPosition?.start;
    const bookmarkEnd = end ?? currentPosition?.end;

    if (!chr || bookmarkStart === undefined || bookmarkEnd === undefined) {
      throw new Error('Invalid bookmark parameters');
    }

    const bookmark = {
      id: Date.now() + Math.random().toString(36).substr(2, 9),
      name: name,
      chromosome: chr,
      start: bookmarkStart,
      end: bookmarkEnd,
      notes: notes,
      created: new Date().toISOString(),
    };

    // Store in configuration
    const bookmarks = chat.configManager.get('bookmarks', []);
    bookmarks.push(bookmark);
    await chat.configManager.set('bookmarks', bookmarks);
    await chat.configManager.save();
    chat.app?.activityLog?.record('bookmark', 'success', { action: 'added' });
    chat.app?.bookmarkPanelUI?.refreshIfOpen?.();

    return {
      success: true,
      bookmark: bookmark,
      message: `Bookmarked "${name}" at ${chr}:${bookmarkStart}-${bookmarkEnd}`,
    };
  }
  static getBookmarks(chat, params) {
    const { chromosome } = params;
    const bookmarks = chat.configManager.get('bookmarks', []);
    const viewStates = chat.getAllStoredViewStates();

    let filteredBookmarks = bookmarks;
    if (chromosome) {
      filteredBookmarks = bookmarks.filter(b => b.chromosome === chromosome);
    }

    let filteredViewStates = viewStates;
    if (chromosome) {
      filteredViewStates = viewStates.filter(state => state.chromosome === chromosome);
    }

    return {
      totalBookmarks: bookmarks.length,
      filteredBookmarks: filteredBookmarks.length,
      totalViewStates: viewStates.length,
      filteredViewStates: filteredViewStates.length,
      chromosome: chromosome || 'all',
      bookmarks: filteredBookmarks,
      viewStates: filteredViewStates,
    };
  }
  static async saveViewState(chat, params) {
    const { name, description = '' } = params;

    const visibleTracks = chat.getVisibleTracks();
    const trackSettings = {};
    try {
      if (chat.app.genomeBrowser && chat.app.genomeBrowser.trackRenderer) {
        const trackTypes = ['genes', 'sequence', 'gc', 'variants', 'reads', 'proteins'];
        for (const type of trackTypes) {
          try {
            trackSettings[type] = chat.app.genomeBrowser.trackRenderer.getTrackSettings(type);
          } catch (e) {
            // Track type may not support settings
          }
        }
      }
    } catch (e) {
      // trackRenderer not available
    }

    let activeViewId = null;
    try {
      if (chat.app.viewManager) {
        activeViewId = chat.app.viewManager.activeViewId;
      }
    } catch (e) {
      // viewManager not available
    }

    const viewState = {
      id: Date.now().toString(36) + Math.random().toString(36).substr(2, 9),
      name: name,
      description: description,
      chromosome: chat.app.currentChromosome,
      position: chat.app.currentPosition ? { ...chat.app.currentPosition } : null,
      visibleTracks: visibleTracks,
      trackSettings: trackSettings,
      activeViewId: activeViewId,
      created: new Date().toISOString(),
    };

    const savedStates = chat.configManager.get('viewStates', []);
    savedStates.push(viewState);
    await chat.configManager.set('viewStates', savedStates);
    await chat.configManager.save();

    chat.setStoredViewStates(savedStates);
    chat.app?.activityLog?.record('view', 'success', { action: 'savedView' });
    chat.app?.bookmarkPanelUI?.refreshIfOpen?.();

    return {
      success: true,
      viewState: viewState,
      message: `Saved view state "${name}"`,
    };
  }
  static async restoreViewState(chat, params = {}) {
    const { id, name } = params;
    const restoreTrackVisibility = chat.coerceViewStateBoolean(
      params.restoreTrackVisibility ?? params.restoreTracks ?? params.applyTrackVisibility,
      true
    );
    const restoreTrackSettings = chat.coerceViewStateBoolean(
      params.restoreTrackSettings ?? params.applyTrackSettings,
      true
    );
    const restoreActiveView = chat.coerceViewStateBoolean(params.restoreActiveView ?? params.switchView, true);

    if (!id && !name) {
      throw new Error('restore_view_state requires either id or name');
    }

    const { viewState, matchCount } = chat.findSavedViewState({ id, name });
    if (!viewState) {
      const identifier = id ? `id "${id}"` : `name "${name}"`;
      throw new Error(`Saved view state with ${identifier} not found`);
    }

    const position = viewState.position || {};
    if (!viewState.chromosome || position.start === undefined || position.end === undefined) {
      throw new Error(`Saved view state "${viewState.name || viewState.id}" does not contain a restorable position`);
    }

    const warnings = [];
    const restored = {
      view: null,
      position: null,
      trackVisibility: [],
      trackSettings: [],
    };

    if (restoreActiveView && viewState.activeViewId) {
      try {
        const viewResult = await chat.switchToView({ view_id: viewState.activeViewId });
        restored.view = viewResult.view_id || viewState.activeViewId;
      } catch (error) {
        warnings.push(`Active view ${viewState.activeViewId} could not be restored: ${error.message}`);
      }
    }

    const navigationResult = await chat.navigateToPosition({
      chromosome: viewState.chromosome,
      start: position.start,
      end: position.end,
    });
    restored.position = {
      chromosome: viewState.chromosome,
      start: position.start,
      end: position.end,
      navigationResult,
    };

    if (restoreTrackVisibility && Array.isArray(viewState.visibleTracks)) {
      const visibilityResult = await chat.restoreViewStateTrackVisibility(viewState.visibleTracks);
      restored.trackVisibility = visibilityResult.restored;
      warnings.push(...visibilityResult.warnings);
    }

    if (restoreTrackSettings && viewState.trackSettings && typeof viewState.trackSettings === 'object') {
      const settingsResult = chat.restoreViewStateTrackSettings(viewState.trackSettings);
      restored.trackSettings = settingsResult.restored;
      warnings.push(...settingsResult.warnings);
    }

    return {
      success: true,
      viewState,
      restored,
      warnings,
      matchCount,
      message: `Restored view state "${viewState.name || viewState.id}"`,
    };
  }
  static getAllStoredViewStates(chat) {
    const states = [];
    const seen = new Set();
    const appendStates = candidateStates => {
      if (!Array.isArray(candidateStates)) return;

      for (const state of candidateStates) {
        if (!state || typeof state !== 'object') continue;
        const key = state.id || `${state.name || 'unnamed'}:${state.created || states.length}`;
        if (seen.has(key)) continue;
        seen.add(key);
        states.push(state);
      }
    };

    try {
      appendStates(chat.configManager?.get('viewStates', []));
    } catch (error) {
      console.warn('Failed to read view states from configManager:', error);
    }

    appendStates(chat.getStoredViewStates());
    return states;
  }
  static findSavedViewState(chat, { id, name }) {
    const viewStates = chat.getAllStoredViewStates();
    let matches = [];

    if (id) {
      matches = viewStates.filter(state => state.id === id);
    } else if (name) {
      matches = viewStates.filter(state => state.name === name);
      if (matches.length === 0) {
        const normalizedName = String(name).trim().toLowerCase();
        matches = viewStates.filter(
          state =>
            String(state.name || '')
              .trim()
              .toLowerCase() === normalizedName
        );
      }
    }

    matches.sort((a, b) => {
      const timeA = Date.parse(a.created || 0) || 0;
      const timeB = Date.parse(b.created || 0) || 0;
      return timeB - timeA;
    });

    return {
      viewState: matches[0] || null,
      matchCount: matches.length,
    };
  }
  static coerceViewStateBoolean(value, defaultValue) {
    if (value === undefined || value === null) return defaultValue;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      const normalizedValue = value.trim().toLowerCase();
      if (['true', 'yes', 'y', '1', 'on', 'enable', 'enabled'].includes(normalizedValue)) return true;
      if (['false', 'no', 'n', '0', 'off', 'disable', 'disabled'].includes(normalizedValue)) return false;
    }
    return Boolean(value);
  }
  static normalizeViewStateTrackName(trackName) {
    const normalized = String(trackName || '')
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
    const aliases = {
      gc_content: 'gc',
      gccontent: 'gc',
      wig: 'wigTracks',
      wig_tracks: 'wigTracks',
      wigtracks: 'wigTracks',
      sequenceline: 'sequenceLine',
      blast_results: 'blast',
      primer: 'primers',
      protein: 'proteins',
    };
    return aliases[normalized] || normalized;
  }
  static getRestorableViewStateTrackNames() {
    return ['genes', 'gc', 'variants', 'reads', 'proteins', 'primers', 'wigTracks', 'sequence', 'actions', 'blast'];
  }
  static async restoreViewStateTrackVisibility(chat, savedVisibleTracks) {
    const warnings = [];
    const restored = [];
    const targetVisibleTracks = new Set(
      savedVisibleTracks.map(track => chat.normalizeViewStateTrackName(track)).filter(Boolean)
    );

    const candidateTracks = new Set([
      ...chat.getRestorableViewStateTrackNames(),
      ...Array.from(targetVisibleTracks),
      ...chat.getVisibleTracks().map(track => chat.normalizeViewStateTrackName(track)),
    ]);

    for (const trackName of candidateTracks) {
      const normalizedTrackName = chat.normalizeViewStateTrackName(trackName);
      if (!normalizedTrackName) continue;

      try {
        const result = await chat.toggleTrack({
          track_name: normalizedTrackName,
          visible: targetVisibleTracks.has(normalizedTrackName),
        });
        restored.push({
          track: normalizedTrackName,
          visible: result.visible,
          noChangeNeeded: result.noChangeNeeded === true,
        });
      } catch (error) {
        warnings.push(`Track visibility for ${normalizedTrackName} could not be restored: ${error.message}`);
      }
    }

    return { restored, warnings };
  }
  static restoreViewStateTrackSettings(chat, trackSettings) {
    const warnings = [];
    const restored = [];
    const browserWindow = typeof window !== 'undefined' ? window : null;
    const genomeBrowser = chat.app?.genomeBrowser || chat.genomeBrowser || browserWindow?.genomeBrowser;
    const trackRenderer = genomeBrowser?.trackRenderer;

    if (!trackRenderer || typeof trackRenderer.applySettingsToTrack !== 'function') {
      return {
        restored,
        warnings: ['Track settings could not be restored because TrackRenderer is unavailable'],
      };
    }

    for (const [trackType, settings] of Object.entries(trackSettings)) {
      if (!settings || typeof settings !== 'object') continue;

      try {
        const currentSettings =
          typeof trackRenderer.getTrackSettings === 'function' ? trackRenderer.getTrackSettings(trackType) : {};
        const mergedSettings = { ...(currentSettings || {}), ...settings };

        if (typeof trackRenderer.saveTrackSettings === 'function') {
          trackRenderer.saveTrackSettings(trackType, mergedSettings);
        }
        trackRenderer.applySettingsToTrack(trackType, mergedSettings);
        restored.push(trackType);
      } catch (error) {
        warnings.push(`Track settings for ${trackType} could not be restored: ${error.message}`);
      }
    }

    return { restored, warnings };
  }
  static getStoredViewStates() {
    try {
      const stored = localStorage.getItem('genome_browser_view_states');
      return stored ? JSON.parse(stored) : [];
    } catch (error) {
      return [];
    }
  }
  static setStoredViewStates(viewStates) {
    try {
      localStorage.setItem('genome_browser_view_states', JSON.stringify(viewStates));
    } catch (error) {
      // localStorage unavailable
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = SavedViewService;
} else {
  window.SavedViewService = SavedViewService;
}
