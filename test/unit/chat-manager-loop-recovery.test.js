import { describe, expect, it } from 'vitest';
import ChatManager from '../../src/renderer/modules/ChatManager.js';

describe('ChatManager bounded model-turn recovery', () => {
  it('retries planning-only action prose instead of treating it as final', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = manager.createToolExecutionState('select lysC gene');
    const analysis = {
      text: "I'll start by searching for the lysC gene.",
      toolCalls: [],
      invalidToolCalls: [],
      isEmpty: false,
    };

    const decision = manager.getModelTurnRecoveryDecision(analysis, state, 1, 10);

    expect(decision.action).toBe('retry');
    expect(decision.reason).toContain('announced an action');
    expect(state.protocolRecoveryAttempts).toBe(1);
  });

  it('allows a genuine conversational answer to terminate', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = manager.createToolExecutionState('What is lysC?');

    const decision = manager.getModelTurnRecoveryDecision(
      {
        text: 'lysC encodes aspartokinase III.',
        toolCalls: [],
        invalidToolCalls: [],
        isEmpty: false,
      },
      state,
      1,
      10
    );

    expect(decision.action).toBe('complete');
    expect(state.protocolRecoveryAttempts).toBe(0);
  });

  it('does not repair-loop an action phrase inside a conversational explanation', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = manager.createToolExecutionState('How do I use BLAST?');

    const decision = manager.getModelTurnRecoveryDecision(
      {
        text: "I'll explain how to use BLAST in CodeXomics.",
        toolCalls: [],
        invalidToolCalls: [],
        isEmpty: false,
      },
      state,
      1,
      10
    );

    expect(decision.action).toBe('complete');
  });

  it('matches experiment record requests to the specific project operation', () => {
    const manager = Object.create(ChatManager.prototype);
    for (const [prompt, action] of [
      ['在项目 alpha 创建实验记录 Survey A', 'create_experiment'],
      ['查找当前项目的实验记录', 'list_experiments'],
      ['打开实验记录 Survey A', 'open_experiment'],
      ['Open the experiment record Survey A', 'open_experiment'],
      ['Submit the experiment record for review', 'submit_experiment_review'],
      ['Export the experiment report', 'export_experiment_report'],
      ['导出完整实验报告', 'export_experiment_report'],
      ['查看实验记录的历史版本', 'experiment_history'],
    ]) {
      expect(manager.requestRequiresToolExecution(prompt), prompt).toBe(true);
      const effect = manager.getRequestClauseEffectRequirement(prompt);
      expect(effect.matcher('manage_project', { parameters: { action } }), prompt).toBe(true);
      expect(effect.matcher('manage_project', { parameters: { action: 'list_projects' } })).toBe(false);
    }
    expect(manager.requestRequiresToolExecution('How do I create an experiment record?')).toBe(false);
    expect(manager.requestRequiresToolExecution('不要创建实验记录')).toBe(false);
  });

  it('does not misclassify cloning construct tab and report export workflows as open_experiment', () => {
    const manager = Object.create(ChatManager.prototype);
    manager.activeTurnProtocolReferences = ['reference'];
    const cloningPrompts = [
      '请使用我  引用的实验方案，把大肠杆菌 thrA 基因克隆到 PBR322 质粒中，完成设计、6 门验证，打开构建体标签页并导出完整实验报告。',
      '请使用我引用的实验方案，把大肠杆菌 thrA 基因克隆到 PBR322 质粒中，完成设计、6 门验证，打开构建体标签页，导出完整实验报告。',
      'Clone E. coli thrA into pBR322 using the referenced protocol, complete design and 6-gate verification, open the construct tab and export the complete experiment report.',
    ];

    for (const prompt of cloningPrompts) {
      const state = manager.createToolExecutionState(prompt);
      manager.recordToolExecutionState(state, { tool_name: 'plan_cloning_strategy', parameters: {} }, 'success', {
        round: 1,
      });
      manager.recordToolExecutionState(state, { tool_name: 'design_and_verify_cloning', parameters: {} }, 'success', {
        round: 2,
        resultSummary: {
          success: true, constructId: 'A', pinnedProtocol: { id: 'reference' },
          verification: { status: 'pass', passed: true, checks: Array.from({ length: 6 }, (_, i) => ({
            gate: 'G' + (i + 1) + '_test', status: 'pass', metrics: { count: 1 },
          })) },
        },
      });
      manager.recordToolExecutionState(state, { tool_name: 'open_construct_in_tab', parameters: {} }, 'success', {
        round: 3,
        resultSummary: { success: true, constructId: 'A', windowId: 'window' },
      });
      manager.recordToolExecutionState(state, { tool_name: 'export_cloning_protocol', parameters: {} }, 'success', {
        round: 4,
        resultSummary: { success: true, constructId: 'A', delivery: { report: 'saved' } },
      });

      expect(manager.getOutstandingRequestSteps(state), prompt).toEqual([]);
      expect(manager.hasSuccessfulExecutionForRequest(state), prompt).toBe(true);

      const decision = manager.getModelTurnRecoveryDecision(
        {
          text: '已完成 pBR322-thrA 克隆设计、6 门验证，并已打开构建体标签页及导出完整实验报告。',
          toolCalls: [],
          invalidToolCalls: [],
          isEmpty: false,
          stopReason: 'stop',
        },
        state,
        5,
        20
      );
      expect(decision.action, prompt).toBe('complete');
    }

    // Opening a non-record report or compound tab+record clause must not require open_experiment.
    expect(manager.getRequestClauseEffectRequirement('打开构建体标签页并导出完整实验报告')?.capability).not.toBe(
      'open_experiment'
    );
    expect(manager.getRequestClauseEffectRequirement('打开完整实验报告')?.capability).toBe('open');
    expect(manager.getRequestClauseEffectRequirement('Open the experiment report')?.capability).toBe('open');
  });

  it('does not classify generic knowledge prompts as app actions', () => {
    const manager = Object.create(ChatManager.prototype);

    expect(manager.requestRequiresToolExecution('calculate 2+2')).toBe(false);
    expect(manager.requestRequiresToolExecution('Could you calculate 2+2?')).toBe(false);
    expect(manager.requestRequiresToolExecution('show me how DNA replication works')).toBe(false);
    expect(manager.requestRequiresToolExecution('analyze why lysC matters')).toBe(false);
    expect(manager.requestRequiresToolExecution('Analyze why the lysC gene is essential')).toBe(false);
    expect(manager.requestRequiresToolExecution('calculate GC content for this gene')).toBe(true);
    expect(manager.requestRequiresToolExecution('analyze protein domains in the current lysC gene')).toBe(true);
    expect(manager.requestRequiresToolExecution('find the capital of France')).toBe(false);
    expect(manager.requestRequiresToolExecution('search for the best sorting algorithm')).toBe(false);
    expect(manager.requestRequiresToolExecution('open the discussion with a summary')).toBe(false);
    expect(manager.requestRequiresToolExecution('set the active gene to lysC')).toBe(true);
    expect(manager.requestRequiresToolExecution("I'd like you to select lysC gene")).toBe(true);
    expect(manager.requestRequiresToolExecution('I want to select lysC gene')).toBe(true);
    expect(manager.requestRequiresToolExecution('I need to open a new view')).toBe(true);
  });

  it('treats imperative retrieval prompts as app actions', () => {
    const manager = Object.create(ChatManager.prototype);

    expect(manager.requestRequiresToolExecution('Get the current track display settings.')).toBe(true);
    expect(manager.requestRequiresToolExecution('Get the current content of the sequence clipboard.')).toBe(true);
    expect(manager.requestRequiresToolExecution('Get features near position 500000 within a 5000bp range.')).toBe(true);
    expect(manager.requestRequiresToolExecution('List all chromosomes (contigs) in the loaded genome.')).toBe(true);
    expect(manager.requestRequiresToolExecution('Perform genome-wide codon usage analysis.')).toBe(true);

    // Conceptual questions must stay informational.
    expect(manager.requestRequiresToolExecution('What is a codon?')).toBe(false);
    expect(manager.requestRequiresToolExecution('How do I get the sequence of a gene?')).toBe(false);
  });

  it('does not suppress retrieval-only tools on informational requests', () => {
    const manager = Object.create(ChatManager.prototype);

    // No capability policy wired up: name alone must be enough.
    for (const tool of [
      'get_chromosome_list',
      'get_clipboard_content',
      'get_action_list',
      'get_nearby_features',
      'get_all_track_settings',
      'genome_codon_usage_analysis',
    ]) {
      expect(manager.isReadOnlyToolForInformationalRequest(tool)).toBe(true);
    }

    for (const tool of ['load_genome_file', 'delete_annotation', 'set_track_settings', 'show_action_list']) {
      expect(manager.isReadOnlyToolForInformationalRequest(tool)).toBe(false);
    }
  });

  it('treats imperative UI and settings prompts as app actions', () => {
    const manager = Object.create(ChatManager.prototype);

    // Plural nouns: "settings" must match the app-context vocabulary, not just "setting".
    expect(manager.requestRequiresToolExecution('Open the settings modal.')).toBe(true);
    expect(manager.requestRequiresToolExecution('Open or configure export settings for the current workspace.')).toBe(
      true
    );
    expect(manager.requestRequiresToolExecution('Change the application appearance to the midnight style.')).toBe(true);
    expect(manager.requestRequiresToolExecution('Expand the main genome browser Sidebar.')).toBe(true);
    expect(manager.requestRequiresToolExecution('Expand the top banner area.')).toBe(true);
    expect(manager.requestRequiresToolExecution('View the /tmp/test_data/README.md file in the markdown viewer.')).toBe(
      true
    );
    expect(manager.requestRequiresToolExecution('Check if BLAST is installed and available on the system.')).toBe(true);

    // Off-topic imperatives must stay conversational.
    expect(manager.requestRequiresToolExecution('open the discussion with a summary')).toBe(false);
    expect(manager.requestRequiresToolExecution('find the capital of France')).toBe(false);
  });

  it('recognizes provider-namespaced retrieval tools as read-only', () => {
    const manager = Object.create(ChatManager.prototype);

    for (const tool of [
      'blast_get_installation_status',
      'blast_list_databases',
      'uniprot_get_protein',
      'alphafold_get_structure',
      'get_track_status',
    ]) {
      expect(manager.isReadOnlyToolForInformationalRequest(tool)).toBe(true);
    }

    for (const tool of ['blast_create_database', 'blast_delete_database', 'uninstall_plugin']) {
      expect(manager.isReadOnlyToolForInformationalRequest(tool)).toBe(false);
    }
  });

  it('disables text-derived calls for instructional prompts and rejects unadvertised tools', () => {
    const manager = Object.create(ChatManager.prototype);
    let receivedOptions;
    manager.services = {
      intent: {
        analyzeResponse: (_response, options) => {
          receivedOptions = options;
          return {
            displayText: 'Example call.',
            toolCalls: [{ tool_name: 'delete_primers', parameters: {}, source: 'internal' }],
            invalidToolCalls: [],
            isEmpty: false,
          };
        },
      },
    };
    manager.lastSystemPromptMetadata = { selectedTools: [{ name: 'select_gene' }] };

    const analysis = manager.analyzeLLMResponse('response', 'How do I use delete_primers?');
    const instructionalOptions = receivedOptions;
    const unadvertised = manager.analyzeLLMResponse('response', 'select lysC gene');

    expect(instructionalOptions.allowTextToolCalls).toBe(false);
    expect(analysis.toolCalls).toEqual([]);
    expect(analysis.suppressedToolCalls[0].reason).toContain('informational request');
    expect(unadvertised.invalidToolCalls[0].reason).toContain('not advertised');
  });

  it('recognizes the same action verbs in polite requests', () => {
    const manager = Object.create(ChatManager.prototype);
    manager.services = {
      intent: {
        analyzeResponse: () => ({
          displayText: '',
          toolCalls: [{ tool_name: 'zoom_in', parameters: {}, source: 'internal' }],
          invalidToolCalls: [],
          isEmpty: false,
        }),
      },
    };
    manager.lastSystemPromptMetadata = { selectedTools: [{ name: 'zoom_in' }] };

    expect(manager.analyzeLLMResponse('response', 'Could you zoom in?').toolCalls).toHaveLength(1);

    manager.services.intent.analyzeResponse = () => ({
      displayText: '',
      toolCalls: [{ tool_name: 'highlight_region', parameters: {}, source: 'internal' }],
      invalidToolCalls: [],
      isEmpty: false,
    });
    manager.lastSystemPromptMetadata = { selectedTools: [{ name: 'highlight_region' }] };
    expect(manager.analyzeLLMResponse('response', 'Would you highlight this region?').toolCalls).toHaveLength(1);
  });

  it('allows read-only lookup calls but suppresses state changes for informational requests', () => {
    const manager = Object.create(ChatManager.prototype);
    manager.services = {
      intent: {
        analyzeResponse: () => ({
          displayText: 'Checking.',
          toolCalls: [
            { tool_name: 'find_gene_by_name', parameters: { name: 'lysC' }, source: 'internal' },
            { tool_name: 'select_gene', parameters: { geneName: 'lysC' }, source: 'internal' },
          ],
          invalidToolCalls: [],
          isEmpty: false,
        }),
      },
    };

    const analysis = manager.analyzeLLMResponse('response', 'What is lysC?');

    expect(analysis.toolCalls.map(call => call.tool_name)).toEqual(['find_gene_by_name']);
    expect(analysis.suppressedToolCalls.map(call => call.tool_name)).toEqual(['select_gene']);
  });

  it('rejects a select_gene call whose target contradicts the request', () => {
    const manager = Object.create(ChatManager.prototype);
    manager.services = {
      intent: {
        analyzeResponse: () => ({
          displayText: '',
          toolCalls: [{ tool_name: 'select_gene', parameters: { geneName: 'lacZ' }, source: 'internal' }],
          invalidToolCalls: [],
          isEmpty: false,
        }),
      },
    };
    manager.lastSystemPromptMetadata = { selectedTools: [{ name: 'select_gene' }] };

    const analysis = manager.analyzeLLMResponse('response', 'select lysC gene');

    expect(analysis.toolCalls).toEqual([]);
    expect(analysis.invalidToolCalls[0].reason).toContain('does not match the requested gene lysC');
  });

  it('keeps a valid informational answer after suppressing an unauthorized state change', () => {
    const manager = Object.create(ChatManager.prototype);
    manager.services = {
      intent: {
        analyzeResponse: () => ({
          displayText: 'lysC encodes aspartokinase III.',
          toolCalls: [{ tool_name: 'select_gene', parameters: { geneName: 'lysC' }, source: 'internal' }],
          invalidToolCalls: [],
          isEmpty: false,
        }),
      },
    };
    const analysis = manager.analyzeLLMResponse('response', 'What is lysC?');
    const decision = manager.getModelTurnRecoveryDecision(
      analysis,
      manager.createToolExecutionState('What is lysC?'),
      1,
      10
    );

    expect(analysis.toolCalls).toEqual([]);
    expect(analysis.suppressedToolCalls).toHaveLength(1);
    expect(decision.action).toBe('complete');
  });

  it('allows Project Manager parameter discovery when the request forbids opening a file', () => {
    const manager = Object.create(ChatManager.prototype);
    const describe = {
      tool_name: 'manage_project',
      parameters: { action: 'describe_actions', operation: 'preview_file' },
    };
    const preview = { tool_name: 'manage_project', parameters: { action: 'preview_file', fileId: 'file-1' } };
    manager.services = { intent: { analyzeResponse: () => ({ toolCalls: [describe, preview] }) } };

    const analysis = manager.analyzeLLMResponse(
      'response',
      'In Project Manager, explain the available parameters for previewing one file. Do not open a file.'
    );
    expect(analysis.toolCalls).toEqual([describe]);
    expect(analysis.suppressedToolCalls).toMatchObject([preview]);
  });

  it('treats "take a screenshot of all tracks" as an action and keeps its capture call', () => {
    const manager = Object.create(ChatManager.prototype);
    manager.services = {
      intent: {
        analyzeResponse: () => ({
          displayText: '',
          toolCalls: [{ tool_name: 'capture_snapshot', parameters: { target: 'tracks' }, source: 'internal' }],
          invalidToolCalls: [],
          isEmpty: false,
        }),
      },
    };
    manager.lastSystemPromptMetadata = { selectedTools: [{ name: 'capture_snapshot' }] };

    expect(manager.requestRequiresToolExecution('take a screenshot of all tracks')).toBe(true);
    const analysis = manager.analyzeLLMResponse('response', 'take a screenshot of all tracks');
    expect(analysis.toolCalls.map(call => call.tool_name)).toEqual(['capture_snapshot']);
    expect(analysis.suppressedToolCalls).toEqual([]);
  });

  it('recognizes everyday action verbs only when the request names app context', () => {
    const manager = Object.create(ChatManager.prototype);

    expect(manager.requestRequiresToolExecution('Display the GC content track')).toBe(true);
    expect(manager.requestRequiresToolExecution('plot the coverage of this region')).toBe(true);
    expect(manager.requestRequiresToolExecution('go to position 150000 on the chromosome')).toBe(true);
    expect(manager.requestRequiresToolExecution('make the reads track taller')).toBe(true);
    expect(manager.requestRequiresToolExecution('请截图所有轨道')).toBe(true);

    expect(manager.requestRequiresToolExecution('take a break')).toBe(false);
    expect(manager.requestRequiresToolExecution('make a sandwich')).toBe(false);
    expect(manager.requestRequiresToolExecution('go home')).toBe(false);
    expect(manager.requestRequiresToolExecution('draw a cat')).toBe(false);
  });

  it('says a suppressed call was withheld by the app rather than blaming the model', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = manager.createToolExecutionState('What is lysC?');
    const suppressedRound = {
      text: '',
      toolCalls: [],
      invalidToolCalls: [],
      suppressedToolCalls: [{ tool_name: 'select_gene', reason: 'suppressed' }],
      hasToolCallIntent: true,
      isEmpty: false,
    };

    expect(manager.getModelTurnRecoveryDecision(suppressedRound, state, 1, 10).action).toBe('retry');
    expect(manager.getModelTurnRecoveryDecision(suppressedRound, state, 2, 10).action).toBe('retry');
    const decision = manager.getModelTurnRecoveryDecision(suppressedRound, state, 3, 10);

    expect(decision.action).toBe('fail');
    expect(decision.finalResponse).toContain('read as informational');
    expect(decision.finalResponse).toContain('select_gene');
    expect(decision.finalResponse).not.toContain('model repeatedly returned');
    expect(manager.isAppGeneratedNotice(decision.finalResponse)).toBe(true);
  });

  it('repairs mixed or incomplete protocol responses before any tool executes', () => {
    const manager = Object.create(ChatManager.prototype);

    expect(
      manager.shouldRecoverBeforeToolExecution({
        toolCalls: [{ tool_name: 'select_gene' }],
        invalidToolCalls: [{ reason: 'bad arguments' }],
      })
    ).toBe(true);
    expect(
      manager.shouldRecoverBeforeToolExecution({
        toolCalls: [{ tool_name: 'select_gene' }],
        invalidToolCalls: [],
        stopReason: 'max_tokens',
      })
    ).toBe(true);
    expect(
      manager.shouldRecoverBeforeToolExecution({
        toolCalls: [{ tool_name: 'select_gene' }],
        invalidToolCalls: [],
        stopReason: 'tool_calls',
      })
    ).toBe(false);
    expect(
      manager.shouldRecoverBeforeToolExecution({
        toolCalls: [{ tool_name: 'select_gene' }],
        invalidToolCalls: [],
        stopReason: 'MALFORMED_FUNCTION_CALL',
      })
    ).toBe(true);
    expect(
      manager.shouldRecoverBeforeToolExecution({
        toolCalls: [{ tool_name: 'select_gene' }],
        invalidToolCalls: [],
        stopReason: 'UNEXPECTED_TOOL_CALL',
      })
    ).toBe(true);
  });

  it('does not accept an unverified success claim for an actionable request', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = manager.createToolExecutionState('select lysC gene');

    const decision = manager.getModelTurnRecoveryDecision(
      {
        text: 'The lysC gene has been selected.',
        toolCalls: [],
        invalidToolCalls: [],
        isEmpty: false,
      },
      state,
      1,
      10
    );
    const clarification = manager.getModelTurnRecoveryDecision(
      {
        text: 'Which chromosome should I use?',
        toolCalls: [],
        invalidToolCalls: [],
        isEmpty: false,
      },
      manager.createToolExecutionState('select the gene'),
      1,
      10
    );

    expect(decision.action).toBe('retry');
    expect(decision.reason).toContain('without a verified successful tool execution');
    expect(clarification.action).toBe('complete');
  });

  it('does not let a successful search satisfy a gene-selection request', () => {
    const manager = Object.create(ChatManager.prototype);
    const searchState = manager.createToolExecutionState('select lysC gene');
    searchState.records.push({ tool: 'find_gene_by_name', status: 'success' });
    const selectionState = manager.createToolExecutionState('select lysC gene');
    selectionState.records.push({ tool: 'select_gene', parameters: { geneName: 'lysC' }, status: 'success' });

    const searchDecision = manager.getModelTurnRecoveryDecision(
      { text: 'Found lysC in the current genome.', toolCalls: [], invalidToolCalls: [], isEmpty: false },
      searchState,
      2,
      10
    );
    const selectionDecision = manager.getModelTurnRecoveryDecision(
      { text: 'lysC is selected.', toolCalls: [], invalidToolCalls: [], isEmpty: false },
      selectionState,
      2,
      10
    );

    expect(searchDecision.action).toBe('retry');
    expect(selectionDecision.action).toBe('complete');

    const shorthandState = manager.createToolExecutionState('select lysC');
    shorthandState.records.push({ tool: 'find_gene_by_name', status: 'success' });
    expect(manager.hasSuccessfulExecutionForRequest(shorthandState)).toBe(false);

    shorthandState.records.push({ tool: 'select_gene', parameters: { geneName: 'lysC' }, status: 'success' });
    expect(manager.hasSuccessfulExecutionForRequest(shorthandState)).toBe(true);

    const wrongTargetState = manager.createToolExecutionState('select lysC');
    wrongTargetState.records.push({
      tool: 'select_gene',
      parameters: { geneName: 'lacZ' },
      status: 'success',
    });
    expect(manager.hasSuccessfulExecutionForRequest(wrongTargetState)).toBe(false);
  });

  it('does not mistake other short selection targets for genes', () => {
    const manager = Object.create(ChatManager.prototype);
    const primerState = manager.createToolExecutionState('select all primers');
    primerState.records.push({ tool: 'select_sequence_region', status: 'success' });
    const modeState = manager.createToolExecutionState('select dark mode');
    modeState.records.push({ tool: 'switch_ui_style', status: 'success' });
    const colorState = manager.createToolExecutionState('select blue color');
    colorState.records.push({ tool: 'switch_ui_style', status: 'success' });

    expect(manager.isGeneSelectionRequest('select all primers', ['list_primers'])).toBe(false);
    expect(manager.isGeneSelectionRequest('select dark mode', ['switch_ui_style'])).toBe(false);
    expect(manager.isGeneSelectionRequest('select blue color', ['switch_ui_style'])).toBe(false);
    expect(manager.getRequestedGeneSelection('select a model for this gene')).toBeNull();
    expect(manager.getRequestedGeneSelection('select all genes')).toBeNull();
    expect(manager.hasSuccessfulExecutionForRequest(primerState)).toBe(true);
    expect(manager.hasSuccessfulExecutionForRequest(modeState)).toBe(true);
    expect(manager.hasSuccessfulExecutionForRequest(colorState)).toBe(true);
  });

  it('requires every recognized effect in a multi-step request', () => {
    const manager = Object.create(ChatManager.prototype);
    const partialState = manager.createToolExecutionState('select lysC gene, then export its sequence');
    partialState.records.push({ tool: 'select_gene', parameters: { geneName: 'lysC' }, status: 'success' });
    const completeState = manager.createToolExecutionState('select lysC gene, then export its sequence');
    completeState.records.push(
      { tool: 'select_gene', parameters: { geneName: 'lysC' }, status: 'success' },
      { tool: 'export_fasta_sequence', status: 'success' }
    );

    const partial = manager.getModelTurnRecoveryDecision(
      { text: 'lysC is selected.', toolCalls: [], invalidToolCalls: [], isEmpty: false },
      partialState,
      2,
      10
    );
    const complete = manager.getModelTurnRecoveryDecision(
      { text: 'lysC was selected and exported.', toolCalls: [], invalidToolCalls: [], isEmpty: false },
      completeState,
      3,
      10
    );

    expect(partial.action).toBe('retry');
    expect(complete.action).toBe('complete');
  });

  it('does not finalize partial work from the last successful tool result', () => {
    const manager = Object.create(ChatManager.prototype);
    manager.shouldTerminateAfterToolExecution = () => true;
    const state = manager.createToolExecutionState('select lysC gene, then export its sequence');
    state.records.push({
      tool: 'select_gene',
      parameters: { geneName: 'lysC' },
      status: 'success',
    });

    expect(
      manager.canFinalizeFromSuccessfulToolResults(
        state,
        [{ tool: 'select_gene', success: true }],
        [{ tool_name: 'select_gene', parameters: { geneName: 'lysC' } }],
        state.originalMessage
      )
    ).toBe(false);
  });

  it('matches every actionable clause to a distinct successful tool result', () => {
    const manager = Object.create(ChatManager.prototype);
    const partial = manager.createToolExecutionState(
      'create an annotation, edit its name, then export the annotations'
    );
    partial.records.push(
      { tool: 'create_annotation', status: 'success' },
      { tool: 'edit_annotation', status: 'success' }
    );
    const complete = manager.createToolExecutionState(
      'create an annotation, edit its name, then export the annotations'
    );
    complete.records.push(
      { tool: 'create_annotation', status: 'success' },
      { tool: 'edit_annotation', status: 'success' },
      { tool: 'export_gff_annotations', status: 'success' }
    );
    const informationalFollowUp = manager.createToolExecutionState('select lysC gene, then tell me what it does');
    informationalFollowUp.records.push({
      tool: 'select_gene',
      parameters: { geneName: 'lysC' },
      status: 'success',
    });

    expect(manager.hasSuccessfulExecutionForRequest(partial)).toBe(false);
    expect(manager.hasSuccessfulExecutionForRequest(complete)).toBe(true);
    expect(manager.hasSuccessfulExecutionForRequest(informationalFollowUp)).toBe(true);
  });

  it('requires the exact mutation, direction, and inherited-object effects', () => {
    const manager = Object.create(ChatManager.prototype);

    const deletion = manager.createToolExecutionState('delete the annotation');
    deletion.records.push({ tool: 'find_gene_by_name', status: 'success' });
    expect(manager.hasSuccessfulExecutionForRequest(deletion)).toBe(false);
    deletion.records.push({ tool: 'delete_annotation', status: 'success' });
    expect(manager.hasSuccessfulExecutionForRequest(deletion)).toBe(true);

    const zoom = manager.createToolExecutionState('zoom in, then zoom out');
    zoom.records.push({ tool: 'zoom_in', status: 'success' }, { tool: 'zoom_in', status: 'success' });
    expect(manager.hasSuccessfulExecutionForRequest(zoom)).toBe(false);
    zoom.records.push({ tool: 'zoom_out', status: 'success' });
    expect(manager.hasSuccessfulExecutionForRequest(zoom)).toBe(true);

    const details = manager.createToolExecutionState('select lysC gene and show its details');
    details.records.push({
      tool: 'select_gene',
      parameters: { geneName: 'lysC' },
      status: 'success',
    });
    expect(manager.hasSuccessfulExecutionForRequest(details)).toBe(false);
    details.records.push({ tool: 'get_gene_details', status: 'success' });
    expect(manager.hasSuccessfulExecutionForRequest(details)).toBe(true);

    const analysis = manager.createToolExecutionState('calculate GC and export the sequence');
    analysis.records.push({ tool: 'compute_gc', status: 'success' });
    expect(manager.hasSuccessfulExecutionForRequest(analysis)).toBe(false);
    analysis.records.push({ tool: 'export_fasta_sequence', status: 'success' });
    expect(manager.hasSuccessfulExecutionForRequest(analysis)).toBe(true);
  });

  it('requires the requested bounded repeat count before completion', () => {
    const manager = Object.create(ChatManager.prototype);
    const partial = manager.createToolExecutionState('open three new views');
    partial.records.push({ tool: 'open_new_view', status: 'success' });
    const complete = manager.createToolExecutionState('open three new views');
    complete.records.push(
      { tool: 'open_new_view', status: 'success' },
      { tool: 'open_new_view', status: 'success' },
      { tool: 'open_new_view', status: 'success' }
    );

    expect(manager.hasSuccessfulExecutionForRequest(partial)).toBe(false);
    expect(manager.hasSuccessfulExecutionForRequest(complete)).toBe(true);

    const mixed = manager.createToolExecutionState('open a view, then zoom in 3 times');
    mixed.records.push(
      { tool: 'open_new_view', status: 'success' },
      { tool: 'zoom_in', status: 'success' },
      { tool: 'zoom_in', status: 'success' },
      { tool: 'zoom_in', status: 'success' }
    );
    expect(manager.hasSuccessfulExecutionForRequest(mixed)).toBe(true);

    const partialMixed = manager.createToolExecutionState('open a view, then zoom in 3 times');
    partialMixed.records.push({ tool: 'open_new_view', status: 'success' }, { tool: 'zoom_in', status: 'success' });
    expect(manager.hasSuccessfulExecutionForRequest(partialMixed)).toBe(false);

    const partialPan = manager.createToolExecutionState('pan right 3x');
    partialPan.records.push({ tool: 'pan_right', status: 'success' });
    expect(manager.hasSuccessfulExecutionForRequest(partialPan)).toBe(false);
  });

  it('allows a truthful terminal explanation after a tool failure', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = manager.createToolExecutionState('select missing gene');
    state.records.push({ tool: 'select_gene', status: 'failed' });

    const decision = manager.getModelTurnRecoveryDecision(
      {
        text: 'The gene could not be selected because it was not found.',
        toolCalls: [],
        invalidToolCalls: [],
        isEmpty: false,
      },
      state,
      2,
      10
    );

    expect(decision.action).toBe('complete');
  });

  it('retries read-like failures but not potentially duplicating mutations', () => {
    const manager = Object.create(ChatManager.prototype);

    const assignment = type => [{ tool: 'assign_task_to_agent', parameters: { task: { type } } }];
    expect(manager.canAutomaticallyRetryToolFailures(assignment('workspace_question'))).toBe(true);
    expect(manager.canAutomaticallyRetryToolFailures(assignment('delete_sequence'))).toBe(false);
    const discovery = [{ tool: 'list_available_tools' }, { tool: 'list_genome_tabs' }];
    expect(manager.canAutomaticallyRetryToolFailures(discovery)).toBe(true);
    expect(manager.canAutomaticallyRetryToolFailures([...discovery, { tool: 'delete_sequence' }])).toBe(false);
    expect(manager.canAutomaticallyRetryToolFailures([{ tool: 'select_gene' }])).toBe(true);
    expect(manager.canAutomaticallyRetryToolFailures([{ tool: 'delete_sequence' }])).toBe(false);
    expect(manager.canAutomaticallyRetryToolFailures([{ tool: 'unknown_plugin_tool' }])).toBe(false);

    // Parameter-scoped read-only manage_project actions are retryable; mutations are not unless zero side effects.
    expect(
      manager.canAutomaticallyRetryToolFailures([{ tool: 'manage_project', parameters: { action: 'find_files' } }])
    ).toBe(false);
    expect(
      manager.canAutomaticallyRetryToolFailures([{ tool: 'manage_project', parameters: { action: 'list_files' } }])
    ).toBe(true);
    expect(
      manager.canAutomaticallyRetryToolFailures([{ tool: 'manage_project', parameters: { action: 'state' } }])
    ).toBe(true);
    expect(
      manager.canAutomaticallyRetryToolFailures([{ tool: 'manage_project', parameters: { action: 'delete_file' } }])
    ).toBe(false);
    expect(
      manager.canAutomaticallyRetryToolFailures([{ tool: 'manage_project', parameters: { action: 'rename_file' } }])
    ).toBe(false);

    // Pre-execution failures that explicitly report no side effects are retryable.
    expect(
      manager.canAutomaticallyRetryToolFailures([
        { tool: 'manage_project', parameters: { action: 'delete_file' }, sideEffectsOccurred: false },
      ])
    ).toBe(true);
    expect(
      manager.canAutomaticallyRetryToolFailures([{ tool: 'write_markdown_file', sideEffectsOccurred: false }])
    ).toBe(true);

    // Read-only cloning, skill, KB, and protocol tools are retryable; file/UI-writing ones stay guarded.
    for (const tool of [
      'plan_cloning_strategy',
      'design_and_verify_cloning',
      'get_cloning_construct',
      'get_skill',
      'list_skills',
      'kb_search',
      'kb_get',
      'list_protocols',
      'get_protocol',
      'calculate_protocol_mix',
    ]) {
      expect(manager.canAutomaticallyRetryToolFailures([{ tool }]), `${tool} should be retryable`).toBe(true);
    }
    expect(manager.canAutomaticallyRetryToolFailures([{ tool: 'export_cloning_protocol' }])).toBe(false);
    expect(manager.canAutomaticallyRetryToolFailures([{ tool: 'open_construct_in_tab' }])).toBe(false);
  });

  it('bounds repeated malformed-call recovery', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = manager.createToolExecutionState('select lysC gene');
    const malformed = {
      text: '{"name":"select_gene","arguments":"{bad"}',
      toolCalls: [],
      invalidToolCalls: [{ reason: 'invalid JSON arguments' }],
      hasToolCallIntent: true,
      isEmpty: false,
    };

    expect(manager.getModelTurnRecoveryDecision(malformed, state, 1, 10).action).toBe('retry');
    expect(manager.getModelTurnRecoveryDecision(malformed, state, 2, 10).action).toBe('retry');
    const finalDecision = manager.getModelTurnRecoveryDecision(malformed, state, 3, 10);

    expect(finalDecision.action).toBe('fail');
    expect(finalDecision.finalResponse).toContain('repeatedly returned');
    expect(state.protocolRecoveryAttempts).toBe(2);
  });

  it('classifies app-generated failure notices so history replay can skip them', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = manager.createToolExecutionState('select lysC gene');

    // Every notice the loop can render into the chat as an "assistant" bubble.
    const malformedRound = {
      text: '{"name":"select_gene","arguments":"{bad"}',
      toolCalls: [],
      invalidToolCalls: [{ reason: 'invalid JSON arguments' }],
      hasToolCallIntent: true,
      isEmpty: false,
    };
    // Exhaust the two repair attempts so the third decision fails.
    manager.getModelTurnRecoveryDecision(malformedRound, state, 1, 10);
    manager.getModelTurnRecoveryDecision(malformedRound, state, 2, 10);
    const recoveryFail = manager.getModelTurnRecoveryDecision(malformedRound, state, 3, 10).finalResponse;
    const fromFailingSession =
      'I could not complete the requested action because the model repeatedly returned malformed or unsupported ' +
      'tool call instead of a valid tool call. The following requested step(s) were never carried out: search.';

    expect(manager.isAppGeneratedNotice(recoveryFail)).toBe(true);
    expect(manager.isAppGeneratedNotice(fromFailingSession)).toBe(true);
    expect(manager.isAppGeneratedNotice(manager.buildEmptyResponseMessage(4, 10))).toBe(true);
    expect(manager.isAppGeneratedNotice(manager.buildRoundLimitResponse(20))).toBe(true);
    expect(manager.isAppGeneratedNotice('The requested tool call was blocked by the tool execution policy')).toBe(true);
    expect(manager.isAppGeneratedNotice('The model repeated a tool call beyond the request limit')).toBe(true);
    expect(
      manager.isAppGeneratedNotice('The model declined this request before the requested action could be completed.')
    ).toBe(true);
    expect(manager.isAppGeneratedNotice('Sorry, I encountered an error. Please try again.')).toBe(true);

    // Genuine model speech and user text must keep replaying.
    expect(manager.isAppGeneratedNotice('lysC encodes aspartokinase III.')).toBe(false);
    expect(manager.isAppGeneratedNotice('I could not find that gene in the loaded genome.')).toBe(false);
    expect(manager.isAppGeneratedNotice('')).toBe(false);
    expect(manager.isAppGeneratedNotice(null)).toBe(false);
  });

  it('does not retry provider refusal and does retry truncation', () => {
    const manager = Object.create(ChatManager.prototype);

    const refusal = manager.getModelTurnRecoveryDecision(
      { text: '', toolCalls: [], invalidToolCalls: [], isEmpty: true, stopReason: 'refusal' },
      manager.createToolExecutionState('do something'),
      1,
      10
    );
    const truncation = manager.getModelTurnRecoveryDecision(
      { text: '{"tool_name":', toolCalls: [], invalidToolCalls: [], stopReason: 'max_tokens' },
      manager.createToolExecutionState('select lysC gene'),
      1,
      10
    );

    expect(refusal.action).toBe('fail');
    expect(truncation.action).toBe('retry');
    expect(truncation.reason).toContain('truncated');
  });

  it('returns an explicit incomplete result at the round limit', () => {
    const manager = Object.create(ChatManager.prototype);
    manager.generateCompletionResponseFromToolResults = () => 'Selected lysC.';

    expect(manager.buildRoundLimitResponse(20)).toContain('may be incomplete');
    expect(
      manager.buildRoundLimitResponse(20, [{ tool: 'select_gene', success: true }], [{ tool_name: 'select_gene' }])
    ).toContain('Last successful tool result:\nSelected lysC.');
  });

  const ANNOTATION_CRUD =
    "Create a new custom regulatory annotation named 'regulatory_region_A' on chromosome 'U00096' spanning " +
    'start position 150000 to end position 150500, then update its note description to ' +
    "'Highly conserved regulatory region', and list all annotations in that region to verify.";
  const BLAST_WORKFLOW =
    'Detect the type of sequence ATGAAAGCGCTGAAAGCGCTG, run blast_search against nt with blastn and max 5 ' +
    'targets, filter the BLAST results to hits with at least 90 percent identity and at most 5 hits, then ' +
    'export the BLAST results as CSV to /tmp/exported_files/benchmark_blast_results.csv. Always run the ' +
    'filter and export steps on the search results, including when the search returns zero hits - an empty ' +
    'filtered set and a header-only CSV are the expected outcome in that case.';

  function stateFor(manager, message, tools) {
    const state = manager.createToolExecutionState(message);
    for (const tool of tools) state.records.push({ tool, status: 'success' });
    return state;
  }

  it('treats a numbered export bundle as exports without asking for an additional create', () => {
    const manager = Object.create(ChatManager.prototype);
    const message =
      'Create a reproducible export bundle for the loaded genome: 1) Export sequences in FASTA format to genome.fasta; ' +
      '2) Export data in GenBank format to genome.gbk;';
    expect(manager.getSequentialActionRequirements(message).actionableClauseCount).toBe(2);
    expect(manager.hasSuccessfulExecutionForRequest(stateFor(manager, message, []))).toBe(false);
    expect(
      manager.hasSuccessfulExecutionForRequest(
        stateFor(manager, message, ['export_fasta_sequence', 'export_genbank_format'])
      )
    ).toBe(true);
  });

  it('counts a topic lookup as the search in an Actions reference workflow', () => {
    const manager = Object.create(ChatManager.prototype);
    const message =
      'Find "Overlap Extension PCR" in the Actions reference, open its Reports pane, and list only the Markdown reports for that topic.';
    const followUps = ['open_action_topic', 'list_action_reports'];
    expect(manager.hasSuccessfulExecutionForRequest(stateFor(manager, message, followUps))).toBe(false);
    expect(
      manager.hasSuccessfulExecutionForRequest(stateFor(manager, message, ['list_action_topics', ...followUps]))
    ).toBe(true);
  });

  it('completes a workflow whose closing step only lists or gets data', () => {
    const manager = Object.create(ChatManager.prototype);

    // A "list ... to verify" tail used to be actionable but unclassifiable, which
    // made the request permanently unsatisfiable no matter what the model did.
    expect(
      manager.hasSuccessfulExecutionForRequest(
        stateFor(manager, ANNOTATION_CRUD, ['create_annotation', 'update_annotation', 'list_annotations'])
      )
    ).toBe(true);
    expect(
      manager.hasSuccessfulExecutionForRequest(
        stateFor(manager, ANNOTATION_CRUD, ['create_annotation', 'update_annotation'])
      )
    ).toBe(false);
    expect(
      manager.hasSuccessfulExecutionForRequest(
        stateFor(
          manager,
          'Create a temporary CDS annotation named X at 160000-160900, bulk update that annotation to set its ' +
            'description to Y, get its annotation history, and then list annotations in that region.',
          ['create_annotation', 'bulk_update_annotations', 'get_annotation_history', 'list_annotations']
        )
      )
    ).toBe(true);
  });

  it('treats a workflow led by an unlisted verb as an action request', () => {
    const manager = Object.create(ChatManager.prototype);

    // Whether the leading verb is known decides whether every state-changing call
    // in the request is allowed to execute at all.
    expect(manager.requestRequiresToolExecutionAnywhere(BLAST_WORKFLOW)).toBe(true);
    expect(manager.requestRequiresToolExecutionAnywhere('What does the lysC gene do?')).toBe(false);
    expect(manager.requestRequiresToolExecutionAnywhere('How do I use BLAST?')).toBe(false);
  });

  it('recognizes provider-namespaced tools as the steps a workflow asked for', () => {
    const manager = Object.create(ChatManager.prototype);
    const complete = stateFor(manager, BLAST_WORKFLOW, [
      'blast_detect_sequence_type',
      'blast_search',
      'blast_filter_results',
      'blast_export_results',
    ]);
    const stoppedAfterSearch = stateFor(manager, BLAST_WORKFLOW, ['blast_detect_sequence_type', 'blast_search']);

    expect(manager.hasSuccessfulExecutionForRequest(complete)).toBe(true);
    expect(manager.hasSuccessfulExecutionForRequest(stoppedAfterSearch)).toBe(false);
    expect(manager.getOutstandingRequestSteps(stoppedAfterSearch).map(step => step.capability)).toEqual([
      'filter',
      'export',
    ]);
  });

  it('does not multiply a requirement because the splitter fragmented a sentence', () => {
    const manager = Object.create(ChatManager.prototype);
    const { requirements } = manager.getSequentialActionRequirements(BLAST_WORKFLOW);
    const exportRequirements = requirements.filter(requirement => requirement.capability === 'export');

    expect(exportRequirements).toHaveLength(1);
    expect(exportRequirements[0].count).toBe(1);
    // An explicit repeat count is still honoured.
    expect(
      manager
        .getSequentialActionRequirements('open three new views')
        .requirements.find(requirement => requirement.capability === 'open_view').count
    ).toBe(3);
  });

  it('names the outstanding step in the repair prompt', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = stateFor(manager, ANNOTATION_CRUD, ['create_annotation', 'list_annotations']);
    const decision = manager.getModelTurnRecoveryDecision(
      { text: 'The annotation has been created and verified.', toolCalls: [], invalidToolCalls: [], isEmpty: false },
      state,
      3,
      20
    );

    expect(decision.action).toBe('retry');
    expect(decision.outstandingSteps.map(step => step.capability)).toEqual(['edit_annotation']);

    const repair = manager.buildToolProtocolRecoveryMessage(decision.reason, decision.outstandingSteps);
    // The user's own wording, not a tool name: update_annotation and edit_annotation
    // both satisfy this step, so the prompt must not pick one for the model.
    expect(repair).toContain("- update its note description to 'Highly conserved regulatory region'");
    expect(repair).toContain('has to be performed separately');
    expect(repair).not.toContain('e.g. edit_annotation');
  });

  it('teaches native function calling in the repair prompt when tools are attached', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = manager.createToolExecutionState('select lysC gene');
    const decision = manager.getModelTurnRecoveryDecision(
      { text: "I'll select the lysC gene now.", toolCalls: [], invalidToolCalls: [], isEmpty: false },
      state,
      1,
      10
    );

    const native = manager.buildToolProtocolRecoveryMessage(decision.reason, decision.outstandingSteps, {
      nativeToolsAvailable: true,
    });
    const textProtocol = manager.buildToolProtocolRecoveryMessage(decision.reason, decision.outstandingSteps);

    expect(native).toContain('native function calling');
    expect(native).toContain('never write tool JSON in your reply text');
    expect(native).not.toContain('{"tool_name"');
    // Without native tools the text-JSON protocol remains the only channel.
    expect(textProtocol).toContain('{"tool_name":"exact_tool_name"');
  });

  it('recognizes namespaced tools across the whole effect table', () => {
    const manager = Object.create(ChatManager.prototype);
    const workflows = [
      [
        "Create a new nucleotide BLAST database of currently loaded E. coli genome using name 'ecoli_nucl', then " +
          'list the available BLAST databases to verify, and run a local blastn search against the database for ' +
          "the query sequence 'TTAGTTGGC'.",
        ['blast_create_db_from_genome', 'blast_list_databases', 'blast_search_local'],
      ],
      [
        'Export the current visible genomic region to /tmp/benchmark_blast_input.fasta, create a nucleotide BLAST ' +
          'database named benchmark_view_nucl from that FASTA file, validate the database, list databases, and ' +
          'then delete benchmark_view_nucl with confirmation.',
        [
          'export_current_view_fasta',
          'blast_create_database',
          'blast_validate_database',
          'blast_list_databases',
          'blast_delete_database',
        ],
      ],
    ];

    for (const [message, tools] of workflows) {
      expect(manager.hasSuccessfulExecutionForRequest(stateFor(manager, message, tools))).toBe(true);
    }
    // The verb identifying a tool is not always its first segment.
    expect(manager.verbToolMatcher('export')('blast_export_results')).toBe(true);
    expect(manager.verbToolMatcher('search')('blast_search_local')).toBe(true);
    expect(manager.verbToolMatcher('get')('uniprot_get_annotation')).toBe(true);
    expect(manager.verbToolMatcher('export')('exported_helper')).toBe(false);
  });

  it('credits a complete batch read once and rejects partial or unrelated batches', () => {
    const manager = Object.create(ChatManager.prototype);
    const message = 'Across all genome tabs in scope, get genome information in parallel using one read-only batch call.';
    const check = (tool, overrides = {}) => {
      const state = manager.createToolExecutionState(message);
      const call = { tool_name: 'run_on_tabs', parameters: { tool } };
      call.executionId = manager.recordToolExecutionState(state, call, 'queued').id;
      const result = { success: true, tool, tabCount: 2, succeeded: 2, failed: 0, ...overrides };
      manager.markToolExecutionResults(state, [call], [{ tool: 'run_on_tabs', parameters: call.parameters, success: true, result }], 1);
      return manager.hasSuccessfulExecutionForRequest(state);
    };
    expect(check('get_genome_info')).toBe(true);
    expect(check('get_genome_info', { failed: 1, succeeded: 1 })).toBe(false);
    expect(check('get_genome_info', { tabCount: 0, succeeded: 0 })).toBe(false);
    expect(check('get_genome_info', { tool: 'list_views' })).toBe(false);
    expect(check('compute_gc')).toBe(false);
    expect(check('list_views')).toBe(false);
  });

  it('recognizes two named views and a complete capture with a floating window', () => {
    const manager = Object.create(ChatManager.prototype);
    expect(
      manager.getRequestedToolExecutionLimit('Open one view named A and another named B.', {
        tool_name: 'open_new_view',
      })
    ).toBe(2);
    const message =
      'Open a 1% gel with a 900 bp sample, then save one PNG of the visible tracks while the gel stays open, then close just that gel window.';
    const plan = manager.getSequentialActionRequirements(message);
    expect(plan.requirements.map(item => item.capability)).toEqual([
      'simulate_gel_electrophoresis',
      'capture_snapshot',
      'toggle_gel_electrophoresis',
    ]);
    expect(
      manager.requestRequiresToolExecutionAnywhere(
        'Find "A Tutorial Video" in the Actions reference, open its Reports pane.',
        ''
      )
    ).toBe(true);
    expect(
      manager.isInstructionalRequest(
        'Find the Overlap Extension PCR topic in the Actions reference and show the current Actions workspace information.'
      )
    ).toBe(false);
    expect(
      manager.requestRequiresToolExecutionAnywhere(
        'Find the Overlap Extension PCR topic in the Actions reference and show the current Actions workspace information.',
        ''
      )
    ).toBe(true);
    expect(manager.isInstructionalRequest('Open the Overlap Extension PCR topic')).toBe(false);
    expect(manager.isInstructionalRequest('Show me a tutorial on opening reports')).toBe(true);
    expect(manager.isInstructionalRequest('Give me a quick tutorial')).toBe(true);
    expect(manager.isInstructionalRequest('Tutorial on primer design')).toBe(true);
  });

  it('reads a zoom multiplier as magnification rather than repetition', () => {
    const manager = Object.create(ChatManager.prototype);

    expect(
      manager.hasSuccessfulExecutionForRequest(
        stateFor(manager, 'Navigate to region 1230000 to 1300000 and then zoom in 10x to see the features.', [
          'navigate_to_position',
          'zoom_in',
        ])
      )
    ).toBe(true);
    // Spelled-out repetition is still a repeat count, for zoom and everything else.
    expect(manager.getRequestedExecutionCountFallback('zoom in 3 times', 'zoom_in')).toBe(3);
    expect(manager.getRequestedExecutionCountFallback('pan right 3x', 'pan_right')).toBe(3);
  });

  it('reports the steps that were never carried out when the repair budget runs out', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = stateFor(manager, ANNOTATION_CRUD, ['create_annotation', 'list_annotations']);
    state.protocolRecoveryAttempts = 2;
    const decision = manager.getModelTurnRecoveryDecision(
      { text: 'The annotation has been created and verified.', toolCalls: [], invalidToolCalls: [], isEmpty: false },
      state,
      5,
      20
    );

    expect(decision.action).toBe('fail');
    expect(decision.finalResponse).toContain('never carried out: edit_annotation');
  });
});

