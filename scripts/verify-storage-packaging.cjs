'use strict';

// Verify runtime SQLite/FTS5 support, packaging file coverage, and end-to-end
// upgrade/maintenance/downgrade gates for both Project Catalog and Chat Sessions.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { isBuiltin } = require('node:module');

const REQUIRED_PACKAGED_FILES = [
  'src/main/sqlite-worker-pool.js',
  'src/main/project-catalog.js',
  'src/main/project-catalog-sqlite.js',
  'src/main/project-catalog-migration.js',
  'src/main/project-catalog-backup.js',
  'src/main/project-storage-route.js',
  'src/main/project-sql-publication.js',
  'src/main/project-references.js',
  'src/main/project-handoff-bundle.js',
  'src/main/workspace-storage.js',
  'src/main/workspace-projects.js',
  'src/main/workspace-read-index.js',
  'src/main/workspace-read-worker.js',
  'src/main/workspace-index-db.js',
  'src/main/workspace-chat-session-store.js',
  'src/main/workspace-chat-session-sqlite.js',
  'src/main/workspace-chat-session-migration.js',
  'src/main/long-term-memory-sqlite.js',
  'src/main/ipc-storage-memory.js',
  'src/main/analysis-run-store.js',
  'src/main/security-utils.js',
  'src/project-manager.html',
  'src/renderer/modules/StorageMemorySettingsManager.js',
  'src/preload.js',
];

async function verifyPackagingConfig(repoRoot) {
  const pkg = JSON.parse(await fs.readFile(path.join(repoRoot, 'package.json'), 'utf8'));
  const files = pkg.build?.files || [];
  assert(files.includes('src/**/*'), 'package.json build.files must include src/**/*');
  for (const rel of REQUIRED_PACKAGED_FILES) {
    const stat = await fs.stat(path.join(repoRoot, rel));
    assert(stat.isFile(), `Missing required storage module: ${rel}`);
  }
  const hasNativeSqliteDep = Boolean(
    pkg.dependencies?.['better-sqlite3'] || pkg.dependencies?.sqlite3 || pkg.optionalDependencies?.['better-sqlite3']
  );
  assert.equal(
    hasNativeSqliteDep,
    false,
    'Storage layer should rely on built-in node:sqlite, not native sqlite addons'
  );
  return {
    version: pkg.version,
    electronDependency: pkg.devDependencies?.electron || null,
    verifiedFiles: REQUIRED_PACKAGED_FILES.length,
    nativeSqliteAddonRequired: hasNativeSqliteDep,
  };
}

function verifyRuntimeSqlite() {
  assert(isBuiltin('node:sqlite'), 'node:sqlite builtin is required');
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(':memory:');
  try {
    db.exec("PRAGMA foreign_keys=ON; CREATE VIRTUAL TABLE probe USING fts5(title, body, tokenize='unicode61');");
    db.prepare('INSERT INTO probe VALUES (?, ?)').run('E. coli', 'Comparative genome alignment 基因组分析');
    const hit = db.prepare('SELECT title FROM probe WHERE probe MATCH ?').get('"alignment"*');
    assert.equal(hit?.title, 'E. coli');
    const sqliteVersion = db.prepare('SELECT sqlite_version() AS v').get().v;
    return {
      electron: process.versions.electron || null,
      node: process.versions.node,
      sqliteVersion,
      fts5Unicode61: true,
    };
  } finally {
    db.close();
  }
}

async function verifyEndToEndGates() {
  const { ProjectRepository } = require('../src/main/project-catalog');
  const { switchCatalog } = require('../src/main/project-catalog-migration');
  const { WorkspaceChatSessionStore } = require('../src/main/workspace-chat-session-store');
  const { switchChatSessionStorage } = require('../src/main/workspace-chat-session-migration');

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-storage-gate-'));
  try {
    // 1. Project catalog gate: JSON -> SQLite -> edit -> restore -> compact -> health -> JSON
    await fs.writeFile(
      path.join(dir, 'projects.json'),
      JSON.stringify({
        projects: { p1: { id: 'p1', name: 'Gate v1', files: [{ id: 'f1', path: 'a.fa' }] } },
        recentProjects: ['p1'],
      })
    );
    await switchCatalog(dir, 'enable');
    const repo = new ProjectRepository(dir);
    const loaded = await repo.load(fs.writeFile, file => fs.readFile(file));
    assert.equal(loaded.backend, 'sqlite');
    const saved = await repo.patch(
      {
        changes: [
          { id: 'p1', project: { ...loaded.catalog.projects.p1, name: 'Gate v2' }, expected: loaded.revisions.p1 },
        ],
      },
      fs.writeFile,
      fs.writeFile
    );
    const restored = await repo.restoreRevision('p1', 1, saved.revisions.p1);
    assert.equal(restored.version, 3);
    const compacted = await repo.compact({ keepRevisions: 2, vacuum: true });
    assert.equal(compacted.prunedRevisions, 1);
    assert.equal(compacted.vacuumed, true);
    const projHealth = await repo.health();
    assert.equal(projHealth.ok, true);
    await switchCatalog(dir, 'disable');
    const projAfterDowngrade = await repo.health();
    assert.equal(projAfterDowngrade.backend, 'json');

    // 2. Chat sessions gate: JSON -> SQLite -> save -> FTS5 search -> health -> JSON
    const store = new WorkspaceChatSessionStore({ storageFilePath: path.join(dir, 'workspace-chat-sessions.json') });
    await store.saveSession({
      title: 'K-12 Operon Study',
      projects: [{ id: 'p1', name: 'Gate v1' }],
      messages: [{ sender: 'user', message: 'Analyze lacZ operon promoters in E. coli K-12' }],
    });
    const enabledChat = await switchChatSessionStorage(dir, 'enable');
    assert.equal(enabledChat.backend, 'sqlite');
    const fts = await store.searchSessions({ query: 'lacZ promoter', projectId: 'p1' });
    assert.equal(fts.backend, 'sqlite');
    assert.equal(fts.results.length, 1);
    const chatHealth = await switchChatSessionStorage(dir, 'health');
    assert.equal(chatHealth.ok, true);
    assert.equal(chatHealth.ftsRowCount, 1);
    const disabledChat = await switchChatSessionStorage(dir, 'disable');
    assert.equal(disabledChat.backend, 'json');
    const reloaded = await store.listSessions();
    assert.equal(reloaded.length, 1);

    // 3. Long-term memory gate: add -> FTS5 recall -> health -> clear
    const { runLongTermMemoryDatabase } = require('../src/main/long-term-memory-sqlite');
    await runLongTermMemoryDatabase(dir, {
      action: 'add',
      scope: 'global',
      category: 'preference',
      content: 'Use K-12 MG1655 as default E. coli reference',
      importance: 5,
    });
    const recalled = await runLongTermMemoryDatabase(dir, {
      action: 'recall',
      query: 'MG1655 reference',
      scopeMode: 'global_and_project',
    });
    assert.equal(recalled.memories.length, 1);
    assert((await runLongTermMemoryDatabase(dir, { action: 'health' })).ok);

    return {
      projectCatalogGate: 'passed',
      chatSessionsGate: 'passed',
      longTermMemoryGate: 'passed',
    };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function main() {
  const repoRoot = path.resolve(__dirname, '..');
  const packaging = await verifyPackagingConfig(repoRoot);
  const runtime = verifyRuntimeSqlite();
  const gates = await verifyEndToEndGates();
  console.log(JSON.stringify({ ok: true, packaging, runtime, gates }, null, 2));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
