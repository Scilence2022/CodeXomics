class ActionTabCommands {
  /**
   * Open new tab function for AI integration
   */
  static async functionOpenNewTab(manager, params) {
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
      // Check if genome browser and tab manager are available
      console.log('🔧 [ActionManager] Checking genome browser availability...');
      console.log('🔧 [ActionManager] this.genomeBrowser available:', !!manager.genomeBrowser);

      if (!manager.genomeBrowser) {
        throw new Error('Genome browser not available');
      }

      console.log('🔧 [ActionManager] Checking tab manager availability...');
      console.log('🔧 [ActionManager] this.genomeBrowser.tabManager available:', !!manager.genomeBrowser.tabManager);

      if (!manager.genomeBrowser.tabManager) {
        throw new Error('Tab manager not available');
      }

      let tabId;
      let finalTitle = title;
      let usedDefaultRange = false;

      console.log('🔧 [ActionManager] Starting tab creation logic...');
      console.log('🔧 [ActionManager] Current tab count before creation:', manager.genomeBrowser.tabManager.tabs.size);

      // Handle different ways to create a new tab
      if (geneName) {
        // Open tab for specific gene
        console.log(`🔧 [ActionManager] Opening tab for gene: ${geneName}`);

        // Search for the gene
        const searchResults = await manager.searchGeneByName(geneName);
        if (searchResults && searchResults.length > 0) {
          const gene = searchResults[0];
          console.log(`🔧 [ActionManager] Found gene:`, gene);
          tabId = manager.genomeBrowser.tabManager.createTabForGene(gene, 500, finalTitle);
          finalTitle = finalTitle || `Gene: ${gene.name || gene.id || geneName}`;
        } else {
          throw new Error(`Gene '${geneName}' not found`);
        }
      } else if (chromosome) {
        // Open tab for specific position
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

          tabId = manager.genomeBrowser.tabManager.createTabForPosition(chromosome, finalStart, finalEnd, finalTitle);
          finalTitle = finalTitle || `${chromosome}:${finalStart.toLocaleString()}-${finalEnd.toLocaleString()}`;
        } else {
          throw new Error('Missing required parameters: start and end positions, or position parameter');
        }
      } else {
        // Create new tab with current position
        console.log('🔧 [ActionManager] Creating new tab with current position');
        console.log('🔧 [ActionManager] Looking for newTabButton element...');

        const newTabButton = document.getElementById('newTabButton');
        console.log('🔧 [ActionManager] newTabButton found:', !!newTabButton);
        console.log('🔧 [ActionManager] newTabButton element:', newTabButton);

        if (newTabButton) {
          // Simulate the + button click
          console.log('🔧 [ActionManager] Simulating newTabButton.click()...');
          newTabButton.click();
          console.log('🔧 [ActionManager] Click simulation completed');

          // Get the newly created tab ID
          const tabIds = Array.from(manager.genomeBrowser.tabManager.tabs.keys());
          console.log('🔧 [ActionManager] All tab IDs after click:', tabIds);
          tabId = tabIds[tabIds.length - 1];
          console.log('🔧 [ActionManager] Selected tab ID:', tabId);
          finalTitle = finalTitle || 'New Tab';
        } else {
          // Fallback to direct manager access
          console.log('🔧 [ActionManager] newTabButton not found, using direct manager access...');
          console.log('🔧 [ActionManager] Calling this.genomeBrowser.tabManager.createNewTab()...');
          tabId = manager.genomeBrowser.tabManager.createNewTab(finalTitle);
          console.log('🔧 [ActionManager] Direct createNewTab result:', tabId);
          finalTitle = finalTitle || 'New Tab';
        }
      }

      console.log(`🔧 [ActionManager] Tab creation completed`);
      console.log(`🔧 [ActionManager] Final tab ID: ${tabId}`);
      console.log(`🔧 [ActionManager] Final title: ${finalTitle}`);
      console.log(`🔧 [ActionManager] Current tab count after creation:`, manager.genomeBrowser.tabManager.tabs.size);
      console.log(
        `🔧 [ActionManager] All tabs after creation:`,
        Array.from(manager.genomeBrowser.tabManager.tabs.keys())
      );

      console.log(`✅ [ActionManager] Successfully created new tab: ${tabId} - ${finalTitle}`);
      console.log('🔧 [ActionManager] ===== FUNCTION OPEN NEW TAB END =====');

      return {
        success: true,
        tabId: tabId,
        title: finalTitle,
        message: `Opened new tab: ${finalTitle}`,
        usedDefaultRange: usedDefaultRange,
      };
    } catch (error) {
      console.error('❌ [ActionManager] Error opening new tab:', error);
      console.error('❌ [ActionManager] Error stack:', error.stack);
      console.log('🔧 [ActionManager] ===== FUNCTION OPEN NEW TAB ERROR =====');
      throw error;
    }
  }

  /**
   * Switch to tab function for AI integration
   */
  static async functionSwitchToTab(manager, params) {
    console.log('🔧 [ActionManager] ===== FUNCTION SWITCH TO TAB START =====');
    console.log('🔧 [ActionManager] Received params:', params);
    console.log('🔧 [ActionManager] Params type:', typeof params);
    console.log('🔧 [ActionManager] Params keys:', Object.keys(params || {}));

    const { tab_id: tabId, tab_name: tabName, tab_index: tabIndex, clientId } = params || {};

    console.log('🔧 [ActionManager] Destructured params:');
    console.log('  - tab_id:', tabId);
    console.log('  - tab_name:', tabName);
    console.log('  - tab_index:', tabIndex);

    try {
      // Check if genome browser and tab manager are available
      console.log('🔧 [ActionManager] Checking genome browser availability...');
      console.log('🔧 [ActionManager] this.genomeBrowser available:', !!manager.genomeBrowser);

      if (!manager.genomeBrowser) {
        throw new Error('Genome browser not available');
      }

      console.log('🔧 [ActionManager] Checking tab manager availability...');
      console.log('🔧 [ActionManager] this.genomeBrowser.tabManager available:', !!manager.genomeBrowser.tabManager);

      if (!manager.genomeBrowser.tabManager) {
        throw new Error('Tab manager not available - check TabManager initialization');
      }

      // Get current active tab for reference
      const previousTabId = manager.genomeBrowser.tabManager.activeTabId;
      let targetTabId = null;
      let targetTabTitle = null;

      console.log('🔧 [ActionManager] Current active tab:', previousTabId);
      console.log('🔧 [ActionManager] Available tabs:', Array.from(manager.genomeBrowser.tabManager.tabs.keys()));

      // Strategy 1: Switch by specific tab ID
      if (tabId) {
        console.log('🔧 [ActionManager] Switching by tab ID:', tabId);
        if (manager.genomeBrowser.tabManager.tabs.has(tabId)) {
          targetTabId = tabId;
          const tabState = manager.genomeBrowser.tabManager.tabStates.get(tabId);
          targetTabTitle = tabState?.title || 'Unknown';
          console.log('🔧 [ActionManager] Found tab by ID:', targetTabId, 'with title:', targetTabTitle);
        } else {
          throw new Error(`Tab with ID '${tabId}' not found`);
        }
      } else if (tabName) {
        // Strategy 2: Switch by tab name/title
        console.log('🔧 [ActionManager] Switching by tab name:', tabName);
        const tabEntries = Array.from(manager.genomeBrowser.tabManager.tabStates.entries());
        console.log(
          '🔧 [ActionManager] Available tab states:',
          tabEntries.map(([id, state]) => ({ id, title: state.title }))
        );

        const foundTab = tabEntries.find(
          ([, tabState]) => tabState.title && tabState.title.toLowerCase().includes(tabName.toLowerCase())
        );

        if (foundTab) {
          targetTabId = foundTab[0];
          targetTabTitle = foundTab[1].title;
          console.log('🔧 [ActionManager] Found tab by name:', targetTabId, 'with title:', targetTabTitle);
        } else {
          throw new Error(`Tab with name containing '${tabName}' not found`);
        }
      } else if (tabIndex !== undefined) {
        // Strategy 3: Switch by tab index
        console.log('🔧 [ActionManager] Switching by tab index:', tabIndex);
        const tabIds = Array.from(manager.genomeBrowser.tabManager.tabs.keys());
        console.log('🔧 [ActionManager] Available tab IDs:', tabIds);

        if (tabIndex >= 0 && tabIndex < tabIds.length) {
          targetTabId = tabIds[tabIndex];
          const tabState = manager.genomeBrowser.tabManager.tabStates.get(targetTabId);
          targetTabTitle = tabState?.title || 'Unknown';
          console.log('🔧 [ActionManager] Found tab by index:', targetTabId, 'with title:', targetTabTitle);
        } else {
          throw new Error(`Tab index ${tabIndex} is out of range (0-${tabIds.length - 1})`);
        }
      } else {
        throw new Error('Must provide either tab_id, tab_name, or tab_index');
      }

      // Perform the tab switch
      console.log('🔧 [ActionManager] Switching to tab:', targetTabId);
      manager.genomeBrowser.tabManager.switchToTab(targetTabId);

      console.log(`✅ [ActionManager] Successfully switched to tab: ${targetTabId} - ${targetTabTitle}`);
      console.log('🔧 [ActionManager] ===== FUNCTION SWITCH TO TAB END =====');

      return {
        success: true,
        tabId: targetTabId,
        tabTitle: targetTabTitle,
        previousTabId,
        tab_id: targetTabId,
        tab_title: targetTabTitle,
        previous_tab_id: previousTabId,
        message: `Switched to tab: ${targetTabTitle}`,
        clientId,
      };
    } catch (error) {
      console.error('❌ [ActionManager] Error switching tab:', error);
      console.error('❌ [ActionManager] Error stack:', error.stack);
      console.log('🔧 [ActionManager] ===== FUNCTION SWITCH TO TAB ERROR =====');
      throw error;
    }
  }

  /**
   * Search for gene by name (helper function for openNewTab)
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
  module.exports = ActionTabCommands;
} else {
  window.ActionTabCommands = ActionTabCommands;
}
