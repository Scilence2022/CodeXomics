import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);

function createWorkspace(screen) {
  const windows = new Set();
  const handlers = new Map();
  let focusedWindow;
  let focusedContents;

  class Contents extends EventEmitter {
    send = vi.fn();
    loadFile() {}
    loadURL() {}
    setDevToolsWebContents() {}
    isDevToolsOpened() {
      return !!this.devToolsOpen;
    }
    openDevTools() {
      this.devToolsOpen = true;
      this.emit('devtools-opened');
    }
    closeDevTools() {
      this.devToolsOpen = false;
      this.emit('devtools-closed');
    }
    getTitle() {
      return 'CodeXomics';
    }
    isDestroyed() {
      return !!this.destroyed;
    }
    isFocused() {
      return focusedContents === this;
    }
    focus() {
      if (this.isFocused()) return;
      focusedContents = this;
      this.emit('focus');
    }
    close() {
      this.destroyed = true;
      this.emit('destroyed');
    }
  }

  class View {
    setVisible(visible) {
      this.visible = visible;
    }
    setBounds() {}
    setBackgroundColor() {}
  }

  class WebContentsView extends View {
    webContents = new Contents();
  }

  class BrowserWindow extends EventEmitter {
    webContents = new Contents();
    contentView = { addChildView: vi.fn(), removeChildView: vi.fn() };
    setBounds = vi.fn();
    setTitle = vi.fn();
    setPosition = vi.fn();
    setIgnoreMouseEvents = vi.fn();
    setOpacity = vi.fn();
    getContentBounds() {
      return this.bounds;
    }
    showInactive() {
      this.visible = true;
    }
    bounds = { x: 0, y: 0, width: 1400, height: 900 };

    constructor() {
      super();
      this.id = windows.size + 1;
      windows.add(this);
    }

    static fromWebContents(contents) {
      return [...windows].find(win => win.webContents === contents && !win.isDestroyed());
    }

    loadFile() {}
    getBounds() {
      return this.bounds;
    }
    isDestroyed() {
      return !!this.destroyed;
    }
    isFocused() {
      return focusedWindow === this;
    }
    isFullScreen() {
      return false;
    }
    isMinimized() {
      return false;
    }
    isVisible() {
      return !!this.visible;
    }
    show() {
      this.visible = true;
      this.focus();
    }
    focus() {
      if (this.isFocused()) return;
      focusedWindow = this;
      this.emit('focus');
    }
    close() {
      this.destroyed = true;
      this.webContents.close();
      this.emit('closed');
    }
  }

  const popupSpy = vi.fn();
  const Menu = {
    buildFromTemplate: vi.fn(template => ({ template, popup: popupSpy })),
    setApplicationMenu: vi.fn(),
  };
  const electron = {
    screen,
    BrowserWindow,
    Menu,
    View,
    WebContentsView,
    ipcMain: Object.assign(new EventEmitter(), { handle: (channel, handler) => handlers.set(channel, handler) }),
  };
  function load(name, dependencies = {}) {
    const source = resolve(process.cwd(), 'src/main', `${name}.js`);
    const module = { exports: {} };
    runInNewContext(readFileSync(source, 'utf8'), {
      __dirname: dirname(source),
      module,
      process,
      console,
      setTimeout,
      clearTimeout,
      require: id => (id === 'electron' ? electron : dependencies[id] || require(id)),
    });
    return module.exports;
  }

  const hosts = load('workspace-host-manager', { './security-utils': { createSecureWebPreferences: () => ({}) } });
  const tabs = load('window-tabs', { './workspace-host-manager': hosts });
  const windowRegistry = new Map();
  tabs.setWindowTabsDependencies({ windowRegistry });
  tabs.registerWindowTabIpcHandlers();

  function add(windowId, sourceHandle) {
    const handle = hosts.createGenomeView({ windowId, sourceHandle, activate: false });
    windowRegistry.set(windowId, { window: handle });
    handle.once('closed', () => windowRegistry.delete(windowId));
    tabs.registerWindowTab(handle, { sourceWindow: sourceHandle });
    return handle;
  }

  function invoke(host, action, ...args) {
    return handlers.get(`window-tabs:${action}`)({ sender: host.webContents }, ...args);
  }

  return { tabs, hosts, add, invoke, windowRegistry, WebContentsView, ipcMain: electron.ipcMain, Menu, popupSpy };
}

