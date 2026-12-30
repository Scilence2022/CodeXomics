import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const requireFromMenu = createRequire(path.resolve('src/main/menus/genome.js'));
const source = file => fs.readFileSync(path.join(process.cwd(), file), 'utf8');

function harness(platform = 'darwin', savedProjects = {}) {
  let applicationMenu;
  const menus = {
    buildFromTemplate: templates => {
      const items = templates.map(item => ({
        ...item,
        ...(item.submenu ? { submenu: menus.buildFromTemplate(item.submenu) } : {}),
      }));
      return {
        items,
        getMenuItemById: id => flatten(items).find(item => item.id === id),
        clear: () => items.splice(0),
        append: item => items.push(item),
      };
    },
    setApplicationMenu: menu => {
      applicationMenu = menu;
    },
    getApplicationMenu: () => applicationMenu,
  };
  const contents = {
    isDestroyed: () => false,
    reload: vi.fn(),
    reloadIgnoringCache: vi.fn(),
    setZoomLevel: vi.fn(),
    getZoomLevel: () => 1,
    paste: vi.fn(),
    send: vi.fn(),
  };
  const handle = { windowId: 'genome-2', webContents: contents, isDestroyed: () => false, focus: vi.fn() };
  const host = { isDestroyed: () => false, webContents: { reload: vi.fn() } };
  const dialog = {
    showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })),
    showMessageBox: vi.fn(async () => ({ response: 0 })),
  };
  const shell = { openExternal: vi.fn() };
  const send = vi.fn();
  const dispatch = vi.fn(async () => ({ success: true }));
  const saveExistingFileCopy = vi.fn(async () => ({ status: 'canceled' }));
  const dependencies = {
    APP_NAME: 'CodeXomics',
    VERSION_INFO: { appTitle: 'CodeXomics v0.722' },
    mainWindow: handle,
    openGenomeTab: vi.fn((filePath, create) => create()),
    currentActiveWindow: handle,
    getCurrentMainWindow: () => handle,
    sendToCurrentMainWindow: send,
  };
  for (const name of [
    'createWindow',
    'createProjectManagerWindow',
    'createProtocolManagerWindow',
    'createSkillsManagerWindow',
    'createCircosWindow',
    'createDeepGeneResearchWindow',
    'createChopchopWindow',
    'createProGenFixerWindow',
    'createBlastDownloaderWindow',
    'createBlastConfigWindow',
    'createMCPServerManagerWindow',
    'arrangeWindowsOptimal',
    'arrangeWindowsSideBySide',
    'arrangeMainWindowFocus',
    'arrangeProjectManagerFocus',
    'arrangeWindowsVertical',
    'arrangeWindowsCascade',
    'resetWindowPositions',
    'closeWindowTab',
  ]) {
    dependencies[name] = vi.fn();
  }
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
        vm.runInNewContext(source('src/main/' + name.slice(2) + '.js'), child);
        return child.module.exports;
      }
      if (name === 'electron') {
        return {
          Menu: menus,
          MenuItem: function (options) {
            return options;
          },
          dialog,
          shell,
          app: { quit: vi.fn(), getPath: () => '/tmp/menu-audit', getName: () => 'CodeXomics' },
          BrowserWindow: { getFocusedWindow: () => host },
        };
      }
      if (name === './project-catalog') return { readCatalog: async () => savedProjects };
      if (name === 'fs') return { promises: { readFile: async () => JSON.stringify(savedProjects) } };
      if (name === './security-utils' || name === '../security-utils') return { rememberApprovedDialogPaths: vi.fn() };
      if (name === '../shared/genome-file-formats') return require('../../src/shared/genome-file-formats');
      if (name === './project-manager-dispatch') return { dispatchProjectManagerAction: dispatch };
      if (name === './manual-file-copy') return { saveExistingFileCopy };
      if (name === './updater' || name === '../updater') return { checkForUpdates: vi.fn() };
      if (name === './workspace-host-manager') {
        return {
          getActiveWindowIdForHost: win => (win === host ? handle.windowId : null),
          getViewHandle: () => handle,
          getNativeWindow: () => host,
          toggleDevToolsForHost: () => ({ handled: true }),
        };
      }
      return require(name);
    },
  };
  vm.runInNewContext(source('src/main/menu-builder.js'), context);
  const builder = context.module.exports;
  builder.setMenuDependencies(dependencies);
  builder.createMenu();
  return {
    builder,
    menus,
    send,
    dispatch,
    saveExistingFileCopy,
    dialog,
    shell,
    contents,
    host,
    dependencies,
    items: () => flatten(applicationMenu.items),
    find: label => flatten(applicationMenu.items).find(item => item.label === label),
  };
}

