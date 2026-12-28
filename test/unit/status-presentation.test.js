import { describe, expect, it } from 'vitest';
import StatusPresentation from '../../src/shared/status-presentation.js';
import chinese from '../../src/locales/zh-CN/ui.json';

describe('shared read-only status vocabulary', () => {
  it('does not conflate a turn end, individual tool success or approval', () => {
    expect(StatusPresentation.label('turn', 'completed')).toBe('Finished');
    expect(StatusPresentation.label('tool', 'completed')).toBe('Tool reported success');
    expect(StatusPresentation.label('approval', 'approved')).toBe('Approved');
    expect(StatusPresentation.label('requestOutcome', 'completion_evidence_reported')).toBe(
      'Completion evidence reported'
    );
    expect(StatusPresentation.label('approval', 'completed')).toBe('Unknown');
    expect(StatusPresentation.requestOutcome('completed', 'final_response')).toBe('response_reported');
    expect(StatusPresentation.requestOutcome('completed', 'unknown')).toBe('unknown');
    expect(StatusPresentation.requestOutcome('unknown', 'verified_completion')).toBe('unknown');
  });

  it('describes a known incomplete request without interpreting unknown evidence as success', () => {
    expect(StatusPresentation.turnStatus('unknown', 'requested_action_unverified')).toBe('incomplete');
    expect(StatusPresentation.requestOutcome('unknown', 'requested_action_unverified')).toBe('action_unverified');
    expect(StatusPresentation.turnStatus('unknown', 'final_answer_missing')).toBe('incomplete_response');
    expect(StatusPresentation.requestOutcome('unknown', 'incomplete_summary')).toBe('response_incomplete');
    expect(StatusPresentation.requestOutcome('unknown', 'arbitrary text')).toBe('unknown');
    expect(StatusPresentation.requestOutcome('running', 'requested_action_unverified')).toBe('in_progress');
  });

  it('counts only explicitly observed and bounded suppressed candidates, not ledger block records', () => {
    expect(StatusPresentation.observedSuppression()).toEqual({ count: null, observedRounds: 0, retainedRounds: 0 });
    expect(
      StatusPresentation.observedSuppression([
        { responseObserved: true, suppressedCalls: 0 },
        { responseObserved: true, suppressedCalls: 2 },
        { responseObserved: false, suppressedCalls: 99 },
        { responseObserved: true, suppressedCalls: -1 },
        { responseObserved: true, suppressedCalls: 'private-count' },
      ])
    ).toEqual({ count: 2, observedRounds: 2, retainedRounds: 5 });
    expect(
      StatusPresentation.observedSuppression(
        Array.from({ length: 110 }, () => ({
          responseObserved: true,
          suppressedCalls: 1,
        }))
      )
    ).toEqual({ count: 100, observedRounds: 100, retainedRounds: 100 });
    expect(StatusPresentation.label('toolError', 'scope_target_missing')).toBe('Scope target rejected');
    expect(StatusPresentation.label('toolError', 'context_consistency_failed')).toBe(
      'Data context consistency check failed'
    );
    expect(StatusPresentation.label('toolError', 'private-error')).toBe('Unknown');
  });

  it('supports bilingual source and evidence presentations without reflecting arbitrary codes or accessing data', () => {
    const translate = value => chinese.messages[value];
    expect(StatusPresentation.label('turn', 'completed', translate)).toBe('已完成');
    expect(StatusPresentation.label('source', 'unverified', translate)).toBe('未验证来源（仅预览）');
    expect(StatusPresentation.label('source', 'loading', translate)).toBe('正在加载来源');
    expect(StatusPresentation.label('evidenceComparison', 'matches_reference', translate)).toBe('与提供的参考一致');
    expect(StatusPresentation.label('reportReference', 'recorded_run_reference', translate)).toContain('未重新核查');
    expect(StatusPresentation.label('conversationReference', 'linked', translate)).toBe('已关联对话');
    expect(StatusPresentation.label('requestOutcome', 'response_incomplete', translate)).toContain('未核实');
    expect(StatusPresentation.label('source', 'private-file')).toBe('Unknown');
    expect(StatusPresentation.label('__proto__', 'verified')).toBe('Unknown');
    expect(StatusPresentation.label('source', '__proto__')).toBe('Unknown');
    expect(
      StatusPresentation.label('source', {
        toString() {
          throw new Error('must not coerce');
        },
      })
    ).toBe('Unknown');
  });
});
