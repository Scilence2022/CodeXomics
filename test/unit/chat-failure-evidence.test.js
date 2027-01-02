import { describe, expect, it, vi } from 'vitest';
import { createAgentLoopHarness, openAiToolCall, openAiToolCalls } from '../helpers/agent-loop-harness';
import ChatManager from '../../src/renderer/modules/ChatManager';
import SmartExecutor from '../../src/renderer/modules/SmartExecutor';
import Engine from '../../src/renderer/modules/cloning/ExperimentDesignEngine';
import Execution from '../../src/renderer/modules/chat/services/ToolExecutionService';
import Evidence from '../../src/renderer/modules/chat/services/DesignTaskEvidence';
import Service from '../../src/renderer/modules/chat/services/CloningService';
import RuntimeReceipt from '../../src/renderer/modules/chat/services/RuntimeReceipt';
import ChatDebugReport from '../../src/renderer/modules/chat/services/ChatDebugReport';
import ToolResult from '../../src/shared/tool-result';
import Presentation from '../../src/shared/status-presentation';
import chinese from '../../src/locales/zh-CN/ui.json';

const workflow = 'run_experiment_design_workflow';
const design = 'design_and_verify_cloning';
const request = '完成设计、验证，打开构建体标签页并导出完整实验报告。';

describe('failed tool evidence after payload removal', () => {
  it.each([
    ['TM_MISMATCH_HIGH', 'verification', null],
    ['SIMULATION_ERROR', 'simulation', {}],
  ])('uses the reported %s failure even when the artifact heuristic disagrees', async (code, phase, construct) => {
    const failure = Service.failureFields({
      success: false,
      construct,
      totalIterations: 1,
      verification: { diagnostics: [{ code, severity: 'fail', message: 'private' }] },
    });
    expect(failure).toMatchObject({ phase, errorCode: code });
    expect(failure.error).not.toContain('private');
    const h = createAgentLoopHarness({
      advertisedTools: [workflow],
      responses: [openAiToolCall(workflow), 'Unexpected retry'],
      // Simulate a legacy envelope which retained only the code.
      tools: { [workflow]: () => ({ success: false, errorCode: code, error: 'private' }) },
    });
    const answer = await h.send(request);
    expect(h.rounds).toBe(1);
    expect(answer).toContain(code);
    expect(answer).not.toContain('private');
    const receipt = h.chatManager.getRuntimeReceipt();
    const category = receipt.records[0].errorCategory;
    expect(Presentation.label('toolError', category, label => chinese.messages[label])).toContain(code);
    expect(ChatDebugReport.receiptText(receipt)).toContain(code.toLowerCase());
    expect(RuntimeReceipt.recordErrorCategory({ status: 'failed', errorCode: code }, 'other')).toBe('unknown');
  });

  it('respects explicit phases, tolerates malformed diagnostics and never promotes error prose to a code', () => {
    expect(
      Service.failureFields({
        success: false,
        phase: 'simulation',
        construct: {},
        verification: { diagnostics: {} },
      })
    ).toMatchObject({ phase: 'simulation', errorCode: 'SIMULATION_FAILED' });
    expect(Evidence.failureCategory(design, { phase: 'planning', errorCode: 'SIMULATION_ERROR' })).toBe(
      'planning_failed'
    );
    expect(Evidence.failureCategory(design, { error: 'TM_MISMATCH_HIGH' })).toBeNull();
  });

  it.each([
    [workflow, 'verification', 6, '验证失败', 'standard'],
    [design, 'simulation', 1, '模拟失败', 'standard'],
    [workflow, 'planning', 0, '规划失败', 'standard'],
    [workflow, 'verification', 6, '验证失败', 'executeParallel'],
    [design, 'verification', 10, '验证失败', 'executeSequential'],
  ])('keeps a failed $0 $1 tool round through $4', async (tool, phase, count, label, mode) => {
    const failure = {
      success: false,
      error: 'private-error',
      phase,
      errorCode: 'PRIVATE_CODE',
      totalIterations: count,
      maxIterations: 999,
      verification: { passed: false },
    };
    const service = {
      designAndVerifyCloning: async () => failure,
      openConstructInTab: vi.fn(),
      exportCloningProtocol: vi.fn(),
    };
    const progress = new RuntimeReceipt('test', 'chatbox', 'risk');
    const output =
      tool === workflow
        ? await Engine.runWorkflow(service, {
            experimentType: 'multi_part_cloning',
            onProgress: event => progress.workflowProgress(event),
          })
        : failure;
    if (tool === workflow) {
      expect(output.stages.at(-1)).toMatchObject({ stage: 'design_and_optimize', status: 'failed' });
      expect(progress.snapshot().workflowProgress).toMatchObject({ stage: 'design_and_optimize', status: 'failed' });
    }
    expect(service.openConstructInTab).not.toHaveBeenCalled();
    expect(service.exportCloningProtocol).not.toHaveBeenCalled();
    expect(output).toMatchObject({ success: false, phase, totalIterations: count });
    const wrapped = ToolResult.normalize({
      success: false,
      executionStatus: 'failed',
      executedVia: 'ChatManager',
      error: 'private-envelope',
      result: output,
    });
    expect(ToolResult.normalize(wrapped)).toBe(wrapped);
    const h = createAgentLoopHarness({
      config: { 'chatboxSettings.toolPermissionMode': mode === 'standard' ? 'risk' : 'full_access' },
      responses: [openAiToolCalls([{ name: 'get_current_state' }, { name: tool }]), openAiToolCall(tool), '全部完成'],
      advertisedTools: [tool, 'get_current_state'],
      tools: { [tool]: () => wrapped, get_current_state: () => ({ success: true }) },
    });
    if (mode !== 'standard') {
      const executor = Object.create(SmartExecutor.prototype);
      executor.chatManager = h.chatManager;
      executor.organizer = { getFunctionCategory: () => null };
      // Fix only the scheduling decision. Run the real executor and result projection.
      executor.smartExecute = async (_, tools) => ({ success: true, results: await executor[mode](tools) });
      h.chatManager.smartExecutor = executor;
      h.chatManager.isSmartExecutionEnabled = true;
    }
    const answer = await h.send(request);
    expect(h.rounds).toBe(1);
    expect(h.history.filter(message => message.role === 'tool')).toHaveLength(2);
    expect(h.chatManager.lastExecutionData.toolResults[1]).toMatchObject({ result: null, phase });
    if (mode !== 'standard') {
      expect(h.chatManager.lastExecutionData.toolResults[1].executionMode).toBe(
        mode === 'executeParallel' ? 'parallel' : 'sequential'
      );
    }
    expect(answer).toContain(label);
    expect(answer).toContain(`实际迭代 ${count} 次`);
    expect(answer).toContain('验证证据');
    expect(answer).not.toMatch(/private|999|已有证据/i);
    expect(h.chatManager.isAppGeneratedNotice(answer)).toBe(true);
    const receipt = h.chatManager.getRuntimeReceipt();
    expect(receipt.stopCode).toBe('requested_action_unverified');
    expect(receipt.records[1].errorCategory).toBe(phase + '_failed');
    expect(JSON.stringify(receipt)).not.toMatch(/private/i);
    expect(ChatDebugReport.receiptText(receipt)).toContain('error category ' + phase + '_failed');
    expect(Presentation.label('toolError', phase + '_failed', value => chinese.messages[value])).toBe(label);
  });

  it('keeps an English failure notice bounded and excludes untrusted text and counts', async () => {
    const h = createAgentLoopHarness({
      responses: [openAiToolCall(workflow), 'Done'],
      tools: {
        [workflow]: () => ({
          success: false,
          phase: 'verification',
          error: 'private',
          totalIterations: -1,
          constructId: 'private-id',
        }),
      },
    });
    const answer = await h.send('Complete the cloning design, verify it and export the report.');
    expect(h.rounds).toBe(1);
    expect(answer).toContain('Verification failed');
    expect(answer).toContain('verification evidence');
    expect(answer).not.toMatch(/private|iteration/i);
    expect(h.chatManager.isAppGeneratedNotice(answer)).toBe(true);
    expect(h.chatManager.isAppGeneratedNotice('Task incomplete. Please check again.')).toBe(false);
  });

  it('does not infer design failures from unrelated tools, successful queries or free text', () => {
    const failed = { tool: workflow, success: false, phase: 'simulation' };
    for (const result of [
      { ...failed, tool: 'other', errorCode: 'VERIFICATION_INCOMPLETE' },
      { ...failed, success: true },
      { ...failed, phase: 'input_validation', error: 'Failed during simulation.' },
    ]) {
      expect(Evidence.shouldStop(result)).toBe(false);
    }
    expect(Evidence.shouldStop({ tool: workflow, success: true, result: { verification: { passed: false } } })).toBe(
      true
    );
    expect(RuntimeReceipt.recordErrorCategory({ status: 'failed', phase: 'verification' }, 'other')).toBe('unknown');
  });

  it('does not retry a terminal result outside the compound checklist or after a recorded effect', () => {
    const chat = Object.create(ChatManager.prototype);
    const retry = result => chat.canAutomaticallyRetryToolFailures([{ tool: design, success: false, ...result }]);
    expect(retry({ phase: 'input_validation', sideEffectsOccurred: false })).toBe(true);
    expect(retry({ phase: 'verification', sideEffectsOccurred: false })).toBe(false);
    expect(retry({ errorCode: 'VERIFICATION_FAILED' })).toBe(false);
    expect(retry({ errorCode: 'SIMULATION_ERROR' })).toBe(false);
    expect(retry({ diagnostic: { artifactRecorded: true } })).toBe(false);
    expect(retry({ diagnostic: { recoverable: false } })).toBe(false);
    expect(retry({ diagnostic: { sideEffectsOccurred: true } })).toBe(false);
  });
});

