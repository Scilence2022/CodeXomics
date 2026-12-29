import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const UIManager = require('../../src/renderer/modules/UIManager');
const GeneSelection = require('../../src/renderer/modules/browser/GeneSelection');
const ReadSelection = require('../../src/renderer/modules/browser/ReadSelection');
const BlastTrackRenderer = require('../../src/renderer/modules/tracks/BlastTrackRenderer');
const NotificationService = require('../../src/renderer/modules/core/NotificationService');

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('notification channels and icon hygiene', () => {
  it('UIManager.updateStatus supports string severity shorthand without silently dropping color', () => {
    document.body.innerHTML = '<div id="statusText">Ready</div>';
    const ui = new UIManager({ isSettingsDocument: true });

    ui.updateStatus('Failed to load file', 'error');
    const el = document.getElementById('statusText');
    expect(el.textContent).toBe('Failed to load file');
    expect(el.style.fontWeight).toBe('bold');
    expect(el.style.color).not.toBe('');
  });

  it('routes ambient gene and read selection feedback strictly to the bottom status bar', () => {
    const browser = {
      updateStatus: vi.fn(),
      showNotification: vi.fn(),
    };

    GeneSelection.showGeneSelectionFeedback(browser, { qualifiers: { gene: 'lacZ' }, type: 'CDS' });
    expect(browser.updateStatus).toHaveBeenCalledWith(
      'Selected gene: lacZ',
      expect.objectContaining({ highlight: true, restore: true })
    );
    expect(browser.showNotification).not.toHaveBeenCalled();

    browser.updateStatus.mockClear();
    ReadSelection.showReadSelectionFeedback(browser, { id: 'read_1', start: 100, end: 250 });
    expect(browser.updateStatus).toHaveBeenCalledWith(
      'Selected read: read_1 at 100-250',
      expect.objectContaining({ highlight: true, restore: true })
    );
    expect(browser.showNotification).not.toHaveBeenCalled();
  });

  it('promotes missing BLAST results warning to a top-right notification', () => {
    const trackRenderer = {
      genomeBrowser: {
        blastManager: null,
        showNotification: vi.fn(),
        updateStatus: vi.fn(),
      },
      refreshCurrentView: vi.fn(),
    };

    BlastTrackRenderer.toggleBlastTrack(trackRenderer, true);
    expect(trackRenderer.genomeBrowser.showNotification).toHaveBeenCalledWith('No BLAST results to display', 'warning');
    expect(trackRenderer.genomeBrowser.updateStatus).not.toHaveBeenCalled();
  });

  it('NotificationService strips leading duplicate checkmark and status emojis', () => {
    const ns = new NotificationService();
    const toast = ns.toast('✅ Settings saved successfully!', 'success', { duration: 0 });
    expect(toast.querySelector('.notification-icon').textContent).toBe('✓');
    expect(toast.querySelector('.notification-message').textContent).toBe('Settings saved successfully!');
  });
});
