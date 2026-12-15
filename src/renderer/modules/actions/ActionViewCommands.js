class ActionViewCommands {
  /**
   * Open new view function for AI integration
   */
  static async functionOpenNewView(manager, params) {
    console.log('🔧 [ActionManager] ===== FUNCTION OPEN NEW TAB START =====');
    console.log('🔧 [ActionManager] Received params:', params);
    console.log('🔧 [ActionManager] Params type:', typeof params);
    console.log('🔧 [ActionManager] Params keys:', Object.keys(params || {}));

    const { chromosome, start, end, position, geneName, title } = params || {};

    console.log('🔧 [ActionManager] Destructured params:');
    console.log('  - chromosome:', chromosome);
    console.log('  - start:', start);
    console.log('  - end:', end);
    console.log('  - position:', position);
    console.log('  - geneName:', geneName);
    console.log('  - title:', title);

    try {
      // Check if genome browser and view manager are available
      console.log('🔧 [ActionManager] Checking genome browser availability...');
      console.log('🔧 [ActionManager] this.genomeBrowser available:', !!manager.genomeBrowser);

      if (!manager.genomeBrowser) {
        throw new Error('Genome browser not available');
      }

      console.log('🔧 [ActionManager] Checking view manager availability...');
      console.log('🔧 [ActionManager] this.genomeBrowser.viewManager available:', !!manager.genomeBrowser.viewManager);

      if (!manager.genomeBrowser.viewManager) {
        throw new Error('View manager not available');
      }

      let viewId;
      let finalTitle = title;
      let usedDefaultRange = false;

      console.log('🔧 [ActionManager] Starting view creation logic...');
      console.log(
        '🔧 [ActionManager] Current view count before creation:',
        manager.genomeBrowser.viewManager.views.size
      );

      // Handle different ways to create a new view
      if (geneName) {
        // Open view for specific gene
        console.log(`🔧 [ActionManager] Opening view for gene: ${geneName}`);

        // Search for the gene
        const searchResults = await manager.searchGeneByName(geneName);
        if (searchResults && searchResults.length > 0) {
          const gene = searchResults[0];
          console.log(`🔧 [ActionManager] Found gene:`, gene);
          viewId = manager.genomeBrowser.viewManager.createViewForGene(gene, 500, finalTitle);
          finalTitle = finalTitle || `Gene: ${gene.name || gene.id || geneName}`;
        } else {
          throw new Error(`Gene '${geneName}' not found`);
        }
      } else if (chromosome) {
        // Open view for specific position
        let finalStart = start;
        let finalEnd = end;

        // Handle position parameter with default 2000bp range
        if (position !== undefined && (start === undefined || end === undefined)) {
          const defaultRange = 2000;
          finalStart = Math.max(1, position - Math.floor(defaultRange / 2));
          finalEnd = position + Math.floor(defaultRange / 2);
          usedDefaultRange = true;
          console.log(
            `🔧 [ActionManager] Using position ${position} with default ${defaultRange}bp range: ${finalStart}-${finalEnd}`
          );
        }

        if (finalStart && finalEnd) {
          // Check if chromosome exists
          if (!manager.genomeBrowser.currentSequence || !manager.genomeBrowser.currentSequence[chromosome]) {
            throw new Error(`Chromosome ${chromosome} not found in loaded genome data`);
          }

          viewId = manager.genomeBrowser.viewManager.createViewForPosition(
            chromosome,
            finalStart,
            finalEnd,
            finalTitle
          );
          finalTitle = finalTitle || `${chromosome}:${finalStart.toLocaleString()}-${finalEnd.toLocaleString()}`;
        } else {
          throw new Error('Missing required parameters: start and end positions, or position parameter');
        }
      } else {
        const { viewManager } = manager.genomeBrowser;
        viewId = viewManager.createNewView(finalTitle);
        if (!viewId) throw new Error('Unable to create a view');
        finalTitle = finalTitle || viewManager.viewStates.get(viewId)?.title || 'New View';
      }

      console.log(`🔧 [ActionManager] View creation completed`);
      console.log(`🔧 [ActionManager] Final view ID: ${viewId}`);
      console.log(`🔧 [ActionManager] Final title: ${finalTitle}`);
      console.log(
        `🔧 [ActionManager] Current view count after creation:`,
        manager.genomeBrowser.viewManager.views.size
      );
      console.log(
        `🔧 [ActionManager] All views after creation:`,
        Array.from(manager.genomeBrowser.viewManager.views.keys())
      );

      console.log(`✅ [ActionManager] Successfully created new view: ${viewId} - ${finalTitle}`);
      console.log('🔧 [ActionManager] ===== FUNCTION OPEN NEW TAB END =====');

      return {
        success: true,
        viewId: viewId,
        title: finalTitle,
        message: `Opened new view: ${finalTitle}`,
        usedDefaultRange: usedDefaultRange,
      };
    } catch (error) {
      console.error('❌ [ActionManager] Error opening new view:', error);
      console.error('❌ [ActionManager] Error stack:', error.stack);
      console.log('🔧 [ActionManager] ===== FUNCTION OPEN NEW TAB ERROR =====');
      throw error;
    }
  }

  /**
   * Switch to view function for AI integration
   */
  static async functionSwitchToView(manager, params) {
    console.log('🔧 [ActionManager] ===== FUNCTION SWITCH TO TAB START =====');
    console.log('🔧 [ActionManager] Received params:', params);
    console.log('🔧 [ActionManager] Params type:', typeof params);
    console.log('🔧 [ActionManager] Params keys:', Object.keys(params || {}));

    const { view_id: viewId, view_name: viewName, view_index: viewIndex, clientId } = params || {};

    console.log('🔧 [ActionManager] Destructured params:');
    console.log('  - view_id:', viewId);
    console.log('  - view_name:', viewName);
    console.log('  - view_index:', viewIndex);

    try {
      // Check if genome browser and view manager are available
      console.log('🔧 [ActionManager] Checking genome browser availability...');
      console.log('🔧 [ActionManager] this.genomeBrowser available:', !!manager.genomeBrowser);

      if (!manager.genomeBrowser) {
        throw new Error('Genome browser not available');
      }

      console.log('🔧 [ActionManager] Checking view manager availability...');
      console.log('🔧 [ActionManager] this.genomeBrowser.viewManager available:', !!manager.genomeBrowser.viewManager);

      if (!manager.genomeBrowser.viewManager) {
        throw new Error('View manager not available - check GenomeViewManager initialization');
      }

      // Get current active view for reference
      const previousViewId = manager.genomeBrowser.viewManager.activeViewId;
      let targetViewId = null;
      let targetViewTitle = null;

      console.log('🔧 [ActionManager] Current active view:', previousViewId);
      console.log('🔧 [ActionManager] Available views:', Array.from(manager.genomeBrowser.viewManager.views.keys()));

      // Strategy 1: Switch by specific view ID
      if (viewId) {
        console.log('🔧 [ActionManager] Switching by view ID:', viewId);
        if (manager.genomeBrowser.viewManager.views.has(viewId)) {
          targetViewId = viewId;
          const viewState = manager.genomeBrowser.viewManager.viewStates.get(viewId);
          targetViewTitle = viewState?.title || 'Unknown';
          console.log('🔧 [ActionManager] Found view by ID:', targetViewId, 'with title:', targetViewTitle);
        } else {
          throw new Error(`View with ID '${viewId}' not found`);
        }
      } else if (viewName) {
        // Strategy 2: Switch by view name/title
        console.log('🔧 [ActionManager] Switching by view name:', viewName);
        const viewEntries = Array.from(manager.genomeBrowser.viewManager.viewStates.entries());
        console.log(
          '🔧 [ActionManager] Available view states:',
          viewEntries.map(([id, state]) => ({ id, title: state.title }))
        );

        const foundView = viewEntries.find(
          ([, viewState]) => viewState.title && viewState.title.toLowerCase().includes(viewName.toLowerCase())
        );

        if (foundView) {
          targetViewId = foundView[0];
          targetViewTitle = foundView[1].title;
          console.log('🔧 [ActionManager] Found view by name:', targetViewId, 'with title:', targetViewTitle);
        } else {
          throw new Error(`View with name containing '${viewName}' not found`);
        }
      } else if (viewIndex !== undefined) {
        // Strategy 3: Switch by view index
        console.log('🔧 [ActionManager] Switching by view index:', viewIndex);
        const viewIds = Array.from(manager.genomeBrowser.viewManager.views.keys());
        console.log('🔧 [ActionManager] Available view IDs:', viewIds);

        if (viewIndex >= 0 && viewIndex < viewIds.length) {
          targetViewId = viewIds[viewIndex];
          const viewState = manager.genomeBrowser.viewManager.viewStates.get(targetViewId);
          targetViewTitle = viewState?.title || 'Unknown';
          console.log('🔧 [ActionManager] Found view by index:', targetViewId, 'with title:', targetViewTitle);
        } else {
          throw new Error(`View index ${viewIndex} is out of range (0-${viewIds.length - 1})`);
        }
      } else {
        throw new Error('Must provide either view_id, view_name, or view_index');
      }

      // Perform the view switch
      console.log('🔧 [ActionManager] Switching to view:', targetViewId);
      manager.genomeBrowser.viewManager.switchToView(targetViewId);

      console.log(`✅ [ActionManager] Successfully switched to view: ${targetViewId} - ${targetViewTitle}`);
      console.log('🔧 [ActionManager] ===== FUNCTION SWITCH TO TAB END =====');

      return {
        success: true,
        viewId: targetViewId,
        viewTitle: targetViewTitle,
        previousViewId,
        view_id: targetViewId,
        view_title: targetViewTitle,
        previous_view_id: previousViewId,
        message: `Switched to view: ${targetViewTitle}`,
        clientId,
      };
    } catch (error) {
      console.error('❌ [ActionManager] Error switching view:', error);
      console.error('❌ [ActionManager] Error stack:', error.stack);
      console.log('🔧 [ActionManager] ===== FUNCTION SWITCH TO TAB ERROR =====');
      throw error;
    }
  }

  /**
   * Search for gene by name (helper function for openNewView)
   */
  static async searchGeneByName(manager, geneName) {
    try {
      // Use the genome browser's search functionality if available
      if (manager.genomeBrowser.navigationManager) {
        manager.genomeBrowser.navigationManager.performSearch(geneName);
        return manager.genomeBrowser.navigationManager.searchResults || [];
      }

      // Fallback: search in current annotations
      if (manager.genomeBrowser.currentAnnotations) {
        const results = [];
        for (const [, features] of Object.entries(manager.genomeBrowser.currentAnnotations)) {
          const matchingFeatures = features.filter(
            feature =>
              (feature.name && feature.name.toLowerCase().includes(geneName.toLowerCase())) ||
              (feature.qualifiers &&
                feature.qualifiers.gene &&
                feature.qualifiers.gene.toLowerCase().includes(geneName.toLowerCase())) ||
              (feature.qualifiers &&
                feature.qualifiers.locus_tag &&
                feature.qualifiers.locus_tag.toLowerCase().includes(geneName.toLowerCase()))
          );
          results.push(...matchingFeatures);
        }
        return results;
      }

      return [];
    } catch (error) {
      console.error('Error searching for gene:', error);
      return [];
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ActionViewCommands;
} else {
  window.ActionViewCommands = ActionViewCommands;
}
