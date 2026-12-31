'use strict';

const { app, BrowserWindow, Menu, View, WebContentsView, webContents: electronWebContents } = require('electron');
const { randomUUID } = require('crypto');
const { EventEmitter } = require('events');
const path = require('path');
const { describeActiveContext } = require(path.join(__dirname, 'workspace-context-identity'));
const { createSecureWebPreferences } = require('./security-utils');
const { matchWorkspaceShortcut } = require(path.join(__dirname, '..', 'shared', 'workspace-shortcuts'));

let isAppQuitting = false;
if (app && typeof app.on === 'function') {
  app.on('before-quit', () => {
    isAppQuitting = true;
  });
}

const HOST_BAR_HEIGHT = 38;
const READER_BAR_HEIGHT = 36; // Matches .citation-toolbar in citation-toolbar.css
const DEVTOOLS_RIGHT_WIDTH_RATIO = 0.42;
const DEVTOOLS_RIGHT_MIN_WIDTH = 380;
const DEVTOOLS_RIGHT_MAX_WIDTH = 760;
const DEVTOOLS_BOTTOM_HEIGHT_RATIO = 0.42;
const DEVTOOLS_BOTTOM_MIN_HEIGHT = 260;
const DEVTOOLS_BOTTOM_MAX_HEIGHT = 520;
const DEVTOOLS_MIN_APP_WIDTH = 520;
const DEVTOOLS_MIN_APP_HEIGHT = 320;
const DEVTOOLS_SPLITTER_SIZE = 7;
const CHAT_DEFAULT_WIDTH = 420;
const CHAT_MIN_WIDTH = 320;
const CHAT_MAX_WIDTH = 760;
const CHAT_DETACHED_DEFAULT_WIDTH = 460;
const CHAT_DETACHED_DEFAULT_HEIGHT = 760;
const CHAT_DETACHED_MIN_HEIGHT = 420;
const CHAT_MIN_GENOME_WIDTH = 440;
const CHAT_SPLITTER_HIT_WIDTH = 6;
const WINDOW_LAYOUT_RETRY_DELAYS_MS = [0, 50, 150];
const DEVTOOLS_SPLITTER_HTML = encodeURIComponent(`<!doctype html>
<html>
  <head>
    <meta charset="UTF-8" />
    <style>
      html,
      body {
        width: 100%;
        height: 100%;
        margin: 0;
        overflow: hidden;
        background: transparent;
      }

      body {
        cursor: ew-resize;
      }
    </style>
  </head>
  <body></body>
</html>`);

let workspaceCounter = 0;
const workspaces = new Map(); // workspaceId -> { workspaceId, window, viewIds, activeViewId }
const viewHandles = new Map(); // windowId -> GenomeViewHandle
const hostToWorkspace = new Map(); // BrowserWindow.id -> workspaceId

function generateWorkspaceId() {
  workspaceCounter += 1;
  return `workspace_host_${workspaceCounter}_${Date.now()}`;
}

function getGenomeWindowTitleBarOptions() {
  if (process.platform === 'darwin') {
    return {
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 12, y: 11 },
    };
  }

  return {
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#f0f5fc',
      symbolColor: '#1f2937',
      height: HOST_BAR_HEIGHT,
    },
    autoHideMenuBar: true,
  };
}

function getDetachedChatTitleBarOptions() {
  if (process.platform === 'darwin') {
    return {
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 12, y: 11 },
    };
  }

  return {
    autoHideMenuBar: true,
  };
}

function isUsableWindow(win) {
  return !!(win && typeof win.isDestroyed === 'function' && !win.isDestroyed());
}

function getNativeWindow(target) {
  if (!target) return null;
  if (typeof target.getNativeWindow === 'function') return target.getNativeWindow();
  return target;
}

function getWorkspaceForHost(hostWindow) {
  if (!isUsableWindow(hostWindow)) return null;
  return workspaces.get(hostToWorkspace.get(hostWindow.id)) || null;
}

function getWorkspaceForHandle(handle) {
  if (!handle) return null;
  return workspaces.get(handle.workspaceId) || null;
}

function getWorkspaceForWindowId(windowId) {
  return getWorkspaceForHandle(viewHandles.get(windowId));
}

function getWorkspaceForChatWebContents(webContents) {
  if (!webContents) return null;
  for (const workspace of workspaces.values()) {
    if (
      workspace.chatView &&
      !workspace.chatView.webContents.isDestroyed() &&
      workspace.chatView.webContents === webContents
    ) {
      return workspace;
    }
  }
  return null;
}

function getAllChatWebContents() {
  const result = [];
  for (const workspace of workspaces.values()) {
    if (workspace.chatView && !workspace.chatView.webContents.isDestroyed()) {
      result.push(workspace.chatView.webContents);
    }
  }
  return result;
}

function getWorkspaceById(workspaceId) {
  return workspaceId ? workspaces.get(workspaceId) || null : null;
}

function getActiveWindowIdForHost(hostWindow) {
  const workspace = getWorkspaceForHost(hostWindow);
  return workspace?.activeViewId || null;
}

function getViewHandle(windowId) {
  return viewHandles.get(windowId) || null;
}

function getAllViewHandles() {
  return Array.from(viewHandles.values()).filter(handle => !handle.isDestroyed());
}

