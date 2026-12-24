/* eslint-disable no-new-func */
import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const read = rel => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

function loadChatModelSelector() {
  new Function(read('src/renderer/modules/ChatModelSelector.js'))();
  return window.ChatModelSelector;
}

function loadProviderTranscript() {
  const fn = new Function(`${read('src/renderer/modules/llm/ProviderTranscript.js')}\nreturn ProviderTranscript;`);
  return fn();
}

function loadConversationTranscriptService() {
  const fn = new Function(
    `${read('src/renderer/modules/chat/services/ConversationTranscriptService.js')}\nreturn ConversationTranscriptService;`
  );
  return fn();
}

describe('ChatBox composer layout & markup', () => {
  const chatManagerSrc = read('src/renderer/modules/ChatManager.js');
  const cssSrc = read('src/renderer/css/chatbox-enhancements.css');

  it('uses a two-row textarea and places + attach button inside bottom-left of input box', () => {
    expect(chatManagerSrc).toContain('id="chatInput"');
    expect(chatManagerSrc).toContain('rows="2"');
    expect(chatManagerSrc).toContain('id="chatAttachBtn"');
    expect(chatManagerSrc).toContain('id="chatFileInput"');
    expect(chatManagerSrc).toContain('id="chatAttachmentsBar"');
    expect(cssSrc).toContain('min-height: 40px;');
  });

  it('places Current message only at bottom-left and unified Model/Effort/Temp menu at bottom-right below the input box', () => {
    const wrapperIdx = chatManagerSrc.indexOf('<div class="chat-input-wrapper" id="chatInputWrapper">');
    const optionsIdx = chatManagerSrc.indexOf('<div class="chat-input-options">');
    const toggleIdx = chatManagerSrc.indexOf('<div class="context-mode-toggle">', optionsIdx);
    const modelMenuIdx = chatManagerSrc.indexOf('<div class="chat-model-menu" id="chatModelMenu">', optionsIdx);

    expect(wrapperIdx).toBeGreaterThan(-1);
    expect(optionsIdx).toBeGreaterThan(wrapperIdx);
    expect(toggleIdx).toBeGreaterThan(optionsIdx);
    expect(modelMenuIdx).toBeGreaterThan(toggleIdx);
  });

  it('styles disabled send button gray across themes', () => {
    expect(cssSrc).toContain('[data-ui-style] #llmChatPanel #sendChatBtn:disabled');
    expect(cssSrc).toContain('#llmChatPanel #sendChatBtn:disabled');
  });
});

