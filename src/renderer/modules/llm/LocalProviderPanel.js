class LocalProviderPanel {
  // ==========================================
  // Custom Endpoint - Saved Models Management
  // ==========================================

  /**
   * Get all saved configurations for the Custom Endpoint provider
   * Returns an object keyed by user-defined name, each value contains:
   * { baseUrl, model, apiKey, streamingSupport, savedAt }
   */
  static getLocalSavedConfigs(manager) {
    if (manager.localSavedConfigs) return manager.localSavedConfigs;
    try {
      const data = localStorage.getItem('localCustomConfigs');
      return data ? JSON.parse(data) : {};
    } catch (e) {
      console.error('Error loading local saved configs:', e);
      return {};
    }
  }
  static persistLocalSavedConfigs(manager, configs) {
    manager.localSavedConfigs = configs;
  }

  /**
   * Refresh the saved configurations dropdown and the optgroup in the model select
   */
  static refreshLocalSavedConfigs(manager) {
    const configs = manager.getLocalSavedConfigs();
    const names = Object.keys(configs);

    // Update the optgroup inside the main model select
    const optgroup = document.getElementById('localSavedModelsOptgroup');
    if (optgroup) {
      optgroup.innerHTML = '';
      if (names.length > 0) {
        optgroup.style.display = '';
        names.forEach(name => {
          const option = document.createElement('option');
          option.value = configs[name].model;
          option.textContent = `${name} (${configs[name].model})`;
          option.dataset.configName = name;
          optgroup.appendChild(option);
        });
      } else {
        optgroup.style.display = 'none';
      }
    }

    // Update the saved configurations list dropdown
    const listSelect = document.getElementById('localSavedConfigsList');
    if (listSelect) {
      listSelect.innerHTML = '<option value="" data-i18n-copy>-- Select a saved configuration --</option>';
      names.forEach(name => {
        const option = document.createElement('option');
        option.value = name;
        const cfg = configs[name];
        const date = cfg.savedAt ? new Date(cfg.savedAt).toLocaleDateString() : '';
        option.textContent = `${name} - ${cfg.model} @ ${cfg.baseUrl || 'default'}${date ? ` (${date})` : ''}`;
        listSelect.appendChild(option);
      });
    }
  }

  /**
   * Collect current Custom Endpoint form values into a config object
   */
  static collectLocalConfig() {
    const config = {};

    const nameField = document.getElementById('localConfigName');
    if (nameField) config.name = nameField.value.trim();

    const endpointField = document.getElementById('localEndpoint');
    if (endpointField) config.baseUrl = endpointField.value;

    const modelSelect = document.getElementById('localModel');
    if (modelSelect) {
      if (modelSelect.value === 'other') {
        const otherInput = document.getElementById('localModelOther');
        config.model = otherInput ? otherInput.value : '';
      } else {
        config.model = modelSelect.value;
      }
    }

    const apiKeyField = document.getElementById('localApiKey');
    if (apiKeyField) config.apiKey = apiKeyField.value;

    const streamingField = document.getElementById('localStreamingSupport');
    if (streamingField) config.streamingSupport = streamingField.checked;

    return config;
  }

  /**
   * Apply a saved configuration to the Custom Endpoint form fields
   */
  static applyLocalConfig(config) {
    const nameField = document.getElementById('localConfigName');
    if (nameField) nameField.value = config.name || '';

    const endpointField = document.getElementById('localEndpoint');
    if (endpointField) endpointField.value = config.baseUrl || 'http://localhost:11434/v1';

    const apiKeyField = document.getElementById('localApiKey');
    if (apiKeyField) apiKeyField.value = config.apiKey || '';

    const streamingField = document.getElementById('localStreamingSupport');
    if (streamingField) streamingField.checked = !!config.streamingSupport;

    // Set model: try to find it in the dropdown, otherwise use "other"
    const modelSelect = document.getElementById('localModel');
    const otherGroup = document.getElementById('localModelOtherGroup');
    const otherInput = document.getElementById('localModelOther');

    if (modelSelect && config.model) {
      let found = false;
      for (let i = 0; i < modelSelect.options.length; i++) {
        if (modelSelect.options[i].value === config.model) {
          modelSelect.value = config.model;
          found = true;
          break;
        }
      }
      if (!found) {
        modelSelect.value = 'other';
        if (otherInput) otherInput.value = config.model;
      }
      // Show/hide the "other" input
      if (otherGroup) {
        otherGroup.style.display = modelSelect.value === 'other' ? 'block' : 'none';
      }
    }
  }

  /**
   * Save current Custom Endpoint settings as a named configuration
   */
  static async saveLocalConfig(manager) {
    const config = manager.collectLocalConfig();

    if (!config.model) {
      manager.showNotification('Please select or enter a model name before saving', 'warning');
      return;
    }

    const name = config.name;
    if (!name) {
      manager.showNotification('Please enter a configuration name before saving', 'warning');
      return;
    }

    const configs = manager.getLocalSavedConfigs();

    // Check for overwrite
    if (configs[name]) {
      if (!confirm(`Configuration "${name}" already exists. Overwrite?`)) {
        return;
      }
    }

    config.savedAt = new Date().toISOString();
    configs[name] = config;
    manager.persistLocalSavedConfigs(configs);
    manager.refreshLocalSavedConfigs();

    // Select the newly saved config in the list
    const listSelect = document.getElementById('localSavedConfigsList');
    if (listSelect) listSelect.value = name;

    // Also update the active local provider so this.providers.local
    // stays in sync with what the user just saved to the named config.
    manager.providers.local.model = config.model;
    manager.providers.local.baseUrl = config.baseUrl || manager.providers.local.baseUrl;
    manager.providers.local.apiKey = config.apiKey ?? manager.providers.local.apiKey;
    manager.providers.local.streamingSupport = config.streamingSupport ?? manager.providers.local.streamingSupport;
    manager.syncDisabledModelsFromForm('local');
    manager.providers.local.enabled = manager.resolveProviderEnabled('local', manager.providers.local);

    // Persist active provider and saved configs to ConfigManager
    const result = await manager.persistProviderConfiguration();
    manager.notifyConfigurationSave(result, `Configuration "${name}" saved`);
  }

  /**
   * Clear the Custom Endpoint form for creating a new configuration
   */
  static newLocalConfig(manager) {
    // Clear all form fields
    const nameField = document.getElementById('localConfigName');
    if (nameField) nameField.value = '';

    const endpointField = document.getElementById('localEndpoint');
    if (endpointField) endpointField.value = 'http://localhost:11434/v1';

    const modelSelect = document.getElementById('localModel');
    if (modelSelect) modelSelect.value = 'qwen3:8b';

    const otherGroup = document.getElementById('localModelOtherGroup');
    if (otherGroup) otherGroup.style.display = 'none';

    const otherInput = document.getElementById('localModelOther');
    if (otherInput) otherInput.value = '';

    const apiKeyField = document.getElementById('localApiKey');
    if (apiKeyField) apiKeyField.value = '';

    const streamingField = document.getElementById('localStreamingSupport');
    if (streamingField) streamingField.checked = true;

    // Deselect in the saved configs dropdown
    const listSelect = document.getElementById('localSavedConfigsList');
    if (listSelect) listSelect.value = '';

    // Focus on the name field for immediate input
    if (nameField) nameField.focus();

    manager.showNotification('Form cleared — enter a name and configure your new endpoint', 'info');
  }

  /**
   * Load a selected configuration from the dropdown and apply it
   */
  static loadLocalConfig(manager) {
    const listSelect = document.getElementById('localSavedConfigsList');
    if (!listSelect || !listSelect.value) {
      manager.showNotification('Please select a configuration to load', 'warning');
      return;
    }

    const configName = listSelect.value;
    const configs = manager.getLocalSavedConfigs();
    const config = configs[configName];

    if (!config) {
      manager.showNotification(`Configuration "${configName}" not found`, 'error');
      return;
    }

    // Ensure the name field is present (backward compatibility for old data)
    if (!config.name) {
      config.name = configName;
    }

    manager.applyLocalConfig(config);
    manager.showNotification(`Configuration "${configName}" loaded`, 'success');
  }

  /**
   * Delete a selected configuration from the saved list
   */
  static async deleteLocalConfig(manager) {
    const listSelect = document.getElementById('localSavedConfigsList');
    if (!listSelect || !listSelect.value) {
      manager.showNotification('Please select a configuration to delete', 'warning');
      return;
    }

    const configName = listSelect.value;
    if (!confirm(`Delete configuration "${configName}"?`)) {
      return;
    }

    const configs = manager.getLocalSavedConfigs();
    delete configs[configName];
    manager.persistLocalSavedConfigs(configs);
    manager.refreshLocalSavedConfigs();

    // Sync deletion to ConfigManager
    const result = await manager.persistProviderConfiguration();
    manager.notifyConfigurationSave(result, `Configuration "${configName}" deleted`);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = LocalProviderPanel;
} else {
  window.LocalProviderPanel = LocalProviderPanel;
}
