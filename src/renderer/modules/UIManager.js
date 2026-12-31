/**
 * UIManager - Handles all UI interactions, panels, splitters, and interface management
 */
class UIManager {
  constructor(genomeBrowser) {
    this.genomeBrowser = genomeBrowser;
    this.sidebarFollowLocked = false;

    // UIManager is also instantiated by headless/unit-test consumers. Avoid
    // touching the DOM when the renderer document is not available.
    if (typeof document === 'undefined' || genomeBrowser?.isSettingsDocument) {
      return;
    }

    try {
      this.sidebarFollowLocked = localStorage.getItem('sidebarFollowLocked') === 'true';
    } catch (error) {
      console.warn('Unable to read sidebar follow lock:', error);
    }

    this.initializeDropdownHandlers();

    // Initialize the sidebar splitter and navigation drag when DOM is ready
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        this.initializeSidebarSplitter();
        this.initializeSidebarViews();
        this.initializeNavigationDrag();
        this.initializeSplitterToggleDrag();
      });
    } else {
      // DOM is already loaded
      this._uiInitializationTimer = setTimeout(() => {
        // The test/browser context may be torn down before the deferred
        // callback fires. Treat that as a no-op instead of dereferencing a
        // detached global document.
        if (typeof document === 'undefined') return;
        this.initializeSidebarSplitter();
        this.initializeSidebarViews();
        this.initializeNavigationDrag();
        this.initializeSplitterToggleDrag();
      }, 100);
    }
  }

  // Initialize dropdown event handlers
  initializeDropdownHandlers() {
    // Close dropdowns when clicking outside
    document.addEventListener('click', e => {
      const fileDropdown = document.getElementById('fileDropdownMenu');
      const annotationSubmenu = document.getElementById('annotationSubmenu');
      const exportDropdown = document.getElementById('exportDropdownMenu');
      const fileButton = document.getElementById('openFileBtn');
      const annotationMenuButton = document.getElementById('openAnnotationMenuBtn');
      const exportButton = document.getElementById('exportFileBtn');
      const clickedDropdownItem = e.target && e.target.classList && e.target.classList.contains('dropdown-item');

      // Close file dropdown if click is outside
      if (fileDropdown && fileDropdown.classList.contains('show')) {
        const clickedFileButton = fileButton && fileButton.contains(e.target);
        const clickedAnnotationSubmenu = annotationSubmenu && annotationSubmenu.contains(e.target);
        if (!clickedFileButton && !fileDropdown.contains(e.target) && !clickedAnnotationSubmenu) {
          this.closeFileDropdown();
          if (annotationSubmenu && annotationSubmenu.classList.contains('show')) {
            annotationSubmenu.classList.remove('show');
          }
        }
      }

      // Close annotation submenu if click is outside
      if (annotationSubmenu && annotationSubmenu.classList.contains('show')) {
        const clickedAnnotationButton = annotationMenuButton && annotationMenuButton.contains(e.target);
        if (!clickedAnnotationButton && !annotationSubmenu.contains(e.target)) {
          annotationSubmenu.classList.remove('show');
        }
      }

      // Close export dropdown if click is outside
      if (exportDropdown && exportDropdown.classList.contains('show')) {
        const clickedExportButton = exportButton && exportButton.contains(e.target);
        if (!clickedExportButton && !exportDropdown.contains(e.target)) {
          // Don't close if clicking on a dropdown item - let the item handle it
          if (!clickedDropdownItem) {
            this.closeExportDropdown();
          }
        }
      }
    });

    // Reposition dropdowns on window resize
    window.addEventListener('resize', () => {
      const fileDropdown = document.getElementById('fileDropdownMenu');
      const exportDropdown = document.getElementById('exportDropdownMenu');

      if (fileDropdown && fileDropdown.classList.contains('show')) {
        const button = document.getElementById('openFileBtn');
        this.positionDropdown(fileDropdown, button);
      }

      if (exportDropdown && exportDropdown.classList.contains('show')) {
        const button = document.getElementById('exportFileBtn');
        this.positionDropdown(exportDropdown, button);
      }
    });
  }

  // Helper method to position dropdowns correctly
  positionDropdown(dropdown, button) {
    const rect = button.getBoundingClientRect();
    const dropdownWidth = 250; // min-width from CSS
    const dropdownHeight = 400; // max-height from CSS

    // Calculate position
    let top = rect.bottom + 2;
    let right = window.innerWidth - rect.right;

    // Ensure dropdown doesn't go off screen vertically
    if (top + dropdownHeight > window.innerHeight) {
      top = rect.top - dropdownHeight - 2; // Show above button
    }

    // Ensure dropdown doesn't go off screen horizontally
    if (right + dropdownWidth > window.innerWidth) {
      right = window.innerWidth - rect.left - dropdownWidth;
    }

    dropdown.style.top = Math.max(0, top) + 'px';
    dropdown.style.right = Math.max(0, right) + 'px';
  }

  // Panel management
  showPanel(panelId, { automatic = false } = {}) {
    const panel = document.getElementById(panelId);
    if (panel) {
      const isBookmarksPanel = panelId === 'bookmarksSection';
      if (isBookmarksPanel) this.genomeBrowser.bookmarkPanelUI?.refresh();
      panel.style.display = 'block';

      if (this.revealSidebarPanel(panelId, { automatic })) this.showSidebarIfHidden();

      // Update view manager about sidebar panel state change
      if (panel.dataset.windowScoped !== 'true' && this.genomeBrowser.viewManager) {
        this.genomeBrowser.viewManager.updateCurrentViewSidebarPanel(
          panelId,
          true,
          isBookmarksPanel ? null : panel.innerHTML
        );
      }
    }
  }

  closePanel(panelId) {
    if (panelId === 'searchMatchSection') {
      this.genomeBrowser.navigationManager.setSearchResultInspection(null);
      return;
    }
    const panel = document.getElementById(panelId);
    if (panel) {
      panel.style.display = 'none';

      // Update view manager about sidebar panel state change
      if (panel.dataset.windowScoped !== 'true' && this.genomeBrowser.viewManager) {
        this.genomeBrowser.viewManager.updateCurrentViewSidebarPanel(panelId, false, null);
      }

      // Special handling for gene details panel
      if (panelId === 'geneDetailsSection') {
        this.genomeBrowser.clearGeneSelection();
      }

      // Special handling for primer details panel
      if (panelId === 'primerDetailsSection') {
        this.genomeBrowser.clearGeneSelection(); // Primers use the same selection clearing mechanism
      }

      // Special handling for read details panel
      if (panelId === 'readDetailsSection') {
        this.genomeBrowser.clearReadSelection();
      }

      // Special handling for search results panel: closing hides it in this view without discarding results.
      // Explicit clearing is handled by clearSearchResultsBtn -> navigationManager.clearSearchResults().
      if (panelId === 'searchResultsSection') {
        this.refreshSidebarViews({ fromPanelChange: true });
        return;
      }

      // Check if all panels are closed and hide sidebar if so
      this.checkAndHideSidebarIfAllPanelsClosed();
    }
  }

  showAllPanels() {
    const panels = document.querySelectorAll('.sidebar-section');
    panels.forEach(panel => {
      panel.style.display = 'block';
    });
  }

  checkAndHideSidebarIfAllPanelsClosed() {
    const sidebar = document.getElementById('sidebar');
    const splitter = document.getElementById('sidebarSplitter');
    const mainContent = document.querySelector('.main-content');

    // Get all sidebar sections
    const allPanels = document.querySelectorAll('.sidebar-section');
    const visiblePanels = Array.from(allPanels).filter(panel => panel.style.display !== 'none');

    if (visiblePanels.length === 0) {
      // All panels are closed, hide sidebar
      sidebar.classList.add('collapsed');
      if (splitter) splitter.classList.add('collapsed');
      mainContent.classList.add('sidebar-collapsed');

      // Keep both sidebar controls synchronized with the collapsed state
      this.updateToggleButtonStates();

      // Trigger resize event
      window.dispatchEvent(new Event('resize'));
    }
  }

  showSidebarIfHidden() {
    const sidebar = document.getElementById('sidebar');
    const splitter = document.getElementById('sidebarSplitter');
    const mainContent = document.querySelector('.main-content');

    // Check if sidebar is actually hidden (either by class or by width)
    const isHidden = sidebar.classList.contains('collapsed') || sidebar.offsetWidth === 0;

    if (isHidden) {
      // Show sidebar and splitter
      sidebar.classList.remove('collapsed');
      if (splitter) splitter.classList.remove('collapsed');
      mainContent.classList.remove('sidebar-collapsed');
    }

    // Repair the complete expanded-state contract even when the sidebar is
    // already visible. A saved width can make offsetWidth non-zero immediately
    // after removing `collapsed`, while stale inline overflow remains hidden.
    this.restoreExpandedSidebarStyles(sidebar);

    // Keep both sidebar controls synchronized with the visible state
    this.updateToggleButtonStates();

    if (isHidden) window.dispatchEvent(new Event('resize'));
  }

  restoreExpandedSidebarStyles(sidebar) {
    if (!sidebar) return;
    const desired = this.getDesiredSidebarWidth(sidebar);
    const effective = this.computeEffectiveSidebarWidth(desired);
    const widthCss = `${effective}px`;
    sidebar.style.width = widthCss;
    sidebar.style.minWidth = '';
    sidebar.style.overflow = '';
    sidebar.style.removeProperty('overflow-x');
    sidebar.style.removeProperty('overflow-y');
    sidebar.style.flex = 'none';
    sidebar.dataset.previousWidth = widthCss;
    this.updateSidebarWidthTier(sidebar, effective);
  }

  getSidebarViewportWidth() {
    const main = document.getElementById('mainContent') || document.querySelector('.main-content');
    const mainWidth = main?.clientWidth;
    if (Number.isFinite(mainWidth) && mainWidth > 0) return mainWidth;
    return window.innerWidth || 1024;
  }

  getDesiredSidebarWidth(sidebar = document.getElementById('sidebar')) {
    if (Number.isFinite(this.desiredSidebarWidth) && this.desiredSidebarWidth >= 200) {
      return this.desiredSidebarWidth;
    }
    if (Number.isFinite(this.sidebarPrefs?.width) && this.sidebarPrefs.width >= 200) {
      return this.sidebarPrefs.width;
    }
    const inlineWidth = sidebar?.style.width && sidebar.style.width !== '0px' ? parseInt(sidebar.style.width, 10) : NaN;
    const prevWidth = sidebar?.dataset.previousWidth ? parseInt(sidebar.dataset.previousWidth, 10) : NaN;
    const savedWidth = parseInt(localStorage.getItem('sidebarWidth'), 10);
    for (const candidate of [prevWidth, inlineWidth, savedWidth]) {
      if (Number.isFinite(candidate) && candidate >= 200) return candidate;
    }
    return window.SidebarPreferences?.DEFAULT_WIDTH || 300;
  }

  computeEffectiveSidebarWidth(desiredWidth = this.getDesiredSidebarWidth()) {
    const viewportWidth = this.getSidebarViewportWidth();
    if (window.SidebarPreferences?.computeEffectiveWidth) {
      return window.SidebarPreferences.computeEffectiveWidth(desiredWidth, viewportWidth);
    }
    const clamped = Math.max(200, Math.min(600, Number(desiredWidth) || 300));
    const maxAllowed = Math.max(200, Math.min(600, Math.floor(viewportWidth / 2)));
    return Math.round(Math.max(200, Math.min(clamped, maxAllowed)));
  }

  updateSidebarWidthTier(sidebar, width) {
    if (!sidebar) return;
    const tier = window.SidebarPreferences?.getWidthTier
      ? window.SidebarPreferences.getWidthTier(width)
      : width < 260
        ? 'compact'
        : width < 360
          ? 'standard'
          : 'wide';
    sidebar.dataset.widthTier = tier;
  }

  applyEffectiveSidebarWidth(desiredWidth = this.getDesiredSidebarWidth()) {
    const sidebar = document.getElementById('sidebar');
    if (!sidebar) return null;
    const effective = this.computeEffectiveSidebarWidth(desiredWidth);
    const widthCss = `${effective}px`;
    sidebar.dataset.previousWidth = widthCss;
    this.updateSidebarWidthTier(sidebar, effective);
    if (!sidebar.classList.contains('collapsed')) {
      sidebar.style.width = widthCss;
    }
    return effective;
  }

  isSidebarEditingActive() {
    const activeView = this.getActiveSidebarView();
    if (activeView === 'addFeature') {
      const form = document.getElementById('addFeatureForm');
      if (form && (form.contains(document.activeElement) || window.UserFeaturesPanel?.hasDraft?.())) {
        return true;
      }
    }
    if (this.genomeBrowser?._geneDetailsEditState?.isEditing) return true;
    const sidebar = document.getElementById('sidebar');
    const focused = document.activeElement;
    if (
      sidebar &&
      focused &&
      sidebar.contains(focused) &&
      focused.matches?.('input:not([type="checkbox"]):not([type="radio"]), textarea, select, [contenteditable="true"]')
    ) {
      return true;
    }
    return false;
  }

  isSidebarViewVisible(view) {
    if (!view || !this.getSidebarViewElement(view)) return false;
    if (this.sidebarPrefs?.hidden?.includes(view)) return false;
    return true;
  }

  resolveFallbackSidebarView(candidates = [], options = {}) {
    if (this.sidebarPrefs && window.SidebarPreferences?.resolveVisibleView) {
      return window.SidebarPreferences.resolveVisibleView(this.sidebarPrefs, candidates, options);
    }
    const excluded = new Set(Array.isArray(options.exclude) ? options.exclude : options.exclude ? [options.exclude] : []);
    const allViews = this.getSidebarViews().map(el => el.dataset.view).filter(Boolean);
    const visible = allViews.filter(id => this.isSidebarViewVisible(id));
    const list = visible.length ? visible : allViews;
    for (const candidate of candidates) {
      if (
        candidate &&
        list.includes(candidate) &&
        !excluded.has(candidate) &&
        (options.allowTransient !== false || candidate !== 'inspect')
      ) {
        return candidate;
      }
    }
    const nonExcluded = list.find(
      id => !excluded.has(id) && (options.allowTransient !== false || id !== 'inspect')
    );
    return nonExcluded || list[0] || 'display';
  }

  // Sidebar views
  //
  // The sidebar groups its sections into views (Display, Inspect, Explore,
  // Info) that the rail switches between. A section's open/closed state stays
  // in its own style.display, so every existing panel code path keeps working;
  // the view only decides which group of sections is on screen.

  initializeSidebarViews() {
    const sidebar = document.getElementById('sidebar');
    if (!sidebar || this._sidebarViewsInitialized || !sidebar.querySelector('.sidebar-view')) return;
    this._sidebarViewsInitialized = true;

    const rail = document.getElementById('sidebarRail');
    if (rail) {
      rail.addEventListener('click', e => {
        const button = e.target.closest('.sidebar-rail-btn');
        if (button?.dataset.view) {
          button.classList.add('tooltip-suppressed');
          button.addEventListener('mouseleave', () => button.classList.remove('tooltip-suppressed'), { once: true });
          button.addEventListener('blur', () => button.classList.remove('tooltip-suppressed'), { once: true });
          this.handleSidebarRailClick(button.dataset.view);
        }
      });
      rail.addEventListener('keydown', e => {
        const button = e.target.closest('.sidebar-rail-btn[data-view]');
        if (!button) return;
        const tabs = Array.from(rail.querySelectorAll('.sidebar-rail-btn[data-view]')).filter(btn => !btn.hidden);
        const idx = tabs.indexOf(button);
        if (idx === -1) return;
        let next = null;
        if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = tabs[(idx + 1) % tabs.length];
        else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = tabs[(idx - 1 + tabs.length) % tabs.length];
        else if (e.key === 'Home') next = tabs[0];
        else if (e.key === 'End') next = tabs[tabs.length - 1];
        if (next) {
          e.preventDefault();
          next.focus();
        }
      });
    }

    // Close narrow overlay sidebar on Escape when focus is inside the sidebar
    sidebar.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (e.defaultPrevented) return;
      if (window.innerWidth <= 768 && !sidebar.classList.contains('collapsed')) {
        e.preventDefault();
        this.setSidebarCollapsed(true, { persist: true });
      }
    });

    this.initializeSidebarPlacement();
    document.getElementById('configureSidebar')?.addEventListener('click', () => window.settingsCenter?.open('general.sidebar'));

    const lockButton = document.getElementById('toggleSidebarFollowLock');
    if (lockButton) {
      this.updateSidebarFollowLockButton(lockButton);
      lockButton.addEventListener('click', () => {
        this.sidebarFollowLocked = !this.sidebarFollowLocked;
        this.updateSidebarFollowLockButton(lockButton);
        try {
          localStorage.setItem('sidebarFollowLocked', String(this.sidebarFollowLocked));
          this.rememberSidebar({ follow: !this.sidebarFollowLocked });
        } catch (error) {
          console.warn('Unable to persist sidebar follow lock:', error);
        }
      });
    }

    // Delegated, because some panels have their innerHTML replaced on tab restore
    sidebar.addEventListener('click', e => {
      const clearSearchBtn = e.target.closest('#clearSearchResultsBtn');
      if (clearSearchBtn) {
        this.genomeBrowser?.navigationManager?.clearSearchResults?.();
        return;
      }
      const closeOverlay = e.target.closest('.sidebar-overlay-close-btn');
      if (closeOverlay) {
        this.setSidebarCollapsed(true, { persist: true });
        return;
      }
      const chip = e.target.closest('.sidebar-restore-chip');
      if (chip) {
        this.showPanel(chip.dataset.panel);
        return;
      }
      const tempBack = e.target.closest('[data-sidebar-temp-action="back"]');
      if (tempBack) {
        const fallback = this.resolveFallbackSidebarView([this._previousSidebarView, this.sidebarPrefs?.active], {
          exclude: [this.getActiveSidebarView()],
          allowTransient: false,
        });
        this.setActiveSidebarView(fallback, { persist: false });
        return;
      }
      const tempShow = e.target.closest('[data-sidebar-temp-action="unhide"]');
      if (tempShow) {
        const viewId = tempShow.dataset.view;
        if (viewId && this.sidebarPrefs?.hidden?.includes(viewId)) {
          const next = window.SidebarPreferences.normalize({
            ...this.sidebarPrefs,
            hidden: this.sidebarPrefs.hidden.filter(id => id !== viewId),
          });
          this.applySidebarPreferences(next, false);
          window.SidebarPreferences.save(this.genomeBrowser.configManager, next).catch(console.error);
        }
        return;
      }
      const toggleBtn = e.target.closest('.section-collapse-toggle');
      if (toggleBtn) {
        const section = toggleBtn.closest('.sidebar-section');
        if (section?.id) this.toggleSidebarSectionCollapsed(section.id);
        return;
      }
      const header = e.target.closest('.sidebar-section > .section-header');
      if (!header || e.target.closest('button, a, input, select, textarea, label, details, summary')) return;
      this.toggleSidebarSectionCollapsed(header.parentElement.id);
    });

    document.addEventListener('click', e => {
      document.querySelectorAll('#sidebar details.panel-header-more[open]').forEach(menu => {
        if (!menu.contains(e.target)) menu.open = false;
      });
    });

    sidebar.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        const openMenu = sidebar.querySelector('details.panel-header-more[open]');
        if (openMenu) {
          openMenu.open = false;
          openMenu.querySelector('summary')?.focus();
          e.preventDefault();
          e.stopPropagation();
        }
      }
    });

    this.getStoredCollapsedSidebarSections().forEach(sectionId => {
      const section = document.getElementById(sectionId);
      if (section) {
        section.classList.add('section-collapsed');
        section.querySelector(':scope > .section-header')?.setAttribute('aria-expanded', 'false');
        section.querySelector(':scope > .section-header .section-collapse-toggle')?.setAttribute('aria-expanded', 'false');
      }
    });

    this.updateSidebarWidthTier(sidebar, this.getDesiredSidebarWidth(sidebar));

    const featureControls = document.getElementById('trackFeatureControls');
    if (featureControls) {
      featureControls.addEventListener('change', () => this.updateFeatureCountBadge());
      this.updateFeatureCountBadge();
    }
    const featuresSection = document.getElementById('featuresSection');
    if (featuresSection) {
      featuresSection.addEventListener('click', e => {
        if (e.target.closest('[data-feature-visibility]')) {
          queueMicrotask(() => this.updateFeatureCountBadge());
        }
      });
    }

    let savedView = null;
    try {
      savedView = localStorage.getItem('sidebarActiveView');
    } catch (error) {
      savedView = null;
    }
    const initialView =
      savedView && this.getSidebarViewElement(savedView) ? savedView : this.getActiveSidebarView() || 'display';
    this.setActiveSidebarView(initialView, { persist: false });
    window.addEventListener('app-language-changed', () => this.refreshSidebarViews());

    if (typeof MutationObserver !== 'undefined') {
      this._sidebarViewObserver = new MutationObserver(mutations => {
        const panelChanged = mutations.some(
          mutation => mutation.type === 'childList' || mutation.target.classList?.contains('sidebar-section')
        );
        if (panelChanged) this.refreshSidebarViews({ fromPanelChange: true });
      });
      sidebar.querySelectorAll('.sidebar-section').forEach(section => {
        const watchContent = section.id === 'searchResultsSection';
        this._sidebarViewObserver.observe(section, {
          attributes: true,
          attributeFilter: ['style', 'hidden'],
          childList: watchContent,
          subtree: watchContent,
        });
      });
    }
  }

  setSidebarSide(side, { persist = true } = {}) {
    if (!['left', 'right'].includes(side)) return null;
    const button = document.getElementById('switchSidebarSideBtn');
    const main = button?.closest('.main-content');
    if (!main) return null;

    main.dataset.sidebarSide = side;
    const right = side === 'right';
    const hint = right ? 'Move sidebar to the left' : 'Move sidebar to the right';
    const hintKey = right ? 'common:workspace.moveSidebarLeft' : 'common:workspace.moveSidebarRight';
    button.querySelector('i').className = right ? 'fas fa-arrow-left' : 'fas fa-arrow-right';
    button.dataset.tooltip = hint;
    button.setAttribute('aria-label', hint);
    button.dataset.i18nTooltip = hintKey;
    button.dataset.i18nAriaLabel = hintKey;
    window.i18nManager?.updateDOM(button);
    this.updateToggleButtonStates();
    window.dispatchEvent(new Event('resize'));
    if (persist) {
      try {
        localStorage.setItem('sidebarSide', side);
        this.rememberSidebar({ side });
      } catch (error) {
        console.warn('Unable to persist sidebar placement:', error);
      }
    }
    return main.dataset.sidebarSide;
  }

  initializeSidebarPlacement() {
    const button = document.getElementById('switchSidebarSideBtn');
    const main = button?.closest('.main-content');
    if (!main) return;

    try {
      if (localStorage.getItem('sidebarSide') === 'right') this.setSidebarSide('right', { persist: false });
    } catch (error) {
      console.warn('Unable to restore sidebar placement:', error);
    }

    button.addEventListener('click', () => {
      this.setSidebarSide(main.dataset.sidebarSide === 'right' ? 'left' : 'right');
    });
  }

  updateSidebarFollowLockButton(button) {
    const locked = this.sidebarFollowLocked;
    button.setAttribute('aria-pressed', String(locked));
    button.querySelector('i').className = locked ? 'fas fa-lock' : 'fas fa-lock-open';
    const label = locked ? 'Unlock sidebar to resume following' : 'Lock sidebar to pause following';
    const key = locked ? 'common:workspace.unlockSidebarFollow' : 'common:workspace.lockSidebarFollow';
    button.setAttribute('aria-label', label);
    button.dataset.tooltip = label;
    button.dataset.i18nAriaLabel = key;
    button.dataset.i18nTooltip = key;
    window.i18nManager?.updateDOM(button);
  }

  getSidebarViews() {
    return Array.from(document.querySelectorAll('#sidebar > .sidebar-view'));
  }

  getSidebarViewElement(view) {
    return this.getSidebarViews().find(element => element.dataset.view === view) || null;
  }

  getActiveSidebarView() {
    return document.querySelector('#sidebar > .sidebar-view.active')?.dataset.view || null;
  }

  getSidebarViewForPanel(panelId) {
    return document.getElementById(panelId)?.closest('.sidebar-view')?.dataset.view || null;
  }

  isSidebarSectionOpen(section) {
    return Boolean(section) && !section.classList.contains('sidebar-section-disabled') && !section.hidden && section.style.display !== 'none';
  }

  setActiveSidebarView(view, options = {}) {
    const { persist = true, allowTemporary = false } = options;
    let resolvedView = view;
    if (!this.getSidebarViewElement(resolvedView)) return false;

    const isHiddenInPrefs = Boolean(this.sidebarPrefs?.hidden?.includes(resolvedView));
    if (isHiddenInPrefs && !allowTemporary) {
      resolvedView = this.resolveFallbackSidebarView([this._previousSidebarView, this.sidebarPrefs?.active], {
        exclude: [view],
        allowTransient: true,
      });
    }

    const target = this.getSidebarViewElement(resolvedView);
    if (!target) return false;

    const current = this.getActiveSidebarView();
    if (current && current !== resolvedView) {
      const currentEl = this.getSidebarViewElement(current);
      if (
        this.isSidebarViewVisible(current) &&
        currentEl?.dataset.transient !== 'true' &&
        current !== 'addFeature'
      ) {
        this._previousSidebarView = current;
      }
    }

    if (current === 'explore' && resolvedView !== current) {
      this.genomeBrowser.navigationManager?.saveSearchResultsScroll?.();
    }

    this.getSidebarViews().forEach(element => {
      element.classList.toggle('active', element === target);
    });
    document.querySelectorAll('#sidebarRail .sidebar-rail-btn[data-view]').forEach(button => {
      const isActive = button.dataset.view === resolvedView;
      button.classList.toggle('active', isActive);
      button.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });

    this.renderTemporaryHiddenViewBanner(resolvedView, Boolean(allowTemporary && this.sidebarPrefs?.hidden?.includes(resolvedView)));

    // Transient views (Inspect) follow the selection, so they are never the
    // view a fresh start opens on. Hidden temporary views are not persisted either.
    if (
      persist &&
      this.sidebarPrefs?.lastPanel !== false &&
      target.dataset.transient !== 'true' &&
      !this.sidebarPrefs?.hidden?.includes(resolvedView)
    ) {
      try {
        localStorage.setItem('sidebarActiveView', resolvedView);
      } catch (error) {
        console.warn('Unable to persist sidebar view:', error);
      }
    }

    if (current !== resolvedView) {
      const sidebar = document.getElementById('sidebar');
      if (sidebar) sidebar.scrollTop = 0;
      if (resolvedView === 'explore') this.genomeBrowser.navigationManager?.restoreSearchResultsScroll?.();
    }

    if (resolvedView === 'addFeature') {
      this.genomeBrowser?.syncAddFeaturePanel?.();
    }

    this.refreshSidebarViews();
    return true;
  }

  renderTemporaryHiddenViewBanner(viewId, show) {
    const sidebar = document.getElementById('sidebar');
    if (!sidebar) return;
    let banner = document.getElementById('sidebarTempViewBanner');
    if (!show) {
      if (banner) banner.hidden = true;
      return;
    }
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'sidebarTempViewBanner';
      banner.className = 'sidebar-temp-view-banner';
      banner.setAttribute('role', 'status');
      sidebar.prepend(banner);
    }
    banner.hidden = false;
    const i18n = window.i18nManager;
    const viewLabel =
      document.querySelector(`#sidebarRail [data-view="${viewId}"]`)?.getAttribute('aria-label') || viewId;
    const msg =
      i18n?.copy('Temporarily viewing hidden panel: {{name}}', { name: viewLabel }) ??
      `Temporarily viewing hidden panel: ${viewLabel}`;
    const backText = i18n?.copy('Back') ?? 'Back';
    const showText = i18n?.copy('Show in rail') ?? 'Show in rail';
    banner.replaceChildren();
    const textSpan = document.createElement('span');
    textSpan.className = 'sidebar-temp-view-text';
    textSpan.textContent = msg;
    const actions = document.createElement('div');
    actions.className = 'sidebar-temp-view-actions';
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'btn btn-xs btn-secondary';
    backBtn.dataset.sidebarTempAction = 'back';
    backBtn.textContent = backText;
    const unhideBtn = document.createElement('button');
    unhideBtn.type = 'button';
    unhideBtn.className = 'btn btn-xs btn-primary';
    unhideBtn.dataset.sidebarTempAction = 'unhide';
    unhideBtn.dataset.view = viewId;
    unhideBtn.textContent = showText;
    actions.append(backBtn, unhideBtn);
    banner.append(textSpan, actions);
  }

  /**
   * Bring a panel on screen: switch to its view and expand it if collapsed.
   * Does not change whether the panel itself is open.
   */
  revealSidebarPanel(panelId, { automatic = false } = {}) {
    const view = this.getSidebarViewForPanel(panelId);
    const isCollapsed = Boolean(document.getElementById('sidebar')?.classList.contains('collapsed'));
    if (automatic) {
      const allowed = window.SidebarPreferences?.shouldAutoReveal
        ? window.SidebarPreferences.shouldAutoReveal(this.sidebarPrefs, {
            isCollapsed,
            isFollowLocked: this.sidebarFollowLocked,
            targetView: view,
            panelId,
            isEditingForm: this.isSidebarEditingActive(),
          })
        : !(
            this.isSidebarEditingActive() ||
            this.sidebarFollowLocked ||
            (this.sidebarPrefs?.autoOpen === false && isCollapsed) ||
            this.sidebarPrefs?.hidden?.includes(view) ||
            this.sidebarPrefs?.sections?.includes(panelId)
          );
      if (!allowed) {
        this.refreshSidebarViews();
        return false;
      }
    }

    if (!automatic && this.sidebarPrefs?.sections?.includes(panelId)) {
      document.getElementById(panelId)?.classList.remove('sidebar-section-disabled');
    }
    if (view) {
      const navigation = this.genomeBrowser.navigationManager;
      if (view === 'inspect' && navigation?.searchInspectionPanel && navigation.searchInspectionPanel !== panelId) {
        navigation.setSearchResultInspection(null);
      }
      this.setActiveSidebarView(view, { allowTemporary: !automatic });
    }
    const section = document.getElementById(panelId);
    if (section?.classList.contains('section-collapsed')) {
      this.toggleSidebarSectionCollapsed(panelId, true);
    }
    return true;
  }

  handleSidebarRailClick(view) {
    const sidebar = document.getElementById('sidebar');
    const isCollapsed = !sidebar || sidebar.classList.contains('collapsed') || sidebar.offsetWidth === 0;

    if (isCollapsed) {
      this.setActiveSidebarView(view);
      this.setSidebarCollapsed(false, { persist: true });
    } else if (this.getActiveSidebarView() === view) {
      // Clicking the active view again hides the sidebar, as in VS Code
      this.setSidebarCollapsed(true, { persist: true });
    } else {
      this.setActiveSidebarView(view);
    }
  }

  closeAddFeaturePanel() {
    if (this.getActiveSidebarView() !== 'addFeature') return;
    const fallback = this.resolveFallbackSidebarView([this._previousSidebarView, this.sidebarPrefs?.active], {
      exclude: ['addFeature'],
      allowTransient: false,
    });
    this.setActiveSidebarView(fallback, { persist: false });
  }

  updateFeatureCountBadge() {
    const badge = document.getElementById('sidebarFeatureCountBadge');
    const container = document.getElementById('trackFeatureControls');
    if (!badge || !container) return;
    const boxes = Array.from(container.querySelectorAll('input[type="checkbox"]'));
    if (!boxes.length) {
      badge.textContent = '';
      return;
    }
    const checked = boxes.filter(cb => cb.checked).length;
    badge.textContent = `${checked}/${boxes.length}`;
  }

  refreshSidebarViews(options = {}) {
    const { fromPanelChange = false } = options;
    const views = this.getSidebarViews();
    if (!views.length) return;

    const openCounts = {};
    views.forEach(view => {
      const sections = Array.from(view.querySelectorAll(':scope > .sidebar-section'));
      const openSections = sections.filter(section => this.isSidebarSectionOpen(section));
      openCounts[view.dataset.view] = openSections.length;
      view.classList.toggle('is-empty', openSections.length === 0);

      const restore = view.querySelector(':scope > .sidebar-view-restore');
      if (restore) {
        const closedSections = sections.filter(section => {
          if (
            section.dataset.restorable !== 'true' ||
            section.classList.contains('sidebar-section-disabled') ||
            section.hidden ||
            this.isSidebarSectionOpen(section)
          ) {
            return false;
          }
          if (section.id === 'searchResultsSection') {
            return (this.genomeBrowser?.navigationManager?.searchResults?.length || 0) > 0;
          }
          return true;
        });
        this.renderSidebarRestoreChips(restore, closedSections);
      }
    });

    const active = this.getActiveSidebarView();
    const rail = document.getElementById('sidebarRail');
    if (rail) {
      const inspectDot = rail.querySelector('[data-view="inspect"] .sidebar-rail-dot');
      if (inspectDot) {
        inspectDot.hidden = !(openCounts.inspect > 0 && active !== 'inspect');
      }

      const badge = rail.querySelector('[data-view="explore"] .sidebar-rail-badge');
      if (badge) {
        const searchSection = document.getElementById('searchResultsSection');
        const resultCount = this.isSidebarSectionOpen(searchSection)
          ? this.genomeBrowser?.navigationManager?.searchResults?.length || 0
          : 0;
        badge.hidden = resultCount === 0;
        badge.textContent = resultCount > 99 ? '99+' : String(resultCount);
        const source = resultCount === 1 ? '{{count}} search result' : '{{count}} search results';
        badge.title = resultCount
          ? (window.i18nManager?.copy(source, { count: resultCount }) ??
            source.replace('{{count}}', String(resultCount)))
          : '';
      }
    }

    // When the last panel of a transient view closes (a selection was
    // cleared), return to the view the user was on before it opened.
    const activeElement = active ? this.getSidebarViewElement(active) : null;
    if (
      fromPanelChange &&
      !this.sidebarFollowLocked &&
      activeElement?.dataset.transient === 'true' &&
      openCounts[active] === 0
    ) {
      const fallback = this.resolveFallbackSidebarView([this._previousSidebarView, this.sidebarPrefs?.active], {
        exclude: [active],
        allowTransient: false,
      });
      if (fallback !== active) {
        this.setActiveSidebarView(fallback, { persist: false });
      }
    }
  }

  renderSidebarRestoreChips(container, closedSections) {
    const i18n = window.i18nManager;
    const key = [i18n?.currentLanguage, ...closedSections.map(section => section.id)].join(',');
    if (container.dataset.panels === key) return;
    container.dataset.panels = key;
    container.hidden = closedSections.length === 0;
    container.replaceChildren();
    if (!closedSections.length) return;

    const label = document.createElement('span');
    label.className = 'sidebar-view-restore-label';
    label.textContent = i18n?.copy('Hidden panels') ?? 'Hidden panels';
    container.appendChild(label);

    closedSections.forEach(section => {
      const name = section.querySelector('.section-header h3')?.textContent.trim() || section.id;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'sidebar-restore-chip';
      chip.dataset.panel = section.id;
      chip.title = i18n?.copy('Show panel: {{name}}', { name }) ?? `Show panel: ${name}`;
      const icon = document.createElement('i');
      icon.className = 'fas fa-plus';
      chip.append(icon, document.createTextNode(` ${name}`));
      container.appendChild(chip);
    });
  }

  toggleSidebarSectionCollapsed(sectionId, expand) {
    const section = document.getElementById(sectionId);
    if (!section) return;

    const collapsed =
      expand === undefined
        ? section.classList.toggle('section-collapsed')
        : section.classList.toggle('section-collapsed', !expand);
    const expandedStr = collapsed ? 'false' : 'true';
    section.querySelector(':scope > .section-header')?.setAttribute('aria-expanded', expandedStr);
    section.querySelector(':scope > .section-header .section-collapse-toggle')?.setAttribute('aria-expanded', expandedStr);

    const stored = new Set(this.getStoredCollapsedSidebarSections());
    if (collapsed) stored.add(sectionId);
    else stored.delete(sectionId);
    try {
      localStorage.setItem('sidebarCollapsedSections', JSON.stringify(Array.from(stored)));
    } catch (error) {
      console.warn('Unable to persist collapsed sidebar sections:', error);
    }
  }

  getStoredCollapsedSidebarSections() {
    try {
      const parsed = JSON.parse(localStorage.getItem('sidebarCollapsedSections') || '[]');
      return Array.isArray(parsed) ? parsed.filter(id => typeof id === 'string') : [];
    } catch (error) {
      return [];
    }
  }

  // Toggle functionality
  // fromCheckbox: true when triggered by the mac-toggle checkbox change event
  toggleSidebar(fromCheckbox = false) {
    const sidebar = document.getElementById('sidebar');
    const toggleCheckbox = document.getElementById('toggleSidebar');

    if (!sidebar) {
      return false;
    }

    const isCurrentlyVisible = !sidebar.classList.contains('collapsed') && sidebar.offsetWidth > 0;

    // Determine desired state:
    // - From checkbox: use checkbox.checked (already toggled by browser)
    // - Otherwise: toggle the current state
    const shouldShow = fromCheckbox && toggleCheckbox ? toggleCheckbox.checked : !isCurrentlyVisible;
    return this.setSidebarCollapsed(!shouldShow, { persist: true });
  }

  setSidebarCollapsed(collapsed, options = {}) {
    const sidebar = document.getElementById('sidebar');
    const splitter = document.getElementById('sidebarSplitter');
    const mainContent = document.querySelector('.main-content');

    if (!sidebar || !mainContent) {
      return false;
    }

    if (!collapsed) {
      // Show sidebar
      sidebar.classList.remove('collapsed');
      if (splitter) splitter.classList.remove('collapsed');
      mainContent.classList.remove('sidebar-collapsed');

      this.restoreExpandedSidebarStyles(sidebar);
    } else {
      // Hide sidebar
      sidebar.classList.add('collapsed');
      if (splitter) splitter.classList.add('collapsed');
      mainContent.classList.add('sidebar-collapsed');

      // Store current width before hiding
      if (sidebar.style.width && sidebar.style.width !== '0px') {
        sidebar.dataset.previousWidth = sidebar.style.width;
      } else if (!sidebar.dataset.previousWidth) {
        sidebar.dataset.previousWidth = `${window.SidebarPreferences?.DEFAULT_WIDTH || 300}px`;
      }

      // Set width to 0 to hide
      sidebar.style.width = '0px';
      sidebar.style.minWidth = '0px';
      sidebar.style.overflow = 'hidden';
    }

    // Update all toggle button states
    this.updateToggleButtonStates();

    if (options.persist) {
      const viewState = this.genomeBrowser?.viewManager?.getCurrentViewState?.();
      if (viewState) viewState.sidebarVisible = !collapsed;
      this.persistSidebarVisibility(!collapsed);
    }

    // Trigger a resize event to ensure proper layout adjustment
    window.dispatchEvent(new Event('resize'));
    return true;
  }

  toggleSidebarFromSplitter() {
    this.toggleSidebar();
  }

  rememberSidebar(changes) {
    if (!this.sidebarPrefs || (!this.sidebarPrefs.remember && !('follow' in changes))) return;
    Object.assign(this.sidebarPrefs, changes);
    if (!this.genomeBrowser?.configManager) return;
    window.SidebarPreferences.save(this.genomeBrowser.configManager, this.sidebarPrefs).catch(console.error);
  }

  applySidebarPreferences(prefs, startup = false) {
    const previous = this.sidebarPrefs;
    this.sidebarPrefs = prefs;
    const rail = document.querySelector('#sidebarRail .sidebar-rail-tabs') || document.getElementById('sidebarRail');
    const sidebar = document.getElementById('sidebar');
    if (!rail || !sidebar) return;
    const infoGroup = document.querySelector('#sidebarRail .sidebar-rail-info');
    const pinInfo = typeof prefs.pinInfo === 'boolean' ? prefs.pinInfo : prefs.order.at(-1) === 'info';
    for (const id of prefs.order) {
      const button = document.querySelector('#sidebarRail [data-view="' + id + '"]');
      if (!button) continue;
      button.hidden = prefs.hidden.includes(id);
      const parent = id === 'info' && pinInfo && infoGroup ? infoGroup : rail;
      parent.append(button);
    }
    if (infoGroup) {
      const hasVisibleInfo = Array.from(infoGroup.querySelectorAll('[data-view]')).some(btn => !btn.hidden);
      infoGroup.hidden = !hasVisibleInfo;
    }
    for (const id of window.SidebarPreferences.sections) {
      document.getElementById(id)?.classList.toggle('sidebar-section-disabled', prefs.sections.includes(id));
    }
    this.sidebarFollowLocked = !prefs.follow;
    const lock = document.getElementById('toggleSidebarFollowLock');
    if (lock) this.updateSidebarFollowLockButton(lock);
    if (previous?.side !== prefs.side) this.setSidebarSide(prefs.side, { persist: false });
    if (startup || previous?.width !== prefs.width) {
      this.desiredSidebarWidth = prefs.width;
      this.applyEffectiveSidebarWidth(prefs.width);
      window.dispatchEvent(new Event('resize'));
    }
    const current = this.getActiveSidebarView();
    if (startup) {
      const storedLast = prefs.lastPanel ? localStorage.getItem('sidebarActiveView') : null;
      const target = window.SidebarPreferences?.resolveStartupView
        ? window.SidebarPreferences.resolveStartupView(prefs, storedLast)
        : this.resolveFallbackSidebarView([storedLast, prefs.active], { allowTransient: true });
      this.setActiveSidebarView(target, { persist: false });
    } else if (!current || prefs.hidden.includes(current)) {
      const target = this.resolveFallbackSidebarView([this._previousSidebarView, prefs.active], {
        exclude: [current],
        allowTransient: true,
      });
      this.setActiveSidebarView(target, { persist: false });
    } else {
      this.renderTemporaryHiddenViewBanner(current, false);
      this.refreshSidebarViews();
    }
    if (!startup && (previous?.startup !== prefs.startup || previous?.remember !== prefs.remember)) {
      this.startupSidebarVisible = prefs.startup;
    }
  }

  async applySavedSidebarVisibility() {
    const configManager = this.genomeBrowser?.configManager;
    if (configManager?.waitForInitialization) {
      await configManager.waitForInitialization();
    } else if (configManager?.waitForInit) {
      await configManager.waitForInit();
    }

    const hasConfiguredSidebarVisibility = configManager?.get
      ? configManager.get('ui.sidebarVisibilityConfigured', false)
      : false;
    const sidebarVisible =
      hasConfiguredSidebarVisibility && configManager?.get ? configManager.get('ui.sidebarVisible', false) : false;
    if (window.SidebarPreferences && configManager?.get && !this.genomeBrowser.isSettingsDocument) {
      this.initializeSidebarViews();
      this.applySidebarPreferences(window.SidebarPreferences.read(configManager), true);
    }
    this.startupSidebarVisible = this.sidebarPrefs && (!this.sidebarPrefs.remember || !hasConfiguredSidebarVisibility)
      ? this.sidebarPrefs.startup : sidebarVisible === true;
    this.setSidebarCollapsed(!this.startupSidebarVisible, { persist: false });

    // Empty state: the sidebar has no data to show until a file is loaded, so
    // collapse it rather than showing a blank strip. The saved preference
    // still applies once hideWelcomeScreen() expands it again. Users can still
    // expand it manually and see the panels.
    if (document.body?.classList.contains('no-genome-loaded')) {
      this.setSidebarCollapsed(true, { persist: false });
    }
  }

  persistSidebarVisibility(visible) {
    if (this.sidebarPrefs?.remember === false) return;
    this.startupSidebarVisible = visible;
    const configManager = this.genomeBrowser?.configManager;
    if (configManager?.set) {
      configManager.set('ui.sidebarVisible', visible);
      configManager.set('ui.sidebarVisibilityConfigured', true);
    }
  }

  openDisplayPanel(panelId) {
    const panel = document.getElementById(panelId);
    if (!panel) return;
    panel.style.display = 'block';
    this.revealSidebarPanel(panelId);
    this.showSidebarIfHidden();
    const target = panel.querySelector('#plasmidFeatureControls:not([hidden]) button') || panel.querySelector('input');
    target?.focus({ preventScroll: true });
    panel.querySelector('.section-header')?.scrollIntoView?.({ block: 'nearest' });
  }

  toggleSequencePanel() {
    this.genomeBrowser.sequenceUtils?.toggleSequenceTrackCollapse();
  }

  updateSequenceToolbarDisplay() {
    const toolbar = document.getElementById('sequenceToolbar');
    const toggle = document.getElementById('toggleSequenceToolbarDisplay');
    if (!toolbar || !toggle) return;

    const preference = this.genomeBrowser.configManager?.get('ui.sequenceToolbarIconsOnly');
    const iconsOnly = (preference ?? document.body.classList.contains('genome-toolbar-icons-only')) === true;
    toolbar.classList.toggle('genome-toolbar-icons-only', iconsOnly);
    toggle.setAttribute('aria-pressed', String(iconsOnly));
  }

  static VIEWER_LAYOUT_PRESETS = Object.freeze([
    Object.freeze({
      id: 'genes_bottom',
      view: 'genes',
      dock: 'bottom',
      label: 'Genes track with sequence below',
    }),
    Object.freeze({
      id: 'genes_right',
      view: 'genes',
      dock: 'right',
      label: 'Genes track with sequence on the right',
    }),
    Object.freeze({
      id: 'plasmid_bottom',
      view: 'plasmid',
      dock: 'bottom',
      label: 'Plasmid view with sequence below',
    }),
    Object.freeze({
      id: 'plasmid_right',
      view: 'plasmid',
      dock: 'right',
      label: 'Plasmid view with sequence on the right',
    }),
  ]);

  getSequencePanelDock() {
    const viewDock = this.genomeBrowser?.viewManager?.getCurrentViewState?.()?.sequencePanelDock;
    if (viewDock === 'right' || viewDock === 'bottom') return viewDock;
    return this.genomeBrowser?.configManager?.get?.('ui.sequencePanelDock') === 'right' ? 'right' : 'bottom';
  }

  getSequencePanelWidth() {
    const viewWidth = Number(this.genomeBrowser?.viewManager?.getCurrentViewState?.()?.sequencePanelWidth);
    if (Number.isFinite(viewWidth) && viewWidth > 0) return viewWidth;
    const configWidth = Number(this.genomeBrowser?.configManager?.get?.('ui.sequencePanelWidth'));
    return Number.isFinite(configWidth) && configWidth > 0 ? configWidth : null;
  }

  getViewerLayoutState() {
    const browser = this.genomeBrowser;
    const section = document.getElementById('sequenceDisplaySection');
    const sequenceDock = this.getSequencePanelDock();
    const plasmidActive = Boolean(browser?.plasmidView?.active);
    const hasSequence = Boolean(browser?.currentSequence?.[browser?.currentChromosome]);
    const plasmidAvailable = Boolean(browser?.plasmidView?.available);
    const sequenceVisible = plasmidActive || Boolean(browser?.visibleTracks?.has('sequence'));
    const sequenceCollapsed = Boolean(section?.classList.contains('collapsed'));
    const view = plasmidActive ? 'plasmid' : browser?.visibleTracks?.has('genes') ? 'genes' : null;
    const presets = UIManager.VIEWER_LAYOUT_PRESETS.map(preset => {
      const available = preset.view === 'plasmid' ? plasmidAvailable : hasSequence;
      const active =
        available && sequenceVisible && !sequenceCollapsed && preset.view === view && preset.dock === sequenceDock;
      return { ...preset, available, active };
    });
    const activePreset = presets.find(preset => preset.active)?.id || null;
    return {
      activePreset,
      view,
      sequenceDock,
      sequenceVisible,
      sequenceCollapsed,
      presets,
    };
  }

  async applyViewerLayout(view, dock, { interactive = true } = {}) {
    if (!['genes', 'plasmid'].includes(view) || !['bottom', 'right'].includes(dock)) {
      return { success: false, error: 'Invalid viewer layout preset.' };
    }
    const browser = this.genomeBrowser;
    const plasmid = view === 'plasmid';
    if (plasmid) {
      if (!browser?.plasmidView) {
        return { success: false, error: 'Plasmid display is unavailable in this window.' };
      }
      if (!browser.plasmidView.available) {
        return {
          success: false,
          error: 'Plasmid layouts require a circular GenBank record or a FASTA record.',
        };
      }
    } else if (!browser?.currentSequence?.[browser?.currentChromosome]) {
      return {
        success: false,
        error: 'Load a genome sequence before applying a viewer layout preset.',
      };
    }
    if (plasmid !== Boolean(browser.plasmidView?.active)) {
      // A large record may require confirmation. Leave the dock untouched on cancellation.
      if (browser.plasmidView.setOpen(plasmid, { interactive }) !== plasmid) {
        return browser.plasmidView.needsLargeRecordApproval
          ? {
              success: false,
              code: 'APPROVAL_REQUIRED',
              error: 'Open the large record manually in Plasmid Map first.',
            }
          : { success: false, error: 'Display change cancelled or unavailable.' };
      }
    }
    // Plasmid mode already shows the sequence independently of the genome track selection.
    if (!plasmid && (!browser.visibleTracks?.has('genes') || !browser.visibleTracks?.has('sequence'))) {
      const tracks = new Set([...(browser.visibleTracks || []), 'genes', 'sequence']);
      window.SidebarControls.applyVisibleTracks(browser, tracks);
    }
    if (document.getElementById('sequenceDisplaySection')?.classList.contains('collapsed')) {
      browser.sequenceUtils?.toggleSequenceTrackCollapse(false);
    }
    const actualDock = await this.setSequencePanelDock(dock);
    if (actualDock !== dock) {
      return { success: false, error: `Sequence panel did not reach dock position ${dock}.` };
    }
    const state = this.getViewerLayoutState();
    const expectedPreset = `${view}_${dock}`;
    if (state.activePreset !== expectedPreset) {
      return {
        success: false,
        error: `Viewer layout did not reach preset ${expectedPreset}.`,
        ...state,
      };
    }
    return {
      success: true,
      preset: state.activePreset,
      view: state.view,
      sequenceDock: state.sequenceDock,
      sequenceVisible: state.sequenceVisible,
      sequenceCollapsed: state.sequenceCollapsed,
    };
  }

  async setSequencePanelDock(dock) {
    const config = this.genomeBrowser?.configManager;
    const viewer = document.getElementById('viewerContainer');
    const viewState = this.genomeBrowser?.viewManager?.getCurrentViewState?.();
    if (!['right', 'bottom'].includes(dock) || (!config?.set && !viewState) || !viewer) return null;
    if (!document.getElementById('sequenceDisplaySection') || !document.getElementById('splitter')) return null;
    if (viewState) viewState.sequencePanelDock = dock;
    if (config?.set) await config.set('ui.sequencePanelDock', dock);
    this.updateSequencePanelLayout();
    window.dispatchEvent(new Event('resize'));
    return viewer.dataset.sequenceDock;
  }

  canCollapseSequenceTrack() {
    const browser = this.genomeBrowser;
    return !(browser.plasmidView?.active && this.getSequencePanelDock() === 'right');
  }

  updateSequencePanelLayout() {
    const viewer = document.getElementById('viewerContainer');
    const section = document.getElementById('sequenceDisplaySection');
    const splitter = document.getElementById('splitter');
    if (!viewer || !section || !splitter) return false;

    const browser = this.genomeBrowser;
    const dock = this.getSequencePanelDock();
    const right = dock === 'right';
    const visible = browser.plasmidView?.active || browser.visibleTracks?.has('sequence') || false;
    const canCollapse = this.canCollapseSequenceTrack();
    const collapseButton = document.getElementById('toggleSequenceCollapseBtn');
    if (collapseButton) {
      collapseButton.disabled = !canCollapse;
      collapseButton.hidden = !canCollapse;
      const group = collapseButton.closest('.toolbar-section');
      if (group) group.style.display = canCollapse ? '' : 'none';
    }
    const collapsed = section.classList.contains('collapsed');
    if (collapsed && !canCollapse && browser.sequenceUtils) {
      // Opening the map directly can bypass the preset's automatic expansion.
      browser.sequenceUtils.toggleSequenceTrackCollapse(false);
      return visible;
    }
    const activeView = browser.plasmidView?.active ? 'plasmid' : browser.visibleTracks?.has('genes') ? 'genes' : null;
    for (const button of document.querySelectorAll('#viewerLayouts button')) {
      const plasmid = button.dataset.view === 'plasmid';
      button.disabled = plasmid
        ? !browser.plasmidView?.available
        : !browser.currentSequence?.[browser.currentChromosome];
      const selected =
        !button.disabled && visible && !collapsed && button.dataset.view === activeView && button.dataset.dock === dock;
      button.setAttribute('aria-pressed', String(selected));
    }
    section.style.display = visible ? 'flex' : 'none';
    splitter.style.display = visible && !collapsed ? 'flex' : 'none';

    if (!splitter.classList.contains('resizing')) {
      const size = right ? Number(this.getSequencePanelWidth()) : browser.getBottomSequencePanelHeight?.();
      if (size > 0) section.style.setProperty('--sequence-panel-size', `${size}px`);
      else section.style.removeProperty('--sequence-panel-size');
    }

    if (viewer.dataset.sequenceDock !== dock) {
      viewer.dataset.sequenceDock = dock;
      splitter.setAttribute('aria-orientation', right ? 'vertical' : 'horizontal');
    }

    return visible;
  }

  updateToggleButtonStates() {
    const sidebar = document.getElementById('sidebar');
    const splitterToggleBtn = document.getElementById('splitterToggleBtn');
    const toggleSidebarBtn = document.getElementById('toggleSidebar');

    // Check if sidebar is actually collapsed (either by class or by width)
    const isCollapsed = sidebar.classList.contains('collapsed') || sidebar.offsetWidth === 0;

    // Update splitter toggle button
    if (splitterToggleBtn) {
      const sidebarOnRight = sidebar.closest('.main-content')?.dataset.sidebarSide === 'right';
      const arrow = isCollapsed !== sidebarOnRight ? 'right' : 'left';
      splitterToggleBtn.classList.toggle('collapsed', isCollapsed);
      splitterToggleBtn.innerHTML = `<i class="fas fa-chevron-${arrow}" aria-hidden="true"></i>`;
      splitterToggleBtn.title = isCollapsed ? 'Show Sidebar' : 'Hide Sidebar';
    }

    // Update toolbar mac-style toggle (checkbox)
    if (toggleSidebarBtn) {
      toggleSidebarBtn.checked = !isCollapsed;
    }

    // The rail stays visible while the sidebar is hidden; drop its active highlight then
    const rail = document.getElementById('sidebarRail');
    if (rail) {
      rail.classList.toggle('sidebar-hidden', isCollapsed);
    }
  }

  // File dropdown management
  toggleFileDropdown() {
    const dropdown = document.getElementById('fileDropdownMenu');
    const button = document.getElementById('openFileBtn');

    if (dropdown.classList.contains('show')) {
      dropdown.classList.remove('show');
    } else {
      this.positionDropdown(dropdown, button);
      dropdown.classList.add('show');
    }
  }

  closeFileDropdown() {
    const dropdown = document.getElementById('fileDropdownMenu');
    const annotationSubmenu = document.getElementById('annotationSubmenu');
    dropdown.classList.remove('show');
    if (annotationSubmenu && annotationSubmenu.classList.contains('show')) {
      annotationSubmenu.classList.remove('show');
    }
  }

  // Export dropdown management
  toggleExportDropdown() {
    const dropdown = document.getElementById('exportDropdownMenu');
    const button = document.getElementById('exportFileBtn');

    if (dropdown.classList.contains('show')) {
      dropdown.classList.remove('show');
    } else {
      this.positionDropdown(dropdown, button);
      dropdown.classList.add('show');
    }
  }

  closeExportDropdown() {
    const dropdown = document.getElementById('exportDropdownMenu');
    dropdown.classList.remove('show');
  }

  // Modal management
  setupModalControls() {
    // Search modal
    const searchModal = document.getElementById('searchModal');
    const gotoModal = document.getElementById('gotoModal');

    // Close modal handlers
    document.querySelectorAll('.modal-close').forEach(btn => {
      btn.addEventListener('click', e => {
        e.target.closest('.modal').classList.remove('show');
      });
    });

    // Modal search
    document.getElementById('modalSearchBtn').addEventListener('click', () => {
      this.genomeBrowser.navigationManager.performSearch();
    });

    // Modal goto
    document.getElementById('modalGotoBtn').addEventListener('click', () => {
      this.genomeBrowser.navigationManager.performGoto();
    });

    // Search settings modal
    const searchSettingsModal = document.getElementById('searchSettingsModal');
    if (searchSettingsModal) {
      // Save search settings
      document.getElementById('searchSettingsSave').addEventListener('click', () => {
        if (this.genomeBrowser.navigationManager.saveSearchSettings()) {
          searchSettingsModal.classList.remove('show');
          this.genomeBrowser.showNotification('Search settings saved.', 'success');
        }
      });

      // Reset search settings
      document.getElementById('searchSettingsReset').addEventListener('click', () => {
        this.genomeBrowser.navigationManager.resetSearchSettings();
      });
    }

    // Close modals only on close button click, not background
    [searchModal, gotoModal, searchSettingsModal].forEach(modal => {
      if (modal) {
        modal.addEventListener('click', e => {
          if (e.target.classList.contains('modal-close')) {
            modal.classList.remove('show');
          }
        });
      }
    });
  }

  static bindSplitterDrag(splitter, beginResize, saveSize) {
    let drag;
    const position = event => (drag.vertical ? event.clientX : event.clientY);
    const applyResize = () => {
      if (!drag) return;
      drag.frame = null;
      drag.size = drag.resize(drag.position - drag.origin);
    };

    splitter.addEventListener('pointerdown', event => {
      if (drag || event.button !== 0 || event.target.closest('button')) return;
      const resize = beginResize();
      if (!resize) return;

      const origin = resize.vertical ? event.clientX : event.clientY;
      drag = { ...resize, pointerId: event.pointerId, origin, position: origin, frame: null };
      splitter.setPointerCapture?.(event.pointerId);
      splitter.classList.add('resizing');
      document.body.style.cursor = resize.vertical ? 'col-resize' : 'row-resize';
      document.body.style.userSelect = 'none';
      event.preventDefault();
    });

    splitter.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.pointerId || position(event) === drag.position) return;
      drag.position = position(event);
      if (drag.frame === null) drag.frame = requestAnimationFrame(applyResize);
    });

    const finishResize = event => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (drag.frame !== null) cancelAnimationFrame(drag.frame);
      if (event.type === 'pointerup' && position(event) !== drag.position) {
        drag.position = position(event);
        applyResize();
      } else if (drag.frame !== null) {
        applyResize();
      }

      const { size } = drag;
      drag = null;
      splitter.classList.remove('resizing');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      if (size > 0) saveSize(size);
    };

    splitter.addEventListener('pointerup', finishResize);
    splitter.addEventListener('pointercancel', finishResize);
    splitter.addEventListener('lostpointercapture', finishResize);
  }

  bindSplitterDrag(splitter, beginResize, saveSize) {
    return UIManager.bindSplitterDrag(splitter, beginResize, saveSize);
  }

  initializeSplitter() {
    const splitter = document.getElementById('splitter');
    const sequence = document.getElementById('sequenceDisplaySection');
    const viewer = document.getElementById('viewerContainer');
    if (!splitter || !sequence || !viewer) return;

    const browser = this.genomeBrowser;
    const isRight = () => viewer.dataset.sequenceDock === 'right';
    const panelSize = () => (isRight() ? sequence.offsetWidth : sequence.offsetHeight);
    const maxSize = () =>
      isRight() ? viewer.clientWidth * 0.65 : Math.min(viewer.clientHeight * 0.65, window.innerHeight * 0.6);
    const resize = (size, max) => {
      const min = Math.min(isRight() ? 240 : 150, max);
      const constrained = Math.round(Math.min(max, Math.max(min, size)));
      sequence.style.setProperty('--sequence-panel-size', `${constrained}px`);
      return constrained;
    };

    const saveSize = async size => {
      if (isRight()) {
        const viewState = browser.viewManager?.getCurrentViewState?.();
        if (viewState) viewState.sequencePanelWidth = size;
        await browser.configManager?.set?.('ui.sequencePanelWidth', size);
      } else {
        browser.saveBottomSequencePanelHeight(size ?? Math.min(250, window.innerHeight * 0.3));
      }
      this.updateSequencePanelLayout();
      window.dispatchEvent(new Event('resize'));
    };

    splitter.tabIndex = 0;
    splitter.setAttribute('role', 'separator');
    splitter.setAttribute('aria-label', 'Resize sequence track');
    splitter.setAttribute('data-i18n-copy-attrs', 'aria-label');
    splitter.setAttribute('aria-controls', sequence.id);

    this.bindSplitterDrag(
      splitter,
      () => {
        const start = panelSize();
        const max = maxSize();
        return { vertical: isRight(), resize: delta => resize(start - delta, max) };
      },
      saveSize
    );

    splitter.addEventListener('keydown', event => {
      const grow = isRight() ? 'ArrowLeft' : 'ArrowUp';
      const shrink = isRight() ? 'ArrowRight' : 'ArrowDown';
      if (event.key === 'Home') saveSize(null);
      else if (event.key === grow) saveSize(resize(panelSize() + 20, maxSize()));
      else if (event.key === shrink) saveSize(resize(panelSize() - 20, maxSize()));
      else return;
      event.preventDefault();
    });

    splitter.addEventListener('dblclick', () => saveSize(null));
    for (const button of document.querySelectorAll('#viewerLayouts button')) {
      button.addEventListener('click', async () => {
        try {
          await this.applyViewerLayout(button.dataset.view, button.dataset.dock);
        } catch (error) {
          browser.showNotification(error.message, 'error');
        }
      });
    }

    const toggle = document.getElementById('toggleSequenceToolbarDisplay');
    if (toggle) {
      const config = browser.configManager;
      const restoreDisplay = config.waitForInit().then(() => this.updateSequenceToolbarDisplay());
      toggle.addEventListener('click', async () => {
        await restoreDisplay;
        await config.set('ui.sequenceToolbarIconsOnly', toggle.getAttribute('aria-pressed') !== 'true');
        this.updateSequenceToolbarDisplay();
        window.dispatchEvent(new Event('resize'));
        await config.saveConfig();
      });
    }
  }

  initializeHorizontalSplitter() {
    console.log('ℹ️ [UIManager] initializeHorizontalSplitter is handled by initializeSplitter');
  }

  /**
   * Initialize vertical drag functionality for genome navigation buttons
   * Allows users to reposition the left/right pan buttons to avoid track obstruction
   */
  initializeNavigationDrag() {
    const navContainer = document.getElementById('genomeNavigation');
    const prevBtn = document.getElementById('prevBtnGenome');
    const nextBtn = document.getElementById('nextBtnGenome');

    if (!navContainer || !prevBtn || !nextBtn) {
      // Retry if not available yet (e.g. if called before DOM is fully parsed)
      setTimeout(() => {
        const retryContainer = document.getElementById('genomeNavigation');
        if (retryContainer && !retryContainer.dataset.dragInitialized) {
          this.initializeNavigationDrag();
        }
      }, 1000);
      return;
    }

    // Mark as initialized to prevent duplicate setups
    if (navContainer.dataset.dragInitialized) return;
    navContainer.dataset.dragInitialized = 'true';

    let isDragging = false;
    let startY = 0;
    let startTop = 0;
    let hasMoved = false;
    let wasDragged = false;

    // Set cursor to grab to indicate draggability
    prevBtn.style.cursor = 'grab';
    nextBtn.style.cursor = 'grab';

    // Restore position from localStorage
    const savedTop = localStorage.getItem('genomeNavigationTop');
    if (savedTop) {
      navContainer.style.top = savedTop;
      navContainer.style.transform = 'none';
    }

    const onMouseDown = e => {
      // Only handle left mouse button
      if (e.button !== 0) return;

      isDragging = true;
      hasMoved = false;
      startY = e.clientY;

      const rect = navContainer.getBoundingClientRect();
      const parentRect = navContainer.parentElement.getBoundingClientRect();
      startTop = rect.top - parentRect.top;

      // Disable transition during drag to prevent lag
      navContainer.style.transition = 'none';

      document.body.style.cursor = 'ns-resize';
      prevBtn.style.cursor = 'grabbing';
      nextBtn.style.cursor = 'grabbing';

      // We don't call preventDefault() here to allow :active styles to trigger,
      // but we will use wasDragged to suppress click if it turns out to be a move.
    };

    const onMouseMove = e => {
      if (!isDragging) return;

      const deltaY = e.clientY - startY;

      // Use a small threshold before considering it a drag vs a click
      if (!hasMoved && Math.abs(deltaY) > 4) {
        hasMoved = true;
      }

      if (hasMoved) {
        const parentRect = navContainer.parentElement.getBoundingClientRect();
        let newTop = startTop + deltaY;

        // Constrain within parent viewer area
        const containerHeight = parentRect.height;
        // Buttons are 40px tall (from CSS)
        newTop = Math.max(0, Math.min(containerHeight - 40, newTop));

        navContainer.style.top = `${newTop}px`;
        navContainer.style.transform = 'none'; // Overrides CSS translateY(-50%)
      }
    };

    const onMouseUp = () => {
      if (!isDragging) return;

      isDragging = false;
      document.body.style.cursor = '';
      prevBtn.style.cursor = 'grab';
      nextBtn.style.cursor = 'grab';

      // Restore transition
      navContainer.style.transition = '';

      if (hasMoved) {
        wasDragged = true;
        localStorage.setItem('genomeNavigationTop', navContainer.style.top);

        // Reset wasDragged after current event cycle to allow click event to be suppressed
        setTimeout(() => {
          wasDragged = false;
        }, 100);
      }
    };

    const onBtnClick = e => {
      if (wasDragged) {
        e.preventDefault();
        e.stopImmediatePropagation();
        wasDragged = false;
      }
    };

    // Event listeners
    prevBtn.addEventListener('mousedown', onMouseDown);
    nextBtn.addEventListener('mousedown', onMouseDown);

    // Attach move/up to document for robust dragging even when mouse leaves button
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);

    // Use capturing phase to intercept and stop the original click if dragged
    prevBtn.addEventListener('click', onBtnClick, true);
    nextBtn.addEventListener('click', onBtnClick, true);

    console.log('✅ [UIManager] Genome navigation vertical drag initialized');
  }

  /**
   * Initialize vertical drag functionality for the splitter toggle button
   * Allows users to reposition the sidebar toggle button vertically along the splitter
   */
  initializeSplitterToggleDrag() {
    const toggleBtn = document.getElementById('splitterToggleBtn');
    if (!toggleBtn) {
      // Retry if not available yet
      setTimeout(() => {
        const retryBtn = document.getElementById('splitterToggleBtn');
        if (retryBtn && !retryBtn.dataset.dragInitialized) {
          this.initializeSplitterToggleDrag();
        }
      }, 1000);
      return;
    }

    // Mark as initialized to prevent duplicate setups
    if (toggleBtn.dataset.dragInitialized) return;
    toggleBtn.dataset.dragInitialized = 'true';

    let isDragging = false;
    let startY = 0;
    let startTop = 0;
    let hasMoved = false;
    let wasDragged = false;

    // Set cursor and ensure it's on top of the splitter
    toggleBtn.style.cursor = 'grab';
    toggleBtn.style.zIndex = '1001';
    toggleBtn.style.pointerEvents = 'auto';

    // Ensure the container (splitter) has height to allow dragging along it
    const parent = toggleBtn.parentElement;
    if (parent && (parent.id === 'sidebarSplitter' || parent.id === 'horizontalSplitter')) {
      parent.style.height = '100%';
      parent.style.minHeight = '100px';
    }

    // Restore position from localStorage
    const savedTop = localStorage.getItem('splitterToggleBtnTop');
    if (savedTop) {
      toggleBtn.style.top = savedTop;
    }

    const onMouseDown = e => {
      // Only handle left mouse button
      if (e.button !== 0) return;

      isDragging = true;
      hasMoved = false;
      startY = e.clientY;

      // Parse current top position - use offsetTop as it's more reliable
      startTop = toggleBtn.offsetTop;

      // Disable transition during drag
      toggleBtn.style.transition = 'none';

      document.body.style.cursor = 'ns-resize';
      toggleBtn.style.cursor = 'grabbing';

      // Prevent the splitter from catching the mousedown event
      e.stopPropagation();
    };

    const onMouseMove = e => {
      if (!isDragging) return;

      const deltaY = e.clientY - startY;

      // Use a small threshold before considering it a drag vs a click
      if (!hasMoved && Math.abs(deltaY) > 4) {
        hasMoved = true;
      }

      if (hasMoved) {
        const parent = toggleBtn.parentElement;
        const parentRect = parent.getBoundingClientRect();

        // Use parent height, fallback to window height if container is collapsed or 0-height
        let containerHeight = parentRect.height;
        if (containerHeight < 50) {
          const mainContent = document.querySelector('.main-content');
          containerHeight = mainContent ? mainContent.offsetHeight : window.innerHeight;
        }

        let newTop = startTop + deltaY;

        // Constrain within parent (splitter bar)
        // Button is 24px tall (from CSS)
        newTop = Math.max(0, Math.min(containerHeight - 24, newTop));

        toggleBtn.style.top = `${newTop}px`;
      }
    };

    const onMouseUp = () => {
      if (!isDragging) return;

      isDragging = false;
      document.body.style.cursor = '';
      toggleBtn.style.cursor = 'grab';

      // Restore transition
      toggleBtn.style.transition = '';

      if (hasMoved) {
        wasDragged = true;
        localStorage.setItem('splitterToggleBtnTop', toggleBtn.style.top);

        // Reset wasDragged after current event cycle to allow click event to be suppressed
        setTimeout(() => {
          wasDragged = false;
        }, 100);
      }
    };

    const onBtnClick = e => {
      if (wasDragged) {
        e.preventDefault();
        e.stopImmediatePropagation();
        wasDragged = false;
      }
    };

    // Event listeners
    toggleBtn.addEventListener('mousedown', onMouseDown);
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);

    // Use capturing phase to intercept and stop the original click if dragged
    toggleBtn.addEventListener('click', onBtnClick, true);

    console.log('✅ [UIManager] Splitter toggle vertical drag initialized');
  }

  // UI state management
  hideWelcomeScreen() {
    const welcomeScreen = document.querySelector('.welcome-screen');
    if (welcomeScreen) {
      welcomeScreen.style.display = 'none';
    }
    // A file was loaded: clear the empty-state marker
    document.body.classList.remove('no-genome-loaded');
    this.setSidebarCollapsed(this.startupSidebarVisible === false, { persist: false });
  }

  /**
   * Single entry point for loading an annotation file. When a genome is
   * already loaded the user picks between merging into the current
   * annotations and creating a new track; otherwise the file is loaded
   * directly as a new track (there is nothing to merge into).
   */
  openAnnotationFileWithChoice() {
    const genomeBrowser = this.genomeBrowser;
    const hasGenomeLoaded =
      genomeBrowser && genomeBrowser.currentSequence && Object.keys(genomeBrowser.currentSequence).length > 0;

    if (!hasGenomeLoaded) {
      genomeBrowser.fileManager.openSpecificFileType('annotation', { mergeWithExisting: false });
      return;
    }

    this.showAnnotationLoadChoiceModal(mergeWithExisting => {
      if (mergeWithExisting === null) return; // cancelled
      genomeBrowser.fileManager.openSpecificFileType('annotation', { mergeWithExisting });
    });
  }

  /**
   * Show a modal asking how an annotation file should be loaded.
   * The callback receives true (merge), false (new track) or null (cancelled).
   */
  showAnnotationLoadChoiceModal(onChoice) {
    let modal = document.getElementById('annotationLoadChoiceModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'annotationLoadChoiceModal';
      modal.className = 'modal';
      modal.innerHTML = `
                <div class="modal-content" style="max-width: 420px;">
                    <div class="modal-header">
                        <h3>Load Annotation File</h3>
                        <button class="modal-close">&times;</button>
                    </div>
                    <div class="modal-body">
                        <p>Choose how to load the annotation file:</p>
                    </div>
                    <div class="modal-footer">
                        <button id="annotationLoadMergeBtn" class="btn btn-primary">
                            <i class="fas fa-plus"></i> Merge into current annotations
                        </button>
                        <button id="annotationLoadNewBtn" class="btn btn-secondary">
                            <i class="fas fa-file"></i> Load as new track
                        </button>
                    </div>
                </div>
            `;
      document.body.appendChild(modal);

      modal
        .querySelector('#annotationLoadMergeBtn')
        .addEventListener('click', () => this._finishAnnotationLoadChoice(true));
      modal
        .querySelector('#annotationLoadNewBtn')
        .addEventListener('click', () => this._finishAnnotationLoadChoice(false));
      modal.querySelectorAll('.modal-close').forEach(btn => {
        btn.addEventListener('click', () => this._finishAnnotationLoadChoice(null));
      });
    }

    this._annotationLoadChoiceCallback = onChoice;
    modal.classList.add('show');
  }

  _finishAnnotationLoadChoice(mergeWithExisting) {
    const modal = document.getElementById('annotationLoadChoiceModal');
    if (modal) {
      modal.classList.remove('show');
    }
    const callback = this._annotationLoadChoiceCallback;
    this._annotationLoadChoiceCallback = null;
    if (typeof callback === 'function') {
      callback(mergeWithExisting);
    }
  }

  updateStatus(message, options = {}) {
    const normalizedOptions =
      typeof options === 'string'
        ? {
            highlight: options === 'error' || options === 'warning' || options === 'warn' || options === 'success',
            color:
              options === 'error'
                ? '#ef4444'
                : options === 'warning' || options === 'warn'
                  ? '#d97706'
                  : options === 'success'
                    ? '#10b981'
                    : undefined,
            duration: options === 'error' ? 5000 : 3500,
          }
        : options && typeof options === 'object'
          ? options
          : {};

    // Wait for DOM to be ready if not available immediately
    const tryUpdateStatus = () => {
      const statusElement = document.getElementById('statusText');
      if (statusElement) {
        const previous = this.statusMessage;
        const current = { source: String(message ?? ''), values: normalizedOptions.values };
        const original = previous?.restoreTo ?? previous ?? { source: 'Ready' };
        if (normalizedOptions.restore && normalizedOptions.highlight) current.restoreTo = original;
        const render = entry => {
          this.statusMessage = entry;
          const i18n = window.i18nManager;
          if (i18n) i18n.bindMessage(statusElement, entry.source, entry.values);
          else {
            statusElement.textContent = entry.source.replace(/\{\{(\w+)\}\}/g, (match, name) =>
              String(entry.values?.[name] ?? match)
            );
          }
        };
        render(current);

        // Handle highlighting options
        if (normalizedOptions.highlight) {
          // Apply bright color styling for highlighted messages
          statusElement.style.color = normalizedOptions.color || '#4CAF50'; // Default to bright green
          statusElement.style.fontWeight = 'bold';
          statusElement.style.transition = 'color 0.3s ease, font-weight 0.3s ease';

          // Auto-remove highlighting after specified duration
          const duration = normalizedOptions.duration || 3000;
          setTimeout(() => {
            if (statusElement.parentNode && this.statusMessage === current) {
              // Check if element still exists
              statusElement.style.color = ''; // Reset to default
              statusElement.style.fontWeight = '';
              statusElement.style.transition = '';

              // Restore text if requested and it hasn't been changed by something else
              if (current.restoreTo) render(current.restoreTo);
            }
          }, duration);
        } else {
          // Reset any previous highlighting
          statusElement.style.color = '';
          statusElement.style.fontWeight = '';
          statusElement.style.transition = '';
        }
        return true;
      }
      return false;
    };

    // Try immediately first
    if (!tryUpdateStatus()) {
      // If element not found, try multiple fallback strategies
      let retryCount = 0;
      const maxRetries = 5;

      const retryUpdate = () => {
        retryCount++;
        setTimeout(() => {
          if (!tryUpdateStatus() && retryCount < maxRetries) {
            retryUpdate();
          } else if (retryCount >= maxRetries) {
            // Final fallback: create a temporary notification if highlighting is enabled
            if (options.highlight) {
              this.showTemporaryNotification(message, options);
            } else {
              console.log(`[STATUS] ${message}`);
            }
          }
        }, 50 * retryCount); // Exponential backoff
      };

      retryUpdate();
    }
  }

  // Fallback notification system for when statusText is not available
  showTemporaryNotification(message, options = {}) {
    // Create a temporary notification element
    const notification = document.createElement('div');
    notification.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            background: ${options.color || '#4CAF50'};
            color: white;
            padding: 12px 20px;
            border-radius: 6px;
            font-weight: bold;
            font-size: 14px;
            z-index: 10000;
            box-shadow: 0 4px 12px rgba(0,0,0,0.3);
            animation: slideInRight 0.3s ease-out;
            max-width: 400px;
            word-wrap: break-word;
        `;

    // Add animation styles if not already present
    if (!document.getElementById('notification-styles')) {
      const styles = document.createElement('style');
      styles.id = 'notification-styles';
      styles.textContent = `
                @keyframes slideInRight {
                    from { transform: translateX(100%); opacity: 0; }
                    to { transform: translateX(0); opacity: 1; }
                }
                @keyframes slideOutRight {
                    from { transform: translateX(0); opacity: 1; }
                    to { transform: translateX(100%); opacity: 0; }
                }
            `;
      document.head.appendChild(styles);
    }

    notification.textContent = message;
    window.i18nManager?.bindMessage(notification, String(message ?? ''), options.values);
    document.body.appendChild(notification);

    // Auto-remove after duration
    const duration = options.duration || 3000;
    setTimeout(() => {
      notification.style.animation = 'slideOutRight 0.3s ease-in';
      setTimeout(() => {
        if (notification.parentNode) {
          notification.parentNode.removeChild(notification);
        }
      }, 300);
    }, duration);

    console.log(`[NOTIFICATION] ${message}`);
  }

  showLoading(show) {
    const overlay = document.getElementById('loadingOverlay');
    if (overlay) {
      overlay.style.display = show ? 'flex' : 'none';
    }
  }

  handleWindowResize() {
    // Debounce resize events to avoid excessive refreshing
    if (this.resizeTimeout) {
      clearTimeout(this.resizeTimeout);
    }

    this.resizeTimeout = setTimeout(() => {
      this.performWindowResize();
    }, 100); // Wait 100ms after resize stops
  }

  performWindowResize() {
    console.log('🔄 Handling window resize - using unified refresh');

    // Use the unified refresh function from TrackRenderer for consistency
    if (this.genomeBrowser.trackRenderer && this.genomeBrowser.trackRenderer.refreshViewAfterSettingsChange) {
      this.genomeBrowser.trackRenderer.refreshViewAfterSettingsChange();
    } else {
      // Fallback to original logic if unified function is not available
      console.log('⚠️ Unified refresh not available, using fallback logic');

      // Recalculate sequence display if visible
      const currentChr = document.getElementById('chromosomeSelect').value;
      if (currentChr && this.genomeBrowser.currentSequence && this.genomeBrowser.currentSequence[currentChr]) {
        this.genomeBrowser.handleBottomSequencePanel?.(currentChr, this.genomeBrowser.currentSequence[currentChr]);
      }
      if (this.genomeBrowser.plasmidView?.active) return;

      // Refresh all SVG-based tracks to prevent text stretching
      this.refreshSVGTracks();

      // CRITICAL FIX: Recalculate canvas-based track widths after splitter resize
      this.recalculateCanvasTrackWidths();

      // Update genome navigation bar if exists
      if (this.genomeBrowser.genomeNavigationBar) {
        this.genomeBrowser.genomeNavigationBar.resizeCanvas();
        this.genomeBrowser.genomeNavigationBar.draw();
      }
    }
  }

  /**
   * Recalculate canvas-based track widths after container width changes (e.g., splitter move)
   * This fixes the issue where coverage visualization becomes too narrow after splitter adjustment
   * CRITICAL FIX: Now properly updates both Canvas renderer internal widths and SVG viewBox dimensions
   */
  recalculateCanvasTrackWidths() {
    console.log('📐 [UIManager] Starting canvas track width recalculation after splitter adjustment');

    // CRITICAL FIX: Update SVG reads tracks with new viewBox width
    const readsSvgs = document.querySelectorAll('.reads-svg-container');
    readsSvgs.forEach(svg => {
      const trackContent = svg.closest('.track-content');
      if (trackContent) {
        // Force layout calculation
        trackContent.style.width = '100%';
        const newContainerWidth = trackContent.getBoundingClientRect().width || trackContent.offsetWidth || 800;

        // Get current SVG height from viewBox
        const viewBox = svg.getAttribute('viewBox') || '0 0 800 150';
        const viewBoxParts = viewBox.split(' ');
        const svgHeight = viewBoxParts.length >= 4 ? parseFloat(viewBoxParts[3]) : 150;

        // Update viewBox with new width
        svg.setAttribute('viewBox', `0 0 ${newContainerWidth} ${svgHeight}`);
        console.log('📊 Updated reads SVG viewBox width:', newContainerWidth);
      }
    });

    // Update coverage visualization SVG widths
    const coverageElements = document.querySelectorAll('.coverage-visualization svg');
    coverageElements.forEach(svg => {
      const container = svg.closest('.coverage-visualization');
      if (container) {
        const newWidth = container.offsetWidth;
        console.log('📊 Updating coverage visualization width:', newWidth);
        svg.setAttribute('width', newWidth);
      }
    });

    // CRITICAL FIX: Call updateWidth() on all CanvasReadsRenderer instances to recalculate their internal widths
    if (typeof window !== 'undefined' && window.canvasReadsRenderers) {
      console.log('🎨 Found', window.canvasReadsRenderers.length, 'Canvas reads renderers to update');
      window.canvasReadsRenderers.forEach(renderer => {
        if (renderer && typeof renderer.updateWidth === 'function') {
          renderer.updateWidth();
        }
      });
    }

    // Trigger re-render for any CanvasSequenceRenderer instances
    if (typeof window !== 'undefined' && window.canvasSequenceRenderers) {
      window.canvasSequenceRenderers.forEach(renderer => {
        if (renderer && renderer.recalculateLayout) {
          renderer.recalculateLayout();
        }
      });
    }

    console.log('✅ Canvas track width recalculation completed');
  }

  /**
   * Refresh all SVG-based tracks to recalculate proper dimensions
   * This prevents gene text from stretching when window size changes
   */
  refreshSVGTracks() {
    const currentChr = document.getElementById('chromosomeSelect').value;
    if (!currentChr || !this.genomeBrowser.currentSequence || !this.genomeBrowser.currentSequence[currentChr]) {
      console.log('⚠️ No current chromosome/sequence, skipping SVG refresh');
      return;
    }

    const sequence = this.genomeBrowser.currentSequence[currentChr];
    const annotations = this.genomeBrowser.currentAnnotations[currentChr] || [];
    const operons = this.genomeBrowser.operons || [];

    console.log(
      '🔄 Refreshing SVG tracks for chromosome:',
      currentChr,
      '| Viewport:',
      this.genomeBrowser.currentPosition.start,
      '-',
      this.genomeBrowser.currentPosition.end
    );

    // Refresh gene track if visible
    if (this.genomeBrowser.visibleTracks.has('genes') && annotations.length > 0) {
      this.refreshGeneTrackSVG(currentChr, sequence, annotations, operons);
    }

    if (this.genomeBrowser.visibleTracks.has('primers')) {
      this.refreshPrimerTrackSVG(currentChr);
    }

    // Refresh reads track if visible
    if (this.genomeBrowser.visibleTracks.has('reads')) {
      this.refreshReadsTrackSVG(currentChr);
    }

    // Refresh other SVG-based tracks as needed
    this.refreshOtherSVGTracks(currentChr, sequence);

    console.log('✅ SVG tracks refresh completed');
  }

  /**
   * Refresh the gene track SVG to prevent text stretching
   */
  refreshGeneTrackSVG(chromosome, sequence, annotations, operons) {
    const geneTrack = document.querySelector('.gene-track');
    if (!geneTrack) return;

    const trackContent = geneTrack.querySelector('.track-content');
    if (!trackContent) return;

    // Get current viewport
    const viewport = {
      start: this.genomeBrowser.currentPosition.start,
      end: this.genomeBrowser.currentPosition.end,
      range: this.genomeBrowser.currentPosition.end - this.genomeBrowser.currentPosition.start,
    };

    // Filter visible genes
    const visibleGenes = annotations.filter(gene => {
      return (
        this.genomeBrowser.shouldShowGeneType(gene.type) && gene.end >= viewport.start && gene.start <= viewport.end
      );
    });

    if (visibleGenes.length === 0) return;

    // Clear existing content
    trackContent.innerHTML = '';

    // Get current gene track settings
    const geneSettings = this.genomeBrowser.trackRenderer.getGeneTrackSettings?.() || {};

    // Re-render the gene track with proper SVG dimensions
    this.genomeBrowser.trackRenderer.renderGeneElements(trackContent, visibleGenes, viewport, operons, geneSettings);

    console.log('🧬 Gene track SVG refreshed with', visibleGenes.length, 'genes');
  }

  refreshPrimerTrackSVG(chromosome) {
    const primerTrack = document.querySelector('.primer-track');
    if (!primerTrack) return;

    const trackContent = primerTrack.querySelector('.track-content');
    if (!trackContent) return;

    const primerElement = this.genomeBrowser.trackRenderer.createPrimerTrack(chromosome);
    const primerContent = primerElement?.querySelector('.track-content');
    if (!primerContent) return;

    this.genomeBrowser.trackRenderer.adoptPrimerTrackContent(trackContent, primerContent);
    console.log('🧬 Primer track SVG refreshed');
  }

  /**
   * Refresh the reads track SVG if present
   */
  refreshReadsTrackSVG(chromosome) {
    const readsTrack = document.querySelector('.reads-track');
    if (!readsTrack) return;

    const trackContent = readsTrack.querySelector('.track-content');
    if (!trackContent) return;

    // Check if reads data exists for this chromosome
    const readsData = this.genomeBrowser.currentReads[chromosome];
    if (!readsData || readsData.length === 0) return;

    // Get current viewport
    const viewport = {
      start: this.genomeBrowser.currentPosition.start,
      end: this.genomeBrowser.currentPosition.end,
      range: this.genomeBrowser.currentPosition.end - this.genomeBrowser.currentPosition.start,
    };

    // Re-render reads track
    const visibleReads = readsData.filter(read => read.end >= viewport.start && read.start <= viewport.end);

    if (visibleReads.length > 0) {
      trackContent.innerHTML = '';
      this.genomeBrowser.trackRenderer.renderReadsTrack(trackContent, visibleReads, viewport);
      console.log('📊 Reads track SVG refreshed with', visibleReads.length, 'reads');
    }
  }

  /**
   * Refresh other SVG-based tracks (GC content, WIG tracks, etc.)
   */
  refreshOtherSVGTracks(chromosome, sequence) {
    // Refresh GC track if visible
    if (this.genomeBrowser.visibleTracks.has('gc') && sequence) {
      const gcTrack = document.querySelector('.gc-track');
      if (gcTrack) {
        const trackContent = gcTrack.querySelector('.track-content');
        if (trackContent) {
          // Clear and re-render GC track
          trackContent.innerHTML = '';
          this.genomeBrowser.trackRenderer.createGCTrack(chromosome, sequence);
          console.log('📈 GC track SVG refreshed');
        }
      }
    }

    // Refresh WIG tracks if present
    const wigTracks = document.querySelectorAll('.wig-track');
    wigTracks.forEach(wigTrack => {
      const trackContent = wigTrack.querySelector('.track-content');
      if (trackContent) {
        const trackName = wigTrack.getAttribute('data-track-name');
        if (trackName) {
          // Re-render WIG track SVG
          this.refreshWIGTrackSVG(wigTrack, trackName, chromosome);
        }
      }
    });
  }

  /**
   * Refresh a specific WIG track SVG
   */
  refreshWIGTrackSVG(wigTrackElement, trackName, chromosome) {
    const trackContent = wigTrackElement.querySelector('.track-content');
    if (!trackContent) return;

    // Get WIG data for this track
    const wigData = this.genomeBrowser.currentWIGData?.[chromosome]?.[trackName];
    if (!wigData) return;

    // Get current viewport
    const viewport = {
      start: this.genomeBrowser.currentPosition.start,
      end: this.genomeBrowser.currentPosition.end,
      range: this.genomeBrowser.currentPosition.end - this.genomeBrowser.currentPosition.start,
    };

    // Filter visible data points
    const visibleData = wigData.filter(point => point.end >= viewport.start && point.start <= viewport.start);

    if (visibleData.length > 0) {
      // Clear existing SVG
      const existingSvg = trackContent.querySelector('svg');
      if (existingSvg) {
        existingSvg.remove();
      }

      // Re-create SVG with proper dimensions
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.style.cssText = `
                width: 100%;
                height: 100%;
                display: block;
            `;

      // Re-render WIG visualization
      this.genomeBrowser.trackRenderer.createWIGVisualization?.(svg, visibleData, viewport, wigData.color || '#3498db');

      trackContent.appendChild(svg);
      console.log('📊 WIG track', trackName, 'SVG refreshed');
    }
  }

  initializeSidebarSplitter() {
    const splitter = document.getElementById('sidebarSplitter');
    const sidebar = document.getElementById('sidebar');
    if (!splitter || !sidebar) return;

    const main = sidebar.closest('.main-content');
    const defaultWidth = window.SidebarPreferences?.DEFAULT_WIDTH || 300;
    const minWidth = window.SidebarPreferences?.MIN_WIDTH || 200;
    const maxCap = window.SidebarPreferences?.MAX_WIDTH || 600;
    const widthDirection = () => (main?.dataset.sidebarSide === 'right' ? -1 : 1);
    const maxWidth = () => {
      const viewport = this.getSidebarViewportWidth();
      return Math.max(minWidth, Math.min(maxCap, Math.floor(viewport * 0.5)));
    };
    const setWidth = (width, max) => {
      const constrained = Math.round(Math.max(minWidth, Math.min(max, width)));
      sidebar.style.width = `${constrained}px`;
      this.updateSidebarWidthTier(sidebar, constrained);
      return constrained;
    };
    const saveWidth = () => {
      const widthValue = parseInt(sidebar.style.width, 10);
      this.desiredSidebarWidth = widthValue;
      sidebar.dataset.previousWidth = sidebar.style.width;
      localStorage.setItem('sidebarWidth', sidebar.style.width);
      this.rememberSidebar({ width: widthValue });
      window.dispatchEvent(new Event('resize'));
    };

    this.bindSplitterDrag(
      splitter,
      () => {
        if (sidebar.classList.contains('collapsed')) return null;
        const start = sidebar.offsetWidth;
        const max = maxWidth();
        const direction = widthDirection();
        return { vertical: true, resize: delta => setWidth(start + direction * delta, max) };
      },
      saveWidth
    );

    const resetWidth = () => {
      if (sidebar.classList.contains('collapsed')) return;
      setWidth(defaultWidth, maxWidth());
      saveWidth();
    };

    splitter.addEventListener('dblclick', resetWidth);
    splitter.tabIndex = 0;
    splitter.setAttribute('role', 'separator');
    splitter.setAttribute('aria-orientation', 'vertical');
    splitter.setAttribute('aria-controls', sidebar.id);
    splitter.setAttribute('aria-label', 'Resize sidebar');
    splitter.setAttribute('data-i18n-copy-attrs', 'aria-label');
    splitter.addEventListener('keydown', event => {
      if (event.target !== splitter || sidebar.classList.contains('collapsed')) return;
      if (event.key === 'Home') {
        resetWidth();
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const delta = event.key === 'ArrowLeft' ? -10 : 10;
        setWidth(sidebar.offsetWidth + widthDirection() * delta, maxWidth());
        saveWidth();
      } else {
        return;
      }
      event.preventDefault();
    });

    if (!this.sidebarPrefs && !this.genomeBrowser.isSettingsDocument) this.restoreSidebarWidth();

    const syncResponsiveWidth = () => {
      if (splitter.classList.contains('resizing')) return;
      this.applyEffectiveSidebarWidth(this.getDesiredSidebarWidth(sidebar));
    };

    window.addEventListener('resize', syncResponsiveWidth);
    if (typeof ResizeObserver !== 'undefined' && main) {
      this._sidebarViewportObserver?.disconnect();
      this._sidebarViewportObserver = new ResizeObserver(syncResponsiveWidth);
      this._sidebarViewportObserver.observe(main);
    }
  }

  // Restore sidebar width from localStorage without mutating the user's desired preference
  restoreSidebarWidth() {
    const savedWidth = localStorage.getItem('sidebarWidth');
    const sidebar = document.getElementById('sidebar');

    if (savedWidth && sidebar) {
      const width = parseInt(savedWidth, 10);
      if (!Number.isFinite(width)) {
        localStorage.removeItem('sidebarWidth');
        return;
      }
      this.desiredSidebarWidth = width;
      this.applyEffectiveSidebarWidth(width);
    }
  }
}

// Export for use in other modules
if (typeof window !== 'undefined') {
  window.UIManager = UIManager;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = UIManager;
}
