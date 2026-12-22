'use strict';

const { BrowserWindow, WebContentsView, ipcMain, Menu, shell, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const dialog = require('electron').dialog;
const {
  createSecureWebPreferences,
  createExternalToolWebPreferences,
  parseExternalToolURL,
  restrictExternalToolContents,
  isWindowAtFile,
} = require('./security-utils');
const workspaceHostManager = require('./workspace-host-manager');
const { bindCircosSource } = require('./circos-ipc');
const circosWindows = new WeakMap();

// External references (set by main module via setWindowMgmtDependencies)
let mainWindow;
let currentActiveWindow;
let toolMenuTemplates;
let interfaceCopy = text => text;

// External function references (set by main module)
let generateWindowId;
let registerGenomeWindow;
let unregisterGenomeWindow;
let cleanupWindowRegistration;
let registerWindowTab;
let createMenu;
let createCircosPlotterMenu;
let createWorkspacePanelMenu;
let createToolWindowMenu;
let createProjectManagerMenu;
let createDeepGeneResearchMenu;

let codeXomicsRPC;
let processFileQueue;

function openDevToolsInDevelopment(browserWindow) {
  if (process.argv.includes('--dev')) {
    browserWindow.webContents.openDevTools({ mode: 'detach' });
  }
}

function setWindowMgmtDependencies(deps) {
  if (deps.mainWindow !== undefined) mainWindow = deps.mainWindow;
  if (deps.i18n?.interfaceCopy) interfaceCopy = deps.i18n.interfaceCopy;
  if (deps.currentActiveWindow !== undefined) currentActiveWindow = deps.currentActiveWindow;
  if (deps.toolMenuTemplates !== undefined) toolMenuTemplates = deps.toolMenuTemplates;
  if (deps.generateWindowId !== undefined) generateWindowId = deps.generateWindowId;
  if (deps.registerGenomeWindow !== undefined) registerGenomeWindow = deps.registerGenomeWindow;
  if (deps.unregisterGenomeWindow !== undefined) unregisterGenomeWindow = deps.unregisterGenomeWindow;
  if (deps.cleanupWindowRegistration !== undefined) cleanupWindowRegistration = deps.cleanupWindowRegistration;
  if (deps.registerWindowTab !== undefined) registerWindowTab = deps.registerWindowTab;
  if (deps.createMenu !== undefined) createMenu = deps.createMenu;
  if (deps.createCircosPlotterMenu !== undefined) createCircosPlotterMenu = deps.createCircosPlotterMenu;
  if (deps.createWorkspacePanelMenu !== undefined) createWorkspacePanelMenu = deps.createWorkspacePanelMenu;
  if (deps.createToolWindowMenu !== undefined) createToolWindowMenu = deps.createToolWindowMenu;
  if (deps.createProjectManagerMenu !== undefined) createProjectManagerMenu = deps.createProjectManagerMenu;
  if (deps.createDeepGeneResearchMenu !== undefined) createDeepGeneResearchMenu = deps.createDeepGeneResearchMenu;
  if (deps.codeXomicsRPC !== undefined) codeXomicsRPC = deps.codeXomicsRPC;
  if (deps.processFileQueue !== undefined) processFileQueue = deps.processFileQueue;
}

// Keep reference pages out of the default session, which replaces the site's
// CSP with the bundled renderer policy and blocks resources such as NCBI's CDN.
const referenceHosts = new Set([
  'pubmed.ncbi.nlm.nih.gov',
  'pmc.ncbi.nlm.nih.gov',
  'doi.org',
  'arxiv.org',
  'www.biorxiv.org',
  'www.worldcat.org',
  // Database links emitted by GeneLinks.enhanceGeneAttributeWithLinks().
  'amigo.geneontology.org',
  'biocyc.org',
  'ecocyc.org',
  'eggnog5.embl.de',
  'enzyme.expasy.org',
  'flybase.org',
  'genome.jgi.doe.gov',
  'go.drugbank.com',
  'hamap.expasy.org',
  'omim.org',
  'orcid.org',
  'pfam.xfam.org',
  'phytozome.jgi.doe.gov',
  'pir.georgetown.edu',
  'prosite.expasy.org',
  'pubchem.ncbi.nlm.nih.gov',
  'reactome.org',
  'rgd.mcw.edu',
  'smart.embl-heidelberg.de',
  'string-db.org',
  'supfam.org',
  'wormbase.org',
  'www.arabidopsis.org',
  'www.bioinf.manchester.ac.uk',
  'www.brenda-enzymes.org',
  'www.ebi.ac.uk',
  'www.ensembl.org',
  'www.genome.jp',
  'www.gramene.org',
  'www.informatics.jax.org',
  'www.jcvi.org',
  'www.maizegdb.org',
  'www.ncbi.nlm.nih.gov',
  'www.orthodb.org',
  'www.pantherdb.org',
  'www.plantgdb.org',
  'www.rcsb.org',
  'www.uniprot.org',
  'www.yeastgenome.org',
  'zfin.org',
]);

function createToolSurface(kind, options, source = getCurrentMainWindow()) {
  if (!source?.__isGenomeViewHandle) return new BrowserWindow(options);
  const view = new WebContentsView({ webPreferences: options.webPreferences });
  const doc = workspaceHostManager.createDocument(source, view, options.title, kind, createMenu);
  if (kind === 'database') {
    view.webContents.once('did-fail-load', (_event, code, message, _url, main) => {
      if (!main || code === -3 || doc.isDestroyed()) return;
      showSettingsWarning(options.title, message);
      doc.destroy();
    });
  }
  return doc;
}

function readerActions() {
  return require('./citation-reader').createReaderActions({
    electron: require('electron'), hosts: workspaceHostManager, openReader: openCitationReader,
    warn: (title, message) => dialog.showMessageBox({ type: 'warning', message: title, detail: message }),
    copy: interfaceCopy,
  });
}

function buildCitationContextMenuTemplate(reader, doc, fallbackSource, params = {}) {
  const page = reader.webContents;
  const template = [];
  const linkTarget = parseExternalToolURL(params.linkURL);
  const pageTarget = parseExternalToolURL(typeof page.getURL === 'function' ? page.getURL() : '');
  const canGoBack = Boolean(page.navigationHistory?.canGoBack?.() ?? page.canGoBack?.());
  const canGoForward = Boolean(page.navigationHistory?.canGoForward?.() ?? page.canGoForward?.());

  if (linkTarget) {
    template.push(
      {
        label: 'Open Link in New Reader Tab',
        click: () => {
          const targetSource = doc && !doc.isDestroyed?.() ? doc : fallbackSource;
          openCitationReader(targetSource, linkTarget, { focus: true });
        },
      },
      {
        label: 'Open Link in Current Tab',
        click: () => {
          if (!page.isDestroyed?.()) {
            page.loadURL(linkTarget.href).catch(error => {
              if (page.isDestroyed?.() || error.code === 'ERR_ABORTED') return;
              console.error('Failed to navigate reference:', error);
              showSettingsWarning('Unable to open reference', error.message);
            });
          }
        },
      },
      {
        label: 'Open Link in External Browser',
        click: () => {
          shell?.openExternal?.(linkTarget.href);
        },
      },
      {
        label: 'Copy Link Address',
        click: () => {
          clipboard?.writeText?.(linkTarget.href);
        },
      },
      { type: 'separator' }
    );
  }

  if (params.isEditable) {
    template.push(
      { label: 'Cut', enabled: Boolean(params.editFlags?.canCut), click: () => page.cut?.() },
      { label: 'Copy', enabled: Boolean(params.editFlags?.canCopy), click: () => page.copy?.() },
      { label: 'Paste', enabled: Boolean(params.editFlags?.canPaste), click: () => page.paste?.() },
      { type: 'separator' },
      {
        label: 'Select All',
        enabled: Boolean(params.editFlags?.canSelectAll),
        click: () => page.selectAll?.(),
      },
      { type: 'separator' }
    );
  } else if (params.selectionText) {
    const selectionText = params.selectionText.trim();
    template.push(
      { label: 'Copy', click: () => page.copy?.() },
      { label: interfaceCopy('Send selection to ChatBox'), click: () => doc.readerAction('ask', { selectionText }) },
      {
        label: interfaceCopy('Search in source genome'),
        enabled: !!selectionText && selectionText.length <= 256 && !doc.source.isDestroyed?.(),
        click: () => doc.readerAction('search', { selectionText }),
      },
      { type: 'separator' }
    );
  }

  template.push(
    {
      label: 'Back',
      enabled: canGoBack,
      click: () => {
        if (page.isDestroyed?.()) return;
        if (page.navigationHistory?.canGoBack?.()) page.navigationHistory.goBack();
        else if (page.canGoBack?.()) page.goBack();
      },
    },
    {
      label: 'Forward',
      enabled: canGoForward,
      click: () => {
        if (page.isDestroyed?.()) return;
        if (page.navigationHistory?.canGoForward?.()) page.navigationHistory.goForward();
        else if (page.canGoForward?.()) page.goForward();
      },
    },
    {
      label: 'Reload',
      click: () => {
        if (!page.isDestroyed?.()) page.reload?.();
      },
    },
    { type: 'separator' },
    {
      label: 'Open Page in External Browser',
      enabled: Boolean(pageTarget),
      click: () => {
        if (pageTarget) shell?.openExternal?.(pageTarget.href);
      },
    },
    {
      label: 'Copy Page URL',
      enabled: Boolean(pageTarget),
      click: () => {
        if (pageTarget) clipboard?.writeText?.(pageTarget.href);
      },
    }
  );

  return template;
}

function configureCitationReaderContents(reader, doc, fallbackSource) {
  reader.webContents.setWindowOpenHandler((details = {}) => {
    const nextTarget = parseExternalToolURL(details.url);
    if (!nextTarget || details.disposition === 'save-to-disk') return { action: 'deny' };
    const targetSource = doc && !doc.isDestroyed?.() ? doc : fallbackSource;
    openCitationReader(targetSource, nextTarget, {
      focus: details.disposition !== 'background-tab',
    });
    return { action: 'deny' };
  });

  reader.webContents.on('context-menu', (_event, params = {}) => {
    if (typeof Menu?.buildFromTemplate !== 'function') return;
    const template = buildCitationContextMenuTemplate(reader, doc, fallbackSource, params);
    if (!template.length) return;
    const popupWindow = doc?.getNativeWindow?.() || fallbackSource?.getNativeWindow?.();
    Menu.buildFromTemplate(template).popup(popupWindow ? { window: popupWindow } : undefined);
  });
}

function openCitationReader(source, target, options = {}) {
  const reader = new WebContentsView({ webPreferences: createExternalToolWebPreferences() });
  restrictExternalToolContents(reader.webContents);
  const close =
    options.focus === false
      ? workspaceHostManager.openCitation(source, reader, target.hostname, createMenu, { focus: false })
      : workspaceHostManager.openCitation(source, reader, target.hostname, createMenu);
  const doc = close?.doc || null;
  if (doc && typeof createWorkspacePanelMenu === 'function') {
    doc.setMenu(createWorkspacePanelMenu(doc, 'citation'));
  }
  if (doc) readerActions().attach(doc);
  configureCitationReaderContents(reader, doc, source);
  reader.webContents.loadURL(target.href).catch(error => {
    if (reader.webContents.isDestroyed() || error.code === 'ERR_ABORTED') return;
    close?.();
    console.error('Failed to open reference:', error);
    showSettingsWarning('Unable to open reference', error.message);
  });
  return close;
}

function handleGenomePopup(handle, { url, frameName }) {
  const kind = /^(protein|gel|markers|enzymes|actions)-/.exec(frameName || '')?.[1];
  if (kind && url === 'about:blank') {
    return {
      action: 'allow',
      createWindow(options) {
        // Electron supplies the same-origin child used by the opener's DOM code.
        const view = new WebContentsView(options);
        const syncZoom = () => {
          if (!view.webContents.isDestroyed() && !handle.webContents.isDestroyed()) {
            view.webContents.setZoomLevel(handle.webContents.getZoomLevel());
          }
        };
        syncZoom();
        view.webContents.once('did-finish-load', syncZoom);
        const doc = workspaceHostManager.createDocument(handle, view, kind, kind, createMenu);
        doc.panelName = frameName;
        if (typeof createWorkspacePanelMenu === 'function') {
          doc.setMenu(createWorkspacePanelMenu(doc, kind));
        }
        const close = () => doc.destroy();
        handle.webContents.once('destroyed', close);
        doc.once('closed', () => handle.webContents.removeListener('destroyed', close));
        doc.focus();
        return view.webContents;
      },
    };
  }
  const target = parseExternalToolURL(url);
  if (!target || !referenceHosts.has(target.hostname)) return { action: 'allow' };

  openCitationReader(handle, target);
  return { action: 'deny' };
}

function createWindow(options = {}) {
  const { workspaceTabGroupId = null, workspaceSourceWindow = null } = options || {};

  // Generate a unique window ID for multi-window support
  const windowId = generateWindowId();

  const sourceHandle =
    workspaceSourceWindow && workspaceSourceWindow.__isGenomeViewHandle
      ? workspaceSourceWindow
      : workspaceSourceWindow?.windowId
        ? workspaceHostManager.getViewHandle(workspaceSourceWindow.windowId)
        : null;

  const newWindow = workspaceHostManager.createGenomeView({
    windowId,
    sourceHandle,
    activate: false,
  });
  newWindow.webContents.setWindowOpenHandler(details => handleGenomePopup(newWindow, details));
  const initialHost = newWindow.getNativeWindow();
  const workspace = workspaceHostManager.getWorkspaceForHost?.(initialHost);
  if (workspace) workspace.restoreMenu = createMenu;

  // Update the module-level mainWindow to point to the newest genome view.
  mainWindow = newWindow;

  // Store windowId on the handle for compatibility with the previous BrowserWindow path.
  newWindow.windowId = windowId;

  // Register in window registry with enhanced error handling
  registerGenomeWindow(windowId, newWindow, { skipResolve: true });
  console.log(`📋 [createMainWindow] Genome view ${windowId} registered in registry`);

  const activateWhenReady = () => {
    // An initial project can open while the first genome is still loading.
    const pendingDocument = initialHost?.__activeDocument;
    if (typeof registerWindowTab === 'function') {
      registerWindowTab(newWindow, {
        groupId: workspaceTabGroupId,
        sourceWindow: workspaceSourceWindow,
        activate: newWindow.getNativeWindow() === initialHost,
      });
    } else {
      newWindow.show();
    }

    if (pendingDocument?.source === newWindow && !pendingDocument.isDestroyed()) pendingDocument.focus();

    // Initialize RPC interface after window is ready
    codeXomicsRPC.setMainWindow(newWindow);
    codeXomicsRPC.initialize();

    // File-open requests use isLoading() to detect when navigation is complete.
    if (newWindow.webContents.isLoading()) {
      newWindow.webContents.once('did-stop-loading', processFileQueue);
    } else {
      processFileQueue();
    }
  };

  if (newWindow.webContents.isLoading()) {
    // Show the initialized UI while remaining assets finish loading.
    newWindow.webContents.once('dom-ready', activateWhenReady);
  } else {
    activateWhenReady();
  }

  // webContents focus covers clicking inside the active genome view.
  newWindow.webContents.on('focus', () => {
    if (newWindow.isFocused() && currentActiveWindow !== newWindow) {
      currentActiveWindow = newWindow;
      createMenu();
      console.log(`Switched to main genome view menu (windowId: ${windowId})`);
    }
  });

  // Handle window closed
  newWindow.on('closed', () => {
    console.log(`📋 [createMainWindow] Genome view ${windowId} closed`);
    unregisterGenomeWindow(windowId);
    // Only clear the module-level mainWindow pointer if it still refers to this
    // closing view.  When multiple views are open, mainWindow may already point
    // to a different surviving view.
    if (mainWindow === newWindow) {
      mainWindow = null;
    }
    if (currentActiveWindow === newWindow) {
      currentActiveWindow = null;
    }
  });

  newWindow.webContents.on('render-process-gone', (event, details) => {
    console.error(
      `📋 [createMainWindow] Genome view ${windowId} render process gone: ${details.reason} (exitCode ${details.exitCode})`
    );
    cleanupWindowRegistration(windowId);
  });

  return newWindow;
}

// Helper function to get the current active main window

function getCurrentMainWindow() {
  const host = BrowserWindow.getFocusedWindow?.();
  const active = workspaceHostManager.getWorkspaceForHost?.(host);
  if (active?.activeViewId) return workspaceHostManager.getViewHandle(active.activeViewId);
  // First try to use the tracked current active window if it's genuinely a main window
  if (
    currentActiveWindow &&
    !currentActiveWindow.isDestroyed() &&
    currentActiveWindow.windowId // Only the true main window gets a windowId assigned
  ) {
    return currentActiveWindow;
  }

  // Fall back to the original mainWindow
  if (mainWindow && !mainWindow.isDestroyed()) {
    return mainWindow;
  }

  // Last resort: find any main window using the windowId marker
  const mainWindows = workspaceHostManager.getAllViewHandles().filter(win => !win.isDestroyed() && win.windowId);

  return mainWindows.length > 0 ? mainWindows[0] : null;
}

// Helper functions for surfacing settings-related notifications to the renderer.
// Mirrors the equivalent helpers in ipc-handlers.js; defined here because the
// settings flows in this module call them directly.
function showSettingsWarning(title, message) {
  const win = getCurrentMainWindow();
  if (win && win.webContents) {
    win.webContents.send('show-notification', {
      type: 'warning',
      title,
      message,
      duration: 5000,
    });
  }
}

function showSettingsError(title, message) {
  const win = getCurrentMainWindow();
  if (win && win.webContents) {
    win.webContents.send('show-notification', {
      type: 'error',
      title,
      message,
      duration: 8000,
    });
  }
}

function reportExternalToolLoadError(tool, detail, modal = false) {
  const title = interfaceCopy('Could not open {{tool}}').replace('{{tool}}', () => tool);
  const hint = interfaceCopy('Check the configured URL in Settings → External Tools and try again.');
  const message = detail ? `${hint}\n\n${detail}` : hint;
  if (modal) dialog.showErrorBox(title, message);
  else showSettingsError(title, message);
}

// Helper function to safely send message to current main window

function sendToCurrentMainWindow(channel, ...args) {
  const currentWindow = getCurrentMainWindow();
  if (currentWindow && !currentWindow.isDestroyed()) {
    currentWindow.webContents.send(channel, ...args);
  } else {
    console.warn(`Cannot send message '${channel}': No active main window found`);
  }
}

// Helper function to generate custom external tools menu items

function getCustomExternalToolsMenuItems() {
  const customTools = global.customExternalTools || [];
  const menuItems = [];

  // Filter custom tools only
  const customOnlyTools = customTools.filter(tool => tool.type === 'custom');

  if (customOnlyTools.length > 0) {
    // Add separator before custom tools if there are any
    menuItems.push({ type: 'separator' });

    // Add each custom tool as a menu item
    customOnlyTools.forEach(tool => {
      // Create a copy of the tool data to avoid closure issues
      const toolData = {
        type: tool.type,
        id: tool.id,
        name: tool.name,
        url: tool.url,
      };

      menuItems.push({
        label: tool.name,
        click: () => {
          createCustomExternalToolWindow(toolData);
        },
      });
    });
  }

  return menuItems;
}

// Create menu

function createCircosWindow() {
  setCircosWindowVisibility(getCurrentMainWindow(), 'open').catch(error => {
    console.error('Failed to open Circular Genome Plotter:', error);
  });
}

async function setCircosWindowVisibility(source, action) {
  if (!['open', 'close', 'toggle'].includes(action)) throw new Error('Expected open, close, or toggle.');
  if (!source || source.isDestroyed() || source.webContents.isDestroyed()) {
    throw new Error('The source genome window is unavailable.');
  }

  const contents = source.webContents;
  let plotter = circosWindows.get(contents);
  while (plotter?.closing) {
    await plotter.closing;
    plotter = circosWindows.get(contents);
  }

  const open = action === 'open' || (action === 'toggle' && !plotter);
  if (!open) {
    if (plotter) {
      plotter.closing = new Promise(resolve => plotter.window.once('closed', resolve));
      plotter.window.close();
      await plotter.closing;
    }
    return { success: true, new_state: 'closed' };
  }

  if (contents.isDestroyed()) throw new Error('The source genome window is unavailable.');
  plotter ??= createCircosPlotter(source);
  await plotter.ready;
  if (plotter.window.isDestroyed() || plotter.closing) throw new Error('The circular genome plot window was closed while opening.');
  if (plotter.window.isMinimized()) plotter.window.restore();
  plotter.window.show();
  plotter.window.focus();
  return { success: true, new_state: 'open' };
}

// The gateway already chose the genome renderer. Only its own bound child may be addressed.
async function accessCircosSettings(source, action, parameters = {}, deadline) {
  const now = Date.now();
  deadline = Number.isFinite(deadline) ? Math.min(deadline, now + 25000) : now + 25000;
  if (deadline <= now) throw new Error('Circular genome plot settings timed out.');
  if (!['get', 'set'].includes(action)) throw new Error('Expected get or set.');
  if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) {
    throw new Error('Expected a plot settings object.');
  }
  const contents = source.webContents;
  let plotter = circosWindows.get(contents);
  if (!plotter || plotter.closing) {
    if (action === 'get') return { success: true, state: 'closed' };
    await setCircosWindowVisibility(source, 'open');
    plotter = circosWindows.get(contents);
  }
  if (!plotter) throw new Error('The circular genome plot window was closed.');
  await plotter.ready;
  if (plotter.closing || !isWindowAtFile(plotter.window, 'circos-plotter.html')) {
    throw new Error('The circular genome plot window is no longer available.');
  }
  // Parse as data, including literal object keys such as "__proto__".
  const request = JSON.stringify({ action, parameters, deadline });
  return plotter.window.webContents.executeJavaScript(
    `window.circosPlotter.settings.execute(JSON.parse(${JSON.stringify(request)}))`
  );
}

