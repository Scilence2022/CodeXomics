'use strict';

// UI selections never change the lab preset or the scope of a workspace turn.
class WorkspaceProtocolReferences {
  constructor(chat) {
    this.chat = chat;
    this.registry = chat.services.protocol;
    this.draft = new Map();
    this.input = document.getElementById('chatInput');
    this.trigger = document.getElementById('chatAttachBtn');
    this.bar = this.element('div', 'protocol-reference-bar');
    this.bar.setAttribute('aria-live', 'polite');
    this.input.before(this.bar);
    this.panel = this.element('div', 'protocol-picker');
    this.panel.hidden = true;
    this.panel.id = 'protocolPicker';
    document.body.append(this.panel);
    this.trigger.replaceChildren(this.icon('plus'));
    this.trigger.removeAttribute('data-i18n-copy-attrs');
    this.trigger.setAttribute('aria-controls', this.panel.id);
    this.trigger.setAttribute('aria-expanded', 'false');
    this.updateLabels();
    this.input.addEventListener('input', event => {
      if (!event.isComposing) this.onInput();
    });
    this.input.addEventListener('compositionend', () => this.onInput());
    this.input.addEventListener('click', () => this.close());
    document.addEventListener('focusin', event => {
      if (
        !this.panel.hidden &&
        event.target !== this.input &&
        event.target !== this.trigger &&
        !this.panel.contains(event.target)
      ) {
        this.close();
      }
    });
    this.panel.addEventListener('keydown', event => this.onKey(event));
    document.addEventListener('pointerdown', event => {
      if (!this.panel.contains(event.target) && !this.trigger.contains(event.target)) this.close();
    });
    window.addEventListener('resize', () => this.close());
    window.addEventListener('app-language-changed', () => this.updateLabels());
    window.addEventListener('codexomics:protocols-updated', () => this.refresh());
    this.registry.ensureSnapshot().then(() => this.refresh());
  }

  copy(text) {
    return window.i18nManager?.copy(text) ?? text;
  }

  updateLabels() {
    this.trigger.title = this.copy('Add files or reference project files and protocols (@)');
    this.trigger.setAttribute('aria-label', this.trigger.title);
    this.renderBar();
  }

