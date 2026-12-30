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

    // Add feature sidebar panel form
    const addFeatureForm = document.getElementById('addFeatureForm');
    if (addFeatureForm) {
      addFeatureForm.addEventListener('submit', e => {
        e.preventDefault();
        browser.addUserFeature();
      });
      const markManualCoord = () => {
        addFeatureForm.dataset.manualCoords = 'true';
      };
      document.getElementById('featureStart')?.addEventListener('input', markManualCoord);
      document.getElementById('featureEnd')?.addEventListener('input', markManualCoord);
      document.getElementById('featureChromosome')?.addEventListener('change', markManualCoord);
    } else {
      document.getElementById('addFeatureBtn')?.addEventListener('click', () => browser.addUserFeature());
    }
    document.getElementById('cancelAddFeatureBtn')?.addEventListener('click', () => {
      UserFeaturesPanel.cancelAddFeature(browser);
    });
    document.getElementById('featureType')?.addEventListener('change', e => {
      UserFeaturesPanel.updateAddFeatureTitle(e.target.value);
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
  static updateAddFeatureTitle(featureType = 'gene') {
    const titleElement =
      document.getElementById('addFeaturePanelTitle') || document.getElementById('addFeatureModalTitle');
    if (!titleElement) return;
    const displayFeatureType = featureType || 'gene';
    titleElement.textContent = `Add ${displayFeatureType.charAt(0).toUpperCase() + displayFeatureType.slice(1)}`;
  }
  static hasDraft() {
    const form = document.getElementById('addFeatureForm');
    if (!form) return false;
    const name = document.getElementById('featureName')?.value?.trim();
    const desc = document.getElementById('featureDescription')?.value?.trim();
    const primerSeq = document.getElementById('primerOligoSequence')?.value?.trim();
    return Boolean(name || desc || primerSeq || form.dataset.manualCoords === 'true');
  }
  static resetAddFeatureForm() {
    const form = document.getElementById('addFeatureForm');
    if (form) delete form.dataset.manualCoords;
    const nameInput = document.getElementById('featureName');
    if (nameInput) nameInput.value = '';
    const descInput = document.getElementById('featureDescription');
    if (descInput) descInput.value = '';
    const primerSequenceInput = document.getElementById('primerOligoSequence');
    if (primerSequenceInput) primerSequenceInput.value = '';
    document.getElementById('applyNewSelectionToFeatureBtn')?.remove();
  }
  static prefillAddFeatureCoordinates(browser, { preserveManualInputs = false } = {}) {
    const form = document.getElementById('addFeatureForm');
    const chromosomeSelect = document.getElementById('featureChromosome');
    const startInput = document.getElementById('featureStart');
    const endInput = document.getElementById('featureEnd');
    const selectionInfo = document.getElementById('sequenceSelectionInfo');
    const selectionText = document.getElementById('selectionText');

    const previousChromosome = preserveManualInputs ? chromosomeSelect?.value : '';
    const previousStart = preserveManualInputs ? startInput?.value : '';
    const previousEnd = preserveManualInputs ? endInput?.value : '';
    const hadCoordinates = Boolean(preserveManualInputs && previousStart && previousEnd);
    const hasDraft = preserveManualInputs && UserFeaturesPanel.hasDraft();

    document.getElementById('applyNewSelectionToFeatureBtn')?.remove();

    // Populate chromosome dropdown
    browser.populateChromosomeSelectForFeature(chromosomeSelect);

    // Handle sequence selection (prefer manual selection, fall back to active shared selection)
    const manualSelection = browser.currentSequenceSelection?.active !== false ? browser.currentSequenceSelection : null;
    const sharedSelection = browser.sequenceSelection?.active ? browser.sequenceSelection : null;
    const activeSelection = manualSelection || sharedSelection;

    if (
      activeSelection &&
      !activeSelection.wrapsOrigin &&
      !(activeSelection.segments?.length > 1) &&
      Number.isFinite(Number(activeSelection.start)) &&
      Number.isFinite(Number(activeSelection.end))
    ) {
      const chromosome = activeSelection.chromosome || document.getElementById('chromosomeSelect')?.value;
      const offset = activeSelection.coordinateSystem === 'zero-based-inclusive' ? 1 : 0;
      const start = Math.min(Number(activeSelection.start), Number(activeSelection.end)) + offset;
      const end = Math.max(Number(activeSelection.start), Number(activeSelection.end)) + offset;
      const differsFromCurrent =
        hadCoordinates &&
        (String(previousChromosome) !== String(chromosome) ||
          String(previousStart) !== String(start) ||
          String(previousEnd) !== String(end));

      if (hasDraft && differsFromCurrent) {
        if (previousChromosome && browser.currentSequence?.[previousChromosome] && chromosomeSelect) {
          chromosomeSelect.value = previousChromosome;
        }
        if (selectionText) {
          selectionText.textContent = `New selection available: ${chromosome}:${start}-${end} (${end - start + 1} bp)`;
        }
        if (selectionInfo) {
          selectionInfo.style.display = 'block';
          const infoCard = selectionInfo.querySelector('.selection-info') || selectionInfo;
          const applyBtn = document.createElement('button');
          applyBtn.type = 'button';
          applyBtn.id = 'applyNewSelectionToFeatureBtn';
          applyBtn.className = 'btn btn-xs btn-secondary add-feature-use-selection-btn';
          applyBtn.textContent = window.i18nManager?.copy('Use new selection') ?? 'Use new selection';
          applyBtn.onclick = () => {
            if (chromosomeSelect && chromosome) chromosomeSelect.value = chromosome;
            if (startInput) startInput.value = start;
            if (endInput) endInput.value = end;
            if (form) delete form.dataset.manualCoords;
            if (selectionText) {
              selectionText.textContent = `Using selected region: ${chromosome}:${start}-${end} (${end - start + 1} bp)`;
            }
            applyBtn.remove();
          };
          infoCard.appendChild(applyBtn);
        }
        return;
      }

      if (chromosomeSelect && chromosome) chromosomeSelect.value = chromosome;
      if (startInput) startInput.value = start;
      if (endInput) endInput.value = end;
      if (selectionText) {
        selectionText.textContent = `Using selected region: ${chromosome}:${start}-${end} (${end - start + 1} bp)`;
      }
      if (selectionInfo) selectionInfo.style.display = 'block';
    } else if (activeSelection?.wrapsOrigin || activeSelection?.segments?.length > 1) {
      if (hasDraft && hadCoordinates) {
        if (previousChromosome && browser.currentSequence?.[previousChromosome] && chromosomeSelect) {
          chromosomeSelect.value = previousChromosome;
        }
      } else {
        if (chromosomeSelect && activeSelection.chromosome) chromosomeSelect.value = activeSelection.chromosome;
        if (startInput) startInput.value = '';
        if (endInput) endInput.value = '';
      }
      if (selectionText) {
        selectionText.textContent = 'Cross-origin selections cannot be used to prefill a single feature interval.';
      }
      if (selectionInfo) selectionInfo.style.display = 'block';
    } else if (hadCoordinates) {
      if (previousChromosome && browser.currentSequence?.[previousChromosome] && chromosomeSelect) {
        chromosomeSelect.value = previousChromosome;
      }
      if (selectionInfo) selectionInfo.style.display = 'none';
    } else {
      // Use current view if no selection
      const currentChr = document.getElementById('chromosomeSelect')?.value;
      if (currentChr) {
        const sequenceLength = browser.currentSequence?.[currentChr]?.length || 0;
        const wrapsOrigin =
          sequenceLength > 0 &&
          (Number(browser.currentPosition?.start) >= sequenceLength ||
            Number(browser.currentPosition?.end) > sequenceLength);
        if (chromosomeSelect) chromosomeSelect.value = currentChr;
        if (startInput) startInput.value = wrapsOrigin ? '' : (browser.currentPosition?.start ?? 0) + 1;
        if (endInput) endInput.value = wrapsOrigin ? '' : (browser.currentPosition?.end ?? '');
        if (wrapsOrigin) {
          if (selectionText) {
            selectionText.textContent = 'A cross-origin circular view cannot prefill one feature interval.';
          }
          if (selectionInfo) selectionInfo.style.display = 'block';
        } else if (selectionInfo) {
          selectionInfo.style.display = 'none';
        }
      } else if (selectionInfo) {
        selectionInfo.style.display = 'none';
      }
    }
  }
  static syncAddFeaturePanel(browser) {
    const panel = document.getElementById('addFeatureSection');
    if (!panel) return;
    panel.style.display = 'block';
    const typeSelect = document.getElementById('featureType');
    const currentType = typeSelect?.value || 'gene';
    UserFeaturesPanel.updateAddFeatureTitle(currentType);
    browser.updatePrimerSequenceFieldVisibility(currentType);
    UserFeaturesPanel.prefillAddFeatureCoordinates(browser, { preserveManualInputs: true });
  }
  static cancelAddFeature(browser) {
    UserFeaturesPanel.resetAddFeatureForm();
    browser.uiManager?.closeAddFeaturePanel?.();
  }
  static showAddFeatureModal(browser, featureType = 'gene') {
    const panel = document.getElementById('addFeatureSection') || document.getElementById('addFeatureModal');
    const typeSelect = document.getElementById('featureType');

    if (!panel) return;

    // Set panel title and feature type
    const displayFeatureType = featureType || 'gene';
    UserFeaturesPanel.updateAddFeatureTitle(displayFeatureType);
    if (typeSelect) typeSelect.value = displayFeatureType;
    browser.updatePrimerSequenceFieldVisibility(displayFeatureType);

    // Populate chromosome dropdown and coordinates
    UserFeaturesPanel.prefillAddFeatureCoordinates(browser, { preserveManualInputs: false });

    // Clear previous values
    UserFeaturesPanel.resetAddFeatureForm();

    // Open left sidebar panel (or legacy modal fallback)
    if (panel.id === 'addFeatureSection') {
      panel.style.display = 'block';
      if (browser.uiManager?.showPanel) {
        browser.uiManager.showPanel('addFeatureSection');
      } else if (browser.uiManager?.setActiveSidebarView) {
        browser.uiManager.setActiveSidebarView('addFeature');
        browser.uiManager.showSidebarIfHidden?.();
      }
      document.getElementById('featureName')?.focus();
    } else {
      panel.classList.add('show');
    }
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

      try {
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
      } catch (error) {
        notify(error?.message || 'Failed to save primer');
        return;
      }

      browser.visibleTracks.add('primers');
      const checkbox = document.getElementById('trackPrimers');
      if (checkbox) checkbox.checked = true;
      browser.updatePrimerTrackButtonState(true);

      UserFeaturesPanel.resetAddFeatureForm();
      document.getElementById('addFeatureModal')?.classList.remove('show');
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

    // Reset form (and close legacy modal if present)
    UserFeaturesPanel.resetAddFeatureForm();
    document.getElementById('addFeatureModal')?.classList.remove('show');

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
