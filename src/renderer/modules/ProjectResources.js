'use strict';

// These keys only select views. None is a path or a member of project.folders.
class ProjectResources {
  static groups = {
    primers: ['primers', 'primerPairs'],
    registries: ['strains', 'constructs', 'samples'],
  };
  static labels = {
    primers: 'Primers',
    primerPairs: 'Primer Pairs',
    strains: 'Strains',
    constructs: 'Constructs',
    samples: 'Samples',
    experiments: 'Experiment records',
    protocols: 'Protocols',
  };
  static add = {
    primers: 'Add Primer',
    primerPairs: 'Add Pair',
    strains: 'Add Strain',
    constructs: 'Add Construct',
    samples: 'Add Sample',
    experiments: 'Add record',
    protocols: 'Link protocols',
  };

  constructor(manager) {
    this.manager = manager;
    this.pluginLocks = typeof module !== 'undefined' && module.exports ? require('./ProjectPluginLocks') : window.ProjectPluginLocks;
    this.nav = document.getElementById('resourceNavigation');
    this.panel = document.getElementById('resourceContent');
    this.filesOpen = true;
    this.reset();
    for (const toggle of this.nav.querySelectorAll('[aria-controls]')) {
      const target = document.getElementById(toggle.getAttribute('aria-controls'));
      const group = toggle.nextElementSibling.dataset.resource;
      for (const key of ProjectResources.groups[group]) {
        const button = this.element(target, 'button');
        button.dataset.resource = key;
        this.element(button, 'span').setAttribute('data-i18n-copy', '');
        button.firstChild.textContent = ProjectResources.labels[key];
        this.element(button, 'small');
      }
      toggle.onclick = () => {
        target.hidden = !target.hidden;
        toggle.setAttribute('aria-expanded', String(!target.hidden));
      };
    }
    this.nav.onclick = event => {
      const key = event.target.closest('[data-resource]')?.dataset.resource;
      if (key === 'pluginLocks') return this.pluginLocks.open(this.manager);
      if (key) this.choose(key);
    };
    window.addEventListener('app-language-changed', () => this.render());
  }

  reset() {
    this.active = null;
    this.visibleCount = 0;
    this.query = '';
    this.filter = '';
    this.selected = null;
    this.panel.hidden = true;
    this.panel.replaceChildren();
  }

  copy(text) {
    return window.i18nManager?.copy(text) ?? text;
  }

  element(parent, tag, text = '') {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  }

  button(parent, label, action, cls = 'btn') {
    const button = this.element(parent, 'button', this.copy(label));
    button.className = cls;
    button.onclick = action;
    return button;
  }

  park() {
    const files = document.querySelector('#projectTree .file-group');
    if (files) this.filesOpen = files.open;
    document.getElementById('resourceParking').append(this.nav);
  }

  mount(tree) {
    const files = tree.querySelector('.file-group');
    if (!files) return;
    files.open = this.filesOpen;
    files.before(this.nav);
    const project = this.manager.currentProject;
    this.manager.registries.updateTreeCounts(project);
    const counts = {
      experiments: new Set((project.experimentRecords || []).map(item => item.id)).size,
      protocols: this.manager.protocolReferences.references(project.protocolReferences).size,
    };
    for (const button of this.nav.querySelectorAll('[data-resource]')) {
      const key = button.dataset.resource;
      if (key === 'pluginLocks') {
        this.pluginLocks.check(this.manager, project, button.querySelector('small'));
        continue;
      }
      if (!ProjectResources.groups[key] || !button.id) {
        button.querySelector('small').textContent = counts[key] ?? project[key]?.length ?? 0;
      }
      const selected =
        key === this.active ||
        (key === 'registries' && ProjectResources.groups.registries.includes(this.active)) ||
        (key === 'primers' && this.active === 'primerPairs' && button.id);
      button.setAttribute('aria-current', selected ? 'page' : 'false');
    }
  }

  refresh(project) {
    if (project !== this.manager.currentProject) return;
    this.manager.renderProjectTree();
    this.render();
  }

  choose(key) {
    const m = this.manager;
    if (!m.currentProject) return;
    if (key === 'registries') key = 'strains';
    if (m.isCompactMode) {
      if (key === 'experiments') return m.experiments.open();
      if (key === 'protocols') return m.protocolReferences.open();
      return m.registries.open(key === 'primerPairs' ? 'primers' : key);
    }
    this.reset();
    this.active = key;
    m.selectedFiles.clear();
    m.lastSelectedFileId = null;
    m.renderProjectTree();
    m.renderProjectContent();
    m.syncMenuState();
  }

