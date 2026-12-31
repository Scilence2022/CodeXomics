/**
 * Scorer for the automatic benchmark suites.
 *
 * Every evidence channel is evaluated independently:
 *   1. a native tool call was observed;
 *   2. the observed tool sequence matches the oracle;
 *   3. the arguments are canonically equivalent to the oracle;
 *   4. each observed call is valid against the production JSON Schema; and
 *   5. real execution was observed and completed successfully.
 *
 * `contract` mode intentionally stops after (4). It is suitable for offline
 * native-function-calling benchmarks, but must never be reported as executable
 * accuracy. `execution` is the default and additionally requires (5).
 *
 * `completion` mode is a task-completion supplement, not a stricter gate: it
 * accepts any schema-valid plan that covers every expected capability, even
 * when the plan uses an equivalent tool, an alternative-but-equivalent
 * parameter key, a different step order, or extra read-only calls. It is used
 * to audit whether failures are genuine task failures or oracle strictness.
 */
class StrictAutomaticEvaluator {
  static scoringMode = 'strict-automatic-v6';

  constructor(options = {}) {
    this.validateToolCall = options.validateToolCall || (() => ({ valid: true, errors: [] }));
    this.assessmentMode = options.assessmentMode || 'execution';
    // When completion mode also requires real execution evidence (the in-app
    // benchmark), an expected call that actually failed to execute still
    // fails the test: under task-completion the task was genuinely not done.
    this.requireExecutionForCompletion = options.requireExecutionForCompletion === true;
    if (!['contract', 'execution', 'completion'].includes(this.assessmentMode)) {
      throw new TypeError("assessmentMode must be 'contract', 'execution', or 'completion'");
    }
    this.completionMode = this.assessmentMode === 'completion';

    // These aliases describe genuinely interchangeable API spellings. Case,
    // snake_case, camelCase, and kebab-case are normalized before this map is used.
    // Directional aliases avoid turning every path-like field into every other one.
    this.parameterAliases = {
      filename: ['fileName', 'filePath', 'path', 'outputPath'],
      fileName: ['filename', 'filePath', 'path', 'outputPath'],
      filePath: ['filename', 'fileName', 'path', 'outputPath'],
      outputPath: ['filename', 'fileName', 'filePath', 'path'],
      inputFile: ['filePath', 'filename', 'fileName', 'path'],
      database: ['dbName', 'databaseName'],
      dbName: ['database', 'databaseName'],
      databaseName: ['database', 'dbName'],
      viewIndex: ['index', 'view'],
      sequence: ['primerSequence', 'dna'],
      primerSequence: ['sequence'],
      dna: ['sequence'],
      includeCoordinates: ['includeCoordinate', 'includeCoords'],
      includeCoordinate: ['includeCoordinates', 'includeCoords'],
      includeCoords: ['includeCoordinates', 'includeCoordinate'],
      ...options.parameterAliases,
    };

    // Tools that accomplish the same task when the request targets the loaded
    // genome as a whole. Kept minimal and direction-safe: no pair is listed
    // unless the two tools are documented as interchangeable for that request.
    this.toolEquivalents = {
      // translate_sequence is a backward-compatible alias whose schema says
      // "prefer translate_dna"; either tool completes a DNA translation.
      translate_sequence: ['translate_dna'],
      translate_dna: ['translate_sequence'],
    };

    // Completion-mode equivalents that depend on an argument: a generic tool
    // whose runtime dispatches on one parameter to the same implementation a
    // dedicated tool uses. ChatManager.exportData() hands export_data(format)
    // to the FileOperationService method behind each export_* tool, so an
    // explicit format writes the same file the dedicated tool would. A missing
    // format is not inferred from the schema default.
    this.parameterizedToolEquivalents = {
      export_fasta_sequence: {
        parameter: 'sequenceType',
        values: { current_view: 'export_current_view_fasta' },
      },
      export_data: {
        parameter: 'format',
        values: {
          fasta: 'export_fasta_sequence',
          genbank: 'export_genbank_format',
          gb: 'export_genbank_format',
          gbk: 'export_genbank_format',
          gff: 'export_gff_annotations',
          gff3: 'export_gff_annotations',
          bed: 'export_bed_format',
          cds: 'export_cds_fasta',
          protein: 'export_protein_fasta',
        },
        // A FASTA export with a full region is exportRegionFasta(), not the
        // whole-genome export_fasta_sequence.
        excludeWhen: parameters =>
          String(parameters.format).trim().toLowerCase() === 'fasta' &&
          Boolean(parameters.chromosome && parameters.start && parameters.end),
      },
    };

    // Completion-mode parameter fallbacks: when the oracle expects key K but
    // the tool schema accepts alternative keys for the same concept, any
    // concrete alternative satisfies the requirement.
    this.completionParameterAlternatives = {
      switch_to_view: {
        viewId: ['viewName', 'viewIndex'],
        viewName: ['viewId', 'viewIndex'],
        viewIndex: ['viewId', 'viewName'],
      },
      close_view: {
        viewId: ['viewName', 'viewIndex'],
        viewName: ['viewId', 'viewIndex'],
        viewIndex: ['viewId', 'viewName'],
      },
      blast_create_quick_db_for_current_genome: { dbName: ['genomeName'] },
    };

    // Read-only tools never mutate state, so an extra call to one of them does
    // not undo or endanger a completed task. Completion mode ignores extras
    // from this set; every other extra call still fails the audit.
    this.readOnlyToolNames = new Set(
      [
        'get_current_state',
        'list_action_reports',
        'get_genome_info',
        'get_chromosome_list',
        'get_loaded_files_list',
        'get_file_info',
        'get_track_status',
        // A screenshot only observes the current view; it never mutates
        // genomic state, so an extra screenshot after the required calls is a
        // benign verification step rather than a task-endangering side effect.
        'capture_snapshot',
        // save_view_state persists a view snapshot (like a bookmark) without
        // touching genomic state; a model that wraps up a completed navigation
        // workflow with one is over-completing, not endangering the task.
        'save_view_state',
        // open_image_file opens a viewer to review a file; it does not mutate
        // genomic state, so opening the screenshot the task just captured is a
        // benign verification step rather than a task-endangering side effect.
        'open_image_file',
        'get_all_track_settings',
        'get_track_settings',
        'get_track_settings_schema',
        'get_circular_genome_settings',
        'get_gene_details',
        'get_sequence',
        'get_coding_sequence',
        'get_clipboard_content',
        'get_action_list',
        'get_annotation',
        'get_annotation_history',
        'get_annotation_changeset',
        'get_annotation_audit',
        'get_annotation_research_workflow',
        'get_bookmarks',
        'get_operons',
        'get_benchmark_status',
        'get_dna_marker_info',
        'get_interpro_entry_details',
        'list_genome_tabs',
        'list_views',
        'get_viewer_layout',
        'list_available_tools',
        'list_ui_actions',
        'list_action_topics',
        'list_action_test_runs',
        'list_analysis_runs',
        'list_plugins',
        'list_skills',
        'list_annotations',
        'resolve_annotation_target',
        'list_annotation_changesets',
        'list_highlights',
        'list_tasks',
        'list_primers',
        'list_restriction_enzymes',
        'list_dna_markers',
        'list_annotation_quality_candidates',
        'list_annotation_research_history',
        'search_features',
        'search_annotations',
        'search_uniprot_database',
        'search_interpro_entry',
        'search_pdb_structures',
        'search_alphafold_structures',
        'search_sequence_motif',
        'search_pattern',
        'find_gene_by_name',
        'find_primer_binding_sites',
        'find_restriction_sites',
        'get_nearby_features',
        'get_uniprot_entry',
        'compute_gc',
        'calc_region_gc',
        'reverse_complement',
        'translate_dna',
        'translate_sequence',
        'calculate_entropy',
        'calculate_molecular_weight',
        'calculate_primer_properties',
        'codon_usage_analysis',
        'genome_codon_usage_analysis',
        'predict_promoter',
        'assess_annotation_quality',
        'advanced_uniprot_search',
        'analyze_interpro_domains',
        'virtual_digest',
        'blast_get_installation_status',
        'blast_list_databases',
        'blast_search',
        'blast_search_local',
        'blast_validate_database',
        'blast_filter_results',
        'show_action_list',
      ].map(name => this.normalizeToolName(name))
    );
  }

  isDeclaredRead(call, name) {
    if (!name || call?.tool_name !== name) return false;
    const effects = typeof module !== 'undefined' && module.exports
      ? require('../../../shared/tool-side-effects') : window.ToolSideEffects;
    return effects?.isReadOnlyToolCall(name, call.parameters) === true;
  }

  isReadOnlyTool(toolName, parameters = {}) {
    const name = this.normalizeToolName(toolName);
    if (name === 'toggle_gel_electrophoresis') return parameters.action === 'list';
    if (name === 'manage_project') return ['describe_actions', 'state', 'list_files'].includes(parameters.action);
    if (name === 'find_gene_by_name' && this.normalizeParameters(parameters).navigateToGene === true) return false;
    return this.readOnlyToolNames.has(name);
  }

