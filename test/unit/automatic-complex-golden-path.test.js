/**
 * Golden-path guard for the Automatic Complex benchmark suite.
 *
 * Every test in this suite is scored by an evaluator, so a wrong expectation silently
 * caps the achievable success rate: the model does exactly what the instruction asks and
 * is still marked as failed. These tests pin both directions:
 *
 *   1. An ideal run (the tool calls the instruction asks for, with schema defaults omitted
 *      the way models actually omit them) must be scored as a success.
 *   2. Wrong or incomplete runs must still be scored as failures.
 *   3. Expectations must stay consistent with the tool registry: real tool names, real
 *      parameter names, and any value that merely restates a schema default wrapped in
 *      schemaDefault() so omitting it is not punished.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const StrictAutomaticEvaluator = require('../../src/renderer/modules/benchmark-suites/StrictAutomaticEvaluator');
const DynamicToolsSnapshotAdapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
const { buildBenchmarkToolResult, createBenchmarkFixtureState } = require('../../scripts/lib/benchmark-tool-results');

const ROOT = process.cwd();
const SUITE_DIR = path.join(ROOT, 'src/renderer/modules/benchmark-suites');
const MANIFEST_PATH = path.join(ROOT, 'tools_registry/generated/tool-registry-manifest.json');
const BUILTIN_PATH = path.join(ROOT, 'tools_registry/builtin_tools_integration.js');

const DIR = './test_data/';
const PRIMER = 'ACGTACGTTGCAACGTACGT';
const BLAST_QUERY =
  'TTAGTTGGCGTCATCAAAGCTGAAGACATCTTCGCAGGCTTGCTGCAATGCGCTGTCACTTTGGATATTGCAGTTGCGCGTCCAGCCGGTGACGCCGTTGCGTTATCCCAACCCGGTGTCATGACGACGCTTAGCCCATTAGACTTTCTTGCCCGGTCAGCGACACC';

/**
 * The tool calls a competent model makes for each test. Parameters whose value is the
 * tool's schema default are deliberately omitted here — that is what models do, and the
 * resulting behaviour is identical to sending them.
 */
