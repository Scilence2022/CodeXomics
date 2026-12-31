'use strict';
// @ts-check

const { Menu, MenuItem, dialog, app, BrowserWindow, webContents } = require('electron');
const { rememberApprovedDialogPaths } = require('./security-utils');
const { saveExistingFileCopy } = require('./manual-file-copy');
const { getGenomeFileFormat } = require('../shared/genome-file-formats');
const workspaceHostManager = require('./workspace-host-manager');
const { dispatchProjectManagerAction } = require('./project-manager-dispatch');
let recentProjects = [];
const windowMenus = new WeakMap();
const documentTemplates = new WeakMap();
const projectManagerMenuStates = new WeakMap();
const buildGenomeMenuTemplate = require('./menus/genome');
const buildProjectManagerMenuTemplate = require('./menus/project-manager');
const {
  normalizeProjectManagerMenuState,
  applyProjectManagerMenuState,
} = buildProjectManagerMenuTemplate;
const buildToolWindowMenuTemplate = require('./menus/tool-window');
const buildDeepGeneResearchMenuTemplate = require('./menus/deep-gene-research');
const buildMCPServerManagerMenuTemplate = require('./menus/mcp-server-manager');
const buildCliConsoleMenuTemplate = require('./menus/cli-console');
const buildCircosPlotterMenuTemplate = require('./menus/circos');
const buildWorkspacePanelMenuTemplate = require('./menus/workspace-panel');
const composeWorkspaceMenu = require('./menus/workspace');

// Menu callbacks resolve dependencies at click time, including after a window switch.
const menuDependencies = {};
const genomeCommands = {
  buildRecentProjectsSubmenu,
  toggleCurrentGenomeDevTools,
  closeFocusedGenomeTabOrWindow,
  showAbout,
  runProjectMenuAction,
  openGenomeFileFromMenu,
  saveExistingFileCopyFromMenu,
  executeCurrentGenomeEditCommand,
  executeFocusedWorkspaceChatEditCommand,
  executeGenomeViewCommand,
};

const ROLE_LABELS = {
  appMenu: 'CodeXomics',
  close: 'Close Window',
  copy: 'Copy',
  cut: 'Cut',
  delete: 'Delete',
  editMenu: 'Edit',
  forceReload: 'Force Reload',
  hide: 'Hide CodeXomics',
  hideOthers: 'Hide Others',
  minimize: 'Minimize',
  paste: 'Paste',
  quit: 'Quit CodeXomics',
  redo: 'Redo',
  reload: 'Reload',
  resetZoom: 'Actual Size',
  selectAll: 'Select All',
  toggleDevTools: 'Toggle Developer Tools',
  togglefullscreen: 'Toggle Fullscreen',
  undo: 'Undo',
  unhide: 'Show All',
  zoomIn: 'Zoom In',
  zoomOut: 'Zoom Out',
};

function localizeMenu(template, customItems = []) {
  // Catalog entries are keyed by the built-in labels. Custom tools and project names are data.
  if (
    !menuDependencies.i18n?.isReady() ||
    menuDependencies.i18n.getCurrentLanguage() === menuDependencies.i18n.DEFAULT_LANGUAGE
  ) {
    return template;
  }
  const labels = menuDependencies.i18n.t('menu:genomeLabels', { returnObjects: true });

  const visit = items =>
    items.map(item => {
      if (customItems.includes(item)) return item;
      const localized = { ...item };
      const label = item.label || ROLE_LABELS[item.role];
      if (label) {
        const translated = Object.hasOwn(labels, label) ? labels[label] : menuDependencies.i18n.interfaceCopy(label);
        if (item.label || translated !== label) localized.label = translated;
      }
      if (Array.isArray(item.submenu) && item.id !== 'recent-projects') localized.submenu = visit(item.submenu);
      return localized;
    });
  return visit(template);
}

function createWindowMenu(window, template, { popup = false } = {}) {
  if (window.kind) return createDocumentMenu(window, () => template);
  const build = () => {
    const menu = Menu.buildFromTemplate(localizeMenu(template));
    if (popup) window.__codexomicsPopupMenu = menu;
    return menu;
  };
  windowMenus.set(window, () => {
    const menu = build();
    Menu.setApplicationMenu(menu);
    return menu;
  });
  return build();
}

