const renderBedGraphTrackChart =
  typeof module !== 'undefined' && module.exports ? require('./BedGraphChart') : globalThis.renderBedGraphChart;

class WigTrackRenderer {
  static createWIGTrack(trackRenderer, chromosome) {
    const { track, trackContent } = trackRenderer.createTrackBase('wigTracks', chromosome);
    const viewport = { ...trackRenderer.getCurrentViewport() };
    const renderId = Symbol();
    trackRenderer.currentWigRender = renderId;

    const wigTracks = trackRenderer.genomeBrowser.currentWIGTracks || {};

    if (!wigTracks || Object.keys(wigTracks).length === 0) {
      const noDataMsg = trackRenderer.createNoDataMessage(
        'Load a WIG, BigWig, or BedGraph file to see track data.',
        'no-wig-message'
      );
      trackContent.appendChild(noDataMsg);
      return track;
    }

    const managementHeader = trackRenderer.createWIGManagementHeader(wigTracks);
    trackContent.appendChild(managementHeader);

    const wigContainer = document.createElement('div');
    wigContainer.className = 'wig-tracks-container';
    wigContainer.style.cssText = `
            position: relative;
            width: 100%;
            height: 100%;
        `;

    let trackOffset = 0;
    const settings = trackRenderer.getTrackSettings('wigTracks');
    const trackSpacing = settings.trackSpacing || 5;

    // Ensure stable track order exists
    if (!trackRenderer.genomeBrowser.wigTrackOrder) {
      trackRenderer.genomeBrowser.wigTrackOrder = Object.keys(wigTracks);
    }

    // Pre-calculate track offsets for all visible tracks to avoid race conditions in async rendering
    const visibleTrackNames = trackRenderer.genomeBrowser.wigTrackOrder.filter(name => {
      const track = wigTracks[name];
      return track && !track.hidden;
    });

    const trackOffsets = {};
    let currentOffset = 0;
    visibleTrackNames.forEach(name => {
      trackOffsets[name] = currentOffset;
      const trackHeight = settings.trackHeights?.[name] || 30;
      currentOffset += trackHeight + trackSpacing;
    });

    visibleTrackNames.forEach(async (trackName, index) => {
      const wigTrack = wigTracks[trackName];
      const trackHeight = settings.trackHeights?.[trackName] || 30;
      const trackTop = trackOffsets[trackName];

      const trackData = wigTrack.data[chromosome] || [];
      let visibleData = [];

      if (wigTrack.bigWigFile) {
        const stale = () => {
          const current = trackRenderer.getCurrentViewport();
          return (
            trackRenderer.currentWigRender !== renderId ||
            current.start !== viewport.start ||
            current.end !== viewport.end ||
            trackRenderer.genomeBrowser.currentWIGTracks?.[trackName] !== wigTrack
          );
        };
        try {
          visibleData = await ipcRenderer.invoke('bigwig:read', wigTrack.bigWigFile, {
            chromosome,
            start: Math.max(0, Math.floor(viewport.start)),
            end: Math.ceil(viewport.end),
          });
          if (stale()) return;
        } catch (error) {
          if (stale()) return;
          console.error('Error loading BigWig data:', error);
          // Create error track placeholder
          const errorTrack = document.createElement('div');
          errorTrack.className = 'wig-track-error';
          errorTrack.style.cssText = `
                        position: absolute;
                        top: ${trackTop}px;
                        left: 0;
                        right: 0;
                        height: ${trackHeight}px;
                        border: 1px solid #e0e0e0;
                        border-radius: 3px;
                        background: #fff5f5;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        font-size: 11px;
                        color: #dc3545;
                    `;
          errorTrack.textContent = `${trackName}: Error loading data`;
          wigContainer.appendChild(errorTrack);
          return;
        }
      } else {
        visibleData = trackRenderer.filterFeaturesByViewport(trackData, viewport, {
          includeZeroLength: wigTrack.type !== 'bedGraph',
        });
      }

      if (visibleData.length === 0) {
        const emptyTrack = document.createElement('div');
        emptyTrack.className = 'wig-track-empty';
        emptyTrack.style.cssText = `
                    position: absolute;
                    top: ${trackTop}px;
                    left: 0;
                    right: 0;
                    height: ${trackHeight}px;
                    border: 1px solid #e0e0e0;
                    border-radius: 3px;
                    background: #f9f9f9;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    font-size: 11px;
                    color: #999;
                `;
        emptyTrack.textContent = `${trackName}: No data in this region`;
        wigContainer.appendChild(emptyTrack);
        return;
      }

      // Calculate value range for scaling
      let minValue = Infinity;
      let maxValue = -Infinity;
      for (const { value } of visibleData) {
        minValue = Math.min(minValue, value);
        maxValue = Math.max(maxValue, value);
      }

      const trackElement = document.createElement('div');
      trackElement.className = 'wig-track-data';
      trackElement.setAttribute('data-track-name', trackName);
      trackElement.style.cssText = `
                position: absolute;
                top: ${trackTop}px;
                left: 0;
                right: 0;
                height: ${trackHeight}px;
                border: 1px solid var(--canvas-border, #ccc);
                border-radius: 3px;
                background: var(--canvas-surface, white);
                overflow: hidden;
            `;

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.style.cssText = `
                width: 100%;
                height: 100%;
                display: block;
            `;

      const trackColor = trackRenderer.parseWIGColor(wigTrack.color);

      if (wigTrack.type === 'bedGraph') {
        renderBedGraphTrackChart(svg, visibleData, viewport, minValue, maxValue, trackColor);
      } else {
        // Create area chart or bar chart based on data density
        const dataPointsPerPixel = visibleData.length / (trackElement.offsetWidth || 800);

        if (dataPointsPerPixel > 2) {
          // High density - use area chart
          trackRenderer.createWIGAreaChart(svg, visibleData, viewport, minValue, maxValue, trackColor);
        } else {
          // Low density - use bar chart
          trackRenderer.createWIGBarChart(svg, visibleData, viewport, minValue, maxValue, trackColor);
        }
      }

      const label = document.createElement('div');
      label.className = 'wig-track-label';
      label.style.cssText = `
                position: absolute;
                top: 1px;
                left: 3px;
                font-size: 10px;
                font-weight: bold;
                color: var(--canvas-text, #333);
                background: color-mix(in srgb, var(--canvas-surface, white) 86%, transparent);
                padding: 1px 3px;
                border-radius: 2px;
                pointer-events: none;
                z-index: 10;
            `;
      label.textContent = trackName;

      // Add value range indicator
      const rangeIndicator = document.createElement('div');
      rangeIndicator.className = 'wig-value-range';
      rangeIndicator.style.cssText = `
                position: absolute;
                top: 1px;
                right: 3px;
                font-size: 9px;
                color: var(--canvas-muted, #666);
                background: color-mix(in srgb, var(--canvas-surface, white) 86%, transparent);
                padding: 1px 3px;
                border-radius: 2px;
                pointer-events: none;
                z-index: 10;
            `;
      rangeIndicator.textContent = `${minValue.toFixed(2)} - ${maxValue.toFixed(2)}`;

      trackElement.appendChild(svg);
      trackElement.appendChild(label);
      trackElement.appendChild(rangeIndicator);

      trackRenderer.addWIGTrackInteraction(trackElement, wigTrack, visibleData, trackName);

      wigContainer.appendChild(trackElement);
      trackOffset += trackHeight + trackSpacing;
    });

    // Update track content height based on number of visible tracks
    const visibleTracks = Object.values(wigTracks).filter(track => !track.hidden);
    const totalHeight = Math.max(100, trackOffset);
    trackContent.style.height = `${totalHeight + 40}px`; // Add space for management header

    trackContent.appendChild(wigContainer);

    // Add summary statistics
    const totalTracks = Object.keys(wigTracks).length;
    const visibleTracksCount = visibleTracks.length;
    const tracksWithData = visibleTracks.filter(
      track => track.data[chromosome] && track.data[chromosome].length > 0
    ).length;

    const statsText = `${tracksWithData}/${visibleTracksCount} visible tracks with data (${totalTracks} total)`;
    const statsElement = trackRenderer.createStatsElement(statsText, 'wig-track-stats');
    trackContent.appendChild(statsElement);

    // Restore header state if it was previously hidden
    trackRenderer.restoreHeaderState(track, 'wigTracks');

    return track;
  }
  static createWIGAreaChart(svg, data, viewport, minValue, maxValue, color) {
    // Get the actual height from the SVG's parent element or use default
    const parentHeight = svg.parentElement ? svg.parentElement.clientHeight : 30;
    const svgWidth = 800; // Default width, will be scaled by CSS
    const svgHeight = parentHeight;
    const padding = 2;

    svg.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`);
    svg.setAttribute('preserveAspectRatio', 'none');

    // Create area path
    let pathData = `M 0,${svgHeight - padding}`;

    data.forEach((point, index) => {
      const x = ((point.start - viewport.start) / (viewport.end - viewport.start)) * svgWidth;
      const normalizedValue = maxValue === minValue ? 0.5 : (point.value - minValue) / (maxValue - minValue);
      const y = svgHeight - padding - normalizedValue * (svgHeight - 2 * padding);

      if (index === 0) {
        pathData += ` L ${x},${y}`;
      } else {
        pathData += ` L ${x},${y}`;
      }
    });

    pathData += ` L ${svgWidth},${svgHeight - padding} Z`;

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', pathData);
    path.setAttribute('fill', color);
    path.setAttribute('fill-opacity', '0.6');
    path.setAttribute('stroke', color);
    path.setAttribute('stroke-width', '0.5');

    svg.appendChild(path);
  }
  static createWIGBarChart(svg, data, viewport, minValue, maxValue, color) {
    // Get the actual height from the SVG's parent element or use default
    const parentHeight = svg.parentElement ? svg.parentElement.clientHeight : 30;
    const svgWidth = 800;
    const svgHeight = parentHeight;
    const padding = 2;

    svg.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`);
    svg.setAttribute('preserveAspectRatio', 'none');

