'use strict';

// Observation only. Read the suite definitions, never run their cases. Project
// records below are fictional survey forms. The save dialog is an in-memory sink.
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
const { isDeepStrictEqual } = require('node:util');

const root = path.resolve(__dirname, '../..');
const read = name => fs.readFile(path.join(root, name), 'utf8');

async function loadScripts(names, window = {}) {
  const context = vm.createContext({ window });
  for (const name of names) {
    const source = await read('src/renderer/modules/' + name + '.js');
    vm.runInContext(source, context, { filename: name + '.js' });
  }
  return context;
}

async function inspectCoverage() {
  const files = await fs.readdir(path.join(root, 'tools_registry', 'cloning'));
  const tools = new Set(files.filter(name => name.endsWith('.yaml')).map(name => path.basename(name, '.yaml')));
  const coverage = await read('test/unit/benchmark-suite-coverage.test.js');
  const block = coverage.match(/const BUILTIN_TOOL_EXEMPTIONS = (\{[\s\S]*?\n\});/);
  if (!block || tools.size === 0) throw new Error('Check the registry or coverage fixture format.');
  const exemptions = vm.runInNewContext('(' + block[1] + ')');
  const suites = ['AutomaticSimpleSuite', 'AutomaticComplexSuite'];
  const scripts = ['BenchmarkEvaluatorBase', ...suites, 'ScenarioSuite'].map(name => 'benchmark-suites/' + name);
  const context = await loadScripts(scripts);
  const catalog = vm.runInContext('ScenarioWorkspace.catalog', context);
  const counts = {};
  for (const name of suites) {
    const cases = new context.window[name]().getTests();
    if (!cases.length) throw new Error('Empty suite ' + name);
    const matching = cases.filter(({ expectedResult = {} }) => {
      const sequence = expectedResult.tool_sequence;
      const names = [expectedResult.tool_name, ...(Array.isArray(sequence) ? sequence.flat() : [])];
      return names.some(tool => tools.has(tool));
    });
    counts[name] = { cases: cases.length, expectingCloningTool: matching.length };
  }
  return {
    registered: tools.size,
    exemptFromCoverage: [...tools].filter(name => Object.hasOwn(exemptions, name)).length,
    suites: counts,
    scenarioCatalog: { tools: catalog.length, cloningTools: catalog.filter(name => tools.has(name)).length },
  };
}

async function inspectReports() {
  const copies = [];
  const electronAPI = {
    saveFile(_filename, text) {
      copies.push(text);
      return { success: true };
    },
  };
  const context = await loadScripts(['ProjectExperimentHistory', 'ProjectExperiments'], {
    electronAPI,
    ReportEvidence: require('../../src/shared/report-evidence'),
  });
  const records = vm.runInContext('Object.create(ProjectExperiments.prototype)', context);

  async function capture(projectId, id, version) {
    const record = {
      id,
      version: 2,
      title: 'Quarterly index',
      category: 'Survey',
      savedAt: '2027-01-01T00:00:00.000Z',
      objective: 'Compare labels',
      results: 'Two entries',
      files: [],
      protocols: [{ id: 'form', name: 'Form', source: 'user', version }],
      review: { by: 'Local reviewer', decision: 'Approved', at: '2027-01-01T01:00:00.000Z', note: 'Checked' },
    };
    records.manager = { currentProject: { id: projectId, name: 'Archive', experimentRecords: [record] } };
    const target = { projectId, experimentId: id, experimentVersion: record.version };
    const before = copies.length;
    const receipt = await records.handleAction({ ...target, action: 'export_experiment_report' });
    const history = await records.handleAction({ ...target, action: 'experiment_history' }, (items, _, summarize) =>
      items.map(summarize)
    );
    if (
      copies.length !== before + 1 ||
      typeof copies[before] !== 'string' ||
      !copies[before] ||
      !receipt.exported ||
      receipt.experimentId !== id ||
      history.length !== 1 ||
      history[0]?.experimentId !== id
    ) {
      throw new Error('Unexpected export or history shape. Review the observation before drawing conclusions.');
    }
    // Ignore the export clock when comparing otherwise identical copies.
    return { text: copies[before].replace(/^Exported at · .*$/m, ''), history };
  }

  const a = await capture('P-A', 'R-A', '1');
  const otherProject = await capture('P-B', 'R-A', '1');
  const otherRecord = await capture('P-A', 'R-B', '1');
  const otherReference = await capture('P-A', 'R-A', '2');
  return {
    sameTextAfterChangingProjectId: a.text === otherProject.text,
    sameTextAfterChangingRecordId: a.text === otherRecord.text,
    sameTextAfterChangingReferenceVersion: a.text === otherReference.text,
    sameHistorySummaryAfterChangingReferenceVersion: isDeepStrictEqual(a.history, otherReference.history),
    hasApprovalWord: a.text.includes('Approved'),
    hasOriginalIdentityDisclaimer: a.text.includes('Reviewer names are self-reported.'),
  };
}

async function main() {
  const coverage = await inspectCoverage();
  const reports = await inspectReports();
  console.log(JSON.stringify({ node: process.version, coverage, reports }, null, 2));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
