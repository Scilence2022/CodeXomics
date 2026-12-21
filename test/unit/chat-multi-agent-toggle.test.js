import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ChatManager from '../../src/renderer/modules/ChatManager.js';

describe('ChatManager multi-agent toggle button restoration', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <button
        id="multiAgentToggleBtn"
        class="btn btn-sm chat-btn multi-agent-toggle"
        title="Enable Multi-Agent System"
        data-enabled="false"
        aria-pressed="false"
      ></button>
    `;
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  function createChatStub(configValues = {}) {
    const chat = Object.create(ChatManager.prototype);
    chat.agentSystemEnabled = false;
    chat.agentSystemSettings = {
      enabled: false,
      autoOptimize: true,
      showAgentInfo: true,
      memoryEnabled: true,
      cacheEnabled: true,
    };
    chat.configManager = {
      waitForInit: vi.fn().mockResolvedValue(undefined),
      get: vi.fn((key, fallback) => (key in configValues ? configValues[key] : fallback)),
      set: vi.fn(),
    };
    chat.initializeLegacyMultiAgentSystem = vi.fn().mockResolvedValue(undefined);
    return chat;
  }

  it('activates the title bar toggle button after async startup loads enabled settings', async () => {
    const chat = createChatStub({
      agentSystemSettings: { enabled: true },
      multiAgentSettings: { multiAgentSystemEnabled: true, multiAgentShowInfo: true },
    });

    // Simulate constructor running updateMultiAgentToggleButton() before async init resolves
    chat.updateMultiAgentToggleButton();
    const button = document.getElementById('multiAgentToggleBtn');
    expect(button.classList.contains('active')).toBe(false);
    expect(button.getAttribute('data-enabled')).toBe('false');

    await chat.initializeMultiAgentSystem();

    expect(chat.agentSystemEnabled).toBe(true);
    expect(button.classList.contains('active')).toBe(true);
    expect(button.classList.contains('enabled')).toBe(true);
    expect(button.getAttribute('data-enabled')).toBe('true');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.title).toBe('Disable Multi-Agent System');
  });

  it('reconciles the button in updateSettingsFromManager even when agentSystemEnabled already matches', () => {
    const chat = createChatStub();
    chat.agentSystemEnabled = true;
    chat.agentSystemSettings.enabled = true;
    chat.chatBoxSettingsManager = {
      getSetting: vi.fn((key, fallback) => (key === 'agentSystemEnabled' ? true : fallback)),
    };

    const button = document.getElementById('multiAgentToggleBtn');
    expect(button.classList.contains('active')).toBe(false);

    chat.updateSettingsFromManager();

    expect(button.classList.contains('active')).toBe(true);
    expect(button.classList.contains('enabled')).toBe(true);
    expect(button.getAttribute('data-enabled')).toBe('true');
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });
});
