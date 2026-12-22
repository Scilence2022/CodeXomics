// @ts-check
/**
 * FileOperationService - Handles all file loading, saving, and export operations
 */
class FileOperationService {
  constructor(app, chatManager) {
    this.app = app;
    this.chatManager = chatManager;
  }

  getPathModule() {
    if (typeof window !== 'undefined' && window.path) {
      return window.path;
    }
    return {
      isAbsolute: filePath => /^([A-Za-z]:[\\/]|\/)/.test(String(filePath || '')),
      resolve: (...parts) => {
        const joined = parts.filter(Boolean).join('/');
        const normalized = joined.replace(/\\/g, '/').replace(/\/+/g, '/');
        return /^([A-Za-z]:[\\/]|\/)/.test(normalized) ? normalized : `/${normalized}`;
      },
    };
  }

  isBenchmarkAutomationMode() {
    const sessionId = this.chatManager?.toolExecutionTracker?.currentSessionId || '';
    return this.chatManager?.benchmarkAutomationActive === true || sessionId.startsWith('benchmark');
  }

  requireExplicitFilePathForBenchmark(toolName) {
    if (this.isBenchmarkAutomationMode()) {
      throw new Error(
        `${toolName} requires an explicit filePath during benchmark automation; file dialogs require user activation.`
      );
    }
  }

  async validateFilePath(filePath, label = 'File', toolName) {
    if (!filePath) {
      throw new Error(`${label} path is required`);
    }

    if (
      typeof window !== 'undefined' &&
      window.electronAPI?.authorizeFileLoad &&
      window.electronAPI?.getSelectedFileInfo
    ) {
      const authorizationResult = await window.electronAPI.authorizeFileLoad(filePath, toolName);
      if (!authorizationResult?.success) {
        throw new Error(authorizationResult?.error || `${label} could not be authorized: ${filePath}`);
      }

      const infoResult = await window.electronAPI.getSelectedFileInfo(filePath);
      if (!infoResult?.success) {
        throw new Error(infoResult?.error || `${label} not found: ${filePath}`);
      }
      if (infoResult.info?.isDirectory) {
        throw new Error(`${label} path is a directory, expected a file: ${filePath}`);
      }
      return infoResult;
    }

    if (typeof window !== 'undefined') {
      throw new Error('Read-only file-load authorization is unavailable in the hardened renderer');
    }

    return { success: true };
  }

  async loadFileOrThrow(filePath, options = {}) {
    const result = await this.app.fileManager.loadFile(filePath, { ...options, reportErrors: false });
    if (result?.success !== true) {
      throw Object.assign(new Error(result?.error || 'File load was not confirmed'), {
        status: result?.status,
        code: result?.code,
      });
    }
  }

  // 1. FILE LOADING OPERATIONS
  async loadGenomeFile(parameters = {}) {
    const context = parameters.__executionContext;
    try {
      const filePath = parameters.filePath || parameters.file_path || parameters.path;
      const { showFileDialog = false, fileType = 'auto' } = parameters;
      context?.signal?.throwIfAborted();

      if (filePath && (!showFileDialog || this.isBenchmarkAutomationMode())) {
        if (!this.app?.fileManager) {
          throw new Error('FileManager not available');
        }

        await this.validateFilePath(filePath, 'Genome file', 'load_genome_file');

        const result = await this.app.fileManager.loadFile(filePath, {
          reportErrors: false,
          expectedGenomeFormat: fileType,
          signal: context?.signal,
          requestDeadline: context?.requestDeadline,
        });
        if (result?.success !== true) {
          return {
            ...result,
            success: false,
            error: result?.error || 'File load was not confirmed',
            fileType: 'genome',
            tool: 'load_genome_file',
          };
        }

        return {
          success: true,
          message: `Successfully loaded genome file: ${filePath}`,
          filePath: filePath,
          fileType: 'genome',
          tool: 'load_genome_file',
          timestamp: new Date().toISOString(),
        };
      } else {
        this.requireExplicitFilePathForBenchmark('load_genome_file');
        if (!this.app?.fileManager) {
          throw new Error('FileManager not available');
        }

        this.app.fileManager.openSpecificFileType('genome');

        return {
          success: true,
          message: 'File dialog opened for genome file selection',
          action: 'dialog_opened',
          loaded: false,
          fileType: 'genome',
          tool: 'load_genome_file',
          timestamp: new Date().toISOString(),
        };
      }
    } catch (error) {
      console.error('❌ [FileOperationService] loadGenomeFile failed:', error);
      return {
        success: false,
        status: context?.signal?.aborted ? 'cancelled' : 'failed',
        error: error?.message || String(error),
        fileType: 'genome',
        tool: 'load_genome_file',
      };
    }
  }