function createCircosPlotter(source) {
  const circosWindow = createToolSurface('circos', {
    ...(process.platform === 'darwin' ? {} : workspaceHostManager.getGenomeWindowTitleBarOptions()),
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 700,
    webPreferences: createSecureWebPreferences(),
    title: 'Circular Genome Plotter - CodeXomics',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    show: false,
  }, source);
  const contents = source.webContents;
  const closeWithSource = () => circosWindow.destroy();
  bindCircosSource(circosWindow, source);
  contents.once('destroyed', closeWithSource);

  if (circosWindow.kind) {
    circosWindow.setMenu(createCircosPlotterMenu(circosWindow));
  } else {
    circosWindow.on('focus', () => {
      if (currentActiveWindow !== circosWindow) {
        currentActiveWindow = circosWindow;
        createCircosPlotterMenu(circosWindow);
        if (process.platform !== 'darwin') circosWindow.setMenuBarVisibility(false);
      }
    });
  }
  circosWindow.once('closed', () => {
    contents.removeListener('destroyed', closeWithSource);
    circosWindows.delete(contents);
    if (currentActiveWindow === circosWindow) {
      currentActiveWindow = null;
      if (mainWindow && !mainWindow.isDestroyed()) createMenu();
    }
  });

  const ready = circosWindow.loadFile(path.join(__dirname, '..', 'circos-plotter.html')).catch(error => {
    if (!circosWindow.isDestroyed()) circosWindow.destroy();
    throw error;
  });
  const plotter = { window: circosWindow, ready, closing: null };
  circosWindows.set(contents, plotter);
  openDevToolsInDevelopment(circosWindow);
  return plotter;
}

