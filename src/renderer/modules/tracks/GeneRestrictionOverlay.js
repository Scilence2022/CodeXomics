/* global PlasmidMapEngine, RestrictionEnzymeDatabase */

/**
 * Large-genome-aware restriction enzyme overlay, header menu, and custom
 * enzyme picker for the linear Gene Track view.
 */
class GeneRestrictionOverlay {
  static _sharedDb = null;
  static _activeMenu = null;
  static _outsideHandler = null;
  static _escapeHandler = null;
  static _isSyncing = false;

  static MENU_GROUPS = Object.freeze([
    [
      { id: 'all-commercial', label: 'All Commercial' },
      { id: 'nonredundant-commercial', label: 'Nonredundant Commercial' },
    ],
    [
      { id: 'unique-cutters', label: 'Unique in View' },
      { id: 'unique-dual', label: 'Unique & Dual in View' },
      { id: 'six-plus', label: '6+ Cutters' },
      { id: 'unique-six-plus', label: 'Unique 6+ in View' },
      { id: 'eight-plus', label: '8+ Rare Cutters' },
      { id: 'type-iis', label: 'Type IIS Enzymes' },
      { id: 'nicking', label: 'Nicking Endonucleases' },
    ],
    [{ action: 'choose', label: 'Choose Enzymes...' }],
    [{ action: 'settings', label: 'Restriction Settings...' }],
  ]);

  static getEngine() {
    if (typeof PlasmidMapEngine !== 'undefined') return PlasmidMapEngine;
    if (typeof window !== 'undefined' && window.PlasmidMapEngine) return window.PlasmidMapEngine;
    if (typeof require === 'function') return require('../PlasmidMapEngine');
    return null;
  }

  static getEnzymeDb() {
    if (GeneRestrictionOverlay._sharedDb) return GeneRestrictionOverlay._sharedDb;
    try {
      const DbClass =
        typeof RestrictionEnzymeDatabase !== 'undefined'
          ? RestrictionEnzymeDatabase
          : typeof window !== 'undefined' && window.RestrictionEnzymeDatabase
            ? window.RestrictionEnzymeDatabase
            : typeof require === 'function'
              ? require('../chat/services/RestrictionEnzymeDatabase')
              : null;
      if (DbClass) GeneRestrictionOverlay._sharedDb = new DbClass();
    } catch {
      GeneRestrictionOverlay._sharedDb = null;
    }
    return GeneRestrictionOverlay._sharedDb;
  }

  static t(text, values) {
    if (typeof window !== 'undefined' && window.i18nManager?.copy) {
      return window.i18nManager.copy(text, values);
    }
    if (!values) return text;
    return text.replace(/\{\{(\w+)\}\}/g, (_, k) => (values[k] !== undefined ? String(values[k]) : ''));
  }

