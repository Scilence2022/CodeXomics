class ReadSelection {
  static selectRead(browser, read, fileInfo = null) {
    // Store the selected read
    browser.selectedRead = { read: read, fileInfo: fileInfo };

    // Clear any existing read selection
    browser.clearReadSelection(false);

    // Show read selection feedback
    browser.showReadSelectionFeedback(read);

    // Highlight the selected read in the track
    browser.highlightSelectedRead(read);

    // Populate and show read details panel
    browser.populateReadDetails(read, fileInfo);
    browser.showReadDetailsPanel();

    console.log('Read selected:', read.id || read.qname, 'at position', read.start + '-' + read.end);
  }

  /**
   * Handle selection of a mutation within a read
   */
  static selectMutation(browser, read, mutation) {
    browser.selectedMutation = { read, mutation };

    // Update the header of the variant section to distinguish from VCF variants
    const variantDetailsSection = document.getElementById('variantDetailsSection');
    if (variantDetailsSection) {
      const header = variantDetailsSection.querySelector('h3');
      if (header) {
        header.textContent = 'Read Mutation Details';
        header.classList.add('read-mutation-title');
      }
    }

    // Populate and show mutation details
    browser.populateReadMutationDetails(read, mutation);
    browser.showVariantDetailsPanel();

    console.log('Mutation selected:', mutation.type, 'at', mutation.position);
  }

  /**
   * Select a read by its ID (useful for navigating from mutation details)
   */
  static selectReadById(browser, readId) {
    if (!browser.readsManager) return;

    let read = null;

    // Check raw data (in-memory mode)
    if (browser.readsManager.rawReadsData && Array.isArray(browser.readsManager.rawReadsData)) {
      read = browser.readsManager.rawReadsData.find(r => r.id === readId || r.qname === readId);
    }

    // If not found, check cache (all modes: streaming, BAM, etc.)
    if (!read && browser.readsManager.cache) {
      for (const region of browser.readsManager.cache.values()) {
        if (region.reads && Array.isArray(region.reads)) {
          read = region.reads.find(r => r.id === readId || r.qname === readId);
          if (read) break;
        }
      }
    }

    if (read) {
      browser.selectRead(read);
    } else {
      console.warn(`Read with ID ${readId} not found in current view or cache`);
      browser.showNotification(`Read ${readId} is no longer in the current view.`, 'warning');
    }
  }
  static showReadSelectionFeedback(browser, read) {
    const readName = read.id || read.qname || 'Unknown Read';
    const position = `${read.start.toLocaleString()}-${read.end.toLocaleString()}`;

    browser.updateStatus(`Selected read: ${readName} at ${position}`, {
      highlight: true,
      color: '#3b82f6',
      duration: 3000,
      restore: true,
    });
  }
  static highlightSelectedRead(read) {
    // Remove previous selection highlights
    document.querySelectorAll('.svg-read-element.selected').forEach(element => {
      element.classList.remove('selected');
      element.style.filter = '';
      element.style.stroke = '';
      element.style.strokeWidth = '';
    });

    // Find and highlight the selected read element
    document.querySelectorAll('.svg-read-element').forEach(element => {
      const readGroup = element.closest('g[class*="svg-read-element"]') || element;
      const title = readGroup.querySelector('title');

      if (title && title.textContent.includes(read.id || read.qname || '')) {
        readGroup.classList.add('selected');
        console.log('Highlighted selected read element');
      }
    });
  }
  static clearReadSelection(browser, hidePanel = true) {
    browser.selectedRead = null;

    // Remove selected class from all read elements
    document.querySelectorAll('.svg-read-element.selected').forEach(element => {
      element.classList.remove('selected');
      element.style.filter = '';
      element.style.stroke = '';
      element.style.strokeWidth = '';
    });

    // Hide read details panel if requested
    if (hidePanel) {
      const readDetailsSection = document.getElementById('readDetailsSection');
      if (readDetailsSection) {
        readDetailsSection.style.display = 'none';
      }

      // Update view manager about read selection clear
      if (browser.viewManager) {
        browser.viewManager.updateCurrentViewSidebarPanel('readDetailsSection', false, null);
      }

      browser.uiManager.checkAndHideSidebarIfAllPanelsClosed();
    }
  }

  /**
   * Scroll sidebar to bring the specified section into view
   * @param {HTMLElement} sectionElement - The sidebar section element to scroll to
   */
  static scrollSidebarToSection(browser, sectionElement, { automatic = false } = {}) {
    if (!sectionElement) return;

    // Switch the sidebar to the view holding this section (Inspect for details panels)
    const revealed = browser.uiManager?.revealSidebarPanel?.(sectionElement.id, { automatic });
    if (revealed === false) return;
    if (automatic) browser.uiManager?.showSidebarIfHidden();

    const sidebar = document.getElementById('sidebar');
    if (!sidebar) return;

    // Add a small delay to ensure the section is fully displayed and rendered
    setTimeout(() => {
      if (
        (automatic && browser.uiManager?.sidebarFollowLocked) ||
        !sectionElement.getClientRects().length ||
        browser.navigationManager?.searchInspectionPanel === sectionElement.id
      ) {
        return;
      }
      // Check if section is already visible in the sidebar viewport
      const sidebarRect = sidebar.getBoundingClientRect();
      const sectionRect = sectionElement.getBoundingClientRect();

      // Calculate if section is already visible
      const isVisible = sectionRect.top >= sidebarRect.top && sectionRect.bottom <= sidebarRect.bottom;

      // Only scroll if section is not fully visible
      if (!isVisible) {
        // Use scrollIntoView for smooth scrolling
        sectionElement.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
          inline: 'nearest',
        });

        console.log('🔄 [Sidebar] Scrolled to section:', sectionElement.id);
      } else {
        console.log('🔄 [Sidebar] Section already visible:', sectionElement.id);
      }
    }, 100); // Small delay to ensure UI updates are complete
  }

  // Action methods for read details buttons
  static zoomToRead(browser) {
    if (!browser.selectedRead) return;

    const read = browser.selectedRead.read;
    const readLength = read.end - read.start;
    const padding = Math.max(500, Math.floor(readLength * 2)); // 2x padding or 500bp minimum

    const newStart = Math.max(0, read.start - padding);
    const newEnd = read.end + padding;

    browser.currentPosition = { start: newStart, end: newEnd };

    const currentChr = document.getElementById('chromosomeSelect').value;
    if (currentChr && browser.currentSequence && browser.currentSequence[currentChr]) {
      browser.updateStatistics(currentChr, browser.currentSequence[currentChr]);
      browser.displayGenomeView(currentChr, browser.currentSequence[currentChr]);

      // Update current view title with new position (from read navigation)
      if (browser.viewManager) {
        browser.viewManager.updateCurrentViewPosition(currentChr, newStart + 1, newEnd, { source: 'navigation' });
      }
    }
  }
  static copyReadSequence(browser) {
    if (!browser.selectedRead || !browser.selectedRead.read.sequence) {
      browser.showNotification('No sequence data available for selected read', 'warning');
      return;
    }

    const read = browser.selectedRead.read;
    const readName = read.id || read.qname || 'Unknown Read';
    const sequence = read.sequence;

    const sequenceText = `>${readName} ${read.start}-${read.end} (${read.strand})\n${sequence}`;

    navigator.clipboard
      .writeText(sequenceText)
      .then(() => {
        browser.showNotification(`Read sequence copied to clipboard (${sequence.length} bp)`, 'success');
      })
      .catch(err => {
        console.error('Failed to copy read sequence:', err);
        browser.showNotification('Failed to copy read sequence', 'error');
      });
  }
  static copyReadQuality(browser) {
    if (!browser.selectedRead || !browser.selectedRead.read.quality) {
      browser.showNotification('No quality data available for selected read', 'warning');
      return;
    }

    const read = browser.selectedRead.read;
    const readName = read.id || read.qname || 'Unknown Read';
    const quality = read.quality;

    const qualityText = `>${readName} Quality Scores\n${quality}`;

    navigator.clipboard
      .writeText(qualityText)
      .then(() => {
        browser.showNotification(`Read quality scores copied to clipboard`, 'success');
      })
      .catch(err => {
        console.error('Failed to copy read quality:', err);
        browser.showNotification('Failed to copy read quality', 'error');
      });
  }
  static copySpecificReadSequence(browser, type, readName) {
    // Use window.genomeBrowser to ensure we have the correct instance
    const genomeBrowser = window.genomeBrowser || browser;

    console.log('Copy button clicked:', {
      type,
      readName,
      selectedRead: genomeBrowser.selectedRead,
      genomeBrowserInstance: genomeBrowser,
      windowGenomeBrowser: window.genomeBrowser,
      isSameInstance: genomeBrowser === window.genomeBrowser,
    });

    if (!genomeBrowser.selectedRead) {
      console.error('No selected read available. Current selectedRead:', genomeBrowser.selectedRead);
      console.error(
        'Available reads in current view:',
        genomeBrowser.reads ? genomeBrowser.reads.length : 'no reads loaded'
      );
      genomeBrowser.showNotification('No read selected', 'warning');
      return;
    }

    const read = genomeBrowser.selectedRead.read;
    let content = '';
    let description = '';

    switch (type) {
      case 'dna':
        if (read.sequence) {
          content = read.sequence;
          description = 'DNA sequence';
          console.log('DNA sequence content:', content.substring(0, 50) + '...');
        } else {
          console.log('No DNA sequence available');
        }
        break;
      case 'quality':
        if (read.quality) {
          // Handle quality data format (array, string, or other)
          content =
            typeof read.quality === 'string'
              ? read.quality
              : Array.isArray(read.quality)
                ? read.quality.join(' ')
                : String(read.quality);
          description = 'quality scores';
          console.log('Quality content:', content.substring(0, 50) + '...', 'Type:', typeof read.quality);
        } else {
          console.log('No quality data available');
        }
        break;
      case 'cigar':
        if (read.cigar) {
          content = read.cigar;
          description = 'CIGAR string';
          console.log('CIGAR content:', content);
        } else {
          console.log('No CIGAR data available');
        }
        break;
    }

    if (content) {
      // Try modern clipboard API first
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard
          .writeText(content)
          .then(() => {
            genomeBrowser.showNotification(`Read ${description} copied to clipboard`, 'success');
          })
          .catch(err => {
            console.error(`Failed to copy read ${description}:`, err);
            // Fallback to legacy method
            genomeBrowser.fallbackCopyToClipboard(content, description);
          });
      } else {
        // Fallback for older browsers
        genomeBrowser.fallbackCopyToClipboard(content, description);
      }
    } else {
      genomeBrowser.showNotification(`No ${description} available for this read`, 'warning');
    }
  }

  /**
   * Fallback copy method for older browsers or when clipboard API fails
   */
  static fallbackCopyToClipboard(browser, text, description) {
    try {
      // Create a temporary textarea element
      const textArea = document.createElement('textarea');
      textArea.value = text;
      textArea.style.position = 'fixed';
      textArea.style.left = '-999999px';
      textArea.style.top = '-999999px';
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();

      // Execute copy command
      const successful = document.execCommand('copy');
      document.body.removeChild(textArea);

      if (successful) {
        browser.showNotification(`Read ${description} copied to clipboard`, 'success');
      } else {
        browser.showNotification(`Failed to copy read ${description}`, 'error');
      }
    } catch (err) {
      console.error(`Fallback copy failed for ${description}:`, err);
      browser.showNotification(`Failed to copy read ${description}`, 'error');
    }
  }
  static toggleReadSequence(button) {
    const section = button.closest('.read-sequence-section');
    const preview = section.querySelector('.read-sequence-preview');
    const full = section.querySelector('.read-sequence-full');
    const showFull = full.style.display !== 'block';

    preview.style.display = showFull ? 'none' : 'block';
    full.style.display = showFull ? 'block' : 'none';
    button.innerHTML = showFull
      ? '<i class="fas fa-compress-alt"></i> Show Preview'
      : '<i class="fas fa-expand-alt"></i> Show Full';
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ReadSelection;
} else {
  window.ReadSelection = ReadSelection;
}