  async loadAnnotationFile(parameters = {}) {
    try {
      // Support both loadMode and mergeWithExisting for compatibility
      const filePath = parameters.filePath || parameters.file_path || parameters.path;
      const {
        showFileDialog = false,

        loadMode,
        mergeWithExisting: mergeParam,
      } = parameters;

      // Determine merge strategy
      let mergeWithExisting;
      if (loadMode === 'merge') {
        mergeWithExisting = true;
      } else if (loadMode === 'new_track') {
        mergeWithExisting = false;
      } else if (mergeParam !== undefined) {
        mergeWithExisting = mergeParam;
      }
      // If none specified, leave as undefined so FileManager can show a popup if needed (for manual usage)

      const options = { expectedFileGroup: 'annotation', mergeWithExisting };

      if (filePath && (!showFileDialog || this.isBenchmarkAutomationMode())) {
        if (!this.app?.fileManager) {
          throw new Error('FileManager not available');
        }

        await this.validateFilePath(filePath, 'Annotation file', 'load_annotation_file');

        // Load annotation file passing merge options
        await this.loadFileOrThrow(filePath, options);

        return {
          success: true,
          message: `Successfully loaded annotation file: ${filePath}${mergeWithExisting ? ' (Merged)' : ' (New Track)'}`,
          filePath: filePath,
          fileType: 'annotation',
          tool: 'load_annotation_file',
          timestamp: new Date().toISOString(),
        };
      } else {
        this.requireExplicitFilePathForBenchmark('load_annotation_file');
        if (!this.app?.fileManager) {
          throw new Error('FileManager not available');
        }

        // Open specific file type passing merge options
        this.app.fileManager.openSpecificFileType('annotation', options);

        return {
          success: true,
          message: `File dialog opened for annotation file selection${mergeWithExisting !== undefined ? (mergeWithExisting ? ' (Merge mode)' : ' (New Track mode)') : ''}`,
          action: 'dialog_opened',
          loaded: false,
          fileType: 'annotation',
          tool: 'load_annotation_file',
          timestamp: new Date().toISOString(),
        };
      }
    } catch (error) {
      console.error('❌ [FileOperationService] loadAnnotationFile failed:', error);
      return {
        success: false,
        error: error.message,
        status: error.status,
        code: error.code,
        fileType: 'annotation',
        tool: 'load_annotation_file',
      };
    }
  }

  // 2. DATA EXPORT OPERATIONS
  getExportFilename(parameters = {}, defaultFilename) {
    return (
      parameters.filename ||
      parameters.fileName ||
      parameters.file_name ||
      parameters.filePath ||
      parameters.file_path ||
      parameters.path ||
      parameters.outputPath ||
      parameters.output_path ||
      parameters.savePath ||
      parameters.save_path ||
      defaultFilename
    );
  }

  shouldAutoSaveExport(parameters = {}) {
    return Boolean(
      parameters.auto_save ||
      parameters.autoSave ||
      parameters.filename ||
      parameters.fileName ||
      parameters.file_name ||
      parameters.filePath ||
      parameters.file_path ||
      parameters.path ||
      parameters.outputPath ||
      parameters.output_path ||
      parameters.savePath ||
      parameters.save_path
    );
  }

  assertExportCanWrite(context) {
    context?.signal?.throwIfAborted();
    const deadline = context?.commitNotAfter ?? context?.requestDeadline;
    if (Number.isFinite(deadline) && Date.now() >= deadline) {
      throw new Error('The MCP request deadline elapsed before the export write began');
    }
    return deadline;
  }

  /**
   * Single persistence path for every export tool.
   *
   * A call that names a destination (or sets auto_save) writes straight to disk.
   * Only an interactive export with no destination falls back to the save
   * dialog, and benchmark automation never reaches that dialog: no user is
   * present to dismiss it, so the run would block until the global timeout.
   * A dialog the user cancels is reported as a failure instead of being
   * summarised as a successful export to a file that was never written.
   */
  async saveExportContent(content, outputFilename, formatType, parameters = {}, toolName = '') {
    const context = parameters.__executionContext;
    this.assertExportCanWrite(context);
    if (this.shouldAutoSaveExport(parameters)) {
      return await this.writeFileDirectly(content, outputFilename, formatType, context);
    }

    this.requireExplicitExportPathForBenchmark(toolName || formatType);
    if (context?.source || this.chatManager?.isUnattendedTurn?.()) {
      throw new Error('Provide an authorized filename or request auto_save.');
    }

    const writeResult = await this.showExportSaveDialog(content, outputFilename, formatType, 'text/plain', context);
    if (writeResult?.canceled) {
      throw Object.assign(new Error('export canceled before a destination was chosen'), { cancelled: true });
    }
    return writeResult;
  }

  requireExplicitExportPathForBenchmark(toolName) {
    if (this.isBenchmarkAutomationMode()) {
      throw new Error(
        `${toolName} requires an explicit filename (or auto_save) during benchmark automation; save dialogs require user activation.`
      );
    }
  }