function getContentBounds(hostWindow) {
  if (!isUsableWindow(hostWindow)) {
    return { x: 0, y: HOST_BAR_HEIGHT, width: 0, height: 0 };
  }

  const bounds =
    typeof hostWindow.getContentBounds === 'function' ? hostWindow.getContentBounds() : hostWindow.getBounds();

  return {
    x: 0,
    y: HOST_BAR_HEIGHT,
    width: Math.max(0, bounds.width),
    height: Math.max(0, bounds.height - HOST_BAR_HEIGHT),
  };
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function getDevToolsSplitBounds(contentBounds, handle = null) {
  const canDockRight = contentBounds.width >= DEVTOOLS_MIN_APP_WIDTH + DEVTOOLS_RIGHT_MIN_WIDTH;
  if (canDockRight) {
    const maxWidth = Math.min(
      DEVTOOLS_RIGHT_MAX_WIDTH,
      contentBounds.width - DEVTOOLS_MIN_APP_WIDTH - DEVTOOLS_SPLITTER_SIZE
    );
    const preferredWidth =
      Number.isFinite(handle?.devToolsPreferredWidth) && handle.devToolsPreferredWidth > 0
        ? handle.devToolsPreferredWidth
        : Math.round(contentBounds.width * DEVTOOLS_RIGHT_WIDTH_RATIO);
    const width = clamp(preferredWidth, DEVTOOLS_RIGHT_MIN_WIDTH, maxWidth);
    const appWidth = Math.max(0, contentBounds.width - width - DEVTOOLS_SPLITTER_SIZE);
    return {
      orientation: 'right',
      appBounds: {
        ...contentBounds,
        width: appWidth,
      },
      splitterBounds: {
        x: contentBounds.x + appWidth,
        y: contentBounds.y,
        width: DEVTOOLS_SPLITTER_SIZE,
        height: contentBounds.height,
      },
      devToolsBounds: {
        x: contentBounds.x + appWidth + DEVTOOLS_SPLITTER_SIZE,
        y: contentBounds.y,
        width,
        height: contentBounds.height,
      },
    };
  }

  const maxHeight = Math.max(
    160,
    Math.min(DEVTOOLS_BOTTOM_MAX_HEIGHT, contentBounds.height - DEVTOOLS_MIN_APP_HEIGHT - DEVTOOLS_SPLITTER_SIZE)
  );
  const preferredHeight =
    Number.isFinite(handle?.devToolsPreferredHeight) && handle.devToolsPreferredHeight > 0
      ? handle.devToolsPreferredHeight
      : Math.round(contentBounds.height * DEVTOOLS_BOTTOM_HEIGHT_RATIO);
  const height = clamp(preferredHeight, DEVTOOLS_BOTTOM_MIN_HEIGHT, maxHeight);
  const appHeight = Math.max(0, contentBounds.height - height - DEVTOOLS_SPLITTER_SIZE);
  return {
    orientation: 'bottom',
    appBounds: {
      ...contentBounds,
      height: appHeight,
    },
    splitterBounds: {
      x: contentBounds.x,
      y: contentBounds.y + appHeight,
      width: contentBounds.width,
      height: DEVTOOLS_SPLITTER_SIZE,
    },
    devToolsBounds: {
      x: contentBounds.x,
      y: contentBounds.y + appHeight + DEVTOOLS_SPLITTER_SIZE,
      width: contentBounds.width,
      height,
    },
  };
}

function shouldShowWorkspaceChat(workspace) {
  return !!(
    workspace &&
    isUsableWindow(workspace.window) &&
    workspace.chatVisible &&
    !workspace.chatDetached &&
    workspace.chatView &&
    !workspace.chatView.webContents.isDestroyed()
  );
}

function layoutDetachedChatWindow(workspace) {
  if (
    !workspace ||
    !workspace.chatDetached ||
    !isUsableWindow(workspace.chatWindow) ||
    !workspace.chatView ||
    workspace.chatView.webContents.isDestroyed()
  ) {
    return;
  }

  const bounds =
    typeof workspace.chatWindow.getContentBounds === 'function'
      ? workspace.chatWindow.getContentBounds()
      : workspace.chatWindow.getBounds();
  workspace.chatView.setBounds({
    x: 0,
    y: 0,
    width: Math.max(0, bounds.width),
    height: Math.max(0, bounds.height),
  });
  workspace.chatView.setVisible(true);
}

function getWorkspaceChatSplitBounds(contentBounds, workspace) {
  if (!shouldShowWorkspaceChat(workspace) || contentBounds.width <= 0 || contentBounds.height <= 0) {
    return null;
  }

  const maxAllowed = Math.min(CHAT_MAX_WIDTH, contentBounds.width - CHAT_MIN_GENOME_WIDTH);
  let chatWidth;
  if (maxAllowed >= CHAT_MIN_WIDTH) {
    const preferred =
      Number.isFinite(workspace.chatWidth) && workspace.chatWidth > 0 ? workspace.chatWidth : CHAT_DEFAULT_WIDTH;
    chatWidth = clamp(Math.round(preferred), CHAT_MIN_WIDTH, maxAllowed);
  } else {
    chatWidth = Math.max(240, Math.min(Math.floor(contentBounds.width * 0.42), contentBounds.width - 200));
  }

  const genomeWidth = Math.max(0, contentBounds.width - chatWidth);
  const onLeft = workspace.chatSide === 'left';
  const dividerX = contentBounds.x + (onLeft ? chatWidth : genomeWidth);
  return {
    genomeBounds: {
      ...contentBounds,
      x: onLeft ? dividerX : contentBounds.x,
      width: genomeWidth,
    },
    splitterBounds: {
      x: dividerX - CHAT_SPLITTER_HIT_WIDTH / 2,
      y: contentBounds.y,
      width: CHAT_SPLITTER_HIT_WIDTH,
      height: contentBounds.height,
    },
    chatBounds: {
      x: onLeft ? contentBounds.x : dividerX,
      y: contentBounds.y,
      width: chatWidth,
      height: contentBounds.height,
    },
  };
}

function shouldShowDevToolsForHandle(handle) {
  return !!(
    handle &&
    !handle.isDestroyed() &&
    handle.isDevToolsPanelOpen &&
    handle.devToolsView &&
    !handle.devToolsView.webContents.isDestroyed() &&
    !handle.webContents.isDestroyed()
  );
}

function getWorkspaceForTarget(target) {
  if (!target) return null;
  if (target.__isGenomeViewHandle) return getWorkspaceForHandle(target);
  return target.workspace && workspaces.has(target.workspace.workspaceId) ? target.workspace : null;
}

function getActiveInspectableTarget(workspace) {
  if (!workspace) return null;
  if (workspace.activeDocumentId) {
    const activeDocument = workspace.documents.get(workspace.activeDocumentId);
    if (activeDocument && !activeDocument.isDestroyed()) return activeDocument;
  }
  const activeHandle = viewHandles.get(workspace.activeViewId);
  if (activeHandle && !activeHandle.isDestroyed()) return activeHandle;
  return null;
}

function isTargetActiveInWorkspace(workspace, target) {
  if (!workspace || !target) return false;
  if (target.__isGenomeViewHandle) {
    return !workspace.activeDocumentId && workspace.activeViewId === target.windowId;
  }
  return workspace.activeDocumentId === target.id;
}

function isDevToolsWebContents(contents) {
  if (!contents || contents.isDestroyed?.()) return false;
  for (const handle of viewHandles.values()) {
    if (
      handle?.devToolsView &&
      !handle.devToolsView.webContents.isDestroyed() &&
      handle.devToolsView.webContents === contents
    ) {
      return true;
    }
  }
  for (const workspace of workspaces.values()) {
    for (const doc of workspace.documents.values()) {
      if (
        doc?.devToolsView &&
        !doc.devToolsView.webContents.isDestroyed() &&
        doc.devToolsView.webContents === contents
      ) {
        return true;
      }
    }
  }
  return false;
}

// Workspace documents never enter the genome registry. A move changes only
// the native parent, keeping the renderer and its source bindings alive.
// Genome ids are strings and document webContents ids are numbers. Keep their
// visual order separate from the genome-only registry and Workspace Chat.
function getStripOrder(workspace) {
  const remaining = new Set([...workspace.viewIds, ...workspace.documents.keys()]);
  const order = workspace.stripOrder.filter(id => remaining.delete(id));
  // Genome-only operations can reorder the registry between document updates.
  let genome = 0;
  return order.concat([...remaining]).map(id => typeof id === 'string' ? workspace.viewIds[genome++] : id);
}

function placeTab(workspace, id, index) {
  const order = getStripOrder(workspace).filter(item => item !== id);
  order.splice(Math.max(0, index), 0, id);
  workspace.stripOrder = order;
}

function moveGenomeInStrip(anchor, id, index, move) {
  const workspace = getWorkspaceForWindowId(anchor);
  if (!workspace?.documents.size || !Number.isInteger(index)) return move(index);
  const others = getStripOrder(workspace).filter(item => item !== id);
  const genomeIndex = others.slice(0, Math.max(0, index)).filter(item => typeof item === 'string').length;
  const result = move(genomeIndex);
  if (result.success) {
    // Use the positions from before move() changed the genome registry.
    others.splice(Math.max(0, index), 0, id);
    workspace.stripOrder = others;
    publishDocuments(workspace);
  }
  return result;
}

function publishDocuments(workspace, { navigationOnly = false } = {}) {
  if (!isUsableWindow(workspace.window)) return;
  workspace.stripOrder = getStripOrder(workspace);
  if (!navigationOnly) notifyWorkspaceChatViewsChanged(workspace);
  workspace.window.webContents.send('document-tabs-updated', [...workspace.documents].map(([id, doc]) => ({
    index: workspace.stripOrder.indexOf(id),
    id, title: doc.title, kind: doc.kind, isActive: workspace.activeDocumentId === id,
    detached: !workspace.viewIds.length, hasMenu: !!(doc.menu || workspace.restoreMenu),
    ...(workspace.activeDocumentId === id && doc.readerState && !doc.isDestroyed() ? { reader: doc.readerState() } : {}),
    sourceAvailable: viewHandles.get(doc.source.windowId) === doc.source,
  })));
}

function updateDocumentMenu(workspace) {
  const doc = workspace.documents.get(workspace.activeDocumentId);
  const host = workspace.window;
  host.__activeDocument = doc || null;
  host.__codexomicsPopupMenu = doc?.menu || null;
  // Recompose on activation so a background tab picks up language, recent
  // projects and custom tools changed while another tab was in front.
  const activate = host.isFocused();
  if (workspace.restoreMenu && (doc || activate)) workspace.restoreMenu(host, { activate });
  else if (activate && doc?.menu) Menu.setApplicationMenu(doc.menu);
}

function selectDocument(workspace, id) {
  const doc = workspace.documents.get(id);
  const previous = workspace.documents.get(workspace.activeDocumentId);
  if (previous && previous !== doc) previous.emit('blur');
  workspace.activeDocumentId = doc ? id : null;
  const genome = viewHandles.get(workspace.activeViewId);
  workspace.window.setTitle(doc?.title || genome?.getTitle() || 'CodeXomics');
  layoutWorkspace(workspace);
  publishDocuments(workspace);
  notifyHostDevToolsState(workspace);
  updateDocumentMenu(workspace);
  (doc?.webContents || genome?.webContents)?.focus();
  doc?.emit('focus');
}

function removeDocument(doc) {
  const { workspace, id } = doc;
  if (!workspace.documents.delete(id) || !isUsableWindow(workspace.window)) return;
  workspace.window.contentView.removeChildView(doc.view);
  if (doc.devToolsView && !doc.devToolsView.webContents.isDestroyed()) {
    try {
      workspace.window.contentView.removeChildView(doc.devToolsView);
    } catch (_) {}
  }
  if (!workspace.viewIds.length && !workspace.documents.size) {
    if (workspace.deferEmptyClose) {
      workspace.window.setOpacity?.(0);
      workspace.window.setIgnoreMouseEvents?.(true);
    } else {
      workspace.window.close();
    }
  } else if (workspace.activeDocumentId === id) {
    selectDocument(workspace, workspace.viewIds.length ? null : workspace.documents.keys().next().value);
  } else publishDocuments(workspace);
}

function closeDocument(workspace, id) {
  workspace.documents.get(id)?.close();
}

// Capture mixed strips before moving genomes changes the source workspaces.
function prepareDocumentCollection(anchor, genomeIds) {
  const target = getWorkspaceForWindowId(anchor);
  if (!target) return null;
  const sources = new Set(genomeIds.map(getWorkspaceForWindowId).filter(Boolean));
  for (const workspace of workspaces.values()) {
    if (!workspace.viewIds.length && workspace.documents.size) sources.add(workspace);
  }
  sources.delete(target);
  const docs = [...sources].flatMap(source => [...source.documents.values()]);
  if (!docs.length && !target.activeDocumentId) return null;
  const order = [target, ...sources].flatMap(getStripOrder);
  const active = target.documents.get(target.activeDocumentId);
  return () => {
    for (const doc of docs) {
      doc.dragId = null;
      moveDocument(doc, target, null, null, false);
    }
    target.stripOrder = order;
    if (active) active.focus();
    else {
      layoutWorkspace(target);
      publishDocuments(target);
    }
  };
}

function moveDocument(doc, target, point, index, focus = true, options = {}) {
  if (doc.kind === 'settings' && target && target !== doc.workspace) {
    const existing = settingsForWorkspace(target, doc);
    if (existing) return existing.focus();
  }
  const source = doc.workspace;
  if (source === target) {
    if (Number.isInteger(index)) {
      placeTab(source, doc.id, index);
      if (!focus) {
        publishDocuments(source);
        return;
      }
    }
    return focus ? doc.focus() : undefined;
  }
  const bounds = options.bounds;
  const dest = target || createHostWindow(bounds ? { width: bounds.width, height: bounds.height } : undefined);
  dest.restoreMenu ??= source.restoreMenu;
  if (!target) {
    if (bounds && isUsableWindow(dest.window)) {
      dest.window.setBounds(bounds, false);
    } else if (Number.isFinite(point?.x) && Number.isFinite(point?.y)) {
      dest.window.setPosition(Math.round(point.x - 100), Math.round(point.y - 15));
    }
  }
  removeDocument(doc);
  doc.workspace = dest;
  dest.documents.set(doc.id, doc);
  if (doc.kind === 'settings') {
    if (dest.viewIds.length) doc.home = dest;
    doc.webContents.send('settings-document:event', 'placement', dest !== doc.home);
  }
  if (Number.isInteger(index)) placeTab(dest, doc.id, index);
  dest.window.contentView.addChildView(doc.view);
  if (options.dragging) {
    dest.activeDocumentId = doc.id;
    dest.window.setTitle(doc.title || 'CodeXomics');
    layoutWorkspace(dest);
    publishDocuments(dest);
    notifyHostDevToolsState(dest);
    updateDocumentMenu(dest);
    dest.window.showInactive?.();
  } else if (focus) {
    doc.focus();
  }
}

function documentAction(workspace, action, id, payload) {
  if (action === 'drop') {
    const dragId = typeof payload === 'string' ? payload : payload?.dragId;
    for (const source of workspaces.values()) {
      const doc = source.documents.get(id);
      if (doc && doc.dragId && doc.dragId === dragId) {
        doc.dragId = null;
        moveDocument(doc, workspace, null, payload?.index);
        return true;
      }
    }
    return false;
  }
  const doc = workspace.documents.get(id);
  if (!doc) return false;
  if (action === 'reader' && doc.readerAction && workspace.activeDocumentId === id) {
    return doc.readerAction(payload.action, payload);
  }
  if (action === 'select') doc.focus();
  else if (action === 'close') doc.close();
  else if (action === 'drag') doc.dragId = payload;
  else if (action === 'reorder' && Number.isInteger(payload)) {
    placeTab(workspace, doc.id, payload);
    publishDocuments(workspace);
  } else if (action === 'detach') doc.detach(payload);
  else if (action === 'return') {
    const original = getWorkspaceForHandle(doc.source);
    const home = original?.viewIds.length ? original : [...workspaces.values()].find(item => item.viewIds.length);
    if (!home) return false;
    moveDocument(doc, home);
  } else return false;
  return true;
}

function createDocument(source, view, title, kind, restoreMenu) {
  const workspace =
    (source?.workspace && workspaces.has(source.workspace.workspaceId) ? source.workspace : null) ||
    getWorkspaceForHandle(source?.source || source);
  const genomeSource = source?.source || source;
  const contents = view.webContents;
  const id = contents.id;
  workspace.restoreMenu ??= restoreMenu;
  const doc = Object.assign(new EventEmitter(), {
    id, source: genomeSource, view, title, kind, workspace, webContents: contents,
    contextId: 'document-' + randomUUID(),
    loaded: false,
    isDevToolsPanelOpen: false,
    devToolsView: null,
    errorCount: 0,
    devToolsCountSynced: false,
    getNativeWindow: () => doc.workspace.window,
    isDestroyed: () => contents.isDestroyed(),
    isVisible: () => doc.workspace.activeDocumentId === id && doc.workspace.window.isVisible(),
    isFocused: () => doc.isVisible() && doc.workspace.window.isFocused(),
    focus() {
      if (contents.isDestroyed()) return;
      const host = doc.workspace.window;
      if (host.isMinimized()) host.restore();
      if (!host.isVisible()) host.show();
      if (!host.isFocused()) host.focus();
      selectDocument(doc.workspace, id);
    },
    show: () => doc.focus(),
    showWhenReady(timeoutMs = 5000) {
      if (contents.isDestroyed()) return;
      if (doc.loaded) {
        doc.focus();
        return;
      }
      if (doc._showWhenReadyPending) return;
      doc._showWhenReadyPending = true;
      let timer = null;
      const reveal = () => {
        if (!doc._showWhenReadyPending) return;
        doc._showWhenReadyPending = false;
        if (timer) clearTimeout(timer);
        doc.removeListener('ready-to-show', reveal);
        doc.removeListener('closed', cleanup);
        if (!contents.isDestroyed()) doc.focus();
      };
      const cleanup = () => {
        doc._showWhenReadyPending = false;
        if (timer) clearTimeout(timer);
        doc.removeListener('ready-to-show', reveal);
      };
      timer = setTimeout(reveal, timeoutMs);
      doc.once('ready-to-show', reveal);
      doc.once('closed', cleanup);
    },
    hide() {
      if (!doc.workspace.viewIds.length) doc.workspace.window.hide();
      else if (doc.isVisible()) selectDocument(doc.workspace, null);
    },
    detach(point) {
      if (doc.workspace.viewIds.length || doc.workspace.documents.size > 1) moveDocument(doc, null, point);
    },
    setBounds(bounds) {
      doc.detach();
      doc.workspace.window.setBounds(bounds);
    },
    close: () => contents.close({ waitForBeforeUnload: true }),
    destroy: () => contents.close({ waitForBeforeUnload: false }),
    reload: () => contents.reload(),
    loadFile: (file, options = {}) =>
      contents.loadFile(file, {
        ...options,
        query: { ...(options?.query || {}), workspaceDocument: '1' },
      }),
    loadURL: url => contents.loadURL(url),
    setMenu(menu) {
      doc.menu = menu;
      if (doc.isVisible()) {
        doc.workspace.window.__codexomicsPopupMenu = menu;
        if (doc.isFocused()) Menu.setApplicationMenu(menu);
      }
      publishDocuments(doc.workspace);
    },
  });
  for (const method of ['center', 'minimize', 'restore', 'isMinimized', 'isFullScreen', 'setFullScreen']) {
    doc[method] = (...args) => doc.workspace.window[method](...args);
  }
  workspace.documents.set(id, doc);
  view.setBackgroundColor?.('#ffffff');
  view.setVisible(false);
  if (isUsableWindow(workspace.window)) {
    const contentBounds = getContentBounds(workspace.window);
    const chatSplit = getWorkspaceChatSplitBounds(contentBounds, workspace);
    view.setBounds(chatSplit?.genomeBounds || contentBounds);
  }
  workspace.window.contentView.addChildView(view);
  contents.setIgnoreMenuShortcuts(isReaderKind(kind));
  contents.on('page-title-updated', (_event, next) => {
    if (!next || next === 'about:blank') return;
    if (kind === 'settings') return;
    doc.title = next;
    if (doc.isVisible()) doc.workspace.window.setTitle(next);
    publishDocuments(doc.workspace);
  });
  attachDevToolsLifecycleListeners(doc);
  contents.on('before-input-event', (event, input) => {
    const workspaceAction = matchWorkspaceShortcut(input);
    if (workspaceAction === 'chat' || workspaceAction === 'devTools') {
      event.preventDefault();
      runWorkspaceShortcut(doc.workspace, workspaceAction);
      return;
    }
    if (input.type !== 'keyDown' || !(process.platform === 'darwin' ? input.meta : input.control) || input.alt) return;
    const key = input.key.toLowerCase();
    if (key === 'w' && !input.shift) {
      event.preventDefault();
      doc.close();
    } else if (kind === 'circos') {
      // Plot zoom is a chart operation. The plot menu owns these shortcuts.
      return;
    } else if (key === '=' || key === '+') {
      event.preventDefault();
      contents.setZoomLevel(Math.min(5, contents.getZoomLevel() + 0.5));
    } else if (key === '-' || key === '_') {
      event.preventDefault();
      contents.setZoomLevel(Math.max(-5, contents.getZoomLevel() - 0.5));
    } else if (key === '0' && !input.shift) {
      event.preventDefault();
      contents.setZoomLevel(0);
    }
  });
  contents.once('did-finish-load', () => {
    doc.loaded = true;
    doc.emit('ready-to-show');
  });
  contents.once('destroyed', () => {
    if (doc.devToolsView && !doc.devToolsView.webContents.isDestroyed()) {
      try {
        doc.workspace?.window?.contentView?.removeChildView(doc.devToolsView);
      } catch (_) {}
      doc.devToolsView.webContents.close({ waitForBeforeUnload: false });
      doc.devToolsView = null;
    }
    doc.isDevToolsPanelOpen = false;
    doc.devToolsCountSynced = false;
    removeDocument(doc);
    doc.emit('closed');
  });
  return doc;
}

function syncDocumentZoomForSource(sourceWebContents, zoomLevel) {
  if (!sourceWebContents || !Number.isFinite(zoomLevel)) return;
  for (const workspace of workspaces.values()) {
    for (const doc of workspace.documents.values()) {
      if (doc.panelName && doc.source?.webContents === sourceWebContents && !doc.webContents.isDestroyed()) {
        doc.webContents.setZoomLevel(zoomLevel);
      }
    }
  }
}

function isReaderKind(kind) {
  return kind === 'citation' || kind === 'research';
}

function openCitation(handle, view, title, restoreMenu, options = {}) {
  // Share navigation while keeping research pages metadata-only for Workspace AI.
  const doc = createDocument(handle, view, title, options.toolName ? 'research' : 'citation', restoreMenu);
  if (options.focus === false) {
    publishDocuments(doc.workspace);
  } else {
    doc.focus();
  }
  return Object.assign(() => doc.destroy(), { doc });
}

function resolveWorkspaceForSender(sender) {
  if (sender) {
    const chatWorkspace = getWorkspaceForChatWebContents(sender);
    if (chatWorkspace) return chatWorkspace;
    for (const handle of viewHandles.values()) {
      if (!handle.isDestroyed() && handle.webContents === sender) {
        const ws = getWorkspaceForHandle(handle);
        if (ws) return ws;
      }
    }
    for (const workspace of workspaces.values()) {
      if (isUsableWindow(workspace.window) && workspace.window.webContents === sender) {
        return workspace;
      }
      for (const doc of workspace.documents.values()) {
        if (!doc.isDestroyed() && doc.webContents === sender) {
          return workspace;
        }
      }
    }
  }
  for (const workspace of workspaces.values()) {
    if (isUsableWindow(workspace.window)) return workspace;
  }
  return null;
}

function findExistingViewerDocument(workspace, kind, filePath) {
  if (!workspace || !kind || !filePath) return null;
  const target = path.resolve(filePath);
  for (const doc of workspace.documents.values()) {
    if (!doc.isDestroyed() && doc.kind === kind && typeof doc.filePath === 'string' && doc.filePath) {
      if (path.resolve(doc.filePath) === target) {
        return doc;
      }
    }
  }
  return null;
}

async function openViewerTab({ sender, kind, filePath, title, webPreferences, htmlPath, channel, payload } = {}) {
  const workspace = resolveWorkspaceForSender(sender);
  if (!workspace || !isUsableWindow(workspace.window)) return null;

  const existing = findExistingViewerDocument(workspace, kind, filePath);
  if (existing) {
    existing.focus();
    return {
      reused: true,
      documentId: existing.id,
      contextId: existing.contextId,
      workspaceId: workspace.workspaceId,
      title: existing.title,
    };
  }

  const activeHandle =
    (workspace.activeViewId && viewHandles.get(workspace.activeViewId)) ||
    (workspace.viewIds[0] && viewHandles.get(workspace.viewIds[0])) ||
    null;
  const source = activeHandle && !activeHandle.isDestroyed() ? activeHandle : { workspace, source: { windowId: null } };
  const view = new WebContentsView({ webPreferences });
  const explicitTitle = title || payload?.title || payload?.fileName || 'Viewer';
  const doc = createDocument(source, view, explicitTitle, kind || 'viewer', workspace.restoreMenu);
  doc.filePath = typeof filePath === 'string' && filePath ? filePath : null;
  doc.fileName = typeof payload?.fileName === 'string' && payload.fileName ? payload.fileName : null;
  if (channel && payload !== undefined) {
    doc.webContents.on('did-finish-load', () => {
      if (!doc.isDestroyed()) {
        doc.webContents.send(channel, payload);
      }
    });
  }
  await doc.loadFile(htmlPath);
  if (explicitTitle) {
    doc.title = explicitTitle;
  }
  doc.focus();
  return {
    reused: false,
    documentId: doc.id,
    contextId: doc.contextId,
    workspaceId: workspace.workspaceId,
    title: doc.title,
  };
}

async function openMarkdownTab({ sender, title, webPreferences, htmlPath, payload } = {}) {
  const workspace = resolveWorkspaceForSender(sender);
  if (!workspace || !isUsableWindow(workspace.window)) return null;
  const targetFilePath = typeof payload?.filePath === 'string' && payload.filePath ? payload.filePath : null;
  const existing = findExistingViewerDocument(workspace, 'markdown', targetFilePath);
  if (existing) {
    existing.focus();
    return {
      reused: true,
      documentId: existing.id,
      contextId: existing.contextId,
      workspaceId: workspace.workspaceId,
      title: existing.title,
    };
  }
  const activeHandle =
    (workspace.activeViewId && viewHandles.get(workspace.activeViewId)) ||
    (workspace.viewIds[0] && viewHandles.get(workspace.viewIds[0])) ||
    null;
  const source = activeHandle && !activeHandle.isDestroyed() ? activeHandle : { workspace, source: { windowId: null } };
  const view = new WebContentsView({ webPreferences });
  const explicitTitle = title || payload?.title || payload?.fileName || null;
  const doc = createDocument(source, view, explicitTitle || 'Markdown Viewer', 'markdown', workspace.restoreMenu);
  doc.markdownContent = typeof payload?.content === 'string' ? payload.content : '';
  doc.filePath = targetFilePath;
  doc.fileName = typeof payload?.fileName === 'string' && payload.fileName ? payload.fileName : null;
  doc.webContents.once('did-finish-load', () => {
    if (!doc.isDestroyed()) {
      doc.webContents.send('load-markdown', payload);
    }
  });
  await doc.loadFile(htmlPath);
  if (explicitTitle && doc.title === 'Markdown Viewer') {
    doc.title = explicitTitle;
  }
  doc.focus();
  return {
    reused: false,
    documentId: doc.id,
    contextId: doc.contextId,
    workspaceId: workspace.workspaceId,
    title: doc.title,
  };
}

// A detached Settings document still belongs to its original workspace.
function settingsForWorkspace(home, except) {
  for (const workspace of workspaces.values()) {
    for (const doc of workspace.documents.values()) {
      if (doc !== except && doc.kind === 'settings' && !doc.isDestroyed() &&
          (doc.home === home || doc.workspace === home)) return doc;
    }
  }
}

function settingsForSender(sender) {
  for (const workspace of workspaces.values()) {
    const doc = workspace.documents.get(sender.id);
    if (doc?.kind === 'settings' && doc.webContents === sender) return doc;
  }
}

async function openSettingsDocument(sender, request) {
  const handle = [...viewHandles.values()].find(item => item.webContents === sender && !item.isDestroyed());
  const home = getWorkspaceForHandle(handle);
  if (!home) return false;
  let doc = settingsForWorkspace(home);
  if (!doc) {
    const view = new WebContentsView({ webPreferences: createSecureWebPreferences() });
    view.setBackgroundColor('#ffffff');
    doc = createDocument(handle, view, 'Settings', 'settings', home.restoreMenu);
    doc.home = home;
    if (isUsableWindow(home.window)) {
      const contentBounds = getContentBounds(home.window);
      const chatSplit = getWorkspaceChatSplitBounds(contentBounds, home);
      view.setBounds(chatSplit?.genomeBounds || contentBounds);
    }
    doc.ready = false;
    doc.markReady = () => {
      if (doc.ready) return;
      doc.ready = true;
      clearTimeout(doc.readyTimer);
      doc.resolveReady?.();
    };
    doc.readyPromise = new Promise(resolve => {
      doc.resolveReady = resolve;
      doc.readyTimer = setTimeout(() => doc.markReady(), 5000);
    });
    doc.once('closed', () => {
      doc.markReady();
      if (!doc.source.isDestroyed()) doc.source.webContents.send('settings-document:event', 'host', null);
    });
    doc.close = () => {
      if (!doc.isDestroyed()) {
        doc.focus();
        doc.webContents.send('settings-document:event', 'close');
      }
    };
    doc.loading = doc.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), {
      query: { settingsDocument: '1' },
    }).catch(error => {
      doc.markReady();
      if (!doc.isDestroyed()) doc.destroy();
      throw error;
    });
  }
  if (doc.source !== handle) {
    if (!doc.source.isDestroyed()) doc.source.webContents.send('settings-document:event', 'host', null);
    doc.source = handle;
    if (doc.currentPane) sender.send('settings-document:event', 'host', doc.currentPane);
  }
  await doc.loading;
  if (doc.isDestroyed()) return false;
  doc.webContents.send('settings-document:event', 'open', { ...request, target: handle.windowId });
  if (!doc.ready) await doc.readyPromise;
  if (!doc.isDestroyed()) doc.focus();
  return true;
}

