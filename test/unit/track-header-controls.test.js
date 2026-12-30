import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import TrackRenderer from '../../src/renderer/modules/TrackRenderer.js';

function createGenomeBrowser() {
  return {
    currentChromosome: 'chr1',
    currentSequence: { chr1: 'ACGT' },
    configManager: {
      get: vi.fn(() => ({})),
      set: vi.fn(),
      saveConfig: vi.fn(),
    },
    navigationManager: {
      updateAlignedReadsTrackOnly: vi.fn(),
    },
  };
}

describe('Track header controls', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('gives every generated track-title-bar button a visible hint and accessible name', () => {
    const renderer = new TrackRenderer(createGenomeBrowser());

    Object.entries(renderer.trackConfig).forEach(([trackType, config]) => {
      const header = renderer.createTrackHeader(config.header, trackType);
      expect(header.querySelector('.track-hide-header-btn .fa-chevron-up')).toBeTruthy();
      const buttons = header.querySelectorAll('button');

      expect(buttons.length, `${trackType} should expose header controls`).toBeGreaterThan(0);
      buttons.forEach(button => {
        expect(button.title, `${trackType} button should keep a native hint`).not.toBe('');
        expect(button.dataset.tooltip, `${trackType} button should expose a visible tooltip`).toBe(button.title);
        expect(button.getAttribute('aria-label'), `${trackType} button should have an accessible name`).toBe(
          button.title
        );
      });
    });
  });

  it('hides only the header and restores it with the opposite chevron', () => {
    const renderer = new TrackRenderer(createGenomeBrowser());
    const track = document.createElement('div');
    track.className = 'reads-track';
    const header = renderer.createTrackHeader('Reads', 'reads');
    track.append(header);
    header.querySelector('.track-hide-header-btn').click();
    expect(header.style.display).toBe('none');
    expect(track.style.display).toBe('');
    track.querySelector('.floating-header-btn .fa-chevron-down').click();
    expect(header.style.display).toBe('');
    expect(header.querySelector('.track-hide-header-btn .fa-chevron-up')).toBeTruthy();
    expect(track.querySelector('.floating-header-btn')).toBeNull();
  });

  function renderGenes() {
    document.body.innerHTML = '<select id="chromosomeSelect"><option>chr1</option></select><main></main>';
    const browser = createGenomeBrowser();
    browser.currentSequence.chr1 = 'AAAAAGAATTCAAAAA';
    browser.currentAnnotations = {};
    browser.makeDraggable = vi.fn();
    browser.detectOperons = () => [];
    const renderer = new TrackRenderer(browser);
    renderer.getCurrentViewport = () => ({ start: 0, end: browser.currentSequence.chr1.length });
    const container = document.querySelector('main');
    browser.displayGenomeView = chromosome => container.replaceChildren(renderer.createGeneTrack(chromosome));
    browser.displayGenomeView('chr1');

    return { renderer, container };
  }

  it('toggles the reference sequence and its saved gene setting across redraws', () => {
    const { renderer, container } = renderGenes();
    const reference = () => container.querySelector('.track-reference-sequence-btn');
    expect(reference().title).toBe('Show reference sequence');
    for (const visible of [true, false]) {
      reference().click();
      expect(renderer.getTrackSettings('genes').showSequence).toBe(visible);
      expect(reference().getAttribute('aria-pressed')).toBe(String(visible));
      expect(reference().classList.contains('active')).toBe(visible);
      expect(reference().title).toBe(visible ? 'Hide reference sequence' : 'Show reference sequence');
      expect(Boolean(container.querySelector('.genes-sequence-visualization'))).toBe(visible);
    }
  });

  it('redraws restriction sites and the scissors button on each click without navigation', () => {
    const { container } = renderGenes();
    const scissors = () => container.querySelector('.track-restriction-btn');
    expect(scissors().getAttribute('aria-pressed')).toBe('false');
    for (const visible of [true, false]) {
      scissors().click();
      expect(scissors().classList.contains('active')).toBe(visible);
      expect(scissors().getAttribute('aria-pressed')).toBe(String(visible));
      const marker = container.querySelector('.genes-restriction-site[data-enzyme="EcoRI"]');
      expect(Boolean(marker)).toBe(visible);
    }
  });

  it('labels the third reads control clearly and persists its per-track visibility', () => {
    const genomeBrowser = createGenomeBrowser();
    const renderer = new TrackRenderer(genomeBrowser);
    const track = document.createElement('div');
    track.className = 'reads-track';
    track.dataset.fileId = 'bam-1';
    track.appendChild(renderer.createTrackHeader('sample.bam', 'reads', 'bam-1'));
    document.body.appendChild(track);
    vi.stubGlobal('requestAnimationFrame', callback => {
      callback();
      return 1;
    });

    const readsButton = track.querySelector('.track-reads-toggle-btn[data-toggle-type="readsReads"]');
    expect(readsButton.title).toContain('coverage and reference remain visible');
    expect(readsButton.getAttribute('aria-pressed')).toBe('true');

    readsButton.click();

    expect(renderer.getTrackSettings('reads', 'bam-1').showReads).toBe(false);
    expect(readsButton.getAttribute('aria-pressed')).toBe('false');
    expect(readsButton.dataset.tooltip).toBe('Show aligned reads');
    expect(genomeBrowser.navigationManager.updateAlignedReadsTrackOnly).toHaveBeenCalledWith('chr1', 'ACGT');
  });

  it('does not render read rows in the dense scroll layout when reads are hidden', () => {
    const renderer = new TrackRenderer(createGenomeBrowser());
    renderer.ensureReadsScrollDragHandlers = vi.fn();
    renderer.renderVisibleRows = vi.fn();
    const trackContent = document.createElement('div');

    renderer.createScrollableReadsTrack(
      trackContent,
      [[{ id: 'read-1' }]],
      { start: 0, end: 100 },
      {
        readHeight: 4,
        rowSpacing: 2,
        topPadding: 75,
        bottomPadding: 10,
        trackHeight: 150,
      },
      { showReads: false, renderingMode: 'canvas' }
    );

    expect(trackContent.style.height).toBe('150px');
    expect(trackContent.querySelector('.reads-scroll-container')).toBeNull();
    expect(renderer.renderVisibleRows).not.toHaveBeenCalled();
    expect(renderer.ensureReadsScrollDragHandlers).not.toHaveBeenCalled();
  });

  it('builds the static bottom-sequence title-bar buttons as genome toolbar sections', () => {
    const html = fs.readFileSync(path.join(process.cwd(), 'src/renderer/index.html'), 'utf8');
    const fixture = document.createElement('div');
    fixture.innerHTML = html;

    const buttons = fixture.querySelectorAll('.sequence-controls .genome-toolbar-button');
    expect([...buttons].map(button => button.id)).toEqual([
      'toggleSequenceToolbarDisplay',
      'toggleProteinSequenceBtn',
      'togglePrimerSequenceBtn',
      'toggleRestrictionSequenceBtn',
      'sequenceRestrictionMenuBtn',
      'toggleComplementaryStrandBtn',
      'toggleSequenceCopyFormatBtn',
      'sequenceSettingsBtn',
      'toggleDirectEditBtn',
      'copySequenceHeaderBtn',
      'toggleSequenceDockBtn',
      'toggleSequenceCollapseBtn',
    ]);
    const toggles = [
      'toggleProteinSequenceBtn',
      'togglePrimerSequenceBtn',
      'toggleRestrictionSequenceBtn',
      'toggleComplementaryStrandBtn',
      'toggleSequenceCopyFormatBtn',
      'toggleSequenceToolbarDisplay',
      'toggleDirectEditBtn',
    ];
    buttons.forEach(button => {
      expect(button.parentElement.classList.contains('toolbar-section')).toBe(true);
      expect(button.getAttribute('data-tooltip')).toBe(button.title);
      expect(button.getAttribute('aria-label')).toBe(button.title);
      expect(button.getAttribute('aria-pressed')).toBe(toggles.includes(button.id) ? 'false' : null);
    });
  });

  it('gives each static sequence toolbar button a distinct, meaningful icon', () => {
    const html = fs.readFileSync(path.join(process.cwd(), 'src/renderer/index.html'), 'utf8');
    const fixture = document.createElement('div');
    fixture.innerHTML = html;

    const icons = [...fixture.querySelectorAll('.sequence-controls .genome-toolbar-button > :is(i, svg)')].map(
      icon => icon.querySelector('path')?.getAttribute('d') || icon.className.replace('fas ', '')
    );
    expect(icons).toEqual([
      'fa-compress',
      'M3.2 14 8.5 5 13.5 15 16.8 8',
      'M2 6h13m-3-3 3 3-3 3M2 15h16M5 11v4m4-4v4m4-4v4m4-4v4',
      'fa-cut',
      'fa-caret-down',
      'M2 6h16m-3-3 3 3-3 3M18 14H2m3-3-3 3 3 3M7 6v8m3-8v8m3-8v8',
      'fa-align-left',
      'fa-cog',
      'fa-pen-to-square',
      'fa-copy',
      'fa-table-columns',
      'fa-chevron-down',
    ]);
    expect(new Set(icons).size).toBe(icons.length);
  });
});
