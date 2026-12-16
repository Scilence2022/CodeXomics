// One instance per genome renderer. Keep only summaries, never raw requests or results.
class ActivityLog {
  static limit = 500;
  entries = [];

  constructor() {
    this.dialog = document.getElementById('activityLogDialog');
    if (!this.dialog) return;
    const find = selector => this.dialog.querySelector(selector);
    this.search = find('input');
    this.category = find('#activityCategory');
    this.status = find('#activityStatus');
    this.list = find('ol');
    this.exportButton = find('#activityExport');
    this.clearButton = find('#activityClear');
    document.getElementById('activityLogBtn').addEventListener('click', () => {
      this.render();
      this.dialog.showModal();
      this.search.focus();
    });
    this.dialog.addEventListener('input', () => this.render());
    find('#activityClose').addEventListener('click', () => this.dialog.close());
    this.clearButton.addEventListener('click', () => {
      if (!window.confirm(this.t('confirm'))) return;
      this.entries = [];
      this.search.value = this.category.value = this.status.value = '';
      this.render();
    });
    this.exportButton.addEventListener('click', () => this.exportVisible());
    window.addEventListener('app-language-changed', () => {
      if (this.dialog.open) this.render();
    });
  }

  t(key, values = {}) {
    return window.i18nManager.t('common:activity.' + key, values);
  }

  record(category, status, detail) {
    this.entries.unshift({ time: new Date().toISOString(), category, status, detail });
    if (this.entries.length > ActivityLog.limit) this.entries.pop();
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

  describe(entry) {
    return entry.category === 'edit' ? this.t('summary', entry.detail) : entry.detail;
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