const GOLDEN_RUNS = {
  workspace_auto_complex_01: [
    ['create_genome_tab', { filePath: DIR + 'benchmark-circle.gbk' }],
    ['list_genome_tabs', {}],
  ],
  workspace_auto_complex_03: [
    ['create_genome_tab', { filePath: DIR + 'benchmark-circle.gbk' }],
    ['reorder_genome_tabs', { windowId: 'temporary-2', position: 1 }],
    ['list_genome_tabs', {}],
  ],
  workspace_auto_complex_02: [
    ['create_genome_tab', { filePath: DIR + 'benchmark-circle.gbk' }],
    ['reorder_genome_tabs', { windowId: 'temporary-2', position: 1 }],
  ],
  workspace_auto_complex_04: [
    ['open_new_view', { title: 'Plasmid map view' }],
    ['set_display_mode', { mode: 'plasmid' }],
    ['switch_to_view', { view_index: 0 }],
    ['get_current_state', {}],
  ],
  file_auto_01: [
    ['load_genome_file', { filePath: DIR + 'ECOLI.gbk' }],
    ['load_reads_file', { filePath: DIR + '1655_C10.sorted.bam' }],
    ['load_variant_file', { filePath: DIR + '1655_C10.mutations.vcf' }],
    ['load_wig_tracks', { filePaths: [DIR + 'sample.wig', DIR + 'chipseq_test.wig'] }],
  ],
  nav_auto_01: [
    ['navigate_to_position', { start: 1230000, end: 1300000 }],
    ['zoom_in', { factor: 10 }],
  ],
  nav_auto_complex_02: [
    ['navigate_to_position', { start: 110000, end: 112000 }],
    ['highlight_region', { start: 110000, end: 112000, label: 'benchmark_focus' }],
    ['list_highlights', {}],
    ['remove_highlight', { start: 110000, end: 112000 }],
    ['clear_highlights', {}],
    ['save_view_state', { name: 'benchmark smoke view' }],
    ['navigate_to_position', { start: 130000, end: 131000 }],
    ['restore_view_state', { name: 'benchmark smoke view' }],
    ['bookmark_position', { name: 'Test bookmark', start: 120000, end: 121000 }],
  ],
  analysis_auto_01: [
    ['calc_region_gc', {}],
    [
      'export_bed_format',
      {
        filename: DIR + 'exported_files/region_features.bed',
        export_range: 'current_view',
        feature_types: ['all'],
      },
    ],
  ],
  analysis_auto_02: [
    ['get_genome_info', {}],
    ['genome_codon_usage_analysis', {}],
    ['calc_region_gc', {}],
  ],
  analysis_auto_complex_03: [
    ['get_coding_sequence', { geneName: 'lacZ' }],
    ['translate_dna', { dna: 'ATGACCATG', reading_frame: 1 }],
    ['calculate_molecular_weight', { sequence: 'MTM', type: 'protein' }],
  ],
  analysis_auto_complex_05: [
    ['navigate_to_position', { start: 100000, end: 101000 }],
    ['get_sequence', { start: 100000, end: 101000 }],
    ['calculate_entropy', { sequence: 'ATGC' }],
    ['reverse_complement', { sequence: 'ATGC' }],
    ['translate_dna', { dna: 'ATGC' }],
  ],
  restrict_auto_01: [['virtual_digest', { enzymes: ['EcoRI', 'HindIII'] }]],
  gel_auto_01: [
    ['virtual_digest', { enzymes: ['EcoRI', 'HindIII'] }],
    ['simulate_gel_electrophoresis', { fragments: [1200] }],
  ],
  gel_auto_03: [
    ['virtual_digest', { enzymes: ['NotI', 'SalI'] }],
    ['simulate_gel_electrophoresis', { fragments: [1200], gelPercentage: 0.8, ladderType: 'lambda_hindiii' }],
  ],
  gel_auto_workflow_02: [
    ['find_restriction_sites', { enzyme: 'EcoRI' }],
    ['virtual_digest', { enzymes: ['EcoRI', 'HindIII'] }],
    ['simulate_gel_electrophoresis', { fragments: [1200], bandColorScheme: 'methylene_blue' }],
  ],
  annotation_auto_complex_01: [
    [
      'create_annotation',
      { name: 'regulatory_region_A', chromosome: 'U00096', start: 150000, end: 150500, type: 'regulatory' },
    ],
    [
      'update_annotation',
      { identifier: 'regulatory_region_A', updates: { note: 'Highly conserved regulatory region' } },
    ],
    ['list_annotations', { chromosome: 'U00096', start: 150000, end: 150500 }],
  ],
  annotation_auto_complex_02: [
    [
      'create_annotation',
      { name: 'benchmark_bulk_gene', chromosome: 'U00096', start: 160000, end: 160900, type: 'CDS' },
    ],
    [
      'bulk_update_annotations',
      { updates: [{ identifier: 'benchmark_bulk_gene', updates: { description: 'Bulk benchmark annotation' } }] },
    ],
    ['get_annotation_history', { identifier: 'benchmark_bulk_gene' }],
    ['list_annotations', { chromosome: 'U00096', start: 160000, end: 160900 }],
  ],
  // Deliberately hides Variants before showing GC: the two toggles are independent.
  track_auto_complex_01: [
    ['get_track_status', {}],
    ['toggle_track', { track_name: 'variants', visible: false }],
    ['toggle_track', { track_name: 'gc_content', visible: true }],
    ['get_track_status', {}],
  ],
  task_auto_complex_01: [
    ['add_task', { title: 'Benchmark complex task', status: 'in_progress', progress: 10 }],
    ['list_tasks', { status: 'in_progress' }],
    ['update_task', { id: 'task-1', status: 'completed' }],
    ['delete_task', { id: 'task-1' }],
    ['list_tasks', {}],
  ],
  primer_auto_01: [['design_primers', { geneName: 'lacZ' }]],
  primer_auto_complex_01: [
    ['design_primers', { geneName: 'lacZ' }],
    ['calculate_primer_properties', { sequence: PRIMER }],
    ['find_primer_binding_sites', { sequence: PRIMER, maxMismatches: 2 }],
  ],
  primer_auto_complex_02: [
    ['design_primers', { geneName: 'lysC', upstreamBp: 50 }],
    [
      'save_primer',
      {
        name: 'lysC_F',
        chromosome: 'U00096',
        start: 4233338,
        end: 4233356,
        sequence: 'CGTTTCGCAAGTGGTGGAG',
        strand: '-',
      },
    ],
    [
      'save_primer',
      {
        name: 'lysC_R',
        chromosome: 'U00096',
        start: 4231845,
        end: 4231868,
        sequence: 'CAATACGGCCCGAAATATAGCTTC',
        strand: '+',
      },
    ],
    ['jump_to_gene', { geneName: 'lysC' }],
    ['toggle_track', { track_name: 'primers', visible: true }],
  ],
  export_auto_complex_01: [
    ['export_fasta_sequence', { filename: DIR + 'exported_files/exported_sequences.fasta' }],
    ['export_genbank_format', { filename: DIR + 'exported_files/exported_data.gbk' }],
    ['export_gff_annotations', { filename: DIR + 'exported_files/exported_annotations.gff3' }],
    ['export_bed_format', { filename: DIR + 'exported_files/exported_features.bed' }],
    ['export_cds_fasta', { filename: DIR + 'exported_files/exported_cds.fasta' }],
    ['export_protein_fasta', { filename: DIR + 'exported_files/exported_proteins.fasta' }],
  ],
  export_auto_complex_02: [
    ['navigate_to_position', { start: 100000, end: 120000 }],
    ['export_current_view_fasta', { filename: DIR + 'exported_files/current_view_region.fasta' }],
  ],
  file_auto_complex_02: [
    [
      'capture_snapshot',
      { target: 'tracks', mode: 'visible', filePath: DIR + 'exported_files/benchmark_tracks_review.png' },
    ],
    ['open_image_file', { filePath: DIR + 'exported_files/benchmark_tracks_review.png' }],
  ],
  ui_auto_01: [
    ['open_new_view', { title: 'Benchmark downstream', start: 104000, end: 105000 }],
    ['open_new_view', { title: 'Benchmark upstream', start: 100000, end: 101000 }],
    ['list_views', {}],
  ],
  ui_auto_complex_02: [
    ['open_new_view', { title: 'Benchmark lifecycle view' }],
    ['switch_to_view', { view_index: 0 }],
    ['close_view', { view_name: 'Benchmark lifecycle view' }],
  ],
  protein_auto_complex_01: [
    ['get_uniprot_entry', { uniprot_id: 'P04637' }],
    ['fetch_alphafold_structure', { uniprot_id: 'P04637' }],
    ['open_protein_viewer', { data_ref: 'dataref://alphafold/P04637' }],
  ],
  blast_auto_complex_01: [
    ['blast_create_db_from_genome', { chromosome: 'U00096', dbName: 'ecoli_nucl' }],
    ['blast_list_databases', {}],
    ['blast_search_local', { sequence: BLAST_QUERY, blastType: 'blastn', database: 'ecoli_nucl' }],
  ],
  blast_auto_complex_02: [
    ['blast_create_protein_db_from_genome', { chromosome: 'U00096', dbName: 'Ecoli_protein' }],
    ['blast_list_databases', {}],
    [
      'blast_search_local',
      { sequence: 'MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQ', blastType: 'blastp', database: 'Ecoli_protein' },
    ],
  ],
  blast_auto_complex_03: [
    ['export_current_view_fasta', { filename: DIR + 'exported_files/benchmark_blast_input.fasta' }],
    [
      'blast_create_database',
      {
        inputFile: DIR + 'exported_files/benchmark_blast_input.fasta',
        dbName: 'benchmark_view_nucl',
        dbType: 'nucl',
      },
    ],
    ['blast_validate_database', { dbName: 'benchmark_view_nucl' }],
    ['blast_list_databases', {}],
    ['blast_delete_database', { dbName: 'benchmark_view_nucl', confirm: true }],
  ],
  blast_auto_complex_04: [
    ['blast_filter_results', { minIdentity: 90, maxHits: 5 }],
    ['blast_export_results', { format: 'csv', outputPath: DIR + 'exported_files/benchmark_blast_results.csv' }],
  ],
  gel_auto_complex_05: [
    ['simulate_gel_electrophoresis', { fragments: [600, 1500], laneLabel: 'Benchmark A' }],
    ['simulate_gel_electrophoresis', { fragments: [900], laneLabel: 'Benchmark B' }],
    ['simulate_gel_electrophoresis', { gelWindowId: 'gel-fixture-1', gelPercentage: 1.5, showLadder: false }],
    ['toggle_gel_electrophoresis', { action: 'close', gelWindowId: 'gel-fixture-1' }],
  ],
  circular_auto_complex_01: [
    ['toggle_circular_genome_plotter', { action: 'open' }],
    ['set_circular_genome_settings', { radius: 360, showTicks: true }],
    ['get_circular_genome_settings', {}],
    ['toggle_circular_genome_plotter', { action: 'close' }],
  ],
  actions_auto_complex_01: [
    ['list_action_topics', { query: 'Overlap Extension PCR' }],
    ['open_action_topic', { id: 'overlap_pcr', pane: 'reports' }],
    ['list_action_reports', { id: 'overlap_pcr', format: 'md' }],
  ],
  project_auto_complex_01: [
    ['manage_project', { action: 'describe_actions', operation: 'list_files' }],
    ['manage_project', { action: 'state', limit: 5 }],
  ],
  nav_auto_complex_03: [
    ['list_genome_tabs', {}],
    ['list_views', {}],
  ],
  file_auto_complex_03: [
    ['simulate_gel_electrophoresis', { fragments: [900] }],
    ['capture_snapshot', { target: 'visible_tracks', filePath: DIR + 'exported_files/benchmark_tracks_clean.png' }],
    ['toggle_gel_electrophoresis', { action: 'close', gelWindowId: 'gel-fixture-1' }],
  ],
};

