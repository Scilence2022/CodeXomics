/**
 * Per-window history browser and exports. ConversationTranscriptService owns
 * replay into provider requests. ConfigManager owns the persisted messages.
 */
class ChatHistoryService {
  constructor(_app, chatManager) {
    this.chatManager = chatManager;
    this.cachedConversations = [];
    this.historyModalKeydown = this.handleHistoryModalKeydown.bind(this);
  }

  showChatHistoryModal() {
    const history = this.chatManager.configManager.getChatHistory();

    if (history.length === 0) {
      this.chatManager.showNotification('📭 No chat history found', 'info');
      return;
    }

    // Remove existing modal if present
    const existingModal = document.getElementById('chatHistoryModal');
    if (existingModal) {
      existingModal.remove();
    }

    // Create modal HTML
    const modal = document.createElement('div');
    modal.id = 'chatHistoryModal';
    modal.className = 'modal chat-history-modal show';

    // Group messages into conversations
    const conversations = this.groupMessagesIntoConversations(history);

    let historyHTML = '';
    conversations.forEach((conversation, index) => {
      const startTime = new Date(conversation.startTime);
      const endTime = new Date(conversation.endTime);
      const duration = this.formatDuration(endTime - startTime);

      // Get conversation preview (first user message or first 100 chars of first message)
      const firstUserMessage = conversation.messages.find(m => m.sender === 'user');
      const getMessagePreviewText = msg => {
        if (!msg) return '';
        if (typeof msg.message === 'string' && msg.message.trim()) return msg.message;
        const pastes = msg.metadata?.pastedTextAttachments;
        if (Array.isArray(pastes) && pastes.length > 0) {
          return pastes
            .map(att => {
              const label = att?.name || 'Pasted text';
              const size = this.chatManager.formatAttachmentSize?.(att?.size);
              return size ? `${label} (${size})` : label;
            })
            .join(', ');
        }
        return '';
      };
      const rawPreview = getMessagePreviewText(firstUserMessage || conversation.messages[0]);
      const preview = rawPreview.length > 80 ? rawPreview.substring(0, 80) + '...' : rawPreview;

      historyHTML += `
                <div class="conversation-item" onclick="chatManager.showConversationDetails(${index})">
                    <div class="conversation-header">
                        <div class="conversation-info">
                            <div class="conversation-title">
                                <i class="fas fa-comments"></i>
                                <span>Conversation ${conversations.length - index}</span>
                            </div>
                            <div class="conversation-stats">
                                <span class="message-count">${conversation.messages.length} messages</span>
                                <span class="conversation-duration">${duration}</span>
                            </div>
                        </div>
                        <div class="conversation-time">
                            <div class="start-time">${startTime.toLocaleDateString()} ${startTime.toLocaleTimeString()}</div>
                        </div>
                    </div>
                    <div class="conversation-preview">${this.chatManager.formatMessage(preview)}</div>
                    <div class="conversation-actions">
                        <button onclick="event.stopPropagation(); chatManager.copyConversation(${index})" title="Copy conversation">
                            <i class="fas fa-copy"></i>
                        </button>
                        <button onclick="event.stopPropagation(); chatManager.exportConversation(${index})" title="Export conversation">
                            <i class="fas fa-download"></i>
                        </button>
                        <button onclick="event.stopPropagation(); chatManager.deleteConversation(${index})" title="Delete conversation">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                </div>
            `;
    });

    modal.innerHTML = `
            <div class="modal-content chat-history-content">
                <div class="modal-header">
                    <h3>
                        <i class="fas fa-history"></i>
                        Chat History
                        <span class="total-messages">${conversations.length} conversations</span>
                    </h3>
                    <button type="button" class="btn btn-sm btn-secondary" data-close-history>
                        <i class="fas fa-times" aria-hidden="true"></i>
                        <span data-i18n-copy>Close</span>
                    </button>
                </div>
                <div class="modal-body chat-history-body">
                    <div class="history-controls">
                        <button class="btn btn-sm btn-secondary" onclick="chatManager.exportChatHistory('txt')">
                            <i class="fas fa-download"></i>
                            Export All TXT
                        </button>
                        <button class="btn btn-sm btn-secondary" onclick="chatManager.exportChatHistory('json')">
                            <i class="fas fa-download"></i>
                            Export All JSON
                        </button>
                        <button class="btn btn-sm btn-secondary" onclick="chatManager.searchChatHistory()">
                            <i class="fas fa-search"></i>
                            Search
                        </button>
                        <button class="btn btn-sm btn-danger" onclick="chatManager.confirmClearHistory()">
                            <i class="fas fa-trash"></i>
                            Clear All
                        </button>
                    </div>
                    <div class="history-content">
                        <div class="conversations-list">
                            ${historyHTML}
                        </div>
                    </div>
                </div>
            </div>
        `;

    modal.querySelector('[data-close-history]').addEventListener('click', () => this.closeChatHistoryModal());
    document.body.appendChild(modal);

    // Add escape key handler
    document.addEventListener('keydown', this.historyModalKeydown);

    // Store conversations for later use
    this.cachedConversations = conversations;
  }

