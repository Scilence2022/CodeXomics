class GeneDetailsSettings {
  // Search PDB experimental structures for the selected gene
  static async searchPDBStructures(browser, geneName) {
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
    const delivery = await browser.chatManager.sendMessageProgrammatically(searchMessage);
    if (delivery?.success === false) return;

    // Update status
    if (browser.uiManager) {
      browser.uiManager.updateStatus(`Searching PDB structures for ${geneName} in ${organism}...`);
    }
  }

  // Search AlphaFold predicted structures for the selected gene
  static async searchAlphaFoldStructures(browser, geneName) {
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
    const delivery = await browser.chatManager.sendMessageProgrammatically(searchMessage);
    if (delivery?.success === false) return;

    // Update status
    if (browser.uiManager) {
      browser.uiManager.updateStatus(`Searching AlphaFold structures for ${geneName} in ${organism}...`);
    }
  }

  // Send Deep Gene Research prompt to ChatBox for the selected gene
  static async openDeepGeneResearch(browser, geneName) {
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
        const delivery = await browser.chatManager.sendMessageProgrammatically(prompt);
        if (delivery?.success === false) return;

        // Update status
        if (browser.uiManager) {
          browser.uiManager.updateStatus(`Sent Deep Gene Research request for ${geneName} to ChatBox`);
        }

        console.log(`Sent Deep Gene Research prompt for ${geneName} to ChatBox`);
      } catch (error) {
        console.error('Error sending Deep Gene Research prompt to ChatBox:', error);
        if (typeof browser.showNotification === 'function') {
          browser.showNotification('Error sending Deep Gene Research request', 'error');
        } else if (browser.uiManager) {
          browser.uiManager.updateStatus('Error sending Deep Gene Research request', 'error');
        }
      }
    } else {
      console.warn('ChatManager not available for Deep Gene Research');
      if (typeof browser.showNotification === 'function') {
        browser.showNotification('ChatBox not available', 'warning');
      } else if (browser.uiManager) {
        browser.uiManager.updateStatus('ChatBox not available', 'warning');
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
  static async saveGeneDetailSettings(browser) {
    const promptTextarea = document.getElementById('deepGeneResearchPrompt');
    const config = browser.configManager;
    if (!promptTextarea || !config) return false;

    const previous = config.get('geneDetailSettings', browser.geneDetailSettings);
    const next = { ...browser.geneDetailSettings, deepGeneResearchPrompt: promptTextarea.value.trim() };
    try {
      await config.set('geneDetailSettings', next);
      const result = await config.saveConfig({ requireMain: true });
      if (result?.success !== true) throw new Error('Settings could not be saved');
    } catch {
      await config.set('geneDetailSettings', previous);
      browser.showNotification('Could not save prompt template settings. Please try again.', 'error');
      return false;
    }
    browser.geneDetailSettings = next;
    const modal = document.getElementById('geneDetailSettingsModal');
    modal?.classList.remove('show');
    window.settingsCenter?.markHostClean('geneDetails');
    browser.showNotification('Prompt template settings saved', 'success');
    return true;
  }

  // Reset Deep Gene Research prompt to default
  static resetDeepGenePromptToDefault(browser) {
    const defaultPrompt =
      'Please perform a Deep Gene Research of {geneName} gene in {organism}. After research is complete, please provide the downloadable URLs for the final research report and detailed research data (workflow, sources, metadata). If the Deep Gene Research tool is not available, please remind me to connect the Deep Gene Research Server.';

    const promptTextarea = document.getElementById('deepGeneResearchPrompt');
    if (promptTextarea) {
      promptTextarea.value = defaultPrompt;
      promptTextarea.dispatchEvent(new Event('input', { bubbles: true }));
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

  // Legacy method for backward compatibility - now searches both
  static async searchProteinStructures(browser, geneName) {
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
    const delivery = await browser.chatManager.sendMessageProgrammatically(searchMessage);
    if (delivery?.success === false) return;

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
