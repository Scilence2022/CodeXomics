// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const { ToolRegistryService, normalizeSurfaces, toolSurfaces } = require('../../src/main/tool-registry-service.js');

describe('tool surfaces', () => {
  it('treats a missing list as every entry point and keeps only known names', () => {
    expect(toolSurfaces({ name: 'x' })).toEqual(['chatbox', 'mcp', 'cli']);
    expect(normalizeSurfaces(['cli', 'chatbox'])).toEqual(['chatbox', 'cli']);
    expect(normalizeSurfaces('mcp')).toEqual(['mcp']);
    // A list of typos stays in-app rather than falling open.
    expect(normalizeSurfaces(['cil'])).toEqual(['chatbox']);
  });

  it('marks the in-app LLM aids ChatBox-only and leaves genome tools everywhere', async () => {
    const snapshot = await new ToolRegistryService({ userRegistryRoot: null }).getSnapshot({ force: true });
    const byName = new Map(snapshot.tools.map(tool => [tool.name, tool]));
    for (const name of ['add_task', 'start_benchmark', 'list_skills', 'get_skill', 'list_available_tools']) {
      expect(toolSurfaces(byName.get(name))).toEqual(['chatbox']);
    }
    expect(byName.get('navigate_to_position').surfaces).toBeUndefined();
    expect(toolSurfaces(byName.get('navigate_to_position'))).toContain('cli');
  });

  it('warns about unknown surface names in a user tool', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cxreg-'));
    fs.writeFileSync(
      path.join(root, 'user_probe.yaml'),
      'name: user_probe\ndescription: probe\ncategory: utility\nsurfaces:\n  - cil\nparameters:\n  type: object\n  properties: {}\n'
    );
    try {
      const snapshot = await new ToolRegistryService({ userRegistryRoot: root }).getSnapshot({ force: true });
      const tool = snapshot.tools.find(candidate => candidate.name === 'user_probe');
      expect(tool.surfaces).toEqual(['chatbox']);
      expect(snapshot.diagnostics.some(d => /unknown surfaces: cil/.test(d.message))).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
