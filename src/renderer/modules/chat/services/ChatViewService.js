class ChatViewService {
  static async openNewView(chat, params) {
    const { start, end, position, title, geneName } = params;

    console.log('🔧 [ChatManager] openNewView called with params:', params);

    try {
      // Use window.genomeBrowser instead of this.app for access
      const genomeBrowser = window.genomeBrowser;
      if (!genomeBrowser) {
        throw new Error('Genome browser not available via window.genomeBrowser');
      }

      // Wait for GenomeViewManager to be initialized with retry mechanism
      if (!genomeBrowser.viewManager) {
        console.log('⏳ GenomeViewManager not ready, waiting...');
        // Wait for GenomeViewManager with retry logic
        let retries = 0;
        const maxRetries = 10;
        while (!genomeBrowser.viewManager && retries < maxRetries) {
          await new Promise(resolve => setTimeout(resolve, 200));
          retries++;
          console.log(`⏳ Waiting for GenomeViewManager... attempt ${retries}/${maxRetries}`);
        }

        if (!genomeBrowser.viewManager) {
          throw new Error('View manager not available after waiting - check GenomeViewManager initialization');
        }
      }

      const previousViewId = genomeBrowser.viewManager.activeViewId;
      let viewId;
      let finalTitle = title;
      let usedDefaultRange = false;

      // Handle different ways to create a new view
      if (geneName) {
        // Open view for specific gene
        const geneResults = await chat.searchFeatures({ query: geneName, caseSensitive: false });
        if (geneResults.success === false) return geneResults;
        if (geneResults.count > 0 && geneResults.results.length > 0) {
          const gene = geneResults.results[0];
          // Use the UI response function instead of direct manager access
          viewId = genomeBrowser.viewManager.createViewForGene(gene, 500, finalTitle);
          finalTitle = finalTitle || `Gene: ${gene.name || gene.id || geneName}`;
        } else {
          throw new Error(`Gene '${geneName}' not found`);
        }
      } else if (params.chromosome || start !== undefined || end !== undefined || position !== undefined) {
        const chromosome = params.chromosome || genomeBrowser.currentChromosome;
        if (!chromosome) throw new Error('A loaded chromosome is required for a position-based view');
        // Open view for specific position
        let finalStart = start;
        let finalEnd = end;

        // Handle position parameter with default 2000bp range
        if (position !== undefined && (start === undefined || end === undefined)) {
          const defaultRange = 2000;
          finalStart = Math.max(1, position - Math.floor(defaultRange / 2));
          finalEnd = position + Math.floor(defaultRange / 2);
          usedDefaultRange = true;
          console.log(`Using position ${position} with default ${defaultRange}bp range: ${finalStart}-${finalEnd}`);
        }

        // Handle start=end or start-only: center on position with ~2kb window (±1kb)
        if (start !== undefined && (end === undefined || start === end)) {
          const center = start;
          const halfRange = 1000;
          finalStart = Math.max(1, center - halfRange);
          finalEnd = center + halfRange;
          usedDefaultRange = true;
          console.log(`Centering on position ${center} with ±${halfRange}bp range: ${finalStart}-${finalEnd}`);
        }

        // Check if chromosome exists before defaulting any coordinates.
        if (!genomeBrowser.currentSequence || !genomeBrowser.currentSequence[chromosome]) {
          throw new Error(`Chromosome ${chromosome} not found in loaded genome data`);
        }

        // A chromosome-only call (no start/end/position) legitimately means
        // "open a view for the current view" when that chromosome is the one
        // being displayed; default to the current view range instead of
        // failing the tool for a perfectly reasonable request.
        if (!finalStart || !finalEnd) {
          const currentPosition = genomeBrowser.currentPosition;
          if (
            genomeBrowser.currentChromosome === chromosome &&
            currentPosition &&
            Number.isFinite(currentPosition.start) &&
            Number.isFinite(currentPosition.end)
          ) {
            // The view stores a zero-based start. createViewForPosition accepts one-based input.
            finalStart = currentPosition.start + 1;
            finalEnd = currentPosition.end;
            console.log(`[ChatManager] openNewView chromosome-only: using current view ${finalStart}-${finalEnd}`);
          }
        }

        if (finalStart && finalEnd) {
          // Use the UI response function instead of direct manager access
          viewId = genomeBrowser.viewManager.createViewForPosition(chromosome, finalStart, finalEnd, finalTitle);
          finalTitle = finalTitle || `${chromosome}:${finalStart.toLocaleString()}-${finalEnd.toLocaleString()}`;
        } else {
          throw new Error('Missing required parameters: start and end positions, or position parameter');
        }
      } else {
        // Use the same GenomeViewManager operation as the + button while preserving a supplied title.
        viewId = genomeBrowser.viewManager.createNewView(finalTitle);
        finalTitle = finalTitle || genomeBrowser.viewManager.viewStates?.get(viewId)?.title || 'New View';
      }

      if (!viewId) {
        throw new Error('View manager did not create a new view');
      }

      console.log(`✅ [ChatManager] Successfully created new view: ${viewId} - ${finalTitle}`);

      return {
        success: true,
        viewId,
        view_id: viewId,
        previous_view_id: previousViewId,
        title: finalTitle,
        message: `Opened new view: ${finalTitle}`,
        usedDefaultRange: usedDefaultRange,
      };
    } catch (error) {
      console.error('❌ [ChatManager] Error opening new view:', error);
      throw error;
    }
  }

  // NOTE: switchToView is defined below (after closeView) as the single authoritative implementation.
  // A previous duplicate definition here was removed — it incorrectly treated
  // GenomeViewManager.views entries (DOM elements) as state objects with .title properties.

  /**
   * Close a specific view by ID, name, or index - Built-in function tool
   * @param {Object} params - Tool parameters
   * @param {string} params.view_id - Specific view ID to close
   * @param {string} params.view_name - View name/title to search for (partial matching)
   * @param {number} params.view_index - Zero-based index of view to close
   * @param {string} params.clientId - Optional client identifier
   * @returns {Object} Close result
   */
  static async closeView(params = {}) {
    const { view_id, view_name, view_index, clientId } = params || {};

    console.log('🔧 [ChatManager] closeView called with params:', params);

    try {
      // Use window.genomeBrowser instead of this.app for access
      const genomeBrowser = window.genomeBrowser;
      if (!genomeBrowser) {
        throw new Error('Genome browser not available via window.genomeBrowser');
      }

      // Wait for GenomeViewManager to be initialized with retry mechanism
      if (!genomeBrowser.viewManager) {
        console.log('⏳ GenomeViewManager not ready, waiting...');
        let retries = 0;
        const maxRetries = 10;
        while (!genomeBrowser.viewManager && retries < maxRetries) {
          await new Promise(resolve => setTimeout(resolve, 200));
          retries++;
          console.log(`⏳ Waiting for GenomeViewManager... attempt ${retries}/${maxRetries}`);
        }

        if (!genomeBrowser.viewManager) {
          throw new Error('View manager not available after waiting - check GenomeViewManager initialization');
        }
      }

      const viewManager = genomeBrowser.viewManager;

      // Prevent closing the last view
      if (viewManager.views.size <= 1) {
        throw new Error('Cannot close the last remaining view');
      }

      let targetViewId = null;
      let targetViewTitle = null;
      const viewEntries = Array.from(viewManager.views.entries());

      // Strategy 1: Close by specific view ID
      if (view_id) {
        if (viewManager.views.has(view_id)) {
          targetViewId = view_id;
          const viewState = viewManager.viewStates?.get(view_id);
          targetViewTitle = viewState?.title || `View ${view_id}`;
        } else {
          throw new Error(`View with ID '${view_id}' not found`);
        }
      }
      // Strategy 2: Close by view name/title (case-insensitive partial matching)
      else if (view_name) {
        const foundView = viewEntries.find(([viewId, viewElement]) => {
          const viewState = viewManager.viewStates?.get(viewId);
          if (viewState?.title) {
            return viewState.title.toLowerCase().includes(view_name.toLowerCase());
          }
          return false;
        });

        if (foundView) {
          targetViewId = foundView[0];
          targetViewTitle = viewManager.viewStates?.get(targetViewId)?.title;
        } else {
          throw new Error(`No view found matching name '${view_name}'`);
        }
      }
      // Strategy 3: Close by view index (zero-based)
      else if (view_index !== undefined) {
        const viewIds = Array.from(viewManager.views.keys());
        if (view_index >= 0 && view_index < viewIds.length) {
          targetViewId = viewIds[view_index];
          const viewState = viewManager.viewStates?.get(targetViewId);
          targetViewTitle = viewState?.title || `View ${targetViewId}`;
        } else {
          throw new Error(`View index ${view_index} is out of range (0-${viewIds.length - 1})`);
        }
      }
      // Strategy 4: If no parameters are provided, default to currently active view
      else {
        targetViewId = viewManager.activeViewId;
        if (targetViewId && viewManager.views.has(targetViewId)) {
          const viewState = viewManager.viewStates?.get(targetViewId);
          targetViewTitle = viewState?.title || `View ${targetViewId}`;
        } else {
          throw new Error('No active view to close');
        }
      }

      // Perform the view close
      if (targetViewId) {
        viewManager.closeView(targetViewId);

        console.log(`✅ [ChatManager] Successfully closed view: ${targetViewId} - ${targetViewTitle}`);

        return {
          success: true,
          closed_view_id: targetViewId,
          closed_view_title: targetViewTitle,
          remaining_views: viewManager.views.size,
          active_view_id: viewManager.activeViewId,
          message: `Closed view: ${targetViewTitle}`,
          clientId: clientId,
        };
      } else {
        throw new Error('Failed to identify target view');
      }
    } catch (error) {
      console.error('❌ [ChatManager] Error closing view:', error);
      return {
        success: false,
        error: error.message,
        clientId: clientId,
      };
    }
  }

  /**
   * Switch to a specific view by ID, name, or index
   */
  static async switchToView(params) {
    const { view_id, view_name, view_index } = params;

    console.log('🔧 [ChatManager] switchToView called with params:', params);

    try {
      // Use window.genomeBrowser instead of this.app for access
      const genomeBrowser = window.genomeBrowser;
      if (!genomeBrowser) {
        throw new Error('Genome browser not available via window.genomeBrowser');
      }

      // Wait for GenomeViewManager to be initialized
      if (!genomeBrowser.viewManager) {
        console.log('⏳ GenomeViewManager not ready, waiting...');
        let retries = 0;
        const maxRetries = 10;
        while (!genomeBrowser.viewManager && retries < maxRetries) {
          await new Promise(resolve => setTimeout(resolve, 200));
          retries++;
          console.log(`⏳ Waiting for GenomeViewManager... attempt ${retries}/${maxRetries}`);
        }

        if (!genomeBrowser.viewManager) {
          throw new Error('View manager not available after waiting - check GenomeViewManager initialization');
        }
      }

      // Get current active view for reference
      const previousViewId = genomeBrowser.viewManager.activeViewId;
      let targetViewId = null;
      let targetViewTitle = null;

      // Strategy 1: Switch by specific view ID
      if (view_id) {
        if (genomeBrowser.viewManager.views.has(view_id)) {
          targetViewId = view_id;
          const viewState = genomeBrowser.viewManager.viewStates.get(view_id);
          targetViewTitle = viewState?.title || 'Unknown';
        } else {
          throw new Error(`View with ID '${view_id}' not found`);
        }
      }
      // Strategy 2: Switch by view name/title
      else if (view_name) {
        const viewEntries = Array.from(genomeBrowser.viewManager.viewStates.entries());
        const foundView = viewEntries.find(
          ([viewId, viewState]) => viewState.title && viewState.title.toLowerCase().includes(view_name.toLowerCase())
        );

        if (foundView) {
          targetViewId = foundView[0];
          targetViewTitle = foundView[1].title;
        } else {
          throw new Error(`View with name containing '${view_name}' not found`);
        }
      }
      // Strategy 3: Switch by view index
      else if (view_index !== undefined) {
        const viewIds = Array.from(genomeBrowser.viewManager.views.keys());
        if (view_index >= 0 && view_index < viewIds.length) {
          targetViewId = viewIds[view_index];
          const viewState = genomeBrowser.viewManager.viewStates.get(targetViewId);
          targetViewTitle = viewState?.title || 'Unknown';
        } else {
          throw new Error(`View index ${view_index} is out of range (0-${viewIds.length - 1})`);
        }
      } else {
        throw new Error('Must provide either view_id, view_name, or view_index');
      }

      // Perform the view switch
      genomeBrowser.viewManager.switchToView(targetViewId);

      console.log(`✅ [ChatManager] Successfully switched to view: ${targetViewId} - ${targetViewTitle}`);

      return {
        success: true,
        view_id: targetViewId,
        view_title: targetViewTitle,
        previous_view_id: previousViewId,
        message: `Switched to view: ${targetViewTitle}`,
      };
    } catch (error) {
      console.error('❌ [ChatManager] Error switching view:', error);
      throw error;
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ChatViewService;
} else {
  window.ChatViewService = ChatViewService;
}
