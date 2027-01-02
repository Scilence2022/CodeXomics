import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import vm from 'node:vm';
import { loadScript } from '../helpers/load-script';

const require = createRequire(import.meta.url);
const Adapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
const ToolsIntegrator = require('../../src/mcp-tools/ToolsIntegrator');
const BuiltIns = require('../../tools_registry/builtin_tools_integration');
const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
const Policy = require('../../src/renderer/modules/chat/services/ToolExecutionPolicy');
const CapabilityPolicyClass = require('../../src/renderer/modules/chat/services/ToolCapabilityPolicy');
const { isReadOnlyToolName } = require('../../src/shared/tool-side-effects');
const { toolSurfaces } = require('../../src/main/tool-registry-service');

afterEach(() => {
  vi.restoreAllMocks();
});
const names = ['get_circular_genome_settings', 'set_circular_genome_settings'];

describe('Circular Genome Plotter discovery and routing', () => {
  it('publishes only the current name in tool descriptions, keywords and help', () => {
    for (const name of [...names, 'toggle_circular_genome_plotter']) {
      const { description, keywords } = manifest.toolsByName[name];
      expect(description).toContain('Circular Genome Plotter');
      expect([description, ...keywords].join(' ')).not.toMatch(/circos/i);
    }
    const page = new DOMParser().parseFromString(fs.readFileSync('src/circos-plotter.html', 'utf8'), 'text/html');
    expect(page.body.textContent).not.toMatch(/circos/i);
  });

  it('selects plot controls in English and Chinese and preserves the nested native schemas', () => {
    const adapter = new Adapter(manifest, {});
    const builtIns = new BuiltIns();
    for (const [query, name] of [
      ['What are my current Circular Genome Plotter settings?', names[0]],
      ['What are my current Circular settings?', names[0]],
      ['What are my current Circos settings?', names[0]],
      ['读取基因组环图的绘图参数', names[0]],
      ['隐藏环图上的连线', names[1]],
      ['把图例移到左下角，显示刻度', names[1]],
      ['Change the circular genome plot radius to 320', names[1]],
    ]) {
      expect(adapter.selectRelevantTools(query, {}, 8).map(tool => tool.name)).toContain(name);
      expect(builtIns.analyzeBuiltInToolRelevance(query).map(tool => tool.name)).toContain(name);
    }
    expect(adapter.validateToolCall(names[1], { geneTracks: [{ track: 'rRNA', enabled: false }] }).valid).toBe(true);
    expect(adapter.validateToolCall(names[1], { geneTracks: [{ track: 'bogus' }] }).valid).toBe(false);
    expect(
      adapter.validateToolCall(names[1], { chromosomeColors: [{ chromosome: 'chr1', color: 'blue' }] }).valid
    ).toBe(false);
  });

  it('uses the canonical tool names and schemas for MCP and the CLI, and permits repeated calls', async () => {
    const executeToolOnClient = vi.fn().mockResolvedValue({ success: true });
    const integrator = new ToolsIntegrator({ mode: 'tools', executeToolOnClient });
    const policy = new Policy({ CapabilityPolicyClass });
    for (const name of names) {
      const parameters = name === names[0] ? {} : { radius: 300 };
      const tool = manifest.toolsByName[name];
      expect(tool.isBuiltIn).toBe(true);
      expect(toolSurfaces(tool)).toContain('cli');
      expect(integrator.getToolByName(name).parameters).toEqual(tool.parameters);
      await integrator.executeTool(name, parameters, 'client');
      expect(executeToolOnClient).toHaveBeenLastCalledWith(name, parameters, 'client');
      expect(policy.shouldAllowToolExecution({ tool_name: name, parameters }, [], 2)).toBe(true);
    }
    expect(isReadOnlyToolName(names[0])).toBe(true);
    expect(isReadOnlyToolName(names[1])).toBe(false);
  });
});

