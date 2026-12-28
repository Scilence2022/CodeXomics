import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

const ChatManager = require('../../src/renderer/modules/ChatManager');
const ConfigManager = runInNewContext(
  `${readFileSync(join(process.cwd(), 'src/renderer/modules/ConfigManager.js'), 'utf8')}\nConfigManager`,
  { window, localStorage, Blob, console, Date, Math, Object, Array, queueMicrotask }
);
const ConversationTranscriptService = require('../../src/renderer/modules/chat/services/ConversationTranscriptService');
const MessageHistoryNavigation = require('../../src/renderer/modules/chat/services/MessageHistoryNavigation');
const { normalizeMessages, deriveTitle } = require('../../src/main/workspace-chat-session-store');

let prevMessageHistoryNavigation;

beforeEach(() => {
  prevMessageHistoryNavigation = window.MessageHistoryNavigation;
  window.MessageHistoryNavigation = MessageHistoryNavigation;
});

afterEach(() => {
  if (prevMessageHistoryNavigation === undefined) delete window.MessageHistoryNavigation;
  else window.MessageHistoryNavigation = prevMessageHistoryNavigation;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

function createChatHarness() {
  document.body.innerHTML = `
    <div id="llmChatPanel">
      <div id="chatMessages"></div>
      <div id="chatInputWrapper">
        <div id="chatAttachmentsBar" hidden></div>
        <textarea id="chatInput" rows="2"></textarea>
        <button id="chatAttachBtn" type="button"></button>
        <button id="sendChatBtn" disabled></button>
      </div>
    </div>
  `;

  const configManager = Object.assign(Object.create(ConfigManager.prototype), {
    config: {
      llm: { autoSave: false, conversationMemory: 10 },
      chat: {
        history: [],
        promptHistory: [],
        maxHistoryLength: 1000,
      },
    },
    saveChatCheckpoint: vi.fn(),
  });

  const chat = Object.assign(Object.create(ChatManager.prototype), {
    configManager,
    chatHistoryReady: Promise.resolve(),
    conversationState: { isProcessing: false, currentRequestId: null },
    messageHistory: {
      userMessages: [],
      userEntries: [],
      currentIndex: -1,
      originalContent: '',
      originalDraftState: null,
      isBrowsing: false,
    },
    pendingAttachments: [],
    _attachmentSeq: 0,
    showNotification: vi.fn(),
    addToEvolutionData: vi.fn(),
    showTypingIndicator: vi.fn(),
    removeTypingIndicator: vi.fn(),
    formatMessage: text => String(text || ''),
    isAppGeneratedNotice: () => false,
    startConversation: vi.fn(() => {
      chat.conversationState.isProcessing = true;
      chat.conversationState.currentRequestId = 'req-paste-1';
    }),
    endConversation: vi.fn(() => {
      chat.conversationState.isProcessing = false;
      chat.conversationState.currentRequestId = null;
    }),
    sendToLLM: vi.fn(async () => 'Analyzed pasted content.'),
    services: {},
  });

  return {
    chat,
    configManager,
    input: document.getElementById('chatInput'),
    bar: document.getElementById('chatAttachmentsBar'),
    sendBtn: document.getElementById('sendChatBtn'),
    messages: document.getElementById('chatMessages'),
  };
}

describe('Large pasted text context attachment mode', () => {
  it('leaves short pastes inline in the composer textarea', () => {
    const { chat, bar } = createChatHarness();
    const preventDefault = vi.fn();

    chat.handleComposerPaste({
      preventDefault,
      clipboardData: {
        items: [],
        getData: type => (type === 'text/plain' ? 'Analyze gene lacZ in E. coli K-12' : ''),
      },
    });

    expect(preventDefault).not.toHaveBeenCalled();
    expect(chat.pendingAttachments).toHaveLength(0);
    expect(bar.hidden).toBe(true);
  });

  it('converts large text pastes (chars, UTF-8 bytes, or lines) into Pasted text pill cards', () => {
    const { chat, bar, sendBtn } = createChatHarness();

    // ~35.7 KB ASCII payload (matching reference screenshot scale)
    const largeText = `${'ATCG'.repeat(25)}\n`.repeat(362);
    const expectedBytes = new TextEncoder().encode(largeText).length;
    const preventDefault = vi.fn();

    chat.handleComposerPaste({
      preventDefault,
      clipboardData: {
        items: [],
        getData: type => (type === 'text/plain' ? largeText : ''),
      },
    });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(chat.pendingAttachments).toHaveLength(1);
    const att = chat.pendingAttachments[0];
    expect(att.kind).toBe('pasted_text');
    expect(att.status).toBe('ready');
    expect(att.size).toBe(expectedBytes);
    expect(sendBtn.disabled).toBe(false);

    // Renders pill card in composer bar with title, size, download, and remove actions
    expect(bar.hidden).toBe(false);
    const card = bar.querySelector('.chat-pasted-text-card.is-composer-card');
    expect(card).not.toBeNull();
    expect(card.querySelector('.chat-pasted-text-title').textContent).toBe('Pasted text');
    expect(card.querySelector('.chat-pasted-text-size').textContent).toBe(chat.formatAttachmentSize(expectedBytes));
    expect(card.querySelector('.chat-pasted-text-download')).not.toBeNull();
    expect(card.querySelector('.chat-pasted-text-remove')).not.toBeNull();

    // Also converts multi-line paste (>= 25 lines) and large CJK UTF-8 byte paste (>= 2048 bytes)
    const manyLines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n');
    expect(chat.shouldConvertPastedText(manyLines)).toBe(true);
    const cjkBlock = '基因组注释分析'.repeat(110); // 770 chars, 2310 UTF-8 bytes
    expect(chat.shouldConvertPastedText(cjkBlock)).toBe(true);

    // Clicking remove clears the pending attachment and disables empty send button
    card.querySelector('.chat-pasted-text-remove').click();
    expect(chat.pendingAttachments).toHaveLength(0);
    expect(bar.hidden).toBe(true);
    expect(sendBtn.disabled).toBe(true);
  });

  it('opens a preview modal on card click and downloads full text on download button click', () => {
    const { chat, bar } = createChatHarness();
    const hugeText = 'A'.repeat(130000); // > 120k model cap; fullText stays intact for download & preview
    chat.addPastedTextAttachment(hugeText);

    const att = chat.pendingAttachments[0];
    expect(att.truncated).toBe(true);
    expect(att.textContent.length).toBe(120000);
    expect(att.fullText.length).toBe(130000);

    const card = bar.querySelector('.chat-pasted-text-card');
    const createObjectURL = vi.fn(() => 'blob:pasted-text');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    // Clicking download triggers file download without opening preview modal
    card.querySelector('.chat-pasted-text-download').click();
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:pasted-text');
    expect(document.getElementById('chatPastedTextModal')).toBeNull();

    // Clicking card opens preview modal with full text; Escape closes it
    card.click();
    const modal = document.getElementById('chatPastedTextModal');
    expect(modal).not.toBeNull();
    expect(modal.querySelector('.chat-pasted-text-modal-body').textContent.length).toBe(130000);
    expect(modal.querySelector('.chat-pasted-text-modal-meta').textContent).toContain('Truncated for model context');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.getElementById('chatPastedTextModal')).toBeNull();

    vi.unstubAllGlobals();
  });

  it('sends pasted text in LLM context, renders pill card in sent bubble, persists, and replays across turns & reloads', async () => {
    const { chat, configManager, input, messages } = createChatHarness();
    const pastedBody = `>seq1\n${'ATGCTAGCTA'.repeat(200)}\n`;

    // Turn 1: paste-only message (empty textarea)
    chat.addPastedTextAttachment(pastedBody);
    await chat.sendMessage();

    // LLM receives wrapped <pasted_text> block
    expect(chat.sendToLLM).toHaveBeenCalledTimes(1);
    const [sentLlmMessage] = chat.sendToLLM.mock.calls[0];
    expect(sentLlmMessage).toContain('Please review the pasted text below.');
    expect(sentLlmMessage).toContain('<pasted_text name="Pasted text"');
    expect(sentLlmMessage).toContain(pastedBody.trim());

    // Sent user bubble shows clean pill card only (no [Pasted text] placeholder text, no remove button)
    const userBubble = messages.querySelector('.user-message .message-text');
    expect(userBubble.classList.contains('has-attachments-only')).toBe(true);
    const sentCard = userBubble.querySelector('.chat-pasted-text-card.is-message-card');
    expect(sentCard).not.toBeNull();
    expect(sentCard.querySelector('.chat-pasted-text-title').textContent).toBe('Pasted text');
    expect(sentCard.querySelector('.chat-pasted-text-download')).not.toBeNull();
    expect(sentCard.querySelector('.chat-pasted-text-remove')).toBeNull();

    // Persisted in chat history metadata, while promptHistory stays lightweight (no large body)
    const storedUser = configManager.getChatHistory().find(m => m.sender === 'user');
    expect(storedUser.message).toBe('');
    expect(storedUser.metadata.composerText).toBe('');
    expect(storedUser.metadata.pastedTextAttachments).toHaveLength(1);
    expect(storedUser.metadata.pastedTextAttachments[0].textContent).toBe(pastedBody);
    expect(configManager.getPromptHistory()[0].metadata?.pastedTextAttachments).toBeUndefined();

    // Session store preserves metadata and derives a readable title for paste-only sessions
    const normalized = normalizeMessages(configManager.getChatHistory());
    expect(normalized[0].metadata.pastedTextAttachments).toHaveLength(1);
    expect(deriveTitle({ messages: normalized })).toBe(
      `Pasted text (${chat.formatAttachmentSize(new TextEncoder().encode(pastedBody).length)})`
    );

    // Reloading chat history renders the Pasted text pill card again
    messages.innerHTML = '';
    chat.displayChatHistory(normalized);
    const reloadedCard = messages.querySelector('.user-message .chat-pasted-text-card.is-message-card');
    expect(reloadedCard).not.toBeNull();
    expect(reloadedCard.querySelector('.chat-pasted-text-title').textContent).toBe('Pasted text');

    // Multi-turn transcript replay reconstructs the <pasted_text> context for follow-up turns
    const transcript = new ConversationTranscriptService(null, chat);
    const history = [];
    transcript.appendSavedHistory(history, 'new-turn-id');
    expect(history[0].role).toBe('user');
    expect(history[0].content).toContain('<pasted_text name="Pasted text"');
    expect(history[0].content).toContain(pastedBody.trim());

    // ArrowUp history recall restores the Pasted text card and empty textarea
    input.value = 'Draft note';
    chat.browseHistoryUp();
    expect(input.value).toBe('');
    expect(chat.pendingAttachments).toHaveLength(1);
    expect(chat.pendingAttachments[0].kind).toBe('pasted_text');
    expect(chat.pendingAttachments[0].textContent).toBe(pastedBody);

    // Escape cancels history recall and restores original draft
    chat.cancelHistoryBrowsing();
    expect(input.value).toBe('Draft note');
    expect(chat.pendingAttachments).toHaveLength(0);
  });

  it('keeps user prompt text alongside Pasted text pill card when both are provided', async () => {
    const { chat, input, messages } = createChatHarness();
    const pastedBody = 'Gene\tFoldChange\n'.repeat(120);

    input.value = 'Summarize the top upregulated genes';
    chat.addPastedTextAttachment(pastedBody);
    await chat.sendMessage();

    const [sentLlmMessage] = chat.sendToLLM.mock.calls[0];
    expect(sentLlmMessage.startsWith('Summarize the top upregulated genes\n\n<pasted_text ')).toBe(true);

    const userBubble = messages.querySelector('.user-message .message-text');
    expect(userBubble.classList.contains('has-attachments-only')).toBe(false);
    expect(userBubble.querySelector('.chat-pasted-text-card.is-message-card')).not.toBeNull();
    expect(userBubble.textContent).toContain('Summarize the top upregulated genes');
  });
});
