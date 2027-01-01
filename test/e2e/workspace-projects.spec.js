'use strict';

const settingsDocument = require('./settings-document');

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

async function withWorkspace(run) {
  const root = path.join(__dirname, '..', '..');
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'cx-project-chat-')));
  const bootstrap = path.join(profile, 'bootstrap.cjs');
  const fixture = path.join(profile, 'fixture.fa');
  let app;
  const launch = async (loadFixture = true) => {
    app = await electron.launch({
      args: [bootstrap, '--no-sandbox', '--disable-gpu', ...(loadFixture ? [fixture] : [])],
      env: { ...process.env, NODE_ENV: 'test', CODEXOMICS_E2E: '1' },
    });
    let chat;
    await expect
      .poll(() => {
        chat = app.windows().find(p => new URL(p.url()).pathname.endsWith('/renderer/workspace-chat.html'));
        return Boolean(chat);
      })
      .toBe(true);
    await chat.waitForFunction(load => {
      const tabs = window.workspaceChatHost?.chatManager?.workspaceWindows;
      return load ? tabs?.some(w => w.genomeId) : tabs?.length;
    }, loadFixture);
    return chat;
  };
  try {
    await fs.writeFile(
      bootstrap,
      `const { app } = require('electron');
app.setPath('userData', ${JSON.stringify(profile)});
app.setPath('temp', ${JSON.stringify(profile)});
app.setAppPath(${JSON.stringify(root)});
require(${JSON.stringify(path.join(root, 'src/main.js'))});`
    );
    await fs.writeFile(fixture, '>fixture\nACGT\n');
    await run({ launch, profile, fixture, getApp: () => app });
  } finally {
    await app?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
}

async function openProjectManager(app) {
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const group = Menu.getApplicationMenu().items.find(item => item.label === 'Project');
    const item = group.submenu.items.find(entry => entry.label === 'Project Manager');
    item.click(item, BrowserWindow.getFocusedWindow(), {});
  });
  let manager;
  await expect
    .poll(() => {
      manager = app.windows().find(p => new URL(p.url()).pathname.endsWith('/project-manager.html'));
      return Boolean(manager);
    })
    .toBe(true);
  return manager;
}

test('unreadable analysis history requires confirmation and stays visible on handoff import', async () => {
  await withWorkspace(async ({ launch, profile, getApp }) => {
    const project = { id: 'p', name: 'Review', files: [] };
    await fs.writeFile(path.join(profile, 'projects.json'), JSON.stringify({ projects: { p: project } }));
    const destination = path.join(profile, 'review.codexomics-bundle.json');
    await fs.writeFile(destination, 'original');
    const chat = await launch();
    await fs.writeFile(path.join(profile, 'workspace-analysis-runs.json'), '{');
    await getApp().evaluate(({ dialog }, filePath) => {
      let prompted = false;
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
      dialog.showMessageBox = async (...args) => {
        const options = args.at(-1);
        if (options.buttons?.[1] !== 'Export partial handoff' || options.defaultId !== 0 || options.cancelId !== 0) {
          throw new Error('Expected a default-cancel handoff warning');
        }
        const response = prompted ? 1 : 0;
        prompted = true;
        return { response };
      };
    }, destination);
    const send = () =>
      chat.evaluate(() =>
        window.electronAPI.exportProjectHandoffBundle('p', { includeChats: false, includeMemories: false })
      );
    expect(await send()).toMatchObject({ success: true, canceled: true });
    expect(await fs.readFile(destination, 'utf8')).toBe('original');
    expect(await send()).toMatchObject({ success: true, manifest: { analysisScope: 'unreadable' } });
    const result = await chat.evaluate(() => window.electronAPI.importProjectHandoffBundle({}));
    expect(result).toMatchObject({ success: true, analysisScope: 'unreadable', analysisSummariesIncluded: 0 });
    const manager = await openProjectManager(getApp());
    await expect(manager.locator('[data-project-id="' + result.projectId + '"] .tree-handoff-warning')).toBeVisible();
    await expect(manager.locator('[data-project-id="p"] .tree-handoff-warning')).toHaveCount(0);
  });
});

test('linked project recipient approval can be declined, granted and revoked in the workspace', async () => {
  await withWorkspace(async ({ launch, profile }) => {
    const project = { id: 'p', name: 'Review', files: [] };
    await fs.writeFile(path.join(profile, 'projects.json'), JSON.stringify({ projects: { p: project } }));
    const chat = await launch();
    await chat.evaluate(async () => {
      const host = window.workspaceChatHost;
      await host.projectPicker.refreshProjects();
      await host.projectPicker.selectProjectForCurrentChat('p');
      host.setScopeDrawerExpanded(true);
      const cm = host.chatManager;
      const manager = cm.llmConfigManager;
      await manager.waitForInitialization();
      // Only the transport and confirmation choice are synthetic.
      Object.assign(manager.providers.local, { enabled: true, baseUrl: 'https://custom.example/v1' });
      manager.modelTypes.main = { provider: 'local', model: 'test' };
      manager.isConfigured = () => true;
      window.fixtureSends = [];
      window.fixturePrompts = [];
      window.confirm = message => {
        window.fixturePrompts.push(message);
        return window.fixtureGrant === true;
      };
      manager.sendMessageWithProvider = async key => {
        window.fixtureSends.push(key);
        return 'Received.';
      };
    });
    const send = grant =>
      chat.evaluate(async allow => {
        window.fixtureGrant = allow;
        await window.workspaceChatHost.chatManager.sendMessageProgrammatically('Hello.');
        return { sent: window.fixtureSends.length, prompts: window.fixturePrompts.length };
      }, grant);
    expect(await send(false)).toEqual({ sent: 0, prompts: 1 });
    expect(await send(true)).toEqual({ sent: 1, prompts: 2 });
    const revoke = chat.locator('#workspaceChatProjects .workspace-project-revoke');
    await expect(revoke).toHaveAttribute('title', /custom\.example/);
    await revoke.click();
    await expect(revoke).toHaveCount(0);
    expect(await send(false)).toEqual({ sent: 1, prompts: 3 });
  });
});

test('Project Manager opens linked conversations and project scope survives restart', async () => {
  await withWorkspace(async ({ launch, profile, getApp }) => {
    const project = {
      name: 'Sample',
      dataFolderPath: profile,
      files: [{ id: '1', name: 'fixture.fa', path: 'fixture.fa' }],
      folders: [],
      metadata: {},
    };
    const projects = { alpha: project, beta: { ...project, dataFolderPath: path.join(profile, 'other') } };
    await fs.writeFile(path.join(profile, 'projects.json'), JSON.stringify({ projects }));
    let chat = await launch();
    const app = getApp();
    const manager = await openProjectManager(app);
    await manager.locator('[data-project-id="alpha"] .tree-label').click();
    // eslint-disable-next-line no-undef
    await manager.evaluate(() => projectManagerWindow.openProjectChats());
    await expect(chat.locator('#workspaceProjectFilter')).toHaveValue('alpha');
    await expect(chat.locator('#workspaceProjectSummary')).toContainText('1 of 1');
    await chat.locator('#newSessionFromDrawerBtn').evaluate(button => button.click());
    await expect(chat.locator('#workspaceChatProjects')).toContainText('Sample');
    await expect(chat.locator('[data-scope-mode="active"]')).toHaveAttribute('aria-selected', 'true');
    // A user's explicit scope choice must still be saved and restored.
    await chat.locator('[data-scope-mode="selected"]').evaluate(button => button.click());
    await chat.locator('.workspace-genome-pill[data-context-kind="genome"]').first().evaluate(button => button.click());
    await expect(chat.locator('[data-scope-mode="selected"]')).toHaveAttribute('aria-selected', 'true');
    await expect(chat.locator('.workspace-genome-pill.in-scope')).toHaveCount(1);
    await chat.evaluate(async () => {
      const host = window.workspaceChatHost;
      host.configManager.addChatMessage('Project note', 'user');
      await host.openSessionsDrawer();
    });
    await chat.locator('#workspaceProjectFilter').selectOption('beta');
    await expect(chat.locator('#workspaceProjectSummary')).toContainText('0 of 1');
    await expect(chat.locator('.workspace-session-card')).toHaveCount(0);
    await chat.locator('#workspaceProjectLink').evaluate(button => button.click());
    await expect(chat.locator('.workspace-session-card')).toHaveCount(1);
    await chat.evaluate(() => window.workspaceChatHost.configManager.writeChatCheckpoint());
    await app.close();

    chat = await launch();
    await expect(chat.locator('#chatMessages .user-message')).toHaveCount(0);
    await chat.evaluate(() => window.workspaceChatHost.openSessionsDrawer('beta'));
    await chat.locator('.workspace-session-card').filter({ hasText: 'Project note' }).click();
    await expect(chat.locator('#chatMessages')).toContainText('Project note');
    const restored = await chat.evaluate(() => {
      const host = window.workspaceChatHost;
      const scope = host.chatManager.getWorkspaceScope();
      return { ids: host.conversation.projects.map(p => p.id), mode: scope.mode, count: scope.windowIds.length };
    });
    expect(restored).toEqual({ ids: ['alpha', 'beta'], mode: 'selected', count: 1 });
    await chat.evaluate(() => window.workspaceChatHost.openSessionsDrawer('beta'));
    await chat.locator('#workspaceProjectLink').evaluate(button => button.click());
    await expect(chat.locator('.workspace-session-card')).toHaveCount(0);
    await chat.locator('#newSessionFromDrawerBtn').evaluate(button => button.click());
    await expect(chat.locator('[data-scope-mode="active"]')).toHaveAttribute('aria-selected', 'true');
    // Explicit Select with no chosen tabs remains fail-closed; the new-chat
    // default does not change the authorization rules for that mode.
    await chat.locator('[data-scope-mode="selected"]').evaluate(button => button.click());
    await expect(chat.locator('.workspace-genome-pill.in-scope')).toHaveCount(0);
    await expect(
      chat.evaluate(() => window.workspaceChatHost.chatManager.captureTurnWorkspaceTarget())
    ).rejects.toThrow(/scope unavailable/);
    await chat.evaluate(() => window.workspaceChatHost.openSessionsDrawer('alpha'));
    await expect(chat.locator('.workspace-session-card')).toContainText('Project note');
  });
});

