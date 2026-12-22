/**
 * Main genome browser keyboard arrow-key navigation:
 * - ArrowLeft / ArrowRight: pan left / right
 * - ArrowUp / ArrowDown: zoom in / out
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const NavigationManager = require('../../src/renderer/modules/NavigationManager.js');

const SEQUENCE_LENGTH = 10000;
const managers = [];

function createNavigationManager({
  start = 2000,
  end = 4000,
  sequences,
  selectedChromosome = 'U00096',
  circularMode = false,
  plasmidActive = false,
} = {}) {
  document.body.innerHTML = `
    <select id="chromosomeSelect">
      <option value="${selectedChromosome}" selected></option>
    </select>
    <div class="genome-browser">
      <div class="tracks-container">
        <div class="track-content" id="trackContent"></div>
      </div>
    </div>
    <input id="searchInput" type="text" />
    <textarea id="notesInput"></textarea>
    <div id="editableDiv" contenteditable="true"></div>
    <div class="chat-panel"><div id="chatMessages" tabindex="0"></div></div>
    <aside class="sidebar"><div id="sidebarItem" tabindex="0"></div></aside>
    <div class="modal" id="blockingModal"></div>
    <div class="modal floating-tool-window show" id="floatingTool">
      <div id="floatingBody" tabindex="0"></div>
    </div>
  `;

  const genomeBrowser = {
    currentSequence: sequences ?? { U00096: 'A'.repeat(SEQUENCE_LENGTH) },
    currentPosition: { start, end },
    currentChromosome: selectedChromosome,
    plasmidView: { active: plasmidActive },
    updateStatistics: vi.fn(),
    displayGenomeView: vi.fn(),
    genomeNavigationBar: { update: vi.fn() },
    viewManager: { updateCurrentViewPosition: vi.fn() },
  };

  const nm = new NavigationManager(genomeBrowser);
  nm.circularMode = circularMode;
  managers.push(nm);
  return { nm, genomeBrowser };
}

function dispatchKey(key, { target = document.body, ...init } = {}) {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => {
  while (managers.length > 0) {
    managers.pop().destroy();
  }
  document.body.innerHTML = '';
});

describe('main interface keyboard arrow navigation', () => {
  it('pans left and right by 10% of the visible range with ArrowLeft and ArrowRight', () => {
    const { genomeBrowser } = createNavigationManager({ start: 2000, end: 4000 });

    const leftEvent = dispatchKey('ArrowLeft');
    expect(leftEvent.defaultPrevented).toBe(true);
    expect(genomeBrowser.currentPosition).toEqual({ start: 1800, end: 3800 });

    const rightEvent = dispatchKey('ArrowRight');
    expect(rightEvent.defaultPrevented).toBe(true);
    expect(genomeBrowser.currentPosition).toEqual({ start: 2000, end: 4000 });
  });

  it('clamps ArrowLeft and ArrowRight to sequence boundaries in linear mode', () => {
    const { genomeBrowser } = createNavigationManager({ start: 50, end: 2050 });

    dispatchKey('ArrowLeft');
    expect(genomeBrowser.currentPosition).toEqual({ start: 0, end: 2000 });

    genomeBrowser.displayGenomeView.mockClear();
    dispatchKey('ArrowLeft');
    expect(genomeBrowser.currentPosition).toEqual({ start: 0, end: 2000 });
    expect(genomeBrowser.displayGenomeView).not.toHaveBeenCalled();

    genomeBrowser.currentPosition = { start: 7950, end: 9950 };
    dispatchKey('ArrowRight');
    expect(genomeBrowser.currentPosition).toEqual({ start: 8000, end: 10000 });
  });

  it('wraps around sequence boundaries in circular mode', () => {
    const { genomeBrowser } = createNavigationManager({
      start: 50,
      end: 1050,
      circularMode: true,
    });

    dispatchKey('ArrowLeft');
    expect(genomeBrowser.currentPosition).toEqual({ start: 9950, end: 10950 });

    dispatchKey('ArrowRight');
    expect(genomeBrowser.currentPosition).toEqual({ start: 50, end: 1050 });
  });

  it('zooms in on ArrowUp and zooms out on ArrowDown', () => {
    const { genomeBrowser } = createNavigationManager({ start: 2000, end: 5000 });

    const upEvent = dispatchKey('ArrowUp');
    expect(upEvent.defaultPrevented).toBe(true);
    expect(genomeBrowser.currentPosition).toEqual({ start: 2500, end: 4500 });

    const downEvent = dispatchKey('ArrowDown');
    expect(downEvent.defaultPrevented).toBe(true);
    expect(genomeBrowser.currentPosition).toEqual({ start: 2000, end: 5000 });
  });

  it('ignores arrow keys when modifier keys are pressed', () => {
    const { genomeBrowser } = createNavigationManager({ start: 2000, end: 4000 });

    for (const modifier of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) {
      const event = dispatchKey('ArrowRight', modifier);
      expect(event.defaultPrevented).toBe(false);
    }

    expect(genomeBrowser.currentPosition).toEqual({ start: 2000, end: 4000 });
    expect(genomeBrowser.displayGenomeView).not.toHaveBeenCalled();
  });

  it('ignores arrow keys inside editable fields and selects', () => {
    const { genomeBrowser } = createNavigationManager({ start: 2000, end: 4000 });

    const targets = [
      document.getElementById('searchInput'),
      document.getElementById('notesInput'),
      document.getElementById('chromosomeSelect'),
      document.getElementById('editableDiv'),
    ];

    for (const target of targets) {
      const event = dispatchKey('ArrowUp', { target });
      expect(event.defaultPrevented).toBe(false);
    }

    expect(genomeBrowser.currentPosition).toEqual({ start: 2000, end: 4000 });
    expect(genomeBrowser.displayGenomeView).not.toHaveBeenCalled();
  });

  it('ignores arrow keys inside chat panel, sidebar, or floating tool windows, while still working on main canvas when a floating window is open', () => {
    const { genomeBrowser } = createNavigationManager({ start: 2000, end: 4000 });

    for (const id of ['chatMessages', 'sidebarItem', 'floatingBody']) {
      const event = dispatchKey('ArrowDown', { target: document.getElementById(id) });
      expect(event.defaultPrevented).toBe(false);
    }
    expect(genomeBrowser.displayGenomeView).not.toHaveBeenCalled();

    // Floating tool window is non-blocking, so arrow keys on the main area still work
    const mainEvent = dispatchKey('ArrowRight', { target: document.body });
    expect(mainEvent.defaultPrevented).toBe(true);
    expect(genomeBrowser.currentPosition).toEqual({ start: 2200, end: 4200 });
  });

  it('ignores arrow keys when a blocking modal or native dialog is open', () => {
    const { genomeBrowser } = createNavigationManager({ start: 2000, end: 4000 });
    const modal = document.getElementById('blockingModal');

    modal.classList.add('show');
    expect(dispatchKey('ArrowLeft').defaultPrevented).toBe(false);
    modal.classList.remove('show');

    modal.style.display = 'flex';
    expect(dispatchKey('ArrowUp').defaultPrevented).toBe(false);
    modal.style.display = 'none';

    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    document.body.appendChild(dialog);
    expect(dispatchKey('ArrowRight').defaultPrevented).toBe(false);

    expect(genomeBrowser.currentPosition).toEqual({ start: 2000, end: 4000 });
  });

  it('ignores arrow keys when PlasmidView is active or no sequence is loaded', () => {
    const { genomeBrowser } = createNavigationManager({
      start: 2000,
      end: 4000,
      plasmidActive: true,
    });

    expect(dispatchKey('ArrowUp').defaultPrevented).toBe(false);
    expect(genomeBrowser.displayGenomeView).not.toHaveBeenCalled();

    genomeBrowser.plasmidView.active = false;
    genomeBrowser.currentSequence = {};
    expect(dispatchKey('ArrowLeft').defaultPrevented).toBe(false);
    expect(genomeBrowser.displayGenomeView).not.toHaveBeenCalled();
  });

  it('does not double-fire when a focused draggable track handles arrow keys', () => {
    const { nm, genomeBrowser } = createNavigationManager({ start: 2000, end: 4000 });
    const track = document.getElementById('trackContent');

    // Calling makeDraggable twice should not stack duplicate listeners either
    nm.makeDraggable(track, 'U00096');
    nm.makeDraggable(track, 'U00096');

    dispatchKey('ArrowRight', { target: track });
    expect(genomeBrowser.currentPosition).toEqual({ start: 2200, end: 4200 });
    expect(genomeBrowser.displayGenomeView).toHaveBeenCalledTimes(1);

    dispatchKey('ArrowUp', { target: track });
    expect(genomeBrowser.displayGenomeView).toHaveBeenCalledTimes(2);
  });

  it('stops listening after destroy()', () => {
    const { nm, genomeBrowser } = createNavigationManager({ start: 2000, end: 4000 });

    nm.destroy();
    const event = dispatchKey('ArrowLeft');
    expect(event.defaultPrevented).toBe(false);
    expect(genomeBrowser.currentPosition).toEqual({ start: 2000, end: 4000 });
  });
});