  static formatBp(bp) {
    const n = Math.max(0, Math.round(Number(bp) || 0));
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)} Mb`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(n % 1000 === 0 ? 0 : 1)} kb`;
    return `${n} bp`;
  }

  static getStripHeight(settings) {
    if (!settings?.showRestrictionSites) return 0;
    return settings.restrictionShowLabels !== false ? 34 : 20;
  }

  static _supplierCodeToSetId(code) {
    if (code === 'N') return 'neb';
    if (code === 'B') return 'thermo-fisher';
    return `supplier:${code}`;
  }

  static _getPreferredSuppliers(trackRenderer) {
    const prefs = trackRenderer?.genomeBrowser?.configManager?.get?.('plasmidEnzymePrefs', null);
    if (Array.isArray(prefs?.preferredSuppliers) && prefs.preferredSuppliers.length > 0) {
      return prefs.preferredSuppliers;
    }
    return ['N', 'B'];
  }

  static _getMenuGroups(trackRenderer) {
    const engine = GeneRestrictionOverlay.getEngine();
    const db = GeneRestrictionOverlay.getEnzymeDb();
    const preferred = GeneRestrictionOverlay._getPreferredSuppliers(trackRenderer);
    const supplierItems = preferred.map(code => ({
      id: GeneRestrictionOverlay._supplierCodeToSetId(code),
      label: engine ? engine.getSupplierDisplayName(code, db) : code,
    }));
    return [[...GeneRestrictionOverlay.MENU_GROUPS[0], ...supplierItems], ...GeneRestrictionOverlay.MENU_GROUPS.slice(1)];
  }

  static getSetLabel(trackRenderer, setId) {
    if (setId === 'custom') return GeneRestrictionOverlay.t('Custom Enzymes');
    const match = GeneRestrictionOverlay._getMenuGroups(trackRenderer)
      .flat()
      .find(item => item.id === setId);
    if (match) return GeneRestrictionOverlay.t(match.label);
    if (typeof setId === 'string' && setId.startsWith('supplier:')) {
      const engine = GeneRestrictionOverlay.getEngine();
      return engine ? engine.getSupplierDisplayName(setId.slice('supplier:'.length), GeneRestrictionOverlay.getEnzymeDb()) : setId;
    }
    return GeneRestrictionOverlay.t('Unique 6+ in View');
  }

  /**
   * Renders the restriction enzyme strip at `topOffset` inside the Gene Track content.
   * Returns the rendered height in pixels (0 if disabled).
   */
  static renderRestrictionStrip(trackRenderer, trackContent, chromosome, viewport, settings, topOffset = 0) {
    const stripHeight = GeneRestrictionOverlay.getStripHeight(settings);
    if (!stripHeight) return 0;

    const engine = GeneRestrictionOverlay.getEngine();
    const db = GeneRestrictionOverlay.getEnzymeDb();
    if (!engine) return 0;

    const sequence = trackRenderer.genomeBrowser?.currentSequence?.[chromosome] || '';
    const preset = settings.restrictionEnzymeSet || 'unique-six-plus';
    const maxWindowBp = Number(settings.restrictionMaxWindowBp ?? 50000);
    const maxSites = Number(settings.restrictionMaxSites ?? 80);
    const minRecognitionLength = Number(settings.restrictionMinLength ?? 6);
    const hideDegenerate = Boolean(settings.restrictionHideDegenerate);
    const showLabels = settings.restrictionShowLabels !== false;
    const customEnzymes = Array.isArray(settings.restrictionCustomEnzymes) ? settings.restrictionCustomEnzymes : [];

    const result = engine.findLinearRestrictionSitesInWindow(sequence, viewport.start, viewport.end, {
      enzymeDb: db,
      preset,
      maxWindowBp,
      maxSites,
      minRecognitionLength,
      hideDegenerate,
      specificEnzymes: preset === 'custom' && customEnzymes.length > 0 ? customEnzymes : null,
    });

    const strip = document.createElement('div');
    strip.className = 'genes-restriction-sites-strip';
    strip.style.top = `${topOffset}px`;
    strip.style.height = `${stripHeight}px`;
    strip.dataset.enzymeSet = preset;

    if (result.skipped && result.reason === 'window-too-large') {
      strip.classList.add('is-window-guard');
      const msg = document.createElement('span');
      msg.className = 'genes-restriction-guard-text';
      msg.innerHTML = `<i class="fas fa-cut" aria-hidden="true"></i> ${GeneRestrictionOverlay.t(
        'Zoom in to ≤ {{max}} to view restriction sites (currently {{current}})',
        {
          max: GeneRestrictionOverlay.formatBp(result.maxWindowBp),
          current: GeneRestrictionOverlay.formatBp(result.windowLength),
        }
      )}`;

      const actions = document.createElement('span');
      actions.className = 'genes-restriction-guard-actions';

      const zoomBtn = document.createElement('button');
      zoomBtn.type = 'button';
      zoomBtn.className = 'genes-restriction-inline-btn';
      zoomBtn.textContent = GeneRestrictionOverlay.t('Zoom to {{max}}', {
        max: GeneRestrictionOverlay.formatBp(result.maxWindowBp),
      });
      zoomBtn.addEventListener('click', e => {
        e.stopPropagation();
        const center = Math.floor((viewport.start + viewport.end) / 2);
        const half = Math.floor(result.maxWindowBp / 2);
        const seqLen = sequence.length || viewport.end;
        const nextStart = Math.max(0, center - half);
        const nextEnd = Math.min(seqLen, nextStart + result.maxWindowBp);
        const browser = trackRenderer.genomeBrowser;
        if (browser?.navigationManager?.navigateToRegion) {
          browser.navigationManager.navigateToRegion(nextStart, nextEnd);
        } else if (browser) {
          browser.currentPosition = { start: nextStart, end: nextEnd };
          browser.refreshCurrentView?.();
        }
      });

      const prefsBtn = document.createElement('button');
      prefsBtn.type = 'button';
      prefsBtn.className = 'genes-restriction-inline-btn';
      prefsBtn.textContent = GeneRestrictionOverlay.t('Settings');
      prefsBtn.addEventListener('click', e => {
        e.stopPropagation();
        GeneRestrictionOverlay.openRestrictionSettings(trackRenderer);
      });

      actions.append(zoomBtn, prefsBtn);
      strip.append(msg, actions);
      trackContent.appendChild(strip);
      return stripHeight;
    }

    if (!result.sites.length) {
      strip.classList.add('is-empty');
      const emptyText = document.createElement('span');
      emptyText.className = 'genes-restriction-empty-text';
      emptyText.textContent = GeneRestrictionOverlay.t('No restriction sites in view ({{set}})', {
        set: GeneRestrictionOverlay.getSetLabel(trackRenderer, preset),
      });
      strip.append(emptyText);
      trackContent.appendChild(strip);
      return stripHeight;
    }

    const span = Math.max(1, viewport.end - viewport.start);
    const containerPx = Math.max(trackContent.clientWidth || 0, 800);
    const laneEndPct = [-Infinity, -Infinity];
    const frag = document.createDocumentFragment();

    for (const site of result.sites) {
      const pct = ((site.cutPos0 - viewport.start) / span) * 100;
      if (pct < -1 || pct > 101) continue;

      const marker = document.createElement('button');
      marker.type = 'button';
      marker.className = `genes-restriction-site${site.isUniqueInView ? ' is-unique' : ''}${site.nicking ? ' is-nick' : ''}`;
      marker.style.left = `${pct.toFixed(4)}%`;
      marker.dataset.enzyme = site.enzyme;
      marker.dataset.cutPos = String(site.cutPos);

      const overhangLabel = site.nicking
        ? GeneRestrictionOverlay.t('Nick')
        : site.overhangType === 'blunt'
          ? GeneRestrictionOverlay.t('Blunt')
          : site.overhangType === "5'_overhang"
            ? '5′ overhang'
            : '3′ overhang';
      const cutCountLabel =
        site.cutsInView === 1
          ? GeneRestrictionOverlay.t('1 cut in view')
          : GeneRestrictionOverlay.t('{{count}} cuts in view', { count: site.cutsInView });
      marker.title = `${site.enzyme} · ${site.pattern} · ${site.cutPos.toLocaleString()} bp (${site.strand}) · ${overhangLabel} · ${cutCountLabel}`;
      marker.setAttribute('aria-label', marker.title);

      const tick = document.createElement('span');
      tick.className = 'genes-restriction-tick';
      marker.append(tick);

      if (showLabels) {
        const estWidthPct = ((site.enzyme.length * 6.2 + 12) / containerPx) * 100;
        let lane = -1;
        for (let l = 0; l < laneEndPct.length; l++) {
          if (pct >= laneEndPct[l]) {
            lane = l;
            laneEndPct[l] = pct + estWidthPct;
            break;
          }
        }
        if (lane !== -1) {
          const label = document.createElement('span');
          label.className = `genes-restriction-label is-lane-${lane}`;
          label.textContent = site.enzyme;
          marker.append(label);
        }
      }

      marker.addEventListener('click', e => {
        e.stopPropagation();
        const browser = trackRenderer.genomeBrowser;
        if (typeof browser?.selectSequenceRegion === 'function') {
          browser.selectSequenceRegion(site.start, site.end, { source: 'gene-restriction-site' });
        } else if (browser?.sequenceUtils?.scrollToPosition) {
          browser.sequenceUtils.scrollToPosition(site.cutPos0, 'smooth');
        }
      });

      frag.append(marker);
    }

    strip.append(frag);

    if (result.capped) {
      const badge = document.createElement('button');
      badge.type = 'button';
      badge.className = 'genes-restriction-cap-badge';
      badge.textContent = GeneRestrictionOverlay.t('Showing {{shown}} / {{total}}', {
        shown: result.sites.length,
        total: result.totalSites,
      });
      badge.title = GeneRestrictionOverlay.t('Click to adjust restriction enzyme display limits');
      badge.addEventListener('click', e => {
        e.stopPropagation();
        GeneRestrictionOverlay.openRestrictionSettings(trackRenderer);
      });
      strip.append(badge);
    }

    trackContent.appendChild(strip);
    return stripHeight;
  }

  static closeHeaderMenu() {
    if (GeneRestrictionOverlay._activeMenu) {
      GeneRestrictionOverlay._activeMenu.remove();
      GeneRestrictionOverlay._activeMenu = null;
    }
    if (GeneRestrictionOverlay._outsideHandler) {
      document.removeEventListener('pointerdown', GeneRestrictionOverlay._outsideHandler, true);
      GeneRestrictionOverlay._outsideHandler = null;
    }
    if (GeneRestrictionOverlay._escapeHandler) {
      document.removeEventListener('keydown', GeneRestrictionOverlay._escapeHandler, true);
      GeneRestrictionOverlay._escapeHandler = null;
    }
  }

  /**
   * Synchronizes shared restriction enzyme settings (active enzyme set, custom enzymes,
   * preferred suppliers, min recognition length, hide degenerate, max window) across
   * Plasmid View, Gene Track, and Sequence Track without circular updates.
   */
  static syncSharedEnzymeConfig(context, patch = {}) {
    if (GeneRestrictionOverlay._isSyncing || !context || !patch) return;
    GeneRestrictionOverlay._isSyncing = true;
    try {
      const browser = context.genomeBrowser || context.browser || context;
      const trackRenderer = context.saveTrackSettings ? context : browser?.trackRenderer;
      const configManager = browser?.configManager;
      const plasmidView = browser?.plasmidView;
      const source = patch.source || 'unknown';

      const sharedSet = patch.enzymeSet;
      const sharedCustom = Array.isArray(patch.customEnzymes) ? [...patch.customEnzymes] : null;
      const sharedMinLen =
        Number.isFinite(Number(patch.minRecognitionLength)) && Number(patch.minRecognitionLength) >= 4
          ? Number(patch.minRecognitionLength)
          : null;
      const sharedHideDeg = typeof patch.hideDegenerate === 'boolean' ? patch.hideDegenerate : null;
      const sharedMaxWindow =
        Number.isFinite(Number(patch.maxWindowBp)) && Number(patch.maxWindowBp) > 0
          ? Number(patch.maxWindowBp)
          : null;
      const sharedSuppliers = Array.isArray(patch.preferredSuppliers) ? [...patch.preferredSuppliers] : null;

      // 1. Persist shared preferences in plasmidEnzymePrefs
      if (configManager?.get && configManager?.set) {
        const currentPrefs = configManager.get('plasmidEnzymePrefs', {}) || {};
        const nextPrefs = { ...currentPrefs };
        if (sharedSet) nextPrefs.activeSet = sharedSet;
        if (sharedCustom) nextPrefs.customEnzymes = sharedCustom;
        if (sharedMinLen !== null) nextPrefs.minRecognitionLength = sharedMinLen;
        if (sharedHideDeg !== null) nextPrefs.hideDegenerate = sharedHideDeg;
        if (sharedSuppliers) nextPrefs.preferredSuppliers = sharedSuppliers;
        if (source !== 'plasmid-prefs') {
          configManager.set('plasmidEnzymePrefs', nextPrefs);
        }
      }

      // 2. Sync Gene Track settings
      if (trackRenderer?.getTrackSettings && trackRenderer?.saveTrackSettings && source !== 'genes') {
        const genes = trackRenderer.getTrackSettings('genes') || {};
        const nextGenes = { ...genes };
        let changed = false;
        if (sharedSet && nextGenes.restrictionEnzymeSet !== sharedSet) {
          nextGenes.restrictionEnzymeSet = sharedSet;
          changed = true;
        }
        if (sharedCustom) {
          nextGenes.restrictionCustomEnzymes = sharedCustom;
          changed = true;
        }
        if (sharedMinLen !== null && nextGenes.restrictionMinLength !== sharedMinLen) {
          nextGenes.restrictionMinLength = sharedMinLen;
          changed = true;
        }
        if (sharedHideDeg !== null && nextGenes.restrictionHideDegenerate !== sharedHideDeg) {
          nextGenes.restrictionHideDegenerate = sharedHideDeg;
          changed = true;
        }
        if (sharedMaxWindow !== null && nextGenes.restrictionMaxWindowBp !== sharedMaxWindow) {
          nextGenes.restrictionMaxWindowBp = sharedMaxWindow;
          changed = true;
        }
        if (changed) {
          trackRenderer.saveTrackSettings('genes', nextGenes);
          if (nextGenes.showRestrictionSites) {
            trackRenderer.applySettingsToTrack('genes', nextGenes);
          }
        }
      }

      // 3. Sync Sequence Track settings
      if (trackRenderer?.getTrackSettings && trackRenderer?.saveTrackSettings && source !== 'sequence') {
        const seq = trackRenderer.getTrackSettings('sequence') || {};
        const nextSeq = { ...seq };
        let changed = false;
        if (sharedSet && nextSeq.restrictionEnzymeSet !== sharedSet) {
          nextSeq.restrictionEnzymeSet = sharedSet;
          changed = true;
        }
        if (sharedCustom) {
          nextSeq.restrictionCustomEnzymes = sharedCustom;
          changed = true;
        }
        if (sharedMinLen !== null && nextSeq.restrictionMinLength !== sharedMinLen) {
          nextSeq.restrictionMinLength = sharedMinLen;
          changed = true;
        }
        if (sharedHideDeg !== null && nextSeq.restrictionHideDegenerate !== sharedHideDeg) {
          nextSeq.restrictionHideDegenerate = sharedHideDeg;
          changed = true;
        }
        if (sharedMaxWindow !== null && nextSeq.restrictionMaxWindowBp !== sharedMaxWindow) {
          nextSeq.restrictionMaxWindowBp = sharedMaxWindow;
          changed = true;
        }
        if (changed) {
          trackRenderer.saveTrackSettings('sequence', nextSeq);
          if (nextSeq.showRestrictionSites) {
            GeneRestrictionOverlay._refreshSequenceTrack(browser, nextSeq);
          } else {
            browser?.sequenceUtils?.syncSequenceHeaderToggleButtons?.(nextSeq);
          }
        }
      }

      // 4. Sync Plasmid View state (if loaded & not the originator)
      if (plasmidView && source !== 'plasmid' && source !== 'plasmid-prefs') {
        if (sharedCustom) {
          plasmidView.customEnzymeNames = new Set(sharedCustom);
        }
        if (sharedMinLen !== null || sharedHideDeg !== null || sharedSuppliers) {
          plasmidView.applyEnzymePreferences?.(
            {
              ...plasmidView.enzymePrefs,
              ...(sharedMinLen !== null ? { minRecognitionLength: sharedMinLen } : {}),
              ...(sharedHideDeg !== null ? { hideDegenerate: sharedHideDeg } : {}),
              ...(sharedSuppliers ? { preferredSuppliers: sharedSuppliers } : {}),
            },
            { save: false, applyDefaultSet: false }
          );
        }
        if (sharedSet && sharedSet !== 'eight-plus') {
          plasmidView.setEnzymeSet?.(sharedSet, { reveal: false, markUserSelection: false, skipSharedSync: true });
        }
      }
    } finally {
      GeneRestrictionOverlay._isSyncing = false;
    }
  }

  static _refreshSequenceTrack(browser, settings) {
    const seqUtils = browser?.sequenceUtils;
    seqUtils?.syncSequenceHeaderToggleButtons?.(settings);
    seqUtils?.clearRenderCache?.();
    if (browser?.refreshSequenceTrack) {
      browser.refreshSequenceTrack();
      return;
    }
    const chromosome = browser?.currentChromosome;
    const sequence = chromosome && browser?.currentSequence?.[chromosome];
    if (chromosome && typeof sequence === 'string') {
      if (seqUtils?.displayEnhancedSequence) {
        seqUtils.displayEnhancedSequence(chromosome, sequence);
      } else if (seqUtils?.displayDetailedSequence) {
        const range = seqUtils.getSequenceViewRange?.(chromosome) || browser?.currentPosition || {};
        const start = Number.isFinite(range.start) ? range.start : 0;
        const end = Number.isFinite(range.end) ? range.end : sequence.length;
        seqUtils.displayDetailedSequence(chromosome, sequence, start, end);
      }
    }
  }

  static openHeaderMenu(trackRenderer, anchorEl, { targetTrack = 'genes' } = {}) {
    const existing = GeneRestrictionOverlay._activeMenu;
    const wasSameAnchor = existing && existing._anchorEl === anchorEl;
    GeneRestrictionOverlay.closeHeaderMenu();
    if (wasSameAnchor) return;

    const settings = trackRenderer.getTrackSettings(targetTrack) || {};
    const activeSet = settings.restrictionEnzymeSet || 'unique-six-plus';
    const customEnzymes = Array.isArray(settings.restrictionCustomEnzymes) ? settings.restrictionCustomEnzymes : [];
    const viewport = trackRenderer.getCurrentViewport();
    const chromosome = trackRenderer.genomeBrowser?.currentChromosome;
    const sequence = trackRenderer.genomeBrowser?.currentSequence?.[chromosome] || '';
    const engine = GeneRestrictionOverlay.getEngine();
    const db = GeneRestrictionOverlay.getEnzymeDb();

    const counts = engine
      ? engine.computeLinearWindowMenuCounts(sequence, viewport.start, viewport.end, db, {
          maxWindowBp: Number(settings.restrictionMaxWindowBp ?? 50000),
          minRecognitionLength: Number(settings.restrictionMinLength ?? 4),
          hideDegenerate: Boolean(settings.restrictionHideDegenerate),
        })
      : {};

    const menu = document.createElement('div');
    menu.className = 'genes-restriction-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', GeneRestrictionOverlay.t('Restriction enzyme sets'));
    menu.dataset.targetTrack = targetTrack;
    menu._anchorEl = anchorEl;

    const groups = GeneRestrictionOverlay._getMenuGroups(trackRenderer);
    groups.forEach((group, groupIdx) => {
      if (groupIdx > 0) {
        const sep = document.createElement('div');
        sep.className = 'plasmid-enzyme-menu-separator';
        sep.setAttribute('role', 'separator');
        menu.append(sep);
      }

      for (const item of group) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'plasmid-enzyme-menu-item';
        const isRadio = Boolean(item.id) || (item.action === 'choose' && activeSet === 'custom');
        const isChecked = item.id ? activeSet === item.id : item.action === 'choose' && activeSet === 'custom';
        btn.setAttribute('role', isRadio ? 'menuitemradio' : 'menuitem');
        if (isRadio) btn.setAttribute('aria-checked', String(isChecked));
        if (item.id) btn.dataset.enzymeSet = item.id;
        if (item.action) btn.dataset.enzymeAction = item.action;

        const check = document.createElement('span');
        check.className = 'plasmid-enzyme-menu-check';
        check.setAttribute('aria-hidden', 'true');
        check.textContent = isChecked ? '✓' : '';

        const labelWrap = document.createElement('span');
        labelWrap.className = 'plasmid-enzyme-menu-label';
        const labelText = document.createElement('span');
        labelText.textContent = GeneRestrictionOverlay.t(item.label);
        labelWrap.append(labelText);

        let countVal = null;
        if (item.id && Object.hasOwn(counts, item.id)) {
          countVal = counts[item.id];
        } else if (item.action === 'choose' && activeSet === 'custom' && customEnzymes.length > 0) {
          countVal = customEnzymes.length;
        }
        if (countVal !== null && countVal !== undefined) {
          const countEl = document.createElement('span');
          countEl.className = 'plasmid-enzyme-menu-count';
          countEl.textContent = `(${countVal})`;
          labelWrap.append(countEl);
        }

        btn.append(check, labelWrap);
        btn.addEventListener('click', e => {
          e.stopPropagation();
          GeneRestrictionOverlay.closeHeaderMenu();
          if (item.id) {
            GeneRestrictionOverlay.applySettingsPatch(
              trackRenderer,
              {
                showRestrictionSites: true,
                restrictionEnzymeSet: item.id,
              },
              { targetTrack }
            );
          } else if (item.action === 'choose') {
            GeneRestrictionOverlay.openChooseEnzymesDialog(trackRenderer, { targetTrack });
          } else if (item.action === 'settings') {
            GeneRestrictionOverlay.openRestrictionSettings(trackRenderer, { targetTrack });
          }
        });
        menu.append(btn);
      }
    });

    document.body.append(menu);
    const rect = anchorEl.getBoundingClientRect();
    const menuWidth = Math.max(menu.offsetWidth || 0, 260);
    const menuHeight = Math.min(menu.offsetHeight || 360, 420);
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    const preferUp = rect.bottom + menuHeight + 8 > window.innerHeight && rect.top - menuHeight - 8 > 0;
    const top = preferUp ? rect.top - menuHeight - 4 : Math.min(rect.bottom + 4, window.innerHeight - menuHeight - 8);
    menu.style.left = `${left}px`;
    menu.style.top = `${Math.max(8, top)}px`;

    GeneRestrictionOverlay._activeMenu = menu;
    GeneRestrictionOverlay._outsideHandler = event => {
      if (!menu.contains(event.target) && !anchorEl.contains(event.target)) {
        GeneRestrictionOverlay.closeHeaderMenu();
      }
    };
    GeneRestrictionOverlay._escapeHandler = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        GeneRestrictionOverlay.closeHeaderMenu();
        anchorEl.focus?.();
      }
    };
    document.addEventListener('pointerdown', GeneRestrictionOverlay._outsideHandler, true);
    document.addEventListener('keydown', GeneRestrictionOverlay._escapeHandler, true);
  }

  static applySettingsPatch(trackRenderer, patch, { targetTrack = 'genes' } = {}) {
    const current = trackRenderer.getTrackSettings(targetTrack) || {};
    const next = { ...current, ...patch };
    trackRenderer.saveTrackSettings(targetTrack, next);
    if (targetTrack === 'sequence') {
      const browser = trackRenderer.genomeBrowser;
      GeneRestrictionOverlay._refreshSequenceTrack(browser, next);
    } else {
      trackRenderer.applySettingsToTrack('genes', next);
    }

    // Sync shared enzyme preferences across Plasmid View, Gene Track, and Sequence Track
    const sharedPatch = { source: targetTrack };
    let hasShared = false;
    if (patch.restrictionEnzymeSet !== undefined) {
      sharedPatch.enzymeSet = patch.restrictionEnzymeSet;
      hasShared = true;
    }
    if (patch.restrictionCustomEnzymes !== undefined) {
      sharedPatch.customEnzymes = patch.restrictionCustomEnzymes;
      hasShared = true;
    }
    if (patch.restrictionMinLength !== undefined) {
      sharedPatch.minRecognitionLength = patch.restrictionMinLength;
      hasShared = true;
    }
    if (patch.restrictionHideDegenerate !== undefined) {
      sharedPatch.hideDegenerate = patch.restrictionHideDegenerate;
      hasShared = true;
    }
    if (patch.restrictionMaxWindowBp !== undefined) {
      sharedPatch.maxWindowBp = patch.restrictionMaxWindowBp;
      hasShared = true;
    }
    if (hasShared) {
      GeneRestrictionOverlay.syncSharedEnzymeConfig(trackRenderer, sharedPatch);
    }
  }

  static openRestrictionSettings(trackRenderer, { targetTrack = 'genes' } = {}) {
    if (targetTrack === 'sequence') {
      if (trackRenderer.openTrackSettings) trackRenderer.openTrackSettings('sequence');
      else trackRenderer.showTrackSettings?.('sequence');
      return;
    }
    if (trackRenderer.openTrackSettings) trackRenderer.openTrackSettings('genes');
    else trackRenderer.showTrackSettings?.('genes');
    // Activate the Restriction Sites tab inside the settings dialog if present
    setTimeout(() => {
      const tabBtn = document.querySelector('.genes-settings-tabs .tab-button[data-tab="genes-restriction"]');
      tabBtn?.click();
    }, 0);
  }

  static openChooseEnzymesDialog(trackRenderer, { targetTrack = 'genes' } = {}) {
    const engine = GeneRestrictionOverlay.getEngine();
    const db = GeneRestrictionOverlay.getEnzymeDb();
    if (!engine) return;

    const existing = document.getElementById('genesChooseEnzymesDialog');
    if (existing) existing.remove();

    const settings = trackRenderer.getTrackSettings(targetTrack) || {};
    const draft = new Set(Array.isArray(settings.restrictionCustomEnzymes) ? settings.restrictionCustomEnzymes : []);
    const allCommercial = engine.getEnzymeSetCandidates(db, 'nonredundant-commercial');

    const dialog = document.createElement('dialog');
    dialog.id = 'genesChooseEnzymesDialog';
    dialog.className = 'plasmid-enzyme-dialog';
    dialog.innerHTML = `
      <div class="plasmid-enzyme-dialog-surface">
        <header class="plasmid-enzyme-dialog-header">
          <h3>${GeneRestrictionOverlay.t('Choose Enzymes')}</h3>
          <button type="button" class="plasmid-enzyme-dialog-close" data-close-dialog aria-label="${GeneRestrictionOverlay.t('Close')}">&times;</button>
        </header>
        <div class="plasmid-enzyme-dialog-toolbar">
          <input type="search" class="plasmid-search-input" data-field="search" placeholder="${GeneRestrictionOverlay.t('Search enzyme name, motif, or supplier…')}" />
          <select class="select plasmid-compact-select" data-field="scope">
            <option value="nonredundant-commercial">${GeneRestrictionOverlay.t('Nonredundant Commercial')}</option>
            <option value="all-commercial">${GeneRestrictionOverlay.t('All Commercial')}</option>
            <option value="eight-plus">${GeneRestrictionOverlay.t('8+ Rare Cutters')}</option>
            <option value="six-plus">${GeneRestrictionOverlay.t('6+ Cutters')}</option>
            <option value="type-iis">${GeneRestrictionOverlay.t('Type IIS Enzymes')}</option>
            <option value="nicking">${GeneRestrictionOverlay.t('Nicking Endonucleases')}</option>
          </select>
        </div>
        <div class="plasmid-enzyme-dialog-actions-bar">
          <span class="plasmid-muted-text" data-field="summary"></span>
          <div class="plasmid-view-actions">
            <button type="button" class="btn btn-sm" data-action="clear">${GeneRestrictionOverlay.t('Clear')}</button>
          </div>
        </div>
        <div class="plasmid-enzyme-dialog-list" data-field="list"></div>
        <footer class="plasmid-enzyme-dialog-footer">
          <button type="button" class="btn btn-sm" data-close-dialog>${GeneRestrictionOverlay.t('Cancel')}</button>
          <button type="button" class="btn btn-sm btn-primary" data-action="apply">${GeneRestrictionOverlay.t('Apply Selection')}</button>
        </footer>
      </div>
    `;

    const searchInput = dialog.querySelector('[data-field="search"]');
    const scopeSelect = dialog.querySelector('[data-field="scope"]');
    const summaryEl = dialog.querySelector('[data-field="summary"]');
    const listEl = dialog.querySelector('[data-field="list"]');

    const suppliers = engine.getCommercialSuppliers(db);
    if (suppliers.length) {
      const optgroup = document.createElement('optgroup');
      optgroup.label = GeneRestrictionOverlay.t('Commercial Suppliers');
      for (const s of suppliers) {
        const opt = document.createElement('option');
        opt.value = `supplier:${s.code}`;
        opt.textContent = `${s.name} (${s.count})`;
        optgroup.append(opt);
      }
      scopeSelect.append(optgroup);
    }

    const renderList = () => {
      const q = (searchInput.value || '').trim().toLowerCase();
      const candidates =
        scopeSelect.value === 'nonredundant-commercial'
          ? allCommercial
          : engine.getEnzymeSetCandidates(db, scopeSelect.value);
      const filtered = candidates
        .filter(e => !q || e.name.toLowerCase().includes(q) || e.recognition.toLowerCase().includes(q))
        .sort((a, b) => a.name.localeCompare(b.name));

      summaryEl.textContent = GeneRestrictionOverlay.t('{{selected}} selected · {{shown}} shown', {
        selected: draft.size,
        shown: filtered.length,
      });

      const frag = document.createDocumentFragment();
      for (const enzyme of filtered.slice(0, 300)) {
        const row = document.createElement('label');
        row.className = 'plasmid-enzyme-dialog-row';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = enzyme.name;
        cb.checked = draft.has(enzyme.name);
        cb.addEventListener('change', () => {
          if (cb.checked) draft.add(enzyme.name);
          else draft.delete(enzyme.name);
          summaryEl.textContent = GeneRestrictionOverlay.t('{{selected}} selected · {{shown}} shown', {
            selected: draft.size,
            shown: filtered.length,
          });
        });
        const name = document.createElement('strong');
        name.textContent = enzyme.name;
        const motif = document.createElement('code');
        motif.textContent = engine.formatRecognitionPattern(enzyme);
        const len = document.createElement('span');
        len.className = 'plasmid-enzyme-dialog-badge';
        len.textContent = `${enzyme.recognitionLength} bp`;
        row.append(cb, name, motif, len);
        frag.append(row);
      }
      listEl.replaceChildren(frag);
    };

    const closeDialog = () => {
      if (typeof dialog.close === 'function' && dialog.open) dialog.close();
      dialog.remove();
    };

    dialog.addEventListener('click', e => {
      if (e.target === dialog || e.target.closest('[data-close-dialog]')) closeDialog();
    });
    searchInput.addEventListener('input', renderList);
    scopeSelect.addEventListener('change', renderList);
    dialog.querySelector('[data-action="clear"]').addEventListener('click', () => {
      draft.clear();
      renderList();
    });
    dialog.querySelector('[data-action="apply"]').addEventListener('click', () => {
      const selected = Array.from(draft);
      closeDialog();
      if (selected.length > 0) {
        GeneRestrictionOverlay.applySettingsPatch(
          trackRenderer,
          {
            showRestrictionSites: true,
            restrictionEnzymeSet: 'custom',
            restrictionCustomEnzymes: selected,
          },
          { targetTrack }
        );
      }
    });

    document.body.append(dialog);
    renderList();
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    searchInput.focus();
  }
}

if (typeof window !== 'undefined') {
  window.GeneRestrictionOverlay = GeneRestrictionOverlay;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = GeneRestrictionOverlay;
}