test('a saved genome summary remains queryable after the original tab and file are gone', async () => {
  await withWorkspace(async ({ launch, getApp, fixture }) => {
    let chat = await launch();
    await chat.locator('#saveGenomeSummary').evaluate(button => button.click());
    await expect(chat.locator('.saved-summary.in-scope')).toHaveCount(1);
    await chat.evaluate(() => window.workspaceChatHost.configManager.writeChatCheckpoint());
    const summaryId = await chat.evaluate(() => window.workspaceChatHost.currentSessionId);
    await getApp().close();
    await fs.unlink(fixture);
    chat = await launch(false);
    await chat.evaluate(id => window.workspaceChatHost.loadSession(id), summaryId);
    expect(await chat.evaluate(() => window.workspaceChatHost.chatManager.workspaceWindows.some(w => w.genomeId))).toBe(
      false
    );
    await expect(chat.locator('.saved-summary.in-scope')).toHaveCount(1);
    const answer = await chat.evaluate(async () => {
      const cm = window.workspaceChatHost.chatManager;
      cm.activeTurnTarget = await cm.captureTurnWorkspaceTarget();
      const info = await cm.executeToolViaWorkspaceGateway('get_genome_info');
      const state = await cm.refreshWorkspaceGenomeContext();
      const blocked = await cm.executeToolViaWorkspaceGateway('navigate_to_position').catch(error => error.message);
      await window.ipcRenderer.invoke('workspace-chat:end-turn', cm.activeTurnTarget.turnId);
      cm.activeTurnTarget = null;
      return { info, state, blocked };
    });
    expect(answer.info.result).toMatchObject({ savedSummary: true, genomeInfo: { length: 4 } });
    expect(answer.state).toMatchObject({ savedSummary: true, sequenceLength: 4 });
    expect(answer.blocked).toMatch(/Saved summaries/);
    await getApp().close();
    await fs.writeFile(fixture, '>replacement\nACGTACGT\n');
    chat = await launch();
    await chat.evaluate(id => window.workspaceChatHost.loadSession(id), summaryId);
    await expect(chat.locator('.saved-summary.in-scope')).toHaveCount(1);
    await chat.locator('.workspace-genome-pill:not(.saved-summary)').evaluate(button => button.click());
    const mixed = await chat.evaluate(async () => {
      const cm = window.workspaceChatHost.chatManager;
      cm.activeTurnTarget = await cm.captureTurnWorkspaceTarget();
      const result = await cm.runOnTabs({ tool: 'get_genome_info' });
      await window.ipcRenderer.invoke('workspace-chat:end-turn', cm.activeTurnTarget.turnId);
      cm.activeTurnTarget = null;
      return result;
    });
    expect(mixed.succeeded).toBe(2);
    expect(mixed.results.map(row => row.result.result.genomeInfo.length).sort()).toEqual([4, 8]);
    await chat.locator('.workspace-summary-group > button:last-child').evaluate(button => button.click());
    await expect(chat.locator('.saved-summary')).toHaveCount(0);
    const saved = await chat.evaluate(async () => {
      const host = window.workspaceChatHost;
      await host.flushSessionSave();
      return window.ipcRenderer.invoke('workspace-chat:sessions:get', host.currentSessionId);
    });
    expect(saved.session.summaries).toEqual([]);
  });
});

test('headless background genomes support sequence, annotation, and mixed fan-out queries without a live tab', async () => {
  await withWorkspace(async ({ launch, profile, getApp }) => {
    const bgPath = path.join(profile, 'background.gbk');
    await fs.writeFile(
      bgPath,
      [
        'LOCUS       BG_CHR                    24 bp    DNA     circular BCT 01-JAN-2026',
        'FEATURES             Location/Qualifiers',
        '     CDS             1..18',
        '                     /gene="dnaA"',
        '                     /locus_tag="BG_0001"',
        '                     /product="replication initiator DnaA"',
        'ORIGIN',
        '        1 atggccattg taatgggccg ctga',
        '//',
        '',
      ].join('\n')
    );

    const chat = await launch();
    await getApp().evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
    }, bgPath);

    await chat.locator('#loadHeadlessGenomeBtn').evaluate(button => button.click());
    await expect(chat.locator('.headless-genome[data-in-scope="false"]')).toHaveCount(1);
    await expect(chat.locator('.headless-genome.in-scope')).toHaveCount(0);
    // Loading inventory alone is not consent to use it. Explicitly opt in to
    // both already-loaded fixtures for the existing mixed-scope assertions.
    await chat.locator('[data-scope-mode="selected"]').evaluate(button => button.click());
    await expect(chat.locator('.workspace-genome-pill.in-scope')).toHaveCount(0);
    await chat.locator('.workspace-genome-pill.is-active').evaluate(button => button.click());
    await chat.locator('.headless-genome').evaluate(button => button.click());
    await expect(chat.locator('.headless-genome.in-scope')).toHaveCount(1);
    await expect(chat.locator('.workspace-genome-pill.in-scope')).toHaveCount(2);

    const outcome = await chat.evaluate(async () => {
      const cm = window.workspaceChatHost.chatManager;
      const scope = cm.getWorkspaceScope();
      const headless = scope.windows.find(w => w.headlessGenome);
      cm.activeTurnTarget = await cm.captureTurnWorkspaceTarget();
      const seq = await cm.executeToolViaWorkspaceGateway('get_sequence', {
        start: 1,
        end: 6,
        strand: '-',
        windowId: headless.windowId,
      });
      const gene = await cm.executeToolViaWorkspaceGateway('find_gene_by_name', {
        name: 'dnaA',
        windowId: headless.windowId,
      });
      const fanout = await cm.runOnTabs({ tool: 'get_genome_info' });
      const comparison = await cm.compareGenomes({ genes: ['dnaA', 'missingGene'], motifs: ['GGCC'] });
      const blocked = await cm
        .executeToolViaWorkspaceGateway('navigate_to_position', {
          chromosome: 'BG_CHR',
          position: 1,
          windowId: headless.windowId,
        })
        .catch(error => error.message);
      await window.ipcRenderer.invoke('workspace-chat:end-turn', cm.activeTurnTarget.turnId);
      cm.activeTurnTarget = null;
      return { seq, gene, fanout, comparison, blocked };
    });

    expect(outcome.seq.result).toMatchObject({ headlessGenome: true, sequence: 'GGCCAT', length: 6 });
    expect(outcome.gene.result).toMatchObject({ headlessGenome: true, found: true, genes_found: 1 });
    expect(outcome.gene.result.genes[0]).toMatchObject({ name: 'dnaA', locus_tag: 'BG_0001' });
    expect(outcome.fanout.succeeded).toBe(2);
    expect(outcome.fanout.results.map(r => r.result.result.genomeInfo.length).sort((a, b) => a - b)).toEqual([4, 24]);
    expect(outcome.comparison.success).toBe(true);
    expect(outcome.comparison.runId).toMatch(/^run_/);
    expect(outcome.comparison.reportSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(outcome.comparison.summary.comparedCount).toBe(2);
    expect(outcome.comparison.summary.sourceBreakdown).toEqual({ liveTabs: 1, headless: 1, savedSummaries: 0 });
    expect(outcome.comparison.geneMatrix.find(g => g.gene === 'dnaA').presentCount).toBe(1);
    expect(outcome.comparison.geneMatrix.find(g => g.gene === 'missingGene').presentCount).toBe(0);
    expect(outcome.blocked).toMatch(/read-only/i);

    await chat.locator('.workspace-headless-group > button:last-child').evaluate(button => button.click());
    await expect(chat.locator('.headless-genome')).toHaveCount(0);

    // Restart Electron and verify the saved AnalysisRun is still retrievable via tools and UI
    const savedRunId = outcome.comparison.runId;
    await getApp().close();
    const restartedChat = await launch(false);
    const recalled = await restartedChat.evaluate(async runId => {
      const cm = window.workspaceChatHost.chatManager;
      const listed = await cm.listAnalysisRuns();
      const fetched = await cm.getAnalysisRun({ runId });
      await window.workspaceChatHost.openSessionsDrawer();
      return { listed, fetched };
    }, savedRunId);

    expect(recalled.listed.success).toBe(true);
    expect(recalled.listed.runs.some(r => r.runId === savedRunId)).toBe(true);
    expect(recalled.fetched.success).toBe(true);
    expect(recalled.fetched.run.integrityValid).toBe(true);
    expect(recalled.fetched.run.summary.comparedCount).toBe(2);
    await expect(restartedChat.locator(`.workspace-analysis-run-card[data-run-id="${savedRunId}"]`)).toHaveCount(1);
    await restartedChat
      .locator(`.workspace-analysis-run-card[data-run-id="${savedRunId}"] .workspace-analysis-run-delete`)
      .evaluate(button => button.click());
    await expect(restartedChat.locator('.workspace-analysis-run-card')).toHaveCount(0);
  });
});