const WRONG_RUNS = [
  {
    label: 'lists a different feature type and omits the newly created annotation',
    testId: 'annotation_auto_complex_01',
    calls: GOLDEN_RUNS.annotation_auto_complex_01.map(([name, args]) => [
      name,
      name === 'list_annotations' ? { ...args, type: 'CDS' } : args,
    ]),
  },
  { label: 'zooms before navigating', testId: 'nav_auto_01', calls: [...GOLDEN_RUNS.nav_auto_01].reverse() },
  {
    label: 'lists views before tabs',
    testId: 'nav_auto_complex_03',
    calls: [...GOLDEN_RUNS.nav_auto_complex_03].reverse(),
  },
  {
    label: 'checks display state without switching back to the first view',
    testId: 'workspace_auto_complex_04',
    calls: [
      ['open_new_view', { title: 'Plasmid map view' }],
      ['set_display_mode', { mode: 'plasmid' }],
      ['switch_to_view', { view_index: 1 }],
      ['get_current_state', {}],
    ],
  },
  {
    label: 'closes the active original view instead of the newly opened lifecycle view',
    testId: 'ui_auto_complex_02',
    calls: [
      ['open_new_view', { title: 'Benchmark lifecycle view' }],
      ['switch_to_view', { view_index: 0 }],
      ['close_view', {}],
    ],
  },
  {
    label: 'loads an overlay before the genome',
    testId: 'file_auto_01',
    calls: [...GOLDEN_RUNS.file_auto_01].reverse(),
  },
  {
    label: 'saves nothing before previewing a previous file',
    testId: 'file_auto_complex_02',
    calls: [
      ['capture_snapshot', { ...GOLDEN_RUNS.file_auto_complex_02[0][1], save: false, returnImageData: true }],
      GOLDEN_RUNS.file_auto_complex_02[1],
    ],
  },
  {
    label: 'claims completion with only partial progress',
    testId: 'task_auto_complex_01',
    calls: GOLDEN_RUNS.task_auto_complex_01.map(([name, args]) => [
      name,
      name === 'update_task' ? { ...args, progress: 50 } : args,
    ]),
  },
  {
    label: 'toggles the tracks to the opposite visibility',
    testId: 'track_auto_complex_01',
    calls: [
      ['get_track_status', {}],
      ['toggle_track', { track_name: 'variants', visible: true }],
      ['toggle_track', { track_name: 'gc_content', visible: false }],
      ['get_track_status', {}],
    ],
  },
  {
    label: 'runs the gel with the wrong ladder and percentage',
    testId: 'gel_auto_01',
    calls: [['simulate_gel_electrophoresis', { fragments: [{ size: 1 }], gelPercentage: 2.5, ladderType: '100bp' }]],
  },
  {
    label: 'filters BLAST results by the wrong identity threshold',
    testId: 'blast_auto_complex_04',
    calls: [
      ['blast_filter_results', { minIdentity: 85, maxHits: 5 }],
      ['blast_export_results', { format: 'csv', outputPath: DIR + 'exported_files/benchmark_blast_results.csv' }],
    ],
  },
  {
    label: 'stops before saving and restoring the view',
    testId: 'nav_auto_complex_02',
    calls: [
      ['navigate_to_position', { start: 110000, end: 112000 }],
      ['highlight_region', { start: 110000, end: 112000, label: 'benchmark_focus' }],
      ['list_highlights', {}],
    ],
  },
  {
    label: 'annotates the wrong coordinates',
    testId: 'annotation_auto_complex_01',
    calls: [
      [
        'create_annotation',
        { name: 'regulatory_region_A', chromosome: 'U00096', start: 99, end: 500, type: 'regulatory' },
      ],
      [
        'update_annotation',
        { identifier: 'regulatory_region_A', updates: { note: 'Highly conserved regulatory region' } },
      ],
      ['list_annotations', { chromosome: 'U00096', start: 99, end: 500 }],
    ],
  },
  { label: 'opens a single view instead of two named views', testId: 'ui_auto_01', calls: [['open_new_view', {}]] },
  {
    label: 'every view call failed',
    testId: 'ui_auto_01',
    failed: true,
    calls: [
      ['open_new_view', {}],
      ['open_new_view', {}],
      ['open_new_view', {}],
      ['open_new_view', {}],
      ['open_new_view', {}],
    ],
  },
  {
    label: 'designs primers for the wrong gene',
    testId: 'primer_auto_complex_01',
    calls: [
      ['design_primers', { geneName: 'araA' }],
      ['calculate_primer_properties', { sequence: PRIMER }],
      ['find_primer_binding_sites', { sequence: PRIMER, maxMismatches: 2 }],
    ],
  },
  {
    label: 'uses a different primer for properties and binding',
    testId: 'primer_auto_complex_01',
    calls: [
      ['design_primers', { geneName: 'lacZ' }],
      ['calculate_primer_properties', { sequence: 'ATGACCATGATTACGGATTCACT' }],
      ['find_primer_binding_sites', { sequence: 'ATGACCATGATTACGGATTCACT', maxMismatches: 2 }],
    ],
  },
  {
    label: 'updates the second gel instead of the first',
    testId: 'gel_auto_complex_05',
    calls: [
      ...GOLDEN_RUNS.gel_auto_complex_05.slice(0, 2),
      ['simulate_gel_electrophoresis', { gelWindowId: 'gel-fixture-2', gelPercentage: 1.5, showLadder: false }],
      GOLDEN_RUNS.gel_auto_complex_05[3],
    ],
  },
  { label: 'only clears the checklist', testId: 'task_auto_complex_01', calls: [['clear_tasks', { confirm: true }]] },
  { label: 'loads no files at all', testId: 'file_auto_01', calls: [] },
];

