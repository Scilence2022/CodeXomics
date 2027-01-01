// @ts-check
/**
 * Hardcoded AI-callable tool capability policy categories.
 *
 * Keep this in source code rather than YAML/JSON config so execution policy
 * remains explicit and reviewable.
 */
class ToolCapabilityPolicy {
  constructor() {
    this.policies = {
      file_operations: {
        tools: [
          'load_genome',
          'load_genome_file',
          'load_fasta',
          'load_fasta_file',
          'load_genbank',
          'load_genbank_file',
          'load_gbk',
          'load_gbk_file',
          'load_annotation',
          'load_annotation_file',
          'load_bed',
          'load_bed_file',
          'load_gff',
          'load_gff_file',
          'load_gff3',
          'load_gff3_file',
          'load_gtf',
          'load_gtf_file',
          'load_variant',
          'load_variant_file',
          'load_vcf',
          'load_vcf_file',
          'load_reads',
          'load_reads_file',
          'load_bam',
          'load_bam_file',
          'load_sam',
          'load_sam_file',
          'load_wig',
          'load_wig_file',
          'load_wig_tracks',
          'load_bigwig',
          'load_bigwig_file',
          'load_bedgraph',
          'load_bedgraph_file',
          'load_track',
          'load_track_file',
          'load_tracks',
          'load_operon',
          'load_operons',
          'load_operon_file',
        ],
        policy: 'conditional_re_execution',
      },

      ui_operations: {
        tools: [
          'close_view',
          'close_genome_tab',
          'detach_genome_tab',
          'reorder_genome_tabs',
          'open_plasmid_analysis',
          'export_plasmid_map',
          'open_construct_in_tab',
          'set_display_mode',
          'create_genome_tab',
          'switch_to_view',
          'switch_genome_tab',
          'create_annotation',
          'update_annotation',
          'merge_gene_research_report',
          'delete_annotation',
          'bulk_update_annotations',
          'get_annotation_history',
          'delete_feature',
          'export_data',
        ],
        policy: 'once_per_round',
      },

      annotation_structural_operations: {
        tools: ['edit_annotation', 'batch_create_annotations'],
        policy: 'parameter_based',
      },

      annotation_changeset_workflow: {
        tools: [
          'resolve_annotation_target',
          'create_annotation_changeset',
          'get_annotation_changeset',
          'list_annotation_changesets',
          'request_annotation_approval',
          'reject_annotation_changeset',
          'apply_annotation_changeset',
          'rollback_annotation_changeset',
          'get_annotation_audit',
          'start_annotation_research',
          'archive_annotation_research',
          'list_annotation_research_history',
          'cancel_annotation_research',
        ],
        policy: 'parameter_based',
      },

      repeatable_ui_operations: {
        tools: ['open_new_view'],
        policy: 'bounded_repeat',
      },

      position_navigation: {
        tools: ['navigate_to_position', 'restore_view_state'],
        policy: 'parameter_based',
      },

      bookmark_operations: {
        tools: ['bookmark_position', 'save_view_state'],
        policy: 'parameter_based',
      },

      navigation_inventory: {
        tools: ['list_views', 'list_genome_tabs', 'list_analysis_runs'],
        policy: 'always_allowed',
      },

      multi_tab_operations: {
        tools: ['run_on_tabs', 'compare_genomes', 'get_analysis_run'],
        policy: 'parameter_based',
      },

      scroll_operations: {
        tools: ['scroll_left', 'scroll_right', 'pan_left', 'pan_right'],
        policy: 'always_allowed',
      },

      task_management: {
        tools: ['add_task', 'update_task', 'list_tasks', 'clear_tasks', 'delete_task'],
        policy: 'always_allowed',
      },

      system_utility: {
        tools: [
          'get_working_directory',
          'set_working_directory',
          'list_action_topics',
          'list_action_reports',
          'run_action_safety_test',
          'list_action_test_runs',
          'open_action_topic',
          'manage_project',
          'list_skills',
          'get_skill',
          'read_document',
          'view_markdown_file',
          'download_internet_file',
          'blast_get_installation_status',
          'switch_ui_style',
          'remember_memory',
          'recall_memory',
          'forget_memory',
          'search_workspace',
          'kb_search',
          'kb_get',
          'kb_upsert',
          'kb_archive',
          'utility_download_internet_file',
          'utility_toggle_settings_modal',
          'toggle_settings_modal',
          'toggle_gel_electrophoresis',
          'simulate_gel_electrophoresis',
          'toggle_dna_marker_browser',
          'toggle_restriction_enzyme_browser',
          'toggle_circular_genome_plotter',
          'get_circular_genome_settings',
          'set_circular_genome_settings',
          'toggle_chatbox',
          'set_chatbox_layout',
          'set_panel_layout',
          'get_viewer_layout',
          'set_viewer_layout',
          'set_chatbox_minimized',
          'toggle_sidebar',
          'toggle_sidebar_panel',
          'toggle_top_banner',
          'list_ui_actions',
          'run_ui_action',
          'utility_toggle_chatbox',
          'utility_set_chatbox_layout',
          'utility_set_chatbox_minimized',
          'utility_toggle_sidebar',
          'utility_toggle_sidebar_panel',
          'utility_toggle_top_banner',
          'open_image_file',
          'open_benchmark',
          'start_benchmark',
          'stop_benchmark',
          'pause_benchmark',
          'resume_benchmark',
          'get_benchmark_results',
          'get_benchmark_status',
          'export_benchmark_results',
        ],
        policy: 'always_allowed',
      },

      screenshot_operations: {
        tools: ['capture_snapshot', 'capture_screenshot'],
        policy: 'always_allowed',
      },

      visual_observation: {
        tools: ['observe_ui'],
        policy: 'bounded_visual_observation',
      },

      visual_interaction: {
        tools: ['interact_ui'],
        policy: 'bounded_visual_interaction',
      },

      sequence_editing_actions: {
        tools: [
          'copy_sequence',
          'cut_sequence',
          'paste_sequence',
          'delete_sequence',
          'insert_sequence',
          'replace_sequence',
          'execute_actions',
          'get_action_list',
          'show_action_list',
          'clear_actions',
          'get_clipboard_content',
        ],
        policy: 'always_allowed',
      },

      zoom_operations: {
        tools: ['zoom_in', 'zoom_out'],
        policy: 'rate_limited',
      },

      feature_navigation: {
        tools: [
          'jump_to_gene',
          'jump_to_feature',
          'focus_on_gene',
          'select_gene',
          'select_sequence_region',
          'zoom_to_gene',
        ],
        policy: 'parameter_based',
      },

      // Persistent positional highlights. parameter_based lets repeated and
      // overlapping highlight_region / remove_highlight calls through (each call
      // has different coordinates), which is required for multi-region highlighting.
      highlight_operations: {
        tools: ['highlight_region', 'remove_highlight'],
        policy: 'parameter_based',
      },

      highlight_maintenance: {
        tools: ['clear_highlights'],
        policy: 'once_per_round',
      },

      search: {
        tools: [
          'find_gene_by_name',
          'search_features',
          'search_sequence_motif',
          'search_pattern',
          'list_available_tools',
        ],
        policy: 'parameter_based',
      },

      analysis: {
        tools: [
          'codon_usage_analysis',
          'genome_codon_usage_analysis',
          'compute_gc',
          'calc_region_gc',
          'translate_dna',
          'translate_sequence',
          'reverse_complement',
          'get_coding_sequence',
          'analyze_interpro_domains',
          'calculate_molecular_weight',
          'calculate_entropy',
          'find_restriction_sites',
          'virtual_digest',
          'list_restriction_enzymes',
          'predict_promoter',
        ],
        policy: 'parameter_based',
      },

      primer_design: {
        tools: [
          'design_primers',
          'optimize_pcr_primers',
          'calculate_primer_properties',
          'check_primer_dimer',
          'find_primer_binding_sites',
          'save_primer',
          'list_primers',
          'delete_primers',
          'add_primer_annotation',
          'list_primer_annotations',
          'clear_primer_annotations',
        ],
        policy: 'parameter_based',
      },

      cloning_design: {
        tools: [
          'plan_cloning_strategy',
          'design_cloning_primers',
          'design_verification_primers',
          'simulate_cloning',
          'verify_cloning_construct',
          'design_and_verify_cloning',
          'domesticate_sequence',
          'optimize_diagnostic_digest',
          'run_experiment_design_workflow',
        ],
        policy: 'parameter_based',
      },

      cloning_artifacts: {
        tools: ['list_cloning_constructs', 'get_cloning_construct', 'export_cloning_protocol'],
        policy: 'always_allowed',
      },

      display_operations: {
        tools: ['show_hide_features', 'set_view_mode', 'refresh_view', 'open_protein_viewer'],
        policy: 'once_per_round',
      },

      track_operations: {
        tools: ['toggle_track', 'toggle_annotation_track'],
        policy: 'parameter_based_rate_limited',
      },

      track_settings_operations: {
        tools: ['set_track_settings', 'batch_set_track_settings', 'reset_track_settings'],
        policy: 'parameter_based',
      },

      export_operations: {
        tools: [
          'configure_export_settings',
          'export_bed_format',
          'export_cds_fasta',
          'export_current_view_fasta',
          'export_fasta_sequence',
          'export_genbank_format',
          'export_gff_annotations',
          'export_protein_fasta',
          'write_markdown_file',
        ],
        policy: 'parameter_based',
      },

      blast_management: {
        tools: [
          'blast_create_database',
          'blast_create_db_from_genome',
          'blast_create_protein_db_from_genome',
          'blast_create_quick_db_for_current_genome',
          'blast_delete_database',
          'blast_detect_sequence_type',
          'blast_export_results',
          'blast_filter_results',
          'blast_list_databases',
          'blast_validate_database',
        ],
        policy: 'parameter_based',
      },

      pathway_operations: {
        tools: ['find_pathway_genes', 'show_metabolic_pathway'],
        policy: 'parameter_based',
      },

      plugin_inspection: {
        tools: ['list_plugins', 'search_plugins', 'get_plugin_info', 'get_plugin_functions', 'validate_plugin'],
        policy: 'parameter_based',
      },

      plugin_presets: {
        tools: ['apply_track_preset'],
        policy: 'always_allowed',
      },

      plugin_operations: {
        tools: [
          'install_plugin',
          'uninstall_plugin',
          'enable_plugin',
          'disable_plugin',
          'create_plugin',
          'execute_plugin',
          'call_plugin_function',
        ],
        policy: 'parameter_based',
      },

      state: {
        tools: [
          'get_current_state',
          'get_genome_info',
          'get_chromosome_list',
          'get_loaded_files_list',
          'get_file_info',
          'get_sequence',
          'get_current_region',
          'get_visible_tracks',
          'get_track_status',
          'get_track_settings',
          'get_all_track_settings',
          'get_track_settings_schema',
          'get_gene_details',
          'get_nearby_features',
          'get_annotation',
          'list_annotations',
          'find_intergenic_regions',
          'search_annotations',
          'assess_annotation_quality',
          'list_annotation_quality_candidates',
          'get_operons',
          'list_highlights',
          'get_bookmarks',
          'list_dna_markers',
          'get_dna_marker_info',
        ],
        policy: 'parameter_based',
      },

      evo2_generation: {
        tools: ['evo2_generate'],
        policy: 'parameter_based',
      },
      evo2_job_control: {
        tools: ['evo2_get_result', 'evo2_cancel'],
        policy: 'always_allowed',
      },

      external_api: {
        tools: [
          'blast_search',
          'blast_search_online',
          'blast_search_local',
          'blast_search_batch',
          'blast_sequence',
          'blast_protein',
          'blast_sequence_from_region',
          'fetch_protein_structure',
          'search_pdb_structures',
          'search_alphafold_structures',
          'alphafold_search',
          'alphafold_get_structure',
          'get_uniprot_entry',
          'search_uniprot_database',
          'advanced_uniprot_search',
          'uniprot_search',
          'uniprot_get_protein',
          'uniprot_get_annotation',
          'search_interpro_entry',
          'get_interpro_entry_details',
          'interpro_search',
          'kegg_search',
          'fetch_alphafold_structure',
        ],
        policy: 'rate_limited',
      },

      // Deep Gene Research MCP jobs run for minutes server-side. Submitting the
      // same research twice must stay blocked (parameter_based), while status
      // polling and cancellation are read-only/control operations that the model
      // may repeat freely (the ChatBox also polls programmatically).
      research_task_submission: {
        tools: [
          'deep-gene-research',
          'write-research-plan',
          'generate-SERP-query',
          'search-task',
          'write-final-report',
        ],
        policy: 'parameter_based',
      },

      research_task_polling: {
        tools: ['get-task-status', 'cancel-research-run', 'get_annotation_research_workflow'],
        policy: 'always_allowed',
      },

      // Multi-agent coordination tools: read-only status/routing inspection may be
      // repeated freely, while workflow/task coordination tools use parameter-based
      // deduplication so distinct tasks in the same turn are not blocked.
      coordination_inspection: {
        tools: ['get_workflow_status', 'get_agent_status', 'balance_load'],
        policy: 'always_allowed',
      },

      protocol_management: {
        tools: [
          'list_protocols',
          'get_protocol',
          'select_experiment_protocols',
          'calculate_protocol_mix',
          'save_custom_protocol',
        ],
        policy: 'parameter_based',
      },

      coordination_execution: {
        tools: [
          'coordinate_task',
          'decompose_task',
          'integrate_results',
          'create_workflow',
          'execute_workflow',
          'assign_task_to_agent',
          'handle_error',
          'retry_failed_task',
          'fallback_strategy',
          'optimize_execution',
          'cache_strategy',
          'parallel_execution',
        ],
        policy: 'parameter_based',
      },
    };
  }

  getPolicyForTool(toolName) {
    for (const [name, policy] of Object.entries(this.policies)) {
      if (policy.tools.includes(toolName)) {
        return { name, policy };
      }
    }

    return { name: null, policy: null };
  }
}

if (typeof window !== 'undefined') {
  window.ToolCapabilityPolicy = ToolCapabilityPolicy;
}

if (typeof globalThis !== 'undefined') {
  globalThis.ToolCapabilityPolicy = ToolCapabilityPolicy;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ToolCapabilityPolicy;
}
