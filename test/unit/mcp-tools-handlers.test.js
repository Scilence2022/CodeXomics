// @vitest-environment node
/**
 * MCP Tool Handlers Behavioral Unit Tests
 *
 * Instantiates and invokes real handlers/delegation methods across the 11 MCP
 * tool modules under src/mcp-tools/, verifying tool schemas, offline logic,
 * validation errors, and executeToolOnClient delegation arguments.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PrimerTools = require('../../src/mcp-tools/primer/PrimerTools.js');
const ProteinTools = require('../../src/mcp-tools/protein/ProteinTools.js');
const TrackSettingsTools = require('../../src/mcp-tools/track/TrackSettingsTools.js');
const ActionTools = require('../../src/mcp-tools/action/ActionTools.js');
const PathwayTools = require('../../src/mcp-tools/pathway/PathwayTools.js');
const FileTools = require('../../src/mcp-tools/file/FileTools.js');
const DataTools = require('../../src/mcp-tools/data/DataTools.js');
const DatabaseTools = require('../../src/mcp-tools/database/DatabaseTools.js');
const AnnotationTools = require('../../src/mcp-tools/annotation/AnnotationTools.js');
const NavigationTools = require('../../src/mcp-tools/navigation/NavigationTools.js');
const UtilityTools = require('../../src/mcp-tools/utility/UtilityTools.js');

function createServer(impl) {
  const executeToolOnClient = vi.fn(impl || (async (name, params) => ({ success: true, name, params })));
  return {
    server: {
      executeToolOnClient,
      fetchProteinStructure: vi.fn(async params => ({ success: true, pdb: params.pdbId })),
      searchPDBStructures: vi.fn(async params => ({ success: true, query: params.query })),
      searchAlphaFoldBySequence: vi.fn(async () => ({ success: true, hits: [] })),
      fetchAlphaFoldStructure: vi.fn(async () => ({ success: true })),
      renderProteinStructureResults: vi.fn(async () => ({ success: true })),
      genomeBrowser: {},
    },
    executeToolOnClient,
  };
}

describe('MCP Tool Handlers', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('PrimerTools computes properties, designs primers, finds binding sites, and delegates client tools', async () => {
    const { server, executeToolOnClient } = createServer();
    const mod = new PrimerTools(server);
    const tools = mod.getTools();
    expect(tools).toHaveProperty('calculate_primer_properties');
    expect(tools).toHaveProperty('design_primers');
    expect(tools).toHaveProperty('find_primer_binding_sites');

    const props = mod.calculateProperties('ATGCGTACGTAGCTAGCTAG');
    expect(props).toHaveProperty('length', 20);
    expect(props).toHaveProperty('gcContent');
    expect(props).toHaveProperty('tm');

    expect(mod.designPrimers('')).toHaveProperty('error');
    const template =
      'ATGCGATCGATCGATCGATCGTACGCTAGCTAGCTAGCTAGCATCGATCGATCGATCGATCGATCGATCGATCGATCGTACGCTAGCTAGCTAGCTAGCATCGATCGATCGATCGATCGATC' +
      'GTACGCTAGCTAGCTAGCTAGCATCGATCGATCGATCGATCGATCGATCGATCGATCGTACGCTAGCTAGCTAGCTAGCATCGATCGATCGATCGATCGATC';
    const design = mod.designPrimers(template, { targetStart: 40, targetEnd: 140 });
    expect(design).toBeTruthy();

    const binding = mod.findBindingSites('ATGCGATCGATCGATCGATC', template, 2);
    expect(binding.queryLength).toBe(20);
    expect(binding.sites.length).toBeGreaterThanOrEqual(1);

    await mod.executeClientTool('save_primer', { name: 'F1', sequence: 'ATGCGATCGATCGATCGATC' }, 'c1');
    expect(executeToolOnClient).toHaveBeenCalledWith(
      'save_primer',
      { name: 'F1', sequence: 'ATGCGATCGATCGATCGATC' },
      'c1'
    );
  });

  it('ProteinTools delegates structure fetches and AlphaFold search calls', async () => {
    const { server, executeToolOnClient } = createServer();
    const mod = new ProteinTools(server);
    expect(Object.keys(mod.getTools())).toEqual(
      expect.arrayContaining(['fetch_protein_structure', 'open_protein_viewer', 'search_pdb_structures'])
    );

    expect(await mod.fetchProteinStructure({ pdbId: '1TUP' })).toEqual({ success: true, pdb: '1TUP' });
    expect(server.fetchProteinStructure).toHaveBeenCalledWith({ pdbId: '1TUP' });
    expect(await mod.searchPDBStructures({ query: 'p53' })).toEqual({ success: true, query: 'p53' });
    await mod.searchAlphaFoldStructures({ geneName: 'TP53', clientId: 'c1' });
    expect(executeToolOnClient).toHaveBeenCalledWith(
      'search_alphafold_structures',
      { geneName: 'TP53', clientId: 'c1' },
      'c1'
    );
  });

  it('TrackSettingsTools returns schemas and delegates settings calls', async () => {
    const { server, executeToolOnClient } = createServer();
    const mod = new TrackSettingsTools(server);
    expect(Object.keys(mod.getTools())).toEqual(
      expect.arrayContaining(['get_track_settings', 'set_track_settings', 'reset_track_settings'])
    );
    expect(mod.getDefaultSettingsSchema()).toBeTruthy();

    await mod.executeClientTool('get_track_settings', { trackType: 'genes' }, 'c1');
    await mod.executeClientTool('set_track_settings', { trackType: 'genes', settings: { visible: true } }, 'c1');
    expect(executeToolOnClient).toHaveBeenCalledWith('get_track_settings', { trackType: 'genes' }, 'c1');
    expect(executeToolOnClient).toHaveBeenCalledWith(
      'set_track_settings',
      { trackType: 'genes', settings: { visible: true } },
      'c1'
    );
  });

  it('ActionTools prefixes action_ when delegating sequence editing actions', async () => {
    const { server, executeToolOnClient } = createServer();
    const mod = new ActionTools(server);
    expect(Object.keys(mod.getTools())).toEqual(
      expect.arrayContaining(['copy_sequence', 'cut_sequence', 'paste_sequence', 'delete_sequence'])
    );

    await mod.copy_sequence({ start: 10, end: 50 }, 'c1');
    expect(executeToolOnClient).toHaveBeenCalledWith('action_copy_sequence', { start: 10, end: 50 }, 'c1');
  });

  it('PathwayTools builds pathway visualizations, finds genes, and throws on unknown pathway', async () => {
    const { server, executeToolOnClient } = createServer();
    const mod = new PathwayTools(server);
    const defs = mod.getPathwayDefinitions();
    const firstKey = Object.keys(defs)[0];
    const firstGene = defs[firstKey].genes[0];

    const viz = mod.generatePathwayVisualization(firstKey, [firstGene]);
    expect(viz.name).toBe(defs[firstKey].name);
    expect(viz.genes.find(g => g.name === firstGene).highlighted).toBe(true);
    expect(() => mod.generatePathwayVisualization('nonexistent_pathway')).toThrow(/not found/i);

    await mod.executeClientTool('show_metabolic_pathway', { pathway: firstKey }, 'c1');
    expect(executeToolOnClient).toHaveBeenCalledWith('show_metabolic_pathway', { pathway: firstKey }, 'c1');
  });

  it('FileTools exposes schemas and delegates genome/annotation/variant/reads loading', async () => {
    const { server, executeToolOnClient } = createServer();
    const mod = new FileTools(server);
    expect(Object.keys(mod.getTools())).toEqual(
      expect.arrayContaining(['load_genome_file', 'load_annotation_file', 'load_variant_file', 'load_reads_file'])
    );

    await mod.executeClientTool('load_genome_file', { filePath: '/data/ecoli.gbk' }, 'c1');
    expect(executeToolOnClient).toHaveBeenCalledWith('load_genome_file', { filePath: '/data/ecoli.gbk' }, 'c1');
  });

  it('DataTools performs offline codon usage analysis and requires window when no sequence is supplied', async () => {
    const { server, executeToolOnClient } = createServer();
    const mod = new DataTools(server);
    expect(Object.keys(mod.getTools())).toEqual(
      expect.arrayContaining(['create_annotation', 'export_data', 'codon_usage_analysis'])
    );

    const codonResult = await mod.analyzeCodonUsage({ sequence: 'ATGGCTTAATGA' });
    expect(codonResult).toBeTruthy();
    expect(codonResult.totalCodons).toBe(4);
    expect(codonResult.sequenceLength).toBe(12);

    // Without executeToolOnClient and without sequence -> explicit error
    const offlineMod = new DataTools({});
    await expect(offlineMod.analyzeCodonUsage({ chromosome: 'chr1' })).rejects.toThrow(/connected genome window/i);

    await mod.analyzeCodonUsage({ chromosome: 'chr1' }, 'c1');
    expect(executeToolOnClient).toHaveBeenCalledWith('codon_usage_analysis', { chromosome: 'chr1' }, 'c1', undefined);
  });

  it('DatabaseTools exposes schemas and delegates executeClientTool', async () => {
    const { server, executeToolOnClient } = createServer();
    const mod = new DatabaseTools(server);
    expect(Object.keys(mod.getTools())).toEqual(
      expect.arrayContaining(['search_uniprot_database', 'advanced_uniprot_search', 'get_uniprot_entry'])
    );

    await mod.executeClientTool('search_uniprot_database', { query: 'lacZ' }, 'c1');
    expect(executeToolOnClient).toHaveBeenCalledWith('search_uniprot_database', { query: 'lacZ' }, 'c1');
  });

  it('AnnotationTools exposes schemas and delegates annotation calls', async () => {
    const { server, executeToolOnClient } = createServer();
    const mod = new AnnotationTools(server);
    expect(Object.keys(mod.getTools())).toEqual(
      expect.arrayContaining(['list_annotations', 'get_annotation', 'assess_annotation_quality'])
    );

    await mod.executeClientTool('list_annotations', { chromosome: 'U00096', limit: 10 }, 'c1');
    expect(executeToolOnClient).toHaveBeenCalledWith(
      'list_annotations',
      { chromosome: 'U00096', limit: 10 },
      'c1',
      null
    );
  });

  it('NavigationTools exposes schemas and delegates navigation calls', async () => {
    const { server, executeToolOnClient } = createServer();
    const mod = new NavigationTools(server);
    expect(Object.keys(mod.getTools())).toEqual(
      expect.arrayContaining(['navigate_to_position', 'set_display_mode', 'create_genome_tab'])
    );

    await mod.executeClientTool('navigate_to_position', { chromosome: 'U00096', start: 100, end: 500 }, 'c1');
    expect(executeToolOnClient).toHaveBeenCalledWith(
      'navigate_to_position',
      { chromosome: 'U00096', start: 100, end: 500 },
      'c1'
    );
  });

  it('UtilityTools delegates utility actions and propagates backend errors', async () => {
    const { server, executeToolOnClient } = createServer(async name => {
      if (name === 'utility_toggle_settings_modal') throw new Error('window unavailable');
      return { success: true };
    });
    const mod = new UtilityTools(server);
    expect(Object.keys(mod.getTools())).toEqual(
      expect.arrayContaining(['manage_project', 'toggle_settings_modal', 'view_markdown_file'])
    );

    await mod.view_markdown_file({ filePath: '/tmp/notes.md' }, 'c1');
    expect(executeToolOnClient).toHaveBeenCalledWith('utility_view_markdown_file', { filePath: '/tmp/notes.md' }, 'c1');
    await expect(mod.toggle_settings_modal({ open: true }, 'c1')).rejects.toThrow('window unavailable');
  });
});