function getToolDocuments() {
  return [...workspaces.values()].flatMap(workspace => [...workspace.documents.values()])
    .filter(doc => !doc.isDestroyed() && ['project', 'circos', 'knowledge', 'protocol', 'skills'].includes(doc.kind));
}


function layoutWorkspace(workspaceOrId) {
  const workspace = typeof workspaceOrId === 'string' ? workspaces.get(workspaceOrId) : workspaceOrId;
  if (!workspace || !isUsableWindow(workspace.window)) return;

  const contentBounds = getContentBounds(workspace.window);
  const activeDocument = workspace.documents.get(workspace.activeDocumentId);

  if (isReaderKind(activeDocument?.kind)) {
    contentBounds.y += READER_BAR_HEIGHT;
    contentBounds.height = Math.max(0, contentBounds.height - READER_BAR_HEIGHT);
  }

  // Lay out DevTools on the far right (or bottom on narrow windows) first,
  // then split the remaining area between the selected tab and Workspace ChatBox.
  const activeTarget = getActiveInspectableTarget(workspace);
  const showActiveDevTools = shouldShowDevToolsForHandle(activeTarget);
  const split = showActiveDevTools ? getDevToolsSplitBounds(contentBounds, activeTarget) : null;
  const appAreaBounds = split?.appBounds || contentBounds;
  const devToolsBounds = split?.devToolsBounds || null;
  const splitterBounds = split?.splitterBounds || null;
  workspace.currentDevToolsSplit = split;

  const chatSplit = getWorkspaceChatSplitBounds(appAreaBounds, workspace);
  const genomeBounds = chatSplit?.genomeBounds || appAreaBounds;
  workspace.currentChatSplit = chatSplit;

  for (const doc of workspace.documents.values()) {
    const isActiveDoc = doc === activeDocument;
    doc.view.setVisible(isActiveDoc);
    if (!doc.devToolsView || doc.devToolsView.webContents.isDestroyed()) continue;
    if (isActiveDoc && showActiveDevTools && devToolsBounds) {
      doc.devToolsView.setBounds(devToolsBounds);
      doc.devToolsView.setVisible(true);
      workspace.window.contentView.addChildView(doc.devToolsView);
    } else {
      doc.devToolsView.setVisible(false);
    }
  }
  if (activeDocument) {
    activeDocument.view.setBounds(genomeBounds);
    workspace.window.contentView.addChildView(activeDocument.view);
  }

  for (const windowId of workspace.viewIds) {
    const handle = viewHandles.get(windowId);
    if (!handle || handle.isDestroyed()) continue;
    const isActive = !activeDocument && windowId === workspace.activeViewId;
    handle.view.setBounds(isActive ? genomeBounds : appAreaBounds);
    handle.view.setVisible(isActive);

    if (!handle.devToolsView || handle.devToolsView.webContents.isDestroyed()) continue;
    if (isActive && showActiveDevTools && devToolsBounds) {
      handle.devToolsView.setBounds(devToolsBounds);
      handle.devToolsView.setVisible(true);
      workspace.window.contentView.addChildView(handle.devToolsView);
    } else {
      handle.devToolsView.setVisible(false);
    }
  }

  if (workspace.chatView && !workspace.chatView.webContents.isDestroyed()) {
    if (workspace.chatDetached) {
      layoutDetachedChatWindow(workspace);
    } else if (chatSplit) {
      workspace.chatView.setBounds(chatSplit.chatBounds);
      workspace.chatView.setVisible(true);
      workspace.window.contentView.addChildView(workspace.chatView);
    } else {
      workspace.chatView.setVisible(false);
    }
  }

  if (workspace.chatSplitterView && !workspace.chatSplitterView.webContents.isDestroyed()) {
    if (chatSplit) {
      const splitterEventBounds = workspace.chatDragState ? appAreaBounds : chatSplit.splitterBounds;
      workspace.chatSplitterView.setBounds(splitterEventBounds);
      workspace.chatSplitterView.setVisible(true);
      workspace.window.contentView.addChildView(workspace.chatSplitterView);
    } else {
      workspace.chatSplitterView.setVisible(false);
      setChatSplitterActive(workspace, false);
      workspace.chatDragState = null;
    }
  }

  if (workspace.devToolsSplitterView && !workspace.devToolsSplitterView.webContents.isDestroyed()) {
    if (showActiveDevTools && splitterBounds) {
      const splitterEventBounds = workspace.devToolsDragState ? contentBounds : splitterBounds;
      workspace.devToolsSplitterView.setBounds(splitterEventBounds);
      workspace.devToolsSplitterView.setVisible(true);
      updateDevToolsSplitterLine(workspace, split);
      if (workspace.devToolsSplitterLineView) {
        workspace.window.contentView.addChildView(workspace.devToolsSplitterLineView);
      }
      workspace.window.contentView.addChildView(workspace.devToolsSplitterView);
    } else {
      workspace.devToolsSplitterView.setVisible(false);
      if (workspace.devToolsSplitterLineView) {
        workspace.devToolsSplitterLineView.setVisible(false);
      }
      workspace.devToolsDragState = null;
    }
  }
}

function clearScheduledLayout(workspace) {
  if (!workspace?.layoutRetryTimers) return;
  for (const timer of workspace.layoutRetryTimers) {
    clearTimeout(timer);
  }
  workspace.layoutRetryTimers = [];
}

function scheduleLayoutWorkspace(workspaceOrId, options = {}) {
  const workspace = typeof workspaceOrId === 'string' ? workspaces.get(workspaceOrId) : workspaceOrId;
  if (!workspace || !isUsableWindow(workspace.window)) return;

  clearScheduledLayout(workspace);

  if (options.immediate !== false) {
    layoutWorkspace(workspace);
  }

  // Linux window managers can emit maximize before Electron reports the final content bounds.
  workspace.layoutRetryTimers = WINDOW_LAYOUT_RETRY_DELAYS_MS.map(delay =>
    setTimeout(() => {
      if (!workspace || !isUsableWindow(workspace.window)) return;
      layoutWorkspace(workspace);
      if (delay === WINDOW_LAYOUT_RETRY_DELAYS_MS[WINDOW_LAYOUT_RETRY_DELAYS_MS.length - 1]) {
        workspace.layoutRetryTimers = [];
      }
    }, delay)
  );
}

