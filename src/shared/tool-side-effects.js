'use strict';
// @ts-check

/**
 * Name-based classification of tools that only read genome state.
 *
 * Used where a caller must not change a genome behind another actor's back:
 * `run_on_tabs` fans out only read-only tools, and the CLI may not run a
 * mutating tool while a ChatBox turn is in progress. Unknown names are treated
 * as mutating, so a new tool is guarded until its name says otherwise.
 */

const MUTATING_TOOL_PATTERN =
  /^(add_|create_|delete_|remove_|edit_|update_|set_|save_|write_|modify_|insert_|paste_|copy_|cut_|navigate_|jump_|goto_|go_to_|move_|zoom_|switch_|open_|close_|load_|import_|annotate_|apply_|export_|download_|generate_|design_|run_)/;

const READ_ONLY_TOOL_PREFIXES = Object.freeze([
  'get_',
  'list_',
  'search_',
  'find_',
  'compute_',
  'calculate_',
  'calc_',
  'assess_',
  'translate_',
  'reverse_',
  'analyze_',
  'count_',
  'fetch_',
  'view_',
  'describe_',
]);

// Pure computational or read-only tools whose verb prefix would otherwise not match READ_ONLY_TOOL_PREFIXES.
const READ_ONLY_TOOL_NAMES = Object.freeze(
  new Set([
    'simulate_cloning',
    'verify_cloning_construct',
    'design_and_verify_cloning',
    'optimize_pcr_primers',
    'export_cloning_protocol',
    'read_document',
    'observe_ui',
    'kb_search',
    'kb_get',
    'recall_memory',
    'blast_detect_sequence_type',
    'blast_list_databases',
    'blast_validate_database',
    'blast_get_installation_status',
    'predict_promoter',
    'validate_plugin',
    'compare_genomes',
  ])
);

// Shared by ChatBox intent review and genome-state checks. Only pure reads
// qualify here. Some genome-safe tools above also save artifacts or files.
const EXPLICIT_TOOL_EFFECTS = Object.freeze({
  design_primers: 'read',
  check_primer_dimer: 'read',
  plan_cloning_strategy: 'read',
  design_cloning_primers: 'read',
  design_verification_primers: 'read',
  domesticate_sequence: 'read',
  optimize_diagnostic_digest: 'read',
  // Molecular Actions is a separate reference/workspace UI, not the legacy queue.
  list_action_topics: 'read',
  list_action_reports: 'read',
  list_action_test_runs: 'read',
  open_action_topic: 'ui',
  run_action_safety_test: 'local-audit',
  show_action_list: 'ui',
  action_show_action_list: 'ui',
});

// Explicit non-destructive experiment design, closed-loop optimization, in-silico
// simulation, gel visualization, construct tab, and report tools eligible for the
// review-free Autonomous Design route (`design_auto`). Destructive deletions,
// source-genome edits (`execute_actions`), annotation commits, and manual sign-off
// (`submit_experiment_review`) are deliberately excluded.
const AUTONOMOUS_DESIGN_WORKFLOW_TOOLS = Object.freeze(
  new Set([
    'run_experiment_design_workflow',
    'optimize_pcr_primers',
    'optimize_diagnostic_digest',
    'plan_cloning_strategy',
    'design_cloning_primers',
    'design_verification_primers',
    'domesticate_sequence',
    'simulate_cloning',
    'verify_cloning_construct',
    'design_and_verify_cloning',
    'list_cloning_constructs',
    'get_cloning_construct',
    'open_construct_in_tab',
    'export_cloning_protocol',
    'design_primers',
    'calculate_primer_properties',
    'check_primer_dimer',
    'find_primer_binding_sites',
    'save_primer',
    'add_primer_annotation',
    'list_primers',
    'list_primer_annotations',
    'find_restriction_sites',
    'virtual_digest',
    'list_restriction_enzymes',
    'simulate_gel_electrophoresis',
    'toggle_gel_electrophoresis',
    'open_plasmid_analysis',
    'list_dna_markers',
    'get_dna_marker_info',
    'list_protocols',
    'get_protocol',
    'calculate_protocol_mix',
    'list_skills',
    'get_skill',
    'write_markdown_file',
    'view_markdown_file',
    'read_document',
    'add_task',
    'update_task',
    'list_tasks',
    'clear_tasks',
    'delete_task',
    'clear_completed_tasks',
  ])
);

