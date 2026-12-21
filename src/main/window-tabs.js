'use strict';

const { BrowserWindow, ipcMain, screen } = require('electron');
const workspaceHostManager = require('./workspace-host-manager');

let windowRegistry;
let createWindow;
let createMenu;
let getCurrentActiveWindow;
let getCurrentMainWindow;
let setCurrentActiveWindow;

const tabGroups = new Map(); // groupId -> { groupId, windowIds: string[], activeWindowId: string }
const windowToGroup = new Map(); // windowId -> groupId
const handledTabDrops = new Map();
const DRAG_DROP_SETTLE_MS = 120;
const DRAG_DROP_RETENTION_MS = 10000;
let groupCounter = 0;
let ipcHandlersRegistered = false;

function setWindowTabsDependencies(deps = {}) {
  if (deps.windowRegistry !== undefined) windowRegistry = deps.windowRegistry;
  if (deps.createWindow !== undefined) createWindow = deps.createWindow;
  if (deps.createMenu !== undefined) createMenu = deps.createMenu;
  if (deps.getCurrentActiveWindow !== undefined) getCurrentActiveWindow = deps.getCurrentActiveWindow;
  if (deps.getCurrentMainWindow !== undefined) getCurrentMainWindow = deps.getCurrentMainWindow;
  if (deps.setCurrentActiveWindow !== undefined) setCurrentActiveWindow = deps.setCurrentActiveWindow;
}

function generateGroupId() {
  groupCounter += 1;
  return `workspace_${groupCounter}_${Date.now()}`;
}

function getWindowEntry(windowId) {
  if (!windowRegistry || !windowId) return null;
  return windowRegistry.get(windowId) || null;
}

function getBrowserWindow(windowId) {
  const entry = getWindowEntry(windowId);
  return entry ? entry.window || entry : null;
}

function getNativeWindow(windowOrHandle) {
  if (!windowOrHandle) return null;
  if (typeof windowOrHandle.getNativeWindow === 'function') {
    return windowOrHandle.getNativeWindow();
  }
  return windowOrHandle;
}

function getNativeWindowForWindowId(windowId) {
  return getNativeWindow(getBrowserWindow(windowId));
}

function getWindowIdFromWebContents(webContents) {
  if (!webContents || webContents.isDestroyed()) return null;

  if (windowRegistry) {
    for (const [windowId, entry] of windowRegistry.entries()) {
      const win = entry.window || entry;
      if (win?.webContents === webContents) return windowId;
    }
  }

  const ownerWindow = BrowserWindow.fromWebContents(webContents);
  if (ownerWindow?.windowId) return ownerWindow.windowId;
  return ownerWindow ? workspaceHostManager.getActiveWindowIdForHost(ownerWindow) : null;
}

function normalizeWindowId(windowOrId) {
  if (!windowOrId) return null;
  if (typeof windowOrId === 'string') return windowOrId;
  return windowOrId.windowId || null;
}

function isValidGenomeWindow(windowId) {
  const win = getBrowserWindow(windowId);
  return !!(win && !win.isDestroyed());
}

function pruneGroup(group) {
  if (!group) return null;
  group.windowIds = group.windowIds.filter(windowId => {
    if (isValidGenomeWindow(windowId)) return true;
    if (windowToGroup.get(windowId) === group.groupId) windowToGroup.delete(windowId);
    return false;
  });

  if (!group.windowIds.length) {
    tabGroups.delete(group.groupId);
    return null;
  }

  const hostActiveId = workspaceHostManager.getActiveWindowIdForHost(getNativeWindowForWindowId(group.windowIds[0]));
  if (group.windowIds.includes(hostActiveId)) {
    group.activeWindowId = hostActiveId;
  } else if (!group.windowIds.includes(group.activeWindowId)) {
    group.activeWindowId = group.windowIds[0];
  }

  return group;
}

function getOrCreateGroupForWindow(windowId) {
  if (!isValidGenomeWindow(windowId)) return null;

  const existingGroupId = windowToGroup.get(windowId);
  if (existingGroupId) {
    const existingGroup = pruneGroup(tabGroups.get(existingGroupId));
    if (existingGroup) return existingGroup;
  }

  const groupId = generateGroupId();
  const group = {
    groupId,
    windowIds: [windowId],
    activeWindowId: windowId,
  };
  tabGroups.set(groupId, group);
  windowToGroup.set(windowId, groupId);
  return group;
}

function getTitleForWindow(windowId) {
  const entry = getWindowEntry(windowId);
  const win = getBrowserWindow(windowId);
  const genomeName = entry?.genomeName || null;
  if (genomeName) return genomeName;

  // A newly created view can still inherit the previous tab's native window title.
  const pageTitle = win && !win.isDestroyed() ? (win.webContents?.getTitle?.() ?? win.getTitle()) : '';
  const title = pageTitle.replace(/\s+\[win_[^\]]+\]/, '').trim();
  return !title || /^CodeXomics(?: v\d+(?:\.\d+)*)?$/i.test(title) ? 'New Tab' : title;
}