describe('ChatManager requirements read the action, not the goal', () => {
  function stateFor(manager, message, tools) {
    const state = manager.createToolExecutionState(message);
    for (const tool of tools) state.records.push({ tool, status: 'success' });
    return state;
  }

  it('finishes the digest after a successful digest and requires a gel only when requested', () => {
    const manager = Object.create(ChatManager.prototype);
    const digest =
      'Perform a virtual restriction digest with EcoRI and HindIII enzymes of genome sequence in current view.';
    const state = stateFor(manager, digest, ['virtual_digest']);
    expect(manager.getOutstandingRequestSteps(state)).toEqual([]);
    expect(
      manager.getModelTurnRecoveryDecision(
        { text: 'One uncut fragment.', toolCalls: [], invalidToolCalls: [] },
        state,
        2,
        10
      ).action
    ).toBe('complete');
    const workflow = 'Run virtual_digest of current viewing region, then simulate agarose gel electrophoresis.';
    expect(
      manager.getOutstandingRequestSteps(stateFor(manager, workflow, ['virtual_digest', 'virtual_digest']))
    ).toMatchObject([{ capability: 'simulate_gel_electrophoresis' }]);
    expect(
      manager.getOutstandingRequestSteps(
        stateFor(manager, workflow, ['virtual_digest', 'simulate_gel_electrophoresis'])
      )
    ).toEqual([]);
  });

  it('requires a targeted gel edit across turns and rejects a replacement simulation', () => {
    const manager = Object.create(ChatManager.prototype);
    const gelWindowId = 'gel-1d076fc8-4898-4885-88e7-f6bfc9b8fe68';
    manager.services = { gel: { gelWindows: new Map([[gelWindowId, {}]]) } };
    manager.chatHistory = [{ role: 'assistant', content: 'The gel simulation is ready.' }];
    const tool = 'simulate_gel_electrophoresis';
    const update = '把第一张的浓度改成 2%';
    expect(manager.requestRequiresToolExecution(update)).toBe(true);
    expect(
      manager.getToolCallRequestMismatchReason({ tool_name: tool, parameters: { fragments: [700] } }, update)
    ).toContain('gelWindowId');
    expect(
      manager.getToolCallRequestMismatchReason({ tool_name: tool, parameters: { gelWindowId } }, update)
    ).toBeNull();

    const close = stateFor(manager, `Close ${gelWindowId}`, []);
    const record = { status: 'success', tool: 'toggle_gel_electrophoresis', parameters: { action: 'close' } };
    close.records.push(record);
    expect(manager.getOutstandingRequestSteps(close)).toMatchObject([{ capability: 'toggle_gel_electrophoresis' }]);
    record.parameters.gelWindowId = gelWindowId;
    expect(manager.getOutstandingRequestSteps(close)).toEqual([]);
  });

  it('requires both requested track changes and a separate confirmation read', () => {
    const manager = Object.create(ChatManager.prototype);
    const workflow =
      'Check the current visibility status of all tracks, then show the GC content track, hide the variants track, and check the track status again to confirm the visibility changes.';
    const state = stateFor(manager, workflow, ['get_track_status', 'get_track_status']);
    state.records.splice(1, 0, {
      tool: 'toggle_track',
      status: 'success',
      parameters: { track_name: 'variants', visible: false },
    });
    expect(manager.getOutstandingRequestSteps(state)).toMatchObject([{ capability: 'gc_track_visibility' }]);
    state.records.splice(2, 0, {
      tool: 'toggle_track',
      status: 'success',
      parameters: { track_name: 'gc_content', action: 'show' },
    });
    expect(manager.getOutstandingRequestSteps(state)).toEqual([]);
    state.records.pop();
    expect(manager.getOutstandingRequestSteps(state)).toMatchObject([{ capability: 'track_status_recheck' }]);
  });

  it('recognizes saving primers as completion of an add-primer step and requires both when requested', () => {
    const manager = Object.create(ChatManager.prototype);
    const workflow =
      'Design primers to amplify lysC, then add primers, navigate to a region around lysC and show the Primers track.';
    const calls = ['design_primers', 'save_primer', 'navigate_to_position', 'toggle_track'];
    expect(manager.getOutstandingRequestSteps(stateFor(manager, workflow, calls))).toEqual([]);

    const pairWorkflow = workflow.replace('add primers', 'save both designed primers once each to the Primer library');
    expect(manager.getOutstandingRequestSteps(stateFor(manager, pairWorkflow, calls))).toMatchObject([
      { capability: 'save_primer', remaining: 1 },
    ]);
    expect(manager.getOutstandingRequestSteps(stateFor(manager, pairWorkflow, [...calls, 'save_primer']))).toEqual([]);
  });

  it('requires two saves when asked to add the designed primers', () => {
    const manager = Object.create(ChatManager.prototype);
    const request = 'design primers to amplify purC gene, and add designed primers';
    const calls = ['design_primers', 'save_primer'];

    expect(manager.getOutstandingRequestSteps(stateFor(manager, request, calls))).toMatchObject([
      { capability: 'save_primer', remaining: 1 },
    ]);
    expect(manager.getOutstandingRequestSteps(stateFor(manager, request, [...calls, 'save_primer']))).toEqual([]);
  });

  it('keeps a missing primer save outstanding when the user refers back to the designed pair', () => {
    const manager = Object.create(ChatManager.prototype);
    const request = 'design primers to amplify cutC gene then add them to primer library';
    const state = stateFor(manager, request, ['design_primers', 'save_primer', 'list_primers']);
    expect(manager.getOutstandingRequestSteps(state)).toMatchObject([{ capability: 'save_primer', remaining: 1 }]);
  });

  it('requires a successful save when adding named primers and keeps other additions distinct', () => {
    const manager = Object.create(ChatManager.prototype);
    const request = 'add yfbK primers to lib';
    const state = stateFor(manager, request, ['design_primers', 'list_primers']);
    state.records.push({ tool: 'save_primer', status: 'failed' });

    expect(manager.getOutstandingRequestSteps(state)).toMatchObject([{ capability: 'save_primer' }]);
    expect(
      manager.getOutstandingRequestSteps(stateFor(manager, 'add an annotation for primers', ['save_primer']))
    ).toMatchObject([{ capability: 'create_annotation' }]);
  });

  // Verbatim instruction from the benchmark run that never finished.
  const PROTEIN_WORKFLOW =
    'Search the UniProt database for the E.coli protein DapA and verify whether the UniProt ID P0A6L2 is present. ' +
    'Also search the PDB database to find structurally resolved DapA structures; this PDB lookup may be done during ' +
    'the initial discovery step because it does not depend on InterPro results. Then retrieve the representative ' +
    'sequence using that UniProt ID and perform an InterPro domain analysis to identify key domains.';

  const EXECUTED = [
    'search_uniprot_database',
    'search_pdb_structures',
    'get_uniprot_entry',
    'analyze_interpro_domains',
  ];

  it('scores "perform an analysis to identify X" as an analysis, not a detection', () => {
    const manager = Object.create(ChatManager.prototype);

    const { requirements } = manager.getSequentialActionRequirements(PROTEIN_WORKFLOW);
    const capabilities = requirements.map(requirement => requirement.capability);

    expect(capabilities).toContain('analysis');
    // 'detect' only matches detect_/identify_ tools, so requiring it here left the
    // request unsatisfiable however many times the analysis actually ran.
    expect(capabilities).not.toContain('detect');
  });

  it('treats the protein workflow as complete once its four tools have run', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = stateFor(manager, PROTEIN_WORKFLOW, EXECUTED);

    expect(manager.hasSuccessfulExecutionForRequest(state)).toBe(true);
    expect(manager.getOutstandingRequestSteps(state)).toEqual([]);

    const decision = manager.getModelTurnRecoveryDecision(
      {
        text: 'DapA is P0A6L2. InterPro reports the DHDPS N-terminal and TIM-barrel domains; 6 PDB entries were found.',
        toolCalls: [],
        invalidToolCalls: [],
        isEmpty: false,
      },
      state,
      4,
      20
    );

    expect(decision.action).toBe('complete');
  });

  it('keeps reading the action when "to" introduces the target rather than a goal', () => {
    const manager = Object.create(ChatManager.prototype);

    expect(manager.stripClausePurposePhrase('jump to gene lacZ')).toBe('jump to gene lacZ');
    expect(manager.stripClausePurposePhrase('navigate to position 1000')).toBe('navigate to position 1000');
    expect(manager.stripClausePurposePhrase('switch to view 2')).toBe('switch to view 2');
    expect(manager.stripClausePurposePhrase('perform a domain analysis to identify key domains')).toBe(
      'perform a domain analysis'
    );
    expect(manager.stripClausePurposePhrase('export the results in order to share them')).toBe('export the results');
  });

  it('recognises the noun form of an analysis step', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = stateFor(manager, 'run a codon usage analysis on lysC', ['codon_usage_analysis']);

    expect(manager.hasSuccessfulExecutionForRequest(state)).toBe(true);
  });
});

