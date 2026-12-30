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
  if (icon.matches('svg')) return icon.innerHTML.replace(/>\s+</g, '><').trim();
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
    '#genomeToolbar .toolbar-section > button, #sequenceEditToolbarControls button, #viewerLayouts button',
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
    const icon = selector => glyph(page.querySelector(selector + ' > :is(i, svg)'));
    expect(icon('#toolbarSearch')).toBe(icon('#advancedSearchBtn'));
    expect(icon('#blastBtn')).toBe(icon('#blastSearchTitle'));
    expect(icon('#zoomInBtn')).toBe(icon('#plasmidMapZoomIn'));
    expect(icon('#zoomOutBtn')).toBe(icon('#plasmidMapZoomOut'));
    expect(icon('#resetZoomBtn')).toBe(icon('#plasmidMapReset'));
    for (const type of ['Genome', 'Plasmid', 'Annotation', 'Variant', 'Reads', 'WIG', 'Operon', 'Blast', 'Any']) {
      expect(icon(`#open${type}Btn`)).toBe(icon(`#welcomeOpen${type}Btn`));
    }
    const panes = new Map(window.SettingsCenter.PANES.map(pane => [pane.id, glyphs.get(pane.icon)]));
    expect(new Set(panes.values()).size).toBe(panes.size);
    expect(panes.get('general.toolbar')).toBe(icon('#customizeGenomeToolbar'));
    expect(page.querySelector('#toolbarTracks > svg.genome-toolbar-icon')).not.toBeNull();
    expect(icon('#viewSettingsButton')).toBe(icon('#viewSettingsModal h3'));
  });

  it('uses unified 20x20 stroked SVG icons across the genome toolbar', () => {
    const buttonIds = [
      'goToStartBtn',
      'pagePrevBtn',
      'pageNextBtn',
      'goToEndBtn',
      'zoomInBtn',
      'zoomOutBtn',
      'resetZoomBtn',
      'toggleGenomeToolbarDisplay',
      'actionsMenuBtn',
      'toggleTracks',
      'toggleFeatureFilters',
      'addFeaturesBtn',
      'primerTrackBtn',
      'bookmarksBtn',
      'highlightsBtn',
      'plasmidModeBtn',
      'cliConsoleBtn',
      'toolbarSearch',
      'toolbarTracks',
    ];

    const seen = new Set();
    for (const id of buttonIds) {
      const svg = page.querySelector(`#${id} > svg.genome-toolbar-icon`);
      expect(svg, `#${id} should render a .genome-toolbar-icon SVG`).not.toBeNull();
      expect(svg.getAttribute('viewBox')).toBe('0 0 20 20');
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      seen.add(svg.innerHTML.replace(/\s+/g, ' ').trim());
    }
    expect(seen.size).toBe(buttonIds.length);
  });

  it('defines a shared icon sizing token scale across renderer views and toolbars', () => {
    const baseCss = read('css/base.css');
    const layoutCss = read('css/layout.css');
    const genomeCss = read('css/genome-browser.css');
    const plasmidCss = read('css/plasmid-view.css');
    const sidebarCss = read('css/sidebar.css');
    const tabsCss = read('css/tabs.css');
    const workspaceChatCss = read('css/workspace-chat.css');
    const macosCss = read('css/themes/macos.css');
    const styleAccentsCss = read('css/themes/style-accents.css');
    const hostHtml = read('workspace-host.html');

    for (const token of [
      '--icon-size-caret',
      '--icon-size-xs',
      '--icon-size-sm',
      '--icon-size-md',
      '--icon-size-lg',
      '--icon-size-svg-md',
      '--icon-size-svg-wide',
      '--icon-btn-size-sm',
      '--icon-btn-size-md',
      '--icon-btn-size-lg',
    ]) {
      expect(baseCss, `base.css should define ${token}`).toContain(`${token}:`);
    }

    // Host titlebar mirrors the same baseline icon tokens and responsive steps.
    for (const token of ['--icon-size-sm', '--icon-size-md', '--icon-size-svg-md', '--icon-btn-size-md']) {
      expect(hostHtml, `workspace-host.html should mirror ${token}`).toContain(`${token}:`);
    }
    expect(hostHtml).not.toMatch(/#referenceLibrary\s*\{\s*font-size:\s*12\.5px/);

    // Genome, plasmid, sequence, sidebar, view-bar, and workspace-chat toolbars all consume shared tokens.
    expect(genomeCss).toContain('var(--icon-size-md)');
    expect(genomeCss).toContain('var(--icon-btn-size-md)');
    expect(plasmidCss).toContain('var(--icon-size-md)');
    expect(plasmidCss).toContain('var(--icon-btn-size-md)');
    expect(plasmidCss).toContain('container-type: inline-size');
    expect(sidebarCss).toContain('var(--icon-size-lg)');
    expect(sidebarCss).toContain('var(--icon-btn-size-lg)');
    expect(tabsCss).toContain('var(--icon-size-sm)');
    expect(workspaceChatCss).toContain('var(--icon-size-md)');
    expect(workspaceChatCss).toContain('var(--icon-size-sm)');
    expect(workspaceChatCss).toContain('var(--icon-btn-size-sm)');
    expect(styleAccentsCss).toContain('var(--icon-size-svg-md)');
    expect(macosCss).not.toMatch(
      /\.genome-toolbar-button\s*>\s*:is\(i,\s*\.genome-toolbar-icon,\s*\.primer-toolbar-icon,\s*\.sequence-toolbar-icon\)\s*\{[^}]*font-size:/
    );

    // Responsive scaling steps are scoped per view (genome viewport, titlebar, narrow chat sidebar).
    expect(layoutCss).toContain('@media (max-width: 1280px)');
    expect(layoutCss).toContain('@media (max-width: 900px)');
    expect(workspaceChatCss).toContain('@media (max-width: 340px)');
  });
});
