'use strict';

// Offline observations. Simulate the UI and IPC. Exercise the JSON repository in a temporary directory.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { ProjectRepository } = require('../../src/main/project-catalog');
const { JSDOM } = require('jsdom');
const { validateProjectInput, projectTool } = require('../../src/shared/project-tool');
const Registries = require('../../src/renderer/modules/ProjectRegistries');
const Experiments = require('../../src/renderer/modules/ProjectExperiments');
const ManagerTool = require('../../src/renderer/modules/ProjectManagerTool');
const XML = require('../../src/renderer/modules/ProjectXMLHandler');
const Review = require('../../src/renderer/modules/chat/services/ToolCallReview');
const Recovery = require('../../src/renderer/modules/chat/services/TurnRecovery');
const dom = new JSDOM('<button id="projectExperiments"></button>');
for (const key of ['window', 'document', 'DOMParser', 'XMLSerializer']) globalThis[key] = dom.window[key];

function fixture(data, save = async () => true) {
  const project = { id: 'A', name: 'Example', files: [], ...data };
  const manager = {
    currentProject: project,
    persistence: {},
    persistProjectEdit: save,
    selectedFiles: new Set(['old']),
    updateFileCardSelection() {},
    updateStatusBar() {},
    sortFiles: files => files,
    getFileAbsolutePath: file => file.path,
  };
  manager.registries = new Registries(manager);
  manager.experiments = new Experiments(manager);
  const tool = new ManagerTool(manager);
  const call = (action, fields = {}) => {
    const input = { action, projectId: project.id, ...fields };
    validateProjectInput(input);
    return tool.execute(input);
  };
  return { manager, project, call };
}

async function observe(directory) {
  const results = {};
  let start, finish;
  const started = new Promise(resolve => {
    start = resolve;
  });
  const saving = new Promise(resolve => {
    finish = resolve;
  });
  const switched = fixture({}, async (_, project) => {
    start(project.id);
    return saving;
  });
  const pending = switched.call('save_sample', { name: 'S' });
  const target = await started;
  switched.manager.currentProject = { id: 'B' };
  finish(true);
  const reply = await pending;
  results.switch = {
    target,
    success: reply.success,
    replyProject: reply.projectId,
    active: switched.manager.currentProject.id,
    rowsInTarget: switched.project.samples.length,
    rowsInActive: switched.manager.currentProject.samples?.length ?? 0,
  };

  const writes = [];
  const catalog = new ProjectRepository(directory);
  let expected = null;
  const commit = async project => {
    const saved = await catalog.patch({ changes: [{ id: project.id, project, expected }] }, fs.writeFile);
    expected = saved.revisions[project.id];
    return saved.success;
  };
  const deletion = fixture(
    {
      primers: [{ id: 'p1' }, { id: 'p2' }],
      primerPairs: [{ id: 'pair', forwardPrimerId: 'p1', reversePrimerId: 'p2' }],
    },
    async (_, p) => {
      writes.push({ ids: p.primers.map(i => i.id), pairs: p.primerPairs.map(i => i.id) });
      return writes.length === 2 ? false : commit(p);
    }
  );
  await commit(deletion.project);
  const remove = () => deletion.call('delete_primer', { primerId: 'p1' });
  const removed = await remove();
  const stored = (await new ProjectRepository(directory).read()).projects.A;
  results.splitSave = {
    writes,
    error: removed.error,
    remaining: deletion.project.primers.map(p => p.id),
    stillReferenced: deletion.project.primerPairs.map(p => p.forwardPrimerId),
    diskIds: stored.primers.map(p => p.id),
    diskReferences: stored.primerPairs.map(p => p.forwardPrimerId),
    retryError: (await remove()).error,
  };

  const relations = fixture({ strains: [{ id: 's', name: 'original' }] });
  await relations.call('save_sample', { name: 'row', strainId: 's' });
  const deleted = await relations.call('delete_strain', { strainId: 's' });
  const xml = new XML();
  const roundTrip = project => xml.xmlToProject(xml.projectToXML(project));
  const reloaded = roundTrip(relations.project);
  results.reference = {
    success: deleted.success,
    referenced: reloaded.samples[0].strainId,
    available: (reloaded.strains || []).map(s => s.id),
  };

  const record = { id: 'r', title: 'record', category: 'test', objective: '', results: '', files: [], protocols: [] };
  const unordered = fixture(
    roundTrip({ id: 'A', name: 'Example', experimentRecords: [2, 1].map(version => ({ ...record, version })) })
  );
  const listed = await unordered.call('list_experiments');
  const revision = await unordered.call('revise_experiment', {
    experimentId: 'r',
    experimentVersion: 1,
    title: 'changed',
  });
  results.version = {
    listed: listed.items[0].experimentVersion,
    success: revision.success,
    after: unordered.project.experimentRecords.map(r => r.version),
  };

  const files = fixture({
    files: [
      { id: 'new', name: 'match.txt', path: 'match.txt' },
      { id: 'old', name: 'old.txt', path: 'old.txt' },
    ],
  });
  const mode = (action, setting) => {
    const chat = {
      builtInToolsMap: new Set(['manage_project']),
      chatBoxSettingsManager: { getSetting: () => setting },
      isReadOnlyToolForInformationalRequest: (name, params) =>
        Review.isReadOnlyToolForInformationalRequest(chat, name, params),
    };
    return Review.getToolPermission(chat, { tool_name: 'manage_project', parameters: { action } });
  };
  results.actionCount = projectTool.parameters.properties.action.enum.length;
  results.policy = {};
  for (const action of [
    'list_files',
    'find_files',
    'list_experiments',
    'list_primers',
    'list_primer_pairs',
    'list_strains',
    'list_constructs',
    'list_samples',
    'save_sample',
  ]) {
    results.policy[action] = {
      risk: mode(action, 'risk'),
      readOnly: mode(action, 'read_only'),
      retryIfNoEffectInfo: Recovery.canAutomaticallyRetryToolFailures({}, [
        { tool: 'manage_project', parameters: { action } },
      ]),
    };
  }
  const before = [...files.manager.selectedFiles];
  await files.call('list_files', { query: 'match' });
  const afterList = [...files.manager.selectedFiles];
  await files.call('find_files', { query: 'match' });
  results.selection = { before, afterList, afterFind: [...files.manager.selectedFiles] };

  const edits = fixture({ files: [{ id: 'file' }] });
  const saved = await edits.call('save_sample', { name: 'row', fileIds: ['file'], notes: 'local memo' });
  const patch = { name: 'row', sampleId: saved.sample.id, fileIds: [] };
  try {
    await edits.call('save_sample', patch);
  } catch (err) {
    results.clearError = err.message;
  }
  results.listReturnsNotes = (await edits.call('list_samples')).items[0].notes === 'local memo';
  return results;
}
async function main() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'codexomics-review-'));
  try {
    return await observe(directory);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}
main()
  .then(result => console.log(JSON.stringify(result, null, 2)))
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => dom.window.close());
