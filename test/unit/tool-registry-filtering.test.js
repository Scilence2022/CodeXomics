/**
 * DynamicToolsSnapshotAdapter — Coordination Tools Filtering Tests
 *
 * Replaces the legacy test that exercised dead tools_registry/registry_manager.js
 * and tools_registry/system_integration.js modules.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const DynamicToolsSnapshotAdapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter.js');
const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');

function createAdapter(agentSystemEnabled = false) {
  return new DynamicToolsSnapshotAdapter(manifest, { agentSystemEnabled });
}

describe('DynamicToolsSnapshotAdapter coordination tool filtering', () => {
  it('excludes coordination tools from ranking, resident tools, and non-dynamic prompt when disabled', async () => {
    const adapter = createAdapter(false);
    const coordinationNames = [...adapter.toolsByName.values()]
      .filter(tool => tool.category === 'coordination')
      .map(tool => tool.name);

    expect(coordinationNames.length).toBeGreaterThan(0);

    const ranked = adapter.rankRelevantTools('coordinate tasks and run workflows', { agentSystemEnabled: false });
    const rankedTools = Array.isArray(ranked) ? ranked : ranked.rankedTools || ranked.tools || [];
    expect(rankedTools.filter(entry => (entry.tool || entry).category === 'coordination')).toEqual([]);

    const residents = adapter.getResidentToolNames({ agentSystemEnabled: false });
    expect(residents.some(name => coordinationNames.includes(name))).toBe(false);

    const prompt = await adapter.generateNonDynamicSystemPrompt({ agentSystemEnabled: false });
    expect(prompt.toolsUsed.some(name => coordinationNames.includes(name))).toBe(false);

    const reason = adapter.getToolUnavailabilityReason(coordinationNames[0], { agentSystemEnabled: false });
    expect(reason).toMatch(/coordination is disabled/i);
  });

  it('includes coordination tools when agentSystemEnabled is true', async () => {
    const adapter = createAdapter(true);
    const prompt = await adapter.generateNonDynamicSystemPrompt({ agentSystemEnabled: true });
    const coordinationTools = prompt.toolsUsed.filter(name => adapter.toolsByName.get(name)?.category === 'coordination');
    expect(coordinationTools.length).toBeGreaterThan(0);
    expect(adapter.getToolUnavailabilityReason(coordinationTools[0], { agentSystemEnabled: true })).toBeNull();
  });

  it('lets explicit context.agentSystemEnabled override chatManager flag', () => {
    const adapter = createAdapter(false);
    expect(adapter.isAgentSystemEnabled({ agentSystemEnabled: true })).toBe(true);
    expect(adapter.isAgentSystemEnabled({ agentSystemEnabled: false })).toBe(false);
    expect(adapter.isAgentSystemEnabled({})).toBe(false);
  });
});
