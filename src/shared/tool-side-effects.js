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
    'design_primers',
    'check_primer_dimer',
    'plan_cloning_strategy',
    'design_cloning_primers',
    'design_verification_primers',
    'simulate_cloning',
    'verify_cloning_construct',
    'design_and_verify_cloning',
    'domesticate_sequence',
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

// Molecular Actions is a separate reference/workspace UI, not the legacy queue.
const EXPLICIT_TOOL_EFFECTS = Object.freeze({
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

const toolSideEffects = {
  isReadOnlyToolName,
  getExplicitToolEffect,
  isReadOnlyToolCall,
  MUTATING_TOOL_PATTERN,
  READ_ONLY_TOOL_PREFIXES,
  READ_ONLY_TOOL_NAMES,
};
if (typeof window !== 'undefined') window.ToolSideEffects = toolSideEffects;
if (typeof module !== 'undefined' && module.exports) module.exports = toolSideEffects;
