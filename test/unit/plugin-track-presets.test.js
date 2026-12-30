import { expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const read = require('../../src/shared/plugin-track-presets');
const Presets = require('../../src/renderer/modules/PluginTrackPresets');
const Shapes = require('../../src/renderer/modules/tracks/GeneShapeCreators');
const { inspectPluginPackage } = require('../../src/main/plugin-package-inspector');
const manifest = require('../../examples/plugins/lab-contrast/plugin.json');
function inspect(value, extra = {}) {
  return inspectPluginPackage({
    pluginId: value.id,
    version: value.version,
    data: { 'plugin.json': JSON.stringify(value), ...extra },
  });
}
it('accepts the sample but rejects code, permissions, duplicate ids and arbitrary styles', () => {
  expect(inspect(manifest).fileCount).toBe(1);
  expect(() => inspect(manifest, { 'main.js': '// unused' })).toThrow(/documentation/);
  for (const bad of [{ main: 'index.js' }, { permissions: ['read'] }, { version: 'bad' }, { schemaVersion: 2 }]) {
    expect(() => inspect({ ...manifest, ...bad })).toThrow(/Invalid/);
  }
  const [item] = manifest.contributes.trackPresets;
  for (const list of [
    [item, item],
    [{ ...item, light: { ...item.light, fill: 'url(example)' } }],
    [{ ...item, script: 'ignored' }],
  ]) {
    expect(() => read({ ...manifest, contributes: { trackPresets: list } })).toThrow(/trackPresets/);
  }
});
it('scopes paint by view and installed digest and preserves original feature colors', () => {
  const receipt = { version: manifest.version, verificationStatus: 'verified', installedSha256: 'a'.repeat(64) };
  const viewManager = {
    activeViewId: 1,
    views: new Map([
      [1, {}],
      [2, {}],
    ]),
  };
  const presets = new Presets({
    on: () => vi.fn(),
    app: { viewManager },
    marketplace: { installedPlugins: new Map([[manifest.id, receipt]]) },
    getPlugin: () => ({ ...manifest, codeExecutionBlocked: true }),
  });
  const [first, second] = presets.items.keys();
  expect(first).toBeTruthy();
  presets.selections.set(presets.view(), first);
  const feature = { type: 'gene', qualifiers: { color: '#112233' } };
  expect(Shapes.trackPaint(feature, null, presets.palette()).fill).toBe('#328bc0');
  viewManager.activeViewId = 2;
  expect(Shapes.trackPaint(feature, null, presets.palette()).fill).toBe('#112233');
  presets.selections.set(presets.view(), second);
  expect(presets.palette().fill).toBe('#E9A53C');
  viewManager.activeViewId = 1;
  expect(presets.palette().fill).toBe('#328BC0');
  receipt.installedSha256 = 'b'.repeat(64);
  presets.refresh();
  expect(presets.palette()).toBeUndefined();
  receipt.verificationStatus = 'verification-failed';
  presets.refresh();
  expect(presets.items.size).toBe(0);
  presets.dispose();
});
it('uses type overrides in both themes and rejects unknown selectors and malformed colors', () => {
  const sample = require('../../examples/plugins/feature-colors/plugin.json');
  const [preset] = read(sample);
  for (const palette of [preset.light, preset.dark]) {
    expect(Shapes.trackPaint({ type: 'NOTE' }, null, palette).fill).toBe(palette.byType.comment.fill.toLowerCase());
    expect(Shapes.trackPaint({ type: 'gene' }, null, palette).fill).toBe(palette.fill.toLowerCase());
  }
  for (const invalid of [{ unknown: preset.light.byType.comment }, { gene: { fill: 'red', outline: '#111111' } }]) {
    const copy = structuredClone(sample);
    copy.contributes.trackPresets[0].light.byType = invalid;
    expect(() => inspect(copy)).toThrow(/byType/);
  }
});

it('coexists distinct plugin versions simultaneously across project-bound and global views', () => {
  const sample = require('../../examples/plugins/feature-colors/plugin.json');
  const buildManifest = (version, fillHex) => {
    const copy = structuredClone(sample);
    copy.version = version;
    copy.contributes.trackPresets[0].light.fill = fillHex;
    copy.contributes.trackPresets[0].dark.fill = fillHex;
    return copy;
  };
  const m1 = buildManifest('1.0.0', '#1144aa');
  const m2 = buildManifest('1.1.0', '#cc5500');
  const m3 = buildManifest('1.2.0', '#16a34a');

  const viewAlpha = {};
  const viewBeta = {};
  const viewGlobal = {};
  const viewManager = {
    activeViewId: 'alpha',
    views: new Map([
      ['alpha', viewAlpha],
      ['beta', viewBeta],
      ['global', viewGlobal],
    ]),
  };
  const receiptGlobal = { version: '1.2.0', verificationStatus: 'verified', installedSha256: '3'.repeat(64) };
  const presets = new Presets({
    on: () => vi.fn(),
    app: { viewManager },
    marketplace: { installedPlugins: new Map([[sample.id, receiptGlobal]]) },
    getPlugin: () => ({ ...m3, codeExecutionBlocked: true }),
  });

  presets.applyEnvironmentsSnapshot({
    revision: 1,
    projects: {
      alpha: {
        projectId: 'alpha',
        packages: [
          {
            id: sample.id,
            version: '1.0.0',
            installedSha256: '1'.repeat(64),
            packageSha256: 'a'.repeat(64),
            execution: 'data',
            codeExecutionBlocked: true,
            manifest: m1,
          },
        ],
      },
      beta: {
        projectId: 'beta',
        packages: [
          {
            id: sample.id,
            version: '1.1.0',
            installedSha256: '2'.repeat(64),
            packageSha256: 'b'.repeat(64),
            execution: 'data',
            codeExecutionBlocked: true,
            manifest: m2,
          },
        ],
      },
    },
  });

  presets.setViewProject('alpha', viewAlpha);
  presets.setViewProject('beta', viewBeta);

  const feature = { type: 'gene', qualifiers: { color: '#999999' } };
  viewManager.activeViewId = 'alpha';
  const [alphaKey] = presets.items.keys();
  expect(presets.items.get(alphaKey).version).toBe('1.0.0');
  presets.selections.set(viewAlpha, alphaKey);
  expect(Shapes.trackPaint(feature, null, presets.palette()).fill).toBe('#1144aa');

  viewManager.activeViewId = 'beta';
  const [betaKey] = presets.items.keys();
  expect(presets.items.get(betaKey).version).toBe('1.1.0');
  presets.selections.set(viewBeta, betaKey);
  expect(Shapes.trackPaint(feature, null, presets.palette()).fill).toBe('#cc5500');

  viewManager.activeViewId = 'global';
  const [globalKey] = presets.items.keys();
  expect(presets.items.get(globalKey).version).toBe('1.2.0');
  presets.selections.set(viewGlobal, globalKey);
  expect(Shapes.trackPaint(feature, null, presets.palette()).fill).toBe('#16a34a');

  viewManager.activeViewId = 'alpha';
  expect(Shapes.trackPaint(feature, null, presets.palette()).fill).toBe('#1144aa');

  presets.applyEnvironmentsSnapshot({
    revision: 2,
    projects: {
      beta: {
        projectId: 'beta',
        packages: [
          {
            id: sample.id,
            version: '1.1.0',
            installedSha256: '2'.repeat(64),
            packageSha256: 'b'.repeat(64),
            execution: 'data',
            codeExecutionBlocked: true,
            manifest: m2,
          },
        ],
      },
    },
  });
  expect(presets.palette()).toBeUndefined();
  viewManager.activeViewId = 'beta';
  expect(Shapes.trackPaint(feature, null, presets.palette()).fill).toBe('#cc5500');
  presets.dispose();
});

it('supports programmatic applyPreset/restore and refreshes PlasmidView feature painting', () => {
  const sample = require('../../examples/plugins/feature-colors/plugin.json');
  const receipt = { version: sample.version, verificationStatus: 'verified', installedSha256: 'c'.repeat(64) };
  const refreshPalette = vi.fn();
  const browser = {
    currentChromosome: 'pBR322',
    viewManager: { activeViewId: 1, views: new Map([[1, {}]]) },
    plasmidView: { active: true, refreshPalette },
    trackRenderer: { refreshViewAfterSettingsChange: vi.fn() },
  };
  const presets = new Presets({
    on: () => vi.fn(),
    app: browser,
    marketplace: { installedPlugins: new Map([[sample.id, receipt]]) },
    getPlugin: () => ({ ...sample, codeExecutionBlocked: true }),
  });

  expect(presets.listForView()).toHaveLength(1);
  expect(presets.listForView()[0]).toMatchObject({ pluginId: sample.id, presetId: 'contrast', active: false });

  const applied = presets.applyPreset({ pluginId: sample.id, presetId: 'contrast' });
  expect(applied).toMatchObject({
    success: true,
    applied: true,
    restored: false,
    pluginId: sample.id,
    presetId: 'contrast',
    plasmidViewActive: true,
  });
  expect(presets.activePreset()?.presetId).toBe('contrast');
  expect(refreshPalette).toHaveBeenCalled();

  // PlasmidView.getFeaturePaint uses the active preset palette in type mode,
  // while preserving explicit per-feature figure Ink and strand color mode.
  const PlasmidView = require('../../src/renderer/modules/PlasmidView');
  const pv = Object.create(PlasmidView.prototype);
  pv.browser = { chatManager: { pluginManager: { trackPresets: presets } } };
  pv.operons = [];
  pv.colorMode = 'type';
  pv.figure = { style: () => ({}) };
  pv.engine = { featureColor: () => ({ fill: '#3b82f6' }) };
  const noteEntry = { feature: { type: 'note', qualifiers: {} }, direction: 'forward' };
  expect(pv.getFeaturePaint(noteEntry).fill).toBe(sample.contributes.trackPresets[0].light.byType.comment.fill.toLowerCase());

  pv.colorMode = 'strand';
  expect(pv.getFeaturePaint(noteEntry).fill).toBe('#3b82f6');

  pv.colorMode = 'type';
  pv.figure = { style: () => ({ Ink: '#123456' }) };
  expect(pv.getFeaturePaint(noteEntry).fill).toBe('#123456');

  const restored = presets.applyPreset({ restore: true });
  expect(restored).toMatchObject({ success: true, applied: false, restored: true, activePreset: null });
  expect(presets.palette()).toBeUndefined();
  presets.dispose();
});
