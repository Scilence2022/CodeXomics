class SequencePanels {
  static handleBottomSequencePanel(browser, chromosome, sequence) {
    if (browser.uiManager.updateSequencePanelLayout()) {
      browser.sequenceUtils.displayEnhancedSequence(chromosome, sequence);
    }
  }
  static getBottomSequencePanelHeight(browser) {
    const defaultHeight = 250;
    const minHeight = 50;
    const maxHeight = Math.max(minHeight, Math.floor(window.innerHeight * 0.6));
    const settings = browser.trackRenderer?.getTrackSettings?.('sequence') || {};
    const savedHeight = Number(settings.panelHeight);

    if (Number.isFinite(savedHeight) && savedHeight > 0) {
      return Math.min(maxHeight, Math.max(minHeight, savedHeight));
    }

    return Math.min(defaultHeight, maxHeight);
  }
  static saveBottomSequencePanelHeight(browser, height) {
    const numericHeight = Number(height);
    if (!Number.isFinite(numericHeight) || numericHeight <= 0 || !browser.trackRenderer?.saveTrackSettings) {
      return;
    }

    const minHeight = 50;
    const maxHeight = Math.max(minHeight, Math.floor(window.innerHeight * 0.6));
    const panelHeight = Math.round(Math.min(maxHeight, Math.max(minHeight, numericHeight)));
    const currentSettings = browser.trackRenderer.getTrackSettings('sequence') || {};

    browser.trackRenderer.saveTrackSettings('sequence', {
      ...currentSettings,
      panelHeight,
    });
    browser.viewManager?.updateCurrentViewTrackState?.();
  }
  static createGCTrack(browser, chromosome, sequence) {
    const track = document.createElement('div');
    track.className = 'gc-track';

    const trackHeader = document.createElement('div');
    trackHeader.className = 'track-header';
    trackHeader.textContent = 'GC Content & Skew';
    window.i18nManager?.bindMessage(trackHeader, 'GC Content & Skew');
    track.appendChild(trackHeader);

    const trackContent = document.createElement('div');
    trackContent.className = 'track-content gc-content-skew-display';

    // Add draggable functionality
    browser.makeDraggable(trackContent, chromosome);

    const start = browser.currentPosition.start;
    const end = browser.currentPosition.end;
    const subsequence = sequence.substring(start, end);

    // Get GC track settings
    const gcSettings = browser.trackRenderer.getTrackSettings('gc'); // Retrieve settings

    // Create GC content visualization (now passing settings)
    const gcCanvas = browser.genomeBrowser.createGCContentVisualization(subsequence, gcSettings); // Pass settings

    trackContent.appendChild(gcCanvas);
    track.appendChild(trackContent);

    // Add track settings button
    const settingsButton = browser.trackRenderer.createTrackSettingsButton('gc'); // Use trackRenderer method
    trackHeader.appendChild(settingsButton);

    return track;
  }
  static createGCContentVisualization(browser, sequence, settings) {
    const canvas = document.createElement('canvas');
    canvas.className = 'gc-visualization-canvas';
    const context = canvas.getContext('2d');

    // Default settings if none provided (should be handled by TrackRenderer, but for safety)
    const gcSettings = settings || {
      contentColor: '#3b82f6', // blue
      skewPositiveColor: '#10b981', // green
      skewNegativeColor: '#ef4444', // red
      lineWidth: 2,
      height: 140,
    };

    const width = (canvas.width = 800); // Arbitrary width, will be scaled by CSS
    const height = (canvas.height = 120); // Fixed height for the visualization
    const barWidth = 1; // Width of each data point

    const step = Math.max(1, Math.floor(sequence.length / width)); // Calculate step size to fit data to canvas width

    const gcContentData = [];
    const gcSkewData = [];

    // Calculate GC content and skew for sliding windows
    const windowSize = 500; // Window size for calculation
    for (let i = 0; i < sequence.length - windowSize; i += step) {
      const windowSeq = sequence.substring(i, i + windowSize);
      let g = 0;
      let c = 0;
      let total = 0;

      for (let j = 0; j < windowSeq.length; j++) {
        const base = windowSeq[j].toLowerCase();
        if (base === 'g') g++;
        else if (base === 'c') c++;
        if (base === 'g' || base === 'c' || base === 'a' || base === 't') total++;
      }

      const gcRatio = total > 0 ? (g + c) / total : 0;
      const gcSkew = g + c > 0 ? (g - c) / (g + c) : 0;

      gcContentData.push(gcRatio * height); // Scale to canvas height
      gcSkewData.push(gcSkew * (height / 2) + height / 2); // Scale and offset for skew
    }

    // Draw GC content and skew
    context.clearRect(0, 0, width, height);

    // Draw GC Content (blue bars)
    context.fillStyle = gcSettings.contentColor; // Use setting
    for (let i = 0; i < gcContentData.length; i++) {
      const barHeight = gcContentData[i];
      context.fillRect(i * barWidth, height - barHeight, barWidth, barHeight);
    }

    // Draw GC Skew (line graph, positive green, negative red)
    context.lineWidth = gcSettings.lineWidth; // Use setting
    context.beginPath();
    context.moveTo(0, gcSkewData[0]);

    for (let i = 1; i < gcSkewData.length; i++) {
      context.lineTo(i * barWidth, gcSkewData[i]);
    }

    // Apply color gradient based on skew value
    const gradient = context.createLinearGradient(0, 0, width, 0);
    // Create color stops based on skew values across the width
    for (let i = 0; i < gcSkewData.length; i++) {
      const skewValue = (gcSkewData[i] - height / 2) / (height / 2);
      let color;
      if (skewValue > 0) {
        // Interpolate between white (0 skew) and positive color
        const ratio = skewValue; // Skew is already scaled from 0 to 1 relative to height/2
        color = browser.interpolateColor('#ffffff', gcSettings.skewPositiveColor, ratio); // Use setting
      } else {
        // Interpolate between white (0 skew) and negative color
        const ratio = -skewValue; // Use absolute value for interpolation
        color = browser.interpolateColor('#ffffff', gcSettings.skewNegativeColor, ratio); // Use setting
      }
      gradient.addColorStop(i / gcSkewData.length, color);
    }

    context.strokeStyle = gradient;
    context.stroke();

    return canvas;
  }

  // Helper function for color interpolation
  static interpolateColor(color1, color2, factor) {
    const result = color1.slice(); // Copy color1
    for (let i = 1; i < 7; i += 2) {
      const c1 = parseInt(color1.substr(i, 2), 16);
      const c2 = parseInt(color2.substr(i, 2), 16);
      const c = Math.round(c1 + factor * (c2 - c1)).toString(16);
      result[i] = ('0' + c).slice(-2);
      result[i + 1] = ('0' + c).slice(-2);
    }
    return result.join('');
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = SequencePanels;
} else {
  window.SequencePanels = SequencePanels;
}