function getSnapshotForWindow(windowId) {
  const group = getOrCreateGroupForWindow(windowId);
  if (!group) {
    return {
      success: false,
      windowId: windowId || null,
      totalWindows: 0,
      group: null,
      tabs: [],
    };
  }

  const visibleWindows = Array.from(windowRegistry.entries()).filter(([, entry]) => {
    const win = entry.window || entry;
    return win && !win.isDestroyed();
  });

  const tabs = group.windowIds.map((tabWindowId, index) => {
    const entry = getWindowEntry(tabWindowId);
    const win = getBrowserWindow(tabWindowId);
    return {
      windowId: tabWindowId,
      title: getTitleForWindow(tabWindowId),
      genomeName: entry?.genomeName || null,
      isActive: tabWindowId === group.activeWindowId,
      isFocused: !!(win && !win.isDestroyed() && win.isFocused()),
      isVisible: !!(win && !win.isDestroyed() && win.isVisible()),
      status: entry?.status || null,
      index,
    };
  });

  return {
    success: true,
    windowId,
    groupId: group.groupId,
    isFullScreen: !!getNativeWindowForWindowId(windowId)?.isFullScreen?.(),
    totalWindows: visibleWindows.length,
    groupedWindows: group.windowIds.length,
    canDetach: group.windowIds.length > 1,
    group: {
      groupId: group.groupId,
      activeWindowId: group.activeWindowId,
      size: group.windowIds.length,
    },
    tabs,
  };
}

function sendSnapshotToWindow(windowId) {
  const win = getBrowserWindow(windowId);
  if (!win || win.isDestroyed()) return;

  const snapshot = getSnapshotForWindow(windowId);
  win.webContents.send('window-tabs-updated', snapshot);
  win.sendHostSnapshot?.(snapshot);
}

function broadcastGroup(groupId) {
  const group = pruneGroup(tabGroups.get(groupId));
  if (!group) return;

  const snapshot = getSnapshotForWindow(group.activeWindowId);
  for (const windowId of group.windowIds) {
    getBrowserWindow(windowId).webContents.send('window-tabs-updated', { ...snapshot, windowId });
  }
  getBrowserWindow(group.activeWindowId).sendHostSnapshot?.(snapshot);
}

function broadcastAllWindowTabs() {
  if (!windowRegistry) return;
  const sentGroups = new Set();
  for (const [windowId, entry] of windowRegistry.entries()) {
    const win = entry.window || entry;
    if (win && !win.isDestroyed()) {
      const groupId = windowToGroup.get(windowId);
      if (!groupId) {
        sendSnapshotToWindow(windowId);
      } else if (!sentGroups.has(groupId)) {
        sentGroups.add(groupId);
        broadcastGroup(groupId);
      }
    }
  }
}

function setActiveWindow(win) {
  if (getCurrentActiveWindow?.() === win) return;
  if (typeof setCurrentActiveWindow === 'function') {
    setCurrentActiveWindow(win);
  }
  if (typeof createMenu === 'function') {
    createMenu();
  }
}

function getBoundsForActivation(group, fallbackWindowId) {
  const activeWindow = getBrowserWindow(group?.activeWindowId);
  if (activeWindow && !activeWindow.isDestroyed()) return activeWindow.getBounds();

  const fallbackWindow = getBrowserWindow(fallbackWindowId);
  if (fallbackWindow && !fallbackWindow.isDestroyed()) return fallbackWindow.getBounds();

  const currentWindow =
    (typeof getCurrentMainWindow === 'function' && getCurrentMainWindow()) ||
    (typeof getCurrentActiveWindow === 'function' && getCurrentActiveWindow());
  return currentWindow && !currentWindow.isDestroyed() ? currentWindow.getBounds() : null;
}

function showWindowWithoutStealingFocus(win) {
  if (!win || win.isDestroyed() || win.isVisible()) return;

  if (typeof win.showInactive === 'function') {
    win.showInactive();
  } else {
    win.show();
  }
}

function moveWindowToFront(win) {
  if (!win || win.isDestroyed()) return;

  if (typeof win.moveTop === 'function') {
    win.moveTop();
  }
  win.focus();
}

function normalizeTargetIndex(targetIndex, length) {
  if (targetIndex == null) return length;
  const parsedIndex = Number(targetIndex);
  if (!Number.isFinite(parsedIndex)) return length;
  return Math.max(0, Math.min(length, Math.trunc(parsedIndex)));
}

function moveWindowIdInGroup(group, windowId, targetIndex) {
  if (!group || !group.windowIds.includes(windowId)) return group;

  const remainingWindowIds = group.windowIds.filter(id => id !== windowId);
  const insertIndex = normalizeTargetIndex(targetIndex, remainingWindowIds.length);
  remainingWindowIds.splice(insertIndex, 0, windowId);
  group.windowIds = remainingWindowIds;
  return group;
}

