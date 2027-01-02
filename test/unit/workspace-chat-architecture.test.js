// @vitest-environment node
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const ChatManager = require('../../src/renderer/modules/ChatManager.js');
const { ToolGateway, isFanoutSafeTool } = require('../../src/main/tool-gateway.js');
const { WorkspaceChatSessionStore } = require('../../src/main/workspace-chat-session-store.js');
const { registerWorkspaceChatIpcHandlers } = require('../../src/main/ipc-workspace-chat.js');
const workspaceHostManager = require('../../src/main/workspace-host-manager.js');
const DynamicToolsSnapshotAdapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter.js');

function fakeWindow({ focused = false, destroyed = false, title = 'CodeXomics' } = {}) {
  const webContents = new EventEmitter();
  webContents.send = vi.fn();
  webContents.isDestroyed = () => destroyed;
  return {
    webContents,
    isDestroyed: () => destroyed,
    isFocused: () => focused,
    isVisible: () => true,
    getTitle: () => title,
  };
}

function registryOf(entries) {
  return new Map(
    entries.map(([id, win, genomeName = null]) => [id, { window: win, genomeName, status: 'genome-loaded' }])
  );
}

function createWorkspaceHostHarness() {
  const windows = new Set();

  class Contents extends EventEmitter {
    send = vi.fn();
    loadFile = vi.fn();
    loadURL = vi.fn();
    setDevToolsWebContents = vi.fn();
    isDestroyed() {
      return !!this.destroyed;
    }
    isFocused() {
      return false;
    }
    isLoading() {
      return false;
    }
    getTitle() {
      return 'CodeXomics';
    }
    focus = vi.fn();
    close() {
      this.destroyed = true;
      this.emit('destroyed');
    }
  }

  class View {
    bounds = null;
    visible = false;
    setVisible(v) {
      this.visible = v;
    }
    setBounds(b) {
      this.bounds = b;
    }
    getBounds() {
      return this.bounds || { x: 0, y: 0, width: 0, height: 0 };
    }
    setBackgroundColor() {}
  }

  class WebContentsView extends View {
    webContents = new Contents();
  }

  class BrowserWindow extends EventEmitter {
    webContents = new Contents();
    contentView = { addChildView: vi.fn(), removeChildView: vi.fn() };
    bounds = { x: 0, y: 0, width: 1400, height: 900 };
    setBounds = vi.fn(b => {
      this.bounds = b;
    });
    setTitle = vi.fn();
    constructor() {
      super();
      this.id = windows.size + 1;
      windows.add(this);
    }
    static fromWebContents(contents) {
      return [...windows].find(w => w.webContents === contents && !w.isDestroyed()) || null;
    }
    loadFile = vi.fn();
    getBounds() {
      return this.bounds;
    }
    getContentBounds() {
      return this.bounds;
    }
    isDestroyed() {
      return !!this.destroyed;
    }
    isFocused() {
      return true;
    }
    isMinimized() {
      return false;
    }
    isVisible() {
      return true;
    }
    show() {}
    focus() {}
    close() {
      this.destroyed = true;
      this.webContents.close();
      this.emit('closed');
    }
  }

  const electron = {
    BrowserWindow,
    View,
    WebContentsView,
    webContents: { getFocusedWebContents: () => null, fromId: () => null },
  };
  const source = path.resolve(process.cwd(), 'src/main/workspace-host-manager.js');
  const mod = { exports: {} };
  runInNewContext(fs.readFileSync(source, 'utf8'), {
    __dirname: path.dirname(source),
    module: mod,
    process,
    console,
    setTimeout,
    clearTimeout,
    setImmediate,
    require: id =>
      id === 'electron'
        ? electron
        : id === './security-utils'
          ? { createSecureWebPreferences: () => ({}) }
          : require(id),
  });
  return { hosts: mod.exports, BrowserWindow };
}

describe('ToolGateway.executeOnWindows', () => {
  it('fans out read-only tools across open windows and isolates per-window failures', async () => {
    const ipcMain = new EventEmitter();
    const w1 = fakeWindow({ focused: true });
    const w2 = fakeWindow();
    const registry = registryOf([
      ['win_1', w1, 'E_coli_K12.gbk'],
      ['win_2', w2, 'E_coli_O157.gbk'],
    ]);
    const gateway = new ToolGateway({ getWindowRegistry: () => registry, logger: { warn: vi.fn() } });
    gateway.attachIpc(ipcMain);

    const pending = gateway.executeOnWindows({
      toolName: 'find_gene_by_name',
      parameters: { name: 'lacZ', navigate_to_gene: false },
      timeoutMs: 1000,
    });

    const call1 = w1.webContents.send.mock.calls[0][1];
    const call2 = w2.webContents.send.mock.calls[0][1];
    ipcMain.emit(
      'mcp-tool-response',
      { sender: w1.webContents },
      { requestId: call1.requestId, success: true, result: { found: true } }
    );
    ipcMain.emit(
      'mcp-tool-response',
      { sender: w2.webContents },
      { requestId: call2.requestId, success: false, error: 'Gene not found' }
    );

    const out = await pending;
    expect(out).toMatchObject({
      success: false,
      executionStatus: 'partial',
      tool: 'find_gene_by_name',
      tabCount: 2,
      succeeded: 1,
      failed: 1,
    });
    expect(out.results[0]).toEqual({
      windowId: 'win_1',
      genomeName: 'E_coli_K12.gbk',
      success: true,
      result: { found: true },
    });
    expect(out.results[1]).toEqual({
      windowId: 'win_2',
      genomeName: 'E_coli_O157.gbk',
      success: false,
      error: 'Gene not found',
    });
  });

  it('rejects mutating tools, navigation tools, and find_gene_by_name with navigate_to_gene=true', async () => {
    const gateway = new ToolGateway({
      getWindowRegistry: () => registryOf([['win_1', fakeWindow(), 'A']]),
      logger: { warn: vi.fn() },
    });
    expect(isFanoutSafeTool('get_genome_info')).toBe(true);
    expect(isFanoutSafeTool('create_annotation')).toBe(false);
    expect(isFanoutSafeTool('navigate_to_position')).toBe(false);
    expect(isFanoutSafeTool('find_gene_by_name', { navigate_to_gene: true })).toBe(false);
    expect(isFanoutSafeTool('find_gene_by_name', { navigate_to_gene: false })).toBe(true);

    const blocked = await gateway.executeOnWindows({ toolName: 'delete_annotation', parameters: {} });
    expect(blocked.success).toBe(false);
    expect(blocked.error).toMatch(/Only read-only tools/);
  });

  it('fails loudly when requested windowIds contain an unknown window', async () => {
    const gateway = new ToolGateway({
      getWindowRegistry: () => registryOf([['win_1', fakeWindow(), 'A']]),
      logger: { warn: vi.fn() },
    });
    const res = await gateway.executeOnWindows({ toolName: 'get_genome_info', windowIds: ['win_1', 'win_99'] });
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Unknown windowId\(s\): \[win_99\]/);
  });
});

describe('Workspace ChatBox docking in workspace-host-manager', () => {
  it('moves the same sidebar and splitter between edges and resizes from the inner edge', () => {
    const { hosts } = createWorkspaceHostHarness();
    const first = hosts.createGenomeView({ windowId: 'win_1', activate: true });
    const second = hosts.createGenomeView({ windowId: 'win_2', sourceHandle: first, activate: false });
    const workspace = hosts.getWorkspaceForWindowId('win_1');
    hosts.setWorkspaceChatVisible(workspace, true, { width: 420 });
    const { chatView, chatSplitterView: splitter } = workspace;

    hosts.setWorkspaceChatSide(workspace, 'left');
    expect(chatView.bounds).toMatchObject({ x: 0, width: 420 });
    expect(first.view.bounds).toMatchObject({ x: 420, width: 980 });
    expect(splitter.bounds.x).toBe(417);
    const mouse = (type, x) =>
      splitter.webContents.emit('before-mouse-event', { preventDefault: vi.fn() }, { type, button: 'left', x });
    mouse('mouseDown', 3);
    mouse('mouseMove', 480);
    mouse('mouseUp', 480);
    expect(chatView.bounds.width).toBe(480);
    hosts.activateGenomeView('win_2');
    expect(second.view.bounds).toMatchObject({ x: 480, width: 920 });
    hosts.setWorkspaceChatVisible(workspace, false);
    expect(second.view.bounds).toMatchObject({ x: 0, width: 1400 });
    hosts.setWorkspaceChatVisible(workspace, true);
    expect(chatView.bounds.x).toBe(0);

    hosts.setWorkspaceChatSide(workspace, 'right');
    expect(workspace.chatView).toBe(chatView);
    expect(chatView.bounds).toMatchObject({ x: 920, width: 480 });
    expect(splitter.bounds.x).toBe(917);
    expect(second.view.bounds).toMatchObject({ x: 0, width: 920 });
  });

  it('redocks the same native ChatBox on the requested edge without changing hidden state', () => {
    const { hosts } = createWorkspaceHostHarness();
    const genome = hosts.createGenomeView({ windowId: 'win_1', activate: true });
    const workspace = hosts.getWorkspaceForWindowId('win_1');
    hosts.setWorkspaceChatVisible(workspace, true, { width: 420 });
    const { chatView } = workspace;
    expect(hosts.setWorkspaceChatDetached(workspace, true, { focus: false }).chatDetached).toBe(true);
    expect(hosts.setWorkspaceChatSide(workspace, 'left', { dock: true })).toEqual({
      success: true,
      chatSide: 'left',
      chatDetached: false,
    });
    expect(workspace.chatView).toBe(chatView);
    expect(workspace.chatVisible).toBe(true);
    expect(chatView.bounds.x).toBe(0);
    expect(genome.view.bounds.x).toBe(420);
    hosts.setWorkspaceChatVisible(workspace, false);
    expect(hosts.setWorkspaceChatSide(workspace, 'right', { dock: true })).toMatchObject({
      success: true,
      chatSide: 'right',
      chatDetached: false,
    });
    expect(workspace.chatVisible).toBe(false);
  });

  it('docks a shared ChatBox sidebar beside genome views and persists it across tab switches', () => {
    const { hosts } = createWorkspaceHostHarness();
    const v1 = hosts.createGenomeView({ windowId: 'win_1', activate: true });
    const v2 = hosts.createGenomeView({ windowId: 'win_2', sourceHandle: v1, activate: false });
    const workspace = hosts.getWorkspaceForWindowId('win_1');

    expect(workspace.chatView).toBeNull();
    const opened = hosts.setWorkspaceChatVisible(workspace, true, { width: 420 });
    expect(opened).toMatchObject({ success: true, chatVisible: true, chatWidth: 420 });
    expect(workspace.chatView).not.toBeNull();
    expect(workspace.chatView.visible).toBe(true);

    // Genome view sits to the left of the splitter, ChatBox sits to the right.
    expect(v1.view.bounds.width + workspace.chatView.bounds.width).toBe(1400);
    expect(workspace.chatView.bounds.x).toBe(v1.view.bounds.width);
    expect(workspace.chatView.bounds.width).toBe(420);

    const splitter = workspace.chatSplitterView;
    expect(splitter.bounds).toMatchObject({ x: workspace.chatView.bounds.x - 3, width: 6 });
    const mouse = type => splitter.webContents.emit('before-mouse-event', { preventDefault: vi.fn() }, { type });
    mouse('mouseMove');
    expect(workspace.chatView.webContents.send).toHaveBeenLastCalledWith('workspace-chat:splitter-active', true);
    mouse('mouseLeave');
    expect(workspace.chatView.webContents.send).toHaveBeenLastCalledWith('workspace-chat:splitter-active', false);

    // Switching tabs keeps the exact same ChatBox view alive and visible.
    const chatViewRef = workspace.chatView;
    chatViewRef.webContents.send.mockClear();
    hosts.activateGenomeView('win_2');
    expect(workspace.chatView).toBe(chatViewRef);
    expect(workspace.chatView.visible).toBe(true);
    expect(v2.view.visible).toBe(true);
    expect(v2.view.bounds.width).toBe(1400 - 420);
    expect(chatViewRef.webContents.send).toHaveBeenCalledWith(
      'workspace-chat:windows-updated',
      expect.objectContaining({ activeWindowId: 'win_2' })
    );

    // Resizing chat width recalculates genome view width immediately.
    hosts.setWorkspaceChatWidth(workspace, 500);
    expect(workspace.chatView.bounds.width).toBe(500);
    expect(v2.view.bounds.width).toBe(1400 - 500);

    // When DevTools is also open, layout places [Genome View] | [Workspace ChatBox] | [DevTools (far right)].
    v2.isDevToolsPanelOpen = true;
    hosts.layoutWorkspace(workspace);
    expect(v2.devToolsView.visible).toBe(true);
    expect(v2.view.bounds.x).toBe(0);
    expect(workspace.chatView.bounds.x).toBeGreaterThan(v2.view.bounds.x);
    expect(v2.devToolsView.bounds.x).toBeGreaterThan(workspace.chatView.bounds.x);
    expect(v2.devToolsView.bounds.x + v2.devToolsView.bounds.width).toBe(1400);
    v2.isDevToolsPanelOpen = false;
    hosts.layoutWorkspace(workspace);

    // Toggling off hides without destroying the chat view, preserving conversation state.
    const hidden = hosts.toggleWorkspaceChat(workspace);
    expect(hidden).toMatchObject({ success: true, chatVisible: false });
    expect(workspace.chatView.visible).toBe(false);
    expect(workspace.chatView.webContents.isDestroyed()).toBe(false);
    expect(v2.view.bounds.width).toBe(1400);

    // Closing the host window cleans up the chat view.
    workspace.window.close();
    expect(chatViewRef.webContents.isDestroyed()).toBe(true);
  });
});