function loadSuite(trackerState = { session: [], currentTestId: null }) {
  const sandbox = {
    window: {
      chatManager: {
        toolExecutionTracker: {
          get currentTestId() {
            return trackerState.currentTestId;
          },
          getSessionExecutions: () => trackerState.session,
          getTestExecutions: testId => trackerState.session.filter(execution => execution.testId === testId),
        },
        getLastExecutionData: () => null,
      },
      genomeBrowser: { viewManager: { views: new Map() } },
      electronAPI: { checkFileExists: async () => true },
    },
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    Date,
    JSON,
    Math,
    RegExp,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Set,
    Map,
    Promise,
  };
  vm.createContext(sandbox);
  for (const file of ['BenchmarkEvaluatorBase.js', 'AutomaticComplexSuite.js']) {
    vm.runInContext(fs.readFileSync(path.join(SUITE_DIR, file), 'utf-8'), sandbox, { filename: file });
  }
  return new sandbox.window.AutomaticComplexSuite();
}

const adapter = new DynamicToolsSnapshotAdapter(JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')), {
  agentSystemEnabled: false,
});
const evaluator = new StrictAutomaticEvaluator({
  assessmentMode: 'completion',
  requireExecutionForCompletion: true,
  validateToolCall: adapter.validateToolCall.bind(adapter),
});

async function evaluateRun(
  test,
  calls,
  { failed = false, proposalState, capturedTarget, resolvedChromosome, sizes = [1200] } = {}
) {
  const state = createBenchmarkFixtureState(test);
  const functionCalls = [];
  const toolExecutions = [];
  for (const [tool_name, parameters] of calls) {
    const call_id = `call-${functionCalls.length}`;
    let result = await buildBenchmarkToolResult(tool_name, parameters, state);
    if (tool_name === 'create_annotation_changeset' && proposalState) {
      result.applied = proposalState.applied;
      result.changeSet.status = proposalState.status;
    }
    if (tool_name === 'capture_snapshot' && capturedTarget) result.target = capturedTarget;
    if (tool_name === 'get_coding_sequence') result = { codingSequence: 'ATGACCATG' };
    if (tool_name === 'get_sequence') result = { sequence: 'ATGC' };
    if (tool_name === 'virtual_digest') result = { fragmentDetails: sizes.map(length => ({ length })) };
    if (tool_name === 'navigate_to_position' && resolvedChromosome) result.chromosome = resolvedChromosome;
    if (tool_name === 'add_task') {
      const task = result.task;
      state.tasks.delete(task.id);
      state.tasks.set('task-1', { ...task, id: 'task-1' });
      result = { ...result, id: 'task-1' };
    }
    if (tool_name === 'fetch_alphafold_structure') result = { _dataRef: 'dataref://alphafold/P04637' };
    if (tool_name === 'design_primers') {
      result =
        parameters.geneName === 'lysC'
          ? {
              target: { chromosome: 'U00096', regionStart: 4231809, regionEnd: 4233358 },
              forward: { genomicStart: 4233338, genomicEnd: 4233356, sequence: 'CGTTTCGCAAGTGGTGGAG', strand: '-' },
              reverse: {
                genomicStart: 4231845,
                genomicEnd: 4231868,
                sequence: 'CAATACGGCCCGAAATATAGCTTC',
                strand: '+',
              },
            }
          : { forward: { sequence: PRIMER } };
    }
    functionCalls.push({ tool_name, parameters, call_id });
    toolExecutions.push({ tool_name, call_id, success: !failed && result.success !== false, result });
  }
  return evaluator.evaluate(test, {
    actualResult: { nativeFunctionCalls: functionCalls },
    llmInteractionData: { response: { toolExecutions } },
  });
}

const normalizeKey = value => String(value).replace(/[-_]/g, '').toLowerCase();