// ========== BIOLOGICAL DATABASES TOOLS ==========

// Create KEGG Pathway Analysis Window

function createKEGGWindow() {
  try {
    const keggWindow = createToolSurface('database', {
      width: 1600,
      height: 1000,
      minWidth: 1200,
      minHeight: 800,
      webPreferences: createSecureWebPreferences(),
      title: 'KEGG Pathway Analysis - CodeXomics',
      icon: path.join(__dirname, '../assets/icon.png'),
      show: false,
    });

    keggWindow.loadFile(path.join(__dirname, '..', 'bioinformatics-tools/kegg-analyzer.html'));

    keggWindow.once('ready-to-show', () => {
      keggWindow.show();
      // Set up a standalone menu for the KEGG tool window
      createToolWindowMenu(keggWindow, 'KEGG Pathway Analysis');
    });

    openDevToolsInDevelopment(keggWindow);

    keggWindow.on('closed', () => {
      console.log('KEGG Pathway Analysis window closed');
    });
  } catch (error) {
    console.error('Failed to open KEGG Pathway Analysis:', error);
  }
}

// Create Gene Ontology (GO) Analysis Window

function createGOWindow() {
  try {
    const goWindow = createToolSurface('database', {
      width: 1400,
      height: 900,
      minWidth: 1000,
      minHeight: 700,
      webPreferences: createSecureWebPreferences(),
      title: 'Gene Ontology (GO) Analyzer - CodeXomics',
      icon: path.join(__dirname, '../assets/icon.png'),
      show: false,
    });

    goWindow.loadFile(path.join(__dirname, '..', 'bioinformatics-tools/go-analyzer.html'));

    goWindow.once('ready-to-show', () => {
      goWindow.show();
      // Set up a standalone menu for the GO tool window
      createToolWindowMenu(goWindow, 'Gene Ontology Analyzer');
    });

    openDevToolsInDevelopment(goWindow);

    goWindow.on('closed', () => {
      console.log('GO Analyzer window closed');
    });
  } catch (error) {
    console.error('Failed to open GO Analyzer:', error);
  }
}

// Create UniProt Database Search Window

function createUniProtWindow() {
  try {
    const uniprotWindow = createToolSurface('database', {
      width: 1400,
      height: 900,
      minWidth: 1000,
      minHeight: 700,
      webPreferences: createSecureWebPreferences(),
      title: 'Search UniProt Database - CodeXomics',
      icon: path.join(__dirname, '../assets/icon.png'),
      show: false,
    });

    uniprotWindow.loadFile(path.join(__dirname, '..', 'bioinformatics-tools/uniprot-search.html'));

    uniprotWindow.once('ready-to-show', () => {
      uniprotWindow.show();
      // Set up a standalone menu for the UniProt tool window
      createToolWindowMenu(uniprotWindow, 'Search UniProt Database');
    });

    openDevToolsInDevelopment(uniprotWindow);

    uniprotWindow.on('closed', () => {
      console.log('UniProt Search window closed');
    });
  } catch (error) {
    console.error('Failed to open UniProt Search:', error);
  }
}

// Create InterPro Domain Analysis Window

