'use strict';

class ActionWorkspace {
  constructor(options) {
    Object.assign(this, options);
    const Store =
      typeof module !== 'undefined' && module.exports ? require('./ActionProjectStore') : window.ActionProjectStore;
    const Viewer =
      typeof module !== 'undefined' && module.exports ? require('./ActionReportViewer') : window.ActionReportViewer;
    this.store = new Store();
    this.viewer = new Viewer(this.t);
    this.name = '';
    this.revision = 0;
    this.catalogProjectId = null;
    this.catalogRefresh = 0;
    this.designReview = [];
    this.tabs = [];
    this.pins = [];
    this.history = [];
    this.versions = [];
    this.trash = new Map();
    this.queue = Promise.resolve();
    this.panes = new Map();
    this.suggestions = new Map();
    this.q = selector => this.dialog.querySelector(selector);
    this.mount();
    const Review = typeof module !== 'undefined' && module.exports
      ? require('./ActionDesignReview') : window.ActionDesignReview;
    this.designReviewUI = new Review(this);
  }

  button(host, label, handler, title = label) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.title = title;
    button.setAttribute('aria-label', title);
    button.onclick = handler;
    host.append(button);
    return button;
  }

  mount() {
    const q = this.q;
    q('.action-workspace').insertAdjacentHTML('afterbegin', '<div class="aw-tabs"></div>');
    q('.topic-heading').insertAdjacentHTML(
      'beforebegin',
      '<div class="aw-bar"><button type="button" class="aw-sidebar-toggle" aria-expanded="true" aria-label="Toggle sidebar" title="Toggle sidebar" data-i18n-copy-attrs="aria-label title">☰</button><button type="button" class="aw-star"></button><span class="aw-global-nav"><button type="button" data-pane="library" data-i18n-copy>Library</button><button type="button" data-pane="history" data-i18n-copy>History</button></span><button type="button" class="aw-toggle" aria-expanded="false" data-i18n-copy>Inspector</button></div>'
    );
    q('.topic-search').insertAdjacentHTML('afterend', '<div class="aw-shortcuts"></div>');
    q('.action-reference-layout').insertAdjacentHTML(
      'afterend',
      '<footer class="aw-status"><span class="aw-name"></span><span class="aw-genome"></span><span role="status" class="aw-save"></span><span class="aw-total"></span></footer>'
    );
    q('.action-body').insertAdjacentHTML(
      'beforeend',
      `
      <section data-panel="library" hidden>
        <div class="aw-controls"><strong data-i18n-copy>Local projects</strong><button class="aw-blank" data-i18n-copy>New session</button></div>
        <p data-i18n-copy>Save a local copy of notes, reports, history and tabs on this device.</p>
        <div class="aw-controls"><input class="aw-new" maxlength="80" placeholder="Project name" aria-label="Project name" data-i18n-copy-attrs="placeholder aria-label"><button class="aw-create" data-i18n-copy>Save as project</button></div>
        <div class="aw-controls"><select class="aw-projects" aria-label="Local projects" data-i18n-copy-attrs="aria-label"></select><button class="aw-open" data-i18n-copy>Open</button><button class="aw-remove" data-i18n-copy>Delete project</button></div>
        <div class="aw-controls"><label for="aw-catalog-project" data-i18n-copy>Catalog project (optional)</label><select id="aw-catalog-project" class="aw-catalog-project" aria-label="Catalog project (optional)" data-i18n-copy-attrs="aria-label"></select><button class="aw-catalog-link" type="button" data-i18n-copy>Set association</button><button class="aw-catalog-clear" type="button" data-i18n-copy>Clear association</button></div>
        <small class="aw-catalog-status" role="status"></small>
        <small data-i18n-copy>Notebook association is metadata only. It does not move or copy data, bind the active record, or include the notebook in project backups.</small>
        <small data-i18n-copy>Archives include private notes, versions, tabs, favorites and text reports (20 MB total). They exclude trash, history and catalog association.</small>
        <div class="aw-controls"><button class="aw-export" data-i18n-copy>Export archive</button><button class="aw-import" data-i18n-copy>Import archive</button><button class="aw-summary" data-i18n-copy>Export index</button><input hidden type="file" accept=".json" class="aw-archive"></div>
        <h4 data-i18n-copy>Project reports</h4>
        <input type="search" class="aw-find" placeholder="Filter by topic, file or format" aria-label="Filter by topic, file or format" data-i18n-copy-attrs="placeholder aria-label">
        <div class="aw-files"></div>
        <h4 data-i18n-copy>Recently removed</h4><div class="aw-trash"></div>
      </section>
      <section data-panel="history" hidden><h4 data-i18n-copy>Recent activity</h4><small data-i18n-copy>Notebook activity only. This is not an execution audit.</small><div class="aw-events"></div></section>`
    );
    q('.action-reference-layout').insertAdjacentHTML(
      'beforeend',
      `<aside class="aw-inspector" hidden>
      <div class="aw-controls"><strong data-i18n-copy>Current record · Read-only</strong><button class="aw-refresh" data-i18n-copy>Refresh</button></div>
      <p class="aw-record"></p>
      <div class="aw-controls"><button class="aw-zoom-out" aria-label="Zoom out" data-i18n-copy-attrs="aria-label">−</button><button class="aw-zoom-reset" data-i18n-copy>Fit</button><button class="aw-zoom-in" aria-label="Zoom in" data-i18n-copy-attrs="aria-label">+</button></div><div class="aw-map"></div><div class="aw-features"></div>
      <button class="aw-figure" data-i18n-copy>Export SVG</button></aside>`
    );
    q('.action-notes').parentElement.insertAdjacentHTML(
      'afterend',
      `
      <div class="aw-proposal" hidden><strong data-i18n-copy>ChatBox suggestion</strong><pre></pre><button class="aw-append" data-i18n-copy>Append to notes</button><button class="aw-dismiss" data-i18n-copy>Dismiss</button></div>
      <div class="aw-controls"><button class="aw-preview" data-i18n-copy>Markdown preview</button><button class="aw-version" data-i18n-copy>Save version</button><button class="aw-note-chat" data-i18n-copy>Review for ChatBox</button></div>
      <div class="aw-md" hidden></div><div class="aw-versions"></div>`
    );
    q('.report-preview').insertAdjacentHTML(
      'afterend',
      `
      <div class="aw-tools"><div class="aw-controls"><select class="aw-compare" aria-label="Compare with" data-i18n-copy-attrs="aria-label"></select><button class="aw-report-chat" data-i18n-copy>Review for ChatBox</button></div><div class="aw-second"></div></div>`
    );
    const pair = document.createElement('div');
    pair.className = 'aw-pair';
    q('.aw-tools').before(pair);
    pair.append(q('.report-preview'), q('.aw-second'));
    q('.action-workspace').insertAdjacentHTML(
      'beforeend',
      `<section class="aw-share" hidden>
      <label data-i18n-copy>Review excerpt before sharing (up to 8,000 characters)<textarea rows="5" maxlength="8000"></textarea></label>
      <small data-i18n-copy>Only the edited text will be added to your ChatBox draft. Review it there before sending.</small>
      <div class="aw-controls"><button class="aw-copy" data-i18n-copy>Add to ChatBox draft</button><button class="aw-cancel" data-i18n-copy>Cancel</button></div></section>`
    );
    q('.aw-copy').onclick = async () => {
      const input = document.getElementById('chatInput');
      const text = q('.aw-share textarea').value;
      if (text.trim() && window.genomeBrowser?.chatManager?.isEmbeddedWorkspaceGenomeView?.()) {
        const button = q('.aw-copy');
        if (button.disabled) return;
        button.disabled = true;
        try {
          const result = await window.ipcRenderer.invoke('workspace-chat:submit', { kind: 'draft', text });
          if (!result?.success) throw new Error(result?.error || 'Workspace Chat unavailable.');
          this.hideShare();
          this.status('Added to ChatBox draft');
        } catch (error) {
          this.status(error.message);
        } finally {
          button.disabled = false;
        }
        return;
      }
      if (!input || !text.trim()) return this.status('Open ChatBox and enter an excerpt first.');
      input.value += (input.value ? '\n' : '') + text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      this.hideShare();
      window.genomeBrowser?.chatManager?.showChatBox?.();
      this.status('Added to ChatBox draft');
    };
    q('.aw-cancel').onclick = () => this.hideShare();
    q('.aw-note-chat').onclick = () => this.share(q('.action-notes').value);
    q('.aw-preview').onclick = () => {
      const md = q('.aw-md');
      md.hidden = !md.hidden;
      this.noteChanged();
    };
    q('.aw-version').onclick = () => this.saveVersion();
    q('.aw-dismiss').onclick = () => this.suggest('');
    q('.aw-append').onclick = () => {
      const field = q('.action-notes');
      const text = [field.value, q('.aw-proposal pre').textContent].filter(Boolean).join('\n');
      if (text.length > field.maxLength) return this.status('Note limit reached');
      this.saveVersion();
      field.value = text;
      field.oninput();
      this.suggest('');
    };
    q('.aw-sidebar-toggle').onclick = () => {
      const layout = q('.action-reference-layout');
      const collapsed = layout.classList.toggle('sidebar-collapsed');
      q('.aw-sidebar-toggle').setAttribute('aria-expanded', String(!collapsed));
    };
    q('.aw-star').onclick = () => {
      this.pins = this.pins.includes(this.id) ? this.pins.filter(id => id !== this.id) : [this.id, ...this.pins];
      this.drawTabs();
      this.changed();
    };
    q('.aw-toggle').onclick = () => {
      const inspector = q('.aw-inspector');
      inspector.hidden = !inspector.hidden;
      q('.aw-toggle').setAttribute('aria-expanded', String(!inspector.hidden));
      if (!inspector.hidden) this.inspect();
    };
    q('.aw-refresh').onclick = () => this.inspect();
    q('.aw-blank').onclick = () =>
      this.switchProject(
        'import',
        this.decode({
          schema: 1,
          id: this.id,
          tabs: [this.id],
          pins: [],
          files: [],
          notes: [],
          versions: [],
        })
      );
    q('.aw-create').onclick = () => this.switchProject('create');
    q('.aw-open').onclick = () => this.switchProject('open');
    q('.aw-remove').onclick = () => this.switchProject('delete');
    q('.aw-catalog-link').onclick = () => this.setCatalogAssociation(q('.aw-catalog-project').value || null);
    q('.aw-catalog-clear').onclick = () => this.setCatalogAssociation(null);
    q('.aw-summary').onclick = () => {
      const lines = ['# ' + this.t('Project reports'), ''];
      for (const [key, item] of this.reports) {
        const safeName = item.file.name.replace(/[\r\n]/g, ' ').replace(/[<>&]/g, '_');
        lines.push('    ' + [key, this.title(item.id), safeName, item.file.size + ' B'].join(' · '));
      }
      lines.push('', '## ' + this.t('Recent activity'), '');
      for (const item of this.history) {
        lines.push('- ' + [new Date(item.time).toISOString(), this.t(item.event), this.title(item.id)].join(' · '));
      }
      this.download(new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }), 'actions-index.md');
    };
    q('.aw-export').onclick = () => this.exportArchive().catch(() => this.status('Unable to export archive'));
    q('.aw-import').onclick = () => q('.aw-archive').click();
    q('.aw-archive').onchange = async event => {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      try {
        if (file.size > 32000000) throw new Error();
        const data = JSON.parse(await file.text());
        await this.switchProject('import', this.decode(data));
      } catch {
        this.status('Invalid archive');
      }
    };
    q('.aw-find').oninput = () => this.files();
    const EvidenceIndex =
      typeof module !== 'undefined' && module.exports ? require('./ActionEvidenceIndex') : window.ActionEvidenceIndex;
    this.evidenceIndex = new EvidenceIndex(this);
    this.dialog.addEventListener('keydown', event => {
      if (event.isComposing || !(event.metaKey || event.ctrlKey)) return;
      if (event.key.toLowerCase() === 'k') {
        event.preventDefault();
        (q('.topic-search').offsetWidth ? q('.topic-search') : q('.action-topic')).focus();
      }
      if (event.key === 'PageUp' || event.key === 'PageDown') {
        event.preventDefault();
        this.jump(
          this.tabs[
            (this.tabs.indexOf(this.id) + (event.key === 'PageUp' ? -1 : 1) + this.tabs.length) % this.tabs.length
          ]
        );
      }
    });
  }

  title(id) {
    return this.t(this.topics.find(topic => topic.id === id)?.title || '');
  }
  status(label) {
    this.lastStatus = label;
    this.q('.aw-save').textContent = this.t(this.failed ? 'Not saved. Save as a new project.' : label);
    this.evidenceIndex?.renderStatus();
  }
  hideShare() {
    this.q('.aw-share').hidden = true;
    this.q('.aw-share textarea').value = '';
  }
  share(text) {
    this.q('.aw-share').hidden = false;
    this.q('.aw-share textarea').value = text.slice(0, 8000);
    this.q('.aw-share textarea').focus();
  }
  suggest(text) {
    if (text) this.suggestions.set(this.id, text);
    else this.suggestions.delete(this.id);
    this.q('.aw-proposal').hidden = !text;
    this.q('.aw-proposal pre').textContent = text;
  }

  updateGenomeContext(validate = true) {
    const el = this.q('.aw-genome');
    if (!el) return;
    const browser = typeof window !== 'undefined' ? window.genomeBrowser : null;
    const SourceContext =
      typeof module !== 'undefined' && module.exports ? require('./ActionSourceContext') : window.ActionSourceContext;
    const source = SourceContext.capture(browser);
    el.dataset.sourceStatus = source.status;
    this.evidenceIndex?.setSource(source);
    if (validate) window.actionReference?.refreshSourceContext?.();
    const chr = browser?.currentChromosome;
    const length = chr ? browser?.currentSequence?.[chr]?.length : 0;
    const fileName = browser?.fileManager?.currentFile?.name;
    if (length) {
      const provenance =
        source.status === 'verified' ? this.t('Verified file source') : this.t('Unverified source (preview only)');
      const label = [fileName, chr, length.toLocaleString() + ' bp', provenance].filter(Boolean).join(' · ');
      el.textContent = label;
      el.title = label;
      el.dataset.bound = 'true';
    } else {
      const label = this.t('No genome loaded');
      el.textContent = label;
      el.title = label;
      el.dataset.bound = 'false';
    }
  }

  activate(id) {
    this.id = id;
    this.suggest(this.suggestions.get(id) || '');
    if (!this.tabs.includes(id)) this.tabs.push(id);
    this.drawTabs();
    this.drawVersions();
    this.noteChanged();
    this.updateGenomeContext();
    if (!this.q('.aw-inspector').hidden) this.inspect();
    if (!this.restoring) this.changed('Opened topic');
  }

  pane(name) {
    this.hideShare();
    if (name !== 'checks' && this.panes.get(this.id) !== name) {
      this.panes.set(this.id, name);
      if (this.name && !this.restoring) this.changed();
    }
    if (name === 'library') {
      this.files();
      this.projects();
      this.designReviewUI?.render();
    }
    if (name === 'history') this.events();
  }

  drawTabs() {
    const q = this.q;
    const host = q('.aw-tabs');
    host.replaceChildren();
    for (const id of this.tabs) {
      const pair = document.createElement('div');
      pair.dataset.tabId = id;
      pair.draggable = this.tabs.length > 1;
      pair.addEventListener('dragstart', event => {
        this.dragTabId = id;
        pair.classList.add('is-dragging');
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', id);
        }
      });
      pair.addEventListener('dragover', event => {
        if (!this.dragTabId || this.dragTabId === id) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        pair.classList.add('is-drop-target');
      });
      pair.addEventListener('dragleave', () => pair.classList.remove('is-drop-target'));
      pair.addEventListener('drop', event => {
        pair.classList.remove('is-drop-target');
        const fromId = this.dragTabId;
        if (!fromId || fromId === id) return;
        event.preventDefault();
        const fromIndex = this.tabs.indexOf(fromId);
        const toIndex = this.tabs.indexOf(id);
        if (fromIndex < 0 || toIndex < 0) return;
        this.tabs.splice(fromIndex, 1);
        this.tabs.splice(toIndex, 0, fromId);
        this.dragTabId = null;
        this.drawTabs();
        this.changed();
      });
      pair.addEventListener('dragend', () => {
        this.dragTabId = null;
        for (const el of host.children) el.classList.remove('is-dragging', 'is-drop-target');
      });
      host.append(pair);
      const tab = this.button(pair, this.title(id), () => {
        if (this.id !== id) this.jump(id);
      });
      tab.setAttribute('aria-current', String(this.id === id));
      if (this.tabs.length > 1) {
        this.button(
          pair,
          '×',
          () => {
            this.tabs = this.tabs.filter(item => item !== id);
            if (this.id === id) this.jump(this.tabs.at(-1));
            else {
              this.drawTabs();
              this.changed();
            }
          },
          this.t('Close tab') + ' ' + this.title(id)
        );
      }
      if (this.id === id) pair.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
    const star = q('.aw-star');
    star.textContent = this.pins.includes(this.id) ? '★' : '☆';
    star.setAttribute('aria-pressed', String(this.pins.includes(this.id)));
    star.title = this.t('Favorite');
    star.setAttribute('aria-label', star.title);
    const shortcuts = q('.aw-shortcuts');
    shortcuts.replaceChildren();
    const recent = [...new Set(this.history.map(item => item.id))]
      .filter(id => id !== this.id && !this.pins.includes(id))
      .slice(0, 3);
    for (const id of [...this.pins, ...recent]) {
      this.button(shortcuts, (this.pins.includes(id) ? '★ ' : '↶ ') + this.title(id), () => this.jump(id));
    }
  }

  noteChanged() {
    const md = this.q('.aw-md');
    if (!md.hidden) this.viewer.markdown(md, this.notes.get(this.id) || '');
  }

  saveVersion() {
    const text = this.notes.get(this.id);
    if (!text?.trim()) return;
    this.versions.unshift({ id: this.id, text, time: Date.now() });
    this.versions.length = Math.min(50, this.versions.length);
    this.drawVersions();
    this.changed('Saved note version');
  }

  drawVersions() {
    const host = this.q('.aw-versions');
    host.replaceChildren();
    for (const item of this.versions.filter(v => v.id === this.id)) {
      this.button(
        host,
        this.t('Restore') + ' · ' + new Date(item.time).toLocaleString() + ' · ' + item.text.slice(0, 30),
        () => {
          this.saveVersion();
          this.q('.action-notes').value = item.text;
          this.q('.action-notes').oninput();
        }
      );
    }
  }

  events() {
    const host = this.q('.aw-events');
    host.replaceChildren();
    for (const item of this.history) {
      this.button(
        host,
        new Date(item.time).toLocaleString() + ' · ' + this.t(item.event) + ' · ' + this.title(item.id),
        () => this.jump(item.id, 'overview')
      );
    }
  }

  removed(key) {
    this.trash.set(key, this.reports.get(key));
    this.reports.delete(key);
    if (this.trash.size > 10) this.trash.delete(this.trash.keys().next().value);
    this.changed('Removed report');
  }

  files() {
    const q = this.q;
    const terms = q('.aw-find').value.trim().toLowerCase().split(/\s+/);
    const host = q('.aw-files');
    host.replaceChildren();
    for (const [key, item] of this.reports) {
      const label = [this.title(item.id), key, item.file.name, item.format].join(' · ');
      const topic = this.topics.find(topic => topic.id === item.id);
      const metadata = [label, item.id, topic?.title, topic?.zh].join(' ').toLowerCase();
      if (!terms.every(term => metadata.includes(term))) continue;
      this.button(host, label, () => {
        this.jump(item.id, 'reports', key);
        q('.report-list').focus();
      });
    }
    if (!host.childElementCount) host.textContent = this.t('No matching reports');
    this.evidenceIndex?.renderReports();
    this.evidenceIndex?.renderStatus();
    const trash = q('.aw-trash');
    trash.replaceChildren();
    for (const [key, item] of this.trash) {
      this.button(trash, this.t('Restore') + ' · ' + item.file.name, () => {
        if (this.reports.size >= 100) return this.status('File limit reached. This window holds up to 100 files.');
        this.reports.set(key, item);
        this.trash.delete(key);
        this.refresh();
        this.files();
        this.changed('Restored report');
      });
    }
  }

  async projects() {
    try {
      const names = await this.store.read();
      const list = this.q('.aw-projects');
      list.replaceChildren(...names.map(name => new Option(name, name)));
      if (this.name) list.value = this.name;
      await this.refreshCatalogAssociation();
    } catch {
      this.status('Local storage unavailable');
    }
  }

  static validCatalogId(id) {
    return typeof id === 'string' && id.length > 0 && id.length <= 256 && ![...id].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
  }

  async catalogProjects() {
    // Reuse the existing metadata-only catalog summary IPC. Never open manifests,
    // project files, or mutate the main project catalog from a notebook.
    const response = await window.electronAPI?.listKnowledgeProjects?.();
    if (!response?.success || !Array.isArray(response.projects)) throw new Error('Catalog unavailable');
    const projects = new Map();
    for (const project of response.projects) {
      if (ActionWorkspace.validCatalogId(project?.id) && typeof project.name === 'string') {
        projects.set(project.id, project.name);
      }
    }
    return projects;
  }

  async refreshCatalogAssociation() {
    const select = this.q('.aw-catalog-project');
    const button = this.q('.aw-catalog-link');
    const status = this.q('.aw-catalog-status');
    const clear = this.q('.aw-catalog-clear');
    if (!select || !button || !status || !clear) return;
    const refresh = ++this.catalogRefresh;
    select.replaceChildren(new Option(this.t('No catalog association'), ''));
    select.disabled = true;
    button.disabled = true;
    clear.disabled = !this.name || !this.catalogProjectId || this.failed;
    if (!this.name) {
      status.textContent = this.t('Save a local notebook before associating a catalog project.');
      return;
    }
    try {
      const projects = await this.catalogProjects();
      if (refresh !== this.catalogRefresh) return;
      for (const [id, name] of projects) select.add(new Option(name, id));
      if (this.catalogProjectId && !projects.has(this.catalogProjectId)) {
        select.add(new Option(this.t('Associated catalog project unavailable'), this.catalogProjectId));
        status.textContent = this.t('Associated catalog project unavailable');
      } else {
        status.textContent = this.catalogProjectId
          ? this.t('Associated catalog project') + ': ' + projects.get(this.catalogProjectId)
          : this.t('No catalog association');
      }
      select.value = this.catalogProjectId || '';
      select.disabled = this.failed;
      button.disabled = this.failed;
    } catch {
      if (refresh !== this.catalogRefresh) return;
      status.textContent = this.t('Catalog unavailable. Association unchanged.');
    }
  }

  async setCatalogAssociation(id) {
    if (!this.name || this.busy || this.failed || (id !== null && !ActionWorkspace.validCatalogId(id))) return;
    const name = this.name;
    const q = this.q;
    this.busy = true;
    q('.action-reference-layout').inert = true;
    try {
      await this.queue;
      if (this.failed || this.name !== name) throw new Error();
      if (id !== null && !(await this.catalogProjects()).has(id)) throw new Error();
      const snapshot = await this.snapshot();
      this.revision = await this.store.write(name, this.revision, { ...snapshot, catalogProjectId: id });
      this.catalogProjectId = id;
      this.status('Saved');
    } catch {
      q('.aw-catalog-status').textContent = this.t('Association not saved. Local notebook unchanged.');
      this.status('Association not saved. Local notebook unchanged.');
    } finally {
      this.busy = false;
      q('.action-reference-layout').inert = false;
      await this.refreshCatalogAssociation();
    }
  }

  validateStoredNotebook(data) {
    const Review = typeof module !== 'undefined' && module.exports
      ? require('./ActionDesignReview') : window.ActionDesignReview;
    Review.validate(data?.designReview === undefined ? [] : data.designReview);
    const validTopic = id => id === 'pcr_overview' || this.topics.some(topic => topic.id === id);
    const validNote = text => typeof text === 'string' && text.length <= 8000;
    if (!data || !validTopic(data.id) || !Array.isArray(data.tabs) || !data.tabs.includes(data.id) ||
        !Array.isArray(data.pins) || !data.tabs.every(validTopic) || !data.pins.every(validTopic) ||
        !(data.notes instanceof Map) || !(data.reports instanceof Map) || !(data.trash instanceof Map) ||
        !(data.panes instanceof Map) || !Array.isArray(data.history) || !Array.isArray(data.versions) ||
        !Number.isSafeInteger(data.serial) || data.serial < 0 || data.reports.size > 100 || data.trash.size > 10 ||
        data.history.length > 100 || data.versions.length > 50 ||
        (data.catalogProjectId != null && !ActionWorkspace.validCatalogId(data.catalogProjectId))) throw new Error();
    for (const [id, text] of data.notes) if (!validTopic(id) || !validNote(text)) throw new Error();
    for (const [id, pane] of data.panes) {
      if (!validTopic(id) || !['overview', 'reports', 'notes', 'history', 'library'].includes(pane)) throw new Error();
    }
    if (!data.versions.every(item => validTopic(item?.id) && validNote(item.text) && Number.isFinite(item.time))) throw new Error();
    if (!data.history.every(item => validTopic(item?.id) && typeof item.event === 'string' && Number.isFinite(item.time))) throw new Error();
    const keys = new Set();
    for (const map of [data.reports, data.trash]) {
      for (const [key, item] of map) {
        if (typeof key !== 'string' || !/^R[1-9]\d{0,8}$/.test(key) || keys.has(key) || !validTopic(item?.id) ||
            !['txt', 'csv', 'tsv', 'md', 'json'].includes(item?.format) || typeof item?.file?.name !== 'string' ||
            !Number.isSafeInteger(item.file.size) || item.file.size <= 0 || item.file.size > 2097152) throw new Error();
        keys.add(key);
      }
    }
  }

  async snapshot() {
    const sources = new Map([...this.reports, ...this.trash]);
    const data = structuredClone({
      id: this.id,
      catalogProjectId: this.catalogProjectId || null,
      notes: this.notes,
      reports: this.reports,
      trash: this.trash,
      tabs: this.tabs,
      pins: this.pins,
      history: this.history,
      versions: this.versions,
      panes: this.panes,
      serial: this.serial(),
      designReview: this.designReview || [],
    });
    // A picked File may refer to a mutable path. Persist an independent byte copy.
    for (const map of [data.reports, data.trash]) {
      for (const [key, item] of map) {
        if (item.copied) continue;
        const file = item.file;
        item.file = new File([await file.arrayBuffer()], file.name, { lastModified: file.lastModified });
        item.copied = true;
        Object.assign(sources.get(key), { file: item.file, copied: true });
      }
    }
    return data;
  }

  changed(event) {
    if (event) this.history.unshift({ event, id: this.id, time: Date.now() });
    this.history.length = Math.min(this.history.length, 100);
    this.q('.aw-name').textContent = this.name || this.t('Session only');
    this.q('.aw-total').textContent = this.t('Reports') + ' · ' + this.reports.size;
    if (!this.name || this.restoring) return;
    this.status('Saving…');
    this.dirty = true;
    if (this.saving) return;
    this.saving = true;
    this.queue = this.queue.then(async () => {
      try {
        while (this.dirty) {
          this.dirty = false;
          this.revision = await this.store.write(this.name, this.revision, await this.snapshot());
        }
        this.failed = false;
        this.status('Saved');
      } catch {
        this.failed = true;
        this.status('Not saved. Save as a new project.');
      } finally {
        this.saving = false;
      }
    });
  }

  async switchProject(mode, archive) {
    if (this.busy) return;
    const q = this.q;
    const name = mode === 'create' ? q('.aw-new').value.trim() : q('.aw-projects').value;
    if (mode !== 'import' && !name) return this.status('Choose a project name');
    const hostWin = this.dialog.ownerDocument?.defaultView || window;
    if (mode === 'delete' && !hostWin.confirm(this.t('Delete local project?') + ' ' + name)) return;
    if (
      ['open', 'import'].includes(mode) &&
      !hostWin.confirm(this.t('Replace this workspace? Unsaved changes will be lost.'))
    ) {
      return;
    }
    this.busy = true;
    q('.action-reference-layout').inert = true;
    try {
      await this.queue;
      if (mode === 'create') {
        const previousName = this.name;
        this.revision = await this.store.write(name, 0, { ...(await this.snapshot()), catalogProjectId: null, designReview: [] });
        this.name = name;
        this.designReview = [];
        this.catalogProjectId = null;
        if (previousName && previousName !== name) this.resetSession?.();
        this.failed = false;
        q('.aw-new').value = '';
        this.status('Saved');
      } else if (mode === 'delete') {
        const stored = await this.store.read(name);
        await this.store.write(name, this.name === name ? this.revision : stored.revision, null);
        if (this.name === name) {
          this.name = '';
          this.designReview = [];
          this.revision = 0;
          this.catalogProjectId = null;
          this.resetSession?.();
          this.failed = false;
        }
        this.status('Deleted');
      } else {
        if (this.failed) return this.status('Not saved. Save as a new project.');
        const data = archive || (await this.store.read(name));
        if (!data) throw new Error();
        this.validateStoredNotebook(data);
        if (!archive) ActionWorkspace.migrateTutorial(data);
        if (data.catalogProjectId != null && !ActionWorkspace.validCatalogId(data.catalogProjectId)) throw new Error();
        this.resetSession?.();
        this.name = archive ? '' : name;
        this.designReview = archive ? [] : structuredClone(data.designReview || []);
        this.catalogProjectId = archive ? null : data.catalogProjectId || null;
        this.revision = data.revision || 0;
        for (const key of ['tabs', 'pins', 'history', 'versions', 'panes']) this[key] = data[key];
        for (const key of ['notes', 'reports', 'trash']) {
          this[key].clear();
          for (const [id, value] of data[key]) this[key].set(id, value);
        }
        this.serial(data.serial);
        this.restoring = true;
        this.suggestions.clear();
        q('.aw-find').value = '';
        q('.aw-new').value = '';
        q('.aw-md').replaceChildren();
        q('.aw-md').hidden = true;
        for (const selector of ['.aw-files', '.aw-events', '.aw-trash']) q(selector).replaceChildren();
        this.reset();
        this.jump(data.id, this.panes.get(data.id) || 'overview');
        this.status(archive ? 'Session only' : 'Saved');
      }
      this.q('.aw-name').textContent = this.name || this.t('Session only');
      this.q('.aw-total').textContent = this.t('Reports') + ' · ' + this.reports.size;
      await this.projects();
      this.designReviewUI?.render(true);
    } catch {
      this.status('Project unavailable or name already taken');
    } finally {
      this.restoring = false;
      this.busy = false;
      q('.action-reference-layout').inert = false;
      this.designReviewUI?.render();
    }
  }

  async exportArchive() {
    if ([...this.reports.values()].reduce((sum, item) => sum + item.file.size, 0) > 20000000) {
      return this.status('Reports exceed the 20 MB archive limit');
    }
    const data = await this.snapshot();
    const files = [];
    for (const [key, { id, file, format }] of data.reports) {
      const content = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      files.push({ id, key, format, name: file.name, content });
    }
    const archive = {
      schema: 1,
      id: data.id,
      tabs: data.tabs,
      pins: data.pins,
      notes: [...data.notes],
      versions: data.versions,
      files,
    };
    this.download(new Blob([JSON.stringify(archive)], { type: 'application/json' }), 'actions.json');
  }

  // Older projects and schema-1 archives stored the tutorial as a separate topic.
  static migrateTutorial(data) {
    const legacy = 'pcr_overview';
    const current = id => (id === legacy ? 'pcr' : id);
    data.id = current(data.id);
    for (const key of ['tabs', 'pins']) data[key] = [...new Set(data[key].map(current))];
    for (const item of [...data.history, ...data.versions, ...data.reports.values(), ...data.trash.values()]) {
      if (item.id === legacy) item.id = 'pcr';
    }
    if (data.panes.has(legacy) && !data.panes.has('pcr')) data.panes.set('pcr', data.panes.get(legacy));
    data.panes.delete(legacy);
    const text = data.notes.get(legacy);
    if (text && text !== data.notes.get('pcr')) {
      if (data.notes.get('pcr')) {
        data.versions.unshift({ id: 'pcr', text, time: Date.now() });
        data.versions.length = Math.min(50, data.versions.length);
      } else {
        data.notes.set('pcr', text);
      }
    }
    data.notes.delete(legacy);
    return data;
  }

  decode(data) {
    const valid = id => id === 'pcr_overview' || this.topics.some(topic => topic.id === id);
    const note = text => typeof text === 'string' && text.length <= 8000;
    if (
      data.schema !== 1 ||
      !valid(data.id) ||
      ![data.tabs, data.pins].every(
        list => Array.isArray(list) && list.every(valid) && new Set(list).size === list.length
      ) ||
      !data.tabs.includes(data.id)
    ) {
      throw new Error();
    }
    if (!Array.isArray(data.notes) || data.notes.some(entry => !Array.isArray(entry) || entry.length !== 2)) throw new Error();
    const notes = new Map(data.notes);
    if (notes.size !== data.notes.length) throw new Error();
    for (const [id, text] of notes) if (!valid(id) || !note(text)) throw new Error();
    if (
      !Array.isArray(data.versions) ||
      data.versions.length > 50 ||
      !data.versions.every(v => valid(v.id) && note(v.text) && Number.isFinite(v.time))
    ) {
      throw new Error();
    }
    if (!Array.isArray(data.files) || data.files.length > 100) throw new Error();
    const reports = new Map();
    let serial = 0;
    let total = 0;
    for (const { id, key, name, format, content } of data.files) {
      if (
        !valid(id) ||
        typeof key !== 'string' ||
        typeof content !== 'string' ||
        !/^R[1-9]\d{0,8}$/.test(key) ||
        reports.has(key) ||
        typeof name !== 'string' ||
        (/[\\/]/.test(name) || [...name].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) ||
        content.length > 4 * Math.ceil(2097152 / 3) ||
        !['txt', 'csv', 'tsv', 'md', 'json'].includes(format) ||
        !name.toLowerCase().endsWith('.' + format)
      ) {
        throw new Error();
      }
      const bytes = atob(content);
      if (btoa(bytes) !== content) throw new Error();
      total += bytes.length;
      if (total > 20000000 || !bytes.length || bytes.length > 2097152) throw new Error();
      const file = new File([Uint8Array.from(bytes, c => c.charCodeAt(0))], name);
      reports.set(key, { id, format, file });
      serial = Math.max(serial, Number(key.slice(1)));
    }
    return ActionWorkspace.migrateTutorial({
      id: data.id,
      catalogProjectId: null,
      tabs: data.tabs,
      pins: data.pins,
      versions: data.versions.map(version => ({ ...version })),
      notes,
      reports,
      serial,
      trash: new Map(),
      panes: new Map(),
      history: [],
    });
  }

  comparison(key, text) {
    const q = this.q;
    const select = q('.aw-compare');
    const other = q('.aw-second');
    other.replaceChildren();
    q('.report-details').classList.remove('comparing');
    q('.aw-tools').hidden = text === undefined;
    q('.aw-report-chat').onclick = () => this.share(text);
    select.replaceChildren(new Option(this.t('Compare with'), ''));
    for (const [id, item] of this.reports) {
      if (id !== key) select.add(new Option(id + ' · ' + item.file.name, id));
    }
    select.disabled = select.length === 1;
    select.onchange = async () => {
      const item = this.reports.get(select.value);
      other.replaceChildren();
      q('.report-details').classList.toggle('comparing', Boolean(item));
      if (!item) return;
      try {
        const value = await item.file.text();
        if (this.reports.get(select.value) === item) this.viewer.render(other, value, item.format);
      } catch {
        if (this.reports.get(select.value) === item) {
          other.textContent = this.t('Unable to read the local file. Please import it again.');
        }
      }
    };
  }

  inspect() {
    this.updateGenomeContext();
    const q = this.q;
    const browser = window.genomeBrowser;
    const SourceContext =
      typeof module !== 'undefined' && module.exports ? require('./ActionSourceContext') : window.ActionSourceContext;
    const snapshot = SourceContext.capture(browser);
    const chr = browser?.currentChromosome;
    const length = browser?.currentSequence?.[chr]?.length;
    const map = q('.aw-map');
    const list = q('.aw-features');
    map.replaceChildren();
    list.replaceChildren();
    q('.aw-record').textContent = length
      ? chr + ' · ' + length.toLocaleString() + ' bp'
      : this.t('Load a sequence record in the current genome tab first.');
    q('.aw-figure').hidden = !length;
    q('.aw-zoom-in').parentElement.hidden = !length;
    if (!length) return;
    const selected = browser.selectedGene?.gene;
    const source = selected?._genbankSourceFeature || selected;
    const features = browser.currentAnnotations?.[chr] || [];
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 240 190');
    const circular = browser.sourceFeatures?.[chr]?.topology === 'circular';
    const shape = (tag, attrs) => {
      const node = document.createElementNS(svg.namespaceURI, tag);
      for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
      svg.append(node);
      return node;
    };
    if (circular) shape('circle', { cx: 120, cy: 85, r: 68, stroke: '#94a3b8', fill: 'none' });
    else shape('line', { x1: 10, x2: 230, y1: 80, y2: 80, stroke: '#94a3b8' });
    const range = browser.currentPosition || { start: 0, end: length };
    const visible = features.filter(f => f.start <= range.end && f.end >= range.start);
    const rows = [...new Set([features.includes(source) ? source : null, ...visible.slice(0, 50)])].filter(Boolean);
    for (const [i, f] of rows.entries()) {
      const start = Math.max(0, (f.start - 1) / length);
      const span = Math.max(0, (f.end - f.start + 1) / length);
      const color = f === source ? '#e57223' : '#138ba4';
      const radius = 68 - (i % 4) * 6;
      const node = circular
        ? shape('circle', {
            cx: 120,
            cy: 85,
            r: radius,
            fill: 'none',
            stroke: color,
            'stroke-width': 4,
            'stroke-dasharray': Math.max(0.5, span * 2 * Math.PI * radius) + ' 999',
            transform: 'rotate(' + (360 * start - 90) + ' 120 85)',
          })
        : shape('rect', {
            x: 10 + 220 * start,
            y: 45 + (i % 8) * 9,
            width: Math.max(1, span * 220),
            height: 6,
            fill: color,
          });
      const label = (f.gene || f.name || f.type || '') + ' · ' + f.start + '–' + f.end;
      const shownStart = f.start;
      const shownEnd = f.end;
      const button = this.button(list, label, () => {
        if (
          snapshot.status !== 'verified' ||
          !SourceContext.matches(snapshot, window.genomeBrowser) ||
          !browser.currentAnnotations?.[chr]?.includes(f) ||
          f.start !== shownStart ||
          f.end !== shownEnd
        ) {
          this.inspect();
          this.status('Source context changed. Reopen the topic to refresh its context.');
          return;
        }
        browser.navigationManager?.navigateToPosition(chr, shownStart, shownEnd);
        this.inspect();
      });
      node.onclick = () => button.click();
      button.onfocus = button.onmouseenter = () => node.setAttribute('stroke', '#e57223');
      button.onblur = button.onmouseleave = () => node.setAttribute('stroke', circular ? color : 'none');
    }
    shape('text', { x: 120, y: 181, 'text-anchor': 'middle', fill: '#64748b', 'font-size': 11 }).textContent =
      rows.length + ' / ' + features.length + ' · ' + length + ' bp';
    map.append(svg);
    const zoom = factor => {
      this.scale = factor ? Math.max(1, Math.min(8, (this.scale || 1) * factor)) : 1;
      svg.style.width = this.scale * 100 + '%';
      svg.style.maxHeight = 'none';
      q('.aw-zoom-in').disabled = this.scale >= 8;
      q('.aw-zoom-out').disabled = this.scale === 1;
    };
    zoom(1);
    q('.aw-zoom-in').onclick = () => zoom(2);
    q('.aw-zoom-out').onclick = () => zoom(0.5);
    q('.aw-zoom-reset').onclick = () => zoom(0);
    q('.aw-figure').onclick = () => {
      if (snapshot.status !== 'verified' || !SourceContext.matches(snapshot, window.genomeBrowser)) {
        this.inspect();
        this.status('Source context changed. Reopen the topic to refresh its context.');
        return;
      }
      const figure = svg.cloneNode(true);
      figure.removeAttribute('style');
      figure.setAttribute('width', '960');
      figure.setAttribute('height', '760');
      this.download(new Blob([new XMLSerializer().serializeToString(figure)], { type: 'image/svg+xml' }), 'record.svg');
    };
  }
}
if (typeof window !== 'undefined') window.ActionWorkspace = ActionWorkspace;
if (typeof module !== 'undefined') module.exports = ActionWorkspace;
