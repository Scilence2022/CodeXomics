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
  it('gives detached tools independent chat even after their source closes', () => {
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
    expect(workspace.chatVisible).toBe(false);
    expect(tool.workspace.chatVisible).toBe(true);
    expect(tool.workspace.chatView).not.toBe(chat);
    expect(tool.workspace.chatView.webContents.isFocused()).toBe(true);
    expect(view.bounds.width).toBeLessThan(fullWidth);
    handle.close();
    expect(hosts.toggleWorkspaceChat(tool.workspace)).toMatchObject({ success: true, chatVisible: false });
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

  it('does not clear the error count when DevTools opens before targets attach and stays synced with ConsoleModel', async () => {
    vi.useFakeTimers();
    try {
      const hosts = createWorkspaceHostHarness();
      const handle = hosts.createGenomeView({ windowId: 'win_1', activate: true });
      const workspace = hosts.getWorkspaceForWindowId('win_1');

      const devToolsPayloads = () =>
        workspace.window.webContents.send.mock.calls
          .filter(([channel]) => channel === 'workspace-devtools:state-updated')
          .map(([, payload]) => payload);

      // Accumulate errors before opening DevTools
      handle.webContents.emit('console-message', { level: 'error', message: 'Err 1' });
      handle.webContents.emit('console-message', { level: 'error', message: 'Err 2' });
      expect(handle.errorCount).toBe(2);

      press(handle.webContents, { key: 'F12' });
      handle.devToolsView.webContents.emit('did-finish-load');
      const injectedScript = handle.devToolsView.webContents.executeJavaScript.mock.calls.at(-1)?.[0];
      expect(typeof injectedScript).toBe('string');

      let devToolsErrors = 0;
      const models = [];
      const listeners = new Map();
      const observers = [];
      const emitEvent = eventName => {
        for (const fn of listeners.get(eventName) || []) fn();
      };

      const ConsoleModel = {
        allErrors: () => devToolsErrors,
      };
      const Events = {
        MessageAdded: 'MessageAdded',
        MessageUpdated: 'MessageUpdated',
        ConsoleCleared: 'ConsoleCleared',
      };
      const manager = {
        models: () => models,
        targets: () => models,
        addModelListener: (_model, event, fn) => {
          if (!listeners.has(event)) listeners.set(event, []);
          listeners.get(event).push(fn);
        },
        observeModels: (_model, observer) => {
          observers.push(observer);
          for (const m of models) observer.modelAdded?.(m);
        },
      };

      let resolveRuntimeEnable;
      let resolveLogEnable;
      const mockModel = {
        target: () => ({
          runtimeAgent: () => ({
            invoke_enable: () =>
              new Promise(resolve => {
                resolveRuntimeEnable = resolve;
              }),
          }),
          logAgent: () => ({
            invoke_enable: () =>
              new Promise(resolve => {
                resolveLogEnable = resolve;
              }),
          }),
        }),
      };

      const frontendDispatch = vi.fn();
      const devToolsWindow = {
        location: { protocol: 'devtools:' },
        __codexomicsImportDevToolsSdk: async () => ({
          TargetManager: { TargetManager: { instance: () => manager } },
          ConsoleModel: { ConsoleModel, Events },
        }),
        InspectorFrontendHost: { sendMessageToBackend: vi.fn() },
        InspectorFrontendAPI: { dispatchMessage: frontendDispatch },
      };

      runInNewContext(injectedScript, {
        window: devToolsWindow,
        setTimeout,
        clearTimeout,
        console: {
          debug: message => {
            handle.devToolsView.webContents.emit('console-message', { level: 'verbose', message });
          },
        },
      });

      // Flush async SDK import while targets/models are still empty (just like did-finish-load)
      await vi.advanceTimersByTimeAsync(500);
      expect(observers.length).toBe(1);

      // Opening DevTools must NOT clear the count to 0 before targets attach
      expect(handle.errorCount).toBe(2);
      expect(devToolsPayloads().some(p => p.devToolsOpen && p.devToolsErrorCount === 0)).toBe(false);

      // Replayed console.clear() during startup must not prematurely clear via fallback hook
      devToolsWindow.InspectorFrontendAPI.dispatchMessage({
        method: 'Runtime.consoleAPICalled',
        params: { type: 'clear' },
      });
      expect(handle.errorCount).toBe(2);

      // Target attaches and replays 3 errors (2 console + 1 network) before enable resolves
      models.push(mockModel);
      for (const obs of observers) obs.modelAdded?.(mockModel);
      devToolsErrors = 1;
      emitEvent(Events.MessageAdded);
      devToolsErrors = 2;
      emitEvent(Events.MessageAdded);
      devToolsErrors = 3;
      emitEvent(Events.MessageAdded);
      resolveRuntimeEnable();
      await vi.advanceTimersByTimeAsync(0);
      resolveLogEnable();
      await vi.advanceTimersByTimeAsync(100);

      // Syncs directly to 3 without ever dropping to 0
      expect(handle.errorCount).toBe(3);
      expect(devToolsPayloads().at(-1)).toEqual({ devToolsOpen: true, devToolsErrorCount: 3 });
      expect(devToolsPayloads().some(p => p.devToolsOpen && p.devToolsErrorCount === 0)).toBe(false);

      // New error while DevTools is open updates count
      devToolsErrors = 4;
      emitEvent(Events.MessageAdded);
      await vi.advanceTimersByTimeAsync(30);
      expect(handle.errorCount).toBe(4);

      // Clearing console inside DevTools immediately resets count to 0
      devToolsErrors = 0;
      emitEvent(Events.ConsoleCleared);
      expect(handle.errorCount).toBe(0);
      expect(devToolsPayloads().at(-1)).toEqual({ devToolsOpen: true, devToolsErrorCount: 0 });
    } finally {
      vi.useRealTimers();
    }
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
      onWindowTabDragState: vi.fn(() => () => {}),
      showWindowTabContextMenu: vi.fn().mockResolvedValue({ success: true }),
      beginWindowTabDrag: vi.fn().mockResolvedValue(true),
      endWindowTabDrag: vi.fn().mockResolvedValue(undefined),
      reorderWindowTab: vi.fn().mockResolvedValue({ success: true }),
      documentTabAction: vi.fn(),
      switchWindowTab: vi.fn(),
    };
    win.eval(fs.readFileSync(path.resolve(process.cwd(), 'src/shared/workspace-shortcuts.js'), 'utf8'));
    win.eval(fs.readFileSync(path.resolve(process.cwd(), 'src/renderer/modules/WorkspaceTabLabels.js'), 'utf8'));
    win.eval(html.match(/<script>([\s\S]*?)<\/script>/)[1]);
    await new Promise(resolve => setTimeout(resolve, 0));

    return { win, ipcListeners, dom };
  }

  it('pages overflowing tabs and preserves manual scrolling until selection changes', async () => {
    const { win } = await loadTitlebar();
    try {
      const update = win.electronAPI.onWindowTabsUpdated.mock.calls[0][0];
      const tabs = Array.from({ length: 8 }, (_, i) => ({ windowId: String(i), isActive: i === 0 }));
      const strip = win.document.getElementById('workspaceTabs');
      const controls = win.document.getElementById('tabScrollControls');
      const left = win.document.getElementById('scrollTabsLeft');
      const right = win.document.getElementById('scrollTabsRight');
      Object.defineProperty(strip.parentElement, 'clientWidth', { value: 455 });
      Object.defineProperties(strip, {
        clientWidth: { value: 400 },
        scrollWidth: { get: () => strip.childElementCount * 120 },
      });
      const reveal = vi.fn();
      win.HTMLElement.prototype.scrollIntoView = reveal;
      update({}, { tabs });
      expect(controls.hidden).toBe(false);
      expect(left.disabled).toBe(true);
      right.click();
      expect(strip.scrollLeft).toBe(320);
      strip.dispatchEvent(new win.Event('scroll'));
      left.click();
      expect(strip.scrollLeft).toBe(0);
      strip.dispatchEvent(new win.WheelEvent('wheel', { deltaY: 560 }));
      update({}, { tabs });
      expect(strip.scrollLeft).toBe(560);
      expect(right.disabled).toBe(true);
      expect(reveal).toHaveBeenCalledOnce();
      strip.lastElementChild.click();
      expect(win.electronAPI.switchWindowTab).toHaveBeenCalledWith('7');
      update({}, { tabs: tabs.map(tab => ({ ...tab, isActive: tab.windowId === '7' })) });
      expect(reveal.mock.instances.at(-1)).toBe(strip.lastElementChild);
      update({}, { tabs: tabs.slice(0, 3) });
      expect(controls.hidden).toBe(true);
    } finally {
      win.close();
    }
  });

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
    expect(paper.querySelector('.workspace-tab-detach')).toBeNull();
    paper.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, clientX: 200, clientY: 20 }));
    expect(api.showWindowTabContextMenu).toHaveBeenCalledWith({
      tabId: 'document-42',
      isDocument: true,
      documentId: 42,
      x: 200,
      y: 20,
    });
    genome.click();
    expect(api.switchWindowTab).toHaveBeenCalledWith('a');
    paper.querySelector('.workspace-tab-close').click();
    expect(api.documentTabAction).toHaveBeenCalledWith('close', 42);
    readers([]);
    expect(win.document.body.classList.contains('hide-document-menu')).toBe(false);
    expect(win.document.querySelector('.workspace-tab.active').dataset.windowId).toBe('a');
    dom.window.close();
  });

  it.each([[0, 3], [2, 3], [0, 5], [4, 5]])('moves the middle tab to index %i in a %i-tab strip', async (target, count) => {
    const { win } = await loadTitlebar();
    const api = win.electronAPI;
    const tabs = Array.from({ length: count }, (_, i) => ({ windowId: String(i) }));
    const middle = Math.floor(count / 2);
    api.onWindowTabsUpdated.mock.calls[0][0]({}, { tabs });
    const strip = win.document.getElementById('workspaceTabs');
    strip.getBoundingClientRect = () => ({ left: 80, right: 80 + count * 102 - 2 });
    const buttons = () => [...strip.querySelectorAll('.workspace-tab')];
    for (const button of buttons()) {
      Object.defineProperty(button, 'offsetLeft', { get: () => buttons().indexOf(button) * 102 });
      Object.defineProperty(button, 'offsetWidth', { value: 100 });
      button.getBoundingClientRect = () => ({ left: 80 + button.offsetLeft, width: 100 });
    }
    const pointer = (type, clientX) => new (win.PointerEvent || win.MouseEvent)(type, { clientX, clientY: 20 });
    const start = 130 + middle * 102;
    buttons()[middle].dispatchEvent(pointer('pointerdown', start));
    win.dispatchEvent(pointer('pointermove', start + Math.sign(target - middle) * 30));
    expect(api.reorderWindowTab).not.toHaveBeenCalled();
    const center = 130 + target * 102;
    win.dispatchEvent(pointer('pointermove', center));
    win.dispatchEvent(pointer('pointerup', center));
    expect(api.reorderWindowTab).toHaveBeenCalledWith(String(middle), target);
    expect(buttons()[target].dataset.windowId).toBe(String(middle));
    win.close();
  });

  it.each(['project', 'circos', 'research', 'gel', 'markers', 'enzymes', 'protein', 'citation'])(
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
      const strip = win.document.getElementById('workspaceTabs');
      strip.getBoundingClientRect = () => ({ left: 0, right: 400, top: 0, bottom: 38, width: 400, height: 38 });
      const syncRects = () => {
        buttons().forEach((button, i) => {
          Object.defineProperty(button, 'offsetLeft', { value: i * 100, configurable: true });
          Object.defineProperty(button, 'offsetWidth', { value: 100, configurable: true });
          button.getBoundingClientRect = () => ({ left: i * 100, right: (i + 1) * 100, top: 7, bottom: 38, width: 100, height: 31 });
        });
      };
      syncRects();
      const [source] = buttons();
      const PointerEventCtor = win.PointerEvent || win.MouseEvent;
      source.dispatchEvent(new PointerEventCtor('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 20 }));
      win.dispatchEvent(new PointerEventCtor('pointermove', { bubbles: true, clientX: 160, clientY: 20 }));
      syncRects();
      win.dispatchEvent(new PointerEventCtor('pointermove', { bubbles: true, clientX: 260, clientY: 20 }));
      expect(api.beginWindowTabDrag).toHaveBeenCalledWith(
        'document-42',
        expect.any(String),
        expect.objectContaining({ pointerCapture: true })
      );
      expect(api.documentTabAction).toHaveBeenCalledWith('reorder', 42, 1);
      expect(api.documentTabAction).toHaveBeenCalledWith('reorder', 42, 2);
      documents([{ ...tool, index: 2 }, { ...paper, index: 1 }]);
      win.dispatchEvent(new PointerEventCtor('pointerup', { bubbles: true, clientX: 260, clientY: 20 }));
      expect(buttons().map(button => button.dataset.windowId)).toEqual(['a', 'document-43', 'document-42', 'b']);
      win.close();
    }
  );

  it('keeps detached chat available when its source closes', async () => {
    const { win } = await loadTitlebar();
    const documents = win.electronAPI.onDocumentTabsUpdated.mock.calls[0][0];
    const tool = { id: 42, kind: 'project', isActive: true, sourceAvailable: true };
    documents([tool]);
    const chat = win.document.getElementById('workspaceChatToggleButton');
    const collect = win.document.getElementById('attachAllButton');
    expect(chat.ariaLabel).toBe('Show Workspace ChatBox');
    expect(chat.getAttribute('aria-pressed')).toBe('false');
    expect(collect.ariaLabel).toBe('Collect all tabs in source workspace');
    documents([{ ...tool, sourceAvailable: false }]);
    expect(chat.disabled).toBe(false);
    expect(collect.disabled).toBe(true);
    win.close();
  });

  it('places collect immediately before ChatBox and avoids tearing off cancelled drags', async () => {
    const { win } = await loadTitlebar();
    const collect = win.document.getElementById('attachAllButton');
    expect(collect.nextElementSibling.id).toBe('workspaceChatToggleButton');
    // Collect must not reuse a stacked-window glyph that reads as the save (floppy disk) icon.
    expect(collect.querySelector('svg.workspace-collect-icon')).toBeTruthy();
    expect(collect.querySelector('.fa-window-restore, .fa-floppy-disk, .fa-save')).toBeNull();
    win.electronAPI.attachAllGenomeWindows = vi.fn();
    collect.click();
    expect(win.electronAPI.attachAllGenomeWindows).toHaveBeenCalledOnce();

    const render = win.electronAPI.onWindowTabsUpdated.mock.calls[0][0];
    render({}, { tabs: [{ windowId: 'a', isActive: true }, { windowId: 'b' }] });
    const tab = win.document.querySelector('.workspace-tab');
    const strip = win.document.getElementById('workspaceTabs');
    strip.getBoundingClientRect = () => ({ left: 82, right: 600, top: 0, bottom: 38, width: 518, height: 38 });
    tab.getBoundingClientRect = () => ({ left: 82, right: 282, top: 7, bottom: 38, width: 200, height: 31 });
    const PointerEventCtor = win.PointerEvent || win.MouseEvent;

    // Escape cancels an active pointer drag
    tab.dispatchEvent(new PointerEventCtor('pointerdown', { bubbles: true, button: 0, clientX: 120, clientY: 20 }));
    win.dispatchEvent(new PointerEventCtor('pointermove', { bubbles: true, clientX: 140, clientY: 20 }));
    const [, cancelledId] = win.electronAPI.beginWindowTabDrag.mock.calls.at(-1);
    win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape' }));
    expect(win.electronAPI.endWindowTabDrag).toHaveBeenLastCalledWith(cancelledId, true);

    // Tab stays connected while dragged even when snapshot updates arrive, then updates on release
    tab.dispatchEvent(new PointerEventCtor('pointerdown', { bubbles: true, button: 0, clientX: 120, clientY: 20 }));
    win.dispatchEvent(new PointerEventCtor('pointermove', { bubbles: true, clientX: 140, clientY: 20 }));
    const [, dragId] = win.electronAPI.beginWindowTabDrag.mock.calls.at(-1);
    render({}, { tabs: [{ windowId: 'b', isActive: true }], group: { activeWindowId: 'b' } });
    expect(tab.isConnected).toBe(true);
    win.dispatchEvent(new PointerEventCtor('pointerup', { bubbles: true, clientX: 140, clientY: 300 }));
    expect(win.electronAPI.endWindowTabDrag).toHaveBeenLastCalledWith(dragId, false);
    expect(tab.isConnected).toBe(false);
    win.close();
  });

  it('activates a tab immediately on pointerdown and ignores close button pointerdown for drag', async () => {
    const { win } = await loadTitlebar();
    win.electronAPI.onWindowTabsUpdated.mock.calls[0][0]({}, {
      tabs: [{ windowId: 'a', isActive: true }, { windowId: 'b', isActive: false }],
    });
    const [, secondTab] = win.document.querySelectorAll('.workspace-tab');
    const closeBtn = secondTab.querySelector('.workspace-tab-close');
    const PointerEventCtor = win.PointerEvent || win.MouseEvent;

    closeBtn.dispatchEvent(new PointerEventCtor('pointerdown', { bubbles: true, button: 0, clientX: 250, clientY: 20 }));
    win.dispatchEvent(new PointerEventCtor('pointermove', { bubbles: true, clientX: 300, clientY: 20 }));
    expect(win.electronAPI.beginWindowTabDrag).not.toHaveBeenCalled();

    secondTab.dispatchEvent(new PointerEventCtor('pointerdown', { bubbles: true, button: 0, clientX: 200, clientY: 20 }));
    expect(win.electronAPI.switchWindowTab).toHaveBeenCalledWith('b');
    win.dispatchEvent(new PointerEventCtor('pointerup', { bubbles: true, clientX: 200, clientY: 20 }));
    expect(win.electronAPI.beginWindowTabDrag).not.toHaveBeenCalled();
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

  it('supports compact new-tab split button and opens new-tab type menu on click or right-click', async () => {
    const { win } = await loadTitlebar();
    try {
      const plusBtn = win.document.getElementById('newGenomeTabButton');
      const menuBtn = win.document.getElementById('newTabMenuButton');
      const titlebar = win.document.querySelector('.workspace-titlebar');
      expect(plusBtn.querySelector('svg.workspace-plus-icon')).toBeTruthy();
      expect(menuBtn.querySelector('svg.workspace-chevron-icon')).toBeTruthy();

      win.electronAPI.createWindowLevelTab = vi.fn();
      win.electronAPI.showNewTabMenu = vi.fn().mockResolvedValue({ success: true });
      titlebar.getBoundingClientRect = () => ({ left: 0, right: 900, top: 0, bottom: 38, width: 900, height: 38 });
      plusBtn.getBoundingClientRect = () => ({ left: 320, right: 344, top: 7, bottom: 31, width: 24, height: 24 });
      menuBtn.getBoundingClientRect = () => ({ left: 345, right: 361, top: 7, bottom: 31, width: 16, height: 24 });

      plusBtn.click();
      expect(win.electronAPI.createWindowLevelTab).toHaveBeenCalledOnce();

      menuBtn.click();
      expect(win.electronAPI.showNewTabMenu).toHaveBeenLastCalledWith({ x: 345, y: 38 });

      plusBtn.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      expect(win.electronAPI.showNewTabMenu).toHaveBeenLastCalledWith({ x: 320, y: 38 });
    } finally {
      win.close();
    }
  });

  it('keeps right-side titlebar icon buttons visually consistent and removes duplicate bookmark title', async () => {
    const { win } = await loadTitlebar();
    try {
      const html = fs.readFileSync(path.resolve(process.cwd(), 'src/renderer/workspace-host.html'), 'utf8');
      const refBtn = win.document.getElementById('referenceLibrary');
      const collectBtn = win.document.getElementById('attachAllButton');
      const chatBtn = win.document.getElementById('workspaceChatToggleButton');
      const devToolsBtn = win.document.getElementById('workspaceDevToolsToggleButton');
      expect(refBtn.getAttribute('title')).toBeNull();
      expect(refBtn.getAttribute('aria-label')).toBe('Saved references');
      expect(refBtn.nextElementSibling).toBe(collectBtn);
      expect(collectBtn.nextElementSibling).toBe(chatBtn);
      expect(chatBtn.nextElementSibling).toBe(devToolsBtn);
      expect(html).toContain('#referenceLibrary,\n      #attachAllButton,\n      #workspaceChatToggleButton,\n      #workspaceDevToolsToggleButton');
      expect(html).not.toContain('body.viewing-document #workspaceDevToolsToggleButton');
      expect(collectBtn.querySelector('svg.workspace-collect-icon')).toBeTruthy();
    } finally {
      win.close();
    }
  });

  it('keeps all four right-side titlebar buttons visible across genome, tool, settings, reader, and detached tabs', async () => {
    const { win, ipcListeners } = await loadTitlebar();
    try {
      const updateWindowTabs = win.electronAPI.onWindowTabsUpdated.mock.calls[0][0];
      const updateDocumentTabs = win.electronAPI.onDocumentTabsUpdated.mock.calls[0][0];
      const onDevToolsState = ipcListeners.get('workspace-devtools:state-updated');
      const buttons = [
        win.document.getElementById('referenceLibrary'),
        win.document.getElementById('attachAllButton'),
        win.document.getElementById('workspaceChatToggleButton'),
        win.document.getElementById('workspaceDevToolsToggleButton'),
      ];
      const expectAllVisible = () => {
        for (const btn of buttons) {
          expect(btn.hidden).toBe(false);
          expect(win.getComputedStyle(btn).display).not.toBe('none');
        }
      };

      // Genome tab active
      updateWindowTabs({}, { tabs: [{ windowId: 'win-1', isActive: true }], devToolsOpen: false, devToolsErrorCount: 0 });
      updateDocumentTabs([]);
      expectAllVisible();

      // Settings tab active
      updateDocumentTabs([{ id: 10, kind: 'settings', title: 'Settings', isActive: true, index: 1 }]);
      expectAllVisible();

      // Project Manager tab active with DevTools state surviving document updates
      updateDocumentTabs([{ id: 11, kind: 'project', title: 'Project Manager', isActive: true, index: 1 }]);
      onDevToolsState({}, { devToolsOpen: true, devToolsErrorCount: 3 });
      updateDocumentTabs([{ id: 11, kind: 'project', title: 'Project Manager', isActive: true, index: 1 }]);
      expectAllVisible();
      expect(win.document.getElementById('workspaceDevToolsToggleButton').classList.contains('active')).toBe(true);
      expect(win.document.getElementById('workspaceDevToolsErrorBadge').textContent).toBe('3');

      // Citation reader tab active
      updateDocumentTabs([
        {
          id: 12,
          kind: 'citation',
          title: 'PubMed',
          isActive: true,
          index: 1,
          reader: { url: 'https://pubmed.ncbi.nlm.nih.gov/123/', loading: false, back: false, forward: false },
        },
      ]);
      expectAllVisible();

      // Detached document-only window
      updateWindowTabs({}, { tabs: [] });
      updateDocumentTabs([{ id: 13, kind: 'project', title: 'Project Manager', isActive: true, detached: true }]);
      expectAllVisible();
    } finally {
      win.close();
    }
  });

  it('toggles embedded DevTools and tracks console errors on document tabs including detached windows', () => {
    const hosts = createWorkspaceHostHarness();
    const handle = hosts.createGenomeView({ windowId: 'genome-1', activate: true });
    const workspace = hosts.getWorkspaceForWindowId('genome-1');
    const view = new handle.view.constructor();
    Object.assign(view.webContents, { id: 77, setIgnoreMenuShortcuts: vi.fn() });
    const doc = hosts.createDocument(handle, view, 'Project Manager', 'project');

    const devToolsPayloads = ws =>
      ws.window.webContents.send.mock.calls
        .filter(([channel]) => channel === 'workspace-devtools:state-updated')
        .map(([, payload]) => payload);

    // Genome has 1 error; document gets 2 errors while active
    handle.webContents.emit('console-message', { level: 'error', message: 'GenomeError' });
    expect(devToolsPayloads(workspace).at(-1)).toEqual({ devToolsOpen: false, devToolsErrorCount: 1 });

    doc.focus();
    expect(devToolsPayloads(workspace).at(-1)).toEqual({ devToolsOpen: false, devToolsErrorCount: 0 });
    doc.webContents.emit('console-message', { level: 'error', message: 'DocError1' });
    doc.webContents.emit('console-message', { level: 'error', message: 'DocError2' });
    expect(doc.errorCount).toBe(2);
    expect(devToolsPayloads(workspace).at(-1)).toEqual({ devToolsOpen: false, devToolsErrorCount: 2 });

    // F12 opens embedded DevTools for the active document and shrinks its view width
    const fullWidth = doc.view.bounds.width;
    press(doc.webContents, { key: 'F12' });
    expect(doc.isDevToolsPanelOpen).toBe(true);
    expect(doc.devToolsView).toBeTruthy();
    expect(doc.devToolsView.visible).toBe(true);
    expect(doc.view.bounds.width).toBeLessThan(fullWidth);
    expect(hosts.isDevToolsWebContents(doc.devToolsView.webContents)).toBe(true);
    expect(devToolsPayloads(workspace).at(-1)).toEqual({ devToolsOpen: true, devToolsErrorCount: 2 });

    // Switching back to the genome tab hides document DevTools and restores genome badge
    handle.show();
    expect(doc.devToolsView.visible).toBe(false);
    expect(devToolsPayloads(workspace).at(-1)).toEqual({ devToolsOpen: false, devToolsErrorCount: 1 });

    // Switching back to the document restores its DevTools view and badge
    doc.focus();
    expect(doc.devToolsView.visible).toBe(true);
    expect(devToolsPayloads(workspace).at(-1)).toEqual({ devToolsOpen: true, devToolsErrorCount: 2 });

    // F12 inside document DevTools closes it and restores focus to the document
    press(doc.devToolsView.webContents, { key: 'F12' });
    expect(doc.isDevToolsPanelOpen).toBe(false);
    expect(doc.devToolsView).toBeNull();
    expect(doc.webContents.isFocused()).toBe(true);
    expect(doc.view.bounds.width).toBe(fullWidth);

    // Detached document-only window supports toggleDevToolsForHost too
    doc.detach();
    const detachedWs = doc.workspace;
    expect(hosts.toggleDevToolsForHost(detachedWs.window)).toMatchObject({
      handled: true,
      documentId: 77,
      devToolsOpen: true,
      devToolsErrorCount: 2,
    });
    expect(doc.devToolsView.visible).toBe(true);
    const devToolsContents = doc.devToolsView.webContents;
    doc.destroy();
    expect(devToolsContents.isDestroyed()).toBe(true);
  });

  it('opens Saved References from the titlebar on genome, tool, reader, and detached document tabs', async () => {
    const Module = require('module');
    const originalLoad = Module._load;
    const handlers = new Map();
    const hostWindow = { webContents: { id: 1 }, isDestroyed: () => false };
    const genomeSource = { windowId: 'win-1', isDestroyed: () => false };
    const readerAction = vi.fn().mockResolvedValue(true);
    const toolDoc = { id: 10, kind: 'settings', isDestroyed: () => false };
    const readerDoc = { id: 11, kind: 'citation', isDestroyed: () => false, readerAction };
    const workspace = {
      viewIds: ['win-1'],
      activeViewId: 'win-1',
      activeDocumentId: null,
      documents: new Map([
        [10, toolDoc],
        [11, readerDoc],
      ]),
    };
    const showReferenceLibrary = vi.fn().mockResolvedValue(true);

    Module._load = function (request, ...rest) {
      if (request === 'electron') {
        return {
          ipcMain: { handle: (channel, fn) => handlers.set(channel, fn), on: vi.fn() },
          BrowserWindow: { fromWebContents: wc => (wc === hostWindow.webContents ? hostWindow : null) },
          Menu: { getApplicationMenu: () => null },
          app: { isPackaged: false, getPath: () => '/tmp' },
          dialog: {},
          shell: {},
        };
      }
      if (request === './workspace-host-manager') {
        return {
          workspaces: new Map([['ws-1', workspace]]),
          getWorkspaceForHost: host => (host === hostWindow ? workspace : null),
          getViewHandle: id => (id === 'win-1' ? genomeSource : null),
          documentAction: vi.fn(),
        };
      }
      if (request === './window-management') {
        return { showReferenceLibrary };
      }
      return originalLoad.call(this, request, ...rest);
    };

    const ipcWindowsPath = require.resolve('../../src/main/ipc-windows.js');
    delete require.cache[ipcWindowsPath];
    try {
      const { registerWindowsIpcHandlers } = require('../../src/main/ipc-windows.js');
      registerWindowsIpcHandlers({
        ipcMain: { handle: (channel, fn) => handlers.set(channel, fn), on: vi.fn() },
        BrowserWindow: { fromWebContents: wc => (wc === hostWindow.webContents ? hostWindow : null) },
        windowRegistry: new Map(),
        getWindowRegistryStatus: () => ({}),
        syncWindowsWithMCPServer: () => {},
        switchToWindowTab: () => {},
        notifyWindowGenomeNameChanged: () => {},
        getMainGenomeTarget: () => null,
        getConfigStore: () => ({ get: () => null, set: () => {} }),
      });
      const actionHandler = handlers.get('document-tabs:action');
      const event = { sender: hostWindow.webContents };

      // 1. Genome tab active
      await actionHandler(event, 'reference-library', null, { x: 820, y: 38 });
      expect(showReferenceLibrary).toHaveBeenLastCalledWith(genomeSource, { x: 820, y: 38 });

      // 2. Settings / tool document tab active in workspace with genome
      workspace.activeDocumentId = 10;
      await actionHandler(event, 'reference-library', null, { x: 820, y: 38 });
      expect(showReferenceLibrary).toHaveBeenLastCalledWith(genomeSource, { x: 820, y: 38 });

      // 3. Citation reader tab active delegates to readerAction('library', position)
      workspace.activeDocumentId = 11;
      await actionHandler(event, 'reference-library', null, { x: 820, y: 38 });
      expect(readerAction).toHaveBeenCalledWith('library', { x: 820, y: 38 });

      // 4. Detached document-only window (no genome views) falls back to active document
      workspace.viewIds = [];
      workspace.activeViewId = null;
      workspace.activeDocumentId = 10;
      await actionHandler(event, 'reference-library', null, { x: 600, y: 38 });
      expect(showReferenceLibrary).toHaveBeenLastCalledWith(toolDoc, { x: 600, y: 38 });
    } finally {
      Module._load = originalLoad;
      delete require.cache[ipcWindowsPath];
    }
  });

  it('builds a new-tab type menu with genome, tools, and inline Saved References submenu', async () => {
    const Module = require('module');
    const originalLoad = Module._load;
    const popup = vi.fn();
    const buildFromTemplate = vi.fn(template => ({ template, popup }));
    const hostWindow = { webContents: {}, isDestroyed: () => false };
    const sourceHandle = { windowId: 'win-1' };
    const workspace = { viewIds: ['win-1'], activeViewId: 'win-1', documents: new Map() };
    const referenceSubmenu = [
      { label: 'Global (0)', submenu: [{ label: 'No saved references', enabled: false }] },
      { type: 'separator' },
      { label: 'Databases', submenu: [{ label: 'PubMed', click: vi.fn() }] },
    ];
    const wm = {
      createProjectManagerWindow: vi.fn(),
      createCircosWindow: vi.fn(),
      createDeepGeneResearchWindow: vi.fn(),
      getReferenceLibraryMenuTemplate: vi.fn().mockResolvedValue(referenceSubmenu),
      showReferenceLibrary: vi.fn(),
    };
    const createWindow = vi.fn(() => ({ windowId: 'win-2' }));

    Module._load = function (request, ...rest) {
      if (request === 'electron') {
        return {
          BrowserWindow: { fromWebContents: wc => (wc === hostWindow.webContents ? hostWindow : null) },
          Menu: { buildFromTemplate },
          ipcMain: { handle: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
          screen: {},
        };
      }
      if (request === './workspace-host-manager') {
        return {
          getWorkspaceForHost: host => (host === hostWindow ? workspace : null),
          getViewHandle: id => (id === 'win-1' ? sourceHandle : null),
        };
      }
      return originalLoad.call(this, request, ...rest);
    };

    const windowTabsPath = require.resolve('../../src/main/window-tabs.js');
    delete require.cache[windowTabsPath];
    try {
      const windowTabs = require('../../src/main/window-tabs.js');
      windowTabs.setWindowTabsDependencies({ createWindow, windowManagement: wm });
      const res = await windowTabs.showNewTabMenu(hostWindow.webContents, { x: 345, y: 38 });
      expect(res).toEqual({ success: true });
      expect(wm.getReferenceLibraryMenuTemplate).toHaveBeenCalledWith(sourceHandle);
      expect(popup).toHaveBeenCalledWith({ window: hostWindow, x: 345, y: 38 });

      const template = buildFromTemplate.mock.calls[0][0];
      const byId = id => template.find(item => item.id === id);
      byId('new-genome-tab').click();
      expect(createWindow).toHaveBeenCalledOnce();
      byId('new-project-tab').click();
      expect(wm.createProjectManagerWindow).toHaveBeenCalledOnce();
      byId('new-circos-tab').click();
      expect(wm.createCircosWindow).toHaveBeenCalledOnce();
      byId('new-research-tab').click();
      expect(wm.createDeepGeneResearchWindow).toHaveBeenCalledOnce();
      const refItem = byId('new-reference-library-tab');
      expect(refItem.submenu).toEqual(referenceSubmenu);
      expect(refItem.click).toBeUndefined();
      expect(wm.showReferenceLibrary).not.toHaveBeenCalled();
      expect(byId('new-database-tab')).toBeUndefined();
    } finally {
      Module._load = originalLoad;
      delete require.cache[windowTabsPath];
    }
  });
});