    data.forEach(point => {
      const x = ((point.start - viewport.start) / (viewport.end - viewport.start)) * svgWidth;
      const width = Math.max(1, ((point.end - point.start) / (viewport.end - viewport.start)) * svgWidth);
      const normalizedValue = maxValue === minValue ? 0.5 : (point.value - minValue) / (maxValue - minValue);
      const height = normalizedValue * (svgHeight - 2 * padding);
      const y = svgHeight - padding - height;

      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', x);
      rect.setAttribute('y', y);
      rect.setAttribute('width', width);
      rect.setAttribute('height', height);
      rect.setAttribute('fill', color);
      rect.setAttribute('stroke', 'none');

      svg.appendChild(rect);
    });
  }
  static parseWIGColor(colorString) {
    // Parse WIG color format (R,G,B) to CSS color
    if (!colorString || colorString === '0,0,0') {
      return '#2196F3'; // Default blue
    }

    const parts = colorString.split(',');
    if (parts.length === 3) {
      const r = parseInt(parts[0]) || 0;
      const g = parseInt(parts[1]) || 0;
      const b = parseInt(parts[2]) || 0;
      return `rgb(${r},${g},${b})`;
    }

    return '#2196F3'; // Fallback to blue
  }
  static addWIGTrackInteraction(trackRenderer, trackElement, wigTrack, visibleData, trackName) {
    // Add tooltip on hover
    trackElement.addEventListener('mouseover', e => {
      const rect = trackElement.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const relativeX = x / rect.width;

      const viewport = trackRenderer.getCurrentViewport();
      const genomicPosition = viewport.start + relativeX * (viewport.end - viewport.start);

      // Find closest data point
      const closestPoint = visibleData.reduce((closest, point) => {
        const pointCenter = (point.start + point.end) / 2;
        const currentDistance = Math.abs(genomicPosition - pointCenter);
        const closestDistance = Math.abs(genomicPosition - (closest.start + closest.end) / 2);
        return currentDistance < closestDistance ? point : closest;
      });

      if (closestPoint) {
        const tooltip = document.createElement('div');
        tooltip.className = 'wig-tooltip';
        tooltip.style.cssText = `
                    position: fixed;
                    background: rgba(0,0,0,0.8);
                    color: white;
                    padding: 5px 8px;
                    border-radius: 4px;
                    font-size: 11px;
                    pointer-events: none;
                    z-index: 1000;
                    white-space: nowrap;
                `;
        const name = document.createElement('strong');
        name.textContent = trackName;
        const position = document.createElement('div');
        position.textContent = `Position: ${closestPoint.start.toLocaleString()}-${closestPoint.end.toLocaleString()}`;
        const value = document.createElement('div');
        value.textContent = `Value: ${closestPoint.value.toFixed(3)}`;
        tooltip.append(name, position, value);
        tooltip.style.left = `${e.clientX + 10}px`;
        tooltip.style.top = `${e.clientY - 10}px`;

        document.body.appendChild(tooltip);

        trackElement._tooltip = tooltip;
      }
    });

    trackElement.addEventListener('mousemove', e => {
      if (trackElement._tooltip) {
        trackElement._tooltip.style.left = `${e.clientX + 10}px`;
        trackElement._tooltip.style.top = `${e.clientY - 10}px`;
      }
    });

    trackElement.addEventListener('mouseleave', () => {
      if (trackElement._tooltip) {
        document.body.removeChild(trackElement._tooltip);
        trackElement._tooltip = null;
      }
    });
  }
  static createWIGManagementHeader(trackRenderer, wigTracks) {
    const header = document.createElement('div');
    header.className = 'wig-management-header';

    // Apply persistent visibility state
    const displayStyle =
      trackRenderer.elementVisibilityStates && !trackRenderer.elementVisibilityStates.wigManagement ? 'none' : 'block';

    header.style.cssText = `
            background: #f8f9fa;
            border: 1px solid #dee2e6;
            border-radius: 4px;
            padding: 8px;
            margin-bottom: 10px;
            font-size: 12px;
            display: ${displayStyle};
        `;

    const title = document.createElement('div');
    title.style.cssText = `
            font-weight: bold;
            margin-bottom: 8px;
            color: #495057;
            display: flex;
            justify-content: space-between;
            align-items: center;
        `;
    title.innerHTML = `
            <span data-i18n-copy><i class="fas fa-chart-line"></i> WIG Track Management</span>
            <button class="clear-all-wig-btn" style="
                background: #dc3545;
                color: white;
                border: none;
                padding: 2px 6px;
                border-radius: 3px;
                font-size: 10px;
                cursor: pointer;
            " title="Remove all WIG tracks" data-i18n-copy data-i18n-copy-attrs="title">
                <i class="fas fa-trash"></i> Clear All
            </button>
        `;

    const tracksList = document.createElement('div');
    tracksList.className = 'wig-tracks-list';
    tracksList.style.cssText = `
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
        `;

    // Ensure stable track order exists
    if (!trackRenderer.genomeBrowser.wigTrackOrder) {
      trackRenderer.genomeBrowser.wigTrackOrder = Object.keys(wigTracks);
    }

    trackRenderer.genomeBrowser.wigTrackOrder.forEach(trackName => {
      const wigTrack = wigTracks[trackName];
      if (!wigTrack) return;

      const trackItem = document.createElement('div');
      trackItem.className = 'wig-track-item';
      trackItem.setAttribute('draggable', 'true');
      trackItem.setAttribute('data-track-name', trackName);
      trackItem.style.cssText = `
                display: flex;
                align-items: center;
                background: white;
                border: 1px solid #ced4da;
                border-radius: 3px;
                padding: 3px 6px;
                font-size: 11px;
                cursor: grab;
                user-select: none;
                z-index: 100;
                ${wigTrack.hidden ? 'opacity: 0.5;' : ''}
            `;

      // Prevent mousedown from bubbling to genome browser zoom/pan
      trackItem.addEventListener('mousedown', e => {
        e.stopPropagation();
      });

      // Add a drag handle icon
      const dragHandle = document.createElement('span');
      dragHandle.className = 'drag-handle';
      dragHandle.innerHTML = '<i class="fas fa-grip-vertical"></i>';
      dragHandle.style.cssText = `
                margin-right: 6px;
                color: #adb5bd;
                cursor: grab;
                flex-shrink: 0;
            `;
      trackItem.appendChild(dragHandle);

      const colorDot = document.createElement('div');
      colorDot.style.cssText = `
                width: 8px;
                height: 8px;
                border-radius: 50%;
                background: ${trackRenderer.parseWIGColor(wigTrack.color)};
                margin-right: 4px;
                flex-shrink: 0;
            `;

      const trackNameSpan = document.createElement('span');
      trackNameSpan.textContent = trackName;
      trackNameSpan.style.cssText = `
                margin-right: 6px;
                max-width: 120px;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            `;
      trackNameSpan.title = trackName; // Full name on hover

      const toggleBtn = document.createElement('button');
      toggleBtn.innerHTML = wigTrack.hidden ? '<i class="fas fa-eye-slash"></i>' : '<i class="fas fa-eye"></i>';
      toggleBtn.style.cssText = `
                background: none;
                border: none;
                color: #6c757d;
                cursor: pointer;
                padding: 1px 3px;
                margin-right: 3px;
                font-size: 10px;
            `;
      toggleBtn.title = wigTrack.hidden ? 'Show track' : 'Hide track';
      toggleBtn.addEventListener('click', () => trackRenderer.toggleWIGTrack(trackName));

      const removeBtn = document.createElement('button');
      removeBtn.innerHTML = '<i class="fas fa-times"></i>';
      removeBtn.style.cssText = `
                background: none;
                border: none;
                color: #dc3545;
                cursor: pointer;
                padding: 1px 3px;
                font-size: 10px;
            `;
      removeBtn.title = 'Remove track';
      removeBtn.addEventListener('click', () => trackRenderer.removeWIGTrack(trackName));

      trackItem.appendChild(colorDot);
      trackItem.appendChild(trackNameSpan);
      trackItem.appendChild(toggleBtn);
      trackItem.appendChild(removeBtn);

      // Add drag and drop events
      trackItem.addEventListener('dragstart', e => trackRenderer.handleWIGTrackDragStart(e));
      trackItem.addEventListener('dragenter', e => trackRenderer.handleWIGTrackDragEnter(e));
      trackItem.addEventListener('dragover', e => trackRenderer.handleWIGTrackDragOver(e));
      trackItem.addEventListener('dragleave', e => trackRenderer.handleWIGTrackDragLeave(e));
      trackItem.addEventListener('drop', e => trackRenderer.handleWIGTrackDrop(e));
      trackItem.addEventListener('dragend', e => trackRenderer.handleWIGTrackDragEnd(e));

      tracksList.appendChild(trackItem);
    });

    // Add clear all functionality
    const clearAllBtn = title.querySelector('.clear-all-wig-btn');
    clearAllBtn.addEventListener('click', () => trackRenderer.clearAllWIGTracks());

    header.appendChild(title);
    header.appendChild(tracksList);

    return header;
  }
  static toggleWIGTrack(trackRenderer, trackName) {
    const wigTracks = trackRenderer.genomeBrowser.currentWIGTracks;
    if (wigTracks && wigTracks[trackName]) {
      wigTracks[trackName].hidden = !wigTracks[trackName].hidden;
      trackRenderer.genomeBrowser.updateStatus(
        `${wigTracks[trackName].hidden ? 'Hidden' : 'Shown'} WIG track: ${trackName}`
      );
      trackRenderer.refreshCurrentView();
    }
  }
  static removeWIGTrack(trackRenderer, trackName) {
    const wigTracks = trackRenderer.genomeBrowser.currentWIGTracks;
    if (wigTracks && wigTracks[trackName]) {
      // Confirm removal
      if (confirm(`Remove WIG track "${trackName}"? This action cannot be undone.`)) {
        delete wigTracks[trackName];

        // Remove from stable order
        if (trackRenderer.genomeBrowser.wigTrackOrder) {
          const index = trackRenderer.genomeBrowser.wigTrackOrder.indexOf(trackName);
          if (index > -1) {
            trackRenderer.genomeBrowser.wigTrackOrder.splice(index, 1);
          }
        }

        trackRenderer.genomeBrowser.updateStatus(`Removed WIG track: ${trackName}`);
        trackRenderer.refreshCurrentView();
      }
    }
  }

  // ============================================================================
  // WIG TRACK DRAG AND DROP METHODS
  // ============================================================================
  static handleWIGTrackDragStart(trackRenderer, e) {
    const trackName = e.currentTarget.getAttribute('data-track-name');
    trackRenderer._draggedWIGTrackName = trackName; // Internal tracking for reliability
    e.dataTransfer.setData('text/plain', trackName);
    e.currentTarget.classList.add('wig-track-dragging');
    e.dataTransfer.effectAllowed = 'move';

    // Stop propagation to prevent genome browser from seeing this as a selection drag
    e.stopPropagation();

    // Create a ghost image or just styling
    setTimeout(() => {
      e.currentTarget.style.opacity = '0.4';
    }, 0);
  }
  static handleWIGTrackDragOver(e) {
    if (e.preventDefault) {
      e.preventDefault();
    }
    e.dataTransfer.dropEffect = 'move';
    return false;
  }
  static handleWIGTrackDragEnter(trackRenderer, e) {
    e.preventDefault();

    const draggedName = trackRenderer._draggedWIGTrackName || e.dataTransfer.getData('text/plain');
    const targetItem = e.currentTarget.closest('.wig-track-item');
    if (targetItem && targetItem.getAttribute('data-track-name') !== draggedName) {
      targetItem.style.borderLeft = '2px solid #007bff';
      targetItem.style.paddingLeft = '4px';
    }
  }
  static handleWIGTrackDragLeave(e) {
    const targetItem = e.currentTarget.closest('.wig-track-item');
    if (targetItem) {
      targetItem.style.borderLeft = '';
      targetItem.style.paddingLeft = '';
    }
  }
  static handleWIGTrackDrop(trackRenderer, e) {
    if (e.stopPropagation) {
      e.stopPropagation();
    }
    e.preventDefault();

    const draggedName = trackRenderer._draggedWIGTrackName || e.dataTransfer.getData('text/plain');
    const targetItem = e.currentTarget.closest('.wig-track-item');
    if (!targetItem) return;

    const targetName = targetItem.getAttribute('data-track-name');

    if (draggedName && targetName && draggedName !== targetName) {
      console.log(`[WIG Drag] Dropping ${draggedName} onto ${targetName}`);
      trackRenderer.reorderWIGTracks(draggedName, targetName);
    }

    // Explicitly cleanup after drop
    targetItem.style.borderLeft = '';
    targetItem.style.paddingLeft = '';

    return false;
  }
  static handleWIGTrackDragEnd(trackRenderer, e) {
    e.currentTarget.style.opacity = '1';
    e.currentTarget.classList.remove('wig-track-dragging');
    trackRenderer._draggedWIGTrackName = null; // Clear internal tracking

    // Remove indicators from all items
    const items = document.querySelectorAll('.wig-track-item');
    items.forEach(item => {
      item.style.borderTop = '';
    });
  }
  static reorderWIGTracks(trackRenderer, draggedName, targetName) {
    const order = trackRenderer.genomeBrowser.wigTrackOrder;
    if (!order) return;

    const draggedIndex = order.indexOf(draggedName);
    const targetIndex = order.indexOf(targetName);

    if (draggedIndex > -1 && targetIndex > -1) {
      // Remove from old position
      order.splice(draggedIndex, 1);
      // Insert at new position
      order.splice(targetIndex, 0, draggedName);

      trackRenderer.genomeBrowser.updateStatus(
        `Reordered WIG tracks: ${draggedName} moved to position ${targetIndex + 1}`
      );

      // Sync with GenomeViewManager if active
      if (trackRenderer.genomeBrowser.viewManager && trackRenderer.genomeBrowser.viewManager.onWIGTrackOrderChanged) {
        trackRenderer.genomeBrowser.viewManager.onWIGTrackOrderChanged(order);
      }

      trackRenderer.refreshCurrentView();
    }
  }
  static clearAllWIGTracks(trackRenderer) {
    const wigTracks = trackRenderer.genomeBrowser.currentWIGTracks;
    if (wigTracks && Object.keys(wigTracks).length > 0) {
      const count = Object.keys(wigTracks).length;
      if (confirm(`Remove all ${count} WIG tracks? This action cannot be undone.`)) {
        trackRenderer.genomeBrowser.currentWIGTracks = {};
        trackRenderer.genomeBrowser.updateStatus(`Removed all ${count} WIG tracks`);
        trackRenderer.refreshCurrentView();
      }
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = WigTrackRenderer;
} else {
  window.WigTrackRenderer = WigTrackRenderer;
}