function refreshActiveMenu() {
  const focused = BrowserWindow.getFocusedWindow();
  const refresh = focused && windowMenus.get(focused);
  if (refresh) refresh();
  else createMenu();
}

async function loadRecentProjectsMenu() {
  try {
    const data = await require('./project-catalog').readCatalog(app.getPath('userData'));
    updateRecentProjectsMenu(
      (data.recentProjects || [])
        .map(id => data.projects?.[id])
        .filter(Boolean)
        .map(project => ({
          ...project,
          filePath: project.filePath || project.projectFilePath || project.xmlFilePath,
        }))
    );
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Unable to load recent projects:', error.message);
  }
}

function buildRecentProjectsSubmenu() {
  if (!recentProjects.length) {
    return [{ label: menuDependencies.i18n?.t('menu:project.noRecent') || 'No recent projects', enabled: false }];
  }
  return [
    ...recentProjects.slice(0, 10).map((project, index) => ({
      label: project.name.replace(/&/g, '&&'),
      accelerator: index < 9 ? `CmdOrCtrl+Alt+${index + 1}` : undefined,
      click: (_, win) => {
        win = win?.__activeDocument || win;
        if (win?.__codexomicsProjectManager && project.id) {
          win.webContents.send('project-manager-action', { action: 'selectProject', projectId: project.id });
        } else {
          menuDependencies.sendToCurrentMainWindow('open-recent-project', project);
        }
      },
    })),
    { type: 'separator' },
    {
      label: menuDependencies.i18n?.t('menu:project.clearRecent') || 'Clear Recent Projects',
      click: (_, win) => {
        win = win?.__activeDocument || win;
        if (win?.__codexomicsProjectManager) {
          win.webContents.send('project-manager-action', { action: 'clearRecentProjects' });
        } else {
          menuDependencies.sendToCurrentMainWindow('clear-recent-projects');
        }
      },
    },
  ];
}

function updateRecentProjectsMenu(projects = []) {
  recentProjects = Array.isArray(projects)
    ? projects.filter(project => project && typeof project.name === 'string').slice(0, 10)
    : [];
  const item = Menu.getApplicationMenu()?.getMenuItemById('recent-projects');
  if (item) {
    item.submenu.clear();
    for (const template of buildRecentProjectsSubmenu()) item.submenu.append(new MenuItem(template));
  }
}

async function runProjectMenuAction(action, filePath) {
  try {
    await dispatchProjectManagerAction(menuDependencies.createProjectManagerWindow, { action, filePath });
  } catch (error) {
    console.error(`Project menu action ${action} failed:`, error);
    await dialog.showMessageBox({ type: 'error', title: 'Project Manager', message: error.message });
  }
}

function showAbout() {
  return dialog.showMessageBox({
    type: 'info',
    title: `About ${menuDependencies.APP_NAME}`,
    message: menuDependencies.VERSION_INFO.appTitle,
    detail: 'An AI-native genome browser built with Electron',
  });
}

function executeGenomeViewCommand(command) {
  const contents = getCurrentGenomeEditWebContents();
  if (!contents) return;
  switch (command) {
    case 'reload':
      contents.reload();
      break;
    case 'forceReload':
      contents.reloadIgnoringCache();
      break;
    case 'resetZoom':
      contents.setZoomLevel(0);
      workspaceHostManager.syncDocumentZoomForSource?.(contents, 0);
      break;
    case 'zoomIn': {
      const next = contents.getZoomLevel() + 0.5;
      contents.setZoomLevel(next);
      workspaceHostManager.syncDocumentZoomForSource?.(contents, next);
      break;
    }
    case 'zoomOut': {
      const next = contents.getZoomLevel() - 0.5;
      contents.setZoomLevel(next);
      workspaceHostManager.syncDocumentZoomForSource?.(contents, next);
      break;
    }
  }
}

// External references (set by main module via setMenuDependencies)
let toolMenuTemplates;
let currentActiveWindow;

