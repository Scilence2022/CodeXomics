import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { SkillRegistryService } = require('../../src/main/skill-registry-service');
const { registerRegistryIpcHandlers } = require('../../src/main/ipc-registry');

const parentId = 'records';
const base = { skill_id: parentId };
const first = { ...base, experiment_id: 'first' };
const second = { ...base, experiment_id: 'second' };
const templates = path.resolve('.agent/skills/templates/experiments');

describe('read-only experiment catalogs', () => {
  let root;
  let registry;
  let file;
  let draft;
  let service;
  let api;
  let sandbox;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'catalog-'));
    file = path.join(root, 'records.md');
    const parent = await fs.readFile(path.join(templates, 'pcr_polymerase.md'), 'utf8');
    const child = await fs.readFile(path.join(templates, 'EXPERIMENT.md'), 'utf8');
    const entry = (title, id, rows) =>
      child
        .replace('Experiment title', title)
        .replace('Experiment ID:', `Experiment ID: ${id}`)
        .replace('| | | | |', rows)
        .replace('<!-- Author-provided content. -->', 'Private text\n\n~~~\n### Example\n- Experiment ID: fake\n~~~');
    draft = [
      parent
        .replace('pcr_polymerase_experiments', parentId)
        .replace('tags: []', 'tags: [archive]\nmcp_tools_used: [hidden_tool]\nsteps: [{tool: hidden_tool}]')
        .replace("version: ''", "version: '1.1'")
        .replace('| | | | |', '| common | 1.0 | builtin | private |\n| shared | 2.0 | user | |'),
      entry('First record', 'first', '| common | 3.0 | builtin | |\n| first_only | 1.0 | user | |'),
      entry('Second record', 'second', '| | | | |'),
    ].join('\n');
    await fs.writeFile(file, draft);
    registry = new SkillRegistryService({ appSkillsRoot: root });
    const handlers = new Map();
    registerRegistryIpcHandlers({
      ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
      skillRegistryService: registry,
      broadcastSkillRegistryUpdated: () => {},
    });
    api = {
      getSkillRegistrySnapshot: () => handlers.get('skill-registry:get-snapshot')(),
      getSkill: vi.fn((...args) => handlers.get('skill-registry:get-skill')(null, ...args)),
      reloadSkillRegistry: () => handlers.get('skill-registry:reload')(),
    };
    const config = new Map();
    const configManager = { get: key => config.get(key), set: (key, value) => config.set(key, value) };
    sandbox = vm.createContext({ window: { electronAPI: api, addEventListener() {} }, document, console });
    for (const name of ['chat/services/SkillService', 'SkillsSettingsManager']) {
      vm.runInContext(await fs.readFile(`src/renderer/modules/${name}.js`, 'utf8'), sandbox);
    }
    service = new sandbox.window.SkillService(null, { configManager });
    await service.ensureSnapshot();
  });

  afterEach(async () => {
    document.body.replaceChildren();
    await fs.rm(root, { recursive: true, force: true });
  });

  it('publishes only a parent until requested, then only the ID/title index', async () => {
    expect(JSON.stringify(service.getCachedSnapshot())).not.toMatch(/First record|hidden_tool/);
    expect(service.getSkillIndexForPrompt()).toContain('read-only experiment catalog');
    expect((await service.listSkills()).skills).toMatchObject([{ skill_id: parentId, experiment_catalog: true }]);
    expect(api.getSkill).not.toHaveBeenCalled();
    const index = await service.getSkill(base);
    expect(index.experiments).toEqual([
      { id: 'first', title: 'First record' },
      { id: 'second', title: 'Second record' },
    ]);
    expect(JSON.stringify(index)).not.toMatch(/Private text|first_only|hidden_tool|common/);
    expect(index.workflow).toBeUndefined();
    expect(index.guide).toBeUndefined();
  });

  it('inherits parent metadata, overrides references by exact ID and isolates siblings', async () => {
    const record = await service.getSkill(first);
    expect(record.experiment).toEqual({
      id: 'first',
      title: 'First record',
      category: 'pcr_polymerase',
      tags: ['archive'],
      skill_version: '1.1',
      protocol_references: [
        { id: 'shared', version: '2.0', source: 'user', inherited: true },
        { id: 'common', version: '3.0', source: 'builtin', inherited: false },
        { id: 'first_only', version: '1.0', source: 'user', inherited: false },
      ],
    });
    expect(JSON.stringify(record)).not.toMatch(/private|hidden_tool|second record/i);
    expect(record.tools_used).toBeUndefined();
    const sibling = await service.getSkill(second);
    expect(sibling.experiment.protocol_references.map(ref => ref.version)).toEqual(['1.0', '2.0']);
    expect(await service.getSkill(first)).toEqual(record);
    expect(api.getSkill).toHaveBeenCalledTimes(2);
  });

  it('gates both cached levels on parent enablement and clears both on reload', async () => {
    await service.getSkill(base);
    await service.getSkill(first);
    await service.setSkillEnabled(parentId, false);
    for (const params of [base, first]) expect((await service.getSkill(params)).error).toMatch(/disabled/);
    await service.setSkillEnabled(parentId, true);
    await fs.writeFile(file, draft.replace('First record', 'Renamed').replace('3.0', '4.0'));
    await service.reload();
    expect((await service.getSkill(base)).experiments[0].title).toBe('Renamed');
    expect((await service.getSkill(first)).experiment.protocol_references[1].version).toBe('4.0');
  });

  it('only validates references for the requested child and rejects ambiguous IDs', async () => {
    await fs.writeFile(file, draft.replace('first_only', 'INVALID'));
    expect((await registry.getSkill(parentId)).success).toBe(true);
    expect((await registry.getSkill(parentId, 'second')).success).toBe(true);
    expect((await registry.getSkill(parentId, 'first')).error).toMatch(/Invalid protocol reference/);
    for (const id of ['first', '', '../invalid']) {
      await fs.writeFile(file, draft.replace('Experiment ID: second', `Experiment ID: ${id}`));
      expect((await registry.getSkill(parentId)).error).toMatch(/Experiment ID/);
    }
  });

  it('rejects bad selectors without falling back to a parent or workflow', async () => {
    for (const experiment_id of ['unknown', '', '../first', null, 42]) {
      expect((await service.getSkill({ ...base, experiment_id })).success).toBe(false);
    }
    await fs.writeFile(file, draft.replace('experiment_catalog: true', ''));
    expect((await registry.getSkill(parentId, 'first')).error).toMatch(/Reload/);
    await service.reload();
    expect((await service.getSkill(first)).error).toMatch(/no experiment catalog/);
  });

  it('reports malformed catalog flags instead of treating a catalog as a workflow', async () => {
    await fs.writeFile(file, draft.replace('experiment_catalog: true', 'experiment_catalog: "true"'));
    const snapshot = await registry.reload();
    expect(snapshot.skills).toEqual([]);
    expect(snapshot.diagnostics[0].message).toMatch(/boolean experiment_catalog/);
  });

  it('loads a Settings record only on expansion and renders its provenance', async () => {
    document.body.innerHTML = '<div id="skillsList"></div>';
    const manager = new sandbox.window.SkillsSettingsManager({ services: { skill: service } });
    await manager.render();
    const list = document.getElementById('skillsList');
    expect(api.getSkill).not.toHaveBeenCalled();
    list.querySelector('details').open = true;
    await vi.waitFor(() => expect(list.querySelectorAll('[data-experiment-id]')).toHaveLength(2));
    expect(api.getSkill).toHaveBeenCalledTimes(1);
    list.querySelector('[data-experiment-id="first"]').open = true;
    await vi.waitFor(() => expect(list.textContent).toContain('shared · 2.0 · user · Inherited'));
    expect(list.textContent).toContain('common · 3.0 · builtin · Local');
    expect(api.getSkill).toHaveBeenCalledTimes(2);
  });
});
