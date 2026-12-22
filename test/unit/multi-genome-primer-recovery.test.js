import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';

const require = createRequire(import.meta.url);
const { isReadOnlyToolName, isReadOnlyToolCall } = require('../../src/shared/tool-side-effects.js');
const { ToolGateway, isFanoutSafeTool } = require('../../src/main/tool-gateway.js');
const TurnRecovery = require('../../src/renderer/modules/chat/services/TurnRecovery.js');
const ToolCallReview = require('../../src/renderer/modules/chat/services/ToolCallReview.js');
const DynamicToolsSnapshotAdapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter.js');
const StrictAutomaticEvaluator = require('../../src/renderer/modules/benchmark-suites/StrictAutomaticEvaluator.js');
if (typeof globalThis.window === 'undefined') globalThis.window = {};
if (typeof globalThis.BenchmarkEvaluatorBase === 'undefined') {
  require('../../src/renderer/modules/benchmark-suites/BenchmarkEvaluatorBase.js');
  globalThis.BenchmarkEvaluatorBase = globalThis.window.BenchmarkEvaluatorBase;
}
require('../../src/renderer/modules/benchmark-suites/AutomaticSimpleSuite.js');
require('../../src/renderer/modules/benchmark-suites/AutomaticComplexSuite.js');
const AutomaticSimpleSuite = globalThis.window.AutomaticSimpleSuite;
const AutomaticComplexSuite = globalThis.window.AutomaticComplexSuite;
const BuiltInToolsIntegration = require('../../tools_registry/builtin_tools_integration.js');
const { createAgentLoopHarness } = require('../helpers/agent-loop-harness.js');

const snapshot = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'tools_registry/generated/tool-registry-manifest.json'), 'utf8')
);

describe('1. Read-only classification for design_primers and fan-out guidance', () => {
  it('treats design_primers as read-only while keeping save_primer mutating', () => {
    expect(isReadOnlyToolName('design_primers')).toBe(true);
    expect(isReadOnlyToolCall('design_primers', { geneName: 'lysC' })).toBe(true);
    expect(isFanoutSafeTool('design_primers', { geneName: 'lysC' })).toBe(true);

    expect(isReadOnlyToolName('save_primer')).toBe(false);
    expect(isFanoutSafeTool('save_primer', { name: 'p1' })).toBe(false);
  });

  it('guides callers to pass windowId directly when run_on_tabs rejects a mutating tool', async () => {
    const gateway = new ToolGateway({ getWindowRegistry: () => new Map() });
    const result = await gateway.executeOnWindows({
      toolName: 'save_primer',
      parameters: { name: 'p1' },
      windowIds: ['win_1'],
    });
    expect(result.success).toBe(false);
    expect(result.error).toContain("call 'save_primer' directly with its windowId");
  });
});

describe('2. TurnRecovery allows corrective retry on run_on_tabs failures', () => {
  it('allows automatic retry for run_on_tabs and compare_genomes', () => {
    const minimalChat = { services: {} };
    expect(TurnRecovery.canAutomaticallyRetryToolFailures(minimalChat, [{ tool: 'run_on_tabs' }])).toBe(true);
    expect(TurnRecovery.canAutomaticallyRetryToolFailures(minimalChat, [{ tool: 'compare_genomes' }])).toBe(true);
  });

  it('allows automatic retry via multi_tab_operations policy', () => {
    const policyChat = {
      services: {
        context: {
          getToolExecutionPolicy: () => ({
            capabilityPolicy: {
              getPolicyForTool: name => (name === 'get_analysis_run' ? { name: 'multi_tab_operations' } : null),
            },
          }),
        },
      },
    };
    expect(TurnRecovery.canAutomaticallyRetryToolFailures(policyChat, [{ tool: 'get_analysis_run' }])).toBe(true);
  });
});

