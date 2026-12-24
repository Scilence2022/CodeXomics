// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const {
  describeActiveContext,
  describeDocumentContext,
  withPinnedMetadata,
} = require('../../src/main/workspace-context-identity');
const { registerWorkspaceChatIpcHandlers } = require('../../src/main/ipc-workspace-chat');
const hostManager = require('../../src/main/workspace-host-manager');

const live = (windowId, extra = {}) => ({ windowId, isDestroyed: () => false, ...extra });

afterEach(() => vi.restoreAllMocks());

describe('workspace context identity is metadata only', () => {
  it('never substitutes the hidden genome when a document is active or destroyed', () => {
    const owner = live('owner');
    const other = live('other');
    const handles = new Map([
      ['owner', owner],
      ['other', other],
    ]);
    const doc = { id: 7, contextId: 'doc-a', source: owner, isDestroyed: () => false };
    const workspace = {
      workspaceId: 'host-a',
      activeViewId: 'other',
      viewIds: ['owner', 'other'],
      activeDocumentId: 7,
      documents: new Map([[7, doc]]),
    };
    const lookup = id => handles.get(id);
    expect(describeActiveContext(workspace, lookup)).toMatchObject({
      contextId: 'doc-a',
      kind: 'document',
      ownerWindowId: 'owner',
      ownerStatus: 'available',
      status: 'not_queried',
    });
    doc.isDestroyed = () => true;
    expect(describeActiveContext(workspace, lookup)).toMatchObject({
      contextId: null,
      kind: 'document',
      status: 'unavailable',
    });
    workspace.activeDocumentId = null;
    expect(describeActiveContext(workspace, lookup)).toMatchObject({
      contextId: 'other',
      kind: 'genome',
      status: 'not_queried',
    });
  });

  it('distinguishes detached and replaced owner handles without using names or file paths', () => {
    const owner = live('owner', { title: 'duplicate label', filePath: '/private/hidden' });
    const doc = { id: 1, contextId: 'doc-b', source: owner, isDestroyed: () => false };
    const detached = { workspaceId: 'host-b', viewIds: [], activeDocumentId: 1, documents: new Map([[1, doc]]) };
    const result = describeDocumentContext(detached, doc, () => owner, true);
    expect(result).toMatchObject({
      ownerWindowId: 'owner',
      ownerStatus: 'out_of_scope',
      metadataStatus: 'not_queried',
    });
    expect(JSON.stringify(result)).not.toMatch(/hidden|duplicate label/);
    const replacement = live('owner');
    expect(describeDocumentContext(detached, doc, () => replacement, true)).toMatchObject({
      ownerWindowId: null,
      ownerStatus: 'unavailable',
    });
  });

  it('marks only exact pinned IDs in scope without querying or modifying inventory', () => {
    const rows = [
      { windowId: 'A', title: 'same', metadataStatus: 'not_queried' },
      { windowId: 'B', title: 'same', metadataStatus: 'out_of_scope' },
    ];
    const pinned = withPinnedMetadata(rows, ['B']);
    expect(pinned.map(r => [r.windowId, r.metadataStatus])).toEqual([
      ['A', 'out_of_scope'],
      ['B', 'not_queried'],
    ]);
    expect(rows[0].metadataStatus).toBe('not_queried');
  });

  it('fails closed for an unrecognized sender and uses exact active document identity in the real metadata IPC', async () => {
    const handlers = new Map();
    const sender = {};
    const owner = live('owner', { webContents: { getTitle: () => 'same' } });
    const other = live('other', { webContents: { getTitle: () => 'same' } });
    const doc = {
      id: 7,
      contextId: 'doc-a',
      title: 'Generic document',
      kind: 'tool',
      source: owner,
      isDestroyed: () => false,
      webContents: {},
    };
    const workspace = {
      workspaceId: 'fixture-host',
      activeViewId: 'other',
      viewIds: ['owner', 'other'],
      activeDocumentId: 7,
      documents: new Map([[7, doc]]),
      stripOrder: ['owner', 'other', 7],
    };
    const registry = new Map([
      ['owner', { window: owner, genomeName: 'same' }],
      ['other', { window: other, genomeName: 'same' }],
    ]);
    vi.spyOn(hostManager, 'getWorkspaceForChatWebContents').mockImplementation(wc =>
      wc === sender ? workspace : null
    );
    vi.spyOn(hostManager, 'getWorkspaceForWindowId').mockImplementation(id => (registry.has(id) ? workspace : null));
    vi.spyOn(hostManager, 'getViewHandle').mockImplementation(id => registry.get(id)?.window || null);
    vi.spyOn(hostManager, 'getWorkspaceChatState').mockReturnValue({
      workspaceId: workspace.workspaceId,
      activeWindowId: 'other',
    });
    vi.spyOn(hostManager, 'getStripOrder').mockReturnValue(workspace.stripOrder);
    hostManager.workspaces.set(workspace.workspaceId, workspace);
    try {
      registerWorkspaceChatIpcHandlers({
        ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
        windowRegistry: registry,
        sessionStore: {},
        toolGateway: {},
        getCurrentMainWindow: () => owner,
      });
      const getState = handlers.get('workspace-chat:get-state');
      const unknown = await getState({ sender: {} });
      expect(unknown).toMatchObject({ success: false, activeWindowId: null, windows: [], agents: [] });
      const state = await getState({ sender });
      expect(state.activeWindowId).toBe('doc-a');
      expect(state.activeContext).toMatchObject({ kind: 'document', ownerWindowId: 'owner', status: 'not_queried' });
      expect(state.windows.find(w => w.windowId === 'other')).toMatchObject({
        isActiveInWorkspace: false,
        metadataStatus: 'out_of_scope',
      });
      expect(state.windows.find(w => w.windowId === 'owner')).toMatchObject({
        isActiveInWorkspace: false,
        metadataStatus: 'out_of_scope',
      });
      expect(state.windows.find(w => w.windowId === 'doc-a')).toMatchObject({
        isActiveInWorkspace: true,
        metadataStatus: 'not_queried',
        ownerWindowId: 'owner',
      });
      workspace.documents.delete(7);
      const missing = await getState({ sender });
      expect(missing.activeWindowId).toBeNull();
      expect(missing.activeContext.status).toBe('unavailable');
    } finally {
      hostManager.workspaces.delete(workspace.workspaceId);
    }
  });
});
