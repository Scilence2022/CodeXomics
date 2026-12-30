/**
 * PluginMarketplaceConfig - Theme-aware marketplace source and connection manager.
 */
class PluginMarketplaceConfig {
  constructor(configManager, marketplace = null) {
    this.configManager = configManager;
    this.marketplace = marketplace;
    this.defaultConfig = {
      sources: [
        {
          id: 'localhost',
          name: 'Local Marketplace Server',
          url: 'http://127.0.0.1:3001/api/v1',
          priority: 0,
          trusted: true,
          enabled: true,
          description: 'Local development server for testing',
        },
        {
          id: 'official',
          name: 'CodeXomics Official Repository',
          url: 'https://plugins.genomeexplorer.org/api/v1',
          priority: 1,
          trusted: true,
          enabled: false,
          description: 'Official plugin repository',
        },
      ],
      settings: {
        autoUpdate: false,
        checkInterval: 3600000,
        maxConcurrentDownloads: 3,
        enableSecurityValidation: false,
        cacheTimeout: 3600000,
        defaultPort: 3001,
        mcpServerPort: 3000,
      },
      submission: {
        enabled: true,
        maxFileSize: '32MB',
        allowedFileTypes: ['.zip'],
        requiredFields: ['name', 'description', 'version', 'author', 'category', 'type'],
      },
    };

    this.currentConfig = null;
    this.initialize();
  }

  copy(text) {
    return window.i18nManager?.copy?.(text) || text;
  }

  initialize() {
    this.currentConfig = this.loadConfig();
  }

  loadConfig() {
    try {
      const stored = this.configManager?.get('marketplace') || {};
      return this.mergeConfig(this.defaultConfig, stored);
    } catch (error) {
      console.error('Failed to load marketplace config:', error);
      return JSON.parse(JSON.stringify(this.defaultConfig));
    }
  }

  async saveConfig() {
    try {
      if (this.configManager?.setAndSaveImmediate) {
        const savedSources = await this.configManager.setAndSaveImmediate(
          'marketplace.sources',
          this.currentConfig.sources
        );
        const savedSettings = await this.configManager.setAndSaveImmediate(
          'marketplace.settings',
          this.currentConfig.settings
        );
        if (!savedSources || !savedSettings) return false;
      } else {
        this.configManager?.set?.('marketplace', this.currentConfig);
      }
      if (this.marketplace) {
        this.marketplace.marketplaceSources.clear();
        for (const source of this.getEnabledSources()) {
          this.marketplace.marketplaceSources.set(source.id, {
            ...source,
            lastSync: 0,
            syncInProgress: false,
            errorCount: 0,
            plugins: new Map(),
          });
        }
        await this.marketplace.syncSourcesToMain?.();
      }
      return true;
    } catch (error) {
      console.error('Failed to save marketplace config:', error);
      return false;
    }
  }

  mergeConfig(defaultConfig, storedConfig) {
    const merged = JSON.parse(JSON.stringify(defaultConfig));

    if (Array.isArray(storedConfig.sources) && storedConfig.sources.length) {
      const byId = new Map(merged.sources.map(src => [src.id, src]));
      const combined = [];
      for (const storedSource of storedConfig.sources) {
        if (!storedSource?.id || typeof storedSource.url !== 'string') continue;
        const base = byId.get(storedSource.id);
        combined.push(base ? { ...base, ...storedSource } : { ...storedSource });
        byId.delete(storedSource.id);
      }
      for (const leftover of byId.values()) combined.push(leftover);
      merged.sources = combined;
    }

    if (storedConfig.settings) {
      merged.settings = { ...merged.settings, ...storedConfig.settings };
    }

    if (storedConfig.submission) {
      merged.submission = { ...merged.submission, ...storedConfig.submission };
    }

    return merged;
  }

  isSafeSourceUrl(rawUrl) {
    try {
      const url = new URL(rawUrl);
      if (url.username || url.password || url.search || url.hash) return false;
      return (
        url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      );
    } catch {
      return false;
    }
  }

  getSources() {
    return this.currentConfig.sources || [];
  }

  getEnabledSources() {
    return this.getSources().filter(source => source.enabled);
  }

  getSettings() {
    return this.currentConfig.settings || {};
  }

  updateSettings(newSettings) {
    this.currentConfig.settings = { ...this.currentConfig.settings, ...newSettings };
    return this.saveConfig();
  }

  getSubmissionConfig() {
    return this.currentConfig.submission || {};
  }

  updateSubmissionConfig(newSubmissionConfig) {
    this.currentConfig.submission = { ...this.currentConfig.submission, ...newSubmissionConfig };
    return this.saveConfig();
  }

