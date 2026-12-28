/**
 * Tool selection runs once, before the first round, off keyword matching
 * against the user's opening message — and `analyzeLLMResponse` rejects any
 * call for a tool that selection did not advertise. Anything missed on round 1
 * was therefore unreachable for the rest of the turn: the model kept re-issuing
 * a call that could never succeed until the round budget ran out. A composite
 * request ("find the gene, then BLAST it") fails exactly this way when only the
 * first clause matched.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { createAgentLoopHarness, openAiToolCall } = require('../helpers/agent-loop-harness.js');
const DynamicToolsSnapshotAdapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter.js');
const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');

const objectSchema = properties => ({
  type: 'object',
  properties: Object.fromEntries(properties.map(name => [name, { type: 'string' }])),
});

// Registry entries need real schemas: analyzeLLMResponse validates arguments
// against them, and a schemaless tool rejects every call as invalid.
const REGISTRY = [
  { name: 'find_gene_by_name', description: 'Find a gene', parameters: objectSchema(['name', 'geneName']) },
  { name: 'run_blast_search', description: 'Run BLAST', parameters: objectSchema(['sequence']) },
  { name: 'design_primers', description: 'Design primers', parameters: objectSchema(['name', 'geneName']) },
  { name: 'export_fasta_sequence', description: 'Export FASTA', parameters: objectSchema(['filePath']) },
];

describe('mid-turn tool expansion', () => {
  it('advertises a tool the first-round selection missed and lets the model retry', async () => {
    const harness = createAgentLoopHarness({
      advertisedTools: ['find_gene_by_name'],
      registryTools: REGISTRY,
      responses: [
        openAiToolCall('find_gene_by_name', { geneName: 'lysC' }, { id: 'c1' }),
        // The BLAST step was never advertised; before expansion this call was
        // dropped and the round counted as a protocol failure.
        openAiToolCall('run_blast_search', { sequence: 'ATGC' }, { id: 'c2' }),
        openAiToolCall('run_blast_search', { sequence: 'ATGC' }, { id: 'c3' }),
        'Found lysC and ran BLAST on it.',
      ],
      tools: {
        find_gene_by_name: () => ({ success: true, gene: 'lysC' }),
        run_blast_search: () => ({ success: true, hits: 3 }),
      },
    });

    const answer = await harness.send('find the lysC gene and then BLAST it');

    expect(harness.toolCalls.map(call => call.tool_name)).toEqual(['find_gene_by_name', 'run_blast_search']);
    expect(answer).toBe('Found lysC and ran BLAST on it.');
  });

  it('tells the model the tool is now callable', async () => {
    const harness = createAgentLoopHarness({
      advertisedTools: ['find_gene_by_name'],
      registryTools: REGISTRY,
      responses: [openAiToolCall('run_blast_search', { sequence: 'ATGC' }, { id: 'c1' }), 'Done.'],
      tools: { run_blast_search: () => ({ success: true }) },
    });

    await harness.send('run a BLAST search on this sequence');

    const notice = harness.requests[1].find(message => String(message.content).includes('[Tool Availability]'));
    expect(notice).toBeDefined();
    expect(notice.content).toContain('run_blast_search');
  });

  it('adds the tool to the schemas sent to the provider', async () => {
    const harness = createAgentLoopHarness({
      advertisedTools: ['find_gene_by_name'],
      registryTools: REGISTRY,
      responses: [openAiToolCall('run_blast_search', { sequence: 'ATGC' }, { id: 'c1' }), 'Done.'],
      tools: { run_blast_search: () => ({ success: true }) },
    });

    await harness.send('run a BLAST search on this sequence');

    const advertisedNames = harness.chatManager.currentNativeTools.map(tool => tool.function.name);
    expect(advertisedNames).toContain('run_blast_search');
  });

  it('appends rather than rebuilds, so the existing prefix order is preserved', async () => {
    const harness = createAgentLoopHarness({
      advertisedTools: ['find_gene_by_name'],
      registryTools: REGISTRY,
      responses: [openAiToolCall('run_blast_search', { sequence: 'ATGC' }, { id: 'c1' }), 'Done.'],
      tools: { run_blast_search: () => ({ success: true }) },
    });
    harness.chatManager.currentNativeTools = [
      { type: 'function', function: { name: 'find_gene_by_name', description: 'x', parameters: { type: 'object' } } },
    ];

    await harness.send('run a BLAST search on this sequence');

    expect(harness.chatManager.currentNativeTools.map(tool => tool.function.name)).toEqual([
      'find_gene_by_name',
      'run_blast_search',
    ]);
  });

  it('does not advertise a tool this build does not have', async () => {
    const harness = createAgentLoopHarness({
      advertisedTools: ['find_gene_by_name'],
      registryTools: REGISTRY,
      responses: [openAiToolCall('summon_a_unicorn', {}, { id: 'c1' }), 'I cannot do that.'],
      tools: {},
    });

    await harness.send('run summon_a_unicorn on this genome');

    expect(harness.chatManager.currentNativeTools.map(tool => tool.function?.name)).not.toContain('summon_a_unicorn');
    expect(harness.toolCalls).toEqual([]);
  });

  it('bounds how many times one turn may widen the tool set', () => {
    const harness = createAgentLoopHarness({ advertisedTools: ['find_gene_by_name'], registryTools: REGISTRY });
    const manager = harness.chatManager;
    const state = manager.createToolExecutionState('do everything');
    const rejected = tool => ({
      invalidToolCalls: [{ tool_name: tool, reason: `Tool was not advertised for the current request: ${tool}` }],
    });

    expect(manager.expandAdvertisedToolsForRejectedCalls(rejected('run_blast_search'), state).expanded).toBe(true);
    expect(manager.expandAdvertisedToolsForRejectedCalls(rejected('design_primers'), state).expanded).toBe(true);
    expect(manager.expandAdvertisedToolsForRejectedCalls(rejected('export_fasta_sequence'), state).expanded).toBe(true);
    // Fourth attempt is over the per-turn budget and reports exhaustion explicitly.
    expect(manager.expandAdvertisedToolsForRejectedCalls(rejected('export_fasta_sequence'), state)).toMatchObject({
      expanded: false,
      budgetExhausted: true,
      blockedTools: ['export_fasta_sequence'],
    });
    expect(state.toolExpansionAttempts).toBe(3);
  });

  it('appends declared follow_up workflow companions during mid-turn expansion so multi-step cloning stays within budget', () => {
    const adapter = new DynamicToolsSnapshotAdapter(manifest, {});
    const harness = createAgentLoopHarness({ advertisedTools: ['find_gene_by_name'] });
    const manager = harness.chatManager;
    manager.dynamicTools = adapter;
    const state = manager.createToolExecutionState('thrA');
    const rejected = tool => ({
      invalidToolCalls: [{ tool_name: tool, reason: `Tool was not advertised for the current request: ${tool}` }],
    });

    // Attempt 1: expanding plan_cloning_strategy also brings in design_and_verify_cloning.
    const first = manager.expandAdvertisedToolsForRejectedCalls(rejected('plan_cloning_strategy'), state);
    expect(first.expanded).toBe(true);
    expect(first.addedTools[0]).toBe('plan_cloning_strategy');
    expect(first.addedTools).toContain('design_and_verify_cloning');
    expect(state.toolExpansionAttempts).toBe(1);

    // Attempt 2: if a downstream tool is expanded directly (e.g. design_and_verify_cloning from a fresh turn),
    // its follow_up companions (open_construct_in_tab, export_cloning_protocol, simulate_gel_electrophoresis)
    // come along in one shot.
    const harness2 = createAgentLoopHarness({ advertisedTools: ['find_gene_by_name'] });
    const manager2 = harness2.chatManager;
    manager2.dynamicTools = adapter;
    const state2 = manager2.createToolExecutionState('thrA');
    const second = manager2.expandAdvertisedToolsForRejectedCalls(rejected('design_and_verify_cloning'), state2);
    expect(second.expanded).toBe(true);
    expect(second.addedTools).toEqual(
      expect.arrayContaining([
        'design_and_verify_cloning',
        'open_construct_in_tab',
        'export_cloning_protocol',
        'simulate_gel_electrophoresis',
      ])
    );
    expect(state2.toolExpansionAttempts).toBe(1);
    const nativeNames = manager2.currentNativeTools.map(tool => tool.function.name);
    expect(nativeNames).toContain('export_cloning_protocol');
  });

  it('carries recent session workflow tools into short follow-up turns without leaking into benchmarks or unrelated queries', async () => {
    const adapter = new DynamicToolsSnapshotAdapter(manifest, {});
    const cloningTools = [
      'plan_cloning_strategy',
      'design_and_verify_cloning',
      'simulate_gel_electrophoresis',
      'open_construct_in_tab',
      'export_cloning_protocol',
    ];

    // Bare follow-up like "thrA" carries forward active cloning workflow tools on round 1.
    const followUp = await adapter.generateDynamicSystemPrompt(
      'thrA',
      {
        hasData: true,
        genomeBrowser: { currentChromosome: 'U00096', availableChromosomes: ['U00096'] },
        recentSessionTools: cloningTools,
      },
      { selectionLimit: 24, nativeFunctionCalling: true }
    );
    for (const tool of cloningTools) {
      expect(followUp.toolsUsed, tool).toContain(tool);
    }

    // ChatManager records recentSessionTools in interactive mode, resets on clear, and ignores them in benchmark mode.
    const harness = createAgentLoopHarness({ advertisedTools: ['find_gene_by_name'] });
    const manager = harness.chatManager;
    manager.clearPendingAttachments = () => {};
    manager.recordRecentSessionTools(cloningTools);
    expect(manager.getRecentSessionTools()).toEqual(cloningTools);

    manager.benchmarkAutomationActive = true;
    expect(manager.getRecentSessionTools()).toEqual([]);
    manager.benchmarkAutomationActive = false;

    manager.resetChatDisplay();
    expect(manager.getRecentSessionTools()).toEqual([]);
  });

  it('carries recent tools on explicit continuations with multiple matches, but not why questions', async () => {
    const adapter = new DynamicToolsSnapshotAdapter(manifest, {});
    const recent = 'open_new_view';
    adapter.selectRelevantTools = () => ['get_current_state', 'get_genome_info', 'list_genome_tabs']
      .map(name => adapter.toolsByName.get(name));
    const context = { hasData: true, recentSessionTools: [recent] };
    const select = (message, selectionLimit = 8) =>
      adapter.generateDynamicSystemPrompt(message, context, { selectionLimit, nativeFunctionCalling: true });
    expect((await select('用这个实验方法构建一个新的版本')).toolsUsed).toContain(recent);
    expect((await select('Make another one using the same method')).toolsUsed).toContain(recent);
    expect((await select('Make another one', 3)).toolsUsed).not.toContain(recent);
    adapter.selectRelevantTools = () => [];
    const question = await select('为什么不能通过其他方式处理吗？');
    expect(question.toolsUsed).not.toContain(recent);
    expect(question.systemPrompt).toContain('Distinguish observed facts');
    expect((await select('Why did it fail? Then open a new view.')).systemPrompt).not.toContain('Do not resume');
  });

  it('does nothing when no call was rejected as unadvertised', () => {
    const harness = createAgentLoopHarness({ advertisedTools: ['find_gene_by_name'], registryTools: REGISTRY });
    const manager = harness.chatManager;

    const result = manager.expandAdvertisedToolsForRejectedCalls(
      { invalidToolCalls: [{ tool_name: 'find_gene_by_name', reason: 'Tool arguments failed schema validation' }] },
      manager.createToolExecutionState('find lysC')
    );

    expect(result.expanded).toBe(false);
  });

  it('does nothing when the dynamic registry is unavailable', () => {
    const harness = createAgentLoopHarness({ advertisedTools: ['find_gene_by_name'] });
    const manager = harness.chatManager;

    const result = manager.expandAdvertisedToolsForRejectedCalls(
      {
        invalidToolCalls: [
          {
            tool_name: 'run_blast_search',
            reason: 'Tool was not advertised for the current request: run_blast_search',
          },
        ],
      },
      manager.createToolExecutionState('blast it')
    );

    expect(result.expanded).toBe(false);
  });
});