function createInterProWindow() {
  try {
    const interproWindow = createToolSurface('database', {
      width: 1400,
      height: 900,
      minWidth: 1000,
      minHeight: 700,
      webPreferences: createSecureWebPreferences(),
      title: 'InterPro Domain Analysis - CodeXomics',
      icon: path.join(__dirname, '../assets/icon.png'),
      show: false,
    });

    interproWindow.loadFile(path.join(__dirname, '..', 'bioinformatics-tools/interpro-analyzer.html'));

    interproWindow.once('ready-to-show', () => {
      interproWindow.show();
      // Set up a standalone menu for the InterPro tool window
      createToolWindowMenu(interproWindow, 'InterPro Domain Analysis');
    });

    openDevToolsInDevelopment(interproWindow);

    interproWindow.on('closed', () => {
      console.log('InterPro Analyzer window closed');
    });
  } catch (error) {
    console.error('Failed to open InterPro Analyzer:', error);
  }
}

// Create NCBI Database Browser Window

function createNCBIWindow() {
  try {
    const ncbiWindow = createToolSurface('database', {
      width: 1400,
      height: 900,
      minWidth: 1000,
      minHeight: 700,
      webPreferences: createSecureWebPreferences(),
      title: 'Search NCBI Database - CodeXomics',
      icon: path.join(__dirname, '../assets/icon.png'),
      show: false,
    });

    ncbiWindow.loadFile(path.join(__dirname, '..', 'bioinformatics-tools/ncbi-browser.html'));

    ncbiWindow.once('ready-to-show', () => {
      ncbiWindow.show();
      // Set up a standalone menu for the NCBI tool window
      createToolWindowMenu(ncbiWindow, 'Search NCBI Database');
    });

    openDevToolsInDevelopment(ncbiWindow);

    ncbiWindow.on('closed', () => {
      console.log('NCBI Browser window closed');
    });
  } catch (error) {
    console.error('Failed to open NCBI Browser:', error);
  }
}

// ========== ANALYSIS TOOLS ==========

// Create STRING Protein Networks Window

function createSTRINGWindow() {
  try {
    const stringWindow = createToolSurface('database', {
      width: 1600,
      height: 1000,
      minWidth: 1200,
      minHeight: 800,
      webPreferences: createSecureWebPreferences(),
      title: 'STRING Protein Networks - CodeXomics',
      icon: path.join(__dirname, '../assets/icon.png'),
      show: false,
    });

    stringWindow.loadFile(path.join(__dirname, '..', 'bioinformatics-tools/string-networks.html'));

    stringWindow.once('ready-to-show', () => {
      stringWindow.show();
      // Set up a standalone menu for the STRING tool window
      createToolWindowMenu(stringWindow, 'STRING Protein Networks');
    });

    openDevToolsInDevelopment(stringWindow);

    stringWindow.on('closed', () => {
      console.log('STRING Networks window closed');
    });
  } catch (error) {
    console.error('Failed to open STRING Networks:', error);
  }
}

// Create DAVID Functional Analysis Window

function createDAVIDWindow() {
  try {
    const davidWindow = createToolSurface('database', {
      width: 1400,
      height: 900,
      minWidth: 1000,
      minHeight: 700,
      webPreferences: createSecureWebPreferences(),
      title: 'DAVID Functional Analysis - CodeXomics',
      icon: path.join(__dirname, '../assets/icon.png'),
      show: false,
    });

    davidWindow.loadFile(path.join(__dirname, '..', 'bioinformatics-tools/david-analyzer.html'));

    davidWindow.once('ready-to-show', () => {
      davidWindow.show();
      // Set up a standalone menu for the DAVID tool window
      createToolWindowMenu(davidWindow, 'DAVID Functional Analysis');
    });

    openDevToolsInDevelopment(davidWindow);

    davidWindow.on('closed', () => {
      console.log('DAVID Analyzer window closed');
    });
  } catch (error) {
    console.error('Failed to open DAVID Analyzer:', error);
  }
}

// Create Reactome Pathway Browser Window

function createReactomeWindow() {
  try {
    const reactomeWindow = createToolSurface('database', {
      width: 1600,
      height: 1000,
      minWidth: 1200,
      minHeight: 800,
      webPreferences: createSecureWebPreferences(),
      title: 'Reactome Pathway Browser - CodeXomics',
      icon: path.join(__dirname, '../assets/icon.png'),
      show: false,
    });

    reactomeWindow.loadFile(path.join(__dirname, '..', 'bioinformatics-tools/reactome-browser.html'));

    reactomeWindow.once('ready-to-show', () => {
      reactomeWindow.show();
      // Set up a standalone menu for the Reactome tool window
      createToolWindowMenu(reactomeWindow, 'Reactome Pathway Browser');
    });

    openDevToolsInDevelopment(reactomeWindow);

    reactomeWindow.on('closed', () => {
      console.log('Reactome Browser window closed');
    });
  } catch (error) {
    console.error('Failed to open Reactome Browser:', error);
  }
}

// Create PDB Structure Viewer Window

function createPDBWindow() {
  try {
    const pdbWindow = createToolSurface('database', {
      width: 1600,
      height: 1000,
      minWidth: 1200,
      minHeight: 800,
      webPreferences: createSecureWebPreferences(),
      title: 'PDB Structure Viewer - CodeXomics',
      icon: path.join(__dirname, '../assets/icon.png'),
      show: false,
    });

    pdbWindow.loadFile(path.join(__dirname, '..', 'bioinformatics-tools/pdb-viewer.html'));

    pdbWindow.once('ready-to-show', () => {
      pdbWindow.show();
      // Set up a standalone menu for the PDB tool window
      createToolWindowMenu(pdbWindow, 'PDB Structure Viewer');
    });

    openDevToolsInDevelopment(pdbWindow);

    pdbWindow.on('closed', () => {
      console.log('PDB Structure Viewer window closed');
    });
  } catch (error) {
    console.error('Failed to open PDB Structure Viewer:', error);
  }
}

// Create Gene Annotation Refine Window

function createGeneAnnotationRefineWindow() {
  try {
    const geneAnnotationRefineWindow = createToolSurface('database', {
      width: 1600,
      height: 1000,
      minWidth: 1200,
      minHeight: 800,
      webPreferences: createSecureWebPreferences(),
      title: 'Gene Annotation Refine - CodeXomics',
      icon: path.join(__dirname, '../assets/icon.png'),
      show: false,
    });

    geneAnnotationRefineWindow.loadFile(path.join(__dirname, '..', 'bioinformatics-tools/gene-annotation-refine.html'));

    geneAnnotationRefineWindow.once('ready-to-show', () => {
      geneAnnotationRefineWindow.show();
      // Set specialized menu for Gene Annotation Refine tool window
      createToolWindowMenu(geneAnnotationRefineWindow, 'Gene Annotation Refine');
    });

    openDevToolsInDevelopment(geneAnnotationRefineWindow);

    geneAnnotationRefineWindow.on('closed', () => {
      console.log('Gene Annotation Refine window closed');
    });
  } catch (error) {
    console.error('Failed to open Gene Annotation Refine:', error);
  }
}

// Create BLAST+ Downloader Window

function createBlastDownloaderWindow() {
  try {
    const blastDownloaderWindow = new BrowserWindow({
      width: 1200,
      height: 800,
      minWidth: 1000,
      minHeight: 600,
      webPreferences: createSecureWebPreferences(),
      title: 'BLAST+ Tools Downloader - CodeXomics',
      icon: path.join(__dirname, '../assets/icon.png'),
      show: false,
      resizable: true,
      minimizable: true,
      maximizable: true,
    });

    blastDownloaderWindow.loadFile(path.join(__dirname, '..', 'blast-downloader.html'));

    blastDownloaderWindow.once('ready-to-show', () => {
      blastDownloaderWindow.show();
      // Set specialized menu for BLAST downloader window
      createToolWindowMenu(blastDownloaderWindow, 'BLAST+ Downloader');
    });

    blastDownloaderWindow.on('closed', () => {
      // Clean up the menu template
      toolMenuTemplates.delete(blastDownloaderWindow.id);

      // If closing the currently active window, restore the main window menu
      if (currentActiveWindow === blastDownloaderWindow) {
        currentActiveWindow = null;
        createMenu(); // call createMenu() directly to restore the main window menu
      }
      console.log('BLAST+ Downloader window closed');
    });

    console.log('BLAST+ Downloader window created');
    return blastDownloaderWindow;
  } catch (error) {
    console.error('Failed to open BLAST+ Downloader:', error);
  }
}

// Create BLAST Configuration Window

function createBlastConfigWindow() {
  try {
    const blastConfigWindow = new BrowserWindow({
      width: 1000,
      height: 750,
      minWidth: 900,
      minHeight: 650,
      webPreferences: createSecureWebPreferences(),
      title: 'Configure BLAST Tools - CodeXomics',
      icon: path.join(__dirname, '../assets/icon.png'),
      show: false,
      resizable: true,
      minimizable: true,
      maximizable: false,
    });

    blastConfigWindow.loadFile(path.join(__dirname, '..', 'blast-config.html'));

    blastConfigWindow.once('ready-to-show', () => {
      blastConfigWindow.show();
      // Set specialized menu for BLAST config window
      createToolWindowMenu(blastConfigWindow, 'BLAST Configuration');
    });

    blastConfigWindow.on('closed', () => {
      // Clean up menu template
      toolMenuTemplates.delete(blastConfigWindow.id);

      // If this was the active window, restore main window menu
      if (currentActiveWindow === blastConfigWindow) {
        currentActiveWindow = null;
        createMenu();
      }
      console.log('BLAST Configuration window closed');
    });

    console.log('BLAST Configuration window created');
    return blastConfigWindow;
  } catch (error) {
    console.error('Failed to open BLAST Configuration:', error);
  }
}

