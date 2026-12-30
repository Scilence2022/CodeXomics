/**
 * PluginMarketplaceUI - Theme-aware Plugin Marketplace integrated into Plugin Management.
 * Uses Settings Center design tokens and renders untrusted catalog metadata as text only.
 */
class PluginMarketplaceUI {
  constructor(marketplace) {
    this.marketplace = marketplace;
    this.isOpen = false;
    this.mountedContainer = null;
    this.searchQuery = '';
    this.selectedPlugin = null;
    this.lastConnection = { checked: false, connected: false, detail: '' };
    this.searchDebounce = null;
    this.filters = {
      category: 'all',
      type: 'all',
      source: 'all',
      verifiedOnly: false,
    };

    this.initializeComponents();
  }

  initializeComponents() {
    if (typeof PluginMarketplaceConfig !== 'undefined') {
      this.config = new PluginMarketplaceConfig(this.marketplace?.configManager, this.marketplace);
    }
    if (typeof PluginSubmissionUI !== 'undefined') {
      this.submissionUI = new PluginSubmissionUI(this.config, this.marketplace?.pluginManager);
    }
  }

  copy(text) {
    return window.i18nManager?.copy?.(text) || text;
  }

  /**
   * Open the Plugin Marketplace — integrated inside Settings Center -> Plugins when available.
   */
  async openMarketplace() {
    try {
      const mount = document.getElementById('pluginMarketplaceMount');
      if (mount) {
        if (window.settingsCenter && !window.settingsCenter.isOpen) {
          window.settingsCenter.open('tools.plugins', { tab: 'marketplace' });
          return;
        }
        await this.mountInto(mount);
        this.isOpen = true;
        return;
      }

      if (this.isOpen) {
        this.focusMarketplaceWindow();
        return;
      }
      this.createStandaloneWindow();
      this.isOpen = true;
    } catch (error) {
      console.error('Failed to open Plugin Marketplace:', error);
    }
  }

  async mountInto(container) {
    if (!container) return;
    if (this.mountedContainer !== container || !container.querySelector('#plugin-list')) {
      this.mountedContainer = container;
      this.renderShell(container);
    }
    this.syncSourceFilterOptions();
    await Promise.all([this.checkConnectionStatus(), this.loadPluginList()]);
  }

  createStandaloneWindow() {
    document.getElementById('plugin-marketplace-window')?.remove();
    const overlay = document.createElement('div');
    overlay.id = 'plugin-marketplace-window';
    overlay.className = 'marketplace-modal pm-standalone-fallback';

    const surface = document.createElement('div');
    surface.id = 'marketplace-modal-content';
    surface.className = 'pm-dialog-surface';
    surface.setAttribute('role', 'dialog');
    surface.setAttribute('aria-modal', 'true');
    surface.setAttribute('aria-label', this.copy('Plugin Marketplace'));

    const header = document.createElement('div');
    header.className = 'pm-dialog-header';
    const title = document.createElement('h2');
    const icon = document.createElement('i');
    icon.className = 'fas fa-store';
    icon.setAttribute('aria-hidden', 'true');
    title.append(icon, document.createTextNode(' ' + this.copy('Plugin Marketplace')));
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'pm-dialog-close';
    closeBtn.setAttribute('aria-label', this.copy('Close'));
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => this.closeMarketplace());
    header.append(title, closeBtn);

    const body = document.createElement('div');
    body.className = 'pm-dialog-body';
    const shell = document.createElement('div');
    shell.className = 'pm-market-shell';
    body.append(shell);