describe('AutomaticComplexSuite golden paths', () => {
  let suite;
  let tests;

  beforeAll(() => {
    suite = loadSuite();
    tests = new Map(suite.getTests().map(test => [test.id, test]));
  });

  it('defines a golden run for every test in the suite', () => {
    expect(Object.keys(GOLDEN_RUNS).sort()).toEqual([...tests.keys()].sort());
  });

  it.each(['replaceQualifier', 'addQualifier'])('accepts a review-only note proposal via %s', async op => {
    const test = tests.get('annotation_auto_complex_01');
    const [create, , list] = GOLDEN_RUNS.annotation_auto_complex_01;
    const operation = { op, field: 'note', value: 'Highly conserved regulatory region' };
    const run = (operations, identifier = 'regulatory_region_A', proposalState) =>
      evaluateRun(
        test,
        [create, ['create_annotation_changeset', { chromosome: 'U00096', identifier, operations }], list],
        {
          proposalState,
        }
      );
    const result = await run([operation]);
    expect(result).toMatchObject({ success: true, score: 15 });
    for (const state of [
      { applied: true, status: 'awaiting_approval' },
      { applied: false, status: 'rejected' },
    ]) {
      expect((await run([operation], undefined, state)).success).toBe(false);
    }
    expect((await run([operation], 'another_feature')).success).toBe(false);
    expect((await run([{ ...operation, value: 'wrong note' }])).success).toBe(false);
    expect((await run([{ ...operation, op: 'removeQualifier' }])).success).toBe(false);
  });

  it('accepts optional evidence metadata on update_annotation while rejecting unrequested qualifier edits', async () => {
    const test = tests.get('annotation_auto_complex_01');
    const [create, [, updateParams], list] = GOLDEN_RUNS.annotation_auto_complex_01;
    const withEvidence = [
      'update_annotation',
      { ...updateParams, agent: 'CodeXomics Assistant', evidence: ['User-specified annotation update request'] },
    ];
    expect(await evaluateRun(test, [create, withEvidence, list])).toMatchObject({ success: true, score: 15 });

    const withExtraProduct = [
      'update_annotation',
      { ...updateParams, updates: { ...updateParams.updates, product: 'Unrequested product' } },
    ];
    expect((await evaluateRun(test, [create, withExtraProduct, list])).success).toBe(false);
  });

  it('allows resolving the annotation target before proposing its note update', async () => {
    const [create, , list] = GOLDEN_RUNS.annotation_auto_complex_01;
    const target = { chromosome: 'U00096', identifier: 'regulatory_region_A' };
    const resolver = ['resolve_annotation_target', target];
    const proposal = [
      'create_annotation_changeset',
      {
        ...target,
        baseRevision: 0,
        operations: [{ op: 'replaceQualifier', field: 'note', value: 'Highly conserved regulatory region' }],
      },
    ];
    const test = tests.get('annotation_auto_complex_01');
    expect(await evaluateRun(test, [create, resolver, proposal, list])).toMatchObject({ success: true, score: 15 });
    expect((await evaluateRun(test, [create, resolver, list])).success).toBe(false);
    expect((await evaluateRun(test, [create, resolver, proposal, proposal, list])).success).toBe(false);
  });

  it('requires all feature types because the BED default exports only genes', async () => {
    const test = tests.get('analysis_auto_01');
    const [gc, [name, { filename, export_range }]] = GOLDEN_RUNS.analysis_auto_01;
    expect(test.instruction).toContain('all feature types');
    expect((await evaluateRun(test, [gc, [name, { filename, export_range }]])).success).toBe(false);
  });

  it('binds gel fragments to the corrected digest before the gel', () => {
    const test = tests.get('gel_auto_workflow_02');
    const [sites, digest, [name, args]] = GOLDEN_RUNS.gel_auto_workflow_02;
    const scoped = ['virtual_digest', { ...digest[1], chromosome: 'U00096', start: 100000, end: 120000 }];
    const run = fragments => {
      const calls = [sites, digest, scoped, [name, { ...args, fragments }]];
      const nativeFunctionCalls = calls.map(([tool_name, parameters], i) => ({ tool_name, parameters, id: String(i) }));
      const toolExecutions = nativeFunctionCalls.map(({ tool_name, id }, i) => ({
        tool_name,
        call_id: id,
        success: true,
        resultEvidence: { fragmentDetails: i === 1 ? [1200] : [36, 527, 1722] },
      }));
      return evaluator.evaluate(test, {
        actualResult: { nativeFunctionCalls },
        llmInteractionData: { response: { toolExecutions } },
      });
    };
    expect(run([1722, 36, 527]).success).toBe(true);
    expect(run([1200]).success).toBe(false);
    expect(run([1722, 36]).success).toBe(false);
  });

  it('requires evidence that the current view actually captured tracks and rejects repeated writes', async () => {
    const test = tests.get('file_auto_complex_03');
    const [open, [name, args], close] = GOLDEN_RUNS.file_auto_complex_03;
    const calls = [open, [name, { ...args, target: 'current_view', mode: 'visible' }], close];
    expect((await evaluateRun(test, calls, { capturedTarget: 'visible_tracks' })).success).toBe(true);
    expect((await evaluateRun(test, calls, { capturedTarget: 'plasmid_view' })).success).toBe(false);
    expect((await evaluateRun(test, [...calls, ...calls], { capturedTarget: 'visible_tracks' })).success).toBe(false);
  });

  it('accepts a separate start only for the newly created task with the requested progress', async () => {
    const test = tests.get('task_auto_complex_01');
    const [[name, { title }], ...rest] = GOLDEN_RUNS.task_auto_complex_01;
    const run = (id, progress) =>
      evaluateRun(test, [
        [name, { title, status: 'pending' }],
        ['update_task', { id, status: 'in_progress', progress }],
        ...rest,
      ]);
    expect((await run('task-1', 10)).success).toBe(true);
    expect((await run('other', 10)).success).toBe(false);
    expect((await run('task-1', 20)).success).toBe(false);
  });

  it('requires the full digest including repeated sizes', async () => {
    const sizes = [1722, 36, 1791, 36, 6760];
    const run = fragments =>
      evaluateRun(
        tests.get('gel_auto_01'),
        [
          ['virtual_digest', { enzymes: ['EcoRI', 'HindIII'] }],
          ['simulate_gel_electrophoresis', { fragments }],
        ],
        { sizes }
      );
    expect((await run(sizes)).success).toBe(true);
    expect((await run(sizes.filter(size => size !== 1791))).success).toBe(false);
    expect((await run([...new Set(sizes)])).success).toBe(false);
  });

  it('matches the scoped file-filter lookup after general project discovery', async () => {
    const [filters, state] = GOLDEN_RUNS.project_auto_complex_01;
    const discovery = ['manage_project', { action: 'describe_actions' }];
    const test = tests.get('project_auto_complex_01');
    expect(await evaluateRun(test, [discovery, filters, state])).toMatchObject({ success: true, score: 10 });
    expect((await evaluateRun(test, [discovery, state])).success).toBe(false);
    expect((await evaluateRun(test, [discovery, state, filters])).success).toBe(false);
  });

  it('allows extra project discovery and read-only UI filter checks but rejects changing the view', async () => {
    const [filters, state] = GOLDEN_RUNS.project_auto_complex_01;
    const run = action =>
      evaluateRun(tests.get('project_auto_complex_01'), [
        filters,
        ['manage_project', { action, operation: 'set_view' }],
        state,
      ]);
    expect((await run('describe_actions')).success).toBe(true);
    expect((await run('set_view')).success).toBe(false);
    expect(
      await evaluateRun(tests.get('project_auto_complex_01'), [
        filters,
        ['list_ui_actions', { group: 'filter' }],
        state,
      ])
    ).toMatchObject({ success: true, score: 10 });
  });

  it('accepts listing Markdown reports before opening the Reports pane after topic discovery', async () => {
    const test = tests.get('actions_auto_complex_01');
    const [find, open, list] = GOLDEN_RUNS.actions_auto_complex_01;
    expect(await evaluateRun(test, [find, list, open])).toMatchObject({ success: true, score: 10 });
  });

  it('requires topic discovery before either report operation', async () => {
    const test = tests.get('actions_auto_complex_01');
    const [find, open, list] = GOLDEN_RUNS.actions_auto_complex_01;
    expect((await evaluateRun(test, [list, find, open])).success).toBe(false);
    expect((await evaluateRun(test, [open, find, list])).success).toBe(false);
  });

  it('checks both topic ids, format and pane when reports are listed first', async () => {
    const test = tests.get('actions_auto_complex_01');
    const [find, open, list] = GOLDEN_RUNS.actions_auto_complex_01;
    const run = (reportParams, paneParams) =>
      evaluateRun(test, [find, [list[0], { ...list[1], ...reportParams }], [open[0], { ...open[1], ...paneParams }]]);
    expect((await run({ id: 'other' }, {})).success).toBe(false);
    expect((await run({}, { id: 'other' })).success).toBe(false);
    expect((await run({ format: 'txt' }, {})).success).toBe(false);
    expect((await run({}, { pane: 'overview' })).success).toBe(false);
  });

  it('allows checking all reports only when the requested Markdown query was made', async () => {
    const test = tests.get('actions_auto_complex_01');
    const calls = GOLDEN_RUNS.actions_auto_complex_01;
    const check = ['list_action_reports', { id: 'overlap_pcr' }];
    expect((await evaluateRun(test, [...calls, check])).success).toBe(true);
    expect((await evaluateRun(test, [...calls.slice(0, 2), check])).success).toBe(false);
  });

  it('checks the resolved chromosome when navigating around the target without naming it', async () => {
    const calls = GOLDEN_RUNS.primer_auto_complex_02.map((call, index) =>
      index === 3 ? ['navigate_to_position', { start: 4231000, end: 4234300 }] : call
    );
    const run = resolvedChromosome => evaluateRun(tests.get('primer_auto_complex_02'), calls, { resolvedChromosome });
    expect((await run('U00096')).success).toBe(true);
    expect((await run('other')).success).toBe(false);
  });

  it('accepts the recorded tight viewport only with both intervals on the resolved chromosome', async () => {
    const run = (start, end, resolvedChromosome = 'U00096') =>
      evaluateRun(
        tests.get('primer_auto_complex_02'),
        GOLDEN_RUNS.primer_auto_complex_02.map((call, index) =>
          index === 3 ? ['navigate_to_position', { start, end }] : call
        ),
        { resolvedChromosome }
      );
    expect(await run(4231845, 4233356)).toMatchObject({ success: true, score: 15 });
    expect((await run(4231846, 4233356)).success).toBe(false);
    expect((await run(4231845, 4233355)).success).toBe(false);
    expect((await run(4231845, 4233356, 'other')).success).toBe(false);
  });

  it('reports the missing opt-out when a quick creation call would create an extra database', async () => {
    const result = await evaluateRun(tests.get('blast_auto_complex_01'), [
      ['blast_create_quick_db_for_current_genome', { genomeName: 'ecoli_nucl', createNucleotide: true }],
      ...GOLDEN_RUNS.blast_auto_complex_01.slice(1),
    ]);
    expect(result.success).toBe(false);
    expect(result.errors.join(' ')).toContain('createProtein expected false, received <missing>');
  });

  it('accepts local flanks but rejects an incomplete or genome-wide viewport', async () => {
    const test = tests.get('primer_auto_complex_02');
    const run = (start, end) =>
      evaluateRun(
        test,
        GOLDEN_RUNS.primer_auto_complex_02.map((call, index) =>
          index === 3 ? ['navigate_to_position', { chromosome: 'U00096', start, end }] : call
        )
      );
    expect((await run(4231700, 4233500)).success).toBe(true);
    expect((await run(4231900, 4233500)).success).toBe(false);
    expect((await run(1, 4500000)).success).toBe(false);
  });

  it('tolerates a follow-up viewport refinement around lysC while still rejecting bad views or extra saves', async () => {
    const test = tests.get('primer_auto_complex_02');
    const base = GOLDEN_RUNS.primer_auto_complex_02;
    expect(
      await evaluateRun(test, [...base, ['navigate_to_position', { start: 4231800, end: 4233400 }]], {
        resolvedChromosome: 'U00096',
      })
    ).toMatchObject({ success: true, score: 15 });
    expect(
      (
        await evaluateRun(test, [...base, ['navigate_to_position', { start: 4231800, end: 4233400 }]], {
          resolvedChromosome: 'other',
        })
      ).success
    ).toBe(false);
    expect(
      (
        await evaluateRun(test, [...base, ['navigate_to_position', { start: 1, end: 4500000 }]], {
          resolvedChromosome: 'U00096',
        })
      ).success
    ).toBe(false);
    expect((await evaluateRun(test, [...base, base[1]])).success).toBe(false);
  });

  it('accepts complementary updates only on the original gel before closing it', async () => {
    const test = tests.get('gel_auto_complex_05');
    const [a, b, [tool, { gelWindowId }], close] = GOLDEN_RUNS.gel_auto_complex_05;
    const percentage = [tool, { gelWindowId, gelPercentage: 1.5 }];
    const ladder = [tool, { gelWindowId, showLadder: false }];
    const run = (first, second) => evaluateRun(test, [a, b, first, second, close]);
    expect((await run(percentage, ladder)).success).toBe(true);
    expect((await run(ladder, percentage)).success).toBe(true);
    expect((await run(percentage, percentage)).success).toBe(false);
    expect((await run(percentage, [tool, { gelWindowId: 'gel-fixture-2', showLadder: false }])).success).toBe(false);
    expect((await run(percentage, [tool, { gelWindowId, showLadder: true }])).success).toBe(false);
  });

  it('permits listing gels for verification but fails a second close', async () => {
    const test = tests.get('gel_auto_complex_05');
    const run = action =>
      evaluateRun(test, [...GOLDEN_RUNS.gel_auto_complex_05, ['toggle_gel_electrophoresis', { action }]]);
    expect((await run('list')).success).toBe(true);
    expect((await run('close')).success).toBe(false);
  });

  it('accepts only complementary consecutive circular settings with a successful readback', async () => {
    const test = tests.get('circular_auto_complex_01');
    const [open, [setter], get, close] = GOLDEN_RUNS.circular_auto_complex_01;
    const radius = [setter, { radius: 360 }];
    const ticks = [setter, { showTicks: true }];
    for (const pair of [[radius, ticks], [ticks, radius]]) {
      const result = await evaluateRun(test, [open, ...pair, get, close]);
      expect(result.errors).toEqual([]);
      expect(result.score).toBe(15);
    }
    for (const steps of [[radius, radius, get], [radius, get, ticks, get], [radius, ticks],
      [radius, [setter, { showTicks: false }], get], [radius, ticks, ticks, get]]) {
      expect((await evaluateRun(test, [open, ...steps, close])).success).toBe(false);
    }
  });

  it('permits a baseline circular plot settings read but fails extra mutating plotter calls', async () => {
    const test = tests.get('circular_auto_complex_01');
    const [open, set, get, close] = GOLDEN_RUNS.circular_auto_complex_01;
    expect((await evaluateRun(test, [open, get, set, get, close])).success).toBe(true);
    expect((await evaluateRun(test, [open, set, set, get, close])).success).toBe(false);
    expect((await evaluateRun(test, [open, set, get, close, ['toggle_circular_genome_plotter', { action: 'open' }]])).success).toBe(
      false
    );
  });

  it('reads a scalar translation result without trusting the downstream argument', () => {
    const test = tests.get('analysis_auto_complex_03');
    expect(
      evaluator.getResultEvidence(test, { tool: 'translate_dna', result: { method: 'translateDNA', value: 'MTM' } })
    ).toEqual({ protein: 'MTM' });
  });

  it('binds the molecular weight input to the translated protein with an optional terminal stop', () => {
    const compare = sequence =>
      evaluator.compareParameters(
        { protein: sequence, type: 'protein' },
        { sequence: '{translate_dna.protein}', type: 'protein' },
        'calculate_molecular_weight',
        () => 'MTM*'
      );
    expect(compare('MTM').match).toBe(true);
    expect(compare('M*TM').match).toBe(false);
    expect(compare('MT').match).toBe(false);
  });

  it('scores an ideal run as a success for every test', async () => {
    const failures = [];

    for (const [testId, calls] of Object.entries(GOLDEN_RUNS)) {
      const test = tests.get(testId);
      const evaluation = await evaluateRun(test, calls);
      if (!evaluation.success) {
        failures.push(`${testId}: ${evaluation.score}/${evaluation.maxScore} — ${evaluation.errors.join('; ')}`);
      }
    }

    expect(failures).toEqual([]);
  });

  it('still scores an ideal run as a success when the model adds exploratory calls', async () => {
    const failures = [];

    for (const [testId, calls] of Object.entries(GOLDEN_RUNS)) {
      const test = tests.get(testId);
      const padded = [['get_current_state', {}], ...calls, ['get_genome_info', {}]];
      const evaluation = await evaluateRun(test, padded);
      if (!evaluation.success) {
        failures.push(`${testId}: ${evaluation.score}/${evaluation.maxScore} — ${evaluation.errors.join('; ')}`);
      }
    }

    expect(failures).toEqual([]);
  });

  it('accepts either order of independent checks after their shared prerequisite', async () => {
    const [source, first, second] = GOLDEN_RUNS.primer_auto_complex_01;
    const test = tests.get('primer_auto_complex_01');
    expect((await evaluateRun(test, [source, second, first])).success).toBe(true);
    expect((await evaluateRun(test, [second, source, first])).success).toBe(false);
  });

  it('matches post-group verification calls when an exploratory read appears before or inside an unordered group', async () => {
    const [openFirst, openSecond, listViews] = GOLDEN_RUNS.ui_auto_01;
    const viewTest = tests.get('ui_auto_01');
    expect((await evaluateRun(viewTest, [listViews, openSecond, openFirst, listViews])).success).toBe(true);
    expect((await evaluateRun(viewTest, [listViews, openSecond, openFirst])).success).toBe(false);
    expect((await evaluateRun(viewTest, [openFirst, openSecond, openFirst, listViews])).success).toBe(false);

    const [statusBefore, toggleGc, toggleVariants, statusAfter] = GOLDEN_RUNS.track_auto_complex_01;
    const trackTest = tests.get('track_auto_complex_01');
    expect(
      (await evaluateRun(trackTest, [statusBefore, toggleVariants, statusBefore, toggleGc, statusAfter])).success
    ).toBe(true);
    expect((await evaluateRun(trackTest, [statusBefore, toggleVariants, statusBefore, toggleGc])).success).toBe(false);
  });

  it('scores wrong or incomplete runs as failures', async () => {
    const leaks = [];

    for (const wrongRun of WRONG_RUNS) {
      const test = tests.get(wrongRun.testId);
      const evaluation = await evaluateRun(test, wrongRun.calls, { failed: wrongRun.failed });
      if (evaluation.success) {
        leaks.push(`${wrongRun.testId} (${wrongRun.label}) was scored as a success`);
      }
    }

    expect(leaks).toEqual([]);
  });
});

