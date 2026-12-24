// @vitest-environment node
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { registerWorkspaceChatIpcHandlers } = require('../../src/main/ipc-workspace-chat');
const hosts = require('../../src/main/workspace-host-manager');
const Transcript = require('../../src/renderer/modules/chat/services/ConversationTranscriptService');

const PRIVATE_TITLE = 'Private-title-sentinel';
const PRIVATE_BODY = 'Private-body-sentinel';
const PRIVATE_URL = 'Private-url-sentinel';

function fakeView({ windowId, workspaceId, title = 'Fixture' } = {}) {
  const webContents = new EventEmitter();
  webContents.send = vi.fn();
  webContents.isDestroyed = () => false;
  return {
    windowId,
    workspaceId,
    webContents,
    isDestroyed: () => false,
    isVisible: () => true,
    isFocused: () => false,
    getTitle: () => title,
  };
}

function createHost(workspaceId, windowId) {
  return {
    workspaceId,
    window: fakeView(),
    viewIds: [windowId],
    activeViewId: windowId,
    documents: new Map(),
    stripOrder: [windowId],
    chatView: fakeView(),
    agentReady: true,
  };
}

function assertNoPrivateValue(value) {
  const text = JSON.stringify(value);
  expect(text).not.toContain(PRIVATE_TITLE);
  expect(text).not.toContain(PRIVATE_BODY);
  expect(text).not.toContain(PRIVATE_URL);
}