  edit(item) {
    const m = this.manager;
    const key = this.active;
    if (key === 'experiments') return m.experiments.open(item, !item);
    if (key === 'protocols') {
      return item ? m.protocolReferences.openReference(m.currentProject, item) : m.protocolReferences.open();
    }
    const pair = key === 'primerPairs';
    m.registries.open(pair ? 'primers' : key, item, true, pair ? 'pair' : null);
  }

  render() {
    if (!this.active) return;
    const m = this.manager;
    const project = m.currentProject;
    const key = this.active;
    const root = this.panel;
    root.hidden = false;
    root.replaceChildren();
    const header = this.element(root, 'header');
    const home = this.button(header, '', () => m.navigateToFolder([]), 'resource-home');
    home.textContent = project.name;
    this.element(header, 'h2', '/ ' + this.copy(ProjectResources.labels[key]));
    const run = async fn => {
      if (root.inert || project !== m.currentProject) return;
      root.inert = true;
      try {
        await fn();
      } catch (error) {
        m.showNotification(error.message, 'error');
      } finally {
        root.inert = false;
      }
    };
    if (key === 'primers') {
      m.registries.primerTransfers(
        {
          project,
          body: header,
          footer: header,
          run,
          el: this.element.bind(this),
          btn: this.button.bind(this),
        },
        () => this.refresh(project)
      );
    }
    if (key === 'protocols') {
      this.button(header, 'Protocol library', () =>
        run(async () => {
          const result = await window.electronAPI.openProtocolManager();
          if (!result?.success) throw new Error(result?.error || this.copy('Protocol library unavailable'));
        })
      );
      this.button(header, 'Import PDF', () =>
        run(async () => {
          const result = await window.electronAPI.openProtocolManager({ action: 'import-pdf' });
          if (!result?.success) throw new Error(result?.error || this.copy('Protocol library unavailable'));
        })
      );
    }
    const add = this.button(header, ProjectResources.add[key], () => this.edit(), 'btn btn-primary');
    if (key === 'primerPairs' && !(project.primers?.length >= 2)) {
      add.disabled = true;
      this.element(header, 'small', this.copy('Add two primers first'));
    }

    let history;
    try {
      history = m.experiments.validateRecords(project);
    } catch (error) {
      this.element(root, 'p', this.copy(error.message));
      if (key === 'experiments') {
        this.visibleCount = 0;
        m.updateFileCountDisplay();
        return;
      }
    }
    const latest = [...(history?.latest.values() || [])].reverse();
    const items =
      key === 'experiments'
        ? latest
        : key === 'protocols'
          ? [...m.protocolReferences.references(project.protocolReferences).values()]
          : project[key] || [];
    const controls = this.element(root, 'div');
    controls.className = 'resource-controls';
    if (key === 'experiments') {
      const scope = m.experiments.handoffNotice(project);
      if (scope) this.element(root, 'p', scope).className = 'record-evidence';
    }
    const group = Object.values(ProjectResources.groups).find(keys => keys.includes(key));
    for (const tab of group || []) {
      const button = this.button(controls, ProjectResources.labels[tab], () => this.choose(tab));
      button.setAttribute('aria-pressed', String(tab === key));
    }
    const search = this.element(controls, 'input');
    search.type = 'search';
    search.placeholder = this.copy('Search records');
    search.setAttribute('aria-label', search.placeholder);
    search.value = this.query;
    const filter = this.element(controls, 'select');
    filter.setAttribute('aria-label', this.copy('Filter'));
    this.element(filter, 'option', this.copy('All types')).value = '';
    const facet = item => {
      switch (key) {
        case 'experiments':
          return m.experiments.decision(item);
        case 'protocols':
          return item.source === 'user' ? 'Custom' : 'Built-in';
        case 'primerPairs':
          return item.purpose;
        case 'primers':
          return item.orderStatus;
        case 'strains':
          return item.status;
        case 'constructs':
          return item.verificationStatus;
        case 'samples':
          return item.sampleType;
      }
    };
    for (const value of new Set(items.map(facet).filter(Boolean))) {
      this.element(filter, 'option', this.copy(value)).value = value;
    }
    filter.value = this.filter;
    filter.hidden = filter.options.length < 2;
    if (key === 'experiments') {
      const locate = this.button(controls, 'Find report', null);
      m.experiments.bindLookup(project, search, locate);
    }
    const split = this.element(root, 'div');
    split.className = 'resource-split';
    const list = this.element(split, 'div');
    const detail = this.element(split, 'aside');
    const draw = () => {
      this.query = search.value;
      this.filter = filter.value;
      const query = this.query.trim().toLowerCase();
      list.replaceChildren();
      detail.replaceChildren();
      let first;
      let current;
      for (const item of items) {
        const status = facet(item);
        if (this.filter && status !== this.filter) continue;
        const title = key === 'experiments' ? item.title : item.name;
        const summary = [
          item.category,
          item.organism,
          item.targetName,
          item.vendor,
          item.assemblyMethod,
          key === 'primers' && item.purpose,
          item.version && 'v' + item.version,
          status && this.copy(status),
        ]
          .filter(Boolean)
          .join(' · ');
        if (
          query &&
          ![title, summary, item.sequence, item.tags, item.notes, item.catalogNumber, item.objective, item.results]
            .join(' ')
            .toLowerCase()
            .includes(query)
        ) {
          continue;
        }
        const row = this.element(list, 'button', title);
        this.element(row, 'small', summary);
        row.onclick = () => {
          this.selected = item.id;
          list.querySelector('[aria-current]')?.removeAttribute('aria-current');
          row.setAttribute('aria-current', 'true');
          this.details(detail, item, latest, history);
        };
        first ||= row;
        if (item.id === this.selected) current = row;
      }
      this.visibleCount = list.childElementCount;
      m.updateFileCountDisplay();
      if (first) (current || first).onclick();
      else this.element(list, 'p', this.copy('No matching records'));
    };
    search.oninput = filter.onchange = draw;
    draw();
  }

