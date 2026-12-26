'use strict';

const path = require('node:path');
const { isGenomeSource, genomeSourceId } = require('./genome-source');

function resolveProjectFilePath(root, source) {
  if (typeof source !== 'string' || !source) return null;
  if (path.isAbsolute(source)) return path.normalize(source);
  if (typeof root !== 'string' || !path.isAbsolute(root)) return null;
  const fullPath = path.resolve(root, source);
  const relative = path.relative(root, fullPath);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return null;
  return fullPath;
}

// Project Manager owns the catalog. Only expose references and source IDs to
// ChatBox. Project entries are metadata, never authorization to read a file.
function collectProjectGenomeEntries(project) {
  const entries = [];
  const seen = new Set();
  const root = project?.dataFolderPath;
  for (const file of Array.isArray(project?.files) ? project.files : []) {
    const source = file?.absolutePath || file?.path;
    if (!isGenomeSource(source)) continue;
    const normalized = resolveProjectFilePath(root, source);
    if (!normalized) continue;
    const genomeId = genomeSourceId(normalized);
    if (seen.has(genomeId)) continue;
    seen.add(genomeId);
    entries.push({ genomeId, filePath: normalized });
  }
  return entries;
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

module.exports = { resolveProjectFilePath, collectProjectGenomeEntries, projectSummaries };