function isActiveDevToolsOpen(workspace) {
  const activeTarget = getActiveInspectableTarget(workspace);
  if (!activeTarget) return false;
  return !!(
    activeTarget.isDevToolsPanelOpen ||
    (!activeTarget.webContents.isDestroyed() &&
      typeof activeTarget.webContents.isDevToolsOpened === 'function' &&
      activeTarget.webContents.isDevToolsOpened())
  );
}

function getActiveDevToolsErrorCount(workspace) {
  const activeTarget = getActiveInspectableTarget(workspace);
  if (!activeTarget) return 0;
  return activeTarget.errorCount || 0;
}

function notifyHostDevToolsState(workspaceOrId) {
  const workspace =
    typeof workspaceOrId === 'string' ? workspaces.get(workspaceOrId) : workspaceOrId;
  if (!workspace || !isUsableWindow(workspace.window)) return;
  workspace.window.webContents.send('workspace-devtools:state-updated', {
    devToolsOpen: isActiveDevToolsOpen(workspace),
    devToolsErrorCount: getActiveDevToolsErrorCount(workspace),
  });
}

function sendHostSnapshot(handle, snapshot) {
  const hostWindow = handle?.getNativeWindow();
  if (!isUsableWindow(hostWindow)) return;
  const workspace = getWorkspaceForHandle(handle);
  // Workspace Chat lists tabs in viewIds order. Keep it aligned with the
  // visible strip after a move, without dropping views still initializing.
  if (workspace && snapshot?.tabs?.length === workspace.viewIds.length) {
    const ordered = snapshot.tabs.map(tab => tab.windowId);
    if (workspace.viewIds.every(id => ordered.includes(id))) workspace.viewIds = ordered;
  }
  const enriched = workspace
    ? {
        ...snapshot,
        chatVisible: !!workspace.chatVisible,
        chatDetached: !!workspace.chatDetached,
        chatWidth: workspace.chatWidth || CHAT_DEFAULT_WIDTH,
        devToolsOpen: isActiveDevToolsOpen(workspace),
        devToolsErrorCount: getActiveDevToolsErrorCount(workspace),
      }
    : snapshot;
  hostWindow.webContents.send('window-tabs-updated', enriched);
  notifyWorkspaceChatViewsChanged(workspace);
}

function notifyWorkspaceChatViewsChanged(workspace) {
  // Each ChatBox lists all workspaces. Keep focus and layout local to the recipient.
  for (const other of workspaces.values()) {
    if (other !== workspace) notifyChatInventory(other);
  }
  notifyChatInventory(workspace);
}

function notifyChatInventory(workspace) {
  if (!workspace || !workspace.chatView || workspace.chatView.webContents.isDestroyed()) return;
  try {
    const activeContext = describeActiveContext(workspace, getViewHandle);
    workspace.chatView.webContents.send('workspace-chat:windows-updated', {
      workspaceId: workspace.workspaceId,
      activeWindowId: activeContext.contextId,
      activeContext,
      viewIds: [...workspace.viewIds],
      chatVisible: !!workspace.chatVisible,
      chatDetached: !!workspace.chatDetached,
      chatWidth: workspace.chatWidth || CHAT_DEFAULT_WIDTH,
    });
  } catch (error) {
    console.warn('[WorkspaceHost] Failed to notify workspace chat of window changes:', error.message);
  }
}

function notifyWorkspaceChatVisibilityChanged(workspace) {
  if (!workspace || !isUsableWindow(workspace.window)) return;
  const payload = {
    workspaceId: workspace.workspaceId,
    chatVisible: !!workspace.chatVisible,
    chatDetached: !!workspace.chatDetached,
    chatSide: workspace.chatSide,
    chatWidth: workspace.chatWidth || CHAT_DEFAULT_WIDTH,
  };
  try {
    workspace.window.webContents.send('workspace-chat:state-updated', payload);
  } catch (_) {}
  if (workspace.chatView && !workspace.chatView.webContents.isDestroyed()) {
    try {
      workspace.chatView.webContents.send('workspace-chat:state-updated', payload);
    } catch (_) {}
  }
  for (const windowId of workspace.viewIds) {
    const handle = viewHandles.get(windowId);
    if (handle && !handle.isDestroyed()) {
      try {
        handle.webContents.send('workspace-chat:state-updated', payload);
      } catch (_) {}
    }
  }
}

function createChatSplitterView(workspace) {
  const splitterView = new WebContentsView({
    webPreferences: createSecureWebPreferences(),
  });
  splitterView.setBackgroundColor('#00000000');
  splitterView.setVisible(false);
  splitterView.webContents.loadURL(`data:text/html;charset=utf-8,${DEVTOOLS_SPLITTER_HTML}`);
  splitterView.webContents.on('before-mouse-event', (event, mouse) => {
    if (!workspace.chatDragState) {
      if (mouse.type === 'mouseLeave') setChatSplitterActive(workspace, false);
      if (['mouseEnter', 'mouseMove', 'mouseDown'].includes(mouse.type)) {
        setChatSplitterActive(workspace, true);
      }
    }
    if (mouse.type === 'mouseDown' && mouse.button === 'left') {
      event.preventDefault();
      startChatSplitterDrag(workspace, mouse);
      return;
    }

    if (!workspace.chatDragState) return;
    event.preventDefault();

    if (mouse.type === 'mouseMove') {
      updateChatSplitterDrag(workspace, mouse);
    } else if (mouse.type === 'mouseUp') {
      updateChatSplitterDrag(workspace, mouse);
      const point = getChatMouseContentPoint(workspace, mouse);
      finishChatSplitterDrag(workspace);
      const bounds = workspace.currentChatSplit?.splitterBounds;
      setChatSplitterActive(workspace, Boolean(bounds && point.x >= bounds.x && point.x < bounds.x + bounds.width));
    }
  });
  return splitterView;
}

// The transparent hit area spans both panes. ChatBox paints the line using its live theme.
function setChatSplitterActive(workspace, active) {
  if (workspace.chatSplitterActive === active) return;
  workspace.chatSplitterActive = active;
  const contents = workspace.chatView?.webContents;
  if (contents && !contents.isDestroyed()) {
    contents.send('workspace-chat:splitter-active', active);
  }
}

function getChatMouseContentPoint(workspace, mouse = {}) {
  const eventBounds = workspace?.chatSplitterView?.getBounds?.() || { x: 0, y: 0 };
  return {
    x: eventBounds.x + Number(mouse.x || 0),
    y: eventBounds.y + Number(mouse.y || 0),
  };
}

function startChatSplitterDrag(workspace, mouse) {
  const split = workspace?.currentChatSplit;
  if (!workspace || !split) return;
  const point = getChatMouseContentPoint(workspace, mouse);
  workspace.chatDragState = {
    startWidth: split.chatBounds.width,
    startX: point.x,
  };
  layoutWorkspace(workspace);
}

function updateChatSplitterDrag(workspace, mouse) {
  if (!workspace || !workspace.chatDragState) return;
  const contentBounds = getContentBounds(workspace.window);
  const appAreaBounds = workspace.currentDevToolsSplit?.appBounds || contentBounds;
  const point = getChatMouseContentPoint(workspace, mouse);
  const maxWidth = Math.max(CHAT_MIN_WIDTH, Math.min(CHAT_MAX_WIDTH, appAreaBounds.width - CHAT_MIN_GENOME_WIDTH));
  const delta = point.x - workspace.chatDragState.startX;
  workspace.chatWidth = clamp(
    Math.round(workspace.chatDragState.startWidth + (workspace.chatSide === 'left' ? delta : -delta)),
    CHAT_MIN_WIDTH,
    maxWidth
  );
  layoutWorkspace(workspace);
}

function finishChatSplitterDrag(workspace) {
  if (!workspace || !workspace.chatDragState) return;
  workspace.chatDragState = null;
  layoutWorkspace(workspace);
  notifyWorkspaceChatVisibilityChanged(workspace);
}

function ensureWorkspaceChatView(workspace) {
  if (!workspace || !isUsableWindow(workspace.window)) return null;
  if (workspace.chatView && !workspace.chatView.webContents.isDestroyed()) {
    return workspace.chatView;
  }

  const chatView = new WebContentsView({
    webPreferences: createSecureWebPreferences(),
  });
  chatView.setVisible(false);
  workspace.chatView = chatView;
  workspace.agentReady = false;
  chatView.webContents.on('did-start-navigation', details => {
    if (details.isMainFrame && !details.isSameDocument) workspace.agentReady = false;
  });

  if (!workspace.chatSplitterView || workspace.chatSplitterView.webContents.isDestroyed()) {
    workspace.chatSplitterView = createChatSplitterView(workspace);
    workspace.window.contentView.addChildView(workspace.chatSplitterView);
  }

  workspace.window.contentView.addChildView(chatView);

  const chatHtmlPath = path.join(__dirname, '..', 'renderer/workspace-chat.html');
  chatView.webContents.loadFile(chatHtmlPath, {
    query: {
      workspaceChat: '1',
      workspaceId: workspace.workspaceId,
      windowId: workspace.workspaceId,
    },
  });

  chatView.webContents.once('did-finish-load', () => {
    notifyWorkspaceChatViewsChanged(workspace);
    notifyWorkspaceChatVisibilityChanged(workspace);
  });

  attachWorkspaceToggleShortcuts(chatView.webContents, () => workspace);

  const executeChatEditCommand = command => {
    if (chatView.webContents.isDestroyed()) return;
    const fallback = () => {
      if (chatView.webContents.isDestroyed() || typeof chatView.webContents[command] !== 'function') return;
      chatView.webContents[command]();
    };
    if ((command === 'copy' || command === 'selectAll') && typeof chatView.webContents.executeJavaScript === 'function') {
      chatView.webContents
        .executeJavaScript(
          `Promise.resolve(window.handleWorkspaceChatEditCommand?.(${JSON.stringify(command)})).then(result => result === true)`,
          true
        )
        .then(handled => {
          if (!handled) fallback();
        })
        .catch(fallback);
      return;
    }
    fallback();
  };

  chatView.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const primary = process.platform === 'darwin' ? input.meta && !input.control : input.control && !input.meta;
    if (!primary || input.alt) return;
    let key = String(input.key || '').toLowerCase();
    if (!/^[a-z]$/.test(key)) {
      const codeMatch = /^Key([A-Z])$/.exec(String(input.code || ''));
      if (codeMatch) key = codeMatch[1].toLowerCase();
    }
    if (key === 'c' && !input.shift) {
      event.preventDefault();
      executeChatEditCommand('copy');
    } else if (key === 'v' && !input.shift) {
      event.preventDefault();
      executeChatEditCommand('paste');
    } else if (key === 'a' && !input.shift) {
      event.preventDefault();
      executeChatEditCommand('selectAll');
    } else if (key === 'x' && !input.shift) {
      event.preventDefault();
      executeChatEditCommand('cut');
    } else if (key === 'z') {
      event.preventDefault();
      executeChatEditCommand(input.shift ? 'redo' : 'undo');
    } else if (key === 'y' && process.platform !== 'darwin' && !input.shift) {
      event.preventDefault();
      executeChatEditCommand('redo');
    }
  });

  chatView.webContents.on('context-menu', (_event, params = {}) => {
    if (typeof Menu?.buildFromTemplate !== 'function') return;
    const template = [];
    if (params.isEditable) {
      template.push(
        { label: 'Cut', enabled: Boolean(params.editFlags?.canCut), click: () => chatView.webContents.cut?.() },
        { label: 'Copy', enabled: Boolean(params.editFlags?.canCopy), click: () => chatView.webContents.copy?.() },
        { label: 'Paste', enabled: Boolean(params.editFlags?.canPaste), click: () => chatView.webContents.paste?.() },
        { type: 'separator' },
        {
          label: 'Select All',
          enabled: Boolean(params.editFlags?.canSelectAll),
          click: () => chatView.webContents.selectAll?.(),
        }
      );
    } else if (params.selectionText) {
      template.push({ label: 'Copy', click: () => chatView.webContents.copy?.() });
    }
    if (template.length > 0) {
      const popupWindow =
        workspace.chatDetached && isUsableWindow(workspace.chatWindow) ? workspace.chatWindow : workspace.window;
      Menu.buildFromTemplate(template).popup({ window: popupWindow });
    }
  });

  chatView.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error(
      `[WorkspaceHost] Workspace chat ${workspace.workspaceId} failed to load (${errorCode}): ${errorDescription} [${validatedURL}]`
    );
  });

  chatView.webContents.on('render-process-gone', (_event, details) => {
    console.error(
      `[WorkspaceHost] Workspace chat ${workspace.workspaceId} render process gone: ${details.reason} (exitCode ${details.exitCode})`
    );
  });

  return chatView;
}

function resolveWorkspaceTarget(workspaceOrHostOrWindowId) {
  if (!workspaceOrHostOrWindowId) return null;
  if (typeof workspaceOrHostOrWindowId === 'string') {
    return workspaces.get(workspaceOrHostOrWindowId) || getWorkspaceForWindowId(workspaceOrHostOrWindowId);
  }
  if (workspaceOrHostOrWindowId.workspaceId && workspaces.has(workspaceOrHostOrWindowId.workspaceId)) {
    return workspaces.get(workspaceOrHostOrWindowId.workspaceId);
  }
  return getWorkspaceForHost(getNativeWindow(workspaceOrHostOrWindowId));
}

