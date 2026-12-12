import { afterEach, describe, expect, it, vi } from 'vitest';
import TrackStateManager from '../../src/renderer/modules/browser/TrackStateManager.js';

describe('track state across tab changes', () => {
  afterEach(() => localStorage.removeItem('genomeViewer_trackState'));

  it('follows the active tab and maps DOM track names to the persisted keys', () => {
    const tab = { trackSizes: { genes: '42px' }, trackOrder: ['genes', 'variants'] };
    const tabManager = { getCurrentTabState: vi.fn(() => tab), onTrackSizeChanged: vi.fn() };
    const state = new TrackStateManager({ tabManager });
    expect(state.getTrackSize('gene')).toBe('42px');
    state.getTrackOrder().reverse();
    expect(tab.trackOrder).toEqual(['genes', 'variants']);
    tabManager.getCurrentTabState.mockReturnValue({ trackSizes: { genes: '80px' }, trackOrder: ['variants', 'genes'] });
    expect(state.getTrackSize('gene')).toBe('80px');
    expect(state.getTrackOrder()).toEqual(['variants', 'genes']);
    state.saveTrackSize('variant', '30px');
    expect(tabManager.onTrackSizeChanged).toHaveBeenCalledWith('variants', '30px');
  });

  it('restores layout without a tab manager and clears the saved layout on reset', () => {
    const first = new TrackStateManager({});
    first.saveTrackOrder(['variants', 'genes']);
    first.saveTrackSize('gene', '54px');
    const restored = new TrackStateManager({});
    const container = document.createElement('div');
    container.innerHTML =
      '<div class="gene-track"><div class="track-content"></div></div><div class="variant-track"></div>';
    restored.applyTrackOrder(container);
    restored.applyTrackSizes(container);
    expect(container.firstElementChild.className).toBe('variant-track');
    expect(container.querySelector('.track-content').style.height).toBe('54px');
    restored.clearState();
    expect(new TrackStateManager({}).getTrackOrder()).toEqual([]);
    expect(restored.getTrackSize('gene')).toBeNull();
  });
});
