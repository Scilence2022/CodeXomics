'use strict';

const settingsDocument = require('./settings-document');

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

const ROOT = path.join(__dirname, '..', '..');
const MEMORY_TEXT = 'Test notebook preference: use short headings.';
const KNOWLEDGE_TEXT = 'Test notebook source: historical archive opened in 2020.';
const LEGACY_TEXT = 'Test notebook legacy record awaiting classification.';
const LEGACY_KEEP = 'Test notebook legacy miscellaneous note awaiting review.';

test('Memory and Knowledge Base remain independent through migration, settings, restart and management', async () => {
  test.setTimeout(120_000);
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-memory-domains-')));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  const fixture = path.join(profile, 'fixture.fa');
  const memoryFile = path.join(profile, 'memory.json');
  const knowledgeFile = path.join(profile, 'knowledge.json');
  let app;
  let genome;
  let chat;
  const launch = async () => {
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu', fixture],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    await expect
      .poll(() => {
        const windows = app.windows();
        genome = windows.find(p => new URL(p.url()).pathname.endsWith('/renderer/index.html'));
        chat = windows.find(p => new URL(p.url()).pathname.endsWith('/renderer/workspace-chat.html'));
        return Boolean(genome && chat);
      })
      .toBe(true);
    await genome.waitForFunction(() => Boolean(window.settingsCenter && window.chatManager?.chatBoxSettingsManager));
    await chat.waitForFunction(() => Boolean(window.workspaceChatHost?.chatManager?.services?.context));
  };
  const openPane = async (pane, visible, options = {}) => {
    await genome.evaluate(([id, opts]) => window.settingsCenter.open(id, opts), [pane, options]);
    genome = await settingsDocument(app);
    await expect(genome.locator(visible)).toBeVisible();
  };
  const call = (method, args = {}) =>
    genome.evaluate(([name, options]) => window.electronAPI[name](options), [method, args]);
  const list = async domain => {
    const result = await call('listLongTermMemories', { domain, includeArchived: true });
    expect(result.success).toBe(true);
    return result.memories;
  };
  const settings = () =>
    chat.evaluate(() => {
      const config = window.workspaceChatHost.chatManager.configManager.get('chatboxSettings');
      return [
        config.longTermMemoryEnabled !== false,
        config.longTermMemoryScope,
        (config.knowledgeBaseEnabled ?? config.longTermMemoryEnabled) !== false,
        config.knowledgeBaseScope,
      ];
    });
  const prompt = () =>
    chat.evaluate(async () => {
      const context = window.workspaceChatHost.chatManager.services.context;
      await context.prepareLongTermMemoryForTurn('Test notebook', 'test-project');
      return context.getLongTermMemoryContextString();
    });

  try {
    // Seed a genuine v1 database before the first application load. The fixture is
    // deliberately tiny and contains no real user data.
    await fs.writeFile(
      bootstrap,
      `
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const { DatabaseSync } = require('node:sqlite');
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('temp', ${JSON.stringify(profile)});
app.setAppPath(${JSON.stringify(ROOT)});
const storage = path.join(app.getPath('userData'), 'workspace-storage');
const file = path.join(storage, 'long-term-memory.sqlite');
if (!fs.existsSync(file)) {
  fs.mkdirSync(storage, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec(\`
    CREATE TABLE memories (
      id TEXT PRIMARY KEY NOT NULL,
      scope TEXT NOT NULL CHECK(scope IN ('global','project')),
      project_id TEXT,
      category TEXT NOT NULL DEFAULT 'general',
      content TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'user',
      importance INTEGER NOT NULL DEFAULT 3 CHECK(importance BETWEEN 1 AND 5),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_accessed_at TEXT
    );
    CREATE INDEX idx_memories_scope_proj ON memories(scope, project_id, importance DESC, updated_at DESC);
    CREATE VIRTUAL TABLE memories_fts USING fts5(memory_id UNINDEXED, category, content, tokenize='unicode61');
    PRAGMA application_id=0x43584c4d;
    PRAGMA user_version=1;
  \`);
  const now = new Date().toISOString();
  for (const [id, category, content] of ${JSON.stringify([
    ['legacy-memory', 'preference', MEMORY_TEXT],
    ['legacy-knowledge', 'literature', KNOWLEDGE_TEXT],
    ['legacy-review', 'general', LEGACY_TEXT],
    ['legacy-keep', 'general', LEGACY_KEEP],
  ])}) {
    db.prepare("INSERT INTO memories(id, scope, category, content, source, importance, created_at, updated_at) VALUES (?, 'global', ?, ?, 'user', 5, ?, ?)")
      .run(id, category, content, now, now);
    db.prepare('INSERT INTO memories_fts(memory_id, category, content) VALUES (?,?,?)').run(id, category, content);
  }
  db.close();
}
require(${JSON.stringify(path.join(ROOT, 'src/main.js'))});
`
    );
    await fs.writeFile(fixture, '>fixture\nACGT\n');
    await launch();

    await openPane('ai.agents', '#execution-tab', { tab: 'execution' });
    await expect(genome.locator('#longTermMemorySection')).not.toBeVisible();
    await expect(genome.locator('#knowledgeBaseSettingsSection')).not.toBeVisible();

    await openPane('ai.memory', '#longTermMemorySection');
    await expect(genome.locator('#settingsCenterPaneTitle')).toHaveText('Memory');
    await expect(genome.locator('#knowledgeBaseSettingsSection')).not.toBeVisible();
    await expect(genome.locator('#longTermMemoryList')).toContainText(MEMORY_TEXT);
    await expect(genome.locator('#longTermMemoryList')).not.toContainText(KNOWLEDGE_TEXT);
    await expect(genome.locator('#legacyMemoryReviewList')).toContainText(LEGACY_TEXT);
    await expect(genome.locator('#legacyMemoryReviewList')).toContainText(LEGACY_KEEP);
    expect((await list('memory')).map(m => m.id)).toEqual(['legacy-memory']);
    expect((await list('knowledge')).map(m => m.id)).toEqual(['legacy-knowledge']);
    expect((await list('unclassified')).map(m => m.id).sort()).toEqual(['legacy-keep', 'legacy-review']);

    const initialPrompt = await prompt();
    expect(initialPrompt).toContain('## Persistent Long-Term Memory');
    expect(initialPrompt).toContain('## Knowledge Base');
    expect(initialPrompt).toContain(MEMORY_TEXT);
    expect(initialPrompt).toContain(KNOWLEDGE_TEXT);
    expect(initialPrompt).not.toContain(LEGACY_TEXT);
    expect(initialPrompt).not.toContain(LEGACY_KEEP);

    // Move an ambiguous legacy row explicitly after reading it in the review list.
    const assign = genome
      .locator('.legacy-memory-card')
      .filter({ hasText: LEGACY_TEXT })
      .getByRole('button', { name: 'Assign to Knowledge Base' });
    genome.on('dialog', dialog => dialog.accept());
    await assign.click();
    await expect.poll(async () => (await list('knowledge')).map(m => m.id)).toContain('legacy-review');
    expect((await list('unclassified')).map(m => m.id)).toEqual(['legacy-keep']);
    expect((await list('knowledge')).find(m => m.id === 'legacy-review').content).toBe(LEGACY_TEXT);

    // Configure each page independently, through the real save button.
    await genome.locator('#longTermMemoryEnabled').check();
    await genome.locator('#longTermMemoryScope').selectOption('global_only');
    let save = genome.locator('#settingsCenterSaveBtn');
    if (await save.isEnabled()) await save.click();
    await expect(save).toBeDisabled();
    await openPane('ai.knowledge', '#knowledgeBaseSettingsSection');
    await expect(genome.locator('#settingsCenterPaneTitle')).toHaveText('Knowledge Base');
    await expect(genome.locator('#longTermMemorySection')).not.toBeVisible();
    await genome.locator('#knowledgeBaseEnabled').uncheck();
    await genome.locator('#knowledgeBaseScope').selectOption('project_only');
    await save.click();
    await expect(save).toBeDisabled();
    await expect.poll(settings).toEqual([true, 'global_only', false, 'project_only']);
    const memoryOnly = await prompt();
    expect(memoryOnly).toContain(MEMORY_TEXT);
    expect(memoryOnly).not.toContain(KNOWLEDGE_TEXT);
    expect(memoryOnly).not.toContain(LEGACY_TEXT);

    await app.close();
    app = null;
    await launch();
    await expect.poll(settings).toEqual([true, 'global_only', false, 'project_only']);
    await openPane('ai.memory', '#longTermMemorySection');
    save = genome.locator('#settingsCenterSaveBtn');
    await expect(genome.locator('#longTermMemoryEnabled')).toBeChecked();
    await expect(genome.locator('#longTermMemoryScope')).toHaveValue('global_only');
    genome.on('dialog', dialog => dialog.accept());
    await genome.locator('#longTermMemoryEnabled').uncheck();
    await save.click();
    await expect(save).toBeDisabled();
    await openPane('ai.knowledge', '#knowledgeBaseSettingsSection');
    await expect(genome.locator('#knowledgeBaseEnabled')).not.toBeChecked();
    await expect(genome.locator('#knowledgeBaseScope')).toHaveValue('project_only');
    await genome.locator('#knowledgeBaseEnabled').check();
    await genome.locator('#knowledgeBaseScope').selectOption('global_only');
    await save.click();
    await expect(save).toBeDisabled();
    await expect.poll(settings).toEqual([false, 'global_only', true, 'global_only']);
    const knowledgeOnly = await prompt();
    expect(knowledgeOnly).toContain(KNOWLEDGE_TEXT);
    expect(knowledgeOnly).not.toContain(MEMORY_TEXT);
    expect(knowledgeOnly).not.toContain(LEGACY_KEEP);

    // Scope is enforced at the actual preload/main IPC boundary, not merely in
    // the settings UI. An ID from knowledge cannot be removed as a memory.
    const wrongDelete = await call('deleteLongTermMemory', { id: 'legacy-knowledge', domain: 'memory' });
    expect(wrongDelete.deleted).not.toBe(true);
    expect((await list('knowledge')).map(m => m.id)).toContain('legacy-knowledge');

    // Use disposable files and stub only the native picker, leaving export,
    // validation, storage and reload through unmocked Electron IPC.
    const selectSave = file =>
      app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      }, file);
    const selectOpen = file =>
      app.evaluate(({ dialog }, filePath) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
      }, file);
    for (const [domain, file] of [
      ['memory', memoryFile],
      ['knowledge', knowledgeFile],
    ]) {
      await selectSave(file);
      expect(await call('exportLongTermMemories', { domain, format: 'json' })).toMatchObject({ success: true });
      const exported = JSON.parse(await fs.readFile(file, 'utf8'));
      expect(exported).toMatchObject({ version: 3, domain });
      expect(exported.memories.every(m => m.domain === domain)).toBe(true);
      expect(exported.memories.map(m => m.content).join(' ')).not.toContain(LEGACY_KEEP);
    }
    await selectOpen(knowledgeFile);
    expect(await call('importLongTermMemories', { domain: 'memory' })).toMatchObject({ success: false });
    expect((await list('memory')).map(m => m.id)).toEqual(['legacy-memory']);

    await openPane('ai.memory', '#longTermMemorySection');
    await expect(genome.locator('#longTermMemoryList')).toContainText(MEMORY_TEXT);
    await genome.locator('#clearLongTermMemoryBtn').click();
    await expect.poll(async () => (await list('memory')).length).toBe(0);
    expect((await list('knowledge')).map(m => m.id).sort()).toEqual(['legacy-knowledge', 'legacy-review']);
    expect((await list('unclassified')).map(m => m.id)).toEqual(['legacy-keep']);

    await selectOpen(memoryFile);
    expect(await call('importLongTermMemories', { domain: 'memory' })).toMatchObject({ success: true, imported: 1 });
    expect((await list('memory')).map(m => m.content)).toEqual([MEMORY_TEXT]);
    expect((await list('knowledge')).map(m => m.id).sort()).toEqual(['legacy-knowledge', 'legacy-review']);

    // The knowledge workbench's own view must also show only knowledge, not
    // the memory or the unclassified migration inbox.
    expect(await call('openKnowledgeBaseManager')).toMatchObject({ success: true });
    let workbench;
    await expect
      .poll(() => {
        workbench = app.windows().find(p => new URL(p.url()).pathname.endsWith('/knowledge-base.html'));
        return Boolean(workbench);
      })
      .toBe(true);
    await expect(workbench.locator('#kbListContainer')).toContainText(KNOWLEDGE_TEXT);
    await expect(workbench.locator('#kbListContainer')).not.toContainText(MEMORY_TEXT);
    await expect(workbench.locator('#kbListContainer')).not.toContainText(LEGACY_KEEP);
    // The inverse scoped clear is isolated as well.
    expect(await call('clearLongTermMemories', { domain: 'knowledge' })).toMatchObject({ success: true, cleared: 2 });
    expect(await list('knowledge')).toHaveLength(0);
    expect((await list('memory')).map(m => m.content)).toEqual([MEMORY_TEXT]);
    expect((await list('unclassified')).map(m => m.id)).toEqual(['legacy-keep']);
    await selectOpen(knowledgeFile);
    expect(await call('importLongTermMemories', { domain: 'knowledge' })).toMatchObject({ success: true, imported: 2 });
    expect((await list('knowledge')).map(m => m.content).sort()).toEqual([KNOWLEDGE_TEXT, LEGACY_TEXT].sort());
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
});
