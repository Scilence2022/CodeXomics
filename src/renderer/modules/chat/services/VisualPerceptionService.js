// @ts-check
/**
 * VisualPerceptionService — on-demand visual perception for CodeXomics AI agents.
 *
 * Captures rendered UI targets in memory (never writing to disk), applies
 * privacy redaction to sensitive credential inputs and chat history when
 * capturing broad scopes, downscales/compresses the image according to the
 * requested detail level, and pairs the visual input with compact structured
 * UI metadata.
 *
 * The raw base64 dataUrl is attached as the non-enumerable
 * `__codexomicsVisualObservation` property on the returned tool result so it
 * flows into ConversationTranscriptService / ProviderTranscript and the live
 * ChatBox preview card without ever leaking into JSON text or persisted history.
 */

const VISUAL_DETAIL_PROFILES = Object.freeze({
  low: Object.freeze({ maxDimension: 768, quality: 0.68, jpegQuality: 68 }),
  auto: Object.freeze({ maxDimension: 1280, quality: 0.78, jpegQuality: 78 }),
  high: Object.freeze({ maxDimension: 1920, quality: 0.88, jpegQuality: 88 }),
});

const MAX_OBSERVATION_IMAGE_BYTES = 1.5 * 1024 * 1024; // 1.5 MB ceiling after compression
const MIN_REGION_DIMENSION = 16;

const SENSITIVE_ELEMENT_SELECTORS = [
  'input[type="password"]',
  'input[id*="ApiKey" i]',
  'input[name*="apiKey" i]',
  'input[id*="token" i]',
  'input[name*="token" i]',
  'input[id*="secret" i]',
  'input[name*="secret" i]',
  '[data-sensitive="true"]',
].join(', ');

const ACTIVE_DIALOG_SELECTORS = [
  'dialog[open]',
  '.modal.show',
  '#settingsCenterModal.show',
  '.floating-tool-window.show',
].join(', ');

class VisualPerceptionService {
  constructor(app, chatManager) {
    this.app = app;
    this.chatManager = chatManager;
  }

  /**
   * Check whether the currently selected ChatBox model accepts image inputs.
   */
  isCurrentModelVisionCapable() {
    const llm = this.chatManager?.llmConfigManager;
    if (!llm || typeof llm.supportsVision !== 'function') {
      return false;
    }
    const selection = this.chatManager?.getChatboxModelSelection?.();
    if (!selection?.providerKey || !selection?.model) {
      return false;
    }
    return Boolean(llm.supportsVision(selection.providerKey, selection.model));
  }

  normalizeTarget(target) {
    const normalized = String(target || 'current_view')
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');

    const aliases = {
      current: 'current_view',
      view: 'current_view',
      viewer: 'current_view',
      visible_view: 'current_view',
      current_view: 'current_view',
      tracks: 'tracks',
      visible_tracks: 'tracks',
      genome_tracks: 'tracks',
      track: 'track',
      single_track: 'track',
      plasmid: 'plasmid_view',
      plasmid_map: 'plasmid_view',
      plasmid_view: 'plasmid_view',
      dialog: 'active_dialog',
      modal: 'active_dialog',
      active_modal: 'active_dialog',
      active_dialog: 'active_dialog',
      sidebar: 'sidebar',
      side_panel: 'sidebar',
      region: 'region',
      area: 'region',
      rect: 'region',
      full: 'full_application',
      app: 'full_application',
      application: 'full_application',
      window: 'full_application',
      full_app: 'full_application',
      full_application: 'full_application',
    };

    return aliases[normalized] || 'current_view';
  }

  normalizeDetail(detail) {
    const normalized = String(detail || 'auto')
      .trim()
      .toLowerCase();
    return Object.prototype.hasOwnProperty.call(VISUAL_DETAIL_PROFILES, normalized) ? normalized : 'auto';
  }

