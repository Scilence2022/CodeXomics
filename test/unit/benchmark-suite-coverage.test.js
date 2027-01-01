import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const ROOT = process.cwd();
const SUITE_DIR = path.join(ROOT, 'src/renderer/modules/benchmark-suites');
const BENCHMARK_CSV_DIR = path.join(ROOT, 'docs/reference/benchmark-suites');
const SUITE_FILES = ['BenchmarkEvaluatorBase.js', 'AutomaticSimpleSuite.js', 'AutomaticComplexSuite.js'];
const SUITE_CLASSES = ['AutomaticSimpleSuite', 'AutomaticComplexSuite'];

const BUILTIN_TOOL_EXEMPTIONS = {
  list_plugins: 'Profile-specific installation records are covered by the isolated Electron plugin lifecycle suite.',
  get_plugin_info: 'Requires a verified profile installation. Covered by the isolated Electron plugin lifecycle suite.',
  apply_track_preset:
    'Requires a verified profile or project track-preset plugin. Covered by plugin-track-presets unit and isolated Electron E2E tests.',
  search_workspace: 'Requires interactive workspace source grants and is disabled during benchmarks.',
  get_working_directory: 'Requires host-specific Electron directory grants. Covered by workspace directory tests.',
  search_uniprot_database: 'Live remote database results vary. See interactive QA.',
  analyze_interpro_domains: 'Requires a remote job. See interactive QA.',
  edit_annotation: 'Structural authorization rejection is checked outside unattended runs.',
  batch_create_annotations: 'Structural authorization rejection is checked outside unattended runs.',
  merge_gene_research_report: 'Requires an archived, bound research proposal.',
  reset_track_settings: 'Resets persistent preferences. See interactive QA.',
  close_genome_tab: 'Requires user confirmation. See interactive QA.',
  detach_genome_tab: 'Native window lifecycle is checked in interactive QA.',
  export_plasmid_map: 'Native save and cancel dialogs are checked in interactive QA.',
  evo2_generate:
    'Credentialed NVIDIA generation incurs remote inference; covered by evo2-service and evo2-integration tests.',
  evo2_get_result:
    'Requires an active Evo 2 job; polling, results and schema parity are covered by Evo 2 integration tests.',
  evo2_cancel: 'Requires an active Evo 2 job; cancellation and window isolation are covered by Evo 2 service tests.',

  start_benchmark: 'Starts a nested benchmark run and can recursively mutate the active benchmark.',
  stop_benchmark: 'Stops the active benchmark run, so it cannot be part of a benchmark suite.',
  pause_benchmark: 'Pauses the active benchmark run, so it cannot be part of a benchmark suite.',
  resume_benchmark: 'Requires a paused benchmark run and mutates benchmark lifecycle state.',
  get_benchmark_results: 'Requires benchmark history and is covered by report/statistics unit tests.',
  export_benchmark_results: 'Requires completed benchmark results and is covered by report/export unit tests.',
  // Legacy aliases whose canonical counterparts are covered elsewhere.
  find_gene: 'Legacy alias of find_gene_by_name; canonical coverage lives in search_auto_01.',
  get_blast_databases: 'Legacy alias of blast_list_databases; canonical coverage lives in blast_auto_02.',
  advanced_blast_search: 'Legacy alias of blast_search_online; canonical coverage is tracked in QA.',
  batch_blast_search: 'Legacy alias of blast_search_batch; both share the blastSearchBatch method.',
  blast_search_batch:
    'Batch BLAST network orchestration; single-call BLAST behavior is covered by blast_search (blast_auto_03). Dropped from the automatic simple suite to avoid slow, network-dependent duplicate runs.',
  // MCP agent-mode window management tools dropped from the automatic simple suite.
  switch_genome_tab:
    'MCP agent-mode window-management tool; the removed test relied on a placeholder windowId and was not evaluable in the standard automatic benchmark flow.',
  compare_genomes:
    'Multi-genome comparative analysis tool; requires multiple scoped genomes (tabs/headless/summaries) and is covered by comparative-genome-service unit and Electron E2E tests.',
  list_analysis_runs:
    'Lists archived multi-genome comparative analysis runs; covered by analysis-run-store unit and Electron E2E tests.',
  get_analysis_run:
    'Retrieves an archived multi-genome comparative analysis run by runId; covered by analysis-run-store unit and Electron E2E tests.',
  // Specialized track toggle dropped from the automatic simple suite.
  toggle_annotation_track:
    'Specialized annotation-track toggle; the generic toggle_track pattern stays covered by the track_auto_* tests.',
  toggle_dna_marker_browser: 'Native dialog lifecycle is covered by analysis-window control tests.',
  toggle_restriction_enzyme_browser: 'Enzyme browser lifecycle is covered by analysis-window control tests.',
  toggle_circular_genome_plotter:
    'Native window lifecycle and source-window isolation are covered by analysis-window control tests.',
  // Agent Skill discovery tools, deliberately outside the benchmark.
  // Knowledge Base tools, deliberately outside the benchmark (suppressed in benchmark mode like memory tools).
  kb_search: 'Knowledge base tools are suppressed during benchmark runs by design; covered by knowledge-base unit tests.',
  kb_get: 'Knowledge base tools are suppressed during benchmark runs by design; covered by knowledge-base unit tests.',
  kb_upsert: 'Knowledge base tools are suppressed during benchmark runs by design; covered by knowledge-base unit tests.',
  kb_archive: 'Knowledge base tools are suppressed during benchmark runs by design; covered by knowledge-base unit tests.',
  // LLMContextService omits the skill index whenever isBenchmarkMode() is true, so these
  // tools are unreachable during a benchmark run by design; benchmark prompts and the
  // oracle baseline are unaffected by installed skills. Covered by test/unit/skill-service.test.js.
  run_action_safety_test: 'Window-local test simulator covered by action-safety-simulator tests.',
  list_skills: 'Agent Skill discovery tool; skills are suppressed during benchmark runs by design.',
  get_skill: 'Agent Skill loader; skills are suppressed during benchmark runs by design.',
  remember_memory: 'Persistent SQLite long-term memory writer; suppressed during benchmark runs by design.',
  recall_memory: 'Persistent SQLite long-term memory search tool; suppressed during benchmark runs by design.',
  forget_memory: 'Persistent SQLite long-term memory deletion tool; suppressed during benchmark runs by design.',
  list_ui_actions: 'Unified workspace UI action catalog discovery tool covered by workspace-actions unit tests.',
  run_ui_action: 'Unified workspace UI action executor covered by workspace-actions unit tests.',
  set_chatbox_layout: 'Standalone window docking and floating are covered by ui-control-tools unit tests.',
  set_panel_layout:
    'Persistent native and renderer dock positions are covered by panel-layout unit and Electron E2E tests.',
  get_viewer_layout: 'Viewer layout preset inspection is covered by viewer-layout unit tests.',
  set_viewer_layout: 'Persistent viewer layout preset switching is covered by viewer-layout unit tests.',
  observe_ui:
    'On-demand ChatBox visual perception tool; suppressed during benchmark runs by design and covered by visual-perception unit tests.',
  interact_ui:
    'Controlled visual-assisted UI interaction tool for plugins and custom widgets; suppressed during benchmark runs by design and covered by visual-perception unit tests.',
  read_document:
    'Requires a real multi-format document (PDF/DOCX/XLSX/PPTX) on disk; parsing is covered by document-reader unit tests.',
  write_markdown_file:
    'Writes local Markdown report files and opens workspace viewer tabs; path authorization, overwrite protection, and tab rendering are covered by write-markdown-file unit tests.',
  // Autonomous molecular cloning closed-loop tools covered by cloning-closed-loop & cloning-operations suites.
  check_primer_dimer:
    'Primer dimer thermodynamic QC tool covered by primer-thermodynamics and cloning-closed-loop unit tests.',
  plan_cloning_strategy:
    'Cloning strategy planner covered by dedicated cloning-closed-loop unit tests.',
  design_cloning_primers:
    '5-prime-tailed cloning primer designer covered by dedicated cloning-closed-loop unit tests.',
  design_verification_primers:
    'Colony PCR and Sanger sequencing verification primer designer covered by cloning-closed-loop unit tests.',
  simulate_cloning:
    'Independent in-silico cloning reaction simulator covered by cloning-operations and cloning-closed-loop unit tests.',
  verify_cloning_construct:
    '6-gate cloning verification engine covered by dedicated cloning-closed-loop unit tests.',
  design_and_verify_cloning:
    'Autonomous closed-loop design-simulate-verify-refine tool covered by cloning-closed-loop fault-injection tests.',
  domesticate_sequence:
    'Synonymous restriction-site domestication tool covered by cloning-closed-loop unit tests.',
  export_cloning_protocol:
    'Wet-lab bench protocol and CSV oligo order sheet exporter covered by cloning-closed-loop unit tests.',
  list_cloning_constructs:
    'Session cloning construct inventory tool covered by cloning-closed-loop unit tests.',
  get_cloning_construct:
    'Session cloning construct detail/GenBank export tool covered by cloning-closed-loop unit tests.',
  open_construct_in_tab:
    'Loads a verified construct into the browser/PlasmidView; covered by cloning-closed-loop unit tests.',
  run_experiment_design_workflow:
    'Unified autonomous experiment design, optimization, and execution workflow covered by autonomous-experiment-design unit tests.',
  optimize_pcr_primers:
    'Closed-loop PCR primer specificity and thermodynamic optimizer covered by autonomous-experiment-design unit tests.',
  optimize_diagnostic_digest:
    'Multi-enzyme and multi-gel diagnostic restriction digest optimizer covered by autonomous-experiment-design unit tests.',
  // Experimental protocol & commercial kit management tools (suppressed in benchmark mode by design).
  list_protocols:
    'Commercial enzyme & reagent kit protocol catalog discovery tool; suppressed in benchmark mode and covered by protocol-manager unit tests.',
  get_protocol:
    'Structured protocol specification loader; suppressed in benchmark mode and covered by protocol-manager unit tests.',
  select_experiment_protocols:
    'Laboratory protocol preset switcher persisting user preferences; suppressed in benchmark mode and covered by protocol-manager unit tests.',
  calculate_protocol_mix:
    'Wet-lab N-reaction Master Mix & stoichiometry calculator; covered by protocol-manager unit tests.',
  save_custom_protocol:
    'User protocol authoring/forking tool writing to userData/protocols; covered by protocol-manager unit tests.',
};

