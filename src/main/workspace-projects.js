'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isSafeProtocolId } = require('../shared/protocol-schema');
const { activeDatabase } = require('./project-storage-route');
const { runCatalogDatabase } = require('./project-catalog-sqlite');
const { resolveProjectFilePath, collectProjectGenomeEntries, projectSummaries } = require('./project-references');

async function readProjectsFile(directory) {
  try {
    return JSON.parse(await fs.readFile(path.join(directory, 'projects.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function listWorkspaceProjects(directory, index = null) {
  const database = await activeDatabase(directory);
  if (database) return (await runCatalogDatabase(database, { action: 'summaries' })).projects;
  const cached = await index?.query('projects');
  return cached ?? projectSummaries(await readProjectsFile(directory));
}

async function readRecentProjectIds(directory) {
  const database = await activeDatabase(directory);
  if (database) {
    const result = await runCatalogDatabase(database, { action: 'recent' });
    return Array.isArray(result?.recentProjects) ? result.recentProjects : [];
  }
  const { readJsonCatalog } = require('./project-catalog');
  const catalog = await readJsonCatalog(directory);
  return Array.isArray(catalog?.recentProjects) ? catalog.recentProjects : [];
}

async function resolveMostRecentProjectId(directory, projects = [], sessionStore = null) {
  if (!Array.isArray(projects) || projects.length === 0) return null;
  const availableIds = new Set(projects.map(project => project?.id).filter(Boolean));
  if (availableIds.size === 0) return null;

  try {
    const recentIds = await readRecentProjectIds(directory);
    for (const id of recentIds) {
      if (availableIds.has(id)) return id;
    }
  } catch (error) {
    console.warn('[WorkspaceProjects] Could not read recent projects:', error?.message || error);
  }

  if (typeof sessionStore?.listSessions === 'function') {
    try {
      const sessions = await sessionStore.listSessions();
      for (const session of Array.isArray(sessions) ? sessions : []) {
        for (const ref of Array.isArray(session?.projects) ? session.projects : []) {
          if (ref?.id && availableIds.has(ref.id)) return ref.id;
        }
      }
    } catch (error) {
      console.warn(
        '[WorkspaceProjects] Could not read workspace chat sessions for recent project:',
        error?.message || error
      );
    }
  }

  return null;
}

async function touchRecentProject(directory, projectId, writeFile = null) {
  if (typeof projectId !== 'string' || !projectId.trim()) return false;
  const trimmed = projectId.trim();
  try {
    const recentIds = await readRecentProjectIds(directory);
    if (recentIds[0] === trimmed) return true;
  } catch {
    // Fall through to repository patch which validates and locks.
  }
  const { ProjectRepository } = require('./project-catalog');
  const write =
    typeof writeFile === 'function'
      ? writeFile
      : async (filePath, content) => {
          const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
          await fs.writeFile(tmp, content, 'utf8');
          await fs.rename(tmp, filePath);
        };
  try {
    await new ProjectRepository(directory).patch({ changes: [], recent: { touch: [trimmed] } }, write, null);
    return true;
  } catch {
    return false;
  }
}

// Main-process only: callers MUST still validate each returned path via
// assertAllowedFileAccess() before reading.
async function readWorkspaceProject(directory, projectId) {
  if (typeof projectId !== 'string' || !projectId) return null;
  const database = await activeDatabase(directory);
  const project = database
    ? (await runCatalogDatabase(database, { action: 'project', id: projectId })).project
    : (await readProjectsFile(directory))?.projects?.[projectId];
  if (!project || typeof project.name !== 'string' || !project.name.trim()) return null;
  return project;
}

// A project link identifies a version in the local catalog. Names, categories
// and other display data must come from that catalog, never the manifest.
async function getProjectProtocolReferences(directory, projectIds) {
  const refs = [];
  const seen = new Set();
  for (const projectId of new Set(projectIds)) {
    const project = await readWorkspaceProject(directory, projectId);
    if (!Array.isArray(project?.protocolReferences)) continue;
    for (const ref of project.protocolReferences) {
      if (
        !isSafeProtocolId(ref?.id) ||
        !['builtin', 'user'].includes(ref.source) ||
        typeof ref.version !== 'string' ||
        !ref.version.trim()
      ) continue;
      const { id, version, source } = ref;
      const key = JSON.stringify([id, version, source]);
      if (seen.has(key)) continue;
      seen.add(key);
      refs.push({ id, version, source });
    }
  }
  return refs;
}

async function getProjectFileEntries(directory, projectId) {
  const project = await readWorkspaceProject(directory, projectId);
  const root = project?.dataFolderPath;
  const entries = new Map();
  for (const file of Array.isArray(project?.files) ? project.files : []) {
    const source = file?.absolutePath || file?.path;
    const filePath = resolveProjectFilePath(root, source);
    if (!filePath) continue;
    const key = createHash('sha256')
      .update(JSON.stringify([projectId, filePath]))
      .digest('hex');
    const name = path.basename(filePath);
    const relative = typeof file.relativePath === 'string' ? file.relativePath : source;
    const folder = typeof file.folder === 'string' && file.folder ? file.folder : path.dirname(relative);
    entries.set(key, { key, name, folder: folder === '.' || path.isAbsolute(folder) ? '' : folder, filePath });
  }
  return entries;
}

async function getProjectGenomeEntries(directory, projectId) {
  const project = await readWorkspaceProject(directory, projectId);
  if (!project) return null;
  return {
    id: projectId,
    name: project.name.trim(),
    entries: collectProjectGenomeEntries(project),
  };
}

async function workspaceOverview(directory, index, sessions, runStore) {
  const links = { session: sessions.flatMap(session => (session.projects || []).map(ref => [ref.id, session.id])) };
  let inputs;
  if (runStore) {
    try {
      const runs =
        typeof runStore.listRunProvenance === 'function'
          ? await runStore.listRunProvenance({ limit: runStore.maxRuns ?? 100 })
          : await runStore.listRuns({ limit: runStore.maxRuns ?? 100 });
      links.run = runs.flatMap(run => (run.projectIds || []).map(id => [id, run.runId]));
      if (typeof runStore.listRunProvenance === 'function') {
        inputs = runs.flatMap(run =>
          (run.inputs || []).map((item, ordinal) => [
            run.runId,
            ordinal,
            item.genomeId ?? null,
            item.sourceSha256 ?? null,
          ])
        );
      }
    } catch (error) {
      console.warn('[WorkspaceChat] Could not read analysis history:', error.message);
    }
  }
  const database = await activeDatabase(directory);
  if (database) return runCatalogDatabase(database, { action: 'workspace', links, inputs });
  const projects = await listWorkspaceProjects(directory, index);
  const counts = [];
  for (const [kind, refs] of Object.entries(links)) {
    const records = new Map();
    for (const [id, record] of refs) {
      if (!records.has(id)) records.set(id, new Set());
      records.get(id).add(record);
    }
    for (const [id, ids] of records) counts.push({ id, kind, total: ids.size });
  }
  return { projects, counts };
}

async function projectHistory(
  directory,
  projectId,
  { genomeId = null, sha256 = null, sessions = [], runStore = null, includeEvidence = false } = {}
) {
  if (typeof projectId !== 'string' || !projectId) throw new Error('Invalid project identity');
  const database = await activeDatabase(directory);
  if (includeEvidence) {
    // Explicit user inspector: read only the authoritative project-linked
    // metadata, without refreshing/writing indexes or reading source files.
    const project = await getProjectGenomeEntries(directory, projectId);
    if (!project) throw new Error('Project is unavailable');
    if (typeof runStore?.listRunProvenance !== 'function') {
      throw new Error('Recorded analysis provenance is unavailable');
    }
    const runs = await runStore.listRunProvenance({
      projectId,
      limit: runStore.maxRuns ?? 100,
      includeRecordEvidence: true,
    });
    const { projectLineage } = require('./project-lineage');
    const evidence = projectLineage(projectId, project.entries, sessions, runs, { genomeId, sha256 });
    const linked = [
      ...evidence.sessionIds.map(id => ({ kind: 'session', record_id: id })),
      ...evidence.runs.map(run => ({ kind: 'run', record_id: run.runId })),
    ];
    const matching = evidence.runs
      .filter(run => run.inputs.some(input => input.comparison === 'matches_reference'))
      .map(run => run.runId);
    return { backend: database ? 'sqlite' : 'json', linked, matching, evidence };
  }
  if (database) {
    const result = await runCatalogDatabase(database, {
      action: 'history',
      id: projectId,
      genomeId: genomeId ?? '',
      sha256: sha256 ?? '',
    });
    return {
      backend: 'sqlite',
      linked: result.linked,
      matching: genomeId && sha256 ? result.matching : [],
    };
  }
  const linked = [];
  for (const session of sessions || []) {
    if ((session.projects || []).some(ref => ref?.id === projectId)) {
      linked.push({ kind: 'session', record_id: session.id });
    }
  }
  const matching = [];
  if (runStore) {
    const runs =
      typeof runStore.listRunProvenance === 'function'
        ? await runStore.listRunProvenance({ limit: runStore.maxRuns ?? 100, projectId })
        : await runStore.listRuns({ limit: runStore.maxRuns ?? 100, projectId });
    for (const run of runs) {
      linked.push({ kind: 'run', record_id: run.runId });
      if (
        genomeId &&
        sha256 &&
        (run.inputs || []).some(item => item?.genomeId === genomeId && item?.sourceSha256 === sha256)
      ) {
        matching.push(run.runId);
      }
    }
  }
  linked.sort((a, b) => a.kind.localeCompare(b.kind) || a.record_id.localeCompare(b.record_id));
  matching.sort();
  return { backend: 'json', linked, matching };
}

async function findProjectPrimersForFile(directory, filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) return null;
  const target = path.resolve(filePath);
  const summaries = await listWorkspaceProjects(directory);
  for (const summary of summaries || []) {
    const project = await readWorkspaceProject(directory, summary.id);
    if (!project) continue;
    const root = project.dataFolderPath;
    const matchesFile = (project.files || []).some(file => {
      const resolved = resolveProjectFilePath(root, file?.absolutePath || file?.path);
      return resolved && path.resolve(resolved) === target;
    });
    const insideRoot =
      typeof root === 'string' &&
      path.isAbsolute(root) &&
      (() => {
        const rel = path.relative(path.resolve(root), target);
        return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
      })();
    if (matchesFile || insideRoot) {
      return {
        projectId: project.id,
        projectName: project.name,
        primers: Array.isArray(project.primers) ? project.primers : [],
        primerPairs: Array.isArray(project.primerPairs) ? project.primerPairs : [],
      };
    }
  }
  return null;
}

module.exports = {
  workspaceOverview,
  projectHistory,
  listWorkspaceProjects,
  readRecentProjectIds,
  resolveMostRecentProjectId,
  touchRecentProject,
  getProjectGenomeEntries,
  getProjectFileEntries,
  getProjectProtocolReferences,
  findProjectPrimersForFile,
  projectSummaries,
};
