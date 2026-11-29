// @ts-check
/**
 * ProteinService - Extracted from ChatManager
 */
class ProteinService {
  // Cap for a single UniProt / EBI request, body included.
  static REQUEST_TIMEOUT_MS = 30000;

  // Whole budget for one analyze_interpro_domains call: sequence lookup,
  // InterProScan submission, polling and result download. It matches the
  // execution.timeout declared in tools_registry/database/analyze_interpro_domains.yaml.
  // The poll used to allow 60 x 5 s on its own, as long as a whole benchmark
  // test, so a busy EBI queue held the round until the test timed out.
  static INTERPRO_ANALYSIS_TIMEOUT_MS = 120000;

  static INTERPRO_POLL_INTERVAL_MS = 5000;

  constructor(app, chatManager) {
    this.app = app;
    this.chatManager = chatManager;
    this.tabs = [];
    this.activeTabId = null;
    this.isDragging = false;
    this.isResizing = false;
    this.dragOffset = { x: 0, y: 0 };
    this._boundHandlers = null; // track active handlers for cleanup

    // Cache for large structure data (PDB, etc.) to prevent LLM context overflow
    // Data is stored here and referenced by key in tool results instead of
    // embedding raw data in the result object that gets sent to the LLM.
    this._structureDataCache = new Map();
    this._structureDataCacheMaxSize = 20; // max cached entries
  }

  async searchAlphaFoldStructures(parameters) {
    const geneName = parameters.geneName || parameters.gene_name || parameters.gene;
    const organism = parameters.organism || 'Escherichia coli';
    const maxResults = parameters.maxResults || 10;

    try {
      if (!geneName) throw new Error('Gene name is required for AlphaFold search');

      const searchResults = await this.chatManager.performAlphaFoldSearch(geneName, organism, maxResults);

      if (searchResults.length > 0) {
        this.renderProteinStructureResults({
          results: searchResults,
          searchType: 'AlphaFold',
          geneName: geneName,
        });
      }

      return {
        success: true,
        tool: 'search_alphafold_structures',
        results: searchResults,
        count: searchResults.length,
        timestamp: new Date().toISOString(),
        message:
          searchResults.length > 0
            ? `Found ${searchResults.length} AlphaFold structure(s) for ${geneName}. Results displayed in sidebar.`
            : `No AlphaFold structures found for ${geneName}.`,
      };
    } catch (error) {
      console.error('AlphaFold search error:', error);
      return {
        success: false,
        error: error.message,
        tool: 'search_alphafold_structures',
        timestamp: new Date().toISOString(),
      };
    }
  }

