import LLMConfigManagerClass from '../../src/renderer/modules/LLMConfigManager.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function jsonResponse(data) {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    json: vi.fn(async () => data),
    text: vi.fn(async () => JSON.stringify(data)),
  };
}

describe('LLM provider response normalization', () => {
  let manager;

  beforeEach(() => {
    manager = new LLMConfigManagerClass({}, null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('OpenAI-compatible responses', () => {
    it('keeps normal prose backward-compatible and includes reasoning text', () => {
      const response = manager.normalizeOpenAICompatibleResponse({
        choices: [
          {
            message: {
              role: 'assistant',
              content: 'The answer.',
              reasoning_content: 'I checked the evidence.',
            },
            finish_reason: 'stop',
          },
        ],
      });

      expect(response).toBe('<think>\nI checked the evidence.\n</think>\nThe answer.');
    });

    it('preserves native tool_calls, reasoning, and the choice finish reason', () => {
      const toolCalls = [
        {
          id: 'call_lysC',
          type: 'function',
          function: { name: 'find_gene_by_name', arguments: '{"gene_name":"lysC"}' },
        },
      ];
      const response = manager.normalizeOpenAICompatibleResponse(
        {
          choices: [
            {
              message: {
                role: 'assistant',
                content: 'I will locate it.',
                reasoning_content: 'A genome lookup is required.',
                tool_calls: toolCalls,
              },
              finish_reason: 'tool_calls',
            },
          ],
        },
        'openai'
      );

      expect(response).toMatchObject({
        provider: 'openai',
        role: 'assistant',
        finish_reason: 'tool_calls',
        reasoning_content: 'A genome lookup is required.',
        tool_calls: toolCalls,
      });
      expect(response.content).toContain('<think>\nA genome lookup is required.\n</think>');
      expect(response.content).toContain('I will locate it.');
    });

    it('preserves legacy function_call and abnormal text-only finishes', () => {
      const legacyCall = manager.normalizeOpenAICompatibleResponse({
        choices: [
          {
            message: {
              content: null,
              function_call: { name: 'find_gene_by_name', arguments: '{"gene_name":"lysC"}' },
            },
            finish_reason: 'function_call',
          },
        ],
      });
      const truncated = manager.normalizeOpenAICompatibleResponse({
        choices: [{ message: { content: 'Partial answer' }, finish_reason: 'length' }],
      });

      expect(legacyCall.function_call.name).toBe('find_gene_by_name');
      expect(legacyCall.finish_reason).toBe('function_call');
      expect(truncated).toMatchObject({ content: 'Partial answer', finish_reason: 'length' });
    });
  });

  describe('Gemini responses', () => {
    it('preserves every original part, functionCall, and finishReason', () => {
      const parts = [
        { text: 'I will locate the gene.' },
        { functionCall: { name: 'find_gene_by_name', args: { gene_name: 'lysC' } } },
      ];
      const response = manager.normalizeGoogleResponse({
        candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }],
      });

      expect(response.provider).toBe('google');
      expect(response.finishReason).toBe('STOP');
      expect(response.content.parts).toEqual(parts);
      expect(response.content.parts[1].functionCall.name).toBe('find_gene_by_name');
    });

    it('returns an envelope for an abnormal finish and a reasoning-aware string for normal prose', () => {
      const truncated = manager.normalizeGoogleResponse({
        candidates: [{ content: { parts: [{ text: 'Partial answer' }] }, finishReason: 'MAX_TOKENS' }],
      });
      const normal = manager.normalizeGoogleResponse({
        candidates: [
          {
            content: {
              parts: [{ text: 'Gemini reasoning.', thought: true }, { text: 'Complete answer.' }],
            },
            finishReason: 'STOP',
          },
        ],
      });

      expect(truncated.finishReason).toBe('MAX_TOKENS');
      expect(truncated.content.parts[0].text).toBe('Partial answer');
      expect(normal).toBe('<think>\nGemini reasoning.\n</think>\nComplete answer.');
    });

    it('preserves an abnormal candidate even when Google omits content parts', () => {
      const blocked = manager.normalizeGoogleResponse({
        candidates: [{ finishReason: 'SAFETY', safetyRatings: [{ category: 'HARM_CATEGORY_DANGEROUS' }] }],
      });

      expect(blocked).toMatchObject({ provider: 'google', finishReason: 'SAFETY' });
    });

    it('returns an empty normal candidate for bounded outer-loop recovery', () => {
      const empty = manager.normalizeGoogleResponse({ candidates: [{ finishReason: 'STOP' }] });

      expect(empty).toMatchObject({ provider: 'google', finishReason: 'STOP' });
      expect(empty.content.parts).toEqual([]);
    });
  });

  describe('with-history provider paths', () => {
    it('returns the OpenAI structured envelope instead of only message content', async () => {
      const toolCalls = [
        {
          id: 'call_1',
          type: 'function',
          function: { name: 'find_gene_by_name', arguments: '{"gene_name":"lysC"}' },
        },
      ];
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          jsonResponse({
            choices: [{ message: { content: null, tool_calls: toolCalls }, finish_reason: 'tool_calls' }],
          })
        )
      );

      const response = await manager.sendOpenAIMessageWithHistory(
        { baseUrl: 'https://example.test/v1', apiKey: 'key', model: 'model' },
        [{ role: 'user', content: 'select lysC' }]
      );

      expect(response.tool_calls).toEqual(toolCalls);
      expect(response.finish_reason).toBe('tool_calls');
    });

    it('routes Gemini mixed responses through its normalizer', async () => {
      const geminiParts = [
        { text: 'Searching.' },
        { functionCall: { name: 'find_gene_by_name', args: { gene_name: 'lysC' } } },
      ];
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => jsonResponse({ candidates: [{ content: { parts: geminiParts }, finishReason: 'STOP' }] }))
      );
      const google = await manager.sendGoogleMessageWithHistory(
        { baseUrl: 'https://example.test', apiKey: 'key', model: 'model' },
        [{ role: 'user', content: 'select lysC' }]
      );

      expect(google.content.parts).toEqual(geminiParts);
      expect(google.finishReason).toBe('STOP');
    });

    it('preserves local OpenAI-like tool calls together with finish_reason', async () => {
      const toolCalls = [
        {
          id: 'local_1',
          type: 'function',
          function: { name: 'find_gene_by_name', arguments: { gene_name: 'lysC' } },
        },
      ];
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          jsonResponse({ choices: [{ message: { content: '', tool_calls: toolCalls }, finish_reason: 'tool_calls' }] })
        )
      );

      const response = await manager.sendLocalMessageWithHistory(
        { baseUrl: 'http://localhost:1234/v1', apiKey: '', model: 'local-model' },
        [{ role: 'user', content: 'select lysC' }]
      );

      expect(response.provider).toBe('local');
      expect(response.tool_calls).toEqual(toolCalls);
      expect(response.finish_reason).toBe('tool_calls');
    });
  });
});
