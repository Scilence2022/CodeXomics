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