  async exportFastaSequence(parameters = {}) {
    if ((parameters.sequence_type ?? parameters.sequenceType) === 'current_view') {
      return this.exportCurrentViewFasta(parameters);
    }
    if (!this.app?.exportManager) throw new Error('Export manager not available');
    if (!this.app.currentSequence || Object.keys(this.app.currentSequence).length === 0) {
      throw new Error('No genome data loaded to export');
    }

    try {
      const chromosomes = Object.keys(this.app.currentSequence);
      let fastaContent = '';
      chromosomes.forEach(chr => {
        const sequence = this.app.currentSequence[chr];
        fastaContent += `>${chr}\n`;
        for (let i = 0; i < sequence.length; i += 80) {
          fastaContent += sequence.substring(i, i + 80) + '\n';
        }
      });

      const outputFilename = this.getExportFilename(parameters, 'genome.fasta');
      const writeResult = await this.saveExportContent(
        fastaContent,
        outputFilename,
        'FASTA sequence',
        parameters,
        'export_fasta_sequence'
      );

      return {
        success: true,
        tool: 'export_fasta_sequence',
        exported_format: 'FASTA',
        filename: outputFilename,
        file_path: writeResult?.filePath || outputFilename,
        filePath: writeResult?.filePath || outputFilename,
        total_chromosomes: chromosomes.length,
        chromosomes: chromosomes,
        total_length: chromosomes.reduce((sum, chr) => sum + this.app.currentSequence[chr].length, 0),
        message: `Successfully exported ${chromosomes.length} chromosome(s) as FASTA`,
        details: `Saved to ${writeResult?.filePath || outputFilename}`,
      };
    } catch (error) {
      if (error.cancelled) throw error;
      throw new Error(`FASTA export failed: ${error.message}`);
    }
  }

  async exportProteinFasta(parameters = {}) {
    // genetic_code is the name the tool schema advertises; the others are legacy spellings.
    const translationTable =
      parameters.translationTable ??
      parameters.translation_table ??
      parameters.transl_table ??
      parameters.genetic_code ??
      parameters.geneticCode;
    if (!this.app?.exportManager) throw new Error('Export manager not available');
    if (!this.app.currentAnnotations || Object.keys(this.app.currentAnnotations).length === 0) {
      throw new Error('No annotation data loaded to export protein sequences');
    }

    try {
      let proteinContent = '';
      const chromosomes = Object.keys(this.app.currentAnnotations);
      const processedFeatures = new Set();

      chromosomes.forEach(chr => {
        const sequence = this.app.currentSequence[chr];
        const features = this.app.currentAnnotations[chr] || [];
        features.forEach(feature => {
          if (feature.type === 'CDS') {
            const featureId = `${chr}_${feature.start}_${feature.end}_${feature.strand}`;
            if (!processedFeatures.has(featureId)) {
              processedFeatures.add(featureId);
              const cleanProteinSequence = this.app.exportManager.extractFeatureProtein(
                sequence,
                feature,
                translationTable
              );
              const header = `${feature.name || feature.id || 'unknown'}_${chr}_${feature.start}-${feature.end}`;
              proteinContent += `>${header}\n`;
              for (let i = 0; i < cleanProteinSequence.length; i += 80) {
                proteinContent += cleanProteinSequence.substring(i, i + 80) + '\n';
              }
            }
          }
        });
      });

      if (!proteinContent) throw new Error('No protein-coding features found to export');

      const outputFilename = this.getExportFilename(parameters, 'protein_sequences.fasta');
      const writeResult = await this.saveExportContent(
        proteinContent,
        outputFilename,
        'Protein FASTA',
        parameters,
        'export_protein_fasta'
      );

      const proteinCount = chromosomes.reduce((sum, chr) => {
        return sum + (this.app.currentAnnotations[chr] || []).filter(f => f.type === 'CDS').length;
      }, 0);

      return {
        success: true,
        tool: 'export_protein_fasta',
        exported_format: 'Protein FASTA',
        filename: outputFilename,
        file_path: writeResult?.filePath || outputFilename,
        filePath: writeResult?.filePath || outputFilename,
        total_protein_sequences: proteinCount,
        translation_table: translationTable ?? null,
        message: `Successfully exported ${proteinCount} protein sequences`,
        details: `Saved to ${writeResult?.filePath || outputFilename}`,
      };
    } catch (error) {
      if (error.cancelled) throw error;
      throw new Error(`Protein FASTA export failed: ${error.message}`);
    }
  }

