'use strict';

const { CliControlServer } = require('../src/main/cli-control-server');
const ToolsIntegrator = require('../src/mcp-tools/ToolsIntegrator');
const { toolSurfaces } = require('../src/main/tool-registry-service');

// Generated with the shipped registry only. No user overrides or client scopes.
async function surfaceInventory(snapshot) {
  const catalog = await CliControlServer.prototype.getCatalog.call({
    toolRegistryService: { getSnapshot: async () => snapshot },
  });
  const mcp = new ToolsIntegrator({ mode: 'tools' });
  const names = entries => entries.map(tool => tool.name).sort();
  const builtin = snapshot.tools.filter(tool => tool.isBuiltIn);
  const surfaces = {
    cli: names(catalog),
    mcp: names(mcp.getAvailableTools()),
    chatboxOnly: names(builtin.filter(tool => toolSurfaces(tool).join(',') === 'chatbox')),
  };
  mcp.server.mode = 'agent';
  surfaces.agent = names(mcp.getAvailableTools());
  const counts = {
    schemas: snapshot.tools.length,
    categories: snapshot.counts.categories,
    mappings: snapshot.builtInTools.length,
    builtin: builtin.length,
  };
  for (const [name, tools] of Object.entries(surfaces)) counts[name] = tools.length;
  return { counts, surfaces };
}

module.exports = { surfaceInventory };
