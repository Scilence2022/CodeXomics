/**
 * ResizableModalManager - Handles resizable modal functionality
 */
class ResizableModalManager {
  constructor() {
    this.resizing = false;
    this.currentHandle = null;
    this.startX = 0;
    this.startY = 0;
    this.startWidth = 0;
    this.startHeight = 0;
    this.startLeft = 0;
    this.startTop = 0;
    this.constraints = null;
    this.viewportPadding = 16;

    this.initializeEventListeners();
    console.log('ResizableModalManager initialized');
  }

  initializeEventListeners() {
    // Handle mouse events for resizing
    document.addEventListener('mousedown', e => this.handleMouseDown(e));
    document.addEventListener('mousemove', e => this.handleMouseMove(e));
    document.addEventListener('mouseup', e => this.handleMouseUp(e));

    // Prevent text selection during resize
    document.addEventListener('selectstart', e => {
      if (this.resizing) {
        e.preventDefault();
      }
    });
  }

  /**
   * Make a modal resizable
   */
  makeResizable(modalSelector) {
    const modal = document.querySelector(modalSelector);
    if (!modal) {
      console.warn(`Modal not found: ${modalSelector}`);
      return;
    }

    const modalContent = modal.querySelector('.modal-content.resizable');
    if (!modalContent) {
      console.warn(`Modal content not found or not resizable: ${modalSelector}`);
      return;
    }

    // Remember the authored inline width so resetSize() can return to it.
    if (!modalContent.hasAttribute('data-initial-inline-width')) {
      modalContent.setAttribute('data-initial-inline-width', modalContent.style.width || '');
    }

    // Let the JS constraint logic be the single source of truth. The stylesheet's
    // cap is not cached here: getResizeConstraints() reads it for every drag, so a
    // cap in vw units follows the viewport instead of the size at registration.
    modalContent.style.setProperty('max-width', 'none', 'important');
    this.syncInitialWidth(modalContent);

    console.log(`Made modal resizable: ${modalSelector}`);
  }

  handleMouseDown(e) {
    const handle = e.target.closest('.resize-handle');
    if (!handle) return;

    e.preventDefault();
    this.startResize(handle, e);
  }

  startResize(handle, e) {
    this.resizing = true;
    this.currentHandle = handle;
    const modalContent = handle.closest('.modal-content');

    if (!modalContent) return;

    // Get current dimensions and position
    const rect = modalContent.getBoundingClientRect();
    this.startX = e.clientX;
    this.startY = e.clientY;
    this.startWidth = rect.width;
    this.startHeight = rect.height;
    this.startLeft = rect.left;
    this.startTop = rect.top;
    this.constraints = this.getResizeConstraints(modalContent);

    // Pin the element to its current visual position using fixed positioning.
    // This takes it out of flex-centered flow so one side can resize independently.
    // so resizing one side does not cause the other side to expand/shrink simultaneously.
    const currentPosition = window.getComputedStyle(modalContent).position;
    if (currentPosition !== 'fixed' && currentPosition !== 'absolute') {
      modalContent.style.position = 'fixed';
      modalContent.style.left = `${rect.left}px`;
      modalContent.style.top = `${rect.top}px`;
      modalContent.style.margin = '0';
    } else {
      // Even if already fixed/absolute, make sure left and top are explicitly set
      if (!modalContent.style.left) modalContent.style.left = `${rect.left}px`;
      if (!modalContent.style.top) modalContent.style.top = `${rect.top}px`;
    }

    // Add visual feedback
    modalContent.style.transition = 'none';
    document.body.style.cursor = handle.style.cursor;
    document.body.style.userSelect = 'none';
  }

