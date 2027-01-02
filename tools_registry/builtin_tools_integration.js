/**
 * Built-in Tools Integration Module
 * Bridges ChatManager's built-in tools with the dynamic registry system
 * Provides seamless integration between native and dynamic tool execution
 */

class BuiltInToolsIntegration {
  constructor() {
    this.builtInToolsMap = new Map();
    this.registryPath = __dirname;
    this.initializeBuiltInToolsMapping();
  }

  /**
   * Initialize the mapping between built-in tools and their registry definitions
   */
  initializeBuiltInToolsMapping() {
    // Map registry tool names to ChatManager built-in methods
    this.builtInToolsMap.set('load_genome_file', {
      method: 'loadGenomeFile',
      category: 'file_loading',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('load_annotation_file', {
      method: 'loadAnnotationFile',
      category: 'file_loading',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('load_variant_file', {
      method: 'loadVariantFile',
      category: 'file_loading',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('load_reads_file', {
      method: 'loadReadsFile',
      category: 'file_loading',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('load_wig_tracks', {
      method: 'loadWigTracks',
      category: 'file_loading',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('load_operon_file', {
      method: 'loadOperonFile',
      category: 'file_loading',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_loaded_files_list', {
      method: 'getLoadedFilesList',
      category: 'file_loading',
      type: 'built-in',
      priority: 1,
    });

    // Additional built-in tools can be added here
    this.builtInToolsMap.set('navigate_to_position', {
      method: 'navigateToPosition',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('list_views', {
      method: 'listViews',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('open_new_view', {
      method: 'openNewView',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('switch_to_view', {
      method: 'switchToView',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('close_view', {
      method: 'closeView',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_current_state', {
      method: 'getCurrentState',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_sequence', {
      method: 'getSequence',
      category: 'sequence',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('compute_gc', {
      method: 'calculateGCContent',
      category: 'sequence',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('calc_region_gc', {
      method: 'calcRegionGc',
      category: 'sequence',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_working_directory', {
      method: 'getWorkingDirectory',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('set_working_directory', {
      method: 'setWorkingDirectory',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    // Task Management tools
    this.builtInToolsMap.set('add_task', {
      method: 'addTask',
      category: 'task_management',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('update_task', {
      method: 'updateTask',
      category: 'task_management',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('list_tasks', {
      method: 'listTasks',
      category: 'task_management',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('clear_tasks', {
      method: 'clearTasks',
      category: 'task_management',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('delete_task', {
      method: 'deleteTask',
      category: 'task_management',
      type: 'built-in',
      priority: 1,
    });

    // Database tools - UniProt
    this.builtInToolsMap.set('search_uniprot_database', {
      method: 'searchUniProtDatabase',
      category: 'database',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('advanced_uniprot_search', {
      method: 'advancedUniProtSearch',
      category: 'database',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('get_uniprot_entry', {
      method: 'getUniProtEntry',
      category: 'database',
      type: 'built-in',
      priority: 1,
    });

    // Database tools - InterPro
    this.builtInToolsMap.set('analyze_interpro_domains', {
      method: 'analyzeInterProDomains',
      category: 'database',
      type: 'built-in',
      priority: 1,
    });

    // Database tools - AlphaFold
    this.builtInToolsMap.set('search_alphafold_structures', {
      method: 'searchAlphaFoldStructures',
      category: 'protein',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('fetch_alphafold_structure', {
      method: 'fetchAlphaFoldStructure',
      category: 'protein',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('open_protein_viewer', {
      method: 'openProteinViewer',
      category: 'protein',
      type: 'built-in',
      priority: 1,
    });

    // Database tools - PDB
    this.builtInToolsMap.set('search_pdb_structures', {
      method: 'searchPDBStructures',
      category: 'protein',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('search_interpro_entry', {
      method: 'searchInterProEntry',
      category: 'database',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('get_interpro_entry_details', {
      method: 'getInterProEntryDetails',
      category: 'database',
      type: 'built-in',
      priority: 2,
    });

    // Data management tools - Codon usage analysis
    this.builtInToolsMap.set('codon_usage_analysis', {
      method: 'codonUsageAnalysis',
      category: 'data_management',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('genome_codon_usage_analysis', {
      method: 'genomeCodonUsageAnalysis',
      category: 'data_management',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('evo2_generate', {
      method: 'evo2Generate',
      category: 'external_apis',
      type: 'built-in',
      priority: 1,
    });
    this.builtInToolsMap.set('evo2_get_result', {
      method: 'evo2GetResult',
      category: 'external_apis',
      type: 'built-in',
      priority: 1,
    });
    this.builtInToolsMap.set('evo2_cancel', {
      method: 'evo2Cancel',
      category: 'external_apis',
      type: 'built-in',
      priority: 1,
    });

    // BLAST Tools Integration
    // Legacy blast_search tool (maps to blastSearch)
    this.builtInToolsMap.set('blast_search', {
      method: 'blastSearch',
      category: 'external_apis',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('blast_search_online', {
      method: 'blastSearchOnline',
      category: 'external_apis',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('blast_search_local', {
      method: 'blastSearchLocal',
      category: 'external_apis',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('blast_search_batch', {
      method: 'blastSearchBatch',
      category: 'external_apis',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('blast_create_database', {
      method: 'blastCreateDatabase',
      category: 'database',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('blast_list_databases', {
      method: 'blastListDatabases',
      category: 'database',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('blast_delete_database', {
      method: 'blastDeleteDatabase',
      category: 'database',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('blast_create_db_from_genome', {
      method: 'blastCreateDbFromGenome',
      category: 'database',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('blast_create_protein_db_from_genome', {
      method: 'blastCreateProteinDbFromGenome',
      category: 'database',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('blast_filter_results', {
      method: 'blastFilterResults',
      category: 'data_management',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('blast_export_results', {
      method: 'blastExportResults',
      category: 'data_management',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('blast_detect_sequence_type', {
      method: 'blastDetectSequenceType',
      category: 'data_management',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('blast_validate_database', {
      method: 'blastValidateDatabase',
      category: 'database',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('blast_get_installation_status', {
      method: 'blastGetInstallationStatus',
      category: 'system',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('blast_create_quick_db_for_current_genome', {
      method: 'blastCreateQuickDbForCurrentGenome',
      category: 'database',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('blast_sequence_from_region', {
      method: 'blastSequenceFromRegion',
      category: 'external_apis',
      type: 'built-in',
      priority: 1,
    });

    // BLAST legacy aliases (map to same methods as primary entries)
    this.builtInToolsMap.set('batch_blast_search', {
      method: 'blastSearchBatch',
      category: 'external_apis',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('advanced_blast_search', {
      method: 'blastSearchOnline',
      category: 'external_apis',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('get_blast_databases', {
      method: 'blastListDatabases',
      category: 'database',
      type: 'built-in',
      priority: 2,
    });

    // Utility Tools
    this.builtInToolsMap.set('download_internet_file', {
      method: 'downloadInternetFile',
      category: 'utility',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('view_markdown_file', {
      method: 'viewMarkdownFile',
      category: 'utility',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('write_markdown_file', {
      method: 'writeMarkdownFile',
      category: 'utility',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('read_document', {
      method: 'readDocument',
      category: 'utility',
      type: 'built-in',
      priority: 2,
    });

    // System Tools - List Available Tools
    this.builtInToolsMap.set('list_available_tools', {
      method: 'listAvailableTools',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('list_action_topics', {
      method: 'listActionTopics',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('list_action_reports', {
      method: 'listActionReports',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('run_action_safety_test', {
      method: 'runActionSafetyTest',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('list_action_test_runs', {
      method: 'listActionTestRuns',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('open_action_topic', {
      method: 'openActionTopic',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('list_plugins', {method: 'listPlugins', category: 'plugin_management', type: 'built-in', priority: 2});
    this.builtInToolsMap.set('get_plugin_info', {method: 'getPluginInfo', category: 'plugin_management', type: 'built-in', priority: 2});
    this.builtInToolsMap.set('apply_track_preset', {method: 'applyTrackPreset', category: 'plugin_management', type: 'built-in', priority: 2});
    // System Tools - Agent Skills
    this.builtInToolsMap.set('list_skills', {
      method: 'listSkills',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_skill', {
      method: 'getSkill',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    // System Tools - Persistent Long-Term Memory (SQLite + FTS5)
    this.builtInToolsMap.set('remember_memory', {
      method: 'rememberMemory',
      category: 'system',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('recall_memory', {
      method: 'recallMemory',
      category: 'system',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('forget_memory', {
      method: 'forgetMemory',
      category: 'system',
      type: 'built-in',
      priority: 2,
    });

    // System Tools - Project-Aware Knowledge Base (SQLite + FTS5 + Entities + Revisions)
    this.builtInToolsMap.set('search_workspace', { method: 'searchWorkspace', category: 'system', type: 'built-in', priority: 2 });

    this.builtInToolsMap.set('kb_search', {
      method: 'kbSearch',
      category: 'system',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('kb_get', {
      method: 'kbGet',
      category: 'system',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('kb_upsert', {
      method: 'kbUpsert',
      category: 'system',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('kb_archive', {
      method: 'kbArchive',
      category: 'system',
      type: 'built-in',
      priority: 2,
    });

    // Navigation & View Control Tools
    this.builtInToolsMap.set('zoom_in', {
      method: 'zoomIn',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('zoom_out', {
      method: 'zoomOut',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('pan_left', {
      method: 'panLeft',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('pan_right', {
      method: 'panRight',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('jump_to_gene', {
      method: 'jumpToGene',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('find_gene_by_name', {
      method: 'searchGeneByName',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    // Legacy alias: find_gene → find_gene_by_name
    this.builtInToolsMap.set('find_gene', {
      method: 'searchGeneByName',
      category: 'navigation',
      type: 'built-in',
      priority: 2, // lower priority than find_gene_by_name
    });

    this.builtInToolsMap.set('search_features', {
      method: 'searchFeatures',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('zoom_to_gene', {
      method: 'zoomToGene',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    // Gene/Sequence Selection Tools
    this.builtInToolsMap.set('select_gene', {
      method: 'selectGene',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('select_sequence_region', {
      method: 'selectSequenceRegion',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    // Positional region highlights (persistent boxes; distinct from selection)
    this.builtInToolsMap.set('highlight_region', {
      method: 'highlightRegion',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('remove_highlight', {
      method: 'removeHighlight',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('list_highlights', {
      method: 'listHighlights',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('clear_highlights', {
      method: 'clearHighlights',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('save_view_state', {
      method: 'saveViewState',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('restore_view_state', {
      method: 'restoreViewState',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('bookmark_position', {
      method: 'bookmarkPosition',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_bookmarks', {
      method: 'getBookmarks',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    // Sequence Tools
    this.builtInToolsMap.set('translate_sequence', {
      method: 'executeMicrobeFunction_translateDNA',
      category: 'sequence',
      type: 'built-in',
      priority: 1,
      isAliasOf: 'translate_dna',
    });

    this.builtInToolsMap.set('translate_dna', {
      method: 'executeMicrobeFunction_translateDNA',
      category: 'sequence',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('reverse_complement', {
      method: 'reverseComplement',
      category: 'sequence',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('search_sequence_motif', {
      method: 'searchMotif',
      category: 'sequence',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_coding_sequence', {
      method: 'getCodingSequence',
      category: 'sequence',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('calculate_entropy', {
      method: 'executeMicrobeFunction_calculateEntropy',
      category: 'sequence',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('calculate_molecular_weight', {
      method: 'executeMicrobeFunction_calculateMolecularWeight',
      category: 'sequence',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('predict_promoter', {
      method: 'predictPromoter',
      category: 'sequence',
      type: 'built-in',
      priority: 2,
    });

    // Sequence Editing Tools
    this.builtInToolsMap.set('replace_sequence', {
      method: 'executeActionTool_replace_sequence',
      category: 'sequence_editing',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('delete_sequence', {
      method: 'executeActionTool_delete_sequence',
      category: 'sequence_editing',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('insert_sequence', {
      method: 'executeActionTool_insert_sequence',
      category: 'sequence_editing',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('copy_sequence', {
      method: 'executeActionTool_copy_sequence',
      category: 'sequence_editing',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('cut_sequence', {
      method: 'executeActionTool_cut_sequence',
      category: 'sequence_editing',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('paste_sequence', {
      method: 'executeActionTool_paste_sequence',
      category: 'sequence_editing',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('execute_actions', {
      method: 'executeActionTool_execute_actions',
      category: 'sequence_editing',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_action_list', {
      method: 'executeActionTool_get_action_list',
      category: 'sequence_editing',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('show_action_list', {
      method: 'executeActionTool_show_action_list',
      category: 'sequence_editing',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('clear_actions', {
      method: 'executeActionTool_clear_actions',
      category: 'sequence_editing',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_clipboard_content', {
      method: 'executeActionTool_get_clipboard_content',
      category: 'sequence_editing',
      type: 'built-in',
      priority: 1,
    });

    // Export Tools
    this.builtInToolsMap.set('export_fasta_sequence', {
      method: 'exportFastaSequence',
      category: 'file_operations',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('export_genbank_format', {
      method: 'exportGenBankFormat',
      category: 'file_operations',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('export_cds_fasta', {
      method: 'exportCDSFasta',
      category: 'file_operations',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('export_protein_fasta', {
      method: 'exportProteinFasta',
      category: 'file_operations',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('export_gff_annotations', {
      method: 'exportGFFAnnotations',
      category: 'file_operations',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('export_bed_format', {
      method: 'exportBEDFormat',
      category: 'file_operations',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('export_current_view_fasta', {
      method: 'exportCurrentViewFasta',
      category: 'file_operations',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('capture_snapshot', {
      method: 'captureScreenshot',
      category: 'file_operations',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('open_image_file', {
      method: 'openImageFile',
      category: 'file_operations',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('export_data', {
      method: 'exportData',
      category: 'file_operations',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('configure_export_settings', {
      method: 'configureExportSettings',
      category: 'file_operations',
      type: 'built-in',
      priority: 1,
    });

    // Annotation Tools
    this.builtInToolsMap.set('create_annotation', {
      method: 'createAnnotation',
      category: 'annotation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_gene_details', {
      method: 'getGeneDetails',
      category: 'annotation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_operons', {
      method: 'getOperons',
      category: 'annotation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_nearby_features', {
      method: 'getNearbyFeatures',
      category: 'annotation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('find_intergenic_regions', {
      method: 'findIntergenicRegions',
      category: 'annotation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('list_annotations', {
      method: 'listAnnotations',
      category: 'annotation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('assess_annotation_quality', {
      method: 'assessAnnotationQuality',
      category: 'annotation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('list_annotation_quality_candidates', {
      method: 'listAnnotationQualityCandidates',
      category: 'annotation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_annotation', {
      method: 'getAnnotation',
      category: 'annotation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('update_annotation', {
      method: 'updateAnnotation',
      category: 'annotation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('edit_annotation', {
      method: 'editAnnotation',
      category: 'annotation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('merge_gene_research_report', {
      method: 'mergeGeneResearchReport',
      category: 'annotation',
      type: 'built-in',
      priority: 1,
    });

    for (const [name, method] of Object.entries({
      resolve_annotation_target: 'resolveAnnotationTarget',
      create_annotation_changeset: 'createAnnotationChangeset',
      get_annotation_changeset: 'getAnnotationChangeset',
      list_annotation_changesets: 'listAnnotationChangesets',
      request_annotation_approval: 'requestAnnotationApproval',
      reject_annotation_changeset: 'rejectAnnotationChangeset',
      apply_annotation_changeset: 'applyAnnotationChangeset',
      rollback_annotation_changeset: 'rollbackAnnotationChangeset',
      get_annotation_audit: 'getAnnotationAudit',
      start_annotation_research: 'startAnnotationResearch',
      archive_annotation_research: 'archiveAnnotationResearch',
      get_annotation_research_workflow: 'getAnnotationResearchWorkflow',
      list_annotation_research_history: 'listAnnotationResearchHistory',
      cancel_annotation_research: 'cancelAnnotationResearch',
    })) {
      this.builtInToolsMap.set(name, {
        method,
        category: 'annotation',
        type: 'built-in',
        priority: 1,
      });
    }

    this.builtInToolsMap.set('delete_annotation', {
      method: 'deleteAnnotation',
      category: 'annotation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('search_annotations', {
      method: 'searchAnnotations',
      category: 'annotation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('bulk_update_annotations', {
      method: 'bulkUpdateAnnotations',
      category: 'annotation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('batch_create_annotations', {
      method: 'batchCreateAnnotations',
      category: 'annotation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_annotation_history', {
      method: 'getAnnotationHistory',
      category: 'annotation',
      type: 'built-in',
      priority: 1,
    });

    // Track & Display Tools
    this.builtInToolsMap.set('toggle_track', {
      method: 'toggleTrack',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('toggle_annotation_track', {
      method: 'toggleAnnotationTrack',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_track_status', {
      method: 'getTrackStatus',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    // Track Settings Tools
    this.builtInToolsMap.set('get_track_settings', {
      method: 'getTrackSettings',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('set_track_settings', {
      method: 'setTrackSettings',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_all_track_settings', {
      method: 'getAllTrackSettings',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('reset_track_settings', {
      method: 'resetTrackSettings',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_track_settings_schema', {
      method: 'getTrackSettingsSchema',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('batch_set_track_settings', {
      method: 'batchSetTrackSettings',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    // Primer Design Tools
    this.builtInToolsMap.set('calculate_primer_properties', {
      method: 'primerCalculateProperties',
      category: 'primer_design',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('design_primers', {
      method: 'primerDesign',
      category: 'primer_design',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('find_primer_binding_sites', {
      method: 'primerFindBindingSites',
      category: 'primer_design',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('save_primer', {
      method: 'primerAddAnnotation',
      category: 'primer_design',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('list_primers', {
      method: 'listPrimerAnnotations',
      category: 'primer_design',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('delete_primers', {
      method: 'clearPrimerAnnotations',
      category: 'primer_design',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('check_primer_dimer', {
      method: 'checkPrimerDimer',
      category: 'primer_design',
      type: 'built-in',
      priority: 1,
    });

    // Molecular Cloning & Closed-Loop Simulation Tools
    this.builtInToolsMap.set('plan_cloning_strategy', {
      method: 'planCloningStrategy',
      category: 'cloning',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('design_cloning_primers', {
      method: 'designCloningPrimers',
      category: 'cloning',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('simulate_cloning', {
      method: 'simulateCloning',
      category: 'cloning',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('verify_cloning_construct', {
      method: 'verifyCloningConstruct',
      category: 'cloning',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('design_and_verify_cloning', {
      method: 'designAndVerifyCloning',
      category: 'cloning',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('domesticate_sequence', {
      method: 'domesticateSequence',
      category: 'cloning',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('list_cloning_constructs', {
      method: 'listCloningConstructs',
      category: 'cloning',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_cloning_construct', {
      method: 'getCloningConstruct',
      category: 'cloning',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('open_construct_in_tab', {
      method: 'openConstructInTab',
      category: 'cloning',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('design_verification_primers', {
      method: 'designVerificationPrimers',
      category: 'cloning',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('export_cloning_protocol', {
      method: 'exportCloningProtocol',
      category: 'cloning',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('run_experiment_design_workflow', {
      method: 'runExperimentDesignWorkflow',
      category: 'cloning',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('optimize_diagnostic_digest', {
      method: 'optimizeDiagnosticDigest',
      category: 'cloning',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('optimize_pcr_primers', {
      method: 'optimizePcrPrimers',
      category: 'primer_design',
      type: 'built-in',
      priority: 1,
    });

    // Experimental Protocol & Commercial Kit Management Tools
    this.builtInToolsMap.set('list_protocols', {
      method: 'listProtocols',
      category: 'protocol_management',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_protocol', {
      method: 'getProtocol',
      category: 'protocol_management',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('select_experiment_protocols', {
      method: 'selectExperimentProtocols',
      category: 'protocol_management',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('calculate_protocol_mix', {
      method: 'calculateProtocolMix',
      category: 'protocol_management',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('save_custom_protocol', {
      method: 'saveCustomProtocol',
      category: 'protocol_management',
      type: 'built-in',
      priority: 2,
    });
    // Deprecated tool names (add_primer_annotation/list_primer_annotations/
    // clear_primer_annotations) are normalized to the canonical names by
    // ToolExecutionService.legacyAliases, so they are not mapped here.

    // Restriction Analysis Tools
    this.builtInToolsMap.set('search_pattern', {
      method: 'searchPattern',
      category: 'sequence',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('find_restriction_sites', {
      method: 'findRestrictionSites',
      category: 'sequence',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('virtual_digest', {
      method: 'virtualDigest',
      category: 'sequence',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('list_restriction_enzymes', {
      method: 'listRestrictionEnzymes',
      category: 'sequence',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('simulate_gel_electrophoresis', {
      method: 'simulateGelElectrophoresis',
      category: 'sequence',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('list_dna_markers', {
      method: 'listDnaMarkers',
      category: 'sequence',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_dna_marker_info', {
      method: 'getDnaMarkerInfo',
      category: 'sequence',
      type: 'built-in',
      priority: 1,
    });

    // Multi-window Tools
    this.builtInToolsMap.set('list_genome_tabs', {
      method: 'listGenomeTabs',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('set_display_mode', {
      method: 'setDisplayMode',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('create_genome_tab', {
      method: 'createGenomeTab',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('close_genome_tab', {
      method: 'closeGenomeTab',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('detach_genome_tab', {
      method: 'detachGenomeTab',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('reorder_genome_tabs', {
      method: 'reorderGenomeTabs',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('open_plasmid_analysis', {
      method: 'openPlasmidAnalysis',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('export_plasmid_map', {
      method: 'exportPlasmidMap',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('switch_genome_tab', {
      method: 'switchGenomeTab',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('run_on_tabs', {
      method: 'runOnTabs',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('compare_genomes', {
      method: 'compareGenomes',
      category: 'navigation',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('list_analysis_runs', {
      method: 'listAnalysisRuns',
      category: 'navigation',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('get_analysis_run', {
      method: 'getAnalysisRun',
      category: 'navigation',
      type: 'built-in',
      priority: 2,
    });

    // System Tools
    this.builtInToolsMap.set('get_chromosome_list', {
      method: 'getChromosomeList',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('manage_project', {
      method: 'manageProject',
      category: 'utility',
      type: 'built-in',
      priority: 1,
    });

    // Settings Modal Tools
    this.builtInToolsMap.set('toggle_settings_modal', {
      method: 'toggleSettingsModal',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('toggle_gel_electrophoresis', {
      method: 'toggleGelElectrophoresis',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('toggle_dna_marker_browser', {
      method: 'toggleDnaMarkerBrowser',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('toggle_restriction_enzyme_browser', {
      method: 'toggleRestrictionEnzymeBrowser',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_circular_genome_settings', {
      method: 'getCircosSettings',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('set_circular_genome_settings', {
      method: 'setCircosSettings',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('toggle_circular_genome_plotter', {
      method: 'toggleCircosGenomePlotter',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('list_ui_actions', {
      method: 'listUiActions',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('run_ui_action', {
      method: 'runUiAction',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('toggle_chatbox', {
      method: 'toggleChatBox',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('set_panel_layout', {
      method: 'setPanelLayout',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('get_viewer_layout', {
      method: 'getViewerLayout',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('set_viewer_layout', {
      method: 'setViewerLayout',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('observe_ui', {
      method: 'observeUi',
      category: 'system',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('interact_ui', {
      method: 'interactUi',
      category: 'system',
      type: 'built-in',
      priority: 2,
    });

    this.builtInToolsMap.set('set_chatbox_layout', {
      method: 'setChatBoxLayout',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('set_chatbox_minimized', {
      method: 'setChatBoxMinimized',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('toggle_sidebar', {
      method: 'toggleSidebar',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('toggle_sidebar_panel', {
      method: 'toggleSidebarPanel',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('toggle_top_banner', {
      method: 'toggleTopBanner',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    this.builtInToolsMap.set('switch_ui_style', {
      method: 'switchUiStyle',
      category: 'system',
      type: 'built-in',
      priority: 1,
    });

    // Benchmark tools
    this.builtInToolsMap.set('open_benchmark', {
      method: 'openBenchmark',
      category: 'benchmark',
      type: 'built-in',
      priority: 1,
    });
    this.builtInToolsMap.set('start_benchmark', {
      method: 'startBenchmark',
      category: 'benchmark',
      type: 'built-in',
      priority: 1,
    });
    this.builtInToolsMap.set('stop_benchmark', {
      method: 'stopBenchmark',
      category: 'benchmark',
      type: 'built-in',
      priority: 1,
    });
    this.builtInToolsMap.set('pause_benchmark', {
      method: 'pauseBenchmark',
      category: 'benchmark',
      type: 'built-in',
      priority: 1,
    });
    this.builtInToolsMap.set('resume_benchmark', {
      method: 'resumeBenchmark',
      category: 'benchmark',
      type: 'built-in',
      priority: 1,
    });
    this.builtInToolsMap.set('get_benchmark_results', {
      method: 'getBenchmarkResults',
      category: 'benchmark',
      type: 'built-in',
      priority: 1,
    });
    this.builtInToolsMap.set('get_benchmark_status', {
      method: 'getBenchmarkStatus',
      category: 'benchmark',
      type: 'built-in',
      priority: 1,
    });
    this.builtInToolsMap.set('export_benchmark_results', {
      method: 'exportBenchmarkResults',
      category: 'benchmark',
      type: 'built-in',
      priority: 1,
    });

    console.log(`✅ Built-in Tools Integration: Mapped ${this.builtInToolsMap.size} built-in tools`);
  }

  /**
   * Check if a tool is built-in
   */
  isBuiltInTool(toolName) {
    return this.builtInToolsMap.has(toolName);
  }

  /**
   * Get built-in tool information
   */
  getBuiltInToolInfo(toolName) {
    return this.builtInToolsMap.get(toolName);
  }

  /**
   * Execute a built-in tool via ChatManager
   */
  async executeBuiltInTool(toolName, parameters, chatManagerInstance) {
    if (!this.isBuiltInTool(toolName)) {
      throw new Error(`Tool ${toolName} is not a built-in tool`);
    }

    if (!chatManagerInstance) {
      throw new Error('ChatManager instance not provided for built-in tool execution');
    }

    const toolInfo = this.getBuiltInToolInfo(toolName);
    const methodName = toolInfo.method;

    console.log(`🔧 [Built-in Tools] Executing built-in tool: ${toolName} -> ${methodName}`);

    try {
      // Check if the method exists on the ChatManager instance
      if (typeof chatManagerInstance[methodName] !== 'function') {
        throw new Error(`Method ${methodName} not found on ChatManager instance`);
      }

      // Execute the built-in method
      const startTime = Date.now();
      const result = await chatManagerInstance[methodName](parameters);
      const executionTime = Date.now() - startTime;

      console.log(`✅ [Built-in Tools] Tool ${toolName} executed successfully in ${executionTime}ms`);

      return {
        success: true,
        tool: toolName,
        method: methodName,
        result: result,
        executionTime: executionTime,
        timestamp: new Date().toISOString(),
        type: 'built-in',
      };
    } catch (error) {
      console.error(`❌ [Built-in Tools] Tool ${toolName} execution failed:`, error);
      throw new Error(`Built-in tool execution failed: ${error.message}`);
    }
  }

  /**
   * Get all built-in tools for a specific category
   */
  getBuiltInToolsByCategory(category) {
    const tools = [];
    for (const [toolName, toolInfo] of this.builtInToolsMap.entries()) {
      if (toolInfo.category === category) {
        tools.push({
          name: toolName,
          ...toolInfo,
        });
      }
    }
    return tools;
  }

  /**
   * Get enhanced file loading intent detection patterns
   */
  getFileLoadingIntentPatterns() {
    return {
      // Direct file path patterns
      file_path:
        /[\w\-\\./]+\.(fasta|fa|fas|fna|genbank|gbk|gbff|gb|gff|gff3|bed|gtf|vcf|sam|bam|wig|bw|bigwig|(?:bedgraph|bdg)(?:\.gz)?|json|csv|txt)$/i,

      // Quoted file paths
      quoted_path:
        /"[^"]*\.(fasta|fa|fas|fna|genbank|gbk|gbff|gb|gff|gff3|bed|gtf|vcf|sam|bam|wig|bw|bigwig|(?:bedgraph|bdg)(?:\.gz)?|json|csv|txt)"/i,

      // Load commands with file types
      load_genome:
        /\b(load|open|import)\s+.*?\b(genomes?|fasta|fa|fas|fna|genbank|gbk|gbff|gb)\b|(?:打开|加载|载入|导入).*?(?:基因组|fasta|fa|fas|fna|genbank|gbk|gbff|gb)/i,
      load_annotation: /\b(load|open|import)\s+.*?\b(annotations?|gff|bed|gtf)\b/i,
      load_variant: /(load|open|import)\s+(variant|vcf|mutation)\s+(file)?/i,
      load_reads: /(load|open|import)\s+(reads|sam|bam|alignment)\s+(file)?/i,
      load_wig: /\b(load|open|import)\s+.*?\b(wig|wiggle|bigwig|bedgraph|bdg|tracks?)\b/i,
      load_operon: /(load|open|import)\s+(operon|operons|regulatory)\s+(file)?/i,

      // Generic file loading
      load_file: /\b(load|open|import)\s+.*?\b(files?|data)\b|(?:打开|加载|载入|导入).*?(?:文件|数据)/i,

      // File extensions in context
      has_extension:
        /\.(fasta|fa|fas|fna|genbank|gbk|gbff|gb|gff|gff3|bed|gtf|vcf|sam|bam|wig|bw|bigwig|(?:bedgraph|bdg)(?:\.gz)?|json|csv|txt)/i,
    };
  }

  /**
   * Analyze query for built-in tool relevance with enhanced file loading detection
   */
  analyzeBuiltInToolRelevance(query) {
    const queryLower = query.toLowerCase();
    const patterns = this.getFileLoadingIntentPatterns();
    const relevantTools = [];
    const requestLanguage = require('../src/renderer/modules/chat/services/RequestLanguage');
    const workspaceTool = requestLanguage.workspaceAction(query);
    if (
      [
        'close_genome_tab',
        'detach_genome_tab',
        'reorder_genome_tabs',
        'open_plasmid_analysis',
        'export_plasmid_map',
      ].includes(workspaceTool)
    ) {
      relevantTools.push({ name: workspaceTool, confidence: 0.99, reason: 'Explicit workspace action' });
    }
    if (/\bevo\s*2\b|\bnvidia\b|\b(generate|extend)\s+.*?\b(dna|sequences?)\b/i.test(query)) {
      for (const name of ['evo2_generate', 'evo2_get_result', 'evo2_cancel']) {
        relevantTools.push({ name, confidence: 0.95, reason: 'Evo 2 DNA generation workflow' });
      }
    }

    if (
      /\b(?:work(?:ing)?\s*dir(?:ectory)?|current\s+(?:dir(?:ectory)?|folder)|cwd|pwd)\b|工作目录|当前目录|保存路径|下载到哪里/i.test(
        query
      )
    ) {
      relevantTools.push({ name: 'get_working_directory', confidence: 1, reason: 'Working directory query' });
    }
    // Check for system management patterns (working directory, etc.)
    if (
      /\b(set|change|working|directory|folder|path|cd|current)\b/i.test(query) &&
      (/\b(working\s+directory|current\s+directory|set\s+directory|change\s+directory)\b/i.test(query) ||
        /\b(working\s+dir|current\s+dir|set\s+working|change\s+working)\b/i.test(query))
    ) {
      relevantTools.push({
        name: 'set_working_directory',
        confidence: 0.9,
        reason: 'Working directory management keywords detected',
      });
    }

    // Check for list_available_tools patterns
    if (
      /\b(list|show|display|what|available|all)\s+.*?\b(tools?|functions?|capabilities?|commands?)\b/i.test(query) ||
      /\b(tools?|functions?|capabilities?)\s+.*?\b(list|available|all|show)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'list_available_tools',
        confidence: 0.85,
        reason: 'Tool listing/discovery keywords detected',
      });
    }

    if (
      /\b(safety tests?|safety simulator|fault injection|action simulations?|simulate.*?actions?)\b|安全测试|故障注入|模拟测试/i.test(
        query
      )
    ) {
      relevantTools.push({ name: 'run_action_safety_test', confidence: 0.97, reason: 'Synthetic Actions tests' });
    }
    if (
      /\b(tests?|simulations?|simulator)\b.*?\b(audit|history|results?|runs?|logs?)\b|\b(audit|history)\b.*?\b(tests?|simulations?)\b|(?:测试|模拟).*?(?:历史|记录|结果|审计)|审计.*?测试/i.test(
        query
      )
    ) {
      relevantTools.push({ name: 'list_action_test_runs', confidence: 0.96, reason: 'Actions simulation audit' });
    }

    if (
      /\bactions?\s+.*?\b(workspaces?|libraries|library|history|notes?|tabs?|projects?)\b|操作.*?(工作区|项目库|历史|笔记|标签页)/i.test(
        query
      )
    ) {
      relevantTools.push({ name: 'list_action_topics', confidence: 0.95, reason: 'Actions workspace state' });
      relevantTools.push({ name: 'open_action_topic', confidence: 0.9, reason: 'Show an Actions workspace pane' });
    }
    if (
      /\b(actions?|imported|local|pcr|cloning|assembly|mutagenesis)\b.*?\breports?\b|导入.*?报告|实验报告|报告列表|查看.*?报告|打开.*?报告/i.test(
        query
      )
    ) {
      relevantTools.push({ name: 'list_action_reports', confidence: 0.95, reason: 'Window-local report inventory' });
      if (/\b(open|show|display|view)\b|打开|显示|查看/i.test(query)) {
        relevantTools.push({ name: 'open_action_topic', confidence: 0.9, reason: 'View a local report' });
      }
    }
    if (
      /\b(action topics?|actions (menu|reference)|cloning|ligation|pcr|mutagenesis|gateway|gibson|nebuilder|in-fusion|topo|dna assembly|linearize|single.stranded|anneal oligos?|make (rna|protein))\b|克隆|连接概览|线性连接|聚合酶链式反应|诱变|组装|线性化|单链|退火|生成蛋白质|生成\s*RNA/i.test(
        query
      )
    ) {
      relevantTools.push({ name: 'list_action_topics', confidence: 0.85, reason: 'Actions reference topic' });
      if (
        /\b(open|show|display|view)\b|打开|显示|查看/i.test(query) &&
        !relevantTools.some(tool => tool.name === 'open_action_topic')
      ) {
        relevantTools.push({ name: 'open_action_topic', confidence: 0.9, reason: 'Open Actions reference' });
      }
    }

    // Check for multi-genome / cross-window comparison patterns
    if (
      /\b(compare|across|all|both|every|multiple|other)\s+.*?\b(genomes?|strains?|windows?|tabs?|assemblies?)\b/i.test(
        query
      ) ||
      /\b(genomes?|strains?|windows?|tabs?)\s+.*?\b(compare|comparison|differences?|diff|parallel|all)\b/i.test(
        query
      ) ||
      /(比较|对比|跨|所有|多个|全部).*?(基因组|菌株|窗口|标签页)|(?:基因组|菌株|窗口).*?(对比|比较|差异)/i.test(query)
    ) {
      relevantTools.push({
        name: 'compare_genomes',
        confidence: 0.94,
        reason: 'Multi-genome comparative analysis keywords detected',
      });
      relevantTools.push({
        name: 'run_on_tabs',
        confidence: 0.92,
        reason: 'Multi-genome / cross-window comparison keywords detected',
      });
      relevantTools.push({
        name: 'list_genome_tabs',
        confidence: 0.88,
        reason: 'Multi-genome window discovery keywords detected',
      });
    }

    // Check for saved comparative analysis run / provenance recall patterns
    if (
      /\b(saved|previous|past|earlier|archived|list|show|get)\s+.*?\b(analysis\s+runs?|comparisons?|comparative\s+reports?)\b/i.test(
        query
      ) ||
      /\brun_[a-f0-9-]{8,}\b/i.test(query) ||
      /(之前|历史|已保存|归档).*?(比较|对比|分析记录|分析报告)/.test(query)
    ) {
      relevantTools.push({
        name: 'list_analysis_runs',
        confidence: 0.9,
        reason: 'Saved analysis run discovery keywords detected',
      });
      relevantTools.push({
        name: 'get_analysis_run',
        confidence: 0.9,
        reason: 'Saved analysis run retrieval keywords detected',
      });
    }

    // Check for Agent Skill discovery patterns
    if (
      /\b(list|show|display|what|available|which|any)\s+.*?\b(skills?|workflows?|playbooks?)\b/i.test(query) ||
      /\b(skills?|workflows?|playbooks?)\s+.*?\b(list|available|all|show|exist)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'list_skills',
        confidence: 0.85,
        reason: 'Skill listing/discovery keywords detected',
      });
    }

    if (/\bplugins?\b|插件/i.test(query)) {
      relevantTools.push({name: /details?|info|详情|信息/i.test(query) ? 'get_plugin_info' : 'list_plugins', confidence: 0.9, reason: 'Plugin query'});
    }
    if (
      /\b(apply|switch|use|set|change|restore|reset)\s+.*?\b(palettes?|presets?|track\s+colors?|annotation\s+colors?)\b/i.test(query) ||
      /\b(okabe[- ]?ito|circuit[- ]?parts|regulatory[- ]?spotlight|trackPresets?)\b/i.test(query) ||
      /(调色板|配色|预设|恢复.{0,6}颜色|恢复原色|色盲友好)/.test(query)
    ) {
      relevantTools.push({name: 'apply_track_preset', confidence: 0.92, reason: 'Track preset palette query'});
    }
    // Check for Agent Skill loading patterns
    if (
      /\b(use|run|apply|load|open|follow|execute)\s+.*?\b(skills?|workflows?|playbooks?)\b/i.test(query) ||
      /\b(skills?|workflows?)\s+.*?\b(for|to)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'get_skill',
        confidence: 0.8,
        reason: 'Skill invocation keywords detected',
      });
    }

    // Protocol & Commercial Kit Management keyword detection
    if (
      /\b(list|show|search|find|browse|available|which)\s+.*?\b(protocols?|kits?|polymerases?|master\s*mix(?:es)?|reagents?)\b/i.test(query) ||
      /\b(clonexpress|phanta\s*max|primestar|in-?fusion|fastdigest|rcutsmart|nebuilder|quickcut|dreamtaq|onetaq)\b/i.test(query) ||
      /(试剂盒|实验方案库|商业酶|聚合酶|诺唯赞|一步克隆)/i.test(query)
    ) {
      relevantTools.push({
        name: 'list_protocols',
        confidence: 0.85,
        reason: 'Protocol/commercial kit discovery keywords detected',
      });
      relevantTools.push({
        name: 'get_protocol',
        confidence: 0.8,
        reason: 'Protocol/commercial kit detail keywords detected',
      });
    }

    if (
      /\b(select|switch|choose|set|use)\s+.*?\b(protocol\s*preset|protocols?|kits?|vazyme|takara|neb|thermo)\b/i.test(query) ||
      /(切换|选择|设置).*?(试剂盒|Protocol|套装)/i.test(query)
    ) {
      relevantTools.push({
        name: 'select_experiment_protocols',
        confidence: 0.82,
        reason: 'Protocol preset selection keywords detected',
      });
    }

    if (
      /\b(calculate|compute|scale|prepare|make)\s+.*?\b(master\s*mix|reaction\s*mix|pipetting|stoichiometry|protocol\s*mix)\b/i.test(query) ||
      /(计算|配制).*?(反应体系|配液表|加样表|Master\s*Mix)/i.test(query)
    ) {
      relevantTools.push({
        name: 'calculate_protocol_mix',
        confidence: 0.88,
        reason: 'Protocol Master Mix calculation keywords detected',
      });
    }

    if (
      /\b(save|create|add|fork|import)\s+.*?\b(custom\s+protocol|protocols?|lab\s+sop|kit\s+protocol)\b/i.test(query) ||
      /(保存|新建|添加|自定义).*?(Protocol|实验方案|试剂盒)/i.test(query)
    ) {
      relevantTools.push({
        name: 'save_custom_protocol',
        confidence: 0.82,
        reason: 'Custom protocol authoring keywords detected',
      });
    }

    // Check for Persistent Long-Term Memory patterns
    if (
      /\b(remember|save|store|note|record)\s+.*?\b(preference|preferences|memory|memories|fact|decision|habit|future)\b/i.test(
        query
      ) ||
      /\b(keep\s+in\s+mind|remember\s+that)\b/i.test(query) ||
      /(记住|保存.*?记忆|记到.*?项目|长期记忆)/.test(query)
    ) {
      relevantTools.push({
        name: 'remember_memory',
        confidence: 0.85,
        reason: 'Long-term memory save keywords detected',
      });
    }

    if (
      /\b(recall|search|list|show|what)\s+.*?\b(memor(y|ies)|saved\s+preferences?)\b/i.test(query) ||
      /\bwhat\s+do\s+you\s+remember\b/i.test(query) ||
      /(回忆|查询.*?记忆|记得什么|长期记忆)/.test(query)
    ) {
      relevantTools.push({
        name: 'recall_memory',
        confidence: 0.85,
        reason: 'Long-term memory recall keywords detected',
      });
    }

    if (
      /\b(forget|delete|remove|clear)\s+.*?\b(memor(y|ies)|preference|preferences)\b/i.test(query) ||
      /(忘掉|忘记|删除.*?记忆|清除.*?记忆)/.test(query)
    ) {
      relevantTools.push({
        name: 'forget_memory',
        confidence: 0.85,
        reason: 'Long-term memory deletion keywords detected',
      });
    }

    // Check for Knowledge Base extraction, update, and search patterns
    if (
      /\b(knowledge\s*base|kb)\b/i.test(query) ||
      /\b(extract|save|store|update|merge|record|summarize)\s+.*?\b(knowledge|kb|findings?|notes?|literature|paper|pdf|webpage)\b/i.test(
        query
      ) ||
      /(知识库|存入.*?知识|更新.*?知识|提取.*?(?:信息|内容|结论|知识)|记录到.*?项目|归档.*?知识|整理.*?文献)/.test(
        query
      )
    ) {
      relevantTools.push(
        {
          name: 'kb_search',
          confidence: 0.9,
          reason: 'Knowledge base keywords detected',
        },
        {
          name: 'kb_get',
          confidence: 0.85,
          reason: 'Knowledge base detail lookup keywords detected',
        },
        {
          name: 'kb_upsert',
          confidence: 0.9,
          reason: 'Knowledge base extraction/update keywords detected',
        }
      );
    }

    if (/\b(archive|restore)\s+.*?\b(knowledge|kb|note|entry)\b/i.test(query) || /(归档|恢复).*?知识/.test(query)) {
      relevantTools.push({
        name: 'kb_archive',
        confidence: 0.85,
        reason: 'Knowledge base archive/restore keywords detected',
      });
    }

    // Check for download_internet_file patterns
    if (
      /\b(download|fetch|save|get)\s+.*?\b(file|url|link|internet|online|web)\b/i.test(query) ||
      /\b(download|fetch)\s+.*?\b(from|via)\s+.*?\b(web|internet|online|url)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'download_internet_file',
        confidence: 0.85,
        reason: 'Internet file download keywords detected',
      });
    }

    // Check for view_markdown_file patterns
    // Matches: "view the markdown file", "open README.md", "show/display/read the .md file",
    //          "open the guide markdown", "view documentation file"
    if (
      /\b(view|open|show|display|read|render)\s+.*?\b(markdown|\.md\b|readme)/i.test(query) ||
      /\b(markdown|\.md\b)\s+.*?\b(view|open|show|display|read|render|file)\b/i.test(query) ||
      /\b(view|open|show|display|read)\s+.*?\bmarkdown\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'view_markdown_file',
        confidence: 0.9,
        reason: 'Markdown file viewing keywords detected',
      });
    }

    // Check for write_markdown_file patterns (creating/saving/translating Markdown reports or notes)
    if (
      /\b(write|create|save|generate|export|translate)\s+.*?\b(markdown|\.md\b|reports?|documents?|notes?|summary|protocol)\b/i.test(
        query
      ) ||
      /\b(markdown|\.md\b|reports?)\s+.*?\b(write|create|save|generate|export|translate|file)\b/i.test(query) ||
      /(写|写入|生成|创建|保存|另存|导出|翻译).{0,24}(markdown|\.md\b|中文报告|英文报告|实验报告|实验设计报告|分析报告|总结报告|报告|文档)/i.test(
        query
      )
    ) {
      relevantTools.push({
        name: 'write_markdown_file',
        confidence: 0.93,
        reason: 'Markdown report or document writing keywords detected',
      });
    }

    // Check for read_document patterns (PDF, DOCX, XLSX, PPTX, paper/literature reading)
    if (
      /\.(pdf|docx|xlsx|pptx|rtf|csv|tsv|txt|html?)\b/i.test(query) ||
      /\b(read|extract|summarize|parse|search|inspect|analyze)\s+.*?\b(pdf|pdfs|document|documents|paper|papers|article|articles|literature|manuscript|protocol|report|spreadsheet|workbook|slides?|docx|xlsx|pptx|pages?)\b/i.test(
        query
      ) ||
      /\b(pdf|docx|xlsx|pptx|document|paper|literature)\s+.*?\b(content|text|pages?|summary|summarize|read|extract|table|methods?|results?|discussion|abstract)\b/i.test(
        query
      ) ||
      /(总结|阅读|读取|解析|提取|查看|分析|翻页|搜索).{0,16}(文献|论文|文章|pdf|文档|报告|表格|excel|word|ppt|幻灯片|正文|全文|第\s*\d+\s*页)/i.test(
        query
      ) ||
      /(pdf|文献|论文|文档).{0,16}(总结|概括|全文|正文|内容|读取|解析|提取|第\s*\d+\s*页)/i.test(query)
    ) {
      relevantTools.push({
        name: 'read_document',
        confidence: 0.92,
        reason: 'Document or PDF reading keywords detected',
      });
    }

    // Check for task tracking/management patterns
    if (
      /\b(task|tasks|todo|todos)\b/i.test(query) ||
      /\b(add|update|clear|list|show)\s+.*?\b(tasks?|todos?)\b/i.test(query)
    ) {
      relevantTools.push(
        {
          name: 'add_task',
          confidence: 0.9,
          reason: 'Task management keywords detected',
        },
        {
          name: 'update_task',
          confidence: 0.9,
          reason: 'Task management keywords detected',
        },
        {
          name: 'list_tasks',
          confidence: 0.9,
          reason: 'Task management keywords detected',
        },
        {
          name: 'clear_tasks',
          confidence: 0.9,
          reason: 'Task management keywords detected',
        },
        {
          name: 'delete_task',
          confidence: 0.9,
          reason: 'Task management keywords detected',
        }
      );
    }

    // Check for file loading patterns
    for (const [patternName, regex] of Object.entries(patterns)) {
      if (regex.test(query)) {
        console.log(`🎯 [Built-in Tools] File loading pattern detected: ${patternName}`);

        // Add relevant file loading tools based on pattern
        if (
          patternName.includes('genome') ||
          /\b(fasta|fa|fas|fna|genbank|gbk|gbff|gb)\b/i.test(queryLower) ||
          /\.(fasta|fa|fas|fna|genbank|gbk|gbff|gb)(?:\.gz)?\b/i.test(queryLower) ||
          /基因组/.test(query)
        ) {
          relevantTools.push({
            name: 'load_genome_file',
            confidence: 0.95,
            reason: `Genome file pattern detected: ${patternName}`,
          });
        }

        if (patternName.includes('annotation') || queryLower.includes('gff') || /\bbed\b/.test(queryLower)) {
          relevantTools.push({
            name: 'load_annotation_file',
            confidence: 0.95,
            reason: `Annotation file pattern detected: ${patternName}`,
          });
        }

        if (patternName.includes('variant') || queryLower.includes('vcf')) {
          relevantTools.push({
            name: 'load_variant_file',
            confidence: 0.95,
            reason: `Variant file pattern detected: ${patternName}`,
          });
        }

        if (patternName.includes('reads') || queryLower.includes('sam') || queryLower.includes('bam')) {
          relevantTools.push({
            name: 'load_reads_file',
            confidence: 0.95,
            reason: `Reads file pattern detected: ${patternName}`,
          });
        }

        if (patternName.includes('wig') || /\b(wig|bigwig|bedgraph|bdg|tracks?)\b/.test(queryLower)) {
          relevantTools.push({
            name: 'load_wig_tracks',
            confidence: 0.95,
            reason: `Quantitative track pattern detected: ${patternName}`,
          });
        }

        if (patternName.includes('operon') || queryLower.includes('regulatory')) {
          relevantTools.push({
            name: 'load_operon_file',
            confidence: 0.95,
            reason: `Operon file pattern detected: ${patternName}`,
          });
        }

        // Generic file loading - add all file loading tools with lower confidence
        if (patternName === 'load_file' || patternName === 'file_path') {
          const fileLoadingTools = this.getBuiltInToolsByCategory('file_loading');
          for (const tool of fileLoadingTools) {
            if (!relevantTools.some(t => t.name === tool.name)) {
              relevantTools.push({
                name: tool.name,
                confidence: 0.7,
                reason: `Generic file loading pattern detected: ${patternName}`,
              });
            }
          }
        }

        break; // Use first matching pattern for primary detection
      }
    }

    // Check for navigation patterns
    if (/\b(navigate|go\s+to|jump|position|location|show|display|view)\b/i.test(query)) {
      relevantTools.push({
        name: 'navigate_to_position',
        confidence: 0.9,
        reason: 'Navigation or visualization keywords detected',
      });
    }

    // Check for genomic region visualization patterns
    if (
      /\b(show|display|view).*\b(genomic|region|position|coordinate|chromosome)\b/i.test(query) ||
      /\b(genomic|region|position|coordinate|chromosome).*\b(from|to|between)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'navigate_to_position',
        confidence: 0.95,
        reason: 'Genomic region visualization request detected',
      });
    }

    // Check for chromosome list patterns
    // Matches: "list chromosomes", "get chromosome list", "show chromosomes"
    const chromPattern1 = /\b(list|get|show|display|what|available|all)\s+/i;
    const chromPattern2 = /\b(chromosomes?|contigs?|scaffolds?)\b/i;
    const chromPattern3 = /\b(list|names?|available|all|show|display)\b/i;
    if (
      (chromPattern1.test(query) && chromPattern2.test(query)) ||
      (chromPattern2.test(query) && chromPattern3.test(query))
    ) {
      relevantTools.push({
        name: 'get_chromosome_list',
        confidence: 0.95,
        reason: 'Chromosome/contig/scaffold listing keywords detected',
      });
    }

    // Check for zoom patterns
    if (/\b(zoom\s*in|magnify|enlarge|focus|scale\s*up)\b/i.test(query)) {
      relevantTools.push({
        name: 'zoom_in',
        confidence: 0.9,
        reason: 'Zoom in keywords detected',
      });
    }

    if (/\b(zoom\s*out|zoom\s*back|zoom\s*back\s*out|shrink|broader|wider)\b/i.test(query)) {
      relevantTools.push({
        name: 'zoom_out',
        confidence: 0.9,
        reason: 'Zoom out keywords detected',
      });
    }

    // Check for zoom-to-gene patterns
    // Matches: "zoom to gene lacZ", "zoom to the lacZ gene", "focus on gene", "center on gene",
    //          "fit gene in view", "zoom to fit gene", "show gene region"
    const zoomToGenePatterns = [
      /\b(zoom|focus|center)\s+.*?\b(to|on|fit|in)?\s*.*?\bgene\b/i,
      /\b(zoom\s+to)\s+.*?\b(gene|[a-z]{3,})\b/i,
      /\b(fit|show|display)\s+.*?\bgene\b.*?\b(view|region|in)\b/i,
    ];
    if (zoomToGenePatterns.some(pattern => pattern.test(query))) {
      relevantTools.push({
        name: 'zoom_to_gene',
        confidence: 0.95,
        reason: 'Zoom to gene / focus on gene keywords detected',
      });
    }

    // Check for gene navigation patterns
    // Supports intermediate words: "navigate to the gene thrA", "go to gene xyz"
    if (
      /\b(jump|go|navigate|move)\s+.*?\bgene\b/i.test(query) ||
      /\b(find|locate)\s+.*?\bgene\b/i.test(query) ||
      /\bgene\s+(name|location|position)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'jump_to_gene',
        confidence: 0.9,
        reason: 'Gene navigation keywords detected',
      });
    }

    // Check for gene/sequence selection patterns
    // Matches: "select gene lacZ", "select the gene", "highlight gene dnaA", "choose gene thrA"
    if (
      /\b(select|highlight|choose|pick|activate|set\s+selection)\s+.*?\bgene\b/i.test(query) ||
      /\bselect\s+.*?\b(lacZ|dnaA|thrA|araA|lysC|recA|gyrA|rpoB|trpA|pyrF|leuA|ilvA|metA|cysA|serA|proA|hisA|argA|valA|alaA|glyA|pheA|tyrA|trpA)/i.test(
        query
      ) ||
      /\bgene\s+(selection|selected|highlighted|active)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'select_gene',
        confidence: 0.9,
        reason: 'Gene selection/highlight keywords detected',
      });
    }

    // Check for sequence region selection patterns (for copy/extract/analysis).
    // "highlight" is intentionally excluded here — it routes to highlight_region,
    // the persistent-mark tool (see below).
    // Matches: "select region 1000-5000", "select the sequence from position X to Y"
    if (
      /\b(select|choose|pick)\s+.*?\b(region|range|sequence\s+region|interval|area)\b/i.test(query) ||
      /\b(select|choose)\s+.*?\b(position|coordinates?)\s+.*?\b(to|until|through|-)\b/i.test(query) ||
      /\bregion\s+(selection|selected|active)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'select_sequence_region',
        confidence: 0.9,
        reason: 'Sequence region selection keywords detected',
      });
    }

    // Check for persistent region-highlight patterns (draw a colored box over a
    // range; supports multiple/overlapping regions). Distinct from selection.
    // Matches: "highlight region 1000-2000", "mark the region 500-800",
    // "put a box on 10kb-12kb", "highlight from X to Y"
    if (
      /\b(highlight|mark|box|outline|annotate)\s+.*?\b(region|range|interval|area|position|coordinates?|from)\b/i.test(
        query
      ) ||
      /\b(highlight|mark)\s+\d/i.test(query) ||
      /\b(add|create|draw|put)\s+.*?\bhighlight\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'highlight_region',
        confidence: 0.92,
        reason: 'Persistent region-highlight keywords detected',
      });
    }

    // Remove a single highlight.
    // Matches: "remove the highlight ...", "unhighlight region ...", "delete highlight"
    if (
      /\b(remove|delete|clear|unhighlight|un-highlight)\s+.*?\bhighlight(s|ed)?\b/i.test(query) ||
      /\bunhighlight\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'remove_highlight',
        confidence: 0.85,
        reason: 'Remove-highlight keywords detected',
      });
    }

    // List highlights.
    // Matches: "list highlights", "show all highlighted regions", "what regions are highlighted"
    if (/\b(list|show|get|what)\s+.*?\bhighlight(s|ed)?\b/i.test(query) || /\bhighlighted\s+regions?\b/i.test(query)) {
      relevantTools.push({
        name: 'list_highlights',
        confidence: 0.85,
        reason: 'List-highlights keywords detected',
      });
    }

    // Clear all highlights.
    // Matches: "clear all highlights", "remove all highlights", "clear the highlights"
    if (/\b(clear|remove|delete|reset)\s+(all\s+)?highlight(s|ed)?\b/i.test(query)) {
      relevantTools.push({
        name: 'clear_highlights',
        confidence: 0.86,
        reason: 'Clear-all-highlights keywords detected',
      });
    }

    // Check for gene search patterns — SPECIFIC gene name/identifier lookup
    // Matches: "search for gene lacZ", "find gene b0062", "locate the gene called dnaA"
    // Does NOT match broad queries like "find kinase genes" (those go to search_features)
    if (
      /\b(search\s+for|find|look\s+up|locate)\s+(the\s+)?gene\b/i.test(query) ||
      /\bgene\s+(named|called|with\s+name)\b/i.test(query) ||
      /\bgene\s+search\b/i.test(query) ||
      /\blocus\s+tag\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'find_gene_by_name',
        confidence: 0.9,
        reason: 'Specific gene name/identifier lookup keywords detected',
      });
    }

    // Check for list_annotations patterns
    // Matches: "list annotations", "list all annotations", "show annotations in region",
    //          "display annotations", "list genes in region", "list features"
    if (
      /\b(list|show|display|get|view)\s+.*?\b(annotations?|genes?|features?)\b/i.test(query) &&
      !/\b(search|find|look\s+up)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'list_annotations',
        confidence: 0.95,
        reason: 'Annotation listing keywords detected (list/show/display annotations)',
      });
    }

    if (
      /\b(assess|evaluate|score|check)\s+.*?\b(annotation|gene|feature)\s+.*?\b(quality|completeness|confidence)\b/i.test(
        query
      ) ||
      /\b(annotation|gene|feature)\s+.*?\b(quality|completeness|confidence)\s+.*?\b(score|assessment|check)\b/i.test(
        query
      )
    ) {
      relevantTools.push({
        name: 'assess_annotation_quality',
        confidence: 0.97,
        reason: 'Single-feature annotation quality assessment keywords detected',
      });
    }

    if (
      /\b(find|list|rank|select|prioriti[sz]e)\s+.*?\b(low[- ]quality|poor|incomplete|hypothetical|uncharacteri[sz]ed)\s+.*?\b(annotations?|genes?|features?)\b/i.test(
        query
      ) ||
      /\b(annotations?|genes?|features?)\s+.*?\b(low[- ]quality|poor|incomplete|quality candidates?|quality ranking)\b/i.test(
        query
      )
    ) {
      relevantTools.push({
        name: 'list_annotation_quality_candidates',
        confidence: 0.98,
        reason: 'Genome-wide annotation quality prioritization keywords detected',
      });
    }

    // Check for get_annotation (single annotation details) patterns
    // Matches: "get annotation details for lacZ", "annotation details", "get details for gene"
    if (
      /\b(get|show|retrieve|fetch|lookup)\s+.*?\b(annotation|gene)\s+.*?\b(details?|info|information)\b/i.test(query) ||
      (/\b(annotation|gene)\s+.*?\b(details?|info|information)\b/i.test(query) &&
        !/\b(list|all|search|find)\b/i.test(query))
    ) {
      relevantTools.push({
        name: 'get_annotation',
        confidence: 0.95,
        reason: 'Single annotation detail lookup keywords detected',
      });
    }

    // Check for search_annotations patterns
    // Matches: "search for annotations matching X", "search annotations", "find annotations"
    if (/\b(search|find)\s+.*?\bannotations?\b/i.test(query) || /\bsearch\s+annotations?\b/i.test(query)) {
      relevantTools.push({
        name: 'search_annotations',
        confidence: 0.95,
        reason: 'Annotation search keywords detected',
      });
    }

    // Check for get_nearby_features patterns
    // Matches: "features near position X", "nearby features", "genes around position",
    //          "features within Xbp of position", "flanking features"
    if (
      /\b(nearby|near|close|around|surrounding|flanking|neighborhood)\s+.*?\b(features?|genes?)\b/i.test(query) ||
      /\b(features?|genes?)\s+.*?\b(near|nearby|close|around|surrounding|flanking)\b/i.test(query) ||
      /\b(get|find|show)\s+.*?\b(nearby|near|flanking)\s+.*?\b(features?|genes?)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'get_nearby_features',
        confidence: 0.95,
        reason: 'Nearby features query keywords detected',
      });
    }

    // Check for feature search patterns — BROAD search by annotation/function/type
    // Matches: "search for features", "find all tRNA", "search kinase genes"
    // Key distinction: "kinase genes" → search_features (functional keyword)
    //                 "gene lacZ" → find_gene_by_name (specific identifier)
    if (
      /\b(search|find|look\s+up)\s+.*?\bfeatures?\b/i.test(query) ||
      (/\bannotation\b/i.test(query) &&
        !relevantTools.some(
          t => t.name === 'list_annotations' || t.name === 'get_annotation' || t.name === 'search_annotations'
        )) ||
      /\b(all|every)\s+(genes?|proteins?|cds|trna|rrna)\b/i.test(query) ||
      /\bfeatures?\s+search\b/i.test(query) ||
      /\b(search|find)\s+.*?\b(genes?|proteins?)\s+(by|with|related\s+to|containing)\s+(function|type|annotation|activity)/i.test(
        query
      )
    ) {
      relevantTools.push({
        name: 'search_features',
        confidence: 0.9,
        reason: 'Broad feature search by function/type/annotation keywords detected',
      });
    }

    if (/\b(list|show|which|enumerate)\s+.*?\bviews?\b|(?:列出|显示|查看).*视图/i.test(query)) {
      relevantTools.push({ name: 'list_views', confidence: 0.95, reason: 'List views within a genome tab' });
    }
    if (
      /\b(list|show|which|switch|activate|select|go\s+to)\s+.*?\btabs?\b|(?:列出|显示|查看|切换|激活|转到).*标签页/i.test(
        query
      )
    ) {
      relevantTools.push({ name: 'list_genome_tabs', confidence: 0.95, reason: 'Identify genome tabs' });
      if (/\b(switch|activate|select|go\s+to)\b|切换|激活|转到/i.test(query)) {
        relevantTools.push({ name: 'switch_genome_tab', confidence: 0.96, reason: 'Switch genome tabs' });
      }
    }

    if (/(?:plasmid|质粒|基因组|genome)\s*(?:view|map|mode|视图|模式|图谱)/i.test(query)) {
      relevantTools.push({ name: 'set_display_mode', confidence: 0.99, reason: 'Genome display mode' });
    }
    if (/\bnew\s+(?:genome\s+)?tabs?\b|\bcreate\s+.*?\btabs?\b|(?:新建|创建|在新).*?(?:标签页|页签|tab)/i.test(query)) {
      relevantTools.push({ name: 'create_genome_tab', confidence: 0.99, reason: 'Create an independent genome tab' });
    }

    // Check for view management patterns
    // Patterns support: intermediate words (e.g., "switch to the analysis view"),
    // plural forms (views), and prepositions (go to, switch to)
    if (
      /\b(switch|change|activate|select|goto|go\s+to)\s+.*?\b(views?)\b/i.test(query) ||
      /\b(views?)\s+(switch|change|activate|select)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'switch_to_view',
        confidence: 0.85,
        reason: 'View switching keywords detected',
      });
    }

    // Check for new view patterns
    // Matches: "open a new view", "open three new views", "create 2 new views",
    // "new views for comparison", "open two views", "new view"
    if (
      /\b(open|create)\s+.*?\b(views?)\b/i.test(query) ||
      /\bnew\s+views?\b/i.test(query) ||
      /\b(views?)\s+for\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'open_new_view',
        confidence: 0.85,
        reason: 'New view keywords detected',
      });
    }

    // Check for close view patterns
    // Matches: "close all views", "close the second view", "close three views",
    // "remove multiple views", "close view"
    if (
      /\b(close|remove|delete|dismiss)\s+.*?\b(views?)\b/i.test(query) ||
      /\b(views?)\s+(close|remove|delete|dismiss)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'close_view',
        confidence: 0.85,
        reason: 'Close view keywords detected',
      });
    }

    // Check for pan/scroll patterns
    // Supports: "scroll to the left", "pan to the right by 1000bp", "scroll left"
    if (
      /\b(scroll|pan|move)\s+.*?\b(left|right|up|down)\b/i.test(query) ||
      /\b(scroll|pan)\s+(left|right|up|down)\b/i.test(query)
    ) {
      const direction = query.match(/\b(left|right)\b/i)?.[1]?.toLowerCase();
      if (direction === 'left') {
        relevantTools.push({ name: 'pan_left', confidence: 0.9, reason: 'Pan/scroll left keywords detected' });
      } else if (direction === 'right') {
        relevantTools.push({ name: 'pan_right', confidence: 0.9, reason: 'Pan/scroll right keywords detected' });
      } else {
        relevantTools.push({ name: 'pan_left', confidence: 0.7, reason: 'Pan/scroll direction detected' });
        relevantTools.push({ name: 'pan_right', confidence: 0.7, reason: 'Pan/scroll direction detected' });
      }
    }

    const namesImage = /\b(screenshots?|screen\s+shots?|images?|png|jpe?g)\b/i.test(query);
    const namesViewState = /\b(view\s+state|workspace|layout|configuration)\b/i.test(query);
    const namesSnapshot = /\bsnapshots?\b/i.test(query) && !namesViewState;
    const snapshotRequested =
      /截图|截取.{0,30}(?:视图|质粒图|屏幕)/.test(query) ||
      (!namesViewState && /\bcapture\s+.*?\b(tracks?|views?|plasmids?|application|app|window)\b/i.test(query)) ||
      ((namesImage || namesSnapshot) &&
        /\b(take|capture|save|export|app|application|interface|window|tracks?|viewer|view|screen|plasmids?)\b/i.test(
          query
        ));
    if (snapshotRequested) {
      relevantTools.push({ name: 'capture_snapshot', confidence: 0.95, reason: 'Image snapshot keywords detected' });
    }

    // Saving a restorable view state is a separate action from capturing an image.
    if (
      (!snapshotRequested || namesViewState) &&
      /\b(save|store|preserve|snapshot|capture)\s+.*?\b(view|state|workspace|layout|tracks?|configuration)\b/i.test(
        query
      )
    ) {
      relevantTools.push({ name: 'save_view_state', confidence: 0.9, reason: 'Save view state keywords detected' });
    }

    if (
      /\b(restore|load|reopen|return\s+to|go\s+back\s+to)\s+.*?\b(saved\s+view|view\s+state|workspace|snapshot|layout)\b/i.test(
        query
      ) ||
      /\b(saved\s+view|view\s+state|workspace|snapshot|layout)\s+.*?\b(restore|load|reopen)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'restore_view_state',
        confidence: 0.9,
        reason: 'Restore view state keywords detected',
      });
    }

    if (
      /\b(bookmark|mark|pin|flag)\s+.*?\b(position|location|region|spot)\b/i.test(query) ||
      /\b(save|store)\s+.*?\b(position|location|region|coordinates?|bookmarks?)\b/i.test(query) ||
      /\b(add|create|make)\s+.*?\bbookmarks?\b/i.test(query)
    ) {
      relevantTools.push({ name: 'bookmark_position', confidence: 0.9, reason: 'Bookmark position keywords detected' });
    }

    if (/\b(bookmarks?|saved\s+views?)\b/i.test(query) && /\b(list|get|show|display|view|all)\b/i.test(query)) {
      relevantTools.push({ name: 'get_bookmarks', confidence: 0.85, reason: 'List bookmarks keywords detected' });
    }

    const restrictionDisplayAction = requestLanguage.isRestrictionDisplayAction(query);
    if (restrictionDisplayAction) {
      relevantTools.push({
        name: 'toggle_track',
        confidence: 0.99,
        reason: 'Restriction-site overlay visibility requested',
      });
    }

    // Check for track toggle patterns
    // Supports: "toggle the coverage track", "show the gc track", "hide annotation track"
    if (
      /\b(toggle|show|hide|turn\s+(on|off)|enable|disable)\s+.*?\btrack\b/i.test(query) ||
      /\btrack\s+(toggle|show|hide|visibility|on|off)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'toggle_track',
        confidence: 0.9,
        reason: 'Track toggle keywords detected',
      });
    }

    // Check for track status/visibility patterns
    // Matches: "get track status", "track visibility", "which tracks are visible",
    //          "show track status", "current tracks"
    if (
      /\b(get|show|display|check|what|which)\s+.*?\btrack\s*(status|visibility|state)\b/i.test(query) ||
      /\btrack\s*(status|visibility|state)\b/i.test(query) ||
      /\b(which|what)\s+.*?\btracks?\s+.*?\b(visible|shown|hidden|active)\b/i.test(query) ||
      /\b(?:restriction\s+(?:sites?|enzymes?)|enzymes?)\s+(?:currently\s+)?(?:visible|shown|hidden|displayed|visibility)\b/i.test(
        query
      ) ||
      /(?:酶切位点|限制性(?:内切)?酶).*?(?:可见|显示状态|已隐藏)/.test(query)
    ) {
      relevantTools.push({
        name: 'get_track_status',
        confidence: 0.95,
        reason: 'Track status/visibility query keywords detected',
      });
    }

    // Check for delete_annotation patterns
    // Matches: "delete annotation", "remove annotation", "delete gene annotation"
    if (/\b(delete|remove|erase|drop)\s+.*?\b(annotation|gene|feature)\b/i.test(query)) {
      relevantTools.push({
        name: 'delete_annotation',
        confidence: 0.95,
        reason: 'Annotation deletion keywords detected',
      });
    }

    // Check for sequence analysis patterns
    if (/\b(sequence)\b/i.test(query)) {
      relevantTools.push({
        name: 'get_sequence',
        confidence: 0.9,
        reason: 'Sequence keyword detected',
      });
    }

    if (
      /\b(gc|content)\b/i.test(query) &&
      /\b(region|current\s+(view|region)|chromosome|chr|coordinate|position|genomic)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'calc_region_gc',
        confidence: 0.9,
        reason: 'Genomic region GC content keywords detected',
      });
    } else if (/\b(gc|content)\b/i.test(query)) {
      relevantTools.push({
        name: 'compute_gc',
        confidence: 0.8,
        reason: 'GC content keywords detected',
      });
    }

    if (
      /\b(calculate|compute|measure|determine)\s+.*?\b(entropy|complexity|information\s+content)\b/i.test(query) ||
      /\b(entropy|shannon)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'calculate_entropy',
        confidence: 0.85,
        reason: 'Sequence entropy keywords detected',
      });
    }

    if (
      /\b(calculate|compute|measure|determine)\s+.*?\b(molecular\s+weight|molar\s+mass|mw|daltons?)\b/i.test(query) ||
      /\b(molecular\s+weight|molar\s+mass)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'calculate_molecular_weight',
        confidence: 0.85,
        reason: 'Molecular weight keywords detected',
      });
    }

    // Check for export patterns
    if (/\b(export|save|download|write|output|capture|screenshot|snapshot|image)\b/i.test(query)) {
      if (
        /\b(open|view|show|display|preview)\s+.*?\b(image|screenshot|screen\s+shot|png|jpe?g|gif|webp|bmp|tiff?)\b/i.test(
          query
        ) ||
        /\b(image|screenshot|screen\s+shot|png|jpe?g|gif|webp|bmp|tiff?)\s+.*?\b(open|view|show|display|preview)\b/i.test(
          query
        )
      ) {
        relevantTools.push({
          name: 'open_image_file',
          confidence: 0.9,
          reason: 'Image viewing keywords detected',
        });
      }
      if (/\b(fasta|fa|sequence\s+file)\b/i.test(query) && !/\b(cds|protein|coding)\b/i.test(query)) {
        relevantTools.push({
          name: 'export_fasta_sequence',
          confidence: 0.9,
          reason: 'FASTA export keywords detected',
        });
      }
      if (/\b(genbank|gbk|gb)\b/i.test(query)) {
        relevantTools.push({
          name: 'export_genbank_format',
          confidence: 0.9,
          reason: 'GenBank export keywords detected',
        });
      }
      if (/\b(gff|gff3|annotation\s+format)\b/i.test(query)) {
        relevantTools.push({
          name: 'export_gff_annotations',
          confidence: 0.9,
          reason: 'GFF export keywords detected',
        });
      }
      if (/\b(bed|bed\s+format)\b/i.test(query)) {
        relevantTools.push({
          name: 'export_bed_format',
          confidence: 0.9,
          reason: 'BED export keywords detected',
        });
      }
      if (/\b(cds|coding\s+sequence)\b/i.test(query) && /\b(fasta|export|save)\b/i.test(query)) {
        relevantTools.push({
          name: 'export_cds_fasta',
          confidence: 0.9,
          reason: 'CDS FASTA export keywords detected',
        });
      }
      if (/\b(protein|amino\s+acid|peptide)\b/i.test(query) && /\b(fasta|export|save)\b/i.test(query)) {
        relevantTools.push({
          name: 'export_protein_fasta',
          confidence: 0.9,
          reason: 'Protein FASTA export keywords detected',
        });
      }
      if (
        /\b(current\s+view|visible\s+region|current\s+region)\b/i.test(query) &&
        /\b(fasta|export|save)\b/i.test(query)
      ) {
        relevantTools.push({
          name: 'export_current_view_fasta',
          confidence: 0.9,
          reason: 'Current view FASTA export keywords detected',
        });
      }
      // Generic export pattern
      if (!relevantTools.some(t => t.name.startsWith('export_') || t.name === 'capture_snapshot')) {
        relevantTools.push({
          name: 'export_fasta_sequence',
          confidence: 0.7,
          reason: 'Generic export keywords detected',
        });
      }
    }

    // Check for sequence editing patterns
    // Supports intermediate words: "replace the sequence at position 100", "edit the sequence here"
    if (
      /\b(replace|substitute|swap)\s+.*?\b(sequence|region|bases?|nucleotides?)\b/i.test(query) ||
      /\b(edit|modify)\s+.*?\bsequence\b/i.test(query) ||
      /\bmutate\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'replace_sequence',
        confidence: 0.9,
        reason: 'Sequence replacement/editing keywords detected',
      });
    }

    if (/\b(delete|remove)\s+.*?\b(sequence|region|bases?|nucleotides?)\b/i.test(query)) {
      relevantTools.push({
        name: 'delete_sequence',
        confidence: 0.9,
        reason: 'Sequence deletion keywords detected',
      });
    }

    if (/\b(insert|add)\s+.*?\b(sequence|bases?|nucleotides?)\b/i.test(query)) {
      relevantTools.push({
        name: 'insert_sequence',
        confidence: 0.9,
        reason: 'Sequence insertion keywords detected',
      });
    }

    if (
      /\b(show|display|open|view|inspect|get|list)\s+.*?\b(action\s+list|actions?\s+queue|sequence\s+editing\s+queue)\b/i.test(
        query
      ) ||
      /\b(action\s+list|actions?\s+queue|sequence\s+editing\s+queue)\s+.*?\b(show|display|open|view|inspect|get|list)\b/i.test(
        query
      )
    ) {
      relevantTools.push(
        {
          name: 'show_action_list',
          confidence: 0.95,
          reason: 'Action list interface keywords detected',
        },
        {
          name: 'get_action_list',
          confidence: 0.9,
          reason: 'Action queue inspection keywords detected',
        }
      );
    }

    // Check for clipboard content patterns
    // Matches: "get clipboard content", "what is in the clipboard", "show clipboard",
    //          "check clipboard", "clipboard content", "what was copied"
    if (
      /\b(clipboard)\s+.*?\b(content|contents?|data|sequence|what|show|get|check)\b/i.test(query) ||
      /\b(get|show|check|display|view|what)\s+.*?\bclipboard\b/i.test(query) ||
      /\b(what)\s+.*?\b(copied|cut|in)\s+.*?\b(clipboard)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'get_clipboard_content',
        confidence: 0.95,
        reason: 'Clipboard content query keywords detected',
      });
    }

    // Check for track settings patterns
    if (
      /\b(track\s+settings?|track\s+options?|track\s+config|configure\s+track|display\s+settings?|track\s+styling?)\b/i.test(
        query
      ) ||
      /\b(configure|set|change|adjust|update|reset|get|show|view|retrieve)\s+.*?\b(track\s+settings?|track\s+options?|track\s+configs?)\b/i.test(
        query
      )
    ) {
      relevantTools.push({
        name: 'get_track_settings',
        confidence: 0.85,
        reason: 'Track settings keywords detected',
      });
      relevantTools.push({
        name: 'set_track_settings',
        confidence: 0.85,
        reason: 'Track settings configuration keywords detected',
      });
      relevantTools.push({
        name: 'get_all_track_settings',
        confidence: 0.8,
        reason: 'Track settings query keywords detected',
      });
      relevantTools.push({
        name: 'reset_track_settings',
        confidence: 0.8,
        reason: 'Track settings reset keywords detected',
      });
      relevantTools.push({
        name: 'get_track_settings_schema',
        confidence: 0.8,
        reason: 'Track settings schema query keywords detected',
      });
      relevantTools.push({
        name: 'batch_set_track_settings',
        confidence: 0.8,
        reason: 'Batch track settings configuration keywords detected',
      });
    }

    if (
      /\b(projects?|project\s*manager|manage_project|subfolders?|experiments?)\b|\.gai\b|实验(?:记录|审核|报告)|项目|工程管理|文件夹|重复文件|已?选中(?:的)?文件/i.test(
        query
      ) ||
      /\b(create|rename|move|delete|organize|import|archive|backup|restore|duplicate|remove|copy|paste|cut|validate|group|preview|selected|visible|find|list)\b.*?\b(folders?|files?)\b|\bbatch\s+rename\b|批量重命名|(?:整理|移动|导入|重命名|删除|查找|复制|粘贴|剪切|检查|预览|列出|显示).*?文件/i.test(
        query
      )
    ) {
      relevantTools.push({ name: 'manage_project', confidence: 0.98, reason: 'Project or project file management' });
    }

    // Check for export settings / preferences configuration
    if (
      /\b(open|show|display|launch|configure|edit|change|manage|set)\s+.*?\bexport\s+(settings?|preferences?|options?|config(?:uration)?)\b/i.test(
        query
      ) ||
      /\bexport\s+(settings?|preferences?|config(?:uration)?)\s+(dialog|modal|panel|window)\b/i.test(query) ||
      /(打开|显示|配置|修改|设置).*?导出(设置|偏好|选项|配置)/.test(query)
    ) {
      relevantTools.push({
        name: 'configure_export_settings',
        confidence: 0.96,
        reason: 'Export settings configuration requested',
      });
    }

    // Check for settings modal open/close/toggle patterns
    if (
      /\b(open|close|show|hide|toggle|launch|display)\s+(settings?|config|preferences?|options?)\b/i.test(query) ||
      /\b(settings?|config|preferences?)\s+(modal|panel|window|dialog)\b/i.test(query) ||
      /\b(llm\s+config|chatbox\s+settings|general\s+settings|track\s+settings|mcp\s+settings|agent\s+settings|multi[-\s]?agent\s+settings|view\s+settings|search\s+settings|gene\s+detail\s+settings|external\s+tools?\s+settings|plugin\s+(management|settings)|literature\s+settings)\b/i.test(
        query
      ) ||
      /\bconfigure\s+(llm|model|chat|agent|mcp|track|search|plugin)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'toggle_settings_modal',
        confidence: 0.9,
        reason: 'Settings modal open/close/toggle keywords detected',
      });
    }

    const circosTarget =
      /\b(?:circos|circular\s+(?:(?:genome\s+)?plot(?:s|ters?)?|settings)|genome\s+circles?)\b|环形基因组(?:图|绘图)|基因组环图|环图|圈图/i;
    if (
      circosTarget.test(query) ||
      /绘图参数|染色体间距|半径|连线不透明度|图例|显示刻度|隐藏刻度|\b(?:plot radius|chromosome gap|legend (?:opacity|position)|inner radius ratio|gene track height)\b/i.test(
        query
      )
    ) {
      relevantTools.push(
        {
          name: 'get_circular_genome_settings',
          confidence: 0.97,
          reason: 'Inspect circular plot parameters and tracks',
        },
        { name: 'set_circular_genome_settings', confidence: 0.97, reason: 'Adjust circular plot parameters' }
      );
    }
    const analysisWindowRequests = [];
    const visibilityVerb = /\b(open|close|show|hide|toggle|launch)\b|打开|关闭|显示|隐藏|切换/i;
    if (visibilityVerb.test(query)) {
      const analysisWindows = {
        toggle_gel_electrophoresis:
          /\b(gel\s+electrophoresis|virtual\s+gel|gel\s+(windows?|dialogs?)|gel-[a-f0-9-]+)\b|凝胶电泳/i,
        toggle_dna_marker_browser:
          /\b(dna\s+markers?(?:\s*\/\s*ladders?)?|dna\s+ladders?|marker\s+browsers?)\b|DNA\s*标记|分子量标准浏览器/i,
        toggle_restriction_enzyme_browser:
          /\b((restriction\s+)?enzyme\s+(browsers?|windows?))\b|限制(?:性内切)?酶(?:浏览器|窗口|界面)/i,
        toggle_circular_genome_plotter: circosTarget,
      };
      for (const [name, pattern] of Object.entries(analysisWindows)) {
        const verb = `(?:${visibilityVerb.source})`;
        const target = `(?:${pattern.source})`;
        if (!new RegExp(`${verb}.*?${target}|${target}.*?${verb}`, 'is').test(query)) continue;
        analysisWindowRequests.push(name);
        relevantTools.push({ name, confidence: 0.98, reason: 'Analysis window visibility requested' });
      }
    }

    // Check for unified workspace UI actions (command palette, toolbar layout, feature filters, settings panes, workspace dialogs)
    if (
      /\b(?:(?:ui|interface|workspace)\s+.*?\b(?:actions?|commands?)|command\s+palette|toolbar\s+.*?\b(?:layout|presets?|spacing|density|icons?\s*only|controls?|compact|roomy)|icons?\s*only\s+.*?\btoolbar|feature\s+.*?\bfilters?|settings?\s+panes?|activity\s+log|primer\s+library|annotation\s+review|session\s+checkpoints?|edit\s+queue|reset\s+zoom|jump\s+to\s+(?:the\s+)?(?:start|beginning|end))\b|命令面板|工作区命令|界面操作|工具栏.*?(?:布局|预设|间距|密度|仅图标|紧凑|宽松)|特征筛选|筛选特征|设置页|活动日志|引物库|注释审查|重置缩放|跳转到(?:开头|起点|结尾|末尾)/i.test(
        query
      )
    ) {
      relevantTools.push(
        {
          name: 'list_ui_actions',
          confidence: 0.95,
          reason: 'Discover workspace UI actions and their live state',
        },
        {
          name: 'run_ui_action',
          confidence: 0.95,
          reason: 'Execute a trusted workspace UI action',
        }
      );
    }

    // Match a panel plus an absolute position, not ordinary visibility or track settings.
    const layoutPanel =
      /\b(?:side\s*(?:bar|panel)|chat\s*box|sequence\s*(?:track|panel))\b|侧边栏|侧栏|聊天(?:框|面板)|序列(?:轨道|面板)/i;
    const layoutDirection = /\b(?:left|right|bottom)\b|左[侧边]|右[侧边]|底部|下[方边侧]/i;
    const layoutIntent = /\b(?:move|put|dock|place|position|switch|set)\b|放|移|靠|切换|设置|停靠/i;
    const isDirectionalPanelLayout = layoutPanel.test(query) && layoutDirection.test(query) && layoutIntent.test(query);
    if (isDirectionalPanelLayout) {
      relevantTools.push({
        name: 'set_panel_layout',
        confidence: 0.99,
        reason: 'Specific panel dock position requested',
      });
    }

    // Match combined viewer layout presets (genes/plasmid view + sequence bottom/right, or explicit layout preset queries)
    const explicitViewerLayoutPreset =
      /\b(?:genes_(?:bottom|right)|plasmid_(?:bottom|right)|viewer\s+layout(?:\s+presets?)?|view\s+layout(?:\s+presets?)?|layout\s+presets?)\b|视图布局(?:预设)?|布局预设/i.test(
        query
      );
    const hasViewerMode =
      /\b(?:plasmid(?:\s+(?:view|map|mode))?|circular\s+(?:view|map)|genes?\s+(?:track|view)|linear\s+(?:view|tracks?))\b|质粒(?:视图|图谱|模式)|环形视图|基因(?:轨道|视图)|线性视图/i.test(
        query
      );
    const hasSequenceDock =
      /\bsequence\s+.*?\b(?:below|bottom|under|right)\b|\b(?:below|bottom|right)\s+.*?\bsequence\b|序列.*?(?:底部|下方|下面|右侧|右边)|(?:底部|下方|下面|右侧|右边).*?序列/i.test(
        query
      );
    const asksViewerLayoutState =
      /\b(?:what|which|get|show|check|current|active|available)\s+.*?\b(?:viewer\s+layout|view\s+layout|layout\s+presets?)\b|当前.*?(?:视图布局|布局预设)|哪些.*?(?:视图布局|布局预设)/i.test(
        query
      );
    if (explicitViewerLayoutPreset || (hasViewerMode && hasSequenceDock)) {
      if (asksViewerLayoutState) {
        relevantTools.push({
          name: 'get_viewer_layout',
          confidence: 0.99,
          reason: 'Inspect active viewer layout preset and availability',
        });
      }
      relevantTools.push({
        name: 'set_viewer_layout',
        confidence: 0.99,
        reason: 'Combined viewer layout preset keywords detected',
      });
    }

    // Check for on-demand visual UI perception / layout readability inspection
    if (
      /\b(observe|inspect|check|look\s+at|see|view)\s+.*?\b(ui|interface|screen|view|layout|rendering|labels?|tracks?|plasmid\s+map|dialog|modal)\b/i.test(
        query
      ) ||
      /\b(overlapping|overlap|crowded|cluttered|cut\s*off|occluded|hidden|blank|unreadable|clearer|publication[- ]ready|visual\s+(check|inspect|inspection|review|quality))\b/i.test(
        query
      ) ||
      /(?:看一下|看看|查看|检查|观察).*?(?:界面|视图|画面|显示效果|布局|渲染|标签|轨道|质粒图|对话框|弹窗)|(?:标签|标注).*?(?:重叠|拥挤|遮挡|不清)|(?:调整|优化).*?(?:更清晰|展示效果|论文插图)|为什么.*?看不到.*?(?:轨道|视图)/i.test(
        query
      )
    ) {
      relevantTools.push({
        name: 'observe_ui',
        confidence: 0.94,
        reason: 'Visual UI inspection or readability keywords detected',
      });
    }

    // Check for visual-assisted UI interaction (plugin buttons, custom controls, visual click/scroll)
    if (
      /\b(click|press|tap|interact\s+with|hover|scroll)\s+.*?\b(button|control|element|plugin|widget|dialog|modal|panel|tab|checkbox|dropdown|select|slider)\b/i.test(
        query
      ) ||
      /(?:点击|按一下|操作|勾选|滚动).*?(?:按钮|控件|插件|面板|弹窗|对话框|下拉框|选项)/i.test(query)
    ) {
      relevantTools.push({
        name: 'observe_ui',
        confidence: 0.92,
        reason: 'Visual discovery needed before visual-assisted UI interaction',
      });
      relevantTools.push({
        name: 'interact_ui',
        confidence: 0.92,
        reason: 'Visual-assisted UI interaction keywords detected',
      });
    }

    // Check for primary interface visibility and collapse/expand controls
    if (
      /\b(show|hide|open|close|toggle)\s+.*?\bchat\s*box\b(?!\s+settings)/i.test(query) ||
      /\bchat\s*box\b(?!\s+settings).*?\b(show|hide|open|close|toggle)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'toggle_chatbox',
        confidence: 0.95,
        reason: 'ChatBox visibility keywords detected',
      });
    }

    if (
      (!isDirectionalPanelLayout || /\b(undock|float|floating)\b/i.test(query)) &&
      (/\b(dock|undock|float)\s+.*?\bchat\s*box\b/i.test(query) ||
        /\bchat\s*box\b.*?\b(dock|undock|float|floating|docked)\b/i.test(query) ||
        /\bchat\s*box\s+(layout|mode)\b/i.test(query))
    ) {
      relevantTools.push({
        name: 'set_chatbox_layout',
        confidence: 0.98,
        reason: 'ChatBox docked/floating layout keywords detected',
      });
    }

    if (
      /\b(minimize|maximize|restore)\s+.*?\bchat\s*box\b/i.test(query) ||
      /\bchat\s*box\b.*?\b(minimize|minimized|maximize|restore)\b/i.test(query) ||
      /\bexpand\s+.*?\bchat\s*box\s+(window|panel)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'set_chatbox_minimized',
        confidence: 0.98,
        reason: 'ChatBox minimize/restore keywords detected',
      });
    }

    if (
      /\b(show|hide|expand|collapse|toggle|open|close)\s+.*?\bsidebar\b/i.test(query) ||
      /\bsidebar\b.*?\b(show|hide|expand|collapse|toggle|open|close)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'toggle_sidebar',
        confidence: 0.95,
        reason: 'Sidebar visibility keywords detected',
      });
    }

    if (
      /\b(show|hide|open|close|toggle)\s+.*?\b(gene\s+details|primer\s+details|read\s+details|variant\s+details|search\s+results|operons?|tracks?|features?|file\s+info|statistics)\s+(panel|section)\b/i.test(
        query
      ) ||
      /\b(gene\s+details|primer\s+details|read\s+details|variant\s+details|search\s+results|operons?|tracks?|features?|file\s+info|statistics)\s+(panel|section)\b.*?\b(show|hide|open|close|toggle)\b/i.test(
        query
      ) ||
      /\bsidebar\b.*?\b(gene\s+details|primer\s+details|read\s+details|variant\s+details|search\s+results|operons?|tracks?|features?|file\s+info|statistics)\b/i.test(
        query
      )
    ) {
      relevantTools.push({
        name: 'toggle_sidebar_panel',
        confidence: 0.98,
        reason: 'Individual Sidebar panel visibility keywords detected',
      });
    }

    if (
      /\b(show|hide|expand|collapse|toggle|open|close)\s+.*?\b(top\s+)?banner\b/i.test(query) ||
      /\b(top\s+)?banner\b.*?\b(show|hide|expand|collapse|toggle|open|close)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'toggle_top_banner',
        confidence: 0.95,
        reason: 'Top banner visibility keywords detected',
      });
    }

    // Check for UI style / theme switching patterns
    if (
      /\b(switch|change|set|apply|activate|use)\s+.*?\b(ui\s*style|style|theme|appearance|color\s*scheme|visual\s*style|look\s*and\s*feel)\b/i.test(
        query
      ) ||
      /\b(ui\s*style|theme|appearance)\s+.*?\b(switch|change|set|apply|activate|toggle)\b/i.test(query) ||
      /\b(switch\s+style|change\s+style|switch\s+theme|change\s+theme|switch\s+ui|change\s+ui)\b/i.test(query) ||
      /\b(light\s*mode|enable\s*light|turn\s+on\s+light)\b/i.test(query) ||
      /\b(ai\s*dynamic|professional\s*style|minimal\s*style|elegant\s*style|midnight\s*style|glacier\s*style|pastel\s*style|amy\s*style|pink\s*blue\s*style|red\s*style|crimson\s*style|macos\s*light)\b/i.test(
        query
      )
    ) {
      relevantTools.push({
        name: 'switch_ui_style',
        confidence: 0.95,
        reason: 'UI style/theme switching keywords detected',
      });
    }

    // Check for benchmark patterns
    if (/\b(benchmark|benchmarks)\b/i.test(query)) {
      // start_benchmark (check FIRST — 'start' and 'run' are the primary trigger verbs)
      if (
        /\b(start|run|execute|begin|kick\s+off)\s+.*?\bbenchmark\b/i.test(query) ||
        /\bbenchmark\s+.*?\b(start|run|execute|begin)\b/i.test(query)
      ) {
        relevantTools.push({
          name: 'start_benchmark',
          confidence: 0.95,
          reason: 'Benchmark start/run keywords detected',
        });
      } else if (
        /\b(open|show|display|launch|view)\s+.*?\bbenchmark\b/i.test(query) ||
        /\bbenchmark\s+.*?\b(panel|interface|window|ui)\b/i.test(query)
      ) {
        relevantTools.push({
          name: 'open_benchmark',
          confidence: 0.9,
          reason: 'Benchmark interface open keywords detected',
        });
      }
      // If query contains just 'benchmark' alone (no other verb), include both open and start
      if (/^\s*benchmark\s*$/i.test(query.trim()) || /^\s*benchmarks?\s*(please|now)?\s*$/i.test(query.trim())) {
        relevantTools.push({
          name: 'open_benchmark',
          confidence: 0.85,
          reason: 'Standalone benchmark keyword — offering interface',
        });
        relevantTools.push({
          name: 'start_benchmark',
          confidence: 0.85,
          reason: 'Standalone benchmark keyword — offering start',
        });
      }
      // stop_benchmark
      if (
        /\b(stop|cancel|halt|abort|terminate|end)\s+.*?\bbenchmark\b/i.test(query) ||
        /\bbenchmark\s+.*?\b(stop|cancel|halt|abort|terminate|end)\b/i.test(query)
      ) {
        relevantTools.push({
          name: 'stop_benchmark',
          confidence: 0.9,
          reason: 'Benchmark stop/cancel keywords detected',
        });
      }
      // pause_benchmark
      if (
        /\b(pause|suspend|hold|freeze)\s+.*?\bbenchmark\b/i.test(query) ||
        /\bbenchmark\s+.*?\b(pause|suspend|hold|freeze)\b/i.test(query)
      ) {
        relevantTools.push({
          name: 'pause_benchmark',
          confidence: 0.9,
          reason: 'Benchmark pause keywords detected',
        });
      }
      // resume_benchmark
      if (
        /\b(resume|continue|unpause|restart)\s+.*?\bbenchmark\b/i.test(query) ||
        /\bbenchmark\s+.*?\b(resume|continue|unpause)\b/i.test(query)
      ) {
        relevantTools.push({
          name: 'resume_benchmark',
          confidence: 0.9,
          reason: 'Benchmark resume/continue keywords detected',
        });
      }
      // get_benchmark_results
      if (
        /\bbenchmark\s+.*?\b(result|results|stat|stats|statistics|history|score|scores|report)\b/i.test(query) ||
        /\b(result|results|stat|stats|statistics|history|score|scores|report)\s+.*?\bbenchmark\b/i.test(query) ||
        /\b(get|show|view|display)\s+.*?\bbenchmark\s+.*?\b(result|stat|history|score|report)\b/i.test(query)
      ) {
        relevantTools.push({
          name: 'get_benchmark_results',
          confidence: 0.9,
          reason: 'Benchmark results/statistics keywords detected',
        });
      }
      // get_benchmark_status
      if (
        /\bbenchmark\s+.*?\b(status|state|running|ready|initialized)\b/i.test(query) ||
        /\b(status|state|check)\s+.*?\bbenchmark\b/i.test(query) ||
        /\bis\s+.*?\bbenchmark\s+.*?\b(running|ready|available)\b/i.test(query)
      ) {
        relevantTools.push({
          name: 'get_benchmark_status',
          confidence: 0.9,
          reason: 'Benchmark status/state keywords detected',
        });
      }
      // export_benchmark_results
      if (
        /\b(export|save|download)\s+.*?\bbenchmark\b/i.test(query) ||
        /\bbenchmark\s+.*?\b(export|save|download)\b/i.test(query)
      ) {
        relevantTools.push({
          name: 'export_benchmark_results',
          confidence: 0.9,
          reason: 'Benchmark export keywords detected',
        });
      }
    }

    // Check for primer design patterns
    if (/\b(primers?|pcr|amplif\w*)\b/i.test(query) || /引物|扩增/.test(query)) {
      if (/\b(design|create|generate|find)\b/i.test(query) || /设计|生成|扩增/.test(query)) {
        relevantTools.push({
          name: 'design_primers',
          confidence: 0.9,
          reason: 'Primer design keywords detected',
        });
      }
      if (
        /\b(propert(y|ies)|tm|melting|gc|length|weight|stability|structure)\b/i.test(query) ||
        /属性|退火温度|熔解温度|二聚体|发夹/.test(query)
      ) {
        relevantTools.push({
          name: 'calculate_primer_properties',
          confidence: 0.9,
          reason: 'Primer properties keywords detected',
        });
      }
      if (
        /\b(binding\s+sites?|anneal\w*|specificity|target|match|mismatch|off.?target|non.?specific|cross.?react|thermodynamic|binding\s+.*?strength)\b/i.test(
          query
        ) ||
        /结合位点|特异性|脱靶/.test(query)
      ) {
        relevantTools.push({
          name: 'find_primer_binding_sites',
          confidence: 0.95,
          reason: 'Primer binding site keywords detected',
        });
      }
      if (
        /\b(add|annotate|display|visuali[sz]e|draw)\s+.*?\bprimers?\b/i.test(query) ||
        /\bprimers?\s+.*?\b(display|visuali[sz]e|annotation)\b/i.test(query)
      ) {
        relevantTools.push({
          name: 'save_primer',
          confidence: 0.9,
          reason: 'Primer save/visualization keywords detected',
        });
      }
      if (
        /\b(list|show|display|get)\s+.*?\bprimer\s+annotations?\b/i.test(query) ||
        /\bprimers?\s+.*?\b(list|annotations?|current|shown|displayed)\b/i.test(query)
      ) {
        relevantTools.push({
          name: 'list_primers',
          confidence: 0.9,
          reason: 'Primer listing keywords detected',
        });
      }
      if (
        /\b(clear|remove|delete)\s+.*?\bprimer\s+annotations?\b/i.test(query) ||
        /\bprimers?\s+.*?\b(clear|remove|delete)\b/i.test(query)
      ) {
        relevantTools.push({
          name: 'delete_primers',
          confidence: 0.9,
          reason: 'Primer deletion keywords detected',
        });
      }
    }

    // Raw structural annotation mutations are intentionally separate from the
    // qualifier-only ChangeSet workflow and require annotation:structural.
    const structuralAnnotationEdit =
      /\b(raw|structural)\s+.*?\b(edit|modify|change|patch)\s+.*?\b(annotations?|features?)\b/i.test(query) ||
      /\b(edit|modify|change|patch)\s+.*?\b(annotations?|features?)\b.*?\b(coordinates?|start|end|strand|phase|types?|structure|qualifiers?)\b/i.test(
        query
      ) ||
      /\b(change|edit|modify|patch)\s+.*?\b(coordinates?|start|end|strand|phase|types?|structure|qualifiers?)\b.*?\b(annotations?|features?)\b/i.test(
        query
      );
    if (structuralAnnotationEdit) {
      relevantTools.push({
        name: 'edit_annotation',
        confidence: 0.95,
        reason: 'Privileged structural annotation edit keywords detected',
      });
    }

    const batchAnnotationCreation =
      /\b(batch|bulk)\s+.*?\b(create|add|make)\s+.*?\b(annotations?|features?)\b/i.test(query) ||
      /\b(create|add|make)\s+.*?\b(multiple|many)\s+.*?\b(annotations?|features?)\b/i.test(query);
    if (batchAnnotationCreation) {
      relevantTools.push({
        name: 'batch_create_annotations',
        confidence: 0.95,
        reason: 'Privileged batch annotation creation keywords detected',
      });
    }

    // Check for annotation patterns
    // Supports intermediate words: "create a new annotation", "add an annotation here"
    if (
      !batchAnnotationCreation &&
      (/\b(create|add|make)\s+.*?\bannotation\b/i.test(query) || /\bannotate\b/i.test(query))
    ) {
      relevantTools.push({
        name: 'create_annotation',
        confidence: 0.85,
        reason: 'Annotation creation keywords detected',
      });
    }

    if (!structuralAnnotationEdit && /\b(update|edit|modify|change|rewrite|patch)\s+.*?\bannotations?\b/i.test(query)) {
      if (/\b(bulk|batch|multiple|all)\b/i.test(query)) {
        relevantTools.push({
          name: 'bulk_update_annotations',
          confidence: 0.9,
          reason: 'Bulk annotation update keywords detected',
        });
      } else {
        relevantTools.push({
          name: 'update_annotation',
          confidence: 0.9,
          reason: 'Annotation update keywords detected',
        });
      }
    }

    if (
      /\b(merge|apply|integrate|import|update)\s+.*?\b(deep\s+gene\s+research|gene\s+research|research\s+report)\b/i.test(
        query
      ) ||
      /\b(deep\s+gene\s+research|gene\s+research|research\s+report)\s+.*?\b(merge|apply|integrate|update)\b/i.test(
        query
      )
    ) {
      relevantTools.push({
        name: 'merge_gene_research_report',
        confidence: 0.95,
        reason: 'Deep Gene Research report merge/update keywords detected',
      });
    }

    if (/\b(review|preview|propose|proposal|changeset|change\s+set)\b.*?\b(annotation|gene|research)\b/i.test(query)) {
      relevantTools.push({
        name: 'create_annotation_changeset',
        confidence: 0.95,
        reason: 'Annotation proposal/change-set keywords detected',
      });
    }

    if (
      /\b(list|show|view|review|queue|pending|batch)\b.*?\b(changesets?|change\s+sets?|annotation\s+proposals?)\b/i.test(
        query
      )
    ) {
      relevantTools.push({
        name: 'list_annotation_changesets',
        confidence: 0.96,
        reason: 'Annotation ChangeSet review-queue keywords detected',
      });
    }

    if (
      /\b(archive|attach|store|save)\s+.*?\b(deep\s+gene\s+research|dgr|gene\s+research)\b/i.test(query) ||
      /\b(deep\s+gene\s+research|dgr|gene\s+research)\s+.*?\b(archive|attach|store|save)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'archive_annotation_research',
        confidence: 0.98,
        reason: 'Durable DGR report archival keywords detected',
      });
    }

    if (
      /\b(list|show|view|check|audit)\s+.*?\b(research(?:ed)?\s+genes?|annotation\s+research\s+history|dgr\s+(?:history|runs?)|research\s+coverage)\b/i.test(
        query
      ) ||
      /\b(already|previously)\s+.*?\b(researched|investigated|curated)\s+.*?\b(genes?|annotations?|features?)\b/i.test(
        query
      )
    ) {
      relevantTools.push({
        name: 'list_annotation_research_history',
        confidence: 0.98,
        reason: 'Durable annotation research history keywords detected',
      });
    }

    if (/\b(approve|approval|commit|apply)\b.*?\b(changeset|change\s+set|annotation\s+proposal)\b/i.test(query)) {
      relevantTools.push({
        name: 'request_annotation_approval',
        confidence: 0.9,
        reason: 'Annotation approval keywords detected',
      });
    }

    if (
      /\b(reject|decline|dismiss)\b.*?\b(changeset|change\s+set|annotation\s+proposal)\b/i.test(query) ||
      /\b(changeset|change\s+set|annotation\s+proposal)\b.*?\b(reject|decline|dismiss)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'reject_annotation_changeset',
        confidence: 0.95,
        reason: 'Annotation ChangeSet rejection keywords detected',
      });
    }

    if (
      /\b(get|retrieve|fetch|show|view|find|search|list|query)\s+.*?\bannotations?\b/i.test(query) ||
      /\bannotations?\s+.*?\b(get|retrieve|fetch|show|view|find|search|list|query)\b/i.test(query)
    ) {
      if (/\b(list|all|region|visible)\b/i.test(query)) {
        relevantTools.push({
          name: 'list_annotations',
          confidence: 0.85,
          reason: 'Annotation listing keywords detected',
        });
      } else if (/\b(search|find|query|lookup)\b/i.test(query)) {
        relevantTools.push({
          name: 'search_annotations',
          confidence: 0.85,
          reason: 'Annotation search keywords detected',
        });
      } else {
        relevantTools.push({
          name: 'get_annotation',
          confidence: 0.85,
          reason: 'Annotation retrieval keywords detected',
        });
      }
    }

    if (
      /\b(history|updates|changes|logs)\s+.*?\bannotations?\b/i.test(query) ||
      /\bannotations?\s+.*?\b(history|updates|changes|logs)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'get_annotation_history',
        confidence: 0.9,
        reason: 'Annotation history/log keywords detected',
      });
    }

    if (/\b(get|show|view|retrieve|details|info|information)\s+.*?\bgenes?\b/i.test(query)) {
      relevantTools.push({
        name: 'get_gene_details',
        confidence: 0.85,
        reason: 'Gene details query keywords detected',
      });
    }

    if (/\b(get|show|find|list|predict)\s+.*?\boperons?\b/i.test(query) || /\boperons?\b/i.test(query)) {
      relevantTools.push({
        name: 'get_operons',
        confidence: 0.9,
        reason: 'Operon query keywords detected',
      });
    }

    if (
      /\b(nearby|adjacent|neighboring)\s+.*?\b(features?|genes?)\b/i.test(query) ||
      /\b(features?|genes?)\s+.*?\b(nearby|adjacent|neighboring)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'get_nearby_features',
        confidence: 0.9,
        reason: 'Nearby features query keywords detected',
      });
    }

    if (
      /\b(find|search|identify|get|list)\s+.*?\bintergenic\s+regions?\b/i.test(query) ||
      /\bintergenic\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'find_intergenic_regions',
        confidence: 0.9,
        reason: 'Intergenic regions query keywords detected',
      });
    }

    // Check for database search patterns - UniProt
    if (/\b(uniprot|protein\s+database|search\s+protein|protein\s+search)\b/i.test(query)) {
      if (/\b(advanced|multiple|complex)\b/i.test(query)) {
        relevantTools.push({
          name: 'advanced_uniprot_search',
          confidence: 0.9,
          reason: 'Advanced UniProt search keywords detected',
        });
      } else if (/\b(get|retrieve|fetch|entry|id)\b/i.test(query)) {
        relevantTools.push({
          name: 'get_uniprot_entry',
          confidence: 0.9,
          reason: 'UniProt entry retrieval keywords detected',
        });
      } else {
        relevantTools.push({
          name: 'search_uniprot_database',
          confidence: 0.85,
          reason: 'UniProt database search keywords detected',
        });
      }
    }

    // Check for database search patterns - InterPro
    if (/\b(interpro|domain|family|families|functional\s+site)\b/i.test(query)) {
      if (
        /\b(analyze|analysis|predict|domain\s+analysis)\b/i.test(query) ||
        /\b(protein\s+domain|domain\s+architecture)\b/i.test(query)
      ) {
        relevantTools.push({
          name: 'analyze_interpro_domains',
          confidence: 0.95,
          reason: 'InterPro domain analysis keywords detected',
        });
      } else if (/\b(get|retrieve|fetch|entry|details)\b/i.test(query)) {
        relevantTools.push({
          name: 'get_interpro_entry_details',
          confidence: 0.9,
          reason: 'InterPro entry details keywords detected',
        });
      } else if (/\b(search|find|lookup)\b/i.test(query)) {
        relevantTools.push({
          name: 'search_interpro_entry',
          confidence: 0.85,
          reason: 'InterPro search keywords detected',
        });
      } else {
        // Generic domain mention - suggest search
        relevantTools.push({
          name: 'search_interpro_entry',
          confidence: 0.75,
          reason: 'Domain-related keywords detected, suggesting InterPro search',
        });
      }
    }

    // Check for protein/domain analysis patterns (generic)
    if (
      /\b(protein|domain|pfam|smart|prosite)\b/i.test(query) &&
      /\b(analyze|analysis|identify|predict|find)\b/i.test(query)
    ) {
      // Add InterPro domain analysis if not already added
      if (!relevantTools.some(t => t.name === 'analyze_interpro_domains')) {
        relevantTools.push({
          name: 'analyze_interpro_domains',
          confidence: 0.8,
          reason: 'Generic protein domain analysis keywords detected',
        });
      }
    }

    // Check for specific domain names or "has/have domains" patterns
    if (/\b(kinase|phosphatase|transferase|helicase|protease)\b/i.test(query) && /\b(domain|domains)\b/i.test(query)) {
      if (!relevantTools.some(t => t.name === 'search_interpro_entry')) {
        relevantTools.push({
          name: 'search_interpro_entry',
          confidence: 0.85,
          reason: 'Specific domain type search detected',
        });
      }
    }

    // Check for "what domains" or "which domains" patterns
    if (/\b(what|which|show|list)\b/i.test(query) && /\b(domain|domains)\b/i.test(query)) {
      if (!relevantTools.some(t => t.name === 'analyze_interpro_domains')) {
        relevantTools.push({
          name: 'analyze_interpro_domains',
          confidence: 0.85,
          reason: 'Domain query pattern detected',
        });
      }
    }

    // Check for protein structure viewer patterns
    // Matches: "open protein viewer", "open alphafold viewer", "show 3D structure", "visualize protein structure"
    if (
      /\b(open|show|display|launch|visualize|view)\s+.*?\b(protein\s+viewer|alphafold\s+viewer|3[dD]\s+structure|structure\s+viewer)\b/i.test(
        query
      ) ||
      /\b(protein|alphafold)\s+.*?\b(viewer|3[dD]|visualization)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'open_protein_viewer',
        confidence: 0.9,
        reason: 'Protein structure viewer keywords detected',
      });
    }

    // Check for BLAST patterns
    if (/\b(blast|alignment|align|sequence\s+search|homology)\b/i.test(query)) {
      if (
        /\bblast_sequence_from_region\b/i.test(query) ||
        (/\b(region|range|coordinates?|current\s+region|genomic\s+region|chromosome)\b/i.test(query) &&
          /\b(start|end|from|to|\d+)\b/i.test(query))
      ) {
        relevantTools.push({
          name: 'blast_sequence_from_region',
          confidence: 0.98,
          reason: 'BLAST genomic region keywords detected',
        });
      } else if (/\b(online|web|remote|internet|ncbi)\b/i.test(query)) {
        relevantTools.push({
          name: 'blast_search_online',
          confidence: 0.95,
          reason: 'Online BLAST keywords detected',
        });
      } else if (/\b(local|offline|server|host)\b/i.test(query)) {
        relevantTools.push({
          name: 'blast_search_local',
          confidence: 0.95,
          reason: 'Local BLAST keywords detected',
        });
      } else if (/\b(create|make|build|generate|setup)\s+.*?\b(db|database)\b/i.test(query)) {
        if (/\b(chrom|chromosome|chr\d+|plasmid|replicon)\b/i.test(query)) {
          relevantTools.push({
            name: 'blast_create_db_from_genome',
            confidence: 0.95,
            reason: 'Create BLAST database for specific chromosome keywords detected',
          });
        } else {
          relevantTools.push({
            name: 'blast_create_quick_db_for_current_genome',
            confidence: 0.95,
            reason: 'Create BLAST database for entire genome keywords detected',
          });
        }
      } else if (/\b(list|show|view|get|available)\s+.*?\b(dbs|databases)\b/i.test(query)) {
        relevantTools.push({
          name: 'blast_list_databases',
          confidence: 0.95,
          reason: 'List BLAST databases keywords detected',
        });
      } else if (/\b(filter|limit|restrict)\s+.*?\b(results|hits|alignments)\b/i.test(query)) {
        relevantTools.push({
          name: 'blast_filter_results',
          confidence: 0.9,
          reason: 'Filter BLAST results keywords detected',
        });
      } else if (/\b(status|install|available|configured|check)\b/i.test(query)) {
        relevantTools.push({
          name: 'blast_get_installation_status',
          confidence: 0.9,
          reason: 'Check BLAST installation status keywords detected',
        });
      } else {
        // Broad default BLAST triggers
        relevantTools.push({
          name: 'blast_search_online',
          confidence: 0.8,
          reason: 'Broad BLAST keywords detected (defaulting to online search)',
        });
        relevantTools.push({
          name: 'blast_search_local',
          confidence: 0.8,
          reason: 'Broad BLAST keywords detected (defaulting to local search)',
        });
        relevantTools.push({
          name: 'blast_create_quick_db_for_current_genome',
          confidence: 0.75,
          reason: 'Broad BLAST keywords detected (offering database creation)',
        });
        relevantTools.push({
          name: 'blast_list_databases',
          confidence: 0.75,
          reason: 'Broad BLAST keywords detected (offering database list)',
        });
        relevantTools.push({
          name: 'blast_get_installation_status',
          confidence: 0.7,
          reason: 'Broad BLAST keywords detected (offering installation check)',
        });
      }
    }

    // Check for restriction analysis / pattern search patterns
    if (!restrictionDisplayAction && /\b(restriction|enzymes?|digest|cut|recognition\s+site|cleave)\b/i.test(query)) {
      if (/\b(list|show|browse|available|what\s+enzymes?)\b/i.test(query)) {
        relevantTools.push({
          name: 'list_restriction_enzymes',
          confidence: 0.95,
          reason: 'Enzyme list/browse keywords detected',
        });
      } else if (/\b(digest|simulate|virtual|run|perform)\b/i.test(query)) {
        relevantTools.push({
          name: 'virtual_digest',
          confidence: 0.95,
          reason: 'Virtual restriction digest keywords detected',
        });
        relevantTools.push({
          name: 'find_restriction_sites',
          confidence: 0.8,
          reason: 'Restriction site mapping also relevant to digest',
        });
        if (/\b(gel|electrophoresis|show|visualize)\b/i.test(query)) {
          relevantTools.push({
            name: 'simulate_gel_electrophoresis',
            confidence: 0.9,
            reason: 'Gel visualization requested alongside digest',
          });
        }
      } else {
        relevantTools.push({
          name: 'find_restriction_sites',
          confidence: 0.95,
          reason: 'Restriction site mapping keywords detected',
        });
        relevantTools.push({
          name: 'virtual_digest',
          confidence: 0.85,
          reason: 'Restriction enzyme digest simulation keywords detected',
        });
      }
    }

    if (
      /\b(search|find|locate|match)\s+.*?\b(pattern|motif|sequence|regex|regular\s+expression|string)\b/i.test(query) ||
      /\b(pattern|motif|regex)\s+.*?\b(search|find|locate|match)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'search_pattern',
        confidence: 0.85,
        reason: 'Sequence pattern or motif search keywords detected',
      });
    }

    if (/\b(?:list|reopen)\s+.*?\bgels?\b|列出.*?凝胶/i.test(query)) {
      relevantTools.push({
        name: 'toggle_gel_electrophoresis',
        confidence: 0.98,
        reason: 'Gel window discovery or reopening requested',
      });
    }

    if (
      /\b(run|simulate|visualize)\s+.*?\b(gel|electrophoresis)\b/i.test(query) ||
      (!analysisWindowRequests.includes('toggle_gel_electrophoresis') &&
        /\b(gel|electrophoresis|agarose)\b|凝胶电泳|琼脂糖/i.test(query))
    ) {
      relevantTools.push({
        name: 'simulate_gel_electrophoresis',
        confidence: 0.95,
        reason: 'Gel electrophoresis simulation keywords detected',
      });
    }

    if (
      /\b(dna\s+marker|dna\s+ladder|marker|ladder)\b/i.test(query) &&
      /\b(list|show|browse|available|search|find|what)\b/i.test(query)
    ) {
      relevantTools.push({
        name: 'list_dna_markers',
        confidence: 0.9,
        reason: 'DNA marker/ladder browse keywords detected',
      });
    }

    return relevantTools;
  }

  /**
   * Get built-in tools statistics
   */
  getBuiltInToolsStats() {
    const stats = {
      total_builtin_tools: this.builtInToolsMap.size,
      categories: {},
    };

    for (const [toolName, toolInfo] of this.builtInToolsMap.entries()) {
      if (!stats.categories[toolInfo.category]) {
        stats.categories[toolInfo.category] = {
          count: 0,
          tools: [],
        };
      }
      stats.categories[toolInfo.category].count++;
      stats.categories[toolInfo.category].tools.push(toolName);
    }

    return stats;
  }

  /**
   * Generate non-dynamic system prompt with built-in tools emphasis
   */
  generateNonDynamicSystemPrompt(context = {}) {
    const fileLoadingTools = this.getBuiltInToolsByCategory('file_loading');
    const navigationTools = this.getBuiltInToolsByCategory('navigation');
    const sequenceTools = this.getBuiltInToolsByCategory('sequence');
    const databaseTools = this.getBuiltInToolsByCategory('database');
    const systemTools = this.getBuiltInToolsByCategory('system');

    return `# CodeXomics - Built-in Tools System (Non-Dynamic Mode)

You are an advanced AI assistant for CodeXomics with access to high-performance built-in tools.

## 🧬 Current Context
- **Network Status**: ${context.hasNetwork ? 'Connected' : 'Offline'}
- **Authentication**: ${context.hasAuth ? 'Authenticated' : 'Not authenticated'}
- **Loaded Files**: ${context.loadedFiles || 0} files
- **Current Position**: ${context.currentPosition || 'None'}

## 🔧 Built-in File Loading Tools (Highest Priority)

${fileLoadingTools.map(tool => `- **${tool.name}**: Built-in ${tool.category} tool`).join('\n')}

**File Loading Instructions:**
- Use load_genome_file for FASTA/GenBank genome files (.fasta, .fa, .genbank, .gbk, .gb)
- Use load_annotation_file for annotation files (.gff, .gff3, .bed, .gtf)
- Use load_variant_file for variant files (.vcf)
- Use load_reads_file for read alignment files (.sam, .bam)
- Use load_wig_tracks for track files (.wig, .bw, .bigwig, .bedgraph, .bdg)
- Use load_operon_file for operon/regulatory files (.json, .csv, .txt)

## 🧭 Built-in Navigation & View Management Tools

${navigationTools.map(tool => `- **${tool.name}**: Built-in ${tool.category} tool`).join('\n')}

**View Management Instructions:**
- Use open_new_view to create new analysis views for parallel workflows
- Use create_genome_tab with filePath or showFileDialog to open a genome in a new tab
- Use set_display_mode for the plasmid map or genome tracks
- Use switch_to_view to navigate between existing views by ID, name, or index
- Use close_view to close views by ID, name, or index (cannot close the last remaining view)
- Use navigate_to_position to move within the current view to specific genomic locations

## 🧬 Built-in Sequence Analysis Tools

${sequenceTools.map(tool => `- **${tool.name}**: Built-in ${tool.category} tool`).join('\n')}

## 🗄️ Built-in Database Integration Tools

${databaseTools.map(tool => `- **${tool.name}**: Built-in ${tool.category} tool`).join('\n')}

**Database Tools Instructions:**
- **UniProt Tools**: Search and retrieve protein information from UniProt database
  - search_uniprot_database: Basic protein/gene searches
  - advanced_uniprot_search: Complex multi-field searches
  - get_uniprot_entry: Get detailed entry by UniProt ID

- **InterPro Tools**: Analyze protein domains and functional sites
  - analyze_interpro_domains: Analyze domains by **sequence**, UniProt ID, or gene name
  - search_interpro_entry: Search InterPro database for domain families
  - get_interpro_entry_details: Get detailed InterPro entry information

**Important**: analyze_interpro_domains supports three input methods:
  1. Direct sequence: Provide protein amino acid sequence
  2. Gene name: Provide gene name + organism (auto-resolves sequence)
  3. UniProt ID: Provide UniProt accession ID (auto-resolves sequence)

## ⚙️ Built-in System Tools

${systemTools.map(tool => `- **${tool.name}**: Built-in ${tool.category} tool`).join('\n')}

## 🎯 Tool Usage Guidelines

1. **File Loading Priority**: Always use built-in file loading tools for importing data
2. **Database Access**: Use built-in database tools for protein/domain analysis
3. **Direct Execution**: Built-in tools execute directly without external dependencies
4. **Performance**: Built-in tools are optimized for speed and reliability
5. **Error Handling**: Built-in tools provide comprehensive error messages

## ⚡ Response Format

For built-in tools, respond with JSON:
${'```'}json
{"tool_name": "tool_name", "parameters": {"param1": "value1"}}
${'```'}

## 📊 Built-in Tools Advantages

- **Speed**: Direct execution without network overhead
- **Reliability**: No external dependencies
- **Integration**: Deep integration with genome browser
- **Optimization**: Specifically optimized for genomic data
- **Flexibility**: Multiple input methods for database tools

Remember: Built-in tools are your primary toolkit for file operations, database access, and core functionality. Use them for the best performance and reliability.`;
  }
}

module.exports = BuiltInToolsIntegration;