  /**
   * Collect compact structured UI state to pair with the visual observation so
   * the model never has to guess exact coordinates, view mode, or track names
   * from pixels alone.
   */
  collectUiContext(redactedSensitiveFields = 0) {
    const app = this.app || {};
    const plasmidActive = Boolean(app.plasmidView?.active);
    const activeView = plasmidActive ? 'plasmid' : 'genome';
    const chromosome = app.currentChromosome || null;
    const pos = app.currentPosition || null;
    const position =
      pos && Number.isFinite(pos.start) && Number.isFinite(pos.end)
        ? {
            start: Math.trunc(pos.start),
            end: Math.trunc(pos.end),
            length: Math.max(0, Math.trunc(pos.end) - Math.trunc(pos.start)),
          }
        : null;

    let visibleTracks = [];
    try {
      if (typeof app.screenshotManager?.getCapturableTrackElements === 'function') {
        visibleTracks = app.screenshotManager
          .getCapturableTrackElements()
          .map(entry => entry?.type)
          .filter(Boolean);
      } else if (app.trackRenderer?.trackSettings) {
        visibleTracks = Object.entries(app.trackRenderer.trackSettings)
          .filter(([, cfg]) => cfg && cfg.visible !== false)
          .map(([name]) => name);
      }
    } catch {
      visibleTracks = [];
    }

    const activeDialogEl = this.findActiveDialogElement();
    const activeModal = activeDialogEl
      ? {
          id: activeDialogEl.id || null,
          title:
            activeDialogEl.querySelector?.('h1, h2, h3, .modal-title, .dialog-title')?.textContent?.trim()?.slice(0, 120) ||
            null,
        }
      : null;

    const sidebarEl = this.findSidebarElement();
    const sidebarVisible = Boolean(
      sidebarEl &&
        !sidebarEl.classList?.contains('collapsed') &&
        this.isElementVisiblyRendered(sidebarEl)
    );

    let viewerLayout = null;
    try {
      const layout = this.chatManager?.getViewerLayout?.();
      if (layout && typeof layout === 'object') {
        viewerLayout = layout.activePreset || null;
      }
    } catch {
      viewerLayout = null;
    }

    const viewport =
      typeof window !== 'undefined'
        ? {
            width: window.innerWidth || 0,
            height: window.innerHeight || 0,
            devicePixelRatio: Number(window.devicePixelRatio) || 1,
          }
        : { width: 0, height: 0, devicePixelRatio: 1 };

    const uiContext = {
      activeView,
      chromosome,
      position,
      visibleTracks,
      activeModal,
      sidebarVisible,
      viewerLayout,
      viewport,
    };

    if (redactedSensitiveFields > 0) {
      uiContext.redactedSensitiveFields = redactedSensitiveFields;
    }

    return uiContext;
  }

