// @ts-check
/**
 * ChatModelSelector - inline model picker in the ChatBox composer.
 *
 * The provider/model override already existed but was reachable only through
 * Settings, and nothing in the ChatBox showed which model was answering. This
 * surfaces both: the control doubles as the active-model indicator.
 *
 * It writes the same `chatboxLLMProvider` / `chatboxLLMModel` settings that the
 * Agent Settings → Model tab writes, so the two stay in sync in both directions.
 *
 * The option list comes from `LLMConfigManager.getModelCatalog()`, the catalog
 * the Default Model tab also builds from, so both show the same friendly labels
 * and both offer models entered through "Other (specify below)".
 *
 * Beside it sits the thinking-level control (`chatboxReasoningEffort`, also on
 * the Agent Settings → Generation tab). It offers only the levels the selected
 * model accepts, and shows as disabled ("Thinking: fixed") for a model without
 * a thinking control.
 */
const REASONING_LEVEL_LABELS = {
  default: 'Thinking: default',
  off: 'Thinking: off',
  low: 'Thinking: low',
  medium: 'Thinking: medium',
  high: 'Thinking: high',
};

const DEFAULT_TEMPERATURE = 0.3;
const MAX_TEMPERATURE = 1.0;
const TEMPERATURE_PRESETS = [0, 0.2, 0.3, 0.5, 0.7, 1.0];

function normalizeTemperatureValue(raw) {
  const num = Number.parseFloat(raw);
  if (!Number.isFinite(num)) return DEFAULT_TEMPERATURE;
  const clamped = Math.min(MAX_TEMPERATURE, Math.max(0, num));
  return Math.round(clamped * 100) / 100;
}

function formatTemperatureValue(value) {
  const normalized = normalizeTemperatureValue(value);
  return Number.isInteger(normalized * 10) ? normalized.toFixed(1) : String(normalized);
}

class ChatModelSelector {
  constructor(chatManager = null, options = {}) {
    this.chatManager = chatManager || (typeof window !== 'undefined' ? window.chatManager : null);
    this.selectId = options.selectId || 'chatModelSelect';
    this.reasoningSelectId = options.reasoningSelectId === undefined ? 'chatReasoningSelect' : options.reasoningSelectId;
    this.reasoningPickerId = options.reasoningPickerId === undefined ? 'chatReasoningPicker' : options.reasoningPickerId;
    this.temperatureSelectId =
      options.temperatureSelectId === undefined ? 'chatTemperatureSelect' : options.temperatureSelectId;
    this.temperaturePickerId =
      options.temperaturePickerId === undefined ? 'chatTemperaturePicker' : options.temperaturePickerId;
    this.compactTemperatureLabels = options.compactTemperatureLabels !== false;
    this.select = null;
    this.reasoningSelect = null;
    this.reasoningPicker = null;
    this.temperatureSelect = null;
    this.temperaturePicker = null;
    this.bound = false;
    this.destroyed = false;

    this.handleSettingsChanged = () => this.refresh();
    this.handleSelectChange = () => this.applySelection();
    this.handleSelectRefresh = () => this.refresh();
    this.handleReasoningChange = () => this.applyReasoningLevel();
    this.handleTemperatureChange = () => this.applyTemperature();
    this.ready = this.initialize();
  }

  get settingsManager() {
    return this.chatManager?.chatBoxSettingsManager || null;
  }

  /**
   * The live LLMConfigManager. It is owned by ChatManager / GenomeBrowser and is not
   * published on `window`, so resolve it from its actual owners rather than assuming
   * a global — reading `window.llmConfigManager` yields undefined and an empty list.
   */
  get llmConfig() {
    return (
      this.chatManager?.llmConfigManager ||
      (typeof window !== 'undefined' &&
        (window.chatManager?.llmConfigManager || window.genomeBrowser?.llmConfigManager)) ||
      null
    );
  }

