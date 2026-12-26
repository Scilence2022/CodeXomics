import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const { SkillRegistryService, replaceFrontmatterName } = require('../../src/main/skill-registry-service');
const { registerRegistryIpcHandlers } = require('../../src/main/ipc-registry');

const APP_SKILLS_ROOT = path.join(process.cwd(), '.agent', 'skills');
const tempRoots = [];

function makeUserSkillsRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codexomics-skills-mgr-'));
  tempRoots.push(root);
  return root;
}

afterEach(() => {
  while (tempRoots.length) {
    const root = tempRoots.pop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('SkillRegistryService authoring, templates, validation, fork, import/export', () => {
  it('replaces or inserts frontmatter name cleanly while keeping comments and body', () => {
    const src = '---\n# comment\nname: old_skill\ndescription: demo\n---\n\n# Heading\nBody\n';
    const updated = replaceFrontmatterName(src, 'new_skill');
    expect(updated).toContain('name: new_skill');
    expect(updated).toContain('# comment');
    expect(updated).toContain('# Heading');
  });

  it('lists starter templates including native, anthropic, and all 6 experiment catalog templates', async () => {
    const service = new SkillRegistryService({
      appSkillsRoot: APP_SKILLS_ROOT,
      userSkillsRoot: makeUserSkillsRoot(),
    });
    const res = await service.listTemplates();
    expect(res.success).toBe(true);
    const ids = res.templates.map(t => t.id);
    expect(ids).toContain('native_workflow');
    expect(ids).toContain('anthropic_bundle');

    const catalogTemplates = res.templates.filter(t => t.kind === 'experiment_catalog');
    expect(catalogTemplates.length).toBe(6);

    // Every catalog template should validate cleanly out of the box
    for (const tpl of catalogTemplates) {
      const check = await service.validateSkillDraft({
        id: tpl.suggestedId,
        format: tpl.format,
        rawContent: tpl.content,
      });
      expect(check.valid, `${tpl.id} errors: ${check.errors.join('; ')}`).toBe(true);
      expect(check.catalogExperimentCount).toBe(1);
    }
  });

  it('validates drafts and catches built-in collisions, nested parallel_groups, and bad catalogs', async () => {
    const service = new SkillRegistryService({
      appSkillsRoot: APP_SKILLS_ROOT,
      userSkillsRoot: makeUserSkillsRoot(),
    });

    // Built-in ID collision
    const collision = await service.validateSkillDraft({
      id: 'primer_design',
      format: 'native',
      rawContent: '---\nname: primer_design\ndescription: Hijack\n---\n\nBody\n',
    });
    expect(collision.valid).toBe(false);
    expect(collision.errors.join(' ')).toMatch(/built-in skill ID/i);

    // Nested parallel_groups inside steps
    const nestedPg = await service.validateSkillDraft({
      id: 'nested_pg_test',
      format: 'native',
      rawContent:
        '---\nname: nested_pg_test\ndescription: Bad\nsteps:\n  - id: s1\n    tool: get_current_state\n    parallel_groups:\n      - group_id: g1\n---\n\nBody\n',
    });
    expect(nestedPg.valid).toBe(false);
    expect(nestedPg.errors.join(' ')).toMatch(/parallel_groups/i);

    // Invalid experiment catalog missing Experiments section
    const badCatalog = await service.validateSkillDraft({
      id: 'bad_catalog',
      format: 'native',
      rawContent: '---\nname: bad_catalog\nexperiment_catalog: true\ndescription: Bad\n---\n\n# No experiments\n',
    });
    expect(badCatalog.valid).toBe(false);
    expect(badCatalog.errors.join(' ')).toMatch(/Missing Experiments section/i);

    // Experiment catalog in anthropic format is rejected
    const anthropicCatalog = await service.validateSkillDraft({
      id: 'bad_anthropic_catalog',
      format: 'anthropic',
      rawContent: '---\nname: bad_anthropic_catalog\nexperiment_catalog: true\ndescription: Bad\n---\n\n## Experiments\n',
    });
    expect(anthropicCatalog.valid).toBe(false);
    expect(anthropicCatalog.errors.join(' ')).toMatch(/native format/i);
  });

  it('creates, updates, renames, exports, deletes, and imports user skills in both formats', async () => {
    const userRoot = makeUserSkillsRoot();
    const service = new SkillRegistryService({
      appSkillsRoot: APP_SKILLS_ROOT,
      userSkillsRoot: userRoot,
    });

    // Save native user skill
    const created = await service.saveUserSkill({
      id: 'lab_qpcr_check',
      format: 'native',
      rawContent: '---\nname: lab_qpcr_check\ndescription: Check qPCR primers\ncategory: primer_design\n---\n\n# Guide\nCheck Tm.\n',
      overwrite: false,
    });
    expect(created.success).toBe(true);
    expect(created.skill.id).toBe('lab_qpcr_check');
    expect(created.skill.isBuiltIn).toBe(false);
    expect(fs.existsSync(path.join(userRoot, 'lab_qpcr_check.md'))).toBe(true);

    // Read raw source
    const raw = await service.getSkillRaw('lab_qpcr_check');
    expect(raw.success).toBe(true);
    expect(raw.rawContent).toContain('Check Tm.');

    // Export
    const exported = await service.exportSkillToText('lab_qpcr_check');
    expect(exported.success).toBe(true);
    expect(exported.fileName).toBe('lab_qpcr_check.md');
    expect(exported.content).toContain('lab_qpcr_check');

    // Rename & convert to Anthropic bundle
    const renamed = await service.saveUserSkill({
      id: 'lab-qpcr-bundle',
      previousId: 'lab_qpcr_check',
      format: 'anthropic',
      rawContent: '---\nname: lab-qpcr-bundle\ndescription: Bundle version\n---\n\n# Bundle\n',
      overwrite: true,
    });
    expect(renamed.success).toBe(true);
    expect(renamed.skill.format).toBe('anthropic');
    expect(fs.existsSync(path.join(userRoot, 'lab_qpcr_check.md'))).toBe(false);
    expect(fs.existsSync(path.join(userRoot, 'lab-qpcr-bundle', 'SKILL.md'))).toBe(true);

    // Delete user skill
    const deleted = await service.deleteUserSkill('lab-qpcr-bundle');
    expect(deleted.success).toBe(true);
    expect(fs.existsSync(path.join(userRoot, 'lab-qpcr-bundle'))).toBe(false);
    expect(deleted.snapshot.skillsById['lab-qpcr-bundle']).toBeUndefined();

    // Refuse deleting built-in skill
    const delBuiltIn = await service.deleteUserSkill('primer_design');
    expect(delBuiltIn.success).toBe(false);
    expect(delBuiltIn.error).toMatch(/built-in/i);

    // Re-import exported Markdown
    const imported = await service.importSkillFromText({
      content: exported.content,
      fileName: exported.fileName,
      format: 'native',
    });
    expect(imported.success).toBe(true);
    expect(imported.skill.id).toBe('lab_qpcr_check');
  });

  it('forks built-in native skills and Anthropic skills (copying bundle resources)', async () => {
    const userRoot = makeUserSkillsRoot();
    const service = new SkillRegistryService({
      appSkillsRoot: APP_SKILLS_ROOT,
      userSkillsRoot: userRoot,
    });

    // Fork built-in native skill with default ID
    const forkedBuiltIn = await service.forkSkill('primer_design');
    expect(forkedBuiltIn.success).toBe(true);
    expect(forkedBuiltIn.skill.id).toBe('primer_design_custom');
    expect(forkedBuiltIn.skill.isBuiltIn).toBe(false);

    // Create an Anthropic user skill with a resource and fork it
    const srcBundleDir = path.join(userRoot, 'codon-helper');
    fs.mkdirSync(path.join(srcBundleDir, 'references'), { recursive: true });
    fs.writeFileSync(
      path.join(srcBundleDir, 'SKILL.md'),
      '---\nname: codon-helper\ndescription: Codon usage helper\n---\n\n# Guide\n'
    );
    fs.writeFileSync(path.join(srcBundleDir, 'references', 'table.tsv'), 'AAA\tK\n');
    await service.reload();

    const forkedBundle = await service.forkSkill('codon-helper', { newId: 'codon-helper-v2' });
    expect(forkedBundle.success).toBe(true);
    expect(forkedBundle.skill.id).toBe('codon-helper-v2');
    expect(forkedBundle.skill.resources).toEqual(['references/table.tsv']);

    const copiedRes = await service.getSkillResource('codon-helper-v2', 'references/table.tsv');
    expect(copiedRes.success).toBe(true);
    expect(copiedRes.content).toBe('AAA\tK\n');
  });
});

describe('Skills Manager IPC & Workspace wiring', () => {
  it('registers all skill-registry authoring and manager IPC channels and broadcasts updates', async () => {
    const handlers = new Map();
    const fakeIpc = {
      handle: (channel, fn) => handlers.set(channel, fn),
    };
    const broadcasts = [];
    const userRoot = makeUserSkillsRoot();
    const skillRegistryService = new SkillRegistryService({
      appSkillsRoot: APP_SKILLS_ROOT,
      userSkillsRoot: userRoot,
    });

    registerRegistryIpcHandlers({
      ipcMain: fakeIpc,
      toolRegistryService: { getSnapshot: async () => ({}), getMetadata: async () => ({}), getTool: async () => ({}), reload: async () => ({}) },
      broadcastToolRegistryUpdated: () => {},
      skillRegistryService,
      broadcastSkillRegistryUpdated: snap => broadcasts.push(snap),
      protocolRegistryService: null,
      broadcastProtocolRegistryUpdated: () => {},
      dialog: {},
      shell: {},
    });

    for (const ch of [
      'skill-registry:get-raw',
      'skill-registry:list-templates',
      'skill-registry:validate-draft',
      'skill-registry:save',
      'skill-registry:fork',
      'skill-registry:delete',
      'skill-registry:import',
      'skill-registry:export',
      'skill-registry:open-manager',
    ]) {
      expect(handlers.has(ch), `missing IPC handler ${ch}`).toBe(true);
    }

    const saved = await handlers.get('skill-registry:save')(null, {
      id: 'ipc_saved_skill',
      format: 'native',
      rawContent: '---\nname: ipc_saved_skill\ndescription: Saved via IPC\n---\n\n# Body\n',
    });
    expect(saved.success).toBe(true);
    expect(broadcasts.length).toBe(1);
    expect(broadcasts[0].skillsById.ipc_saved_skill).toBeDefined();

    const deleted = await handlers.get('skill-registry:delete')(null, 'ipc_saved_skill');
    expect(deleted.success).toBe(true);
    expect(broadcasts.length).toBe(2);
    expect(broadcasts[1].skillsById.ipc_saved_skill).toBeUndefined();
  });

  it('ships src/skills-manager.html and wires workspace tab icon, preload API, and Settings launch button', () => {
    const html = fs.readFileSync(path.join(process.cwd(), 'src/skills-manager.html'), 'utf8');
    expect(html).toContain('SkillsManagerUI.js');
    expect(html).toContain('skills-manager.css');
    expect(html).toContain('SanitizeService.js');

    const hostHtml = fs.readFileSync(path.join(process.cwd(), 'src/renderer/workspace-host.html'), 'utf8');
    expect(hostHtml).toContain("skills: 'list-check'");

    const preload = fs.readFileSync(path.join(process.cwd(), 'src/preload.js'), 'utf8');
    expect(preload).toContain('openSkillsManager');
    expect(preload).toContain('skills-manager:focus-filter');
    expect(preload).toContain('skill-registry:save');

    const indexHtml = fs.readFileSync(path.join(process.cwd(), 'src/renderer/index.html'), 'utf8');
    expect(indexHtml).toContain('id="openSkillsManagerBtn"');
  });
});