  isElementVisiblyRendered(element) {
    if (!element) return false;
    if (element.hidden) return false;
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const style = window.getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
      }
    }
    if (typeof element.getBoundingClientRect === 'function') {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }
    return true;
  }

  findActiveDialogElement() {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') {
      return null;
    }
    const candidates = Array.from(document.querySelectorAll(ACTIVE_DIALOG_SELECTORS)).filter(el =>
      this.isElementVisiblyRendered(el)
    );
    if (candidates.length === 0) return null;
    // Prefer the highest z-index (or last in DOM order on tie) so nested dialogs win.
    let best = candidates[candidates.length - 1];
    let bestZ = -Infinity;
    for (const el of candidates) {
      const rawZ =
        typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
          ? parseInt(window.getComputedStyle(el).zIndex, 10)
          : NaN;
      const z = Number.isFinite(rawZ) ? rawZ : 0;
      if (z >= bestZ) {
        bestZ = z;
        best = el;
      }
    }
    return best;
  }

  findSidebarElement() {
    if (typeof document === 'undefined') return null;
    return (
      document.getElementById('sidebar') ||
      document.querySelector?.('aside.sidebar, .sidebar, #leftSidebar') ||
      null
    );
  }

  /**
   * Validate and clamp a CSS-pixel region rectangle to the current viewport.
   */
  resolveRegionRect(region) {
    if (!region || typeof region !== 'object') {
      throw new Error('region ({ x, y, width, height }) is required when target is "region"');
    }
    const rawX = Number(region.x);
    const rawY = Number(region.y);
    const rawW = Number(region.width);
    const rawH = Number(region.height);
    if (![rawX, rawY, rawW, rawH].every(Number.isFinite)) {
      throw new Error('region must provide numeric x, y, width, and height values in CSS pixels');
    }
    const vw = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : rawX + rawW;
    const vh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : rawY + rawH;
    const x = Math.max(0, Math.min(rawX, vw));
    const y = Math.max(0, Math.min(rawY, vh));
    const right = Math.max(0, Math.min(rawX + rawW, vw));
    const bottom = Math.max(0, Math.min(rawY + rawH, vh));
    const width = right - x;
    const height = bottom - y;
    if (width < MIN_REGION_DIMENSION || height < MIN_REGION_DIMENSION) {
      throw new Error(`Requested region is too small or outside the viewport (min ${MIN_REGION_DIMENSION}x${MIN_REGION_DIMENSION}px)`);
    }
    return { x, y, width, height };
  }

  /**
   * Temporarily blur/mask sensitive inputs (and ChatBox messages on broad
   * captures) while capturing pixels, always restoring original styles in a
   * finally block.
   */
  applyPrivacyRedaction(target, rootElement = null) {
    if (typeof document === 'undefined') {
      return { count: 0, restore: () => {} };
    }
    const shouldRedactBroadUi = ['full_application', 'active_dialog', 'region'].includes(target);
    if (!shouldRedactBroadUi) {
      return { count: 0, restore: () => {} };
    }

    const scope = rootElement && typeof rootElement.querySelectorAll === 'function' ? rootElement : document;
    const nodes = new Set();

    try {
      for (const el of scope.querySelectorAll(SENSITIVE_ELEMENT_SELECTORS)) {
        if (this.isElementVisiblyRendered(el)) nodes.add(el);
      }
      // On full-application captures, also redact the ChatBox message stream so
      // prior user conversation content is not echoed back as pixels.
      if (target === 'full_application') {
        const chatMessages = document.getElementById('chatMessages');
        if (chatMessages && this.isElementVisiblyRendered(chatMessages)) {
          nodes.add(chatMessages);
        }
      }
    } catch {
      // Ignore selector issues in minimal DOM mocks.
    }

    const saved = [];
    for (const node of nodes) {
      saved.push({
        node,
        filter: node.style.filter,
        userSelect: node.style.userSelect,
      });
      node.style.filter = 'blur(12px)';
      node.style.userSelect = 'none';
    }

    return {
      count: saved.length,
      restore: () => {
        for (const entry of saved) {
          entry.node.style.filter = entry.filter;
          entry.node.style.userSelect = entry.userSelect;
        }
      },
    };
  }

  /**
   * Downscale and compress a captured image in memory according to `detail`
   * so visual observations stay fast and token-efficient.
   */
  async compressObservationImage(base64Data, mimeType, detail, originalWidth = null, originalHeight = null) {
    const profile = VISUAL_DETAIL_PROFILES[detail] || VISUAL_DETAIL_PROFILES.auto;
    const cleanMime = mimeType || 'image/png';
    const rawDataUrl = `data:${cleanMime};base64,${base64Data}`;
    const rawBytes = Math.ceil((base64Data.length * 3) / 4);

    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      return {
        dataUrl: rawDataUrl,
        mimeType: cleanMime,
        width: originalWidth,
        height: originalHeight,
        originalWidth,
        originalHeight,
        sizeBytes: rawBytes,
      };
    }

    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode captured image for compression'));
        el.src = rawDataUrl;
      });

      const srcW = img.naturalWidth || img.width || originalWidth || 1;
      const srcH = img.naturalHeight || img.height || originalHeight || 1;
      const maxDim = Math.max(srcW, srcH);
      const scale = maxDim > profile.maxDimension ? profile.maxDimension / maxDim : 1;
      const dstW = Math.max(1, Math.round(srcW * scale));
      const dstH = Math.max(1, Math.round(srcH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = dstW;
      canvas.height = dstH;
      const ctx = canvas.getContext?.('2d');
      if (!ctx) {
        return {
          dataUrl: rawDataUrl,
          mimeType: cleanMime,
          width: srcW,
          height: srcH,
          originalWidth: srcW,
          originalHeight: srcH,
          sizeBytes: rawBytes,
        };
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, dstW, dstH);
      ctx.drawImage(img, 0, 0, dstW, dstH);

      let quality = profile.quality;
      let dataUrl = canvas.toDataURL('image/jpeg', quality);
      let b64 = dataUrl.split(',')[1] || '';
      let sizeBytes = Math.ceil((b64.length * 3) / 4);

      while (sizeBytes > MAX_OBSERVATION_IMAGE_BYTES && quality > 0.35) {
        quality = Math.max(0.35, Number((quality - 0.12).toFixed(2)));
        dataUrl = canvas.toDataURL('image/jpeg', quality);
        b64 = dataUrl.split(',')[1] || '';
        sizeBytes = Math.ceil((b64.length * 3) / 4);
      }

      return {
        dataUrl,
        mimeType: 'image/jpeg',
        width: dstW,
        height: dstH,
        originalWidth: srcW,
        originalHeight: srcH,
        sizeBytes,
      };
    } catch {
      return {
        dataUrl: rawDataUrl,
        mimeType: cleanMime,
        width: originalWidth,
        height: originalHeight,
        originalWidth,
        originalHeight,
        sizeBytes: rawBytes,
      };
    }
  }

  /**
   * Capture raw in-memory image bytes for the requested UI target.
   */
  async captureTargetPixels(target, parameters, detail) {
    const screenshotManager = this.app?.screenshotManager;
    if (!screenshotManager) {
      throw new Error('Screenshot manager not available');
    }

    const profile = VISUAL_DETAIL_PROFILES[detail] || VISUAL_DETAIL_PROFILES.auto;
    const baseOpts = {
      format: 'jpeg',
      quality: profile.jpegQuality,
      save: false,
      returnImageData: true,
      copyToClipboard: false,
      autoOpen: false,
      notify: false,
      aiInitiated: true,
      source: 'ai',
      maxImageBytes: 16 * 1024 * 1024,
    };

    if (target === 'current_view') {
      const captured = await screenshotManager.captureScreenshot({
        ...baseOpts,
        target: 'current_view',
        mode: 'visible',
      });
      if (!captured?.success || !captured.imageData) {
        throw new Error(captured?.error || 'Failed to capture current view');
      }
      return { captured, resolvedTarget: captured.target || 'current_view', redactedSensitiveFields: 0 };
    }

    if (target === 'tracks') {
      const captured = await screenshotManager.captureScreenshot({
        ...baseOpts,
        target: 'visible_tracks',
        mode: 'visible',
      });
      if (!captured?.success || !captured.imageData) {
        throw new Error(captured?.error || 'Failed to capture visible tracks');
      }
      return { captured, resolvedTarget: 'tracks', redactedSensitiveFields: 0 };
    }

    if (target === 'track') {
      const trackType = parameters.trackType || parameters.track_type;
      if (!trackType) {
        throw new Error('trackType is required when target is "track"');
      }
      const captured = await screenshotManager.captureScreenshot({
        ...baseOpts,
        target: 'track',
        trackType,
        mode: 'visible',
      });
      if (!captured?.success || !captured.imageData) {
        throw new Error(captured?.error || `Failed to capture track "${trackType}"`);
      }
      return { captured, resolvedTarget: `track:${trackType}`, redactedSensitiveFields: 0 };
    }

    if (target === 'plasmid_view') {
      const captured = await screenshotManager.captureScreenshot({
        ...baseOpts,
        target: 'plasmid_view',
        mode: 'visible',
      });
      if (!captured?.success || !captured.imageData) {
        throw new Error(captured?.error || 'Failed to capture plasmid view');
      }
      return { captured, resolvedTarget: 'plasmid_view', redactedSensitiveFields: 0 };
    }

    if (target === 'sidebar') {
      const sidebarEl = this.findSidebarElement();
      if (!sidebarEl || sidebarEl.classList?.contains('collapsed') || !this.isElementVisiblyRendered(sidebarEl)) {
        throw new Error('Sidebar is currently collapsed or hidden');
      }
      const rect = screenshotManager.getVisibleCaptureRect(sidebarEl);
      const captured = await screenshotManager.invokeCapture({ ...baseOpts, target: 'sidebar', mode: 'visible', rect });
      if (!captured?.imageData) {
        throw new Error(captured?.error || 'Failed to capture sidebar');
      }
      return { captured, resolvedTarget: 'sidebar', redactedSensitiveFields: 0 };
    }

    if (target === 'active_dialog') {
      const dialogEl = this.findActiveDialogElement();
      if (!dialogEl) {
        throw new Error('No modal or dialog is currently open');
      }
      const redaction = this.applyPrivacyRedaction('active_dialog', dialogEl);
      try {
        if (redaction.count > 0 && typeof screenshotManager.waitForPaint === 'function') {
          await screenshotManager.waitForPaint();
        }
        const rect = screenshotManager.getVisibleCaptureRect(dialogEl);
        const captured = await screenshotManager.invokeCapture({
          ...baseOpts,
          target: 'active_dialog',
          mode: 'visible',
          rect,
        });
        if (!captured?.imageData) {
          throw new Error(captured?.error || 'Failed to capture active dialog');
        }
        return {
          captured,
          resolvedTarget: dialogEl.id ? `active_dialog:${dialogEl.id}` : 'active_dialog',
          redactedSensitiveFields: redaction.count,
        };
      } finally {
        redaction.restore();
      }
    }

    if (target === 'region') {
      const rect = this.resolveRegionRect(parameters.region);
      const redaction = this.applyPrivacyRedaction('region');
      try {
        if (redaction.count > 0 && typeof screenshotManager.waitForPaint === 'function') {
          await screenshotManager.waitForPaint();
        }
        const captured = await screenshotManager.invokeCapture({
          ...baseOpts,
          target: 'region',
          mode: 'visible',
          rect,
        });
        if (!captured?.imageData) {
          throw new Error(captured?.error || 'Failed to capture region');
        }
        return { captured, resolvedTarget: 'region', redactedSensitiveFields: redaction.count };
      } finally {
        redaction.restore();
      }
    }

    // full_application
    const redaction = this.applyPrivacyRedaction('full_application');
    try {
      if (redaction.count > 0 && typeof screenshotManager.waitForPaint === 'function') {
        await screenshotManager.waitForPaint();
      }
      const captured = await screenshotManager.invokeCapture({
        ...baseOpts,
        target: 'full_application',
        mode: 'visible',
      });
      if (!captured?.imageData) {
        throw new Error(captured?.error || 'Failed to capture full application window');
      }
      return { captured, resolvedTarget: 'full_application', redactedSensitiveFields: redaction.count };
    } finally {
      redaction.restore();
    }
  }

  /**
   * Main entry point for the `observe_ui` AI tool.
   */
  async observeUi(parameters = {}) {
    const target = this.normalizeTarget(parameters.target);
    const detail = this.normalizeDetail(parameters.detail);
    const reason = typeof parameters.reason === 'string' ? parameters.reason.trim().slice(0, 240) : '';
    const capturedAt = new Date().toISOString();

    // If the active model cannot consume image inputs, skip pixel capture and
    // return structured UI context with an explicit explanation.
    if (!this.isCurrentModelVisionCapable()) {
      const selection = this.chatManager?.getChatboxModelSelection?.();
      const modelLabel = selection?.model ? `${selection.providerKey}/${selection.model}` : 'current model';
      const uiContext = this.collectUiContext(0);
      return {
        success: true,
        tool: 'observe_ui',
        target,
        detail,
        reason: reason || undefined,
        capturedAt,
        visionAttached: false,
        visionUnavailableReason: `Active model (${modelLabel}) does not advertise vision/image input support. Structured UI state is returned below; switch to a vision-capable model (e.g. Claude, Gemini, GPT-4o/4.1/5, Qwen-VL) for rendered pixel inspection.`,
        uiContext,
      };
    }

    const { captured, resolvedTarget, redactedSensitiveFields } = await this.captureTargetPixels(
      target,
      parameters,
      detail
    );

    const compressed = await this.compressObservationImage(
      captured.imageData,
      captured.mimeType || (captured.format === 'jpeg' ? 'image/jpeg' : 'image/png'),
      detail,
      captured.width || null,
      captured.height || null
    );

    const uiContext = this.collectUiContext(redactedSensitiveFields);
    const result = {
      success: true,
      tool: 'observe_ui',
      target,
      resolvedTarget,
      detail,
      reason: reason || undefined,
      capturedAt,
      visionAttached: true,
      image: {
        width: compressed.width,
        height: compressed.height,
        originalWidth: compressed.originalWidth,
        originalHeight: compressed.originalHeight,
        mimeType: compressed.mimeType,
        sizeBytes: compressed.sizeBytes,
        detail,
      },
      uiContext,
      note: 'Rendered UI image is attached in memory for visual inspection. Rely on structured tools for exact genomic coordinates, sequences, and quantitative values.',
    };

    // Non-enumerable payload: flows to ConversationTranscriptService and the
    // live ChatBox preview without ever serializing into JSON text or disk.
    Object.defineProperty(result, '__codexomicsVisualObservation', {
      value: {
        dataUrl: compressed.dataUrl,
        mimeType: compressed.mimeType,
        width: compressed.width,
        height: compressed.height,
        detail,
        target: resolvedTarget,
        reason,
        sizeBytes: compressed.sizeBytes,
      },
      enumerable: false,
      configurable: true,
      writable: true,
    });

    return result;
  }
}

if (typeof window !== 'undefined') {
  window.VisualPerceptionService = VisualPerceptionService;
}

if (typeof globalThis !== 'undefined') {
  globalThis.VisualPerceptionService = VisualPerceptionService;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = VisualPerceptionService;
}
