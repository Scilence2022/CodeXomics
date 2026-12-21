// @vitest-environment node
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { matchWorkspaceShortcut, describeWorkspaceShortcut } = require('../../src/shared/workspace-shortcuts.js');

function createWorkspaceHostHarness() {
  const windows = new Set();
  let focusedContents = null;
  let focusedWindow = null;

  class Contents extends EventEmitter {
    send = vi.fn();
    loadFile = vi.fn();
    loadURL = vi.fn();
    setDevToolsWebContents = vi.fn();
    executeJavaScript = vi.fn(() => Promise.resolve());
    devToolsOpen = false;
    isDestroyed() {
      return !!this.destroyed;
    }
    isFocused() {
      return focusedContents === this;
    }
    isLoading() {
      return false;
    }
    getTitle() {
      return 'CodeXomics';
    }
    focus = vi.fn(() => {
      focusedContents = this;
    });
    close() {
      this.destroyed = true;
      if (focusedContents === this) focusedContents = null;
      this.emit('destroyed');
    }
    isDevToolsOpened() {
      return this.devToolsOpen;
    }
    openDevTools = vi.fn(() => {
      this.devToolsOpen = true;
      this.emit('devtools-opened');
    });
    closeDevTools = vi.fn(() => {
      this.devToolsOpen = false;
      this.emit('devtools-closed');
    });
  }

  class View {
    bounds = null;
    visible = false;
    setVisible(value) {
      this.visible = value;
    }
    setBounds(bounds) {
      this.bounds = bounds;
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
    visible = true;
    setBounds = vi.fn(bounds => {
      this.bounds = bounds;
    });
    setTitle = vi.fn();
    loadFile = vi.fn();
    constructor() {
      super();
      this.id = windows.size + 1;
      windows.add(this);
    }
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
      return focusedWindow === this;
    }
    isMinimized() {
      return false;
    }
    isVisible() {
      return this.visible;
    }
    show() {
      this.visible = true;
    }
    focus = vi.fn(() => {
      focusedWindow = this;
      this.emit('focus');
    });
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
    webContents: { getFocusedWebContents: () => focusedContents, fromId: () => null },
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
  return mod.exports;
}

function press(contents, input) {
  contents.focus();
  const event = { preventDefault: vi.fn() };
  contents.emit('before-input-event', event, { type: 'keyDown', ...input });
  return event;
}

function primaryModifier() {
  return process.platform === 'darwin' ? { meta: true } : { control: true };
}

function devToolsAccelerator() {
  return process.platform === 'darwin' ? { key: 'i', alt: true, meta: true } : { key: 'i', control: true, shift: true };
}

describe('workspace title bar shortcut definitions', () => {
  it('matches ChatBox and DevTools shortcuts per platform without extra modifiers', () => {
    expect(matchWorkspaceShortcut({ type: 'keyDown', key: 'b', meta: true }, 'darwin')).toBe('chat');
    expect(matchWorkspaceShortcut({ type: 'keyDown', key: 'B', control: true }, 'win32')).toBe('chat');
    expect(matchWorkspaceShortcut({ type: 'keyDown', key: 'b', control: true }, 'darwin')).toBeNull();
    expect(matchWorkspaceShortcut({ type: 'keyDown', key: 'b', meta: true, shift: true }, 'darwin')).toBeNull();

    expect(matchWorkspaceShortcut({ type: 'keyDown', key: 'F12' }, 'linux')).toBe('devTools');
    expect(matchWorkspaceShortcut({ type: 'keyDown', key: 'i', alt: true, meta: true }, 'darwin')).toBe('devTools');
    expect(matchWorkspaceShortcut({ type: 'keyDown', key: 'I', control: true, shift: true }, 'win32')).toBe('devTools');
    expect(matchWorkspaceShortcut({ type: 'keyDown', key: 'i', control: true, shift: true }, 'darwin')).toBeNull();
    expect(matchWorkspaceShortcut({ type: 'keyDown', key: 'F12', control: true }, 'linux')).toBeNull();
  });

  it('ignores key-up, auto-repeat, and unrelated keys', () => {
    expect(matchWorkspaceShortcut({ type: 'keyUp', key: 'b', meta: true }, 'darwin')).toBeNull();
    expect(matchWorkspaceShortcut({ type: 'keyDown', key: 'b', meta: true, isAutoRepeat: true }, 'darwin')).toBeNull();
    expect(matchWorkspaceShortcut({ type: 'keyDown', key: 'x', meta: true }, 'darwin')).toBeNull();
  });

  it('formats the same shortcuts for the title bar hints', () => {
    expect(describeWorkspaceShortcut('chat', 'darwin')).toBe('⌘B');
    expect(describeWorkspaceShortcut('chat', 'win32')).toBe('Ctrl+B');
    expect(describeWorkspaceShortcut('devTools', 'darwin')).toBe('F12 / ⌥⌘I');
    expect(describeWorkspaceShortcut('devTools', 'linux')).toBe('F12 / Ctrl+Shift+I');
    expect(describeWorkspaceShortcut('chat', 'MacIntel')).toBe('⌘B');
  });
});

describe('workspace title bar shortcut handling', () => {
  it('splits the active tool with chat and reveals the same chat from the detached tool', () => {
    const hosts = createWorkspaceHostHarness();
    const handle = hosts.createGenomeView({ windowId: 'genome' });
    const workspace = hosts.getWorkspaceForWindowId('genome');
    const view = new handle.view.constructor();
    Object.assign(view.webContents, { id: 51, setIgnoreMenuShortcuts: vi.fn() });
    const tool = hosts.createDocument(handle, view, 'Project Manager', 'project');
    tool.focus();
    const fullWidth = view.bounds.width;
    const shortcut = { key: 'b', ...primaryModifier() };
    press(view.webContents, shortcut);
    const chat = workspace.chatView;
    expect(chat.visible).toBe(true);
    expect(view.bounds.width).toBeLessThan(fullWidth);
    expect(handle.view.visible).toBe(false);
    press(chat.webContents, shortcut);
    expect(view.bounds.width).toBe(fullWidth);
    expect(view.webContents.isFocused()).toBe(true);
    tool.detach();
    press(view.webContents, shortcut);
    expect(workspace.chatVisible).toBe(true);
    expect(hosts.toggleWorkspaceChat(tool.workspace)).toMatchObject({ success: true, chatVisible: true });
    expect(workspace.chatView).toBe(chat);
    expect(chat.webContents.isFocused()).toBe(true);
    expect(tool.workspace.chatView).toBeFalsy();
    handle.close();
    expect(hosts.toggleWorkspaceChat(tool.workspace)).toMatchObject({ success: false });
  });

  it('toggles ChatBox from the title bar, genome view, and ChatBox, restoring genome focus on hide', () => {
    const hosts = createWorkspaceHostHarness();
    const handle = hosts.createGenomeView({ windowId: 'win_1', activate: true });
    const workspace = hosts.getWorkspaceForWindowId('win_1');
    const chatShortcut = { key: 'b', ...primaryModifier() };

    const hostEvent = press(workspace.window.webContents, chatShortcut);
    expect(hostEvent.preventDefault).toHaveBeenCalledOnce();
    expect(workspace.chatVisible).toBe(true);
    expect(workspace.chatView.webContents.isFocused()).toBe(true);

    press(handle.webContents, chatShortcut);
    expect(workspace.chatVisible).toBe(false);

    press(handle.webContents, chatShortcut);
    expect(workspace.chatVisible).toBe(true);
    press(workspace.chatView.webContents, chatShortcut);
    expect(workspace.chatVisible).toBe(false);
    expect(handle.webContents.isFocused()).toBe(true);
  });

  it('toggles DevTools with F12 and the menu accelerator, including from inside DevTools', () => {
    const hosts = createWorkspaceHostHarness();
    const handle = hosts.createGenomeView({ windowId: 'win_1', activate: true });
    const workspace = hosts.getWorkspaceForWindowId('win_1');

    press(handle.webContents, { key: 'F12' });
    expect(handle.isDevToolsPanelOpen).toBe(true);
    expect(handle.webContents.openDevTools).toHaveBeenCalledOnce();
    expect(handle.devToolsView.webContents.isFocused()).toBe(true);

    press(handle.devToolsView.webContents, { key: 'F12' });
    expect(handle.isDevToolsPanelOpen).toBe(false);
    expect(handle.devToolsView).toBeNull();
    expect(handle.webContents.isFocused()).toBe(true);

    press(workspace.window.webContents, devToolsAccelerator());
    expect(handle.isDevToolsPanelOpen).toBe(true);
    expect(handle.webContents.openDevTools).toHaveBeenCalledTimes(2);
  });

  it('tracks console error counts per tab, updates on tab switch, and resets on main-frame reload', () => {
    const hosts = createWorkspaceHostHarness();
    const handle1 = hosts.createGenomeView({ windowId: 'win_1', activate: true });
    const workspace = hosts.getWorkspaceForWindowId('win_1');
    const handle2 = hosts.createGenomeView({ windowId: 'win_2', sourceHandle: handle1, activate: false });

    const devToolsPayloads = () =>
      workspace.window.webContents.send.mock.calls
        .filter(([channel]) => channel === 'workspace-devtools:state-updated')
        .map(([, payload]) => payload);

    // Non-error messages are ignored
    handle1.webContents.emit('console-message', { level: 'warning', message: 'warn' });
    handle1.webContents.emit('console-message', { level: 'info', message: 'info' });
    expect(handle1.errorCount).toBe(0);

    // Electron 35+ details object and legacy numeric level 3 both count as errors
    handle1.webContents.emit('console-message', { level: 'error', message: 'TypeError' });
    handle1.webContents.emit('console-message', {}, 3, 'ReferenceError');
    expect(handle1.errorCount).toBe(2);
    expect(devToolsPayloads().at(-1)).toEqual({ devToolsOpen: false, devToolsErrorCount: 2 });

    // Background tab error does not overwrite active tab badge until switched
    handle2.webContents.emit('console-message', { level: 'error', message: 'Tab2Error' });
    expect(handle2.errorCount).toBe(1);
    expect(devToolsPayloads().at(-1)).toEqual({ devToolsOpen: false, devToolsErrorCount: 2 });

    hosts.activateGenomeView('win_2');
    hosts.sendHostSnapshot(handle2, { tabs: [] });
    const lastSnapshot = workspace.window.webContents.send.mock.calls
      .filter(([channel]) => channel === 'window-tabs-updated')
      .map(([, payload]) => payload)
      .at(-1);
    expect(lastSnapshot).toMatchObject({ devToolsOpen: false, devToolsErrorCount: 1 });

    // Same-document navigation preserves errors; main-frame reload resets count
    handle2.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
    expect(handle2.errorCount).toBe(1);
    handle2.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    expect(handle2.errorCount).toBe(0);
    expect(devToolsPayloads().at(-1)).toEqual({ devToolsOpen: false, devToolsErrorCount: 0 });
  });

  it('resets the error count to 0 when DevTools console messages are cleared', () => {
    const hosts = createWorkspaceHostHarness();
    const handle = hosts.createGenomeView({ windowId: 'win_1', activate: true });
    const workspace = hosts.getWorkspaceForWindowId('win_1');

    const devToolsPayloads = () =>
      workspace.window.webContents.send.mock.calls
        .filter(([channel]) => channel === 'workspace-devtools:state-updated')
        .map(([, payload]) => payload);

    const runHookInMockDevTools = devToolsContents => {
      const injectedScript = devToolsContents.executeJavaScript.mock.calls.at(-1)?.[0];
      expect(typeof injectedScript).toBe('string');
      const backendSend = vi.fn();
      const frontendDispatch = vi.fn();
      const devToolsWindow = {
        InspectorFrontendHost: { sendMessageToBackend: backendSend },
        InspectorFrontendAPI: { dispatchMessage: frontendDispatch },
      };
      runInNewContext(injectedScript, {
        window: devToolsWindow,
        console: {
          debug: message => {
            devToolsContents.emit('console-message', { level: 'verbose', message });
          },
        },
      });
      return { devToolsWindow, backendSend, frontendDispatch };
    };

    // Accumulate errors and open DevTools
    handle.webContents.emit('console-message', { level: 'error', message: 'Boom 1' });
    handle.webContents.emit('console-message', { level: 'error', message: 'Boom 2' });
    expect(handle.errorCount).toBe(2);

    press(handle.webContents, { key: 'F12' });
    handle.devToolsView.webContents.emit('did-finish-load');
    const { devToolsWindow, backendSend, frontendDispatch } = runHookInMockDevTools(handle.devToolsView.webContents);

    // Unrelated CDP traffic does not clear the badge
    devToolsWindow.InspectorFrontendHost.sendMessageToBackend(JSON.stringify({ id: 1, method: 'Log.enable' }));
    devToolsWindow.InspectorFrontendAPI.dispatchMessage({
      method: 'Runtime.consoleAPICalled',
      params: { type: 'log' },
    });
    expect(backendSend).toHaveBeenCalledTimes(1);
    expect(frontendDispatch).toHaveBeenCalledTimes(1);
    expect(handle.errorCount).toBe(2);

    // Clicking DevTools "Clear console" (Log.clear + Runtime.discardConsoleEntries) resets count to 0 once
    const countBeforeClear = devToolsPayloads().length;
    devToolsWindow.InspectorFrontendHost.sendMessageToBackend(JSON.stringify({ id: 2, method: 'Log.clear' }));
    devToolsWindow.InspectorFrontendHost.sendMessageToBackend(
      JSON.stringify({ id: 3, method: 'Runtime.discardConsoleEntries' })
    );
    expect(handle.errorCount).toBe(0);
    expect(devToolsPayloads().at(-1)).toEqual({ devToolsOpen: true, devToolsErrorCount: 0 });
    expect(devToolsPayloads().length).toBe(countBeforeClear + 1);

    // Calling console.clear() from page/console while DevTools is open also resets count to 0
    handle.webContents.emit('console-message', { level: 'error', message: 'Boom 3' });
    expect(handle.errorCount).toBe(1);
    devToolsWindow.InspectorFrontendAPI.dispatchMessage({
      method: 'Runtime.consoleAPICalled',
      params: { type: 'clear' },
    });
    expect(handle.errorCount).toBe(0);
    expect(devToolsPayloads().at(-1)).toEqual({ devToolsOpen: true, devToolsErrorCount: 0 });

    // Closing and reopening DevTools re-attaches the clear hook on the new WebContentsView
    press(handle.devToolsView.webContents, { key: 'F12' });
    handle.webContents.emit('console-message', { level: 'error', message: 'Boom 4' });
    expect(handle.errorCount).toBe(1);
    press(handle.webContents, { key: 'F12' });
    handle.devToolsView.webContents.emit('did-finish-load');
    const reopened = runHookInMockDevTools(handle.devToolsView.webContents);
    reopened.devToolsWindow.InspectorFrontendHost.sendMessageToBackend(
      JSON.stringify({ id: 4, method: 'Runtime.discardConsoleEntries' })
    );
    expect(handle.errorCount).toBe(0);
    expect(devToolsPayloads().at(-1)).toEqual({ devToolsOpen: true, devToolsErrorCount: 0 });
  });

  it('uses the DevTools total instead of double-counting renderer events', () => {
    const hosts = createWorkspaceHostHarness();
    const handle = hosts.createGenomeView({ windowId: 'win_1', activate: true });
    handle.webContents.emit('console-message', { level: 'error', message: 'Renderer error' });
    expect(handle.errorCount).toBe(1);
    press(handle.webContents, { key: 'F12' });
    const frontend = handle.devToolsView.webContents;
    const report = count =>
      frontend.emit('console-message', { level: 'debug', message: '__codexomics_devtools_error_count__:' + count });
    report(7);
    handle.webContents.emit('console-message', { level: 'error', message: 'Also in DevTools' });
    report('invalid');
    expect(handle.errorCount).toBe(7);
    report(8);
    expect(handle.errorCount).toBe(8);
    report(0);
    expect(handle.errorCount).toBe(0);
    press(frontend, { key: 'F12' });
    report(100);
    handle.webContents.emit('console-message', { level: 'error', message: 'While closed' });
    expect(handle.errorCount).toBe(1);
  });
});

describe('workspace title bar shortcut hints', () => {
  async function loadTitlebar() {
    const { JSDOM } = require('jsdom');
    const htmlPath = path.resolve(process.cwd(), 'src/renderer/workspace-host.html');
    const html = fs.readFileSync(htmlPath, 'utf8');
    const bodyMarkup = html.match(/<body[^>]*>([\s\S]*?)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(`<!doctype html><html><body>${bodyMarkup}</body></html>`, {
      url: 'http://localhost/src/renderer/workspace-host.html',
      runScripts: 'dangerously',
    });
    const win = dom.window;
    const ipcListeners = new Map();
    win.electronAPI = {
      platform: () => 'darwin',
      ipcRenderer: {
        invoke: vi.fn(),
        on: vi.fn((channel, listener) => {
          ipcListeners.set(channel, listener);
        }),
      },
      getWindowTabs: async () => ({ tabs: [], chatVisible: false, devToolsOpen: false, devToolsErrorCount: 0 }),
      onWindowTabsUpdated: vi.fn(),
      onDocumentTabsUpdated: vi.fn(),
      documentTabAction: vi.fn(),
      switchWindowTab: vi.fn(),
    };
    win.eval(fs.readFileSync(path.resolve(process.cwd(), 'src/shared/workspace-shortcuts.js'), 'utf8'));
    win.eval(html.match(/<script>([\s\S]*?)<\/script>/)[1]);
    await new Promise(resolve => setTimeout(resolve, 0));

    return { win, ipcListeners, dom };
  }

  it('keeps the active paper selected across genome updates and routes its close separately', async () => {
    const { win, dom } = await loadTitlebar();
    const api = win.electronAPI;
    const update = api.onWindowTabsUpdated.mock.calls[0][0];
    const readers = api.onDocumentTabsUpdated.mock.calls[0][0];
    readers([{ id: 42, title: 'Journal article', isActive: true }]);
    update({}, { tabs: [{ windowId: 'a', isActive: true }] });
    expect(win.document.body.classList.contains('hide-document-menu')).toBe(true);
    const [genome, paper] = win.document.querySelectorAll('.workspace-tab');
    expect(genome.classList.contains('active')).toBe(false);
    expect(paper.classList.contains('active')).toBe(true);
    expect(paper.draggable).toBe(true);
    paper.querySelector('.workspace-tab-detach').click();
    expect(api.documentTabAction).toHaveBeenCalledWith('detach', 42);
    genome.click();
    expect(api.switchWindowTab).toHaveBeenCalledWith('a');
    paper.querySelector('.workspace-tab-close').click();
    expect(api.documentTabAction).toHaveBeenCalledWith('close', 42);
    readers([]);
    expect(win.document.body.classList.contains('hide-document-menu')).toBe(false);
    expect(win.document.querySelector('.workspace-tab.active').dataset.windowId).toBe('a');
    dom.window.close();
  });

  it.each(['project', 'circos', 'research', 'gel', 'markers', 'enzymes', 'protein', 'database', 'citation'])(
    'drags a %s tab past another document and renders the updated mixed order',
    async kind => {
      const { win } = await loadTitlebar();
      const api = win.electronAPI;
      const documents = api.onDocumentTabsUpdated.mock.calls[0][0];
      api.onWindowTabsUpdated.mock.calls[0][0]({}, { tabs: [{ windowId: 'a' }, { windowId: 'b' }] });
      const tool = { id: 42, kind, title: kind, index: 0 };
      const paper = { id: 43, kind: 'citation', title: 'Paper', index: 2 };
      documents([tool, paper]);
      const buttons = () => [...win.document.querySelectorAll('.workspace-tab')];
      const [source, , target] = buttons();
      buttons().forEach((button, i) => {
        button.getBoundingClientRect = () => ({ left: i * 100, width: 100 });
      });
      const data = new Map();
      const dataTransfer = { setData: (key, value) => data.set(key, value), getData: key => data.get(key) };
      const fire = (element, type) => {
        const event = new win.MouseEvent(type, { bubbles: true, cancelable: true, clientX: 280 });
        event.dataTransfer = dataTransfer;
        element.dispatchEvent(event);
      };
      fire(source, 'dragstart');
      fire(target, 'dragover');
      expect(buttons()[3].classList.contains('drop-before')).toBe(true);
      fire(target, 'drop');
      const dragId = api.documentTabAction.mock.calls[0][2];
      expect(api.documentTabAction).toHaveBeenCalledWith('drop', 42, { dragId, index: 2 });
      documents([{ ...tool, index: 2 }, { ...paper, index: 1 }]);
      fire(source, 'dragend');
      expect(buttons().map(button => button.dataset.windowId)).toEqual(['a', 'document-43', 'document-42', 'b']);
      win.close();
    }
  );

  it('describes detached chat as an open action and disables it when its source closes', async () => {
    const { win } = await loadTitlebar();
    const documents = win.electronAPI.onDocumentTabsUpdated.mock.calls[0][0];
    const tool = { id: 42, kind: 'project', isActive: true, sourceAvailable: true };
    documents([tool]);
    const chat = win.document.getElementById('workspaceChatToggleButton');
    const collect = win.document.getElementById('attachAllButton');
    expect(chat.ariaLabel).toBe('Open ChatBox in source workspace');
    expect(chat.hasAttribute('aria-pressed')).toBe(false);
    expect(collect.ariaLabel).toBe('Collect all tabs in source workspace');
    documents([{ ...tool, sourceAvailable: false }]);
    expect(chat.disabled).toBe(true);
    expect(collect.disabled).toBe(true);
    win.close();
  });

  it('places collect immediately before ChatBox and avoids tearing off cancelled drags', async () => {
    const { win } = await loadTitlebar();
    const collect = win.document.getElementById('attachAllButton');
    expect(collect.nextElementSibling.id).toBe('workspaceChatToggleButton');
    expect(collect.querySelector('.fas.fa-window-restore')).toBeTruthy();
    win.electronAPI.attachAllGenomeWindows = vi.fn();
    collect.click();
    expect(win.electronAPI.attachAllGenomeWindows).toHaveBeenCalledOnce();

    const render = win.electronAPI.onWindowTabsUpdated.mock.calls[0][0];
    render({}, { tabs: [{ windowId: 'a', isActive: true }, { windowId: 'b' }] });
    const tab = win.document.querySelector('.workspace-tab');
    const bar = win.document.querySelector('.workspace-titlebar');
    bar.getBoundingClientRect = () => ({ left: 0, right: 1000, top: 0, bottom: 38 });
    const detach = vi.fn().mockResolvedValue({});
    win.electronAPI.detachWindowTabAt = detach;
    win.electronAPI.beginWindowTabDrag = vi.fn().mockResolvedValue(true);
    win.electronAPI.endWindowTabDrag = vi.fn().mockResolvedValue(undefined);
    const drag = (type, y) => {
      const event = new win.MouseEvent(type, { bubbles: true, clientX: 500, clientY: y, screenX: 500, screenY: y });
      event.dataTransfer = { setData: vi.fn(), dropEffect: 'none' };
      tab.dispatchEvent(event);
    };
    drag('dragstart', 20);
    drag('dragend', 40);
    drag('dragstart', 20);
    win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape' }));
    drag('dragend', 300);
    expect(detach).not.toHaveBeenCalled();
    drag('dragstart', 20);
    drag('dragend', 300);
    expect(detach).toHaveBeenCalledWith('a', { x: 500, y: 300 }, expect.any(String));

    drag('dragstart', 20);
    const [, dragId] = win.electronAPI.beginWindowTabDrag.mock.calls.at(-1);
    render({}, { tabs: [{ windowId: 'b', isActive: true }], group: { activeWindowId: 'b' } });
    expect(tab.isConnected).toBe(true);
    drag('dragend', 300);
    expect(win.electronAPI.endWindowTabDrag).toHaveBeenLastCalledWith(dragId, false);
    expect(detach).toHaveBeenCalledTimes(1);
    expect(tab.isConnected).toBe(false);
    win.close();
  });

  it('offers the hovered insertion slot before drop and excludes titlebar controls', async () => {
    const { win } = await loadTitlebar();
    const hover = vi.fn().mockResolvedValue(true);
    win.electronAPI.hoverWindowTabDrag = hover;
    win.electronAPI.onWindowTabsUpdated.mock.calls[0][0]({}, { tabs: [{ windowId: 'target' }] });
    const tab = win.document.querySelector('.workspace-tab');
    tab.getBoundingClientRect = () => ({ left: 80, width: 200 });
    const move = (element, clientX) => {
      const event = new win.MouseEvent('dragover', { bubbles: true, cancelable: true, clientX });
      event.dataTransfer = { types: ['application/x-codexomics-window-tab'] };
      element.dispatchEvent(event);
    };
    move(tab, 120);
    move(tab, 220);
    move(win.document.getElementById('workspaceChatToggleButton'), 950);
    expect(hover.mock.calls).toEqual([[0], [1]]);
    win.close();
  });

  it('renders platform shortcuts in the hover hints and updates the red error count badge', async () => {
    const { win, ipcListeners, dom } = await loadTitlebar();
    const hover = (win, button) => button.dispatchEvent(new win.Event('pointerover', { bubbles: true }));
    const hint = win.document.getElementById('workspaceHint');
    const devToolsButton = win.document.getElementById('workspaceDevToolsToggleButton');
    const errorBadge = win.document.getElementById('workspaceDevToolsErrorBadge');

    hover(win, win.document.getElementById('workspaceChatToggleButton'));
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toBe('Show Workspace ChatBox (⌘B)');

    hover(win, devToolsButton);
    expect(hint.textContent).toBe('Open Developer Tools (F12 / ⌥⌘I)');
    expect(errorBadge.hidden).toBe(true);
    expect(devToolsButton.classList.contains('has-errors')).toBe(false);

    const onDevToolsState = ipcListeners.get('workspace-devtools:state-updated');
    onDevToolsState({}, { devToolsOpen: false, devToolsErrorCount: 2 });
    expect(errorBadge.hidden).toBe(false);
    expect(errorBadge.textContent).toBe('2');
    expect(devToolsButton.classList.contains('has-errors')).toBe(true);
    expect(devToolsButton.ariaLabel).toBe('Open Developer Tools (2 errors)');

    onDevToolsState({}, { devToolsOpen: true, devToolsErrorCount: 120 });
    expect(errorBadge.hidden).toBe(false);
    expect(errorBadge.textContent).toBe('120');
    expect(devToolsButton.classList.contains('active')).toBe(true);
    expect(devToolsButton.ariaLabel).toBe('Close Developer Tools (120 errors)');

    onDevToolsState({}, { devToolsOpen: false, devToolsErrorCount: 0 });
    expect(errorBadge.hidden).toBe(true);
    expect(devToolsButton.classList.contains('has-errors')).toBe(false);
    expect(devToolsButton.ariaLabel).toBe('Open Developer Tools');
    dom.window.close();
  });
});
