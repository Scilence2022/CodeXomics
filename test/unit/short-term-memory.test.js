/**
 * ShortTermMemory Unit Tests
 *
 * Exercises the real src/renderer/modules/MemoryLayers/ShortTermMemory.js class.
 * Fake timers prevent the constructor's cleanup setInterval from leaking.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ShortTermMemory = require('../../src/renderer/modules/MemoryLayers/ShortTermMemory.js');

describe('ShortTermMemory', () => {
  let memory;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    memory = new ShortTermMemory();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('initializes empty state and resets stats', async () => {
    await memory.store({ functionName: 'find_gene', parameters: { name: 'lacZ' }, success: true, timestamp: Date.now() });
    expect(memory.getStats().size).toBe(1);

    await memory.initialize();
    expect(memory.getStats()).toMatchObject({
      size: 0,
      totalStored: 0,
      totalRetrieved: 0,
      cacheHits: 0,
      cacheMisses: 0,
      evictions: 0,
      hitRate: 0,
    });
  });

  it('stores entries and reports exact cache hits and misses', async () => {
    const entry = {
      functionName: 'get_sequence',
      parameters: { start: 100, end: 200 },
      result: 'ATGC',
      executionTime: 12,
      success: true,
      timestamp: Date.now(),
    };
    await memory.store(entry);

    const hit = await memory.search('get_sequence', { start: 100, end: 200 });
    expect(hit.length).toBeGreaterThanOrEqual(1);
    expect(hit[0].functionName).toBe('get_sequence');
    expect(hit[0].result).toBe('ATGC');
    expect(memory.getStats().cacheHits).toBe(1);

    const miss = await memory.search('other_tool', { start: 1 });
    expect(miss).toEqual([]);
    expect(memory.getStats().cacheMisses).toBe(1);
  });

  it('computes parameter similarity and returns fuzzy matches above 0.7 threshold', async () => {
    expect(memory.calculateSimilarity({ a: 100, b: 'x' }, { a: 100, b: 'x' })).toBe(1);
    expect(memory.calculateSimilarity({ a: 100 }, { a: 90 })).toBeCloseTo(0.9, 5);
    expect(memory.calculateSimilarity({ a: 1 }, { b: 2 })).toBe(0);

    await memory.store({
      functionName: 'get_region',
      parameters: { start: 1000, end: 2000 },
      timestamp: Date.now(),
    });
    await memory.store({
      functionName: 'get_region',
      parameters: { start: 100, end: 200 },
      timestamp: Date.now(),
    });

    const matches = memory.fuzzySearch('get_region', { start: 1010, end: 2000 });
    expect(matches).toHaveLength(1);
    expect(matches[0].parameters.start).toBe(1000);
    expect(matches[0].similarity).toBeGreaterThan(0.7);
  });

  it('caps ranked search results at top 5', async () => {
    const now = Date.now();
    for (let i = 0; i < 8; i++) {
      await memory.store({
        functionName: 'scan_locus',
        parameters: { start: 1000 + i, chr: 'chr1' },
        timestamp: now + i,
      });
    }
    const results = await memory.search('scan_locus', { start: 1000, chr: 'chr1' });
    expect(results).toHaveLength(5);
  });

  it('evicts least-used entries when maxSize is reached', async () => {
    memory.maxSize = 10;
    const base = Date.now();
    for (let i = 0; i < 10; i++) {
      vi.setSystemTime(base + i * 10);
      await memory.store({ functionName: 'fn', parameters: { id: i }, timestamp: Date.now() });
    }
    // Boost access count for id: 0 so id: 1 (oldest remaining with count 1) is evicted first.
    await memory.search('fn', { id: 0 });
    await memory.store({ functionName: 'fn', parameters: { id: 10 }, timestamp: Date.now() });

    const stats = memory.getStats();
    expect(stats.evictions).toBe(1);
    expect(memory.memory.has(memory.generateKey('fn', { id: 1 }))).toBe(false);
    expect(memory.memory.has(memory.generateKey('fn', { id: 0 }))).toBe(true);
    expect(memory.memory.has(memory.generateKey('fn', { id: 10 }))).toBe(true);
  });

  it('cleans up expired entries via cleanup() and scheduled interval', async () => {
    await memory.store({ functionName: 'temp', parameters: { a: 1 }, timestamp: Date.now() });
    expect(memory.getStats().size).toBe(1);

    vi.advanceTimersByTime(memory.ttl + 1);
    await memory.cleanup();
    expect(memory.getStats().size).toBe(0);

    await memory.store({ functionName: 'temp2', parameters: { a: 2 }, timestamp: Date.now() });
    vi.advanceTimersByTime(memory.ttl + memory.cleanupInterval);
    expect(memory.getStats().size).toBe(0);
  });

  it('clears all maps and resets statistics on clear()', async () => {
    await memory.store({ functionName: 'a', parameters: { x: 1 }, timestamp: Date.now() });
    await memory.clear();
    expect(memory.memory.size).toBe(0);
    expect(memory.accessCounts.size).toBe(0);
    expect(memory.timestamps.size).toBe(0);
    expect(memory.getStats().totalStored).toBe(0);
  });

  it('aggregates tool usage patterns accurately', async () => {
    await memory.store({ functionName: 'blast', parameters: { q: 'A' }, executionTime: 100, success: true, timestamp: 1 });
    await memory.store({ functionName: 'blast', parameters: { q: 'B' }, executionTime: 300, success: false, timestamp: 2 });
    const patterns = memory.getToolUsagePattern();
    expect(patterns.get('blast')).toEqual({
      count: 2,
      avgExecutionTime: 200,
      successRate: 0.5,
      lastUsed: 2,
      totalExecutionTime: 400,
      successCount: 1,
    });
  });

  it('generates stable keys from function name and parameters', () => {
    expect(memory.generateKey('find_gene', { name: 'dnaA' })).toBe('find_gene:{"name":"dnaA"}');
  });
});
