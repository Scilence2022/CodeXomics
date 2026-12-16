class SidebarControls {
  /**
   * Dynamically populate the sidebar tracks section based on current instances
   */
  static populateSidebarTracks(browser) {
    const container = document.getElementById('sidebarTrackControls');
    if (!container) return;

    // Save scroll position or other UI state if needed
    container.innerHTML = '';

    // Define track instances to show
    const instances = [];

    // 1. Add base tracks
    const baseTracks = [
      { id: 'genes', name: 'Primary Genes & Features', category: 'genes' },
      { id: 'gc', name: 'GC Content & Skew', category: 'gc' },
      { id: 'variants', name: 'Primary VCF Variants', category: 'variants' },
      { id: 'reads', name: 'Primary Aligned Reads', category: 'reads' },
      { id: 'wigTracks', name: 'Primary WIG Tracks', category: 'wigTracks' },
      { id: 'proteins', name: 'Proteins', category: 'proteins' },
      { id: 'primers', name: 'Primers', category: 'primers' },
      { id: 'sequence', name: 'Bottom Sequence Panel', category: 'sequence' },
      { id: 'sequenceLine', name: 'Single-line Sequence', category: 'sequenceLine' },
      { id: 'actions', name: 'Sequence Edits', category: 'actions' },
      { id: 'blast', name: 'Blast Results', category: 'blast' },
    ];

    baseTracks.forEach(track => {
      instances.push(track);
    });

    // 2. Add extra annotation tracks (GFF/BED files)
    if (browser.annotationTracks && browser.annotationTracks.length > 0) {
      browser.annotationTracks.forEach(track => {
        instances.push({
          id: `annotation_${track.id}`,
          name: 'Annotation: {{name}}',
          values: { name: track.name || track.id },
          category: 'genes',
          isAnnotation: true,
        });
      });
    }

    // Populate container
    instances.forEach(instance => {
      const label = document.createElement('label');
      label.className = 'track-control-item';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.id = `sidebar_instance_${instance.id}`;
      checkbox.value = instance.id;
      checkbox.dataset.category = instance.category;
      checkbox.checked = browser.visibleTracks.has(instance.id);

      const span = document.createElement('span');
      window.i18nManager.bindMessage(span, instance.name, instance.values);

      label.appendChild(checkbox);
      label.appendChild(span);
      container.appendChild(label);
    });

    if (instances.length === 0) {
      container.innerHTML = '<div style="padding: 10px; color: #888; font-style: italic;">No tracks available</div>';
    }
  }

  // Track management methods
  static updateVisibleTracks(browser) {
    // Clear any existing timeout to debounce rapid calls
    if (browser._updateTracksTimeout) {
      clearTimeout(browser._updateTracksTimeout);
    }

    browser._updateTracksTimeout = setTimeout(() => {
      browser._doUpdateVisibleTracks();
    }, 50); // 50ms debounce
  }
  static _doUpdateVisibleTracks(browser) {
    // Dropdown now handles fixed categories
    const categoryMapping = {
      trackGenes: 'genes',
      trackGC: 'gc',
      trackVariants: 'variants',
      trackReads: 'reads',
      trackWIG: 'wigTracks',
      trackProteins: 'proteins',
      trackPrimers: 'primers',
      trackSequence: 'sequence',
      trackSequenceLine: 'sequenceLine',
      trackActions: 'actions',
      trackBlast: 'blast',
    };

    const tracks = new Set(browser.visibleTracks);

    Object.entries(categoryMapping).forEach(([cbId, category]) => {
      const checkbox = document.getElementById(cbId);
      if (!checkbox) return;

      const isVisible = checkbox.checked;

      // When a category is toggled, update all related instances
      if (isVisible) {
        tracks.add(category);
        if (category === 'genes' && browser.annotationTracks) {
          browser.annotationTracks.forEach(at => tracks.add(`annotation_${at.id}`));
        }
      } else {
        tracks.delete(category);
        if (category === 'genes' && browser.annotationTracks) {
          browser.annotationTracks.forEach(at => tracks.delete(`annotation_${at.id}`));
        }
      }
    });

    browser.activityLog?.tracks(browser.visibleTracks, tracks);
    browser.visibleTracks = tracks;

    // Use unified sync to ensure consistency
    browser.updateTrackVisibilityUI();

    // Notify GenomeViewManager
    if (browser.viewManager) {
      browser.viewManager.onTrackVisibilityChanged();
    }

    // Refresh view
    const currentChr = document.getElementById('chromosomeSelect').value;
    if (currentChr && browser.currentSequence && browser.currentSequence[currentChr]) {
      browser.displayGenomeView(currentChr, browser.currentSequence[currentChr]);
    }
  }
  static updateVisibleTracksFromSidebar(browser) {
    // Clear any existing timeout to debounce rapid calls
    if (browser._updateTracksFromSidebarTimeout) {
      clearTimeout(browser._updateTracksFromSidebarTimeout);
    }

    browser._updateTracksFromSidebarTimeout = setTimeout(() => {
      browser._doUpdateVisibleTracksFromSidebar();
    }, 50); // 50ms debounce
  }
  static _doUpdateVisibleTracksFromSidebar(browser) {
    // Sidebar now handles dynamic instances
    const tracks = new Set();
    const container = document.getElementById('sidebarTrackControls');
    if (container) {
      const checkboxes = container.querySelectorAll('input[type="checkbox"]');
      checkboxes.forEach(cb => {
        if (cb.checked) {
          tracks.add(cb.value);
        }
      });
    }

    browser.activityLog?.tracks(browser.visibleTracks, tracks);
    browser.visibleTracks = tracks;

    // Use unified sync to ensure consistency across toolbar and sidebar
    browser.updateTrackVisibilityUI();

    // Notify GenomeViewManager of track visibility change
    if (browser.viewManager) {
      browser.viewManager.onTrackVisibilityChanged();
    }

    // Refresh the genome view if a file is loaded
    const currentChr = document.getElementById('chromosomeSelect').value;
    if (currentChr && browser.currentSequence && browser.currentSequence[currentChr]) {
      browser.displayGenomeView(currentChr, browser.currentSequence[currentChr]);
    }
  }

  /**
   * Universal method to synchronize all track checkboxes/UI with internal visibility state
   */
  static updateTrackVisibilityUI(browser) {
    const tracks = browser.visibleTracks;

    // 1. Sync the dropdown category checkboxes
    const dropdownMapping = {
      genes: 'trackGenes',
      gc: 'trackGC',
      variants: 'trackVariants',
      reads: 'trackReads',
      wigTracks: 'trackWIG',
      proteins: 'trackProteins',
      primers: 'trackPrimers',
      sequence: 'trackSequence',
      sequenceLine: 'trackSequenceLine',
      actions: 'trackActions',
      blast: 'trackBlast',
    };

    Object.entries(dropdownMapping).forEach(([trackType, cbId]) => {
      const checkbox = document.getElementById(cbId);
      if (checkbox) {
        // Category should be checked if its primary track OR any of its instances are visible
        let isVisible = tracks.has(trackType);
        if (trackType === 'genes' && !isVisible) {
          isVisible =
            browser.annotationTracks && browser.annotationTracks.some(at => tracks.has(`annotation_${at.id}`));
        }
        checkbox.checked = isVisible;
      }
    });

    // 2. Sync the dynamic sidebar instance checkboxes
    const sidebarContainer = document.getElementById('sidebarTrackControls');
    if (sidebarContainer) {
      const sidebarCheckboxes = sidebarContainer.querySelectorAll('input[type="checkbox"]');
      sidebarCheckboxes.forEach(cb => {
        cb.checked = tracks.has(cb.value);
      });
    }

    // 3. Ensure trackVisibility object is synchronized for GenomeViewManager/persistence
    browser.trackVisibility.genes = tracks.has('genes');
    browser.trackVisibility.gc = tracks.has('gc');
    browser.trackVisibility.variants = tracks.has('variants');
    browser.trackVisibility.reads = tracks.has('reads');
    browser.trackVisibility.wig = tracks.has('wigTracks');
    browser.trackVisibility.proteins = tracks.has('proteins');
    browser.trackVisibility.primers = tracks.has('primers');
    browser.trackVisibility.sequence = tracks.has('sequence');
    browser.trackVisibility.sequenceLine = tracks.has('sequenceLine');
    browser.trackVisibility.actions = tracks.has('actions');
    browser.trackVisibility.blast = tracks.has('blast');

    if (typeof browser.updatePrimerTrackButtonState === 'function') {
      browser.updatePrimerTrackButtonState(tracks.has('primers'));
    }
  }

  // Helper method to programmatically enable Actions track
  static enableActionsTrack(browser) {
    // Add to visible tracks
    browser.visibleTracks.add('actions');

    // Update checkboxes to reflect the change
    const trackActions = document.getElementById('trackActions');
    const sidebarTrackActions = document.getElementById('sidebarTrackActions');

    if (trackActions) trackActions.checked = true;
    if (sidebarTrackActions) sidebarTrackActions.checked = true;

    // Refresh the display to show the track
    const currentChr = document.getElementById('chromosomeSelect').value;
    if (currentChr && browser.currentSequence && browser.currentSequence[currentChr]) {
      browser.displayGenomeView(currentChr, browser.currentSequence[currentChr]);
    }

    console.log('✅ Actions track enabled and displayed');
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = SidebarControls;
} else {
  window.SidebarControls = SidebarControls;
}