  async initialize() {
    if (typeof document === 'undefined') return;
    // The provider catalog and the saved ChatBox override load independently.
    const results = await Promise.allSettled([
      this.chatManager?.chatSettingsReady,
      this.llmConfig?.waitForInitialization?.(),
    ]);
    for (const result of results) {
      if (result.status === 'rejected') {
        console.warn('[ChatModelSelector] Settings initialization failed:', result.reason);
      }
    }
    if (this.destroyed) return;
    this.refresh();

    if (typeof window !== 'undefined') {
      // Keep the composer in sync when the model is changed from Agent Settings
      // or the LLM configuration is saved.
      window.addEventListener('chatbox-settingsChanged', this.handleSettingsChanged);
      window.addEventListener('llmConfigurationChanged', this.handleSettingsChanged);
      window.addEventListener('app-language-changed', this.handleSettingsChanged);
    }
  }

  bind() {
    if (this.bound || this.destroyed) return;
    this.select = document.getElementById(this.selectId);
    if (!this.select) return;

    this.select.addEventListener('change', this.handleSelectChange);
    // Include any provider models discovered since the last refresh.
    this.select.addEventListener('mousedown', this.handleSelectRefresh);
    this.select.addEventListener('focus', this.handleSelectRefresh);

    this.reasoningSelect = this.reasoningSelectId ? document.getElementById(this.reasoningSelectId) : null;
    this.reasoningPicker = this.reasoningPickerId ? document.getElementById(this.reasoningPickerId) : null;
    this.reasoningSelect?.addEventListener('change', this.handleReasoningChange);

    this.temperatureSelect = this.temperatureSelectId ? document.getElementById(this.temperatureSelectId) : null;
    this.temperaturePicker = this.temperaturePickerId ? document.getElementById(this.temperaturePickerId) : null;
    this.temperatureSelect?.addEventListener('change', this.handleTemperatureChange);

    this.bound = true;
    this.select.disabled = false;
    if (this.temperatureSelect) this.temperatureSelect.disabled = false;
  }

