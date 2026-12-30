'use strict';

// Only these data fields can affect rendering. No style strings, URLs or script hooks.
function readTrackPresets(manifest) {
  const presets = manifest?.contributes?.trackPresets;
  if (manifest?.execution !== 'data' && presets === undefined) return [];
  if (manifest?.execution === 'data' && presets === undefined && manifest?.contributes?.uiThemes !== undefined) {
    return [];
  }
  const check = (ok, field) => {
    if (!ok) throw new Error('Invalid data plugin field: ' + field);
  };
  const keys = (value, names) =>
    value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => names.includes(key));
  check(typeof manifest.id === 'string' && /^[a-z0-9][a-z0-9_-]{0,127}$/.test(manifest.id), 'id');
  check(typeof manifest.name === 'string' && manifest.name.trim() && manifest.name.length <= 128, 'name');
  check(typeof manifest.description === 'string' && manifest.description.trim(), 'description');
  check(typeof manifest.version === 'string' && manifest.version.length < 128, 'version');
  check(
    manifest.schemaVersion === 1 && manifest.execution === 'data' && manifest.type === 'visualization',
    'schemaVersion / execution / type'
  );
  check(
    manifest.main === undefined &&
      manifest.functions === undefined &&
      Array.isArray(manifest.permissions) &&
      !manifest.permissions.length,
    'permissions or executable entry'
  );
  check(
    keys(manifest.contributes, ['trackPresets', 'uiThemes']) && Array.isArray(presets) && presets.length && presets.length <= 24,
    'contributes.trackPresets'
  );
  const ids = new Set();
  return presets.map((item, index) => {
    const field = 'contributes.trackPresets[' + index + ']';
    check(keys(item, ['id', 'name', 'target', 'light', 'dark']) && item.target === 'annotations', field);
    check(typeof item.id === 'string' && /^[a-z0-9_-]{1,64}$/.test(item.id) && !ids.has(item.id), field + '.id');
    ids.add(item.id);
    check(
      item.name === undefined || (typeof item.name === 'string' && item.name.trim() && item.name.length <= 80),
      field + '.name'
    );
    for (const mode of ['light', 'dark']) {
      const palette = item[mode];
      const validPaint = paint =>
        ['fill', 'outline'].every(key => typeof paint[key] === 'string' && /^#[a-f0-9]{6}$/i.test(paint[key]));
      check(keys(palette, ['fill', 'outline', 'byType']) && validPaint(palette), field + '.' + mode);
      if (palette.byType !== undefined) {
        const allowed = [
          'gene',
          'cds',
          'promoter',
          'terminator',
          'regulatory',
          'repeat_region',
          'trna',
          'rrna',
          'mrna',
          'comment',
        ];
        check(
          keys(palette.byType, allowed) &&
            Object.values(palette.byType).every(paint => keys(paint, ['fill', 'outline']) && validPaint(paint)),
          field + '.' + mode + '.byType'
        );
      }
    }
    return { id: item.id, name: item.name || item.id, light: item.light, dark: item.dark };
  });
}
if (typeof module !== 'undefined' && module.exports) module.exports = readTrackPresets;
if (typeof window !== 'undefined') window.readTrackPresets = readTrackPresets;
