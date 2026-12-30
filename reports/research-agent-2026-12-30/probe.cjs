'use strict';

// Reproduce the report's observations using only synthetic administrative metadata.
// No provider, external service, lab material, live app profile or live gateway.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const ChatManager = require('../../src/renderer/modules/ChatManager');
const LLMConfigManager = require('../../src/renderer/modules/LLMConfigManager');
const ProjectExperiments = require('../../src/renderer/modules/ProjectExperiments');
const ProjectManagerTool = require('../../src/renderer/modules/ProjectManagerTool');
const ProjectXMLHandler = require('../../src/renderer/modules/ProjectXMLHandler');
const { ProjectRepository, revisions: contentRevisions } = require('../../src/main/project-catalog');
const { ensureDefaultSqliteStorage } = require('../../src/main/project-catalog-migration');
const { projectHistory } = require('../../src/main/workspace-projects');
const { AnalysisRunStore } = require('../../src/main/analysis-run-store');
const { BackupRecovery } = require('../../src/main/backup-recovery');
const {
  createProjectHandoffBundle,
  importProjectHandoffBundle,
  verifyProjectHandoffBundle,
} = require('../../src/main/project-handoff-bundle');

async function providerChecks() {
  // Observe routing only, substituting the entire transport. No network or saved configuration.
  const manager = Object.create(LLMConfigManager.prototype);
  manager.providers = {
    local: { enabled: true, model: 'local-fixture' },
    openai: { enabled: true, model: 'alternate-fixture' },
  };
  const history = [{ role: 'user', content: 'SURVEY-MARKER' }];
  async function route(failure, options = {}) {
    const attempts = [];
    manager.sendMessageWithProvider = async (key, messages) => {
      attempts.push({ key, hasMarker: messages[0]?.content === 'SURVEY-MARKER' });
      if (key === 'local' && failure) throw failure;
      return 'fixture';
    };
    try {
      await manager.sendMessageWithHistory(history, null, null, { providerOverride: 'local', ...options });
      return { attempts, returned: true };
    } catch (error) {
      if (error !== failure) throw error;
      return { attempts, returned: false };
    }
  }
  const log = console.log;
  try {
    // Keep stdout machine-readable when the provider manager announces fallback.
    console.log = console.warn;
    return {
      normal: await route(),
      unavailable: await route(new Error('HTTP 503')),
      fallbackDisabled: await route(new Error('HTTP 503'), { disableFallback: true }),
      cancelled: await route(Object.assign(new Error('cancelled'), { name: 'AbortError' })),
    };
  } finally {
    console.log = log;
  }
}

