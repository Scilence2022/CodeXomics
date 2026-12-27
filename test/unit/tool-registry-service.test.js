import { describe, it, expect, afterEach, vi } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const {
  SNAPSHOT_SCHEMA_VERSION,
  ToolRegistryService,
  normalizeSurfaces,
  toolSurfaces,
} = require('../../src/main/tool-registry-service');
const BuiltInToolsIntegration = require('../../tools_registry/builtin_tools_integration');

const MANIFEST_PATH = path.join(process.cwd(), 'tools_registry', 'generated', 'tool-registry-manifest.json');

const REGISTRY_ROOT = path.join(process.cwd(), 'tools_registry');

function findToolYamlFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...findToolYamlFiles(fullPath));
    } else if (/\.ya?ml$/i.test(entry.name) && entry.name !== 'tool_categories.yaml') {
      files.push(fullPath);
    }
  }
  return files;
}

describe('ToolRegistryService', () => {
  const tempDirs = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('loads a sanitized snapshot that matches app YAML and built-in map counts', async () => {
    const service = new ToolRegistryService({
      registryRoot: REGISTRY_ROOT,
      userRegistryRoot: null,
      cacheTtlMs: 1,
    });

    const snapshot = await service.getSnapshot();
    const yamlToolCount = findToolYamlFiles(REGISTRY_ROOT).length;
    const builtInCount = new BuiltInToolsIntegration().builtInToolsMap.size;

    expect(snapshot.success).toBe(true);
    expect(snapshot.counts.appTools).toBe(yamlToolCount);
    expect(snapshot.counts.builtInTools).toBe(builtInCount);
    expect(snapshot.counts.categories).toBeGreaterThanOrEqual(18);
    expect(snapshot.toolsByName.load_genome_file.isBuiltIn).toBe(true);
    expect(snapshot.builtInToolsByName.load_genome_file.isExternal).toBe(false);
    expect(snapshot.roots.appRegistry).toBe('app://tools_registry');
    expect(JSON.stringify(snapshot)).not.toContain(REGISTRY_ROOT);
  });

  it('loads user overlay YAML but rejects user overrides of app tools', async () => {
    const userRegistryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codexomics-tool-registry-'));
    tempDirs.push(userRegistryRoot);

    fs.writeFileSync(
      path.join(userRegistryRoot, 'custom_overlay_tool.yaml'),
      [
        "name: 'custom_overlay_tool'",
        "description: 'User overlay test tool'",
        "category: 'utility'",
        'priority: 5',
        "keywords: ['custom', 'overlay']",
        'parameters:',
        "  type: 'object'",
        '  properties: {}',
      ].join('\n')
    );

    fs.writeFileSync(
      path.join(userRegistryRoot, 'load_genome_file.yaml'),
      [
        "name: 'load_genome_file'",
        "description: 'Attempted built-in override'",
        "category: 'utility'",
        'priority: 1',
        'parameters:',
        "  type: 'object'",
        '  properties: {}',
      ].join('\n')
    );

    const service = new ToolRegistryService({
      registryRoot: REGISTRY_ROOT,
      userRegistryRoot,
      cacheTtlMs: 1,
    });

    const snapshot = await service.getSnapshot();

    expect(snapshot.counts.userTools).toBe(1);
    expect(snapshot.toolsByName.custom_overlay_tool.source).toBe('user_registry');
    expect(snapshot.toolsByName.load_genome_file.source).toBe('app_registry');
    expect(snapshot.diagnostics.some(diagnostic => diagnostic.message.includes('cannot override'))).toBe(true);
  });

  it('keeps user tools descriptor-only by rejecting local JavaScript implementations', async () => {
    const userRegistryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codexomics-tool-registry-'));
    tempDirs.push(userRegistryRoot);

    fs.writeFileSync(
      path.join(userRegistryRoot, 'unsafe_user_tool.yaml'),
      [
        "name: 'unsafe_user_tool'",
        "description: 'Attempts to execute local JavaScript'",
        "category: 'utility'",
        'implementation:',
        "  type: 'javascript'",
        "  path: './unsafe.js'",
        'parameters:',
        "  type: 'object'",
        '  properties: {}',
      ].join('\n')
    );
    fs.writeFileSync(path.join(userRegistryRoot, 'unsafe.js'), 'module.exports = () => true;');

    const service = new ToolRegistryService({
      registryRoot: REGISTRY_ROOT,
      userRegistryRoot,
      cacheTtlMs: 1,
    });

    const snapshot = await service.getSnapshot();

    expect(snapshot.toolsByName.unsafe_user_tool).toBeUndefined();
    expect(
      snapshot.diagnostics.some(diagnostic =>
        diagnostic.message.includes('User tool cannot define local JavaScript')
      )
    ).toBe(true);
    expect(snapshot.diagnostics.some(diagnostic => diagnostic.message.includes('Skipped non-YAML'))).toBe(true);
  });

  it('shares concurrent scans and returns an independent snapshot to each caller', async () => {
    const service = new ToolRegistryService();
    service.loadSnapshot = vi.fn(async () => ({ tools: [{ name: 'test' }] }));

    const [first, second] = await Promise.all([service.getSnapshot(), service.getSnapshot()]);
    expect(service.loadSnapshot).toHaveBeenCalledTimes(1);
    first.tools[0].name = 'edited';
    expect(second.tools[0].name).toBe('test');
    expect((await service.getSnapshot()).tools[0].name).toBe('test');
  });

  it('retains the forced refresh when an older scan finishes later', async () => {
    const service = new ToolRegistryService();
    let finishOldScan;
    service.loadSnapshot = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            finishOldScan = resolve;
          })
      )
      .mockResolvedValueOnce({ registryHash: 'new' });

    const oldScan = service.getSnapshot();
    expect(await service.reload()).toEqual({ registryHash: 'new' });
    finishOldScan({ registryHash: 'old' });
    expect(await oldScan).toEqual({ registryHash: 'old' });
    expect(await service.getSnapshot()).toEqual({ registryHash: 'new' });
  });

  it('returns diagnostics instead of throwing when snapshot generation fails', async () => {
    const service = new ToolRegistryService({
      registryRoot: REGISTRY_ROOT,
      userRegistryRoot: null,
      cacheTtlMs: 1,
    });
    service.loadSnapshot = async () => {
      throw new Error('synthetic registry failure');
    };

    const snapshot = await service.getSnapshot({ force: true });

    expect(snapshot.success).toBe(false);
    expect(snapshot.tools).toEqual([]);
    expect(snapshot.diagnostics[0].message).toBe('Tool registry snapshot generation failed');
    expect(snapshot.diagnostics[0].error).toBe('synthetic registry failure');
  });

  it('generated manifest matches counts, hides absolute paths, and serves as fallback', async () => {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    const yamlToolCount = findToolYamlFiles(REGISTRY_ROOT).length;
    const builtInCount = new BuiltInToolsIntegration().builtInToolsMap.size;

    expect(manifest.success).toBe(true);
    expect(manifest.schemaVersion).toBe(SNAPSHOT_SCHEMA_VERSION);
    expect(manifest.counts.appTools).toBe(yamlToolCount);
    expect(manifest.counts.tools).toBe(yamlToolCount);
    expect(manifest.counts.builtInTools).toBe(builtInCount);
    expect(JSON.stringify(manifest)).not.toContain(process.cwd());

    const service = new ToolRegistryService({
      registryRoot: path.join(process.cwd(), '.missing-tool-registry-root'),
      userRegistryRoot: null,
      generatedManifestPath: MANIFEST_PATH,
      cacheTtlMs: 1,
    });
    const snapshot = await service.getSnapshot({ force: true });
    expect(snapshot.success).toBe(true);
    expect(snapshot.toolsByName.load_genome_file.isBuiltIn).toBe(true);
    expect(snapshot.diagnostics.some(d => d.message.includes('manifest fallback'))).toBe(true);
    expect(snapshot.diagnostics.every(d => d.severity !== 'error')).toBe(true);
  });

  it('normalizes tool surfaces and warns on unknown user surface names', async () => {
    expect(toolSurfaces({ name: 'x' })).toEqual(['chatbox', 'mcp', 'cli']);
    expect(normalizeSurfaces(['cli', 'chatbox'])).toEqual(['chatbox', 'cli']);
    expect(normalizeSurfaces('mcp')).toEqual(['mcp']);
    expect(normalizeSurfaces(['cil'])).toEqual(['chatbox']);

    const snapshot = await new ToolRegistryService({ userRegistryRoot: null }).getSnapshot({ force: true });
    for (const name of ['add_task', 'start_benchmark', 'list_skills', 'get_skill', 'list_available_tools']) {
      expect(toolSurfaces(snapshot.toolsByName[name])).toEqual(['chatbox']);
    }
    expect(snapshot.toolsByName.navigate_to_position.surfaces).toBeUndefined();
    expect(toolSurfaces(snapshot.toolsByName.navigate_to_position)).toContain('cli');

    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cxreg-'));
    tempDirs.push(root);
    fs.writeFileSync(
      path.join(root, 'user_probe.yaml'),
      'name: user_probe\ndescription: probe\ncategory: utility\nsurfaces:\n  - cil\nparameters:\n  type: object\n  properties: {}\n'
    );
    const userSnapshot = await new ToolRegistryService({ userRegistryRoot: root }).getSnapshot({ force: true });
    expect(userSnapshot.toolsByName.user_probe.surfaces).toEqual(['chatbox']);
    expect(userSnapshot.diagnostics.some(d => /unknown surfaces: cil/.test(d.message))).toBe(true);
  });
});