function getTabDragKey(windowId, dragId) {
  return windowId && typeof dragId === 'string' && /^[a-f0-9-]{36}$/.test(dragId) ? `${windowId}:${dragId}` : null;
}

function activateWindowInGroup(windowId, options = {}) {
  const groupId = windowToGroup.get(windowId);
  const group = pruneGroup(tabGroups.get(groupId));
  const targetWindow = getBrowserWindow(windowId);

  if (!group || !targetWindow || targetWindow.isDestroyed()) {
    return { success: false, error: `Window '${windowId}' is not available` };
  }

  const previousActiveWindowId = group.activeWindowId;
  const bounds = targetWindow.__isGenomeViewHandle ? null : options.bounds || getBoundsForActivation(group, windowId);
  group.activeWindowId = windowId;

  if (targetWindow.__isGenomeViewHandle) {
    targetWindow.show();
  } else {
    for (const tabWindowId of group.windowIds) {
      const win = getBrowserWindow(tabWindowId);
      if (!win || win.isDestroyed()) continue;

      if (bounds) {
        try {
          win.setBounds(bounds, false);
        } catch (error) {
          console.warn(`[WindowTabs] Failed to set bounds for ${tabWindowId}:`, error.message);
        }
      }

      if (tabWindowId === windowId) {
        win.show();
      } else {
        showWindowWithoutStealingFocus(win);
      }
    }
    moveWindowToFront(targetWindow);
  }

  setActiveWindow(targetWindow);
  broadcastGroup(group.groupId);

  return {
    success: true,
    windowId,
    previousActiveWindowId,
    groupId: group.groupId,
    tabs: getSnapshotForWindow(windowId).tabs,
  };
}

function attachWindowToGroup(windowId, groupId, options = {}) {
  if (!isValidGenomeWindow(windowId)) {
    return { success: false, error: `Window '${windowId}' is not available` };
  }

  let group = pruneGroup(tabGroups.get(groupId));
  if (!group) {
    group = getOrCreateGroupForWindow(windowId);
  }

  const existingGroupId = windowToGroup.get(windowId);
  const win = getBrowserWindow(windowId);
  const anchorWindow = getBrowserWindow(group.activeWindowId);
  if (anchorWindow && win !== anchorWindow && typeof win.attachToHostOf === 'function') {
    const existingGroup = tabGroups.get(existingGroupId);
    const replacementWindowId = existingGroup?.windowIds.find(id => id !== windowId && isValidGenomeWindow(id));
    const attachResult = win.attachToHostOf(anchorWindow, { activate: false, replacementWindowId });
    if (attachResult?.success === false) return attachResult;
  }

  if (existingGroupId && existingGroupId !== group.groupId) {
    const existingGroup = tabGroups.get(existingGroupId);
    if (existingGroup) {
      existingGroup.windowIds = existingGroup.windowIds.filter(id => id !== windowId);
      pruneGroup(existingGroup);
    }
  }

  if (!group.windowIds.includes(windowId)) {
    group.windowIds.push(windowId);
  }
  windowToGroup.set(windowId, group.groupId);
  if (options.targetIndex !== undefined) {
    moveWindowIdInGroup(group, windowId, options.targetIndex);
  }

  if (options.activate !== false) {
    return activateWindowInGroup(windowId, options);
  }

  const activeWindow = getBrowserWindow(group.activeWindowId);
  const activeBounds = activeWindow && !activeWindow.isDestroyed() ? activeWindow.getBounds() : null;
  if (!win.__isGenomeViewHandle && !win.isDestroyed()) {
    if (activeBounds) {
      try {
        win.setBounds(activeBounds, false);
      } catch (error) {
        console.warn(`[WindowTabs] Failed to set inactive bounds for ${windowId}:`, error.message);
      }
    }
    showWindowWithoutStealingFocus(win);
  }
  if (options.broadcast !== false) broadcastGroup(group.groupId);
  return { success: true, windowId, groupId: group.groupId };
}

function watchNativeFullScreen(browserWindow) {
  const nativeWindow = getNativeWindow(browserWindow);
  if (nativeWindow && !nativeWindow.__codexomicsWindowTabsFullScreenHooked) {
    nativeWindow.__codexomicsWindowTabsFullScreenHooked = true;
    nativeWindow.on('enter-full-screen', broadcastAllWindowTabs);
    nativeWindow.on('leave-full-screen', broadcastAllWindowTabs);
  }
}