describe('3. Skill tool advertisement, mid-turn windowId routing, and CJK primer keywords', () => {
  it('includes windowId and expected_genome when expanding tools mid-turn in multi-genome mode', () => {
    const adapter = new DynamicToolsSnapshotAdapter(snapshot, {});
    const chat = {
      dynamicTools: adapter,
      currentNativeTools: [],
      lastSystemPromptMetadata: { selectedTools: [], selectedToolCount: 0 },
      workspaceWindows: [
        { windowId: 'win_1', genomeName: 'ECOLI.gbk' },
        { windowId: 'win_2', genomeName: 'PBR322.gb' },
      ],
      workspaceScope: { mode: 'selected', windowIds: ['win_1', 'win_2'] },
    };

    const result = ToolCallReview.expandAdvertisedToolsForRejectedCalls(
      chat,
      {
        invalidToolCalls: [
          {
            tool_name: 'design_primers',
            reason: 'Tool was not advertised for the current request: design_primers',
          },
        ],
      },
      {}
    );

    expect(result.expanded).toBe(true);
    expect(result.addedTools).toContain('design_primers');
    const schema = chat.currentNativeTools.find(t => t.function?.name === 'design_primers');
    expect(schema?.function?.parameters?.properties?.windowId).toBeDefined();
    expect(schema?.function?.parameters?.properties?.expected_genome).toBeDefined();
  });

  it('advertises tools declared by a loaded skill in getSkill() with multi-genome routing params', async () => {
    const adapter = new DynamicToolsSnapshotAdapter(snapshot, {});
    const harness = createAgentLoopHarness({ advertisedTools: ['get_skill'] });
    const manager = harness.chatManager;
    manager.dynamicTools = adapter;
    manager.currentNativeTools = [];
    manager.lastSystemPromptMetadata = { selectedTools: [{ name: 'get_skill' }], selectedToolCount: 1 };
    manager.workspaceWindows = [
      { windowId: 'win_1', genomeName: 'ECOLI.gbk' },
      { windowId: 'win_2', genomeName: 'PBR322.gb' },
    ];
    manager.workspaceScope = { mode: 'selected', windowIds: ['win_1', 'win_2'] };
    manager.services = {
      ...(manager.services || {}),
      skill: {
        getSkill: vi.fn(async () => ({
          success: true,
          skill_id: 'primer_design',
          tools_used: ['design_primers', 'calculate_primer_properties'],
          workflow: { steps: [{ tool: 'find_primer_binding_sites' }] },
          body: '# Primer Design',
        })),
      },
    };

    const res = await manager.getSkill({ skill_id: 'primer_design' });
    expect(res.success).toBe(true);

    const advertisedNames = manager.currentNativeTools.map(t => t.function?.name);
    expect(advertisedNames).toEqual(
      expect.arrayContaining(['design_primers', 'calculate_primer_properties', 'find_primer_binding_sites'])
    );
    const designSchema = manager.currentNativeTools.find(t => t.function?.name === 'design_primers');
    expect(designSchema?.function?.parameters?.properties?.windowId).toBeDefined();
  });

  it('detects design_primers for Chinese primer design queries in BuiltInToolsIntegration', () => {
    const integration = Object.create(BuiltInToolsIntegration.prototype);
    const matches = integration.analyzeBuiltInToolRelevance('ECOLI.gbk 设计引物扩增lysC');
    expect(matches.map(m => m.name)).toContain('design_primers');
  });
});

describe('4. Multi-genome prompt rules distinguish single-tab calls from run_on_tabs', () => {
  it('instructs calling target tool directly with windowId for a single tab', async () => {
    const adapter = new DynamicToolsSnapshotAdapter(snapshot, {});
    const promptData = await adapter.generateDynamicSystemPrompt('ECOLI.gbk 设计引物扩增lysC', {
      workspaceWindows: [
        { windowId: 'win_1', genomeName: 'ECOLI.gbk' },
        { windowId: 'win_2', genomeName: 'PBR322.gb' },
      ],
      workspaceScope: { mode: 'selected', windowIds: ['win_1', 'win_2'] },
      activeWindowId: 'win_2',
    });

    expect(promptData.systemPrompt).toContain('To operate on a single genome tab');
    expect(promptData.systemPrompt).toContain('not for single-tab calls');
  });
});

describe('5. ChatManager.getCurrentState sequenceLength fallback', () => {
  it('falls back to currentSequence length when app.sequenceLength is 0', () => {
    const harness = createAgentLoopHarness();
    const manager = harness.chatManager;
    manager.isWorkspaceChatMode = () => false;
    manager.app = {
      windowId: 'win_2',
      currentChromosome: 'SYNPBR322',
      currentSequence: { SYNPBR322: 'A'.repeat(4361) },
      sequenceLength: 0,
      currentPosition: { start: 0, end: 4361 },
      currentAnnotations: [],
      loadedFiles: [],
      userDefinedFeatures: {},
    };
    manager.getAvailableChromosomeNames = () => ['SYNPBR322'];
    manager.getVisibleTracks = () => ['genes'];
    manager.getRestrictionSiteOverlays = () => ({});
    manager.getCurrentWorkingDirectory = () => '/tmp';

    const state = manager.getCurrentState();
    expect(state.sequenceLength).toBe(4361);
  });
});

