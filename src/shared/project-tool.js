'use strict';

// Both the IPC boundary and MCP use the checked-in snapshot generated from the built-in YAML.
const { name, description, parameters } = require('../../tools_registry/generated/tool-registry-manifest.json')
  .toolsByName.manage_project;

// A misplaced target must never turn a scoped edit into a whole-project edit
// or silently fall back to the user's current selection.
const page = ['offset', 'limit'];
const files = ['fileIds'];
const argumentsByAction = {
  state: page,
  list_projects: page,
  list_recent: page,
  list_folders: page,
  create_project: ['name', 'location', 'description'],
  rename_project: ['name'],
  duplicate_project: ['name'],
  open_project: ['filePath', 'newWindow'],
  restore: ['filePath'],
  save_as: ['filePath'],
  backup: ['filePath'],
  archive: ['filePath'],
  export: ['filePath'],
  create_folder: ['folder', 'name', 'description', 'icon'],
  rename_folder: ['folder', 'name'],
  delete_folder: ['folder'],
  navigate: ['folder'],
  expand: ['folder'],
  collapse: ['folder'],
  reveal_folder: ['folder'],
  add_files: ['filePaths', 'folder', 'handling'],
  list_files: [...page, 'folder', 'query'],
  find_files: [...page, 'folder', 'query'],
  validate_files: page,
  check_integrity: page,
  find_duplicates: page,
  replace_names: ['query', 'replacement'],
  select_files: files,
  cut: files,
  copy: files,
  paste: ['folder'],
  rename_file: ['fileIds', 'name'],
  duplicate_file: files,
  delete_file: files,
  remove_files: files,
  batch_rename: ['fileIds', 'pattern'],
  move_files: ['fileIds', 'folder'],
  preview_file: files,
  open_file: files,
  open_external: files,
  set_view: [
    'view',
    'sortBy',
    'query',
    'showHiddenFiles',
    'showFileExtensions',
    'sidebar',
    'sidebarWidth',
    'header',
    'statistics',
    'details',
    'simpleMode',
    'treeDensity',
  ],
  window: ['windowAction'],
  layout: ['layout'],
  launch: ['target'],
  help: ['topic'],
  draft_issue: ['description'],
  draft_feedback: ['description'],
};

function validateProjectInput(input) {
  if (!input || !Object.hasOwn(input, 'action')) throw new Error('A Project Manager action is required');
  const { action } = input;
  if (!parameters.properties.action.enum.includes(action)) throw new Error('Invalid Project Manager action');
  const allowed = argumentsByAction[action] || [];
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(parameters.properties, key)) throw new Error(`Unknown Project Manager parameter: ${key}`);
    if (key !== 'action' && key !== 'projectId' && !allowed.includes(key)) {
      throw new Error(key + ' does not apply to ' + action);
    }
    const rule = parameters.properties[key];
    const valid =
      rule.type === 'array'
        ? Array.isArray(value) && value.length > 0 && value.every(item => typeof item === 'string' && item.trim())
        : rule.type === 'integer'
          ? Number.isSafeInteger(value) && value >= rule.minimum && (rule.maximum == null || value <= rule.maximum)
          : typeof value === rule.type;
    if (!valid || (rule.enum && !rule.enum.includes(value))) throw new Error(`Invalid Project Manager ${key}`);
  }
}

module.exports = { projectTool: { name, description, parameters }, validateProjectInput };
