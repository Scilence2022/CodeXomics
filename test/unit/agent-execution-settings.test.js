import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Policy = require('../../src/renderer/modules/chat/AgentExecutionSettings');
const Settings = require('../../src/renderer/modules/ChatBoxSettingsManager');
const Guards = require('../../src/renderer/modules/llm/ProviderRequestGuards');
const { createAgentLoopHarness, openAiToolCall, openAiToolCalls } = require('../helpers/agent-loop-harness');

function config(initial = {}) {
  const values = { ...initial };
  return {
    values,
    get: (key, fallback) => Object.hasOwn(values, key) ? values[key] : fallback,
    set: vi.fn(async (key, value) => {values[key] = value;}),
    saveConfig: vi.fn(async () => ({ success: true })),
  };
}

describe('canonical agent execution policy', () => {
  it('migrates legacy values, validates and persists canonical fields only', async () => {
    const c = config({ chatboxSettings: { responseTimeout: 30000, functionCallRounds: 50,
      maxSameToolDifferentParams: 20, completionThreshold: .7, showTimestamps: true } });
    const manager = new Settings(c);
    await manager._initPromise;
    expect(manager.getAllSettings()).toMatchObject({ responseTimeout: 30000, functionCallRounds: 50 });
    expect(manager.getAllSettings()).not.toHaveProperty('completionThreshold');
    expect(Guards.getRequestTimeoutMs({ configManager: c })).toBe(30000);
    await manager.updateSettings({ functionCallRounds: 75, responseTimeout: 45000 });
    expect(c.values['llm.functionCallRounds']).toBe(75);
    expect(c.values['llm.requestTimeoutMs']).toBe(45000);
    expect(c.values.chatboxSettings.responseTimeout).toBe(30000); // legacy read only
    expect(Guards.getRequestTimeoutMs({ configManager: c })).toBe(45000);
    await expect(manager.updateSettings({ functionCallRounds: 101 })).rejects.toThrow();
    await expect(manager.updateSettings({ responseTimeout: NaN })).rejects.toThrow();
    expect(Policy.read(c).functionCallRounds).toBe(75);
  });

  it('rolls back when saved config fails, and resets only controls on Agent Settings', async () => {
    const c = config({ 'llm.functionCallRounds': 50, 'llm.requestTimeoutMs': 30000,
      chatboxSettings: { showTimestamps: true } });
    const manager = new Settings(c);
    await manager._initPromise;
    c.saveConfig.mockResolvedValueOnce({ success: false });
    await expect(manager.updateSettings({ functionCallRounds: 60 })).rejects.toThrow();
    expect(c.values['llm.functionCallRounds']).toBe(50);
    expect(manager.getSetting('functionCallRounds')).toBe(50);
    const modal = document.createElement('div');
    modal.innerHTML = '<input type="number" id="functionCallRounds"><input type="number" id="responseTimeout">';
    await manager.resetAgentControls(modal);
    expect(c.values['llm.functionCallRounds']).toBe(Policy.defaults().functionCallRounds);
    expect(c.values['llm.requestTimeoutMs']).toBe(Policy.defaults().responseTimeout);
    expect(manager.getSetting('showTimestamps')).toBe(true);
    expect(modal.querySelector('#functionCallRounds').value).toBe('10');
  });

  it('actually allows 50 model rounds, not a silent 20-round clamp', async () => {
    const h = createAgentLoopHarness({
      config: { 'llm.functionCallRounds': 50, 'llm.maxSameToolDifferentParams': 100 },
      responses: Array.from({length: 50}, (_, i) => openAiToolCall('search_features', {query: 'fixture' + i}, {id: 'round' + i})),
      tools: { search_features: () => ({ success: true, features: [] }) },
    });
    const answer = await h.send('search for every feature and then summarise them');
    expect(h.rounds).toBe(50);
    expect(h.toolCalls).toHaveLength(50);
    expect(answer).toContain('limit of 50 rounds');
    expect(h.chatManager.getLastExecutionData().executionSettings.functionCallRounds).toBe(50);
  });

  it('honors disabled verified early finish but ends on a clean provider response', async () => {
    const h = createAgentLoopHarness({
      config: { 'llm.enableEarlyCompletion': false },
      responses: [openAiToolCall('create_genome_tab'), 'The new tab is ready.'],
      tools: { create_genome_tab: () => ({success: true, windowId: 'dummy', message: 'Created a blank genome tab.'}) },
    });
    expect(await h.send('open a new tab page')).toBe('The new tab is ready.');
    expect(h.rounds).toBe(2);
    const failed = createAgentLoopHarness({responses: ['The task has not completed successfully.']});
    expect(await failed.send('Please explain what happened.')).toContain('not completed');
    expect(failed.chatManager.getLastExecutionData().terminationReason).toBe('final conversational response');
  });

  it('counts reservations across a batch, with exact budget reasons, and resets per turn', async () => {
    const mk = () => createAgentLoopHarness({
      config: { 'llm.maxSameToolDifferentParams': 1, 'llm.maxTotalToolCalls': 5 },
      responses: [openAiToolCalls([
        {name: 'list_views', parameters: {filter: 'first'}},
        {name: 'list_views', parameters: {filter: 'second'}},
      ]), 'I listed the available views.'],
      tools: { list_views: () => ({success: true, views: []}) },
    });
    for (let i=0; i<2; i++) {
      const h=mk();
      await h.send('List views with different filters');
      expect(h.toolCalls).toHaveLength(1);
      expect(h.requests[1].map(message=>message.content).join('\n')).toContain('Maximum calls for this tool reached (1)');
    }
  });

  it('enforces aggregate and failed-attempt ceilings independently of capability rules', () => {
    const limits = { ...Policy.defaults(), maxTotalToolCalls: 2, maxFailedToolAttempts: 1 };
    expect(Policy.budgetReason(limits, [
      { tool: 'list_views', key: 'a', status: 'queued' },
      { tool: 'search_features', key: 'b', status: 'success' },
    ], 'get_current_state', 'c')).toMatch(/total tool calls/);
    expect(Policy.budgetReason(limits, [
      { tool: 'list_views', key: 'a', status: 'failed' },
    ], 'list_views', 'a')).toMatch(/failed attempts/);
    expect(Policy.budgetReason(limits, [
      { tool: 'list_views', key: 'a', status: 'blocked' },
    ], 'list_views', 'a')).toBeNull();
  });

  it.each(['打开5个新视图', '打开五个新的视图', '打开5个view', 'Open 5 new views'])('recognizes explicit quantity: %s', query => {
    const h = createAgentLoopHarness();
    expect(h.chatManager.getRequestedToolExecutionLimit(query, {tool_name: 'open_new_view', parameters: {}})).toBe(5);
  });
});
