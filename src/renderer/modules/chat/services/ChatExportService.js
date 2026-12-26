class ChatExportService {
  /**
   * Generic export entry point.
   *
   * Delegates to the same FileOperationService implementations the dedicated
   * export_* tools use, so `filename`/`auto_save` behave identically here. The
   * previous implementation called ExportManager's menu handlers, which write
   * through an anchor download with a hard-coded default name — a tool call
   * could only ever open a native save dialog nobody is there to dismiss during
   * automation, and the exported content was discarded from the result.
   */
  static async exportData(chat, params = {}) {
    const { format = 'genbank', chromosome, start, end } = params;
    const normalizedFormat = String(format).toLowerCase();
    const fileService = chat.services?.file;

    if (!fileService) {
      throw new Error('Export manager not available');
    }

    const delegate = async (toolName, method) => {
      const result = await fileService[method](params);
      return { ...result, tool: 'export_data', delegated_tool: toolName, format: normalizedFormat };
    };

    try {
      switch (normalizedFormat) {
        case 'fasta':
          if (chromosome && start && end) {
            return await chat.exportRegionFasta(params, normalizedFormat);
          }
          return await delegate('export_fasta_sequence', 'exportFastaSequence');
        case 'genbank':
        case 'gb':
        case 'gbk':
          return await delegate('export_genbank_format', 'exportGenBankFormat');
        case 'gff':
        case 'gff3':
          return await delegate('export_gff_annotations', 'exportGffAnnotations');
        case 'bed':
          return await delegate('export_bed_format', 'exportBedFormat');
        case 'cds':
          return await delegate('export_cds_fasta', 'exportCdsFasta');
        case 'protein':
          return await delegate('export_protein_fasta', 'exportProteinFasta');
        default:
          throw new Error(`Unsupported export format: ${format}`);
      }
    } catch (error) {
      throw new Error(`Export failed: ${error.message}`);
    }
  }

  /**
   * Region-scoped FASTA export. With a destination the region is written to
   * disk; without one the sequence is returned inline rather than opening a
   * dialog, because a region export has no menu equivalent to fall back to.
   */
  static async exportRegionFasta(chat, params, normalizedFormat) {
    const { chromosome, start, end } = params;
    const fileService = chat.services.file;
    const sequence = await chat.app.getSequenceForRegion(chromosome, start, end);
    let fastaContent = `>${chromosome}:${start}-${end}\n`;
    for (let i = 0; i < sequence.length; i += 80) {
      fastaContent += sequence.substring(i, i + 80) + '\n';
    }

    const base = {
      success: true,
      tool: 'export_data',
      delegated_tool: 'export_fasta_sequence',
      exported_format: 'FASTA',
      format: normalizedFormat,
      chromosome,
      start,
      end,
      length: sequence.length,
    };

    if (!fileService.shouldAutoSaveExport(params)) {
      return {
        ...base,
        content: fastaContent,
        message: `Extracted ${chromosome}:${start}-${end} as FASTA (no destination given, returned inline)`,
      };
    }

    const outputFilename = fileService.getExportFilename(params, `${chromosome}_${start}-${end}.fasta`);
    const writeResult = await fileService.saveExportContent(
      fastaContent,
      outputFilename,
      'FASTA sequence',
      params,
      'export_data'
    );

    return {
      ...base,
      filename: outputFilename,
      file_path: writeResult?.filePath || outputFilename,
      filePath: writeResult?.filePath || outputFilename,
      message: `Successfully exported ${chromosome}:${start}-${end} as FASTA`,
      details: `Saved to ${writeResult?.filePath || outputFilename}`,
    };
  }

  /**
   * Open the export configuration dialog (built-in tool equivalent of the
   * Export Config menu action).
   */
  static async configureExportSettings(chat, parameters = {}) {
    if (chat.app && chat.app.exportManager && typeof chat.app.exportManager.showExportConfigDialog === 'function') {
      chat.app.exportManager.showExportConfigDialog();
      return {
        success: true,
        tool: 'configure_export_settings',
        message: 'Export configuration dialog opened',
      };
    }
    throw new Error('Export manager not available');
  }

  /**
   * Export full genome sequence as FASTA format
   * Built-in tool equivalent for "FASTA Sequence" export dropdown option
   */
  static async exportFastaSequence(chat, parameters = {}) {
    return chat.services.file.exportFastaSequence(parameters);
  }

  /**
   * Export genome data as GenBank format
   * Built-in tool equivalent for "GenBank Format" export dropdown option
   */
  static async exportGenBankFormat(chat, parameters = {}) {
    return chat.services.file.exportGenBankFormat(parameters);
  }

  /**
   * Export coding sequences as FASTA format
   * Built-in tool equivalent for "CDS FASTA" export dropdown option
   */
  static async exportCDSFasta(chat, parameters = {}) {
    return chat.services.file.exportCDSFasta(parameters);
  }

  /**
   * Export protein sequences as FASTA format
   * Built-in tool equivalent for "Protein FASTA" export dropdown option
   */
  static async exportProteinFasta(chat, parameters = {}) {
    return chat.services.file.exportProteinFasta(parameters);
  }

  /**
   * Export feature annotations as GFF format
   * Built-in tool equivalent for "GFF Annotations" export dropdown option
   */
  static async exportGFFAnnotations(chat, parameters = {}) {
    return chat.services.file.exportGFFAnnotations(parameters);
  }

  /**
   * Export feature annotations as BED format
   * Built-in tool equivalent for "BED Format" export dropdown option
   */
  static async exportBEDFormat(chat, parameters = {}) {
    return chat.services.file.exportBEDFormat(parameters);
  }

  /**
   * Export current visible region as FASTA format
   * Built-in tool equivalent for "Current View (FASTA)" export dropdown option
   */
  static async exportCurrentViewFasta(chat, parameters = {}) {
    return chat.services.file.exportCurrentViewFasta(parameters);
  }

  /**
   * Capture the application, rendered genome tracks, or plasmid view as an image.
   */
  static async captureScreenshot(chat, parameters = {}) {
    if (!chat.app?.screenshotManager) {
      throw new Error('Screenshot manager not available');
    }
    const screenshotParameters = chat.withAiScreenshotDefaults(parameters);
    const result = await chat.app.screenshotManager.captureScreenshot(screenshotParameters);
    if (result?.success === false && !result.canceled) {
      throw new Error(result.error || 'Screenshot capture failed');
    }
    return result;
  }
  static hasScreenshotOutputPath(parameters = {}) {
    return Boolean(
      parameters.filePath ||
      parameters.file_path ||
      parameters.outputPath ||
      parameters.output_path ||
      parameters.savePath ||
      parameters.save_path ||
      parameters.filename ||
      parameters.fileName
    );
  }
  static withAiScreenshotDefaults(chat, parameters = {}) {
    const screenshotParameters = {
      ...parameters,
      aiInitiated: true,
      source: parameters.source || 'ai',
    };

    const hasAutoSaveSetting =
      screenshotParameters.auto_save !== undefined || screenshotParameters.autoSave !== undefined;
    const copyOnly = Boolean(screenshotParameters.copyToClipboard || screenshotParameters.copy_to_clipboard);
    if (
      copyOnly &&
      !chat.hasScreenshotOutputPath(screenshotParameters) &&
      !screenshotParameters.auto_save &&
      !screenshotParameters.autoSave
    ) {
      screenshotParameters.save = false;
    }
    const saveDisabled = screenshotParameters.save === false || screenshotParameters.saveFile === false;
    const returnsImageData = Boolean(
      screenshotParameters.returnImageData ||
      screenshotParameters.return_image_data ||
      screenshotParameters.includeImageData ||
      screenshotParameters.include_image_data ||
      screenshotParameters.embedImage ||
      screenshotParameters.embed_image
    );

    if (
      !chat.hasScreenshotOutputPath(screenshotParameters) &&
      !hasAutoSaveSetting &&
      !copyOnly &&
      !saveDisabled &&
      !returnsImageData
    ) {
      screenshotParameters.auto_save = true;
    }

    return screenshotParameters;
  }
  static async openImageFile(chat, parameters = {}) {
    try {
      const filePath =
        parameters.filePath ||
        parameters.file_path ||
        parameters.path ||
        parameters.imagePath ||
        parameters.image_path ||
        parameters.filename ||
        parameters.fileName;

      if (!filePath) {
        throw new Error('Image file path is required');
      }

      if (!window.electronAPI?.openImageFile) {
        throw new Error('Image viewer IPC bridge is unavailable');
      }

      const resolvedFilePath = chat.resolvePathAgainstWorkingDirectory(filePath);
      const result = await window.electronAPI.openImageFile({
        ...parameters,
        filePath: resolvedFilePath,
        aiInitiated: true,
        source: parameters.source || 'ai',
      });

      if (!result?.success) {
        throw new Error(result?.error || 'Failed to open image file');
      }

      return {
        success: true,
        message: `Opened image file: ${result.filePath}`,
        filePath: result.filePath,
        fileName: result.fileName,
        tool: 'open_image_file',
      };
    } catch (error) {
      console.error('❌ [ChatManager] Error opening image file:', error);
      return {
        success: false,
        error: error.message,
        tool: 'open_image_file',
      };
    }
  }
  static resolvePathAgainstWorkingDirectory(chat, filePath) {
    const pathModule = chat.getPathModule();
    if (pathModule && typeof pathModule.isAbsolute === 'function' && pathModule.isAbsolute(filePath)) {
      return filePath;
    }

    if (!chat.getCurrentWorkingDirectory()) throw new Error('Select a working directory first');
    if (pathModule && typeof pathModule.resolve === 'function') {
      return pathModule.resolve(chat.getCurrentWorkingDirectory(), filePath);
    }

    return `${chat.getCurrentWorkingDirectory().replace(/\/+$/g, '')}/${filePath}`;
  }

  /**
   * Helper method to show save dialog for export operations
   * Uses Electron's native save dialog for file selection
   */
  static async showExportSaveDialog(chat, content, defaultFilename, formatType, mimeType = 'text/plain') {
    return chat.services.file.showExportSaveDialog(content, defaultFilename, formatType, mimeType);
  }
  /**
   * Helper method for browser-based file download (fallback)
   */
  static downloadFileAsBrowser(content, filename, mimeType = 'text/plain') {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    URL.revokeObjectURL(url);
    console.log(`💾 [ChatManager] Browser download triggered: ${filename}`);
  }

  /**
   * Helper method to write file directly without showing dialog
   * Uses Electron IPC for secure file system access
   */
  static async writeFileDirectly(chat, content, filename, formatType) {
    return chat.services.file.writeFileDirectly(content, filename, formatType);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ChatExportService;
} else {
  window.ChatExportService = ChatExportService;
}
