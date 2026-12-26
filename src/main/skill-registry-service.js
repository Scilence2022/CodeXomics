// @ts-check
/**
 * Main-process Skill Registry service.
 *
 * A Skill is a reusable, multi-step workflow document that teaches the assistant how
 * to accomplish a domain task with the CodeXomics tool suite. The renderer consumes
 * sanitized JSON snapshots from this service instead of reading skill directories
 * directly, which keeps local file access in the main process while preserving the
 * hardened renderer boundary (same contract as ToolRegistryService).
 *
 * Two on-disk layouts are supported:
 *   1. Native    - `<root>/<skill_id>.md` with YAML frontmatter, optionally enriched
 *                  by `<root>/SKILL_REGISTRY.yaml`.
 *   2. Anthropic - `<root>/<skill_dir>/SKILL.md` with `name` / `description`
 *                  frontmatter, plus optional bundled resource files.
 *
 * Snapshots carry metadata only. Skill bodies are fetched on demand through
 * getSkill(), so the assistant discloses skill content progressively instead of
 * paying for every skill body in every prompt.
 */

const crypto = require('crypto');
const fs = require('fs').promises;
const path = require('path');
const yaml = require('js-yaml');
const { readExperimentCatalog } = require('./skill-experiment-catalog');

const SNAPSHOT_SCHEMA_VERSION = '1.0.0';
const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;
const SKILL_MAX_BYTES = 512 * 1024;
const RESOURCE_MAX_BYTES = 512 * 1024;
const MAX_SKILLS_PER_ROOT = 200;
const MAX_RESOURCES_PER_SKILL = 50;
const MAX_BUNDLE_SCAN_DEPTH = 3;
const MAX_DESCRIPTION_LENGTH = 600;
const MAX_LIST_ENTRIES = 12;

const SKILL_FILENAME = 'SKILL.md';
const REGISTRY_FILENAME = 'SKILL_REGISTRY.yaml';
const NATIVE_RESERVED_FILES = new Set(['readme.md', 'skill_template.md', 'skill.md']);
const RESERVED_SKILL_IDS = new Set(['readme', 'skill_template', 'skill']);

const ANTHROPIC_STARTER_TEMPLATE = `---
name: my-custom-skill
description: Describe what this workflow does and when the assistant should invoke it.
license: MIT
allowed-tools:
  - get_current_state
---

# My Custom Skill

## Goal

Explain the scientific or analysis objective this skill addresses.

## Steps

1. Inspect the active genome context with \`get_current_state\`.
2. Execute the domain analysis steps in order.
3. Summarize the validated findings clearly for the user.
`;

function replaceFrontmatterName(rawContent, newId) {
  const normalized = String(rawContent || '').replace(/^\uFEFF/, '');
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(normalized);
  if (!match) {
    return `---\nname: ${newId}\ndescription: ''\n---\n\n${normalized}`;
  }

  const frontmatterText = match[1];
  const body = normalized.slice(match[0].length);
  const nameLineRegex = /^([ \t]*name[ \t]*:[ \t]*).*$/m;
  const updatedFm = nameLineRegex.test(frontmatterText)
    ? frontmatterText.replace(nameLineRegex, `$1${newId}`)
    : `name: ${newId}\n${frontmatterText}`;

  return `---\n${updatedFm}\n---\n${body}`;
}

function cloneSerializable(value) {
  return JSON.parse(JSON.stringify(value));
}

function createDiagnostic(severity, message, details = {}) {
  return {
    severity,
    message,
    ...details,
  };
}

function isSafeSkillId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 64 && /^[a-z0-9][a-z0-9_-]*$/.test(id);
}

function normalizeSkillId(rawValue) {
  if (typeof rawValue !== 'string') return null;
  const normalized = rawValue
    .trim()
    .toLowerCase()
    .replace(/[\s.]+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/^[-_]+/, '')
    .slice(0, 64);
  return isSafeSkillId(normalized) ? normalized : null;
}

function isPathInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === '' || (!!relative && !relative.startsWith('..') && !path.isAbsolute(relative));
}

