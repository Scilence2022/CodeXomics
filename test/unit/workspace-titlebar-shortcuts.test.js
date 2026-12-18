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
});

describe('workspace title bar shortcut hints', () => {
  it('renders platform shortcuts in the hover hints', async () => {
    const { JSDOM } = require('jsdom');
    const htmlPath = path.resolve(process.cwd(), 'src/renderer/workspace-host.html');
    const html = fs.readFileSync(htmlPath, 'utf8');
    const bodyMarkup = html.match(/<body[^>]*>([\s\S]*?)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(`<!doctype html><html><body>${bodyMarkup}</body></html>`, {
      url: 'http://localhost/src/renderer/workspace-host.html',
      runScripts: 'dangerously',
    });
    const win = dom.window;
    win.electronAPI = {
      platform: () => 'darwin',
      ipcRenderer: { invoke: vi.fn(), on: vi.fn() },
      getWindowTabs: async () => ({ tabs: [], chatVisible: false, devToolsOpen: false }),
      onWindowTabsUpdated: vi.fn(),
    };
    win.eval(fs.readFileSync(path.resolve(process.cwd(), 'src/shared/workspace-shortcuts.js'), 'utf8'));
    win.eval(html.match(/<script>([\s\S]*?)<\/script>/)[1]);
    await new Promise(resolve => setTimeout(resolve, 0));

    const hover = (win, button) => button.dispatchEvent(new win.Event('pointerover', { bubbles: true }));
    const hint = win.document.getElementById('workspaceHint');
    hover(win, win.document.getElementById('workspaceChatToggleButton'));
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toBe('Show Workspace ChatBox (⌘B)');

    hover(win, win.document.getElementById('workspaceDevToolsToggleButton'));
    expect(hint.textContent).toBe('Open Developer Tools (F12 / ⌥⌘I)');
    dom.window.close();
  });
});
