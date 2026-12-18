'use strict';

// A snapshot of open views. A source can have several views, each with its own
// display state. Only a unique source + revision can replace a missing view.
class GenomeRegistry {
  constructor(windows = []) {
    this.byWindow = new Map();
    this.byGenome = new Map();
    this.byHeadlessGenome = new Map();
    for (const tab of windows) {
      this.byWindow.set(tab.windowId, tab);
      if (!tab.genomeId || tab.savedSummary) continue;
      const bucket = tab.headlessGenome ? this.byHeadlessGenome : this.byGenome;
      if (!bucket.has(tab.genomeId)) bucket.set(tab.genomeId, []);
      bucket.get(tab.genomeId).push(tab);
    }
  }

  bind(windowIds) {
    return windowIds.map(windowId => {
      const tab = this.byWindow.get(windowId);
      return { windowId, genomeId: tab?.genomeId || null, sourceSha256: tab?.sourceSha256 || null };
    });
  }

  resolve(bindings) {
    const windowIds = new Set();
    for (const binding of bindings) {
      if (typeof binding?.windowId !== 'string' || !binding.windowId) continue;
      const { windowId, genomeId, sourceSha256 } = binding;
      const original = this.byWindow.get(windowId);
      if (original) {
        if ((original.genomeId || null) === genomeId && (original.sourceSha256 || null) === sourceSha256) {
          windowIds.add(windowId);
        }
      } else if (genomeId && sourceSha256 && !windowId.startsWith('summary_')) {
        const bucket = windowId.startsWith('headless_') ? this.byHeadlessGenome : this.byGenome;
        const matches = bucket.get(genomeId)?.filter(tab => tab.sourceSha256 === sourceSha256);
        if (matches?.length === 1) windowIds.add(matches[0].windowId);
      }
    }
    return { windowIds: [...windowIds], unresolvedCount: bindings.length - windowIds.size };
  }
}

if (typeof module !== 'undefined' && module.exports) module.exports = GenomeRegistry;
else window.GenomeRegistry = GenomeRegistry;
