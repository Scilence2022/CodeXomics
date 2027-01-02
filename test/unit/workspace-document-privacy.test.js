// @vitest-environment node
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
const require = createRequire(import.meta.url);
const { readWorkspaceDocumentTab, INTERNAL_DOCUMENT_ERROR } = require('../../src/main/document-reader');
const { registerWorkspaceChatIpcHandlers } = require('../../src/main/ipc-workspace-chat');
const manager = require('../../src/main/workspace-host-manager');
const Transcript = require('../../src/renderer/modules/chat/services/ConversationTranscriptService');

const secret = 'UNSHARED_PRIVATE_FIXTURE_TEXT';
const ids = [];
afterEach(() => {
  for (const id of ids.splice(0)) manager.workspaces.delete(id);
});

function document(id, kind) {
  return {
    id,
    contextId: 'document-' + id,
    title: secret,
    kind,
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      getURL: vi.fn(() => 'https://example.invalid/synthetic'),
      executeJavaScript: vi.fn().mockResolvedValue(secret),
      session: { fetch: vi.fn() },
    },
  };
}

function host(number, docs) {
  const workspaceId = 'workspace_host_' + number + '_fixture';
  const sender = new EventEmitter();
  sender.isDestroyed = () => false;
  sender.send = vi.fn();
  const result = {
    workspaceId,
    agentReady: true,
    viewIds: [],
    chatView: { webContents: sender },
    window: { getTitle: () => secret, isDestroyed: () => false },
    documents: new Map(docs.map(doc => [doc.id, doc])),
    activeDocumentId: docs[0]?.id,
    stripOrder: docs.map(doc => doc.id),
  };
  manager.workspaces.set(workspaceId, result);
  ids.push(workspaceId);
  return result;
}
function handlers() {
  const calls = new Map();
  registerWorkspaceChatIpcHandlers({
    ipcMain: { handle: (name, fn) => calls.set(name, fn) },
    windowRegistry: new Map(),
    toolGateway: {},
    sessionStore: {},
  });
  return (host, channel, data) => calls.get(channel)({ sender: host.chatView.webContents }, data);
}

