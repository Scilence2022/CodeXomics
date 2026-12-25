'use strict';

// Local administrative index only. It never reads or links documents, runs
// actions, collects scientific content, or authorizes execution. A review
// attests only to the indicated metadata version, not scientific validity.
class ActionDesignReview {
  static MAX_RECORDS = 100;
  static MAX_VERSIONS = 50;

  static text(value, max) {
    // Single-line opaque metadata labels, not URLs, paths, or markup.
    if (typeof value !== 'string' || !value.trim() || value.length > max || /[<>/\\]/.test(value) ||
        [...value].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) {
      throw new Error('Invalid label');
    }
    return value.trim();
  }

  static exactKeys(value, keys) {
    return (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every(key => Object.hasOwn(value, key))
    );
  }

  static time(value) {
    return Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000;
  }

  static validate(records) {
    if (!Array.isArray(records) || records.length > this.MAX_RECORDS) throw new Error('Invalid design index');
    const ids = new Set();
    for (const record of records) {
      if (
        !this.exactKeys(record, ['id', 'versions', 'archivedAt']) ||
        typeof record.id !== 'string' ||
        !/^D[1-9]\d{0,8}$/.test(record.id) ||
        ids.has(record.id) ||
        !Array.isArray(record.versions) ||
        !record.versions.length ||
        record.versions.length > this.MAX_VERSIONS
      )
        {throw new Error('Invalid design record');}
      ids.add(record.id);
      let previousTime = 0;
      for (const [index, version] of record.versions.entries()) {
        if (
          !this.exactKeys(version, ['number', 'title', 'reference', 'createdAt', 'status', 'reviewer', 'reviewedAt']) ||
          version.number !== index + 1 ||
          !this.time(version.createdAt) ||
          version.createdAt < previousTime ||
          !['draft', 'pending', 'reviewed'].includes(version.status) ||
          this.text(version.title, 120) !== version.title ||
          this.text(version.reference, 80) !== version.reference
        )
          {throw new Error('Invalid design version');}
        if (version.status === 'reviewed') {
          if (
            this.text(version.reviewer, 80) !== version.reviewer ||
            !this.time(version.reviewedAt) ||
            version.reviewedAt < version.createdAt
          )
            {throw new Error('Invalid review');}
        } else if (version.reviewer !== null || version.reviewedAt !== null) {
          throw new Error('Invalid review');
        }
        previousTime = version.reviewedAt ?? version.createdAt;
      }
      if (record.archivedAt !== null && (!this.time(record.archivedAt) || record.archivedAt < previousTime)) {
        throw new Error('Invalid archive status');
      }
    }
  }

  static apply(records, command, now = Date.now()) {
    this.validate(records);
    if (!this.time(now)) throw new Error('Invalid timestamp');
    const next = structuredClone(records);
    const makeVersion = (number, time) => ({
      number,
      title: this.text(command.title, 120),
      reference: this.text(command.reference, 80),
      createdAt: time,
      status: 'draft',
      reviewer: null,
      reviewedAt: null,
    });
    if (command.type === 'create') {
      if (next.length >= this.MAX_RECORDS) throw new Error('Record limit reached');
      const id = 'D' + (Math.max(0, ...next.map(record => Number(record.id.slice(1)))) + 1);
      next.push({ id, versions: [makeVersion(1, now)], archivedAt: null });
    } else {
      const record = next.find(item => item.id === command.id);
      const current = record?.versions.at(-1);
      if (!current || current.number !== command.version || record.archivedAt !== null) {
        throw new Error('Record changed or archived');
      }
      now = Math.max(now, current.reviewedAt ?? current.createdAt);
      switch (command.type) {
        case 'revise':
          if (record.versions.length >= this.MAX_VERSIONS) throw new Error('Version limit reached');
          // Retain old review as historical metadata only; a new version is
          // always an unreviewed draft, even with identical labels.
          record.versions.push(makeVersion(current.number + 1, now));
          break;
        case 'submit':
          if (current.status !== 'draft') throw new Error('Invalid review transition');
          current.status = 'pending';
          break;
        case 'review':
          if (current.status !== 'pending' || command.attested !== true) throw new Error('Explicit review required');
          current.reviewer = this.text(command.reviewer, 80);
          current.status = 'reviewed';
          current.reviewedAt = now;
          break;
        case 'archive':
          if (command.confirmed !== true) throw new Error('Explicit archive required');
          record.archivedAt = now;
          break;
        default:
          throw new Error('Unknown record operation');
      }
    }
    this.validate(next);
    return next;
  }

