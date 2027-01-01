import { afterEach, describe, expect, it, vi } from 'vitest';
import Evidence from '../../src/shared/report-evidence';
import Experiments from '../../src/renderer/modules/ProjectExperiments';
import XML from '../../src/renderer/modules/ProjectXMLHandler';
import Transcript from '../../src/renderer/modules/chat/services/ConversationTranscriptService';
import ExportService from '../../src/renderer/modules/chat/services/CloningService';
import Report from '../../src/renderer/modules/cloning/CloningProtocolGenerator';
import zh from '../../src/locales/zh-CN/ui.json';

const privateText = 'private-marker';
function fixture() {
  const current = {
    id: 'private-record',
    title: privateText,
    category: 'Survey',
    results: privateText,
    objective: privateText,
    savedAt: '2027-01-01T10:00:00Z',
    version: 2,
    files: [],
    protocols: [{ id: 'form', source: 'user', version: '1', name: 'Form', body: privateText }],
    review: { decision: 'Approved', at: '2027-01-01T12:00:00Z', by: privateText, note: privateText },
  };
  const previous = { ...current, version: 1, title: 'Earlier' };
  const project = {
    id: 'private-project',
    name: privateText,
    files: [],
    experimentRecords: [current, previous],
    protocolReferences: [{ id: 'form', name: 'Form', version: '2', source: 'user' }],
  };
  const manager = { currentProject: project, persistProjectEdit: vi.fn().mockResolvedValue(true) };
  const ui = new Experiments(manager);
  ui.dialog.showModal = () => {
    ui.dialog.open = true;
  };
  const saveFile = vi.fn().mockResolvedValue({ success: true });
  vi.stubGlobal('electronAPI', { saveFile });
  const button = name => [...ui.dialog.querySelectorAll('button')].find(b => b.textContent === name);
  const action = action =>
    ui.handleAction(
      { action, projectId: project.id, experimentId: current.id, experimentVersion: 2 },
      (rows, _, summary) => rows.map(summary)
    );
  return { ui, current, previous, project, manager, saveFile, button, action };
}
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe.each(['en', 'zh-CN'])('Record evidence in %s', language => {
  const copy = key => (language === 'en' ? key : zh.messages[key]);
  it('locates an exact version across renames and distinguishes both identity dimensions', async () => {
    const { ui, project, previous, current, saveFile } = fixture();
    vi.stubGlobal('i18nManager', { copy });
    const key = await Evidence.reference(project.id, previous);
    expect(Evidence.validReference(key)).toBe(true);
    expect(await Evidence.reference('another', previous)).not.toBe(key);
    expect(await Evidence.reference(project.id, { ...previous, id: 'another' })).not.toBe(key);
    expect(await Evidence.reference(project.id, current)).not.toBe(key);
    project.name = 'Renamed';
    expect(await ui.findReport(project, key)).toBe(previous);
    expect(await ui.findReport(project, 'R-' + '0'.repeat(24))).toBeNull();
    await ui.exportReport(project, previous);
    const text = saveFile.mock.calls[0][1];
    expect(text).toContain(key);
    for (const message of [
      'Historical version',
      'Review applies only to this record version. Reviewer names are self-reported.',
      'Different source or version',
      'Exported snapshot. Check for later revisions or withdrawals in the project.',
    ]) {
      expect(text).toContain(copy(message));
    }
    expect(text).not.toMatch(/private-record|private-project/);
    current.sourceReportRef = key;
    expect(await ui.findReport(project, key)).toBe(previous);
    project.metadata = { handoffAnalysis: { scope: 'excluded' } };
    expect(await ui.findReport(project, key)).toBeNull();
  });

  it('limits a shareable summary to status and references, including on a stale import', async () => {
    const { ui, project, current, saveFile } = fixture();
    vi.stubGlobal('i18nManager', { copy });
    project.metadata = { handoffAnalysis: { scope: 'unreadable', bundleCount: 0 } };
    await ui.exportReport(project, current, { metadataOnly: true });
    const [name, text] = saveFile.mock.calls[0];
    expect(name).toBe('review-summary.txt');
    expect(text).not.toMatch(/private|Survey|Form/);
    expect(text).toContain(copy('Partial handoff. Analysis history was unreadable at export.'));
    expect(text).toContain(copy('Source report reference unavailable.'));
    expect(text).toContain(copy('Unconfirmed protocol references') + ' · 1');
    const xml = new XML();
    const restored = xml.xmlToProject(xml.projectToXML(project));
    expect(restored.metadata.handoffAnalysis).toEqual(project.metadata.handoffAnalysis);
    for (const scope of ['included', 'empty', 'excluded', 'unreadable', 'unknown']) {
      project.metadata.handoffAnalysis.scope = scope;
      expect(copy(Evidence.handoff(project.metadata))).toBeTruthy();
    }
  });
});

