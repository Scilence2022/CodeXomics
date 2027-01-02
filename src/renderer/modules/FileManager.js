// @ts-check
/**
 * FileManager - Handles all file operations including loading, parsing, and file type management
 */
const fileManagerGenomeFormats =
  typeof module !== 'undefined' && module.exports
    ? require('../../shared/genome-file-formats')
    : globalThis.genomeFileFormats;

const fileManagerImportExtensions = {
  annotation: ['.gff', '.gff3', '.gtf', '.bed'],
  variant: ['.vcf'],
  reads: ['.sam', '.bam'],
  track: ['.wig', '.bw', '.bigwig', '.bedgraph', '.bdg'],
};

const bedGraphExtension = /\.(?:bedgraph|bdg)(?:\.gz)?$/i;

class FileManager {
  constructor(genomeBrowser) {
    this.genomeBrowser = genomeBrowser;
    this.currentFile = null;
    this.autoWorkingDirectory = null;
    this.isLoadingFile = false;
  }

  getPathModule() {
    if (typeof window !== 'undefined' && window.path) {
      return window.path;
    }
    return {
      dirname: filePath =>
        String(filePath || '')
          .replace(/\\/g, '/')
          .split('/')
          .slice(0, -1)
          .join('/') || '/',
      basename: filePath =>
        String(filePath || '')
          .replace(/\\/g, '/')
          .split('/')
          .filter(Boolean)
          .pop() || '',
    };
  }

  getInputExtension(info) {
    const extension = info.extension.toLowerCase();
    if (extension !== '.gz') return extension;
    return (
      info.name
        .slice(0, -3)
        .match(/\.[^.]+$/)?.[0]
        .toLowerCase() || '.gz'
    );
  }

  assertImportGroup(extension, group) {
    const extensions = fileManagerImportExtensions[group];
    if (!extensions?.includes(extension)) {
      throw new Error(`Expected a ${group} file (${extensions?.join(', ')})`);
    }
  }

  static isQuantitativeTrackFile(filePath) {
    const extension = filePath.toLowerCase().match(/\.[^.]+$/)?.[0];
    return fileManagerImportExtensions.track.includes(extension) || bedGraphExtension.test(filePath);
  }

  async setupRecentGenomes() {
    const panel = document.getElementById('welcomeRecents');
    if (!panel) return;
    const config = this.genomeBrowser.configManager;
    await config.waitForInit();
    const list = panel.querySelector('#recentGenomeList');
    const recent = config.get('app.recentFiles', []);
    if (!Array.isArray(recent)) return;
    const paths = [...new Set(recent.filter(fileManagerGenomeFormats.getGenomeFileFormat))].slice(0, 3);
    const path = this.getPathModule();
    list.replaceChildren();
    for (const filePath of paths) {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = filePath;
      const icon = document.createElement('i');
      icon.className = 'fas fa-file-lines';
      icon.setAttribute('aria-hidden', 'true');
      const name = document.createElement('span');
      name.textContent = path.basename(filePath);
      const folder = document.createElement('small');
      folder.textContent = path.basename(path.dirname(filePath));
      button.append(icon, name, folder);
      button.addEventListener('click', () => this.openRecentGenome(filePath));
      list.appendChild(button);
    }
    panel.hidden = !paths.length;
    panel.querySelector('#clearRecentGenomes').onclick = async () => {
      try {
        await config.updateRecentGenomes(null);
        list.replaceChildren();
        panel.hidden = true;
        document.getElementById('welcomeOpenGenomeBtn')?.focus();
      } catch (error) {
        this.genomeBrowser.updateStatus(error.message, 'error');
        this.genomeBrowser.showNotification?.(error.message, 'error');
      }
    };
  }

  async openRecentGenome(filePath) {
    try {
      // History is not a read grant. Reconfirm missing or expired access in the native picker.
      const result = await ipcRenderer.invoke('get-file-info', filePath);
      if (!result?.success || !result.info?.isFile) {
        return await this.openSpecificFileType('genome', { defaultPath: filePath });
      }
      if (!(await this.tryOpenInNewTab(filePath))) await this.loadFile(filePath, { expectedGenomeFormat: 'auto' });
    } catch (error) {
      this.genomeBrowser.updateStatus(error.message, 'error');
      this.genomeBrowser.showNotification?.(error.message, 'error');
    }
  }

  async openFile() {
    await this.openSpecificFileType('any');
  }

  getOpenDialogOptions(fileType, { multiple = true, defaultPath } = {}) {
    const filtersByType = {
      genome: [
        { name: 'Genome Sequence Files', extensions: ['fasta', 'fa', 'fas', 'fna', 'gb', 'gbk', 'gbff', 'genbank'] },
        { name: 'All Files', extensions: ['*'] },
      ],
      plasmid: [
        { name: 'Plasmid Files', extensions: ['gb', 'gbk', 'gbff', 'genbank', 'fasta', 'fa', 'fas', 'fna'] },
        { name: 'All Files', extensions: ['*'] },
      ],
      annotation: [
        { name: 'Annotation Files', extensions: ['gff', 'gff3', 'gtf', 'bed'] },
        { name: 'All Files', extensions: ['*'] },
      ],
      variant: [
        { name: 'Variant Files', extensions: ['vcf'] },
        { name: 'All Files', extensions: ['*'] },
      ],
      reads: [
        { name: 'Alignment Files', extensions: ['sam', 'bam'] },
        { name: 'All Files', extensions: ['*'] },
      ],
      tracks: [
        { name: 'Track Files', extensions: fileManagerImportExtensions.track.map(extension => extension.slice(1)) },
        { name: 'Gzip Files', extensions: ['gz'] },
        { name: 'All Files', extensions: ['*'] },
      ],
      operon: [
        { name: 'Operon Files', extensions: ['json', 'csv', 'tsv', 'txt', 'operon'] },
        { name: 'All Files', extensions: ['*'] },
      ],
      blast: [
        { name: 'BLAST Result Files', extensions: ['json'] },
        { name: 'All Files', extensions: ['*'] },
      ],
      any: [
        {
          name: 'All Supported Genome Files',
          extensions: [
            'fasta',
            'fa',
            'fas',
            'fna',
            'gb',
            'gbk',
            'gbff',
            'genbank',
            'gff',
            'gff3',
            'gtf',
            'bed',
            'vcf',
            'sam',
            'bam',
            ...fileManagerImportExtensions.track.map(extension => extension.slice(1)),
            'fastq',
            'fq',
            'json',
            'csv',
            'tsv',
            'txt',
            'operon',
          ],
        },
        { name: 'All Files', extensions: ['*'] },
      ],
    };
    const normalizedType = filtersByType[fileType] ? fileType : 'any';

    return {
      title:
        normalizedType === 'any'
          ? 'Open File'
          : `Open ${normalizedType.charAt(0).toUpperCase()}${normalizedType.slice(1)} File`,
      properties: normalizedType === 'tracks' && multiple ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: filtersByType[normalizedType],
      ...(defaultPath ? { defaultPath } : {}),
    };
  }

  async showOpenFileDialog(fileType, options) {
    const dialogOptions = this.getOpenDialogOptions(fileType, options);

    if (typeof window !== 'undefined' && window.electronAPI?.showOpenFileDialog) {
      return window.electronAPI.showOpenFileDialog(dialogOptions);
    }

    const rendererIpc = typeof window !== 'undefined' ? window.ipcRenderer : null;
    if (rendererIpc?.invoke) {
      return rendererIpc.invoke('show-open-file-dialog', dialogOptions);
    }

    throw new Error('File dialog is unavailable in this environment');
  }

  async openSpecificFileType(fileType, options = {}) {
    // Close the dropdown menu before opening file dialog
    this.genomeBrowser.uiManager?.closeFileDropdown();

    try {
      const result = await this.showOpenFileDialog(fileType, options);
      if (!result || result.canceled) {
        return;
      }

      if (result.success === false) {
        throw new Error(result.error || 'File selection failed');
      }

      const filePaths = Array.isArray(result.filePaths) ? result.filePaths : [];
      if (filePaths.length === 0) {
        return;
      }

      if (fileType === 'tracks' && filePaths.length > 1) {
        await this.loadMultipleWIGFiles(filePaths, options);
      } else if (fileType === 'operon') {
        await this.loadOperonFile(filePaths[0]);
      } else if (fileType === 'blast') {
        await this.loadBlastResultsFile(filePaths[0]);
      } else if (fileType === 'plasmid') {
        if (await this.tryOpenInNewTab(filePaths[0], { openPlasmidView: true })) return;
        await this.loadPlasmidFile(filePaths[0], options);
      } else if (
        (fileType === 'genome' || (fileType === 'any' && fileManagerGenomeFormats.getGenomeFileFormat(filePaths[0]))) &&
        (await this.tryOpenInNewTab(filePaths[0]))
      ) {
        return;
      } else {
        await this.loadFile(filePaths[0], options);
      }
    } catch (error) {
      console.error('Error selecting file:', error);
      const msg = `Failed to select file: ${error.message}`;
      this.genomeBrowser.updateStatus(msg, 'error');
      this.genomeBrowser.showNotification?.(msg, 'error');
    }
  }

  hasLoadedGenome() {
    if (this.currentFile || this.genomeBrowser?.loadedGenomePath) return true;
    const seq = this.genomeBrowser?.currentSequence;
    return Boolean(seq && typeof seq === 'object' && Object.keys(seq).length > 0);
  }

  async tryOpenInNewTab(filePath, tabOptions = {}) {
    if (!this.hasLoadedGenome()) return false;
    const hasOptions = tabOptions && Object.keys(tabOptions).length > 0;
    const createNewTab =
      typeof window !== 'undefined' && typeof window.electronAPI?.createNewMainWindow === 'function'
        ? window.electronAPI.createNewMainWindow
        : null;
    if (createNewTab) {
      const result = hasOptions ? await createNewTab(filePath, tabOptions) : await createNewTab(filePath);
      if (result?.success) return true;
      throw new Error(result?.error || 'Failed to open file in new tab');
    }
    const rendererIpc = typeof window !== 'undefined' ? window.ipcRenderer : null;
    if (rendererIpc && typeof rendererIpc.invoke === 'function') {
      const result = hasOptions
        ? await rendererIpc.invoke('createNewMainWindow', filePath, tabOptions)
        : await rendererIpc.invoke('createNewMainWindow', filePath);
      if (result?.success) return true;
      throw new Error(result?.error || 'Failed to open file in new tab');
    }
    return false;
  }

  async loadPlasmidFile(filePath, options = {}) {
    const result = await this.loadFile(filePath, { ...options, expectedGenomeFormat: 'auto' });
    if (result?.success && !result.reused) this.genomeBrowser.plasmidView?.openLoadedPlasmid();
    return result;
  }

  /**
   * Load Blast Results JSON file
   */
  async loadBlastResultsFile(filePath) {
    console.log('🔬 FileManager.loadBlastResultsFile() called with path:', filePath);
    this.genomeBrowser.showLoading(true);
    this.genomeBrowser.updateStatus('Loading Blast results...');

    try {
      // Read file content
      const fileContent = await ipcRenderer.invoke('read-file', filePath);
      if (!fileContent.success) {
        throw new Error(fileContent.error);
      }

      console.log('📄 Blast results file content loaded successfully');

      // Parse JSON data
      let blastResults;
      try {
        blastResults = JSON.parse(fileContent.data);
      } catch (parseError) {
        throw new Error('Failed to parse JSON: ' + parseError.message);
      }

      // Check if we have BlastManager available
      if (!this.genomeBrowser.blastManager) {
        throw new Error('BlastManager not available');
      }

      // Load the results into BlastManager
      this.genomeBrowser.blastManager.loadBlastResults(blastResults);
      this.genomeBrowser.activityLog?.file(filePath, 'success');
      this.genomeBrowser.updateStatus(`✅ Blast results loaded successfully: ${blastResults.hits.length} hits found`);
    } catch (error) {
      this.genomeBrowser.activityLog?.file(filePath, 'failed');
      console.error('❌ Error loading Blast results file:', error);
      const msg = `Failed to load Blast results: ${error.message}`;
      this.genomeBrowser.updateStatus(msg, 'error');
      this.genomeBrowser.showNotification?.(msg, 'error');
    } finally {
      this.genomeBrowser.showLoading(false);
    }
  }

  assertFileImportActive({ signal, requestDeadline }) {
    signal?.throwIfAborted();
    if (Number.isFinite(requestDeadline) && requestDeadline <= Date.now()) {
      const error = new Error('The request deadline elapsed before the file import committed');
      error.name = 'AbortError';
      throw error;
    }
  }