function registerWindowTab(browserWindow, options = {}) {
  const windowId = normalizeWindowId(browserWindow);
  if (!windowId || !browserWindow || browserWindow.isDestroyed()) {
    return { success: false, error: 'Invalid genome window for tab registration' };
  }

  if (!browserWindow.__codexomicsWindowTabsHooked) {
    browserWindow.__codexomicsWindowTabsHooked = true;
    browserWindow.on('closed', () => {
      unregisterWindowTab(windowId);
    });
    browserWindow.on('activated', () => {
      const group = tabGroups.get(windowToGroup.get(windowId));
      if (group && group.activeWindowId !== windowId) {
        group.activeWindowId = windowId;
        broadcastGroup(group.groupId);
      }
    });
  }

  watchNativeFullScreen(browserWindow);

  let groupId = windowToGroup.get(windowId) || options.groupId || null;
  const sourceWindowId = normalizeWindowId(options.sourceWindow);

  if (!groupId && sourceWindowId && sourceWindowId !== windowId) {
    groupId = getOrCreateGroupForWindow(sourceWindowId)?.groupId || null;
  }

  if (!groupId) {
    groupId = getOrCreateGroupForWindow(windowId)?.groupId || null;
  }

  return attachWindowToGroup(windowId, groupId, {
    activate: options.activate !== false,
    bounds: options.bounds,
  });
}

function unregisterWindowTab(windowId, { broadcast = true } = {}) {
  const groupId = windowToGroup.get(windowId);
  if (!groupId) return;

  const group = tabGroups.get(groupId);
  windowToGroup.delete(windowId);

  if (!group) return;
  group.windowIds = group.windowIds.filter(id => id !== windowId);

  if (group.activeWindowId === windowId) {
    group.activeWindowId = group.windowIds[0] || null;
  }

  const remainingGroup = pruneGroup(group);
  if (!broadcast) return;
  if (remainingGroup) {
    broadcastGroup(remainingGroup.groupId);
  } else {
    broadcastAllWindowTabs();
  }
}

function switchToWindowTab(targetWindowId, senderWindowId = null) {
  if (!targetWindowId) {
    return { success: false, error: 'targetWindowId is required' };
  }

  if (senderWindowId) {
    const senderGroup = getOrCreateGroupForWindow(senderWindowId);
    const targetGroupId = windowToGroup.get(targetWindowId);
    if (senderGroup && targetGroupId !== senderGroup.groupId) {
      return {
        success: false,
        error: `Window '${targetWindowId}' is not in the current window tab group`,
      };
    }
  }

  return activateWindowInGroup(targetWindowId);
}

function reorderWindowTab(targetWindowId, targetIndex, senderWindowId = null) {
  if (!targetWindowId) {
    return { success: false, error: 'targetWindowId is required' };
  }

  const groupId = windowToGroup.get(targetWindowId);
  const group = pruneGroup(tabGroups.get(groupId));
  if (!group) {
    return { success: false, error: `Window '${targetWindowId}' is not in a tab group` };
  }

  if (senderWindowId) {
    const senderGroupId = windowToGroup.get(senderWindowId);
    if (senderGroupId && senderGroupId !== group.groupId) {
      return { success: false, error: 'Tabs can only be reordered within the current window group' };
    }
  }

  moveWindowIdInGroup(group, targetWindowId, targetIndex);
  broadcastGroup(group.groupId);

  return {
    success: true,
    windowId: targetWindowId,
    groupId: group.groupId,
    tabs: getSnapshotForWindow(targetWindowId).tabs,
  };
}

function offsetBounds(bounds, offset = 34) {
  if (!bounds) return null;
  return {
    x: bounds.x + offset,
    y: bounds.y + offset,
    width: bounds.width,
    height: bounds.height,
  };
}

function getDetachedBounds(baseBounds, options = {}) {
  if (options.bounds && Number.isFinite(options.bounds.width) && Number.isFinite(options.bounds.height)) {
    return options.bounds;
  }

  const point = options.screenPoint;
  const atCursor = Number.isFinite(point?.x) && Number.isFinite(point?.y);
  const bounds = atCursor
    ? {
        x: Math.round(point.x - (options.offset?.x ?? Math.min(180, (baseBounds?.width || 1400) * 0.25))),
        y: Math.round(point.y - (options.offset?.y ?? 18)),
        width: baseBounds?.width || 1400,
        height: baseBounds?.height || 900,
      }
    : offsetBounds(baseBounds);
  if (!bounds || !screen) return bounds;

  // Use the destination display's work area, including negative monitor origins.
  const display = atCursor
    ? screen.getDisplayNearestPoint({ x: Math.round(point.x), y: Math.round(point.y) })
    : screen.getDisplayMatching(baseBounds);
  const area = display.workArea;
  const width = Math.min(bounds.width, area.width);
  const height = Math.min(bounds.height, area.height);
  return {
    x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)),
    width,
    height,
  };
}

