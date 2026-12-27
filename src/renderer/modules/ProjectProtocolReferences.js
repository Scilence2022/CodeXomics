'use strict';

// A project keeps the catalog identity visible when the local library changes.
class ProjectProtocolReferences {
  constructor(manager) {
    this.manager = manager;
    this.strip = document.getElementById('projectProtocols');
    this.dialog = document.getElementById('projectProtocolDialog');
    this.search = document.getElementById('projectProtocolSearch');
    this.options = document.getElementById('projectProtocolOptions');
    this.error = document.getElementById('projectProtocolError');
    this.count = document.getElementById('projectProtocolCount');
    this.apply = document.getElementById('applyProjectProtocols');
    document.getElementById('insertProjectProtocol').addEventListener('click', () => this.open());
    this.search.addEventListener('input', () => this.filter());
    this.apply.addEventListener('click', () => this.save());
    window.addEventListener('app-language-changed', () => this.render(manager.currentProject));
  }

  copy(text) {
    return window.i18nManager?.copy(text) ?? text;
  }

  references(records) {
    const refs = new Map();
    for (const record of Array.isArray(records) ? records : []) {
      if (!window.ProtocolSchema.isSafeProtocolId(record?.id) || typeof record.name !== 'string' || !record.name) {
        continue;
      }
      const ref = {};
      for (const field of window.ProjectXMLHandler.protocolFields) {
        if (typeof record[field] === 'string') ref[field] = record[field];
      }
      refs.set(ref.id, ref);
    }
    return refs;
  }

  matches(a, b) {
    return b && window.ProjectXMLHandler.protocolFields.every(key => a[key] === b[key]);
  }

  describe(ref) {
    const source = this.copy(ref.source === 'user' ? 'Custom' : 'Built-in');
    return [ref.version && 'v' + ref.version, source, ref.vendor, ref.catalogNumber].filter(Boolean).join(' · ');
  }

  render(project) {
    const refs = this.references(project?.protocolReferences);
    this.strip.replaceChildren();
    this.strip.hidden = !refs.size;
    for (const ref of refs.values()) {
      const button = document.createElement('button');
      button.className = 'btn btn-sm';
      button.title = [this.copy('Open in Protocol Manager'), ref.name, this.describe(ref)].join(' · ');
      const label = document.createElement('span');
      label.textContent = ref.name;
      const icon = document.createElement('i');
      icon.className = 'fa-solid fa-flask';
      icon.setAttribute('aria-hidden', 'true');
      button.append(icon, label, ref.version ? 'v' + ref.version : '');
      button.addEventListener('click', () => this.openReference(project, ref));
      this.strip.append(button);
    }
  }

  async catalog() {
    const snapshot = await window.electronAPI.getProtocolRegistrySnapshot();
    if (!snapshot?.success) throw new Error(this.copy('Protocol library unavailable'));
    return this.references(snapshot.protocols);
  }

  async openReference(project, ref) {
    try {
      const catalog = await this.catalog();
      if (project !== this.manager.currentProject) return;
      if (!this.matches(ref, catalog.get(ref.id))) {
        this.manager.showNotification(this.copy('Protocol version unavailable.'), 'warning');
        return;
      }
      const result = await window.electronAPI.openProtocolManager({ protocolId: ref.id, tab: 'overview' });
      if (!result?.success) throw new Error(result?.error || this.copy('Protocol library unavailable'));
    } catch (error) {
      this.manager.showNotification(error.message, 'error');
    }
  }

  close() {
    this.session = null;
    this.options.inert = false;
    if (this.dialog.open) this.dialog.close();
  }

  async open() {
    const project = this.manager.currentProject;
    if (!project || this.dialog.open) return;
    const saved = this.references(project.protocolReferences);
    const session = { project, saved, selected: new Map(saved), rows: [] };
    this.session = session;
    this.search.value = '';
    this.apply.disabled = true;
    this.options.inert = false;
    this.count.textContent = '';
    this.error.hidden = true;
    this.options.textContent = this.copy('Loading…');
    this.dialog.showModal();
    try {
      const catalog = await this.catalog();
      if (this.session !== session || !this.dialog.open) return;
      this.options.replaceChildren();
      for (const ref of saved.values()) {
        const available = this.matches(ref, catalog.get(ref.id));
        this.addRow(session, ref, true, !available);
        if (available) catalog.delete(ref.id);
      }
      for (const ref of catalog.values()) this.addRow(session, ref, false, false);
      this.empty = document.createElement('p');
      this.empty.textContent = this.copy('No matches found');
      this.options.append(this.empty);
      this.filter();
      this.updateCount();
    } catch (error) {
      if (this.session === session) this.options.textContent = error.message;
    }
  }

  addRow(session, ref, checked, unavailable) {
    const row = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = checked;
    const name = document.createElement('span');
    name.textContent = ref.name;
    const details = document.createElement('small');
    details.textContent = this.describe(ref);
    if (unavailable) {
      details.append(' · ' + this.copy('Protocol version unavailable.'));
      details.className = 'unavailable';
    }
    name.append(details);
    row.append(checkbox, name);
    this.options.append(row);
    const text = [ref.name, ref.id, details.textContent].join(' ').toLowerCase();
    session.rows.push({ row, checkbox, ref, text });
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        // An older saved version and its replacement share a single project slot.
        for (const other of session.rows) {
          if (other.ref.id === ref.id && other.checkbox !== checkbox) other.checkbox.checked = false;
        }
        session.selected.set(ref.id, ref);
      } else {
        session.selected.delete(ref.id);
      }
      this.updateCount();
    });
  }

  filter() {
    const words = this.search.value.trim().toLowerCase().split(/\s+/);
    let visible = 0;
    for (const { row, text } of this.session.rows) {
      row.hidden = !words.every(word => text.includes(word));
      if (!row.hidden) visible++;
    }
    if (this.empty) this.empty.hidden = visible > 0;
  }

  updateCount() {
    const { selected, saved } = this.session;
    this.count.textContent = this.copy('Selected protocols') + ' · ' + selected.size;
    this.apply.disabled =
      selected.size === saved.size && [...selected.values()].every(ref => saved.get(ref.id) === ref);
  }

  async save() {
    const session = this.session;
    if (!session || session.project !== this.manager.currentProject || this.apply.disabled) return;
    const { project, selected, saved } = session;
    this.apply.disabled = true;
    this.error.hidden = true;
    this.options.inert = true;
    try {
      const added = [...selected.values()].filter(ref => saved.get(ref.id) !== ref);
      if (added.length) {
        const catalog = await this.catalog();
        if (this.session !== session || !this.dialog.open || project !== this.manager.currentProject) return;
        if (added.some(ref => !this.matches(ref, catalog.get(ref.id)))) {
          throw new Error(this.copy('Protocol library changed. Reopen the picker to refresh.'));
        }
      }
      project.protocolReferences = [...selected.values()];
      this.close();
      await this.manager.persistProjectEdit(this.copy('Project protocols saved'), project);
    } catch (error) {
      if (this.session === session && this.dialog.open) {
        this.error.textContent = error.message;
        this.error.hidden = false;
      } else if (this.manager.currentProject === project) {
        this.manager.showNotification(error.message, 'error');
      }
    } finally {
      if (this.session === session) {
        this.options.inert = false;
        this.updateCount();
      }
    }
  }
}

if (typeof module !== 'undefined') module.exports = ProjectProtocolReferences;
