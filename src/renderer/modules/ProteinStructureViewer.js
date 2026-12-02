/**
 * Protein Structure Viewer Module
 * Manages 3D protein structure visualization using NGL Viewer
 */

class ProteinStructureViewer {
  constructor() {
    this.structureWindows = new Map(); // Track open structure windows
    this.webglSupported = this.checkWebGLSupport(); // Check WebGL support
    this.initializeModule();
  }

  /**
   * Check if WebGL is supported in the current environment
   */
  checkWebGLSupport() {
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl');

      if (!gl) {
        console.warn('WebGL not supported in this environment');
        return false;
      }

      // Check WebGL extensions and capabilities
      const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
      if (debugInfo) {
        const vendor = gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL);
        const renderer = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
        console.log('WebGL Vendor:', vendor);
        console.log('WebGL Renderer:', renderer);

        // Check for software rendering (usually indicates poor performance)
        if (renderer && (renderer.includes('Software') || renderer.includes('Microsoft'))) {
          console.warn('WebGL is using software rendering, 3D performance may be limited');
        }
      }

      console.log('WebGL support detected and available');
      return true;
    } catch (error) {
      console.error('Error checking WebGL support:', error);
      return false;
    }
  }

  /**
   * Get WebGL context information for debugging
   */
  getWebGLInfo() {
    if (!this.webglSupported) {
      return {
        supported: false,
        message: 'WebGL is not supported in this environment',
      };
    }

    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl');

      if (!gl) {
        return {
          supported: false,
          message: 'WebGL context could not be created',
        };
      }

      const info = {
        supported: true,
        version: gl.getParameter(gl.VERSION),
        vendor: gl.getParameter(gl.VENDOR),
        renderer: gl.getParameter(gl.RENDERER),
        shadingLanguageVersion: gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
        maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
        maxViewportDims: gl.getParameter(gl.MAX_VIEWPORT_DIMS),
      };

      // Get debug info if available
      const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
      if (debugInfo) {
        info.unmaskedVendor = gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL);
        info.unmaskedRenderer = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
      }

      return info;
    } catch (error) {
      return {
        supported: false,
        message: `Error getting WebGL info: ${error.message}`,
      };
    }
  }

  initializeModule() {
    console.log('ProteinStructureViewer module initialized');

    // Add protein viewer button to UI if it doesn't exist
    this.addProteinViewerButton();

    // Listen for protein structure-related messages from MCP server
    this.setupMCPListeners();

    // Listen for theme style changes and propagate to open windows
    window.addEventListener('uiStyleChanged', event => {
      const { style, preset } = event.detail;
      this.applyThemeToAllWindows(style, preset);
    });
    window.addEventListener('app-language-changed', () => {
      for (const viewerWindow of this.structureWindows.values()) {
        if (!viewerWindow.closed) this.localizeViewer(viewerWindow.document);
      }
    });
  }

  /**
   * Add unified protein search button to the main interface (removed)
   */
  addProteinViewerButton() {
    // Protein Structure button removed per design decision
    // Protein search functionality is still accessible via AI Chat
  }

  /**
   * Show unified protein search dialog
   */
  showUnifiedProteinSearchDialog() {
    // Remove any existing dialogs first
    const existingDialogs = document.querySelectorAll(
      '.unified-protein-search-dialog, .protein-search-dialog, .alphafold-search-dialog'
    );
    existingDialogs.forEach(dialog => dialog.remove());

    const dialog = this.createUnifiedProteinSearchDialog();
    document.body.appendChild(dialog);
    dialog.showModal();

    // Focus the input field
    setTimeout(() => {
      const inputField = document.getElementById('unified-search-input');
      if (inputField) {
        inputField.value = '';
        inputField.focus();
      }
    }, 100);
  }

  /**
   * Create unified protein search dialog
   */
  createUnifiedProteinSearchDialog() {
    const dialog = document.createElement('dialog');
    dialog.className = 'unified-protein-search-dialog';
    dialog.innerHTML = `
            <div class="dialog-content">
                <div class="dialog-header draggable-header" data-dialog-id="unified-protein-search">
                    <h3>Protein Structure Search</h3>
                    <button class="close-btn" onclick="this.closest('dialog').close()">×</button>
                </div>
                <div class="dialog-body">
                    <div class="input-group">
                        <label for="unified-search-input">Gene Name or PDB ID:</label>
                        <input type="text" id="unified-search-input" placeholder="Enter gene name (e.g., TP53, lysC) or PDB ID (e.g., 1TUP)">
                    </div>
                    
                    <div class="input-group">
                        <label for="database-selection">Database:</label>
                        <select id="database-selection">
                            <option value="both">Both PDB & AlphaFold</option>
                            <option value="pdb">PDB Experimental Structures</option>
                            <option value="alphafold">AlphaFold Predictions</option>
                        </select>
                    </div>
                    
                    <div class="input-group">
                        <label for="species-selection">Species:</label>
                        <select id="species-selection">
                            <option value="auto">Auto-detect from current genome</option>
                            <option value="all">All species (no restriction)</option>
                            <option value="Homo sapiens">Human (Homo sapiens)</option>
                            <option value="Escherichia coli">E. coli (Escherichia coli)</option>
                            <option value="Corynebacterium glutamicum">C. glutamicum (Corynebacterium glutamicum)</option>
                            <option value="Bacillus subtilis">B. subtilis (Bacillus subtilis)</option>
                            <option value="Saccharomyces cerevisiae">Yeast (Saccharomyces cerevisiae)</option>
                            <option value="Mus musculus">Mouse (Mus musculus)</option>
                            <option value="Drosophila melanogaster">Fruit fly (Drosophila melanogaster)</option>
                            <option value="Caenorhabditis elegans">C. elegans</option>
                        </select>
                    </div>
                    
                    <div class="button-group">
                        <button class="btn btn-primary" onclick="proteinStructureViewer.executeUnifiedSearch()">
                            <i class="fas fa-search"></i> Search Structures
                        </button>
                        <button class="btn btn-secondary" onclick="this.closest('dialog').close()">
                            Cancel
                        </button>
                    </div>
                </div>
            </div>
        `;

    return dialog;
  }

  /**
   * Execute unified protein structure search
   */
  executeUnifiedSearch() {
    const searchInput = document.getElementById('unified-search-input');
    const databaseSelect = document.getElementById('database-selection');
    const speciesSelect = document.getElementById('species-selection');

    if (!searchInput || !searchInput.value.trim()) {
      alert('Please enter a gene name or PDB ID');
      return;
    }

    const query = searchInput.value.trim();
    const database = databaseSelect.value;
    const species = speciesSelect.value;

    // Close the dialog
    const dialog = document.querySelector('.unified-protein-search-dialog');
    if (dialog) dialog.close();

    // Determine the organism for the search
    let organism = species;
    if (species === 'auto') {
      // Try to auto-detect from current genome if available
      if (window.genomeBrowser && typeof window.genomeBrowser.getCurrentOrganismInfo === 'function') {
        organism = window.genomeBrowser.getCurrentOrganismInfo();
      } else {
        organism = 'Unknown organism';
      }
    } else if (species === 'all') {
      organism = '';
    }

    // Execute search based on database selection
    if (database === 'both') {
      this.searchBothDatabases(query, organism);
    } else if (database === 'pdb') {
      this.searchPDBOnly(query, organism);
    } else if (database === 'alphafold') {
      this.searchAlphaFoldOnly(query, organism);
    }
  }

  /**
   * Search both PDB and AlphaFold databases
   */
  searchBothDatabases(query, organism) {
    if (!window.chatManager) {
      console.error('ChatManager not available');
      return;
    }

    let searchMessage;
    if (organism && organism !== 'Unknown organism') {
      searchMessage = `Search protein structures for "${query}" in ${organism}. Please search both PDB experimental structures and AlphaFold predictions for this protein.`;
    } else {
      searchMessage = `Search protein structures for "${query}". Please search both PDB experimental structures and AlphaFold predictions for this protein.`;
    }

    window.chatManager.sendMessageProgrammatically(searchMessage);
    this.showChatIfHidden();
  }

  /**
   * Search PDB database only
   */
  searchPDBOnly(query, organism) {
    if (!window.chatManager) {
      console.error('ChatManager not available');
      return;
    }

    let searchMessage;
    if (organism && organism !== 'Unknown organism') {
      searchMessage = `Search PDB protein structures for "${query}" in ${organism}.`;
    } else {
      searchMessage = `Search PDB protein structures for "${query}".`;
    }

    window.chatManager.sendMessageProgrammatically(searchMessage);
    this.showChatIfHidden();
  }

  /**
   * Search AlphaFold database only
   */
  searchAlphaFoldOnly(query, organism) {
    if (!window.chatManager) {
      console.error('ChatManager not available');
      return;
    }

    let searchMessage;
    if (organism && organism !== 'Unknown organism') {
      searchMessage = `Search AlphaFold protein structures for "${query}" in ${organism}.`;
    } else {
      searchMessage = `Search AlphaFold protein structures for "${query}".`;
    }

    window.chatManager.sendMessageProgrammatically(searchMessage);
    this.showChatIfHidden();
  }

  /**
   * Show chat box if hidden
   */
  showChatIfHidden() {
    const chatBox = document.querySelector('.chat-container');
    if (chatBox && !chatBox.classList.contains('visible')) {
      const toggleChatBtn = document.getElementById('toggleChatBtn');
      if (toggleChatBtn) {
        toggleChatBtn.click();
      }
    }
  }

  /**
   * Search for protein structures
   */
  async searchProteinStructures() {
    const inputElement = document.getElementById('pdb-id-input');
    const pdbId = inputElement.value.trim();
    const resultsDiv = document.getElementById('search-results');

    console.log('=== PROTEIN SEARCH START ===');
    console.log('Input element found:', !!inputElement);
    console.log('Input element display value:', inputElement.value);
    console.log('Input element trimmed value:', pdbId);
    console.log('Requested PDB ID:', pdbId);

    if (!pdbId) {
      alert('Please enter a PDB ID');
      return;
    }

    resultsDiv.innerHTML = '<div class="loading">Searching for protein structure...</div>';

    try {
      console.log('Requesting MCP tool with parameters:', { pdbId: pdbId });
      const structureData = await this.requestMCPTool('fetch_protein_structure', {
        pdbId: pdbId,
      });

      console.log('MCP response received:', {
        success: structureData.success,
        returnedPdbId: structureData.pdbId,
        dataLength: structureData.pdbData ? structureData.pdbData.length : 'No data',
        geneName: structureData.geneName,
      });

      if (structureData.success) {
        // Verify we got the correct protein
        if (structureData.pdbId && structureData.pdbId.toUpperCase() !== pdbId.toUpperCase()) {
          console.warn('PDB ID mismatch! Requested:', pdbId, 'Received:', structureData.pdbId);
        }

        this.openStructureViewer(structureData.pdbData, structureData.geneName, pdbId);
        document.querySelector('.protein-search-dialog').close();

        // Clear the input field after successful load
        inputElement.value = '';
        console.log('Input field cleared after successful load');
      }
    } catch (error) {
      console.error('Error in protein search:', error);
      resultsDiv.innerHTML = `<div class="error">Error searching structure: ${error.message}</div>`;
    }

    console.log('=== PROTEIN SEARCH END ===');
  }

  /**
   * Open 3D protein structure viewer in new window
   */
  openStructureViewer(pdbData, proteinName, pdbId, options = {}) {
    if (!this.webglSupported) {
      this.showWebGLErrorDialog(proteinName, pdbId);
      return false;
    }

    const windowId = `protein-${pdbId}-${crypto.randomUUID()}`;
    const viewerWindow = window.open('', windowId, 'width=940,height=700,resizable=yes');
    if (!viewerWindow) {
      alert('Popup blocked. Please allow popups for this site.');
      return false;
    }

    const doc = viewerWindow.document;
    doc.write(this.getViewerHTML());
    doc.close();
    doc.getElementById('structure-name').textContent = proteinName;
    doc.getElementById('structure-id').textContent = pdbId;
    doc.title = `${proteinName} (${pdbId}) · CodeXomics`;
    this.localizeViewer(doc);

    this.structureWindows.set(windowId, viewerWindow);
    viewerWindow.addEventListener('pagehide', () => this.structureWindows.delete(windowId), { once: true });
    const themeManager = window.themeManager;
    if (themeManager) {
      const style = themeManager.getCurrentStyle();
      const preset = themeManager.stylePresets[style];
      if (preset) this.applyThemeToWindow(viewerWindow, style, preset);
    }

    this.loadViewerLibrary(viewerWindow)
      .then(() => {
        if (!viewerWindow.closed) return this.initializeNGLViewer(viewerWindow, pdbData, pdbId, options);
      })
      .catch(error => {
        console.error('Protein viewer initialization failed:', error);
        if (!viewerWindow.closed) {
          const message = error?.message ?? String(error);
          const detail = window.i18nManager?.copy(message) ?? message;
          this.setViewerStatus(doc, 'Could not open the 3D viewer: {{error}}', { error: detail });
        }
      });

    return true;
  }

  localizeViewer(doc) {
    const i18n = window.i18nManager;
    if (!i18n) return;
    doc.documentElement.lang = i18n.currentLanguage;
    i18n.updateDOM(doc);
  }

  loadViewerLibrary(viewerWindow) {
    const doc = viewerWindow.document;
    return new Promise((resolve, reject) => {
      const script = doc.createElement('script');
      script.src = new URL('../../node_modules/ngl/dist/ngl.js', document.baseURI).href;
      const fail = () => reject(new Error('The bundled NGL library could not be loaded.'));
      script.addEventListener('error', fail, { once: true });
      script.addEventListener('load', () => (viewerWindow.NGL?.Stage ? resolve() : fail()), { once: true });
      doc.head.append(script);
    });
  }

  setViewerStatus(doc, message, values = {}) {
    const status = doc.getElementById('viewer-status');
    status.hidden = !message;
    if (!message) return;
    status.textContent = message.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values[name] ?? ''));
    window.i18nManager?.bindMessage(status, message, values);
  }

  normalizeViewerOptions(options = {}) {
    const representationMap = {
      cartoon: 'cartoon',
      surface: 'surface',
      stick: 'licorice',
      ball_stick: 'ball+stick',
      'ball+stick': 'ball+stick',
      ribbon: 'ribbon',
      spacefill: 'spacefill',
      backbone: 'backbone',
    };
    const colorSchemeMap = {
      chain: 'chainid',
      chainid: 'chainid',
      secondary: 'sstruc',
      sstruc: 'sstruc',
      atom: 'element',
      element: 'element',
      residue: 'residueindex',
      residueindex: 'residueindex',
      temperature: 'bfactor',
      bfactor: 'bfactor',
    };

    return {
      representation: representationMap[options.representation] || 'cartoon',
      colorScheme: colorSchemeMap[options.colorScheme] || 'chainid',
      showLigands: options.showLigands ?? true,
      showWaters: options.showWaters ?? false,
      centerOnLigand: options.centerOnLigand ?? false,
    };
  }

  /**
   * Show WebGL error dialog with fallback options
   */
  showWebGLErrorDialog(proteinName, pdbId) {
    const webglInfo = this.getWebGLInfo();

    const dialog = document.createElement('dialog');
    dialog.className = 'webgl-error-dialog';
    dialog.innerHTML = `
            <div class="dialog-content">
                <div class="dialog-header">
                    <h3>⚠️ 3D Viewer Not Available</h3>
                    <button class="close-btn" onclick="this.closest('dialog').close()">×</button>
                </div>
                <div class="dialog-body">
                    <div class="error-message">
                        <p><strong>WebGL is required but not available</strong></p>
                        <p>The 3D protein structure viewer requires WebGL support, which is not available in your current environment.</p>
                    </div>
                    
                    <div class="webgl-info">
                        <h4>System Information:</h4>
                        <ul>
                            <li><strong>WebGL Support:</strong> ${webglInfo.supported ? 'Available' : 'Not Available'}</li>
                            <li><strong>Browser:</strong> ${navigator.userAgent.split(' ').pop()}</li>
                            <li><strong>Platform:</strong> ${navigator.platform}</li>
                            ${webglInfo.message ? `<li><strong>Details:</strong> ${webglInfo.message}</li>` : ''}
                        </ul>
                    </div>
                    
                    <div class="solutions">
                        <h4>Possible Solutions:</h4>
                        <ul>
                            <li><strong>Windows:</strong> Update your graphics drivers and enable hardware acceleration</li>
                            <li><strong>Browser:</strong> Try a different browser (Chrome, Firefox, Edge)</li>
                            <li><strong>Settings:</strong> Enable WebGL in browser settings</li>
                            <li><strong>Antivirus:</strong> Check if security software is blocking WebGL</li>
                        </ul>
                    </div>
                    
                    <div class="alternatives">
                        <h4>Alternative Options:</h4>
                        <button class="btn btn-primary" onclick="proteinStructureViewer.downloadPDBFile('${pdbId}', '${proteinName}')">
                            📁 Download PDB File
                        </button>
                        <button class="btn btn-secondary" onclick="proteinStructureViewer.showPDBInfo('${pdbId}', '${proteinName}')">
                            ℹ️ Show Structure Info
                        </button>
                        <button class="btn btn-secondary" onclick="proteinStructureViewer.openRCSBPage('${pdbId}')">
                            🌐 View on RCSB PDB
                        </button>
                    </div>
                    
                    <div class="dialog-footer">
                        <button class="btn btn-secondary" onclick="this.closest('dialog').close()">Close</button>
                    </div>
                </div>
            </div>
        `;

    // Add styles for the dialog
    if (!document.getElementById('webgl-error-styles')) {
      const styles = document.createElement('style');
      styles.id = 'webgl-error-styles';
      styles.textContent = `
                .webgl-error-dialog {
                    max-width: 600px;
                    border: none;
                    border-radius: 8px;
                    box-shadow: 0 4px 20px rgba(0,0,0,0.15);
                    padding: 0;
                }
                .webgl-error-dialog .dialog-header {
                    background: linear-gradient(135deg, #ff6b6b 0%, #ee5a24 100%);
                    color: white;
                    padding: 15px 20px;
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    border-radius: 8px 8px 0 0;
                }
                .webgl-error-dialog .dialog-body {
                    padding: 20px;
                }
                .webgl-error-dialog .error-message {
                    background: #fff3cd;
                    border: 1px solid #ffeaa7;
                    border-radius: 4px;
                    padding: 15px;
                    margin-bottom: 20px;
                }
                .webgl-error-dialog .webgl-info, 
                .webgl-error-dialog .solutions, 
                .webgl-error-dialog .alternatives {
                    margin-bottom: 20px;
                }
                .webgl-error-dialog h4 {
                    margin-top: 0;
                    margin-bottom: 10px;
                    color: #333;
                }
                .webgl-error-dialog ul {
                    margin: 0;
                    padding-left: 20px;
                }
                .webgl-error-dialog li {
                    margin-bottom: 5px;
                }
                .webgl-error-dialog .alternatives {
                    text-align: center;
                }
                .webgl-error-dialog .btn {
                    margin: 5px;
                    padding: 8px 16px;
                    border: none;
                    border-radius: 4px;
                    cursor: pointer;
                    text-decoration: none;
                    display: inline-block;
                }
                .webgl-error-dialog .btn-primary {
                    background: #0984e3;
                    color: white;
                }
                .webgl-error-dialog .btn-secondary {
                    background: #636e72;
                    color: white;
                }
                .webgl-error-dialog .btn:hover {
                    opacity: 0.9;
                }
                .webgl-error-dialog .dialog-footer {
                    text-align: right;
                    border-top: 1px solid #eee;
                    padding-top: 15px;
                }
            `;
      document.head.appendChild(styles);
    }

    document.body.appendChild(dialog);
    dialog.showModal();
  }

  /**
   * Download PDB file as fallback option
   */
  downloadPDBFile(pdbId, proteinName) {
    const pdbUrl = `https://files.rcsb.org/download/${pdbId}.pdb`;
    const link = document.createElement('a');
    link.href = pdbUrl;
    link.download = `${pdbId}_${proteinName}.pdb`;
    link.target = '_blank';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    // Show success message
    this.showNotification(`Downloading PDB file for ${proteinName} (${pdbId})`, 'info');
  }

  /**
   * Show PDB structure information as fallback
   */
  async showPDBInfo(pdbId, proteinName) {
    try {
      // Try to get structure info from MCP server
      const structureInfo = await this.requestMCPTool('fetch_protein_structure', {
        pdbId: pdbId,
        infoOnly: true,
      });

      let infoContent = `
                <h3>Protein Structure Information</h3>
                <p><strong>Protein:</strong> ${proteinName}</p>
                <p><strong>PDB ID:</strong> ${pdbId}</p>
            `;

      if (structureInfo && structureInfo.success) {
        if (structureInfo.resolution) {
          infoContent += `<p><strong>Resolution:</strong> ${structureInfo.resolution} Å</p>`;
        }
        if (structureInfo.method) {
          infoContent += `<p><strong>Method:</strong> ${structureInfo.method}</p>`;
        }
        if (structureInfo.organism) {
          infoContent += `<p><strong>Organism:</strong> ${structureInfo.organism}</p>`;
        }
        if (structureInfo.description) {
          infoContent += `<p><strong>Description:</strong> ${structureInfo.description}</p>`;
        }
      } else {
        infoContent += `<p><em>Detailed structure information not available</em></p>`;
      }

      infoContent += `
                <p><strong>External Links:</strong></p>
                <ul>
                    <li><a href="https://www.rcsb.org/structure/${pdbId}" target="_blank">RCSB PDB Entry</a></li>
                    <li><a href="https://files.rcsb.org/download/${pdbId}.pdb" target="_blank">Download PDB File</a></li>
                    <li><a href="https://www.ebi.ac.uk/pdbe/entry/pdb/${pdbId}" target="_blank">PDBe Entry</a></li>
                </ul>
            `;

      this.showInfoDialog('Protein Structure Information', infoContent);
    } catch (error) {
      console.error('Error getting PDB info:', error);
      this.showInfoDialog(
        'Protein Structure Information',
        `
                <h3>Protein Structure Information</h3>
                <p><strong>Protein:</strong> ${proteinName}</p>
                <p><strong>PDB ID:</strong> ${pdbId}</p>
                <p><em>Could not retrieve detailed information</em></p>
                <p><strong>External Links:</strong></p>
                <ul>
                    <li><a href="https://www.rcsb.org/structure/${pdbId}" target="_blank">RCSB PDB Entry</a></li>
                    <li><a href="https://files.rcsb.org/download/${pdbId}.pdb" target="_blank">Download PDB File</a></li>
                </ul>
            `
      );
    }
  }

  /**
   * Open RCSB PDB page for the structure
   */
  openRCSBPage(pdbId) {
    const url = `https://www.rcsb.org/structure/${pdbId}`;
    window.open(url, '_blank');
  }

  /**
   * Show information dialog
   */
  showInfoDialog(title, content) {
    const dialog = document.createElement('dialog');
    dialog.className = 'info-dialog';
    dialog.innerHTML = `
            <div class="dialog-content">
                <div class="dialog-header">
                    <h3>${title}</h3>
                    <button class="close-btn" onclick="this.closest('dialog').close()">×</button>
                </div>
                <div class="dialog-body">
                    ${content}
                </div>
                <div class="dialog-footer">
                    <button class="btn btn-secondary" onclick="this.closest('dialog').close()">Close</button>
                </div>
            </div>
        `;

    document.body.appendChild(dialog);
    dialog.showModal();

    // Auto-close after user closes
    dialog.addEventListener('close', () => {
      document.body.removeChild(dialog);
    });
  }

  /**
   * Show notification message
   */
  showNotification(message, type = 'info') {
    // Try to use existing notification system
    if (window.genomeBrowser && window.genomeBrowser.showNotification) {
      window.genomeBrowser.showNotification(message, type);
    } else if (window.app && window.app.showNotification) {
      window.app.showNotification(message, type);
    } else {
      // Fallback to alert
      alert(message);
    }
  }

  getViewerHTML() {
    return `
      <!doctype html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="stylesheet" href="css/protein-viewer.css">
      </head>
      <body>
        <header class="model-header">
          <h1 id="structure-name"></h1>
          <span id="structure-id" class="structure-id"></span>
          <span id="structure-summary" class="structure-summary"></span>
        </header>
        <fieldset class="viewer-controls" id="viewer-controls" disabled>
          <div class="camera-controls" role="group" aria-label="Camera controls" data-i18n-copy-attrs="aria-label">
            <button id="zoom-out" type="button" aria-label="Zoom out" title="Zoom out (−)" data-i18n-copy-attrs="aria-label title">−</button>
            <output id="zoom-level" aria-live="off" title="Magnification relative to the fitted view" data-i18n-copy-attrs="title">100%</output>
            <button id="zoom-in" type="button" aria-label="Zoom in" title="Zoom in (+)" data-i18n-copy-attrs="aria-label title">+</button>
            <button id="fit-model" type="button" title="Fit structure (0)" data-i18n-copy data-i18n-copy-attrs="title">Fit structure</button>
            <button id="fit-ligand" type="button" data-i18n-copy>Focus ligand</button>
          </div>
          <label class="select-control"><span data-i18n-copy>Representation</span>
            <select id="representation">
              <option value="cartoon" data-i18n-copy>Cartoon</option>
              <option value="ribbon" data-i18n-copy>Ribbon</option>
              <option value="surface" data-i18n-copy>Surface</option>
              <option value="licorice" data-i18n-copy>Stick</option>
              <option value="ball+stick" data-i18n-copy>Ball and stick</option>
              <option value="spacefill" data-i18n-copy>Space Fill</option>
              <option value="backbone" data-i18n-copy>Backbone</option>
            </select>
          </label>
          <label class="select-control"><span data-i18n-copy>Color by</span>
            <select id="color-scheme">
              <option value="chainid" data-i18n-copy>Chain</option>
              <option value="sstruc" data-i18n-copy>Secondary Structure</option>
              <option value="element" data-i18n-copy>Element</option>
              <option value="residueindex" data-i18n-copy>Residue order</option>
              <option value="bfactor" data-i18n-copy>B-factor / pLDDT</option>
            </select>
          </label>
          <div class="model-options">
            <label><input id="show-ligands" type="checkbox"><span data-i18n-copy>Ligands</span></label>
            <label><input id="show-waters" type="checkbox"><span data-i18n-copy>Waters</span></label>
            <label><input id="auto-rotate" type="checkbox"><span data-i18n-copy>Auto Rotate</span></label>
          </div>
          <button id="save-image" type="button" data-i18n-copy>Save PNG</button>
        </fieldset>
        <main class="viewer-surface">
          <div id="viewport" role="region" aria-label="3D Structure Viewer" aria-describedby="viewer-help" data-i18n-copy-attrs="aria-label" tabindex="0"></div>
          <p id="viewer-status" class="viewer-status" role="status" data-i18n-copy>Loading 3D viewer…</p>
        </main>
        <footer id="viewer-help" data-i18n-copy>Drag to rotate. Right-drag to pan. Scroll or pinch to zoom. With the view focused, use +, − or 0.</footer>
      </body>
      </html>
    `;
  }

  /**
   * Apply theme style to all open protein structure viewer windows
   */
  applyThemeToAllWindows(styleName, preset) {
    console.log(`Applying theme ${styleName} to all structure windows`);
    for (const [windowId, viewerWindow] of this.structureWindows.entries()) {
      if (viewerWindow && !viewerWindow.closed) {
        this.applyThemeToWindow(viewerWindow, styleName, preset);
      } else {
        this.structureWindows.delete(windowId);
      }
    }
  }

  /**
   * Apply theme style to a single protein structure viewer window
   */
  applyThemeToWindow(viewerWindow, styleName, preset) {
    try {
      const doc = viewerWindow.document;
      if (!doc) return;

      // Remove any previous style class from body
      doc.body.classList.remove(
        'style-default',
        'style-professional',
        'style-minimal',
        'style-pastel',
        'style-amy',
        'style-red',
        'style-elegant',
        'style-midnight'
      );
      doc.body.classList.add(`style-${styleName}`);

      // Set data attribute for CSS selectors
      doc.documentElement.setAttribute('data-ui-style', styleName);

      // Apply style variables
      const root = doc.documentElement;
      Object.entries(preset.variables).forEach(([key, value]) => {
        root.style.setProperty(key, value);
      });

      viewerWindow.updateProteinViewerBackground?.();
    } catch (error) {
      console.error('Error applying theme style to viewer window:', error);
    }
  }

  /**
   * Initialize NGL viewer in the protein window
   */
  async initializeNGLViewer(viewerWindow, pdbData, pdbId, options = {}) {
    const doc = viewerWindow.document;
    const get = id => doc.getElementById(id);
    const viewport = get('viewport');
    const NGL = viewerWindow.NGL;
    const settings = this.normalizeViewerOptions(options);
    if (!pdbData?.trim()) throw new Error('No structure data was received.');

    this.setViewerStatus(doc, 'Loading protein structure…');
    const backgroundColor = () => viewerWindow.getComputedStyle(doc.body).backgroundColor;
    const stage = new NGL.Stage(viewport, { backgroundColor: backgroundColor() });
    if (!stage.viewerControls) throw new Error('WebGL could not be initialized.');

    const resize = new viewerWindow.ResizeObserver(() => stage.handleResize());
    resize.observe(viewport);
    const dispose = () => {
      resize.disconnect();
      delete viewerWindow.updateProteinViewerBackground;
      stage.dispose();
    };
    viewerWindow.addEventListener('pagehide', dispose, { once: true });
    viewerWindow.updateProteinViewerBackground = () => stage.setParameters({ backgroundColor: backgroundColor() });

    try {
      // Construct the Blob in NGL's window, where its loader performs the type check.
      const blob = new viewerWindow.Blob([pdbData], { type: 'text/plain' });
      const component = await stage.loadFile(blob, { ext: 'pdb', name: pdbId, defaultRepresentation: false });
      if (viewerWindow.closed) return;
      if (!component.structure.atomCount) throw new Error('The structure contains no atoms.');

      const structure = component.structure;
      const ligandSelection = 'hetero and not water';
      const hasAtoms = selection => structure.getAtomSet(new NGL.Selection(selection)).getSize() > 0;
      const hasPolymer = hasAtoms('polymer');
      const hasLigands = hasPolymer && hasAtoms(ligandSelection);
      const hasWaters = hasAtoms('water');
      const containsOnlyWater = !hasPolymer && hasWaters && !hasAtoms('not water');
      const mainSelection = hasPolymer ? 'polymer' : containsOnlyWater ? 'all' : 'not water';
      const representation = get('representation');
      const color = get('color-scheme');
      const ligands = get('show-ligands');
      const waters = get('show-waters');
      const focusLigand = get('fit-ligand');
      representation.value =
        !hasPolymer && ['cartoon', 'ribbon', 'backbone'].includes(settings.representation)
          ? 'ball+stick'
          : settings.representation;
      color.value = settings.colorScheme;
      ligands.disabled = !hasLigands;
      ligands.checked = hasLigands && settings.showLigands;
      waters.disabled = !hasWaters || mainSelection === 'all';
      waters.checked = !waters.disabled && settings.showWaters;
      focusLigand.disabled = !hasLigands;

      let model;
      let ligandLayer;
      let waterLayer;
      const updateModel = () => {
        if (model) component.removeRepresentation(model);
        model = component.addRepresentation(representation.value, { colorScheme: color.value, sele: mainSelection });
      };
      updateModel();
      representation.addEventListener('change', updateModel);
      color.addEventListener('change', () => model.setParameters({ colorScheme: color.value }));
      const updateLigands = () => {
        if (ligands.checked && !ligandLayer) {
          ligandLayer = component.addRepresentation('ball+stick', { colorScheme: 'element', sele: ligandSelection });
        }
        ligandLayer?.setVisibility(ligands.checked);
      };
      const updateWaters = () => {
        if (waters.checked && !waterLayer) {
          waterLayer = component.addRepresentation('ball+stick', { colorScheme: 'element', sele: 'water' });
        }
        waterLayer?.setVisibility(waters.checked);
      };
      updateLigands();
      updateWaters();
      ligands.addEventListener('change', updateLigands);
      waters.addEventListener('change', updateWaters);

      const visibleSelection = () =>
        [
          mainSelection,
          ...(ligands.checked ? [`(${ligandSelection})`] : []),
          ...(waters.checked ? ['water'] : []),
        ].join(' or ');
      const camera = stage.viewerControls;
      let fittedDistance;
      const zoomLevel = get('zoom-level');
      const updateZoom = () => {
        if (!fittedDistance) return;
        zoomLevel.value = `${Math.round((100 * fittedDistance) / camera.getCameraDistance())}%`;
      };
      const fit = selection => {
        component.autoView(selection, 0);
        fittedDistance = camera.getCameraDistance();
        updateZoom();
      };
      const zoom = factor => {
        const distance = camera.getCameraDistance() / factor;
        camera.distance(Math.max(fittedDistance / 8, Math.min(fittedDistance * 4, distance)));
      };
      camera.signals.changed.add(updateZoom);
      get('zoom-in').addEventListener('click', () => zoom(1.25));
      get('zoom-out').addEventListener('click', () => zoom(1 / 1.25));
      get('fit-model').addEventListener('click', () => fit(visibleSelection()));
      focusLigand.addEventListener('click', () => {
        ligands.checked = true;
        updateLigands();
        fit(ligandSelection);
      });

      // Chromium reports trackpad pinch as Ctrl+wheel. Consume it along with
      // wheel scrolling here before NGL's document-level handlers see it.
      viewport.addEventListener(
        'wheel',
        event => {
          if (!event.deltaY) return;
          event.preventDefault();
          event.stopPropagation();
          const unit = [1, 16, viewport.clientHeight][event.deltaMode] || 1;
          const pixels = Math.max(-200, Math.min(200, event.deltaY * unit));
          zoom(Math.exp(-pixels / 300));
        },
        { passive: false }
      );
      viewport.addEventListener('pointerdown', () => viewport.focus({ preventScroll: true }));
      viewport.addEventListener('keydown', event => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.key === '+' || event.key === '=') zoom(1.25);
        else if (event.key === '-' || event.key === '−') zoom(1 / 1.25);
        else if (event.key === '0') fit(visibleSelection());
        else return;
        event.preventDefault();
      });
      get('auto-rotate').addEventListener('change', event => stage.setSpin(event.target.checked));

      const save = get('save-image');
      save.addEventListener('click', async () => {
        save.disabled = true;
        try {
          const image = await stage.makeImage({ factor: 2, antialias: true });
          if (viewerWindow.closed) return;
          NGL.download(image, `${String(pdbId).replace(/[^\w.-]/g, '_')}.png`);
          this.setViewerStatus(doc, '');
        } catch (error) {
          this.setViewerStatus(doc, 'Could not save PNG: {{error}}', { error: error?.message ?? String(error) });
        } finally {
          save.disabled = false;
        }
      });

      const summary = get('structure-summary');
      const chainNames = new Set();
      structure.eachChain(chain => chainNames.add(chain.chainname));
      const counts = {
        chains: chainNames.size,
        residues: structure.residueStore.count,
        atoms: structure.atomCount,
      };
      const summaryText = 'Chains {{chains}} · Residues {{residues}} · Atoms {{atoms}}';
      summary.textContent = summaryText.replace(/\{\{(\w+)\}\}/g, (_, name) => counts[name]);
      window.i18nManager?.bindMessage(summary, summaryText, counts);
      fit(settings.centerOnLigand && ligands.checked ? ligandSelection : visibleSelection());
      get('viewer-controls').disabled = false;
      this.setViewerStatus(doc, '');
    } catch (error) {
      if (!viewerWindow.closed) {
        viewerWindow.removeEventListener('pagehide', dispose);
        dispose();
      }
      throw error;
    }
  }

  /**
   * Setup listeners for MCP server messages
   */
  setupMCPListeners() {
    // This will be called by the main MCP client when relevant messages arrive
    if (window.mcpServerManager) {
      window.mcpServerManager.addMessageHandler('protein-structure', data => {
        this.handleMCPMessage(data);
      });
    }
  }

  /**
   * Handle messages from MCP server
   */
  handleMCPMessage(data) {
    if (data.type === 'open_protein_viewer') {
      this.openStructureViewer(data.pdbData, data.proteinName, data.pdbId);
    }
  }

  /**
   * Request MCP tool execution
   */
  async requestMCPTool(toolName, parameters) {
    // Try multiple ways to access the MCP server manager
    let mcpManager = null;
    let chatManager = null;

    if (window.chatManager) {
      chatManager = window.chatManager;
      if (chatManager.mcpServerManager) {
        mcpManager = chatManager.mcpServerManager;
      }
    } else if (window.genomeBrowser && window.genomeBrowser.chatManager) {
      chatManager = window.genomeBrowser.chatManager;
      if (chatManager.mcpServerManager) {
        mcpManager = chatManager.mcpServerManager;
      }
    } else if (window.mcpServerManager) {
      mcpManager = window.mcpServerManager;
    }

    // If we have an MCP manager but no connections, try to connect to the built-in server (only if auto-activation is allowed)
    if (mcpManager && mcpManager.getConnectedServersCount() === 0) {
      // Check if auto-activation is allowed
      const defaultSettings = { allowAutoActivation: false };
      const mcpSettings = mcpManager.configManager
        ? mcpManager.configManager.get('mcpSettings', defaultSettings)
        : defaultSettings;

      if (mcpSettings.allowAutoActivation) {
        console.log('No MCP servers connected, attempting to connect to built-in server...');
        try {
          await mcpManager.connectToServer('genome-studio');
          // Wait a moment for the connection to establish
          await new Promise(resolve => setTimeout(resolve, 1000));
        } catch (error) {
          console.warn('Failed to connect to built-in MCP server:', error.message);
        }
      } else {
        console.log('MCP auto-activation is disabled, skipping automatic connection');
      }
    }

    // Try MCPServerManager.executeToolOnServer first
    if (mcpManager && mcpManager.executeToolOnServer) {
      try {
        // Find which server has this tool
        const allTools = mcpManager.getAllAvailableTools();
        const tool = allTools.find(t => t.name === toolName);

        if (tool) {
          console.log(`Executing tool ${toolName} on server: ${tool.serverName}`);
          return await mcpManager.executeToolOnServer(tool.serverId, toolName, parameters);
        } else {
          console.warn(`Tool ${toolName} not found in any connected MCP server`);
        }
      } catch (error) {
        console.warn('MCP server manager failed, trying ChatManager fallback:', error.message);
      }
    }

    // Try ChatManager.executeToolByName as fallback
    if (chatManager && chatManager.executeToolByName) {
      try {
        return await chatManager.executeToolByName(toolName, parameters);
      } catch (error) {
        console.warn('ChatManager executeToolByName failed:', error.message);
      }
    }

    throw new Error(
      'MCP Server not connected or not available. Please ensure the MCP server is running and connected.'
    );
  }

  /**
   * ALPHAFOLD INTEGRATION METHODS
   */

  /**
   * Show AlphaFold search dialog
   */
  showAlphaFoldSearchDialog() {
    // Remove any existing dialog first
    const existingDialog = document.querySelector('.alphafold-search-dialog');
    if (existingDialog) {
      existingDialog.remove();
    }

    const dialog = this.createAlphaFoldSearchDialog();
    document.body.appendChild(dialog);
    dialog.showModal();

    // Focus and clear the input field
    setTimeout(() => {
      const inputField = document.getElementById('alphafold-gene-input');
      if (inputField) {
        inputField.value = '';
        inputField.focus();
        console.log('AlphaFold input field reset and focused');
      }
    }, 100);
  }

  /**
   * Create AlphaFold search dialog
   */
  createAlphaFoldSearchDialog() {
    const dialog = document.createElement('dialog');
    dialog.className = 'alphafold-search-dialog';
    dialog.innerHTML = `
            <div class="dialog-content">
                <div class="dialog-header draggable-header" data-dialog-id="alphafold-search">
                    <h3>Search AlphaFold Database</h3>
                    <button class="close-btn" onclick="this.closest('dialog').close()">×</button>
                </div>
                <div class="dialog-body">
                    <div class="input-group">
                        <label for="alphafold-gene-input">Gene Name:</label>
                        <input type="text" id="alphafold-gene-input" placeholder="Enter gene name (e.g., TP53, BRCA1)">
                    </div>
                    <div class="input-group">
                        <label for="alphafold-organism-input">Organism:</label>
                        <select id="alphafold-organism-input">
                            <option value="Homo sapiens">Human (Homo sapiens)</option>
                            <option value="Mus musculus">Mouse (Mus musculus)</option>
                            <option value="Escherichia coli">E. coli</option>
                        </select>
                    </div>
                    <div class="button-group">
                        <button class="btn btn-primary" onclick="proteinStructureViewer.searchAlphaFold()">
                            Search AlphaFold
                        </button>
                        <button class="btn btn-secondary" onclick="this.closest('dialog').close()">
                            Cancel
                        </button>
                    </div>
                    <div id="alphafold-search-results" class="search-results"></div>
                </div>
            </div>
        `;

    // Add AlphaFold dialog styles if not already added
    if (!document.getElementById('alphafold-dialog-styles')) {
      const style = document.createElement('style');
      style.id = 'alphafold-dialog-styles';
      style.textContent = `
                /* AlphaFold-specific styles */
                .alphafold-search-dialog {
                    border: none;
                    border-radius: 12px;
                    box-shadow: 0 6px 30px rgba(0,0,0,0.3);
                    max-width: 600px;
                    width: 95%;
                    max-height: 85vh;
                    overflow-y: auto;
                }

                .alphafold-search-dialog .dialog-content {
                    padding: 0;
                }

                .alphafold-search-dialog .dialog-header {
                    background: linear-gradient(135deg, #4CAF50 0%, #45a049 100%);
                    color: white;
                    padding: 20px;
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    cursor: move;
                    user-select: none;
                }

                .alphafold-search-dialog .dialog-header h3 {
                    margin: 0;
                    font-size: 1.3em;
                }

                .alphafold-search-dialog .close-btn {
                    background: none;
                    border: none;
                    color: white;
                    font-size: 1.5em;
                    cursor: pointer;
                    padding: 0;
                    width: 30px;
                    height: 30px;
                    border-radius: 50%;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                }

                .alphafold-search-dialog .close-btn:hover {
                    background: rgba(255,255,255,0.2);
                }

                .alphafold-search-dialog .dialog-body {
                    padding: 25px;
                }

                .alphafold-search-dialog .input-group {
                    margin-bottom: 20px;
                }

                .alphafold-search-dialog .input-group label {
                    display: block;
                    margin-bottom: 8px;
                    font-weight: 600;
                    color: #333;
                }

                .alphafold-search-dialog .input-group input,
                .alphafold-search-dialog .input-group select {
                    width: 100%;
                    padding: 12px 15px;
                    border: 2px solid #ddd;
                    border-radius: 6px;
                    font-size: 14px;
                    transition: border-color 0.3s ease;
                }

                .alphafold-search-dialog .input-group input:focus,
                .alphafold-search-dialog .input-group select:focus {
                    outline: none;
                    border-color: #4CAF50;
                    box-shadow: 0 0 0 3px rgba(76, 175, 80, 0.1);
                }

                .alphafold-search-dialog .button-group {
                    display: flex;
                    gap: 15px;
                    margin-top: 25px;
                }

                .alphafold-search-dialog .btn {
                    padding: 12px 25px;
                    border: none;
                    border-radius: 6px;
                    cursor: pointer;
                    font-size: 14px;
                    font-weight: 500;
                    transition: all 0.3s ease;
                }

                .alphafold-search-dialog .btn-primary {
                    background: #4CAF50;
                    color: white;
                }

                .alphafold-search-dialog .btn-primary:hover {
                    background: #45a049;
                    transform: translateY(-1px);
                }

                .alphafold-search-dialog .btn-secondary {
                    background: #6c757d;
                    color: white;
                }

                .alphafold-search-dialog .btn-secondary:hover {
                    background: #5a6268;
                    transform: translateY(-1px);
                }

                .alphafold-result-item {
                    background: #f8f9fa;
                    border: 1px solid #dee2e6;
                    border-radius: 8px;
                    padding: 15px;
                    margin-bottom: 10px;
                    cursor: pointer;
                    transition: all 0.3s ease;
                }

                .alphafold-result-item:hover {
                    background: #e9ecef;
                    border-color: #4CAF50;
                    box-shadow: 0 2px 8px rgba(76, 175, 80, 0.2);
                    transform: translateY(-1px);
                }

                .alphafold-result-title {
                    font-weight: 600;
                    font-size: 1.1em;
                    color: #333;
                    margin-bottom: 5px;
                }

                .alphafold-result-details {
                    font-size: 0.9em;
                    color: #666;
                    line-height: 1.4;
                }

                .search-results {
                    margin-top: 20px;
                }

                .search-results .loading {
                    text-align: center;
                    padding: 20px;
                    color: #666;
                    font-style: italic;
                }

                .search-results .no-results {
                    text-align: center;
                    padding: 20px;
                    color: #999;
                    font-style: italic;
                }

                .search-results .error {
                    background: #f8d7da;
                    color: #721c24;
                    padding: 15px;
                    border-radius: 6px;
                    border: 1px solid #f5c6cb;
                }
            `;
      document.head.appendChild(style);
    }

    // Add draggable functionality
    this.makeDraggable(dialog);

    return dialog;
  }

  /**
   * Search AlphaFold database
   */
  async searchAlphaFold() {
    const geneName = document.getElementById('alphafold-gene-input').value.trim();
    const organism = document.getElementById('alphafold-organism-input').value;
    const resultsDiv = document.getElementById('alphafold-search-results');

    if (!geneName) {
      alert('Please enter a gene name');
      return;
    }

    resultsDiv.innerHTML = '<div class="loading">Searching AlphaFold database...</div>';

    try {
      console.log('Searching AlphaFold for:', geneName, 'in', organism);

      // Check if MCP server is connected first
      const chatManager = window.app?.chatManager;
      if (chatManager && chatManager.mcpServerManager) {
        const connectedCount = chatManager.mcpServerManager.getConnectedServersCount();
        console.log(`MCP servers connected: ${connectedCount}`);

        if (connectedCount === 0) {
          console.log('No MCP servers connected, attempting to connect...');
          try {
            await chatManager.mcpServerManager.connectToServer('genome-studio');
            console.log('Successfully connected to MCP server');
          } catch (connectError) {
            console.warn('Failed to auto-connect to MCP server:', connectError);
            resultsDiv.innerHTML =
              '<div class="error">MCP server not connected. Please connect to MCP server first.</div>';
            return;
          }
        }
      }

      const results = await this.requestMCPTool('search_alphafold_structures', {
        geneName: geneName,
        organism: organism,
        maxResults: 10,
      });

      console.log('AlphaFold search result:', results);

      this.displayAlphaFoldResults(resultsDiv, results.results || []);
    } catch (error) {
      console.error('AlphaFold search error:', error);
      resultsDiv.innerHTML = `<div class="error">Error: ${error.message}</div>`;
    }
  }

  /**
   * Display AlphaFold search results
   */
  displayAlphaFoldResults(resultsDiv, results) {
    if (!results || results.length === 0) {
      resultsDiv.innerHTML = '<div class="no-results">No AlphaFold structures found.</div>';
      return;
    }

    let html = `<h4>Found ${results.length} AlphaFold structure(s):</h4>`;

    for (const result of results) {
      const uniprotId = result.uniprotId;
      const geneName = result.geneName || 'Unknown';
      const proteinName = result.proteinName || 'Unknown protein';
      const organism = result.organism || 'Unknown organism';

      html += `
                <div class="alphafold-result-item" onclick="proteinStructureViewer.loadAlphaFoldStructure('${uniprotId}', '${geneName}')">
                    <div class="alphafold-result-title">
                        ${geneName} (${uniprotId})
                    </div>
                    <div class="alphafold-result-details">
                        <strong>Protein:</strong> ${proteinName}<br>
                        <strong>Organism:</strong> ${organism}
                    </div>
                </div>
            `;
    }

    resultsDiv.innerHTML = html;
  }

  /**
   * Load AlphaFold structure
   */
  async loadAlphaFoldStructure(uniprotId, geneName) {
    try {
      console.log('Loading AlphaFold structure:', uniprotId, geneName);

      const result = await this.requestMCPTool('fetch_alphafold_structure', {
        uniprotId: uniprotId,
        geneName: geneName,
        format: 'pdb',
      });

      // Close search dialog
      const searchDialog = document.querySelector('.alphafold-search-dialog');
      if (searchDialog) {
        searchDialog.close();
      }

      // Open structure viewer
      this.openStructureViewer(result.structureData, `${geneName} (AlphaFold)`, uniprotId);
    } catch (error) {
      console.error('Error loading AlphaFold structure:', error);
      alert(`Failed to load AlphaFold structure: ${error.message}`);
    }
  }

  /**
   * Make a dialog draggable by its header
   */
  makeDraggable(dialog) {
    const header = dialog.querySelector('.draggable-header');
    if (!header) return;

    let isDragging = false;
    const dragOffset = { x: 0, y: 0 };

    const startDrag = e => {
      // Only start drag if clicked on header (not on close button)
      if (e.target.classList.contains('close-btn')) return;

      isDragging = true;
      dialog.classList.add('dragging');

      const rect = dialog.getBoundingClientRect();
      dragOffset.x = e.clientX - rect.left;
      dragOffset.y = e.clientY - rect.top;

      // Prevent text selection during drag
      e.preventDefault();

      document.addEventListener('mousemove', doDrag);
      document.addEventListener('mouseup', stopDrag);
    };

    const doDrag = e => {
      if (!isDragging) return;

      const x = e.clientX - dragOffset.x;
      const y = e.clientY - dragOffset.y;

      // Keep dialog within viewport bounds
      const maxX = window.innerWidth - dialog.offsetWidth;
      const maxY = window.innerHeight - dialog.offsetHeight;

      const constrainedX = Math.max(0, Math.min(x, maxX));
      const constrainedY = Math.max(0, Math.min(y, maxY));

      dialog.style.left = constrainedX + 'px';
      dialog.style.top = constrainedY + 'px';
      dialog.style.margin = '0';
    };

    const stopDrag = () => {
      if (!isDragging) return;

      isDragging = false;
      dialog.classList.remove('dragging');

      document.removeEventListener('mousemove', doDrag);
      document.removeEventListener('mouseup', stopDrag);
    };

    // Touch support for mobile devices
    const startTouch = e => {
      if (e.target.classList.contains('close-btn')) return;

      isDragging = true;
      dialog.classList.add('dragging');

      const touch = e.touches[0];
      const rect = dialog.getBoundingClientRect();
      dragOffset.x = touch.clientX - rect.left;
      dragOffset.y = touch.clientY - rect.top;

      e.preventDefault();

      document.addEventListener('touchmove', doTouchDrag);
      document.addEventListener('touchend', stopTouchDrag);
    };

    const doTouchDrag = e => {
      if (!isDragging) return;

      const touch = e.touches[0];
      const x = touch.clientX - dragOffset.x;
      const y = touch.clientY - dragOffset.y;

      const maxX = window.innerWidth - dialog.offsetWidth;
      const maxY = window.innerHeight - dialog.offsetHeight;

      const constrainedX = Math.max(0, Math.min(x, maxX));
      const constrainedY = Math.max(0, Math.min(y, maxY));

      dialog.style.left = constrainedX + 'px';
      dialog.style.top = constrainedY + 'px';
      dialog.style.margin = '0';
    };

    const stopTouchDrag = () => {
      if (!isDragging) return;

      isDragging = false;
      dialog.classList.remove('dragging');

      document.removeEventListener('touchmove', doTouchDrag);
      document.removeEventListener('touchend', stopTouchDrag);
    };

    // Add event listeners for mouse events
    header.addEventListener('mousedown', startDrag);

    // Add event listeners for touch events
    header.addEventListener('touchstart', startTouch);

    // Reset position when dialog is opened
    dialog.addEventListener('show', () => {
      dialog.style.left = '';
      dialog.style.top = '';
      dialog.style.margin = '';
    });

    console.log('✅ Dialog made draggable');
  }
}

// Initialize the protein structure viewer
const proteinStructureViewer = new ProteinStructureViewer();

// Make it globally available
window.proteinStructureViewer = proteinStructureViewer;

// Export for module systems
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ProteinStructureViewer;
}