function flatten(items) {
  return items.flatMap(item => [item, ...flatten(item.submenu?.items || item.submenu || [])]);
}

function expectUniqueShortcuts(h, platform) {
  const seen = new Map();
  for (const item of h.items().filter(item => item.accelerator)) {
    const key = item.accelerator
      .toLowerCase()
      .replace('cmdorctrl', platform === 'darwin' ? 'cmd' : 'ctrl')
      .replace('command', 'cmd')
      .split('+')
      .sort()
      .join('+');
    expect(seen.get(key), `${item.label} conflicts with ${seen.get(key)}`).toBeUndefined();
    seen.set(key, item.label);
  }
}

function openDocument(h, kind) {
  const doc = {
    kind,
    source: h.dependencies.mainWindow,
    close: vi.fn(),
    webContents: {
      isDestroyed: () => false,
      send: vi.fn(),
      reload: vi.fn(),
      getZoomLevel: () => 1,
      setZoomLevel: vi.fn(),
      toggleDevTools: vi.fn(),
    },
  };
  if (kind === 'project') {
    doc.__codexomicsProjectManager = true;
    doc.menu = h.builder.createProjectManagerMenu(doc);
  } else if (kind === 'circos') {
    doc.menu = h.builder.createCircosPlotterMenu(doc);
  }
  h.host.__activeDocument = doc;
  h.builder.createMenu();
  return doc;
}

