'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const ReportEvidence = require('../shared/report-evidence');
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
  // Copies must never retain save/open flags or a source manifest filename.
  delete clone.xmlFileName;
  delete clone.loadedFromFile;
  delete clone.justLoaded;
  delete clone.isCurrentlyOpen;
  // A prior sender's lookup keys do not belong in the next handoff.
  if (Array.isArray(clone.experimentRecords)) {
    for (const record of clone.experimentRecords) {
      if (record && typeof record === 'object') delete record.sourceReportRef;
    }
  }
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
  {
    includeChats = true,
    includeAnalyses = true,
    includeMemories = true,
    strictBackup = false,
    confirmWithoutAnalyses,
    sessionStore: sharedSessionStore,
    analysisRunStore: sharedAnalysisRunStore,
  } = {}
) {
  if (typeof projectId !== 'string' || !projectId.trim()) throw new Error('Invalid project identity');
  const repo = new ProjectRepository(userDataDir);
  const catalog = await repo.read();
  if (!catalog.projects || !Object.hasOwn(catalog.projects, projectId)) {
    throw new Error('Project not found in catalog');
  }
  const project = catalog.projects[projectId];
  if (!project || typeof project !== 'object' || (project.id != null && project.id !== projectId)) {
    throw new Error('Invalid project ownership');
  }
  const portableProject = sanitizePortableProject(project);
  // The catalog key is authoritative for older entries without an id field.
  portableProject.id = projectId;
  const chats = [];
  if (includeChats) {
    const sessionStore =
      sharedSessionStore ||
      new WorkspaceChatSessionStore({
        storageFilePath: path.join(userDataDir, 'workspace-chat-sessions.json'),
      });
    const summaries = await sessionStore.listSessions({ projectId });
    for (const summary of summaries) {
      if (!Array.isArray(summary.projects) || summary.projects.length !== 1 || summary.projects[0]?.id !== projectId) {
        throw new Error('Missing or cross-project chat session; use metadata-only backup or resolve its project scope');
      }
      const full = await sessionStore.getSession(summary.id);
      if (!full || full.revision !== summary.revision || !Array.isArray(full.projects) ||
          full.projects.length !== 1 || full.projects[0]?.id !== projectId) {
        throw new Error('Missing or cross-project chat session; use metadata-only backup or resolve its project scope');
      }
      chats.push(full);
    }
    if (strictBackup && JSON.stringify(summaries) !== JSON.stringify(await sessionStore.listSessions({ projectId }))) {
      throw new Error('Chat sessions changed during backup; retry');
    }
  }

  let analyses = [];
  let analysisScope = 'excluded';
  if (includeAnalyses) {
    const runStore =
      sharedAnalysisRunStore ||
      new AnalysisRunStore({
        storageFilePath: path.join(userDataDir, 'workspace-analysis-runs.json'),
      });
    try {
      analyses = await runStore.projectHandoffSummaries(projectId);
      analysisScope = analyses.length ? 'included' : 'empty';
    } catch (error) {
      if (strictBackup || (await confirmWithoutAnalyses?.()) !== true) {
        throw new Error('Cannot read analysis history. No bundle was written. Check the history or exclude analyses.', {
          cause: error,
        });
      }
      analysisScope = 'unreadable';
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
    if (
      strictBackup &&
      (!Array.isArray(res?.memories) ||
        res.memories.some(
          memory =>
            memory.scope !== 'project' ||
            memory.projectId !== projectId ||
            !Array.isArray(memory.projectIds) ||
            memory.projectIds.some(id => id !== projectId)
        ))
    ) {
      throw new Error(
        'Missing or cross-project memory/knowledge export; use metadata-only backup or resolve ownership'
      );
    }
    if (!Array.isArray(res?.memories)) throw new Error('Cannot read project memory and knowledge for handoff.');
    memories = res.memories;
  }

  const payload = {
    project: portableProject,
    chats,
    analyses,
    analysisScope,
    memories,
  };
  const bundle = {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    createdAt: new Date().toISOString(),
    sourceProjectId: projectId,
    manifest: {
      analysisScope: payload.analysisScope,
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

  // Integrity checks alone do not establish project ownership. Shared or
  // unverified records are not portable as one project's private handoff.
  validateHandoffOwnership(bundle);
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
  // Older bundles did not say whether an empty history was requested.
  if (Object.hasOwn(payload, 'analysisScope')) {
    if (
      !Array.isArray(payload.analyses) ||
      manifest.analysisCount !== payload.analyses.length ||
      manifest.analysisScope !== payload.analysisScope ||
      (payload.analyses.length
        ? payload.analysisScope !== 'included'
        : !['empty', 'excluded', 'unreadable'].includes(payload.analysisScope))
    ) {
      throw new Error('Invalid or cross-project analysis scope or count');
    }
  }
  return true;
}

function validateHandoffOwnership(bundle) {
  const { sourceProjectId: pid, payload } = bundle;
  const project = payload?.project;
  if (
    typeof pid !== 'string' || !pid.trim() || !project || Array.isArray(project) ||
    project.id !== pid
  ) throw new Error('Invalid project ownership in handoff');
  const chats = payload.chats ?? [];
  const analyses = payload.analyses ?? [];
  const memories = payload.memories ?? [];
  if (!Array.isArray(chats) || !Array.isArray(analyses) || !Array.isArray(memories)) {
    throw new Error('Invalid handoff context');
  }
  if (
    chats.some(chat => !Array.isArray(chat?.projects) || chat.projects.length !== 1 || chat.projects[0]?.id !== pid)
  ) {
    throw new Error('Missing or cross-project handoff conversation; choose metadata-only backup or resolve scope');
  }
  if (
    analyses.some(run => !Array.isArray(run?.projectIds) || run.projectIds.length !== 1 || run.projectIds[0] !== pid)
  ) {
    throw new Error('Missing or cross-project handoff analysis summary; choose metadata-only backup or resolve scope');
  }
  if (
    memories.some(
      memory =>
        memory?.scope !== 'project' ||
        memory.projectId !== pid ||
        (memory.projectIds != null && (!Array.isArray(memory.projectIds) || memory.projectIds.some(id => id !== pid)))
    )
  ) {
    throw new Error('Missing or cross-project handoff memory/knowledge; choose metadata-only backup or resolve scope');
  }
}

function validateRecoveryBundle(bundle, includeContext = bundle?.payload?.analysisScope !== 'excluded') {
  verifyProjectHandoffBundle(bundle);
  const { project, chats, analyses, memories } = bundle.payload;
  const pid = bundle.sourceProjectId;
  if (
    typeof pid !== 'string' ||
    !pid.trim() ||
    project.id !== pid ||
    (bundle.payload.analysisScope !== undefined &&
      (includeContext
        ? !['included', 'empty'].includes(bundle.payload.analysisScope)
        : bundle.payload.analysisScope !== 'excluded')) ||
    !Array.isArray(chats) ||
    !Array.isArray(analyses) ||
    !Array.isArray(memories) ||
    (!includeContext && (chats.length || analyses.length || memories.length))
  ) {
    throw new Error('Invalid recovery scope');
  }
  const chatIds = new Set();
  for (const chat of chats) {
    if (
      typeof chat?.id !== 'string' ||
      chatIds.has(chat.id) ||
      typeof chat.title !== 'string' ||
      !Array.isArray(chat.projects) ||
      chat.projects.length !== 1 ||
      chat.projects[0]?.id !== pid ||
      !Array.isArray(chat.messages) ||
      chat.messages.length > 1000 ||
      chat.messages.some(
        message => !message || typeof message.message !== 'string' || typeof message.sender !== 'string'
      ) ||
      !Array.isArray(chat.summaries)
    ) {
      throw new Error('Invalid or cross-project recovery conversation');
    }
    chatIds.add(chat.id);
  }
  const memoryIds = new Set();
  const contentKeys = new Set();
  for (const memory of memories) {
    const domain = Object.hasOwn(memory || {}, 'domain')
      ? memory.domain
      : inferDomain(memory?.category, memory?.entryType, memory?.provenance);
    if (
      typeof memory?.id !== 'string' ||
      memoryIds.has(memory.id) ||
      memory.scope !== 'project' ||
      memory.projectId !== pid ||
      !Array.isArray(memory.projectIds) ||
      memory.projectIds.some(id => id !== pid) ||
      typeof memory.content !== 'string' ||
      !memory.content.trim() ||
      memory.content.length > 50000 ||
      !['memory', 'knowledge', 'unclassified'].includes(domain)
    ) {
      throw new Error('Invalid or cross-project recovery memory/knowledge');
    }
    memoryIds.add(memory.id);
    if (memory.status !== 'archived') {
      const key = JSON.stringify([domain, memory.content.trim()]);
      if (contentKeys.has(key)) throw new Error('Duplicate active recovery memory/knowledge');
      contentKeys.add(key);
    }
  }
  if (
    analyses.some(
      run => !run || typeof run !== 'object' || (Array.isArray(run.projectIds) && run.projectIds.some(id => id !== pid))
    )
  ) {
    throw new Error('Invalid or cross-project recovery analysis summary');
  }
}

async function importProjectHandoffBundle(
  userDataDir,
  bundlePath,
  { importChats = true, importMemories = true, recoveryCopy = false, sessionStore: sharedSessionStore } = {}
) {
  const bundle = typeof bundlePath === 'string' ? JSON.parse(await fs.readFile(bundlePath, 'utf8')) : bundlePath;
  if (recoveryCopy) validateRecoveryBundle(bundle);
  else {
    verifyProjectHandoffBundle(bundle);
    validateHandoffOwnership(bundle);
  }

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
            provenance: {
              ...(mem.provenance && typeof mem.provenance === 'object' ? mem.provenance : {}),
              ...(recoveryCopy
                ? { recoverySourceId: mem.id, recoveryOriginalInjectionPolicy: mem.injectionPolicy || 'auto' }
                : {}),
            },
            entities: Array.isArray(mem.entities) ? mem.entities : [],
            status: mem.status || 'verified',
            injectionPolicy: recoveryCopy ? 'manual' : mem.injectionPolicy || 'auto',
            source: 'bundle-import',
            importance: mem.importance,
          };
        })
      : [];
  const analysisSummariesIncluded = bundle.payload.analyses?.length ?? 0;
  const analysisScope = bundle.payload.analysisScope ?? (analysisSummariesIncluded ? 'included' : 'unknown');
  const importedProject = {
    // A checksummed bundle is still untrusted input. Strip source manifest
    // paths/flags again on import even for handoff packages crafted elsewhere.
    ...sanitizePortableProject(bundle.payload.project),
    id: newProjectId,
    hasUnsavedChanges: true,
    metadata: {
      ...(bundle.payload.project.metadata || {}),
      importedFromBundleAt: new Date().toISOString(),
      ...(!recoveryCopy && { handoffAnalysis: { scope: analysisScope, bundleCount: analysisSummariesIncluded } }),
      sourceProjectId: bundle.sourceProjectId || null,
    },
  };

  // The alias locates the source version only. Never trust a supplied alias
  // or let a later, locally authored revision inherit it.
  if (Array.isArray(importedProject.experimentRecords)) {
    for (const record of importedProject.experimentRecords) {
      if (!record || typeof record !== 'object') throw new Error('Invalid experiment record');
      record.sourceReportRef = await ReportEvidence.reference(bundle.sourceProjectId, record);
    }
  }
  if (recoveryCopy) {
    delete importedProject.metadata.handoffAnalysis;
    // Do not create live links into the source project's files. Historical references
    // and analysis summaries are preserved for manual relinking/review.
    importedProject.metadata.recoveryFileReferences = importedProject.files || [];
    importedProject.metadata.recoveryAnalysisSummaries = bundle.payload.analyses || [];
    importedProject.files = [];
    const clearFolders = folders =>
      Array.isArray(folders)
        ? folders.map(folder => ({
            ...folder,
            files: [],
            ...(folder.folders ? { folders: clearFolders(folder.folders) } : {}),
          }))
        : [];
    importedProject.folders = clearFolders(importedProject.folders);
    importedProject.metadata.totalFiles = 0;
    importedProject.metadata.totalSize = 0;
    importedProject.metadata.recoveryStatus = 'incomplete';
    importedProject.name = `${importedProject.name || 'Project'} (Recovery incomplete)`;
  }
  const repo = new ProjectRepository(userDataDir);
  const created = await repo.patch(
    {
      changes: [{ id: newProjectId, project: importedProject, expected: null }],
      recent: { touch: [newProjectId] },
    },
    fs.writeFile,
    fs.writeFile
  );

  let importedChats = 0;
  let importedMemories = 0;
  try {
    // The catalog owns the revision format. A fresh read would mask a
    // concurrent edit. Check the creation receipt before copying any context.
    const revision = created?.revisions?.[newProjectId];
    if (recoveryCopy && !revision) throw new Error('Missing recovery copy revision');
    if (importChats && Array.isArray(bundle.payload.chats) && bundle.payload.chats.length) {
      const sessionStore =
        sharedSessionStore ||
        new WorkspaceChatSessionStore({
          storageFilePath: path.join(userDataDir, 'workspace-chat-sessions.json'),
        });
      for (const chat of bundle.payload.chats) {
        const savedChat = await sessionStore.saveSession({
          ...(recoveryCopy ? { preserveExisting: true } : {}),
          title: chat.title,
          projects: [{ id: newProjectId, name: importedProject.name || newProjectId }],
          summaries: chat.summaries,
          scope: chat.scope,
          messages: chat.messages,
          createdAt: chat.createdAt,
        });
        if (
          recoveryCopy &&
          (!savedChat?.id ||
            savedChat.messages?.length !== chat.messages.length ||
            savedChat.projects?.length !== 1 ||
            savedChat.projects[0].id !== newProjectId)
        ) {
          throw new Error('Conversation copy result could not be verified');
        }
        importedChats += 1;
      }
    }

    const memoryImport = memoryEntries.length
      ? await runLongTermMemoryDatabase(userDataDir, {
          action: 'import_entries',
          entries: recoveryCopy
            ? [...memoryEntries].sort((a, b) => Number(b.status === 'archived') - Number(a.status === 'archived'))
            : memoryEntries,
        })
      : { imported: 0, deduplicated: 0 };
    importedMemories = memoryImport.imported + memoryImport.deduplicated;
    if (recoveryCopy) {
      if (memoryImport.imported !== memoryEntries.length || memoryImport.deduplicated !== 0) {
        throw new Error('Memory/knowledge import count could not be verified');
      }
      const complete = {
        ...importedProject,
        name: `${bundle.payload.project.name || 'Project'} (Recovered copy)`,
        metadata: {
          ...importedProject.metadata,
          recoveryStatus: 'complete',
          recoveryReceipt: { importedChats, importedMemories, completedAt: new Date().toISOString() },
        },
      };
      await repo.patch(
        {
          changes: [
            {
              id: newProjectId,
              expected: revision,
              project: complete,
            },
          ],
        },
        fs.writeFile,
        fs.writeFile
      );
      importedProject.name = complete.name;
    }
  } catch (error) {
    if (recoveryCopy) {
      throw new Error(
        `Incomplete recovery copy ${newProjectId}: ${importedChats} chats and ${importedMemories} memory records confirmed. Original records unchanged. ${error.message}`
      );
    }
    throw error;
  }

  return {
    projectId: newProjectId,
    projectName: importedProject.name || newProjectId,
    importedChats,
    importedMemories,
    analysisScope,
    analysisSummariesIncluded,
  };
}

module.exports = {
  BUNDLE_FORMAT,
  BUNDLE_VERSION,
  createProjectHandoffBundle,
  verifyProjectHandoffBundle,
  validateRecoveryBundle,
  importProjectHandoffBundle,
};