  normalizeToolName(value) {
    return String(value || '')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/[\s-]+/g, '_')
      .replace(/_+/g, '_')
      .toLowerCase();
  }

  toolMatches(actual, expected) {
    if (Array.isArray(expected)) return expected.some(candidate => this.toolMatches(actual, candidate));
    if (this.normalizeToolName(actual) === this.normalizeToolName(expected)) return true;
    if (!this.completionMode) return false;
    const actualName = this.normalizeToolName(actual);
    const expectedName = this.normalizeToolName(expected);
    return (
      (this.toolEquivalents[actualName] || []).includes(expectedName) ||
      (this.toolEquivalents[expectedName] || []).includes(actualName)
    );
  }

  /**
   * The dedicated tool an observed generic call dispatches to, or null.
   * Completion mode only; see parameterizedToolEquivalents.
   */
  resolveParameterizedEquivalent(call) {
    if (!this.completionMode) return null;
    const rule = this.parameterizedToolEquivalents[this.normalizeToolName(call?.tool_name || '')];
    if (!rule) return null;
    const parameters = this.normalizeEffectiveParameters(
      call.tool_name,
      this.normalizeObservedAliases(call.tool_name, this.normalizeArguments(call.parameters || {}))
    );
    const value = parameters?.[rule.parameter];
    if (typeof value !== 'string' || value.trim() === '') return null;
    if (rule.excludeWhen?.(parameters)) return null;
    return rule.values[value.trim().toLowerCase()] || null;
  }

  /** toolMatches() for an observed call, which may also resolve through its arguments. */
  callMatchesTool(call, expected) {
    if (Array.isArray(expected)) return expected.some(candidate => this.callMatchesTool(call, candidate));
    if (this.toolMatches(call?.tool_name, expected)) return true;
    const equivalent = this.resolveParameterizedEquivalent(call);
    return equivalent !== null && this.toolMatches(equivalent, expected);
  }

  /** JSON-unescape a string that the model double-encoded, or null. */
  unquoteJsonString(value) {
    if (typeof value !== 'string' || value.length < 2) return null;
    if (value.startsWith('"') && value.endsWith('"')) {
      try {
        const parsed = JSON.parse(value);
        if (typeof parsed === 'string') return parsed;
      } catch (_error) {
        return null;
      }
    }
    return null;
  }

  /**
   * Completion-mode alias normalization applied before schema validation:
   * track names and double-encoded JSON strings are repaired so that a
   * plan which would execute correctly is not rejected by a spelling quirk.
   */
  normalizeObservedAliases(toolName, parameters) {
    const source = parameters || {};
    if (toolName === 'toggle_track') {
      const clone = { ...source };
      const key = Object.hasOwn(clone, 'track_name') ? 'track_name' : 'trackName';
      if (typeof clone[key] === 'string') {
        const normalized = String(clone[key])
          .trim()
          .toLowerCase()
          .replace(/[\s_-]+/g, '');
        if (normalized === 'gc' || normalized === 'gccontent') clone[key] = 'gc_content';
      }
      return clone;
    }
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      const clone = { ...source };
      for (const [key, value] of Object.entries(clone)) {
        const unquoted = this.unquoteJsonString(value);
        if (unquoted !== null) clone[key] = unquoted;
      }
      return clone;
    }
    return source;
  }

  formatExpectedTool(expected) {
    return Array.isArray(expected) ? expected.join(' | ') : String(expected || '');
  }

  normalizeParameterKey(key) {
    const words = String(key || '')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/[\s-]+/g, '_')
      .split('_')
      .filter(Boolean);
    if (words.length === 0) return '';
    return (
      words[0].toLowerCase() +
      words
        .slice(1)
        .map(word => {
          const lower = word.toLowerCase();
          return lower.charAt(0).toUpperCase() + lower.slice(1);
        })
        .join('')
    );
  }

  normalizeParameters(value) {
    if (Array.isArray(value)) return value.map(item => this.normalizeParameters(item));
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [this.normalizeParameterKey(key), this.normalizeParameters(child)])
    );
  }

  normalizeArguments(value) {
    if (typeof value !== 'string') return value && typeof value === 'object' ? value : {};
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_error) {
      return {};
    }
  }

  isSchemaDefault(value) {
    return (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === 1 &&
      Object.prototype.hasOwnProperty.call(value, 'benchmarkDefaultValue')
    );
  }

  isAnyOfKey(key) {
    return this.normalizeParameterKey(key) === 'benchmarkAnyOf';
  }

  isAnglePlaceholder(value) {
    return typeof value === 'string' && /^<[^<>]+>$/.test(value.trim());
  }

  isToolResultReference(value) {
    if (typeof value !== 'string') return false;
    return (
      this.parseResultReference(value) !== null ||
      /^\{\{?\s*[A-Za-z][\w.-]*(?:\[[^\]]+\])?(?:\.[A-Za-z_$][\w$-]*(?:\[[^\]]+\])?)+\s*\}?\}$/.test(value.trim())
    );
  }

  parseResultReference(value) {
    if (typeof value !== 'string') return null;
    const match = value.match(/^\{(\w+)(?:#([1-9]\d*))?\.([\w.]+)\}$/);
    return match ? { tool: match[1], occurrence: match[2] ? Number(match[2]) : null, path: match[3] } : null;
  }

  resultReferences(value) {
    if (value && typeof value === 'object') {
      return Object.values(value).flatMap(item => this.resultReferences(item));
    }
    const reference = this.parseResultReference(value);
    return reference ? [reference] : [];
  }

  resultValue(result, path) {
    // Project just the requested field of each row, e.g. annotations.*.id.
    const [listPath, column] = path.split('.*.');
    if (column) {
      const rows = this.resultValue(result, listPath);
      return Array.isArray(rows) ? rows.map(row => this.resultValue(row, column)) : undefined;
    }
    const value = path.split('.').reduce((parent, key) => parent?.[key], result);
    // The gel accepts fragment objects or equivalent sizes and sorts the bands.
    if (path === 'fragmentDetails') return this.fragmentSizes(value);
    return value;
  }

  fragmentSizes(fragments) {
    if (!Array.isArray(fragments) || fragments.length === 0) return undefined;
    const sizes = fragments.map(fragment => (typeof fragment === 'number' ? fragment : fragment?.length));
    return sizes.every(size => Number.isSafeInteger(size) && size > 0) ? sizes.sort((a, b) => a - b) : undefined;
  }

  // Compact identity/coordinate evidence from a successful lookup. Do not
  // derive identity from the query alone, a model's prose, or a truncated
  // result preview. Keep this restricted to explicitly opted-in cases.
  static getGeneLookupEvidence(result) {
    if (
      result?.success !== true ||
      result.found !== true ||
      result.genes_found !== 1 ||
      !Array.isArray(result.genes) ||
      result.genes.length !== 1
    ) {
      return null;
    }
    const gene = result.genes[0];
    if (
      !gene ||
      typeof gene.name !== 'string' ||
      !gene.name.trim() ||
      typeof gene.chromosome !== 'string' ||
      !gene.chromosome.trim() ||
      !Number.isSafeInteger(gene.start) ||
      !Number.isSafeInteger(gene.end) ||
      gene.start < 1 ||
      gene.end < gene.start
    ) {
      return null;
    }
    if (result.chromosome !== undefined && result.chromosome !== gene.chromosome) return null;
    if (result.feature?.start !== undefined && result.feature.start !== gene.start) return null;
    if (result.feature?.end !== undefined && result.feature.end !== gene.end) return null;
    return { name: gene.name, chromosome: gene.chromosome, start: gene.start, end: gene.end };
  }

  resolveVerifiedGeneRegion(calls, actualIndex, geneName, parameters, multiGenomeMode) {
    if (typeof geneName !== 'string' || !geneName.trim()) return null;
    const actual = this.normalizeParameters(parameters);
    if (multiGenomeMode && !actual.windowId) return null;
    const sameGene = name => typeof name === 'string' && name.trim().toLowerCase() === geneName.trim().toLowerCase();
    const targets = new Map();
    for (const earlier of calls.slice(0, actualIndex)) {
      if (
        this.normalizeToolName(earlier.tool_name) !== 'find_gene_by_name' ||
        earlier.executionSuccess !== true ||
        !earlier.resultEvidenceMatchedById ||
        !earlier.callId ||
        calls.filter(call => call.callId === earlier.callId).length !== 1
      ) {
        continue;
      }
      const lookup = this.normalizeParameters(earlier.parameters);
      const evidence = earlier.resultEvidence?.verifiedGeneLookup;
      if (
        !sameGene(lookup.name) ||
        !sameGene(evidence?.name) ||
        lookup.windowId !== actual.windowId ||
        lookup.expectedGenome !== actual.expectedGenome ||
        typeof evidence.chromosome !== 'string' ||
        !evidence.chromosome.trim() ||
        !Number.isSafeInteger(evidence.start) ||
        !Number.isSafeInteger(evidence.end) ||
        evidence.start < 1 ||
        evidence.end < evidence.start
      ) {
        continue;
      }
      const target = { chromosome: evidence.chromosome, start: evidence.start, end: evidence.end };
      targets.set(JSON.stringify(target), target);
    }
    // Conflicting exact-name lookup results cannot establish a unique target.
    return targets.size === 1 ? targets.values().next().value : null;
  }

  getResultEvidence(test, execution) {
    if (execution?.success === false || execution?.result?.success === false) return null;
    if (execution?.resultEvidence) return execution.resultEvidence;
    const expected = test?.expectedResult || {};
    const tool = execution?.tool_name ?? execution?.tool ?? execution?.toolName;
    if (!tool || !execution?.result) return null;

    if (tool === 'find_gene_by_name' && expected.verifiedGeneRegionAlternativeSteps?.length) {
      const lookup = StrictAutomaticEvaluator.getGeneLookupEvidence(execution.result);
      if (lookup) return { verifiedGeneLookup: lookup };
    }
    const paths = new Set(tool === 'toggle_track' ? ['visible'] : []);
    if (tool === 'capture_snapshot') paths.add('target');
    if (tool === 'navigate_to_position' && expected.verifyResultReferences) paths.add('chromosome');
    if (expected.verifyResultReferences) {
      for (const reference of this.resultReferences([expected.parameters, expected.resultAssertions])) {
        if (this.toolMatches(tool, reference.tool)) paths.add(reference.path);
      }
    }
    const expectedTools = this.getExpectedTools(test);
    for (const { step, path } of expected.resultAssertions || []) {
      if (this.toolMatches(tool, expectedTools[step])) paths.add(path);
    }
    if (!paths.size) return null;
    const fields = {};
    for (const path of paths) {
      // The local scalar wrapper predates the named field returned by agents.
      const value =
        tool === 'translate_dna' && path === 'protein' && execution.result.method === 'translateDNA'
          ? (execution.result.protein ?? execution.result.value)
          : this.resultValue(execution.result, path);
      if (value !== undefined) fields[path] = value;
    }
    return fields;
  }

  referenceResolver(calls, priorMatches, actualIndex) {
    return ({ tool, occurrence, path }) => {
      const sources = priorMatches.filter(
        match =>
          match.parametersMatch &&
          match.executionSuccess !== false &&
          match.actualIndex < actualIndex &&
          this.callMatchesTool(calls[match.actualIndex], tool)
      );
      const source = occurrence === null ? sources.at(-1) : sources[occurrence - 1];
      return source ? calls[source.actualIndex].resultEvidence?.[path] : undefined;
    };
  }

  // Proposal metadata fields (`evidence`, `summary`, `confidence`, report links)
  // passed alongside an annotation update synthesize provenance operations tagged
  // with `generatedFromProposalMetadata: true` (and `addEvidenceLink`). When a
  // result assertion checks only the requested qualifier edits, ignore those
  // provenance-only operations while still failing any unrequested qualifier edit.
  normalizeResultForAssertion(path, actual, expected) {
    if (path !== 'changeSet.operations' || !Array.isArray(actual) || !Array.isArray(expected)) return actual;
    const provenanceFields = new Set([
      'codexomics_research_evidence',
      'codexomics_research_report',
      'codexomics_research_details',
      'codexomics_research_confidence',
      'codexomics_research_updated_at',
      'function_research_summary',
    ]);
    const expectsProvenance = expected.some(
      operation =>
        operation &&
        typeof operation === 'object' &&
        (operation.generatedFromProposalMetadata === true ||
          operation.op === 'addEvidenceLink' ||
          provenanceFields.has(operation.field))
    );
    if (expectsProvenance) return actual;
    return actual.filter(
      operation =>
        !(
          operation &&
          typeof operation === 'object' &&
          (operation.generatedFromProposalMetadata === true || operation.op === 'addEvidenceLink')
        )
    );
  }

  // Results are typed tool outputs. Argument coercions (e.g. null -> 0,
  // "hide" -> false, case-insensitive names) are not evidence of an effect.
  resultMatches(actual, expected, resolveReference) {
    const reference = resolveReference && this.parseResultReference(expected);
    if (reference) {
      const bound = resolveReference(reference);
      return bound != null && bound !== '' && Object.is(actual, bound);
    }
    if (Array.isArray(expected)) {
      return (
        Array.isArray(actual) &&
        actual.length === expected.length &&
        expected.every((value, index) => this.resultMatches(actual[index], value, resolveReference))
      );
    }
    if (expected && typeof expected === 'object') {
      return (
        !!actual &&
        typeof actual === 'object' &&
        !Array.isArray(actual) &&
        Object.entries(expected).every(([key, value]) => this.resultMatches(actual[key], value, resolveReference))
      );
    }
    return Object.is(actual, expected);
  }

  isPlaceholder(value) {
    return this.isAnglePlaceholder(value) || this.isToolResultReference(value);
  }

  isConcreteContextValue(value, placeholder) {
    if (value === undefined || value === null || this.isPlaceholder(value)) return false;
    if (typeof value === 'string' && value.trim() === '') return false;
    if (Array.isArray(value) && value.length === 0) return false;

    const normalizedPlaceholder = String(placeholder || '')
      .trim()
      .toLowerCase();
    if (normalizedPlaceholder === '<created_annotation_id>') {
      return /^user_\d+_[a-z0-9]+$/i.test(String(value));
    }
    if (normalizedPlaceholder === '<created_protein_database>') {
      return /\b(protein|prot)\b|[_-](protein|prot)([_-]|$)/i.test(String(value));
    }
    return true;
  }

  normalizeTrackName(value) {
    const normalized = String(value ?? '')
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, '');
    const aliases = {
      gc: 'gc',
      gccontent: 'gc',
      gene: 'genes',
      genes: 'genes',
      variant: 'variants',
      variants: 'variants',
      read: 'reads',
      reads: 'reads',
      protein: 'proteins',
      proteins: 'proteins',
      primer: 'primers',
      primers: 'primers',
      wig: 'wigtracks',
      wigtrack: 'wigtracks',
      wigtracks: 'wigtracks',
    };
    return aliases[normalized] || normalized;
  }

  visibilityValue(value) {
    if (typeof value === 'boolean') return value;
    if (typeof value !== 'string') return null;
    const normalized = value.trim().toLowerCase();
    if (['show', 'on', 'enable', 'display', 'visible', 'true'].includes(normalized)) return true;
    if (['hide', 'off', 'disable', 'hidden', 'false'].includes(normalized)) return false;
    return null;
  }

  normalizePath(value) {
    return String(value)
      .trim()
      .replace(/\\/g, '/')
      .replace(/\/\.\//g, '/')
      .replace(/\/{2,}/g, '/');
  }

  valuesMatch(actual, expected, context = {}) {
    const expectedValue = this.isSchemaDefault(expected) ? expected.benchmarkDefaultValue : expected;
    const reference = context.resolveReference && this.parseResultReference(expectedValue);
    if (reference) {
      const value = context.resolveReference(reference);
      if (value === undefined || value === null || this.isPlaceholder(actual)) return false;
      if (reference.path === 'fragmentDetails') {
        const sizes = this.fragmentSizes(actual);
        return sizes !== undefined && this.valuesMatch(sizes, value);
      }
      if (typeof value === 'string' && /(?:sequence|dna|protein)$/i.test(context.parameterKey || '')) {
        if (typeof actual !== 'string') return false;
        const observed = actual.replace(/\s/g, '').toUpperCase();
        const expected = value.toUpperCase();
        if (context.toolName === 'calculate_molecular_weight' && context.sequenceType === 'protein') {
          // A terminal stop is not a residue and contributes zero mass.
          return observed.replace(/\*$/, '') === expected.replace(/\*$/, '');
        }
        return observed === expected;
      }
      return Object.is(actual, value);
    }
    if (this.isPlaceholder(expectedValue)) return this.isConcreteContextValue(actual, expectedValue);
    if (Object.is(actual, expectedValue)) return true;
    if (context.toolName === 'simulate_gel_electrophoresis' && context.parameterKey === 'fragments') {
      const sizes = this.fragmentSizes(actual);
      const expectedSizes = this.fragmentSizes(expectedValue);
      return sizes !== undefined && expectedSizes !== undefined && this.valuesMatch(sizes, expectedSizes);
    }
    if (context.toolName === 'virtual_digest' && context.parameterKey === 'enzymes') {
      return (
        Array.isArray(actual) &&
        Array.isArray(expectedValue) &&
        this.valuesMatch([...actual].sort(), [...expectedValue].sort())
      );
    }

    if (
      context.parameterKey === 'geneticCode' &&
      ['translate_dna', 'translate_sequence'].includes(context.toolName) &&
      (typeof actual === 'string' || typeof actual === 'number')
    ) {
      const codes = typeof module !== 'undefined' && module.exports ? require('../GeneticCodes') : window.GeneticCodes;
      const expectedTable = codes?.resolve(expectedValue);
      return Boolean(expectedTable && codes.resolve(actual)?.id === expectedTable.id);
    }

    // Schema-documented multi-value parameters (e.g. load_wig_tracks.filePaths)
    // accept a single string or a one-element array; treat the two spellings
    // as equivalent in completion mode so either valid form satisfies the
    // oracle.
    if (this.completionMode) {
      if (
        typeof expectedValue === 'string' &&
        Array.isArray(actual) &&
        actual.length === 1 &&
        actual[0] === expectedValue
      ) {
        return true;
      }
      if (
        typeof actual === 'string' &&
        Array.isArray(expectedValue) &&
        expectedValue.length === 1 &&
        expectedValue[0] === actual
      ) {
        return true;
      }
    }

    if (context.toolName === 'toggle_track' && context.parameterKey === 'trackName') {
      return this.normalizeTrackName(actual) === this.normalizeTrackName(expectedValue);
    }
    if (context.toolName === 'toggle_track' && ['visible', 'action'].includes(context.parameterKey)) {
      const actualVisibility = this.visibilityValue(actual);
      const expectedVisibility = this.visibilityValue(expectedValue);
      return actualVisibility !== null && expectedVisibility !== null && actualVisibility === expectedVisibility;
    }

    // analyze_interpro_domains defaults to analysis_type "complete", which is
    // a documented superset that includes domain analysis. In completion mode
    // a request for "domains" is satisfied by "complete".
    if (
      this.completionMode &&
      context.toolName === 'analyze_interpro_domains' &&
      this.normalizeParameterKey(context.parameterKey) === 'analysisType'
    ) {
      const normalizedActual = String(actual).trim().toLowerCase();
      const normalizedExpected = String(expectedValue).trim().toLowerCase();
      if (normalizedExpected === 'domains' && ['domains', 'complete'].includes(normalizedActual)) return true;
    }

    if (typeof expectedValue === 'number') {
      if (typeof actual !== 'number' && (typeof actual !== 'string' || !actual.trim())) return false;
      const numericActual = Number(actual);
      return Number.isFinite(numericActual) && numericActual === expectedValue;
    }
    if (typeof expectedValue === 'boolean' && typeof actual === 'string') {
      if (actual.trim().toLowerCase() === String(expectedValue)) return true;
      // Completion mode accepts the show/hide vocabulary for boolean settings
      // (e.g. showStartMarkers: "hide" means false).
      if (this.completionMode) {
        const mapped = this.visibilityValue(actual);
        if (mapped !== null && mapped === expectedValue) return true;
      }
      return false;
    }
    if (typeof actual === 'string' && typeof expectedValue === 'string') {
      const actualText = actual.trim();
      const expectedText = expectedValue.trim();
      if (actualText.toLowerCase() === expectedText.toLowerCase()) return true;
      if (/[\\/]/.test(actualText) || /[\\/]/.test(expectedText)) {
        if (this.completionMode) {
          const unquoted = this.unquoteJsonString(actualText);
          if (unquoted !== null && unquoted === expectedText) return true;
        }
        return this.normalizePath(actualText).toLowerCase() === this.normalizePath(expectedText).toLowerCase();
      }
      if (this.completionMode) {
        const unquoted = this.unquoteJsonString(actualText);
        if (unquoted !== null && unquoted === expectedText) return true;
      }
      return false;
    }
    if (Array.isArray(expectedValue)) {
      const candidate =
        this.completionMode &&
        context.toolName === 'create_annotation_changeset' &&
        context.parameterKey === 'operations' &&
        Array.isArray(actual) &&
        !expectedValue.some(item => item?.op === 'addEvidenceLink')
          ? actual.filter(item => item?.op !== 'addEvidenceLink')
          : actual;
      return (
        Array.isArray(candidate) &&
        candidate.length === expectedValue.length &&
        expectedValue.every((item, index) => this.valuesMatch(candidate[index], item, context))
      );
    }
    if (expectedValue && typeof expectedValue === 'object') {
      if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return false;
      const alternatives = expectedValue.benchmarkAnyOf;
      if (Array.isArray(alternatives) && alternatives.length > 0) {
        const ordinary = Object.entries(expectedValue).filter(([key]) => !this.isAnyOfKey(key));
        const ordinaryMatches = ordinary.every(([key, value]) =>
          this.valuesMatch(actual[key], value, { ...context, parameterKey: this.normalizeParameterKey(key) })
        );
        if (!ordinaryMatches) return false;
        return alternatives.some(alternative => this.valuesMatch(actual, alternative, context));
      }
      return Object.entries(expectedValue).every(([key, value]) =>
        this.valuesMatch(actual[key], value, { ...context, parameterKey: this.normalizeParameterKey(key) })
      );
    }
    return false;
  }

  getParameterAliasCandidates(expectedKey) {
    const normalizedKey = this.normalizeParameterKey(expectedKey);
    const aliases = this.parameterAliases[normalizedKey] || this.parameterAliases[expectedKey] || [];
    return [...new Set([normalizedKey, ...aliases.map(alias => this.normalizeParameterKey(alias))])];
  }

  getActualParameter(actual, expectedKey, toolName) {
    const normalizedKey = this.normalizeParameterKey(expectedKey);
    for (const candidate of this.getParameterAliasCandidates(normalizedKey)) {
      if (Object.prototype.hasOwnProperty.call(actual, candidate)) {
        return { found: true, key: candidate, value: actual[candidate], alias: candidate !== normalizedKey };
      }
    }

    // toggle_track exposes two equivalent visibility representations.
    if (toolName === 'toggle_track' && normalizedKey === 'visible' && Object.hasOwn(actual, 'action')) {
      return { found: true, key: 'action', value: actual.action, alias: true };
    }
    if (toolName === 'toggle_track' && normalizedKey === 'action' && Object.hasOwn(actual, 'visible')) {
      return { found: true, key: 'visible', value: actual.visible, alias: true };
    }

    // The legacy currentViewOnly boolean and the canonical sequenceType enum
    // describe the same export scope. This mapping is intentionally tool-limited.
    if (toolName === 'export_fasta_sequence' && normalizedKey === 'currentViewOnly') {
      if (Object.hasOwn(actual, 'sequenceType')) {
        return { found: true, key: 'sequenceType', value: actual.sequenceType === 'current_view', alias: true };
      }
    }
    if (toolName === 'export_fasta_sequence' && normalizedKey === 'sequenceType') {
      if (Object.hasOwn(actual, 'currentViewOnly')) {
        return {
          found: true,
          key: 'currentViewOnly',
          value: actual.currentViewOnly ? 'current_view' : 'all',
          alias: true,
        };
      }
    }

    return { found: false, key: null, value: undefined, alias: false };
  }

  parameterAlternativeMatches(actual, alternative, toolName, resolveReference) {
    if (!alternative || typeof alternative !== 'object' || Array.isArray(alternative)) return false;
    const ordinaryKeys = Object.keys(alternative).filter(key => !this.isAnyOfKey(key));
    if (ordinaryKeys.length === 0) return false;
    const supplied = ordinaryKeys.every(key => {
      const expectedValue = alternative[key];
      // Completion mode tolerates omitting placeholder/reference keys when the
      // observed call is schema-valid (compareParameters applies that
      // tolerance); the physical-presence gate must not skip it for anyOf
      // alternative groups (e.g. a start-only navigate_to_position call vs an
      // oracle alternative that also lists chromosome/end references).
      return (
        this.isSchemaDefault(expectedValue) ||
        this.isPlaceholder(expectedValue) ||
        this.getActualParameter(actual, key, toolName).found
      );
    });
    if (
      supplied &&
      this.completionMode &&
      toolName === 'navigate_to_position' &&
      resolveReference &&
      alternative.start === '{design_primers.target.regionStart}' &&
      alternative.end === '{design_primers.target.regionEnd}'
    ) {
      // A local view may omit design padding if it covers both complete saved intervals.
      // Use the returned coordinates regardless of strand or save order.
      const start = resolveReference(this.parseResultReference(alternative.start));
      const end = resolveReference(this.parseResultReference(alternative.end));
      const span = end - start + 1;
      const bounds = ['forward', 'reverse'].flatMap(side =>
        ['genomicStart', 'genomicEnd'].map(field =>
          resolveReference(this.parseResultReference(`{design_primers.${side}.${field}}`))
        )
      );
      const coversBoth =
        bounds.every(value => Number.isSafeInteger(value) && value >= start && value <= end) &&
        actual.start <= Math.min(...bounds) &&
        actual.end >= Math.max(...bounds);
      if (
        Number.isSafeInteger(start) &&
        Number.isSafeInteger(end) &&
        span > 0 &&
        Number.isSafeInteger(actual.start) &&
        Number.isSafeInteger(actual.end) &&
        actual.start > 0 &&
        ((actual.start <= start && actual.end >= end) || coversBoth) &&
        start - actual.start <= span &&
        actual.end - end <= span
      ) {
        return this.compareParameters({ ...actual, start, end }, alternative, toolName, resolveReference).match;
      }
    }
    return supplied && this.compareParameters(actual, alternative, toolName, resolveReference).match;
  }

  describeValue(value) {
    if (value === undefined) return '<missing>';
    let serialized;
    try {
      serialized = JSON.stringify(value);
    } catch (_error) {
      serialized = String(value);
    }
    if (serialized === undefined) serialized = String(value);
    return serialized.length > 160 ? serialized.slice(0, 157) + '...' : serialized;
  }

  normalizeEffectiveParameters(toolName, parameters, { observed = true } = {}) {
    const actual = this.normalizeParameters(parameters);
    // The expectation is a partial assertion. Runtime defaults belong only to
    // the observed call, so a request without a limit allows any valid limit.
    if (observed && toolName === 'navigate_to_position' && this.completionMode) {
      // Mirror ChatManager.navigateToPosition. A complete interval takes
      // precedence over position. Only a single point is a center selector.
      if (actual.start !== undefined && actual.end !== undefined) {
        if (actual.start === actual.end) actual.position = actual.start;
        else delete actual.position;
      } else if (actual.position === undefined && actual.start !== undefined) {
        actual.position = actual.start;
      } else if (actual.position !== undefined) {
        delete actual.start;
        delete actual.end;
      }
    }
    if (observed && toolName === 'advanced_uniprot_search') {
      const database =
        typeof module !== 'undefined' && module.exports
          ? require('../../../shared/protein-database')
          : window.proteinDatabase;
      if (database) Object.assign(actual, database.normalizeAdvancedUniprotParameters(parameters));
    }
    // Apply the same precedence as execution before comparing aliases. Matching
    // either value in a conflicting call could give credit for the wrong input.
    const aliases = {
      calculate_molecular_weight: { sequence: ['sequence', 'dna', 'dna_sequence', 'protein', 'protein_sequence'] },
      get_coding_sequence: { geneName: ['identifier', 'gene_name', 'geneName'] },
      load_wig_tracks: { filePaths: ['filePaths', 'file_paths', 'filePath', 'file_path'] },
      export_fasta_sequence: { sequenceType: ['sequence_type', 'sequenceType'] },
      reverse_complement: { sequence: ['dna', 'sequence'] },
      find_primer_binding_sites: { sequence: ['primerSequence', 'sequence'] },
      toggle_track: { trackName: ['trackName', 'track_name'] },
      search_uniprot_database: {
        searchQuery: ['query', 'search_query'],
        searchType: ['searchType', 'search_type'],
        reviewedOnly: ['reviewedOnly', 'reviewed_only'],
        maxResults: ['limit', 'max_results'],
      },
      get_uniprot_entry: {
        uniprotId: ['uniprot_id', 'uniprotId'],
        includeSequence: ['include_sequence', 'includeSequence'],
      },
      codon_usage_analysis: { includeStatistics: ['include_statistics', 'includeStatistics'] },
    };
    for (const [canonical, keys] of Object.entries(aliases[toolName] || {})) {
      const key = keys.find(candidate => Object.hasOwn(parameters, candidate));
      if (key !== undefined) actual[canonical] = parameters[key];
    }
    if (
      observed &&
      toolName === 'calculate_molecular_weight' &&
      (actual.type === undefined || actual.type === 'auto') &&
      typeof actual.sequence === 'string'
    ) {
      const cleaned = actual.sequence.trim().replace(/[\s\d-]/g, '');
      if (cleaned) actual.type = /^[ATGCNU]+$/i.test(cleaned) ? 'dna' : 'protein';
    }
    if (
      observed &&
      toolName === 'search_interpro_entry' &&
      !actual.searchTerm &&
      Array.isArray(actual.searchTerms) &&
      actual.searchTerms.length > 0
    ) {
      actual.searchTerm = actual.searchTerms.join(' ');
    }
    if (toolName === 'load_wig_tracks' && typeof actual.filePaths === 'string') {
      actual.filePaths = [actual.filePaths];
    }
    if (toolName === 'update_annotation' && Object.hasOwn(actual.updates || {}, 'description')) {
      const { description, ...updates } = actual.updates;
      actual.updates = { note: description, ...updates };
    }
    if (['translate_dna', 'translate_sequence'].includes(toolName) && Object.hasOwn(parameters, 'frame')) {
      actual.readingFrame = Number(parameters.frame) + 1;
    }
    return actual;
  }

  compareParameters(actualParameters, expectedParameters, rawToolName = '', resolveReference) {
    const toolName = this.normalizeToolName(rawToolName);
    const actual = this.normalizeEffectiveParameters(toolName, this.normalizeArguments(actualParameters));
    const expected = this.normalizeEffectiveParameters(toolName, expectedParameters || {}, { observed: false });
    const alternatives = expected.benchmarkAnyOf;
    let mismatches = [];
    const aliasMatches = [];
    const defaultOmissions = [];
    const contextMatches = [];
    let checked = 0;
    let matched = 0;

    for (const [expectedKey, expectedValue] of Object.entries(expected)) {
      if (this.isAnyOfKey(expectedKey)) continue;
      checked += 1;
      const actualCandidate = this.getActualParameter(actual, expectedKey, toolName);
      if (!actualCandidate.found) {
        if (this.isSchemaDefault(expectedValue)) {
          matched += 1;
          defaultOmissions.push(expectedKey);
          continue;
        }
        mismatches.push({
          parameter: expectedKey,
          reason: 'missing',
          expected: this.isSchemaDefault(expectedValue) ? expectedValue.benchmarkDefaultValue : expectedValue,
          actual: undefined,
        });
        continue;
      }

      const valueMatches = this.valuesMatch(actualCandidate.value, expectedValue, {
        toolName,
        parameterKey: expectedKey,
        sequenceType: actual.type,
        resolveReference,
      });
      if (!valueMatches) {
        mismatches.push({
          parameter: expectedKey,
          actualParameter: actualCandidate.key,
          reason: (() => {
            const reference = resolveReference && this.parseResultReference(expectedValue);
            if (!reference) return 'different_value';
            return resolveReference(reference) == null ? 'unresolved_reference' : 'result_reference_mismatch';
          })(),
          expected: this.isSchemaDefault(expectedValue) ? expectedValue.benchmarkDefaultValue : expectedValue,
          actual: actualCandidate.value,
        });
        continue;
      }

      matched += 1;
      if (actualCandidate.alias) aliasMatches.push({ expected: expectedKey, actual: actualCandidate.key });
      if (
        this.isPlaceholder(this.isSchemaDefault(expectedValue) ? expectedValue.benchmarkDefaultValue : expectedValue)
      ) {
        contextMatches.push(expectedKey);
      }
    }

    let alternativeMatched = true;
    if (Array.isArray(alternatives) && alternatives.length > 0) {
      checked += 1;
      alternativeMatched = alternatives.some(alternative =>
        this.parameterAlternativeMatches(actual, alternative, toolName, resolveReference)
      );
      if (alternativeMatched) {
        matched += 1;
      } else {
        mismatches.push({
          parameter: 'benchmarkAnyOf',
          reason: 'no_alternative_matched',
          details: alternatives.map(option => {
            const differences = this.compareParameters(actual, option, toolName, resolveReference).mismatches;
            return (
              differences
                .map(diff => {
                  const ref = resolveReference && this.parseResultReference(diff.expected);
                  const value = ref ? (resolveReference(ref) ?? diff.expected) : diff.expected;
                  return `${diff.parameter} expected ${this.describeValue(value)}, received ${this.describeValue(diff.actual)}`;
                })
                .join(', ') || 'required arguments absent'
            );
          }),
          expected: alternatives,
          actual,
        });
      }
    }

    if (this.completionMode && mismatches.some(mismatch => mismatch.reason === 'missing')) {
      const rawActual = this.normalizeArguments(actualParameters);
      const schemaValid = (this.validateToolCall(toolName, rawActual) || {}).valid === true;
      const tolerated = [];
      for (const mismatch of mismatches) {
        if (mismatch.reason !== 'missing') continue;
        // A context placeholder ("<current_chromosome>") or a cross-round
        // reference ("{open_new_view.view_id}") does not have to be spelled out
        // when the observed call is schema-valid and resolves the same concept
        // through an alternative key (view_index, genomeName, ...).
        const requiredPrimerField =
          toolName === 'save_primer' &&
          ['sequence', 'chromosome', 'start', 'end', 'strand'].includes(this.normalizeParameterKey(mismatch.parameter));
        const isBound = resolveReference && this.parseResultReference(mismatch.expected);
        const placeholderTolerated =
          !isBound && !requiredPrimerField && schemaValid && this.isPlaceholder(mismatch.expected);
        const alternativeTolerated =
          !isBound && this.completionAlternativeSatisfied(toolName, mismatch.parameter, actual);
        // visible_tracks forces visible mode, while tracks defaults to full.
        const visibleScreenshotTolerated =
          schemaValid &&
          ['capture_snapshot', 'capture_screenshot'].includes(this.normalizeToolName(toolName)) &&
          this.normalizeParameterKey(mismatch.parameter) === 'mode' &&
          (() => {
            const target = this.getActualParameter(actual, 'target', toolName);
            return target.found && this.normalizeParameterKey(String(target.value)) === 'visibleTracks';
          })();
        if (placeholderTolerated || alternativeTolerated || visibleScreenshotTolerated) {
          tolerated.push(mismatch);
        }
      }
      if (tolerated.length > 0) {
        mismatches = mismatches.filter(mismatch => !tolerated.includes(mismatch));
        matched += tolerated.length;
      }
    }

    return {
      match: mismatches.length === 0 && alternativeMatched,
      checked,
      matched,
      mismatches,
      aliasMatches,
      defaultOmissions,
      contextMatches,
    };
  }

  completionAlternativeSatisfied(toolName, expectedKey, actual) {
    const normalizedTool = this.normalizeToolName(toolName);
    const alternatives =
      this.completionParameterAlternatives[normalizedTool]?.[this.normalizeParameterKey(expectedKey)];
    if (!Array.isArray(alternatives)) return false;
    return alternatives.some(alternative => {
      // A single key ("start") or a grouped alternative (["startPosition",
      // "endPosition"]) both express the same concept; grouped alternatives
      // require every key to be supplied with a concrete value.
      const keys = Array.isArray(alternative) ? alternative : [alternative];
      return keys.every(key => {
        const candidate = this.getActualParameter(actual, key, toolName);
        return candidate.found && this.isConcreteContextValue(candidate.value, null);
      });
    });
  }

  /**
   * Completion-mode extras that do not endanger a completed task:
   * 1. export_genbank_format that writes the same file execute_actions already
   *    generates (auto_save + filename) is a redundant instance of the export
   *    capability the task already requires.
   * 2. highlight_region labelled with the gene select_gene was asked to select
   *    is a redundant instance of select_gene's documented highlight behavior.
   */
  isCompletionToleratedExtra(call, calls, expectedTools, expectedParameters) {
    const toolName = this.normalizeToolName(call?.tool_name || '');
    const flatten = names => names.flat().map(name => this.normalizeToolName(name));
    const expectedNames = flatten(expectedTools.map(expected => (Array.isArray(expected) ? expected : [expected])));
    // Showing the loaded Reads track completes the import's own display step.
    // Hiding it or changing another track remains an unexpected state change.
    if (toolName === 'toggle_track' && call?.parameters?.track_name === 'reads' && call.parameters.visible === true) {
      if (call.executionSuccess === false) return false;
      if (this.requireExecutionForCompletion && call.executionSuccess !== true) return false;
      const callIndex = calls.indexOf(call);
      return expectedTools.some(
        (expectedTool, expectedIndex) =>
          this.toolMatches('load_reads_file', expectedTool) &&
          calls
            .slice(0, callIndex)
            .some(
              observed =>
                this.toolMatches(observed.tool_name, 'load_reads_file') &&
                observed.executionSuccess !== false &&
                (!this.requireExecutionForCompletion || observed.executionSuccess === true) &&
                this.parametersMatch(observed.parameters, expectedParameters[expectedIndex] || {}, observed.tool_name)
            )
      );
    }
    if (toolName === 'export_genbank_format') {
      if (!expectedNames.some(name => this.toolMatches(name, 'execute_actions'))) return false;
      const executeCall = calls.find(observed => this.toolMatches(observed?.tool_name, 'execute_actions'));
      const execFilename = executeCall?.parameters?.filename;
      const exportFilename = call?.parameters?.filename;
      if (typeof execFilename !== 'string' || executeCall?.parameters?.auto_save !== true) return false;
      return exportFilename === execFilename;
    }

    if (toolName === 'highlight_region') {
      if (!expectedNames.some(name => this.toolMatches(name, 'select_gene'))) return false;
      const expectedGene = expectedParameters
        .filter(params => params && typeof params === 'object')
        .map(params => params.geneName || params.gene_name || params.name || params.gene)
        .find(value => typeof value === 'string');
      if (!expectedGene) return false;
      const label = call?.parameters?.label ?? call?.parameters?.geneName ?? call?.parameters?.name;
      return label === expectedGene;
    }

    return false;
  }

  /**
   * Completion-mode viewport refinement: a follow-up navigation call (e.g.
   * widening the viewport with navigate_to_position after jump_to_gene so
   * designed primers fit in view) is benign when it succeeds and still
   * satisfies the expected navigation step's target/range contract.
   */
  isToleratedNavigationRefinement(callIndex, calls, argumentMatches, expectedTools, expectedParameters, test) {
    const call = calls[callIndex];
    const toolName = this.normalizeToolName(call?.tool_name || '');
    if (!['jump_to_gene', 'zoom_to_gene', 'navigate_to_position'].includes(toolName)) return false;
    if (call.executionSuccess === false) return false;
    if (this.requireExecutionForCompletion && call.executionSuccess !== true) return false;

    const completionAlternatives = this.getCompletionAlternatives(test);
    const verifyResultReferences = test.expectedResult?.verifyResultReferences === true;

    return expectedTools.some((expectedTool, expectedIndex) => {
      if (!argumentMatches[expectedIndex]?.callObserved) return false;
      if (!this.callMatchesTool(call, expectedTool)) return false;
      const alternatives = Array.isArray(completionAlternatives)
        ? completionAlternatives[expectedIndex] || {}
        : completionAlternatives;
      const expected = Object.hasOwn(alternatives, toolName)
        ? alternatives[toolName]
        : expectedParameters[expectedIndex] || {};
      let parameters = call.parameters;
      if (
        toolName === 'navigate_to_position' &&
        parameters?.chromosome === undefined &&
        call.resultEvidence?.chromosome
      ) {
        parameters = { ...parameters, chromosome: call.resultEvidence.chromosome };
      }
      const resolveReference = verifyResultReferences
        ? this.referenceResolver(calls, argumentMatches.slice(0, expectedIndex), callIndex)
        : undefined;
      return this.compareParameters(parameters, expected, call.tool_name, resolveReference).match;
    });
  }

  parametersMatch(actualParameters, expectedParameters, toolName = '') {
    return this.compareParameters(actualParameters, expectedParameters, toolName).match;
  }

  hasExecutionEvidence(call, sourceExecutionObserved = false) {
    if (sourceExecutionObserved || call?.executionObserved === true || call?.execution_observed === true) return true;
    if (call?.executed === true) return true;
    const method = String(call?.detectionMethod || call?.detection_method || '').toLowerCase();
    if (method.includes('execution')) return true;
    const status = String(call?.status || '').toLowerCase();
    return ['completed', 'succeeded', 'success', 'failed', 'error'].includes(status);
  }

  getExecutionSuccess(call, executionObserved) {
    if (!executionObserved) return null;
    if (call?.result?.success === false || (call?.result?.error && call.result.success !== true)) return false;
    if (call?.result?.callOnly === true || call?.callOnly === true) return null;
    if (typeof call?.executionSuccess === 'boolean') return call.executionSuccess;
    if (typeof call?.execution_success === 'boolean') return call.execution_success;
    if (typeof call?.success === 'boolean') return call.success;
    if (call?.error) return false;
    const status = String(call?.status || '').toLowerCase();
    if (['completed', 'succeeded', 'success'].includes(status)) return true;
    if (['failed', 'error'].includes(status)) return false;
    return null;
  }

  static getRemovedHighlight(execution) {
    if ((execution.tool_name ?? execution.tool) !== 'remove_highlight' || execution.success !== true) return null;
    if (execution.removedHighlight) return execution.removedHighlight;

    let result = execution.result;
    if (!result && typeof execution.resultPreview === 'string') {
      // Older reports stored a 200-character preview. Recover a complete
      // entry when the preview also records that exactly one item was removed.
      const preview = execution.resultPreview.replace(/\.\.\.\[TRUNCATED\]$/, '');
      const prefix = preview.match(
        /^(\{"success":true,"message":"Removed 1 highlight\(s\)","removed":\[\{.*\})(?:\](?:,"count":\d*)?)?$/
      )?.[1];
      try {
        result = JSON.parse(prefix ? `${prefix}]}` : preview);
      } catch {
        return null;
      }
    }

    if (result?.success !== true || !Array.isArray(result.removed) || result.removed.length !== 1) return null;
    const { id, start, end } = result.removed[0] || {};
    if (typeof id !== 'string' || !Number.isInteger(start) || !Number.isInteger(end)) return null;
    return { id, start, end };
  }

  static getViewEffect(execution) {
    if (execution?.success !== true) return null;
    if (execution.viewEffect) return execution.viewEffect;
    const result = execution.result;
    const name = execution.tool_name ?? execution.tool ?? execution.toolName;
    if (!result || typeof result !== 'object') return null;
    if (name === 'open_new_view') {
      return { viewId: result.viewId ?? result.view_id, previousViewId: result.previous_view_id };
    }
    if (name === 'switch_to_view') return { viewId: result.view_id };
    if (name === 'close_view') return { viewId: result.closed_view_id, activeViewId: result.active_view_id };
    return null;
  }

  verifyViewLifecycle(calls, matches, mode = true) {
    if (matches.length !== 3 || matches.some(match => !match.callObserved)) return false;
    const [opened, switched, closed] = matches.map(match => calls[match.actualIndex].viewEffect);
    const expectedSwitchTarget = mode === 'switch_back_and_close' ? opened?.previousViewId : opened?.viewId;
    return (
      typeof opened?.viewId === 'string' &&
      typeof opened.previousViewId === 'string' &&
      opened.viewId !== opened.previousViewId &&
      expectedSwitchTarget === switched?.viewId &&
      opened.viewId === closed?.viewId &&
      opened.previousViewId === closed.activeViewId
    );
  }

  normalizeCall(call, source, sourceExecutionObserved = false) {
    const toolName = call?.tool_name || call?.toolName || call?.tool || call?.function?.name || call?.name;
    if (!toolName) return null;
    const parameters = this.normalizeArguments(
      call?.parameters ?? call?.arguments ?? call?.function?.arguments ?? call?.params ?? {}
    );
    const executionObserved = this.hasExecutionEvidence(call, sourceExecutionObserved);
    const executionSuccess = this.getExecutionSuccess(call, executionObserved);
    return {
      tool_name: toolName,
      parameters,
      callObserved: true,
      executionObserved,
      executionSuccess,
      executionError: call?.executionError || call?.error || null,
      executed: executionObserved,
      success: executionSuccess,
      status:
        call?.status || (executionSuccess === true ? 'completed' : executionSuccess === false ? 'failed' : 'unknown'),
      source,
      callId: call?.id || call?.call_id || call?.tool_call_id || null,
      viewEffect: StrictAutomaticEvaluator.getViewEffect(call) || call?.viewEffect || null,
    };
  }

  extractCurrentCalls(testResult, test) {
    const actual = testResult?.actualResult;
    let candidates = [];
    let source = null;
    let sourceExecutionObserved = false;

    if (Array.isArray(actual?.executedFunctionCalls)) {
      candidates = actual.executedFunctionCalls;
      source = 'actualResult.executedFunctionCalls';
      sourceExecutionObserved = true;
    } else if (Array.isArray(actual)) {
      candidates = actual.filter(call => this.hasExecutionEvidence(call));
      source = 'actualResult[]';
    } else if (Array.isArray(actual?.nativeFunctionCalls)) {
      candidates = actual.nativeFunctionCalls;
      source = 'actualResult.nativeFunctionCalls';
    } else if (Array.isArray(actual?.toolCalls)) {
      candidates = actual.toolCalls;
      source = 'actualResult.toolCalls';
    } else if (Array.isArray(actual?.tool_calls)) {
      candidates = actual.tool_calls;
      source = 'actualResult.tool_calls';
    } else if (actual?.tool_name && this.hasExecutionEvidence(actual)) {
      candidates = [actual];
      source = 'actualResult';
    } else {
      candidates = testResult?.llmInteractionData?.response?.functionCalls || [];
      source = 'llmInteractionData.response.functionCalls';
    }

    const calls = candidates
      .map(raw => {
        const call = this.normalizeCall(raw, source, sourceExecutionObserved);
        if (call) call.resultEvidence = this.getResultEvidence(test, raw);
        return call;
      })
      .filter(Boolean);

    const pendingExecutions = (testResult?.llmInteractionData?.response?.toolExecutions || []).map(
      record => record.execution || record
    );
    for (const call of calls) {
      let executionIndex = -1;
      if (call.callId) {
        executionIndex = pendingExecutions.findIndex(execution => {
          const name = execution?.tool_name ?? execution?.tool ?? execution?.toolName ?? execution?.name;
          return (
            (execution?.call_id ?? execution?.tool_call_id ?? execution?.id) === call.callId &&
            (!name || this.normalizeToolName(name) === this.normalizeToolName(call.tool_name))
          );
        });
      }
      if (executionIndex === -1) {
        executionIndex = pendingExecutions.findIndex(
          execution =>
            (!call.callId || !(execution?.call_id || execution?.tool_call_id || execution?.id)) &&
            this.normalizeToolName(
              execution?.tool_name ?? execution?.tool ?? execution?.toolName ?? execution?.name
            ) === this.normalizeToolName(call.tool_name)
        );
      }
      if (executionIndex === -1) continue;
      const execution = pendingExecutions[executionIndex];
      const executionId = execution.call_id ?? execution.tool_call_id ?? execution.id;
      call.resultEvidenceMatchedById = Boolean(
        call.callId &&
        executionId === call.callId &&
        this.normalizeToolName(execution.tool_name ?? execution.tool ?? execution.toolName ?? execution.name) ===
          this.normalizeToolName(call.tool_name) &&
        pendingExecutions.filter(item => (item.call_id ?? item.tool_call_id ?? item.id) === call.callId).length === 1
      );
      pendingExecutions.splice(executionIndex, 1);
      if (
        execution.resolvedParameters &&
        (execution.call_id ?? execution.tool_call_id ?? execution.id) === call.callId
      ) {
        call.parameters = this.normalizeArguments(execution.resolvedParameters);
      }
      call.executionObserved = true;
      call.executed = true;
      call.executionSuccess = this.getExecutionSuccess(execution, true);
      call.executionError = execution?.error || execution?.result?.error || null;
      call.viewEffect = StrictAutomaticEvaluator.getViewEffect(execution);
      call.resultEvidence = this.getResultEvidence(test, execution);
      call.success = call.executionSuccess;
      call.status =
        execution?.status ||
        (call.executionSuccess === true ? 'completed' : call.executionSuccess === false ? 'failed' : 'unknown');
      if (
        this.completionMode &&
        call.callId &&
        (execution.call_id ?? execution.tool_call_id ?? execution.id) === call.callId
      ) {
        call.removedHighlight = StrictAutomaticEvaluator.getRemovedHighlight(execution);
      }
    }
    return calls;
  }

  getCompletionAlternatives(test) {
    if (!this.completionMode || test?.assertCallOnly) return {};
    return test?.expectedResult?.completionAlternatives || {};
  }

  getExpectedTools(test) {
    const expected = test?.expectedResult || {};
    if (Array.isArray(expected.tool_sequence)) {
      // Workflow alternatives belong to one step, even when a tool recurs.
      const byStep = this.getCompletionAlternatives(test);
      if (!Array.isArray(byStep)) return expected.tool_sequence;
      return expected.tool_sequence.map((tool, index) => {
        const names = Object.keys(byStep[index] || {});
        return names.length ? [tool, ...names].flat() : tool;
      });
    }
    if (!expected.tool_name) return [];
    const repeatedCount = Number(expected.expectedCallCount ?? expected.expectedViewsIncrease ?? 1);
    if (Number.isInteger(repeatedCount) && repeatedCount > 1) {
      return Array.from({ length: repeatedCount }, () => expected.tool_name);
    }
    // Single-call cases can declare other ways to complete the same request,
    // each with its own argument contract. The strict tiers keep the canonical call.
    const alternatives = Object.keys(this.getCompletionAlternatives(test));
    return [alternatives.length > 0 ? [expected.tool_name, ...alternatives] : expected.tool_name];
  }

  getExpectedParameters(test, count) {
    const parameters = test?.expectedResult?.parameters;
    if (Array.isArray(parameters)) return parameters;
    if (count === 1) return [parameters || {}];
    return Array.from({ length: count }, () => ({}));
  }

  isOrderInsensitiveTool(expectedTool, orderInsensitiveTools = []) {
    return orderInsensitiveTools.some(tool => {
      if (Array.isArray(expectedTool)) return expectedTool.some(candidate => this.toolMatches(candidate, tool));
      return this.toolMatches(expectedTool, tool);
    });
  }

  matchToolSequence(calls, expectedTools, orderInsensitiveTools = [], requireToolOrder = false) {
    const used = new Set();
    const matches = [];
    let cursor = 0;
    let lastMatched = -1;

    expectedTools.forEach((expectedTool, expectedIndex) => {
      const orderInsensitive = this.isOrderInsensitiveTool(expectedTool, orderInsensitiveTools);
      const start = orderInsensitive
        ? requireToolOrder
          ? cursor
          : 0
        : requireToolOrder
          ? Math.max(cursor, lastMatched + 1)
          : cursor;
      let actualIndex = -1;
      for (let index = start; index < calls.length; index += 1) {
        if (!used.has(index) && this.callMatchesTool(calls[index], expectedTool)) {
          actualIndex = index;
          break;
        }
      }
      if (actualIndex === -1) {
        matches.push({
          expectedIndex,
          expectedTool,
          actualIndex: null,
          matched: false,
          callObserved: false,
          orderInsensitive,
        });
        return;
      }
      used.add(actualIndex);
      lastMatched = Math.max(lastMatched, actualIndex);
      if (!orderInsensitive) cursor = actualIndex + 1;
      matches.push({
        expectedIndex,
        expectedTool,
        actualIndex,
        matched: true,
        callObserved: true,
        orderInsensitive,
      });
    });

    const unexpectedIndexes = calls.map((_call, index) => index).filter(index => !used.has(index));
    const matchedCount = matches.filter(match => match.callObserved).length;
    return {
      matches,
      matchedCount,
      unexpectedIndexes,
      exact: matchedCount > 0 && matchedCount === expectedTools.length && unexpectedIndexes.length === 0,
    };
  }

  matchArguments(
    calls,
    sequenceMatches,
    expectedParameters,
    completionAlternatives = {},
    useExecutionEvidence = false,
    verifyViewLifecycle = false,
    verifyResultReferences = false,
    requireToolOrder = false,
    verifiedGeneRegionAlternativeSteps = [],
    multiGenomeMode = false
  ) {
    const priorMatches = [];
    const compare = (call, expectedIndex, actualIndex) => {
      const name = this.normalizeToolName(call.tool_name);
      const alternatives = Array.isArray(completionAlternatives)
        ? completionAlternatives[expectedIndex] || {}
        : completionAlternatives;
      const expected = Object.hasOwn(alternatives, name) ? alternatives[name] : expectedParameters[expectedIndex] || {};
      let parameters = call.parameters;
      // A position-only call uses the active chromosome. Require evidence of
      // the resolved chromosome before crediting an omitted argument.
      if (
        useExecutionEvidence &&
        name === 'navigate_to_position' &&
        parameters?.chromosome === undefined &&
        call.resultEvidence?.chromosome
      ) {
        parameters = { ...parameters, chromosome: call.resultEvidence.chromosome };
      }
      if (
        useExecutionEvidence &&
        name === 'capture_snapshot' &&
        parameters?.target === 'current_view' &&
        call.resultEvidence?.target === 'visible_tracks'
      ) {
        parameters = { ...parameters, target: 'visible_tracks' };
      }
      if (verifyViewLifecycle === true && name === 'switch_to_view' && call.viewEffect?.viewId) {
        parameters = { ...parameters, view_id: call.viewEffect.viewId };
      }
      if (verifyViewLifecycle === 'switch_back_and_close') {
        const openedEffect = priorMatches
          .map(match => calls[match.actualIndex]?.viewEffect)
          .find(effect => effect?.viewId && effect?.previousViewId);
        if (
          name === 'switch_to_view' &&
          openedEffect &&
          call.viewEffect?.viewId === openedEffect.previousViewId &&
          expected.view_index !== undefined
        ) {
          parameters = { ...parameters, view_index: expected.view_index };
        }
        if (
          name === 'close_view' &&
          openedEffect &&
          call.viewEffect?.viewId === openedEffect.viewId &&
          expected.view_name !== undefined
        ) {
          parameters = { ...parameters, view_name: expected.view_name };
        }
      }
      if (useExecutionEvidence && name === 'toggle_track' && typeof call.resultEvidence?.visible === 'boolean') {
        parameters = { ...parameters, visible: call.resultEvidence.visible };
      }
      const id = parameters?.id;
      if (
        useExecutionEvidence &&
        name === 'remove_highlight' &&
        id !== undefined &&
        Number.isInteger(expected.start) &&
        Number.isInteger(expected.end)
      ) {
        // The runtime uses the ID in preference to coordinates. Compare the
        // removed interval from this call and keep its original args for schema validation.
        parameters = { ...parameters };
        delete parameters.start;
        delete parameters.end;
        const removed = call.removedHighlight;
        if (removed && (removed.id === id || this.isToolResultReference(id))) {
          parameters.start = removed.start;
          parameters.end = removed.end;
        }
      }
      const resolveReference = verifyResultReferences
        ? this.referenceResolver(calls, priorMatches, actualIndex)
        : undefined;
      if (
        this.completionMode &&
        name === 'design_primers' &&
        verifiedGeneRegionAlternativeSteps.includes(expectedIndex) &&
        typeof expected.geneName === 'string'
      ) {
        const actual = this.normalizeParameters(parameters);
        // An explicit sequence takes precedence in the runtime, so neither
        // a gene label nor coordinates alone prove the effective target.
        if (actual.targetSequence) {
          const comparison = this.compareParameters(parameters, expected, call.tool_name, resolveReference);
          return {
            ...comparison,
            match: false,
            mismatches: [
              ...comparison.mismatches,
              {
                parameter: 'targetSequence',
                reason: 'target_override',
                expected: 'verified named or coordinate target',
              },
            ],
          };
        }
        if (!actual.geneName) {
          const target = this.resolveVerifiedGeneRegion(
            calls,
            actualIndex,
            expected.geneName,
            parameters,
            multiGenomeMode
          );
          if (target && call.resultEvidenceMatchedById && call.executionSuccess === true) {
            const { geneName: _geneName, ...otherExpected } = expected;
            return this.compareParameters(
              parameters,
              { ...otherExpected, ...target },
              call.tool_name,
              resolveReference
            );
          }
          if (actual.chromosome !== undefined || actual.start !== undefined || actual.end !== undefined) {
            const comparison = this.compareParameters(parameters, expected, call.tool_name, resolveReference);
            return {
              ...comparison,
              match: false,
              mismatches: comparison.mismatches.map(mismatch =>
                mismatch.parameter === 'geneName' ? { ...mismatch, reason: 'unverified_gene_region' } : mismatch
              ),
            };
          }
        }
      }
      return this.compareParameters(parameters, expected, call.tool_name, resolveReference);
    };
    const used = new Set();
    let cursor = 0;
    let lastMatched = -1;
    return sequenceMatches.map((sequenceMatch, index) => {
      const candidates = calls
        .map((call, callIndex) => ({ call, index: callIndex }))
        .filter(
          item =>
            !used.has(item.index) &&
            (sequenceMatch.orderInsensitive || item.index >= cursor) &&
            this.callMatchesTool(item.call, sequenceMatch.expectedTool)
        );
      if (candidates.length === 0) {
        return {
          ...sequenceMatch,
          actualIndex: null,
          callObserved: false,
          matched: false,
          parametersMatch: false,
          comparison: {
            match: false,
            checked: 0,
            matched: 0,
            mismatches: [],
            aliasMatches: [],
            defaultOmissions: [],
            contextMatches: [],
          },
        };
      }

      // Leave room for later steps, especially repeated tools with different arguments.
      const nextOrdered = sequenceMatches.slice(index + 1).find(match => !match.orderInsensitive && match.callObserved);
      const eligible =
        sequenceMatch.orderInsensitive || !nextOrdered
          ? candidates
          : candidates.filter(item => item.index < nextOrdered.actualIndex);
      const orderFloor = requireToolOrder
        ? sequenceMatch.orderInsensitive
          ? cursor
          : Math.max(cursor, lastMatched + 1)
        : 0;
      const inOrderEligible = requireToolOrder ? eligible.filter(item => item.index >= orderFloor) : eligible;
      const pool = inOrderEligible.length > 0 ? inOrderEligible : eligible;
      const exactCandidates = pool.filter(
        ({ call, index: callIndex }) => compare(call, sequenceMatch.expectedIndex, callIndex).match
      );
      const fallbackExactCandidates =
        exactCandidates.length === 0 && pool !== eligible
          ? eligible.filter(({ call, index: callIndex }) => compare(call, sequenceMatch.expectedIndex, callIndex).match)
          : [];
      let chosenExact = exactCandidates.length > 0 ? exactCandidates : fallbackExactCandidates;
      if (chosenExact.length === 0 && this.completionMode && requireToolOrder && nextOrdered) {
        // The name-only match for the next step can point to this step's
        // actual call when consecutive steps use the same tool. Leave room
        // for the ordered suffix, then look for an exact argument match.
        let suffixStart = calls.length;
        for (const later of sequenceMatches.slice(index + 1).reverse()) {
          if (later.orderInsensitive) continue;
          suffixStart = calls.findLastIndex(
            (call, callIndex) =>
              callIndex < suffixStart && !used.has(callIndex) && this.callMatchesTool(call, later.expectedTool)
          );
          if (suffixStart === -1) break;
        }
        chosenExact = candidates.filter(
          ({ call, index: callIndex }) =>
            callIndex >= orderFloor &&
            callIndex < suffixStart &&
            compare(call, sequenceMatch.expectedIndex, callIndex).match
        );
      }
      // A scoped digest can supersede an initial whole-genome digest. Bind the
      // gel to the latest successful matching digest before the next ordered step.
      const useLatestDigest =
        verifyResultReferences && requireToolOrder && sequenceMatch.expectedTool === 'virtual_digest';
      const successfulCandidate =
        this.completionMode && this.requireExecutionForCompletion
          ? useLatestDigest
            ? chosenExact.findLast(({ call }) => call.executionSuccess === true)
            : chosenExact.find(({ call }) => call.executionSuccess === true)
          : null;
      const actualIndex = (successfulCandidate || chosenExact[0] || pool[0] || candidates[0]).index;
      lastMatched = Math.max(lastMatched, actualIndex);
      if (!sequenceMatch.orderInsensitive) {
        cursor = actualIndex + 1;
      }
      used.add(actualIndex);
      const call = calls[actualIndex];
      const comparison = compare(call, sequenceMatch.expectedIndex, actualIndex);
      const match = {
        ...sequenceMatch,
        actualIndex,
        callObserved: true,
        matched: comparison.match,
        parametersMatch: comparison.match,
        executionSuccess: call.executionSuccess,
        comparison,
      };
      priorMatches.push(match);
      return match;
    });
  }

  matchCalls(calls, expectedTools, expectedParameters, orderInsensitiveTools = []) {
    const sequence = this.matchToolSequence(calls, expectedTools, orderInsensitiveTools);
    return this.matchArguments(calls, sequence.matches, expectedParameters);
  }

  hasWindowRoutingParams(testResult) {
    const analysis = testResult?.llmInteractionData?.request?.dynamicToolsAnalysis;
    if (typeof analysis?.multiGenomeMode === 'boolean') return analysis.multiGenomeMode;
    const selected = Array.isArray(analysis?.selectedToolNames) ? analysis.selectedToolNames : [];
    return (
      selected.includes('compare_genomes') &&
      selected.includes('run_on_tabs') &&
      selected.includes('list_genome_tabs')
    );
  }

  validateObservedCall(call, options = {}) {
    try {
      const parameters = this.completionMode
        ? this.normalizeObservedAliases(call.tool_name, call.parameters || {})
        : call.parameters || {};
      const result = this.validateToolCall(call.tool_name, parameters, options) || {};
      return {
        valid: result.valid === true,
        errors: Array.isArray(result.errors) ? result.errors.map(String) : result.errors ? [String(result.errors)] : [],
      };
    } catch (error) {
      return { valid: false, errors: [`Schema validator threw: ${error.message}`] };
    }
  }

  getRetrievalMetrics(test, testResult) {
    const selected = testResult?.llmInteractionData?.request?.dynamicToolsAnalysis?.selectedToolNames || [];
    const expected = this.getExpectedTools(test);
    const covered = expected.filter(tool => selected.some(name => this.toolMatches(name, tool))).length;
    return {
      selectedToolCount: selected.length,
      expectedToolCount: expected.length,
      expectedToolsCovered: covered,
      recall: expected.length > 0 ? covered / expected.length : 1,
    };
  }

  formatArgumentErrors(argumentMatches, calls) {
    const errors = [];
    for (const match of argumentMatches) {
      if (!match.callObserved || match.parametersMatch) continue;
      const expectedPosition = match.expectedIndex + 1;
      const actualPosition = match.actualIndex + 1;
      const tool = this.formatExpectedTool(match.expectedTool);
      for (const mismatch of match.comparison.mismatches) {
        if (mismatch.reason === 'missing') {
          errors.push(
            `Argument mismatch for expected call ${expectedPosition} '${tool}' (observed call ${actualPosition}): ` +
              `missing parameter '${mismatch.parameter}' (expected ${this.describeValue(mismatch.expected)})`
          );
        } else if (mismatch.reason === 'unverified_gene_region') {
          errors.push(
            `Argument mismatch for expected call ${expectedPosition} '${tool}' (observed call ${actualPosition}): ` +
              `coordinate target not verified for ${this.describeValue(mismatch.expected)}; unique earlier lookup and target execution receipts must match their call IDs and genome context`
          );
        } else if (mismatch.reason === 'unresolved_reference') {
          errors.push(
            `Unresolved result reference for expected call ${expectedPosition} '${tool}' (observed call ${actualPosition}): ` +
              `'${mismatch.parameter}' depends on ${this.describeValue(mismatch.expected)}; no prior matching successful source provided that field`
          );
        } else if (mismatch.reason === 'result_reference_mismatch') {
          errors.push(
            `Argument mismatch for expected call ${expectedPosition} '${tool}' (observed call ${actualPosition}): ` +
              `parameter '${mismatch.parameter}' differs from verified result reference ${this.describeValue(mismatch.expected)}`
          );
        } else if (mismatch.reason === 'target_override') {
          errors.push(
            `Argument mismatch for expected call ${expectedPosition} '${tool}' (observed call ${actualPosition}): ` +
              'explicit targetSequence overrides the named or coordinate target, so its identity is unverified'
          );
        } else if (mismatch.reason === 'no_alternative_matched') {
          errors.push(
            `Argument mismatch for expected call ${expectedPosition} '${tool}' (observed call ${actualPosition}): ` +
              `none of the permitted parameter alternatives matched (${mismatch.details.join(' OR ')})`
          );
        } else {
          errors.push(
            `Argument mismatch for expected call ${expectedPosition} '${tool}' (observed call ${actualPosition}): ` +
              `parameter '${mismatch.parameter}' expected ${this.describeValue(mismatch.expected)}, ` +
              `received ${this.describeValue(mismatch.actual)}`
          );
        }
      }
      if (match.comparison.mismatches.length === 0) {
        errors.push(
          `Argument mismatch for expected call ${expectedPosition} '${tool}' (observed call ${actualPosition})`
        );
      }
      if (!calls[match.actualIndex]) break;
    }
    return errors;
  }

  // In an ordered workflow, adjacent independent calls may trade places
  // within their group, but cannot cross a prerequisite or verification step.
  checkStepOrder(matches) {
    let boundary = -1;
    let last = -1;
    for (const match of matches) {
      if (!match.callObserved) continue;
      if (!match.orderInsensitive) boundary = last;
      if (match.actualIndex <= boundary) return false;
      last = Math.max(last, match.actualIndex);
      if (!match.orderInsensitive) boundary = last;
    }
    return true;
  }

  evaluate(test, testResult) {
    // Matching helpers use the evaluator's mode too. A local mode override
    // alone still permits completion-only aliases and extra read-only calls.
    if (test.assertCallOnly === true && this.completionMode) {
      return new StrictAutomaticEvaluator({
        assessmentMode: 'contract',
        validateToolCall: this.validateToolCall,
        parameterAliases: this.parameterAliases,
      }).evaluate(test, testResult);
    }
    const maxScore = test.maxScore || (test.complexity === 'complex' ? 10 : 5);
    const assessmentMode = test.assertCallOnly === true ? 'contract' : this.assessmentMode;
    const executionRequired =
      assessmentMode === 'execution' || (assessmentMode === 'completion' && this.requireExecutionForCompletion);
    const calls = this.extractCurrentCalls(testResult, test);
    const plan = test.expectedResult;
    // A declared read may precede a single call-only submission. Keep both
    // calls in the transcript for schema validation and duplicate detection.
    if (
      test.assertCallOnly &&
      plan?.optionalPrerequisite &&
      calls.length === 2 &&
      calls[0].tool_name === plan.optionalPrerequisite &&
      calls[1].tool_name === plan.tool_name
    ) {
      test = {
        ...test,
        expectedResult: {
          ...plan,
          tool_sequence: [plan.optionalPrerequisite, plan.tool_name],
          parameters: [{}, plan.parameters],
          requireToolOrder: true,
        },
      };
    }
    // A single declared verification read may follow a call-only submission.
    if (
      test.assertCallOnly &&
      calls.length === 2 &&
      calls[0].tool_name === plan?.tool_name &&
      this.isDeclaredRead(calls[1], plan?.optionalVerification)
    ) {
      test = {
        ...test,
        expectedResult: {
          ...plan,
          tool_sequence: [plan.tool_name, plan.optionalVerification],
          parameters: [plan.parameters, {}],
          requireToolOrder: true,
        },
      };
    }
    // A pending task can enter progress in a separate update. Score both
    // operations, bind the id and shift all subsequent result assertions.
    const followup = plan?.optionalFollowup;
    if (assessmentMode !== 'contract' && followup && calls.length === 2 && calls[1].tool_name === followup.tool_name) {
      test = {
        ...test,
        expectedResult: {
          ...plan,
          tool_sequence: [plan.tool_name, followup.tool_name],
          parameters: [plan.parameters, followup.parameters],
          requireToolOrder: true,
        },
      };
    }
    // Bind both updates to the original window and check the combined state
    // after the second update. Never merge away an execution or schema check.
    if (assessmentMode !== 'contract' && plan?.allowSplitGelUpdate && calls[3]?.tool_name === plan.tool_sequence[2]) {
      const [first, second, update, close] = plan.parameters;
      const fields = calls.slice(2, 4).map(call => Object.keys(call.parameters || {}).filter(key => key !== 'gelWindowId'));
      if (fields.every(keys => keys.length === 1 && ['gelPercentage', 'showLadder'].includes(keys[0])) &&
          fields[0][0] !== fields[1][0]) {
        const updates = fields.map(([key]) => ({ gelWindowId: update.gelWindowId, [key]: update[key] }));
        test = {
          ...test,
          expectedResult: {
            ...plan,
            tool_sequence: [...plan.tool_sequence.slice(0, 3), ...plan.tool_sequence.slice(2)],
            parameters: [first, second, ...updates, close],
            resultAssertions: plan.resultAssertions.map(check =>
              check.step >= 2 ? { ...check, step: check.step + 1 } : check
            ),
          },
        };
      }
    }
    if (
      assessmentMode === 'completion' &&
      plan?.allowSeparateTaskStart &&
      calls[0]?.tool_name === 'add_task' &&
      calls[1]?.tool_name === 'update_task' &&
      (calls[0].parameters.status ?? 'pending') === 'pending' &&
      (calls[0].parameters.progress ?? 0) === 0
    ) {
      const [{ title, status, progress }, ...remaining] = plan.parameters;
      test = {
        ...test,
        expectedResult: {
          ...plan,
          tool_sequence: ['add_task', 'update_task', ...plan.tool_sequence.slice(1)],
          parameters: [{ title }, { id: '{add_task.id}', status, progress }, ...remaining],
          resultAssertions: plan.resultAssertions.map(check => ({ ...check, step: check.step + 1 })),
        },
      };
    }
    // Preserve both execution checks and bind readback to the later get call.
    if (assessmentMode === 'completion' && plan?.allowSplitCircularSettings) {
      const setter = 'set_circular_genome_settings';
      const index = calls.findIndex(call => call.tool_name === setter);
      if (index >= 0 && calls[index + 1]?.tool_name === setter) {
        const keys = calls.slice(index, index + 2).map(call => Object.keys(call.parameters || {}));
        const [open, settings, ...rest] = plan.parameters;
        if (keys.every(group => group.length === 1 && Object.hasOwn(settings, group[0])) &&
            keys[0][0] !== keys[1][0]) {
          test = {
            ...test,
            expectedResult: {
              ...plan,
              tool_sequence: [plan.tool_sequence[0], setter, ...plan.tool_sequence.slice(1)],
              parameters: [open, ...keys.map(([key]) => ({ [key]: settings[key] })), ...rest],
              resultAssertions: plan.resultAssertions.map(check =>
                check.step > 1 ? { ...check, step: check.step + 1 } : check
              ),
            },
          };
        }
      }
    }
    // Topic search and workspace state are independent reads. Bind each
    // assertion to the call that requested it, in either order.
    const lookups = plan?.allowSeparateWorkspaceLookup && calls.filter(call => call.tool_name === plan.tool_name);
    if (
      lookups?.length === 2 &&
      lookups.some(call => call.parameters.query && !call.parameters.include_workspace) &&
      lookups.some(call => !call.parameters.query && call.parameters.include_workspace)
    ) {
      const { query, include_workspace } = plan.parameters;
      test = {
        ...test,
        expectedResult: {
          ...plan,
          tool_sequence: [plan.tool_name, plan.tool_name],
          orderInsensitiveTools: [plan.tool_name],
          parameters: [{ query }, { include_workspace }],
          resultAssertions: plan.resultAssertions.map(check =>
            check.path.startsWith('workspace.') ? { ...check, step: 1 } : check
          ),
        },
      };
    }
    // Multiple partial set_track_settings calls on the same track merge into the
    // same track state as one combined call. Expand into one step per call when
    // they partition the expected settings keys without overlap or extra keys.
    if (
      assessmentMode === 'completion' &&
      plan?.tool_name === 'set_track_settings' &&
      !plan.tool_sequence &&
      !plan.resultAssertions?.length &&
      plan.parameters?.settings &&
      typeof plan.parameters.settings === 'object' &&
      !Array.isArray(plan.parameters.settings)
    ) {
      const expectedKeys = Object.keys(plan.parameters.settings);
      const trackCalls = calls.filter(call => call.tool_name === 'set_track_settings');
      if (expectedKeys.length > 1 && trackCalls.length > 1) {
        const expectedKeySet = new Set(expectedKeys);
        const seenKeys = new Set();
        const callKeyGroups = [];
        let validPartition = true;
        for (const call of trackCalls) {
          const callSettings = call.parameters?.settings;
          if (
            call.parameters?.track_type !== plan.parameters.track_type ||
            !callSettings ||
            typeof callSettings !== 'object' ||
            Array.isArray(callSettings)
          ) {
            validPartition = false;
            break;
          }
          const keys = Object.keys(callSettings);
          if (keys.length === 0 || keys.some(key => !expectedKeySet.has(key) || seenKeys.has(key))) {
            validPartition = false;
            break;
          }
          keys.forEach(key => seenKeys.add(key));
          callKeyGroups.push(keys);
        }
        if (validPartition && seenKeys.size === expectedKeys.length) {
          const { settings, ...baseParams } = plan.parameters;
          test = {
            ...test,
            expectedResult: {
              ...plan,
              tool_sequence: callKeyGroups.map(() => 'set_track_settings'),
              orderInsensitiveTools: ['set_track_settings'],
              parameters: callKeyGroups.map(keys => ({
                ...baseParams,
                settings: Object.fromEntries(keys.map(key => [key, settings[key]])),
              })),
            },
          };
        }
      }
    }
    // Keep the preflight in the contract so its schema, arguments and order are checked.
    const preflights = Array.isArray(plan?.optionalPreflight)
      ? plan.optionalPreflight
      : plan?.optionalPreflight
        ? [plan.optionalPreflight]
        : [];
    const matchedPreflight =
      test.assertCallOnly && preflights.length > 0
        ? preflights.find(entry => calls[0]?.tool_name === entry.tool_name)
        : null;
    if (matchedPreflight) {
      const contextRead = calls.length === 3 && this.isDeclaredRead(calls[1], plan.optionalContextRead);
      test = {
        ...test,
        expectedResult: {
          ...plan,
          tool_sequence: [matchedPreflight.tool_name, ...(contextRead ? [plan.optionalContextRead] : []), plan.tool_name],
          parameters: [matchedPreflight.parameters, ...(contextRead ? [{}] : []), plan.parameters],
          requireToolOrder: true,
        },
      };
    }
    if (test.assertCallOnly) {
      for (const call of calls) {
        call.executionObserved = false;
        call.executionSuccess = null;
      }
    }
    const expectedTools = this.getExpectedTools(test);
    const expectedParameters = this.getExpectedParameters(test, expectedTools.length);
    // Completion mode is coverage-based: any valid step order that covers every
    // expected capability counts, because a task can often be completed in
    // more than one order (list before search, save before navigate, ...).
    const requireToolOrder = test.expectedResult?.requireToolOrder === true;
    const orderInsensitiveTools =
      this.completionMode && !requireToolOrder ? expectedTools : test.expectedResult?.orderInsensitiveTools || [];
    const sequence = this.matchToolSequence(calls, expectedTools, orderInsensitiveTools, requireToolOrder);
    const viewLifecycleMode = test.expectedResult?.verifyViewLifecycle || false;
    const argumentMatches = this.matchArguments(
      calls,
      sequence.matches,
      expectedParameters,
      this.getCompletionAlternatives(test),
      assessmentMode === 'completion',
      viewLifecycleMode,
      test.expectedResult?.verifyResultReferences === true,
      requireToolOrder,
      test.expectedResult?.verifiedGeneRegionAlternativeSteps || [],
      this.hasWindowRoutingParams(testResult)
    );
    const parameterMatches = argumentMatches.filter(match => match.parametersMatch).length;
    const includeWindowRoutingParams = this.hasWindowRoutingParams(testResult);
    const schemaChecks = calls.map(call => this.validateObservedCall(call, { includeWindowRoutingParams }));
    const schemaValidCount = schemaChecks.filter(check => check.valid).length;
    // Read-only exploration is fine. An extra successful write can invalidate
    // a correct step, even when it used a tool named in the workflow.
    const matchedIndexes = new Set(argumentMatches.filter(match => match.callObserved).map(match => match.actualIndex));
    const unexpectedIndexes = this.completionMode
      ? calls
          .map((_call, index) => index)
          .filter(index => {
            if (matchedIndexes.has(index)) return false;
            const toolName = calls[index]?.tool_name;
            if (expectedTools.some(expected => this.callMatchesTool(calls[index], expected))) {
              if (toolName === 'toggle_gel_electrophoresis' && this.isReadOnlyTool(toolName, calls[index].parameters)) {
                return false;
              }
              if (
                this.isToleratedNavigationRefinement(
                  index,
                  calls,
                  argumentMatches,
                  expectedTools,
                  expectedParameters,
                  test
                )
              ) {
                return false;
              }
              if (test.expectedResult?.allowRepeatedCalls === false) return true;
              if (test.expectedResult?.allowRepeatedCalls === true) return false;
              return calls[index].executionSuccess !== false && !this.isReadOnlyTool(toolName, calls[index].parameters);
            }
            if (this.isReadOnlyTool(toolName, calls[index].parameters)) return false;
            return !this.isCompletionToleratedExtra(calls[index], calls, expectedTools, expectedParameters);
          })
      : sequence.unexpectedIndexes;
    const unexpectedCalls = unexpectedIndexes.map(index => calls[index]);
    // Execution evidence must follow the parameter-matched call, not the
    // first call with the same tool name: when the model tries an expected
    // tool, fails, then corrects the arguments on a second instance, the
    // successful corrected call is the one that satisfies the oracle.
    const expectedObservedCalls = argumentMatches.filter(match => match.callObserved);
    const executionObservedCount = expectedObservedCalls.filter(
      match => calls[match.actualIndex].executionObserved
    ).length;
    const executionSuccessCount = expectedObservedCalls.filter(
      match => calls[match.actualIndex].executionObserved && calls[match.actualIndex].executionSuccess === true
    ).length;
    const executionFailureCount = expectedObservedCalls.filter(
      match => calls[match.actualIndex].executionObserved && calls[match.actualIndex].executionSuccess === false
    ).length;
    const executionUnknownCount = expectedObservedCalls.filter(
      match => !calls[match.actualIndex].executionObserved || calls[match.actualIndex].executionSuccess === null
    ).length;

    const orderValid = test.expectedResult?.requireToolOrder !== true || this.checkStepOrder(argumentMatches);
    const exactSequence =
      orderValid && expectedObservedCalls.length === expectedTools.length && (this.completionMode || sequence.exact);
    const viewVerified = !viewLifecycleMode || this.verifyViewLifecycle(calls, argumentMatches, viewLifecycleMode);
    const resultChecks = (test.expectedResult?.resultAssertions || []).map(
      ({ step, path, equals, includes, excludes }) => {
        const actualIndex = argumentMatches[step]?.actualIndex;
        const actual = calls[actualIndex]?.resultEvidence?.[path];
        const comparableEquals = equals === undefined ? actual : this.normalizeResultForAssertion(path, actual, equals);
        const resolveReference = test.expectedResult.verifyResultReferences
          ? this.referenceResolver(calls, argumentMatches.slice(0, step), actualIndex)
          : undefined;
        const passed =
          actual !== undefined &&
          (equals === undefined || this.resultMatches(comparableEquals, equals, resolveReference)) &&
          (includes === undefined ||
            (Array.isArray(actual) && actual.some(item => this.resultMatches(item, includes, resolveReference)))) &&
          (excludes === undefined ||
            (Array.isArray(actual) && !actual.some(item => this.resultMatches(item, excludes, resolveReference))));
        return { step, path, passed };
      }
    );
    const argumentsExact = expectedTools.length > 0 && parameterMatches === expectedTools.length && viewVerified;
    const resultsVerified = viewVerified && resultChecks.every(check => check.passed);
    const schemasExact = calls.length > 0 && schemaValidCount === calls.length;
    const executionExact =
      expectedTools.length > 0 &&
      sequence.matchedCount === expectedTools.length &&
      executionObservedCount === expectedTools.length &&
      executionSuccessCount === expectedTools.length;
    const contractSatisfied =
      exactSequence && argumentsExact && schemasExact && resultsVerified && unexpectedCalls.length === 0;
    const executionSatisfied = contractSatisfied && executionExact;
    const completionExecutionSatisfied = contractSatisfied && (!this.requireExecutionForCompletion || executionExact);
    const success =
      assessmentMode === 'completion'
        ? completionExecutionSatisfied
        : assessmentMode === 'contract'
          ? contractSatisfied
          : executionSatisfied;

    const denominator = Math.max(expectedTools.length, 1);
    const failedResultSteps = new Set(resultChecks.filter(check => !check.passed).map(check => check.step));
    const weightedRatio =
      argumentMatches.reduce((credit, match) => {
        if (!match.callObserved) return credit;
        const schemaValid = schemaChecks[match.actualIndex]?.valid === true;
        const correctArguments = schemaValid && match.parametersMatch;
        const hasEffect = viewVerified && !failedResultSteps.has(match.expectedIndex);
        if (!executionRequired) {
          return credit + 0.2 + (schemaValid ? 0.2 : 0) + (correctArguments && hasEffect ? 0.6 : 0);
        }
        const completed = correctArguments && hasEffect && match.executionSuccess === true;
        return credit + 0.15 + (schemaValid ? 0.15 : 0) + (correctArguments ? 0.3 : 0) + (completed ? 0.4 : 0);
      }, 0) / denominator;

    const errors = [];
    if (calls.length === 0) errors.push('No authoritative tool calls were captured for this test');
    if (!orderValid) errors.push('Tool sequence mismatch: independent steps crossed a required workflow boundary');
    if (!exactSequence) {
      for (const match of sequence.matches.filter(item => !item.callObserved)) {
        errors.push(
          `Tool sequence mismatch: expected call ${match.expectedIndex + 1} ` +
            `'${this.formatExpectedTool(match.expectedTool)}' was not observed in order`
        );
      }
      if (sequence.matchedCount === expectedTools.length && sequence.unexpectedIndexes.length === 0) {
        const mismatchIndex = expectedTools.findIndex((tool, index) => !this.callMatchesTool(calls[index], tool));
        if (mismatchIndex !== -1) {
          errors.push(
            `Tool sequence mismatch at position ${mismatchIndex + 1}: expected ` +
              `'${this.formatExpectedTool(expectedTools[mismatchIndex])}', observed '${calls[mismatchIndex]?.tool_name || '<none>'}'`
          );
        }
      }
    }
    for (const index of unexpectedIndexes) {
      const call = calls[index];
      const reason =
        this.normalizeToolName(call.tool_name) === 'find_gene_by_name' &&
        this.normalizeParameters(call.parameters).navigateToGene === true
          ? ' (navigate_to_gene=true changes the viewport during lookup)'
          : '';
      errors.push(`Tool sequence mismatch: unexpected observed call ${index + 1} '${call.tool_name}'${reason}`);
    }
    errors.push(...this.formatArgumentErrors(argumentMatches, calls));
    if (!viewVerified) {
      errors.push(
        viewLifecycleMode === 'switch_back_and_close'
          ? 'View outcomes do not verify opening a new view, switching back to the original view, and closing the newly opened view'
          : 'View outcomes do not verify switching to and closing the newly opened view, then returning to the original view'
      );
    }
    for (const check of resultChecks.filter(check => !check.passed)) {
      errors.push(`Result check failed at step ${check.step + 1}: ${check.path}`);
    }
    schemaChecks.forEach((check, index) => {
      if (!check.valid) {
        const reasons = check.errors.length > 0 ? check.errors.join('; ') : 'registered JSON Schema rejected the call';
        errors.push(`Schema invalid for observed call ${index + 1} '${calls[index].tool_name}': ${reasons}`);
      }
    });
    if (executionRequired) {
      for (const match of expectedObservedCalls) {
        const call = calls[match.actualIndex];
        if (!call.executionObserved) {
          errors.push(
            `Execution not observed for expected call ${match.expectedIndex + 1} ` +
              `'${this.formatExpectedTool(match.expectedTool)}' (observed call ${match.actualIndex + 1})`
          );
        } else if (call.executionSuccess === null) {
          errors.push(
            `Execution outcome unknown for expected call ${match.expectedIndex + 1} ` +
              `'${this.formatExpectedTool(match.expectedTool)}' (observed call ${match.actualIndex + 1})`
          );
        } else if (call.executionSuccess === false) {
          errors.push(
            `Execution failed for expected call ${match.expectedIndex + 1} ` +
              `'${this.formatExpectedTool(match.expectedTool)}' (observed call ${match.actualIndex + 1})` +
              (call.executionError ? `: ${call.executionError}` : '')
          );
        }
      }
    }

    const warnings = unexpectedCalls.map(call => `Unexpected call: ${call.tool_name}`);
    if (
      assessmentMode === 'contract' &&
      expectedObservedCalls.some(match => !calls[match.actualIndex].executionObserved)
    ) {
      warnings.push('Contract tier evaluates native call structure only; tool execution was not assessed');
    }

    const callDetails = calls.map((call, index) => ({
      index,
      toolName: call.tool_name,
      source: call.source,
      call_observed: true,
      schema_valid: schemaChecks[index].valid,
      schema_errors: schemaChecks[index].errors,
      execution_observed: call.executionObserved,
      execution_success: call.executionSuccess,
    }));

    return {
      success,
      score: success ? maxScore : Math.min(maxScore - 1, Math.floor(maxScore * weightedRatio)),
      maxScore,
      errors,
      warnings,
      details: {
        scoringMode: StrictAutomaticEvaluator.scoringMode,
        assessmentMode,
        assessmentTier:
          assessmentMode === 'completion'
            ? this.requireExecutionForCompletion
              ? 'task-completion-execution'
              : 'task-completion-contract'
            : assessmentMode === 'contract'
              ? 'native-function-contract'
              : 'real-tool-execution',
        executionRequired,
        expectedTools,
        actualTools: calls.map(call => call.tool_name),
        matchedCount: sequence.matchedCount,
        parameterMatches,
        schemaValidCount,
        executionMatches: executionSuccessCount,
        executionObservedCount,
        executionSuccessCount,
        executionFailureCount,
        executionUnknownCount,
        unexpectedCalls: unexpectedCalls.map(call => call.tool_name),
        exactSequence,
        argumentsExact,
        resultsVerified,
        resultChecks,
        schemasExact,
        executionExact,
        contractSatisfied,
        executionSatisfied,
        metrics: {
          call_observed: {
            observed_count: calls.length,
            expected_count: expectedTools.length,
            expected_matched_count: sequence.matchedCount,
            exact_sequence: exactSequence,
          },
          arguments: {
            matched_count: parameterMatches,
            expected_count: expectedTools.length,
            exact: argumentsExact,
          },
          schema_valid: {
            observed_count: calls.length,
            valid_count: schemaValidCount,
            invalid_count: calls.length - schemaValidCount,
            all_observed_valid: calls.length > 0 ? schemasExact : null,
          },
          execution_observed: {
            observed_count: executionObservedCount,
            expected_matched_count: expectedObservedCalls.length,
            all_expected_observed: expectedTools.length > 0 ? executionObservedCount === expectedTools.length : null,
          },
          execution_success: {
            success_count: executionSuccessCount,
            failure_count: executionFailureCount,
            unknown_count: executionUnknownCount,
            all_expected_succeeded: expectedTools.length > 0 ? executionExact : null,
          },
        },
        matches: argumentMatches.map(match => ({
          expectedIndex: match.expectedIndex,
          expectedTool: this.formatExpectedTool(match.expectedTool),
          actualIndex: match.actualIndex,
          callObserved: match.callObserved,
          parametersMatch: match.parametersMatch,
          argumentDiagnostics: match.comparison,
        })),
        calls: callDetails,
        retrieval: this.getRetrievalMetrics(test, testResult),
      },
    };
  }
}

if (typeof window !== 'undefined') window.StrictAutomaticEvaluator = StrictAutomaticEvaluator;
if (typeof module !== 'undefined') module.exports = StrictAutomaticEvaluator;
