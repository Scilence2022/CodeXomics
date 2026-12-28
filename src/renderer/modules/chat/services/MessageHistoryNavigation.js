class MessageHistoryNavigation {
  /**
   * Message History Browsing Methods
   */

  static buildUserEntry(msg) {
    const metadata = msg?.metadata && typeof msg.metadata === 'object' ? msg.metadata : null;
    const protocolReferences = Array.isArray(metadata?.protocolReferences) ? metadata.protocolReferences : [];
    const projectFileReferences = Array.isArray(metadata?.projectFileReferences) ? metadata.projectFileReferences : [];
    const pastedTextAttachments = Array.isArray(metadata?.pastedTextAttachments) ? metadata.pastedTextAttachments : [];
    const composerText = typeof metadata?.composerText === 'string' ? metadata.composerText : undefined;
    return {
      id: msg?.id ? String(msg.id) : null,
      message: typeof msg?.message === 'string' ? msg.message : String(msg?.message ?? ''),
      composerText,
      protocolReferences,
      projectFileReferences,
      pastedTextAttachments,
    };
  }

  static findSessionStart(messages) {
    if (!Array.isArray(messages) || messages.length === 0) return 0;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.sender === 'system' && messages[i]?.message === '--- CONVERSATION_SEPARATOR ---') {
        return i + 1;
      }
    }
    return 0;
  }

  static mergeEntryMetadata(existing, incoming) {
    return {
      id: incoming.id || existing.id,
      message: incoming.message,
      composerText: incoming.composerText !== undefined ? incoming.composerText : existing.composerText,
      protocolReferences: incoming.protocolReferences.length
        ? incoming.protocolReferences
        : existing.protocolReferences,
      projectFileReferences: incoming.projectFileReferences.length
        ? incoming.projectFileReferences
        : existing.projectFileReferences,
      pastedTextAttachments: incoming.pastedTextAttachments?.length
        ? incoming.pastedTextAttachments
        : existing.pastedTextAttachments || [],
    };
  }

  static collectUserEntries(chat) {
    const fullHistory = chat.configManager?.getChatHistory?.() || [];
    const promptHistory = chat.configManager?.getPromptHistory?.() || [];
    const sessionStart = this.findSessionStart(fullHistory);
    const legacyHistory = fullHistory.slice(0, sessionStart).filter(msg => msg?.sender === 'user');
    const currentSessionHistory = fullHistory.slice(sessionStart).filter(msg => msg?.sender === 'user');

    // Preserve chronological recall across restarts:
    // older delimited legacy history -> persistent promptHistory -> active session messages.
    const ordered = [];
    const indexById = new Map();
    const append = rawMsg => {
      const entry = this.buildUserEntry(rawMsg);
      if (entry.id && indexById.has(entry.id)) {
        const existingIdx = indexById.get(entry.id);
        const merged = this.mergeEntryMetadata(ordered[existingIdx], entry);
        ordered.splice(existingIdx, 1);
        indexById.clear();
        ordered.forEach((item, idx) => {
          if (item.id) indexById.set(item.id, idx);
        });
        indexById.set(merged.id, ordered.length);
        ordered.push(merged);
        return;
      }
      if (entry.id) indexById.set(entry.id, ordered.length);
      ordered.push(entry);
    };

    for (const msg of legacyHistory) append(msg);
    for (const msg of promptHistory) append(msg);
    for (const msg of currentSessionHistory) append(msg);

    return ordered;
  }

  /**
   * Update user message history array
   */
  static updateUserMessageHistory(chat) {
    if (!chat?.messageHistory) return;
    try {
      const userEntries = this.collectUserEntries(chat);
      chat.messageHistory.userEntries = userEntries;
      chat.messageHistory.userMessages = userEntries.map(entry => entry.message);

      console.log(`Updated user message history: ${chat.messageHistory.userMessages.length} messages`);
    } catch (error) {
      console.warn('Failed to update user message history:', error);
      chat.messageHistory.userEntries = [];
      chat.messageHistory.userMessages = [];
    }
  }

  static captureOriginalDraft(chat, chatInput) {
    chat.messageHistory.originalContent = chatInput.value;
    chat.messageHistory.originalDraftState = {
      protocolReferences: chat.protocolReferences?.snapshotDraft?.() ?? null,
      attachments: Array.isArray(chat.pendingAttachments) ? [...chat.pendingAttachments] : null,
    };
  }

  static applyHistoryEntry(chat, chatInput, entry) {
    if (!entry) {
      chatInput.value = '';
      return;
    }

    chat.protocolReferences?.restoreDraft?.(entry.protocolReferences);

    let restoredFileChips = 0;
    const shouldManageAttachments =
      Boolean(chat.protocolReferences?.restoreFileReferences) ||
      (Array.isArray(entry.pastedTextAttachments) && entry.pastedTextAttachments.length > 0) ||
      (Array.isArray(chat.pendingAttachments) && chat.pendingAttachments.length > 0);
    if (shouldManageAttachments && Array.isArray(chat.pendingAttachments)) {
      chat.clearPendingAttachments?.();
    }
    if (chat.protocolReferences?.restoreFileReferences) {
      restoredFileChips += chat.protocolReferences.restoreFileReferences(entry.projectFileReferences);
    }
    if (
      Array.isArray(entry.pastedTextAttachments) &&
      entry.pastedTextAttachments.length > 0 &&
      typeof chat.restorePastedTextAttachments === 'function'
    ) {
      restoredFileChips += chat.restorePastedTextAttachments(entry.pastedTextAttachments);
    }

    const useComposerText =
      typeof entry.composerText === 'string' && (entry.composerText !== '' || restoredFileChips > 0);
    chatInput.value = useComposerText ? entry.composerText : entry.message;
  }

  static restoreOriginalDraft(chat, chatInput) {
    chatInput.value = chat.messageHistory.originalContent ?? '';
    const draft = chat.messageHistory.originalDraftState;
    if (!draft) return;

    if (Array.isArray(draft.protocolReferences)) {
      chat.protocolReferences?.restoreDraft?.(draft.protocolReferences);
    }
    if (Array.isArray(draft.attachments) && Array.isArray(chat.pendingAttachments)) {
      if (typeof chat.restorePendingAttachments === 'function') {
        chat.restorePendingAttachments(draft.attachments);
      } else {
        chat.pendingAttachments = [...draft.attachments];
        chat.renderPendingAttachments?.();
      }
    }
  }

  /**
   * Browse up in message history (ArrowUp key)
   */
  static browseHistoryUp(chat) {
    const chatInput = document.getElementById('chatInput');
    if (!chatInput || !chat?.messageHistory) return;

    // Update history array first
    chat.updateUserMessageHistory();

    // If no history available, do nothing
    if (chat.messageHistory.userMessages.length === 0) {
      return;
    }

    // If not currently browsing, save original content and start browsing
    if (!chat.messageHistory.isBrowsing) {
      this.captureOriginalDraft(chat, chatInput);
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

    // Set input and @ references to current history entry
    const currentEntry = chat.messageHistory.userEntries?.[chat.messageHistory.currentIndex] || {
      message: chat.messageHistory.userMessages[chat.messageHistory.currentIndex],
      protocolReferences: [],
      projectFileReferences: [],
    };
    this.applyHistoryEntry(chat, chatInput, currentEntry);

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
    if (!chatInput || !chat?.messageHistory?.isBrowsing) return;

    // Move down in history (newer messages)
    if (chat.messageHistory.currentIndex < chat.messageHistory.userMessages.length - 1) {
      chat.messageHistory.currentIndex++;

      // Set input and @ references to current history entry
      const currentEntry = chat.messageHistory.userEntries?.[chat.messageHistory.currentIndex] || {
        message: chat.messageHistory.userMessages[chat.messageHistory.currentIndex],
        protocolReferences: [],
        projectFileReferences: [],
      };
      this.applyHistoryEntry(chat, chatInput, currentEntry);
    } else {
      // At newest message, restore original content and exit browse mode
      this.restoreOriginalDraft(chat, chatInput);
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
    if (!chatInput || !chat?.messageHistory?.isBrowsing) return;

    this.restoreOriginalDraft(chat, chatInput);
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
    if (!chat?.messageHistory) return;
    chat.messageHistory.isBrowsing = false;
    chat.messageHistory.currentIndex = -1;
    chat.messageHistory.originalContent = '';
    chat.messageHistory.originalDraftState = null;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MessageHistoryNavigation;
} else {
  window.MessageHistoryNavigation = MessageHistoryNavigation;
}
