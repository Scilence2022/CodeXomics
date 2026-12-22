'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { activeDatabase } = require('./project-storage-route');
const { runCatalogDatabase } = require('./project-catalog-sqlite');
const { collectProjectGenomeEntries, projectSummaries } = require('./project-references');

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

// Main-process only: callers MUST still validate each returned path via
// assertAllowedFileAccess() before reading.
async function getProjectGenomeEntries(directory, projectId) {
  if (typeof projectId !== 'string' || !projectId) return null;
  const database = await activeDatabase(directory);
  const project = database
    ? (await runCatalogDatabase(database, { action: 'project', id: projectId })).project
    : (await readProjectsFile(directory))?.projects?.[projectId];
  if (!project || typeof project.name !== 'string' || !project.name.trim()) return null;
  return {
    id: projectId,
    name: project.name.trim(),
    entries: collectProjectGenomeEntries(project),
  };
}

async function workspaceOverview(directory, index, sessions, runStore) {
  const links = { session: sessions.flatMap(session => (session.projects || []).map(ref => [ref.id, session.id])) };
  if (runStore) {
    try {
      const runs = await runStore.listRuns({ limit: runStore.maxRuns ?? 100 });
      links.run = runs.flatMap(run => run.projectIds.map(id => [id, run.runId]));
    } catch (error) {
      console.warn('[WorkspaceChat] Could not read analysis history:', error.message);
    }
  }
  const database = await activeDatabase(directory);
  if (database) return runCatalogDatabase(database, { action: 'workspace', links });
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

module.exports = { workspaceOverview, listWorkspaceProjects, getProjectGenomeEntries, projectSummaries };
