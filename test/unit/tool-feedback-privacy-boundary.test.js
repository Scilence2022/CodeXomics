import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import Transcript from '../../src/renderer/modules/chat/services/ConversationTranscriptService.js';

const require = createRequire(import.meta.url);
const { createAgentLoopHarness, openAiToolCall } = require('../helpers/agent-loop-harness.js');
const LIMIT = 10000;
const bytes = content => new TextEncoder().encode(content).length;
const largeText = () => 'private-marker:' + '界'.repeat(3500);
const toolResult = overrides => ({
  tool: 'neutral_lookup',
  tool_call_id: 'neutral-call',
  success: true,
  parameters: {},
  result: { data: largeText() },
  ...overrides,
});
const transcript = () =>
  new Transcript(
    {},
    {
      sanitizeResultForLLM: value => value,
      normalizeToolParams: (_, value) => value,
    }
  );

function assertOmitted(message, native = true) {
  expect(bytes(message.content)).toBeLessThanOrEqual(LIMIT);
  expect(message.content).not.toContain('private-marker');
  expect(message.content).not.toContain('执行成功');
  expect(message.content).not.toContain('executed successfully');
  expect(message.content).not.toContain('partially completed');
  if (native) {
    const receipt = JSON.parse(message.content);
    expect(receipt).toMatchObject({ payloadOmitted: true, limitUtf8Bytes: LIMIT });
    expect(receipt).not.toHaveProperty('success');
    expect(receipt).not.toHaveProperty('result');
    expect(receipt).not.toHaveProperty('error');
    expect(receipt.notice).toContain('Do not infer execution');
    expect(receipt.notice).toContain('Omission is not authorization to repeat the call.');
    return receipt;
  }
  expect(message.content).toContain('"payloadOmitted":true');
  expect(message.content).toContain('Do not infer execution');
  expect(message.content).toContain('Omission is not authorization to repeat the call.');
}