function createWorkspaceChatWindow(workspace) {
  const hostBounds = isUsableWindow(workspace.window) ? workspace.window.getBounds() : null;
  const savedBounds = workspace.chatWindowBounds;
  const defaultWidth = Math.max(CHAT_DETACHED_DEFAULT_WIDTH, workspace.chatWidth || CHAT_DEFAULT_WIDTH);
  const defaultHeight = hostBounds
    ? clamp(Math.round(hostBounds.height * 0.92), CHAT_DETACHED_MIN_HEIGHT, 900)
    : CHAT_DETACHED_DEFAULT_HEIGHT;

  const windowOptions = {
    width: savedBounds?.width || defaultWidth,
    height: savedBounds?.height || defaultHeight,
    minWidth: CHAT_MIN_WIDTH,
    minHeight: CHAT_DETACHED_MIN_HEIGHT,
    title: 'CodeXomics Workspace AI',
    ...getDetachedChatTitleBarOptions(),
    icon: path.join(__dirname, '../assets/icon.png'),
    webPreferences: createSecureWebPreferences(),
    show: false,
  };

  if (Number.isFinite(savedBounds?.x) && Number.isFinite(savedBounds?.y)) {
    windowOptions.x = Math.round(savedBounds.x);
    windowOptions.y = Math.round(savedBounds.y);
  } else if (hostBounds) {
    windowOptions.x = Math.round(hostBounds.x + Math.max(40, hostBounds.width - defaultWidth + 24));
    windowOptions.y = Math.round(hostBounds.y + 32);
  }

  const chatWindow = new BrowserWindow(windowOptions);
  if (process.platform !== 'darwin' && typeof chatWindow.setMenuBarVisibility === 'function') {
    chatWindow.setMenuBarVisibility(false);
  }
  const updateBounds = () => {
    if (!isUsableWindow(chatWindow)) return;
    workspace.chatWindowBounds = chatWindow.getBounds();
    layoutDetachedChatWindow(workspace);
  };

  chatWindow.on('resize', updateBounds);
  chatWindow.on('move', () => {
    if (isUsableWindow(chatWindow)) {
      workspace.chatWindowBounds = chatWindow.getBounds();
    }
  });
  chatWindow.on('maximize', () => layoutDetachedChatWindow(workspace));
  chatWindow.on('unmaximize', () => layoutDetachedChatWindow(workspace));
  chatWindow.on('restore', () => layoutDetachedChatWindow(workspace));
  chatWindow.on('enter-full-screen', () => layoutDetachedChatWindow(workspace));
  chatWindow.on('leave-full-screen', () => layoutDetachedChatWindow(workspace));
  chatWindow.on('focus', () => {
    if (workspace.chatView && !workspace.chatView.webContents.isDestroyed()) {
      workspace.chatView.webContents.focus();
    }
  });

  chatWindow.on('close', event => {
    if (isAppQuitting || workspace._closingHostWindow || chatWindow.__codexomicsClosingForDock) {
      return;
    }
    event.preventDefault();
    setWorkspaceChatVisible(workspace, false);
  });

  chatWindow.on('closed', () => {
    if (workspace.chatWindow === chatWindow) {
      workspace.chatWindow = null;
    }
    if (!chatWindow.__codexomicsClosingForDock && !workspace._closingHostWindow && !isAppQuitting) {
      workspace.chatDetached = false;
      workspace.chatVisible = false;
      if (workspace.chatView && !workspace.chatView.webContents.isDestroyed() && isUsableWindow(workspace.window)) {
        try {
          workspace.window.contentView.addChildView(workspace.chatView);
          workspace.chatView.setVisible(false);
        } catch (_) {}
      }
      layoutWorkspace(workspace);
      notifyWorkspaceChatVisibilityChanged(workspace);
    }
  });

  return chatWindow;
}

function attachChatViewToDetachedWindow(workspace, options = {}) {
  const chatView = ensureWorkspaceChatView(workspace);
  if (!chatView) return null;

  try {
    workspace.window.contentView.removeChildView(chatView);
  } catch (_) {}

  workspace.chatDragState = null;
  setChatSplitterActive(workspace, false);

  const chatWindow = isUsableWindow(workspace.chatWindow) ? workspace.chatWindow : createWorkspaceChatWindow(workspace);
  workspace.chatWindow = chatWindow;
  workspace.chatDetached = true;
  workspace.chatVisible = true;

  chatWindow.contentView.addChildView(chatView);
  layoutDetachedChatWindow(workspace);
  layoutWorkspace(workspace);

  if (typeof chatWindow.isMinimized === 'function' && chatWindow.isMinimized()) {
    chatWindow.restore?.();
  }
  chatWindow.show();
  if (options.focus !== false) {
    chatWindow.focus?.();
    if (!chatView.webContents.isDestroyed()) {
      chatView.webContents.focus();
    }
  }

  return chatWindow;
}

function setWorkspaceChatDetached(target, detached, options = {}) {
  const workspace = resolveWorkspaceTarget(target);
  if (!workspace || !isUsableWindow(workspace.window)) {
    return { success: false, error: 'Workspace host is not available' };
  }

  const nextDetached = Boolean(detached);

  if (nextDetached) {
    if (workspace.chatDetached && isUsableWindow(workspace.chatWindow)) {
      workspace.chatVisible = true;
      layoutDetachedChatWindow(workspace);
      if (typeof workspace.chatWindow.isMinimized === 'function' && workspace.chatWindow.isMinimized()) {
        workspace.chatWindow.restore?.();
      }
      workspace.chatWindow.show();
      if (options.focus !== false) {
        workspace.chatWindow.focus?.();
        if (workspace.chatView && !workspace.chatView.webContents.isDestroyed()) {
          workspace.chatView.webContents.focus();
        }
      }
      notifyWorkspaceChatVisibilityChanged(workspace);
      return {
        success: true,
        workspaceId: workspace.workspaceId,
        chatVisible: workspace.chatVisible,
        chatDetached: true,
        chatWidth: workspace.chatWidth || CHAT_DEFAULT_WIDTH,
      };
    }

    attachChatViewToDetachedWindow(workspace, options);
    notifyWorkspaceChatVisibilityChanged(workspace);
    return {
      success: true,
      workspaceId: workspace.workspaceId,
      chatVisible: workspace.chatVisible,
      chatDetached: true,
      chatWidth: workspace.chatWidth || CHAT_DEFAULT_WIDTH,
    };
  }

  // Dock back into the workspace host window
  const existingChatWindow = workspace.chatWindow;
  if (isUsableWindow(existingChatWindow)) {
    workspace.chatWindowBounds = existingChatWindow.getBounds();
    if (workspace.chatView && !workspace.chatView.webContents.isDestroyed()) {
      try {
        existingChatWindow.contentView.removeChildView(workspace.chatView);
      } catch (_) {}
    }
  }

  workspace.chatDetached = false;
  workspace.chatWindow = null;

  if (isUsableWindow(existingChatWindow)) {
    existingChatWindow.__codexomicsClosingForDock = true;
    existingChatWindow.close();
  }

  const nextVisible = options.visible !== undefined ? Boolean(options.visible) : true;
  if (nextVisible) {
    ensureWorkspaceChatView(workspace);
  }
  workspace.chatVisible = nextVisible;

  if (workspace.chatView && !workspace.chatView.webContents.isDestroyed()) {
    workspace.window.contentView.addChildView(workspace.chatView);
  }

  scheduleLayoutWorkspace(workspace);
  notifyWorkspaceChatVisibilityChanged(workspace);

  if (nextVisible && options.focus !== false) {
    if (typeof workspace.window.isMinimized === 'function' && workspace.window.isMinimized()) {
      workspace.window.restore?.();
    }
    workspace.window.show?.();
    workspace.window.focus?.();
    if (workspace.chatView && !workspace.chatView.webContents.isDestroyed()) {
      workspace.chatView.webContents.focus();
    }
  }

  return {
    success: true,
    workspaceId: workspace.workspaceId,
    chatVisible: workspace.chatVisible,
    chatDetached: false,
    chatWidth: workspace.chatWidth || CHAT_DEFAULT_WIDTH,
  };
}

function toggleWorkspaceChatDetached(target, options = {}) {
  const workspace = resolveWorkspaceTarget(target);
  if (!workspace || !isUsableWindow(workspace.window)) {
    return { success: false, error: 'Workspace host is not available' };
  }
  return setWorkspaceChatDetached(workspace, !workspace.chatDetached, options);
}

function setWorkspaceChatVisible(target, visible, options = {}) {
  const workspace = resolveWorkspaceTarget(target);
  if (!workspace || !isUsableWindow(workspace.window)) {
    return { success: false, error: 'Workspace host is not available' };
  }

  if (Number.isFinite(options.width) && options.width > 0) {
    workspace.chatWidth = clamp(Math.round(options.width), CHAT_MIN_WIDTH, CHAT_MAX_WIDTH);
  }

  const nextVisible = Boolean(visible);
  if (nextVisible) {
    ensureWorkspaceChatView(workspace);
  }
  workspace.chatVisible = nextVisible;

  if (workspace.chatDetached) {
    if (nextVisible) {
      if (!isUsableWindow(workspace.chatWindow)) {
        attachChatViewToDetachedWindow(workspace, options);
      } else {
        layoutDetachedChatWindow(workspace);
        if (typeof workspace.chatWindow.isMinimized === 'function' && workspace.chatWindow.isMinimized()) {
          workspace.chatWindow.restore?.();
        }
        workspace.chatWindow.show();
        if (options.focus !== false) {
          workspace.chatWindow.focus?.();
          if (workspace.chatView && !workspace.chatView.webContents.isDestroyed()) {
            workspace.chatView.webContents.focus();
          }
        }
      }
    } else if (isUsableWindow(workspace.chatWindow)) {
      workspace.chatWindowBounds = workspace.chatWindow.getBounds();
      workspace.chatWindow.hide();
    }
    notifyWorkspaceChatVisibilityChanged(workspace);
    return {
      success: true,
      workspaceId: workspace.workspaceId,
      chatVisible: workspace.chatVisible,
      chatDetached: true,
      chatWidth: workspace.chatWidth || CHAT_DEFAULT_WIDTH,
    };
  }

  layoutWorkspace(workspace);
  notifyWorkspaceChatVisibilityChanged(workspace);

  if (nextVisible && options.focus !== false && workspace.chatView && !workspace.chatView.webContents.isDestroyed()) {
    workspace.chatView.webContents.focus();
  }

  return {
    success: true,
    workspaceId: workspace.workspaceId,
    chatVisible: workspace.chatVisible,
    chatDetached: false,
    chatWidth: workspace.chatWidth || CHAT_DEFAULT_WIDTH,
  };
}

function toggleWorkspaceChat(target, options = {}) {
  const workspace = resolveWorkspaceTarget(target);
  if (!workspace || !isUsableWindow(workspace.window)) {
    return { success: false, error: 'Workspace host is not available' };
  }
  return setWorkspaceChatVisible(workspace, !workspace.chatVisible, options);
}

function setWorkspaceChatSide(target, side, { dock = false } = {}) {
  const workspace = resolveWorkspaceTarget(target);
  if (!workspace || !isUsableWindow(workspace.window) || !['left', 'right'].includes(side)) {
    return { success: false, error: 'Invalid workspace or ChatBox side' };
  }
  workspace.chatSide = side;
  if (dock && workspace.chatDetached) {
    // Move the same ChatBox instance back without changing visibility or stealing focus.
    setWorkspaceChatDetached(workspace, false, { visible: workspace.chatVisible, focus: false });
  } else {
    layoutWorkspace(workspace);
    notifyWorkspaceChatVisibilityChanged(workspace);
  }
  return { success: true, chatSide: workspace.chatSide, chatDetached: !!workspace.chatDetached };
}

function setWorkspaceChatWidth(target, width) {
  const workspace = resolveWorkspaceTarget(target);
  if (!workspace || !isUsableWindow(workspace.window)) {
    return { success: false, error: 'Workspace host is not available' };
  }
  if (!Number.isFinite(width) || width <= 0) {
    return { success: false, error: 'Invalid chat width' };
  }
  workspace.chatWidth = clamp(Math.round(width), CHAT_MIN_WIDTH, CHAT_MAX_WIDTH);
  layoutWorkspace(workspace);
  notifyWorkspaceChatVisibilityChanged(workspace);
  return {
    success: true,
    workspaceId: workspace.workspaceId,
    chatVisible: !!workspace.chatVisible,
    chatWidth: workspace.chatWidth,
  };
}

function getWorkspaceChatState(target) {
  const workspace = resolveWorkspaceTarget(target);
  if (!workspace || !isUsableWindow(workspace.window)) {
    return null;
  }
  const activeContext = describeActiveContext(workspace, getViewHandle);
  return {
    workspaceId: workspace.workspaceId,
    activeWindowId: activeContext.contextId,
    activeContext,
    viewIds: [...workspace.viewIds],
    chatVisible: !!workspace.chatVisible,
    chatDetached: !!workspace.chatDetached,
    chatWidth: workspace.chatWidth || CHAT_DEFAULT_WIDTH,
  };
}

function createDevToolsSplitterView(workspace) {
  const splitterView = new WebContentsView({
    webPreferences: createSecureWebPreferences(),
  });
  splitterView.setBackgroundColor('#00000000');
  splitterView.setVisible(false);
  splitterView.webContents.loadURL(`data:text/html;charset=utf-8,${DEVTOOLS_SPLITTER_HTML}`);
  splitterView.webContents.on('before-mouse-event', (event, mouse) => {
    if (mouse.type === 'mouseDown' && mouse.button === 'left') {
      event.preventDefault();
      startDevToolsSplitterDrag(workspace, mouse);
      return;
    }

    if (!workspace.devToolsDragState) return;
    event.preventDefault();

    if (mouse.type === 'mouseMove') {
      updateDevToolsSplitterDrag(workspace, mouse);
    } else if (mouse.type === 'mouseUp') {
      updateDevToolsSplitterDrag(workspace, mouse);
      finishDevToolsSplitterDrag(workspace);
    }
  });
  return splitterView;
}

function createDevToolsSplitterLineView() {
  const lineView = new View();
  lineView.setBackgroundColor('#111');
  lineView.setVisible(false);
  return lineView;
}

function getActiveDevToolsHandle(workspace) {
  if (!workspace) return null;
  const target = getActiveInspectableTarget(workspace);
  return shouldShowDevToolsForHandle(target) ? target : null;
}

