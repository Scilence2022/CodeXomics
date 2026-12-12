import { describe, expect, it, vi } from 'vitest';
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
