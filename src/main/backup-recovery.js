'use strict';

const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { ProjectRepository } = require('./project-catalog');
const {
  createProjectHandoffBundle,
  validateRecoveryBundle,
  importProjectHandoffBundle,
} = require('./project-handoff-bundle');

const FORMAT = 'codexomics-project-recovery';
const MAX_BYTES = 100 * 1024 * 1024;
const hash = data => createHash('sha256').update(data).digest('hex');
const json = value => JSON.stringify(value);
const defaults = () => ({
  version: 1,
  directory: '',
  scope: 'all',
  projectId: null,
  context: false,
  automatic: false,
  intervalDays: 1,
  retention: 7,
  owned: [],
  lastAttempt: null,
  lastAutomaticAttempt: null,
  lastSuccess: null,
  lastError: null,
});
const namePattern = /^codexomics-auto-[0-9a-f-]{36}\.backup\.json$/;

function verifyBackup(value) {
  if (
    !value ||
    value.format !== FORMAT ||
    value.version !== 1 ||
    !Array.isArray(value.bundles) ||
    !value.bundles.length ||
    typeof value.createdAt !== 'string' ||
    typeof value.context !== 'boolean'
  ) {
    throw new Error('Invalid project recovery backup');
  }
  const { digest, ...payload } = value;
  if (hash(json(payload)) !== digest) throw new Error('Backup integrity mismatch');
  const ids = new Set();
  const projects = value.bundles.map(bundle => {
    validateRecoveryBundle(bundle, value.context);
    if (
      typeof bundle.sourceProjectId !== 'string' ||
      ids.has(bundle.sourceProjectId) ||
      !Array.isArray(bundle.payload.chats) ||
      !Array.isArray(bundle.payload.analyses) ||
      !Array.isArray(bundle.payload.memories)
    ) {
      throw new Error('Invalid project bundle in backup');
    }
    ids.add(bundle.sourceProjectId);
    if (
      bundle.payload.project.id !== bundle.sourceProjectId ||
      bundle.payload.chats.some(
        chat => !Array.isArray(chat.projects) || chat.projects.some(ref => ref.id !== bundle.sourceProjectId)
      ) ||
      bundle.payload.memories.some(
        memory => typeof memory?.content !== 'string' || !memory.content.trim() || memory.content.length > 50000
      )
    ) {
      throw new Error('Invalid project ownership or context record');
    }
    const files = bundle.payload.project.files || [];
    if (!Array.isArray(files)) throw new Error('Invalid file references');
    const availability = value.availability?.[bundle.sourceProjectId] || {
      available: 0,
      missing: 0,
      unknown: files.length,
    };
    const counts = ['available', 'missing', 'unknown'].map(key => availability[key]);
    if (!counts.every(n => Number.isInteger(n) && n >= 0) || counts.reduce((a, b) => a + b, 0) !== files.length) {
      throw new Error('Invalid file availability counts');
    }
    return {
      projectId: bundle.sourceProjectId,
      name: String(bundle.payload.project.name || bundle.sourceProjectId),
      referencedFiles: files.length,
      availability,
      chats: bundle.payload.chats.length,
      memories: bundle.payload.memories.length,
      analysisSummaries: bundle.payload.analyses.length,
    };
  });
  return { createdAt: value.createdAt, projects, context: value.context, sourceBytesIncluded: false };
}

async function readBounded(file) {
  const st = await fs.lstat(file);
  if (!st.isFile() || st.size > MAX_BYTES) throw new Error('Invalid or oversized backup file');
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.ino !== st.ino || opened.dev !== st.dev || opened.size > MAX_BYTES) {
      throw new Error('Backup file changed');
    }
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || bytes.length !== opened.size) {
      throw new Error('Backup file changed during verification');
    }
    return bytes;
  } finally {
    await handle.close();
  }
}
async function publish(file, bytes, replace = false) {
  const temp = path.join(path.dirname(file), randomUUID() + '.tmp');
  const handle = await fs.open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (replace) await fs.rename(temp, file);
    else await fs.link(temp, file);
  } finally {
    await fs.unlink(temp).catch(() => {});
  }
}