describe('Workspace AI cross-host context and private workbench boundary', () => {
  it('pins a visible internal document distinctly from its owner, never reads content, and rejects stale selection', async () => {
    const a = createHost('workspace_host_9001_fixture', 'fixture-window-a');
    const b = createHost('workspace_host_9002_fixture', 'fixture-window-b');
    const wa = fakeView({ workspaceId: a.workspaceId, windowId: a.activeViewId, title: 'Identical label' });
    const wb = fakeView({ workspaceId: b.workspaceId, windowId: b.activeViewId, title: 'Identical label' });
    const doc = {
      id: 42,
      contextId: 'document-private-fixture',
      title: PRIVATE_TITLE,
      kind: 'project',
      url: PRIVATE_URL,
      source: wa,
      workspace: a,
      isDestroyed: () => false,
      webContents: { executeJavaScript: vi.fn().mockResolvedValue(PRIVATE_BODY), getURL: vi.fn(() => PRIVATE_URL) },
    };
    a.documents.set(doc.id, doc);
    a.activeDocumentId = doc.id;
    a.stripOrder.push(doc.id);

    const handlers = new Map();
    const registry = new Map([
      [wa.windowId, { window: wa, status: 'registered' }],
      [wb.windowId, { window: wb, status: 'registered' }],
    ]);
    const gateway = { sendToWindow: vi.fn() };
    registerWorkspaceChatIpcHandlers({
      ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
      toolGateway: gateway,
      windowRegistry: registry,
      sessionStore: {},
    });
    const invoke = (host, channel, data) => handlers.get(channel)({ sender: host.chatView.webContents }, data);
    for (const host of [a, b]) hosts.workspaces.set(host.workspaceId, host);
    hosts.viewHandles.set(wa.windowId, wa);
    hosts.viewHandles.set(wb.windowId, wb);

    try {
      const state = await invoke(a, 'workspace-chat:get-state');
      expect(state.activeWindowId).toBe(doc.contextId);
      expect(state.activeContext).toMatchObject({
        contextId: doc.contextId,
        kind: 'document',
        workspaceId: a.workspaceId,
        ownerWindowId: wa.windowId,
        ownerStatus: 'available',
        status: 'not_queried',
      });
      expect(state.windows.find(w => w.windowId === wb.windowId)).toBeDefined();
      const peer = await invoke(b, 'workspace-chat:get-state');
      expect(peer.activeWindowId).toBe(wb.windowId);
      assertNoPrivateValue(state);
      assertNoPrivateValue(peer);

      const active = await invoke(a, 'workspace-chat:begin-turn', { mode: 'active' });
      expect(active.targetIds).toEqual([doc.contextId]);
      expect(active.documentContext).toEqual([
        expect.objectContaining({ id: doc.contextId, kind: 'project', title: 'Project Manager', metadataOnly: true }),
      ]);
      expect(active.documentContext[0]).not.toHaveProperty('text');
      assertNoPrivateValue(active);
      const denied = await invoke(a, 'read-document', { documentId: doc.contextId });
      expect(denied).toMatchObject({ success: false, error: expect.stringMatching(/metadata only/i) });
      expect(doc.webContents.executeJavaScript).not.toHaveBeenCalled();
      expect(doc.webContents.getURL).not.toHaveBeenCalled();
      expect(gateway.sendToWindow).not.toHaveBeenCalled();
      await invoke(a, 'workspace-chat:end-turn', active.turnId);

      const all = await invoke(a, 'workspace-chat:begin-turn', { mode: 'all' });
      expect(all.targetIds).toEqual(expect.arrayContaining([wa.windowId, wb.windowId, doc.contextId]));
      expect(all.documentContext[0]).toMatchObject({ metadataOnly: true });
      assertNoPrivateValue(all);
      expect(doc.webContents.executeJavaScript).not.toHaveBeenCalled();
      await invoke(a, 'workspace-chat:end-turn', all.turnId);

      // Move the document to B. The context ID does not become the hidden owner,
      // and its remembered origin remains A rather than B's same-named tab.
      a.documents.delete(doc.id);
      a.activeDocumentId = null;
      a.stripOrder = [wa.windowId];
      b.documents.set(doc.id, doc);
      b.activeDocumentId = doc.id;
      b.stripOrder.push(doc.id);
      doc.workspace = b;
      const moved = await invoke(b, 'workspace-chat:get-state');
      expect(moved.activeWindowId).toBe(doc.contextId);
      expect(moved.activeContext).toMatchObject({
        contextId: doc.contextId,
        workspaceId: b.workspaceId,
        ownerWindowId: wa.windowId,
        ownerStatus: 'out_of_scope',
        status: 'not_queried',
      });
      assertNoPrivateValue(moved);

      const selected = await invoke(b, 'workspace-chat:begin-turn', {
        mode: 'selected',
        windowIds: [wb.windowId],
      });
      expect(selected.targetIds).toEqual([wb.windowId]);
      expect(selected.activeContext.status).toBe('out_of_scope');
      expect(selected.documentContext).toEqual([]);
      await invoke(b, 'workspace-chat:end-turn', selected.turnId);
      expect(await invoke(b, 'workspace-chat:begin-turn', { mode: 'selected', windowIds: [] })).toMatchObject({
        success: false,
      });

      hosts.viewHandles.delete(wa.windowId);
      registry.delete(wa.windowId);
      const withoutOwner = await invoke(b, 'workspace-chat:get-state');
      expect(withoutOwner.activeContext).toMatchObject({
        contextId: doc.contextId,
        ownerWindowId: null,
        ownerStatus: 'unavailable',
      });

      b.documents.delete(doc.id);
      b.activeDocumentId = null;
      b.stripOrder = [wb.windowId];
      const stale = await invoke(a, 'workspace-chat:begin-turn', {
        mode: 'selected',
        windowIds: [doc.contextId],
      });
      expect(stale).toMatchObject({ success: false });
      const unknown = await handlers.get('workspace-chat:get-state')({ sender: fakeView().webContents });
      expect(unknown).toMatchObject({ success: false });
      expect(gateway.sendToWindow).not.toHaveBeenCalled();
    } finally {
      hosts.workspaces.delete(a.workspaceId);
      hosts.workspaces.delete(b.workspaceId);
      hosts.viewHandles.delete(wa.windowId);
      hosts.viewHandles.delete(wb.windowId);
    }
  });

  it('re-sanitizes malformed internal metadata before a user message reaches the model', () => {
    const fixture = {
      id: 'document-fixture',
      kind: 'project',
      title: PRIVATE_TITLE,
      text: PRIVATE_BODY,
      url: PRIVATE_URL,
      metadataOnly: true,
      forms: { field: PRIVATE_BODY },
    };
    const transcript = new Transcript({}, { activeTurnTarget: { documentContext: [fixture] } });
    const message = transcript.createTurnStartMessage('Describe the current tab.');
    expect(message.content).toContain('Describe the current tab.');
    expect(message.content).toContain('document-fixture');
    expect(message.content).toContain('Project Manager');
    assertNoPrivateValue(message);
  });
});
