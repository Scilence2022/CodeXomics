/**
 * Circular overview for the active record. The linear genome browser remains
 * the owner of navigation, sequence selection, and the sequence edit queue.
 */
class PlasmidView {
  constructor(browser, root = document) {
    this.browser = browser;
    this.root = root;
    this.features = [];
    this.selectedFeature = null;
    this.saving = false;

    const elements = [
      'plasmidViewControl',
      'plasmidViewToggle',
      'plasmidView',
      'plasmidViewRecord',
      'plasmidViewActions',
      'plasmidViewBody',
      'plasmidTopologyControl',
      'plasmidCircular',
      'plasmidSaveGenBank',
      'plasmidMap',
      'plasmidMapLength',
      'plasmidViewportArc',
      'plasmidMapFeatures',
      'plasmidFeature',
      'plasmidFeatureLocation',
      'plasmidFeatureSegments',
      'plasmidAnnotationNote',
      'plasmidEditAnnotation',
    ];
    this.elements = Object.fromEntries(elements.map(id => [id, root.getElementById(id)]));
    const el = this.elements;
    el.plasmidViewToggle.addEventListener('click', () => {
      const next = el.plasmidView.hidden;
      const tab = browser.tabManager?.getCurrentTabState();
      if (tab) tab.plasmidViewOpen = next;
      else this.open = next;
      this.refresh();
    });
    el.plasmidCircular.addEventListener('change', () => this.setFastaTopology());
    el.plasmidFeature.addEventListener('change', () => {
      const feature = this.features[el.plasmidFeature.value];
      this.selectFeature(feature, feature?.segments[0]);
    });
    el.plasmidMap.addEventListener('click', event => {
      const target = event.target.closest('[data-feature]');
      if (!target) return;
      const feature = this.features[target.dataset.feature];
      this.selectFeature(feature, feature.segments[target.dataset.segment]);
    });
    el.plasmidEditAnnotation.addEventListener('click', () => {
      if (this.selectedFeature) browser.editGeneAnnotation(this.selectedFeature);
    });
    root
      .getElementById('plasmidAddFeature')
      .addEventListener('click', () => browser.showAddFeatureModal('misc_feature'));
    root.getElementById('plasmidEditQueue').addEventListener('click', () => browser.actionManager?.showActionList());
    el.plasmidSaveGenBank.addEventListener('click', () => this.saveGenBank());
  }

  static firstQualifier(value) {
    return Array.isArray(value) ? value[0] : value;
  }

  static featureLabel(feature) {
    const { qualifiers = {}, type } = feature;
    return (
      PlasmidView.firstQualifier(qualifiers.label) ||
      feature.name ||
      PlasmidView.firstQualifier(qualifiers.gene) ||
      PlasmidView.firstQualifier(qualifiers.locus_tag) ||
      PlasmidView.firstQualifier(qualifiers.product) ||
      type
    );
  }

  static locationSegments(feature, length, exporter) {
    const location = feature.genbankLocation || feature.location;
    let segments = feature.genbankLocalSegments || feature.segments;
    if (typeof location === 'string' && exporter) {
      segments = exporter.getLocalDisplaySegments(location, { includeStrand: true });
    }
    if (!segments) {
      const { start, end } = feature;
      segments =
        start > end
          ? [
              { start, end: length },
              { start: 1, end },
            ]
          : [{ start, end }];
    }
    return segments
      .map(({ start, end, strand = feature.strand }) => ({ start: Number(start), end: Number(end), strand }))
      .filter(
        ({ start, end }) =>
          Number.isInteger(start) && Number.isInteger(end) && start >= 1 && end >= start && end <= length
      );
  }

  // Start is zero-based, span is in bases, and position 1 sits at twelve o'clock.
  static arcPath(start, span, length, radius) {
    if (span <= 0 || length <= 0) return '';
    const angle = (start / length) * Math.PI * 2 - Math.PI / 2;
    const sweep = (Math.min(span, length) / length) * Math.PI * 2;
    const point = theta => `${150 + radius * Math.cos(theta)},${150 + radius * Math.sin(theta)}`;
    const startPoint = point(angle);
    const arc = (large, endpoint) => `A ${radius},${radius} 0 ${large} 1 ${endpoint}`;
    if (span >= length) return `M ${startPoint} ${arc(0, point(angle + Math.PI))} ${arc(0, startPoint)}`;
    return `M ${startPoint} ${arc(sweep > Math.PI ? 1 : 0, point(angle + sweep))}`;
  }

