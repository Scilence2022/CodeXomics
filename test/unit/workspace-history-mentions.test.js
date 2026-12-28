import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

const ChatManager = require('../../src/renderer/modules/ChatManager');
const ConfigManager = runInNewContext(
  `${readFileSync(join(process.cwd(), 'src/renderer/modules/ConfigManager.js'), 'utf8')}\nConfigManager`,
  { window, localStorage, Blob, console, Date, Math, Object, Array, queueMicrotask }
);
const ConversationTranscriptService = require('../../src/renderer/modules/chat/services/ConversationTranscriptService');
const MessageHistoryNavigation = require('../../src/renderer/modules/chat/services/MessageHistoryNavigation');
const References = require('../../src/renderer/modules/chat/services/WorkspaceProtocolReferences');
const Schema = require('../../src/shared/protocol-schema');
const { normalizeMessages, WorkspaceChatSessionStore } = require('../../src/main/workspace-chat-session-store');
const { ConfigStore } = require('../../src/main/config-persistence');
const workspaceHostManager = require('../../src/main/workspace-host-manager');

const WorkspaceConversation = runInNewContext(
  `${readFileSync(join(process.cwd(), 'src/renderer/modules/chat/services/WorkspaceConversation.js'), 'utf8')}\nwindow.WorkspaceConversation`,
  { window: {}, crypto: globalThis.crypto, ConversationTranscriptService, console }
);

let prevProtocolSchema;
let prevMessageHistoryNavigation;

beforeEach(() => {
  prevProtocolSchema = window.ProtocolSchema;
  prevMessageHistoryNavigation = window.MessageHistoryNavigation;
  window.ProtocolSchema = Schema;
  window.MessageHistoryNavigation = MessageHistoryNavigation;
});

