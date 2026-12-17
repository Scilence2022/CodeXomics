'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { isGenomeSource, genomeSourceId } = require('./genome-source');

// Project Manager owns projects.json. Only expose references and source IDs to
// ChatBox. Project entries are metadata, never authorization to read a file.
async function listWorkspaceProjects(directory) {
  let data;
  try {
    data = JSON.parse(await fs.readFile(path.join(directory, 'projects.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }

  const projects = [];
  for (const [id, project] of Object.entries(data?.projects || {})) {
    if (!id || !project || typeof project.name !== 'string' || !project.name.trim()) continue;
    const genomeIds = new Set();
    const root = project.dataFolderPath;
    for (const file of Array.isArray(project.files) ? project.files : []) {
      const source = file?.absolutePath || file?.path;
      if (!isGenomeSource(source)) continue;
      let fullPath = source;
      if (!path.isAbsolute(source)) {
        if (typeof root !== 'string' || !path.isAbsolute(root)) continue;
        fullPath = path.resolve(root, source);
        const relative = path.relative(root, fullPath);
        if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) continue;
      }
      genomeIds.add(genomeSourceId(path.normalize(fullPath)));
    }
    projects.push({ id, name: project.name.trim(), genomeIds: [...genomeIds] });
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = { listWorkspaceProjects };
