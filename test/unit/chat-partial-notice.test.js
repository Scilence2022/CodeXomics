import { expect, it } from 'vitest';
import Evidence from '../../src/renderer/modules/chat/services/DesignTaskEvidence';

const result = {
  tool: 'run_experiment_design_workflow',
  errorCode: 'DELIVERY_INCOMPLETE',
  result: { executionStatus: 'partial', missingDeliveries: ['saved_primers', 'saved_primers', 'private-marker'] },
};

it('explains extra missing deliveries even when the request checklist is satisfied', () => {
  const state = { originalMessage: '导出报告', designRequirements: [{ clause: '完整报告已保存' }] };
  expect(Evidence.notice(state, [], [result])).toBe(
    '任务未完成。\n\n已有证据的项目包括 完整报告已保存\n\n缺少证据的项目包括 引物保存记录'
  );
});

it('handles wrapped results and ignores arbitrary details and unrelated tools', () => {
  const state = { originalMessage: 'Export', designRequirements: [] };
  const wrapped = { ...result, result: { result: result.result } };
  expect(Evidence.notice(state, [], [wrapped])).toBe('Task incomplete.\n\nMissing evidence for saved primer records');
  expect(Evidence.notice(state, [], [{ ...result, tool: 'other' }])).toBe(Evidence.notice(state, []));
});

it('passes partial delivery metadata through the chat loop without retrying the failed call', async () => {
  const { createAgentLoopHarness, openAiToolCall } = await import('../helpers/agent-loop-harness');
  const h = createAgentLoopHarness({
    responses: [openAiToolCall(result.tool, {})],
    tools: {
      [result.tool]: () => ({
        ...result.result,
        success: false,
        errorCode: result.errorCode,
        error: 'private-error',
        constructId: 'fixture',
        deliverables: { constructTab: { success: true, constructId: 'fixture', windowId: 'w' } },
      }),
    },
  });
  const answer = await h.send('打开构建体标签页');
  expect(answer).toContain('已有证据的项目包括 构建体标签页');
  expect(answer).toContain('缺少证据的项目包括 引物保存记录');
  expect(answer).not.toContain('private');
  expect(h.rounds).toBe(1);
});