describe('ChatManager repair budget survives a tool that keeps re-running', () => {
  // The loop that burned the whole turn: repair prompt, model re-runs a tool it
  // already ran, the success clears the consecutive streak, repair prompt again.
  // Neither budget ever ran out, so only the round cap or the clock stopped it.
  const UNSATISFIABLE = 'identify the promoter regions';

  const answer = {
    text: 'The promoter regions have been identified.',
    toolCalls: [],
    invalidToolCalls: [],
    isEmpty: false,
  };

  it('gives up instead of alternating repair and re-execution forever', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = manager.createToolExecutionState(UNSATISFIABLE);
    state.records.push({ tool: 'search_features', status: 'success' });

    expect(manager.hasSuccessfulExecutionForRequest(state)).toBe(false);

    const actions = [];
    for (let round = 1; round <= 12; round++) {
      const decision = manager.getModelTurnRecoveryDecision(answer, state, round, 20);
      actions.push(decision.action);
      if (decision.action !== 'retry') break;
      // The model answers the repair prompt by re-running a tool that succeeds,
      // which is what used to reset the budget.
      state.protocolRecoveryAttempts = 0;
    }

    expect(actions.at(-1)).toBe('fail');
    expect(actions.length).toBeLessThanOrEqual(5);
  });

  it('still allows the normal two consecutive repairs', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = manager.createToolExecutionState(UNSATISFIABLE);
    state.records.push({ tool: 'search_features', status: 'success' });

    expect(manager.getModelTurnRecoveryDecision(answer, state, 1, 20).action).toBe('retry');
    expect(manager.getModelTurnRecoveryDecision(answer, state, 2, 20).action).toBe('retry');
    expect(manager.getModelTurnRecoveryDecision(answer, state, 3, 20).action).toBe('fail');
  });
});

