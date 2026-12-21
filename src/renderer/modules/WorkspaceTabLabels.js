// Assign labels in strip order. Keep IDs and original genome names intact for routing and bindings.
window.workspaceTabLabels = function workspaceTabLabels(tabs) {
  const newTab = window.i18nManager?.copy?.('New Tab') || 'New Tab';
  const labels = new Map();
  const used = new Set();
  for (const tab of tabs) {
    const title = String(tab.title || '')
      .replace(/\s*\[win_[^\]]+\]\s*$/i, '')
      .replace(/(?:^|\s+[-–—|]\s+)CodeXomics(?:\s+v[\d.]+)?\s*$/i, '')
      .replace(/^CodeXomics(?:\s+v[\d.]+)?\s+[-–—|]\s+/i, '')
      .trim();
    const base = tab.genomeName || (!title || title === 'New Tab' || title === tab.windowId ? newTab : title);
    let label = base;
    // Put the number first so it survives ellipsis on narrow tabs and scope pills.
    for (let number = 2; used.has(label); number++) label = number + ' · ' + base;
    used.add(label);
    labels.set(tab.windowId, label);
  }
  return labels;
};
