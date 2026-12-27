/**
 * Dynamic tools context coordinate tests
 */
import { describe, it, expect } from 'vitest';
import ChatManager from '../../src/renderer/modules/ChatManager.js';

function createChatManagerHarness() {
  const manager = Object.create(ChatManager.prototype);
  manager.agentSystemEnabled = false;
  manager.getCurrentCategory = () => 'sequence';
  manager.llmConfigManager = {
    getProviderForModelType: () => null,
    providers: {},
  };
  manager.getCurrentContext = () => ({
    genomeBrowser: {
      currentState: {
        currentChromosome: 'U00096',
        currentPosition: { start: 0, end: 10000 },
        viewingRegion: { chromosome: 'U00096', start: 0, end: 10000, length: 10001 },
        visibleTracks: ['genes', 'gc'],
        loadedFiles: [{ name: 'genome.gb' }],
        sequenceLength: 0,
        annotationsCount: 0,
        userDefinedFeaturesCount: 0,
      },
    },
  });

  return manager;
}

describe('dynamic tools current position context', () => {
  it('exposes browser currentPosition as 1-based inclusive coordinates', () => {
    const manager = createChatManagerHarness();

    const context = manager.getCurrentContextForDynamicTools();

    expect(context.genomeBrowser.currentPosition).toEqual({ start: 1, end: 10000 });
    expect(context.currentPosition).toEqual({ start: 1, end: 10000 });
    expect(context.loadedGenome.currentPosition).toEqual({ start: 1, end: 10000 });
    expect(context.loadedGenome.viewingRegion).toMatchObject({ start: 1, end: 10000, length: 10000 });
  });
});