test('ChatBox tools set explicit dock positions without replacing the open conversation', async () => {
  await withWorkspace(async ({ launch, getApp }) => {
    const chat = await launch();
    const app = getApp();
    let genome;
    await expect
      .poll(() => {
        genome = app.windows().find(p => p.url().includes('/renderer/index.html'));
        return Boolean(genome);
      })
      .toBe(true);
    const set = (panel, position) =>
      chat.evaluate(
        async params => {
          const cm = window.workspaceChatHost.chatManager;
          cm.activeTurnTarget = await cm.captureTurnWorkspaceTarget();
          try {
            return await cm.executeToolByName('set_panel_layout', params);
          } finally {
            await window.ipcRenderer.invoke('workspace-chat:end-turn', cm.activeTurnTarget.turnId);
            cm.activeTurnTarget = null;
          }
        },
        { panel, position }
      );

    await chat.evaluate(() => window.workspaceChatHost.configManager.addChatMessage('Keep this conversation', 'user'));
    await chat.evaluate(() => window.workspaceChatHost.setChatDetached(true));
    await expect(chat.locator('body')).toHaveAttribute('data-detached', 'true');

    for (const [panel, position] of [
      ['chatbox', 'left'],
      ['sidebar', 'right'],
      ['sequence_track', 'right'],
    ]) {
      for (let i = 0; i < 2; i++) {
        expect(await set(panel, position)).toMatchObject({ success: true, position });
      }
    }

    await expect(chat.locator('body')).toHaveAttribute('data-detached', 'false');
    await expect(chat.locator('body')).toHaveAttribute('data-side', 'left');
    await expect(genome.locator('.main-content')).toHaveAttribute('data-sidebar-side', 'right');
    await expect(genome.locator('#viewerContainer')).toHaveAttribute('data-sequence-dock', 'right');
    await expect(genome.locator('#splitter')).toHaveAttribute('aria-orientation', 'vertical');
    expect(await set('sequence_track', 'left')).toMatchObject({ success: false });
    expect(await set('sequence_track', 'bottom')).toMatchObject({ success: true, position: 'bottom' });
    await expect(genome.locator('#splitter')).toHaveAttribute('aria-orientation', 'horizontal');
    expect(
      await chat.evaluate(() =>
        window.workspaceChatHost.configManager
          .getChatHistory()
          .some(message => message.message === 'Keep this conversation')
      )
    ).toBe(true);
  });
});

test('Chinese and mixed-language layout requests execute both model-issued calls through ChatBox', async () => {
  await withWorkspace(async ({ launch, getApp }) => {
    const chat = await launch();
    const app = getApp();
    let genome;
    await expect
      .poll(() => {
        genome = app.windows().find(p => p.url().includes('/renderer/index.html'));
        return Boolean(genome);
      })
      .toBe(true);
    // Start from the opposite positions so defaults cannot satisfy this test.
    expect(await genome.evaluate(() => window.genomeBrowser.uiManager.setSequencePanelDock('right'))).toBe('right');
    await chat.evaluate(() => window.workspaceChatHost.setChatSide('right'));
    await expect(chat.locator('body')).toHaveAttribute('data-side', 'right');
    await expect(genome.locator('#viewerContainer')).toHaveAttribute('data-sequence-dock', 'right');

    const sendLayoutRequest = (prompt, chatSide, sequenceDock) =>
      chat.evaluate(
        async ({ prompt, chatSide, sequenceDock }) => {
          const cm = window.workspaceChatHost.chatManager;
          cm.llmConfigManager.isConfigured = () => true;
          let round = 0;
          cm.llmConfigManager.sendMessageWithHistory = async () => {
            if (round++ > 0) return '布局已调整。';
            const targets = [
              { panel: 'chatbox', position: chatSide },
              { panel: 'sequence_track', position: sequenceDock },
            ];
            return {
              role: 'assistant',
              provider: 'openai',
              content: null,
              finish_reason: 'tool_calls',
              tool_calls: targets.map(parameters => ({
                id: `layout_${parameters.panel}_${parameters.position}`,
                type: 'function',
                function: { name: 'set_panel_layout', arguments: JSON.stringify(parameters) },
              })),
            };
          };
          await cm.sendMessageProgrammatically(prompt);
        },
        { prompt, chatSide, sequenceDock }
      );

    await sendLayoutRequest('把 ChatBox 放左边，Sequence Track 放底部。', 'left', 'bottom');
    await expect(chat.locator('body')).toHaveAttribute('data-side', 'left');
    await expect(genome.locator('#viewerContainer')).toHaveAttribute('data-sequence-dock', 'bottom');

    await sendLayoutRequest('把 ChatBox 放RIGHT边，Sequence Track 放RIGHT。', 'right', 'right');
    await expect(chat.locator('body')).toHaveAttribute('data-side', 'right');
    await expect(genome.locator('#viewerContainer')).toHaveAttribute('data-sequence-dock', 'right');
    await expect(chat.locator('#chatMessages')).not.toContainText('State-changing calls withheld');
  });
});

