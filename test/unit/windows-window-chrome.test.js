import { describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { JSDOM } from 'jsdom';

const WORKSPACE_HOST_MANAGER_PATH = path.join(process.cwd(), 'src/main/workspace-host-manager.js');
const MENU_BUILDER_PATH = path.join(process.cwd(), 'src/main/menus/genome.js');
const WORKSPACE_HOST_PATH = path.join(process.cwd(), 'src/renderer/workspace-host.html');
const WINDOW_TAB_MANAGER_PATH = path.join(process.cwd(), 'src/renderer/modules/GenomeTabManager.js');
const TABS_CSS_PATH = path.join(process.cwd(), 'src/renderer/css/tabs.css');
const IPC_WINDOWS_PATH = path.join(process.cwd(), 'src/main/ipc-windows.js');
const PRELOAD_PATH = path.join(process.cwd(), 'src/preload.js');

describe('Windows and Linux window chrome', () => {
  it.each(['win32', 'linux', 'darwin'])('uses the standalone title bar on supported platforms (%s)', platform => {
    const dom = new JSDOM('<title>Tool</title><body></body>', { runScripts: 'outside-only' });
    const win = dom.window;
    win.nodeAPI = { platform };
    win.electronAPI = { popupApplicationMenu: vi.fn().mockResolvedValue({}) };
    win.HTMLCanvasElement.prototype.getContext = () => null;
    win.eval(fs.readFileSync('src/renderer/modules/ToolTitleBar.js', 'utf8'));
    const button = win.document.querySelector('.tool-titlebar button');
    if (platform === 'darwin') expect(button).toBeNull();
    else {
      expect(win.document.querySelector('.tool-titlebar span').textContent).toBe('Tool');
      button.click();
      expect(win.electronAPI.popupApplicationMenu).toHaveBeenCalledOnce();
    }
    win.close();
  });

  it('uses hiddenInset on macOS and hidden titleBarOverlay with autoHideMenuBar on Windows/Linux', () => {
    const content = fs.readFileSync(WORKSPACE_HOST_MANAGER_PATH, 'utf8');

    expect(content).toContain("titleBarStyle: 'hiddenInset'");
    expect(content).toContain("titleBarStyle: 'hidden',");
    expect(content).toContain('titleBarOverlay:');
    expect(content).toContain('height: HOST_BAR_HEIGHT');
    expect(content).toContain('autoHideMenuBar: true');
    expect(content).toContain('setMenuBarVisibility(false)');
    expect(content).toContain('function getDetachedChatTitleBarOptions()');
  });

  it('retries genome view layout after Linux maximize state changes', () => {
    const content = fs.readFileSync(WORKSPACE_HOST_MANAGER_PATH, 'utf8');

    expect(content).toContain('function scheduleLayoutWorkspace');
    expect(content).toContain('WINDOW_LAYOUT_RETRY_DELAYS_MS = [0, 50, 150]');
    expect(content).toContain("hostWindow.on('resize', () => scheduleLayoutWorkspace(workspace));");
    expect(content).toContain("hostWindow.on('maximize', () => scheduleLayoutWorkspace(workspace));");
    expect(content).toContain("hostWindow.on('unmaximize', () => scheduleLayoutWorkspace(workspace));");
    expect(content).toContain("hostWindow.on('restore', () => scheduleLayoutWorkspace(workspace));");
    expect(content).toContain("hostWindow.on('enter-full-screen', () => scheduleLayoutWorkspace(workspace));");
    expect(content).toContain("hostWindow.on('leave-full-screen', () => scheduleLayoutWorkspace(workspace));");
  });

  it('keeps macOS-only app menu items out of the Windows main menu template', () => {
    const createMenuBody = fs.readFileSync(MENU_BUILDER_PATH, 'utf8');
    expect(createMenuBody).not.toContain('label: APP_NAME');
    expect(createMenuBody).not.toContain("role: 'services'");
    expect(createMenuBody).toContain("process.platform !== 'darwin'");
  });

  it('wires native popup menu and titlebar overlay sync through preload and ipc-windows', () => {
    const ipcWindows = fs.readFileSync(IPC_WINDOWS_PATH, 'utf8');
    const preload = fs.readFileSync(PRELOAD_PATH, 'utf8');

    expect(ipcWindows).toContain("ipcMain.handle('window-chrome:popup-menu'");
    expect(ipcWindows).toContain("ipcMain.handle('window-chrome:set-titlebar-overlay'");
    expect(preload).toContain("'window-chrome:popup-menu'");
    expect(preload).toContain("'window-chrome:set-titlebar-overlay'");
    expect(preload).toContain('popupApplicationMenu:');
    expect(preload).toContain('setTitleBarOverlay:');
  });

  it('separates platform tab-bar layout and hides the hamburger menu button on macOS', () => {
    const workspaceHost = fs.readFileSync(WORKSPACE_HOST_PATH, 'utf8');
    const genomeTabManager = fs.readFileSync(WINDOW_TAB_MANAGER_PATH, 'utf8');
    const tabsCss = fs.readFileSync(TABS_CSS_PATH, 'utf8');

    expect(workspaceHost).toContain('padding: 4px 8px 0 8px;');
    expect(workspaceHost).toContain('platform-win32');
    expect(workspaceHost).toContain('platform-titlebar-overlay');
    expect(workspaceHost).toContain('body.platform-darwin .workspace-menu-actions');
    expect(workspaceHost).toContain('id="workspaceMenuButton"');
    expect(workspaceHost).toContain('--titlebar-overlay-left');
    expect(workspaceHost).toContain('--titlebar-overlay-right');

    expect(genomeTabManager).toContain('window-tabs-platform-win32');
    expect(genomeTabManager).toContain('window-tabs-titlebar-overlay');

    expect(tabsCss).toContain('.window-tabs-platform-win32 .window-tab-bar');
    expect(tabsCss).toContain('.window-tabs-titlebar-overlay .window-tab-bar');
    expect(tabsCss).toContain('padding-right: 178px;');
  });

  it('computes dynamic titlebar overlay insets and triggers native popup menu on Windows/Linux', async () => {
    const html = fs.readFileSync(WORKSPACE_HOST_PATH, 'utf8');
    const popupApplicationMenu = vi.fn(() => Promise.resolve({ success: true }));
    const setTitleBarOverlay = vi.fn(() => Promise.resolve({ success: true }));
    const listeners = {};
    let currentRect = { x: 0, y: 0, width: 1262, height: 38 };

    const dom = new JSDOM(html, {
      url: 'http://localhost/src/renderer/workspace-host.html',
      runScripts: 'dangerously',
      beforeParse(win) {
        win.eval(fs.readFileSync(path.resolve(process.cwd(), 'src/renderer/modules/WorkspaceTabLabels.js'), 'utf8'));
        Object.defineProperty(win, 'innerWidth', { value: 1400, configurable: true });
        Object.defineProperty(win.navigator, 'windowControlsOverlay', {
          configurable: true,
          value: {
            visible: true,
            getTitlebarAreaRect: () => currentRect,
            addEventListener: (name, fn) => {
              listeners[name] = fn;
            },
          },
        });
        win.electronAPI = {
          platform: 'win32',
          getWindowTabs: () => Promise.resolve({ tabs: [] }),
          onWindowTabsUpdated: () => {},
          popupApplicationMenu,
          setTitleBarOverlay,
        };
      },
    });

    try {
      await new Promise(resolve => setTimeout(resolve, 0));
      const { document } = dom.window;
      expect(document.body.classList.contains('platform-win32')).toBe(true);
      expect(document.body.classList.contains('platform-titlebar-overlay')).toBe(true);
      expect(document.documentElement.style.getPropertyValue('--titlebar-overlay-left')).toBe('8px');
      expect(document.documentElement.style.getPropertyValue('--titlebar-overlay-right')).toBe('146px');

      // Simulate Linux desktop with left-aligned window controls
      currentRect = { x: 96, y: 0, width: 1304, height: 38 };
      listeners.geometrychange?.();
      expect(document.documentElement.style.getPropertyValue('--titlebar-overlay-left')).toBe('104px');
      expect(document.documentElement.style.getPropertyValue('--titlebar-overlay-right')).toBe('8px');

      const menuButton = document.getElementById('workspaceMenuButton');
      menuButton.getBoundingClientRect = () => ({ left: 104, bottom: 32, right: 130, top: 6, width: 26, height: 26 });
      const titlebar = document.querySelector('.workspace-titlebar');
      titlebar.getBoundingClientRect = () => ({ left: 0, bottom: 38, right: 1400, top: 0, width: 1400, height: 38 });
      menuButton.click();

      expect(popupApplicationMenu).toHaveBeenCalledWith({ x: 104, y: 38 });
    } finally {
      dom.window.close();
    }
  });

  it('omits tab detach buttons, opens tab context menus on right-click, and starts pointer-captured drag', async () => {
    const html = fs.readFileSync(WORKSPACE_HOST_PATH, 'utf8');
    const showWindowTabContextMenu = vi.fn(() => Promise.resolve({ success: true }));
    const beginWindowTabDrag = vi.fn(() => Promise.resolve(true));
    const endWindowTabDrag = vi.fn(() => Promise.resolve());
    const switchWindowTab = vi.fn(() => Promise.resolve({ success: true }));
    let docTabsListener = null;

    const dom = new JSDOM(html, {
      url: 'http://localhost/src/renderer/workspace-host.html',
      runScripts: 'dangerously',
      beforeParse(win) {
        win.eval(fs.readFileSync(path.resolve(process.cwd(), 'src/renderer/modules/WorkspaceTabLabels.js'), 'utf8'));
        win.electronAPI = {
          platform: 'darwin',
          getWindowTabs: () =>
            Promise.resolve({
              tabs: [
                { windowId: 'win_1', title: 'ECOLI.gbk', genomeName: 'ECOLI.gbk', isActive: true },
                { windowId: 'win_2', title: 'New Tab', genomeName: null, isActive: false },
              ],
            }),
          onWindowTabsUpdated: () => {},
          onDocumentTabsUpdated: cb => {
            docTabsListener = cb;
          },
          onWindowTabDragState: () => () => {},
          showWindowTabContextMenu,
          beginWindowTabDrag,
          endWindowTabDrag,
          switchWindowTab,
        };
      },
    });

    try {
      await new Promise(resolve => setTimeout(resolve, 0));
      docTabsListener?.([{ id: 42, index: 2, title: 'Project Manager - CodeXomics', kind: 'project', isActive: false }]);
      const { document } = dom.window;

      expect(document.querySelectorAll('.workspace-tab')).toHaveLength(3);
      expect(document.querySelector('[data-document-id="42"]').title).toBe('Project Manager');
      expect(document.querySelectorAll('.workspace-tab-detach')).toHaveLength(0);

      // Right-click genome tab
      const genomeTab = document.querySelector('.workspace-tab[data-window-id="win_1"]');
      genomeTab.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, clientX: 140, clientY: 20 }));
      expect(showWindowTabContextMenu).toHaveBeenCalledWith({
        tabId: 'win_1',
        isDocument: false,
        documentId: undefined,
        x: 140,
        y: 20,
      });

      // Right-click document tab
      const docTab = document.querySelector('.workspace-tab[data-window-id="document-42"]');
      docTab.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, clientX: 380, clientY: 22 }));
      expect(showWindowTabContextMenu).toHaveBeenCalledWith({
        tabId: 'document-42',
        isDocument: true,
        documentId: 42,
        x: 380,
        y: 22,
      });

      // Pointer drag starts pointer-captured session after moving >= 5px
      const PointerEventCtor = dom.window.PointerEvent || dom.window.MouseEvent;
      genomeTab.getBoundingClientRect = () => ({ left: 82, right: 282, top: 7, bottom: 38, width: 200, height: 31 });
      const tabsEl = document.getElementById('workspaceTabs');
      tabsEl.getBoundingClientRect = () => ({ left: 82, right: 700, top: 0, bottom: 38, width: 618, height: 38 });
      genomeTab.dispatchEvent(new PointerEventCtor('pointerdown', { bubbles: true, button: 0, clientX: 120, clientY: 20 }));
      dom.window.dispatchEvent(new PointerEventCtor('pointermove', { bubbles: true, clientX: 140, clientY: 20 }));
      expect(beginWindowTabDrag).toHaveBeenCalledTimes(1);
      expect(beginWindowTabDrag.mock.calls[0][0]).toBe('win_1');
      expect(beginWindowTabDrag.mock.calls[0][2]).toMatchObject({ pointerCapture: true });

      dom.window.dispatchEvent(new PointerEventCtor('pointerup', { bubbles: true, clientX: 140, clientY: 20 }));
      expect(endWindowTabDrag).toHaveBeenCalledTimes(1);
    } finally {
      dom.window.close();
    }
  });
});
