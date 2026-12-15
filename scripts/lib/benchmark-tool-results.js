'use strict';

const MicrobeGenomicsFunctions = require('../../src/renderer/modules/MicrobeGenomicsFunctions');
const SequenceProcessing = require('../../src/renderer/modules/UnifiedSequenceProcessing');
const GenomeAnalysisService = require('../../src/renderer/modules/chat/services/GenomeAnalysisService');
const { formatInterproDetails } = require('../../src/shared/protein-database');
const { buildContractToolResult } = require('./contract-tool-results');
const registry = require('../../tools_registry/generated/tool-registry-manifest.json');

function createBenchmarkFixtureState() {
  return { views: ['original'], titles: new Map([['original', 'Original']]), activeViewId: 'original', nextViewId: 1 };
}

function runViewFixture(toolName, parameters, state) {
  if (toolName === 'open_new_view') {
    const viewId = `view-fixture-${state.nextViewId++}`;
    const viewIndex = state.views.length;
    const previous = state.activeViewId;
    state.views.push(viewId);
    state.titles.set(viewId, parameters.title || viewId);
    state.activeViewId = viewId;
    return { success: true, viewId, view_id: viewId, previous_view_id: previous, viewIndex };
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
    return { success: true, view_id: viewId, previous_view_id: previous };
  }
  if (state.views.length < 2) return { success: false, error: 'Cannot close the last view' };
  state.views = state.views.filter(id => id !== viewId);
  state.titles.delete(viewId);
  if (state.activeViewId === viewId) state.activeViewId = state.views[0];
  return { success: true, closed_view_id: viewId, active_view_id: state.activeViewId };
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
  switch (toolName) {
    case 'list_views':
      return {
        success: true,
        count: state.views.length,
        activeViewId: state.activeViewId,
        views: state.views.map((viewId, index) => ({
          viewId,
          index,
          title: state.titles.get(viewId),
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