describe('WorkspaceChatSessionStore', () => {
  const tempDirs = [];
  afterEach(() => {
    while (tempDirs.length) {
      fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
    }
  });

  it('keeps both sessions when two workspaces first save at the same time', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cx-parallel-chat-'));
    tempDirs.push(dir);
    const storageFilePath = path.join(dir, 'sessions.json');
    const store = new WorkspaceChatSessionStore({ storageFilePath });
    await Promise.all(['A', 'B'].map(id => store.saveSession({ id, messages: [{ sender: 'user', message: id }] })));
    const reopened = new WorkspaceChatSessionStore({ storageFilePath });
    expect((await reopened.listSessions()).map(session => session.id).sort()).toEqual(['A', 'B']);
  });

  it('keeps competing edits separate and rejects stale deletes across restarts', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cx-revisions-'));
    tempDirs.push(dir);
    const storageFilePath = path.join(dir, 'sessions.json');
    const store = new WorkspaceChatSessionStore({ storageFilePath });
    const first = await store.saveSession({ id: 'shared', messages: [{ sender: 'user', message: 'Start' }] });
    const edit = message =>
      store.saveSession({
        id: first.id,
        expectedRevision: first.revision,
        checkpointId: 'checkpoint-' + message,
        scope: { mode: 'selected', windowIds: [message] },
        messages: [...first.messages, { sender: 'user', message }],
      });
    const [original, copy] = await Promise.all([edit('A'), edit('B')]);
    expect(original).toMatchObject({ id: 'shared', revision: 2 });
    expect(copy).toMatchObject({ copiedFrom: 'shared', revision: 1, title: 'Copy of Start' });
    expect(copy.id).not.toBe(original.id);
    expect((await store.deleteSession('shared', 1)).deleted).toBe(false);
    const reopened = new WorkspaceChatSessionStore({ storageFilePath });
    expect((await reopened.getSession('shared', 'checkpoint-B')).id).toBe(copy.id);
    for (const [id, message] of [
      ['shared', 'A'],
      [copy.id, 'B'],
    ]) {
      const session = await reopened.getSession(id);
      expect(session.scope.windowIds).toEqual([message]);
      expect(session.messages.map(m => m.message)).toEqual(['Start', message]);
    }
    await store.deleteSession('shared', 2);
    expect((await edit('C')).id).not.toBe('shared');
    expect(await store.getSession('shared')).toBeNull();
  });

  it('migrates unversioned sessions and never publishes a failed write', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cx-rollback-'));
    tempDirs.push(dir);
    const storageFilePath = path.join(dir, 'sessions.json');
    fs.writeFileSync(storageFilePath, JSON.stringify({ version: 1, sessions: [{ id: 'old', messages: [] }] }));
    const store = new WorkspaceChatSessionStore({ storageFilePath });
    expect((await store.getSession('old')).revision).toBe(1);
    const rename = vi.spyOn(fs.promises, 'rename').mockRejectedValueOnce(new Error('write failed'));
    try {
      await expect(store.saveSession({ id: 'old', expectedRevision: 1 })).rejects.toThrow('write failed');
      expect((await store.getSession('old')).revision).toBe(1);
      expect(fs.readdirSync(dir)).toEqual(['sessions.json']);
      expect(await store.saveSession({ id: 'old', expectedRevision: 1 })).toMatchObject({ id: 'old', revision: 2 });
    } finally {
      rename.mockRestore();
    }
  });

  it('persists, reloads, updates, and deletes workspace sessions with multi-genome scope metadata', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cx-wschat-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'workspace-chat-sessions.json');

    const store1 = new WorkspaceChatSessionStore({ storageFilePath: file });
    const saved = await store1.saveSession({
      scope: { mode: 'selected', windowIds: ['win_1', 'win_2'], genomeNames: ['K12.gbk', 'O157.gbk'] },
      messages: [
        { sender: 'user', message: 'Compare lacZ across K12 and O157', timestamp: '2026-12-14T10:00:00Z' },
        { sender: 'assistant', message: 'Both strains encode lacZ.', timestamp: '2026-12-14T10:00:05Z' },
      ],
    });
    expect(saved.id).toMatch(/^ws_chat_/);
    expect(saved.title).toBe('Compare lacZ across K12 and O157');
    expect(saved.scope).toEqual({
      mode: 'selected',
      windowIds: ['win_1', 'win_2'],
      genomeNames: ['K12.gbk', 'O157.gbk'],
    });

    // Re-open in a fresh store instance to verify disk persistence.
    const store2 = new WorkspaceChatSessionStore({ storageFilePath: file });
    const list = await store2.listSessions();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: saved.id, messageCount: 2, scope: saved.scope });

    const loaded = await store2.getSession(saved.id);
    expect(loaded.messages).toHaveLength(2);

    await store2.deleteSession(saved.id);
    expect(await store2.listSessions()).toEqual([]);
  });
});

