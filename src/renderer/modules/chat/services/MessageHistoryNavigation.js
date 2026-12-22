class MessageHistoryNavigation {
  /**
   * Message History Browsing Methods
   */

  /**
   * Update user message history array
   */
  static updateUserMessageHistory(chat) {
    try {
      const fullHistory = chat.configManager?.getChatHistory() || [];
      chat.messageHistory.userMessages = fullHistory.filter(msg => msg.sender === 'user').map(msg => msg.message);

      console.log(`Updated user message history: ${chat.messageHistory.userMessages.length} messages`);
    } catch (error) {
      console.warn('Failed to update user message history:', error);
      chat.messageHistory.userMessages = [];
    }
  }

  /**
   * Browse up in message history (ArrowUp key)
   */
  static browseHistoryUp(chat) {
    const chatInput = document.getElementById('chatInput');
    if (!chatInput) return;

    // Update history array first
    chat.updateUserMessageHistory();

    // If no history available, do nothing
    if (chat.messageHistory.userMessages.length === 0) {
      return;
    }

    // If not currently browsing, save original content and start browsing
    if (!chat.messageHistory.isBrowsing) {
      chat.messageHistory.originalContent = chatInput.value;
      chat.messageHistory.isBrowsing = true;
      chat.messageHistory.currentIndex = chat.messageHistory.userMessages.length - 1;
    } else {
      // Move up in history (older messages)
      if (chat.messageHistory.currentIndex > 0) {
        chat.messageHistory.currentIndex--;
      } else {
        // Wrap to newest message
        chat.messageHistory.currentIndex = chat.messageHistory.userMessages.length - 1;
      }
    }

    // Set input to current history message
    const currentMessage = chat.messageHistory.userMessages[chat.messageHistory.currentIndex];
    chatInput.value = currentMessage;

    // Auto-resize textarea
    chatInput.style.height = 'auto';
    chatInput.style.height = chatInput.scrollHeight + 'px';
    chat.updateSendButtonState?.();

    // Position cursor at end
    chatInput.setSelectionRange(chatInput.value.length, chatInput.value.length);

    console.log(
      `History browse up: ${chat.messageHistory.currentIndex + 1}/${chat.messageHistory.userMessages.length}`
    );
  }

  /**
   * Browse down in message history (ArrowDown key)
   */
  static browseHistoryDown(chat) {
    const chatInput = document.getElementById('chatInput');
    if (!chatInput || !chat.messageHistory.isBrowsing) return;

    // Move down in history (newer messages)
    if (chat.messageHistory.currentIndex < chat.messageHistory.userMessages.length - 1) {
      chat.messageHistory.currentIndex++;

      // Set input to current history message
      const currentMessage = chat.messageHistory.userMessages[chat.messageHistory.currentIndex];
      chatInput.value = currentMessage;
    } else {
      // At newest message, restore original content and exit browse mode
      chatInput.value = chat.messageHistory.originalContent;
      chat.exitHistoryBrowsing();
    }

    // Auto-resize textarea
    chatInput.style.height = 'auto';
    chatInput.style.height = chatInput.scrollHeight + 'px';
    chat.updateSendButtonState?.();

    // Position cursor at end
    chatInput.setSelectionRange(chatInput.value.length, chatInput.value.length);

    if (chat.messageHistory.isBrowsing) {
      console.log(
        `History browse down: ${chat.messageHistory.currentIndex + 1}/${chat.messageHistory.userMessages.length}`
      );
    } else {
      console.log('History browse ended, original content restored');
    }
  }

  /**
   * Cancel history browsing and restore original content (Escape key)
   */
  static cancelHistoryBrowsing(chat) {
    const chatInput = document.getElementById('chatInput');
    if (!chatInput || !chat.messageHistory.isBrowsing) return;

    chatInput.value = chat.messageHistory.originalContent;
    chat.exitHistoryBrowsing();

    // Auto-resize textarea
    chatInput.style.height = 'auto';
    chatInput.style.height = chatInput.scrollHeight + 'px';
    chat.updateSendButtonState?.();

    console.log('History browsing cancelled, original content restored');
  }

  /**
   * Exit history browsing mode
   */
  static exitHistoryBrowsing(chat) {
    chat.messageHistory.isBrowsing = false;
    chat.messageHistory.currentIndex = -1;
    chat.messageHistory.originalContent = '';
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MessageHistoryNavigation;
} else {
  window.MessageHistoryNavigation = MessageHistoryNavigation;
}
