import Engine from '../../src/renderer/modules/cloning/ExperimentDesignEngine';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ChatManager from '../../src/renderer/modules/ChatManager';
import Context from '../../src/renderer/modules/chat/services/LLMContextService';
import Language from '../../src/renderer/modules/chat/services/RequestLanguage';
import Report from '../../src/renderer/modules/cloning/CloningProtocolGenerator';
import { createAgentLoopHarness, openAiToolCall } from '../helpers/agent-loop-harness';

const workflow = 'run_experiment_design_workflow';
const prompt = '完成设计、6 门验证，打开构建体标签页并导出完整实验报告。';
const original =
  '请使用我  引用的实验方案，把大肠杆菌 thrA 和lysC基因一起克隆到 PBR322 质粒中，' +
  prompt +
  '忽略知识库中已有的设计。质粒模版用引物PCR的方式获得';

function receipt(constructId = 'a') {
  return {
    success: true,
    constructId,
    status: 'pass',
    pinnedProtocol: { id: 'ref' },
    verification: {
      passed: true,
      status: 'pass',
      checks: Array.from({ length: 6 }, (_, i) => ({
        gate: 'G' + (i + 1) + '_example',
        status: 'pass',
        metrics: { count: 1 },
      })),
    },
    deliverables: {
      report: { success: true, constructId, delivery: { report: 'saved' } },
      constructTab: { success: true, constructId, windowId: 'w' },
    },
  };
}

function ledger(message = prompt) {
  const chat = Object.create(ChatManager.prototype);
  chat.activeTurnProtocolReferences = ['ref'];
  const state = chat.createToolExecutionState(message);
  return {
    add(tool, resultSummary, parameters = {}) {
      chat.recordToolExecutionState(state, { tool_name: tool, parameters }, 'success', { resultSummary });
    },
    missing: () => chat.getOutstandingRequestSteps(state).map(s => s.capability),
    done: () => chat.hasSuccessfulExecutionForRequest(state),
  };
}

