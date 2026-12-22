'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const lockfile = require('proper-lockfile');

function revision(project) {
  return project ? createHash('sha256').update(JSON.stringify(project)).digest('hex') : null;
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

async function readCatalog(directory) {
  const data = await readJson(path.join(directory, 'projects.json'), { projects: {} });
  if (!data?.projects || typeof data.projects !== 'object' || Array.isArray(data.projects)) {
    throw new Error('Invalid project catalog');
  }
  // A catalog write folds the recent IDs into the snapshot and rotates its
  // generation. A leftover overlay from before that write is then harmless.
  const overlay = await readJson(path.join(directory, 'recent-projects.json'), null);
  const recent = overlay && overlay.generation === data.catalogGeneration ? overlay.ids : (data.recentProjects ?? []);
  if (!Array.isArray(recent)) throw new Error('Invalid recent project list');
  data.recentProjects = [...new Set(recent)].filter(id => Object.hasOwn(data.projects, id)).slice(0, 10);
  return data;
}

function revisions(projects) {
  return Object.fromEntries(Object.entries(projects).map(([id, project]) => [id, revision(project)]));
}

// A renderer submits only the records it edited. Serialize read/compare/replace
// across app instances, not just the writes issued by one main process.
async function withCatalogLock(directory, operation) {
  const file = path.join(directory, 'projects.json');
  const release = await lockfile.lock(file, {
    realpath: false,
    retries: { retries: 30, minTimeout: 25, maxTimeout: 100 },
  });
  try {
    return await operation(await readCatalog(directory), file);
  } finally {
    await release();
  }
}

async function patchCatalog(directory, patch, write, publish) {
  return withCatalogLock(directory, async (data, file) => {
    const { changes, recent } = patch;
    const updated = new Map();
    for (const { id, expected, project } of changes) {
      if (typeof id !== 'string' || !id || (project !== null && project?.id !== id)) {
        throw new Error('Invalid project change');
      }
      const current = Object.hasOwn(data.projects, id) ? data.projects[id] : null;
      const next = revision(project);
      const actual = revision(current);
      if (actual !== expected && (patch.manifest || actual !== next)) {
        throw new Error('Project changed elsewhere. Reopen it before saving.');
      }
      if (project === null) delete data.projects[id];
      else {
        Object.defineProperty(data.projects, id, {
          value: project,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
      updated.set(id, next);
    }
    let ids = data.recentProjects;
    if (recent?.clear) ids = [];
    for (const id of recent?.touch || []) {
      if (!Object.hasOwn(data.projects, id)) throw new Error('Project is no longer registered');
      ids = [id, ...ids.filter(other => other !== id)];
    }
    data.recentProjects = ids.filter(id => Object.hasOwn(data.projects, id)).slice(0, 10);
    let fileError = null;
    if (patch.manifest) {
      const { id, content } = patch.manifest;
      if (!updated.get(id) || typeof content !== 'string') throw new Error('Invalid project file update');
      const project = data.projects[id];
      try {
        await publish(project.projectFilePath || project.xmlFilePath, content);
      } catch (error) {
        // Retain the draft, as the original autosave path did. The caller
        // needs its new revision to retry without accepting stale changes.
        project.hasUnsavedChanges = true;
        updated.set(id, revision(project));
        fileError = error.message || 'Project file was not saved';
      }
    }
    if (changes.length) {
      data.catalogGeneration = randomUUID();
      data.lastSaved = new Date().toISOString();
      try {
        await write(file, JSON.stringify(data, null, 2));
      } catch (error) {
        if (patch.manifest && !fileError) {
          throw new Error('Project file saved but the catalog update failed: ' + error.message);
        }
        throw error;
      }
    } else if (recent) {
      await write(
        path.join(directory, 'recent-projects.json'),
        JSON.stringify({ generation: data.catalogGeneration, ids: data.recentProjects })
      );
    }
    return {
      success: !fileError,
      error: fileError,
      revisions: Object.fromEntries(updated),
      recentProjects: data.recentProjects,
    };
  });
}
module.exports = { readCatalog, patchCatalog, revisions };
