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

const REASONING_SHORT_LABELS = {
  default: 'Default',
  off: 'Off',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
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

function formatContextWindowBadge(tokens) {
  if (!Number.isFinite(tokens) || tokens <= 0) return '';
  if (tokens >= 1000000) {
    const millions = tokens / 1000000;
    const rounded = Math.abs(millions - Math.round(millions)) < 0.08 ? Math.round(millions) : Number(millions.toFixed(1));
    return `${rounded}M`;
  }
  if (tokens >= 1000) {
    return `${Math.round(tokens / 1000)}K`;
  }
  return String(tokens);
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
    this.menuId = options.menuId === undefined ? 'chatModelMenu' : options.menuId;
    this.menuTriggerId = options.menuTriggerId === undefined ? 'chatModelMenuTrigger' : options.menuTriggerId;
    this.menuTriggerLabelId =
      options.menuTriggerLabelId === undefined ? 'chatModelTriggerLabel' : options.menuTriggerLabelId;
    this.menuPopoverId = options.menuPopoverId === undefined ? 'chatModelMenuPopover' : options.menuPopoverId;
    this.compactTemperatureLabels = options.compactTemperatureLabels !== false;
    this.select = null;
    this.reasoningSelect = null;
    this.reasoningPicker = null;
    this.temperatureSelect = null;
    this.temperaturePicker = null;
    this.openProviderSettings = options.openProviderSettings ?? (() => window.settingsCenter?.open('ai.providers'));
    this.menuContainer = null;
    this.menuTrigger = null;
    this.menuTriggerLabel = null;
    this.menuPopover = null;
    this.menuOpen = false;
    this.expandedSection = null; // 'effort' | 'temperature' | null
    this.bound = false;
    this.destroyed = false;

    this.handleSettingsChanged = () => this.refresh();
    this.handleSelectChange = () => this.applySelection();
    this.handleSelectRefresh = () => this.refresh();
    this.handleReasoningChange = () => this.applyReasoningLevel();
    this.handleTemperatureChange = () => this.applyTemperature();
    this.handleMenuTriggerClick = event => {
      event.stopPropagation();
      this.toggleMenu();
    };
    this.handleDocumentClick = event => {
      if (!this.menuOpen || !this.menuContainer) return;
      if (!this.menuContainer.contains(event.target)) {
        this.closeMenu();
      }
    };
    this.handleDocumentKeyDown = event => {
      if (this.menuOpen && event.key === 'Escape') {
        event.preventDefault();
        this.closeMenu();
        this.menuTrigger?.focus();
      }
    };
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

    this.menuContainer = this.menuId ? document.getElementById(this.menuId) : null;
    this.menuTrigger = this.menuTriggerId ? document.getElementById(this.menuTriggerId) : null;
    this.menuTriggerLabel = this.menuTriggerLabelId ? document.getElementById(this.menuTriggerLabelId) : null;
    this.menuPopover = this.menuPopoverId ? document.getElementById(this.menuPopoverId) : null;
    if (this.menuTrigger) {
      this.menuTrigger.addEventListener('click', this.handleMenuTriggerClick);
      document.addEventListener('click', this.handleDocumentClick);
      document.addEventListener('keydown', this.handleDocumentKeyDown);
    }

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
    if (this.menuTrigger) {
      this.menuTrigger.removeEventListener('click', this.handleMenuTriggerClick);
      document.removeEventListener('click', this.handleDocumentClick);
      document.removeEventListener('keydown', this.handleDocumentKeyDown);
    }
    this.select = null;
    this.reasoningSelect = null;
    this.reasoningPicker = null;
    this.temperatureSelect = null;
    this.temperaturePicker = null;
    this.menuContainer = null;
    this.menuTrigger = null;
    this.menuTriggerLabel = null;
    this.menuPopover = null;
    this.menuOpen = false;
    this.expandedSection = null;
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
    this.updateMenuTrigger();
    if (this.menuOpen) {
      this.renderMenuPopover();
    }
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
    this.updateMenuTrigger();
    if (this.menuOpen) {
      this.renderMenuPopover();
    }
  }

  toggleMenu() {
    if (this.menuOpen) {
      this.closeMenu();
    } else {
      this.openMenu();
    }
  }

  openMenu() {
    if (!this.menuPopover || !this.menuTrigger) return;
    this.expandedSection = null;
    this.menuOpen = true;
    this.refresh();
    this.menuPopover.hidden = false;
    this.menuTrigger.setAttribute('aria-expanded', 'true');
    this.menuContainer?.classList.add('open');
  }

  closeMenu() {
    if (!this.menuPopover || !this.menuTrigger) return;
    this.menuOpen = false;
    this.expandedSection = null;
    this.menuPopover.hidden = true;
    this.menuTrigger.setAttribute('aria-expanded', 'false');
    this.menuContainer?.classList.remove('open');
  }

  getModelContextWindowBadge(providerKey, modelId) {
    const info =
      typeof this.llmConfig?.getModelContextWindow === 'function'
        ? this.llmConfig.getModelContextWindow(providerKey, modelId)
        : null;
    return info?.tokens ? formatContextWindowBadge(info.tokens) : '';
  }

  getEffectiveReasoningState() {
    const effective = this.getEffectiveSelection();
    if (!effective) return { effective: null, profile: null, stored: 'default', active: 'default', applies: true };
    const profile =
      typeof this.llmConfig?.getReasoningProfile === 'function'
        ? this.llmConfig.getReasoningProfile(effective.providerKey, effective.model)
        : null;
    const stored = this.getStoredReasoningLevel();
    const applies = !profile || stored === 'default' || profile.levels.includes(stored);
    return {
      effective,
      profile,
      stored,
      active: profile && applies ? stored : 'default',
      applies,
    };
  }

  formatReasoningShortLabel(level, hasProfile = true) {
    const i18n = window.i18nManager;
    if (!hasProfile) return i18n?.copy('Fixed') ?? 'Fixed';
    const raw = REASONING_SHORT_LABELS[level] || REASONING_SHORT_LABELS.default;
    return i18n?.copy(raw) ?? raw;
  }

  updateMenuTrigger() {
    if (!this.menuTrigger || !this.menuTriggerLabel) return;
    const i18n = window.i18nManager;
    const { provider } = this.getStoredSelection();
    const effective = this.getEffectiveSelection();
    const reasoningState = this.getEffectiveReasoningState();
    const temp = this.getStoredTemperature();
    const tempText = formatTemperatureValue(temp);

    let modelLabel = i18n?.copy('Auto') ?? 'Auto';
    if (effective) {
      const { shortLabel } = this.describe(effective.providerKey, effective.model);
      modelLabel = provider === 'auto' ? `${i18n?.copy('Auto') ?? 'Auto'} · ${shortLabel}` : shortLabel;
    } else if (this.select?.selectedOptions?.[0]?.textContent) {
      modelLabel = this.select.selectedOptions[0].textContent;
    }

    const parts = [modelLabel];
    if (reasoningState.profile && reasoningState.active !== 'default') {
      parts.push(this.formatReasoningShortLabel(reasoningState.active, true));
    }
    if (temp !== DEFAULT_TEMPERATURE) {
      parts.push(`T=${tempText}`);
    }
    this.menuTriggerLabel.textContent = parts.join(' · ');

    const effortSummary = reasoningState.effective
      ? this.formatReasoningShortLabel(reasoningState.active, Boolean(reasoningState.profile))
      : '—';
    const tempSummary = temp === DEFAULT_TEMPERATURE ? `${tempText} (default)` : tempText;
    this.menuTrigger.title = `${modelLabel} · ${i18n?.copy('Effort') ?? 'Effort'}: ${effortSummary} · ${i18n?.copy('Temperature') ?? 'Temperature'}: ${tempSummary}`;
  }

  renderMenuPopover() {
    if (!this.menuPopover) return;
    const i18n = window.i18nManager;
    const { provider, model } = this.getStoredSelection();
    const desired = `${provider}::${model}`;
    const currentValue = this.select?.value || desired;
    const extraModels = provider !== 'auto' && model !== 'auto' ? { [provider]: [model] } : {};
    const catalog = this.getCatalog(extraModels);

    this.menuPopover.innerHTML = '';

    // 1. Model section header
    const header = document.createElement('div');
    header.className = 'chat-model-menu-header';
    header.textContent = i18n?.copy('Model') ?? 'Model';
    const settings = document.createElement('button');
    settings.type = 'button';
    settings.className = 'chat-model-menu-settings';
    settings.title = i18n?.copy('Configure LLM Providers') ?? 'Configure LLM Providers';
    settings.setAttribute('aria-label', settings.title);
    settings.setAttribute('role', 'menuitem');
    settings.innerHTML = '<i class="fas fa-cog" aria-hidden="true"></i>';
    settings.addEventListener('click', () => {
      this.closeMenu();
      this.openProviderSettings();
    });
    header.appendChild(settings);
    this.menuPopover.appendChild(header);

    // 2. Scrollable model list
    const list = document.createElement('div');
    list.className = 'chat-model-menu-list';
    list.setAttribute('role', 'group');

    // Auto option
    const resolvedAuto = this.resolveAutoSelection();
    const autoParts = [];
    if (resolvedAuto) {
      const autoProviderName = this.llmConfig?.providers?.[resolvedAuto.providerKey]?.name || resolvedAuto.providerKey;
      const autoCtx = this.getModelContextWindowBadge(resolvedAuto.providerKey, resolvedAuto.model);
      autoParts.push(autoProviderName, resolvedAuto.model);
      if (autoCtx) autoParts.push(autoCtx);
    } else {
      autoParts.push(i18n?.copy('Follows default in Settings') ?? 'Follows default in Settings');
    }
    list.appendChild(
      this.createMenuModelItem({
        value: 'auto::auto',
        title: i18n?.copy('Auto') ?? 'Auto',
        subtitle: autoParts.join(' · '),
        infoTitle: this.select?.querySelector('option[value="auto::auto"]')?.title || '',
        selected: currentValue === 'auto::auto',
      })
    );

    let listed = 0;
    for (const entry of catalog) {
      if (entry.models.length === 0) continue;
      for (const item of entry.models) {
        const value = `${entry.providerKey}::${item.id}`;
        const displayName =
          item.source === 'custom'
            ? (i18n?.copy('{{model}} (custom)', { model: item.shortLabel }) ?? `${item.shortLabel} (custom)`)
            : item.shortLabel;
        const ctxBadge = this.getModelContextWindowBadge(entry.providerKey, item.id);
        const subtitleParts = [entry.providerName, item.id];
        if (ctxBadge) subtitleParts.push(ctxBadge);
        const infoTitle = item.label === item.id ? item.id : `${item.label} — ${item.id}`;
        list.appendChild(
          this.createMenuModelItem({
            value,
            title: displayName,
            subtitle: subtitleParts.join(' · '),
            infoTitle,
            selected: currentValue === value,
          })
        );
        listed++;
      }
    }

    if (listed === 0) {
      const empty = document.createElement('div');
      empty.className = 'chat-model-menu-empty';
      empty.textContent =
        i18n?.copy('No models — configure a provider in Settings → Model Providers') ??
        'No models — configure a provider in Settings → Model Providers';
      list.appendChild(empty);
    }

    this.menuPopover.appendChild(list);

    // 3. Divider + Effort & Temperature controls
    const reasoningState = this.getEffectiveReasoningState();
    if (reasoningState.effective) {
      const divider = document.createElement('div');
      divider.className = 'chat-model-menu-divider';
      this.menuPopover.appendChild(divider);

      this.menuPopover.appendChild(this.createEffortSection(reasoningState));
      this.menuPopover.appendChild(this.createTemperatureSection());
    }
  }

  createMenuModelItem({ value, title, subtitle, infoTitle, selected }) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = `chat-model-menu-item${selected ? ' selected' : ''}`;
    item.setAttribute('role', 'menuitemradio');
    item.setAttribute('aria-checked', selected ? 'true' : 'false');
    item.dataset.value = value;

    const main = document.createElement('div');
    main.className = 'chat-model-menu-item-main';

    const titleRow = document.createElement('div');
    titleRow.className = 'chat-model-menu-item-title-row';

    const titleEl = document.createElement('span');
    titleEl.className = 'chat-model-menu-item-title';
    titleEl.textContent = title;
    titleRow.appendChild(titleEl);

    if (infoTitle) {
      const infoIcon = document.createElement('span');
      infoIcon.className = 'chat-model-menu-item-info';
      infoIcon.title = infoTitle;
      infoIcon.setAttribute('aria-hidden', 'true');
      infoIcon.innerHTML = '<i class="fas fa-info-circle"></i>';
      titleRow.appendChild(infoIcon);
    }

    main.appendChild(titleRow);

    if (subtitle) {
      const subEl = document.createElement('div');
      subEl.className = 'chat-model-menu-item-subtitle';
      subEl.textContent = subtitle;
      main.appendChild(subEl);
    }

    item.appendChild(main);

    const trailing = document.createElement('span');
    trailing.className = 'chat-model-menu-item-check';
    trailing.setAttribute('aria-hidden', 'true');
    if (selected) {
      trailing.innerHTML = '<i class="fas fa-check"></i>';
    }
    item.appendChild(trailing);

    item.addEventListener('click', async event => {
      event.stopPropagation();
      await this.selectModelFromMenu(value);
    });

    return item;
  }

  createEffortSection(reasoningState) {
    const i18n = window.i18nManager;
    const section = document.createElement('div');
    section.className = 'chat-model-menu-section';
    const hasProfile = Boolean(reasoningState.profile);
    const expanded = hasProfile && this.expandedSection === 'effort';

    const row = document.createElement('button');
    row.type = 'button';
    row.className = `chat-model-menu-row${expanded ? ' expanded' : ''}`;
    row.dataset.section = 'effort';
    row.disabled = !hasProfile;
    row.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    if (this.reasoningSelect?.title) {
      row.title = this.reasoningSelect.title;
    }

    const label = document.createElement('span');
    label.className = 'chat-model-menu-row-label';
    label.textContent = i18n?.copy('Effort') ?? 'Effort';

    const valueWrap = document.createElement('span');
    valueWrap.className = 'chat-model-menu-row-value';
    const valueText = document.createElement('span');
    valueText.textContent = this.formatReasoningShortLabel(reasoningState.active, hasProfile);
    valueWrap.appendChild(valueText);

    if (hasProfile) {
      const chevron = document.createElement('i');
      chevron.className = `fas ${expanded ? 'fa-chevron-down' : 'fa-chevron-right'} chat-model-menu-row-chevron`;
      chevron.setAttribute('aria-hidden', 'true');
      valueWrap.appendChild(chevron);
    }

    row.appendChild(label);
    row.appendChild(valueWrap);

    if (hasProfile) {
      row.addEventListener('click', event => {
        event.stopPropagation();
        this.expandedSection = this.expandedSection === 'effort' ? null : 'effort';
        this.renderMenuPopover();
      });
    }

    section.appendChild(row);

    if (expanded) {
      const optionsWrap = document.createElement('div');
      optionsWrap.className = 'chat-model-menu-suboptions';
      optionsWrap.setAttribute('role', 'group');

      for (const level of Object.keys(REASONING_LEVEL_LABELS)) {
        const available = level === 'default' || reasoningState.profile.levels.includes(level);
        const selected = reasoningState.active === level;
        const optBtn = document.createElement('button');
        optBtn.type = 'button';
        optBtn.className = `chat-model-menu-suboption${selected ? ' selected' : ''}`;
        optBtn.disabled = !available;
        optBtn.dataset.effort = level;
        if (!available) {
          optBtn.title = i18n?.copy('Not available for this model') ?? 'Not available for this model';
        }

        const optLabel = document.createElement('span');
        optLabel.textContent = this.formatReasoningShortLabel(level, true);
        optBtn.appendChild(optLabel);

        if (selected) {
          const check = document.createElement('i');
          check.className = 'fas fa-check';
          check.setAttribute('aria-hidden', 'true');
          optBtn.appendChild(check);
        }

        optBtn.addEventListener('click', async event => {
          event.stopPropagation();
          await this.selectReasoningFromMenu(level);
        });
        optionsWrap.appendChild(optBtn);
      }

      section.appendChild(optionsWrap);
    }

    return section;
  }

  createTemperatureSection() {
    const i18n = window.i18nManager;
    const section = document.createElement('div');
    section.className = 'chat-model-menu-section';
    const expanded = this.expandedSection === 'temperature';
    const stored = this.getStoredTemperature();
    const formattedStored = formatTemperatureValue(stored);

    const row = document.createElement('button');
    row.type = 'button';
    row.className = `chat-model-menu-row${expanded ? ' expanded' : ''}`;
    row.dataset.section = 'temperature';
    row.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    if (this.temperatureSelect?.title) {
      row.title = this.temperatureSelect.title;
    }

    const label = document.createElement('span');
    label.className = 'chat-model-menu-row-label';
    label.textContent = i18n?.copy('Temperature') ?? 'Temperature';

    const valueWrap = document.createElement('span');
    valueWrap.className = 'chat-model-menu-row-value';
    const valueText = document.createElement('span');
    valueText.textContent =
      stored === DEFAULT_TEMPERATURE
        ? `${formattedStored} (${i18n?.copy('default') ?? 'default'})`
        : formattedStored;
    valueWrap.appendChild(valueText);

    const chevron = document.createElement('i');
    chevron.className = `fas ${expanded ? 'fa-chevron-down' : 'fa-chevron-right'} chat-model-menu-row-chevron`;
    chevron.setAttribute('aria-hidden', 'true');
    valueWrap.appendChild(chevron);

    row.appendChild(label);
    row.appendChild(valueWrap);

    row.addEventListener('click', event => {
      event.stopPropagation();
      this.expandedSection = this.expandedSection === 'temperature' ? null : 'temperature';
      this.renderMenuPopover();
    });

    section.appendChild(row);

    if (expanded) {
      const optionsWrap = document.createElement('div');
      optionsWrap.className = 'chat-model-menu-suboptions';
      optionsWrap.setAttribute('role', 'group');

      const values = Array.from(new Set([...TEMPERATURE_PRESETS, stored])).sort((a, b) => a - b);
      for (const value of values) {
        const formatted = formatTemperatureValue(value);
        const selected = value === stored;
        const optBtn = document.createElement('button');
        optBtn.type = 'button';
        optBtn.className = `chat-model-menu-suboption${selected ? ' selected' : ''}`;
        optBtn.dataset.temperature = formatted;

        let text = formatted;
        if (value === 0) text = i18n?.copy('{{value}} (Deterministic)', { value: formatted }) ?? `${formatted} (Deterministic)`;
        else if (value === DEFAULT_TEMPERATURE) {
          text = i18n?.copy('{{value}} (Default)', { value: formatted }) ?? `${formatted} (Default)`;
        } else if (value === MAX_TEMPERATURE) {
          text = i18n?.copy('{{value}} (Creative)', { value: formatted }) ?? `${formatted} (Creative)`;
        }

        const optLabel = document.createElement('span');
        optLabel.textContent = text;
        optBtn.appendChild(optLabel);

        if (selected) {
          const check = document.createElement('i');
          check.className = 'fas fa-check';
          check.setAttribute('aria-hidden', 'true');
          optBtn.appendChild(check);
        }

        optBtn.addEventListener('click', async event => {
          event.stopPropagation();
          await this.selectTemperatureFromMenu(value);
        });
        optionsWrap.appendChild(optBtn);
      }

      section.appendChild(optionsWrap);
    }

    return section;
  }

  async selectModelFromMenu(value) {
    if (this.select) {
      this.select.value = value;
    }
    this.closeMenu();
    await this.applySelection();
  }

  async selectReasoningFromMenu(level) {
    if (this.reasoningSelect) {
      this.reasoningSelect.value = level;
    }
    await this.applyReasoningLevel();
    this.expandedSection = null;
    this.refreshReasoning();
    this.updateMenuTrigger();
    if (this.menuOpen) {
      this.renderMenuPopover();
    }
  }

  async selectTemperatureFromMenu(value) {
    const normalized = normalizeTemperatureValue(value);
    if (this.temperatureSelect) {
      this.temperatureSelect.value = formatTemperatureValue(normalized);
    }
    await this.applyTemperature();
    this.expandedSection = null;
    this.refreshTemperature();
    this.updateMenuTrigger();
    if (this.menuOpen) {
      this.renderMenuPopover();
    }
  }
}

window.ChatModelSelector = ChatModelSelector;