for (const platform of ['darwin', 'win32', 'linux']) {
  describe(`Main menu behavior (${platform})`, () => {
    it('shares workspace commands and targets the active tab for zoom and close', () => {
      const h = harness(platform);
      for (const kind of [
        'markdown',
        'text',
        'json',
        'table',
        'svg',
        'image',
        'settings',
        'knowledge',
        'protocol',
        'skills',
        'enzymes',
        'markers',
        'protein',
        'gel',
        'actions',
        'citation',
        'research',
        'viewer',
      ]) {
        const doc = openDocument(h, kind);
        expect(h.host.__codexomicsPopupMenu).toBe(h.menus.getApplicationMenu());
        expect(doc.menu).toBe(h.menus.getApplicationMenu());
        for (const label of [
          'Project',
          'File',
          'View',
          'Tools',
          'Options',
          'Plugins',
          'Window',
          'Help',
          'Molecular Actions',
        ]) {
          expect(
            doc.menu.items.filter(item => item.label === label),
            kind + ' ' + label
          ).toHaveLength(1);
        }
        expect(h.find('Command Palette…')).toBeDefined();
        expect(h.find('Window Layout')).toBeDefined();
        expect(h.find('New Window')).toBeDefined();
        expect(h.find('Sequence Editing')).toBeUndefined();
        expect(h.find('Search Sequence')).toBeUndefined();
        expect(h.find('Export As')).toBeUndefined();
        expect(h.find('Load File')).toBeUndefined();
        expectUniqueShortcuts(h, platform);
        h.find('Model Providers…').click();
        expect(h.send).toHaveBeenLastCalledWith('open-settings', 'ai.providers');
        h.find('Protocol Manager').click();
        expect(h.dependencies.createProtocolManagerWindow).toHaveBeenCalled();
        h.find('Zoom In').click();
        expect(doc.webContents.setZoomLevel).toHaveBeenCalledWith(1.5);
        if (kind === 'citation' || kind === 'research') {
          expect(h.find('Back')).toBeDefined();
          expect(h.find('Toggle Developer Tools')).toBeUndefined();
          h.find('Reload').click();
          expect(doc.webContents.reload).toHaveBeenCalledOnce();
        }
        if (kind === 'settings' || kind === 'knowledge') {
          expect(h.find('Save Project').accelerator).toBeUndefined();
          expect(h.find('Save Project As...').accelerator).toBeUndefined();
        }
        if (kind === 'knowledge') expect(h.find('New Project').accelerator).toBeUndefined();
        h.find('Close Window Tab').click();
        expect(doc.close).toHaveBeenCalledOnce();
        expect(doc.webContents.send).not.toHaveBeenCalled();
      }
      expect(h.dependencies.closeWindowTab).not.toHaveBeenCalled();
      expect(h.contents.setZoomLevel).not.toHaveBeenCalled();
      expect(h.contents.reload).not.toHaveBeenCalled();
    });

    it('preserves local commands, state and shortcut ownership across project, plot and genome switches', () => {
      const h = harness(platform);
      const project = openDocument(h, 'project');
      expectUniqueShortcuts(h, platform);
      expect(h.find('Save Project').enabled).toBe(false);
      expect(h.find('Project Manager').accelerator).toBeUndefined();
      expect(h.find('Project Properties').accelerator).toBe('CmdOrCtrl+Shift+P');
      expect(h.find('Deep Gene Research').accelerator).toBeUndefined();
      expect(h.find('Close Project').accelerator).toBe('CmdOrCtrl+Shift+W');
      expect(h.find('Preferences...').accelerator).toBeUndefined();
      expect(h.find('Settings…').accelerator).toBe(platform === 'darwin' ? 'Cmd+,' : 'Ctrl+,');
      expect(h.find('Download')).toBeDefined();
      expect(h.items().filter(item => item.label === 'Download BLAST+ Tools')).toHaveLength(1);
      expect(h.items().filter(item => item.id === 'recent-projects')).toHaveLength(1);
      const plot = openDocument(h, 'circos');
      expectUniqueShortcuts(h, platform);
      expect(h.find('Save Project').accelerator).toBeUndefined();
      expect(h.find('Open File').accelerator).toBeUndefined();
      expect(h.find('Save Plot Data (JSON)…').accelerator).toBe('CmdOrCtrl+S');
      h.find('Zoom In').click();
      expect(plot.webContents.send).toHaveBeenCalledWith('circos-menu-action', 'zoom-in');
      h.find('Close Window Tab').click();
      expect(plot.close).toHaveBeenCalledOnce();
      h.builder.updateProjectManagerMenuState(project, { hasProject: true, hasSelection: true, viewMode: 'list' });
      h.builder.updateRecentProjectsMenu([{ id: 'x', name: 'A & B' }]);
      h.host.__activeDocument = project;
      h.builder.createMenu();
      expect(h.find('Save Project').enabled).toBe(true);
      expect(h.find('Batch Delete').enabled).toBe(true);
      expect(h.find('List View').checked).toBe(true);
      h.find('Save Project').click();
      expect(project.webContents.send).toHaveBeenCalledWith('menu-save-project');
      h.find('A && B').click({}, h.host);
      expect(project.webContents.send).toHaveBeenCalledWith('project-manager-action', {
        action: 'selectProject',
        projectId: 'x',
      });
      h.host.__activeDocument = null;
      h.builder.createMenu();
      expect(h.find('Sequence Editing')).toBeDefined();
      expect(h.find('Save Project').accelerator).toBe('CmdOrCtrl+S');
      expect(h.find('Project Properties')).toBeUndefined();
      expect(h.find('Clear Plot')).toBeUndefined();
    });

    it('prepares a background popup without replacing the active menu', () => {
      const h = harness(platform);
      const current = openDocument(h, 'circos').menu;
      const background = { __activeDocument: { kind: 'markdown', source: { windowId: null } } };
      h.builder.createMenu(background, { activate: false });
      const popup = background.__codexomicsPopupMenu;
      expect(popup).toBe(background.__activeDocument.menu);
      expect(popup.getMenuItemById('back-to-main').enabled).toBe(false);
      expect(popup.getMenuItemById('tools')).toBeDefined();
      expect(h.menus.getApplicationMenu()).toBe(current);
    });

    it('reveals the selected genome for file overlays opened from a document', async () => {
      const h = harness(platform);
      const viewer = openDocument(h, 'table');
      h.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/tmp/track.bed'] });
      await h.find('Open File').click();
      expect(h.dialog.showOpenDialog.mock.calls[0][0]).toBe(h.host);
      expect(viewer.source.focus).toHaveBeenCalledOnce();
      expect(h.contents.send).toHaveBeenCalledWith('file-opened', '/tmp/track.bed');
      expect(viewer.webContents.send).not.toHaveBeenCalled();
    });

    it('rebuilds localized tab menus with fresh custom tools and untranslated project names', () => {
      const h = harness(platform);
      const doc = openDocument(h, 'circos');
      const custom = { label: 'Tools', click: vi.fn() };
      h.builder.updateRecentProjectsMenu([{ id: '1', name: 'File' }]);
      h.builder.setMenuDependencies({
        getCustomExternalToolsMenuItems: () => [custom],
        i18n: {
          DEFAULT_LANGUAGE: 'en',
          getCurrentLanguage: () => 'zh-CN',
          isReady: () => true,
          t: key => (key === 'menu:genomeLabels' ? { Tools: '工具', File: '文件', 'Clear Plot': '清除图形' } : key),
          interfaceCopy: label => label,
        },
      });
      h.builder.refreshActiveMenu();
      expect(h.host.__codexomicsPopupMenu).toBe(doc.menu);
      expect(doc.menu).toBe(h.menus.getApplicationMenu());
      expect(h.find('工具').submenu.items.find(item => item.label === 'Tools').click).toBe(custom.click);
      expect(h.find('文件').submenu.items.some(item => item.label === '清除图形')).toBe(true);
      expect(doc.menu.getMenuItemById('recent-projects').submenu.items[0].label).toBe('File');
    });

    it('keeps existing menu items connected to updated window callbacks', () => {
      const h = harness(platform);
      const item = h.find('New Window');
      const createWindow = vi.fn();
      h.builder.setMenuDependencies({ createWindow });
      h.builder.setMenuDependencies({ createWindow: undefined });
      item.click();
      expect(createWindow).toHaveBeenCalledOnce();
      expect(h.dependencies.createWindow).not.toHaveBeenCalled();
    });

    it('offers a separate native disk-copy action without duplicate project save shortcuts or renderer IPC', async () => {
      const h = harness(platform);
      const fileItems = h.find('File').submenu.items;
      const saveAs = fileItems.find(item => item.label === 'Save As');
      const copy = saveAs.submenu.items.find(item => item.label === 'Existing File Copy…');
      expect(copy.accelerator).toBeUndefined();
      expect(fileItems.some(item => item.label === 'Export As')).toBe(true);
      expect(h.find('Save Project As...').accelerator).toBe('CmdOrCtrl+Shift+S');
      await copy.click();
      expect(h.saveExistingFileCopy).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ dialog: h.dialog, parentWindow: h.host })
      );
      expect(h.send).not.toHaveBeenCalled();
    });

    it('has unique accelerators, including native role shortcuts', () => {
      expectUniqueShortcuts(harness(platform), platform);
    });

    it('opens one canonical Settings window with the expected Options shortcuts', () => {
      const h = harness(platform);
      const options = h.find('Options').submenu.items;
      expect(options.map(item => (item.type === 'separator' ? 'separator' : item.label))).toEqual([
        'Settings…',
        'separator',
        'Model Providers…',
        'ChatBox…',
        'Agents…',
        'Skills…',
        'MCP Servers…',
      ]);
      const routes = [
        ['Settings…', null],
        ['Model Providers…', 'ai.providers'],
        ['ChatBox…', 'ai.chatbox'],
        ['Agents…', 'ai.agents'],
        ['Skills…', 'ai.skills'],
        ['MCP Servers…', 'ai.mcp'],
      ];
      for (const [label, pane] of routes) {
        h.send.mockClear();
        const item = options.find(item => item.label === label);
        item.click();
        expect(h.send).toHaveBeenCalledExactlyOnceWith('open-settings', ...(pane ? [pane] : []));
      }
      expect(options[0].accelerator).toBe(platform === 'darwin' ? undefined : 'Ctrl+,');
      if (platform === 'darwin') {
        const appSettings = h.find('CodeXomics').submenu.items.find(item => item.label === 'Settings…');
        expect(appSettings.accelerator).toBe('Cmd+,');
        h.send.mockClear();
        appSettings.click();
        expect(h.send).toHaveBeenCalledExactlyOnceWith('open-settings');
      }
      const labels = JSON.parse(source('src/locales/zh-CN/menu.json')).genomeLabels;
      for (const [label] of routes) expect(labels[label]).toBeTruthy();
    });

    it('dispatches every enabled leaf without missing dependencies or blocked IPC channels', async () => {
      const h = harness(platform);
      const preload = source('src/preload.js');
      const channels = new Set(
        [
          ...preload
            .slice(preload.indexOf('const allowedListenChannels'), preload.indexOf('const allowedSendChannels'))
            .matchAll(/'([^']+)'/g),
        ].map(match => match[1])
      );
      const renderer = source('src/renderer/renderer-modular.js');
      const items = h.items().filter(item => item.click && item.enabled !== false);
      expect(items.length).toBeGreaterThan(75);
      for (const item of items) {
        await item.click();
        for (const [channel] of h.send.mock.calls) {
          expect(channels.has(channel), `${item.label}: ${channel} blocked in preload`).toBe(true);
          expect(renderer, `${item.label}: ${channel} has no receiver`).toContain(`ipcRenderer.on('${channel}'`);
        }
        h.send.mockClear();
      }
    });

    it.each([
      ['Restriction Enzymes', 'open-enzyme-browser'],
      ['DNA Markers / Ladders', 'open-dna-marker-browser'],
    ])('opens %s directly from the Tools menu', async (label, channel) => {
      const h = harness(platform);
      const item = h.find('Tools').submenu.items.find(item => item.label === label);
      expect(item.submenu).toBeUndefined();
      await item.click();
      expect(h.send).toHaveBeenCalledExactlyOnceWith(channel);
    });

    it('runs view commands on the selected genome view instead of the host page', async () => {
      const h = harness(platform);
      for (const label of ['Reload', 'Force Reload', 'Zoom In', 'Zoom Out', 'Actual Size']) await h.find(label).click();
      expect(h.contents.reload).toHaveBeenCalledOnce();
      expect(h.contents.reloadIgnoringCache).toHaveBeenCalledOnce();
      expect(h.contents.setZoomLevel.mock.calls).toEqual([[1.5], [0.5], [0]]);
      expect(h.host.webContents.reload).not.toHaveBeenCalled();
    });

    it('opens About and User Guide with functioning main-process actions', async () => {
      const h = harness(platform);
      await h.find('About CodeXomics').click();
      await h.find('User Guide').click();
      expect(h.dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({ message: 'CodeXomics v0.722' }));
      expect(h.shell.openExternal).toHaveBeenCalledWith(expect.stringContaining('/user-guides/GETTING_STARTED/'));
    });

    it('keeps separate popup menus for project and plot windows', () => {
      const h = harness(platform);
      const project = { webContents: h.contents };
      const plot = { webContents: h.contents };
      const projectMenu = h.builder.createProjectManagerMenu(project);
      const plotMenu = h.builder.createCircosPlotterMenu(plot);
      expect(project.__codexomicsPopupMenu).toBe(projectMenu);
      expect(plot.__codexomicsPopupMenu).toBe(plotMenu);
      expect(projectMenu).not.toBe(plotMenu);
    });

    it('updates recent projects in the standalone manager and selects by id', () => {
      const h = harness(platform);
      const win = { __codexomicsProjectManager: true, webContents: h.contents };
      h.menus.setApplicationMenu(h.builder.createProjectManagerMenu(win));
      h.builder.updateRecentProjectsMenu([{ id: 'a', name: 'A & B' }]);
      h.find('A && B').click({}, win);
      expect(h.contents.send).toHaveBeenCalledWith('project-manager-action', {
        action: 'selectProject',
        projectId: 'a',
      });
      h.find('Clear Recent Projects').click({}, win);
      expect(h.contents.send).toHaveBeenCalledWith('project-manager-action', { action: 'clearRecentProjects' });
      expect(h.send).not.toHaveBeenCalled();
    });

    it('keeps recent projects across menu rebuilds and auxiliary-window menus', async () => {
      const h = harness(platform);
      h.menus.setApplicationMenu({ getMenuItemById: () => undefined });
      const project = { name: 'A & B', filePath: '/tmp/project.prj.GAI' };
      h.builder.updateRecentProjectsMenu([project]);
      h.builder.createMenu();
      const item = h.find('A && B');
      expect(item).toBeDefined();
      await item.click();
      expect(h.send).toHaveBeenCalledWith('open-recent-project', project);
      h.builder.updateRecentProjectsMenu([]);
      expect(h.find('No recent projects').enabled).toBe(false);
    });

    it('restores saved recent projects with legacy project paths on startup', async () => {
      const h = harness(platform, {
        recentProjects: ['p1'],
        projects: {
          p1: {
            name: 'Stored project',
            xmlFilePath: '/tmp/stored.prj.GAI',
          },
        },
      });
      await h.builder.loadRecentProjectsMenu();
      h.builder.createMenu();
      await h.find('Stored project').click();
      expect(h.send).toHaveBeenCalledWith(
        'open-recent-project',
        expect.objectContaining({ filePath: '/tmp/stored.prj.GAI' })
      );
    });

    it('handles cancellation and reports file-dialog errors without opening a window', async () => {
      const h = harness(platform);
      await h.find('Open (New Window)').click();
      expect(h.dependencies.createWindow).not.toHaveBeenCalled();
      h.dialog.showOpenDialog.mockRejectedValueOnce(new Error('Dialog failed'));
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        await h.find('Open File').click();
        expect(h.dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({ message: 'Dialog failed' }));
        expect(h.send).not.toHaveBeenCalled();
      } finally {
        errorLog.mockRestore();
      }
    });

    it('opens the selected genome as soon as the new window finishes loading', async () => {
      const h = harness(platform);
      const webContents = Object.assign(new EventEmitter(), {
        isLoading: () => true,
        send: vi.fn(),
      });
      const newWindow = { webContents, isDestroyed: () => false, focus: vi.fn() };
      h.dependencies.createWindow.mockReturnValueOnce(newWindow);
      h.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/tmp/genome.fasta'] });

      await h.find('Open (New Window)').click();
      expect(webContents.send).not.toHaveBeenCalled();
      webContents.emit('did-finish-load');
      expect(webContents.send).toHaveBeenCalledExactlyOnceWith('file-opened', '/tmp/genome.fasta');
      expect(newWindow.focus).toHaveBeenCalledOnce();
    });

    it('opens genome files from Open File in a new tab in the current workspace and overlays in the current tab', async () => {
      const h = harness(platform);
      const tabWebContents = Object.assign(new EventEmitter(), {
        isLoading: () => false,
        send: vi.fn(),
      });
      const newTab = { webContents: tabWebContents, isDestroyed: () => false, focus: vi.fn() };
      h.dependencies.createWindow.mockReturnValueOnce(newTab);
      h.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/tmp/ECOLI.gbk'] });

      await h.find('Open File').click();
      expect(h.dependencies.createWindow).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceSourceWindow: h.dependencies.mainWindow,
          preferCurrentWorkspace: true,
        })
      );
      expect(tabWebContents.send).toHaveBeenCalledExactlyOnceWith('file-opened', '/tmp/ECOLI.gbk');
      expect(newTab.focus).toHaveBeenCalledOnce();
      expect(h.send).not.toHaveBeenCalled();

      h.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/tmp/annotations.gff3'] });
      await h.find('Open File').click();
      expect(h.send).toHaveBeenCalledWith('file-opened', '/tmp/annotations.gff3');
    });

    it('offers supported genome formats consistently in both Open menus', async () => {
      const h = harness(platform);
      await h.find('Open File').click();
      await h.find('Open (New Window)').click();
      const options = h.dialog.showOpenDialog.mock.calls.map(call => call[1]);
      expect(options[0].filters).toEqual(options[1].filters);
      expect(options[0].filters[0].extensions).toEqual(expect.arrayContaining(['gff3', 'gbff', 'fna', 'bw', 'wig']));
    });

    it('lists the plasmid entry next to the genome file in Load File', () => {
      const h = harness(platform);
      const labels = h.find('Load File').submenu.items.map(item => item.label);
      expect(labels.indexOf('Plasmid File...')).toBe(labels.indexOf('Genome File...') + 1);
    });

    it('routes project creation, saving and loading through the readiness-aware dispatcher', async () => {
      const h = harness(platform);
      await h.find('New Project').click();
      expect(h.dispatch).toHaveBeenCalledWith(h.dependencies.createProjectManagerWindow, {
        action: 'createNewProject',
        filePath: undefined,
      });
      openDocument(h, 'markdown');
      await h.find('Save Project').click();
      expect(h.dispatch).toHaveBeenLastCalledWith(h.dependencies.createProjectManagerWindow, {
        action: 'saveCurrentProject',
        filePath: undefined,
      });
      await h.find('Save Project As...').click();
      expect(h.dispatch).toHaveBeenLastCalledWith(h.dependencies.createProjectManagerWindow, {
        action: 'saveProjectAs',
        filePath: undefined,
      });
      h.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/tmp/a.prj.GAI'] });
      await h.find('Open Project').click();
      expect(h.dispatch).toHaveBeenCalledWith(h.dependencies.createProjectManagerWindow, {
        action: 'loadProjectFromFile',
        filePath: '/tmp/a.prj.GAI',
      });
    });
  });
}

