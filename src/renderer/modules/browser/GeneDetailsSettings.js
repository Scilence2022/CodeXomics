class GeneDetailsSettings {
  // Search PDB experimental structures for the selected gene
  static searchPDBStructures(browser, geneName) {
    if (!browser.chatManager) {
      console.error('ChatManager not available for PDB structure search');
      return;
    }

    if (!geneName) {
      console.warn('No gene name provided for PDB structure search');
      return;
    }

    // Get current organism/species information
    const organism = browser.getCurrentOrganismInfo();

    // Create a specific PDB search message
    const searchMessage = `Search PDB experimental structures for gene ${geneName} from ${organism}. Please find experimentally determined protein structures in the Protein Data Bank (PDB) for this protein, including X-ray crystallography, NMR, and cryo-EM structures.`;

    // Send the search message to the chat manager
    browser.chatManager.sendMessageProgrammatically(searchMessage);

    // Optionally show the chat box if it's hidden
    browser.showChatIfHidden();

    // Update status
    if (browser.uiManager) {
      browser.uiManager.updateStatus(`Searching PDB structures for ${geneName} in ${organism}...`);
    }
  }

  // Search AlphaFold predicted structures for the selected gene
  static searchAlphaFoldStructures(browser, geneName) {
    if (!browser.chatManager) {
      console.error('ChatManager not available for AlphaFold structure search');
      return;
    }

    if (!geneName) {
      console.warn('No gene name provided for AlphaFold structure search');
      return;
    }

    // Get current organism/species information
    const organism = browser.getCurrentOrganismInfo();

    // Create a specific AlphaFold search message
    const searchMessage = `Search AlphaFold predicted structures for gene ${geneName} from ${organism}. Please find AI-predicted protein structures from the AlphaFold database for this protein, including confidence scores and structural predictions.`;

    // Send the search message to the chat manager
    browser.chatManager.sendMessageProgrammatically(searchMessage);

    // Optionally show the chat box if it's hidden
    browser.showChatIfHidden();

    // Update status
    if (browser.uiManager) {
      browser.uiManager.updateStatus(`Searching AlphaFold structures for ${geneName} in ${organism}...`);
    }
  }

  // Send Deep Gene Research prompt to ChatBox for the selected gene
  static openDeepGeneResearch(browser, geneName) {
    if (!geneName) {
      console.warn('No gene name provided for Deep Gene Research');
      return;
    }

    // Get current organism/species information
    const organism = browser.getCurrentOrganismInfo();

    // Get the configurable prompt template and replace placeholders
    const promptTemplate =
      browser.geneDetailSettings.deepGeneResearchPrompt ||
      'Please perform a Deep Gene Research of {geneName} gene in {organism}. After research is complete, please provide the downloadable URLs for the final research report and detailed research data (workflow, sources, metadata), and include a CodeXomics annotationProposal with conservative updates, literature evidence, confidence, EC/GO/KO/pathway terms, and source references for merging into the selected gene. If the Deep Gene Research tool is not available, please remind me to connect the Deep Gene Research Server.';

    const prompt = promptTemplate.replace(/\{geneName\}/g, geneName).replace(/\{organism\}/g, organism);

    // Check if ChatManager is available and use it to send the prompt
    if (browser.chatManager) {
      try {
        browser.chatManager.sendMessageProgrammatically(prompt);

        // Update status
        if (browser.uiManager) {
          browser.uiManager.updateStatus(`Sent Deep Gene Research request for ${geneName} to ChatBox`);
        }

        console.log(`Sent Deep Gene Research prompt for ${geneName} to ChatBox`);
      } catch (error) {
        console.error('Error sending Deep Gene Research prompt to ChatBox:', error);
        if (browser.uiManager) {
          browser.uiManager.updateStatus(`Error sending Deep Gene Research request`);
        }
      }
    } else {
      console.warn('ChatManager not available for Deep Gene Research');
      if (browser.uiManager) {
        browser.uiManager.updateStatus(`ChatBox not available`);
      }
    }
  }

  // Show Gene Details Settings modal
  static showGeneDetailSettings(browser) {
    const modal = document.getElementById('geneDetailSettingsModal');
    if (!modal) {
      console.error('Gene Details Settings modal not found');
      return;
    }

    // Populate the prompt textarea with current value
    const promptTextarea = document.getElementById('deepGeneResearchPrompt');
    if (promptTextarea) {
      promptTextarea.value = browser.geneDetailSettings.deepGeneResearchPrompt || '';
    }

    // Show the modal
    modal.classList.add('show');
  }

  // Save Gene Details Settings
  static saveGeneDetailSettings(browser) {
    const promptTextarea = document.getElementById('deepGeneResearchPrompt');
    if (promptTextarea) {
      browser.geneDetailSettings.deepGeneResearchPrompt = promptTextarea.value.trim();
    }

    // Save to configManager for persistence
    if (browser.configManager) {
      browser.configManager.set('geneDetailSettings', browser.geneDetailSettings);
    }

    // Close the modal
    const modal = document.getElementById('geneDetailSettingsModal');
    if (modal) {
      modal.classList.remove('show');
    }

    // Show confirmation
    browser.showNotification('Gene Details settings saved', 'success');
    console.log('Gene Details settings saved:', browser.geneDetailSettings);
  }

  // Reset Deep Gene Research prompt to default
  static resetDeepGenePromptToDefault(browser) {
    const defaultPrompt =
      'Please perform a Deep Gene Research of {geneName} gene in {organism}. After research is complete, please provide the downloadable URLs for the final research report and detailed research data (workflow, sources, metadata). If the Deep Gene Research tool is not available, please remind me to connect the Deep Gene Research Server.';

    const promptTextarea = document.getElementById('deepGeneResearchPrompt');
    if (promptTextarea) {
      promptTextarea.value = defaultPrompt;
    }

    browser.showNotification('Prompt reset to default', 'info');
  }

  // Load Gene Details Settings from configManager
  static loadGeneDetailSettings(browser) {
    if (browser.configManager) {
      const savedSettings = browser.configManager.get('geneDetailSettings');
      if (savedSettings) {
        browser.geneDetailSettings = { ...browser.geneDetailSettings, ...savedSettings };
        console.log('Loaded Gene Details settings:', browser.geneDetailSettings);
      }
    }
  }

  // Open Gene Annotation Refine tool
  static openGeneAnnotationRefine(browser) {
    try {
      // Get the currently selected gene information
      const selectedGene = browser.getSelectedGeneInfo();

      if (!selectedGene) {
        console.warn('No gene selected for annotation refinement');
        browser.showNotification('Please select a gene first to refine its annotation', 'warning');
        return;
      }

      // Open the Gene Annotation Refine tool window
      // Send message to main process to open the tool window
      ipcRenderer.send('open-gene-annotation-refine', {
        gene: selectedGene.name || selectedGene.locusTag,
        geneInfo: selectedGene,
      });

      // Update status
      if (browser.uiManager) {
        browser.uiManager.updateStatus(
          `Opening Gene Annotation Refine tool for ${selectedGene.name || selectedGene.locusTag}...`
        );
      }
    } catch (error) {
      console.error('Error opening Gene Annotation Refine tool:', error);
      browser.showNotification('Error opening Gene Annotation Refine tool: ' + error.message, 'error');
    }
  }

  // Get currently selected gene information
  static getSelectedGeneInfo() {
    // This method should return the currently selected gene's information
    // For now, we'll try to get it from the current gene details
    const geneDetailsContent = document.getElementById('geneDetailsContent');
    if (!geneDetailsContent || geneDetailsContent.querySelector('.no-gene-selected')) {
      return null;
    }

    // Try to extract gene information from the current display
    // This is a simplified approach - in a real implementation, you'd want to store this more reliably
    const geneNameElement = geneDetailsContent.querySelector('.gene-name');
    const locusTagElement = geneDetailsContent.querySelector('.locus-tag');

    if (geneNameElement || locusTagElement) {
      return {
        name: geneNameElement ? geneNameElement.textContent : null,
        locusTag: locusTagElement ? locusTagElement.textContent : null,
        // Add other gene properties as needed
      };
    }

    return null;
  }

  // Legacy method for backward compatibility - now searches both
  static searchProteinStructures(browser, geneName) {
    if (!browser.chatManager) {
      console.error('ChatManager not available for protein structure search');
      return;
    }

    if (!geneName) {
      console.warn('No gene name provided for structure search');
      return;
    }

    // Get current organism/species information
    const organism = browser.getCurrentOrganismInfo();

    // Create a comprehensive search message that will trigger both PDB and AlphaFold searches
    const searchMessage = `Search protein structures for gene ${geneName} in ${organism}. Please search both PDB experimental structures and AlphaFold predictions for this protein.`;

    // Send the search message to the chat manager
    browser.chatManager.sendMessageProgrammatically(searchMessage);

    // Optionally show the chat box if it's hidden
    browser.showChatIfHidden();

    // Update status
    if (browser.uiManager) {
      browser.uiManager.updateStatus(`Searching protein structures for ${geneName}...`);
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = GeneDetailsSettings;
} else {
  window.GeneDetailsSettings = GeneDetailsSettings;
}