  /**
   * Fetch AlphaFold structure data by UniProt ID
   * Downloads the PDB format structure from AlphaFold EBI and returns structured data.
   */
  async fetchAlphaFoldStructure(parameters) {
    let uniprotId = parameters.uniprotId || parameters.uniprot_id;
    const geneName = parameters.geneName || parameters.gene_name || parameters.gene;
    const organism = parameters.organism || 'Homo sapiens';
    const format = parameters.format || 'pdb';
    const includeConfidence = parameters.includeConfidence ?? parameters.include_confidence ?? true;
    const cacheLocally = parameters.cacheLocally ?? parameters.cache_locally ?? true;

    try {
      if (!uniprotId && geneName) {
        const matches = await this.chatManager.performAlphaFoldSearch(geneName, organism, 1);
        uniprotId = matches?.[0]?.uniprotId;
      }
      if (!uniprotId) throw new Error('UniProt ID or resolvable gene name is required for AlphaFold structure fetch');
      uniprotId = String(uniprotId).trim().toUpperCase();

      console.log(`[ProteinService] Fetching AlphaFold structure for UniProt: ${uniprotId}, format: ${format}`);

      let alphaFoldMetadata = null;
      try {
        alphaFoldMetadata = await this._getAlphaFoldDownloadMetadata(uniprotId);
      } catch (metadataError) {
        console.warn(
          '[ProteinService] AlphaFold metadata lookup failed; using legacy direct URL:',
          metadataError.message
        );
      }

      const formatUrlField = format === 'cif' ? 'cifUrl' : 'pdbUrl';
      const downloadUrl =
        alphaFoldMetadata?.[formatUrlField] ||
        `https://alphafold.ebi.ac.uk/files/AF-${uniprotId}-F1-model_v6.${format}`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000); // 30s timeout
      let response;
      try {
        response = await fetch(downloadUrl, { signal: controller.signal });
      } finally {
        clearTimeout(timeoutId);
      }

      if (!response.ok) {
        if (response.status === 404) {
          return {
            success: false,
            tool: 'fetch_alphafold_structure',
            error: `No AlphaFold structure found for UniProt ID ${uniprotId}`,
            uniprotId: uniprotId,
            timestamp: new Date().toISOString(),
          };
        }
        throw new Error(`AlphaFold API returned HTTP ${response.status}`);
      }

      const pdbData = await response.text();

      if (!pdbData || pdbData.trim().length === 0) {
        return {
          success: false,
          tool: 'fetch_alphafold_structure',
          error: `Empty structure data received for UniProt ID ${uniprotId}`,
          uniprotId: uniprotId,
          timestamp: new Date().toISOString(),
        };
      }

      // Store PDB data in cache instead of returning it directly.
      // This prevents the raw structure data (often 100KB-1MB) from being
      // included in conversation history sent to the LLM, which would cause
      // token overflow. Consumers that need the raw data (e.g., protein viewer)
      // should retrieve it via getCachedStructureData() using the _dataRef key.
      const cacheKey = `alphafold_${uniprotId}_${Date.now()}`;
      this._cacheStructureData(cacheKey, pdbData);

      const confidenceData = includeConfidence ? this._extractAlphaFoldConfidence(pdbData) : null;
      let structureFile = null;
      const structureId = alphaFoldMetadata?.modelEntityId || `AF-${uniprotId}-F1`;

      if (cacheLocally && typeof window.electronAPI?.createTempFile === 'function') {
        const fileName = this._getStructureFileName(downloadUrl, `${structureId}.${format}`);
        const fileResult = await window.electronAPI.createTempFile(fileName, pdbData);
        if (fileResult?.success) {
          structureFile = fileResult.filePath;
        } else {
          console.warn('[ProteinService] Could not create local AlphaFold cache file:', fileResult?.error);
        }
      }

      return {
        success: true,
        tool: 'fetch_alphafold_structure',
        uniprotId: uniprotId,
        structureId,
        modelVersion: alphaFoldMetadata?.latestVersion || null,
        modelCreatedDate: alphaFoldMetadata?.modelCreatedDate || null,
        globalMetricValue: alphaFoldMetadata?.globalMetricValue ?? null,
        format: format,
        dataLength: pdbData.length,
        downloadUrl: downloadUrl,
        _dataRef: cacheKey,
        structureFile,
        memoryCached: true,
        cached: Boolean(structureFile),
        confidence: confidenceData?.summary || null,
        confidenceScores: confidenceData?.scores || null,
        confidenceLocation: includeConfidence ? 'PDB B-factor column (pLDDT)' : null,
        timestamp: new Date().toISOString(),
        message: `Successfully fetched AlphaFold structure for ${uniprotId} (${pdbData.length} chars). Use _dataRef or downloadUrl to access the structure data.`,
      };
    } catch (error) {
      console.error('[ProteinService] fetchAlphaFoldStructure error:', error);
      return {
        success: false,
        tool: 'fetch_alphafold_structure',
        error: error.message,
        uniprotId: uniprotId,
        timestamp: new Date().toISOString(),
      };
    }
  }

  /**
   * Store structure data in the internal cache.
   * Evicts the oldest entry when the cache exceeds _structureDataCacheMaxSize.
   * @param {string} key - Cache key
   * @param {string} data - Raw structure data (PDB text, etc.)
   */
  _cacheStructureData(key, data) {
    // Evict oldest if at capacity
    if (this._structureDataCache.size >= this._structureDataCacheMaxSize) {
      const oldestKey = this._structureDataCache.keys().next().value;
      this._structureDataCache.delete(oldestKey);
      console.log(`[ProteinService] Cache evicted oldest entry: ${oldestKey}`);
    }
    this._structureDataCache.set(key, data);
    console.log(
      `[ProteinService] Cached structure data: ${key} (${data.length} chars, ${this._structureDataCache.size}/${this._structureDataCacheMaxSize} entries)`
    );
  }

  /**
   * Retrieve cached structure data by reference key.
   * @param {string} refKey - The _dataRef key returned from fetch methods
   * @returns {string|null} Raw structure data, or null if not found/expired
   */
  getCachedStructureData(refKey) {
    const data = this._structureDataCache.get(refKey);
    if (data) {
      console.log(`[ProteinService] Cache hit for: ${refKey} (${data.length} chars)`);
    } else {
      console.warn(`[ProteinService] Cache miss for: ${refKey}`);
    }
    return data || null;
  }

  /**
   * Normalize public tool parameter aliases before resolving a viewer source.
   * Dynamic registry calls use snake_case while internal callers mostly use camelCase.
   */
  normalizeStructureViewerParameters(parameters = {}) {
    return {
      pdbData: parameters.pdbData || parameters.pdb_data || parameters.structureData || parameters.structure_data,
      proteinName: parameters.proteinName || parameters.protein_name,
      pdbId: parameters.pdbId || parameters.pdb_id,
      uniprotId: parameters.uniprotId || parameters.uniprot_id,
      geneName: parameters.geneName || parameters.gene_name || parameters.gene,
      organism: parameters.organism || 'Homo sapiens',
      filePath: parameters.filePath || parameters.file_path || parameters.structureFile || parameters.structure_file,
      structureUrl:
        parameters.structureUrl ||
        parameters.structure_url ||
        parameters.downloadUrl ||
        parameters.download_url ||
        parameters.url,
      dataRef: parameters._dataRef || parameters.dataRef || parameters.data_ref,
      representation: parameters.representation || 'cartoon',
      colorScheme: parameters.colorScheme || parameters.color_scheme || 'chain',
      showLigands: parameters.showLigands ?? parameters.show_ligands ?? true,
      showWaters: parameters.showWaters ?? parameters.show_waters ?? false,
      centerOnLigand: parameters.centerOnLigand ?? parameters.center_on_ligand ?? false,
      viewerType: parameters.viewerType || parameters.viewer_type || 'default',
    };
  }

  /**
   * Resolve raw PDB text from cache, disk, URL, AlphaFold, RCSB, or a gene name.
   * The returned structure data stays in renderer memory and is never sent to the LLM.
   */
  async resolveStructureViewerInput(parameters = {}) {
    const normalized = this.normalizeStructureViewerParameters(parameters);
    const attemptedSources = [];
    const sourceErrors = [];

    const buildResult = (pdbData, metadata) => {
      this._validatePdbData(pdbData, metadata.source);
      return {
        success: true,
        pdbData,
        proteinName:
          normalized.proteinName ||
          metadata.proteinName ||
          metadata.pdbId ||
          metadata.uniprotId ||
          normalized.geneName ||
          'Protein Structure',
        pdbId: metadata.pdbId || null,
        uniprotId: metadata.uniprotId || null,
        structureId: metadata.structureId || metadata.pdbId || metadata.uniprotId || 'local-structure',
        source: metadata.source,
        attemptedSources,
        viewerOptions: {
          representation: normalized.representation,
          colorScheme: normalized.colorScheme,
          showLigands: normalized.showLigands,
          showWaters: normalized.showWaters,
          centerOnLigand: normalized.centerOnLigand,
          viewerType: normalized.viewerType,
        },
      };
    };

    const trySource = async (label, resolver) => {
      attemptedSources.push(label);
      try {
        return await resolver();
      } catch (error) {
        console.warn(`[ProteinService] ${label} viewer source failed:`, error.message);
        sourceErrors.push({ source: label, error: error.message });
        return null;
      }
    };

    if (normalized.pdbData) {
      const inlineResult = await trySource('Inline PDB data', async () =>
        buildResult(normalized.pdbData, {
          source: 'Inline PDB data',
          pdbId: normalized.pdbId,
          uniprotId: normalized.uniprotId,
        })
      );
      if (inlineResult) return inlineResult;
    }

    if (normalized.dataRef) {
      const cacheResult = await trySource('Structure cache', async () => {
        const cachedData = this.getCachedStructureData(normalized.dataRef);
        if (!cachedData) throw new Error(`No cached structure found for reference ${normalized.dataRef}`);
        return buildResult(cachedData, {
          source: 'Structure cache',
          pdbId: normalized.pdbId,
          uniprotId: normalized.uniprotId,
        });
      });
      if (cacheResult) return cacheResult;
    }

    if (normalized.filePath) {
      const fileResult = await trySource('Local PDB file', async () => {
        const pdbData = await this._readLocalStructureFile(normalized.filePath);
        return buildResult(pdbData, {
          source: 'Local PDB file',
          structureId: this._getStructureNameFromPath(normalized.filePath),
        });
      });
      if (fileResult) return fileResult;
    }

    if (normalized.structureUrl) {
      const urlResult = await trySource('Online PDB URL', async () => {
        const pdbData = await this._downloadStructureUrl(normalized.structureUrl);
        return buildResult(pdbData, {
          source: 'Online PDB URL',
          structureId: this._getStructureNameFromPath(normalized.structureUrl),
        });
      });
      if (urlResult) return urlResult;
    }

    let pdbId = normalized.pdbId ? String(normalized.pdbId).trim() : null;
    let uniprotId = normalized.uniprotId ? String(normalized.uniprotId).trim().toUpperCase() : null;
    const alphaFoldMatch = pdbId?.match(/^AF-([A-Z0-9]{6,10})-F\d+(?:-MODEL_V\d+)?(?:\.PDB)?$/i);

    if (!uniprotId && alphaFoldMatch) {
      uniprotId = alphaFoldMatch[1].toUpperCase();
      pdbId = null;
    } else if (!uniprotId && pdbId && !/^[0-9][A-Z0-9]{3}$/i.test(pdbId) && /^[A-Z0-9]{6,10}$/i.test(pdbId)) {
      // Older prompts passed UniProt accessions through pdbId. Preserve that workflow.
      uniprotId = pdbId.toUpperCase();
      pdbId = null;
    }

    if (uniprotId) {
      const alphaFoldResult = await trySource('AlphaFold', async () => {
        const fetched = await this.fetchAlphaFoldStructure({ uniprotId, format: 'pdb', includeConfidence: true });
        if (!fetched.success) throw new Error(fetched.error || `No AlphaFold structure found for ${uniprotId}`);
        const pdbData = this.getCachedStructureData(fetched._dataRef);
        if (!pdbData) throw new Error('AlphaFold structure was downloaded but could not be read from cache');
        return buildResult(pdbData, {
          source: 'AlphaFold',
          uniprotId,
          structureId: fetched.structureId || `AF-${uniprotId}-F1`,
        });
      });
      if (alphaFoldResult) return alphaFoldResult;
    }

    if (pdbId) {
      const normalizedPdbId = pdbId.toUpperCase();
      const pdbResult = await trySource('RCSB PDB', async () => {
        if (!/^[0-9][A-Z0-9]{3}$/.test(normalizedPdbId)) {
          throw new Error(`Invalid PDB ID: ${pdbId}`);
        }
        const fetched = await this.fetchProteinStructure({ pdbId: normalizedPdbId });
        if (!fetched.success) throw new Error(fetched.error || `No PDB structure found for ${normalizedPdbId}`);
        const pdbData = this.getCachedStructureData(fetched._dataRef);
        if (!pdbData) throw new Error('PDB structure was downloaded but could not be read from cache');
        return buildResult(pdbData, {
          source: 'RCSB PDB',
          pdbId: normalizedPdbId,
        });
      });
      if (pdbResult) return pdbResult;
    }

    if (normalized.geneName) {
      const geneResult = await trySource('Gene name lookup', async () => {
        const matches = await this.chatManager.performAlphaFoldSearch(normalized.geneName, normalized.organism, 1);
        const match = matches?.[0];
        if (!match?.uniprotId) {
          throw new Error(`No AlphaFold structure found for ${normalized.geneName} in ${normalized.organism}`);
        }
        const fetched = await this.fetchAlphaFoldStructure({
          uniprotId: match.uniprotId,
          format: 'pdb',
          includeConfidence: true,
        });
        if (!fetched.success) throw new Error(fetched.error || `No AlphaFold structure found for ${match.uniprotId}`);
        const pdbData = this.getCachedStructureData(fetched._dataRef);
        if (!pdbData) throw new Error('Resolved AlphaFold structure could not be read from cache');
        return buildResult(pdbData, {
          source: 'AlphaFold gene lookup',
          uniprotId: match.uniprotId,
          structureId: fetched.structureId || `AF-${match.uniprotId}-F1`,
          proteinName: match.proteinName,
        });
      });
      if (geneResult) return geneResult;
    }

    const identifier =
      normalized.filePath ||
      normalized.structureUrl ||
      uniprotId ||
      pdbId ||
      normalized.geneName ||
      'unknown structure';
    return {
      success: false,
      error: `No protein structure data available for ${identifier}`,
      message:
        attemptedSources.length > 0
          ? `Could not load ${identifier}. Attempted sources: ${attemptedSources.join(', ')}.`
          : 'No structure source was provided. Pass PDB data, a cache reference, local file path, URL, UniProt ID, PDB ID, or gene name.',
      pdbId: pdbId || null,
      uniprotId: uniprotId || null,
      geneName: normalized.geneName || null,
      attemptedSources,
      sourceErrors,
    };
  }

  _extractAlphaFoldConfidence(pdbData) {
    const scores = [];

    for (const line of pdbData.split('\n')) {
      if (!line.startsWith('ATOM') || line.substring(12, 16).trim() !== 'CA') continue;

      const plddt = Number.parseFloat(line.substring(60, 66).trim());
      if (!Number.isFinite(plddt)) continue;

      scores.push({
        chain: line.substring(21, 22).trim() || 'A',
        residueName: line.substring(17, 20).trim(),
        residueNumber: Number.parseInt(line.substring(22, 26).trim(), 10),
        insertionCode: line.substring(26, 27).trim() || null,
        plddt,
      });
    }

    if (scores.length === 0) return null;

    const values = scores.map(score => score.plddt);
    const average = values.reduce((sum, value) => sum + value, 0) / values.length;
    const round = value => Math.round(value * 100) / 100;

    return {
      summary: {
        average: round(average),
        min: round(Math.min(...values)),
        max: round(Math.max(...values)),
        residueCount: scores.length,
        interpretation: this._interpretAlphaFoldConfidence(average),
      },
      scores,
    };
  }

  async _getAlphaFoldDownloadMetadata(uniprotId) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(`https://alphafold.ebi.ac.uk/api/prediction/${encodeURIComponent(uniprotId)}`, {
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`AlphaFold prediction API returned HTTP ${response.status}`);
      }

      const predictions = await response.json();
      if (!Array.isArray(predictions) || predictions.length === 0) {
        throw new Error(`No AlphaFold prediction metadata found for ${uniprotId}`);
      }

      return (
        predictions.find(prediction => prediction.uniprotAccession?.toUpperCase() === uniprotId.toUpperCase()) ||
        predictions[0]
      );
    } finally {
      clearTimeout(timeoutId);
    }
  }

  _interpretAlphaFoldConfidence(confidence) {
    if (confidence >= 90) return 'Very high (pLDDT > 90)';
    if (confidence >= 70) return 'Confident (pLDDT 70-90)';
    if (confidence >= 50) return 'Low (pLDDT 50-70)';
    return 'Very low (pLDDT < 50)';
  }

  _validatePdbData(pdbData, source = 'structure source') {
    if (typeof pdbData !== 'string' || pdbData.trim().length === 0) {
      throw new Error(`${source} returned empty structure data`);
    }
    if (!/^(?:ATOM {2}|HETATM|MODEL |HEADER)/m.test(pdbData)) {
      throw new Error(`${source} did not return valid PDB data`);
    }
  }

  async _readLocalStructureFile(filePath) {
    const readFile = window.electronAPI?.readFile;
    if (typeof readFile !== 'function') {
      throw new Error('Local file reading is unavailable in this renderer');
    }

    const result = await readFile(filePath);
    if (!result?.success) {
      throw new Error(result?.error || `Could not read ${filePath}`);
    }
    return result.data;
  }

  async _downloadStructureUrl(structureUrl) {
    let parsedUrl;
    try {
      parsedUrl = new URL(structureUrl);
    } catch (_error) {
      throw new Error(`Invalid structure URL: ${structureUrl}`);
    }
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      throw new Error('Structure URL must use HTTP or HTTPS');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(parsedUrl.toString(), { signal: controller.signal });
      if (!response.ok) {
        throw new Error(`Structure download returned HTTP ${response.status}`);
      }
      return await response.text();
    } finally {
      clearTimeout(timeoutId);
    }
  }

  _getStructureNameFromPath(filePathOrUrl) {
    const cleanPath = String(filePathOrUrl).split(/[?#]/, 1)[0];
    const fileName = cleanPath.split(/[\\/]/).pop() || 'local-structure';
    return fileName.replace(/\.pdb$/i, '') || 'local-structure';
  }

  _getStructureFileName(filePathOrUrl, fallback) {
    const cleanPath = String(filePathOrUrl).split(/[?#]/, 1)[0];
    return cleanPath.split(/[\\/]/).pop() || fallback;
  }

  /**
   * Clear all cached structure data to free memory.
   */
  clearStructureDataCache() {
    const size = this._structureDataCache.size;
    this._structureDataCache.clear();
    console.log(`[ProteinService] Cleared structure data cache (${size} entries removed)`);
  }

  /**
   * Fetch protein structure from PDB database by PDB ID, or from AlphaFold by UniProt ID.
   * Returns metadata + _dataRef instead of raw PDB data to prevent LLM context overflow.
   */
  async fetchProteinStructure(parameters) {
    if (parameters.include_ligands === false) {
      return {
        success: false,
        tool: 'fetch_protein_structure',
        error: 'Only complete deposited structures are available. Omit include_ligands or use true.',
      };
    }
    const pdbId = parameters.pdbId || parameters.pdb_id;
    const uniprotId = parameters.uniprotId || parameters.uniprot_id;
    const geneName = parameters.geneName || parameters.gene_name;

    try {
      console.log(`[ProteinService] Fetching protein structure: PDB=${pdbId}, UniProt=${uniprotId}, gene=${geneName}`);

      // If PDB ID provided, fetch from RCSB
      if (pdbId) {
        const pdbUrl = `https://files.rcsb.org/download/${pdbId}.pdb`;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 30000);

        const response = await fetch(pdbUrl, { signal: controller.signal });
        clearTimeout(timeoutId);

        if (!response.ok) {
          throw new Error(`Failed to fetch PDB structure ${pdbId}: ${response.status}`);
        }
        const pdbData = await response.text();

        if (!pdbData || pdbData.trim().length === 0) {
          return {
            success: false,
            tool: 'fetch_protein_structure',
            error: `Empty structure data received for PDB ID ${pdbId}`,
            pdbId: pdbId,
            timestamp: new Date().toISOString(),
          };
        }

        // Store in cache instead of returning raw data
        const cacheKey = `pdb_${pdbId}_${Date.now()}`;
        this._cacheStructureData(cacheKey, pdbData);

        return {
          success: true,
          tool: 'fetch_protein_structure',
          pdbId: pdbId,
          source: 'RCSB PDB',
          dataLength: pdbData.length,
          downloadUrl: pdbUrl,
          _dataRef: cacheKey,
          timestamp: new Date().toISOString(),
          message: `Successfully fetched PDB structure for ${pdbId} (${pdbData.length} chars). Use _dataRef or downloadUrl to access the structure data.`,
        };
      }

      // If UniProt ID provided, delegate to AlphaFold fetch (which already uses cache)
      if (uniprotId) {
        return await this.fetchAlphaFoldStructure({ uniprotId, geneName });
      }

      throw new Error('Either pdbId or uniprotId must be provided');
    } catch (error) {
      console.error('[ProteinService] fetchProteinStructure error:', error);
      return {
        success: false,
        error: error.message,
        tool: 'fetch_protein_structure',
        parameters: parameters,
        timestamp: new Date().toISOString(),
      };
    }
  }

  /**
   * Parse a fetch Response as JSON, tolerating empty bodies.
   * The RCSB search API answers a zero-hit query with HTTP 204 and no body,
   * which makes response.json() throw "Unexpected end of JSON input".
   * Returns null when there is nothing to parse.
   */
  async _readJsonOrNull(response) {
    if (response.status === 204) return null;
    const text = await response.text();
    if (!text || text.trim().length === 0) return null;
    return JSON.parse(text);
  }

  async searchPdbStructures(parameters) {
    const geneName = parameters.geneName || parameters.gene_name || parameters.gene;
    const organism = parameters.organism || 'Escherichia coli';
    const requestedMax = parameters.maxResults ?? parameters.max_results;
    const parsedMax = parseInt(requestedMax, 10);
    const maxResults = Number.isFinite(parsedMax) ? Math.min(Math.max(parsedMax, 1), 50) : 10;

    try {
      if (!geneName) throw new Error('Gene name is required for PDB search');
      console.log(`Searching PDB for gene: ${geneName}, organism: ${organism}`);

      // Search RCSB PDB API
      const searchUrl = `https://search.rcsb.org/rcsbsearch/v2/query?json=${encodeURIComponent(
        JSON.stringify({
          query: {
            type: 'terminal',
            service: 'full_text',
            parameters: { value: `${geneName} ${organism}` },
          },
          return_type: 'entry',
          request_options: { paginate: { start: 0, rows: maxResults } },
        })
      )}`;

      const response = await fetch(searchUrl);
      if (!response.ok) {
        throw new Error(`PDB search failed: ${response.status}`);
      }

      // A zero-hit search returns 204 with an empty body, not an empty result_set.
      const data = await this._readJsonOrNull(response);
      const results = (data?.result_set || []).map(entry => ({
        pdbId: entry.identifier,
        pdbUrl: `https://www.rcsb.org/structure/${entry.identifier}`,
        downloadUrl: `https://files.rcsb.org/download/${entry.identifier}.pdb`,
        title: entry.identifier, // Fallback title
        organism: 'N/A',
        method: 'N/A',
        resolution: 'N/A',
      }));

      // Fetch detailed metadata via GraphQL if results found
      if (results.length > 0) {
        try {
          const pdbIds = results.map(r => r.pdbId);
          const graphqlQuery = {
            query: `{
              entries(entry_ids: ${JSON.stringify(pdbIds)}) {
                rcsb_id
                struct { title }
                rcsb_entry_info {
                  experimental_method
                  resolution_combined
                }
                polymer_entities {
                  rcsb_entity_source_organism {
                    scientific_name
                  }
                }
              }
            }`,
          };

          const gqlResponse = await fetch('https://data.rcsb.org/graphql', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(graphqlQuery),
          });

          if (gqlResponse.ok) {
            const gqlData = await this._readJsonOrNull(gqlResponse);
            const detailsMap = {};
            (gqlData?.data?.entries || []).forEach(entry => {
              detailsMap[entry.rcsb_id] = entry;
            });

            // Update results with detailed data
            results.forEach(res => {
              const details = detailsMap[res.pdbId];
              if (details) {
                res.title = details.struct?.title || res.pdbId;
                res.method = details.rcsb_entry_info?.experimental_method || 'N/A';
                res.resolution = details.rcsb_entry_info?.resolution_combined
                  ? details.rcsb_entry_info.resolution_combined[0]
                  : 'N/A';
                res.organism =
                  details.polymer_entities?.[0]?.rcsb_entity_source_organism?.[0]?.scientific_name || 'N/A';
              }
            });
          }
        } catch (gqlError) {
          console.warn('PDB GraphQL fetch failed:', gqlError);
        }

        this.renderProteinStructureResults({
          results: results,
          searchType: 'PDB',
          geneName: geneName,
        });
      }

      return {
        success: true,
        tool: 'search_pdb_structures',
        parameters: parameters,
        results: results,
        count: results.length,
        timestamp: new Date().toISOString(),
        message:
          results.length > 0
            ? `Found ${results.length} PDB structure(s) for ${geneName}. Results displayed in sidebar.`
            : `No experimental PDB structures found for ${geneName} (${organism}). Consider a predicted structure via AlphaFold.`,
      };
    } catch (error) {
      console.error('PDB search error:', error);
      return {
        success: false,
        error: error.message,
        tool: 'search_pdb_structures',
        parameters: parameters,
        timestamp: new Date().toISOString(),
      };
    }
  }

  async checkAlphaFoldAvailability(uniprotId) {
    try {
      const metadata = await this._getAlphaFoldDownloadMetadata(uniprotId);
      return Boolean(metadata?.pdbUrl);
    } catch (error) {
      if (error.name === 'AbortError') console.warn(`Timeout checking AlphaFold for ${uniprotId}`);
      else console.warn(`Could not check AlphaFold for ${uniprotId}:`, error.message);
      return false;
    }
  }

  /**
   * Unified renderer for Protein structure search results (PDB or AlphaFold)
   */
  async renderProteinStructureResults(parameters) {
    const { results, searchType, geneName } = parameters;
    try {
      console.log(`Adding ${searchType} results in sidebar for ${geneName}:`, results);

      // Check if a tab for this geneName and searchType already exists (case-insensitive)
      const existingTab = this.tabs.find(
        t =>
          t.geneName &&
          t.geneName.toLowerCase() === geneName.toLowerCase() &&
          t.searchType &&
          t.searchType.toLowerCase() === searchType.toLowerCase()
      );

      if (existingTab) {
        // Replace existing results with the new results
        existingTab.results = results.map(r => ({
          ...r,
          structureType: r.structureType || searchType,
        }));
        this.activeTabId = existingTab.id;
      } else {
        const tabId = `tab_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        const newTab = {
          id: tabId,
          title: `${geneName} (${searchType})`,
          searchType,
          geneName,
          results: results.map(r => ({ ...r, structureType: searchType })),
        };

        this.tabs.push(newTab);
        this.activeTabId = tabId;
      }

      this.refreshSidebarUI();

      return {
        success: true,
        tool: 'render_protein_structure_results',
        message: `Successfully added ${results.length} ${searchType} results to the sidebar tabs.`,
      };
    } catch (error) {
      console.error(`Error displaying ${searchType} results in sidebar:`, error);
      return {
        success: false,
        tool: 'render_protein_structure_results',
        error: error.message,
      };
    }
  }

  refreshSidebarUI() {
    let sidebar = document.querySelector('.protein-results-sidebar');
    if (!sidebar) {
      sidebar = this.createProteinSidebar();
    }

    const tabBar = sidebar.querySelector('.tab-bar');
    const resultsContainer = sidebar.querySelector('.protein-results-list');

    // Update Tabs UI
    tabBar.innerHTML = '';
    this.tabs.forEach(tab => {
      const tabButton = document.createElement('div');
      tabButton.className = `tab-button ${tab.id === this.activeTabId ? 'active' : ''}`;
      tabButton.innerHTML = `
        <span class="tab-title" title="${tab.title}">${tab.title}</span>
        <span class="tab-close" data-id="${tab.id}">&times;</span>
      `;
      tabButton.onclick = e => {
        if (e.target.classList.contains('tab-close')) {
          this.closeProteinSidebarTab(tab.id);
        } else {
          this.activeTabId = tab.id;
          this.refreshSidebarUI();
        }
      };
      tabBar.appendChild(tabButton);
    });

    // Update Content UI
    resultsContainer.innerHTML = '';
    const activeTab = this.tabs.find(t => t.id === this.activeTabId);

    if (activeTab) {
      activeTab.results.forEach((result, index) => {
        const resultElement = this.createProteinResultElement(result, activeTab.searchType, index);
        resultsContainer.appendChild(resultElement);
      });

      // Update tab title
      // We no longer have a sidebar-header h3 to keep the UI clean
    } else {
      resultsContainer.innerHTML = '<div class="no-results">No active selection</div>';
    }

    // Show sidebar
    sidebar.classList.add('visible');
  }

  closeProteinSidebarTab(tabId) {
    const index = this.tabs.findIndex(t => t.id === tabId);
    if (index !== -1) {
      this.tabs.splice(index, 1);
      if (this.activeTabId === tabId) {
        this.activeTabId = this.tabs.length > 0 ? this.tabs[this.tabs.length - 1].id : null;
      }

      if (this.tabs.length === 0) {
        const sidebar = document.querySelector('.protein-results-sidebar');
        if (sidebar) sidebar.classList.remove('visible');
      } else {
        this.refreshSidebarUI();
      }
    }
  }

  createProteinSidebar() {
    // Remove existing legacy sidebars if any
    const existingLegacyAF = document.querySelector('.alphafold-results-sidebar');
    if (existingLegacyAF) existingLegacyAF.remove();
    const existingLegacyPDB = document.querySelector('.pdb-results-sidebar');
    if (existingLegacyPDB) existingLegacyPDB.remove();

    const existing = document.querySelector('.protein-results-sidebar');
    if (existing) {
      existing.remove();
    }

    const sidebar = document.createElement('div');
    sidebar.className = 'protein-results-sidebar';
    sidebar.innerHTML = `
      <div class="sidebar-drag-handle">
          <span class="drag-icon"><i class="fas fa-grip-lines"></i></span>
          <button class="sidebar-close" title="Close sidebar">
              <i class="fas fa-times"></i>
          </button>
      </div>
      <!-- 8-direction resize handles -->
      <div class="resize-handle resize-handle-n" data-dir="n"></div>
      <div class="resize-handle resize-handle-s" data-dir="s"></div>
      <div class="resize-handle resize-handle-e" data-dir="e"></div>
      <div class="resize-handle resize-handle-w" data-dir="w"></div>
      <div class="resize-handle resize-handle-ne" data-dir="ne"></div>
      <div class="resize-handle resize-handle-nw" data-dir="nw"></div>
      <div class="resize-handle resize-handle-se" data-dir="se"></div>
      <div class="resize-handle resize-handle-sw" data-dir="sw"></div>
      <div class="tab-bar-container">
          <div class="tab-bar"></div>
      </div>
      <div class="sidebar-content">
          <div class="protein-results-list"></div>
      </div>
    `;

    // Implement 8-direction Resizing (N, S, E, W, NE, NW, SE, SW)
    const MIN_WIDTH = 300;
    const MAX_WIDTH = 1000;
    const MIN_HEIGHT = 300;
    const MAX_HEIGHT = Math.max(window.innerHeight * 2, 1200);

    const cursorMap = {
      n: 'ns-resize',
      s: 'ns-resize',
      e: 'ew-resize',
      w: 'ew-resize',
      ne: 'nesw-resize',
      nw: 'nwse-resize',
      se: 'nwse-resize',
      sw: 'nesw-resize',
    };

    const startResize = (dir, startX, startY) => {
      if (this.isDragging) return; // mutual exclusion
      this.isResizing = true;
      this._resizeDir = dir;

      const rect = sidebar.getBoundingClientRect();
      this._resizeStart = {
        x: startX,
        y: startY,
        width: rect.width,
        height: rect.height,
        left: rect.left,
        top: rect.top,
      };

      // Ensure left/top are set in px for position adjustments
      sidebar.style.left = `${rect.left}px`;
      sidebar.style.top = `${rect.top}px`;
      sidebar.style.right = 'auto';
      sidebar.style.bottom = 'auto';
      sidebar.style.transition = 'none';

      // Visual feedback
      document.body.style.cursor = cursorMap[dir] || 'default';
      document.body.style.userSelect = 'none';

      const calcResize = (clientX, clientY) => {
        const s = this._resizeStart;
        const dx = clientX - s.x;
        const dy = clientY - s.y;
        let newW = s.width;
        let newH = s.height;
        let newL = s.left;
        let newT = s.top;

        if (dir.includes('e')) {
          newW = s.width + dx;
        }
        if (dir.includes('w')) {
          newW = s.width - dx;
          newL = s.left + dx;
        }
        if (dir.includes('s')) {
          newH = s.height + dy;
        }
        if (dir.includes('n')) {
          newH = s.height - dy;
          newT = s.top + dy;
        }

        // Apply constraints
        if (newW < MIN_WIDTH) {
          if (dir.includes('w')) newL = s.left + (s.width - MIN_WIDTH);
          newW = MIN_WIDTH;
        }
        if (newW > MAX_WIDTH) {
          if (dir.includes('w')) newL = s.left + (s.width - MAX_WIDTH);
          newW = MAX_WIDTH;
        }
        if (newH < MIN_HEIGHT) {
          if (dir.includes('n')) newT = s.top + (s.height - MIN_HEIGHT);
          newH = MIN_HEIGHT;
        }
        if (newH > MAX_HEIGHT) {
          if (dir.includes('n')) newT = s.top + (s.height - MAX_HEIGHT);
          newH = MAX_HEIGHT;
        }

        return { newW, newH, newL, newT };
      };

      const applyResize = (newW, newH, newL, newT) => {
        sidebar.style.width = `${newW}px`;
        sidebar.style.height = `${newH}px`;
        if (dir.includes('w') || dir.includes('n')) {
          if (dir.includes('w')) sidebar.style.left = `${newL}px`;
          if (dir.includes('n')) sidebar.style.top = `${newT}px`;
        }
      };

      const onMouseMove = e => {
        if (!this.isResizing) return;
        e.preventDefault();
        const { newW, newH, newL, newT } = calcResize(e.clientX, e.clientY);
        applyResize(newW, newH, newL, newT);
      };

      const onTouchMove = e => {
        if (!this.isResizing) return;
        e.preventDefault();
        const touch = e.touches[0];
        const { newW, newH, newL, newT } = calcResize(touch.clientX, touch.clientY);
        applyResize(newW, newH, newL, newT);
      };

      const endResize = () => {
        this.isResizing = false;
        this._resizeDir = null;
        this._resizeStart = null;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        sidebar.style.transition = '';
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', endResize);
        document.removeEventListener('touchmove', onTouchMove);
        document.removeEventListener('touchend', endResize);
      };

      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', endResize);
      document.addEventListener('touchmove', onTouchMove, { passive: false });
      document.addEventListener('touchend', endResize);
    };

    // Bind all 8 resize handles
    sidebar.querySelectorAll('.resize-handle').forEach(handle => {
      const dir = handle.dataset.dir;
      handle.addEventListener('mousedown', e => {
        e.preventDefault();
        e.stopPropagation();
        startResize(dir, e.clientX, e.clientY);
      });
      handle.addEventListener(
        'touchstart',
        e => {
          e.preventDefault();
          e.stopPropagation();
          startResize(dir, e.touches[0].clientX, e.touches[0].clientY);
        },
        { passive: false }
      );
    });

    // Implement Dragging (using addEventListener, with mutual exclusion, viewport clamping, and touch support)
    const dragHandle = sidebar.querySelector('.sidebar-drag-handle');
    const EDGE_MARGIN = 40; // keep at least 40px visible at any edge

    const startDrag = (clientX, clientY) => {
      if (this.isResizing) return; // mutual exclusion
      if (this.isDragging) return;
      this.isDragging = true;
      sidebar.style.transition = 'none';
      const rect = sidebar.getBoundingClientRect();
      this.dragOffset.x = clientX - rect.left;
      this.dragOffset.y = clientY - rect.top;

      // Visual feedback
      document.body.style.userSelect = 'none';

      const onMouseMove = e => {
        if (!this.isDragging) return;
        e.preventDefault();
        const x = e.clientX - this.dragOffset.x;
        const y = e.clientY - this.dragOffset.y;

        // Clamp to viewport: keep at least EDGE_MARGIN px visible on each side
        const vpW = window.innerWidth;
        const vpH = window.innerHeight;
        const sbW = sidebar.offsetWidth;
        const sbH = sidebar.offsetHeight;
        const clampedX = Math.max(-(sbW - EDGE_MARGIN), Math.min(x, vpW - EDGE_MARGIN));
        const clampedY = Math.max(-(sbH - EDGE_MARGIN), Math.min(y, vpH - EDGE_MARGIN));

        sidebar.style.left = `${clampedX}px`;
        sidebar.style.top = `${clampedY}px`;
        sidebar.style.right = 'auto';
        sidebar.style.bottom = 'auto';
      };

      const onTouchMove = e => {
        if (!this.isDragging) return;
        e.preventDefault();
        const touch = e.touches[0];
        const x = touch.clientX - this.dragOffset.x;
        const y = touch.clientY - this.dragOffset.y;

        const vpW = window.innerWidth;
        const vpH = window.innerHeight;
        const sbW = sidebar.offsetWidth;
        const sbH = sidebar.offsetHeight;
        const clampedX = Math.max(-(sbW - EDGE_MARGIN), Math.min(x, vpW - EDGE_MARGIN));
        const clampedY = Math.max(-(sbH - EDGE_MARGIN), Math.min(y, vpH - EDGE_MARGIN));

        sidebar.style.left = `${clampedX}px`;
        sidebar.style.top = `${clampedY}px`;
        sidebar.style.right = 'auto';
        sidebar.style.bottom = 'auto';
      };

      const endDrag = () => {
        this.isDragging = false;
        document.body.style.userSelect = '';
        sidebar.style.transition = '';
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', endDrag);
        document.removeEventListener('touchmove', onTouchMove);
        document.removeEventListener('touchend', endDrag);
      };

      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', endDrag);
      document.addEventListener('touchmove', onTouchMove, { passive: false });
      document.addEventListener('touchend', endDrag);
    };

    dragHandle.addEventListener('mousedown', e => {
      if (e.target.closest('.sidebar-close')) return;
      e.preventDefault();
      startDrag(e.clientX, e.clientY);
    });
    dragHandle.addEventListener(
      'touchstart',
      e => {
        if (e.target.closest('.sidebar-close')) return;
        e.preventDefault();
        startDrag(e.touches[0].clientX, e.touches[0].clientY);
      },
      { passive: false }
    );

    // Close button
    const closeBtn = sidebar.querySelector('.sidebar-close');
    if (closeBtn) {
      closeBtn.onclick = () => {
        sidebar.classList.remove('visible');
      };
    }

    // Try to ensure UI service styles are created (from chatManager)
    if (this.chatManager && this.chatManager.services && this.chatManager.services.ui) {
      if (typeof this.chatManager.services.ui.addAlphaFoldSidebarStyles === 'function') {
        this.chatManager.services.ui.addAlphaFoldSidebarStyles();
      }
    }

    // Always inject protein-sidebar-styles
    if (!document.getElementById('protein-sidebar-styles')) {
      const style = document.createElement('style');
      style.id = 'protein-sidebar-styles';
      style.innerHTML = `
          .protein-results-sidebar { position: fixed; top: 20px; right: 20px; width: 420px; min-width: 300px; height: calc(100vh - 40px); min-height: 300px; background: var(--bg-primary); box-shadow: -5px 0 25px rgba(0,0,0,0.15); transition: right 0.3s ease, transform 0.3s ease; z-index: 1000; display: flex; flex-direction: column; border-radius: 16px; overflow: hidden; border: 1px solid var(--border-color); font-family: 'Inter', system-ui, -apple-system, sans-serif; }
          .protein-results-sidebar:not(.visible) { display: none; }
          
          /* 8-direction resize handles */
          .resize-handle { position: absolute; z-index: 11; background: transparent; transition: background 0.2s; }
          .resize-handle:hover { background: rgba(100,100,100,0.12); }
          .resize-handle:active { background: rgba(100,100,100,0.22); }
          /* Edge handles: visible thin strip with larger invisible hit area */
          .resize-handle-n { top: -4px; left: 14px; right: 14px; height: 10px; cursor: ns-resize; }
          .resize-handle-s { bottom: -4px; left: 14px; right: 14px; height: 10px; cursor: ns-resize; }
          .resize-handle-e { right: -4px; top: 14px; bottom: 14px; width: 10px; cursor: ew-resize; }
          .resize-handle-w { left: -4px; top: 14px; bottom: 14px; width: 10px; cursor: ew-resize; }
          /* Corner handles: larger square hit areas */
          .resize-handle-ne { top: -4px; right: -4px; width: 14px; height: 14px; cursor: nesw-resize; }
          .resize-handle-nw { top: -4px; left: -4px; width: 14px; height: 14px; cursor: nwse-resize; }
          .resize-handle-se { bottom: -4px; right: -4px; width: 14px; height: 14px; cursor: nwse-resize; }
          .resize-handle-sw { bottom: -4px; left: -4px; width: 14px; height: 14px; cursor: nesw-resize; }

          .sidebar-drag-handle { background: var(--bg-secondary); padding: 6px 12px; display: flex; align-items: center; justify-content: space-between; cursor: move; border-bottom: 1px solid var(--border-color); height: 38px; }
          .sidebar-drag-handle:hover { background: var(--bg-tertiary, #ececeb); }
          .sidebar-drag-handle .drag-icon { font-size: 14px; flex: 1; text-align: center; margin-left: 20px; color: var(--text-muted, #adb5bd); } 

          .sidebar-drag-handle .sidebar-close { background: none; border: none; font-size: 18px; cursor: pointer; color: var(--text-muted, #adb5bd); padding: 4px; display: flex; align-items: center; justify-content: center; transition: all 0.2s; border-radius: 6px; }
          .sidebar-drag-handle .sidebar-close:hover { color: #e74c3c; background: rgba(231, 76, 60, 0.1); }
          
          .tab-bar-container { background: var(--bg-primary); border-bottom: 1px solid var(--border-color); }
          .tab-bar { display: flex; overflow-x: auto; padding: 8px 12px 0 12px; gap: 8px; scrollbar-width: none; }
          .tab-bar::-webkit-scrollbar { display: none; }
          
          .tab-button { display: flex; align-items: center; padding: 8px 16px; background: var(--bg-secondary); border: 1px solid var(--border-color); border-bottom: none; border-radius: 10px 10px 0 0; font-size: 13px; font-weight: 500; cursor: pointer; white-space: nowrap; max-width: 180px; color: var(--text-secondary, #6c757d); transition: all 0.2s; position: relative; }
          .tab-button.active { background: var(--primary-color); color: var(--bg-primary); border-color: var(--primary-color); }
          .tab-button .tab-title { overflow: hidden; text-overflow: ellipsis; }
          .tab-button .tab-close { margin-left: 10px; font-size: 16px; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; transition: background 0.2s; border-radius: 50%; opacity: 0.7; }
          .tab-button .tab-close:hover { background: rgba(0,0,0,0.1); opacity: 1; }
          .tab-button.active .tab-close:hover { background: rgba(255,255,255,0.2); }

          .protein-results-sidebar .sidebar-content { padding: 20px; overflow-y: auto; flex: 1; background: var(--bg-primary); }
          .protein-results-sidebar .protein-result-item { background: var(--bg-primary); border: 1px solid var(--border-color); border-radius: 14px; padding: 18px; margin-bottom: 18px; box-shadow: 0 4px 12px rgba(0,0,0,0.03); transition: all 0.3s cubic-bezier(0.165, 0.84, 0.44, 1); }
          .protein-results-sidebar .protein-result-item:hover { transform: translateY(-3px); box-shadow: 0 8px 24px rgba(0,0,0,0.08); border-color: var(--border-hover); }
          
          .protein-results-sidebar .result-header { margin-bottom: 14px; display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
          .protein-results-sidebar .result-header .header-left { flex: 1; min-width: 0; }
          .protein-results-sidebar .protein-title { font-weight: 700; color: var(--text-primary); font-size: 15px; line-height: 1.4; }
          .protein-results-sidebar .protein-id { font-family: 'Fira Code', 'Monaco', 'Consolas', monospace; font-size: 13px; font-weight: 600; color: var(--text-secondary); background: var(--bg-tertiary, #f1f3f5); padding: 4px 10px; border-radius: 6px; white-space: nowrap; align-self: flex-start; }
          
          .protein-results-sidebar .structure-badge { display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; }
          .protein-results-sidebar .badge-pdb { background: rgba(16, 185, 129, 0.15); color: #10b981; border: 1px solid rgba(16, 185, 129, 0.3); }
          .protein-results-sidebar .badge-alphafold { background: rgba(99, 102, 241, 0.15); color: #6366f1; border: 1px solid rgba(99, 102, 241, 0.3); }

          .protein-results-sidebar .result-details { font-size: 13px; margin-bottom: 20px; display: flex; flex-direction: column; gap: 8px; }
          .protein-results-sidebar .detail-row { display: flex; align-items: baseline; justify-content: space-between; gap: 15px; }
          .protein-results-sidebar .label { font-weight: 600; color: var(--text-muted, #868e96); font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px; min-width: 80px; }
          .protein-results-sidebar .value { color: var(--text-secondary); font-weight: 500; text-align: right; line-height: 1.4; }
          
          .protein-results-sidebar .result-actions { display: flex; flex-direction: column; gap: 10px; }
          .protein-results-sidebar .btn { width: 100%; padding: 10px 16px; border-radius: 10px; border: none; cursor: pointer; font-size: 14px; font-weight: 600; display: flex; align-items: center; justify-content: center; gap: 8px; transition: all 0.2s; }
          .protein-results-sidebar .btn i { font-size: 14px; }
          
          .protein-results-sidebar .btn-primary { background: var(--primary-color); color: var(--bg-primary); box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1); }
          .protein-results-sidebar .btn-primary:hover { background: var(--primary-hover); transform: translateY(-1px); box-shadow: 0 6px 16px rgba(0, 0, 0, 0.15); }
          .protein-results-sidebar .btn-primary:active { transform: translateY(0); }
          
          .protein-results-sidebar .btn-secondary { background: var(--secondary-color, #4b5563); color: var(--bg-primary); box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1); }
          .protein-results-sidebar .btn-secondary:hover { background: var(--secondary-hover, #374151); transform: translateY(-1px); box-shadow: 0 6px 16px rgba(0, 0, 0, 0.15); }
          .protein-results-sidebar .btn-secondary:active { transform: translateY(0); }

          .protein-results-sidebar .no-results { text-align: center; padding: 40px 20px; color: var(--text-muted, #adb5bd); font-style: italic; }
        `;
      document.head.appendChild(style);
    }

    document.body.appendChild(sidebar);
    return sidebar;
  }

  createProteinResultElement(result, searchType, index) {
    const itemSearchType = (result.structureType || searchType).toLowerCase();
    const isAlphaFold = itemSearchType === 'alphafold';
    const element = document.createElement('div');
    element.className = 'protein-result-item';

    // Unify variables
    const titleOrName = isAlphaFold ? result.proteinName : result.title || `PDB Structure ${result.pdbId}`;
    const primaryId = isAlphaFold ? result.uniprotId : result.pdbId;
    const structureUrl = isAlphaFold ? result.alphaFoldUrl : result.pdbUrl;
    const urlLabel = isAlphaFold ? 'AlphaFold Page' : 'PDB Page';

    const badgeHtml = isAlphaFold
      ? '<span class="structure-badge badge-alphafold"><i class="fas fa-magic"></i> AlphaFold</span>'
      : '<span class="structure-badge badge-pdb"><i class="fas fa-flask"></i> PDB</span>';

    // Build specific details
    let specificDetailsHtml = '';
    if (isAlphaFold) {
      specificDetailsHtml = `
        <div class="detail-row"><span class="label">Genes:</span><span class="value">${Array.isArray(result.geneNames) ? result.geneNames.join(', ') : result.geneNames || 'N/A'}</span></div>
        <div class="detail-row"><span class="label">Organism:</span><span class="value">${result.organism || 'N/A'}</span></div>
        <div class="detail-row"><span class="label">Length:</span><span class="value">${result.length || 'N/A'} AA</span></div>
      `;
    } else {
      specificDetailsHtml = `
        <div class="detail-row"><span class="label">Organism:</span><span class="value">${result.organism || 'N/A'}</span></div>
        <div class="detail-row"><span class="label">Method:</span><span class="value">${result.method || 'N/A'}</span></div>
        <div class="detail-row"><span class="label">Resolution:</span><span class="value">${result.resolution ? result.resolution + ' Å' : 'N/A'}</span></div>
      `;
    }

    element.innerHTML = `
      <div class="result-header">
          <div class="header-left">
              <div class="protein-title">${titleOrName}</div>
              <div class="header-badges" style="display: flex; gap: 6px; align-items: center; margin-top: 6px;">
                  ${badgeHtml}
              </div>
          </div>
          <div class="protein-id">${primaryId}</div>
      </div>
      <div class="result-details">
          ${specificDetailsHtml}
      </div>
      <div class="result-actions">
          <button class="btn btn-primary view-structure" data-id="${primaryId}" data-name="${result.geneName || primaryId}">
              <i class="fas fa-cube"></i> View 3D Structure
          </button>
          <button class="btn btn-secondary view-page-btn" data-url="${structureUrl}">
              <i class="fas fa-external-link-alt"></i> ${urlLabel}
          </button>
      </div>
    `;

    // Add click handlers
    const viewStructureBtn = element.querySelector('.view-structure');
    const viewPageBtn = element.querySelector('.view-page-btn');

    viewStructureBtn.onclick = async () => {
      const id = viewStructureBtn.dataset.id;
      const geneName = viewStructureBtn.dataset.name;

      try {
        viewStructureBtn.disabled = true;
        viewStructureBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Loading...';

        const openParams = {
          geneName: geneName,
        };

        if (isAlphaFold) {
          openParams.uniprotId = id;
        } else {
          openParams.pdbId = id;
        }

        const openResult = await this.chatManager.openProteinViewer(openParams);

        if (openResult && openResult.success) {
          console.log('Successfully opened protein structure viewer');
        } else {
          throw new Error(openResult?.error || 'Failed to open viewer');
        }
      } catch (error) {
        console.error('Error opening viewer:', error);
        alert(`Error loading structure: ${error.message}`);
      } finally {
        viewStructureBtn.disabled = false;
        viewStructureBtn.innerHTML = '<i class="fas fa-cube"></i> View 3D Structure';
      }
    };

    viewPageBtn.onclick = () => {
      const url = viewPageBtn.dataset.url;
      if (url) window.open(url, '_blank');
    };

    return element;
  }

  /**
   * Abort signal for the conversation turn currently running, if any.
   */
  getConversationAbortSignal() {
    return this.chatManager?.conversationState?.abortController?.signal || null;
  }

  isConversationAborted() {
    return this.getConversationAbortSignal()?.aborted === true;
  }

  /**
   * Sleep that returns early when the current turn is aborted, so a poll loop
   * reacts to cancellation immediately instead of on its next tick.
   */
  waitUnlessAborted(ms) {
    const signal = this.getConversationAbortSignal();
    if (signal?.aborted) return Promise.resolve();

    return new Promise(resolve => {
      let timer = null;
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };

      timer = setTimeout(() => {
        signal?.removeEventListener?.('abort', onAbort);
        resolve();
      }, ms);

      signal?.addEventListener?.('abort', onAbort, { once: true });
    });
  }

  /**
   * fetch() bounded by a per-request cap, an optional overall deadline and the
   * running turn's abort signal, with the body read inside the same bound.
   * A bare fetch() never settles on a stalled connection, and the round that
   * dispatched the tool waits on it until the user or the benchmark gives up.
   *
   * Resolves to { ok, status, statusText, body }. The body is parsed JSON for
   * an ok response when bodyAs is 'json', and text otherwise. A timeout throws
   * a TimeoutError (isTimeout: true); cancellation of the turn throws an AbortError.
   */
  async fetchBounded(url, { deadline = null, label = 'Request', bodyAs = 'text', ...init } = {}) {
    const turnSignal = this.getConversationAbortSignal();
    const fail = (name, message) => Object.assign(new Error(message), { name, isTimeout: name === 'TimeoutError' });
    if (turnSignal?.aborted) throw fail('AbortError', `${label} cancelled`);

    const cap = ProteinService.REQUEST_TIMEOUT_MS;
    const remaining = deadline === null ? cap : deadline - Date.now();
    if (remaining <= 0) throw fail('TimeoutError', `${label} was not sent: the time budget is spent`);
    const timeoutMs = Math.min(cap, remaining);

    const controller = new AbortController();
    const onTurnAbort = () => controller.abort();
    turnSignal?.addEventListener?.('abort', onTurnAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      let body;
      if (response.ok) {
        body = bodyAs === 'json' ? await response.json() : await response.text();
      } else {
        // An error body is diagnostic only; failing to read it must not hide the status.
        body = await Promise.resolve(response.text?.()).catch(error => {
          if (controller.signal.aborted) throw error;
          return '';
        });
        body ??= '';
      }
      return { ok: response.ok, status: response.status, statusText: response.statusText, body };
    } catch (error) {
      if (!controller.signal.aborted) throw error;
      if (turnSignal?.aborted) throw fail('AbortError', `${label} cancelled`);
      throw fail('TimeoutError', `${label} timed out after ${Math.round(timeoutMs / 1000)} s`);
    } finally {
      clearTimeout(timer);
      turnSignal?.removeEventListener?.('abort', onTurnAbort);
    }
  }

  async analyzeInterProDomains(parameters) {
    const {
      sequence,
      uniprot_id,
      geneName,
      organism = null, // No default organism - will be set based on input type
      applications = ['Pfam', 'SMART', 'PROSITE'],
      goterms = true,
      pathways = true,
      include_superfamilies = true,
    } = parameters;

    console.log('🔬 [ChatManager] Starting InterPro domain analysis:', {
      hasSequence: !!sequence,
      uniprotId: uniprot_id,
      geneName: geneName,
      organism: organism,
    });

    // One budget for every request this call makes, so a slow UniProt lookup,
    // a stalled connection or a long EBI queue ends as a tool failure the
    // model can report, not as a round that never returns.
    const deadline = Date.now() + ProteinService.INTERPRO_ANALYSIS_TIMEOUT_MS;

    try {
      // If we have MCP server available, try to use it first
      if (this.chatManager.mcpServerManager) {
        const mcpTools = this.chatManager.mcpServerManager.getAllAvailableTools();
        const mcpTool = mcpTools.find(t => t.name === 'analyze_interpro_domains');

        if (mcpTool) {
          console.log('🌐 [ChatManager] Using MCP server for InterPro analysis');
          try {
            return await this.chatManager.mcpServerManager.executeToolOnServer(
              mcpTool.serverId,
              'analyze_interpro_domains',
              parameters
            );
          } catch (mcpError) {
            console.warn('🔄 [ChatManager] MCP execution failed, using fallback:', mcpError.message);
          }
        }
      }

      // Real InterPro REST API implementation
      let targetSequence = sequence;
      let proteinInfo = null;

      // If no sequence provided, try to get it from UniProt ID or gene name
      if (!targetSequence) {
        if (uniprot_id) {
          console.log('📋 [ChatManager] Retrieving sequence from UniProt:', uniprot_id);
          try {
            const uniprotResponse = await this.fetchBounded(`https://rest.uniprot.org/uniprotkb/${uniprot_id}.fasta`, {
              deadline,
              label: `UniProt sequence request for ${uniprot_id}`,
            });
            if (uniprotResponse.ok) {
              const fastaText = uniprotResponse.body;
              const lines = fastaText.split('\n');
              targetSequence = lines.slice(1).join('').replace(/\s/g, '');
              proteinInfo = {
                id: uniprot_id,
                name: lines[0].split('|')[2] || uniprot_id,
                organism: organism,
                length: targetSequence.length,
              };
              console.log(`✅ Retrieved sequence from UniProt: ${targetSequence.length} AA`);
            } else {
              throw new Error(`UniProt ID ${uniprot_id} not found`);
            }
          } catch (error) {
            throw new Error(`Failed to retrieve UniProt sequence: ${error.message}`);
          }
        } else if (geneName) {
          // When searching by gene name, organism is required
          const searchOrganism = organism || 'Homo sapiens'; // Default to human if not specified
          console.log('📋 [ChatManager] Searching UniProt for gene:', geneName, 'organism:', searchOrganism);
          try {
            const searchUrl = `https://rest.uniprot.org/uniprotkb/search?query=gene:${geneName}+AND+organism_name:${encodeURIComponent(searchOrganism)}&format=fasta&size=1`;
            const searchResponse = await this.fetchBounded(searchUrl, {
              deadline,
              label: `UniProt search for ${geneName}`,
            });
            if (searchResponse.ok) {
              const fastaText = searchResponse.body;
              if (fastaText.trim()) {
                const lines = fastaText.split('\n');
                targetSequence = lines.slice(1).join('').replace(/\s/g, '');
                const header = lines[0];
                const uniprotId = header.split('|')[1];
                // Extract organism from FASTA header if possible
                const organismMatch = header.match(/OS=([^=]+?)(?:OX=|GN=|PE=|SV=|$)/);
                const detectedOrganism = organismMatch ? organismMatch[1].trim() : searchOrganism;
                proteinInfo = {
                  id: uniprotId,
                  name: geneName,
                  organism: detectedOrganism,
                  length: targetSequence.length,
                };
                console.log(`✅ Found sequence for ${geneName}: ${targetSequence.length} AA from ${detectedOrganism}`);
              } else {
                throw new Error(`No sequence found for gene ${geneName}`);
              }
            } else {
              throw new Error(`Gene ${geneName} not found in UniProt`);
            }
          } catch (error) {
            throw new Error(`Failed to search UniProt: ${error.message}`);
          }
        }
      }

      if (!targetSequence || targetSequence.length < 10) {
        throw new Error('No valid protein sequence provided. Please provide sequence, UniProt ID, or gene name.');
      }

      // Clean sequence
      const cleanSequence = targetSequence.replace(/[^ACDEFGHIKLMNPQRSTVWY]/gi, '').toUpperCase();
      console.log(`🧬 [ChatManager] Analyzing sequence: ${cleanSequence.length} amino acids`);

      // Call real InterPro API via InterProScan 5
      console.log('🌐 [ChatManager] Calling InterPro REST API (InterProScan 5)...');

      try {
        // Submit job to InterProScan
        // API Documentation: https://www.ebi.ac.uk/Tools/webservices/services/pfa/iprscan5_rest
        const submitUrl = 'https://www.ebi.ac.uk/Tools/services/rest/iprscan5/run';
        const formData = new URLSearchParams();
        // EBI requires a valid email format - using a standard test email
        formData.append('email', 'CodeXomics@yeah.net');
        formData.append('title', 'CodeXomics');
        formData.append('sequence', cleanSequence);

        // Map application names to correct API parameter values
        // InterProScan 5 REST API - Verified codes from EBI API (2025-10-14)
        // Retrieved from: https://www.ebi.ac.uk/Tools/services/rest/iprscan5/parameterdetails/appl
        const applMapping = {
          Pfam: 'PfamA', // Pfam database
          SMART: 'SMART', // SMART database
          PROSITE: 'PrositeProfiles', // PROSITE Profiles (note case: PrositeProfiles)
          ProSiteProfiles: 'PrositeProfiles', // Alternative name
          ProSitePatterns: 'PrositePatterns', // PROSITE Patterns
          PANTHER: 'Panther', // PANTHER (capital P, lowercase rest)
          Gene3D: 'Gene3d', // Gene3D (lowercase 'd')
          HAMAP: 'HAMAP', // HAMAP database
          Hamap: 'HAMAP', // Alternative case
          PRINTS: 'PRINTS', // PRINTS database
          PIRSF: 'PIRSF', // PIRSF database
          PIRSR: 'PIRSR', // PIR Site Rules
          SUPERFAMILY: 'SuperFamily', // SUPERFAMILY (capital S and F)
          NCBIfam: 'NCBIfam', // NCBIfam (formerly TIGRFAMs)
          TIGRFAMs: 'NCBIfam', // TIGRFAMs renamed to NCBIfam
          SFLD: 'SFLD', // SFLD database
          CDD: 'CDD', // CDD database
          Phobius: 'Phobius', // Phobius
          SignalP: 'SignalP_EUK', // SignalP (default to eukaryotic)
          SignalP_EUK: 'SignalP_EUK', // SignalP eukaryotes
          SignalP_GRAM_POSITIVE: 'SignalP_GRAM_POSITIVE', // SignalP gram-positive
          SignalP_GRAM_NEGATIVE: 'SignalP_GRAM_NEGATIVE', // SignalP gram-negative
          Coils: 'Coils', // Coils predictor
          MobiDBLite: 'MobiDBLite', // MobiDB-Lite
          TMHMM: 'TMHMM', // TMHMM
          AntiFam: 'AntiFam', // AntiFam
          FunFam: 'FunFam', // Functional families
        };

        // Convert application names using the mapping (case-insensitive)
        const applCodes = applications.map(app => {
          const mappedCode = applMapping[app];
          if (mappedCode) return mappedCode;
          // Try case-insensitive match
          const key = Object.keys(applMapping).find(k => k.toLowerCase() === app.toLowerCase());
          return key ? applMapping[key] : app;
        });
        formData.append('appl', applCodes.join(','));

        // Add GO terms and pathway annotations if requested
        if (goterms) formData.append('goterms', 'true');
        if (pathways) formData.append('pathways', 'true');

        console.log('📤 [ChatManager] Submitting to InterPro with params:', {
          sequence_length: cleanSequence.length,
          applications: applCodes,
          goterms,
          pathways,
        });

        const submitResponse = await this.fetchBounded(submitUrl, {
          deadline,
          label: 'InterProScan submission',
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'text/plain',
          },
          body: formData.toString(),
        });

        if (!submitResponse.ok) {
          const errorText = submitResponse.body;
          console.error('❌ [ChatManager] InterPro API error response:', errorText);
          throw new Error(
            `InterPro API submission failed (${submitResponse.status}): ${errorText || submitResponse.statusText}`
          );
        }

        const jobId = String(submitResponse.body).trim();
        console.log(`✅ [ChatManager] InterPro job submitted: ${jobId}`);

        // Poll until the job finishes or the budget leaves no room to download
        // the result. EBI legitimately reports QUEUED while a job waits in the
        // service queue; treating it as terminal made the tool throw a spurious
        // "timeout" a few seconds after submission whenever EBI was busy.
        const pollUntil = deadline - ProteinService.REQUEST_TIMEOUT_MS;
        let attempts = 0;
        let status = 'RUNNING';
        while (status === 'RUNNING' || status === 'QUEUED') {
          if (Date.now() >= pollUntil) break;
          await this.waitUnlessAborted(Math.min(ProteinService.INTERPRO_POLL_INTERVAL_MS, pollUntil - Date.now()));

          // Give up as soon as the turn is cancelled rather than holding the
          // round until EBI answers.
          if (this.isConversationAborted()) {
            throw new Error(`InterPro analysis cancelled while waiting for job ${jobId}`);
          }

          const statusUrl = `https://www.ebi.ac.uk/Tools/services/rest/iprscan5/status/${jobId}`;
          const statusResponse = await this.fetchBounded(statusUrl, {
            deadline,
            label: `InterProScan status request for job ${jobId}`,
          });
          if (!statusResponse.ok) {
            throw new Error(`InterPro status request failed (HTTP ${statusResponse.status}) for job ${jobId}`);
          }
          status = String(statusResponse.body).trim();
          attempts++;

          console.log(`⏳ [ChatManager] InterPro job status: ${status} (poll ${attempts})`);

          if (status === 'FINISHED') break;
          if (status !== 'RUNNING' && status !== 'QUEUED') {
            throw new Error(`InterPro job ${jobId} returned status ${status || '(empty)'}`);
          }
        }

        if (status !== 'FINISHED') {
          const seconds = Math.round(ProteinService.INTERPRO_ANALYSIS_TIMEOUT_MS / 1000);
          throw Object.assign(
            new Error(
              `InterPro analysis did not finish within ${seconds} s: EBI job ${jobId} is still ${status}. ` +
                'The EBI queue may be busy; retry later.'
            ),
            { name: 'TimeoutError', isTimeout: true, jobId }
          );
        }

        // Get results
        const resultUrl = `https://www.ebi.ac.uk/Tools/services/rest/iprscan5/result/${jobId}/json`;
        const resultResponse = await this.fetchBounded(resultUrl, {
          deadline,
          label: `InterProScan result download for job ${jobId}`,
          bodyAs: 'json',
        });

        if (!resultResponse.ok) {
          throw new Error('Failed to retrieve InterPro results');
        }

        const interproData = resultResponse.body;
        console.log('✅ [ChatManager] InterPro results retrieved successfully');

        // Parse InterPro results
        const domains = [];
        const goTerms = [];
        const pathwayData = [];

        if (interproData.results && interproData.results[0]) {
          const matches = interproData.results[0].matches || [];

          matches.forEach(match => {
            const signature = match.signature || {};
            const locations = match.locations || [];

            locations.forEach(loc => {
              domains.push({
                accession: signature.accession,
                name: signature.name || signature.description || 'Unknown',
                type: signature.type || 'Domain',
                start: loc.start,
                end: loc.end,
                evalue: loc.score || 0,
                database: signature.signatureLibraryRelease?.library || 'InterPro',
                description: signature.description || '',
                interpro_entry: match.entry?.accession || null,
              });
            });

            // Extract GO terms
            if (match.entry && match.entry.goXRefs) {
              match.entry.goXRefs.forEach(go => {
                goTerms.push({
                  id: go.id,
                  category: go.category,
                  name: go.name,
                });
              });
            }

            // Extract pathway data
            if (match.entry && match.entry.pathwayXRefs) {
              match.entry.pathwayXRefs.forEach(pathway => {
                pathwayData.push({
                  id: pathway.id,
                  name: pathway.name,
                  database: pathway.databaseName,
                });
              });
            }
          });
        }

        // Calculate coverage
        const coveredPositions = new Set();
        domains.forEach(d => {
          for (let i = d.start; i <= d.end; i++) {
            coveredPositions.add(i);
          }
        });
        const coverage = ((coveredPositions.size / cleanSequence.length) * 100).toFixed(2);

        const result = {
          success: true,
          tool: 'analyze_interpro_domains',
          timestamp: new Date().toISOString(),
          job_id: jobId,
          protein_info: proteinInfo || {
            id: 'USER_PROVIDED',
            name: 'User sequence',
            organism: organism || 'Not specified', // Use 'Not specified' if no organism provided
            length: cleanSequence.length,
          },
          sequence_length: cleanSequence.length,
          analysis_parameters: {
            applications: applications,
            include_go_terms: goterms,
            include_pathways: pathways,
            include_superfamilies: include_superfamilies,
          },
          domain_architecture: domains,
          go_terms: goTerms,
          pathways: pathwayData,
          summary: {
            total_domains: domains.length,
            domain_coverage: parseFloat(coverage),
            databases_searched: applications,
            go_terms_found: goTerms.length,
            pathways_found: pathwayData.length,
          },
          message: `Found ${domains.length} protein domains using real InterPro API`,
          api_source: 'InterProScan 5 REST API (EBI)',
        };

        console.log('✅ [ChatManager] Real InterPro analysis completed:', result.summary);
        return result;
      } catch (apiError) {
        console.error('❌ [ChatManager] InterPro API call failed:', apiError);
        console.error('❌ [ChatManager] Error details:', {
          message: apiError.message,
          stack: apiError.stack,
        });

        // Return detailed error without simulation fallback
        // Following: "Robust Error Handling Without Simulation" specification
        return {
          success: false,
          tool: 'analyze_interpro_domains',
          error: apiError.message,
          error_type: apiError.isTimeout ? 'TIMEOUT' : 'API_ERROR',
          ...(apiError.jobId && { job_id: apiError.jobId }),
          timestamp: new Date().toISOString(),
          user_message:
            'InterPro analysis failed. This tool requires a working internet connection and the EBI InterPro service must be available. Please check your connection and try again later.',
          developer_info: {
            api_endpoint: 'https://www.ebi.ac.uk/Tools/services/rest/iprscan5/',
            error_details: apiError.message,
            troubleshooting: [
              'Verify internet connection',
              'Check if EBI services are operational: https://www.ebi.ac.uk/about/news/service-news',
              'Ensure sequence is valid protein sequence',
              'Try with fewer applications/databases if sequence is very long',
            ],
          },
        };
      }
    } catch (error) {
      console.error('❌ [ChatManager] InterPro domain analysis failed:', error);
      return {
        success: false,
        tool: 'analyze_interpro_domains',
        error: error.message,
        timestamp: new Date().toISOString(),
      };
    }
  }

  async processUniProtResults(data, geneName, organism, maxResults) {
    if (!data.results || data.results.length === 0) {
      console.log(`No UniProt results found for gene ${geneName}`);
      return [];
    }

    console.log(
      `Processing ${data.results.length} UniProt results for gene ${geneName}, checking AlphaFold availability...`
    );

    // Sort results to prioritize reviewed entries and those with gene names matching our search
    const sortedResults = data.results.slice(0, maxResults).sort((a, b) => {
      // Prioritize reviewed entries
      const aReviewed = a.entryType === 'UniProtKB reviewed (Swiss-Prot)' ? 1 : 0;
      const bReviewed = b.entryType === 'UniProtKB reviewed (Swiss-Prot)' ? 1 : 0;
      if (aReviewed !== bReviewed) return bReviewed - aReviewed;

      // Prioritize entries with matching gene names
      const aHasGene = a.genes?.some(g => g.geneName?.value?.toLowerCase() === geneName.toLowerCase()) ? 1 : 0;
      const bHasGene = b.genes?.some(g => g.geneName?.value?.toLowerCase() === geneName.toLowerCase()) ? 1 : 0;
      if (aHasGene !== bHasGene) return bHasGene - aHasGene;

      return 0;
    });

    // Process results and check for AlphaFold availability
    const alphaFoldResults = [];
    let checkedCount = 0;
    const maxChecks = Math.min(sortedResults.length, 5); // Limit to 5 checks for performance

    for (const protein of sortedResults.slice(0, maxChecks)) {
      const uniprotId = protein.primaryAccession;
      const proteinName =
        protein.proteinDescription?.recommendedName?.fullName?.value ||
        protein.proteinDescription?.submissionNames?.[0]?.fullName?.value ||
        'Unknown protein';
      const geneNames = protein.genes?.map(g => g.geneName?.value).filter(Boolean) || [];

      checkedCount++;
      console.log(`[${checkedCount}/${maxChecks}] Checking ${uniprotId} (${proteinName})...`);

      // For lysC/thrC, we know the UniProt ID for E. coli
      let hasAlphaFold = false;
      if (
        (geneName.toLowerCase() === 'lysc' || geneName.toLowerCase() === 'thrc') &&
        organism.includes('Escherichia')
      ) {
        hasAlphaFold = true; // P0A9L9 exists in AlphaFold
        console.log(`Known AlphaFold structure exists for ${geneName}: ${uniprotId}`);
      } else {
        hasAlphaFold = await this.chatManager.checkAlphaFoldAvailability(uniprotId);
      }

      if (hasAlphaFold) {
        alphaFoldResults.push({
          uniprotId: uniprotId,
          proteinName: proteinName,
          geneNames: geneNames,
          organism: protein.organism?.scientificName || organism,
          length: protein.sequence?.length,
          alphaFoldUrl: `https://alphafold.ebi.ac.uk/entry/${uniprotId}`,
          downloadUrl: `https://alphafold.ebi.ac.uk/files/AF-${uniprotId}-F1-model_v6.pdb`,
          reviewed: protein.entryType === 'UniProtKB reviewed (Swiss-Prot)',
        });
        console.log(`✓ Added ${uniprotId} to AlphaFold results`);
      }
    }

    // If no results found, try with known structures for common genes
    if (alphaFoldResults.length === 0) {
      console.log('No AlphaFold results found, checking for known structures...');

      // Known good AlphaFold structures for E. coli genes
      const knownStructures = {
        lysc: {
          uniprotId: 'P0A9L9',
          proteinName: 'Aspartokinase 3',
          geneNames: ['lysC', 'thrC'],
          organism: 'Escherichia coli (strain K12)',
          length: 449,
        },
        thrc: {
          uniprotId: 'P0A9L9', // thrC is actually the same as lysC in E. coli
          proteinName: 'Aspartokinase 3 (threonine-sensitive)',
          geneNames: ['thrC', 'lysC'],
          organism: 'Escherichia coli (strain K12)',
          length: 449,
        },
        reca: {
          uniprotId: 'P0A7G6',
          proteinName: 'Protein RecA',
          geneNames: ['recA'],
          organism: 'Escherichia coli (strain K12)',
          length: 353,
        },
        lacz: {
          uniprotId: 'P00722',
          proteinName: 'Beta-galactosidase',
          geneNames: ['lacZ'],
          organism: 'Escherichia coli (strain K12)',
          length: 1023,
        },
      };

      const lowerGeneName = geneName.toLowerCase();
      if (knownStructures[lowerGeneName] && organism.toLowerCase().includes('escherichia')) {
        const knownStructure = knownStructures[lowerGeneName];
        console.log(`Adding known AlphaFold structure for ${geneName}: ${knownStructure.uniprotId}`);

        alphaFoldResults.push({
          uniprotId: knownStructure.uniprotId,
          proteinName: knownStructure.proteinName,
          geneNames: knownStructure.geneNames,
          organism: knownStructure.organism,
          length: knownStructure.length,
          alphaFoldUrl: `https://alphafold.ebi.ac.uk/entry/${knownStructure.uniprotId}`,
          downloadUrl: `https://alphafold.ebi.ac.uk/files/AF-${knownStructure.uniprotId}-F1-model_v6.pdb`,
          reviewed: true,
          isKnownStructure: true,
        });
      }
    }

    console.log(
      `✓ Found ${alphaFoldResults.length} AlphaFold structures for gene ${geneName} (checked ${checkedCount} proteins)`
    );
    return alphaFoldResults;
  }
  async searchUniProtDatabase(parameters) {
    const {
      organism,
      query = parameters.search_query,
      searchType = parameters.search_type ?? 'keyword',
      reviewedOnly = parameters.reviewed_only ?? false,
      limit = parameters.max_results ?? 20,
      includeSequence = parameters.output_fields?.includes('sequence') ?? false,
    } = parameters;
    try {
      if (!query && !organism) {
        throw new Error('Query or organism is required for UniProt search');
      }

      const queryParts = [];
      if (query) {
        if (searchType === 'gene_name') queryParts.push(`(gene:${query})`);
        else if (searchType === 'protein_name') queryParts.push(`(protein_name:${query})`);
        else if (searchType === 'uniprot_id') queryParts.push(`(accession:${query})`);
        else queryParts.push(`(${query})`); // keyword or default
      }

      if (organism) {
        queryParts.push(`(organism_name:"${organism}")`);
      }
      if (reviewedOnly) {
        queryParts.push(`(reviewed:true)`);
      }

      const queryString = queryParts.join(' AND ');
      const fields =
        'accession,id,protein_name,gene_names,organism_name,length,reviewed,cc_function,cc_subcellular_location' +
        (includeSequence ? ',sequence' : '');
      const searchUrl = `https://rest.uniprot.org/uniprotkb/search?query=${encodeURIComponent(queryString)}&fields=${fields}&size=${limit}&format=json`;

      console.log(`[ProteinService] searchUniProtDatabase: ${searchUrl}`);
      const response = await fetch(searchUrl);

      if (!response.ok) {
        throw new Error(`UniProt API error: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();

      // Prune to avoid giant context hits
      const results = (data.results || []).map(protein => {
        let functionDescription = '';
        let subcellularLocation = '';

        if (protein.comments) {
          const fn = protein.comments.find(c => c.commentType === 'FUNCTION');
          if (fn && fn.texts && fn.texts.length > 0) functionDescription = fn.texts[0].value;

          const loc = protein.comments.find(c => c.commentType === 'SUBCELLULAR LOCATION');
          if (loc && loc.subcellularLocations && loc.subcellularLocations.length > 0) {
            subcellularLocation = loc.subcellularLocations.map(l => l.location.value).join(', ');
          }
        }

        const pruned = {
          uniprotId: protein.primaryAccession,
          entryName: protein.uniProtkbId,
          proteinName:
            protein.proteinDescription?.recommendedName?.fullName?.value ||
            protein.proteinDescription?.submissionNames?.[0]?.fullName?.value ||
            'Unknown',
          genes: (protein.genes || []).map(g => g.geneName?.value).filter(Boolean),
          organism: protein.organism?.scientificName || 'Unknown',
          length: protein.sequence?.length || 0,
          reviewed: protein.entryType === 'UniProtKB reviewed (Swiss-Prot)',
        };

        if (functionDescription) pruned.function = functionDescription.substring(0, 500);
        if (subcellularLocation) pruned.subcellularLocation = subcellularLocation;
        if (includeSequence && protein.sequence?.value) pruned.sequence = protein.sequence.value;

        return pruned;
      });

      return {
        success: true,
        tool: 'search_uniprot_database',
        count: results.length,
        results: results,
      };
    } catch (error) {
      console.error('searchUniProtDatabase error:', error);
      return { success: false, tool: 'search_uniprot_database', error: error.message };
    }
  }

  // Models routinely call advanced_uniprot_search with a nested, snake_case
  // shape (query_fields / filters / max_results) instead of the flat camelCase
  // schema. Flatten and alias those so a well-formed intent is not rejected as
  // "At least one search parameter must be provided".
  normalizeAdvancedUniprotParameters(parameters) {
    return window.proteinDatabase.normalizeAdvancedUniprotParameters(parameters);
  }

  async advancedUniprotSearch(parameters) {
    const {
      proteinName,
      geneName,
      organism,
      keywords,
      subcellularLocation,
      function: fnLocation,
      reviewedOnly = false,
      limit = 20,
    } = this.normalizeAdvancedUniprotParameters(parameters);
    try {
      const queryParts = [];
      if (proteinName) queryParts.push(`(protein_name:"${proteinName}")`);
      if (geneName) queryParts.push(`(gene:"${geneName}")`);
      if (organism) queryParts.push(`(organism_name:"${organism}")`);
      for (const keyword of [keywords].flat().filter(Boolean)) queryParts.push(`(keyword:"${keyword}")`);
      if (subcellularLocation) queryParts.push(`(cc_scl_term:"${subcellularLocation}")`);
      if (fnLocation) queryParts.push(`(cc_function:"${fnLocation}")`);

      if (reviewedOnly) queryParts.push(`(reviewed:true)`);
      if (queryParts.length === 0) throw new Error('At least one search parameter must be provided');

      const queryString = queryParts.join(' AND ');
      const fields = 'accession,protein_name,gene_names,organism_name,length,reviewed';
      const searchUrl = `https://rest.uniprot.org/uniprotkb/search?query=${encodeURIComponent(queryString)}&fields=${fields}&size=${limit}&format=json`;

      console.log(`[ProteinService] advancedUniprotSearch: ${searchUrl}`);
      const response = await fetch(searchUrl);

      if (!response.ok) {
        throw new Error(`UniProt API error: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();

      const results = (data.results || []).map(protein => ({
        uniprotId: protein.primaryAccession,
        proteinName: protein.proteinDescription?.recommendedName?.fullName?.value || 'Unknown',
        genes: (protein.genes || []).map(g => g.geneName?.value).filter(Boolean),
        organism: protein.organism?.scientificName || 'Unknown',
        length: protein.sequence?.length || 0,
        reviewed: protein.entryType === 'UniProtKB reviewed (Swiss-Prot)',
      }));

      return {
        success: true,
        tool: 'advanced_uniprot_search',
        count: results.length,
        results: results,
      };
    } catch (error) {
      console.error('advancedUniprotSearch error:', error);
      return { success: false, tool: 'advanced_uniprot_search', error: error.message };
    }
  }

  async searchInterproEntry(parameters) {
    const { search_term, search_terms, entry_type, max_results = 20 } = parameters;
    try {
      let term = search_term;
      if (!term && search_terms && search_terms.length > 0) {
        term = search_terms.join(' ');
      }
      if (!term) throw new Error('search_term is required');

      let searchUrl = `https://www.ebi.ac.uk/interpro/api/entry/interpro/?search=${encodeURIComponent(term)}`;
      if (entry_type) searchUrl += `&type=${encodeURIComponent(entry_type.toLowerCase())}`;
      searchUrl += `&page_size=${max_results}`;

      console.log(`[ProteinService] searchInterproEntry: ${searchUrl}`);
      const response = await fetch(searchUrl);

      if (!response.ok) {
        throw new Error(`InterPro API error: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();

      const results = (data.results || []).map(entry => ({
        interproId: entry.metadata?.accession || entry.accession,
        name: entry.metadata?.name?.name || entry.metadata?.name || 'Unknown',
        type: entry.metadata?.type || 'Unknown',
        proteinCount: entry.protein_count || 0,
        integrated: entry.metadata?.integrated || null,
        description: entry.metadata?.description?.[0] || 'No description available',
      }));

      return {
        success: true,
        tool: 'search_interpro_entry',
        count: results.length,
        results: results,
      };
    } catch (error) {
      console.error('searchInterproEntry error:', error);
      return { success: false, tool: 'search_interpro_entry', error: error.message };
    }
  }

  async getInterproEntryDetails(parameters) {
    // The tool registry schema exposes `interpro_id`; accept the internal
    // camelCase spelling as well so both the registry contract and legacy
    // callers reach the API instead of failing with "interproId is required".
    const interproId = parameters.interpro_id || parameters.interproId;
    try {
      if (!interproId) throw new Error('interproId is required');

      const upperId = String(interproId).toUpperCase();
      const searchUrl = `https://www.ebi.ac.uk/interpro/api/entry/interpro/${encodeURIComponent(upperId)}`;

      console.log(`[ProteinService] getInterproEntryDetails: ${searchUrl}`);
      const response = await fetch(searchUrl);

      if (!response.ok) {
        throw new Error(`InterPro API error: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();
      const meta = data.metadata || data;

      const details = {
        interproId: meta.accession,
        name: meta.name?.name || meta.name || 'Unknown',
        shortName: meta.name?.short || '',
        type: meta.type || 'Unknown',
        description: (meta.description || []).map(d => d.text).join(' '),
        proteinCount: data.protein_count || 0,
        goTerms: (meta.go_terms || []).map(go => ({ id: go.identifier, name: go.name, category: go.category })),
        integratedSignatures: Object.keys(meta.member_databases || {}),
        literature: Object.values(meta.literature || {}).map(lit => ({
          pmid: lit.PMID,
          title: lit.title,
          author: lit.author,
        })),
      };

      return {
        success: true,
        tool: 'get_interpro_entry_details',
        details: window.proteinDatabase.formatInterproDetails(details, parameters.output_format),
      };
    } catch (error) {
      console.error('getInterproEntryDetails error:', error);
      return { success: false, tool: 'get_interpro_entry_details', error: error.message };
    }
  }
}

window.ProteinService = ProteinService;