  async exportCurrentViewFasta(parameters = {}) {
    if (!this.app?.exportManager) throw new Error('Export manager not available');
    if (!this.app.currentSequence || Object.keys(this.app.currentSequence).length === 0) {
      throw new Error('No genome data loaded to export current view');
    }

    try {
      const currentState = this.chatManager.getCurrentState();
      const currentChr = currentState.currentChromosome;
      const viewStart = currentState.currentPosition?.start || 1;
      const viewEnd = currentState.currentPosition?.end || currentState.sequenceLength;

      if (!currentChr) throw new Error('No chromosome selected for current view export');
      const sequence = this.app.currentSequence[currentChr];
      if (!sequence) throw new Error(`Sequence not found for chromosome: ${currentChr}`);

      const viewSequence = sequence.substring(viewStart - 1, viewEnd);
      let fastaContent = `>${currentChr}:${viewStart}-${viewEnd}\n`;
      const requestedWidth = parameters.wrap_length ?? parameters.wrapLength;
      const width =
        parameters.format === 'single_line' || requestedWidth === 0
          ? viewSequence.length
          : Number.isInteger(requestedWidth) && requestedWidth > 0
            ? requestedWidth
            : 80;
      for (let i = 0; i < viewSequence.length; i += width) {
        fastaContent += viewSequence.substring(i, i + width) + '\n';
      }

      const defaultFilename = `${currentChr}_${viewStart}-${viewEnd}.fasta`;
      const outputFilename = this.getExportFilename(parameters, defaultFilename);
      const writeResult = await this.saveExportContent(
        fastaContent,
        outputFilename,
        'Current view FASTA',
        parameters,
        'export_current_view_fasta'
      );

      return {
        success: true,
        tool: 'export_current_view_fasta',
        exported_format: 'FASTA (Current View)',
        filename: outputFilename,
        file_path: writeResult?.filePath || outputFilename,
        filePath: writeResult?.filePath || outputFilename,
        chromosome: currentChr,
        region_start: viewStart,
        region_end: viewEnd,
        region_length: viewEnd - viewStart + 1,
        coordinates: `${currentChr}:${viewStart}-${viewEnd}`,
        message: `Successfully exported current view as FASTA format`,
        details: `Saved to ${writeResult?.filePath || outputFilename}`,
      };
    } catch (error) {
      if (error.cancelled) throw error;
      throw new Error(`Current view FASTA export failed: ${error.message}`);
    }
  }

  async exportGenBankFormat(parameters = {}) {
    if (!this.app?.exportManager) throw new Error('Export manager not available');
    if (!this.app.currentSequence || Object.keys(this.app.currentSequence).length === 0) {
      throw new Error('No genome data loaded to export');
    }

    try {
      const includeFeatures = parameters.include_features !== false && parameters.includeFeatures !== false;
      const includeSequence = parameters.include_sequence !== false && parameters.includeSequence !== false;
      const { content, chromosomes, totalFeatures } = this.app.exportManager.buildGenBankExport({
        includeFeatures,
        includeSequence,
      });

      const outputFilename = this.getExportFilename(parameters, 'genome.gbk');
      const writeResult = await this.saveExportContent(
        content,
        outputFilename,
        'GenBank format',
        parameters,
        'export_genbank_format'
      );

      return {
        success: true,
        tool: 'export_genbank_format',
        exported_format: 'GenBank',
        filename: outputFilename,
        file_path: writeResult?.filePath || outputFilename,
        filePath: writeResult?.filePath || outputFilename,
        total_chromosomes: chromosomes.length,
        total_features: totalFeatures,
        include_features: includeFeatures,
        include_sequence: includeSequence,
        include_protein_sequences: includeFeatures,
        message: `Successfully exported ${chromosomes.length} chromosome(s) in GenBank format`,
        details: `Saved to ${writeResult?.filePath || outputFilename}`,
      };
    } catch (error) {
      if (error.cancelled) throw error;
      throw new Error(`GenBank export failed: ${error.message}`);
    }
  }

  async exportCdsFasta(parameters = {}) {
    try {
      const includeGeneNames = parameters.includeGeneNames !== false && parameters.include_gene_names !== false;
      const chromosomes = Object.keys(this.app.currentSequence || {});
      let cdsContent = '';
      let totalCDS = 0;

      chromosomes.forEach(chr => {
        const features = this.app.currentAnnotations?.[chr] || [];
        const cdsFeatures = features.filter(f => f.type === 'CDS');
        cdsFeatures.forEach(feature => {
          const sequence = this.app.exportManager.extractFeatureSequence(this.app.currentSequence[chr], feature);
          cdsContent += `>${feature.attributes?.name || feature.attributes?.ID || 'CDS'}_${chr}:${feature.start}-${feature.end}\n`;
          for (let i = 0; i < sequence.length; i += 80) cdsContent += sequence.substring(i, i + 80) + '\n';
          totalCDS++;
        });
      });

      if (cdsContent === '') throw new Error('No CDS features found to export');

      const outputFilename = this.getExportFilename(parameters, 'cds_sequences.fasta');
      const writeResult = await this.saveExportContent(
        cdsContent,
        outputFilename,
        'CDS FASTA',
        parameters,
        'export_cds_fasta'
      );

      return {
        success: true,
        tool: 'export_cds_fasta',
        exported_format: 'CDS FASTA',
        count: totalCDS,
        total_cds_sequences: totalCDS,
        include_gene_names: includeGeneNames,
        filename: outputFilename,
        file_path: writeResult?.filePath || outputFilename,
        filePath: writeResult?.filePath || outputFilename,
        message: `Successfully exported ${totalCDS} CDS sequence(s)`,
        details: `Saved to ${writeResult?.filePath || outputFilename}`,
      };
    } catch (error) {
      if (error.cancelled) throw error;
      throw new Error(`CDS export failed: ${error.message}`);
    }
  }