// Non-destructive additive project-registry actions permitted on the Autonomous
// Design route. Deletions, file moves/renames, and manual review submission stay gated.
const AUTONOMOUS_DESIGN_PROJECT_ACTIONS = Object.freeze(
  new Set(['create_experiment', 'revise_experiment', 'save_primer', 'save_primer_pair', 'save_construct'])
);

function getExplicitToolEffect(name) {
  return Object.hasOwn(EXPLICIT_TOOL_EFFECTS, name) ? EXPLICIT_TOOL_EFFECTS[name] : null;
}

function isReadOnlyToolName(name) {
  if (typeof name !== 'string' || !name) return false;
  const explicit = getExplicitToolEffect(name);
  if (explicit) return explicit === 'read';
  if (READ_ONLY_TOOL_NAMES.has(name)) return true;
  if (MUTATING_TOOL_PATTERN.test(name)) return false;
  return READ_ONLY_TOOL_PREFIXES.some(prefix => name.startsWith(prefix));
}

// Some nominal reads can activate a view or navigate as a side effect.
function isReadOnlyToolCall(name, parameters) {
  if (parameters?.targetViewId !== undefined) return false;
  if (name === 'find_gene_by_name' && parameters?.navigate_to_gene === true) return false;
  return isReadOnlyToolName(name);
}

const BENCHMARK_CONTROL_TOOLS = new Set([
  'open_benchmark',
  'start_benchmark',
  'stop_benchmark',
  'pause_benchmark',
  'resume_benchmark',
  'get_benchmark_results',
  'get_benchmark_status',
  'export_benchmark_results',
]);

function isWorkspaceBenchmark(name) {
  return BENCHMARK_CONTROL_TOOLS.has(name);
}

// Tools whose window-target requirement depends on parameter values (some
// parameter combinations execute locally in the ChatBox or against explicit
// file paths / stored constructs rather than an implicit genome window). Their
// JSON Schema keeps windowId optional in multi-genome mode, while
// requiresWindowTarget() still enforces the exact runtime rule.
const SELF_CONTAINED_DESIGN_TOOLS = Object.freeze(
  new Set([
    'run_experiment_design_workflow',
    'design_and_verify_cloning',
    'optimize_pcr_primers',
    'optimize_diagnostic_digest',
  ])
);

const CONDITIONAL_WINDOW_TARGET_TOOLS = Object.freeze(
  new Set([
    'set_panel_layout',
    'assign_task_to_agent',
    'get_agent_status',
    ...SELF_CONTAINED_DESIGN_TOOLS,
  ])
);

function isSelfContainedDesignWorkflowCall(name, parameters = {}) {
  if (!SELF_CONTAINED_DESIGN_TOOLS.has(name) || !parameters || typeof parameters !== 'object') return false;
  if (parameters.resumeDeliverablesOnly && parameters.constructId) return true;
  if (parameters.baseConstructId) return true;
  if (parameters.constructId && !parameters.chromosome && !parameters.geneName) return true;
  if (parameters.targetSequence && !parameters.chromosome && !parameters.templateChromosome) return true;
  if (parameters.filePath && !parameters.chromosome) return true;
  if (
    typeof parameters.target === 'object' &&
    parameters.target &&
    (parameters.target.filePath || parameters.target.sequence || parameters.target.constructId) &&
    !parameters.chromosome &&
    !parameters.templateChromosome
  ) {
    return true;
  }
  if (
    typeof parameters.construct === 'object' &&
    parameters.construct &&
    (parameters.construct.filePath || parameters.construct.sequence || parameters.construct.constructId)
  ) {
    return true;
  }
  const hasExplicitVector = Boolean(
    parameters.vectorFilePath ||
      (typeof parameters.vector === 'object' &&
        parameters.vector &&
        (parameters.vector.filePath || parameters.vector.sequence || parameters.vector.constructId))
  );
  const hasExplicitInsert = Boolean(
    parameters.insertFilePath ||
      parameters.insertSequence ||
      parameters.spacerSequence ||
      parameters.aaMutation ||
      parameters.mutationSpec ||
      (Array.isArray(parameters.mutations) && parameters.mutations.length > 0) ||
      (Array.isArray(parameters.parts) && parameters.parts.length >= 2) ||
      (Array.isArray(parameters.targets) && parameters.targets.length > 0) ||
      (typeof parameters.insert === 'object' &&
        parameters.insert &&
        (parameters.insert.filePath || parameters.insert.sequence || parameters.insert.constructId))
  );
  return hasExplicitVector && hasExplicitInsert && !parameters.vectorChromosome && !parameters.insertChromosome;
}