function isMainGenomeWindow(win) {
  return !!(win && !win.isDestroyed() && (win.windowId || workspaceHostManager.getActiveWindowIdForHost(win)));
}

function closeFocusedGenomeTabOrWindow() {
  const focusedWindow = BrowserWindow.getFocusedWindow();
  const currentMainWindow =
    (typeof menuDependencies.getCurrentMainWindow === 'function' && menuDependencies.getCurrentMainWindow()) ||
    (menuDependencies.mainWindow && !menuDependencies.mainWindow.isDestroyed() ? menuDependencies.mainWindow : null);
  const targetWindow = isMainGenomeWindow(focusedWindow)
    ? focusedWindow
    : !focusedWindow && isMainGenomeWindow(currentMainWindow)
      ? currentMainWindow
      : !focusedWindow && isMainGenomeWindow(currentActiveWindow)
        ? currentActiveWindow
        : null;
  const targetWindowId = targetWindow?.windowId || workspaceHostManager.getActiveWindowIdForHost(targetWindow);

  if (targetWindowId && typeof menuDependencies.closeWindowTab === 'function') {
    menuDependencies.closeWindowTab(targetWindowId);
    return;
  }

  if (focusedWindow && !focusedWindow.isDestroyed()) {
    focusedWindow.close();
  }
}

function toggleCurrentGenomeDevTools() {
  const focusedWindow = BrowserWindow.getFocusedWindow();
  const currentMainWindow =
    (typeof menuDependencies.getCurrentMainWindow === 'function' && menuDependencies.getCurrentMainWindow()) ||
    (menuDependencies.mainWindow && !menuDependencies.mainWindow.isDestroyed() ? menuDependencies.mainWindow : null);
  const isWorkspaceWindow =
    focusedWindow &&
    !focusedWindow.isDestroyed() &&
    (isMainGenomeWindow(focusedWindow) || workspaceHostManager.getWorkspaceForHost?.(focusedWindow));
  const targetWindow = isWorkspaceWindow ? focusedWindow : currentMainWindow || currentActiveWindow;
  const result = workspaceHostManager.toggleDevToolsForHost(targetWindow);
  if (result.handled) return;

  const fallbackWindow = focusedWindow || currentMainWindow || currentActiveWindow;
  const fallbackWebContents = fallbackWindow && !fallbackWindow.isDestroyed() ? fallbackWindow.webContents : null;
  if (fallbackWebContents && !fallbackWebContents.isDestroyed()) {
    fallbackWebContents.toggleDevTools();
  }
}

function getCurrentGenomeEditWebContents() {
  const focusedWindow = BrowserWindow.getFocusedWindow();

  if (isMainGenomeWindow(focusedWindow)) {
    const activeViewId = focusedWindow.windowId || workspaceHostManager.getActiveWindowIdForHost(focusedWindow);
    const activeHandle = activeViewId ? workspaceHostManager.getViewHandle(activeViewId) : null;
    if (activeHandle?.webContents && !activeHandle.webContents.isDestroyed()) {
      return activeHandle.webContents;
    }
    if (focusedWindow.webContents && !focusedWindow.webContents.isDestroyed()) {
      return focusedWindow.webContents;
    }
  }

  const currentMainWindow =
    (typeof menuDependencies.getCurrentMainWindow === 'function' && menuDependencies.getCurrentMainWindow()) ||
    (menuDependencies.mainWindow && !menuDependencies.mainWindow.isDestroyed() ? menuDependencies.mainWindow : null) ||
    currentActiveWindow;

  if (currentMainWindow?.webContents && !currentMainWindow.webContents.isDestroyed()) {
    return currentMainWindow.webContents;
  }

  const nativeWindow = workspaceHostManager.getNativeWindow(currentMainWindow);
  const activeViewId = workspaceHostManager.getActiveWindowIdForHost(nativeWindow);
  const activeHandle = activeViewId ? workspaceHostManager.getViewHandle(activeViewId) : null;
  if (activeHandle?.webContents && !activeHandle.webContents.isDestroyed()) {
    return activeHandle.webContents;
  }

  return null;
}

