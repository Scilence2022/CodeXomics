import { describe, expect, it } from 'vitest';
import { createAgentLoopHarness, openAiToolCall } from '../helpers/agent-loop-harness.js';
import ChatManager from '../../src/renderer/modules/ChatManager.js';

const chat = Object.create(ChatManager.prototype);
const prompts = [
  ['open_experiment', '在项目 P 中打开实验记录 R1 的第 2 版', 'Open the experiment record R1 version 2 in project P'],
  [
    'submit_experiment_review',
    '在项目 P 中提交实验记录 R1 的第 2 版进行审核',
    'Submit the experiment record R1 version 2 for review in project P',
  ],
  [
    'export_experiment_report',
    '在项目 P 中导出实验记录 R1 的第 2 版报告',
    'Export the experiment record R1 version 2 from project P',
  ],
  [
    'experiment_history',
    '在项目 P 中查看实验记录 R1 的历史版本',
    'Show the history of experiment record R1 in project P',
  ],
];
function add(state, parameters, status = 'success', resultSummary) {
  chat.recordToolExecutionState(state, { tool_name: 'manage_project', parameters }, status, { resultSummary });
  return chat.hasSuccessfulExecutionForRequest(state);
}
const first = { action: 'open_experiment', projectId: 'P', experimentId: 'R1', experimentVersion: 2 };
describe('project record completion receipts', () => {
  for (const [action, ...examples] of prompts) {
    it.each(examples)('%s', prompt => {
      const expected = { ...first, action };
      const mismatches = [{ projectId: 'Q' }, { experimentId: 'R2' }];
      if (action === 'experiment_history') delete expected.experimentVersion;
      else mismatches.push({ experimentVersion: 1 });
      const state = () => chat.createToolExecutionState(prompt);
      expect(add(state(), expected)).toBe(true);
      expect(add(state(), expected, 'failed')).toBe(false);
      expect(add(state(), { action: 'list_projects' })).toBe(false);
      for (const change of mismatches) {
        expect(add(state(), { ...expected, ...change })).toBe(false);
        expect(add(state(), expected, 'success', { ...expected, ...change })).toBe(false);
        expect(add(state(), { ...expected, [Object.keys(change)[0]]: undefined })).toBe(false);
      }
    });
  }
  it.each([
    ['在项目 P 中导出实验记录 R1 的第 2 版报告，然后导出实验记录 R2 的第 2 版报告', 'export_experiment_report'],
    [
      'Open the experiment record R1 version 2 in project P, then open the experiment record R2 version 2 in project P',
      'open_experiment',
    ],
  ])('accounts for each target in %s', (prompt, action) => {
    const state = chat.createToolExecutionState(prompt);
    expect(add(state, { ...first, action })).toBe(false);
    expect(add(state, { ...first, action, experimentId: 'R2', projectId: 'Q' })).toBe(false);
    expect(chat.getOutstandingRequestSteps(state).map(step => step.clause)).toEqual([expect.stringContaining('R2')]);
    const result = chat.getModelTurnRecoveryDecision({ text: 'Done', stopReason: 'stop', toolCalls: [] }, state, 2, 10);
    expect(result.action).toBe('fail');
    expect(result.finalResponse).toContain('R1');
    expect(result.finalResponse).toContain('R2');
    expect(chat.isAppGeneratedNotice(result.finalResponse)).toBe(true);
    expect(add(state, { ...first, action, experimentId: 'R2' })).toBe(true);
  });
  it('checks an implicit single linked project, canceled operations and history rows', () => {
    const linked = Object.create(ChatManager.prototype);
    linked.configManager = { config: { chat: { workspaceProjects: [{ id: 'P' }] } } };
    const state = linked.createToolExecutionState('Show the history of experiment record R1');
    const params = { action: 'experiment_history', experimentId: 'R1', projectId: 'P' };
    const received = (parameters, resultSummary) => {
      linked.recordToolExecutionState(state, { tool_name: 'manage_project', parameters }, 'success', { resultSummary });
      return linked.hasSuccessfulExecutionForRequest(state);
    };
    expect(received({ ...params, projectId: 'Q' })).toBe(false);
    expect(received(params, { canceled: true })).toBe(false);
    expect(received(params, { callOnly: true })).toBe(false);
    expect(received(params, { items: [{ experimentId: 'R2' }] })).toBe(false);
    expect(received(params, { items: [{ experimentId: 'R1' }] })).toBe(true);
  });
  it('keeps the original project across a rename or switch and lists ambiguous names', () => {
    const linked = Object.create(ChatManager.prototype);
    const projects = [{ id: 'P', name: 'Example' }];
    linked.configManager = { config: { chat: { workspaceProjects: projects } } };
    const prompt = 'Open experiment record R1 in project Example';
    const state = linked.createToolExecutionState(prompt);
    projects[0].name = 'Renamed';
    projects.push({ id: 'Q', name: 'Example' });
    linked.recordToolExecutionState(
      state,
      { tool_name: 'manage_project', parameters: { ...first, projectId: 'Q' } },
      'success'
    );
    expect(linked.hasSuccessfulExecutionForRequest(state)).toBe(false);
    linked.recordToolExecutionState(state, { tool_name: 'manage_project', parameters: first }, 'success');
    expect(linked.hasSuccessfulExecutionForRequest(state)).toBe(true);
    projects[0].name = 'Example';
    const ambiguous = linked.createToolExecutionState(prompt);
    linked.recordToolExecutionState(ambiguous, { tool_name: 'manage_project', parameters: first }, 'success');
    expect(linked.hasSuccessfulExecutionForRequest(ambiguous)).toBe(false);
    const decision = linked.getModelTurnRecoveryDecision(
      { text: 'Done.', stopReason: 'stop', toolCalls: [] },
      ambiguous,
      2,
      10
    );
    expect(decision.finalResponse).toContain('P, Q');
  });
  it('asks for a project ID before sending a turn with ambiguous project names', async () => {
    const harness = createAgentLoopHarness();
    harness.chatManager.configManager.config = {
      chat: {
        workspaceProjects: [
          { id: 'P', name: 'Example' },
          { id: 'Q', name: 'Example' },
        ],
      },
    };
    expect(await harness.send('Open experiment record R1 in project Example')).toContain('P, Q');
    expect(harness.chatManager.lastExecutionData.rounds).toBe(0);
    expect(harness.toolCalls).toHaveLength(0);
  });
  it('deduplicates identical targets, distinguishes versions and accepts reversed order', () => {
    const prompt = prompts[0][2];
    expect(add(chat.createToolExecutionState(prompt + ', then ' + prompt), first)).toBe(true);
    const state = chat.createToolExecutionState(prompt + ', then ' + prompt.replace('version 2', 'version 3'));
    expect(add(state, { ...first, experimentVersion: 3 })).toBe(false);
    expect(add(state, first)).toBe(true);
  });
  it.each([
    'Open experiment records R1 and R2 in project P',
    '在项目 P 中打开实验记录 R1 和 R2',
    '在项目 P 中打开实验记录 R1、R2',
    'Open experiment records R1, R2 in project P',
  ])('separates a list under one action in %s', prompt => {
    const state = chat.createToolExecutionState(prompt);
    expect(add(state, first)).toBe(false);
    expect(add(state, { ...first, experimentId: 'R2' })).toBe(true);
  });
  it('keeps the ID prefix, honors case and matches separate versions', () => {
    const state = chat.createToolExecutionState('Open experiment record ID123 from project Idaho');
    expect(add(state, { ...first, experimentId: '123', projectId: 'aho' })).toBe(false);
    expect(add(state, { ...first, experimentId: 'id123', projectId: 'Idaho' })).toBe(false);
    expect(add(state, { ...first, experimentId: 'ID123', projectId: 'Idaho' })).toBe(true);
    const versions = chat.createToolExecutionState('在项目甲中打开实验记录 R1 的第2版和第3版');
    expect(add(versions, { ...first, projectId: '甲' })).toBe(false);
    expect(add(versions, { ...first, projectId: '甲', experimentVersion: 3 })).toBe(true);
  });
  it('does not retry an export or claim completion after the tool returns the wrong version', async () => {
    const params = { ...first, action: 'export_experiment_report' };
    const harness = createAgentLoopHarness({
      responses: [openAiToolCall('manage_project', params), 'Done.'],
      tools: { manage_project: () => ({ ...params, success: true, exported: true, experimentVersion: 1 }) },
    });
    const answer = await harness.send(prompts[2][2]);
    expect(answer).toContain('R1');
    expect(answer).toContain('v2');
    expect(harness.toolCalls).toHaveLength(1);
    expect(harness.chatManager.getRuntimeReceipt().stopCode).toBe('requested_action_unverified');
  });
  it('does not substitute a different report or accept stale results', () => {
    const state = chat.createToolExecutionState(prompts[2][2]);
    chat.recordToolExecutionState(state, { tool_name: 'export_cloning_protocol', parameters: {} }, 'success');
    expect(chat.hasSuccessfulExecutionForRequest(state)).toBe(false);
    const params = { ...first, action: prompts[2][0] };
    const queued = chat.recordToolExecutionState(state, { tool_name: 'manage_project', parameters: params }, 'queued');
    chat.markToolExecutionResults(
      state,
      [{ tool_name: 'manage_project', parameters: params, executionId: queued.id }],
      [{ tool: 'manage_project', parameters: params, success: true, result: { ...params, experimentVersion: 1 } }],
      1
    );
    expect(state.records.at(-1).status).toBe('success');
    expect(chat.hasSuccessfulExecutionForRequest(state)).toBe(false);
  });
});
