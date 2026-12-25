'use strict';

// One transaction compares and advances a revision, including the file snapshots.
// Multiple genome windows may open the same local notebook.
class ActionProjectStore {
  constructor(factory = window.indexedDB) {
    this.factory = factory;
  }

  async transact(mode, operation, includeAssociationIndex = false) {
    if (!this.factory) throw new Error('Storage unavailable');
    const db = await new Promise((resolve, reject) => {
      const request = this.factory.open('codexomics-actions', 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects');
        // Never scan or read existing notebook values to backfill the index.
        // A later ordinary user-authorized notebook save updates it atomically.
        if (!db.objectStoreNames.contains('associationIndex')) {
          db.createObjectStore('associationIndex').createIndex('projectId', 'projectId');
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(includeAssociationIndex ? ['projects', 'associationIndex'] : 'projects', mode);
        let result;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error || new Error('Conflict'));
        operation(
          tx.objectStore('projects'),
          value => {
            result = value;
          },
          () => tx.abort(),
          includeAssociationIndex ? tx.objectStore('associationIndex') : null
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

  // Update only the local review index, using the notebook's existing CAS.
  // The stored notes, files and all other fields are preserved verbatim; no
  // file is opened or copied and no external source is accessed.
  updateDesignReview(name, revision, records) {
    const Review = typeof module !== 'undefined' && module.exports
      ? require('./ActionDesignReview') : window.ActionDesignReview;
    if (typeof name !== 'string' || !name.trim() || name.length > 80 ||
        [...name].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
        !Number.isSafeInteger(revision) || revision < 1 || revision >= Number.MAX_SAFE_INTEGER) {
      return Promise.reject(new Error('Invalid notebook identity or revision'));
    }
    try {Review.validate(records);} catch (error) {return Promise.reject(error);}
    const next = structuredClone(records);
    return this.transact('readwrite', (store, done, conflict, index) => {
      const request = store.get(name);
      request.onsuccess = () => {
        if (request.result?.revision !== revision) return conflict();
        const projectId = request.result.catalogProjectId ?? null;
        if (projectId !== null && (typeof projectId !== 'string' || !projectId.length || projectId.length > 256 ||
          [...projectId].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127))) return conflict();
        // Keep the opaque catalog association revision consistent with the
        // review-only notebook CAS. Neither index stores review content.
        this.writeAssociationIndex(index, name, revision, projectId, () => {
          store.put({ ...request.result, designReview: next, revision: revision + 1 }, name);
          done(revision + 1);
        });
      };
    }, true);
  }

  writeAssociationIndex(index, name, revision, projectId, persist) {
    const previous = index.get(name);
    previous.onsuccess = () => {
      const recorded = previous.result;
      const id = recorded?.revision === revision && /^notebook_[0-9a-f-]{36}$/.test(recorded?.id || '')
        ? recorded.id
        : `notebook_${crypto.randomUUID()}`;
      // Internal store key is never returned by Project Manager.
      index.put({ id, projectId, revision: revision + 1 }, name);
      persist();
    };
  }

  write(name, revision, snapshot) {
    if (typeof name !== 'string' || !name.trim() || name.length > 80 || [...name].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
        !Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) {
      return Promise.reject(new Error('Invalid notebook identity or revision'));
    }
    const projectId = snapshot?.catalogProjectId ?? null;
    if (
      projectId !== null &&
      (typeof projectId !== 'string' || !projectId.length || projectId.length > 256 ||
        [...projectId].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127))
    ) {
      return Promise.reject(new Error('Invalid catalog project identity'));
    }
    return this.transact('readwrite', (store, done, conflict, index) => {
      const request = store.get(name);
      request.onsuccess = () => {
        if ((request.result?.revision ?? 0) !== revision) return conflict();
        if (!snapshot) {
          store.delete(name);
          index.delete(name);
          done(revision + 1);
          return;
        }
        this.writeAssociationIndex(index, name, revision, projectId, () => {
          store.put({ ...snapshot, revision: revision + 1 }, name);
          done(revision + 1);
        });
      };
    }, true);
  }
}

if (typeof window !== 'undefined') window.ActionProjectStore = ActionProjectStore;
if (typeof module !== 'undefined') module.exports = ActionProjectStore;