  element(tag, className, text) {
    const el = document.createElement(tag);
    el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  icon(name) {
    const icon = this.element('i', 'fas fa-' + name);
    icon.setAttribute('aria-hidden', 'true');
    return icon;
  }

  button(className, label, handler) {
    const el = this.element('button', className, label);
    el.type = 'button';
    el.addEventListener('click', handler);
    return el;
  }

  lookup(id) {
    const index = this.registry.snapshot?.protocolsById;
    return index && Object.hasOwn(index, id) ? index[id] : null;
  }

  // Whitelist bibliographic fields. Never copy editor contents, paths or full definitions.
  reference(item) {
    const { id, name, version, source, vendor, catalogNumber, category, officialUrl, basedOn } = item;
    return { id, name, version, source, vendor, catalogNumber, category, officialUrl, basedOn };
  }

  // Whitelist catalog metadata for linked project file mentions. Never persist paths or file bytes.
  fileReference(file) {
    if (
      !file ||
      typeof file.key !== 'string' ||
      !file.key ||
      typeof file.projectId !== 'string' ||
      !file.projectId ||
      typeof file.name !== 'string' ||
      !file.name
    ) {
      return null;
    }
    return {
      key: file.key,
      name: file.name,
      folder: typeof file.folder === 'string' ? file.folder : '',
      projectId: file.projectId,
      projectName: typeof file.projectName === 'string' ? file.projectName : '',
    };
  }

  extractFileReferences(attachments) {
    const seen = new Set();
    const refs = [];
    for (const item of Array.isArray(attachments) ? attachments : []) {
      const ref = this.fileReference(item?.projectFile);
      if (!ref) continue;
      const dedupeKey = `${ref.projectId}\0${ref.key}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      refs.push(ref);
    }
    return refs;
  }

  snapshotDraft() {
    return [...this.draft.values()].map(ref => this.reference(ref));
  }

  restoreDraft(refs = []) {
    this.close();
    this.draft.clear();
    const isSafeId = window.ProtocolSchema?.isSafeProtocolId;
    for (const ref of Array.isArray(refs) ? refs : []) {
      if (!ref || typeof ref.id !== 'string' || !ref.id || typeof ref.name !== 'string') continue;
      if (isSafeId && !isSafeId(ref.id)) continue;
      this.draft.set(ref.id, this.reference(ref));
    }
    this.renderBar();
  }

  restoreFileReferences(fileRefs = []) {
    const linkedIds = new Set(
      this.projects()
        .map(project => project?.id)
        .filter(Boolean)
    );
    const toLoad = [];
    const unlinked = [];
    for (const raw of Array.isArray(fileRefs) ? fileRefs : []) {
      const file = this.fileReference(raw);
      if (!file) continue;
      if (linkedIds.has(file.projectId)) {
        toLoad.push({ name: file.name, projectFile: file });
      } else {
        unlinked.push(file);
      }
    }
    let chipCount = 0;
    if (toLoad.length && typeof this.chat.handleComposerFiles === 'function') {
      if (this.chat.handleComposerFiles(toLoad, { silentError: true, fromHistory: true })) {
        chipCount += toLoad.length;
      }
    }
    if (unlinked.length && typeof this.chat.addUnavailableProjectFileAttachment === 'function') {
      const reason = this.copy('Link the project to attach this file.');
      for (const file of unlinked) {
        this.chat.addUnavailableProjectFileAttachment(file, reason);
        chipCount++;
      }
    }
    return chipCount;
  }

  refresh() {
    this.renderBar();
    if (this.results) this.filter();
  }

  setCurrent(id) {
    if (this.current === id) return;
    this.current = id;
    this.renderBar();
  }

  add(id, mention = null) {
    const item = this.lookup(id);
    if (!item) {
      this.chat.showNotification(this.copy('Protocol unavailable. Refresh the library and try again.'), 'warning');
      return;
    }
    if (this.chat.messageHistory?.isBrowsing) {
      this.chat.exitHistoryBrowsing?.();
    }
    this.draft.set(id, this.reference(item));
    this.finishSelection(mention);
  }

  finishSelection(mention) {
    this.close();
    if (mention && this.input.value === mention.value) {
      this.input.setRangeText('', mention.start, mention.end, 'end');
      this.input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    this.renderBar();
    this.input.focus();
  }

  clear() {
    this.close();
    this.draft.clear();
    this.renderBar();
  }

  matchesVersion(ref) {
    const current = this.lookup(ref.id);
    return current && Object.entries(this.reference(current)).every(([field, value]) => ref[field] === value);
  }

  renderBar() {
    this.bar.replaceChildren();
    const active = this.lookup(this.current);
    if (active && !this.draft.has(active.id)) {
      const button = this.button('protocol-current', '', () => this.add(active.id));
      button.append(
        this.icon('flask'),
        this.element('span', '', active.name + ' · v' + active.version),
        this.element('strong', '', '+ ' + this.copy('Reference'))
      );
      button.title = this.copy('Current protocol') + ' · ' + active.name;
      this.bar.append(button);
    }
    for (const ref of this.draft.values()) {
      const chip = this.element('div', 'protocol-chip');
      const valid = this.matchesVersion(ref);
      const label = ref.name + ' · v' + ref.version;
      const remove = this.button('protocol-remove', '', () => {
        if (this.chat.messageHistory?.isBrowsing) {
          this.chat.exitHistoryBrowsing?.();
        }
        this.draft.delete(ref.id);
        this.renderBar();
        this.input.focus();
      });
      remove.append(this.icon('times'));
      remove.setAttribute('aria-label', this.copy('Remove protocol reference') + ' ' + ref.name);
      chip.title = valid ? label : this.copy('Protocol changed or missing. Remove and reselect it.');
      chip.classList.toggle('invalid', !valid);
      chip.append(
        this.icon(valid ? 'flask' : 'exclamation-triangle'),
        this.element('small', '', this.copy('This message')),
        this.element('span', '', label),
        remove
      );
      this.bar.append(chip);
    }
  }

  open() {
    const rect = this.input.closest('#chatInputWrapper').getBoundingClientRect();
    this.panel.style.left = rect.left + 'px';
    this.panel.style.width = rect.width + 'px';
    this.panel.style.bottom = window.innerHeight - rect.top + 6 + 'px';
    this.panel.style.maxHeight = Math.max(100, rect.top - 14) + 'px';
    this.panel.hidden = false;
    this.trigger.setAttribute('aria-expanded', 'true');
  }

  close() {
    if (this.panel.hidden) return;
    this.panel.hidden = true;
    this.panel.replaceChildren();
    this.trigger.setAttribute('aria-expanded', 'false');
    this.input.removeAttribute('aria-activedescendant');
    this.input.removeAttribute('aria-controls');
    this.results = this.mention = this.search = null;
  }

  toggleMenu(fileInput) {
    if (!this.panel.hidden) return this.close();
    const files = this.button('protocol-option', this.copy('Add files or images'), () => {
      this.close();
      fileInput.click();
    });
    files.prepend(this.icon('paperclip'));
    const protocols = this.button('protocol-option', this.copy('Reference protocol'), () => this.showPicker());
    protocols.prepend(this.icon('flask'));
    protocols.append(this.element('kbd', '', '@protocol'));
    const project = this.button('protocol-option', this.copy('Reference project file'), () =>
      this.showPicker(null, 'file')
    );
    project.prepend(this.icon('folder-open'));
    project.append(this.element('kbd', '', '@file'));
    this.panel.append(files, project, protocols);
    this.open();
    files.focus();
  }

  onInput() {
    const { value, selectionStart: end, selectionEnd } = this.input;
    const match = value.slice(0, end).match(/(?:^|[^\w.@-])@((?:protocols?|files?) +[^@\n]*|[^@\s]*)$/iu);
    if (!match || end !== selectionEnd || this.chat.conversationState?.isProcessing) return this.close();
    const prefix = match[1].match(/^(protocol|file)s?(?: +|$)/i);
    const query = match[1].slice(prefix?.[0].length || 0);
    const mode = prefix?.[1].toLowerCase() || 'all';
    const mention = { value, start: end - match[1].length - 1, end, query };
    if (this.mention?.start === mention.start && this.mode === mode) {
      this.mention = mention;
      this.filter();
      return;
    }
    this.showPicker(mention, mode);
  }

  projects() {
    return this.chat.configManager?.config?.chat?.workspaceProjects || [];
  }

  syncProjects(force = false) {
    const ids = this.projects().map(p => p?.id).filter(Boolean);
    const key = JSON.stringify(ids);
    if (!force && key === this.projectKey) return this.projectLoad;
    if (key !== this.projectKey) {
      this.projectRefs = [];
      this.projectKey = key;
      if (this.results) this.filter();
    }
    const load = window.ipcRenderer
      .invoke('workspace-chat:project-protocols', ids)
      .catch(error => {
        console.warn('[Workspace AI] Could not refresh project protocols:', error.message);
        return [];
      })
      .then(refs => {
        if (this.projectLoad !== load) return this.projectLoad;
        this.projectRefs = Array.isArray(refs) ? refs : [];
        if (this.results) this.filter();
        return this.projectRefs;
      });
    this.projectLoad = load;
    return load;
  }

  projectProtocolIds() {
    if (!this.projectRefs?.length) return new Set();
    return window.ProtocolSchema.matchingProjectProtocolIds(this.registry.snapshot, this.projectRefs);
  }

  async forTurn() {
    if (this.chat.isBenchmarkMode?.() || !this.projects().length) return [];
    const load = this.syncProjects();
    const key = this.projectKey;
    await Promise.all([this.registry.ensureSnapshot(), load]);
    if (key !== this.projectKey) return [];
    return [...this.projectProtocolIds()].map(id => {
      const { version, source } = this.lookup(id);
      return { id, version, source };
    });
  }

  async loadFiles() {
    const results = this.results;
    const projects = this.projects();
    if (!projects.length) {
      this.fileStatus = this.mode === 'file' ? 'Link a project to reference its files.' : '';
      return;
    }
    this.loadingFiles = true;
    this.fileStatus = 'Loading project files…';
    const lists = await Promise.allSettled(
      projects.map(async project => {
        const response = await window.ipcRenderer.invoke('workspace-chat:project-files', project.id);
        if (!response?.success) throw new Error('Project unavailable');
        return response.files.map(file => ({ ...file, projectId: project.id, projectName: project.name }));
      })
    );
    if (this.results !== results) return;
    this.loadingFiles = false;
    this.files = lists.flatMap(list => (list.status === 'fulfilled' ? list.value : []));
    this.fileStatus = lists.some(list => list.status === 'rejected') ? 'Could not list project files.' : '';
    this.filter();
  }

  showPicker(mention = null, mode = 'protocol') {
    this.close();
    this.mode = mode;
    this.loadingFiles = false;
    this.files = [];
    this.fileStatus = '';
    this.mention = mention;
    const title = this.copy(
      mode === 'file' ? 'Reference project file' : mode === 'all' ? 'Project files and protocols' : 'Reference protocol'
    );
    this.results = this.element('div', 'protocol-options');
    this.results.id = 'protocolOptions';
    this.results.setAttribute('role', 'listbox');
    this.results.setAttribute('aria-label', title);
    if (mention) {
      this.panel.append(this.element('strong', 'protocol-picker-heading', title));
    } else {
      this.search = this.element('input', 'protocol-search');
      this.search.type = 'search';
      this.search.placeholder = this.copy(mode === 'file' ? 'Search project files…' : 'Search protocols…');
      this.search.setAttribute('aria-label', this.search.placeholder);
      this.search.addEventListener('input', () => this.filter());
      this.panel.append(this.search);
    }
    this.panel.append(this.results);
    this.open();
    (this.search || this.input).setAttribute('aria-controls', this.results.id);
    this.search?.focus();
    if (mode !== 'protocol') this.loadFiles();
    this.filter();
  }

  filter() {
    const words = (this.mention?.query ?? this.search.value).trim().toLowerCase().split(/\s+/);
    const favorites = new Set(this.registry.getFavoriteIds());
    const project = this.projectProtocolIds();
    const lab = new Set(Object.values(this.registry.getActiveProtocolSelection?.().protocols || {}));
    const rank = id => (project.has(id) ? 2 : lab.has(id) ? 1 : 0);
    const protocols = this.mode === 'file' || this.loadingFiles ? [] : this.registry.snapshot?.protocols || [];
    const items = protocols
      .filter(p => {
        const text = [
          p.name,
          p.shortName,
          p.id,
          p.vendor,
          p.category,
          p.catalogNumber,
          ...(p.tags || []),
          ...(p.keywords || []),
        ]
          .join(' ')
          .toLowerCase();
        return !this.draft.has(p.id) && words.every(word => text.includes(word));
      })
      .sort((a, b) => rank(b.id) - rank(a.id) || Number(favorites.has(b.id)) - Number(favorites.has(a.id)));
    this.results.replaceChildren();
    const attached = new Set(this.chat.pendingAttachments?.map(item => item.projectFile?.key));
    const files = this.files.filter(file => {
      const text = [file.name, file.folder, file.projectName].join(' ').toLowerCase();
      return !attached.has(file.key) && words.every(word => text.includes(word));
    });
    for (const file of files.slice(0, 50)) {
      const row = this.button('protocol-option', '', () => {
        if (!this.projects().some(project => project.id === file.projectId)) return this.close();
        if (this.chat.handleComposerFiles([{ name: file.name, projectFile: file }])) this.finishSelection(this.mention);
      });
      row.id = 'fileChoice-' + file.key;
      row.tabIndex = -1;
      row.setAttribute('role', 'option');
      const label = this.element('span', 'protocol-label');
      const location = [file.projectName, file.folder].filter(Boolean).join(' / ');
      label.append(this.element('span', '', file.name), this.element('small', '', location));
      row.title = location + ' / ' + file.name;
      row.append(this.icon('file'), label);
      this.results.append(row);
    }
    if (files.length > 50) {
      this.results.append(
        this.element('span', 'protocol-picker-heading', this.copy('Type more to narrow the file list.'))
      );
    }
    if (this.fileStatus) {
      this.results.append(this.element('span', 'protocol-picker-heading', this.copy(this.fileStatus)));
    }
    items.forEach((item, index) => {
      const row = this.button('protocol-option', '', () => this.add(item.id, this.mention));
      row.id = 'protocolChoice-' + index;
      row.tabIndex = -1;
      row.setAttribute('role', 'option');
      row.title = item.name + ' · ' + item.id;
      const badges = [];
      if (project.has(item.id)) badges.push(this.copy('Project linked'));
      if (lab.has(item.id)) badges.push(this.copy('Lab Default'));
      row.append(this.icon(favorites.has(item.id) ? 'star' : 'flask'), this.label(item, badges));
      this.results.append(row);
    });
    if (!items.length && !files.length && !this.fileStatus) {
      const empty =
        this.mode === 'file' || this.registry.snapshot?.success ? 'No matches found' : 'Protocol library unavailable';
      this.results.append(this.element('span', 'protocol-picker-heading', this.copy(empty)));
    }
    this.highlight(0);
  }

  highlight(index) {
    const rows = this.results.querySelectorAll('[role=option]');
    const field = this.search || this.input;
    field.removeAttribute('aria-activedescendant');
    if (!rows.length) return;
    this.index = (index + rows.length) % rows.length;
    rows.forEach((row, i) => row.setAttribute('aria-selected', String(i === this.index)));
    field.setAttribute('aria-activedescendant', rows[this.index].id);
    rows[this.index].scrollIntoView?.({ block: 'nearest' });
  }

  onKey(event) {
    if (this.panel.hidden || event.isComposing || event.keyCode === 229) return false;
    const { key } = event;
    if (key === 'Escape') {
      this.close();
      this.input.focus();
    } else if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (this.results) this.highlight(this.index + (key === 'ArrowDown' ? 1 : -1));
      else (key === 'ArrowDown' ? this.panel.lastChild : this.panel.firstChild).focus();
    } else if (this.results && key === 'Enter' && !event.shiftKey) {
      this.results.querySelector('[aria-selected=true]')?.click();
    } else {
      if (
        (key === 'Tab' && this.results) ||
        (this.mention && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key))
      ) {
        this.close();
      }
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    return true;
  }

  label(item, badges = []) {
    const label = this.element('span', 'protocol-label');
    const origin = this.copy(item.source === 'user' ? 'Custom' : 'Built-in');
    label.append(
      this.element('span', '', item.name),
      this.element('small', '', [...badges, origin, item.vendor, 'v' + item.version].filter(Boolean).join(' · '))
    );
    return label;
  }

  prepare() {
    const refs = [...this.draft.values()];
    if (refs.some(ref => !this.matchesVersion(ref))) {
      this.chat.showNotification(this.copy('Protocol changed or missing. Remove and reselect it.'), 'warning');
      return null;
    }
    return refs;
  }

  collect(sources, results) {
    for (const { success, tool, result } of results) {
      if (!success || result?.success === false) continue;
      const items = tool === 'get_protocol' ? [result?.protocol] : tool === 'list_protocols' ? result?.protocols : [];
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        const entry = this.lookup(item?.id);
        if (entry && !sources.has(entry.id)) sources.set(entry.id, this.reference(entry));
      }
    }
  }

  renderCards(container, refs, sender) {
    if (!Array.isArray(refs) || !refs.length) return;
    const group = this.element('details', 'message-attachments protocol-cards');
    group.open = refs.length <= 3;
    const heading = sender === 'user' ? 'Protocol references' : 'Protocol sources';
    group.append(this.element('summary', '', this.copy(heading) + ' · ' + refs.length));
    for (const ref of refs) {
      if (!window.ProtocolSchema.isSafeProtocolId(ref?.id) || typeof ref.name !== 'string') continue;
      const row = this.element('div', 'protocol-card');
      const open = this.button('protocol-open', '', async () => {
        if (!this.matchesVersion(ref)) {
          this.chat.showNotification(this.copy('Protocol version unavailable.'), 'warning');
          return;
        }
        try {
          const result = await window.electronAPI.openProtocolManager({ protocolId: ref.id, tab: 'overview' });
          if (!result?.success) throw new Error(result?.error || this.copy('Protocol library unavailable'));
        } catch (error) {
          this.chat.showNotification(error.message, 'warning');
        }
      });
      open.title = this.copy('Open in Protocol Manager') + ' · ' + ref.name;
      open.append(this.icon('flask'), this.label(ref), this.icon('external-link-alt'));
      const add = this.button('protocol-reuse', '+ ' + this.copy('Reference'), () => {
        if (this.matchesVersion(ref)) this.add(ref.id);
        else this.chat.showNotification(this.copy('Protocol version unavailable.'), 'warning');
      });
      row.append(open, add);
      group.append(row);
    }
    if (group.children.length > 1) container.append(group);
  }
}

if (typeof window !== 'undefined') window.WorkspaceProtocolReferences = WorkspaceProtocolReferences;
if (typeof module !== 'undefined') module.exports = WorkspaceProtocolReferences;
