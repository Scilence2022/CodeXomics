class OperonPanel {
  /**
   * Refresh the "Operons in View" sidebar panel for the active tab.
   *
   * The panel lives in the shared sidebar, so the entries are also stored on
   * the active tab's state; GenomeViewManager repaints them on every tab switch
   * (including cached restores, which never re-render the gene track).
   */
  static updateOperonsPanel(trackRenderer, operons, visibleOperons) {
    const entries = trackRenderer.buildOperonPanelEntries(operons, visibleOperons);
    trackRenderer.genomeBrowser.viewManager?.setCurrentViewOperonsInView?.(entries);
    trackRenderer.renderOperonsPanel(entries);
  }

  /**
   * Reduce the visible operons to the plain, serialisable fields the panel
   * shows, so each tab can keep (and persist) its own snapshot cheaply.
   */
  static buildOperonPanelEntries(operons, visibleOperons) {
    const operonList = Array.isArray(operons) ? operons : [];
    const entries = [];
    Array.from(visibleOperons || []).forEach(operonName => {
      const operonData = operonList.find(op => op.name === operonName);
      if (!operonData) return;
      entries.push({
        name: operonName,
        start: operonData.start,
        end: operonData.end,
        strand: operonData.strand,
        geneCount: Array.isArray(operonData.genes) ? operonData.genes.length : Number(operonData.geneCount) || 0,
      });
    });
    return entries;
  }
  static renderOperonsPanel(trackRenderer, entries) {
    const operonsList = document.getElementById('operonsList');

    if (!operonsList) return;

    // Clear existing content
    operonsList.innerHTML = '';

    if (!Array.isArray(entries) || entries.length === 0) {
      const noOperons = document.createElement('p');
      noOperons.className = 'no-operons';
      noOperons.textContent = 'No operons detected in current view';
      operonsList.appendChild(noOperons);
      return;
    }

    entries.forEach(entry => {
      const operonName = entry.name;
      const color = trackRenderer.genomeBrowser.assignOperonColor(operonName);

      const operonItem = document.createElement('div');
      operonItem.className = 'operon-item';

      // Color indicator
      const colorIndicator = document.createElement('div');
      colorIndicator.className = 'operon-color-indicator';
      colorIndicator.style.background = `linear-gradient(135deg, ${color}, ${trackRenderer.lightenColor(color, 20)})`;
      colorIndicator.style.borderColor = trackRenderer.darkenColor(color, 20);

      // Operon info
      const operonInfo = document.createElement('div');
      operonInfo.className = 'operon-info';

      const operonNameEl = document.createElement('div');
      operonNameEl.className = 'operon-name';
      operonNameEl.textContent = String(operonName).replace('_operon', '');

      const operonDetails = document.createElement('div');
      operonDetails.className = 'operon-details';
      operonDetails.textContent = `${Number(entry.start).toLocaleString()}-${Number(entry.end).toLocaleString()} (${entry.strand === -1 ? '-' : '+'})`;

      operonInfo.appendChild(operonNameEl);
      operonInfo.appendChild(operonDetails);

      // Gene count badge
      const geneCount = document.createElement('div');
      geneCount.className = 'operon-gene-count';
      geneCount.textContent = String(entry.geneCount);
      geneCount.title = `${entry.geneCount} genes in this operon`;

      // Add click handler to navigate to operon
      operonItem.addEventListener('click', () => {
        trackRenderer.navigateToOperon(entry);
      });

      operonItem.appendChild(colorIndicator);
      operonItem.appendChild(operonInfo);
      operonItem.appendChild(geneCount);

      operonsList.appendChild(operonItem);
    });
  }
  static navigateToOperon(trackRenderer, operonData) {
    // Navigate to the operon location
    const padding = Math.max(1000, (operonData.end - operonData.start) * 0.2);
    const newStart = Math.max(0, operonData.start - padding);
    const newEnd = operonData.end + padding;

    trackRenderer.genomeBrowser.currentPosition = { start: newStart, end: newEnd };

    // Refresh the view
    const currentChr = document.getElementById('chromosomeSelect').value;
    if (
      currentChr &&
      trackRenderer.genomeBrowser.currentSequence &&
      trackRenderer.genomeBrowser.currentSequence[currentChr]
    ) {
      trackRenderer.genomeBrowser.displayGenomeView(
        currentChr,
        trackRenderer.genomeBrowser.currentSequence[currentChr]
      );
    }

    // Update statistics
    trackRenderer.genomeBrowser.updateStatistics(currentChr, trackRenderer.genomeBrowser.currentSequence[currentChr]);

    // Record the jump on the active tab only, so other tabs keep their own position
    if (currentChr) {
      trackRenderer.genomeBrowser.genomeNavigationBar?.update?.();
      trackRenderer.genomeBrowser.viewManager?.updateCurrentViewPosition?.(currentChr, newStart + 1, newEnd, {
        source: 'navigation',
      });
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = OperonPanel;
} else {
  window.OperonPanel = OperonPanel;
}
