// Persistent defaults are separate from the selection and content owned by each view.
class SidebarPreferences {
  static panels = ['display', 'inspect', 'explore', 'addFeature', 'info'];
  static sections = ['searchResultsSection', 'proteinStructuresSection', 'operonsSection', 'bookmarksSection'];
  static DEFAULT_WIDTH = 300;
  static MIN_WIDTH = 200;
  static MAX_WIDTH = 600;
  static LEGACY_MAX_WIDTH = 1200;
  static PANEL_META = Object.freeze({
    display: { icon: 'fa-eye', descKey: 'displayDesc', defaultDesc: 'Tracks and feature filters' },
    inspect: { icon: 'fa-id-card', descKey: 'inspectDesc', defaultDesc: 'Details of the selected item', transient: true },
    explore: { icon: 'fa-compass', descKey: 'exploreDesc', defaultDesc: 'Search results, structures, operons & bookmarks' },
    addFeature: { icon: 'fa-file-circle-plus', descKey: 'addFeatureDesc', defaultDesc: 'Create a new annotation feature' },
    info: { icon: 'fa-circle-info', descKey: 'infoDesc', defaultDesc: 'File details and statistics' },
  });

  static normalize(raw = {}) {
    const known = (items, keys) => Array.isArray(items) ? items.filter(id => keys.includes(id)) : [];
    const baseOrder = [...new Set([...known(raw?.order, this.panels), ...this.panels])];
    const pinInfo = typeof raw?.pinInfo === 'boolean' ? raw.pinInfo : baseOrder[baseOrder.length - 1] === 'info';
    const order = pinInfo ? [...baseOrder.filter(id => id !== 'info'), 'info'] : baseOrder;
    const hidden = [...new Set(known(raw?.hidden, this.panels))];
    if (order.every(id => hidden.includes(id))) hidden.splice(0);
    const visible = order.filter(id => !hidden.includes(id));
    const widthNum = Number(raw?.width);
    const width = Number.isInteger(widthNum)
      ? Math.min(this.LEGACY_MAX_WIDTH, Math.max(this.MIN_WIDTH, widthNum))
      : this.DEFAULT_WIDTH;
    return {
      order,
      hidden,
      pinInfo,
      sections: [...new Set(known(raw?.sections, this.sections))],
      side: raw?.side === 'right' ? 'right' : 'left',
      width,
      startup: raw?.startup === true,
      remember: raw?.remember !== false,
      lastPanel: raw?.lastPanel !== false,
      follow: raw?.follow !== false,
      autoOpen: raw?.autoOpen !== false,
      active: visible.includes(raw?.active) ? raw.active : visible[0],
    };
  }

  static getVisiblePanels(prefs) {
    const normalized = prefs?.order ? prefs : this.normalize(prefs);
    const hidden = normalized.hidden || [];
    return normalized.order.filter(id => !hidden.includes(id));
  }

  static getFollowMode(prefs) {
    if (prefs?.follow === false) return 'manual';
    return prefs?.autoOpen === false ? 'whenOpen' : 'always';
  }

  static applyFollowMode(prefs, mode) {
    if (mode === 'manual') return { follow: false };
    if (mode === 'whenOpen') return { follow: true, autoOpen: false };
    return { follow: true, autoOpen: true };
  }

  static computeEffectiveWidth(desiredWidth, viewportWidth) {
    const desired = Number.isFinite(Number(desiredWidth)) ? Number(desiredWidth) : this.DEFAULT_WIDTH;
    const clampedDesired = Math.max(this.MIN_WIDTH, Math.min(this.MAX_WIDTH, desired));
    if (!Number.isFinite(Number(viewportWidth)) || Number(viewportWidth) <= 0) {
      return Math.round(clampedDesired);
    }
    const halfViewport = Math.floor(Number(viewportWidth) / 2);
    const maxAllowed = Math.max(this.MIN_WIDTH, Math.min(this.MAX_WIDTH, halfViewport));
    return Math.round(Math.max(this.MIN_WIDTH, Math.min(clampedDesired, maxAllowed)));
  }

  static getWidthTier(width) {
    const numeric = Number(width) || this.DEFAULT_WIDTH;
    if (numeric < 260) return 'compact';
    if (numeric < 360) return 'standard';
    return 'wide';
  }

  static resolveVisibleView(prefs, candidates = [], { exclude = [], allowTransient = true } = {}) {
    const visible = this.getVisiblePanels(prefs);
    if (!visible.length) return this.panels[0];
    const excluded = new Set(Array.isArray(exclude) ? exclude : [exclude]);
    const isAllowed = (id, strict) => {
      if (!id || !visible.includes(id)) return false;
      if (strict && excluded.has(id)) return false;
      if (strict && !allowTransient && id === 'inspect') return false;
      return true;
    };
    for (const candidate of candidates) {
      if (isAllowed(candidate, true)) return candidate;
    }
    const firstNonExcluded = visible.find(id => isAllowed(id, true));
    if (firstNonExcluded) return firstNonExcluded;
    for (const candidate of candidates) {
      if (isAllowed(candidate, false)) return candidate;
    }
    return visible[0];
  }

  static resolveStartupView(prefs, storedLastView = null) {
    const normalized = prefs?.order ? prefs : this.normalize(prefs);
    const candidates = [];
    if (normalized.lastPanel !== false && storedLastView && storedLastView !== 'inspect') {
      candidates.push(storedLastView);
    }
    candidates.push(normalized.active);
    return this.resolveVisibleView(normalized, candidates, { allowTransient: true });
  }

  static resolveReturnView(prefs, { previousView = null, exclude = [] } = {}) {
    const normalized = prefs?.order ? prefs : this.normalize(prefs);
    const excluded = Array.isArray(exclude) ? exclude : [exclude];
    return this.resolveVisibleView(normalized, [previousView, normalized.active], {
      exclude: excluded,
      allowTransient: false,
    });
  }

  static shouldAutoReveal(prefs, { isCollapsed = false, isFollowLocked = false, targetView = null, panelId = null, isEditingForm = false } = {}) {
    if (isEditingForm) return false;
    if (isFollowLocked || prefs?.follow === false) return false;
    if (isCollapsed && prefs?.autoOpen === false) return false;
    if (targetView && prefs?.hidden?.includes(targetView)) return false;
    if (panelId && prefs?.sections?.includes(panelId)) return false;
    return true;
  }