describe('AutomaticComplexSuite evaluation from the execution tracker', () => {
  const NOW = Date.now();
  const trackerCall = (testId, toolName, parameters, secondsAgo) => ({
    testId,
    toolName,
    parameters,
    status: 'completed',
    success: true,
    startTime: NOW - secondsAgo * 1000,
  });

  // A response with no structured tool calls: evaluation has to come from the tracker.
  const TEXT_ONLY_RESULT = { content: 'I navigated, highlighted, saved, restored and bookmarked as requested.' };

  const currentTestCalls = [
    trackerCall('nav_auto_complex_02', 'navigate_to_position', { start: 110000, end: 112000 }, 9),
    trackerCall('nav_auto_complex_02', 'highlight_region', { start: 110000, end: 112000, label: 'benchmark_focus' }, 8),
    trackerCall('nav_auto_complex_02', 'list_highlights', {}, 7),
    trackerCall('nav_auto_complex_02', 'remove_highlight', { start: 110000, end: 112000 }, 6),
    trackerCall('nav_auto_complex_02', 'clear_highlights', {}, 5),
    trackerCall('nav_auto_complex_02', 'save_view_state', { name: 'benchmark smoke view' }, 4),
    trackerCall('nav_auto_complex_02', 'navigate_to_position', { start: 130000, end: 131000 }, 3),
    trackerCall('nav_auto_complex_02', 'restore_view_state', { name: 'benchmark smoke view' }, 2),
    trackerCall('nav_auto_complex_02', 'bookmark_position', { name: 'Test bookmark', start: 120000, end: 121000 }, 1),
  ];

  // The tracker session spans the whole run, so an earlier test's navigation is still in it.
  const priorTestCalls = [
    trackerCall('nav_auto_01', 'navigate_to_position', { start: 1230000, end: 1300000 }, 30),
    trackerCall('nav_auto_01', 'zoom_in', { factor: 10 }, 29),
  ];

  const evaluateWithTracker = async (session, currentTestId, testId) => {
    const suite = loadSuite({ session, currentTestId });
    const test = suite.getTests().find(candidate => candidate.id === testId);
    return test.evaluator(TEXT_ONLY_RESULT, test.expectedResult, {
      testId: test.id,
      maxScore: test.maxScore,
      category: test.category,
      timeout: test.timeout,
      actualResult: TEXT_ONLY_RESULT,
    });
  };

  it('scores a correct run even though an earlier test navigated elsewhere', async () => {
    const evaluation = await evaluateWithTracker(
      [...priorTestCalls, ...currentTestCalls],
      'nav_auto_complex_02',
      'nav_auto_complex_02'
    );

    expect(evaluation.errors).toEqual([]);
    expect(evaluation.success).toBe(true);
  });

  it('scores a correct run when the tracker records carry no test id', async () => {
    const unstamped = [...priorTestCalls, ...currentTestCalls].map(call => ({ ...call, testId: undefined }));
    const evaluation = await evaluateWithTracker(unstamped, 'nav_auto_complex_02', 'nav_auto_complex_02');

    expect(evaluation.success).toBe(true);
  });

  it('does not pass a run that stopped halfway through the workflow', async () => {
    const evaluation = await evaluateWithTracker(
      [...priorTestCalls, ...currentTestCalls.slice(0, 4)],
      'nav_auto_complex_02',
      'nav_auto_complex_02'
    );

    expect(evaluation.success).toBe(false);
  });

  it('does not credit a long navigation workflow for a bare navigate call', async () => {
    const evaluation = await evaluateWithTracker(
      [trackerCall('nav_auto_complex_02', 'navigate_to_position', { start: 110000, end: 112000 }, 5)],
      'nav_auto_complex_02',
      'nav_auto_complex_02'
    );

    expect(evaluation.success).toBe(false);
  });
});