  async exportGffAnnotations(parameters = {}) {
    try {
      const exporter = window.AnnotationExporter;
      const chromosomes = Object.keys(this.app.currentAnnotations || {});
      const featureTypes = new Set();
      let totalFeatures = 0;
      let gffContent = exporter.GFF3_HEADER;
      chromosomes.forEach(chr => {
        const features = this.app.currentAnnotations[chr] || [];
        features.forEach(f => {
          totalFeatures++;
          if (f.type) featureTypes.add(f.type);
          gffContent += exporter.gff3Line(chr, f);
        });
      });

      const outputFilename = this.getExportFilename(parameters, 'features.gff3');
      const writeResult = await this.saveExportContent(
        gffContent,
        outputFilename,
        'GFF annotations',
        parameters,
        'export_gff_annotations'
      );

      return {
        success: true,
        tool: 'export_gff_annotations',
        exported_format: 'GFF',
        filename: outputFilename,
        file_path: writeResult?.filePath || outputFilename,
        filePath: writeResult?.filePath || outputFilename,
        total_features: totalFeatures,
        feature_types: Array.from(featureTypes),
        message: `Successfully exported ${totalFeatures} annotation feature(s) in GFF format`,
        details: `Saved to ${writeResult?.filePath || outputFilename}`,
      };
    } catch (error) {
      if (error.cancelled) throw error;
      throw new Error(`GFF export failed: ${error.message}`);
    }
  }

  async exportBedFormat(parameters = {}) {
    const {
      export_range = 'all',
      chromosome: filterChromosome,
      start_position,
      end_position,
      include_partial_overlap = true,
      feature_types = ['gene'],
      bed_format = 'bed6',
    } = parameters;

    try {
      const exporter = window.AnnotationExporter;
      const columns = exporter.bedColumns(bed_format);
      const chromosomes = Object.keys(this.app.currentAnnotations || {});
      let bedContent = '';
      let exportedCount = 0;
      const isCurrentView = export_range === 'current_view';
      const hasRangeFilter = isCurrentView || export_range === 'custom_range';
      const currentPosition = this.app.currentPosition;
      // The browser's internal viewport is zero-based and end-exclusive.
      // BED feature comparisons below use one-based inclusive coordinates.
      const rangeStart = isCurrentView ? currentPosition?.start + 1 : start_position;
      const rangeEnd = isCurrentView ? currentPosition?.end : end_position;
      const rangeChromosome = isCurrentView
        ? this.app.currentChromosome
        : filterChromosome || (hasRangeFilter ? this.app.currentChromosome : undefined);
      if (
        (isCurrentView && !rangeChromosome) ||
        (hasRangeFilter &&
          (!Number.isSafeInteger(rangeStart) ||
            !Number.isSafeInteger(rangeEnd) ||
            rangeStart < 1 ||
            rangeEnd < rangeStart))
      ) {
        return { success: false, tool: 'export_bed_format', error: `No valid ${export_range} region to export` };
      }
      const includeAllTypes = feature_types.includes('all');
      const chromosome = hasRangeFilter || export_range === 'by_chromosome' ? rangeChromosome : undefined;
      const filteredChromosomes = chromosome ? chromosomes.filter(chr => chr === chromosome) : chromosomes;

      filteredChromosomes.forEach(chr => {
        const features = this.app.currentAnnotations[chr];
        if (!features) return;
        features.forEach(f => {
          if (!includeAllTypes && !feature_types.includes(f.type)) return;

          if (hasRangeFilter) {
            if (include_partial_overlap) {
              if (f.end < rangeStart || f.start > rangeEnd) return;
            } else {
              if (f.start < rangeStart || f.end > rangeEnd) return;
            }
          }

          bedContent += exporter.bedLine(chr, f, bed_format);
          exportedCount++;
        });
      });

      if (exportedCount === 0) {
        const rangeInfo = hasRangeFilter ? ` in range ${rangeStart}-${rangeEnd}` : '';
        return { success: false, tool: 'export_bed_format', error: `No features found${rangeInfo}`, exported_count: 0 };
      }

      const outputFilename = this.getExportFilename(parameters, 'features.bed');
      const writeResult = await this.saveExportContent(
        bedContent,
        outputFilename,
        'BED format',
        parameters,
        'export_bed_format'
      );

      const result = {
        success: true,
        tool: 'export_bed_format',
        exported_format: 'BED',
        filename: outputFilename,
        file_path: writeResult?.filePath || outputFilename,
        filePath: writeResult?.filePath || outputFilename,
        exported_count: exportedCount,
        total_features: exportedCount,
        bed_format,
        include_score: columns >= 6,
        include_strand: columns >= 6,
        message: `Successfully exported ${exportedCount} feature(s) in BED format`,
        details: `Saved to ${writeResult?.filePath || outputFilename}`,
      };
      if (hasRangeFilter) {
        result.range = { start: rangeStart, end: rangeEnd, include_partial_overlap };
      }
      return result;
    } catch (error) {
      if (error.cancelled) throw error;
      throw new Error(`BED export failed: ${error.message}`);
    }
  }

