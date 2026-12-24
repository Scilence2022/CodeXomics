import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../src/renderer/modules/WorkspaceTabLabels.js';
import '../../src/renderer/modules/WorkspaceChatHost.js';

let host;
let scope;
let current;
const doc = { windowId: 'document-fixture', contextKind: 'document', documentKind: 'pdf', title: 'Read-only fixture' };
const inactive = { windowId: 'inactive-fixture', contextKind: 'genome', title: 'Inactive fixture' };
const q = selector => document.querySelector(selector);

beforeEach(() => {
  document.body.innerHTML = '<div id="llmChatPanel"><div id="chatHeader"><div class="chat-title"></div></div></div>';
  scope = {
    mode: 'active',
    activeWindowId: doc.windowId,
    activeContext: { kind: 'document', contextId: doc.windowId, status: 'not_queried' },
    windows: [doc, inactive],
    windowIds: [],
  };
  current = { genomeContextStatus: 'verified_empty', genomeContextTargetWindowId: inactive.windowId };
  host = Object.create(window.WorkspaceChatHost.prototype);
  host.chatManager = {
    getWorkspaceScope: () => scope,
    getCurrentState: () => current,
    setWorkspaceScope: vi.fn(next => {
      scope = { ...scope, ...next };
      current = { genomeContextStatus: 'not_queried' };
    }),
  };
  host.projectPicker = { copy: text => text };
  host.configManager = { config: { chat: {} }, saveChatCheckpoint: vi.fn() };
  host.showToast = vi.fn();
  host.ipc = { invoke: vi.fn() };
  host.mountScopeBar();
  host.renderScopeBar();
});

describe('Workspace context display describes scope, not inferred data access', () => {
  it('displays the active read-only document and leaves a cached inactive record outside scope', () => {
    expect(q('[data-window-id="document-fixture"]').dataset.contextKind).toBe('document');
    expect(q('[data-window-id="document-fixture"]').dataset.contextStatus).toBe('not_queried');
    expect(q('[data-window-id="inactive-fixture"]').dataset.contextStatus).toBe('out_of_scope');
    expect(q('#workspaceScopeHint').textContent).toContain('Read-only document');
    expect(q('#workspaceScopeHint').textContent).not.toContain('Verified empty');
    q('[data-window-id="document-fixture"]').click();
    expect(host.chatManager.setWorkspaceScope).not.toHaveBeenCalled();
    expect(host.ipc.invoke).not.toHaveBeenCalled();
  });

  it('does not fall back to the first hidden tab when active context is absent', () => {
    scope.activeContext = { kind: 'none', contextId: null, status: 'unavailable' };
    scope.activeWindowId = null;
    host.renderScopeBar();
    expect(q('#workspaceScopeHint').dataset.contextStatus).toBe('unavailable');
    expect(document.querySelectorAll('.workspace-genome-pill.in-scope')).toHaveLength(0);
    expect(q('#workspaceScopeHint').textContent).toContain('No active context');
  });

  it('starts Select empty, then permits deselecting the last explicitly chosen source', () => {
    q('[data-scope-mode="selected"]').click();
    expect(scope.windowIds).toEqual([]);
    expect(q('#workspaceScopeHint').dataset.contextStatus).toBe('out_of_scope');
    q('[data-window-id="inactive-fixture"]').click();
    expect(scope.windowIds).toEqual([inactive.windowId]);
    expect(q('#workspaceScopeHint').dataset.contextStatus).toBe('not_queried');
    // An inert, explicit current-state receipt is the only evidence of an empty result.
    current = { genomeContextStatus: 'verified_empty', genomeContextTargetWindowId: inactive.windowId };
    host.renderScopeBar();
    expect(q('#workspaceScopeHint').dataset.contextStatus).toBe('verified_empty');
    q('[data-window-id="inactive-fixture"]').click();
    expect(scope.windowIds).toEqual([]);
    expect(scope.mode).toBe('selected');
  });

  it('delivers a one-shot explicit project drawer request even when its inventory result is stale', async () => {
    let resolveOlder;
    host.chatManager.updateWorkspaceWindowsSnapshot = vi.fn();
    host.openSessionsDrawer = vi.fn().mockResolvedValue(undefined);
    host.ipc.invoke.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveOlder = resolve;
        })
    );
    host.ipc.invoke.mockResolvedValueOnce({ success: true, windows: [doc], activeWindowId: doc.windowId });
    const older = host.refreshWorkspaceState();
    await host.refreshWorkspaceState();
    resolveOlder({ success: true, projectId: 'alpha', windows: [inactive], activeWindowId: inactive.windowId });
    await older;
    expect(host.openSessionsDrawer).toHaveBeenCalledOnce();
    expect(host.openSessionsDrawer).toHaveBeenCalledWith('alpha', { fromWorkspaceRequest: true });
    expect(host.chatManager.updateWorkspaceWindowsSnapshot).toHaveBeenCalledOnce();
    expect(host.chatManager.updateWorkspaceWindowsSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ activeWindowId: doc.windowId })
    );
    expect(host.chatManager.setWorkspaceScope).not.toHaveBeenCalled();
  });

  it('does not let an older drawer request override a newer explicit project', async () => {
    let resolveOlder;
    host.chatManager.updateWorkspaceWindowsSnapshot = vi.fn();
    host.openSessionsDrawer = vi.fn().mockResolvedValue(undefined);
    host.ipc.invoke.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveOlder = resolve;
        })
    );
    host.ipc.invoke.mockResolvedValueOnce({ success: true, projectId: 'beta', windows: [doc] });
    const older = host.refreshWorkspaceState();
    await host.refreshWorkspaceState();
    resolveOlder({ success: true, projectId: 'alpha', windows: [inactive] });
    await older;
    expect(host.openSessionsDrawer).toHaveBeenCalledOnce();
    expect(host.openSessionsDrawer).toHaveBeenCalledWith('beta', { fromWorkspaceRequest: true });
    expect(host.chatManager.setWorkspaceScope).not.toHaveBeenCalled();
  });

  it('does not displace a newer local project selection when an earlier drawer response arrives late', async () => {
    let resolveEarlier;
    host.chatManager.updateWorkspaceWindowsSnapshot = vi.fn();
    host.openSessionsDrawer = vi.fn().mockResolvedValue(undefined);
    host.ipc.invoke.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveEarlier = resolve;
        })
    );
    const earlier = host.refreshWorkspaceState();
    host.noteProjectDrawerSelection();
    host.projectPicker.projectId = 'beta';
    resolveEarlier({ success: true, projectId: 'alpha', windows: [inactive] });
    await earlier;
    expect(host.openSessionsDrawer).not.toHaveBeenCalled();
    expect(host.projectPicker.projectId).toBe('beta');
    expect(host.chatManager.setWorkspaceScope).not.toHaveBeenCalled();
  });

  it('marks a failed inventory refresh as unavailable rather than reusing stale truth', async () => {
    host.ipc.invoke.mockResolvedValue({ success: false });
    await host.refreshWorkspaceState();
    expect(q('#workspaceScopeHint').dataset.contextStatus).toBe('unavailable');
    expect(q('[data-window-id="inactive-fixture"]').disabled).toBe(true);
    expect(host.ipc.invoke).toHaveBeenCalledWith('workspace-chat:get-state');
  });
});