test('ChatBox defaults to model intent, offers keywords, and asks before a persistent action', async () => {
  await withWorkspace(async ({ launch, getApp }) => {
    const chat = await launch();
    const app = getApp();
    let genome;
    await expect
      .poll(() => {
        genome = app.windows().find(p => p.url().includes('/renderer/index.html'));
        return Boolean(genome);
      })
      .toBe(true);
    await chat.evaluate(async () => {
      const host = window.workspaceChatHost;
      const cm = host.chatManager;
      await host.setChatSide('right');
      cm.getChatboxModelSelection = () => ({ providerKey: 'local', model: 'stub' });
      cm.llmConfigManager.isConfigured = () => true;
      window.testIntentCalls = 0;
      cm.llmConfigManager.classifyToolIntent = async () => {
        window.testIntentCalls += 1;
        return window.testIntentResult ?? [0];
      };
    });

    const start = (prompt, tool, parameters) =>
      chat.evaluate(
        ({ prompt, tool, parameters }) => {
          const cm = window.workspaceChatHost.chatManager;
          const build = cm.buildSystemMessageOriginal || cm.buildSystemMessage.bind(cm);
          cm.buildSystemMessageOriginal = build;
          cm.buildSystemMessage = async (...args) => {
            const text = await build(...args);
            cm.lastSystemPromptMetadata.selectedTools = [{ name: tool }];
            return text;
          };
          let initial = true;
          cm.llmConfigManager.sendMessageWithHistory = async messages => {
            // Leave retrieval translation harmless if enabled for the Chinese prompt.
            if (messages[0]?.content?.startsWith('Rewrite the user message')) return 'move ChatBox to the left';
            if (!initial) return 'Done.';
            initial = false;
            return {
              role: 'assistant',
              provider: 'openai',
              content: null,
              finish_reason: 'tool_calls',
              tool_calls: [
                {
                  id: 'intent_' + (parameters.name || parameters.position),
                  type: 'function',
                  function: { name: tool, arguments: JSON.stringify(parameters) },
                },
              ],
            };
          };
          window.testIntentTurn = cm.sendMessageProgrammatically(prompt);
        },
        { prompt, tool, parameters }
      );
    const finish = () => chat.evaluate(() => window.testIntentTurn);
    const stored = () => genome.evaluate(() => window.genomeBrowser.configManager.get('viewStates', []));
    const dialog = chat.getByRole('dialog', { name: 'Approve proposed tool actions?' });
    const permission = chat.getByRole('combobox', { name: 'Confirmation preference' });
    await expect(permission).toBeVisible();
    await expect(permission).toBeEnabled();
    await expect(permission).toHaveValue('risk');
    const decisions = await chat.evaluate(() => {
      const cm = window.workspaceChatHost.chatManager;
      return ['plan_cloning_strategy', 'export_cloning_protocol'].map(tool_name =>
        cm.getChatToolPermission({ tool_name, parameters: {} })
      );
    });
    expect(decisions).toEqual(['allow', 'ask']);

    await start('ChatBox 到左边去。', 'set_panel_layout', { panel: 'chatbox', position: 'left' });
    await finish();
    await expect(chat.locator('body')).toHaveAttribute('data-side', 'left');
    expect(await chat.evaluate(() => window.testIntentCalls)).toBe(1);

    // A classifier miss must reach the user even for normally automatic UI actions.
    await chat.evaluate(() => {
      window.testIntentResult = [];
    });
    await start('把 ChatBox 放右边。', 'set_panel_layout', { panel: 'chatbox', position: 'right' });
    await expect(dialog).toContainText('把 ChatBox 放右边。');
    await expect(dialog).toContainText('set_panel_layout');
    await expect(chat.locator('body')).toHaveAttribute('data-side', 'left');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await finish();
    await expect(chat.locator('body')).toHaveAttribute('data-side', 'left');

    // A pending approval must reveal even a hidden workspace sidebar.
    const hidden = await chat.evaluate(() => window.ipcRenderer.invoke('workspace-chat:set-visible', { visible: false }));
    expect(hidden.chatVisible).toBe(false);
    await start('Save my current view as consent example.', 'save_view_state', { name: 'consent example' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('consent example');
    const revealed = await chat.evaluate(() => window.ipcRenderer.invoke('workspace-chat:get-state'));
    expect(revealed.chatVisible).toBe(true);
    const centered = await dialog.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return Math.abs(rect.top + rect.bottom - innerHeight) < 2 && Math.abs(rect.left + rect.right - innerWidth) < 2;
    });
    expect(centered).toBe(true);
    const workflow = chat.locator('#workflowProgressPanel');
    await expect(workflow).toHaveAttribute('data-status', 'awaiting_approval');
    await expect(workflow).toContainText('Review the existing confirmation dialog');
    await expect(workflow).not.toContainText('consent example');
    await expect(permission).toBeDisabled();
    expect(await stored()).toEqual([]);
    // A synthetic click (for example from generated code) is not consent.
    await dialog.getByRole('button', { name: 'Approve once' }).evaluate(button => button.click());
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await finish();
    await expect(workflow).toHaveAttribute('data-status', 'cancelled');
    await expect(workflow).toContainText('Approval not granted');
    expect(await stored()).toEqual([]);

    // The action buttons remain visible when parameters exceed the viewport.
    await start('Save my current view as a long example.', 'save_view_state', { name: 'long example '.repeat(500) });
    await expect(dialog).toBeVisible();
    const contents = dialog.locator('.chat-tool-authorization-content');
    expect(await contents.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
    await expect(dialog.getByRole('button', { name: 'Approve once' })).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 });
    await chat.keyboard.press('Escape');
    await finish();
    expect(await stored()).toEqual([]);

    await start('Save my current view as approved example.', 'save_view_state', { name: 'approved example' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Approve once' }).click();
    await finish();
    expect(await stored()).toEqual([expect.objectContaining({ name: 'approved example' })]);

    await chat.evaluate(() => {
      window.testIntentResult = [0];
    });
    const settings = chat.locator('#chatboxSettingsModal');
    const showBehavior = async () => {
      await chat.evaluate(() => window.workspaceChatHost.chatManager.chatBoxSettingsManager.showSettingsModal());
      await settings.locator('[data-tab="behavior"]').click();
    };
    const saveSettings = async () => {
      await settings.locator('#chatboxSaveSettingsBtn').click();
      await expect(settings).toBeHidden();
    };
    await showBehavior();
    await expect(settings.locator('#toolIntentMode')).toHaveValue('model');
    await expect(settings.locator('#toolPermissionMode')).toHaveValue('risk');
    const warning = chat.locator('dialog.tool-confirmation:modal');
    await settings.locator('#toolPermissionMode').selectOption('full_access');
    await settings.locator('#chatboxSaveSettingsBtn').click();
    await expect(warning).toBeVisible();
    await chat.keyboard.press('Escape');
    await expect(warning).toHaveCount(0);
    await expect(settings).toBeVisible();
    await expect(settings.locator('#toolPermissionMode')).toHaveValue('risk');
    await settings.locator('#toolIntentMode').selectOption('keywords');
    await settings.locator('#toolPermissionMode').selectOption('ask');
    await saveSettings();
    await expect(permission).toHaveValue('ask');
    const callsBefore = await chat.evaluate(() => window.testIntentCalls);

    await start('把 ChatBox 放右边。', 'set_panel_layout', { panel: 'chatbox', position: 'right' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Approve once' }).click();
    await finish();
    await expect(chat.locator('body')).toHaveAttribute('data-side', 'right');
    expect(await chat.evaluate(() => window.testIntentCalls)).toBe(callsBefore);

    await permission.selectOption('read_only');
    await expect(permission).toBeEnabled();
    await expect(permission).toHaveValue('read_only');
    await expect
      .poll(() =>
        genome.evaluate(() => window.genomeBrowser.chatManager.chatBoxSettingsManager.getSetting('toolPermissionMode'))
      )
      .toBe('read_only');
    await showBehavior();
    await expect(settings.locator('#toolPermissionMode')).toHaveValue('read_only');
    await settings.locator('.modal-header .modal-close').click();
    await expect(settings).toBeHidden();
    await start('把 ChatBox 放左边。', 'set_panel_layout', { panel: 'chatbox', position: 'left' });
    await finish();
    await expect(chat.locator('#chatMessages')).toContainText('ChatBox is in Read only mode.');
    await expect(chat.locator('body')).toHaveAttribute('data-side', 'right');
    await expect(dialog).toHaveCount(0);

    await permission.selectOption('full_access');
    await expect(warning).toBeVisible();
    await chat.keyboard.press('Escape');
    await expect(warning).toHaveCount(0);
    await expect(permission).toHaveValue('read_only');
    await permission.selectOption('full_access');
    await warning.getByRole('button', { name: 'Confirm' }).click();
    await expect(permission).toBeEnabled();
    await expect(permission).toHaveValue('full_access');
    await start('Save my current view as full access example.', 'save_view_state', { name: 'full access example' });
    await finish();
    expect((await stored()).map(view => view.name)).toEqual(['approved example', 'full access example']);
    await expect(dialog).toHaveCount(0);

    // The hidden legacy mode skips prompts but still enforces intent checks.
    await permission.selectOption('full');
    await expect(permission).toBeEnabled();
    await expect(permission).toHaveValue('full');
    await start('How do I save the current view?', 'save_view_state', { name: 'not authorized' });
    await finish();
    expect((await stored()).map(view => view.name)).not.toContain('not authorized');
    await expect(dialog).toHaveCount(0);

    await app.close();
    const reopened = await launch(false);
    await expect(reopened.getByRole('combobox', { name: 'Confirmation preference' })).toHaveValue('full');
  });
});

test('detached Project Manager has a peer agent and rejoins the shared ChatBox on collection', async () => {
  await withWorkspace(async ({ launch, getApp }) => {
    const first = await launch();
    const app = getApp();
    await app.evaluate(({ Menu, BrowserWindow }) => {
      const group = Menu.getApplicationMenu().items.find(item => item.label === 'Project');
      const item = group.submenu.items.find(entry => entry.label === 'Project Manager');
      item.click(item, BrowserWindow.getFocusedWindow(), {});
    });
    const host = app.windows().find(page => page.url().includes('/workspace-host.html'));
    const tool = host.locator('[data-document-id]').first();
    await expect(tool).toBeVisible();
    await expect(tool.locator('.workspace-tab-title')).toHaveText('Project Manager');
    await tool.evaluate(tab => window.electronAPI.documentTabAction('detach', Number(tab.dataset.documentId)));
    const findOther = (file, original) => app.windows().find(p => p !== original && p.url().includes(file));
    await expect.poll(() => !!findOther('/workspace-host.html', host)).toBe(true);
    const detached = findOther('/workspace-host.html', host);
    await detached.locator('#workspaceChatToggleButton').evaluate(button => button.click());
    await expect.poll(() => !!findOther('/workspace-chat.html', first)).toBe(true);
    const second = findOther('/workspace-chat.html', first);
    await expect(second.locator('.workspace-genome-pill.is-active .workspace-genome-pill-name')).toHaveText(
      'Project Manager'
    );
    await expect(first.locator('#workspacePeer option')).toHaveCount(1);
    const context = await first.evaluate(async () => {
      const chat = window.chatManager;
      const project = chat.workspaceWindows.find(tab => tab.documentKind === 'project');
      chat.setWorkspaceScope({ mode: 'selected', windowIds: [project.windowId] });
      const turn = await chat.captureTurnWorkspaceTarget();
      try {
        chat.activeTurnTarget = turn;
        return {
          metadata: turn.documentContext[0],
          read: await window.ipcRenderer.invoke('read-document', { documentId: project.windowId }),
          prompt: chat.getTranscriptService().createTurnStartMessage('Describe this tab').content,
          targets: chat.resolveScopedWindowIds(),
        };
      } finally {
        chat.activeTurnTarget = null;
        await window.ipcRenderer.invoke('workspace-chat:end-turn', turn.turnId);
        chat.setWorkspaceScope({ mode: 'active' });
      }
    });
    expect(context.metadata).toMatchObject({ metadataOnly: true, title: 'Project Manager', kind: 'project' });
    expect(context.metadata).not.toHaveProperty('text');
    expect(context.metadata).not.toHaveProperty('url');
    expect(context.read).toMatchObject({ success: false, error: expect.stringMatching(/metadata only/i) });
    expect(context.prompt).toContain('Project Manager');
    expect(context.prompt).toContain('metadataOnly');
    expect(context.targets).toEqual([]);
    await second.evaluate(() => {
      window.chatManager.sendToLLM = async message => 'Peer received ' + message;
    });
    await first.locator('#chatInput').fill('Check this project');
    await first.locator('#askWorkspaceAgent').click();
    await expect(first.locator('body')).toContainText('Peer received');
    await expect(second.locator('body')).toContainText('Check this project');
    const outcome = await first.evaluate(async () => {
      const chat = window.chatManager;
      chat.agentSystemEnabled = true;
      chat.llmConfigManager.isConfigured = () => true;
      const rounds = [];
      chat.llmConfigManager.sendMessageWithHistory = async history => {
        rounds.push(JSON.stringify(history));
        if (rounds.length > 1) return 'Integrated project evidence.';
        const task = { type: 'workspace_question', parameters: { question: 'Check project evidence' } };
        const agentName = chat.getDelegationPeers()[0]?.id;
        return {
          role: 'assistant', provider: 'openai', finish_reason: 'tool_calls', content: null,
          tool_calls: [{ id: 'assign_peer', type: 'function', function: {
            name: 'assign_task_to_agent', arguments: JSON.stringify({ agentName, task }),
          } }],
        };
      };
      await chat.sendMessageProgrammatically('Review the available project evidence.');
      return { rounds, coordinator: chat.multiAgentSystem?.executionMetrics.get('CoordinatorAgent:assign_task_to_agent') };
    });
    expect(outcome.rounds[0]).toContain('workspace_question');
    expect(outcome.rounds[1]).toContain('Peer received Read-only subtask');
    expect(outcome.coordinator).toBeTruthy();
    await expect(second.locator('body')).toContainText('Check project evidence');
    await host.locator('#attachAllButton').evaluate(button => button.click());
    await expect(tool).toBeVisible();
    await expect(first.locator('#workspacePeer option')).toHaveCount(0);
    await expect.poll(() => second.isClosed()).toBe(true);
  });
});

test('collaboration benchmark routes synthetic evidence through the real coordinator and cleans up', async () => {
  await withWorkspace(async ({ launch, getApp }) => {
    await launch();
    const genome = getApp().windows().find(page => page.url().includes('/renderer/index.html'));
    await genome.locator('#benchmarkBtn').click();
    await expect(genome.locator('#suite-collaboration')).toBeAttached();
    const outcome = await genome.evaluate(async () => {
      const framework = window.benchmarkManager.framework;
      const chat = framework.chatManager;
      chat.agentSystemEnabled = true;
      chat.llmConfigManager.isConfigured = () => true;
      // Exercise all fixture routes with a scripted provider, including failures.
      const seen = new Set();
      const leaks = [];
      let evidence;
      chat.llmConfigManager.sendMessageWithHistory = async history => {
        const { id, instruction, expectedResult: { agents, local, answer, schedule } } = framework.currentTest;
        const text = JSON.stringify(history);
        const linked = schedule === 'sequential' && text.match(/Linked record (L\d+)/)?.[1];
        const followUp = linked && !seen.has(id + ':linked');
        if (seen.has(id) && !followUp) {
          if (framework.currentTest.expectedResult.failure && !text.includes('sourceStatus')) {
            throw new Error('The coordinator dropped the peer status from the conversation.');
          }
          if (id === 'collaboration_01') evidence = text.match(/V-\d{4}/)?.[0];
          return local ? (chat.multiAgentSystem.agents.get(local).isActive ? 'ACTIVE' : 'INACTIVE') : answer;
        }
        seen.add(followUp ? id + ':linked' : id);
        if (/V-\d{4}/.test(text) || chat.getDelegationPeers().some(peer => !peer.id.startsWith('fixture-'))) {
          leaks.push(id);
        }
        if (!local && !agents.length) return answer;
        const targets = local ? [local] : schedule === 'sequential' ? [agents[followUp ? 1 : 0]] : agents;
        return {
          role: 'assistant', provider: 'openai', finish_reason: 'tool_calls', content: null,
          tool_calls: targets.map((agentName, index) => {
            const question = 'Verification code for ' + (linked || instruction.match(/R[0-9]+/)?.[0]) + '?';
            const task = { type: 'workspace_question', parameters: { question } };
            return { id: id + '_' + agentName + '_' + index, type: 'function', function: {
              name: local ? 'get_agent_status' : 'assign_task_to_agent',
              arguments: JSON.stringify(local ? { agentName } : { agentName, task }),
            } };
          }),
        };
      };
      const results = await framework.runAllBenchmarks({ suites: ['collaboration'] });
      const suite = results.testSuiteResults[0];
      return {
        leaks, evidence, stats: suite.stats.collaboration,
        receipts: suite.testResults.filter(row => row.benchmarkEvidence?.version === 1).length,
        receiptView: window.benchmarkUI.generateLLMInteractionDisplay(suite.testResults[0]).includes('Benchmark execution evidence'),
        failures: suite.testResults.filter(row => !row.success).map(row => [row.testId, row.errors, row.llmResponse?.slice(0, 150)]),
        cleaned: !chat.benchmarkCollaboration && !chat.activeTurnTarget && !chat.benchmarkAutomationActive,
      };
    });
    expect(outcome, JSON.stringify(outcome)).toMatchObject({
      leaks: [], failures: [], evidence: 'V-1937', cleaned: true,
      receipts: 28, receiptView: true,
      stats: { evaluated: 28, targetAccuracy: 100, agentSelectionAccuracy: 100, recoveryRate: 100, unnecessaryDelegationRate: 0 },
    });
  });
});

test('workspace file tools restore the directory and publish only verified PDFs', async () => {
  const { PDFDocument } = require('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const bytes = Buffer.from(await pdf.save());
  const server = require('node:http').createServer((request, response) => {
    response.setHeader('Content-Type', 'application/pdf');
    response.end(request.url === '/paper' ? bytes : Buffer.from('<html>Sign in</html>'));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    await withWorkspace(async ({ launch, profile, getApp }) => {
      let page = await launch();
      const run = (name, parameters = {}) =>
        page.evaluate(([tool, args]) => window.workspaceChatHost.chatManager.executeToolByName(tool, args), [name, parameters]);
      const folder = path.join(profile, 'articles');
      await fs.mkdir(folder);
      expect(await run('set_working_directory', { directory_path: folder })).toMatchObject({ success: true });
      await getApp().close();
      page = await launch();
      expect(await run('get_working_directory')).toMatchObject({ currentDirectory: folder, valid: true });
      const url = 'http://127.0.0.1:' + server.address().port;
      const args = { destinationPath: '.', filename: 'article.pdf' };
      expect(await run('download_internet_file', { ...args, url: url + '/paper' })).toMatchObject({ success: true });
      expect(await run('download_internet_file', { ...args, url: url + '/html' })).toMatchObject({
        success: false, errorCode: 'DOWNLOAD_SOURCE_FAILED',
      });
      expect(await fs.readFile(path.join(folder, args.filename))).toEqual(bytes);
      expect(await fs.readdir(folder)).toEqual([args.filename]);
    });
  } finally {
    server.close();
  }
});

test('Agent Execution Policy saves validated limits, syncs windows and resets after restart', async () => {
  await withWorkspace(async ({ launch, getApp }) => {
    let chat = await launch();
    const openExecution = async () => {
      let genome;
      await expect.poll(() => {
        genome = getApp().windows().find(p => p.url().includes('/renderer/index.html'));
        return Boolean(genome);
      }).toBe(true);
      await genome.waitForFunction(() => Boolean(window.settingsCenter && window.chatManager?.chatBoxSettingsManager));
      await genome.evaluate(() => window.settingsCenter.open('ai.agents', { tab: 'execution' }));
      genome = await settingsDocument(getApp());
      await expect(genome.locator('#execution-tab')).toBeVisible();
      return genome;
    };
    let genome = await openExecution();
    const rounds = genome.locator('#functionCallRounds');
    const timeout = genome.locator('#responseTimeout');
    const totalCalls = genome.locator('#maxTotalToolCalls');
    const save = genome.locator('#settingsCenterSaveBtn');
    await expect(genome.locator('#completionThreshold')).toHaveCount(0);
    await rounds.fill('101');
    await save.click();
    await expect(save).toBeEnabled();
    expect(await rounds.evaluate(input => input.validity.rangeOverflow)).toBe(true);
    expect(await genome.evaluate(() => window.chatManager.configManager.get('llm.functionCallRounds'))).not.toBe(101);
    await rounds.fill('50');
    await timeout.fill('45');
    await totalCalls.fill('123');
    await genome.locator('#enableEarlyCompletion').uncheck();
    await save.click();
    await expect(save).toBeDisabled();
    await expect.poll(() => chat.evaluate(() => {
      const m = window.workspaceChatHost.chatManager;
      return [
        m.configManager.get('llm.functionCallRounds'),
        m.llmConfigManager.getRequestTimeoutMs(),
        m.configManager.get('llm.maxTotalToolCalls'),
        m.configManager.get('llm.enableEarlyCompletion'),
      ];
    })).toEqual([50, 45000, 123, false]);
    await getApp().close();
    chat = await launch();
    genome = await openExecution();
    await expect(genome.locator('#functionCallRounds')).toHaveValue('50');
    await expect(genome.locator('#responseTimeout')).toHaveValue('45');
    await expect(genome.locator('#maxTotalToolCalls')).toHaveValue('123');
    await expect(genome.locator('#enableEarlyCompletion')).not.toBeChecked();
    genome.once('dialog', dialog => dialog.accept());
    await genome.locator('#resetMultiAgentSettingsBtn').click();
    await expect(genome.locator('#functionCallRounds')).toHaveValue('10');
    await expect(genome.locator('#responseTimeout')).toHaveValue('180');
    await expect(genome.locator('#maxTotalToolCalls')).toHaveValue('200');
    await expect(genome.locator('#enableEarlyCompletion')).toBeChecked();
    await expect.poll(() => chat.evaluate(() => window.workspaceChatHost.chatManager.configManager.get('llm.functionCallRounds'))).toBe(10);
  });
});

test('cleanup preview protects the current version and cancellation leaves both files intact', async () => {
  await withWorkspace(async ({ launch, profile }) => {
    const files = ['1700000000000', '1700000000100'].map((stamp, i) => {
      const name = 'review__cxv-' + stamp + '-abcdef12-task' + i + '__.md';
      return { name, id: 'f' + i, path: name };
    });
    for (const file of files) await fs.writeFile(path.join(profile, file.path), 'original-' + file.id);
    const project = { id: 'alpha', name: 'Review', dataFolderPath: profile, files, folders: [], metadata: {} };
    await fs.writeFile(path.join(profile, 'projects.json'), JSON.stringify({ projects: { alpha: project } }));
    const chat = await launch();
    const summary = await chat.evaluate(async () => {
      const cm = window.workspaceChatHost.chatManager;
      cm.activeProjectId = 'alpha';
      const malformed = await cm.manageProject({ action: 'delete_file', projectId: 'alpha', fileIds: ['f0', 'f1'] });
      const list = await cm.manageProject({ action: 'list_files', projectId: 'alpha' });
      return { malformed, list };
    });
    expect(summary.malformed).toMatchObject({ success: false, errorCode: 'INVALID_PROJECT_INPUT', sideEffectsOccurred: false });
    expect(summary.list.success, summary.list.error).toBe(true);
    expect(summary.list.items.find(item => item.id === 'f1')?.artifact?.status).toBe('current');
    const review = chat.evaluate(async () => {
      const cm = window.workspaceChatHost.chatManager;
      const tools = [{ tool_name: 'manage_project', parameters: { action: 'delete_file', projectId: 'alpha', fileIds: ['f0'] } }];
      const { signal } = new AbortController();
      const message = 'Clean up old files and keep the latest report.';
      window.ProjectCleanupReview.preflight(cm, tools);
      await window.ProjectCleanupReview.prepare(cm, tools, message, signal);
      return cm.reviewChatToolApproval(tools, signal, message);
    });
    const dialog = chat.locator('dialog.chat-tool-authorization');
    await expect(dialog).toContainText(files[0].name);
    await expect(dialog).toContainText(files[1].name);
    await expect(dialog).toContainText('permanently delete');
    await dialog.locator('.btn-secondary').click();
    expect(await review).toBe(false);
    for (const file of files) expect(await fs.readFile(path.join(profile, file.path), 'utf8')).toBe('original-' + file.id);
  });
});

test('Experiment records preserve references, results and review history after restart', async () => {
  await withWorkspace(async ({ launch, profile, getApp }) => {
    const folder = path.join(profile, 'survey');
    await fs.mkdir(folder);
    const project = {
      id: 'alpha',
      name: 'Field survey',
      dataFolderPath: folder,
      files: [{ id: 'file1', name: 'summary.tsv', path: 'summary.tsv' }],
      protocolReferences: [{ id: 'survey_form', name: 'Survey form', source: 'user', version: '1' }],
      folders: [],
      metadata: {},
    };
    const summary = path.join(folder, 'summary.tsv');
    const report = path.join(profile, 'experiment-report.txt');
    await fs.writeFile(summary, 'Location\tCount\nNorth\t14');
    await fs.writeFile(path.join(profile, 'projects.json'), JSON.stringify({ projects: { alpha: project } }));
    const open = async () => {
      await launch();
      const app = getApp();
      await app.evaluate(({ Menu, BrowserWindow }) => {
        const group = Menu.getApplicationMenu().items.find(item => item.label === 'Project');
        const item = group.submenu.items.find(entry => entry.label === 'Project Manager');
        item.click(item, BrowserWindow.getFocusedWindow(), {});
      });
      let page;
      await expect
        .poll(() => {
          page = app.windows().find(p => new URL(p.url()).pathname.endsWith('/project-manager.html'));
          return Boolean(page);
        })
        .toBe(true);
      await page.locator('[data-project-id="alpha"] .tree-label').click();
      const panel = page.locator('#resourceContent');
      await page.locator('#projectPrimers').click();
      await expect(page.locator('#projectContent')).toBeHidden();
      await panel.getByRole('button', { name: 'Add Primer' }).click();
      await expect(page.locator('.registry-dialog')).toBeVisible();
      await page.locator('.registry-dialog').getByRole('button', { name: 'Close' }).click();
      await page.locator('#projectLabRegistries').click();
      await panel.getByRole('button', { name: 'Samples', exact: true }).click();
      await expect(panel.getByRole('button', { name: 'Add Sample' })).toBeVisible();
      await page.locator('[data-resource="protocols"]').click();
      await expect(panel.locator('aside')).toContainText('Survey form');
      await page.locator('#projectExperiments').click();
      return page.locator('.experiment-dialog');
    };
    let dialog = await open();
    const click = name => dialog.getByRole('button', { name, exact: true }).click();
    await dialog.page().locator('#resourceContent').getByRole('button', { name: 'Add record' }).click();
    await click('Save version');
    await expect(dialog.getByRole('alert')).toBeInViewport();
    await expect(dialog.getByLabel('Record title')).toBeFocused();
    await dialog.getByLabel('Record title').fill('Survey A');
    await dialog.getByLabel('Category').fill('Field notes');
    await dialog.getByLabel('Objective').fill('Check total');
    await dialog.getByLabel('Survey form').check();
    await dialog.getByLabel('summary.tsv').check();
    await dialog.locator('input[type=file]').setInputFiles(summary);
    await expect(dialog.getByLabel('Result summary')).toHaveValue(/North/);
    await click('Save version');
    await expect(dialog.locator('td')).toHaveCount(4);
    const cell = dialog.getByRole('cell', { name: 'North' });
    await cell.scrollIntoViewIfNeeded();
    await expect(cell).toBeInViewport({ ratio: 0.9 });
    await click('Approved');
    await expect(dialog.getByRole('alert')).toContainText('Enter a reviewer name.');
    await expect(dialog.getByLabel('Reviewer', { exact: true })).toBeFocused();
    await dialog.getByLabel('Reviewer', { exact: true }).fill('Reviewer A');
    await expect(dialog.getByRole('alert')).toBeEmpty();
    await dialog.getByLabel('Review notes').fill('Checked totals');
    await click('Approved');
    await expect(dialog).toContainText('Checked totals');
    await click('New version');
    await dialog.getByLabel('Result summary').fill('Updated');
    await click('Save version');
    await expect(dialog.locator('select')).toHaveValue(/v2/);
    await click('Close');
    await getApp().close();
    dialog = await open();
    await dialog.page().locator('#resourceContent aside').getByRole('button', { name: 'Open', exact: true }).click();
    await expect(dialog).toContainText('Unreviewed');
    const notes = dialog.getByLabel('Review notes');
    await notes.fill('Pending review');
    await dialog.page().evaluate(() => {
      window.confirm = () => false;
    });
    await dialog.locator('select').selectOption({ index: 0 });
    await expect(dialog.locator('select')).toHaveValue(/v2/);
    await expect(notes).toHaveValue('Pending review');
    await dialog.page().evaluate(() => {
      window.confirm = () => true;
    });
    await dialog.locator('select').selectOption({ index: 0 });
    await expect(dialog).toContainText('Checked totals');
    // Supply only the native picker response. The IPC handler still writes the report to disk.
    await getApp().evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, report);
    await click('Export report');
    await expect.poll(() => fs.readFile(report, 'utf8').catch(() => '')).toContain('North\t14');
    const text = await fs.readFile(report, 'utf8');
    expect(text).toContain('Checked totals');
    expect(text).toContain('Survey form');
    expect(text).toContain('summary.tsv');
    expect(text).not.toContain(profile);
    expect(text).toContain('Reviewer names are self-reported.');
    expect(text).toContain('Historical version');
    const reference = text.match(/R-[0-9A-F]{24}/)?.[0];
    expect(reference).toBeTruthy();
    await click('Close');
    const panel = dialog.page().locator('#resourceContent');
    await panel.getByRole('searchbox').fill(reference);
    await panel.getByRole('button', { name: 'Find report' }).click();
    await expect(dialog.locator('select')).toHaveValue(/v1/);
    await expect(dialog).toContainText(reference);
    await click('Export review summary');
    await expect.poll(() => fs.readFile(report, 'utf8')).toContain('Metadata only');
    const summaryText = await fs.readFile(report, 'utf8');
    expect(summaryText).toContain(reference);
    expect(summaryText).not.toMatch(/North|Survey A|Reviewer A|Checked totals|summary.tsv/);
  });
});

test('ChatBox experiment actions share version history and manual review with Project Manager', async () => {
  await withWorkspace(async ({ launch, profile, getApp }) => {
    const folder = path.join(profile, 'records');
    await fs.mkdir(folder);
    await fs.writeFile(path.join(folder, 'survey.txt'), 'private attachment');
    const project = {
      id: 'alpha',
      name: 'Survey',
      dataFolderPath: folder,
      files: [{ id: 'f1', name: 'survey.txt', path: 'survey.txt' }],
      protocolReferences: [{ id: 'form', name: 'Survey form', source: 'user', version: '2' }],
      folders: [],
      metadata: {},
    };
    await fs.writeFile(path.join(profile, 'projects.json'), JSON.stringify({ projects: { alpha: project } }));
    let chat = await launch();
    const run = (action, params = {}) =>
      chat.evaluate(
        parameters => window.workspaceChatHost.chatManager.executeToolByName('manage_project', parameters),
        { projectId: 'alpha', action, ...params }
      );
    expect(await run('select_project')).toMatchObject({ success: true });
    expect(await run('list_experiment_protocols')).toMatchObject({ items: [{ id: 'form', version: '2' }] });
    // Stub the provider and intent classifier. Exercise real retrieval, approval and tool dispatch.
    await chat.evaluate(() => {
      const cm = window.workspaceChatHost.chatManager;
      cm.llmConfigManager.isConfigured = () => true;
      cm.llmConfigManager.classifyToolIntent = async () => [0];
      let sent = false;
      cm.llmConfigManager.sendMessageWithHistory = async messages => {
        if (messages[0]?.content?.startsWith('Rewrite the user message')) return 'Create an experiment record';
        if (sent) return 'Record created.';
        sent = true;
        const parameters = {
          action: 'create_experiment',
          projectId: 'alpha',
          title: 'Survey A',
          category: 'Field',
          results: 'private results',
          protocolIds: ['form'],
          fileIds: ['f1'],
        };
        return {
          role: 'assistant',
          provider: 'openai',
          content: null,
          finish_reason: 'tool_calls',
          tool_calls: [
            {
              id: 'record_create',
              type: 'function',
              function: { name: 'manage_project', arguments: JSON.stringify(parameters) },
            },
          ],
        };
      };
      window.recordTurn = cm.sendMessageProgrammatically(
        '在项目 alpha 创建实验记录 Survey A，分类 Field，结果 private results，关联方案 form 和文件 f1。'
      );
    });
    const approval = chat.locator('dialog.chat-tool-authorization');
    await expect(approval).toContainText('Survey A');
    await approval.getByRole('button', { name: 'Approve once' }).click();
    await chat.evaluate(() => window.recordTurn);
    const listed = await run('list_experiments');
    expect(listed.total).toBe(1);
    const created = listed.items[0];
    expect(created).toMatchObject({ experimentVersion: 1, status: 'Unreviewed' });
    const target = { experimentId: created.experimentId, experimentVersion: 1 };
    expect(await run('submit_experiment_review', target)).toMatchObject({ submitted: true, status: 'Pending review' });
    const manager = getApp()
      .windows()
      .find(p => new URL(p.url()).pathname.endsWith('/project-manager.html'));
    const dialog = manager.locator('.experiment-dialog');
    await expect(dialog).toContainText('private results');
    await dialog.getByLabel('Reviewer', { exact: true }).fill('Local person');
    expect(await run('revise_experiment', { ...target, title: 'Overwrite' })).toMatchObject({ success: false });
    await dialog.getByRole('button', { name: 'Approved' }).click();
    await expect(dialog.getByLabel('Reviewer', { exact: true })).toHaveCount(0);
    expect(await run('revise_experiment', { ...target, title: 'Survey B' })).toMatchObject({
      experimentVersion: 2,
      status: 'Unreviewed',
    });
    expect(await run('revise_experiment', { ...target, title: 'Stale' })).toMatchObject({ success: false });
    await dialog.getByRole('button', { name: 'Close' }).click();
    await getApp().close();
    chat = await launch();
    await run('select_project');
    const history = await run('experiment_history', { experimentId: created.experimentId });
    expect(history.items).toMatchObject([
      { status: 'Approved' },
      { status: 'Unreviewed', fileIds: ['f1'], protocolIds: ['form'] },
    ]);
    expect(JSON.stringify(history)).not.toMatch(/private|Local person/);
    expect(await run('list_experiments', { query: 'survey b' })).toMatchObject({ total: 1 });
    expect(await run('open_experiment', target)).toMatchObject({ opened: true });
    const report = path.join(profile, 'export.txt');
    await getApp().evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, report);
    expect(await run('export_experiment_report', target)).toMatchObject({ exported: true });
    expect(await fs.readFile(report, 'utf8')).toContain('Local person');
  });
});

test('a project save finishing after a GUI switch reports the original project and survives restart', async () => {
  await withWorkspace(async ({ launch, profile, getApp }) => {
    const projects = {};
    for (const id of ['alpha', 'beta']) {
      const dataFolderPath = path.join(profile, id);
      await fs.mkdir(dataFolderPath);
      projects[id] = { id, name: id, dataFolderPath, files: [], folders: [], metadata: {} };
    }
    await fs.writeFile(path.join(profile, 'projects.json'), JSON.stringify({ projects }));
    let chat = await launch();
    const run = (projectId, action, params = {}) =>
      chat.evaluate(
        parameters => window.workspaceChatHost.chatManager.executeToolByName('manage_project', parameters),
        { projectId, action, ...params }
      );
    expect(await run('alpha', 'select_project')).toMatchObject({ success: true });
    const manager = getApp()
      .windows()
      .find(page => new URL(page.url()).pathname.endsWith('/project-manager.html'));
    await manager.evaluate(() => {
      // eslint-disable-next-line no-undef
      const m = projectManagerWindow;
      const persist = m.persistProjectEdit;
      m.persistProjectEdit = async (...args) => {
        m.persistProjectEdit = persist;
        await new Promise(resolve => {
          window.resumeProjectSave = resolve;
        });
        return persist.apply(m, args);
      };
    });
    const saving = run('alpha', 'save_sample', { name: 'Only in alpha', notes: 'private registry marker' });
    await manager.waitForFunction(() => Boolean(window.resumeProjectSave));
    await manager.locator('[data-project-id="beta"] .tree-label').click();
    await manager.evaluate(() => window.resumeProjectSave());
    expect(await saving).toMatchObject({ success: true, projectId: 'alpha', activeProjectId: 'beta' });
    expect(await run('beta', 'list_samples')).toMatchObject({ success: true, total: 0 });
    await getApp().close();
    chat = await launch();
    expect(await run('alpha', 'select_project')).toMatchObject({ success: true });
    const summary = await run('alpha', 'list_samples');
    expect(summary).toMatchObject({ total: 1, items: [{ name: 'Only in alpha' }] });
    expect(JSON.stringify(summary)).not.toContain('private registry marker');
    expect(await run('alpha', 'list_samples', { includeDetails: true })).toMatchObject({
      items: [{ notes: 'private registry marker' }],
    });
    expect(await chat.evaluate(() =>
      window.workspaceChatHost.chatManager.dynamicTools.validateToolCall('manage_project', { action: 'save_sample' }).errors
    )).toContain('Specify projectId for save_sample');
  });
});

test('a queued cancel interrupts a compressed FASTA import before it replaces the active genome', async () => {
  await withWorkspace(async ({ launch, profile, getApp }) => {
    const file = path.join(profile, 'cancel.fa.gz');
    const { gzipSync } = require('node:zlib');
    await fs.writeFile(file, gzipSync('>other\n' + ('N'.repeat(80) + '\n').repeat(360000)));
    await launch();
    const app = getApp();
    const view = app.windows().find(page => new URL(page.url()).pathname.endsWith('/renderer/index.html'));
    await view.waitForFunction(() => window.genomeBrowser?.currentSequence?.fixture && !window.genomeBrowser.fileManager.isLoadingFile);
    const result = await view.evaluate(async file => {
      const genome = window.genomeBrowser;
      const manager = genome.fileManager;
      const original = manager.parseFasta;
      const before = genome.currentSequence;
      const loadId = genome.genomeLoadId;
      const controller = new AbortController();
      let entered = false;
      let timer;
      manager.parseFasta = function (options) {
        entered = true;
        timer = setTimeout(() => controller.abort(), 0);
        return original.call(this, options);
      };
      try {
        const response = await manager.loadFile(file, { reportErrors: false, signal: controller.signal });
        return { entered, status: response.status, unchanged: genome.currentSequence === before && loadId === genome.genomeLoadId };
      } finally {
        clearTimeout(timer);
        manager.parseFasta = original;
      }
    }, file);
    expect(result).toEqual({ entered: true, status: 'cancelled', unchanged: true });
  });
});

for (const language of ['en', 'zh-CN']) {
  test('Review evidence survives a handoff and distinguishes a later withdrawal · ' + language, async () => {
    await withWorkspace(async ({ launch, profile, getApp }) => {
      const zh = language === 'zh-CN';
      const record = {
        id: 'r',
        version: 2,
        savedAt: '2027-01-01T10:00:00Z',
        title: 'Field survey',
        category: 'Survey',
        objective: '',
        results: 'private-marker',
        files: [],
        protocols: [{ id: 'form', name: 'Form', source: 'user', version: '1' }],
        review: { by: 'private-reviewer', decision: 'Approved', note: '', at: '2027-01-01T10:30:00Z' },
      };
      const project = {
        id: 'review-source',
        name: 'Archive',
        files: [],
        folders: [],
        metadata: {},
        protocolReferences: [{ id: 'form', name: 'Form', source: 'user', version: '2' }],
        experimentRecords: [record],
      };
      await fs.writeFile(path.join(profile, 'projects.json'), JSON.stringify({ projects: { [project.id]: project } }));
      const destination = path.join(profile, 'snapshot.codexomics-bundle.json');
      const chat = await launch(false);
      const app = getApp();
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath });
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
      }, destination);
      const handoff = await chat.evaluate(
        id =>
          window.electronAPI.exportProjectHandoffBundle(id, {
            includeChats: false,
            includeMemories: false,
            includeAnalyses: false,
          }),
        project.id
      );
      expect(handoff.success).toBe(true);
      const imported = await chat.evaluate(() => window.electronAPI.importProjectHandoffBundle({}));
      expect(imported.success).toBe(true);
      const manager = await openProjectManager(app);
      await manager.evaluate(lang => window.i18nManager.applyLanguage(lang), language);
      const panel = manager.locator('#resourceContent');
      const dialog = manager.locator('.experiment-dialog');
      const selectProject = async id => {
        await manager.locator('[data-project-id="' + id + '"] .tree-label').click();
        await manager.locator('#projectExperiments').click();
      };
      await selectProject(project.id);
      await expect(panel.locator('aside')).toContainText(zh ? '来源或版本不同' : 'Different source or version');
      const heading = panel.locator('aside .record-evidence strong');
      await expect(heading).toHaveText(/R-[A-F0-9]{24}/);
      const key = (await heading.textContent()).match(/R-[A-F0-9]{24}/)[0];
      await panel.locator('aside button').first().click();
      await manager.evaluate(() => {
        window.confirm = () => true;
      });
      const click = name => dialog.getByRole('button', { name, exact: true }).click();
      await click(zh ? '标记争议' : 'Flag disagreement');
      await expect(dialog.locator('.record-evidence')).toContainText(zh ? '审核意见存在争议' : 'Review disputed');
      await click(zh ? '撤回审核意见' : 'Withdraw review');
      await expect(dialog.locator('.record-evidence')).toContainText(zh ? '审核意见已撤回' : 'Review withdrawn');
      await dialog.locator('header button').click();
      await selectProject(imported.projectId);
      await expect(panel).toContainText(zh ? '无法确认来源的后续更改' : 'Later changes at the source are unknown');
      await panel.getByRole('searchbox').fill(key);
      await panel.getByRole('searchbox').press('Enter');
      await expect(dialog.locator('.record-evidence')).toContainText(key);
      await expect(dialog.locator('.record-evidence strong')).not.toContainText(key);
      await expect(dialog.locator('.record-evidence')).toContainText(
        zh ? '审核人姓名由本人填写' : 'Reviewer names are self-reported'
      );
      await expect(dialog.locator('.record-evidence')).not.toContainText(zh ? '审核意见已撤回' : 'Review withdrawn');
    });
  });
}
