/* global ConversationTranscriptService */
// A handle to one persisted conversation. Queued saves stay with this handle
// when the ChatBox switches to another conversation or starts a new one.
class WorkspaceConversation {
  constructor(id = 'ws_chat_' + crypto.randomUUID(), revision = 0, projects = []) {
    this.projects = projects;
    this.id = id;
    this.revision = revision;
    this.pending = null;
    this.stale = false;
  }

  static detach(checkpoint) {
    delete checkpoint.workspaceSessionId;
    delete checkpoint.sessionRevision;
    delete checkpoint.pendingCheckpointId;
    delete checkpoint.workspaceScope;
    delete checkpoint.workspaceProjects;
    delete checkpoint.genomeSummaries;
  }

  // Resolve interrupted saves before unbinding the last conversation. Never
  // clear the only copy if the archive is unavailable or a write fails.
  static async startFresh(config, ipc) {
    const checkpoint = config.config.chat;
    const legacy = checkpoint.sessionRevision == null;
    await WorkspaceConversation.restore(config, ipc);
    const history = config.getChatHistory();
    const start = ConversationTranscriptService.sessionStart(history);
    const messages = history.slice(start);
    const summaries = checkpoint.genomeSummaries || [];
    if (
      (legacy || checkpoint.pendingCheckpointId || !checkpoint.workspaceSessionId) &&
      (messages.length || summaries.length)
    ) {
      const conversation = new WorkspaceConversation(
        checkpoint.workspaceSessionId,
        checkpoint.sessionRevision,
        checkpoint.workspaceProjects
      );
      const scope = checkpoint.workspaceScope || { mode: 'active', windowIds: [] };
      if (!checkpoint.pendingCheckpointId) {
        conversation.markDirty(checkpoint, scope);
        await config.writeChatCheckpoint();
      }
      await conversation.save(ipc, {
        messages,
        summaries,
        scope,
        projects: conversation.projects,
        checkpointId: checkpoint.pendingCheckpointId,
        preserveExisting: true,
      });
    }
    if (
      !messages.length &&
      !checkpoint.workspaceSessionId &&
      !checkpoint.workspaceProjects &&
      !checkpoint.workspaceScope &&
      !checkpoint.genomeSummaries
    )
      {return;}
    if (messages.length) {
      config.recordPromptHistoryFromMessages?.(messages);
    }
    WorkspaceConversation.detach(checkpoint);
    // Keep older delimited legacy history intact. The current segment is now empty.
    config.setChatHistory(history.slice(0, start));
    config.saveChatCheckpoint({ restoringSession: true });
  }

  static async restore(config, ipc) {
    const checkpoint = config.config.chat;
    if (!checkpoint.workspaceSessionId || !ipc?.invoke) return;
    const response = await ipc.invoke(
      'workspace-chat:sessions:get',
      checkpoint.workspaceSessionId,
      checkpoint.pendingCheckpointId
    );
    const session = response?.session;
    // Keep a newer local checkpoint after an interrupted save. If main already
    // committed it before shutdown, acknowledge it without writing it again.
    if (checkpoint.pendingCheckpointId && checkpoint.pendingCheckpointId !== session?.checkpointId) return;
    if (checkpoint.sessionRevision == null) {
      // A legacy window may hold newer messages than its debounced archive.
      checkpoint.sessionRevision = session?.revision || 0;
      return;
    }
    const history = config.getChatHistory();
    const start = ConversationTranscriptService.sessionStart(history);
    config.setChatHistory([...history.slice(0, start), ...(session?.messages || [])]);
    if (session) {
      checkpoint.workspaceSessionId = session.id;
      checkpoint.sessionRevision = session.revision;
      checkpoint.workspaceScope = session.scope;
      checkpoint.workspaceProjects = session.projects || [];
      checkpoint.genomeSummaries = session.summaries || [];
      delete checkpoint.pendingCheckpointId;
    } else {
      WorkspaceConversation.detach(checkpoint);
    }
    config.saveChatCheckpoint({ restoringSession: true });
  }

  markDirty(checkpoint, { mode, windowIds, bindings }) {
    checkpoint.workspaceSessionId = this.id;
    checkpoint.sessionRevision = this.revision;
    checkpoint.pendingCheckpointId = crypto.randomUUID();
    checkpoint.workspaceScope = { mode, windowIds, bindings };
    checkpoint.workspaceProjects = this.projects;
  }

  async save(ipc, snapshot) {
    // Read the revision only after the previous write completes. A conflict
    // may have assigned this continuation a new ID in the meantime.
    const write = async () => {
      const response = await ipc.invoke('workspace-chat:sessions:save', {
        ...snapshot,
        id: this.id,
        expectedRevision: this.revision,
      });
      const saved = response?.session;
      if (!response?.success || !saved) throw new Error(response?.error || 'Session save failed.');
      const copied = saved.id !== this.id;
      if (copied) this.stale = false;
      this.id = saved.id;
      this.revision = saved.revision;
      return copied;
    };
    const pending = (this.pending || Promise.resolve()).then(write, write);
    this.pending = pending;
    try {
      return await pending;
    } finally {
      if (this.pending === pending) this.pending = null;
    }
  }

  acknowledge(checkpoint, checkpointId) {
    checkpoint.workspaceSessionId = this.id;
    checkpoint.sessionRevision = this.revision;
    if (checkpoint.pendingCheckpointId === checkpointId) delete checkpoint.pendingCheckpointId;
  }
}

window.WorkspaceConversation = WorkspaceConversation;
