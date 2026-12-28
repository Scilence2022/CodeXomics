'use strict';

// Project-local records. References are snapshots, never paths or protocol bodies.
class ProjectExperiments {
  constructor(manager) {
    this.manager = manager;
    this.dialog = document.createElement('dialog');
    this.dialog.className = 'modal-content experiment-dialog';
    this.dialog.setAttribute('aria-labelledby', 'experimentTitle');
    document.body.append(this.dialog);
    document.getElementById('projectExperiments').onclick = () => this.open();
    this.dialog.oncancel = event => {
      if (this.dialog.inert || (this.dirty && !window.confirm(this.copy('Discard unsaved changes?')))) {
        event.preventDefault();
      }
    };
  }

  copy(text) {
    return window.i18nManager?.copy(text) ?? text;
  }

  close() {
    this.dialog.close();
    this.project = null;
  }

  open() {
    this.project = this.manager.currentProject;
    if (!this.project) return;
    const records = this.project.experimentRecords ?? [];
    if (
      !Array.isArray(records) ||
      records.some(
        item =>
          !item?.id ||
          !Number.isSafeInteger(item.version) ||
          !Array.isArray(item.files) ||
          !Array.isArray(item.protocols) ||
          [...item.files, ...item.protocols].some(ref => !ref?.id || typeof ref.name !== 'string') ||
          ![item.title, item.category, item.results, item.objective].every(value => typeof value === 'string')
      )
    ) {
      this.manager.showNotification(this.copy('Invalid experiment records'), 'error');
      return;
    }
    this.render();
    this.dialog.showModal();
  }

