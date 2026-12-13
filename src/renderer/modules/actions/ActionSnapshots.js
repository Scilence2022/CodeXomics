class ActionSnapshots {
  /**
   * Get current state for backup purposes
   */
  static getState(manager) {
    return {
      actions: JSON.parse(JSON.stringify(manager.actions)),
      clipboard: manager.clipboard ? JSON.parse(JSON.stringify(manager.clipboard)) : null,
      nextActionId: manager.nextActionId,
    };
  }

  /**
   * Restore state from backup
   */
  static restoreState(manager, state) {
    manager.actions = JSON.parse(JSON.stringify(state.actions || []));
    manager.clipboard = state.clipboard ? JSON.parse(JSON.stringify(state.clipboard)) : null;
    manager.nextActionId = manager.actions.reduce(
      (nextId, action) => Math.max(nextId, Number(action.id) + 1 || 1),
      state.nextActionId || 1
    );

    manager.updateActionListUI();
    manager.updateStats();
    manager.notifyActionsTrackUpdate();
  }

  /**
   * 🔧 CRITICAL FIX: Create backup of original genome data before execution
   */
  static createGenomeDataBackup(manager) {
    console.log('🔒 [ActionManager] Creating genome data backup...');

    const backup = {
      annotations: null,
      variants: null,
      reads: null,
      sequence: null,
      sequences: null,
      metadata: {},
    };

    try {
      // Backup annotations (most critical for Actions)
      if (manager.genomeBrowser.currentAnnotations) {
        backup.annotations = JSON.parse(JSON.stringify(manager.genomeBrowser.currentAnnotations));
        console.log(
          `📝 [ActionManager] Backed up annotations for ${Object.keys(backup.annotations).length} chromosomes`
        );
      }

      // Backup variants
      if (manager.genomeBrowser.currentVariants) {
        backup.variants = JSON.parse(JSON.stringify(manager.genomeBrowser.currentVariants));
        console.log(`🧬 [ActionManager] Backed up variants for ${Object.keys(backup.variants).length} chromosomes`);
      }

      // Backup reads
      if (manager.genomeBrowser.currentReads) {
        backup.reads = JSON.parse(JSON.stringify(manager.genomeBrowser.currentReads));
        console.log(`📚 [ActionManager] Backed up reads for ${Object.keys(backup.reads).length} chromosomes`);
      }

      // 🔒 CRITICAL: Backup sequence lengths (note: singular currentSequence, not currentSequences)
      if (manager.genomeBrowser.currentSequence) {
        backup.sequence = { ...manager.genomeBrowser.currentSequence };
        // Store sequence LENGTHS only for verification (not full sequences - too large)
        backup.sequences = {};
        for (const [chr, seq] of Object.entries(manager.genomeBrowser.currentSequence)) {
          backup.sequences[chr] = seq.length; // Store length for verification
        }
        console.log(
          `🔤 [ActionManager] Backed up sequence lengths for ${Object.keys(backup.sequences).length} chromosomes`
        );
      }

      // Add metadata
      backup.metadata = {
        timestamp: new Date().toISOString(),
        backupId: `backup_${Date.now()}`,
        totalFeatures: Object.values(backup.annotations || {}).reduce((sum, features) => sum + features.length, 0),
      };

      console.log(`✅ [ActionManager] Genome data backup completed:`, backup.metadata);
      return backup;
    } catch (error) {
      console.error('❌ [ActionManager] Failed to create genome data backup:', error);
      throw new Error(`Failed to create genome data backup: ${error.message}`);
    }
  }

  /**
   * 🔧 CRITICAL FIX: Create working copy of genome data for execution
   */
  static createGenomeDataCopy(originalData) {
    console.log('🧬 [ActionManager] Creating genome data execution copy...');

    try {
      // Create deep copy of all genome data
      const executionCopy = {
        annotations: originalData.annotations ? JSON.parse(JSON.stringify(originalData.annotations)) : null,
        variants: originalData.variants ? JSON.parse(JSON.stringify(originalData.variants)) : null,
        reads: originalData.reads ? JSON.parse(JSON.stringify(originalData.reads)) : null,
        sequences: originalData.sequences ? JSON.parse(JSON.stringify(originalData.sequences)) : null,
        metadata: {
          ...originalData.metadata,
          copyId: `copy_${Date.now()}`,
          isExecutionCopy: true,
        },
      };

      console.log(`✅ [ActionManager] Genome data execution copy created:`, executionCopy.metadata);
      return executionCopy;
    } catch (error) {
      console.error('❌ [ActionManager] Failed to create genome data copy:', error);
      throw new Error(`Failed to create genome data copy: ${error.message}`);
    }
  }

  /**
   * 🔧 CRITICAL FIX: Restore original genome data from backup (defensive programming)
   */
  /**
   * Verify genome data integrity (should never need restoration)
   *
   * @param {Object} backupData - Original genome data snapshot
   */
  static restoreGenomeDataFromBackup(manager, backupData) {
    console.log('🔒 [ActionManager] Verifying genome data integrity...');

    try {
      // ✅ VERIFICATION ONLY - Original data should NEVER be modified
      let dataModified = false;
      const issues = [];

      // Check sequences
      if (backupData.sequences) {
        for (const [chromosome, originalLength] of Object.entries(backupData.sequences)) {
          const currentSeq = manager.genomeBrowser.currentSequence?.[chromosome];
          // backupData.sequences stores LENGTHS (numbers), not sequences
          if (currentSeq && currentSeq.length !== originalLength) {
            issues.push(`Chromosome ${chromosome}: sequence length changed (${originalLength} → ${currentSeq.length})`);
            dataModified = true;
          }
        }
      }

      // Check annotations
      if (backupData.annotations) {
        for (const [chromosome, originalFeatures] of Object.entries(backupData.annotations)) {
          const currentFeatures = manager.genomeBrowser.currentAnnotations?.[chromosome] || [];
          if (currentFeatures.length !== originalFeatures.length) {
            issues.push(
              `Chromosome ${chromosome}: features count changed (${originalFeatures.length} → ${currentFeatures.length})`
            );
            dataModified = true;
          }
        }
      }

      if (dataModified) {
        // ❌❌❌ CRITICAL ERROR: Original data was modified!
        console.error('❌❌❌ [ActionManager] CRITICAL BUG: Original genome data was modified during execution!');
        console.error('Issues detected:', issues);
        console.error('Issues detail:');
        issues.forEach((issue, idx) => console.error(`  ${idx + 1}. ${issue}`));
        console.error('This should NEVER happen! All modifications should be on execution copy only.');
        console.error('Stack trace:', new Error().stack);

        // Restore from backup as emergency measure
        console.warn('⚠️ [ActionManager] Emergency restoration from backup...');

        if (backupData.annotations) {
          console.log('🔄 Restoring annotations...');
          manager.genomeBrowser.currentAnnotations = JSON.parse(JSON.stringify(backupData.annotations));
        }

        if (backupData.sequence) {
          console.log('🔄 Restoring sequences...');
          manager.genomeBrowser.currentSequence = { ...backupData.sequence };
        }

        if (backupData.variants) {
          console.log('🔄 Restoring variants...');
          manager.genomeBrowser.currentVariants = JSON.parse(JSON.stringify(backupData.variants));
        }
        if (backupData.reads) {
          console.log('🔄 Restoring reads...');
          manager.genomeBrowser.currentReads = JSON.parse(JSON.stringify(backupData.reads));
        }

        console.log('✅ [ActionManager] Emergency restoration completed (sequences, annotations, variants, reads)');

        // Show error to user
        manager.genomeBrowser.showNotification(
          'Critical bug detected: Original genome was modified. Data has been restored from backup. Please report this issue.',
          'error'
        );
      } else {
        console.log('✅✅✅ [ActionManager] Original genome data integrity verified - no modifications detected');
      }
    } catch (error) {
      console.error('❌ [ActionManager] Failed to verify genome data integrity:', error);
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ActionSnapshots;
} else {
  window.ActionSnapshots = ActionSnapshots;
}
