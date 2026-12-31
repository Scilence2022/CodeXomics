/**
 * `sanitizeResultForLLM` bounds one tool result to 50KB, but nothing bounded
 * their sum: a long agentic turn could append twenty of them and overflow the
 * provider's context window. The overflow surfaced as a generic
 * "Unexpected Error" with the real reason inside a provider response body.
 *
 * Trimming has to stay protocol-safe. An assistant `tool_calls` entry whose
 * `tool` message was dropped is rejected outright by OpenAI-compatible
 * providers, so the budget may never split that pair.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const LLMConfigManager = require('../../src/renderer/modules/LLMConfigManager.js');
const ChatManager = require('../../src/renderer/modules/ChatManager.js');
const { createAgentLoopHarness, openAiToolCall } = require('../helpers/agent-loop-harness.js');

function createManager(maxContextTokens) {
  const cm = Object.create(ChatManager.prototype);
  cm.configManager = { get: (path, fallback) => (path === 'llm.maxContextTokens' ? maxContextTokens : fallback) };
  return cm;
}

const toolRound = (id, resultSize) => [
  {
    role: 'assistant',
    content: null,
    tool_calls: [{ id, type: 'function', function: { name: 'search_features', arguments: '{}' } }],
  },
  { role: 'tool', tool_call_id: id, name: 'search_features', content: 'x'.repeat(resultSize) },
];

describe('conversation token budget', () => {
  it.each([
    ['zhongkeyu', 'deepseek-v4.1-flash', 1000000],
    ['zhongkeyu', 'deepseek-v4.1-flash-1214', 1000000],
    ['zhongkeyu', 'deepseek-v4.1-flash-dsh', 1000000],
    ['zhongkeyu', 'deepseek-v4.1-flash-web', 1000000],
    ['deepseek', 'deepseek-flash', 1000000],
    ['openrouter', 'deepseek/deepseek-v4-pro', 1000000],
    ['openai', 'gpt-5.5', 1050000],
    ['google', 'gemini-3.5-flash', 1048576],
    ['minimax', 'MiniMax-M2.7', 204800],
    ['minimax_cn', 'MiniMax-M2.5-highspeed', 196608],
    ['moonshot', 'kimi-k2.5', 262144],
    ['glm', 'glm-4.6', 200000],
    ['qwen', 'qwen3.5-plus', 1000000],
    ['xai', 'grok-4', 256000],
    ['mistral', 'codestral-latest', 256000],
    ['doubao', 'doubao-seed-1-6-250615', 256000],
    ['perplexity', 'sonar-pro', 200000],
    ['local', 'deepseek-v4.1-flash', 120000],
    ['zhongkeyu', 'deepseek-v4.1-flash-custom', 120000],
  ])('resolves %s / %s without a fresh model list', (providerKey, model, expected) => {
    const manager = createManager();
    manager.llmConfigManager = new LLMConfigManager(null, null);
    expect(manager.getConversationTokenBudget({ providerKey, model })).toBe(expected);
  });

  it('passes a 125403-token request on Zhongkeyu and rechecks a smaller fallback before dispatch', async () => {
    const harness = createAgentLoopHarness({ responses: ['ok'] });
    const llm = new LLMConfigManager(null, null);
    const selection = { providerKey: 'zhongkeyu', model: 'deepseek-v4.1-flash' };
    Object.assign(harness.chatManager.llmConfigManager, {
      getRequestModelSelection: () => selection,
      getModelContextWindow: llm.getModelContextWindow.bind(llm),
    });
    await harness.send('check context');
    const options = harness.lastOptions;
    expect(options.contextTokenBudget).toBe(1000000);
    const history = [...toolRound('previous', 490000), { role: 'user', content: 'continue' }];
    expect(harness.chatManager.enforceConversationTokenBudget(history, options)).toBeNull();
    expect(history[1].content.length).toBe(490000);
    const payload = { max_tokens: 4000, messages: [{ role: 'user', content: '' }] };
    payload.messages[0].content = 'x'.repeat(121403 * 4 - JSON.stringify(payload).length);
    let dispatched = 0;
    llm.fetchWithGuards = async () => ++dispatched;
    const send = (key, model) => llm.requestHistoryPayload('', {}, key, model, payload, options, true);
    await expect(send(selection.providerKey, selection.model)).resolves.toBe(1);
    await expect(send('local', 'unknown')).rejects.toThrow(/125403.*120000/);
    expect(dispatched).toBe(1);
    for (const limit of [0, 120000]) {
      const manager = createManager(limit);
      manager.llmConfigManager = llm;
      expect(manager.getConversationTokenBudget(selection)).toBe(limit);
    }
  });

  it('leaves a transcript inside the budget untouched', () => {
    const manager = createManager(100000);
    const history = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'find things' },
      ...toolRound('call_1', 100),
    ];
    const before = JSON.parse(JSON.stringify(history));

    expect(manager.enforceConversationTokenBudget(history, { originalMessage: 'find things' })).toBeNull();
    expect(history).toEqual(before);
  });

  it('reserves room for advertised schemas and output before trimming', () => {
    const manager = createManager(4000);
    const history = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'find things' },
      ...toolRound('older', 6000),
      ...toolRound('latest', 100),
    ];
    const options = {
      originalMessage: 'find things',
      tools: [{ type: 'function', function: { name: 'lookup', description: 'x'.repeat(2000) } }],
      outputTokens: 2400,
    };
    const report = manager.enforceConversationTokenBudget(history, options);
    expect(report.reserved).toBeGreaterThan(2900);
    expect(report.after).toBeLessThanOrEqual(4000);
    expect(history.find(message => message.tool_call_id === 'older').content).toContain('Result omitted');
  });

  it('compacts old tool results before dropping anything', () => {
    const manager = createManager(4000);
    const history = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'find things' },
      ...toolRound('call_1', 40000),
      ...toolRound('call_2', 40000),
      ...toolRound('call_3', 200),
    ];

    const report = manager.enforceConversationTokenBudget(history, { originalMessage: 'find things' });

    expect(report).not.toBeNull();
    expect(report.compactedResults).toBeGreaterThan(0);
    expect(report.after).toBeLessThan(report.before);
    // Compaction keeps the message, so the pairing survives.
    expect(history.filter(message => message.role === 'tool')).toHaveLength(3);
    expect(history.find(message => message.tool_call_id === 'call_1').content).toContain('Result omitted');
  });

  it('never leaves a tool_call without its tool message', () => {
    const manager = createManager(4000);
    const history = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'find things' },
      ...toolRound('call_1', 200000),
      ...toolRound('call_2', 200000),
      ...toolRound('call_3', 200000),
      ...toolRound('call_4', 200000),
      { role: 'user', content: 'and now summarise' },
    ];

    manager.enforceConversationTokenBudget(history, { originalMessage: 'find things' });

    const callIds = history.flatMap(message => (message.tool_calls || []).map(call => call.id));
    const resultIds = history.filter(message => message.role === 'tool').map(message => message.tool_call_id);
    expect(new Set(resultIds)).toEqual(new Set(callIds));
  });

  it('protects the system message and the request being worked on', () => {
    const manager = createManager(4000);
    const history = [
      { role: 'system', content: 'system prompt that must survive' },
      { role: 'user', content: 'the original request' },
      ...toolRound('call_1', 200000),
      ...toolRound('call_2', 200000),
      ...toolRound('call_3', 200000),
    ];

    manager.enforceConversationTokenBudget(history, { originalMessage: 'the original request' });

    expect(history[0].content).toBe('system prompt that must survive');
    expect(history.some(message => message.content === 'the original request')).toBe(true);
  });

  it('reports nothing when every oversized message is still needed', () => {
    const manager = createManager(4000);
    const history = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'req' },
      ...toolRound('only', 500000),
    ];

    expect(manager.enforceConversationTokenBudget(history, { originalMessage: 'req' })).toBeNull();
    expect(history).toHaveLength(4);
  });

  it('keeps the most recent exchange intact', () => {
    const manager = createManager(4000);
    const history = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'req' },
      ...toolRound('old', 200000),
      ...toolRound('recent', 300),
    ];

    manager.enforceConversationTokenBudget(history, { originalMessage: 'req' });

    const recent = history.find(message => message.tool_call_id === 'recent');
    expect(recent.content).toBe('x'.repeat(300));
  });

  it.each([-1, '', '   ', 'NaN', false, []])('does not disable limits for invalid value %j', value => {
    expect(createManager(value).getConversationTokenBudget()).toBe(120000);
  });

  it.each(['native', 'text'])('protects the latest %s results together with their state digest', protocol => {
    const manager = createManager(4000);
    const transcript = manager.getTranscriptService();
    const latest =
      protocol === 'native'
        ? toolRound('latest', 6600)
        : [{ role: 'assistant', content: 'call' }, transcript.createToolExecutionFeedbackMessage('y'.repeat(6600))];
    const history = [{ role: 'system', content: 'prompt' }, ...toolRound('old', 20000), ...latest];
    manager.appendToolExecutionStateMessage(history, {
      originalMessage: 'request',
      records: [{ tool: 'read', id: 'r', status: 'success' }],
    });
    const before = latest[1].content;
    expect(transcript.buildTranscriptGroups(history).at(-1)).toEqual({ start: 3, end: 5 });
    manager.enforceConversationTokenBudget(history, { outputTokens: 2600 });
    expect(history.at(-2).content).toBe(before);
    expect(history.at(-1).content).toContain('Tool Execution State');
    expect(JSON.stringify(history)).not.toContain('__codexomicsExecutionState');
  });

  it('is disabled by explicit zero', () => {
    const manager = createManager(0);
    const history = [{ role: 'system', content: 'system' }, ...toolRound('call_1', 500000)];

    expect(manager.enforceConversationTokenBudget(history, {})).toBeNull();
    expect(manager.getConversationTokenBudget()).toBe(0);
  });

  it('floors an unusably small configured budget', () => {
    expect(createManager(10).getConversationTokenBudget()).toBe(4000);
    expect(createManager('nonsense').getConversationTokenBudget()).toBe(120000);
  });

  it('bounds a real multi-round turn instead of growing without limit', async () => {
    const bigResult = { rows: Array.from({ length: 4000 }, (_, index) => `row-${index}`) };
    const harness = createAgentLoopHarness({
      config: { 'llm.functionCallRounds': 6, 'llm.maxContextTokens': 6000 },
      responses: [
        openAiToolCall('search_features', { query: 'a' }, { id: 'c1' }),
        openAiToolCall('search_features', { query: 'b' }, { id: 'c2' }),
        openAiToolCall('search_features', { query: 'c' }, { id: 'c3' }),
        'Here is the summary.',
      ],
      tools: { search_features: () => ({ success: true, ...bigResult }) },
    });

    await harness.send('search for a, then b, then c, then summarise');

    const manager = harness.chatManager;
    const finalTokens = manager.estimateConversationTokens(harness.lastRequest);
    expect(finalTokens).toBeLessThanOrEqual(6000);

    // Still a valid exchange after trimming.
    const callIds = harness.lastRequest.flatMap(message => (message.tool_calls || []).map(call => call.id));
    const resultIds = harness.lastRequest
      .filter(message => message.role === 'tool')
      .map(message => message.tool_call_id);
    expect(new Set(resultIds)).toEqual(new Set(callIds));
  });
});