describe('ipc-workspace-chat handlers', () => {
  const tempDirs = [];
  afterEach(() => {
    vi.restoreAllMocks();
    while (tempDirs.length) {
      fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
    }
  });

  it('resolves a saved selection by file and revision without guessing or losing missing members', () => {
    const chat = Object.assign(Object.create(ChatManager.prototype), { emit: vi.fn() });
    const tab = (windowId, genomeId, sourceSha256 = 'v1') => ({
      windowId,
      genomeId,
      sourceSha256,
      genomeName: 'fixture.fa',
    });
    const update = (...windows) => chat.updateWorkspaceWindowsSnapshot({ windows });
    update(tab('A', 'one'), tab('B', 'two'));
    const { bindings } = chat.setWorkspaceScope({ mode: 'selected', windowIds: ['B', 'A'] });
    update();
    chat.setWorkspaceScope({ mode: 'selected', bindings, windowIds: [] });
    update(tab('C', 'one'), tab('D', 'two', 'v2'));
    expect(chat.getWorkspaceScope()).toMatchObject({ windowIds: ['C'], unresolvedCount: 1, bindings });
    expect(chat.resolveScopedWindowIds()).toEqual([]);
    update(tab('C', 'one'), tab('D', 'two'), tab('E', 'two'));
    expect(chat.resolveScopedWindowIds()).toEqual([]);
    update(tab('C', 'one'), tab('D', 'two'));
    expect(chat.resolveScopedWindowIds()).toEqual(['D', 'C']);
    update(tab('A', 'another'), tab('C', 'one'), tab('D', 'two'));
    expect(chat.resolveScopedWindowIds()).toEqual([]);
    update(tab('F', 'one'), tab('G', 'one'));
    chat.setWorkspaceScope({ mode: 'selected', windowIds: ['F', 'G'] });
    update(tab('G', 'one'));
    expect(chat.resolveScopedWindowIds()).toEqual([]);
  });

  it('shares selected document excerpts across agents without making them genome targets', async () => {
    const handlers = new Map();
    const makeHost = number => ({
      workspaceId: 'workspace_host_' + number + '_1', window: fakeWindow(), viewIds: [],
      documents: new Map(), stripOrder: [], chatView: fakeWindow(),
    });
    const a = makeHost(1);
    const b = makeHost(2);
    const doc = {
      contextId: 'document-paper', title: 'Paper', kind: 'citation', isDestroyed: () => false,
      webContents: { getURL: () => 'https://example.invalid/paper', executeJavaScript: vi.fn().mockResolvedValue('Selected paper text') },
    };
    b.documents.set(42, doc);
    b.activeDocumentId = 42;
    a.activeViewId = 'A';
    a.viewIds.push('A');
    const registry = registryOf([['A', fakeWindow()]]);
    const gateway = { sendToWindow: vi.fn() };
    registerWorkspaceChatIpcHandlers({
      ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
      toolGateway: gateway, windowRegistry: registry, sessionStore: {},
    });
    const invoke = (host, channel, data) =>
      handlers.get('workspace-chat:' + channel)({ sender: host.chatView.webContents }, data);
    for (const host of [a, b]) workspaceHostManager.workspaces.set(host.workspaceId, host);
    try {
      const active = await invoke(b, 'begin-turn', { mode: 'active' });
      expect(active.targetIds).toEqual([doc.contextId]);
      expect(active.documentContext[0].text).toBe('Selected paper text');
      const mixed = await invoke(a, 'begin-turn', { mode: 'all' });
      expect(mixed.targetIds).toEqual(['A', doc.contextId]);
      const chat = Object.assign(Object.create(ChatManager.prototype), { activeTurnTarget: {
        ...mixed, scope: { mode: 'all' },
      } });
      expect(chat.resolveScopedWindowIds()).toEqual(['A']);
      expect(await invoke(a, 'execute-tool', {
        turnId: mixed.turnId, windowId: doc.contextId, toolName: 'get_current_state',
      })).toMatchObject({ success: false });
      expect(gateway.sendToWindow).not.toHaveBeenCalled();
      const selected = await invoke(a, 'begin-turn', { mode: 'selected', windowIds: [doc.contextId] });
      expect(selected.documentContext[0].title).toBe('Paper');
      await invoke(b, 'agent-ready');
      expect((await invoke(a, 'get-state')).agents[0].id).toBe(b.workspaceId);
      const question = { id: b.workspaceId, question: 'Summarize the paper' };
      expect(await invoke(a, 'ask-agent', question)).toMatchObject({ error: 'Agent is busy.', sourceStatus: 'BUSY' });
      await invoke(b, 'end-turn', active.turnId);
      const reply = invoke(a, 'ask-agent', question);
      const [channel, request] = b.chatView.webContents.send.mock.calls.at(-1);
      expect(channel).toBe('workspace-chat:agent-question');
      const payload = { requestId: request.requestId, answer: 'Summary' };
      expect(await invoke(a, 'agent-reply', payload)).toBe(false);
      expect(await invoke(b, 'agent-reply', payload)).toBe(true);
      expect(await reply).toEqual({ answer: 'Summary' });
      expect(await invoke(b, 'agent-reply', payload)).toBe(false);
      await invoke(a, 'agent-ready');
      const { turnId } = await invoke(a, 'begin-turn', { mode: 'active' });
      const ask = () => invoke(a, 'ask-agent', { ...question, turnId });
      expect((await invoke(a, 'ask-agent', { ...question, turnId: 'expired' })).error).toMatch(/Invalid/);
      const pending = ask();
      const [, assigned] = b.chatView.webContents.send.mock.calls.at(-1);
      expect(assigned.delegated).toBe(true);
      expect((await invoke(b, 'ask-agent', { ...question, id: a.workspaceId })).error).toMatch(/forwarded/);
      const worker = await invoke(b, 'begin-turn', { mode: 'all' });
      expect((await invoke(b, 'execute-tool', {
        turnId: worker.turnId, windowId: 'A', toolName: 'delete_sequence',
      })).error).toMatch(/read-only/);
      await invoke(a, 'cancel-delegations', turnId);
      expect(await pending).toMatchObject({ error: 'Delegation cancelled.' });
      expect(b.chatView.webContents.send).toHaveBeenCalledWith('workspace-chat:agent-cancel', assigned.requestId);
      await invoke(b, 'end-turn', worker.turnId);
      for (let i = 0; i < 2; i++) {
        const next = ask();
        const [, task] = b.chatView.webContents.send.mock.calls.at(-1);
        await invoke(b, 'agent-reply', { requestId: task.requestId, answer: 'Done' });
        expect(await next).toEqual({ answer: 'Done' });
      }
      expect(await ask()).toMatchObject({ errorCode: 'DELEGATION_LIMIT_REACHED', remainingAssignments: 0 });
      await invoke(a, 'end-turn', turnId);
      const fresh = await invoke(a, 'begin-turn', { mode: 'active' });
      const query = () => invoke(a, 'ask-agent', { ...question, turnId: fresh.turnId });
      b.agentReady = false;
      expect(await query()).toMatchObject({ sourceStatus: 'UNAVAILABLE' });
      b.agentReady = true;
      const peerTurn = await invoke(b, 'begin-turn', { mode: 'active' });
      expect(await query()).toMatchObject({ sourceStatus: 'BUSY' });
      await invoke(b, 'end-turn', peerTurn.turnId);
      vi.useFakeTimers();
      try {
        const timedOut = query();
        await vi.advanceTimersByTimeAsync(55000);
        expect(await timedOut).toMatchObject({ sourceStatus: 'TIMEOUT' });
        expect(await query()).toMatchObject({ errorCode: 'DELEGATION_LIMIT_REACHED' });
      } finally {
        vi.useRealTimers();
      }
    } finally {
      for (const host of [a, b]) workspaceHostManager.workspaces.delete(host.workspaceId);
    }
  });

  it('formats peer agent names concisely from active genome, document, or cleaned window title', async () => {
    const handlers = new Map();
    const makeHost = (number, title) => ({
      workspaceId: 'workspace_host_' + number + '_1',
      window: fakeWindow({ title }),
      viewIds: [],
      documents: new Map(),
      stripOrder: [],
      chatView: fakeWindow(),
      agentReady: true,
    });
    const viewer = makeHost(1, 'CodeXomics v0.800 [win_1_1797911079037] - /Users/example/data/PBR322.gb');
    const genomeHost = makeHost(2, 'CodeXomics v0.800 [win_2_1797911079037] - /Users/example/data/PBR322.gb');
    const rawPathHost = makeHost(3, 'CodeXomics v0.800 [win_3_1797911079037] - /Users/example/data/ECOLI.gbk');
    const emptyHost = makeHost(4, 'CodeXomics v0.800 [win_4_1797911079037]');
    const docHost = makeHost(5, 'Molecular Actions');
    const longDocHost = makeHost(6, 'CodeXomics');
    genomeHost.activeViewId = 'win_2';
    genomeHost.viewIds.push('win_2');
    docHost.documents.set(1, { contextId: 'doc-1', title: 'Molecular Actions', kind: 'actions', isDestroyed: () => false });
    docHost.activeDocumentId = 1;
    longDocHost.documents.set(2, {
      contextId: 'doc-2',
      title: 'Comprehensive comparative genomics of Escherichia coli strains · CodeXomics',
      kind: 'citation',
      isDestroyed: () => false,
    });
    longDocHost.activeDocumentId = 2;

    const registry = registryOf([['win_2', fakeWindow(), 'PBR322.gb']]);
    registerWorkspaceChatIpcHandlers({
      ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
      toolGateway: { sendToWindow: vi.fn() },
      windowRegistry: registry,
      sessionStore: {},
    });
    const hosts = [viewer, genomeHost, rawPathHost, emptyHost, docHost, longDocHost];
    for (const host of hosts) workspaceHostManager.workspaces.set(host.workspaceId, host);
    try {
      const state = await handlers.get('workspace-chat:get-state')({ sender: viewer.chatView.webContents });
      const byId = new Map(state.agents.map(agent => [agent.id, agent.name]));
      expect(byId.get(genomeHost.workspaceId)).toBe('Agent 2 · PBR322.gb');
      expect(byId.get(rawPathHost.workspaceId)).toBe('Agent 3 · ECOLI.gbk');
      expect(byId.get(emptyHost.workspaceId)).toBe('Agent 4 · New Tab');
      expect(byId.get(docHost.workspaceId)).toBe('Agent 5 · Molecular Actions');
      expect(byId.get(longDocHost.workspaceId)).toBe('Agent 6 · Comprehensive comparative genomics of E…');
    } finally {
      for (const host of hosts) workspaceHostManager.workspaces.delete(host.workspaceId);
    }
  });

  it('allows one claim by the source workspace and rejects stale direct sends', async () => {
    const handlers = new Map();
    const source = fakeWindow();
    const host = { chatView: fakeWindow(), agentReady: true };
    const other = { chatView: fakeWindow(), agentReady: true };
    const registry = registryOf([['A', source]]);
    const entry = registry.get('A');
    const handle = { windowId: 'A', webContents: source.webContents };
    vi.spyOn(workspaceHostManager, 'getAllViewHandles').mockReturnValue([handle]);
    const current = vi.spyOn(workspaceHostManager, 'getWorkspaceForWindowId').mockReturnValue(host);
    vi.spyOn(workspaceHostManager, 'setWorkspaceChatVisible').mockReturnValue({ success: true });
    registerWorkspaceChatIpcHandlers({
      ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
      windowRegistry: registry,
      sessionStore: {},
    });
    const submit = kind => handlers.get('workspace-chat:submit')({ sender: source.webContents }, { kind, text: 'Hi' });
    const claim = recipient => handlers.get('workspace-chat:accept')(
      { sender: recipient.chatView.webContents },
      host.chatView.webContents.send.mock.calls.at(-1)[1]
    );
    const send = submit('send');
    expect(claim(other)).toBeNull();
    entry.loadId = 'new-load';
    expect(claim(host)).toBeNull();
    await expect(send).resolves.toMatchObject({ success: false });
    const draft = submit('draft');
    entry.loadId = 'next-load';
    expect(claim(host)).toMatchObject({ kind: 'draft', text: 'Hi', windowId: 'A' });
    expect(claim(host)).toBeNull();
    await expect(draft).resolves.toMatchObject({ success: true });
    const moved = submit('draft');
    current.mockReturnValue(other);
    expect(claim(host)).toBeNull();
    await expect(moved).resolves.toMatchObject({ success: false });
  });

  it('expands only unique versioned names on explicitly targeted, pinned workspace reads', async () => {
    const genomeName = 'sample__cxv-1798851854236-d4b2b092-cst_demo__.gbk';
    const windows = [
      { windowId: 'A', loadId: 'load1', genomeName },
      { windowId: 'B', genomeName: 'other.gb' },
    ];
    const chat = Object.assign(Object.create(ChatManager.prototype), {
      app: { __isWorkspaceChat: true },
      activeTurnTarget: { turnId: 'turn', windows, targetIds: ['A', 'B'], activeWindowId: 'A' },
    });
    const invoke = vi.fn(async (_, request) => ({ success: true, result: request }));
    vi.stubGlobal('ipcRenderer', { invoke });
    const run = async (extra = {}, tool = 'find_gene_by_name') => {
      const input = { name: 'item', windowId: 'A', expected_genome: 'sample', ...extra };
      const request = await chat.executeToolViaWorkspaceGateway(tool, Object.freeze(input));
      expect(request.expectedGenome).toBe(request.parameters.expected_genome);
      return request.parameters.expected_genome;
    };
    try {
      expect(await run()).toBe(genomeName);
      expect(await run({ expected_genome: 'Sample.gbk' })).toBe(genomeName);
      expect(await run({ navigate_to_gene: true })).toBe('sample');
      expect(await run({}, 'create_annotation')).toBe('sample');
      expect(await run({ windowId: undefined })).toBe('sample');
      expect(await run({ windowId: 'B', expected_genome: 'other' })).toBe('other');
      const stale = genomeName.replace('d4b2b092', '00000000');
      expect(await run({ expected_genome: stale })).toBe(stale);
      expect(await run({ expected_genome: 'sam' })).toBe('sam');
      windows[1].genomeName = stale;
      expect(await run()).toBe('sample');
      windows[1].genomeName = 'sample.gbk';
      expect(await run()).toBe('sample');
      windows[1].genomeName = 'other.gb';
      windows[0].loadId = null;
      expect(await run()).toBe('sample');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps the live renderer identity checks after expanding a workspace display name', async () => {
    const InternalMCPServer = require('../../src/renderer/modules/InternalMCPServer');
    const handlers = new Map();
    const sender = fakeWindow().webContents;
    const genomeName = 'sample__cxv-1798851854236-d4b2b092-cst_demo__.gbk';
    const registry = registryOf([['A', fakeWindow(), genomeName]]);
    registry.get('A').loadId = 'load1';
    const executeToolByName = vi.fn(async () => ({ success: true, found: false }));
    const server = Object.create(InternalMCPServer.prototype);
    server.genomeStudio = { currentGenomeName: genomeName, genomeLoadId: 'load1', chatManager: { executeToolByName } };
    const gateway = new ToolGateway({ getWindowRegistry: () => registry });
    gateway.sendToWindow = (_, req) => server.executeMethod('findGeneByName', req.parameters, req.executionContext);
    vi.spyOn(workspaceHostManager, 'getWorkspaceForChatWebContents').mockReturnValue({
      viewIds: ['A'],
      activeViewId: 'A',
    });
    registerWorkspaceChatIpcHandlers({
      ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
      toolGateway: gateway,
      windowRegistry: registry,
      sessionStore: {},
    });
    const invoke = async (channel, data) => handlers.get(channel)({ sender }, data);
    const chat = Object.assign(Object.create(ChatManager.prototype), {
      app: { __isWorkspaceChat: true },
      emit: vi.fn(),
      workspaceScope: { mode: 'all' },
    });
    vi.stubGlobal('ipcRenderer', { invoke });
    const lookup = () =>
      chat.executeToolViaWorkspaceGateway('find_gene_by_name', {
        windowId: 'A',
        name: 'item',
        expected_genome: 'sample',
      });
    try {
      chat.activeTurnTarget = await chat.captureTurnWorkspaceTarget();
      expect(await lookup()).toMatchObject({ _meta: { windowId: 'A', genomeName }, result: { found: false } });
      expect(executeToolByName.mock.calls[0][1]).toEqual({ name: 'item' });
      server.genomeStudio.currentGenomeName = genomeName.replace('d4b2b092', 'aaaaaaaa');
      await expect(lookup()).rejects.toMatchObject({ errorCode: 'GENOME_MISMATCH', sideEffectsOccurred: false });
      server.genomeStudio.currentGenomeName = genomeName;
      server.genomeStudio.genomeLoadId = 'load2';
      await expect(lookup()).rejects.toThrow(/Genome changed/);
      expect(executeToolByName).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('pins active, selected and all targets across focus changes and rejects stale or widened calls', async () => {
    const handlers = new Map();
    const sender = fakeWindow().webContents;
    const workspace = { activeViewId: 'A', viewIds: ['A', 'B', 'C'] };
    const registry = registryOf(workspace.viewIds.map(id => [id, fakeWindow()]));
    vi.spyOn(workspaceHostManager, 'getWorkspaceForChatWebContents').mockImplementation(wc =>
      wc === sender ? workspace : null
    );
    vi.spyOn(workspaceHostManager, 'getWorkspaceChatState').mockImplementation(() => ({
      activeWindowId: workspace.activeViewId,
    }));
    const gateway = new ToolGateway({ getWindowRegistry: () => registry });
    gateway.sendToWindow = vi.fn(async () => ({ success: true }));
    registerWorkspaceChatIpcHandlers({
      ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
      toolGateway: gateway,
      windowRegistry: registry,
      sessionStore: {},
    });
    const invoke = async (channel, data) => handlers.get(channel)({ sender }, data);
    const chat = Object.assign(Object.create(ChatManager.prototype), {
      app: { __isWorkspaceChat: true },
      emit: vi.fn(),
      workspaceScope: { mode: 'active', windowIds: [] },
    });
    const query = windowIds => chat.runOnTabs({ tool: 'get_genome_info', windowIds });
    vi.stubGlobal('ipcRenderer', { invoke });
    try {
      chat.chatBoxSettingsManager = { getSetting: () => 'full_access' };
      chat.activeTurnTarget = await chat.captureTurnWorkspaceTarget();
      expect(chat.activeTurnTarget.mode).toBe('all');
      expect(chat.resolveScopedWindowIds()).toEqual(['A', 'B', 'C']);
      expect(chat.workspaceScope.mode).toBe('active');
      await invoke('workspace-chat:end-turn', chat.activeTurnTarget.turnId);
      chat.chatBoxSettingsManager = null;
      chat.activeTurnTarget = await chat.captureTurnWorkspaceTarget();
      workspace.activeViewId = 'C';
      chat.setWorkspaceScope({ mode: 'all' });
      expect((await query()).results.map(row => row.windowId)).toEqual(['A']);
      const oldTurn = chat.activeTurnTarget.turnId;
      chat.setWorkspaceScope({ mode: 'selected', windowIds: ['B', 'A'] });
      chat.activeTurnTarget = await chat.captureTurnWorkspaceTarget();
      const { turnId } = chat.activeTurnTarget;
      await invoke('workspace-chat:end-turn', oldTurn);
      expect((await query()).results.map(row => row.windowId)).toEqual(['A', 'B']);
      expect((await query(['B'])).tabCount).toBe(1);
      expect((await query(['B', 'C'])).success).toBe(false);
      expect((await query([])).success).toBe(false);
      await expect(chat.executeToolViaWorkspaceGateway('get_genome_info', { windowId: 'C' })).rejects.toThrow(/scope/);
      await expect(chat.executeToolViaWorkspaceGateway('create_annotation')).rejects.toThrow(/explicit/);
      await expect(chat.executeToolViaWorkspaceGateway('get_current_state', { targetViewId: 'v' })).rejects.toThrow(
        /explicit/
      );
      await expect(
        chat.executeToolViaWorkspaceGateway('find_gene_by_name', { navigate_to_gene: true })
      ).rejects.toThrow(/explicit/);
      expect((await chat.executeLocalTool('close_genome_tab', { windowId: 'C' })).error).toMatch(/outside/);
      gateway.sendToWindow.mockClear();
      for (const windowIds of [null, [], ['C']]) {
        expect(
          await invoke('workspace-chat:run-on-windows', { tool: 'get_genome_info', windowIds, turnId })
        ).toMatchObject({ success: false });
      }
      for (const id of [oldTurn, undefined]) {
        expect(
          await invoke('workspace-chat:execute-tool', { toolName: 'get_genome_info', windowId: 'A', turnId: id })
        ).toMatchObject({ success: false });
      }
      expect(gateway.sendToWindow).not.toHaveBeenCalled();
      chat.setWorkspaceScope({ mode: 'all' });
      chat.activeTurnTarget = await chat.captureTurnWorkspaceTarget();
      registry.get('A').loadId = 'replacement';
      expect((await query()).success).toBe(false);
      await expect(chat.executeToolViaWorkspaceGateway('get_current_state', { windowId: 'A' })).rejects.toThrow(
        /Genome changed/
      );
      chat.activeTurnTarget = await chat.captureTurnWorkspaceTarget();
      registry.set('D', { window: fakeWindow() });
      gateway.sendToWindow.mockClear();
      expect((await query()).tabCount).toBe(3);
      expect(
        gateway.sendToWindow.mock.calls.find(([win]) => win === registry.get('A').window)[1].executionContext
      ).toMatchObject({ expectedGenomeLoadId: 'replacement' });
      registry.delete('B');
      expect((await query()).success).toBe(false);
      await invoke('workspace-chat:end-turn', chat.activeTurnTarget.turnId);
      expect((await query()).success).toBe(false);
      // The IPC boundary must reject stale selections even if the renderer sends only live IDs.
      expect(
        await invoke('workspace-chat:begin-turn', {
          mode: 'selected',
          windowIds: ['A'],
          bindings: [
            { windowId: 'A', genomeId: null, sourceSha256: null },
            { windowId: 'B', genomeId: 'missing', sourceSha256: 'v1' },
          ],
        })
      ).toMatchObject({ success: false });
      for (const windowIds of [[], ['B'], ['A', 'B']]) {
        chat.setWorkspaceScope({ mode: 'selected', windowIds });
        await expect(chat.captureTurnWorkspaceTarget()).rejects.toThrow(/scope unavailable/);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('relays benchmark frames to the originating workspace only and retains the final frame', async () => {
    const handlers = new Map();
    const origin = fakeWindow().webContents;
    const unrelated = fakeWindow().webContents;
    const chat = fakeWindow().webContents;
    const workspace = { chatView: { webContents: chat } };
    vi.spyOn(workspaceHostManager, 'getAllViewHandles').mockReturnValue([
      { windowId: 'bench', webContents: origin, genomeName: 'ECOLI.gbk' },
    ]);
    vi.spyOn(workspaceHostManager, 'getWorkspaceForWindowId').mockReturnValue(workspace);
    vi.spyOn(workspaceHostManager, 'getWorkspaceForChatWebContents').mockImplementation(sender => {
      return sender === chat ? workspace : null;
    });
    const show = vi.spyOn(workspaceHostManager, 'setWorkspaceChatVisible').mockImplementation(() => {});
    const toolGateway = { execute: vi.fn().mockResolvedValue({ ok: true }) };
    registerWorkspaceChatIpcHandlers({
      ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
      sessionStore: {},
      windowRegistry: registryOf([
        ['bench', fakeWindow()],
        ['other_tab', fakeWindow()],
      ]),
      toolGateway,
    });

    const publish = handlers.get('workspace-chat:benchmark-display');
    const read = handlers.get('workspace-chat:get-benchmark-display');
    const { turnId } = await handlers.get('workspace-chat:begin-turn')({ sender: chat }, { mode: 'all' });
    const executeTool = (event, data) => handlers.get('workspace-chat:execute-tool')(event, { ...data, turnId });
    publish({ sender: unrelated }, { phase: 'start', html: '' });
    expect(chat.send).not.toHaveBeenCalled();
    publish({ sender: origin }, { phase: 'start', html: '' });
    expect(show).toHaveBeenCalledWith(workspace, true, { focus: false });
    publish({ sender: origin }, { phase: 'update', html: '<div>Running a test</div>' });
    expect(chat.send).toHaveBeenLastCalledWith('workspace-chat:benchmark-display', {
      run: 1,
      active: true,
      html: '<div>Running a test</div>',
      windowId: 'bench',
      genomeName: 'ECOLI.gbk',
    });
    expect(read({ sender: unrelated })).toBeUndefined();

    // Mutating tool on the tab running an active benchmark is blocked.
    const blockedOnBenchmarkTab = await executeTool(
      { sender: chat },
      { toolName: 'create_annotation', parameters: { name: 'x' }, windowId: 'bench' }
    );
    expect(blockedOnBenchmarkTab.success).toBe(false);
    expect(blockedOnBenchmarkTab.error).toMatch(/Benchmark safety guard/);
    expect(toolGateway.execute).not.toHaveBeenCalled();

    // Read-only tools, benchmark control tools, and mutating tools on other tabs remain allowed.
    const readOnBenchmarkTab = await executeTool(
      { sender: chat },
      { toolName: 'get_genome_info', parameters: {}, windowId: 'bench' }
    );
    expect(readOnBenchmarkTab.success).toBe(true);
    const stopBenchmarkCall = await executeTool(
      { sender: chat },
      { toolName: 'stop_benchmark', parameters: {}, windowId: 'bench' }
    );
    expect(stopBenchmarkCall.success).toBe(true);
    const mutateOtherTab = await executeTool(
      { sender: chat },
      { toolName: 'create_annotation', parameters: { name: 'x' }, windowId: 'other_tab' }
    );
    expect(mutateOtherTab.success).toBe(true);

    publish({ sender: origin }, { phase: 'finish', html: '<div>Test complete</div>' });
    publish({ sender: origin }, { phase: 'update', html: 'Late update' });
    expect(read({ sender: chat })).toEqual({
      run: 1,
      active: false,
      html: '<div>Test complete</div>',
      windowId: 'bench',
      genomeName: 'ECOLI.gbk',
    });
    expect(origin.listenerCount('destroyed')).toBe(0);

    // Once benchmark finishes, mutating tools on that tab are allowed again.
    const mutateAfterFinish = await executeTool(
      { sender: chat },
      { toolName: 'create_annotation', parameters: { name: 'y' }, windowId: 'bench' }
    );
    expect(mutateAfterFinish.success).toBe(true);
  });

  it('routes benchmark tools when active scope is a document tab or another genome tab', async () => {
    const handlers = new Map();
    const benchWin = fakeWindow({ title: 'ECOLI' });
    const otherWin = fakeWindow({ title: 'PUC19' });
    const chatWin = fakeWindow();
    const detachedChatWin = fakeWindow();
    const doc = {
      id: 7,
      contextId: 'document-report',
      title: 'Benchmark Report',
      kind: 'tool',
      isDestroyed: () => false,
      source: { windowId: 'bench', isDestroyed: () => false },
      webContents: { executeJavaScript: vi.fn().mockResolvedValue('Report text') },
    };
    const host = {
      workspaceId: 'workspace_host_1_bench',
      window: fakeWindow(),
      viewIds: ['bench', 'other'],
      activeViewId: 'other',
      activeDocumentId: 7,
      documents: new Map([[7, doc]]),
      stripOrder: ['bench', 'other', 7],
      chatView: chatWin,
    };
    const detachedHost = {
      workspaceId: 'workspace_host_2_detached',
      window: fakeWindow(),
      viewIds: [],
      activeViewId: null,
      activeDocumentId: 7,
      documents: new Map([[7, doc]]),
      stripOrder: [7],
      chatView: detachedChatWin,
    };
    vi.spyOn(workspaceHostManager, 'getAllViewHandles').mockReturnValue([
      { windowId: 'bench', webContents: benchWin.webContents, genomeName: 'ECOLI.gbk' },
    ]);
    vi.spyOn(workspaceHostManager, 'getWorkspaceForWindowId').mockImplementation(id =>
      id === 'bench' || id === 'other' ? host : null
    );
    vi.spyOn(workspaceHostManager, 'getWorkspaceForChatWebContents').mockImplementation(sender => {
      if (sender === chatWin.webContents) return host;
      if (sender === detachedChatWin.webContents) return detachedHost;
      return null;
    });
    vi.spyOn(workspaceHostManager, 'setWorkspaceChatVisible').mockImplementation(() => {});

    const toolGateway = { execute: vi.fn().mockResolvedValue({ success: true, totalRuns: 1 }) };
    const registry = registryOf([
      ['bench', benchWin, 'ECOLI.gbk'],
      ['other', otherWin, 'PUC19.gbk'],
    ]);
    registerWorkspaceChatIpcHandlers({
      ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
      sessionStore: {},
      windowRegistry: registry,
      toolGateway,
    });
    workspaceHostManager.workspaces.set(host.workspaceId, host);
    workspaceHostManager.workspaces.set(detachedHost.workspaceId, detachedHost);

    const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
    const prevWindow = globalThis.window;
    const prevIpc = globalThis.window?.ipcRenderer;
    try {
      // Record a finished benchmark on 'bench' in host.
      const publish = handlers.get('workspace-chat:benchmark-display');
      publish({ sender: benchWin.webContents }, { phase: 'start', html: '' });
      publish({ sender: benchWin.webContents }, { phase: 'finish', html: '<div>Done</div>' });

      // Active tab is the document tab ('document-report'): scope has no genome targets.
      const docTurn = await handlers.get('workspace-chat:begin-turn')(
        { sender: chatWin.webContents },
        { mode: 'active' }
      );
      expect(docTurn.targetIds).toEqual(['document-report']);

      globalThis.window = globalThis.window || {};
      globalThis.window.ipcRenderer = {
        invoke: (channel, data) => handlers.get(channel)({ sender: chatWin.webContents }, data),
      };
      const chat = Object.assign(Object.create(ChatManager.prototype), {
        activeTurnTarget: { ...docTurn, scope: { mode: 'active', windowIds: docTurn.targetIds } },
        isWorkspaceChatMode: () => true,
      });

      // Genome tools still reject a document-only scope.
      await expect(chat.executeToolViaWorkspaceGateway('get_genome_info', {})).rejects.toThrow(
        /no genome target/i
      );

      // Benchmark results succeed from the document-only scope and route to 'bench'.
      const results = await chat.executeToolViaWorkspaceGateway('get_benchmark_results', {});
      expect(results).toEqual({ success: true, totalRuns: 1 });
      expect(toolGateway.execute).toHaveBeenLastCalledWith(
        expect.objectContaining({ toolName: 'get_benchmark_results', windowId: 'bench' })
      );

      // When scoped to 'other' genome tab, get_benchmark_results still routes to 'bench',
      // while start_benchmark after a finished run targets the scoped 'other' tab.
      host.activeDocumentId = null;
      const otherTurn = await handlers.get('workspace-chat:begin-turn')(
        { sender: chatWin.webContents },
        { mode: 'active' }
      );
      chat.activeTurnTarget = { ...otherTurn, scope: { mode: 'active', windowIds: otherTurn.targetIds } };
      await chat.executeToolViaWorkspaceGateway('get_benchmark_results', {});
      expect(toolGateway.execute).toHaveBeenLastCalledWith(
        expect.objectContaining({ toolName: 'get_benchmark_results', windowId: 'bench' })
      );
      await chat.executeToolViaWorkspaceGateway('start_benchmark', {});
      expect(toolGateway.execute).toHaveBeenLastCalledWith(
        expect.objectContaining({ toolName: 'start_benchmark', windowId: 'other' })
      );

      // A detached document host without viewIds resolves via doc.source.windowId.
      const detachedTurn = await handlers.get('workspace-chat:begin-turn')(
        { sender: detachedChatWin.webContents },
        { mode: 'active' }
      );
      const detachedRes = await handlers.get('workspace-chat:execute-tool')(
        { sender: detachedChatWin.webContents },
        { toolName: 'get_benchmark_results', parameters: {}, turnId: detachedTurn.turnId }
      );
      expect(detachedRes.success).toBe(true);
      expect(toolGateway.execute).toHaveBeenLastCalledWith(
        expect.objectContaining({ toolName: 'get_benchmark_results', windowId: 'bench' })
      );

      // When no live genome window exists for the detached host, return a clear error.
      doc.source = { windowId: 'closed_win', isDestroyed: () => true };
      const missingRes = await handlers.get('workspace-chat:execute-tool')(
        { sender: detachedChatWin.webContents },
        { toolName: 'get_benchmark_results', parameters: {}, turnId: detachedTurn.turnId }
      );
      expect(missingRes.success).toBe(false);
      expect(missingRes.error).toMatch(/No open genome window/i);
    } finally {
      if (!hadWindow) {
        delete globalThis.window;
      } else {
        globalThis.window = prevWindow;
        if (prevIpc === undefined) delete globalThis.window.ipcRenderer;
        else globalThis.window.ipcRenderer = prevIpc;
      }
      workspaceHostManager.workspaces.delete(host.workspaceId);
      workspaceHostManager.workspaces.delete(detachedHost.workspaceId);
    }
  });

  it('enforces cross-genome mutation safety while allowing read-only tools and fan-out', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cx-wsipc-'));
    tempDirs.push(dir);
    const handlers = new Map();
    const ipcMain = new EventEmitter();
    ipcMain.handle = (channel, fn) => handlers.set(channel, fn);

    const w1 = fakeWindow({ focused: true, title: 'K12' });
    const w2 = fakeWindow({ title: 'O157' });
    const registry = registryOf([
      ['win_1', w1, 'K12.gbk'],
      ['win_2', w2, 'O157.gbk'],
    ]);
    const gateway = new ToolGateway({ getWindowRegistry: () => registry, logger: { warn: vi.fn() } });
    gateway.attachIpc(ipcMain);

    registerWorkspaceChatIpcHandlers({
      ipcMain,
      app: { getPath: () => dir },
      BrowserWindow: { fromWebContents: () => null },
      windowRegistry: registry,
      toolGateway: gateway,
      getCurrentMainWindow: () => w1,
    });

    // Mutating tool without explicit windowId in multi-genome scope is blocked.
    const blockedMutation = await handlers.get('workspace-chat:execute-tool')(
      { sender: w1.webContents },
      { toolName: 'create_annotation', parameters: { name: 'x' }, requireExplicitTarget: true }
    );
    expect(blockedMutation.success).toBe(false);
    expect(blockedMutation.error).toMatch(/Cross-genome safety guard/);

    // Read-only tool with fallbackWindowId routes cleanly and carries _meta.
    const readPromise = handlers.get('workspace-chat:execute-tool')(
      { sender: w1.webContents },
      { toolName: 'get_genome_info', parameters: {}, fallbackWindowId: 'win_2', requireExplicitTarget: true }
    );
    const call = w2.webContents.send.mock.calls[0][1];
    ipcMain.emit(
      'mcp-tool-response',
      { sender: w2.webContents },
      { requestId: call.requestId, success: true, result: { genome: 'O157' } }
    );
    const readRes = await readPromise;
    expect(readRes.success).toBe(true);
    expect(readRes.result).toEqual({ genome: 'O157', _meta: { windowId: 'win_2', genomeName: 'O157.gbk' } });

    // Unknown settings channel is rejected.
    const badSettings = await handlers.get('workspace-chat:open-settings')({ sender: w1.webContents }, 'evil-channel');
    expect(badSettings.success).toBe(false);

    // Allowed settings channel forwards to active genome window.
    const okSettings = await handlers.get('workspace-chat:open-settings')(
      { sender: w1.webContents },
      'chatbox-settings'
    );
    expect(okSettings.success).toBe(true);
    expect(w1.webContents.send).toHaveBeenCalledWith('chatbox-settings', undefined);
    await handlers.get('workspace-chat:open-settings')(
      { sender: w1.webContents },
      { channel: 'open-settings', pane: 'skills' }
    );
    expect(w1.webContents.send).toHaveBeenCalledWith('open-settings', 'skills');
  });
});

describe('DynamicToolsSnapshotAdapter multi-genome prompt and schema injection', () => {
  const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');

  it('keeps single-window prompts and schemas untouched, and enriches multi-genome contexts', async () => {
    const adapter = new DynamicToolsSnapshotAdapter(manifest, null);

    // Single-window context: no workspace section, no injected windowId parameter.
    const single = await adapter.generateDynamicSystemPrompt('find gene lacZ', {
      hasData: true,
      hasNetwork: true,
      hasAuth: true,
      genomeBrowser: { currentChromosome: 'NC_000913', availableChromosomes: ['NC_000913'] },
    });
    expect(single.systemPrompt).not.toContain('Workspace Chat Scope:');
    const singleFind = single.nativeTools.find(t => t.function.name === 'find_gene_by_name');
    expect(singleFind).toBeDefined();
    expect(singleFind.function.parameters.properties.windowId).toBeUndefined();

    // Multi-genome context: includes Workspace Chat Scope, run_on_tabs, and windowId/expected_genome on genome tools.
    const multi = await adapter.generateDynamicSystemPrompt('find gene lacZ', {
      hasData: true,
      hasNetwork: true,
      hasAuth: true,
      isWorkspaceChat: true,
      activeWindowId: 'win_1',
      workspaceScope: { mode: 'all', windowIds: ['win_1', 'win_2'] },
      workspaceWindows: [
        { windowId: 'win_1', genomeName: 'E_coli_K12.gbk', isActiveInWorkspace: true },
        { windowId: 'win_2', genomeName: 'E_coli_O157.gbk', isActiveInWorkspace: false },
      ],
      genomeBrowser: { currentChromosome: 'NC_000913', availableChromosomes: ['NC_000913'] },
    });
    expect(multi.systemPrompt).toContain('Workspace Chat Scope: All Open Genomes (2)');
    expect(multi.systemPrompt).toContain('win_1: E_coli_K12.gbk [ACTIVE, IN SCOPE]');
    expect(multi.systemPrompt).toContain('win_2: E_coli_O157.gbk [IN SCOPE]');
    expect(multi.toolsUsed).toContain('run_on_tabs');

    const multiFind = multi.nativeTools.find(t => t.function.name === 'find_gene_by_name');
    expect(multiFind.function.parameters.properties.windowId).toBeDefined();
    expect(multiFind.function.parameters.properties.expected_genome).toBeDefined();

    // run_on_tabs itself must NOT get a redundant single windowId injected.
    const multiFanout = multi.nativeTools.find(t => t.function.name === 'run_on_tabs');
    expect(multiFanout).toBeDefined();
    expect(multiFanout.function.parameters.properties.windowId).toBeUndefined();
    expect(multiFanout.function.parameters.properties.windowIds).toBeDefined();
  });
});

describe('workspace-chat.html end-to-end renderer boot', () => {
  it('boots WorkspaceChatHost and renders #llmChatPanel, scope bar, and session hooks without errors', async () => {
    const { JSDOM } = require('jsdom');
    const htmlPath = path.resolve(process.cwd(), 'src/renderer/workspace-chat.html');
    const html = fs.readFileSync(htmlPath, 'utf8');
    const bodyMarkup = html.match(/<body[^>]*>([\s\S]*?)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');

    const dom = new JSDOM(`<!doctype html><html><body class="workspace-chat-body">${bodyMarkup}</body></html>`, {
      url: 'http://localhost/src/renderer/workspace-chat.html?workspaceChat=1&workspaceId=ws_boot',
      runScripts: 'dangerously',
    });
    const win = dom.window;
    const pageErrors = [];
    win.addEventListener('error', e => pageErrors.push(e.message));

    const savedSessions = [];
    const mockConfig = {
      llm: {
        currentProvider: 'zhongkeyu',
        modelTypes: { main: { provider: 'zhongkeyu', model: 'deepseek-v4.1-flash' } },
        providers: {
          zhongkeyu: {
            enabled: true,
            apiKey: 'sk-test-key',
            baseUrl: 'https://zhongkeyu.com/v1',
            model: 'deepseek-v4.1-flash',
            modelsSource: 'remote',
            remoteModels: ['deepseek-v4.1-flash', 'gpt-5.6-sol'],
            availableModels: ['deepseek-v4.1-flash', 'gpt-5.6-sol'],
          },
        },
      },
    };
    win.ipcRenderer = {
      invoke: async (channel, arg) => {
        if (channel === 'config:load') return { success: true, config: mockConfig };
        if (channel === 'workspace-chat:get-state') {
          return {
            success: true,
            workspaceId: 'ws_boot',
            activeWindowId: 'win_1',
            chatVisible: true,
            windows: [
              { windowId: 'win_1', genomeName: 'pUC19_L09137.gbk', isActiveInWorkspace: true },
              { windowId: 'win_2', genomeName: 'E_coli_K12.gbk', isActiveInWorkspace: false },
            ],
          };
        }
        if (channel === 'workspace-chat:sessions:get') {
          return {
            success: true,
            session: {
              id: arg,
              messages: [{ sender: 'user', message: 'Older text-only session' }],
              scope: { mode: 'selected', windowIds: ['closed-tab'] },
            },
          };
        }
        if (channel === 'workspace-chat:sessions:save') {
          savedSessions.push(arg);
          return { success: true, session: { id: 'ws_chat_boot_1', ...arg } };
        }
        if (channel === 'tool-registry:get-snapshot') return { tools: [], categories: {} };
        if (channel === 'skill-registry:get-snapshot') return { skills: [] };
        if (channel === 'get-locale-data') return {};
        if (channel === 'get-app-paths') return { userData: os.tmpdir(), appPath: process.cwd() };
        return { success: true };
      },
      on: vi.fn(),
      send: () => {},
      removeListener: () => {},
      removeAllListeners: () => {},
    };
    win.electronAPI = {
      ipcRenderer: win.ipcRenderer,
      loadConfigData: async () => ({ success: true, config: mockConfig }),
      platform: () => 'darwin',
      getToolRegistrySnapshot: async () => ({ tools: [], categories: {} }),
      getSkillRegistrySnapshot: async () => ({ skills: [] }),
    };
    win.nodeAPI = { platform: 'darwin', isDevelopment: false };
    win.path = path;
    win.os = os;

    const scripts = [...html.matchAll(/<script[^>]*src="([^"]+)"[^>]*>/g)].map(m => m[1]);
    const loaded = new Set();
    for (const src of scripts) {
      const full = path.resolve(process.cwd(), 'src/renderer', src);
      if (!fs.existsSync(full)) continue;
      loaded.add(full);
      const el = win.document.createElement('script');
      el.textContent = fs.readFileSync(full, 'utf8');
      win.document.body.appendChild(el);
    }
    win._loadLocalScript = src => {
      const full = path.resolve(process.cwd(), 'src/renderer', src);
      if (loaded.has(full) || !fs.existsSync(full)) return;
      loaded.add(full);
      const el = win.document.createElement('script');
      el.textContent = fs.readFileSync(full, 'utf8');
      win.document.body.appendChild(el);
    };
    win.eval(`
      ChatManager.prototype.loadScript = async function(src) { window._loadLocalScript(src); };
      if (typeof PluginManagerV2 !== 'undefined') {
        PluginManagerV2.prototype._performInitialization = async function() { this.isInitialized = true; };
      }
      if (typeof MultiAgentSystem !== 'undefined') {
        ChatManager.prototype.initializeMultiAgentSystem = async function() {};
      }
    `);

    const host = new win.WorkspaceChatHost();
    await host.initialize();

    expect(pageErrors).toEqual([]);
    const [, setActive] = win.ipcRenderer.on.mock.calls.find(
      ([channel]) => channel === 'workspace-chat:splitter-active'
    );
    setActive({}, true);
    expect(win.document.body.classList.contains('workspace-splitter-active')).toBe(true);
    setActive({}, false);
    expect(win.document.body.classList.contains('workspace-splitter-active')).toBe(false);
    expect(win.document.getElementById('llmChatPanel')).not.toBeNull();
    expect(win.document.getElementById('workspaceScopeBar')).not.toBeNull();
    const draftInput = win.document.getElementById('chatInput');
    const [, addCitation] = win.ipcRenderer.on.mock.calls.find(([channel]) => channel === 'workspace-chat:citation');
    draftInput.value = 'Existing draft';
    addCitation({}, 'PMID:123');
    expect(draftInput.value).toBe('Existing draft\n\nPMID:123');
    expect(win.document.activeElement).toBe(draftInput);
    draftInput.value = '';
    expect(win.document.querySelectorAll('.workspace-genome-pill')).toHaveLength(2);
    expect(win.document.getElementById('workspaceScopePills').textContent).toContain('pUC19_L09137.gbk');
    expect(win.document.getElementById('workspaceScopePills').textContent).toContain('E_coli_K12.gbk');
    const [, renderBenchmark] = win.ipcRenderer.on.mock.calls.find(
      ([channel]) => channel === 'workspace-chat:benchmark-display'
    );
    const chatPanel = win.document.getElementById('llmChatPanel');
    const switcher = win.document.getElementById('workspaceViewSwitcher');
    const benchmark = win.document.querySelector('.workspace-benchmark-display');
    const chatTab = switcher.querySelector('[data-workspace-view-tab="chat"]');
    const benchmarkTab = switcher.querySelector('[data-workspace-view-tab="benchmark"]');
    const notice = win.document.querySelector('.workspace-benchmark-chat-notice');
    const analyzeBtn = benchmark.querySelector('[data-action="analyze-in-chat"]');
    const dismissBtn = switcher.querySelector('.workspace-benchmark-dismiss-btn');

    // View switcher stays hidden until a benchmark frame arrives.
    expect(switcher.hidden).toBe(true);
    expect(chatPanel.dataset.workspaceView).toBe('chat');

    renderBenchmark(
      {},
      {
        run: 1,
        active: true,
        windowId: 'win_2',
        genomeName: 'E_coli_K12.gbk',
        html: '<div>Test running<img src=x onerror="alert(1)"></div>',
      }
    );
    expect(switcher.hidden).toBe(false);
    expect(chatPanel.dataset.workspaceView).toBe('benchmark');
    expect(benchmark.hidden).toBe(false);
    expect(benchmark.textContent).toContain('Isolated context · E_coli_K12.gbk');
    expect(benchmark.textContent).toContain('Test running');
    expect(benchmark.querySelector('img')).toBeNull();
    expect(win.document.getElementById('chatMessages').textContent).not.toContain('Test running');
    expect(analyzeBtn.hidden).toBe(true);
    expect(dismissBtn.hidden).toBe(true);

    // Switching back to Chat during an active benchmark shows the isolation notice and stays in Chat on updates.
    chatTab.click();
    expect(chatPanel.dataset.workspaceView).toBe('chat');
    expect(benchmark.hidden).toBe(true);
    expect(notice.hidden).toBe(false);
    expect(notice.textContent).toContain('E_coli_K12.gbk');

    const streamFrame = token =>
      `<div class="message">Prompt</div><div class="message"><details><summary>Round</summary>${token}</details></div>`;
    renderBenchmark({}, { run: 1, active: true, genomeName: 'E_coli_K12.gbk', html: streamFrame('First') });
    expect(chatPanel.dataset.workspaceView).toBe('chat');
    benchmarkTab.click();
    expect(chatPanel.dataset.workspaceView).toBe('benchmark');
    expect(notice.hidden).toBe(true);

    const prompt = benchmark.querySelector('.message');
    const round = benchmark.querySelector('details');
    round.open = true;
    renderBenchmark({}, { run: 1, active: true, genomeName: 'E_coli_K12.gbk', html: streamFrame('First token') });
    expect(benchmark.querySelector('.message')).toBe(prompt);
    expect(benchmark.querySelector('details')).toBe(round);
    expect(round.open).toBe(true);
    expect(round.textContent).toContain('First token');
    renderBenchmark({}, { run: 2, active: true, genomeName: 'E_coli_K12.gbk', html: streamFrame('Next run') });
    expect(benchmark.querySelector('details').open).toBe(false);

    renderBenchmark({}, { run: 2, active: false, genomeName: 'E_coli_K12.gbk', html: '<div>Test complete</div>' });
    expect(benchmark.querySelector('.message')).toBeNull();
    expect(benchmark.textContent).toContain('Test complete');
    expect(analyzeBtn.hidden).toBe(false);
    expect(dismissBtn.hidden).toBe(false);

    // Clicking "Analyze in Chat" switches back to Chat and pre-fills the prompt.
    analyzeBtn.click();
    expect(chatPanel.dataset.workspaceView).toBe('chat');
    expect(win.document.getElementById('chatInput').value).toContain('benchmark results');
    win.document.getElementById('chatInput').value = '';

    // Dismissing a completed benchmark hides the switcher and returns to normal Chat.
    dismissBtn.click();
    expect(switcher.hidden).toBe(true);
    expect(chatPanel.dataset.workspaceView).toBe('chat');

    // Workspace Chat has no genome-window services. Exercise the full dispatcher.
    expect(win.FileOperationService).toBeUndefined();
    for (const format of ['summary', 'detailed']) {
      await expect(
        win.chatManager.executeToolByName('list_available_tools', { format, include_details: format === 'detailed' })
      ).resolves.toMatchObject({ success: true });
    }
    await expect(win.chatManager.executeToolByName('list_genome_tabs', {})).resolves.toMatchObject({
      success: true,
      tabCount: 2,
      activeWindowId: 'win_1',
    });
    await expect(win.chatManager.executeToolByName('list_tasks', {})).resolves.toMatchObject({
      success: true,
      tasks: [],
    });

    // Verify session persistence hooks addMessageToChat cleanly without throwing.
    win.chatManager.addMessageToChat('Compare lacZ across genomes', 'user');
    await host.saveCurrentSession();
    expect(savedSessions).toHaveLength(1);
    expect(savedSessions[0].messages[0].message).toBe('Compare lacZ across genomes');

    // Switching before the debounce fires must save the outgoing messages
    // under their own session ID, then restore only the selected conversation.
    const firstId = host.currentSessionId;
    win.chatManager.addMessageToChat('Pending answer', 'assistant');
    await host.loadSession('legacy');
    expect(savedSessions.at(-1).id).toBe(firstId);
    expect(savedSessions.at(-1).messages.at(-1).message).toBe('Pending answer');
    expect(host.currentSessionId).toBe('legacy');
    expect(host._saveSessionTimer).toBeNull();
    expect(win.chatManager.configManager.getChatHistory()).toEqual([
      expect.objectContaining({ message: 'Older text-only session', id: expect.any(String) }),
    ]);
    expect(win.document.getElementById('workspaceScopeHint').textContent).toContain('Selection unavailable');
    win.document.querySelector('.workspace-genome-pill').click();
    expect(win.chatManager.getWorkspaceScope().windowIds).toEqual(['win_1']);
    await host.flushSessionSave();
    expect(savedSessions.at(-1).id).toBe('legacy');
    expect(savedSessions.at(-1).messages).toHaveLength(1);

    // Recovery must preserve an uncommitted local edit, recognize a copy
    // committed just before a crash, and respect a remote deletion.
    const checkpoint = {
      workspaceSessionId: 'original',
      sessionRevision: 1,
      pendingCheckpointId: 'dirty',
    };
    const config = {
      config: { chat: checkpoint },
      getChatHistory: () => [{ sender: 'user', message: 'unsaved' }],
      setChatHistory: vi.fn(),
      saveChatCheckpoint: vi.fn(),
    };
    const restore = session => win.WorkspaceConversation.restore(config, { invoke: async () => ({ session }) });
    await restore({ id: 'original', revision: 2, messages: [] });
    expect(config.setChatHistory).not.toHaveBeenCalled();
    await restore({ id: 'copy', revision: 1, checkpointId: 'dirty', messages: config.getChatHistory() });
    expect(checkpoint.workspaceSessionId).toBe('copy');
    expect(checkpoint.pendingCheckpointId).toBeUndefined();
    expect(config.setChatHistory).toHaveBeenCalledWith(config.getChatHistory());
    await restore(null);
    expect(checkpoint.workspaceSessionId).toBeUndefined();
    expect(config.setChatHistory).toHaveBeenLastCalledWith([]);

    // A failed recovery must keep the local turn. A retry archives it once,
    // detaches project/scope and remains empty through another cold start.
    const recovery = {
      config: { chat: { workspaceSessionId: 'last', sessionRevision: 2,
        pendingCheckpointId: 'pending', workspaceProjects: [{ id: 'project' }] } },
      messages: [{ sender: 'user', message: 'interrupted' }],
      getChatHistory() {return this.messages;},
      setChatHistory(value) {this.messages = value;},
      saveChatCheckpoint: vi.fn(),
    };
    const recover = ok => win.WorkspaceConversation.startFresh(recovery, {
      invoke: async channel => channel.endsWith(':get') ? { session: { revision: 2 } }
        : { success: ok, session: { id: 'last', revision: 3 } },
    });
    await expect(recover(false)).rejects.toThrow(/save failed/);
    expect(recovery.messages).toHaveLength(1);
    expect(recovery.config.chat.pendingCheckpointId).toBe('pending');
    await recover(true);
    await recover(false);
    expect(recovery.messages).toEqual([]);
    expect(recovery.config.chat).toEqual({});

    // Verify ChatModelSelector binds to #chatModelSelect and lists configured provider models.
    expect(win.chatModelSelector).toBeDefined();
    await win.chatModelSelector.ready;
    const modelSelect = win.document.getElementById('chatModelSelect');
    expect(modelSelect.disabled).toBe(false);
    const optionValues = Array.from(modelSelect.querySelectorAll('option')).map(o => o.value);
    expect(optionValues).toContain('zhongkeyu::deepseek-v4.1-flash');
    expect(optionValues).toContain('zhongkeyu::gpt-5.6-sol');

    // Verify Tasks panel toggle button mounts and shows the Tasks panel inside Workspace ChatBox.
    const toggleTasksBtn = win.document.getElementById('toggleTasksPanelBtn');
    expect(toggleTasksBtn).not.toBeNull();
    const agentBtn = win.document.querySelector('#chatHeader .chat-controls #multiAgentToggleBtn');
    expect(agentBtn.nextElementSibling).toBe(toggleTasksBtn);
    for (const enabled of [true, false]) {
      win.chatManager.agentSystemEnabled = enabled;
      win.chatManager.updateMultiAgentToggleButton();
      expect(agentBtn.textContent.trim()).toBe('');
      expect(agentBtn.getAttribute('aria-pressed')).toBe(String(enabled));
      expect(agentBtn.classList.contains('active')).toBe(enabled);
    }
    toggleTasksBtn.click();
    const tasksDock = win.document.getElementById('tasksDockContainer');
    const chatMessages = win.document.getElementById('chatMessages');
    const chatInput = win.document.querySelector('#llmChatPanel > .chat-input-container');
    expect(win.document.querySelector('#llmChatPanel > .workspace-tasks-dock #tasksPanel')).not.toBeNull();
    expect(tasksDock.style.display).toBe('flex');
    expect(chatMessages.compareDocumentPosition(tasksDock) & win.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tasksDock.compareDocumentPosition(chatInput) & win.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(win.document.getElementById('tasksPanel')).not.toBeNull();
    expect(win.document.getElementById('tasksPanel').style.display).not.toBe('none');
    expect(toggleTasksBtn.getAttribute('aria-pressed')).toBe('true');

    // A document task uses this chat's live model and leaves the composer intact.
    const listeners = new Map();
    host.ipc = { ...win.ipcRenderer, on: (name, fn) => listeners.set(name, fn) };
    host.wireIpcListeners();
    const deliver = listeners.get('workspace-chat:delivery');
    const invoke = win.ipcRenderer.invoke;
    const results = [];
    host.ipc.invoke = async (name, args) => {
      if (name === 'workspace-chat:accept') {
        return { kind: 'protocol-import', input: { text: 'private PDF excerpt', draft: { name: 'Original' } } };
      }
      if (name === 'workspace-chat:protocol-result') {
        results.push(args.result);
        return true;
      }
      return invoke(name, args);
    };
    const model = host.chatManager.llmConfigManager;
    const send = vi.spyOn(model, 'sendMessageWithHistory').mockResolvedValue('{"id":"sample","name":"Updated"}');
    draftInput.value = 'Pending composer text';
    await deliver({}, { id: 'pdf', kind: 'protocol-import' });
    expect(results[0]).toMatchObject({ protocol: { name: 'Updated' } });
    expect(send.mock.calls[0][3]).toMatchObject({
      providerOverride: 'zhongkeyu', modelOverride: 'deepseek-v4.1-flash', disableFallback: true,
    });
    expect(draftInput.value).toBe('Pending composer text');
    expect(chatMessages.textContent).toContain('Protocol Manager');
    expect(JSON.stringify(host.chatManager.configManager.getChatHistory())).not.toContain('private PDF excerpt');
    expect(host.chatManager.conversationState.isProcessing).toBe(false);
    send.mockResolvedValueOnce('invalid');
    await deliver({}, { id: 'invalid', kind: 'protocol-import' });
    expect(results[1]?.error).toContain('invalid protocol draft');
    send.mockResolvedValueOnce({ content: 'partial', finish_reason: 'length' }).mockResolvedValueOnce('{"name":"Recovered"}');
    const retry = vi.spyOn(model, 'getTruncationRetryOptions').mockReturnValue({ maxOutputTokensOverride: 8192 });
    await deliver({}, { id: 'retry', kind: 'protocol-import' });
    expect(results[2]?.protocol?.name).toBe('Recovered');
    expect(send.mock.calls.at(-1)[3].maxOutputTokensOverride).toBe(8192);
    retry.mockRestore();
    send.mockImplementationOnce(async (_messages, _context, _memory, options) => {
      listeners.get('workspace-chat:protocol-cancel')({}, 'stop');
      expect(options.signal.aborted).toBe(true);
      return '{"name":"Too late"}';
    });
    await deliver({}, { id: 'stop', kind: 'protocol-import' });
    expect(results[3]?.error).toContain('cancelled');
    expect(host.chatManager.conversationState.isProcessing).toBe(false);
    send.mockRestore();
    host.ipc = win.ipcRenderer;

    // Verify headless ChatManager UI methods (used by Benchmark in workspace genome tabs)
    // do not throw when #chatMessages is absent.
    win.document.getElementById('llmChatPanel').remove();
    expect(() => win.chatManager.clearChat()).not.toThrow();
    expect(() => win.chatManager.resetChatDisplay()).not.toThrow();
    expect(() => win.chatManager.showTypingIndicator()).not.toThrow();
    expect(() => win.chatManager.displayChatMessage('hello', 'assistant')).not.toThrow();
    expect(() => win.chatManager.addThinkingMessage('thinking...')).not.toThrow();
    expect(() => win.chatManager.updateThinkingMessage('step 2')).not.toThrow();

    await new Promise(resolve => setTimeout(resolve, 25));
    dom.window.close();
  });
});

it('lists embedded genome windows in current tab order after a reorder', async () => {
  const { registerWindowsIpcHandlers } = require('../../src/main/ipc-windows.js');
  const handlers = {};
  const ipcMain = {
    handle: (key, handler) => {
      handlers[key] = handler;
    },
    on: vi.fn(),
  };
  const windowRegistry = new Map(['other', 'old', 'new'].map(id => [id, { window: fakeWindow() }]));
  const workspace = { viewIds: ['old', 'new'] };
  const lookup = vi.spyOn(workspaceHostManager, 'getWorkspaceForWindowId').mockImplementation(id =>
    id === 'old' ? workspace : null
  );
  try {
    registerWindowsIpcHandlers({ ipcMain, windowRegistry });
    const list = () => handlers['list-genome-windows']({ sender: windowRegistry.get('old').window.webContents });
    expect((await list()).map(tab => tab.windowId)).toEqual(['old', 'new', 'other']);
    workspace.viewIds.reverse();
    expect((await list()).map(tab => tab.windowId)).toEqual(['new', 'old', 'other']);
  } finally {
    lookup.mockRestore();
  }
});

describe('Workspace Chat local file utility tools without a genome target', () => {
  afterEach(() => {
    delete globalThis.window;
  });

  it('executes download_internet_file locally in workspace chat mode even when only a document tab is in scope', async () => {
    const ToolExecutionService = require('../../src/renderer/modules/chat/services/ToolExecutionService.js');
    const approveWorkingDirectory = vi.fn().mockResolvedValue({ success: true, path: '/Users/example/Downloads' });
    const downloadInternetFile = vi.fn().mockResolvedValue({
      success: true,
      filePath: '/Users/example/Downloads/paper.pdf',
      filename: 'paper.pdf',
      fileSize: 12345,
    });
    const openMarkdownViewer = vi.fn().mockResolvedValue({
      success: true,
      filePath: '/Users/example/Downloads/report.md',
      fileName: 'report.md',
      windowTitle: 'report.md',
    });
    globalThis.window = {
      electronAPI: {
        approveWorkingDirectory,
        downloadInternetFile,
        openMarkdownViewer,
      },
    };

    const app = { __isWorkspaceChat: true };
    const chat = Object.create(ChatManager.prototype);
    chat.app = app;
    chat.services = {}; // workspace-chat.html does not load FileOperationService
    chat.currentWorkingDirectory = '/Users/example/Downloads';
    chat.workspaceScope = { mode: 'active', windowIds: ['doc-1'] };
    chat.workspaceActiveWindowId = 'doc-1';
    chat.workspaceWindows = [{ windowId: 'doc-1', title: 'Research Report', documentKind: 'research' }];
    chat.activeTurnTarget = {
      mode: 'active',
      scope: { mode: 'active', windowIds: ['doc-1'] },
      activeWindowId: 'doc-1',
      targetIds: ['doc-1'],
      windows: chat.workspaceWindows,
    };
    const gatewaySpy = vi.spyOn(chat, 'executeToolViaWorkspaceGateway');

    const service = new ToolExecutionService(app, chat);
    const result = await service.execute('download_internet_file', {
      url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC177421/pdf/jbacter177005930.pdf',
      destinationPath: '/Users/example/Downloads',
      filename: 'paper.pdf',
    });

    expect(gatewaySpy).not.toHaveBeenCalled();
    expect(approveWorkingDirectory).toHaveBeenCalledWith('/Users/example/Downloads');
    expect(downloadInternetFile).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC177421/pdf/jbacter177005930.pdf',
        destinationPath: '/Users/example/Downloads',
        filename: 'paper.pdf',
      })
    );
    expect(result).toMatchObject({
      success: true,
      filePath: '/Users/example/Downloads/paper.pdf',
      filename: 'paper.pdf',
      tool: 'download_internet_file',
    });

    const mdResult = await service.execute('view_markdown_file', {
      filePath: '/Users/example/Downloads/report.md',
    });
    expect(gatewaySpy).not.toHaveBeenCalled();
    expect(openMarkdownViewer).toHaveBeenCalledWith({
      filePath: '/Users/example/Downloads/report.md',
      title: undefined,
    });
    expect(mdResult).toMatchObject({
      success: true,
      filePath: '/Users/example/Downloads/report.md',
      tool: 'view_markdown_file',
    });
    delete globalThis.window;
  });

  it('keeps kb_* and memory tools available and local in document-tab Workspace Chat scope', async () => {
    const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
    const DynamicToolsSnapshotAdapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
    const ToolExecutionService = require('../../src/renderer/modules/chat/services/ToolExecutionService');
    const upsertLongTermMemory = vi.fn().mockResolvedValue({
      success: true,
      action: 'created',
      memory: { id: 'kb-1', title: 'Del Campo 2001' },
    });
    const addLongTermMemory = vi.fn();
    globalThis.window = {
      electronAPI: {
        addLongTermMemory,
        upsertLongTermMemory,
      },
    };

    const app = { __isWorkspaceChat: true };
    const chat = Object.create(ChatManager.prototype);
    chat.app = app;
    chat.configManager = {
      config: { chat: { workspaceProjects: [{ id: 'proj-1', name: 'newProject' }] } },
      get: (key, fallback) => (key === 'chatboxSettings' ? { longTermMemoryEnabled: true } : fallback),
    };
    chat.workspaceScope = { mode: 'active', windowIds: ['doc-pdf-1'] };
    chat.workspaceActiveWindowId = 'doc-pdf-1';
    chat.workspaceWindows = [{ windowId: 'doc-pdf-1', title: '1603.full.pdf', documentKind: 'citation' }];
    chat.activeTurnTarget = {
      mode: 'active',
      scope: { mode: 'active', windowIds: ['doc-pdf-1'] },
      activeWindowId: 'doc-pdf-1',
      targetIds: ['doc-pdf-1'],
      windows: chat.workspaceWindows,
      documentContext: [
        {
          id: 'doc-pdf-1',
          active: true,
          format: 'pdf',
          title: '1603.full.pdf',
          url: 'https://rnajournal.cshlp.org/content/rna/7/11/1603.full.pdf',
        },
      ],
    };
    const service = new ToolExecutionService(app, chat);
    chat.services = { execution: service };

    const docScopeTools = chat.getDocumentScopeTools();
    expect(docScopeTools).toEqual(
      expect.arrayContaining([
        'kb_search',
        'kb_get',
        'kb_upsert',
        'kb_archive',
        'remember_memory',
        'forget_memory',
        'recall_memory',
      ])
    );

    const adapter = new DynamicToolsSnapshotAdapter(manifest, chat);
    const prompt = await adapter.generateDynamicSystemPrompt(
      '总结提取这篇文章的主要内容，然后存入本项目的知识库',
      {
        ...chat.getToolAvailabilityContext(),
        isWorkspaceChat: true,
        workspaceWindows: chat.workspaceWindows,
        workspaceScope: chat.workspaceScope,
        activeWindowId: chat.workspaceActiveWindowId,
      },
      { nativeFunctionCalling: true, selectionLimit: 12 }
    );
    expect(prompt.toolsUsed).toEqual(expect.arrayContaining(['read_document', 'kb_search', 'kb_get', 'kb_upsert']));

    const gatewaySpy = vi.spyOn(chat, 'executeToolViaWorkspaceGateway');
    const result = await service.execute('kb_upsert', {
      title: 'Del Campo et al. (2001)',
      content: 'RluB, RluE, RluF, and TruC are the remaining four E. coli pseudouridine synthases.',
      entryType: 'literature',
    });

    expect(gatewaySpy).not.toHaveBeenCalled();
    expect(upsertLongTermMemory).toHaveBeenCalledWith(
      expect.objectContaining({
        domain: 'knowledge',
        scope: 'project',
        projectId: 'proj-1',
        entryType: 'literature',
        provenance: expect.objectContaining({
          sourceKind: 'pdf',
          documentTitle: '1603.full.pdf',
        }),
      })
    );
    expect(result).toMatchObject({ success: true, action: 'created' });
  });

  it('routes persistent tool operations to independent domains and respects each enable switch', async () => {
    const mock = () => vi.fn().mockResolvedValue({ success: true, memories: [] });
    const api = {
      addLongTermMemory: mock(),
      searchLongTermMemories: mock(),
      deleteLongTermMemory: mock(),
      listLongTermMemories: mock(),
      getLongTermMemory: mock(),
      upsertLongTermMemory: mock(),
      archiveLongTermMemory: mock(),
      restoreLongTermMemory: mock(),
    };
    globalThis.window = { electronAPI: api };
    const settings = {
      longTermMemoryEnabled: true,
      knowledgeBaseEnabled: false,
      longTermMemoryScope: 'global_only',
      knowledgeBaseScope: 'project_only',
      knowledgeProjectFolderSync: true,
      knowledgeSearchMode: 'hybrid_embedding',
      knowledgeEmbeddingEndpoint: 'https://example.invalid/embedding',
      knowledgeEmbeddingModel: 'synthetic-model',
    };
    const chat = Object.create(ChatManager.prototype);
    chat.configManager = { get: () => settings };
    chat.currentProjectId = 'demo-project';
    let benchmark = false;
    chat.isBenchmarkMode = () => benchmark;
    await chat.rememberMemory({ content: 'Prefer brief summaries', domain: 'knowledge' });
    expect(api.addLongTermMemory).toHaveBeenCalledWith(expect.objectContaining({ domain: 'memory' }));
    expect(api.addLongTermMemory.mock.calls[0][0]).not.toHaveProperty('embeddingConfig');
    expect(api.addLongTermMemory.mock.calls[0][0]).not.toHaveProperty('projectFolderSync');
    await chat.recallMemory({ query: 'preference' });
    expect(api.searchLongTermMemories).toHaveBeenCalledWith(expect.objectContaining({ domain: 'memory', scopeMode: 'global_only' }));
    expect(api.searchLongTermMemories.mock.calls[0][0]).not.toHaveProperty('embeddingConfig');
    await chat.forgetMemory({ id: 'demo-memory', domain: 'knowledge' });
    expect(api.deleteLongTermMemory).toHaveBeenCalledWith({ id: 'demo-memory', domain: 'memory' });
    expect((await chat.kbSearch({ query: 'note' })).success).toBe(false);
    expect((await chat.kbUpsert({ content: 'note' })).success).toBe(false);
    expect(api.upsertLongTermMemory).not.toHaveBeenCalled();

    settings.longTermMemoryEnabled = false;
    settings.knowledgeBaseEnabled = true;
    expect((await chat.rememberMemory({ content: 'disabled' })).success).toBe(false);
    expect((await chat.forgetMemory({ id: 'demo-memory' })).success).toBe(false);
    expect((await chat.recallMemory({ query: 'preference' })).success).toBe(false);
    await chat.kbSearch({ entityType: 'reference', entityValue: 'example', domain: 'memory' });
    expect(api.listLongTermMemories).toHaveBeenCalledWith(expect.objectContaining({ domain: 'knowledge', scopeMode: 'project_only', projectId: 'demo-project' }));
    await chat.kbSearch({ query: 'note' });
    expect(api.searchLongTermMemories).toHaveBeenLastCalledWith(expect.objectContaining({ domain: 'knowledge', scopeMode: 'project_only' }));
    await chat.kbGet({ id: 'demo-entry', domain: 'memory' });
    expect(api.getLongTermMemory).toHaveBeenCalledWith(expect.objectContaining({ domain: 'knowledge', id: 'demo-entry' }));
    await chat.kbUpsert({ content: 'note', captureActiveContext: false, domain: 'memory' });
    expect(api.upsertLongTermMemory).toHaveBeenCalledWith(expect.objectContaining({ domain: 'knowledge', projectFolderSync: true }));
    await chat.kbArchive({ id: 'demo-entry', domain: 'memory' });
    expect(api.archiveLongTermMemory).toHaveBeenCalledWith({ id: 'demo-entry', domain: 'knowledge' });
    await chat.kbArchive({ id: 'demo-entry', restore: true });
    expect(api.restoreLongTermMemory).toHaveBeenCalledWith({ id: 'demo-entry', domain: 'knowledge' });
    benchmark = true;
    expect((await chat.kbSearch({ query: 'note' })).success).toBe(false);
    expect((await chat.kbGet({ id: 'demo-entry' })).success).toBe(false);
  });

  it('preserves pre-write sideEffectsOccurred=false from save_primer across gateway IPC so TurnRecovery allows retry', async () => {
    const handlers = new Map();
    const sender = fakeWindow().webContents;
    const w1 = fakeWindow({ focused: true });
    const workspace = { activeViewId: 'win_1', viewIds: ['win_1'] };
    const registry = registryOf([['win_1', w1, 'ECOLI.gbk']]);
    const getWsSpy = vi
      .spyOn(workspaceHostManager, 'getWorkspaceForChatWebContents')
      .mockImplementation(wc => (wc === sender ? workspace : null));
    const getStateSpy = vi
      .spyOn(workspaceHostManager, 'getWorkspaceChatState')
      .mockImplementation(() => ({ activeWindowId: workspace.activeViewId }));
    const gatewayIpc = new EventEmitter();
    const gateway = new ToolGateway({ getWindowRegistry: () => registry, logger: { warn: vi.fn() } });
    gateway.attachIpc(gatewayIpc);
    w1.webContents.send.mockImplementation((channel, call) => {
      if (channel === 'mcp-tool-call') {
        queueMicrotask(() => {
          gatewayIpc.emit(
            'mcp-tool-response',
            { sender: w1.webContents },
            {
              requestId: call.requestId,
              success: false,
              error: 'Primer "lysC_F" already exists with a different sequence. Choose a unique name.',
              errorCode: 'PRIMER_NAME_CONFLICT',
              sideEffectsOccurred: false,
            }
          );
        });
      }
    });
    registerWorkspaceChatIpcHandlers({
      ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
      windowRegistry: registry,
      toolGateway: gateway,
      sessionStore: {},
      logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
    });

    const ipcInvoke = (channel, payload) => handlers.get(channel)({ sender }, payload);
    const chat = Object.assign(Object.create(ChatManager.prototype), {
      app: { __isWorkspaceChat: true },
      emit: vi.fn(),
      workspaceScope: { mode: 'active', windowIds: [] },
    });
    vi.stubGlobal('ipcRenderer', { invoke: ipcInvoke });
    globalThis.window = { ipcRenderer: { invoke: ipcInvoke } };

    try {
      chat.activeTurnTarget = await chat.captureTurnWorkspaceTarget();
      let caught = null;
      try {
        await chat.executeToolViaWorkspaceGateway('save_primer', {
          name: 'lysC_F',
          chromosome: 'U00096',
          start: 4233273,
          end: 4233291,
          strand: '-',
          sequence: 'GTCTTCCGCTCTTCCCTTG',
        });
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(Error);
      expect(caught).toMatchObject({
        message: expect.stringContaining('already exists with a different sequence'),
        errorCode: 'PRIMER_NAME_CONFLICT',
        sideEffectsOccurred: false,
      });

      const TurnRecovery = require('../../src/renderer/modules/chat/services/TurnRecovery.js');
      expect(
        TurnRecovery.canAutomaticallyRetryToolFailures(chat, [
          {
            tool: 'save_primer',
            error: caught.message,
            errorCode: caught.errorCode,
            sideEffectsOccurred: caught.sideEffectsOccurred,
          },
        ])
      ).toBe(true);
    } finally {
      getWsSpy.mockRestore();
      getStateSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
