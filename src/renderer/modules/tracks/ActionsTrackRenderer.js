class ActionsTrackRenderer {
  /**
   * Create Actions track with SVG rendering similar to genes
   */
  static createActionsTrack(trackRenderer, chromosome) {
    const { track, trackContent } = trackRenderer.createTrackBase('actions', chromosome);
    const viewport = trackRenderer.getCurrentViewport();

    // Get actions from ActionManager
    const actionManager = trackRenderer.genomeBrowser.actionManager;
    if (trackRenderer.genomeBrowser.directEditSession?.editMode && actionManager?.actions?.length) {
      trackContent.appendChild(trackRenderer.createNoDataMessage('Edit queue suspended', 'no-actions-message'));
      return track;
    }
    if (!actionManager || !actionManager.actions || actionManager.actions.length === 0) {
      const noDataMsg = trackRenderer.createNoDataMessage(
        'Use the Sequence Editing menu to queue operations.',
        'no-actions-message'
      );
      trackContent.appendChild(noDataMsg);
      return track;
    }

    const chromosomeActions = [];
    let actionsWithPosition = 0;
    const genomeSource = actionManager.getCurrentGenomeSource();
    actionManager.actions.forEach((action, globalIndex) => {
      if (action.genomeSource && action.genomeSource !== genomeSource) return;
      const position = actionManager.getActionCoordinates(action);
      if (!position) return;
      actionsWithPosition++;
      if (position.chromosome === chromosome) {
        chromosomeActions.push({
          ...action,
          _actionOrder: globalIndex + 1,
          _sourceStart: position.start,
          _sourceEnd: position.end,
          _insertionPoint: actionManager.isInsertionPointAction(action),
        });
      }
    });

    const visibleActions = chromosomeActions.flatMap(action => {
      const start = action._sourceStart - 1;
      const end = action._insertionPoint ? start : action._sourceEnd;
      return trackRenderer
        .getFeatureRangeDisplaySegments(start, end, viewport, {
          chromosome,
          includeZeroLength: action._insertionPoint,
        })
        .map(segment => ({
          ...action,
          _displayStart: Math.max(viewport.start, segment.start),
          _displayEnd: Math.min(viewport.end, segment.end),
        }));
    });

    const visibleActionIds = new Set(visibleActions.map(action => action.id || action.target));

    const outOfViewActions = chromosomeActions.filter(action => {
      return !visibleActionIds.has(action.id || action.target);
    });

    if (chromosomeActions.length === 0) {
      // No actions for this chromosome at all
      const totalActions = actionManager.actions.length;
      let message;
      if (totalActions === 0) {
        message = 'Use the Sequence Editing menu to queue operations.';
      } else if (actionsWithPosition === 0) {
        message = `${totalActions} action(s) in queue. Open the Edit Queue to review operations.`;
      } else {
        message = `No actions for chromosome ${chromosome}. ${actionsWithPosition} positioned action(s) on other chromosomes.`;
      }

      const noDataMsg = trackRenderer.createNoDataMessage(message, 'no-actions-message');
      trackContent.appendChild(noDataMsg);
      return track;
    }

    // Get track settings
    const settings = trackRenderer.getActionTrackSettings();

    // Create main container for all action elements
    const mainContainer = document.createElement('div');
    mainContainer.className = 'actions-track-container';
    mainContainer.style.cssText = `
            position: relative;
            width: 100%;
            display: flex;
            flex-direction: column;
            gap: 8px;
        `;

    // Handle in-view actions
    if (visibleActions.length > 0) {
      // Arrange visible actions in rows to prevent overlap
      const actionRows = trackRenderer.arrangeActionsInRows(visibleActions);

      // Calculate layout
      const layout = trackRenderer.calculateActionTrackLayout(actionRows, settings);

      // Create container for visible actions
      const visibleContainer = document.createElement('div');
      visibleContainer.className = 'visible-actions-container';
      visibleContainer.style.cssText = `
                position: relative;
                width: 100%;
                height: ${Math.max(layout.totalHeight, 60)}px;
            `;

      // Create SVG-based action visualization for visible actions
      trackRenderer.renderActionElementsSVG(visibleContainer, actionRows, viewport, layout, settings);

      mainContainer.appendChild(visibleContainer);
    }

    // Handle out-of-view actions
    if (outOfViewActions.length > 0) {
      const outOfViewContainer = trackRenderer.createOutOfViewActionsSection(outOfViewActions, viewport, chromosome);
      mainContainer.appendChild(outOfViewContainer);
    }

    // Set container height and add to track
    const totalHeight = Math.max(mainContainer.scrollHeight, 80);
    trackContent.style.height = `${totalHeight}px`;
    trackContent.appendChild(mainContainer);

    // Add statistics
    let statsText;
    if (outOfViewActions.length > 0) {
      statsText = `${visibleActions.length} in view, ${outOfViewActions.length} out of view`;
    } else {
      statsText = `${visibleActions.length} actions visible`;
    }
    const statsElement = trackRenderer.createStatsElement(statsText, 'actions-track-stats');
    trackContent.appendChild(statsElement);

    // Restore header state if it was previously hidden
    trackRenderer.restoreHeaderState(track, 'actions');

    return track;
  }

  /**
   * Create section for out-of-view actions with navigation options
   */
  static createOutOfViewActionsSection(trackRenderer, outOfViewActions, viewport, chromosome) {
    const container = document.createElement('div');
    container.className = 'out-of-view-actions-section';
    container.style.cssText = `
            background: #f8f9fa;
            border: 1px solid #dee2e6;
            border-radius: 4px;
            padding: 8px 12px;
            margin-top: 4px;
        `;

    // Header
    const header = document.createElement('div');
    header.className = 'out-of-view-actions-header';
    header.style.cssText = `
            font-weight: 600;
            font-size: 12px;
            color: #495057;
            margin-bottom: 6px;
        `;
    header.textContent = `${outOfViewActions.length} action(s) outside current view:`;
    container.appendChild(header);

    // Actions list
    outOfViewActions.forEach((action, index) => {
      const actionElement = trackRenderer.createOutOfViewActionItem(action, viewport, chromosome);
      container.appendChild(actionElement);
    });

    return container;
  }

  /**
   * Create individual action item for out-of-view actions
   */
  static createOutOfViewActionItem(trackRenderer, action, viewport, chromosome) {
    const { _sourceStart: actionStart, _sourceEnd: actionEnd } = action;
    const actionLength = actionEnd - actionStart + 1;

    const item = document.createElement('div');
    item.className = 'out-of-view-action-item';
    item.style.cssText = `
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 4px 8px;
            margin-bottom: 2px;
            background: white;
            border-radius: 3px;
            font-size: 11px;
            border-left: 3px solid ${trackRenderer.getActionTypeColor(action.type)};
        `;

    // Action info
    const info = document.createElement('div');
    info.style.cssText = `
            flex: 1;
            display: flex;
            flex-direction: column;
            gap: 2px;
        `;

    const actionName = document.createElement('div');
    actionName.className = 'out-of-view-action-name';
    actionName.style.cssText = `
            font-weight: 600;
            color: #212529;
        `;
    const orderPrefix = action._actionOrder ? `${action._actionOrder}. ` : '';
    actionName.textContent = `${orderPrefix}${action.type.replace('_', ' ').toUpperCase()}`;

    const position = document.createElement('div');
    position.className = 'out-of-view-action-pos';
    position.style.cssText = `
            color: #6c757d;
            font-size: 10px;
        `;
    position.textContent = action._insertionPoint
      ? `Before base ${actionStart.toLocaleString()}`
      : `${actionStart.toLocaleString()}-${actionEnd.toLocaleString()} (${actionLength.toLocaleString()} bp)`;

    info.appendChild(actionName);
    info.appendChild(position);

    // Navigation button
    const navButton = document.createElement('button');
    navButton.className = 'btn btn-sm';
    navButton.style.cssText = `
            padding: 2px 6px;
            font-size: 10px;
            background: #007bff;
            color: white;
            border: none;
            border-radius: 3px;
            cursor: pointer;
            margin-left: 8px;
        `;
    navButton.textContent = 'Go to';
    navButton.title = `Navigate to ${action.target}`;

    // Add click handler for navigation
    navButton.addEventListener('click', () => {
      trackRenderer.navigateToAction(action, chromosome);
    });

    item.appendChild(info);
    item.appendChild(navButton);

    return item;
  }

  /**
   * Navigate to an action's position
   */
  static navigateToAction(trackRenderer, action, chromosome) {
    const { _sourceStart: actionStart, _sourceEnd: actionEnd } = action;
    const center = Math.floor((actionStart + actionEnd) / 2);

    // Calculate a reasonable view range around the action
    const actionLength = actionEnd - actionStart + 1;
    const viewRange = Math.max(actionLength * 5, 10000); // Show at least 10kb or 5x action length
    const newStart = Math.max(1, center - Math.floor(viewRange / 2));
    const newEnd = center + Math.floor(viewRange / 2);

    console.log(`🎯 Navigating to action at ${action.target}`);

    // Use genome browser's navigation functionality
    if (trackRenderer.genomeBrowser && trackRenderer.genomeBrowser.navigationManager) {
      trackRenderer.genomeBrowser.navigationManager.navigateToPosition(chromosome, newStart, newEnd);
    } else if (trackRenderer.genomeBrowser) {
      // Fallback: update position and refresh view
      trackRenderer.genomeBrowser.currentPosition = { start: newStart, end: newEnd };
      const sequence = trackRenderer.genomeBrowser.currentSequence[chromosome];
      if (sequence) {
        trackRenderer.genomeBrowser.displayGenomeView(chromosome, sequence);
      }
    }
  }

  /**
   * Get color for action type
   */
  static getActionTypeColor(actionType) {
    const colors = {
      copy_sequence: '#28a745',
      cut_sequence: '#dc3545',
      paste_sequence: '#17a2b8',
      delete_sequence: '#fd7e14',
      insert_sequence: '#6f42c1',
      replace_sequence: '#20c997',
      sequence_edit: '#6c757d',
    };
    return colors[actionType] || '#6c757d';
  }

  /**
   * Create SVG-based action visualization similar to genes
   */
  static renderActionElementsSVG(trackRenderer, trackContent, actionRows, viewport, layout, settings) {
    const containerWidth = trackContent.getBoundingClientRect().width || trackContent.offsetWidth || 800;

    // Create SVG container
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const svgContentHeight = layout.totalHeight - layout.rulerHeight;

    svg.setAttribute('width', '100%');
    svg.setAttribute('height', svgContentHeight);
    svg.setAttribute('viewBox', `0 0 ${containerWidth} ${svgContentHeight}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('class', 'actions-svg-container');
    svg.style.position = 'relative';
    svg.style.top = '0';
    svg.style.left = '0';
    svg.style.pointerEvents = 'all';

    // Create definitions for gradients
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    trackRenderer.createActionGradients(defs);
    svg.appendChild(defs);

    // Create action elements as SVG shapes
    actionRows.forEach((rowActions, rowIndex) => {
      if (rowIndex >= layout.maxRows) return;

      rowActions.forEach(action => {
        const actionGroup = trackRenderer.createSVGActionElement(
          action,
          viewport,
          rowIndex,
          layout,
          settings,
          defs,
          containerWidth
        );
        if (actionGroup) {
          svg.appendChild(actionGroup);
        }
      });
    });

    trackContent.appendChild(svg);
  }

  /**
   * Create individual SVG action element
   */
  static createSVGActionElement(trackRenderer, action, viewport, rowIndex, layout, settings, defs, containerWidth) {
    const span = viewport.end - viewport.start;
    const pixelsPerBase = containerWidth / span;
    const y = layout.topPadding + rowIndex * (layout.actionHeight + layout.rowSpacing);
    const elementWidth = Math.min(
      containerWidth,
      Math.max((action._displayEnd - action._displayStart) * pixelsPerBase, 8)
    );
    const x = Math.min((action._displayStart - viewport.start) * pixelsPerBase, containerWidth - elementWidth);
    const elementHeight = layout.actionHeight;

    // Create SVG group for the action
    const actionGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    actionGroup.setAttribute('class', `svg-action-element ${action.type.toLowerCase().replace('_', '-')}`);
    actionGroup.setAttribute('transform', `translate(${x}, ${y})`);

    // Get action color based on type and status
    const actionColor = trackRenderer.getActionColor(action);

    // Create gradient for action background
    const gradientId = `action-gradient-${action.id}`;
    trackRenderer.createSVGActionGradient(defs, gradientId, actionColor);

    // Create action layout with separate symbol and text areas
    if (elementWidth > 30) {
      // Calculate layout dimensions
      const symbolWidth = Math.min(elementHeight, 20); // Square symbol area
      const textWidth = elementWidth - symbolWidth - 2; // Remaining space for text with 2px gap

      // Create background rectangle
      const backgroundRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      backgroundRect.setAttribute('x', '0');
      backgroundRect.setAttribute('y', '0');
      backgroundRect.setAttribute('width', elementWidth);
      backgroundRect.setAttribute('height', elementHeight);
      backgroundRect.setAttribute('rx', '3');
      backgroundRect.setAttribute('ry', '3');
      backgroundRect.setAttribute('fill', `url(#${gradientId})`);
      backgroundRect.setAttribute('stroke', trackRenderer.getActionColor(action));
      backgroundRect.setAttribute('stroke-width', '1');
      backgroundRect.setAttribute('class', `action-${action.type.toLowerCase().replace('_', '-')}`);

      // Add status-based styling to background
      if (action.status === 'executing') {
        backgroundRect.setAttribute('stroke-width', '2');
        backgroundRect.setAttribute('stroke-dasharray', '3,3');
      } else if (action.status === 'completed') {
        backgroundRect.setAttribute('opacity', '0.7');
      } else if (action.status === 'failed') {
        backgroundRect.setAttribute('stroke', '#ef4444');
        backgroundRect.setAttribute('stroke-width', '2');
      }

      actionGroup.appendChild(backgroundRect);

      // Create symbol in left area
      if (symbolWidth >= 12) {
        const symbolGroup = trackRenderer.createActionSymbol(action.type, symbolWidth, elementHeight);
        if (symbolGroup) {
          actionGroup.appendChild(symbolGroup);
        }
      }

      // Create text in right area
      if (textWidth > 20) {
        const actionText = trackRenderer.createSVGActionText(
          action,
          textWidth,
          elementHeight,
          settings,
          symbolWidth + 2
        );
        if (actionText) {
          actionGroup.appendChild(actionText);
        }
      }
    } else {
      // For narrow elements, use the original single shape approach
      const actionShape = trackRenderer.createSVGActionShape(action, elementWidth, elementHeight, gradientId);
      actionGroup.appendChild(actionShape);
    }

    // Add interaction handlers
    trackRenderer.addSVGActionInteraction(actionGroup, action, rowIndex);

    return actionGroup;
  }

  /**
   * Create action gradients for different action types
   */
  static createActionGradients(trackRenderer, defs) {
    const gradients = [
      { id: 'copy-gradient', color: '#3b82f6' },
      { id: 'cut-gradient', color: '#ef4444' },
      { id: 'paste-gradient', color: '#10b981' },
      { id: 'delete-gradient', color: '#f59e0b' },
      { id: 'insert-gradient', color: '#8b5cf6' },
      { id: 'replace-gradient', color: '#06b6d4' },
      { id: 'default-gradient', color: '#6b7280' },
    ];

    gradients.forEach(({ id, color }) => {
      const gradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
      gradient.setAttribute('id', id);
      gradient.setAttribute('x1', '0%');
      gradient.setAttribute('y1', '0%');
      gradient.setAttribute('x2', '0%');
      gradient.setAttribute('y2', '100%');

      const stop1 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
      stop1.setAttribute('offset', '0%');
      stop1.setAttribute('stop-color', trackRenderer.lightenColor(color, 20));

      const stop2 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
      stop2.setAttribute('offset', '100%');
      stop2.setAttribute('stop-color', color);

      gradient.appendChild(stop1);
      gradient.appendChild(stop2);
      defs.appendChild(gradient);
    });
  }

  /**
   * Create gradient for specific action
   */
  static createSVGActionGradient(trackRenderer, defs, gradientId, baseColor) {
    const gradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
    gradient.setAttribute('id', gradientId);
    gradient.setAttribute('x1', '0%');
    gradient.setAttribute('y1', '0%');
    gradient.setAttribute('x2', '0%');
    gradient.setAttribute('y2', '100%');

    const stop1 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    stop1.setAttribute('offset', '0%');
    stop1.setAttribute('stop-color', trackRenderer.lightenColor(baseColor, 20));

    const stop2 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    stop2.setAttribute('offset', '100%');
    stop2.setAttribute('stop-color', baseColor);

    gradient.appendChild(stop1);
    gradient.appendChild(stop2);
    defs.appendChild(gradient);

    return gradient;
  }

  /**
   * Create action shape based on action type - now uses rectangles for all with symbols
   */
  static createSVGActionShape(trackRenderer, action, width, height, gradientId) {
    // Create container group for rectangle and symbol
    const shapeGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    shapeGroup.setAttribute('class', `action-shape-${action.type.toLowerCase().replace('_', '-')}`);

    // Create rectangle base for all action types
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('x', '0');
    rect.setAttribute('y', '0');
    rect.setAttribute('width', width);
    rect.setAttribute('height', height);
    rect.setAttribute('rx', '3'); // Rounded corners
    rect.setAttribute('ry', '3');
    rect.setAttribute('fill', `url(#${gradientId})`);
    rect.setAttribute('stroke', trackRenderer.getActionColor(action));
    rect.setAttribute('stroke-width', '1');
    rect.setAttribute('class', `action-${action.type.toLowerCase().replace('_', '-')}`);

    // Add status-based styling
    if (action.status === 'executing') {
      rect.setAttribute('stroke-width', '2');
      rect.setAttribute('stroke-dasharray', '3,3');
    } else if (action.status === 'completed') {
      rect.setAttribute('opacity', '0.7');
    } else if (action.status === 'failed') {
      rect.setAttribute('stroke', '#ef4444');
      rect.setAttribute('stroke-width', '2');
    }

    shapeGroup.appendChild(rect);

    // Add action type symbol if there's enough space
    if (width >= 16 && height >= 12) {
      const symbol = trackRenderer.createActionSymbol(action.type, width, height);
      if (symbol) {
        shapeGroup.appendChild(symbol);
      }
    }

    return shapeGroup;
  }

  /**
   * Create symbol for specific action type
   */
  static createActionSymbol(actionType, containerWidth, containerHeight) {
    const symbolGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    symbolGroup.setAttribute('class', 'action-symbol');

    // Calculate symbol size and position
    const symbolSize = Math.min(containerWidth * 0.6, containerHeight * 0.6, 12);
    const centerX = containerWidth / 2;
    const centerY = containerHeight / 2;

    let symbolPath;

    switch (actionType) {
      case 'copy_sequence': {
        // Duplicate/copy symbol - two overlapping rectangles
        const rect1 = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect1.setAttribute('x', centerX - symbolSize / 2 + 1);
        rect1.setAttribute('y', centerY - symbolSize / 2 + 1);
        rect1.setAttribute('width', symbolSize * 0.7);
        rect1.setAttribute('height', symbolSize * 0.7);
        rect1.setAttribute('fill', 'none');
        rect1.setAttribute('stroke', '#ffffff');
        rect1.setAttribute('stroke-width', '1.5');
        rect1.setAttribute('rx', '1');

        const rect2 = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect2.setAttribute('x', centerX - symbolSize / 2 - 1);
        rect2.setAttribute('y', centerY - symbolSize / 2 - 1);
        rect2.setAttribute('width', symbolSize * 0.7);
        rect2.setAttribute('height', symbolSize * 0.7);
        rect2.setAttribute('fill', 'none');
        rect2.setAttribute('stroke', '#ffffff');
        rect2.setAttribute('stroke-width', '1.5');
        rect2.setAttribute('rx', '1');

        symbolGroup.appendChild(rect2);
        symbolGroup.appendChild(rect1);
        break;
      }

      case 'cut_sequence': {
        // Vertical scissors symbol with heads pointing up
        const leftBlade = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        const leftBladePath = `
                    M ${centerX - symbolSize / 6} ${centerY - symbolSize / 3}
                    L ${centerX - symbolSize / 12} ${centerY - symbolSize / 6}
                    L ${centerX - symbolSize / 4} ${centerY - symbolSize / 4}
                `;
        leftBlade.setAttribute('d', leftBladePath);
        leftBlade.setAttribute('stroke', '#ffffff');
        leftBlade.setAttribute('stroke-width', '1.5');
        leftBlade.setAttribute('fill', 'none');
        leftBlade.setAttribute('stroke-linecap', 'round');
        leftBlade.setAttribute('stroke-linejoin', 'round');

        const rightBlade = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        const rightBladePath = `
                    M ${centerX + symbolSize / 6} ${centerY - symbolSize / 3}
                    L ${centerX + symbolSize / 12} ${centerY - symbolSize / 6}
                    L ${centerX + symbolSize / 4} ${centerY - symbolSize / 4}
                `;
        rightBlade.setAttribute('d', rightBladePath);
        rightBlade.setAttribute('stroke', '#ffffff');
        rightBlade.setAttribute('stroke-width', '1.5');
        rightBlade.setAttribute('fill', 'none');
        rightBlade.setAttribute('stroke-linecap', 'round');
        rightBlade.setAttribute('stroke-linejoin', 'round');

        // Vertical handles (finger grips)
        const leftHandle = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
        leftHandle.setAttribute('cx', centerX - symbolSize / 6);
        leftHandle.setAttribute('cy', centerY + symbolSize / 4);
        leftHandle.setAttribute('rx', '1.5');
        leftHandle.setAttribute('ry', '2.5');
        leftHandle.setAttribute('fill', 'none');
        leftHandle.setAttribute('stroke', '#ffffff');
        leftHandle.setAttribute('stroke-width', '1');

        const rightHandle = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
        rightHandle.setAttribute('cx', centerX + symbolSize / 6);
        rightHandle.setAttribute('cy', centerY + symbolSize / 4);
        rightHandle.setAttribute('rx', '1.5');
        rightHandle.setAttribute('ry', '2.5');
        rightHandle.setAttribute('fill', 'none');
        rightHandle.setAttribute('stroke', '#ffffff');
        rightHandle.setAttribute('stroke-width', '1');

        // Connecting arms from blades to handles
        const leftArm = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        leftArm.setAttribute('x1', centerX - symbolSize / 12);
        leftArm.setAttribute('y1', centerY - symbolSize / 6);
        leftArm.setAttribute('x2', centerX - symbolSize / 6);
        leftArm.setAttribute('y2', centerY + symbolSize / 6);
        leftArm.setAttribute('stroke', '#ffffff');
        leftArm.setAttribute('stroke-width', '1.5');
        leftArm.setAttribute('stroke-linecap', 'round');

        const rightArm = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        rightArm.setAttribute('x1', centerX + symbolSize / 12);
        rightArm.setAttribute('y1', centerY - symbolSize / 6);
        rightArm.setAttribute('x2', centerX + symbolSize / 6);
        rightArm.setAttribute('y2', centerY + symbolSize / 6);
        rightArm.setAttribute('stroke', '#ffffff');
        rightArm.setAttribute('stroke-width', '1.5');
        rightArm.setAttribute('stroke-linecap', 'round');

        // Central pivot point
        const pivot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        pivot.setAttribute('cx', centerX);
        pivot.setAttribute('cy', centerY);
        pivot.setAttribute('r', '1');
        pivot.setAttribute('fill', '#ffffff');

        symbolGroup.appendChild(leftBlade);
        symbolGroup.appendChild(rightBlade);
        symbolGroup.appendChild(leftArm);
        symbolGroup.appendChild(rightArm);
        symbolGroup.appendChild(leftHandle);
        symbolGroup.appendChild(rightHandle);
        symbolGroup.appendChild(pivot);
        break;
      }

      case 'paste_sequence': {
        // Clipboard symbol
        const clipboardBase = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        clipboardBase.setAttribute('x', centerX - symbolSize / 3);
        clipboardBase.setAttribute('y', centerY - symbolSize / 2);
        clipboardBase.setAttribute('width', symbolSize * 0.6);
        clipboardBase.setAttribute('height', symbolSize * 0.8);
        clipboardBase.setAttribute('fill', 'none');
        clipboardBase.setAttribute('stroke', '#ffffff');
        clipboardBase.setAttribute('stroke-width', '1.5');
        clipboardBase.setAttribute('rx', '1');

        const clipboardTop = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        clipboardTop.setAttribute('x', centerX - symbolSize / 6);
        clipboardTop.setAttribute('y', centerY - symbolSize / 2 - 1);
        clipboardTop.setAttribute('width', symbolSize * 0.3);
        clipboardTop.setAttribute('height', '3');
        clipboardTop.setAttribute('fill', '#ffffff');
        clipboardTop.setAttribute('rx', '1');

        symbolGroup.appendChild(clipboardBase);
        symbolGroup.appendChild(clipboardTop);
        break;
      }

      case 'delete_sequence': {
        // Enhanced trash/delete symbol with better proportions
        const trashBase = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        trashBase.setAttribute('x', centerX - symbolSize / 3);
        trashBase.setAttribute('y', centerY - symbolSize / 6);
        trashBase.setAttribute('width', symbolSize * 0.65);
        trashBase.setAttribute('height', symbolSize * 0.5);
        trashBase.setAttribute('fill', 'none');
        trashBase.setAttribute('stroke', '#ffffff');
        trashBase.setAttribute('stroke-width', '1.5');
        trashBase.setAttribute('rx', '1');

        // Lid of trash can
        const trashLid = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        trashLid.setAttribute('x1', centerX - symbolSize / 2.5);
        trashLid.setAttribute('y1', centerY - symbolSize / 6);
        trashLid.setAttribute('x2', centerX + symbolSize / 2.5);
        trashLid.setAttribute('y2', centerY - symbolSize / 6);
        trashLid.setAttribute('stroke', '#ffffff');
        trashLid.setAttribute('stroke-width', '2');
        trashLid.setAttribute('stroke-linecap', 'round');

        // Handle of trash can
        const trashHandle = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        trashHandle.setAttribute('x', centerX - symbolSize / 8);
        trashHandle.setAttribute('y', centerY - symbolSize / 3);
        trashHandle.setAttribute('width', symbolSize / 4);
        trashHandle.setAttribute('height', '2');
        trashHandle.setAttribute('fill', 'none');
        trashHandle.setAttribute('stroke', '#ffffff');
        trashHandle.setAttribute('stroke-width', '1.5');
        trashHandle.setAttribute('rx', '1');

        // Vertical lines inside trash can
        const line1 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line1.setAttribute('x1', centerX - symbolSize / 6);
        line1.setAttribute('y1', centerY - symbolSize / 12);
        line1.setAttribute('x2', centerX - symbolSize / 6);
        line1.setAttribute('y2', centerY + symbolSize / 6);
        line1.setAttribute('stroke', '#ffffff');
        line1.setAttribute('stroke-width', '1');
        line1.setAttribute('stroke-linecap', 'round');

        const line2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line2.setAttribute('x1', centerX);
        line2.setAttribute('y1', centerY - symbolSize / 12);
        line2.setAttribute('x2', centerX);
        line2.setAttribute('y2', centerY + symbolSize / 6);
        line2.setAttribute('stroke', '#ffffff');
        line2.setAttribute('stroke-width', '1');
        line2.setAttribute('stroke-linecap', 'round');

        const line3 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line3.setAttribute('x1', centerX + symbolSize / 6);
        line3.setAttribute('y1', centerY - symbolSize / 12);
        line3.setAttribute('x2', centerX + symbolSize / 6);
        line3.setAttribute('y2', centerY + symbolSize / 6);
        line3.setAttribute('stroke', '#ffffff');
        line3.setAttribute('stroke-width', '1');
        line3.setAttribute('stroke-linecap', 'round');

        symbolGroup.appendChild(trashBase);
        symbolGroup.appendChild(trashLid);
        symbolGroup.appendChild(trashHandle);
        symbolGroup.appendChild(line1);
        symbolGroup.appendChild(line2);
        symbolGroup.appendChild(line3);
        break;
      }

      case 'insert_sequence': {
        // Plus/insert symbol
        const plusH = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        plusH.setAttribute('x1', centerX - symbolSize / 3);
        plusH.setAttribute('y1', centerY);
        plusH.setAttribute('x2', centerX + symbolSize / 3);
        plusH.setAttribute('y2', centerY);
        plusH.setAttribute('stroke', '#ffffff');
        plusH.setAttribute('stroke-width', '2');
        plusH.setAttribute('stroke-linecap', 'round');

        const plusV = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        plusV.setAttribute('x1', centerX);
        plusV.setAttribute('y1', centerY - symbolSize / 3);
        plusV.setAttribute('x2', centerX);
        plusV.setAttribute('y2', centerY + symbolSize / 3);
        plusV.setAttribute('stroke', '#ffffff');
        plusV.setAttribute('stroke-width', '2');
        plusV.setAttribute('stroke-linecap', 'round');

        symbolGroup.appendChild(plusH);
        symbolGroup.appendChild(plusV);
        break;
      }

      case 'replace_sequence': {
        // Refresh/replace symbol
        symbolPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        const replacePath = `
                    M ${centerX - symbolSize / 3} ${centerY}
                    A ${symbolSize / 3} ${symbolSize / 3} 0 1 1 ${centerX + symbolSize / 3} ${centerY}
                    M ${centerX + symbolSize / 4} ${centerY - symbolSize / 6}
                    L ${centerX + symbolSize / 3} ${centerY}
                    L ${centerX + symbolSize / 4} ${centerY + symbolSize / 6}
                `;
        symbolPath.setAttribute('d', replacePath);
        symbolPath.setAttribute('stroke', '#ffffff');
        symbolPath.setAttribute('stroke-width', '1.5');
        symbolPath.setAttribute('fill', 'none');
        symbolPath.setAttribute('stroke-linecap', 'round');
        symbolGroup.appendChild(symbolPath);
        break;
      }

      default: {
        // Default: simple dot
        const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        circle.setAttribute('cx', centerX);
        circle.setAttribute('cy', centerY);
        circle.setAttribute('r', symbolSize / 4);
        circle.setAttribute('fill', '#ffffff');
        symbolGroup.appendChild(circle);
        break;
      }
    }

    return symbolGroup;
  }

  /**
   * Create action text label
   */
  static createSVGActionText(trackRenderer, action, width, height, settings, xOffset = 0) {
    const actionName = trackRenderer.getActionDisplayName(action);
    const baseFontSize = settings?.fontSize || 10;
    const fontSize = Math.max(8, Math.min(baseFontSize, height * 0.6));

    // Smart text truncation
    let displayText = actionName;
    const estimatedCharWidth = fontSize * 0.6;
    const maxChars = Math.floor(width / estimatedCharWidth);

    if (actionName.length > maxChars && maxChars > 3) {
      displayText = actionName.substring(0, maxChars - 3) + '...';
    }

    const textGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    textGroup.setAttribute('class', 'svg-action-text-protected');

    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');

    // Position text based on whether there's an offset (separate symbol area)
    if (xOffset > 0) {
      // Text area starts at xOffset, use left alignment with some padding
      text.setAttribute('x', xOffset + 4);
      text.setAttribute('text-anchor', 'start');
    } else {
      // Center text in the full width
      text.setAttribute('x', width / 2);
      text.setAttribute('text-anchor', 'middle');
    }

    text.setAttribute('y', height / 2);
    text.setAttribute('dominant-baseline', 'central');
    text.setAttribute('font-size', `${fontSize}px`);
    text.setAttribute('font-family', 'Arial, sans-serif');
    text.setAttribute('font-weight', '500');
    text.setAttribute('fill', '#ffffff');
    text.setAttribute('pointer-events', 'none');
    text.style.vectorEffect = 'non-scaling-stroke';
    text.textContent = displayText;

    textGroup.appendChild(text);
    return textGroup;
  }

  /**
   * Add interaction handlers to action elements
   */
  static addSVGActionInteraction(trackRenderer, actionGroup, action, rowIndex) {
    // Add data attributes for easier access
    actionGroup.setAttribute('data-action-id', action.id);
    actionGroup.setAttribute('data-action-type', action.type);
    actionGroup.setAttribute('data-action-status', action.status);

    // Create tooltip
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = trackRenderer.getActionTooltip(action);
    actionGroup.appendChild(title);

    // Add hover effects
    actionGroup.style.cursor = 'pointer';
    actionGroup.addEventListener('mouseenter', () => {
      actionGroup.style.opacity = '0.8';
    });
    actionGroup.addEventListener('mouseleave', () => {
      actionGroup.style.opacity = '1';
    });

    // Add click handler
    actionGroup.addEventListener('click', e => {
      e.stopPropagation();
      trackRenderer.showActionDetails(action);
    });
  }

  /**
   * Get action color based on type and status
   */
  static getActionColor(action) {
    const statusColors = {
      pending: '#6b7280',
      executing: '#3b82f6',
      completed: '#10b981',
      failed: '#ef4444',
    };

    const typeColors = {
      copy_sequence: '#3b82f6',
      cut_sequence: '#ef4444',
      paste_sequence: '#10b981',
      delete_sequence: '#f59e0b',
      insert_sequence: '#8b5cf6',
      replace_sequence: '#06b6d4',
    };

    // Use status color if status is not pending, otherwise use type color
    if (action.status !== 'pending') {
      return statusColors[action.status] || statusColors['pending'];
    }

    return typeColors[action.type] || typeColors['copy_sequence'];
  }

  /**
   * Get display name for action
   */
  static getActionDisplayName(action) {
    const typeNames = {
      copy_sequence: 'Copy',
      cut_sequence: 'Cut',
      paste_sequence: 'Paste',
      delete_sequence: 'Delete',
      insert_sequence: 'Insert',
      replace_sequence: 'Replace',
    };

    const baseName = typeNames[action.type] || action.type;
    // Prefix with execution order number if available
    if (action._actionOrder) {
      return `${action._actionOrder}. ${baseName}`;
    }
    return baseName;
  }

  /**
   * Get tooltip text for action
   */
  static getActionTooltip(trackRenderer, action) {
    const typeName = trackRenderer.getActionDisplayName(action);
    const statusText = action.status.charAt(0).toUpperCase() + action.status.slice(1);
    const orderText = action._actionOrder ? `Execution Order: #${action._actionOrder}\n` : '';

    return `${typeName} Action (${statusText})
${orderText}Target: ${action.target}
Details: ${action.details}
Created: ${new Date(action.timestamp).toLocaleString()}`;
  }

  /**
   * Show action details in modal
   */
  static showActionDetails(trackRenderer, action) {
    // Use existing action list modal or create a simple alert
    if (trackRenderer.genomeBrowser.actionManager && trackRenderer.genomeBrowser.actionManager.showActionList) {
      trackRenderer.genomeBrowser.actionManager.showActionList();
    } else {
      alert(trackRenderer.getActionTooltip(action));
    }
  }

  /**
   * Arrange actions in rows to prevent overlap
   */
  static arrangeActionsInRows(actions) {
    const rows = [];

    const sortedActions = [...actions].sort((a, b) => a._displayStart - b._displayStart);
    sortedActions.forEach(action => {
      let placed = false;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const canPlace = row.every(
          existingAction =>
            action._displayEnd < existingAction._displayStart || action._displayStart > existingAction._displayEnd
        );

        if (canPlace) {
          row.push(action);
          placed = true;
          break;
        }
      }

      // If not placed, create new row
      if (!placed) {
        rows.push([action]);
      }
    });

    return rows;
  }

  /**
   * Calculate action track layout
   */
  static calculateActionTrackLayout(actionRows, settings) {
    const actionHeight = settings?.actionHeight || 10;
    const rowSpacing = settings?.rowSpacing || 2;
    const topPadding = settings?.topPadding || 5;
    const bottomPadding = settings?.bottomPadding || 5;
    const rulerHeight = settings?.rulerHeight || 20;
    const maxRows = settings?.maxRows || 10;

    const visibleRows = Math.min(actionRows.length, maxRows);
    const contentHeight = visibleRows * actionHeight + (visibleRows - 1) * rowSpacing;
    const totalHeight = topPadding + contentHeight + bottomPadding + rulerHeight;

    return {
      actionHeight,
      rowSpacing,
      topPadding,
      bottomPadding,
      rulerHeight,
      maxRows,
      visibleRows,
      contentHeight,
      totalHeight,
    };
  }

  /**
   * Update actions track in real-time when actions change
   */
  static updateActionsTrack(trackRenderer) {
    const currentChromosome = trackRenderer.genomeBrowser.currentChromosome;
    if (!currentChromosome) {
      console.warn('No current chromosome, cannot update actions track');
      return;
    }

    // Find the existing actions track
    const existingActionsTrack = document.querySelector('.actions-track');
    if (!existingActionsTrack) {
      // Actions track not yet created - this is normal during initial load
      console.log('[TrackRenderer] Actions track not yet in DOM, will be created on next render');
      return;
    }

    // Create new actions track
    const newActionsTrack = trackRenderer.createActionsTrack(currentChromosome);

    // Replace the existing track with the new one
    existingActionsTrack.parentNode.replaceChild(newActionsTrack, existingActionsTrack);

    // Make the new track draggable and resizable
    trackRenderer.genomeBrowser.makeTrackDraggable(newActionsTrack, 'actions');
    trackRenderer.genomeBrowser.addTrackResizeHandle(newActionsTrack, 'actions');

    console.log('✅ Actions track updated successfully');
  }

  /**
   * Get action track settings
   */
  static getActionTrackSettings(trackRenderer) {
    return trackRenderer.getTrackSettings('actions');
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ActionsTrackRenderer;
} else {
  window.ActionsTrackRenderer = ActionsTrackRenderer;
}
