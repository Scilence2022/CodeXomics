import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WorkspaceChatHost from '../../src/renderer/modules/WorkspaceChatHost.js';

const require = createRequire(import.meta.url);
const requireFromMenu = createRequire(path.resolve('src/main/menus/genome.js'));
const readSource = file => fs.readFileSync(path.join(process.cwd(), file), 'utf8');

function flattenMenu(items) {
  return items.flatMap(item => [item, ...flattenMenu(item.submenu?.items || item.submenu || [])]);
}

function createMenuHarness({ platform = 'darwin', chatFocused = true, jsResult = true } = {}) {
  let applicationMenu;
  const menus = {
    buildFromTemplate: templates => {
      const items = templates.map(item => ({
        ...item,
        ...(item.submenu ? { submenu: menus.buildFromTemplate(item.submenu) } : {}),
      }));
      return {
        items,
        getMenuItemById: id => flattenMenu(items).find(item => item.id === id),
        clear: () => items.splice(0),
        append: item => items.push(item),
      };
    },
    setApplicationMenu: menu => {
      applicationMenu = menu;
    },
    getApplicationMenu: () => applicationMenu,
  };

  const chatContents = {
    isDestroyed: () => false,
    copy: vi.fn(),
    paste: vi.fn(),
    cut: vi.fn(),
    selectAll: vi.fn(),
    executeJavaScript: vi.fn(async () => {
      if (jsResult instanceof Error) throw jsResult;
      return jsResult;
    }),
  };

  const docContents = {
    isDestroyed: () => false,
    send: vi.fn(),
    copy: vi.fn(),
    paste: vi.fn(),
  };

  const hostWindow = { isDestroyed: () => false, webContents: docContents };
  const handle = { windowId: 'genome-1', webContents: docContents, isDestroyed: () => false };

  const context = {
    module: { exports: {} },
    process: { platform },
    console,
    setTimeout,
    clearTimeout,
    require: name => {
      if (name.startsWith('./menus/')) {
        const child = {
          ...context,
          module: { exports: {} },
          require: id => (id.startsWith('../../') ? requireFromMenu(id) : context.require(id)),
        };
        runInNewContext(readSource('src/main/' + name.slice(2) + '.js'), child);
        return child.module.exports;
      }
      if (name === 'electron') {
        return {
          Menu: menus,
          MenuItem: options => options,
          dialog: { showOpenDialog: vi.fn(), showMessageBox: vi.fn() },
          app: { quit: vi.fn(), getPath: () => '/tmp/chat-shortcuts', getName: () => 'CodeXomics' },
          BrowserWindow: { getFocusedWindow: () => hostWindow },
          webContents: { getFocusedWebContents: () => (chatFocused ? chatContents : docContents) },
        };
      }
      if (name === './security-utils' || name === '../security-utils') return { rememberApprovedDialogPaths: vi.fn() };
      if (name === '../shared/genome-file-formats') return require('../../src/shared/genome-file-formats');
      if (name === './project-manager-dispatch') return { dispatchProjectManagerAction: vi.fn() };
      if (name === './manual-file-copy') return { saveExistingFileCopy: vi.fn() };
      if (name === './workspace-host-manager') {
        return {
          getWorkspaceForChatWebContents: wc => (wc === chatContents ? { workspaceId: 'ws-1' } : null),
          getAllViewHandles: () => [],
          getActiveWindowIdForHost: () => handle.windowId,
          getViewHandle: () => handle,
          getNativeWindow: () => hostWindow,
          toggleDevToolsForHost: () => ({ handled: true }),
        };
      }
      return require(name);
    },
  };

  runInNewContext(readSource('src/main/menu-builder.js'), context);
  const builder = context.module.exports;
  builder.setMenuDependencies({
    APP_NAME: 'CodeXomics',
    mainWindow: handle,
    getCurrentMainWindow: () => handle,
    sendToCurrentMainWindow: vi.fn(),
  });

  return { builder, chatContents, docContents, getApplicationMenu: () => applicationMenu };
}