describe('Circular Genome Plotter settings validation and live state', () => {
  let plot;
  let settings;
  let controls;
  beforeEach(() => {
    const doc = new DOMParser().parseFromString(fs.readFileSync('src/circos-plotter.html', 'utf8'), 'text/html');
    const { sandbox } = loadScript('src/circos-settings.js', { document: doc, AbortSignal });
    const { sandbox: plotter } = loadScript('src/circos-plotter.js', { document: { addEventListener() {} } });
    controls = vm.runInContext('CIRCOS_CONTROLS', plotter);
    plot = {
      data: {
        chromosomes: Array.from({ length: 53 }, (_, i) => ({ name: 'chr' + i })),
        metadata: {},
        genes: [],
        links: [],
      },
      getCurrentTheme: () => ({ chromosomes: ['#abcdef', '#001122'] }),
      plotParameters: () => ({ geneTracks: {} }),
      multiTrackManager: { geneTracks: { tRNA: {} } },
      trackColors: { gc_content: '#001122' },
      trackData: {},
      zoom: { scaleExtent: () => [0.5, 8] },
      zoomTransform: { k: 1 },
      source: 'genome',
      wigNames: ['coverage'],
      api: { getCircosTracks: vi.fn() },
    };
    settings = new sandbox.window.CircosSettings(plot, controls, Promise.resolve());
    vi.spyOn(settings, 'apply').mockImplementation(() => {});
  });

  it('requests both default GC tracks at the default window size on reset', async () => {
    expect(controls.showGCContentCheck[1]).toBe(true);
    expect(controls.showGCSkewCheck[1]).toBe(true);
    plot.api.getCircosTracks.mockResolvedValue({ success: true, gc_content: [], gc_skew: [] });
    await settings.prepareTracks({ reset: true });
    expect(plot.api.getCircosTracks).toHaveBeenCalledWith({ windowSize: controls.gcWindowSlider[1] });
  });

  it('keeps the tool schema aligned with every slider, switch and select in the plotter', () => {
    expect(controls.gcTrackStyleSelect).toEqual(['gcTrackStyle', 'area']);
    const schema = manifest.toolsByName.set_circular_genome_settings.parameters.properties;
    for (const [key, input] of settings.inputs) {
      expect(schema, key).toHaveProperty(key);
      if (input.type === 'range' || input.type === 'number') {
        expect(schema[key].minimum, key).toBe(Number(input.min));
        expect(schema[key].maximum, key).toBe(Number(input.max));
        settings.validate({ [key]: Number(input.max) });
        expect(() => settings.validate({ [key]: Number(input.min) + Number(input.step || 1) / 2 })).toThrow(key);
      } else if (input.type === 'select-one') {
        expect(schema[key].enum.map(String).sort()).toEqual(Array.from(input.options, option => option.value).sort());
      } else if (input.type === 'checkbox') {
        expect(schema[key].type).toBe('boolean');
        expect(() => settings.validate({ [key]: 'false' })).toThrow(key);
      }
    }
  });

  it('pages the actual order, preserves colors across the page boundary and never returns genome payloads', async () => {
    plot.data.chromosomes[51].color = '#ffaaaa';
    const read = offset => settings.execute({ action: 'get', parameters: { offset } });
    const first = await read(0);
    expect(first.nextOffset).toBe(50);
    expect(first.settings.chromosomeColors).toHaveLength(50);
    expect(first).not.toHaveProperty('data');
    const last = await read(first.nextOffset);
    expect(last.nextOffset).toBeNull();
    expect(last.settings.chromosomeColors).toEqual([
      { chromosome: 'chr50', color: '#abcdef' },
      { chromosome: 'chr51', color: '#ffaaaa' },
      { chromosome: 'chr52', color: '#abcdef' },
    ]);
    expect(settings.apply).not.toHaveBeenCalled();
  });

  it.each([
    { unknown: true },
    { reset: 'false' },
    { theme: 'unknown' },
    { exportResolution: 5 },
    { zoom: 0 },
    { cdsDensityTracks: 2.5 },
    { trackColors: { gc_content: 'red' } },
    { geneTracks: [{ track: 'tRNA', enabled: 1 }] },
    { chromosomeColors: [{ chromosome: 'missing', color: '#123456' }] },
    {
      geneTracks: [
        { track: 'tRNA', enabled: false },
        { track: 'tRNA', enabled: true },
      ],
    },
    { wigName: 'unknown' },
  ])('rejects the entire patch for %j', async invalid => {
    await expect(settings.execute({ action: 'set', parameters: { reset: true, ...invalid } })).resolves.toMatchObject({
      success: false,
    });
    expect(settings.apply).not.toHaveBeenCalled();
  });

  it('does not apply expired writes or request disabled data tracks', async () => {
    const expired = settings.execute({ action: 'set', parameters: { radius: 300 }, deadline: Date.now() - 1 });
    await expect(expired).resolves.toMatchObject({ success: false, error: expect.stringContaining('timed out') });
    settings.inputs.get('showGCContent').disabled = true;
    await expect(
      settings.execute({ action: 'set', parameters: { theme: 'forest', showGCContent: true } })
    ).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining('unavailable'),
    });
    expect(plot.api.getCircosTracks).not.toHaveBeenCalled();
    expect(settings.apply).not.toHaveBeenCalled();
  });

  it('waits for WIG data and rejects stale results without applying other fields or poisoning later calls', async () => {
    let finish;
    plot.api.getCircosTracks.mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    const parameters = { theme: 'ocean', wigName: 'coverage', showWigData: true };
    const write = settings.execute({ action: 'set', parameters });
    await vi.waitFor(() => expect(plot.api.getCircosTracks).toHaveBeenCalledWith({ wigName: 'coverage' }));
    plot.loadRequest = 2;
    finish({ success: true, wig: [] });
    await expect(write).resolves.toMatchObject({ success: false, error: expect.stringContaining('changed') });
    expect(settings.apply).not.toHaveBeenCalled();
    await expect(settings.execute({ action: 'get', parameters: {} })).resolves.toMatchObject({ success: true });
  });
});

it('loads a single genome directly and offers newly opened tabs on the next click', async () => {
  const doc = new DOMParser().parseFromString(fs.readFileSync('src/circos-plotter.html', 'utf8'), 'text/html');
  const { sandbox } = loadScript('src/circos-plotter.js', { document: doc });
  const plot = Object.create(vm.runInContext('CircosPlotter.prototype', sandbox));
  const tabs = [{ windowId: 'a', genomeName: 'Genome' }];
  plot.api = { listCircosGenomes: async () => tabs };
  plot.loadCurrentGenomeData = vi.fn();
  const menu = doc.getElementById('genomeMenu');
  menu.showPopover = vi.fn();
  await plot.chooseGenome();
  expect(plot.loadCurrentGenomeData).toHaveBeenCalledWith({ windowId: 'a' });
  tabs.push({ windowId: 'b', genomeName: 'Genome' });
  await plot.chooseGenome();
  expect(menu.showPopover).toHaveBeenCalledOnce();
  expect(menu.children).toHaveLength(2);
  menu.children[1].click();
  expect(plot.loadCurrentGenomeData).toHaveBeenLastCalledWith({ windowId: 'b' });
});
