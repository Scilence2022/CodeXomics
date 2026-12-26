import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import '../../src/renderer/modules/SettingsCenter.js';

const read = file => fs.readFileSync(path.join('src/renderer', file), 'utf8');
const page = new DOMParser().parseFromString(read('index.html'), 'text/html');
const css = read('vendor/fontawesome/css/all.min.css');

// Font Awesome aliases (e.g. search-plus and magnifying-glass-plus) draw the same glyph.
const glyphs = new Map();
for (const [, selectors, code] of css.matchAll(/([^{}]+)\{--fa:"([^"]+)"\}/g)) {
  for (const selector of selectors.split(',')) glyphs.set(selector.slice(1), code);
}

function glyph(icon) {
  if (icon.matches('svg')) return icon.innerHTML;
  const name = [...icon.classList].find(token => glyphs.has(token));
  expect(name, icon.outerHTML).toBeDefined();
  return glyphs.get(name);
}

describe('Renderer icons', () => {
  it('uses locally shipped Font Awesome classes in markup and renderer templates', () => {
    const classes = new Set([...css.matchAll(/\.(fa-[\w-]+)/g)].map(match => match[1]));
    const files = [
      ...fs
        .readdirSync('src/renderer/modules', { recursive: true, encoding: 'utf8' })
        .filter(f => f.endsWith('.js'))
        .map(f => path.join('modules', f)),
      ...fs.readdirSync('src/renderer').filter(f => f.endsWith('.html') || f.endsWith('.js')),
      ...fs
        .readdirSync('src')
        .filter(f => f.endsWith('.html'))
        .map(f => path.join('..', f)),
    ];
    const missing = new Set();
    for (const file of files) {
      for (const [name] of read(file).matchAll(/(?<![\w-])fa-[a-z0-9-]*[a-z0-9](?![\w-])/g)) {
        if (!classes.has(name)) missing.add(`${file}: ${name}`);
      }
    }
    expect([...missing]).toEqual([]);
  });

  it.each([
    '#genomeToolbar .toolbar-section > button, #viewerLayouts button',
    '#fileDropdownMenu button',
    '.welcome-buttons button',
    '#exportDropdownMenu button',
    '#actionsDropdown button',
    '#sidebarRail button',
    '#blastBtn, #searchBtn, #advancedSearchBtn, #zoomInBtn, button[data-view="inspect"], #geneDetailSettingsModal h4:first-child',
    '#openSettingsCenterBtn, #toolbarTracks, #customizeGenomeToolbar, button[data-view="display"]',
    '#actionsMenuBtn, #toggleRestrictionSequenceBtn, #addFeaturesBtn, button[data-view="addFeature"], #newViewButton',
  ])('distinguishes neighboring actions in %s', selector => {
    const controls = [...page.querySelectorAll(selector)];
    expect(controls.length).toBeGreaterThan(1);
    const icons = controls.map(control => glyph(control.querySelector(':scope > :is(i, svg)')));
    expect(new Set(icons).size).toBe(icons.length);
  });

  it('keeps repeated commands consistent across entry points', () => {
    const icon = selector => glyph(page.querySelector(selector + ' > i'));
    expect(icon('#toolbarSearch')).toBe(icon('#advancedSearchBtn'));
    expect(icon('#blastBtn')).toBe(icon('#blastSearchTitle'));
    expect(icon('#resetZoomBtn')).toBe(icon('#plasmidMapReset'));
    for (const type of ['Genome', 'Plasmid', 'Annotation', 'Variant', 'Reads', 'WIG', 'Operon', 'Blast', 'Any']) {
      expect(icon(`#open${type}Btn`)).toBe(icon(`#welcomeOpen${type}Btn`));
    }
    const panes = new Map(window.SettingsCenter.PANES.map(pane => [pane.id, glyphs.get(pane.icon)]));
    expect(new Set(panes.values()).size).toBe(panes.size);
    expect(panes.get('general.toolbar')).toBe(icon('#customizeGenomeToolbar'));
    expect(panes.get('view.tracks')).toBe(icon('#toolbarTracks'));
    expect(icon('#viewSettingsButton')).toBe(icon('#viewSettingsModal h3'));
  });
});
