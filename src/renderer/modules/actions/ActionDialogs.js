class ActionDialogs {
  /**
   * Show sequence selection modal
   */
  static showSequenceSelectionModal(manager, operation) {
    manager.currentOperation = operation;

    if (manager.genomeBrowser.currentSequenceSelection?.wrapsOrigin) {
      manager.requireLinearSelection({ wrapsOrigin: true }, operation.charAt(0).toUpperCase() + operation.slice(1));
      return;
    }

    // Populate chromosome dropdown
    manager.populateChromosomeSelect();

    // Set default values - prioritize manual selection, then gene selection, then current view
    let defaultChromosome = null;
    let defaultStart = 1;
    let defaultEnd = 1000;
    let selectionSource = 'default';

    // Priority 1: Check if there's a manual sequence selection
    if (manager.genomeBrowser.currentSequenceSelection) {
      const selection = manager.getActiveSelection();
      defaultChromosome = selection.chromosome;
      defaultStart = selection.start;
      defaultEnd = selection.end;
      selectionSource = 'manual';

      console.log('Using manual sequence selection for action:', {
        chromosome: defaultChromosome,
        start: defaultStart,
        end: defaultEnd,
        length: defaultEnd - defaultStart + 1,
        source: 'manual track selection',
      });
    } else if (
      // Priority 2: Check if there's an active gene selection (from sequenceSelection)
      manager.genomeBrowser.sequenceSelection &&
      manager.genomeBrowser.sequenceSelection.active &&
      manager.genomeBrowser.sequenceSelection.source === 'gene'
    ) {
      const selection = manager.genomeBrowser.sequenceSelection;
      defaultChromosome = selection.chromosome || manager.genomeBrowser.currentChromosome;
      defaultStart = parseInt(selection.start) || 1;
      defaultEnd = parseInt(selection.end) || defaultStart + 1000;
      selectionSource = 'gene';

      console.log('Using active gene selection for action:', {
        chromosome: defaultChromosome,
        start: defaultStart,
        end: defaultEnd,
        gene: selection.geneName,
        source: 'gene selection',
      });
    } else if (manager.genomeBrowser.selectedGene && manager.genomeBrowser.selectedGene.gene) {
      // Priority 3: Check if there's a selected gene (from selectedGene)
      const gene = manager.genomeBrowser.selectedGene.gene;
      defaultChromosome = gene.chromosome || manager.genomeBrowser.currentChromosome;
      defaultStart = parseInt(gene.start) || 1;
      defaultEnd = parseInt(gene.end) || defaultStart + 1000;
      selectionSource = 'selectedGene';

      console.log('Using selected gene for action:', {
        chromosome: defaultChromosome,
        start: defaultStart,
        end: defaultEnd,
        gene: gene.name || gene.locus_tag,
        source: 'selected gene',
      });
    } else if (manager.genomeBrowser.currentChromosome) {
      // Priority 4: Fall back to current genome view
      defaultChromosome = manager.genomeBrowser.currentChromosome;
      const sequenceLength = manager.genomeBrowser.currentSequence?.[defaultChromosome]?.length || 0;
      const viewStart = Number(manager.genomeBrowser.currentPosition?.start) || 0;
      const viewEnd = Number(manager.genomeBrowser.currentPosition?.end) || 0;
      if (operation !== 'paste' && sequenceLength > 0 && (viewStart >= sequenceLength || viewEnd > sequenceLength)) {
        manager.genomeBrowser.showNotification(
          'A cross-origin circular view cannot prefill one linear action interval.',
          'warning'
        );
        return;
      }
      defaultStart = viewStart + 1;
      defaultEnd = viewEnd || defaultStart + 999;
      selectionSource = 'viewport';

      console.log('Using current view for action (no selection):', {
        chromosome: defaultChromosome,
        start: defaultStart,
        end: defaultEnd,
        source: 'current viewport',
      });
    }

    // Set form values
    if (defaultChromosome) {
      document.getElementById('chromosomeSelectSeq').value = defaultChromosome;
    }
    document.getElementById('startPositionSeq').value = operation === 'paste' ? '' : defaultStart;
    document.getElementById('endPositionSeq').value = operation === 'paste' ? '' : defaultEnd;
    document.getElementById('strandSelectSeq').value = '+'; // Default to forward strand

    // Update modal title based on operation and selection source
    const titleMap = {
      copy: 'Copy Sequence',
      cut: 'Cut Sequence',
      paste: 'Paste Sequence',
      delete: 'Delete Sequence',
    };

    const baseTitle = titleMap[operation] || 'Select Sequence';
    let sourceIndicator = '';

    // Add indicator based on selection source
    switch (selectionSource) {
      case 'manual':
        sourceIndicator = ' (Using Manual Selection)';
        break;
      case 'gene':
        sourceIndicator = ' (Using Gene Selection)';
        break;
      case 'selectedGene':
        sourceIndicator = ' (Using Selected Gene)';
        break;
      case 'viewport':
        sourceIndicator = ' (Using Current View)';
        break;
    }

    document.getElementById('sequenceSelectionTitle').textContent = baseTitle + sourceIndicator;

    // Show modal
    const modal = document.getElementById('sequenceSelectionModal');
    if (modal) {
      modal.classList.add('show');
    }

    // Update preview after setting values
    setTimeout(() => {
      manager.updateSequencePreview();
    }, 100);
  }

  /**
   * Populate chromosome select dropdown
   */
  static populateChromosomeSelect(manager) {
    const select = document.getElementById('chromosomeSelectSeq');
    select.innerHTML = '<option value="">Select chromosome...</option>';

    if (manager.genomeBrowser.currentSequence) {
      Object.keys(manager.genomeBrowser.currentSequence).forEach(chromosome => {
        const option = document.createElement('option');
        option.value = chromosome;
        option.textContent = chromosome;
        select.appendChild(option);
      });
    }
  }

  /**
   * Show sequence insert modal
   */
  static showSequenceInsertModal(manager) {
    const modal = document.getElementById('sequenceInsertModal');
    if (!modal) return;

    // Populate chromosome dropdown for insert modal
    manager.populateChromosomeSelectInsert();

    // Set default values
    const defaultChromosome = manager.genomeBrowser.currentChromosome || '';
    const defaultPosition = manager.cursorPosition || 1;

    // Set default values
    const chrSelect = document.getElementById('chromosomeSelectInsert');
    const posInput = document.getElementById('insertPositionSeq');
    const seqTextarea = document.getElementById('insertSequenceText');

    if (chrSelect) chrSelect.value = defaultChromosome;
    if (posInput) posInput.value = defaultPosition;
    if (seqTextarea) seqTextarea.value = '';

    // Clear validation message
    const validationMsg = document.getElementById('sequenceValidation');
    if (validationMsg) validationMsg.textContent = '';

    // Show modal
    modal.style.display = 'block';

    // Setup event listeners for this modal instance
    manager.setupInsertModalEventListeners();
  }

  /**
   * Populate chromosome select for insert modal
   */
  static populateChromosomeSelectInsert(manager) {
    const select = document.getElementById('chromosomeSelectInsert');
    select.innerHTML = '<option value="">Select chromosome...</option>';

    if (manager.genomeBrowser.currentSequence) {
      Object.keys(manager.genomeBrowser.currentSequence).forEach(chromosome => {
        const option = document.createElement('option');
        option.value = chromosome;
        option.textContent = chromosome;
        select.appendChild(option);
      });
    }
  }

  /**
   * Setup event listeners for insert modal
   */
  static setupInsertModalEventListeners(manager) {
    // Remove existing listeners to prevent duplicates
    const confirmBtn = document.getElementById('confirmSequenceInsert');
    const seqTextarea = document.getElementById('insertSequenceText');

    if (confirmBtn) {
      confirmBtn.replaceWith(confirmBtn.cloneNode(true));
      const newConfirmBtn = document.getElementById('confirmSequenceInsert');
      newConfirmBtn.addEventListener('click', () => manager.confirmSequenceInsert());
    }

    if (seqTextarea) {
      seqTextarea.addEventListener('input', () => manager.validateInsertSequence());
    }
  }

  /**
   * Show sequence replace modal
   */
  static showSequenceReplaceModal(manager, selectionInfo) {
    // Create modal if it doesn't exist
    let modal = document.getElementById('sequenceReplaceModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'sequenceReplaceModal';
      modal.className = 'modal';
      modal.innerHTML = `
                <div class="modal-content">
                    <div class="modal-header">
                        <h3><i class="fas fa-exchange-alt"></i> Replace Sequence</h3>
                        <button class="modal-close" onclick="actionManager.closeSequenceReplaceModal()">&times;</button>
                    </div>
                    <div class="modal-body">
                        <div class="form-group">
                            <label>Target Region:</label>
                            <div id="replaceTargetInfo" class="info-display"></div>
                        </div>
                        <div class="form-group">
                            <label for="replaceSequenceText">New Sequence:</label>
                            <textarea id="replaceSequenceText" rows="4" placeholder="Enter DNA sequence (A, T, C, G, N)" required></textarea>
                            <small class="form-text">Only DNA characters (A, T, C, G, N) are allowed</small>
                        </div>
                        <div class="form-group">
                            <label>Preview:</label>
                            <div id="replaceSequencePreview" class="sequence-preview"></div>
                        </div>
                    </div>
                    <div class="modal-footer">
                        <button class="btn btn-secondary" onclick="actionManager.closeSequenceReplaceModal()">Cancel</button>
                        <button class="btn btn-primary" onclick="actionManager.confirmSequenceReplace()">Replace Sequence</button>
                    </div>
                </div>
            `;
      document.body.appendChild(modal);
    }

    // Set target region info
    const targetInfo = document.getElementById('replaceTargetInfo');
    const selectionStrand = selectionInfo.strand || '+';
    targetInfo.innerHTML = `
            <strong>${selectionInfo.chromosome}:${selectionInfo.start}-${selectionInfo.end}(${selectionStrand})</strong><br>
            <small>Length: ${selectionInfo.end - selectionInfo.start + 1} bp</small>
        `;

    // Store selection info for confirmation
    manager.currentReplaceSelection = selectionInfo;

    // Setup event listeners
    manager.setupReplaceModalEventListeners();

    // Show modal
    modal.style.display = 'block';
  }

  /**
   * Setup event listeners for replace modal
   */
  static setupReplaceModalEventListeners(manager) {
    const seqTextarea = document.getElementById('replaceSequenceText');
    if (seqTextarea) {
      seqTextarea.addEventListener('input', () => manager.validateReplaceSequence());
    }
  }

  /**
   * Validate replace sequence
   */
  static validateReplaceSequence() {
    const seqTextarea = document.getElementById('replaceSequenceText');
    const validationMsg = document.getElementById('replaceSequenceValidation');

    if (!seqTextarea) return;

    const sequence = seqTextarea.value.toUpperCase().replace(/\s/g, '');
    const validNucleotides = /^[ATGCN]*$/;

    if (sequence === '') {
      if (validationMsg) {
        validationMsg.textContent = '';
        validationMsg.className = 'validation-message';
      }
      return true;
    }

    if (validNucleotides.test(sequence)) {
      if (validationMsg) {
        validationMsg.textContent = `✓ Valid sequence (${sequence.length} nucleotides)`;
        validationMsg.className = 'validation-message valid';
      }
      return true;
    } else {
      if (validationMsg) {
        validationMsg.textContent = '✗ Invalid sequence - only A, T, G, C, N allowed';
        validationMsg.className = 'validation-message invalid';
      }
      return false;
    }
  }

  /**
   * Confirm sequence replace
   */
  static confirmSequenceReplace(manager) {
    if (!manager.currentReplaceSelection) {
      manager.genomeBrowser.showNotification('No target region selected', 'warning');
      return;
    }

    const sequence = document.getElementById('replaceSequenceText').value.toUpperCase().replace(/\s/g, '');

    if (!sequence) {
      manager.genomeBrowser.showNotification('Please enter a sequence to replace with', 'warning');
      return;
    }

    if (!manager.validateReplaceSequence()) {
      manager.genomeBrowser.showNotification('Please enter a valid DNA sequence', 'warning');
      return;
    }

    const { chromosome, start, end, strand = '+' } = manager.currentReplaceSelection;

    // Create replace action
    const target = `${chromosome}:${start}-${end}(${strand})`;
    const metadata = {
      chromosome,
      start,
      end,
      strand,
      newSequence: sequence,
      selectionSource: 'manual_input',
    };

    manager.addAction(
      manager.ACTION_TYPES.REPLACE_SEQUENCE,
      target,
      `Replace ${end - start + 1} bp with ${sequence.length} bp at ${chromosome}:${start}-${end}`,
      metadata
    );

    manager.genomeBrowser.showNotification(
      `Replace action queued: ${end - start + 1} → ${sequence.length} bp at ${chromosome}:${start}-${end}`,
      'success'
    );

    // Close modal
    const modal = document.getElementById('sequenceReplaceModal');
    if (modal) modal.style.display = 'none';

    // Clear stored selection
    manager.currentReplaceSelection = null;
  }

  /**
   * Close sequence replace modal
   */
  static closeSequenceReplaceModal(manager) {
    const modal = document.getElementById('sequenceReplaceModal');
    if (modal) {
      modal.style.display = 'none';
      manager.currentReplaceSelection = null;
    }
  }

  /**
   * Update sequence preview
   */
  static async updateSequencePreview(manager) {
    const chromosome = document.getElementById('chromosomeSelectSeq').value;
    const startInput = document.getElementById('startPositionSeq').value;
    const endInput = document.getElementById('endPositionSeq').value;
    const strand = document.getElementById('strandSelectSeq').value;

    const previewDiv = document.getElementById('sequencePreview');

    // Validate inputs
    if (!chromosome || chromosome === '') {
      previewDiv.textContent = 'Select a chromosome to preview sequence';
      previewDiv.classList.remove('has-sequence');
      return;
    }

    if (!startInput || !endInput) {
      previewDiv.textContent = 'Enter start and end positions to preview sequence';
      previewDiv.classList.remove('has-sequence');
      return;
    }

    try {
      const { start, end } = manager.validateRegionParameters(chromosome, startInput, endInput, strand);
      const sequence = await manager.getSequenceForRegion(chromosome, start, end, strand);
      if (sequence && sequence.length > 0) {
        const length = sequence.length;
        const preview = length > 100 ? sequence.substring(0, 100) + '...' : sequence;

        previewDiv.innerHTML = `
                    <div class="sequence-info">
                        <strong>Length:</strong> ${length.toLocaleString()} bp |
                        <strong>Region:</strong> ${manager.escapeQueueText(chromosome)}:${start.toLocaleString()}-${end.toLocaleString()} |
                        <strong>Strand:</strong> ${manager.escapeQueueText(strand)}
                    </div>
                    <div class="sequence-preview">${manager.escapeQueueText(preview)}</div>
                `;
        previewDiv.classList.add('has-sequence');
      } else {
        previewDiv.textContent = `Unable to retrieve sequence for ${chromosome}:${start}-${end}. Check if the region is valid.`;
        previewDiv.classList.remove('has-sequence');
      }
    } catch (error) {
      console.error('Error in updateSequencePreview:', error);
      previewDiv.textContent = error.message;
      previewDiv.classList.remove('has-sequence');
    }
  }

  /**
   * Confirm sequence selection
   */
  static async confirmSequenceSelection(manager) {
    const chromosome = document.getElementById('chromosomeSelectSeq').value;
    const startInput = document.getElementById('startPositionSeq').value;
    const endInput = document.getElementById('endPositionSeq').value;
    const strand = document.getElementById('strandSelectSeq').value;

    let start;
    let end;
    try {
      ({ start, end } = manager.validateRegionParameters(chromosome, startInput, endInput, strand));
    } catch (error) {
      manager.genomeBrowser.showNotification(error.message, 'error');
      return;
    }

    const target = `${chromosome}:${start}-${end}(${strand})`;
    const metadata = { chromosome, start, end, strand };

    const operation = manager.currentOperation;
    try {
      switch (operation) {
        case 'copy': {
          // Get sequence and set clipboard immediately for copy
          const copySequence = await manager.getSequenceForRegion(chromosome, start, end, strand);
          if (copySequence) {
            // Collect comprehensive data including features
            const copyComprehensiveData = await manager.collectComprehensiveData(chromosome, start, end, strand);

            manager.clipboard = {
              type: 'copy',
              sequence: copySequence,
              source: target,
              timestamp: new Date(),
              comprehensiveData: copyComprehensiveData,
            };
            console.log('📋 [ActionManager] Clipboard set for copy (modal) with features:', {
              sequence: copySequence.length + ' bp',
              features: copyComprehensiveData.features.length,
            });
          }

          manager.addAction(
            manager.ACTION_TYPES.COPY_SEQUENCE,
            target,
            `Copy ${end - start + 1} bp from ${target}`,
            metadata
          );
          break;
        }

        case 'cut': {
          // Get sequence and set clipboard immediately for cut
          const cutSequence = await manager.getSequenceForRegion(chromosome, start, end, strand);
          if (cutSequence) {
            // Collect comprehensive data including features
            const cutComprehensiveData = await manager.collectComprehensiveData(chromosome, start, end, strand);

            manager.clipboard = {
              type: 'cut',
              sequence: cutSequence,
              source: target,
              timestamp: new Date(),
              comprehensiveData: cutComprehensiveData,
            };
            console.log('📋 [ActionManager] Clipboard set for cut (modal) with features:', {
              sequence: cutSequence.length + ' bp',
              features: cutComprehensiveData.features.length,
            });
          }

          manager.addAction(
            manager.ACTION_TYPES.CUT_SEQUENCE,
            target,
            `Cut ${end - start + 1} bp from ${target}`,
            metadata
          );
          break;
        }

        case 'paste':
          if (!manager.clipboard?.sequence) {
            manager.genomeBrowser.showNotification('No sequence in clipboard', 'warning');
            return;
          }
          manager.addAction(
            manager.ACTION_TYPES.PASTE_SEQUENCE,
            target,
            `${manager.currentPasteReverseComplement ? 'Paste reverse-complement' : 'Paste'} ${
              manager.clipboard.sequence?.length || 0
            } bp to ${target}`,
            {
              ...metadata,
              clipboardData: manager.clipboard,
              reverse_complement: !!manager.currentPasteReverseComplement,
              reverseComplement: !!manager.currentPasteReverseComplement,
            }
          );
          break;

        case 'delete':
          manager.addAction(
            manager.ACTION_TYPES.DELETE_SEQUENCE,
            target,
            `Delete ${end - start + 1} bp from ${target}`,
            metadata
          );
          break;

        case 'replace':
          manager.closeSequenceSelectionModal();
          manager.showSequenceReplaceModal({
            hasSelection: true,
            chromosome,
            start,
            end,
            strand,
            source: 'manual',
            name: `Manual Selection (${target})`,
          });
          return;
      }

      // Close modal
      manager.closeSequenceSelectionModal();
      manager.genomeBrowser.showNotification('Sequence operation queued', 'success');
    } catch (error) {
      console.error('Error confirming sequence selection:', error);
      manager.genomeBrowser.showNotification('Error creating action', 'error');
    }
  }

  /**
   * Close sequence selection modal
   */
  static closeSequenceSelectionModal(manager) {
    const modal = document.getElementById('sequenceSelectionModal');
    if (modal) {
      modal.classList.remove('show');
    }
    manager.currentOperation = null;
    manager.currentPasteReverseComplement = false;
  }

  /**
   * Close insert sequence modal
   */
  static closeInsertSequenceModal(manager) {
    const modal = document.getElementById('sequenceInsertModal');
    if (modal) {
      modal.classList.remove('show');
    }
    manager.pendingInsertReverseComplement = false;
  }

  /**
   * Validate insert sequence input
   * @param {string} sequence - The sequence to validate
   */
  static validateInsertSequence(sequence) {
    const validationSpan = document.getElementById('sequenceValidation');
    if (!validationSpan) return true;

    if (!sequence || sequence.trim() === '') {
      validationSpan.textContent = '';
      validationSpan.className = 'validation-message';
      return false;
    }

    // Check for invalid characters
    const invalidChars = sequence.match(/[^ATGCNatgcn\s]/g);
    if (invalidChars) {
      validationSpan.textContent = `⚠️ Invalid characters: ${[...new Set(invalidChars)].join(', ')}`;
      validationSpan.className = 'validation-message error';
      return false;
    }

    // Clean sequence (remove whitespace)
    const cleanSequence = sequence.replace(/\s/g, '').toUpperCase();
    validationSpan.textContent = `✅ Valid sequence (${cleanSequence.length} bp)`;
    validationSpan.className = 'validation-message success';
    return true;
  }

  /**
   * Confirm sequence insert from modal
   */
  static confirmSequenceInsert(manager) {
    const chromosomeSelect = document.getElementById('chromosomeSelectInsert');
    const positionInput = document.getElementById('insertPositionSeq');
    const sequenceTextarea = document.getElementById('insertSequenceText');

    if (!chromosomeSelect || !positionInput || !sequenceTextarea) {
      manager.genomeBrowser.showNotification('Insert form elements not found', 'error');
      return;
    }

    const chromosome = chromosomeSelect.value;
    const positionStr = positionInput.value;
    const sequence = sequenceTextarea.value;

    // Validation
    if (!chromosome) {
      manager.genomeBrowser.showNotification('Please select a chromosome', 'error');
      return;
    }

    if (!positionStr || positionStr.trim() === '') {
      manager.genomeBrowser.showNotification('Please enter insert position', 'error');
      return;
    }

    let position;
    let cleanSequence;
    try {
      ({ position } = manager.validateInsertParameters(chromosome, positionStr));
      cleanSequence = manager.normalizeDnaSequence(sequence);
    } catch (error) {
      manager.genomeBrowser.showNotification(error.message, 'error');
      return;
    }

    // Create insert action
    manager.createInsertAction(chromosome, position - 1, cleanSequence, {
      reverseComplement: !!manager.pendingInsertReverseComplement,
    });

    // Close modal
    manager.closeInsertSequenceModal();
  }

  /**
   * Prompt user to enter sequence for insertion at cursor position
   * @param {number} position - The cursor position where sequence will be inserted
   */
  static promptInsertSequence(manager, position, reverseComplement = false) {
    const chromosome = manager.genomeBrowser.currentChromosome;
    if (!chromosome) {
      manager.genomeBrowser.showNotification('No chromosome selected', 'error');
      return;
    }

    // Show insert modal with position pre-filled
    manager.showInsertSequenceModal(chromosome, position, { reverseComplement });
  }

  /**
   * Show modal for insert sequence (when no cursor is set)
   * @param {string} chromosome - Target chromosome (optional)
   * @param {number} position - Insert position (optional, 0-based)
   */
  static showInsertSequenceModal(manager, chromosome = null, position = null, options = {}) {
    const modal = document.getElementById('sequenceInsertModal');
    if (!modal) {
      manager.genomeBrowser.showNotification('Insert modal not found', 'error');
      return;
    }

    const reverseComplement = !!options.reverseComplement;
    manager.pendingInsertReverseComplement = reverseComplement;

    const title = modal.querySelector('.modal-header h3');
    if (title) {
      title.textContent = reverseComplement ? 'Insert Sequence (Reverse Complement)' : 'Insert Sequence';
    }

    const confirmBtn = document.getElementById('confirmSequenceInsert');
    if (confirmBtn) {
      confirmBtn.textContent = reverseComplement ? 'Insert Sequence (Reverse)' : 'Insert Sequence';
    }

    // Populate chromosome dropdown
    const chromosomeSelect = document.getElementById('chromosomeSelectInsert');
    if (chromosomeSelect && manager.genomeBrowser.currentSequence) {
      chromosomeSelect.innerHTML = '<option value="">Select chromosome...</option>';
      Object.keys(manager.genomeBrowser.currentSequence).forEach(chr => {
        const option = document.createElement('option');
        option.value = chr;
        option.textContent = chr;
        if (chr === (chromosome || manager.genomeBrowser.currentChromosome)) {
          option.selected = true;
        }
        chromosomeSelect.appendChild(option);
      });
    }

    // Set position if provided (convert to 1-based for display)
    const positionInput = document.getElementById('insertPositionSeq');
    if (positionInput && position !== null) {
      positionInput.value = position + 1;
      positionInput.readOnly = true; // Lock position when cursor is set
    } else if (positionInput) {
      positionInput.value = '';
      positionInput.readOnly = false;
    }

    // Clear sequence textarea
    const sequenceTextarea = document.getElementById('insertSequenceText');
    if (sequenceTextarea) {
      sequenceTextarea.value = '';
    }

    // Clear validation message
    const validationSpan = document.getElementById('sequenceValidation');
    if (validationSpan) {
      validationSpan.textContent = '';
      validationSpan.className = 'validation-message';
    }

    // Show modal
    modal.classList.add('show');

    // Focus on sequence textarea
    if (sequenceTextarea) {
      setTimeout(() => sequenceTextarea.focus(), 100);
    }
  }

  /**
   * Create insert action with sequence and position
   * @param {string} chromosome - Target chromosome
   * @param {number} position - Insert position from UI/cursor APIs (0-based)
   * @param {string} sequence - Sequence to insert
   */
  static createInsertAction(manager, chromosome, position, sequence, options = {}) {
    const insertPosition = position + 1;
    const reverseComplement = !!options.reverseComplement;
    const target = `${chromosome}:${insertPosition}`;
    const metadata = {
      chromosome,
      position: insertPosition,
      start: insertPosition,
      end: insertPosition,
      insertSequence: sequence,
      insertLength: sequence.length,
      coordinateSystem: '1-based',
      originalUiPosition: position,
      inputSequence: reverseComplement ? sequence : undefined,
      reverse_complement: reverseComplement,
      reverseComplement,
    };

    const description = `Insert${reverseComplement ? ' reverse-complement' : ''} ${
      sequence.length
    } bp at ${chromosome}:${insertPosition}`;

    // Add the action
    const actionId = manager.addAction(manager.ACTION_TYPES.INSERT_SEQUENCE, target, description, metadata);

    // Show confirmation
    manager.genomeBrowser.showNotification(
      `${reverseComplement ? 'Reverse-complement insert' : 'Insert'} action created: ${
        sequence.length
      } bp at position ${insertPosition}`,
      'success'
    );

    console.log('✅ [ActionManager] Insert action created:', {
      actionId,
      chromosome,
      position: insertPosition,
      sequenceLength: sequence.length,
      reverseComplement,
      sequence: sequence.substring(0, 20) + (sequence.length > 20 ? '...' : ''),
    });

    return actionId;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ActionDialogs;
} else {
  window.ActionDialogs = ActionDialogs;
}
