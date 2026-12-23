import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const Module = require('node:module');

const MENU_PATH = require.resolve('../../src/main/menus/project-manager.js');
const BUILDER_PATH = require.resolve('../../src/main/menu-builder.js');
const PRELOAD_PATH = path.join(process.cwd(), 'src/preload.js');
const HTML_PATH = path.join(process.cwd(), 'src/project-manager.html');
const WINDOW_JS_PATH = path.join(process.cwd(), 'src/renderer/modules/ProjectManagerWindow.js');
const ZH_MENU_PATH = path.join(process.cwd(), 'src/locales/zh-CN/menu.json');

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');

function flattenItems(items, out = []) {
  for (const item of items || []) {
    out.push(item);
    if (Array.isArray(item.submenu)) flattenItems(item.submenu, out);
    else if (Array.isArray(item.submenu?.items)) flattenItems(item.submenu.items, out);
  }
  return out;
}

function createFakeMenu(template) {
  const byId = new Map();
  const buildNode = raw => {
    const node = {
      enabled: true,
      checked: false,
      ...raw,
      submenu: Array.isArray(raw.submenu) ? createFakeMenu(raw.submenu) : raw.submenu,
    };
    if (node.id) byId.set(node.id, node);
    if (node.submenu && node.submenu._byId) {
      for (const [k, v] of node.submenu._byId) byId.set(k, v);
    }
    return node;
  };
  const items = template.map(buildNode);
  return {
    items,
    _byId: byId,
    getMenuItemById: id => byId.get(id) || null,
  };
}

function loadBuilderHarness(platform = 'darwin') {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  const app = {
    getName: () => 'CodeXomics',
    quit: vi.fn(),
    getPath: () => '/tmp',
  };
  const dialog = {
    showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })),
    showMessageBox: vi.fn(async () => ({ response: 0 })),
  };
  let activeMenu = null;
  const Menu = {
    buildFromTemplate: vi.fn(template => createFakeMenu(template)),
    setApplicationMenu: vi.fn(menu => {
      activeMenu = menu;
    }),
    getApplicationMenu: vi.fn(() => activeMenu),
  };
  const MenuItem = vi.fn(item => item);
  const BrowserWindow = { getFocusedWindow: vi.fn(() => null) };
  const webContents = { getFocusedWebContents: vi.fn(() => null) };

  const electronMock = { app, dialog, Menu, MenuItem, BrowserWindow, webContents };
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return electronMock;
    return originalLoad.call(this, request, parent, isMain);
  };

  delete require.cache[MENU_PATH];
  delete require.cache[BUILDER_PATH];
  let buildProjectManagerMenuTemplate;
  let builder;
  try {
    buildProjectManagerMenuTemplate = require(MENU_PATH);
    builder = require(BUILDER_PATH);
  } finally {
    Module._load = originalLoad;
  }

  const deps = {
    APP_NAME: 'CodeXomics',
    VERSION_INFO: { appTitle: 'CodeXomics v0.800' },
    createBlastDownloaderWindow: vi.fn(),
    createBlastConfigWindow: vi.fn(),
    createGenomicDownloadWindow: vi.fn(),
    arrangeWindowsOptimal: vi.fn(),
    arrangeWindowsSideBySide: vi.fn(),
    arrangeMainWindowFocus: vi.fn(),
    arrangeProjectManagerFocus: vi.fn(),
    arrangeWindowsVertical: vi.fn(),
    arrangeWindowsCascade: vi.fn(),
    resetWindowPositions: vi.fn(),
  };
  builder.setMenuDependencies(deps);

  let zoom = 0;
  const win = {
    __codexomicsProjectManager: true,
    close: vi.fn(),
    isDestroyed: vi.fn(() => false),
    isFullScreen: vi.fn(() => false),
    setFullScreen: vi.fn(),
    setMenu: vi.fn(),
    webContents: {
      send: vi.fn(),
      undo: vi.fn(),
      redo: vi.fn(),
      reload: vi.fn(),
      reloadIgnoringCache: vi.fn(),
      toggleDevTools: vi.fn(),
      isDestroyed: vi.fn(() => false),
      getZoomLevel: vi.fn(() => zoom),
      setZoomLevel: vi.fn(v => {
        zoom = v;
      }),
    },
  };

  return { app, dialog, Menu, builder, buildProjectManagerMenuTemplate, deps, win };
}

afterEach(() => {
  if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
});