function getDevToolsDragLimits(contentBounds, orientation) {
  if (orientation === 'right') {
    return {
      min: DEVTOOLS_RIGHT_MIN_WIDTH,
      max: Math.min(DEVTOOLS_RIGHT_MAX_WIDTH, contentBounds.width - DEVTOOLS_MIN_APP_WIDTH - DEVTOOLS_SPLITTER_SIZE),
    };
  }

  return {
    min: DEVTOOLS_BOTTOM_MIN_HEIGHT,
    max: Math.max(
      160,
      Math.min(DEVTOOLS_BOTTOM_MAX_HEIGHT, contentBounds.height - DEVTOOLS_MIN_APP_HEIGHT - DEVTOOLS_SPLITTER_SIZE)
    ),
  };
}

function updateDevToolsSplitterLine(workspace, split) {
  const lineView = workspace?.devToolsSplitterLineView;
  if (!lineView || !split?.splitterBounds) return;

  if (split.orientation === 'right') {
    lineView.setBounds({
      x: split.splitterBounds.x + Math.floor(DEVTOOLS_SPLITTER_SIZE / 2),
      y: split.splitterBounds.y,
      width: 1,
      height: split.splitterBounds.height,
    });
  } else {
    lineView.setBounds({
      x: split.splitterBounds.x,
      y: split.splitterBounds.y + Math.floor(DEVTOOLS_SPLITTER_SIZE / 2),
      width: split.splitterBounds.width,
      height: 1,
    });
  }

  lineView.setVisible(true);
}

function getMouseContentPoint(workspace, mouse = {}) {
  const eventBounds = workspace?.devToolsSplitterView?.getBounds?.() || { x: 0, y: 0 };
  return {
    x: eventBounds.x + Number(mouse.x || 0),
    y: eventBounds.y + Number(mouse.y || 0),
  };
}

function getDevToolsDragFocusTargetId(workspace, handle) {
  const focusedWebContents = electronWebContents.getFocusedWebContents();
  const allowedIds = new Set(
    [workspace?.window?.webContents?.id, handle?.webContents?.id, handle?.devToolsView?.webContents?.id].filter(
      Number.isFinite
    )
  );

  if (focusedWebContents && allowedIds.has(focusedWebContents.id)) {
    return focusedWebContents.id;
  }

  return handle?.webContents?.id || null;
}

function startDevToolsSplitterDrag(workspace, mouse) {
  const handle = getActiveDevToolsHandle(workspace);
  const split = workspace?.currentDevToolsSplit;
  if (!workspace || !handle || !split) return;

  const point = getMouseContentPoint(workspace, mouse);
  workspace.devToolsDragState = {
    orientation: split.orientation,
    startWidth: split.devToolsBounds.width,
    startHeight: split.devToolsBounds.height,
    startX: point.x,
    startY: point.y,
    focusedWebContentsId: getDevToolsDragFocusTargetId(workspace, handle),
  };
  layoutWorkspace(workspace);
}

function updateDevToolsSplitterDrag(workspace, mouse) {
  const handle = getActiveDevToolsHandle(workspace);
  if (!workspace || !handle || !workspace.devToolsDragState) return;

  const contentBounds = getContentBounds(workspace.window);
  const point = getMouseContentPoint(workspace, mouse);
  const { orientation, startWidth, startHeight, startX, startY } = workspace.devToolsDragState;
  const limits = getDevToolsDragLimits(contentBounds, orientation);

  if (orientation === 'right') {
    handle.devToolsPreferredWidth = clamp(startWidth - (point.x - startX), limits.min, limits.max);
  } else {
    handle.devToolsPreferredHeight = clamp(startHeight - (point.y - startY), limits.min, limits.max);
  }

  layoutWorkspace(workspace);
}

function restoreDevToolsSplitterFocus(workspace, focusedWebContentsId) {
  if (!workspace || !isUsableWindow(workspace.window) || !workspace.window.isFocused()) return;

  const activeTarget = getActiveInspectableTarget(workspace);
  const targetWebContents = focusedWebContentsId ? electronWebContents.fromId(focusedWebContentsId) : null;
  if (
    targetWebContents &&
    !targetWebContents.isDestroyed() &&
    (targetWebContents === workspace.window.webContents ||
      targetWebContents === activeTarget?.webContents ||
      (shouldShowDevToolsForHandle(activeTarget) && targetWebContents === activeTarget.devToolsView.webContents))
  ) {
    targetWebContents.focus();
    return;
  }

  if (activeTarget && !activeTarget.isDestroyed()) {
    activeTarget.webContents.focus();
  }
}

function finishDevToolsSplitterDrag(workspace, options = {}) {
  if (!workspace) return;
  const focusedWebContentsId = workspace.devToolsDragState?.focusedWebContentsId || null;
  workspace.devToolsDragState = null;
  layoutWorkspace(workspace);

  if (options.restoreFocus !== false) {
    setImmediate(() => restoreDevToolsSplitterFocus(workspace, focusedWebContentsId));
  }
}

function openHostDevToolsDetached(hostWindow) {
  if (!isUsableWindow(hostWindow) || hostWindow.__codexomicsOpeningDetachedHostDevTools) return;

  hostWindow.__codexomicsOpeningDetachedHostDevTools = true;
  setImmediate(() => {
    try {
      if (!isUsableWindow(hostWindow)) return;
      if (hostWindow.webContents.isDevToolsOpened()) {
        hostWindow.webContents.closeDevTools();
      }
      hostWindow.__codexomicsHostDevToolsDetached = true;
      hostWindow.webContents.openDevTools({
        mode: 'detach',
        activate: true,
        title: 'CodeXomics Workspace DevTools',
      });
    } catch (error) {
      console.warn('[WorkspaceHost] Failed to detach host DevTools:', error.message);
    } finally {
      setTimeout(() => {
        if (isUsableWindow(hostWindow)) {
          hostWindow.__codexomicsOpeningDetachedHostDevTools = false;
        }
      }, 0);
    }
  });
}

function toggleDevToolsForHost(hostWindow) {
  const workspace = getWorkspaceForHost(getNativeWindow(hostWindow));
  if (!workspace || !isUsableWindow(workspace.window)) {
    return { handled: false, error: 'Workspace host is not available' };
  }

  const activeTarget = getActiveInspectableTarget(workspace);
  if (!activeTarget || activeTarget.isDestroyed()) {
    return { handled: false, error: 'Active workspace tab is not available' };
  }

  const targetLabel = activeTarget.windowId || activeTarget.title || activeTarget.id;

  try {
    const devToolsOpened =
      typeof activeTarget.webContents.isDevToolsOpened === 'function' && activeTarget.webContents.isDevToolsOpened();
    if (activeTarget.isDevToolsPanelOpen || devToolsOpened) {
      closeDevToolsPanel(activeTarget);
    } else {
      if (!attachDevToolsView(activeTarget)) {
        return { handled: false, error: 'DevTools view is not available' };
      }
      activeTarget.isDevToolsPanelOpen = true;
      layoutWorkspace(workspace);
      activeTarget.webContents.openDevTools({
        mode: 'detach',
        activate: true,
        title: `CodeXomics DevTools - ${targetLabel}`,
      });
    }
    layoutWorkspace(workspace);
    notifyHostDevToolsState(workspace);
    return {
      handled: true,
      ...(activeTarget.__isGenomeViewHandle
        ? { windowId: activeTarget.windowId }
        : { documentId: activeTarget.id }),
      devToolsOpen: isActiveDevToolsOpen(workspace),
      devToolsErrorCount: getActiveDevToolsErrorCount(workspace),
    };
  } catch (error) {
    activeTarget.isDevToolsPanelOpen = false;
    layoutWorkspace(workspace);
    notifyHostDevToolsState(workspace);
    console.warn(`[WorkspaceHost] Failed to toggle DevTools for ${targetLabel}:`, error.message);
    return { handled: false, error: error.message };
  }
}

function closeDevToolsPanel(handle) {
  if (!handle) return false;
  const workspace = getWorkspaceForTarget(handle);
  const targetLabel = handle.windowId || handle.title || handle.id;
  handle.isDevToolsPanelOpen = false;
  handle.devToolsCountSynced = false;

  try {
    if (
      !handle.webContents.isDestroyed() &&
      typeof handle.webContents.isDevToolsOpened === 'function' &&
      handle.webContents.isDevToolsOpened()
    ) {
      handle.webContents.closeDevTools();
    }
  } catch (error) {
    console.warn(`[WorkspaceHost] Failed to close DevTools for ${targetLabel}:`, error.message);
  }

  if (handle.devToolsView && !handle.devToolsView.webContents.isDestroyed()) {
    try {
      workspace?.window?.contentView?.removeChildView(handle.devToolsView);
    } catch (error) {
      console.warn(`[WorkspaceHost] Failed to remove DevTools view for ${targetLabel}:`, error.message);
    }

    handle.devToolsView.webContents.close({ waitForBeforeUnload: false });
    handle.devToolsView = null;
  }

  if (workspace) {
    workspace.devToolsDragState = null;
    layoutWorkspace(workspace);
    notifyHostDevToolsState(workspace);
  }

  return true;
}

function focusActiveGenomeView(workspace) {
  const handle = viewHandles.get(workspace?.activeViewId);
  if (!handle || handle.isDestroyed() || !isUsableWindow(workspace.window)) return;
  workspace.window.focus();
  handle.webContents.focus();
}

function runWorkspaceShortcut(workspace, action) {
  if (action === 'chat') {
    const chatContents = workspace.chatView?.webContents;
    const restoreFocus = Boolean(chatContents && !chatContents.isDestroyed() && chatContents.isFocused());
    const result = toggleWorkspaceChat(workspace);
    if (result.success && !result.chatVisible && restoreFocus) {
      const doc = workspace.documents.get(workspace.activeDocumentId);
      if (doc) doc.webContents.focus();
      else focusActiveGenomeView(workspace);
    }
    return result;
  }

  if (action !== 'devTools') return null;
  const activeTarget = getActiveInspectableTarget(workspace);
  const devToolsContents = activeTarget?.devToolsView?.webContents;
  const restoreFocus = Boolean(devToolsContents && !devToolsContents.isDestroyed() && devToolsContents.isFocused());
  const result = toggleDevToolsForHost(workspace.window);
  if (result.handled && !result.devToolsOpen && restoreFocus) {
    if (activeTarget?.__isGenomeViewHandle) focusActiveGenomeView(workspace);
    else if (activeTarget && !activeTarget.isDestroyed()) activeTarget.webContents.focus();
  }
  return result;
}

function attachWorkspaceToggleShortcuts(contents, resolveWorkspace) {
  contents.on('before-input-event', (event, input) => {
    const action = matchWorkspaceShortcut(input);
    if (!action) return;
    const workspace = resolveWorkspace();
    if (!workspace || !isUsableWindow(workspace.window)) return;
    event.preventDefault();
    runWorkspaceShortcut(workspace, action);
  });
}

const DEVTOOLS_CONSOLE_CLEARED_SIGNAL = '__codexomics_devtools_console_cleared__';
const DEVTOOLS_ERROR_COUNT_SIGNAL = '__codexomics_devtools_error_count__:';
const DEVTOOLS_CONSOLE_HOOK_SCRIPT = `(() => {
  // Use exactly the same ConsoleModel total as the DevTools toolbar. Electron's
  // console-message feed alone omits browser diagnostics such as network errors.
  if (window.location?.protocol === 'devtools:' && !window.__codexomicsConsoleCountHooked) {
    window.__codexomicsConsoleCountHooked = true;
    (async () => {
      try {
        const importSdk =
          typeof window.__codexomicsImportDevToolsSdk === 'function'
            ? window.__codexomicsImportDevToolsSdk
            : () => import('./core/sdk/sdk.js');
        const SDK = await importSdk();
        const manager = SDK.TargetManager.TargetManager.instance();
        const model = SDK.ConsoleModel.ConsoleModel;
        const events = SDK.ConsoleModel.Events;
        let lastCount;
        let initialized = false;
        let settleTimer = null;

        const hasConsoleModels = () =>
          typeof manager.models === 'function'
            ? manager.models(model).length > 0
            : typeof manager.targets === 'function' && manager.targets().length > 0;

        const emit = () => {
          const count = model.allErrors(manager);
          if (count === lastCount) return;
          lastCount = count;
          console.debug(${JSON.stringify(DEVTOOLS_ERROR_COUNT_SIGNAL)} + count);
        };

        const schedulePublish = delay => {
          if (settleTimer !== null) clearTimeout(settleTimer);
          settleTimer = setTimeout(() => {
            settleTimer = null;
            if (!hasConsoleModels()) return;
            initialized = true;
            emit();
          }, delay);
        };

        const onMessageChange = () => {
          if (!hasConsoleModels()) return;
          schedulePublish(initialized ? 20 : 80);
        };

        const onCleared = () => {
          if (!hasConsoleModels()) return;
          if (settleTimer !== null) {
            clearTimeout(settleTimer);
            settleTimer = null;
          }
          initialized = true;
          emit();
        };

        const onModelAdded = async consoleModel => {
          try {
            const target = consoleModel?.target?.();
            if (target?.runtimeAgent) {
              await target.runtimeAgent().invoke_enable();
            }
            if (target?.logAgent) {
              await target.logAgent().invoke_enable();
            }
          } catch (_) {}
          schedulePublish(80);
        };

        for (const event of [events.MessageAdded, events.MessageUpdated]) {
          manager.addModelListener(model, event, onMessageChange);
        }
        manager.addModelListener(model, events.ConsoleCleared, onCleared);
        if (typeof manager.observeModels === 'function') {
          manager.observeModels(model, {
            modelAdded: onModelAdded,
            modelRemoved: () => {
              if (initialized && hasConsoleModels()) {
                schedulePublish(50);
              }
            },
          });
        } else if (hasConsoleModels()) {
          schedulePublish(80);
        }
      } catch (_) {
        // DevTools internals can change. Keep the native count and clear fallback.
        window.__codexomicsConsoleCountHooked = false;
      }
    })();
  }
  if (window.__codexomicsConsoleClearHooked) return;
  const host = window.InspectorFrontendHost;
  const api = window.InspectorFrontendAPI;
  const canHookHost = !!(host && typeof host.sendMessageToBackend === 'function');
  const canHookApi = !!(api && typeof api.dispatchMessage === 'function');
  if (!canHookHost && !canHookApi) return;
  window.__codexomicsConsoleClearHooked = true;
  const notifyCleared = () => {
    if (window.__codexomicsConsoleCountHooked) return;
    try {
      console.debug(${JSON.stringify(DEVTOOLS_CONSOLE_CLEARED_SIGNAL)});
    } catch (_) {}
  };
  if (canHookHost) {
    const originalSend = host.sendMessageToBackend.bind(host);
    host.sendMessageToBackend = function (message) {
      try {
        if (
          typeof message === 'string' &&
          (message.includes('Runtime.discardConsoleEntries') ||
            message.includes('Log.clear') ||
            message.includes('Console.clearMessages'))
        ) {
          const parsed = JSON.parse(message);
          if (
            parsed &&
            (parsed.method === 'Runtime.discardConsoleEntries' ||
              parsed.method === 'Log.clear' ||
              parsed.method === 'Console.clearMessages')
          ) {
            notifyCleared();
          }
        }
      } catch (_) {}
      return originalSend(message);
    };
  }
  if (canHookApi) {
    const originalDispatch = api.dispatchMessage.bind(api);
    api.dispatchMessage = function (messageObject) {
      try {
        const message =
          typeof messageObject === 'string'
            ? messageObject.includes('Runtime.consoleAPICalled')
              ? JSON.parse(messageObject)
              : null
            : messageObject;
        if (message && message.method === 'Runtime.consoleAPICalled' && message.params?.type === 'clear') {
          notifyCleared();
        }
      } catch (_) {}
      return originalDispatch(messageObject);
    };
  }
})();`;

