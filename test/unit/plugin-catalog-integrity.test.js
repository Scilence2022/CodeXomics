import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const Adapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
const Bridge = require('../../tools_registry/plugin_tools_bridge');
const Integrator = require('../../src/renderer/modules/PluginFunctionCallsIntegrator');
const Organizer = require('../../src/renderer/modules/FunctionCallsOrganizer');
const ChatManager = require('../../src/renderer/modules/ChatManager');
const ToolExecutionService = require('../../src/renderer/modules/chat/services/ToolExecutionService');

function fixture() {
  const ready = { enabled: true };
  const blocked = { enabled: true, codeExecutionBlocked: true };
  const omitted = { enabled: true, functions: { marker: { description: 'Manifest declaration only' } } };
  const schema = { type: 'object', properties: { label: { type: 'string' } }, required: ['label'] };
  const definitions = [
    {
      name: 'ready.marker',
      description: 'Placeholder display',
      parameters: schema,
      plugin: { id: 'ready', name: 'Ready', version: '1' },
    },
    {
      name: 'blocked.marker',
      description: 'Blocked',
      parameters: schema,
      plugin: { id: 'blocked', name: 'Blocked', version: '1' },
    },
  ];
  const manager = {
    pluginRegistry: {
      utility: new Map([
        ['ready', ready],
        ['blocked', blocked],
        ['omitted', omitted],
      ]),
    },
    getAvailableFunctions: () => definitions,
    executeFunctionByName: vi.fn(async () => ({ success: true, marker: 'private-result-placeholder' })),
  };
  const mcp = [];
  const chat = {
    app: {},
    pluginManager: manager,
    mcpServerManager: {
      getAllAvailableTools: () => mcp,
      executeToolOnServer: vi.fn(),
    },
  };
  const adapter = new Adapter({ tools: [], categories: { categories: {} }, builtInTools: [] }, chat);
  chat.dynamicTools = adapter;
  adapter.setPluginManager(manager);
  const bridge = new Bridge();
  bridge.setPluginManager(manager);
  const integrator = new Integrator(chat, manager);
  chat.pluginFunctionCallsIntegrator = integrator;
  const organizer = new Organizer(chat);
  organizer.registerPluginTools(manager);
  return { manager, ready, blocked, definitions, schema, adapter, bridge, integrator, organizer, mcp, chat };
}

