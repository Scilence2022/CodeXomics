import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WorkspaceChatHost from '../../src/renderer/modules/WorkspaceChatHost.js';

const require = createRequire(import.meta.url);

function createWorkspaceHostHarness() {
  const windows = new Set();
  const app = new EventEmitter();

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
    contentView = {
      children: new Set(),
      addChildView: vi.fn(function (v) {
        this.children.add(v);
      }),
      removeChildView: vi.fn(function (v) {
        this.children.delete(v);
      }),
    };
    setBounds = vi.fn(b => {
      this.bounds = b;
    });
    setTitle = vi.fn();
    visible = true;
    minimized = false;
    constructor(options = {}) {
      super();
      this.options = options;
      this.bounds = {
        x: options.x ?? 0,
        y: options.y ?? 0,
        width: options.width || 1400,
        height: options.height || 900,
      };
      this.visible = options.show !== false;
      this.id = windows.size + 1;
      windows.add(this);
    }
    static fromWebContents(contents) {
      return [...windows].find(w => w.webContents === contents && !w.isDestroyed()) || null;
    }
    loadFile = vi.fn();
    getBounds() {
      return { ...this.bounds };
    }
    getContentBounds() {
      return { x: 0, y: 0, width: this.bounds.width, height: this.bounds.height };
    }
    isDestroyed() {
      return !!this.destroyed;
    }
    isFocused() {
      return true;
    }
    isMinimized() {
      return this.minimized;
    }
    restore = vi.fn(() => {
      this.minimized = false;
    });
    isVisible() {
      return this.visible;
    }
    show = vi.fn(() => {
      this.visible = true;
    });
    hide = vi.fn(() => {
      this.visible = false;
    });
    focus = vi.fn();
    close() {
      let prevented = false;
      this.emit('close', {
        preventDefault() {
          prevented = true;
        },
      });
      if (prevented) return;
      this.destroyed = true;
      this.webContents.close();
      if (this.options?.asyncClosed) {
        queueMicrotask(() => this.emit('closed'));
      } else {
        this.emit('closed');
      }
    }
  }

  const electron = {
    app,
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
  return { hosts: mod.exports, BrowserWindow, app };
}

describe('Workspace ChatBox pop-out and dock-back (main process)', () => {
  it('pops out ChatBox into an independent BrowserWindow without recreating chatView, then docks it back', async () => {
    const { hosts } = createWorkspaceHostHarness();
    const genomeHandle = hosts.createGenomeView({ windowId: 'win_1' });
    const workspace = hosts.getWorkspaceForWindowId('win_1');

    hosts.setWorkspaceChatVisible(workspace, true);
    const originalChatView = workspace.chatView;
    expect(originalChatView).toBeTruthy();
    expect(workspace.chatDetached).toBe(false);
    expect(workspace.window.contentView.children.has(originalChatView)).toBe(true);
    expect(genomeHandle.view.getBounds().width).toBeLessThan(1400);

    // Pop out into independent window
    const detachRes = hosts.toggleWorkspaceChatDetached(workspace);
    expect(detachRes).toMatchObject({ success: true, chatVisible: true, chatDetached: true });
    expect(workspace.chatDetached).toBe(true);
    expect(workspace.chatWindow).toBeTruthy();
    expect(workspace.chatView).toBe(originalChatView);
    expect(workspace.window.contentView.children.has(originalChatView)).toBe(false);
    expect(workspace.chatWindow.contentView.children.has(originalChatView)).toBe(true);
    expect(workspace.chatSplitterView.visible).toBe(false);
    expect(genomeHandle.view.getBounds().width).toBe(1400);
    expect(workspace.chatWindow.show).toHaveBeenCalled();
    if (process.platform === 'darwin') {
      expect(workspace.chatWindow.options.titleBarStyle).toBe('hiddenInset');
      expect(workspace.chatWindow.options.trafficLightPosition).toEqual({ x: 12, y: 11 });
    }

    const detachedWin = workspace.chatWindow;

    // Dock back into workspace
    detachedWin.options.asyncClosed = true;
    const dockRes = hosts.toggleWorkspaceChatDetached(workspace);
    expect(dockRes).toMatchObject({ success: true, chatVisible: true, chatDetached: false });
    await Promise.resolve();
    expect(workspace.chatDetached).toBe(false);
    expect(workspace.chatVisible).toBe(true);
    expect(workspace.chatWindow).toBeNull();
    expect(detachedWin.isDestroyed()).toBe(true);
    expect(workspace.chatView).toBe(originalChatView);
    expect(originalChatView.visible).toBe(true);
    expect(originalChatView.webContents.isDestroyed()).toBe(false);
    expect(workspace.window.contentView.children.has(originalChatView)).toBe(true);
    expect(genomeHandle.view.getBounds().width).toBeLessThan(1400);
  });

  it('hides the detached window on OS close without destroying chatView, and re-shows it on toggle', () => {
    const { hosts } = createWorkspaceHostHarness();
    hosts.createGenomeView({ windowId: 'win_1' });
    const workspace = hosts.getWorkspaceForWindowId('win_1');

    hosts.setWorkspaceChatVisible(workspace, true);
    hosts.setWorkspaceChatDetached(workspace, true);
    const chatWindow = workspace.chatWindow;
    const chatView = workspace.chatView;

    // User clicks OS close button on detached window
    chatWindow.close();
    expect(chatWindow.isDestroyed()).toBe(false);
    expect(chatWindow.hide).toHaveBeenCalled();
    expect(workspace.chatVisible).toBe(false);
    expect(workspace.chatDetached).toBe(true);
    expect(chatView.webContents.isDestroyed()).toBe(false);

    // User clicks workspace AI toggle button to reopen
    const reopen = hosts.toggleWorkspaceChat(workspace);
    expect(reopen).toMatchObject({ success: true, chatVisible: true, chatDetached: true });
    expect(chatWindow.isVisible()).toBe(true);
  });

  it('destroys the detached chatWindow when the workspace host window closes', () => {
    const { hosts } = createWorkspaceHostHarness();
    hosts.createGenomeView({ windowId: 'win_1' });
    const workspace = hosts.getWorkspaceForWindowId('win_1');

    hosts.setWorkspaceChatVisible(workspace, true);
    hosts.setWorkspaceChatDetached(workspace, true);
    const chatWindow = workspace.chatWindow;
    const chatView = workspace.chatView;

    workspace.window.close();
    expect(chatWindow.isDestroyed()).toBe(true);
    expect(chatView.webContents.isDestroyed()).toBe(true);
  });
});

