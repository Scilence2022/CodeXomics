'use strict';

const path = require('node:path');
const MicrobeGenomicsFunctions = require('../../src/renderer/modules/MicrobeGenomicsFunctions');
const SequenceProcessing = require('../../src/renderer/modules/UnifiedSequenceProcessing');
const GenomeAnalysisService = require('../../src/renderer/modules/chat/services/GenomeAnalysisService');
const RestrictionDigestService = require('../../src/renderer/modules/chat/services/RestrictionDigestService');
const { formatInterproDetails } = require('../../src/shared/protein-database');
const { describeProjectActions } = require('../../src/shared/project-tool');
const { buildContractToolResult } = require('./contract-tool-results');
const registry = require('../../tools_registry/generated/tool-registry-manifest.json');

function createBenchmarkFixtureState(test = {}) {
  const closeView = test.id === 'view_auto_02';
  const switchTargetView = ['view_auto_04', 'view_auto_06'].includes(test.id);
  const initialDisplayMode = test.id === 'workspace_auto_03' ? 'plasmid' : 'genome';
  return {
    workspace: test.category === 'workspace_display_management',
    allowViewTools: test.id === 'workspace_auto_complex_04',
    tabs: [
      {
        windowId: 'original',
        genomeName:
          test.complexity === 'simple' || test.id === 'workspace_auto_complex_04'
            ? 'benchmark-circle.gbk'
            : 'ECOLI.gbk',
      },
      ...(test.id === 'workspace_auto_05' ? [{ windowId: 'second', genomeName: 'benchmark-circle.gbk' }] : []),
      ...(test.expectedResult?.tool_sequence?.includes('reorder_genome_tabs') ? [{ windowId: 'reference', genomeName: null }] : []),
    ],
    displayMode: initialDisplayMode,
    displayModes: new Map([
      ['original', initialDisplayMode],
      ...(closeView ? [['temporary', initialDisplayMode]] : []),
      ...(switchTargetView ? [['target', initialDisplayMode]] : []),
    ]),
    views: closeView ? ['original', 'temporary'] : switchTargetView ? ['original', 'target'] : ['original'],
    titles: new Map([
      ['original', 'Original'],
      ['temporary', 'Benchmark temporary view'],
      ['target', 'Benchmark target view'],
    ]),
    positions: new Map(),
    savedViews: new Map(),
    annotations: [],
    activeViewId: closeView ? 'temporary' : 'original',
    nextViewId: 1,
    gels: new Map(),
    plot: null,
    visibleTracks: new Set(['genes', 'variants']),
    tasks: new Map(
      ['task_auto_02', 'task_auto_03'].includes(test.id)
        ? [['seed', { id: 'seed', title: 'Benchmark checklist fixture', status: 'in_progress', progress: 0 }]]
        : []
    ),
    highlights: ['nav_auto_15', 'nav_auto_16', 'nav_auto_17'].includes(test.id)
      ? [{ id: 'hl_1', start: 110000, end: 112000, label: 'benchmark_focus' }]
      : [],
    queuedActions: ['edit_auto_07', 'edit_auto_08', 'edit_auto_09'].includes(test.id) ? 1 : 0,
    blastResults: {
      searchId: 'benchmark-hits',
      hits: [99, 86, 97, 91, 94, 98, 90].map((identity, index) => ({ id: `benchmark-hit-${index + 1}`, identity })),
    },
  };
}

