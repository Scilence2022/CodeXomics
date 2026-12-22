class TrackSettingsTemplates {
  /**
   * Create genes track settings content
   */
  static createGenesSettingsContent(trackRenderer, settings) {
    const autoNavigate = settings.autoScrollBottomSequenceOnGeneSelect !== false;
    const smoothNearby = settings.bottomSequenceScrollMode === 'smooth-nearby';
    return `
            <div class="genes-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="genes-display" data-i18n-copy>
                        <i class="fas fa-desktop"></i> Display
                    </button>
                    <button class="tab-button" data-tab="genes-highlight" data-i18n-copy>
                        <i class="fas fa-highlighter"></i> Highlight
                    </button>
                    <button class="tab-button" data-tab="genes-interaction" data-i18n-copy>
                        <i class="fas fa-hand-pointer"></i> Interaction
                    </button>
                    <button class="tab-button" data-tab="genes-visuals" data-i18n-copy>
                        <i class="fas fa-palette"></i> Visuals
                    </button>
                    <button class="tab-button" data-tab="genes-restriction" data-i18n-copy>
                        <i class="fas fa-cut"></i> Restriction Sites
                    </button>
                </div>

                <div class="llm-provider-config">
                    <!-- DISPLAY TAB -->
                    <div class="tab-content active" id="genes-display-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Display Options</h4>
                            <div class="form-group">
                                <label for="genesRenderingMode" data-i18n-copy>Rendering Mode:</label>
                                <select id="genesRenderingMode" class="form-select">
                                    <option value="svg" ${settings.renderingMode === 'svg' ? 'selected' : ''} data-i18n-copy>SVG (Default)</option>
                                    <option value="canvas" ${settings.renderingMode === 'canvas' ? 'selected' : ''} data-i18n-copy>Canvas (Better Performance)</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Canvas mode offers improved performance for large datasets.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesLayoutMode" data-i18n-copy>Layout Mode:</label>
                                <select id="genesLayoutMode" class="form-select">
                                    <option value="packed" ${trackRenderer.normalizeLayoutMode(settings.layoutMode) === 'packed' ? 'selected' : ''} data-i18n-copy>Packed Rows</option>
                                    <option value="singleRow" ${trackRenderer.normalizeLayoutMode(settings.layoutMode) === 'singleRow' ? 'selected' : ''} data-i18n-copy>Single Row</option>
                                    <option value="groupByType" ${trackRenderer.normalizeLayoutMode(settings.layoutMode) === 'groupByType' ? 'selected' : ''} data-i18n-copy>Group by Type</option>
                                </select>
                                <div class="help-text" data-i18n-copy>"Packed Rows": Features fill the first row, overflowing to additional rows only where they overlap. "Single Row": All features on one row, overlaps allowed. "Group by Type": One row per feature type, overlaps allowed.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesMaxRows" data-i18n-copy>Maximal rows for displaying features:</label>
                                <input type="number" id="genesMaxRows" class="form-input" min="1" max="20" value="${settings.maxRows || 6}">
                                <div class="help-text" data-i18n-copy>Limits the number of rows shown. Features beyond this limit will be hidden or merged depending on the layout mode.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="genesShowOperonsSameRow" ${settings.showOperonsSameRow ? 'checked' : ''}>
                                    Group genes in the same operon
                                </label>
                                <div class="help-text" data-i18n-copy>When enabled, genes belonging to the same operon will be grouped together in the same row when possible (in Compact mode).</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="genesShowSequence" ${settings.showSequence ? 'checked' : ''}>
                                    Show reference sequence
                                </label>
                                <div class="help-text" data-i18n-copy>When enabled, displays the reference sequence between the secondary ruler and gene elements for better context.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesSequenceHeight" data-i18n-copy>Reference Sequence Height (px):</label>
                                <input type="number" id="genesSequenceHeight" class="form-input" min="15" max="50" value="${settings.sequenceHeight || 25}" ${settings.showSequence ? '' : 'disabled'}>
                                <div class="help-text" data-i18n-copy>Height of the reference sequence display area.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="genesCircularMode" ${settings.circularMode ? 'checked' : ''}>
                                    Enable circular browsing mode
                                </label>
                                <div class="help-text" data-i18n-copy>When enabled, enables wraparound navigation for circular genomes (e.g., plasmids, bacterial chromosomes).</div>
                            </div>
                        </div>
                    </div>

                    <!-- HIGHLIGHT TAB -->
                    <div class="tab-content" id="genes-highlight-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Gene Selection Highlight</h4>
                            <div class="form-group">
                                <label for="genesHighlightEffect" data-i18n-copy>Highlight Effect:</label>
                                <select id="genesHighlightEffect" class="form-select">
                                    <option value="pulse" ${settings.highlightEffect === 'pulse' ? 'selected' : ''} data-i18n-copy>Breathing Pulse (Default)</option>
                                    <option value="border" ${settings.highlightEffect === 'border' ? 'selected' : ''} data-i18n-copy>Border Thickening</option>
                                    <option value="both" ${settings.highlightEffect === 'both' ? 'selected' : ''} data-i18n-copy>Both Effects</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Choose the visual effect when a gene is selected. "Breathing Pulse" creates a pulsing glow effect, "Border Thickening" creates a thick animated border, and "Both" combines both effects.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="genesAutoHighlightSequence" ${settings.autoHighlightSequence !== false ? 'checked' : ''}>
                                    Auto-highlight sequence region when gene is selected
                                </label>
                                <div class="help-text" data-i18n-copy>When enabled, automatically highlights the corresponding sequence region in the reference sequence when a gene is selected.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesBottomSequenceNavigation" data-i18n-copy>Bottom Sequence Track navigation</label>
                                <select id="genesBottomSequenceNavigation" class="form-select">
                                    <option value="instant" ${autoNavigate && !smoothNearby ? 'selected' : ''} data-i18n-copy>Jump directly (Default)</option>
                                    <option value="smooth-nearby" ${autoNavigate && smoothNearby ? 'selected' : ''} data-i18n-copy>Smooth scroll for nearby selections</option>
                                    <option value="off" ${!autoNavigate ? 'selected' : ''} data-i18n-copy>Off</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Applies when you click a gene or primer in its track. Smooth scrolling covers up to one screen of travel. Farther targets jump directly.</div>
                            </div>
                        </div>
                    </div>

                    <!-- INTERACTION TAB -->
                    <div class="tab-content" id="genes-interaction-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Interactive Features</h4>
                            <div class="form-group">
                                <label for="genesWheelZoomSensitivity" data-i18n-copy>Wheel Zoom Sensitivity:</label>
                                <input type="range" id="genesWheelZoomSensitivity" class="form-range" min="0.01" max="0.5" step="0.01" value="${settings.wheelZoomSensitivity || 0.1}">
                                <div class="range-display" data-i18n-copy>Current: <span id="genesWheelZoomSensitivityValue">${settings.wheelZoomSensitivity || 0.1}</span></div>
                                <div class="help-text" data-i18n-copy>Adjust mouse wheel zoom sensitivity when cursor is over the Genes track. Lower values = slower zoom, higher values = faster zoom. (0.01 = very slow, 0.5 = very fast)</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="genesOverrideGlobalZoom" ${settings.overrideGlobalZoom ? 'checked' : ''}>
                                    Override Global Zoom Settings
                                </label>
                                <div class="help-text" data-i18n-copy>When enabled, the Genes track will use its own zoom sensitivity instead of the global wheel zoom settings when the cursor is over this track.</div>
                            </div>
                        </div>
                    </div>

                    <!-- VISUALS TAB -->
                    <div class="tab-content" id="genes-visuals-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Visual Settings</h4>
                            <div class="form-group">
                                <label for="genesTrackHeight" data-i18n-copy>Track Height (px):</label>
                                <input type="number" id="genesTrackHeight" class="form-input" min="60" max="400" value="${settings.height || 120}">
                            </div>
                            <div class="form-group">
                                <label for="genesGeneHeight" data-i18n-copy>Gene Element Height (px):</label>
                                <input type="number" id="genesGeneHeight" class="form-input" min="12" max="60" value="${settings.geneHeight || 24}">
                                <div class="help-text" data-i18n-copy>Height of individual gene elements. Affects spacing between gene rows.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesFontSize" data-i18n-copy>Gene Name Font Size (px):</label>
                                <input type="number" id="genesFontSize" class="form-input" min="8" max="48" value="${settings.fontSize || 24}">
                                <div class="help-text" data-i18n-copy>Font size for gene names and labels.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesGeneNameColor" data-i18n-copy>Gene Name Color:</label>
                                <input type="color" id="genesGeneNameColor" value="${settings.geneNameColor || '#333333'}">
                                <div class="help-text" data-i18n-copy>Color of the gene name text labels.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesMaxBorderWidth" data-i18n-copy>Maximum Border Width (px):</label>
                                <input type="number" id="genesMaxBorderWidth" class="form-input" min="0.5" max="5" step="0.1" value="${settings.maxBorderWidth !== undefined ? settings.maxBorderWidth : 1}">
                                <div class="help-text" data-i18n-copy>Maximum thickness of gene borders when zoomed in.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesFontFamily" data-i18n-copy>Gene Name Font Family:</label>
                                <select id="genesFontFamily" class="form-select">
                                    <option value="Arial, sans-serif" ${(settings.fontFamily || 'Arial, sans-serif') === 'Arial, sans-serif' ? 'selected' : ''}>Arial</option>
                                    <option value="Inter, sans-serif" ${(settings.fontFamily || 'Arial, sans-serif') === 'Inter, sans-serif' ? 'selected' : ''}>Inter</option>
                                    <option value="Helvetica, sans-serif" ${(settings.fontFamily || 'Arial, sans-serif') === 'Helvetica, sans-serif' ? 'selected' : ''}>Helvetica</option>
                                    <option value="monospace" ${(settings.fontFamily || 'Arial, sans-serif') === 'monospace' ? 'selected' : ''} data-i18n-copy>Monospace</option>
                                    <option value="Georgia, serif" ${(settings.fontFamily || 'Arial, sans-serif') === 'Georgia, serif' ? 'selected' : ''}>Georgia</option>
                                </select>
                            </div>
                        </div>
                    </div>

                    <!-- RESTRICTION SITES TAB -->
                    <div class="tab-content" id="genes-restriction-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Restriction Enzyme Visualization</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="genesShowRestrictionSites" ${settings.showRestrictionSites ? 'checked' : ''}>
                                    Show restriction enzyme sites on Gene Track
                                </label>
                                <div class="help-text" data-i18n-copy>Displays cut sites in a dedicated strip above gene rows when zoomed within the maximum visible window.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesRestrictionEnzymeSet" data-i18n-copy>Enzyme Set:</label>
                                <select id="genesRestrictionEnzymeSet" class="form-select">
                                    <option value="unique-six-plus" ${(settings.restrictionEnzymeSet || 'unique-six-plus') === 'unique-six-plus' ? 'selected' : ''} data-i18n-copy>Unique 6+ in View</option>
                                    <option value="unique-cutters" ${settings.restrictionEnzymeSet === 'unique-cutters' ? 'selected' : ''} data-i18n-copy>Unique in View</option>
                                    <option value="unique-dual" ${settings.restrictionEnzymeSet === 'unique-dual' ? 'selected' : ''} data-i18n-copy>Unique &amp; Dual in View</option>
                                    <option value="eight-plus" ${settings.restrictionEnzymeSet === 'eight-plus' ? 'selected' : ''} data-i18n-copy>8+ Rare Cutters</option>
                                    <option value="six-plus" ${settings.restrictionEnzymeSet === 'six-plus' ? 'selected' : ''} data-i18n-copy>6+ Cutters</option>
                                    <option value="type-iis" ${settings.restrictionEnzymeSet === 'type-iis' ? 'selected' : ''} data-i18n-copy>Type IIS Enzymes</option>
                                    <option value="nicking" ${settings.restrictionEnzymeSet === 'nicking' ? 'selected' : ''} data-i18n-copy>Nicking Endonucleases</option>
                                    <option value="nonredundant-commercial" ${settings.restrictionEnzymeSet === 'nonredundant-commercial' ? 'selected' : ''} data-i18n-copy>Nonredundant Commercial</option>
                                    <option value="all-commercial" ${settings.restrictionEnzymeSet === 'all-commercial' ? 'selected' : ''} data-i18n-copy>All Commercial</option>
                                    <option value="neb" ${settings.restrictionEnzymeSet === 'neb' ? 'selected' : ''} data-i18n-copy>New England Biolabs</option>
                                    <option value="thermo-fisher" ${settings.restrictionEnzymeSet === 'thermo-fisher' ? 'selected' : ''} data-i18n-copy>Thermo Fisher (Fermentas)</option>
                                    <option value="custom" ${settings.restrictionEnzymeSet === 'custom' ? 'selected' : ''} data-i18n-copy>Custom Enzymes</option>
                                </select>
                            </div>
                            <div class="form-group">
                                <label for="genesRestrictionMaxWindowBp" data-i18n-copy>Max Visible Window (Large Genome Guard):</label>
                                <select id="genesRestrictionMaxWindowBp" class="form-select">
                                    <option value="10000" ${Number(settings.restrictionMaxWindowBp ?? 50000) === 10000 ? 'selected' : ''}>10 kb</option>
                                    <option value="25000" ${Number(settings.restrictionMaxWindowBp ?? 50000) === 25000 ? 'selected' : ''}>25 kb</option>
                                    <option value="50000" ${Number(settings.restrictionMaxWindowBp ?? 50000) === 50000 ? 'selected' : ''} data-i18n-copy>50 kb (Default)</option>
                                    <option value="100000" ${Number(settings.restrictionMaxWindowBp ?? 50000) === 100000 ? 'selected' : ''}>100 kb</option>
                                    <option value="250000" ${Number(settings.restrictionMaxWindowBp ?? 50000) === 250000 ? 'selected' : ''}>250 kb</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Scanning is automatically skipped when zoomed out wider than this window to keep large chromosomes fast.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesRestrictionMaxSites" data-i18n-copy>Max Sites Displayed in View:</label>
                                <select id="genesRestrictionMaxSites" class="form-select">
                                    <option value="40" ${Number(settings.restrictionMaxSites ?? 80) === 40 ? 'selected' : ''}>40</option>
                                    <option value="80" ${Number(settings.restrictionMaxSites ?? 80) === 80 ? 'selected' : ''} data-i18n-copy>80 (Default)</option>
                                    <option value="150" ${Number(settings.restrictionMaxSites ?? 80) === 150 ? 'selected' : ''}>150</option>
                                    <option value="300" ${Number(settings.restrictionMaxSites ?? 80) === 300 ? 'selected' : ''}>300</option>
                                </select>
                                <div class="help-text" data-i18n-copy>When more sites exist in the viewport, unique-in-view and longer recognition sites are prioritized.</div>
                            </div>
                            <div class="form-group">
                                <label for="genesRestrictionMinLength" data-i18n-copy>Minimum Recognition Length:</label>
                                <select id="genesRestrictionMinLength" class="form-select">
                                    <option value="4" ${Number(settings.restrictionMinLength ?? 6) === 4 ? 'selected' : ''} data-i18n-copy>4+ bp (All)</option>
                                    <option value="5" ${Number(settings.restrictionMinLength ?? 6) === 5 ? 'selected' : ''} data-i18n-copy>5+ bp</option>
                                    <option value="6" ${Number(settings.restrictionMinLength ?? 6) === 6 ? 'selected' : ''} data-i18n-copy>6+ bp (Default)</option>
                                    <option value="8" ${Number(settings.restrictionMinLength ?? 6) === 8 ? 'selected' : ''} data-i18n-copy>8+ bp (Rare cutters)</option>
                                </select>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="genesRestrictionShowLabels" ${settings.restrictionShowLabels !== false ? 'checked' : ''}>
                                    Show enzyme labels above cut ticks
                                </label>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="genesRestrictionHideDegenerate" ${settings.restrictionHideDegenerate ? 'checked' : ''}>
                                    Hide degenerate (IUPAC) recognition sites
                                </label>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
  }

  /**
   * Create GC track settings content
   */
  static createGCSettingsContent(settings) {
    return `
            <div class="gc-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="gc-colors" data-i18n-copy>
                        <i class="fas fa-palette"></i> Colors
                    </button>
                    <button class="tab-button" data-tab="gc-display" data-i18n-copy>
                        <i class="fas fa-desktop"></i> Display
                    </button>
                </div>

                <div class="llm-provider-config">
                    <!-- COLORS TAB -->
                    <div class="tab-content active" id="gc-colors-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Colors & Styles</h4>
                            <div class="form-group">
                                <label for="gcContentColor" data-i18n-copy>GC Content Color:</label>
                                <input type="color" id="gcContentColor" value="${settings.contentColor || '#3b82f6'}">
                            </div>
                            <div class="form-group">
                                <label for="gcSkewPositiveColor" data-i18n-copy>GC Skew Positive Color:</label>
                                <input type="color" id="gcSkewPositiveColor" value="${settings.skewPositiveColor || '#10b981'}">
                            </div>
                            <div class="form-group">
                                <label for="gcSkewNegativeColor" data-i18n-copy>GC Skew Negative Color:</label>
                                <input type="color" id="gcSkewNegativeColor" value="${settings.skewNegativeColor || '#ef4444'}">
                            </div>
                        </div>
                    </div>

                    <!-- DISPLAY TAB -->
                    <div class="tab-content" id="gc-display-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Display Settings</h4>
                            <div class="form-group">
                                <label for="gcLineWidth" data-i18n-copy>Line Width:</label>
                                <input type="number" id="gcLineWidth" class="form-input" min="1" max="5" step="0.5" value="${settings.lineWidth || 2}">
                            </div>
                            <div class="form-group">
                                <label for="gcTrackHeight" data-i18n-copy>Track Height (px):</label>
                                <input type="number" id="gcTrackHeight" class="form-input" min="80" max="300" value="${settings.height || 140}">
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
  }

  /**
   * Create actions track settings content
   */
  static createActionsSettingsContent(settings) {
    return `
            <div class="actions-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="actions-layout" data-i18n-copy>
                        <i class="fas fa-desktop"></i> Layout
                    </button>
                    <button class="tab-button" data-tab="actions-padding" data-i18n-copy>
                        <i class="fas fa-border-style"></i> Padding
                    </button>
                    <button class="tab-button" data-tab="actions-typography" data-i18n-copy>
                        <i class="fas fa-font"></i> Typography
                    </button>
                </div>

                <div class="llm-provider-config">
                    <!-- LAYOUT TAB -->
                    <div class="tab-content active" id="actions-layout-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Display Options</h4>
                            <div class="form-group">
                                <label for="actionsTrackHeight" data-i18n-copy>Track Height (px):</label>
                                <input type="number" id="actionsTrackHeight" class="form-input" min="60" max="300" value="${settings.height || 120}">
                                <div class="help-text" data-i18n-copy>Total height of the actions track container.</div>
                            </div>
                            <div class="form-group">
                                <label for="actionsActionHeight" data-i18n-copy>Action Element Height (px):</label>
                                <input type="number" id="actionsActionHeight" class="form-input" min="5" max="30" value="${settings.actionHeight || 10}">
                                <div class="help-text" data-i18n-copy>Height of each individual action element (marker/arrow).</div>
                            </div>
                            <div class="form-group">
                                <label for="actionsRowSpacing" data-i18n-copy>Row Spacing (px):</label>
                                <input type="number" id="actionsRowSpacing" class="form-input" min="0" max="10" value="${settings.rowSpacing || 2}">
                                <div class="help-text" data-i18n-copy>Vertical spacing between action rows.</div>
                            </div>
                        </div>
                    </div>

                    <!-- PADDING TAB -->
                    <div class="tab-content" id="actions-padding-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Padding & Layout</h4>
                            <div class="form-group">
                                <label for="actionsTopPadding" data-i18n-copy>Top Padding (px):</label>
                                <input type="number" id="actionsTopPadding" class="form-input" min="0" max="20" value="${settings.topPadding || 5}">
                                <div class="help-text" data-i18n-copy>Padding at the top of the track.</div>
                            </div>
                            <div class="form-group">
                                <label for="actionsBottomPadding" data-i18n-copy>Bottom Padding (px):</label>
                                <input type="number" id="actionsBottomPadding" class="form-input" min="0" max="20" value="${settings.bottomPadding || 5}">
                                <div class="help-text" data-i18n-copy>Padding at the bottom of the track.</div>
                            </div>
                        </div>
                    </div>

                    <!-- TYPOGRAPHY TAB -->
                    <div class="tab-content" id="actions-typography-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Text Settings</h4>
                            <div class="form-group">
                                <label for="actionsFontSize" data-i18n-copy>Font Size (px):</label>
                                <input type="number" id="actionsFontSize" class="form-input" min="8" max="16" value="${settings.fontSize || 10}">
                                <div class="help-text" data-i18n-copy>Font size for action labels and text.</div>
                            </div>
                            <div class="form-group">
                                <label for="actionsFontFamily" data-i18n-copy>Font Family:</label>
                                <select id="actionsFontFamily" class="form-select">
                                    <option value="Arial, sans-serif" ${(settings.fontFamily || 'Arial, sans-serif') === 'Arial, sans-serif' ? 'selected' : ''}>Arial</option>
                                    <option value="Helvetica, sans-serif" ${settings.fontFamily === 'Helvetica, sans-serif' ? 'selected' : ''}>Helvetica</option>
                                    <option value="monospace" ${settings.fontFamily === 'monospace' ? 'selected' : ''} data-i18n-copy>Monospace</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Font family for action text display.</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
  }

  /**
   * Create primers track settings content. The panel itself lives in
   * tracks/PrimerTrackSettingsPanel.js.
   */
  static createPrimersSettingsContent(trackRenderer, settings) {
    return PrimerTrackSettingsPanel.content(trackRenderer, settings);
  }

  /**
   * Create WIG tracks settings content
   */
  static createWIGTracksSettingsContent(trackRenderer, settings) {
    // Get current WIG tracks data
    const wigTracks = trackRenderer.genomeBrowser.currentWIGTracks || {};
    const trackCount = Object.keys(wigTracks).length;

    // Start building the settings HTML with tabs
    let html = `
            <div class="wig-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="wig-heights" data-i18n-copy>
                        <i class="fas fa-arrows-alt-v"></i> Heights
                    </button>
                    <button class="tab-button" data-tab="wig-layout" data-i18n-copy>
                        <i class="fas fa-columns"></i> Layout
                    </button>
                </div>

                <div class="llm-provider-config">
                    <!-- HEIGHTS TAB -->
                    <div class="tab-content active" id="wig-heights-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Track Heights</h4>
                            <p data-i18n-copy>Set individual heights for each WIG track. Changes will be applied immediately.</p>
                            <div class="wig-track-heights-container">
        `;

    // Add height controls for each WIG track
    Object.keys(wigTracks).forEach((trackName, index) => {
      const currentHeight = settings.trackHeights?.[trackName] || 30;
      const safeTrackName = trackRenderer.genomeBrowser.escapeHtml(trackName).replaceAll('"', '&quot;');
      html += `
                                <div class="form-group">
                                    <label for="wigTrackHeight-${index}">${safeTrackName} Height (px):</label>
                                    <input type="number"
                                           id="wigTrackHeight-${index}"
                                           class="form-input wig-track-height-input"
                                           data-track-name="${safeTrackName}"
                                           min="15"
                                           max="100"
                                           value="${currentHeight}">
                                    <div class="help-text">Height of the "${safeTrackName}" track visualization.</div>
                                </div>
                            `;
    });

    if (trackCount === 0) {
      html += `
                                <div class="form-group">
                                    <label for="wigDefaultTrackHeight" data-i18n-copy>Default Track Height (px):</label>
                                    <input type="number"
                                           id="wigDefaultTrackHeight"
                                           class="form-input"
                                           min="15"
                                           max="100"
                                           value="${settings.defaultTrackHeight || 30}">
                                    <div class="help-text" data-i18n-copy>Default height for new WIG tracks.</div>
                                </div>
                            `;
    }

    html += `
                            </div>
                        </div>
                    </div>

                    <!-- LAYOUT TAB -->
                    <div class="tab-content" id="wig-layout-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>General Settings</h4>
                            <div class="form-group">
                                <label for="wigTrackSpacing" data-i18n-copy>Track Spacing (px):</label>
                                <input type="number"
                                       id="wigTrackSpacing"
                                       class="form-input"
                                       min="0"
                                       max="20"
                                       value="${settings.trackSpacing || 5}">
                                <div class="help-text" data-i18n-copy>Space between WIG tracks.</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;

    return html;
  }

  /**
   * Create variants track settings content
   */
  static createVariantsSettingsContent(settings) {
    return `
            <div class="variants-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="variants-display" data-i18n-copy>
                        <i class="fas fa-desktop"></i> Display & Filter
                    </button>
                    <button class="tab-button" data-tab="variants-colors" data-i18n-copy>
                        <i class="fas fa-palette"></i> Colors
                    </button>
                    <button class="tab-button" data-tab="variants-multivcf" data-i18n-copy>
                        <i class="fas fa-layer-group"></i> Multi-VCF
                    </button>
                </div>
                <div class="llm-provider-config">
                    <!-- DISPLAY & FILTER TAB -->
                    <div class="tab-content active" id="variants-display-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Display Options</h4>
                            <div class="form-group">
                                <label for="variantsHeight" data-i18n-copy>Track Height (px):</label>
                                <input type="number" id="variantsHeight" class="form-input" min="50" max="300" value="${settings.height || 80}">
                                <div class="help-text" data-i18n-copy>Total height of the variants track container.</div>
                            </div>
                            <div class="form-group">
                                <label for="variantsElementHeight" data-i18n-copy>Variant Element Height (px):</label>
                                <input type="number" id="variantsElementHeight" class="form-input" min="8" max="30" value="${settings.elementHeight || 12}">
                                <div class="help-text" data-i18n-copy>Height of individual variant bars.</div>
                            </div>
                            <div class="form-group">
                                <label for="variantsRowSpacing" data-i18n-copy>Row Spacing (px):</label>
                                <input type="number" id="variantsRowSpacing" class="form-input" min="2" max="20" value="${settings.rowSpacing || 8}">
                                <div class="help-text" data-i18n-copy>Vertical spacing between variant rows.</div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Filtering Options</h4>
                            <div class="form-group">
                                <label for="variantsMinQuality" data-i18n-copy>Minimum Quality Score:</label>
                                <input type="number" id="variantsMinQuality" class="form-input" min="0" max="1000" value="${settings.minQuality || 0}">
                                <div class="help-text" data-i18n-copy>Filter out variants with quality score below this value. Set to 0 to show all variants.</div>
                            </div>
                            <div class="form-group">
                                <label for="variantsMaxDisplayCount" data-i18n-copy>Maximum Display Count:</label>
                                <input type="number" id="variantsMaxDisplayCount" class="form-input" min="10" max="1000" value="${settings.maxDisplayCount || 200}">
                                <div class="help-text" data-i18n-copy>Maximum number of variants to display. Higher values may impact performance.</div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Label Options</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="variantsShowLabels" ${settings.showLabels !== false ? 'checked' : ''}>
                                    Show Variant Labels
                                </label>
                                <div class="help-text" data-i18n-copy>Display variant IDs or gene names above variants when space permits.</div>
                            </div>
                            <div class="form-group">
                                <label for="variantsLabelFontSize" data-i18n-copy>Label Font Size (px):</label>
                                <input type="number" id="variantsLabelFontSize" class="form-input" min="8" max="16" value="${settings.labelFontSize || 10}">
                            </div>
                        </div>
                    </div>

                    <!-- COLORS TAB -->
                    <div class="tab-content" id="variants-colors-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Color Scheme</h4>
                            <div class="form-group">
                                <label for="variantsColorMode" data-i18n-copy>Color by:</label>
                                <select id="variantsColorMode" class="form-select">
                                    <option value="type" ${settings.colorMode === 'type' || !settings.colorMode ? 'selected' : ''} data-i18n-copy>Variant Type</option>
                                    <option value="impact" ${settings.colorMode === 'impact' ? 'selected' : ''} data-i18n-copy>Impact Severity</option>
                                    <option value="quality" ${settings.colorMode === 'quality' ? 'selected' : ''} data-i18n-copy>Quality Score</option>
                                    <option value="custom" ${settings.colorMode === 'custom' ? 'selected' : ''} data-i18n-copy>Custom Color</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Choose how variants are colored. Type: SNP/INDEL/SV. Impact: HIGH/MODERATE/LOW. Quality: Based on VCF quality score.</div>
                            </div>
                            <div id="customColorGroup" style="display: ${settings.colorMode === 'custom' ? 'block' : 'none'};">
                                <div class="form-group">
                                    <label for="variantsCustomColor" data-i18n-copy>Custom Variant Color:</label>
                                    <input type="color" id="variantsCustomColor" value="${settings.customColor || '#e74c3c'}">
                                    <div class="help-text" data-i18n-copy>Custom color for all variants when 'Custom Color' mode is selected.</div>
                                </div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Type Colors (when Color by Type)</h4>
                            <div class="form-group">
                                <label for="variantsSNPColor" data-i18n-copy>SNP Color:</label>
                                <input type="color" id="variantsSNPColor" value="${settings.snpColor || '#e74c3c'}">
                            </div>
                            <div class="form-group">
                                <label for="variantsINDELColor" data-i18n-copy>INDEL Color:</label>
                                <input type="color" id="variantsINDELColor" value="${settings.indelColor || '#3498db'}">
                            </div>
                            <div class="form-group">
                                <label for="variantsSVColor" data-i18n-copy>Structural Variant Color:</label>
                                <input type="color" id="variantsSVColor" value="${settings.svColor || '#9b59b6'}">
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Impact Colors (when Color by Impact)</h4>
                            <div class="form-group">
                                <label for="variantsHighImpactColor" data-i18n-copy>HIGH Impact:</label>
                                <input type="color" id="variantsHighImpactColor" value="${settings.highImpactColor || '#e74c3c'}">
                            </div>
                            <div class="form-group">
                                <label for="variantsModerateImpactColor" data-i18n-copy>MODERATE Impact:</label>
                                <input type="color" id="variantsModerateImpactColor" value="${settings.moderateImpactColor || '#f39c12'}">
                            </div>
                            <div class="form-group">
                                <label for="variantsLowImpactColor" data-i18n-copy>LOW Impact:</label>
                                <input type="color" id="variantsLowImpactColor" value="${settings.lowImpactColor || '#2ecc71'}">
                            </div>
                            <div class="form-group">
                                <label for="variantsModifierImpactColor" data-i18n-copy>MODIFIER Impact:</label>
                                <input type="color" id="variantsModifierImpactColor" value="${settings.modifierImpactColor || '#95a5a6'}">
                            </div>
                        </div>
                    </div>

                    <!-- MULTI-VCF TAB -->
                    <div class="tab-content" id="variants-multivcf-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Multi-VCF Options</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="variantsGroupByFile" ${settings.groupByFile ? 'checked' : ''}>
                                    Group Variants by VCF File
                                </label>
                                <div class="help-text" data-i18n-copy>When multiple VCF files are loaded, group variants by source file.</div>
                            </div>
                            <div class="form-group">
                                <label for="variantsFileSpacing" data-i18n-copy>Spacing Between Files (px):</label>
                                <input type="number" id="variantsFileSpacing" class="form-input" min="0" max="30" value="${settings.fileSpacing || 10}">
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
  }

  /**
   * Create reads track settings content
   */
  static createReadsSettingsContent(settings) {
    return `
            <div class="reads-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="reads-general" data-i18n-copy>
                        <i class="fas fa-desktop"></i> Display
                    </button>
                    <button class="tab-button" data-tab="reads-coverage" data-i18n-copy>
                        <i class="fas fa-chart-area"></i> Coverage
                    </button>
                    <button class="tab-button" data-tab="reads-sequence" data-i18n-copy>
                        <i class="fas fa-dna"></i> Sequence
                    </button>
                    <button class="tab-button" data-tab="reads-advanced" data-i18n-copy>
                        <i class="fas fa-cogs"></i> Performance & Adv.
                    </button>
                </div>
                <div class="llm-provider-config">
                    <!-- DISPLAY TAB -->
                    <div class="tab-content active" id="reads-general-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Rendering Method</h4>
                            <div class="form-group">
                                <label for="readsRenderingMode" data-i18n-copy>Rendering method:</label>
                                <select id="readsRenderingMode" class="form-select">
                                    <option value="canvas" ${settings.renderingMode === 'canvas' ? 'selected' : ''} data-i18n-copy>Canvas (High Performance)</option>
                                    <option value="svg" ${settings.renderingMode === 'svg' ? 'selected' : ''} data-i18n-copy>SVG (Legacy)</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Choose rendering method. Canvas provides better performance for large datasets, while SVG maintains DOM interaction capabilities. <strong data-i18n-copy>Click Apply to apply changes.</strong></div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Read Display</h4>
                            <div class="form-group">
                                <label for="readsHeight" data-i18n-copy>Height of each read (px):</label>
                                <input type="number" id="readsHeight" class="form-input" min="2" max="30" value="${settings.readHeight || 4}">
                                <div class="help-text" data-i18n-copy>Height of individual read elements in pixels.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsSpacing" data-i18n-copy>Spacing between reads (px):</label>
                                <input type="number" id="readsSpacing" class="form-input" min="1" max="10" value="${settings.readSpacing || 2}">
                                <div class="help-text" data-i18n-copy>Vertical spacing between read rows.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsTrackHeight" data-i18n-copy>Track Height (px):</label>
                                <input type="number" id="readsTrackHeight" class="form-input" min="100" max="500" value="${settings.height || 150}">
                                <div class="help-text" data-i18n-copy>Total height of the reads track. Reads fill this height; when a region has more rows than fit, use the mouse wheel or scrollbar to scroll vertically.</div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Reference Sequence</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowReference" ${settings.showReference !== false ? 'checked' : ''}>
                                    Show reference sequence
                                </label>
                                <div class="help-text" data-i18n-copy>Display reference genome sequence between coverage and reads for comparison.</div>
                            </div>
                            <div class="form-group" id="referenceHeightGroup" style="display: ${settings.showReference !== false ? 'block' : 'none'}">
                                <label for="referenceHeight" data-i18n-copy>Reference sequence height (px):</label>
                                <input type="number" id="referenceHeight" class="form-input" min="15" max="50" value="${settings.referenceHeight || 25}">
                                <div class="help-text" data-i18n-copy>Height of the reference sequence visualization.</div>
                            </div>
                            <div class="form-group" id="referenceFontSizeGroup" style="display: ${settings.showReference !== false ? 'block' : 'none'}">
                                <label for="referenceFontSize" data-i18n-copy>Reference font size (px):</label>
                                <input type="number" id="referenceFontSize" class="form-input" min="8" max="20" value="${settings.referenceFontSize || 12}">
                                <div class="help-text" data-i18n-copy>Font size for reference sequence text.</div>
                            </div>
                            <div class="form-group" id="referenceFontFamilyGroup" style="display: ${settings.showReference !== false ? 'block' : 'none'}">
                                <label for="referenceFontFamily" data-i18n-copy>Reference font family:</label>
                                <select id="referenceFontFamily" class="form-select">
                                    <option value="monospace" ${(settings.referenceFontFamily || 'monospace') === 'monospace' ? 'selected' : ''} data-i18n-copy>Monospace</option>
                                    <option value="Courier New, monospace" ${settings.referenceFontFamily === 'Courier New, monospace' ? 'selected' : ''}>Courier New</option>
                                    <option value="Consolas, monospace" ${settings.referenceFontFamily === 'Consolas, monospace' ? 'selected' : ''}>Consolas</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Font family for reference sequence display.</div>
                            </div>
                        </div>
                    </div>

                    <!-- COVERAGE TAB -->
                    <div class="tab-content" id="reads-coverage-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Coverage Visualization</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowCoverage" ${settings.showCoverage !== false ? 'checked' : ''}>
                                    Show coverage visualization
                                </label>
                                <div class="help-text" data-i18n-copy>Display read coverage track above the reads for better depth visualization.</div>
                            </div>
                            <div class="form-group" id="coverageHeightGroup" style="display: ${settings.showCoverage !== false ? 'block' : 'none'}">
                                <label for="coverageHeight" data-i18n-copy>Coverage track height (px):</label>
                                <input type="number" id="coverageHeight" class="form-input" min="30" max="100" value="${settings.coverageHeight || 50}">
                                <div class="help-text" data-i18n-copy>Height of the coverage visualization track.</div>
                            </div>
                            <div class="form-group" id="coverageColorGroup" style="display: ${settings.showCoverage !== false ? 'block' : 'none'}">
                                <label for="coverageColor" data-i18n-copy>Coverage color:</label>
                                <input type="color" id="coverageColor" value="${settings.coverageColor || '#4a90e2'}">
                                <div class="help-text" data-i18n-copy>Color for the coverage visualization area.</div>
                            </div>
                            <div class="form-group" id="coverageStrokeColorGroup" style="display: ${settings.showCoverage !== false ? 'block' : 'none'}">
                                <label for="coverageStrokeColor" data-i18n-copy>Coverage stroke color:</label>
                                <input type="color" id="coverageStrokeColor" value="${settings.coverageStrokeColor || '#2c5aa0'}">
                                <div class="help-text" data-i18n-copy>Stroke/border color for the coverage area outline.</div>
                            </div>
                        </div>
                    </div>

                    <!-- SEQUENCE TAB -->
                    <div class="tab-content" id="reads-sequence-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Read Sequence Display</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowSequences" ${settings.showSequences !== false ? 'checked' : ''}>
                                    Show read sequences when zoomed in
                                </label>
                                <div class="help-text" data-i18n-copy>Display individual read sequences and reference sequence when the zoom level is sufficient.</div>
                            </div>
                            <div class="form-group" id="readsForceSequencesGroup" style="display: ${settings.showSequences ? 'block' : 'none'}">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsForceSequences" ${settings.forceSequences ? 'checked' : ''}>
                                    Force show sequences (ignore zoom threshold)
                                </label>
                                <div class="help-text" data-i18n-copy>Always show sequences regardless of zoom level, with automatic font sizing for optimal readability.</div>
                            </div>
                            <div class="form-group" id="readsAutoFontSizeGroup" style="display: ${settings.showSequences && settings.forceSequences ? 'block' : 'none'}">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsAutoFontSize" ${settings.autoFontSize !== false ? 'checked' : ''}>
                                    Auto-calculate font size
                                </label>
                                <div class="help-text" data-i18n-copy>Automatically calculate optimal font size based on available space and sequence density.</div>
                            </div>
                            <div class="form-group" id="readsSequenceThresholdGroup" style="display: ${settings.showSequences && !settings.forceSequences ? 'block' : 'none'}">
                                <label for="readsSequenceThreshold" data-i18n-copy>Sequence display threshold (bp/px):</label>
                                <input type="number" id="readsSequenceThreshold" class="form-input" min="0.1" max="10" step="0.1" value="${settings.sequenceThreshold || 1.0}">
                                <div class="help-text" data-i18n-copy>Maximum bases per pixel to trigger sequence display. Lower values require more zoom. Default: 1.0 bp/px.</div>
                            </div>
                            <div class="form-group" id="readsSequenceFontSizeGroup" style="display: ${settings.showSequences ? 'block' : 'none'}">
                                <label for="readsSequenceFontSize" data-i18n-copy>Sequence font size (px):</label>
                                <input type="number" id="readsSequenceFontSize" class="form-input" min="8" max="16" value="${settings.sequenceFontSize || 10}">
                                <div class="help-text" data-i18n-copy>Font size for sequence text. Smaller fonts allow more sequences to fit.</div>
                            </div>
                            <div class="form-group" id="readsSequenceHeightGroup" style="display: ${settings.showSequences ? 'block' : 'none'}">
                                <label for="readsSequenceHeight" data-i18n-copy>Sequence text height (px):</label>
                                <input type="number" id="readsSequenceHeight" class="form-input" min="10" max="30" value="${settings.sequenceHeight || 14}">
                                <div class="help-text" data-i18n-copy>Height of each sequence text line. Should be slightly larger than font size.</div>
                            </div>
                            <div class="form-group" id="readsHighlightMismatchesGroup">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsHighlightMismatches" ${settings.highlightMismatches !== false ? 'checked' : ''}>
                                    Highlight mismatches
                                </label>
                                <div class="help-text" data-i18n-copy>Highlight bases that differ from the reference sequence, at every zoom level.</div>
                            </div>
                            <div class="form-group" id="readsMismatchColorGroup" style="display: ${settings.highlightMismatches !== false ? 'block' : 'none'}">
                                <label for="readsMismatchColor" data-i18n-copy>Mismatch highlight color:</label>
                                <input type="color" id="readsMismatchColor" value="${settings.mismatchColor || '#ff6b6b'}">
                                <div class="help-text" data-i18n-copy>Color used to highlight mismatched bases.</div>
                            </div>
                        </div>
                    </div>

                    <!-- PERFORMANCE & ADVANCED TAB -->
                    <div class="tab-content" id="reads-advanced-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Read Sampling (Performance)</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsEnableSampling" ${settings.enableSampling !== false ? 'checked' : ''}>
                                    Enable read sampling for large datasets
                                </label>
                                <div class="help-text" data-i18n-copy>Automatically sample reads when the number exceeds the threshold to improve performance.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsSamplingThreshold" data-i18n-copy>Sampling threshold:</label>
                                <input type="number" id="readsSamplingThreshold" class="form-input" min="1000" max="100000" step="1000" value="${settings.samplingThreshold || 10000}">
                                <div class="help-text" data-i18n-copy>Number of reads above which sampling will be applied. Default: 10,000 reads.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsSamplingMode" data-i18n-copy>Sampling mode:</label>
                                <select id="readsSamplingMode" class="form-select">
                                    <option value="percentage" ${(settings.samplingMode || 'percentage') === 'percentage' ? 'selected' : ''} data-i18n-copy>Percentage-based</option>
                                    <option value="fixed" ${settings.samplingMode === 'fixed' ? 'selected' : ''} data-i18n-copy>Fixed count</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Choose whether to sample by percentage or fixed number of reads.</div>
                            </div>
                            <div class="form-group" id="readsSamplingPercentageGroup" style="display: ${(settings.samplingMode || 'percentage') === 'percentage' ? 'block' : 'none'}">
                                <label for="readsSamplingPercentage" data-i18n-copy>Sampling percentage (%):</label>
                                <input type="number" id="readsSamplingPercentage" class="form-input" min="1" max="100" value="${settings.samplingPercentage || 20}">
                                <div class="help-text" data-i18n-copy>Percentage of reads to randomly sample when threshold is exceeded. Default: 20%.</div>
                            </div>
                            <div class="form-group" id="readsSamplingCountGroup" style="display: ${settings.samplingMode === 'fixed' ? 'block' : 'none'}">
                                <label for="readsSamplingCount" data-i18n-copy>Maximum reads to display:</label>
                                <input type="number" id="readsSamplingCount" class="form-input" min="1000" max="50000" step="1000" value="${settings.samplingCount || 5000}">
                                <div class="help-text" data-i18n-copy>Maximum number of reads to display when sampling is active. Default: 5,000 reads.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowSamplingInfo" ${settings.showSamplingInfo !== false ? 'checked' : ''}>
                                    Show sampling information in track statistics
                                </label>
                                <div class="help-text" data-i18n-copy>Display information about sampling in the track statistics panel.</div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Colors & Styles</h4>
                            <div class="form-group">
                                <label for="readsForwardColor" data-i18n-copy>Forward reads fill color:</label>
                                <input type="color" id="readsForwardColor" value="${settings.forwardColor || '#00b894'}">
                                <div class="help-text" data-i18n-copy>Fill color for reads on the forward strand.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsReverseColor" data-i18n-copy>Reverse reads fill color:</label>
                                <input type="color" id="readsReverseColor" value="${settings.reverseColor || '#f39c12'}">
                                <div class="help-text" data-i18n-copy>Fill color for reads on the reverse strand.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsPairedColor" data-i18n-copy>Paired reads fill color:</label>
                                <input type="color" id="readsPairedColor" value="${settings.pairedColor || '#6c5ce7'}">
                                <div class="help-text" data-i18n-copy>Fill color for properly paired reads.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsBorderColor" data-i18n-copy>Border color:</label>
                                <input type="color" id="readsBorderColor" value="${settings.borderColor || '#ffffff'}">
                                <div class="help-text" data-i18n-copy>Border color for all read elements.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsBorderWidth" data-i18n-copy>Border width (px):</label>
                                <input type="number" id="readsBorderWidth" class="form-input" min="0" max="3" step="0.5" value="${settings.borderWidth || 0}">
                                <div class="help-text" data-i18n-copy>Width of the border around read elements. Set to 0 for no border.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsOpacity" data-i18n-copy>Read opacity (0-1):</label>
                                <input type="number" id="readsOpacity" class="form-input" min="0.1" max="1" step="0.1" value="${settings.opacity || 0.9}">
                                <div class="help-text" data-i18n-copy>Transparency level of read elements. 1.0 = fully opaque, 0.1 = very transparent.</div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Advanced Options</h4>

                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowQualityColors" ${settings.showQualityColors ? 'checked' : ''}>
                                    Color by mapping quality
                                </label>
                                <div class="help-text" data-i18n-copy>Color reads based on their mapping quality scores instead of strand direction.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowMutations" ${settings.showMutations ? 'checked' : ''}>
                                    Show mutations
                                </label>
                                <div class="help-text" data-i18n-copy>Display mutations as colored vertical lines on reads. Shows insertions (red), deletions (cyan), and mismatches (yellow).</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsIgnoreChromosome" ${settings.ignoreChromosome ? 'checked' : ''}>
                                    Ignore chromosome information
                                </label>
                                <div class="help-text" data-i18n-copy>Force display reads based on position only, ignoring chromosome mismatch. Useful for reads with missing or incorrect chromosome information.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsMinWidth" data-i18n-copy>Minimum read width (px):</label>
                                <input type="number" id="readsMinWidth" class="form-input" min="1" max="10" value="${settings.minWidth || 2}">
                                <div class="help-text" data-i18n-copy>Minimum width for very short reads to ensure they remain visible.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsStreamingThreshold" data-i18n-copy>Streaming threshold (MB):</label>
                                <input type="number" id="readsStreamingThreshold" class="form-input" min="10" max="1000" value="${settings.streamingThreshold || 50}">
                                <div class="help-text" data-i18n-copy>File size threshold in MB above which SAM files will be loaded using streaming mode for better memory management.</div>
                            </div>
                            <div class="form-group">
                                <label for="readsMinMappingQuality" data-i18n-copy>Minimum mapping quality:</label>
                                <input type="number" id="readsMinMappingQuality" class="form-input" min="0" max="60" value="${settings.minMappingQuality || 0}">
                                <div class="help-text" data-i18n-copy>Minimum mapping quality (MAPQ) required for reads to be displayed. Set to 0 to show all reads regardless of quality.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowUnmapped" ${settings.showUnmapped ? 'checked' : ''}>
                                    Show unmapped reads
                                </label>
                                <div class="help-text" data-i18n-copy>Include unmapped reads in the display (reads with mapping quality 0 and unmapped flag).</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowSecondary" ${settings.showSecondary !== false ? 'checked' : ''}>
                                    Show secondary alignments
                                </label>
                                <div class="help-text" data-i18n-copy>Include secondary alignments (reads with flag 256).</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="readsShowSupplementary" ${settings.showSupplementary !== false ? 'checked' : ''}>
                                    Show supplementary alignments
                                </label>
                                <div class="help-text" data-i18n-copy>Include supplementary alignments (reads with flag 2048).</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
  }

  /**
   * Create default settings content for other tracks
   */
  static createDefaultSettingsContent(trackType, settings) {
    let basicContent = '';
    let advancedContent = '';

    if (trackType === 'blast') {
      const colorScheme = settings.colorScheme || 'score';
      const sortBy = settings.sortBy || 'score';
      basicContent = `
                <div class="settings-section">
                    <h4 data-i18n-copy>BLAST Track Display</h4>
                    <div class="form-group">
                        <label for="blastColorScheme" data-i18n-copy>Color By:</label>
                        <select id="blastColorScheme" class="form-input">
                            <option value="score" ${colorScheme === 'score' ? 'selected' : ''}>Bit Score (NCBI Scale)</option>
                            <option value="identity" ${colorScheme === 'identity' ? 'selected' : ''}>Percent Identity</option>
                            <option value="evalue" ${colorScheme === 'evalue' ? 'selected' : ''}>E-value Significance</option>
                            <option value="strand" ${colorScheme === 'strand' ? 'selected' : ''}>Alignment Strand (+ / −)</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label for="blastSortBy" data-i18n-copy>Sort Hits By:</label>
                        <select id="blastSortBy" class="form-input">
                            <option value="score" ${sortBy === 'score' ? 'selected' : ''}>Bit Score (Highest First)</option>
                            <option value="evalue" ${sortBy === 'evalue' ? 'selected' : ''}>E-value (Most Significant)</option>
                            <option value="identity" ${sortBy === 'identity' ? 'selected' : ''}>Percent Identity (Highest First)</option>
                            <option value="position" ${sortBy === 'position' ? 'selected' : ''}>Genomic Position</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label for="blastShowLabels" data-i18n-copy>
                            <input type="checkbox" id="blastShowLabels" ${settings.showLabels !== false ? 'checked' : ''}>
                            Show Hit Labels
                        </label>
                    </div>
                    <div class="form-group">
                        <label for="blastShowMismatches" data-i18n-copy>
                            <input type="checkbox" id="blastShowMismatches" ${settings.showMismatches !== false ? 'checked' : ''}>
                            Highlight Mismatches &amp; Gaps
                        </label>
                    </div>
                    <div class="form-group">
                        <label for="blastShowLegend" data-i18n-copy>
                            <input type="checkbox" id="blastShowLegend" ${settings.showLegend !== false ? 'checked' : ''}>
                            Show Color Legend
                        </label>
                    </div>
                    <div class="form-group">
                        <label for="blastShowRuler" data-i18n-copy>
                            <input type="checkbox" id="blastShowRuler" ${settings.showRuler ? 'checked' : ''}>
                            Show Track Ruler
                        </label>
                    </div>
                </div>
            `;
      advancedContent = `
                <div class="settings-section">
                    <h4 data-i18n-copy>Layout &amp; Filtering</h4>
                    <div class="form-group">
                        <label for="blastTrackHeight" data-i18n-copy>Track Height (px):</label>
                        <input type="number" id="blastTrackHeight" class="form-input" min="60" max="400" value="${settings.height || 120}">
                    </div>
                    <div class="form-group">
                        <label for="blastResultHeight" data-i18n-copy>Hit Bar Height (px):</label>
                        <input type="number" id="blastResultHeight" class="form-input" min="8" max="30" value="${settings.resultHeight || 14}">
                    </div>
                    <div class="form-group">
                        <label for="blastResultSpacing" data-i18n-copy>Row Gap (px):</label>
                        <input type="number" id="blastResultSpacing" class="form-input" min="4" max="30" value="${settings.resultSpacing || 8}">
                    </div>
                    <div class="form-group">
                        <label for="blastMaxRows" data-i18n-copy>Max Visible Rows:</label>
                        <input type="number" id="blastMaxRows" class="form-input" min="1" max="20" value="${settings.maxRows || 8}">
                    </div>
                    <div class="form-group">
                        <label for="blastMinIdentity" data-i18n-copy>Minimum Identity (%):</label>
                        <input type="number" id="blastMinIdentity" class="form-input" min="0" max="100" step="1" value="${settings.minIdentity || 0}">
                    </div>
                    <div class="form-group">
                        <label for="blastMaxEvalue" data-i18n-copy>Max E-value (0 = no limit):</label>
                        <input type="number" id="blastMaxEvalue" class="form-input" min="0" step="any" value="${settings.maxEvalue || 0}">
                    </div>
                </div>
            `;
    } else {
      basicContent = `
                <div class="settings-section">
                    <h4 data-i18n-copy>Basic Settings</h4>
                    <div class="form-group">
                        <label for="defaultTrackHeight" data-i18n-copy>Track Height (px):</label>
                        <input type="number" id="defaultTrackHeight" class="form-input" min="50" max="300" value="${settings.height || 80}">
                    </div>
                </div>
            `;
      advancedContent = `
                <div class="settings-section">
                    <h4 data-i18n-copy>Advanced Options</h4>
                    <p>More settings for ${trackType} track can be added here.</p>
                </div>
            `;
    }

    return `
            <div class="default-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="default-basic" data-i18n-copy>
                        <i class="fas fa-cog"></i> Basic
                    </button>
                    <button class="tab-button" data-tab="default-advanced" data-i18n-copy>
                        <i class="fas fa-sliders-h"></i> Advanced
                    </button>
                </div>

                <div class="llm-provider-config">
                    <!-- BASIC TAB -->
                    <div class="tab-content active" id="default-basic-tab">
                        ${basicContent}
                    </div>

                    <!-- ADVANCED TAB -->
                    <div class="tab-content" id="default-advanced-tab">
                        ${advancedContent}
                    </div>
                </div>
            </div>
        `;
  }

  /**
   * Create settings content for sequence line track
   */
  static createSequenceLineSettingsContent(settings) {
    return `
            <div class="seqline-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="seqline-display" data-i18n-copy>
                        <i class="fas fa-desktop"></i> Display
                    </button>
                    <button class="tab-button" data-tab="seqline-translation" data-i18n-copy>
                        <i class="fas fa-language"></i> Translation
                    </button>
                </div>

                <div class="llm-provider-config">
                    <!-- DISPLAY TAB -->
                    <div class="tab-content active" id="seqline-display-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Display Settings</h4>
                            <div class="form-group">
                                <label for="sequenceLineFontSize" data-i18n-copy>Font size (px):</label>
                                <input type="number" id="sequenceLineFontSize" class="form-input" min="10" max="20" value="${settings.fontSize || 14}">
                                <div class="help-text" data-i18n-copy>Size of the DNA sequence text.</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceLineFontFamily" data-i18n-copy>Font family:</label>
                                <select id="sequenceLineFontFamily" class="form-select">
                                    <option value="Courier New, monospace" ${(settings.fontFamily || 'Courier New, monospace') === 'Courier New, monospace' ? 'selected' : ''}>Courier New</option>
                                    <option value="Monaco, monospace" ${settings.fontFamily === 'Monaco, monospace' ? 'selected' : ''}>Monaco</option>
                                    <option value="Consolas, monospace" ${settings.fontFamily === 'Consolas, monospace' ? 'selected' : ''}>Consolas</option>
                                </select>
                            </div>
                            <div class="form-group">
                                <label for="sequenceLineMaxHeight" data-i18n-copy>Maximum height (px):</label>
                                <input type="number" id="sequenceLineMaxHeight" class="form-input" min="30" max="200" value="${settings.maxHeight || 50}">
                                <div class="help-text" data-i18n-copy>Maximum height of the sequence track.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceLineAdaptiveHeight" ${settings.adaptiveHeight !== false ? 'checked' : ''}>
                                    Adaptive height based on content
                                </label>
                                <div class="help-text" data-i18n-copy>Automatically adjust height based on displayed content.</div>
                            </div>
                        </div>
                    </div>

                    <!-- TRANSLATION TAB -->
                    <div class="tab-content" id="seqline-translation-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Protein Translation Settings</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceLineShowProteinTranslation" ${settings.showProteinTranslation ? 'checked' : ''}>
                                    Show protein translation sequences
                                </label>
                                <div class="help-text" data-i18n-copy>Display amino acid translations below the DNA sequence.</div>
                            </div>

                            <div class="form-group" id="sequenceLineTranslationModeGroup" style="display: ${settings.showProteinTranslation ? 'block' : 'none'}">
                                <label for="sequenceLineProteinTranslationMode" data-i18n-copy>Translation mode:</label>
                                <select id="sequenceLineProteinTranslationMode" class="form-select">
                                    <option value="all_frames" ${(settings.proteinTranslationMode || 'all_frames') === 'all_frames' ? 'selected' : ''} data-i18n-copy>All frames (ignore CDS)</option>
                                    <option value="cds_only" ${settings.proteinTranslationMode === 'cds_only' ? 'selected' : ''} data-i18n-copy>CDS regions only</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Choose whether to show translation for all DNA or only CDS regions.</div>
                            </div>

                            <div class="form-group" id="sequenceLineFramesGroup" style="display: ${settings.showProteinTranslation ? 'block' : 'none'}">
                                <label data-i18n-copy>Reading frames to display:</label>
                                <div class="checkbox-group">
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="sequenceLineFrame1" ${!settings.proteinFramesToShow || settings.proteinFramesToShow.includes(1) ? 'checked' : ''}>
                                        Frame 1
                                    </label>
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="sequenceLineFrame2" ${!settings.proteinFramesToShow || settings.proteinFramesToShow.includes(2) ? 'checked' : ''}>
                                        Frame 2
                                    </label>
                                    <label data-i18n-copy>
                                        <input type="checkbox" id="sequenceLineFrame3" ${!settings.proteinFramesToShow || settings.proteinFramesToShow.includes(3) ? 'checked' : ''}>
                                        Frame 3
                                    </label>
                                </div>
                                <div class="help-text" data-i18n-copy>Select which reading frames to display. Each frame shows translation starting from a different position.</div>
                            </div>

                            <div class="form-group" id="sequenceLineProteinFontSizeGroup" style="display: ${settings.showProteinTranslation ? 'block' : 'none'}">
                                <label for="sequenceLineProteinFontSize" data-i18n-copy>Protein font size (px):</label>
                                <input type="number" id="sequenceLineProteinFontSize" class="form-input" min="8" max="16" value="${settings.proteinFontSize || 12}">
                                <div class="help-text" data-i18n-copy>Size of the amino acid text.</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
  }
  static createSequenceSettingsContent(settings) {
    console.log('🔧 createSequenceSettingsContent called with settings:', settings);
    return `
            <div class="sequence-settings-tabs">
                <div class="llm-provider-tabs">
                    <button class="tab-button active" data-tab="sequence-indicators" data-i18n-copy>
                        <i class="fas fa-desktop"></i> Indicators
                    </button>
                    <button class="tab-button" data-tab="sequence-filters" data-i18n-copy>
                        <i class="fas fa-filter"></i> Filters
                    </button>
                    <button class="tab-button" data-tab="sequence-colors" data-i18n-copy>
                        <i class="fas fa-palette"></i> Colors & Cursor
                    </button>
                </div>

                <div class="llm-provider-config">
                    <!-- INDICATORS TAB -->
                    <div class="tab-content active" id="sequence-indicators-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Gene Indicator Bar Settings</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowProteinSequence" ${settings.showProteinSequence ? 'checked' : ''}>
                                    Show protein sequence below CDS bases
                                </label>
                                <div class="help-text" data-i18n-copy>Display translated amino acids aligned under the DNA codons for each visible CDS.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowPrimers" ${settings.showPrimers ? 'checked' : ''}>
                                    Show primers below sequence lines
                                </label>
                                <div class="help-text" data-i18n-copy>Display primer binding footprints aligned with the DNA sequence.</div>
                            </div>
                            <div class="form-group">
                                <label for="sequencePrimerMismatchStyle" data-i18n-copy>Primer Mismatch Style:</label>
                                <select id="sequencePrimerMismatchStyle" class="form-select">
                                    <option value="stepped" ${(settings.primerMismatchStyle || 'stepped') === 'stepped' ? 'selected' : ''} data-i18n-copy>Stepped bulge outline (Default)</option>
                                    <option value="offset" ${settings.primerMismatchStyle === 'offset' ? 'selected' : ''} data-i18n-copy>Offset base badge</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Choose how mismatched bases are shown on primer footprints in Sequence view.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowRestrictionSites" ${settings.showRestrictionSites ? 'checked' : ''}>
                                    Show restriction enzyme cut sites above sequence lines
                                </label>
                                <div class="help-text" data-i18n-copy>Enzyme set and filters stay synchronized with Gene Track and Plasmid View.</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceRestrictionEnzymeSet" data-i18n-copy>Restriction Enzyme Set:</label>
                                <select id="sequenceRestrictionEnzymeSet" class="form-select">
                                    <option value="unique-six-plus" ${(settings.restrictionEnzymeSet || 'unique-six-plus') === 'unique-six-plus' ? 'selected' : ''} data-i18n-copy>Unique 6+ in View</option>
                                    <option value="unique-cutters" ${settings.restrictionEnzymeSet === 'unique-cutters' ? 'selected' : ''} data-i18n-copy>Unique in View</option>
                                    <option value="unique-dual" ${settings.restrictionEnzymeSet === 'unique-dual' ? 'selected' : ''} data-i18n-copy>Unique &amp; Dual in View</option>
                                    <option value="eight-plus" ${settings.restrictionEnzymeSet === 'eight-plus' ? 'selected' : ''} data-i18n-copy>8+ Rare Cutters</option>
                                    <option value="six-plus" ${settings.restrictionEnzymeSet === 'six-plus' ? 'selected' : ''} data-i18n-copy>6+ Cutters</option>
                                    <option value="type-iis" ${settings.restrictionEnzymeSet === 'type-iis' ? 'selected' : ''} data-i18n-copy>Type IIS Enzymes</option>
                                    <option value="nicking" ${settings.restrictionEnzymeSet === 'nicking' ? 'selected' : ''} data-i18n-copy>Nicking Endonucleases</option>
                                    <option value="nonredundant-commercial" ${settings.restrictionEnzymeSet === 'nonredundant-commercial' ? 'selected' : ''} data-i18n-copy>Nonredundant Commercial</option>
                                    <option value="all-commercial" ${settings.restrictionEnzymeSet === 'all-commercial' ? 'selected' : ''} data-i18n-copy>All Commercial</option>
                                    <option value="neb" ${settings.restrictionEnzymeSet === 'neb' ? 'selected' : ''} data-i18n-copy>New England Biolabs</option>
                                    <option value="thermo-fisher" ${settings.restrictionEnzymeSet === 'thermo-fisher' ? 'selected' : ''} data-i18n-copy>Thermo Fisher (Fermentas)</option>
                                    <option value="custom" ${settings.restrictionEnzymeSet === 'custom' ? 'selected' : ''} data-i18n-copy>Custom Enzymes</option>
                                </select>
                            </div>
                            <div class="form-group">
                                <label for="sequenceRestrictionMaxWindowBp" data-i18n-copy>Max Visible Window (Large Genome Guard):</label>
                                <select id="sequenceRestrictionMaxWindowBp" class="form-select">
                                    <option value="10000" ${Number(settings.restrictionMaxWindowBp ?? 50000) === 10000 ? 'selected' : ''}>10 kb</option>
                                    <option value="25000" ${Number(settings.restrictionMaxWindowBp ?? 50000) === 25000 ? 'selected' : ''}>25 kb</option>
                                    <option value="50000" ${Number(settings.restrictionMaxWindowBp ?? 50000) === 50000 ? 'selected' : ''} data-i18n-copy>50 kb (Default)</option>
                                    <option value="100000" ${Number(settings.restrictionMaxWindowBp ?? 50000) === 100000 ? 'selected' : ''}>100 kb</option>
                                    <option value="250000" ${Number(settings.restrictionMaxWindowBp ?? 50000) === 250000 ? 'selected' : ''}>250 kb</option>
                                </select>
                            </div>
                            <div class="form-group">
                                <label for="sequenceCopyFormat" data-i18n-copy>Copy format:</label>
                                <select id="sequenceCopyFormat" class="form-select">
                                    <option value="clean" ${(settings.copyFormat || 'clean') !== 'fasta' ? 'selected' : ''} data-i18n-copy>Clean sequence</option>
                                    <option value="fasta" ${settings.copyFormat === 'fasta' ? 'selected' : ''}>FASTA</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Choose whether the Bottom Sequence Track copy button copies only bases or includes a FASTA header.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowIndicators" ${settings.showIndicators !== false ? 'checked' : ''}>
                                    Show gene indicator bars below sequence lines
                                </label>
                                <div class="help-text" data-i18n-copy>Display colored bars below each sequence line showing gene locations and types.</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceIndicatorHeight" data-i18n-copy>Indicator bar height (px):</label>
                                <input type="number" id="sequenceIndicatorHeight" class="form-input" min="6" max="20" value="${settings.indicatorHeight || 8}">
                                <div class="help-text" data-i18n-copy>Height of the gene indicator bars below sequence lines.</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceIndicatorOpacity" data-i18n-copy>Indicator opacity (0-1):</label>
                                <input type="number" id="sequenceIndicatorOpacity" class="form-input" min="0.3" max="1" step="0.1" value="${settings.indicatorOpacity || 0.7}">
                                <div class="help-text" data-i18n-copy>Transparency level of gene indicator bars.</div>
                            </div>

                            <h5 style="margin-top: 20px; margin-bottom: 10px; color: #495057; font-size: 14px;" data-i18n-copy>Position & Size Corrections</h5>
                            <div class="form-group">
                                <label for="sequenceHorizontalOffset" data-i18n-copy>Horizontal offset (px):</label>
                                <input type="number" id="sequenceHorizontalOffset" class="form-input" min="-50" max="50" step="0.5" value="${settings.horizontalOffset || 0}">
                                <div class="help-text" data-i18n-copy>Horizontal position adjustment for gene indicators (positive = right, negative = left).</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceVerticalOffset" data-i18n-copy>Vertical offset (px):</label>
                                <input type="number" id="sequenceVerticalOffset" class="form-input" min="-20" max="20" step="0.5" value="${settings.verticalOffset || 0}">
                                <div class="help-text" data-i18n-copy>Vertical position adjustment for gene indicators (positive = down, negative = up).</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceHeightCorrection" data-i18n-copy>Height correction (%):</label>
                                <input type="number" id="sequenceHeightCorrection" class="form-input" min="50" max="200" step="5" value="${settings.heightCorrection || 100}">
                                <div class="help-text" data-i18n-copy>Height scaling for gene indicators (100% = normal, 150% = 1.5x height, 75% = 0.75x height).</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceWidthCorrection" data-i18n-copy>Width correction (%):</label>
                                <input type="number" id="sequenceWidthCorrection" class="form-input" min="50" max="200" step="5" value="${settings.widthCorrection || 100}">
                                <div class="help-text" data-i18n-copy>Width scaling for gene indicators (100% = normal, 120% = 1.2x width, 80% = 0.8x width).</div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Line Layout</h4>
                            <div class="form-group">
                                <label for="sequenceLineHeight" data-i18n-copy>Line height:</label>
                                <select id="sequenceLineHeight" class="form-select">
                                    <option value="20" data-i18n-copy>Compact (20px)</option>
                                    <option value="24" data-i18n-copy>Normal (24px)</option>
                                    <option value="28" data-i18n-copy>Comfortable (28px)</option>
                                    <option value="32" data-i18n-copy>Spacious (32px)</option>
                                    <option value="36" data-i18n-copy>Extra Large (36px)</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Vertical height of each sequence line.</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceLineSpacing" data-i18n-copy>Line spacing:</label>
                                <select id="sequenceLineSpacing" class="form-select">
                                    <option value="2" data-i18n-copy>Tight (2px)</option>
                                    <option value="4" data-i18n-copy>Close (4px)</option>
                                    <option value="6" data-i18n-copy>Normal (6px)</option>
                                    <option value="8" data-i18n-copy>Relaxed (8px)</option>
                                    <option value="12" data-i18n-copy>Loose (12px)</option>
                                    <option value="16" data-i18n-copy>Wide (16px)</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Vertical gap between adjacent sequence lines.</div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Gene Markers</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowStartMarkers" ${settings.showStartMarkers ? 'checked' : ''}>
                                    Show gene start markers (vertical lines)
                                </label>
                                <div class="help-text" data-i18n-copy>Display vertical lines at gene start positions.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowEndArrows" ${settings.showEndArrows !== false ? 'checked' : ''}>
                                    Show gene end arrows
                                </label>
                                <div class="help-text" data-i18n-copy>Display directional arrows at gene end positions showing strand direction.</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceStartMarkerWidth" data-i18n-copy>Start marker width (px):</label>
                                <input type="number" id="sequenceStartMarkerWidth" class="form-input" min="1" max="6" step="0.5" value="${settings.startMarkerWidth || 3}">
                                <div class="help-text" data-i18n-copy>Width of the vertical start marker lines.</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceStartMarkerHeight" data-i18n-copy>Start marker height (% of bar):</label>
                                <input type="number" id="sequenceStartMarkerHeight" class="form-input" min="50" max="100" value="${settings.startMarkerHeight || 85}">
                                <div class="help-text" data-i18n-copy>Height of start markers as percentage of indicator bar height (50-100%).</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceArrowSize" data-i18n-copy>End arrow size (px):</label>
                                <input type="number" id="sequenceArrowSize" class="form-input" min="3" max="12" value="${settings.arrowSize || 12}">
                                <div class="help-text" data-i18n-copy>Arrow width at an 8 px bar height. Scales with the bar.</div>
                            </div>
                            <div class="form-group">
                                <label for="sequenceArrowHeight" data-i18n-copy>End arrow height (% of bar):</label>
                                <input type="number" id="sequenceArrowHeight" class="form-input" min="50" max="100" value="${settings.arrowHeight || 100}">
                                <div class="help-text" data-i18n-copy>Height of end arrows as percentage of indicator bar height (50-100%).</div>
                            </div>
                        </div>
                    </div>

                    <!-- FILTERS TAB -->
                    <div class="tab-content" id="sequence-filters-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>Gene Type Filters</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowCDS" ${settings.showCDS !== false ? 'checked' : ''}>
                                    Show CDS genes
                                </label>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowRNA" ${settings.showRNA !== false ? 'checked' : ''}>
                                    Show RNA genes (tRNA, rRNA, mRNA)
                                </label>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowPromoter" ${settings.showPromoter !== false ? 'checked' : ''}>
                                    Show promoters
                                </label>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowTerminator" ${settings.showTerminator !== false ? 'checked' : ''}>
                                    Show terminators
                                </label>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowRegulatory" ${settings.showRegulatory !== false ? 'checked' : ''}>
                                    Show regulatory elements
                                </label>
                            </div>
                        </div>
                    </div>

                    <!-- COLORS & CURSOR TAB -->
                    <div class="tab-content" id="sequence-colors-tab">
                        <div class="settings-section">
                            <h4 data-i18n-copy>DNA Base Colors</h4>
                            <div class="form-group">
                                <label for="sequenceColorMode" data-i18n-copy>Color mode:</label>
                                <select id="sequenceColorMode" class="form-select">
                                    <option value="uniform" ${(settings.colorMode || 'uniform') === 'uniform' ? 'selected' : ''} data-i18n-copy>Uniform color (single color for all bases)</option>
                                    <option value="geneColors" ${(settings.colorMode || 'uniform') === 'geneColors' ? 'selected' : ''} data-i18n-copy>Gene colors (use colors from Genes & Features Track)</option>
                                    <option value="baseColors" ${(settings.colorMode || 'uniform') === 'baseColors' ? 'selected' : ''} data-i18n-copy>Individual base colors (ATGCN)</option>
                                </select>
                                <div class="help-text" data-i18n-copy>Choose how DNA bases are colored in the sequence view.</div>
                            </div>

                            <!-- Uniform Color Settings -->
                            <div id="uniformColorSettings" class="color-mode-settings" style="display: ${(settings.colorMode || 'uniform') === 'uniform' ? 'block' : 'none'};">
                                <div class="form-group">
                                    <label for="sequenceUniformColor" data-i18n-copy>Base color:</label>
                                    <input type="color" id="sequenceUniformColor" value="${settings.uniformColor || '#000000'}">
                                    <div class="help-text" data-i18n-copy>Single color used for all DNA bases (default: black).</div>
                                </div>
                            </div>

                            <!-- Gene Colors Settings -->
                            <div id="geneColorSettings" class="color-mode-settings" style="display: ${(settings.colorMode || 'uniform') === 'geneColors' ? 'block' : 'none'};">
                                <div class="form-group">
                                    <div class="help-text" data-i18n-copy>
                                        <i class="fas fa-info-circle"></i>
                                        DNA bases will be colored according to the gene they belong to, using the same colors as the Genes & Features Track.
                                        Non-coding regions will use the uniform color below.
                                    </div>
                                </div>
                                <div class="form-group">
                                    <label for="sequenceIntergenicColor" data-i18n-copy>Intergenic region color:</label>
                                    <input type="color" id="sequenceIntergenicColor" value="${settings.intergenicColor || '#666666'}">
                                    <div class="help-text" data-i18n-copy>Color for bases in intergenic regions (between genes).</div>
                                </div>
                                <div class="form-group">
                                    <label for="sequenceGeneColorOpacity" data-i18n-copy>Gene color opacity:</label>
                                    <input type="number" id="sequenceGeneColorOpacity" class="form-input" min="0.3" max="1" step="0.1" value="${settings.geneColorOpacity || 0.8}">
                                    <div class="help-text" data-i18n-copy>Transparency level for gene-based colors (0.3 = very transparent, 1.0 = opaque).</div>
                                </div>
                            </div>

                            <!-- Individual Base Colors Settings -->
                            <div id="baseColorSettings" class="color-mode-settings" style="display: ${(settings.colorMode || 'uniform') === 'baseColors' ? 'block' : 'none'};">
                                <div class="form-group">
                                    <label for="sequenceColorA" data-i18n-copy>Adenine (A) color:</label>
                                    <input type="color" id="sequenceColorA" value="${settings.colorA || '#FF0000'}">
                                    <div class="help-text" data-i18n-copy>Color for adenine bases.</div>
                                </div>
                                <div class="form-group">
                                    <label for="sequenceColorT" data-i18n-copy>Thymine (T) color:</label>
                                    <input type="color" id="sequenceColorT" value="${settings.colorT || '#0000FF'}">
                                    <div class="help-text" data-i18n-copy>Color for thymine bases.</div>
                                </div>
                                <div class="form-group">
                                    <label for="sequenceColorG" data-i18n-copy>Guanine (G) color:</label>
                                    <input type="color" id="sequenceColorG" value="${settings.colorG || '#00FF00'}">
                                    <div class="help-text" data-i18n-copy>Color for guanine bases.</div>
                                </div>
                                <div class="form-group">
                                    <label for="sequenceColorC" data-i18n-copy>Cytosine (C) color:</label>
                                    <input type="color" id="sequenceColorC" value="${settings.colorC || '#FFFF00'}">
                                    <div class="help-text" data-i18n-copy>Color for cytosine bases.</div>
                                </div>
                                <div class="form-group">
                                    <label for="sequenceColorN" data-i18n-copy>Unknown (N) color:</label>
                                    <input type="color" id="sequenceColorN" value="${settings.colorN || '#888888'}">
                                    <div class="help-text" data-i18n-copy>Color for unknown or ambiguous bases.</div>
                                </div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Cursor Settings</h4>
                            <div class="form-group">
                                <label for="sequenceCursorColor" data-i18n-copy>Cursor color:</label>
                                <input type="color" id="sequenceCursorColor" value="${settings.cursorColor || '#000000'}">
                                <div class="help-text" data-i18n-copy>Color of the blinking cursor when clicking on sequence positions.</div>
                            </div>
                        </div>

                        <div class="settings-section">
                            <h4 data-i18n-copy>Tooltips & Interaction</h4>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowTooltips" ${settings.showTooltips !== false ? 'checked' : ''}>
                                    Show tooltips on hover
                                </label>
                                <div class="help-text" data-i18n-copy>Display gene information when hovering over indicator elements.</div>
                            </div>
                            <div class="form-group">
                                <label data-i18n-copy>
                                    <input type="checkbox" id="sequenceShowHoverEffects" ${settings.showHoverEffects !== false ? 'checked' : ''}>
                                    Enable hover effects
                                </label>
                                <div class="help-text" data-i18n-copy>Highlight indicator elements when hovering over them.</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TrackSettingsTemplates;
} else {
  window.TrackSettingsTemplates = TrackSettingsTemplates;
}