describe('WorkspaceChatHost detach toggle button (renderer)', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="app">
        <div id="llmChatPanel">
          <button id="switchChatSideBtn"><i></i></button>
          <button id="detachChatWindowBtn" title="Pop out ChatBox to independent window" aria-pressed="false" hidden>
            <i class="fas fa-up-right-from-square"></i>
          </button>
        </div>
      </div>`;
  });

  afterEach(() => {
    document.body.innerHTML = '';
    delete document.body.dataset.detached;
    delete document.body.dataset.side;
  });

  it('toggles detached state from the header button and syncs with IPC state updates', async () => {
    const listeners = new Map();
    const host = new WorkspaceChatHost();
    host.configManager = { get: () => 'right', set: vi.fn() };
    host.ipc = {
      invoke: vi.fn().mockImplementation(async (_channel, payload) => ({
        success: true,
        chatDetached: Boolean(payload?.detached),
      })),
      on: vi.fn((channel, cb) => listeners.set(channel, cb)),
    };

    host.wireWorkspaceControls();
    host.wireIpcListeners();

    const btn = document.getElementById('detachChatWindowBtn');
    expect(btn.hidden).toBe(false);
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    expect(document.body.dataset.detached).toBe('false');

    // Click to pop out
    btn.click();
    await vi.waitFor(() => expect(btn.getAttribute('aria-pressed')).toBe('true'));
    expect(host.ipc.invoke).toHaveBeenCalledWith('workspace-chat:set-detached', { detached: true });
    expect(btn.classList.contains('active')).toBe(true);
    expect(btn.title).toBe('Dock ChatBox back to workspace');
    expect(document.body.dataset.detached).toBe('true');

    // Click to dock back
    btn.click();
    await vi.waitFor(() => expect(btn.getAttribute('aria-pressed')).toBe('false'));
    expect(host.ipc.invoke).toHaveBeenCalledWith('workspace-chat:set-detached', { detached: false });
    expect(btn.classList.contains('active')).toBe(false);
    expect(btn.title).toBe('Pop out ChatBox to independent window');
    expect(document.body.dataset.detached).toBe('false');

    // Sync via workspace-chat:state-updated event
    listeners.get('workspace-chat:state-updated')?.({}, { chatVisible: true, chatDetached: true });
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    expect(document.body.dataset.detached).toBe('true');
  });
});
