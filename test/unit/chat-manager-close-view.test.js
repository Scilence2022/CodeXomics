import ChatManager from '../../src/renderer/modules/ChatManager.js';
import { afterEach, describe, it, expect, vi } from 'vitest';

describe('ChatManager closeView', () => {
  afterEach(() => vi.unstubAllGlobals());

  function setup(activeViewId) {
    const viewManager = {
      activeViewId,
      views: new Map([
        ['a', {}],
        ['b', {}],
      ]),
      viewStates: new Map([['b', { title: 'Second' }]]),
      closeView: vi.fn(),
    };
    vi.stubGlobal('genomeBrowser', { viewManager });
    return viewManager;
  }

  it('defaults to the active view and returns the view title', async () => {
    const views = setup('b');
    const result = await ChatManager.prototype.closeView();
    expect(views.closeView).toHaveBeenCalledWith('b');
    expect(result).toMatchObject({ success: true, closed_view_id: 'b', closed_view_title: 'Second' });
  });

  it('reports the missing selection without closing any views', async () => {
    const views = setup(null);
    const result = await ChatManager.prototype.closeView({});
    expect(result).toMatchObject({ success: false, error: 'No active view to close' });
    expect(views.closeView).not.toHaveBeenCalled();
  });
});
