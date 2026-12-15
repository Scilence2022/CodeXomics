/**
 * open_new_view with a chromosome but no coordinates means "open the current
 * view"; regression: it threw "Missing required parameters" and killed the
 * view lifecycle workflow.
 */
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const ChatManager = require('../../src/renderer/modules/ChatManager.js');

describe('ChatManager.openNewView', () => {
  it('defaults a chromosome-only call to the current view range', async () => {
    const manager = Object.create(ChatManager.prototype);
    const createViewForPosition = vi.fn(() => 'view-9');
    globalThis.window = {
      genomeBrowser: {
        currentSequence: { U00096: 'A'.repeat(1000) },
        currentChromosome: 'U00096',
        currentPosition: { start: 123, end: 456 },
        viewManager: { createViewForPosition },
      },
    };

    const result = await manager.openNewView({ chromosome: 'U00096', title: 'Temporary Analysis View' });

    expect(createViewForPosition).toHaveBeenCalledWith('U00096', 124, 456, 'Temporary Analysis View');
    expect(result.success).toBe(true);
    expect(result.viewId).toBe('view-9');
  });

  it('opens a coordinate-only request on the current chromosome, without cloning the old range', async () => {
    const createViewForPosition = vi.fn(() => 'view-2');
    window.genomeBrowser = {
      currentSequence: { chr: 'A'.repeat(1000) },
      currentChromosome: 'chr',
      currentPosition: { start: 0, end: 100 },
      viewManager: { createViewForPosition },
    };
    const manager = Object.create(ChatManager.prototype);
    await manager.openNewView({ title: 'Comparison', start: 550, end: 700 });
    expect(createViewForPosition).toHaveBeenCalledWith('chr', 550, 700, 'Comparison');
    await manager.openNewView({ chromosome: 'chr', title: 'First base' });
    expect(createViewForPosition).toHaveBeenCalledWith('chr', 1, 100, 'First base');
  });

  it('still rejects a chromosome that is not loaded', async () => {
    const manager = Object.create(ChatManager.prototype);
    globalThis.window = {
      genomeBrowser: {
        currentSequence: { U00096: 'A'.repeat(1000) },
        currentChromosome: 'U00096',
        currentPosition: { start: 123, end: 456 },
        viewManager: { createViewForPosition: vi.fn() },
      },
    };

    await expect(manager.openNewView({ chromosome: 'chr1', title: 'T' })).rejects.toThrow('Chromosome chr1 not found');
  });
});
