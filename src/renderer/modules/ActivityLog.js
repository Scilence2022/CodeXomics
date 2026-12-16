// One local history shared by all genome renderers. Keep only summaries, never raw requests or results.
class ActivityLog {
  static limit = 500;
  entries = [];

  constructor(browser) {
    this.browser = browser;
    this.dialog = document.getElementById('activityLogDialog');
    if (!this.dialog) return;
    try {
      if (!window.indexedDB) throw new Error('IndexedDB unavailable');
      this.channel = new BroadcastChannel('codexomics-activity');
      this.database = this.openDatabase();
      this.channel.onmessage = event => {
        if (event.data === 'clear') clearTimeout(this.positionTimer);
        if (this.dialog.open || event.data === 'clear') this.sync('read');
        else this.stale = true;
      };
      this.ready = this.sync('read');
    } catch {
      this.storageFailed = true;
    }
    const find = selector => this.dialog.querySelector(selector);
    this.search = find('input');
    this.category = find('#activityCategory');
    this.status = find('#activityStatus');
    this.list = find('ol');
    this.exportButton = find('#activityExport');
    this.clearButton = find('#activityClear');
    document.getElementById('activityLogBtn').addEventListener('click', () => this.open());
    this.dialog.addEventListener('input', () => this.render());
    find('#activityClose').addEventListener('click', () => this.dialog.close());
    this.clearButton.addEventListener('click', async () => {
      if (!window.confirm(this.t('confirm'))) return;
      clearTimeout(this.positionTimer);
      if (this.database) {
        if (!(await this.sync('clear'))) return;
      } else {
        this.entries = [];
      }
      this.search.value = this.category.value = this.status.value = '';
      this.render();
    });
    this.exportButton.addEventListener('click', () => this.exportVisible());
    for (const [event, action] of Object.entries({
      llmConfigurationChanged: 'provider',
      'chatbox-settingsChanged': 'chatPrefs',
      multiAgentSettingsChanged: 'agents',
    })) {
      window.addEventListener(event, () => this.record('settings', 'success', { action }));
    }
    window.addEventListener('app-language-changed', () => {
      if (this.dialog.open) this.render();
    });
  }

  t(key, values = {}) {
    return window.i18nManager.t('common:activity.' + key, values);
  }

  open() {
    if (!this.dialog) return false;
    if (this.stale) {
      this.stale = false;
      this.sync('read');
    }
    this.render();
    if (!this.dialog.open) this.dialog.showModal();
    this.search?.focus();
    return true;
  }

