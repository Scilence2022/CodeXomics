'use strict';

(() => {
  const MIN_ZOOM = 0.1;
  const MAX_ZOOM = 8;
  const ZOOM_STEP = 1.25;

  const elements = {
    loadingState: document.getElementById('loadingState'),
    errorState: document.getElementById('errorState'),
    errorMessage: document.getElementById('errorMessage'),
    appShell: document.getElementById('appShell'),
    eyebrowLabel: document.getElementById('eyebrowLabel'),
    viewerTitle: document.getElementById('viewerTitle'),
    fileMetadata: document.getElementById('fileMetadata'),
    viewSwitcher: document.getElementById('viewSwitcher'),
    previewTabBtn: document.getElementById('previewTabBtn'),
    sourceTabBtn: document.getElementById('sourceTabBtn'),
    zoomControls: document.getElementById('zoomControls'),
    zoomOutBtn: document.getElementById('zoomOutBtn'),
    zoomInBtn: document.getElementById('zoomInBtn'),
    zoomDisplay: document.getElementById('zoomDisplay'),
    fitBtn: document.getElementById('fitBtn'),
    actualSizeBtn: document.getElementById('actualSizeBtn'),
    bgControls: document.getElementById('bgControls'),
    exportPngBtn: document.getElementById('exportPngBtn'),
    revealBtn: document.getElementById('revealBtn'),
    externalBtn: document.getElementById('externalBtn'),
    previewPane: document.getElementById('previewPane'),
    canvasStage: document.getElementById('canvasStage'),
    graphicImage: document.getElementById('graphicImage'),
    statusToast: document.getElementById('statusToast'),
    sourcePane: document.getElementById('sourcePane'),
    sourceStats: document.getElementById('sourceStats'),
    sourceWrapCheckbox: document.getElementById('sourceWrapCheckbox'),
    copySourceBtn: document.getElementById('copySourceBtn'),
    sourceCode: document.getElementById('sourceCode'),
  };

  const state = {
    mode: 'svg',
    filePath: '',
    fileName: '',
    svgText: '',
    zoom: 1,
    panX: 0,
    panY: 0,
    dragging: false,
    dragStartX: 0,
    dragStartY: 0,
    dragOriginX: 0,
    dragOriginY: 0,
    naturalWidth: 0,
    naturalHeight: 0,
    toastTimer: null,
  };

  function formatBytes(value) {
    const size = Number(value);
    if (!Number.isFinite(size) || size < 0) return 'Unknown size';
    if (size < 1024) return `${size} B`;
    const units = ['KB', 'MB', 'GB'];
    let amount = size / 1024;
    let unitIndex = 0;
    while (amount >= 1024 && unitIndex < units.length - 1) {
      amount /= 1024;
      unitIndex += 1;
    }
    return `${amount.toFixed(amount >= 10 ? 1 : 2)} ${units[unitIndex]}`;
  }

  function showToast(text) {
    elements.statusToast.textContent = text;
    elements.statusToast.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      elements.statusToast.hidden = true;
    }, 2400);
  }

  function showError(error) {
    elements.loadingState.hidden = true;
    elements.appShell.hidden = true;
    elements.errorState.hidden = false;
    elements.errorMessage.textContent = error instanceof Error ? error.message : String(error);
  }

  function addMeta(text) {
    const span = document.createElement('span');
    span.className = 'metadata-item';
    span.textContent = text;
    elements.fileMetadata.appendChild(span);
  }

  /**
   * Parse basic SVG attributes without executing scripts.
   */
  function inspectSvgMetadata(svgText) {
    const info = { viewBox: null, width: null, height: null, elements: 0 };
    if (!svgText) return info;
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(svgText, 'image/svg+xml');
      const root = doc.documentElement;
      if (root && root.nodeName.toLowerCase() === 'svg') {
        info.viewBox = root.getAttribute('viewBox');
        info.width = root.getAttribute('width');
        info.height = root.getAttribute('height');
        info.elements = root.querySelectorAll('*').length;
      }
    } catch {
      // Metadata extraction is best-effort
    }
    return info;
  }

  function applyTransform() {
    elements.canvasStage.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
    elements.zoomDisplay.textContent = `${Math.round(state.zoom * 100)}%`;
  }

  function setZoom(nextZoom) {
    state.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextZoom));
    applyTransform();
  }

  function fitToWindow() {
    const rect = elements.previewPane.getBoundingClientRect();
    const imgW = state.naturalWidth || elements.graphicImage.naturalWidth || 400;
    const imgH = state.naturalHeight || elements.graphicImage.naturalHeight || 300;
    const padding = 48;
    const availW = Math.max(100, rect.width - padding);
    const availH = Math.max(100, rect.height - padding);
    const scale = Math.min(availW / imgW, availH / imgH, 1);
    state.panX = 0;
    state.panY = 0;
    setZoom(scale > 0 && Number.isFinite(scale) ? scale : 1);
  }

  function resetActualSize() {
    state.panX = 0;
    state.panY = 0;
    setZoom(1);
  }

  function setActiveTab(tab) {
    const isSource = tab === 'source' && state.mode === 'svg';
    elements.previewPane.hidden = isSource;
    elements.sourcePane.hidden = !isSource;
    elements.previewTabBtn.classList.toggle('active', !isSource);
    elements.previewTabBtn.setAttribute('aria-selected', String(!isSource));
    elements.sourceTabBtn.classList.toggle('active', isSource);
    elements.sourceTabBtn.setAttribute('aria-selected', String(isSource));
    elements.zoomControls.hidden = isSource;
    elements.bgControls.hidden = isSource;
  }

  function setBackground(bg) {
    elements.previewPane.classList.remove('bg-checker', 'bg-light', 'bg-dark');
    elements.previewPane.classList.add(`bg-${bg}`);
    elements.bgControls.querySelectorAll('button[data-bg]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.bg === bg);
    });
  }

  // Workspace Chat can request only the visible part of the decoded image.
  // Draw synchronously so switching to Source cannot expose markup or paths.
  window.captureVisibleGraphic = () => {
    const { graphicImage: img, previewPane: pane } = elements;
    if (elements.appShell.hidden || pane.hidden || !img.complete || !img.naturalWidth) return null;
    const bounds = img.getBoundingClientRect();
    const viewport = pane.getBoundingClientRect();
    const x = Math.max(bounds.left, viewport.left);
    const y = Math.max(bounds.top, viewport.top);
    const width = Math.min(bounds.right, viewport.right) - x;
    const height = Math.min(bounds.bottom, viewport.bottom) - y;
    if (width < 1 || height < 1) return null;

    const scale = Math.min(window.devicePixelRatio || 1, 1920 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = getComputedStyle(pane).backgroundColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(canvas.width / width, canvas.height / height);
    ctx.drawImage(img, bounds.left - x, bounds.top - y, bounds.width, bounds.height);
    return {
      width: canvas.width,
      height: canvas.height,
      imageData: canvas.toDataURL('image/jpeg', 0.92).split(',')[1],
    };
  };

  async function exportAsPng() {
    const img = elements.graphicImage;
    const w = state.naturalWidth || img.naturalWidth || 800;
    const h = state.naturalHeight || img.naturalHeight || 600;
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      showToast('Canvas export unavailable');
      return;
    }
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, w, h);
    const pngDataUrl = canvas.toDataURL('image/png');
    const baseName = (state.fileName || 'graphic').replace(/\.svg$/i, '') + '.png';
    const result = await window.svgViewer.savePng(baseName, pngDataUrl);
    if (result?.success) {
      showToast(`Exported ${result.fileName || baseName}`);
    } else if (!result?.canceled) {
      showToast(result?.error || 'PNG export failed');
    }
  }

  function handleData(payload) {
    try {
      if (!payload || !payload.dataUrl) {
        throw new Error('No graphic content was provided.');
      }

      state.mode = payload.mode === 'image' ? 'image' : 'svg';
      state.filePath = payload.filePath || '';
      state.fileName = payload.fileName || payload.title || 'Graphic';
      state.svgText = payload.svgText || '';

      const isSvg = state.mode === 'svg';
      elements.eyebrowLabel.textContent = isSvg ? 'SVG Vector Graphic' : 'Project Image';
      elements.viewerTitle.textContent = state.fileName;
      document.title = `${state.fileName} — ${isSvg ? 'SVG Viewer' : 'Image Viewer'}`;

      elements.viewSwitcher.hidden = !isSvg;
      elements.exportPngBtn.hidden = !isSvg;
      elements.revealBtn.hidden = !state.filePath;
      elements.externalBtn.hidden = !state.filePath;

      elements.fileMetadata.replaceChildren();
      addMeta(payload.mimeType || (isSvg ? 'image/svg+xml' : 'image'));
      addMeta(formatBytes(payload.size));

      let svgMeta = null;
      if (isSvg && state.svgText) {
        svgMeta = inspectSvgMetadata(state.svgText);
        if (svgMeta.viewBox) addMeta(`viewBox: ${svgMeta.viewBox}`);
        if (svgMeta.elements > 0) addMeta(`${svgMeta.elements} elements`);

        elements.sourceCode.textContent = state.svgText;
        const lineCount = state.svgText.split('\n').length;
        elements.sourceStats.textContent = `${lineCount.toLocaleString()} lines · ${formatBytes(payload.size)}`;
      }

      elements.graphicImage.style.width = '';
      elements.graphicImage.style.height = '';
      if (isSvg && svgMeta?.viewBox) {
        const parts = svgMeta.viewBox
          .trim()
          .split(/[\s,]+/)
          .map(Number);
        if (parts.length === 4 && Number.isFinite(parts[2]) && Number.isFinite(parts[3]) && parts[2] > 0 && parts[3] > 0) {
          svgMeta.vbWidth = parts[2];
          svgMeta.vbHeight = parts[3];
        }
      }

      elements.graphicImage.onload = () => {
        const natW = elements.graphicImage.naturalWidth || 0;
        const natH = elements.graphicImage.naturalHeight || 0;
        state.naturalWidth = natW || svgMeta?.vbWidth || 800;
        state.naturalHeight = natH || svgMeta?.vbHeight || 600;
        if (isSvg && (natW === 0 || natH === 0)) {
          elements.graphicImage.style.width = `${state.naturalWidth}px`;
          elements.graphicImage.style.height = `${state.naturalHeight}px`;
        }
        if (state.naturalWidth > 0 && state.naturalHeight > 0) {
          addMeta(`${Math.round(state.naturalWidth)} × ${Math.round(state.naturalHeight)} px`);
        }
        elements.loadingState.hidden = true;
        elements.errorState.hidden = true;
        elements.appShell.hidden = false;
        requestAnimationFrame(() => fitToWindow());
      };

      elements.graphicImage.onerror = () => {
        showError(new Error(`Unable to render "${state.fileName}". The file may be malformed or unsupported.`));
      };

      elements.graphicImage.alt = state.fileName;
      elements.graphicImage.src = payload.dataUrl;
      setActiveTab('preview');
    } catch (error) {
      showError(error);
    }
  }

  // Event wiring
  elements.previewTabBtn.addEventListener('click', () => setActiveTab('preview'));
  elements.sourceTabBtn.addEventListener('click', () => setActiveTab('source'));
  elements.zoomInBtn.addEventListener('click', () => setZoom(state.zoom * ZOOM_STEP));
  elements.zoomOutBtn.addEventListener('click', () => setZoom(state.zoom / ZOOM_STEP));
  elements.fitBtn.addEventListener('click', () => fitToWindow());
  elements.actualSizeBtn.addEventListener('click', () => resetActualSize());

  elements.bgControls.addEventListener('click', event => {
    const btn = event.target.closest('button[data-bg]');
    if (btn) setBackground(btn.dataset.bg);
  });

  elements.exportPngBtn.addEventListener('click', () => {
    exportAsPng().catch(err => showToast(err.message || 'PNG export failed'));
  });

  elements.revealBtn.addEventListener('click', async () => {
    const res = await window.svgViewer.revealInFolder(state.filePath);
    if (res?.success === false) showToast(res.error || 'Could not reveal file');
  });

  elements.externalBtn.addEventListener('click', async () => {
    const res = await window.svgViewer.openExternal(state.filePath);
    if (res?.success === false) showToast(res.error || 'Could not open external app');
  });

  elements.sourceWrapCheckbox.addEventListener('change', () => {
    elements.sourceCode.classList.toggle('wrap', elements.sourceWrapCheckbox.checked);
  });

  elements.copySourceBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(state.svgText);
      showToast('SVG source copied');
    } catch {
      showToast('Copy failed');
    }
  });

  // Wheel zoom
  elements.previewPane.addEventListener(
    'wheel',
    event => {
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      setZoom(state.zoom * factor);
    },
    { passive: false }
  );

  // Drag to pan
  elements.previewPane.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    state.dragging = true;
    state.dragStartX = event.clientX;
    state.dragStartY = event.clientY;
    state.dragOriginX = state.panX;
    state.dragOriginY = state.panY;
    elements.previewPane.classList.add('dragging');
    elements.previewPane.setPointerCapture(event.pointerId);
  });

  elements.previewPane.addEventListener('pointermove', event => {
    if (!state.dragging) return;
    state.panX = state.dragOriginX + (event.clientX - state.dragStartX);
    state.panY = state.dragOriginY + (event.clientY - state.dragStartY);
    applyTransform();
  });

  const endDrag = event => {
    if (!state.dragging) return;
    state.dragging = false;
    elements.previewPane.classList.remove('dragging');
    try {
      elements.previewPane.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore if capture already released
    }
  };
  elements.previewPane.addEventListener('pointerup', endDrag);
  elements.previewPane.addEventListener('pointercancel', endDrag);

  // Keyboard shortcuts
  window.addEventListener('keydown', event => {
    if (elements.sourcePane.hidden === false) return;
    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      setZoom(state.zoom * ZOOM_STEP);
    } else if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      setZoom(state.zoom / ZOOM_STEP);
    } else if (event.key === '0' || event.key === '1') {
      event.preventDefault();
      resetActualSize();
    } else if (event.key === 'f' || event.key === 'F') {
      event.preventDefault();
      fitToWindow();
    }
  });

  try {
    if (!window.svgViewer || typeof window.svgViewer.onData !== 'function') {
      throw new Error('The secure SVG viewer bridge is unavailable.');
    }
    window.svgViewer.onData(handleData);
  } catch (error) {
    showError(error);
  }
})();
