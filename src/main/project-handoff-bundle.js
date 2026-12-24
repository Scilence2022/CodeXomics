'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { ProjectRepository } = require('./project-catalog');
const { WorkspaceChatSessionStore } = require('./workspace-chat-session-store');
const { AnalysisRunStore } = require('./analysis-run-store');
const { runLongTermMemoryDatabase, inferDomain } = require('./long-term-memory-sqlite');

const BUNDLE_FORMAT = 'codexomics-project-bundle';
const BUNDLE_VERSION = 1;

const sha256 = value =>
  createHash('sha256')
    .update(typeof value === 'string' ? value : JSON.stringify(value))
    .digest('hex');

function sanitizePortableProject(project) {
  const clone = structuredClone(project);
  delete clone.projectFilePath;
  delete clone.xmlFilePath;
  delete clone.filePath;
  delete clone.dataFolderPath;
  delete clone.location;
  if (Array.isArray(clone.files)) {
    clone.files = clone.files.map(file => {
      if (!file || typeof file !== 'object') return file;
      const copy = { ...file };
      if (copy.locationKind === 'internal' || (copy.path && !path.isAbsolute(copy.path))) {
        delete copy.absolutePath;
      }
      return copy;
    });
  }
  return clone;
}

async function createProjectHandoffBundle(
  userDataDir,
  projectId,
  destinationPath,
  { includeChats = true, includeAnalyses = true, includeMemories = true } = {}
) {
  if (typeof projectId !== 'string' || !projectId.trim()) throw new Error('Invalid project identity');
  const repo = new ProjectRepository(userDataDir);
  const catalog = await repo.read();
  const project = catalog.projects?.[projectId];
  if (!project) throw new Error('Project not found in catalog');

  const portableProject = sanitizePortableProject(project);
  const chats = [];
  if (includeChats) {
    const sessionStore = new WorkspaceChatSessionStore({
      storageFilePath: path.join(userDataDir, 'workspace-chat-sessions.json'),
    });
    const summaries = await sessionStore.listSessions({ projectId });
    for (const summary of summaries) {
      const full = await sessionStore.getSession(summary.id);
      if (full) chats.push(full);
    }
  }

  let analyses = [];
  if (includeAnalyses) {
    const runStore = new AnalysisRunStore({
      storageFilePath: path.join(userDataDir, 'workspace-analysis-runs.json'),
    });
    try {
      const runs = await runStore.listRuns({ projectId, limit: runStore.maxRuns ?? 100 });
      const provenance = await runStore.listRunProvenance({ projectId, limit: runStore.maxRuns ?? 100 });
      const provById = new Map(provenance.map(item => [item.runId, item.inputs]));
      analyses = runs.map(run => ({ ...run, inputs: provById.get(run.runId) || [] }));
    } catch {
      analyses = [];
    }
  }

  let memories = [];
  if (includeMemories) {
    // Handoff is a deliberate project-wide snapshot, not a domain-specific export.
    // Preserve both domains (including quarantined legacy entries and archived records).
    const res = await runLongTermMemoryDatabase(userDataDir, {
      action: 'export_entries',
      scope: 'project',
      projectId,
      includeArchived: true,
    });
    memories = Array.isArray(res?.memories) ? res.memories : [];
  }

  const payload = {
    project: portableProject,
    chats,
    analyses,
    memories,
  };
  const bundle = {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    createdAt: new Date().toISOString(),
    sourceProjectId: projectId,
    manifest: {
      projectName: portableProject.name || projectId,
      fileCount: Array.isArray(portableProject.files) ? portableProject.files.length : 0,
      chatCount: chats.length,
      analysisCount: analyses.length,
      memoryCount: memories.length,
      checksums: {
        project: sha256(payload.project),
        chats: sha256(payload.chats),
        analyses: sha256(payload.analyses),
        memories: sha256(payload.memories),
        payload: sha256(payload),
      },
    },
    payload,
  };

  if (destinationPath) {
    const temp = `${destinationPath}.${randomUUID()}.tmp`;
    await fs.writeFile(temp, JSON.stringify(bundle, null, 2), 'utf8');
    await fs.rename(temp, destinationPath);
  }
  return bundle;
}