  openDatabase() {
    return new Promise((resolve, reject) => {
      const request = window.indexedDB.open('codexomics-activity', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('events', { autoIncrement: true });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  // IndexedDB serializes writes across tabs. Read the updated snapshot inside
  // the same transaction so a stale renderer never writes back its own list.
  async sync(operation, entry) {
    try {
      const db = await this.database;
      const entries = await new Promise((resolve, reject) => {
        const tx = db.transaction('events', operation === 'read' ? 'readonly' : 'readwrite');
        const store = tx.objectStore('events');
        let snapshot;
        const read = () => {
          snapshot = store.getAll();
        };
        tx.oncomplete = () => resolve(snapshot.result.reverse());
        tx.onabort = () => reject(tx.error);
        if (operation === 'append') {
          const added = store.add(entry);
          added.onsuccess = () => {
            const cutoff = added.result - ActivityLog.limit;
            if (cutoff > 0) store.delete(IDBKeyRange.upperBound(cutoff));
            read();
          };
        } else {
          if (operation === 'clear') store.clear();
          read();
        }
      });
      this.entries = entries;
      this.storageFailed = false;
      if (operation !== 'read') this.channel.postMessage(operation);
      return true;
    } catch (error) {
      console.warn('Activity log storage unavailable', error);
      this.storageFailed = true;
      if (entry) this.addInMemory(entry);
      return false;
    } finally {
      this.scheduleRender();
    }
  }

  addInMemory(entry) {
    this.entries.unshift(entry);
    if (this.entries.length > ActivityLog.limit) this.entries.pop();
  }

  record(category, status, detail) {
    if (this.browser?.chatManager?.isBenchmarkMode?.()) return;
    const entry = { time: new Date().toISOString(), category, status, detail };
    if (this.browser?.windowId != null) entry.windowId = this.browser.windowId;
    if (this.database) return this.sync('append', entry);
    this.addInMemory(entry);
    this.scheduleRender();
  }

  scheduleRender() {
    // Rendering must never affect the outcome of a file or tool operation.
    if (this.dialog?.open && !this.pendingRender) {
      this.pendingRender = requestAnimationFrame(() => {
        this.pendingRender = null;
        if (this.dialog.open) this.render();
      });
    }
  }

  file(path, status, category = 'import') {
    this.record(category, status, String(path).split(/[\\/]/).pop());
  }

  tool(name, context, status) {
    if (context?.internalContextFetch) return;
    const source = context?.source === 'cli' ? 'CLI' : context?.source === 'mcp' ? 'MCP' : 'ChatBox';
    this.record('tool', status, source + ' · ' + name);
  }

  // A continuous gesture can emit a position update on every frame.
  position(source, chromosome, start, end) {
    if (this.browser?.chatManager?.isBenchmarkMode?.()) return;
    if (!['navigation', 'zoom', 'drag', 'ruler'].includes(source) || !chromosome) return;
    const action = source === 'navigation' ? 'navigate' : source;
    const detail = { action, region: String(chromosome).split(/[\\/]/).pop().slice(0, 80) + ':' + start + '-' + end };
    clearTimeout(this.positionTimer);
    this.positionTimer = setTimeout(() => this.record('navigation', 'success', detail), 400);
  }

  tracks(before, after) {
    const shown = [...after].filter(id => !before.has(id)).length;
    const hidden = [...before].filter(id => !after.has(id)).length;
    if (shown || hidden) this.record('tracks', 'success', { action: 'visibility', shown, hidden });
  }

  describe(entry) {
    const { detail } = entry;
    const parts = [];
    const tabNumber = id => String(id).replace(/^win_(\d+)_\d+$/, '$1');
    if (entry.windowId != null) parts.push(this.t('windowLabel', { id: tabNumber(entry.windowId) }));
    if (entry.category === 'edit' && !detail.action) parts.push(this.t('summary', detail));
    else if (detail?.action) {
      const values = entry.category === 'tab' ? { id: tabNumber(detail.id) } : detail;
      parts.push(this.t(detail.action, values));
      if (detail.region) parts.push(detail.region);
    } else parts.push(detail);
    return parts.join(' · ');
  }

  visibleEntries() {
    const query = this.search.value.trim().toLowerCase();
    return this.entries.filter(
      entry =>
        (!this.category.value || entry.category === this.category.value) &&
        (!this.status.value || entry.status === this.status.value) &&
        (!query || this.describe(entry).toLowerCase().includes(query))
    );
  }

  render() {
    this.dialog.querySelector('[role="alert"]').hidden = !this.storageFailed;
    const visible = this.visibleEntries();
    this.exportButton.disabled = !visible.length;
    this.clearButton.disabled = !this.entries.length;
    this.dialog.querySelector('output').textContent = this.t('count', {
      shown: visible.length,
      total: this.entries.length,
    });
    const format = new Intl.DateTimeFormat(document.documentElement.lang || undefined, {
      dateStyle: 'short',
      timeStyle: 'medium',
    });
    const rows = visible.map(entry => {
      const row = document.createElement('li');
      row.dataset.status = entry.status;
      const time = document.createElement('time');
      time.dateTime = entry.time;
      time.textContent = format.format(new Date(entry.time));
      const label = document.createElement('strong');
      label.textContent = this.t(entry.category);
      const detail = document.createElement('span');
      detail.textContent = this.describe(entry);
      const status = document.createElement('b');
      status.textContent = this.t(entry.status);
      row.append(time, label, detail, status);
      return row;
    });
    this.list.replaceChildren(...rows);
    if (!visible.length) this.list.textContent = this.t(this.entries.length ? 'noMatch' : 'empty');
  }

  exportVisible() {
    const data = JSON.stringify(this.visibleEntries(), null, 2);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    link.download = 'codexomics-activity-' + Date.now() + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
}

if (typeof window !== 'undefined') window.ActivityLog = ActivityLog;
if (typeof module !== 'undefined' && module.exports) module.exports = ActivityLog;