describe('6. Document tabs do not trigger multi-genome mode and routing params validate consistently', () => {
  it('excludes documentKind tabs from multi-genome detection, prompt section, and forced tab tools', async () => {
    const adapter = new DynamicToolsSnapshotAdapter(snapshot, {});
    const context = {
      hasData: true,
      hasNetwork: true,
      activeWindowId: 'document-pm-1',
      workspaceScope: { mode: 'active', windowIds: [] },
      workspaceWindows: [
        { windowId: 'win_1', genomeName: 'ECOLI.gbk', isActiveInWorkspace: false },
        {
          windowId: 'document-pm-1',
          title: 'Project Manager - CodeXomics',
          documentKind: 'project',
          isActiveInWorkspace: true,
        },
      ],
      genomeBrowser: { currentChromosome: 'U00096', availableChromosomes: ['U00096'] },
    };

    expect(adapter.isMultiGenomeContext(context)).toBe(false);

    const promptData = await adapter.generateDynamicSystemPrompt(
      'Remove the temporary benchmark annotation named "fakG".',
      context
    );
    expect(promptData.systemPrompt).not.toContain('Open Genome Tabs');
    expect(promptData.systemPrompt).not.toContain('Multi-Genome Rules');
    expect(promptData.systemPrompt).not.toContain('Project Manager - CodeXomics');
    expect(promptData.toolsUsed).not.toContain('list_genome_tabs');
    expect(promptData.toolsUsed).not.toContain('compare_genomes');
    expect(promptData.toolsUsed).not.toContain('run_on_tabs');
  });

  it('validates windowId and expected_genome when includeWindowRoutingParams is enabled', () => {
    const adapter = new DynamicToolsSnapshotAdapter(snapshot, {});

    expect(
      adapter.validateToolCall('delete_annotation', { identifier: 'fakG', windowId: 'win_1' }).valid
    ).toBe(false);
    expect(
      adapter.validateToolCall(
        'delete_annotation',
        { identifier: 'fakG', windowId: 'win_1', expected_genome: 'ECOLI.gbk' },
        { includeWindowRoutingParams: true }
      ).valid
    ).toBe(true);
    expect(
      adapter.validateToolCall(
        'list_genome_tabs',
        { windowId: 'win_1' },
        { includeWindowRoutingParams: true }
      ).valid
    ).toBe(false);
  });

  it('accepts windowId on delete_annotation in ToolCallReview during multi-genome turns', async () => {
    const adapter = new DynamicToolsSnapshotAdapter(snapshot, {});
    const harness = createAgentLoopHarness({ advertisedTools: ['delete_annotation'] });
    const chat = harness.chatManager;
    chat.dynamicTools = adapter;
    chat.workspaceWindows = [
      { windowId: 'win_1', genomeName: 'ECOLI.gbk' },
      { windowId: 'win_2', genomeName: 'PBR322.gb' },
    ];
    chat.workspaceScope = { mode: 'selected', windowIds: ['win_1', 'win_2'] };
    chat.lastSystemPromptMetadata = { selectedTools: [{ name: 'delete_annotation' }] };

    const review = await chat.analyzeLLMResponse(
      {
        text: '',
        toolCalls: [
          {
            tool_name: 'delete_annotation',
            parameters: { identifier: 'fakG', windowId: 'win_1' },
            id: 'call_1',
          },
        ],
      },
      'Remove the temporary benchmark annotation named "fakG".'
    );

    expect(review.invalidToolCalls).toEqual([]);
    expect(review.toolCalls).toHaveLength(1);
    expect(review.toolCalls[0].tool_name).toBe('delete_annotation');
  });

  it('allows windowId and expected_genome in StrictAutomaticEvaluator only on multi-genome turns', () => {
    const adapter = new DynamicToolsSnapshotAdapter(snapshot, {});
    const evaluator = new StrictAutomaticEvaluator({
      assessmentMode: 'completion',
      requireExecutionForCompletion: true,
      validateToolCall: (name, parameters, options) => adapter.validateToolCall(name, parameters, options),
    });
    const simpleSuite = new AutomaticSimpleSuite();
    const workspaceTest = simpleSuite.getTests().find(t => t.id === 'workspace_auto_01');
    const calls = [
      {
        tool_name: 'set_display_mode',
        parameters: { mode: 'plasmid', windowId: 'win_2_test', expected_genome: 'benchmark-circle.gbk' },
      },
    ];
    const toolExecutions = [
      { tool_name: 'set_display_mode', success: true, resultEvidence: { mode: 'plasmid' } },
    ];

    const multiGenomeResult = evaluator.evaluate(workspaceTest, {
      actualResult: { nativeFunctionCalls: calls, executedFunctionCalls: calls },
      llmInteractionData: {
        request: { dynamicToolsAnalysis: { multiGenomeMode: true, selectedToolNames: ['set_display_mode'] } },
        response: { functionCalls: calls, toolExecutions },
      },
    });
    expect(multiGenomeResult.success).toBe(true);
    expect(multiGenomeResult.errors).toEqual([]);

    // Fallback detection for historical interaction logs without multiGenomeMode boolean
    const legacyMultiGenomeResult = evaluator.evaluate(workspaceTest, {
      actualResult: { nativeFunctionCalls: calls, executedFunctionCalls: calls },
      llmInteractionData: {
        request: {
          dynamicToolsAnalysis: {
            selectedToolNames: ['set_display_mode', 'compare_genomes', 'run_on_tabs', 'list_genome_tabs'],
          },
        },
        response: { functionCalls: calls, toolExecutions },
      },
    });
    expect(legacyMultiGenomeResult.success).toBe(true);

    // Single-genome turns must still reject windowId/expected_genome
    const singleGenomeResult = evaluator.evaluate(workspaceTest, {
      actualResult: { nativeFunctionCalls: calls, executedFunctionCalls: calls },
      llmInteractionData: {
        request: { dynamicToolsAnalysis: { multiGenomeMode: false, selectedToolNames: ['set_display_mode'] } },
        response: { functionCalls: calls, toolExecutions },
      },
    });
    expect(singleGenomeResult.success).toBe(false);
    expect(singleGenomeResult.errors.join(' ')).toContain('$.windowId is not allowed');
  });

  it('allows list_annotations in parallel with resolve_annotation_target before create_annotation_changeset', () => {
    const adapter = new DynamicToolsSnapshotAdapter(snapshot, {});
    const evaluator = new StrictAutomaticEvaluator({
      assessmentMode: 'completion',
      requireExecutionForCompletion: true,
      validateToolCall: (name, parameters, options) => adapter.validateToolCall(name, parameters, options),
    });
    const complexSuite = new AutomaticComplexSuite();
    const annotationTest = complexSuite.getTests().find(t => t.id === 'annotation_auto_complex_01');
    const featureId = 'user_1797900806135_no41d6ezc';

    const parallelCalls = [
      {
        tool_name: 'create_annotation',
        parameters: {
          type: 'regulatory',
          name: 'regulatory_region_A',
          chromosome: 'U00096',
          start: 150000,
          end: 150500,
        },
      },
      {
        tool_name: 'resolve_annotation_target',
        parameters: { identifier: 'regulatory_region_A', chromosome: 'U00096' },
      },
      {
        tool_name: 'list_annotations',
        parameters: { chromosome: 'U00096', start: 150000, end: 150500 },
      },
      {
        tool_name: 'create_annotation_changeset',
        parameters: {
          identifier: 'regulatory_region_A',
          chromosome: 'U00096',
          operations: [{ op: 'replaceQualifier', field: 'note', value: 'Highly conserved regulatory region' }],
        },
      },
    ];
    const parallelExecutions = [
      { tool_name: 'create_annotation', success: true, resultEvidence: { featureId } },
      { tool_name: 'resolve_annotation_target', success: true, resultEvidence: {} },
      { tool_name: 'list_annotations', success: true, resultEvidence: { 'annotations.*.id': [null, featureId] } },
      {
        tool_name: 'create_annotation_changeset',
        success: true,
        resultEvidence: {
          'changeSet.status': 'awaiting_approval',
          applied: false,
          'changeSet.operations': [
            { op: 'replaceQualifier', field: 'note', value: 'Highly conserved regulatory region' },
          ],
        },
      },
    ];

    const passed = evaluator.evaluate(annotationTest, {
      actualResult: { nativeFunctionCalls: parallelCalls, executedFunctionCalls: parallelCalls },
      llmInteractionData: {
        request: { dynamicToolsAnalysis: { multiGenomeMode: false, selectedToolNames: [] } },
        response: { functionCalls: parallelCalls, toolExecutions: parallelExecutions },
      },
    });
    expect(passed.success).toBe(true);
    expect(passed.errors).toEqual([]);

    // Listing BEFORE create_annotation must still fail
    const prematureListCalls = [parallelCalls[2], parallelCalls[0], parallelCalls[3]];
    const prematureListExecutions = [parallelExecutions[2], parallelExecutions[0], parallelExecutions[3]];
    const failed = evaluator.evaluate(annotationTest, {
      actualResult: { nativeFunctionCalls: prematureListCalls, executedFunctionCalls: prematureListCalls },
      llmInteractionData: {
        request: { dynamicToolsAnalysis: { multiGenomeMode: false, selectedToolNames: [] } },
        response: { functionCalls: prematureListCalls, toolExecutions: prematureListExecutions },
      },
    });
    expect(failed.success).toBe(false);
    expect(failed.errors.join(' ')).toContain("expected call 3 'list_annotations' was not observed in order");
  });
});
