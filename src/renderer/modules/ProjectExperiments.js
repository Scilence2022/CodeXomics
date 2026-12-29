'use strict';

const experimentHistoryIndex = typeof module !== 'undefined' && module.exports
  ? require('./ProjectExperimentHistory') : window.indexExperimentHistory;

// Project-local records. References are snapshots, never paths or protocol bodies.
class ProjectExperiments {
  constructor(manager) {
    this.manager = manager;
    this.dialog = document.createElement('dialog');
    this.dialog.className = 'modal-content experiment-dialog';
    this.dialog.setAttribute('aria-labelledby', 'experimentTitle');
    document.body.append(this.dialog);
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

  async persist(project, original, next, replace = false) {
    if (this.saving || this.manager.currentProject !== project || project.experimentRecords !== original) {
      throw new Error(this.copy('Reopen the record to refresh.'));
    }
    const records = original || [];
    const current = experimentHistoryIndex(records).latest.get(next.id);
    if (!Number.isSafeInteger(next.version) || next.version !== (replace ? current?.version : (current?.version || 0) + 1)) {
      throw new Error(this.copy('Reopen the record to refresh.'));
    }
    const updated = replace
      ? records.map(item => (item.id === next.id && item.version === next.version ? next : item))
      : [...records, next];
    this.saving = true;
    project.experimentRecords = updated;
    try {
      if (!(await this.manager.persistProjectEdit(this.copy('Experiment record saved'), project))) {
        throw new Error(this.copy('Could not save experiment record.'));
      }
    } catch (error) {
      if (project.experimentRecords === updated) project.experimentRecords = original;
      this.manager.resources?.refresh(project);
      throw error;
    } finally {
      this.saving = false;
    }
  }

  validateRecords(project) {
    const records = project.experimentRecords ?? [];
    const index = experimentHistoryIndex(records);
    if (
      records.some(
        item =>
          (item.review && !['Approved', 'Request changes'].includes(item.review.decision)) ||
          !Array.isArray(item.files) ||
          !Array.isArray(item.protocols) ||
          ['primers', 'strains', 'constructs', 'samples'].some(
            key => item[key] !== undefined && !Array.isArray(item[key])
          ) ||
          [
            ...item.files,
            ...item.protocols,
            ...(item.primers || []),
            ...(item.strains || []),
            ...(item.constructs || []),
            ...(item.samples || []),
          ].some(ref => !ref?.id || typeof ref.name !== 'string') ||
          ![item.title, item.category, item.results, item.objective].every(value => typeof value === 'string')
      )
    ) {
      throw new Error(this.copy('Invalid experiment records'));
    }
    return index;
  }

  decision(record) {
    return record.review?.decision || (record.submittedAt ? 'Pending review' : 'Unreviewed');
  }

  // The caller gets metadata only. Free text, reviewer names and paths stay in Project Manager.
  async handleAction(input, page) {
    const project = this.manager.currentProject;
    if (!project || !input.projectId || project.id !== input.projectId || this.saving) {
      throw new Error('Check the active project and retry.');
    }
    const { latest, history, find } = this.validateRecords(project);
    const original = project.experimentRecords;
    const protocol = ({ id, name, source, version }) => ({ id, name, source, version });
    const file = ({ id, name }) => ({ id, name });
    const primerRef = ({ id, name, purpose }) => (purpose ? { id, name, purpose } : { id, name });
    const strainRef = ({ id, name, organism }) => (organism ? { id, name, organism } : { id, name });
    const constructRef = ({ id, name, assemblyMethod }) => (assemblyMethod ? { id, name, assemblyMethod } : { id, name });
    const sampleRef = ({ id, name, sampleType }) => (sampleType ? { id, name, sampleType } : { id, name });
    const summary = item => ({
      experimentId: item.id,
      experimentVersion: item.version,
      title: item.title,
      category: item.category,
      savedAt: item.savedAt,
      status: this.decision(item),
      submittedAt: item.submittedAt,
      protocolIds: item.protocols.map(ref => ref.id),
      fileIds: item.files.map(ref => ref.id),
      ...(item.primers?.length ? { primerIds: item.primers.map(ref => ref.id) } : {}),
      ...(item.strains?.length ? { strainIds: item.strains.map(ref => ref.id) } : {}),
      ...(item.constructs?.length ? { constructIds: item.constructs.map(ref => ref.id) } : {}),
      ...(item.samples?.length ? { sampleIds: item.samples.map(ref => ref.id) } : {}),
    });
    const { action, experimentId, experimentVersion } = input;
    if (action === 'list_experiment_protocols') return page(project.protocolReferences || [], input, protocol);
    if (action === 'list_experiments') {
      const query = (input.query || '').trim().toLowerCase();
      return page(
        [...latest.values()]
          .reverse()
          .filter(item => [item.title, item.category].some(value => value.toLowerCase().includes(query))),
        input,
        summary
      );
    }
    const current = latest.get(experimentId);
    if (action !== 'create_experiment' && !current) throw new Error('Unknown experimentId. Use list_experiments.');
    if (action === 'experiment_history') {
      return page(history(experimentId), input, summary);
    }
    const record = find(experimentId, experimentVersion);
    if (action !== 'create_experiment' && !record) throw new Error('Unknown experiment version.');
    if (action === 'export_experiment_report') {
      const result = await this.exportReport(project, record);
      if (!result?.success) throw new Error(result?.error || 'Report export cancelled.');
      return { ...summary(record), exported: true };
    }
    if (this.dialog.open && (this.dirty || this.dialog.inert)) {
      throw new Error('Finish the open experiment edit first.');
    }
    if (action === 'open_experiment') {
      this.open(record);
      return { ...summary(record), opened: true };
    }
    if (record !== current) throw new Error('Version changed. Check list_experiments before continuing.');
    if (action === 'submit_experiment_review') {
      if (record.review) throw new Error('Version already reviewed.');
      const next = record.submittedAt ? record : { ...record, submittedAt: new Date().toISOString() };
      if (next !== record) await this.persist(project, original, next, true);
      if (this.manager.currentProject === project && (!this.dialog.open || !this.dirty)) this.open(next);
      return { ...summary(next), submitted: true };
    }
    if (!['create_experiment', 'revise_experiment'].includes(action)) throw new Error('Unknown experiment action');
    const refs = (ids, available, format, previous) => {
      if (!ids) return previous || [];
      return ids.map(id => {
        const matches = (available || []).filter(item => item.id === id);
        if (matches.length !== 1) throw new Error('Unknown or ambiguous project reference.');
        return format(matches[0]);
      });
    };
    const nextPrimers = refs(input.primerIds, project.primers, primerRef, record?.primers);
    const nextStrains = refs(input.strainIds, project.strains, strainRef, record?.strains);
    const nextConstructs = refs(input.constructIds, project.constructs, constructRef, record?.constructs);
    const nextSamples = refs(input.sampleIds, project.samples, sampleRef, record?.samples);
    const next = {
      id: record?.id || crypto.randomUUID(),
      version: (record?.version || 0) + 1,
      savedAt: new Date().toISOString(),
      title: (input.title ?? record?.title ?? '').trim(),
      category: (input.category ?? record?.category ?? '').trim(),
      objective: input.objective ?? record?.objective ?? '',
      results: input.results ?? record?.results ?? '',
      files: refs(input.fileIds, project.files, file, record?.files),
      protocols: refs(input.protocolIds, project.protocolReferences, protocol, record?.protocols),
      ...(nextPrimers.length ? { primers: nextPrimers } : {}),
      ...(nextStrains.length ? { strains: nextStrains } : {}),
      ...(nextConstructs.length ? { constructs: nextConstructs } : {}),
      ...(nextSamples.length ? { samples: nextSamples } : {}),
    };
    if (!next.title || !next.category) throw new Error(this.copy('Title and category are required.'));
    if (
      record &&
      ['title', 'category', 'objective', 'results', 'files', 'protocols', 'primers', 'strains', 'constructs', 'samples'].every(
        key => JSON.stringify(next[key]) === JSON.stringify(record[key])
      )
    ) {
      throw new Error('No changes to save.');
    }
    await this.persist(project, original, next);
    if (this.dialog.open && this.project === project && !this.dirty) this.render(next);
    return { ...summary(next), saved: true };
  }

  exportReport(project, record) {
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
      ...(record.primers?.length
        ? [this.copy('Primers'), ...record.primers.map(item => [item.name, item.purpose, item.id].filter(Boolean).join(' · '))]
        : []),
      ...(record.strains?.length
        ? [this.copy('Strains'), ...record.strains.map(item => [item.name, item.organism, item.id].filter(Boolean).join(' · '))]
        : []),
      ...(record.constructs?.length
        ? [
            this.copy('Constructs'),
            ...record.constructs.map(item => [item.name, item.assemblyMethod, item.id].filter(Boolean).join(' · ')),
          ]
        : []),
      ...(record.samples?.length
        ? [this.copy('Samples'), ...record.samples.map(item => [item.name, item.sampleType, item.id].filter(Boolean).join(' · '))]
        : []),
      this.copy('Result summary'),
      record.results,
      this.copy('Review'),
      this.copy(this.decision(record)),
      ...(record.review ? [record.review.by, record.review.at, record.review.note] : []),
    ].join('\n');
    return window.electronAPI.saveFile('experiment-report.txt', report);
  }

