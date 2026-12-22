'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { isGenomeSource, genomeSourceId } = require('./genome-source');

// Project Manager owns projects.json. Only expose references and source IDs to
// ChatBox. Project entries are metadata, never authorization to read a file.
function collectProjectGenomeEntries(project) {
  const entries = [];
  const seen = new Set();
  const root = project?.dataFolderPath;
  for (const file of Array.isArray(project?.files) ? project.files : []) {
    const source = file?.absolutePath || file?.path;
    if (!isGenomeSource(source)) continue;
    let fullPath = source;
    if (!path.isAbsolute(source)) {
      if (typeof root !== 'string' || !path.isAbsolute(root)) continue;
      fullPath = path.resolve(root, source);
      const relative = path.relative(root, fullPath);
      if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) continue;
    }
    const normalized = path.normalize(fullPath);
    const genomeId = genomeSourceId(normalized);
    if (seen.has(genomeId)) continue;
    seen.add(genomeId);
    entries.push({ genomeId, filePath: normalized });
  }
  return entries;
}

async function readProjectsFile(directory) {
  try {
    return JSON.parse(await fs.readFile(path.join(directory, 'projects.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function listWorkspaceProjects(directory, index = null) {
  const cached = await index?.query('projects');
  return cached ?? projectSummaries(await readProjectsFile(directory));
}

function projectSummaries(data) {
  if (!data) return [];

  const projects = [];
  for (const [id, project] of Object.entries(data?.projects || {})) {
    if (!id || !project || typeof project.name !== 'string' || !project.name.trim()) continue;
    const entries = collectProjectGenomeEntries(project);
    projects.push({ id, name: project.name.trim(), genomeIds: entries.map(e => e.genomeId) });
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name));
}

// Main-process only: callers MUST still validate each returned path via
// assertAllowedFileAccess() before reading.
async function getProjectGenomeEntries(directory, projectId) {
  if (typeof projectId !== 'string' || !projectId) return null;
  const data = await readProjectsFile(directory);
  const project = data?.projects?.[projectId];
  if (!project || typeof project.name !== 'string' || !project.name.trim()) return null;
  return {
    id: projectId,
    name: project.name.trim(),
    entries: collectProjectGenomeEntries(project),
  };
}

module.exports = { listWorkspaceProjects, getProjectGenomeEntries, projectSummaries };
