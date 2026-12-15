/**
 * "Operons in View" panel view independence.
 *
 * The panel sits in the shared sidebar, outside #genomeViewer. Before this was
 * tracked per view, switching views left the previous view's operons on screen
 * (always on a cached restore, which never re-renders the gene track), and
 * closing the panel in one view closed it in every view.
 */
import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import TrackRenderer from '../../src/renderer/modules/TrackRenderer.js';

function loadGenomeViewManagerClass() {
  const managerPath = path.join(process.cwd(), 'src/renderer/modules/GenomeViewManager.js');
  const content = fs.readFileSync(managerPath, 'utf-8');
  // eslint-disable-next-line no-new-func
  return new Function('window', `${content}; return GenomeViewManager;`)({});
}

function renderSidebar() {
  document.body.innerHTML = `
    <div id="sidebar">
      <div class="sidebar-section" id="operonsSection">
        <div id="operonsList" class="operons-list"></div>
      </div>
    </div>
  `;
}

function makeSetup() {
  const genomeBrowser = {
    operonColors: ['#e74c3c', '#3498db'],
    operonColorIndex: 0,
    operonColorMap: new Map(),
    assignOperonColor(name) {
      if (!this.operonColorMap.has(name)) {
        this.operonColorMap.set(name, this.operonColors[this.operonColorMap.size % this.operonColors.length]);
      }
      return this.operonColorMap.get(name);
    },
    uiManager: {
      showSidebarIfHidden: vi.fn(),
      checkAndHideSidebarIfAllPanelsClosed: vi.fn(),
    },
  };
  const renderer = new TrackRenderer(genomeBrowser);
  genomeBrowser.trackRenderer = renderer;

  const GenomeViewManager = loadGenomeViewManagerClass();
  const viewManager = Object.create(GenomeViewManager.prototype);
  viewManager.genomeBrowser = genomeBrowser;
  viewManager.viewStates = new Map([
    ['view-1', { id: 'view-1', sidebarPanels: {}, operonsInView: [] }],
    ['view-2', { id: 'view-2', sidebarPanels: {}, operonsInView: [] }],
  ]);
  viewManager.activeViewId = 'view-1';
  genomeBrowser.viewManager = viewManager;

  return { genomeBrowser, renderer, viewManager };
}

/** Simulate a view switch through the sidebar save/restore pair both restore paths use. */
function switchView(viewManager, toViewId) {
  viewManager.saveSidebarPanelStates(viewManager.viewStates.get(viewManager.activeViewId));
  viewManager.activeViewId = toViewId;
  viewManager.restoreSidebarPanelStates(viewManager.viewStates.get(toViewId));
}

function shownOperonNames() {
  return Array.from(document.querySelectorAll('#operonsList .operon-name')).map(el => el.textContent);
}

const OPERONS = [
  { name: 'lac_operon', start: 1000, end: 4000, strand: 1, genes: ['lacZ', 'lacY', 'lacA'] },
  { name: 'trp_operon', start: 90000, end: 96000, strand: -1, genes: ['trpE', 'trpD'] },
];

describe('Operons in View panel per view', () => {
  let setup;

  beforeEach(() => {
    renderSidebar();
    setup = makeSetup();
  });

  it('shows each view its own operons, even when the gene track is not re-rendered', () => {
    const { renderer, viewManager } = setup;

    renderer.updateOperonsPanel(OPERONS, new Set(['lac_operon']));
    switchView(viewManager, 'view-2');
    renderer.updateOperonsPanel(OPERONS, new Set(['trp_operon']));
    expect(shownOperonNames()).toEqual(['trp']);

    // Cached restore: nothing re-renders, the panel must come from view-1's state
    switchView(viewManager, 'view-1');
    expect(shownOperonNames()).toEqual(['lac']);
    expect(document.querySelector('#operonsList .operon-gene-count').textContent).toBe('3');

    switchView(viewManager, 'view-2');
    expect(shownOperonNames()).toEqual(['trp']);
    expect(document.querySelector('#operonsList .operon-details').textContent).toContain('(-)');
  });

  it('keeps the click-to-navigate handler on restored entries', () => {
    const { renderer, viewManager } = setup;
    renderer.navigateToOperon = vi.fn();

    renderer.updateOperonsPanel(OPERONS, new Set(['lac_operon']));
    switchView(viewManager, 'view-2');
    switchView(viewManager, 'view-1');

    document.querySelector('#operonsList .operon-item').click();
    expect(renderer.navigateToOperon).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'lac_operon', start: 1000, end: 4000 })
    );
  });

  it('shows the empty message for a view that has no operons yet', () => {
    const { renderer, viewManager } = setup;

    renderer.updateOperonsPanel(OPERONS, new Set(['lac_operon']));
    switchView(viewManager, 'view-2');
    expect(shownOperonNames()).toEqual([]);
    expect(document.querySelector('#operonsList .no-operons')).not.toBeNull();
  });

  it('closes the panel only in the view where it was closed', () => {
    const { viewManager } = setup;
    const panel = document.getElementById('operonsSection');

    // Both views have seen the panel open
    switchView(viewManager, 'view-2');
    switchView(viewManager, 'view-1');

    panel.style.display = 'none';
    switchView(viewManager, 'view-2');
    expect(panel.style.display).toBe('block');

    switchView(viewManager, 'view-1');
    expect(panel.style.display).toBe('none');
  });

  it('does not force the sidebar open just because the operons panel is shown', () => {
    const { viewManager, genomeBrowser } = setup;

    switchView(viewManager, 'view-2');
    expect(genomeBrowser.uiManager.showSidebarIfHidden).not.toHaveBeenCalled();
  });

  it('ignores the removed Navigation panel when restoring sidebar visibility from an older view', () => {
    const { viewManager, genomeBrowser } = setup;
    viewManager.viewStates.get('view-2').sidebarPanels.navigationSection = { visible: true };

    switchView(viewManager, 'view-2');

    expect(genomeBrowser.uiManager.showSidebarIfHidden).not.toHaveBeenCalled();
    expect(genomeBrowser.uiManager.checkAndHideSidebarIfAllPanelsClosed).toHaveBeenCalled();
  });

  it('leaves the panel visibility alone for view states saved before it was tracked', () => {
    const { viewManager } = setup;
    const panel = document.getElementById('operonsSection');
    panel.style.display = 'none';

    viewManager.restoreSidebarPanelStates({ id: 'legacy', sidebarPanels: {} });
    expect(panel.style.display).toBe('none');
  });
});
