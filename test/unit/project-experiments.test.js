import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import ProjectExperiments from '../../src/renderer/modules/ProjectExperiments.js';
import ProjectXMLHandler from '../../src/renderer/modules/ProjectXMLHandler.js';

let manager;
let project;
let ui;
const button = label => [...ui.dialog.querySelectorAll('button')].find(b => b.textContent === label);
const input = name => [...ui.dialog.querySelectorAll('label')].find(l => l.textContent === name).firstElementChild;

beforeEach(() => {
  const page = new DOMParser().parseFromString(fs.readFileSync('src/project-manager.html', 'utf8'), 'text/html');
  document.body.replaceChildren(page.getElementById('projectExperiments'));
  project = {
    id: 'p',
    name: 'Study',
    files: [{ id: 'f', name: 'Survey', path: '/private/file' }],
    protocolReferences: [{ id: 'ref', name: 'Survey form', version: '1', source: 'user', body: 'private-body' }],
  };
  manager = { currentProject: project, persistProjectEdit: vi.fn().mockResolvedValue(true), showNotification: vi.fn() };
  ui = new ProjectExperiments(manager);
  ui.dialog.showModal = () => {
    ui.dialog.open = true;
  };
  ui.dialog.close = () => {
    ui.dialog.open = false;
  };
  document.getElementById('projectExperiments').click();
  button('Add record').click();
  input('Record title').value = 'A & <Study>';
  input('Category').value = 'Survey';
});
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('snapshots only selected metadata, renders text safely and reopens a versioned report', async () => {
  ui.dialog.querySelectorAll('input[type=checkbox]').forEach(box => box.click());
  const upload = ui.dialog.querySelector('input[type=file]');
  const text = '<img src=x>\t12\nOther\t10';
  Object.defineProperty(upload, 'files', {
    value: [{ name: 'summary.tsv', size: 25, arrayBuffer: async () => new TextEncoder().encode(text).buffer }],
  });
  await upload.onchange();
  await button('Save version').onclick();
  expect(ui.dialog.querySelectorAll('td')).toHaveLength(4);
  expect(ui.dialog.querySelector('img')).toBeNull();
  expect(JSON.stringify(project.experimentRecords)).not.toMatch(/private/);
  input('Reviewer').value = 'Reviewer A';
  await button('Approved').onclick();
  project.protocolReferences[0].version = '2';
  project.files = [];
  button('New version').click();
  await button('Save version').onclick();
  const [first, second] = project.experimentRecords;
  expect(first.review.by).toBe('Reviewer A');
  expect(second.review).toBeUndefined();
  expect(second.version).toBe(2);
  expect(second.protocols[0].version).toBe('1');
  expect(ui.dialog.textContent).toContain('Unavailable');
  const xml = new ProjectXMLHandler();
  expect(xml.xmlToProject(xml.projectToXML(project)).experimentRecords).toEqual(project.experimentRecords);
  const select = ui.dialog.querySelector('select');
  select.selectedIndex = 0;
  select.onchange();
  expect(button('New version')).toBeUndefined();
  const saveFile = vi.fn().mockResolvedValue({ success: true });
  vi.stubGlobal('electronAPI', { saveFile });
  await button('Export report').onclick();
  expect(saveFile).toHaveBeenCalledWith('experiment-report.txt', expect.stringContaining('Reviewer A'));
  expect(saveFile.mock.calls[0][1]).toContain(text);
});

it('retains a draft on failed save and never writes into a different project', async () => {
  manager.persistProjectEdit.mockResolvedValue(false);
  await button('Save version').onclick();
  expect(project.experimentRecords).toBeUndefined();
  expect(input('Category').value).toBe('Survey');
  expect(ui.dialog.textContent).toContain('Could not save');
  manager.currentProject = {};
  await button('Save version').onclick();
  expect(manager.persistProjectEdit).toHaveBeenCalledTimes(1);
});

it('rejects oversized summaries before reading them', async () => {
  const upload = ui.dialog.querySelector('input[type=file]');
  const file = { name: 'large.tsv', size: 32001, arrayBuffer: vi.fn() };
  Object.defineProperty(upload, 'files', { value: [file] });
  await upload.onchange();
  expect(file.arrayBuffer).not.toHaveBeenCalled();
  expect(ui.dialog.querySelector('[role=alert]').textContent).toContain('32 KB');
});

it('filters project references and requires a reviewer for a decision', async () => {
  const search = ui.dialog.querySelector('fieldset input');
  search.value = '@missing';
  search.oninput();
  expect(ui.dialog.querySelector('fieldset label').hidden).toBe(true);
  search.value = '@Survey';
  search.oninput();
  expect(ui.dialog.querySelector('fieldset label').hidden).toBe(false);
  await button('Save version').onclick();
  button('Request changes').click();
  expect(project.experimentRecords[0].review).toBeUndefined();
  input('Reviewer').value = 'Reviewer B';
  input('Review notes').value = 'Clarify source';
  await button('Request changes').onclick();
  expect(project.experimentRecords[0].review).toMatchObject({ decision: 'Request changes', note: 'Clarify source' });
  ui.close();
  ui.open();
  expect(ui.dialog.textContent).toContain('Request changes');
});

it('rejects unknown references, stale edits and failed persistence without overwriting records', async () => {
  ui.close();
  const create = { action: 'create_experiment', projectId: 'p', title: 'Entry', category: 'Survey' };
  await expect(ui.handleAction({ ...create, fileIds: ['missing'] })).rejects.toThrow(/reference/);
  await expect(ui.handleAction({ ...create, protocolIds: ['missing'] })).rejects.toThrow(/reference/);
  expect(manager.persistProjectEdit).not.toHaveBeenCalled();
  const saved = await ui.handleAction({ ...create, protocolIds: ['ref'], fileIds: ['f'], results: 'private' });
  const version = { projectId: 'p', experimentId: saved.experimentId, experimentVersion: 1 };
  const revise = { ...version, action: 'revise_experiment', title: 'Revised' };
  manager.persistProjectEdit.mockResolvedValueOnce(false);
  await expect(ui.handleAction(revise)).rejects.toThrow(/save/);
  expect(project.experimentRecords).toHaveLength(1);
  await ui.handleAction(revise);
  await expect(ui.handleAction(revise)).rejects.toThrow(/Version changed/);
  await expect(ui.handleAction({ ...version, action: 'submit_experiment_review' })).rejects.toThrow(/Version changed/);
  const history = await ui.handleAction(
    { projectId: 'p', action: 'experiment_history', experimentId: saved.experimentId },
    values => values
  );
  expect(JSON.stringify(saved)).not.toContain('private');
  expect(history).toHaveLength(2);
  expect(project.experimentRecords[1].results).toBe('private');
  expect(project.experimentRecords[1].protocols[0]).not.toHaveProperty('body');
});

it('does not claim success when the user cancels report export', async () => {
  ui.close();
  const saved = await ui.handleAction({
    action: 'create_experiment',
    projectId: 'p',
    title: 'Entry',
    category: 'Survey',
  });
  vi.stubGlobal('electronAPI', { saveFile: vi.fn().mockResolvedValue({ canceled: true }) });
  await expect(
    ui.handleAction({
      action: 'export_experiment_report',
      projectId: 'p',
      experimentId: saved.experimentId,
      experimentVersion: 1,
    })
  ).rejects.toThrow(/cancelled/);
});