describe('ChatManager requirements match the tools that carry them out', () => {
  const REGISTRY = [
    'get_uniprot_entry',
    'fetch_alphafold_structure',
    'open_protein_viewer',
    'search_uniprot_database',
    'analyze_interpro_domains',
    'export_data',
    'select_gene',
    'create_annotation',
    'list_annotations',
  ];

  function managerWithRegistry() {
    const manager = Object.create(ChatManager.prototype);
    manager.builtInToolsMap = new Map(REGISTRY.map(name => [name, {}]));
    return manager;
  }

  function stateFor(manager, message, tools) {
    const state = manager.createToolExecutionState(message);
    for (const tool of tools) state.records.push({ tool, status: 'success' });
    return state;
  }

  // Verbatim instruction from the benchmark run that kept re-downloading.
  const ALPHAFOLD_WORKFLOW =
    "Retrieve the UniProt entry details for human protein p53 using accession ID 'P04637', download its " +
    'AlphaFold 3D structure, and then open the returned AlphaFold structure in the interactive 3D protein ' +
    'viewer using cartoon representation.';

  const EXECUTED = ['get_uniprot_entry', 'fetch_alphafold_structure', 'open_protein_viewer'];

  it('counts a fetch_ tool as the download the request asked for', () => {
    const manager = managerWithRegistry();
    const state = stateFor(manager, ALPHAFOLD_WORKFLOW, EXECUTED);

    expect(manager.hasSuccessfulExecutionForRequest(state)).toBe(true);
    expect(manager.getOutstandingRequestSteps(state)).toEqual([]);
  });

  it('does not depend on the order the model ran the tools', () => {
    const manager = managerWithRegistry();
    // "retrieve" and "download" both match fetch_alphafold_structure. Claiming the
    // first match left whichever step lost the race looking unfinished.
    const reordered = ['fetch_alphafold_structure', 'get_uniprot_entry', 'open_protein_viewer'];

    expect(manager.hasSuccessfulExecutionForRequest(stateFor(manager, ALPHAFOLD_WORKFLOW, reordered))).toBe(true);
    expect(manager.getOutstandingRequestSteps(stateFor(manager, ALPHAFOLD_WORKFLOW, reordered))).toEqual([]);
  });

  it('finishes the turn instead of asking for a download that already happened', () => {
    const manager = managerWithRegistry();
    const decision = manager.getModelTurnRecoveryDecision(
      {
        text: 'Retrieved P04637, downloaded its AlphaFold model and opened it in cartoon representation.',
        toolCalls: [],
        invalidToolCalls: [],
        isEmpty: false,
      },
      stateFor(manager, ALPHAFOLD_WORKFLOW, EXECUTED),
      3,
      20
    );

    expect(decision.action).toBe('complete');
  });

  it('still reports a download step that genuinely never ran', () => {
    const manager = managerWithRegistry();
    const state = stateFor(manager, ALPHAFOLD_WORKFLOW, ['get_uniprot_entry', 'open_protein_viewer']);

    expect(manager.getOutstandingRequestSteps(state).map(step => step.capability)).toEqual(['export']);
    expect(manager.hasSuccessfulExecutionForRequest(state)).toBe(false);
  });

  it('drops a requirement no registered tool could ever satisfy', () => {
    const manager = managerWithRegistry();
    // Nothing in the registry is named detect_/identify_, so requiring it would
    // send every finished answer into a repair it can never pass.
    const { requirements } = manager.getSequentialActionRequirements('identify the promoter regions');

    expect(requirements).toEqual([]);
    expect(
      manager.hasSuccessfulExecutionForRequest(
        stateFor(manager, 'identify the promoter regions', ['search_uniprot_database'])
      )
    ).toBe(true);
  });

  it('keeps every requirement when the registry has not loaded yet', () => {
    const manager = Object.create(ChatManager.prototype);
    manager.builtInToolsMap = null;

    const { requirements } = manager.getSequentialActionRequirements('identify the promoter regions');

    expect(requirements.map(requirement => requirement.capability)).toEqual(['detect']);
  });

  it('keeps a requirement whose matcher constrains parameters rather than availability', () => {
    const manager = managerWithRegistry();
    // The gene_selection matcher reads the execution record, so probing it with a
    // bare tool name says nothing about whether the tool exists.
    const { requirements } = manager.getSequentialActionRequirements('select the lysC gene');

    expect(requirements.map(requirement => requirement.capability)).toContain('gene_selection');
  });

  it('requires navigation to the requested gene name or locus tag', () => {
    const manager = managerWithRegistry();
    const state = manager.createToolExecutionState('Display the gene b2478 in the genome view.');
    state.records.push(
      { tool: 'get_current_state', status: 'success' },
      { tool: 'toggle_track', status: 'success' },
      { tool: 'get_gene_details', parameters: { geneName: 'b2478' }, status: 'success' },
      { tool: 'jump_to_gene', parameters: { geneName: 'lacZ' }, status: 'success' },
      { tool: 'zoom_to_gene', parameters: { geneName: 'b2478' }, status: 'failed' },
      {
        tool: 'zoom_to_gene',
        parameters: { geneName: 'b2478' },
        status: 'success',
        resultSummary: { gene: { name: 'lacZ' } },
      }
    );
    expect(manager.getOutstandingRequestSteps(state).map(step => step.capability)).toEqual(['show_gene']);

    state.records.push({
      tool: 'jump_to_gene',
      parameters: { geneName: 'dapA' },
      status: 'success',
      resultSummary: { gene: { feature: { qualifiers: { gene: 'dapA', locus_tag: 'B2478' } } } },
    });
    expect(manager.hasSuccessfulExecutionForRequest(state)).toBe(true);
  });

  it('preserves other targets, details, and export steps after navigation', () => {
    const manager = managerWithRegistry();
    const navigation = { tool: 'jump_to_gene', parameters: { geneName: 'DapA' }, status: 'success' };
    const state = manager.createToolExecutionState('show dapA gene, then show lacZ gene, then export its sequence');
    state.records.push(navigation);
    expect(manager.getOutstandingRequestSteps(state).map(step => step.clause)).toEqual([
      'show lacZ gene',
      'export its sequence',
    ]);

    const details = manager.createToolExecutionState('show dapA gene details');
    manager.builtInToolsMap.set('get_gene_details', {});
    details.records.push(navigation);
    expect(manager.hasSuccessfulExecutionForRequest(details)).toBe(false);
    details.records.push({ tool: 'get_gene_details', parameters: { geneName: 'dapA' }, status: 'success' });
    expect(manager.hasSuccessfulExecutionForRequest(details)).toBe(true);
  });

  describe('turn termination signals', () => {
    const manager = Object.create(ChatManager.prototype);

    it('treats a missing stop reason as a clean completion', () => {
      expect(manager.isCleanCompletionStop({})).toBe(true);
      expect(manager.isCleanCompletionStop({ stopReason: null })).toBe(true);
      expect(manager.isCleanCompletionStop({ stopReason: '' })).toBe(true);
    });

    it('treats provider clean stops as completions', () => {
      for (const stopReason of ['stop', 'end_turn', 'end-turn', 'stop_sequence', 'eos', 'complete']) {
        expect(manager.isCleanCompletionStop({ stopReason })).toBe(true);
      }
    });

    it('rejects abnormal stop reasons as completions', () => {
      for (const stopReason of ['length', 'max_tokens', 'tool_calls', 'content_filter', 'unknown']) {
        expect(manager.isCleanCompletionStop({ stopReason })).toBe(false);
      }
    });

    it('builds a deterministic empty-response message naming the rounds', () => {
      const message = manager.buildEmptyResponseMessage(4, 10);

      expect(message).toContain('empty response');
      expect(message).toContain('rounds 3–4 of 10');
    });
  });
});

