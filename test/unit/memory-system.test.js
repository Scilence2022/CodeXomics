/**
 * MemorySystem Unit Tests
 *
 * Tests real src/renderer/modules/MemorySystem.js initialization, tool-call recording,
 * context retrieval, cache stats, optimization summary, layer clearing, recommendation
 * engine, and background intervals (using fake timers because MemorySystem schedules
 * un-tracked setInterval callbacks with no dispose() method).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MemorySystem = require('../../src/renderer/modules/MemorySystem.js');

describe('MemorySystem', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('initializes all memory layers and records/retrieves tool calls across layers', async () => {
    const system = new MemorySystem({});
    await system.initialize();
    try {
      expect(system.shortTermMemory).toBeTruthy();
      expect(system.mediumTermMemory).toBeTruthy();
      expect(system.longTermMemory).toBeTruthy();
      expect(system.semanticMemory).toBeTruthy();

      await system.recordToolCall(
        'search_features',
        { query: 'lacZ' },
        { success: true, count: 1, features: [{ name: 'lacZ' }] },
        { chromosome: 'U00096' }
      );

      const context = await system.retrieveMemoryContext('lacZ feature', { chromosome: 'U00096' });
      expect(context).toBeTruthy();

      const stats = system.getMemoryStats();
      expect(stats).toBeTruthy();
      expect(system.getCachePerformanceStats()).toBeTruthy();

      const diff = system.getOptimizationSummary({ limit: 10, mode: 'fast' }, { limit: 25, mode: 'fast' });
      expect(diff).toEqual([{ parameter: 'limit', original: 10, optimized: 25, type: 'default' }]);
    } finally {
      system.dispose();
    }
  });

  it('stores entries directly in a layer, supports per-layer clearing, and computes recommendations', async () => {
    const system = new MemorySystem({});
    await system.initialize();
    try {
      await system.storeInMemoryLayer('shortTerm', 'k1', { tool: 'navigate_to_position', result: 'ok' });
      const searchRes = await system.searchMemoryLayerAsync('shortTerm', 'navigate_to_position');
      expect(Array.isArray(searchRes)).toBe(true);

      system.initializeRecommendationSystem();
      const recResult = await system.generateIntelligentRecommendations('search_features', { query: 'dnaA' }, {});
      expect(recResult).toHaveProperty('recommendations');
      expect(Array.isArray(recResult.recommendations)).toBe(true);
      expect(recResult).toHaveProperty('confidence');

      await system.clearMemory('short');
      expect(system.getMemoryStats()).toBeTruthy();
    } finally {
      system.dispose();
    }
  });

  it('clears all four memory layers and disposes all 6 background intervals cleanly', async () => {
    const system = new MemorySystem({});
    await system.initialize();

    expect(vi.getTimerCount()).toBe(6);

    system.shortTermMemory.cache.set('s1', { value: 1 });
    system.mediumTermMemory.userPreferences.set('m1', { value: 2 });
    system.longTermMemory.knowledgeBase.set('l1', [{ value: 3 }]);
    system.semanticMemory.conceptGraph.set('c1', { properties: {} });

    await system.clearMemory('medium');
    expect(system.mediumTermMemory.userPreferences.size).toBe(0);
    await system.clearMemory('long');
    expect(system.longTermMemory.knowledgeBase.size).toBe(0);
    await system.clearMemory('semantic');
    expect(system.semanticMemory.conceptGraph.size).toBe(0);

    system.mediumTermMemory.userPreferences.set('m2', { value: 2 });
    system.longTermMemory.knowledgeBase.set('l2', [{ value: 3 }]);
    system.semanticMemory.conceptGraph.set('c2', { properties: {} });
    await system.clearMemory('all');
    expect(system.shortTermMemory.cache.size).toBe(0);
    expect(system.mediumTermMemory.userPreferences.size).toBe(0);
    expect(system.longTermMemory.knowledgeBase.size).toBe(0);
    expect(system.semanticMemory.conceptGraph.size).toBe(0);

    system.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('runs scheduled background optimization and cache monitoring timers without throwing', async () => {
    const system = new MemorySystem({});
    await system.initialize();
    try {
      await vi.advanceTimersByTimeAsync(60 * 1000 * 5);
      expect(system.getMemoryStats()).toBeTruthy();
    } finally {
      system.dispose();
    }
  });
});