describe('Project Manager Menu System', () => {
  describe.each(['darwin', 'win32', 'linux'])('platform: %s', platform => {
    it('has zero duplicate accelerators and never hijacks Escape', () => {
      const h = loadBuilderHarness(platform);
      const menu = h.builder.createProjectManagerMenu(h.win);
      const items = flattenItems(menu.items);
      const seen = new Map();

      for (const item of items) {
        if (!item.accelerator) continue;
        const acc = item.accelerator.toLowerCase();
        expect(acc, `${item.label} must not bind Escape`).not.toBe('escape');
        expect(seen.has(acc), `Duplicate accelerator ${item.accelerator}: "${seen.get(acc)}" vs "${item.label}"`).toBe(
          false
        );
        seen.set(acc, item.label);
      }
    });

    it('uses clean labels without emojis and translates 100% into zh-CN', () => {
      const h = loadBuilderHarness(platform);
      const menu = h.builder.createProjectManagerMenu(h.win);
      const zhLabels = JSON.parse(fs.readFileSync(ZH_MENU_PATH, 'utf8')).genomeLabels;
      const items = flattenItems(menu.items);

      for (const item of items) {
        if (!item.label || item.label === 'CodeXomics' || item.label === 'No recent projects') continue;
        expect(item.label, `Emoji found in label: ${item.label}`).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
        expect(Object.hasOwn(zhLabels, item.label), `Missing zh-CN menu translation for "${item.label}"`).toBe(true);
      }
    });

    it('enforces platform-specific Quit, Exit, Preferences, and Find & Replace conventions', () => {
      const h = loadBuilderHarness(platform);
      const menu = h.builder.createProjectManagerMenu(h.win);
      const items = flattenItems(menu.items);

      const prefsItems = items.filter(i => i.label === 'Preferences...');
      expect(prefsItems).toHaveLength(1);

      const findReplace = items.find(i => i.label === 'Find and Replace...');
      expect(findReplace.accelerator).toBe(platform === 'darwin' ? 'Cmd+Alt+F' : 'Ctrl+H');

      if (platform === 'darwin') {
        const quit = items.find(i => i.label === 'Quit CodeXomics');
        expect(quit).toBeDefined();
        quit.click();
        expect(h.app.quit).toHaveBeenCalledOnce();
        expect(h.win.close).not.toHaveBeenCalled();
      } else {
        const exit = items.find(i => i.label === 'Exit');
        expect(exit).toBeDefined();
        exit.click();
        expect(h.app.quit).toHaveBeenCalledOnce();
      }
    });
  });

  it('synchronizes enabled/checked state live and preserves it across menu rebuilds', () => {
    const h = loadBuilderHarness('darwin');
    const menu = h.builder.createProjectManagerMenu(h.win);
    h.Menu.setApplicationMenu(menu);

    // Default state: no project open
    expect(menu.getMenuItemById('pm-save-project').enabled).toBe(false);
    expect(menu.getMenuItemById('pm-export-handoff-bundle').enabled).toBe(false);
    expect(menu.getMenuItemById('pm-batch-rename').enabled).toBe(false);
    expect(menu.getMenuItemById('pm-storage-health').enabled).toBe(true);
    expect(menu.getMenuItemById('pm-import-handoff-bundle').enabled).toBe(true);
    expect(menu.getMenuItemById('pm-view-grid').checked).toBe(true);

    // Open a project without selection and change view/panel states
    h.builder.updateProjectManagerMenuState(h.win, {
      hasProject: true,
      hasSelection: false,
      viewMode: 'details',
      sortBy: 'size',
      showHiddenFiles: true,
      showFileExtensions: false,
      sidebarVisible: false,
      detailsPanelVisible: true,
      statsPanelVisible: false,
      compactTreeMode: true,
      simpleMode: true,
      headerVisible: false,
    });

    expect(menu.getMenuItemById('pm-save-project').enabled).toBe(true);
    expect(menu.getMenuItemById('pm-project-knowledge').enabled).toBe(true);
    expect(menu.getMenuItemById('pm-revision-history').enabled).toBe(true);
    expect(menu.getMenuItemById('pm-batch-rename').enabled).toBe(false);
    expect(menu.getMenuItemById('pm-clear-selection').enabled).toBe(false);
    expect(menu.getMenuItemById('pm-view-grid').checked).toBe(false);
    expect(menu.getMenuItemById('pm-view-details').checked).toBe(true);
    expect(menu.getMenuItemById('pm-sort-size').checked).toBe(true);
    expect(menu.getMenuItemById('pm-show-hidden').checked).toBe(true);
    expect(menu.getMenuItemById('pm-show-extensions').checked).toBe(false);
    expect(menu.getMenuItemById('pm-toggle-sidebar').checked).toBe(false);
    expect(menu.getMenuItemById('pm-toggle-details').checked).toBe(true);
    expect(menu.getMenuItemById('pm-toggle-stats').checked).toBe(false);
    expect(menu.getMenuItemById('pm-toggle-compact-tree').checked).toBe(true);
    expect(menu.getMenuItemById('pm-toggle-simple-mode').checked).toBe(true);
    expect(menu.getMenuItemById('pm-toggle-header').checked).toBe(false);

    // Select files -> batch actions and Clear Selection become enabled
    h.builder.updateProjectManagerMenuState(h.win, { hasSelection: true });
    expect(menu.getMenuItemById('pm-batch-rename').enabled).toBe(true);
    expect(menu.getMenuItemById('pm-batch-move').enabled).toBe(true);
    expect(menu.getMenuItemById('pm-batch-delete').enabled).toBe(true);
    expect(menu.getMenuItemById('pm-clear-selection').enabled).toBe(true);

    // Rebuild menu (e.g. on focus or language switch) -> stored state persists
    const rebuilt = h.builder.createProjectManagerMenu(h.win);
    expect(rebuilt.getMenuItemById('pm-save-project').enabled).toBe(true);
    expect(rebuilt.getMenuItemById('pm-batch-rename').enabled).toBe(true);
    expect(rebuilt.getMenuItemById('pm-view-details').checked).toBe(true);
    expect(rebuilt.getMenuItemById('pm-toggle-simple-mode').checked).toBe(true);
  });

  it('supports Zoom In / Zoom Out / Actual Size and Undo / Redo', () => {
    const h = loadBuilderHarness('darwin');
    const menu = h.builder.createProjectManagerMenu(h.win);
    const items = flattenItems(menu.items);

    items.find(i => i.label === 'Zoom In').click();
    expect(h.win.webContents.setZoomLevel).toHaveBeenLastCalledWith(0.5);
    items.find(i => i.label === 'Zoom Out').click();
    expect(h.win.webContents.setZoomLevel).toHaveBeenLastCalledWith(0);
    items.find(i => i.label === 'Zoom In').click();
    items.find(i => i.label === 'Actual Size').click();
    expect(h.win.webContents.setZoomLevel).toHaveBeenLastCalledWith(0);

    items.find(i => i.label === 'Undo').click();
    items.find(i => i.label === 'Redo').click();
    expect(h.win.webContents.undo).toHaveBeenCalledOnce();
    expect(h.win.webContents.redo).toHaveBeenCalledOnce();
  });

  it('wires every menu-* IPC channel across project-manager.js, preload.js, project-manager.html, and ProjectManagerWindow.js', () => {
    const menuSource = fs.readFileSync(MENU_PATH, 'utf8');
    const preloadSource = fs.readFileSync(PRELOAD_PATH, 'utf8');
    const htmlSource = fs.readFileSync(HTML_PATH, 'utf8');
    const windowJsSource = fs.readFileSync(WINDOW_JS_PATH, 'utf8');

    expect(preloadSource).toContain("'project-manager-menu-state'");

    const sentChannels = new Set();
    for (const match of menuSource.matchAll(/send\(\s*'(menu-[a-z0-9-]+)'/g)) {
      sentChannels.add(match[1]);
    }
    expect(sentChannels.size).toBeGreaterThan(50);

    for (const channel of sentChannels) {
      expect(preloadSource, `Channel "${channel}" missing from preload.js`).toContain(`'${channel}'`);
      const handlerMatch = htmlSource.match(
        new RegExp(`ipcRenderer\\.on\\('${channel}'[\\s\\S]*?projectManagerWindow\\.([a-zA-Z0-9_]+)\\(`)
      );
      expect(handlerMatch, `Channel "${channel}" missing handler in project-manager.html`).not.toBeNull();
      const methodName = handlerMatch[1];
      expect(
        new RegExp(`\\b${methodName}\\s*\\(`).test(windowJsSource),
        `Method "${methodName}" for "${channel}" missing in ProjectManagerWindow.js`
      ).toBe(true);
    }
  });
});