function loadSuites() {
  const sandbox = { window: {}, console };
  vm.createContext(sandbox);

  for (const file of SUITE_FILES) {
    const source = fs.readFileSync(path.join(SUITE_DIR, file), 'utf-8');
    vm.runInContext(source, sandbox, { filename: file });
  }

  return SUITE_CLASSES.map(className => new sandbox.window[className]());
}

function collectExpectedTools(suites) {
  const tools = new Set();

  for (const suite of suites) {
    for (const test of suite.getTests()) {
      const expected = test.expectedResult || {};
      if (expected.tool_name) {
        tools.add(expected.tool_name);
      }
      if (Array.isArray(expected.tool_sequence)) {
        for (const tool of expected.tool_sequence.flat()) {
          tools.add(tool);
        }
      }
    }
  }

  return tools;
}

function parseBuiltInToolNames() {
  const source = fs.readFileSync(path.join(ROOT, 'tools_registry/builtin_tools_integration.js'), 'utf-8');
  return [...source.matchAll(/builtInToolsMap\.set\(['"]([^'"]+)['"]/g)].map(match => match[1]);
}

function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;

  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    const next = line[index + 1];

    if (char === '"' && inQuotes && next === '"') {
      current += '"';
      index++;
    } else if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === ',' && !inQuotes) {
      fields.push(current);
      current = '';
    } else {
      current += char;
    }
  }

  fields.push(current);
  return fields;
}

