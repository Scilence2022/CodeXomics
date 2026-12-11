/**
 * Restriction Enzyme / DNA Marker browsers: resizable floating windows.
 *
 * Both dialogs are constructed lazily and may exist before the async-loaded
 * ResizableModalManager, so resizability must be registered on first open,
 * while the dialog is visible, and never twice.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../src/renderer/modules/RestrictionEnzymeBrowser.js';
import '../../src/renderer/modules/DNAMarkerBrowser.js';
import '../../src/renderer/modules/ResizableModalManager.js';

afterEach(() => {
  delete window.resizableModalManager;
  document.body.innerHTML = '';
});

function createBrowser(Browser) {
  const browser = new Browser();
  browser.dialog.show = function () {
    this.open = true;
  };
  return browser;
}

describe('catalog browser resizable windows', () => {
  for (const [Browser, modalId] of [
    [window.RestrictionEnzymeBrowser, '#enzymeBrowserModal'],
    [window.DNAMarkerBrowser, '#dnaMarkerBrowserModal'],
  ]) {
    it(`${Browser.name} ships a resizable content with all eight resize handles`, () => {
      const { dialog } = createBrowser(Browser);
      const content = dialog.querySelector('.modal-content');
      expect(content.classList.contains('resizable')).toBe(true);
      for (const dir of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) {
        expect(content.querySelector(`.resize-handle-${dir}`)).not.toBeNull();
      }
    });

    it(`${Browser.name} registers resizing on first open, exactly once`, () => {
      const makeResizable = vi.fn();
      window.resizableModalManager = { makeResizable };
      const browser = createBrowser(Browser);
      browser.open();
      browser.open();
      expect(makeResizable).toHaveBeenCalledExactlyOnceWith(modalId);
    });
  }

  it('ResizableModalManager accepts both browser dialogs', () => {
    const resizer = new window.ResizableModalManager();
    for (const Browser of [window.RestrictionEnzymeBrowser, window.DNAMarkerBrowser]) {
      const { dialog } = createBrowser(Browser);
      const content = dialog.querySelector('.modal-content');
      resizer.makeResizable(`#${dialog.id}`);
      expect(content.hasAttribute('data-initial-inline-width')).toBe(true);
      expect(content.style.getPropertyPriority('max-width')).toBe('important');
    }
  });
});
