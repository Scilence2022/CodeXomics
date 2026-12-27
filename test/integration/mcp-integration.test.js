// @vitest-environment node
/**
 * MCP Tool Modules Integration Tests
 *
 * Dynamically requires and instantiates every module under src/mcp-tools/*\/*.js,
 * invokes getTools(), and validates tool descriptors and uniqueness at runtime.
 */
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MCP_TOOLS_DIR = path.resolve('src/mcp-tools');

function discoverToolModules() {
  const modules = [];
  for (const entry of fs.readdirSync(MCP_TOOLS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const categoryDir = path.join(MCP_TOOLS_DIR, entry.name);
    for (const file of fs.readdirSync(categoryDir, { withFileTypes: true })) {
      if (file.isFile() && file.name.endsWith('.js')) {
        modules.push({
          category: entry.name,
          name: file.name,
          fullPath: path.join(categoryDir, file.name),
        });
      }
    }
  }
  return modules.sort((a, b) => a.fullPath.localeCompare(b.fullPath));
}

describe('MCP Tools Module Integration', () => {
  const modules = discoverToolModules();

  it('discovers all MCP tool category modules', () => {
    expect(modules.length).toBeGreaterThanOrEqual(10);
    const categories = new Set(modules.map(m => m.category));
    for (const expected of ['action', 'annotation', 'data', 'database', 'file', 'navigation', 'sequence', 'utility']) {
      expect(categories.has(expected)).toBe(true);
    }
  });

  it('instantiates every tool module and returns valid, uniquely named tool definitions', () => {
    const mockServer = {
      executeToolOnClient: vi.fn(),
      getAvailableWindows: vi.fn(() => []),
      resolveWindowId: vi.fn(),
    };
    const seenToolNames = new Map();

    for (const mod of modules) {
      const ToolClass = require(mod.fullPath);
      expect(typeof ToolClass, `${mod.category}/${mod.name} should export a constructor`).toBe('function');

      const instance = new ToolClass(mockServer);
      expect(typeof instance.getTools, `${mod.category}/${mod.name} should implement getTools()`).toBe('function');

      const tools = instance.getTools();
      const entries = Array.isArray(tools) ? tools : Object.values(tools || {});
      expect(entries.length, `${mod.category}/${mod.name} should return at least one tool`).toBeGreaterThan(0);

      for (const tool of entries) {
        expect(typeof tool.name, `${mod.category}/${mod.name} tool missing name`).toBe('string');
        expect(tool.name.length).toBeGreaterThan(0);
        expect(typeof tool.description, `${tool.name} missing description`).toBe('string');
        expect(tool.description.length).toBeGreaterThan(0);
        const schema = tool.inputSchema || tool.parameters;
        expect(schema && typeof schema === 'object', `${tool.name} missing schema object`).toBe(true);

        const source = `${mod.category}/${mod.name}`;
        expect(
          seenToolNames.has(tool.name),
          `Duplicate tool '${tool.name}' in ${source} and ${seenToolNames.get(tool.name)}`
        ).toBe(false);
        seenToolNames.set(tool.name, source);
      }
    }

    expect(seenToolNames.size).toBeGreaterThan(80);
  });
});