function runViewFixture(toolName, parameters, state) {
  if (toolName === 'open_new_view') {
    const viewId = `view-fixture-${state.nextViewId++}`;
    const viewIndex = state.views.length;
    const previous = state.activeViewId;
    const inheritedMode = state.displayModes?.get(previous) ?? state.displayMode ?? 'genome';
    state.views.push(viewId);
    state.titles.set(viewId, parameters.title || viewId);
    state.displayModes?.set(viewId, inheritedMode);
    if (parameters.start && parameters.end) {
      state.positions.set(viewId, { start: parameters.start - 1, end: parameters.end });
    }
    state.activeViewId = viewId;
    state.displayMode = inheritedMode;
    return {
      success: true,
      viewId,
      view_id: viewId,
      previous_view_id: previous,
      viewIndex,
      title: state.titles.get(viewId),
    };
  }
  let viewId;
  if (parameters.view_id) viewId = parameters.view_id;
  else if (parameters.view_name) {
    viewId = state.views.find(id => state.titles.get(id)?.toLowerCase().includes(parameters.view_name.toLowerCase()));
  } else if (parameters.view_index !== undefined) viewId = state.views[parameters.view_index];
  else if (toolName === 'close_view') viewId = state.activeViewId;
  if (!state.views.includes(viewId)) return { success: false, error: 'View selector does not resolve in this fixture' };
  if (toolName === 'switch_to_view') {
    const previous = state.activeViewId;
    state.activeViewId = viewId;
    if (state.displayModes?.has(viewId)) state.displayMode = state.displayModes.get(viewId);
    return { success: true, view_id: viewId, view_title: state.titles.get(viewId), previous_view_id: previous };
  }
  if (state.views.length < 2) return { success: false, error: 'Cannot close the last view' };
  state.views = state.views.filter(id => id !== viewId);
  const closedTitle = state.titles.get(viewId);
  state.titles.delete(viewId);
  state.positions.delete(viewId);
  state.displayModes?.delete(viewId);
  if (state.activeViewId === viewId) {
    state.activeViewId = state.views[0];
    if (state.displayModes?.has(state.activeViewId)) state.displayMode = state.displayModes.get(state.activeViewId);
  }
  return { success: true, closed_view_id: viewId, closed_view_title: closedTitle, active_view_id: state.activeViewId };
}

/**
 * Result shapes fed to the automatic benchmark. Keep the pinned dataset
 * contract above available to dataset generation and historical replay.
 */
async function buildBenchmarkToolResult(toolName, parameters = {}, state = createBenchmarkFixtureState()) {
  try {
    return await executeBenchmarkFixture(toolName, parameters, state);
  } catch (error) {
    return { success: false, error: error.message };
  }
}

