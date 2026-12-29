import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Review = require('../../src/renderer/modules/chat/services/ToolCallReview');
const Recovery = require('../../src/renderer/modules/chat/services/TurnRecovery');
const Adapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
const ManagerTool = require('../../src/renderer/modules/ProjectManagerTool');
const Registries = require('../../src/renderer/modules/ProjectRegistries');
const { PROJECT_ACTION_EFFECTS } = require('../../src/shared/tool-side-effects');
const { projectTool, validateProjectInput, describeProjectActions } = require('../../src/shared/project-tool');
const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
const adapter = new Adapter(manifest, {});
const lists = {
  list_primers: 'primers',
  list_primer_pairs: 'primerPairs',
  list_samples: 'samples',
  list_strains: 'strains',
  list_constructs: 'constructs',
};
function permission(parameters, mode = 'read_only') {
  const chat = {
    builtInToolsMap: new Set(['manage_project']),
    chatBoxSettingsManager: { getSetting: () => mode },
    isReadOnlyToolForInformationalRequest: (name, params) =>
      Review.isReadOnlyToolForInformationalRequest(chat, name, params),
  };
  return Review.getToolPermission(chat, { tool_name: 'manage_project', parameters });
}
const retry = parameters => Recovery.canAutomaticallyRetryToolFailures({}, [{ tool: 'manage_project', parameters }]);
afterEach(() => document.body.replaceChildren());

describe('project operation contracts', () => {
  it('requires explicit classification and matching preflight for every action', () => {
    const actions = projectTool.parameters.properties.action.enum;
    expect(Object.keys(PROJECT_ACTION_EFFECTS).sort()).toEqual([...actions].sort());
    for (const action of actions) {
      const read = PROJECT_ACTION_EFFECTS[action] === 'read';
      expect(permission({ action }), action).toBe(read ? 'allow' : 'block');
      expect(retry({ action }), action).toBe(read);
      const { required, fields } = describeProjectActions({ operation: action }).items[0];
      const input = { action };
      for (const key of required) {
        const rule = fields[key];
        input[key] = rule.enum?.[0] ?? (rule.type === 'array' ? ['a'] : rule.type === 'integer' ? 1 : 'a');
      }
      expect(adapter.validateToolCall('manage_project', input).errors, action).toEqual([]);
      for (const key of required) {
        const partial = { ...input };
        delete partial[key];
        expect(adapter.validateToolCall('manage_project', partial).valid, action + ' ' + key).toBe(false);
      }
    }
    expect(permission({ action: 'unknown' })).toBe('block');
  });
  it.each(['find_files', 'find_duplicates', 'validate_files'])('keeps %s out of unattended reads', action => {
    expect(permission({ action })).toBe('block');
    expect(permission({ action }, 'risk')).toBe('ask');
    expect(retry({ action })).toBe(false);
    expect(permission({ action: 'list_files', query: 'one' })).toBe('allow');
  });
  it.each(Object.entries(lists))('returns only searchable summary metadata for %s', async (action, key) => {
    const entry = {
      id: 'a',
      name: 'Entry',
      notes: 'private-marker',
      sequence: 'private-marker',
      extra: 'private-marker',
    };
    const manager = {
      currentProject: { id: 'p', [key]: [entry] },
      persistence: {},
      selectedFiles: new Set(['original']),
    };
    manager.registries = new Registries(manager);
    const tool = new ManagerTool(manager);
    const params = { action, projectId: 'p' };
    expect(permission(params)).toBe('allow');
    const result = await tool.execute(params);
    expect(result.items).toEqual([{ id: 'a', name: 'Entry' }]);
    expect(JSON.stringify(result)).not.toContain('private-marker');
    expect((await tool.execute({ ...params, query: 'private-marker' })).total).toBe(0);
    const detail = { ...params, includeDetails: true };
    expect(permission(detail)).toBe('block');
    expect(permission(detail, 'risk')).toBe('ask');
    expect(retry(detail)).toBe(false);
    expect((await tool.execute(detail)).items[0].notes).toBe('private-marker');
    expect([...manager.selectedFiles]).toEqual(['original']);
  });
  it('preserves omitted links, clears explicit empty links and rejects empty action targets', async () => {
    const manager = {
      currentProject: { id: 'p', files: [{ id: 'f' }], samples: [{ id: 's', name: 'S', fileIds: ['f'] }] },
      persistence: {},
      persistProjectEdit: vi.fn().mockResolvedValue(true),
    };
    manager.registries = new Registries(manager);
    const tool = new ManagerTool(manager);
    const patch = { action: 'save_sample', projectId: 'p', sampleId: 's', name: 'S' };
    expect((await tool.execute(patch)).sample.fileIds).toEqual(['f']);
    const clear = { ...patch, fileIds: [] };
    for (const input of [
      clear,
      { action: 'revise_experiment', projectId: 'p', experimentId: 'r', experimentVersion: 1, fileIds: [] },
    ]) {
      expect(adapter.validateToolCall('manage_project', input).valid).toBe(true);
      expect(() => validateProjectInput(input)).not.toThrow();
    }
    expect((await tool.execute(clear)).sample.fileIds).toEqual([]);
    for (const action of [
      'save_sample',
      'delete_file',
      'remove_files',
      'select_files',
      'move_files',
      'batch_rename',
      'copy',
      'cut',
    ]) {
      const input = {
        action,
        projectId: 'p',
        fileIds: [],
        ...({ save_sample: { name: 'S' }, move_files: { folder: '/' }, batch_rename: { pattern: 'x' } }[action] || {}),
      };
      expect(() => validateProjectInput(input), action).toThrow();
      expect(adapter.validateToolCall('manage_project', input).valid, action).toBe(false);
    }
  });
  it('keeps native descriptions complete, fields discoverable and the source schema unchanged', async () => {
    const source = manifest.toolsByName.manage_project;
    const native = adapter.toNativeFunctionTool(source);
    expect(native.function.description).toMatch(/manual review/);
    expect(native.function.description).toMatch(/sampleId\.$/);
    expect(Buffer.byteLength(JSON.stringify(native))).toBeLessThan(10000);
    expect(Object.keys(native.function.parameters.properties)).toEqual(Object.keys(source.parameters.properties));
    expect(describeProjectActions({ operation: 'save_sample' }).items[0].fields.notes.description).toBeTruthy();
    for (const query of ['列出项目文件', 'List samples in this project']) {
      const result = await adapter.generateDynamicSystemPrompt(
        query,
        {},
        { nativeFunctionCalling: true, selectionLimit: 24 }
      );
      expect(result.nativeTools.find(t => t.function.name === 'manage_project')).toEqual(native);
    }
  });
});
