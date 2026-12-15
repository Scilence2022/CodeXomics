'use strict';
/* eslint-disable no-new-func */

const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '../..');
const AUTOMATIC_COUNTS = Object.freeze({ automatic_simple: 153, automatic_complex: 34 });
const BENCHMARK_SCOPE = Object.freeze({ ...AUTOMATIC_COUNTS, manual_tests_included: 0 });
const RETIRED_AUTOMATIC_TESTS = Object.freeze([
  {
    suiteId: 'automatic_complex',
    id: 'protein_auto_complex_02',
    instruction:
      'Search UniProt by gene name for E. coli dapA and check for accession P0A6L2. Also search the PDB database for DapA structures. Then retrieve the representative sequence using that UniProt accession and perform an InterPro domain analysis using the Pfam application only.',
    expectedResult: {
      tool_sequence: [
        'search_uniprot_database',
        'get_uniprot_entry',
        'analyze_interpro_domains',
        'search_pdb_structures',
      ],
    },
  },
]);

function isRetiredAutomaticTest(suiteId, id) {
  return RETIRED_AUTOMATIC_TESTS.some(test => test.suiteId === suiteId && test.id === id);
}

function isCompatibleDatasetScope(scope) {
  if (scope?.manual_tests_included !== 0) return false;
  if (scope.automatic_simple === 144 && [28, 29].includes(scope.automatic_complex)) return true;
  return (
    scope.automatic_simple === AUTOMATIC_COUNTS.automatic_simple &&
    scope.automatic_complex === AUTOMATIC_COUNTS.automatic_complex
  );
}

function loadAutomaticTests(defaultDirectory = './test_data/') {
  const suiteRoot = path.join(REPO_ROOT, 'src', 'renderer', 'modules', 'benchmark-suites');
  const windowMock = {
    songBenchmarkDebug: { detectedTools: [] },
    benchmarkUI: { getDefaultDirectory: () => defaultDirectory },
    chatManager: { toolExecutionTracker: { getSessionExecutions: () => [] } },
  };
  const baseCode = fs.readFileSync(path.join(suiteRoot, 'BenchmarkEvaluatorBase.js'), 'utf8');
  const Base = new Function('window', `${baseCode}; return window.BenchmarkEvaluatorBase;`)(windowMock);
  const loadSuite = (filename, className, suiteId) => {
    const code = fs.readFileSync(path.join(suiteRoot, filename), 'utf8');
    const Suite = new Function('window', 'BenchmarkEvaluatorBase', `${code}; return window.${className};`)(
      windowMock,
      Base
    );
    return new Suite().getTests().map(test => ({ ...test, suiteId }));
  };
  const tests = [
    ...loadSuite('AutomaticSimpleSuite.js', 'AutomaticSimpleSuite', 'automatic_simple'),
    ...loadSuite('AutomaticComplexSuite.js', 'AutomaticComplexSuite', 'automatic_complex'),
  ];
  for (const [suiteId, expected] of Object.entries(AUTOMATIC_COUNTS)) {
    const count = tests.filter(test => test.suiteId === suiteId).length;
    if (count !== expected) throw new Error(`Expected ${expected} ${suiteId} tests, found ${count}`);
  }
  return tests;
}

module.exports = {
  AUTOMATIC_COUNTS,
  BENCHMARK_SCOPE,
  RETIRED_AUTOMATIC_TESTS,
  isCompatibleDatasetScope,
  isRetiredAutomaticTest,
  loadAutomaticTests,
};
