'use strict';

// The renderer supplies the loaded registry schema. Main and MCP use the generated snapshot.
function createProjectContract(parameters, artifacts) {
  // A misplaced target must never turn a scoped edit into a whole-project edit
  // or silently fall back to the user's current selection.
  const page = ['offset', 'limit'];
  const files = ['fileIds'];
  const experimentFields = [
    'title',
    'category',
    'objective',
    'results',
    'protocolIds',
    'fileIds',
    'primerIds',
    'strainIds',
    'constructIds',
    'sampleIds',
  ];
  const experimentTarget = ['projectId', 'experimentId', 'experimentVersion'];
  const argumentsByAction = {
    list_experiments: [...page, 'query'],
    experiment_history: page,
    list_experiment_protocols: page,
    create_experiment: experimentFields,
    revise_experiment: experimentFields,
    list_primers: [...page, 'query', 'includeDetails'],
    save_primer: [
      'primerId',
      'name',
      'sequence',
      'purpose',
      'fivePrimeTail',
      'modification',
      'stockLocation',
      'vendor',
      'orderStatus',
      'tags',
      'notes',
      'description',
    ],
    delete_primer: ['primerId'],
    list_primer_pairs: [...page, 'query', 'includeDetails'],
    save_primer_pair: [
      'primerPairId',
      'name',
      'forwardPrimerId',
      'reversePrimerId',
      'targetName',
      'expectedAmpliconBp',
      'purpose',
      'notes',
      'description',
    ],
    delete_primer_pair: ['primerPairId'],
    list_strains: [...page, 'query', 'includeDetails'],
    save_strain: [
      'strainId',
      'name',
      'organism',
      'genotype',
      'resistanceMarkers',
      'parentStrainId',
      'plasmidFileIds',
      'plasmidNotes',
      'stockLocation',
      'storedDate',
      'status',
      'notes',
      'description',
    ],
    delete_strain: ['strainId'],
    list_constructs: [...page, 'query', 'includeDetails'],
    save_construct: [
      'constructId',
      'name',
      'plasmidFileId',
      'backboneFileId',
      'backboneName',
      'assemblyMethod',
      'insertDescription',
      'primerIds',
      'primerPairIds',
      'strainId',
      'verificationStatus',
      'verificationFileIds',
      'notes',
      'description',
    ],
    delete_construct: ['constructId'],
    list_samples: [...page, 'query', 'includeDetails'],
    save_sample: [
      'sampleId',
      'name',
      'sampleType',
      'strainId',
      'organism',
      'condition',
      'replicate',
      'collectionDate',
      'timepoint',
      'fileIds',
      'notes',
      'description',
    ],
    delete_sample: ['sampleId'],
    describe_actions: ['operation', ...page],
    state: page,
    list_projects: page,
    list_recent: page,
    list_folders: page,
    create_project: ['name', 'location', 'description', 'template'],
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
    list_files: [...page, 'folder', 'query', 'scope', 'sortBy', 'sortDirection'],
    find_files: [...page, 'folder', 'query', 'scope', 'sortBy', 'sortDirection'],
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
    preview_file: [...files, 'includeText'],
    open_file: [...files, 'newWindow'],
    open_external: files,
    set_view: [
      'view',
      'sortBy',
      'sortDirection',
      'query',
      'showHiddenFiles',
      'showFileExtensions',
      'sidebar',
      'sidebarWidth',
      'header',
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

  // Keep discovery and preflight validation on the same contract. An omitted
  // fileIds is permitted only where a command can use the live selection.
  const requiredByAction = {
    list_experiments: ['projectId'],
    list_experiment_protocols: ['projectId'],
    experiment_history: ['projectId', 'experimentId'],
    create_experiment: ['projectId', 'title', 'category'],
    revise_experiment: experimentTarget,
    open_experiment: experimentTarget,
    submit_experiment_review: experimentTarget,
    export_experiment_report: experimentTarget,
    list_primers: ['projectId'],
    save_primer: ['projectId', 'name', 'sequence'],
    delete_primer: ['projectId', 'primerId'],
    list_primer_pairs: ['projectId'],
    save_primer_pair: ['projectId', 'name', 'forwardPrimerId', 'reversePrimerId'],
    delete_primer_pair: ['projectId', 'primerPairId'],
    list_strains: ['projectId'],
    save_strain: ['projectId', 'name'],
    delete_strain: ['projectId', 'strainId'],
    list_constructs: ['projectId'],
    save_construct: ['projectId', 'name'],
    delete_construct: ['projectId', 'constructId'],
    list_samples: ['projectId'],
    save_sample: ['projectId', 'name'],
    delete_sample: ['projectId', 'sampleId'],
    create_project: ['name'],
    open_project: ['filePath'],
    select_project: ['projectId'],
    rename_project: ['name'],
    duplicate_project: ['name'],
    delete_project: ['projectId'],
    save_as: ['filePath'],
    export: ['filePath'],
    backup: ['filePath'],
    restore: ['filePath'],
    archive: ['projectId', 'filePath'],
    create_folder: ['name'],
    rename_folder: ['folder', 'name'],
    delete_folder: ['projectId', 'folder'],
    navigate: ['folder'],
    add_files: ['filePaths'],
    find_files: ['query'],
    replace_names: ['query', 'replacement'],
    select_files: files,
    rename_file: ['name'],
    remove_files: ['projectId', 'fileIds'],
    delete_file: ['projectId', 'fileIds'],
    batch_rename: ['pattern'],
    move_files: ['folder'],
    window: ['windowAction'],
    layout: ['layout'],
    launch: ['target'],
    draft_feedback: ['description'],
    draft_issue: ['description'],
  };

  const singleFileActions = new Set([
    'rename_file',
    'duplicate_file',
    'delete_file',
    'preview_file',
    'open_file',
    'open_external',
  ]);

  function fieldForAction(action, key) {
    const field = parameters.properties[key];
    if (key !== 'fileIds') return field;
    if (action === 'save_sample' || action === 'revise_experiment') return field;
    if (!singleFileActions.has(action)) return { ...field, minItems: 1 };
    return {
      ...field,
      minItems: 1,
      maxItems: 1,
      description: `Exactly one ID from list_files for ${action}. Never submit a batch.`,
    };
  }

  function describeProjectActions({ operation, offset = 0, limit = 50 }) {
    const actions = parameters.properties.action.enum;
    if (operation !== undefined && !actions.includes(operation)) throw new Error('Unknown project operation');
    const names = operation ? [operation] : actions;
    const items = names.slice(offset, offset + limit).map(action => {
      const required = requiredByAction[action] || [];
      const optional = [...(argumentsByAction[action] || []), 'projectId'].filter(key => !required.includes(key));
      const result = { action, required, optional };
      if (operation) {
        result.fields = Object.fromEntries([...required, ...optional].map(key => [key, fieldForAction(action, key)]));
      }
      return result;
    });
    return {
      success: true,
      action: 'describe_actions',
      items,
      total: names.length,
      nextOffset: offset + limit < names.length ? offset + limit : null,
    };
  }

  function validationError(message) {
    return Object.assign(new Error(message), {
      errorCode: 'INVALID_PROJECT_INPUT',
      phase: 'input_validation',
      sideEffectsOccurred: false,
    });
  }

  function validateProjectInput(input) {
    if (!input || !Object.hasOwn(input, 'action')) throw validationError('A Project Manager action is required');
    const { action } = input;
    if (!parameters.properties.action.enum.includes(action)) throw validationError('Invalid Project Manager action');
    const cleanupError = artifacts.cleanupInputError(input);
    if (cleanupError) throw validationError(cleanupError);
    const allowed = argumentsByAction[action] || [];
    for (const key of requiredByAction[action] || []) {
      if (
        !Object.hasOwn(input, key) ||
        (key !== 'replacement' && typeof input[key] === 'string' && !input[key].trim())
      ) {
        if (action === 'find_files' && key === 'query') {
          throw validationError(
            'Specify a non-empty query for find_files, or use action="list_files" to list all project files.'
          );
        }
        throw validationError(`Specify ${key} for ${action}`);
      }
    }
    for (const [key, value] of Object.entries(input)) {
      if (!Object.hasOwn(parameters.properties, key)) {
        throw validationError(`Unknown Project Manager parameter: ${key}`);
      }
      if (
        key !== 'action' &&
        key !== 'projectId' &&
        !allowed.includes(key) &&
        !requiredByAction[action]?.includes(key)
      ) {
        throw validationError(key + ' does not apply to ' + action);
      }
      const rule = fieldForAction(action, key);
      if (rule.maxLength && typeof value === 'string' && value.length > rule.maxLength) {
        throw validationError('Exceeded maximum length for ' + key);
      }
      if (key === 'protocolIds' && Array.isArray(value) && new Set(value).size !== value.length) {
        throw validationError('Specify distinct protocolIds');
      }
      if (key === 'fileIds' && Array.isArray(value)) {
        if (rule.maxItems === 1 && value.length !== 1) {
          throw validationError(
            'Specify exactly one file ID in fileIds for ' +
              action +
              '. No files were changed. Review the intended targets before submitting individual actions.'
          );
        }
        if (new Set(value).size !== value.length) throw validationError('Specify distinct fileIds from list_files');
      }
      const clearLinks =
        key === 'fileIds' &&
        (action === 'revise_experiment' ||
          (action === 'save_sample' && typeof input.sampleId === 'string' && input.sampleId.trim().length > 0));
      const valid =
        rule.type === 'array'
          ? Array.isArray(value) &&
            (clearLinks || value.length > 0) &&
            value.every(item => typeof item === 'string' && item.trim())
          : rule.type === 'integer'
            ? Number.isSafeInteger(value) && value >= rule.minimum && (rule.maximum == null || value <= rule.maximum)
            : typeof value === rule.type;
      if (!valid || (rule.enum && !rule.enum.includes(value))) {
        throw validationError(`Invalid Project Manager ${key}`);
      }
    }
  }

  return { describeProjectActions, validateProjectInput };
}

if (typeof module !== 'undefined' && module.exports) {
  const { name, description, parameters } = require('../../tools_registry/generated/tool-registry-manifest.json')
    .toolsByName.manage_project;
  module.exports = {
    projectTool: { name, description, parameters },
    createProjectContract,
    ...createProjectContract(parameters, require('./project-artifacts')),
  };
} else {
  window.createProjectContract = createProjectContract;
}