  refresh(force = false) {
    const browser = this.browser;
    const el = this.elements;
    const chromosome = browser.currentChromosome;
    const sequences = browser.currentSequence;
    const length = sequences?.[chromosome]?.length || 0;
    const tab = browser.tabManager?.getCurrentTabState();
    const isGenBank = browser.genbankRecords?.has(chromosome);
    const circular = browser.sourceFeatures?.[chromosome]?.topology === 'circular';
    const available = length > 0 && (circular || !isGenBank);
    const open = available && (tab?.plasmidViewOpen ?? this.open ?? false);

    el.plasmidViewControl.hidden = !available;
    el.plasmidView.hidden = !open;
    el.plasmidViewToggle.setAttribute('aria-pressed', String(open));
    if (!open) return;

    const contextChanged = this.chromosome !== chromosome || this.sequences !== sequences || this.tab !== tab;
    if (contextChanged) this.selectedFeature = null;
    this.chromosome = chromosome;
    this.sequences = sequences;
    this.tab = tab;

    el.plasmidViewRecord.textContent = `${chromosome} · ${length.toLocaleString()} bp`;
    el.plasmidTopologyControl.hidden = Boolean(isGenBank);
    el.plasmidCircular.checked = circular;
    el.plasmidViewBody.hidden = !circular;
    el.plasmidViewActions.hidden = !circular;
    if (!circular) return;

    const annotations = browser.currentAnnotations?.[chromosome];
    if (force || contextChanged || annotations !== this.annotations || annotations?.length !== this.annotationCount) {
      this.annotations = annotations;
      this.annotationCount = annotations?.length;
      this.renderFeatures(chromosome, length);
    }
    const { start, end } = browser.currentPosition;
    el.plasmidViewportArc.setAttribute('d', PlasmidView.arcPath(start, end - start, length, 87));
  }

  setFastaTopology() {
    const browser = this.browser;
    if (browser.currentSequence !== this.sequences || browser.currentChromosome !== this.chromosome) return;
    browser.sourceFeatures ||= {};
    browser.sourceFeatures[this.chromosome] ||= {};
    if (this.elements.plasmidCircular.checked) browser.sourceFeatures[this.chromosome].topology = 'circular';
    else delete browser.sourceFeatures[this.chromosome].topology;
    this.refresh(true);
  }

  renderFeatures(chromosome, length) {
    const el = this.elements;
    const Exporter = this.browser.exportManager.getGenBankExporter();
    const exporter = new Exporter(this.browser);
    this.features = [];
    el.plasmidMapLength.textContent = `${length.toLocaleString()} bp`;
    el.plasmidMapFeatures.replaceChildren();
    const options = this.root.createDocumentFragment();
    const paths = this.root.createDocumentFragment();
    const svgNamespace = 'http://www.w3.org/2000/svg';

    for (const feature of this.browser.exportManager.getExportableFeatures(chromosome)) {
      if (feature.type === 'source') continue;
      const segments = PlasmidView.locationSegments(feature, length, exporter);
      if (!segments.length) continue;
      const index = this.features.length;
      const label = `${PlasmidView.featureLabel(feature)} (${feature.type})`;
      this.features.push({ feature, segments, label });
      options.append(new Option(`${label} · ${segments[0].start.toLocaleString()}`, String(index)));

      segments.forEach(({ start, end, strand }, segmentIndex) => {
        const direction = [-1, '-'].includes(strand) ? 'reverse' : [1, '+'].includes(strand) ? 'forward' : 'unknown';
        const radius = { forward: 118, reverse: 98, unknown: 108 }[direction];
        const path = this.root.createElementNS(svgNamespace, 'path');
        path.setAttribute('class', `plasmid-feature plasmid-${direction}`);
        path.setAttribute('d', PlasmidView.arcPath(start - 1, end - start + 1, length, radius));
        path.dataset.feature = index;
        path.dataset.segment = segmentIndex;
        const title = this.root.createElementNS(svgNamespace, 'title');
        title.textContent = `${label} · ${start.toLocaleString()}–${end.toLocaleString()}`;
        path.append(title);
        paths.append(path);
      });
    }

    const empty = this.features.length ? 'Choose an annotation' : 'No mapped annotations';
    const placeholder = new Option(window.i18nManager?.copy(empty) ?? empty, '');
    placeholder.disabled = this.features.length > 0;
    el.plasmidFeature.disabled = this.features.length === 0;
    el.plasmidFeature.replaceChildren(placeholder, options);
    el.plasmidMapFeatures.append(paths);
    this.selectFeature(this.features.find(entry => entry.feature === this.selectedFeature));
  }