describe('workspace internal document privacy', () => {
  it.each([
    'svg',
    'image',
    'actions',
    'project',
    'knowledge',
    'research',
    'circos',
    'settings',
    'skills',
    'protein',
    'gel',
    'markers',
    'enzymes',
    'new-panel',
  ])('does not read %s UI, title, URL or DOM even via direct reader', async kind => {
    const doc = document('private', kind);
    const result = await readWorkspaceDocumentTab(doc, { search: secret, maxChars: 1000 });
    expect(result).toMatchObject({ id: doc.contextId, metadataOnly: true });
    if (kind === 'circos') {
      expect(result).toMatchObject({ kind: 'circular', title: 'Circular Genome Plotter' });
      expect(JSON.stringify(result)).not.toMatch(/circos/i);
    }
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(doc.webContents.getURL).not.toHaveBeenCalled();
    expect(doc.webContents.executeJavaScript).not.toHaveBeenCalled();
    expect(doc.webContents.session.fetch).not.toHaveBeenCalled();
  });

  it.each(['svg', 'image'])('limits on-demand %s pixels to the pinned visible preview', async kind => {
    const preview = document('preview', kind);
    const other = document('other', 'project');
    const workspace = host(35, [preview, other]);
    const call = handlers();
    preview.isVisible = () => true;
    preview.webContents.mainFrame = { url: new URL('../../src/svg-viewer.html', import.meta.url).href };
    const pixels = { width: 20, height: 10, imageData: 'synthetic' };
    const capture = preview.webContents.executeJavaScript.mockResolvedValue(pixels);
    const observe = id => call(workspace, 'workspace-chat:observe-preview', id);
    const begin = scope => call(workspace, 'workspace-chat:begin-turn', scope);

    const excluded = await begin({ mode: 'selected', windowIds: [other.contextId] });
    expect((await observe(excluded.turnId)).success).toBe(false);
    const turn = await begin({ mode: 'all' });
    expect(turn.previewDocumentId).toBe(preview.contextId);
    expect(JSON.stringify(turn)).not.toContain(secret);
    expect((await call(workspace, 'read-document', { documentId: preview.contextId })).success).toBe(false);
    expect(capture).not.toHaveBeenCalled();
    expect(await observe(turn.turnId)).toMatchObject({ success: true, ...pixels });
    expect(capture).toHaveBeenCalledWith('window.captureVisibleGraphic()');

    capture.mockImplementationOnce(() => {
      workspace.activeDocumentId = other.id;
      return pixels;
    });
    expect(await observe(turn.turnId)).toMatchObject({ success: false });
    expect((await observe(turn.turnId)).success).toBe(false);
    expect(other.webContents.executeJavaScript).not.toHaveBeenCalled();
    workspace.activeDocumentId = preview.id;
    preview.webContents.mainFrame.url = 'https://example.invalid/svg-viewer.html';
    expect((await observe(turn.turnId)).success).toBe(false);
    expect(capture).toHaveBeenCalledTimes(2);
    await call(workspace, 'workspace-chat:end-turn', turn.turnId);
    expect((await observe(turn.turnId)).success).toBe(false);
  });

  it('allows citation excerpts but refuses a non-external citation navigation', async () => {
    const doc = document('citation', 'citation');
    doc.webContents.executeJavaScript.mockResolvedValue('Public fixture excerpt');
    const result = await readWorkspaceDocumentTab(doc);
    expect(result).toMatchObject({ kind: 'citation', text: 'Public fixture excerpt' });
    doc.webContents.executeJavaScript.mockClear();
    doc.webContents.getURL.mockReturnValue('file:///synthetic-internal.html');
    const blocked = await readWorkspaceDocumentTab(doc);
    expect(blocked.text).toBeUndefined();
    expect(doc.webContents.executeJavaScript).not.toHaveBeenCalled();
  });

  it('protects active, selected and all scopes, direct reads and agent labels', async () => {
    const privateDoc = document('private', 'actions');
    const otherDoc = document('project', 'project');
    const owner = host(31, [privateDoc]);
    const other = host(32, [otherDoc]);
    const call = handlers();
    const state = await call(owner, 'workspace-chat:get-state');
    expect(state.windows.find(w => w.windowId === privateDoc.contextId)).toMatchObject({
      title: 'Molecular Actions',
      metadataOnly: true,
    });
    expect(state.agents.find(a => a.id === other.workspaceId).name).toContain('Project Manager');
    expect(JSON.stringify(state)).not.toContain(secret);

    for (const scope of [
      { mode: 'active' },
      { mode: 'selected', windowIds: [privateDoc.contextId] },
      { mode: 'all' },
    ]) {
      const turn = await call(owner, 'workspace-chat:begin-turn', scope);
      expect(turn.success).toBe(true);
      expect(turn.documentContext).toContainEqual({
        id: privateDoc.contextId,
        kind: 'actions',
        title: 'Molecular Actions',
        metadataOnly: true,
      });
      expect(JSON.stringify(turn)).not.toContain(secret);
      expect(await call(owner, 'read-document', { documentId: privateDoc.contextId })).toEqual({
        success: false,
        error: INTERNAL_DOCUMENT_ERROR,
      });
      expect(
        await call(owner, 'read-document', { documentId: privateDoc.contextId, filePath: '/synthetic/private.txt' })
      ).toMatchObject({ success: false, error: INTERNAL_DOCUMENT_ERROR });
      await call(owner, 'workspace-chat:end-turn', turn.turnId);
    }
    expect(await call(owner, 'read-document', {})).toMatchObject({ success: false, error: INTERNAL_DOCUMENT_ERROR });
    expect(await call(owner, 'read-document', { documentId: otherDoc.contextId })).toMatchObject({ success: false });
    expect(privateDoc.webContents.executeJavaScript).not.toHaveBeenCalled();
    expect(otherDoc.webContents.executeJavaScript).not.toHaveBeenCalled();
  });

  it('does not widen a pinned citation scope on focus changes or guessed IDs', async () => {
    const one = document('one', 'citation');
    one.title = 'First fixture';
    one.webContents.executeJavaScript.mockResolvedValue('Public one');
    const two = document('two', 'citation');
    two.title = 'Other fixture';
    two.webContents.executeJavaScript.mockResolvedValue('Public two');
    const owner = host(33, [one, two]);
    const other = host(34, [document('remote', 'citation')]);
    const call = handlers();
    const active = await call(owner, 'workspace-chat:begin-turn', { mode: 'active' });
    expect(active.targetIds).toEqual([one.contextId]);
    owner.activeDocumentId = two.id;
    expect(await call(owner, 'read-document', { documentId: two.contextId })).toMatchObject({ success: false });
    expect(await call(owner, 'read-document', { documentId: other.documents.get('remote').contextId })).toMatchObject({
      success: false,
    });
    expect(await call(owner, 'read-document', {})).toMatchObject({ success: true, text: 'Public one' });
    expect(two.webContents.executeJavaScript).not.toHaveBeenCalled();
    const replacement = document('one', 'citation');
    owner.documents.set(one.id, replacement);
    expect(await call(owner, 'read-document', { documentId: one.contextId })).toMatchObject({ success: false });
    expect(replacement.webContents.executeJavaScript).not.toHaveBeenCalled();
  });

  it('re-sanitizes stale internal context before constructing provider messages', () => {
    const transcript = new Transcript(null, {
      activeTurnTarget: {
        documentContext: [
          { id: 'document-private', kind: 'actions', title: secret, text: secret, url: secret, form: secret },
          { id: 'document-unknown', kind: secret, title: secret, text: secret },
          { id: 'document-citation', kind: 'citation', title: 'Public fixture', text: 'Public excerpt' },
        ],
      },
    });
    const message = transcript.createTurnStartMessage('Summarize the available context');
    expect(message.content).not.toContain(secret);
    expect(message.content).toContain('metadata only');
    expect(message.content).toContain('Molecular Actions');
    expect(message.content).toContain('Public excerpt');
  });
});