class BackupRecovery {
  constructor(userData, { clock = () => Date.now(), sessionStore, analysisRunStore } = {}) {
    this.userData = userData;
    this.clock = clock;
    this.sessionStore = sessionStore;
    this.analysisRunStore = analysisRunStore;
    this.statePath = path.join(userData, 'backup-recovery-settings.json');
    this.queue = Promise.resolve();
  }
  async _state() {
    try {
      const raw = JSON.parse(await readBounded(this.statePath));
      if (raw.version !== 1 || typeof raw.automatic !== 'boolean' || !Array.isArray(raw.owned)) {
        throw new Error('Invalid backup settings');
      }
      return { ...defaults(), ...raw };
    } catch (error) {
      if (error.code === 'ENOENT') return defaults();
      throw error;
    }
  }
  async _save(state) {
    await publish(this.statePath, json(state), true);
  }
  serialize(action) {
    const run = this.queue.then(action);
    this.queue = run.catch(() => {});
    return run;
  }
  async status() {
    const state = await this._state();
    const catalog = await new ProjectRepository(this.userData).read();
    const { owned, ...publicState } = state;
    return {
      ...publicState,
      projects: Object.entries(catalog.projects).map(([id, project]) => ({ id, name: String(project.name || id) })),
    };
  }
  async selectDirectory(directory) {
    return this.serialize(async () => {
      const real = await fs.realpath(directory);
      if (!(await fs.lstat(real)).isDirectory()) throw new Error('Select a directory');
      const state = await this._state();
      state.directory = real;
      await this._save(state);
      return real;
    });
  }
  async configure(input) {
    return this.serialize(async () => {
      const state = await this._state();
      if (
        !['all', 'project'].includes(input?.scope) ||
        typeof input.context !== 'boolean' ||
        typeof input.automatic !== 'boolean' ||
        ![1, 7].includes(input.intervalDays) ||
        !Number.isInteger(input.retention) ||
        input.retention < 1 ||
        input.retention > 30
      ) {
        throw new Error('Invalid backup preferences');
      }
      if (input.scope === 'project') {
        const catalog = await new ProjectRepository(this.userData).read();
        if (!Object.hasOwn(catalog.projects, input.projectId)) throw new Error('Select a valid project');
      }
      if (input.automatic && !state.directory) {
        throw new Error('Select a backup directory before enabling automatic backups');
      }
      Object.assign(state, {
        scope: input.scope,
        projectId: input.scope === 'project' ? input.projectId : null,
        context: input.context,
        automatic: input.automatic,
        intervalDays: input.intervalDays,
        retention: input.retention,
      });
      await this._save(state);
      return { success: true };
    });
  }
  async run(automatic = false) {
    return this.serialize(async () => {
      const state = await this._state();
      if (
        automatic &&
        (!state.automatic ||
          (state.lastAutomaticAttempt && this.clock() - state.lastAutomaticAttempt < state.intervalDays * 86400000))
      ) {
        return null;
      }
      if (!state.directory) throw new Error('Choose a backup directory first');
      state.lastAttempt = this.clock();
      if (automatic) state.lastAutomaticAttempt = state.lastAttempt;
      try {
        if ((await fs.realpath(state.directory)) !== state.directory) throw new Error('Backup directory changed');
        const catalog = await new ProjectRepository(this.userData).read();
        const ids = state.scope === 'project' ? [state.projectId] : Object.keys(catalog.projects).sort();
        if (!ids.length || ids.some(id => !Object.hasOwn(catalog.projects, id))) {
          throw new Error('No matching project found');
        }
        const bundles = [];
        let bundleBytes = 2; // Array brackets, then one comma per additional project.
        const availability = Object.create(null);
        for (const id of ids) {
          const project = catalog.projects[id];
          const availabilityRecord = { available: 0, missing: 0, unknown: 0 };
          for (const file of project.files || []) {
            let target = file?.absolutePath || file?.path;
            if (typeof target !== 'string' || !target) {
              availabilityRecord.unknown++;
              continue;
            }
            if (!path.isAbsolute(target)) {
              if (!project.dataFolderPath || !path.isAbsolute(project.dataFolderPath)) {
                availabilityRecord.unknown++;
                continue;
              }
              target = path.resolve(project.dataFolderPath, target);
            }
            try {
              if ((await fs.stat(target)).isFile()) availabilityRecord.available++;
              else availabilityRecord.unknown++;
            } catch (error) {
              if (error.code === 'ENOENT') availabilityRecord.missing++;
              else availabilityRecord.unknown++;
            }
          }
          availability[id] = availabilityRecord;
          bundles.push(
            await createProjectHandoffBundle(this.userData, id, null, {
              includeChats: state.context,
              includeMemories: state.context,
              includeAnalyses: state.context,
              strictBackup: true,
              sessionStore: this.sessionStore,
              analysisRunStore: this.analysisRunStore,
            })
          );
          bundleBytes += Buffer.byteLength(json(bundles[bundles.length - 1])) + (bundles.length > 1 ? 1 : 0);
          if (bundleBytes > MAX_BYTES) {
            throw new Error('Backup exceeds 100 MiB; select fewer projects or metadata only');
          }
        }
        const after = await new ProjectRepository(this.userData).read();
        if (
          ids.some(id => json(catalog.projects[id]) !== json(after.projects[id])) ||
          (state.scope === 'all' && json(ids) !== json(Object.keys(after.projects).sort()))
        ) {
          throw new Error('Project catalog changed during backup; retry');
        }
        const payload = {
          format: FORMAT,
          version: 1,
          createdAt: new Date(this.clock()).toISOString(),
          context: state.context,
          availability,
          bundles,
        };
        const envelope = { ...payload, digest: hash(json(payload)) };
        const bytes = json(envelope);
        if (Buffer.byteLength(bytes) > MAX_BYTES) throw new Error('Backup exceeds 100 MiB');
        verifyBackup(envelope);
        const name = 'codexomics-' + (automatic ? 'auto-' : 'manual-') + randomUUID() + '.backup.json';
        const file = path.join(state.directory, name);
        await publish(file, bytes);
        if (automatic) {
          state.owned.push({ directory: state.directory, name, digest: hash(bytes), createdAt: this.clock() });
        }
        state.lastSuccess = this.clock();
        state.lastError = null;
        await this._save(state);
        let retentionWarning = null;
        if (automatic) {
          try {
            await this._prune(state);
          } catch (error) {
            retentionWarning = String(error.message || error);
            state.lastError = `Backup saved; retention failed: ${retentionWarning}`;
            await this._save(state);
          }
        }
        return { path: file, preview: verifyBackup(envelope), retentionWarning };
      } catch (error) {
        state.lastError = String(error.message || error);
        await this._save(state);
        throw error;
      }
    });
  }
  async _prune(state) {
    const owned = state.owned
      .filter(record => record.directory === state.directory)
      .sort((a, b) => b.createdAt - a.createdAt);
    for (const record of owned.slice(state.retention)) {
      if (!namePattern.test(record.name) || (await fs.realpath(state.directory)) !== state.directory) continue;
      const file = path.join(state.directory, record.name);
      try {
        const before = await fs.lstat(file);
        if (!before.isFile() || before.nlink !== 1) continue;
        const bytes = await readBounded(file);
        // Both ownership receipt and exact original bytes must match. Never prune an unrelated or modified backup.
        if (hash(bytes) !== record.digest) continue;
        const after = await fs.lstat(file);
        if (
          !after.isFile() ||
          before.ino !== after.ino ||
          before.dev !== after.dev ||
          before.size !== after.size ||
          before.mtimeMs !== after.mtimeMs ||
          after.nlink !== 1
        ) {
          continue;
        }
        await fs.unlink(file);
        state.owned = state.owned.filter(item => item !== record);
      } catch (error) {
        if (error.code === 'ENOENT') state.owned = state.owned.filter(item => item !== record);
        else throw error;
      }
    }
    await this._save(state);
  }
  async read(file) {
    const value = JSON.parse(await readBounded(file));
    return { value, preview: verifyBackup(value) };
  }
  async restore(value) {
    return this.serialize(async () => {
      const preview = verifyBackup(value);
      const { WorkspaceChatSessionStore } = require('./workspace-chat-session-store');
      const sessions =
        this.sessionStore ||
        new WorkspaceChatSessionStore({ storageFilePath: path.join(this.userData, 'workspace-chat-sessions.json') });
      const totalChats = preview.projects.reduce((count, project) => count + project.chats, 0);
      if (totalChats && (await sessions.listSessions()).length + totalChats > 100) {
        throw new Error(
          'Restore would exceed chat capacity; no existing chat will be evicted. Restore metadata-only or free capacity manually.'
        );
      }
      const restored = [];
      for (const bundle of value.bundles) {
        try {
          restored.push(
            await importProjectHandoffBundle(this.userData, bundle, { recoveryCopy: true, sessionStore: sessions })
          );
        } catch (error) {
          const ids = preview.projects.map(project => project.projectId);
          const progress = {
            completed: ids.slice(0, restored.length),
            failed: bundle.sourceProjectId,
            pending: ids.slice(restored.length + 1),
          };
          throw Object.assign(
            new Error(
              'Restore stopped. Completed: ' +
                (progress.completed.join(', ') || 'none') +
                '. Failed: ' +
                progress.failed +
                '. Not started: ' +
                (progress.pending.join(', ') || 'none') +
                '. Partial copies may exist. Original projects unchanged. ' +
                error.message
            ),
            { progress }
          );
        }
      }
      return restored;
    });
  }
}
module.exports = { BackupRecovery, verifyBackup };