  open(record = null, editing = false) {
    this.project = this.manager.currentProject;
    if (!this.project) return;
    try {
      this.validateRecords(this.project);
    } catch (error) {
      this.manager.showNotification(this.copy(error.message), 'error');
      return;
    }
    this.render(record, editing);
    if (!this.dialog.open) this.dialog.showModal();
  }

  render(record = null, editing = false) {
    const project = this.project;
    const original = project.experimentRecords;
    const { latest, history: versionsFor } = experimentHistoryIndex(original || []);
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
    el(header, 'h3', this.copy('Experiment records')).id = 'experimentTitle';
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
        await this.persist(project, original, next, Boolean(next.review));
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
          el(row, 'small', [item.category, 'v' + item.version, this.copy(this.decision(item))].join(' · '));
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
      const primers =
        (project.primers?.length || record?.primers?.length)
          ? select('Primers', project.primers || [], record?.primers)
          : () => [];
      const strains =
        (project.strains?.length || record?.strains?.length)
          ? select('Strains', project.strains || [], record?.strains)
          : () => [];
      const constructs =
        (project.constructs?.length || record?.constructs?.length)
          ? select('Constructs', project.constructs || [], record?.constructs)
          : () => [];
      const samples =
        (project.samples?.length || record?.samples?.length)
          ? select('Samples', project.samples || [], record?.samples)
          : () => [];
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
          const selectedPrimers = primers().map(({ id, name, purpose }) => (purpose ? { id, name, purpose } : { id, name }));
          const selectedStrains = strains().map(({ id, name, organism }) => (organism ? { id, name, organism } : { id, name }));
          const selectedConstructs = constructs().map(({ id, name, assemblyMethod }) =>
            assemblyMethod ? { id, name, assemblyMethod } : { id, name }
          );
          const selectedSamples = samples().map(({ id, name, sampleType }) =>
            sampleType ? { id, name, sampleType } : { id, name }
          );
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
            ...(selectedPrimers.length ? { primers: selectedPrimers } : {}),
            ...(selectedStrains.length ? { strains: selectedStrains } : {}),
            ...(selectedConstructs.length ? { constructs: selectedConstructs } : {}),
            ...(selectedSamples.length ? { samples: selectedSamples } : {}),
          });
        },
        true
      );
      return;
    }

    const versions = el(body, 'select');
    versions.setAttribute('aria-label', this.copy('Version'));
    const history = versionsFor(record.id);
    for (const item of history) {
      el(versions, 'option', 'v' + item.version + ' · ' + item.savedAt).selected = item === record;
    }
    versions.onchange = () => {
      if (leave()) this.render(history[versions.selectedIndex]);
      else versions.selectedIndex = history.indexOf(record);
    };
    el(body, 'h2', record.title);
    el(body, 'p', record.category + ' · ' + this.copy(this.decision(record)));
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
    if (record.primers?.length) {
      section(
        'Primers',
        record.primers
          .map(
            item =>
              [item.name, item.purpose].filter(Boolean).join(' · ') +
              ((project.primers || []).some(p => p.id === item.id) ? '' : ' · ' + this.copy('Unavailable'))
          )
          .join('\n')
      );
    }
    if (record.strains?.length) {
      section(
        'Strains',
        record.strains
          .map(
            item =>
              [item.name, item.organism].filter(Boolean).join(' · ') +
              ((project.strains || []).some(s => s.id === item.id) ? '' : ' · ' + this.copy('Unavailable'))
          )
          .join('\n')
      );
    }
    if (record.constructs?.length) {
      section(
        'Constructs',
        record.constructs
          .map(
            item =>
              [item.name, item.assemblyMethod].filter(Boolean).join(' · ') +
              ((project.constructs || []).some(c => c.id === item.id) ? '' : ' · ' + this.copy('Unavailable'))
          )
          .join('\n')
      );
    }
    if (record.samples?.length) {
      section(
        'Samples',
        record.samples
          .map(
            item =>
              [item.name, item.sampleType].filter(Boolean).join(' · ') +
              ((project.samples || []).some(s => s.id === item.id) ? '' : ' · ' + this.copy('Unavailable'))
          )
          .join('\n')
      );
    }
    if (record.results.includes('\t') && record.results.split(/[\t\n]/).length <= 2000) {
      el(body, 'h4', this.copy('Result summary'));
      const table = el(el(body, 'figure'), 'table');
      for (const line of record.results.split(/\r?\n/)) {
        const row = el(table, 'tr');
        for (const cell of line.split('\t')) el(row, 'td', cell);
      }
    } else section('Result summary', record.results);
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
        const result = await this.exportReport(project, record);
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