function setHandleErrorCount(handle, count) {
  if (!handle || handle.errorCount === count) return;
  handle.errorCount = count;
  const workspace = getWorkspaceForTarget(handle);
  if (workspace && isTargetActiveInWorkspace(workspace, handle)) {
    notifyHostDevToolsState(workspace);
  }
}

function attachDevToolsLifecycleListeners(target) {
  if (!target?.webContents) return;
  target.webContents.on('console-message', (eventOrDetails, legacyLevel) => {
    const level =
      eventOrDetails && typeof eventOrDetails === 'object' && 'level' in eventOrDetails
        ? eventOrDetails.level
        : legacyLevel;
    if (target.devToolsCountSynced || (level !== 'error' && level !== 3)) return;
    setHandleErrorCount(target, (target.errorCount || 0) + 1);
  });
  target.webContents.on('did-start-navigation', (eventOrDetails, _url, isInPlace, isMainFrame) => {
    const mainFrame =
      eventOrDetails && typeof eventOrDetails === 'object' && 'isMainFrame' in eventOrDetails
        ? eventOrDetails.isMainFrame
        : isMainFrame !== false;
    const sameDocument =
      eventOrDetails && typeof eventOrDetails === 'object' && 'isSameDocument' in eventOrDetails
        ? eventOrDetails.isSameDocument
        : !!isInPlace;
    if (!mainFrame || sameDocument || target.devToolsCountSynced) return;
    setHandleErrorCount(target, 0);
  });
  target.webContents.on('devtools-opened', () => {
    target.isDevToolsPanelOpen = true;
    const workspace = getWorkspaceForTarget(target);
    if (workspace) {
      layoutWorkspace(workspace);
      notifyHostDevToolsState(workspace);
    }
    if (target.devToolsView && !target.devToolsView.webContents.isDestroyed()) {
      installDevToolsConsoleHook(target.devToolsView.webContents);
      target.devToolsView.webContents.focus();
    }
  });
  target.webContents.on('devtools-closed', () => {
    target.isDevToolsPanelOpen = false;
    target.devToolsCountSynced = false;
    const workspace = getWorkspaceForTarget(target);
    if (workspace) {
      layoutWorkspace(workspace);
      notifyHostDevToolsState(workspace);
    }
  });
}

function installDevToolsConsoleHook(devToolsContents) {
  if (!devToolsContents || devToolsContents.isDestroyed()) return;
  if (typeof devToolsContents.executeJavaScript !== 'function') return;
  Promise.resolve(devToolsContents.executeJavaScript(DEVTOOLS_CONSOLE_HOOK_SCRIPT, true)).catch(() => {});
}

function attachDevToolsView(handle) {
  if (!handle || handle.webContents.isDestroyed()) return false;
  if (handle.devToolsView && !handle.devToolsView.webContents.isDestroyed()) return true;

  const targetLabel = handle.windowId || handle.title || handle.id;
  const devToolsView = new WebContentsView();
  devToolsView.setVisible(false);

  try {
    handle.webContents.setDevToolsWebContents(devToolsView.webContents);
  } catch (error) {
    console.warn(`[WorkspaceHost] Failed to attach DevTools view for ${targetLabel}:`, error.message);
    handle.devToolsView = null;
    return false;
  }

  handle.devToolsView = devToolsView;
  attachWorkspaceToggleShortcuts(devToolsView.webContents, () => getWorkspaceForTarget(handle));
  devToolsView.webContents.on('console-message', (eventOrDetails, _legacyLevel, legacyMessage) => {
    if (handle.devToolsView !== devToolsView) return;
    const message =
      eventOrDetails && typeof eventOrDetails === 'object' && 'message' in eventOrDetails
        ? String(eventOrDetails.message || '')
        : String(legacyMessage || '');
    if (message.startsWith(DEVTOOLS_ERROR_COUNT_SIGNAL)) {
      const raw = message.slice(DEVTOOLS_ERROR_COUNT_SIGNAL.length);
      if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) return;
      handle.devToolsCountSynced = true;
      setHandleErrorCount(handle, Number(raw));
    } else if (message === DEVTOOLS_CONSOLE_CLEARED_SIGNAL && !handle.devToolsCountSynced) {
      setHandleErrorCount(handle, 0);
    }
  });
  devToolsView.webContents.on('did-finish-load', () => {
    installDevToolsConsoleHook(devToolsView.webContents);
  });
  devToolsView.webContents.once('destroyed', () => {
    if (handle.devToolsView === devToolsView) {
      handle.isDevToolsPanelOpen = false;
      handle.devToolsCountSynced = false;
      handle.devToolsView = null;
      const workspace = getWorkspaceForTarget(handle);
      if (workspace) {
        layoutWorkspace(workspace);
        notifyHostDevToolsState(workspace);
      }
    }
  });

  return true;
}

class GenomeViewHandle extends EventEmitter {
  constructor({ windowId, view, workspaceId }) {
    super();
    this.windowId = windowId;
    this.view = view;
    this.webContents = view.webContents;
    this.workspaceId = workspaceId;
    this.__isGenomeViewHandle = true;
    this.isDevToolsPanelOpen = false;
    this.devToolsView = null;
    this.errorCount = 0;
    this.devToolsCountSynced = false;
    attachDevToolsView(this);
    attachWorkspaceToggleShortcuts(this.webContents, () => getWorkspaceForHandle(this));

    this.webContents.once('destroyed', () => {
      this.emit('closed');
    });
    attachDevToolsLifecycleListeners(this);
  }

  getNativeWindow() {
    const workspace = getWorkspaceForHandle(this);
    return workspace?.window || null;
  }

  isDestroyed() {
    const hostWindow = this.getNativeWindow();
    return !this.view || this.webContents.isDestroyed() || !isUsableWindow(hostWindow);
  }

  isVisible() {
    const workspace = getWorkspaceForHandle(this);
    return !!(
      workspace &&
      isUsableWindow(workspace.window) &&
      workspace.window.isVisible() &&
      !workspace.activeDocumentId &&
      workspace.activeViewId === this.windowId
    );
  }

  isFocused() {
    const hostWindow = this.getNativeWindow();
    return !!(this.isVisible() && hostWindow && hostWindow.isFocused());
  }

  getBounds() {
    const hostWindow = this.getNativeWindow();
    return isUsableWindow(hostWindow) ? hostWindow.getBounds() : { x: 0, y: 0, width: 1400, height: 900 };
  }

  setBounds(bounds, animate = false) {
    const hostWindow = this.getNativeWindow();
    if (isUsableWindow(hostWindow)) {
      hostWindow.setBounds(bounds, animate);
      layoutWorkspace(this.workspaceId);
    }
  }

  center() {
    const hostWindow = this.getNativeWindow();
    if (isUsableWindow(hostWindow)) hostWindow.center();
  }

  getTitle() {
    const title = this.webContents.getTitle();
    return title || this.getNativeWindow()?.getTitle() || 'CodeXomics';
  }

  setTitle(title) {
    const hostWindow = this.getNativeWindow();
    if (isUsableWindow(hostWindow)) hostWindow.setTitle(title);
  }

  show() {
    activateGenomeView(this.windowId);
  }

  showInactive() {
    const hostWindow = this.getNativeWindow();
    if (!isUsableWindow(hostWindow) || hostWindow.isVisible()) return;
    if (typeof hostWindow.showInactive === 'function') hostWindow.showInactive();
    else hostWindow.show();
  }

  hide() {
    const hostWindow = this.getNativeWindow();
    if (isUsableWindow(hostWindow)) hostWindow.hide();
  }

  focus() {
    activateGenomeView(this.windowId);
  }

  close() {
    closeGenomeView(this.windowId);
  }

  destroy() {
    this.close();
  }

  loadFile(filePath, options) {
    return this.webContents.loadFile(filePath, options);
  }

  loadURL(url, options) {
    return this.webContents.loadURL(url, options);
  }

  detachToNewHost(bounds = null, options = {}) {
    return detachGenomeViewToNewHost(this.windowId, bounds, options);
  }

  attachToHostOf(anchorHandle, options = {}) {
    return moveGenomeViewToWorkspace(this.windowId, anchorHandle?.workspaceId || null, options);
  }

  sendHostSnapshot(snapshot) {
    sendHostSnapshot(this, snapshot);
  }
}

function createHostWindow(options = {}) {
  const workspaceId = generateWorkspaceId();
  const hostWindow = new BrowserWindow({
    width: options.width || 1400,
    height: options.height || 900,
    minWidth: 800,
    minHeight: 600,
    ...getGenomeWindowTitleBarOptions(),
    webPreferences: createSecureWebPreferences(),
    icon: path.join(__dirname, '../assets/icon.png'),
    show: false,
  });
  if (process.platform !== 'darwin' && typeof hostWindow.setMenuBarVisibility === 'function') {
    hostWindow.setMenuBarVisibility(false);
  }

  const workspace = {
    workspaceId,
    window: hostWindow,
    documents: new Map(),
    stripOrder: [],
    viewIds: [],
    activeViewId: null,
    currentDevToolsSplit: null,
    devToolsDragState: null,
    layoutRetryTimers: [],
    devToolsSplitterLineView: null,
    devToolsSplitterView: null,
    chatVisible: false,
    chatDetached: false,
    chatWindow: null,
    chatWindowBounds: null,
    chatSide: 'right',
    chatWidth: CHAT_DEFAULT_WIDTH,
    chatView: null,
    chatSplitterActive: false,
    chatSplitterView: null,
    currentChatSplit: null,
    chatDragState: null,
  };
  workspace.devToolsSplitterLineView = createDevToolsSplitterLineView();
  workspace.devToolsSplitterView = createDevToolsSplitterView(workspace);
  workspaces.set(workspaceId, workspace);
  hostToWorkspace.set(hostWindow.id, workspaceId);
  hostWindow.__codexomicsWorkspaceId = workspaceId;
  hostWindow.__codexomicsActiveGenomeViewId = null;
  attachWorkspaceToggleShortcuts(hostWindow.webContents, () => workspace);
  hostWindow.contentView.addChildView(workspace.devToolsSplitterLineView);
  workspace.devToolsSplitterLineView.setVisible(false);
  hostWindow.contentView.addChildView(workspace.devToolsSplitterView);
  workspace.devToolsSplitterView.setVisible(false);

  hostWindow.loadFile(path.join(__dirname, '..', 'renderer/workspace-host.html'));
  hostWindow.webContents.on('devtools-opened', () => {
    if (hostWindow.__codexomicsHostDevToolsDetached || hostWindow.__codexomicsOpeningDetachedHostDevTools) return;
    openHostDevToolsDetached(hostWindow);
  });
  hostWindow.webContents.on('devtools-closed', () => {
    if (!hostWindow.__codexomicsOpeningDetachedHostDevTools) {
      hostWindow.__codexomicsHostDevToolsDetached = false;
    }
  });
  hostWindow.on('resize', () => scheduleLayoutWorkspace(workspace));
  hostWindow.on('maximize', () => scheduleLayoutWorkspace(workspace));
  hostWindow.on('unmaximize', () => scheduleLayoutWorkspace(workspace));
  hostWindow.on('restore', () => scheduleLayoutWorkspace(workspace));
  hostWindow.on('enter-full-screen', () => scheduleLayoutWorkspace(workspace));
  hostWindow.on('leave-full-screen', () => scheduleLayoutWorkspace(workspace));
  // Renderer focus also moves between child views within a single active window.
  const updateWindowFocus = focused => {
    for (const id of workspace.viewIds) {
      const handle = viewHandles.get(id);
      if (!handle || handle.isDestroyed()) continue;
      try {
        handle.webContents.send('workspace-window-focus', focused);
      } catch (error) {
        console.warn('Could not update window focus in a closing tab:', error.message);
      }
    }
  };
  hostWindow.on('blur', () => {
    updateWindowFocus(false);
    finishDevToolsSplitterDrag(workspace, { restoreFocus: false });
    finishChatSplitterDrag(workspace);
    setChatSplitterActive(workspace, false);
  });
  hostWindow.webContents.on('did-finish-load', () => publishDocuments(workspace));
  hostWindow.on('focus', () => {
    updateWindowFocus(true);
    updateDocumentMenu(workspace);
    if (workspace.activeDocumentId) {
      workspace.documents.get(workspace.activeDocumentId).view.webContents.focus();
      return;
    }
    const focused = electronWebContents?.getFocusedWebContents?.();
    if (
      workspace.chatView &&
      !workspace.chatView.webContents.isDestroyed() &&
      focused === workspace.chatView.webContents
    ) {
      return;
    }
    const activeHandle = viewHandles.get(workspace.activeViewId);
    if (activeHandle && !activeHandle.isDestroyed()) {
      activeHandle.webContents.focus();
    }
  });
  hostWindow.on('close', event => {
    const settings = [...workspace.documents.values()].find(doc => doc.kind === 'settings' && !doc.isDestroyed());
    if (!settings || !settings.dirty) return;
    event.preventDefault();
    settings.closeHost = true;
    settings.close();
  });
  hostWindow.on('closed', () => {
    workspace._closingHostWindow = true;
    for (const doc of workspace.documents.values()) {
      if (doc.devToolsView && !doc.devToolsView.webContents.isDestroyed()) {
        doc.devToolsView.webContents.close({ waitForBeforeUnload: false });
      }
      if (!doc.view.webContents.isDestroyed()) doc.view.webContents.close({ waitForBeforeUnload: false });
    }
    workspace.documents.clear();
    clearScheduledLayout(workspace);
    for (const windowId of [...workspace.viewIds]) {
      removeGenomeView(windowId, { destroyWebContents: true });
    }
    if (workspace.devToolsSplitterView && !workspace.devToolsSplitterView.webContents.isDestroyed()) {
      workspace.devToolsSplitterView.webContents.close({ waitForBeforeUnload: false });
    }
    if (workspace.devToolsSplitterLineView) {
      workspace.devToolsSplitterLineView.setVisible(false);
    }
    if (isUsableWindow(workspace.chatWindow)) {
      if (workspace.chatView && !workspace.chatView.webContents.isDestroyed()) {
        try {
          workspace.chatWindow.contentView.removeChildView(workspace.chatView);
        } catch (_) {}
      }
      workspace.chatWindow.close();
      workspace.chatWindow = null;
      workspace.chatDetached = false;
    }
    if (workspace.chatView && !workspace.chatView.webContents.isDestroyed()) {
      workspace.chatView.webContents.close({ waitForBeforeUnload: false });
    }
    if (workspace.chatSplitterView && !workspace.chatSplitterView.webContents.isDestroyed()) {
      workspace.chatSplitterView.webContents.close({ waitForBeforeUnload: false });
    }
    hostToWorkspace.delete(hostWindow.id);
    workspaces.delete(workspaceId);
    for (const other of workspaces.values()) notifyChatInventory(other);
  });

  return workspace;
}

