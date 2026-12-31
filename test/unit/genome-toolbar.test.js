import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import '../../src/renderer/vendor/lucide/app-icons.js';
import '../../src/renderer/modules/AppIcons.js';
import '../../src/renderer/modules/SettingsCenter.js';
import GeneralSettingsManager from '../../src/renderer/modules/GeneralSettingsManager.js';
import '../../src/renderer/modules/GenomeToolbar.js';

const page = new DOMParser().parseFromString(fs.readFileSync('src/renderer/index.html', 'utf8'), 'text/html');
const find = selector => document.querySelector(selector);
let manager;
beforeEach(() => {
  document.body.innerHTML = [
    'bannerLogo',
    'genomeToolbar',
    'plasmidLegendPrimers',
    'icons-tab',
    'toolbar-tab',
    'advancedSearchBtn',
    'plasmidMapReset',
    'togglePrimerSequenceBtn',
  ]
    .map(id => page.getElementById(id).outerHTML)
    .join('');
  manager = new GeneralSettingsManager({ set: vi.fn(), saveConfig: vi.fn() });
  manager.toolbar = new window.GenomeToolbar(manager);
  manager.toolbar.apply();
});
afterEach(() => {
  document.body.replaceChildren();
  document.body.className = '';
  localStorage.removeItem('_appIconStyleHint');
});