describe('final tool feedback privacy boundary', () => {
  it('retains exact boundary content and omits one extra byte or escaped JSON expansion', () => {
    const service = transcript();
    const boundary = 'x'.repeat(LIMIT - 2);
    const exact = service.buildToolResultMessage(toolResult({ result: boundary }));
    expect(bytes(exact.content)).toBe(LIMIT);
    expect(JSON.parse(exact.content)).toBe(boundary);
    assertOmitted(service.buildToolResultMessage(toolResult({ result: boundary + 'x' })));
    assertOmitted(service.buildToolResultMessage(toolResult({ result: '\\'.repeat(5000) })));
  });

  it('counts UTF-8 rather than JavaScript characters and leaves the original data and call id alone', () => {
    const service = transcript();
    const source = toolResult();
    const previous = structuredClone(source);
    expect(JSON.stringify(source.result).length).toBeLessThan(LIMIT);
    const message = service.buildToolResultMessage(source);
    expect(message.tool_call_id).toBe('neutral-call');
    const receipt = assertOmitted(message);
    expect(receipt.originalUtf8Bytes).toBe(bytes(JSON.stringify(source.result)));
    expect(source).toEqual(previous);
    expect(service.getMessageToolExecutions(message)[0].success).toBe(true);
  });

  it.each([
    { success: false, executionStatus: 'partial', result: { data: largeText() } },
    { success: false, executionStatus: 'failed', error: largeText(), errorCode: 'E_FIXTURE' },
    {
      success: false,
      executionStatus: 'failed',
      error: 'short',
      errorCode: 'E_FIXTURE',
      diagnostic: { detail: largeText() },
    },
  ])('omits oversized non-success feedback without changing the local status', overrides => {
    const service = transcript();
    const message = service.buildToolResultMessage(toolResult(overrides));
    assertOmitted(message);
    expect(service.getMessageToolExecutions(message)[0].success).toBe(false);
    expect(message.tool_call_id).toBe('neutral-call');
  });

  it('bounds trailing guidance; serialization failure carries no error details or success claim', () => {
    const service = transcript();
    assertOmitted(service.buildToolResultMessage(toolResult({ result: { small: true } }), largeText()));
    const circular = { marker: 'private-marker' };
    circular.self = circular;
    const receipt = assertOmitted(service.buildToolResultMessage(toolResult({ result: circular })));
    expect(receipt.reason).toBe('serialization_failed');
    expect(receipt.originalUtf8Bytes).toBeNull();
  });

  it('bounds whole fallback envelope and preserves local atomic history without raw excerpts', () => {
    const service = transcript();
    const round = [];
    const savedTurn = {};
    const toolResults = [
      toolResult({ tool_call_id: null, result: 'private-marker:' + 'a'.repeat(5500) }),
      toolResult({ tool_call_id: null, result: 'private-marker:' + 'b'.repeat(5500) }),
      toolResult({ tool_call_id: null, success: false, executionStatus: 'partial', result: { data: largeText() } }),
    ];
    expect(
      service.appendToolRoundToHistory(round, {
        savedTurn,
        toolsToExecute: toolResults.map(result => ({ tool_name: result.tool })),
        toolResults,
      })
    ).toBe('text');
    const feedback = round.filter(message => message.role === 'user');
    expect(feedback).toHaveLength(2);
    feedback.forEach(message => {
      expect(message.__codexomicsToolFeedback).toBe(true);
      assertOmitted(message, false);
    });
    expect(savedTurn.toolRounds[0].filter(message => message.role === 'user')).toEqual(
      feedback.map(message => ({ role: 'user', content: message.content }))
    );
    expect(toolResults[0].result).toContain('private-marker');
    assertOmitted(service.createToolExecutionFeedbackMessage(largeText()), false);
    const failedRound = [];
    service.appendToolRoundToHistory(failedRound, {
      toolsToExecute: [{ tool_name: 'neutral_lookup' }],
      toolResults: [toolResult({ tool_call_id: null, success: false, error: largeText() })],
    });
    assertOmitted(failedRound[1], false);
  });

  it('caps archived native and text rounds on replay using fresh objects', () => {
    const service = transcript();
    const rawNative = [
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'old', function: { name: 'neutral_lookup', arguments: '{}' } }],
      },
      { role: 'tool', tool_call_id: 'old', name: 'neutral_lookup', content: JSON.stringify({ data: largeText() }) },
    ];
    const rawText = [
      { role: 'assistant', content: '{"tool_name":"neutral_lookup","parameters":{}}' },
      { role: 'user', content: largeText() },
    ];
    const archive = structuredClone([rawNative, rawText]);
    const native = service.restoreToolRound(rawNative);
    const fallback = service.restoreToolRound(rawText);
    expect(native[0].tool_calls[0].id).toBe(native[1].tool_call_id);
    assertOmitted(native[1]);
    assertOmitted(fallback[1], false);
    expect([rawNative, rawText]).toEqual(archive);
  });

  it('preserves local receipt but omits its duplicate model-facing execution state digest', () => {
    const harness = createAgentLoopHarness();
    const state = {
      originalMessage: 'Check sample status',
      records: [{ id: 'fixture', status: 'success', tool: 'neutral_lookup', resultSummary: { data: largeText() } }],
    };
    const raw = structuredClone(state);
    const history = [];
    expect(harness.chatManager.appendToolExecutionStateMessage(history, state)).toBe(true);
    expect(history[0].content.startsWith('[Tool Execution State]')).toBe(true);
    assertOmitted(history[0], false);
    expect(state.records).toEqual(raw.records);
    expect(state.lastInjectedRecordCount).toBe(1);
  });

  it('covers the actual provider-facing ChatManager round without repeating the tool or changing its local output', async () => {
    const source = { success: true, value: largeText() };
    const harness = createAgentLoopHarness({
      advertisedTools: ['get_working_directory'],
      config: { 'llm.enableEarlyCompletion': false },
      responses: [
        openAiToolCall('get_working_directory', {}, { id: 'neutral' }),
        'Result unavailable in the transcript.',
      ],
      tools: { get_working_directory: () => source },
    });
    // Suppress existing diagnostic console output from the mocked large fixture;
    // assertions inspect the actual transcript supplied to the scripted provider.
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await harness.send('What is the working directory?');
    } finally {
      log.mockRestore();
    }
    expect(harness.requests.length).toBeGreaterThan(1);
    const messages = harness.requests[1];
    const toolMessage = messages.find(message => message.role === 'tool');
    expect(toolMessage.tool_call_id).toBe('neutral');
    assertOmitted(toolMessage);
    expect(messages.every(message => !String(message.content).includes('private-marker'))).toBe(true);
    expect(harness.toolCalls).toHaveLength(1);
    expect(source.value).toContain('private-marker');
    expect(harness.chatManager.getLastExecutionData().toolResults[0].result.value).toBe(source.value);
  });

  it('allows trusted get_skill workflow bodies above 10KB up to 32KB while still bounding oversized payloads', () => {
    const service = transcript();
    const skillPayload = {
      success: true,
      skill_id: 'molecular_cloning',
      name: 'molecular_cloning',
      tools_used: ['plan_cloning_strategy', 'design_and_verify_cloning'],
      guide: 'workflow-step: ' + 'a'.repeat(14500),
    };
    const serialized = JSON.stringify(skillPayload);
    expect(bytes(serialized)).toBeGreaterThan(LIMIT);
    expect(bytes(serialized)).toBeLessThan(32768);

    const message = service.buildToolResultMessage(
      toolResult({ tool: 'get_skill', tool_call_id: 'skill-call', result: skillPayload })
    );
    expect(JSON.parse(message.content)).toEqual(skillPayload);

    const replayed = service.restoreToolRound([
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'skill-call', function: { name: 'get_skill', arguments: '{"skill_id":"molecular_cloning"}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'skill-call', name: 'get_skill', content: serialized },
    ]);
    expect(JSON.parse(replayed[1].content)).toEqual(skillPayload);

    const oversizedSkill = service.buildToolResultMessage(
      toolResult({ tool: 'get_skill', tool_call_id: 'skill-huge', result: { guide: 'x'.repeat(34000) } })
    );
    const receipt = JSON.parse(oversizedSkill.content);
    expect(receipt).toMatchObject({ payloadOmitted: true, reason: 'size_limit', limitUtf8Bytes: 32768 });

    // Non-skill tools keep the strict 10KB privacy boundary.
    assertOmitted(service.buildToolResultMessage(toolResult({ tool: 'neutral_lookup', result: skillPayload })));
  });
});