  handleMouseMove(e) {
    if (!this.resizing || !this.currentHandle) return;

    e.preventDefault();

    const modalContent = this.currentHandle.closest('.modal-content');
    if (!modalContent) return;

    const deltaX = e.clientX - this.startX;
    const deltaY = e.clientY - this.startY;
    const handleClass = this.currentHandle.className;

    let newWidth = this.startWidth;
    let newHeight = this.startHeight;
    let newLeft = this.startLeft;
    let newTop = this.startTop;

    const constraints = this.constraints;
    const minWidth = constraints.minWidth;
    const minHeight = constraints.minHeight;
    const maxWidth = constraints.maxWidth;
    const maxHeight = constraints.maxHeight;

    const leftBoundary = this.viewportPadding;
    const topBoundary = this.viewportPadding;
    const rightBoundary = Math.max(leftBoundary, window.innerWidth - this.viewportPadding);
    const bottomBoundary = Math.max(topBoundary, window.innerHeight - this.viewportPadding);

    // Calculate new dimensions based on handle type
    if (
      handleClass.includes('resize-handle-e') ||
      handleClass.includes('resize-handle-ne') ||
      handleClass.includes('resize-handle-se')
    ) {
      newWidth = this.startWidth + deltaX;
      const maxWidthForEast = Math.max(minWidth, Math.min(maxWidth, rightBoundary - this.startLeft));
      newWidth = this.clamp(newWidth, minWidth, maxWidthForEast);
    }
    if (
      handleClass.includes('resize-handle-w') ||
      handleClass.includes('resize-handle-nw') ||
      handleClass.includes('resize-handle-sw')
    ) {
      newWidth = this.startWidth - deltaX;
      const fixedRight = this.startLeft + this.startWidth;
      const maxWidthForWest = Math.max(minWidth, Math.min(maxWidth, fixedRight - leftBoundary));
      newWidth = this.clamp(newWidth, minWidth, maxWidthForWest);

      newLeft = fixedRight - newWidth;
    }
    if (
      handleClass.includes('resize-handle-s') ||
      handleClass.includes('resize-handle-se') ||
      handleClass.includes('resize-handle-sw')
    ) {
      newHeight = this.startHeight + deltaY;
      const maxHeightForSouth = Math.max(minHeight, Math.min(maxHeight, bottomBoundary - this.startTop));
      newHeight = this.clamp(newHeight, minHeight, maxHeightForSouth);
    }
    if (
      handleClass.includes('resize-handle-n') ||
      handleClass.includes('resize-handle-ne') ||
      handleClass.includes('resize-handle-nw')
    ) {
      newHeight = this.startHeight - deltaY;
      const fixedBottom = this.startTop + this.startHeight;
      const maxHeightForNorth = Math.max(minHeight, Math.min(maxHeight, fixedBottom - topBoundary));
      newHeight = this.clamp(newHeight, minHeight, maxHeightForNorth);

      newTop = fixedBottom - newHeight;
    }

    // Apply new dimensions
    modalContent.style.width = `${newWidth}px`;
    modalContent.style.height = `${newHeight}px`;

    // Apply position changes for handles that affect position
    if (
      handleClass.includes('resize-handle-w') ||
      handleClass.includes('resize-handle-nw') ||
      handleClass.includes('resize-handle-sw')
    ) {
      modalContent.style.left = `${newLeft}px`;
    }
    if (
      handleClass.includes('resize-handle-n') ||
      handleClass.includes('resize-handle-ne') ||
      handleClass.includes('resize-handle-nw')
    ) {
      modalContent.style.top = `${newTop}px`;
    }
  }

  parsePositiveInteger(value, fallback) {
    const parsed = parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }

  parseCssDimension(value, fallback, axis = 'width', referenceElement = null) {
    if (typeof value !== 'string') return fallback;

    const trimmedValue = value.trim().toLowerCase();
    if (!trimmedValue || ['auto', 'none', 'initial', 'inherit', 'unset'].includes(trimmedValue)) {
      return fallback;
    }

    const numericValue = parseFloat(trimmedValue);
    if (!Number.isFinite(numericValue) || numericValue <= 0) {
      return fallback;
    }

    if (trimmedValue.endsWith('px')) {
      return numericValue;
    }

    if (trimmedValue.endsWith('vw')) {
      return (window.innerWidth * numericValue) / 100;
    }

    if (trimmedValue.endsWith('vh')) {
      return (window.innerHeight * numericValue) / 100;
    }

    if (trimmedValue.endsWith('vmin')) {
      return (Math.min(window.innerWidth, window.innerHeight) * numericValue) / 100;
    }

    if (trimmedValue.endsWith('vmax')) {
      return (Math.max(window.innerWidth, window.innerHeight) * numericValue) / 100;
    }

    if (trimmedValue.endsWith('%')) {
      const parentRect = referenceElement?.parentElement?.getBoundingClientRect();
      const parentSize = axis === 'height' ? parentRect?.height : parentRect?.width;
      const viewportSize = axis === 'height' ? window.innerHeight : window.innerWidth;
      const baseSize = parentSize && parentSize > 0 ? parentSize : viewportSize;
      return (baseSize * numericValue) / 100;
    }

    return Number.isFinite(numericValue) ? numericValue : fallback;
  }

  clamp(value, min, max) {
    return Math.max(min, Math.min(value, max));
  }