function completionChecks() {
  // Feed hypothetical receipts to the postcondition checker. Never execute a request.
  const chat = Object.create(ChatManager.prototype);
  const examples = [
    ['open_experiment', '在项目 P 中打开实验记录 R1 的第 2 版', 'Open the experiment record R1 version 2 in project P'],
    [
      'submit_experiment_review',
      '在项目 P 中提交实验记录 R1 的第 2 版进行审核',
      'Submit the experiment record R1 version 2 for review in project P',
    ],
    [
      'export_experiment_report',
      '在项目 P 中导出实验记录 R1 的第 2 版报告',
      'Export the experiment record R1 version 2 from project P',
    ],
    [
      'experiment_history',
      '在项目 P 中查看实验记录 R1 的历史版本',
      'Show the history of experiment record R1 in project P',
    ],
  ];
  const assess = (prompt, parameters, status = 'success') => {
    const state = chat.createToolExecutionState(prompt);
    chat.recordToolExecutionState(state, { tool_name: 'manage_project', parameters }, status, { round: 1 });
    return chat.hasSuccessfulExecutionForRequest(state);
  };
  const cases = examples.flatMap(([action, ...prompts]) =>
    prompts.map(prompt => {
      const expected = { action, projectId: 'P', experimentId: 'R1' };
      if (action !== 'experiment_history') expected.experimentVersion = 2;
      const matched = chat.getSequentialActionRequirements(prompt).requirements.map(r => r.capability);
      assert.deepEqual(matched, [action]);
      return {
        prompt,
        action,
        satisfied: {
          correct: assess(prompt, expected),
          failed: assess(prompt, expected, 'failed'),
          otherAction: assess(prompt, { action: 'list_projects' }),
          otherProject: assess(prompt, { ...expected, projectId: 'Q' }),
          otherRecord: assess(prompt, { ...expected, experimentId: 'R2' }),
          ...(expected.experimentVersion
            ? { otherVersion: assess(prompt, { ...expected, experimentVersion: 1 }) }
            : {}),
        },
      };
    })
  );
  const paired = [
    ['export_experiment_report', '在项目 P 中导出实验记录 R1 的第 2 版报告，然后导出实验记录 R2 的第 2 版报告'],
    [
      'open_experiment',
      'Open the experiment record R1 version 2 in project P, then open the experiment record R2 version 2 in project P',
    ],
  ].map(([action, prompt]) => {
    const { actionableClauseCount, requirements } = chat.getSequentialActionRequirements(prompt);
    return {
      prompt,
      actionableClauseCount,
      requiredOccurrences: requirements.reduce((n, r) => n + r.count, 0),
      satisfiedByFirstOnly: assess(prompt, { action, projectId: 'P', experimentId: 'R1', experimentVersion: 2 }),
    };
  });
  return { cases, paired };
}

async function recordChecks() {
  const dom = new JSDOM('<body></body>');
  const globals = ['window', 'document', 'DOMParser', 'XMLSerializer'];
  for (const key of globals) globalThis[key] = dom.window[key];
  try {
    const ref = { id: 'form', name: 'Survey form', source: 'user', version: '1' };
    const file = { id: 'F', name: 'Survey notes', path: 'survey.txt', size: 10 };
    const record = {
      id: 'R1',
      version: 1,
      title: 'Survey',
      category: 'Administration',
      savedAt: '2026-11-01T00:00:00.000Z',
      objective: 'Check metadata',
      results: 'RESULT-MARKER',
      files: [{ id: file.id, name: file.name }],
      protocols: [ref],
      review: { decision: 'Approved', by: 'REVIEWER-MARKER', note: 'NOTE-MARKER', at: '2026-11-02T00:00:00.000Z' },
    };
    const project = {
      id: 'P',
      name: 'Survey project',
      files: [file],
      protocolReferences: [{ ...ref, version: '2' }],
      experimentRecords: [record],
    };
    const manager = { currentProject: project, persistence: {}, persistProjectEdit: async () => true };
    const ui = new ProjectExperiments(manager);
    manager.experiments = ui;
    const tool = new ProjectManagerTool(manager);
    const common = { projectId: project.id, experimentId: record.id };
    const revised = await tool.execute({
      ...common,
      action: 'revise_experiment',
      experimentVersion: 1,
      protocolIds: ['form'],
      fileIds: ['F'],
    });
    assert.equal(revised.success, true, revised.error);
    const stale = await tool.execute({ ...common, action: 'revise_experiment', experimentVersion: 1, title: 'Stale' });
    const history = await tool.execute({ ...common, action: 'experiment_history' });
    assert.equal(history.items.length, 2);
    const xml = new ProjectXMLHandler();
    const reopened = xml.xmlToProject(xml.projectToXML(project));
    assert.deepEqual(reopened.experimentRecords, project.experimentRecords);
    const textFor = async item => {
      let captured;
      window.electronAPI = {
        saveFile: async (_name, body) => {
          captured = body;
          return { success: true };
        },
      };
      await ui.exportReport(project, item);
      return captured;
    };
    const originalText = await textFor(record);
    const otherText = await textFor({ ...record, id: 'R2' });
    // Replay a real historical export receipt with a deliberately mismatched user request.
    // The save dialog remains a stub. No model output or actual user data is involved.
    const parameters = { ...common, action: 'export_experiment_report', experimentVersion: 1 };
    const receipt = await tool.execute(parameters);
    assert.equal(receipt.exported, true);
    const chat = Object.create(ChatManager.prototype);
    const state = chat.createToolExecutionState('在项目 P 中导出实验记录 R1 的第 2 版报告');
    chat.recordToolExecutionState(state, { tool_name: 'manage_project', parameters }, 'success', {
      round: 1,
      resultSummary: receipt,
    });
    const decision = chat.getModelTurnRecoveryDecision(
      { text: '已导出报告。', toolCalls: [], invalidToolCalls: [], isEmpty: false, stopReason: 'stop' },
      state,
      2,
      10
    );
    const checks = {
      historicalExport: {
        requestedVersion: 2,
        returnedVersion: receipt.experimentVersion,
        satisfied: chat.hasSuccessfulExecutionForRequest(state),
        outstanding: chat.getOutstandingRequestSteps(state).length,
        responseDecision: decision.action,
      },
      xmlRecordRoundTrip: true,
      staleRevisionRefused: !stale.success,
      storedReferenceVersions: project.experimentRecords.map(item => item.protocols[0].version),
      historyReferenceIds: history.items.map(item => item.protocolIds),
      historyFields: Object.keys(history.items[0]).sort(),
      historyDecisions: history.items.map(item => item.status),
      historyIncludesPrivateMarker: JSON.stringify(history).includes('-MARKER'),
      fileSnapshotFields: project.experimentRecords[1].files.map(item => Object.keys(item).sort()),
      changingOnlyRecordIdChangesReport: otherText !== originalText,
      reportIncludesPrivateMarker: originalText.includes('-MARKER'),
    };
    return { project, checks };
  } finally {
    dom.window.close();
    for (const key of globals) delete globalThis[key];
  }
}