    surface.append(header, body);
    overlay.append(surface);
    overlay.addEventListener('click', event => {
      if (event.target === overlay) this.closeMarketplace();
    });
    document.body.append(overlay);
    this.mountInto(shell);
  }

  renderShell(container) {
    container.replaceChildren();

    // 1. Top status & quick actions bar
    const header = document.createElement('div');
    header.className = 'pm-market-header';

    const statusGroup = document.createElement('div');
    statusGroup.className = 'pm-market-status-group';

    const connPill = document.createElement('span');
    connPill.id = 'connection-status';
    connPill.className = 'pm-connection-pill is-checking';
    const connDot = document.createElement('span');
    connDot.className = 'pm-connection-dot';
    connDot.setAttribute('aria-hidden', 'true');
    const connLabel = document.createElement('span');
    connLabel.className = 'pm-connection-label';
    connLabel.textContent = this.copy('Checking connection…');
    connPill.append(connDot, connLabel);

    const statusText = document.createElement('span');
    statusText.id = 'marketplace-status';
    statusText.className = 'pm-market-status-text';
    statusText.setAttribute('role', 'status');
    statusText.textContent = this.copy('Ready');

    statusGroup.append(connPill, statusText);

    const actions = document.createElement('div');
    actions.className = 'pm-market-header-actions';

    const makeAction = (iconClass, label, handler) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pm-icon-btn';
      const ic = document.createElement('i');
      ic.className = iconClass;
      ic.setAttribute('aria-hidden', 'true');
      btn.append(ic, document.createTextNode(this.copy(label)));
      btn.addEventListener('click', handler);
      return btn;
    };

    actions.append(
      makeAction('fas fa-rotate', 'Refresh', () => this.refreshPlugins()),
      makeAction('fas fa-sliders', 'Sources', () => this.showConfiguration()),
      makeAction('fas fa-upload', 'Submit', () => this.showSubmissionDialog())
    );
    header.append(statusGroup, actions);

    // 2. Search & Filter toolbar
    const toolbar = document.createElement('div');
    toolbar.className = 'pm-market-toolbar';

    const searchRow = document.createElement('div');
    searchRow.className = 'pm-search-row';

    const searchField = document.createElement('div');
    searchField.className = 'pm-search-field';
    const searchIcon = document.createElement('i');
    searchIcon.className = 'fas fa-magnifying-glass';
    searchIcon.setAttribute('aria-hidden', 'true');
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.id = 'plugin-search';
    searchInput.value = this.searchQuery || '';
    searchInput.placeholder = this.copy('Search plugins by name, ID, tag, or description…');
    searchInput.setAttribute('aria-label', this.copy('Search plugins'));
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.id = 'clear-search-btn';
    clearBtn.className = 'pm-search-clear';
    clearBtn.setAttribute('aria-label', this.copy('Clear search'));
    clearBtn.innerHTML = '<i class="fas fa-xmark" aria-hidden="true"></i>';
    clearBtn.hidden = !this.searchQuery;
    clearBtn.addEventListener('click', () => this.clearSearch());

    searchInput.addEventListener('input', () => {
      clearBtn.hidden = !searchInput.value.trim();
      clearTimeout(this.searchDebounce);
      this.searchDebounce = setTimeout(() => this.searchPlugins(), 180);
    });
    searchInput.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        clearTimeout(this.searchDebounce);
        this.searchPlugins();
      } else if (event.key === 'Escape' && searchInput.value) {
        event.preventDefault();
        this.clearSearch();
      }
    });

    searchField.append(searchIcon, searchInput, clearBtn);

    const sourceSelect = document.createElement('select');
    sourceSelect.id = 'marketplace-source-filter';
    sourceSelect.className = 'pm-source-select';
    sourceSelect.setAttribute('aria-label', this.copy('Filter by source'));
    sourceSelect.addEventListener('change', () => {
      this.filters.source = sourceSelect.value || 'all';
      this.loadPluginList();
    });

    searchRow.append(searchField, sourceSelect);

    const pills = document.createElement('div');
    pills.className = 'pm-filter-pills';
    pills.setAttribute('role', 'group');
    pills.setAttribute('aria-label', this.copy('Filter plugins'));

    const pillDefs = [
      { key: 'all', label: 'All', icon: 'fas fa-border-all' },
      { key: 'visualization', label: 'Visualization', icon: 'fas fa-palette' },
      { key: 'function', label: 'Function', icon: 'fas fa-code' },
      { key: 'utility', label: 'Utility', icon: 'fas fa-toolbox' },
      { key: 'verified', label: 'Verified publisher', icon: 'fas fa-shield-halved' },
    ];
    for (const def of pillDefs) {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'pm-filter-pill';
      pill.dataset.filter = def.key;
      const pressed =
        def.key === 'verified' ? Boolean(this.filters.verifiedOnly) : !this.filters.verifiedOnly && this.filters.type === def.key;
      pill.setAttribute('aria-pressed', String(pressed));
      const ic = document.createElement('i');
      ic.className = def.icon;
      ic.setAttribute('aria-hidden', 'true');
      pill.append(ic, document.createTextNode(this.copy(def.label)));
      pill.addEventListener('click', () => {
        if (def.key === 'verified') {
          this.filters.verifiedOnly = !this.filters.verifiedOnly;
        } else {
          this.filters.type = def.key;
          if (def.key === 'all') this.filters.verifiedOnly = false;
        }
        for (const button of pills.querySelectorAll('.pm-filter-pill')) {
          const k = button.dataset.filter;
          const active = k === 'verified' ? Boolean(this.filters.verifiedOnly) : this.filters.type === k;
          button.setAttribute('aria-pressed', String(active));
        }
        this.loadPluginList();
      });
      pills.append(pill);
    }

    toolbar.append(searchRow, pills);

    // 3. Trust boundary note
    const note = document.createElement('div');
    note.className = 'pm-boundary-note';
    const noteIcon = document.createElement('i');
    noteIcon.className = 'fas fa-shield-halved';
    noteIcon.setAttribute('aria-hidden', 'true');
    const noteText = document.createElement('span');
    noteText.textContent = this.copy(
      'Declarative data presets (such as annotation palettes) activate immediately once verified. Downloaded JavaScript is never executed.'
    );
    note.append(noteIcon, noteText);

    // 4. Plugin Grid
    const pluginList = document.createElement('div');
    pluginList.id = 'plugin-list';
    pluginList.className = 'pm-market-grid';

    container.append(header, toolbar, note, pluginList);
  }

  syncSourceFilterOptions() {
    const select = document.getElementById('marketplace-source-filter');
    if (!select) return;
    const sources = this.config?.getEnabledSources?.() || [...(this.marketplace?.marketplaceSources?.values() || [])];
    const current = this.filters.source || 'all';
    select.replaceChildren();
    select.add(new Option(this.copy('All sources'), 'all'));
    for (const source of sources) {
      if (!source?.id) continue;
      select.add(new Option(source.name || source.id, source.id));
    }
    select.value = [...select.options].some(opt => opt.value === current) ? current : 'all';
    this.filters.source = select.value;
    select.hidden = sources.length <= 1;
  }

  applyClientFilters(plugins = []) {
    return plugins.filter(plugin => {
      if (!plugin) return false;
      const sourceId = typeof plugin.source === 'string' ? plugin.source : plugin.source?.id;
      if (this.filters.source && this.filters.source !== 'all' && sourceId !== this.filters.source) return false;
      if (this.filters.type && this.filters.type !== 'all' && plugin.type !== this.filters.type) return false;
      if (this.filters.verifiedOnly && !plugin.publisherId) return false;
      return true;
    });
  }

  async loadPluginList() {
    const pluginList = document.getElementById('plugin-list');
    const status = document.getElementById('marketplace-status');
    if (!pluginList || !status) return;
    const request = (this.listRequest = (this.listRequest || 0) + 1);
    status.textContent = this.copy('Loading plugin catalog…');
    try {
      const rawPlugins = await this.marketplace.searchPlugins(this.searchQuery || '', {});
      if (request !== this.listRequest) return;
      const plugins = this.applyClientFilters(rawPlugins);
      pluginList.replaceChildren();
      if (plugins.length) {
        for (const plugin of plugins) pluginList.append(this.createMarketplaceCard(plugin));
        status.textContent = `${plugins.length} ${this.copy('catalog records')}`;
      } else {
        pluginList.append(this.createEmptyState(rawPlugins.length));
        status.textContent = this.copy('No matching catalog records');
      }
    } catch (error) {
      if (request !== this.listRequest) return;
      pluginList.replaceChildren(this.createEmptyState(0, error.message));
      status.textContent = `${this.copy('Catalog error')}: ${error.message}`;
    }
  }

  createEmptyState(totalCatalogCount = 0, errorMessage = null) {
    const box = document.createElement('div');
    box.className = 'pm-market-empty';

    const iconWrap = document.createElement('div');
    iconWrap.className = 'pm-market-empty-icon';
    const ic = document.createElement('i');

    const title = document.createElement('h4');
    const desc = document.createElement('p');
    const actions = document.createElement('div');
    actions.className = 'pm-market-empty-actions';

    const addBtn = (label, cls, handler) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = cls;
      btn.textContent = this.copy(label);
      btn.addEventListener('click', handler);
      actions.append(btn);
    };

    const hasActiveFilter = Boolean(
      this.searchQuery || this.filters.type !== 'all' || this.filters.verifiedOnly || this.filters.source !== 'all'
    );

    if (errorMessage || (totalCatalogCount === 0 && this.lastConnection.checked && !this.lastConnection.connected)) {
      ic.className = 'fas fa-plug-circle-xmark';
      title.textContent = this.copy('Marketplace server unavailable');
      desc.textContent =
        errorMessage ||
        this.copy(
          'Could not reach any enabled marketplace source. Start the local server (npm run marketplace:start) or adjust the source URL in Sources.'
        );
      addBtn('Retry connection', 'btn btn-primary', () => this.refreshPlugins());
      addBtn('Configure sources', 'btn btn-secondary', () => this.showConfiguration());
      if (window.pluginManagementUI?.switchTab) {
        addBtn('Import local ZIP', 'btn btn-secondary', () => window.pluginManagementUI.switchTab('available'));
      }
    } else if (hasActiveFilter) {
      ic.className = 'fas fa-magnifying-glass';
      title.textContent = this.copy('No plugins match your filters');
      desc.textContent = this.copy('Try clearing your search query or switching back to All categories.');
      addBtn('Reset filters', 'btn btn-primary', () => {
        this.filters.type = 'all';
        this.filters.verifiedOnly = false;
        this.filters.source = 'all';
        this.syncSourceFilterOptions();
        for (const button of document.querySelectorAll('.pm-filter-pill')) {
          button.setAttribute('aria-pressed', String(button.dataset.filter === 'all'));
        }
        this.clearSearch();
      });
    } else {
      ic.className = 'fas fa-box-open';
      title.textContent = this.copy('No plugins published yet');
      desc.textContent = this.copy(
        'The connected catalog has no published releases yet. You can submit a package or import a local ZIP directly.'
      );
      addBtn('Refresh', 'btn btn-primary', () => this.refreshPlugins());
      addBtn('Submit plugin', 'btn btn-secondary', () => this.showSubmissionDialog());
      if (window.pluginManagementUI?.switchTab) {
        addBtn('Import local ZIP', 'btn btn-secondary', () => window.pluginManagementUI.switchTab('available'));
      }
    }

    ic.setAttribute('aria-hidden', 'true');
    iconWrap.append(ic);
    box.append(iconWrap, title, desc, actions);
    return box;
  }

  createMarketplaceCard(plugin) {
    const card = document.createElement('article');
    const source = typeof plugin.source === 'string' ? plugin.source : plugin.source?.id;
    const info = this.getPluginInstallInfo(plugin.id, plugin.version, source);
    card.className = 'plugin-center-market-card';
    card.dataset.pluginId = plugin.id;
    card.dataset.pluginStatus = info.status;

    const top = document.createElement('div');
    top.className = 'pm-card-top';

    const iconWrap = document.createElement('div');
    const typeKey = ['visualization', 'function', 'utility'].includes(plugin.type) ? plugin.type : 'function';
    iconWrap.className = `pm-card-icon type-${typeKey}`;
    const icon = document.createElement('i');
    icon.className =
      plugin.execution === 'data'
        ? 'fas fa-palette'
        : typeKey === 'visualization'
          ? 'fas fa-chart-area'
          : typeKey === 'utility'
            ? 'fas fa-toolbox'
            : 'fas fa-code';
    icon.setAttribute('aria-hidden', 'true');
    iconWrap.append(icon);

    const headingBlock = document.createElement('div');
    headingBlock.className = 'pm-card-heading-block';

    const titleRow = document.createElement('div');
    titleRow.className = 'pm-card-title-row';

    const heading = document.createElement('h4');
    heading.textContent = plugin.name || plugin.id;

    const versionBadge = document.createElement('span');
    versionBadge.className = 'pm-version-badge';
    versionBadge.textContent = `v${plugin.version || 'Unknown'}`;

    titleRow.append(heading, versionBadge);

    const status = document.createElement('p');
    status.className = 'plugin-center-market-status';
    const statusChip = document.createElement('span');
    statusChip.className = `pm-status-chip status-${info.status}`;
    statusChip.textContent = info.label;
    status.append(statusChip, document.createTextNode(` · ${info.receiptLabel}${info.version ? ` · Local v${info.version}` : ''}`));
    if (plugin.downloadAvailable === false) {
      status.append(document.createTextNode(' · ' + (plugin.unavailableReason || 'No verified archive')));
    }

    headingBlock.append(titleRow, status);
    top.append(iconWrap, headingBlock);

    const description = document.createElement('p');
    description.className = 'pm-card-desc';
    description.textContent = plugin.description || this.copy('No description provided.');

    const meta = document.createElement('div');
    meta.className = 'pm-card-meta';

    const addMetaChip = (iconClass, text, extraClass = '') => {
      const chip = document.createElement('span');
      chip.className = `pm-meta-chip${extraClass ? ' ' + extraClass : ''}`;
      const ic = document.createElement('i');
      ic.className = iconClass;
      ic.setAttribute('aria-hidden', 'true');
      chip.append(ic, document.createTextNode(text));
      meta.append(chip);
    };

    addMetaChip('fas fa-server', `${source || 'Unknown'}${info.source && info.source !== source ? ` (Local: ${info.source})` : ''}`);
    if (plugin.publisherId) {
      addMetaChip('fas fa-shield-halved', `Publisher: ${plugin.publisherId}`, 'is-verified-publisher');
    } else {
      addMetaChip('fas fa-user', plugin.author || this.copy('Publisher unverified'));
    }
    if (plugin.execution === 'data') {
      addMetaChip('fas fa-swatchbook', this.copy('Declarative preset'), 'is-data-plugin');
    }

    const actions = document.createElement('div');
    actions.className = 'plugin-center-market-actions';
    const addAction = (text, cls, iconClass, handler) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = cls;
      if (iconClass) {
        const ic = document.createElement('i');
        ic.className = iconClass;
        ic.setAttribute('aria-hidden', 'true');
        button.append(ic);
      }
      button.append(document.createTextNode(text));
      button.disabled = this.activeOperations?.has(plugin.id) || false;
      button.addEventListener('click', handler);
      actions.append(button);
    };

    if (plugin.downloadAvailable !== false) {
      if (info.needsUpdate) {
        addAction(`Update to v${plugin.version}`, 'btn btn-primary', 'fas fa-arrow-up', () =>
          this.updatePlugin(plugin.id, plugin)
        );
      } else if (!info.hasLocalRecord && source) {
        addAction('Install package', 'btn btn-primary', 'fas fa-download', () => this.installPlugin(plugin.id, plugin));
      }
    }
    addAction('Details', 'btn btn-secondary', 'fas fa-circle-info', () => this.showPluginDetailsModal(plugin));

    card.append(top, description, meta, actions);
    return card;
  }

  async checkConnectionStatus() {
    const pill = document.getElementById('connection-status');
    if (!pill || !this.config) return;

    const label = pill.querySelector('.pm-connection-label') || pill;
    pill.classList.remove('is-connected', 'is-disconnected');
    pill.classList.add('is-checking');
    label.textContent = this.copy('Checking connection…');

    try {
      const sources = this.config.getEnabledSources();
      let connectedSource = null;
      let latencyMs = null;

      for (const source of sources) {
        const result = await this.config.testSource(source);
        if (result.success) {
          connectedSource = source;
          latencyMs = result.responseTime;
          break;
        }
      }

      pill.classList.remove('is-checking');
      if (connectedSource) {
        this.lastConnection = { checked: true, connected: true, detail: connectedSource.url };
        pill.classList.add('is-connected');
        const host = (() => {
          try {
            return new URL(connectedSource.url).host;
          } catch {
            return connectedSource.id;
          }
        })();
        label.textContent = `${this.copy('Connected')} · ${host}${typeof latencyMs === 'number' ? ` (${latencyMs}ms)` : ''}`;
      } else {
        this.lastConnection = { checked: true, connected: false, detail: '' };
        pill.classList.add('is-disconnected');
        label.textContent = this.copy('Disconnected');
      }
    } catch {
      this.lastConnection = { checked: true, connected: false, detail: '' };
      pill.classList.remove('is-checking');
      pill.classList.add('is-disconnected');
      label.textContent = this.copy('Disconnected');
    }
  }

  getPluginInstallInfo(pluginId, marketVersion = null, catalogSource = null) {
    const manager = this.marketplace?.pluginManager;
    const receipt = this.marketplace?.installedPlugins?.get(pluginId);
    const registered = !!manager?.getPlugin?.(pluginId);
    const reported = manager?.getPluginStatus?.(pluginId);
    let status = reported || (registered ? 'unverified' : receipt ? 'missing' : 'catalog-only');
    if (!registered && !receipt) status = 'catalog-only';
    if (['verification-failed', 'persistence-failed'].includes(receipt?.verificationStatus) && status !== 'missing') {
      status = 'blocked';
    }
    const labels = {
      ready: 'Ready',
      disabled: 'Disabled',
      'metadata-only': 'Metadata only',
      missing: 'Missing / not registered',
      blocked: 'Blocked',
      unverified: 'Unverified',
      'catalog-only': 'Catalog only',
    };
    const source = typeof receipt?.source === 'string' ? receipt.source : receipt?.source?.id;
    const isInstalled =
      receipt?.verificationStatus === 'verified' &&
      /^[a-f0-9]{64}$/i.test(receipt.packageSha256 || '') &&
      /^[a-f0-9]{64}$/i.test(receipt.installedSha256 || '');
    const version = receipt?.version || manager?.getPlugin?.(pluginId)?.version || null;
    const needsUpdate =
      !receipt?.pinned &&
      isInstalled &&
      registered &&
      status !== 'blocked' &&
      status !== 'missing' &&
      !!source &&
      source !== 'manual' &&
      source === catalogSource &&
      this.compareVersions(version, marketVersion);
    return {
      status,
      label: labels[status] || 'Unverified',
      receipt,
      version,
      source,
      isInstalled,
      needsUpdate,
      hasLocalRecord: registered || !!receipt,
      receiptLabel: isInstalled
        ? 'Package receipt recorded'
        : receipt
          ? 'Package receipt unverified'
          : 'No package receipt',
    };
  }

  compareVersions(installedVersion, marketVersion) {
    if (!installedVersion || !marketVersion) return false;
    return this.marketplace.compareVersions(marketVersion, installedVersion) > 0;
  }

  reviewDependencies(plan) {
    return (
      plan.length <= 1 ||
      window.confirm(
        'Review exact packages and declared permissions (none granted):\n' +
          plan.map(item => item.id + '@' + item.version + ' ' + JSON.stringify(item.permissions)).join('\n')
      )
    );
  }

  async updatePlugin(pluginId, selected) {
    this.activeOperations ||= new Set();
    if (this.activeOperations.has(pluginId)) return;
    const catalogSource = selected?.source?.id || selected?.source;
    const info = this.getPluginInstallInfo(pluginId, selected?.version, catalogSource);
    if (
      !info.needsUpdate ||
      !window.confirm(
        `Update ${pluginId} from v${info.version} to v${selected.version} using ${catalogSource}?\nDeclared access before: ${JSON.stringify(info.receipt?.manifest?.permissions || [])}\nDeclared access after: ${JSON.stringify(selected.permissions || [])}\nDependencies: ${JSON.stringify(selected.dependencies || [])}\nNo code execution or access granted.`
      )
    ) {
      return;
    }
    this.activeOperations.add(pluginId);
    const status = document.getElementById('marketplace-status');
    try {
      if (status) status.textContent = `Updating ${pluginId}…`;
      const result = await this.marketplace.updateManager.updatePlugin(pluginId, {
        automatic: false,
        reviewed: selected,
        reviewPlan: this.reviewDependencies,
      });
      if (!result?.success) throw new Error(result?.error || 'Update failed');
      const current = this.getPluginInstallInfo(pluginId);
      if (
        !current.isInstalled ||
        current.status === 'missing' ||
        (result.toVersion && current.version !== result.toVersion)
      ) {
        throw new Error('Verified update receipt unavailable');
      }
      if (status) {
        status.textContent =
          result.action === 'already-updated'
            ? `${pluginId}: already up to date`
            : `${pluginId}: package updated to v${current.version}; runtime status ${current.label}`;
      }
      window.pluginManagementUI?.refreshPluginLists?.();
    } catch (error) {
      if (status) status.textContent = `Update failed: ${error.message}`;
    } finally {
      this.activeOperations.delete(pluginId);
      const outcome = status?.textContent;
      await this.loadPluginList();
      if (status && outcome) status.textContent = outcome;
    }
  }

  async installPlugin(pluginId, selected) {
    this.activeOperations ||= new Set();
    if (this.activeOperations.has(pluginId)) return;
    const source = selected?.source?.id || selected?.source;
    if (!source || selected?.id !== pluginId || this.getPluginInstallInfo(pluginId).hasLocalRecord) return;
    if (
      !window.confirm(
        `Install package ${pluginId} v${selected.version} from ${source}? Declared permissions: ${JSON.stringify(selected.permissions || [])}. No permissions granted. Downloaded plugin code is not executed.`
      )
    ) {
      return;
    }
    this.activeOperations.add(pluginId);
    const status = document.getElementById('marketplace-status');
    try {
      if (status) status.textContent = `Installing ${pluginId}…`;
      const result = await this.marketplace.installPlugin(pluginId, {
        plugin: selected,
        requireDisk: true,
        ...(selected.dependencies?.length ? { reviewPlan: this.reviewDependencies } : {}),
      });
      if (!result?.success) throw new Error(result?.error || 'Installation failed');
      const current = this.getPluginInstallInfo(pluginId);
      if (
        !current.isInstalled ||
        current.status === 'missing' ||
        current.version !== selected.version ||
        current.source !== source
      ) {
        throw new Error('Verified installation receipt unavailable');
      }
      if (status) status.textContent = `${pluginId}: package installed; runtime status ${current.label}`;
      window.pluginManagementUI?.refreshPluginLists?.();
    } catch (error) {
      if (status) status.textContent = `Installation failed: ${error.message}`;
    } finally {
      this.activeOperations.delete(pluginId);
      const outcome = status?.textContent;
      await this.loadPluginList();
      if (status && outcome) status.textContent = outcome;
    }
  }

  async searchPlugins() {
    const searchInput = document.getElementById('plugin-search');
    if (!searchInput) return;
    const newQuery = searchInput.value.trim();
    const clearBtn = document.getElementById('clear-search-btn');
    if (clearBtn) clearBtn.hidden = !newQuery;
    if (newQuery !== this.searchQuery) {
      this.searchQuery = newQuery;
      await this.loadPluginList();
    }
  }

  async clearSearch() {
    const searchInput = document.getElementById('plugin-search');
    if (searchInput) searchInput.value = '';
    const clearBtn = document.getElementById('clear-search-btn');
    if (clearBtn) clearBtn.hidden = true;
    this.searchQuery = '';
    await this.loadPluginList();
  }

  async refreshPlugins() {
    if (this.marketplace?.searchCache) this.marketplace.searchCache.clear();
    if (this.marketplace?.loadMarketplaceSources) {
      this.marketplace.marketplaceSources.clear();
      await this.marketplace.loadMarketplaceSources();
    }
    this.syncSourceFilterOptions();
    await this.checkConnectionStatus();
    await this.loadPluginList();
  }

  showPluginDetailsModal(plugin) {
    document.getElementById('plugin-details-modal')?.remove();
    const backdrop = document.createElement('div');
    backdrop.id = 'plugin-details-modal';
    backdrop.className = 'details-modal-backdrop';

    const content = document.createElement('div');
    content.className = 'details-modal-content';
    content.setAttribute('role', 'dialog');
    content.setAttribute('aria-modal', 'true');

    const header = document.createElement('div');
    header.className = 'details-header';
    const title = document.createElement('h2');
    title.textContent = plugin.name || plugin.id;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'details-close-btn';
    close.textContent = '×';
    close.setAttribute('aria-label', this.copy('Close'));
    const dismiss = () => {
      document.removeEventListener('keydown', onKey);
      backdrop.remove();
    };
    const onKey = event => {
      if (event.key === 'Escape') dismiss();
    };
    document.addEventListener('keydown', onKey);
    close.addEventListener('click', dismiss);
    header.append(title, close);

    const body = document.createElement('div');
    body.className = 'details-body';
    const info = this.getPluginInstallInfo(plugin.id);

    if (plugin.description) {
      const description = document.createElement('p');
      description.style.margin = '0';
      description.textContent = plugin.description;
      body.append(description);
    }

    const evidence = document.createElement('dl');
    evidence.className = 'pm-details-grid';
    const add = (label, value) => {
      const dt = document.createElement('dt');
      dt.textContent = this.copy(label);
      const dd = document.createElement('dd');
      dd.textContent = String(value ?? 'Not recorded');
      evidence.append(dt, dd);
    };
    add('Plugin ID', plugin.id);
    add('Catalog version', plugin.version);
    add('Catalog source', plugin.source?.id || plugin.source);
    add('Publisher', plugin.publisherId || 'Unverified');
    add('Execution mode', plugin.execution || 'metadata');
    add('Local version', info.version);
    add('Local source', info.source);
    add('Runtime status', info.label);
    add('Installation evidence', info.receiptLabel);
    add('Last verification outcome', info.receipt?.verificationStatus);
    add('Package SHA-256 (stored)', info.receipt?.packageSha256);
    add('Installed SHA-256 (stored)', info.receipt?.installedSha256);

    const note = document.createElement('div');
    note.className = 'pm-boundary-note';
    const noteIcon = document.createElement('i');
    noteIcon.className = 'fas fa-circle-info';
    noteIcon.setAttribute('aria-hidden', 'true');
    const noteText = document.createElement('span');
    noteText.textContent = this.copy(
      'Catalog entries and stored receipts do not prove execution readiness or a fresh disk audit.'
    );
    note.append(noteIcon, noteText);

    body.append(evidence, note);
    content.append(header, body);
    backdrop.append(content);
    backdrop.addEventListener('click', event => {
      if (event.target === backdrop) dismiss();
    });
    document.body.append(backdrop);
    close.focus();
  }

  showConfiguration() {
    if (!this.config) return;
    this.config.showConfiguration({
      onSaved: () => this.refreshPlugins(),
    });
  }

  showSubmissionDialog() {
    if (!this.submissionUI) return;
    this.submissionUI.showSubmissionDialog();
  }

  closeMarketplace() {
    const standalone = document.getElementById('plugin-marketplace-window');
    if (standalone) standalone.remove();
    this.isOpen = false;
  }

  focusMarketplaceWindow() {
    const standalone = document.getElementById('plugin-marketplace-window');
    if (standalone) standalone.style.zIndex = '10025';
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = PluginMarketplaceUI;
} else if (typeof window !== 'undefined') {
  window.PluginMarketplaceUI = PluginMarketplaceUI;
}