  syncInitialWidth(modalContent) {
    const constraints = this.getResizeConstraints(modalContent);
    const style = window.getComputedStyle(modalContent);
    const rectWidth = modalContent.getBoundingClientRect().width;
    const inlineWidth = this.parseCssDimension(modalContent.style.width, null, 'width', modalContent);
    const cssWidth = this.parseCssDimension(style.width, null, 'width', modalContent);
    const currentWidth = inlineWidth || (rectWidth > 0 ? rectWidth : cssWidth);
    const baseWidth = currentWidth && currentWidth > 100 ? currentWidth : constraints.minWidth;
    const nextWidth = this.clamp(baseWidth, constraints.minWidth, constraints.maxWidth);

    // Pin the width only when it must be clamped. Otherwise the stylesheet keeps
    // sizing the modal, so a width in vw units grows with the viewport.
    if (Math.round(currentWidth) !== Math.round(nextWidth)) {
      modalContent.style.width = `${Math.round(nextWidth)}px`;
    }
  }

  /**
   * The stylesheet's max-width, read with the inline `max-width: none` from
   * makeResizable() lifted, so a cap in vw units resolves against the current
   * viewport. Caching it at registration froze it at the startup window size.
   */
  readStylesheetMaxWidth(modalContent) {
    const inlineValue = modalContent.style.getPropertyValue('max-width');
    const inlinePriority = modalContent.style.getPropertyPriority('max-width');
    modalContent.style.removeProperty('max-width');
    const maxWidth = window.getComputedStyle(modalContent).maxWidth;
    modalContent.style.setProperty('max-width', inlineValue, inlinePriority);
    return maxWidth;
  }

  getResizeConstraints(modalContent) {
    const style = window.getComputedStyle(modalContent);

    const defaultMaxWidth = Math.max(window.innerWidth * 3, 2000);
    const defaultMaxHeight = Math.max(window.innerHeight * 2, 1200);
    const stylesheetMaxWidth = this.readStylesheetMaxWidth(modalContent);
    const cssMaxWidth =
      stylesheetMaxWidth && stylesheetMaxWidth !== 'none'
        ? this.parseCssDimension(stylesheetMaxWidth, defaultMaxWidth, 'width', modalContent)
        : defaultMaxWidth;
    const cssMaxHeight =
      style.maxHeight && style.maxHeight !== 'none'
        ? this.parseCssDimension(style.maxHeight, defaultMaxHeight, 'height', modalContent)
        : defaultMaxHeight;

    const configuredMinWidth = this.parsePositiveInteger(
      modalContent.getAttribute('data-min-width'),
      this.parseCssDimension(style.minWidth, 400, 'width', modalContent)
    );
    const configuredMinHeight = this.parsePositiveInteger(
      modalContent.getAttribute('data-min-height'),
      this.parseCssDimension(style.minHeight, 300, 'height', modalContent)
    );
    const configuredMaxWidth = this.parsePositiveInteger(modalContent.getAttribute('data-max-width'), cssMaxWidth);
    const configuredMaxHeight = this.parsePositiveInteger(modalContent.getAttribute('data-max-height'), cssMaxHeight);

    const viewportMaxWidth = Math.max(1, window.innerWidth - this.viewportPadding * 2);
    const viewportMaxHeight = Math.max(1, window.innerHeight - this.viewportPadding * 2);
    const maxWidth = Math.min(configuredMaxWidth, viewportMaxWidth);
    const maxHeight = Math.min(configuredMaxHeight, viewportMaxHeight);

    return {
      minWidth: Math.min(configuredMinWidth, maxWidth),
      minHeight: Math.min(configuredMinHeight, maxHeight),
      maxWidth,
      maxHeight,
    };
  }

  handleMouseUp(e) {
    if (!this.resizing) return;

    // Clean up
    if (this.currentHandle) {
      const modalContent = this.currentHandle.closest('.modal-content');
      if (modalContent) {
        modalContent.style.transition = '';
      }
    }

    document.body.style.cursor = '';
    document.body.style.userSelect = '';

    this.resizing = false;
    this.currentHandle = null;
    this.constraints = null;
  }

  /**
   * Reset modal size to default
   */
  resetSize(modalSelector) {
    const modal = document.querySelector(modalSelector);
    const modalContent = modal?.querySelector('.modal-content.resizable');

    if (!modalContent) return;

    // Clear inline dimensions and positioning so the authored defaults take effect.
    modalContent.style.width = modalContent.getAttribute('data-initial-inline-width') || '';
    modalContent.style.height = '';
    modalContent.style.left = '';
    modalContent.style.top = '';
    modalContent.style.position = '';
    modalContent.style.margin = '';

    // The modal must stay resizable after a reset. Clearing max-width here would let a
    // stylesheet cap (e.g. .modal-content.large) come back and pin the width.
    modalContent.style.setProperty('max-width', 'none', 'important');
    this.syncInitialWidth(modalContent);
  }
}

// Export for use in other modules
if (typeof window !== 'undefined') {
  window.ResizableModalManager = ResizableModalManager;
}