// For gateway calls only. Even read-only Actions reports belong to one window.
// The main process evaluates this rule independently against its pinned turn.
function requiresWindowTarget(name, parameters) {
  if (isWorkspaceBenchmark(name)) return false;
  if (isSelfContainedDesignWorkflowCall(name, parameters)) return false;
  return !isReadOnlyToolCall(name, parameters) ||
    name === 'list_action_reports' || name === 'list_action_test_runs' ||
    (name === 'list_action_topics' && parameters?.include_workspace === true);
}

// True when a window-routed tool always requires an explicit windowId in
// multi-genome scope regardless of other parameter values. Used to keep the
// advertised JSON Schema `required` list aligned with runtime enforcement.
function requiresStaticWindowTarget(name) {
  if (CONDITIONAL_WINDOW_TARGET_TOOLS.has(name)) return false;
  return requiresWindowTarget(name, {});
}

// Only metadata reads qualify for unattended queries and automatic retries.
// Keep actions that select files or refresh project state out of this group.
const PROJECT_ACTION_EFFECTS = Object.freeze(Object.fromEntries(Object.entries({
  read: [
    'describe_actions', 'state', 'list_projects', 'list_recent', 'list_folders', 'list_experiments',
    'experiment_history', 'list_experiment_protocols', 'list_files', 'properties', 'statistics', 'check_integrity',
    'list_primers', 'list_primer_pairs', 'list_strains', 'list_constructs', 'list_samples',
  ],
  ui: [
    'open_experiment', 'select_project', 'close_project', 'navigate', 'expand', 'collapse', 'find_files',
    'select_files', 'select_all', 'clear_selection', 'cut', 'copy', 'find_duplicates', 'preview_file',
    'close_preview', 'open_file', 'open_external', 'reveal_folder', 'set_view', 'window', 'layout', 'launch',
    'help', 'draft_feedback', 'draft_issue', 'analyze', 'validate_files',
  ],
  write: [
    'create_experiment', 'revise_experiment', 'submit_experiment_review', 'export_experiment_report',
    'save_primer', 'delete_primer', 'save_primer_pair', 'delete_primer_pair', 'save_strain', 'delete_strain',
    'save_construct', 'delete_construct', 'save_sample', 'delete_sample', 'clear_recent', 'create_project',
    'open_project', 'rename_project', 'duplicate_project', 'delete_project', 'save', 'save_as', 'export',
    'backup', 'restore', 'archive', 'refresh', 'create_folder', 'rename_folder', 'delete_folder', 'add_files',
    'replace_names', 'paste', 'rename_file', 'duplicate_file', 'remove_files', 'delete_file', 'batch_rename',
    'move_files', 'organize_by_type', 'group_by_date', 'clean_empty_folders',
  ],
}).flatMap(([effect, actions]) => actions.map(action => [action, effect]))));

function isReadOnlyProjectAction(parameters) {
  return PROJECT_ACTION_EFFECTS[parameters?.action] === 'read' && !parameters?.includeDetails;
}

function isAutonomousDesignWorkflowCall(name, parameters) {
  if (typeof name !== 'string' || !name) return false;
  if (parameters?.targetViewId !== undefined) return false;
  if (name === 'manage_project') {
    return isReadOnlyProjectAction(parameters) || AUTONOMOUS_DESIGN_PROJECT_ACTIONS.has(parameters?.action);
  }
  return AUTONOMOUS_DESIGN_WORKFLOW_TOOLS.has(name);
}

const toolSideEffects = {
  isWorkspaceBenchmark,
  requiresWindowTarget,
  requiresStaticWindowTarget,
  isReadOnlyToolName,
  getExplicitToolEffect,
  isReadOnlyToolCall,
  isSelfContainedDesignWorkflowCall,
  isAutonomousDesignWorkflowCall,
  MUTATING_TOOL_PATTERN,
  READ_ONLY_TOOL_PREFIXES,
  READ_ONLY_TOOL_NAMES,
  AUTONOMOUS_DESIGN_WORKFLOW_TOOLS,
  AUTONOMOUS_DESIGN_PROJECT_ACTIONS,
  PROJECT_ACTION_EFFECTS,
  isReadOnlyProjectAction,
};
if (typeof window !== 'undefined') window.ToolSideEffects = toolSideEffects;
if (typeof module !== 'undefined' && module.exports) module.exports = toolSideEffects;