  details(panel, item, latest, history) {
    panel.replaceChildren();
    const key = this.active;
    const project = this.manager.currentProject;
    this.element(panel, 'h3', key === 'experiments' ? item.title : item.name);
    const isExperiment = key === 'experiments';
    this.button(panel, isExperiment || key === 'protocols' ? 'Open' : 'Edit', () => this.edit(item));
    const field = (label, value) => {
      if (!value && value !== 0) return;
      this.element(panel, 'h4', this.copy(label));
      this.element(panel, 'p', value);
    };
    if (isExperiment) {
      const versions = this.element(panel, 'select');
      versions.setAttribute('aria-label', this.copy('Version'));
      for (const record of history.history(item.id)) {
        this.element(
          versions,
          'option',
          'v' + record.version + ' · ' + this.copy(this.manager.experiments.decision(record))
        ).value = record.version;
      }
      versions.value = item.version;
      versions.onchange = () => this.details(panel, history.find(item.id, Number(versions.value)), latest, history);
      this.manager.experiments.showEvidence(panel, project, item);
      field('Category', item.category);
      field('Objective', item.objective);
      field('Result summary', item.results);
      field('Protocols', item.protocols.map(ref => this.manager.experiments.describeProtocol(project, ref)).join(', '));
      for (const ref of ['files', 'primers', 'strains', 'constructs', 'samples']) {
        field(ProjectResources.labels[ref] || 'Project files', item[ref]?.map(entry => entry.name).join(', '));
      }
      return;
    }
    if (key === 'protocols') field('Details', this.manager.protocolReferences.describe(item));
    if (key === 'primerPairs') {
      const name = id => project.primers?.find(primer => primer.id === id)?.name;
      field('Forward primer', name(item.forwardPrimerId));
      field('Reverse primer', name(item.reversePrimerId));
    }
    for (const [prop, label] of Object.entries({
      sequence: 'Sequence',
      targetName: 'Target',
      vendor: 'Vendor',
      purpose: 'Purpose',
      organism: 'Organism',
      genotype: 'Genotype',
      stockLocation: 'Stock location',
      backboneName: 'Backbone',
      assemblyMethod: 'Assembly method',
      condition: 'Condition',
      notes: 'Notes',
    })) {
      field(label, item[prop]);
    }
    const files = new Set(
      [
        item.plasmidFileId,
        item.backboneFileId,
        ...(item.fileIds || []),
        ...(item.plasmidFileIds || []),
        ...(item.verificationFileIds || []),
      ].filter(Boolean)
    );
    if (files.size) {
      field(
        'Project files',
        project.files
          .filter(file => files.has(file.id))
          .map(file => file.name)
          .join(', ')
      );
    }
    const linked = latest.filter(record => record[key]?.some(ref => ref.id === item.id));
    if (linked.length) {
      this.element(panel, 'h4', this.copy('Experiment records'));
      for (const record of linked) {
        this.button(panel, '', () => this.manager.experiments.open(record)).textContent = record.title;
      }
    }
  }
}

if (typeof module !== 'undefined') module.exports = ProjectResources;