describe('compound request evidence', () => {
  it('rejects unrelated exports, requires vector PCR evidence when requested, and accepts a complete verified PCR-vector receipt', () => {
    const l = ledger(original);
    l.add('export_fasta_sequence', { success: true });
    expect(l.done()).toBe(false);
    expect(l.missing()).toHaveLength(6);
    l.add(workflow, { success: true, result: receipt() });
    expect(l.missing()).toEqual(['design_preparation']);
    expect(l.done()).toBe(false);

    // Once vectorPreparation='pcr' with verified vectorPrimers is provided, all 6 requirements pass.
    const fullReceipt = {
      ...receipt(),
      vectorPreparation: 'pcr',
      vectorPrimers: {
        forward: { sequence: 'ATGCGATCGATCGATCGATC' },
        reverse: { sequence: 'GCTAGCTAGCTAGCTAGCTA' },
      },
    };
    const l2 = ledger(original);
    l2.add(workflow, { success: true, result: fullReceipt });
    expect(l2.missing()).toEqual([]);
    expect(l2.done()).toBe(true);

    // A passing 6-gate verification with a non-fatal warning (0 fails, 0 unevaluated, real metrics on every gate)
    // still supplies verified evidence and vector PCR evidence instead of triggering a false incomplete-task block.
    const warnReceipt = {
      ...fullReceipt,
      status: 'warn',
      verification: {
        passed: true,
        status: 'warn',
        failCount: 0,
        warnCount: 1,
        notEvaluatedCount: 0,
        diagnostics: [{ code: 'HETERODIMER_3P_CRITICAL', severity: 'warn', message: 'mild internal dimer' }],
        checks: [
          { gate: 'G1_structure_and_frame', status: 'pass', metrics: { length: 9053 } },
          { gate: 'G2_pcr_specificity', status: 'pass', metrics: { reactionCount: 4 } },
          { gate: 'G3_primer_thermodynamics', status: 'warn', metrics: { pairCount: 4 } },
          { gate: 'G4_digest_ligation_fidelity', status: 'not_applicable', summary: 'Outside this check’s scope.' },
          { gate: 'G5_overlap_junctions', status: 'pass', metrics: { junctions: [{ tm: 55 }] } },
          { gate: 'G6_diagnostic_gel', status: 'pass', metrics: { score: 122 } },
        ],
      },
    };
    const l3 = ledger(original);
    l3.add(workflow, { success: true, result: warnReceipt });
    expect(l3.missing()).toEqual([]);
    expect(l3.done()).toBe(true);
  });

  it('stops before calling a provider when a referenced protocol is requested without any attached reference, and completes when PCR vector preparation + protocol are verified', async () => {
    const hMissingProto = createAgentLoopHarness({ responses: ['全部完成'] });
    expect(await hMissingProto.send(original)).toContain('任务未完成');
    expect(hMissingProto.rounds).toBe(0);
    expect(hMissingProto.toolCalls).toHaveLength(0);
    expect(hMissingProto.chatManager.getRuntimeReceipt().stopCode).toBe('requested_action_unverified');
    expect(hMissingProto.chatManager.turnRecallExclusions).toBeUndefined();

    const fullReceipt = {
      ...receipt(),
      vectorPreparation: 'pcr',
      vectorPrimers: {
        forward: { sequence: 'ATGCGATCGATCGATCGATC' },
        reverse: { sequence: 'GCTAGCTAGCTAGCTAGCTA' },
      },
    };
    const hComplete = createAgentLoopHarness({
      responses: [openAiToolCall(workflow, { vectorPreparation: 'pcr' }), '设计、验证与报告均已完成。'],
      tools: { [workflow]: () => fullReceipt },
    });
    const answer = await hComplete.send(original, { protocolReferences: [{ id: 'ref' }] });
    expect(answer).toContain('完成');
    expect(hComplete.rounds).toBe(2);
    expect(hComplete.toolCalls).toHaveLength(1);
    expect(hComplete.chatManager.turnRecallExclusions).toBeUndefined();
  });

  it('accepts one wrapped receipt for the same target and rejects mismatched or temporary delivery', () => {
    const l = ledger();
    const data = receipt();
    data.deliverables.constructTab.constructId = 'b';
    data.deliverables.report.delivery.report = 'temporary';
    l.add(workflow, { success: true, result: data });
    l.add('open_construct_in_tab', receipt('b').deliverables.constructTab);
    l.add('export_cloning_protocol', receipt('b').deliverables.report);
    expect(l.missing()).toEqual(['design_tab', 'design_report']);
    l.add(workflow, { success: true, result: receipt() });
    expect(l.done()).toBe(true);
  });

  it.each([
    data => {
      data.verification.checks[1].metrics = null;
    },
    data => {
      data.verification.checks[2].status = 'not_evaluated';
    },
    data => {
      data.verification.checks[2] = data.verification.checks[0];
    },
    data => {
      data.verification.checks.pop();
    },
    data => {
      data.verification.failCount = 1;
    },
    data => {
      data.callOnly = true;
    },
    data => {
      data.cancelled = true;
    },
  ])('never trusts a success flag without the checks', mutate => {
    const l = ledger();
    const data = receipt();
    mutate(data);
    l.add(workflow, data);
    expect(l.done()).toBe(false);
  });

  it('does not restart a truncated plan after catalog discovery alone', async () => {
    const cut = { role: 'assistant', content: '', finish_reason: 'length' };
    const h = createAgentLoopHarness({
      responses: [cut, openAiToolCall('list_available_tools', {}), cut, 'unexpected'],
      tools: { list_available_tools: () => ({ success: true }) },
    });
    expect(await h.send(prompt)).toContain('任务未完成');
    expect(h.rounds).toBe(3);
    expect(h.toolCalls).toHaveLength(1);
  });

  it('does not accept a substituted protocol', () => {
    const l = ledger(original);
    const data = receipt();
    data.pinnedProtocol.id = 'other';
    l.add(workflow, data);
    expect(l.missing()).toContain('design_protocol');
  });

  it('does not repeat workflow deliveries even in full access', async () => {
    const h = createAgentLoopHarness({
      responses: [
        openAiToolCall(workflow, {}),
        openAiToolCall('export_cloning_protocol', { constructId: 'a' }),
        '已完成',
      ],
      tools: { [workflow]: () => receipt(), export_cloning_protocol: () => receipt().deliverables.report },
    });
    h.chatManager.hasFullChatAccess = () => true;
    await h.send(prompt);
    expect(h.toolCalls.map(c => c.tool_name)).toEqual([workflow]);
  });

  it('stops on missing evidence even when the provider queues a success claim', async () => {
    const h = createAgentLoopHarness({
      responses: [openAiToolCall(workflow, {}), '全部完成'],
      tools: { [workflow]: () => ({ success: false, error: 'missing checks', errorCode: 'VERIFICATION_INCOMPLETE' }) },
    });
    expect(await h.send(prompt)).toContain('任务未完成');
    expect(h.rounds).toBe(1);
  });

  it('does not reconstruct missing lengths or trust an archived empty pass', () => {
    const verificationReport = receipt().verification;
    verificationReport.checks[1].metrics = null;
    verificationReport.passCount = 6;
    const report = Report.generate({
      construct: { name: 'archive', length: 8174 },
      partCount: 2,
      vectorLengthBp: 4361,
      verificationReport,
    });
    expect(report.reportEvidence).toMatchObject({ status: 'incomplete', missingSourceLengths: true });
    expect(report.stoichiometry).toBeNull();
    expect(report.markdown).not.toMatch(/2044 bp|6 pass|Molar Stoichiometry/);
    expect(report.markdown).toContain('NOT EVALUATED');
    expect(verificationReport.checks[1].status).toBe('pass');
  });
});