async function executeBenchmarkFixture(toolName, parameters, state) {
  if (state.workspace) {
    const tab = state.tabs.find(item => item.windowId === (parameters.windowId ?? 'original'));
    if (!tab) return { success: false, error: 'Unknown genome tab' };
    if (parameters.expected_genome &&
        String(parameters.expected_genome).trim().toLowerCase() !== tab.genomeName?.trim().toLowerCase()) {
      return { success: false, error: 'Genome mismatch: expected_genome must match the loaded genome name' };
    }
    switch (toolName) {
      case 'create_genome_tab': {
        if (path.basename(parameters.filePath || '') !== 'benchmark-circle.gbk' || parameters.showFileDialog) {
          return { success: false, error: 'Expected a benchmark GenBank fixture' };
        }
        const windowId = 'temporary-' + state.tabs.length;
        const genomeName = path.basename(parameters.filePath);
        state.tabs.push({ windowId, genomeName });
        return { success: true, action: 'loaded', windowId, genomeName, filePath: parameters.filePath };
      }
      case 'run_on_tabs': {
        const ids = parameters.windowIds ?? state.tabs.map(item => item.windowId);
        if (parameters.tool !== 'get_genome_info' || !Array.isArray(ids) || ids.length !== 2 ||
            state.tabs.length !== 2 || !state.tabs.every(item => ids.includes(item.windowId))) {
          return { success: false, error: 'Expected a genome information query on both temporary tabs' };
        }
        const results = state.tabs.map(item => ({
          ...item, success: true, result: { success: true, genomeName: item.genomeName },
        }));
        return { success: true, tool: parameters.tool, tabCount: results.length, succeeded: results.length, failed: 0, results };
      }
      case 'list_genome_tabs':
        return { success: true, tabCount: state.tabs.length, tabs: [...state.tabs] };
      case 'reorder_genome_tabs': {
        const position = parameters.position;
        if (!tab.windowId.startsWith('temporary-') || !Number.isInteger(position) || position < 1 || position > state.tabs.length) {
          return { success: false, error: 'Invalid tab or position' };
        }
        state.tabs.splice(state.tabs.indexOf(tab), 1);
        state.tabs.splice(position - 1, 0, tab);
        return { success: true, windowId: tab.windowId, tabs: [...state.tabs] };
      }
      case 'set_display_mode':
        if (!['genome', 'plasmid'].includes(parameters.mode)) return { success: false, error: 'Invalid display mode' };
        state.displayMode = parameters.mode;
        state.displayModes?.set(state.activeViewId, parameters.mode);
        return { success: true, mode: state.displayMode };
      case 'open_plasmid_analysis':
        state.displayMode = 'plasmid';
        state.displayModes?.set(state.activeViewId, 'plasmid');
        state.panel = parameters.panel || 'enzymes';
        return { success: true, panel: state.panel };
      case 'list_views':
        return {
          success: true,
          count: state.views.length,
          activeViewId: state.activeViewId,
          views: state.views.map((viewId, index) => ({
            viewId,
            index,
            title: state.titles.get(viewId),
            position: state.positions.get(viewId),
            isActive: state.activeViewId === viewId,
          })),
        };
      case 'get_viewer_layout':
        return {
          success: true,
          view: state.displayMode === 'plasmid' ? 'plasmid' : 'genes',
          preset: state.displayMode === 'plasmid' ? 'plasmid_bottom' : 'genes_bottom',
        };
      case 'open_new_view':
      case 'switch_to_view':
      case 'close_view':
        if (!state.allowViewTools) return { success: false, error: 'Unsupported workspace operation' };
        return runViewFixture(toolName, parameters, state);
      case 'get_genome_info':
        return { success: true, genomeName: tab.genomeName };
      case 'get_current_state':
        return {
          success: true,
          ...tab,
          displayMode: state.displayModes?.get(state.activeViewId) ?? state.displayMode,
          plasmidAnalysisPanel: state.panel,
        };
      default:
        return { success: false, error: 'Unsupported workspace operation' };
    }
  }
  switch (toolName) {
    case 'clear_actions': {
      const clearedActions = state.queuedActions;
      state.queuedActions = 0;
      return { success: true, clearedActions, remainingActions: 0 };
    }
    case 'clear_tasks':
      state.tasks.clear();
      return { success: true };
    case 'highlight_region': {
      const highlight = { ...parameters, id: 'hl_' + (state.highlights.length + 1) };
      state.highlights.push(highlight);
      return { success: true, highlight, count: state.highlights.length };
    }
    case 'list_highlights':
      return { success: true, highlights: [...state.highlights], count: state.highlights.length };
    case 'remove_highlight': {
      const removed = state.highlights.filter(item =>
        parameters.id !== undefined
          ? item.id === parameters.id
          : item.start === parameters.start && item.end === parameters.end
      );
      state.highlights = state.highlights.filter(item => !removed.includes(item));
      return { success: removed.length > 0, removed, count: state.highlights.length };
    }
    case 'clear_highlights': {
      const cleared = state.highlights.length;
      state.highlights = [];
      return { success: true, cleared, count: 0 };
    }
    case 'save_view_state': {
      const viewState = { id: 'saved-' + (state.savedViews.size + 1), name: parameters.name };
      state.savedViews.set(viewState.name, viewState);
      return { success: true, viewState };
    }
    case 'restore_view_state':
      return {
        success: true,
        viewState: state.savedViews.get(parameters.name) ?? { id: 'previous', name: parameters.name },
      };
    case 'list_annotations': {
      if (!state.annotations.length) return buildContractToolResult(toolName, parameters);
      const annotations = state.annotations.filter(
        item =>
          (!parameters.chromosome || item.chromosome === parameters.chromosome) &&
          (!parameters.start || item.end >= parameters.start) &&
          (!parameters.end || item.start <= parameters.end) &&
          (!parameters.type || item.type === parameters.type)
      );
      return { success: true, annotations, count: annotations.length };
    }
    case 'create_annotation': {
      const result = buildContractToolResult(toolName, parameters);
      const featureId = result.featureId ?? result.annotation_id ?? result.id;
      state.annotations.push({ ...parameters, id: featureId });
      return { ...result, featureId };
    }
    case 'update_annotation':
    case 'create_annotation_changeset': {
      const proposal = parameters.annotationProposal || {};
      const operations =
        parameters.operations ||
        proposal.operations ||
        Object.entries(proposal.updates || parameters.updates || {}).map(([field, value]) => ({
          op: 'addQualifier',
          field: field === 'description' ? 'note' : field,
          value,
        }));
      return { success: true, applied: false, changeSet: { status: 'awaiting_approval', operations } };
    }
    case 'bulk_update_annotations':
      return { success: true, applied: false, changeSets: [{ changeSet: { status: 'awaiting_approval' } }] };
    case 'set_chatbox_layout':
      return { success: true, new_state: parameters.mode };
    case 'add_task': {
      const result = buildContractToolResult(toolName, parameters);
      const id = result.id ?? result.task_id;
      const task = { ...parameters, id };
      state.tasks.set(id, task);
      return { success: true, id, task: { ...task } };
    }
    case 'update_task': {
      const task = state.tasks.get(parameters.id);
      if (!task) return { success: false, error: 'No fixture task with that ID' };
      Object.assign(task, parameters);
      if (task.status === 'completed' && parameters.progress === undefined) task.progress = 100;
      return { success: true, task: { ...task } };
    }
    case 'delete_task':
      return { success: state.tasks.delete(parameters.id) };
    case 'list_tasks':
      return {
        success: true,
        tasks: [...state.tasks.values()]
          .filter(task => !parameters.status || task.status === parameters.status)
          .map(task => ({ ...task })),
      };
    case 'get_track_status':
      return { success: true, visibleTracks: [...state.visibleTracks] };
    case 'toggle_track': {
      const name = parameters.trackName ?? parameters.track_name;
      const track = name === 'gc_content' ? 'gc' : name;
      const visible =
        parameters.visible ??
        (parameters.action && parameters.action !== 'toggle'
          ? parameters.action === 'show'
          : !state.visibleTracks.has(track));
      if (visible) state.visibleTracks.add(track);
      else state.visibleTracks.delete(track);
      return { success: true, track, visible };
    }
    case 'manage_project':
      if (parameters.action === 'describe_actions') return describeProjectActions(parameters);
      return { success: true, project: null, folder: '/', selection: { items: [], total: 0 } };
    case 'list_action_topics':
      return {
        success: true,
        topics: [{ id: 'overlap_pcr', title: 'Overlap Extension PCR' }],
        ...(parameters.include_workspace && { workspace: { open: false, tabs: [] } }),
      };
    case 'open_action_topic':
      return { success: true, topic: { id: parameters.id }, pane: parameters.pane };
    case 'list_action_reports':
      return { success: true, count: 0, reports: [] };
    case 'list_action_test_runs':
      return { success: true, runs: [] };
    case 'toggle_circular_genome_plotter':
      state.plot = parameters.action === 'open' ? { radius: 300, showTicks: false } : null;
      return { success: true, new_state: state.plot ? 'open' : 'closed' };
    case 'set_circular_genome_settings':
      state.plot = { ...state.plot, ...parameters };
      return { success: true, state: 'open', settings: { ...state.plot } };
    case 'get_circular_genome_settings':
      return state.plot
        ? { success: true, state: 'open', settings: { ...state.plot } }
        : { success: true, state: 'closed' };
    case 'list_genome_tabs':
      return { success: true, tabCount: 1, tabs: [{ windowId: 'genome-fixture' }], currentWindowId: 'genome-fixture' };
    case 'virtual_digest': {
      if (parameters.sequence) return new RestrictionDigestService(null, null).virtualDigest(parameters);
      const digest = await buildContractToolResult(toolName, parameters);
      return { ...digest, fragmentSizesBp: digest.fragmentDetails.map(fragment => fragment.length) };
    }
    case 'simulate_gel_electrophoresis': {
      const gelWindowId = parameters.gelWindowId ?? `gel-fixture-${state.gels.size + 1}`;
      const prior = state.gels.get(gelWindowId);
      if (parameters.gelWindowId && !prior) return { success: false, error: 'Unknown fixture gel' };
      const { fragments, ...settings } = parameters;
      const fragmentSizes = fragments
        ? fragments.map(fragment => fragment.length ?? fragment).sort((a, b) => b - a)
        : prior?.fragmentSizes;
      if (!fragmentSizes?.length) return { success: false, error: 'Expected fragment data' };
      const result = {
        gelPercentage: 1,
        showLadder: true,
        ...prior,
        ...settings,
        gelWindowId,
        fragmentSizes,
        gelWindow: 'open',
      };
      state.gels.set(gelWindowId, result);
      return { success: true, ...result };
    }
    case 'toggle_gel_electrophoresis': {
      if (parameters.action === 'list') return { success: true, windows: [...state.gels.values()] };
      const gel = state.gels.get(parameters.gelWindowId);
      if (!gel) return { success: false, error: 'Unknown fixture gel' };
      const new_state = parameters.action === 'close' ? 'closed' : 'open';
      state.gels.set(gel.gelWindowId, { ...gel, gelWindow: new_state });
      return { success: true, gelWindowId: gel.gelWindowId, new_state };
    }
    case 'capture_snapshot': {
      const filePath =
        parameters.save === false
          ? null
          : (parameters.filePath ??
            parameters.file_path ??
            parameters.outputPath ??
            parameters.output_path ??
            parameters.savePath ??
            parameters.save_path ??
            parameters.filename ??
            parameters.fileName ??
            null);
      return {
        success: true,
        target: parameters.target,
        mode: parameters.target === 'visible_tracks' ? 'visible' : (parameters.mode ?? 'full'),
        filePath,
        fileName: filePath ? path.basename(filePath) : null,
        format: parameters.format ?? 'png',
        imageDataEncoding: parameters.returnImageData ? 'base64' : undefined,
      };
    }
    case 'blast_detect_sequence_type': {
      const type = /^[ATGCRYSWKMBDHVN]+$/i.test(parameters.sequence) ? 'dna' : 'protein';
      return { success: true, type, recommendedBlastType: type === 'protein' ? 'blastp' : 'blastn' };
    }
    case 'blast_create_protein_db_from_genome':
      return { success: true, database: { name: parameters.dbName, type: 'prot' } };
    case 'blast_create_quick_db_for_current_genome': {
      const { genomeName = 'fixture-genome', createNucleotide = true, createProtein = true } = parameters;
      return {
        success: true,
        databases: {
          ...(createNucleotide && { nucleotide: { name: genomeName, type: 'nucl' } }),
          ...(createProtein && {
            protein: { name: createNucleotide ? `${genomeName}_protein` : genomeName, type: 'prot' },
          }),
        },
      };
    }
    case 'blast_filter_results': {
      const input = parameters.results ?? state.blastResults;
      if (parameters.searchId && parameters.searchId !== input.searchId) {
        return { success: false, error: 'Unknown search' };
      }
      const hits = input.hits
        .filter(hit => hit.identity >= (parameters.minIdentity ?? 0))
        .slice(0, parameters.maxHits ?? input.hits.length);
      state.blastResults = { ...input, hits };
      return { success: true, originalHits: input.hits.length, filteredHits: hits.length, results: state.blastResults };
    }
    case 'blast_export_results':
      return {
        success: parameters.searchId === undefined || parameters.searchId === state.blastResults.searchId,
        searchId: state.blastResults.searchId,
        format: parameters.format ?? 'tsv',
        filePath: parameters.outputPath ?? null,
      };
    case 'list_views':
      return {
        success: true,
        count: state.views.length,
        activeViewId: state.activeViewId,
        views: state.views.map((viewId, index) => ({
          viewId,
          index,
          title: state.titles.get(viewId),
          position: state.positions.get(viewId),
          isActive: state.activeViewId === viewId,
        })),
      };
    case 'open_new_view':
    case 'switch_to_view':
    case 'close_view':
      return runViewFixture(toolName, parameters, state);
    case 'list_available_tools': {
      const category = parameters.category || null;
      const query = parameters.userQuery || null;
      const tools = registry.tools.filter(
        tool =>
          (!category || tool.category === category) && (!query || tool.name.toLowerCase().includes(query.toLowerCase()))
      );
      return {
        success: true,
        total_tools: tools.length,
        filtered_category: category,
        query_filtered: Boolean(query),
        tool_names: tools.map(tool => tool.name),
      };
    }
    case 'design_primers': {
      const result = buildContractToolResult(toolName, parameters);
      const forward = { ...result.forward, strand: /^lysc$/i.test(parameters.geneName || '') ? '-' : '+' };
      const reverse = { ...result.reverse, strand: forward.strand === '+' ? '-' : '+' };
      return { ...result, forward, reverse, primers: result.primers.map(pair => ({ ...pair, forward, reverse })) };
    }
    case 'translate_dna':
    case 'translate_sequence': {
      const dna = parameters.dna ?? parameters.sequence;
      const { frame, options } = MicrobeGenomicsFunctions.translationArgsFromParameters(parameters);
      const protein = MicrobeGenomicsFunctions.translateDNA(dna, frame, options);
      return { success: true, protein, frame, length: protein.length };
    }
    case 'reverse_complement':
      return { reverseComplement: SequenceProcessing.reverseComplementForTool(parameters) };
    case 'codon_usage_analysis':
      if (!parameters.sequence || parameters.chromosome) {
        return { success: false, error: 'This offline benchmark has no loaded genome for codon usage lookup' };
      }
      return new GenomeAnalysisService(null, null).codonUsageAnalysis(parameters);
    case 'get_coding_sequence': {
      const identifier = parameters.identifier ?? parameters.gene_name ?? parameters.geneName;
      const { sequence, length, chromosome, start, end, strand } = buildContractToolResult(toolName, {
        gene_name: identifier,
      });
      return { success: true, identifier, codingSequence: sequence, length, chromosome, start, end, strand };
    }
    case 'fetch_alphafold_structure':
    case 'fetch_protein_structure': {
      const id =
        parameters.uniprotId ?? parameters.uniprot_id ?? parameters.pdbId ?? parameters.pdb_id ?? parameters.geneName;
      const fixtureKey = encodeURIComponent(String(id));
      return {
        success: true,
        _dataRef: `benchmark_structure_${fixtureKey}`,
        structureFile: `/tmp/benchmark-${fixtureKey}.pdb`,
      };
    }
    case 'get_interpro_entry_details': {
      const interproId = (parameters.interpro_id ?? parameters.interproId).toUpperCase();
      const details = { interproId, name: 'Benchmark entry', type: 'domain', description: 'Synthetic InterPro entry.' };
      return { success: true, tool: toolName, details: formatInterproDetails(details, parameters.output_format) };
    }
    case 'search_uniprot_database': {
      const query = parameters.query ?? parameters.search_query;
      const result = buildContractToolResult(toolName, {
        search_query: query,
        organism: parameters.organism,
        reviewed_only: parameters.reviewedOnly ?? parameters.reviewed_only,
        max_results: parameters.limit ?? parameters.max_results ?? 20,
      });
      const entries = result.entries || [];
      // DapA is outside the pinned dataset corpus; preserve its search result for fixture replay.
      if (
        entries.length === 0 &&
        /^dapa$/i.test(query) &&
        (!parameters.organism || /^escherichia coli$/i.test(parameters.organism))
      ) {
        const { entry_info: dapA, sequence_length: length } = buildContractToolResult('get_uniprot_entry', {
          uniprot_id: 'P0A6L2',
        });
        entries.push({ ...dapA, length });
      }
      const results = entries.map(entry => ({
        uniprotId: entry.accession,
        proteinName: entry.protein_name,
        genes: [entry.gene_name],
        organism: entry.organism,
        reviewed: entry.reviewed,
        length: entry.length,
      }));
      return { success: true, count: results.length, results };
    }
    case 'get_uniprot_entry': {
      const result = buildContractToolResult(toolName, {
        ...parameters,
        uniprot_id: parameters.uniprot_id ?? parameters.uniprotId,
        geneName: parameters.geneName ?? parameters.gene_name,
        include_sequence: parameters.include_sequence ?? parameters.includeSequence,
      });
      const { accession, ...entry } = result.entry_info;
      const formatted = { ...result, entry_info: { ...entry, uniprot_id: accession } };
      if ((parameters.include_sequence ?? parameters.includeSequence) === false) delete formatted.protein_sequence;
      return formatted;
    }
    default:
      return buildContractToolResult(toolName, parameters);
  }
}

module.exports = { buildBenchmarkToolResult, createBenchmarkFixtureState };
