import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire, isBuiltin } from 'node:module';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { ProjectRepository } = require('../../src/main/project-catalog');
const { runLongTermMemoryDatabase } = require('../../src/main/long-term-memory-sqlite');
const { syncProjectKnowledgeFolder, KNOWLEDGE_DIR_NAME } = require('../../src/main/knowledge-folder-sync');
const { createProjectHandoffBundle, importProjectHandoffBundle } = require('../../src/main/project-handoff-bundle');

async function loadIpcHandlers(userDataDir) {
  const filename = path.resolve(__dirname, '../../src/main/ipc-storage-memory.js');
  const localRequire = createRequire(filename);
  const dialog = { showSaveDialog: vi.fn(), showOpenDialog: vi.fn() };
  const electron = { dialog, BrowserWindow: { getAllWindows: () => [] }, webContents: { getAllWebContents: () => [] } };
  const security = {
    FILE_CAPABILITIES: { READ: 'read', WRITE: 'write' },
    rememberApprovedDialogPaths: vi.fn(),
    assertAllowedFileAccess: (_app, file) => file,
  };
  const source = await fs.readFile(filename, 'utf8');
  const wrapper = vm.runInThisContext(`(function (require, module, __dirname) { ${source}\n })`, { filename });
  const module = { exports: {} };
  wrapper(
    name => (name === 'electron' ? electron : name === './security-utils' ? security : localRequire(name)),
    module,
    path.dirname(filename)
  );
  const handlers = new Map();
  module.exports.registerStorageMemoryIpcHandlers({
    ipcMain: { handle: (channel, callback) => handlers.set(channel, callback) },
    app: { getPath: () => userDataDir },
  });
  return {
    dialog,
    call: async (action, options) => handlers.get(`memory:${action}`)(null, options),
  };
}

