'use strict';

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
    await app.evaluate(({ Menu, BrowserWindow }) => {
      const group = Menu.getApplicationMenu().items.find(item => item.label === 'Project');
      const item = group.submenu.items.find(entry => entry.label === 'Project Manager');
      item.click(item, BrowserWindow.getFocusedWindow(), {});
    });
    let manager;
    await expect
      .poll(() => {
        manager = app.windows().find(p => p.url().endsWith('/project-manager.html'));
        return Boolean(manager);
      })
      .toBe(true);
    await manager.locator('[data-project-id="alpha"] .tree-label').click();
    await manager.locator('#projectChatsBtn').click();
    await expect(chat.locator('#workspaceProjectFilter')).toHaveValue('alpha');
    await expect(chat.locator('#workspaceProjectSummary')).toContainText('1 of 1');
    await chat.locator('#newSessionFromDrawerBtn').evaluate(button => button.click());
    await expect(chat.locator('#workspaceChatProjects')).toContainText('Sample');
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
    await getApp().close();
    await fs.unlink(fixture);
    chat = await launch(false);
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
    await expect(chat.locator('.headless-genome.in-scope')).toHaveCount(1);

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