function toDisplayText(value, maxLength = MAX_DESCRIPTION_LENGTH) {
  if (value === null || value === undefined) return '';
  const text = String(value).replace(/\s+/g, ' ').trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function toStringList(value, maxEntries = MAX_LIST_ENTRIES) {
  if (!Array.isArray(value)) {
    return typeof value === 'string' && value.trim() ? [toDisplayText(value, 160)] : [];
  }
  const list = [];
  for (const entry of value) {
    if (list.length >= maxEntries) break;
    if (typeof entry === 'string' && entry.trim()) {
      list.push(toDisplayText(entry, 160));
    } else if (entry && typeof entry === 'object' && typeof entry.name === 'string') {
      list.push(toDisplayText(entry.name, 160));
    }
  }
  return list;
}

/**
 * Split a Markdown document into its YAML frontmatter and body.
 * Throws when the frontmatter block is present but not parseable YAML.
 */
function parseFrontmatter(content) {
  const normalized = String(content || '').replace(/^\uFEFF/, '');
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(normalized);
  if (!match) {
    return { data: null, body: normalized };
  }

  const parsed = yaml.load(match[1]);
  return {
    data: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null,
    body: normalized.slice(match[0].length),
  };
}

class SkillRegistryService {
  constructor(options = {}) {
    this.app = options.app || null;
    this.appSkillsRoot =
      options.appSkillsRoot ||
      (this.app && typeof this.app.getAppPath === 'function'
        ? path.join(this.app.getAppPath(), '.agent', 'skills')
        : path.resolve(__dirname, '../../.agent/skills'));
    this.userSkillsRoot =
      options.userSkillsRoot ||
      (this.app && typeof this.app.getPath === 'function' ? path.join(this.app.getPath('userData'), 'skills') : null);
    this.cacheTtlMs = options.cacheTtlMs || DEFAULT_CACHE_TTL_MS;
    this.cachedSnapshot = null;
    this.cachedAt = 0;
  }

  async getSnapshot(options = {}) {
    const force = !!options.force;
    if (!force && this.cachedSnapshot && Date.now() - this.cachedAt < this.cacheTtlMs) {
      return cloneSerializable(this.cachedSnapshot);
    }

    let snapshot;
    try {
      snapshot = await this.loadSnapshot();
    } catch (error) {
      snapshot = this.createEmptySnapshot([
        createDiagnostic('error', 'Skill registry snapshot generation failed', {
          source: 'skill_registry_service',
          error: error.message,
        }),
      ]);
    }
    this.cachedSnapshot = snapshot;
    this.cachedAt = Date.now();
    return cloneSerializable(snapshot);
  }

  async reload() {
    this.cachedSnapshot = null;
    this.cachedAt = 0;
    return this.getSnapshot({ force: true });
  }

  async getMetadata() {
    const snapshot = await this.getSnapshot();
    return {
      success: snapshot.success,
      schemaVersion: snapshot.schemaVersion,
      generatedAt: snapshot.generatedAt,
      registryHash: snapshot.registryHash,
      counts: snapshot.counts,
      diagnostics: snapshot.diagnostics,
      roots: snapshot.roots,
    };
  }

  /**
   * Resolve the on-disk location of a skill without exposing absolute paths to callers.
   */
  async resolveSkillEntry(skillId) {
    if (!isSafeSkillId(skillId)) {
      return { error: 'Invalid skill id' };
    }

    const snapshot = await this.getSnapshot();
    const skill = Object.hasOwn(snapshot.skillsById, skillId) ? snapshot.skillsById[skillId] : null;
    if (!skill) {
      return { error: `Skill not found: ${skillId}` };
    }

    const root = skill.source === 'user_skills' ? this.userSkillsRoot : this.appSkillsRoot;
    if (!root) {
      return { error: `Skill root unavailable for: ${skillId}` };
    }

    const absolutePath = path.resolve(root, skill.sourceFile);
    if (!isPathInside(root, absolutePath)) {
      return { error: `Skill path escapes its registry root: ${skillId}` };
    }

    return { skill, root, absolutePath };
  }

  /**
   * Read-only catalogs expose an index or one metadata record instead of a workflow.
   * Other skills return their full content. Bodies are excluded from snapshots so
   * the assistant can load them on demand (progressive disclosure).
   *
   * Returns both halves of the document: the Markdown `body` (rationale, interpretation,
   * troubleshooting) and the execution-relevant frontmatter sections as `workflow`
   * (inputs, preconditions, steps, parallel_groups, outputs, agent_notes). Native-format
   * skills carry their actual step plan in the frontmatter, so returning the body alone
   * would strip the part the assistant needs most.
   */
  async getSkill(skillId, experimentId) {
    if (experimentId !== undefined && !isSafeSkillId(experimentId)) {
      return { success: false, error: 'Invalid experiment ID' };
    }
    const resolved = await this.resolveSkillEntry(skillId);
    if (resolved.error) {
      return { success: false, error: resolved.error, skill: null, body: null, workflow: null };
    }

    try {
      const stat = await fs.stat(resolved.absolutePath);
      if (stat.size > SKILL_MAX_BYTES) {
        return {
          success: false,
          error: `Skill document exceeds the ${SKILL_MAX_BYTES} byte limit`,
          skill: resolved.skill,
          body: null,
          workflow: null,
        };
      }

      const content = await fs.readFile(resolved.absolutePath, 'utf8');
      const { data, body } = parseFrontmatter(content);
      const catalog = resolved.skill.format === 'native' && data?.experiment_catalog === true;
      if (catalog !== Boolean(resolved.skill.experimentCatalog)) {
        throw new Error('Skill format changed. Reload the skill registry.');
      }
      if (catalog) {
        return {
          success: true,
          skill: resolved.skill,
          ...readExperimentCatalog(body, resolved.skill, experimentId, isSafeSkillId),
        };
      }
      if (experimentId !== undefined) throw new Error('This skill has no experiment catalog');
      return {
        success: true,
        error: null,
        skill: resolved.skill,
        body: body.trim(),
        workflow: this.extractWorkflow(data),
      };
    } catch (error) {
      return {
        success: false,
        error: `Failed to read skill: ${error.message}`,
        skill: resolved.skill,
        body: null,
        workflow: null,
      };
    }
  }

  /**
   * Pull the execution-relevant sections out of a skill's frontmatter. Discovery metadata
   * (name, description, tags, triggers) is omitted because the snapshot already carries it.
   */
  extractWorkflow(frontmatter) {
    if (!frontmatter || typeof frontmatter !== 'object') return null;

    const sections = ['inputs', 'preconditions', 'steps', 'parallel_groups', 'outputs', 'agent_notes'];
    const workflow = {};
    for (const key of sections) {
      if (frontmatter[key] !== undefined && frontmatter[key] !== null) {
        workflow[key] = cloneSerializable(frontmatter[key]);
      }
    }
    return Object.keys(workflow).length > 0 ? workflow : null;
  }

  /**
   * Read a resource file bundled alongside an Anthropic-format skill.
   */
  async getSkillResource(skillId, resourcePath) {
    const resolved = await this.resolveSkillEntry(skillId);
    if (resolved.error) {
      return { success: false, error: resolved.error, content: null };
    }

    const resources = resolved.skill.resources || [];
    if (typeof resourcePath !== 'string' || !resources.includes(resourcePath)) {
      return { success: false, error: `Resource is not declared by skill '${skillId}'`, content: null };
    }

    const skillDir = path.dirname(resolved.absolutePath);
    const absoluteResource = path.resolve(skillDir, resourcePath);
    if (!isPathInside(skillDir, absoluteResource)) {
      return { success: false, error: 'Resource path escapes the skill directory', content: null };
    }

    try {
      const stat = await fs.stat(absoluteResource);
      if (stat.size > RESOURCE_MAX_BYTES) {
        return {
          success: false,
          error: `Resource exceeds the ${RESOURCE_MAX_BYTES} byte limit`,
          content: null,
        };
      }
      const content = await fs.readFile(absoluteResource, 'utf8');
      return { success: true, error: null, content, resource: resourcePath };
    } catch (error) {
      return { success: false, error: `Failed to read resource: ${error.message}`, content: null };
    }
  }

  async loadSnapshot() {
    const diagnostics = [];
    const hash = crypto.createHash('sha256');

    const appSkills = await this.loadSkillsFromRoot(this.appSkillsRoot, 'app_skills', diagnostics, hash);

    let userSkills = [];
    if (this.userSkillsRoot) {
      await this.ensureUserSkillsRoot(diagnostics);
      const appSkillIds = new Set(appSkills.map(skill => skill.id));
      userSkills = await this.loadSkillsFromRoot(this.userSkillsRoot, 'user_skills', diagnostics, hash, {
        disallowSkillIds: appSkillIds,
      });
    }

    const skills = [...appSkills, ...userSkills];
    const skillsById = {};
    for (const skill of skills) {
      if (!skillsById[skill.id]) {
        skillsById[skill.id] = skill;
      }
    }

    return {
      success: diagnostics.every(diagnostic => diagnostic.severity !== 'error'),
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      generatedAt: new Date().toISOString(),
      registryHash: hash.digest('hex'),
      roots: {
        appSkills: 'app://.agent/skills',
        userSkills: this.userSkillsRoot ? 'userData://skills' : null,
      },
      counts: {
        skills: skills.length,
        appSkills: appSkills.length,
        userSkills: userSkills.length,
        uniqueSkills: Object.keys(skillsById).length,
        nativeSkills: skills.filter(skill => skill.format === 'native').length,
        anthropicSkills: skills.filter(skill => skill.format === 'anthropic').length,
        diagnostics: diagnostics.length,
      },
      skills,
      skillsById,
      diagnostics,
    };
  }

  createEmptySnapshot(diagnostics = []) {
    return {
      success: false,
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      generatedAt: new Date().toISOString(),
      registryHash: crypto.createHash('sha256').update(JSON.stringify(diagnostics)).digest('hex'),
      roots: {
        appSkills: 'app://.agent/skills',
        userSkills: this.userSkillsRoot ? 'userData://skills' : null,
      },
      counts: {
        skills: 0,
        appSkills: 0,
        userSkills: 0,
        uniqueSkills: 0,
        nativeSkills: 0,
        anthropicSkills: 0,
        diagnostics: diagnostics.length,
      },
      skills: [],
      skillsById: {},
      diagnostics,
    };
  }

  async ensureUserSkillsRoot(diagnostics) {
    try {
      await fs.mkdir(this.userSkillsRoot, { recursive: true });
    } catch (error) {
      diagnostics.push(
        createDiagnostic('warning', 'User skills directory is unavailable', {
          source: 'user_skills',
          error: error.message,
        })
      );
    }
  }

  async loadSkillsFromRoot(skillsRoot, source, diagnostics, hash, options = {}) {
    const skills = [];
    if (!skillsRoot) return skills;

    const resolvedRoot = path.resolve(skillsRoot);
    let entries;
    try {
      entries = await fs.readdir(resolvedRoot, { withFileTypes: true });
    } catch (error) {
      if (!error || error.code !== 'ENOENT') {
        diagnostics.push(
          createDiagnostic(source === 'app_skills' ? 'warning' : 'error', 'Unable to scan skills directory', {
            source,
            error: error.message,
          })
        );
      }
      return skills;
    }

    const registryIndex = await this.loadRegistryIndex(resolvedRoot, source, diagnostics, hash);
    const disallowSkillIds = options.disallowSkillIds || new Set();
    const seenIds = new Set();

    const sortedEntries = [...entries].sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of sortedEntries) {
      if (skills.length >= MAX_SKILLS_PER_ROOT) {
        diagnostics.push(
          createDiagnostic('warning', 'Skill directory listing truncated', {
            source,
            limit: MAX_SKILLS_PER_ROOT,
          })
        );
        break;
      }

      if (entry.isSymbolicLink()) {
        diagnostics.push(
          createDiagnostic('warning', 'Skipped symlinked skill entry', {
            source,
            file: entry.name,
          })
        );
        continue;
      }

      let candidate = null;
      if (entry.isDirectory()) {
        candidate = await this.loadAnthropicSkill(resolvedRoot, entry.name, source, diagnostics, hash);
      } else if (entry.isFile() && /\.md$/i.test(entry.name) && !NATIVE_RESERVED_FILES.has(entry.name.toLowerCase())) {
        candidate = await this.loadNativeSkill(resolvedRoot, entry.name, source, diagnostics, hash, registryIndex);
      }

      if (!candidate) continue;

      if (seenIds.has(candidate.id)) {
        diagnostics.push(
          createDiagnostic('warning', 'Duplicate skill id in skills root; first definition kept', {
            source,
            file: candidate.sourceFile,
            skill: candidate.id,
          })
        );
        continue;
      }

      if (disallowSkillIds.has(candidate.id)) {
        diagnostics.push(
          createDiagnostic('error', 'User skill cannot override a built-in skill', {
            source,
            file: candidate.sourceFile,
            skill: candidate.id,
          })
        );
        continue;
      }

      seenIds.add(candidate.id);
      skills.push(candidate);
    }

    return skills;
  }

  /**
   * Load the optional native SKILL_REGISTRY.yaml index, keyed by skill id.
   */
  async loadRegistryIndex(resolvedRoot, source, diagnostics, hash) {
    const registryPath = path.join(resolvedRoot, REGISTRY_FILENAME);
    const index = new Map();

    let content;
    try {
      content = await fs.readFile(registryPath, 'utf8');
    } catch (error) {
      if (error && error.code !== 'ENOENT') {
        diagnostics.push(
          createDiagnostic('warning', 'Failed to read skill registry index', {
            source,
            file: REGISTRY_FILENAME,
            error: error.message,
          })
        );
      }
      return index;
    }

    try {
      hash.update(`skill-registry:${source}:${content}\n`);
      const parsed = yaml.load(content) || {};
      const entries = Array.isArray(parsed.skills) ? parsed.skills : [];
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object') continue;
        const id = normalizeSkillId(entry.id);
        if (id) index.set(id, entry);
      }
    } catch (error) {
      diagnostics.push(
        createDiagnostic('warning', 'Skill registry index is not valid YAML', {
          source,
          file: REGISTRY_FILENAME,
          error: error.message,
        })
      );
    }

    return index;
  }

  async loadNativeSkill(resolvedRoot, fileName, source, diagnostics, hash, registryIndex) {
    const absolutePath = path.join(resolvedRoot, fileName);
    const parsed = await this.readSkillDocument(absolutePath, fileName, source, diagnostics, hash);
    if (!parsed) return null;

    if (Object.hasOwn(parsed.data, 'experiment_catalog') && typeof parsed.data.experiment_catalog !== 'boolean') {
      diagnostics.push(createDiagnostic('warning', 'Expected a boolean experiment_catalog flag', { source, file: fileName }));
      return null;
    }
    const fallbackId = normalizeSkillId(path.basename(fileName, path.extname(fileName)));
    const id = normalizeSkillId(parsed.data?.name) || fallbackId;
    if (!id) {
      diagnostics.push(
        createDiagnostic('warning', 'Skipped skill with an unusable id', {
          source,
          file: fileName,
        })
      );
      return null;
    }

    return this.normalizeSkill(parsed.data || {}, {
      id,
      source,
      format: 'native',
      sourceFile: fileName,
      bodyLength: parsed.body.length,
      registryEntry: registryIndex.get(id) || null,
      resources: [],
    });
  }

  async loadAnthropicSkill(resolvedRoot, dirName, source, diagnostics, hash) {
    const skillDir = path.join(resolvedRoot, dirName);
    const skillFile = path.join(skillDir, SKILL_FILENAME);

    try {
      const stat = await fs.stat(skillFile);
      if (!stat.isFile()) return null;
    } catch {
      // Directories without a SKILL.md are not skill bundles; ignore silently.
      return null;
    }

    const relativeFile = path.join(dirName, SKILL_FILENAME);
    const parsed = await this.readSkillDocument(skillFile, relativeFile, source, diagnostics, hash);
    if (!parsed) return null;

    const id = normalizeSkillId(parsed.data?.name) || normalizeSkillId(dirName);
    if (!id) {
      diagnostics.push(
        createDiagnostic('warning', 'Skipped skill bundle with an unusable name', {
          source,
          file: relativeFile,
        })
      );
      return null;
    }

    if (!parsed.data || typeof parsed.data.description !== 'string' || !parsed.data.description.trim()) {
      diagnostics.push(
        createDiagnostic('warning', 'Skill bundle is missing a description; discovery accuracy will suffer', {
          source,
          file: relativeFile,
          skill: id,
        })
      );
    }

    const resources = await this.collectBundleResources(skillDir, diagnostics, source, relativeFile);

    return this.normalizeSkill(parsed.data || {}, {
      id,
      source,
      format: 'anthropic',
      sourceFile: relativeFile,
      bodyLength: parsed.body.length,
      registryEntry: null,
      resources,
    });
  }

  async readSkillDocument(absolutePath, relativeFile, source, diagnostics, hash) {
    try {
      const stat = await fs.stat(absolutePath);
      if (stat.size > SKILL_MAX_BYTES) {
        diagnostics.push(
          createDiagnostic('warning', 'Skipped oversized skill document', {
            source,
            file: relativeFile,
            bytes: stat.size,
            maxBytes: SKILL_MAX_BYTES,
          })
        );
        return null;
      }

      const content = await fs.readFile(absolutePath, 'utf8');
      hash.update(`skill:${source}:${relativeFile}:${content}\n`);

      const parsed = parseFrontmatter(content);
      if (!parsed.data) {
        diagnostics.push(
          createDiagnostic('warning', 'Skipped skill without YAML frontmatter', {
            source,
            file: relativeFile,
          })
        );
        return null;
      }
      return parsed;
    } catch (error) {
      diagnostics.push(
        createDiagnostic('warning', 'Failed to load skill document', {
          source,
          file: relativeFile,
          error: error.message,
        })
      );
      return null;
    }
  }

  /**
   * List supporting files bundled with an Anthropic-format skill, relative to the
   * skill directory. SKILL.md itself is excluded; it is served by getSkill().
   */
  async collectBundleResources(skillDir, diagnostics, source, relativeFile) {
    const resources = [];

    const walk = async (currentDir, depth) => {
      if (depth > MAX_BUNDLE_SCAN_DEPTH || resources.length >= MAX_RESOURCES_PER_SKILL) return;

      let entries;
      try {
        entries = await fs.readdir(currentDir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
        if (resources.length >= MAX_RESOURCES_PER_SKILL) {
          diagnostics.push(
            createDiagnostic('warning', 'Skill resource listing truncated', {
              source,
              file: relativeFile,
              limit: MAX_RESOURCES_PER_SKILL,
            })
          );
          return;
        }
        if (entry.isSymbolicLink() || entry.name.startsWith('.')) continue;

        const fullPath = path.join(currentDir, entry.name);
        if (entry.isDirectory()) {
          await walk(fullPath, depth + 1);
        } else if (entry.isFile() && entry.name !== SKILL_FILENAME) {
          resources.push(path.relative(skillDir, fullPath).split(path.sep).join('/'));
        }
      }
    };

    await walk(skillDir, 0);
    return resources;
  }

  normalizeSkill(frontmatter, context) {
    const registryEntry = context.registryEntry || {};
    const experimentCatalog = context.format === 'native' && frontmatter.experiment_catalog === true;
    const description = toDisplayText(frontmatter.description || registryEntry.description || '');

    const triggers = toStringList(frontmatter.triggers || registryEntry.triggers);
    const tags = toStringList(frontmatter.tags || registryEntry.tags);
    const toolsUsed = toStringList(
      frontmatter.mcp_tools_used || registryEntry.mcp_tools_used || frontmatter['allowed-tools'] || frontmatter.tools,
      40
    );

    const durationSource = registryEntry.typical_duration_seconds ?? frontmatter.typical_duration_seconds;
    const duration = Number.isFinite(Number(durationSource)) ? Number(durationSource) : null;

    return {
      id: context.id,
      name: toDisplayText(frontmatter.name || context.id, 120),
      description,
      version: toDisplayText(frontmatter.version || registryEntry.version || '', 40),
      format: context.format,
      ...(experimentCatalog ? { experimentCatalog } : {}),
      source: context.source,
      sourceFile: context.sourceFile,
      isBuiltIn: context.source === 'app_skills',
      category: toDisplayText(frontmatter.category || registryEntry.category || 'general', 60),
      complexity: toDisplayText(frontmatter.complexity || registryEntry.complexity || '', 40),
      tags,
      triggers,
      toolsUsed: experimentCatalog ? [] : toolsUsed,
      typicalDurationSeconds: duration,
      requiresGenome: (registryEntry.requires_genome ?? frontmatter.requires_genome) === true,
      requiresNetwork: (registryEntry.requires_network ?? frontmatter.requires_network) === true,
      license: toDisplayText(frontmatter.license || '', 120),
      resources: context.resources || [],
      bodyLength: context.bodyLength,
    };
  }

  // --- Authoring, Templates, Validation & Management -------------------------

  /**
   * Read the full raw Markdown source of an installed skill (for inspection,
   * editing user skills, forking built-ins, or exporting). Never exposes absolute paths.
   */
  async getSkillRaw(skillId) {
    const resolved = await this.resolveSkillEntry(skillId);
    if (resolved.error) {
      return { success: false, error: resolved.error, skill: null, rawContent: null };
    }

    try {
      const stat = await fs.stat(resolved.absolutePath);
      if (stat.size > SKILL_MAX_BYTES) {
        return {
          success: false,
          error: `Skill document exceeds the ${SKILL_MAX_BYTES} byte limit`,
          skill: resolved.skill,
          rawContent: null,
        };
      }
      const rawContent = await fs.readFile(resolved.absolutePath, 'utf8');
      return {
        success: true,
        error: null,
        skill: resolved.skill,
        format: resolved.skill.format,
        isBuiltIn: resolved.skill.isBuiltIn,
        rawContent,
      };
    } catch (error) {
      return {
        success: false,
        error: `Failed to read raw skill: ${error.message}`,
        skill: resolved.skill,
        rawContent: null,
      };
    }
  }

  /**
   * Enumerate starter templates from `.agent/skills/` (native workflow template,
   * Anthropic bundle starter, and inactive experiment catalog parent templates).
   */
  async listTemplates() {
    const templates = [];

    // 1. Native CodeXomics workflow template
    try {
      const templatePath = path.join(this.appSkillsRoot, 'SKILL_TEMPLATE.md');
      const nativeContent = await fs.readFile(templatePath, 'utf8');
      templates.push({
        id: 'native_workflow',
        name: 'CodeXomics Native Workflow',
        category: 'general',
        format: 'native',
        kind: 'workflow',
        description: 'Structured multi-step workflow with YAML steps, parallel groups, outputs, and Markdown guide.',
        suggestedId: 'my_custom_workflow',
        content: replaceFrontmatterName(nativeContent, 'my_custom_workflow'),
      });
    } catch {
      templates.push({
        id: 'native_workflow',
        name: 'CodeXomics Native Workflow',
        category: 'general',
        format: 'native',
        kind: 'workflow',
        description: 'Structured multi-step workflow with YAML steps and Markdown guide.',
        suggestedId: 'my_custom_workflow',
        content: `---\nname: my_custom_workflow\nversion: 1.0.0\ndescription: Describe what this workflow does.\ncategory: general\ntags:\n  - custom\ntriggers:\n  - 'run my custom workflow'\nsteps:\n  - id: step_1\n    description: Inspect current workspace state\n    tool: get_current_state\n    parameters: {}\n    on_error: abort\n---\n\n## Overview\n\nDescribe when and how to run this workflow.\n`,
      });
    }

    // 2. Anthropic Agent Skill bundle starter
    templates.push({
      id: 'anthropic_bundle',
      name: 'Anthropic Skill Bundle (SKILL.md)',
      category: 'general',
      format: 'anthropic',
      kind: 'workflow',
      description: 'Directory-based SKILL.md bundle compatible with Anthropic Agent Skills and optional resources.',
      suggestedId: 'my-custom-skill',
      content: ANTHROPIC_STARTER_TEMPLATE,
    });

    // 3. Inactive read-only experiment catalog templates under .agent/skills/templates/experiments/
    const experimentsDir = path.join(this.appSkillsRoot, 'templates', 'experiments');
    try {
      const entries = await fs.readdir(experimentsDir, { withFileTypes: true });
      let experimentSnippet = '';
      try {
        const snippetRaw = await fs.readFile(path.join(experimentsDir, 'EXPERIMENT.md'), 'utf8');
        experimentSnippet = snippetRaw.replace(/^- Experiment ID:[ \t]*$/m, '- Experiment ID: example_experiment_1');
      } catch {
        experimentSnippet =
          '### Example Experiment\n\n- Experiment ID: example_experiment_1\n\n#### Protocol references\n\n| Protocol ID | Version | Source | Notes |\n| --- | --- | --- | --- |\n| | | | |\n';
      }

      for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
        if (!entry.isFile() || !/\.md$/i.test(entry.name)) continue;
        const lower = entry.name.toLowerCase();
        if (lower === 'readme.md' || lower === 'experiment.md') continue;

        const filePath = path.join(experimentsDir, entry.name);
        if (!isPathInside(experimentsDir, filePath)) continue;

        try {
          const raw = await fs.readFile(filePath, 'utf8');
          const parsed = parseFrontmatter(raw);
          const category = toDisplayText(parsed.data?.category || path.basename(entry.name, '.md'), 60);
          const suggestedId = normalizeSkillId(parsed.data?.name || `${category}_experiments`) || 'lab_experiments';
          const titleMatch = /^#\s+(.+)$/m.exec(parsed.body || '');
          const label = titleMatch ? `${titleMatch[1].trim()} Catalog` : `${category} Experiment Catalog`;
          const combined = `${raw.trimEnd()}\n\n${experimentSnippet.trim()}\n`;

          templates.push({
            id: `experiment_catalog_${category}`,
            name: label,
            category,
            format: 'native',
            kind: 'experiment_catalog',
            description: `Read-only experiment catalog template for ${category} with shared and per-experiment protocol references.`,
            suggestedId,
            content: combined,
          });
        } catch {
          // Ignore unreadable individual templates
        }
      }
    } catch {
      // Templates directory optional
    }

    return { success: true, templates };
  }

  /**
   * Validate a skill draft in memory without writing to disk.
   * Checks ID rules, built-in collisions, size limits, YAML frontmatter syntax,
   * native workflow structure (including nested parallel_groups mistakes), and
   * read-only experiment catalog syntax + protocol reference tables.
   */
  async validateSkillDraft(draft = {}) {
    const errors = [];
    const warnings = [];
    const format = draft?.format === 'anthropic' ? 'anthropic' : 'native';
    const rawContent = typeof draft?.rawContent === 'string' ? draft.rawContent : '';
    const allowExistingUserId = Boolean(draft?.allowExistingUserId);

    if (!rawContent.trim()) {
      errors.push('Skill content cannot be empty.');
      return { valid: false, id: null, format, errors, warnings, parsedMetadata: null };
    }

    const byteLength = Buffer.byteLength(rawContent, 'utf8');
    if (byteLength > SKILL_MAX_BYTES) {
      errors.push(`Skill document (${byteLength} bytes) exceeds the ${SKILL_MAX_BYTES} byte limit.`);
    }

    let parsed;
    try {
      parsed = parseFrontmatter(rawContent);
    } catch (error) {
      errors.push(`Invalid YAML frontmatter: ${error.message}`);
      return { valid: false, id: null, format, errors, warnings, parsedMetadata: null };
    }

    if (!parsed.data) {
      errors.push('Skill document must start with a YAML frontmatter block delimited by --- lines.');
      return { valid: false, id: null, format, errors, warnings, parsedMetadata: null };
    }

    const explicitId = typeof draft?.id === 'string' ? draft.id.trim() : '';
    const frontmatterId = normalizeSkillId(parsed.data.name);
    const targetId = explicitId || frontmatterId || '';

    if (!isSafeSkillId(targetId)) {
      errors.push('Skill ID must match ^[a-z0-9][a-z0-9_-]*$ and be at most 64 characters.');
    } else if (RESERVED_SKILL_IDS.has(targetId)) {
      errors.push(`'${targetId}' is a reserved filename and cannot be used as a skill ID.`);
    }

    if (explicitId && isSafeSkillId(explicitId) && parsed.data.name !== undefined) {
      if (!frontmatterId) {
        errors.push('Frontmatter "name" is not a valid skill identifier.');
      } else if (frontmatterId !== explicitId) {
        errors.push(`Frontmatter "name" (${frontmatterId}) does not match the target Skill ID (${explicitId}).`);
      }
    }

    const snapshot = await this.getSnapshot();
    const existing = targetId && Object.hasOwn(snapshot.skillsById, targetId) ? snapshot.skillsById[targetId] : null;
    if (existing?.isBuiltIn) {
      errors.push(`Cannot reuse built-in skill ID '${targetId}'. Choose a different ID (e.g. '${targetId}_custom').`);
    } else if (existing && !allowExistingUserId) {
      errors.push(`A user skill with ID '${targetId}' already exists.`);
    }

    if (Object.hasOwn(parsed.data, 'experiment_catalog') && typeof parsed.data.experiment_catalog !== 'boolean') {
      errors.push('Frontmatter "experiment_catalog" must be an unquoted boolean (true or false).');
    }

    const isCatalog = parsed.data.experiment_catalog === true;
    if (isCatalog && format !== 'native') {
      errors.push('Read-only experiment catalogs must use the native format (<skill_id>.md).');
    }

    if (!parsed.data.description || !String(parsed.data.description).trim()) {
      warnings.push('Missing description; the assistant relies on description to discover when to invoke this skill.');
    }

    if (!parsed.body || !parsed.body.trim()) {
      warnings.push('Markdown body is empty. Add guidance, rationale, or experiment entries below the frontmatter.');
    }

    let catalogExperimentCount = null;
    if (isCatalog && format === 'native') {
      try {
        const mockSkill = this.normalizeSkill(parsed.data, {
          id: targetId || 'draft_catalog',
          source: 'user_skills',
          format: 'native',
          sourceFile: `${targetId || 'draft_catalog'}.md`,
          bodyLength: parsed.body.length,
          registryEntry: null,
          resources: [],
        });
        const indexResult = readExperimentCatalog(parsed.body, mockSkill, undefined, isSafeSkillId);
        catalogExperimentCount = indexResult.experiments.length;
        for (const entry of indexResult.experiments) {
          readExperimentCatalog(parsed.body, mockSkill, entry.id, isSafeSkillId);
        }
        if (catalogExperimentCount === 0) {
          warnings.push('Experiment catalog has no experiment entries under ## Experiments yet.');
        }
      } catch (error) {
        errors.push(`Invalid experiment catalog structure: ${error.message}`);
      }
    } else {
      if (parsed.data.steps !== undefined && !Array.isArray(parsed.data.steps)) {
        errors.push('Frontmatter "steps" must be a YAML sequence (list).');
      } else if (Array.isArray(parsed.data.steps)) {
        for (const step of parsed.data.steps) {
          if (step && typeof step === 'object' && Object.hasOwn(step, 'parallel_groups')) {
            errors.push('"parallel_groups" must be a top-level frontmatter key, not nested inside "steps".');
            break;
          }
        }
      }
      if (parsed.data.parallel_groups !== undefined && !Array.isArray(parsed.data.parallel_groups)) {
        errors.push('Frontmatter "parallel_groups" must be a YAML sequence (list).');
      }
    }

    const parsedMetadata = isSafeSkillId(targetId)
      ? this.normalizeSkill(parsed.data, {
          id: targetId,
          source: 'user_skills',
          format,
          sourceFile: format === 'anthropic' ? path.join(targetId, SKILL_FILENAME) : `${targetId}.md`,
          bodyLength: parsed.body.length,
          registryEntry: null,
          resources: [],
        })
      : null;

    return {
      valid: errors.length === 0,
      id: isSafeSkillId(targetId) ? targetId : null,
      format,
      errors,
      warnings,
      catalogExperimentCount,
      parsedMetadata,
    };
  }

  /**
   * Create or update a user skill inside `userSkillsRoot`.
   * Never writes into `appSkillsRoot` and never overwrites built-in skills.
   */
  async saveUserSkill(options = {}) {
    if (!this.userSkillsRoot) {
      return { success: false, error: 'User skills directory is not configured.' };
    }

    const format = options?.format === 'anthropic' ? 'anthropic' : 'native';
    const overwrite = options?.overwrite !== false;
    const syncName = Boolean(options?.syncName);
    const previousId = typeof options?.previousId === 'string' && options.previousId.trim() ? options.previousId.trim() : null;

    let rawContent = typeof options?.rawContent === 'string' ? options.rawContent : '';
    const explicitId = typeof options?.id === 'string' ? options.id.trim() : '';

    if (syncName && explicitId && isSafeSkillId(explicitId)) {
      rawContent = replaceFrontmatterName(rawContent, explicitId);
    }

    const validation = await this.validateSkillDraft({
      id: explicitId,
      rawContent,
      format,
      allowExistingUserId: overwrite,
    });

    if (!validation.valid) {
      return {
        success: false,
        error: validation.errors.join(' '),
        errors: validation.errors,
        warnings: validation.warnings,
      };
    }

    const targetId = validation.id;
    const snapshotBefore = await this.getSnapshot();
    const existingTarget = Object.hasOwn(snapshotBefore.skillsById, targetId) ? snapshotBefore.skillsById[targetId] : null;
    if (existingTarget?.isBuiltIn) {
      return { success: false, error: `Cannot overwrite built-in skill '${targetId}'.` };
    }

    const resolvedRoot = path.resolve(this.userSkillsRoot);
    await fs.mkdir(resolvedRoot, { recursive: true });

    let targetPath;
    if (format === 'anthropic') {
      const targetDir = path.resolve(resolvedRoot, targetId);
      if (!isPathInside(resolvedRoot, targetDir) || targetDir === resolvedRoot) {
        return { success: false, error: 'Resolved skill directory escapes user skills root.' };
      }
      await fs.mkdir(targetDir, { recursive: true });
      targetPath = path.join(targetDir, SKILL_FILENAME);
    } else {
      targetPath = path.resolve(resolvedRoot, `${targetId}.md`);
      if (!isPathInside(resolvedRoot, targetPath)) {
        return { success: false, error: 'Resolved skill file escapes user skills root.' };
      }
    }

    await fs.writeFile(targetPath, rawContent, 'utf8');

    // If format changed for the same user ID, clean up the old layout representation.
    if (existingTarget && !existingTarget.isBuiltIn && existingTarget.format !== format) {
      const oldPath = path.resolve(resolvedRoot, existingTarget.sourceFile);
      if (isPathInside(resolvedRoot, oldPath) && oldPath !== targetPath) {
        if (existingTarget.format === 'anthropic') {
          const oldDir = path.dirname(oldPath);
          if (isPathInside(resolvedRoot, oldDir) && oldDir !== resolvedRoot) {
            await fs.rm(oldDir, { recursive: true, force: true });
          }
        } else {
          await fs.unlink(oldPath).catch(() => {});
        }
      }
    }

    // If renamed from a previous user skill ID, remove the previous user skill safely.
    if (previousId && previousId !== targetId && isSafeSkillId(previousId)) {
      const prevSkill = Object.hasOwn(snapshotBefore.skillsById, previousId) ? snapshotBefore.skillsById[previousId] : null;
      if (prevSkill && !prevSkill.isBuiltIn) {
        const oldPath = path.resolve(resolvedRoot, prevSkill.sourceFile);
        if (isPathInside(resolvedRoot, oldPath) && oldPath !== targetPath) {
          if (prevSkill.format === 'anthropic') {
            const oldDir = path.dirname(oldPath);
            if (isPathInside(resolvedRoot, oldDir) && oldDir !== resolvedRoot) {
              await fs.rm(oldDir, { recursive: true, force: true });
            }
          } else {
            await fs.unlink(oldPath).catch(() => {});
          }
        }
      }
    }

    const snapshot = await this.reload();
    return {
      success: true,
      skill: snapshot.skillsById[targetId] || null,
      snapshot,
      warnings: validation.warnings,
    };
  }

  /**
   * Fork a built-in or user skill into a new editable user skill with a distinct ID.
   * For Anthropic bundles, safe declared resource files are copied alongside SKILL.md.
   */
  async forkSkill(sourceId, options = {}) {
    if (!this.userSkillsRoot) {
      return { success: false, error: 'User skills directory is not configured.' };
    }

    const resolved = await this.resolveSkillEntry(sourceId);
    if (resolved.error) {
      return { success: false, error: resolved.error };
    }

    const snapshot = await this.getSnapshot();
    let targetId = typeof options?.newId === 'string' && options.newId.trim() ? normalizeSkillId(options.newId) : null;
    if (options?.newId && !targetId) {
      return { success: false, error: 'Invalid target Skill ID.' };
    }

    if (!targetId) {
      const base = `${resolved.skill.id}_custom`.slice(0, 58);
      targetId = base;
      let counter = 2;
      while (Object.hasOwn(snapshot.skillsById, targetId) || RESERVED_SKILL_IDS.has(targetId)) {
        const suffix = `_${counter}`;
        targetId = `${base.slice(0, 64 - suffix.length)}${suffix}`;
        counter += 1;
      }
    }

    const rawRes = await this.getSkillRaw(sourceId);
    if (!rawRes.success) {
      return { success: false, error: rawRes.error };
    }

    const targetFormat = options?.format === 'anthropic' || options?.format === 'native' ? options.format : resolved.skill.format;
    const forkedContent = replaceFrontmatterName(rawRes.rawContent, targetId);

    const saved = await this.saveUserSkill({
      id: targetId,
      rawContent: forkedContent,
      format: targetFormat,
      overwrite: false,
    });
    if (!saved.success) {
      return saved;
    }

    // Copy safe declared bundle resources when forking an Anthropic skill into Anthropic format.
    if (resolved.skill.format === 'anthropic' && targetFormat === 'anthropic' && resolved.skill.resources?.length) {
      const srcDir = path.dirname(resolved.absolutePath);
      const dstDir = path.resolve(this.userSkillsRoot, targetId);
      for (const relResource of resolved.skill.resources) {
        const srcFile = path.resolve(srcDir, relResource);
        const dstFile = path.resolve(dstDir, relResource);
        if (!isPathInside(srcDir, srcFile) || !isPathInside(dstDir, dstFile)) continue;
        try {
          const stat = await fs.lstat(srcFile);
          if (stat.isSymbolicLink() || !stat.isFile() || stat.size > RESOURCE_MAX_BYTES) continue;
          await fs.mkdir(path.dirname(dstFile), { recursive: true });
          await fs.copyFile(srcFile, dstFile);
        } catch {
          // Best-effort copy for individual resources
        }
      }
      const reloaded = await this.reload();
      return {
        success: true,
        skill: reloaded.skillsById[targetId] || saved.skill,
        snapshot: reloaded,
        warnings: saved.warnings,
      };
    }

    return saved;
  }

  /**
   * Delete a user-defined skill. Built-in skills cannot be deleted.
   */
  async deleteUserSkill(skillId) {
    if (!this.userSkillsRoot) {
      return { success: false, error: 'User skills directory is not configured.' };
    }

    const resolved = await this.resolveSkillEntry(skillId);
    if (resolved.error) {
      return { success: false, error: resolved.error };
    }
    if (resolved.skill.isBuiltIn) {
      return { success: false, error: `Cannot delete built-in skill '${skillId}'.` };
    }

    const resolvedRoot = path.resolve(this.userSkillsRoot);
    if (!isPathInside(resolvedRoot, resolved.absolutePath)) {
      return { success: false, error: 'Skill path escapes user skills root.' };
    }

    try {
      if (resolved.skill.format === 'anthropic') {
        const bundleDir = path.dirname(resolved.absolutePath);
        if (!isPathInside(resolvedRoot, bundleDir) || path.resolve(bundleDir) === resolvedRoot) {
          return { success: false, error: 'Bundle directory escapes user skills root.' };
        }
        await fs.rm(bundleDir, { recursive: true, force: true });
      } else {
        await fs.unlink(resolved.absolutePath);
      }
      const snapshot = await this.reload();
      return { success: true, deletedId: skillId, snapshot };
    } catch (error) {
      return { success: false, error: `Failed to delete skill: ${error.message}` };
    }
  }

  /**
   * Import a Markdown skill document into the user skills directory.
   */
  async importSkillFromText(options = {}) {
    const content = typeof options?.content === 'string' ? options.content : '';
    const fileName = typeof options?.fileName === 'string' ? options.fileName : '';
    const format = options?.format === 'anthropic' ? 'anthropic' : 'native';
    const overwrite = Boolean(options?.overwrite);

    if (!content.trim()) {
      return { success: false, error: 'Imported file is empty.' };
    }

    let parsed;
    try {
      parsed = parseFrontmatter(content);
    } catch (error) {
      return { success: false, error: `Invalid YAML frontmatter: ${error.message}` };
    }

    if (!parsed.data) {
      return { success: false, error: 'Imported skill file must include YAML frontmatter.' };
    }

    const fallbackId = fileName ? normalizeSkillId(path.basename(fileName, path.extname(fileName))) : null;
    const inferredId = normalizeSkillId(parsed.data.name) || fallbackId;
    if (!inferredId) {
      return { success: false, error: 'Could not determine a valid skill ID from frontmatter or filename.' };
    }

    const normalizedContent = parsed.data.name ? content : replaceFrontmatterName(content, inferredId);
    return this.saveUserSkill({
      id: inferredId,
      rawContent: normalizedContent,
      format,
      overwrite,
    });
  }

  /**
   * Export an installed skill (built-in or user) as a Markdown document.
   */
  async exportSkillToText(skillId) {
    const raw = await this.getSkillRaw(skillId);
    if (!raw.success) {
      return { success: false, error: raw.error };
    }
    return {
      success: true,
      skillId: raw.skill.id,
      fileName: `${raw.skill.id}.md`,
      content: raw.rawContent,
    };
  }
}

module.exports = {
  SkillRegistryService,
  SNAPSHOT_SCHEMA_VERSION,
  SKILL_MAX_BYTES,
  parseFrontmatter,
  replaceFrontmatterName,
  normalizeSkillId,
  isSafeSkillId,
};