function resolveWorkspaceForNewView(options = {}) {
  const sourceHandle = options.sourceHandle || null;
  const sourceWorkspace = sourceHandle ? getWorkspaceForHandle(sourceHandle) : null;
  if (sourceWorkspace && isUsableWindow(sourceWorkspace.window)) return sourceWorkspace;

  if (options.workspaceId && workspaces.has(options.workspaceId)) {
    const workspace = workspaces.get(options.workspaceId);
    if (isUsableWindow(workspace.window)) return workspace;
  }

  return createHostWindow(options);
}

function addHandleToWorkspace(handle, workspace, { activate = true, replacementWindowId } = {}) {
  if (!workspace || !isUsableWindow(workspace.window)) return;

  const currentWorkspace = getWorkspaceForHandle(handle);
  if (currentWorkspace === workspace && workspace.viewIds.includes(handle.windowId)) {
    if (activate) activateGenomeView(handle.windowId);
    return;
  }

  // New handles already carry the destination id before their first native attachment.
  const source = currentWorkspace === workspace ? null : currentWorkspace;
  // Commit membership only after both native views have moved successfully.
  const views = [handle.view];
  if (handle.devToolsView && !handle.devToolsView.webContents.isDestroyed()) views.push(handle.devToolsView);
  const removed = [];
  const added = [];
  try {
    for (const view of views) {
      if (source) {
        source.window.contentView.removeChildView(view);
        removed.push(view);
      }
      view.setVisible(false);
      workspace.window.contentView.addChildView(view);
      added.push(view);
    }
  } catch (error) {
    if (!source) throw error;
    for (const view of added) workspace.window.contentView.removeChildView(view);
    for (const view of removed) source.window.contentView.addChildView(view);
    layoutWorkspace(source);
    return { success: false, error: error.message };
  }

  if (source) {
    workspace.restoreMenu ??= source.restoreMenu;
    source.viewIds = source.viewIds.filter(id => id !== handle.windowId);
    if (source.documents.size) publishDocuments(source);
    if (source.activeViewId === handle.windowId) {
      selectReplacementView(source, replacementWindowId);
    }
    notifyWorkspaceChatViewsChanged(source);
  }

  workspace.viewIds.push(handle.windowId);
  handle.workspaceId = workspace.workspaceId;
  if (activate) {
    activateGenomeView(handle.windowId);
  } else {
    handle.view.setBounds(getContentBounds(workspace.window));
  }

  if (source && !source.viewIds.length && !source.documents.size && isUsableWindow(source.window)) {
    if (source.deferEmptyClose) {
      source.window.setOpacity?.(0);
      source.window.setIgnoreMouseEvents?.(true);
    } else {
      source.window.close();
    }
  }
}

function createGenomeView({ windowId, sourceHandle = null, workspaceId = null, activate = true, filePath = null } = {}) {
  if (!windowId) throw new Error('windowId is required to create a genome view');

  const workspace = resolveWorkspaceForNewView({ sourceHandle, workspaceId });
  const view = new WebContentsView({
    webPreferences: createSecureWebPreferences(),
  });
  const handle = new GenomeViewHandle({ windowId, view, workspaceId: workspace.workspaceId });
  viewHandles.set(windowId, handle);

  addHandleToWorkspace(handle, workspace, { activate: false });

  const rendererPath = path.join(__dirname, '..', 'renderer/index.html');
  view.webContents.loadFile(rendererPath, {
    query: {
      workspaceView: '1',
      windowId,
    },
  });

  view.webContents.once('did-finish-load', () => {
    view.webContents.send('set-window-id', windowId);
    view.webContents.send('ping-test');
    if (filePath) {
      view.webContents.send('load-file', filePath);
    }
  });

  view.webContents.on('page-title-updated', () => {
    const activeWorkspace = getWorkspaceForHandle(handle);
    if (
      !activeWorkspace?.activeDocumentId &&
      activeWorkspace?.activeViewId === windowId &&
      isUsableWindow(activeWorkspace.window)
    ) {
      activeWorkspace.window.setTitle(handle.getTitle());
    }
  });
  view.webContents.on('render-process-gone', (event, details) => {
    console.error(
      `[WorkspaceHost] Genome view ${windowId} render process gone: ${details.reason} (exitCode ${details.exitCode})`
    );
  });

  if (process.argv.includes('--dev')) {
    view.webContents.openDevTools({ mode: 'detach' });
  }

  if (activate) {
    activateGenomeView(windowId);
  }

  return handle;
}

// Treat native focus as a consequence of selection. Delayed focus events can
// still arrive from a view that was just hidden or moved to a different host.
function activateGenomeView(windowId, options = {}) {
  const handle = viewHandles.get(windowId);
  if (!handle || handle.isDestroyed()) return null;

  const workspace = getWorkspaceForHandle(handle);
  if (!workspace || !isUsableWindow(workspace.window)) return null;

  const hadActiveDocument = !!workspace.activeDocumentId;
  const changed = workspace.activeViewId !== windowId || hadActiveDocument;
  if (hadActiveDocument) {
    workspace.documents.get(workspace.activeDocumentId).emit('blur');
    workspace.activeDocumentId = null;
    updateDocumentMenu(workspace);
    publishDocuments(workspace);
  }
  workspace.activeViewId = windowId;
  workspace.window.__codexomicsActiveGenomeViewId = windowId;
  if (changed) {
    workspace.window.setTitle(handle.getTitle());
    layoutWorkspace(workspace);
    if (hadActiveDocument) notifyHostDevToolsState(workspace);
    notifyWorkspaceChatViewsChanged(workspace);
  }

  if (options.focusHost !== false) {
    if (workspace.window.isMinimized()) workspace.window.restore();
    if (!workspace.window.isVisible()) workspace.window.show();
    if (!workspace.window.isFocused()) workspace.window.focus();
    if (!handle.webContents.isFocused()) handle.webContents.focus();
    if (changed) handle.emit('activated');
  }

  return handle;
}

function selectReplacementView(workspace, preferredWindowId) {
  const isAvailable = id => {
    const handle = viewHandles.get(id);
    return handle && !handle.isDestroyed();
  };
  const replacementId =
    workspace.viewIds.includes(preferredWindowId) && isAvailable(preferredWindowId)
      ? preferredWindowId
      : workspace.viewIds.find(isAvailable);
  if (replacementId) {
    activateGenomeView(replacementId, { focusHost: false });
  } else {
    workspace.activeViewId = null;
    if (workspace.documents.size && !workspace._closingHostWindow && isUsableWindow(workspace.window)) {
      workspace.window.webContents.send('window-tabs-updated', { tabs: [] });
      selectDocument(workspace, workspace.activeDocumentId || workspace.documents.keys().next().value);
    }
    workspace.window.__codexomicsActiveGenomeViewId = null;
    layoutWorkspace(workspace);
    notifyHostDevToolsState(workspace);
  }
}

function moveGenomeViewToWorkspace(windowId, targetWorkspaceId, options = {}) {
  const handle = viewHandles.get(windowId);
  if (!handle || handle.isDestroyed()) {
    return { success: false, error: `Genome view '${windowId}' is not available` };
  }

  const targetWorkspace = workspaces.get(targetWorkspaceId);
  if (!targetWorkspace || !isUsableWindow(targetWorkspace.window)) {
    return { success: false, error: 'Target workspace is not available' };
  }

  const result = addHandleToWorkspace(handle, targetWorkspace, options);
  if (result?.success === false) return result;
  return { success: true, windowId, workspaceId: targetWorkspace.workspaceId };
}

function detachGenomeViewToNewHost(windowId, bounds = null, options = {}) {
  const handle = viewHandles.get(windowId);
  if (!handle || handle.isDestroyed()) {
    return { success: false, error: `Genome view '${windowId}' is not available` };
  }

  const newWorkspace = createHostWindow({
    width: bounds?.width,
    height: bounds?.height,
  });
  if (bounds && isUsableWindow(newWorkspace.window)) {
    newWorkspace.window.setBounds(bounds, false);
  }

  const result = addHandleToWorkspace(handle, newWorkspace, options);
  if (result?.success === false) {
    newWorkspace.window.close();
    return result;
  }
  return { success: true, windowId, workspaceId: newWorkspace.workspaceId };
}

function removeGenomeView(windowId, options = {}) {
  const handle = viewHandles.get(windowId);
  if (!handle) return;

  const workspace = getWorkspaceForHandle(handle);
  viewHandles.delete(windowId);
  handle.workspaceId = null;
  for (const host of workspaces.values()) {
    if (host !== workspace && [...host.documents.values()].some(doc => doc.source === handle)) {
      publishDocuments(host);
    }
  }
  if (workspace && isUsableWindow(workspace.window)) {
    try {
      workspace.window.contentView.removeChildView(handle.view);
      if (handle.devToolsView && !handle.devToolsView.webContents.isDestroyed()) {
        workspace.window.contentView.removeChildView(handle.devToolsView);
      }
    } catch (error) {
      console.warn(`[WorkspaceHost] Failed to remove genome view ${windowId}:`, error.message);
    }
    workspace.viewIds = workspace.viewIds.filter(id => id !== windowId);
    if (workspace.documents.size) publishDocuments(workspace);
    if (workspace.activeViewId === windowId) {
      selectReplacementView(workspace);
    }

    if (!workspace.viewIds.length && !workspace.documents.size && !workspace.window.isDestroyed()) {
      workspace.window.close();
    } else {
      notifyWorkspaceChatViewsChanged(workspace);
    }
  }

  if (handle.devToolsView && !handle.devToolsView.webContents.isDestroyed()) {
    handle.devToolsView.webContents.close({ waitForBeforeUnload: false });
  }
  if (options.destroyWebContents !== false && !handle.webContents.isDestroyed()) {
    handle.webContents.close({ waitForBeforeUnload: false });
  }
}

function closeGenomeView(windowId) {
  removeGenomeView(windowId, { destroyWebContents: true });
}

module.exports = {
  getGenomeWindowTitleBarOptions,
  openCitation,
  openMarkdownTab,
  openViewerTab,
  createDocument,
  openSettingsDocument,
  settingsForSender,
  settingsForWorkspace,
  documentAction,
  moveDocument,
  placeTab,
  publishDocuments,
  moveGenomeInStrip,
  prepareDocumentCollection,
  getStripOrder,
  getToolDocuments,
  syncDocumentZoomForSource,
  selectDocument,
  closeDocument,
  HOST_BAR_HEIGHT,
  CHAT_DEFAULT_WIDTH,
  CHAT_MIN_WIDTH,
  CHAT_MAX_WIDTH,
  workspaces,
  viewHandles,
  createGenomeView,
  getViewHandle,
  getAllViewHandles,
  getNativeWindow,
  getActiveWindowIdForHost,
  getWorkspaceForWindowId,
  getWorkspaceForHost,
  getWorkspaceForChatWebContents,
  getAllChatWebContents,
  getWorkspaceById,
  moveGenomeViewToWorkspace,
  detachGenomeViewToNewHost,
  activateGenomeView,
  closeGenomeView,
  layoutWorkspace,
  scheduleLayoutWorkspace,
  sendHostSnapshot,
  toggleDevToolsForHost,
  isDevToolsWebContents,
  ensureWorkspaceChatView,
  setWorkspaceChatVisible,
  toggleWorkspaceChat,
  setWorkspaceChatDetached,
  toggleWorkspaceChatDetached,
  setWorkspaceChatSide,
  setWorkspaceChatWidth,
  getWorkspaceChatState,
  notifyWorkspaceChatViewsChanged,
};
