import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ChatManager from '../../src/renderer/modules/ChatManager.js';
import WelcomeExamplesManager from '../../src/renderer/modules/WelcomeExamplesManager.js';

function createChatHarness({ allHistory = [], currentHistory = [], dismissed = false } = {}) {
  const settings = new Map([
    ['ui.chatCurrentMessageOnly', true],
    ['ui.chatWelcomeDismissed', dismissed],
  ]);

  const chat = Object.create(ChatManager.prototype);
  chat.recentSessionTools = [];
  chat.runtimeReceipt = null;
  chat.runtimeReceiptLedgers = new WeakMap();
  chat.conversationState = { contextModeEnabled: true };
  chat.chatSettingsReady = Promise.resolve();
  chat.welcomeExamplesManager = {
    getAll: () => WelcomeExamplesManager.DEFAULT_EXAMPLES,
  };
  chat.configManager = {
    waitForInit: vi.fn(async () => {}),
    get: vi.fn((key, fallback) => (settings.has(key) ? settings.get(key) : fallback)),
    setAndSaveImmediate: vi.fn(async (key, value) => {
      settings.set(key, value);
    }),
    getChatHistory: vi.fn(() => allHistory),
    addChatMessage: vi.fn(),
  };
  chat.getTranscriptService = vi.fn(() => ({
    currentSessionMessages: () => currentHistory,
  }));
  chat.formatMessage = vi.fn(msg => String(msg));
  chat.clearPendingAttachments = vi.fn();
  chat.showNotification = vi.fn();
  chat.notifyRuntimeReceipt = vi.fn();
  chat.exitHistoryBrowsing = vi.fn();

  document.body.innerHTML = `<div id="chatMessages">${chat.buildWelcomeMessageHTML()}</div><textarea id="chatInput"></textarea>`;
  return { chat, settings };
}

describe('ChatBox welcome message lifecycle', () => {
  beforeEach(() => {
    vi.stubGlobal('WelcomeExamplesManager', WelcomeExamplesManager);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('does not show the welcome message when starting a new chat', () => {
    const { chat } = createChatHarness();
    expect(document.querySelector('#chatMessages .welcome-message')).not.toBeNull();

    chat.startNewChat();

    expect(document.querySelector('#chatMessages .welcome-message')).toBeNull();
    expect(document.getElementById('chatMessages').children).toHaveLength(0);
    expect(chat.configManager.addChatMessage).toHaveBeenCalledWith('--- CONVERSATION_SEPARATOR ---', 'system');
  });

  it('hides the welcome message as soon as a chat message is displayed', () => {
    const { chat } = createChatHarness();
    expect(document.querySelector('#chatMessages .welcome-message')).not.toBeNull();

    chat.displayChatMessage('Hello genome!', 'user', null, 'msg-1');

    expect(document.querySelector('#chatMessages .welcome-message')).toBeNull();
    expect(document.querySelectorAll('#chatMessages .user-message')).toHaveLength(1);
  });

  it('hides the welcome message when restoring chat history', () => {
    const { chat } = createChatHarness();
    expect(document.querySelector('#chatMessages .welcome-message')).not.toBeNull();

    chat.displayChatHistory([
      { id: 'u1', sender: 'user', message: 'Find lysC', timestamp: '2026-01-01T00:00:00.000Z' },
      { id: 'a1', sender: 'assistant', message: 'Found lysC', timestamp: '2026-01-01T00:00:01.000Z' },
    ]);

    expect(document.querySelector('#chatMessages .welcome-message')).toBeNull();
    expect(document.querySelectorAll('#chatMessages .message')).toHaveLength(2);
  });

  it('keeps welcome on initial empty startup only for first-time users without prior history', async () => {
    const firstTime = createChatHarness({ allHistory: [], currentHistory: [], dismissed: false });
    await firstTime.chat.loadChatHistory();
    expect(document.querySelector('#chatMessages .welcome-message')).not.toBeNull();

    const returning = createChatHarness({
      allHistory: [
        { id: 'u1', sender: 'user', message: 'Old prompt' },
        { id: 'sep', sender: 'system', message: '--- CONVERSATION_SEPARATOR ---' },
      ],
      currentHistory: [],
      dismissed: false,
    });
    await returning.chat.loadChatHistory();
    expect(document.querySelector('#chatMessages .welcome-message')).toBeNull();

    const dismissed = createChatHarness({ allHistory: [], currentHistory: [], dismissed: true });
    await dismissed.chat.loadChatHistory();
    expect(document.querySelector('#chatMessages .welcome-message')).toBeNull();
  });

  it('allows showing and hiding the welcome guide on demand without losing messages', () => {
    const { chat } = createChatHarness();
    chat.displayChatMessage('Existing question', 'user', null, 'msg-1');
    expect(document.querySelector('#chatMessages .welcome-message')).toBeNull();

    chat.showWelcomeMessage({ scroll: true });
    expect(document.querySelector('#chatMessages .welcome-message')).not.toBeNull();
    expect(document.querySelectorAll('#welcomeCardsGrid .welcome-card').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('#chatMessages > .user-message')).toHaveLength(1);

    chat.hideWelcomeMessage();
    expect(document.querySelector('#chatMessages .welcome-message')).toBeNull();
    expect(document.querySelectorAll('#chatMessages > .user-message')).toHaveLength(1);
  });
});