// Create specialized menu for Deep Gene Research window

async function loadExternalToolPage(toolWindow, value) {
  try {
    const url = parseExternalToolURL(value);
    if (!url) throw new Error('External tool URL must use HTTP or HTTPS without embedded credentials');
    restrictExternalToolContents(toolWindow.webContents);
    await toolWindow.loadURL(url.href);
  } catch (error) {
    if (!toolWindow.isDestroyed()) toolWindow.destroy();
    throw error;
  }
}

async function createProGenFixerWindow() {
  try {
    console.log('🚀 Starting ProGenFixer window creation...');
    let progenFixerUrl = 'https://progenfixer.biodesign.ac.cn'; // Default fallback

    try {
      // Get the URL from General Settings
      const mainWindow = getCurrentMainWindow();
      if (mainWindow && mainWindow.webContents) {
        console.log('📋 Getting settings from main window...');
        const settings = await mainWindow.webContents.executeJavaScript(`
          if (window.genomeBrowser && window.genomeBrowser.generalSettingsManager) {
            window.genomeBrowser.generalSettingsManager.getSettings();
          } else {
            Promise.resolve({});
          }
        `);

        console.log('📋 Settings retrieved:', settings);

        if (settings && settings.progenFixerUrl) {
          progenFixerUrl = settings.progenFixerUrl;
          console.log('✅ Using ProGenFixer URL from settings:', progenFixerUrl);
        } else {
          console.log('⚠️ No ProGenFixer URL found in settings, using default:', progenFixerUrl);
          showSettingsWarning(
            'ProGenFixer URL not configured',
            'Using default URL (https://progenfixer.biodesign.ac.cn). You can configure the URL in General Settings → Features → External Tools.'
          );
        }
      } else {
        console.log('⚠️ Main window not available, using default URL:', progenFixerUrl);
        showSettingsWarning(
          'Main window not available',
          'Using default URL (https://progenfixer.biodesign.ac.cn). Please ensure the main window is open.'
        );
      }
    } catch (error) {
      console.warn('❌ Failed to get ProGenFixer URL from settings, using default:', error.message);
      showSettingsError(
        'Failed to load ProGenFixer settings',
        `Using default URL (https://progenfixer.biodesign.ac.cn) due to error: ${error.message}. Please check your settings configuration.`
      );
    }

    console.log('🔧 Creating ProGenFixer window with URL:', progenFixerUrl);

    const progenFixerWindow = new BrowserWindow({
      width: 1400,
      height: 900,
      minWidth: 1000,
      minHeight: 700,
      webPreferences: createExternalToolWebPreferences(),
      title: 'ProGenFixer - CodeXomics',
      icon: path.join(__dirname, '../assets/icon.png'),
      show: false,
      resizable: true,
      minimizable: true,
      maximizable: true,
      closable: true,
    });

    console.log('✅ ProGenFixer BrowserWindow created successfully');

    // Load the ProGenFixer URL
    console.log('🌐 Loading ProGenFixer URL...');
    await loadExternalToolPage(progenFixerWindow, progenFixerUrl);
    console.log('✅ ProGenFixer URL loaded successfully');

    // Show the window when ready
    progenFixerWindow.once('ready-to-show', () => {
      console.log('🎉 ProGenFixer window ready to show');
      progenFixerWindow.show();
      progenFixerWindow.focus();
      console.log('✅ ProGenFixer window opened successfully');
    });

    // Also try to show immediately after load
    console.log('🚀 Attempting immediate show...');
    progenFixerWindow.show();
    progenFixerWindow.focus();

    // Fallback: Show window after a timeout if ready-to-show doesn't fire
    setTimeout(() => {
      if (!progenFixerWindow.isDestroyed() && !progenFixerWindow.isVisible()) {
        console.log('⚠️ ProGenFixer window ready-to-show timeout, forcing show');
        progenFixerWindow.show();
        progenFixerWindow.focus();
      }
    }, 3000);

    // Handle window closed
    progenFixerWindow.on('closed', () => {
      console.log('🔒 ProGenFixer window closed');
    });

    progenFixerWindow.webContents.on('did-fail-load', (_event, errorCode, description, _url, isMainFrame) => {
      if (isMainFrame && errorCode !== -3) reportExternalToolLoadError('ProGenFixer', description);
    });

    // Add additional event listeners for debugging
    progenFixerWindow.webContents.on('did-start-loading', () => {
      console.log('🔄 ProGenFixer window started loading...');
    });

    progenFixerWindow.webContents.on('did-finish-load', () => {
      console.log('✅ ProGenFixer window finished loading');
    });

    progenFixerWindow.webContents.on('dom-ready', () => {
      console.log('📄 ProGenFixer window DOM ready');
    });

    console.log('🎯 ProGenFixer window creation process completed');
  } catch (error) {
    console.error('❌ Error creating ProGenFixer window:', error);
    console.error('❌ Error stack:', error.stack);

    reportExternalToolLoadError('ProGenFixer', error.message, true);
  }
}

async function createDeepGeneResearchWindow(params = {}) {
  try {
    console.log('🚀 Starting Deep Gene Research window creation...');
    // Get the URL from General Settings
    let deepGeneResearchUrl = 'http://43.196.74.134:3000'; // Default fallback

    try {
      // Get the main window to access GeneralSettingsManager directly
      const mainWindow = getCurrentMainWindow();
      if (mainWindow && mainWindow.webContents) {
        console.log('📋 Getting settings from main window...');
        const settings = await mainWindow.webContents.executeJavaScript(`
          if (window.genomeBrowser && window.genomeBrowser.generalSettingsManager) {
            window.genomeBrowser.generalSettingsManager.getSettings();
          } else {
            Promise.resolve({});
          }
        `);

        console.log('📋 Settings retrieved:', settings);

        if (settings && settings.deepGeneResearchUrl) {
          deepGeneResearchUrl = settings.deepGeneResearchUrl;
          console.log('✅ Using Deep Gene Research URL from settings:', deepGeneResearchUrl);
        } else {
          console.log('⚠️ No Deep Gene Research URL found in settings, using default:', deepGeneResearchUrl);
          // Show notification to user about using default URL
          showSettingsWarning(
            'Deep Gene Research URL not configured',
            'Using default URL (http://43.196.74.134:3000). You can configure the URL in General Settings → Features → External Tools.'
          );
        }
      } else {
        console.log('⚠️ Main window not available, using default URL:', deepGeneResearchUrl);
        showSettingsWarning(
          'Main window not available',
          'Using default URL (http://43.196.74.134:3000). Please ensure the main window is open.'
        );
      }
    } catch (error) {
      console.warn('❌ Failed to get Deep Gene Research URL from settings, using default:', error.message);
      // Show error notification to user
      showSettingsError(
        'Failed to load Deep Gene Research settings',
        `Using default URL (http://43.196.74.134:3000) due to error: ${error.message}. Please check your settings configuration.`
      );
    }

    // Add parameters to URL if provided
    if (params.gene || params.organism) {
      const urlParams = new URLSearchParams();
      if (params.gene) {
        urlParams.append('gene', params.gene);
      }
      if (params.organism) {
        urlParams.append('organism', params.organism);
      }
      deepGeneResearchUrl += '?' + urlParams.toString();
    }

    console.log('🔧 Creating Deep Gene Research window with URL:', deepGeneResearchUrl);

    const deepGeneResearchWindow = createToolSurface('research', {
      width: 1600,
      height: 1000,
      minWidth: 1200,
      minHeight: 800,
      webPreferences: createExternalToolWebPreferences(),
      title: 'Deep Gene Research - CodeXomics',
      icon: path.join(__dirname, '../assets/icon.png'),
      show: false,
      resizable: true,
      minimizable: true,
      maximizable: true,
      autoHideMenuBar: false,
    });

    console.log('✅ Deep Gene Research BrowserWindow created successfully');

    // Load the Deep Gene Research URL
    console.log('🌐 Loading Deep Gene Research URL...');
    await loadExternalToolPage(deepGeneResearchWindow, deepGeneResearchUrl);
    console.log('✅ Deep Gene Research URL loaded successfully');

    createDeepGeneResearchMenu(deepGeneResearchWindow);
    deepGeneResearchWindow.show();
    deepGeneResearchWindow.focus();

    // Handle window closed
    deepGeneResearchWindow.on('closed', () => {
      // Clean up menu template
      toolMenuTemplates.delete(deepGeneResearchWindow.id);

      // If this was the current active window, restore main window menu
      if (currentActiveWindow === deepGeneResearchWindow) {
        currentActiveWindow = null;
        createMenu(); // Restore main window menu
      }
      console.log('Deep Gene Research window closed');
    });

    deepGeneResearchWindow.webContents.on('did-fail-load', (_event, errorCode, description, _url, isMainFrame) => {
      if (isMainFrame && errorCode !== -3) reportExternalToolLoadError('Deep Gene Research', description);
    });

    // Add additional event listeners for debugging
    deepGeneResearchWindow.webContents.on('did-start-loading', () => {
      console.log('🔄 Deep Gene Research window started loading...');
    });

    deepGeneResearchWindow.webContents.on('did-finish-load', () => {
      console.log('✅ Deep Gene Research window finished loading');
    });

    deepGeneResearchWindow.webContents.on('dom-ready', () => {
      console.log('📄 Deep Gene Research window DOM ready');
    });

    // Track window visibility and focus
    deepGeneResearchWindow.on('show', () => {
      console.log('👁️ Deep Gene Research window shown');
    });

    deepGeneResearchWindow.on('hide', () => {
      console.log('🙈 Deep Gene Research window hidden');
    });

    deepGeneResearchWindow.on('focus', () => {
      console.log('🎯 Deep Gene Research window focused');
    });

    deepGeneResearchWindow.on('blur', () => {
      console.log('😴 Deep Gene Research window blurred');
    });

    // Check window state after creation
    setTimeout(() => {
      console.log('🔍 Deep Gene Research window state check:');
      console.log(`  - Destroyed: ${deepGeneResearchWindow.isDestroyed()}`);
      console.log(`  - Visible: ${deepGeneResearchWindow.isVisible()}`);
      console.log(`  - Focused: ${deepGeneResearchWindow.isFocused()}`);
      console.log(`  - Minimized: ${deepGeneResearchWindow.isMinimized()}`);
    }, 4000);

    console.log('🎯 Deep Gene Research window creation process completed');
  } catch (error) {
    console.error('Error creating Deep Gene Research window:', error);

    reportExternalToolLoadError('Deep Gene Research', error.message, true);
  }
}

