// Figure formatting is independent of the source annotations and their export.
class PlasmidFigure {
  static defaults = {
    Font: '10.5',
    Family: 'system',
    Center: 'stats',
    Scale: '2',
    Background: 'theme',
    Key: 'none',
    AutoZoom: false,
  };
  static presets = {
    explore: {},
    paper: {
      Font: '12',
      Scale: '4',
      Background: 'white',
      Key: 'bottom',
      Center: 'length',
      display: { showHints: false, showEnzymes: false, showPrimers: false },
    },
    slides: {
      Font: '14',
      Scale: '4',
      Background: 'transparent',
      Center: 'name',
      display: { showHints: false, showScale: false, showEnzymes: false, showPrimers: false },
    },
  };

  constructor(view) {
    this.view = view;
    this.config = view.browser.configManager;
    this.records = {};
    this.presets = [];
    this.fields = {};
    for (const node of view.root.querySelectorAll('#plasmidFigure [id]')) {
      this.fields[node.id.slice('plasmid'.length)] = node;
    }
    this.options = { ...PlasmidFigure.defaults };
    const f = this.fields;
    if (!f.Preset) return;
    this.builtInCount = f.Preset.options.length;
    this.load({});
    for (const key of Object.keys(this.options)) {
      f[key].onchange = () => {
        this.options[key] = key === 'AutoZoom' ? f[key].checked : f[key].value;
        f.Preset.value = '';
        this.update();
      };
    }
    f.Preset.onchange = () => {
      const preset = this.currentPreset();
      f.PresetName.value = preset?.name || '';
      if (!preset) return this.sync();
      this.setOptions(preset);
      view.applyDisplaySettings(preset.display, { save: true });
      this.update(false);
    };
    f.SavePreset.onclick = () => {
      const name = f.PresetName.value.trim();
      if (!name) return f.PresetName.focus();
      const preset = { name, ...this.options, display: { ...view.displaySettings } };
      const index = this.presets.findIndex(item => item.name === name);
      if (index < 0) this.presets.push(preset);
      else this.presets[index] = preset;
      this.listPresets();
      f.Preset.value = String(this.presets.indexOf(preset));
      this.update();
    };
    f.DeletePreset.onclick = () => {
      if (!this.presets[f.Preset.value]) return;
      this.presets.splice(Number(f.Preset.value), 1);
      f.PresetName.value = '';
      this.listPresets();
      this.update();
    };
    f.Title.oninput = () => {
      this.ensureRecord().title = f.Title.value;
      this.update();
    };
    for (const key of ['Ink', 'Dx', 'Dy']) {
      f[key].oninput = () => {
        const entry = this.selected();
        if (!entry) return;
        const styles = this.ensureRecord().styles;
        styles[entry.styleKey] = { ...this.style(entry), [key]: f[key].value };
        this.update();
      };
    }
    f.ClearStyle.onclick = () => {
      const entry = this.selected();
      if (entry && this.record?.styles) delete this.record.styles[entry.styleKey];
      this.update();
    };
    f.FigureSvg.onclick = () => view.exportSvg();
    f.FigurePng.onclick = () => view.exportPng();
  }

  currentPreset() {
    const value = this.fields.Preset.value;
    return this.presets[value] || PlasmidFigure.presets[value];
  }

  listPresets() {
    const select = this.fields.Preset;
    select.options.length = this.builtInCount;
    this.presets.forEach(({ name }, index) => select.add(new Option(name, String(index))));
    select.value = '';
  }

  load(saved) {
    if (!this.fields.Preset) return;
    this.records = saved?.records && typeof saved.records === 'object' ? saved.records : {};
    this.presets = Array.isArray(saved?.presets) ? saved.presets.filter(p => typeof p?.name === 'string') : [];
    this.listPresets();
    this.setOptions(saved?.options || {});
    this.sync();
  }

  setOptions(values) {
    for (const [key, fallback] of Object.entries(PlasmidFigure.defaults)) {
      const field = this.fields[key];
      if (key === 'AutoZoom') field.checked = this.options[key] = values[key] === true;
      else
        {field.value = this.options[key] = [...field.options].some(o => o.value === values[key])
          ? values[key]
          : fallback;}
    }
  }

  useRecord(name, sequence) {
    // Keep preferences small and distinguish records with identical names and lengths.
    let hash = 2166136261;
    for (let i = 0; i < sequence.length; i++) hash = Math.imul(hash ^ sequence.charCodeAt(i), 16777619);
    this.key = JSON.stringify([name, sequence.length, hash]);
    this.sync();
  }

  get record() {
    return this.records[this.key];
  }
  ensureRecord() {
    const record = (this.records[this.key] ??= {});
    record.styles ??= {};
    return record;
  }
  selected() {
    return this.view.getFeatureEntry(this.view.selectedFeature);
  }
  style(entry) {
    return this.record?.styles?.[entry.styleKey] || {};
  }
  get family() {
    return { serif: 'Georgia, serif', mono: 'monospace' }[this.options.Family] || '';
  }

  sync() {
    const f = this.fields;
    if (!f.Preset) return;
    f.Title.value = this.record?.title || '';
    f.DeletePreset.disabled = !this.presets[f.Preset.value];
    const entry = this.selected();
    f.SelectedStyle.disabled = !entry;
    if (!entry) return;
    const style = this.style(entry);
    f.Ink.value = this.view.getFeaturePaint(entry).fill;
    f.Dx.value = style.Dx || 0;
    f.Dy.value = style.Dy || 0;
  }

  update(redraw = true) {
    this.sync();
    if (redraw) {
      this.view.renderMapLayers();
      this.view.renderLegend();
    }
    this.config?.set('plasmidFigures', { options: { ...this.options }, records: this.records, presets: this.presets });
  }

  position(item, entry) {
    const style = this.style(entry);
    const right = item.textAnchor === 'start';
    const size = Number(this.options.Font);
    const margin = Math.min(240, item.text.length * size * 0.62 + 6);
    if (style.Dx || style.Dy) {
      item.textX = Math.max(
        right ? 6 : margin,
        Math.min(right ? 634 - margin : 634, item.textX + (Number(style.Dx) || 0))
      );
      item.y = Math.max(10, Math.min(450, item.y + (Number(style.Dy) || 0)));
      const sign = right ? 1 : -1;
      item.points = `${item.anchorX},${item.anchorY} ${item.textX - sign * 12},${item.y} ${item.textX - sign * 3},${item.y}`;
    }
  }

  exportOptions() {
    const { Background, Key } = this.options;
    const colors = new Map();
    if (Key !== 'none') {
      for (const entry of this.view.features) {
        if (this.view.hiddenFeatureTypes.has(entry.type)) continue;
        const color = this.view.getFeaturePaint(entry).fill;
        if (!colors.has(entry.type)) colors.set(entry.type, new Set());
        colors.get(entry.type).add(color);
      }
    }
    const legend = [...colors].map(([name, fills]) => ({ name, fills: [...fills] }));
    const pad = this.view._viewBoxPad || 0;
    const baseW = 640 + pad * 2;
    const baseH = 460 + pad * 2;
    const width = baseW + (legend.length && Key === 'right' ? 180 : 0);
    const height = Key === 'right' ? Math.max(baseH, legend.length * 22 + 24) : baseH + Math.ceil(legend.length / 3) * 22;
    return {
      width,
      height,
      legend,
      key: Key,
      transparent: Background === 'transparent',
      theme: Background === 'theme' ? this.view._resolveThemeColors() : {},
    };
  }
}
if (typeof module !== 'undefined') module.exports = PlasmidFigure;