  destroy() {
    this.destroyed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('chatbox-settingsChanged', this.handleSettingsChanged);
      window.removeEventListener('llmConfigurationChanged', this.handleSettingsChanged);
      window.removeEventListener('app-language-changed', this.handleSettingsChanged);
    }
    if (this.select) {
      this.select.removeEventListener('change', this.handleSelectChange);
      this.select.removeEventListener('mousedown', this.handleSelectRefresh);
      this.select.removeEventListener('focus', this.handleSelectRefresh);
    }
    if (this.reasoningSelect) {
      this.reasoningSelect.removeEventListener('change', this.handleReasoningChange);
    }
    if (this.temperatureSelect) {
      this.temperatureSelect.removeEventListener('change', this.handleTemperatureChange);
    }
    this.select = null;
    this.reasoningSelect = null;
    this.reasoningPicker = null;
    this.temperatureSelect = null;
    this.temperaturePicker = null;
    this.bound = false;
  }

  /** The persisted ChatBox selection, as `{ provider, model }`. */
  getStoredSelection() {
    const settings = this.settingsManager;
    return {
      provider: settings?.getSetting('chatboxLLMProvider', 'auto') || 'auto',
      model: settings?.getSetting('chatboxLLMModel', 'auto') || 'auto',
    };
  }

  /**
   * The provider and model a ChatBox request would use with Auto selected, so the
   * Auto entry can say what it resolves to instead of reading as an unknown.
   * @returns {{providerKey: string, model: string}|null}
   */
  resolveAutoSelection() {
    const llmConfig = this.llmConfig;
    if (!llmConfig || typeof llmConfig.getRequestModelSelection !== 'function') return null;
    try {
      const selection = llmConfig.getRequestModelSelection('task', {
        modelType: this.settingsManager?.getSetting('chatboxModelType', 'auto'),
        providerOverride: 'auto',
        modelOverride: 'auto',
      });
      return selection?.providerKey && selection?.model ? selection : null;
    } catch (error) {
      return null;
    }
  }

  /** The model the next ChatBox request will use, whatever the selector shows. */
  getEffectiveSelection() {
    const { provider, model } = this.getStoredSelection();
    if (provider === 'auto') return this.resolveAutoSelection();
    const providerConfig = this.llmConfig?.providers?.[provider];
    if (!providerConfig?.enabled) return this.resolveAutoSelection();
    const resolvedModel = model && model !== 'auto' ? model : providerConfig.model;
    return resolvedModel ? { providerKey: provider, model: resolvedModel } : null;
  }

  describe(providerKey, modelId) {
    const llmConfig = this.llmConfig;
    if (llmConfig && typeof llmConfig.describeModel === 'function') {
      return llmConfig.describeModel(providerKey, modelId);
    }
    return { label: modelId, shortLabel: modelId };
  }

  buildAutoOption() {
    const resolved = this.resolveAutoSelection();
    const i18n = window.i18nManager;
    const auto = i18n?.copy('Auto') ?? 'Auto';
    const hint = 'Follows the default in Configure LLM Providers';
    if (!resolved) return this.createOption('auto::auto', auto, i18n?.copy(hint) ?? hint);
    const providerName = this.llmConfig?.providers?.[resolved.providerKey]?.name || resolved.providerKey;
    const { label, shortLabel } = this.describe(resolved.providerKey, resolved.model);
    const resolvedHint = 'Auto follows the default in Configure LLM Providers — currently {{provider}} / {{model}}';
    return this.createOption(
      'auto::auto',
      `${auto} · ${shortLabel}`,
      i18n?.copy(resolvedHint, { provider: providerName, model: label }) ??
        `Auto follows the default in Configure LLM Providers — currently ${providerName} / ${label}`
    );
  }

  /**
   * Rebuild the option list from the configured providers and select the active model.
   */
  refresh() {
    if (!this.select) {
      this.bind();
      if (!this.select) return;
    }

    const { provider, model } = this.getStoredSelection();
    const i18n = window.i18nManager;

    this.select.innerHTML = '';
    this.select.appendChild(this.buildAutoOption());

    // A stored model a list refresh has since dropped stays selectable while its
    // provider is enabled, instead of silently snapping the picker back to Auto.
    const extraModels = provider !== 'auto' && model !== 'auto' ? { [provider]: [model] } : {};
    const catalog = this.getCatalog(extraModels);
    let listed = 0;
    for (const entry of catalog) {
      if (entry.models.length === 0) continue;

      const group = document.createElement('optgroup');
      group.label = entry.providerName;
      for (const item of entry.models) {
        const title = item.label === item.id ? item.id : `${item.label} — ${item.id}`;
        const text =
          item.source === 'custom'
            ? (i18n?.copy('{{model}} (custom)', { model: item.shortLabel }) ?? `${item.shortLabel} (custom)`)
            : item.shortLabel;
        group.appendChild(this.createOption(`${entry.providerKey}::${item.id}`, text, title));
      }
      this.select.appendChild(group);
      listed += entry.models.length;
    }

    // Auto on its own is indistinguishable from a broken picker. Say why the list is empty.
    if (listed === 0) {
      const message = 'No models — configure a provider in Settings → Model Providers';
      const hint = this.createOption('auto::auto', i18n?.copy(message) ?? message);
      hint.disabled = true;
      this.select.appendChild(hint);
    }

    const desired = `${provider}::${model}`;
    // A previously chosen model can disappear if its provider was disabled; fall back
    // to Auto rather than silently showing the wrong model.
    const hasDesired = Array.from(this.select.querySelectorAll('option')).some(option => option.value === desired);
    this.select.value = hasDesired ? desired : 'auto::auto';
    this.select.title = this.select.selectedOptions?.[0]?.title || '';
    this.refreshReasoning();
    this.refreshTemperature();
  }

  /**
   * Rebuild the thinking-level control for the model the next request will use.
   */
  refreshReasoning() {
    const select = this.reasoningSelect;
    if (!select) return;

    const effective = this.getEffectiveSelection();
    const llmConfig = this.llmConfig;
    const profile =
      effective && typeof llmConfig?.getReasoningProfile === 'function'
        ? llmConfig.getReasoningProfile(effective.providerKey, effective.model)
        : null;

    // Hidden only while no model resolves at all. A model without a thinking
    // control still shows the control, disabled, so its absence is explained
    // rather than looking like a missing feature.
    if (this.reasoningPicker) this.reasoningPicker.hidden = !effective;
    if (!effective) return;

    const { shortLabel } = this.describe(effective.providerKey, effective.model);
    const i18n = window.i18nManager;
    select.innerHTML = '';
    if (!profile) {
      select.appendChild(this.createOption('default', i18n?.copy('Thinking: fixed') ?? 'Thinking: fixed'));
      select.value = 'default';
      select.disabled = true;
      const hint =
        '{{model}} has no thinking level CodeXomics can set: the model or endpoint decides whether it thinks. ' +
        'Pick a model with a thinking control to adjust it.';
      select.title = i18n?.copy(hint, { model: shortLabel }) ?? hint.replace('{{model}}', () => shortLabel);
      if (this.reasoningPicker) this.reasoningPicker.title = select.title;
      return;
    }
    select.disabled = false;
    if (this.reasoningPicker) this.reasoningPicker.title = '';

    const stored = this.getStoredReasoningLevel();
    for (const [level, label] of Object.entries(REASONING_LEVEL_LABELS)) {
      const option = this.createOption(level, i18n?.copy(label) ?? label);
      if (level !== 'default' && !profile.levels.includes(level)) {
        option.disabled = true;
        option.title = i18n?.copy('Not available for this model') ?? 'Not available for this model';
      }
      select.appendChild(option);
    }
    // A stored level this model does not accept is not sent (the request uses
    // the model's default), so the control shows what will actually happen.
    const applies = stored === 'default' || profile.levels.includes(stored);
    select.value = applies ? stored : 'default';
    select.title = [
      i18n?.copy('Thinking level for {{model}}.', { model: shortLabel }) ?? `Thinking level for ${shortLabel}.`,
      profile.note && (i18n?.copy(profile.note) ?? profile.note),
      applies
        ? ''
        : (i18n?.copy('The saved level ({{level}}) does not apply to this model.', {
            level: i18n.copy(REASONING_LEVEL_LABELS[stored]),
          }) ?? `The saved level (${stored}) does not apply to this model.`),
    ]
      .filter(Boolean)
      .join(' ');
  }

  getStoredReasoningLevel() {
    const value = String(this.settingsManager?.getSetting('chatboxReasoningEffort', 'default') || 'default');
    return Object.prototype.hasOwnProperty.call(REASONING_LEVEL_LABELS, value) ? value : 'default';
  }

  async applyReasoningLevel() {
    const settings = this.settingsManager;
    if (!settings || typeof settings.setSetting !== 'function' || !this.reasoningSelect) return;
    try {
      await settings.setSetting('chatboxReasoningEffort', this.reasoningSelect.value || 'default');
    } catch (error) {
      console.warn('[ChatModelSelector] Failed to persist thinking level:', error);
    }
  }

  getStoredTemperature() {
    const raw = this.settingsManager?.getSetting('chatboxLLMTemperature', DEFAULT_TEMPERATURE);
    return normalizeTemperatureValue(raw === undefined ? DEFAULT_TEMPERATURE : raw);
  }

  formatTemperatureLabel(value) {
    const i18n = window.i18nManager;
    const formatted = formatTemperatureValue(value);
    if (this.compactTemperatureLabels) {
      if (value === DEFAULT_TEMPERATURE) {
        return i18n?.copy('Temp: {{value}} (default)', { value: formatted }) ?? `Temp: ${formatted} (default)`;
      }
      return i18n?.copy('Temp: {{value}}', { value: formatted }) ?? `Temp: ${formatted}`;
    }
    if (value === 0) return i18n?.copy('{{value}} (Deterministic)', { value: formatted }) ?? `${formatted} (Deterministic)`;
    if (value === DEFAULT_TEMPERATURE) {
      return i18n?.copy('{{value}} (Default)', { value: formatted }) ?? `${formatted} (Default)`;
    }
    if (value === MAX_TEMPERATURE) {
      return i18n?.copy('{{value}} (Creative)', { value: formatted }) ?? `${formatted} (Creative)`;
    }
    return formatted;
  }

  refreshTemperature() {
    const select = this.temperatureSelect;
    if (!select) return;

    const effective = this.getEffectiveSelection();
    if (this.temperaturePicker) this.temperaturePicker.hidden = !effective;

    const stored = this.getStoredTemperature();
    const values = Array.from(new Set([...TEMPERATURE_PRESETS, stored])).sort((a, b) => a - b);

    select.innerHTML = '';
    for (const value of values) {
      select.appendChild(this.createOption(formatTemperatureValue(value), this.formatTemperatureLabel(value)));
    }
    select.value = formatTemperatureValue(stored);

    const i18n = window.i18nManager;
    const hint =
      'Sampling temperature (0 = deterministic, 0.3 = default for tool calling, 1 = creative). Synced with Agent Settings → Generation.';
    select.title = i18n?.copy(hint) ?? hint;
    if (this.temperaturePicker) this.temperaturePicker.title = select.title;
  }

  async applyTemperature() {
    const settings = this.settingsManager;
    if (!settings || typeof settings.setSetting !== 'function' || !this.temperatureSelect) return;
    const nextValue = normalizeTemperatureValue(this.temperatureSelect.value);
    try {
      await settings.setSetting('chatboxLLMTemperature', nextValue);
    } catch (error) {
      console.warn('[ChatModelSelector] Failed to persist temperature:', error);
    }
  }

  /**
   * Enabled providers and their models. Falls back to the raw provider lists for
   * an LLMConfigManager that predates the shared catalog.
   */
  getCatalog(extraModels = {}) {
    const llmConfig = this.llmConfig;
    if (llmConfig && typeof llmConfig.getModelCatalog === 'function') {
      return llmConfig.getModelCatalog({ extraModels });
    }
    return Object.entries(llmConfig?.providers || {})
      .filter(([, providerConfig]) => providerConfig?.enabled)
      .map(([providerKey, providerConfig]) => ({
        providerKey,
        providerName: providerConfig.name || providerKey,
        models: (Array.isArray(providerConfig.availableModels) ? providerConfig.availableModels : []).map(id => ({
          id,
          label: id,
          shortLabel: id,
          source: 'builtin',
        })),
      }));
  }

  createOption(value, label, title = '') {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    if (title) option.title = title;
    return option;
  }

  async applySelection() {
    const settings = this.settingsManager;
    if (!settings || (typeof settings.updateSettings !== 'function' && typeof settings.setSetting !== 'function')) {
      return;
    }

    const [provider, model] = String(this.select.value || 'auto::auto').split('::');
    const nextProvider = provider || 'auto';
    const nextModel = model || 'auto';
    this.select.title = this.select.selectedOptions?.[0]?.title || '';
    try {
      if (typeof settings.updateSettings === 'function') {
        await settings.updateSettings({
          chatboxLLMProvider: nextProvider,
          chatboxLLMModel: nextModel,
        });
      } else {
        await settings.setSetting('chatboxLLMProvider', nextProvider);
        await settings.setSetting('chatboxLLMModel', nextModel);
      }
    } catch (error) {
      console.warn('[ChatModelSelector] Failed to persist model selection:', error);
    }
    // A different model can offer different thinking levels, or none.
    this.refreshReasoning();
  }
}

window.ChatModelSelector = ChatModelSelector;