  /**
   * Export chat history
   */
  async exportChatHistory(format = 'json') {
    try {
      const history = this.chatManager.configManager.getChatHistory();
      const exportData = {
        exported: new Date().toISOString(),
        messageCount: history.length,
        format: format,
        messages: history,
      };

      let content;
      let filename;
      let mimeType;

      switch (format.toLowerCase()) {
        case 'json':
          content = JSON.stringify(exportData, null, 2);
          filename = `chat-history-${new Date().toISOString().split('T')[0]}.json`;
          mimeType = 'application/json';
          break;

        case 'txt':
          content = history
            .map(msg => {
              const time = new Date(msg.timestamp).toLocaleString();
              const pastes = Array.isArray(msg.metadata?.pastedTextAttachments)
                ? msg.metadata.pastedTextAttachments
                : [];
              const pasteBlocks = pastes
                .map(att => {
                  const size = this.chatManager.formatAttachmentSize?.(att?.size);
                  const header = `[${att?.name || 'Pasted text'}${size ? ` (${size})` : ''}]`;
                  return att?.textContent ? `${header}\n${att.textContent}` : header;
                })
                .join('\n\n');
              const body = [msg.message, pasteBlocks].filter(Boolean).join('\n\n');
              return `[${time}] ${msg.sender.toUpperCase()}: ${body}`;
            })
            .join('\n\n');
          filename = `chat-history-${new Date().toISOString().split('T')[0]}.txt`;
          mimeType = 'text/plain';
          break;

        case 'csv': {
          const csvHeader = 'Timestamp,Sender,Message\n';
          const csvContent = history
            .map(msg => {
              const escapedMessage = msg.message.replace(/"/g, '""');
              return `"${msg.timestamp}","${msg.sender}","${escapedMessage}"`;
            })
            .join('\n');
          content = csvHeader + csvContent;
          filename = `chat-history-${new Date().toISOString().split('T')[0]}.csv`;
          mimeType = 'text/csv';
          break;
        }

        default:
          throw new Error(`Unsupported export format: ${format}`);
      }

      // Download the file
      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      console.log(`Chat history exported as ${format.toUpperCase()}: ${history.length} messages`);
      return true;
    } catch (error) {
      console.error('Error exporting chat history:', error);
      throw error;
    }
  }

  /**
   * Group messages into conversations based on time gaps and conversation separators
   */
  groupMessagesIntoConversations(history) {
    if (history.length === 0) return [];

    const conversations = [];
    let currentConversation = {
      messages: [],
      startTime: null,
      endTime: null,
    };

    for (let i = 0; i < history.length; i++) {
      const currentMsg = history[i];

      // Check for conversation separator
      if (currentMsg.sender === 'system' && currentMsg.message === '--- CONVERSATION_SEPARATOR ---') {
        // End current conversation if it has messages
        if (currentConversation.messages.length > 0) {
          conversations.push(currentConversation);
          currentConversation = {
            messages: [],
            startTime: null,
            endTime: null,
          };
        }
        continue; // Skip the separator message itself
      }

      // Initialize conversation times if this is the first message
      if (currentConversation.messages.length === 0) {
        currentConversation.startTime = currentMsg.timestamp;
        currentConversation.endTime = currentMsg.timestamp;
      }

      // Add message to current conversation
      currentConversation.messages.push(currentMsg);
      currentConversation.endTime = currentMsg.timestamp;

      // Check for time-based conversation break (30 minutes gap)
      if (i > 0) {
        const previousMsg = history[i - 1];
        const timeDiff = new Date(currentMsg.timestamp) - new Date(previousMsg.timestamp);
        const CONVERSATION_GAP = 30 * 60 * 1000; // 30 minutes

        if (timeDiff > CONVERSATION_GAP && currentConversation.messages.length > 1) {
          // Remove the current message from this conversation
          currentConversation.messages.pop();
          currentConversation.endTime = previousMsg.timestamp;

          // End current conversation
          conversations.push(currentConversation);

          // Start new conversation with current message
          currentConversation = {
            messages: [currentMsg],
            startTime: currentMsg.timestamp,
            endTime: currentMsg.timestamp,
          };
        }
      }
    }

    // Add the last conversation if it has messages
    if (currentConversation.messages.length > 0) {
      conversations.push(currentConversation);
    }

    // Sort conversations by start time (newest first)
    conversations.sort((a, b) => new Date(b.startTime) - new Date(a.startTime));

    return conversations;
  }

  /**
   * Format duration in human readable format
   */
  formatDuration(milliseconds) {
    const seconds = Math.floor(milliseconds / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);

    if (hours > 0) {
      return `${hours}h ${minutes % 60}m`;
    } else if (minutes > 0) {
      return `${minutes}m ${seconds % 60}s`;
    } else {
      return `${seconds}s`;
    }
  }

  /**
   * Show detailed view of a specific conversation
   */
  showConversationDetails(conversationIndex) {
    const conversation = this.cachedConversations[conversationIndex];
    if (!conversation) {
      this.chatManager.showNotification('❌ Conversation not found', 'error');
      return;
    }

    const modal = document.createElement('div');
    modal.className = 'modal conversation-detail-modal show';

    let messagesHTML = '';
    conversation.messages.forEach(msg => {
      const time = new Date(msg.timestamp).toLocaleTimeString();
      messagesHTML += `
                <div class="conversation-message ${msg.sender}">
                    <div class="message-header">
                        <div class="message-sender">
                            <i class="fas fa-${msg.sender === 'user' ? 'user' : 'robot'}"></i>
                            <span>${msg.sender === 'user' ? 'You' : 'AI Assistant'}</span>
                        </div>
                        <div class="message-time">${time}</div>
                    </div>
                    <div class="message-content">${this.chatManager.formatMessage(msg.message)}</div>
                </div>
            `;
    });

    modal.innerHTML = `
            <div class="modal-content">
                <div class="modal-header">
                    <h3>
                        <i class="fas fa-comments"></i>
                        Conversation ${this.cachedConversations.length - conversationIndex}
                        <span class="conversation-meta">${conversation.messages.length} messages</span>
                    </h3>
                    <button class="modal-close" onclick="this.parentElement.parentElement.parentElement.remove()">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
                <div class="modal-body">
                    <div class="conversation-info">
                        <strong>Started:</strong> ${new Date(conversation.startTime).toLocaleString()}<br>
                        <strong>Duration:</strong> ${this.formatDuration(new Date(conversation.endTime) - new Date(conversation.startTime))}
                    </div>
                    <div class="conversation-messages">
                        ${messagesHTML}
                    </div>
                    <div class="conversation-actions">
                        <button class="btn btn-sm btn-secondary" onclick="chatManager.copyConversation(${conversationIndex})">
                            <i class="fas fa-copy"></i>
                            Copy Conversation
                        </button>
                        <button class="btn btn-sm btn-secondary" onclick="chatManager.exportConversation(${conversationIndex})">
                            <i class="fas fa-download"></i>
                            Export Conversation
                        </button>
                        <button class="btn btn-sm btn-secondary" type="button" data-back-to-history>
                            <i class="fas fa-arrow-left"></i>
                            Back to History
                        </button>
                    </div>
                </div>
            </div>
        `;

    modal.querySelector('[data-back-to-history]').addEventListener('click', () => modal.remove());
    modal.querySelectorAll('.conversation-message').forEach((element, index) => {
      this.chatManager.restoreChatActivity(element, conversation.messages[index]);
    });
    document.body.appendChild(modal);
  }

  /**
   * Copy a conversation to clipboard
   */
  copyConversation(conversationIndex) {
    const conversation = this.cachedConversations[conversationIndex];
    if (!conversation) {
      this.chatManager.showNotification('❌ Conversation not found', 'error');
      return;
    }

    let conversationText = `Conversation ${this.cachedConversations.length - conversationIndex}\n`;
    conversationText += `Started: ${new Date(conversation.startTime).toLocaleString()}\n`;
    conversationText += `Duration: ${this.formatDuration(new Date(conversation.endTime) - new Date(conversation.startTime))}\n`;
    conversationText += `Messages: ${conversation.messages.length}\n\n`;
    conversationText += `${'='.repeat(50)}\n\n`;

    conversation.messages.forEach(msg => {
      const time = new Date(msg.timestamp).toLocaleTimeString();
      const sender = msg.sender === 'user' ? 'You' : 'AI Assistant';
      conversationText += `[${time}] ${sender}:\n${msg.message}\n\n`;
    });

    navigator.clipboard
      .writeText(conversationText)
      .then(() => {
        this.chatManager.showNotification('Conversation copied to clipboard', 'success');
      })
      .catch(err => {
        console.error('Failed to copy conversation:', err);
        this.chatManager.showNotification('❌ Failed to copy conversation', 'error');
      });
  }

  /**
   * Export a conversation
   */
  exportConversation(conversationIndex) {
    const conversation = this.cachedConversations[conversationIndex];
    if (!conversation) {
      this.chatManager.showNotification('❌ Conversation not found', 'error');
      return;
    }

    const exportData = {
      conversationNumber: this.cachedConversations.length - conversationIndex,
      startTime: conversation.startTime,
      endTime: conversation.endTime,
      duration: new Date(conversation.endTime) - new Date(conversation.startTime),
      messageCount: conversation.messages.length,
      messages: conversation.messages,
      exportedAt: new Date().toISOString(),
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `conversation-${exportData.conversationNumber}-${new Date(conversation.startTime).toISOString().split('T')[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    this.chatManager.showNotification('Conversation exported successfully', 'success');
  }

  /**
   * Delete a conversation
   */
  deleteConversation(conversationIndex) {
    const conversation = this.cachedConversations[conversationIndex];
    if (!conversation) {
      this.chatManager.showNotification('❌ Conversation not found', 'error');
      return;
    }

    const confirmed = confirm(
      `Are you sure you want to delete this conversation with ${conversation.messages.length} messages?`
    );
    if (!confirmed) return;

    try {
      let history = this.chatManager.configManager.getChatHistory();

      // Remove all messages from this conversation
      const messageIds = conversation.messages.map(m => m.id);
      history = history.filter(msg => !messageIds.includes(msg.id));

      // Save updated history
      this.chatManager.configManager.setChatHistory(history);
      this.chatManager.configManager.save();

      this.chatManager.showNotification('Conversation deleted successfully', 'success');

      // Refresh the modal
      this.closeChatHistoryModal();
      setTimeout(() => this.showChatHistoryModal(), 100);
    } catch (error) {
      console.error('Error deleting conversation:', error);
      this.chatManager.showNotification('❌ Failed to delete conversation', 'error');
    }
  }

  /**
   * Close chat history modal
   */
  closeChatHistoryModal() {
    const modal = document.getElementById('chatHistoryModal');
    if (modal) {
      modal.remove();
    }
    document.removeEventListener('keydown', this.historyModalKeydown);
  }

  /**
   * Handle escape key for modal
   */
  handleHistoryModalKeydown(event) {
    if (event.key === 'Escape') {
      this.chatManager.closeChatHistoryModal();
    }
  }

  /**
   * Show full message in a popup
   */
  showFullMessage(messageId) {
    const history = this.chatManager.configManager.getChatHistory();
    const message = history.find(msg => msg.id === messageId);

    if (!message) {
      this.chatManager.showNotification('❌ Message not found', 'error');
      return;
    }

    const modal = document.createElement('div');
    modal.className = 'modal message-detail-modal show';
    modal.innerHTML = `
            <div class="modal-content">
                <div class="modal-header">
                    <h3>
                        <i class="fas fa-${message.sender === 'user' ? 'user' : 'robot'}"></i>
                        ${message.sender === 'user' ? 'Your Message' : 'AI Assistant Message'}
                    </h3>
                    <button class="modal-close" onclick="this.parentElement.parentElement.parentElement.remove()">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
                <div class="modal-body">
                    <div class="message-metadata">
                        <strong>Time:</strong> ${new Date(message.timestamp).toLocaleString()}<br>
                        <strong>ID:</strong> ${message.id}
                    </div>
<div class="full-message-content">${this.chatManager.formatMessage(message.message)}</div>
                    <div class="message-actions">
                        <button class="btn btn-sm btn-secondary" onclick="chatManager.copyHistoryMessage('${message.id}')">
                            <i class="fas fa-copy"></i>
                            Copy Message
                        </button>
                    </div>
                </div>
            </div>
        `;

    document.body.appendChild(modal);
  }

  /**
   * Copy a message from history
   */
  copyHistoryMessage(messageId) {
    const history = this.chatManager.configManager.getChatHistory();
    const message = history.find(msg => msg.id === messageId);

    if (!message) {
      this.chatManager.showNotification('❌ Message not found', 'error');
      return;
    }

    navigator.clipboard
      .writeText(message.message)
      .then(() => {
        this.chatManager.showNotification('Message copied to clipboard', 'success');
      })
      .catch(err => {
        console.error('Failed to copy message:', err);
        this.chatManager.showNotification('❌ Failed to copy message', 'error');
      });
  }

  /**
   * Delete a message from history
   */
  deleteHistoryMessage(messageId) {
    const confirmed = confirm('Are you sure you want to delete this message from history?');
    if (!confirmed) return;

    try {
      const history = this.chatManager.configManager.getChatHistory();
      const messageIndex = history.findIndex(msg => msg.id === messageId);

      if (messageIndex === -1) {
        this.chatManager.showNotification('❌ Message not found', 'error');
        return;
      }

      // Remove the message
      history.splice(messageIndex, 1);

      // Save updated history
      this.chatManager.configManager.setChatHistory(history);
      this.chatManager.configManager.save();

      this.chatManager.showNotification('Message deleted from history', 'success');

      // Refresh the modal
      this.closeChatHistoryModal();
      setTimeout(() => this.showChatHistoryModal(), 100);
    } catch (error) {
      console.error('Error deleting message:', error);
      this.chatManager.showNotification('❌ Failed to delete message', 'error');
    }
  }

  /**
   * Confirm clearing all chat history
   */
  confirmClearHistory() {
    const confirmed = confirm('Are you sure you want to delete ALL chat history? This action cannot be undone.');
    if (!confirmed) return;

    const doubleConfirmed = confirm(
      'This will permanently delete all your chat conversations. Are you absolutely sure?'
    );
    if (!doubleConfirmed) return;

    try {
      this.chatManager.configManager.clearChatHistory();
      this.chatManager.configManager.save();

      this.chatManager.showNotification('All chat history cleared', 'success');
      this.closeChatHistoryModal();

      // Also clear the current chat display
      this.chatManager.clearChat();
    } catch (error) {
      console.error('Error clearing history:', error);
      this.chatManager.showNotification('❌ Failed to clear history', 'error');
    }
  }

  /**
   * Search through chat history
   */
  searchChatHistory() {
    const searchTerm = prompt('Enter search term to find in chat history:');
    if (!searchTerm) return;

    const history = this.chatManager.configManager.getChatHistory();
    const results = history.filter(msg => msg.message.toLowerCase().includes(searchTerm.toLowerCase()));

    if (results.length === 0) {
      this.chatManager.showNotification(`🔍 No messages found containing "${searchTerm}"`, 'info');
      return;
    }

    // Show search results in the modal
    this.showSearchResults(searchTerm, results);
  }

  /**
   * Show search results
   */
  showSearchResults(searchTerm, results) {
    this.closeChatHistoryModal();

    const modal = document.createElement('div');
    modal.className = 'modal chat-search-modal show';

    let resultsHTML = '';
    results.forEach(msg => {
      const time = new Date(msg.timestamp).toLocaleString();
      const highlightedMessage = msg.message.replace(new RegExp(`(${searchTerm})`, 'gi'), '<mark>$1</mark>');

      resultsHTML += `
                <div class="search-result-item" onclick="chatManager.showFullMessage('${msg.id}')">
                    <div class="result-header">
                        <span class="result-sender">
                            <i class="fas fa-${msg.sender === 'user' ? 'user' : 'robot'}"></i>
                            ${msg.sender === 'user' ? 'You' : 'AI Assistant'}
                        </span>
                        <span class="result-time">${time}</span>
                    </div>
                    <div class="result-content">${highlightedMessage}</div>
                </div>
            `;
    });

    modal.innerHTML = `
            <div class="modal-content">
                <div class="modal-header">
                    <h3>
                        <i class="fas fa-search"></i>
                        Search Results for "${searchTerm}"
                        <span class="search-count">${results.length} matches</span>
                    </h3>
                    <button class="modal-close" onclick="this.parentElement.parentElement.parentElement.remove()">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
                <div class="modal-body">
                    <div class="search-actions">
                        <button class="btn btn-sm btn-secondary" type="button" data-back-to-history>
                            <i class="fas fa-arrow-left"></i>
                            Back to History
                        </button>
                    </div>
                    <div class="search-results">
                        ${resultsHTML}
                    </div>
                </div>
            </div>
        `;

    modal.querySelector('[data-back-to-history]').addEventListener('click', () => {
      modal.remove();
      this.showChatHistoryModal();
    });
    document.body.appendChild(modal);
  }
}

if (typeof window !== 'undefined') window.ChatHistoryService = ChatHistoryService;
if (typeof module !== 'undefined' && module.exports) module.exports = ChatHistoryService;
