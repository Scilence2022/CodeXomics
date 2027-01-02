'use strict';

const LLMConfigManager = require('../renderer/modules/LLMConfigManager');
const { buildAiProtocolExtractionMessages } = require('../shared/protocol-pdf-parser');

// Use a fresh read-only snapshot per click. Provider credentials never cross
// into the Protocol Manager document, even when the ChatBox selection changes.
async function extractWithChatBoxModel(config, { text, draft, fileName }) {
  const chatboxSettings = { ...config.main?.chatboxSettings, ...config.chatboxSettings };
  const settings = {
    llm: { localCustomConfigs: {}, ...config.main?.llm, ...config.llm },
    chatboxSettings,
  };
  const llm = new LLMConfigManager(null, {
    get(key, fallback) {
      return key.split('.').reduce((value, part) => value?.[part], settings) ?? fallback;
    },
  });
  await llm.waitForInitialization();
  if (!llm.isConfigured()) return { configured: false };

  const messages = buildAiProtocolExtractionMessages(text, draft, fileName);
  const reply = await llm.sendMessageWithHistory(messages, null, null, {
    modelType: chatboxSettings.chatboxModelType,
    providerOverride: chatboxSettings.chatboxLLMProvider,
    modelOverride: chatboxSettings.chatboxLLMModel,
    reasoningEffort: chatboxSettings.chatboxReasoningEffort || 'default',
    disableFallback: true,
    nativeFunctionCalling: false,
    constrainedToolOutput: false,
    disableStreaming: true,
    temperatureOverride: 0.1,
    maxOutputTokensOverride: 3000,
  });
  return { configured: true, text: llm.extractProviderText(typeof reply === 'string' ? reply : reply?.content) };
}

module.exports = { extractWithChatBoxModel };
