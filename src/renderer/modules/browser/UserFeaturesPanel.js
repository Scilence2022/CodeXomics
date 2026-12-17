/* global notify */
class UserFeaturesPanel {
  // User-defined features functionality
  static initializeUserFeatures(browser) {
    // Add features dropdown toggle
    document.getElementById('addFeaturesBtn')?.addEventListener('click', e => {
      e.stopPropagation();
      browser.toggleAddFeaturesDropdown();
    });

    const primerTrackBtn = document.getElementById('primerTrackBtn');
    document.getElementById('primersDropdown')?.addEventListener('toggle', e => {
      primerTrackBtn?.classList.toggle('active', e.newState === 'open');
    });

    document.getElementById('highlightsBtn')?.addEventListener('click', () => {
      browser.highlightsUI?.open();
    });

    document.getElementById('bookmarksBtn')?.addEventListener('click', () => {
      browser.bookmarkPanelUI?.open();
    });

    document.getElementById('cliConsoleBtn')?.addEventListener('click', () => {
      window.electronAPI
        ?.openCliConsole?.()
        .catch(error => notify(`Could not open the command line: ${error.message}`, 'error'));
    });

    document.getElementById('openPrimerLibraryBtn')?.addEventListener('click', () => {
      browser.hidePrimersDropdown();
      browser.primerLibraryUI?.open();
    });

    document.getElementById('manualAddPrimerBtn')?.addEventListener('click', () => {
      browser.hidePrimersDropdown();
      // Primers are oligos, not gene features: open the dedicated primer dialog
      // (prefilled from any active sequence selection) rather than the annotation
      // feature modal.
      if (browser.primerLibraryUI) {
        browser.primerLibraryUI.openEdit(null);
      } else {
        browser.showAddFeatureModal('primer');
      }
    });

    document.getElementById('manualEditPrimerBtn')?.addEventListener('click', () => {
      browser.hidePrimersDropdown();
      if (browser.selectedPrimer) {
        browser.showPrimerDetailsPanel?.();
        if (browser.primerDetailsPanel?.openInlineEditor?.()) {
          return;
        }
      }
      if (!browser.primerLibraryUI?.openEditForSite(browser.selectedPrimer)) {
        browser.primerLibraryUI?.open();
      }
    });

    document.getElementById('manualDeletePrimerBtn')?.addEventListener('click', () => {
      browser.hidePrimersDropdown();
      browser.promptDeletePrimers();
    });

    document.getElementById('togglePrimerTrackMenuBtn')?.addEventListener('click', () => {
      browser.hidePrimersDropdown();
      browser.togglePrimerTrack();
    });

    // Actions dropdown menu
    document.getElementById('actionsMenuBtn')?.addEventListener('click', e => {
      e.stopPropagation();
      browser.toggleActionsDropdown();
    });

    // Dropdown feature buttons (ONLY in Add Features dropdown, NOT Actions dropdown)
    document.querySelectorAll('#addFeaturesDropdown .dropdown-feature-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const featureType = btn.getAttribute('data-type');
        browser.showAddFeatureModal(featureType);
        browser.hideAddFeaturesDropdown();
      });
    });

    // Add feature modal
    document.getElementById('addFeatureBtn')?.addEventListener('click', () => browser.addUserFeature());
    document.getElementById('featureType')?.addEventListener('change', e => {
      browser.updatePrimerSequenceFieldVisibility(e.target.value);
    });

    // Close dropdown when clicking outside
    document.addEventListener('click', () => {
      browser.hideAddFeaturesDropdown();
      browser.hideActionsDropdown();
    });

    // Enable sequence selection in bottom panel
    browser.initializeSequenceSelection();

    // Initialize copy button state
    browser.updateCopyButtonState();
  }
  static toggleAddFeaturesDropdown() {
    const dropdown = document.getElementById('addFeaturesDropdown');
    const button = document.getElementById('addFeaturesBtn');

    if (dropdown && button) {
      const isVisible = dropdown.style.display === 'block';
      dropdown.style.display = isVisible ? 'none' : 'block';
      button.classList.toggle('active', !isVisible);
    }
  }
  static hideAddFeaturesDropdown() {
    const dropdown = document.getElementById('addFeaturesDropdown');
    const button = document.getElementById('addFeaturesBtn');

    if (dropdown && button) {
      dropdown.style.display = 'none';
      button.classList.remove('active');
    }
  }
  static togglePrimerTrack(browser) {
    const checkbox = document.getElementById('trackPrimers');
    if (checkbox) {
      checkbox.checked = !checkbox.checked;
      checkbox.dispatchEvent(new Event('change', { bubbles: true }));
      browser.updatePrimerTrackButtonState(checkbox.checked);
      return;
    }

    if (browser.visibleTracks.has('primers')) {
      browser.visibleTracks.delete('primers');
      browser.updatePrimerTrackButtonState(false);
    } else {
      browser.visibleTracks.add('primers');
      browser.updatePrimerTrackButtonState(true);
    }
    browser.updateTrackVisibilityUI();
    const currentChr = document.getElementById('chromosomeSelect')?.value;
    if (currentChr && browser.currentSequence?.[currentChr]) {
      browser.displayGenomeView(currentChr, browser.currentSequence[currentChr]);
    }
  }
  static updatePrimerTrackButtonState(browser, isVisible = browser.visibleTracks?.has('primers')) {
    // Note: primerTrackBtn is now a dropdown toggle, so we don't update its active state based on track visibility
    const trackMenuBtn = document.getElementById('togglePrimerTrackMenuBtn');
    if (trackMenuBtn) {
      trackMenuBtn.innerHTML = isVisible
        ? '<i class="fas fa-eye-slash" aria-hidden="true"></i> Hide Primer Track'
        : '<i class="fas fa-eye" aria-hidden="true"></i> Show Primer Track';
    }
  }
  static hidePrimersDropdown() {
    document.getElementById('primersDropdown')?.hidePopover();
  }
  static toggleActionsDropdown() {
    const dropdown = document.getElementById('actionsDropdown');
    const button = document.getElementById('actionsMenuBtn');

    if (dropdown && button) {
      const isVisible = dropdown.style.display === 'block';
      dropdown.style.display = isVisible ? 'none' : 'block';
      button.classList.toggle('active', !isVisible);
    }
  }
  static hideActionsDropdown() {
    const dropdown = document.getElementById('actionsDropdown');
    const button = document.getElementById('actionsMenuBtn');

    if (dropdown && button) {
      dropdown.style.display = 'none';
      button.classList.remove('active');
    }
  }
  static showAddFeatureModal(browser, featureType = 'gene') {
    const modal = document.getElementById('addFeatureModal');
    const titleElement = document.getElementById('addFeatureModalTitle');
    const typeSelect = document.getElementById('featureType');
    const chromosomeSelect = document.getElementById('featureChromosome');
    const selectionInfo = document.getElementById('sequenceSelectionInfo');

    if (!modal) return;

    // Set modal title and feature type
    const displayFeatureType = featureType || 'gene';
    titleElement.textContent = `Add ${displayFeatureType.charAt(0).toUpperCase() + displayFeatureType.slice(1)}`;
    typeSelect.value = displayFeatureType;
    browser.updatePrimerSequenceFieldVisibility(displayFeatureType);

    // Populate chromosome dropdown
    browser.populateChromosomeSelectForFeature(chromosomeSelect);

    // Handle sequence selection
    if (browser.currentSequenceSelection && !browser.currentSequenceSelection.wrapsOrigin) {
      const { chromosome } = browser.currentSequenceSelection;
      const offset = browser.currentSequenceSelection.coordinateSystem === 'zero-based-inclusive' ? 1 : 0;
      const start = Math.min(browser.currentSequenceSelection.start, browser.currentSequenceSelection.end) + offset;
      const end = Math.max(browser.currentSequenceSelection.start, browser.currentSequenceSelection.end) + offset;
      document.getElementById('featureChromosome').value = chromosome;
      document.getElementById('featureStart').value = start;
      document.getElementById('featureEnd').value = end;
      document.getElementById('selectionText').textContent =
        `Using selected region: ${chromosome}:${start}-${end} (${end - start + 1} bp)`;
      selectionInfo.style.display = 'block';
    } else if (browser.currentSequenceSelection?.wrapsOrigin) {
      document.getElementById('featureChromosome').value = browser.currentSequenceSelection.chromosome;
      document.getElementById('featureStart').value = '';
      document.getElementById('featureEnd').value = '';
      document.getElementById('selectionText').textContent =
        'Cross-origin selections cannot be used to prefill a single feature interval.';
      selectionInfo.style.display = 'block';
    } else {
      // Use current view if no selection
      const currentChr = document.getElementById('chromosomeSelect')?.value;
      if (currentChr) {
        const sequenceLength = browser.currentSequence?.[currentChr]?.length || 0;
        const wrapsOrigin =
          sequenceLength > 0 &&
          (Number(browser.currentPosition.start) >= sequenceLength ||
            Number(browser.currentPosition.end) > sequenceLength);
        document.getElementById('featureChromosome').value = currentChr;
        document.getElementById('featureStart').value = wrapsOrigin ? '' : browser.currentPosition.start + 1;
        document.getElementById('featureEnd').value = wrapsOrigin ? '' : browser.currentPosition.end;
        if (wrapsOrigin) {
          document.getElementById('selectionText').textContent =
            'A cross-origin circular view cannot prefill one feature interval.';
          selectionInfo.style.display = 'block';
        } else {
          selectionInfo.style.display = 'none';
        }
      } else {
        selectionInfo.style.display = 'none';
      }
    }

    // Clear previous values
    document.getElementById('featureName').value = '';
    document.getElementById('featureDescription').value = '';
    const primerSequenceInput = document.getElementById('primerOligoSequence');
    if (primerSequenceInput) {
      primerSequenceInput.value = '';
    }

    // Show modal
    modal.classList.add('show');
  }
  static updatePrimerSequenceFieldVisibility(featureType) {
    const primerSequenceGroup = document.getElementById('primerSequenceGroup');
    if (!primerSequenceGroup) return;
    primerSequenceGroup.style.display = String(featureType || '').toLowerCase() === 'primer' ? 'block' : 'none';
  }
  static populateChromosomeSelectForFeature(browser, selectElement) {
    if (!selectElement) return;

    selectElement.innerHTML = '';

    // Add chromosomes from current sequence data
    if (browser.currentSequence) {
      Object.keys(browser.currentSequence).forEach(chr => {
        const option = document.createElement('option');
        option.value = chr;
        option.textContent = chr;
        selectElement.appendChild(option);
      });
    }
  }
  static async addUserFeature(browser) {
    const featureType = document.getElementById('featureType').value;
    const featureName = document.getElementById('featureName').value.trim();
    const chromosome = document.getElementById('featureChromosome').value;
    const start = parseInt(document.getElementById('featureStart').value);
    const end = parseInt(document.getElementById('featureEnd').value);
    const strand = parseInt(document.getElementById('featureStrand').value);
    const description = document.getElementById('featureDescription').value.trim();
    const primerOligoSequence = document.getElementById('primerOligoSequence')?.value.trim();

    // Validation
    if (!featureName) {
      notify('Please enter a feature name');
      return;
    }

    if (!chromosome) {
      notify('Please select a chromosome');
      return;
    }

    if (isNaN(start) || isNaN(end) || start < 1 || end < 1) {
      notify('Please enter valid start and end positions');
      return;
    }

    if (start > end) {
      notify('Start position must be less than or equal to end position');
      return;
    }

    // Check if position is within sequence bounds
    if (browser.currentSequence[chromosome]) {
      const seqLength = browser.currentSequence[chromosome].length;
      if (end > seqLength) {
        notify(`End position (${end}) exceeds sequence length (${seqLength})`);
        return;
      }
    }

    const qualifiers = {
      gene: featureName,
      product: description || featureName,
      note: description,
      user_defined: true,
    };
    let normalizedPrimerSequence = '';

    if (featureType.toLowerCase() === 'primer') {
      normalizedPrimerSequence = primerOligoSequence ? primerOligoSequence.toUpperCase().replace(/[^ATCGN]/g, '') : '';
      if (primerOligoSequence && !normalizedPrimerSequence) {
        notify('Please enter a valid primer sequence using A, T, C, G, or N');
        return;
      }
      if (normalizedPrimerSequence && normalizedPrimerSequence.length !== end - start + 1) {
        const proceed = confirm(
          `The primer sequence is ${normalizedPrimerSequence.length} bp, but the binding interval is ${end - start + 1} bp. Add it anyway?`
        );
        if (!proceed) return;
      }
      if (normalizedPrimerSequence) {
        qualifiers.sequence = normalizedPrimerSequence;
      }
      qualifiers.direction = strand === -1 ? 'reverse' : 'forward';
    }

    if (featureType.toLowerCase() === 'primer') {
      if (!browser.primerManager) {
        notify('Primer manager is not available');
        return;
      }

      await browser.primerManager.addPrimer({
        name: featureName,
        sequence: normalizedPrimerSequence,
        description,
        source: 'manual',
        bindingSites: [
          {
            chromosome,
            start,
            end,
            strand,
            source: 'manual',
          },
        ],
      });

      browser.visibleTracks.add('primers');
      const checkbox = document.getElementById('trackPrimers');
      if (checkbox) checkbox.checked = true;
      browser.updatePrimerTrackButtonState(true);

      document.getElementById('addFeatureModal').classList.remove('show');
      browser.clearSequenceSelection();

      if (chromosome === document.getElementById('chromosomeSelect')?.value) {
        browser.displayGenomeView(chromosome, browser.currentSequence[chromosome]);
        browser.sequenceUtils.displayEnhancedSequence(chromosome, browser.currentSequence[chromosome]);
      }

      notify(`Added primer "${featureName}" to ${chromosome}:${start}-${end}`);
      return;
    }

    // Create the feature object
    const feature = {
      type: featureType,
      start: start,
      end: end,
      strand: strand,
      qualifiers,
      userDefined: true,
      id: `user_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    };

    // Store the feature
    if (!browser.userDefinedFeatures[chromosome]) {
      browser.userDefinedFeatures[chromosome] = [];
    }
    browser.userDefinedFeatures[chromosome].push(feature);

    // Add to current annotations for immediate display
    if (!browser.currentAnnotations[chromosome]) {
      browser.currentAnnotations[chromosome] = [];
    }
    browser.currentAnnotations[chromosome].push(feature);

    // Close modal
    document.getElementById('addFeatureModal').classList.remove('show');

    // Clear selection
    browser.clearSequenceSelection();

    // Refresh the view
    if (chromosome === document.getElementById('chromosomeSelect')?.value) {
      browser.displayGenomeView(chromosome, browser.currentSequence[chromosome]);
      browser.sequenceUtils.displayEnhancedSequence(chromosome, browser.currentSequence[chromosome]);
    }

    notify(`Added ${featureType} "${featureName}" to ${chromosome}:${start}-${end}`);
  }
  static async promptDeletePrimers(browser) {
    const currentChr = document.getElementById('chromosomeSelect')?.value || browser.currentChromosome;
    const primers = browser.getPrimerAnnotations(currentChr);

    if (primers.length === 0) {
      notify('No primers found on the current chromosome');
      return;
    }

    const primerList = primers
      .map((primer, index) => {
        const name =
          primer.name || primer.qualifiers?.label || primer.qualifiers?.gene || primer.id || 'Unnamed Primer';
        return `${index + 1}. ${name} (${primer.start}-${primer.end})`;
      })
      .join('\n');

    const answer = prompt(
      `Delete primer by number, name, or id. Type ALL to delete all primers on ${currentChr}.\n\n${primerList}`
    );
    if (!answer) return;

    const trimmed = answer.trim();
    let removed = 0;

    if (trimmed.toUpperCase() === 'ALL') {
      const confirmed = confirm(`Delete all ${primers.length} primer annotations on ${currentChr}?`);
      if (!confirmed) return;
      removed = await browser.deletePrimerAnnotations(currentChr, () => true);
    } else {
      const numericIndex = Number(trimmed);
      const target =
        Number.isInteger(numericIndex) && numericIndex >= 1 && numericIndex <= primers.length
          ? primers[numericIndex - 1]
          : primers.find(primer => {
              const names = [
                primer.id,
                primer.name,
                primer.qualifiers?.label,
                primer.qualifiers?.gene,
                primer.qualifiers?.locus_tag,
              ]
                .filter(Boolean)
                .map(value => String(value).toLowerCase());
              return names.includes(trimmed.toLowerCase());
            });

      if (!target) {
        notify(`Primer "${trimmed}" was not found`);
        return;
      }

      const targetName = target.name || target.qualifiers?.label || target.qualifiers?.gene || target.id;
      const confirmed = confirm(`Delete primer "${targetName}"?`);
      if (!confirmed) return;
      removed = await browser.deletePrimerAnnotations(
        currentChr,
        primer => primer === target || primer.id === target.id
      );
    }

    if (removed > 0) {
      browser.visibleTracks.add('primers');
      const checkbox = document.getElementById('trackPrimers');
      if (checkbox) checkbox.checked = true;
      browser.updatePrimerTrackButtonState(true);
      if (currentChr && browser.currentSequence?.[currentChr]) {
        browser.displayGenomeView(currentChr, browser.currentSequence[currentChr]);
      }
      notify(`Deleted ${removed} primer${removed === 1 ? '' : 's'}`);
    }
  }
  static getPrimerAnnotations(browser, chromosome) {
    if (browser.primerManager) {
      return browser.primerManager.getRenderableBindingSites(chromosome || null);
    }

    const annotations = browser.currentAnnotations?.[chromosome] || [];
    return annotations.filter(feature => {
      const featureType = String(feature?.type || '').toLowerCase();
      return featureType === 'primer' || featureType === 'primer_bind';
    });
  }
  static async deletePrimerAnnotations(browser, chromosome, predicate) {
    if (browser.primerManager) {
      const primers = browser.primerManager.getRenderableBindingSites(chromosome || null);
      const primerIds = new Set(primers.filter(predicate).map(primer => primer.primerId || primer.id));
      let removed = 0;
      for (const primerId of primerIds) {
        if (await browser.primerManager.removePrimer(primerId)) {
          removed++;
        }
      }
      return removed;
    }

    let removed = 0;
    const removeFromCollection = collection => {
      if (!collection?.[chromosome]) return;
      const before = collection[chromosome].length;
      collection[chromosome] = collection[chromosome].filter(feature => {
        const featureType = String(feature?.type || '').toLowerCase();
        const isPrimer = featureType === 'primer' || featureType === 'primer_bind';
        return !isPrimer || !predicate(feature);
      });
      removed = Math.max(removed, before - collection[chromosome].length);
    };

    removeFromCollection(browser.currentAnnotations);
    removeFromCollection(browser.userDefinedFeatures);

    return removed;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = UserFeaturesPanel;
} else {
  window.UserFeaturesPanel = UserFeaturesPanel;
}