function verifyProjectHandoffBundle(bundle) {
  if (!bundle || typeof bundle !== 'object') throw new Error('Invalid handoff bundle');
  if (bundle.format !== BUNDLE_FORMAT || bundle.version !== BUNDLE_VERSION) {
    throw new Error('Unsupported handoff bundle format or version');
  }
  const { manifest, payload } = bundle;
  if (!manifest?.checksums || !payload?.project || typeof payload.project !== 'object') {
    throw new Error('Incomplete handoff bundle manifest');
  }
  if (sha256(payload.project) !== manifest.checksums.project) throw new Error('Project checksum mismatch');
  if (sha256(payload.chats || []) !== manifest.checksums.chats) throw new Error('Chats checksum mismatch');
  if (sha256(payload.analyses || []) !== manifest.checksums.analyses) throw new Error('Analyses checksum mismatch');
  if (sha256(payload.memories || []) !== manifest.checksums.memories) throw new Error('Memories checksum mismatch');
  if (sha256(payload) !== manifest.checksums.payload) throw new Error('Bundle payload checksum mismatch');
  return true;
}

async function importProjectHandoffBundle(userDataDir, bundlePath, { importChats = true, importMemories = true } = {}) {
  const raw = await fs.readFile(bundlePath, 'utf8');
  const bundle = JSON.parse(raw);
  verifyProjectHandoffBundle(bundle);

  const newProjectId = `proj_${randomUUID()}`;
  const memoryEntries =
    importMemories && Array.isArray(bundle.payload.memories)
      ? bundle.payload.memories.map(mem => {
          if (!mem || typeof mem.content !== 'string' || !mem.content.trim() || mem.content.length > 50000) {
            throw new Error('Invalid memory/knowledge entry in project bundle');
          }
          // v1 bundles predate the domain field. Do not assume ambiguous records are memories.
          const domain = Object.hasOwn(mem, 'domain')
            ? mem.domain
            : inferDomain(mem.category, mem.entryType, mem.provenance);
          if (!['memory', 'knowledge', 'unclassified'].includes(domain)) {
            throw new Error('Invalid memory/knowledge domain in project bundle');
          }
          return {
            domain,
            scope: 'project',
            projectId: newProjectId,
            category: mem.category || 'fact',
            entryType: mem.entryType || mem.category || 'fact',
            title: mem.title || '',
            summary: mem.summary || '',
            content: mem.content,
            tags: Array.isArray(mem.tags) ? mem.tags : [],
            provenance: mem.provenance && typeof mem.provenance === 'object' ? mem.provenance : {},
            entities: Array.isArray(mem.entities) ? mem.entities : [],
            status: mem.status || 'verified',
            injectionPolicy: mem.injectionPolicy || 'auto',
            source: 'bundle-import',
            importance: mem.importance,
          };
        })
      : [];
  const importedProject = {
    ...structuredClone(bundle.payload.project),
    id: newProjectId,
    hasUnsavedChanges: true,
    metadata: {
      ...(bundle.payload.project.metadata || {}),
      importedFromBundleAt: new Date().toISOString(),
      sourceProjectId: bundle.sourceProjectId || null,
    },
  };

  const repo = new ProjectRepository(userDataDir);
  await repo.patch(
    {
      changes: [{ id: newProjectId, project: importedProject, expected: null }],
      recent: { touch: [newProjectId] },
    },
    fs.writeFile,
    fs.writeFile
  );

  let importedChats = 0;
  if (importChats && Array.isArray(bundle.payload.chats) && bundle.payload.chats.length) {
    const sessionStore = new WorkspaceChatSessionStore({
      storageFilePath: path.join(userDataDir, 'workspace-chat-sessions.json'),
    });
    for (const chat of bundle.payload.chats) {
      await sessionStore.saveSession({
        title: chat.title,
        projects: [{ id: newProjectId, name: importedProject.name || newProjectId }],
        summaries: chat.summaries,
        scope: chat.scope,
        messages: chat.messages,
        createdAt: chat.createdAt,
      });
      importedChats += 1;
    }
  }

  const memoryImport = memoryEntries.length
    ? await runLongTermMemoryDatabase(userDataDir, { action: 'import_entries', entries: memoryEntries })
    : { imported: 0, deduplicated: 0 };
  const importedMemories = memoryImport.imported + memoryImport.deduplicated;

  return {
    projectId: newProjectId,
    projectName: importedProject.name || newProjectId,
    importedChats,
    importedMemories,
    analysisSummariesIncluded: Array.isArray(bundle.payload.analyses) ? bundle.payload.analyses.length : 0,
  };
}

module.exports = {
  BUNDLE_FORMAT,
  BUNDLE_VERSION,
  createProjectHandoffBundle,
  verifyProjectHandoffBundle,
  importProjectHandoffBundle,
};
