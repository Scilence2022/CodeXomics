import ChatManager from '../../src/renderer/modules/ChatManager.js';
import { afterEach, describe, it, expect, vi } from 'vitest';

describe('ChatManager closeTab', () => {
  afterEach(() => vi.unstubAllGlobals());

  function setup(activeTabId) {
    const tabManager = {
      activeTabId,
      tabs: new Map([
        ['a', {}],
        ['b', {}],
      ]),
      tabStates: new Map([['b', { title: 'Second' }]]),
      closeTab: vi.fn(),
    };
    vi.stubGlobal('genomeBrowser', { tabManager });
    return tabManager;
  }

  it('defaults to the active tab and returns the tab title', async () => {
    const tabs = setup('b');
    const result = await ChatManager.prototype.closeTab();
    expect(tabs.closeTab).toHaveBeenCalledWith('b');
    expect(result).toMatchObject({ success: true, closed_tab_id: 'b', closed_tab_title: 'Second' });
  });

  it('reports the missing selection without closing any tabs', async () => {
    const tabs = setup(null);
    const result = await ChatManager.prototype.closeTab({});
    expect(result).toMatchObject({ success: false, error: 'No active tab to close' });
    expect(tabs.closeTab).not.toHaveBeenCalled();
  });
});