it('keeps historical links separate from current project references and private review data', async () => {
  const { action, current, project } = fixture();
  current.title = 'Current';
  current.protocols = [{ ...current.protocols[0], version: '2' }];
  const history = await action('experiment_history');
  expect(history[0]).toMatchObject({
    historical: true,
    reviewScope: 'record_version_only',
    reviewerIdentity: 'self_reported',
    protocolReferences: [{ id: 'form', source: 'user', version: '1', availability: 'mismatch' }],
  });
  expect(history[1].protocolReferences[0]).toMatchObject({ version: '2', availability: 'linked' });
  expect(JSON.stringify(history)).not.toContain(privateText);
  expect(Evidence.protocol({ id: 'form' }, project.protocolReferences).availability).toBe('unknown');
  expect(Evidence.protocol(current.protocols[0], []).availability).toBe('missing');
  expect(Evidence.decision({ review: { decision: 'Approved' } })).toBe('Review unconfirmed');
});

it('retains the original opinion on dispute and withdrawal, never signing a new revision', async () => {
  const { ui, project, current, action, button, manager } = fixture();
  ui.open(current);
  vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  await button('Flag disagreement').onclick();
  expect(manager.persistProjectEdit).not.toHaveBeenCalled();
  await button('Flag disagreement').onclick();
  expect((await action('experiment_history'))[1].status).toBe('Review disputed');
  manager.persistProjectEdit.mockResolvedValueOnce(false);
  await button('Withdraw review').onclick();
  expect(project.experimentRecords[0].reviewWithdrawal).toBeUndefined();
  await button('Withdraw review').onclick();
  expect((await action('experiment_history'))[1].status).toBe('Review withdrawn');
  expect(project.experimentRecords[0].review).toEqual(current.review);
  expect(button('Approved')).toBeUndefined();
  button('New version').click();
  await button('Save version').onclick();
  expect(project.experimentRecords.at(-1).version).toBe(3);
  expect(ui.decision(project.experimentRecords.at(-1))).toBe('Unreviewed');
  const xml = new XML();
  expect(ui.decision(xml.xmlToProject(xml.projectToXML(project)).experimentRecords[0])).toBe('Review withdrawn');
});

it('withdraws only the selected historical review and rejects stale or edited record copies', async () => {
  const { ui, previous, project, current, button, action, manager } = fixture();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const original = project.experimentRecords;
  await expect(
    ui.persist(project, original, { ...previous, title: 'Changed' }, true, 'reviewWithdrawal')
  ).rejects.toThrow(/refresh/);
  ui.open(previous);
  expect(button('Approved')).toBeUndefined();
  expect(button('New version')).toBeUndefined();
  project.experimentRecords = [...original];
  await button('Withdraw review').onclick();
  expect(manager.persistProjectEdit).not.toHaveBeenCalled();
  ui.open(previous);
  await button('Withdraw review').onclick();
  expect(project.experimentRecords[0]).toBe(current);
  expect(project.experimentRecords[1]).toMatchObject(previous);
  expect((await action('experiment_history')).map(row => row.status)).toEqual(['Review withdrawn', 'Approved']);
  project.metadata = { handoffAnalysis: { scope: 'empty' } };
  expect((await action('experiment_history'))[1]).toMatchObject({ importedSnapshot: true, sourceUpdates: 'unknown' });
});

it('finds older records in compact mode and ignores late results after switching projects', async () => {
  const { ui, manager, project, previous, button, saveFile } = fixture();
  ui.open();
  const search = ui.dialog.querySelector('input[type=search]');
  search.value = (await Evidence.reference(project.id, previous)).toLowerCase();
  search.oninput();
  await button('Find report').onclick();
  expect(ui.dialog.querySelector('h2').textContent).toBe(previous.title);
  saveFile.mockImplementationOnce(async () => {
    manager.currentProject = {};
    return { success: true };
  });
  await expect(ui.exportReport(project, previous)).rejects.toThrow(/refresh/);
});

it('refuses stale lookups and never treats a canceled picker as a save', async () => {
  const { ui, manager, current, action, saveFile } = fixture();
  saveFile.mockResolvedValueOnce({ success: true, canceled: true });
  await expect(action('export_experiment_report')).rejects.toThrow(/cancelled/);
  const pending = ui.exportReport(manager.currentProject, current);
  manager.currentProject = {};
  await expect(pending).rejects.toThrow(/refresh/);
  expect(saveFile).toHaveBeenCalledTimes(1);
});