function getFocusedAuxiliaryWebContents() {
  const focused = webContents?.getFocusedWebContents?.();
  if (!focused || focused.isDestroyed()) return null;

  if (workspaceHostManager.settingsForSender?.(focused) || workspaceHostManager.getWorkspaceForChatWebContents?.(focused)) {
    return focused;
  }

  if (workspaceHostManager.isDevToolsWebContents?.(focused)) {
    return focused;
  }

  for (const handle of workspaceHostManager.getAllViewHandles?.() || []) {
    if (
      handle?.devToolsView &&
      !handle.devToolsView.webContents.isDestroyed() &&
      handle.devToolsView.webContents === focused
    ) {
      return focused;
    }
  }

  return null;
}

function executeFocusedWorkspaceChatEditCommand(command) {
  const targetWebContents = getFocusedAuxiliaryWebContents();
  if (!targetWebContents || targetWebContents.isDestroyed()) return false;

  // Let the chat page apply its data-selectable-text scoping first; fall back to
  // the native webContents command when the page does not handle it (plain
  // selections, inputs, cut/paste/undo/redo).
  const fallback = () => {
    if (targetWebContents.isDestroyed() || typeof targetWebContents[command] !== 'function') return;
    targetWebContents[command]();
  };
  if ((command !== 'copy' && command !== 'selectAll') || typeof targetWebContents.executeJavaScript !== 'function') {
    fallback();
    return true;
  }
  targetWebContents
    .executeJavaScript(
      `Promise.resolve(window.handleWorkspaceChatEditCommand?.(${JSON.stringify(command)})).then(result => result === true)`,
      true
    )
    .then(handled => {
      if (!handled) fallback();
    })
    .catch(fallback);
  return true;
}

function executeCurrentGenomeEditCommand(command) {
  if (executeFocusedWorkspaceChatEditCommand(command)) {
    return true;
  }

  const targetWebContents = getCurrentGenomeEditWebContents();
  if (!targetWebContents || typeof targetWebContents[command] !== 'function') {
    return false;
  }

  targetWebContents[command]();
  return true;
}

function restoreMainMenuAfterToolWindow(toolName, reason) {
  setTimeout(() => {
    const focusedWindow = BrowserWindow.getFocusedWindow();
    const currentMainWindow =
      (typeof menuDependencies.getCurrentMainWindow === 'function' && menuDependencies.getCurrentMainWindow()) ||
      (menuDependencies.mainWindow && !menuDependencies.mainWindow.isDestroyed() ? menuDependencies.mainWindow : null);

    if (isMainGenomeWindow(focusedWindow) || (!focusedWindow && currentMainWindow)) {
      currentActiveWindow = currentMainWindow || focusedWindow;
      createMenu();
      console.log(`Restored main menu after ${toolName} ${reason}`);
    }
  }, 50);
}

const genomeFileDialogFilters = [
  {
    name: 'All Genome Files',
    extensions: [
      'fasta',
      'fa',
      'fas',
      'fna',
      'gb',
      'gbk',
      'gbff',
      'genbank',
      'gff',
      'gff3',
      'gtf',
      'bed',
      'vcf',
      'bam',
      'sam',
      'wig',
      'bw',
      'bigwig',
      'bedgraph',
      'bdg',
      'fastq',
      'fq',
      'json',
      'csv',
      'tsv',
      'txt',
      'operon',
    ],
  },
  { name: 'FASTA Files', extensions: ['fasta', 'fa', 'fas', 'fna'] },
  { name: 'GenBank Files', extensions: ['gb', 'gbk', 'gbff', 'genbank'] },
  { name: 'Annotation Files', extensions: ['gff', 'gff3', 'gtf', 'bed'] },
  { name: 'Variant Files', extensions: ['vcf'] },
  { name: 'Alignment Files', extensions: ['bam', 'sam'] },
  { name: 'All Files', extensions: ['*'] },
];

function openFileInNewMainWindow(filePath, windowOptions = {}) {
  const newWindow = menuDependencies.createWindow(windowOptions);

  const sendFileToNewWindow = () => {
    if (newWindow && !newWindow.isDestroyed()) {
      newWindow.webContents.send('file-opened', filePath);
      newWindow.focus();
    }
  };

  if (newWindow.webContents.isLoading()) {
    newWindow.webContents.once('did-finish-load', sendFileToNewWindow);
  } else {
    sendFileToNewWindow();
  }
  return newWindow;
}

