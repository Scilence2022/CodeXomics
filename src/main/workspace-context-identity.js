'use strict';

/**
 * Metadata from existing workspace handles only. An owner is provenance,
 * never an implicit read target or a substitute for an absent active tab.
 */
function isLive(handle) {
  return Boolean(handle && typeof handle.isDestroyed === 'function' && !handle.isDestroyed());
}

function describeDocumentContext(workspace, doc, getViewHandle, isActive = false) {
  const source = doc?.source;
  const id = typeof source?.windowId === 'string' ? source.windowId : null;
  // Object identity matters: a reused window ID is not the original owner.
  const owner = id && typeof getViewHandle === 'function' ? getViewHandle(id) : null;
  const ownerAvailable = isLive(source) && owner === source;
  const ownerStatus = !ownerAvailable
    ? 'unavailable'
    : (workspace?.viewIds || []).includes(id)
      ? 'available'
      : 'out_of_scope';
  return {
    contextKind: 'document',
    ownerWindowId: ownerAvailable ? id : null,
    ownerStatus,
    metadataStatus: isActive && isLive(doc) ? 'not_queried' : 'out_of_scope',
  };
}

function describeActiveContext(workspace, getViewHandle, getGenomeWindow = getViewHandle) {
  const workspaceId = workspace?.workspaceId || null;
  const base = {
    contextId: null,
    kind: 'none',
    workspaceId,
    ownerWindowId: null,
    ownerStatus: 'not_applicable',
    status: 'unavailable',
  };
  if (!workspace) return base;
  if (workspace.activeDocumentId != null) {
    const doc = workspace.documents?.get(workspace.activeDocumentId);
    if (!isLive(doc) || typeof doc.contextId !== 'string' || !doc.contextId) {
      return { ...base, kind: 'document', ownerStatus: 'unavailable' };
    }
    const info = describeDocumentContext(workspace, doc, getViewHandle, true);
    return {
      contextId: doc.contextId,
      kind: 'document',
      workspaceId,
      ownerWindowId: info.ownerWindowId,
      ownerStatus: info.ownerStatus,
      status: 'not_queried',
    };
  }
  const windowId = workspace.activeViewId;
  if (typeof windowId !== 'string' || !workspace.viewIds?.includes(windowId) || !isLive(getGenomeWindow?.(windowId))) {
    return base;
  }
  return {
    contextId: windowId,
    kind: 'genome',
    workspaceId,
    ownerWindowId: windowId,
    ownerStatus: 'available',
    status: 'not_queried',
  };
}

function withPinnedMetadata(windows, ids) {
  const selected = new Set(ids);
  return windows.map(row => ({ ...row, metadataStatus: selected.has(row.windowId) ? 'not_queried' : 'out_of_scope' }));
}

module.exports = { describeDocumentContext, describeActiveContext, withPinnedMetadata };