  constructor(workspace) {
    this.workspace = workspace;
    this.t = workspace.t;
    this.root = workspace.dialog.ownerDocument.createElement('section');
    this.root.className = 'aw-design-review';
    this.root.innerHTML = `
      <h4 data-i18n-copy>Design record review · Local only</h4>
      <p data-i18n-copy>Index user-entered record labels and references. Review applies to a metadata version only, not scientific validity or execution authorization. Notes and reports remain separate.</p>
      <small data-i18n-copy>Do not enter experimental content, sequences, paths, links or credentials. This index is excluded from archive, index exports, and ChatBox. Add an unreviewed version if referenced material changes; it is not inspected here.</small>
      <p data-i18n-copy>Save or open a local notebook to manage its index. A new notebook does not inherit review records.</p>
      <div class="aw-controls">
        <label><span data-i18n-copy>Record title</span> <input class="aw-dr-title" maxlength="120"></label>
        <label><span data-i18n-copy>Reference label</span> <input class="aw-dr-reference" maxlength="80"></label>
        <button class="aw-dr-create" type="button" data-i18n-copy>Add record</button>
      </div>
      <div class="aw-controls"><label><span data-i18n-copy>Design records</span> <select class="aw-dr-select"></select></label></div>
      <div class="aw-dr-current"></div>
      <p class="aw-dr-status" role="status"></p>`;
    workspace.q('[data-panel=library]').append(this.root);
    this.q('.aw-dr-create').onclick = async () => {
      const saved = await this.commit({
        type: 'create',
        title: this.q('.aw-dr-title').value,
        reference: this.q('.aw-dr-reference').value,
      });
      if (saved) {
        this.q('.aw-dr-title').value = '';
        this.q('.aw-dr-reference').value = '';
      }
    };
    this.q('.aw-dr-select').onchange = () => this.drawCurrent();
    this.render(true);
  }

  q(selector) {
    return this.root.querySelector(selector);
  }

  status(text) {
    this.q('.aw-dr-status').textContent = text ? this.t(text) : '';
  }

  render(reset = false) {
    const workspace = this.workspace;
    const select = this.q('.aw-dr-select');
    const records = workspace.designReview;
    const selected = reset ? '' : select.value;
    if (reset) {
      this.q('.aw-dr-title').value = '';
      this.q('.aw-dr-reference').value = '';
      this.status('');
    }
    select.replaceChildren();
    for (const record of records) {
      const current = record.versions.at(-1);
      const option = select.ownerDocument.createElement('option');
      option.value = record.id;
      option.textContent =
        record.id + ' · ' + current.title + (record.archivedAt !== null ? ' · ' + this.t('Archived') : '');
      select.append(option);
    }
    if (records.some(record => record.id === selected)) select.value = selected;
    else if (records.length) select.value = records.at(-1).id;
    const disabled = !workspace.name || workspace.failed || workspace.busy;
    for (const selector of ['.aw-dr-title', '.aw-dr-reference', '.aw-dr-create']) this.q(selector).disabled = disabled;
    select.disabled = disabled || !records.length;
    this.drawCurrent();
  }

