import { describe, expect, it, vi } from 'vitest';
import ChatManager from '../../src/renderer/modules/ChatManager.js';
import ChatHistoryService from '../../src/renderer/modules/chat/services/ChatHistoryService.js';

const message = (id, minute) => ({
  id,
  timestamp: new Date(minute * 60000).toISOString(),
  sender: 'user',
  message: id,
});

describe('ChatHistoryService', () => {
  it('groups by explicit separators and gaps longer than 30 minutes, newest first', () => {
    const service = new ChatHistoryService(null, {});
    const separator = { ...message('separator', 31), sender: 'system', message: '--- CONVERSATION_SEPARATOR ---' };
    const history = [
      message('first', 0),
      message('second', 30),
      separator,
      separator,
      message('third', 32),
      message('fourth', 63),
    ];
    const groups = service.groupMessagesIntoConversations(history);
    expect(groups.map(group => group.messages.map(item => item.id))).toEqual([
      ['fourth'],
      ['third'],
      ['first', 'second'],
    ]);
    expect(groups[2].endTime).toBe(history[1].timestamp);
    expect(history).toHaveLength(6);
  });

  it('returns from details and search to a single history list that can be closed', () => {
    const history = [message('first', 1)];
    const service = new ChatHistoryService(null, {
      configManager: { getChatHistory: () => history },
      formatMessage: text => text,
      restoreChatActivity: vi.fn(),
    });
    service.showChatHistoryModal();
    const list = document.getElementById('chatHistoryModal');
    service.showConversationDetails(0);
    document.querySelector('.conversation-detail-modal [data-back-to-history]').click();
    expect(document.querySelector('.conversation-detail-modal')).toBeNull();
    expect(document.getElementById('chatHistoryModal')).toBe(list);

    service.showSearchResults('first', history);
    document.querySelector('.chat-search-modal [data-back-to-history]').click();
    expect(document.querySelector('.chat-search-modal')).toBeNull();
    expect(document.querySelectorAll('#chatHistoryModal')).toHaveLength(1);
    document.querySelector('#chatHistoryModal [data-close-history]').click();
    expect(document.getElementById('chatHistoryModal')).toBeNull();
  });

  it('keeps the conversation selected for deletion local to its window', () => {
    const manager = id => ({
      configManager: { getChatHistory: () => [message(id, 0)], setChatHistory: vi.fn(), save: vi.fn() },
      showNotification: vi.fn(),
      formatMessage: text => text,
    });
    const a = new ChatHistoryService(null, manager('a'));
    const b = new ChatHistoryService(null, manager('b'));
    vi.useFakeTimers();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    try {
      a.showChatHistoryModal();
      a.closeChatHistoryModal();
      b.showChatHistoryModal();
      b.closeChatHistoryModal();
      a.deleteConversation(0);
      expect(a.chatManager.configManager.setChatHistory).toHaveBeenCalledWith([]);
      expect(a.chatManager.configManager.save).toHaveBeenCalledOnce();
      expect(b.chatManager.configManager.save).not.toHaveBeenCalled();
    } finally {
      confirm.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe('chat input history', () => {
  it('skips assistant replies and restores the draft on navigation and cancellation', () => {
    const chat = Object.assign(Object.create(ChatManager.prototype), {
      configManager: {
        getChatHistory: () => [message('first', 1), { sender: 'assistant', message: 'reply' }, message('second', 2)],
      },
      messageHistory: { isBrowsing: false, currentIndex: -1 },
    });
    const input = document.createElement('textarea');
    input.id = 'chatInput';
    input.value = 'draft';
    document.body.appendChild(input);
    try {
      chat.browseHistoryUp();
      expect(input.value).toBe('second');
      chat.browseHistoryUp();
      expect(input.value).toBe('first');
      chat.browseHistoryDown();
      expect(input.value).toBe('second');
      chat.browseHistoryDown();
      expect(input.value).toBe('draft');
      expect(chat.messageHistory.isBrowsing).toBe(false);
      input.value = 'next draft';
      chat.browseHistoryUp();
      chat.cancelHistoryBrowsing();
      expect(input.value).toBe('next draft');
      expect(chat.messageHistory.currentIndex).toBe(-1);
    } finally {
      input.remove();
    }
  });
});