  async loadVariantFile(parameters = {}) {
    try {
      const filePath = parameters.filePath || parameters.file_path || parameters.path;
      const { showFileDialog = false } = parameters;
      if (filePath && (!showFileDialog || this.isBenchmarkAutomationMode())) {
        if (!this.app?.fileManager) throw new Error('FileManager not available');
        await this.validateFilePath(filePath, 'Variant file', 'load_variant_file');
        await this.loadFileOrThrow(filePath, { expectedFileGroup: 'variant' });
        return {
          success: true,
          message: `Successfully loaded variant file: ${filePath}`,
          filePath,
          fileType: 'variant',
        };
      } else {
        this.requireExplicitFilePathForBenchmark('load_variant_file');
        if (!this.app?.fileManager) throw new Error('FileManager not available');
        this.app.fileManager.openSpecificFileType('variant');
        return {
          success: true,
          message: 'File dialog opened for variant file selection',
          action: 'dialog_opened',
          loaded: false,
          fileType: 'variant',
        };
      }
    } catch (error) {
      console.error('❌ [FileOperationService] loadVariantFile failed:', error);
      return { success: false, error: error.message, status: error.status, code: error.code, fileType: 'variant' };
    }
  }

  async loadReadsFile(parameters = {}) {
    try {
      const filePath = parameters.filePath || parameters.file_path || parameters.path;
      const { showFileDialog = false } = parameters;
      if (filePath && (!showFileDialog || this.isBenchmarkAutomationMode())) {
        if (!this.app?.fileManager) throw new Error('FileManager not available');
        await this.validateFilePath(filePath, 'Reads file', 'load_reads_file');
        await this.loadFileOrThrow(filePath, { expectedFileGroup: 'reads' });
        return { success: true, message: `Successfully loaded reads file: ${filePath}`, filePath, fileType: 'reads' };
      } else {
        this.requireExplicitFilePathForBenchmark('load_reads_file');
        if (!this.app?.fileManager) throw new Error('FileManager not available');
        this.app.fileManager.openSpecificFileType('reads');
        return {
          success: true,
          message: 'File dialog opened for reads file selection',
          action: 'dialog_opened',
          loaded: false,
          fileType: 'reads',
        };
      }
    } catch (error) {
      console.error('❌ [FileOperationService] loadReadsFile failed:', error);
      return { success: false, error: error.message, status: error.status, code: error.code, fileType: 'reads' };
    }
  }

  async loadWigTracks(parameters = {}) {
    const context = parameters.__executionContext;
    try {
      const filePaths = parameters.filePaths || parameters.file_paths || parameters.filePath || parameters.file_path;
      const { showFileDialog = false, multiple = true } = parameters;
      if (filePaths && (!showFileDialog || this.isBenchmarkAutomationMode())) {
        if (!this.app?.fileManager) throw new Error('FileManager not available');
        const pathsArray = Array.isArray(filePaths) ? filePaths : [filePaths];
        for (const trackPath of pathsArray) {
          context?.signal?.throwIfAborted();
          await this.validateFilePath(trackPath, 'Quantitative track file', 'load_wig_tracks');
        }
        const options = {
          reportErrors: false,
          expectedFileGroup: 'track',
          signal: context?.signal,
          requestDeadline: context?.requestDeadline,
        };
        const result =
          pathsArray.length > 1
            ? await this.app.fileManager.loadMultipleWIGFiles(pathsArray, options)
            : await this.app.fileManager.loadFile(pathsArray[0], options);
        if (result?.success !== true) {
          return {
            ...result,
            success: false,
            error: result?.error || 'File load was not confirmed',
            filePaths: pathsArray,
            fileType: 'wig',
          };
        }
        return {
          success: true,
          message: `Successfully loaded ${pathsArray.length} quantitative track file(s)`,
          filePaths: pathsArray,
          fileType: 'wig',
          count: pathsArray.length,
        };
      } else {
        this.requireExplicitFilePathForBenchmark('load_wig_tracks');
        if (!this.app?.fileManager) throw new Error('FileManager not available');
        this.app.fileManager.openSpecificFileType('tracks', { multiple });
        return {
          success: true,
          message: 'File dialog opened for quantitative track selection',
          action: 'dialog_opened',
          loaded: false,
          fileType: 'wig',
          multiple,
        };
      }
    } catch (error) {
      console.error('❌ [FileOperationService] loadWigTracks failed:', error);
      return { success: false, error: error.message, fileType: 'wig' };
    }
  }