describe('Genome workspace window transitions', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('finds existing tool tabs for menu commands, including detached tabs, and excludes readers', () => {
    const { add, hosts, WebContentsView } = createWorkspace();
    const source = add('first');
    const kinds = ['project', 'circos', 'knowledge', 'protocol', 'skills'];
    const docs = [...kinds, 'citation'].map((kind, i) => {
      const view = new WebContentsView();
      Object.assign(view.webContents, { id: 40 + i, setIgnoreMenuShortcuts: vi.fn() });
      return hosts.createDocument(source, view, kind, kind);
    });
    const skills = docs.find(doc => doc.kind === 'skills');
    skills.focus();
    skills.detach();
    const tools = hosts.getToolDocuments();
    expect(tools.map(doc => doc.kind).sort()).toEqual(kinds.sort());
    expect(tools).toContain(skills);
  });

  it('refreshes document menus on selection and focus without taking another host’s application menu', () => {
    const { add, hosts, WebContentsView } = createWorkspace();
    const source = add('first');
    const host = source.getNativeWindow();
    const workspace = hosts.getWorkspaceForHost(host);
    const refresh = vi.fn((window, { activate }) => {
      const kind = window.__activeDocument?.kind || 'genome';
      return { kind, activate };
    });
    const view = new WebContentsView();
    Object.assign(view.webContents, { id: 44, setIgnoreMenuShortcuts: vi.fn() });
    const doc = hosts.createDocument(source, view, 'Report', 'markdown', refresh);
    doc.focus();
    expect(refresh).toHaveLastReturnedWith({ kind: 'markdown', activate: true });
    const snapshots = host.webContents.send.mock.calls.filter(([channel]) => channel === 'document-tabs-updated');
    expect(snapshots.at(-1)[1][0]).toMatchObject({ isActive: true, hasMenu: true });

    add('second').focus();
    hosts.selectDocument(workspace, doc.id);
    expect(refresh).toHaveLastReturnedWith({ kind: 'markdown', activate: false });
    host.focus();
    expect(refresh).toHaveLastReturnedWith({ kind: 'markdown', activate: true });
    doc.detach();
    expect(doc.workspace.window).not.toBe(host);
    expect(refresh).toHaveLastReturnedWith({ kind: 'markdown', activate: true });
    source.focus();
    expect(refresh).toHaveLastReturnedWith({ kind: 'genome', activate: true });
    expect(host.__codexomicsPopupMenu).toBeNull();
  });

  it('keeps readers outside the genome registry and restores the genome after closing', () => {
    const { add, hosts, WebContentsView, windowRegistry } = createWorkspace();
    const genome = add('first');
    const host = genome.getNativeWindow();
    const workspace = hosts.getWorkspaceForHost(host);
    const reader = new WebContentsView();
    Object.assign(reader.webContents, { id: 42, setIgnoreMenuShortcuts: vi.fn() });
    hosts.openCitation(genome, reader, 'doi.org');
    expect([...windowRegistry.keys()]).toEqual(['first']);
    expect(reader.visible).toBe(true);
    expect(genome.view.visible).toBe(false);
    reader.webContents.emit('page-title-updated', {}, 'Paper');
    expect(host.setTitle).toHaveBeenLastCalledWith('Paper');
    genome.show();
    expect(reader.visible).toBe(false);
    hosts.selectDocument(workspace, 42);
    expect(reader.webContents.isFocused()).toBe(true);
    hosts.closeDocument(workspace, 42);
    expect(reader.webContents.isDestroyed()).toBe(true);
    expect(genome.view.visible).toBe(true);
    expect(genome.webContents.isFocused()).toBe(true);
    expect(workspace.documents.size).toBe(0);
  });

  it('gives research tabs the reader toolbar and routes actions only while active', () => {
    const { add, hosts, WebContentsView } = createWorkspace();
    const genome = add('first');
    const reader = new WebContentsView();
    reader.setBounds = vi.fn();
    Object.assign(reader.webContents, { id: 42, setIgnoreMenuShortcuts: vi.fn() });
    const { doc } = hosts.openCitation(genome, reader, 'Tool', undefined, { toolName: 'Tool' });
    expect(doc.kind).toBe('research');
    expect(reader.setBounds).toHaveBeenCalledWith(expect.objectContaining({ y: 74, height: 826 }));
    doc.readerAction = vi.fn();
    const reload = () => hosts.documentAction(doc.workspace, 'reader', doc.id, { action: 'reload' });
    reload();
    genome.show();
    reload();
    expect(doc.readerAction).toHaveBeenCalledExactlyOnceWith('reload', { action: 'reload' });
  });

  it('preserves mixed tab positions when moving in either direction and closing a genome', async () => {
    const { add, hosts, WebContentsView, invoke, tabs } = createWorkspace();
    const first = add('first');
    const second = add('second', first);
    const host = first.getNativeWindow();
    const workspace = hosts.getWorkspaceForHost(host);
    for (const [id, kind] of [[51, 'project'], [52, 'citation']]) {
      const view = new WebContentsView();
      Object.assign(view.webContents, { id, setIgnoreMenuShortcuts: vi.fn() });
      hosts.createDocument(first, view, kind, kind).focus();
    }
    const positions = () => host.webContents.send.mock.calls
      .filter(([channel]) => channel === 'document-tabs-updated').at(-1)[1].map(tab => tab.index);
    const drop = (id, index) => {
      const dragId = randomUUID();
      hosts.documentAction(workspace, 'drag', id, dragId);
      expect(hosts.documentAction(workspace, 'drop', id, { dragId, index })).toBe(true);
    };
    drop(51, 0);
    drop(52, 2);
    expect(positions()).toEqual([0, 2]);
    await invoke(host, 'attach-to-window', 'second', 1, randomUUID());
    expect(tabs.getSnapshotForWindow('first').tabs.map(tab => tab.windowId)).toEqual(['second', 'first']);
    expect(positions()).toEqual([0, 3]);
    drop(51, 3);
    expect(positions()).toEqual([3, 2]);
    second.close();
    expect(positions()).toEqual([2, 1]);
  });

  it('moves the live reader only for its own drag and returns to its original workspace', () => {
    const { add, hosts, WebContentsView } = createWorkspace();
    const source = add('source');
    const other = add('other');
    const original = hosts.getWorkspaceForWindowId('source');
    const destination = hosts.getWorkspaceForWindowId('other');
    const reader = new WebContentsView();
    Object.assign(reader.webContents, { id: 51, setIgnoreMenuShortcuts: vi.fn() });
    hosts.openCitation(source, reader, 'Paper');
    const doc = original.documents.get(51);
    hosts.documentAction(original, 'drag', 51, 'drag-1');
    expect(hosts.documentAction(destination, 'drop', 51, 'stale')).toBe(false);
    expect(hosts.documentAction(destination, 'drop', 51, { dragId: 'drag-1', index: 0 })).toBe(true);
    expect(destination.documents.get(51)).toBe(doc);
    expect(destination.stripOrder).toEqual([51, 'other']);
    expect(source.view.visible).toBe(true);
    expect(other.view.visible).toBe(false);
    expect(hosts.documentAction(original, 'drop', 51, 'drag-1')).toBe(false);
    hosts.documentAction(destination, 'detach', 51);
    const detached = doc.workspace;
    expect(detached.viewIds).toEqual([]);
    hosts.documentAction(detached, 'return', 51);
    expect(detached.window.isDestroyed()).toBe(true);
    expect(original.documents.get(51).webContents).toBe(reader.webContents);
    expect(reader.webContents.isDestroyed()).toBe(false);
  });

  it('opens child citation tabs in the parent reader workspace and supports background tabs', () => {
    const { add, hosts, WebContentsView } = createWorkspace();
    const source = add('source');
    const original = hosts.getWorkspaceForWindowId('source');
    const parentReader = new WebContentsView();
    Object.assign(parentReader.webContents, { id: 61, setIgnoreMenuShortcuts: vi.fn() });
    parentReader.setBounds = vi.fn();
    const parentHandle = hosts.openCitation(source, parentReader, 'PubMed');
    const parentDoc = parentHandle.doc;
    expect(parentReader.setBounds).toHaveBeenCalledWith(expect.objectContaining({ y: 74, height: 826 }));
    parentDoc.readerAction = vi.fn(() => true);
    expect(hosts.documentAction(original, 'reader', 61, { action: 'back' })).toBe(true);
    expect(parentDoc.readerAction).toHaveBeenCalledWith('back', { action: 'back' });

    const bgReader = new WebContentsView();
    Object.assign(bgReader.webContents, { id: 62, setIgnoreMenuShortcuts: vi.fn() });
    hosts.openCitation(parentDoc, bgReader, 'Nature', undefined, { focus: false });
    expect(original.activeDocumentId).toBe(61);
    expect(original.documents.get(62).source).toBe(source);
    expect(bgReader.visible).toBe(false);
    expect(hosts.documentAction(original, 'reader', 62, { action: 'back' })).toBe(false);

    hosts.documentAction(original, 'detach', 61);
    const detached = parentDoc.workspace;
    const childReader = new WebContentsView();
    Object.assign(childReader.webContents, { id: 63, setIgnoreMenuShortcuts: vi.fn() });
    hosts.openCitation(parentDoc, childReader, 'PMC');
    expect(detached.documents.has(63)).toBe(true);
    expect(detached.activeDocumentId).toBe(63);
    expect(detached.documents.get(63).source).toBe(source);
  });

  it('reports the active tab’s DevTools state when toggling and switching tabs', () => {
    const { hosts, add } = createWorkspace();
    const first = add('first');
    const second = add('second', first);
    const host = first.getNativeWindow();
    const send = host.webContents.send;

    expect(hosts.toggleDevToolsForHost(host)).toMatchObject({ handled: true, windowId: 'second', devToolsOpen: true });
    expect(send).toHaveBeenLastCalledWith('workspace-devtools:state-updated', {
      devToolsOpen: true,
      devToolsErrorCount: 0,
    });
    first.show();
    expect(send).toHaveBeenLastCalledWith(
      'window-tabs-updated',
      expect.objectContaining({ devToolsOpen: false, devToolsErrorCount: 0 })
    );
    second.show();
    expect(send).toHaveBeenLastCalledWith(
      'window-tabs-updated',
      expect.objectContaining({ devToolsOpen: true, devToolsErrorCount: 0 })
    );
    expect(hosts.toggleDevToolsForHost(host)).toMatchObject({ handled: true, windowId: 'second', devToolsOpen: false });
    expect(send).toHaveBeenLastCalledWith('workspace-devtools:state-updated', {
      devToolsOpen: false,
      devToolsErrorCount: 0,
    });
  });

  it('waits only for the new renderer and releases its readiness listener', async () => {
    const { tabs, add, invoke, ipcMain, windowRegistry } = createWorkspace();
    const first = add('first');
    tabs.setWindowTabsDependencies({ createWindow: () => add('second', first) });
    const pending = invoke(first, 'new-tab', { waitForTools: true });
    const channel = 'internal-mcp-server-ready';
    ipcMain.emit(channel, { sender: first.webContents });
    expect(ipcMain.listenerCount(channel)).toBe(1);
    ipcMain.emit(channel, { sender: windowRegistry.get('second').window.webContents });
    expect(await pending).toMatchObject({ success: true, windowId: 'second' });
    expect(ipcMain.listenerCount(channel)).toBe(0);
  });

  it('keeps workspace chat in visible tab order after moving a tab', async () => {
    const { hosts, add, invoke } = createWorkspace();
    const first = add('first');
    add('second', first);
    add('third', first);
    const result = await invoke(first, 'reorder', 'third', 0);
    expect(result.tabs.map(tab => tab.windowId)).toEqual(['third', 'first', 'second']);
    expect(hosts.getWorkspaceForWindowId('first').viewIds).toEqual(['third', 'first', 'second']);
  });

  it('uses New Tab for empty views and preserves custom titles and loaded genome names', () => {
    const { tabs, add, windowRegistry } = createWorkspace();
    const view = add('first');
    const title = () => tabs.getSnapshotForWindow('first').tabs[0].title;
    for (const value of ['', 'CodeXomics', 'CodeXomics v0.723', 'CodeXomics v0.723.0 [win_123]']) {
      view.webContents.getTitle = () => value;
      expect(title()).toBe('New Tab');
    }
    view.webContents.getTitle = () => 'Custom title [win_123]';
    expect(title()).toBe('Custom title');
    windowRegistry.get('first').genomeName = 'sample.gbk';
    expect(title()).toBe('sample.gbk');
  });

  it('keeps the visible and selected tab in sync after a direct activation and a delayed focus event', () => {
    const { tabs, hosts, add } = createWorkspace();
    const first = add('first');
    const second = add('second', first);
    const host = first.getNativeWindow();
    host.webContents.send.mockClear();

    first.show();
    second.webContents.emit('focus');

    expect(hosts.getActiveWindowIdForHost(host)).toBe('first');
    expect(tabs.getSnapshotForWindow('first').group.activeWindowId).toBe('first');
    expect(first.view.visible).toBe(true);
    expect(second.view.visible).toBe(false);
    expect(host.webContents.send).toHaveBeenCalledTimes(1);
  });

  it('collects detached and mixed tool strips without replacing views or changing the active tool', async () => {
    const { add, hosts, WebContentsView, invoke } = createWorkspace();
    const anchor = add('anchor');
    const other = add('other');
    const destination = hosts.getWorkspaceForWindowId('anchor');
    const source = hosts.getWorkspaceForWindowId('other');
    const create = (handle, id, kind) => {
      const view = new WebContentsView();
      Object.assign(view.webContents, { id, setIgnoreMenuShortcuts: vi.fn() });
      const doc = hosts.createDocument(handle, view, kind, kind);
      doc.focus();
      return doc;
    };
    const project = create(anchor, 51, 'project');
    const paper = create(other, 52, 'citation');
    hosts.documentAction(source, 'drag', 52, 'drag');
    hosts.documentAction(source, 'drop', 52, { dragId: 'drag', index: 0 });
    const tool = create(other, 53, 'circos');
    tool.detach();
    const detached = tool.workspace.window;
    expect(await invoke(destination.window, 'attach-all')).toMatchObject({ success: true });
    expect(destination.stripOrder).toEqual(['anchor', 51, 52, 'other', 53]);
    expect(destination.activeDocumentId).toBe(project.id);
    expect(project.view.visible).toBe(true);
    expect(paper.view.visible).toBe(false);
    expect(source.window.isDestroyed()).toBe(true);
    expect(detached.isDestroyed()).toBe(true);
    expect(destination.documents.get(53)).toBe(tool);
    expect(tool.isDestroyed()).toBe(false);

    // No other genomes remain. Collect from the independent tool itself.
    tool.detach();
    expect(await invoke(tool.workspace.window, 'attach-all')).toMatchObject({ success: true });
    expect(tool.workspace).toBe(destination);
    expect(destination.documents.size).toBe(3);
  });

  it('collects from alternating hosts without resizing the destination or publishing intermediate snapshots', async () => {
    const { tabs, hosts, add, invoke } = createWorkspace();
    const views = [add('first'), add('second'), add('third')];

    for (const anchor of views) {
      const host = anchor.getNativeWindow();
      host.setBounds.mockClear();
      host.webContents.send.mockClear();
      expect(await invoke(host, 'attach-all')).toMatchObject({ success: true, windowId: anchor.windowId });

      for (const view of views) {
        expect(view.getNativeWindow()).toBe(host);
        expect(view.isDestroyed()).toBe(false);
        expect(view.view.visible).toBe(view === anchor);
      }
      expect(hosts.getActiveWindowIdForHost(host)).toBe(anchor.windowId);
      expect(host.setBounds).not.toHaveBeenCalled();
      expect(host.webContents.send).toHaveBeenCalledTimes(1);

      await invoke(host, 'attach-all');
      expect(host.webContents.send).toHaveBeenCalledTimes(1);

      const next = views[(views.indexOf(anchor) + 1) % views.length];
      expect(tabs.detachWindowTab(next.windowId)).toMatchObject({ detached: true });
      expect(next.getNativeWindow()).not.toBe(host);
    }
  });

  it.each(['release', 'merge', 'cancel', 'destroy'])('tears off while held and stops following on %s', async action => {
    vi.useFakeTimers();
    const point = { x: 250, y: 20 };
    const { add, invoke } = createWorkspace({
      getCursorScreenPoint: () => point,
      getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 2000, height: 1400 } }),
    });
    const first = add('first');
    const dragged = add('dragged', first);
    const source = first.getNativeWindow();
    const id = randomUUID();
    await invoke(source, 'drag-start', 'dragged', id, { x: 100, y: 20 });
    point.y = 54;
    await vi.advanceTimersByTimeAsync(32);
    expect(dragged.getNativeWindow()).toBe(source);
    point.y = 55;
    await vi.advanceTimersByTimeAsync(16);
    const floating = dragged.getNativeWindow();
    expect(floating).not.toBe(source);
    expect(floating.isVisible()).toBe(true);
    expect(floating.setIgnoreMouseEvents).toHaveBeenCalledWith(true);
    point.x = 510;
    point.y = 240;
    await vi.advanceTimersByTimeAsync(16);
    expect(floating.setPosition).toHaveBeenLastCalledWith(410, 220, false);
    if (action === 'merge') await invoke(source, 'attach-to-window', 'dragged', 0, id);
    if (action === 'destroy') source.webContents.close();
    else await invoke(source, 'drag-end', id, action === 'cancel');
    expect(floating.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false);
    expect(dragged.getNativeWindow()).toBe(['merge', 'cancel'].includes(action) ? source : floating);
    point.x += 100;
    await vi.advanceTimersByTimeAsync(64);
    expect(floating.setPosition).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])('merges on hover before release (started grouped: %s)', async grouped => {
    vi.useFakeTimers();
    const point = { x: 280, y: 18 };
    const { add, invoke, tabs } = createWorkspace({
      getCursorScreenPoint: () => point,
      getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 2400, height: 1600 } }),
    });
    const first = grouped ? add('first') : undefined;
    const dragged = add('dragged', first);
    const source = dragged.getNativeWindow();
    const target = add('target').getNativeWindow();
    target.bounds.y = 300;
    const id = randomUUID();
    await invoke(source, 'drag-start', 'dragged', id, { x: 120, y: 18 });
    point.y = 150;
    await vi.advanceTimersByTimeAsync(32);
    const floating = dragged.getNativeWindow();
    expect(await invoke(target, 'drag-over', 0)).toBe(false);
    expect(dragged.getNativeWindow()).toBe(floating);
    point.y = 320;
    expect(await invoke(target, 'drag-over', 0)).toBe(true);
    expect(dragged.getNativeWindow()).toBe(target);
    expect(floating.isDestroyed()).toBe(true);
    expect(tabs.getSnapshotForWindow('target').tabs.map(tab => tab.windowId)).toEqual(['dragged', 'target']);
    expect(await invoke(target, 'drag-over', 1)).toBe(false);
    if (grouped) {
      point.y = 400;
      await vi.advanceTimersByTimeAsync(32);
      expect(dragged.getNativeWindow()).not.toBe(target);
      point.y = 20;
      expect(await invoke(source, 'drag-over', 1)).toBe(true);
      expect(dragged.getNativeWindow()).toBe(source);
      await invoke(source, 'drag-end', id, false);
    }
    await vi.advanceTimersByTimeAsync(64);
    expect(target.setPosition).not.toHaveBeenCalled();
  });

  it('resolves dragend before a cross-window drop and allows a second drag of the same tab right away', async () => {
    vi.useFakeTimers();
    const { tabs, add, invoke } = createWorkspace();
    const first = add('first');
    const dragged = add('dragged', first);
    const second = add('second');
    const firstHost = first.getNativeWindow();
    const secondHost = second.getNativeWindow();
    const point = { x: 500, y: 400 };
    const mergeId = randomUUID();

    const dragEnd = invoke(firstHost, 'detach-at', 'dragged', point, mergeId);
    expect(await invoke(secondHost, 'attach-to-window', 'dragged', 0, mergeId)).toMatchObject({ success: true });
    await vi.advanceTimersByTimeAsync(120);
    expect(await dragEnd).toMatchObject({ detached: false });
    expect(dragged.getNativeWindow()).toBe(secondHost);
    expect(tabs.getSnapshotForWindow('second').tabs.map(tab => tab.windowId)).toEqual(['dragged', 'second']);

    await invoke(firstHost, 'attach-to-window', 'dragged', 0, mergeId);
    expect(dragged.getNativeWindow()).toBe(secondHost);

    const tearOff = invoke(secondHost, 'detach-at', 'dragged', point, randomUUID());
    await vi.advanceTimersByTimeAsync(120);
    expect(await tearOff).toMatchObject({ detached: true });
    expect(dragged.getNativeWindow()).not.toBe(secondHost);
    expect(second.view.visible).toBe(true);

    expect(await invoke(firstHost, 'attach-to-window', 'dragged', 1, randomUUID())).toMatchObject({ success: true });
    expect(dragged.getNativeWindow()).toBe(firstHost);
    expect(tabs.getSnapshotForWindow('first').tabs.map(tab => tab.windowId)).toEqual(['first', 'dragged']);
  });

  it('keeps a same-window drop as a reorder and selects the first remaining tab after detaching the active one', async () => {
    vi.useFakeTimers();
    const { tabs, add, invoke } = createWorkspace();
    const first = add('first');
    const second = add('second', first);
    const active = add('active', first);
    const host = first.getNativeWindow();
    const dragId = randomUUID();

    expect(await invoke(host, 'attach-to-window', 'second', 0, dragId)).toMatchObject({ success: true });
    expect(await invoke(host, 'detach-at', 'second', { x: 500, y: 400 }, dragId)).toMatchObject({ detached: false });
    expect(tabs.getSnapshotForWindow('first').tabs.map(tab => tab.windowId)).toEqual(['second', 'first', 'active']);
    expect(active.view.visible).toBe(true);

    expect(tabs.detachWindowTab('active')).toMatchObject({ detached: true });
    expect(second.getNativeWindow()).toBe(host);
    expect(second.view.visible).toBe(true);
    expect(tabs.getSnapshotForWindow('first').group.activeWindowId).toBe('second');
  });

  it('collects interleaved windows in strip order and appends unindexed merges', () => {
    const { tabs, add } = createWorkspace();
    add('anchor');
    const source = add('a');
    add('other');
    add('b', source);
    tabs.reorderWindowTab('b', 0);
    expect(tabs.attachAllWindowsToGroup('anchor').tabs.map(tab => tab.windowId)).toEqual(['anchor', 'b', 'a', 'other']);
    add('last');
    expect(tabs.attachWindowTabToWindow('last', 'anchor').tabs.at(-1).windowId).toBe('last');
  });

  it('fits a detached window to a smaller display left of the primary monitor', () => {
    const workArea = { x: -1024, y: 24, width: 1024, height: 720 };
    const { tabs, add } = createWorkspace({ getDisplayNearestPoint: () => ({ workArea }) });
    const view = add('second', add('first'));
    tabs.detachWindowTab('second', null, { screenPoint: { x: -10, y: 700 } });
    expect(view.getNativeWindow().setBounds).toHaveBeenCalledWith(workArea, false);
  });

  it.each([0, 1])('rolls back a failed native drop at view %i and suppresses dragend tear-off', async index => {
    const { tabs, add, invoke } = createWorkspace();
    const dragged = add('dragged', add('first'));
    const source = dragged.getNativeWindow();
    const target = add('target').getNativeWindow();
    const id = randomUUID();
    expect(source.contentView.removeChildView).not.toHaveBeenCalled();
    if (index) target.contentView.addChildView.mockImplementationOnce(() => {});
    target.contentView.addChildView.mockImplementationOnce(() => {
      throw new Error('Cannot add view');
    });
    expect(await invoke(target, 'attach-to-window', 'dragged', 0, id)).toEqual({
      success: false,
      error: 'Cannot add view',
    });
    expect(await invoke(source, 'detach-at', 'dragged', { x: 300, y: 300 }, id)).toMatchObject({ detached: false });
    if (index) expect(target.contentView.removeChildView).toHaveBeenCalledWith(dragged.view);
    expect(source.contentView.addChildView.mock.calls.slice(-1 - index)[0][0]).toBe(dragged.view);
    expect(dragged.view.visible).toBe(true);
    expect(dragged.getNativeWindow()).toBe(source);
    expect(tabs.getSnapshotForWindow('target').tabs).toHaveLength(1);
    expect(tabs.getSnapshotForWindow('first').group.activeWindowId).toBe('dragged');
  });

  it('keeps tab membership intact when moving a view fails', () => {
    const { tabs, add } = createWorkspace();
    const first = add('first');
    const dragged = add('dragged', first);
    const second = add('second');
    const sourceHost = first.getNativeWindow();

    vi.spyOn(dragged, 'detachToNewHost').mockReturnValueOnce({ success: false, error: 'Detach failed' });
    expect(tabs.detachWindowTab('dragged')).toEqual({ success: false, error: 'Detach failed' });
    expect(dragged.getNativeWindow()).toBe(sourceHost);
    expect(tabs.getSnapshotForWindow('first').tabs).toHaveLength(2);

    vi.spyOn(dragged, 'attachToHostOf').mockReturnValueOnce({ success: false, error: 'Attach failed' });
    expect(tabs.attachWindowTabToWindow('dragged', 'second')).toEqual({ success: false, error: 'Attach failed' });
    expect(dragged.getNativeWindow()).toBe(sourceHost);
    expect(tabs.getSnapshotForWindow('first').tabs).toHaveLength(2);
    expect(tabs.getSnapshotForWindow(second.windowId).tabs).toHaveLength(1);
  });

  it('builds and executes tab context menu actions for genome and document tabs', async () => {
    const { tabs, hosts, add, invoke, WebContentsView, Menu, popupSpy } = createWorkspace();
    const first = add('first');
    const second = add('second', first);
    const third = add('third', first);
    const host = first.getNativeWindow();

    const reader = new WebContentsView();
    Object.assign(reader.webContents, { id: 77, setIgnoreMenuShortcuts: vi.fn(), reload: vi.fn() });
    const doc = hosts.createDocument(first, reader, 'Project Manager', 'project');
    doc.focus();

    const result = await invoke(host, 'context-menu', { tabId: 'second', isDocument: false, x: 180, y: 20 });
    expect(result).toEqual({ success: true });
    expect(popupSpy).toHaveBeenCalledWith({ window: host, x: 180, y: 20 });

    const template = Menu.buildFromTemplate.mock.calls.at(-1)[0];
    const byId = id => template.find(item => item.id === id);
    expect(byId('new-tab')).toBeTruthy();
    expect(byId('detach-tab')?.enabled).toBe(true);
    expect(byId('reload-tab')).toBeTruthy();
    expect(byId('close-tab')).toBeTruthy();
    expect(byId('close-other-tabs')?.enabled).toBe(true);
    expect(byId('close-tabs-to-right')?.enabled).toBe(true);

    // Detach via context menu
    byId('detach-tab').click();
    expect(second.getNativeWindow()).not.toBe(host);

    // Close tabs to the right of 'first' (should close 'third' and document 77)
    const afterDetach = tabs.buildTabContextMenuTemplate(host, { tabId: 'first', isDocument: false });
    const closeRight = afterDetach.find(item => item.id === 'close-tabs-to-right');
    expect(closeRight.enabled).toBe(true);
    closeRight.click();
    expect(third.isDestroyed()).toBe(true);
    expect(doc.isDestroyed()).toBe(true);
    expect(tabs.getSnapshotForWindow('first').tabs.map(t => t.windowId)).toEqual(['first']);

    // Single tab disables detach, close-other-tabs, and close-tabs-to-right
    const singleTemplate = tabs.buildTabContextMenuTemplate(host, { tabId: 'first', isDocument: false });
    expect(singleTemplate.find(item => item.id === 'detach-tab').enabled).toBe(false);
    expect(singleTemplate.find(item => item.id === 'close-other-tabs').enabled).toBe(false);
    expect(singleTemplate.find(item => item.id === 'close-tabs-to-right').enabled).toBe(false);
    expect(singleTemplate.find(item => item.id === 'collect-all-tabs').enabled).toBe(true);
  });

  it('offers detach and return-to-workspace in document tab context menus', () => {
    const { tabs, hosts, add, WebContentsView } = createWorkspace();
    const first = add('first');
    const host = first.getNativeWindow();
    const view = new WebContentsView();
    Object.assign(view.webContents, { id: 88, setIgnoreMenuShortcuts: vi.fn(), reload: vi.fn() });
    const doc = hosts.createDocument(first, view, 'TP53 Structure', 'protein');
    doc.focus();

    const grouped = tabs.buildTabContextMenuTemplate(host, { tabId: 'document-88', isDocument: true, documentId: 88 });
    expect(grouped.find(item => item.id === 'detach-tab').enabled).toBe(true);
    expect(grouped.find(item => item.id === 'return-to-workspace')).toBeUndefined();

    grouped.find(item => item.id === 'detach-tab').click();
    const detachedHost = doc.workspace.window;
    expect(detachedHost).not.toBe(host);

    const detachedMenu = tabs.buildTabContextMenuTemplate(detachedHost, {
      tabId: 'document-88',
      isDocument: true,
      documentId: 88,
    });
    const returnItem = detachedMenu.find(item => item.id === 'return-to-workspace');
    expect(returnItem?.enabled).toBe(true);
    returnItem.click();
    expect(doc.workspace.window).toBe(host);
    expect(detachedHost.isDestroyed()).toBe(true);
  });

  it('supports pointer-captured live tear-off, auto-merge, and live reorder for document tabs', async () => {
    vi.useFakeTimers();
    const point = { x: 250, y: 20 };
    const { add, hosts, invoke, WebContentsView } = createWorkspace({
      getCursorScreenPoint: () => point,
      getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 2400, height: 1600 } }),
    });
    const first = add('first');
    const target = add('target');
    const sourceHost = first.getNativeWindow();
    const targetHost = target.getNativeWindow();
    targetHost.bounds = { x: 0, y: 300, width: 1400, height: 900 };
    targetHost.visible = true;

    const view = new WebContentsView();
    Object.assign(view.webContents, { id: 91, setIgnoreMenuShortcuts: vi.fn() });
    const doc = hosts.createDocument(first, view, 'Project Manager', 'project');
    doc.focus();

    const dragId = randomUUID();
    expect(await invoke(sourceHost, 'drag-start', 'document-91', dragId, { x: 100, y: 18, pointerCapture: true })).toBe(
      true
    );

    // Tear off vertically
    point.y = 120;
    await vi.advanceTimersByTimeAsync(16);
    const floatingHost = doc.workspace.window;
    expect(floatingHost).not.toBe(sourceHost);
    expect(floatingHost.setIgnoreMouseEvents).toHaveBeenCalledWith(true);

    // Drag over target window's titlebar -> auto-merges into target window
    point.x = 120;
    point.y = 318;
    await vi.advanceTimersByTimeAsync(16);
    expect(doc.workspace.window).toBe(targetHost);
    expect(floatingHost.isDestroyed()).toBe(true);

    await invoke(sourceHost, 'drag-end', dragId, false);
    expect(doc.workspace.window).toBe(targetHost);
  });

  it('keeps a single-tab source host alive during pointer-captured merge and closes it on drag-end', async () => {
    vi.useFakeTimers();
    const point = { x: 150, y: 20 };
    const { add, invoke, tabs } = createWorkspace({
      getCursorScreenPoint: () => point,
      getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 2400, height: 1600 } }),
    });
    const solo = add('solo');
    const target = add('target');
    const soloHost = solo.getNativeWindow();
    const targetHost = target.getNativeWindow();
    targetHost.bounds = { x: 0, y: 300, width: 1400, height: 900 };
    targetHost.visible = true;

    const dragId = randomUUID();
    expect(await invoke(soloHost, 'drag-start', 'solo', dragId, { x: 100, y: 18, pointerCapture: true })).toBe(true);
    expect(soloHost.setIgnoreMouseEvents).toHaveBeenCalledWith(true);

    // Drag into target titlebar -> merges, source host hidden (not yet closed) so pointer capture survives
    point.x = 120;
    point.y = 318;
    await vi.advanceTimersByTimeAsync(16);
    expect(solo.getNativeWindow()).toBe(targetHost);
    expect(soloHost.isDestroyed()).toBe(false);
    expect(soloHost.setOpacity).toHaveBeenCalledWith(0);
    expect(tabs.getSnapshotForWindow('target').tabs.map(t => t.windowId)).toEqual(['solo', 'target']);

    // Release -> deferred empty source host closes cleanly
    await invoke(soloHost, 'drag-end', dragId, false);
    expect(soloHost.isDestroyed()).toBe(true);
  });
});