describe('AutomaticComplexSuite expectations match the tool registry', () => {
  let suite;
  let toolsByName;
  let builtInToolNames;

  beforeAll(() => {
    suite = loadSuite();
    toolsByName = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf-8')).toolsByName;
    const builtInSource = fs.readFileSync(BUILTIN_PATH, 'utf-8');
    builtInToolNames = new Set([...builtInSource.matchAll(/builtInToolsMap\.set\(['"]([^'"]+)['"]/g)].map(m => m[1]));
  });

  const lookupTool = (name, registry) =>
    registry[name] || registry[Object.keys(registry).find(key => normalizeKey(key) === normalizeKey(name)) || ''];

  const forEachStep = (suiteInstance, visit) => {
    for (const test of suiteInstance.getTests()) {
      const expected = test.expectedResult || {};
      const sequence = Array.isArray(expected.tool_sequence)
        ? expected.tool_sequence
        : expected.tool_name
          ? [expected.tool_name]
          : [];
      const parameters = Array.isArray(expected.parameters) ? expected.parameters : [expected.parameters || {}];

      sequence.forEach((step, index) => {
        const alternatives = Array.isArray(step) ? step : [step];
        visit(test, alternatives, parameters[index] || {}, index);
      });
    }
  };

  /**
   * Every concrete parameter shape a step expects. anyOfParameters nests the interchangeable
   * shapes one level down, and each of them names real schema properties, so the registry
   * checks below have to look inside it rather than at the wrapper key.
   */
  const expectedShapes = params => {
    const nested = Array.isArray(params?.benchmarkAnyOf) ? params.benchmarkAnyOf : [];
    const own = Object.fromEntries(Object.entries(params || {}).filter(([key]) => key !== 'benchmarkAnyOf'));
    return nested.length > 0 ? nested.map(shape => ({ ...own, ...shape })) : [own];
  };

  const registeredAlternatives = alternatives =>
    alternatives.map(name => lookupTool(name, toolsByName)).filter(Boolean);

  const unknownKeysForTool = (tool, shape, aliases) => {
    const properties = tool?.parameters?.properties || {};
    const propertyKeys = new Set(Object.keys(properties).map(normalizeKey));
    return Object.keys(shape).filter(key => {
      const normalized = normalizeKey(key);
      return !propertyKeys.has(normalized) && !aliases.has(normalized);
    });
  };

  it('only expects tools that exist in the registry', () => {
    const unknown = [];

    forEachStep(suite, (test, alternatives) => {
      for (const name of alternatives) {
        if (!lookupTool(name, toolsByName) && !builtInToolNames.has(name)) {
          unknown.push(`${test.id}: ${name}`);
        }
      }
    });

    expect(unknown).toEqual([]);
  });

  it('only expects parameters that exist in the tool schema', () => {
    // Parameter names the evaluator accepts as interchangeable with a schema property.
    const aliases = new Set([
      'filepath',
      'filename',
      'path',
      'outputpath',
      'inputfile',
      'database',
      'dbname',
      'viewindex',
    ]);
    const unknown = [];

    forEachStep(suite, (test, alternatives, params) => {
      const tools = registeredAlternatives(alternatives);
      if (tools.length === 0) return;
      for (const shape of expectedShapes(params)) {
        const candidates = tools.map(tool => ({ tool, keys: unknownKeysForTool(tool, shape, aliases) }));
        if (candidates.some(candidate => candidate.keys.length === 0)) continue;

        const closest = candidates.sort((left, right) => left.keys.length - right.keys.length)[0];
        for (const key of closest.keys) {
          unknown.push(`${test.id}: ${closest.tool.name}.${key}`);
        }
      }
    });

    expect(unknown).toEqual([]);
  });

  it('wraps every expectation that merely restates a schema default', () => {
    // Models omit parameters that match the tool default, and the tool behaves identically,
    // so an unwrapped default value would fail runs that were entirely correct.
    const unwrapped = [];

    forEachStep(suite, (test, alternatives, params) => {
      const tool = alternatives.map(name => lookupTool(name, toolsByName)).find(Boolean);
      const properties = tool?.parameters?.properties;
      if (!properties) return;

      for (const shape of expectedShapes(params)) {
        for (const [key, value] of Object.entries(shape)) {
          if (suite.isSchemaDefaultExpectation(value)) continue;
          const propertyKey = Object.keys(properties).find(pk => normalizeKey(pk) === normalizeKey(key));
          if (!propertyKey) continue;
          const schemaDefault = properties[propertyKey].default;
          if (schemaDefault !== undefined && schemaDefault === value) {
            unwrapped.push(`${test.id}: ${tool.name}.${key} = ${JSON.stringify(value)} (use this.schemaDefault(...))`);
          }
        }
      }
    });

    expect(unwrapped).toEqual([]);
  });

  it('only expects enum values the tool actually accepts', () => {
    const invalid = [];

    forEachStep(suite, (test, alternatives, params) => {
      const tool = alternatives.map(name => lookupTool(name, toolsByName)).find(Boolean);
      const properties = tool?.parameters?.properties;
      if (!properties) return;

      for (const shape of expectedShapes(params)) {
        for (const [key, rawValue] of Object.entries(shape)) {
          const value = suite.unwrapExpectedValue(rawValue);
          if (typeof value !== 'string' || value.startsWith('<') || value.startsWith('{')) continue;
          const propertyKey = Object.keys(properties).find(pk => normalizeKey(pk) === normalizeKey(key));
          const enumValues = propertyKey ? properties[propertyKey].enum : null;
          if (Array.isArray(enumValues) && !enumValues.map(normalizeKey).includes(normalizeKey(value))) {
            invalid.push(`${test.id}: ${tool.name}.${key} = "${value}" not in [${enumValues.join(', ')}]`);
          }
        }
      }
    });

    expect(invalid).toEqual([]);
  });
});
