// Persistent defaults are separate from the selection and content owned by each view.
class SidebarPreferences {
  static panels = ['display', 'inspect', 'explore', 'addFeature', 'info'];
  static sections = ['searchResultsSection', 'proteinStructuresSection', 'operonsSection', 'bookmarksSection'];

  static normalize(raw = {}) {
    const known = (items, keys) => Array.isArray(items) ? items.filter(id => keys.includes(id)) : [];
    const order = [...new Set([...known(raw?.order, this.panels), ...this.panels])];
    const hidden = known(raw?.hidden, this.panels);
    if (order.every(id => hidden.includes(id))) hidden.splice(0);
    const visible = order.filter(id => !hidden.includes(id));
    return {
      order, hidden, sections: known(raw?.sections, this.sections),
      side: raw?.side === 'right' ? 'right' : 'left',
      width: Number.isInteger(raw?.width) ? Math.min(1200, Math.max(200, raw.width)) : 300,
      startup: raw?.startup === true,
      remember: raw?.remember !== false,
      lastPanel: raw?.lastPanel !== false,
      follow: raw?.follow !== false,
      autoOpen: raw?.autoOpen !== false,
      active: visible.includes(raw?.active) ? raw.active : visible[0],
    };
  }

  static read(config) {
    const saved = config.get('ui.sidebarPanels');
    if (saved) return this.normalize(saved);
    return this.normalize({
      side: localStorage.getItem('sidebarSide'),
      width: parseInt(localStorage.getItem('sidebarWidth'), 10),
      follow: localStorage.getItem('sidebarFollowLocked') !== 'true',
      startup: config.get('ui.sidebarVisible', false),
    });
  }

  static async save(config, prefs) {
    await config.set('ui.sidebarPanels', this.normalize(prefs));
    const result = await config.saveConfig();
    if (result?.success === false) throw new Error('Could not save sidebar preferences');
  }

  static render(root, center) {
    const config = window.genomeBrowser.configManager;
    const prefs = this.read(config);
    const expanded = root.querySelector('details')?.open || false;
    const t = key => center.t('sidebar.' + key, key);
    root.replaceChildren();
    function element(parent, tag, text, attrs = {}) {
      const node = document.createElement(tag);
      if (text) node.textContent = text;
      Object.assign(node, attrs);
      parent.append(node);
      return node;
    }
    function section(key) {
      const group = element(root, 'div', '', { className: 'settings-section sidebar-preferences' });
      element(group, 'h4', t(key));
      return group;
    }
    function update(changes, redraw = false) {
      const next = SidebarPreferences.normalize({ ...prefs, ...changes });
      Object.assign(prefs, next);
      if ('active' in changes || !next.lastPanel) localStorage.removeItem('sidebarActiveView');
      if ('startup' in changes || !next.remember) config.set('ui.sidebarVisibilityConfigured', false);
      center.sidebarSave = SidebarPreferences.save(config, next).then(() => {
        if (redraw) SidebarPreferences.render(root, center);
      }).catch(error => {
        console.error(error);
        element(root, 'p', t('error'), { role: 'alert' });
      });
    }
    function field(group, key, choices) {
      const row = element(group, 'label', t(key));
      const input = element(row, choices ? 'select' : 'input', '', { id: 'sidebarPref-' + key });
      if (choices) {
        for (const value of choices) element(input, 'option', t(value), { value });
        input.value = prefs[key];
      } else if (key === 'width') {
        Object.assign(input, { type: 'number', min: 200, max: 1200, required: true, value: prefs.width });
      } else {
        Object.assign(input, { type: 'checkbox', checked: prefs[key] });
      }
      input.onchange = () => {
        if (!input.reportValidity()) return;
        const value = choices ? input.value : key === 'width' ? input.valueAsNumber : input.checked;
        update({ [key]: value });
      };
    }
    const layout = section('layout');
    field(layout, 'side', ['left', 'right']);
    field(layout, 'width');
    field(layout, 'startup');
    field(layout, 'remember');
    field(layout, 'active', prefs.order.filter(id => !prefs.hidden.includes(id)));
    field(layout, 'lastPanel');
    element(layout, 'p', t('hint'), { className: 'help-text' });
    const panels = section('panels');
    let dragged;
    const move = (id, index) => {
      if (!prefs.order.includes(id)) return;
      const order = prefs.order.filter(key => key !== id);
      order.splice(index, 0, id);
      update({ order }, true);
    };
    function visibility(parent, key, id) {
      const label = element(parent, 'label', t(id));
      const input = element(label, 'input', '', { type: 'checkbox', checked: !prefs[key].includes(id) });
      input.disabled = key === 'hidden' && input.checked && prefs.order.filter(x => !prefs.hidden.includes(x)).length === 1;
      input.onchange = () => update({ [key]: input.checked ? prefs[key].filter(x => x !== id) : [...prefs[key], id] }, true);
    }
    prefs.order.forEach((id, index) => {
      const row = element(panels, 'div', '', { className: 'sidebar-pref-row', draggable: true });
      row.dataset.panel = id;
      row.ondragstart = event => {
        dragged = id;
        event.dataTransfer.setData('text/plain', id);
      };
      row.ondragend = () => {dragged = null;};
      row.ondragover = event => event.preventDefault();
      row.ondrop = event => {event.preventDefault(); move(dragged, index);};
      element(row, 'i', '', { className: 'fas fa-grip-vertical' });
      visibility(row, 'hidden', id);
      for (const delta of [-1, 1]) {
        const label = t(delta < 0 ? 'up' : 'down') + ' · ' + t(id);
        element(row, 'button', delta < 0 ? '↑' : '↓', {
          type: 'button', title: label, ariaLabel: label, disabled: !prefs.order[index + delta],
          onclick: () => move(id, index + delta),
        });
      }
      if (id === 'explore' && !prefs.hidden.includes(id)) {
        const details = element(panels, 'details', '', { open: expanded });
        element(details, 'summary', t('sections'));
        this.sections.forEach(key => visibility(details, 'sections', key));
      }
    });
    const behavior = section('behavior');
    field(behavior, 'follow');
    field(behavior, 'autoOpen');
    element(root, 'button', t('reset'), {
      type: 'button', className: 'btn btn-secondary', onclick: () => {
        for (const key of ['sidebarSide', 'sidebarWidth', 'sidebarActiveView', 'sidebarFollowLocked']) localStorage.removeItem(key);
        update(this.normalize(), true);
      },
    });
  }
}
if (typeof window !== 'undefined') window.SidebarPreferences = SidebarPreferences;
if (typeof module !== 'undefined') module.exports = SidebarPreferences;