describe('plugin metadata catalog integrity', () => {
  it('uses the current eligible runtime metadata, never manifest-only declarations or inferred aliases', async () => {
    const { manager, ready, definitions, schema, adapter, bridge, integrator, organizer } = fixture();
    for (const tools of [adapter.collectPluginTools(), bridge.getAllPluginTools()]) {
      expect(tools.map(t => t.name)).toEqual(['ready.marker']);
      expect(tools[0].parameters).toEqual(schema);
    }
    expect([...integrator.pluginFunctionMap.keys()]).toEqual(['ready.marker']);
    expect(organizer.getAllPluginTools().map(tool => tool.name)).toEqual(['ready.marker']);
    expect(organizer.isPluginTool('ready.visualize')).toBe(false);
    expect(adapter.validateToolCall('ready.marker', {}).valid).toBe(false);
    expect(adapter.validateToolCall('ready.marker', { label: 'placeholder' }).valid).toBe(true);
    expect(integrator.getPluginFunctionsSystemInfo()).not.toContain('blocked.marker');
    // No cache invalidation event is needed for availability to change.
    ready.enabled = false;
    expect(adapter.getToolDefinition('ready.marker')).toBeUndefined();
    expect(bridge.getAllPluginTools()).toEqual([]);
    expect(integrator.isPluginFunction('ready.marker')).toBe(false);
    expect(organizer.getAllPluginTools()).toEqual([]);
    await expect(integrator.executePluginFunction('ready.marker', {})).rejects.toThrow('not available');
    expect(manager.executeFunctionByName).not.toHaveBeenCalled();
    ready.enabled = true;
    definitions.length = 0;
    expect(adapter.collectPluginTools()).toEqual([]);
    expect(organizer.isPluginTool('ready.marker')).toBe(false);
  });

  it('withholds duplicate and cross-origin names with explicit diagnostics', async () => {
    const { definitions, adapter, bridge, integrator, mcp, chat, manager } = fixture();
    definitions.push({ ...definitions[0] });
    expect(adapter.collectPluginTools()).toEqual([]);
    expect(bridge.getAllPluginTools()).toEqual([]);
    expect(integrator.isPluginFunction('ready.marker')).toBe(false);
    expect((await adapter.getRegistryStats()).diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'PLUGIN_TOOL_NAME_COLLISION',
        name: 'ready.marker',
      })
    );
    definitions.pop();
    mcp.push({
      name: 'ready.marker',
      serverId: 'placeholder-server',
      description: 'Placeholder remote',
      inputSchema: { type: 'object' },
    });
    expect(await adapter.getAllTools()).toEqual([]);
    expect(adapter.getToolDefinition('ready.marker')).toBeUndefined();
    expect(ChatManager.prototype.getPluginToolCategories.call(chat)).toEqual({});
    expect((await adapter.getRegistryStats()).diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'PLUGIN_TOOL_NAME_COLLISION',
        origins: expect.arrayContaining(['plugin:ready', 'mcp:placeholder-server']),
      })
    );
    const service = new ToolExecutionService({}, chat);
    expect(await service.execute('ready.marker', {})).toMatchObject({ success: false, code: 'PLUGIN_TOOL_COLLISION' });
    expect(chat.mcpServerManager.executeToolOnServer).not.toHaveBeenCalled();
    expect(manager.executeFunctionByName).not.toHaveBeenCalled();
  });

  it('does not redirect an advertised plugin to a remote tool or changed contract', async () => {
    const { ready, definitions, adapter, mcp, chat, manager } = fixture();
    const advertised = adapter.getToolDefinition('ready.marker');
    chat.lastSystemPromptMetadata = {
      selectedTools: [{ name: advertised.name, source: 'plugin', pluginIdentity: advertised.plugin_identity }],
    };
    const service = new ToolExecutionService({}, chat);
    definitions[0] = { ...definitions[0], plugin: { ...definitions[0].plugin, version: '2' } };
    expect(await service.execute('ready.marker', {})).toMatchObject({ success: false, code: 'PLUGIN_TOOL_STALE' });
    ready.enabled = false;
    mcp.push({ name: 'ready.marker', serverId: 'placeholder-server', inputSchema: { type: 'object' } });
    expect(await service.execute('ready.marker', {})).toMatchObject({ success: false, code: 'PLUGIN_TOOL_STALE' });
    expect(chat.mcpServerManager.executeToolOnServer).not.toHaveBeenCalled();
    expect(manager.executeFunctionByName).not.toHaveBeenCalled();
  });

  it('refuses unknown dotted tools, preserves noncolliding MCP routing and omits payload logs', async () => {
    const { chat, manager, integrator, mcp } = fixture();
    const service = new ToolExecutionService({}, chat);
    service.handlerRegistry = { resolve: async () => null };
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(await service.execute('ready.unknown', {})).toMatchObject({
        success: false,
        code: 'PLUGIN_TOOL_UNAVAILABLE',
      });
      expect(manager.executeFunctionByName).not.toHaveBeenCalled();
      expect(await service.execute('ready.marker', {}, { executionContext: { source: 'mcp' } }))
        .toMatchObject({ success: false, code: 'PLUGIN_TOOL_SURFACE_DENIED' });
      expect(manager.executeFunctionByName).not.toHaveBeenCalled();
      await integrator.executePluginFunction('ready.marker', { label: 'private-input-placeholder' });
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/private-input-placeholder|private-result-placeholder/);
      expect(manager.executeFunctionByName).toHaveBeenCalledTimes(1);
      mcp.push({ name: 'remote.other', serverId: 'placeholder-server', inputSchema: { type: 'object' } });
      chat.mcpServerManager.executeToolOnServer.mockResolvedValueOnce({ success: true });
      expect(await service.execute('remote.other', {})).toMatchObject({ success: true });
      expect(chat.mcpServerManager.executeToolOnServer).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
    }
  });
});

it.each([
  [{ success: false, error: 'fixture' }, 'failed'],
  [null, 'failed'],
  [{ cancelled: true }, 'cancelled'],
  [{ isTimeout: true }, 'timeout'],
  [{ executionStatus: 'partial' }, 'partial'],
  [{ success: true, data: { status: 'failed' } }, 'success'],
])('preserves plugin execution status for %j', async (result, status) => {
  const { chat, manager } = fixture();
  manager.executeFunctionByName.mockResolvedValueOnce(result);
  const service = new ToolExecutionService({}, chat);
  service.handlerRegistry = { resolve: async () => null };
  expect(await service.execute('ready.marker', {})).toMatchObject({
    success: status === 'success',
    executionStatus: status,
  });
});
