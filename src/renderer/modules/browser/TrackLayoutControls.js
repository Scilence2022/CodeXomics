class TrackLayoutControls {
  // Create a resizable splitter between tracks
  static createTrackSplitter(browser, topTrackType, bottomTrackType) {
    const splitter = document.createElement('div');
    splitter.className = 'track-splitter';
    splitter.setAttribute('data-top-track', topTrackType);
    splitter.setAttribute('data-bottom-track', bottomTrackType);

    // Add visual indicator
    const handle = document.createElement('div');
    handle.className = 'track-splitter-handle';
    handle.innerHTML = '⋯';
    splitter.appendChild(handle);

    // Add resize functionality
    browser.makeTrackSplitterResizable(splitter);

    return splitter;
  }

  // Make track splitter resizable
  static makeTrackSplitterResizable(browser, splitter) {
    let isResizing = false;
    let startY = 0;
    let startTopHeight = 0;
    let startBottomHeight = 0;
    let topTrack = null;
    let bottomTrack = null;

    const startResize = e => {
      isResizing = true;
      startY = e.clientY || e.touches[0].clientY;
      document.body.setAttribute('data-splitter-resizing', 'true');
      topTrack = splitter.previousElementSibling;
      bottomTrack = splitter.nextElementSibling;
      if (topTrack && bottomTrack) {
        const topContent = topTrack.querySelector('.track-content');
        const bottomContent = bottomTrack.querySelector('.track-content');
        if (topContent && bottomContent) {
          startTopHeight = topContent.offsetHeight;
          startBottomHeight = bottomContent.offsetHeight;
        }
      }
      splitter.classList.add('resizing');
      document.body.style.cursor = 'row-resize';
      document.body.style.userSelect = 'none';
      e.preventDefault();
    };

    const doResize = e => {
      if (!isResizing || !topTrack || !bottomTrack) return;
      const currentY = e.clientY || e.touches[0].clientY;
      const deltaY = currentY - startY;
      const topContent = topTrack.querySelector('.track-content');
      const bottomContent = bottomTrack.querySelector('.track-content');
      if (topContent && bottomContent) {
        const newTopHeight = startTopHeight + deltaY;
        const newBottomHeight = startBottomHeight - deltaY;
        const minHeight = 40;
        if (newTopHeight >= minHeight && newBottomHeight >= minHeight) {
          topContent.style.height = `${newTopHeight}px`;
          bottomContent.style.height = `${newBottomHeight}px`;
          // --- Dynamic adjustment for sequence track window ---
          if (bottomTrack.classList.contains('sequence-track') || bottomTrack.id === 'sequenceDisplaySection') {
            const parent = bottomTrack.parentElement;
            const parentHeight = parent ? parent.offsetHeight : window.innerHeight;
            // If the remaining space is less than 10px, restore flex auto-sizing
            if (
              parentHeight - (topTrack.offsetHeight + splitter.offsetHeight + newBottomHeight) < 10 ||
              newBottomHeight > parentHeight * 0.75
            ) {
              bottomTrack.style.flex = '1 0 auto';
              bottomTrack.style.height = '';
            } else {
              bottomTrack.style.flex = 'none';
              bottomTrack.style.height = `${newBottomHeight}px`;
            }
          }
        }
      }
      e.preventDefault();
    };

    const stopResize = () => {
      if (!isResizing) return;

      isResizing = false;
      splitter.classList.remove('resizing');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';

      // Remove the global flag to allow track content dragging again
      document.body.removeAttribute('data-splitter-resizing');

      // Trigger sequence track window re-render if it was affected
      if (
        bottomTrack &&
        (bottomTrack.classList.contains('sequence-track') || bottomTrack.id === 'sequenceDisplaySection')
      ) {
        const currentChr = document.getElementById('chromosomeSelect')?.value;
        if (currentChr && browser.currentSequence && browser.currentSequence[currentChr]) {
          console.log('🔄 Triggering sequence track window re-render after splitter adjustment');
          // Use a small delay to ensure DOM updates are complete
          setTimeout(() => {
            browser.displayEnhancedSequence(currentChr, browser.currentSequence[currentChr]);
          }, 50);
        }
      }

      topTrack = null;
      bottomTrack = null;
    };

    // Auto-adjust height calculation - triggered on double-click
    const autoAdjustHeight = () => {
      const topTrack = splitter.previousElementSibling;
      const bottomTrack = splitter.nextElementSibling;

      if (topTrack && bottomTrack) {
        const topContent = topTrack.querySelector('.track-content');
        const bottomContent = bottomTrack.querySelector('.track-content');

        if (topContent && bottomContent) {
          // Add visual feedback
          splitter.classList.add('auto-adjusting');

          // Calculate optimal height for top track based on its content
          let optimalHeight = 80;

          // Get track type from data attributes
          const topTrackType = splitter.getAttribute('data-top-track');

          switch (topTrackType) {
            case 'genes':
              // Use TrackRenderer's layout data for accurate height calculation
              // Genes are rendered via canvas, not DOM elements
              if (browser.trackRenderer) {
                const settings = browser.trackRenderer.getGeneTrackSettings?.() || {};
                // Glyph size is fixed (full-size) across all layout modes
                const geneHeight = settings.geneHeight || 12;
                const rowSpacing = 6;
                const rulerHeight = 35;
                const maxRows = settings.maxRows || 6;

                // Get actual canvas element to determine if there's content
                const canvas = topContent.querySelector('canvas');
                if (canvas && canvas.height > 0) {
                  // Use canvas height as a reference, but apply minimum
                  optimalHeight = Math.max(120, canvas.height);
                } else {
                  // Calculate based on maxRows setting
                  optimalHeight = rulerHeight + 10 + maxRows * (geneHeight + rowSpacing);
                }

                // Ensure reasonable bounds
                optimalHeight = Math.max(100, Math.min(optimalHeight, 400));
              } else {
                // Fallback: reasonable default for genes track
                optimalHeight = 160;
              }
              break;
            case 'reads':
              // Reads are also canvas-rendered
              if (browser.trackRenderer) {
                const canvas = topContent.querySelector('canvas');
                if (canvas && canvas.height > 0) {
                  optimalHeight = Math.max(100, Math.min(canvas.height, 300));
                } else {
                  optimalHeight = 150;
                }
              } else {
                optimalHeight = 150;
              }
              break;
            case 'gc':
              optimalHeight = 120; // Fixed height for GC Content & Skew track
              break;
            case 'variants': {
              // Check for canvas-based variants or SVG elements
              const canvas = topContent.querySelector('canvas');
              const variantSvg = topContent.querySelector('svg');
              if (canvas && canvas.height > 0) {
                optimalHeight = Math.max(60, Math.min(canvas.height, 150));
              } else if (variantSvg) {
                optimalHeight = 80;
              } else {
                optimalHeight = 60;
              }
              break;
            }
            case 'proteins':
              optimalHeight = 90;
              break;
            case 'wigTracks':
              // WIG tracks typically use fixed height
              optimalHeight = 120;
              break;
            case 'blast':
              optimalHeight = 100;
              break;
            case 'actions':
              optimalHeight = 60;
              break;
            case 'sequenceLine':
              optimalHeight = 40;
              break;
            default:
              optimalHeight = 80;
          }

          // Apply the optimal height with smooth transition
          topContent.style.transition = 'height 0.3s ease';
          topContent.style.height = `${optimalHeight}px`;

          // Remove transition and animation classes after animation completes
          setTimeout(() => {
            topContent.style.transition = '';
            splitter.classList.remove('auto-adjusting');
          }, 300);
        }
      }
    };

    // Mouse events
    splitter.addEventListener('mousedown', startResize);
    document.addEventListener('mousemove', doResize);
    document.addEventListener('mouseup', stopResize);

    // Touch events for mobile
    splitter.addEventListener('touchstart', startResize, { passive: false });
    document.addEventListener('touchmove', doResize, { passive: false });
    document.addEventListener('touchend', stopResize);

    // Double-click for auto-adjust
    splitter.addEventListener('dblclick', autoAdjustHeight);

    // Make splitter focusable for keyboard navigation
    splitter.setAttribute('tabindex', '0');
    splitter.addEventListener('keydown', e => {
      const step = 10; // pixels to move per keypress
      let deltaY = 0;

      switch (e.key) {
        case 'ArrowUp':
          deltaY = -step;
          break;
        case 'ArrowDown':
          deltaY = step;
          break;
        case 'Home':
          autoAdjustHeight();
          e.preventDefault();
          return;
        default:
          return;
      }

      e.preventDefault();

      // Apply keyboard movement
      const topTrack = splitter.previousElementSibling;
      const bottomTrack = splitter.nextElementSibling;

      if (topTrack && bottomTrack) {
        const topContent = topTrack.querySelector('.track-content');
        const bottomContent = bottomTrack.querySelector('.track-content');

        if (topContent && bottomContent) {
          const currentTopHeight = topContent.offsetHeight;
          const currentBottomHeight = bottomContent.offsetHeight;

          const newTopHeight = currentTopHeight + deltaY;
          const newBottomHeight = currentBottomHeight - deltaY;

          const minHeight = 40;

          if (newTopHeight >= minHeight && newBottomHeight >= minHeight) {
            topContent.style.height = `${newTopHeight}px`;
            bottomContent.style.height = `${newBottomHeight}px`;
          }
        }
      }
    });
  }

  // Make individual tracks draggable for reordering
  static makeTrackDraggable(browser, trackElement, trackType) {
    // Add drag handle to track header
    const trackHeader = trackElement.querySelector('.track-header');
    if (trackHeader) {
      trackHeader.style.cursor = 'move';
      trackHeader.setAttribute('draggable', true);
      trackHeader.setAttribute('data-track-type', trackType);

      // Add drag handle icon
      const dragHandle = document.createElement('div');
      dragHandle.className = 'track-drag-handle';
      dragHandle.innerHTML = '<i class="fas fa-grip-vertical"></i>';
      dragHandle.style.cssText = `
                position: absolute;
                left: 8px;
                top: 50%;
                transform: translateY(-50%);
                color: var(--text-muted, #6c757d);
                cursor: grab;
                font-size: 12px;
                z-index: 10;
            `;
      trackHeader.style.position = 'relative';
      trackHeader.style.paddingLeft = '30px';
      trackHeader.insertBefore(dragHandle, trackHeader.firstChild);

      // Drag event handlers
      trackHeader.addEventListener('dragstart', e => {
        e.dataTransfer.setData('text/plain', trackType);
        e.dataTransfer.effectAllowed = 'move';
        trackElement.classList.add('dragging');
        dragHandle.style.cursor = 'grabbing';
      });

      trackHeader.addEventListener('dragend', e => {
        trackElement.classList.remove('dragging');
        dragHandle.style.cursor = 'grab';

        // Remove all drop indicators
        document.querySelectorAll('.track-drop-indicator').forEach(indicator => {
          indicator.remove();
        });
      });
    }

    // Make track a drop target
    trackElement.addEventListener('dragover', e => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';

      const draggingElement = document.querySelector('.dragging');
      if (draggingElement && draggingElement !== trackElement) {
        browser.showDropIndicator(trackElement, e.clientY);
      }
    });

    trackElement.addEventListener('dragleave', e => {
      if (!trackElement.contains(e.relatedTarget)) {
        browser.hideDropIndicator(trackElement);
      }
    });

    trackElement.addEventListener('drop', e => {
      e.preventDefault();
      const draggedElement = document.querySelector('.dragging');

      if (draggedElement && draggedElement !== trackElement) {
        browser.reorderTracks(draggedElement, trackElement, e.clientY);
      }

      browser.hideDropIndicator(trackElement);
    });
  }

  // Add resize handle to track
  static addTrackResizeHandle(browser, trackElement, trackType) {
    const resizeHandle = document.createElement('div');
    resizeHandle.className = 'track-resize-handle';
    resizeHandle.innerHTML = '<i class="fas fa-grip-horizontal"></i>';
    resizeHandle.style.cssText = `
            position: absolute;
            bottom: -4px;
            left: 50%;
            transform: translateX(-50%);
            width: 40px;
            height: 8px;
            background: var(--bg-tertiary, linear-gradient(to bottom, #e9ecef, #dee2e6, #e9ecef));
            border: 1px solid var(--border-color, #ced4da);
            border-radius: 4px;
            cursor: row-resize;
            display: flex;
            align-items: center;
            justify-content: center;
            color: var(--text-muted, #6c757d);
            font-size: 8px;
            opacity: 0.7;
            transition: all 0.2s ease;
            z-index: 10;
        `;

    trackElement.style.position = 'relative';
    trackElement.appendChild(resizeHandle);

    // Hover effects
    resizeHandle.addEventListener('mouseenter', () => {
      resizeHandle.style.opacity = '1';
      resizeHandle.style.height = '10px';
      resizeHandle.style.bottom = '-5px';
    });

    resizeHandle.addEventListener('mouseleave', () => {
      resizeHandle.style.opacity = '0.7';
      resizeHandle.style.height = '8px';
      resizeHandle.style.bottom = '-4px';
    });

    // Resize functionality
    browser.makeResizeHandleResizable(resizeHandle, trackElement, trackType);
  }

  // Make resize handle functional
  static makeResizeHandleResizable(browser, resizeHandle, trackElement, trackType) {
    let isResizing = false;
    let startY = 0;
    let startHeight = 0;

    const startResize = e => {
      isResizing = true;
      startY = e.clientY || e.touches[0].clientY;

      const trackContent = trackElement.querySelector('.track-content');
      if (trackContent) {
        startHeight = trackContent.offsetHeight;
      }

      document.body.style.cursor = 'row-resize';
      document.body.style.userSelect = 'none';
      resizeHandle.style.background = 'linear-gradient(to bottom, #ced4da, #adb5bd, #ced4da)';

      e.preventDefault();
      e.stopPropagation();
    };

    const doResize = e => {
      if (!isResizing) return;

      const currentY = e.clientY || e.touches[0].clientY;
      const deltaY = currentY - startY;

      const trackContent = trackElement.querySelector('.track-content');
      if (trackContent) {
        const newHeight = Math.max(50, startHeight + deltaY);
        trackContent.style.height = `${newHeight}px`;
        // The user's drag beats any content-derived height from here on.
        delete trackContent.dataset.autoHeight;

        // Save the new size to track state manager
        browser.trackStateManager.saveTrackSize(trackType, `${newHeight}px`);
      }

      e.preventDefault();
    };

    const stopResize = () => {
      if (!isResizing) return;

      isResizing = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      resizeHandle.style.background = 'linear-gradient(to bottom, #e9ecef, #dee2e6, #e9ecef)';
    };

    // Mouse events
    resizeHandle.addEventListener('mousedown', startResize);
    document.addEventListener('mousemove', doResize);
    document.addEventListener('mouseup', stopResize);

    // Touch events
    resizeHandle.addEventListener('touchstart', startResize, { passive: false });
    document.addEventListener('touchmove', doResize, { passive: false });
    document.addEventListener('touchend', stopResize);

    // Double-click to auto-adjust height
    resizeHandle.addEventListener('dblclick', () => {
      const trackContent = trackElement.querySelector('.track-content');
      if (trackContent) {
        let optimalHeight = 80;

        switch (trackType) {
          case 'genes': {
            const geneElements = trackContent.querySelectorAll('.gene-element');
            if (geneElements.length > 0) {
              let maxRow = 0;
              geneElements.forEach(gene => {
                const top = parseInt(gene.style.top) || 0;
                const height = parseInt(gene.style.height) || 23;
                maxRow = Math.max(maxRow, top + height);
              });
              optimalHeight = Math.max(100, maxRow + 60);
            }
            break;
          }
          case 'reads': {
            const readElements = trackContent.querySelectorAll('.read-element');
            if (readElements.length > 0) {
              let maxRow = 0;
              readElements.forEach(read => {
                const top = parseInt(read.style.top) || 0;
                const height = parseInt(read.style.height) || 12;
                maxRow = Math.max(maxRow, top + height);
              });
              optimalHeight = Math.max(80, maxRow + 40);
            }
            break;
          }
          case 'gc':
            optimalHeight = 120; // Updated for enhanced GC Content & Skew track
            break;
          case 'variants':
            optimalHeight = 80;
            break;
          case 'proteins':
            optimalHeight = 90;
            break;
          case 'wigTracks':
            // For WIG tracks, use a default optimal height
            optimalHeight = 120;
            break;
          default:
            optimalHeight = 80;
        }

        trackContent.style.height = `${optimalHeight}px`;

        // Save the new size to track state manager
        browser.trackStateManager.saveTrackSize(trackType, `${optimalHeight}px`);

        // Visual feedback
        resizeHandle.style.background = 'linear-gradient(to bottom, #28a745, #20c997, #28a745)';
        setTimeout(() => {
          resizeHandle.style.background = 'linear-gradient(to bottom, #e9ecef, #dee2e6, #e9ecef)';
        }, 300);
      }
    });
  }

  // Show drop indicator when dragging tracks
  static showDropIndicator(browser, targetElement, mouseY) {
    browser.hideDropIndicator(targetElement);

    const rect = targetElement.getBoundingClientRect();
    const midPoint = rect.top + rect.height / 2;
    const isAbove = mouseY < midPoint;

    const indicator = document.createElement('div');
    indicator.className = 'track-drop-indicator';
    indicator.style.cssText = `
            position: absolute;
            left: 0;
            right: 0;
            height: 3px;
            background: #007bff;
            z-index: 1000;
            box-shadow: 0 0 4px rgba(0, 123, 255, 0.5);
            ${isAbove ? 'top: -2px;' : 'bottom: -2px;'}
        `;

    targetElement.style.position = 'relative';
    targetElement.appendChild(indicator);
  }

  // Hide drop indicator
  static hideDropIndicator(targetElement) {
    const indicator = targetElement.querySelector('.track-drop-indicator');
    if (indicator) {
      indicator.remove();
    }
  }

  // Reorder tracks based on drop position
  static reorderTracks(browser, draggedElement, targetElement, mouseY) {
    const container = targetElement.parentElement;
    const rect = targetElement.getBoundingClientRect();
    const midPoint = rect.top + rect.height / 2;
    const insertBefore = mouseY < midPoint;

    if (insertBefore) {
      container.insertBefore(draggedElement, targetElement);
    } else {
      container.insertBefore(draggedElement, targetElement.nextSibling);
    }

    // Update track visibility state based on new order
    browser.updateTrackOrder();
  }

  // Update internal track order state
  static updateTrackOrder(browser) {
    const container = document.querySelector('.genome-browser-container');
    if (!container) return;

    const trackElements = Array.from(container.querySelectorAll('[class*="-track"]'));
    const newOrder = [];

    trackElements.forEach(element => {
      // Prioritize explicit track type from data attribute
      let trackType = element.dataset.trackType;

      if (!trackType) {
        // Fallback to class-based detection for legacy tracks
        const classList = Array.from(element.classList);
        const trackClass = classList.find(cls => cls.endsWith('-track'));
        if (trackClass) {
          const rawType = trackClass.replace('-track', '');
          const typeMapping = {
            gene: 'genes',
            gc: 'gc',
            variant: 'variants',
            reads: 'reads',
            protein: 'proteins',
            proteins: 'proteins',
            wig: 'wigTracks',
            'sequence-line': 'sequenceLine',
            sequence: 'sequence',
            actions: 'actions',
            blast: 'blast',
          };
          trackType = typeMapping[rawType] || rawType;
        }
      }

      if (trackType && !newOrder.includes(trackType)) {
        newOrder.push(trackType);
      }
    });

    console.log('New track order:', newOrder);

    // Save the new order to GenomeViewManager for view-specific persistence
    if (browser.viewManager) {
      browser.viewManager.onTrackOrderChanged(newOrder);
    }

    // Also save to track state manager (internal memory)
    browser.trackStateManager.saveTrackOrder(newOrder);

    // Store the order preference if needed
    if (browser.configManager) {
      browser.configManager.set('trackOrder', newOrder);
    }

    // Notify GenomeViewManager of track order change IMMEDIATELY
    // to ensure track state is synchronized before any re-rendering
    if (browser.viewManager) {
      browser.viewManager.onTrackOrderChanged(newOrder);
      console.log('Track order change notified to GenomeViewManager:', newOrder);
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TrackLayoutControls;
} else {
  window.TrackLayoutControls = TrackLayoutControls;
}