function detachWindowTab(targetWindowId, senderWindowId = null, options = {}) {
  if (!targetWindowId) {
    return { success: false, error: 'targetWindowId is required' };
  }
  const groupId = windowToGroup.get(targetWindowId);
  const group = pruneGroup(tabGroups.get(groupId));
  if (!group || group.windowIds.length <= 1) {
    return { success: true, windowId: targetWindowId, detached: false, message: 'Window is already detached' };
  }

  const targetWindow = getBrowserWindow(targetWindowId);
  if (!targetWindow || targetWindow.isDestroyed()) {
    return { success: false, error: `Window '${targetWindowId}' is not available` };
  }

  const senderWindow = senderWindowId ? getBrowserWindow(senderWindowId) : null;
  const baseBounds =
    (senderWindow && !senderWindow.isDestroyed() && senderWindow.getBounds()) ||
    targetWindow.getBounds() ||
    getBoundsForActivation(group, targetWindowId);

  const wasActive = group.activeWindowId === targetWindowId;
  const detachedBounds = getDetachedBounds(baseBounds, options);
  if (typeof targetWindow.detachToNewHost === 'function') {
    const replacementWindowId = group.windowIds.find(id => id !== targetWindowId);
    const detachResult = targetWindow.detachToNewHost(detachedBounds, { activate: false, replacementWindowId });
    if (detachResult?.success === false) return detachResult;
    watchNativeFullScreen(targetWindow);
  }

  unregisterWindowTab(targetWindowId, { broadcast: false });
  const detachedGroup = getOrCreateGroupForWindow(targetWindowId);
  if (!targetWindow.__isGenomeViewHandle && wasActive) {
    const replacementWindow = getBrowserWindow(group.activeWindowId);
    if (replacementWindow && !replacementWindow.isDestroyed()) {
      if (baseBounds) replacementWindow.setBounds(baseBounds);
      replacementWindow.show();
    }
  }
  if (options.dragging) {
    workspaceHostManager.activateGenomeView(targetWindowId, { focusHost: false });
    targetWindow.showInactive();
    broadcastGroup(detachedGroup.groupId);
  } else {
    activateWindowInGroup(targetWindowId, { bounds: detachedBounds });
  }

  broadcastGroup(group.groupId);

  return {
    success: true,
    detached: true,
    windowId: targetWindowId,
    groupId: detachedGroup.groupId,
  };
}

function attachWindowTabToWindow(targetWindowId, anchorWindowId, targetIndex = null) {
  if (!targetWindowId) {
    return { success: false, error: 'targetWindowId is required' };
  }
  if (!anchorWindowId || !isValidGenomeWindow(anchorWindowId)) {
    return { success: false, error: 'A valid target window is required for tab merge' };
  }

  const anchorGroup = getOrCreateGroupForWindow(anchorWindowId);
  if (!anchorGroup) {
    return { success: false, error: `Target window '${anchorWindowId}' is not available` };
  }

  const previousGroupId = windowToGroup.get(targetWindowId);
  const result = attachWindowToGroup(targetWindowId, anchorGroup.groupId, {
    activate: true,
    targetIndex,
  });

  if (result?.success === false) return result;
  if (previousGroupId && previousGroupId !== anchorGroup.groupId) {
    broadcastGroup(previousGroupId);
  }

  return {
    success: true,
    windowId: targetWindowId,
    groupId: anchorGroup.groupId,
    tabs: getSnapshotForWindow(targetWindowId).tabs,
  };
}

// Native HTML drags suppress pointermove. Sample Electron's DIP coordinates until dragend.
const TEAR_OFF_MARGIN = 16;
let liveDrag = null;

function finishLiveDrag(drag, action) {
  if (liveDrag !== drag) return;
  liveDrag = null;
  clearTimeout(drag.timer);
  clearTimeout(drag.deadline);
  drag.sender.removeListener('destroyed', drag.cleanup);
  drag.sender.removeListener('render-process-gone', drag.cleanup);
  const host = drag.host;
  if (!host) {
    if (action === 'cancel' && drag.merged && isValidGenomeWindow(drag.anchor)) {
      attachWindowTabToWindow(drag.id, drag.anchor, drag.index);
    }
    return;
  }
  if (host.isDestroyed()) return;
  host.setIgnoreMouseEvents(false);
  if (action === 'drop' || host !== getNativeWindowForWindowId(drag.id)) return;
  if (host === drag.originalHost && !drag.anchor) {
    if (action === 'cancel') host.setBounds(drag.originalBounds, false);
    return;
  }
  if (
    action === 'cancel' &&
    isValidGenomeWindow(drag.anchor) &&
    attachWindowTabToWindow(drag.id, drag.anchor, drag.index).success
  ) {
    return;
  }
  const bounds = host.getBounds();
  host.setBounds(getDetachedBounds(bounds, { screenPoint: screen.getCursorScreenPoint(), offset: drag.offset }), false);
  activateWindowInGroup(drag.id);
}