// Create CHOPCHOP CRISPR Toolbox window

async function createChopchopWindow() {
  try {
    console.log('🚀 Starting CHOPCHOP window creation...');
    let chopchopUrl = 'https://chopchop.cbu.uib.no/'; // Default fallback

    try {
      // Get the main window to access GeneralSettingsManager directly
      const mainWindow = getCurrentMainWindow();
      if (mainWindow && mainWindow.webContents) {
        console.log('📋 Getting settings from main window...');
        const settings = await mainWindow.webContents.executeJavaScript(`
          if (window.genomeBrowser && window.genomeBrowser.generalSettingsManager) {
            window.genomeBrowser.generalSettingsManager.getSettings();
          } else {
            Promise.resolve({});
          }
        `);

        console.log('📋 Settings retrieved:', settings);

        if (settings && settings.chopchopUrl) {
          chopchopUrl = settings.chopchopUrl;
          console.log('✅ Using CHOPCHOP URL from settings:', chopchopUrl);
        } else {
          console.log('⚠️ No CHOPCHOP URL found in settings, using default:', chopchopUrl);
          showSettingsWarning(
            'CHOPCHOP URL not configured',
            'Using default URL (https://chopchop.cbu.uib.no/). You can configure the URL in General Settings → Features → External Tools.'
          );
        }
      } else {
        console.log('⚠️ Main window not available, using default URL:', chopchopUrl);
        showSettingsWarning(
          'Main window not available',
          'Using default URL (https://chopchop.cbu.uib.no/). Please ensure the main window is open.'
        );
      }
    } catch (error) {
      console.warn('❌ Failed to get CHOPCHOP URL from settings, using default:', error.message);
      showSettingsError(
        'Failed to load CHOPCHOP settings',
        `Using default URL (https://chopchop.cbu.uib.no/) due to error: ${error.message}. Please check your settings configuration.`
      );
    }

    console.log('🔧 Creating CHOPCHOP window with URL:', chopchopUrl);

    const chopchopWindow = new BrowserWindow({
      width: 1400,
      height: 900,
      minWidth: 1000,
      minHeight: 700,
      webPreferences: createExternalToolWebPreferences(),
      title: 'CHOPCHOP CRISPR Toolbox - CodeXomics',
      icon: path.join(__dirname, '../assets/icon.png'),
      show: false,
      resizable: true,
      minimizable: true,
      maximizable: true,
      closable: true,
    });

    console.log('✅ CHOPCHOP BrowserWindow created successfully');

    // Load the CHOPCHOP URL
    console.log('🌐 Loading CHOPCHOP URL...');
    await loadExternalToolPage(chopchopWindow, chopchopUrl);
    console.log('✅ CHOPCHOP URL loaded successfully');

    // Show the window when ready
    chopchopWindow.once('ready-to-show', () => {
      console.log('🎉 CHOPCHOP window ready to show');
      chopchopWindow.show();
      chopchopWindow.focus();
      console.log('✅ CHOPCHOP window opened successfully');
    });

    // Also try to show immediately after load
    console.log('🚀 Attempting immediate show...');
    chopchopWindow.show();
    chopchopWindow.focus();

    // Fallback: Show window after a timeout if ready-to-show doesn't fire
    setTimeout(() => {
      if (!chopchopWindow.isDestroyed() && !chopchopWindow.isVisible()) {
        console.log('⚠️ CHOPCHOP window ready-to-show timeout, forcing show');
        chopchopWindow.show();
        chopchopWindow.focus();
      }
    }, 3000);

    // Handle window closed
    chopchopWindow.on('closed', () => {
      console.log('🔒 CHOPCHOP window closed');
    });

    chopchopWindow.webContents.on('did-fail-load', (_event, errorCode, description, _url, isMainFrame) => {
      if (isMainFrame && errorCode !== -3) reportExternalToolLoadError('CHOPCHOP CRISPR Toolbox', description);
    });

    // Add additional event listeners for debugging
    chopchopWindow.webContents.on('did-start-loading', () => {
      console.log('🔄 CHOPCHOP window started loading...');
    });

    chopchopWindow.webContents.on('did-finish-load', () => {
      console.log('✅ CHOPCHOP window finished loading');
    });

    chopchopWindow.webContents.on('dom-ready', () => {
      console.log('📄 CHOPCHOP window DOM ready');
    });

    // Track window visibility and focus
    chopchopWindow.on('show', () => {
      console.log('👁️ CHOPCHOP window shown');
    });

    chopchopWindow.on('hide', () => {
      console.log('🙈 CHOPCHOP window hidden');
    });

    chopchopWindow.on('focus', () => {
      console.log('🎯 CHOPCHOP window focused');
    });

    chopchopWindow.on('blur', () => {
      console.log('😴 CHOPCHOP window blurred');
    });

    // Check window state after creation
    setTimeout(() => {
      console.log('🔍 CHOPCHOP window state check:');
      console.log(`  - Destroyed: ${chopchopWindow.isDestroyed()}`);
      console.log(`  - Visible: ${chopchopWindow.isVisible()}`);
      console.log(`  - Focused: ${chopchopWindow.isFocused()}`);
      console.log(`  - Minimized: ${chopchopWindow.isMinimized()}`);
      console.log(`  - Maximized: ${chopchopWindow.isMaximized()}`);
    }, 1000);

    console.log('🎯 CHOPCHOP window creation process completed');
  } catch (error) {
    console.error('❌ Error creating CHOPCHOP window:', error);
    console.error('❌ Error stack:', error.stack);
    reportExternalToolLoadError('CHOPCHOP CRISPR Toolbox', error.message);
  }
}

// Create custom external tool window

async function createCustomExternalToolWindow(toolData) {
  try {
    console.log('🔧 [CustomTool] Creating custom external tool window:', toolData.name);

    // Validate tool data
    if (!toolData || !toolData.name || !toolData.url) {
      console.error('❌ [CustomTool] Invalid tool data:', toolData);
      showSettingsError('Invalid Tool Configuration', 'Tool data is missing required properties (name or url)');
      return;
    }

    const customToolWindow = new BrowserWindow({
      width: 1400,
      height: 900,
      minWidth: 1000,
      minHeight: 700,
      webPreferences: createExternalToolWebPreferences(),
      title: `${toolData.name} - CodeXomics`,
      icon: path.join(__dirname, '../assets/icon.png'),
      show: false,
      resizable: true,
      minimizable: true,
      maximizable: true,
      closable: true,
    });

    // Load the tool URL
    await loadExternalToolPage(customToolWindow, toolData.url);

    // Show the window when ready
    customToolWindow.once('ready-to-show', () => {
      customToolWindow.show();
      customToolWindow.focus();
      console.log(`✅ Custom external tool opened: ${toolData.name}`);
    });

    // Handle window closed
    customToolWindow.on('closed', () => {
      console.log(`🔒 Custom external tool window closed: ${toolData.name}`);
    });

    customToolWindow.webContents.on('did-fail-load', (_event, errorCode, description, _url, isMainFrame) => {
      if (isMainFrame && errorCode !== -3) reportExternalToolLoadError(toolData.name, description);
    });

    console.log(`✅ Custom external tool window created: ${toolData.name}`);
  } catch (error) {
    const name = toolData?.name || interfaceCopy('External tool');
    console.error(`❌ Error creating custom external tool window for ${name}:`, error);
    reportExternalToolLoadError(name, error.message);
  }
}

