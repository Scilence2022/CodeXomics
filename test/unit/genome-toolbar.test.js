import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import '../../src/renderer/modules/SettingsCenter.js';
import GeneralSettingsManager from '../../src/renderer/modules/GeneralSettingsManager.js';
import '../../src/renderer/modules/GenomeToolbar.js';

const page = new DOMParser().parseFromString(fs.readFileSync('src/renderer/index.html', 'utf8'), 'text/html');
const find = selector => document.querySelector(selector);
let manager;
beforeEach(() => {
  document.body.innerHTML = ['genomeToolbar', 'toolbar-tab', 'advancedSearchBtn', 'plasmidMapReset']
    .map(id => page.getElementById(id).outerHTML)
    .join('');
  manager = new GeneralSettingsManager({ set: vi.fn(), saveConfig: vi.fn() });
  manager.toolbar = new window.GenomeToolbar(manager);
  manager.toolbar.apply();
});
afterEach(() => {
  document.body.replaceChildren();
  document.body.className = '';
  document.documentElement.style.removeProperty('--genome-toolbar-icon-stroke');
  document.documentElement.style.removeProperty('--genome-toolbar-icon-duotone');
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
    expect(manager.toolbar.layout.iconStyle).toEqual({
      preset: 'sf',
      stroke: 1.6,
      duotone: 0.12,
      variants: window.GenomeToolbar.ICON_PRESETS.sf.variants,
    });
    expect(document.documentElement.style.getPropertyValue('--genome-toolbar-icon-stroke')).toBe('1.6');
    expect(document.documentElement.style.getPropertyValue('--genome-toolbar-icon-duotone')).toBe('0.12');
    expect(find('[data-icon-preset="sf"]').getAttribute('aria-pressed')).toBe('true');

    // Switch to Molecular Bio preset and confirm toolbar + mirrored plasmid reset + settings preview stay in sync
    find('[data-icon-preset="bio"]').click();
    expect(manager.toolbar.layout.iconStyle.preset).toBe('bio');
    expect(find('[data-icon-preset="bio"]').getAttribute('aria-pressed')).toBe('true');
    expect(find('#plasmidModeBtn > svg').innerHTML).toContain('M10 2.8v3.2');
    expect(find('#resetZoomBtn > svg').innerHTML).toBe(find('#plasmidMapReset > svg').innerHTML);
    expect(find('[data-key="tracks"] label > svg').isEqualNode(find('#toggleTracks > svg'))).toBe(true);

    // Customize stroke, fill, and an individual icon variant while keeping the disclosure open
    const disclosure = find('details.toolbar-icon-variants-disclosure');
    disclosure.open = true;
    find('[data-icon-stroke="1.25"]').click();
    find('[data-icon-duotone="0"]').click();
    find('[data-icon-group="cli"][data-icon-variant="V2"]').click();

    expect(find('details.toolbar-icon-variants-disclosure').open).toBe(true);
    expect(manager.toolbar.layout.iconStyle).toMatchObject({
      preset: null,
      stroke: 1.25,
      duotone: 0,
      variants: expect.objectContaining({ cli: 'V2', plasmid: 'V2' }),
    });
    expect(document.documentElement.style.getPropertyValue('--genome-toolbar-icon-stroke')).toBe('1.25');
    expect(document.documentElement.style.getPropertyValue('--genome-toolbar-icon-duotone')).toBe('0');
    expect(find('#cliConsoleBtn > svg').innerHTML).toContain('M4.25 6.25');

    // Reset toolbar restores default Apple SF Soft Duotone preset
    find('[data-layout="reset"]').click();
    expect(manager.toolbar.layout.iconStyle.preset).toBe('sf');
    expect(document.documentElement.style.getPropertyValue('--genome-toolbar-icon-stroke')).toBe('1.6');
    expect(document.documentElement.style.getPropertyValue('--genome-toolbar-icon-duotone')).toBe('0.12');
    expect(find('#plasmidModeBtn > svg').innerHTML).toContain('icon-arc-emphasis');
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
    expect(manager.toolbar.layout.iconStyle).toEqual({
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