function followTabDrag(drag) {
  if (liveDrag !== drag) return;
  try {
    const point = screen.getCursorScreenPoint();
    if (!drag.host) {
      if (windowToGroup.get(drag.id) !== drag.groupId || drag.source.isDestroyed()) return drag.cleanup();
      const bar = drag.source.getContentBounds();
      if (
        point.x < bar.x - TEAR_OFF_MARGIN ||
        point.x > bar.x + bar.width + TEAR_OFF_MARGIN ||
        point.y < bar.y - TEAR_OFF_MARGIN ||
        point.y > bar.y + workspaceHostManager.HOST_BAR_HEIGHT + TEAR_OFF_MARGIN
      ) {
        if (tabGroups.get(drag.groupId)?.windowIds.length > 1) {
          const result = detachWindowTab(drag.id, null, { screenPoint: point, dragging: true, offset: drag.offset });
          if (!result.detached) return drag.cleanup();
        } else if (drag.source.isFullScreen() || drag.source.isMaximized?.()) {
          return drag.cleanup();
        }
        drag.host = getNativeWindowForWindowId(drag.id);
        drag.host.setIgnoreMouseEvents(true);
      }
    }
    if (drag.host) {
      if (
        drag.host.isDestroyed() ||
        drag.host !== getNativeWindowForWindowId(drag.id) ||
        tabGroups.get(windowToGroup.get(drag.id))?.windowIds.length !== 1
      ) {
        return drag.cleanup();
      }
      const x = point.x - drag.offset.x;
      const y = point.y - drag.offset.y;
      if (x !== drag.x || y !== drag.y) {
        drag.host.setPosition(x, y, false);
        drag.x = x;
        drag.y = y;
      }
    }
    drag.timer = setTimeout(() => followTabDrag(drag), 16);
  } catch (error) {
    drag.cleanup();
    console.warn('[WindowTabs] Drag interrupted:', error.message);
  }
}

function beginLiveDrag(sender, id, dragId, offset) {
  const groupId = windowToGroup.get(id);
  const group = pruneGroup(tabGroups.get(groupId));
  const source = getNativeWindowForWindowId(id);
  const key = getTabDragKey(id, dragId);
  if (
    !key ||
    !group ||
    !group.windowIds.includes(id) ||
    source?.webContents !== sender ||
    !Number.isFinite(offset?.x) ||
    !Number.isFinite(offset?.y)
  ) {
    return false;
  }
  liveDrag?.cleanup();
  const drag = {
    id,
    key,
    sender,
    source,
    originalHost: source,
    originalBounds: source.getBounds(),
    groupId,
    index: group.windowIds.indexOf(id),
    anchor: group.windowIds.find(other => other !== id),
    offset: { x: Math.max(0, Math.min(320, Math.round(offset.x))), y: Math.max(0, Math.min(38, Math.round(offset.y))) },
    cleanup: () => finishLiveDrag(drag, 'drop'),
  };
  liveDrag = drag;
  sender.once('destroyed', drag.cleanup);
  sender.once('render-process-gone', drag.cleanup);
  drag.deadline = setTimeout(drag.cleanup, 120000);
  followTabDrag(drag);
  return true;
}

// Only the title bar receiving Chromium's dragover knows which visible strip is under
// the pointer. The drag payload itself is protected until drop, so use the active session.
function mergeHoveredTab(sender, targetIndex) {
  const drag = liveDrag;
  if (!drag || !Number.isInteger(targetIndex)) return false;
  const anchor = getWindowIdFromWebContents(sender);
  const target = getNativeWindowForWindowId(anchor);
  if (
    !target ||
    target.webContents !== sender ||
    target === getNativeWindowForWindowId(drag.id) ||
    !target.isVisible() ||
    target.isMinimized()
  ) {
    return false;
  }
  const point = screen.getCursorScreenPoint();
  const bar = target.getContentBounds();
  if (
    point.x < bar.x ||
    point.x >= bar.x + bar.width ||
    point.y < bar.y ||
    point.y >= bar.y + workspaceHostManager.HOST_BAR_HEIGHT
  ) {
    return false;
  }

  const floating = drag.host;
  floating?.setIgnoreMouseEvents(false);
  const result = workspaceHostManager.moveGenomeInStrip(anchor, drag.id, targetIndex, index =>
    attachWindowTabToWindow(drag.id, anchor, index)
  );
  if (!result.success) {
    if (floating && !floating.isDestroyed()) floating.setIgnoreMouseEvents(true);
    return false;
  }
  // Moving the only tab closes its old host. Otherwise the original renderer
  // continues to own dragend, even after another tear-off in the same gesture.
  drag.merged = true;
  drag.host = null;
  drag.source = target;
  drag.groupId = result.groupId;
  drag.x = drag.y = undefined;
  return true;
}

function dropWindowTab(targetWindowId, anchorWindowId, targetIndex, dragId) {
  const dragKey = getTabDragKey(targetWindowId, dragId);
  if (!dragKey || !anchorWindowId) return { success: false, error: 'Invalid window tab drop' };
  if (handledTabDrops.has(dragKey)) return handledTabDrops.get(dragKey);

  if (liveDrag?.key === dragKey) liveDrag.cleanup();
  const groupId = windowToGroup.get(anchorWindowId);
  const result = workspaceHostManager.moveGenomeInStrip(anchorWindowId, targetWindowId, targetIndex, index =>
    groupId && groupId === windowToGroup.get(targetWindowId)
      ? reorderWindowTab(targetWindowId, index, anchorWindowId)
      : attachWindowTabToWindow(targetWindowId, anchorWindowId, index)
  );
  // A rejected drop must not turn into an unrelated tear-off on dragend.
  handledTabDrops.set(dragKey, result.success ? { success: true, windowId: targetWindowId } : result);
  setTimeout(() => handledTabDrops.delete(dragKey), DRAG_DROP_RETENTION_MS).unref?.();
  return result;
}