it.each([
  [null, 'unverified'],
  [{}, 'unknown'],
  [{ status: 'not_run' }, 'not_run'],
  [{ status: 'pass', passed: true, checks: [{ status: 'warn' }] }, 'warn'],
  [{ status: 'warn', passed: true, failCount: 1 }, 'fail'],
  [{ status: 'pass', passed: false }, 'unknown'],
  [{ status: 'pass', checks: [] }, 'unknown'],
  [{ status: 'pass', passCount: 1, diagnostics: [{ severity: 'error' }] }, 'fail'],
  [{ status: 'pass', checks: [{ status: 'pass' }] }, 'pass'],
])('presents recorded software state %j without claiming review or observation', (input, status) => {
  expect(Evidence.software(input)).toMatchObject({
    status,
    scope: 'software_only',
    observedOutcome: 'unknown',
    independentReview: 'not_recorded',
  });
});

it('does not imply a project save or successful viewer from a generated document', async () => {
  const service = new ExportService({}, null);
  service._store = { get: () => ({ constructId: 'R17', name: 'Archive', metadata: {} }) };
  const reportEvidence = Evidence.software({ status: 'warn', passed: true });
  service._getModules = () => ({
    CloningProtocolGenerator: { generate: () => ({ markdown: 'Survey', reportEvidence, verificationStatus: 'warn' }) },
  });
  service._resolveProtocols = async () => null;
  vi.stubGlobal('electronAPI', {
    createTempFile: async () => ({ success: true, filePath: '/tmp/review.md' }),
    openMarkdownViewer: async () => ({ success: false }),
  });
  const result = await service.exportCloningProtocol({ constructId: 'R17', format: 'markdown' });
  expect(result).toMatchObject({
    success: true,
    reportEvidence,
    delivery: { report: 'temporary', viewer: 'not_opened' },
  });
  const inline = await service.exportCloningProtocol({ constructId: 'R17', openInTab: false, saveToFile: false });
  expect(inline.delivery).toMatchObject({ report: 'not_requested', viewer: 'not_requested' });
});

it.each(['report', 'csv', 'viewer'])('stops at a cancelled %s and reports any prior saves', async step => {
  const service = new ExportService({}, null);
  const metadata = { sourceFiles: { vectorFilePath: '/example/genomes/survey.txt' } };
  service._store = { get: () => ({ constructId: 'R17', name: 'Archive', metadata }) };
  service._getModules = () => ({
    CloningProtocolGenerator: { generate: () => ({ success: true, markdown: 'Survey', csvOligoSheet: 'A,B' }) },
  });
  service._resolveProtocols = async () => null;
  const writeFile = vi.fn(async path => ({
    success: true,
    filePath: path,
    cancelled: step === (path.endsWith('.md') ? 'report' : 'csv'),
  }));
  const createTempFile = vi.fn();
  const openMarkdownViewer = vi.fn(async () => ({ success: true, canceled: true, documentId: 'late' }));
  vi.stubGlobal('electronAPI', { writeFile, createTempFile, openMarkdownViewer });
  const result = await service.exportCloningProtocol({ constructId: 'R17' });
  expect(result).toMatchObject({
    success: false,
    cancelled: true,
    openedInTab: false,
    delivery: {
      report: step === 'report' ? 'cancelled' : 'saved',
      csv: step === 'viewer' ? 'saved' : 'cancelled',
      viewer: 'cancelled',
    },
  });
  expect(result.documentId).toBeUndefined();
  expect(writeFile).toHaveBeenCalledTimes(step === 'report' ? 1 : 2);
  expect(createTempFile).not.toHaveBeenCalled();
  expect(openMarkdownViewer).toHaveBeenCalledTimes(step === 'viewer' ? 1 : 0);
});

it('retains warning and partial delivery on the bounded receipt, without paths, names or arbitrary strings', () => {
  const tool = 'export_cloning_protocol';
  const transcript = new Transcript({}, { builtInToolsMap: new Map([[tool, true]]) });
  const result = {
    tool,
    success: true,
    result: {
      result: {
        reportEvidence: { status: 'warn', detail: privateText },
        delivery: { report: 'temporary', viewer: privateText },
        reportFilePath: privateText,
      },
    },
  };
  const receipt = transcript.compactToolReceipt(result);
  expect(receipt).toMatchObject({
    reportEvidence: { status: 'warn', hasWarnings: true, scope: 'software_only' },
    delivery: { report: 'temporary', viewer: 'unknown' },
  });
  expect(JSON.stringify(receipt)).not.toContain(privateText);
});

it('labels standalone simulated graphics with their reference and escapes text', () => {
  const svg = Report.renderDiagnosticGelSvg({
    reportReference: 'R17<text>',
    lanes: [{ label: 'A', fragments: [100] }],
  });
  expect(svg).toContain('SIMULATION · R17&lt;text&gt;');
  expect(svg).toContain('aria-label="Simulation');
  expect(svg).not.toContain('R17<text>');
});
