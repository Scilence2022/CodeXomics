/**
 * TrackStateManager - Manages track sizes and order persistence
 */
class TrackStateManager {
  constructor(genomeBrowser) {
    this.genomeBrowser = genomeBrowser;
    this.trackSizes = new Map();
    this.trackOrder = [];

    // Mapping between DOM class suffixes and internal track type keys (consistent with TabManager)
    this.trackTypeMapping = {
      gene: 'genes',
      gc: 'gc',
      variant: 'variants',
      reads: 'reads',
      protein: 'proteins',
      proteins: 'proteins',
      wig: 'wigTracks',
      'sequence-line': 'sequenceLine',
      sequence: 'sequence',
      actions: 'actions',
      blast: 'blast',
    };

    this.loadState();
  }

  // Save track size
  saveTrackSize(trackType, height) {
    const mappedType = this.trackTypeMapping[trackType] || trackType;
    console.log(`[TrackStateManager] Saving track size: ${mappedType} (from ${trackType}) = ${height}`);
    this.trackSizes.set(mappedType, height);

    // Notify TabManager for tab-specific persistence
    if (this.genomeBrowser.tabManager) {
      this.genomeBrowser.tabManager.onTrackSizeChanged(mappedType, height);
    }

    this.saveState();
    console.log(`Saved track size: ${mappedType} = ${height}`);
  }

  // Get saved track size
  getTrackSize(trackType) {
    const mappedType = this.trackTypeMapping[trackType] || trackType;

    // Prioritize TabManager for tab-specific results
    if (this.genomeBrowser.tabManager) {
      const tabState = this.genomeBrowser.tabManager.getCurrentTabState();
      if (tabState && tabState.trackSizes && tabState.trackSizes[mappedType]) {
        return tabState.trackSizes[mappedType];
      }
    }

    return this.trackSizes.get(mappedType) || null;
  }

  // Save track order
  saveTrackOrder(order) {
    this.trackOrder = [...order];
    this.saveState();
    console.log('Saved track order:', this.trackOrder);
  }

  // Get saved track order
  getTrackOrder() {
    // Prioritize TabManager for tab-specific results
    if (this.genomeBrowser.tabManager) {
      const tabState = this.genomeBrowser.tabManager.getCurrentTabState();
      if (tabState && tabState.trackOrder && tabState.trackOrder.length > 0) {
        return [...tabState.trackOrder];
      }
    }

    return [...this.trackOrder];
  }

  // Apply saved track sizes to newly created tracks
  applyTrackSizes(container) {
    const trackElements = container.querySelectorAll('[class*="-track"]');

    trackElements.forEach(element => {
      const classList = Array.from(element.classList);
      const trackClass = classList.find(cls => cls.endsWith('-track'));
      if (trackClass) {
        const trackType = trackClass.replace('-track', '');
        const mappedType = this.trackTypeMapping[trackType] || trackType;
        const savedSize = this.getTrackSize(mappedType);

        console.log(
          `[TrackStateManager] Processing track: class="${trackClass}", type="${trackType}", mapped="${mappedType}", savedSize="${savedSize}"`
        );

        if (savedSize) {
          const trackContent = element.querySelector('.track-content');
          if (trackContent) {
            trackContent.style.height = savedSize;
            console.log(`Applied saved size to ${mappedType}: ${savedSize}`);
          }
        }
      }
    });
  }

  // Apply saved track order
  applyTrackOrder(container) {
    if (this.trackOrder.length === 0) return;

    const trackElements = Array.from(container.querySelectorAll('[class*="-track"]'));

    // Create a map of current tracks by type
    const tracksByType = new Map();
    trackElements.forEach(element => {
      const classList = Array.from(element.classList);
      const trackClass = classList.find(cls => cls.endsWith('-track'));
      if (trackClass) {
        const trackType = trackClass.replace('-track', '');
        const mappedType = this.trackTypeMapping[trackType] || trackType;
        tracksByType.set(mappedType, element);
      }
    });

    // Reorder tracks according to saved order
    this.trackOrder.forEach((trackType, index) => {
      const trackElement = tracksByType.get(trackType);
      if (trackElement) {
        container.appendChild(trackElement); // This moves it to the end
        console.log(`Reordered track ${trackType} to position ${index}`);
      }
    });
  }

  // Save state to localStorage
  saveState() {
    try {
      const state = {
        trackSizes: Object.fromEntries(this.trackSizes),
        trackOrder: this.trackOrder,
      };
      localStorage.setItem('genomeViewer_trackState', JSON.stringify(state));
    } catch (error) {
      console.error('Error saving track state:', error);
    }
  }

  // Load state from localStorage
  loadState() {
    // If we have a TabManager, it should be the primary source of truth
    if (this.genomeBrowser.tabManager) {
      const tabState = this.genomeBrowser.tabManager.getCurrentTabState();
      if (tabState) {
        if (tabState.trackSizes) {
          this.trackSizes = new Map(Object.entries(tabState.trackSizes));
        }
        if (tabState.trackOrder) {
          this.trackOrder = [...tabState.trackOrder];
        }
        console.log('[TrackStateManager] Loaded state from TabManager');
        return;
      }
    }

    try {
      const saved = localStorage.getItem('genomeViewer_trackState');
      if (saved) {
        const state = JSON.parse(saved);
        this.trackSizes = new Map(Object.entries(state.trackSizes || {}));
        this.trackOrder = state.trackOrder || [];
        console.log('Loaded track state:', { sizes: state.trackSizes, order: state.trackOrder });
      }
    } catch (error) {
      console.error('Error loading track state:', error);
      this.trackSizes = new Map();
      this.trackOrder = [];
    }
  }

  // Clear all saved state
  clearState() {
    this.trackSizes.clear();
    this.trackOrder = [];
    localStorage.removeItem('genomeViewer_trackState');
    console.log('Cleared track state');
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TrackStateManager;
} else {
  window.TrackStateManager = TrackStateManager;
}