function closeWindowTab(targetWindowId) {
  if (!targetWindowId) {
    return { success: false, error: 'targetWindowId is required' };
  }

  const targetWindow = getBrowserWindow(targetWindowId);
  if (!targetWindow || targetWindow.isDestroyed()) {
    return { success: false, error: `Window '${targetWindowId}' is not available` };
  }

  const groupId = windowToGroup.get(targetWindowId);
  const group = pruneGroup(tabGroups.get(groupId));
  const replacementWindowId =
    group && group.activeWindowId === targetWindowId
      ? group.windowIds.find(windowId => windowId !== targetWindowId) || null
      : null;

  unregisterWindowTab(targetWindowId, { broadcast: false });
  targetWindow.close();

  if (replacementWindowId && isValidGenomeWindow(replacementWindowId)) {
    activateWindowInGroup(replacementWindowId);
  } else if (tabGroups.has(groupId)) {
    broadcastGroup(groupId);
  } else {
    broadcastAllWindowTabs();
  }

  return { success: true, windowId: targetWindowId, closed: true };
}

function toggleFullScreenForWindowTab(targetWindowId) {
  if (!targetWindowId) {
    return { success: false, error: 'targetWindowId is required' };
  }

  const nativeWindow = getNativeWindowForWindowId(targetWindowId);
  if (!nativeWindow || nativeWindow.isDestroyed?.()) {
    return { success: false, error: `Window '${targetWindowId}' is not available` };
  }

  const isFullScreen = !nativeWindow.isFullScreen();
  nativeWindow.setFullScreen(isFullScreen);
  broadcastAllWindowTabs();

  return { success: true, windowId: targetWindowId, isFullScreen };
}

function attachAllWindowsToGroup(anchorWindowId) {
  if (!anchorWindowId || !isValidGenomeWindow(anchorWindowId)) {
    return { success: false, error: 'No active genome window is available for grouping' };
  }

  const anchorGroup = getOrCreateGroupForWindow(anchorWindowId);
  const anchorWindow = getBrowserWindow(anchorWindowId);
  // Preserve each source strip's order even when registry creation order interleaves hosts.
  const otherWindowIds = [];
  const visited = new Set([anchorGroup.groupId]);
  for (const id of windowRegistry.keys()) {
    if (visited.has(windowToGroup.get(id))) continue;
    const source = getOrCreateGroupForWindow(id);
    if (!source) continue;
    visited.add(source.groupId);
    otherWindowIds.push(...source.windowIds);
  }

  const collectDocuments = workspaceHostManager.prepareDocumentCollection(anchorWindowId, otherWindowIds);
  if (!collectDocuments && !otherWindowIds.length && anchorGroup.activeWindowId === anchorWindowId && anchorWindow.isFocused()) {
    return {
      success: true,
      windowId: anchorWindowId,
      previousActiveWindowId: anchorWindowId,
      groupId: anchorGroup.groupId,
      tabs: getSnapshotForWindow(anchorWindowId).tabs,
    };
  }

  for (const windowId of otherWindowIds) {
    const result = attachWindowToGroup(windowId, anchorGroup.groupId, { activate: false, broadcast: false });
    if (!result.success) {
      broadcastAllWindowTabs();
      return result;
    }
  }

  const result = activateWindowInGroup(anchorWindowId, { bounds: anchorWindow.getBounds() });
  if (result.success) collectDocuments?.();
  return result;
}

function createWindowLevelTab(senderWindowId) {
  if (typeof createWindow !== 'function') {
    return { success: false, error: 'Window creation is not available' };
  }

  const sourceWindow = getBrowserWindow(senderWindowId);
  const group = getOrCreateGroupForWindow(senderWindowId);
  const newWindow = createWindow({
    workspaceTabGroupId: group?.groupId || null,
    workspaceSourceWindow: sourceWindow || null,
  });

  return {
    success: true,
    windowId: newWindow?.windowId || null,
    groupId: group?.groupId || null,
  };
}

function notifyWindowGenomeNameChanged(windowId) {
  const groupId = windowToGroup.get(windowId);
  if (groupId) {
    broadcastGroup(groupId);
  } else {
    sendSnapshotToWindow(windowId);
  }
}