  async loadOperonFile(filePath, options = {}) {
    const { format = 'auto', reportErrors = true, signal } = options;
    if (this.isLoadingFile) {
      return { success: false, status: 'busy', error: 'Another file import is in progress', filePath };
    }
    this.isLoadingFile = true;
    const browser = this.genomeBrowser;
    const previous = {
      loadedOperons: browser.loadedOperons,
      mappedOperons: browser.mappedOperons,
      operonMappingChromosome: browser.operonMappingChromosome,
      currentFile: browser.currentFile,
    };
    console.log('🔬 FileManager.loadOperonFile() called with path:', filePath);
    this.genomeBrowser.showLoading(true);
    this.genomeBrowser.updateStatus('Loading operon file...');

    try {
      this.assertFileImportActive(options);
      // Get file info
      const fileInfo = await ipcRenderer.invoke('get-file-info', filePath);
      this.assertFileImportActive(options);
      if (!fileInfo.success) {
        throw new Error(fileInfo.error);
      }

      // Read file content
      const fileContent = await ipcRenderer.invoke('read-file', filePath);
      this.assertFileImportActive(options);
      if (!fileContent.success) {
        throw new Error(fileContent.error);
      }

      // Parse operon data based on file extension
      const extension = format === 'auto' ? fileInfo.info.extension.toLowerCase() : `.${format}`;
      console.log('📄 File extension:', extension);
      let operonData;

      switch (extension) {
        case '.json':
          operonData = this.parseOperonJSON(fileContent.data);
          break;
        case '.csv':
          operonData = this.parseOperonCSV(fileContent.data);
          break;
        case '.tsv':
          operonData = this.parseOperonTSV(fileContent.data);
          break;
        case '.txt':
        case '.operon':
          operonData = this.parseOperonTXT(fileContent.data);
          break;
        default:
          throw new Error(`Unsupported operon file format: ${extension}`);
      }

      // Store operon data in genome browser
      this.assertFileImportActive(options);
      this.genomeBrowser.loadedOperons = operonData;

      // Clear operon mapping cache to force re-mapping with new operons
      this.genomeBrowser.mappedOperons = null;
      this.genomeBrowser.operonMappingChromosome = null;
      console.log('🗑️ Cleared operon mapping cache');

      this.genomeBrowser.currentFile = {
        path: filePath,
        info: fileInfo.info,
        type: 'operon',
        data: operonData,
      };

      // Update UI (consistent with other file loaders: report normal completion in the status bar)
      this.genomeBrowser.updateStatus(`Loaded ${operonData.length} operons from ${fileInfo.info.name}`, {
        highlight: true,
        color: '#10b981',
        duration: 4000,
      });

      // Refresh genome view to show operons
      const currentChr = this.genomeBrowser.currentChromosome;
      if (currentChr && this.genomeBrowser.currentSequence && this.genomeBrowser.currentSequence[currentChr]) {
        // If genome is loaded, refresh the view to show operons
        const sequence = this.genomeBrowser.currentSequence[currentChr];

        // Validate sequence is a string (defensive programming)
        if (typeof sequence !== 'string') {
          console.warn('⚠️ Sequence is not a string type:', typeof sequence);
          this.genomeBrowser.showNotification('Warning: Loaded operons, but sequence data type is invalid', 'warning');
          this.updateOperonPanel();
        } else {
          this.genomeBrowser.displayGenomeView(currentChr, sequence);
        }
      } else {
        // If no genome is loaded, just update the operon panel
        console.log('📋 No genome loaded - operons will be shown when genome is loaded');
        this.updateOperonPanel();
      }
      this.genomeBrowser.activityLog?.file(filePath, 'success');
      return { success: true, status: 'loaded', filePath, count: operonData.length };
    } catch (error) {
      Object.assign(browser, previous);
      const message = error?.message || String(error);
      if (signal?.aborted || error?.name === 'AbortError') {
        this.genomeBrowser.updateStatus('Operon import cancelled');
        this.genomeBrowser.activityLog?.file(filePath, 'cancelled');
        return { success: false, status: 'cancelled', error: message, filePath };
      }
      console.error('Error loading operon file:', error);
      this.genomeBrowser.updateStatus('Error loading operon file');
      if (reportErrors) this.genomeBrowser.showNotification(`Error loading operon file: ${message}`, 'error');
      this.genomeBrowser.activityLog?.file(filePath, 'failed');
      return { success: false, status: 'failed', error: message, filePath };
    } finally {
      this.isLoadingFile = false;
      this.genomeBrowser.showLoading(false);
    }
  }

  parseOperonJSON(content) {
    try {
      const data = JSON.parse(content);

      // Handle different JSON formats
      if (Array.isArray(data)) {
        return data.map(operon => this.normalizeOperonData(operon));
      } else if (data.operons && Array.isArray(data.operons)) {
        return data.operons.map(operon => this.normalizeOperonData(operon));
      } else if (data.operon && Array.isArray(data.operon)) {
        return data.operon.map(operon => this.normalizeOperonData(operon));
      } else {
        throw new Error('Invalid JSON format: expected array of operons or object with operons property');
      }
    } catch (error) {
      throw new Error(`JSON parsing error: ${error.message}`);
    }
  }

