/* global CircosData */

window.MultiTrackGeneManager = class MultiTrackGeneManager {
  constructor(plotter) {
    this.plotter = plotter;
    this.geneTracks = {
      protein_coding: { name: 'Protein coding', enabled: true },
      non_coding: { name: 'Non-coding RNA', enabled: true },
      tRNA: { name: 'tRNA', enabled: true },
      rRNA: { name: 'rRNA', enabled: true },
      regulatory: { name: 'Regulatory', enabled: true },
      pseudogene: { name: 'Pseudogene', enabled: true },
      other: { name: 'Other features', enabled: false },
    };
    this.defaultOrder = ['gc_content', 'gc_skew', ...Object.keys(this.geneTracks), 'wig'];
    this.cdsDensityTracks = 3;
    this.setTheme(plotter.getCurrentTheme());
    this.addTrackControls();
  }

  setTheme(theme) {
    for (const [type, config] of Object.entries(this.geneTracks)) {
      config.color =
        theme.genes[type] ||
        (type === 'tRNA' ? theme.tracks.gc_skew : type === 'rRNA' ? theme.tracks.wig_data : theme.genes.default);
      const picker = document.getElementById(`trackColorPicker-${type}`);
      if (picker) picker.value = config.color;
    }
  }

  addTrackControls() {
    const container = document.getElementById('controls');
    for (const [type, config] of Object.entries(this.geneTracks)) {
      const row = document.createElement('div');
      row.className = 'checkbox-group gene-track-control';
      row.dataset.track = type;
      const enabled = document.createElement('input');
      enabled.type = 'checkbox';
      enabled.id = `track-${type}`;
      enabled.checked = config.enabled;
      enabled.addEventListener('change', () => {
        config.enabled = enabled.checked;
        this.plotter.redrawPlot();
      });
      const label = document.createElement('label');
      label.id = `track-label-${type}`;
      label.htmlFor = enabled.id;
      label.textContent = config.name;
      label.setAttribute('data-i18n-copy', '');
      const count = document.createElement('span');
      count.id = `count-${type}`;
      count.className = 'gene-count';
      const color = document.createElement('input');
      color.type = 'color';
      color.id = `trackColorPicker-${type}`;
      color.value = config.color;
      color.setAttribute('aria-labelledby', `${label.id} track-color-label`);
      color.addEventListener('input', () => {
        config.color = color.value;
        this.plotter.redrawPlot();
      });
      row.append(enabled, label, count, color);
      container.append(row);
    }
    this.rows = new Map();
    for (const row of container.children) {
      const key = row.dataset.track;
      this.rows.set(key, row);
      const label = row.querySelector('label');
      label.id ||= `track-label-${key}`;
      for (const delta of [-1, 1]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.title = delta < 0 ? 'Move up' : 'Move down';
        button.setAttribute('data-i18n-copy-attrs', 'title');
        button.id = `track-${key}-${delta < 0 ? 'up' : 'down'}`;
        button.setAttribute('aria-labelledby', `${button.id} ${label.id}`);
        button.innerHTML = delta < 0 ? '<i class="fas fa-chevron-up"></i>' : '<i class="fas fa-chevron-down"></i>';
        button.addEventListener('click', () => {
          const order = [...this.trackOrder];
          const index = order.indexOf(key);
          order.splice(index, 1);
          order.splice(index + delta, 0, key);
          this.setTrackOrder(order);
          (button.disabled ? row.querySelector('button:enabled') : button).focus();
          this.plotter.redrawPlot();
        });
        row.append(button);
      }
    }
    this.setTrackOrder();
    const density = document.getElementById('cds-density-tracks');
    density.addEventListener('change', () => {
      this.cdsDensityTracks = Math.max(1, Math.min(5, Math.round(density.valueAsNumber || 3)));
      density.value = this.cdsDensityTracks;
      this.plotter.redrawPlot();
    });
  }

  isValidOrder(order) {
    return (
      Array.isArray(order) &&
      order.length === this.defaultOrder.length &&
      this.defaultOrder.every(key => order.includes(key))
    );
  }

  setTrackOrder(order) {
    this.trackOrder = [...(this.isValidOrder(order) ? order : this.defaultOrder)];
    const container = document.getElementById('controls');
    this.trackOrder.forEach((key, index) => {
      const row = this.rows.get(key);
      const [up, down] = row.querySelectorAll('button');
      up.disabled = index === 0;
      down.disabled = index === this.trackOrder.length - 1;
      container.append(row);
    });
  }

  groupGenesByType(genes) {
    if (this.genes === genes) return this.groups;
    const groups = new Map();
    for (const gene of genes) {
      if (gene.type.toLowerCase() === 'source') continue;
      const type = Object.hasOwn(this.geneTracks, gene.track) ? gene.track : CircosData.featureTrack(gene.type);
      if (!groups.has(type)) groups.set(type, []);
      groups.get(type).push(gene);
    }
    for (const group of groups.values()) {
      group.sort((a, b) => a.chromosome.localeCompare(b.chromosome) || a.start - b.start || a.end - b.end);
    }
    for (const type of Object.keys(this.geneTracks)) {
      document.getElementById(`count-${type}`).textContent = (groups.get(type)?.length || 0).toLocaleString();
    }
    this.genes = genes;
    this.groups = groups;
    return groups;
  }
};