function registerWindowTabIpcHandlers() {
  if (ipcHandlersRegistered) return;
  ipcHandlersRegistered = true;

  ipcMain.handle('window-tabs:list', async event => {
    return getSnapshotForWindow(getWindowIdFromWebContents(event.sender));
  });

  ipcMain.handle('window-tabs:switch', async (event, targetWindowId) => {
    return switchToWindowTab(targetWindowId, getWindowIdFromWebContents(event.sender));
  });

  ipcMain.handle('window-tabs:detach', async (event, targetWindowId) => {
    const senderWindowId = getWindowIdFromWebContents(event.sender);
    return detachWindowTab(targetWindowId || senderWindowId, senderWindowId);
  });

  ipcMain.handle('window-tabs:drag-start', (event, id, dragId, offset) =>
    beginLiveDrag(event.sender, id, dragId, offset)
  );
  ipcMain.handle('window-tabs:drag-over', (event, targetIndex) => mergeHoveredTab(event.sender, targetIndex));
  ipcMain.handle('window-tabs:drag-end', (event, dragId, cancelled) => {
    const drag = liveDrag;
    if (drag?.sender !== event.sender || drag.key !== getTabDragKey(drag.id, dragId)) return;
    finishLiveDrag(drag, cancelled ? 'cancel' : 'release');
  });

  ipcMain.handle('window-tabs:detach-at', async (event, targetWindowId, screenPoint, dragId) => {
    const senderWindowId = getWindowIdFromWebContents(event.sender);
    const windowId = targetWindowId || senderWindowId;
    const groupId = windowToGroup.get(senderWindowId);
    if (!groupId || windowToGroup.get(windowId) !== groupId) {
      return { success: true, windowId, detached: false };
    }

    const dragKey = getTabDragKey(windowId, dragId);
    if (dragKey) {
      // Source dragend and destination drop travel through separate renderers.
      // Give a cross-window drop time to arrive before treating "none" as a tear-off.
      if (!handledTabDrops.has(dragKey)) {
        await new Promise(resolve => setTimeout(resolve, DRAG_DROP_SETTLE_MS));
      }
      if (handledTabDrops.has(dragKey) || windowToGroup.get(windowId) !== groupId) {
        return { success: true, windowId, detached: false };
      }
    }

    return detachWindowTab(windowId, senderWindowId, { screenPoint });
  });

  ipcMain.handle('window-tabs:attach-all', async event => {
    const anchor = getWindowIdFromWebContents(event.sender);
    if (anchor) return attachAllWindowsToGroup(anchor);
    const host = BrowserWindow.fromWebContents(event.sender);
    const source = host?.__activeDocument?.source;
    const workspace = source && workspaceHostManager.getWorkspaceForWindowId(source.windowId);
    return attachAllWindowsToGroup(workspace?.activeViewId);
  });

  ipcMain.handle('window-tabs:reorder', async (event, targetWindowId, targetIndex) => {
    return reorderWindowTab(targetWindowId, targetIndex, getWindowIdFromWebContents(event.sender));
  });

  ipcMain.handle('window-tabs:attach-to-window', async (event, targetWindowId, targetIndex, dragId) => {
    const anchorWindowId = getWindowIdFromWebContents(event.sender);
    return dragId === undefined
      ? attachWindowTabToWindow(targetWindowId, anchorWindowId, targetIndex)
      : dropWindowTab(targetWindowId, anchorWindowId, targetIndex, dragId);
  });

  ipcMain.handle('window-tabs:close', async (event, targetWindowId) => {
    return closeWindowTab(targetWindowId || getWindowIdFromWebContents(event.sender));
  });

  ipcMain.handle('window-tabs:toggle-fullscreen', async event => {
    return toggleFullScreenForWindowTab(getWindowIdFromWebContents(event.sender));
  });

  ipcMain.handle('window-tabs:new-tab', async (event, options) => {
    const tab = createWindowLevelTab(getWindowIdFromWebContents(event.sender));
    if (!options?.waitForTools || !tab.success) return tab;

    // DOM readiness precedes registration of the renderer's tool handlers.
    const contents = getBrowserWindow(tab.windowId)?.webContents;
    if (!contents || contents.isDestroyed()) return { ...tab, success: false, error: 'New tab unavailable' };
    return new Promise(resolve => {
      const finish = error => {
        clearTimeout(timer);
        ipcMain.removeListener('internal-mcp-server-ready', ready);
        contents.removeListener('destroyed', closed);
        resolve(error ? { ...tab, success: false, error } : tab);
      };
      const ready = event => {
        if (event.sender === contents) finish();
      };
      const closed = () => finish('New tab closed before initialization');
      const timer = setTimeout(() => finish('New tab created but tool initialization timed out'), 15000);
      contents.once('destroyed', closed);
      ipcMain.on('internal-mcp-server-ready', ready);
    });
  });
}

module.exports = {
  tabGroups,
  windowToGroup,
  setWindowTabsDependencies,
  registerWindowTabIpcHandlers,
  registerWindowTab,
  unregisterWindowTab,
  switchToWindowTab,
  reorderWindowTab,
  detachWindowTab,
  attachWindowTabToWindow,
  closeWindowTab,
  toggleFullScreenForWindowTab,
  attachAllWindowsToGroup,
  createWindowLevelTab,
  getSnapshotForWindow,
  broadcastAllWindowTabs,
  notifyWindowGenomeNameChanged,
};
