/* eslint-disable no-unused-vars */
/**
 * LLMConfigManager - Manages LLM provider configurations and API communication
 */

/**
 * Wall-clock budget for a single provider request. Generous enough for a slow
 * reasoning model on a long prompt, short enough that a dead connection cannot
 * pin the round loop open indefinitely. Override with `llm.requestTimeoutMs`.
 */
const DEFAULT_LLM_REQUEST_TIMEOUT_MS = 180000;

/**
 * Default sampling temperature. Low, because the dominant workload is
 * tool selection and schema-constrained argument extraction rather than open
 * prose. Override per install with `chatboxSettings.chatboxLLMTemperature`.
 */
const DEFAULT_LLM_TEMPERATURE = 0.3;

/**
 * Openings of user-role messages the ChatBox round loop writes itself — the
 * prose tool-result envelope (ConversationTranscriptService) and the execution
 * state digest (ChatManager.buildToolExecutionStateMessage). They are not user
 * turns; only a transcript without a turn-start marker needs this list.
 */
const LOOP_MESSAGE_PREFIXES = ['[CodeXomics automated tool-execution record.', '[Tool Execution State]'];

/**
 * The value Google documents for a Gemini 3 function call whose real thought
 * signature is unavailable, such as a turn another model produced.
 */
const GOOGLE_THOUGHT_SIGNATURE_BYPASS = 'skip_thought_signature_validator';

/**
 * Providers that speak the OpenAI /chat/completions dialect, and the few ways
 * they genuinely differ. Everything absent from an entry — bearer auth, the
 * error envelope, retry on a retryable status, response normalization — is
 * shared. Each of these used to be a separate copy of the request path, and the
 * copies had drifted into behaviour nobody chose: one provider silently dropped
 * the error body, two of seven retried a rate limit.
 */
const OPENAI_COMPATIBLE_PROVIDERS = {
  openai: { label: 'OpenAI', historyMethod: 'sendOpenAIMessageWithHistory' },
  // DeepSeek's thinking mode wants the turn's reasoning_content back on each
  // assistant tool-call message until the next user message.
  deepseek: { label: 'DeepSeek', historyMethod: 'sendDeepSeekMessageWithHistory', replayReasoningContent: true },
  siliconflow: { label: 'SiliconFlow', historyMethod: 'sendSiliconFlowMessageWithHistory' },
  // OpenRouter rejects an unavailable model with 403/404 rather than a body we
  // could act on, so an unavailable model is retried once against a fallback.
  openrouter: {
    label: 'OpenRouter',
    historyMethod: 'sendOpenRouterMessageWithHistory',
    fallbackModelStatuses: [403, 404],
  },
  minimax: { label: 'MiniMax (Global)', historyMethod: 'sendMinimaxMessageWithHistory' },
  minimax_cn: { label: 'MiniMax CN', historyMethod: 'sendMinimax_cnMessageWithHistory' },
  zhongkeyu: { label: 'Zhongkeyu', historyMethod: 'sendZhongkeyuMessageWithHistory' },
  local: {
    label: 'Local LLM',
    historyMethod: 'sendLocalMessageWithHistory',
    payloadExtra: { stream: false },
    normalize: 'normalizeLocalResponse',
  },
};

class LLMConfigManager {
  /**
   * The Anthropic API names models with dashes ("claude-sonnet-4-6"). Earlier
   * releases shipped dotted ids ("claude-sonnet-4.6") that the API does not
   * know, and those persist in saved configurations. Only that dotted form
   * is rewritten; any other id passes through unchanged.
   */
  static normalizeAnthropicModelId(modelId) {
    if (typeof modelId !== 'string') return modelId;
    return modelId.replace(/^(claude-(?:opus|sonnet|haiku)-\d+)\.(\d+)(?=$|-)/, '$1-$2');
  }

  constructor(genomeBrowser, configManager = null) {
    this.genomeBrowser = genomeBrowser;
    this.configManager = configManager;
    this.isInitialized = false;
    this._initPromise = null;
    this.providers = {
      // OpenAI Direct API - GPT-5 requires bringing your own API key (BYOK)
      openai: {
        name: 'OpenAI',
        apiKey: '',
        model: 'gpt-5.5',
        baseUrl: 'https://api.openai.com/v1',
        enabled: false,
        availableModels: [
          'gpt-5.5-pro',
          'gpt-5.5',
          'gpt-5.4-thinking',
          'gpt-5.5-instant',
          'gpt-realtime-2',
          'gpt-realtime-translate',
          'gpt-realtime-whisper',
        ],
      },
      anthropic: {
        name: 'Anthropic',
        apiKey: '',
        model: 'claude-sonnet-4-6',
        baseUrl: 'https://api.anthropic.com',
        enabled: false,
        availableModels: ['claude-opus-4-7', 'claude-sonnet-4-6', 'claude-haiku-4-5'],
      },
      // Google - Direct API access to Gemini models
      google: {
        name: 'Google',
        apiKey: '',
        model: 'gemini-3.5-flash',
        baseUrl: 'https://generativelanguage.googleapis.com',
        enabled: false,
        availableModels: ['gemini-3.5-flash', 'gemini-3.1-pro', 'gemini-3.1-flash-lite'],
      },
      deepseek: {
        name: 'DeepSeek',
        apiKey: '',
        model: 'deepseek-v4-flash',
        baseUrl: 'https://api.deepseek.com/v1',
        enabled: false,
        availableModels: ['deepseek-v4-pro', 'deepseek-v4-flash', 'deepseek-chat', 'deepseek-reasoner'],
      },
      siliconflow: {
        name: 'SiliconFlow',
        apiKey: '',
        model: 'Qwen/Qwen3.5-39B-A17B',
        baseUrl: 'https://api.siliconflow.cn/v1',
        enabled: false,
        availableModels: [
          // 🤖 Qwen Series (Arranged by size: high to low)
          // Qwen3.5 Series (Latest)
          'Qwen/Qwen3.5-39B-A17B', // 39B total, 17B active
          'Qwen/Qwen3.5-27B', // 27B
          'Qwen/Qwen3.5-12B-A10B', // 12B total, 10B active
          'Qwen/Qwen3.5-8B', // 8B
          'Qwen/Qwen3.5-4B', // 4B
          'Qwen/Qwen3.5-3B-A3B', // 3B total, 3B active

          // DeepSeek R1 Distilled Series (by size)
          'deepseek-ai/DeepSeek-R1-Distill-Qwen-32B', // 32B Distilled
          'deepseek-ai/DeepSeek-R1-Distill-Qwen-14B', // 14B Distilled
          'deepseek-ai/DeepSeek-R1-0528-Qwen3-8B', // 8B R1
          'deepseek-ai/DeepSeek-R1-Distill-Qwen-7B', // 7B Distilled

          // 🌙 Kimi Series (Moonshot AI)
          'Pro/moonshotai/Kimi-K2.6', // Kimi K2.6 Pro (Latest)
          'Pro/moonshotai/Kimi-K2.5', // Kimi K2.5 Pro
        ],
      },
      // OpenRouter - Access to GPT-5 series via OpenRouter API
      openrouter: {
        name: 'OpenRouter',
        apiKey: '',
        model: 'openai/gpt-5.5',
        baseUrl: 'https://openrouter.ai/api/v1',
        enabled: false,
        availableModels: [
          // OpenAI GPT-5.5/GPT-5.4 Series (Latest)
          'openai/gpt-5.5-pro',
          'openai/gpt-5.5',
          'openai/gpt-5.4-thinking',
          'openai/gpt-5.5-instant',
          'openai/gpt-realtime-2',
          'openai/gpt-realtime-translate',
          'openai/gpt-realtime-whisper',

          // Anthropic Claude Series (Latest)
          'anthropic/claude-opus-4.7',
          'anthropic/claude-sonnet-4.6',
          'anthropic/claude-haiku-4.5',

          // Google Gemini Series (Latest)
          'google/gemini-3.5-flash',
          'google/gemini-3.1-pro',
          'google/gemini-3.1-flash-lite',

          // GLM Series (Latest from Z.AI)
          'z-ai/glm-4.6', // GLM-4.6 (Latest flagship)
          'z-ai/glm-4.5', // GLM-4.5 (Previous flagship)
          'z-ai/glm-4.5-air:free', // GLM-4.5-Air (Free)
          'z-ai/glm-4.5v', // GLM-4.5V (Vision)

          // DeepSeek Series
          'deepseek/deepseek-v4-pro',
          'deepseek/deepseek-v4-flash',
          'deepseek/deepseek-chat',
          'deepseek/deepseek-reasoner',
        ],
      },
      minimax: {
        name: 'MiniMax (Global)',
        apiKey: '',
        model: 'MiniMax-M2.7',
        baseUrl: 'https://api.minimax.io/v1',
        enabled: false,
        availableModels: ['MiniMax-M2.7', 'MiniMax-M2.7-highspeed', 'MiniMax-M2.5', 'MiniMax-M2.5-highspeed', 'M2-her'],
      },
      minimax_cn: {
        name: 'MiniMax CN',
        apiKey: '',
        model: 'MiniMax-M2.7',
        baseUrl: 'https://api.minimaxi.com/v1',
        enabled: false,
        availableModels: ['MiniMax-M2.7', 'MiniMax-M2.7-highspeed', 'MiniMax-M2.5', 'MiniMax-M2.5-highspeed', 'M2-her'],
      },
      zhongkeyu: {
        name: 'Zhongkeyu',
        apiKey: '',
        model: 'gpt-5.6-sol',
        baseUrl: 'https://zhongkeyu.com/v1',
        enabled: false,
        availableModels: ['gpt-5.6-sol', 'gpt-5.6-terra'],
      },
      local: {
        name: 'Custom Endpoint',
        apiKey: '',
        model: 'qwen3:8b',
        baseUrl: 'http://localhost:11434/v1',
        streamingSupport: true,
        enabled: false,
      },
    };

    // Model type configurations with intelligent defaults
    this.modelTypes = {
      reasoning: {
        provider: 'auto',
        model: 'auto',
        description: 'For complex reasoning and analysis tasks',
        preferredProviders: ['anthropic', 'openai', 'google', 'deepseek', 'minimax', 'minimax_cn'],
        preferredModels: {
          anthropic: 'claude-sonnet-4-6',
          openai: 'gpt-5.5',
          google: 'gemini-3.1-pro',
          deepseek: 'deepseek-v4-pro',
          siliconflow: 'Qwen/Qwen3.5-39B-A17B',
          openrouter: 'openai/gpt-5.5',
          minimax: 'MiniMax-M2.7',
          minimax_cn: 'MiniMax-M2.7',
        },
      },
      task: {
        provider: 'auto',
        model: 'auto',
        description: 'For general task execution and completion',
        preferredProviders: ['openai', 'anthropic', 'siliconflow', 'google', 'minimax', 'minimax_cn'],
        preferredModels: {
          openai: 'gpt-5.5',
          anthropic: 'claude-sonnet-4-6',
          siliconflow: 'Qwen/Qwen3.5-39B-A17B',
          google: 'gemini-3.5-flash',
          deepseek: 'deepseek-v4-flash',
          openrouter: 'openai/gpt-5.5',
          minimax: 'MiniMax-M2.7',
          minimax_cn: 'MiniMax-M2.7',
        },
      },
      code: {
        provider: 'auto',
        model: 'auto',
        description: 'For code generation and programming tasks',
        preferredProviders: ['siliconflow', 'deepseek', 'openai', 'anthropic', 'minimax', 'minimax_cn'],
        preferredModels: {
          siliconflow: 'Qwen/Qwen3-Coder-30B-A3B-Instruct',
          deepseek: 'deepseek-v4-flash',
          openai: 'gpt-5.5',
          anthropic: 'claude-sonnet-4-6',
          openrouter: 'openai/gpt-5.5',
          local: 'deepseek-r1:70b',
          minimax: 'MiniMax-M2.7',
          minimax_cn: 'MiniMax-M2.7',
        },
      },
      voiceTTS: {
        provider: 'auto',
        model: 'auto',
        description: 'For text-to-speech conversion',
        preferredProviders: ['openai', 'google'],
        preferredModels: {
          openai: 'gpt-realtime-2',
          google: 'gemini-3.5-flash',
        },
      },
      voiceSTT: {
        provider: 'auto',
        model: 'auto',
        description: 'For speech-to-text conversion',
        preferredProviders: ['openai', 'google'],
        preferredModels: {
          openai: 'gpt-realtime-whisper',
          google: 'gemini-3.5-flash',
        },
      },
      image: {
        provider: 'auto',
        model: 'auto',
        description: 'For image analysis and generation',
        preferredProviders: ['openai', 'google', 'anthropic'],
        preferredModels: {
          openai: 'gpt-5.5',
          google: 'gemini-3.1-pro',
          anthropic: 'claude-sonnet-4-6',
        },
      },
      multimodal: {
        provider: 'auto',
        model: 'auto',
        description: 'For processing text, images, and other media',
        preferredProviders: ['google', 'openai', 'anthropic'],
        preferredModels: {
          google: 'gemini-3.1-pro',
          openai: 'gpt-5.5',
          anthropic: 'claude-sonnet-4-6',
        },
      },
    };

    // Snapshot of the model lists shipped with the app. These stay the
    // fallback for any provider whose list has never been refreshed from its
    // API, and they supply the friendly labels used for refreshed models.
    this.builtInModels = {};
    Object.entries(this.providers).forEach(([key, provider]) => {
      this.builtInModels[key] = [...(provider.availableModels || [])];
    });

    // Model list auto-refresh settings
    this.modelRefreshTtlMs = 6 * 60 * 60 * 1000; // Re-fetch a cached list after 6 hours
    this.modelRefreshRetryMs = 10 * 60 * 1000; // Never auto-retry a provider more than once per 10 minutes
    this.modelRefreshTimeoutMs = 15000;
    this.maxAvailableModels = 500;
    this.modelRefreshState = {}; // providerKey -> { inFlight, lastAttemptAt, lastError, unsupported }
    this.staticModelOptionsHtml = {}; // providerKey -> original <select> markup

    // Initialize asynchronously to wait for ConfigManager
    this._initPromise = this.initializeAsync();
  }

  async waitForInitialization() {
    if (this.isInitialized) return;
    await this._initPromise;
  }

  async initializeAsync() {
    try {
      // Wait for ConfigManager to be initialized if available
      if (this.configManager && this.configManager.waitForInitialization) {
        console.log('LLMConfigManager: Waiting for ConfigManager initialization...');
        await this.configManager.waitForInitialization();
        console.log('LLMConfigManager: ConfigManager initialized, loading configuration...');
      }

      // Load configuration after ConfigManager is ready
      this.loadConfiguration();
      console.log('LLMConfigManager: Configuration loaded');

      // Initialize UI
      this.initializeUI();
      this.isInitialized = true;
    } catch (error) {
      console.error('LLMConfigManager initialization error:', error);
      // Fallback to immediate initialization
      this.loadConfiguration();
      this.initializeUI();
      this.isInitialized = true;
    }
  }

  initializeUI() {
    // Check if we're in a context where UI elements are available
    if (this.hasRequiredUIElements()) {
      this.setupEventListeners();
      this.updateUI();
    } else {
      console.log('LLMConfigManager: Running in headless mode (no UI elements available)');
    }
  }

  /**
   * Check if required UI elements are available
   */
  hasRequiredUIElements() {
    // Check for key UI elements that LLMConfigManager expects
    const requiredElements = ['saveLLMConfigBtn', 'testConnectionBtn'];

    return requiredElements.some(id => document.getElementById(id) !== null);
  }

  setupModelSelectionEventListeners() {
    // The only global model selection left is the Default Model row shown
    // above the provider tabs.
    const mainProviderSelect = document.getElementById('mainProvider');
    const mainModelSelect = document.getElementById('mainModel');

    if (mainProviderSelect) {
      mainProviderSelect.addEventListener('change', () => {
        this.updateModelTypeOptions('main');
        this.toggleCustomModelInput('main');
      });
    }

    if (mainModelSelect) {
      mainModelSelect.addEventListener('change', () => {
        this.toggleCustomModelInput('main');
      });
    }
  }

  updateModelTypeOptions(type) {
    const providerSelect = document.getElementById(`${type}Provider`);
    const modelSelect = document.getElementById(`${type}Model`);

    if (!providerSelect || !modelSelect) return;

    const selectedProvider = providerSelect.value;
    const provider = this.providers[selectedProvider];

    // Clear existing options
    modelSelect.innerHTML = '<option value="auto" data-i18n-copy>Auto (Use provider default)</option>';

    // Check if provider is enabled
    if (selectedProvider !== 'auto' && (!provider || !provider.enabled)) {
      const warningOption = document.createElement('option');
      warningOption.value = 'disabled';
      warningOption.textContent = '⚠️ Provider not configured or enabled';
      warningOption.disabled = true;
      modelSelect.appendChild(warningOption);

      // Show warning message
      this.showProviderWarning(selectedProvider, type);
      return;
    }

    // Same catalog, and so the same labels and custom models, as the ChatBox picker
    if (provider) {
      const entry = this.getModelCatalog({ includeDisabled: true }).find(
        candidate => candidate.providerKey === selectedProvider
      );
      (entry?.models || []).forEach(model => {
        const option = document.createElement('option');
        option.value = model.id;
        option.textContent = model.source === 'custom' ? `${model.label} (custom)` : model.label;
        modelSelect.appendChild(option);
      });
    }

    // Always add Custom Model Name option for non-auto providers
    if (selectedProvider !== 'auto') {
      const customOption = document.createElement('option');
      customOption.value = 'custom';
      customOption.textContent = 'Custom Model Name';
      modelSelect.appendChild(customOption);
    }

    // Set intelligent default if model type has preferred models
    const modelTypeConfig = this.modelTypes[type];
    if (modelTypeConfig && modelTypeConfig.preferredModels && modelTypeConfig.preferredModels[selectedProvider]) {
      const preferredModel = modelTypeConfig.preferredModels[selectedProvider];
      const preferredOption = modelSelect.querySelector(`option[value="${preferredModel}"]`);
      if (preferredOption) {
        modelSelect.value = preferredModel;
        // Add indicator for recommended model
        preferredOption.textContent = `⭐ ${preferredOption.textContent} (Recommended)`;
      }
    }
  }

  /**
   * Show warning for unconfigured provider
   */
  showProviderWarning(providerName, modelType) {
    const providerDisplayName = this.providers[providerName]?.name || providerName;
    const message = `The ${providerDisplayName} provider is not configured or enabled. Please configure it in the provider tabs before using it for ${modelType} tasks.`;

    // Show a non-intrusive warning
    if (this.showNotification) {
      this.showNotification(message, 'warning', 4000);
    } else {
      console.warn(message);
    }
  }

  /**
   * Get intelligent model recommendation for a model type
   */
  getRecommendedProvider(modelType) {
    const modelTypeConfig = this.modelTypes[modelType];
    if (!modelTypeConfig || !modelTypeConfig.preferredProviders) {
      return this.getFirstEnabledProvider();
    }

    // Find first preferred provider that is enabled
    for (const providerKey of modelTypeConfig.preferredProviders) {
      if (this.providers[providerKey] && this.providers[providerKey].enabled) {
        return providerKey;
      }
    }

    // Fallback to any enabled provider
    return this.getFirstEnabledProvider();
  }

  /**
   * Get first enabled provider
   */
  getFirstEnabledProvider() {
    for (const [key, provider] of Object.entries(this.providers)) {
      if (provider.enabled) {
        return key;
      }
    }
    return null;
  }

  loadModelTypeSelectionToUI() {
    // Load main model configuration
    const mainProviderSelect = document.getElementById('mainProvider');
    const mainModelSelect = document.getElementById('mainModel');
    const mainCustomModelInput = document.getElementById('mainCustomModel');

    if (mainProviderSelect && this.modelTypes.main) {
      mainProviderSelect.value = this.modelTypes.main.provider || 'auto';
      this.updateModelTypeOptions('main');
    }

    if (mainModelSelect && this.modelTypes.main) {
      if (this.modelTypes.main.model && this.modelTypes.main.model !== 'auto') {
        // Check if it's a custom model name
        const isCustomModel = !this.isKnownModel(this.modelTypes.main.model, this.modelTypes.main.provider);
        if (isCustomModel) {
          mainModelSelect.value = 'custom';
          if (mainCustomModelInput) {
            mainCustomModelInput.value = this.modelTypes.main.model;
          }
        } else {
          mainModelSelect.value = this.modelTypes.main.model;
        }
      } else {
        mainModelSelect.value = 'auto';
      }
      this.toggleCustomModelInput('main');
    }
  }