function getProjectManagerWindow() {
  return workspaceHostManager.getToolDocuments?.().find(doc => doc.kind === 'project') ||
    BrowserWindow.getAllWindows().find(win => win.__codexomicsProjectManager || isWindowAtFile(win, 'project-manager.html'));
}

function createProjectManagerWindow() {
  try {
    // Check if Project Manager window already exists in this process
    const existingPMWindow = getProjectManagerWindow();

    if (existingPMWindow) {
      console.log('ℹ️ Project Manager window already exists in this process, focusing existing window...');
      existingPMWindow.focus();
      return existingPMWindow;
    }

    const projectManagerWindow = createToolSurface('project', {
      ...(process.platform === 'darwin' ? {} : workspaceHostManager.getGenomeWindowTitleBarOptions()),
      width: 1200,
      height: 800,
      minHeight: 600,
      webPreferences: createSecureWebPreferences(),
      title: 'Project Manager - CodeXomics',
      icon: path.join(__dirname, '..', 'assets', 'icon.png'),
      resizable: true,
      minimizable: true,
      maximizable: true,
      show: false,
    });

    projectManagerWindow.__codexomicsProjectManager = true;

    if (projectManagerWindow.kind) {
      projectManagerWindow.setMenu(createProjectManagerMenu(projectManagerWindow));
      projectManagerWindow.loadFile(path.join(__dirname, '..', 'project-manager.html')).catch(error => {
        console.error('Project Manager load failed', error);
        if (!projectManagerWindow.isDestroyed()) projectManagerWindow.destroy();
      });
      projectManagerWindow.show();
      return projectManagerWindow;
    }

    const refreshProjectMenu = (activate = false) => {
      const menu = createProjectManagerMenu(projectManagerWindow);
      projectManagerWindow.setMenu(menu);
      if (activate) Menu.setApplicationMenu(menu);
      if (process.platform !== 'darwin') projectManagerWindow.setMenuBarVisibility(false);
    };
    refreshProjectMenu();
    projectManagerWindow.on('focus', () => refreshProjectMenu(true));

    // Handle window focus lost - revert to main menu if main window exists
    projectManagerWindow.on('blur', () => {
      // Find any main window (including newly created ones)
      const mainWindows = BrowserWindow.getAllWindows().filter(
        win => win.__codexomicsWorkspaceId && !win.isDestroyed()
      );

      if (mainWindows.length > 0) {
        console.log('Project Manager window lost focus - checking for focused main window');
        // Wait a bit longer to allow window focus to settle
        setTimeout(() => {
          const focusedMainWindow = mainWindows.find(win => win.isFocused());
          if (focusedMainWindow) {
            console.log('Restoring main menu for focused main window');
            currentActiveWindow = focusedMainWindow;
            createMenu(); // Restore main window menu
          }
        }, 200); // Increased delay for better stability
      }
    });

    // Load the project manager HTML
    const projectManagerPath = path.join(__dirname, '..', 'project-manager.html');

    if (fs.existsSync(projectManagerPath)) {
      projectManagerWindow.loadFile(projectManagerPath);
    } else {
      console.error('Project manager file not found:', projectManagerPath);
      return;
    }

    // Show window when ready and ensure menu is set
    projectManagerWindow.once('ready-to-show', () => {
      projectManagerWindow.show();
      refreshProjectMenu(projectManagerWindow.isFocused());
    });

    // Handle window closed - revert to main menu
    projectManagerWindow.on('closed', () => {
      console.log('Project Manager window closed - reverting to main menu');
      const mainWindow = BrowserWindow.getAllWindows().find(win => win.__codexomicsWorkspaceId && !win.isDestroyed());
      if (mainWindow && !mainWindow.isDestroyed()) {
        createMenu(); // Restore main window menu
      }
    });

    console.log('Project Manager window created successfully with independent menu');

    return projectManagerWindow;
  } catch (error) {
    console.error('Failed to open Project Manager:', error);
  }
}

// Create Project Manager specific menu system

function getDisplayWorkArea() {
  const { screen } = require('electron');
  const primaryDisplay = screen.getPrimaryDisplay();
  return primaryDisplay.workAreaSize;
}

/**
 * Get the main window and the Project Manager window
 */

function getMainWindows() {
  const mainWindow = getCurrentMainWindow() || workspaceHostManager.getAllViewHandles()[0] || null;
  const projectManagerWindow = getProjectManagerWindow();
  return { mainWindow, projectManagerWindow };
}

/**
 * Optimal layout: main window 75% on the right, Project Manager 25% on the left
 */

function arrangeWindowsOptimal() {
  const { mainWindow, projectManagerWindow } = getMainWindows();

  if (!mainWindow) {
    console.log('Main window not found');
    return;
  }

  const workArea = getDisplayWorkArea();
  const totalWidth = workArea.width;
  const totalHeight = workArea.height;

  // Calculate the window dimensions
  const pmWidth = Math.floor(totalWidth * 0.25); // Project Manager 25%
  const mainWidth = totalWidth - pmWidth; // Main Window 75%

  // Set the main window position and size
  mainWindow.setBounds({
    x: pmWidth,
    y: 0,
    width: mainWidth,
    height: totalHeight,
  });

  // If the Project Manager exists, set its position and size
  if (projectManagerWindow) {
    projectManagerWindow.setBounds({
      x: 0,
      y: 0,
      width: pmWidth,
      height: totalHeight,
    });
  } else {
    // If the Project Manager doesn't exist, create it
    const newPMWindow = createProjectManagerWindow();
    if (newPMWindow) {
      newPMWindow.once('ready-to-show', () => {
        newPMWindow.setBounds({
          x: 0,
          y: 0,
          width: pmWidth,
          height: totalHeight,
        });
      });
    }
  }

  // Focus the main window
  mainWindow.focus();

  console.log('🎯 Optimal layout applied: Main 75% + Project Manager 25%');
}

/**
 * Side-by-side layout: 50% + 50%
 */

function arrangeWindowsSideBySide() {
  const { mainWindow, projectManagerWindow } = getMainWindows();

  if (!mainWindow) return;

  const workArea = getDisplayWorkArea();
  const halfWidth = Math.floor(workArea.width * 0.5);

  // Main window 50% on the right
  mainWindow.setBounds({
    x: halfWidth,
    y: 0,
    width: halfWidth,
    height: workArea.height,
  });

  // Project Manager 50% on the left
  if (projectManagerWindow) {
    projectManagerWindow.setBounds({
      x: 0,
      y: 0,
      width: halfWidth,
      height: workArea.height,
    });
  } else {
    const newPMWindow = createProjectManagerWindow();
    if (newPMWindow) {
      newPMWindow.once('ready-to-show', () => {
        newPMWindow.setBounds({
          x: 0,
          y: 0,
          width: halfWidth,
          height: workArea.height,
        });
      });
    }
  }

  mainWindow.focus();
  console.log('📐 Side by side layout applied: 50% + 50%');
}

/**
 * Main-window focus mode: main window 85%, Project Manager 15%
 */

function arrangeMainWindowFocus() {
  const { mainWindow, projectManagerWindow } = getMainWindows();

  if (!mainWindow) return;

  const workArea = getDisplayWorkArea();
  const pmWidth = Math.floor(workArea.width * 0.15);
  const mainWidth = workArea.width - pmWidth;

  mainWindow.setBounds({
    x: pmWidth,
    y: 0,
    width: mainWidth,
    height: workArea.height,
  });

  if (projectManagerWindow) {
    projectManagerWindow.setBounds({
      x: 0,
      y: 0,
      width: pmWidth,
      height: workArea.height,
    });
  }

  mainWindow.focus();
  console.log('🎯 Main window focus layout applied: Main 85% + PM 15%');
}

/**
 * Project Manager focus mode: Project Manager 60%, main window 40%
 */

function arrangeProjectManagerFocus() {
  const { mainWindow, projectManagerWindow } = getMainWindows();

  if (!mainWindow) return;

  const workArea = getDisplayWorkArea();
  const pmWidth = Math.floor(workArea.width * 0.6);
  const mainWidth = workArea.width - pmWidth;

  mainWindow.setBounds({
    x: pmWidth,
    y: 0,
    width: mainWidth,
    height: workArea.height,
  });

  if (projectManagerWindow) {
    projectManagerWindow.setBounds({
      x: 0,
      y: 0,
      width: pmWidth,
      height: workArea.height,
    });
    projectManagerWindow.focus();
  } else {
    const newPMWindow = createProjectManagerWindow();
    if (newPMWindow) {
      newPMWindow.once('ready-to-show', () => {
        newPMWindow.setBounds({
          x: 0,
          y: 0,
          width: pmWidth,
          height: workArea.height,
        });
        newPMWindow.focus();
      });
    }
  }

  console.log('📊 Project Manager focus layout applied: PM 60% + Main 40%');
}