  drawCurrent() {
    const workspace = this.workspace;
    const host = this.q('.aw-dr-current');
    host.replaceChildren();
    const record = workspace.designReview.find(item => item.id === this.q('.aw-dr-select').value);
    if (!record) {
      host.textContent = this.t('No design review records');
      return;
    }
    const current = record.versions.at(-1);
    const doc = host.ownerDocument;
    const labels = { draft: 'Draft', pending: 'To review', reviewed: 'Reviewed (record only)' };
    const para = text => {
      const p = doc.createElement('p');
      p.textContent = text;
      host.append(p);
    };
    para(
      record.id +
        ' · ' +
        this.t('Version') +
        ' ' +
        current.number +
        ' · ' +
        this.t(record.archivedAt !== null ? 'Archived' : labels[current.status])
    );
    if (record.archivedAt !== null) para(this.t('Archived at') + ' ' + new Date(record.archivedAt).toISOString());

    const history = doc.createElement('ol');
    history.className = 'aw-dr-history';
    history.setAttribute('aria-label', this.t('Version history'));
    for (const version of [...record.versions].reverse()) {
      const li = doc.createElement('li');
      const historical = version.number !== current.number ? ' · ' + this.t('Historical version') : '';
      li.textContent =
        this.t('Version') +
        ' ' +
        version.number +
        historical +
        ' · ' +
        version.title +
        ' · ' +
        this.t('Reference') +
        ': ' +
        version.reference +
        ' · ' +
        this.t(labels[version.status]) +
        ' · ' +
        new Date(version.createdAt).toISOString() +
        (version.reviewedAt !== null
          ? ' · ' + this.t('Reviewed by') + ': ' + version.reviewer + ' · ' + new Date(version.reviewedAt).toISOString()
          : '');
      history.append(li);
    }
    host.append(history);
    if (record.archivedAt !== null || !workspace.name || workspace.failed || workspace.busy) return;
    const controlRow = () => {
      const row = doc.createElement('div');
      row.className = 'aw-controls';
      host.append(row);
      return row;
    };
    const addControl = (row, tag, className, label, type) => {
      const el = doc.createElement(tag);
      el.className = className;
      if (type) el.type = type;
      if (tag === 'button') {
        el.type = 'button';
        el.textContent = this.t(label);
        row.append(el);
      } else {
        const wrapper = doc.createElement('label');
        const span = doc.createElement('span');
        span.textContent = this.t(label);
        wrapper.append(span, el);
        row.append(wrapper);
      }
      return el;
    };
    const action = (type, data = {}) => this.commit({ type, id: record.id, version: current.number, ...data });
    if (current.status === 'draft') {
      addControl(controlRow(), 'button', 'aw-dr-submit', 'Mark ready for local record review').onclick = () =>
        action('submit');
    } else if (current.status === 'pending') {
      const row = controlRow();
      const reviewer = addControl(row, 'input', 'aw-dr-reviewer', 'Self-reported reviewer label');
      reviewer.maxLength = 80;
      const attestation = addControl(row, 'input', 'aw-dr-attest', 'I reviewed this metadata version only', 'checkbox');
      const button = addControl(row, 'button', 'aw-dr-review', 'Mark record version reviewed');
      button.disabled = true;
      const update = () => {
        button.disabled = !attestation.checked || !reviewer.value.trim();
      };
      reviewer.oninput = attestation.onchange = update;
      button.onclick = () => action('review', { reviewer: reviewer.value, attested: attestation.checked });
    }
    const revisionRow = controlRow();
    const title = addControl(revisionRow, 'input', 'aw-dr-revision-title', 'Revision title');
    title.maxLength = 120;
    title.value = current.title;
    const reference = addControl(revisionRow, 'input', 'aw-dr-revision-reference', 'Revision reference label');
    reference.maxLength = 80;
    reference.value = current.reference;
    const revise = addControl(revisionRow, 'button', 'aw-dr-revise', 'Add unreviewed version');
    revise.disabled = record.versions.length >= ActionDesignReview.MAX_VERSIONS;
    revise.onclick = () => action('revise', { title: title.value, reference: reference.value });
    const archive = addControl(controlRow(), 'button', 'aw-dr-archive', 'Archive record');
    archive.onclick = () => {
      if (doc.defaultView.confirm(this.t('Archive this record? Its version history will be retained locally.'))) {
        return action('archive', { confirmed: true });
      }
    };
  }

  async commit(command) {
    const workspace = this.workspace;
    if (!workspace.name || workspace.busy || workspace.failed) {
      this.status('Open a saved notebook without pending save errors.');
      return false;
    }
    const name = workspace.name;
    const previousQueue = workspace.queue;
    workspace.busy = true;
    workspace.q('.action-reference-layout').inert = true;
    this.status('Saving design record metadata…');
    let saved = false;
    // Serialize against notebook autosaves; only publish in-memory revisions
    // after the same IndexedDB compare-and-swap transaction succeeds.
    const pending = previousQueue
      .then(async () => {
        if (workspace.name !== name || workspace.failed) throw new Error('Notebook changed');
        const next = ActionDesignReview.apply(workspace.designReview, command);
        workspace.revision = await workspace.store.updateDesignReview(name, workspace.revision, next);
        workspace.designReview = next;
        workspace.evidenceIndex?.renderStatus();
        saved = true;
      })
      .catch(() => {
        // Do not echo potentially private input, or claim a failed write succeeded.
        this.status('Design record not saved. Check labels or reopen the notebook and retry.');
      });
    workspace.queue = pending;
    try {
      await pending;
    } finally {
      workspace.busy = false;
      workspace.q('.action-reference-layout').inert = false;
    }
    if (saved) {
      this.status('Design record metadata saved locally.');
      this.render();
      if (command.type === 'create') {
        this.q('.aw-dr-select').value = workspace.designReview.at(-1).id;
        this.drawCurrent();
      }
    }
    return saved;
  }
}

if (typeof window !== 'undefined') window.ActionDesignReview = ActionDesignReview;
if (typeof module !== 'undefined') module.exports = ActionDesignReview;
