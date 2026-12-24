'use strict';

// One transaction compares and advances a revision, including the file snapshots.
// Multiple genome windows may open the same local notebook.
class ActionProjectStore {
  constructor(factory = window.indexedDB) {
    this.factory = factory;
  }

  async transact(mode, operation) {
    if (!this.factory) throw new Error('Storage unavailable');
    const db = await new Promise((resolve, reject) => {
      const request = this.factory.open('codexomics-actions', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('projects');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('projects', mode);
        let result;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error || new Error('Conflict'));
        operation(
          tx.objectStore('projects'),
          value => {
            result = value;
          },
          () => tx.abort()
        );
      });
    } finally {
      db.close();
    }
  }

  read(name) {
    return this.transact('readonly', (store, done) => {
      const request = name === undefined ? store.getAllKeys() : store.get(name);
      request.onsuccess = () => done(request.result);
    });
  }

  write(name, revision, snapshot) {
    if (typeof name !== 'string' || !name.trim() || name.length > 80 || [...name].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
        !Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) {
      return Promise.reject(new Error('Invalid notebook identity or revision'));
    }
    return this.transact('readwrite', (store, done, conflict) => {
      const request = store.get(name);
      request.onsuccess = () => {
        if ((request.result?.revision ?? 0) !== revision) return conflict();
        if (snapshot) store.put({ ...snapshot, revision: revision + 1 }, name);
        else store.delete(name);
        done(revision + 1);
      };
    });
  }
}

if (typeof window !== 'undefined') window.ActionProjectStore = ActionProjectStore;
if (typeof module !== 'undefined') module.exports = ActionProjectStore;
