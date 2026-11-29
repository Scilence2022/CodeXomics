'use strict';
// @ts-check

/**
 * Name-based classification of tools that only read genome state.
 *
 * Used where a caller must not change a genome behind another actor's back:
 * `run_on_windows` fans out only read-only tools, and the CLI may not run a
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
  'translate_',
  'reverse_',
  'analyze_',
  'count_',
  'fetch_',
  'view_',
  'describe_',
]);

function isReadOnlyToolName(name) {
  if (typeof name !== 'string' || !name) return false;
  if (MUTATING_TOOL_PATTERN.test(name)) return false;
  return READ_ONLY_TOOL_PREFIXES.some(prefix => name.startsWith(prefix));
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { isReadOnlyToolName, MUTATING_TOOL_PATTERN, READ_ONLY_TOOL_PREFIXES };
}
