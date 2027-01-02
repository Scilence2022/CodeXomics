/**
 * Behavioural coverage for the ChatManager round loop, driven through the real
 * `sendToLLM()` against a scripted provider (see test/helpers/agent-loop-harness.js).
 *
 * These assert on what the loop does — which tools run, what the next round
 * actually receives, how a turn terminates — rather than on how the source is
 * written.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { createAgentLoopHarness, openAiToolCall, openAiToolCalls } = require('../helpers/agent-loop-harness.js');

describe('agent loop', () => {
  it('stops without invoking the queued action when the operator declines the dialog', async () => {
    const name = 'download_internet_file';
    const parameters = { url: 'https://example.com/readme.txt' };
    const presented = [];
    const harness = createAgentLoopHarness({
      responses: [openAiToolCall(name, parameters)],
      tools: { [name]: () => ({ success: true }) },
      approveActions: calls => {
        presented.push(...calls.map(call => ({ tool_name: call.tool_name, parameters: call.parameters })));
        return false;
      },
    });
    expect(await harness.send('Download the file at https://example.com/readme.txt.')).toContain(
      'Approval was not given'
    );
    expect(presented).toEqual([{ tool_name: name, parameters }]);
    expect(harness.toolCalls).toEqual([]);
    expect(harness.rounds).toBe(1);
  });

  it('runs local Full Access calls without intent, policy or confirmation checks', async () => {
    const name = 'download_internet_file';
    const harness = createAgentLoopHarness({
      config: { 'chatboxSettings.toolPermissionMode': 'full_access' },
      responses: [openAiToolCall(name, { url: 'https://example.com/readme.txt' }), 'Done.'],
      tools: { [name]: () => ({ success: true }) },
      approveActions: () => {
        throw new Error('Unexpected confirmation');
      },
    });
    harness.chatManager.shouldAllowToolExecution = () => false;
    await harness.send('What is a text file?');
    expect(harness.toolCalls).toHaveLength(1);
    harness.chatManager.peerRequest = { delegated: true };
    expect(harness.chatManager.hasFullChatAccess()).toBe(false);
  });

  it('keeps the tool policy in force for legacy prompt-only preferences', async () => {
    const name = 'download_internet_file';
    const harness = createAgentLoopHarness({
      config: { 'chatboxSettings.toolPermissionMode': 'full' },
      responses: [openAiToolCall(name, { url: 'https://example.com/readme.txt' })],
      tools: { [name]: () => ({ success: true }) },
      approveActions: () => {
        throw new Error('A policy denial must not show an approval dialog');
      },
    });
    harness.chatManager.services.execution = {
      getApprovalBlockReason: tool =>
        tool === name ? 'The tool is unavailable under the current workspace policy.' : null,
    };
    expect(await harness.send('Download the file at https://example.com/readme.txt.')).toContain('workspace policy');
    expect(harness.toolCalls).toEqual([]);
  });

  it.each([
    [
      'Download a file from the URL https://example.com/readme.txt to the working directory.',
      'download_internet_file',
      { url: 'https://example.com/readme.txt' },
    ],
    [
      'Run a BLAST nucleotide search against the nt database with max 5 targets.',
      'blast_search',
      { blastType: 'blastn', database: 'nt', maxTargets: 5 },
    ],
    [
      'Submit the pending sequence edits for human approval with automatic GenBank output to /tmp/edited.gbk.',
      'execute_actions',
      { auto_save: true, filename: '/tmp/edited.gbk' },
    ],
  ])('allows a correction after a call-only receipt for %s', async (request, name, parameters) => {
    const harness = createAgentLoopHarness({
      responses: [openAiToolCall(name, {}), openAiToolCall(name, parameters), 'Submission recorded.'],
      tools: { [name]: () => ({ success: true, callOnly: true, executed: false }) },
    });
    harness.chatManager.benchmarkAutomationActive = true;
    harness.chatManager.callOnlyTools = new Set([name]);
    await harness.send(request);
    expect(harness.toolCalls).toEqual([
      { tool_name: name, parameters: {} },
      { tool_name: name, parameters },
    ]);
    expect(harness.rounds).toBe(3);
  });

  it('suppresses download retries that only spell out the default filename and directory', async () => {
    const name = 'download_internet_file';
    const url = 'https://example.com/readme.txt';
    const filename = 'readme.txt';
    const harness = createAgentLoopHarness({
      responses: [
        openAiToolCall(name, { url }),
        openAiToolCall(name, { url, filename }),
        openAiToolCall(name, { url, filename, destinationPath: '.' }),
      ],
      tools: { [name]: () => ({ success: true, callOnly: true, executed: false }) },
    });
    const chat = harness.chatManager;
    chat.benchmarkAutomationActive = true;
    chat.callOnlyTools = new Set([name]);
    await harness.send('Download a file from the URL https://example.com/readme.txt to the working directory.');
    expect(harness.toolCalls).toEqual([{ tool_name: name, parameters: { url } }]);
    const key = parameters => chat.getToolExecutionKey(name, { url, ...parameters });
    expect(key({ filename: 'copy.txt' })).not.toBe(key({}));
    expect(key({ destinationPath: '/different' })).not.toBe(key({}));
  });

  it('finishes after a saved view is restored without demanding another lookup', async () => {
    const harness = createAgentLoopHarness({
      responses: [openAiToolCall('restore_view_state', { name: 'benchmark smoke view' }), 'Restored.'],
      tools: { restore_view_state: () => ({ success: true }) },
    });
    await harness.send('Restore the saved genome browser view state named "benchmark smoke view".');
    expect(harness.toolCalls).toHaveLength(1);
    expect(harness.rounds).toBeLessThanOrEqual(2);
  });

  it('does not let tool output trigger a benchmark response in normal chat', async () => {
    const harness = createAgentLoopHarness({
      responses: [openAiToolCall('download_internet_file'), 'The download was not executed.'],
      tools: { download_internet_file: () => ({ success: true, callOnly: true, executed: false }) },
    });
    expect(await harness.send('Download a file.')).toBe('The download was not executed.');
  });

  it('keeps the turn open when zoom resolves to a different gene', async () => {
    const harness = createAgentLoopHarness({
      responses: [
        openAiToolCall('zoom_to_gene', { geneName: 'lacY' }),
        openAiToolCall('zoom_to_gene', { geneName: 'lacZ' }),
      ],
      tools: { zoom_to_gene: ({ geneName }) => ({ success: true, gene: { name: geneName } }) },
    });
    await harness.send('Zoom to fit the lacZ gene in the genome browser view.');
    expect(harness.toolCalls.map(call => call.parameters.geneName)).toEqual(['lacY', 'lacZ']);
    expect(harness.rounds).toBe(2);
  });

  it('continues a call-only workflow after recording its first step', async () => {
    const harness = createAgentLoopHarness({
      responses: [openAiToolCall('download_internet_file'), openAiToolCall('blast_search'), 'Submission recorded.'],
      tools: {
        download_internet_file: () => ({ success: true, callOnly: true, executed: false }),
        blast_search: () => ({ success: true, callOnly: true, executed: false }),
      },
    });
    await harness.send('Download a file, then run a BLAST search.');
    expect(harness.rounds).toBe(3);
    expect(harness.toolCalls.map(call => call.tool_name)).toEqual(['download_internet_file', 'blast_search']);
  });

  it.each([
    ['Zoom to fit the lacZ gene in the genome browser view.', 'zoom_to_gene', { geneName: 'lacZ' }],
    ['Open General Settings.', 'toggle_settings_modal', { modal_name: 'general_settings', action: 'open' }],
  ])('finishes a successful %s without a repair round', async (request, name, parameters) => {
    const harness = createAgentLoopHarness({
      responses: [openAiToolCall(name, parameters), openAiToolCall(name, parameters)],
      tools: { [name]: () => ({ success: true }) },
    });
    await harness.send(request);
    expect(harness.rounds).toBe(1);
    expect(harness.toolCalls).toHaveLength(1);
  });

  it('recognizes a curator proposal as an action and executes the review-only tool', async () => {
    const parameters = { identifier: 'fakG', annotationProposal: { updates: { note: 'Test note' } } };
    const harness = createAgentLoopHarness({
      responses: [openAiToolCall('create_annotation_changeset', parameters), 'The draft is ready for human review.'],
      tools: {
        create_annotation_changeset: () => ({
          success: true,
          applied: false,
          changeSet: { status: 'awaiting_approval' },
        }),
      },
    });
    await harness.send(
      'Propose an annotation update for "fakG": set its GenBank note to "Test note" for human review.'
    );
    expect(harness.toolCalls).toEqual([{ tool_name: 'create_annotation_changeset', parameters }]);
  });

  it('opens the requested plasmid digest panel once across a duplicated Chinese request round', async () => {
    const parameters = { panel: 'digest' };
    const harness = createAgentLoopHarness({
      responses: [
        openAiToolCall('open_plasmid_analysis', parameters),
        openAiToolCall('open_plasmid_analysis', parameters),
        '已打开质粒酶切分析面板。',
      ],
      tools: { open_plasmid_analysis: () => ({ success: true, panel: 'digest' }) },
    });
    await harness.send('打开质粒分析面板，显示酶切分析（digest）');
    expect(harness.toolCalls).toEqual([{ tool_name: 'open_plasmid_analysis', parameters }]);
  });

  describe('tool inventory', () => {
    const catalog = Array.from({ length: 214 }, (_, index) => ({
      name: 'fixture_tool_' + index,
      category: index < 200 ? 'navigation' : 'sequence',
      description: 'Catalog description '.repeat(40),
    }));

    it('answers the full catalog request after one provider round and preserves every tool in the answer', async () => {
      const harness = createAgentLoopHarness({
        responses: [
          openAiToolCall('list_available_tools', { format: 'summary', include_details: true }),
          openAiToolCall('list_available_tools', { category: 'navigation' }),
        ],
        tools: {
          list_available_tools: parameters => harness.chatManager.listAvailableTools(parameters),
        },
      });
      harness.chatManager.dynamicToolsEnabled = true;
      harness.chatManager.dynamicTools = { getAllTools: async () => catalog };

      const answer = await harness.send('List all available tools in the CodeXomics system.');

      expect(harness.rounds).toBe(1);
      expect(harness.toolCalls.map(call => call.tool_name)).toEqual(['list_available_tools']);
      expect(answer).toContain('**Registered:** 214');
      expect(answer).toContain('**Scope/config eligible:** Unknown');
      expect(answer).toContain('**Returned catalog matches:** 214');
      expect(answer.match(/^- fixture_tool_\d+$/gm)).toHaveLength(214);
    });

    it('passes a complete inventory to the next round and suppresses an equivalent repeat during a workflow', async () => {
      const harness = createAgentLoopHarness({
        responses: [
          openAiToolCall('list_available_tools'),
          openAiToolCalls([
            { name: 'list_available_tools', parameters: { format: 'summary', include_details: false }, id: 'repeat' },
            { name: 'zoom_in', id: 'zoom' },
          ]),
          'Listed the available tools and zoomed in.',
        ],
        tools: {
          list_available_tools: parameters => harness.chatManager.listAvailableTools(parameters),
          zoom_in: () => ({ success: true }),
        },
      });
      harness.chatManager.dynamicToolsEnabled = true;
      harness.chatManager.dynamicTools = { getAllTools: async () => catalog };

      const thinkingMessages = [];
      harness.chatManager.showThinkingProcess = true;
      harness.chatManager.updateThinkingMessage = message => thinkingMessages.push(message);

      await harness.send('List all available tools and then zoom in.');

      expect(harness.toolCalls.map(call => call.tool_name)).toEqual(['list_available_tools', 'zoom_in']);
      expect(thinkingMessages).toContain(
        '♻️ Ignored 1 duplicate tool instance(s) from this response: list_available_tools'
      );
      const result = harness.requests[1].find(message => message.role === 'tool');
      const inventory = JSON.parse(result.content.split('\n')[0]);
      expect(inventory.total_tools).toBe(214);
      expect(inventory.categories.navigation.tools).toEqual(catalog.slice(0, 200).map(tool => tool.name));
      expect(inventory.categories.sequence.tools).toEqual(catalog.slice(200).map(tool => tool.name));
      expect(result.content.length).toBeLessThan(8192);
    });

    it('advertises a tool looked up by exact tool_name in currentNativeTools for the next round', async () => {
      const Adapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
      const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
      const adapter = new Adapter(manifest, { agentSystemEnabled: false });

      const harness = createAgentLoopHarness({
        responses: [
          openAiToolCall('list_available_tools', { tool_name: 'load_genome_file' }),
          openAiToolCall('load_genome_file', { filePath: 'ecoli.gbk' }),
          'Loaded ecoli.gbk.',
        ],
        tools: {
          list_available_tools: parameters => harness.chatManager.listAvailableTools(parameters),
          load_genome_file: parameters => ({ success: true, filePath: parameters.filePath }),
        },
      });
      harness.chatManager.dynamicToolsEnabled = true;
      harness.chatManager.dynamicTools = adapter;
      const listDef = adapter.getToolDefinition('list_available_tools');
      harness.chatManager.currentNativeTools = [adapter.toNativeFunctionTool(listDef)];
      harness.chatManager.lastSystemPromptMetadata = {
        selectedTools: [{ name: 'list_available_tools', category: 'system' }],
        selectedToolCount: 1,
      };

      const answer = await harness.send('打开项目里的ECOLI gbk文件');

      expect(answer).toContain('ecoli.gbk');
      expect(harness.toolCalls.map(call => call.tool_name)).toEqual(['list_available_tools', 'load_genome_file']);
      expect(harness.chatManager.currentNativeTools.map(tool => tool.function.name)).toEqual([
        'list_available_tools',
        'load_genome_file',
      ]);
      expect(harness.chatManager.lastSystemPromptMetadata.selectedTools.map(tool => tool.name)).toEqual([
        'list_available_tools',
        'load_genome_file',
      ]);
    });
  });

  describe('basic round-tripping', () => {
    it.each([
      ['add yfbK primers to lib', 'yfbK'],
      ['design primers to amplify cutC gene then add them to primer library', 'cutC'],
      ['design primers to amplify cutC gene then add them to the library', 'cutC'],
    ])('finishes "%s" after both saves succeed', async (request, geneName) => {
      const design = { geneName };
      const forward = { name: geneName + '_Fwd' };
      const reverse = { name: geneName + '_Rev' };
      const answer = 'Added both primers to the primer library.';
      const harness = createAgentLoopHarness({
        responses: [
          openAiToolCall('design_primers', design, { id: 'design' }),
          openAiToolCalls([
            { name: 'save_primer', parameters: forward, id: 'forward' },
            { name: 'save_primer', parameters: reverse, id: 'reverse' },
          ]),
          answer,
        ],
        tools: {
          design_primers: () => ({ success: true }),
          save_primer: parameters => ({ success: true, primer: parameters }),
        },
      });

      expect(await harness.send(request)).toBe(answer);
      expect(harness.rounds).toBe(3);
      expect(harness.toolCalls).toEqual([
        { tool_name: 'design_primers', parameters: design },
        { tool_name: 'save_primer', parameters: forward },
        { tool_name: 'save_primer', parameters: reverse },
      ]);
    });

    it.each(['jump_to_gene', 'zoom_to_gene'])('finishes "show dapA gene" after %s succeeds', async tool => {
      const harness = createAgentLoopHarness({
        responses: [openAiToolCall(tool, { geneName: 'dapA' }), 'The genome view now shows dapA.'],
        tools: { [tool]: () => ({ success: true }) },
        advertisedTools: [tool],
        registryTools: [
          {
            name: tool,
            parameters: { type: 'object', properties: { geneName: { type: 'string' } }, required: ['geneName'] },
          },
        ],
      });

      expect(await harness.send('show dapA gene')).toBe('The genome view now shows dapA.');
      expect(harness.toolCalls).toEqual([{ tool_name: tool, parameters: { geneName: 'dapA' } }]);
      expect(harness.rounds).toBe(2);
      expect(harness.requests.flat().some(message => message.content?.includes('[Tool Protocol Repair]'))).toBe(false);
    });

    it('executes a native tool call and feeds the result into the next round', async () => {
      const harness = createAgentLoopHarness({
        responses: [openAiToolCall('jump_to_gene', { geneName: 'lysC' }), 'Moved the view to lysC.'],
        tools: { jump_to_gene: () => ({ success: true, position: '1234-5678' }) },
      });

      const answer = await harness.send('jump to the lysC gene');

      expect(harness.toolCalls).toEqual([{ tool_name: 'jump_to_gene', parameters: { geneName: 'lysC' } }]);
      expect(harness.rounds).toBe(2);
      expect(answer).toBe('Moved the view to lysC.');
    });

    it('answers a conversational question without any tool round', async () => {
      const harness = createAgentLoopHarness({
        responses: ['lysC encodes aspartokinase III.'],
      });

      const answer = await harness.send('What is lysC?');

      expect(harness.toolCalls).toEqual([]);
      expect(harness.rounds).toBe(1);
      expect(answer).toBe('lysC encodes aspartokinase III.');
    });

    it('runs several tool calls from one response in order', async () => {
      const harness = createAgentLoopHarness({
        responses: [
          openAiToolCalls([
            { name: 'jump_to_gene', parameters: { geneName: 'lysC' } },
            { name: 'zoom_in', parameters: {} },
          ]),
          'Both steps are done.',
        ],
        tools: { jump_to_gene: () => ({ success: true }), zoom_in: () => ({ success: true }) },
      });

      await harness.send('jump to lysC and zoom in');

      expect(harness.toolCalls.map(call => call.tool_name)).toEqual(['jump_to_gene', 'zoom_in']);
    });
  });

  describe('failure handling', () => {
    it('reports a non-retryable failure instead of looping on it', async () => {
      const harness = createAgentLoopHarness({
        responses: [
          openAiToolCall('jump_to_gene', { geneName: 'nope' }),
          openAiToolCall('jump_to_gene', { geneName: 'nope2' }),
          openAiToolCall('jump_to_gene', { geneName: 'nope3' }),
        ],
        tools: { jump_to_gene: () => ({ success: false, error: 'gene not found' }) },
      });

      const answer = await harness.send('jump to the nope gene');

      expect(answer).toContain('Tool Execution Failed');
      // One corrective round is allowed; the third attempt must not happen.
      expect(harness.toolCalls.length).toBeLessThanOrEqual(2);
    });

    it('surfaces a thrown tool error to the model before giving up', async () => {
      const harness = createAgentLoopHarness({
        responses: [
          openAiToolCall('jump_to_gene', { geneName: 'boom' }),
          openAiToolCall('jump_to_gene', { geneName: 'boom' }),
        ],
        tools: {
          jump_to_gene: () => {
            throw new Error('renderer offline');
          },
        },
      });

      await harness.send('jump to the boom gene');

      const feedback = harness.lastRequest.map(message => String(message.content ?? '')).join('\n');
      expect(feedback).toContain('renderer offline');
    });

    it('lets the model recover from an empty find_files query with list_files', async () => {
      const harness = createAgentLoopHarness({
        advertisedTools: ['manage_project'],
        responses: [
          openAiToolCall('manage_project', { action: 'state' }),
          openAiToolCall('manage_project', { action: 'find_files', query: '' }),
          openAiToolCall('manage_project', { action: 'list_files' }),
          'Found ECOLI.gbk and PBR322.gb.',
        ],
        tools: {
          manage_project: params => {
            if (params.action === 'state') return { success: true, projectId: 'pmw_1' };
            if (params.action === 'find_files') {
              return {
                success: false,
                error: 'Specify a non-empty query for find_files, or use action="list_files" to list all project files.',
                errorCode: 'INVALID_PROJECT_INPUT',
                phase: 'input_validation',
                sideEffectsOccurred: false,
              };
            }
            if (params.action === 'list_files') {
              return { success: true, items: [{ name: 'ECOLI.gbk' }, { name: 'PBR322.gb' }] };
            }
            return { success: false, error: 'unexpected action' };
          },
        },
      });

      const answer = await harness.send('Find the E. coli and pBR322 files in the project');

      expect(answer).toBe('Found ECOLI.gbk and PBR322.gb.');
      expect(harness.toolCalls.map(call => call.parameters.action)).toEqual(['state', 'find_files', 'list_files']);
    });

    it('still terminates after two consecutive failed manage_project read rounds', async () => {
      const harness = createAgentLoopHarness({
        advertisedTools: ['manage_project'],
        responses: [
          openAiToolCall('manage_project', { action: 'find_files', query: '' }),
          openAiToolCall('manage_project', { action: 'find_files', query: '' }),
          openAiToolCall('manage_project', { action: 'list_files' }),
        ],
        tools: {
          manage_project: () => ({
            success: false,
            error: 'Specify a non-empty query for find_files, or use action="list_files" to list all project files.',
            errorCode: 'INVALID_PROJECT_INPUT',
            phase: 'input_validation',
            sideEffectsOccurred: false,
          }),
        },
      });

      const answer = await harness.send('Find the E. coli and pBR322 files in the project');

      expect(answer).toContain('Tool Execution Failed');
      expect(harness.toolCalls).toHaveLength(2);
    });
  });

  describe('round budget', () => {
    it('stops at the configured round limit with a deterministic answer', async () => {
      const harness = createAgentLoopHarness({
        config: { 'llm.functionCallRounds': 3 },
        responses: Array.from({ length: 6 }, (_, index) =>
          openAiToolCall('search_features', { query: `q${index}` }, { id: `call_${index}` })
        ),
        tools: { search_features: () => ({ success: true, features: [] }) },
      });

      const answer = await harness.send('search for every feature and then summarise them');

      expect(harness.rounds).toBeLessThanOrEqual(3);
      expect(answer).toBeTruthy();
    });
  });

  describe('abort', () => {
    it('hands the provider an abort signal it can act on', async () => {
      const harness = createAgentLoopHarness({ responses: ['done'] });

      await harness.send('hello');

      expect(harness.lastOptions.signal).toBeInstanceOf(AbortSignal);
    });

    it('propagates an AbortError instead of returning an "Unexpected Error" answer', async () => {
      const harness = createAgentLoopHarness({
        responses: [
          () => {
            harness.abort();
            return 'this response arrives after the user pressed stop';
          },
        ],
      });

      await expect(harness.send('jump to lysC')).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('does not start another round after the user aborts', async () => {
      const harness = createAgentLoopHarness({
        responses: [
          ({ harness: self }) => {
            self.abort();
            return openAiToolCall('jump_to_gene', { geneName: 'lysC' });
          },
          openAiToolCall('zoom_in', {}),
        ],
        tools: { jump_to_gene: () => ({ success: true }), zoom_in: () => ({ success: true }) },
      });

      await expect(harness.send('jump to lysC then zoom in')).rejects.toMatchObject({ name: 'AbortError' });

      expect(harness.rounds).toBe(1);
      expect(harness.toolCalls).toEqual([]);
    });

    it('stops even though endConversation() already cleared the controller', async () => {
      // abortCurrentConversation() tears the conversation state down immediately
      // so the UI unlocks; the in-flight loop must still observe the abort.
      const harness = createAgentLoopHarness({
        responses: [
          ({ harness: self }) => {
            self.chatManager.abortCurrentConversation();
            expect(self.chatManager.conversationState.abortController).toBeNull();
            return 'late response';
          },
          'second round must never run',
        ],
      });

      await expect(harness.send('do something')).rejects.toMatchObject({ name: 'AbortError' });
      expect(harness.rounds).toBe(1);
    });
  });

  describe('duplicate suppression', () => {
    it('does not run the same call with the same parameters twice', async () => {
      const harness = createAgentLoopHarness({
        responses: [
          openAiToolCall('jump_to_gene', { geneName: 'lysC' }, { id: 'a' }),
          openAiToolCall('jump_to_gene', { geneName: 'lysC' }, { id: 'b' }),
          'Already there.',
        ],
        tools: { jump_to_gene: () => ({ success: true }) },
      });

      await harness.send('jump to lysC');

      expect(harness.toolCalls.length).toBe(1);
    });
  });
});

describe('workspace evidence recovery', () => {
  const name = 'assign_task_to_agent';
  function workspaceHarness(options) {
    const harness = createAgentLoopHarness(options);
    harness.chatManager.getDelegationPeers = () =>
      ['one', 'two', 'three', 'four', 'five', 'reviews'].map(id => ({ id, name: id }));
    return harness;
  }
  const ask = agentName => openAiToolCall(name, {
    agentName, task: { type: 'workspace_question', parameters: { question: 'Report the review status.' } },
  }, { id: 'call_' + agentName });

  it('treats a terminal source outcome as evidence even when no peer has an answer', async () => {
    const harness = workspaceHarness({
      responses: [ask('reviews'), 'BUSY'],
      tools: { [name]: () => ({
        success: true, task: 'workspace_question', agent: 'reviews',
        result: { sourceStatus: 'BUSY', answer: null, terminal: true },
      }) },
    });
    expect(await harness.send('Ask the reviews agent for its status.')).toBe('BUSY');
    expect(harness.toolCalls).toHaveLength(1);
    expect(harness.requests[1].at(-1).content).toContain('Do not retry unless requested');
  });

  it.each([
    [3, false], [3, true], [5, false], [5, true],
  ])('allows one bounded summary at policy cap %i (new call %s)', async (cap, retry) => {
    const harness = workspaceHarness({
      advertisedTools: [name],
      // Cover both the normal policy cap and a higher local cap where IPC refuses the fourth request.
      config: { 'llm.maxSameToolDifferentParams': cap },
      responses: [ask('one'), ask('two'), ask('three'), ask('four'), retry ? ask('five') : 'Three reviews complete.'],
      tools: { [name]: ({ agentName }) => agentName === 'four'
        ? { success: false, errorCode: 'DELEGATION_LIMIT_REACHED', error: 'No further delegations.' }
        : { success: true, task: 'workspace_question', agent: agentName, result: 'Reviewed.' } },
    });
    const answer = await harness.send('Ask the workspace agents to report their review status.');
    expect(harness.toolCalls).toHaveLength(Math.min(cap, 4));
    expect(harness.requests[4].at(-1).content).toContain('Preserve the prior results');
    expect(harness.lastOptions.tools).toEqual([]);
    expect(answer).toContain(retry ? 'No further tools ran' : 'Three reviews complete.');
  });
});

it('copies the outbound request and complete results without extending runtime receipt data', async () => {
  const ChatDebugReport = require('../../src/renderer/modules/chat/services/ChatDebugReport');
  const LLMConfigManager = require('../../src/renderer/modules/LLMConfigManager');
  const provider = Object.create(LLMConfigManager.prototype);
  provider.fetchWithGuards = async () => ({});
  provider.checkChatRecipient = () => {};
  const harness = createAgentLoopHarness({
    config: { 'llm.enableEarlyCompletion': false },
    responses: [
      openAiToolCall('get_current_state'),
      async ({ conversationHistory, options }) => {
        await provider.requestHistoryPayload(
          '',
          { Authorization: 'transport-secret' },
          'test',
          'test',
          { messages: [...conversationHistory, { role: 'user', content: 'outbound-only' }] },
          options,
          false
        );
        return 'Done.';
      },
    ],
    tools: { get_current_state: () => ({ success: true, nested: { fourth: 'tool-only-detail' } }) },
  });
  const chat = harness.chatManager;
  chat.startConversation('chatbox');
  try {
    await harness.sendRaw('Read the current state.');
  } finally {
    chat.endConversation();
  }
  const container = document.createElement('div');
  container.innerHTML =
    '<div class="message user-message"><div class="message-content">' +
    '<div class="message-text" data-selectable-text>Read the current state.</div></div></div>';
  const copied = ChatDebugReport.build(chat, container, { contextOnly: true });
  expect(copied).toContain('outbound-only');
  expect(copied.split('Structured tool results')[1]).toContain('tool-only-detail');
  expect(copied).not.toContain('transport-secret');
  expect(JSON.stringify(chat.getRuntimeReceipt())).not.toMatch(/outbound-only|tool-only-detail|transport-secret/);
});
