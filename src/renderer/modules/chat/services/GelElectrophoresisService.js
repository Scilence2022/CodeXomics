// @ts-check
/**
 * GelElectrophoresisService - Simulates agarose gel electrophoresis
 * Visualizes restriction fragment patterns from virtual_digest results.
 *
 * This tool is a pure visualization tool — it does NOT perform digestion.
 * Call virtual_digest first, then pass its fragmentDetails to this tool.
 *
 * Physics model:
 * Migration follows d = a - b * log10(MW), with coefficients based on gel
 * percentage. Voltage informs the run-time estimate. The supplied run time
 * is recorded with the simulation parameters.
 */
class GelElectrophoresisService {
  constructor(app, chatManager) {
    this.app = app;
    this.chatManager = chatManager;
    this._markerDb = null;
    this.gelWindows = new Map();
  }

  get markerDb() {
    if (!this._markerDb) {
      const DbClass = typeof window !== 'undefined' && window.DNAMarkerDatabase ? window.DNAMarkerDatabase : null;
      if (DbClass) {
        this._markerDb = new DbClass();
      }
    }
    return this._markerDb;
  }

  async simulateGelElectrophoresis({ gelWindowId, ...changes } = {}) {
    const existing = this.gelWindows.get(gelWindowId);
    if (gelWindowId !== undefined && !existing) return this._unknownWindow(gelWindowId);

    const {
      fragments,
      lanes,
      gelPercentage = 1.0,
      ladderType = '1kb',
      laneLabel = 'Digest',
      topology = 'linear',
      voltage = 100,
      runTime = 45,
      showLadder = true,
      bandColorScheme = 'ethidium_bromide',
    } = { ...existing?.parameters, ...changes };

    const hasLanes = Array.isArray(lanes) && lanes.length > 0;
    if (!hasLanes && (!fragments || !Array.isArray(fragments) || fragments.length === 0)) {
      return {
        success: false,
        error: 'No fragment data provided. Run virtual_digest first and pass its fragmentDetails to this tool.',
        hint: 'Example: simulate_gel_electrophoresis(fragments=<virtual_digest_result>.fragmentDetails)',
        requiredParam: 'fragments',
      };
    }

    const parseFragmentArray = (list, labelPrefix = '') => {
      const sizes = [];
      for (const [index, fragment] of list.entries()) {
        const size = typeof fragment === 'number' ? fragment : fragment?.length;
        if (!Number.isSafeInteger(size) || size <= 0 || typeof fragment === 'string' || Array.isArray(fragment)) {
          return {
            error: `${labelPrefix}Fragment ${index + 1} must have a positive integer size in bp.`,
          };
        }
        sizes.push(size);
      }
      return { sizes };
    };

    if (!Number.isFinite(gelPercentage) || gelPercentage < 0.5 || gelPercentage > 3) {
      return { success: false, error: 'Agarose percentage must be between 0.5 and 3.' };
    }

    const gelConfig = this._getGelConfig(gelPercentage);
    const ladderData = this._getLadderData(ladderType);
    const ladderBands = this._calculateBands(ladderData.sizes, gelConfig, { topology: 'linear', voltage, runTime });

    let primarySizes;
    let simulatedLanes = [];
    if (hasLanes) {
      for (const [laneIdx, lane] of lanes.entries()) {
        if (!lane || !Array.isArray(lane.fragments) || lane.fragments.length === 0) {
          return {
            success: false,
            error: `Lane ${laneIdx + 1} must include a non-empty fragments array.`,
            requiredParam: 'lanes',
          };
        }
        const parsed = parseFragmentArray(lane.fragments, `Lane ${laneIdx + 1} `);
        if (parsed.error) return { success: false, error: parsed.error, requiredParam: 'lanes' };
        const laneTopology = lane.topology || 'linear';
        const laneBands = this._calculateBands(parsed.sizes, gelConfig, {
          topology: laneTopology,
          voltage,
          runTime,
        });
        simulatedLanes.push({
          laneIndex: laneIdx + 1,
          label: lane.label || `Lane ${laneIdx + 1}`,
          topology: laneTopology,
          fragmentSizes: parsed.sizes.slice().sort((a, b) => b - a),
          bands: laneBands,
          diagnostics: this._analyzeLaneResolution(laneBands, gelConfig),
        });
      }
      primarySizes = simulatedLanes[0].fragmentSizes;
    } else {
      const parsed = parseFragmentArray(fragments);
      if (parsed.error) return { success: false, error: parsed.error, requiredParam: 'fragments' };
      primarySizes = parsed.sizes;
      const singleBands = this._calculateBands(primarySizes, gelConfig, { topology, voltage, runTime });
      simulatedLanes = [
        {
          laneIndex: 1,
          label: laneLabel,
          topology,
          fragmentSizes: primarySizes.slice().sort((a, b) => b - a),
          bands: singleBands,
          diagnostics: this._analyzeLaneResolution(singleBands, gelConfig),
        },
      ];
    }

    const bands = hasLanes
      ? simulatedLanes[0].bands
      : this._calculateBands(primarySizes, gelConfig, { topology, voltage, runTime });
    const diagnostics = {
      primaryLane: simulatedLanes[0].diagnostics,
      lanes: simulatedLanes.map(l => ({ label: l.label, ...l.diagnostics })),
      laneComparisons: this._compareLanes(simulatedLanes),
    };

    const result = {
      laneLabel: simulatedLanes[0].label,
      gelPercentage,
      ladderType: ladderData.id,
      ladderName: ladderData.name,
      topology,
      voltage,
      runTime,
      showLadder,
      bandColorScheme,
      gelConfig: {
        a: gelConfig.a,
        b: gelConfig.b,
        wellToBottomDistance: gelConfig.wellToBottom,
        effectiveRange: gelConfig.effectiveRange,
      },
      totalFragments: primarySizes.length,
      fragmentSizes: primarySizes.slice().sort((a, b) => b - a),
      bands,
      lanes: simulatedLanes,
      diagnostics,
      ladderBands: showLadder ? ladderBands : [],
      ladderSizes: showLadder ? ladderData.sizes : [],
      estimatedRunTime: this._estimateRunTime(primarySizes, gelPercentage, voltage),
    };

    const entry = existing || this._createResultWindow();
    if (!entry) return { ...result, gelWindow: 'unavailable' };

    const parameters = {
      fragments: primarySizes,
      lanes: hasLanes ? lanes : undefined,
      gelPercentage,
      ladderType: ladderData.id,
      laneLabel: simulatedLanes[0].label,
      topology,
      voltage,
      runTime,
      showLadder,
      bandColorScheme,
    };
    this._showGelVisualization(entry, result, ladderBands);
    entry.parameters = parameters;
    this.gelWindows.set(entry.gelWindowId, entry);

    result.gelWindowId = entry.gelWindowId;
    result.windowNumber = entry.windowNumber;
    result.gelWindow = 'open';
    result.message =
      `Gel Electrophoresis window #${entry.windowNumber} (${entry.gelWindowId}) is now open. ` +
      'Pass its gelWindowId to change or control this gel later.';

    return result;
  }