describe('ChatManager reads "highlight" as the object of a removal', () => {
  function stateFor(manager, message, tools) {
    const state = manager.createToolExecutionState(message);
    for (const tool of tools) state.records.push({ tool, status: 'success' });
    return state;
  }

  // Verbatim instruction from benchmark nav_auto_16. The noun "highlight" was
  // read as the select/highlight verb, so a successful remove_highlight left a
  // phantom "selection" step and the repair loop drove the model to call
  // clear_highlights, wiping highlights the user never asked to remove.
  const REMOVE_BY_COORDINATES = 'Remove the highlight spanning 110000 to 112000.';

  it('requires a highlight removal, not a selection', () => {
    const manager = Object.create(ChatManager.prototype);
    const { requirements } = manager.getSequentialActionRequirements(REMOVE_BY_COORDINATES);
    expect(requirements.map(requirement => requirement.capability)).toEqual(['remove_highlight']);
  });

  it('completes the turn once remove_highlight has succeeded', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = stateFor(manager, REMOVE_BY_COORDINATES, ['remove_highlight']);
    expect(manager.getOutstandingRequestSteps(state)).toEqual([]);
    expect(
      manager.getModelTurnRecoveryDecision(
        { text: 'Removed the highlight at 110000-112000.', toolCalls: [], invalidToolCalls: [] },
        state,
        2,
        20
      ).action
    ).toBe('complete');
  });

  it('still asks for the removal when it has not run', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = stateFor(manager, REMOVE_BY_COORDINATES, ['list_highlights']);
    expect(manager.getOutstandingRequestSteps(state)).toMatchObject([{ capability: 'remove_highlight' }]);
  });

  it('keeps "highlight" as an action when it is the verb', () => {
    const manager = Object.create(ChatManager.prototype);
    const { requirements } = manager.getSequentialActionRequirements(
      'Highlight region 110000 to 112000 and label it benchmark_focus.'
    );
    expect(requirements.map(requirement => requirement.capability)).toEqual(['selection']);
    expect(
      manager.getOutstandingRequestSteps(
        stateFor(manager, 'Highlight region 110000 to 112000 and label it benchmark_focus.', ['highlight_region'])
      )
    ).toEqual([]);
  });

  it('satisfies a remove-then-clear workflow with remove_highlight and clear_highlights', () => {
    const manager = Object.create(ChatManager.prototype);
    const workflow = 'List highlights, remove that highlight, then clear all remaining highlights.';
    const state = stateFor(manager, workflow, ['list_highlights', 'remove_highlight', 'clear_highlights']);
    expect(manager.getOutstandingRequestSteps(state)).toEqual([]);
  });
});