describe('Genome toolbar', () => {
  it('keeps the customization entry available and opens the relevant settings panes', () => {
    const open = vi.spyOn(window.settingsCenter, 'open').mockImplementation(() => {});
    find('#customizeGenomeToolbar').click();
    expect(open).toHaveBeenCalledWith('general.toolbar');
    expect(find('#toolbarSearch').parentElement.hidden).toBe(true);
    find('[data-layout="all"]').click();
    expect(find('#toolbarSearch').parentElement.hidden).toBe(false);
    const search = vi.spyOn(find('#advancedSearchBtn'), 'click');
    find('#toolbarSearch').click();
    expect(search).toHaveBeenCalledOnce();
    find('#toolbarTracks').click();
    expect(open).toHaveBeenCalledWith('view.tracks');
    open.mockRestore();
  });

  it('mirrors both SVG and font icons in settings even for hidden controls', () => {
    for (const key of ['primers', 'tracks', 'search', 'trackSettings']) {
      const source = find(`[data-control="${key}"] > button > :is(i, svg)`);
      const preview = find(`[data-key="${key}"] label > :is(i, svg)`);
      expect(preview.isEqualNode(source)).toBe(true);
      expect(preview.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('saves visibility, spacing and keyboard order while retaining the original buttons', () => {
    const button = find('#zoomInBtn');
    find('[data-key="zoom"] [data-move="up"]').click();
    expect(document.activeElement.dataset.move).toBe('up');
    expect(find('[data-control="zoom"]').nextElementSibling.dataset.control).toBe('navigation');
    expect(find('#zoomInBtn')).toBe(button);
    find('[data-key="zoom"] input').click();
    expect(button.parentElement.hidden).toBe(true);
    const select = find('#toolbarSpacing');
    select.value = 'compact';
    select.dispatchEvent(new Event('change'));
    expect(manager.configManager.set).toHaveBeenLastCalledWith(
      'generalSettings.genomeToolbarLayout',
      expect.objectContaining({
        spacing: 'compact',
        hidden: expect.arrayContaining(['zoom']),
        order: manager.toolbar.layout.order,
      })
    );
  });

  it('preserves layout choices across visibility presets and resets only toolbar preferences', () => {
    manager.settings.compactMode = true;
    manager.setGenomeToolbarIconsOnly(true);
    manager.toolbar.save({ spacing: 'roomy' });
    find('[data-layout="browse"]').click();
    expect(find('#actionsMenuBtn').parentElement.hidden).toBe(true);
    find('[data-layout="edit"]').click();
    expect(find('#actionsMenuBtn').parentElement.hidden).toBe(false);
    expect(find('#genomeToolbar').dataset.spacing).toBe('roomy');
    find('[data-layout="reset"]').click();
    expect(manager.settings).toMatchObject({
      genomeToolbarIconsOnly: false,
      compactMode: true,
      genomeToolbarLayout: {},
    });
    expect(find('#genomeToolbar').dataset.spacing).toBe('normal');
  });

  it('normalizes imported layouts and applies them to late ChatBox controls', () => {
    manager.settings.genomeToolbarLayout = {
      order: ['chat', 'cli', 'cli', 'obsolete'],
      hidden: ['chat', 'customize'],
      spacing: 'bad',
    };
    const chat = document.createElement('div');
    chat.dataset.control = 'chat';
    find('#genomeToolbar').append(chat);
    manager.toolbar.apply();
    expect(chat.hidden).toBe(true);
    expect(chat.nextElementSibling.dataset.control).toBe('cli');
    expect(find('#genomeToolbar').lastElementChild.contains(find('#customizeGenomeToolbar'))).toBe(true);
    expect(manager.toolbar.layout.order).toHaveLength(Object.keys(window.GenomeToolbar.controls).length);
    expect(manager.toolbar.layout.spacing).toBe('normal');
  });

  it('defaults to the Apple SF Soft Duotone preset and switches presets, stroke, fill, and individual icon variants live', () => {
    expect(manager.toolbar.iconStyle).toEqual({
      bannerLogo: 'original',
      preset: 'sf',
      stroke: 1.6,
      duotone: 0.12,
      variants: window.GenomeToolbar.ICON_PRESETS.sf.variants,
    });
    expect(document.documentElement.style.getPropertyValue('--app-icon-stroke')).toBe('1.6');
    expect(document.documentElement.style.getPropertyValue('--app-icon-duotone')).toBe('0.12');
    expect(find('[data-icon-preset="sf"]').getAttribute('aria-pressed')).toBe('true');

    // Switch to Molecular Bio preset and confirm toolbar + mirrored plasmid reset + settings preview stay in sync
    find('[data-icon-preset="bio"]').click();
    expect(manager.toolbar.iconStyle.preset).toBe('bio');
    expect(find('[data-icon-preset="bio"]').getAttribute('aria-pressed')).toBe('true');
    expect(find('#plasmidModeBtn > svg').innerHTML).toContain('M10 2.8v3.2');
    expect(find('#primerTrackBtn > svg').innerHTML).toBe(find('#togglePrimerSequenceBtn > svg').innerHTML);
    expect(find('#primerTrackBtn > svg').innerHTML).toBe(find('#plasmidLegendPrimers > svg').innerHTML);
    expect(find('#resetZoomBtn > svg').innerHTML).toBe(find('#plasmidMapReset > svg').innerHTML);
    expect(find('[data-key="tracks"] label > svg').isEqualNode(find('#toggleTracks > svg'))).toBe(true);

    // Customize stroke, fill, and an individual icon variant while keeping the disclosure open
    const disclosure = find('details.toolbar-icon-variants-disclosure');
    disclosure.open = true;
    find('[data-icon-stroke="1.25"]').click();
    find('[data-icon-duotone="0"]').click();
    find('[data-icon-group="cli"][data-icon-variant="V2"]').click();

    expect(find('details.toolbar-icon-variants-disclosure').open).toBe(true);
    expect(manager.toolbar.iconStyle).toMatchObject({
      preset: null,
      stroke: 1.25,
      duotone: 0,
      variants: expect.objectContaining({ cli: 'V2', plasmid: 'V2' }),
    });
    expect(document.documentElement.style.getPropertyValue('--app-icon-stroke')).toBe('1.25');
    expect(document.documentElement.style.getPropertyValue('--app-icon-duotone')).toBe('0');
    expect(find('#cliConsoleBtn > svg').innerHTML).toContain('M4.25 6.25');

    find('[data-layout="reset"]').click();
    expect(manager.toolbar.iconStyle).toMatchObject({ family: 'bio', stroke: 1.25, duotone: 0 });
    find('[data-icon-preset="sf"]').click();
    expect(manager.toolbar.iconStyle.preset).toBe('sf');
    expect(document.documentElement.style.getPropertyValue('--app-icon-stroke')).toBe('1.6');
    expect(document.documentElement.style.getPropertyValue('--app-icon-duotone')).toBe('0.12');
    expect(find('#plasmidModeBtn > svg').innerHTML).toContain('icon-arc-emphasis');
  });

  it('keeps the original banner mark until the user opts in, independently of presets', () => {
    const logo = find('#bannerLogo');
    expect(logo.classList.contains('app-logo-original')).toBe(true);
    expect(find('[data-banner-logo="original"]').getAttribute('aria-pressed')).toBe('true');
    find('[data-icon-preset="linear"]').click();
    expect(logo.classList.contains('app-logo-original')).toBe(true);
    find('[data-banner-logo="match"]').click();
    expect(logo.classList.contains('app-logo-original')).toBe(false);
    find('[data-icon-preset="bio"]').click();
    find('[data-icon-stroke="1.25"]').click();
    expect(manager.settings.iconStyle.bannerLogo).toBe('match');
    expect(find('[data-banner-logo="match"]').getAttribute('aria-pressed')).toBe('true');
    find('[data-banner-logo="original"]').click();
    expect(manager.toolbar.iconStyle.stroke).toBe(1.25);
    expect(logo.classList.contains('app-logo-original')).toBe(true);
    expect(window.GenomeToolbar.normalizeIconStyle({ bannerLogo: 'invalid' }).bannerLogo).toBe('original');
  });

  it('styles all four view layouts and mirrors each one in the icon editor', () => {
    const controls = [...document.querySelectorAll('#viewerLayouts button')];
    expect(controls).toHaveLength(4);
    for (const variant of ['V2', 'V3', 'V1']) {
      const selector = `[data-icon-group="layouts"][data-icon-variant="${variant}"]`;
      find(selector).click();
      const previews = find(selector).querySelectorAll('svg');
      expect(previews).toHaveLength(4);
      controls.forEach((button, i) => {
        const icon = button.querySelector('svg.genome-toolbar-icon');
        expect(icon.querySelector('.icon-duo')).toBeTruthy();
        expect(icon.innerHTML).toBe(previews[i].innerHTML);
        expect(icon.hasAttribute('stroke-width')).toBe(false);
        expect(icon.querySelector('[fill="currentColor"]')).toBeNull();
      });
    }
    find('[data-icon-preset="linear"]').click();
    expect(manager.toolbar.iconStyle.variants.layouts).toBe('V2');
  });

  it('covers built-in icon names including citation toolbar buttons', () => {
    const names = new Set(Object.keys(window.appIconPaths).join(' ').split(' '));
    const modifiers = new Set(['solid', 'regular', 'spin', 'flip-horizontal', 'primary-color', 'secondary-color']);
    const missing = new Set();
    for (const file of fs.readdirSync('src', { recursive: true })) {
      if (!/\.(html|js)$/.test(file) || file.endsWith('.min.js') || /(^|[\\/])vendor[\\/]/.test(file)) continue;
      const source = fs.readFileSync('src/' + file, 'utf8');
      for (const [, name] of source.matchAll(/\bfa-([a-z0-9-]+)/g)) {
        if (!names.has(name) && !modifiers.has(name) && name !== 'github' && !name.endsWith('-')) missing.add(name);
      }
      if (file.endsWith('CitationToolbar.js')) {
        for (const [, name] of source.matchAll(/button\('[^']+', '([^']+)'/g)) {
          if (!names.has(name)) missing.add(name);
        }
      }
    }
    expect([...missing]).toEqual([]);
  });

  it('provides masks for CSS-only controls and covers every main window button SVG', () => {
    const masks = document.querySelector('#app-icon-styles').textContent;
    for (const file of ['forms.css', 'themes/professional.css', 'legacy/04-chatbox.css']) {
      const css = fs.readFileSync('src/renderer/css/' + file, 'utf8');
      for (const [, variable] of css.matchAll(/var\((--app-icon-[a-z-]+)\)/g)) {
        expect(masks).toContain(variable + ':url(');
      }
    }
    const unstyled = page.querySelectorAll('button svg:not(.genome-toolbar-icon, .sequence-toolbar-icon)');
    expect([...unstyled]).toEqual([]);
  });

  it('keeps style controls separate and migrates old preferences on layout reset', () => {
    expect(find('#toolbar-tab [data-icon-preset]')).toBeNull();
    expect(find('#icons-tab [data-icon-preset]')).toBeTruthy();
    manager.settings.genomeToolbarLayout = { iconStyle: { preset: 'linear' } };
    manager.toolbar.apply();
    find('[data-layout="reset"]').click();
    expect(manager.settings.genomeToolbarLayout).toEqual({});
    expect(manager.settings.iconStyle.preset).toBe('linear');
    expect(manager.configManager.set).toHaveBeenCalledWith('generalSettings.iconStyle', manager.settings.iconStyle);
  });

  it('loads the shared icon assets in every window that uses the icon font', () => {
    for (const dir of ['src', 'src/renderer']) {
      for (const name of fs.readdirSync(dir).filter(file => file.endsWith('.html'))) {
        const html = fs.readFileSync(dir + '/' + name, 'utf8');
        if (!html.includes('vendor/fontawesome/css/all.min.css')) continue;
        const prefix = dir === 'src' ? 'renderer/' : '';
        const assets = html.indexOf('src="' + prefix + 'vendor/lucide/app-icons.js"');
        expect(assets, name).toBeGreaterThan(0);
        expect(html.indexOf('src="' + prefix + 'modules/AppIcons.js"'), name).toBeGreaterThan(assets);
      }
    }
  });

  it('updates app-wide masks and restores the same style in other windows', () => {
    const sheet = document.getElementById('app-icon-styles');
    const initial = sheet.textContent;
    expect(initial).toContain('.fa-gear::before');
    expect(initial).toContain('.fa-robot::before');
    expect(initial).not.toContain('.fa-github::before');
    find('[data-icon-preset="bio"]').click();
    expect(sheet.textContent).not.toBe(initial);
    const key = '_appIconStyleHint';
    const newValue = localStorage.getItem(key);
    expect(JSON.parse(newValue).preset).toBe('bio');
    find('[data-icon-preset="precision"]').click();
    expect(document.documentElement.style.getPropertyValue('--app-icon-duotone')).toBe('0');
    window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
    expect(document.documentElement.style.getPropertyValue('--app-icon-duotone')).toBe('0.12');
  });

  it('normalizes invalid imported iconStyle settings safely back to defaults', () => {
    manager.settings.genomeToolbarLayout = {
      iconStyle: {
        preset: 'nonexistent',
        stroke: 99,
        duotone: -1,
        variants: { plasmid: 'V99', cli: 'V2' },
      },
    };
    manager.toolbar.apply();
    expect(manager.toolbar.iconStyle).toEqual({
      bannerLogo: 'original',
      preset: null,
      stroke: 1.6,
      duotone: 0.12,
      variants: {
        ...window.GenomeToolbar.ICON_PRESETS.sf.variants,
        cli: 'V2',
      },
    });
  });
});