  saveModelTypeSelection() {
    // Save main model configuration
    const mainProviderSelect = document.getElementById('mainProvider');
    const mainModelSelect = document.getElementById('mainModel');
    const mainCustomModelInput = document.getElementById('mainCustomModel');

    if (mainProviderSelect) {
      this.modelTypes.main = this.modelTypes.main || {};
      this.modelTypes.main.provider = mainProviderSelect.value;
    }

    if (mainModelSelect) {
      this.modelTypes.main = this.modelTypes.main || {};
      if (mainModelSelect.value === 'custom' && mainCustomModelInput) {
        this.modelTypes.main.model = mainCustomModelInput.value;
      } else {
        this.modelTypes.main.model = mainModelSelect.value;
      }
    }
  }

  getModelTypeConfiguration(type) {
    return this.modelTypes[type] || { provider: 'auto', model: 'auto' };
  }

  setupEventListeners() {
    // Ensure DOM is ready
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => this.setupEventListeners());
      return;
    }

    // Double-check that UI elements are available before setting up listeners
    if (!this.hasRequiredUIElements()) {
      console.log('LLMConfigManager: Skipping event listener setup - no UI elements found');
      return;
    }

    console.log('Setting up LLM Config Manager event listeners...');

    // Provider tabs - ONLY select tabs in LLM config modal
    document.querySelectorAll('#llmConfigModal .tab-button').forEach(button => {
      button.addEventListener('click', () => {
        this.switchProviderTab(button.dataset.provider);
      });
    });

    // Save configuration
    const saveLLMConfigBtn = document.getElementById('saveLLMConfigBtn');
    if (saveLLMConfigBtn) {
      saveLLMConfigBtn.addEventListener('click', () => {
        this.saveConfiguration();
      });
    }

    // Test connection
    const testConnectionBtn = document.getElementById('testConnectionBtn');
    if (testConnectionBtn) {
      testConnectionBtn.addEventListener('click', () => {
        this.testConnection();
      });
    }

    // Save Provider Info buttons
    const providerNames = [
      'openai',
      'anthropic',
      'google',
      'deepseek',
      'siliconflow',
      'openrouter',
      'minimax',
      'minimax_cn',
      'zhongkeyu',
      'local',
    ];
    providerNames.forEach(provider => {
      const saveBtn = document.getElementById(`save${provider.charAt(0).toUpperCase() + provider.slice(1)}ProviderBtn`);
      if (saveBtn) {
        saveBtn.addEventListener('click', () => {
          this.saveProviderInfo(provider);
        });
      }
    });

    // Local model select change
    const localModelSelect = document.getElementById('localModel');
    if (localModelSelect) {
      localModelSelect.addEventListener('change', event => {
        const otherModelGroup = document.getElementById('localModelOtherGroup');
        if (event.target.value === 'other') {
          otherModelGroup.style.display = 'block';
        } else {
          otherModelGroup.style.display = 'none';
        }
      });
    }

    // Cloud provider model select change - toggle custom model name input
    const cloudProviders = [
      'openai',
      'anthropic',
      'google',
      'deepseek',
      'siliconflow',
      'openrouter',
      'minimax',
      'minimax_cn',
      'zhongkeyu',
    ];
    cloudProviders.forEach(provider => {
      const modelSelect = document.getElementById(`${provider}Model`);
      if (modelSelect) {
        modelSelect.addEventListener('change', event => {
          const otherModelGroup = document.getElementById(`${provider}ModelOtherGroup`);
          if (otherModelGroup) {
            otherModelGroup.style.display = event.target.value === 'other' ? 'block' : 'none';
          }
        });
      }
    });

    // Manual "refresh models" button on each provider tab
    providerNames.forEach(providerKey => {
      const refreshBtn = document.getElementById(`refresh${this.capitalizeProviderKey(providerKey)}ModelsBtn`);
      if (refreshBtn) {
        refreshBtn.addEventListener('click', () => {
          this.refreshProviderModels(providerKey, { silent: false });
        });
      }
    });

    // Add event listeners for all new paste buttons
    const pasteButtonConfigs = [
      { btnId: 'pasteOpenaiApiKeyBtn', inputId: 'openaiApiKey' },
      { btnId: 'pasteAnthropicApiKeyBtn', inputId: 'anthropicApiKey' },
      { btnId: 'pasteGoogleApiKeyBtn', inputId: 'googleApiKey' },
      { btnId: 'pasteDeepseekApiKeyBtn', inputId: 'deepseekApiKey' },
      { btnId: 'pasteSiliconflowApiKeyBtn', inputId: 'siliconflowApiKey' },
      { btnId: 'pasteOpenrouterApiKeyBtn', inputId: 'openrouterApiKey' },
      { btnId: 'pasteMinimaxApiKeyBtn', inputId: 'minimaxApiKey' },
      { btnId: 'pasteMinimax_cnApiKeyBtn', inputId: 'minimax_cnApiKey' },
      { btnId: 'pasteZhongkeyuApiKeyBtn', inputId: 'zhongkeyuApiKey' },
      { btnId: 'pasteLocalApiKeyBtn', inputId: 'localApiKey' },
    ];

    // Default Model select event listeners
    this.setupModelSelectionEventListeners();

    pasteButtonConfigs.forEach(config => {
      const pasteBtn = document.getElementById(config.btnId);
      const apiKeyInput = document.getElementById(config.inputId);

      if (pasteBtn && apiKeyInput) {
        pasteBtn.addEventListener('click', async () => {
          try {
            const text = await navigator.clipboard.readText();
            apiKeyInput.value = text;
            console.log(`Pasted content into ${config.inputId}`);
          } catch (err) {
            console.error('Failed to read clipboard contents: ', err);
            this.showNotification(
              'Failed to paste from clipboard. Ensure permissions are granted if prompted.',
              'error'
            );
          }
        });
      }
    });

    // Close dropdown when clicking outside - Handled by UIManager now

    // Modal close handlers
    document.querySelectorAll('#llmConfigModal .modal-close').forEach(btn => {
      btn.addEventListener('click', () => {
        this.hideConfigModal();
      });
    });

    // Custom Endpoint - Saved Configuration management buttons
    const saveLocalConfigBtn = document.getElementById('saveLocalConfigBtn');
    if (saveLocalConfigBtn) {
      saveLocalConfigBtn.addEventListener('click', () => {
        this.saveLocalConfig();
      });
    }
    const deleteLocalConfigBtn = document.getElementById('deleteLocalConfigBtn');
    if (deleteLocalConfigBtn) {
      deleteLocalConfigBtn.addEventListener('click', () => {
        this.deleteLocalConfig();
      });
    }

    // New configuration button - clears the form for a new entry
    const newLocalConfigBtn = document.getElementById('newLocalConfigBtn');
    if (newLocalConfigBtn) {
      newLocalConfigBtn.addEventListener('click', () => {
        this.newLocalConfig();
      });
    }

    // When selecting a saved config from the dropdown, auto-load it
    const localSavedConfigsList = document.getElementById('localSavedConfigsList');
    if (localSavedConfigsList) {
      localSavedConfigsList.addEventListener('change', () => {
        if (localSavedConfigsList.value) {
          this.loadLocalConfig();
        }
      });
    }

    // Load saved configurations list on init
    this.refreshLocalSavedConfigs();
  }

  showConfigModal() {
    this.loadConfigurationToUI();

    // Reset drag position so modal re-centers on open
    if (window.modalDragManager) {
      window.modalDragManager.resetPosition('#llmConfigModal');
    }

    document.getElementById('llmConfigModal').classList.add('show');

    // Keep the visible tab's model list current (runs in the background)
    const activeTab = document.querySelector('#llmConfigModal .tab-button.active');
    this.autoRefreshModelsForTab(activeTab ? activeTab.dataset.provider : null);
  }

  /**
   * Auto-refresh whatever model lists the given config tab shows.
   * The Default Model tab draws on every provider; a provider tab only
   * needs its own list.
   */
  autoRefreshModelsForTab(tab) {
    if (!tab) return Promise.resolve([]);
    if (tab === 'models') return this.autoRefreshAllProviderModels();
    return this.maybeAutoRefreshProviderModels(tab);
  }

  hideConfigModal() {
    document.getElementById('llmConfigModal').classList.remove('show');
  }

  switchProviderTab(provider) {
    // Update tab buttons - ONLY in LLM config modal
    document.querySelectorAll('#llmConfigModal .tab-button').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.provider === provider);
    });

    // Update provider config panels
    document.querySelectorAll('#llmConfigModal .provider-config').forEach(panel => {
      panel.classList.toggle('active', panel.id === `${provider}-config`);
    });

    // Refresh the newly revealed tab's model list when it has gone stale
    this.autoRefreshModelsForTab(provider);
  }

  loadConfiguration() {
    console.log('=== LLMConfigManager.loadConfiguration Debug Start ===');
    try {
      if (this.configManager) {
        console.log('Using ConfigManager for loading LLM configuration');
        // Use ConfigManager if available
        const llmConfig = this.configManager.get('llm');

        if (llmConfig && llmConfig.providers) {
          console.log('LLM config has providers, merging...');
          console.log('Existing providers:', Object.keys(this.providers));
          console.log('Loaded providers:', Object.keys(llmConfig.providers));

          this.providers = { ...this.providers, ...llmConfig.providers };

          // Load model types if available
          if (llmConfig.modelTypes) {
            this.modelTypes = { ...this.modelTypes, ...llmConfig.modelTypes };
            console.log('Model types loaded:', this.modelTypes);
          }
          console.log('After merge - providers:', Object.keys(this.providers));

          // Debug each provider's status
          Object.entries(this.providers).forEach(([key, provider]) => {
            console.log(`Provider ${key}:`, {
              enabled: provider.enabled,
              hasApiKey: !!provider.apiKey,
              model: provider.model,
            });
          });
        } else {
          console.log('No LLM providers found in ConfigManager config');
        }

        const savedLocalConfigs = this.configManager.get('llm.localCustomConfigs');
        this.localSavedConfigs = savedLocalConfigs ?? this.getLocalSavedConfigs();
      } else {
        console.log('No ConfigManager available, using localStorage fallback');
        // Fallback to localStorage
        const savedConfig = localStorage.getItem('llmConfiguration');
        if (savedConfig) {
          console.log('Found LLM configuration in localStorage');
          const config = JSON.parse(savedConfig);
          this.providers = { ...this.providers, ...config.providers };

          // Load model types if available
          if (config.modelTypes) {
            this.modelTypes = { ...this.modelTypes, ...config.modelTypes };
          }
        } else {
          console.log('No LLM configuration found in localStorage');
        }
      }
    } catch (error) {
      console.error('Error loading LLM configuration:', error);
    }
    for (const [key, provider] of Object.entries(this.providers)) {
      if (key !== 'local' && provider && !provider.apiKey) provider.enabled = false;
    }
    this.migrateAnthropicModelIds();
    this.reconcileBuiltInModelLists();
    console.log('=== LLMConfigManager.loadConfiguration Debug End ===');
  }

  /**
   * Rewrite dotted Claude ids a saved configuration may still hold: the
   * Anthropic provider default and every model-type selection or preference
   * that points at Anthropic.
   */
  migrateAnthropicModelIds() {
    const normalize = LLMConfigManager.normalizeAnthropicModelId;
    const anthropic = this.providers?.anthropic;
    if (anthropic && typeof anthropic.model === 'string') anthropic.model = normalize(anthropic.model);
    for (const config of Object.values(this.modelTypes || {})) {
      if (!config || typeof config !== 'object') continue;
      if (config.provider === 'anthropic' && typeof config.model === 'string') config.model = normalize(config.model);
      if (config.preferredModels && typeof config.preferredModels.anthropic === 'string') {
        config.preferredModels.anthropic = normalize(config.preferredModels.anthropic);
      }
    }
  }

  /**
   * Persisted providers are merged over the defaults, so a saved config can
   * shadow the model lists shipped with a newer app version. Keep a cached
   * list only when it actually came from the provider's API; the built-in list
   * then only supplies ordering and labels, not extra entries.
   */
  reconcileBuiltInModelLists() {
    Object.entries(this.providers).forEach(([providerKey, provider]) => {
      const builtIn = this.builtInModels[providerKey];
      if (!Array.isArray(builtIn)) return; // Provider that only exists in the saved config

      const remoteModels = Array.isArray(provider.remoteModels) ? provider.remoteModels : [];
      if (provider.modelsSource === 'remote' && remoteModels.length > 0) {
        provider.availableModels = this.orderFetchedModels(providerKey, remoteModels);
        return;
      }

      // Never refreshed from the API: the shipped list wins
      delete provider.remoteModels;
      delete provider.modelsSource;
      delete provider.modelsUpdatedAt;
      delete provider.modelsFingerprint;
      delete provider.modelsTruncated;
      if (builtIn.length > 0) {
        provider.availableModels = [...builtIn];
      } else {
        delete provider.availableModels;
      }
    });
  }

  /**
   * Save individual provider information without closing the modal
   */
  async saveProviderInfo(providerName) {
    try {
      const provider = this.providers[providerName];
      if (!provider) {
        console.error(`Provider ${providerName} not found`);
        return;
      }

      const prefix = providerName;

      // Update provider configuration from form fields
      const apiKeyField = document.getElementById(`${prefix}ApiKey`);
      if (apiKeyField) {
        provider.apiKey = apiKeyField.value;
      }

      if (providerName === 'local') {
        const localModelSelect = document.getElementById('localModel');
        if (localModelSelect && localModelSelect.value === 'other') {
          provider.model = document.getElementById('localModelOther').value;
        } else if (localModelSelect) {
          provider.model = localModelSelect.value;
        }
        provider.baseUrl = document.getElementById('localEndpoint').value;
        provider.streamingSupport = document.getElementById('localStreamingSupport').checked;
      } else {
        const modelField = document.getElementById(`${prefix}Model`);
        if (modelField) {
          if (modelField.value === 'other') {
            const otherModelInput = document.getElementById(`${prefix}ModelOther`);
            provider.model = otherModelInput ? otherModelInput.value : '';
          } else {
            provider.model = modelField.value;
          }
        }
        const baseUrlField = document.getElementById(`${prefix}BaseUrl`);
        if (baseUrlField) {
          provider.baseUrl = baseUrlField.value;
        }
      }

      // Set as enabled if it has required fields and the Enabled checkbox allows it
      this.syncDisabledModelsFromForm(providerName);
      provider.enabled = this.resolveProviderEnabled(providerName, provider);

      // Sync all providers' form values to in-memory state before persisting.
      // This prevents saveProviderInfo(providerA) from overwriting providerB's
      // unsaved form changes with stale in-memory values.
      this.syncAllProvidersFromForm();

      const result = await this.persistProviderConfiguration();
      this.notifyConfigurationSave(result, `${provider.name} configuration saved successfully!`);

      // New credentials mean a different model list — fetch it right away
      // instead of waiting for the cache to expire.
      const fingerprint = this.getProviderCredentialFingerprint(provider);
      if (provider.modelsFingerprint !== fingerprint) {
        this.refreshProviderModels(providerName, { silent: true });
      }
    } catch (error) {
      console.error(`Error saving ${providerName} configuration:`, error);
      this.showNotification(`Error saving ${providerName} configuration`, 'error');
    }
  }

  /**
   * Read all providers' form fields into this.providers so that a
   * per-provider save does not accidentally overwrite another provider's
   * unsaved form changes with stale in-memory values.
   */
  syncAllProvidersFromForm() {
    Object.keys(this.providers).forEach(providerKey => {
      const provider = this.providers[providerKey];
      const prefix = providerKey;

      const apiKeyField = document.getElementById(`${prefix}ApiKey`);
      if (apiKeyField) {
        provider.apiKey = apiKeyField.value;
      }

      if (providerKey === 'local') {
        const localModelSelect = document.getElementById('localModel');
        if (localModelSelect) {
          if (localModelSelect.value === 'other') {
            provider.model = document.getElementById('localModelOther')?.value || '';
          } else {
            provider.model = localModelSelect.value;
          }
        }
        const endpointField = document.getElementById('localEndpoint');
        if (endpointField) provider.baseUrl = endpointField.value;
        const streamingField = document.getElementById('localStreamingSupport');
        if (streamingField) provider.streamingSupport = streamingField.checked;
      } else {
        const modelField = document.getElementById(`${prefix}Model`);
        if (modelField) {
          if (modelField.value === 'other') {
            const otherModelInput = document.getElementById(`${prefix}ModelOther`);
            provider.model = otherModelInput ? otherModelInput.value : '';
          } else {
            provider.model = modelField.value;
          }
        }
        const baseUrlField = document.getElementById(`${prefix}BaseUrl`);
        if (baseUrlField) {
          provider.baseUrl = baseUrlField.value;
        }
      }

      this.syncDisabledModelsFromForm(providerKey);
      provider.enabled = this.resolveProviderEnabled(providerKey, provider);
    });
  }

  /**
   * The Enabled checkbox on a provider's tab, or null when there is none
   * (headless context), so programmatic saves keep the derived behaviour.
   */
  getFormEnabledChoice(providerKey) {
    if (typeof document === 'undefined') return null;
    const enabledField = document.getElementById(`${providerKey}Enabled`);
    return enabledField ? enabledField.checked : null;
  }

  /**
   * Enabled is an explicit user choice on the provider tab: the checkbox
   * decides, and a provider missing its required fields can never be
   * enabled. Without a checkbox the old rule applies — enabled whenever the
   * required fields are present.
   */
  resolveProviderEnabled(providerKey, provider) {
    const hasRequiredFields = !!(provider.apiKey || providerKey === 'local') && !!provider.model;
    const choice = this.getFormEnabledChoice(providerKey);
    return choice === null ? hasRequiredFields : choice && hasRequiredFields;
  }

  /**
   * Per-model Enabled checkboxes on a provider tab. The list mirrors what
   * getModelCatalog offers, so unchecking a model hides it from the ChatBox
   * picker without touching stored credentials. Re-rendered whenever the
   * provider's model select is rebuilt.
   */
  renderModelEnabledList(providerKey) {
    if (typeof document === 'undefined') return;
    const container = document.getElementById(`${providerKey}EnabledModels`);
    if (!container) return;

    const provider = this.providers[providerKey] || {};
    const disabled = new Set(Array.isArray(provider.disabledModels) ? provider.disabledModels : []);
    const entry = this.getModelCatalog({ includeDisabled: true }).find(item => item.providerKey === providerKey);

    container.innerHTML = '';
    (entry?.models || []).forEach(model => {
      const row = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.dataset.model = model.id;
      checkbox.checked = !disabled.has(model.id);
      row.appendChild(checkbox);
      row.appendChild(document.createTextNode(` ${model.label}`));
      container.appendChild(row);
    });
  }

  /**
   * Store the per-model checkboxes as the provider's disabledModels list; it
   * persists with the rest of the provider configuration.
   */
  syncDisabledModelsFromForm(providerKey) {
    if (typeof document === 'undefined') return;
    const container = document.getElementById(`${providerKey}EnabledModels`);
    const provider = this.providers[providerKey];
    if (!container || !provider) return;

    provider.disabledModels = Array.from(container.querySelectorAll('input[type="checkbox"][data-model]'))
      .filter(checkbox => !checkbox.checked)
      .map(checkbox => checkbox.dataset.model);
  }

  /**
   * Toggle custom model input visibility
   */
  toggleCustomModelInput(type) {
    const modelSelect = document.getElementById(`${type}Model`);
    const customGroup = document.getElementById(`${type}CustomModelGroup`);

    if (modelSelect && customGroup) {
      if (modelSelect.value === 'custom') {
        customGroup.style.display = 'block';
      } else {
        customGroup.style.display = 'none';
      }
    }
  }

  /**
   * Check if a model is a known model for a given provider
   */
  isKnownModel(modelName, providerName) {
    if (!modelName || modelName === 'auto' || modelName === 'custom' || modelName === 'other') {
      return true;
    }

    const provider = this.providers[providerName];
    if (!provider) {
      return false;
    }

    // Check if model is in provider's available models
    if (provider.availableModels && provider.availableModels.includes(modelName)) {
      return true;
    }

    // Check if model is in provider's models object
    if (provider.models && Object.values(provider.models).includes(modelName)) {
      return true;
    }

    // Check if model matches provider's default model
    if (provider.model === modelName) {
      return true;
    }

    return false;
  }

  async saveConfiguration() {
    try {
      // Update provider configurations from form fields
      Object.keys(this.providers).forEach(providerKey => {
        const provider = this.providers[providerKey];
        const prefix = providerKey;

        const apiKeyField = document.getElementById(`${prefix}ApiKey`);
        if (apiKeyField) {
          provider.apiKey = apiKeyField.value;
        }

        if (providerKey === 'local') {
          const localModelSelect = document.getElementById('localModel');
          if (localModelSelect.value === 'other') {
            provider.model = document.getElementById('localModelOther').value;
          } else {
            provider.model = localModelSelect.value;
          }
          provider.baseUrl = document.getElementById('localEndpoint').value;
          provider.streamingSupport = document.getElementById('localStreamingSupport').checked;
        } else {
          const modelField = document.getElementById(`${prefix}Model`);
          if (modelField) {
            if (modelField.value === 'other') {
              const otherModelInput = document.getElementById(`${prefix}ModelOther`);
              provider.model = otherModelInput ? otherModelInput.value : '';
            } else {
              provider.model = modelField.value;
            }
          }
          const baseUrlField = document.getElementById(`${prefix}BaseUrl`);
          if (baseUrlField) {
            provider.baseUrl = baseUrlField.value;
          }
        }

        // Enabled follows the provider tab's Enabled checkbox
        this.syncDisabledModelsFromForm(providerKey);
        provider.enabled = this.resolveProviderEnabled(providerKey, provider);
      });

      // Enable provider if it has valid configuration
      // No need to set a single "current provider" since we use model types now

      // Save model type selection
      this.saveModelTypeSelection();

      const result = await this.persistProviderConfiguration();
      this.updateUI();
      this.hideConfigModal();
      this.notifyConfigurationSave(result, 'Configuration saved successfully!');
    } catch (error) {
      console.error('Error saving LLM configuration:', error);
      this.showNotification('Error saving configuration: ' + error.message, 'error');
    }
  }

  saveBrowserProviderConfiguration() {
    return window.configurationCredentials.saveFallbackConfiguration(localStorage, 'llmConfiguration', {
      providers: this.providers,
      modelTypes: this.modelTypes,
    });
  }

  notifyConfigurationSave(result, message) {
    if (result?.success === false) {
      this.showNotification('Unable to save configuration. Changes are available for this session.', 'error');
    } else if (result?.credentialsPersisted === false) {
      this.showNotification(
        'Credential storage is unavailable. Changed credentials are available for this session.',
        'warning'
      );
    } else {
      this.showNotification(message, 'success');
    }
  }

  loadConfigurationToUI() {
    Object.keys(this.providers).forEach(providerKey => {
      const provider = this.providers[providerKey];
      const prefix = providerKey;

      // Show any previously refreshed model list before the saved selection
      // is applied below
      this.populateProviderModelSelect(providerKey);

      const apiKeyField = document.getElementById(`${prefix}ApiKey`);
      const modelField = document.getElementById(`${prefix}Model`);
      const baseUrlField = document.getElementById(`${prefix}BaseUrl`);
      const enabledField = document.getElementById(`${prefix}Enabled`);
      if (enabledField) enabledField.checked = !!provider.enabled;

      if (apiKeyField) {
        apiKeyField.value = provider.apiKey || '';

        // Ensure paste listener is attached
        if (!apiKeyField.dataset.pasteListenerAttached) {
          apiKeyField.addEventListener('paste', event => {
            console.log(`Paste event triggered for: ${apiKeyField.id}`);
            event.preventDefault();
            event.stopPropagation();
            const pasteData = (event.clipboardData || window.clipboardData).getData('text');
            apiKeyField.value = pasteData;
          });
          apiKeyField.dataset.pasteListenerAttached = 'true';
          console.log(`Paste listener added to ${apiKeyField.id}`);
        }
      }

      if (providerKey === 'local') {
        const localModelSelect = document.getElementById('localModel');
        const localModelOther = document.getElementById('localModelOther');
        const localModelOtherGroup = document.getElementById('localModelOtherGroup');
        const localEndpointField = document.getElementById('localEndpoint');
        const localStreamingField = document.getElementById('localStreamingSupport');

        if (localEndpointField) localEndpointField.value = provider.baseUrl || 'http://localhost:11434/v1';
        if (localStreamingField) localStreamingField.checked = provider.streamingSupport || false;

        let modelIsOther = true;
        if (localModelSelect) {
          for (let i = 0; i < localModelSelect.options.length; i++) {
            if (localModelSelect.options[i].value === provider.model) {
              localModelSelect.value = provider.model;
              modelIsOther = false;
              break;
            }
          }
        }
        if (modelIsOther && provider.model) {
          if (localModelSelect) localModelSelect.value = 'other';
          if (localModelOther) localModelOther.value = provider.model;
        }
        if (localModelOtherGroup) {
          localModelOtherGroup.style.display =
            localModelSelect && localModelSelect.value === 'other' ? 'block' : 'none';
        }
      } else {
        if (modelField) {
          // Check if the saved model is in the dropdown options
          let modelIsOther = true;
          for (let i = 0; i < modelField.options.length; i++) {
            if (modelField.options[i].value === provider.model) {
              modelField.value = provider.model;
              modelIsOther = false;
              break;
            }
          }
          if (modelIsOther && provider.model) {
            modelField.value = 'other';
            const otherModelInput = document.getElementById(`${prefix}ModelOther`);
            if (otherModelInput) otherModelInput.value = provider.model;
          }
          // Show/hide the custom model group
          const otherModelGroup = document.getElementById(`${prefix}ModelOtherGroup`);
          if (otherModelGroup) {
            otherModelGroup.style.display = modelField.value === 'other' ? 'block' : 'none';
          }
        }
        if (baseUrlField) baseUrlField.value = provider.baseUrl || '';
      }
    });

    // Load model type selection
    this.loadModelTypeSelectionToUI();
  }

  updateUI() {
    // Skip UI updates if not in UI mode
    if (!this.hasRequiredUIElements()) {
      return;
    }

    // No need to update current provider display since it's removed
    // UI updates can be added here for other purposes if needed
  }

  async testConnection() {
    const activeTab = document.querySelector('#llmConfigModal .tab-button.active').dataset.provider;
    const testBtn = document.getElementById('testConnectionBtn');

    // The Default Model tab is not a provider — cannot test connection there
    if (activeTab === 'models') {
      this.showNotification('Please switch to a provider tab to test the connection.', 'warning');
      return;
    }

    // Update button state
    testBtn.classList.add('testing');
    testBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Testing...';

    try {
      // Get current form values based on provider
      const provider = { ...this.providers[activeTab] };
      const prefix = activeTab;

      // Read API key from form
      const apiKeyField = document.getElementById(`${prefix}ApiKey`);
      if (apiKeyField) {
        provider.apiKey = apiKeyField.value;
      }

      // Read model from form (handle "other" custom model)
      const modelSelect = document.getElementById(`${prefix}Model`);
      if (modelSelect && modelSelect.value === 'other') {
        const otherModelInput = document.getElementById(`${prefix}ModelOther`);
        provider.model = otherModelInput ? otherModelInput.value : '';
      } else if (modelSelect) {
        provider.model = modelSelect.value;
      }

      // Read base URL from form (different ID for local provider)
      if (activeTab === 'local') {
        provider.baseUrl = document.getElementById('localEndpoint')?.value || provider.baseUrl;
      } else {
        const baseUrlField = document.getElementById(`${prefix}BaseUrl`);
        if (baseUrlField) {
          provider.baseUrl = baseUrlField.value;
        }
      }

      // Validate required fields before testing
      if (activeTab !== 'local' && !provider.apiKey) {
        throw new Error('API Key is required. Please enter your API key before testing.');
      }
      if (!provider.model) {
        throw new Error('Model is required. Please select or enter a model name before testing.');
      }
      if (activeTab === 'local' && !provider.baseUrl) {
        throw new Error('API Endpoint is required. Please enter the endpoint URL before testing.');
      }

      // Test the connection
      const result = await this.makeTestRequest(activeTab, provider);

      if (result.success) {
        testBtn.classList.remove('testing');
        testBtn.classList.add('success');
        testBtn.innerHTML = '<i class="fas fa-check"></i> Connected!';
        this.showNotification('Connection successful!', 'success');
      } else {
        throw new Error(result.error);
      }
    } catch (error) {
      testBtn.classList.remove('testing');
      testBtn.classList.add('error');
      testBtn.innerHTML = '<i class="fas fa-times"></i> Failed';
      this.showNotification(`Connection failed: ${error.message}`, 'error');
    }

    // Reset button after 3 seconds
    setTimeout(() => {
      testBtn.classList.remove('testing', 'success', 'error');
      testBtn.innerHTML = '<i class="fas fa-plug"></i> Test Connection';
    }, 3000);
  }

  async makeTestRequest(providerType, config) {
    try {
      switch (providerType) {
        case 'openai':
          return await this.testOpenAI(config);
        case 'anthropic':
          return await this.testAnthropic(config);
        case 'google':
          return await this.testGoogle(config);
        case 'deepseek':
          return await this.testDeepSeek(config);
        case 'siliconflow':
          return await this.testSiliconFlow(config);
        case 'openrouter':
          return await this.testOpenRouter(config);
        case 'minimax':
          return await this.testMinimax(config);
        case 'minimax_cn':
          return await this.testMinimax_cn(config);
        case 'zhongkeyu':
          return await this.testZhongkeyu(config);
        case 'local':
          return await this.testLocal(config);
        default:
          throw new Error('Unknown provider type');
      }
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  async testOpenAI(config) {
    const baseUrl = config.baseUrl || 'https://api.openai.com/v1';
    const response = await fetch(`${baseUrl}/models`, {
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => '');
      throw new Error(`HTTP ${response.status}: ${response.statusText}${errorBody ? ` - ${errorBody}` : ''}`);
    }

    // Validate that the configured model is accessible
    try {
      const data = await response.json();
      const modelId = data?.data?.find(m => m.id === config.model);
      if (!modelId) {
        // Model not found in list, but API key is valid — still a success
        console.warn(`Model "${config.model}" not found in available models list, but API key is valid.`);
      }
    } catch (parseError) {
      // If we can't parse the model list, still report success since the API responded OK
    }

    return { success: true };
  }

  async testAnthropic(config) {
    const baseUrl = config.baseUrl || 'https://api.anthropic.com';
    const response = await fetch(`${baseUrl}/v1/messages`, {
      method: 'POST',
      headers: {
        'x-api-key': config.apiKey,
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: 1,
        messages: [{ role: 'user', content: 'test' }],
      }),
    });

    if (!response.ok) {
      let errorMsg = `HTTP ${response.status}: ${response.statusText}`;
      try {
        const errorData = await response.json();
        if (errorData.error?.message) {
          errorMsg += ` - ${errorData.error.message}`;
        }
      } catch (e) {
        // Ignore parse errors
      }
      throw new Error(errorMsg);
    }

    return { success: true };
  }

  async testGoogle(config) {
    const baseUrl = config.baseUrl || 'https://generativelanguage.googleapis.com';
    // Use the same v1beta API path as sendGoogleMessage
    const apiUrl = `${baseUrl}/v1beta/models/${config.model}:generateContent?key=${config.apiKey}`;
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'test' }] }],
        generationConfig: { maxOutputTokens: 1 },
      }),
    });

    if (!response.ok) {
      let errorMsg = `HTTP ${response.status}: ${response.statusText}`;
      try {
        const errorBody = await response.text();
        if (errorBody) errorMsg += ` - ${errorBody}`;
      } catch (e) {
        // Ignore parse errors
      }
      throw new Error(errorMsg);
    }

    return { success: true };
  }

  async testDeepSeek(config) {
    const baseUrl = config.baseUrl || 'https://api.deepseek.com/v1';
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'user', content: 'test' }],
        max_tokens: 1,
      }),
    });

    if (!response.ok) {
      let errorMsg = `HTTP ${response.status}: ${response.statusText}`;
      try {
        const errorData = await response.json();
        if (errorData.error?.message) {
          errorMsg += ` - ${errorData.error.message}`;
        }
      } catch (e) {
        // Ignore parse errors
      }
      throw new Error(errorMsg);
    }

    return { success: true };
  }

  async testSiliconFlow(config) {
    const baseUrl = config.baseUrl || 'https://api.siliconflow.cn/v1';
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'user', content: 'test' }],
        max_tokens: 1,
      }),
    });

    if (!response.ok) {
      let errorMsg = `HTTP ${response.status}: ${response.statusText}`;
      try {
        const errorData = await response.json();
        if (errorData.error?.message) {
          errorMsg += ` - ${errorData.error.message}`;
        } else if (errorData.message) {
          errorMsg += ` - ${errorData.message}`;
        }
      } catch (e) {
        // Ignore parse errors
      }
      throw new Error(errorMsg);
    }

    return { success: true };
  }

  async testOpenRouter(config) {
    const baseUrl = config.baseUrl || 'https://openrouter.ai/api/v1';
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': window.location.origin,
        'X-Title': 'GenomeExplorer',
      },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'user', content: 'test' }],
        max_tokens: 1,
      }),
    });

    if (!response.ok) {
      let errorMsg = `HTTP ${response.status}: ${response.statusText}`;
      try {
        const errorData = await response.json();
        if (errorData.error?.message) {
          errorMsg += ` - ${errorData.error.message}`;
        }
      } catch (e) {
        // Ignore parse errors
      }
      throw new Error(errorMsg);
    }

    return { success: true };
  }

  async testMinimax(config) {
    const baseUrl = config.baseUrl || 'https://api.minimax.io/v1';
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'user', content: 'test' }],
        max_tokens: 1,
      }),
    });

    if (!response.ok) {
      let errorMsg = `HTTP ${response.status}: ${response.statusText}`;
      try {
        const errorData = await response.json();
        if (errorData.error?.message) {
          errorMsg += ` - ${errorData.error.message}`;
        } else if (errorData.message) {
          errorMsg += ` - ${errorData.message}`;
        }
      } catch (e) {
        // Ignore parse errors
      }
      throw new Error(errorMsg);
    }

    return { success: true };
  }

  async testMinimax_cn(config) {
    const baseUrl = config.baseUrl || 'https://api.minimaxi.com/v1';
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'user', content: 'test' }],
        max_tokens: 1,
      }),
    });

    if (!response.ok) {
      let errorMsg = `HTTP ${response.status}: ${response.statusText}`;
      try {
        const errorData = await response.json();
        if (errorData.error?.message) {
          errorMsg += ` - ${errorData.error.message}`;
        } else if (errorData.message) {
          errorMsg += ` - ${errorData.message}`;
        }
      } catch (e) {
        // Ignore parse errors
      }
      throw new Error(errorMsg);
    }

    return { success: true };
  }

  async testZhongkeyu(config) {
    const baseUrl = config.baseUrl || 'https://zhongkeyu.com/v1';
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'user', content: 'test' }],
        max_tokens: 1,
      }),
    });

    if (!response.ok) {
      let errorMsg = `HTTP ${response.status}: ${response.statusText}`;
      try {
        const errorData = await response.json();
        if (errorData.error?.message) {
          errorMsg += ` - ${errorData.error.message}`;
        } else if (errorData.message) {
          errorMsg += ` - ${errorData.message}`;
        }
      } catch (e) {
        // Ignore parse errors
      }
      throw new Error(errorMsg);
    }

    return { success: true };
  }

  async testLocal(config) {
    const baseUrl = config.baseUrl || 'http://localhost:11434/v1';
    const response = await fetch(`${baseUrl}/models`, {
      headers: config.apiKey
        ? {
            Authorization: `Bearer ${config.apiKey}`,
            'Content-Type': 'application/json',
          }
        : {
            'Content-Type': 'application/json',
          },
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => '');
      throw new Error(
        `HTTP ${response.status}: ${response.statusText}${errorBody ? ` - ${errorBody}` : ''}. ` +
          `Make sure your local LLM server (Ollama, LMStudio, etc.) is running at ${baseUrl}`
      );
    }

    // Validate the model exists in local server
    try {
      const data = await response.json();
      const availableModels = data?.data?.map(m => m.id) || [];
      if (availableModels.length > 0 && config.model && !availableModels.includes(config.model)) {
        throw new Error(
          `Model "${config.model}" not found on local server. ` +
            `Available models: ${availableModels.slice(0, 10).join(', ')}${availableModels.length > 10 ? '...' : ''}`
        );
      }
    } catch (error) {
      // Re-throw model-not-found errors
      if (error.message.includes('not found on local server')) {
        throw error;
      }
      // If we can't parse the model list, still report success since the server responded
    }

    return { success: true };
  }

  // ==========================================
  // Provider Model List Auto-Refresh
  // ==========================================

  /**
   * Build the model-listing request for a provider.
   * @returns {{url: string, headers: Object}|null} null when the provider
   *          still lacks the credentials or endpoint needed to list models.
   */
  buildModelListRequest(providerKey, config = {}) {
    const provider = this.providers[providerKey];
    if (!provider) return null;

    const apiKey = (config.apiKey || '').trim();
    const baseUrl = (config.baseUrl || provider.baseUrl || '').trim().replace(/\/+$/, '');
    if (!baseUrl) return null;

    if (providerKey === 'anthropic') {
      if (!apiKey) return null;
      return {
        url: `${baseUrl}/v1/models?limit=1000`,
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
      };
    }

    if (providerKey === 'google') {
      if (!apiKey) return null;
      // Same v1beta path used by sendGoogleMessage/testGoogle
      return {
        url: `${baseUrl}/v1beta/models?pageSize=1000&key=${encodeURIComponent(apiKey)}`,
        headers: {},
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
  extractModelIds(providerKey, data) {
    if (providerKey === 'google') {
      const models = Array.isArray(data?.models) ? data.models : [];
      return this.dedupeModelIds(models.map(entry => String(entry?.name || '').replace(/^models\//, '')));
    }

    // OpenAI-compatible providers and Anthropic both answer with { data: [...] }
    const entries = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
    return this.dedupeModelIds(entries.map(entry => (typeof entry === 'string' ? entry : entry?.id || entry?.name)));
  }

  dedupeModelIds(ids) {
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
  async fetchProviderModels(providerKey, config = {}) {
    const request = this.buildModelListRequest(providerKey, config);
    if (!request) {
      throw new Error('An API key and endpoint are required before models can be listed');
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), this.modelRefreshTimeoutMs) : null;

    let response;
    try {
      response = await fetch(request.url, {
        method: 'GET',
        headers: request.headers,
        signal: controller ? controller.signal : undefined,
      });
    } catch (error) {
      if (error && error.name === 'AbortError') {
        throw new Error(`Timed out after ${Math.round(this.modelRefreshTimeoutMs / 1000)}s`);
      }
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }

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
    const models = this.extractModelIds(providerKey, data);
    if (models.length === 0) {
      throw new Error('The provider returned an empty model list');
    }
    return models;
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
  orderFetchedModels(providerKey, fetchedModels) {
    const builtIn = this.builtInModels[providerKey] || [];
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
  getProviderCredentialFingerprint(config = {}) {
    const apiKey = (config.apiKey || '').trim();
    const baseUrl = (config.baseUrl || '').trim().replace(/\/+$/, '');
    // Only the tail of the key is kept — enough to notice a change, not enough
    // to be a second copy of the secret in the config file.
    return `${baseUrl}#${apiKey.length}:${apiKey.slice(-4)}`;
  }

  /**
   * Current credentials for a provider: form values when the modal is open,
   * otherwise the saved configuration.
   */
  getProviderFormConfig(providerKey) {
    const provider = this.providers[providerKey] || {};
    const config = { apiKey: provider.apiKey || '', baseUrl: provider.baseUrl || '' };

    const apiKeyField = document.getElementById(`${providerKey}ApiKey`);
    if (apiKeyField && apiKeyField.value) config.apiKey = apiKeyField.value;

    const baseUrlField = document.getElementById(providerKey === 'local' ? 'localEndpoint' : `${providerKey}BaseUrl`);
    if (baseUrlField && baseUrlField.value) config.baseUrl = baseUrlField.value;

    return config;
  }

  getModelRefreshState(providerKey) {
    if (!this.modelRefreshState[providerKey]) {
      this.modelRefreshState[providerKey] = {
        inFlight: null,
        lastAttemptAt: 0,
        lastError: null,
        unsupported: false,
      };
    }
    return this.modelRefreshState[providerKey];
  }

  /**
   * Refresh one provider's model list from its API and update the UI.
   * Never rejects: failures are reported through the returned result, the
   * status line, and (for explicit refreshes) a notification.
   * @param {string} providerKey
   * @param {{silent?: boolean, persist?: boolean}} options
   */
  async refreshProviderModels(providerKey, options = {}) {
    const provider = this.providers[providerKey];
    if (!provider) {
      return { success: false, error: `Unknown provider: ${providerKey}` };
    }

    const state = this.getModelRefreshState(providerKey);
    if (state.inFlight) return state.inFlight;

    const { silent = false, persist = true } = options;
    const config = this.getProviderFormConfig(providerKey);

    state.inFlight = (async () => {
      state.lastAttemptAt = Date.now();
      this.setModelRefreshBusy(providerKey, true);

      try {
        const models = await this.fetchProviderModels(providerKey, config);
        // Order before truncating so the curated models the provider reported
        // survive the cap even when the listing endpoint is huge.
        const ordered = this.orderFetchedModels(providerKey, models);
        const truncated = ordered.length > this.maxAvailableModels;

        provider.remoteModels = ordered.slice(0, this.maxAvailableModels);
        provider.availableModels = [...provider.remoteModels];
        provider.modelsSource = 'remote';
        provider.modelsUpdatedAt = new Date().toISOString();
        provider.modelsFingerprint = this.getProviderCredentialFingerprint(config);
        provider.modelsTruncated = truncated;

        state.lastError = null;
        state.unsupported = false;

        this.populateProviderModelSelect(providerKey);
        if (persist) await this.persistProviderModelCache();
        if (!silent) {
          this.showNotification(
            `${provider.name}: ${provider.remoteModels.length} model${provider.remoteModels.length === 1 ? '' : 's'} available`,
            'success'
          );
        }
        return { success: true, models: provider.remoteModels, truncated };
      } catch (error) {
        state.unsupported = error && error.code === 'MODEL_LIST_UNSUPPORTED';
        state.lastError = error ? error.message : 'Unknown error';
        if (!silent) {
          this.showNotification(
            `Could not refresh ${provider.name} models: ${state.lastError}`,
            state.unsupported ? 'warning' : 'error'
          );
        }
        return { success: false, error: state.lastError, unsupported: state.unsupported };
      } finally {
        state.inFlight = null;
        this.setModelRefreshBusy(providerKey, false);
      }
    })();

    return state.inFlight;
  }

  /**
   * True when a provider's cached list should be re-fetched: it was never
   * fetched, the credentials changed, or the cache aged past the TTL.
   */
  isModelListStale(providerKey) {
    const provider = this.providers[providerKey];
    if (!provider) return false;
    if (provider.modelsSource !== 'remote') return true;

    const fingerprint = this.getProviderCredentialFingerprint(this.getProviderFormConfig(providerKey));
    if (provider.modelsFingerprint && provider.modelsFingerprint !== fingerprint) return true;

    const updatedAt = Date.parse(provider.modelsUpdatedAt || '');
    if (!Number.isFinite(updatedAt)) return true;

    return Date.now() - updatedAt > this.modelRefreshTtlMs;
  }

  /**
   * Auto-refresh entry point used by the passive triggers (opening the modal,
   * switching provider tabs). Skips providers without credentials, lists that
   * are still fresh, and providers attempted in the last few minutes so a
   * failing endpoint is not hammered on every tab switch.
   */
  async maybeAutoRefreshProviderModels(providerKey) {
    try {
      const provider = this.providers[providerKey];
      if (!provider) return { success: false, skipped: 'unknown-provider' };

      if (!this.buildModelListRequest(providerKey, this.getProviderFormConfig(providerKey))) {
        return { success: false, skipped: 'no-credentials' };
      }

      const state = this.getModelRefreshState(providerKey);
      if (state.inFlight) return state.inFlight;
      if (state.lastAttemptAt && Date.now() - state.lastAttemptAt < this.modelRefreshRetryMs) {
        return { success: false, skipped: 'recently-attempted' };
      }
      if (!this.isModelListStale(providerKey)) return { success: false, skipped: 'fresh' };

      return await this.refreshProviderModels(providerKey, { silent: true });
    } catch (error) {
      console.error(`Auto-refresh of ${providerKey} models failed:`, error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Refresh every provider that has credentials. Used by the Default Model
   * tab, whose dropdown is built from all providers at once.
   */
  async autoRefreshAllProviderModels() {
    const results = await Promise.all(
      Object.keys(this.providers).map(providerKey => this.maybeAutoRefreshProviderModels(providerKey))
    );

    // Rebuild the Default Model dropdown if any list actually changed
    if (results.some(result => result && result.success)) {
      const select = document.getElementById('mainModel');
      if (select) {
        const draft = select.selectedOptions[0]?.cloneNode(true);
        this.updateModelTypeOptions('main');
        if (draft) {
          if (![...select.options].some(option => option.value === draft.value)) select.appendChild(draft);
          select.value = draft.value;
        }
        this.toggleCustomModelInput('main');
      }
    }
    return results;
  }

  /**
   * Persist refreshed model lists. Only touches provider state already in
   * memory — form values are not swept in here.
   */
  async persistProviderModelCache() {
    try {
      if (this.configManager) {
        await this.configManager.set('llm.providers', this.providers);
        await this.configManager.saveConfig();
      } else {
        this.saveBrowserProviderConfiguration();
      }
    } catch (error) {
      console.error('Error persisting refreshed model lists:', error);
    }
  }

  /**
   * Element id helper: 'minimax_cn' -> 'Minimax_cn', matching the existing
   * save<Provider>ProviderBtn convention.
   */
  capitalizeProviderKey(providerKey) {
    return providerKey.charAt(0).toUpperCase() + providerKey.slice(1);
  }

  hasModelOption(select, value) {
    return Array.from(select.options).some(option => option.value === value);
  }

  /**
   * Remember a provider's shipped <select> markup the first time we touch it,
   * so every repopulation starts from the same baseline.
   */
  captureStaticModelOptions(providerKey, select) {
    if (this.staticModelOptionsHtml[providerKey] === undefined) {
      this.staticModelOptionsHtml[providerKey] = select.innerHTML;
    }
    return this.staticModelOptionsHtml[providerKey];
  }

  /**
   * Rebuild a provider's model dropdown. Once the provider has reported a
   * model list it replaces the shipped options entirely — the shipped ones only
   * survive as labels (pricing, sizes) for the models that came back. A model
   * the provider no longer lists can still be entered through "Other".
   */
  populateProviderModelSelect(providerKey) {
    const select = document.getElementById(`${providerKey}Model`);
    if (!select) return;

    const SAVED_CONFIGS_OPTGROUP = 'localSavedModelsOptgroup';
    const provider = this.providers[providerKey] || {};
    const remoteModels = Array.isArray(provider.remoteModels) ? provider.remoteModels : [];
    const previousValue = select.value;

    // Restore the shipped options, then layer the refreshed list on top
    select.innerHTML = this.captureStaticModelOptions(providerKey, select);
    if (providerKey === 'local') {
      // This optgroup's contents come from localStorage, not from the markup
      this.refreshLocalSavedConfigs();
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
      this.orderFetchedModels(providerKey, remoteModels).forEach(modelId => {
        const option = document.createElement('option');
        option.value = modelId;
        option.textContent = labels.get(modelId) || modelId;
        group.appendChild(option);
      });
      select.insertBefore(group, select.firstChild);
    }

    this.restoreModelSelection(providerKey, select, previousValue);
    this.updateModelRefreshStatus(providerKey);
    this.renderModelEnabledList(providerKey);
  }

  /**
   * Re-apply a selection after the option list was rebuilt: keep what the user
   * had selected, else the saved model, else fall back to the custom entry.
   */
  restoreModelSelection(providerKey, select, preferredValue) {
    const provider = this.providers[providerKey] || {};
    const otherInput = document.getElementById(`${providerKey}ModelOther`);
    const otherGroup = document.getElementById(`${providerKey}ModelOtherGroup`);

    if (preferredValue === 'other') {
      select.value = 'other';
    } else if (preferredValue && this.hasModelOption(select, preferredValue)) {
      select.value = preferredValue;
    } else if (provider.model && this.hasModelOption(select, provider.model)) {
      select.value = provider.model;
    } else if (provider.model && this.hasModelOption(select, 'other')) {
      select.value = 'other';
      if (otherInput && !otherInput.value) otherInput.value = provider.model;
    }

    if (otherGroup) {
      otherGroup.style.display = select.value === 'other' ? 'block' : 'none';
    }
  }

  /**
   * Friendly labels for a provider's models, read from the option markup the
   * app ships in index.html ("Claude Sonnet 4.6 (Balanced - $3/$15 per M)").
   * The markup is the one place those labels live, so every model list — the
   * provider tab, the Default Model tab, the ChatBox picker — reads them here
   * rather than keeping a second copy. Headless callers get an empty map and
   * fall back to the raw model id.
   * @param {string} providerKey
   * @returns {Map<string, string>} model id -> label
   */
  getShippedModelLabels(providerKey) {
    this.shippedModelLabels = this.shippedModelLabels || {};
    if (this.shippedModelLabels[providerKey]) return this.shippedModelLabels[providerKey];

    const labels = new Map();
    if (typeof document === 'undefined') return labels;
    const select = document.getElementById(`${providerKey}Model`);
    if (!select) return labels;

    // The pristine markup, even if the live select was already rebuilt from a
    // refreshed list.
    const template = document.createElement('template');
    template.innerHTML = this.captureStaticModelOptions(providerKey, select);
    template.content.querySelectorAll('option').forEach(option => {
      if (option.value === 'other' || option.closest('#localSavedModelsOptgroup')) return;
      const label = (option.textContent || '').trim();
      if (option.value && label) labels.set(option.value, label);
    });
    this.shippedModelLabels[providerKey] = labels;
    return labels;
  }

  /**
   * Compact form of a model label for narrow controls: the shipped labels carry
   * pricing or size notes in a trailing parenthetical.
   */
  shortenModelLabel(label, fallback = '') {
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
  getModelCatalog(options = {}) {
    const includeDisabled = options.includeDisabled === true;
    const extraModels = options.extraModels || {};
    const placeholders = new Set(['auto', 'other', 'custom', 'disabled']);
    const catalog = [];

    for (const [providerKey, provider] of Object.entries(this.providers || {})) {
      if (!provider || (!includeDisabled && !provider.enabled)) continue;

      const labels = this.getShippedModelLabels(providerKey);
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
        models.push({ id, label, shortLabel: this.shortenModelLabel(label, id), source });
      };

      const listed = legacyLabels
        ? Object.keys(legacyLabels)
        : Array.isArray(provider.availableModels)
          ? provider.availableModels
          : Array.isArray(provider.remoteModels)
            ? provider.remoteModels
            : [];
      const listSource = provider.modelsSource === 'remote' ? 'remote' : 'builtin';
      listed.forEach(modelId => add(modelId, listSource));

      add(provider.model, 'custom');
      if (this.modelTypes?.main?.provider === providerKey) add(this.modelTypes.main.model, 'custom');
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
  describeModel(providerKey, modelId) {
    const label = this.getShippedModelLabels(providerKey).get(modelId) || modelId || '';
    return { label, shortLabel: this.shortenModelLabel(label, modelId || '') };
  }

  /**
   * Spinner state for a provider's refresh button.
   */
  setModelRefreshBusy(providerKey, busy) {
    const button = document.getElementById(`refresh${this.capitalizeProviderKey(providerKey)}ModelsBtn`);
    if (button) {
      button.disabled = !!busy;
      button.innerHTML = busy ? '<i class="fas fa-sync fa-spin"></i> Refresh' : '<i class="fas fa-sync"></i> Refresh';
    }
    this.updateModelRefreshStatus(providerKey);
  }

  /**
   * Render the "where this model list came from" line under a provider's
   * model dropdown.
   */
  updateModelRefreshStatus(providerKey) {
    const statusEl = document.getElementById(`${providerKey}ModelsStatus`);
    if (!statusEl) return;

    const provider = this.providers[providerKey] || {};
    const state = this.getModelRefreshState(providerKey);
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
      const truncated = provider.modelsTruncated ? ` Showing the first ${this.maxAvailableModels}.` : '';
      statusEl.textContent =
        `${count} model${count === 1 ? '' : 's'} reported by ${provider.name}, ` +
        `updated ${this.formatRelativeTime(provider.modelsUpdatedAt)}.${truncated}`;
      return;
    }

    statusEl.textContent = 'Built-in model list. Models refresh automatically once credentials are saved.';
  }

  formatRelativeTime(timestamp) {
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

  async sendMessage(message, context = null, memoryContext = null) {
    // Get the best available provider for task model type
    const providerKey = this.getProviderForModelType('task');
    if (!providerKey) {
      throw new Error('No LLM provider configured');
    }

    const provider = this.getProviderConfigForModelType('task');

    try {
      switch (providerKey) {
        case 'openai':
          return await this.sendOpenAIMessage(provider, message, context, memoryContext);
        case 'anthropic':
          return await this.sendAnthropicMessage(provider, message, context, memoryContext);
        case 'google':
          return await this.sendGoogleMessage(provider, message, context, memoryContext);
        case 'deepseek':
          return await this.sendDeepSeekMessage(provider, message, context, memoryContext);
        case 'siliconflow':
          return await this.sendSiliconFlowMessage(provider, message, context, memoryContext);
        case 'openrouter':
          return await this.sendOpenRouterMessage(provider, message, context, memoryContext);
        case 'minimax':
          return await this.sendMinimaxMessage(provider, message, context, memoryContext);
        case 'minimax_cn':
          return await this.sendMinimax_cnMessage(provider, message, context, memoryContext);
        case 'zhongkeyu':
          return await this.sendZhongkeyuMessage(provider, message, context, memoryContext);
        case 'local':
          return await this.sendLocalMessage(provider, message, context, memoryContext);
        default:
          throw new Error('Unknown provider type');
      }
    } catch (error) {
      console.error('Error sending message to LLM:', error);
      throw error;
    }
  }

  /**
   * @param {object} [options] Streaming hooks. `onToken(text)` receives visible
   *   text as it arrives; `onReasoningToken(text)` receives reasoning/thinking
   *   text as it arrives, for providers that stream it separately from the
   *   answer; `onStreamReset()` is invoked if a stream fails partway so the
   *   caller can discard partial text before the non-streaming retry;
   *   `signal` aborts an in-flight stream. `modelType`, `providerOverride`,
   *   and `modelOverride` can select a request-scoped ChatBox model.
   */
  async sendMessageWithHistory(conversationHistory, context = null, memoryContext = null, options = {}) {
    const { providerKey: primaryProvider, model: primaryModel } = this.getRequestModelSelection('task', options);
    if (!primaryProvider) {
      throw new Error('No LLM provider configured');
    }

    let lastError;

    // Try primary provider first
    try {
      return await this.sendMessageWithProvider(
        primaryProvider,
        conversationHistory,
        context,
        memoryContext,
        options,
        primaryModel
      );
    } catch (error) {
      lastError = error;
      console.warn(`Primary provider ${primaryProvider} failed:`, error.message);

      // Only try fallback if it's a service unavailable error and fallback is enabled
      if (!options.disableFallback && this.shouldTryFallback(error)) {
        const fallbackProvider = this.getFallbackProvider(primaryProvider);

        if (fallbackProvider) {
          console.log(`Attempting fallback to ${fallbackProvider}...`);
          if (this.app && this.app.showNotification) {
            this.app.showNotification(
              `Primary LLM service unavailable. Trying fallback provider (${this.providers[fallbackProvider].name})...`,
              'warning',
              3000
            );
          }

          try {
            // Switching providers restarts generation, so drop any text the
            // failed provider already streamed into the view.
            options?.onStreamReset?.();

            const result = await this.sendMessageWithProvider(
              fallbackProvider,
              conversationHistory,
              context,
              memoryContext,
              options
            );

            // Notify user of successful fallback
            if (this.app && this.app.showNotification) {
              this.app.showNotification(
                `Successfully switched to fallback provider (${this.providers[fallbackProvider].name})`,
                'success',
                3000
              );
            }

            return result;
          } catch (fallbackError) {
            console.error(`Fallback provider ${fallbackProvider} also failed:`, fallbackError.message);
            // Use the original error message
          }
        }
      }

      throw lastError;
    }
  }

  /**
   * Send message using a specific provider
   */
  async sendMessageWithProvider(
    providerKey,
    conversationHistory,
    context,
    memoryContext = null,
    options = {},
    modelOverride = null
  ) {
    const configuredProvider = this.providers[providerKey];

    if (!configuredProvider || !configuredProvider.enabled) {
      throw new Error(`Provider ${providerKey} is not configured or enabled`);
    }

    // Model selection config is request-scoped. Do not mutate the provider.s
    // saved default, because a fallback provider must still use its own model.
    const provider =
      modelOverride && modelOverride !== 'auto' ? { ...configuredProvider, model: modelOverride } : configuredProvider;

    // Anthropic and Gemini need their own transcript translation and request
    // shape; every other provider speaks the OpenAI dialect and shares one path.
    if (providerKey === 'anthropic') {
      return await this.sendAnthropicMessageWithHistory(provider, conversationHistory, context, memoryContext, options);
    }
    if (providerKey === 'google') {
      return await this.sendGoogleMessageWithHistory(provider, conversationHistory, context, memoryContext, options);
    }
    // Dispatch through the named per-provider method rather than the shared one:
    // it stays the override seam a provider quirk would hook, and the shared
    // path is one delegation away.
    const spec = OPENAI_COMPATIBLE_PROVIDERS[providerKey];
    if (spec?.historyMethod) {
      return await this[spec.historyMethod](provider, conversationHistory, context, memoryContext, options);
    }
    throw new Error('Unknown provider type');
  }

  /**
   * Check if fallback should be attempted based on error type
   */
  shouldTryFallback(error) {
    if (error?.isTimeout || error?.name === 'AbortError' || error?.code === 'LLM_CONTEXT_BUDGET') return false;
    // Try fallback for service unavailable errors and rate limits
    return (
      error.message.includes('HTTP 503') ||
      error.message.includes('Service Unavailable') ||
      error.message.includes('HTTP 502') ||
      error.message.includes('HTTP 504') ||
      error.message.includes('HTTP 429')
    );
  }

  /**
   * Get fallback provider for a given primary provider
   */
  getFallbackProvider(primaryProvider) {
    // Define fallback chains based on reliability and availability
    const fallbackChains = {
      siliconflow: ['openrouter', 'openai', 'google', 'anthropic'],
      openrouter: ['openai', 'google', 'anthropic', 'siliconflow'],
      openai: ['google', 'anthropic', 'openrouter', 'siliconflow'],
      google: ['openai', 'anthropic', 'openrouter', 'siliconflow'],
      anthropic: ['openai', 'google', 'openrouter', 'siliconflow'],
      deepseek: ['siliconflow', 'openrouter', 'openai', 'google'],
      local: ['openrouter', 'openai', 'google', 'siliconflow'],
    };

    const fallbacks = fallbackChains[primaryProvider] || [];

    // Find the first enabled fallback provider
    for (const fallback of fallbacks) {
      if (this.providers[fallback] && this.providers[fallback].enabled) {
        return fallback;
      }
    }

    return null;
  }

  /**
   * Extract readable text from the content/reasoning shapes used by supported
   * providers. Structured response envelopes continue to retain their native
   * blocks; this helper is only used for the legacy plain-text return path.
   */
  extractProviderText(value) {
    if (typeof value === 'string') return value;
    if (!value) return '';

    if (Array.isArray(value)) {
      return value.map(item => this.extractProviderText(item)).join('');
    }

    if (typeof value !== 'object') return '';
    if (typeof value.text === 'string') return value.text;
    if (typeof value.summary === 'string') return value.summary;
    if (typeof value.content === 'string') return value.content;

    return '';
  }

  /**
   * Preserve the historical <think> representation for ordinary text while
   * making provider reasoning available even when the visible answer is empty.
   */
  formatProviderText(content, reasoning = null) {
    const contentText = this.extractProviderText(content);
    const reasoningText = this.extractProviderText(reasoning);

    if (!reasoningText || contentText.includes('<think>')) return contentText;
    return `<think>\n${reasoningText}\n</think>${contentText ? `\n${contentText}` : ''}`;
  }

  /**
   * Normalize an OpenAI Chat Completions-compatible response.
   *
   * Contract: a normal prose completion returns a string. A completion with
   * tool_calls, legacy function_call, refusal, or a non-terminal finish reason
   * returns the native message fields plus { provider, finish_reason }.
   */
  normalizeOpenAICompatibleResponse(data, provider = 'openai') {
    const choice = data?.choices?.[0];
    const message = choice?.message;
    if (!message || typeof message !== 'object') {
      throw new Error(`Invalid response structure from ${provider}. Expected choices[0].message.`);
    }

    const reasoning = message.reasoning_content ?? message.reasoning ?? message.reasoning_details ?? null;
    const formattedContent = this.formatProviderText(message.content, reasoning);
    const hasToolCalls = Array.isArray(message.tool_calls)
      ? message.tool_calls.length > 0
      : Boolean(message.tool_calls);
    const hasFunctionCall = Boolean(message.function_call);
    const finishReason = choice.finish_reason ?? choice.finishReason ?? null;
    const normalizedFinishReason = String(finishReason || '').toLowerCase();
    const hasAbnormalFinish =
      finishReason !== null && !['', 'stop', 'end_turn', 'stop_sequence'].includes(normalizedFinishReason);
    const hasRefusal = Boolean(message.refusal);

    if (!hasToolCalls && !hasFunctionCall && !hasAbnormalFinish && !hasRefusal) {
      return formattedContent;
    }

    return {
      ...message,
      // Keep structured content parts intact; string/null content can safely use
      // the reasoning-aware display form without changing tool-call structure.
      content:
        typeof message.content === 'string' || message.content === null || message.content === undefined
          ? formattedContent
          : message.content,
      finish_reason: finishReason,
      provider,
    };
  }

  normalizeLocalResponse(data) {
    const normalizedResponse = this.normalizeOpenAICompatibleResponse(data, 'local');
    if (typeof normalizedResponse !== 'string' || normalizedResponse.trim() !== '') {
      return normalizedResponse;
    }

    console.warn('Local LLM returned empty content, this might indicate a model issue');
    return 'I apologize, but the local LLM model returned an empty response. This could indicate:\n\n• The model is still loading or initializing\n• The model encountered an issue processing the request\n• The model requires different parameters\n\nPlease try:\n1. Waiting a moment and trying again\n2. Checking if the local LLM service is running properly\n3. Switching to a different LLM provider temporarily';
  }

  /**
   * Normalize an Anthropic Messages response while preserving mixed content
   * blocks (including tool_use and thinking blocks) whenever protocol state is
   * present.
   */
  normalizeAnthropicResponse(data) {
    if (!data || !Array.isArray(data.content)) {
      throw new Error('Invalid response structure from Anthropic. Expected a content block array.');
    }

    const hasToolUse = data.content.some(block => block?.type === 'tool_use');
    const stopReason = data.stop_reason ?? data.stopReason ?? null;
    const normalizedStopReason = String(stopReason || '').toLowerCase();
    const hasAbnormalStop = stopReason !== null && !['', 'end_turn', 'stop_sequence'].includes(normalizedStopReason);

    if (hasToolUse || hasAbnormalStop) {
      return {
        ...data,
        provider: 'anthropic',
      };
    }

    const visibleText = data.content
      .filter(block => block?.type === 'text')
      .map(block => block.text || '')
      .join('');
    const reasoningText = data.content
      .filter(block => block?.type === 'thinking')
      .map(block => block.thinking || block.text || '')
      .join('\n');
    return this.formatProviderText(visibleText, reasoningText);
  }

  /**
   * Normalize a Gemini generateContent response. Function calls and abnormal
   * finish states retain the complete first candidate, including its original
   * content.parts array.
   */
  normalizeGoogleResponse(data) {
    const candidate = data?.candidates?.[0];
    if (!candidate) {
      const blockReason = data?.promptFeedback?.blockReason ?? data?.prompt_feedback?.block_reason;
      if (blockReason) {
        return {
          ...data,
          provider: 'google',
          finishReason: blockReason,
        };
      }
      throw new Error('Invalid response structure from Google API. Expected at least one candidate.');
    }

    const finishReason = candidate.finishReason ?? candidate.finish_reason ?? null;
    const normalizedFinishReason = String(finishReason || '').toUpperCase();
    const hasAbnormalFinish =
      finishReason !== null && !['', 'STOP', 'END_TURN', 'STOP_SEQUENCE'].includes(normalizedFinishReason);
    const parts = candidate.content?.parts;

    if (!Array.isArray(parts)) {
      return {
        ...candidate,
        content: { ...(candidate.content || {}), parts: [] },
        provider: 'google',
      };
    }

    const hasFunctionCall = parts.some(part => Boolean(part?.functionCall));

    if (hasFunctionCall || hasAbnormalFinish) {
      return {
        ...candidate,
        provider: 'google',
      };
    }

    const visibleText = parts
      .filter(part => typeof part?.text === 'string' && part.thought !== true)
      .map(part => part.text)
      .join('');
    const reasoningText = parts
      .filter(part => typeof part?.text === 'string' && part.thought === true)
      .map(part => part.text)
      .join('\n');
    return this.formatProviderText(visibleText, reasoningText);
  }

  getRequestTemperature(options = {}) {
    return Number.isFinite(options.temperatureOverride) ? options.temperatureOverride : this.getTemperature();
  }

  getNativeFunctionTools(options = {}) {
    if (options.nativeFunctionCalling === false || !Array.isArray(options.tools)) return [];
    return options.tools.filter(
      tool =>
        tool?.type === 'function' &&
        typeof tool?.function?.name === 'string' &&
        tool.function.parameters &&
        typeof tool.function.parameters === 'object'
    );
  }

  buildConstrainedToolResponseFormat(options = {}) {
    if (options.constrainedToolOutput !== true || options.nativeFunctionCalling !== false) return null;
    const tools = Array.isArray(options.tools) ? options.tools : [];
    const names = options.selectedToolNames?.length
      ? options.selectedToolNames
      : tools.map(tool => tool?.function?.name).filter(Boolean);
    if (names.length === 0) return null;
    return {
      type: 'json_schema',
      json_schema: {
        name: 'codexomics_tool_decision',
        strict: true,
        schema: {
          type: 'object',
          properties: {
            decision: {
              type: 'string',
              enum: ['call', 'no_call', 'ask_clarification', 'refuse', 'unavailable_tool'],
            },
            tool_calls: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  tool_name: { type: 'string', enum: names },
                  parameters: { type: 'object', additionalProperties: true },
                },
                required: ['tool_name', 'parameters'],
                additionalProperties: false,
              },
            },
            final_answer: { type: ['string', 'null'] },
          },
          required: ['decision', 'tool_calls', 'final_answer'],
          additionalProperties: false,
        },
      },
    };
  }

  buildOpenAICompatiblePayload(provider, conversationHistory, options = {}, extra = {}, providerKey = null) {
    const payload = {
      model: provider.model,
      messages: this.toOpenAICompatibleMessages(providerKey, conversationHistory, options),
      max_tokens: this.getMaxTokens(provider, options),
      temperature: this.getRequestTemperature(options),
      ...extra,
    };
    const nativeTools = this.getNativeFunctionTools(options);
    if (nativeTools.length > 0) {
      payload.tools = nativeTools;
      payload.tool_choice = options.toolChoice || 'auto';
      payload.parallel_tool_calls = options.parallelToolCalls !== false;
    } else {
      const responseFormat = this.buildConstrainedToolResponseFormat(options);
      if (responseFormat) payload.response_format = responseFormat;
    }
    if (providerKey) {
      this.getReasoningProfiles()?.applyToOpenAICompatiblePayload(providerKey, payload, options.reasoningEffort, {
        ollama: providerKey === 'local' && this.isLocalOllamaEndpoint(provider),
      });
    }
    return payload;
  }

  /**
   * The thinking-level rules (LLMReasoningProfiles), loaded as a script-tag
   * global in the renderer and through require() under Node.
   */
  getReasoningProfiles() {
    if (typeof LLMReasoningProfiles !== 'undefined') return LLMReasoningProfiles;
    try {
      if (typeof module !== 'undefined' && typeof require === 'function') {
        return require('./LLMReasoningProfiles.js');
      }
    } catch (error) {
      console.warn('LLMReasoningProfiles is unavailable; thinking levels are ignored:', error.message);
    }
    return null;
  }

  /**
   * The thinking control a model offers (levels it accepts, and a note for the
   * UI), or null when it has none.
   */
  getReasoningProfile(providerKey, model) {
    return this.getReasoningProfiles()?.getProfile(providerKey, model) || null;
  }

  /**
   * Output tokens a request will ask for: the configured limit, raised while
   * thinking is on so the reasoning does not consume the whole answer. The
   * context-budget trimmer reserves this much.
   */
  getRequestOutputTokens(providerKey, model, reasoningEffort, provider = null) {
    const base = this.getMaxTokens(provider || this.providers?.[providerKey]);
    const profiles = this.getReasoningProfiles();
    return profiles ? profiles.getOutputTokens(providerKey, model, reasoningEffort, base) : base;
  }

  // ==========================================
  // Reasoning replay across a tool loop
  // ==========================================

  /**
   * Index of the first message of the turn in progress. Reasoning state is only
   * ever replayed inside this span: providers want it back within a turn, and
   * some reject it from earlier ones.
   *
   * The ChatBox marks the user message that opened the turn
   * (ConversationTranscriptService.createTurnStartMessage), because the round
   * loop writes user-role messages of its own. Without the marker, the last user
   * message that is not one of those loop messages is the boundary.
   */
  getCurrentTurnStart(conversationHistory = []) {
    for (let index = conversationHistory.length - 1; index >= 0; index--) {
      if (conversationHistory[index]?.__codexomicsTurnStart === true) return index + 1;
    }
    for (let index = conversationHistory.length - 1; index >= 0; index--) {
      const message = conversationHistory[index];
      if (message?.role !== 'user' || message.__codexomicsToolFeedback === true) continue;
      const content = typeof message.content === 'string' ? message.content : '';
      if (LOOP_MESSAGE_PREFIXES.some(prefix => content.startsWith(prefix))) continue;
      return index + 1;
    }
    return 0;
  }

  /**
   * The reasoning state ConversationTranscriptService attached to an assistant
   * tool-call message, when it came from the given provider family.
   * @param {object} message
   * @param {'anthropic'|'google'|'openai-compatible'} family
   */
  getReasoningReplay(message, family) {
    const state = message?.__codexomicsReasoning;
    return state && typeof state === 'object' && state.family === family ? state : null;
  }

  historyHasReasoningReplay(conversationHistory = [], family) {
    const turnStart = this.getCurrentTurnStart(conversationHistory);
    return conversationHistory.slice(turnStart).some(message => this.getReasoningReplay(message, family));
  }

  /**
   * Pull the provider-native reasoning state out of a normalized tool-call
   * response, for the transcript to carry into the next round:
   * - Anthropic: `thinking` / `redacted_thinking` blocks with their signatures.
   * - Gemini: the `thoughtSignature` on each functionCall part.
   * - OpenAI-compatible: the raw `reasoning_content` string.
   * Returns null when there is nothing a provider needs back.
   */
  extractReasoningReplayState(response) {
    if (!response || typeof response !== 'object') return null;
    const provider = response.provider;

    if (provider === 'anthropic' && Array.isArray(response.content)) {
      const blocks = [];
      for (const block of response.content) {
        if (block?.type === 'thinking' && typeof block.signature === 'string' && block.signature) {
          // The text may be empty (display "omitted"); the signature is what counts.
          blocks.push({
            type: 'thinking',
            thinking: typeof block.thinking === 'string' ? block.thinking : '',
            signature: block.signature,
          });
        } else if (block?.type === 'redacted_thinking' && typeof block.data === 'string' && block.data) {
          blocks.push({ type: 'redacted_thinking', data: block.data });
        }
      }
      return blocks.length > 0 ? { family: 'anthropic', blocks } : null;
    }

    if (provider === 'google') {
      const parts = Array.isArray(response.content?.parts) ? response.content.parts : [];
      const functionCalls = parts
        .filter(part => part?.functionCall)
        .map(part => ({
          name: part.functionCall.name,
          thoughtSignature: typeof part.thoughtSignature === 'string' ? part.thoughtSignature : null,
        }));
      return functionCalls.some(call => call.thoughtSignature) ? { family: 'google', functionCalls } : null;
    }

    if (OPENAI_COMPATIBLE_PROVIDERS[provider]) {
      const reasoning = response.reasoning_content;
      return typeof reasoning === 'string' && reasoning
        ? { family: 'openai-compatible', provider, reasoningContent: reasoning }
        : null;
    }

    return null;
  }

  /**
   * Run a provider request, and if the provider rejects the replayed reasoning
   * state (a signature from an edited history, a model that does not accept
   * reasoning_content), run it once more without it rather than failing the
   * turn. Losing the thinking costs the model some context; failing costs the
   * user the answer.
   */
  async withReasoningReplayFallback(family, conversationHistory, options, send) {
    try {
      return await send(options);
    } catch (error) {
      const message = String(error?.message || '');
      const rejectedReplay =
        !options?.omitReasoningReplay &&
        error?.status === 400 &&
        /thinking|signature|reasoning/i.test(message) &&
        this.historyHasReasoningReplay(conversationHistory, family);
      if (!rejectedReplay) throw error;
      console.warn(`[LLM] The provider rejected the replayed reasoning state; retrying without it: ${message}`);
      options?.onStreamReset?.();
      return await send({ ...options, omitReasoningReplay: true });
    }
  }

  /**
   * The canonical transcript as an OpenAI-compatible provider receives it. For a
   * provider that wants reasoning back within a turn (DeepSeek), the turn's
   * assistant tool-call messages gain `reasoning_content`; every other provider
   * gets the transcript unchanged, as the same array.
   */
  toOpenAICompatibleMessages(providerKey, conversationHistory = [], options = {}) {
    const spec = OPENAI_COMPATIBLE_PROVIDERS[providerKey];
    if (!spec?.replayReasoningContent || options.omitReasoningReplay) return conversationHistory;
    const turnStart = this.getCurrentTurnStart(conversationHistory);
    let changed = false;
    const messages = conversationHistory.map((message, index) => {
      if (index < turnStart || message?.role !== 'assistant') return message;
      const replay = this.getReasoningReplay(message, 'openai-compatible');
      if (!replay || replay.provider !== providerKey) return message;
      changed = true;
      return { ...message, reasoning_content: replay.reasoningContent };
    });
    return changed ? messages : conversationHistory;
  }

  /** Gemini 3 and later validate thought signatures on function calls. */
  requiresGoogleThoughtSignatures(model) {
    const match = /gemini-(\d+)/i.exec(String(model || ''));
    return Boolean(match) && Number(match[1]) >= 3;
  }

  /**
   * Put each function call's thought signature back on the part it came from,
   * matched by name in order. Gemini 3 rejects a current-turn function call
   * whose step carries no signature at all; when the real one is gone (another
   * provider produced the round, or the replay was refused) the first call of
   * the step gets the validator bypass value Google documents for that case.
   */
  applyGoogleThoughtSignatures(message, functionCallParts, options = {}) {
    const replay = options.omitReasoningReplay ? null : this.getReasoningReplay(message, 'google');
    const pending = (replay?.functionCalls || []).filter(call => call.thoughtSignature).map(call => ({ ...call }));
    for (const part of functionCallParts) {
      const matchIndex = pending.findIndex(call => call.name === part.functionCall.name);
      if (matchIndex === -1) continue;
      part.thoughtSignature = pending[matchIndex].thoughtSignature;
      pending.splice(matchIndex, 1);
    }
    // A signature whose call was not replayed (the loop rejected that call)
    // still belongs to this step; the first replayed call carries it.
    if (pending.length > 0 && functionCallParts.length > 0 && !functionCallParts[0].thoughtSignature) {
      functionCallParts[0].thoughtSignature = pending[0].thoughtSignature;
    }
    const hasSignature = functionCallParts.some(part => part.thoughtSignature);
    if (!hasSignature && functionCallParts.length > 0 && this.requiresGoogleThoughtSignatures(options.model)) {
      functionCallParts[0].thoughtSignature = GOOGLE_THOUGHT_SIGNATURE_BYPASS;
    }
  }

  /**
   * Translate the canonical transcript into Anthropic content blocks.
   *
   * The loop keeps one transcript in the OpenAI shape — assistant turns carry
   * `tool_calls`, results come back as `tool` messages bound to a
   * `tool_call_id`. Anthropic expresses the same protocol as `tool_use` /
   * `tool_result` blocks, and it requires every tool_result for a turn to sit in
   * one user message, ahead of any other content.
   * @param {Array<object>} conversationHistory
   * @returns {Array<object>} Anthropic messages (system excluded)
   */
  toAnthropicMessages(conversationHistory = [], options = {}) {
    const messages = [];
    let pendingToolResults = null;
    const turnStart = options.omitReasoningReplay ? Infinity : this.getCurrentTurnStart(conversationHistory);

    const flushToolResults = () => {
      if (pendingToolResults) {
        messages.push({ role: 'user', content: pendingToolResults });
        pendingToolResults = null;
      }
    };

    for (const [index, message] of conversationHistory.entries()) {
      if (message.role === 'system') continue;

      if (message.role === 'tool') {
        const block = {
          type: 'tool_result',
          tool_use_id: message.tool_call_id,
          content: String(message.content ?? ''),
        };
        if (pendingToolResults) pendingToolResults.push(block);
        else pendingToolResults = [block];
        continue;
      }

      flushToolResults();

      if (message.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
        // Thinking blocks go back first and byte-for-byte: Anthropic verifies
        // the signature, and a tool loop with thinking on needs them returned.
        const replay = index >= turnStart ? this.getReasoningReplay(message, 'anthropic') : null;
        const blocks = replay ? replay.blocks.map(block => ({ ...block })) : [];
        if (typeof message.content === 'string' && message.content.trim()) {
          blocks.push({ type: 'text', text: message.content });
        }
        for (const call of message.tool_calls) {
          blocks.push({
            type: 'tool_use',
            id: call.id,
            name: call.function?.name,
            input: this.parseToolArguments(call.function?.arguments),
          });
        }
        messages.push({ role: 'assistant', content: blocks });
        continue;
      }

      messages.push(message);
    }

    flushToolResults();
    return messages;
  }

  /**
   * Translate the canonical transcript into Gemini `contents`.
   * Native calls become functionCall parts and results become functionResponse
   * parts; Gemini also wants the responses for one turn grouped together.
   * @param {Array<object>} conversationHistory
   * @returns {Array<object>} Gemini contents (system excluded)
   */
  toGoogleContents(conversationHistory = [], options = {}) {
    const contents = [];
    let pendingResponses = null;
    const turnStart = this.getCurrentTurnStart(conversationHistory);

    const flushResponses = () => {
      if (pendingResponses) {
        contents.push({ role: 'user', parts: pendingResponses });
        pendingResponses = null;
      }
    };

    for (const [index, message] of conversationHistory.entries()) {
      if (message.role === 'system') continue;

      if (message.role === 'tool') {
        const part = {
          functionResponse: {
            name: message.name,
            // Gemini requires an object here; tool content is a JSON string.
            response: this.parseToolResponsePayload(message.content),
          },
        };
        if (pendingResponses) pendingResponses.push(part);
        else pendingResponses = [part];
        continue;
      }

      flushResponses();

      if (message.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
        const parts = [];
        if (typeof message.content === 'string' && message.content.trim()) {
          parts.push({ text: message.content });
        }
        const functionCallParts = message.tool_calls.map(call => ({
          functionCall: { name: call.function?.name, args: this.parseToolArguments(call.function?.arguments) },
        }));
        if (index >= turnStart) this.applyGoogleThoughtSignatures(message, functionCallParts, options);
        parts.push(...functionCallParts);
        contents.push({ role: 'model', parts });
        continue;
      }

      // A null-content assistant turn would produce an invalid empty part.
      const text = typeof message.content === 'string' ? message.content : '';
      if (!text) continue;
      contents.push({ role: message.role === 'assistant' ? 'model' : 'user', parts: [{ text }] });
    }

    flushResponses();
    return contents;
  }

  /** @returns {object} tool-call arguments, tolerating a malformed JSON string */
  parseToolArguments(argumentsValue) {
    if (argumentsValue && typeof argumentsValue === 'object') return argumentsValue;
    try {
      const parsed = JSON.parse(argumentsValue || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (error) {
      return {};
    }
  }

  /** @returns {object} tool-result payload as the object Gemini requires */
  parseToolResponsePayload(content) {
    const text = String(content ?? '');
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      return { result: parsed };
    } catch (error) {
      return { result: text };
    }
  }

  buildAnthropicTools(options = {}) {
    return this.getNativeFunctionTools(options).map(tool => ({
      name: tool.function.name,
      description: tool.function.description,
      input_schema: tool.function.parameters,
    }));
  }

  buildGoogleFunctionDeclarations(options = {}) {
    const toGoogleSchema = value => {
      if (Array.isArray(value)) return value.map(toGoogleSchema);
      if (!value || typeof value !== 'object') return value;
      return Object.fromEntries(
        Object.entries(value)
          .filter(([key]) => !['additionalProperties', '$schema', '$id'].includes(key))
          .map(([key, child]) => [key, toGoogleSchema(child)])
      );
    };
    return this.getNativeFunctionTools(options).map(tool => ({
      name: tool.function.name,
      description: tool.function.description,
      parameters: toGoogleSchema(tool.function.parameters),
    }));
  }

  // ---------------------------------------------------------------------------
  // Token streaming
  //
  // Streaming is an additive fast path: each provider first attempts an SSE
  // request and, if anything about it is unsupported or fails, returns null so
  // the original non-streaming request runs unchanged. That keeps one response
  // contract (the normalize*Response methods) and preserves existing error,
  // retry, and tool-call behaviour.
  // ---------------------------------------------------------------------------

  /** Streaming is opt-out; it only engages when a caller supplies a token sink. */
  isStreamingEnabled() {
    try {
      // The owning app instance is stored as `genomeBrowser` (both construction
      // sites pass the app in as the first constructor argument); `app` is only
      // a defensive fallback.
      const host = this.genomeBrowser || this.app;
      const settings = host?.chatManager?.chatBoxSettingsManager;
      if (settings && typeof settings.getSetting === 'function') {
        return settings.getSetting('enableStreaming', true) !== false;
      }
    } catch (error) {
      console.warn('Could not read streaming setting, defaulting to enabled:', error);
    }
    return true;
  }

  getStreamClient() {
    return typeof LLMStreamClient !== 'undefined' ? LLMStreamClient : null;
  }

  /**
   * True when a streaming attempt is worth making. Without a token sink there is
   * no user-visible benefit, so the simpler non-streaming path is used. Either
   * sink qualifies: a caller that only renders live reasoning still gains from
   * streaming.
   */
  shouldAttemptStream(options) {
    const hasSink = Boolean(options?.onToken || options?.onReasoningToken);
    return !options?.disableStreaming && hasSink && this.isStreamingEnabled() && Boolean(this.getStreamClient());
  }

  /**
   * Shared failure handling for a streaming attempt.
   * Aborts propagate; anything else discards partial text and falls through.
   */
  handleStreamFailure(error, providerLabel, options) {
    if (
      error?.name === 'AbortError' ||
      error?.isTimeout ||
      error?.code === 'LLM_CONTEXT_BUDGET' ||
      options?.signal?.aborted
    ) {
      throw error;
    }
    console.warn(`[${providerLabel}] Streaming attempt failed, falling back to non-streaming:`, error.message);
    // Partial text may already be on screen; clear it so the retry cannot duplicate it.
    options?.onStreamReset?.();
    return null;
  }

  buildAnthropicHeaders(provider) {
    return {
      'x-api-key': provider.apiKey,
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    };
  }

  /** Headers for the Gemini API. The key is a header so it never enters a URL. */
  buildGoogleHeaders(provider) {
    const headers = { 'Content-Type': 'application/json' };
    if (provider?.apiKey) headers['x-goog-api-key'] = provider.apiKey;
    return headers;
  }

  /** Headers for the OpenAI-compatible /chat/completions family. */
  buildChatCompletionsHeaders(providerKey, provider) {
    const headers = { 'Content-Type': 'application/json' };
    if (provider.apiKey) {
      headers.Authorization = `Bearer ${provider.apiKey}`;
    }
    if (providerKey === 'openrouter') {
      headers['HTTP-Referer'] = typeof window !== 'undefined' ? window.location.origin : '';
      headers['X-Title'] = 'GenomeExplorer';
    }
    return headers;
  }

  async requestHistoryPayload(url, headers, providerKey, model, payload, options, streaming, consumeResponse) {
    options.signal?.throwIfAborted();
    const body = JSON.stringify(payload);
    const outputTokens =
      payload.max_tokens ?? payload.max_completion_tokens ?? payload.generationConfig?.maxOutputTokens ?? 0;
    const budget = options.contextTokenBudget;
    const collectEvidence = typeof options.onProviderRequest === 'function';
    const inputBytes = budget > 0 || collectEvidence ? new TextEncoder().encode(body).length : 0;
    const estimatedInputTokens = Math.ceil(inputBytes / 4);
    if (budget > 0 && estimatedInputTokens + outputTokens > budget) {
      const error = new Error(
        `The request for ${model} needs about ${estimatedInputTokens + outputTokens} context tokens (${outputTokens} reserved for the response). ` +
          `The configured limit is ${budget}. Shorten the request or adjust llm.maxContextTokens.`
      );
      error.code = 'LLM_CONTEXT_BUDGET';
      throw error;
    }
    const startedAt = performance.now();
    let outcome = 'completed';
    let failure;
    try {
      const result = await this.fetchWithGuards(url, { method: 'POST', headers, body }, options, consumeResponse);
      if (streaming && result === null) outcome = 'stream-unavailable';
      if (result?.retryWithFallback) outcome = 'model-unavailable';
      return result;
    } catch (error) {
      outcome = error?.isTimeout
        ? 'timeout'
        : options.signal?.aborted || error?.name === 'AbortError'
          ? 'cancelled'
          : 'failed';
      failure = this.isProviderTransportError(error)
        ? { kind: 'network' }
        : Number.isInteger(error?.status)
          ? { kind: 'http', status: error.status }
          : { kind: outcome === 'failed' ? 'request' : outcome };
      throw error;
    } finally {
      if (collectEvidence) {
        const tools =
          payload.tools?.flatMap(
            tool =>
              tool.functionDeclarations?.map(declaration => declaration.name) || [tool.function?.name || tool.name]
          ) || [];
        try {
          options.onProviderRequest({
            provider: providerKey,
            model,
            streaming,
            temperature: payload.temperature ?? payload.generationConfig?.temperature ?? null,
            outputTokens,
            inputBytes,
            estimatedInputTokens,
            toolNames: tools.filter(Boolean),
            durationMs: Math.round(performance.now() - startedAt),
            outcome,
            ...(failure && { failure }),
          });
        } catch (error) {
          console.warn('Could not record provider request metadata:', error.message);
        }
      }
    }
  }

  requestHistoryStream(url, headers, providerKey, model, payload, options, parser) {
    const client = this.getStreamClient();
    return this.requestHistoryPayload(
      url,
      headers,
      providerKey,
      model,
      payload,
      options,
      true,
      async (response, signal) => {
        if (!response.ok || !client.isEventStream(response)) {
          await response.body?.cancel?.();
          return null;
        }
        return client[parser](response, {
          onToken: options.onToken,
          onReasoningToken: options.onReasoningToken,
          signal,
        });
      }
    );
  }

  async readProviderJson(response) {
    if (!response.ok) throw await this.createProviderHttpError(response);
    return response.json();
  }

  /**
   * Streaming fast path for every OpenAI-compatible provider.
   * @returns normalized response, or null to fall back to non-streaming.
   */
  async tryStreamChatCompletions(providerKey, provider, conversationHistory, options = {}, normalizeFn = null) {
    if (!this.shouldAttemptStream(options)) return null;

    const providerLabel = provider?.name || providerKey;
    try {
      const data = await this.requestHistoryStream(
        `${provider.baseUrl}/chat/completions`,
        this.buildChatCompletionsHeaders(providerKey, provider),
        providerKey,
        provider.model,
        this.buildOpenAICompatiblePayload(provider, conversationHistory, options, { stream: true }, providerKey),
        options,
        'streamOpenAICompatible'
      );
      if (data === null) return null;
      return normalizeFn ? normalizeFn.call(this, data) : this.normalizeOpenAICompatibleResponse(data, providerKey);
    } catch (error) {
      return this.handleStreamFailure(error, providerLabel, options);
    }
  }

  /** Streaming fast path for Anthropic Messages. */
  async tryStreamAnthropic(provider, conversationHistory, options = {}) {
    if (!this.shouldAttemptStream(options)) return null;

    const providerLabel = provider?.name || 'Anthropic';

    try {
      const data = await this.requestHistoryStream(
        `${provider.baseUrl}/v1/messages`,
        this.buildAnthropicHeaders(provider),
        'anthropic',
        provider.model,
        this.buildAnthropicPayload(provider, conversationHistory, options, { stream: true }),
        options,
        'streamAnthropic'
      );
      return data === null ? null : this.normalizeAnthropicResponse(data);
    } catch (error) {
      return this.handleStreamFailure(error, providerLabel, options);
    }
  }

  /** Streaming fast path for Gemini streamGenerateContent. */
  async tryStreamGoogle(provider, conversationHistory, options = {}) {
    if (!this.shouldAttemptStream(options)) return null;

    const providerLabel = provider?.name || 'Google';

    try {
      const apiUrl = `${provider.baseUrl}/v1beta/models/${provider.model}:streamGenerateContent?alt=sse`;

      const data = await this.requestHistoryStream(
        apiUrl,
        this.buildGoogleHeaders(provider),
        'google',
        provider.model,
        this.buildGooglePayload(provider, conversationHistory, options),
        options,
        'streamGoogle'
      );
      return data === null ? null : this.normalizeGoogleResponse(data);
    } catch (error) {
      return this.handleStreamFailure(error, providerLabel, options);
    }
  }

  /**
   * Anthropic Messages payload, shared by the streaming and plain requests so
   * the two cannot drift.
   */
  buildAnthropicPayload(provider, conversationHistory, options = {}, extra = {}) {
    const systemMessage = conversationHistory.find(msg => msg.role === 'system');
    const payload = {
      // A ChatBox override or custom entry can still carry a dotted id.
      model: LLMConfigManager.normalizeAnthropicModelId(provider.model),
      max_tokens: this.getMaxTokens(provider, options),
      temperature: this.getRequestTemperature(options),
      messages: this.toAnthropicMessages(conversationHistory, options),
      ...extra,
    };
    if (systemMessage) payload.system = systemMessage.content;
    const anthropicTools = this.buildAnthropicTools(options);
    if (anthropicTools.length > 0) {
      payload.tools = anthropicTools;
      payload.tool_choice = { type: options.toolChoice || 'auto' };
    }
    // Thinking level, and no temperature on the models that reject it.
    this.getReasoningProfiles()?.applyToAnthropicPayload(payload, options.reasoningEffort);
    return payload;
  }

  /** Gemini generateContent payload, shared by the streaming and plain requests. */
  buildGooglePayload(provider, conversationHistory, options = {}) {
    const systemMessage = conversationHistory.find(msg => msg.role === 'system');
    const payload = {
      contents: this.toGoogleContents(conversationHistory, { ...options, model: provider.model }),
      generationConfig: {
        maxOutputTokens: this.getMaxTokens(provider, options),
        temperature: this.getRequestTemperature(options),
      },
    };
    // systemInstruction carries the system prompt and tool guidance; Gemini has
    // no system role in contents.
    if (systemMessage?.content) {
      payload.systemInstruction = { parts: [{ text: systemMessage.content }] };
    }
    const functionDeclarations = this.buildGoogleFunctionDeclarations(options);
    if (functionDeclarations.length > 0) {
      payload.tools = [{ functionDeclarations }];
      payload.toolConfig = { functionCallingConfig: { mode: 'AUTO' } };
    }
    this.getReasoningProfiles()?.applyToGooglePayload(payload, provider.model, options.reasoningEffort);
    return payload;
  }

  /**
   * Error carrying everything the caller needs to decide what to do: the status
   * for retry classification, and the provider's own body, which is where the
   * actionable reason lives ("context_length_exceeded", an invalid tool schema).
   * Dropping the body left users with a bare "HTTP 400".
   */
  async createProviderHttpError(response) {
    const errorText = await response.text().catch(() => '');
    const error = new Error(`HTTP ${response.status}: ${response.statusText}${errorText ? ` - ${errorText}` : ''}`);
    error.status = response.status;
    error.isRetryable = this.isRetryableError(response.status);
    return error;
  }

  /**
   * One request path for every OpenAI-compatible provider.
   * @param {string} providerKey key into OPENAI_COMPATIBLE_PROVIDERS
   * @param {object} provider resolved provider config (baseUrl, apiKey, model)
   * @param {Array<object>} conversationHistory canonical transcript
   * @param {object} options request options (signal, tools, fallback flags, ...)
   */
  async sendOpenAICompatibleMessageWithHistory(providerKey, provider, conversationHistory, options = {}) {
    return this.withReasoningReplayFallback('openai-compatible', conversationHistory, options, requestOptions =>
      this.sendOpenAICompatibleRequest(providerKey, provider, conversationHistory, requestOptions)
    );
  }

  async sendOpenAICompatibleRequest(providerKey, provider, conversationHistory, options = {}) {
    const spec = OPENAI_COMPATIBLE_PROVIDERS[providerKey] || {};
    const label = spec.label || providerKey;
    const normalize = spec.normalize ? this[spec.normalize] : null;

    const streamed = await this.tryStreamChatCompletions(
      providerKey,
      provider,
      conversationHistory,
      options,
      normalize
    );
    if (streamed !== null) return streamed;

    console.log(`Sending to ${label} - Request Payload:`, {
      model: provider.model,
      messages: conversationHistory,
      max_tokens: this.getMaxTokens(provider, options),
      temperature: this.getRequestTemperature(options),
      nativeTools: this.getNativeFunctionTools(options).length,
    });

    const requestWithModel = (model, fallbackModel) =>
      this.requestHistoryPayload(
        `${provider.baseUrl}/chat/completions`,
        this.buildChatCompletionsHeaders(providerKey, provider),
        providerKey,
        model,
        this.buildOpenAICompatiblePayload(
          { ...provider, model },
          conversationHistory,
          options,
          spec.payloadExtra || {},
          providerKey
        ),
        options,
        false,
        async response => {
          if (!response.ok && fallbackModel && spec.fallbackModelStatuses.includes(response.status)) {
            await response.body?.cancel?.();
            return { retryWithFallback: true };
          }
          return { data: await this.readProviderJson(response) };
        }
      );

    return await this.makeRequestWithRetry(
      async () => {
        const fallbackModel =
          !options.disableFallback && spec.fallbackModelStatuses
            ? this.getOpenRouterFallbackModel(provider.model)
            : null;
        let result = await requestWithModel(provider.model, fallbackModel !== provider.model ? fallbackModel : null);
        if (result.retryWithFallback) {
          console.warn(`${label} model unavailable (${provider.model}). Falling back to ${fallbackModel}.`);
          this.showNotification(
            `${label} model not available (${provider.model}). Retrying with ${fallbackModel}...`,
            'error'
          );
          result = await requestWithModel(fallbackModel, null);
        }
        return result.data;
      },
      label,
      async data =>
        normalize ? normalize.call(this, data) : this.normalizeOpenAICompatibleResponse(data, providerKey),
      3,
      options
    );
  }

  async sendOpenAIMessage(provider, message, context, memoryContext = null) {
    const messages = this.buildMessages(message, context, 'openai', memoryContext);
    console.log('Sending to OpenAI - Request Payload:', {
      model: provider.model,
      messages: messages,
      max_tokens: this.getMaxTokens(provider),
      temperature: this.getTemperature(),
    });

    const response = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: provider.model,
        messages: messages,
        max_tokens: this.getMaxTokens(provider),
        temperature: this.getTemperature(),
      }),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const data = await response.json();
    return this.normalizeOpenAICompatibleResponse(data, 'openai');
  }

  async sendOpenAIMessageWithHistory(provider, conversationHistory, context, memoryContext = null, options = {}) {
    return await this.sendOpenAICompatibleMessageWithHistory('openai', provider, conversationHistory, options);
  }

  async sendAnthropicMessage(provider, message, context, memoryContext = null) {
    const messages = this.buildMessages(message, context, 'anthropic', memoryContext);
    console.log('Sending to Anthropic - Request Payload:', {
      model: provider.model,
      max_tokens: this.getMaxTokens(provider),
      temperature: this.getTemperature(),
      messages: messages,
    });

    const response = await fetch(`${provider.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: {
        'x-api-key': provider.apiKey,
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: provider.model,
        max_tokens: this.getMaxTokens(provider),
        temperature: this.getTemperature(),
        messages: messages,
      }),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const data = await response.json();
    return this.normalizeAnthropicResponse(data);
  }

  async sendAnthropicMessageWithHistory(provider, conversationHistory, context, memoryContext = null, options = {}) {
    return this.withReasoningReplayFallback('anthropic', conversationHistory, options, requestOptions =>
      this.sendAnthropicRequest(provider, conversationHistory, requestOptions)
    );
  }

  async sendAnthropicRequest(provider, conversationHistory, options = {}) {
    const streamed = await this.tryStreamAnthropic(provider, conversationHistory, options);
    if (streamed !== null) return streamed;

    const payload = this.buildAnthropicPayload(provider, conversationHistory, options);
    console.log('Sending to Anthropic - Request Payload:', payload);

    // Same envelope and retry policy as the OpenAI-compatible family: a bare
    // "HTTP 400" hid the provider's own reason, and a 429 failed the whole turn
    // where every other provider would have backed off and retried.
    return await this.makeRequestWithRetry(
      () =>
        this.requestHistoryPayload(
          `${provider.baseUrl}/v1/messages`,
          this.buildAnthropicHeaders(provider),
          'anthropic',
          provider.model,
          payload,
          options,
          false,
          response => this.readProviderJson(response)
        ),
      'Anthropic',
      async data => this.normalizeAnthropicResponse(data),
      3,
      options
    );
  }

  async sendGoogleMessage(provider, message, context, memoryContext = null) {
    const systemMessage = this.buildSystemMessage(context, message, memoryContext);

    // Use systemInstruction for system prompts (proper Gemini API approach)
    const payload = {
      contents: [
        {
          role: 'user',
          parts: [{ text: message }],
        },
      ],
      generationConfig: {
        maxOutputTokens: this.getMaxTokens(provider),
        temperature: this.getTemperature(),
      },
    };

    // Add systemInstruction for proper system prompt handling
    if (systemMessage) {
      payload.systemInstruction = {
        parts: [{ text: systemMessage }],
      };
      console.log('Google API (simple): Including systemInstruction with', systemMessage.length, 'chars');
    }

    console.log('Sending to Google - Request Payload:', payload);

    const apiUrl = `${provider.baseUrl}/v1beta/models/${provider.model}:generateContent?key=${provider.apiKey}`;

    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorBody = await response.text();
      console.error('Google API Error:', response.status, errorBody);
      throw new Error(`HTTP ${response.status}: ${response.statusText} - ${errorBody}`);
    }

    const data = await response.json();
    return this.normalizeGoogleResponse(data);
  }

  async sendGoogleMessageWithHistory(provider, conversationHistory, context, memoryContext = null, options = {}) {
    return this.withReasoningReplayFallback('google', conversationHistory, options, requestOptions =>
      this.sendGoogleRequest(provider, conversationHistory, requestOptions)
    );
  }

  async sendGoogleRequest(provider, conversationHistory, options = {}) {
    const streamed = await this.tryStreamGoogle(provider, conversationHistory, options);
    if (streamed !== null) return streamed;

    const payload = this.buildGooglePayload(provider, conversationHistory, options);
    if (!payload.systemInstruction) {
      console.warn(
        'Google API: No system message found in conversation history - tools and system prompt will be missing!'
      );
    }
    console.log('Sending to Google - Request Payload:', payload);

    // The key rides in a header, not the query string: a URL with credentials in
    // it ends up in logs, proxies, and error reports.
    const apiUrl = `${provider.baseUrl}/v1beta/models/${provider.model}:generateContent`;

    return await this.makeRequestWithRetry(
      () =>
        this.requestHistoryPayload(
          apiUrl,
          this.buildGoogleHeaders(provider),
          'google',
          provider.model,
          payload,
          options,
          false,
          response => this.readProviderJson(response)
        ),
      'Google',
      async data => this.normalizeGoogleResponse(data),
      3,
      options
    );
  }

  async sendDeepSeekMessage(provider, message, context, memoryContext = null) {
    const messages = this.buildMessages(message, context, 'openai', memoryContext);
    console.log('Sending to DeepSeek - Request Payload:', {
      model: provider.model,
      messages: messages,
      max_tokens: this.getMaxTokens(provider),
      temperature: this.getTemperature(),
    });

    const response = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: provider.model,
        messages: messages,
        max_tokens: this.getMaxTokens(provider),
        temperature: this.getTemperature(),
      }),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const data = await response.json();
    return this.normalizeOpenAICompatibleResponse(data, 'deepseek');
  }

  async sendDeepSeekMessageWithHistory(provider, conversationHistory, context, memoryContext = null, options = {}) {
    return await this.sendOpenAICompatibleMessageWithHistory('deepseek', provider, conversationHistory, options);
  }

  async sendSiliconFlowMessage(provider, message, context, memoryContext = null) {
    const messages = this.buildMessages(message, context, 'openai', memoryContext);
    console.log('Sending to SiliconFlow - Request Payload:', {
      model: provider.model,
      messages: messages,
      max_tokens: this.getMaxTokens(provider),
      temperature: this.getTemperature(),
    });

    const response = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: provider.model,
        messages: messages,
        max_tokens: this.getMaxTokens(provider),
        temperature: this.getTemperature(),
      }),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const data = await response.json();
    return this.normalizeOpenAICompatibleResponse(data, 'siliconflow');
  }

  /**
   * Check if an HTTP status code indicates a retryable error
   */
  /**
   * Per-request wall-clock budget. A provider that accepts the connection and
   * then never answers used to block the round loop forever: there was no
   * timeout anywhere in the non-streaming paths.
   * @returns {number} milliseconds, or 0 to disable
   */
  getRequestTimeoutMs() {
    const configured = this.configManager?.get('llm.requestTimeoutMs', DEFAULT_LLM_REQUEST_TIMEOUT_MS);
    const parsed = Number(configured);
    if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_LLM_REQUEST_TIMEOUT_MS;
    return parsed;
  }

  /**
   * Build the signal a single provider request runs under: the caller's abort
   * signal (the stop button) combined with the request timeout.
   *
   * AbortSignal.any() would cover the first half, but the result has to report
   * *why* it aborted so a timeout is not misreported as a user cancellation.
   * @param {{signal?: AbortSignal}} options
   */
  createRequestGuard(options = {}) {
    const controller = new AbortController();
    const cleanups = [];
    let timedOut = false;

    const external = options?.signal;
    if (external) {
      if (external.aborted) {
        controller.abort(external.reason);
      } else {
        const onAbort = () => controller.abort(external.reason);
        external.addEventListener('abort', onAbort, { once: true });
        cleanups.push(() => external.removeEventListener('abort', onAbort));
      }
    }

    const timeoutMs = this.getRequestTimeoutMs();
    if (timeoutMs > 0 && !controller.signal.aborted) {
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort(new Error(`LLM request timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      cleanups.push(() => clearTimeout(timer));
    }

    return {
      signal: controller.signal,
      get timedOut() {
        return timedOut;
      },
      timeoutMs,
      dispose() {
        for (const cleanup of cleanups) cleanup();
      },
    };
  }

  /**
   * Keep the guard alive through response consumption, including SSE and error bodies.
   * @param {string} url
   * @param {RequestInit} init
   * @param {{signal?: AbortSignal}} options request options from the caller
   */
  async fetchWithGuards(url, init = {}, options = {}, consumeResponse = response => response) {
    const guard = this.createRequestGuard(options);
    try {
      const response = await fetch(url, { ...init, signal: guard.signal });
      const result = await consumeResponse(response, guard.signal);
      guard.signal.throwIfAborted();
      return result;
    } catch (error) {
      // A timeout aborts the same way a user cancellation does. Re-label it so
      // the caller does not report "aborted by user" for a dead connection.
      if (guard.timedOut) {
        const timeoutError = new Error(`LLM request timed out after ${guard.timeoutMs}ms`);
        timeoutError.name = 'TimeoutError';
        timeoutError.isTimeout = true;
        throw timeoutError;
      }
      throw error;
    } finally {
      guard.dispose();
    }
  }

  isProviderTransportError(error) {
    if (error?.name === 'NetworkError') return true;
    if (error?.name !== 'TypeError') return false;
    return /^(?:failed to fetch|fetch failed|load failed|networkerror when attempting to fetch resource|network request failed|terminated)\.?$/i.test(
      error.message
    );
  }

  isRetryableError(status) {
    const retryableStatuses = [
      429, // Too Many Requests
      500, // Internal Server Error
      502, // Bad Gateway
      503, // Service Unavailable
      504, // Gateway Timeout
      520, // Unknown Error (Cloudflare)
      521, // Web Server Is Down (Cloudflare)
      522, // Connection Timed Out (Cloudflare)
      523, // Origin Is Unreachable (Cloudflare)
      524, // A Timeout Occurred (Cloudflare)
    ];
    return retryableStatuses.includes(status);
  }

  /**
   * Calculate exponential backoff delay with jitter
   */
  calculateRetryDelay(attempt, baseDelay = 1000, maxDelay = 30000) {
    const exponentialDelay = Math.min(baseDelay * Math.pow(2, attempt - 1), maxDelay);
    // Add jitter to prevent thundering herd
    const jitter = Math.random() * 0.3 * exponentialDelay;
    return Math.floor(exponentialDelay + jitter);
  }

  /**
   * Show user notification for retry status
   */
  showRetryNotification(providerName, attempt, maxAttempts, delay) {
    if (this.app && this.app.showNotification) {
      const message = `${providerName} service temporarily unavailable. Retrying in ${Math.ceil(delay / 1000)}s (attempt ${attempt}/${maxAttempts})...`;
      this.app.showNotification(message, 'warning', 3000);
    } else {
      console.warn(`🔄 [${providerName}] Retrying in ${delay}ms (attempt ${attempt}/${maxAttempts})`);
    }
  }

  waitForProviderRetry(delay, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      const cancel = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', cancel);
        resolve();
      }, delay);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  }

  /**
   * Retry transient HTTP failures and allow one retry for a dropped connection.
   */
  async makeRequestWithRetry(requestFunction, providerName, responseProcessor, maxAttempts = 3, options = {}) {
    let lastError;
    let transportRetried = false;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await requestFunction();
        return await responseProcessor(response);
      } catch (error) {
        lastError = error;

        // A cancelled or timed-out request is never retried: the user already
        // asked for it to stop, or the provider exceeded its request deadline.
        if (
          error?.name === 'AbortError' ||
          error?.isTimeout ||
          options?.signal?.aborted ||
          options.retryTransient === false
        ) {
          throw error;
        }

        const isTransportFailure = this.isProviderTransportError(error);
        if ((error.isRetryable || (isTransportFailure && !transportRetried)) && attempt < maxAttempts) {
          if (isTransportFailure) transportRetried = true;
          const delay = this.calculateRetryDelay(attempt);

          console.warn(
            `🔄 [${providerName}] ${isTransportFailure ? 'Network error' : `HTTP ${error.status} error`} on attempt ${attempt}. Retrying in ${delay}ms...`
          );
          this.showRetryNotification(providerName, attempt + 1, maxAttempts, delay);

          await this.waitForProviderRetry(delay, options.signal);
        } else {
          // No more retries or non-retryable error
          if (error.isRetryable) {
            console.error(
              `❌ [${providerName}] All ${maxAttempts} attempts failed. Service may be experiencing issues.`
            );
            if (this.app && this.app.showNotification) {
              this.app.showNotification(
                `${providerName} service is currently unavailable. Please try again later or switch to a different LLM provider.`,
                'error',
                5000
              );
            }
          }
          break;
        }
      }
    }

    throw lastError;
  }

  async sendSiliconFlowMessageWithHistory(provider, conversationHistory, context, memoryContext = null, options = {}) {
    return await this.sendOpenAICompatibleMessageWithHistory('siliconflow', provider, conversationHistory, options);
  }

  getMaxTokens(provider, options = {}) {
    if (Number.isInteger(options.maxOutputTokensOverride) && options.maxOutputTokensOverride > 0) {
      return options.maxOutputTokensOverride;
    }
    // 1. Try chatboxSettings override first
    const chatboxSettings = this.configManager ? this.configManager.get('chatboxSettings') : null;
    let maxTokens = 4000;
    if (chatboxSettings && chatboxSettings.chatboxLLMMaxTokens) {
      maxTokens = parseInt(chatboxSettings.chatboxLLMMaxTokens, 10);
    } else if (provider && provider.maxTokens) {
      // 2. Try provider config
      maxTokens = parseInt(provider.maxTokens, 10);
    }
    // 3. Local reasoning models (Qwen3-style <think> blocks) consume a large
    // share of the budget before the visible answer or tool call is emitted.
    // Floor the local endpoint at 8192 so thinking + tool call + summary fit;
    // cloud providers keep their configured values.
    if (this.isLocalOllamaEndpoint(provider)) {
      maxTokens = Number.isFinite(maxTokens) ? Math.max(maxTokens, 8192) : 8192;
    }
    return Number.isFinite(maxTokens) ? maxTokens : 4000;
  }

  /** True when the provider points at the local Ollama OpenAI-compatible API. */
  isLocalOllamaEndpoint(provider) {
    return /localhost:11434|127\.0\.0\.1:11434/i.test(String(provider?.baseUrl || ''));
  }

  /**
   * Sampling temperature for a request.
   *
   * The default is tuned for the path that actually runs: nearly every request
   * from this app carries native tool schemas, and the model's job is selecting
   * a tool and extracting arguments that must match a JSON Schema exactly. 0.7
   * is a prose-writing default and measurably costs accuracy there. A
   * production-parity benchmark run uses this value too; only an
   * oracle-assisted run pins 0. Users who want more variety set
   * `chatboxSettings.chatboxLLMTemperature`.
   */
  getTemperature() {
    const chatboxSettings = this.configManager ? this.configManager.get('chatboxSettings') : null;
    if (chatboxSettings && chatboxSettings.chatboxLLMTemperature !== undefined) {
      return parseFloat(chatboxSettings.chatboxLLMTemperature);
    }
    return DEFAULT_LLM_TEMPERATURE;
  }

  async sendOpenRouterMessage(provider, message, context, memoryContext = null) {
    const messages = this.buildMessages(message, context, 'openai', memoryContext);
    console.log('Sending to OpenRouter - Request Payload:', {
      model: provider.model,
      messages: messages,
      max_tokens: this.getMaxTokens(provider),
      temperature: this.getTemperature(),
    });

    const doRequest = async modelToUse => {
      const resp = await fetch(`${provider.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${provider.apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': window.location.origin,
          'X-Title': 'GenomeExplorer',
        },
        body: JSON.stringify({
          model: modelToUse,
          messages: messages,
          max_tokens: this.getMaxTokens(provider),
          temperature: this.getTemperature(),
        }),
      });
      return resp;
    };

    let response = await doRequest(provider.model);

    if (!response.ok) {
      const status = response.status;
      const errorText = await response.text().catch(() => '');
      // Handle unavailable/forbidden model with single-attempt fallback
      if (status === 403 || status === 404) {
        const fallbackModel = this.getOpenRouterFallbackModel(provider.model);
        if (fallbackModel && fallbackModel !== provider.model) {
          console.warn(`OpenRouter model unavailable (${provider.model}). Falling back to ${fallbackModel}.`);
          this.showNotification(
            `OpenRouter model not available (${provider.model}). Retrying with ${fallbackModel}...`,
            'error'
          );
          response = await doRequest(fallbackModel);
          if (!response.ok) {
            const fbText = await response.text().catch(() => '');
            throw new Error(`HTTP ${status}: ${response.statusText} - ${errorText || fbText}`);
          }
          const fbData = await response.json();
          return this.normalizeOpenAICompatibleResponse(fbData, 'openrouter');
        }
      }
      throw new Error(`HTTP ${status}: ${response.statusText}${errorText ? ' - ' + errorText : ''}`);
    }

    const data = await response.json();
    return this.normalizeOpenAICompatibleResponse(data, 'openrouter');
  }

  async sendOpenRouterMessageWithHistory(provider, conversationHistory, context, memoryContext = null, options = {}) {
    return await this.sendOpenAICompatibleMessageWithHistory('openrouter', provider, conversationHistory, options);
  }

  getOpenRouterFallbackModel(originalModel) {
    if (!originalModel) return null;
    const model = String(originalModel).toLowerCase();

    // OpenAI GPT-5 series fallbacks
    if (model.startsWith('openai/')) {
      if (model.includes('gpt-5.5-pro')) return 'openai/gpt-5.5';
      if (model.includes('gpt-5.5') && !model.includes('pro') && !model.includes('instant')) {
        return 'openai/gpt-5.4-thinking';
      }
      if (model.includes('gpt-5.4-thinking')) return 'openai/gpt-5.5-instant';
      if (model.includes('gpt-5.5-instant')) return 'openai/gpt-5.5'; // fallback cycle/safeguard
      // legacy support
      if (model.includes('gpt-4o') || model.includes('gpt-4')) return 'openai/gpt-5.5';
    }

    // Google Gemini series fallbacks
    if (model.startsWith('google/')) {
      if (model.includes('gemini-3.5-flash')) return 'google/gemini-3.1-pro';
      if (model.includes('gemini-3.1-pro')) return 'google/gemini-3.1-flash-lite';
      if (model.includes('gemini-3.1-flash-lite')) return 'google/gemini-3.5-flash';
      // legacy support
      if (model.includes('gemini-2.5') || model.includes('gemini-2.0') || model.includes('gemini-1.5')) {
        return 'google/gemini-3.5-flash';
      }
    }

    // Anthropic fallbacks
    if (model.startsWith('anthropic/')) {
      if (model.includes('claude-opus-4.7')) return 'anthropic/claude-sonnet-4.6';
      if (model.includes('claude-sonnet-4.6')) return 'anthropic/claude-haiku-4.5';
      if (model.includes('claude-haiku-4.5')) return 'anthropic/claude-sonnet-4.6';
      // legacy support
      if (model.includes('claude-3-5') || model.includes('claude-3')) return 'anthropic/claude-sonnet-4.6';
    }

    // GLM fallbacks (different for different providers)
    if (model.startsWith('z-ai/')) {
      // OpenRouter GLM models
      if (model.includes('glm-4.6')) return 'z-ai/glm-4.5';
      if (model.includes('glm-4.5') && !model.includes('air')) return 'z-ai/glm-4.5-air:free';
      if (model.includes('glm-4.5-air')) return 'openai/gpt-5.5-instant';
    }

    if (model.startsWith('zai-org/')) {
      // SiliconFlow GLM models
      if (model.includes('glm-5')) return 'zai-org/GLM-4.7';
      if (model.includes('glm-4.7')) return 'zai-org/GLM-4.6';
      if (model.includes('glm-4.6') && !model.includes('v')) return 'zai-org/GLM-4.5';
      if (model.includes('glm-4.5') && !model.includes('air')) return 'zai-org/GLM-4.5-Air';
      if (model.includes('glm-4.5-air')) return 'Qwen/Qwen3.5-8B';
    }

    return null;
  }

  async sendMinimaxMessage(provider, message, context, memoryContext = null) {
    const messages = this.buildMessages(message, context, 'openai', memoryContext);
    console.log('Sending to MiniMax (Global) - Request Payload:', {
      model: provider.model,
      messages: messages,
      max_tokens: this.getMaxTokens(provider),
      temperature: this.getTemperature(),
    });

    const response = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: provider.model,
        messages: messages,
        max_tokens: this.getMaxTokens(provider),
        temperature: this.getTemperature(),
      }),
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => '');
      throw new Error(`HTTP ${response.status}: ${response.statusText}${errorBody ? ` - ${errorBody}` : ''}`);
    }

    const data = await response.json();
    return this.normalizeOpenAICompatibleResponse(data, 'minimax');
  }

  async sendMinimaxMessageWithHistory(provider, conversationHistory, context, memoryContext = null, options = {}) {
    return await this.sendOpenAICompatibleMessageWithHistory('minimax', provider, conversationHistory, options);
  }

  async sendMinimax_cnMessage(provider, message, context, memoryContext = null) {
    const messages = this.buildMessages(message, context, 'openai', memoryContext);
    console.log('Sending to MiniMax CN - Request Payload:', {
      model: provider.model,
      messages: messages,
      max_tokens: this.getMaxTokens(provider),
      temperature: this.getTemperature(),
    });

    const response = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: provider.model,
        messages: messages,
        max_tokens: this.getMaxTokens(provider),
        temperature: this.getTemperature(),
      }),
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => '');
      throw new Error(`HTTP ${response.status}: ${response.statusText}${errorBody ? ` - ${errorBody}` : ''}`);
    }

    const data = await response.json();
    return this.normalizeOpenAICompatibleResponse(data, 'minimax_cn');
  }

  async sendMinimax_cnMessageWithHistory(provider, conversationHistory, context, memoryContext = null, options = {}) {
    return await this.sendOpenAICompatibleMessageWithHistory('minimax_cn', provider, conversationHistory, options);
  }

  async sendZhongkeyuMessage(provider, message, context, memoryContext = null) {
    const messages = this.buildMessages(message, context, 'openai', memoryContext);
    console.log('Sending to Zhongkeyu - Request Payload:', {
      model: provider.model,
      messages: messages,
      max_tokens: this.getMaxTokens(provider),
      temperature: this.getTemperature(),
    });

    const response = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: provider.model,
        messages: messages,
        max_tokens: this.getMaxTokens(provider),
        temperature: this.getTemperature(),
      }),
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => '');
      throw new Error(`HTTP ${response.status}: ${response.statusText}${errorBody ? ` - ${errorBody}` : ''}`);
    }

    const data = await response.json();
    return this.normalizeOpenAICompatibleResponse(data, 'zhongkeyu');
  }

  async sendZhongkeyuMessageWithHistory(provider, conversationHistory, context, memoryContext = null, options = {}) {
    return await this.sendOpenAICompatibleMessageWithHistory('zhongkeyu', provider, conversationHistory, options);
  }

  async sendLocalMessage(provider, message, context, memoryContext = null) {
    const rawMessages = this.buildMessages(message, context, 'openai', memoryContext);

    // Modify "system" role to "SystemInstruction" to support model providers that don't allow "system"
    const messages = rawMessages.map(msg => ({
      ...msg,
      role: msg.role === 'system' ? 'Instruction' : msg.role,
    }));

    const apiUrl = `${provider.baseUrl}/chat/completions`;
    const payload = {
      model: provider.model,
      messages: messages,
      max_tokens: this.getMaxTokens(provider),
      temperature: this.getTemperature(),
      stream: false, // Assuming stream is false for now based on previous setup
    };
    console.log(`Sending local LLM request to: ${apiUrl} with model: ${provider.model}`);
    console.log('Sending to Local LLM - Request Payload:', payload);

    const requestStartedAt = Date.now();
    console.log(`[LLM][local] non-streaming request start at ${new Date().toISOString()}`);
    let response;
    try {
      response = await fetch(apiUrl, {
        method: 'POST',
        headers: provider.apiKey
          ? {
              Authorization: `Bearer ${provider.apiKey}`,
              'Content-Type': 'application/json',
            }
          : {
              'Content-Type': 'application/json',
            },
        body: JSON.stringify(payload),
      });
    } catch (fetchError) {
      console.error(
        `[LLM][local] non-streaming fetch failed after ${Date.now() - requestStartedAt}ms:`,
        fetchError?.message || fetchError
      );
      throw fetchError;
    }
    console.log(
      `[LLM][local] non-streaming response status=${response.status} after ${Date.now() - requestStartedAt}ms`
    );

    if (!response.ok) {
      const errorBody = await response.text(); // Get error body as text
      console.error(`Local LLM API Error (${response.status}): ${errorBody}`);
      throw new Error(`HTTP ${response.status}: ${response.statusText} - ${errorBody}`);
    }

    const data = await response.json();
    // Log the full raw response from the local LLM
    console.log('Full raw response from Local LLM:', data);

    return this.normalizeLocalResponse(data);
  }

  async sendLocalMessageWithHistory(provider, conversationHistory, context, memoryContext = null, options = {}) {
    return await this.sendOpenAICompatibleMessageWithHistory('local', provider, conversationHistory, options);
  }

  buildMessages(userMessage, context, providerType = 'openai', memoryContext = null) {
    const messages = [];

    // System message with context
    const systemMessage = this.buildSystemMessage(context, userMessage, memoryContext);

    if (providerType === 'anthropic') {
      // Anthropic doesn't use system messages in the same way
      messages.push({
        role: 'user',
        content: systemMessage + '\n\nUser: ' + userMessage,
      });
    } else {
      messages.push({
        role: 'system',
        content: systemMessage,
      });
      messages.push({
        role: 'user',
        content: userMessage,
      });
    }

    return messages;
  }

  buildGooglePrompt(userMessage, context, memoryContext = null) {
    const systemMessage = this.buildSystemMessage(context, userMessage, memoryContext);
    return `${systemMessage}

User: ${userMessage}

Assistant:`;
  }

  buildSystemMessage(context, userQuery = '', memoryContext = null) {
    let systemMessage = `You are an AI assistant for a CodeXomics application. You help users analyze genomic data, navigate sequences, search for genes, and understand biological features.

You have access to tools that can:
- Navigate to specific genomic positions (use tool: 'navigate_to_position', parameters: {chromosome: string, start: number, end: number})
- Zoom in/out the current view (use tool: 'zoom_in' or 'zoom_out', parameters: {factor?: number}) - Default factor is 2x, maximum 10x
- Search for genes and features BY NAME/DESCRIPTION (use tool: 'search_features', parameters: {query: string, caseSensitive: boolean}) - Use this when users want to find genes by name, product description, or any text-based search like "DNA polymerase", "ribosomal", "lacZ", etc. This will display results in the search panel.
- Find features near a specific genomic position (use tool: 'get_nearby_features', parameters: {position: number, distance: number, featureTypes?: array}) - Use this only when users want to find what's near a specific coordinate/position, not for name-based searches.
- Get current browser state (use tool: 'get_current_state') - This will provide general information including counts of annotations and user-defined features.
- Retrieve DNA sequences (use tool: 'get_sequence', parameters: {chromosome: string, start: number, end: number})
- Toggle track visibility (use tool: 'toggle_track', parameters: {trackName: string, visible: boolean})
- Create annotations (use tool: 'create_annotation', parameters: {type: string, name: string, chromosome: string, start: number, end: number, strand: number, description?: string})
- Export data (use tool: 'export_data', parameters: {format: string, chromosome?: string, start?: number, end?: number})

CRITICAL FUNCTION SELECTION RULES:
- For ANY text-based search (gene names, products, descriptions): ALWAYS use 'search_features'
  Examples: "find DNA polymerase", "search for lacZ", "show ribosomal genes" → use search_features
- For position-based searches: ONLY use 'get_nearby_features' 
  Examples: "what's near position 12345", "features around coordinate 50000" → use get_nearby_features

CRITICAL: When a user's request requires one of these actions, you MUST respond with ONLY a JSON object in this exact format:

{"tool_name": "tool_name_here", "parameters": {"param1": "value1", "param2": "value2"}}

Do NOT include any explanation, markdown formatting, or code blocks. Return ONLY the raw JSON object.

Examples:
- For navigation: {"tool_name": "navigate_to_position", "parameters": {"chromosome": "chr1", "start": 1000, "end": 2000}}
- For zoom in: {"tool_name": "zoom_in", "parameters": {"factor": 2}} or {"tool_name": "zoom_in", "parameters": {"factor": 1.5}}
- For zoom out: {"tool_name": "zoom_out", "parameters": {"factor": 3}} or {"tool_name": "zoom_out", "parameters": {}}
- For gene/text search: {"tool_name": "search_features", "parameters": {"query": "DNA polymerase", "caseSensitive": false}}
- For position search: {"tool_name": "get_nearby_features", "parameters": {"position": 12345, "distance": 5000}}

If the user is asking a general question that doesn't require a tool, respond normally with conversational text.`;

    // Add memory context if available
    if (memoryContext) {
      systemMessage += `\n\n[Memory Context]\n${memoryContext}`;
    }

    if (context && context.genomeBrowser && context.genomeBrowser.currentState) {
      // Debug: Log the actual context structure
      console.log('Context structure for system message:', context);
      console.log('Current state:', context.genomeBrowser.currentState);

      // Only append a summary of the context, not the whole thing if it's still too large.
      // For now, the main change is that the LLM knows annotationsCount is a count.
      // We can be more sophisticated here later if needed.
      const currentState = context.genomeBrowser.currentState;
      systemMessage += `

Current context summary:
- Chromosome: ${currentState.currentChromosome || 'N/A'}
- Position: ${currentState.currentPosition ? `${currentState.currentPosition.start}-${currentState.currentPosition.end}` : 'N/A'}
- Annotations Loaded: ${currentState.annotationsCount || 0}
- User Features: ${currentState.userDefinedFeaturesCount || 0}`;
    } else if (context) {
      // Fallback for a differently structured context, though less likely now
      console.log('Context provided but not in expected structure:', context);
      systemMessage += `\n\n(Partial context provided)`;
    }

    return systemMessage;
  }

  previewSystemPrompt(memoryContext = null) {
    const systemPromptField = document.getElementById('systemPrompt');
    if (!systemPromptField) return;

    const userPrompt = systemPromptField.value.trim();
    let previewPrompt;

    if (userPrompt) {
      // Process the user-defined prompt with sample variables
      previewPrompt = this.processSystemPromptVariables(userPrompt, {
        currentChromosome: 'chr1',
        currentPosition: { start: 1000, end: 5000 },
        annotationsCount: 125,
        userDefinedFeaturesCount: 8,
      });
    } else {
      // Show the default system prompt with sample context
      const sampleContext = {
        genomeBrowser: {
          currentState: {
            currentChromosome: 'chr1',
            currentPosition: { start: 1000, end: 5000 },
            annotationsCount: 125,
            userDefinedFeaturesCount: 8,
          },
        },
      };
      previewPrompt = this.buildSystemMessage(sampleContext, '', memoryContext);
    }

    // Create modal to show preview
    this.showSystemPromptPreview(previewPrompt, userPrompt ? 'Custom' : 'Default');
  }

  processSystemPromptVariables(systemPrompt, context = {}) {
    let processedPrompt = systemPrompt;

    // Replace variables with context values
    const variables = {
      '{{CURRENT_CHROMOSOME}}': context.currentChromosome || 'N/A',
      '{{CURRENT_POSITION}}': context.currentPosition
        ? `${context.currentPosition.start}-${context.currentPosition.end}`
        : 'N/A',
      '{{ANNOTATIONS_COUNT}}': context.annotationsCount || 0,
      '{{USER_FEATURES_COUNT}}': context.userDefinedFeaturesCount || 0,
    };

    for (const [variable, value] of Object.entries(variables)) {
      processedPrompt = processedPrompt.replace(new RegExp(variable, 'g'), value);
    }

    return processedPrompt;
  }

  showSystemPromptPreview(prompt, type) {
    // Remove any existing modal first
    const existingModal = document.getElementById('systemPromptPreviewModal');
    if (existingModal) {
      existingModal.remove();
    }

    // Create modal HTML
    const modalHtml = `
            <div class="modal" id="systemPromptPreviewModal" style="z-index: 10001;">
                <div class="modal-content" style="max-width: 800px; max-height: 80vh;">
                    <div class="modal-header">
                        <h3>${type} System Prompt Preview</h3>
                        <button class="modal-close" type="button">&times;</button>
                    </div>
                    <div class="modal-body" style="overflow-y: auto;">
                        <div style="background: #f8fafc; border: 1px solid #e5e7eb; border-radius: 6px; padding: 15px; font-family: 'Monaco', 'Menlo', 'Ubuntu Mono', monospace; font-size: 13px; line-height: 1.4; white-space: pre-wrap; color: #374151;">${prompt}</div>
                    </div>
                    <div class="modal-footer">
                        <button class="btn modal-close" type="button" data-i18n-copy>Close</button>
                    </div>
                </div>
            </div>
        `;

    // Add to DOM
    document.body.insertAdjacentHTML('beforeend', modalHtml);

    // Get the modal element
    const modal = document.getElementById('systemPromptPreviewModal');

    // Function to close the modal
    const closeModal = () => {
      if (modal && modal.parentNode) {
        modal.remove();
      }
    };

    // Add event listeners
    const closeButtons = modal.querySelectorAll('.modal-close');
    closeButtons.forEach(btn => {
      btn.addEventListener('click', closeModal);
    });

    // Close only on close button click, not background
    modal.addEventListener('click', e => {
      if (e.target.classList.contains('modal-close')) {
        closeModal();
      }
    });

    // Close on Escape key
    const handleEscape = e => {
      if (e.key === 'Escape') {
        closeModal();
        document.removeEventListener('keydown', handleEscape);
      }
    };
    document.addEventListener('keydown', handleEscape);

    // Show the modal
    setTimeout(() => {
      modal.classList.add('show');
    }, 10);
  }

  showNotification(message, type = 'info') {
    // Create notification element
    const notification = document.createElement('div');
    notification.className = `notification notification-${type}`;
    notification.setAttribute('role', type === 'error' ? 'alert' : 'status');
    notification.innerHTML = `
            <div class="notification-content">
                <i class="fas fa-${type === 'success' ? 'check-circle' : type === 'error' ? 'exclamation-circle' : 'info-circle'}"></i>
                <span></span>
            </div>
        `;

    notification.querySelector('span').textContent = message;

    // Add to page
    document.body.appendChild(notification);

    // Animate in
    setTimeout(() => notification.classList.add('show'), 100);

    // Remove after 3 seconds
    setTimeout(() => {
      notification.classList.remove('show');
      setTimeout(() => document.body.removeChild(notification), 300);
    }, 3000);
  }

  getConfiguration() {
    return {
      providers: this.providers,
      modelTypes: this.modelTypes,
    };
  }

  isConfigured() {
    // Check if at least one provider is enabled
    return Object.values(this.providers).some(provider => provider.enabled);
  }

  /**
   * Get the provider for a specific model type with improved logic
   * @param {string} modelType - The type of model (reasoning, task, code, etc.)
   * @returns {string|null} - The provider key or null if not configured
   */
  getProviderForModelType(modelType) {
    // For general tasks, reasoning, and code, use the main model configuration
    if (modelType === 'task' || modelType === 'reasoning' || modelType === 'code') {
      const mainConfig = this.modelTypes.main;

      // Check if main model is configured and not set to 'auto'
      if (mainConfig && mainConfig.provider !== 'auto') {
        const providerKey = mainConfig.provider;
        if (this.providers[providerKey] && this.providers[providerKey].enabled) {
          return providerKey;
        } else {
          console.warn(`Configured provider '${providerKey}' for main model is not enabled`);
        }
      }
    } else {
      // For specialized model types, check their specific configuration
      const modelTypeConfig = this.modelTypes[modelType];

      // Check if model type is configured and not set to 'auto'
      if (modelTypeConfig && modelTypeConfig.provider !== 'auto') {
        const providerKey = modelTypeConfig.provider;
        if (this.providers[providerKey] && this.providers[providerKey].enabled) {
          return providerKey;
        } else {
          console.warn(`Configured provider '${providerKey}' for model type '${modelType}' is not enabled`);
        }
      }
    }

    // Use intelligent recommendation based on model type
    const recommendedProvider = this.getRecommendedProvider(modelType);
    if (recommendedProvider) {
      return recommendedProvider;
    }

    // Final fallback to first available enabled provider
    for (const [key, provider] of Object.entries(this.providers)) {
      if (provider.enabled) {
        return key;
      }
    }

    return null;
  }

  /**
   * Get the model for a specific model type
   * @param {string} modelType - The type of model (reasoning, task, code, etc.)
   * @returns {string|null} - The model name or null if not configured
   */
  getModelForModelType(modelType) {
    const providerKey = this.getProviderForModelType(modelType);
    if (!providerKey) return null;

    // For general tasks, reasoning, and code, use the main model configuration
    if (modelType === 'task' || modelType === 'reasoning' || modelType === 'code') {
      const mainConfig = this.modelTypes.main;
      if (
        mainConfig &&
        mainConfig.model !== 'auto' &&
        (mainConfig.provider === 'auto' || mainConfig.provider === providerKey)
      ) {
        return mainConfig.model;
      }
    } else {
      // For specialized model types, check their specific configuration
      const modelTypeConfig = this.modelTypes[modelType];
      if (
        modelTypeConfig &&
        modelTypeConfig.model !== 'auto' &&
        (modelTypeConfig.provider === 'auto' || modelTypeConfig.provider === providerKey)
      ) {
        return modelTypeConfig.model;
      }
    }

    // Fallback to provider's default model
    return this.providers[providerKey].model;
  }

  /**
   * Resolve a request-scoped provider configuration for a model type.
   * The returned object may contain a selected model override, while the
   * persisted provider configuration remains unchanged.
   */
  getProviderConfigForModelType(modelType) {
    const providerKey = this.getProviderForModelType(modelType);
    if (!providerKey) return null;

    const provider = this.providers[providerKey];
    const model = this.getModelForModelType(modelType);
    if (!provider || !model || model === provider.model) return provider;

    return { ...provider, model };
  }

  /**
   * Resolve provider and model overrides for a single request. A provider-only
   * override uses that provider's saved default model; a model override always
   * wins. Invalid explicit providers fail clearly instead of silently routing
   * the conversation somewhere else.
   */
  getRequestModelSelection(defaultModelType = 'task', options = {}) {
    const modelType = options.modelType && options.modelType !== 'auto' ? options.modelType : defaultModelType;
    const providerOverride =
      options.providerOverride && options.providerOverride !== 'auto' ? options.providerOverride : null;

    if (providerOverride) {
      const provider = this.providers[providerOverride];
      if (!provider || !provider.enabled) {
        throw new Error(`Provider ${providerOverride} is not configured or enabled`);
      }

      const model = options.modelOverride && options.modelOverride !== 'auto' ? options.modelOverride : provider.model;
      return { providerKey: providerOverride, model };
    }

    const providerKey = this.getProviderForModelType(modelType);
    const model =
      options.modelOverride && options.modelOverride !== 'auto'
        ? options.modelOverride
        : this.getModelForModelType(modelType);
    return { providerKey, model };
  }

  // ==========================================
  // Custom Endpoint - Saved Models Management
  // ==========================================

  /**
   * Get all saved configurations for the Custom Endpoint provider
   * Returns an object keyed by user-defined name, each value contains:
   * { baseUrl, model, apiKey, streamingSupport, savedAt }
   */
  getLocalSavedConfigs() {
    if (this.localSavedConfigs) return this.localSavedConfigs;
    try {
      const data = localStorage.getItem('localCustomConfigs');
      return data ? JSON.parse(data) : {};
    } catch (e) {
      console.error('Error loading local saved configs:', e);
      return {};
    }
  }

  persistLocalSavedConfigs(configs) {
    this.localSavedConfigs = configs;
  }

  /**
   * Refresh the saved configurations dropdown and the optgroup in the model select
   */
  refreshLocalSavedConfigs() {
    const configs = this.getLocalSavedConfigs();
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
  collectLocalConfig() {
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
  applyLocalConfig(config) {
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
  async saveLocalConfig() {
    const config = this.collectLocalConfig();

    if (!config.model) {
      this.showNotification('Please select or enter a model name before saving', 'warning');
      return;
    }

    const name = config.name;
    if (!name) {
      this.showNotification('Please enter a configuration name before saving', 'warning');
      return;
    }

    const configs = this.getLocalSavedConfigs();

    // Check for overwrite
    if (configs[name]) {
      if (!confirm(`Configuration "${name}" already exists. Overwrite?`)) {
        return;
      }
    }

    config.savedAt = new Date().toISOString();
    configs[name] = config;
    this.persistLocalSavedConfigs(configs);
    this.refreshLocalSavedConfigs();

    // Select the newly saved config in the list
    const listSelect = document.getElementById('localSavedConfigsList');
    if (listSelect) listSelect.value = name;

    // Also update the active local provider so this.providers.local
    // stays in sync with what the user just saved to the named config.
    this.providers.local.model = config.model;
    this.providers.local.baseUrl = config.baseUrl || this.providers.local.baseUrl;
    this.providers.local.apiKey = config.apiKey ?? this.providers.local.apiKey;
    this.providers.local.streamingSupport = config.streamingSupport ?? this.providers.local.streamingSupport;
    this.syncDisabledModelsFromForm('local');
    this.providers.local.enabled = this.resolveProviderEnabled('local', this.providers.local);

    // Persist active provider and saved configs to ConfigManager
    const result = await this.persistProviderConfiguration();
    this.notifyConfigurationSave(result, `Configuration "${name}" saved`);
  }

  /**
   * Clear the Custom Endpoint form for creating a new configuration
   */
  newLocalConfig() {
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

    this.showNotification('Form cleared — enter a name and configure your new endpoint', 'info');
  }

  /**
   * Load a selected configuration from the dropdown and apply it
   */
  loadLocalConfig() {
    const listSelect = document.getElementById('localSavedConfigsList');
    if (!listSelect || !listSelect.value) {
      this.showNotification('Please select a configuration to load', 'warning');
      return;
    }

    const configName = listSelect.value;
    const configs = this.getLocalSavedConfigs();
    const config = configs[configName];

    if (!config) {
      this.showNotification(`Configuration "${configName}" not found`, 'error');
      return;
    }

    // Ensure the name field is present (backward compatibility for old data)
    if (!config.name) {
      config.name = configName;
    }

    this.applyLocalConfig(config);
    this.showNotification(`Configuration "${configName}" loaded`, 'success');
  }

  /**
   * Delete a selected configuration from the saved list
   */
  async deleteLocalConfig() {
    const listSelect = document.getElementById('localSavedConfigsList');
    if (!listSelect || !listSelect.value) {
      this.showNotification('Please select a configuration to delete', 'warning');
      return;
    }

    const configName = listSelect.value;
    if (!confirm(`Delete configuration "${configName}"?`)) {
      return;
    }

    const configs = this.getLocalSavedConfigs();
    delete configs[configName];
    this.persistLocalSavedConfigs(configs);
    this.refreshLocalSavedConfigs();

    // Sync deletion to ConfigManager
    const result = await this.persistProviderConfiguration();
    this.notifyConfigurationSave(result, `Configuration "${configName}" deleted`);
  }

  /**
   * Tell the ChatBox model controls that providers or the default model changed,
   * so they rebuild without waiting for the user to open them.
   */
  notifyConfigurationChanged() {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
    try {
      window.dispatchEvent(new CustomEvent('llmConfigurationChanged'));
    } catch (error) {
      console.warn('Could not announce the LLM configuration change:', error.message);
    }
  }

  async persistProviderConfiguration() {
    try {
      const result = await this.writeProviderConfiguration();
      this.notifyConfigurationChanged();
      return result;
    } catch (error) {
      console.error('Error persisting provider configuration:', error);
      return { success: false, credentialsPersisted: false };
    }
  }

  async writeProviderConfiguration() {
    const localCustomConfigs = this.getLocalSavedConfigs();
    if (this.configManager) {
      await this.configManager.set('llm.providers', this.providers);
      await this.configManager.set('llm.modelTypes', this.modelTypes);
      await this.configManager.set('llm.localCustomConfigs', localCustomConfigs);
      const result = await this.configManager.saveConfig();
      if (result?.credentialsPersisted && result.configPath) {
        window.configurationCredentials.clearMigratedFallbackConfiguration(
          localStorage,
          'localCustomConfigs',
          localCustomConfigs
        );
      }
      return result;
    }

    const providers = this.saveBrowserProviderConfiguration();
    const saved = window.configurationCredentials.saveFallbackConfiguration(
      localStorage,
      'localCustomConfigs',
      localCustomConfigs
    );
    return { success: true, credentialsPersisted: providers.credentialsPersisted && saved.credentialsPersisted };
  }
}

if (typeof window !== 'undefined') {
  window.LLMConfigManager = LLMConfigManager;
}

if (typeof globalThis !== 'undefined') {
  globalThis.LLMConfigManager = LLMConfigManager;
}

// Export for Node/test environments; in the renderer this class is loaded as a script-tag global.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = LLMConfigManager;
}
