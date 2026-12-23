// Move the actual sections so keyboard order follows the layout and menus keep their listeners.
class GenomeToolbar {
  static controls = {
    sidebar: 'Sidebar toggle',
    chromosome: 'Chromosome selector',
    navigation: 'Page navigation',
    zoom: 'Zoom and reset',
    labels: 'Icon and label toggle',
    editing: 'Sequence Editing',
    tracks: 'Tracks',
    filters: 'Filter Features',
    add: 'Add Features',
    primers: 'Primers',
    bookmarks: 'Bookmarks',
    highlights: 'Highlights',
    plasmid: 'Plasmid View',
    cli: 'Command line',
    chat: 'ChatBox',
    search: 'Advanced Search',
    trackSettings: 'Track Settings',
  };

  static presets = {
    browse: [
      'sidebar',
      'chromosome',
      'navigation',
      'zoom',
      'tracks',
      'filters',
      'search',
      'bookmarks',
      'highlights',
      'plasmid',
    ],
    edit: [
      'sidebar',
      'chromosome',
      'navigation',
      'zoom',
      'editing',
      'add',
      'primers',
      'tracks',
      'trackSettings',
      'chat',
    ],
  };

  constructor(manager) {
    this.manager = manager;
    this.bar = document.getElementById('genomeToolbar');
    this.list = document.getElementById('toolbarControls');
    this.spacing = document.getElementById('toolbarSpacing');
    document.getElementById('customizeGenomeToolbar').onclick = () => window.settingsCenter.open('general.toolbar');
    document.getElementById('toolbarTracks').onclick = () => window.settingsCenter.open('view.tracks');
    document.getElementById('toolbarSearch').onclick = () => document.getElementById('advancedSearchBtn').click();
    this.spacing.onchange = () => this.save({ spacing: this.spacing.value });
    document.querySelectorAll('#toolbar-tab [data-layout]').forEach(button => {
      button.onclick = () => this.applyPreset(button.dataset.layout);
    });
  }

  applyPreset(preset) {
    if (preset === 'reset') {
      this.manager.setGenomeToolbarIconsOnly(false);
      this.save({}, true);
      return true;
    }
    if (preset === 'all') {
      this.save({ hidden: [] });
      return true;
    }
    const visible = GenomeToolbar.presets[preset];
    if (!visible) return false;
    this.save({ hidden: this.layout.order.filter(key => !visible.includes(key)) });
    return true;
  }

  // Imported settings may predate a control or include obsolete or duplicated names.
  get layout() {
    const raw = this.manager.settings.genomeToolbarLayout || {};
    const keys = Object.keys(GenomeToolbar.controls);
    const known = items => items.filter(key => keys.includes(key));
    const order = [...new Set([...known(Array.isArray(raw.order) ? raw.order : []), ...keys])];
    const hidden = known(Array.isArray(raw.hidden) ? raw.hidden : ['search', 'trackSettings']);
    const spacing = ['compact', 'roomy'].includes(raw.spacing) ? raw.spacing : 'normal';
    return { order, hidden, spacing };
  }

  save(changes, reset = false) {
    this.manager.updateSetting('genomeToolbarLayout', reset ? {} : { ...this.layout, ...changes });
    this.apply();
  }

  apply() {
    const { order, hidden, spacing } = this.layout;
    this.bar.dataset.spacing = spacing;
    const sections = new Map([...this.bar.children].map(section => [section.dataset.control, section]));
    let anchor = this.bar.querySelector('.toolbar-customize');
    for (const key of order.reverse()) {
      const section = sections.get(key);
      if (!section) continue;
      section.hidden = hidden.includes(key);
      if (section.nextElementSibling !== anchor) this.bar.insertBefore(section, anchor);
      anchor = section;
    }
    this.render();
  }

  render() {
    const { order, hidden, spacing } = this.layout;
    this.spacing.value = spacing;
    const t = (key, defaultValue, name) =>
      window.i18nManager?.t('settings:toolbar.' + key, { defaultValue, name }) || defaultValue;
    for (const button of document.querySelectorAll('#toolbar-tab [data-layout]:not([data-layout="reset"])')) {
      const preset = GenomeToolbar.presets[button.dataset.layout] || order;
      const active = order.every(key => preset.includes(key) === !hidden.includes(key));
      button.setAttribute('aria-pressed', String(active));
    }
    this.list.replaceChildren();
    order.forEach((key, index) => {
      const name = t(key, GenomeToolbar.controls[key]);
      const row = document.createElement('div');
      row.className = 'toolbar-control-row';
      row.dataset.key = key;
      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = !hidden.includes(key);
      checkbox.onchange = () => {
        this.save({ hidden: checkbox.checked ? hidden.filter(item => item !== key) : [...hidden, key] });
        this.list.querySelector('[data-key="' + key + '"] input').focus();
      };
      // Mirror the actual control, including inline SVGs, even for hidden sections.
      const source = this.bar.querySelector(`[data-control="${key}"] > button > :is(i, svg)`);
      const icon = source?.cloneNode(true) || document.createElement('i');
      if (!source) {
        const fallback = { sidebar: 'columns', chromosome: 'dna', chat: 'robot' };
        icon.className = 'fas fa-' + (fallback[key] || 'circle');
      }
      icon.setAttribute('aria-hidden', 'true');
      label.append(checkbox, icon, name);
      row.append(label);
      for (const direction of ['up', 'down']) {
        const target = index + (direction === 'up' ? -1 : 1);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-sm';
        button.dataset.move = direction;
        button.disabled = !order[target];
        button.title = t(direction, 'Move ' + name + ' ' + direction, name);
        button.setAttribute('aria-label', button.title);
        button.innerHTML = '<i aria-hidden="true" class="fas fa-arrow-' + direction + '"></i>';
        button.onclick = () => {
          [order[index], order[target]] = [order[target], order[index]];
          this.save({ order });
          const moved = this.list.querySelector('[data-key="' + key + '"]');
          (
            moved.querySelector('[data-move="' + direction + '"]:enabled') || moved.querySelector('button:enabled')
          ).focus();
        };
        row.append(button);
      }
      this.list.append(row);
    });
  }
}

window.GenomeToolbar = GenomeToolbar;
