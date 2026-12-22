/* global GenBankExporter */
class ActionFileExport {
  /**
   * Generate comprehensive GBK file with full action history
   * Uses unified GenBankExporter for consistent, maintainable output
   *
   * @param {Array} executionActionsCopy - Copy of executed actions
   * @param {Object} executionGenomeData - Genome data with modifications
   * @param {string} executionId - Unique execution identifier
   * @param {string} saveFile - Optional file path to save directly without showing save dialog
   * @param {string} sourceGenomePath - Loaded source to protect from overwrite
   */
  static async generateComprehensiveGBK(
    manager,
    executionActionsCopy,
    executionGenomeData,
    executionId,
    saveFile,
    sourceGenomePath
  ) {
    try {
      console.log(
        `🔍 [TRACE-EXECUTE_ACTIONS] generateComprehensiveGBK 入口 | saveFile=${saveFile} | executionId=${executionId}`
      );
      console.log(`📄 [ActionManager] Generating comprehensive GBK file with action history`);

      if (!manager.genomeBrowser.exportManager) {
        manager.genomeBrowser.showNotification('Export functionality not available', 'error');
        return null;
      }

      // Initialize GenBankExporter if not already created
      if (!manager.genbankExporter) {
        manager.genbankExporter = new GenBankExporter(manager.genomeBrowser);
      }

      const chromosomes = Object.keys(executionGenomeData.original.sequence || {});

      // Use unified GenBankExporter - eliminates 400+ lines of duplicate code
      const genbankContent = manager.genbankExporter.exportGenBank({
        chromosomes,
        getSequence: chr => {
          const sequence = manager.getSequenceFromGenomeData(executionGenomeData, chr);
          return sequence;
        },
        getFeatures: chr => {
          // 🔒 CRITICAL: Get features from execution copy - these are ALREADY modified
          // During action execution, features were:
          // 1. Removed from cut regions (executeCutSequence)
          // 2. Removed from paste-replace target regions (executePasteSequence)
          // 3. Added from clipboard with adjusted positions (copyFeaturesFromClipboard)
          // Therefore, we should NOT call adjustFeaturePositions again!
          const featuresSource = manager.getFeaturesFromGenomeData(executionGenomeData, chr) || [];
          console.log(`📊 [ActionManager] Getting features for GBK export (${chr}):`, {
            totalFeatures: featuresSource.length,
            featureNames: featuresSource.map(f => f.name || f.type).join(', '),
            note: 'Features already adjusted during execution - NOT calling adjustFeaturePositions',
          });
          // ⚠️ DO NOT call adjustFeaturePositions here - features are already correct!
          return featuresSource;
        },
        executedActions: executionActionsCopy.filter(a => a.status === manager.STATUS.COMPLETED),
        executionId,
        options: {},
      });

      // ── Save logic ──
      // saveFile is expected to be a fully resolved absolute path (or null).
      // Path resolution is handled by resolveSaveFilePath() before this function is called.
      // This function does NOT show any dialogs — it only writes to the given path.

      const baseFilename = `genome_actions_${new Date().toISOString().slice(0, 10)}_${executionId}.gbk`;
      let finalFilePath = saveFile || baseFilename;
      console.log(
        `🔍 [TRACE-EXECUTE_ACTIONS] generateComprehensiveGBK 保存逻辑 | saveFile=${saveFile} | baseFilename=${baseFilename} | finalFilePath=${finalFilePath}`
      );

      if (saveFile) {
        if (!window.electronAPI?.writeFile) {
          throw new Error('Main-process file write API is unavailable');
        }

        console.log(
          `🔍 [TRACE-EXECUTE_ACTIONS] generateComprehensiveGBK 使用electronAPI.writeFile | saveFile=${saveFile}`
        );
        const result = await window.electronAPI.writeFile(saveFile, genbankContent, undefined, sourceGenomePath);
        if (!result?.success) {
          throw new Error(result?.error || `Unable to write modified GenBank file to ${saveFile}`);
        }
        console.log(
          `🔍 [TRACE-EXECUTE_ACTIONS] generateComprehensiveGBK electronAPI.writeFile成功 | saveFile=${saveFile}`
        );
      } else {
        // No saveFile provided — use browser download as fallback
        // (Dialog interaction should be handled by the caller before reaching here)
        console.log(
          `🔍 [TRACE-EXECUTE_ACTIONS] generateComprehensiveGBK 无saveFile，fallback downloadTextFile | baseFilename=${baseFilename}`
        );
        manager.downloadTextFile(genbankContent, baseFilename);
        finalFilePath = baseFilename;
      }

      console.log(`✅ [ActionManager] Comprehensive GBK file generated successfully`);

      return {
        success: true,
        genbankContent,
        filename: finalFilePath,
        file_path: finalFilePath,
      };
    } catch (error) {
      console.error('❌ [ActionManager] Error generating comprehensive GBK:', error);
      manager.genomeBrowser.showNotification('Error generating GBK file', 'error');
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * DEPRECATED: Generate GBK content for a single chromosome
   * @deprecated Use GenBankExporter.exportGenBank() instead
   * This method is kept for backward compatibility but now uses Gen BankExporter internally
   */
  static generateChromosomeGBKContentOriginal(manager, chromosome, sequence, features, executedActions, executionId) {
    console.warn('[DEPRECATED] generateChromosomeGBKContentOriginal() is deprecated. Use GenBankExporter instead.');

    if (!manager.genbankExporter) {
      manager.genbankExporter = new GenBankExporter(manager.genomeBrowser);
    }

    return manager.genbankExporter.generateChromosomeContent({
      chromosome,
      sequence,
      features,
      actions: executedActions,
      executionId,
      options: {},
    });
  }

  /**
   * DEPRECATED: Format GenBank location string
   * @deprecated Use GenBankExporter.formatLocation() instead
   */
  static formatGenBankLocation(manager, feature) {
    if (!manager.genbankExporter) {
      manager.genbankExporter = new GenBankExporter(manager.genomeBrowser);
    }
    return manager.genbankExporter.formatLocation(feature);
  }

  /**
   * DEPRECATED: Wrap long qualifier values
   * @deprecated Use GenBankExporter.wrapQualifierValue() instead
   */
  static wrapQualifierValue(manager, value, maxLength) {
    if (!manager.genbankExporter) {
      manager.genbankExporter = new GenBankExporter(manager.genomeBrowser);
    }
    return manager.genbankExporter.wrapQualifierValue(value, maxLength);
  }

  /**
   * DEPRECATED: Generate GBK content for a single chromosome (legacy method)
   * @deprecated Use GenBankExporter.exportGenBank() instead
   */

  /**
   * Download text file
   */
  static downloadTextFile(content, filename) {
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  /**
   * Resolve the final save file path for execute_actions.
   * Centralizes all path resolution logic so callers only deal with a final absolute path (or null).
   *
   * @param {Object} options
   * @param {string|null} options.saveFile - Direct file path (highest priority)
   * @param {string|null} options.filename - Filename or path (used when auto_save=true)
   * @param {boolean} options.auto_save - Whether auto_save mode is enabled
   * @param {string} options.executionId - Execution ID for generating default filename
   * @returns {string|null} Resolved absolute file path, or null if user interaction (dialog) is needed
   */
  static resolveSaveFilePath(
    manager,
    { saveFile = null, filename = null, auto_save: autoSave = false, executionId = null } = {}
  ) {
    console.log(
      `🔍 [TRACE-EXECUTE_ACTIONS] resolveSaveFilePath 入口 | saveFile=${saveFile} | filename=${filename} | auto_save=${autoSave} | executionId=${executionId}`
    );
    // Priority 1: saveFile already provided — resolve relative to absolute if needed
    if (saveFile) {
      const path = manager.getPathModule();
      if (!path.isAbsolute(saveFile)) {
        const cwd = manager._getCWD();
        const resolved = path.resolve(cwd, saveFile);
        console.log(
          `🔍 [TRACE-EXECUTE_ACTIONS] resolveSaveFilePath Priority1 相对路径→绝对路径 | saveFile=${saveFile} | cwd=${cwd} | resolved=${resolved}`
        );
        return resolved;
      }
      console.log(`🔍 [TRACE-EXECUTE_ACTIONS] resolveSaveFilePath Priority1 绝对路径 | saveFile=${saveFile}`);
      return saveFile;
    }

    // Priority 2: auto_save with filename — resolve to absolute path
    if (autoSave && filename) {
      const path = manager.getPathModule();
      if (!path.isAbsolute(filename)) {
        const cwd = manager._getCWD();
        const resolved = path.resolve(cwd, filename);
        console.log(
          `🔍 [TRACE-EXECUTE_ACTIONS] resolveSaveFilePath Priority2 相对路径→绝对路径 | filename=${filename} | cwd=${cwd} | resolved=${resolved}`
        );
        return resolved;
      }
      console.log(`🔍 [TRACE-EXECUTE_ACTIONS] resolveSaveFilePath Priority2 绝对路径 | filename=${filename}`);
      return filename;
    }

    // Priority 3: auto_save without filename — auto-generate default path in CWD
    if (autoSave) {
      const id = executionId || `execution_${Date.now()}`;
      const baseFilename = `genome_actions_${new Date().toISOString().slice(0, 10)}_${id}.gbk`;
      const path = manager.getPathModule();
      const resolved = path.resolve(manager._getCWD(), baseFilename);
      console.log(
        `🔍 [TRACE-EXECUTE_ACTIONS] resolveSaveFilePath Priority3 自动生成路径 | baseFilename=${baseFilename} | cwd=${manager._getCWD()} | resolved=${resolved}`
      );
      return resolved;
    }

    // No auto_save, no saveFile, no filename → return null (caller should show dialog)
    console.log(`🔍 [TRACE-EXECUTE_ACTIONS] resolveSaveFilePath 无匹配条件 → 返回null（需要弹窗）`);
    return null;
  }

  /**
   * Get current working directory
   * @returns {string}
   * @private
   */
  static _getCWD() {
    if (window.chatManager && typeof window.chatManager.getCurrentWorkingDirectory === 'function') {
      const cwd = window.chatManager.getCurrentWorkingDirectory();
      if (!cwd) throw new Error('Select a working directory first');
      console.log(`🔍 [TRACE-EXECUTE_ACTIONS] _getCWD | source=chatManager | cwd=${cwd}`);
      return cwd;
    }
    const fallback = typeof process !== 'undefined' && process.cwd ? process.cwd() : '/tmp';
    console.log(`🔍 [TRACE-EXECUTE_ACTIONS] _getCWD | source=fallback | cwd=${fallback}`);
    return fallback;
  }

  /**
   * Save text content directly to a file path without showing save dialog
   * @param {string} content - File content
   * @param {string} filePath - Full file path where to save the content
   * @returns {Promise<boolean>} Success status
   */
  static async saveTextFileToFile(manager, content, filePath) {
    try {
      console.log(`🔍 [TRACE-EXECUTE_ACTIONS] saveTextFileToFile 入口 | filePath=${filePath}`);

      // Method 1: window.electronAPI.writeFile (preload contextBridge)
      if (window.electronAPI && window.electronAPI.writeFile) {
        console.log(`🔍 [TRACE-EXECUTE_ACTIONS] saveTextFileToFile 使用electronAPI.writeFile | filePath=${filePath}`);
        const result = await window.electronAPI.writeFile(filePath, content);
        if (result && result.success) {
          console.log(`📁 [ActionManager] File saved successfully to: ${filePath}`);
          return true;
        } else {
          console.error(`❌ [ActionManager] electronAPI.writeFile failed for: ${filePath}`, result?.error);
        }
      }

      // Method 2: try saveFile API (shows dialog - not ideal for auto_save)
      if (window.electronAPI && window.electronAPI.saveFile) {
        console.warn(
          `⚠️ [ActionManager] All direct write methods unavailable, falling back to saveFile (may show dialog)`
        );
        const success = await window.electronAPI.saveFile(filePath, content);
        if (success) {
          console.log(`📁 [ActionManager] File saved successfully to: ${filePath}`);
          return true;
        } else {
          console.error(`❌ [ActionManager] Failed to save file to: ${filePath}`);
          return false;
        }
      }

      // Final fallback: browser download
      console.warn(`⚠️ [ActionManager] All file save methods unavailable, using browser download`);
      const tempFilename = filePath.split('/').pop() || 'temp_file.gbk';
      manager.downloadTextFile(content, tempFilename);
      console.warn(
        `⚠️ [ActionManager] File saved with name "${tempFilename}". Manual renaming to "${filePath}" may be required.`
      );
      return true;
    } catch (error) {
      console.error(`❌ [ActionManager] Error saving file to "${filePath}":`, error);
      return false;
    }
  }

  /**
   * Auto-open generated GBK file in a new CodeXomics window
   */
  static async autoOpenGeneratedGBK(manager, genbankContent, filename) {
    try {
      console.log(`🔄 [ActionManager] Auto-opening generated GBK file: ${filename}`);
      const contentSize = typeof genbankContent === 'string' ? genbankContent.length : 0;

      if (window.electronAPI && typeof window.electronAPI.createNewMainWindow === 'function') {
        try {
          const result = await window.electronAPI.createNewMainWindow(filename);
          if (result && result.success) {
            console.log(`✅ [ActionManager] Successfully opened generated GBK file in new window: ${filename}`);
            return true;
          }
          console.warn('⚠️ [ActionManager] electronAPI new-window GBK open failed:', result?.error);
        } catch (error) {
          console.warn('⚠️ [ActionManager] electronAPI new-window GBK open threw:', error);
        }
      }

      const rendererIpc = (typeof window !== 'undefined' && window.ipcRenderer) || globalThis.ipcRenderer;
      if (rendererIpc && typeof rendererIpc.invoke === 'function') {
        try {
          const result = await rendererIpc.invoke('createNewMainWindow', filename);
          if (result && result.success) {
            console.log(`✅ [ActionManager] Successfully opened generated GBK file via safe IPC: ${filename}`);
            return true;
          }
          console.warn('⚠️ [ActionManager] safe IPC new-window GBK open failed:', result?.error);
        } catch (error) {
          console.warn('⚠️ [ActionManager] safe IPC new-window GBK open threw:', error);
        }
      }

      console.warn(
        `⚠️ [ActionManager] Generated GBK file saved (${contentSize} bytes) but no new-window opener was available`
      );
      return false;
    } catch (error) {
      console.error('❌ [ActionManager] Error auto-opening generated GBK file:', error);
      manager.genomeBrowser.showNotification(
        'Generated GBK file saved but could not be opened automatically',
        'warning'
      );
      return false;
    }
  }

  /**
   * Generate and save GBK file from execution copy with modification history
   */
  static async generateAndSaveGBKFromCopy(manager, executionActionsCopy, executionGenomeData = null) {
    try {
      // Check if we have genome data to export
      if (!manager.genomeBrowser.currentSequence) {
        manager.genomeBrowser.showNotification('No genome data available for GBK export', 'warning');
        return;
      }

      // Check if ExportManager is available
      if (!manager.genomeBrowser.exportManager) {
        manager.genomeBrowser.showNotification('Export functionality not available', 'error');
        return;
      }

      // Generate GBK content using ExportManager
      const chromosomes = Object.keys(manager.genomeBrowser.currentSequence);
      let genbankContent = '';

      chromosomes.forEach(chr => {
        // Apply sequence modifications if any exist
        const modifiedSequence = manager.applySequenceModifications(chr, manager.genomeBrowser.currentSequence[chr]);
        const sequence = modifiedSequence;

        // 🔧 CRITICAL FIX: Use execution genome data for features to preserve strand information
        const featuresSource =
          executionGenomeData?.annotations?.[chr] || manager.genomeBrowser.currentAnnotations?.[chr] || [];

        // Adjust feature positions based on sequence modifications
        const adjustedFeatures = manager.adjustFeaturePositions(chr, featuresSource);
        const features = adjustedFeatures;

        // Get executed actions for modification history from execution copy
        const executedActions = executionActionsCopy.filter(action => action.status === manager.STATUS.COMPLETED);
        const relevantActions = executedActions.filter(action => action.metadata && action.metadata.chromosome === chr);

        // GenBank header
        genbankContent += `LOCUS       ${chr.padEnd(16)} ${sequence.length} bp    DNA     linear   UNK ${new Date().toISOString().slice(0, 10).replace(/-/g, '-')}\n`;
        genbankContent += `DEFINITION  ${chr} - Modified with sequence actions (${relevantActions.length} modifications)\n`;
        genbankContent += `ACCESSION   ${chr}\n`;
        genbankContent += `VERSION     ${chr}\n`;
        genbankContent += `KEYWORDS    genome editing, sequence modification, action execution\n`;
        genbankContent += `SOURCE      .\n`;
        genbankContent += `  ORGANISM  .\n`;

        // Add modification history as comments
        if (relevantActions.length > 0) {
          genbankContent += `COMMENT     MODIFICATION HISTORY:\n`;
          genbankContent += `COMMENT     This sequence has been modified using CodeXomics Action Manager.\n`;
          genbankContent += `COMMENT     Total modifications: ${relevantActions.length}\n`;
          genbankContent += `COMMENT     Export timestamp: ${new Date().toISOString()}\n`;
          genbankContent += `COMMENT     \n`;

          relevantActions.forEach((action, index) => {
            genbankContent += `COMMENT     Modification ${index + 1}:\n`;
            genbankContent += `COMMENT       Action ID: ${action.id}\n`;
            genbankContent += `COMMENT       Type: ${action.type}\n`;
            genbankContent += `COMMENT       Target: ${action.target}\n`;
            genbankContent += `COMMENT       Description: ${action.details || 'N/A'}\n`;
            genbankContent += `COMMENT       Executed: ${action.executionEnd ? new Date(action.executionEnd).toISOString() : 'N/A'}\n`;
            genbankContent += `COMMENT       Duration: ${action.actualTime ? action.actualTime + 'ms' : 'N/A'}\n`;

            // Add specific details based on action type
            if (action.metadata) {
              if (action.metadata.start && action.metadata.end) {
                genbankContent += `COMMENT       Position: ${action.metadata.start}-${action.metadata.end}\n`;
                genbankContent += `COMMENT       Length: ${action.metadata.end - action.metadata.start + 1} bp\n`;
              }
              if (action.metadata.strand) {
                genbankContent += `COMMENT       Strand: ${action.metadata.strand}\n`;
              }
            }

            // Add result information if available
            if (action.result) {
              if (action.result.sequenceLength) {
                genbankContent += `COMMENT       Sequence length: ${action.result.sequenceLength} bp\n`;
              }
              if (action.result.featuresCount !== undefined) {
                genbankContent += `COMMENT       Affected features: ${action.result.featuresCount}\n`;
              }
            }

            genbankContent += `COMMENT     \n`;
          });
        }
        genbankContent += `FEATURES             Location/Qualifiers\n`;
        genbankContent += `     source          1..${sequence.length}\n`;

        // Add features
        features.forEach(feature => {
          // Primers are managed separately by PrimerManager (sidecar) and must
          // never be written into an exported genome file.
          const featureType = String(feature?.type || '').toLowerCase();
          if (featureType === 'primer' || featureType === 'primer_bind') return;

          const location =
            feature.strand === '-'
              ? `complement(${feature.start}..${feature.end})`
              : `${feature.start}..${feature.end}`;

          genbankContent += `     ${feature.type.padEnd(15)} ${location}\n`;

          // Add comprehensive qualifier information
          // Priority order: qualifiers object properties, then direct properties
          const qualifiers = feature.qualifiers || {};

          // Gene name/identifier
          const geneName = qualifiers.gene || feature.name || qualifiers.locus_tag;
          if (geneName) {
            genbankContent += `                     /gene="${geneName}"\n`;
          }

          // Locus tag (if different from gene name)
          if (qualifiers.locus_tag && qualifiers.locus_tag !== geneName) {
            genbankContent += `                     /locus_tag="${qualifiers.locus_tag}"\n`;
          }

          // Product description
          const product = qualifiers.product || feature.product;
          if (product) {
            genbankContent += `                     /product="${product}"\n`;
          }

          // Protein ID
          if (qualifiers.protein_id) {
            genbankContent += `                     /protein_id="${qualifiers.protein_id}"\n`;
          }

          // Translation (for CDS features)
          if (feature.type === 'CDS' && qualifiers.translation) {
            genbankContent += `                     /translation="${qualifiers.translation}"\n`;
          }

          // Codon start
          if (qualifiers.codon_start) {
            genbankContent += `                     /codon_start=${qualifiers.codon_start}\n`;
          }

          // Transl table
          if (qualifiers.transl_table) {
            genbankContent += `                     /transl_table=${qualifiers.transl_table}\n`;
          }

          // Function/EC number
          if (qualifiers.EC_number) {
            genbankContent += `                     /EC_number="${qualifiers.EC_number}"\n`;
          }

          // GO terms
          if (qualifiers.GO_component) {
            genbankContent += `                     /GO_component="${qualifiers.GO_component}"\n`;
          }
          if (qualifiers.GO_function) {
            genbankContent += `                     /GO_function="${qualifiers.GO_function}"\n`;
          }
          if (qualifiers.GO_process) {
            genbankContent += `                     /GO_process="${qualifiers.GO_process}"\n`;
          }

          // Database cross-references
          if (qualifiers.db_xref) {
            if (Array.isArray(qualifiers.db_xref)) {
              qualifiers.db_xref.forEach(xref => {
                genbankContent += `                     /db_xref="${xref}"\n`;
              });
            } else {
              genbankContent += `                     /db_xref="${qualifiers.db_xref}"\n`;
            }
          }

          // Inference
          if (qualifiers.inference) {
            genbankContent += `                     /inference="${qualifiers.inference}"\n`;
          }

          // Notes (combine multiple sources)
          const notes = [];
          if (qualifiers.note) {
            if (Array.isArray(qualifiers.note)) {
              notes.push(...qualifiers.note);
            } else {
              notes.push(qualifiers.note);
            }
          }
          if (feature.note && !notes.includes(feature.note)) {
            notes.push(feature.note);
          }

          notes.forEach(note => {
            genbankContent += `                     /note="${note}"\n`;
          });
        });

        genbankContent += `ORIGIN\n`;

        // Add sequence in GenBank format (60 chars per line, numbered)
        for (let i = 0; i < sequence.length; i += 60) {
          const lineNum = (i + 1).toString().padStart(9);
          const seqLine = sequence.substring(i, i + 60).toLowerCase();
          const formattedSeq = seqLine.match(/.{1,10}/g)?.join(' ') || seqLine;
          genbankContent += `${lineNum} ${formattedSeq}\n`;
        }

        genbankContent += `//\n\n`;
      });

      // Save the generated GBK file
      const fileName = `modified_genome_${new Date().toISOString().replace(/[:.]/g, '-')}.gbk`;
      manager.genomeBrowser.exportManager.downloadFile(genbankContent, fileName, 'text/plain');

      manager.genomeBrowser.showNotification(`GBK file exported successfully: ${fileName}`, 'success');
      console.log(`✅ [ActionManager] GBK file generated: ${fileName}`);
    } catch (error) {
      console.error('❌ [ActionManager] Error generating GBK file:', error);
      manager.genomeBrowser.showNotification('Error generating GBK file', 'error');
    }
  }

  /**
   * Generate and save GBK file after action execution
   */
  static async generateAndSaveGBK(manager) {
    try {
      // Check if we have genome data to export
      if (!manager.genomeBrowser.currentSequence) {
        manager.genomeBrowser.showNotification('No genome data available for GBK export', 'warning');
        return;
      }

      // Check if ExportManager is available
      if (!manager.genomeBrowser.exportManager) {
        manager.genomeBrowser.showNotification('Export functionality not available', 'error');
        return;
      }

      // Generate GBK content using ExportManager
      const chromosomes = Object.keys(manager.genomeBrowser.currentSequence);
      let genbankContent = '';

      chromosomes.forEach(chr => {
        // Apply sequence modifications if any exist
        const modifiedSequence = manager.applySequenceModifications(chr, manager.genomeBrowser.currentSequence[chr]);
        const sequence = modifiedSequence;

        // Adjust feature positions based on sequence modifications
        const adjustedFeatures = manager.adjustFeaturePositions(
          chr,
          manager.genomeBrowser.currentAnnotations[chr] || []
        );
        const features = adjustedFeatures;

        // Get executed actions for modification history
        const executedActions = manager.actions.filter(action => action.status === manager.STATUS.COMPLETED);
        const relevantActions = executedActions.filter(action => action.metadata && action.metadata.chromosome === chr);

        // GenBank header
        genbankContent += `LOCUS       ${chr.padEnd(16)} ${sequence.length} bp    DNA     linear   UNK ${new Date().toISOString().slice(0, 10).replace(/-/g, '-')}\n`;
        genbankContent += `DEFINITION  ${chr} - Modified with sequence actions (${relevantActions.length} modifications)\n`;
        genbankContent += `ACCESSION   ${chr}\n`;
        genbankContent += `VERSION     ${chr}\n`;
        genbankContent += `KEYWORDS    genome editing, sequence modification, action execution\n`;
        genbankContent += `SOURCE      .\n`;
        genbankContent += `  ORGANISM  .\n`;

        // Add modification history as comments
        if (relevantActions.length > 0) {
          genbankContent += `COMMENT     MODIFICATION HISTORY:\n`;
          genbankContent += `COMMENT     This sequence has been modified using CodeXomics Action Manager.\n`;
          genbankContent += `COMMENT     Total modifications: ${relevantActions.length}\n`;
          genbankContent += `COMMENT     Export timestamp: ${new Date().toISOString()}\n`;
          genbankContent += `COMMENT     \n`;

          relevantActions.forEach((action, index) => {
            genbankContent += `COMMENT     Modification ${index + 1}:\n`;
            genbankContent += `COMMENT       Action ID: ${action.id}\n`;
            genbankContent += `COMMENT       Type: ${action.type}\n`;
            genbankContent += `COMMENT       Target: ${action.target}\n`;
            genbankContent += `COMMENT       Description: ${action.details || 'N/A'}\n`;
            genbankContent += `COMMENT       Executed: ${action.executionEnd ? new Date(action.executionEnd).toISOString() : 'N/A'}\n`;
            genbankContent += `COMMENT       Duration: ${action.actualTime ? action.actualTime + 'ms' : 'N/A'}\n`;

            // Add specific details based on action type
            if (action.metadata) {
              if (action.metadata.start && action.metadata.end) {
                genbankContent += `COMMENT       Position: ${action.metadata.start}-${action.metadata.end}\n`;
                genbankContent += `COMMENT       Length: ${action.metadata.end - action.metadata.start + 1} bp\n`;
              }
              if (action.metadata.strand) {
                genbankContent += `COMMENT       Strand: ${action.metadata.strand}\n`;
              }
            }

            // Add result information if available
            if (action.result) {
              if (action.result.sequenceLength) {
                genbankContent += `COMMENT       Sequence length: ${action.result.sequenceLength} bp\n`;
              }
              if (action.result.featuresCount !== undefined) {
                genbankContent += `COMMENT       Affected features: ${action.result.featuresCount}\n`;
              }
            }

            genbankContent += `COMMENT     \n`;
          });
        }
        genbankContent += `FEATURES             Location/Qualifiers\n`;
        genbankContent += `     source          1..${sequence.length}\n`;

        // Add features
        features.forEach(feature => {
          // Primers are managed separately by PrimerManager (sidecar) and must
          // never be written into an exported genome file.
          const featureType = String(feature?.type || '').toLowerCase();
          if (featureType === 'primer' || featureType === 'primer_bind') return;

          const location =
            feature.strand === '-'
              ? `complement(${feature.start}..${feature.end})`
              : `${feature.start}..${feature.end}`;

          genbankContent += `     ${feature.type.padEnd(15)} ${location}\n`;

          // Add comprehensive qualifier information
          // Priority order: qualifiers object properties, then direct properties
          const qualifiers = feature.qualifiers || {};

          // Gene name/identifier
          const geneName = qualifiers.gene || feature.name || qualifiers.locus_tag;
          if (geneName) {
            genbankContent += `                     /gene="${geneName}"\n`;
          }

          // Locus tag (if different from gene name)
          if (qualifiers.locus_tag && qualifiers.locus_tag !== geneName) {
            genbankContent += `                     /locus_tag="${qualifiers.locus_tag}"\n`;
          }

          // Product description
          const product = qualifiers.product || feature.product;
          if (product) {
            genbankContent += `                     /product="${product}"\n`;
          }

          // Protein ID
          if (qualifiers.protein_id) {
            genbankContent += `                     /protein_id="${qualifiers.protein_id}"\n`;
          }

          // Translation (for CDS features)
          if (feature.type === 'CDS' && qualifiers.translation) {
            genbankContent += `                     /translation="${qualifiers.translation}"\n`;
          }

          // Codon start
          if (qualifiers.codon_start) {
            genbankContent += `                     /codon_start=${qualifiers.codon_start}\n`;
          }

          // Transl table
          if (qualifiers.transl_table) {
            genbankContent += `                     /transl_table=${qualifiers.transl_table}\n`;
          }

          // Function/EC number
          if (qualifiers.EC_number) {
            genbankContent += `                     /EC_number="${qualifiers.EC_number}"\n`;
          }

          // GO terms
          if (qualifiers.GO_component) {
            genbankContent += `                     /GO_component="${qualifiers.GO_component}"\n`;
          }
          if (qualifiers.GO_function) {
            genbankContent += `                     /GO_function="${qualifiers.GO_function}"\n`;
          }
          if (qualifiers.GO_process) {
            genbankContent += `                     /GO_process="${qualifiers.GO_process}"\n`;
          }

          // Database cross-references
          if (qualifiers.db_xref) {
            if (Array.isArray(qualifiers.db_xref)) {
              qualifiers.db_xref.forEach(xref => {
                genbankContent += `                     /db_xref="${xref}"\n`;
              });
            } else {
              genbankContent += `                     /db_xref="${qualifiers.db_xref}"\n`;
            }
          }

          // Inference
          if (qualifiers.inference) {
            genbankContent += `                     /inference="${qualifiers.inference}"\n`;
          }

          // Notes (combine multiple sources)
          const notes = [];
          if (qualifiers.note) {
            if (Array.isArray(qualifiers.note)) {
              notes.push(...qualifiers.note);
            } else {
              notes.push(qualifiers.note);
            }
          }
          if (feature.note && !notes.includes(feature.note)) {
            notes.push(feature.note);
          }

          notes.forEach(note => {
            genbankContent += `                     /note="${note}"\n`;
          });
        });

        genbankContent += `ORIGIN\n`;

        // Add sequence in GenBank format (60 chars per line, numbered)
        for (let i = 0; i < sequence.length; i += 60) {
          const lineNum = (i + 1).toString().padStart(9);
          const seqLine = sequence.substring(i, i + 60).toLowerCase();
          const formattedSeq = seqLine.match(/.{1,10}/g)?.join(' ') || seqLine;
          genbankContent += `${lineNum} ${formattedSeq}\n`;
        }

        genbankContent += `//\n\n`;
      });

      // Prompt user to save the file
      await manager.promptSaveGBK(genbankContent);
    } catch (error) {
      console.error('Error generating GBK file:', error);
      manager.genomeBrowser.showNotification('Error generating GBK file', 'error');
    }
  }

  /**
   * Prompt user to save GBK file
   */
  static async promptSaveGBK(manager, content) {
    try {
      if (!window.electronAPI?.showSaveDialog) {
        throw new Error('Main-process save dialog API is unavailable');
      }

      const result = await window.electronAPI.showSaveDialog({
        title: 'Save modified genome as GenBank file',
        defaultPath: 'modified_genome.gbk',
        filters: [
          { name: 'GenBank Files', extensions: ['gbk', 'gb', 'genbank'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });

      if (!result.canceled && result.filePath) {
        if (!window.electronAPI?.writeFile) {
          throw new Error('Main-process file write API is unavailable');
        }
        const writeResult = await window.electronAPI.writeFile(result.filePath, content);
        if (!writeResult?.success) {
          throw new Error(writeResult?.error || `Failed to write file: ${result.filePath}`);
        }

        manager.genomeBrowser.showNotification(`GBK file saved to: ${result.filePath}`, 'success');
      }
    } catch (error) {
      console.error('Error saving GBK file:', error);

      // Fallback to browser download if Electron dialog fails
      manager.downloadGBKFile(content);
    }
  }

  /**
   * Fallback method to download GBK file using browser
   */
  static downloadGBKFile(manager, content) {
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = 'modified_genome.gbk';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    URL.revokeObjectURL(url);

    manager.genomeBrowser.showNotification('GBK file downloaded as modified_genome.gbk', 'success');
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ActionFileExport;
} else {
  window.ActionFileExport = ActionFileExport;
}