afterEach(() => {
  if (prevProtocolSchema === undefined) delete window.ProtocolSchema;
  else window.ProtocolSchema = prevProtocolSchema;
  if (prevMessageHistoryNavigation === undefined) delete window.MessageHistoryNavigation;
  else window.MessageHistoryNavigation = prevMessageHistoryNavigation;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function createHarness(invoke) {
  vi.stubGlobal('ipcRenderer', { invoke });
  document.body.innerHTML =
    '<div id="chatMessages"></div>' +
    '<div id="chatInputWrapper">' +
    '<textarea id="chatInput"></textarea>' +
    '<button id="chatAttachBtn"></button>' +
    '<button id="sendChatBtn"></button>' +
    '<div id="chatAttachmentsBar"></div>' +
    '</div>';

  const protocols = ['alpha', 'beta'].map(id => ({
    id,
    name: 'Record ' + id,
    version: '1.0',
    source: 'user',
    vendor: 'Acme',
    catalogNumber: 'CAT-' + id,
    category: 'pcr',
    officialUrl: null,
    basedOn: null,
    notes: 'PRIVATE',
    sourceFile: '/secret/path.yaml',
  }));
  const snapshot = {
    success: true,
    protocols,
    protocolsById: Object.fromEntries(protocols.map(p => [p.id, p])),
  };
  const registry = {
    snapshot,
    getFavoriteIds: () => [],
    ensureSnapshot: async () => snapshot,
  };

  const configManager = Object.assign(Object.create(ConfigManager.prototype), {
    config: {
      llm: { autoSave: false },
      chat: {
        history: [],
        maxHistoryLength: 1000,
        workspaceProjects: [{ id: 'p1', name: 'Study' }],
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
    displayChatMessage: vi.fn(),
    showTypingIndicator: vi.fn(),
    removeTypingIndicator: vi.fn(),
    startConversation: vi.fn(() => {
      chat.conversationState.isProcessing = true;
      chat.conversationState.currentRequestId = 'req-1';
    }),
    endConversation: vi.fn(() => {
      chat.conversationState.isProcessing = false;
      chat.conversationState.currentRequestId = null;
    }),
    sendToLLM: vi.fn(async () => 'assistant reply'),
    services: { protocol: registry },
  });

  chat.protocolReferences = new References(chat);
  return { chat, refs: chat.protocolReferences, configManager, protocols, input: document.getElementById('chatInput') };
}

describe('Workspace AI history recall with @ mentions', () => {
  it('saves and recalls @protocol and @file references across Up/Down/Escape while preserving drafts', async () => {
    const invoke = vi.fn(async (_, projectId, key) => ({
      success: true,
      data: new TextEncoder().encode(`content:${projectId}:${key}`),
    }));
    const { chat, refs, configManager, input } = createHarness(invoke);

    // Send first message with both @protocol and @file
    input.value = 'Compare these';
    refs.add('alpha');
    chat.handleComposerFiles([
      {
        name: 'notes.txt',
        projectFile: {
          key: 'docs/notes.txt',
          name: 'notes.txt',
          folder: 'docs',
          projectId: 'p1',
          projectName: 'Study',
          filePath: '/should/not/be/saved',
        },
      },
    ]);
    await vi.waitFor(() => expect(chat.getReadyAttachments()).toHaveLength(1));
    await chat.sendMessage();

    // Verify stored metadata is strictly whitelisted and survives session normalization
    const firstStored = configManager.getChatHistory().find(m => m.sender === 'user');
    expect(firstStored.metadata.protocolReferences).toHaveLength(1);
    expect(firstStored.metadata.protocolReferences[0].id).toBe('alpha');
    expect(firstStored.metadata.protocolReferences[0].notes).toBeUndefined();
    expect(firstStored.metadata.protocolReferences[0].sourceFile).toBeUndefined();
    expect(firstStored.metadata.projectFileReferences).toEqual([
      {
        key: 'docs/notes.txt',
        name: 'notes.txt',
        folder: 'docs',
        projectId: 'p1',
        projectName: 'Study',
      },
    ]);
    expect(JSON.stringify(firstStored)).not.toContain('/should/not/be/saved');
    const persisted = normalizeMessages(configManager.getChatHistory());
    expect(persisted[0].metadata).toEqual(firstStored.metadata);

    // Send second message without @ mentions
    input.value = 'Plain follow-up';
    await chat.sendMessage();

    // Prepare a new draft with its own @protocol and local image attachment
    input.value = 'WIP draft';
    refs.add('beta');
    const localImage = {
      id: 'att-local-1',
      kind: 'image',
      name: 'gel.png',
      mimeType: 'image/png',
      size: 128,
      projectFile: undefined,
      path: null,
      status: 'ready',
      dataUrl: 'data:image/png;base64,AAAA',
    };
    chat.pendingAttachments = [localImage];
    chat.renderPendingAttachments();

    invoke.mockClear();

    // ArrowUp #1 -> Plain follow-up (clears draft chips)
    chat.browseHistoryUp();
    expect(input.value).toBe('Plain follow-up');
    expect([...refs.draft.keys()]).toEqual([]);
    expect(chat.pendingAttachments).toEqual([]);

    // ArrowUp #2 -> Compare these (restores @protocol alpha and re-attaches @file notes.txt)
    chat.browseHistoryUp();
    expect(input.value).toBe('Compare these');
    expect([...refs.draft.keys()]).toEqual(['alpha']);
    expect(refs.bar.querySelectorAll('.protocol-chip')).toHaveLength(1);
    expect(invoke).toHaveBeenCalledWith('workspace-chat:project-files', 'p1', 'docs/notes.txt', false);
    await vi.waitFor(() => expect(chat.getReadyAttachments()).toHaveLength(1));
    expect(chat.getReadyAttachments()[0].textContent).toBe('content:p1:docs/notes.txt');

    // ArrowDown #1 -> Plain follow-up (clears recalled chips)
    chat.browseHistoryDown();
    expect(input.value).toBe('Plain follow-up');
    expect([...refs.draft.keys()]).toEqual([]);
    expect(chat.pendingAttachments).toEqual([]);

    // ArrowDown #2 -> exits browse mode and restores original WIP draft + @protocol beta + local image
    chat.browseHistoryDown();
    expect(chat.messageHistory.isBrowsing).toBe(false);
    expect(input.value).toBe('WIP draft');
    expect([...refs.draft.keys()]).toEqual(['beta']);
    expect(chat.pendingAttachments).toEqual([localImage]);

    // ArrowUp then Escape restores original draft too
    chat.browseHistoryUp();
    expect(input.value).toBe('Plain follow-up');
    chat.cancelHistoryBrowsing();
    expect(chat.messageHistory.isBrowsing).toBe(false);
    expect(input.value).toBe('WIP draft');
    expect([...refs.draft.keys()]).toEqual(['beta']);
    expect(chat.pendingAttachments).toEqual([localImage]);
  });

  it('recalls file-only @file prompts with empty textarea instead of duplicate placeholder text', async () => {
    const invoke = vi.fn(async () => ({
      success: true,
      data: new TextEncoder().encode('file body'),
    }));
    const { chat, configManager, input } = createHarness(invoke);

    input.value = '';
    chat.handleComposerFiles([
      {
        name: 'only.txt',
        projectFile: { key: 'only.txt', name: 'only.txt', folder: '', projectId: 'p1', projectName: 'Study' },
      },
    ]);
    await vi.waitFor(() => expect(chat.getReadyAttachments()).toHaveLength(1));
    await chat.sendMessage();

    const stored = configManager.getChatHistory().find(m => m.sender === 'user');
    expect(stored.message).toBe('[only.txt]');
    expect(stored.metadata.composerText).toBe('');

    chat.browseHistoryUp();
    expect(input.value).toBe('');
    await vi.waitFor(() => expect(chat.getReadyAttachments()).toHaveLength(1));
    expect(chat.getReadyAttachments()[0].name).toBe('only.txt');
  });

  it('marks unlinked project files and changed protocols without reading unlinked files or spamming toasts', async () => {
    const invoke = vi.fn(async () => ({
      success: true,
      data: new TextEncoder().encode('body'),
    }));
    const { chat, refs, configManager, protocols, input } = createHarness(invoke);

    input.value = 'Check old refs';
    refs.add('alpha');
    chat.handleComposerFiles([
      {
        name: 'notes.txt',
        projectFile: { key: 'notes.txt', name: 'notes.txt', folder: '', projectId: 'p1', projectName: 'Study' },
      },
    ]);
    await vi.waitFor(() => expect(chat.getReadyAttachments()).toHaveLength(1));
    await chat.sendMessage();

    // Unlink project and change protocol version before recalling
    configManager.config.chat.workspaceProjects = [];
    protocols[0].version = '2.0';
    invoke.mockClear();
    chat.showNotification.mockClear();

    chat.browseHistoryUp();
    expect(input.value).toBe('Check old refs');
    expect(invoke).not.toHaveBeenCalled();
    expect(refs.bar.querySelector('.protocol-chip.invalid')).not.toBeNull();
    expect(chat.pendingAttachments).toHaveLength(1);
    expect(chat.pendingAttachments[0].status).toBe('error');
    expect(chat.pendingAttachments[0].error).toBe('Link the project to attach this file.');
    expect(chat.showNotification).not.toHaveBeenCalled();
  });

  it('exits history browsing when the user edits recalled @ chips or resets the chat', async () => {
    const invoke = vi.fn(async () => ({
      success: true,
      data: new TextEncoder().encode('body'),
    }));
    const { chat, refs, input } = createHarness(invoke);

    input.value = 'Prompt one';
    refs.add('alpha');
    chat.handleComposerFiles([
      {
        name: 'notes.txt',
        projectFile: { key: 'notes.txt', name: 'notes.txt', folder: '', projectId: 'p1', projectName: 'Study' },
      },
    ]);
    await vi.waitFor(() => expect(chat.getReadyAttachments()).toHaveLength(1));
    await chat.sendMessage();

    // Removing a recalled protocol chip commits the edit and exits browse mode
    input.value = 'original';
    chat.browseHistoryUp();
    expect(chat.messageHistory.isBrowsing).toBe(true);
    refs.bar.querySelector('.protocol-remove').click();
    expect(chat.messageHistory.isBrowsing).toBe(false);
    expect([...refs.draft.keys()]).toEqual([]);

    // Removing a recalled file chip also exits browse mode
    chat.browseHistoryUp();
    expect(chat.messageHistory.isBrowsing).toBe(true);
    await vi.waitFor(() => expect(chat.pendingAttachments).toHaveLength(1));
    chat.removePendingAttachment(chat.pendingAttachments[0].id);
    expect(chat.messageHistory.isBrowsing).toBe(false);

    // Resetting chat display exits browse mode
    chat.browseHistoryUp();
    expect(chat.messageHistory.isBrowsing).toBe(true);
    chat.resetChatDisplay();
    expect(chat.messageHistory.isBrowsing).toBe(false);
  });

  it('ignores stale file loads from skipped history entries and completes in-flight draft loads', async () => {
    const pendingResolvers = new Map();
    const invoke = vi.fn(
      (_, _projectId, key) =>
        new Promise(resolve => {
          pendingResolvers.set(key, resolve);
        })
    );
    const { chat, configManager, input } = createHarness(invoke);

    configManager.addChatMessage('With slow file', 'user', null, false, [], {
      projectFileReferences: [{ key: 'slow.txt', name: 'slow.txt', folder: '', projectId: 'p1', projectName: 'Study' }],
    });
    configManager.addChatMessage('No files', 'user');

    // Start with an in-flight draft attachment
    input.value = 'Draft with file';
    chat.handleComposerFiles([
      {
        name: 'draft.txt',
        projectFile: { key: 'draft.txt', name: 'draft.txt', folder: '', projectId: 'p1', projectName: 'Study' },
      },
    ]);
    expect(chat.pendingAttachments[0].status).toBe('processing');

    // Browse up to 'No files', then to 'With slow file', then back to 'No files'
    chat.browseHistoryUp();
    chat.browseHistoryUp();
    expect(chat.pendingAttachments).toHaveLength(1);
    expect(chat.pendingAttachments[0].name).toBe('slow.txt');

    chat.browseHistoryDown();
    expect(chat.pendingAttachments).toEqual([]);

    // Resolve slow.txt late -> must be ignored without polluting 'No files' or notifying
    pendingResolvers.get('slow.txt')({ success: false });
    // Resolve draft.txt while still browsing -> finishes in background
    pendingResolvers.get('draft.txt')({ success: true, data: new TextEncoder().encode('draft content') });
    await vi.waitFor(() => expect(chat.messageHistory.originalDraftState.attachments[0].status).toBe('ready'));

    expect(chat.pendingAttachments).toEqual([]);
    expect(chat.showNotification).not.toHaveBeenCalled();

    // Cancel browsing -> draft.txt comes back already ready!
    chat.cancelHistoryBrowsing();
    expect(input.value).toBe('Draft with file');
    expect(chat.pendingAttachments).toHaveLength(1);
    expect(chat.pendingAttachments[0].status).toBe('ready');
    expect(chat.pendingAttachments[0].textContent).toBe('draft content');
  });

  it('persists @protocol and @file recall across app restarts and WorkspaceConversation.startFresh()', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cx-history-restart-'));
    const sender = { id: 'ws-chat-sender', isDestroyed: () => false };
    workspaceHostManager.workspaces.set('workspace_host_1_1', {
      workspaceId: 'workspace_host_1_1',
      chatView: { webContents: sender },
    });
    const registry = new Map();
    const configStore = new ConfigStore(dir);
    const sessionStore = new WorkspaceChatSessionStore({
      storageFilePath: join(dir, 'workspace-chat-sessions.json'),
    });
    const sessionIpc = {
      invoke: async (channel, ...args) => {
        if (channel === 'workspace-chat:sessions:save') {
          const saved = await sessionStore.saveSession(args[0]);
          return { success: true, session: saved };
        }
        if (channel === 'workspace-chat:sessions:get') {
          const session = await sessionStore.getSession(args[0], args[1]);
          return { success: Boolean(session), session };
        }
        return { success: false };
      },
    };
    const prevElectronAPI = window.electronAPI;
    window.electronAPI = {
      saveConfigData: async payload => ({ success: true, ...(await configStore.save(registry, sender, payload)) }),
      loadConfigData: async () => ({ success: true, ...(await configStore.load(registry, sender)) }),
    };

    try {
      const invoke = vi.fn(async (_, projectId, key) => ({
        success: true,
        data: new TextEncoder().encode(`reloaded:${projectId}:${key}`),
      }));

      // --- Run 1: user has an older legacy pre-separator message without @ metadata, then sends a new @ message ---
      const run1 = createHarness(invoke);
      run1.configManager.config.llm.autoSave = true;
      run1.configManager.saveChatCheckpoint = ConfigManager.prototype.saveChatCheckpoint;
      run1.configManager.writeChatCheckpoint = ConfigManager.prototype.writeChatCheckpoint;
      run1.configManager.config.chat.history = [
        { id: 'legacy-1', sender: 'user', message: 'Legacy prompt without mentions', timestamp: '2026-01-01T00:00:00Z' },
        { id: 'sep-1', sender: 'system', message: '--- CONVERSATION_SEPARATOR ---', timestamp: '2026-01-01T00:01:00Z' },
      ];

      run1.input.value = 'Analyze with references';
      run1.refs.add('alpha');
      run1.chat.handleComposerFiles([
        {
          name: 'notes.txt',
          projectFile: {
            key: 'docs/notes.txt',
            name: 'notes.txt',
            folder: 'docs',
            projectId: 'p1',
            projectName: 'Study',
          },
        },
      ]);
      await vi.waitFor(() => expect(run1.chat.getReadyAttachments()).toHaveLength(1));
      await run1.chat.sendMessage();

      // Persist session & checkpoint as WorkspaceChatHost does before app quit
      const conv = new WorkspaceConversation();
      const currentMsgs = run1.configManager.getChatHistory().slice(2);
      conv.projects = [{ id: 'p1', name: 'Study' }];
      conv.markDirty(run1.configManager.config.chat, { mode: 'active', windowIds: [], bindings: [] });
      await conv.save(sessionIpc, {
        messages: currentMsgs,
        projects: conv.projects,
        scope: { mode: 'active', windowIds: [], genomeNames: [] },
        checkpointId: run1.configManager.config.chat.pendingCheckpointId,
      });
      conv.acknowledge(run1.configManager.config.chat, run1.configManager.config.chat.pendingCheckpointId);
      await run1.configManager.writeChatCheckpoint();

      // --- Run 2: app restarts! Load config from disk and run WorkspaceConversation.startFresh() ---
      document.body.innerHTML = '';
      const run2 = createHarness(invoke);
      run2.configManager.config.llm.autoSave = true;
      run2.configManager.saveChatCheckpoint = ConfigManager.prototype.saveChatCheckpoint;
      run2.configManager.writeChatCheckpoint = ConfigManager.prototype.writeChatCheckpoint;
      await run2.configManager.loadFromMainConfig();
      await WorkspaceConversation.startFresh(run2.configManager, sessionIpc);

      // startFresh() archived the Run 1 session and cleared it from chat.history, leaving only legacy history
      expect(run2.configManager.getChatHistory().map(m => m.id)).toEqual(['legacy-1', 'sep-1']);
      expect(run2.configManager.getPromptHistory()).toHaveLength(1);

      // Re-link default project as WorkspaceProjectPicker does on startup
      run2.configManager.config.chat.workspaceProjects = [{ id: 'p1', name: 'Study' }];
      invoke.mockClear();

      // ArrowUp #1 in the fresh chat immediately after restart restores Run 1 prompt WITH @protocol and @file!
      run2.chat.browseHistoryUp();
      expect(run2.input.value).toBe('Analyze with references');
      expect([...run2.refs.draft.keys()]).toEqual(['alpha']);
      expect(invoke).toHaveBeenCalledWith('workspace-chat:project-files', 'p1', 'docs/notes.txt', false);
      await vi.waitFor(() => expect(run2.chat.getReadyAttachments()).toHaveLength(1));
      expect(run2.chat.getReadyAttachments()[0].textContent).toBe('reloaded:p1:docs/notes.txt');

      // ArrowUp #2 moves back to the older legacy message (clearing @ chips)
      run2.chat.browseHistoryUp();
      expect(run2.input.value).toBe('Legacy prompt without mentions');
      expect([...run2.refs.draft.keys()]).toEqual([]);
      expect(run2.chat.pendingAttachments).toEqual([]);

      // Loading a saved session puts that session's @ prompts first while keeping other promptHistory entries
      const reloadedSession = await sessionStore.getSession(conv.id);
      run2.configManager.addChatMessage('Later prompt', 'user', null, false, [run2.refs.reference(run2.protocols[1])]);
      run2.configManager.setChatHistory(reloadedSession.messages);
      run2.chat.exitHistoryBrowsing();

      run2.chat.browseHistoryUp();
      expect(run2.input.value).toBe('Analyze with references');
      expect([...run2.refs.draft.keys()]).toEqual(['alpha']);

      run2.chat.browseHistoryUp();
      expect(run2.input.value).toBe('Later prompt');
      expect([...run2.refs.draft.keys()]).toEqual(['beta']);
    } finally {
      workspaceHostManager.workspaces.delete('workspace_host_1_1');
      if (prevElectronAPI === undefined) delete window.electronAPI;
      else window.electronAPI = prevElectronAPI;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('backfills promptHistory from archived messages on startFresh and skips benchmark messages', async () => {
    const invoke = vi.fn(async () => ({
      success: true,
      data: new TextEncoder().encode('body'),
    }));
    const { chat, refs, configManager, protocols, input } = createHarness(invoke);

    // Simulate a pre-upgrade checkpoint with no promptHistory yet
    const protoRef = refs.reference(protocols[0]);
    const fileRef = { key: 'f1', name: 'gene.gb', folder: '', projectId: 'p1', projectName: 'Study' };
    configManager.config.chat.workspaceSessionId = 'ws_prev';
    configManager.config.chat.sessionRevision = 1;
    configManager.config.chat.history = [
      {
        id: 'u1',
        sender: 'user',
        message: 'Pre-upgrade @ prompt',
        timestamp: '2026-01-02T00:00:00Z',
        metadata: { protocolReferences: [protoRef], projectFileReferences: [fileRef] },
      },
    ];
    delete configManager.config.chat.promptHistory;

    await WorkspaceConversation.startFresh(configManager, {
      invoke: async () => ({
        session: {
          id: 'ws_prev',
          revision: 1,
          messages: configManager.config.chat.history,
          projects: [{ id: 'p1', name: 'Study' }],
          scope: { mode: 'active', windowIds: [] },
        },
      }),
    });

    expect(configManager.getChatHistory()).toEqual([]);
    expect(configManager.getPromptHistory()).toHaveLength(1);
    configManager.config.chat.workspaceProjects = [{ id: 'p1', name: 'Study' }];

    chat.browseHistoryUp();
    expect(input.value).toBe('Pre-upgrade @ prompt');
    expect([...refs.draft.keys()]).toEqual(['alpha']);
    expect(chat.pendingAttachments).toHaveLength(1);
    expect(chat.pendingAttachments[0].name).toBe('gene.gb');

    // Benchmark turns must not pollute promptHistory
    chat.isBenchmarkMode = () => true;
    chat.addMessageToChat('Benchmark prompt', 'user');
    expect(configManager.getPromptHistory().map(item => item.message)).toEqual(['Pre-upgrade @ prompt']);
  });
});
