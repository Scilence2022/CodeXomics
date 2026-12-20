// Runs only inside the source-bound plot window. The form defines the allowed
// scalar ranges, and the current dataset defines the addressable tracks.
window.CircosSettings = class CircosSettings {
  constructor(plotter, controls, initialLoad) {
    this.plot = plotter;
    this.queue = initialLoad;
    this.defaultWindowSize = controls.gcWindowSlider[1];
    this.inputs = new Map(Object.entries(controls).map(([id, [key]]) => [key, document.getElementById(id)]));
    this.inputs.set('theme', document.getElementById('themeSelect'));
    this.inputs.set('chromosomeOrder', document.getElementById('chromosomeOrderSelect'));
    this.inputs.set('cdsDensityTracks', document.getElementById('cds-density-tracks'));
    this.inputs.set('exportResolution', document.getElementById('exportResolutionSelect'));
  }

  execute({ action, parameters, deadline = Infinity }) {
    // A read after a write must observe its calculated tracks, even when a newly
    // created plotter is still loading its initial genome.
    deadline = Math.min(deadline, Date.now() + 25000);
    const signal = AbortSignal.timeout(Math.max(1, deadline - Date.now()));
    const checkDeadline = () => {
      if (signal.aborted || Date.now() >= deadline) throw new Error('Circular genome plot settings timed out.');
    };
    const run = async () => {
      checkDeadline();
      if (action === 'get') {
        this.checkKeys(parameters, ['offset'], 'query');
        return this.snapshot(parameters.offset);
      }
      if (action !== 'set') throw new Error('Expected get or set.');
      this.validate(parameters);
      const loaded = await this.prepareTracks(parameters);
      checkDeadline();
      this.apply(parameters, loaded);
      return this.snapshot();
    };
    const result = this.queue.then(run);
    const timeout = new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('Circular genome plot settings timed out.')), { once: true });
    });
    this.queue = Promise.race([result, timeout]).catch(error => ({ success: false, error: error.message }));
    return this.queue;
  }

  snapshot(offset = 0) {
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('offset must be a non-negative integer.');
    const p = this.plot;
    const chromosomes = p.data?.chromosomes || [];
    const palette = p.getCurrentTheme().chromosomes;
    const settings = p.plotParameters();
    settings.geneTracks = Object.entries(settings.geneTracks).map(([track, { enabled, color }]) => ({
      track,
      enabled,
      color,
    }));
    settings.chromosomeOrder = p.chromosomeOrder;
    settings.zoom = p.zoomTransform.k;
    if (p.wigName) settings.wigName = p.wigName;
    const page = chromosomes.slice(offset, offset + 50);
    settings.chromosomeColors = page.map((chr, i) => ({
      chromosome: chr.name,
      color: chr.color || palette[(offset + i) % palette.length],
    }));
    return {
      success: true,
      state: 'open',
      source: p.source || null,
      title: p.data?.title || p.data?.metadata.title || null,
      chromosomeCount: chromosomes.length,
      offset,
      nextOffset: offset + page.length < chromosomes.length ? offset + page.length : null,
      settings,
      available: {
        gcContent: !this.inputs.get('showGCContent').disabled,
        gcSkew: !this.inputs.get('showGCSkew').disabled,
        gcWindowSize: !this.inputs.get('gcWindowSize').disabled,
        wig: !this.inputs.get('showWigData').disabled,
        wigNames: [...(p.wigNames || [])],
        genes: p.data?.genes.length || 0,
        links: p.data?.links.length || 0,
      },
      computedWindowSize: p.trackWindowSize ?? null,
      renderedWigName: p.showWigData ? p.renderedWigName || p.data?.metadata.wigName || null : null,
    };
  }

  checkKeys(value, allowed, name) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name} must be an object.`);
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) throw new Error(`Unknown ${name} field: ${key}.`);
    }
  }

  color(value, key) {
    if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`${key} must be #RRGGBB.`);
  }

  validateInput(key, value, input) {
    if (input.disabled && value !== false) throw new Error(`${key} is unavailable for this data source.`);
    if (input.type === 'color') return this.color(value, key);
    if (input.type === 'checkbox') {
      if (typeof value !== 'boolean') throw new Error(`${key} must be boolean.`);
    } else if (input.type === 'select-one') {
      const options = Array.from(input.options, option =>
        key === 'exportResolution' ? Number(option.value) : option.value
      );
      if (!options.includes(value)) throw new Error(`${key} must be one of: ${options.join(', ')}.`);
    } else {
      const min = Number(input.min);
      const max = Number(input.max);
      const step = Number(input.step || 1);
      const steps = (value - min) / step;
      if (!Number.isFinite(value) || value < min || value > max || Math.abs(steps - Math.round(steps)) > 1e-8) {
        throw new Error(`${key} must be ${min} to ${max}, step ${step}.`);
      }
    }
  }

  validate(params) {
    const p = this.plot;
    const extra = ['reset', 'zoom', 'wigName', 'trackOrder', 'geneTracks', 'trackColors', 'chromosomeColors'];
    this.checkKeys(params, [...this.inputs.keys(), ...extra], 'plot');
    if (!params.reset && !Object.keys(params).some(key => key !== 'reset')) {
      throw new Error('Provide a setting or reset: true.');
    }
    if ('reset' in params && typeof params.reset !== 'boolean') throw new Error('reset must be boolean.');
    for (const [key, input] of this.inputs) {
      if (Object.hasOwn(params, key)) this.validateInput(key, params[key], input);
    }
    if (('zoom' in params || 'chromosomeOrder' in params) && !p.data) throw new Error('Load a plot first.');
    if ('zoom' in params) {
      const [min, max] = p.zoom.scaleExtent();
      if (!Number.isFinite(params.zoom) || params.zoom < min || params.zoom > max) {
        throw new Error(`zoom must be ${min} to ${max}.`);
      }
    }
    if ('wigName' in params && !p.wigNames?.includes(params.wigName)) {
      throw new Error('Unknown WIG track. Check available.wigNames.');
    }
    if ('trackOrder' in params && !p.multiTrackManager.isValidOrder(params.trackOrder)) {
      throw new Error('trackOrder must contain each track exactly once, from inner to outer.');
    }
    if ('trackColors' in params) {
      this.checkKeys(params.trackColors, Object.keys(p.trackColors), 'trackColors');
      if (!Object.keys(params.trackColors).length) throw new Error('Provide at least one track color.');
      for (const [name, value] of Object.entries(params.trackColors)) this.color(value, name);
    }
    for (const key of ['geneTracks', 'chromosomeColors']) {
      if (!(key in params)) continue;
      const items = params[key];
      if (!Array.isArray(items) || !items.length) throw new Error(`${key} requires a non-empty array.`);
      const gene = key === 'geneTracks';
      const names = new Set(
        gene ? Object.keys(p.multiTrackManager.geneTracks) : p.data?.chromosomes.map(chr => chr.name)
      );
      for (const entry of items) {
        this.checkKeys(entry, gene ? ['track', 'enabled', 'color'] : ['chromosome', 'color'], key);
        const name = gene ? entry.track : entry.chromosome;
        if (!names.delete(name)) throw new Error(`Unknown or duplicate ${key} name: ${name}.`);
        if (gene && 'enabled' in entry && typeof entry.enabled !== 'boolean') {
          throw new Error('enabled must be boolean.');
        }
        if (!gene || !('enabled' in entry) || 'color' in entry) this.color(entry.color, name);
      }
    }
  }

  async prepareTracks(params) {
    const p = this.plot;
    if (p.source !== 'genome') return {};
    const next = key => params[key] ?? (!params.reset && p[key]);
    const windowSize = params.gcWindowSize ?? (params.reset ? this.defaultWindowSize : p.gcWindowSize);
    const wigName = params.wigName ?? (params.reset ? p.wigNames[0] : p.wigName);
    const needGC =
      ('gcWindowSize' in params || 'showGCContent' in params || 'showGCSkew' in params) &&
      (next('showGCContent') || next('showGCSkew')) &&
      (p.requestedGCWindow !== windowSize || !p.trackData.gc_content || !p.trackData.gc_skew);
    const needWig =
      ('wigName' in params || 'showWigData' in params) && next('showWigData') && wigName !== p.renderedWigName;
    if (!needGC && !needWig) return {};
    // Keep the patch pending until all requested data is available.
    const { loadRequest, gcRequest, wigRequest } = p;
    const fetchTrack = async request => {
      const result = await p.api.getCircosTracks(request);
      if (!result.success) throw new Error(result.error);
      return result;
    };
    const [gc, wig] = await Promise.all([
      needGC ? fetchTrack({ windowSize }) : null,
      needWig ? fetchTrack({ wigName }) : null,
    ]);
    if (loadRequest !== p.loadRequest || gcRequest !== p.gcRequest || wigRequest !== p.wigRequest) {
      throw new Error('Genome or track changed during calculation. Read settings again.');
    }
    return { gc, wig, windowSize, wigName };
  }

  apply(params, { gc, wig, windowSize, wigName }) {
    const p = this.plot;
    const { reset, theme, geneTracks, chromosomeOrder, chromosomeColors, zoom, ...settings } = params;
    if (reset) p.resetPlot();
    if (theme) p.applyTheme(theme);
    if (geneTracks) settings.geneTracks = Object.fromEntries(geneTracks.map(({ track, ...fields }) => [track, fields]));
    p.restoreSettings(settings);
    if (params.wigName) p.wigName = params.wigName;
    if (gc) {
      p.gcRequest++;
      p.acceptGCTracks(gc, windowSize);
    }
    if (wig) {
      p.wigRequest++;
      p.renderedWigName = wigName;
      p.trackData.wig = wig.wig;
    }
    if (chromosomeColors) {
      const colors = new Map(chromosomeColors.map(entry => [entry.chromosome, entry.color]));
      for (const chr of p.data.chromosomes) if (colors.has(chr.name)) chr.color = colors.get(chr.name);
    }
    if (chromosomeOrder) {
      p.chromosomeOrder = chromosomeOrder;
      if (chromosomeOrder === 'shuffled') p.shuffleChromosomes();
      else p.applyChromosomeOrder();
    } else if (chromosomeColors) p.updateChromosomeColors();
    p.updateControls();
    if (p.redrawFrame) {
      cancelAnimationFrame(p.redrawFrame);
      p.redrawFrame = null;
    }
    p.createPlot();
    if (zoom !== undefined) {
      p.resetZoom();
      p.zoomBy(zoom);
    }
    p.showDataStatus();
  }
};
