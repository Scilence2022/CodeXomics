import { describe, expect, it, vi } from 'vitest';
import NavigationManager from '../../src/renderer/modules/NavigationManager.js';

describe('aligned reads redraw', () => {
  it('cancels a superseded BAM render and keeps the latest content when the old work returns late', async () => {
    const bamFile = { metadata: { id: 'sample' } };
    let finishPrevious;
    let previousSignal;
    const createSingleReadsTrackContent = vi
      .fn()
      .mockImplementationOnce((_chromosome, _file, _viewport, signal) => {
        previousSignal = signal;
        return new Promise(resolve => {
          finishPrevious = resolve;
        });
      })
      .mockImplementation(async (_chromosome, _file, viewport) => {
        const content = document.createElement('div');
        content.className = 'track-content';
        content.textContent = `Range ${viewport.start}–${viewport.end}`;
        return content;
      });

    const track = document.createElement('div');
    track.className = 'reads-track';
    track.dataset.fileId = bamFile.metadata.id;
    const content = document.createElement('div');
    content.className = 'track-content';
    track.appendChild(content);
    document.body.appendChild(track);

    const navigation = Object.assign(Object.create(NavigationManager.prototype), {
      genomeBrowser: {
        currentChromosome: 'chr1',
        currentPosition: { start: 0, end: 100 },
        multiFileManager: { getBamFiles: () => [bamFile] },
        trackRenderer: { createSingleReadsTrackContent },
      },
    });

    try {
      const previous = navigation.updateAlignedReadsTrackOnly('chr1');
      navigation.genomeBrowser.currentPosition = { start: 50, end: 100 };
      await navigation.updateAlignedReadsTrackOnly('chr1');
      expect(previousSignal.aborted).toBe(true);

      const stale = document.createElement('span');
      stale.textContent = 'Obsolete range';
      finishPrevious(stale);
      await previous;
      expect(content.textContent).toBe('Range 50–100');

      navigation.genomeBrowser.currentPosition = { start: 70, end: 100 };
      await navigation.updateAlignedReadsTrackOnly('chr1');
      expect(createSingleReadsTrackContent).toHaveBeenCalledTimes(3);
      expect(content.textContent).toBe('Range 70–100');
    } finally {
      track.remove();
    }
  });

  it('updates docked sequence panel, single-line sequence track, and coordinate ruler during wheel-zoom partial redraw', () => {
    const container = document.createElement('div');
    container.innerHTML = `
      <div class="coordinate-ruler-bar">old-ruler</div>
      <div class="sequence-line-track">
        <div class="track-content">
          <div data-track-id="old-canvas-id">old-seq</div>
        </div>
      </div>
      <div class="reads-track">
        <div class="track-content">reads</div>
      </div>
    `;
    document.body.appendChild(container);

    const readsTrack = container.querySelector('.reads-track');
    Object.defineProperty(readsTrack, 'offsetParent', { configurable: true, value: document.body });

    const cleanupCanvasRenderer = vi.fn();
    const createCoordinateRulerBar = vi.fn(chr => {
      const bar = document.createElement('div');
      bar.className = 'coordinate-ruler-bar';
      bar.textContent = `ruler:${chr}:200-400`;
      return bar;
    });
    const createSequenceLineTrack = vi.fn((chr, seq) => {
      const track = document.createElement('div');
      track.className = 'sequence-line-track';
      const content = document.createElement('div');
      content.className = 'track-content';
      const inner = document.createElement('div');
      inner.setAttribute('data-track-id', 'new-canvas-id');
      inner.textContent = `seq:${chr}:${seq.length}`;
      content.appendChild(inner);
      track.appendChild(content);
      return track;
    });
    const handleBottomSequencePanel = vi.fn();
    const renderHighlights = vi.fn();

    const navigation = Object.assign(Object.create(NavigationManager.prototype), {
      alignedReadsRedrawTimeout: null,
      alignedReadsRedraw: null,
      genomeBrowser: {
        currentChromosome: 'chr1',
        currentPosition: { start: 200, end: 400 },
        lastRenderedPosition: { start: 0, end: 1000 },
        genomeViewRenderController: null,
        handleBottomSequencePanel,
        highlightManager: { renderHighlights },
        trackRenderer: {
          cleanupCanvasRenderer,
          createCoordinateRulerBar,
          createSequenceLineTrack,
        },
      },
    });

    vi.useFakeTimers();
    try {
      navigation.handleAlignedReadsZoom('chr1', 'ACGT'.repeat(250));

      expect(handleBottomSequencePanel).toHaveBeenCalledTimes(1);
      expect(handleBottomSequencePanel).toHaveBeenCalledWith('chr1', 'ACGT'.repeat(250));
      expect(cleanupCanvasRenderer).toHaveBeenCalledWith('old-canvas-id');
      expect(createSequenceLineTrack).toHaveBeenCalledTimes(1);
      expect(container.querySelector('.sequence-line-track .track-content').textContent).toBe('seq:chr1:1000');
      expect(container.querySelector('.coordinate-ruler-bar').textContent).toBe('ruler:chr1:200-400');
      expect(navigation.genomeBrowser.lastRenderedPosition).toEqual({ start: 200, end: 400 });
      expect(renderHighlights).toHaveBeenCalledTimes(1);
    } finally {
      navigation.cancelAlignedReadsRedraw();
      vi.useRealTimers();
      container.remove();
    }
  });
});