describe('Project menu readiness', () => {
  it('delivers new-project requests only after a slow window has loaded', async () => {
    const { dispatchProjectManagerAction } = require('../../src/main/project-manager-dispatch');
    const contents = Object.assign(new EventEmitter(), { isLoading: () => true, send: vi.fn() });
    const pending = dispatchProjectManagerAction(() => ({ webContents: contents }), { action: 'createNewProject' });
    expect(contents.send).not.toHaveBeenCalled();
    contents.emit('did-finish-load');
    await pending;
    expect(contents.send).toHaveBeenCalledWith('project-manager-action', {
      action: 'createNewProject',
      filePath: undefined,
    });
    expect(contents.listenerCount('did-fail-load')).toBe(0);
  });
});

describe('Main-menu renderer routes', () => {
  const routes = [
    ['menu-load-genome', 'fileManager', 'openSpecificFileType', ['genome']],
    ['menu-load-plasmid', 'fileManager', 'openSpecificFileType', ['plasmid']],
    ['menu-load-annotation-merge', 'fileManager', 'openSpecificFileType', ['annotation', { mergeWithExisting: true }]],
    ['menu-load-annotation-new', 'fileManager', 'openSpecificFileType', ['annotation', { mergeWithExisting: false }]],
    ['menu-load-variant', 'fileManager', 'openSpecificFileType', ['variant']],
    ['menu-load-reads', 'fileManager', 'openSpecificFileType', ['reads']],
    ['menu-load-wig', 'fileManager', 'openSpecificFileType', ['tracks']],
    ['menu-load-operon', 'fileManager', 'openSpecificFileType', ['operon']],
    ['menu-load-blast', 'fileManager', 'openSpecificFileType', ['blast']],
    ['menu-load-any', 'fileManager', 'openSpecificFileType', ['any']],
    ['menu-export-fasta', 'exportManager', 'exportAsFasta', []],
    ['menu-export-genbank', 'exportManager', 'exportAsGenBank', []],
    ['menu-export-cds', 'exportManager', 'exportCDSAsFasta', []],
    ['menu-export-protein', 'exportManager', 'exportProteinAsFasta', []],
    ['menu-export-gff', 'exportManager', 'exportAsGFF', []],
    ['menu-export-bed', 'exportManager', 'exportAsBED', []],
    ['menu-export-current-view', 'exportManager', 'exportCurrentViewAsFasta', []],
    ['menu-export-configure', 'exportManager', 'showExportConfigDialog', []],
    ['menu-capture-full-screenshot', 'screenshotManager', 'captureFullApplicationScreenshot', []],
    ['menu-capture-current-view-snapshot', 'screenshotManager', 'captureCurrentViewSnapshot', []],
    ['show-search', 'navigationManager', 'showSearchModal', []],
    ['show-goto', 'navigationManager', 'showGotoModal', []],
    ['configure-search', 'navigationManager', 'showSearchSettingsModal', []],
    ['show-panel', 'uiManager', 'showPanel', ['featuresSection']],
    ['action-copy-sequence', 'actionManager', 'dispatchEdit', ['copy']],
    ['action-cut-sequence', 'actionManager', 'dispatchEdit', ['cut']],
    ['action-paste-sequence', 'actionManager', 'dispatchEdit', ['paste']],
    ['action-paste-sequence-reverse', 'actionManager', 'dispatchEdit', ['paste', true]],
    ['action-delete-sequence', 'actionManager', 'dispatchEdit', ['delete']],
    ['action-insert-sequence', 'actionManager', 'dispatchEdit', ['insert']],
    ['action-insert-sequence-reverse', 'actionManager', 'dispatchEdit', ['insert', true]],
    ['show-action-list', 'actionManager', 'showActionList', []],
    ['execute-all-actions', 'actionManager', 'executeAllActions', []],
    ['create-checkpoint', 'checkpointManager', 'createManualCheckpoint', []],
    ['rollback-checkpoint', 'checkpointManager', 'showCheckpointList', []],
  ];
  it.each(routes)('%s reaches the implemented %s.%s method', (channel, service, method, args) => {
    const renderer = source('src/renderer/renderer-modular.js');
    const listeners = new Map();
    const context = {
      window: { addEventListener: vi.fn() },
      console,
      ipcRenderer: { on: (name, callback) => listeners.set(name, callback) },
    };
    vm.runInNewContext(
      renderer.slice(
        renderer.indexOf('class GenomeBrowser {'),
        renderer.indexOf('// Initialize the CodeXomics when the page loads')
      ) + '\nglobalThis.Browser = GenomeBrowser;',
      context
    );
    const browser = Object.create(context.Browser.prototype);
    const className = service === 'uiManager' ? 'UIManager' : service[0].toUpperCase() + service.slice(1);
    const implementation = vm.createContext({ window: {}, console });
    if (className === 'FileManager') {
      vm.runInContext(source('src/shared/genome-file-formats.js'), implementation);
    }
    vm.runInContext(
      source(`src/renderer/modules/${className}.js`) + `\nglobalThis.Service = ${className};`,
      implementation
    );
    expect(typeof implementation.Service.prototype[method]).toBe('function');
    const callback = vi.fn();
    browser[service] = { [method]: callback };
    context.window[service] = browser[service];
    browser.setupIPC();
    const payload = channel === 'show-panel' ? args : [];
    listeners.get(channel)({}, ...payload);
    expect(callback).toHaveBeenCalledWith(...args);
  });
});