  parseOperonCSV(content) {
    const lines = content.split('\n').filter(line => line.trim());
    const operons = [];

    // Skip header if present
    let startIndex = 0;
    if (lines.length > 0 && lines[0].toLowerCase().includes('operon')) {
      startIndex = 1;
    }

    for (let i = startIndex; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      const columns = line.split(',').map(col => col.trim().replace(/^["']|["']$/g, ''));

      if (columns.length < 4) {
        console.warn(`Skipping invalid operon line ${i + 1}: insufficient columns`);
        continue;
      }

      const operon = {
        name: columns[0] || `operon_${i}`,
        start: parseInt(columns[1]) || 0,
        end: parseInt(columns[2]) || 0,
        strand: columns[3] === '-' ? -1 : 1,
        genes: columns[4] ? columns[4].split(';').map(gene => gene.trim()) : [],
        chromosome: columns[5] || this.genomeBrowser.currentChromosome || 'unknown',
      };

      operons.push(this.normalizeOperonData(operon));
    }

    return operons;
  }

  parseOperonTSV(content) {
    console.log('📝 Parsing TSV operon file (RegulonDB format)...');
    console.log('Content preview:', content.substring(0, 200));

    if (!content || typeof content !== 'string') {
      console.error('❌ Invalid content for TSV parsing');
      return [];
    }

    const lines = content.split('\n');
    const operons = [];

    console.log(`📊 Total lines: ${lines.length}`);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // Skip empty lines
      if (!line || !line.trim()) {
        continue;
      }

      const trimmedLine = line.trim();

      // Skip comment lines (starting with #)
      if (trimmedLine.startsWith('#')) {
        continue;
      }

      // Detect header line (contains column numbers like "1)" or field names)
      if (trimmedLine.includes('operonId') || trimmedLine.includes('1)operonId')) {
        console.log(`📋 Found header line at line ${i + 1}`);
        continue;
      }

      // Parse data line
      const columns = trimmedLine.split('\t');

      if (columns.length < 7) {
        console.warn(`⚠️ Skipping line ${i + 1}: insufficient columns (${columns.length})`);
        continue;
      }

      // RegulonDB TSV format:
      // Column 0: operonId (e.g., RDBECOLIOPC00001)
      // Column 1: operonName (e.g., ispDF)
      // Column 2: firstGeneLeftPos (start position)
      // Column 3: lastGeneRightPos (end position)
      // Column 4: strand (forward/reverse)
      // Column 5: numberOfGenes
      // Column 6: operonGenes (semicolon-separated gene names)
      // Column 7: operonEvidence (optional)
      // Column 8: confidenceLevel (optional: W/S/C)

      const operonId = columns[0].trim();
      const operonName = columns[1].trim();
      const start = parseInt(columns[2]);
      const end = parseInt(columns[3]);
      const strandStr = columns[4].trim().toLowerCase();
      const numberOfGenes = parseInt(columns[5]) || 0;
      const genesStr = columns[6].trim();
      const evidence = columns[7] ? columns[7].trim() : '';
      const confidenceLevelStr = columns[8] ? columns[8].trim() : 'W';

      // Parse strand (forward = 1, reverse = -1)
      let strand = 1;
      if (strandStr === 'reverse' || strandStr === '-') {
        strand = -1;
      }

      // Parse genes (semicolon-separated)
      const genes = genesStr
        ? genesStr
            .split(';')
            .map(g => g.trim())
            .filter(g => g)
        : [];

      // Map confidence level to numeric score
      let confidence = 0.5; // default for W (Weak)
      if (confidenceLevelStr === 'C') {
        confidence = 1.0; // Confirmed
      } else if (confidenceLevelStr === 'S') {
        confidence = 0.8; // Strong
      }

      const operon = {
        id: operonId,
        name: operonName,
        start: start,
        end: end,
        strand: strand,
        genes: genes,
        geneCount: numberOfGenes,
        evidence: evidence,
        confidence: confidence,
        confidenceLevel: confidenceLevelStr,
        source: 'RegulonDB',
        chromosome: this.genomeBrowser.currentChromosome || 'unknown',
      };

      operons.push(this.normalizeOperonData(operon));

      if (operons.length <= 5) {
        console.log(
          `✅ Parsed operon: ${operonName} (${genes.length} genes, ${strandStr}, confidence: ${confidenceLevelStr})`
        );
      }
    }

    console.log(`📊 Parsed ${operons.length} operons from RegulonDB TSV file`);
    return operons;
  }

  parseOperonTXT(content) {
    console.log('📝 Parsing TXT operon file...');
    console.log('Content preview:', content.substring(0, 200));

    if (!content || typeof content !== 'string') {
      console.error('❌ Invalid content for TXT parsing');
      return [];
    }

    const lines = content.split('\n');
    const operons = [];

    console.log(`📊 Total lines: ${lines.length}`);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // Skip empty lines and comments
      if (!line || !line.trim() || line.trim().startsWith('#')) {
        continue;
      }

      const trimmedLine = line.trim();
      console.log(`🔍 Processing line ${i + 1}: ${trimmedLine.substring(0, 50)}...`);

      // Try different text formats
      let operon;

      // Check if line contains tabs (tab-separated format)
      if (trimmedLine.includes('\t')) {
        const tabSeparated = trimmedLine.split('\t');
        console.log(`📋 Tab-separated fields: ${tabSeparated.length}`);

        if (tabSeparated.length >= 4) {
          operon = {
            name: tabSeparated[0].trim(),
            start: parseInt(tabSeparated[1]) || 0,
            end: parseInt(tabSeparated[2]) || 0,
            strand: tabSeparated[3].trim() === '-' ? -1 : 1,
            genes: tabSeparated[4] ? tabSeparated[4].split(',').map(g => g.trim()) : [],
            chromosome: tabSeparated[5] ? tabSeparated[5].trim() : this.genomeBrowser.currentChromosome || 'unknown',
            description: tabSeparated[6] ? tabSeparated[6].trim() : '',
            confidence: tabSeparated[7] ? parseFloat(tabSeparated[7]) : 1.0,
            source: tabSeparated[8] ? tabSeparated[8].trim() : 'user_loaded',
          };
          console.log(`✅ Created operon from tab-separated: ${operon.name}`);
        }
      }
      // Check if line contains spaces (space-separated format)
      else if (trimmedLine.includes(' ')) {
        const spaceSeparated = trimmedLine.split(/\s+/);
        console.log(`📋 Space-separated fields: ${spaceSeparated.length}`);

        if (spaceSeparated.length >= 4) {
          operon = {
            name: spaceSeparated[0],
            start: parseInt(spaceSeparated[1]) || 0,
            end: parseInt(spaceSeparated[2]) || 0,
            strand: spaceSeparated[3] === '-' ? -1 : 1,
            genes: spaceSeparated.slice(4),
            chromosome: this.genomeBrowser.currentChromosome || 'unknown',
          };
          console.log(`✅ Created operon from space-separated: ${operon.name}`);
        }
      } else {
        console.warn(`⚠️ Skipping line ${i + 1}: unrecognized format`);
        continue;
      }

      if (operon) {
        operons.push(this.normalizeOperonData(operon));
      }
    }

    console.log(`📊 Parsed ${operons.length} operons from TXT file`);
    return operons;
  }

  normalizeOperonData(operon) {
    // Ensure all required fields are present and properly formatted
    return {
      id: operon.id || operon.operonId || `operon_${Date.now()}`,
      name: operon.name || `operon_${Date.now()}`,
      start: parseInt(operon.start) || 0,
      end: parseInt(operon.end) || 0,
      strand: operon.strand === '-' || operon.strand === -1 || operon.strand === 'reverse' ? -1 : 1,
      genes: Array.isArray(operon.genes)
        ? operon.genes
        : operon.genes
          ? operon.genes.split(',').map(g => g.trim())
          : [],
      geneCount: operon.geneCount || operon.numberOfGenes || (Array.isArray(operon.genes) ? operon.genes.length : 0),
      chromosome: operon.chromosome || this.genomeBrowser.currentChromosome || 'unknown',
      description: operon.description || operon.desc || '',
      evidence: operon.evidence || operon.operonEvidence || '',
      confidence: operon.confidence || operon.score || 1.0,
      confidenceLevel: operon.confidenceLevel || '',
      source: operon.source || 'user_loaded',
    };
  }

  updateOperonPanel() {
    // Update the operon panel to show loaded operons
    if (this.genomeBrowser.trackRenderer && this.genomeBrowser.loadedOperons) {
      const visibleOperons = new Set();
      this.genomeBrowser.loadedOperons.forEach(operon => {
        visibleOperons.add(operon.name);
      });
      this.genomeBrowser.trackRenderer.updateOperonsPanel(this.genomeBrowser.loadedOperons, visibleOperons);
    }
  }

  async loadFile(filePath, options = {}) {
    if (this.isLoadingFile) {
      return { success: false, status: 'busy', error: 'Another file import is in progress', filePath };
    }
    this.isLoadingFile = true;
    if (typeof window !== 'undefined') window.actionReference?.refreshSourceContext?.();
    const previousFile = this.currentFile;
    const previousWorkingDirectory = this.autoWorkingDirectory;
    const browser = this.genomeBrowser;
    let annotationsPublished = false;
    options = {
      ...options,
      onAnnotationsPublished: () => {
        annotationsPublished = true;
      },
    };
    const previousGenome = {
      currentGenomeName: browser.currentGenomeName,
      loadedGenomeId: browser.loadedGenomeId,
      loadedGenomeFormat: browser.loadedGenomeFormat,
      fastaRecords: browser.fastaRecords,
      genomeLoadId: browser.genomeLoadId,
      loadedGenomePath: browser.loadedGenomePath,
      loadedGenomeSourceSha256: browser.loadedGenomeSourceSha256,
      currentSequence: browser.currentSequence,
      currentAnnotations: browser.currentAnnotations,
      loadedFiles: browser.loadedFiles,
      annotationTracks: browser.annotationTracks,
      visibleTracks: browser.visibleTracks,
      currentChromosome: browser.currentChromosome,
      sourceFeatures: browser.sourceFeatures,
      genbankRecords: browser.genbankRecords,
      loadedOperons: browser.loadedOperons,
      mappedOperons: browser.mappedOperons,
      operonMappingChromosome: browser.operonMappingChromosome,
    };
    browser.showLoading(true);
    browser.updateStatus('Loading file...');

    // Explicit automation imports must stay bound to their requested window.
    const tabApi =
      typeof window !== 'undefined' &&
      options.reportErrors !== false &&
      fileManagerGenomeFormats.getGenomeFileFormat(filePath)
        ? window.electronAPI
        : null;
    try {
      if (tabApi?.beginGenomeOpen) {
        const result = await tabApi.beginGenomeOpen(filePath);
        if (result.reused) {
          browser.updateStatus('Switched to open genome');
          return { ...result, status: 'activated', filePath };
        }
      }
      if (
        fileManagerGenomeFormats.getGenomeFileFormat(filePath) &&
        (browser.directEditSession?.saving || browser.actionManager?.isExecuting)
      ) {
        return { success: false, status: 'cancelled', error: 'Document busy', filePath };
      }
      if (fileManagerGenomeFormats.getGenomeFileFormat(filePath) && browser.directEditSession?.hasAnyUnsavedEdits?.()) {
        const ok =
          options.reportErrors !== false && typeof confirm === 'function'
            ? confirm('You have unsaved direct sequence edits. Discard them and load the new file?')
            : false;
        if (!ok) {
          browser.updateStatus('File loading cancelled');
          return { success: false, status: 'cancelled', error: 'Unsaved direct sequence edits', filePath };
        }
      }
      this.assertFileImportActive(options);
      // Get file info
      console.log('📋 Getting file info for:', filePath);
      const fileInfo = await ipcRenderer.invoke('get-file-info', filePath);
      this.assertFileImportActive(options);
      console.log('📋 File info result:', fileInfo);
      if (!fileInfo.success) {
        throw new Error(fileInfo.error);
      }

      // Check file size and warn for very large files (excluding SAM/BAM which use dynamic loading)
      const fileSizeMB = fileInfo.info.size / (1024 * 1024);
      const extension = this.getInputExtension(fileInfo.info);
      const isGzipped = fileInfo.info.extension.toLowerCase() === '.gz';
      if (options.expectedFileGroup) this.assertImportGroup(extension, options.expectedFileGroup);

      const genomeFormat = fileManagerGenomeFormats.getGenomeFileFormat(extension);
      const expectedFormat = options.expectedGenomeFormat;
      if (
        expectedFormat !== undefined &&
        (!genomeFormat || (expectedFormat !== 'auto' && expectedFormat !== genomeFormat))
      ) {
        throw new Error(`Expected a ${expectedFormat === 'auto' ? 'FASTA or GenBank' : expectedFormat} genome file`);
      }

      // Get streaming threshold from track settings for consistent behavior
      const readsSettings = this.genomeBrowser.trackRenderer?.getTrackSettings('reads') || {};
      const streamingThreshold = readsSettings.streamingThreshold || 50;

      // Skip warning for SAM/BAM files since they use dynamic loading and can handle large files efficiently
      // Also skip for gzipped files as they will be decompressed
      const usesDynamicLoading =
        extension === '.bw' || extension === '.bigwig' || extension === '.sam' || extension === '.bam' || isGzipped;

      if (fileSizeMB > streamingThreshold && !usesDynamicLoading) {
        if (options.reportErrors === false) {
          const error = `File size ${fileSizeMB.toFixed(1)} MB exceeds the ${streamingThreshold} MB threshold. Open it manually to confirm.`;
          browser.updateStatus(error);
          return {
            success: false,
            code: 'APPROVAL_REQUIRED',
            status: 'awaiting_approval',
            fileSizeMB,
            streamingThreshold,
            error,
            filePath,
          };
        }
        const proceed = confirm(
          `This file is ${fileSizeMB.toFixed(1)} MB. Large files may take time to load and parse. Continue?`
        );
        if (!proceed) {
          this.genomeBrowser.updateStatus('File loading cancelled');
          this.genomeBrowser.activityLog?.file(filePath, 'cancelled');
          return { success: false, status: 'cancelled', error: 'File loading cancelled', filePath };
        }
      }

      this.assertFileImportActive(options);
      const isGenome = genomeFormat !== null;
      this.isLoadingGenome = isGenome;
      if (isGenome) {
        this.genomeBrowser.loadedOperons = [];
        this.genomeBrowser.mappedOperons = null;
        this.genomeBrowser.operonMappingChromosome = null;
      }
      this.currentFile = {
        path: filePath,
        info: fileInfo.info,
        data: null, // Will be populated during streaming or regular reading
      };

      // Use streaming for files > threshold, but ONLY for SAM files (not BAM files)
      // BAM files should always use loadFileRegular() -> parseBAM() -> BamReader
      // SAM files can be extremely large and benefit from streaming even at smaller sizes
      // Gzipped files are handled separately via decompression
      const shouldUseStreaming = extension === '.sam' && fileSizeMB > streamingThreshold && !isGzipped;

      if (shouldUseStreaming) {
        console.log(`Using streaming mode for large SAM file: ${fileSizeMB.toFixed(1)} MB`);
        await this.loadFileStream(filePath);
      } else {
        console.log(`Using regular loading for ${extension} file: ${fileSizeMB.toFixed(1)} MB`);
        await this.loadFileRegular(filePath, options, extension);
      }

      const warnings = [];
      if (isGenome) {
        this.autoWorkingDirectory = null;
        const fileDir = this.getPathModule().dirname(filePath);
        const updates = [
          [browser.chatManager, 'useGenomeDirectory', fileDir],
          [browser.geneNotesManager, 'reloadForFile'],
          [browser.geneAttachmentsManager, 'reloadForFile'],
          [browser.primerManager, 'reloadForFile'],
          [browser.annotationReviewManager, 'onGenomeLoaded'],
        ];
        for (const [manager, method, argument] of updates) {
          if (typeof manager?.[method] !== 'function') continue;
          try {
            const updated = await manager[method](argument);
            if (method === 'useGenomeDirectory' && updated) this.autoWorkingDirectory = fileDir;
          } catch (error) {
            warnings.push(error.message);
            console.warn('Post-import update failed:', error);
          }
        }
      }

      if (isGenome && browser.sidecarManager?.consumeLegacyWarning?.(filePath)) {
        const warning =
          'An older companion file could not be verified against these genome contents and was preserved separately.';
        warnings.push(warning);
        browser.showNotification?.(warning, 'warning');
      }

      browser.updateFileInfo();
      browser.hideWelcomeScreen();
      this.autoEnableTracksForFileType(extension);
      browser.updateStatus(warnings.length ? 'File loaded with warnings' : 'File loaded successfully');
      if (
        isGenome &&
        previousGenome.loadedGenomePath === filePath &&
        previousGenome.loadedGenomeSourceSha256 !== browser.loadedGenomeSourceSha256
      ) {
        browser.sidecarManager?.clearCache?.(filePath, previousGenome.loadedGenomeSourceSha256 || null);
      }
      // Research runs belong to the genome they were started on: pause the
      // previous genome's and resume this one's (it runs after the import).
      if (isGenome) browser.chatManager?.scheduleResearchTaskResume?.();
      this.genomeBrowser.activityLog?.file(filePath, warnings.length ? 'warning' : 'success');
      if (isGenome) {
        // Publish only committed imports. Companion tracks and failed loads keep the old binding.
        browser.loadedGenomeId = this.currentFile.genomeId || null;
        browser.loadedGenomeFormat = genomeFormat;
        // Loading a companion track replaces currentFile, but not the genome's headers.
        browser.fastaRecords = this.currentFile.fastaRecords || null;
        browser.genomeLoadId = crypto.randomUUID();
        browser.currentGenomeName = this.currentFile.info.name || this.getPathModule().basename(filePath);
        if (browser.configManager?.updateRecentGenomes && !browser.chatManager?.isBenchmarkMode?.()) {
          // A history write failure must not turn a completed import into a failure.
          browser.configManager
            .updateRecentGenomes(filePath)
            .catch(error => console.warn('Could not update recent genomes:', error.message));
        }
        ipcRenderer.send?.('update-window-genome-name', {
          genomeName: browser.currentGenomeName,
          genomeId: browser.loadedGenomeId,
          sourceSha256: browser.loadedGenomeSourceSha256,
          loadId: browser.genomeLoadId,
        });
        const header = typeof this.currentFile.data === 'string' ? this.currentFile.data.slice(0, 8192) : '';
        browser.molecularProductId =
          header.match(/^COMMENT +CodeXomics product (cst_[a-z0-9_]+)/im)?.[1] ||
          (/^DEFINITION +.*\(in-silico simulation result\)/im.test(header) ? 'product' : null);
        browser.queueResult = /^COMMENT +CodeXomics Action Manager - Execution Report/m.test(header);
        browser.directEditSession?.resetAll?.();
      }
      return { success: true, status: 'loaded', filePath, warnings };
    } catch (error) {
      if (annotationsPublished) {
        // Committed data and the on-disk overlay agree. A display failure must
        // not invite a second import of those same records.
        const warning = 'Annotations imported, but the view could not refresh. ' + error.message;
        console.warn(warning);
        browser.showNotification?.(warning, 'warning');
        return { success: true, status: 'loaded', filePath, warnings: [warning] };
      }
      this.currentFile = previousFile;
      this.autoWorkingDirectory = previousWorkingDirectory;
      if (browser.genomeLoadId === previousGenome.genomeLoadId) Object.assign(browser, previousGenome);
      const message = error?.message || String(error);
      if (options.signal?.aborted || error?.name === 'AbortError') {
        browser.updateStatus('File loading cancelled');
        this.genomeBrowser.activityLog?.file(filePath, 'cancelled');
        return { success: false, status: 'cancelled', error: message, filePath };
      }
      console.error('Error loading file:', error);
      browser.updateStatus(`Error: ${message}`);
      if (options.reportErrors !== false) browser.showNotification?.(`Failed to load file: ${message}`, 'error');
      this.genomeBrowser.activityLog?.file(filePath, 'failed');
      return { success: false, status: 'failed', error: message, filePath };
    } finally {
      this.isLoadingFile = false;
      this.isLoadingGenome = false;
      tabApi?.finishGenomeOpen?.();
      if (typeof window !== 'undefined') window.actionReference?.refreshSourceContext?.();
      browser.showLoading(false);
    }
  }

  async loadFileRegular(filePath, options = {}, extension = this.getInputExtension(this.currentFile.info)) {
    if (extension === '.bw' || extension === '.bigwig') {
      this.assertFileImportActive(options);
      return this.parseBigWig(options);
    }
    // Set up progress listener for streaming reads
    const progressHandler = (event, progressData) => {
      const { progress, totalRead, fileSize } = progressData;
      const readMB = (totalRead / (1024 * 1024)).toFixed(1);
      const totalMB = (fileSize / (1024 * 1024)).toFixed(1);
      this.genomeBrowser.updateStatus('Reading file... {{progress}}% ({{readMB}}/{{totalMB}} MB)', {
        values: { progress, readMB, totalMB },
      });
    };

    ipcRenderer.on('file-read-progress', progressHandler);

    let fileData;
    try {
      this.genomeBrowser.updateStatus('Reading file content...');
      fileData = await ipcRenderer.invoke('read-file', filePath);
    } finally {
      ipcRenderer.removeListener('file-read-progress', progressHandler);
    }
    this.assertFileImportActive(options);

    if (!fileData.success) {
      // Check if this is a BAM file
      if (fileData.isBamFile) {
        this.genomeBrowser.updateStatus('BAM file detected, switching to BAM parsing mode...');
        console.log(`BAM file detected: ${(fileData.fileSize / (1024 * 1024)).toFixed(1)} MB`);

        // Skip regular file reading for BAM files - they'll be handled by BAM parser
        this.currentFile.data = null; // BAM files don't use text data
        await this.parseFile(options);
        return;
      }

      // Check if the error is due to file being too large for memory
      if (fileData.requiresStreaming && extension === '.sam' && !filePath.toLowerCase().endsWith('.gz')) {
        this.genomeBrowser.updateStatus('File too large for memory loading, switching to streaming...');
        console.log(`File is too large (${(fileData.fileSize / (1024 * 1024)).toFixed(1)} MB), using streaming mode`);

        // Automatically switch to streaming mode
        await this.loadFileStream(filePath);
        return;
      }

      throw new Error(fileData.error);
    }

    this.currentFile.data = fileData.data;
    this.currentFile.sourceSha256 = fileData.sourceSha256;
    this.currentFile.genomeId = fileData.genomeId;

    // Parse file based on extension
    await this.parseFile(options);
  }

  async loadFileStream(filePath) {
    // Skip full file analysis for SAM files - initialize streaming mode directly
    try {
      console.log('🚀 Initializing large SAM file in streaming mode (skipping full analysis)...');

      // Get basic file information without reading content
      const fileStats = await ipcRenderer.invoke('get-file-info', filePath);
      if (!fileStats.success) {
        throw new Error(fileStats.error);
      }

      const fileSizeMB = (fileStats.info.size / (1024 * 1024)).toFixed(1);

      this.genomeBrowser.updateStatus(`🧬 Initializing large SAM file (${fileSizeMB} MB) in streaming mode...`);

      // Don't store the data - just set up streaming mode
      this.currentFile.data = null; // Explicitly set to null to save memory

      // Initialize ReadsManager in streaming mode without pre-analysis
      console.log(`[FileManager] Initializing ReadsManager with streaming SAM: ${filePath}`);
      await this.genomeBrowser.readsManager.initializeWithStreamingSAM(filePath);

      // Provide a rough estimate based on file size for UI purposes
      const estimatedReads = Math.floor(fileStats.info.size / 200); // Rough estimate: ~200 bytes per SAM line
      this.genomeBrowser.readsManager.stats.totalReads = estimatedReads;

      // Clear old reads to save memory
      this.genomeBrowser.currentReads = {};

      console.log(`✅ Large SAM file ready for on-demand streaming queries`);
      console.log(`   📁 File: ${fileSizeMB} MB`);
      console.log(`   📊 Estimated reads: ${estimatedReads.toLocaleString()}`);
      console.log(`   🔍 Mode: On-demand streaming (no pre-loading)`);

      this.genomeBrowser.updateStatus(`✅ SAM file ready: ${fileSizeMB} MB (streaming mode - reads loaded on-demand)`);

      // Auto-enable reads track
      this.autoEnableTracksForFileType('.sam');

      // If we already have sequence data, refresh the view
      const currentChr = document.getElementById('chromosomeSelect').value;
      if (currentChr && this.genomeBrowser.currentSequence && this.genomeBrowser.currentSequence[currentChr]) {
        this.genomeBrowser.displayGenomeView(currentChr, this.genomeBrowser.currentSequence[currentChr]);
      }
    } catch (error) {
      throw new Error(`Failed to initialize streaming SAM file: ${error.message}`);
    }
  }

  async parseFile(options = {}) {
    const extension = this.getInputExtension(this.currentFile.info);
    const isGzipped = this.currentFile.info.extension.toLowerCase() === '.gz';
    console.log('🔍 parseFile() called with extension:', extension, 'and options:', options);

    const genomeFormat = fileManagerGenomeFormats.getGenomeFileFormat(extension);
    if (genomeFormat === 'fasta') return this.parseFasta(options);
    if (genomeFormat === 'genbank') return this.parseGenBank(options);

    switch (extension) {
      case '.gff':
      case '.gff3':
      case '.gtf':
        await this.parseGFF(options);
        break;
      case '.bed':
        await this.parseBED(options);
        break;
      case '.vcf':
        await this.parseVCF();
        break;
      case '.sam':
        await this.parseSAM();
        break;
      case '.bam':
        await this.parseBAM();
        break;
      case '.wig':
        await this.parseWIG(options);
        break;
      case '.bedgraph':
      case '.bdg':
        await this.parseBedGraph(options);
        break;
      case '.bw':
      case '.bigwig':
        await this.parseBigWig(options);
        break;
      default:
        throw new Error(
          `Unsupported file format: ${extension}${isGzipped ? ' (gzipped)' : ''}. Supported formats: FASTA (.fasta, .fa, .fas, .fna), GenBank (.gb, .gbk, .gbff, .genbank), GFF (.gff, .gff3, .gtf), BED (.bed), VCF (.vcf), SAM (.sam), WIG (.wig), BigWig (.bw, .bigwig), BedGraph (.bedgraph, .bdg). Compressed files (.gz) are also supported.`
        );
    }
  }

  beginParse(options) {
    const source = this.currentFile;
    const generation = (this.parseGeneration = (this.parseGeneration || 0) + 1);
    const checkActive = () => {
      this.assertFileImportActive(options);
      if (generation !== this.parseGeneration || this.currentFile !== source) {
        throw new DOMException('Import superseded', 'AbortError');
      }
    };
    return checkActive;
  }

  async parseFasta(options = {}) {
    const checkActive = this.beginParse(options);
    checkActive();
    const data = this.currentFile.data;
    const sequences = Object.create(null);
    const fastaRecords = Object.create(null);
    const checkpoint = 128 * 1024;
    let sliceStart = performance.now();
    const lines = fileManagerGenomeFormats.fastaLines(data, sequences, fastaRecords, checkpoint);
    while (!lines.next().done) {
      if (performance.now() - sliceStart >= 8) {
        // Resume below input and timers so a queued cancel can run before publication.
        if (globalThis.scheduler?.postTask) {
          await globalThis.scheduler.postTask(() => {}, { priority: 'background' });
        } else {
          await new Promise(resolve => setTimeout(resolve, 0));
        }
        sliceStart = performance.now();
      }
      checkActive();
    }
    checkActive();
    this.genomeBrowser.currentAnnotations = {};
    this.genomeBrowser.sourceFeatures = {};
    this.genomeBrowser.genbankRecords = null;

    // Bind the genome source directly, as parseGenBank does: a file opened in a new window can be
    // parsed before GenomeViewManager exists, and onGenomeLoaded is then never called.
    this.genomeBrowser.loadedGenomePath = this.currentFile?.path || this.currentFile?.info?.path || null;
    this.genomeBrowser.loadedGenomeSourceSha256 = this.currentFile?.sourceSha256 || null;
    this.currentFile.fastaRecords = fastaRecords;
    this.genomeBrowser.fastaRecords = fastaRecords;
    this.genomeBrowser.currentSequence = sequences;
    this.genomeBrowser.populateChromosomeSelect();

    // Update export menu state
    if (this.genomeBrowser.exportManager) {
      this.genomeBrowser.exportManager.updateExportMenuState();
    }

    // Update all tabs with loaded genome data
    if (this.genomeBrowser.viewManager) {
      this.genomeBrowser.viewManager.onGenomeLoaded(sequences, this.currentFile?.path);
    }

    // Select first chromosome by default
    const firstChr = Object.keys(sequences)[0];
    if (firstChr) {
      this.genomeBrowser.selectChromosome(firstChr);
    }

    // Update loaded files list
    this.updateLoadedFilesList();
  }

  async parseGenBank(options = {}) {
    const checkActive = this.beginParse(options);
    checkActive();
    const data = this.currentFile?.data;
    console.log('🔬 Starting GenBank parsing...');
    console.log('📄 Current file data length:', data?.length || 'No data');
    if (!data) {
      throw new Error('No file data available for GenBank parsing');
    }

    const sequences = {};
    const annotations = {};
    const topology = {};
    const identifiersByLocus = new Map();
    let recordNumber = 0;
    let identifiers = null;
    let readingAccessions = false;
    let currentSeq = null;
    let currentData = '';
    let inOrigin = false;
    let features = [];
    let currentFeature = null;
    let currentQualifierKey = null;
    let readingLocation = false;
    let translationParts = [];

    const updateInterval = Math.max(64 * 1024, Math.floor(data.length / 100));
    let sliceStart = performance.now();
    let inFeatures = false;
    let nextProgress = updateInterval;

    this.genomeBrowser.updateStatus('Parsing GenBank file...');

    for (let offset = 0; offset < data.length; ) {
      const newline = data.indexOf('\n', offset);
      const lineEnd = newline === -1 ? data.length : newline;
      const line = data.slice(offset, lineEnd).replace(/\r$/, '');
      const trimmed = line.trim();
      offset = lineEnd + 1;

      if (offset >= nextProgress) {
        nextProgress = offset + updateInterval;
        const progress = Math.min(100, Math.round((offset / data.length) * 100));
        this.genomeBrowser.updateStatus('Parsing GenBank file... {{progress}}%', { values: { progress } });

        if (performance.now() - sliceStart >= 8) {
          if (globalThis.scheduler?.postTask) await globalThis.scheduler.postTask(() => {}, { priority: 'background' });
          else await new Promise(resolve => setTimeout(resolve, 0));
          sliceStart = performance.now();
        }
        checkActive();
      }

      // Parse LOCUS line for sequence name
      if (line.startsWith('LOCUS')) {
        const parts = line.split(/\s+/);
        currentSeq = parts[1];
        recordNumber += 1;
        const existingRecord = identifiersByLocus.get(currentSeq);
        if (existingRecord) {
          const previousAccession = existingRecord.version || existingRecord.accessions[0];
          const firstOccurrence = previousAccession ? ` (first occurrence: ${previousAccession})` : '';
          // The workspace indexes sequences, annotations, and sidecars by LOCUS, not by accession.
          throw new Error(
            `Duplicate GenBank LOCUS "${currentSeq}" at record ${recordNumber}${firstOccurrence}. ` +
              'Open the records separately or import a GenBank file with unique LOCUS names.'
          );
        }
        identifiers = { accessions: [], version: null };
        identifiersByLocus.set(currentSeq, identifiers);
        readingAccessions = false;
        topology[currentSeq] = parts.some(part => part.toLowerCase() === 'circular') ? 'circular' : 'linear';
        console.log(`Found LOCUS: ${currentSeq}`);
        sequences[currentSeq] = '';
        annotations[currentSeq] = [];
        features = [];
        currentFeature = null;
        currentQualifierKey = null;
        continue;
      }

      if (identifiers && (line.startsWith('ACCESSION ') || (readingAccessions && /^ {12}\S/.test(line)))) {
        const tokens = line.startsWith('ACCESSION ') ? trimmed.split(/\s+/).slice(1) : trimmed.split(/\s+/);
        identifiers.accessions.push(...tokens.filter(token => /^[a-z][a-z0-9_]*$/i.test(token)));
        readingAccessions = true;
        continue;
      }
      readingAccessions = false;
      if (identifiers && line.startsWith('VERSION ')) {
        const version = trimmed.split(/\s+/)[1];
        if (/^[a-z][a-z0-9_]*\.\d+$/i.test(version)) identifiers.version = version;
        continue;
      }

      // Parse FEATURES section
      if (line.startsWith('FEATURES')) {
        inFeatures = true;
        console.log('Found FEATURES section');
        continue;
      }

      if (inFeatures && /^\S/.test(line)) inFeatures = false;
      const featureMatch = inFeatures && currentSeq && fileManagerGenomeFormats.featureHeader(line);
      if (featureMatch) {
        const [, type, location] = featureMatch;

        // Save previous feature if it exists
        if (currentFeature) {
          this.finalizeFeature(currentFeature, translationParts);
        }

        currentFeature = {
          type: type,
          location: location,
          qualifiers: {},
          start: null,
          end: null,
          strand: 1,
          name: null,
          product: null,
          note: null,
        };

        currentQualifierKey = null;
        readingLocation = true;
        translationParts = [];

        // Parse location
        this.parseGenBankLocation(currentFeature, location);
        currentFeature.genbankLocationBounds = [currentFeature.start, currentFeature.end, currentFeature.strand];
        features.push(currentFeature);
        continue;
      }

      if (inFeatures && currentFeature && readingLocation && /^ {21}[^/\s]/.test(line)) {
        currentFeature.genbankLocation = (currentFeature.genbankLocation || currentFeature.location) + trimmed;
        continue;
      }

      if (inFeatures && line.match(/^\s{21}\//) && currentFeature) {
        readingLocation = false;
        const qualMatch = line.match(/^\s{21}\/(\w+)(?:=(.*))?$/);
        if (qualMatch) {
          const [, key, value] = qualMatch;
          currentQualifierKey = key;

          if (value !== undefined) {
            // Handle quoted values and start of multi-line values
            let cleanValue = value.replace(/^"/, '').replace(/"$/, '');

            if (key === 'translation') {
              translationParts.push(cleanValue.replace(/\s+/g, ''));
              // Keep the historical parse view until the feature is finalized.
              // Older committed receipts bind that view, including its truncation.
              if (cleanValue.length > 1000) cleanValue = cleanValue.substring(0, 100) + '...';
            }

            // Support multiple values for the same qualifier key
            if (currentFeature.qualifiers[key]) {
              // If key already exists, convert to array or append to existing array
              if (Array.isArray(currentFeature.qualifiers[key])) {
                currentFeature.qualifiers[key].push(cleanValue);
              } else {
                // Convert existing single value to array
                currentFeature.qualifiers[key] = [currentFeature.qualifiers[key], cleanValue];
              }
            } else {
              // First occurrence, store as single value
              currentFeature.qualifiers[key] = cleanValue;
            }
          } else {
            // Support multiple boolean qualifiers
            if (currentFeature.qualifiers[key]) {
              if (Array.isArray(currentFeature.qualifiers[key])) {
                currentFeature.qualifiers[key].push(true);
              } else {
                currentFeature.qualifiers[key] = [currentFeature.qualifiers[key], true];
              }
            } else {
              currentFeature.qualifiers[key] = true;
            }
            currentQualifierKey = null; // No continuation expected
          }
        }
        continue;
      }

      if (inFeatures && line.match(/^\s{21}[^/]/) && currentFeature && currentQualifierKey) {
        const fragment = trimmed.replace(/^"/, '').replace(/"$/, '');
        const previous = currentFeature.qualifiers[currentQualifierKey];
        const repeated = Array.isArray(previous);
        const index = repeated ? previous.length - 1 : 0;
        const currentValue = repeated ? previous[index] : previous;
        let next = currentValue;
        if (currentQualifierKey === 'translation') {
          translationParts[translationParts.length - 1] += fragment.replace(/\s+/g, '');
          if (!currentValue.includes('...')) {
            next = currentValue + fragment.substring(0, 50);
            if (next.length > 100) next = next.substring(0, 100) + '...';
          }
        } else if (currentValue.length < 50000) {
          next = currentValue + ' ' + fragment;
        } else if (!currentValue.includes('[TRUNCATED]')) {
          next = currentValue + ' [TRUNCATED - Content too large]';
        }
        if (repeated) previous[index] = next;
        else currentFeature.qualifiers[currentQualifierKey] = next;
        continue;
      }

      // Parse ORIGIN section
      if (line.startsWith('ORIGIN')) {
        inOrigin = true;
        console.log(`Found ORIGIN section, parsed ${features.length} features`);

        // Process the last feature
        if (currentFeature) {
          this.finalizeFeature(currentFeature, translationParts);
        }

        annotations[currentSeq] = features;
        this.genomeBrowser.updateStatus('Parsed {{count}} features, reading sequence...', {
          values: { count: features.length },
        });
        continue;
      }

      // Parse sequence data
      if (inOrigin && trimmed && !line.startsWith('//')) {
        const seqData = line.replace(/\d+/g, '').replace(/\s+/g, '').toUpperCase();
        currentData += seqData;
        continue;
      }

      // End of record
      if (line.startsWith('//')) {
        if (currentSeq && currentData) {
          sequences[currentSeq] = currentData;
          console.log(`Completed sequence ${currentSeq}, length: ${currentData.length}`);
        }
        inOrigin = false;
        currentData = '';
        currentFeature = null;
        currentQualifierKey = null;
        continue;
      }
    }

    console.log(
      `Final results: ${Object.keys(sequences).length} sequences, ${Object.keys(annotations).length} annotation sets`
    );
    console.log('Sequences:', Object.keys(sequences));

    if (!Object.values(sequences).some(Boolean)) throw new Error('No sequence records found in GenBank file');
    checkActive();

    // Extract and store source feature information separately for metadata
    this.extractSourceFeatures(annotations);
    for (const [chromosome, value] of Object.entries(topology)) {
      this.genomeBrowser.sourceFeatures[chromosome] ||= {};
      this.genomeBrowser.sourceFeatures[chromosome].topology = value;
    }

    // Bind sidecars and autonomous-annotation replay to the genome source
    // being parsed before any asynchronous overlay read begins. Waiting for
    // GenomeViewManager.onGenomeLoaded would leave the previous genome path active.
    this.genomeBrowser.loadedGenomePath = this.currentFile?.path || this.currentFile?.info?.path || null;
    this.genomeBrowser.loadedGenomeSourceSha256 = this.currentFile?.sourceSha256 || null;
    this.genomeBrowser.currentSequence = sequences;
    this.genomeBrowser.currentAnnotations = annotations;
    const genbankRecords = new Map();
    for (const [chromosome, record] of identifiersByLocus) {
      if (sequences[chromosome]) {
        genbankRecords.set(chromosome, { ...record, sequence: sequences[chromosome] });
      }
    }
    // Preserve the loaded source independently of subsequent edits and overlays.
    Object.defineProperty(genbankRecords, 'sourceText', { value: data, writable: true });
    this.genomeBrowser.genbankRecords = genbankRecords;

    // A committed autonomous-annotation ChangeSet is materialized in the
    // per-genome sidecar overlay. Replay it before any chromosome, tab, or
    // details UI observes the freshly parsed source annotations.
    const annotationService = this.genomeBrowser.chatManager?.services?.annotation;
    if (typeof annotationService?.restoreCommittedAnnotationOverlay === 'function') {
      await annotationService.restoreCommittedAnnotationOverlay(() => checkActive());
    }
    checkActive();

    // Log parsing results
    const totalFeatures = Object.values(annotations).reduce((sum, feats) => sum + feats.length, 0);
    console.log(`GenBank parsing complete: ${Object.keys(sequences).length} sequence(s), ${totalFeatures} features`);

    this.genomeBrowser.populateChromosomeSelect();

    // Update export menu state
    if (this.genomeBrowser.exportManager) {
      this.genomeBrowser.exportManager.updateExportMenuState();
    }

    // Update all tabs with loaded genome data
    if (this.genomeBrowser.viewManager) {
      this.genomeBrowser.viewManager.onGenomeLoaded(sequences, this.currentFile?.path);
    }

    // Select first chromosome by default
    const firstChr = Object.keys(sequences)[0];
    if (firstChr) {
      console.log(`Selecting first chromosome: ${firstChr}`);
      this.genomeBrowser.selectChromosome(firstChr);
    }

    // Update loaded files list
    this.updateLoadedFilesList();
  }

  /**
   * Helper function to get the first value from a qualifier (supports both single values and arrays)
   */
  getQualifierValue(qualifiers, key) {
    if (!qualifiers || !qualifiers[key]) return null;

    const value = qualifiers[key];
    if (Array.isArray(value)) {
      return value.length > 0 ? value[0] : null;
    }
    return value;
  }

  /**
   * Helper function to get all values from a qualifier as an array
   */
  getAllQualifierValues(qualifiers, key) {
    if (!qualifiers || !qualifiers[key]) return [];

    const value = qualifiers[key];
    if (Array.isArray(value)) {
      return value;
    }
    return [value];
  }

  finalizeFeature(feature, translations = []) {
    if (feature.genbankLocation) {
      // Keep the existing feature identity for sidecars, and use the complete span
      // when deciding if a sequence edit could invalidate the location or translation.
      const full = {};
      this.parseGenBankLocation(full, feature.genbankLocation);
      if (full.start != null && (full.start !== feature.start || full.end !== feature.end)) {
        feature.genbankLocationSpan = [full.start, full.end];
      }
    }
    const location = feature.genbankLocation || feature.location;
    if (location?.includes(':')) {
      const Exporter =
        typeof module !== 'undefined' && module.exports ? require('./export/GenBankExporter') : window.GenBankExporter;
      feature.genbankLocalSegments = new Exporter(this.genomeBrowser).getLocalDisplaySegments(location);
    }
    if (translations.length) {
      const full = translations.length === 1 ? translations[0] : translations;
      const previous = feature.qualifiers.translation;
      if (JSON.stringify(full) !== JSON.stringify(previous)) {
        feature.genbankLegacyTranslation = previous;
        feature.qualifiers.translation = full;
      }
    }
    // Add name from qualifiers if available
    const geneName = this.getQualifierValue(feature.qualifiers, 'gene');
    const locusTag = this.getQualifierValue(feature.qualifiers, 'locus_tag');
    const product = this.getQualifierValue(feature.qualifiers, 'product');

    if (geneName) {
      feature.name = geneName;
    } else if (locusTag) {
      feature.name = locusTag;
    } else if (product) {
      feature.name = product;
    }

    // Add product information
    if (product) {
      feature.product = product;
    }

    // Add note information
    const note = this.getQualifierValue(feature.qualifiers, 'note');
    if (note) {
      feature.note = note;
    }
  }

  /**
   * Extract source feature information for genome metadata
   */
  extractSourceFeatures(annotations) {
    const sourceFeatures = {};

    for (const [chromosome, features] of Object.entries(annotations)) {
      const sourceFeature = features.find(feature => feature.type.toLowerCase() === 'source');
      if (sourceFeature) {
        sourceFeatures[chromosome] = {
          organism: this.getQualifierValue(sourceFeature.qualifiers, 'organism') || 'Unknown',
          strain: this.getQualifierValue(sourceFeature.qualifiers, 'strain') || null,
          plasmid: this.getQualifierValue(sourceFeature.qualifiers, 'plasmid') || null,
          note: this.getQualifierValue(sourceFeature.qualifiers, 'note') || null,
          db_xref: this.getQualifierValue(sourceFeature.qualifiers, 'db_xref') || null,
          mol_type: this.getQualifierValue(sourceFeature.qualifiers, 'mol_type') || null,
          isolation_source: this.getQualifierValue(sourceFeature.qualifiers, 'isolation_source') || null,
          country: this.getQualifierValue(sourceFeature.qualifiers, 'country') || null,
          collection_date: this.getQualifierValue(sourceFeature.qualifiers, 'collection_date') || null,
          collected_by: this.getQualifierValue(sourceFeature.qualifiers, 'collected_by') || null,
          host: this.getQualifierValue(sourceFeature.qualifiers, 'host') || null,
          serotype: this.getQualifierValue(sourceFeature.qualifiers, 'serotype') || null,
          serovar: this.getQualifierValue(sourceFeature.qualifiers, 'serovar') || null,
          qualifiers: sourceFeature.qualifiers,
        };
      }
    }

    // Store source features in genome browser for later access
    this.genomeBrowser.sourceFeatures = sourceFeatures;
    console.log('📋 Extracted source features:', sourceFeatures);
  }

  parseGenBankLocation(feature, location) {
    const parsed = fileManagerGenomeFormats.parseLocation(location);
    if (!parsed) return;
    feature.start = parsed.start;
    feature.end = parsed.end;
    feature.strand = parsed.strand;
    if (parsed.segments.length > 1) feature.segments = parsed.segments;
  }

  async parseVCF() {
    try {
      // Add to multi-file manager
      const result = await this.genomeBrowser.multiFileManager.addVcfFile(
        this.currentFile.path || this.currentFile.info.path,
        this.currentFile.data
      );

      console.log(`✅ VCF file added to multi-file manager: ${result.fileId}`);

      // For backward compatibility, also update currentVariants if this is the first VCF file
      const vcfFiles = this.genomeBrowser.multiFileManager.getVcfFiles();
      if (vcfFiles.length === 1) {
        this.genomeBrowser.currentVariants = vcfFiles[0].data;
      }

      this.genomeBrowser.updateStatus(
        `✅ VCF file loaded: ${result.metadata.name} (${result.metadata.variantCount} variants)`
      );

      // Update all tabs with new VCF data
      if (this.genomeBrowser.viewManager) {
        this.genomeBrowser.viewManager.onAdditionalFileLoaded(
          'vcf',
          this.genomeBrowser.currentVariants,
          this.currentFile?.path
        );
      }

      // Auto-enable variants track
      this.autoEnableTracksForFileType('.vcf');

      // If we already have sequence data, refresh the view
      const currentChr = document.getElementById('chromosomeSelect').value;
      if (currentChr && this.genomeBrowser.currentSequence && this.genomeBrowser.currentSequence[currentChr]) {
        this.genomeBrowser.displayGenomeView(currentChr, this.genomeBrowser.currentSequence[currentChr]);
      }

      // Update loaded files list
      this.updateLoadedFilesList();
    } catch (error) {
      console.error('❌ VCF parsing failed:', error);
      this.genomeBrowser.updateStatus(`Failed to load VCF file: ${error.message}`, 'error');
      throw error;
    }
  }

  async parseSAM() {
    // Initialize the reads manager with the SAM data instead of parsing all reads into memory
    await this.genomeBrowser.readsManager.initializeWithSAMData(this.currentFile.data, this.currentFile.info.path);

    // Clear the old currentReads to save memory - ReadsManager will handle reads dynamically
    this.genomeBrowser.currentReads = {};

    // Log initialization
    const stats = this.genomeBrowser.readsManager.getCacheStats();
    console.log(`SAM file initialized with ReadsManager - estimated ${stats.totalReads} reads`);

    this.genomeBrowser.updateStatus(`Initialized SAM file with dynamic loading (${stats.totalReads} reads estimated)`);

    // Auto-enable reads track
    this.autoEnableTracksForFileType('.sam');

    // If we already have sequence data, refresh the view
    const currentChr = document.getElementById('chromosomeSelect').value;
    if (currentChr && this.genomeBrowser.currentSequence && this.genomeBrowser.currentSequence[currentChr]) {
      this.genomeBrowser.displayGenomeView(currentChr, this.genomeBrowser.currentSequence[currentChr]);
    }

    // Update loaded files list
    this.updateLoadedFilesList();
  }

  async parseBAM() {
    try {
      // Import BamReader module (ES6 module)
      if (typeof BamReader === 'undefined') {
        console.log('Loading BamReader module...');

        // Load BamReader as a regular script (not ES6 module) for Electron compatibility
        try {
          const script = document.createElement('script');
          script.src = './modules/BamReader.js';
          document.head.appendChild(script);

          // Wait for BamReader to be available
          await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
              reject(new Error('BamReader loading timeout'));
            }, 10000);

            script.onload = () => {
              clearTimeout(timeout);
              // Wait a bit more for the class to be available
              setTimeout(() => {
                if (typeof BamReader !== 'undefined') {
                  resolve();
                } else {
                  reject(new Error('BamReader class not available after loading'));
                }
              }, 100);
            };
            script.onerror = error => {
              clearTimeout(timeout);
              reject(error);
            };
          });
        } catch (importError) {
          console.error('Failed to load BamReader:', importError);
          throw new Error(`Failed to load BamReader module: ${importError.message}`);
        }
      }

