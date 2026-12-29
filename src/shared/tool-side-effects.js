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
  // Molecular Actions is a separate reference/workspace UI, not the legacy queue.
  list_action_topics: 'read',
  list_action_reports: 'read',
  list_action_test_runs: 'read',
  open_action_topic: 'ui',
  run_action_safety_test: 'local-audit',
  show_action_list: 'ui',
  action_show_action_list: 'ui',
});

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
// parameter combinations execute locally in the ChatBox rather than on a
// genome window). Their JSON Schema keeps windowId optional in multi-genome
// mode, while requiresWindowTarget() still enforces the exact runtime rule.
const CONDITIONAL_WINDOW_TARGET_TOOLS = Object.freeze(
  new Set(['set_panel_layout', 'assign_task_to_agent', 'get_agent_status'])
);

// For gateway calls only. Even read-only Actions reports belong to one window.
// The main process evaluates this rule independently against its pinned turn.
function requiresWindowTarget(name, parameters) {
  if (isWorkspaceBenchmark(name)) return false;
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

const toolSideEffects = {
  isWorkspaceBenchmark,
  requiresWindowTarget,
  requiresStaticWindowTarget,
  isReadOnlyToolName,
  getExplicitToolEffect,
  isReadOnlyToolCall,
  MUTATING_TOOL_PATTERN,
  READ_ONLY_TOOL_PREFIXES,
  READ_ONLY_TOOL_NAMES,
  PROJECT_ACTION_EFFECTS,
  isReadOnlyProjectAction,
};
if (typeof window !== 'undefined') window.ToolSideEffects = toolSideEffects;
if (typeof module !== 'undefined' && module.exports) module.exports = toolSideEffects;
