'use strict';

// Build a read index without changing archival order or replacing record objects.
function indexExperimentHistory(records) {
  if (!Array.isArray(records)) throw new Error('Invalid experiment records');
  const latest = new Map();
  const versions = new Map();
  for (const item of records) {
    if (typeof item?.id !== 'string' || !item.id.trim() || !Number.isSafeInteger(item.version) || item.version < 1) {
      throw new Error('Invalid experiment records');
    }
    if (!versions.has(item.id)) versions.set(item.id, new Map());
    const history = versions.get(item.id);
    if (history.has(item.version)) {
      throw new Error(`Duplicate experiment version ${item.version} for record ${item.id}`);
    }
    history.set(item.version, item);
    if (!latest.has(item.id) || latest.get(item.id).version < item.version) latest.set(item.id, item);
  }
  return {
    latest,
    find: (id, version) => versions.get(id)?.get(version),
    history: id => Array.from(versions.get(id)?.values() || []).sort((a, b) => a.version - b.version),
  };
}

if (typeof module !== 'undefined' && module.exports) module.exports = indexExperimentHistory;
else window.indexExperimentHistory = indexExperimentHistory;