async function saveExistingFileCopyFromMenu() {
  const currentWindow =
    (typeof menuDependencies.getCurrentMainWindow === 'function' && menuDependencies.getCurrentMainWindow()) ||
    menuDependencies.mainWindow;
  const host = BrowserWindow.getFocusedWindow();
  const parentWindow = host?.__activeDocument ? host : workspaceHostManager.getNativeWindow(currentWindow);
  const translate = text => {
    const i18n = menuDependencies.i18n;
    if (!i18n?.isReady() || i18n.getCurrentLanguage() === i18n.DEFAULT_LANGUAGE) return text;
    const labels = i18n.t('menu:genomeLabels', { returnObjects: true });
    return Object.hasOwn(labels, text) ? labels[text] : text;
  };
  return saveExistingFileCopy({ app, dialog, parentWindow, translate });
}

async function openGenomeFileFromMenu(inNewWindow = false) {
  try {
    const host = BrowserWindow.getFocusedWindow();
    const doc = host?.__activeDocument;
    // A detached viewer can outlive its source. Never attach a track to an
    // unrelated workspace just because it happens to be the last one used.
    const activeId = doc && workspaceHostManager.getActiveWindowIdForHost(host);
    const associated = activeId ? workspaceHostManager.getViewHandle(activeId) : doc?.source;
    const liveSource = associated?.windowId && !associated.isDestroyed() ? associated : null;
    const currentWindow = doc ? liveSource : menuDependencies.getCurrentMainWindow?.() || menuDependencies.mainWindow;
    const parentWindow = doc ? host : workspaceHostManager.getNativeWindow(currentWindow);
    const result = await dialog.showOpenDialog(parentWindow, {
      properties: ['openFile'],
      filters: genomeFileDialogFilters,
    });
    rememberApprovedDialogPaths(result);
    if (result.canceled || !result.filePaths.length) return;
    const filePath = result.filePaths[0];
    if (inNewWindow || getGenomeFileFormat(filePath) || (doc && !currentWindow)) {
      const options = inNewWindow ? {} : { workspaceSourceWindow: currentWindow, preferCurrentWorkspace: true };
      await menuDependencies.openGenomeTab(filePath, () => openFileInNewMainWindow(filePath, options));
    } else if (doc) {
      // Reveal the genome selected when the dialog opened before adding an overlay.
      if (currentWindow.isDestroyed()) return;
      currentWindow.focus();
      currentWindow.webContents.send('file-opened', filePath);
    } else {
      menuDependencies.sendToCurrentMainWindow('file-opened', filePath);
    }
  } catch (error) {
    console.error('Unable to open genome file:', error);
    await dialog.showMessageBox({ type: 'error', title: 'Open File', message: error.message });
  }
}

// Create a dedicated menu system for the Circular Genome Plotter
function createCircosPlotterMenu(circosWindow) {
  const template = buildCircosPlotterMenuTemplate(circosWindow);
  const menu = createWindowMenu(circosWindow, template, { popup: true });
  if (!circosWindow.kind) Menu.setApplicationMenu(menu);
  return menu;
}

function createWorkspacePanelMenu(doc, kind = doc.kind) {
  return createDocumentMenu(doc, () => buildWorkspacePanelMenuTemplate(doc, kind));
}

