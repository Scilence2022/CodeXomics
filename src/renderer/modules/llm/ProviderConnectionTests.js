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
    testBtn.disabled = true;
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
        manager.showNotification(
          ['openai', 'local'].includes(activeTab) ? 'Model verified in catalog.' : 'Model reply verified.',
          'success'
        );
      } else {
        throw new Error(result.error);
      }
    } catch (error) {
      testBtn.classList.remove('testing');
      testBtn.classList.add('error');
      testBtn.innerHTML = '<i class="fas fa-times"></i> Failed';
      manager.showNotification(`Connection failed: ${error.message}`, 'error');
    }

    testBtn.disabled = false;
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
  static async verify(manager, key, config) {
    const provider = { ...config, baseUrl: (config.baseUrl || manager.providers[key].baseUrl).replace(/\/+$/, '') };
    const google = key === 'google';
    const list = key === 'local' || key === 'openai';
    const url =
      provider.baseUrl +
      (list
        ? '/models'
        : google
          ? '/v1beta/models/' + encodeURIComponent(config.model) + ':generateContent'
          : '/chat/completions');
    const init = {
      headers: google ? manager.buildGoogleHeaders(provider) : manager.buildChatCompletionsHeaders(key, provider),
    };
    if (!list) {
      init.method = 'POST';
      init.body = JSON.stringify(
        google
          ? { contents: [{ role: 'user', parts: [{ text: 'test' }] }], generationConfig: { maxOutputTokens: 1 } }
          : { model: config.model, messages: [{ role: 'user', content: 'test' }], max_tokens: 1 }
      );
    }
    return manager.fetchWithGuards(
      url,
      init,
      { timeoutMs: manager.modelRefreshTimeoutMs, signal: config.signal },
      async response => {
        if (!response.ok) throw Error('HTTP ' + response.status);
        const data = await response.json().catch(() => null);
        if (list) {
          const ids = Array.isArray(data?.data) ? data.data.map(item => item?.id).filter(Boolean) : [];
          if (!ids.length) throw Error('Service reachable, but no valid model list was returned.');
          if (!ids.includes(config.model)) throw Error('Selected model not found in the service catalog.');
        } else {
          const reply = google ? data?.candidates?.[0] : data?.choices?.[0];
          const valid = google
            ? reply?.content?.parts?.some?.(part => part?.text || part?.functionCall?.name)
            : reply?.message?.content || reply?.message?.tool_calls?.some?.(call => call?.function?.name);
          if (
            !valid &&
            !(google
              ? ['STOP', 'MAX_TOKENS'].includes(reply?.finishReason)
              : ['stop', 'length'].includes(reply?.finish_reason))
          ) {
            throw Error('Service reachable, but no valid model reply was returned.');
          }
        }
        return { success: true };
      }
    );
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ProviderConnectionTests;
} else {
  window.ProviderConnectionTests = ProviderConnectionTests;
}
