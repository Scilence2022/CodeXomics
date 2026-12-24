import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';

const require = createRequire(import.meta.url);
const DynamicToolsSnapshotAdapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter.js');

function createTool(name, description, keywords = []) {
  return {
    name,
    description,
    keywords,
    category: 'analysis',
    priority: 1,
    isBuiltIn: true,
  };
}

function createAdapter() {
  const tools = [
    createTool('load_genome_file', 'Load a genome file', ['load genome']),
    createTool('get_current_state', 'Get the current browser state', ['current state']),
    createTool('design_primers', 'Design PCR primers for a target sequence', ['design primers', 'primer design']),
    createTool('run_blast_search', 'Run a BLAST sequence similarity search', ['blast search', 'run blast']),
    createTool('blast_sequence_from_region', 'Run BLAST on a loaded genomic region', [
      'blast_sequence_from_region',
      'region blast',
      'genomic region',
      'coordinates',
    ]),
    ...Array.from({ length: 20 }, (_, index) =>
      createTool(`unrelated_tool_${index}`, `Unrelated capability number ${index}`)
    ),
  ];

  return new DynamicToolsSnapshotAdapter(
    {
      tools,
      builtInTools: tools.map(tool => ({ name: tool.name, category: tool.category, priority: tool.priority })),
      categories: { categories: {} },
      counts: { tools: tools.length, builtInTools: tools.length },
    },
    { agentSystemEnabled: false }
  );
}