describe('local dispatch failures', () => {
  it('separates a missing protocol binding from a completed lookup with an empty result', () => {
    const failure = { tool: 'get_protocol', success: false, errorCode: 'LOCAL_HANDLER_UNAVAILABLE' };
    expect(Evidence.failureNotice([failure], true)).toContain('get_protocol');
    expect(Evidence.failureNotice([failure], false)).toContain('get_protocol');
    expect(Evidence.failureNotice([{ ...failure, tool: 'private' }], true)).not.toContain('private');
    expect(Evidence.failureNotice([{ ...failure, errorCode: 'TOOL_NO_RESULT' }], false)).not.toContain('handler');
  });

  it('distinguishes a missing workspace handler from a handler returning no value', async () => {
    const chat = Object.create(ChatManager.prototype);
    chat.isWorkspaceChatMode = () => true;
    chat.executeToolViaWorkspaceGateway = vi.fn();
    chat.getSkill = vi.fn(async () => undefined);
    const service = new Execution({}, chat);
    const missing = await chat.executeLocalTool('missing_fixture', {}, { required: true });
    expect(missing).toMatchObject({
      success: false,
      errorCode: 'LOCAL_HANDLER_UNAVAILABLE',
      phase: 'before_dispatch',
      sideEffectsOccurred: false,
    });
    expect(chat.canAutomaticallyRetryToolFailures([{ ...missing, tool: 'missing_fixture' }])).toBe(false);
    expect(RuntimeReceipt.recordErrorCategory({ ...missing, status: 'failed' }, 'missing_fixture')).toBe(
      'local_handler_unavailable'
    );
    const empty = await service.execute('get_skill', {});
    expect(chat.getSkill).toHaveBeenCalledOnce();
    expect(empty).toMatchObject({ success: false, errorCode: 'TOOL_NO_RESULT' });
    expect(empty).not.toHaveProperty('sideEffectsOccurred');
    expect(RuntimeReceipt.recordErrorCategory({ ...empty, status: 'failed' }, 'get_skill')).toBe('tool_no_result');
    expect(chat.executeToolViaWorkspaceGateway).not.toHaveBeenCalled();
    expect(await chat.executeLocalTool('unknown_tool', {})).toBeUndefined();
  });

  it('reports a missing required binding even when the final notice replaces a generic tool error', async () => {
    const chat = Object.create(ChatManager.prototype);
    chat.isWorkspaceChatMode = () => true;
    const local = chat.executeLocalTool.bind(chat);
    chat.executeLocalTool = (_, params, options) => local('missing_fixture', params, options);
    const service = new Execution({}, chat);
    const h = createAgentLoopHarness({
      responses: [openAiToolCall('get_skill'), 'Done'],
      tools: { get_skill: () => service.execute('get_skill', {}) },
    });
    const answer = await h.send(request);
    expect(h.rounds).toBe(1);
    expect(answer).toContain('当前工作区缺少本地工具处理器');
    expect(answer).toContain('缺少证据的项目');
  });
});
