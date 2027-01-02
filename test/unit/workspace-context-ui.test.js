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
  it('distinguishes on-demand preview inspection from automatic context extraction', () => {
    scope.windows = [{ ...doc, documentKind: 'svg', metadataOnly: true, title: 'SVG viewer' }];
    host.renderScopeBar();
    expect(q('#workspaceCurrentTab').textContent).toContain('Vision models can inspect the active preview on request');
    expect(host.ipc.invoke).not.toHaveBeenCalled();
  });

  it('displays the active read-only document and leaves a cached inactive record outside scope', () => {
    expect(q('[data-window-id="document-fixture"]').dataset.contextKind).toBe('document');
    expect(q('[data-window-id="document-fixture"]').dataset.contextStatus).toBe('not_queried');
    expect(q('[data-window-id="inactive-fixture"]').dataset.contextStatus).toBe('out_of_scope');
    expect(q('#workspaceScopeHint').textContent).toContain('Read-only document');
    expect(q('#workspaceScopeHint').classList.contains('scope-hint-repeated')).toBe(true);
    expect(q('#workspaceScopeHint').getAttribute('aria-live')).toBe('polite');
    expect(q('#workspaceScopeHint').textContent).not.toContain('Cached context: empty result');
    q('[data-window-id="document-fixture"]').click();
    expect(host.chatManager.setWorkspaceScope).not.toHaveBeenCalled();
    expect(host.ipc.invoke).not.toHaveBeenCalled();
  });

  it('labels cached context separately from the visible tab without querying or changing scope', () => {
    scope.activeWindowId = inactive.windowId;
    scope.activeContext = { kind: 'genome', contextId: inactive.windowId };
    host.renderScopeBar();
    expect(q('#workspaceCurrentTab').textContent).toContain('Cached context: empty result');
    expect(q('#workspaceCurrentTab').title).toContain('not proof of a running request');
    expect(q('#workspaceScopeSelectionHelp').getAttribute('role')).toBe('tooltip');
    expect(q('#workspaceScopeSelectionHelp').textContent).toContain('recorded scope of a running request');
    expect(q('#workspaceScopeHelpBtn').getAttribute('aria-describedby')).toBe('workspaceScopeSelectionHelp');
    expect(q('#workspaceScopeHelpBtn').getAttribute('aria-label')).toContain('recorded scope of a running request');
    expect(host.chatManager.setWorkspaceScope).not.toHaveBeenCalled();
    expect(host.ipc.invoke).not.toHaveBeenCalled();
  });

  it('explains an existing ignored scope-mode click without changing the running request', () => {
    host.chatManager.conversationState = { isProcessing: true };
    q('[data-scope-mode="all"]').click();
    expect(host.showToast).toHaveBeenCalledWith('Scope unchanged: a request is in progress.', 'info');
    expect(host.chatManager.setWorkspaceScope).not.toHaveBeenCalled();
    expect(host.ipc.invoke).not.toHaveBeenCalled();
    expect(scope.mode).toBe('active');
  });

  it('shows preference sync uncertainty without changing scope or the selected mode', () => {
    host._permissionSettingsReady = true;
    host.chatManager.chatBoxSettingsManager = {
      getSetting: () => 'ask',
      getPermissionPreferenceObservation: () => ({
        state: 'saved',
        notification: 'unconfirmed',
        observedAt: '2026-12-25T00:00:00.000Z',
      }),
    };
    host.renderScopePermission();
    expect(q('#workspacePermissionStatus').textContent).toBe('Ask before changes');
    expect(q('#workspacePermissionObservationStatus').textContent).toContain('Notification not confirmed');
    expect(q('#workspacePermissionObservationRow').hidden).toBe(false);
    expect(host.chatManager.setWorkspaceScope).not.toHaveBeenCalled();
    expect(host.ipc.invoke).not.toHaveBeenCalled();
  });

  it('separates visible metadata-only page, verified owner association, scope and chat approval mode', () => {
    scope.windows = [
      { ...doc, documentKind: 'actions', title: 'Internal workbench', metadataOnly: true },
      { ...inactive, inCurrentWorkspace: true },
    ];
    scope.activeContext = { ...scope.activeContext, ownerWindowId: inactive.windowId, ownerStatus: 'available' };
    let permissionMode = 'full';
    host.chatManager.chatBoxSettingsManager = { getSetting: () => permissionMode };
    host.renderScopeBar();
    expect(q('#workspaceCurrentTab').textContent).toContain('Internal workbench (metadata only)');
    expect(q('#workspaceAssociatedTab').textContent).toBe('Inactive fixture · Outside scope');
    expect(q('#workspaceAssociatedTab').dataset.contextStatus).toBe('out_of_scope');
    expect(q('#workspacePermissionStatus').dataset.permissionMode).toBe('unknown');

    host._permissionSettingsReady = true;
    host.renderScopePermission();
    expect(q('#workspacePermissionStatus').textContent).toBe('No confirmation prompts');
    expect(q('#workspacePermissionStatus').title).toContain('does not change record scope');
    expect(q('#workspaceAssociatedTab').dataset.contextStatus).toBe('out_of_scope');
    expect(host.chatManager.setWorkspaceScope).not.toHaveBeenCalled();
    expect(host.ipc.invoke).not.toHaveBeenCalled();

    permissionMode = 'read_only';
    window.dispatchEvent(new CustomEvent('chatbox-settingsChanged'));
    expect(q('#workspacePermissionStatus').dataset.permissionMode).toBe('read_only');
    expect(q('#workspacePermissionStatus').textContent).toBe('Read only');
    expect(host.chatManager.setWorkspaceScope).not.toHaveBeenCalled();

    permissionMode = 'full_access';
    window.dispatchEvent(new CustomEvent('chatbox-settingsChanged'));
    expect(q('#workspacePermissionStatus').dataset.permissionMode).toBe('full_access');
    expect(q('#workspacePermissionStatus').textContent).toBe('Full Access');
    expect(q('#workspacePermissionStatus').title).toContain('skips ChatBox prompts');
    expect(q('#workspaceScopeOverride').hidden).toBe(false);
    expect(q('#workspaceScopeOverride').textContent).toContain('All Open');

    permissionMode = 'read_only';
    window.dispatchEvent(new CustomEvent('chatbox-settingsChanged'));

    expect(q('#workspaceScopeOverride').hidden).toBe(true);
    q('[data-scope-mode="selected"]').click();
    expect(scope.windowIds).toEqual([]);
    expect(q('#workspaceScopeSelectionHelp').textContent).toContain('without changing the visible tab');
    expect(q('#workspaceAssociatedTab').textContent).toContain('Outside scope');
    q('[data-window-id="inactive-fixture"]').click();
    expect(scope.windowIds).toEqual([inactive.windowId]);
    expect(q('#workspaceCurrentTab').textContent).toContain('Internal workbench (metadata only) · Outside scope');
    expect(q('#workspaceAssociatedTab').textContent).toBe('Inactive fixture · Not queried');
    expect(q('#workspaceAssociatedTab').title).toContain('informational');
    expect(host.ipc.invoke).not.toHaveBeenCalled();
    expect(q('#workspacePermissionStatus').dataset.permissionMode).toBe('read_only');
  });

  it('does not infer an association from an ID with missing, stale or cross-workspace owner metadata', () => {
    scope.windows = [{ ...doc, metadataOnly: true }, inactive];
    scope.activeContext = { ...scope.activeContext, ownerWindowId: inactive.windowId, ownerStatus: 'unavailable' };
    host.renderScopeBar();
    expect(q('#workspaceAssociatedTab').textContent).toBe('Context unavailable');
    scope.activeContext.ownerStatus = 'out_of_scope';
    host.renderScopeBar();
    expect(q('#workspaceAssociatedTab').textContent).toBe('Outside scope');
    scope.activeContext.ownerStatus = 'available';
    scope.activeContext.contextId = 'another-document';
    host.renderScopeBar();
    expect(q('#workspaceCurrentTab').textContent).toBe('Context unavailable');
    expect(q('#workspaceAssociatedTabRow').hidden).toBe(true);
    expect(q('#workspaceAssociatedTab').textContent).toBe('');
    expect(host.chatManager.setWorkspaceScope).not.toHaveBeenCalled();
  });

  it('keeps arbitrary labels inert and treats invalid permission modes as unknown', () => {
    scope.windows = [
      { ...doc, metadataOnly: true },
      { ...inactive, title: '<img src=x onerror=alert(1)>' },
    ];
    scope.activeContext = { ...scope.activeContext, ownerWindowId: inactive.windowId, ownerStatus: 'available' };
    host.chatManager.chatBoxSettingsManager = { getSetting: () => '__proto__' };
    host._permissionSettingsReady = true;
    host.renderScopeBar();
    expect(q('#workspaceAssociatedTab').textContent).toContain('<img src=x onerror=alert(1)>');
    expect(q('#workspaceAssociatedTab img')).toBeNull();
    expect(q('#workspacePermissionStatus').textContent).toBe('Not loaded');
    expect(q('#workspacePermissionStatus').dataset.permissionMode).toBe('unknown');
    expect(host.ipc.invoke).not.toHaveBeenCalled();
  });

  it('does not fall back to the first hidden tab when active context is absent', () => {
    scope.activeContext = { kind: 'none', contextId: null, status: 'unavailable' };
    scope.activeWindowId = null;
    host.renderScopeBar();
    expect(q('#workspaceScopeHint').dataset.contextStatus).toBe('unavailable');
    expect(document.querySelectorAll('.workspace-genome-pill.in-scope')).toHaveLength(0);
    expect(q('#workspaceScopeHint').textContent).toContain('No active context');
    expect(q('#workspaceScopeHint').classList.contains('scope-hint-repeated')).toBe(false);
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
    expect(q('#workspaceCurrentTab').textContent).toBe('Context unavailable');
    expect(q('#workspaceAssociatedTabRow').hidden).toBe(true);
    expect(host.ipc.invoke).toHaveBeenCalledWith('workspace-chat:get-state');
  });

  it('focuses an inactive markdown report tab as Active Tab on click while keeping metadata-only tabs non-focusable', async () => {
    const mdReport = {
      windowId: 'document-md-report',
      contextKind: 'document',
      documentKind: 'markdown',
      title: 'pBR322-dapA 分子克隆实验设计报告',
    };
    const internalTab = {
      windowId: 'document-project',
      contextKind: 'document',
      documentKind: 'project',
      title: 'Project Manager',
      metadataOnly: true,
    };
    scope.mode = 'active';
    scope.activeWindowId = inactive.windowId;
    scope.activeContext = { kind: 'genome', contextId: inactive.windowId, status: 'not_queried' };
    scope.windows = [inactive, internalTab, mdReport];
    host.refreshWorkspaceState = vi.fn().mockResolvedValue(undefined);
    host.ipc.invoke.mockResolvedValue({ success: true });
    host.renderScopeBar();

    const mdPill = q('[data-window-id="document-md-report"]');
    expect(mdPill.textContent).toContain('pBR322-dapA 分子克隆实验设计报告');
    expect(mdPill.textContent).toContain('Read-only document');
    expect(mdPill.title).toContain('Focus tab');

    const internalPill = q('[data-window-id="document-project"]');
    expect(internalPill.textContent).toContain('Internal workbench (metadata only)');
    internalPill.click();
    expect(host.ipc.invoke).not.toHaveBeenCalled();
    expect(host.showToast).toHaveBeenCalledWith('Choose Select to change scope', 'info');

    mdPill.click();
    await Promise.resolve();
    expect(host.ipc.invoke).toHaveBeenCalledWith('focus-genome-window', 'document-md-report');
    expect(host.refreshWorkspaceState).toHaveBeenCalledTimes(1);
  });

  it('keeps localized scope names distinct and routes clicks with the original IDs', () => {
    document.body.innerHTML = `<div id="workspaceScopeBar"><div id="workspaceScopePills"></div>
      <div id="workspaceScopeHint"></div><div id="workspaceChatProjects"></div>
      <button id="saveGenomeSummary"></button></div>`;
    const windows = [
      { windowId: 'doc', documentKind: 'project', title: '项目管理器 - CodeXomics' },
      { windowId: 'win_1', title: 'CodeXomics v0.800 [win_1]' },
      { windowId: 'win_2', title: 'New Tab' },
      { windowId: 'win_3', genomeName: 'sample.gbk' },
      { windowId: 'win_4', genomeName: 'sample.gbk' },
    ];
    const scope = { windows, mode: 'active', activeWindowId: 'win_2', windowIds: ['win_1'] };
    const host = Object.create(window.WorkspaceChatHost.prototype);
    host.chatManager = { getWorkspaceScope: () => scope, setWorkspaceScope: vi.fn() };
    host.projectPicker = { names: () => '', copy: text => text };
    host.configManager = { config: { chat: {} }, saveChatCheckpoint: vi.fn() };
    vi.stubGlobal('i18nManager', { copy: () => '新标签页' });
    try {
      host.renderScopeBar();
      expect(document.querySelector('#workspaceScopeHint').textContent).toContain('2 · 新标签页');
      scope.mode = 'selected';
      host.renderScopeBar();
      const pills = [...document.querySelectorAll('.workspace-genome-pill')];
      expect(pills.map(pill => pill.querySelector('.workspace-genome-pill-name').textContent)).toEqual([
        '项目管理器',
        '新标签页',
        '2 · 新标签页',
        'sample.gbk',
        '2 · sample.gbk',
      ]);
      for (const pill of pills) expect(pill.title).not.toMatch(/win_|CodeXomics/);
      pills[4].click();
      expect(host.chatManager.setWorkspaceScope).toHaveBeenCalledWith({
        mode: 'selected',
        windowIds: ['win_1', 'win_4'],
      });
    } finally {
      vi.unstubAllGlobals();
      document.body.innerHTML = '';
    }
  });

  it('starts collapsed with a compact scope summary and toggles the scope drawer and context menu cleanly', () => {
    const longTab = {
      windowId: 'long-genome',
      contextKind: 'genome',
      genomeName: 'pBR322-thrA__cxv-1798467362826-b3c7518d-cst_my7d11as_1_jcgrd___.gbk',
    };
    scope.windows = [longTab, inactive];
    scope.activeWindowId = longTab.windowId;
    scope.activeContext = { kind: 'genome', contextId: longTab.windowId, status: 'not_queried' };
    host.renderScopeBar();

    const scopeBar = q('#workspaceScopeBar');
    const toggleBtn = q('#workspaceScopeToggleBtn');
    expect(scopeBar.dataset.scopeExpanded).toBe('false');
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(q('#workspaceScopeSummaryMode').textContent).toBe('Active Tab');
    expect(q('#workspaceScopeSummaryTarget').textContent).toContain('…');
    expect(q('#workspaceScopeSummaryTarget').textContent.endsWith('.gbk')).toBe(true);
    expect(q('#workspaceScopeSummaryCount').hidden).toBe(false);
    expect(q('#workspaceScopeSummaryCount').textContent).toBe('1/2');
    expect(toggleBtn.title).toContain(longTab.genomeName);

    // Toggle open and closed
    toggleBtn.click();
    expect(scopeBar.dataset.scopeExpanded).toBe('true');
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    toggleBtn.click();
    expect(scopeBar.dataset.scopeExpanded).toBe('false');

    // Context actions menu toggles open, closes on Escape and outside click
    const actionsBtn = q('#workspaceContextActionsBtn');
    const actionsMenu = q('#workspaceContextActionsMenu');
    expect(actionsMenu.hidden).toBe(true);
    actionsBtn.click();
    expect(actionsMenu.hidden).toBe(false);
    expect(actionsBtn.getAttribute('aria-expanded')).toBe('true');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(actionsMenu.hidden).toBe(true);
    expect(actionsBtn.getAttribute('aria-expanded')).toBe('false');

    actionsBtn.click();
    expect(actionsMenu.hidden).toBe(false);
    document.body.click();
    expect(actionsMenu.hidden).toBe(true);
  });

  it('surfaces permission alerts outside the collapsed drawer only when sync or save fails', () => {
    host._permissionSettingsReady = true;
    let obs = { state: 'loaded', observedAt: '2026-12-28T00:00:00.000Z' };
    host.chatManager.chatBoxSettingsManager = {
      getSetting: () => 'full_access',
      getPermissionPreferenceObservation: () => obs,
    };

    host.renderScopePermission();
    expect(q('#workspacePermissionAlert').hidden).toBe(true);
    expect(q('#workspaceScopeAlertDot').hidden).toBe(true);

    obs = { state: 'save_failed', observedAt: '2026-12-28T00:01:00.000Z' };
    host.renderScopePermission();
    expect(q('#workspacePermissionAlert').hidden).toBe(false);
    expect(q('#workspacePermissionAlert').dataset.severity).toBe('error');
    expect(q('#workspacePermissionAlert').textContent).toContain('Save failed');
    expect(q('#workspaceScopeAlertDot').hidden).toBe(false);

    obs = { state: 'saved', notification: 'unconfirmed', observedAt: '2026-12-28T00:02:00.000Z' };
    host.renderScopePermission();
    expect(q('#workspacePermissionAlert').hidden).toBe(false);
    expect(q('#workspacePermissionAlert').dataset.severity).toBe('warning');
    expect(q('#workspacePermissionAlert').textContent).toContain('Notification not confirmed');
  });

  it('auto-collapses the expanded scope drawer when sending a chat message', () => {
    document.body.innerHTML =
      '<div id="llmChatPanel"><div id="chatHeader"><div class="chat-title"></div></div><textarea id="chatInput"></textarea><button id="sendChatBtn"></button></div>';
    host.mountScopeBar();
    host.renderScopeBar();

    q('#workspaceScopeToggleBtn').click();
    expect(q('#workspaceScopeBar').dataset.scopeExpanded).toBe('true');

    q('#sendChatBtn').click();
    expect(q('#workspaceScopeBar').dataset.scopeExpanded).toBe('false');
  });
});
