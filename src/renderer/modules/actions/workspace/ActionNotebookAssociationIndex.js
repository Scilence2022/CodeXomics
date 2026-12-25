'use strict';

// Project Manager's explicit, read-only metadata view. This module has no
// snapshot-loading API and never opens a notebook value, report, file or path.
class ActionNotebookAssociationIndex {
  static MAX_ROWS = 100;

  constructor(factory = window.indexedDB) {
    this.factory = factory;
  }

  static validProjectId(id) {
    return typeof id === 'string' && id.length > 0 && id.length <= 256 &&
      ![...id].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
  }

  async readProject(projectId) {
    if (!ActionNotebookAssociationIndex.validProjectId(projectId)) throw new Error('Invalid catalog project identity');
    if (!this.factory) throw new Error('Storage unavailable');
    const db = await new Promise((resolve, reject) => {
      // Opening without a version never upgrades legacy notebooks, and an
      // absent database is not created just to inspect associations.
      let absent = false;
      const request = this.factory.open('codexomics-actions');
      request.onupgradeneeded = () => {
        absent = true;
        request.transaction.abort();
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => absent ? resolve(null) : reject(new Error('Storage unavailable'));
    });
    const unindexed = { status: 'unindexed', entries: [], omitted: false };
    if (!db) return unindexed;
    try {
      if (!db.objectStoreNames.contains('associationIndex')) return unindexed;
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(['associationIndex', 'projects'], 'readonly');
        const metadata = tx.objectStore('associationIndex');
        const projects = tx.objectStore('projects');
        const entries = [];
        const seen = new Set();
        let omitted = false;
        let scanned = 0;
        tx.oncomplete = () => resolve({ status: 'indexed', entries, omitted });
        tx.onabort = () => reject(new Error('Association index unavailable'));
        const request = metadata.index('projectId').openCursor(projectId);
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          if (scanned++ >= ActionNotebookAssociationIndex.MAX_ROWS) {
            omitted = true;
            return;
          }
          const value = cursor.value;
          if (
            value?.projectId !== projectId ||
            typeof value.id !== 'string' ||
            !/^notebook_[0-9a-f-]{36}$/.test(value.id) ||
            !Number.isSafeInteger(value.revision) ||
            value.revision < 1 ||
            seen.has(value.id)
          ) {
            omitted = true;
            cursor.continue();
            return;
          }
          seen.add(value.id);
          // Existence check only; getKey does not retrieve notebook content.
          const check = projects.getKey(cursor.primaryKey);
          check.onsuccess = () => {
            entries.push({
              id: value.id,
              revision: value.revision,
              availability: check.result === undefined ? 'missing' : 'indexed',
            });
            cursor.continue();
          };
        };
      });
    } finally {
      db.close();
    }
  }
}

if (typeof window !== 'undefined') window.ActionNotebookAssociationIndex = ActionNotebookAssociationIndex;
if (typeof module !== 'undefined') module.exports = ActionNotebookAssociationIndex;