describe('ChatManager distinguishes adjectival "open" and noun forms from action verbs', () => {
  function stateFor(manager, message, tools) {
    const state = manager.createToolExecutionState(message);
    for (const tool of tools) state.records.push({ tool, status: 'success' });
    return state;
  }

  it('requires list_views (not open_view) for "List the open views within the current genome tab."', () => {
    const manager = Object.create(ChatManager.prototype);
    const prompt = 'List the open views within the current genome tab.';
    const { requirements } = manager.getSequentialActionRequirements(prompt);
    expect(requirements.map(requirement => requirement.capability)).toEqual(['list_views']);

    const doneState = stateFor(manager, prompt, ['list_views']);
    expect(manager.getOutstandingRequestSteps(doneState)).toEqual([]);
    expect(
      manager.getModelTurnRecoveryDecision(
        { text: 'There is 1 open view: view-1.', toolCalls: [], invalidToolCalls: [] },
        doneState,
        2,
        20
      ).action
    ).toBe('complete');

    const incompleteState = stateFor(manager, prompt, ['get_current_state']);
    expect(manager.getOutstandingRequestSteps(incompleteState)).toMatchObject([{ capability: 'list_views' }]);
  });

  it('tracks both list_genome_tabs and list_views without splitting "tab and view active"', () => {
    const manager = Object.create(ChatManager.prototype);
    const prompt =
      'List the open genome tabs, then list the browser views within the current genome tab. Keep the current genome tab and view active.';
    const { requirements } = manager.getSequentialActionRequirements(prompt);
    expect(requirements.map(requirement => requirement.capability)).toEqual(['list_genome_tabs', 'list_views']);
    expect(manager.getOutstandingRequestSteps(stateFor(manager, prompt, ['list_genome_tabs', 'list_views']))).toEqual(
      []
    );
    expect(manager.getOutstandingRequestSteps(stateFor(manager, prompt, ['list_genome_tabs']))).toMatchObject([
      { capability: 'list_views' },
    ]);
  });

  it('keeps imperative open/close/list requests distinct from adjectival uses', () => {
    const manager = Object.create(ChatManager.prototype);
    expect(manager.getSequentialActionRequirements('Open a new view').requirements.map(r => r.capability)).toEqual([
      'open_view',
    ]);
    expect(manager.getSequentialActionRequirements('Close the open view').requirements.map(r => r.capability)).toEqual([
      'close_view',
    ]);
    expect(
      manager
        .getSequentialActionRequirements('Find genes close to position 50000')
        .requirements.map(r => r.capability)
    ).toEqual(['search']);
    expect(
      manager
        .getSequentialActionRequirements('List annotations from start position 150000 to end position 150500')
        .requirements.map(r => r.capability)
    ).toEqual(['retrieve']);
    expect(
      manager
        .getSequentialActionRequirements('List all saved bookmarks and saved view states.')
        .requirements.map(r => r.capability)
    ).toEqual(['retrieve']);
  });

  it('satisfies reverse complement requests with reverse_complement', () => {
    const manager = Object.create(ChatManager.prototype);
    const prompt = 'Get the reverse complement of sequence ACGTACGT';
    const { requirements } = manager.getSequentialActionRequirements(prompt);
    expect(requirements.map(requirement => requirement.capability)).toEqual(['reverse_complement']);
    expect(manager.getOutstandingRequestSteps(stateFor(manager, prompt, ['reverse_complement']))).toEqual([]);
  });

  it('recognizes inspect/read Project Manager workflows and keeps read-only state calls', () => {
    const manager = Object.create(ChatManager.prototype);
    const prompt =
      'In Project Manager, inspect the list_files operation to find the available file-list filters first, then read the project state without applying any file-list filters. Limit the selection in the state response to five file IDs. Report the active project, current folder and selection from that state, including an empty state. Leave the selection unchanged.';

    expect(manager.requestRequiresToolExecutionAnywhere(prompt)).toBe(true);
    const { requirements } = manager.getSequentialActionRequirements(prompt);
    expect(requirements.map(requirement => requirement.capability)).toEqual(['describe_filters', 'project_state']);

    const stateCall = { tool_name: 'manage_project', parameters: { action: 'state', limit: 5 } };
    manager.services = {
      intent: {
        analyzeResponse: () => ({
          displayText: '',
          toolCalls: [stateCall],
          invalidToolCalls: [],
          stopReason: 'tool_calls',
          isEmpty: false,
        }),
      },
    };
    const analysis = manager.analyzeLLMResponse('response', prompt);
    expect(analysis.toolCalls).toEqual([stateCall]);
    expect(analysis.suppressedToolCalls).toEqual([]);

    const partialState = manager.createToolExecutionState(prompt);
    partialState.records.push({
      tool: 'manage_project',
      parameters: { action: 'describe_actions', operation: 'list_files' },
      status: 'success',
    });
    expect(manager.hasSuccessfulExecutionForRequest(partialState)).toBe(false);
    expect(manager.getOutstandingRequestSteps(partialState)).toMatchObject([{ capability: 'project_state' }]);

    partialState.records.push({
      tool: 'manage_project',
      parameters: { action: 'state', limit: 5 },
      status: 'success',
    });
    expect(manager.hasSuccessfulExecutionForRequest(partialState)).toBe(true);
    expect(manager.getOutstandingRequestSteps(partialState)).toEqual([]);
  });

  it('allows read-only manage_project queries on informational prompts while suppressing mutations', () => {
    const manager = Object.create(ChatManager.prototype);
    const stateCall = { tool_name: 'manage_project', parameters: { action: 'state' } };
    const listCall = { tool_name: 'manage_project', parameters: { action: 'list_projects' } };
    const deleteCall = { tool_name: 'manage_project', parameters: { action: 'delete_folder', folder: 'tmp' } };
    manager.services = {
      intent: { analyzeResponse: () => ({ toolCalls: [stateCall, listCall, deleteCall] }) },
    };

    const analysis = manager.analyzeLLMResponse('response', 'What projects exist?');
    expect(analysis.toolCalls).toEqual([stateCall, listCall]);
    expect(analysis.suppressedToolCalls).toMatchObject([deleteCall]);

    expect(manager.requestRequiresToolExecution('read a book')).toBe(false);
    expect(manager.requestRequiresToolExecution('inspect this idea')).toBe(false);
  });

  it('retries instead of completing when the provider stops with tool_calls but no executable call remains', () => {
    const manager = Object.create(ChatManager.prototype);
    const state = manager.createToolExecutionState('What is lysC?');
    const decisionWithSuppressed = manager.getModelTurnRecoveryDecision(
      {
        text: 'Let me check that for you.',
        toolCalls: [],
        invalidToolCalls: [],
        suppressedToolCalls: [{ tool_name: 'select_gene', parameters: { geneName: 'lysC' } }],
        hasToolCallIntent: true,
        stopReason: 'tool_calls',
        isEmpty: false,
      },
      state,
      1,
      10
    );
    expect(decisionWithSuppressed.action).toBe('retry');

    const decisionWithoutCalls = manager.getModelTurnRecoveryDecision(
      {
        text: 'Checking the project state.',
        toolCalls: [],
        invalidToolCalls: [],
        suppressedToolCalls: [],
        hasToolCallIntent: false,
        stopReason: 'tool_calls',
        isEmpty: false,
      },
      manager.createToolExecutionState('What is lysC?'),
      1,
      10
    );
    expect(decisionWithoutCalls.action).toBe('retry');
    expect(decisionWithoutCalls.reason).toContain('tool_calls');
  });

  it('treats read-only manage_project actions as satisfying retrieve requirements without accepting mutations', () => {
    const manager = Object.create(ChatManager.prototype);
    const prompt =
      'In Project Manager, report the active project, current folder, file selection, and view preferences. Leave the selection as it is.';

    const mutationOnlyState = manager.createToolExecutionState(prompt);
    mutationOnlyState.records.push({
      tool: 'manage_project',
      parameters: { action: 'set_view', view: 'grid' },
      status: 'success',
    });
    expect(manager.hasSuccessfulExecutionForRequest(mutationOnlyState)).toBe(false);
    expect(manager.getOutstandingRequestSteps(mutationOnlyState)).toMatchObject([{ capability: 'retrieve' }]);

    const readOnlyState = manager.createToolExecutionState(prompt);
    readOnlyState.records.push({
      tool: 'manage_project',
      parameters: { action: 'state' },
      status: 'success',
    });
    expect(manager.hasSuccessfulExecutionForRequest(readOnlyState)).toBe(true);
    expect(manager.getOutstandingRequestSteps(readOnlyState)).toEqual([]);

    const decision = manager.getModelTurnRecoveryDecision(
      {
        text: 'Active project: none. Current folder: /. Selection: empty. View: grid.',
        toolCalls: [],
        invalidToolCalls: [],
        suppressedToolCalls: [],
        hasToolCallIntent: false,
        stopReason: 'stop',
        isEmpty: false,
      },
      readOnlyState,
      2,
      10
    );
    expect(decision.action).toBe('complete');
  });
});