describe('compact metadata for oversized local feedback', () => {
  it('retains only structured identifiers and pagination in both protocols', () => {
    const service = transcript();
    const source = toolResult({
      tool: 'manage_project',
      parameters: { action: 'list_files' },
      result: {
        items: [{ id: 'file_1', name: largeText(), path: '/private/report' }, { id: 'invalid id' }],
        nextOffset: 2,
        projectId: 'p',
        total: 10,
      },
    });
    const message = service.buildToolResultMessage(source);
    expect(JSON.parse(message.content)).toMatchObject({
      executionStatus: 'success',
      payloadOmitted: true,
      truncatedBySizeLimit: true,
      suggestedPageSize: 5,
      fileIds: ['file_1'],
      projectId: 'p',
      nextOffset: 2,
      total: 10,
    });
    expect(JSON.parse(message.content)).not.toHaveProperty('detailsOmitted');
    const fallback = [];
    service.appendToolRoundToHistory(fallback, {
      toolsToExecute: [{ tool_name: 'manage_project' }],
      toolResults: [{ ...source, tool_call_id: null }],
    });
    expect(fallback[1].content).toContain('file_1');
    for (const result of [message, fallback[1]]) expect(result.content).not.toMatch(/private|invalid id/);
  });

  it('allows opaque handles only for registered built-ins', () => {
    const service = transcript();
    const source = toolResult({ result: { result: { artifactId: 'job_42', data: largeText() } } });
    assertOmitted(service.buildToolResultMessage(source));
    service.chatManager.builtInToolsMap = new Map([[source.tool, {}]]);
    const message = service.buildToolResultMessage(source);
    expect(JSON.parse(message.content)).toEqual({
      executionStatus: 'success',
      payloadOmitted: true,
      artifactId: 'job_42',
    });
    expect(message.content).not.toContain('private-marker');
  });
});

it('keeps a local receipt when the field sanitizer collapses an oversized nested object first', () => {
  const { chatManager } = createAgentLoopHarness();
  chatManager.builtInToolsMap = new Map([['local_export', {}]]);
  const result = toolResult({
    tool: 'local_export',
    result: { result: { artifactId: 'record_1', body: 'z'.repeat(70000) } },
  });
  const message = chatManager.getTranscriptService().buildToolResultMessage(result);
  expect(JSON.parse(message.content)).toMatchObject({ artifactId: 'record_1', payloadOmitted: true });
  expect(bytes(message.content)).toBeLessThan(LIMIT);
});