function parseCsvRows(filePath) {
  const lines = fs.readFileSync(filePath, 'utf-8').trim().split(/\r?\n/);
  const header = parseCsvLine(lines.shift());

  return lines.map(line => {
    const fields = parseCsvLine(line);
    return Object.fromEntries(header.map((column, index) => [column, fields[index]]));
  });
}

describe('benchmark suite coverage', () => {
  it('keeps benchmark test IDs unique within every suite', () => {
    const suites = loadSuites();

    for (const suite of suites) {
      const ids = suite.getTests().map(test => test.id);
      const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);

      expect(duplicates, `${suite.constructor.name} duplicate IDs`).toEqual([]);
    }
  });

  it('covers every built-in tool in benchmark suites unless explicitly exempted', () => {
    const suites = loadSuites();
    const coveredTools = collectExpectedTools(suites);
    const builtInTools = parseBuiltInToolNames();
    const exemptions = new Set(Object.keys(BUILTIN_TOOL_EXEMPTIONS));
    const missing = builtInTools.filter(tool => !coveredTools.has(tool) && !exemptions.has(tool));

    expect(missing).toEqual([]);
    expect(builtInTools.filter(tool => exemptions.has(tool)).sort()).toEqual([...exemptions].sort());
  });

  it('keeps newly added complex workflows in the automatic complex suite', () => {
    const complexSuite = loadSuites().find(suite => suite.constructor.name === 'AutomaticComplexSuite');
    const testsById = new Map(complexSuite.getTests().map(test => [test.id, test]));

    const expectedWorkflows = {
      nav_auto_complex_02: ['highlight_region', 'list_highlights', 'remove_highlight', 'clear_highlights'],
      annotation_auto_complex_02: ['bulk_update_annotations', 'get_annotation_history'],
      task_auto_complex_01: ['add_task', 'list_tasks', 'update_task', 'delete_task'],
      file_auto_complex_02: ['capture_snapshot', 'open_image_file'],
      blast_auto_complex_03: ['blast_create_database', 'blast_validate_database', 'blast_delete_database'],
      blast_auto_complex_04: ['blast_filter_results', 'blast_export_results'],
    };

    for (const [testId, tools] of Object.entries(expectedWorkflows)) {
      const test = testsById.get(testId);
      expect(test, `missing workflow ${testId}`).toBeTruthy();
      expect(test.complexity).toBe('complex');
      expect(test.evaluation).toBe('automatic');
      expect(test.expectedResult.tool_sequence.flat()).toEqual(expect.arrayContaining(tools));
    }
  });

  it('numbers every test by its position in the suite', () => {
    const suites = loadSuites();

    for (const suite of suites) {
      const tests = suite.getTests();
      const numbers = tests.map(test => test.number);

      expect(numbers, `${suite.constructor.name} numbering`).toEqual(tests.map((test, index) => index + 1));
    }
  });

  it('keeps test numbers stable when only a subset of tests is selected', () => {
    const suite = loadSuites().find(candidate => candidate.constructor.name === 'AutomaticSimpleSuite');
    const tests = suite.getTests();
    const selectedIds = [tests[2].id, tests[5].id];
    const selected = tests.filter(test => selectedIds.includes(test.id));

    // A filtered run must still report "#3"/"#6", not "#1"/"#2".
    expect(selected.map(test => test.number)).toEqual([3, 6]);
  });

  it('keeps exported benchmark CSV files synchronized with suite definitions', () => {
    const suites = loadSuites();
    const exportedSuites = [
      ['AutomaticSimpleSuite', 'benchmark_AutomaticSimpleSuite.csv'],
      ['AutomaticComplexSuite', 'benchmark_AutomaticComplexSuite.csv'],
    ];

    for (const [className, csvFile] of exportedSuites) {
      const suite = suites.find(candidate => candidate.constructor.name === className);
      const suiteIds = suite
        .getTests()
        .map(test => test.id)
        .sort();
      const csvRows = parseCsvRows(path.join(BENCHMARK_CSV_DIR, csvFile));
      const csvIds = csvRows.map(row => row['Test ID']).sort();

      expect(csvIds, `${csvFile} IDs`).toEqual(suiteIds);

      // The CSV is how a "#12 failed" report gets traced back to a test definition,
      // so its numbers must be the same ones the benchmark UI shows.
      const csvNumbersById = new Map(csvRows.map(row => [row['Test ID'], Number(row['Test #'])]));
      const mismatched = suite
        .getTests()
        .filter(test => csvNumbersById.get(test.id) !== test.number)
        .map(test => `${test.id}: suite #${test.number} vs CSV #${csvNumbersById.get(test.id)}`);

      expect(mismatched, `${csvFile} numbers`).toEqual([]);
    }
  });
});