      this.genomeBrowser.updateStatus('🧬 Initializing BAM file with multi-file support...');

      // Add to multi-file manager
      const result = await this.genomeBrowser.multiFileManager.addBamFile(this.currentFile.path);

      console.log(`✅ BAM file added to multi-file manager: ${result.fileId}`);

      // For backward compatibility, also initialize single-file mode if this is the first BAM file
      const bamFiles = this.genomeBrowser.multiFileManager.getBamFiles();
      if (bamFiles.length === 1) {
        // Store BAM reader for backward compatibility
        this.genomeBrowser.bamReader = bamFiles[0].reader;

        // Initialize ReadsManager with first BAM file
        await this.genomeBrowser.readsManager.initializeWithBAMReader(bamFiles[0].reader);

        // Clear old reads to save memory
        this.genomeBrowser.currentReads = {};
      }

      // Create informative status message
      const stats = result.metadata.stats;
      const statusMessage = stats.hasIndex
        ? `✅ BAM file loaded: ${result.metadata.name} (${stats.references.length} chromosomes, indexed)`
        : `⚠️ BAM file loaded: ${result.metadata.name} (${stats.references.length} chromosomes, no index)`;

      this.genomeBrowser.updateStatus(statusMessage);

      // Auto-enable reads track when BAM file is loaded
      console.log('🔧 [FileManager] Auto-enabling reads track after BAM file load');
      if (!this.genomeBrowser.visibleTracks.has('reads')) {
        this.genomeBrowser.visibleTracks.add('reads');

        // Update UI checkboxes to reflect this change
        const trackReadsCheckbox = document.getElementById('trackReads');
        const sidebarTrackReadsCheckbox = document.getElementById('sidebarTrackReads');

        if (trackReadsCheckbox) {
          trackReadsCheckbox.checked = true;
          console.log('🔧 [FileManager] Updated toolbar reads checkbox');
        }
        if (sidebarTrackReadsCheckbox) {
          sidebarTrackReadsCheckbox.checked = true;
          console.log('🔧 [FileManager] Updated sidebar reads checkbox');
        }

        // Trigger view refresh to show the reads track
        if (this.genomeBrowser.currentChromosome && this.genomeBrowser.currentSequence) {
          console.log('🔧 [FileManager] Refreshing view to show reads track');
          setTimeout(() => {
            this.genomeBrowser.displayGenomeView(
              this.genomeBrowser.currentChromosome,
              this.genomeBrowser.currentSequence[this.genomeBrowser.currentChromosome]
            );
          }, 100); // Small delay to ensure everything is properly initialized
        }
      }