describe('ChatModelSelector unified Model / Effort / Temperature popover', () => {
  let ChatModelSelector;
  let selector;

  function buildFixture({ reasoningProfile = { levels: ['off', 'low', 'medium', 'high'] } } = {}) {
    document.body.innerHTML = `
      <div id="llmChatPanel">
        <div class="chat-model-menu" id="chatModelMenu">
          <button type="button" id="chatModelMenuTrigger" aria-expanded="false">
            <span id="chatModelTriggerLabel">Loading…</span>
          </button>
          <div id="chatModelMenuPopover" hidden></div>
          <div hidden>
            <select id="chatModelSelect" disabled></select>
            <div id="chatReasoningPicker" hidden><select id="chatReasoningSelect"></select></div>
            <div id="chatTemperaturePicker" hidden><select id="chatTemperatureSelect"></select></div>
          </div>
        </div>
      </div>
    `;

    const settings = {
      chatboxLLMProvider: 'deepseek',
      chatboxLLMModel: 'deepseek-v4-flash',
      chatboxReasoningEffort: 'high',
      chatboxLLMTemperature: 0.3,
    };

    const chatBoxSettingsManager = {
      getSetting: (key, fallback) => (settings[key] !== undefined ? settings[key] : fallback),
      setSetting: vi.fn(async (key, val) => {
        settings[key] = val;
      }),
      updateSettings: vi.fn(async patch => {
        Object.assign(settings, patch);
      }),
    };

    const llmConfigManager = {
      providers: {
        deepseek: { name: 'Zhongkeyu-DeepSeek', enabled: true, model: 'deepseek-v4-flash' },
        anthropic: { name: 'Anthropic', enabled: true, model: 'claude-sonnet-4-6' },
      },
      waitForInitialization: async () => {},
      getRequestModelSelection: () => ({ providerKey: 'deepseek', model: 'deepseek-v4-flash' }),
      describeModel: (providerKey, modelId) => ({
        label: modelId === 'deepseek-v4-flash' ? 'DeepSeek V4 Flash' : 'Claude Sonnet 4.6',
        shortLabel: modelId === 'deepseek-v4-flash' ? 'DeepSeek V4 Flash' : 'Claude Sonnet 4.6',
      }),
      getModelContextWindow: (_providerKey, modelId) =>
        modelId === 'deepseek-v4-flash' ? { tokens: 1000000 } : { tokens: 200000 },
      getReasoningProfile: () => reasoningProfile,
      getModelCatalog: () => [
        {
          providerKey: 'deepseek',
          providerName: 'Zhongkeyu-DeepSeek',
          models: [
            { id: 'deepseek-v4-flash', label: 'DeepSeek V4 Flash', shortLabel: 'DeepSeek V4 Flash', source: 'builtin' },
          ],
        },
        {
          providerKey: 'anthropic',
          providerName: 'Anthropic',
          models: [
            { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', shortLabel: 'Claude Sonnet 4.6', source: 'builtin' },
          ],
        },
      ],
    };

    return { settings, chatBoxSettingsManager, llmConfigManager };
  }

  beforeEach(() => {
    ChatModelSelector = loadChatModelSelector();
  });

  afterEach(() => {
    selector?.destroy();
    selector = null;
    document.body.innerHTML = '';
  });

  it('opens the unified popover with Model list, Effort row, and Temperature row', async () => {
    const { chatBoxSettingsManager, llmConfigManager } = buildFixture();
    selector = new ChatModelSelector({ llmConfigManager, chatBoxSettingsManager });
    await selector.ready;

    const trigger = document.getElementById('chatModelMenuTrigger');
    const popover = document.getElementById('chatModelMenuPopover');
    const label = document.getElementById('chatModelTriggerLabel');

    expect(label.textContent).toContain('DeepSeek V4 Flash');
    expect(label.textContent).toContain('High');
    expect(popover.hidden).toBe(true);

    trigger.click();
    expect(popover.hidden).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    // Model items show subtitle with provider, model id, and context window
    const items = popover.querySelectorAll('.chat-model-menu-item');
    expect(items.length).toBe(3); // Auto + 2 models
    expect(popover.textContent).toContain('Zhongkeyu-DeepSeek · deepseek-v4-flash · 1M');
    expect(popover.textContent).toContain('Anthropic · claude-sonnet-4-6 · 200K');

    // Effort and Temperature rows are present below divider
    const effortRow = popover.querySelector('.chat-model-menu-row[data-section="effort"]');
    const tempRow = popover.querySelector('.chat-model-menu-row[data-section="temperature"]');
    expect(effortRow).not.toBeNull();
    expect(effortRow.textContent).toContain('High');
    expect(tempRow).not.toBeNull();
    expect(tempRow.textContent).toContain('0.3');
  });

  it('allows selecting Effort and Temperature inside the unified popover', async () => {
    const { settings, chatBoxSettingsManager, llmConfigManager } = buildFixture();
    selector = new ChatModelSelector({ llmConfigManager, chatBoxSettingsManager });
    await selector.ready;

    document.getElementById('chatModelMenuTrigger').click();
    const popover = document.getElementById('chatModelMenuPopover');

    // Expand Effort and pick "low"
    popover.querySelector('.chat-model-menu-row[data-section="effort"]').click();
    const lowBtn = popover.querySelector('.chat-model-menu-suboption[data-effort="low"]');
    expect(lowBtn).not.toBeNull();
    lowBtn.click();
    await Promise.resolve();
    expect(settings.chatboxReasoningEffort).toBe('low');

    // Expand Temperature and pick "0.7"
    popover.querySelector('.chat-model-menu-row[data-section="temperature"]').click();
    const tempBtn = popover.querySelector('.chat-model-menu-suboption[data-temperature="0.7"]');
    expect(tempBtn).not.toBeNull();
    tempBtn.click();
    await Promise.resolve();
    expect(settings.chatboxLLMTemperature).toBe(0.7);
    expect(document.getElementById('chatModelTriggerLabel').textContent).toContain('T=0.7');

    // Selecting a model closes the popover and persists selection
    popover.querySelector('.chat-model-menu-item[data-value="anthropic::claude-sonnet-4-6"]').click();
    await Promise.resolve();
    expect(settings.chatboxLLMProvider).toBe('anthropic');
    expect(settings.chatboxLLMModel).toBe('claude-sonnet-4-6');
    expect(popover.hidden).toBe(true);
  });

  it('shows Effort as Fixed and disabled when the model has no reasoning profile', async () => {
    const { chatBoxSettingsManager, llmConfigManager } = buildFixture({ reasoningProfile: null });
    selector = new ChatModelSelector({ llmConfigManager, chatBoxSettingsManager });
    await selector.ready;

    document.getElementById('chatModelMenuTrigger').click();
    const effortRow = document.querySelector('.chat-model-menu-row[data-section="effort"]');
    expect(effortRow.disabled).toBe(true);
    expect(effortRow.textContent).toContain('Fixed');
  });
});

describe('Composer send button state, attachments, and image paste', () => {
  // Extract the prototype methods we added to ChatManager by instantiating a minimal stub
  function createComposerHarness() {
    document.body.innerHTML = `
      <div id="llmChatPanel">
        <div id="chatInputWrapper">
          <div id="chatAttachmentsBar" hidden></div>
          <textarea id="chatInput" rows="2"></textarea>
          <button id="chatAttachBtn" type="button"></button>
          <input id="chatFileInput" type="file" hidden />
          <button id="sendChatBtn" disabled></button>
        </div>
      </div>
    `;

    // Pull just the composer methods from ChatManager source via a lightweight class harness
    const src = read('src/renderer/modules/ChatManager.js');
    const startIdx = src.indexOf('  isAttachmentProcessing() {');
    const endIdx = src.indexOf('  async sendMessage() {');
    const methodsSrc = src.slice(startIdx, endIdx);
    const HarnessClass = new Function(
      `return class ComposerHarness {
        constructor() {
          this.pendingAttachments = [];
          this._attachmentSeq = 0;
          this.conversationState = { isProcessing: false };
          this.chatPermissionSaving = false;
          this.notifications = [];
        }
        showNotification(msg, type) { this.notifications.push({ msg, type }); }
        ${methodsSrc}
      }`
    )();

    return new HarnessClass();
  }

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('disables send button when empty and while attachments are processing, and enables when ready', async () => {
    const harness = createComposerHarness();
    const input = document.getElementById('chatInput');
    const sendBtn = document.getElementById('sendChatBtn');

    // Empty input -> disabled
    harness.updateSendButtonState();
    expect(sendBtn.disabled).toBe(true);

    // Non-empty text -> enabled
    input.value = 'Hello genome';
    harness.updateSendButtonState();
    expect(sendBtn.disabled).toBe(false);

    // Attachment currently processing -> disabled even with text
    let resolveRead;
    harness.readFileAsDataURL = () =>
      new Promise(resolve => {
        resolveRead = resolve;
      });
    const fakeImage = new File(['abc'], 'gel.png', { type: 'image/png' });
    harness.handleComposerFiles([fakeImage]);

    expect(harness.isAttachmentProcessing()).toBe(true);
    expect(sendBtn.disabled).toBe(true);
    expect(document.getElementById('chatAttachmentsBar').hidden).toBe(false);

    // Clear text and resolve image -> enabled because ready attachment exists
    input.value = '';
    resolveRead('data:image/png;base64,YWJj');
    await new Promise(r => setTimeout(r, 0));

    expect(harness.isAttachmentProcessing()).toBe(false);
    expect(sendBtn.disabled).toBe(false);

    // Remove attachment with empty input -> disabled again
    harness.removePendingAttachment(harness.pendingAttachments[0].id);
    expect(sendBtn.disabled).toBe(true);
    expect(document.getElementById('chatAttachmentsBar').hidden).toBe(true);
  });

  it('handles pasted clipboard images and composes multimodal prompt payload', async () => {
    const harness = createComposerHarness();
    harness.readFileAsDataURL = async () => 'data:image/png;base64,AAAA';

    const fakeImg = new File(['data'], 'image.png', { type: 'image/png' });
    const preventDefault = vi.fn();
    harness.handleComposerPaste({
      preventDefault,
      clipboardData: {
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => fakeImg }],
        getData: () => '',
      },
    });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    await new Promise(r => setTimeout(r, 0));

    expect(harness.pendingAttachments.length).toBe(1);
    expect(harness.pendingAttachments[0].kind).toBe('image');
    expect(harness.pendingAttachments[0].status).toBe('ready');
    expect(harness.pendingAttachments[0].name).toMatch(/^pasted-image-.*\.png$/);

    const composed = harness.buildComposedPrompt('', harness.getReadyAttachments());
    expect(composed.imageAttachments).toHaveLength(1);
    expect(composed.imageAttachments[0].dataUrl).toBe('data:image/png;base64,AAAA');
    expect(composed.llmMessage).toContain('attached image');
  });

  it('parses attached PDF documents via preload IPC, resolves Electron webUtils path, and embeds extracted text', async () => {
    const harness = createComposerHarness();
    const parseChatAttachment = vi.fn(async payload => ({
      success: true,
      source: 'attachment',
      documentId: 'attachment-abc123',
      format: 'pdf',
      pageCount: 12,
      totalChars: 45000,
      returnedChars: 30000,
      truncated: true,
      note: 'Excerpt truncated (30000 of 45000 chars across 12 pages).',
      text: '[Page 1]\nEfficient trace reconstruction in DNA storage systems',
      receivedName: payload.fileName,
    }));
    const getPathForFile = vi.fn(() => '/Users/test/Downloads/Efficient_trace_reconstruction_in_DNA_storage_syst.pdf');
    window.electronAPI = { parseChatAttachment, getPathForFile };

    try {
      const fakePdf = new File(['%PDF-1.4 fake bytes'], 'Efficient_trace_reconstruction_in_DNA_storage_syst.pdf', {
        type: 'application/pdf',
      });
      harness.handleComposerFiles([fakePdf]);
      await vi.waitFor(() => {
        expect(harness.isAttachmentProcessing()).toBe(false);
      });

      expect(parseChatAttachment).toHaveBeenCalledTimes(1);
      expect(getPathForFile).toHaveBeenCalledTimes(1);

      const att = harness.pendingAttachments[0];
      expect(att.kind).toBe('document');
      expect(att.status).toBe('ready');
      expect(att.path).toBe('/Users/test/Downloads/Efficient_trace_reconstruction_in_DNA_storage_syst.pdf');
      expect(att.documentId).toBe('attachment-abc123');
      expect(att.pageCount).toBe(12);

      const composed = harness.buildComposedPrompt('总结这篇文献的主要内容', harness.getReadyAttachments());
      expect(composed.displayMessage).toBe('总结这篇文献的主要内容');
      expect(composed.llmMessage).toContain('总结这篇文献的主要内容');
      expect(composed.llmMessage).toContain('documentId="attachment-abc123"');
      expect(composed.llmMessage).toContain('pages="12"');
      expect(composed.llmMessage).toContain('Efficient trace reconstruction in DNA storage systems');
      expect(composed.llmMessage).toContain('read_document(documentId="attachment-abc123", ...)');
    } finally {
      delete window.electronAPI;
    }
  });

  it('allows automatic recovery retry for read_document failures in TurnRecovery', () => {
    const TurnRecovery = new Function(
      `${read('src/renderer/modules/chat/services/TurnRecovery.js')}\nreturn TurnRecovery;`
    )();
    const mockChat = { services: {} };
    expect(
      TurnRecovery.canAutomaticallyRetryToolFailures(mockChat, [
        { tool: 'read_document', error: 'No active document tab found and no filePath was provided.' },
      ])
    ).toBe(true);
  });
});