  async testSource(source) {
    try {
      if (!this.isSafeSourceUrl(source?.url)) {
        throw new Error('Unsafe marketplace source URL (use HTTPS or loopback HTTP)');
      }
      const startTime = Date.now();
      const base = source.url.replace(/\/+$/, '');
      const response = await fetch(`${base}/health`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      const responseTime = Date.now() - startTime;
      if (response.ok) {
        return {
          success: true,
          message: `${this.copy('Connected')} (${responseTime}ms)`,
          responseTime,
        };
      }
      throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      return {
        success: false,
        message: error.message || 'Connection failed',
      };
    }
  }

  showConfiguration(options = {}) {
    this.currentConfig = this.loadConfig();
    document.querySelector('.marketplace-config-modal')?.remove();
    const modal = this.createConfigurationModal(options);
    document.body.appendChild(modal);
    return modal;
  }

  createConfigurationModal({ onSaved } = {}) {
    const draftSources = JSON.parse(JSON.stringify(this.getSources()));
    const builtInIds = new Set(['localhost', 'official', 'community']);

    const modal = document.createElement('div');
    modal.className = 'marketplace-config-modal';

    const overlay = document.createElement('div');
    overlay.className = 'marketplace-config-overlay';

    const dialog = document.createElement('div');
    dialog.className = 'marketplace-config-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', this.copy('Marketplace Sources'));

    const header = document.createElement('div');
    header.className = 'marketplace-config-header';
    const heading = document.createElement('h2');
    const hIcon = document.createElement('i');
    hIcon.className = 'fas fa-sliders';
    hIcon.setAttribute('aria-hidden', 'true');
    heading.append(hIcon, document.createTextNode(this.copy('Marketplace Sources')));
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'marketplace-config-close';
    closeBtn.setAttribute('aria-label', this.copy('Close'));
    closeBtn.textContent = '×';
    header.append(heading, closeBtn);

    const content = document.createElement('div');
    content.className = 'marketplace-config-content';

    const sourcesSection = document.createElement('div');
    sourcesSection.className = 'pm-config-section';
    const sourcesHeading = document.createElement('h3');
    sourcesHeading.innerHTML = `<i class="fas fa-server" aria-hidden="true"></i>`;
    sourcesHeading.append(document.createTextNode(this.copy('Configured Sources')));
    const sourcesList = document.createElement('div');
    sourcesList.id = 'sources-list';
    sourcesList.style.display = 'flex';
    sourcesList.style.flexDirection = 'column';
    sourcesList.style.gap = '8px';
    sourcesSection.append(sourcesHeading, sourcesList);

    const addSection = document.createElement('div');
    addSection.className = 'pm-config-section';
    const addHeading = document.createElement('h3');
    addHeading.innerHTML = `<i class="fas fa-plus" aria-hidden="true"></i>`;
    addHeading.append(document.createTextNode(this.copy('Add Custom Source')));
    const addRow = document.createElement('div');
    addRow.className = 'pm-add-source-row';
    const newIdInput = document.createElement('input');
    newIdInput.type = 'text';
    newIdInput.placeholder = this.copy('Source ID (e.g. lab)');
    newIdInput.setAttribute('aria-label', this.copy('Source ID'));
    const newUrlInput = document.createElement('input');
    newUrlInput.type = 'text';
    newUrlInput.placeholder = 'https://plugins.example.org/api/v1';
    newUrlInput.setAttribute('aria-label', this.copy('Source URL'));
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-secondary';
    addBtn.textContent = this.copy('Add');
    addRow.append(newIdInput, newUrlInput, addBtn);
    addSection.append(addHeading, addRow);

    content.append(sourcesSection, addSection);

    const footer = document.createElement('div');
    footer.className = 'marketplace-config-footer';
    const statusLine = document.createElement('span');
    statusLine.className = 'pm-config-status';
    statusLine.setAttribute('role', 'status');
    const testAllBtn = document.createElement('button');
    testAllBtn.type = 'button';
    testAllBtn.id = 'test-connection-btn';
    testAllBtn.className = 'btn btn-secondary';
    testAllBtn.textContent = this.copy('Test Connections');
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.id = 'cancel-config-btn';
    cancelBtn.className = 'btn btn-secondary';
    cancelBtn.textContent = this.copy('Cancel');
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.id = 'save-config-btn';
    saveBtn.className = 'btn btn-primary';
    saveBtn.textContent = this.copy('Save');
    footer.append(statusLine, testAllBtn, cancelBtn, saveBtn);

    dialog.append(header, content, footer);
    overlay.append(dialog);
    modal.append(overlay);

    const rowTestOutputs = new Map();
    const renderSources = () => {
      sourcesList.replaceChildren();
      rowTestOutputs.clear();
      draftSources.forEach((source, index) => {
        const row = document.createElement('div');
        row.className = 'pm-source-row';

        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.checked = Boolean(source.enabled);
        toggle.setAttribute('aria-label', `${this.copy('Enable')} ${source.name || source.id}`);
        toggle.addEventListener('change', () => {
          source.enabled = toggle.checked;
        });

        const fields = document.createElement('div');
        fields.className = 'pm-source-fields';

        const meta = document.createElement('div');
        meta.className = 'pm-source-meta';
        const nameSpan = document.createElement('span');
        nameSpan.className = 'pm-source-name';
        nameSpan.textContent = source.name || source.id;
        const idChip = document.createElement('span');
        idChip.className = 'pm-version-badge';
        idChip.textContent = source.id;
        const testOut = document.createElement('span');
        testOut.className = 'pm-source-test-result';
        rowTestOutputs.set(source.id, testOut);
        meta.append(nameSpan, idChip, testOut);

        const urlInput = document.createElement('input');
        urlInput.type = 'text';
        urlInput.className = 'pm-source-url-input';
        urlInput.value = source.url || '';
        urlInput.setAttribute('aria-label', `${source.id} URL`);
        urlInput.addEventListener('input', () => {
          source.url = urlInput.value.trim();
        });

        fields.append(meta, urlInput);

        const rowActions = document.createElement('div');
        rowActions.style.display = 'flex';
        rowActions.style.gap = '6px';

        const testBtn = document.createElement('button');
        testBtn.type = 'button';
        testBtn.className = 'pm-icon-btn';
        testBtn.textContent = this.copy('Test');
        testBtn.addEventListener('click', async () => {
          testBtn.disabled = true;
          testOut.className = 'pm-source-test-result';
          testOut.textContent = this.copy('Testing…');
          const res = await this.testSource(source);
          testOut.className = `pm-source-test-result ${res.success ? 'ok' : 'fail'}`;
          testOut.textContent = res.message;
          testBtn.disabled = false;
        });
        rowActions.append(testBtn);

        if (!builtInIds.has(source.id)) {
          const removeBtn = document.createElement('button');
          removeBtn.type = 'button';
          removeBtn.className = 'pm-icon-btn';
          removeBtn.setAttribute('aria-label', `${this.copy('Remove')} ${source.id}`);
          removeBtn.innerHTML = '<i class="fas fa-trash" aria-hidden="true"></i>';
          removeBtn.addEventListener('click', () => {
            draftSources.splice(index, 1);
            renderSources();
          });
          rowActions.append(removeBtn);
        }

        row.append(toggle, fields, rowActions);
        sourcesList.append(row);
      });
    };

    renderSources();

    addBtn.addEventListener('click', () => {
      const id = newIdInput.value.trim();
      const url = newUrlInput.value.trim().replace(/\/+$/, '');
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
        statusLine.textContent = this.copy('Source ID must use letters, digits, hyphens, or underscores.');
        return;
      }
      if (draftSources.some(s => s.id === id)) {
        statusLine.textContent = this.copy('A source with that ID already exists.');
        return;
      }
      if (!this.isSafeSourceUrl(url)) {
        statusLine.textContent = this.copy('URL must use HTTPS or loopback HTTP without credentials or query strings.');
        return;
      }
      draftSources.push({
        id,
        name: id,
        url,
        priority: draftSources.length,
        enabled: true,
      });
      newIdInput.value = '';
      newUrlInput.value = '';
      statusLine.textContent = '';
      renderSources();
    });