  async loadOperonFile(parameters = {}) {
    const context = parameters.__executionContext;
    try {
      const filePath = parameters.filePath || parameters.file_path || parameters.path;
      const { showFileDialog = false, format = 'auto' } = parameters;
      context?.signal?.throwIfAborted();
      if (filePath && (!showFileDialog || this.isBenchmarkAutomationMode())) {
        if (!this.app?.fileManager) throw new Error('FileManager not available');
        await this.validateFilePath(filePath, 'Operon file', 'load_operon_file');
        const result = await this.app.fileManager.loadOperonFile(filePath, {
          format,
          reportErrors: false,
          signal: context?.signal,
          requestDeadline: context?.requestDeadline,
        });
        if (!result?.success) return { ...result, success: false, filePath, fileType: 'operon' };
        return {
          ...result,
          message: `Successfully loaded operon file: ${filePath}`,
          filePath,
          fileType: 'operon',
          format,
        };
      } else {
        this.requireExplicitFilePathForBenchmark('load_operon_file');
        if (!this.app?.fileManager) throw new Error('FileManager not available');
        this.app.fileManager.openSpecificFileType('operon');
        return {
          success: true,
          message: 'File dialog opened for operon file selection',
          action: 'dialog_opened',
          loaded: false,
          fileType: 'operon',
        };
      }
    } catch (error) {
      console.error('❌ [FileOperationService] loadOperonFile failed:', error);
      return {
        success: false,
        status: context?.signal?.aborted ? 'cancelled' : 'failed',
        error: error?.message || String(error),
        fileType: 'operon',
      };
    }
  }

  async downloadInternetFile(parameters = {}) {
    const context = parameters.__executionContext;
    const signal = context?.signal;
    const commitNotAfter = context?.commitNotAfter ?? context?.requestDeadline;
    const assertCanStart = () => {
      signal?.throwIfAborted();
      if (Number.isFinite(commitNotAfter) && Date.now() >= commitNotAfter) {
        throw new Error('The MCP request deadline elapsed before the download began');
      }
    };
    try {
      assertCanStart();
      let { url, destinationPath, destination_path, savePath, save_path, filename, fileName, file_name } = parameters;
      destinationPath = destinationPath || destination_path || savePath || save_path;
      filename = filename || fileName || file_name;
      if (url) url = url.replace(/[`\s]/g, '');
      console.log(`📥 [FileOperationService] Downloading file from: ${url}`);
      if (!url) throw new Error('URL is required for download');

      // If no explicit destination was given, use the user-configured working directory
      // so the file lands where set_working_directory points, not the system Downloads folder.
      let usingWorkingDirectoryDestination = false;
      if (!destinationPath || destinationPath === '.' || destinationPath === './') {
        destinationPath = this.getCurrentWorkingDirectory();
        usingWorkingDirectoryDestination = true;
        console.log(`📥 [FileOperationService] No destinationPath given; using working directory: ${destinationPath}`);
      }

      if (destinationPath && window.electronAPI?.approveWorkingDirectory) {
        const approvalResult = await window.electronAPI.approveWorkingDirectory(destinationPath);
        if (!approvalResult?.success) {
          const directoryLabel = usingWorkingDirectoryDestination ? 'Working directory' : 'Download destination';
          throw new Error(approvalResult?.error || `${directoryLabel} is not approved: ${destinationPath}`);
        }
        destinationPath = approvalResult.path || destinationPath;
      }

      assertCanStart();
      const { electronAPI, ipcRenderer } = window;
      const download =
        electronAPI?.downloadInternetFile ||
        (ipcRenderer && (options => ipcRenderer.invoke('download-internet-file', options)));
      if (!download) throw new Error('electronAPI.downloadInternetFile not available');
      const requestId = signal ? globalThis.crypto.randomUUID() : undefined;
      const cancelDownload = () => {
        const cancellation = electronAPI?.cancelInternetDownload
          ? electronAPI.cancelInternetDownload(requestId)
          : ipcRenderer?.invoke('cancel-internet-download', requestId);
        cancellation?.catch(error => console.warn('Could not cancel download:', error));
      };
      signal?.addEventListener('abort', cancelDownload, { once: true });
      try {
        const result = await download({ url, destinationPath, filename, commitNotAfter, requestId });
        if (!result.success) throw new Error(result.error || 'Download failed');
        return {
          success: true,
          message: `Successfully downloaded file to: ${result.filePath}`,
          filePath: result.filePath,
          filename: result.filename,
          fileSize: result.fileSize,
          url,
          tool: 'download_internet_file',
        };
      } finally {
        signal?.removeEventListener('abort', cancelDownload);
      }
    } catch (error) {
      console.error('❌ [FileOperationService] downloadInternetFile failed:', error);
      return { success: false, error: error.message, tool: 'download_internet_file' };
    }
  }

  // 3. MCP DOWNLOAD URL CONVERSION
  convertMCPDownloadUrls(text) {
    if (!text || typeof text !== 'string') return text;
    try {
      let baseUrl = 'http://localhost:3000';
      if (this.chatManager.mcpServerManager) {
        const deepGeneServer = this.chatManager.mcpServerManager.servers?.get('deep-gene-research');
        if (deepGeneServer?.url) {
          try {
            const urlObj = new URL(deepGeneServer.url);
            baseUrl = `${urlObj.protocol}//${urlObj.host}`;
          } catch (e) {
            console.warn('Failed to parse MCP server URL:', e);
          }
        }
      }
      text = text.replace(/🔗\s*(\/api\/mcp\/download\/[^\s\n`"<>]+)/g, (m, p) => `🔗 [Download](${baseUrl}${p})`);
      text = text.replace(/(?<!\(|\[|")(\/api\/mcp\/download\/[^\s\n)`"<>]+)/g, (m, p) => `[${p}](${baseUrl}${p})`);
      text = text.replace(/\[([^\]]+)\]\((\/api\/mcp\/[^\s\n)]+)\)/g, (m, l, p) => `[${l}](${baseUrl}${p})`);
      return text;
    } catch (error) {
      console.error('Error converting MCP download URLs:', error);
      return text;
    }
  }