/**
 * Vertical stacked layout
 */

function arrangeWindowsVertical() {
  const { mainWindow, projectManagerWindow } = getMainWindows();

  if (!mainWindow) return;

  const workArea = getDisplayWorkArea();
  const halfHeight = Math.floor(workArea.height * 0.5);

  // Main window, top half
  mainWindow.setBounds({
    x: 0,
    y: 0,
    width: workArea.width,
    height: halfHeight,
  });

  // Project Manager, bottom half
  if (projectManagerWindow) {
    projectManagerWindow.setBounds({
      x: 0,
      y: halfHeight,
      width: workArea.width,
      height: halfHeight,
    });
  } else {
    const newPMWindow = createProjectManagerWindow();
    if (newPMWindow) {
      newPMWindow.once('ready-to-show', () => {
        newPMWindow.setBounds({
          x: 0,
          y: halfHeight,
          width: workArea.width,
          height: halfHeight,
        });
      });
    }
  }

  mainWindow.focus();
  console.log('📚 Vertical stack layout applied');
}

/**
 * Cascade layout
 */

function arrangeWindowsCascade() {
  const { mainWindow, projectManagerWindow } = getMainWindows();

  if (!mainWindow) return;

  const workArea = getDisplayWorkArea();
  const windowWidth = Math.floor(workArea.width * 0.8);
  const windowHeight = Math.floor(workArea.height * 0.8);
  const offset = 50;

  // Main window
  mainWindow.setBounds({
    x: 0,
    y: 0,
    width: windowWidth,
    height: windowHeight,
  });

  // Project Manager offset position
  if (projectManagerWindow) {
    projectManagerWindow.setBounds({
      x: offset,
      y: offset,
      width: windowWidth,
      height: windowHeight,
    });
  }

  mainWindow.focus();
  console.log('🔄 Cascade layout applied');
}

/**
 * Reset to the default position
 */

function resetWindowPositions() {
  const { mainWindow, projectManagerWindow } = getMainWindows();

  if (mainWindow) {
    mainWindow.setBounds({
      x: 100,
      y: 100,
      width: 1200,
      height: 800,
    });
    mainWindow.center();
  }

  if (projectManagerWindow) {
    projectManagerWindow.setBounds({
      x: 150,
      y: 150,
      width: 1200,
      height: 800,
    });
    projectManagerWindow.center();
  }

  console.log('🔄 Window positions reset to default');
}

// ========== END WINDOW LAYOUT FUNCTIONS ==========

/**
 * Open test file in a new window
 */

function openTestFile(filename) {
  try {
    const currentWindow = getCurrentMainWindow();
    if (!currentWindow) {
      console.error('No main window available to open test file');
      return;
    }

    // Get the project root directory
    const projectRoot = path.resolve(__dirname, '..');
    const testFilePath = path.join(projectRoot, filename);

    // Check if file exists
    if (!fs.existsSync(testFilePath)) {
      console.error(`Test file not found: ${testFilePath}`);
      dialog.showErrorBox('File Not Found', `Test file "${filename}" not found in the project directory.`);
      return;
    }

    // Create a new window for the test file
    const testWindow = new BrowserWindow({
      width: 1200,
      height: 800,
      webPreferences: createSecureWebPreferences(),
      title: `Test: ${filename}`,
      icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    });

    // Load the test file
    const fileUrl = `file://${testFilePath}`;
    testWindow.loadURL(fileUrl);

    // Handle window close
    testWindow.on('closed', () => {
      console.log(`Test window closed: ${filename}`);
    });

    // Show window when ready
    testWindow.once('ready-to-show', () => {
      testWindow.show();
      testWindow.focus();
      console.log(`✅ Test file opened: ${filename}`);
    });

    // Handle errors
    testWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription) => {
      console.error(`Failed to load test file ${filename}:`, errorDescription);
      dialog.showErrorBox('Load Error', `Failed to load test file "${filename}": ${errorDescription}`);
    });
  } catch (error) {
    console.error('Error opening test file:', error);
    dialog.showErrorBox('Error', `Failed to open test file "${filename}": ${error.message}`);
  }
}

function createGenomicDownloadWindow(downloadType) {
  const { getCurrentProjectInfo, setActiveProject } = require('./project-ipc');
  const { registerReadOnlyWindow } = require('../i18n/i18n-main');
  try {
    console.log(`Creating Genomic Download window for: ${downloadType}`);

    const downloadWindow = new BrowserWindow({
      width: 1200,
      height: 800,
      minWidth: 900,
      minHeight: 600,
      webPreferences: createSecureWebPreferences({
        preload: path.join(__dirname, '..', 'genomic-download-preload.js'),
      }),
      icon: path.join(__dirname, '../assets/icon.png'),
      title: `Download Genomic Data - ${downloadType.replace('-', ' ').replace(/\b\w/g, l => l.toUpperCase())}`,
      show: false,
    });

    createToolWindowMenu(downloadWindow, 'Genomic Data Download');
    registerReadOnlyWindow(downloadWindow);
    const downloadContents = downloadWindow.webContents;
    const previewHosts = new Set([
      'eutils.ncbi.nlm.nih.gov',
      'api.ncbi.nlm.nih.gov',
      'ftp.ncbi.nlm.nih.gov',
      'www.ebi.ac.uk',
      'ftp.sra.ebi.ac.uk',
      'rest.ensembl.org',
      'ddbj.nig.ac.jp',
      'rest.uniprot.org',
      'rest.kegg.jp',
    ]);
    downloadContents.setWindowOpenHandler(({ url }) => {
      const target = parseExternalToolURL(url);
      if (target?.protocol === 'https:' && !target.port && previewHosts.has(target.hostname)) {
        void shell
          .openExternal(target.href)
          .catch(error => console.error('Failed to open download preview URL:', error));
      }
      return { action: 'deny' };
    });
    downloadContents.on('will-navigate', event => event.preventDefault());
    downloadContents.on('will-redirect', event => event.preventDefault());

    let cancelProjectRequest = () => {};
    downloadContents.on('did-finish-load', () => {
      cancelProjectRequest();
      downloadContents.send('set-download-type', downloadType);

      const projectManager = getProjectManagerWindow();
      if (!projectManager) {
        downloadContents.send('set-active-project', getCurrentProjectInfo());
        return;
      }

      const responseChannel = 'project-manager-current-project-response';
      const projectManagerContents = projectManager.webContents;
      const handleProjectInfo = (event, projectInfo) => {
        if (
          event.sender !== projectManagerContents ||
          event.senderFrame !== projectManagerContents.mainFrame ||
          !isWindowAtFile(projectManager, 'project-manager.html')
        ) {
          return;
        }
        cancelProjectRequest();
        if (projectInfo) setActiveProject(projectInfo);
        downloadContents.send('set-active-project', projectInfo);
      };

      const fallback = setTimeout(() => {
        cancelProjectRequest();
        downloadContents.send('set-active-project', getCurrentProjectInfo());
      }, 1000);

      cancelProjectRequest = () => {
        clearTimeout(fallback);
        ipcMain.removeListener(responseChannel, handleProjectInfo);
      };

      ipcMain.on(responseChannel, handleProjectInfo);
      projectManagerContents.send('request-current-project-for-download');
    });
    downloadWindow.on('closed', () => cancelProjectRequest());
    downloadWindow.once('ready-to-show', () => downloadWindow.show());
    downloadWindow.loadFile(path.join(__dirname, '..', 'genomic-data-download.html'));

    return downloadWindow;
  } catch (error) {
    console.error('Failed to create Genomic Download window:', error);
  }
}

function getCurrentActiveWindow() {
  return currentActiveWindow;
}

function setCurrentActiveWindow(win) {
  currentActiveWindow = win;
}

module.exports = {
  showReferenceLibrary: source => readerActions().library(source),
  createWindow,
  getCurrentMainWindow,
  getCurrentActiveWindow,
  setCurrentActiveWindow,
  sendToCurrentMainWindow,
  getCustomExternalToolsMenuItems,
  createCircosWindow,
  setCircosWindowVisibility,
  accessCircosSettings,
  createKEGGWindow,
  createGOWindow,
  createUniProtWindow,
  createInterProWindow,
  createNCBIWindow,
  createSTRINGWindow,
  createDAVIDWindow,
  createReactomeWindow,
  createPDBWindow,
  createGeneAnnotationRefineWindow,
  createBlastDownloaderWindow,
  createBlastConfigWindow,
  createGenomicDownloadWindow,
  createProGenFixerWindow,
  createDeepGeneResearchWindow,
  createChopchopWindow,
  createCustomExternalToolWindow,
  getProjectManagerWindow,
  createProjectManagerWindow,
  getDisplayWorkArea,
  getMainWindows,
  arrangeWindowsOptimal,
  arrangeWindowsSideBySide,
  arrangeMainWindowFocus,
  arrangeProjectManagerFocus,
  arrangeWindowsVertical,
  arrangeWindowsCascade,
  resetWindowPositions,
  openTestFile,
  setWindowMgmtDependencies,
};