function createWorkspaceHostHarness() {
  const windows = new Set();
  let focusedContents = null;

  class Contents extends EventEmitter {
    send = vi.fn();
    loadFile = vi.fn();
    loadURL = vi.fn();
    setDevToolsWebContents = vi.fn();
    copy = vi.fn();
    paste = vi.fn();
    cut = vi.fn();
    selectAll = vi.fn();
    undo = vi.fn();
    redo = vi.fn();
    executeJavaScript = vi.fn(async () => false);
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
  }

  class View {
    setVisible() {}
    setBounds() {}
    getBounds() {
      return { x: 0, y: 0, width: 0, height: 0 };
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
    setBounds = vi.fn();
    setTitle = vi.fn();
    loadFile = vi.fn();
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
    focus = vi.fn();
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
    Menu: {
      buildFromTemplate: template => ({ template }),
      setApplicationMenu: vi.fn(),
    },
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

describe('ChatBox edit shortcuts', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('passes userGesture=true and falls back to native copy when chat copy handler rejects or returns false', async () => {
    const h = createMenuHarness({ chatFocused: true, jsResult: false });
    h.builder.createMenu();
    const copyItem = flattenMenu(h.getApplicationMenu().items).find(item => item.label === 'Copy');
    copyItem.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(h.chatContents.executeJavaScript).toHaveBeenCalledWith(
      expect.stringContaining('handleWorkspaceChatEditCommand'),
      true
    );
    expect(h.chatContents.copy).toHaveBeenCalledOnce();
  });

  it('routes Copy/Paste/Cut/Select All to focused ChatBox from Project Manager, Tool Window, Deep Gene Research, and MCP menus', async () => {
    const h = createMenuHarness({ chatFocused: true, jsResult: true });
    const fakeDoc = {
      webContents: h.docContents,
      isFocused: () => false,
      on: vi.fn(),
      close: vi.fn(),
    };

    const menus = [
      h.builder.createProjectManagerMenu(fakeDoc),
      (() => {
        h.builder.createToolWindowMenu({ ...fakeDoc, kind: 'database', setMenu: m => m }, 'BLAST');
        return h.builder.createToolWindowMenu({ ...fakeDoc, kind: 'database', setMenu: m => m }, 'BLAST');
      })(),
      h.builder.createDeepGeneResearchMenu({ ...fakeDoc, kind: 'tool', setMenu: m => m }),
      h.builder.createMCPServerManagerMenu(fakeDoc),
    ];

    for (const menu of menus) {
      const items = flattenMenu(menu.items);
      items.find(item => item.label === 'Copy').click();
      items.find(item => item.label === 'Paste').click();
      items.find(item => item.label === 'Cut').click();
      items.find(item => item.label === 'Select All' || item.label === 'Select All Files').click();
    }

    await Promise.resolve();
    expect(h.docContents.send).not.toHaveBeenCalled();
    expect(h.chatContents.paste).toHaveBeenCalledTimes(4);
    expect(h.chatContents.cut).toHaveBeenCalledTimes(4);
    expect(h.chatContents.executeJavaScript).toHaveBeenCalledTimes(8);
  });

  it('adds standard editMenu role to Circos menu so native shortcuts work alongside ChatBox', () => {
    const h = createMenuHarness({ chatFocused: true });
    const menu = h.builder.createCircosPlotterMenu({ webContents: h.docContents, close: vi.fn() });
    expect(menu.items.some(item => item.role === 'editMenu')).toBe(true);
  });

  it('handles Cmd/Ctrl + C/V/A/X/Z (including non-Latin KeyCode fallback) in chatView before-input-event', async () => {
    const manager = createWorkspaceHostHarness();
    const viewHandle = manager.createGenomeView({ windowId: 'genome-1' });
    const workspace = manager.getWorkspaceForWindowId(viewHandle.windowId);
    manager.setWorkspaceChatVisible(workspace, true);
    const chatWc = workspace.chatView.webContents;
    const mod = process.platform === 'darwin' ? { meta: true } : { control: true };

    const fire = input => {
      const event = { preventDefault: vi.fn() };
      chatWc.emit('before-input-event', event, { type: 'keyDown', ...mod, ...input });
      return event;
    };

    expect(fire({ key: 'c' }).preventDefault).toHaveBeenCalledOnce();
    expect(fire({ key: 'v' }).preventDefault).toHaveBeenCalledOnce();
    expect(fire({ key: 'a' }).preventDefault).toHaveBeenCalledOnce();
    expect(fire({ key: 'x' }).preventDefault).toHaveBeenCalledOnce();
    expect(fire({ key: 'z' }).preventDefault).toHaveBeenCalledOnce();
    expect(fire({ key: 'z', shift: true }).preventDefault).toHaveBeenCalledOnce();
    // Non-Latin keyboard layout where input.key is not ASCII 'c' but code is KeyC
    expect(fire({ key: 'с', code: 'KeyC' }).preventDefault).toHaveBeenCalledOnce();

    await Promise.resolve();
    await Promise.resolve();
    expect(chatWc.copy).toHaveBeenCalledTimes(2);
    expect(chatWc.paste).toHaveBeenCalledOnce();
    expect(chatWc.selectAll).toHaveBeenCalledOnce();
    expect(chatWc.cut).toHaveBeenCalledOnce();
    expect(chatWc.undo).toHaveBeenCalledOnce();
    expect(chatWc.redo).toHaveBeenCalledOnce();
  });

  it('returns false without faking a toast when navigator.clipboard.writeText rejects in WorkspaceChatHost', async () => {
    const host = Object.create(WorkspaceChatHost.prototype);
    host.showToast = vi.fn();

    const textarea = document.createElement('textarea');
    textarea.value = 'hello world';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.setSelectionRange(0, 5);

    const writeText = vi.fn().mockRejectedValue(new DOMException('Write permission denied', 'NotAllowedError'));
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const handled = await host.handleEditCommand('copy');
    expect(writeText).toHaveBeenCalledWith('hello');
    expect(handled).toBe(false);
    expect(host.showToast).not.toHaveBeenCalled();
  });

  it('copies DOM selection even when chat textarea is focused with an empty selection', async () => {
    const host = Object.create(WorkspaceChatHost.prototype);
    host.showToast = vi.fn();

    const message = document.createElement('div');
    message.textContent = 'Assistant reply text';
    const textarea = document.createElement('textarea');
    textarea.value = 'draft';
    document.body.append(message, textarea);
    textarea.focus();
    textarea.setSelectionRange(5, 5);

    const range = document.createRange();
    range.selectNodeContents(message);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const handled = await host.handleEditCommand('copy');
    expect(handled).toBe(true);
    expect(writeText).toHaveBeenCalledWith('Assistant reply text');
    expect(host.showToast).toHaveBeenCalledWith('Text copied to clipboard', 'success');
  });
});