function createToolWindowMenu(toolWindow, toolName) {
  const template = buildToolWindowMenuTemplate(
    toolWindow,
    toolName,
    menuDependencies,
    executeFocusedWorkspaceChatEditCommand
  );
  if (toolWindow.kind) return toolWindow.setMenu(createWindowMenu(toolWindow, template));
  // Store the menu template for the tool window
  toolMenuTemplates.set(toolWindow.id, { template, toolName });

  // Create the menu (don't set it as the app menu immediately; set it when the window gains focus)
  const menu = createWindowMenu(toolWindow, template);

  // Switch the menu when the window gains focus
  toolWindow.on('focus', () => {
    currentActiveWindow = toolWindow;
    windowMenus.get(toolWindow)();
    console.log(`Switched to ${toolName} menu`);
  });

  // Restore the main window menu when the window loses focus
  toolWindow.on('blur', () => {
    if (currentActiveWindow === toolWindow) {
      currentActiveWindow = null;
    }
    restoreMainMenuAfterToolWindow(toolName, 'blur');
  });

  // Clean up when the window closes
  toolWindow.on('closed', () => {
    toolMenuTemplates.delete(toolWindow.id);
    if (currentActiveWindow === toolWindow) {
      currentActiveWindow = null;
    }
    restoreMainMenuAfterToolWindow(toolName, 'close');
  });

  // If this is the currently active window, set the menu immediately
  if (toolWindow.isFocused()) {
    currentActiveWindow = toolWindow;
    Menu.setApplicationMenu(menu);
    console.log(`Initial menu set for ${toolName}`);
  }
}

/**
 * Menu for the Command Line window. The main menu binds Cmd/Ctrl+C, V and A
 * to genome actions in the main window, so without its own menu those keys
 * would act on the genome view instead of the console.
 */
function createCliConsoleMenu(consoleWindow) {
  const template = buildCliConsoleMenuTemplate(consoleWindow);
  const menu = createWindowMenu(consoleWindow, template);
  consoleWindow.on('focus', () => {
    currentActiveWindow = consoleWindow;
    windowMenus.get(consoleWindow)();
  });
  consoleWindow.on('blur', () => {
    if (currentActiveWindow === consoleWindow) currentActiveWindow = null;
    restoreMainMenuAfterToolWindow('Command Line', 'blur');
  });
  consoleWindow.on('closed', () => {
    if (currentActiveWindow === consoleWindow) currentActiveWindow = null;
    restoreMainMenuAfterToolWindow('Command Line', 'close');
  });
  if (consoleWindow.isFocused()) {
    currentActiveWindow = consoleWindow;
    Menu.setApplicationMenu(menu);
  }
  return menu;
}

function buildMainMenu(doc, local) {
  const customItems = menuDependencies.getCustomExternalToolsMenuItems?.() || [];
  const main = buildGenomeMenuTemplate(customItems, menuDependencies, genomeCommands);
  const template = doc ? composeWorkspaceMenu(main, local, doc) : main;
  return Menu.buildFromTemplate(localizeMenu(template, customItems));
}

function createDocumentMenu(doc, buildTemplate) {
  if (buildTemplate) documentTemplates.set(doc, buildTemplate);
  // Viewers, Settings and other tabs without a dedicated template get the
  // same document controls as panels. Rebuild dynamic items on each focus.
  const local = documentTemplates.get(doc)?.() || buildWorkspacePanelMenuTemplate(doc, doc.kind);
  const menu = buildMainMenu(doc, local);
  doc.__codexomicsPopupMenu = menu;
  return menu;
}

function createMenu(host = BrowserWindow.getFocusedWindow(), { activate = true } = {}) {
  const doc = host?.__activeDocument;
  let menu;
  if (doc) {
    menu = createDocumentMenu(doc);
    doc.menu = menu;
    host.__codexomicsPopupMenu = menu;
  } else {
    menu = buildMainMenu();
  }
  // A document selected in a background host still needs its own title-bar
  // popup, but must not replace the focused window's application menu.
  if (activate) Menu.setApplicationMenu(menu);
  return menu;
}

// Create specialized menu for Deep Gene Research window
function createDeepGeneResearchMenu(deepGeneResearchWindow) {
  const template = buildDeepGeneResearchMenuTemplate(
    deepGeneResearchWindow,
    menuDependencies,
    executeFocusedWorkspaceChatEditCommand
  );
  if (deepGeneResearchWindow.kind) {
    return deepGeneResearchWindow.setMenu(createWindowMenu(deepGeneResearchWindow, template));
  }
  // Store menu template
  toolMenuTemplates.set(deepGeneResearchWindow.id, { template, toolName: 'Deep Gene Research' });

  // Create menu and set as application menu
  createWindowMenu(deepGeneResearchWindow, template);

  // Set window focus to switch menu
  deepGeneResearchWindow.on('focus', () => {
    currentActiveWindow = deepGeneResearchWindow;
    windowMenus.get(deepGeneResearchWindow)();
    console.log('Switched to Deep Gene Research menu');
  });

  // Clean up when window closes
  deepGeneResearchWindow.on('closed', () => {
    toolMenuTemplates.delete(deepGeneResearchWindow.id);
    if (currentActiveWindow === deepGeneResearchWindow) {
      currentActiveWindow = null;
      createMenu(); // Restore main window menu
    }
  });
}