async function storageChecks(root, backend, project) {
  async function profile(name) {
    const dir = path.join(root, backend + '-' + name);
    await fs.mkdir(dir);
    if (backend === 'sqlite') assert.equal((await ensureDefaultSqliteStorage(dir)).backend, backend);
    return dir;
  }
  const source = await profile('source');
  const target = await profile('target');
  const repo = new ProjectRepository(source);
  await repo.patch({ changes: [{ id: project.id, project, expected: null }] }, fs.writeFile, fs.writeFile);
  const archive = path.join(source, 'workspace-analysis-runs.json');
  const store = new AnalysisRunStore({ storageFilePath: archive });
  const options = { includeChats: false, includeMemories: false, includeAnalyses: true };
  const bundle = (extra = {}) => createProjectHandoffBundle(source, project.id, null, { ...options, ...extra });
  const empty = await bundle();
  const sample = await store.saveRun({ projectIds: [project.id], summary: { label: 'HISTORY-MARKER' } });
  const full = await bundle();
  assert.equal(full.manifest.analysisCount, 1);
  const imported = await importProjectHandoffBundle(target, full);
  const copies = (await new ProjectRepository(target).read()).projects;
  const observe = receipt => {
    const copy = copies[receipt.projectId];
    return {
      newProjectId: receipt.projectId !== project.id,
      countInImportedBundle: receipt.analysisSummariesIncluded,
      runIdInCatalogCopy: JSON.stringify(copy).includes(sample.runId),
      recordVersions: copy.experimentRecords?.length,
      firstReview: copy.experimentRecords?.[0]?.review?.decision,
      fileReferences: copy.files?.length,
    };
  };
  const backups = new BackupRecovery(source);
  await backups.selectDirectory(await profile('backups'));
  const { value, preview } = await backups.read((await backups.run()).path);
  const content = JSON.stringify(value.bundles[0].payload.project);
  const backup = {
    context: preview.context,
    sourceBytesIncluded: preview.sourceBytesIncluded,
    recordVersions: value.bundles[0].payload.project.experimentRecords.length,
    result: content.includes('RESULT-MARKER'),
    reviewer: content.includes('REVIEWER-MARKER'),
    note: content.includes('NOTE-MARKER'),
    previewFields: Object.keys(preview.projects[0]).sort(),
  };
  async function restoreIntoEmptyProfile(envelope) {
    const destination = await profile(envelope.context ? 'with-context' : 'metadata');
    let outcome = 'returned';
    try {
      await new BackupRecovery(destination).restore(envelope);
    } catch (error) {
      if (!error.message.includes('Project changed elsewhere')) throw error;
      outcome = 'Project changed elsewhere';
    }
    const workspace = new ProjectRepository(destination);
    const { catalog, revisions, backend: observedBackend } = await workspace.load(fs.writeFile, fs.readFile);
    assert.equal(observedBackend, backend);
    const entries = Object.values(catalog.projects);
    assert.equal(entries.length, 1);
    const [copy] = entries;
    return {
      outcome,
      newProjectId: copy.id !== project.id,
      status: copy.metadata.recoveryStatus,
      contentRevisionMatchesCatalog: revisions[copy.id] === contentRevisions(catalog.projects)[copy.id],
      recordVersions: copy.experimentRecords.length,
      liveFiles: copy.files.length,
      historicalFiles: copy.metadata.recoveryFileReferences.length,
      runIdInHistory: copy.metadata.recoveryAnalysisSummaries.some(item => item.runId === sample.runId),
    };
  }
  await backups.configure({ scope: 'all', context: true, automatic: false, intervalDays: 1, retention: 1 });
  const withContext = await backups.read((await backups.run()).path);
  assert.equal(withContext.preview.projects[0].analysisSummaries, 1);
  const metadataRestore = await restoreIntoEmptyProfile(value);
  const contextRestore = await restoreIntoEmptyProfile(withContext.value);
  assert.deepEqual((await repo.read()).projects[project.id], project);
  const history = async () =>
    (await projectHistory(source, project.id, { runStore: store, includeEvidence: true })).evidence;
  const before = await history();
  for (let i = 0; i < store.maxRuns; i++) await store.saveRun({ projectIds: ['Q'] });
  const after = await history();
  const retained = await bundle();
  const originalRetrievable = Boolean(await store.getRun(sample.runId));
  // Exercise the ordinary handoff and strict backup builder against the same unreadable JSON.
  await fs.writeFile(archive, '{', 'utf8');
  await assert.rejects(() => store.listRuns(), SyntaxError);
  const inspect = async operation => {
    try {
      const data = await operation();
      return {
        returned: true,
        count: data.manifest.analysisCount,
        verified: verifyProjectHandoffBundle(data),
        samePayloadAsEmpty: JSON.stringify(data.payload) === JSON.stringify(empty.payload),
      };
    } catch (error) {
      return { returned: false, error: error.name };
    }
  };
  return {
    ordinaryImport: observe(imported),
    metadataRestore,
    contextRestore,
    backup,
    retention: {
      otherProjectWrites: store.maxRuns,
      before: before.runCount,
      after: after.runCount,
      omitted: after.omittedRunCount,
      originalRetrievable,
      handoffCount: retained.manifest.analysisCount,
    },
    readFailure: {
      ordinary: await inspect(() => bundle()),
      strict: await inspect(() => bundle({ strictBackup: true })),
    },
  };
}

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-record-review-'));
  try {
    const completion = completionChecks();
    const providerRouting = await providerChecks();
    const { project, checks } = await recordChecks();
    const storage = {};
    for (const backend of ['json', 'sqlite']) storage[backend] = await storageChecks(root, backend, project);
    console.log(JSON.stringify({ completion, providerRouting, records: checks, storage }, null, 2));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
