'use strict';

const { createHash } = require('node:crypto');
const { runCatalogDatabase } = require('./project-catalog-sqlite');

const digest = content => createHash('sha256').update(content).digest('hex');

async function applySqlPatch(database, patch, publish) {
  const { changes, recent, manifest } = patch;
  const commit = payload => runCatalogDatabase(database, { action: 'commit', ...payload });
  if (!manifest) return commit({ changes, recent });
  const { id, content } = manifest;
  const change = changes[0];
  if (changes.length !== 1 || change.id !== id || change.project?.id !== id || typeof content !== 'string') {
    throw new Error('Invalid project file update');
  }
  const target = manifest.destination || change.project.projectFilePath || change.project.xmlFilePath;
  if (typeof target !== 'string' || !target) throw new Error('Invalid project destination');
  const pending = {
    id,
    target,
    redirect: Boolean(manifest.destination),
    sha256: digest(content),
    bytes: Buffer.byteLength(content),
  };
  const stage = await commit({
    changes: [{ ...change, project: { ...change.project, hasUnsavedChanges: true } }],
    recent,
    pending,
  });
  let published = false;
  try {
    await publish(target, content, manifest.createOnly === true);
    published = true;
    return await commit({ confirm: [{ id, expected: stage.revisions[id] }] });
  } catch (error) {
    return {
      ...stage,
      success: false,
      error: published ? 'Project file saved but the catalog update failed: ' + error.message : error.message,
    };
  }
}

async function recoverSql(database, readManifest) {
  const load = () => runCatalogDatabase(database, { action: 'load' });
  let result = await load();
  const confirm = [];
  for (const record of result.catalog.pendingManifestSaves || []) {
    const { id, target, bytes, sha256, version } = record;
    if (result.revisions[id] !== version || !result.catalog.projects[id]?.hasUnsavedChanges) continue;
    try {
      const content = await readManifest(target, bytes);
      if (content?.length === bytes && digest(content) === sha256) confirm.push({ id, expected: version });
    } catch {
      // A draft remains available while its destination is offline or not authorized.
    }
  }
  if (confirm.length) {
    await runCatalogDatabase(database, { action: 'commit', confirm });
    result = await load();
  }
  return { ...result, backend: 'sqlite' };
}

module.exports = { applySqlPatch, recoverSql };