    const dismiss = () => {
      document.removeEventListener('keydown', onKey);
      modal.remove();
    };
    const onKey = event => {
      if (event.key === 'Escape') dismiss();
    };
    document.addEventListener('keydown', onKey);
    closeBtn.addEventListener('click', dismiss);
    cancelBtn.addEventListener('click', dismiss);
    overlay.addEventListener('click', event => {
      if (event.target === overlay) dismiss();
    });

    testAllBtn.addEventListener('click', async () => {
      testAllBtn.disabled = true;
      statusLine.textContent = this.copy('Testing enabled sources…');
      let okCount = 0;
      const enabled = draftSources.filter(s => s.enabled);
      for (const source of enabled) {
        const out = rowTestOutputs.get(source.id);
        if (out) {
          out.className = 'pm-source-test-result';
          out.textContent = this.copy('Testing…');
        }
        const res = await this.testSource(source);
        if (res.success) okCount++;
        if (out) {
          out.className = `pm-source-test-result ${res.success ? 'ok' : 'fail'}`;
          out.textContent = res.message;
        }
      }
      statusLine.textContent = `${okCount}/${enabled.length} ${this.copy('sources reachable')}`;
      testAllBtn.disabled = false;
    });

    saveBtn.addEventListener('click', async () => {
      for (const source of draftSources) {
        if (source.enabled && !this.isSafeSourceUrl(source.url)) {
          statusLine.textContent = `${source.id}: ${this.copy('URL must use HTTPS or loopback HTTP.')}`;
          return;
        }
      }
      saveBtn.disabled = true;
      const previousSources = this.currentConfig.sources;
      this.currentConfig.sources = draftSources.map((s, idx) => ({
        ...s,
        url: s.url.replace(/\/+$/, ''),
        priority: idx,
      }));
      const saved = await this.saveConfig();
      if (!saved) {
        this.currentConfig.sources = previousSources;
        statusLine.textContent = this.copy('Failed to save marketplace sources.');
        saveBtn.disabled = false;
        return;
      }
      dismiss();
      if (typeof onSaved === 'function') await onSaved();
    });

    return modal;
  }
}

if (typeof window !== 'undefined') {
  window.PluginMarketplaceConfig = PluginMarketplaceConfig;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = PluginMarketplaceConfig;
}