  // 4. EXPORT HELPERS
  async showExportSaveDialog(content, defaultFilename, formatType, mimeType = 'text/plain', context) {
    try {
      if (window.electronAPI?.showSaveDialog) {
        const extensionMap = {
          'FASTA sequence': [{ name: 'FASTA Files', extensions: ['fasta', 'fa', 'fas'] }],
          'GenBank format': [{ name: 'GenBank Files', extensions: ['gbk', 'gb', 'genbank'] }],
          'CDS FASTA': [{ name: 'FASTA Files', extensions: ['fasta', 'fa', 'fas'] }],
          'Protein FASTA': [{ name: 'FASTA Files', extensions: ['fasta', 'fa', 'fas'] }],
          'GFF annotations': [{ name: 'GFF Files', extensions: ['gff3', 'gff', 'gtf'] }],
          'BED format': [{ name: 'BED Files', extensions: ['bed'] }],
          'Current view FASTA': [{ name: 'FASTA Files', extensions: ['fasta', 'fa', 'fas'] }],
        };

        const filters = extensionMap[formatType] || [{ name: 'Text Files', extensions: ['txt'] }];
        filters.push({ name: 'All Files', extensions: ['*'] });

        const result = await window.electronAPI.showSaveDialog({
          title: `Save ${formatType}`,
          defaultPath: defaultFilename,
          filters: filters,
        });
        if (!result.canceled && result.filePath) {
          const deadline = this.assertExportCanWrite(context);
          const writeResult = await window.electronAPI.writeFile(
            result.filePath,
            content,
            ...(deadline ? [deadline] : [])
          );
          if (writeResult.success) {
            if (this.chatManager.showNotification) {
              this.chatManager.showNotification(`${formatType} saved successfully`, 'success');
            }
            return { success: true, filePath: result.filePath };
          } else throw new Error(`Failed to write file: ${writeResult.error}`);
        }
        return { success: false, canceled: true };
      } else {
        this.downloadFileAsBrowser(content, defaultFilename, mimeType);
        return { success: true, method: 'browser_download' };
      }
    } catch (error) {
      if (this.chatManager.showNotification) {
        this.chatManager.showNotification(`Failed to save ${formatType}: ${error.message}`, 'error');
      }
      throw error;
    }
  }

  downloadFileAsBrowser(content, filename, mimeType = 'text/plain') {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async writeFileDirectly(content, filename, formatType, context) {
    try {
      // Resolve relative paths against current working directory
      let resolvedPath = filename;
      const pathModule = this.getPathModule();
      if (pathModule && typeof pathModule.isAbsolute === 'function') {
        if (!pathModule.isAbsolute(filename)) {
          const cwd = this.getCurrentWorkingDirectory();
          resolvedPath = pathModule.resolve(cwd, filename);
        }
      }

      const electronAPI = typeof window !== 'undefined' ? window.electronAPI : null;
      if (electronAPI?.writeFile) {
        const deadline = this.assertExportCanWrite(context);
        const result = await electronAPI.writeFile(resolvedPath, content, ...(deadline ? [deadline] : []));
        if (!result?.success) {
          throw new Error(result?.error || `Failed to write ${formatType} to ${resolvedPath}`);
        }
        if (this.chatManager.showNotification) {
          this.chatManager.showNotification(`${formatType} exported successfully`, 'success');
        }
        return { success: true, filePath: result.filePath || resolvedPath };
      } else {
        throw new Error('electronAPI.writeFile is unavailable in the hardened renderer');
      }
    } catch (error) {
      if (this.chatManager.showNotification) {
        this.chatManager.showNotification(`Failed to export ${formatType}: ${error.message}`, 'error');
      }
      throw error;
    }
  }

  getCurrentWorkingDirectory() {
    if (this.chatManager?.currentWorkingDirectory) {
      return this.chatManager.currentWorkingDirectory;
    }
    if (typeof process !== 'undefined' && typeof process.cwd === 'function') {
      return process.cwd();
    }
    return '/';
  }

  // Aliases for ToolExecutionService
  async exportCDSFasta(p) {
    return this.exportCdsFasta(p);
  }
  async exportGFFAnnotations(p) {
    return this.exportGffAnnotations(p);
  }
  async exportBEDFormat(p) {
    return this.exportBedFormat(p);
  }
  async exportGenbankFormat(p) {
    return this.exportGenBankFormat(p);
  }
}

window.FileOperationService = FileOperationService;