  static read(config) {
    const saved = config.get('ui.sidebarPanels');
    if (saved) return this.normalize(saved);
    return this.normalize({
      side: localStorage.getItem('sidebarSide'),
      width: parseInt(localStorage.getItem('sidebarWidth'), 10),
      follow: localStorage.getItem('sidebarFollowLocked') !== 'true',
      startup: config.get('ui.sidebarVisible', false),
    });
  }

  static async save(config, prefs) {
    const normalized = this.normalize(prefs);
    await config.set('ui.sidebarPanels', normalized);
    const result = await config.saveConfig();
    if (result?.success === false) throw new Error('Could not save sidebar preferences');
    return normalized;
  }

  static _format(template, vars = {}) {
    return String(template).replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : ''));
  }

  static render(root, center, options = {}) {
    if (!root) return;
    const config = options.config || window.genomeBrowser?.configManager;
    if (!config) return;

    const existingState = root._spState;
    if (options.fromExternalSync && existingState) {
      const activeEl = document.activeElement;
      if (
        existingState.isDragging ||
        (activeEl && root.contains(activeEl) && activeEl.matches('input[type="number"], input[type="range"]'))
      ) {
        return;
      }
    }

    const prefs = options.prefs ? this.normalize(options.prefs) : this.read(config);
    const prevDetailsOpen = root.querySelector('details.sp-explore-details')?.open || false;
    const state = existingState || {
      activeTab: 'panels',
      exploreExpanded: prevDetailsOpen,
      previewOpen: true,
      previewView: prefs.active,
      previewViewport: 1400,
      previewPendingInspect: false,
      previewNote: '',
      undoStack: [],
      saveSeq: 0,
      saveState: 'idle',
      lastPendingPrefs: null,
      feedback: null,
      announcement: '',
      showResetConfirm: false,
      resetIncludeBehavior: true,
      isDragging: false,
      liveWidthDraft: null,
      widthError: '',
    };
    root._spState = state;

    const visibleNow = this.getVisiblePanels(prefs);
    if (!visibleNow.includes(state.previewView)) {
      state.previewView = visibleNow[0] || prefs.active;
    }

    const t = (key, fallback, vars) => {
      const raw = center?.t?.('sidebar.' + key, fallback ?? key) ?? (fallback ?? key);
      return vars ? this._format(raw, vars) : raw;
    };

    const scrollHost = root.closest('.settings-center-host') || root.parentElement;
    const savedScrollTop = scrollHost ? scrollHost.scrollTop : 0;

    const el = (parent, tag, text = '', attrs = {}) => {
      const node = document.createElement(tag);
      if (text) node.textContent = text;
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null) continue;
        if (k === 'dataset') {
          Object.assign(node.dataset, v);
        } else if (k.startsWith('aria-') || k === 'role' || k === 'for') {
          node.setAttribute(k, String(v));
        } else {
          node[k] = v;
        }
      }
      if (parent) parent.append(node);
      return node;
    };

    const commit = (changes, { redraw = true, focus = null, pushUndo = true, feedback = null, announcement = '' } = {}) => {
      const prevSnapshot = structuredClone(prefs);
      const next = SidebarPreferences.normalize({ ...prefs, ...changes });
      if (pushUndo) {
        state.undoStack.push(prevSnapshot);
        if (state.undoStack.length > 20) state.undoStack.shift();
      }
      Object.assign(prefs, next);
      if (feedback !== undefined) state.feedback = feedback;
      state.announcement = announcement || '';
      state.widthError = '';
      if ('active' in changes || !next.lastPanel) {
        try {
          localStorage.removeItem('sidebarActiveView');
        } catch {
          // ignore storage failure
        }
      }
      if ('startup' in changes || !next.remember) {
        config.set('ui.sidebarVisibilityConfigured', false);
      }

      const seq = ++state.saveSeq;
      state.saveState = 'saving';
      state.lastPendingPrefs = structuredClone(next);
      if (redraw) SidebarPreferences.render(root, center, { ...options, config, prefs: next, focus });
      else root._spUpdateStatus?.();

      const savePromise = SidebarPreferences.save(config, next)
        .then(() => {
          if (seq !== state.saveSeq) return;
          state.saveState = 'saved';
          state.lastPendingPrefs = null;
          root._spUpdateStatus?.();
        })
        .catch(error => {
          console.error(error);
          if (seq !== state.saveSeq) return;
          state.saveState = 'error';
          root._spUpdateStatus?.();
        });
      if (center) center.sidebarSave = savePromise;
      return savePromise;
    };

    const retrySave = () => {
      if (!state.lastPendingPrefs) return;
      const latest = structuredClone(state.lastPendingPrefs);
      const seq = ++state.saveSeq;
      state.saveState = 'saving';
      root._spUpdateStatus?.();
      const savePromise = SidebarPreferences.save(config, latest)
        .then(() => {
          if (seq !== state.saveSeq) return;
          state.saveState = 'saved';
          state.lastPendingPrefs = null;
          root._spUpdateStatus?.();
        })
        .catch(error => {
          console.error(error);
          if (seq !== state.saveSeq) return;
          state.saveState = 'error';
          root._spUpdateStatus?.();
        });
      if (center) center.sidebarSave = savePromise;
    };

    const undoLast = () => {
      if (!state.undoStack.length) return;
      const previous = state.undoStack.pop();
      state.showResetConfirm = false;
      commit(previous, {
        redraw: true,
        pushUndo: false,
        focus: { selector: '#sidebarPrefUndo' },
        feedback: null,
        announcement: t('undo', 'Undo'),
      });
    };

    const widthSummaryText = (desired, viewport) => {
      const effective = SidebarPreferences.computeEffectiveWidth(desired, viewport);
      if (desired > SidebarPreferences.MAX_WIDTH) {
        return t('widthLegacy', 'Legacy value {{desired}} px · Effective {{effective}} px (max 600 px on desktop; edit to update)', {
          desired,
          effective,
        });
      }
      if (effective < desired) {
        return t(
          'widthCappedViewport',
          'Set {{desired}} px · Effective {{effective}} px (capped at half of {{viewport}} px viewport; restores when wider)',
          { desired, effective, viewport }
        );
      }
      return t('widthNormal', 'Set {{desired}} px · Effective {{effective}} px', { desired, effective });
    };

    root.replaceChildren();
    const shell = el(root, 'div', '', { className: 'sp-manager' });

    // Live polite announcement region for keyboard reordering & state changes
    const liveRegion = el(shell, 'div', state.announcement || '', {
      className: 'sr-only',
      role: 'status',
      'aria-live': 'polite',
      'aria-atomic': 'true',
    });

    // Header: auto-save hint, save state badge, Undo, Restore defaults
    const header = el(shell, 'div', '', { className: 'sp-header' });
    const headerLeft = el(header, 'div', '', { className: 'sp-header-info' });
    el(headerLeft, 'p', t('hint', 'Changes save automatically and apply to open genomes.'), { className: 'sp-hint' });
    const statusWrap = el(headerLeft, 'span', '', {
      className: 'sp-save-status',
      role: 'status',
      'aria-live': 'polite',
    });

    function updateStatusBadge() {
      statusWrap.replaceChildren();
      statusWrap.dataset.state = state.saveState;
      if (state.saveState === 'saving') {
        el(statusWrap, 'span', t('saving', 'Saving…'), { className: 'sp-status-pill is-saving' });
      } else if (state.saveState === 'saved') {
        el(statusWrap, 'span', t('saved', 'Saved'), { className: 'sp-status-pill is-saved' });
      } else if (state.saveState === 'error') {
        el(statusWrap, 'span', t('error', 'Could not save sidebar preferences.'), {
          className: 'sp-status-pill is-error',
          role: 'alert',
        });
        el(statusWrap, 'button', t('retry', 'Retry'), {
          type: 'button',
          className: 'btn btn-xs btn-secondary sp-retry-btn',
          onclick: retrySave,
        });
      }
    }
    root._spUpdateStatus = updateStatusBadge;
    updateStatusBadge();

    const headerActions = el(header, 'div', '', { className: 'sp-header-actions' });
    el(headerActions, 'button', t('undo', 'Undo'), {
      id: 'sidebarPrefUndo',
      type: 'button',
      className: 'btn btn-sm btn-secondary',
      disabled: state.undoStack.length === 0,
      onclick: undoLast,
    });
    el(headerActions, 'button', t('reset', 'Restore defaults'), {
      id: 'sidebarPrefReset',
      type: 'button',
      className: 'btn btn-sm btn-secondary',
      'aria-expanded': String(state.showResetConfirm),
      onclick: () => {
        state.showResetConfirm = !state.showResetConfirm;
        SidebarPreferences.render(root, center, {
          ...options,
          config,
          focus: { selector: state.showResetConfirm ? '#sidebarPrefResetConfirm' : '#sidebarPrefReset' },
        });
      },
    });

    // Inline confirmation bar for Restore defaults (shows scope & lets user keep follow/startup)
    if (state.showResetConfirm) {
      const confirmBox = el(shell, 'div', '', {
        className: 'sp-reset-confirm',
        role: 'region',
        'aria-label': t('resetTitle', 'Restore sidebar defaults?'),
      });
      el(confirmBox, 'strong', t('resetTitle', 'Restore sidebar defaults?'));
      el(confirmBox, 'p', t('resetScopeLayout', 'Resets panel order, visibility, bottom-pinned Info, left dock position, and 300 px width.'));
      const includeLabel = el(confirmBox, 'label', '', { className: 'sp-reset-option' });
      const includeInput = el(includeLabel, 'input', '', {
        id: 'sidebarPrefResetBehavior',
        type: 'checkbox',
        checked: state.resetIncludeBehavior,
        onchange: () => {
          state.resetIncludeBehavior = includeInput.checked;
        },
      });
      el(includeLabel, 'span', t('resetIncludeBehavior', 'Also reset startup & follow behavior'));
      const confirmBtns = el(confirmBox, 'div', '', { className: 'sp-reset-actions' });
      el(confirmBtns, 'button', t('resetConfirm', 'Restore'), {
        id: 'sidebarPrefResetConfirm',
        type: 'button',
        className: 'btn btn-sm btn-primary',
        onclick: () => {
          for (const key of ['sidebarSide', 'sidebarWidth', 'sidebarActiveView', 'sidebarFollowLocked']) {
            try {
              localStorage.removeItem(key);
            } catch {
              // ignore
            }
          }
          const defaults = SidebarPreferences.normalize();
          const nextValues = state.resetIncludeBehavior
            ? defaults
            : {
                ...defaults,
                startup: prefs.startup,
                remember: prefs.remember,
                lastPanel: prefs.lastPanel,
                follow: prefs.follow,
                autoOpen: prefs.autoOpen,
              };
          state.showResetConfirm = false;
          state.liveWidthDraft = null;
          commit(nextValues, {
            redraw: true,
            focus: { selector: '#sidebarPrefUndo' },
            feedback: null,
            announcement: t('reset', 'Restore defaults'),
          });
        },
      });
      el(confirmBtns, 'button', t('cancel', 'Cancel'), {
        type: 'button',
        className: 'btn btn-sm btn-secondary',
        onclick: () => {
          state.showResetConfirm = false;
          SidebarPreferences.render(root, center, { ...options, config, focus: { selector: '#sidebarPrefReset' } });
        },
      });
    }

    // Inline feedback notice (e.g., default panel fallback when hiding default panel)
    if (state.feedback?.message) {
      const notice = el(shell, 'div', '', { className: 'sp-feedback-banner', role: 'status' });
      el(notice, 'span', state.feedback.message);
      const noticeActions = el(notice, 'div', '', { className: 'sp-feedback-actions' });
      if (state.feedback.canUndo && state.undoStack.length) {
        el(noticeActions, 'button', t('undo', 'Undo'), {
          type: 'button',
          className: 'btn btn-xs btn-secondary',
          onclick: undoLast,
        });
      }
      el(noticeActions, 'button', '×', {
        type: 'button',
        className: 'sp-feedback-dismiss',
        'aria-label': t('cancel', 'Dismiss'),
        onclick: () => {
          state.feedback = null;
          SidebarPreferences.render(root, center, { ...options, config });
        },
      });
    }

    // Tabs: Panels | Startup & Follow
    const tabBar = el(shell, 'div', '', { className: 'sp-tabs', role: 'tablist' });
    for (const [tabId, labelKey, fallback] of [
      ['panels', 'tabPanels', 'Panels'],
      ['behavior', 'tabBehavior', 'Startup & Follow'],
    ]) {
      const isSelected = state.activeTab === tabId;
      el(tabBar, 'button', t(labelKey, fallback), {
        type: 'button',
        className: 'tab-button sp-tab-btn' + (isSelected ? ' active' : ''),
        role: 'tab',
        'aria-selected': String(isSelected),
        dataset: { tab: tabId },
        onclick: () => {
          state.activeTab = tabId;
          SidebarPreferences.render(root, center, {
            ...options,
            config,
            focus: { selector: `.sp-tab-btn[data-tab="${tabId}"]` },
          });
        },
      });
    }

    // Two-column responsive workspace: main controls + live layout preview
    const workspace = el(shell, 'div', '', { className: 'sp-workspace' });
    const mainCol = el(workspace, 'div', '', { className: 'sp-main' });
    const asideCol = el(workspace, 'div', '', { className: 'sp-aside' });

    // -----------------------------------------------------------------------
    // Tab 1: Panels management
    // -----------------------------------------------------------------------
    const panelsPane = el(mainCol, 'div', '', {
      className: 'settings-section sidebar-preferences sp-pane',
      hidden: state.activeTab !== 'panels',
      dataset: { tabPanel: 'panels' },
    });
    el(panelsPane, 'h4', t('panels', 'Panel management'));

    const reorderableIds = prefs.order.filter(id => !(id === 'info' && prefs.pinInfo));
    const visiblePanels = SidebarPreferences.getVisiblePanels(prefs);
    let draggedId = null;
    let dragAllowed = false;

    const clearDropMarkers = () => {
      panelsPane.querySelectorAll('.sidebar-pref-row').forEach(node => {
        node.classList.remove('is-dragging', 'drop-before', 'drop-after');
      });
    };

    const movePanel = (id, targetIndex, triggerAction = null) => {
      if (id === 'info' && prefs.pinInfo) return;
      const movable = prefs.order.filter(key => !(key === 'info' && prefs.pinInfo));
      const fromIndex = movable.indexOf(id);
      if (fromIndex === -1) return;
      const clampedTarget = Math.max(0, Math.min(movable.length - 1, targetIndex));
      if (clampedTarget === fromIndex) return;
      movable.splice(fromIndex, 1);
      movable.splice(clampedTarget, 0, id);
      const nextOrder = prefs.pinInfo ? [...movable, 'info'] : movable;
      const newPos = nextOrder.indexOf(id) + 1;
      const announcement = t('movedAnnouncement', '{{name}} moved to position {{pos}} of {{total}}', {
        name: t(id, id),
        pos: newPos,
        total: nextOrder.length,
      });
      commit(
        { order: nextOrder },
        {
          redraw: true,
          focus: triggerAction ? { panel: id, action: triggerAction } : null,
          announcement,
        }
      );
    };

    const listEl = el(panelsPane, 'div', '', { className: 'sp-panel-list', role: 'list' });
    const onGlobalEscapeDrag = event => {
      if (event.key === 'Escape' && state.isDragging) {
        draggedId = null;
        state.isDragging = false;
        clearDropMarkers();
      }
    };
    listEl.addEventListener('keydown', onGlobalEscapeDrag);

    prefs.order.forEach(id => {
      const meta = SidebarPreferences.PANEL_META[id] || { icon: 'fa-square', descKey: '', defaultDesc: '' };
      const isHidden = prefs.hidden.includes(id);
      const isPinned = id === 'info' && prefs.pinInfo;
      const isLastVisible = !isHidden && visiblePanels.length === 1;
      const isDefault = prefs.active === id;
      const movableIndex = reorderableIds.indexOf(id);
      const canMoveUp = !isPinned && movableIndex > 0;
      const canMoveDown = !isPinned && movableIndex !== -1 && movableIndex < reorderableIds.length - 1;

      const itemWrap = el(listEl, 'div', '', { className: 'sp-panel-item', role: 'listitem' });
      const row = el(itemWrap, 'div', '', {
        className:
          'sidebar-pref-row' +
          (isHidden ? ' is-hidden-panel' : '') +
          (isPinned ? ' is-pinned-panel' : ''),
        draggable: !isPinned,
        dataset: { panel: id },
      });

      const handle = el(row, 'span', '', {
        className: 'sp-drag-handle' + (isPinned ? ' is-disabled' : ''),
        title: isPinned
          ? t('pinnedHint', 'Pinned at bottom — unpin to reorder')
          : t('dragHandle', 'Drag to reorder {{name}}', { name: t(id, id) }),
        'aria-hidden': 'true',
      });
      el(handle, 'i', '', { className: 'fas fa-grip-vertical' });
      handle.addEventListener('pointerdown', () => {
        dragAllowed = !isPinned;
      });
      row.addEventListener('pointerup', () => {
        dragAllowed = false;
      });

      row.ondragstart = event => {
        if (isPinned || (!dragAllowed && event.isTrusted)) {
          event.preventDefault();
          return;
        }
        draggedId = id;
        state.isDragging = true;
        row.classList.add('is-dragging');
        event.dataTransfer?.setData('text/plain', id);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
      };
      row.ondragend = () => {
        draggedId = null;
        dragAllowed = false;
        state.isDragging = false;
        clearDropMarkers();
      };
      row.ondragover = event => {
        if (!draggedId || draggedId === id || isPinned) return;
        event.preventDefault();
        const rect = row.getBoundingClientRect();
        const isTopHalf = event.clientY < rect.top + rect.height / 2;
        row.classList.toggle('drop-before', isTopHalf);
        row.classList.toggle('drop-after', !isTopHalf);
      };
      row.ondragleave = () => {
        row.classList.remove('drop-before', 'drop-after');
      };
      row.ondrop = event => {
        event.preventDefault();
        if (!draggedId || draggedId === id || isPinned) {
          clearDropMarkers();
          return;
        }
        const rect = row.getBoundingClientRect();
        const isTopHalf = event.clientY < rect.top + rect.height / 2;
        const fromIdx = reorderableIds.indexOf(draggedId);
        let toIdx = reorderableIds.indexOf(id);
        if (!isTopHalf) toIdx += 1;
        if (fromIdx < toIdx) toIdx -= 1;
        const movingId = draggedId;
        draggedId = null;
        state.isDragging = false;
        clearDropMarkers();
        movePanel(movingId, toIdx);
      };

      // Icon matching main rail
      const iconBox = el(row, 'span', '', { className: 'sp-panel-icon', 'aria-hidden': 'true' });
      el(iconBox, 'i', '', { className: 'fas ' + meta.icon });

      // Name + badges + single-line description
      const info = el(row, 'div', '', { className: 'sp-panel-meta' });
      const titleRow = el(info, 'div', '', { className: 'sp-panel-title-row' });
      if (!isHidden) {
        el(titleRow, 'button', t(id, id), {
          type: 'button',
          className: 'sp-panel-name-btn',
          title: t(id, id),
          onclick: () => {
            state.previewView = id;
            state.previewOpen = true;
            if (id === 'inspect') state.previewPendingInspect = false;
            renderPreview();
          },
        });
      } else {
        el(titleRow, 'span', t(id, id), { className: 'sp-panel-name-text' });
      }
      if (isDefault) {
        el(titleRow, 'span', t('defaultBadge', 'Default'), { className: 'sp-badge sp-badge-default' });
      }
      if (isPinned) {
        el(titleRow, 'span', t('pinnedBadge', 'Pinned bottom'), { className: 'sp-badge sp-badge-pin' });
      }
      el(info, 'div', t(meta.descKey, meta.defaultDesc), { className: 'sp-panel-desc' });
      if (isLastVisible) {
        el(info, 'div', t('lastVisibleHint', 'At least one panel must remain visible'), { className: 'sp-inline-note' });
      }

      // Row actions: Explore sub-sections toggle / Info pin / Move Up / Move Down / Visibility switch
      const rowActions = el(row, 'div', '', { className: 'sp-row-actions' });

      if (id === 'explore') {
        const enabledCount = SidebarPreferences.sections.filter(sec => !prefs.sections.includes(sec)).length;
        const secBtn = el(rowActions, 'button', `${enabledCount}/${SidebarPreferences.sections.length}`, {
          type: 'button',
          className: 'sp-explore-toggle',
          'aria-expanded': String(state.exploreExpanded),
          title: t('sectionsEnabled', '{{enabled}} / {{total}} enabled', {
            enabled: enabledCount,
            total: SidebarPreferences.sections.length,
          }),
          dataset: { action: 'explore-toggle' },
          onclick: () => {
            state.exploreExpanded = !state.exploreExpanded;
            SidebarPreferences.render(root, center, {
              ...options,
              config,
              focus: { panel: 'explore', action: 'explore-toggle' },
            });
          },
        });
        el(secBtn, 'i', '', {
          className: 'fas ' + (state.exploreExpanded ? 'fa-chevron-up' : 'fa-chevron-down'),
          'aria-hidden': 'true',
        });
      }

      if (id === 'info') {
        const pinLabel = isPinned
          ? t('unpinInfo', 'Unpin Info to reorder with other panels')
          : t('pinInfo', 'Pin Info to bottom of rail');
        const pinBtn = el(rowActions, 'button', '', {
          type: 'button',
          className: 'sp-icon-btn sp-pin-btn' + (isPinned ? ' is-active' : ''),
          'aria-pressed': String(isPinned),
          'aria-label': pinLabel,
          title: pinLabel,
          dataset: { action: 'pin' },
          onclick: () => {
            const nextPin = !prefs.pinInfo;
            const nextOrder = nextPin ? [...prefs.order.filter(x => x !== 'info'), 'info'] : prefs.order;
            commit(
              { pinInfo: nextPin, order: nextOrder },
              { redraw: true, focus: { panel: 'info', action: 'pin' } }
            );
          },
        });
        el(pinBtn, 'i', '', { className: 'fas fa-thumbtack', 'aria-hidden': 'true' });
      }

      for (const [delta, actionKey, disabled, glyph] of [
        [-1, 'up', !canMoveUp, '↑'],
        [1, 'down', !canMoveDown, '↓'],
      ]) {
        const moveLabel = t(actionKey, actionKey) + ' · ' + t(id, id);
        el(rowActions, 'button', glyph, {
          type: 'button',
          className: 'sp-icon-btn sp-move-btn',
          title: isPinned ? t('pinnedHint', 'Pinned at bottom — unpin to reorder') : moveLabel,
          'aria-label': moveLabel,
          disabled,
          dataset: { action: actionKey },
          onclick: () => movePanel(id, movableIndex + delta, actionKey),
        });
      }

      // Visibility switch
      const switchWrap = el(rowActions, 'label', '', {
        className: 'sp-switch' + (isLastVisible ? ' is-disabled' : ''),
        title: isLastVisible
          ? t('lastVisibleHint', 'At least one panel must remain visible')
          : t('togglePanel', 'Show or hide {{name}}', { name: t(id, id) }),
      });
      const toggleInput = el(switchWrap, 'input', '', {
        type: 'checkbox',
        checked: !isHidden,
        disabled: isLastVisible,
        'aria-label': t('togglePanel', 'Show or hide {{name}}', { name: t(id, id) }),
        dataset: { action: 'toggle' },
        onchange: () => {
          const nextHidden = toggleInput.checked
            ? prefs.hidden.filter(x => x !== id)
            : [...prefs.hidden, id];
          const wasDefault = !toggleInput.checked && prefs.active === id;
          const previewNormalized = SidebarPreferences.normalize({ ...prefs, hidden: nextHidden });
          const feedback = wasDefault
            ? {
                message: t('defaultFallbackNotice', 'Hid {{hidden}}. Default panel changed to {{next}}.', {
                  hidden: t(id, id),
                  next: t(previewNormalized.active, previewNormalized.active),
                }),
                canUndo: true,
              }
            : null;
          commit(
            { hidden: nextHidden },
            { redraw: true, focus: { panel: id, action: 'toggle' }, feedback }
          );
        },
      });
      el(switchWrap, 'span', '', { className: 'sp-switch-track', 'aria-hidden': 'true' });

      // Explore sub-sections drawer (retained even when Explore is hidden)
      if (id === 'explore' && state.exploreExpanded) {
        const subBox = el(itemWrap, 'div', '', {
          className: 'sp-explore-sections' + (isHidden ? ' is-parent-hidden' : ''),
        });
        const subTitle = el(subBox, 'div', t('sections', 'Explore sections'), { className: 'sp-sub-heading' });
        el(subTitle, 'span', '', { className: 'sp-sub-count' });
        const subGrid = el(subBox, 'div', '', { className: 'sp-sub-grid' });
        SidebarPreferences.sections.forEach(secKey => {
          const secLabel = el(subGrid, 'label', '', { className: 'sp-sub-item' });
          const secCb = el(secLabel, 'input', '', {
            type: 'checkbox',
            checked: !prefs.sections.includes(secKey),
            dataset: { section: secKey },
            onchange: () => {
              const nextSections = secCb.checked
                ? prefs.sections.filter(x => x !== secKey)
                : [...prefs.sections, secKey];
              commit(
                { sections: nextSections },
                { redraw: true, focus: { selector: `input[data-section="${secKey}"]` } }
              );
            },
          });
          el(secLabel, 'span', t(secKey, secKey));
        });
        el(subBox, 'p', t('sectionsPlasmidNote', 'Plasmid Analysis appears automatically when Plasmid View is active.'), {
          className: 'sp-sub-note',
        });
      }
    });

    // -----------------------------------------------------------------------
    // Tab 2: Startup & Follow behavior
    // -----------------------------------------------------------------------
    const behaviorPane = el(mainCol, 'div', '', {
      className: 'settings-section sidebar-preferences sp-pane',
      hidden: state.activeTab !== 'behavior',
      dataset: { tabPanel: 'behavior' },
    });

    el(behaviorPane, 'h4', t('behavior', 'Auto-follow behavior'));
    const currentFollowMode = SidebarPreferences.getFollowMode(prefs);
    const followGroup = el(behaviorPane, 'div', '', {
      className: 'sp-follow-modes',
      role: 'radiogroup',
      'aria-label': t('behavior', 'Auto-follow behavior'),
    });

    const followSpecs = [
      [
        'manual',
        'followModeManual',
        'Stay on current panel',
        'followModeManualDesc',
        'Update rail indicators only. Syncs with the rail lock button.',
        'followOpenManual',
        'Update indicator',
        'followCollapsedManual',
        'Stay collapsed',
      ],
      [
        'whenOpen',
        'followModeWhenOpen',
        'Follow when open',
        'followModeWhenOpenDesc',
        'Switch to details if the sidebar is already open; keep it collapsed if closed.',
        'followOpenWhenOpen',
        'Switch to details',
        'followCollapsedWhenOpen',
        'Stay collapsed',
      ],
      [
        'always',
        'followModeAlways',
        'Follow and expand',
        'followModeAlwaysDesc',
        'Switch to details and expand the sidebar automatically when selecting an item.',
        'followOpenAlways',
        'Switch to details',
        'followCollapsedAlways',
        'Expand & show details',
      ],
    ];

    for (const [mode, titleKey, titleFb, descKey, descFb, openKey, openFb, colKey, colFb] of followSpecs) {
      const checked = currentFollowMode === mode;
      const card = el(followGroup, 'label', '', {
        className: 'sp-follow-card' + (checked ? ' is-selected' : ''),
      });
      el(card, 'input', '', {
        type: 'radio',
        name: 'sidebarFollowMode',
        value: mode,
        checked,
        onchange: () => {
          commit(SidebarPreferences.applyFollowMode(prefs, mode), {
            redraw: true,
            focus: { selector: `input[name="sidebarFollowMode"][value="${mode}"]` },
          });
        },
      });
      const cardBody = el(card, 'div', '', { className: 'sp-follow-body' });
      el(cardBody, 'div', t(titleKey, titleFb), { className: 'sp-follow-title' });
      el(cardBody, 'div', t(descKey, descFb), { className: 'sp-follow-desc' });
      const chips = el(cardBody, 'div', '', { className: 'sp-follow-matrix' });
      el(chips, 'span', `${t('followWhenOpen', 'When open')}: ${t(openKey, openFb)}`);
      el(chips, 'span', `${t('followWhenCollapsed', 'When collapsed')}: ${t(colKey, colFb)}`);
    }

    // Startup & memory group
    const startupGroup = el(behaviorPane, 'div', '', { className: 'sp-startup-group' });
    el(startupGroup, 'h4', t('startupGroup', 'Startup & memory'));

    // Default panel select + Preview startup button
    const activeRow = el(startupGroup, 'div', '', { className: 'sp-field-row' });
    el(activeRow, 'label', t('active', 'Default panel'), { for: 'sidebarPref-active' });
    const activeControl = el(activeRow, 'div', '', { className: 'sp-inline-control' });
    const activeSelect = el(activeControl, 'select', '', {
      id: 'sidebarPref-active',
      onchange: () => commit({ active: activeSelect.value }, { redraw: true, focus: { selector: '#sidebarPref-active' } }),
    });
    for (const id of visiblePanels) {
      el(activeSelect, 'option', t(id, id), { value: id });
    }
    activeSelect.value = prefs.active;
    el(activeControl, 'button', t('previewStartup', 'Preview startup'), {
      type: 'button',
      className: 'btn btn-xs btn-secondary',
      onclick: () => {
        state.previewOpen = prefs.startup;
        state.previewView = prefs.active;
        state.previewNote = t('previewStatus', 'Click icons in the preview to switch or collapse panels.');
        renderPreview();
      },
    });
    if (prefs.active === 'inspect') {
      el(startupGroup, 'p', t('activeInspectNote', 'When Inspect is the default panel and nothing is selected, it shows guidance for selecting a feature.'), {
        className: 'help-text',
      });
    }

    const addCheckboxField = (key, fallback, hintKey, hintFallback) => {
      const wrap = el(startupGroup, 'div', '', { className: 'sp-check-field' });
      const label = el(wrap, 'label', '', { className: 'sp-check-label' });
      const input = el(label, 'input', '', {
        id: 'sidebarPref-' + key,
        type: 'checkbox',
        checked: prefs[key],
        onchange: () => commit({ [key]: input.checked }, { redraw: true, focus: { selector: '#sidebarPref-' + key } }),
      });
      el(label, 'span', t(key, fallback));
      if (hintKey) {
        el(wrap, 'p', t(hintKey, hintFallback), { className: 'help-text' });
      }
    };

    addCheckboxField('startup', 'Show sidebar when a genome opens');
    addCheckboxField(
      'remember',
      'Remember visibility, position and width',
      'rememberHint',
      'When enabled, your last sidebar width, side and collapsed state take precedence over startup defaults.'
    );
    addCheckboxField(
      'lastPanel',
      'Remember last active panel',
      'lastPanelHint',
      'Automatically opened Inspect views never overwrite your last stable panel.'
    );

    // -----------------------------------------------------------------------
    // Right Column: Live Layout Preview + Dock Position + Width Controls
    // -----------------------------------------------------------------------
    const previewCard = el(asideCol, 'div', '', { className: 'sp-preview-card' });
    const previewHead = el(previewCard, 'div', '', { className: 'sp-preview-head' });
    el(previewHead, 'span', t('previewTitle', 'Layout preview'), { className: 'sp-preview-title' });
    const viewportSelect = el(previewHead, 'select', '', {
      id: 'sidebarPreviewViewport',
      className: 'sp-viewport-select',
      'aria-label': t('previewTitle', 'Layout preview'),
      onchange: () => {
        state.previewViewport = Number(viewportSelect.value) || 1400;
        renderPreview();
      },
    });
    for (const vw of [980, 1400]) {
      el(viewportSelect, 'option', t('previewSimulated', 'Simulated {{width}} px', { width: vw }), { value: String(vw) });
    }
    viewportSelect.value = String(state.previewViewport);

    const previewCanvasHost = el(previewCard, 'div', '', { className: 'sp-preview-stage' });
    const previewCaption = el(previewCard, 'p', state.previewNote || t('previewStatus', 'Click icons in the preview to switch or collapse panels.'), {
      className: 'sp-preview-note',
    });

    // Dock position segmented control (Left / Right) + hidden/synced select for clean semantics
    const dockRow = el(previewCard, 'div', '', { className: 'sp-control-row' });
    el(dockRow, 'span', t('side', 'Dock position'), { className: 'sp-control-label' });
    const dockSeg = el(dockRow, 'div', '', {
      className: 'sp-segmented',
      role: 'group',
      'aria-label': t('side', 'Dock position'),
    });
    for (const sideVal of ['left', 'right']) {
      const active = prefs.side === sideVal;
      const btn = el(dockSeg, 'button', '', {
        type: 'button',
        className: 'sp-seg-btn' + (active ? ' is-active' : ''),
        'aria-pressed': String(active),
        dataset: { side: sideVal },
        onclick: () => {
          if (prefs.side === sideVal) return;
          commit({ side: sideVal }, { redraw: true, focus: { selector: `.sp-seg-btn[data-side="${sideVal}"]` } });
        },
      });
      el(btn, 'i', '', {
        className: 'fas ' + (sideVal === 'left' ? 'fa-table-columns' : 'fa-table-columns fa-flip-horizontal'),
        'aria-hidden': 'true',
      });
      el(btn, 'span', t(sideVal, sideVal));
    }

    // Width slider + numeric input
    const widthBlock = el(previewCard, 'div', '', { className: 'sp-width-block' });
    const widthTop = el(widthBlock, 'div', '', { className: 'sp-control-row' });
    el(widthTop, 'label', t('width', 'Sidebar width'), { for: 'sidebarPref-width', className: 'sp-control-label' });
    const widthInputWrap = el(widthTop, 'div', '', { className: 'sp-width-input-wrap' });
    const displayWidth = state.liveWidthDraft ?? prefs.width;
    const widthNumber = el(widthInputWrap, 'input', '', {
      id: 'sidebarPref-width',
      type: 'number',
      min: SidebarPreferences.MIN_WIDTH,
      max: SidebarPreferences.MAX_WIDTH,
      step: 1,
      value: displayWidth,
    });
    el(widthInputWrap, 'span', 'px', { className: 'sp-unit' });

    const widthSlider = el(widthBlock, 'input', '', {
      id: 'sidebarPref-widthSlider',
      type: 'range',
      min: SidebarPreferences.MIN_WIDTH,
      max: SidebarPreferences.MAX_WIDTH,
      step: 1,
      value: Math.min(SidebarPreferences.MAX_WIDTH, Math.max(SidebarPreferences.MIN_WIDTH, displayWidth)),
      'aria-label': t('width', 'Sidebar width'),
    });

    const widthReadout = el(widthBlock, 'div', widthSummaryText(displayWidth, state.previewViewport), {
      className: 'sp-width-readout',
    });
    const widthErr = el(widthBlock, 'div', state.widthError || '', {
      className: 'sp-width-error',
      role: 'alert',
      hidden: !state.widthError,
    });

    widthSlider.addEventListener('input', () => {
      const val = Number(widthSlider.value);
      state.liveWidthDraft = val;
      widthNumber.value = String(val);
      widthErr.hidden = true;
      widthReadout.textContent = widthSummaryText(val, state.previewViewport);
      renderPreview();
    });
    widthSlider.addEventListener('change', () => {
      const val = Number(widthSlider.value);
      state.liveWidthDraft = null;
      commit({ width: val }, { redraw: true, focus: { selector: '#sidebarPref-widthSlider' } });
    });

    const commitWidthNumber = () => {
      const rawText = widthNumber.value.trim();
      const val = Number(rawText);
      if (
        !rawText ||
        !Number.isInteger(val) ||
        val < SidebarPreferences.MIN_WIDTH ||
        val > SidebarPreferences.MAX_WIDTH
      ) {
        if (val === prefs.width && prefs.width > SidebarPreferences.MAX_WIDTH) {
          // Unmodified legacy value (>600): do not overwrite or error
          widthErr.hidden = true;
          return;
        }
        state.widthError = t('widthInvalid', 'Enter a whole number between 200 and 600 px.');
        widthErr.textContent = state.widthError;
        widthErr.hidden = false;
        widthNumber.value = String(prefs.width);
        widthSlider.value = String(Math.min(SidebarPreferences.MAX_WIDTH, Math.max(SidebarPreferences.MIN_WIDTH, prefs.width)));
        return;
      }
      widthErr.hidden = true;
      if (val === prefs.width) return;
      state.liveWidthDraft = null;
      commit({ width: val }, { redraw: true, focus: { selector: '#sidebarPref-width' } });
    };
    widthNumber.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commitWidthNumber();
      }
    });
    widthNumber.addEventListener('blur', commitWidthNumber);

    // Preview test actions (Collapse/Expand + Simulate selection)
    const previewActions = el(previewCard, 'div', '', { className: 'sp-preview-actions' });
    const togglePreviewBtn = el(previewActions, 'button', '', {
      type: 'button',
      className: 'btn btn-xs btn-secondary',
      onclick: () => {
        state.previewOpen = !state.previewOpen;
        if (state.previewOpen && state.previewView === 'inspect') state.previewPendingInspect = false;
        renderPreview();
      },
    });
    el(previewActions, 'button', t('previewSelect', 'Simulate selection'), {
      type: 'button',
      className: 'btn btn-xs btn-primary',
      onclick: () => {
        const inspectVisible = visiblePanels.includes('inspect');
        const mode = SidebarPreferences.getFollowMode(prefs);
        const currentLabel = t(state.previewView, state.previewView);
        if (!inspectVisible) {
          state.previewPendingInspect = false;
          state.previewNote = t('previewSelectHidden', 'Inspect is hidden in the rail, so auto-follow kept {{current}}.', {
            current: currentLabel,
          });
        } else if (mode === 'manual') {
          state.previewPendingInspect = !(state.previewOpen && state.previewView === 'inspect');
          state.previewNote = t('previewSelectManual', 'Stay mode: updated Inspect indicator while keeping {{current}}.', {
            current: currentLabel,
          });
        } else if (mode === 'whenOpen' && !state.previewOpen) {
          state.previewPendingInspect = true;
          state.previewNote = t(
            'previewSelectWhenOpenCollapsed',
            'Follow when open: sidebar stays collapsed and shows Inspect indicator.'
          );
        } else {
          state.previewOpen = true;
          state.previewView = 'inspect';
          state.previewPendingInspect = false;
          state.previewNote = t('previewSelectSwitched', 'Switched preview to Inspect to show selected item details.');
        }
        renderPreview();
      },
    });

    function renderPreview() {
      const desired = state.liveWidthDraft ?? prefs.width;
      const effective = SidebarPreferences.computeEffectiveWidth(desired, state.previewViewport);
      widthReadout.textContent = widthSummaryText(desired, state.previewViewport);
      togglePreviewBtn.textContent = state.previewOpen
        ? t('previewCollapse', 'Collapse')
        : t('previewExpand', 'Expand');
      previewCaption.textContent =
        state.previewNote || t('previewStatus', 'Click icons in the preview to switch or collapse panels.');

      previewCanvasHost.replaceChildren();
      const frame = el(previewCanvasHost, 'div', '', {
        className: 'sp-mini-window' + (prefs.side === 'right' ? ' is-right' : ''),
      });
      const topBar = el(frame, 'div', '', { className: 'sp-mini-titlebar' });
      el(topBar, 'span', '', { className: 'sp-mini-dots', 'aria-hidden': 'true' });
      el(topBar, 'span', state.previewOpen ? t(state.previewView, state.previewView) : t('previewCollapse', 'Collapsed'), {
        className: 'sp-mini-state',
      });

      const body = el(frame, 'div', '', { className: 'sp-mini-body' });
      const rail = el(body, 'div', '', { className: 'sp-mini-rail' });
      const railTop = el(rail, 'div', '', { className: 'sp-mini-rail-group' });
      const railBottom = el(rail, 'div', '', { className: 'sp-mini-rail-bottom' });

      for (const id of visiblePanels) {
        const meta = SidebarPreferences.PANEL_META[id] || { icon: 'fa-square' };
        const isCurrent = state.previewOpen && state.previewView === id;
        const targetGroup = id === 'info' && prefs.pinInfo ? railBottom : railTop;
        const btn = el(targetGroup, 'button', '', {
          type: 'button',
          className:
            'sp-mini-rail-btn' +
            (isCurrent ? ' is-active' : '') +
            (id === 'inspect' && state.previewPendingInspect && !isCurrent ? ' has-dot' : ''),
          title: t(id, id),
          'aria-label': t(id, id),
          'aria-pressed': String(isCurrent),
          onclick: () => {
            if (state.previewOpen && state.previewView === id) {
              state.previewOpen = false;
            } else {
              state.previewOpen = true;
              state.previewView = id;
              if (id === 'inspect') state.previewPendingInspect = false;
            }
            renderPreview();
          },
        });
        el(btn, 'i', '', { className: 'fas ' + meta.icon, 'aria-hidden': 'true' });
      }
      if (!railBottom.childElementCount) railBottom.hidden = true;

      if (state.previewOpen) {
        const pct = Math.min(50, Math.max(18, Math.round((effective / state.previewViewport) * 100)));
        const side = el(body, 'div', '', { className: 'sp-mini-sidebar' });
        side.style.width = `${pct}%`;
        el(side, 'div', t(state.previewView, state.previewView), { className: 'sp-mini-sidebar-title' });
        const lineCount =
          state.previewView === 'explore'
            ? Math.max(1, SidebarPreferences.sections.filter(s => !prefs.sections.includes(s)).length)
            : state.previewView === 'info'
              ? 3
              : 4;
        for (let i = 0; i < lineCount; i++) {
          el(side, 'div', '', { className: 'sp-mini-line' });
        }
      }

      const canvas = el(body, 'div', '', { className: 'sp-mini-canvas', 'aria-hidden': 'true' });
      for (let i = 0; i < 4; i++) {
        el(canvas, 'div', '', { className: 'sp-mini-track' });
      }
    }

    renderPreview();

    if (scrollHost) scrollHost.scrollTop = savedScrollTop;

    // Restore focus accurately (with opposite-direction fallback when move hits boundary)
    const focus = options.focus;
    if (focus) {
      let target = null;
      if (focus.panel && focus.action) {
        const rowSelector = `.sidebar-pref-row[data-panel="${focus.panel}"]`;
        target = root.querySelector(`${rowSelector} [data-action="${focus.action}"]`);
        if (target?.disabled && (focus.action === 'up' || focus.action === 'down')) {
          const opposite = focus.action === 'up' ? 'down' : 'up';
          target = root.querySelector(`${rowSelector} [data-action="${opposite}"]`);
        }
      } else if (focus.selector) {
        target = root.querySelector(focus.selector);
      }
      if (target && !target.disabled) {
        target.focus({ preventScroll: true });
      }
    }

    // Keep liveRegion text fresh for screen readers
    if (state.announcement && liveRegion) {
      liveRegion.textContent = state.announcement;
    }
  }
}
if (typeof window !== 'undefined') window.SidebarPreferences = SidebarPreferences;
if (typeof module !== 'undefined') module.exports = SidebarPreferences;
