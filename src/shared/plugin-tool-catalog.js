'use strict';

// Metadata only. PluginManagerV2 owns the trusted runtime eligibility decision;
// consumers must never infer executable tools from manifest declarations.
function collectPluginToolCatalog(manager, reservedOrigins = new Map()) {
  const diagnostics = [];
  const collisions = new Set();
  const tools = [];
  if (!manager || typeof manager.getAvailableFunctions !== 'function') return { tools, diagnostics, collisions };
  let definitions;
  try {
    definitions = manager.getAvailableFunctions();
  } catch {
    diagnostics.push({
      severity: 'warning',
      code: 'PLUGIN_CATALOG_UNAVAILABLE',
      message: 'Plugin catalog unavailable.',
    });
    return { tools, diagnostics, collisions };
  }
  if (!Array.isArray(definitions)) return { tools, diagnostics, collisions };

  const groups = new Map();
  for (const definition of definitions) {
    const id = definition?.plugin?.id;
    const name = definition?.name;
    if (
      typeof id !== 'string' ||
      !/^[A-Za-z0-9_-]+$/.test(id) ||
      typeof name !== 'string' ||
      !name.startsWith(id + '.') ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_.-]+$/.test(name)
    )
      {continue;}
    const owners = Object.entries(manager.pluginRegistry || {}).filter(
      ([, registry]) => registry instanceof Map && registry.has(id)
    );
    if (owners.length !== 1) {
      if (owners.length > 1) collisions.add(name);
      diagnostics.push({
        severity: 'warning',
        code: 'PLUGIN_OWNER_AMBIGUOUS',
        name,
        message: 'Plugin ownership unavailable or ambiguous.',
      });
      continue;
    }
    const [type, registry] = owners[0];
    const owner = registry.get(id);
    if (
      !owner ||
      owner.enabled === false ||
      owner.codeExecutionBlocked ||
      !['function', 'utility', 'visualization'].includes(type)
    )
      {continue;}
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push({ definition, id, type });
  }
  for (const [name, entries] of groups) {
    const reserved = reservedOrigins.get(name);
    if (entries.length !== 1 || reserved) {
      collisions.add(name);
      diagnostics.push({
        severity: 'warning',
        code: 'PLUGIN_TOOL_NAME_COLLISION',
        name,
        origins: [...new Set([...entries.map(entry => 'plugin:' + entry.id), ...(reserved || [])])],
        message: 'Ambiguous tool identity; callable entry withheld.',
      });
      continue;
    }
    const { definition, id, type } = entries[0];
    const { plugin } = definition;
    try {
      const parameters = JSON.parse(
        JSON.stringify(definition.parameters || { type: 'object', properties: {}, required: [] })
      );
      if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) continue;
      const commandId = typeof definition.commandId === 'string' ? definition.commandId : null;
      const version = typeof plugin.version === 'string' ? plugin.version : '';
      const functionName = name.slice(id.length + 1);
      tools.push({
        name,
        description: typeof definition.description === 'string' ? definition.description : name,
        category: 'plugin_' + type,
        source: 'plugin',
        execution_type: 'plugin',
        plugin_id: id,
        plugin_name: typeof plugin.name === 'string' ? plugin.name : id,
        plugin_version: version,
        plugin_type: type,
        plugin_identity: JSON.stringify([id, version, commandId || functionName, parameters]),
        commandId,
        parameters,
        priority: type === 'utility' ? 2 : type === 'visualization' ? 4 : 3,
      });
    } catch {
      diagnostics.push({
        severity: 'warning',
        code: 'PLUGIN_SCHEMA_INVALID',
        name,
        message: 'Plugin schema is not serializable.',
      });
    }
  }
  return { tools, diagnostics, collisions };
}

function reservePluginToolOrigins(tools) {
  const origins = new Map();
  for (const tool of tools || []) {
    if (typeof tool?.name !== 'string' || tool.source === 'plugin') continue;
    const origin =
      tool.source === 'mcp' ? 'mcp:' + (tool.serverId || tool.server_id || 'unknown') : tool.source || 'application';
    if (!origins.has(tool.name)) origins.set(tool.name, []);
    origins.get(tool.name).push(origin);
  }
  return origins;
}

const pluginToolCatalog = { collectPluginToolCatalog, reservePluginToolOrigins };
if (typeof module !== 'undefined' && module.exports) module.exports = pluginToolCatalog;
if (typeof window !== 'undefined') window.PluginToolCatalog = pluginToolCatalog;