  _getGelConfig(percentage) {
    const configs = {
      0.5: { a: 32.33, b: 7.11, wellToBottom: 12, effectiveRange: [1000, 30000], diffusionFactor: 0.8 },
      0.7: { a: 32.8, b: 7.51, wellToBottom: 12, effectiveRange: [800, 20000], diffusionFactor: 0.9 },
      0.8: { a: 31.86, b: 7.51, wellToBottom: 12, effectiveRange: [600, 15000], diffusionFactor: 0.95 },
      1.0: { a: 30.54, b: 7.51, wellToBottom: 12, effectiveRange: [400, 10000], diffusionFactor: 1.0 },
      1.2: { a: 30.03, b: 7.68, wellToBottom: 12, effectiveRange: [300, 7000], diffusionFactor: 1.1 },
      1.5: { a: 28.28, b: 7.51, wellToBottom: 12, effectiveRange: [200, 5000], diffusionFactor: 1.2 },
      2.0: { a: 25.22, b: 7.11, wellToBottom: 12, effectiveRange: [100, 3000], diffusionFactor: 1.4 },
      2.5: { a: 22.12, b: 6.55, wellToBottom: 12, effectiveRange: [50, 2000], diffusionFactor: 1.6 },
      3.0: { a: 21.17, b: 6.89, wellToBottom: 12, effectiveRange: [30, 1000], diffusionFactor: 1.8 },
    };

    if (configs[percentage]) return configs[percentage];

    const concentrations = Object.keys(configs)
      .map(Number)
      .sort((a, b) => a - b);
    const upperIndex = concentrations.findIndex(value => value > percentage);
    const lo = concentrations[upperIndex - 1];
    const hi = concentrations[upperIndex];
    const t = (percentage - lo) / (hi - lo);
    const cLo = configs[lo];
    const cHi = configs[hi];
    return {
      a: cLo.a + t * (cHi.a - cLo.a),
      b: cLo.b + t * (cHi.b - cLo.b),
      wellToBottom: cLo.wellToBottom + t * (cHi.wellToBottom - cLo.wellToBottom),
      effectiveRange: [
        Math.round(cLo.effectiveRange[0] + t * (cHi.effectiveRange[0] - cLo.effectiveRange[0])),
        Math.round(cLo.effectiveRange[1] + t * (cHi.effectiveRange[1] - cLo.effectiveRange[1])),
      ],
      diffusionFactor: cLo.diffusionFactor + t * (cHi.diffusionFactor - cLo.diffusionFactor),
    };
  }