      // Update all tabs with new BAM data
      if (this.genomeBrowser.viewManager) {
        this.genomeBrowser.viewManager.onAdditionalFileLoaded('bam', null, this.currentFile?.path);
      }

      // Show index recommendation if no index found
      if (!stats.hasIndex) {
        console.warn('💡 Recommendation: Create an index for faster queries:');
        console.warn('   samtools index your_file.bam');
      }

      // Update loaded files list
      this.updateLoadedFilesList();
    } catch (error) {
      console.error('❌ Error parsing BAM file:', error);

      // Provide helpful error message
      let errorMessage = error.message;

      if (
        error.message.includes('Cannot resolve module') ||
        error.message.includes('BamReader is not defined') ||
        error.message.includes('Failed to load BamReader') ||
        error.message.includes('@gmod/bam')
      ) {
        errorMessage = `BAM file support requires @gmod/bam library. Please ensure the application is properly installed with all dependencies.

Common fixes:
1. Restart the application completely
2. Try reinstalling dependencies: npm install
3. Check if @gmod/bam is properly installed in node_modules

If the issue persists, you can convert your BAM file to SAM format using samtools:
samtools view -h your_file.bam > your_file.sam

Then load the SAM file instead.

Technical details: ${error.message}`;
      } else if (error.message.includes('BAI index')) {
        errorMessage = `BAM file loaded but no BAI index found. For better performance with large BAM files, create an index:

samtools index your_file.bam

The BAM file will still work but may be slower for large files.

Original error: ${error.message}`;
      }

      throw new Error(errorMessage);
    }
  }

  parseAnnotationRange(left, right, lineNumber, bed = false) {
    const start = Number(left);
    const end = Number(right);
    if (
      !/^\d+$/.test(left) ||
      !/^\d+$/.test(right) ||
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < (bed ? 0 : 1) ||
      end < start ||
      (bed && start === end)
    ) {
      throw new Error('Invalid or unsupported ' + (bed ? 'BED' : 'GFF') + ' interval at line ' + lineNumber);
    }
    return { start: bed ? start + 1 : start, end };
  }

  async parseGFF(options = {}) {
    // Parse the GFF file first to get feature count
    const lines = this.currentFile.data.split('\n');
    const newAnnotations = Object.create(null);
    let featureCount = 0;
    const decodeGff = text => {
      try {
        return decodeURIComponent(text);
      } catch (_error) {
        // Preserve malformed third-party values without aborting the import.
        return text;
      }
    };

    for (const [index, line] of lines.entries()) {
      const trimmed = line.trim();

      // Nothing after the embedded FASTA section is an annotation row.
      if (/^##FASTA(?:\s|$)/.test(trimmed)) break;
      if (trimmed.startsWith('#') || !trimmed) continue;

      const fields = line.replace(/\r$/, '').split('\t');
      if (fields.length < 9) throw new Error('Invalid GFF row at line ' + (index + 1));

      const [seqname, source, feature, start, end, score, strand, phase, attribute] = fields;
      const chromosome = decodeGff(seqname);

      if (!newAnnotations[chromosome]) {
        newAnnotations[chromosome] = [];
      }

      // Parse attributes
      const qualifiers = Object.create(null);
      const gff3AttributeValues = Object.create(null);
      for (const attr of attribute.split(';')) {
        const equalsIndex = attr.indexOf('=');
        const gtfMatch = attr.trim().match(/^([^\s=]+)\s+"([^"]*)"$/);
        const rawKey = gtfMatch?.[1] ?? (equalsIndex >= 0 ? attr.slice(0, equalsIndex).trim() : '');
        if (!rawKey) continue;
        const key = decodeGff(rawKey);
        if (gtfMatch) {
          qualifiers[key] = decodeGff(gtfMatch[2]);
          continue;
        }
        // Split list separators before decoding so a literal %2C remains
        // distinct from a comma separating two values, such as two Parents.
        const parts = attr
          .slice(equalsIndex + 1)
          .split(',')
          .map(decodeGff);
        qualifiers[key] = parts.join(',');
        if (parts.length > 1) gff3AttributeValues[key] = parts;
      }

      const annotationId = qualifiers.ID || qualifiers.gene_id || qualifiers.transcript_id || null;
      const annotationName = qualifiers.Name || qualifiers.gene || qualifiers.gene_name || annotationId;

      const annotation = {
        id: annotationId,
        name: annotationName,
        type: feature,
        ...this.parseAnnotationRange(start, end, index + 1),
        strand: strand === '-' ? -1 : strand === '+' ? 1 : strand === '?' ? '?' : 0,
        score: score === '.' ? null : parseFloat(score),
        phase: phase === '.' ? null : Number.parseInt(phase, 10),
        source: decodeGff(source),
        qualifiers: qualifiers,
        gff3AttributeValues,
      };

      newAnnotations[chromosome].push(annotation);
      featureCount++;
    }

    if (!featureCount) throw new Error('No GFF annotation records found');
    this.assertFileImportActive(options);
    // Use mergeWithExisting option if provided, otherwise show dialog
    const mergeWithExisting = options.mergeWithExisting;
    let userChoice;

    if (mergeWithExisting !== undefined) {
      userChoice = mergeWithExisting ? 'merge' : 'new';
    } else {
      // Fallback to original behavior if no option provided
      userChoice = 'new';
    }

    if (userChoice === 'merge') {
      // Merge with existing annotations instead of replacing
      await this.mergeAnnotations(newAnnotations, options, true);
      this.genomeBrowser.updateStatus(
        `Loaded GFF file with ${featureCount} features for ${Object.keys(newAnnotations).length} sequence(s). Merged with existing annotations.`
      );
    } else {
      // Create new annotation track
      const trackName = this.currentFile.info.name.replace(/\.[^/.]+$/, '');
      this.createNewAnnotationTrack(newAnnotations, trackName, 'gff');
      options.onAnnotationsPublished?.();
      this.genomeBrowser.updateStatus(
        `Loaded GFF file with ${featureCount} features for ${Object.keys(newAnnotations).length} sequence(s). Created new track: ${trackName}`
      );
    }

    // If we already have sequence data, refresh the view
    const currentChr = document.getElementById('chromosomeSelect').value;
    if (currentChr && this.genomeBrowser.currentSequence && this.genomeBrowser.currentSequence[currentChr]) {
      this.genomeBrowser.displayGenomeView(currentChr, this.genomeBrowser.currentSequence[currentChr]);
    }
  }

  async parseBED(options = {}) {
    const lines = this.currentFile.data.split('\n');
    const newAnnotations = Object.create(null);
    let featureCount = 0;
    let trackInfo = null;

    for (const [index, line] of lines.entries()) {
      const trimmed = line.trim();

      // Skip empty lines
      if (!trimmed) continue;

      // Parse track header line
      if (/^track(?:\s|$)/.test(trimmed)) {
        trackInfo = this.parseBEDTrackHeader(trimmed);
        continue;
      }

      // Skip comment lines
      if (trimmed.startsWith('#')) continue;

      const fields = trimmed.split('\t');
      if (/^browser\s/.test(trimmed)) continue;
      if (fields.length < 3) throw new Error('Invalid BED row at line ' + (index + 1));

      const chrom = fields[0];
      const range = this.parseAnnotationRange(fields[1], fields[2], index + 1, true);
      const start = range.start - 1;
      const end = range.end;
      const name = fields[3] || `BED_feature_${featureCount + 1}`;
      const score = fields[4] ? parseFloat(fields[4]) : null;
      const strand = fields[5] === '-' ? -1 : fields[5] === '+' ? 1 : 0;

      // Parse additional BED fields if present
      const thickStart = fields[6] ? parseInt(fields[6]) : start;
      const thickEnd = fields[7] ? parseInt(fields[7]) : end;
      const itemRgb = fields[8] ? fields[8] : null;
      const blockCount = fields[9] ? parseInt(fields[9]) : 1;
      const blockSizes = fields[10] ? fields[10].replace(/,$/, '').split(',').map(Number) : [end - start];
      const blockStarts = fields[11] ? fields[11].replace(/,$/, '').split(',').map(Number) : [0];

      if (!newAnnotations[chrom]) {
        newAnnotations[chrom] = [];
      }

      const annotation = {
        type: 'BED_feature',
        start: start + 1, // Convert to 1-based
        end: end,
        strand: strand,
        score: score,
        qualifiers: {
          name: name,
          score: score,
          thickStart: thickStart + 1, // Convert to 1-based
          thickEnd: thickEnd,
          itemRgb: itemRgb,
          blockCount: blockCount,
          blockSizes: blockSizes,
          blockStarts: blockStarts,
          source: trackInfo?.name || 'BED',
          description: trackInfo?.description || 'BED annotation',
        },
      };

      newAnnotations[chrom].push(annotation);
      featureCount++;
    }

    if (!featureCount) throw new Error('No BED annotation records found');
    this.assertFileImportActive(options);
    // Use mergeWithExisting option if provided, otherwise show dialog
    const mergeWithExisting = options.mergeWithExisting;
    let userChoice;

    if (mergeWithExisting !== undefined) {
      userChoice = mergeWithExisting ? 'merge' : 'new';
    } else {
      // Fallback to original behavior if no option provided
      userChoice = 'new';
      // this.showAnnotationLoadDialog(featureCount);
    }

    if (userChoice === 'merge') {
      // Merge with existing annotations instead of replacing
      await this.mergeAnnotations(newAnnotations, options);
      this.genomeBrowser.updateStatus(
        `Loaded BED file with ${featureCount} features for ${Object.keys(newAnnotations).length} chromosome(s). Merged with existing annotations.`
      );
    } else {
      // Create new annotation track
      const trackName = trackInfo?.name || this.currentFile.info.name.replace(/\.[^/.]+$/, '');
      this.createNewAnnotationTrack(newAnnotations, trackName, 'bed');
      options.onAnnotationsPublished?.();
      this.genomeBrowser.updateStatus(
        `Loaded BED file with ${featureCount} features for ${Object.keys(newAnnotations).length} chromosome(s). Created new track: ${trackName}`
      );
    }

    // If we already have sequence data, refresh the view
    const currentChr = document.getElementById('chromosomeSelect').value;
    if (currentChr && this.genomeBrowser.currentSequence && this.genomeBrowser.currentSequence[currentChr]) {
      this.genomeBrowser.displayGenomeView(currentChr, this.genomeBrowser.currentSequence[currentChr]);
    }
  }

  parseBEDTrackHeader(headerLine) {
    // Parse track header line: track name=CHOPCHOP description=lysC visibility="pack" itemRgb="On"
    const trackInfo = {};
    const matches = headerLine.match(/(\w+)="?([^"\s]+)"?/g);

    if (matches) {
      matches.forEach(match => {
        const [key, value] = match.split('=');
        trackInfo[key] = value.replace(/"/g, '');
      });
    }

    return trackInfo;
  }

  /**
   * Merge new annotations with existing annotations
   * @param {Object} newAnnotations - New annotations to merge
   */
  async mergeAnnotations(newAnnotations, options = {}, restoreOverlay = false) {
    const browser = this.genomeBrowser;
    const original = browser.currentAnnotations;
    const loadId = browser.genomeLoadId;
    const merged = Object.assign(Object.create(null), original);
    for (const [chr, records] of Object.entries(newAnnotations)) {
      merged[chr] = (merged[chr] || []).concat(records);
    }
    const check = () => {
      this.assertFileImportActive(options);
      if (browser.currentAnnotations !== original || browser.genomeLoadId !== loadId) {
        throw new Error('Genome changed during annotation import');
      }
    };
    const service = browser.chatManager?.services?.annotation;
    let published = false;
    const stage = {
      annotations: merged,
      publish: () => {
        check();
        stage.apply?.();
        browser.currentAnnotations = merged;
        this.updateLoadedFilesList();
        published = true;
        options.onAnnotationsPublished?.();
      },
    };
    if (restoreOverlay && service?.restoreCommittedAnnotationOverlay) {
      const result = await service.restoreCommittedAnnotationOverlay(check, stage);
      if (result?.success === false) throw new Error(result.error || 'Could not restore committed annotations');
    }
    // A workspace without a durable ledger has no lock to publish under.
    if (!published) stage.publish();
  }

  /**
   * Update the loaded files list in the genome browser
   * This method adds the current file to the loaded files array if not already present
   */
  updateLoadedFilesList() {
    // Ensure loadedFiles array exists
    if (!this.genomeBrowser.loadedFiles) {
      this.genomeBrowser.loadedFiles = [];
    }

    // Ensure current file exists
    if (!this.currentFile || !this.currentFile.info) {
      console.warn('⚠️ Cannot update loaded files list: no current file');
      return;
    }

    // Add file to loaded files if not already present
    const fileName = this.currentFile.info.name;
    const fileExtension = this.currentFile.info.extension.toLowerCase();
    const fileType = this.getFileTypeFromExtension(fileExtension, fileName);

    const existingFile = this.genomeBrowser.loadedFiles.find(file => file.name === fileName);
    if (!existingFile) {
      this.genomeBrowser.loadedFiles = this.genomeBrowser.loadedFiles.concat({
        name: fileName,
        type: fileType,
        size: this.currentFile.info.size,
        path: this.currentFile.info.path,
        loadedAt: new Date().toISOString(),
      });
      console.log(`📋 Added ${fileName} (${fileType}) to loaded files list`);
    } else {
      console.log(`📋 File ${fileName} already in loaded files list`);
    }
  }

  /**
   * Create a new annotation track with the given annotations
   * @param {Object} annotations - Annotations organized by chromosome
   * @param {string} trackName - Name for the new track
   * @param {string} fileType - Type of file (gff, bed, etc.)
   */
  createNewAnnotationTrack(annotations, trackName, fileType) {
    // Initialize annotation tracks if not already present
    if (!this.genomeBrowser.annotationTracks) {
      this.genomeBrowser.annotationTracks = [];
    }

    // Create a new track object
    const newTrack = {
      id: `annotation_track_${Date.now()}`,
      name: trackName,
      fileType: fileType,
      annotations: annotations,
      color: this.generateRandomColor(),
      visible: true,
    };

    // Add the new track to the annotation tracks list
    this.genomeBrowser.annotationTracks = this.genomeBrowser.annotationTracks.concat(newTrack);

    // Synchronize with the global visibility control system
    if (newTrack.visible) {
      this.genomeBrowser.visibleTracks = new Set(this.genomeBrowser.visibleTracks);
      this.genomeBrowser.visibleTracks.add(`annotation_${newTrack.id}`);
    }

    // Add file to loaded files list
    this.updateLoadedFilesList();
  }

  /**
   * Generate a random color for a new annotation track
   * @returns {string} Random hex color
   */
  generateRandomColor() {
    const colors = [
      '#3b82f6',
      '#10b981',
      '#f59e0b',
      '#ef4444',
      '#8b5cf6',
      '#ec4899',
      '#06b6d4',
      '#6366f1',
      '#14b8a6',
      '#f97316',
    ];
    return colors[Math.floor(Math.random() * colors.length)];
  }

  getFileTypeFromExtension(extension, fileName = extension) {
    const genomeFormat = fileManagerGenomeFormats.getGenomeFileFormat(fileName);
    if (genomeFormat) return genomeFormat === 'fasta' ? 'FASTA' : 'GenBank';
    if (bedGraphExtension.test(fileName)) return 'BedGraph';

    const typeMap = {
      '.bed': 'BED',
      '.gff': 'GFF',
      '.gff3': 'GFF',
      '.gtf': 'GTF',
      '.vcf': 'VCF',
      '.sam': 'SAM',
      '.bam': 'BAM',
      '.wig': 'WIG',
      '.bw': 'BigWig',
      '.bigwig': 'BigWig',
    };

    return typeMap[extension] || 'Unknown';
  }

  async parseWIG(options = {}) {
    console.log('Starting WIG parsing...');
    const lines = this.currentFile.data.split('\n');
    console.log(`Total lines to parse: ${lines.length}`);

    const wigTracks = {};
    let currentTrack = null;
    let currentChromosome = null;
    let currentStep = null;
    let currentStart = null;
    let currentSpan = 1;
    let isFixedStep = false;
    let isVariableStep = false;

    // Progress tracking for large files
    const totalLines = lines.length;
    let processedLines = 0;
    const updateInterval = Math.max(1000, Math.floor(totalLines / 100));

    this.genomeBrowser.updateStatus('Parsing WIG file...');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();

      // Update progress for large files
      processedLines++;
      if (processedLines % updateInterval === 0) {
        const progress = Math.round((processedLines / totalLines) * 100);
        this.genomeBrowser.updateStatus('Parsing WIG file... {{progress}}%', { values: { progress } });

        // Allow UI to update for large files
        if (totalLines > 10000) {
          await new Promise(resolve => setTimeout(resolve, 0));
          this.assertFileImportActive(options);
        }
      }

      // Skip empty lines and comments
      if (!line || line.startsWith('#')) continue;

      // Parse track definition line
      if (line.startsWith('track')) {
        const trackParams = this.parseWIGTrackLine(line);
        currentTrack = {
          name: trackParams.name || `Track_${Object.keys(wigTracks).length + 1}`,
          description: trackParams.description || '',
          type: trackParams.type || 'wiggle_0',
          color: trackParams.color || '0,0,0',
          visibility: trackParams.visibility || 'full',
          autoScale: trackParams.autoScale !== 'off',
          viewLimits: trackParams.viewLimits || null,
          maxHeightPixels: trackParams.maxHeightPixels || null,
          data: {},
        };
        wigTracks[currentTrack.name] = currentTrack;
        console.log(`Created WIG track: ${currentTrack.name}`);
        continue;
      }

      // Parse declaration lines
      if (line.startsWith('fixedStep')) {
        const params = this.parseWIGDeclarationLine(line);
        currentChromosome = params.chrom;
        currentStart = params.start - 1; // Convert to 0-based
        currentStep = params.step || 1;
        currentSpan = params.span || 1;
        isFixedStep = true;
        isVariableStep = false;

        // Ensure track exists
        if (!currentTrack) {
          currentTrack = {
            name: 'Default_Track',
            description: 'Default WIG track',
            type: 'wiggle_0',
            color: '0,0,0',
            visibility: 'full',
            autoScale: true,
            viewLimits: null,
            maxHeightPixels: null,
            data: {},
          };
          wigTracks[currentTrack.name] = currentTrack;
        }

        // Initialize chromosome data
        if (!currentTrack.data[currentChromosome]) {
          currentTrack.data[currentChromosome] = [];
        }
        continue;
      }

      if (line.startsWith('variableStep')) {
        const params = this.parseWIGDeclarationLine(line);
        currentChromosome = params.chrom;
        currentSpan = params.span || 1;
        isFixedStep = false;
        isVariableStep = true;

        // Ensure track exists
        if (!currentTrack) {
          currentTrack = {
            name: 'Default_Track',
            description: 'Default WIG track',
            type: 'wiggle_0',
            color: '0,0,0',
            visibility: 'full',
            autoScale: true,
            viewLimits: null,
            maxHeightPixels: null,
            data: {},
          };
          wigTracks[currentTrack.name] = currentTrack;
        }

        // Initialize chromosome data
        if (!currentTrack.data[currentChromosome]) {
          currentTrack.data[currentChromosome] = [];
        }
        continue;
      }

      // Parse data lines
      if (currentTrack && currentChromosome) {
        if (isFixedStep) {
          // Fixed step format: just the value
          const value = parseFloat(line);
          if (!isNaN(value)) {
            currentTrack.data[currentChromosome].push({
              start: currentStart,
              end: currentStart + currentSpan,
              value: value,
            });
            currentStart += currentStep;
          }
        } else if (isVariableStep) {
          // Variable step format: position value
          const parts = line.split(/\s+/);
          if (parts.length >= 2) {
            const position = parseInt(parts[0]) - 1; // Convert to 0-based
            const value = parseFloat(parts[1]);
            if (!isNaN(position) && !isNaN(value)) {
              currentTrack.data[currentChromosome].push({
                start: position,
                end: position + currentSpan,
                value: value,
              });
            }
          }
        }
      }
    }

    if (Object.keys(wigTracks).length === 0) throw new Error('No WIG track or step declaration found');

    this.assertFileImportActive(options);
    this.addQuantitativeTracks(Object.values(wigTracks), 'WIG', '.wig');
  }

  async parseBedGraph(options = {}) {
    const { data, info } = this.currentFile;
    const defaultName = info.name.replace(bedGraphExtension, '') || 'BedGraph';
    const tracks = [];
    let track = null;
    let header = {};
    let lineNumber = 0;
    let nextYield = 1024 * 1024;
    const coordinatePattern = /^\d+$/;
    const valuePattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

    this.genomeBrowser.updateStatus('Parsing BedGraph file...');
    for (let offset = 0; offset < data.length; ) {
      const newline = data.indexOf('\n', offset);
      const lineEnd = newline === -1 ? data.length : newline;
      const line = data.slice(offset, lineEnd).trim();
      offset = lineEnd + 1;
      lineNumber++;

      if (offset >= nextYield) {
        nextYield = offset + 1024 * 1024;
        await new Promise(resolve => setTimeout(resolve, 0));
        this.assertFileImportActive(options);
      }

      if (!line || line.startsWith('#') || /^browser(?:\s|$)/i.test(line)) continue;
      if (/^track(?:\s|$)/i.test(line)) {
        header = this.parseWIGTrackLine(line);
        track = null;
        continue;
      }

      const fields = line.split(/\s+/);
      const [chromosome, startText, endText, valueText] = fields;
      const start = Number(startText);
      const end = Number(endText);
      const value = Number(valueText);
      if (
        fields.length !== 4 ||
        !coordinatePattern.test(startText) ||
        !coordinatePattern.test(endText) ||
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        end <= start ||
        !valuePattern.test(valueText) ||
        !Number.isFinite(value)
      ) {
        throw new Error(
          `Invalid BedGraph data at line ${lineNumber}: expected chromosome, start, end, and a finite value`
        );
      }

      if (!track) {
        track = {
          name: header.name || defaultName,
          description: header.description || '',
          type: 'bedGraph',
          color: header.color || '0,0,0',
          visibility: header.visibility || 'full',
          autoScale: header.autoScale !== 'off',
          viewLimits: header.viewLimits || null,
          maxHeightPixels: header.maxHeightPixels || null,
          data: Object.create(null),
        };
        tracks.push(track);
      }

      // BedGraph already uses zero-based, half-open intervals.
      (track.data[chromosome] ??= []).push({ start, end, value });
    }

    if (tracks.length === 0) throw new Error('No BedGraph data found');
    for (const track of tracks) {
      for (const intervals of Object.values(track.data)) {
        intervals.sort((a, b) => a.start - b.start || a.end - b.end);
      }
    }

    this.assertFileImportActive(options);
    this.addQuantitativeTracks(tracks, 'BedGraph', '.bedgraph');
  }

  addQuantitativeTracks(tracks, format, extension) {
    const browser = this.genomeBrowser;
    const mergedTracks = { ...browser.currentWIGTracks };
    const order = [...(browser.wigTrackOrder || Object.keys(mergedTracks))];
    for (const track of tracks) {
      let name = track.name;
      let suffix = 1;
      while (name in mergedTracks) {
        name = `${track.name}_${suffix++}`;
      }
      mergedTracks[name] = { ...track, name };
      if (!order.includes(name)) order.push(name);
    }
    browser.currentWIGTracks = mergedTracks;
    browser.wigTrackOrder = order;

    this.updateLoadedFilesList();
    browser.updateStatus(
      `Added ${tracks.length} ${format} track(s). Total: ${Object.keys(mergedTracks).length} tracks`
    );
    browser.viewManager?.onAdditionalFileLoaded('wig', mergedTracks, this.currentFile?.path);

    if (!this._isLoadingMultipleWIGFiles) {
      this.autoEnableTracksForFileType(extension);
      const chromosome = document.getElementById('chromosomeSelect')?.value;
      if (chromosome && browser.currentSequence?.[chromosome]) {
        browser.displayGenomeView(chromosome, browser.currentSequence[chromosome]);
      }
    }
  }

  async parseBigWig(options = {}) {
    console.log('Starting BigWig parsing...');
    const filePath = this.currentFile.path;

    try {
      this.genomeBrowser.updateStatus('Loading BigWig file...');
      await ipcRenderer.invoke('bigwig:read', filePath);

      // Create a new track for this BigWig file
      const fileName = this.currentFile.info.name.replace(/\.(bw|bigwig)$/i, '');
      const track = {
        name: fileName,
        description: `BigWig track from ${fileName}`,
        type: 'wiggle_0',
        color: '0,0,0',
        visibility: 'full',
        autoScale: true,
        viewLimits: null,
        maxHeightPixels: null,
        data: {},
        bigWigFile: filePath, // Store the file path for on-demand loading
      };

      this.assertFileImportActive(options);
      this.addQuantitativeTracks([track], 'BigWig', '.bw');
    } catch (error) {
      if (options.signal?.aborted || error?.name === 'AbortError') throw error;
      console.error('Error parsing BigWig file:', error);
      throw new Error(`Failed to parse BigWig file: ${error.message}`);
    }
  }

  parseWIGTrackLine(line) {
    const params = {};

    // Extract parameters from track line
    // Format: track type=wiggle_0 name="Track Name" description="Description" visibility=full
    const matches = line.match(/(\w+)=(?:"([^"]*)"|(\S+))/g);
    if (matches) {
      matches.forEach(match => {
        const [, key, quotedValue, unquotedValue] = match.match(/(\w+)=(?:"([^"]*)"|(\S+))/);
        params[key] = quotedValue || unquotedValue;
      });
    }

    return params;
  }

  parseWIGDeclarationLine(line) {
    const params = {};

    // Extract parameters from declaration line
    // Format: fixedStep chrom=chr1 start=1 step=1 span=1
    const matches = line.match(/(\w+)=(\S+)/g);
    if (matches) {
      matches.forEach(match => {
        const [, key, value] = match.match(/(\w+)=(\S+)/);
        if (key === 'start' || key === 'step' || key === 'span') {
          params[key] = parseInt(value);
        } else {
          params[key] = value;
        }
      });
    }

    return params;
  }

  updateFileInfo() {
    const fileInfo = document.getElementById('fileInfo');
    if (this.currentFile) {
      const info = this.currentFile.info;
      const rows = [
        ['Name', info.name],
        ['Size', `${(info.size / 1024).toFixed(2)} KB`],
        ['Type', info.extension],
        ['Sequences', Object.keys(this.genomeBrowser.currentSequence || {}).length],
      ];
      fileInfo.replaceChildren(
        ...rows.map(([label, value]) => {
          const row = document.createElement('div');
          row.className = 'file-detail';
          const heading = document.createElement('strong');
          heading.textContent = `${label}:`;
          window.i18nManager?.bindMessage(heading, `${label}:`);
          row.append(heading, ` ${value}`);
          return row;
        })
      );
      // Prefer the absolute path returned with the loaded file's metadata.
      // Do not guess a location from the filename or query the filesystem.
      const filePath = [info.path, this.currentFile.path].find(
        candidate => typeof candidate === 'string' && /^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/.test(candidate)
      );
      const pathRow = document.createElement('div');
      pathRow.className = 'file-detail file-path-row';
      const pathHeader = document.createElement('div');
      pathHeader.className = 'file-path-header';
      const pathLabel = document.createElement('strong');
      pathLabel.textContent = 'File Path:';
      window.i18nManager?.bindMessage(pathLabel, 'File Path:');
      pathHeader.append(pathLabel);

      const pathValue = document.createElement('span');
      pathValue.className = 'file-path';
      pathValue.textContent = filePath || 'Not available';
      if (!filePath) {
        window.i18nManager?.bindMessage(pathValue, 'Not available');
      } else {
        const actions = document.createElement('span');
        actions.className = 'file-path-actions';
        if (filePath.length > 56) {
          pathValue.classList.add('is-clamped');
          const expandBtn = document.createElement('button');
          expandBtn.type = 'button';
          expandBtn.className = 'file-path-btn';
          expandBtn.setAttribute('aria-expanded', 'false');
          expandBtn.textContent = window.i18nManager?.copy?.('Expand') ?? 'Expand';
          expandBtn.onclick = () => {
            const expanded = pathValue.classList.toggle('is-clamped') === false;
            expandBtn.setAttribute('aria-expanded', String(expanded));
            expandBtn.textContent = expanded
              ? (window.i18nManager?.copy?.('Collapse') ?? 'Collapse')
              : (window.i18nManager?.copy?.('Expand') ?? 'Expand');
          };
          actions.append(expandBtn);
        }
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'file-path-btn';
        copyBtn.setAttribute('aria-label', window.i18nManager?.copy?.('Copy file path') ?? 'Copy file path');
        copyBtn.textContent = window.i18nManager?.copy?.('Copy') ?? 'Copy';
        copyBtn.onclick = async () => {
          try {
            await navigator.clipboard?.writeText?.(filePath);
            copyBtn.textContent = window.i18nManager?.copy?.('Copied') ?? 'Copied';
            setTimeout(() => {
              copyBtn.textContent = window.i18nManager?.copy?.('Copy') ?? 'Copy';
            }, 1500);
          } catch (error) {
            console.warn('Could not copy file path:', error);
          }
        };
        actions.append(copyBtn);
        pathHeader.append(actions);
      }
      pathRow.append(pathHeader, pathValue);
      fileInfo.append(pathRow);
    } else {
      fileInfo.innerHTML = '<p class="no-file" data-i18n="workspace.noFile">No file loaded</p>';
      window.i18nManager?.updateDOM(fileInfo);
    }
  }

  autoEnableTracksForFileType(extension) {
    // Auto-enable tracks based on the file type that was just loaded
    const trackCheckboxes = {
      toolbar: {
        variants: document.getElementById('trackVariants'),
        reads: document.getElementById('trackReads'),
        wigTracks: document.getElementById('trackWIG'),
        genes: document.getElementById('trackGenes'),
      },
      sidebar: {
        variants: document.getElementById('sidebarTrackVariants'),
        reads: document.getElementById('sidebarTrackReads'),
        wigTracks: document.getElementById('sidebarTrackWIG'),
        genes: document.getElementById('sidebarTrackGenes'),
      },
    };

    let tracksToEnable = [];
    let statusMessage = '';

    switch (extension.toLowerCase()) {
      case '.vcf':
        tracksToEnable = ['variants'];
        statusMessage = 'VCF Variants track automatically enabled';
        break;
      case '.sam':
      case '.bam':
        tracksToEnable = ['reads'];
        statusMessage = 'Aligned Reads track automatically enabled';
        break;
      case '.wig':
      case '.bw':
      case '.bigwig':
      case '.bedgraph':
      case '.bdg':
        tracksToEnable = ['wigTracks'];
        statusMessage = 'Quantitative tracks automatically enabled';
        break;
      case '.bed':
      case '.gff':
      case '.gff3':
      case '.gtf':
        tracksToEnable = ['genes'];
        statusMessage = 'Gene/Annotation track automatically enabled for BED/GFF file';
        break;
    }

    // Check if tracks need to be enabled (avoid duplicate enabling)
    let tracksAlreadyEnabled = true;
    let enabledAnyTrack = false;

    tracksToEnable.forEach(trackType => {
      // Check if track is already enabled
      const toolbarChecked = trackCheckboxes.toolbar[trackType] && trackCheckboxes.toolbar[trackType].checked;
      const sidebarChecked = trackCheckboxes.sidebar[trackType] && trackCheckboxes.sidebar[trackType].checked;
      const inVisibleTracks = this.genomeBrowser.visibleTracks.has(trackType);

      if (!toolbarChecked || !sidebarChecked || !inVisibleTracks) {
        tracksAlreadyEnabled = false;

        // Enable in toolbar
        if (trackCheckboxes.toolbar[trackType] && !trackCheckboxes.toolbar[trackType].checked) {
          trackCheckboxes.toolbar[trackType].checked = true;
        }
        // Enable in sidebar
        if (trackCheckboxes.sidebar[trackType] && !trackCheckboxes.sidebar[trackType].checked) {
          trackCheckboxes.sidebar[trackType].checked = true;
        }
        // Add to visible tracks
        if (!this.genomeBrowser.visibleTracks.has(trackType)) {
          this.genomeBrowser.visibleTracks.add(trackType);
          enabledAnyTrack = true;
        }
      }
    });

    // Only update the genome view if we actually enabled new tracks
    if (enabledAnyTrack && !tracksAlreadyEnabled) {
      // Update the genome view to show the new tracks
      this.genomeBrowser.updateVisibleTracks();

      // Show status message
      this.genomeBrowser.updateStatus(statusMessage);
    } else if (tracksToEnable.length > 0 && tracksAlreadyEnabled) {
      // Show message that tracks were already enabled
      this.genomeBrowser.updateStatus(`${statusMessage.replace('automatically enabled', 'already enabled')}`);
    }
  }

  async loadMultipleWIGFiles(filePaths, options = {}) {
    if (this.isLoadingFile) return { success: false, status: 'busy', error: 'Another file import is in progress' };
    this.isLoadingFile = true;
    this.genomeBrowser.showLoading(true);
    this.genomeBrowser.updateStatus(`Loading ${filePaths.length} quantitative track files...`);

    // Set flag to prevent individual parseWIG calls from auto-enabling tracks
    this._isLoadingMultipleWIGFiles = true;

    try {
      const results = [];
      let successCount = 0;
      let errorCount = 0;
      let cancellationError;

      // Process each file
      for (let i = 0; i < filePaths.length; i++) {
        const filePath = filePaths[i];
        const fileName = this.getPathModule().basename(filePath);
        const previousFile = this.currentFile;

        try {
          this.genomeBrowser.updateStatus(`Processing track file ${i + 1}/${filePaths.length}: ${fileName}`);

          this.assertFileImportActive(options);
          const fileInfo = await ipcRenderer.invoke('get-file-info', filePath);
          this.assertFileImportActive(options);
          if (!fileInfo.success) {
            throw new Error(fileInfo.error);
          }
          const extension = this.getInputExtension(fileInfo.info);
          this.assertImportGroup(extension, 'track');

          // Create temporary file object for parsing
          this.currentFile = {
            path: filePath,
            info: fileInfo.info,
            data: null, // BigWig files are binary, don't read as text
          };

          const tracksBefore = Object.keys(this.genomeBrowser.currentWIGTracks || {}).length;
          if (extension !== '.bw' && extension !== '.bigwig') {
            const fileData = await ipcRenderer.invoke('read-file', filePath);
            this.assertFileImportActive(options);
            if (!fileData.success) {
              throw new Error(fileData.error);
            }
            this.currentFile.data = fileData.data;
          }
          await this.parseFile(options);
          const tracksAfter = Object.keys(this.genomeBrowser.currentWIGTracks || {}).length;
          const newTracksFromThisFile = tracksAfter - tracksBefore;

          results.push({
            file: fileName,
            status: 'success',
            tracks: newTracksFromThisFile,
          });
          successCount++;
          this.genomeBrowser.activityLog?.file(filePath, 'success');
        } catch (error) {
          this.currentFile = previousFile;
          if (options.signal?.aborted || error?.name === 'AbortError') {
            this.genomeBrowser.activityLog?.file(filePath, 'cancelled');
            cancellationError = error?.message || String(error);
            break;
          }
          this.genomeBrowser.activityLog?.file(filePath, 'failed');
          console.error(`Error loading track file ${fileName}:`, error);
          results.push({
            file: fileName,
            status: 'error',
            error: error.message,
          });
          errorCount++;
        }
      }

      // Clear the flag
      this._isLoadingMultipleWIGFiles = false;

      // Update UI
      this.genomeBrowser.updateFileInfo();
      this.genomeBrowser.hideWelcomeScreen();

      // Auto-enable WIG tracks only once for all loaded files
      if (successCount > 0) {
        this.autoEnableTracksForFileType('.wig');
      }

      // Refresh view if sequence is loaded (only once after all files are processed)
      const currentChr = document.getElementById('chromosomeSelect')?.value;
      if (currentChr && this.genomeBrowser.currentSequence && this.genomeBrowser.currentSequence[currentChr]) {
        this.genomeBrowser.displayGenomeView(currentChr, this.genomeBrowser.currentSequence[currentChr]);
      }

      // Show summary
      if (cancellationError !== undefined) {
        this.genomeBrowser.updateStatus('Track file loading cancelled');
        return { success: false, status: 'cancelled', error: cancellationError, successCount, results };
      }
      const summary = this.createMultipleWIGLoadSummary(results, successCount, errorCount);
      this.genomeBrowser.updateStatus(summary.statusText);

      // Show detailed results if there were any errors
      if (errorCount > 0 && options.reportErrors !== false) this.showMultipleWIGLoadResults(results);
      return {
        success: errorCount === 0,
        status: errorCount === 0 ? 'loaded' : successCount > 0 ? 'partial' : 'failed',
        error: errorCount ? `${errorCount} track file(s) failed to load` : undefined,
        successCount,
        results,
      };
    } catch (error) {
      console.error('Error loading multiple quantitative track files:', error);
      this.genomeBrowser.updateStatus(`Error: ${error.message}`);
      if (options.reportErrors !== false) {
        this.genomeBrowser.showNotification?.(`Failed to load track files: ${error.message}`, 'error');
      }
      return { success: false, status: 'failed', error: error.message };
    } finally {
      // Ensure flag is cleared even if an error occurs
      this._isLoadingMultipleWIGFiles = false;
      this.isLoadingFile = false;
      this.genomeBrowser.showLoading(false);
    }
  }

  createMultipleWIGLoadSummary(results, successCount, errorCount) {
    const totalTracks = results.filter(r => r.status === 'success').reduce((total, r) => total + (r.tracks || 0), 0);

    let statusText;
    if (errorCount === 0) {
      statusText = `Successfully loaded ${successCount} track files with ${totalTracks} tracks`;
    } else if (successCount === 0) {
      statusText = `Failed to load all ${errorCount} track files`;
    } else {
      statusText = `Loaded ${successCount}/${successCount + errorCount} track files (${totalTracks} tracks, ${errorCount} errors)`;
    }

    return {
      statusText,
      totalTracks,
      successCount,
      errorCount,
    };
  }

  showMultipleWIGLoadResults(results) {
    // Create a simple results dialog
    const modal = document.createElement('div');
    modal.className = 'modal show';
    modal.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: rgba(0,0,0,0.5);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 10000;
        `;

    const content = document.createElement('div');
    content.className = 'modal-content';
    content.style.cssText = `
            background: white;
            border-radius: 8px;
            padding: 20px;
            max-width: 600px;
            max-height: 80vh;
            overflow-y: auto;
            box-shadow: 0 4px 12px rgba(0,0,0,0.3);
        `;

    const title = document.createElement('h3');
    title.textContent = 'Track File Loading Results';
    title.style.marginTop = '0';

    const resultsList = document.createElement('div');
    resultsList.style.cssText = `
            max-height: 300px;
            overflow-y: auto;
            margin: 15px 0;
        `;

    results.forEach(result => {
      const item = document.createElement('div');
      item.style.cssText = `
                padding: 8px;
                margin: 5px 0;
                border-radius: 4px;
                display: flex;
                align-items: center;
                gap: 10px;
                ${result.status === 'success' ? 'background: #d4edda; border: 1px solid #c3e6cb;' : 'background: #f8d7da; border: 1px solid #f5c6cb;'}
            `;

      const icon = document.createElement('span');
      icon.innerHTML = result.status === 'success' ? '✅' : '❌';

      const text = document.createElement('span');
      if (result.status === 'success') {
        text.textContent = `${result.file} - ${result.tracks} tracks loaded`;
      } else {
        text.textContent = `${result.file} - Error: ${result.error}`;
      }
      text.style.flex = '1';

      item.appendChild(icon);
      item.appendChild(text);
      resultsList.appendChild(item);
    });

    const closeButton = document.createElement('button');
    closeButton.textContent = 'Close';
    closeButton.className = 'btn btn-secondary';
    closeButton.style.cssText = `
            background: #6c757d;
            border: none;
            color: white;
            padding: 8px 16px;
            border-radius: 4px;
            cursor: pointer;
            float: right;
        `;

    closeButton.onclick = () => {
      document.body.removeChild(modal);
    };

    // Close on outside click
    modal.onclick = e => {
      if (e.target === modal) {
        document.body.removeChild(modal);
      }
    };

    content.appendChild(title);
    content.appendChild(resultsList);
    content.appendChild(closeButton);
    modal.appendChild(content);
    document.body.appendChild(modal);
  }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = FileManager;
}
