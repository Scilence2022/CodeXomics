class ProviderConnectionTests {
  static async testConnection(manager) {
    const activeTab = document.querySelector('#llmConfigModal .tab-button.active').dataset.provider;
    const testBtn = document.getElementById('testConnectionBtn');

    // The Default Model tab is not a provider — cannot test connection there
    if (activeTab === 'models') {
      manager.showNotification('Please switch to a provider tab to test the connection.', 'warning');
      return;
    }

    // Update button state
    testBtn.classList.add('testing');
    testBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Testing...';

    try {
      // Get current form values based on provider
      const provider = { ...manager.providers[activeTab] };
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
      const result = await manager.makeTestRequest(activeTab, provider);

      if (result.success) {
        testBtn.classList.remove('testing');
        testBtn.classList.add('success');
        testBtn.innerHTML = '<i class="fas fa-check"></i> Connected!';
        manager.showNotification('Connection successful!', 'success');
      } else {
        throw new Error(result.error);
      }
    } catch (error) {
      testBtn.classList.remove('testing');
      testBtn.classList.add('error');
      testBtn.innerHTML = '<i class="fas fa-times"></i> Failed';
      manager.showNotification(`Connection failed: ${error.message}`, 'error');
    }

    // Reset button after 3 seconds
    setTimeout(() => {
      testBtn.classList.remove('testing', 'success', 'error');
      testBtn.innerHTML = '<i class="fas fa-plug"></i> Test Connection';
    }, 3000);
  }
  static async makeTestRequest(manager, providerType, config) {
    try {
      switch (providerType) {
        case 'openai':
          return await manager.testOpenAI(config);
        case 'google':
          return await manager.testGoogle(config);
        case 'deepseek':
          return await manager.testDeepSeek(config);
        case 'siliconflow':
          return await manager.testSiliconFlow(config);
        case 'openrouter':
          return await manager.testOpenRouter(config);
        case 'minimax':
          return await manager.testMinimax(config);
        case 'minimax_cn':
          return await manager.testMinimax_cn(config);
        case 'zhongkeyu':
          return await manager.testZhongkeyu(config);
        case 'moonshot':
          return await manager.testMoonshot(config);
        case 'glm':
          return await manager.testGlm(config);
        case 'qwen':
          return await manager.testQwen(config);
        case 'xai':
          return await manager.testXai(config);
        case 'mistral':
          return await manager.testMistral(config);
        case 'groq':
          return await manager.testGroq(config);
        case 'together':
          return await manager.testTogether(config);
        case 'doubao':
          return await manager.testDoubao(config);
        case 'fireworks':
          return await manager.testFireworks(config);
        case 'perplexity':
          return await manager.testPerplexity(config);
        case 'nvidia':
          return await manager.testNvidia(config);
        case 'local':
          return await manager.testLocal(config);
        default:
          throw new Error('Unknown provider type');
      }
    } catch (error) {
      return { success: false, error: error.message };
    }
  }
  static async testOpenAI(config) {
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
  static async testGoogle(config) {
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
  static async testDeepSeek(config) {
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
  static async testSiliconFlow(config) {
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
  static async testOpenRouter(config) {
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
  static async testMinimax(config) {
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
  static async testMinimax_cn(config) {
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
  static async testZhongkeyu(config) {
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
  static async testOpenAICompatible(config, defaultBaseUrl) {
    const baseUrl = (config.baseUrl || defaultBaseUrl).replace(/\/+$/, '');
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
  static async testMoonshot(config) {
    return this.testOpenAICompatible(config, 'https://api.moonshot.cn/v1');
  }
  static async testGlm(config) {
    return this.testOpenAICompatible(config, 'https://open.bigmodel.cn/api/paas/v4');
  }
  static async testQwen(config) {
    return this.testOpenAICompatible(config, 'https://dashscope.aliyuncs.com/compatible-mode/v1');
  }
  static async testXai(config) {
    return this.testOpenAICompatible(config, 'https://api.x.ai/v1');
  }
  static async testMistral(config) {
    return this.testOpenAICompatible(config, 'https://api.mistral.ai/v1');
  }
  static async testGroq(config) {
    return this.testOpenAICompatible(config, 'https://api.groq.com/openai/v1');
  }
  static async testTogether(config) {
    return this.testOpenAICompatible(config, 'https://api.together.xyz/v1');
  }
  static async testDoubao(config) {
    return this.testOpenAICompatible(config, 'https://ark.cn-beijing.volces.com/api/v3');
  }
  static async testFireworks(config) {
    return this.testOpenAICompatible(config, 'https://api.fireworks.ai/inference/v1');
  }
  static async testPerplexity(config) {
    return this.testOpenAICompatible(config, 'https://api.perplexity.ai');
  }
  static async testNvidia(config) {
    return this.testOpenAICompatible(config, 'https://integrate.api.nvidia.com/v1');
  }
  static async testLocal(config) {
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
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ProviderConnectionTests;
} else {
  window.ProviderConnectionTests = ProviderConnectionTests;
}
