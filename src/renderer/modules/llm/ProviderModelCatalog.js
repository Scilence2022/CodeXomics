class ProviderModelCatalog {
  // Prefer the deployment's advertised limit. Gateways can serve a smaller
  // window than the upstream model, even under exactly the same model id.
  static contextWindow(manager, providerKey, model, config = manager.providers[providerKey]) {
    const provider = manager.providers[providerKey];
    if (!provider || typeof model !== 'string' || !model) return null;
    const reported = provider.modelContextWindows?.[model];
    if (
      Number.isSafeInteger(reported) &&
      reported > 0 &&
      provider.modelsFingerprint === manager.getProviderCredentialFingerprint(config)
    ) {
      return { tokens: reported, source: 'provider' };
    }
    if (providerKey === 'local') return null;
    const id = model
      .toLowerCase()
      .replace(/^(deepseek(-ai)?|openai|google|moonshotai|z-ai|zai-org|qwen|x-ai|mistralai|meta-llama|meta)\//, '')
      .replace(/:free$/, '');
    // https://api-docs.deepseek.com/quick_start/pricing
    // https://developers.openai.com/api/docs/models/gpt-5.5
    // https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash
    // MiniMaxAI/MiniMax-M2.7 and M2.5 config.json (max_position_embeddings)
    let tokens;
    if (/^deepseek-(flash|v4(-pro|-flash)|v4\.1-flash)(-\d{4})?(-dsh|-web)?$/.test(id)) tokens = 1000000;
    if (/^gpt-5\.5(-pro)?(-\d{4}-\d{2}-\d{2})?$/.test(id)) tokens = 1050000;
    if (/^gemini-(3\.5-flash|3\.1-(pro|flash-lite))(-preview)?$/.test(id)) tokens = 1048576;
    if (/^minimax-m2\.7(-highspeed)?$/.test(id)) tokens = 204800;
    if (/^minimax-m2\.5(-highspeed)?$/.test(id)) tokens = 196608;
    if (/^kimi-k2/.test(id)) tokens = 262144;
    if (/^moonshot-v1-128k/.test(id)) tokens = 131072;
    if (/^moonshot-v1-32k/.test(id)) tokens = 32768;
    if (/^moonshot-v1-8k/.test(id)) tokens = 8192;
    if (/^glm-(5|4\.[67])/.test(id)) tokens = 200000;
    if (/^glm-(4\.5|4-(plus|flash))/.test(id)) tokens = 131072;
    if (/^qwen(3\.5-plus|(-turbo))$/.test(id)) tokens = 1000000;
    if (/^(qwen(3-max|3-coder-plus|-plus|-max)|qwq-plus)$/.test(id)) tokens = 131072;
    if (/^grok-4/.test(id)) tokens = 256000;
    if (/^grok-3/.test(id)) tokens = 131072;
    if (/^codestral/.test(id)) tokens = 256000;
    if (/^(mistral-(large|medium|small)|pixtral-large|magistral)/.test(id)) tokens = 128000;
    if (/^doubao-(seed-1-6|1-5-pro-256k)/.test(id)) tokens = 256000;
    if (/^doubao-1-5-thinking-pro/.test(id)) tokens = 128000;
    if (/^doubao-1-5-(pro|vision-pro)-32k/.test(id)) tokens = 32768;
    if (/^sonar-pro$/.test(id)) tokens = 200000;
    if (/^sonar(-reasoning-pro|-deep-research)?$/.test(id) && !tokens) tokens = 128000;
    return tokens ? { tokens, source: 'model specification' } : null;
  }

  static extractContextWindows(providerKey, data, output = false) {
    const entries = providerKey === 'google' ? data?.models : (data?.data ?? data);
    const windows = new Map();
    if (!Array.isArray(entries)) return windows;
    for (const entry of entries) {
      const id =
        providerKey === 'google' ? String(entry?.name || '').replace(/^models\//, '') : entry?.id || entry?.name;
      if (typeof id !== 'string' || !id.trim()) continue;
      // Input-only limits are conservative ceilings since we also reserve output.
      const value = output
        ? (entry.outputTokenLimit ??
          entry.max_output_tokens ??
          entry.max_completion_tokens ??
          entry.top_provider?.max_completion_tokens)
        : (entry.context_length ??
          entry.context_window ??
          entry.max_model_len ??
          entry.inputTokenLimit ??
          entry.max_input_tokens);
      const tokens = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
      if (Number.isSafeInteger(tokens) && tokens > 0) windows.set(id.trim(), tokens);
    }
    return windows;
  }

  /**
   * Extract per-model vision capability flags from provider listing metadata
   * when advertised (e.g. OpenRouter `architecture.modality` or `input_modalities`).
   */
  static extractVisionCapabilities(providerKey, data) {
    const entries = providerKey === 'google' ? data?.models : (data?.data ?? data);
    const capabilities = new Map();
    if (!Array.isArray(entries)) return capabilities;
    for (const entry of entries) {
      const id =
        providerKey === 'google' ? String(entry?.name || '').replace(/^models\//, '') : entry?.id || entry?.name;
      if (typeof id !== 'string' || !id.trim()) continue;
      const inputModalities = entry?.architecture?.input_modalities || entry?.input_modalities || entry?.modalities;
      if (Array.isArray(inputModalities) && inputModalities.length > 0) {
        capabilities.set(
          id.trim(),
          inputModalities.some(m => /^(image|vision|multimodal)$/i.test(String(m || '')))
        );
        continue;
      }
      const modality = entry?.architecture?.modality;
      if (typeof modality === 'string' && modality.trim()) {
        const inputPart = modality.split('->')[0] || modality;
        capabilities.set(id.trim(), /\bimage\b/i.test(inputPart));
      }
    }
    return capabilities;
  }

  /**
   * Determine whether a provider/model pair accepts image inputs.
   * Prefers provider-advertised modality metadata when fresh, then falls back
   * to known multimodal model families.
   */
  static supportsVision(manager, providerKey, model, config = manager?.providers?.[providerKey]) {
    const normalizedProvider = String(providerKey || '')
      .trim()
      .toLowerCase();
    const rawModel = String(model || '').trim();
    if (!rawModel) return false;

    const provider = manager?.providers?.[providerKey];
    const reported = provider?.modelVisionCapabilities?.[rawModel];
    if (
      typeof reported === 'boolean' &&
      (!config || provider?.modelsFingerprint === manager?.getProviderCredentialFingerprint?.(config))
    ) {
      return reported;
    }

    const id = rawModel
      .toLowerCase()
      .replace(/^[a-z0-9._-]+\//, '')
      .replace(/:(free|extended|thinking|beta)$/i, '');

    // Explicitly text-only model families.
    if (
      /^deepseek-(chat|reasoner|coder|r1|v2|v2\.5|v3(\.\d+)?)/.test(id) ||
      /^gpt-3\.5/.test(id) ||
      /^o1-(mini|preview)/.test(id) ||
      /^text-embedding/.test(id) ||
      /^qwen[\d.]*-coder/.test(id)
    ) {
      return false;
    }

    // DeepSeek V4.1 Flash accepts images, including dated deployments. Only
    // the official endpoint redirects the original V4 Flash alias to it.
    // https://api-docs.deepseek.com/guides/vision/
    if (/^deepseek-(flash|v4\.1-flash(-\d{4})?)$/.test(id)) return true;
    if (id === 'deepseek-v4-flash') {
      return (
        normalizedProvider === 'deepseek' &&
        (!config?.baseUrl || /^https:\/\/api\.deepseek\.com(\/v1)?\/?$/i.test(config.baseUrl))
      );
    }

    // Google: Gemini models accept multimodal image inputs.
    if (normalizedProvider === 'google' || /^gemini-/.test(id)) {
      return /^gemini-/.test(id);
    }

    // OpenAI vision-capable models (GPT-4o, GPT-4.1, GPT-4.5, GPT-4-turbo, GPT-4-vision, GPT-5*, o1, o3, o4*).
    if (/^(gpt-4o|chatgpt-4o|gpt-4\.1|gpt-4\.5|gpt-4-turbo|gpt-4-vision|gpt-5|o1($|-\d)|o3($|-)|o4-)/.test(id)) {
      return true;
    }

    // Known open-weight & third-party vision / multimodal families.
    if (
      /(^|[-_])(vl|vision|pixtral|llava|internvl|minicpm-v|cogvlm|glm-4(\.\d+)?v|step-1v|kimi-k2\.5|qwen2(\.5)?-vl|qwen3-vl|qwen3\.5|qwen-vl|grok-4|grok-2-vision|doubao-seed-1-6|llama-4|gemma-3|mistral-small-3\.1|molmo|paligemma|phi-3\.5-vision|phi-4-multimodal)($|[-_.\d])/.test(
        id
      )
    ) {
      return true;
    }

    return false;
  }

  static updateContextHint(manager, providerKey) {
    const status = document.getElementById(providerKey + 'ModelsStatus');
    const select = document.getElementById(providerKey + 'Model');
    if (!select || !status) return;
    const model =
      select.value === 'other' ? document.getElementById(providerKey + 'ModelOther')?.value.trim() : select.value;
    const info = this.contextWindow(manager, providerKey, model, manager.getProviderFormConfig(providerKey));
    const hint = document.getElementById(providerKey + 'ContextHint') || document.createElement('small');
    hint.id = providerKey + 'ContextHint';
    hint.className = 'help-text model-refresh-status';
    hint.textContent = info
      ? 'Context window · ' + info.tokens.toLocaleString('en-US') + ' tokens (' + info.source + ')'
      : 'Context window unknown · default budget 120,000 tokens';
    if (manager.configManager?.get('llm.maxContextTokens', null) != null) {
      hint.textContent += ' · ChatBox uses the llm.maxContextTokens override';
    }
    status.after(hint);
  }

  // ==========================================
  // Provider Model List Auto-Refresh
  // ==========================================

  /**
   * Build the model-listing request for a provider.
   * @returns {{url: string, headers: Object}|null} null when the provider
   *          still lacks the credentials or endpoint needed to list models.
   */
  static buildModelListRequest(manager, providerKey, config = {}) {
    const provider = manager.providers[providerKey];
    if (!provider) return null;

    const apiKey = (config.apiKey || '').trim();
    const baseUrl = (config.baseUrl || provider.baseUrl || '').trim().replace(/\/+$/, '');
    if (!baseUrl) return null;

    if (providerKey === 'google') {
      if (!apiKey) return null;
      // Same v1beta path used by sendGoogleMessage/testGoogle
      return {
        url: `${baseUrl}/v1beta/models?pageSize=1000`,
        headers: manager.buildGoogleHeaders(config),
      };
    }

    // OpenAI-compatible listing for every other provider. Only the custom
    // endpoint is allowed to list models without an API key.
    if (!apiKey && providerKey !== 'local') return null;
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    return { url: `${baseUrl}/models`, headers };
  }

  /**
   * Pull the model id list out of a provider's listing response.
   */
  static extractModelIds(manager, providerKey, data) {
    if (providerKey === 'google') {
      const models = Array.isArray(data?.models) ? data.models : [];
      return manager.dedupeModelIds(models.map(entry => String(entry?.name || '').replace(/^models\//, '')));
    }

    // OpenAI-compatible providers answer with { data: [...] }
    const entries = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
    return manager.dedupeModelIds(entries.map(entry => (typeof entry === 'string' ? entry : entry?.id || entry?.name)));
  }
  static dedupeModelIds(ids) {
    const seen = new Set();
    const result = [];
    (ids || []).forEach(id => {
      const value = typeof id === 'string' ? id.trim() : '';
      if (!value || seen.has(value)) return;
      seen.add(value);
      result.push(value);
    });
    return result;
  }

  /**
   * Fetch the live model list for a provider.
   * @throws {Error} with code 'MODEL_LIST_UNSUPPORTED' when the provider has
   *         no listing endpoint, so callers can keep the built-in list quietly.
   */
  static async fetchProviderModels(manager, providerKey, config = {}, includeLimits = false) {
    const request = manager.buildModelListRequest(providerKey, config);
    if (!request) {
      throw new Error('An API key and endpoint are required before models can be listed');
    }

    return manager.fetchWithGuards(
      request.url,
      { method: 'GET', headers: request.headers },
      { timeoutMs: manager.modelRefreshTimeoutMs, signal: config.signal },
      async response => {
        if (response.status === 404 || response.status === 405) {
          const unsupported = new Error('This provider does not publish a model list endpoint');
          unsupported.code = 'MODEL_LIST_UNSUPPORTED';
          throw unsupported;
        }

        if (!response.ok) {
          const errorBody = await response.text().catch(() => '');
          throw new Error(
            `HTTP ${response.status}: ${response.statusText}${errorBody ? ` - ${errorBody.slice(0, 200)}` : ''}`
          );
        }

        const data = await response.json();
        const models = manager.extractModelIds(providerKey, data);
        if (models.length === 0) {
          throw new Error('The provider returned an empty model list');
        }
        return includeLimits
          ? {
              models,
              windows: this.extractContextWindows(providerKey, data),
              outputLimits: this.extractContextWindows(providerKey, data, true),
              visionCapabilities: this.extractVisionCapabilities(providerKey, data),
            }
          : models;
      }
    );
  }

  /**
   * Order a refreshed list so the models shipped with the app come first (in
   * their curated order), then everything else alphabetically.
   *
   * A successful refresh is authoritative: models the provider did not report
   * are dropped, so the dropdown never offers a retired model that would fail
   * at request time. A saved model the listing endpoint omits is still usable
   * through the "Other (specify below)" custom entry.
   */
  static orderFetchedModels(manager, providerKey, fetchedModels) {
    const builtIn = manager.builtInModels[providerKey] || [];
    const fetchedSet = new Set(fetchedModels);
    const known = builtIn.filter(model => fetchedSet.has(model));
    const knownSet = new Set(known);
    const discovered = fetchedModels.filter(model => !knownSet.has(model)).sort((a, b) => a.localeCompare(b));
    return [...known, ...discovered];
  }

  /**
   * Fingerprint of the credentials a model list was fetched with, so changing
   * the key or endpoint invalidates the cached list.
   */
  static getProviderCredentialFingerprint(config = {}) {
    const apiKey = (config.apiKey || '').trim();
    const baseUrl = (config.baseUrl || '').trim().replace(/\/+$/, '');
    // Cache discriminator only. Never store key text, including its suffix.
    let tag = 0;
    for (let i = 0; i < apiKey.length; i++) tag = Math.imul(tag ^ apiKey.charCodeAt(i), 16777619);
    return baseUrl + '#' + apiKey.length + ':' + (tag >>> 0);
  }

  /**
   * Current credentials for a provider: form values when the modal is open,
   * otherwise the saved configuration.
   */
  static getProviderFormConfig(manager, providerKey) {
    const provider = manager.providers[providerKey] || {};
    const config = { apiKey: provider.apiKey || '', baseUrl: provider.baseUrl || '' };

    const apiKeyField = document.getElementById(`${providerKey}ApiKey`);
    if (apiKeyField && apiKeyField.value) config.apiKey = apiKeyField.value;

    const baseUrlField = document.getElementById(providerKey === 'local' ? 'localEndpoint' : `${providerKey}BaseUrl`);
    if (baseUrlField && baseUrlField.value) config.baseUrl = baseUrlField.value;

    return config;
  }
  static getModelRefreshState(manager, providerKey) {
    const config = manager.getProviderFormConfig(providerKey);
    const fingerprint = manager.getProviderCredentialFingerprint(config);
    const previous = manager.modelRefreshState[providerKey];
    if (previous?.fingerprint !== fingerprint || !previous?.matchesKey?.(config.apiKey)) {
      manager.modelRefreshState[providerKey] = {
        fingerprint,
        matchesKey: key => key === config.apiKey,
        inFlight: null,
        lastAttemptAt: 0,
        lastError: null,
        unsupported: false,
      };
    }
    return manager.modelRefreshState[providerKey];
  }

  /**
   * Refresh one provider's model list from its API and update the UI.
   * Never rejects: failures are reported through the returned result, the
   * status line, and (for explicit refreshes) a notification.
   * @param {string} providerKey
   * @param {{silent?: boolean, persist?: boolean}} options
   */
  static async refreshProviderModels(manager, providerKey, options = {}) {
    const provider = manager.providers[providerKey];
    if (!provider) {
      return { success: false, error: `Unknown provider: ${providerKey}` };
    }

    const state = manager.getModelRefreshState(providerKey);
    if (state.inFlight) return state.inFlight;

    const { silent = false, persist = true } = options;
    const config = { ...manager.getProviderFormConfig(providerKey) };
    const active = () => manager.getModelRefreshState(providerKey) === state;

    state.inFlight = (async () => {
      state.lastAttemptAt = Date.now();
      manager.setModelRefreshBusy(providerKey, true);

      try {
        const { models, windows, outputLimits, visionCapabilities } = await manager.fetchProviderModels(
          providerKey,
          config,
          true
        );
        if (!active()) return { success: false, skipped: 'superseded' };
        // Order before truncating so the curated models the provider reported
        // survive the cap even when the listing endpoint is huge.
        const ordered = manager.orderFetchedModels(providerKey, models);
        const truncated = ordered.length > manager.maxAvailableModels;

        provider.remoteModels = ordered.slice(0, manager.maxAvailableModels);
        provider.modelContextWindows = Object.fromEntries(
          provider.remoteModels.filter(id => windows.has(id)).map(id => [id, windows.get(id)])
        );
        provider.modelOutputLimits = Object.fromEntries(
          provider.remoteModels.filter(id => outputLimits?.has(id)).map(id => [id, outputLimits.get(id)])
        );

        provider.modelVisionCapabilities = Object.fromEntries(
          provider.remoteModels.filter(id => visionCapabilities?.has(id)).map(id => [id, visionCapabilities.get(id)])
        );
        provider.availableModels = [...provider.remoteModels];
        provider.modelsSource = 'remote';
        provider.modelsUpdatedAt = new Date().toISOString();
        provider.modelsFingerprint = manager.getProviderCredentialFingerprint(config);
        provider.modelsTruncated = truncated;

        state.lastError = null;
        state.unsupported = false;

        manager.populateProviderModelSelect(providerKey);
        if (persist) await manager.persistProviderModelCache();
        if (!active()) return { success: false, skipped: 'superseded' };
        if (!silent) {
          manager.showNotification(
            `${provider.name}: ${provider.remoteModels.length} model${provider.remoteModels.length === 1 ? '' : 's'} available`,
            'success'
          );
        }
        return { success: true, models: provider.remoteModels, truncated };
      } catch (error) {
        if (!active()) return { success: false, skipped: 'superseded' };
        state.unsupported = error && error.code === 'MODEL_LIST_UNSUPPORTED';
        state.lastError = error ? error.message : 'Unknown error';
        if (!silent) {
          manager.showNotification(
            `Could not refresh ${provider.name} models: ${state.lastError}`,
            state.unsupported ? 'warning' : 'error'
          );
        }
        return { success: false, error: state.lastError, unsupported: state.unsupported };
      } finally {
        state.inFlight = null;
        if (!manager.modelRefreshState[providerKey].inFlight) manager.setModelRefreshBusy(providerKey, false);
      }
    })();

    return state.inFlight;
  }

  /**
   * True when a provider's cached list should be re-fetched: it was never
   * fetched, the credentials changed, or the cache aged past the TTL.
   */
  static isModelListStale(manager, providerKey) {
    const provider = manager.providers[providerKey];
    if (!provider) return false;
    if (provider.modelsSource !== 'remote') return true;

    const fingerprint = manager.getProviderCredentialFingerprint(manager.getProviderFormConfig(providerKey));
    if (provider.modelsFingerprint && provider.modelsFingerprint !== fingerprint) return true;

    const updatedAt = Date.parse(provider.modelsUpdatedAt || '');
    if (!Number.isFinite(updatedAt)) return true;

    return Date.now() - updatedAt > manager.modelRefreshTtlMs;
  }

  /**
   * Auto-refresh entry point used by the passive triggers (opening the modal,
   * switching provider tabs). Skips providers without credentials, lists that
   * are still fresh, and providers attempted in the last few minutes so a
   * failing endpoint is not hammered on every tab switch.
   */
  static async maybeAutoRefreshProviderModels(manager, providerKey) {
    try {
      const provider = manager.providers[providerKey];
      if (!provider) return { success: false, skipped: 'unknown-provider' };

      if (!manager.buildModelListRequest(providerKey, manager.getProviderFormConfig(providerKey))) {
        return { success: false, skipped: 'no-credentials' };
      }

      const state = manager.getModelRefreshState(providerKey);
      if (state.inFlight) return state.inFlight;
      if (state.lastAttemptAt && Date.now() - state.lastAttemptAt < manager.modelRefreshRetryMs) {
        return { success: false, skipped: 'recently-attempted' };
      }
      if (!manager.isModelListStale(providerKey)) return { success: false, skipped: 'fresh' };

      return await manager.refreshProviderModels(providerKey, { silent: true });
    } catch (error) {
      console.error(`Auto-refresh of ${providerKey} models failed:`, error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Refresh every provider that has credentials. Used by the Default Model
   * tab, whose dropdown is built from all providers at once.
   */
  static async autoRefreshAllProviderModels(manager) {
    const results = await Promise.all(
      Object.keys(manager.providers).map(providerKey => manager.maybeAutoRefreshProviderModels(providerKey))
    );

    // Rebuild the Default Model dropdown if any list actually changed
    if (results.some(result => result && result.success)) {
      const select = document.getElementById('mainModel');
      if (select) {
        const draft = select.selectedOptions[0]?.cloneNode(true);
        manager.updateModelTypeOptions('main');
        if (draft) {
          if (![...select.options].some(option => option.value === draft.value)) select.appendChild(draft);
          select.value = draft.value;
        }
        manager.toggleCustomModelInput('main');
      }
    }
    return results;
  }

  /**
   * Persist refreshed model lists. Only touches provider state already in
   * memory — form values are not swept in here.
   */
  static async persistProviderModelCache(manager) {
    try {
      if (manager.configManager) {
        await manager.configManager.set('llm.providers', manager.providers);
        await manager.configManager.saveConfig();
      } else {
        manager.saveBrowserProviderConfiguration();
      }
    } catch (error) {
      console.error('Error persisting refreshed model lists:', error);
    }
  }

  /**
   * Element id helper: 'minimax_cn' -> 'Minimax_cn', matching the existing
   * save<Provider>ProviderBtn convention.
   */
  static capitalizeProviderKey(providerKey) {
    return providerKey.charAt(0).toUpperCase() + providerKey.slice(1);
  }
  static hasModelOption(select, value) {
    return Array.from(select.options).some(option => option.value === value);
  }

  /**
   * Remember a provider's shipped <select> markup the first time we touch it,
   * so every repopulation starts from the same baseline.
   */
  static captureStaticModelOptions(manager, providerKey, select) {
    if (manager.staticModelOptionsHtml[providerKey] === undefined) {
      manager.staticModelOptionsHtml[providerKey] = select.innerHTML;
    }
    return manager.staticModelOptionsHtml[providerKey];
  }

  /**
   * Rebuild a provider's model dropdown. Once the provider has reported a
   * model list it replaces the shipped options entirely — the shipped ones only
   * survive as labels (pricing, sizes) for the models that came back. A model
   * the provider no longer lists can still be entered through "Other".
   */
  static populateProviderModelSelect(manager, providerKey) {
    const select = document.getElementById(`${providerKey}Model`);
    if (!select) return;

    const SAVED_CONFIGS_OPTGROUP = 'localSavedModelsOptgroup';
    const provider = manager.providers[providerKey] || {};
    const remoteModels =
      this.matchesConfig(manager, providerKey, provider) && Array.isArray(provider.remoteModels)
        ? provider.remoteModels
        : [];
    const previousValue = select.value;

    // Restore the shipped options, then layer the refreshed list on top
    select.innerHTML = manager.captureStaticModelOptions(providerKey, select);
    if (providerKey === 'local') {
      // This optgroup's contents come from localStorage, not from the markup
      manager.refreshLocalSavedConfigs();
    }

    if (remoteModels.length > 0) {
      // Saved endpoint configurations are named presets, not plain model
      // entries, so they are neither a label source nor a dedupe target.
      const isSavedConfigOption = option => option.parentElement && option.parentElement.id === SAVED_CONFIGS_OPTGROUP;

      const labels = new Map();
      Array.from(select.options).forEach(option => {
        if (!isSavedConfigOption(option)) labels.set(option.value, option.textContent);
      });

      // The refreshed list is authoritative: every shipped model option goes,
      // whether or not the provider reported it. Only the custom entry and the
      // user's own saved endpoint configurations stay.
      Array.from(select.options).forEach(option => {
        if (option.value === 'other' || isSavedConfigOption(option)) return;
        option.remove();
      });
      Array.from(select.querySelectorAll('optgroup')).forEach(group => {
        if (group.id !== SAVED_CONFIGS_OPTGROUP && group.children.length === 0) {
          group.remove();
        }
      });

      const group = document.createElement('optgroup');
      group.id = `${providerKey}FetchedModelsOptgroup`;
      group.label = `Available from ${provider.name || providerKey} (${remoteModels.length})`;
      manager.orderFetchedModels(providerKey, remoteModels).forEach(modelId => {
        const option = document.createElement('option');
        option.value = modelId;
        option.textContent = labels.get(modelId) || modelId;
        group.appendChild(option);
      });
      select.insertBefore(group, select.firstChild);
    }

    manager.restoreModelSelection(providerKey, select, previousValue);
    this.updateContextHint(manager, providerKey);
    manager.updateModelRefreshStatus(providerKey);
    manager.renderModelEnabledList(providerKey);
  }

  /**
   * Re-apply a selection after the option list was rebuilt: keep what the user
   * had selected, else the saved model, else fall back to the custom entry.
   */
  static restoreModelSelection(manager, providerKey, select, preferredValue) {
    const provider = manager.providers[providerKey] || {};
    const otherInput = document.getElementById(`${providerKey}ModelOther`);
    const otherGroup = document.getElementById(`${providerKey}ModelOtherGroup`);

    if (preferredValue === 'other') {
      select.value = 'other';
    } else if (preferredValue && manager.hasModelOption(select, preferredValue)) {
      select.value = preferredValue;
    } else if (provider.model && manager.hasModelOption(select, provider.model)) {
      select.value = provider.model;
    } else if (provider.model && manager.hasModelOption(select, 'other')) {
      select.value = 'other';
      if (otherInput && !otherInput.value) otherInput.value = provider.model;
    }

    if (otherGroup) {
      otherGroup.style.display = select.value === 'other' ? 'block' : 'none';
    }
  }

  /**
   * Friendly labels for a provider's models, read from the option markup the
   * app ships in index.html ("GPT-5.5 (Thinking / Standard - $5/$30 per M)").
   * The markup is the one place those labels live, so every model list — the
   * provider tab, the Default Model tab, the ChatBox picker — reads them here
   * rather than keeping a second copy. Headless callers get an empty map and
   * fall back to the raw model id.
   * @param {string} providerKey
   * @returns {Map<string, string>} model id -> label
   */
  static getShippedModelLabels(manager, providerKey) {
    manager.shippedModelLabels = manager.shippedModelLabels || {};
    if (manager.shippedModelLabels[providerKey]) return manager.shippedModelLabels[providerKey];

    const labels = new Map();
    if (typeof document === 'undefined') return labels;
    const select = document.getElementById(`${providerKey}Model`);
    if (!select) return labels;

    // The pristine markup, even if the live select was already rebuilt from a
    // refreshed list.
    const template = document.createElement('template');
    template.innerHTML = manager.captureStaticModelOptions(providerKey, select);
    template.content.querySelectorAll('option').forEach(option => {
      if (option.value === 'other' || option.closest('#localSavedModelsOptgroup')) return;
      const label = (option.textContent || '').trim();
      if (option.value && label) labels.set(option.value, label);
    });
    manager.shippedModelLabels[providerKey] = labels;
    return labels;
  }

  /**
   * Compact form of a model label for narrow controls: the shipped labels carry
   * pricing or size notes in a trailing parenthetical.
   */
  static shortenModelLabel(label, fallback = '') {
    const text = String(label || '').trim();
    const short = text.replace(/\s*\([^()]*\)\s*$/, '').trim();
    return short || text || fallback;
  }

  /**
   * The one model catalog every model picker builds from.
   *
   * Each provider's list is its refreshed or shipped `availableModels` (or a
   * legacy `models` map), plus any model the configuration names that the list
   * does not: the provider's own default — which is how a model entered through
   * "Other (specify below)" reaches the pickers — and the global default when it
   * points at this provider. `extraModels` adds caller-specific ids, such as a
   * ChatBox selection a refresh has since dropped from the list. Models listed
   * in the provider's `disabledModels` are omitted unless `includeDisabled` is
   * set, which keeps the settings tabs complete while the ChatBox picker shows
   * only enabled models.
   *
   * @param {{includeDisabled?: boolean, extraModels?: Object<string, string[]>}} [options]
   * @returns {Array<{providerKey: string, providerName: string, enabled: boolean,
   *   defaultModel: string|null, models: Array<{id: string, label: string,
   *   shortLabel: string, source: 'builtin'|'remote'|'custom'}>}>}
   */
  static matchesConfig(manager, key, provider) {
    return (
      !provider.modelsFingerprint ||
      provider.modelsFingerprint === manager.getProviderCredentialFingerprint(manager.getProviderFormConfig(key))
    );
  }

  static getModelCatalog(manager, options = {}) {
    const includeDisabled = options.includeDisabled === true;
    const extraModels = options.extraModels || {};
    const placeholders = new Set(['auto', 'other', 'custom', 'disabled']);
    const catalog = [];

    for (const [providerKey, provider] of Object.entries(manager.providers || {})) {
      if (!provider || (!includeDisabled && !provider.enabled)) continue;

      const labels = manager.getShippedModelLabels(providerKey);
      const legacyLabels = provider.models && typeof provider.models === 'object' ? provider.models : null;
      // Models the user unticked on the provider tab. The settings tabs need
      // the full list; the ChatBox picker shows only the enabled ones.
      const disabledModels = new Set(
        includeDisabled ? [] : Array.isArray(provider.disabledModels) ? provider.disabledModels : []
      );
      const seen = new Set();
      const models = [];
      const add = (modelId, source) => {
        if (typeof modelId !== 'string') return;
        const id = modelId.trim();
        if (!id || placeholders.has(id) || seen.has(id) || disabledModels.has(id)) return;
        seen.add(id);
        const label = labels.get(id) || legacyLabels?.[id] || id;
        models.push({ id, label, shortLabel: manager.shortenModelLabel(label, id), source });
      };

      const listed = !this.matchesConfig(manager, providerKey, provider)
        ? [...labels.keys()]
        : legacyLabels
          ? Object.keys(legacyLabels)
          : Array.isArray(provider.availableModels)
            ? provider.availableModels
            : Array.isArray(provider.remoteModels)
              ? provider.remoteModels
              : [];
      const listSource = provider.modelsSource === 'remote' ? 'remote' : 'builtin';
      listed.forEach(modelId => add(modelId, listSource));

      add(provider.model, 'custom');
      if (manager.modelTypes?.main?.provider === providerKey) add(manager.modelTypes.main.model, 'custom');
      (Array.isArray(extraModels[providerKey]) ? extraModels[providerKey] : []).forEach(modelId =>
        add(modelId, 'custom')
      );

      catalog.push({
        providerKey,
        providerName: provider.name || providerKey,
        enabled: Boolean(provider.enabled),
        defaultModel: typeof provider.model === 'string' && provider.model ? provider.model : null,
        models,
      });
    }

    return catalog;
  }

  /**
   * Display form of one model, from the catalog's label source.
   * @returns {{label: string, shortLabel: string}}
   */
  static describeModel(manager, providerKey, modelId) {
    const label = manager.getShippedModelLabels(providerKey).get(modelId) || modelId || '';
    return { label, shortLabel: manager.shortenModelLabel(label, modelId || '') };
  }

  /**
   * Spinner state for a provider's refresh button.
   */
  static setModelRefreshBusy(manager, providerKey, busy) {
    const button = document.getElementById(`refresh${manager.capitalizeProviderKey(providerKey)}ModelsBtn`);
    if (button) {
      button.disabled = !!busy;
      button.innerHTML = busy ? '<i class="fas fa-sync fa-spin"></i> Refresh' : '<i class="fas fa-sync"></i> Refresh';
    }
    manager.updateModelRefreshStatus(providerKey);
  }

  /**
   * Render the "where this model list came from" line under a provider's
   * model dropdown.
   */
  static updateModelRefreshStatus(manager, providerKey) {
    const statusEl = document.getElementById(`${providerKey}ModelsStatus`);
    if (!statusEl) return;

    const provider = manager.providers[providerKey] || {};
    const state = manager.getModelRefreshState(providerKey);
    statusEl.classList.remove('is-error', 'is-warning');

    if (state.inFlight) {
      statusEl.textContent = 'Refreshing model list…';
      return;
    }

    if (state.lastError) {
      statusEl.classList.add(state.unsupported ? 'is-warning' : 'is-error');
      statusEl.textContent = state.unsupported
        ? `${provider.name} does not publish a model list — using the built-in list.`
        : `Model refresh failed: ${state.lastError}`;
      return;
    }

    if (provider.modelsSource === 'remote' && provider.modelsUpdatedAt) {
      const count = (provider.remoteModels || []).length;
      const truncated = provider.modelsTruncated ? ` Showing the first ${manager.maxAvailableModels}.` : '';
      statusEl.textContent =
        `${count} model${count === 1 ? '' : 's'} reported by ${provider.name}, ` +
        `updated ${manager.formatRelativeTime(provider.modelsUpdatedAt)}.${truncated}`;
      return;
    }

    statusEl.textContent = 'Built-in model list. Models refresh automatically once credentials are saved.';
  }
  static formatRelativeTime(timestamp) {
    const time = Date.parse(timestamp);
    if (!Number.isFinite(time)) return 'recently';

    const seconds = Math.max(0, Math.round((Date.now() - time) / 1000));
    if (seconds < 60) return 'just now';

    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;

    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;

    const days = Math.round(hours / 24);
    if (days <= 7) return `${days} day${days === 1 ? '' : 's'} ago`;

    return new Date(time).toLocaleDateString();
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ProviderModelCatalog;
} else {
  window.ProviderModelCatalog = ProviderModelCatalog;
}