  _getLadderData(type) {
    if (this.markerDb) {
      const marker = this.markerDb.get(type);
      if (marker && marker.sizes) {
        return { id: marker.id, name: marker.name, sizes: marker.sizes.filter(s => s > 0) };
      }
    }

    const ladders = {
      '1kb': {
        name: '1 kb DNA Ladder',
        sizes: [10000, 8000, 6000, 5000, 4000, 3000, 2000, 1500, 1000, 700, 500, 400, 300, 200, 100],
      },
      '100bp': {
        name: '100 bp DNA Ladder',
        sizes: [2000, 1500, 1000, 900, 800, 700, 600, 500, 400, 300, 200, 100],
      },
      '2log': {
        name: '2-Log DNA Ladder',
        sizes: [10000, 8000, 6000, 5000, 4000, 3000, 2500, 2000, 1500, 1000, 750, 500, 250, 100],
      },
      lambda_hindiii: {
        name: 'Lambda HindIII Ladder',
        sizes: [23130, 9416, 6557, 4361, 2322, 2027, 564, 125],
      },
      lambda_ecori: {
        name: 'Lambda EcoRI Ladder',
        sizes: [21226, 7421, 5804, 5643, 4878, 3530],
      },
    };

    const id = Object.hasOwn(ladders, type) ? type : '1kb';
    return { id, ...ladders[id] };
  }

  listMarkers(params = {}) {
    if (!this.markerDb) {
      return { markers: [], total: 0, error: 'Marker database not available' };
    }

    const { query, brand, category } = params;
    let results = this.markerDb.getAll();

    if (query) {
      results = this.markerDb.search(query);
    }
    if (brand) {
      results = results.filter(m => m.brand === brand);
    }
    if (category) {
      results = results.filter(m => m.category === category);
    }

    return {
      markers: results.map(m => ({
        id: m.id,
        name: m.name,
        brand: m.brand,
        category: m.category,
        sizeRange: m.sizeRange,
        bandCount: m.sizes.length,
        recommendedGel: m.recommendedGel,
        description: m.description,
        tags: m.tags,
      })),
      brands: this.markerDb.getBrands(),
      total: results.length,
    };
  }