  showLinearFeature(feature) {
    if (this.elements.plasmidView.hidden || this.elements.plasmidViewBody.hidden) return;
    const source = feature._genbankSourceFeature || feature;
    const entry = this.features.find(item => item.feature === source);
    if (entry && this.selectedFeature !== source) this.selectFeature(entry);
  }

  selectFeature(entry, segment) {
    const el = this.elements;
    this.selectedFeature = entry?.feature || null;
    const selected = this.features.indexOf(entry);
    el.plasmidFeature.value = selected < 0 ? '' : String(selected);
    el.plasmidMapFeatures.querySelectorAll('.is-selected').forEach(path => path.classList.remove('is-selected'));
    if (selected >= 0) {
      el.plasmidMapFeatures
        .querySelectorAll(`[data-feature="${selected}"]`)
        .forEach(path => path.classList.add('is-selected'));
    }
    el.plasmidFeatureLocation.textContent = entry ? entry.feature.genbankLocation || entry.feature.location || '' : '';
    el.plasmidFeatureSegments.replaceChildren();
    el.plasmidEditAnnotation.hidden = !entry;
    const note = entry?.feature.qualifiers?.note ?? entry?.feature.note;
    el.plasmidAnnotationNote.textContent = Array.isArray(note) ? note.join('\n') : (note ?? '');
    if (!entry) return;

    for (const range of entry.segments) {
      const button = this.root.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-sm';
      button.textContent = `${range.start.toLocaleString()}–${range.end.toLocaleString()}`;
      button.addEventListener('click', () => this.navigateToSegment(range));
      el.plasmidFeatureSegments.append(button);
    }
    if (segment) this.navigateToSegment(segment);
  }

  navigateToSegment({ start, end }) {
    const browser = this.browser;
    const chromosome = this.chromosome;
    if (browser.currentChromosome !== chromosome || browser.currentSequence !== this.sequences) return;
    const result = browser.navigationManager.navigateToPosition(chromosome, start, end);
    if (!result.success) {
      browser.showNotification(result.error, 'error');
      return;
    }
    browser.clearSequenceSelection();
    browser.finalizeSequenceSelection(
      { chromosome, position: start, displayPosition: start - 1 },
      { chromosome, position: end, displayPosition: end - 1 }
    );
  }

  async saveGenBank() {
    if (this.saving) return;
    const browser = this.browser;
    const button = this.elements.plasmidSaveGenBank;
    const chromosome = this.chromosome;
    const source = browser.loadedGenomePath;
    this.saving = true;
    button.disabled = true;
    try {
      const { content } = browser.exportManager.buildGenBankExport({ chromosomes: [chromosome] });
      const defaultPath = `${chromosome.replace(/[^a-z0-9._-]+/gi, '_')}_edited.gbk`;
      const result = await window.electronAPI.showSaveDialog({
        defaultPath,
        filters: [{ name: 'GenBank', extensions: ['gbk', 'gb', 'genbank'] }],
      });
      if (result.error) throw new Error(result.error);
      if (result.canceled) return;
      const written = await window.electronAPI.writeFile(result.filePath, content, undefined, source);
      if (!written.success) throw new Error(written.error);
      const message = 'GenBank copy saved.';
      browser.showNotification(window.i18nManager?.copy(message) ?? message, 'success');
    } catch (error) {
      const message = window.i18nManager?.copy('Could not save GenBank: {{error}}', { error: error.message });
      browser.showNotification(message ?? `Could not save GenBank: ${error.message}`, 'error');
    } finally {
      this.saving = false;
      button.disabled = false;
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = PlasmidView;
}