describe.runIf(isBuiltin('node:sqlite'))(
  'Domain-scoped memory IPC, portable records, and Knowledge Base mirror',
  () => {
    let directory;
    let targetDir;
    let ipc;

    beforeEach(async () => {
      directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-memory-ipc-'));
      targetDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-memory-target-'));
      ipc = await loadIpcHandlers(directory);
    });

    afterEach(async () => {
      await fs.rm(directory, { recursive: true, force: true });
      await fs.rm(targetDir, { recursive: true, force: true });
    });

    it('defaults old callers to Memory and rejects cross-domain ID access, merge and clear', async () => {
      const memory = await ipc.call('add', { category: 'preference', content: 'Keep format concise' });
      const knowledge = await ipc.call('add', {
        domain: 'knowledge',
        category: 'literature',
        content: 'Review evidence',
      });
      expect(memory).toMatchObject({ success: true, memory: { domain: 'memory' } });
      expect(knowledge).toMatchObject({ success: true, memory: { domain: 'knowledge' } });
      const mId = memory.memory.id;
      const kId = knowledge.memory.id;
      expect((await ipc.call('list')).memories.map(m => m.id)).toEqual([mId]);
      expect((await ipc.call('list', { domain: 'knowledge' })).memories.map(m => m.id)).toEqual([kId]);
      expect((await ipc.call('get', { id: kId })).memory).toBeNull();
      expect((await ipc.call('search', { query: 'Review evidence' })).memories).toEqual([]);
      expect(await ipc.call('delete', kId)).not.toMatchObject({ success: true, deleted: true });
      expect(await ipc.call('merge', { targetId: mId, sourceIds: [kId] })).not.toMatchObject({
        success: true,
        mergedCount: 1,
      });
      // Invalid domains or incomplete project scopes must never widen a clear request.
      expect(await ipc.call('clear', { domain: 'all' })).toMatchObject({ success: false });
      expect(await ipc.call('clear', { domain: 'memory', scope: 'project' })).toMatchObject({ success: false });
      expect((await ipc.call('list')).memories).toHaveLength(1);
      expect(await ipc.call('clear')).toMatchObject({ success: true, cleared: 1 });
      expect((await ipc.call('list', { domain: 'knowledge' })).memories.map(m => m.id)).toEqual([kId]);
    });

    it('exports typed domain-only JSON including archived entries; rejects mixed typed input before any write', async () => {
      await ipc.call('add', { content: 'Keep format concise', category: 'preference' });
      const added = await ipc.call('add', {
        domain: 'knowledge',
        content: 'Archived reference',
        category: 'literature',
      });
      await ipc.call('archive', { id: added.memory.id, domain: 'knowledge' });
      const file = path.join(directory, 'knowledge.json');
      ipc.dialog.showSaveDialog.mockResolvedValue({ canceled: false, filePath: file });
      expect(await ipc.call('export', { domain: 'knowledge', format: 'json' })).toMatchObject({
        success: true,
        exported: 1,
        domain: 'knowledge',
      });
      const payload = JSON.parse(await fs.readFile(file, 'utf8'));
      expect(payload).toMatchObject({
        version: 3,
        domain: 'knowledge',
        memories: [{ domain: 'knowledge', content: 'Archived reference', status: 'archived' }],
      });
      const other = await loadIpcHandlers(targetDir);
      other.dialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [file] });
      expect(await other.call('import')).toMatchObject({ success: false });
      expect(await other.call('import', { domain: 'knowledge' })).toMatchObject({ success: true, imported: 1 });
      const restored = await other.call('list', { domain: 'knowledge', includeArchived: true });
      expect(restored.memories).toMatchObject([
        { domain: 'knowledge', content: 'Archived reference', status: 'archived' },
      ]);
      await fs.writeFile(
        file,
        JSON.stringify({
          version: 3,
          domain: 'knowledge',
          memories: [
            { domain: 'knowledge', content: 'First valid row' },
            { domain: 'memory', content: 'Wrong domain' },
          ],
        })
      );
      expect(await other.call('import', { domain: 'knowledge' })).toMatchObject({ success: false });
      expect((await other.call('list', { domain: 'knowledge', includeArchived: true })).memories).toHaveLength(1);
    });

    it('selectively imports legacy mixed files and lets a user classify ambiguous records explicitly', async () => {
      const file = path.join(directory, 'legacy.json');
      await fs.writeFile(
        file,
        JSON.stringify({
          version: 2,
          memories: [
            { category: 'preference', content: 'Use compact display' },
            { category: 'literature', content: 'Published reference' },
            { category: 'general', content: 'Ambiguous old note' },
          ],
        })
      );
      const before = await fs.readFile(file, 'utf8');
      ipc.dialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [file] });
      expect(await ipc.call('import')).toMatchObject({
        success: true,
        imported: 1,
        skippedDomain: 2,
        legacyUnclassified: 1,
      });
      expect(await ipc.call('import', { domain: 'knowledge' })).toMatchObject({
        success: true,
        imported: 1,
        skippedDomain: 2,
      });
      expect(await ipc.call('import', { domain: 'unclassified' })).toMatchObject({
        success: true,
        imported: 1,
        skippedDomain: 2,
      });
      expect(await fs.readFile(file, 'utf8')).toBe(before);
      const unresolved = (await ipc.call('list', { domain: 'unclassified' })).memories;
      expect(unresolved).toMatchObject([{ content: 'Ambiguous old note', domain: 'unclassified' }]);
      const id = unresolved[0].id;
      expect(await ipc.call('delete', { domain: 'unclassified', id })).toMatchObject({ success: false });
      expect(await ipc.call('recall', { domain: 'unclassified' })).toMatchObject({ success: false });
      expect(await ipc.call('classify', { id, targetDomain: 'memory' })).toMatchObject({ success: true });
      expect((await ipc.call('list', { domain: 'unclassified' })).memories).toHaveLength(0);
      expect((await ipc.call('get', { id })).memory).toMatchObject({
        id,
        domain: 'memory',
        content: 'Ambiguous old note',
      });
    });

    async function createProject() {
      const projectDir = path.join(directory, 'project');
      await fs.mkdir(projectDir);
      await new ProjectRepository(directory).patch(
        {
          changes: [
            {
              id: 'project1',
              project: { id: 'project1', name: 'Example', dataFolderPath: projectDir },
              expected: null,
            },
          ],
        },
        fs.writeFile,
        fs.writeFile
      );
      return projectDir;
    }

    it('preserves both domains and quarantined records in a deliberately whole-project handoff', async () => {
      await createProject();
      await ipc.call('add', {
        domain: 'memory',
        scope: 'project',
        projectId: 'project1',
        content: 'Project preference',
      });
      await ipc.call('add', {
        domain: 'knowledge',
        scope: 'project',
        projectId: 'project1',
        content: 'Project source',
      });
      await runLongTermMemoryDatabase(directory, {
        action: 'import_entries',
        domain: 'unclassified',
        entries: [{ domain: 'unclassified', scope: 'project', projectId: 'project1', content: 'Old ambiguous remark' }],
      });
      await ipc.call('add', { content: 'Private global preference' });
      const file = path.join(directory, 'handoff.json');
      const bundle = await createProjectHandoffBundle(directory, 'project1', file, {
        includeChats: false,
        includeAnalyses: false,
      });
      expect(bundle.payload.memories.map(m => m.domain).sort()).toEqual(['knowledge', 'memory', 'unclassified']);
      const imported = await importProjectHandoffBundle(targetDir, file, { importChats: false });
      const copied = await runLongTermMemoryDatabase(targetDir, {
        action: 'export_entries',
        scope: 'project',
        projectId: imported.projectId,
      });
      expect(copied.memories.map(m => m.content).sort()).toEqual([
        'Old ambiguous remark',
        'Project preference',
        'Project source',
      ]);
      expect(copied.memories.map(m => m.domain).sort()).toEqual(['knowledge', 'memory', 'unclassified']);
      expect(copied.memories.every(m => m.projectId === imported.projectId)).toBe(true);
    });

    it('preserves legacy and edited mirror files, prunes only unchanged owned knowledge files', async () => {
      const projectDir = await createProject();
      const mirror = path.join(projectDir, KNOWLEDGE_DIR_NAME);
      await fs.mkdir(mirror);
      await fs.writeFile(path.join(mirror, 'legacy.md'), 'Prior legacy memory mirror');
      await fs.writeFile(path.join(mirror, 'manual.md'), 'User authored');
      await fs.writeFile(path.join(mirror, 'index.json'), JSON.stringify({ version: 1, projectId: 'project1' }));
      const entries = [
        { id: 'knowledge-one', domain: 'knowledge', content: 'Source note' },
        { id: 'knowledge-two', domain: 'knowledge', content: 'Another source' },
        { id: 'private-memory', domain: 'memory', content: 'Never mirror me' },
      ];
      expect(await syncProjectKnowledgeFolder(directory, 'project1', entries)).toMatchObject({
        synced: true,
        count: 2,
      });
      const idx = JSON.parse(await fs.readFile(path.join(mirror, 'index.json'), 'utf8'));
      expect(idx).toMatchObject({ version: 2, domain: 'knowledge', count: 2 });
      const original = await fs.readFile(path.join(mirror, 'knowledge-one.md'));
      expect(idx.entries.find(entry => entry.id === 'knowledge-one').sha256).toBe(
        createHash('sha256').update(original).digest('hex')
      );
      expect(original.toString()).toContain('domain: knowledge');
      await expect(fs.stat(path.join(mirror, 'private-memory.md'))).rejects.toThrow();
      await fs.appendFile(path.join(mirror, 'knowledge-one.md'), '\nUser edit');
      expect(await syncProjectKnowledgeFolder(directory, 'project1', [])).toMatchObject({ synced: true, count: 0 });
      expect(await fs.readFile(path.join(mirror, 'legacy.md'), 'utf8')).toBe('Prior legacy memory mirror');
      expect(await fs.readFile(path.join(mirror, 'manual.md'), 'utf8')).toBe('User authored');
      expect(await fs.readFile(path.join(mirror, 'knowledge-one.md'), 'utf8')).toContain('User edit');
      await expect(fs.stat(path.join(mirror, 'knowledge-two.md'))).rejects.toThrow();
    });
  }
);