describe('DynamicToolsSnapshotAdapter relevance selection', () => {
  it('merges duplicate registry definitions and keeps the richer parameter schema', () => {
    const adapter = new DynamicToolsSnapshotAdapter(
      {
        tools: [
          {
            name: 'load_genome_file',
            description: 'Load a genome file',
            parameters: {
              type: 'object',
              properties: { filePath: { type: 'string', required: true } },
            },
          },
          {
            name: 'load_genome_file',
            description: 'Window-aware loader',
            parameters: { type: 'object', properties: { clientId: { type: 'string' } } },
          },
        ],
      },
      { agentSystemEnabled: false }
    );

    expect(adapter.snapshot.tools).toHaveLength(1);
    const schema = adapter.toNativeFunctionTool(adapter.toolsByName.get('load_genome_file')).function.parameters;
    expect(Object.keys(schema.properties)).toEqual(expect.arrayContaining(['filePath', 'clientId']));
    expect(schema.required).toContain('filePath');
  });

  it('returns no fallback tools from selectRelevantTools when the prompt has no relevance matches', () => {
    const adapter = createAdapter();
    const selected = adapter.selectRelevantTools('tell me a joke');

    expect(selected).toEqual([]);
  });

  it('always includes resident tools and conditionally required tools in generateDynamicSystemPrompt', async () => {
    const tools = [
      { ...createTool('get_current_state', 'Get the current browser state', ['current state']), resident: true },
      createTool('design_primers', 'Design PCR primers for a target sequence', ['design primers']),
      createTool('list_skills', 'List available skills', ['skills']),
      createTool('get_skill', 'Load a skill workflow', ['skill']),
      createTool('compare_genomes', 'Compare genomes', ['compare']),
      createTool('run_on_tabs', 'Run on tabs', ['tabs']),
      createTool('list_genome_tabs', 'List genome tabs', ['tabs']),
      createTool('assign_task_to_agent', 'Assign task to agent', ['agent']),
      createTool('get_agent_status', 'Get agent status', ['agent']),
    ];
    const adapter = new DynamicToolsSnapshotAdapter(
      {
        tools,
        builtInTools: tools.map(tool => ({ name: tool.name, category: tool.category, priority: tool.priority })),
        categories: { categories: {} },
        counts: { tools: tools.length, builtInTools: tools.length },
      },
      { agentSystemEnabled: false }
    );

    // Zero-match prompt gets only resident tools (no fallback)
    const unmatched = await adapter.generateDynamicSystemPrompt('tell me a joke', {}, { selectionLimit: 4 });
    expect(unmatched.toolsUsed).toEqual(['get_current_state']);

    // Matched prompt keeps selectionLimit for relevant tools and appends resident + conditional required tools
    const matched = await adapter.generateDynamicSystemPrompt(
      'please design primers',
      {
        agentSystemEnabled: true,
        hasWorkspacePeers: true,
        isWorkspaceChat: true,
        workspaceScope: { mode: 'all', windowIds: ['w1', 'w2'] },
        workspaceWindows: [
          { windowId: 'w1', genomeName: 'G1' },
          { windowId: 'w2', genomeName: 'G2' },
        ],
      },
      { selectionLimit: 1, includeSkills: true }
    );
    expect(matched.toolsUsed).toEqual(
      expect.arrayContaining([
        'design_primers',
        'get_current_state',
        'compare_genomes',
        'run_on_tabs',
        'list_genome_tabs',
        'list_skills',
        'get_skill',
        'assign_task_to_agent',
        'get_agent_status',
      ])
    );
    expect(new Set(matched.toolsUsed).size).toBe(matched.toolsUsed.length);
  });

  describe('resident tools from the shipped manifest', () => {
    const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
    const adapter = new DynamicToolsSnapshotAdapter(manifest, {});
    const globalTools = ['get_working_directory', 'list_available_tools'];
    const genomeTools = [
      'get_current_state',
      'get_genome_info',
      'get_sequence',
      'find_gene_by_name',
      'get_viewer_layout',
    ];
    const doc = { windowId: 'd', documentKind: 'citation' };
    const first = { windowId: 'a', genomeName: 'a.gbk' };
    const second = { windowId: 'b', genomeName: 'b.gbk' };
    const multiTools = ['compare_genomes', 'run_on_tabs', 'list_genome_tabs'];

    it.each([
      ['empty', {}, []],
      ['empty tab', { workspaceWindows: [{ windowId: 'blank', genomeName: null }] }, []],
      ['vision', { allowVisualTools: true }, ['observe_ui']],
      ['standalone genome', { hasData: true }, genomeTools],
      ['vision with genome', { hasData: true, allowVisualTools: true }, [...genomeTools, 'observe_ui']],
      [
        'document',
        {
          applicationTools: [...globalTools, 'read_document'],
          allowVisualTools: true,
          activeWindowId: 'd',
          workspaceScope: { mode: 'active' },
          workspaceWindows: [first, doc],
        },
        ['read_document'],
      ],
      ['mixed', { workspaceWindows: [first, doc], workspaceScope: { mode: 'all' } }, [...genomeTools, 'read_document']],
      [
        'active only',
        {
          workspaceWindows: [first, second, doc],
          workspaceScope: { mode: 'active' },
          activeWindowId: 'a',
        },
        genomeTools,
      ],
      [
        'selected genomes',
        {
          workspaceWindows: [first, second, doc],
          workspaceScope: { mode: 'selected', windowIds: ['a', 'b'] },
        },
        [...genomeTools, ...multiTools],
      ],
      [
        'all',
        {
          workspaceWindows: [first, second, doc],
          workspaceScope: { mode: 'all' },
        },
        [...genomeTools, ...multiTools, 'read_document'],
      ],
    ])('selects only applicable tools for a follow-up in %s', async (_, context, extra) => {
      const result = await adapter.generateDynamicSystemPrompt('继续', context, { nativeFunctionCalling: true });
      expect(adapter.getResidentToolNames().sort()).toEqual(globalTools);
      expect([...result.toolsUsed].sort()).toEqual([...globalTools, ...extra].sort());
      expect(result.nativeTools.map(tool => tool.function.name)).toEqual(result.toolsUsed);
      expect(result.multiGenomeMode).toBe(extra.includes('compare_genomes'));
      expect(result.systemPrompt.includes('Multi-Genome Rules')).toBe(result.multiGenomeMode);
      const reader = result.nativeTools.find(tool => tool.function.name === 'read_document');
      if (reader) expect(reader.function.parameters.properties).not.toHaveProperty('windowId');
    });

    it('reserves the ranked limit for additional tools even if a resident ranks first', async () => {
      const query = 'get_working_directory then capture_snapshot';
      const result = await adapter.generateDynamicSystemPrompt(query, {}, { selectionLimit: 1 });
      expect(result.toolsUsed).toEqual(['capture_snapshot', ...globalTools]);
    });

    it('retains the memory read for implicit recall without making writes resident', async () => {
      const enabled = await adapter.generateDynamicSystemPrompt('按我上次的偏好来', { allowMemoryTools: true });
      expect(enabled.toolsUsed).toEqual([...globalTools, 'recall_memory']);
      const disabled = await adapter.generateDynamicSystemPrompt('recall_memory', { allowMemoryTools: false });
      expect(disabled.toolsUsed).not.toContain('recall_memory');
    });

    it('selects memory and knowledge tools independently', async () => {
      const query = 'recall_memory kb_search kb_get kb_upsert kb_archive';
      const memory = await adapter.generateDynamicSystemPrompt(query, {
        allowMemoryTools: true,
        allowKnowledgeTools: false,
      });
      expect(memory.toolsUsed).toContain('recall_memory');
      expect(memory.toolsUsed.join(' ')).not.toMatch(/kb_(search|get|upsert|archive)/);
      const knowledge = await adapter.generateDynamicSystemPrompt(query, {
        allowMemoryTools: false,
        allowKnowledgeTools: true,
      });
      expect(knowledge.toolsUsed).toContain('kb_search');
      expect(knowledge.toolsUsed.join(' ')).not.toMatch(/remember_memory|forget_memory|recall_memory/);
    });

    it('omits gated tools from benchmark text, native schemas and metadata even on exact matches', async () => {
      const result = await adapter.generateDynamicSystemPrompt(
        'observe_ui interact_ui remember_memory forget_memory recall_memory list_skills get_skill',
        { benchmarkMode: true, allowVisualTools: true, allowMemoryTools: true },
        { includeSkills: true }
      );
      const gated = /observe_ui|interact_ui|remember_memory|forget_memory|recall_memory|list_skills|get_skill/;
      expect(result.systemPrompt).not.toMatch(gated);
      expect(result.toolsUsed.join(' ')).not.toMatch(gated);
      expect(result.nativeTools.map(tool => tool.function.name).join(' ')).not.toMatch(gated);
    });
  });

  it('selects different relevant tools for different prompts', () => {
    const adapter = createAdapter();
    const primerTools = adapter.selectRelevantTools('please design primers for this sequence');
    const blastTools = adapter.selectRelevantTools('run a blast search for this sequence');

    expect(primerTools.map(tool => tool.name)).toContain('design_primers');
    expect(primerTools.map(tool => tool.name)).not.toContain('run_blast_search');
    expect(blastTools.map(tool => tool.name)).toContain('run_blast_search');
    expect(blastTools.map(tool => tool.name)).not.toContain('design_primers');
  });

  it('emits native schemas and rejects invalid arguments before execution', async () => {
    const tool = {
      ...createTool('compute_gc', 'Compute GC content for a sequence', ['compute gc']),
      parameters: {
        type: 'object',
        properties: { sequence: { type: 'string', minLength: 1 } },
        required: ['sequence'],
      },
    };
    const adapter = new DynamicToolsSnapshotAdapter(
      {
        tools: [tool],
        builtInTools: [{ name: tool.name, category: tool.category, priority: tool.priority }],
        categories: { categories: {} },
        counts: { tools: 1, builtInTools: 1 },
      },
      { agentSystemEnabled: false }
    );

    const prompt = await adapter.generateDynamicSystemPrompt('compute GC for this sequence', {}, { selectionLimit: 8 });
    expect(prompt.nativeTools[0]).toMatchObject({
      type: 'function',
      function: { name: 'compute_gc' },
    });
    expect(adapter.validateToolCall('compute_gc', {})).toMatchObject({ valid: false });
    expect(adapter.validateToolCall('compute_gc', { sequence: 'ATGC' })).toMatchObject({ valid: true });
    expect(adapter.validateToolCall('compute_gc', { sequence: 'ATGC', invented: true })).toMatchObject({
      valid: false,
    });
  });

  it('enforces parent constraints together with anyOf branches', () => {
    const tool = {
      ...createTool('toggle_track', 'Change track visibility', ['toggle track']),
      parameters: {
        type: 'object',
        properties: {
          track_name: { type: 'string', enum: ['genes', 'gc_content'] },
          visible: { type: 'boolean' },
          action: { type: 'string', enum: ['toggle'] },
        },
        required: ['track_name'],
        anyOf: [{ required: ['track_name', 'visible'] }, { required: ['track_name', 'action'] }],
      },
    };
    const adapter = new DynamicToolsSnapshotAdapter({ tools: [tool] }, { agentSystemEnabled: false });

    expect(adapter.validateToolCall('toggle_track', { track_name: 'genes', visible: false }).valid).toBe(true);
    expect(adapter.validateToolCall('toggle_track', { track_name: 'genes', action: 'toggle' }).valid).toBe(true);
    expect(adapter.validateToolCall('toggle_track', { track_name: 'genes' }).valid).toBe(false);
    expect(adapter.validateToolCall('toggle_track', { track_name: 'genes', action: 'hide' }).valid).toBe(false);
    expect(adapter.validateToolCall('toggle_track', { trackName: 'genes', visible: false }).valid).toBe(false);
  });

  it('requires oneOf arguments to match exactly one branch', () => {
    const tool = {
      ...createTool('search_interpro_entry', 'Search InterPro', ['search interpro']),
      parameters: {
        type: 'object',
        properties: {
          search_term: { type: 'string', minLength: 1 },
          search_terms: { type: 'array', items: { type: 'string' }, minItems: 1 },
        },
        oneOf: [{ required: ['search_term'] }, { required: ['search_terms'] }],
        additionalProperties: false,
      },
    };
    const adapter = new DynamicToolsSnapshotAdapter({ tools: [tool] }, { agentSystemEnabled: false });

    expect(adapter.validateToolCall('search_interpro_entry', { search_term: 'kinase' }).valid).toBe(true);
    expect(adapter.validateToolCall('search_interpro_entry', { search_terms: ['kinase'] }).valid).toBe(true);
    expect(
      adapter.validateToolCall('search_interpro_entry', {
        search_term: 'kinase',
        search_terms: ['kinase'],
      }).valid
    ).toBe(false);
    expect(adapter.validateToolCall('search_interpro_entry', {}).valid).toBe(false);
  });

  it('keeps an explicit gene-selection request focused on select_gene', () => {
    const tools = [
      createTool('select_gene', 'Select and highlight a gene', ['select', 'highlight', 'gene']),
      createTool('find_gene_by_name', 'Find a gene by name or locus tag', ['find', 'search', 'gene']),
      createTool('jump_to_gene', 'Navigate to a gene', ['jump', 'navigate', 'gene']),
      createTool('load_genome_file', 'Load a genome file', ['load genome']),
      createTool('get_current_state', 'Get the current browser state', ['current state']),
    ];
    const adapter = new DynamicToolsSnapshotAdapter(
      {
        tools,
        builtInTools: tools.map(tool => ({ name: tool.name, category: tool.category, priority: tool.priority })),
        categories: { categories: {} },
        counts: { tools: tools.length, builtInTools: tools.length },
      },
      { agentSystemEnabled: false }
    );

    const selectedNames = adapter.selectRelevantTools('select lysC gene').map(tool => tool.name);

    expect(selectedNames).toContain('select_gene');
    expect(selectedNames).not.toContain('find_gene_by_name');
    expect(selectedNames).not.toContain('jump_to_gene');
    expect(selectedNames).not.toContain('load_genome_file');

    const themeNames = adapter.selectRelevantTools('select dark theme').map(tool => tool.name);
    expect(themeNames).not.toContain('select_gene');

    for (const nonGeneRequest of ['select dark mode', 'select blue color', 'select all primers']) {
      expect(adapter.selectRelevantTools(nonGeneRequest).map(tool => tool.name)).not.toContain('select_gene');
    }

    const modelForGene = adapter.selectRelevantTools('select a model for this gene').map(tool => tool.name);
    expect(modelForGene).not.toContain('select_gene');
  });

  it('selects select_gene for the exact lysC request against the generated registry', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'tools_registry/generated/tool-registry-manifest.json'), 'utf8')
    );
    const adapter = new DynamicToolsSnapshotAdapter(manifest, { agentSystemEnabled: false });

    const selectedNames = adapter.selectRelevantTools('select lysC gene').map(tool => tool.name);

    expect(selectedNames).toContain('select_gene');
    expect(selectedNames).not.toContain('find_gene_by_name');
    expect(selectedNames).not.toContain('jump_to_gene');
    expect(selectedNames).not.toContain('zoom_to_gene');

    const shorthandNames = adapter.selectRelevantTools('select lysC').map(tool => tool.name);
    expect(shorthandNames).toContain('select_gene');
    expect(shorthandNames).not.toContain('find_gene_by_name');

    const pluralNames = adapter.selectRelevantTools('select all genes').map(tool => tool.name);
    expect(pluralNames).not.toContain('select_gene');
  });

  it('renders mixed YAML samples as canonical JSON tool calls', () => {
    const adapter = createAdapter();
    const tool = {
      ...createTool('select_gene', 'Select a gene', ['select gene']),
      parameters: {
        type: 'object',
        properties: {
          geneName: { type: 'string', examples: ['lacZ'] },
        },
        required: ['geneName'],
      },
      sample_usages: [
        {
          user_query: 'select lysC gene',
          tool_call: "select_gene(geneName='lysC')",
        },
      ],
    };

    const rendered = adapter.formatSampleUsages([tool]);

    expect(rendered).toContain('{"tool_name":"select_gene","parameters":{"geneName":"lysC"}}');
    expect(rendered).not.toContain('select_gene(geneName=');
    expect(rendered).not.toContain('"geneName":"lacZ"');
  });

  it('canonicalizes nested Python-like sample arguments without inventing placeholders', () => {
    const adapter = createAdapter();
    const rendered = adapter.formatSampleUsages([
      {
        ...createTool('set_track_settings', 'Set track settings', ['track settings']),
        parameters: { type: 'object', properties: { track_type: { type: 'string' }, settings: { type: 'object' } } },
        sample_usages: [
          {
            user_query: 'make the genes track taller',
            tool_call: "set_track_settings(track_type='genes', settings={'height': 150})",
          },
        ],
      },
    ]);

    expect(rendered).toContain(
      '{"tool_name":"set_track_settings","parameters":{"track_type":"genes","settings":{"height":150}}}'
    );
    expect(rendered).not.toContain('<track_type>');
  });

  it('selects the region BLAST tool for coordinate-based BLAST prompts', () => {
    const adapter = createAdapter();
    const selected = adapter.selectRelevantTools(
      'Run BLAST for the current genomic region from 100000 to 100400 against the nt database using blast_sequence_from_region.'
    );

    expect(selected.map(tool => tool.name)).toContain('blast_sequence_from_region');
  });

  it('selects connected MCP tools and includes them in the dynamic prompt', async () => {
    const registryTools = [
      createTool('load_genome_file', 'Load a genome file', ['load genome']),
      createTool('get_current_state', 'Get the current browser state', ['current state']),
    ];
    const adapter = new DynamicToolsSnapshotAdapter(
      {
        tools: registryTools,
        builtInTools: registryTools.map(tool => ({
          name: tool.name,
          category: tool.category,
          priority: tool.priority,
        })),
        categories: { categories: {} },
        counts: { tools: registryTools.length, builtInTools: registryTools.length },
      },
      {
        agentSystemEnabled: false,
        mcpServerManager: {
          getAllAvailableTools: () => [
            {
              name: 'deep-gene-research',
              description: 'Perform Deep Gene Research and produce report URLs for a selected gene.',
              inputSchema: {
                type: 'object',
                properties: {
                  gene: { type: 'string', description: 'Gene symbol or locus tag' },
                  organism: { type: 'string', description: 'Organism name' },
                },
                required: ['gene'],
              },
              serverId: 'deep-gene-research',
              serverName: 'Deep Gene Research',
              serverCategory: 'research',
              protocol: 'streamable-http',
            },
          ],
        },
      }
    );

    const query = 'Please perform a Deep Gene Research of thrA gene in Escherichia coli.';
    const selected = adapter.selectRelevantTools(query);
    const selectedNames = selected.map(tool => tool.name);

    expect(selectedNames).toContain('deep-gene-research');

    const promptData = await adapter.generateDynamicSystemPrompt(query, {});
    expect(promptData.systemPrompt).toContain('## MCP Server Tools');
    expect(promptData.systemPrompt).toContain('deep-gene-research');
    expect(promptData.mcpToolsIncluded).toBe(1);

    const allTools = await adapter.getAllTools();
    expect(allTools.map(tool => tool.name)).toContain('deep-gene-research');
  });

  it('advertises the known Deep Gene Research MCP tool when the server is connected but discovery is empty', () => {
    const registryTools = [
      createTool('load_genome_file', 'Load a genome file', ['load genome']),
      createTool('get_current_state', 'Get the current browser state', ['current state']),
    ];
    const adapter = new DynamicToolsSnapshotAdapter(
      {
        tools: registryTools,
        builtInTools: registryTools.map(tool => ({
          name: tool.name,
          category: tool.category,
          priority: tool.priority,
        })),
        categories: { categories: {} },
        counts: { tools: registryTools.length, builtInTools: registryTools.length },
      },
      {
        agentSystemEnabled: false,
        mcpServerManager: {
          getAllAvailableTools: () => [],
          getServerStatus: () => [
            {
              id: 'deep-gene-research',
              name: 'Deep Gene Research',
              category: 'research',
              protocol: 'streamable-http',
              connected: true,
              toolCount: 0,
            },
          ],
        },
      }
    );

    const selected = adapter.selectRelevantTools('Deep Gene Research thrA in Escherichia coli');
    const deepGeneTool = selected.find(tool => tool.name === 'deep-gene-research');

    expect(deepGeneTool).toBeTruthy();
    expect(deepGeneTool.source).toBe('mcp');
    expect(deepGeneTool.parameters.properties.geneSymbol).toBeTruthy();
    expect(deepGeneTool.parameters.properties.organism).toBeTruthy();
  });
});

it('advertises both skill tools once when an index accompanies a narrow selection', async () => {
  const adapter = new DynamicToolsSnapshotAdapter(
    require('../../tools_registry/generated/tool-registry-manifest.json')
  );
  const result = await adapter.generateDynamicSystemPrompt(
    'zoom in',
    {},
    {
      selectionLimit: 1,
      nativeFunctionCalling: true,
      includeSkills: true,
    }
  );
  for (const name of ['get_skill', 'list_skills']) {
    expect(result.nativeTools.filter(tool => tool.function.name === name)).toHaveLength(1);
  }
});
