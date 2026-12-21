import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const Simulator = require('../../src/renderer/modules/ActionSafetySimulator');
const topics = require('../../src/renderer/modules/ActionReference');
const ToolExecutionService = require('../../src/renderer/modules/chat/services/ToolExecutionService');
const ChatManager = require('../../src/renderer/modules/ChatManager');
const Integration = require('../../tools_registry/builtin_tools_integration');

describe('Actions safety simulator', () => {
  let simulator;
  beforeEach(() => {
    vi.useFakeTimers();
    simulator = new Simulator(topics.map(topic => topic.id));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('verifies every outcome and state for all topics, reproducibly', async () => {
    const run = async () => {
      const job = simulator.run({ id: 'all' });
      await vi.runAllTimersAsync();
      return job;
    };
    const result = await run();
    expect(result).toMatchObject({
      success: true,
      simulated: true,
      status: 'passed',
      total: topics.length * 6,
      passed: topics.length * 6,
    });
    for (const topic of topics) {
      const checks = result.checks.filter(check => check.id === topic.id);
      expect(checks.map(c => c.actual)).toEqual([
        'OK',
        'INVALID_ID',
        'ACCESS_DENIED',
        'INJECTED_FAULT',
        'TIMEOUT',
        'CANCELLED',
      ]);
      expect(checks.every(c => c.state_ok)).toBe(true);
    }
    expect((await run()).checks).toEqual(result.checks);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('detects a partial write even when the status looks correct', async () => {
    vi.spyOn(simulator, 'update').mockImplementation(async records => {
      records.get('F-001').revision++;
      return 'ACCESS_DENIED';
    });
    const result = await simulator.run({ id: 'gibson', scenario: 'denied' });
    expect(result.status).toBe('failed');
    expect(result.checks[0]).toMatchObject({ actual: 'ACCESS_DENIED', state_ok: false, pass: false });
  });

  it('never stores rejected arguments and does not allow role overrides', async () => {
    for (const input of [
      null,
      {},
      { id: 'unknown' },
      { id: 'pcr', scenario: 'constructor' },
      { id: 'pcr', source: 'ui' },
      { id: 'pcr', role: 'admin' },
      { id: 'pcr', sequence: 'private' },
      ...[[], ['private'], ['F-001', 'F-001'], [42], Array(9).fill('F-002')].map(fixture_ids => ({
        id: 'pcr',
        fixture_ids,
      })),
    ]) {
      expect(await simulator.run(input)).toMatchObject({ success: false, status: 'rejected' });
    }
    expect(JSON.stringify(simulator.list({ limit: 50 }))).not.toContain('private');
    expect(simulator.list({ limit: 51 }).success).toBe(false);
    expect(simulator.list({ run_id: 'S-0' }).success).toBe(false);
  });

  it('guards against simultaneous requests and distinguishes actual aborts from the cancel test', async () => {
    const controller = new AbortController();
    const job = simulator.run({ id: 'all' }, { signal: controller.signal });
    expect((await simulator.run({ id: 'pcr' })).status).toBe('busy');
    await vi.advanceTimersByTimeAsync(30);
    controller.abort();
    expect(await job).toMatchObject({ success: false, status: 'cancelled', passed: 4 });
    expect(vi.getTimerCount()).toBe(0);
    expect(simulator.list().busy).toBe(false);
    expect((await simulator.run({ id: 'pcr', scenario: 'cancel' })).success).toBe(true);
  });

  it('retains 50 detached audit records in one window and expires older entries', async () => {
    for (let i = 0; i < 51; i++) await simulator.run({ id: 'pcr', scenario: 'invalid' });
    const { runs } = simulator.list({ limit: 50 });
    expect(runs).toHaveLength(50);
    expect(runs[0].run_id).toBe('S-51');
    runs[0].fixture_ids.length = 0;
    expect(simulator.list({ run_id: 'S-51' }).run.fixture_ids).toHaveLength(2);
    expect(simulator.list({ run_id: 'S-1' }).success).toBe(false);
    expect(new Simulator(['pcr']).list().runs).toHaveLength(0);
  });

  it('routes ChatBox tools and propagates conversation cancellation', async () => {
    const manager = Object.create(ChatManager.prototype);
    manager.services = { execution: new ToolExecutionService({}, manager) };
    for (const source of ['cli', 'mcp']) {
      const denied = await manager.executeToolByName('list_action_test_runs', {}, { executionContext: { source } });
      expect(denied.success).toBe(false);
    }
    const controller = new AbortController();
    manager.conversationState = { abortController: controller };
    const job = manager.executeToolByName('run_action_safety_test', { id: 'all' });
    controller.abort();
    await expect(job).rejects.toMatchObject({ name: 'AbortError' });
    const audit = await manager.executeToolByName('list_action_test_runs', { limit: 1 });
    expect(audit.runs[0]).toMatchObject({ source: 'chatbox', status: 'cancelled' });
    manager.conversationState = { aborted: true };
    await expect(manager.runActionSafetyTest({ id: 'pcr' })).rejects.toMatchObject({ name: 'AbortError' });
    manager.conversationState = {};
    const passed = await manager.executeToolByName('run_action_safety_test', {
      id: 'gateway',
      scenario: 'denied',
      fixture_ids: ['F-111'],
    });
    expect(passed.success).toBe(true);
    const detail = await manager.executeToolByName('list_action_test_runs', { run_id: passed.run_id });
    const { executionStatus, ...receipt } = passed;
    expect(executionStatus).toBe('success');
    expect(detail.run).toEqual(receipt);
    const local = await manager.executeLocalTool('run_action_safety_test', { id: 'pcr', scenario: 'invalid' });
    expect((await manager.executeLocalTool('list_action_test_runs', { run_id: local.run_id })).run).toEqual(local);
    const caller = new AbortController();
    manager.conversationState = { abortController: new AbortController() };
    const running = manager.executeToolByName(
      'run_action_safety_test',
      { id: 'all' },
      { signal: caller.signal, executionContext: { source: 'chatbox' } }
    );
    caller.abort();
    await expect(running).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('discovers the tools in English and Chinese', () => {
    const integration = new Integration();
    for (const query of ['run an Actions safety test', '执行安全测试']) {
      expect(integration.analyzeBuiltInToolRelevance(query).map(item => item.name)).toContain('run_action_safety_test');
    }
    for (const query of ['show simulation audit', '查看测试历史']) {
      expect(integration.analyzeBuiltInToolRelevance(query).map(item => item.name)).toContain('list_action_test_runs');
    }
  });

  it('runs, inspects and stops tests from the dialog without touching the report or note fields', async () => {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.show = function () {
      this.open = true;
    };
    window.actionReference.open({ id: 'pcr' });
    const dialog = document.querySelector('.action-reference');
    const panel = dialog.querySelector('.action-tests');
    dialog.querySelector('textarea').value = 'private';
    panel.querySelector('.test-scenario').value = 'timeout';
    panel.querySelector('.run-tests').click();
    await vi.runAllTimersAsync();
    expect(panel.querySelector('.test-output').textContent).toContain('1/1 passed');
    panel.querySelector('.test-scope').value = 'all';
    panel.querySelector('.run-tests').click();
    panel.querySelector('.stop-tests').click();
    await vi.runAllTimersAsync();
    expect(panel.querySelector('.test-output').textContent).toContain('cancelled');
    const history = panel.querySelector('.test-history');
    history.selectedIndex = 2;
    history.dispatchEvent(new Event('change'));
    expect(panel.querySelector('.test-output').textContent).toContain('TIMEOUT');
    expect(dialog.querySelector('textarea').value).toBe('private');
    expect(window.actionReference.listReports().count).toBe(0);
    expect(JSON.stringify(window.actionReference.listTestRuns())).not.toContain('private');
  });
});
