import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const {
  collectLlmPolicyNames,
  KNOWN_EXCEPTIONS,
  validateToolAliases,
  validateToolRegistryConsistency,
} = require('../../scripts/validate-tool-registry-consistency');

describe('tool registry consistency validation', () => {
  it('keeps registry surfaces aligned except for documented legacy exceptions', async () => {
    const report = await validateToolRegistryConsistency();

    expect(report.success).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.comparisons['LLMContextService.shouldAllowToolExecution'].checked).toBe(
      collectLlmPolicyNames().length
    );
    expect(collectLlmPolicyNames()).toContain('load_genome_file');
    expect(collectLlmPolicyNames().length).toBeGreaterThan(190);
    expect(report.comparisons['LLMContextService.shouldAllowToolExecution'].staleExceptions).toEqual([]);
    expect(report.comparisons['LLMContextService.shouldAllowToolExecution'].allowedExceptions).not.toContain(
      'utility_download_internet_file'
    );
    expect(report.counts.registryTools).toBeGreaterThanOrEqual(178);
    expect(report.comparisons['ToolNames.js'].allowedExceptions).toEqual(KNOWN_EXCEPTIONS.toolNamesMissingRegistry);
    expect(report.comparisons['src/mcp-tools schemas'].allowedExceptions).toEqual(KNOWN_EXCEPTIONS.mcpMissingRegistry);
    expect(report.comparisons.builtInToolsMap.allowedExceptions).not.toContain('find_gene');
    expect(report.comparisons['src/mcp-tools schemas'].allowedExceptions).not.toContain('find_gene');

    // Bidirectional checks added to prevent silent omissions on new tools
    expect(report.comparisons['registryTools -> ToolCapabilityPolicy'].missing).toEqual([]);
    expect(report.comparisons['registryTools -> ToolNames.js'].missing).toEqual([]);
    expect(report.comparisons['registryTools metadata'].missingDescription).toEqual([]);
    expect(report.comparisons['registryTools metadata'].missingKeywords).toEqual([]);
    expect(report.comparisons['registryTools metadata'].mismatchedFileNames).toEqual([]);
    expect(report.comparisons['registryTools metadata'].mismatchedCategories).toEqual([]);
    expect(report.comparisons['chatboxLocalTools <-> WINDOW_ROUTING_EXCLUDED'].onlyInChatboxLocal).toEqual([]);
    expect(report.comparisons['chatboxLocalTools <-> WINDOW_ROUTING_EXCLUDED'].onlyInWindowExcluded).toEqual([]);
    expect(report.comparisons['src/mcp-tools -> YAML surfaces'].violations).toEqual([]);
    expect(report.comparisons['generatedManifest'].fresh).toBe(true);
  });

  it('enforces YAML surfaces and manifest-backed schema derivation in ToolsIntegrator', () => {
    const ToolsIntegrator = require('../../src/mcp-tools/ToolsIntegrator');
    const integrator = new ToolsIntegrator({});

    // deriveToolFromManifest derives a valid MCP inputSchema directly from the YAML manifest
    const derived = integrator.deriveToolFromManifest('get_sequence');
    expect(derived).toEqual(
      expect.objectContaining({
        name: 'get_sequence',
        inputSchema: expect.objectContaining({ type: 'object', properties: expect.any(Object) }),
      })
    );

    // Explicitly verify surface filtering + mcp_auto_expose on a synthetic manifest
    integrator.registryManifest = {
      toolsByName: {
        ...integrator.registryManifest.toolsByName,
        navigate_to_position: { name: 'navigate_to_position', surfaces: ['chatbox'] },
        synthetic_manifest_tool: {
          name: 'synthetic_manifest_tool',
          description: 'Derived from YAML manifest',
          mcp_auto_expose: true,
          surfaces: ['chatbox', 'mcp'],
          parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
        },
      },
    };
    integrator.manifestDelegatedTools.clear();
    const combined = integrator.combineAllTools();
    expect(combined.navigate_to_position).toBeUndefined();
    expect(combined.synthetic_manifest_tool).toEqual(
      expect.objectContaining({
        name: 'synthetic_manifest_tool',
        description: 'Derived from YAML manifest',
      })
    );
    expect(integrator.manifestDelegatedTools.has('synthetic_manifest_tool')).toBe(true);
  });

  it('resolves service handlers deterministically via ToolExecutionService.ToolHandlerRegistry', async () => {
    const ToolExecutionService = require('../../src/renderer/modules/chat/services/ToolExecutionService');
    const registry = new ToolExecutionService.ToolHandlerRegistry();
    const calls = [];
    registry
      .registerService('primary', () => ({ demoTool: p => (calls.push(['primary', p]), { ok: 1 }) }), n =>
        n.replace(/_([a-z])/g, (_, c) => c.toUpperCase())
      )
      .registerService('fallback', () => ({ demoTool: p => (calls.push(['fallback', p]), { ok: 2 }) }), n =>
        n.replace(/_([a-z])/g, (_, c) => c.toUpperCase())
      );

    expect(registry.listServices()).toEqual(['primary', 'fallback']);
    const resolved = await registry.resolve('demo_tool', {});
    expect(resolved.serviceName).toBe('primary');
    expect(await resolved.invoke({ x: 42 })).toEqual({ ok: 1 });
    expect(calls).toEqual([['primary', { x: 42 }]]);
    expect(await registry.resolve('nonexistent_tool', {})).toBeNull();
  });

  it('registers all manifest tools and aliases into FunctionCallsOrganizer via snapshot', () => {
    const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
    const FunctionCallsOrganizer = require('../../src/renderer/modules/FunctionCallsOrganizer');
    const organizer = new FunctionCallsOrganizer({ app: {} });
    organizer.registerToolRegistrySnapshot(manifest);

    for (const tool of manifest.tools) {
      expect(organizer.functionToCategory.has(tool.name), `Missing tool in organizer: ${tool.name}`).toBe(true);
    }
    for (const alias of Object.keys(manifest.aliases || {})) {
      expect(organizer.functionToCategory.has(alias), `Missing alias in organizer: ${alias}`).toBe(true);
    }
  });

  it('classifies pure read-only computational and inspection tools as read-only', () => {
    const { isReadOnlyToolName } = require('../../src/shared/tool-side-effects');
    for (const name of [
      'calc_region_gc',
      'assess_annotation_quality',
      'blast_list_databases',
      'blast_detect_sequence_type',
      'blast_validate_database',
      'blast_get_installation_status',
      'predict_promoter',
      'validate_plugin',
      'compare_genomes',
    ]) {
      expect(isReadOnlyToolName(name), `${name} should be read-only`).toBe(true);
    }
  });

  it('classifies action-list commands as UI changes rather than pure inspection', () => {
    const { isReadOnlyToolName, getExplicitToolEffect } = require('../../src/shared/tool-side-effects');
    for (const name of ['show_action_list', 'action_show_action_list', 'open_action_topic']) {
      expect(getExplicitToolEffect(name)).toBe('ui');
      expect(isReadOnlyToolName(name)).toBe(false);
    }
  });

  it('recalls YAML tools from their own sample_usages queries (regression guard)', () => {
    const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
    const DynamicToolsSnapshotAdapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
    const adapter = new DynamicToolsSnapshotAdapter(manifest, {});

    // Known indirect sample phrasing where the query intentionally omits the tool's domain noun.
    const knownIndirectSamples = new Set(['coordinate_task', 'get_sequence', 'get_skill']);
    const missed = [];
    for (const tool of manifest.tools) {
      const sample = (tool.sample_usages || []).find(s => s && typeof s.user_query === 'string' && s.user_query.trim());
      if (!sample || knownIndirectSamples.has(tool.name)) continue;
      const selected = adapter.selectRelevantTools(sample.user_query, { agentSystemEnabled: true }, 15);
      if (!selected.some(t => t.name === tool.name)) {
        missed.push({ tool: tool.name, query: sample.user_query });
      }
    }
    expect(missed).toEqual([]);
  });

  it('recalls annotation changeset and research tools through DynamicToolsSnapshotAdapter', () => {
    const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
    const DynamicToolsSnapshotAdapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
    const adapter = new DynamicToolsSnapshotAdapter(manifest, {});

    const queries = [
      ['create annotation changeset', 'create_annotation_changeset'],
      ['启动注释研究', 'start_annotation_research'],
      ['rollback annotation changeset', 'rollback_annotation_changeset'],
      ['列出注释变更集', 'list_annotation_changesets'],
    ];

    for (const [query, expectedTool] of queries) {
      const selected = adapter.selectRelevantTools(query, {}, 12);
      expect(selected.map(t => t.name)).toContain(expectedTool);
    }
  });

  it('requires aliases to resolve to one canonical target across YAML and runtime', () => {
    const tools = [
      { name: 'first_tool', aliases: ['compatible', 'duplicate'] },
      { name: 'second_tool', aliases: ['duplicate'] },
    ];
    const { aliases, errors } = validateToolAliases(tools, {
      compatible: 'first_tool',
      duplicate: 'second_tool',
      first_tool: 'second_tool',
      broken: 'missing_tool',
      chained: 'compatible',
      constructor: 'first_tool',
    });

    expect(aliases.get('compatible')).toBe('first_tool');
    expect(errors).toEqual([
      expect.objectContaining({ alias: 'duplicate', existingTarget: 'first_tool', target: 'second_tool' }),
      expect.objectContaining({ alias: 'duplicate', existingTarget: 'first_tool', target: 'second_tool' }),
      expect.objectContaining({ alias: 'first_tool', message: expect.stringContaining('shadows') }),
      expect.objectContaining({ alias: 'broken', message: expect.stringContaining('missing') }),
      expect.objectContaining({ alias: 'chained', message: expect.stringContaining('missing') }),
      expect.objectContaining({ alias: 'constructor', message: expect.stringContaining('Invalid') }),
    ]);
  });

  it('publishes the same download destination contract through the registry and MCP', () => {
    const UtilityTools = require('../../src/mcp-tools/utility/UtilityTools');
    const ToolExecutionService = require('../../src/renderer/modules/chat/services/ToolExecutionService');
    const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
    const canonicalName = 'download_internet_file';
    const alias = 'utility_download_internet_file';
    const registered = manifest.tools.find(tool => tool.name === canonicalName);
    const mcp = new UtilityTools({}).tools[canonicalName];

    expect(registered.aliases).toContain(alias);
    expect(ToolExecutionService.legacyAliases[alias]).toBe(canonicalName);
    const destinationDescription = registered.parameters.properties.destinationPath.description;
    expect(destinationDescription).toContain('current working directory');
    expect(mcp.parameters.properties.destinationPath.description).toBe(destinationDescription);
  });
});