  getMarkerInfo(params) {
    if (!this.markerDb) {
      return { error: 'Marker database not available' };
    }

    const { markerId } = params;
    const marker = this.markerDb.get(markerId);
    if (!marker) {
      return { error: `Marker not found: ${markerId}. Use list_dna_markers to browse available markers.` };
    }

    return {
      id: marker.id,
      name: marker.name,
      brand: marker.brand,
      category: marker.category,
      sizeRange: marker.sizeRange,
      sizes: marker.sizes,
      recommendedGel: marker.recommendedGel,
      description: marker.description,
      tags: marker.tags,
    };
  }

  _calculateBands(sizes, gelConfig, options = {}) {
    const { a, b, wellToBottom, diffusionFactor } = gelConfig;
    const topology = options.topology || 'linear';
    // Supercoiled plasmids migrate faster (~0.7x apparent size); nicked/open-circular migrate slower (~1.3x).
    const conformationFactor = topology === 'supercoiled' ? 0.7 : topology === 'nicked' ? 1.3 : 1.0;
    const voltage = Number.isFinite(options.voltage) && options.voltage > 0 ? options.voltage : 100;
    const runTime = Number.isFinite(options.runTime) && options.runTime > 0 ? options.runTime : 45;
    // Standard reference run is 100V for 45 min (scale = 1.0, preserving exact baseline migration values).
    const runScale = Math.max(0.25, Math.min(2.5, (voltage * runTime) / (100 * 45)));

    return sizes.map((size, i) => {
      const apparentSize = Math.max(1, size * conformationFactor);
      const logMW = Math.log10(apparentSize);
      const migration = (a - b * logMW) * runScale;

      const clampedMigration = Math.max(0, Math.min(wellToBottom, migration));

      const isSmear = apparentSize > gelConfig.effectiveRange[1];
      const isInWell = clampedMigration <= 0.1;

      const normalizedIntensity = isSmear ? 0.3 : 1.0;

      const baseWidth = 0.15 + 0.05 * Math.log10(Math.max(1, size));
      const bandWidth = baseWidth * diffusionFactor;

      return {
        index: i,
        size,
        apparentSize: Math.round(apparentSize),
        topology,
        migrationDistance: clampedMigration,
        normalizedPosition: clampedMigration / wellToBottom,
        isSmear,
        isInWell,
        intensity: normalizedIntensity,
        bandWidth,
      };
    });
  }

  /** Assess whether distinct bands in a lane can be cleanly resolved on this gel. */
  _analyzeLaneResolution(bands, gelConfig) {
    const minSeparation = 0.03; // 3% of gel length between distinct non-identical bands
    const uniqueSorted = [...bands]
      .sort((x, y) => x.normalizedPosition - y.normalizedPosition)
      .filter((b, i, arr) => i === 0 || b.size !== arr[i - 1].size);
    const unresolvedPairs = [];
    for (let i = 0; i < uniqueSorted.length - 1; i++) {
      const sep = Math.abs(uniqueSorted[i + 1].normalizedPosition - uniqueSorted[i].normalizedPosition);
      if (sep < minSeparation) {
        unresolvedPairs.push({
          sizeA: uniqueSorted[i].size,
          sizeB: uniqueSorted[i + 1].size,
          normalizedSeparation: Number(sep.toFixed(4)),
        });
      }
    }
    const outOfRange = bands
      .filter(b => b.size < gelConfig.effectiveRange[0] || b.size > gelConfig.effectiveRange[1])
      .map(b => b.size);
    return {
      resolvable: unresolvedPairs.length === 0,
      inEffectiveRange: outOfRange.length === 0,
      unresolvedPairs,
      outOfRangeSizes: outOfRange,
    };
  }