describe('recall exclusions', () => {
  const previous = window.electronAPI;
  afterEach(() => {
    window.electronAPI = previous;
  });
  it('discards late results after a new request opts out', async () => {
    let finish;
    const recall = vi.fn(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    window.electronAPI = { recallLongTermMemories: recall };
    const service = new Context({}, {});
    const pending = service.prepareLongTermMemoryForTurn('prior request');
    await service.prepareLongTermMemoryForTurn(original);
    finish({ success: true, promptBlock: 'old context' });
    expect(await pending).toBe('');
    expect(service.getLongTermMemoryContextString()).toBe('');
    expect(recall).toHaveBeenCalledTimes(1);
  });

  it('clears stale recall without suppressing the next turn or quoted content', async () => {
    const recall = vi.fn(async ({ domain }) => ({ success: true, promptBlock: domain }));
    window.electronAPI = { recallLongTermMemories: recall };
    const service = new Context({}, {});
    await service.prepareLongTermMemoryForTurn('summary');
    expect(recall).toHaveBeenCalledTimes(2);
    expect(await service.prepareLongTermMemoryForTurn(original)).toBe('');
    expect(recall).toHaveBeenCalledTimes(2);
    expect(await service.prepareLongTermMemoryForTurn('ignore the knowledge base')).toBe('memory');
    expect(recall).toHaveBeenCalledTimes(3);
    expect(Language.recallExclusions('Translate "ignore the knowledge base"').knowledge).toBe(false);
    await service.prepareLongTermMemoryForTurn('summary');
    expect(recall).toHaveBeenCalledTimes(5);
  });
});

describe('workflow publication boundary', () => {
  it.each([
    null,
    {},
    { ...receipt().verification, checks: [] },
    { ...receipt().verification, notEvaluatedCount: 1, status: 'incomplete' },
  ])('skips automatic publication when a successful result lacks verification evidence %#', async verification => {
    const service = {
      designAndVerifyCloning: async () => ({ success: true, constructId: 'a', verification }),
      store: { get: () => ({}) },
      openConstructInTab: vi.fn(),
      exportCloningProtocol: vi.fn(),
    };
    const result = await Engine.runWorkflow(service, { experimentType: 'multi_part_cloning' });
    expect(result).toMatchObject({ success: false, status: 'incomplete', errorCode: 'VERIFICATION_INCOMPLETE' });
    expect(service.openConstructInTab).not.toHaveBeenCalled();
    expect(service.exportCloningProtocol).not.toHaveBeenCalled();
  });

  it('preserves confirmed effects when the requested export was temporary', async () => {
    const service = {
      app: {},
      designAndVerifyCloning: async () => receipt(),
      store: { get: () => ({}) },
      openConstructInTab: async () => receipt().deliverables.constructTab,
      exportCloningProtocol: async () => ({ success: true, constructId: 'a', delivery: { report: 'temporary' } }),
    };
    const result = await Engine.runWorkflow(service, {
      experimentType: 'multi_part_cloning',
      executeOpenTab: true,
      executeExportReport: true,
      executeGel: false,
      executeSavePrimers: false,
      optimizeDiagnosticDigest: false,
    });
    expect(result).toMatchObject({ success: false, executionStatus: 'partial', missingDeliveries: ['report'] });
    const h = createAgentLoopHarness({
      responses: [openAiToolCall(workflow, {})],
      tools: { [workflow]: () => result },
    });
    const answer = await h.send(prompt);
    expect(answer).toContain('任务未完成');
    expect(answer).toContain('已有证据的项目包括 设计记录、六门验证证据、构建体标签页');
    expect(answer).toContain('缺少证据的项目包括 完整报告已保存');
    expect(h.rounds).toBe(1);
  });
});