describe('Multimodal image support in ConversationTranscriptService and ProviderTranscript', () => {
  it('builds OpenAI multimodal user turn and translates to Anthropic and Gemini formats', () => {
    const ConversationTranscriptService = loadConversationTranscriptService();
    const ProviderTranscript = loadProviderTranscript();

    const transcriptService = new ConversationTranscriptService(null, { services: {}, activeTurnTarget: null });
    const dataUrl = 'data:image/png;base64,iVBORw0KGgo=';

    // Plain string when no attachments
    const textOnly = transcriptService.createTurnStartMessage('Hello');
    expect(textOnly.content).toBe('Hello');

    // Multimodal array when image attached
    const multimodal = transcriptService.createTurnStartMessage('Describe this gel', [
      { name: 'gel.png', mimeType: 'image/png', dataUrl },
    ]);
    expect(Array.isArray(multimodal.content)).toBe(true);
    expect(multimodal.content[0]).toEqual({ type: 'text', text: 'Describe this gel' });
    expect(multimodal.content[1]).toEqual({ type: 'image_url', image_url: { url: dataUrl } });

    // Token estimation counts image without blowing up on base64 length
    expect(transcriptService.estimateMessageTokens(multimodal)).toBeGreaterThan(1000);

    const mockManager = {
      getCurrentTurnStart: () => 0,
      getReasoningReplay: () => null,
      parseToolArguments: args => JSON.parse(args || '{}'),
      parseToolResponsePayload: content => ({ result: content }),
      applyGoogleThoughtSignatures: () => {},
    };

    // Anthropic translation
    const anthropicMessages = ProviderTranscript.toAnthropicMessages(mockManager, [multimodal]);
    expect(anthropicMessages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Describe this gel' },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
        ],
      },
    ]);

    // Gemini translation
    const googleContents = ProviderTranscript.toGoogleContents(mockManager, [multimodal]);
    expect(googleContents).toEqual([
      {
        role: 'user',
        parts: [
          { text: 'Describe this gel' },
          { inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } },
        ],
      },
    ]);
  });
});