  /** Compare pairs of lanes to verify whether diagnostic digests distinguish constructs. */
  _compareLanes(lanes) {
    const comparisons = [];
    const minDistinctShift = 0.04;
    for (let i = 0; i < lanes.length; i++) {
      for (let j = i + 1; j < lanes.length; j++) {
        const a = lanes[i];
        const b = lanes[j];
        const posA = a.bands.map(band => band.normalizedPosition);
        const posB = b.bands.map(band => band.normalizedPosition);
        let maxMinDiff = 0;
        for (const p of posA) {
          const nearest = Math.min(...posB.map(q => Math.abs(p - q)));
          if (nearest > maxMinDiff) maxMinDiff = nearest;
        }
        for (const q of posB) {
          const nearest = Math.min(...posA.map(p => Math.abs(p - q)));
          if (nearest > maxMinDiff) maxMinDiff = nearest;
        }
        const bandCountDiff = Math.abs(a.bands.length - b.bands.length);
        comparisons.push({
          laneA: a.label,
          laneB: b.label,
          distinguishable: bandCountDiff > 0 || maxMinDiff >= minDistinctShift,
          bandCountDifference: bandCountDiff,
          maxBandShift: Number(maxMinDiff.toFixed(4)),
        });
      }
    }
    return comparisons;
  }

  _estimateRunTime(fragmentSizes, gelPercentage, voltage) {
    const medianSize = fragmentSizes.slice().sort((a, b) => a - b)[Math.floor(fragmentSizes.length / 2)] || 1000;
    const sizeFactor = Math.max(0.5, Math.min(2.0, Math.log10(medianSize) / 3));
    const gelFactor = gelPercentage / 1.0;
    const voltageFactor = 100 / Math.max(50, voltage);

    return Math.round(30 * sizeFactor * gelFactor * voltageFactor);
  }

  _unknownWindow(gelWindowId) {
    return {
      success: false,
      error: `Gel window not found in this genome window: ${gelWindowId}`,
      hint: "Use toggle_gel_electrophoresis(action='list') to find valid window IDs.",
    };
  }

  listGelWindows(offset = 0, limit = 25) {
    const entries = [...this.gelWindows.values()].reverse();
    const windows = entries.slice(offset, offset + limit).map(({ gelWindowId, windowNumber, modal, parameters }) => ({
      gelWindowId,
      windowNumber,
      state: modal.classList.contains('show') ? 'open' : 'closed',
      laneLabel: String(parameters.laneLabel ?? '').slice(0, 120),
      gelPercentage: parameters.gelPercentage,
      voltage: parameters.voltage,
      runTime: parameters.runTime,
      ladderType: parameters.ladderType,
      showLadder: parameters.showLadder,
      bandColorScheme: parameters.bandColorScheme,
      totalFragments: parameters.fragments.length,
    }));
    return { windows, total: entries.length, nextOffset: offset + limit < entries.length ? offset + limit : null };
  }

  setGelWindowVisibility({ action, gelWindowId, offset = 0 } = {}) {
    if (action === 'list') {
      if (!Number.isSafeInteger(offset) || offset < 0) {
        return { success: false, error: 'The list offset must be a non-negative integer.' };
      }
      return { success: true, ...this.listGelWindows(offset) };
    }
    if (!['open', 'close', 'toggle'].includes(action)) {
      return { success: false, error: 'Expected open, close, toggle, or list.' };
    }

    const modal = this._getGelModal(gelWindowId);
    if (gelWindowId !== undefined && !modal) return this._unknownWindow(gelWindowId);
    const open = action === 'open' || (action === 'toggle' && !modal?.classList.contains('show'));
    if (open && !this.openGelWindow(gelWindowId)) {
      return { success: false, error: 'The requested window could not be opened.' };
    }
    if (!open && modal) this._hideGelModal(modal);
    return { success: true, new_state: open ? 'open' : 'closed', gelWindowId: modal?.dataset.gelWindowId };
  }

  _getGelModal(gelWindowId) {
    if (gelWindowId !== undefined) return this.gelWindows.get(gelWindowId)?.modal;
    return [...this.gelWindows.values()].at(-1)?.modal || this._emptyModal;
  }

  openGelWindow(gelWindowId) {
    let modal = this._getGelModal(gelWindowId);
    if (!modal && gelWindowId === undefined) {
      this._emptyModal = modal = this._createGelModal();
    }
    if (!modal) return false;

    this._openGelModal(modal);
    return true;
  }

