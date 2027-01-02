import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const Adapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
const { createAgentLoopHarness, openAiToolCall, openAiToolCalls } = require('../helpers/agent-loop-harness');
const ToolsIntegrator = require('../../src/mcp-tools/ToolsIntegrator');
const LLMConfigManager = require('../../src/renderer/modules/LLMConfigManager');
const adapter = new Adapter(manifest, { agentSystemEnabled: true });

describe('model-facing tool contracts', () => {
  it('ranks every exact registry name first when all registry categories are enabled', () => {
    for (const { name } of manifest.tools) {
      expect(adapter.selectRelevantTools(name, {}, 1)[0]?.name, name).toBe(name);
    }
  });

  it.each([
    ['列出所有工具', 'list_available_tools'],
    ['打开项目里的ECOLI gbk文件', 'load_genome_file'],
    ['查看当前浏览器状态', 'get_current_state'],
    ['列出已加载的文件', 'get_loaded_files_list'],
    ['关闭当前视图', 'close_view'],
    ['保存当前视图', 'save_view_state'],
    ['截取当前视图', 'capture_snapshot'],
  ])('grounds the first action for %s', (query, name) => {
    expect(adapter.selectRelevantTools(query, {}, 1)[0].name).toBe(name);
  });

  it('matches Chinese gbk file-open queries in BuiltInToolsIntegration', () => {
    const BuiltInToolsIntegration = require('../../tools_registry/builtin_tools_integration');
    const integration = new BuiltInToolsIntegration();
    const matches = integration.analyzeBuiltInToolRelevance('打开项目里的ECOLI gbk文件');
    expect(matches.some(item => item.name === 'load_genome_file')).toBe(true);
  });

  it('keeps a slot for the second Chinese instruction in a two-tool budget', () => {
    const tools = adapter.selectRelevantTools('打开基因组文件，然后导出当前视图的FASTA序列', {}, 2);
    expect(tools.map(tool => tool.name)).toEqual(['load_genome_file', 'export_current_view_fasta']);
  });

  it('only teaches samples that match the tool and its advertised schema', () => {
    const tool = {
      ...manifest.toolsByName.open_new_view,
      sample_usages: [
        { user_query: 'Bad name', tool_call: 'close_view()' },
        { user_query: 'Bad argument', tool_call: 'open_new_view(invented=true)' },
        { user_query: 'Open view', tool_call: "open_new_view(title='Review')" },
      ],
    };
    const prompt = adapter.formatSampleUsages([tool]);
    expect(prompt).toContain('"title":"Review"');
    expect(prompt).not.toContain('Bad');
    for (const registered of manifest.tools) {
      for (const sample of registered.sample_usages) {
        const call = adapter.buildCanonicalSampleCall(registered, sample);
        if (!call || call.tool_name !== registered.name) continue;
        expect(adapter.validateToolCall(call.tool_name, call.parameters).errors, registered.name).toEqual([]);
      }
    }
  });

  it('uses attached schemas in native mode and supplies all fields in text mode', async () => {
    const options = { selectionLimit: 1, nativeFunctionCalling: true };
    const native = await adapter.generateDynamicSystemPrompt('capture_snapshot', {}, options);
    const text = await adapter.generateDynamicSystemPrompt(
      'capture_snapshot',
      {},
      { ...options, nativeFunctionCalling: false }
    );
    expect(native.systemPrompt).toContain('native function calling');
    expect(native.systemPrompt).not.toContain('maxImageBytes');
    expect(native.nativeTools[0].function.parameters.properties).toHaveProperty('maxImageBytes');
    expect(text.systemPrompt).toContain('"maxImageBytes"');
    expect(text.systemPrompt).toContain('"enum"');
    expect(text.systemPrompt).not.toContain('native function calling');
  });

  it('finds a specific contract after a compact inventory and respects zero matches', async () => {
    const { chatManager } = createAgentLoopHarness();
    chatManager.dynamicTools = adapter;
    chatManager.dynamicToolsEnabled = true;
    const lookup = async parameters =>
      chatManager.sanitizeResultForLLM(await chatManager.listAvailableTools(parameters), 'list_available_tools');
    const all = await lookup({});
    expect(all.inventory_note).toContain('tool_name');
    const one = await lookup({ tool_name: 'view_markdown_file' });
    expect(one.total_tools).toBe(1);
    expect(one.categories.utility.tools[0].parameters.required).toEqual(['filePath']);
    const hits = await lookup({ query: 'open_new_view', category: 'navigation' });
    expect(hits.categories.navigation.tools[0].name).toBe('open_new_view');
    expect((await lookup({ tool_name: 'undefined_tool' })).total_tools).toBe(0);
    expect((await lookup({ query: 'qzqzqzqz' })).total_tools).toBe(0);

    // Exact lookup of a registered tool blocked by scope or settings returns an actionable reason.
    chatManager.getToolAvailabilityContext = () => ({
      applicationTools: ['read_document', 'list_available_tools'],
      benchmarkMode: false,
      allowVisualTools: false,
      allowMemoryTools: false,
    });
    const blockedByScope = await lookup({ tool_name: 'get_sequence' });
    expect(blockedByScope.total_tools).toBe(0);
    expect(blockedByScope.unavailable_reason).toContain('document-tab scope');

    chatManager.getToolAvailabilityContext = () => ({
      applicationTools: null,
      benchmarkMode: false,
      allowVisualTools: false,
      allowMemoryTools: false,
      allowKnowledgeTools: false,
    });
    const blockedByKnowledgeSetting = await lookup({ tool_name: 'kb_upsert' });
    expect(blockedByKnowledgeSetting.total_tools).toBe(0);
    expect(blockedByKnowledgeSetting.unavailable_reason).toContain('Settings -> Knowledge Base');
    const blockedByMemorySetting = await lookup({ tool_name: 'remember_memory' });
    expect(blockedByMemorySetting.total_tools).toBe(0);
    expect(blockedByMemorySetting.unavailable_reason).toContain('Settings -> Memory');
  });

  it('retrieves and validates a dotted plugin using its inline contract', async () => {
    const a = new Adapter(manifest, {});
    a.setPluginManager({
      getAvailableFunctions: () => [{
        name: 'viewer.compare',
        description: 'Compare two views',
        parameters: {
          type: 'object',
          properties: { title: { type: 'string' } },
          required: ['title'],
        },
        plugin: { id: 'viewer', name: 'Viewer', version: '1.0.0' },
      }],
      pluginRegistry: {
        function: new Map([
          [
            'viewer',
            {
              functions: {
                compare: {
                  description: 'Compare two views',
                  parameters: {
                    type: 'object',
                    properties: { title: { type: 'string' } },
                    required: ['title'],
                  },
                },
              },
            },
          ],
        ]),
      },
    });
    const prompt = await a.generateDynamicSystemPrompt(
      'viewer.compare',
      {},
      { nativeFunctionCalling: true, selectionLimit: 1 }
    );
    expect(prompt.toolsUsed[0]).toBe('viewer.compare');
    expect(prompt.nativeTools.some(tool => tool.function.name === 'viewer.compare')).toBe(false);
    expect(prompt.systemPrompt).toContain('"required":["title"]');
    expect(a.validateToolCall('viewer.compare', { title: 'Review' }).valid).toBe(true);
    expect(a.validateToolCall('viewer.compare', {}).valid).toBe(false);
  });

  it('resubmits an invalid batch with field feedback and replays the actual arguments', async () => {
    const params = { filePath: '/data/notes.md', title: 'Review' };
    const bad = { name: 'view_markdown_file', parameters: { path: params.filePath } };
    const good = { name: 'view_markdown_file', parameters: params };
    const zoom = { name: 'zoom_in' };
    const harness = createAgentLoopHarness({
      registryTools: [manifest.toolsByName.view_markdown_file, manifest.toolsByName.zoom_in],
      advertisedTools: [good.name, zoom.name],
      responses: [openAiToolCalls([bad, zoom]), openAiToolCalls([good, zoom]), 'Done.'],
      tools: { view_markdown_file: () => ({ success: true }), zoom_in: () => ({ success: true }) },
    });
    harness.chatManager.currentNativeTools = [adapter.toNativeFunctionTool(manifest.toolsByName.zoom_in)];
    await harness.send('Open the Markdown file /data/notes.md with the title Review and then zoom in.');
    const notice = harness.requests[1].find(message => message.content?.includes('[Tool Protocol Repair]'));
    expect(notice.content).toContain('$.filePath is required');
    expect(notice.content).toContain('$.path is not allowed');
    expect(notice.content).toContain('batch did not execute');
    expect(harness.toolCalls).toEqual([
      { tool_name: good.name, parameters: params },
      { tool_name: zoom.name, parameters: {} },
    ]);
    const assistant = harness.history.find(message => message.tool_calls);
    expect(JSON.parse(assistant.tool_calls[0].function.arguments)).toEqual(params);
    const messages = harness.history.filter(message => message.role === 'tool');
    for (const message of messages) expect(JSON.parse(message.content).success).toBe(true);
    const google = new LLMConfigManager({}, { get: (_key, fallback) => fallback });
    const contents = google.toGoogleContents([assistant, ...messages]);
    expect(contents.at(-1).parts[1].functionResponse.response.success).toBe(true);
  });

  it('gives text-mode repairs when schemas exist but native calling is switched off', async () => {
    const harness = createAgentLoopHarness({
      registryTools: [manifest.toolsByName.open_new_view],
      advertisedTools: ['open_new_view'],
      config: { 'chatboxSettings.enableNativeFunctionCalling': false },
      responses: [openAiToolCall('open_new_view', { invented: true }), 'Done.'],
    });
    harness.chatManager.currentNativeTools = [adapter.toNativeFunctionTool(manifest.toolsByName.open_new_view)];
    await harness.send('Open a new view.');
    const notice = harness.requests[1].find(message => message.content?.includes('[Tool Protocol Repair]'));
    expect(notice.content).toContain('$.invented');
    expect(notice.content).toContain('canonical JSON');
  });

  it('preserves list results, bounds large inventories, and keeps failed results actionable', () => {
    const { chatManager } = createAgentLoopHarness();
    const list = [{ id: 'first' }, { id: 'second' }];
    expect(chatManager.sanitizeResultForLLM(list, 'list_items')).toEqual(list);
    const many = Array.from({ length: 75 }, (_, id) => ({ id }));
    const large = chatManager.sanitizeResultForLLM(many, 'list_items');
    expect(large.total).toBe(75);
    expect(large.items).toEqual(many.slice(0, 50));
    const round = [];
    chatManager.appendToolRoundToHistory(round, {
      toolsToExecute: [{ tool_name: 'list_items', tool_call_id: 'failed', parameters: {} }],
      toolResults: [{ tool: 'list_items', tool_call_id: 'failed', success: false, error: 'Missing index' }],
    });
    expect(JSON.parse(round[1].content)).toEqual({ success: false, error: 'Missing index' });
  });

  it('preserves chainable get_sequence results up to 12000 bp without truncation', () => {
    const { chatManager } = createAgentLoopHarness();
    const seq1001 = 'ACGT'.repeat(250) + 'A';
    const seq6000 = 'ACGT'.repeat(1500);
    const seq13000 = 'ACGT'.repeat(3250);

    const small = chatManager.sanitizeResultForLLM({ chromosome: 'U00096', sequence: seq1001 }, 'get_sequence');
    expect(small.sequence).toBe(seq1001);

    const medium = chatManager.sanitizeResultForLLM({ chromosome: 'U00096', sequence: seq6000 }, 'get_sequence');
    expect(medium.sequence).toBe(seq6000);

    const oversized = chatManager.sanitizeResultForLLM({ chromosome: 'U00096', sequence: seq13000 }, 'get_sequence');
    expect(oversized.sequence).toContain('...[truncated]...');
    expect(oversized.sequenceLength).toBe(13000);

    const nonChainable = chatManager.sanitizeResultForLLM({ sequence: seq1001 }, 'get_gene_details');
    expect(nonChainable.sequence).toContain('...[truncated]...');
    expect(nonChainable.sequenceLength).toBe(1001);
  });

  it('includes text-only plugin names in the constrained response format', () => {
    const manager = new LLMConfigManager({}, { get: (_key, fallback) => fallback });
    const format = manager.buildConstrainedToolResponseFormat({
      nativeFunctionCalling: false,
      constrainedToolOutput: true,
      tools: [adapter.toNativeFunctionTool(manifest.toolsByName.zoom_in)],
      selectedToolNames: ['zoom_in', 'viewer.compare'],
    });
    expect(format.json_schema.schema.properties.tool_calls.items.properties.tool_name.enum).toContain('viewer.compare');
  });

  it('honours state detail switches and counts annotations across contigs through local execution', async () => {
    const { chatManager } = createAgentLoopHarness();
    chatManager.app = { currentAnnotations: { a: [{}, {}], b: [{}] }, loadedFiles: ['demo.gbk'] };
    chatManager.getCurrentWorkingDirectory = () => '/data';
    chatManager.getVisibleTracks = () => ['genes'];
    const full = await chatManager.executeLocalTool('get_current_state', {});
    expect(full).toMatchObject({ annotationsCount: 3, visibleTracks: ['genes'], loadedFiles: ['demo.gbk'] });
    const compact = await chatManager.executeLocalTool('get_current_state', {
      include_tracks: false,
      include_data_summary: false,
    });
    expect(compact.annotationsCount).toBe(3);
    expect(compact).not.toHaveProperty('visibleTracks');
    expect(compact).not.toHaveProperty('loadedFiles');
  });

  it('publishes matching field sets and required inputs on the repaired MCP contracts', () => {
    const external = new ToolsIntegrator({}).allTools;
    for (const name of [
      'get_current_state',
      'get_genome_info',
      'capture_snapshot',
      'load_operon_file',
      'find_pathway_genes',
      'show_metabolic_pathway',
    ]) {
      const internal = adapter.toNativeFunctionTool(manifest.toolsByName[name]).function.parameters;
      const mcp = adapter.toNativeFunctionTool(external[name]).function.parameters;
      expect(Object.keys(internal.properties).sort(), name).toEqual(Object.keys(mcp.properties).sort());
      expect(internal.required, name).toEqual(mcp.required);
    }
    expect(adapter.validateToolCall('set_working_directory', { use_home_directory: true }).valid).toBe(true);
    expect(adapter.validateToolCall('set_working_directory', { use_home_directory: false }).valid).toBe(false);
  });

  it('compacts export_cloning_protocol and design_and_verify_cloning payloads under the 10KB feedback boundary', () => {
    const { chatManager } = createAgentLoopHarness();
    const transcript = chatManager.getTranscriptService();
    const utf8Bytes = str => new TextEncoder().encode(str).length;

    const oligoOrderSheet = [
      { name: 'thrABC_clone_F', sequence: 'CACGAGGCCCTTTCGTCTTCAAGAATGCGAGTGTTGAAGTTCGG', lengthNt: 44, annealingTmC: 61.1, purification: 'Standard', purpose: 'NEBuilder F' },
      { name: 'thrABC_clone_R', sequence: 'TGATAAGCTGTCAAACATGAGAATTTACTGATGATTCATCATCAATTTACGCA', lengthNt: 53, annealingTmC: 61.8, purification: 'PAGE', purpose: 'NEBuilder R' },
      { name: 'ColPCR_F', sequence: 'GGCGACACGGAAATGTTG', lengthNt: 18, annealingTmC: 59.6, purification: 'Standard', purpose: 'Colony PCR' },
      ...Array.from({ length: 12 }, (_, idx) => ({
        name: `Seq_Walk_${idx + 1}_F`,
        sequence: 'ATGCTGTCGGAATGGACGTT',
        lengthNt: 20,
        annealingTmC: 60.0,
        purification: 'Standard',
        purpose: `Sanger walk primer ${idx + 1}`,
      })),
    ];

    // 1. Wrapped export_cloning_protocol payload (as returned via ToolGateway / InternalMCPServer)
    const rawExport = {
      success: true,
      executionStatus: 'success',
      executedVia: 'ChatManager',
      _meta: { windowId: 'win_1', genomeName: 'PBR322.gb' },
      result: {
        success: true,
        constructId: 'cst_demo_1',
        constructName: 'pBR322-thrABC',
        reportTitle: 'pBR322-thrABC Report',
        constructLength: 9045,
        topology: 'circular',
        method: 'nebuilder',
        verificationStatus: 'pass',
        recommendedTaC: 64.1,
        reportFilePath: '/projects/MC/reports/pBR322-thrABC_cloning_report.md',
        gelSvgFilePath: '/projects/MC/reports/pBR322-thrABC_gel.svg',
        oligoCsvFilePath: '/projects/MC/reports/pBR322-thrABC_oligos.csv',
        openedInTab: true,
        documentId: 7,
        stoichiometry: { vectorMassNg: 50, insertMassNg: 107.4 },
        oligoCount: oligoOrderSheet.length,
        oligoOrderSheet,
        steps: Array.from({ length: 4 }, (_, i) => ({
          stepNumber: i + 1,
          title: `Step ${i + 1}`,
          reagents: Array.from({ length: 6 }, (__, j) => `Reagent ${j}: ${'detail '.repeat(25)}`),
          thermocycler: Array.from({ length: 5 }, (__, j) => `Cycle ${j}: ${'temp '.repeat(25)}`),
        })),
        gelPercentage: 1,
        gelLanes: [{ label: 'Construct', fragments: [7837, 1208], topology: 'linear', bands: new Array(20).fill({ y: 42 }) }],
        gelSvg: '<svg>' + '<rect width="10" height="10"/>'.repeat(400) + '</svg>',
        processSvg: '<svg>' + '<circle r="10"/>'.repeat(600) + '</svg>',
        markdown: '# Full Report\n' + 'Section text '.repeat(900),
        csvOligoSheet: 'Name,Sequence_5_to_3\n' + 'row,ACGT\n'.repeat(200),
      },
    };

    const exportMsg = transcript.buildToolResultMessage(
      { tool: 'export_cloning_protocol', tool_call_id: 'call_exp', success: true, parameters: {}, result: rawExport },
      'These steps are done.'
    );
    expect(utf8Bytes(exportMsg.content)).toBeLessThanOrEqual(10000);
    const parsedExport = JSON.parse(exportMsg.content);
    expect(parsedExport.payloadOmitted).toBeUndefined();
    expect(parsedExport.result.reportFilePath).toBe('/projects/MC/reports/pBR322-thrABC_cloning_report.md');
    expect(parsedExport.result.oligoCsvFilePath).toBe('/projects/MC/reports/pBR322-thrABC_oligos.csv');
    expect(parsedExport.result.constructId).toBe('cst_demo_1');
    expect(parsedExport.result.gelSvg).toBeUndefined();
    expect(parsedExport.result.processSvg).toBeUndefined();
    expect(parsedExport.result.markdown).toBeUndefined();
    expect(parsedExport.result.oligoOrderSheet.some(o => o.name === 'thrABC_clone_F')).toBe(true);

    // 2. Unsaved CSV-only export keeps csvOligoSheet
    const csvOnly = chatManager.sanitizeResultForLLM(
      { success: true, constructId: 'cst_demo_1', oligoCount: 2, csvOligoSheet: 'Name,Sequence_5_to_3\nF,ACGT' },
      'export_cloning_protocol'
    );
    expect(csvOnly.csvOligoSheet).toBe('Name,Sequence_5_to_3\nF,ACGT');

    // 3. Large wrapped design_and_verify_cloning result (> 12KB) compacts under 10KB without payloadOmitted
    const rawDesign = {
      success: true,
      executionStatus: 'success',
      executedVia: 'ChatManager',
      _meta: { windowId: 'win_1', genomeName: 'PBR322.gb' },
      result: {
        success: true,
        status: 'pass',
        constructId: 'cst_demo_1',
        constructName: 'pBR322-thrABC',
        constructLength: 9045,
        constructTopology: 'circular',
        method: 'nebuilder',
        totalIterations: 6,
        iterations: Array.from({ length: 6 }, (_, i) => ({
          iteration: i + 1,
          method: 'nebuilder',
          status: 'warn',
          diagnostics: ['HAIRPIN_3P_CRITICAL'],
          actionsTaken: ['Adjusted overlap arm length and re-evaluated thermodynamics. '.repeat(4)],
        })),
        primers: {
          forward: { sequence: 'CACGAGGCCCTTTCGTCTTCAAGAATGCGAGTGTTGAAGTTCGG', tm: 61.1, length: 44 },
          reverse: { sequence: 'TGATAAGCTGTCAAACATGAGAATTTACTGATGATTCATCATCAATTTACGCA', tm: 61.8, length: 53 },
          recommendedTa: 64.1,
        },
        verificationPrimers: {
          colonyPcrPairs: [
            {
              type: 'junction',
              name: 'Junction_5p',
              forward: { name: 'ColPCR_F', sequence: 'GGCGACACGGAAATGTTG', tm: 59.6, extraMetrics: 'x'.repeat(200) },
              reverse: { name: 'ColPCR_R', sequence: 'GATGCTATCCGGGCACTG', tm: 60.1, extraMetrics: 'x'.repeat(200) },
              expectedAmpliconBp: 588,
              emptyVectorAmpliconBp: null,
              clean: true,
            },
          ],
          sangerPrimers: Array.from({ length: 12 }, (_, i) => ({
            name: `Seq_Walk_${i + 1}_F`,
            sequence: 'ATGCTGTCGGAATGGACGTT',
            tm: 60.0,
            position: 4200 + i * 450,
            strand: '+',
            penalty: 0.5,
            extraDetails: 'detail '.repeat(40),
          })),
        },
        verification: {
          status: 'pass',
          passed: true,
          recommendedDigest: { enzymes: ['EcoRI', 'HindIII'], constructBands: [7837, 1208], emptyVectorBands: [4330, 31] },
          checks: Array.from({ length: 6 }, (_, i) => ({
            gate: `G${i + 1}`,
            name: `Gate ${i + 1}`,
            status: 'pass',
            summary: `Gate ${i + 1} passed`,
            metrics: { verboseBlob: 'm'.repeat(700) },
          })),
          diagnostics: Array.from({ length: 6 }, (_, i) => ({
            code: `WARN_${i + 1}`,
            severity: 'warn',
            gate: 'G3',
            message: `Warning ${i + 1}`,
            repairHint: 'Long repair hint '.repeat(30),
          })),
        },
      },
    };

    expect(utf8Bytes(JSON.stringify(rawDesign))).toBeGreaterThan(12000);
    const designMsg = transcript.buildToolResultMessage(
      { tool: 'design_and_verify_cloning', tool_call_id: 'call_des', success: true, parameters: {}, result: rawDesign },
      'These steps are done.'
    );
    expect(utf8Bytes(designMsg.content)).toBeLessThanOrEqual(10000);
    const parsedDesign = JSON.parse(designMsg.content);
    expect(parsedDesign.payloadOmitted).toBeUndefined();
    expect(parsedDesign.result.constructId).toBe('cst_demo_1');
    expect(parsedDesign.result.primers.forward.sequence).toBe('CACGAGGCCCTTTCGTCTTCAAGAATGCGAGTGTTGAAGTTCGG');
    expect(parsedDesign.result.verification.passed).toBe(true);
    expect(parsedDesign.result.verification.recommendedDigest.enzymes).toEqual(['EcoRI', 'HindIII']);
    expect(parsedDesign.result.verificationPrimers.colonyPcrPairs[0].expectedAmpliconBp).toBe(588);

    // 4. Small design_and_verify_cloning payload passes through untouched
    const smallDesign = { success: true, constructId: 'cst_small', verification: { passed: true, checks: [{ gate: 'G1', metrics: { bp: 500 } }] } };
    expect(chatManager.sanitizeResultForLLM(smallDesign, 'design_and_verify_cloning')).toEqual(smallDesign);
  });
});
