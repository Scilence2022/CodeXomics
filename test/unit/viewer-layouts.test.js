import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const UIManager = require('../../src/renderer/modules/UIManager.js');
const SequenceUtils = require('../../src/renderer/modules/SequenceUtils.js');
const SidebarControls = require('../../src/renderer/modules/browser/SidebarControls.js');
const page = new DOMParser().parseFromString(fs.readFileSync('src/renderer/index.html', 'utf8'), 'text/html');
const preset = (view, dock) => document.querySelector(`#viewerLayouts [data-view="${view}"][data-dock="${dock}"]`);
let browser;
let ui;

beforeEach(() => {
  document.body.innerHTML =
    page.getElementById('viewerLayouts').outerHTML +
    `
    <select id="chromosomeSelect"><option>record</option></select>
    <div id="viewerContainer"><div id="splitter"></div>
      <div id="sequenceDisplaySection" class="collapsed"><div id="sequenceDisplay" class="collapsed"></div></div>
    </div>`;
  vi.stubGlobal('SidebarControls', SidebarControls);
  browser = {
    currentChromosome: 'record',
    currentSequence: { record: 'ACGT' },
    configManager: new Map(),
    visibleTracks: new Set(['gc']),
    trackVisibility: {},
    updateTrackVisibilityUI: () => SidebarControls.updateTrackVisibilityUI(browser),
    displayGenomeView: vi.fn(),
    plasmidView: {
      available: true,
      active: false,
      setOpen(open) {
        this.active = open;
        return open;
      },
    },
  };
  ui = browser.uiManager = Object.assign(Object.create(UIManager.prototype), { genomeBrowser: browser });
  browser.sequenceUtils = Object.assign(Object.create(SequenceUtils.prototype), { genomeBrowser: browser });
  ui.initializeSplitter();
  ui.updateSequencePanelLayout();
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it('switches all four layouts, restores hidden tracks and follows manual dock changes', async () => {
  for (const view of ['plasmid', 'genes']) {
    for (const dock of ['right', 'bottom']) {
      const button = preset(view, dock);
      button.click();
      await Promise.resolve();
      expect(browser.plasmidView.active).toBe(view === 'plasmid');
      expect(document.getElementById('viewerContainer').dataset.sequenceDock).toBe(dock);
      expect(document.getElementById('splitter').style.display).toBe('flex');
      expect([...document.querySelectorAll('[aria-pressed="true"]')]).toEqual([button]);
      if (view === 'plasmid') expect(browser.visibleTracks).toEqual(new Set(['gc']));
    }
  }
  expect(browser.visibleTracks).toEqual(new Set(['gc', 'sequence', 'genes']));
  expect(browser.trackVisibility).toMatchObject({ genes: true, sequence: true });
  await ui.setSequencePanelDock('right');
  expect(preset('genes', 'right').getAttribute('aria-pressed')).toBe('true');
  browser.sequenceUtils.toggleSequenceTrackCollapse(true);
  expect(document.querySelector('[aria-pressed="true"]')).toBeNull();
});

it('leaves the panel alone when map opening is cancelled or unavailable', async () => {
  browser.plasmidView.setOpen = vi.fn(() => false);
  await ui.applyViewerLayout('plasmid', 'right');
  expect(browser.plasmidView.setOpen).toHaveBeenCalledWith(true, { interactive: true });
  expect(browser.configManager.size).toBe(0);
  expect(document.getElementById('sequenceDisplaySection').classList.contains('collapsed')).toBe(true);
  browser.plasmidView.available = false;
  ui.updateSequencePanelLayout();
  expect(preset('plasmid', 'right').disabled).toBe(true);
  expect(preset('genes', 'right').disabled).toBe(false);
});
