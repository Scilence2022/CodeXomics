// Cross-boundary regression fixtures use only synthetic labels and metadata.
// No provider requests, scientific inputs, or actual workbench execution.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import ChatDebugReport from '../../src/renderer/modules/chat/services/ChatDebugReport.js';
const require = createRequire(import.meta.url);

const hostManager = require('../../src/main/workspace-host-manager');
const { registerWorkspaceChatIpcHandlers } = require('../../src/main/ipc-workspace-chat');
const Transcript = require('../../src/renderer/modules/chat/services/ConversationTranscriptService');
const Workspace = require('../../src/renderer/modules/actions/workspace/ActionWorkspace');
const { createAgentLoopHarness } = require('../helpers/agent-loop-harness');
require('../../src/renderer/modules/actions/ActionReview');

const marker = 'QA_PRIVATE_FIXTURE_DO_NOT_FORWARD';
const hostIds = [];
afterEach(() => {
  for (const id of hostIds.splice(0)) hostManager.workspaces.delete(id);
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function setupWorkspace() {
  const ipc = new Map();
  const sender = new EventEmitter();
  sender.send = vi.fn();
  sender.isDestroyed = () => false;
  const workbench = {
    id: 'qa-workbench',
    contextId: 'document-qa-workbench',
    title: marker,
    kind: 'actions',
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      getURL: vi.fn(() => 'https://example.invalid/' + marker),
      executeJavaScript: vi.fn(async () => marker),
      session: { fetch: vi.fn() },
    },
  };
  const citation = {
    ...workbench,
    id: 'qa-citation',
    contextId: 'document-qa-citation',
    kind: 'citation',
    title: 'Public fixture',
    webContents: {
      ...workbench.webContents,
      getURL: vi.fn(() => 'https://example.invalid/public'),
      executeJavaScript: vi.fn(async () => 'Public text'),
    },
  };
  const owner = {
    workspaceId: 'workspace_host_91_qa_fixture',
    agentReady: true,
    viewIds: [],
    chatView: { webContents: sender },
    window: { getTitle: () => marker, isDestroyed: () => false },
    documents: new Map([
      [workbench.id, workbench],
      [citation.id, citation],
    ]),
    activeDocumentId: workbench.id,
    stripOrder: [workbench.id, citation.id],
  };
  hostIds.push(owner.workspaceId);
  hostManager.workspaces.set(owner.workspaceId, owner);
  registerWorkspaceChatIpcHandlers({
    ipcMain: { handle: (name, fn) => ipc.set(name, fn) },
    windowRegistry: new Map(),
    toolGateway: {},
    sessionStore: {},
  });
  return { owner, workbench, citation, call: (name, data) => ipc.get(name)({ sender }, data) };
}

function buildDebugContainer() {
  const container = document.createElement('div');
  container.id = 'chatMessages';
  container.innerHTML = `<div class="message user-message"><div class="message-content"><div class="message-text" data-selectable-text>Check status.</div></div></div>
    <div class="message assistant-message thinking-process thinking-completed activity-collapsed">
      <div class="message-content"><div class="message-text">
        <div class="thinking-header"><span class="activity-summary">· 1 round · 1 tool</span></div>
        <div class="thinking-content"><details class="activity-round"><summary class="activity-round-summary">Round 1 · get_working_directory</summary>
          <div class="activity-round-body">${marker}</div></details></div>
      </div></div></div>`;
  document.body.append(container);
  return container;
}

describe('reviewer QA: metadata boundaries in composition', () => {
  it('pins a protected tab across focus changes and re-sanitizes its scope before prompt/copy', async () => {
    const { owner, workbench, citation, call } = setupWorkspace();
    const turn = await call('workspace-chat:begin-turn', { mode: 'active' });
    expect(turn.success).toBe(true);
    expect(turn.targetIds).toEqual([workbench.contextId]);
    expect(turn.documentContext).toEqual([
      { id: workbench.contextId, kind: 'actions', title: 'Molecular Actions', metadataOnly: true },
    ]);
    owner.activeDocumentId = citation.id;
    expect(await call('read-document', { documentId: citation.contextId })).toMatchObject({ success: false });
    expect(await call('read-document', { documentId: workbench.contextId })).toMatchObject({ success: false });
    expect(workbench.webContents.getURL).not.toHaveBeenCalled();
    expect(workbench.webContents.executeJavaScript).not.toHaveBeenCalled();
    expect(citation.webContents.executeJavaScript).not.toHaveBeenCalled();

    // A stale checkpoint is untrusted even if its original pinned scope is valid.
    const transcript = new Transcript(null, {
      activeTurnTarget: {
        documentContext: turn.documentContext.map(item => ({ ...item, title: marker, text: marker, form: marker })),
      },
    });
    const prompt = transcript.createTurnStartMessage('Check status.');
    expect(prompt.content).toContain('metadata only');
    expect(prompt.content).not.toContain(marker);

    const { chatManager: chat } = createAgentLoopHarness({ advertisedTools: ['get_working_directory'] });
    chat.clearPendingAttachments = vi.fn();
    chat.startConversation('chatbox');
    const requestId = chat.conversationState.currentRequestId;
    const ledger = chat.createToolExecutionState('Check status', requestId);
    chat.recordToolExecutionState(
      ledger,
      { tool_name: 'get_working_directory', parameters: { label: marker } },
      'queued'
    );
    chat.abortCurrentConversation();
    const container = buildDebugContainer();
    const copied = ChatDebugReport.build(chat, container);
    expect(copied).toContain('Status: cancelled');
    expect(copied).toContain('get_working_directory');
    expect(copied).not.toContain(marker);

    // A late result from the interrupted turn must neither make a new turn
    // complete nor appear as a successful observation in current copy output.
    chat.startConversation('programmatic');
    chat.updateToolExecutionStateRecord(ledger, ledger.records[0].id, {
      status: 'success',
      resultSummary: { label: marker },
    });
    expect(chat.getRuntimeReceipt()).toMatchObject({ status: 'pending', records: [] });
    const next = ChatDebugReport.build(chat, container);
    expect(next).toContain('Status: pending');
    expect(next).not.toMatch(/get_working_directory · reported tool success|QA_PRIVATE_FIXTURE_DO_NOT_FORWARD/);
    await call('workspace-chat:end-turn', turn.turnId);
  });

  it('requires a local dialog decision for a new queue revision and expires stale dialog decisions', async () => {
    vi.useFakeTimers();
    // JSDOM does not implement native dialog behavior. Only close/show wiring
    // is substituted; this exercises review ownership, not execution.
    const savedShow = HTMLDialogElement.prototype.showModal;
    const savedClose = HTMLDialogElement.prototype.close;
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function (value = '') {
      this.returnValue = value;
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
    try {
      const Review = window.ActionReview;
      const manager = {
        getCurrentGenomeSource: () => 'opaque-fixture-id',
        genomeBrowser: { loadedGenomePath: 'private-fixture' },
        actions: [
          {
            type: 'neutral-fixture',
            target: 'item',
            details: 'metadata',
            metadata: { approved: true },
            origin: 'imported',
          },
        ],
        clipboard: null,
      };
      const request = revision =>
        Review.request(manager, {
          revision,
          actions: manager.actions,
          conflicts: [],
          destination: 'synthetic-output',
        });
      const firstRevision = Review.revision(manager);
      const first = request(firstRevision);
      const dialog = document.querySelector('.queue-review');
      expect(dialog.getAttribute('aria-labelledby')).toBe(dialog.querySelector('h3').id);
      expect(dialog.querySelector('.btn-secondary').autofocus).toBe(true);
      dialog.querySelector('.btn-secondary').click();
      await expect(first).resolves.toBe(false);
      expect(document.querySelector('.queue-review')).toBeNull();

      manager.actions[0].details = 'new metadata';
      const secondRevision = Review.revision(manager);
      expect(secondRevision).toBeGreaterThan(firstRevision);
      const second = request(secondRevision);
      expect(document.querySelector('.queue-review h3').textContent).toContain(String(secondRevision));
      await vi.advanceTimersByTimeAsync(30000);
      await expect(second).resolves.toBe(false);
      expect(document.querySelector('.queue-review')).toBeNull();
      expect(manager.actions).toHaveLength(1);
    } finally {
      HTMLDialogElement.prototype.showModal = savedShow;
      HTMLDialogElement.prototype.close = savedClose;
    }
  });

  it('keeps local notebook archive contents distinct from a current conversation copy, and import strips local links', async () => {
    const workspace = Object.create(Workspace.prototype);
    const snapshot = {
      id: 'qa-topic',
      tabs: ['qa-topic'],
      pins: [],
      notes: new Map([['qa-topic', 'Intentionally exported synthetic note']]),
      reports: new Map(),
      trash: new Map([['R1', { privateMarker: marker }]]),
      versions: [],
      history: [{ event: marker }],
      catalogProjectId: marker,
    };
    Object.assign(workspace, {
      topics: [{ id: snapshot.id }],
      reports: new Map(),
      snapshot: vi.fn(async () => snapshot),
      status: vi.fn(),
      download: vi.fn(),
    });
    await workspace.exportArchive();
    const [blob, filename] = workspace.download.mock.calls[0];
    expect(filename).toBe('actions.json');
    const exported = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob);
    });
    expect(exported).toContain('Intentionally exported synthetic note');
    expect(exported).not.toContain(marker);
    const imported = workspace.decode({ ...JSON.parse(exported), catalogProjectId: marker, approved: true });
    expect(imported.catalogProjectId).toBeNull();
    expect(imported.trash.size).toBe(0);
    expect(imported.history).toEqual([]);
    expect(imported.approved).toBeUndefined();
    expect(workspace.snapshot).toHaveBeenCalledTimes(1);

    const { chatManager: chat } = createAgentLoopHarness();
    const copied = ChatDebugReport.build(chat, buildDebugContainer());
    expect(copied).not.toContain('Intentionally exported synthetic note');
    expect(copied).not.toContain(marker);
  });
});