describe('explicit panel placement intent', () => {
  const prompt = '把 ChatBox 放左边，Sequence Track 放底部。';
  const chatbox = { tool_name: 'set_panel_layout', parameters: { panel: 'chatbox', position: 'left' } };
  const sequence = { tool_name: 'set_panel_layout', parameters: { panel: 'sequence_track', position: 'bottom' } };
  const unrelated = { tool_name: 'toggle_chatbox', parameters: { action: 'hide' } };
  const wrongSide = { tool_name: 'set_panel_layout', parameters: { panel: 'chatbox', position: 'right' } };
  const sidebar = { tool_name: 'set_panel_layout', parameters: { panel: 'sidebar', position: 'right' } };

  const review = (message, calls) => {
    const manager = Object.create(ChatManager.prototype);
    manager.services = { intent: { analyzeResponse: () => ({ toolCalls: calls }) } };
    return manager.analyzeLLMResponse('mock response', message);
  };

  it('authorizes both exact placements and no unrelated changes', () => {
    const analysis = review(prompt, [chatbox, sequence, unrelated, wrongSide, sidebar]);
    expect(analysis.toolCalls).toEqual([chatbox, sequence]);
    expect(analysis.suppressedToolCalls).toHaveLength(3);
  });

  it('requires a successful receipt for each requested placement', () => {
    const manager = Object.create(ChatManager.prototype);
    const records = [chatbox, sequence].map(call => ({
      tool: call.tool_name,
      parameters: call.parameters,
      status: 'success',
    }));
    expect(manager.requestRequiresToolExecution(prompt)).toBe(true);
    expect(manager.hasSuccessfulExecutionForRequest({ originalMessage: prompt, records: [records[0]] })).toBe(false);
    expect(manager.hasSuccessfulExecutionForRequest({ originalMessage: prompt, records })).toBe(true);
  });

  it.each([
    '如何把 ChatBox 放左边，Sequence Track 放底部？',
    '不要把 ChatBox 放左边。',
    '别把 ChatBox 放左边。',
    '“把 ChatBox 放左边，Sequence Track 放底部。”',
    'ChatBox 能放左边吗？',
    'How do I move the ChatBox to the left?',
  ])('keeps instructional, negated or quoted text read-only: %s', message => {
    expect(review(message, [chatbox, sequence]).toolCalls).toEqual([]);
  });

  it.each(['Dock the side panel on the right.', '请将侧边栏移到右侧。', '侧栏放右边。'])(
    'recognizes a direct panel placement: %s',
    message => expect(review(message, [sidebar, wrongSide]).toolCalls).toEqual([sidebar])
  );
});