// Create Project Manager specific menu system
function createProjectManagerMenu(projectManagerWindow) {
  const buildTemplate = () => {
    const state = projectManagerMenuStates.get(projectManagerWindow);
    return buildProjectManagerMenuTemplate(
      projectManagerWindow,
      menuDependencies,
      buildRecentProjectsSubmenu,
      executeFocusedWorkspaceChatEditCommand,
      state
    );
  };
  if (projectManagerWindow.kind) return createDocumentMenu(projectManagerWindow, buildTemplate);
  const build = () => {
    const menu = Menu.buildFromTemplate(localizeMenu(buildTemplate()));
    projectManagerWindow.__codexomicsPopupMenu = menu;
    return menu;
  };
  windowMenus.set(projectManagerWindow, () => {
    const menu = build();
    if (typeof projectManagerWindow.setMenu === 'function') projectManagerWindow.setMenu(menu);
    Menu.setApplicationMenu(menu);
    return menu;
  });
  return build();
}

function updateProjectManagerMenuState(projectManagerWindow, partialState = {}) {
  if (!projectManagerWindow) return null;
  const previous = projectManagerMenuStates.get(projectManagerWindow) || {};
  const next = normalizeProjectManagerMenuState({ ...previous, ...partialState });
  projectManagerMenuStates.set(projectManagerWindow, next);

  const candidates = new Set([
    projectManagerWindow.__codexomicsPopupMenu,
    projectManagerWindow.menu,
    Menu.getApplicationMenu?.(),
  ]);
  for (const menu of candidates) {
    if (menu) applyProjectManagerMenuState(menu, next);
  }
  return next;
}

// Create specialized menu for MCP Server Manager window
function createMCPServerManagerMenu(mcpWindow) {
  const template = buildMCPServerManagerMenuTemplate(
    mcpWindow,
    menuDependencies,
    executeFocusedWorkspaceChatEditCommand
  );
  const menu = createWindowMenu(mcpWindow, template);
  Menu.setApplicationMenu(menu);
  return menu;
}

// Templates keep a reference to this object so existing menu callbacks see later updates.
const menuDependencyKeys = [
  'i18n',
  'APP_NAME',
  'VERSION_INFO',
  'mainWindow',
  'openCliConsoleWindow',
  'sendToCurrentMainWindow',
  'getCurrentMainWindow',
  'createWindow',
  'openGenomeTab',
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
  'createGenomicDownloadWindow',
  'getCustomExternalToolsMenuItems',
  'arrangeWindowsOptimal',
  'arrangeWindowsSideBySide',
  'arrangeMainWindowFocus',
  'arrangeProjectManagerFocus',
  'arrangeWindowsVertical',
  'arrangeWindowsCascade',
  'closeWindowTab',
  'resetWindowPositions',
];

function setMenuDependencies(deps) {
  for (const key of menuDependencyKeys) {
    if (deps[key] !== undefined) menuDependencies[key] = deps[key];
  }
  if (deps.toolMenuTemplates !== undefined) toolMenuTemplates = deps.toolMenuTemplates;
  if (deps.currentActiveWindow !== undefined) currentActiveWindow = deps.currentActiveWindow;
}

module.exports = {
  createCliConsoleMenu,
  createCircosPlotterMenu,
  createWorkspacePanelMenu,
  createToolWindowMenu,
  createMenu,
  refreshActiveMenu,
  createDeepGeneResearchMenu,
  createProjectManagerMenu,
  updateProjectManagerMenuState,
  createMCPServerManagerMenu,
  setMenuDependencies,
  updateRecentProjectsMenu,
  loadRecentProjectsMenu,
};
