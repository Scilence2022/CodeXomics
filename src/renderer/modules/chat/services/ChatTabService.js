class ChatTabService {
  static async openNewTab(chat, params) {
    const { chromosome, start, end, position, title, geneName } = params;

    console.log('🔧 [ChatManager] openNewTab called with params:', params);

    try {
      // Use window.genomeBrowser instead of this.app for access
      const genomeBrowser = window.genomeBrowser;
      if (!genomeBrowser) {
        throw new Error('Genome browser not available via window.genomeBrowser');
      }

      // Wait for TabManager to be initialized with retry mechanism
      if (!genomeBrowser.tabManager) {
        console.log('⏳ TabManager not ready, waiting...');
        // Wait for TabManager with retry logic
        let retries = 0;
        const maxRetries = 10;
        while (!genomeBrowser.tabManager && retries < maxRetries) {
          await new Promise(resolve => setTimeout(resolve, 200));
          retries++;
          console.log(`⏳ Waiting for TabManager... attempt ${retries}/${maxRetries}`);
        }

        if (!genomeBrowser.tabManager) {
          throw new Error('Tab manager not available after waiting - check TabManager initialization');
        }
      }

      const previousTabId = genomeBrowser.tabManager.activeTabId;
      let tabId;
      let finalTitle = title;
      let usedDefaultRange = false;

      // Handle different ways to create a new tab
      if (geneName) {
        // Open tab for specific gene
        const geneResults = await chat.searchFeatures({ query: geneName, caseSensitive: false });
        if (geneResults.count > 0 && geneResults.results.length > 0) {
          const gene = geneResults.results[0];
          // Use the UI response function instead of direct manager access
          tabId = genomeBrowser.tabManager.createTabForGene(gene, 500, finalTitle);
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
        // "open a tab for the current view" when that chromosome is the one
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
            finalStart = currentPosition.start;
            finalEnd = currentPosition.end;
            console.log(`[ChatManager] openNewTab chromosome-only: using current view ${finalStart}-${finalEnd}`);
          }
        }

        if (finalStart && finalEnd) {
          // Use the UI response function instead of direct manager access
          tabId = genomeBrowser.tabManager.createTabForPosition(chromosome, finalStart, finalEnd, finalTitle);
          finalTitle = finalTitle || `${chromosome}:${finalStart.toLocaleString()}-${finalEnd.toLocaleString()}`;
        } else {
          throw new Error('Missing required parameters: start and end positions, or position parameter');
        }
      } else {
        // Use the same TabManager operation as the + button while preserving a supplied title.
        tabId = genomeBrowser.tabManager.createNewTab(finalTitle);
        finalTitle = finalTitle || genomeBrowser.tabManager.tabStates?.get(tabId)?.title || 'New Tab';
      }

      if (!tabId) {
        throw new Error('Tab manager did not create a new tab');
      }

      console.log(`✅ [ChatManager] Successfully created new tab: ${tabId} - ${finalTitle}`);

      return {
        success: true,
        tabId: tabId,
        previous_tab_id: previousTabId,
        title: finalTitle,
        message: `Opened new tab: ${finalTitle}`,
        usedDefaultRange: usedDefaultRange,
      };
    } catch (error) {
      console.error('❌ [ChatManager] Error opening new tab:', error);
      throw error;
    }
  }

  // NOTE: switchToTab is defined below (after closeTab) as the single authoritative implementation.
  // A previous duplicate definition here was removed — it incorrectly treated
  // TabManager.tabs entries (DOM elements) as state objects with .title properties.

  /**
   * Close a specific tab by ID, name, or index - Built-in function tool
   * @param {Object} params - Tool parameters
   * @param {string} params.tab_id - Specific tab ID to close
   * @param {string} params.tab_name - Tab name/title to search for (partial matching)
   * @param {number} params.tab_index - Zero-based index of tab to close
   * @param {string} params.clientId - Optional client identifier
   * @returns {Object} Close result
   */
  static async closeTab(params = {}) {
    const { tab_id, tab_name, tab_index, clientId } = params || {};

    console.log('🔧 [ChatManager] closeTab called with params:', params);

    try {
      // Use window.genomeBrowser instead of this.app for access
      const genomeBrowser = window.genomeBrowser;
      if (!genomeBrowser) {
        throw new Error('Genome browser not available via window.genomeBrowser');
      }

      // Wait for TabManager to be initialized with retry mechanism
      if (!genomeBrowser.tabManager) {
        console.log('⏳ TabManager not ready, waiting...');
        let retries = 0;
        const maxRetries = 10;
        while (!genomeBrowser.tabManager && retries < maxRetries) {
          await new Promise(resolve => setTimeout(resolve, 200));
          retries++;
          console.log(`⏳ Waiting for TabManager... attempt ${retries}/${maxRetries}`);
        }

        if (!genomeBrowser.tabManager) {
          throw new Error('Tab manager not available after waiting - check TabManager initialization');
        }
      }

      const tabManager = genomeBrowser.tabManager;

      // Prevent closing the last tab
      if (tabManager.tabs.size <= 1) {
        throw new Error('Cannot close the last remaining tab');
      }

      let targetTabId = null;
      let targetTabTitle = null;
      const tabEntries = Array.from(tabManager.tabs.entries());

      // Strategy 1: Close by specific tab ID
      if (tab_id) {
        if (tabManager.tabs.has(tab_id)) {
          targetTabId = tab_id;
          const tabState = tabManager.tabStates?.get(tab_id);
          targetTabTitle = tabState?.title || `Tab ${tab_id}`;
        } else {
          throw new Error(`Tab with ID '${tab_id}' not found`);
        }
      }
      // Strategy 2: Close by tab name/title (case-insensitive partial matching)
      else if (tab_name) {
        const foundTab = tabEntries.find(([tabId, tabElement]) => {
          const tabState = tabManager.tabStates?.get(tabId);
          if (tabState?.title) {
            return tabState.title.toLowerCase().includes(tab_name.toLowerCase());
          }
          return false;
        });

        if (foundTab) {
          targetTabId = foundTab[0];
          targetTabTitle = tabManager.tabStates?.get(targetTabId)?.title;
        } else {
          throw new Error(`No tab found matching name '${tab_name}'`);
        }
      }
      // Strategy 3: Close by tab index (zero-based)
      else if (tab_index !== undefined) {
        const tabIds = Array.from(tabManager.tabs.keys());
        if (tab_index >= 0 && tab_index < tabIds.length) {
          targetTabId = tabIds[tab_index];
          const tabState = tabManager.tabStates?.get(targetTabId);
          targetTabTitle = tabState?.title || `Tab ${targetTabId}`;
        } else {
          throw new Error(`Tab index ${tab_index} is out of range (0-${tabIds.length - 1})`);
        }
      }
      // Strategy 4: If no parameters are provided, default to currently active tab
      else {
        targetTabId = tabManager.activeTabId;
        if (targetTabId && tabManager.tabs.has(targetTabId)) {
          const tabState = tabManager.tabStates?.get(targetTabId);
          targetTabTitle = tabState?.title || `Tab ${targetTabId}`;
        } else {
          throw new Error('No active tab to close');
        }
      }

      // Perform the tab close
      if (targetTabId) {
        tabManager.closeTab(targetTabId);

        console.log(`✅ [ChatManager] Successfully closed tab: ${targetTabId} - ${targetTabTitle}`);

        return {
          success: true,
          closed_tab_id: targetTabId,
          closed_tab_title: targetTabTitle,
          remaining_tabs: tabManager.tabs.size,
          active_tab_id: tabManager.activeTabId,
          message: `Closed tab: ${targetTabTitle}`,
          clientId: clientId,
        };
      } else {
        throw new Error('Failed to identify target tab');
      }
    } catch (error) {
      console.error('❌ [ChatManager] Error closing tab:', error);
      return {
        success: false,
        error: error.message,
        clientId: clientId,
      };
    }
  }

  /**
   * Switch to a specific tab by ID, name, or index
   */
  static async switchToTab(params) {
    const { tab_id, tab_name, tab_index } = params;

    console.log('🔧 [ChatManager] switchToTab called with params:', params);

    try {
      // Use window.genomeBrowser instead of this.app for access
      const genomeBrowser = window.genomeBrowser;
      if (!genomeBrowser) {
        throw new Error('Genome browser not available via window.genomeBrowser');
      }

      // Wait for TabManager to be initialized
      if (!genomeBrowser.tabManager) {
        console.log('⏳ TabManager not ready, waiting...');
        let retries = 0;
        const maxRetries = 10;
        while (!genomeBrowser.tabManager && retries < maxRetries) {
          await new Promise(resolve => setTimeout(resolve, 200));
          retries++;
          console.log(`⏳ Waiting for TabManager... attempt ${retries}/${maxRetries}`);
        }

        if (!genomeBrowser.tabManager) {
          throw new Error('Tab manager not available after waiting - check TabManager initialization');
        }
      }

      // Get current active tab for reference
      const previousTabId = genomeBrowser.tabManager.activeTabId;
      let targetTabId = null;
      let targetTabTitle = null;

      // Strategy 1: Switch by specific tab ID
      if (tab_id) {
        if (genomeBrowser.tabManager.tabs.has(tab_id)) {
          targetTabId = tab_id;
          const tabState = genomeBrowser.tabManager.tabStates.get(tab_id);
          targetTabTitle = tabState?.title || 'Unknown';
        } else {
          throw new Error(`Tab with ID '${tab_id}' not found`);
        }
      }
      // Strategy 2: Switch by tab name/title
      else if (tab_name) {
        const tabEntries = Array.from(genomeBrowser.tabManager.tabStates.entries());
        const foundTab = tabEntries.find(
          ([tabId, tabState]) => tabState.title && tabState.title.toLowerCase().includes(tab_name.toLowerCase())
        );

        if (foundTab) {
          targetTabId = foundTab[0];
          targetTabTitle = foundTab[1].title;
        } else {
          throw new Error(`Tab with name containing '${tab_name}' not found`);
        }
      }
      // Strategy 3: Switch by tab index
      else if (tab_index !== undefined) {
        const tabIds = Array.from(genomeBrowser.tabManager.tabs.keys());
        if (tab_index >= 0 && tab_index < tabIds.length) {
          targetTabId = tabIds[tab_index];
          const tabState = genomeBrowser.tabManager.tabStates.get(targetTabId);
          targetTabTitle = tabState?.title || 'Unknown';
        } else {
          throw new Error(`Tab index ${tab_index} is out of range (0-${tabIds.length - 1})`);
        }
      } else {
        throw new Error('Must provide either tab_id, tab_name, or tab_index');
      }

      // Perform the tab switch
      genomeBrowser.tabManager.switchToTab(targetTabId);

      console.log(`✅ [ChatManager] Successfully switched to tab: ${targetTabId} - ${targetTabTitle}`);

      return {
        success: true,
        tab_id: targetTabId,
        tab_title: targetTabTitle,
        previous_tab_id: previousTabId,
        message: `Switched to tab: ${targetTabTitle}`,
      };
    } catch (error) {
      console.error('❌ [ChatManager] Error switching tab:', error);
      throw error;
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ChatTabService;
} else {
  window.ChatTabService = ChatTabService;
}