describe('mixed-language panel directions', () => {
  const right = panel => ({ tool_name: 'set_panel_layout', parameters: { panel, position: 'right' } });
  const review = message => {
    const manager = Object.create(ChatManager.prototype);
    manager.services = {
      intent: {
        analyzeResponse: () => ({
          toolCalls: [right('chatbox'), right('sequence_track'), right('sidebar')],
        }),
      },
    };
    return manager.analyzeLLMResponse('mock response', message).toolCalls;
  };

  it.each([
    '把 ChatBox 放RIGHT边，Sequence Track 放RIGHT。',
    '请把 ChatBox 移到 right 侧，然后把序列轨道停靠在 RIGHT。',
    'Move the ChatBox to 右边, and dock the Sequence Track to 右侧.',
  ])('authorizes both requested right dock calls, but not the extra sidebar call: %s', prompt => {
    expect(review(prompt)).toEqual([right('chatbox'), right('sequence_track')]);
  });

  it.each([
    '怎么把 ChatBox 放RIGHT边？',
    '不要把 ChatBox 放RIGHT边。',
    '“把 ChatBox 放RIGHT边，Sequence Track 放RIGHT。”',
  ])('continues to suppress changes for instructional, negative and quoted requests: %s', prompt => {
    expect(review(prompt)).toEqual([]);
  });
});

describe('read-only benchmark tools retry eligibility', () => {
  it('treats get_benchmark_results and get_benchmark_status as retry-safe without claiming side effects', () => {
    const manager = Object.create(ChatManager.prototype);
    expect(manager.canAutomaticallyRetryToolFailures([{ tool: 'get_benchmark_results' }])).toBe(true);
    expect(manager.canAutomaticallyRetryToolFailures([{ tool: 'get_benchmark_status' }])).toBe(true);
    expect(manager.canAutomaticallyRetryToolFailures([{ tool: 'start_benchmark' }])).toBe(false);
    expect(manager.canAutomaticallyRetryToolFailures([{ tool: 'stop_benchmark' }])).toBe(false);
  });
});

describe('document reading, summarization, and human-language translation prompts', () => {
  it.each([
    'Can you summarize the paper for me in chinese?',
    'Summarize this paper in Chinese',
    'Please summarize the abstract',
    'Translate this paper to Chinese',
    'Translate the abstract about the talB gene into Chinese',
    'Compare these two papers',
    'Extract the main findings from the paper',
    'List the key takeaways from the paper',
    'Check my grammar in this paragraph',
    '请翻译这篇论文的摘要',
    '列出这篇论文的要点',
    '分析这篇论文的主要发现',
  ])('keeps pure reading/summarization/translation prompts conversational: %s', prompt => {
    const manager = Object.create(ChatManager.prototype);
    expect(manager.requestRequiresToolExecutionAnywhere(prompt)).toBe(false);

    const decision = manager.getModelTurnRecoveryDecision(
      {
        text: '这篇论文研究了大肠杆菌 K-12 的 talB 基因及其编码的转醛醇酶 B。',
        stopReason: 'stop',
        toolCalls: [],
        invalidToolCalls: [],
        isEmpty: false,
      },
      { originalMessage: prompt, records: [] },
      1,
      20
    );
    expect(decision.action).toBe('complete');
  });

  it.each([
    'Summarize the current genome',
    'Translate the lysC gene sequence',
    'Translate this DNA sequence into protein',
    'Compare the two genomes',
    'Extract the sequence of lysC',
    'List all chromosomes in the loaded genome',
    'Check if BLAST is installed',
    '翻译这个基因序列',
    '列出当前基因组的所有染色体',
  ])('still requires tool execution when genomics or app context is present: %s', prompt => {
    const manager = Object.create(ChatManager.prototype);
    expect(manager.requestRequiresToolExecutionAnywhere(prompt)).toBe(true);
  });

  it('completes clean answers about read-only workspace document tabs even when the question mentions biological terms', () => {
    const manager = Object.create(ChatManager.prototype);
    manager.activeTurnTarget = {
      mode: 'active',
      scope: { mode: 'active', windowIds: ['doc-pubmed-1'] },
      activeWindowId: 'doc-pubmed-1',
      targetIds: ['doc-pubmed-1'],
      windows: [{ windowId: 'doc-pubmed-1', title: 'PubMed', documentKind: 'web' }],
      documentContext: [{ title: 'Transaldolase B of Escherichia coli K-12', text: 'Abstract text...' }],
    };

    const summaryPrompt = 'Can you summarize what this paper says about the talB gene and protein purification in chinese?';
    const summaryDecision = manager.getModelTurnRecoveryDecision(
      {
        text: '论文通过高拷贝载体过表达 talB 基因，并经硫酸铵沉淀与两步阴离子交换层析纯化得到均质蛋白。',
        stopReason: 'stop',
        toolCalls: [],
        invalidToolCalls: [],
        isEmpty: false,
      },
      { originalMessage: summaryPrompt, records: [] },
      1,
      20
    );
    expect(summaryDecision.action).toBe('complete');

    // Explicit workspace/UI actions still require a tool call even when a read-only document tab is active.
    const switchDecision = manager.getModelTurnRecoveryDecision(
      {
        text: 'Switched to ECOLI.gbk.',
        stopReason: 'stop',
        toolCalls: [],
        invalidToolCalls: [],
        isEmpty: false,
      },
      { originalMessage: 'Switch to the ECOLI.gbk tab', records: [] },
      1,
      20
    );
    expect(switchDecision.action).toBe('retry');
  });

  it('reports suppression notice without asserting user intent or that prior calls did not run', () => {
    const TurnRecovery = require('../../src/renderer/modules/chat/services/TurnRecovery.js');
    const state = {
      originalMessage: 'Update the display',
      protocolRecoveryAttempts: 2,
      records: [{ tool: 'neutral_view', status: 'success' }],
    };
    const chat = {
      requestRequiresToolExecutionAnywhere: () => true,
      getOutstandingRequestSteps: () => [{ capability: 'display' }],
    };
    const decision = TurnRecovery.getModelTurnRecoveryDecision(
      chat,
      {
        text: '',
        toolCalls: [],
        hasToolCallIntent: true,
        invalidToolCalls: [],
        suppressedToolCalls: [
          { tool_name: 'neutral_view', reason: 'Model did not find explicit intent for the proposed change' },
        ],
      },
      state,
      5,
      20
    );

    expect(decision.action).toBe('fail');
    expect(decision.reason).toBe('the proposed action did not match a clear request to execute it');
    expect(decision.finalResponse).toContain('The application withheld one or more proposed tool calls.');
    expect(decision.finalResponse).toContain('Earlier calls may have run; requested completion is not verified.');
    expect(decision.finalResponse).toContain('Unverified requested step(s): display.');
    expect(decision.finalResponse).not.toContain('request to execute them was not clear');
    expect(state.protocolRecoveryAttempts).toBe(2);
    expect(state.records).toEqual([{ tool: 'neutral_view', status: 'success' }]);
  });
});