  _createResultWindow() {
    const gelWindowId = `gel-${globalThis.crypto.randomUUID()}`;
    const windowNumber = this.gelWindows.size + 1;
    const modal = this._createGelModal(gelWindowId);
    if (!modal) return null;

    const identifier = modal.querySelector('.gel-window-identifier');
    identifier.textContent = `#${windowNumber}`;
    identifier.title = gelWindowId;
    identifier.hidden = false;
    modal.querySelector('.gel-window-empty').hidden = true;
    return { gelWindowId, windowNumber, modal };
  }

  _createGelModal(gelWindowId) {
    if (typeof document === 'undefined') return null;
    const template = document.getElementById('gelElectrophoresisTemplate');
    const modal = template?.content.firstElementChild.cloneNode(true);
    if (!modal) return null;

    if (gelWindowId) {
      modal.dataset.gelWindowId = gelWindowId;
      // Keep label and accessibility references local to the cloned window.
      for (const element of [modal, ...modal.querySelectorAll('[id]')]) {
        element.id += `-${gelWindowId}`;
      }
      for (const attr of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'for']) {
        for (const element of modal.querySelectorAll(`[${attr}]`)) {
          element.setAttribute(attr, `${element.getAttribute(attr)}-${gelWindowId}`);
        }
      }
      modal.setAttribute('aria-labelledby', `${modal.getAttribute('aria-labelledby')}-${gelWindowId}`);
    }
    document.body.append(modal);
    return modal;
  }

  _openGelModal(modal, entry = null) {
    this._setGelModalCollapsed(modal, false);
    modal.classList.add('show');
    this._ensureDraggableResizable(modal);
    const targetEntry = entry || (modal.dataset.gelWindowId ? this.gelWindows.get(modal.dataset.gelWindowId) : null);
    if (window.openWorkspacePanel?.(modal, 'gel')) {
      targetEntry?.renderer?.syncViewport?.();
      return;
    }
    window.modalDragManager?.raiseFloatingWindow(modal);
    this._fitGelWindow(modal);
    targetEntry?.renderer?.syncViewport?.();
  }

  _hideGelModal(modal) {
    window.closeWorkspacePanel?.(modal);
    modal.classList.remove('show', 'is-front');
  }

  _showGelVisualization(entry, result, ladderBands) {
    const { modal } = entry;
    const container = modal.querySelector('.gel-results-container');
    const fallback = modal.querySelector('.gel-results-fallback');
    if (window.GelRenderer) {
      container.hidden = false;
      fallback.hidden = true;
      entry.renderer ??= new window.GelRenderer(container, settings => Object.assign(entry.parameters, settings));
      entry.renderer.render(result, ladderBands);
    } else {
      container.hidden = true;
      fallback.hidden = false;
      fallback.textContent =
        `Gel viewer unavailable. ${result.totalFragments.toLocaleString()} fragments simulated. ` +
        `Sizes (bp): ${result.fragmentSizes.slice(0, 15).join(', ')}${result.totalFragments > 15 ? ', …' : ''}.`;
    }
    const isNew = !this.gelWindows.has(entry.gelWindowId);
    if (this._emptyModal) this._hideGelModal(this._emptyModal);
    this._openGelModal(modal, entry);

    // Offset newly opened windows so the preceding window's title stays reachable.
    if (modal.ownerDocument !== document) return;
    if (isNew && [...this.gelWindows.values()].some(({ modal: other }) => other.classList.contains('show'))) {
      const content = modal.querySelector('.modal-content');
      const { left, top } = content.getBoundingClientRect();
      const offset = (((entry.windowNumber - 2) % 4) + 1) * 24;
      content.style.position = 'fixed';
      content.style.left = `${left + offset}px`;
      content.style.top = `${top + offset}px`;
      this._fitGelWindow(modal);
    }
  }

  _ensureDraggableResizable(modal) {
    this._initializedModals ??= new WeakSet();
    if (this._initializedModals.has(modal)) return;
    this._initializedModals.add(modal);
    const selector = `#${modal.id}`;

    window.addEventListener('resize', () => this._fitGelWindow(modal));
    if (window.modalDragManager) {
      window.modalDragManager.makeDraggable(selector);
    }
    if (window.resizableModalManager) {
      window.resizableModalManager.makeResizable(selector);
      // Keep the CSS viewport cap when the application window shrinks after resizing the gel.
      modal.querySelector('.modal-content').style.removeProperty('max-width');
    }

    const resetBtn = modal.querySelector('.reset-position-btn');
    if (resetBtn) {
      resetBtn.addEventListener('click', e => {
        e.stopPropagation();
        window.modalDragManager?.resetPosition(selector);
      });
    }

    modal.querySelectorAll('.modal-close').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        this._hideGelModal(modal);
      });
    });

    modal.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        if (modal.ownerDocument?.body?.classList.contains('workspace-panel')) return;
        event.stopPropagation();
        this._hideGelModal(modal);
      }
    });

    const collapseBtn = modal.querySelector('.modal-collapse');
    if (collapseBtn) {
      collapseBtn.setAttribute('aria-expanded', 'true');
      collapseBtn.addEventListener('click', () => {
        const content = modal.querySelector('.modal-content');
        this._setGelModalCollapsed(modal, !content?.classList.contains('is-collapsed'));
        this._fitGelWindow(modal);
      });
    }
  }

  _fitGelWindow(modal) {
    if (!modal.classList.contains('show')) return;
    const content = modal.querySelector('.modal-content');
    if (content?.style.position !== 'fixed') return;

    const padding = 16;
    const maxLeft = window.innerWidth - content.offsetWidth - padding;
    const maxTop = window.innerHeight - content.offsetHeight - padding;
    const left = parseFloat(content.style.left) || 0;
    const top = parseFloat(content.style.top) || 0;
    content.style.left = `${Math.max(padding, Math.min(left, maxLeft))}px`;
    content.style.top = `${Math.max(padding, Math.min(top, maxTop))}px`;
  }

  _setGelModalCollapsed(modal, shouldCollapse) {
    const content = modal?.querySelector('.modal-content');
    const body = modal?.querySelector('.modal-body');
    const collapseBtn = modal?.querySelector('.modal-collapse');
    const icon = collapseBtn?.querySelector('i');

    if (!content || !body) return;

    if (shouldCollapse) {
      if (!content.classList.contains('is-collapsed')) {
        if (content.style.height) {
          content.setAttribute('data-expanded-height', content.style.height);
        } else {
          content.removeAttribute('data-expanded-height');
        }

        if (content.style.minHeight) {
          content.setAttribute('data-expanded-min-height', content.style.minHeight);
        } else {
          content.removeAttribute('data-expanded-min-height');
        }
      }

      body.hidden = true;
      content.classList.add('is-collapsed');
      collapseBtn?.setAttribute('aria-expanded', 'false');
      collapseBtn?.setAttribute('aria-label', 'Expand gel results');
      if (icon) {
        icon.className = 'fas fa-chevron-down';
      }
      return;
    }

    body.hidden = false;
    body.style.display = '';
    content.classList.remove('is-collapsed');

    if (content.hasAttribute('data-expanded-height')) {
      content.style.height = content.getAttribute('data-expanded-height') || '';
      content.removeAttribute('data-expanded-height');
    }

    if (content.hasAttribute('data-expanded-min-height')) {
      content.style.minHeight = content.getAttribute('data-expanded-min-height') || '';
      content.removeAttribute('data-expanded-min-height');
    }

    collapseBtn?.setAttribute('aria-expanded', 'true');
    collapseBtn?.setAttribute('aria-label', 'Collapse gel results');
    if (icon) {
      icon.className = 'fas fa-chevron-up';
    }
  }
}

if (typeof window !== 'undefined') {
  window.GelElectrophoresisService = GelElectrophoresisService;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = GelElectrophoresisService;
}