  render(record = null, editing = false) {
    const project = this.project;
    const original = project.experimentRecords;
    const records = original || [];
    const latest = new Map(records.map(item => [item.id, item]));
    const dialog = this.dialog;
    this.dirty = false;
    dialog.replaceChildren();
    const el = (parent, tag, text = '') => {
      const node = document.createElement(tag);
      node.textContent = text;
      parent.append(node);
      return node;
    };
    const button = (parent, label, action, primary = false) => {
      const node = el(parent, 'button', this.copy(label));
      node.type = 'button';
      node.className = primary ? 'btn btn-primary' : 'btn';
      node.onclick = action;
      return node;
    };
    const header = el(dialog, 'header');
    header.className = 'modal-header';
    el(header, 'h3', this.copy('Experiments')).id = 'experimentTitle';
    const leave = () => !this.dirty || window.confirm(this.copy('Discard unsaved changes?'));
    button(header, 'Close', () => {
      if (leave()) this.close();
    });
    const body = el(dialog, 'div');
    body.className = 'modal-body';
    const status = el(dialog, 'div');
    status.setAttribute('role', 'alert');
    const footer = el(dialog, 'footer');
    footer.className = 'modal-footer';
    const invalid = (input, message) => {
      status.textContent = this.copy(message);
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    };
    const field = (label, value = '', multi = false, limit = 160) => {
      const wrapper = el(body, 'label', this.copy(label));
      const input = el(wrapper, multi ? 'textarea' : 'input');
      input.maxLength = limit;
      input.value = value;
      input.oninput = () => {
        if (input.hasAttribute('aria-invalid')) {
          input.removeAttribute('aria-invalid');
          status.textContent = '';
        }
        this.dirty = true;
      };
      return input;
    };
    const run = async action => {
      if (dialog.inert || this.project !== project || this.manager.currentProject !== project || !dialog.open) return;
      dialog.inert = true;
      try {
        await action();
      } catch (error) {
        status.textContent = error.message;
      } finally {
        dialog.inert = false;
      }
    };
    const persist = next =>
      run(async () => {
        const previous = project.experimentRecords;
        if (previous !== original) throw new Error(this.copy('Reopen the record to refresh.'));
        const updated = next.review ? records.map(item => (item === record ? next : item)) : [...records, next];
        project.experimentRecords = updated;
        try {
          if (!(await this.manager.persistProjectEdit(this.copy('Experiment record saved'), project))) {
            throw new Error(this.copy('Could not save experiment record.'));
          }
        } catch (error) {
          if (project.experimentRecords === updated) project.experimentRecords = previous;
          throw error;
        }
        if (this.project === project && dialog.open) this.render(next);
      });

    if (!editing && !record) {
      const filter = field('Search by title or category');
      filter.type = 'search';
      const list = el(body, 'section');
      filter.oninput = () => {
        list.replaceChildren();
        const query = filter.value.trim().toLowerCase();
        for (const item of [...latest.values()].reverse()) {
          if (!(item.title + ' ' + item.category).toLowerCase().includes(query)) continue;
          const row = button(list, item.title, () => this.render(item));
          el(
            row,
            'small',
            [item.category, 'v' + item.version, this.copy(item.review?.decision || 'Unreviewed')].join(' · ')
          );
        }
        if (!list.childElementCount) el(list, 'p', this.copy('No matching records'));
      };
      filter.oninput();
      button(footer, 'Add record', () => this.render(null, true), true);
      return;
    }

    button(footer, 'Back', () => {
      if (leave()) this.render(editing ? record : null);
    });
    if (editing) {
      el(body, 'p', this.copy('Results and notes are saved in the project and included in project exports.'));
      const title = field('Record title', record?.title);
      const category = field('Category', record?.category);
      const objective = field('Objective', record?.objective, true, 2000);
      const select = (label, options, saved = [], isProtocol = false) => {
        const group = el(body, 'fieldset');
        el(group, 'legend', this.copy(label));
        const search = el(group, 'input');
        search.placeholder = isProtocol ? '@' : this.copy('Search');
        search.setAttribute('aria-label', this.copy(label));
        const key = item => (isProtocol ? JSON.stringify([item.id, item.source, item.version]) : item.id);
        const available = new Map(options.map(item => [key(item), item]));
        const rows = el(group, 'div');
        const selected = new Set(saved.map(key));
        const choices = [];
        for (const [id, item] of new Map([...available, ...saved.map(ref => [key(ref), ref])])) {
          const row = el(rows, 'label');
          const box = el(row, 'input');
          box.type = 'checkbox';
          box.checked = selected.has(id);
          box.onchange = () => {
            this.dirty = true;
          };
          row.append(
            [
              item.name,
              isProtocol && item.version,
              isProtocol && item.source,
              !available.has(id) && this.copy('Unavailable'),
            ]
              .filter(Boolean)
              .join(' · ')
          );
          choices.push([box, item]);
        }
        if (!choices.length) el(rows, 'small', this.copy('Add references to the project first.'));
        search.oninput = () => {
          const query = search.value.trim().replace(/^@/, '').toLowerCase();
          for (const row of rows.children) row.hidden = !row.textContent.toLowerCase().includes(query);
        };
        return () => choices.filter(([box]) => box.checked).map(([, item]) => item);
      };
      const protocols = select('@ Protocols', project.protocolReferences || [], record?.protocols, true);
      const files = select('Project files', project.files || [], record?.files);
      const results = field('Result summary', record?.results, true, 32000);
      const upload = el(el(body, 'label', this.copy('Replace summary from TXT or TSV (32 KB)')), 'input');
      upload.type = 'file';
      upload.accept = '.txt,.tsv';
      upload.onchange = () =>
        run(async () => {
          const file = upload.files[0];
          if (!file) return;
          upload.value = '';
          if (file.size > 32000 || !/\.(txt|tsv)$/i.test(file.name)) {
            throw new Error(this.copy('Choose a TXT or TSV file up to 32 KB.'));
          }
          const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
          if (text.includes('\0')) throw new Error(this.copy('Invalid text file'));
          results.value = text;
          this.dirty = true;
          status.textContent = '';
        });
      button(
        footer,
        'Save version',
        () => {
          if (!title.value.trim() || !category.value.trim()) {
            return invalid(!title.value.trim() ? title : category, 'Title and category are required.');
          }
          return persist({
            id: record?.id || crypto.randomUUID(),
            version: (record?.version || 0) + 1,
            savedAt: new Date().toISOString(),
            title: title.value.trim(),
            category: category.value.trim(),
            objective: objective.value,
            results: results.value,
            files: files().map(({ id, name }) => ({ id, name })),
            protocols: protocols().map(({ id, name, source, version }) => ({ id, name, source, version })),
          });
        },
        true
      );
      return;
    }

    const versions = el(body, 'select');
    versions.setAttribute('aria-label', this.copy('Version'));
    const history = records.filter(item => item.id === record.id);
    for (const item of history) {
      el(versions, 'option', 'v' + item.version + ' · ' + item.savedAt).selected = item === record;
    }
    versions.onchange = () => {
      if (leave()) this.render(history[versions.selectedIndex]);
      else versions.selectedIndex = history.indexOf(record);
    };
    el(body, 'h2', record.title);
    el(body, 'p', record.category + ' · ' + this.copy(record.review?.decision || 'Unreviewed'));
    const section = (label, value) => {
      el(body, 'h4', this.copy(label));
      el(body, 'pre', value || '—');
    };
    section('Objective', record.objective);
    section(
      '@ Protocols',
      record.protocols.map(item => [item.name, item.id, item.version, item.source].join(' · ')).join('\n')
    );
    section(
      'Project files',
      record.files
        .map(
          item => item.name + (project.files.some(file => file.id === item.id) ? '' : ' · ' + this.copy('Unavailable'))
        )
        .join('\n')
    );
    if (record.results.includes('\t') && record.results.split(/[\t\n]/).length <= 2000) {
      el(body, 'h4', this.copy('Result summary'));
      const table = el(el(body, 'figure'), 'table');
      for (const line of record.results.split(/\r?\n/)) {
        const row = el(table, 'tr');
        for (const cell of line.split('\t')) el(row, 'td', cell);
      }
    } else section('Result summary', record.results);
    const report = [
      project.name,
      record.title,
      record.category,
      'v' + record.version + ' · ' + record.savedAt,
      this.copy('Objective'),
      record.objective,
      this.copy('@ Protocols'),
      ...record.protocols.map(item => [item.name, item.id, item.version, item.source].join(' · ')),
      this.copy('Project files'),
      ...record.files.map(item => [item.name, item.id].join(' · ')),
      this.copy('Result summary'),
      record.results,
      this.copy('Review'),
      this.copy(record.review?.decision || 'Unreviewed'),
      ...(record.review ? [record.review.by, record.review.at, record.review.note] : []),
    ].join('\n');
    if (record.review) section('Review', [record.review.by, record.review.at, record.review.note].join('\n'));
    else if (latest.get(record.id) === record) {
      el(body, 'p', this.copy('Review applies only to this record version. Reviewer names are self-reported.'));
      const by = field('Reviewer');
      const note = field('Review notes', '', true, 2000);
      const actions = el(body, 'div');
      for (const decision of ['Request changes', 'Approved']) {
        button(actions, decision, () => {
          if (!by.value.trim()) return invalid(by, 'Enter a reviewer name.');
          return persist({
            ...record,
            review: { by: by.value.trim(), decision, note: note.value, at: new Date().toISOString() },
          });
        });
      }
    }
    button(footer, 'Export report', () =>
      run(async () => {
        const result = await window.electronAPI.saveFile('experiment-report.txt', report);
        if (!result?.success && !result?.canceled) throw new Error(result?.error || this.copy('Export failed'));
      })
    );
    if (latest.get(record.id) === record) {
      button(
        footer,
        'New version',
        () => {
          if (leave()) this.render(record, true);
        },
        true
      );
    }
  }
}

if (typeof module !== 'undefined') module.exports = ProjectExperiments;
