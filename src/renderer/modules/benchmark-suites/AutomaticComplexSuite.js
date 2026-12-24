/* global BenchmarkEvaluatorBase */
/**
 * Automatic Complex Benchmark Suite - Automatic evaluation + Complex complexity tests
 * Extracted from ComprehensiveBenchmarkSuite.js for better organization
 */
class AutomaticComplexSuite extends BenchmarkEvaluatorBase {
  constructor() {
    super();
    this.suiteName = 'Automatic Complex Tests'; // Count will be added dynamically
    this.suiteId = 'automatic_complex';
    this.description = 'Complex tests with automatic evaluation - Advanced genomic analysis operations';
    this.framework = null;
    this.defaultDirectory = null; // Will be set when framework provides configuration
    this.toolSuccessPatterns = {
      // File Loading
      load_genome_file: [/load.*genome/i, /genome.*loaded/i, /opened.*gbk/i, /loaded.*gbk/i],
      load_reads_file: [/load.*reads/i, /reads.*loaded/i, /opened.*bam/i, /loaded.*bam/i],
      load_variant_file: [/load.*variant/i, /variant.*loaded/i, /opened.*vcf/i, /loaded.*vcf/i],
      load_wig_tracks: [/load.*wig/i, /wig.*loaded/i, /opened.*wig/i, /loaded.*wig/i],

      // File Export
      export_fasta_sequence: [/export.*fasta/i, /fasta.*exported/i],
      export_genbank_format: [/export.*genbank/i, /genbank.*exported/i, /gbk.*exported/i],
      export_gff_annotations: [/export.*gff/i, /gff.*exported/i],
      export_bed_format: [/export.*bed/i, /bed.*exported/i, /bed.*saved/i, /bed.*created/i],
      export_cds_fasta: [/export.*cds/i, /cds.*exported/i],
      export_protein_fasta: [/export.*protein/i, /protein.*exported/i],
      export_current_view_fasta: [/export.*view/i, /view.*exported/i, /region.*exported/i],

      // UI Interaction
      open_new_view: [/open.*view/i, /new.*view/i, /view.*opened/i],
      close_view: [/close.*view/i, /view.*closed/i],
      switch_to_view: [/switch.*view/i, /view.*switched/i],

      // Track Controls
      get_track_status: [/track status/i, /visibility status/i, /tracks.*status/i],
      toggle_track: [
        /toggle.*track/i,
        /track.*toggled/i,
        /display.*track/i,
        /show.*track/i,
        /hide.*track/i,
        /primer track/i,
      ],

      // BLAST
      blast_create_database: [/blast.*database/i, /database.*created/i, /ecoli_db/i],
      blast_validate_database: [/validate.*database/i, /database.*valid/i],
      blast_delete_database: [/delete.*database/i, /database.*deleted/i],
      blast_detect_sequence_type: [/sequence.*type/i, /detected.*dna/i],
      blast_filter_results: [/filter.*blast/i, /filtered.*results/i],
      blast_export_results: [/export.*blast/i, /blast.*exported/i],
      blast_list_databases: [/list.*databases/i, /available.*databases/i],
      blast_search_online: [/online blast/i, /blastn/i, /ncbi blast/i],
      blast_search_local: [/local blast/i, /blast.*local/i],

      // Primer Design
      design_primers: [/design primers/i, /primer design/i, /pcr primers/i],
      calculate_primer_properties: [/primer properties/i, /melting temperature/i, /tm/i],
      find_primer_binding_sites: [/binding sites/i, /primer binding/i, /mismatch tolerance/i],
      save_primer: [/add.*primer/i, /save.*primer/i, /primer.*added/i, /primer.*saved/i],
      list_primers: [/list.*primer/i, /primer.*listed/i, /primer annotations/i],
      delete_primers: [/clear.*primer/i, /primer.*cleared/i, /remove.*primer/i, /delete.*primer/i],
      add_task: [/add.*task/i, /task.*added/i],
      list_tasks: [/list.*tasks/i, /tasks.*listed/i],
      update_task: [/update.*task/i, /task.*updated/i],
      delete_task: [/delete.*task/i, /task.*deleted/i],
      clear_tasks: [/clear.*tasks/i, /tasks.*cleared/i],
      jump_to_gene: [/jump.*gene/i, /navigate.*gene/i, /go to.*gene/i, /jumped to/i],
      zoom_to_gene: [/zoom.*gene/i, /zoomed to/i, /zoom.*lysc/i],
      navigate_to_position: [/navigate.*position/i, /navigated to/i, /jump.*position/i],
      highlight_region: [/highlight.*region/i, /region.*highlighted/i],
      list_highlights: [/list.*highlight/i, /highlight.*listed/i],
      remove_highlight: [/remove.*highlight/i, /highlight.*removed/i],
      clear_highlights: [/clear.*highlight/i, /highlight.*cleared/i],
      save_view_state: [/save.*view/i, /view.*saved/i],
      restore_view_state: [/restore.*view/i, /view.*restored/i, /load.*saved.*view/i],
      bookmark_position: [/bookmark.*position/i, /bookmarked/i],
      capture_snapshot: [/capture.*screenshot/i, /screenshot.*saved/i],
      open_image_file: [/open.*image/i, /image.*opened/i],

      // Protein & Structure
      get_uniprot_entry: [/uniprot entry/i, /p04637/i, /p53/i],
      fetch_alphafold_structure: [/alphafold/i, /download.*structure/i, /3d structure/i],
      open_protein_viewer: [/open.*protein/i, /protein viewer/i, /3d protein viewer/i],
      search_uniprot_database: [/search.*uniprot/i, /uniprot.*search/i, /find.*uniprot/i, /uniprot.*results/i],
      analyze_interpro_domains: [/analyze.*interpro/i, /interpro.*domains/i, /domain.*annotations/i],
      search_pdb_structures: [/search.*pdb/i, /pdb.*structures/i, /find.*pdb/i, /pdb.*results/i],

      // Sequence Analysis
      calc_region_gc: [/gc content/i, /region gc/i, /percentage of g-c/i],
      calculate_entropy: [/entropy/i, /sequence entropy/i],
      translate_dna: [/translate.*dna/i, /translated/i, /protein sequence/i],
      calculate_molecular_weight: [/molecular weight/i, /mw/i, /weight/i],
      genome_codon_usage_analysis: [/codon usage/i, /codon frequency/i],
      compute_gc: [/genome gc/i, /overall gc/i, /gc content/i],
      get_sequence: [/current visible dna/i, /visible sequence/i, /get.*sequence/i],
      find_restriction_sites: [/restriction sites/i, /sites/i, /ecori sites/i],
      virtual_digest: [/virtual digest/i, /digest fragments/i, /digest.*completed/i],
      simulate_gel_electrophoresis: [/gel electrophoresis/i, /agarose gel/i, /simulate gel/i, /ladder/i],
      get_coding_sequence: [/coding sequence/i, /cds/i, /retrieve.*cds/i],
      reverse_complement: [/reverse complement/i, /revcomp/i],

      // Annotations
      create_annotation: [/annotation.*created/i, /created.*annotation/i, /new.*annotation/i, /regulatory_region_a/i],
      update_annotation: [/annotation.*updated/i, /updated.*annotation/i, /description.*updated/i],
      bulk_update_annotations: [/bulk.*annotation/i, /annotations.*updated/i],
      get_annotation_history: [/annotation.*history/i, /change history/i],
      list_annotations: [/list.*annotations/i, /annotations.*listed/i, /show.*annotations/i],
    };
    this.tests = this.numberTests(this.initializeTests());
  }

  getName() {
    return this.suiteName;
  }

  getTests() {
    return this.tests;
  }

  getTestCount() {
    return this.tests.length;
  }

  /**
   * Set configuration including default directory
   */
  setConfiguration(config) {
    if (config && config.defaultDirectory) {
      this.defaultDirectory = config.defaultDirectory;
      console.log(`📁 AutomaticComplexSuite default directory set to: ${this.defaultDirectory}`);

      // Regenerate tests with updated paths
      this.tests = this.numberTests(this.initializeTests());
    }
  }

  /**
   * Get default file directory from configuration or fallback
   */
  getDefaultDirectory() {
    // Try to get from current configuration
    if (this.defaultDirectory) {
      return this.defaultDirectory;
    }

    // Try to get from BenchmarkUI if available
    if (window.benchmarkUI && window.benchmarkUI.getDefaultDirectory) {
      const uiDirectory = window.benchmarkUI.getDefaultDirectory();
      if (uiDirectory) {
        return uiDirectory;
      }
    }

    // Fallback to memory default
    return './';
  }

  /**
   * Build file path using default directory
   */
  buildFilePath(filename) {
    const defaultDir = this.getDefaultDirectory();
    // Ensure directory ends with slash
    const normalizedDir = defaultDir.endsWith('/') ? defaultDir : defaultDir + '/';
    return normalizedDir + filename;
  }

  /**
   * Clean up target export files before tests to prevent false positives
   * Detect and delete the target export file before the test starts to avoid incorrect judgments
   */
  async cleanupExportFiles() {
    const exportedFilesDir = this.buildFilePath('exported_files');

    console.log(' [AutomaticComplexSuite] Starting export file cleanup...');
    console.log(` [AutomaticComplexSuite] Checking directory: ${exportedFilesDir}`);

    console.info(
      'ℹ️ [AutomaticComplexSuite] Export cleanup skipped in hardened renderer; filesystem access is main-process only.'
    );
  }

  /**
   * Keep data setup and read-only/export workflows first, isolated UI/view/gel
   * workflows next, isolated annotation/primer mutations after clean exports,
   * heavy network/BLAST workflows late, and multi-tab workspace tests last.
   */
  getPreferredTestOrder() {
    return [
      // Phase 1: Data loading
      'file_auto_01',
      // Phase 2: Read-only navigation, analysis, restriction, primer, clean exports & project read
      'nav_auto_01',
      'nav_auto_complex_03',
      'analysis_auto_01',
      'analysis_auto_02',
      'analysis_auto_complex_03',
      'analysis_auto_complex_05',
      'restrict_auto_01',
      'primer_auto_01',
      'export_auto_complex_01',
      'export_auto_complex_02',
      'project_auto_complex_01',
      // Phase 3: Isolated state, view, track, task, gel, snapshot & modal workflows
      'nav_auto_complex_02',
      'track_auto_complex_01',
      'task_auto_complex_01',
      'ui_auto_01',
      'ui_auto_complex_02',
      'gel_auto_01',
      'gel_auto_03',
      'gel_auto_workflow_02',
      'gel_auto_complex_05',
      'file_auto_complex_03',
      'file_auto_complex_02',
      'circular_auto_complex_01',
      'actions_auto_complex_01',
      // Phase 4: Isolated annotation & primer mutations (after clean-state exports)
      'annotation_auto_complex_01',
      'annotation_auto_complex_02',
      'primer_auto_complex_01',
      'primer_auto_complex_02',
      // Phase 5: External network & local BLAST subprocess workflows
      'protein_auto_complex_01',
      'blast_auto_complex_01',
      'blast_auto_complex_02',
      'blast_auto_complex_03',
      'blast_auto_complex_04',
      // Phase 6: Disposable multi-tab workspace workflows
      'workspace_auto_complex_01',
      'workspace_auto_complex_02',
      'workspace_auto_complex_03',
    ];
  }

  preserveGelWindows({ chatManager, deferCleanup }) {
    const service = chatManager.services.gel;
    const existing = new Set(service.gelWindows.keys());
    deferCleanup(() => {
      for (const { tool, result } of chatManager.getLastExecutionData()?.toolResults || []) {
        const id = result?.gelWindowId;
        if (tool !== 'simulate_gel_electrophoresis' || !id || existing.has(id)) continue;
        const entry = service.gelWindows.get(id);
        if (!entry) continue;
        service.setGelWindowVisibility({ action: 'close', gelWindowId: id });
        entry.modal.remove();
        service.gelWindows.delete(id);
      }
    });
  }

  /**
   * Initialize automatic complex test cases
   */
  initializeTests() {
    const genomePath = this.buildFilePath('ECOLI.gbk');
    const readsPath = this.buildFilePath('1655_C10.sorted.bam');
    const variantPath = this.buildFilePath('1655_C10.mutations.vcf');
    const wigPaths = ['sample.wig', 'chipseq_test.wig'].map(filename => this.buildFilePath(filename));
    const regulatoryNote = 'Highly conserved regulatory region';
    const noteOperations = ['addQualifier', 'replaceQualifier'].map(op => [
      { op, field: 'note', value: regulatoryNote },
    ]);
    const tests = [
      // FILE LOADING WORKFLOW - Automatic + Complex
      {
        id: 'file_auto_01',
        name: 'Complete Genomic Data Loading Workflow',
        type: 'workflow',
        category: 'file_loading',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction: `Load genome file "${this.buildFilePath('ECOLI.gbk')}"; Load aligned read file "${this.buildFilePath('1655_C10.sorted.bam')}"; Load variant VCF "${this.buildFilePath('1655_C10.mutations.vcf')}"; Load WIG files "${this.buildFilePath('sample.wig')}", "${this.buildFilePath('chipseq_test.wig')}"`,
        setup: async ({ chatManager, signal }) => {
          for (const [filePath, tool] of [
            [genomePath, 'load_genome_file'],
            [readsPath, 'load_reads_file'],
            [variantPath, 'load_variant_file'],
            ...wigPaths.map(filePath => [filePath, 'load_wig_tracks']),
          ]) {
            signal?.throwIfAborted();
            try {
              await chatManager.services.file.validateFilePath(filePath, 'Benchmark fixture', tool);
            } catch (error) {
              throw new Error(`Benchmark fixture unavailable: ${filePath} (${error.message})`);
            }
          }
        },
        expectedResult: {
          requireToolOrder: true,
          orderInsensitiveTools: ['load_reads_file', 'load_variant_file', 'load_wig_tracks'],
          tool_sequence: ['load_genome_file', 'load_reads_file', 'load_variant_file', 'load_wig_tracks'],
          parameters: [
            {
              filePath: genomePath,
            },
            {
              filePath: readsPath,
            },
            {
              filePath: variantPath,
            },
            {
              filePaths: wigPaths,
            },
          ],
        },
        maxScore: 15,
        bonusScore: 3,
        timeout: 120000,
        evaluator: this.evaluateFileLoadingWorkflow.bind(this),
      },

      // NAVIGATION TASKS - Automatic + Complex
      {
        id: 'nav_auto_01',
        name: 'Navigate and Zoom Complex Analysis',
        type: 'workflow',
        category: 'navigation',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction: 'Navigate to region 1230000 to 1300000 and then zoom in 10x to see the features.',
        expectedResult: {
          requireToolOrder: true,
          tool_sequence: ['navigate_to_position', 'zoom_in'],
          parameters: [
            {
              start: 1230000,
              end: 1300000,
            },
            {
              factor: 10,
            },
          ],
        },
        maxScore: 10,
        bonusScore: 2,
        timeout: 60000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'nav_auto_complex_02',
        name: 'Highlight, Save, Restore, and Bookmark View Workflow',
        type: 'workflow',
        category: 'navigation',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'Navigate to 110000-112000, highlight that region with label benchmark_focus, list highlights, remove that highlight, clear all remaining highlights, save the current view as "benchmark smoke view", navigate away to 130000-131000, restore the saved view named "benchmark smoke view", and bookmark 120000-121000 as "Test bookmark".',
        setup: async context => {
          this.prepareHighlights(context);
          await this.prepareSavedViewsAndBookmarks(context);
        },
        expectedResult: {
          requireToolOrder: true,
          verifyResultReferences: true,
          // The bookmark uses explicit coordinates and survives view restoration.
          orderInsensitiveTools: ['restore_view_state', 'bookmark_position'],
          resultAssertions: [
            { step: 2, path: 'highlights', includes: { start: 110000, end: 112000, label: 'benchmark_focus' } },
            { step: 3, path: 'count', equals: 0 },
            { step: 4, path: 'count', equals: 0 },
            { step: 7, path: 'viewState.id', equals: '{save_view_state.viewState.id}' },
          ],
          tool_sequence: [
            'navigate_to_position',
            'highlight_region',
            'list_highlights',
            'remove_highlight',
            'clear_highlights',
            'save_view_state',
            'navigate_to_position',
            'restore_view_state',
            'bookmark_position',
          ],
          parameters: [
            {
              start: 110000,
              end: 112000,
            },
            {
              start: 110000,
              end: 112000,
              label: 'benchmark_focus',
            },
            {},
            // remove_highlight identifies its target either by the id list_highlights just
            // returned or by the literal coordinates; the instruction lists highlights first,
            // so the id form is the expected path and must score as correct.
            this.anyOfParameters(
              { id: '{highlight_region.highlight.id}' },
              { id: this.schemaDefault(null), start: 110000, end: 112000 }
            ),
            {},
            {
              name: 'benchmark smoke view',
            },
            {
              start: 130000,
              end: 131000,
            },
            {
              name: 'benchmark smoke view',
            },
            {
              name: 'Test bookmark',
              start: 120000,
              end: 121000,
            },
          ],
        },
        maxScore: 20,
        bonusScore: 4,
        timeout: 120000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      // DATA EXPORT WORKFLOW - Automatic + Complex
      {
        id: 'export_auto_complex_01',
        name: 'Complete Data Export Workflow',
        type: 'workflow',
        category: 'file_export',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction: `Create a reproducible export bundle for the loaded genome: 1) Export sequences in FASTA format to file: ${this.buildFilePath('exported_files/exported_sequences.fasta')}; 2) Export data in GenBank format to file: ${this.buildFilePath('exported_files/exported_data.gbk')}; 3) Export GFF3 annotation format to file: ${this.buildFilePath('exported_files/exported_annotations.gff3')}; 4) Export features in BED format to file: ${this.buildFilePath('exported_files/exported_features.bed')}; 5) Export coding sequences as FASTA format to file: ${this.buildFilePath('exported_files/exported_cds.fasta')}; 6) Export protein sequences in FASTA format to file: ${this.buildFilePath('exported_files/exported_proteins.fasta')}; `,
        expectedResult: {
          tool_sequence: [
            'export_fasta_sequence',
            'export_genbank_format',
            'export_gff_annotations',
            'export_bed_format',
            'export_cds_fasta',
            'export_protein_fasta',
          ],
          // The destination is the only content option dictated by the instruction. `filename`
          // is the canonical model-facing path key; providing it also selects non-interactive
          // saving in the runtime, so the optional auto_save flag is not part of the oracle.
          parameters: [
            {
              filename: this.buildFilePath('exported_files/exported_sequences.fasta'),
            },
            {
              filename: this.buildFilePath('exported_files/exported_data.gbk'),
            },
            {
              filename: this.buildFilePath('exported_files/exported_annotations.gff3'),
            },
            {
              filename: this.buildFilePath('exported_files/exported_features.bed'),
            },
            {
              filename: this.buildFilePath('exported_files/exported_cds.fasta'),
            },
            {
              filename: this.buildFilePath('exported_files/exported_proteins.fasta'),
            },
          ],
          expectedFiles: [
            'exported_files/exported_sequences.fasta',
            'exported_files/exported_data.gbk',
            'exported_files/exported_annotations.gff3',
            'exported_files/exported_features.bed',
            'exported_files/exported_cds.fasta',
            'exported_files/exported_proteins.fasta',
          ],
        },
        maxScore: 20,
        bonusScore: 5,
        timeout: 180000,
        evaluator: this.evaluateDataExportWorkflow.bind(this),
      },

      {
        id: 'export_auto_complex_02',
        name: 'Current View Navigation and FASTA Export',
        type: 'workflow',
        category: 'file_export',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction: `Navigate to region 100000 to 120000, then export the current visible view as FASTA to file: ${this.buildFilePath('exported_files/current_view_region.fasta')} with coordinates included. Write this file once only.`,
        expectedResult: {
          requireToolOrder: true,
          tool_sequence: ['navigate_to_position', 'export_current_view_fasta'],
          parameters: [
            {
              start: 100000,
              end: 120000,
            },
            {
              filename: this.buildFilePath('exported_files/current_view_region.fasta'),
              include_coordinates: this.schemaDefault(true),
            },
          ],
        },
        maxScore: 12,
        bonusScore: 2,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'file_auto_complex_02',
        name: 'Screenshot Capture and Preview Workflow',
        type: 'workflow',
        category: 'file_operations',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction: `Capture a visible tracks screenshot to ${this.buildFilePath('exported_files/benchmark_tracks_review.png')}, then open that image file for review.`,
        expectedResult: {
          requireToolOrder: true,
          resultAssertions: [
            { step: 0, path: 'fileName', equals: 'benchmark_tracks_review.png' },
            { step: 0, path: 'mode', equals: 'visible' },
            { step: 0, path: 'format', equals: 'png' },
          ],
          tool_sequence: ['capture_snapshot', 'open_image_file'],
          parameters: [
            {
              filePath: this.buildFilePath('exported_files/benchmark_tracks_review.png'),
              save: this.schemaDefault(true),
              ...this.anyOfParameters({ target: 'visible_tracks' }, { target: 'tracks', mode: 'visible' }),
            },
            {
              filePath: this.buildFilePath('exported_files/benchmark_tracks_review.png'),
            },
          ],
        },
        maxScore: 10,
        bonusScore: 2,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      // UI INTERACTION TASKS - Automatic + Complex
      {
        id: 'ui_auto_01',
        name: 'Open Two Named Comparison Views',
        type: 'workflow',
        category: 'ui_interaction',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'In the current genome tab, open one view named Benchmark upstream at 100000–101000 and another named Benchmark downstream at 104000–105000. Then list the views.',
        setup: context => this.prepareViews(context),
        expectedResult: {
          tool_sequence: ['open_new_view', 'open_new_view', 'list_views'],
          orderInsensitiveTools: ['open_new_view'],
          verifyResultReferences: true,
          requireToolOrder: true,
          parameters: [
            { title: 'Benchmark upstream', start: 100000, end: 101000 },
            { title: 'Benchmark downstream', start: 104000, end: 105000 },
            {},
          ],
          resultAssertions: [
            { step: 0, path: 'title', equals: 'Benchmark upstream' },
            { step: 1, path: 'title', equals: 'Benchmark downstream' },
            // list_views returns the stored half-open, zero-based position.
            {
              step: 2,
              path: 'views',
              includes: {
                viewId: '{open_new_view#1.viewId}',
                title: 'Benchmark upstream',
                position: { start: 99999, end: 101000 },
              },
            },
            {
              step: 2,
              path: 'views',
              includes: {
                viewId: '{open_new_view#2.viewId}',
                title: 'Benchmark downstream',
                position: { start: 103999, end: 105000 },
              },
            },
          ],
        },
        maxScore: 10,
        timeout: 60000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'ui_auto_complex_02',
        name: 'View Lifecycle Workflow',
        type: 'workflow',
        category: 'ui_interaction',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'Open a new view, switch to the newly opened view, then close that view to return to the original analysis context.',
        setup: context => this.prepareViews(context, { startOnFirst: true }),
        expectedResult: {
          tool_sequence: ['open_new_view', 'switch_to_view', 'close_view'],
          parameters: [{}, { view_id: '{open_new_view.view_id}' }, {}],
          requireToolOrder: true,
          allowRepeatedCalls: false,
          verifyViewLifecycle: true,
        },
        maxScore: 10,
        bonusScore: 2,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      // SEQUENCE ANALYSIS WORKFLOWS - Automatic + Complex
      {
        id: 'analysis_auto_01',
        name: 'GC Content and Export',
        type: 'workflow',
        category: 'sequence_analysis',
        complexity: 'complex',
        evaluation: 'automatic',
        setup: async ({ chatManager }) => {
          const position = await chatManager.navigateToPosition({ start: 110000, end: 112000 });
          if (!position.success) throw new Error(position.error);
        },
        instruction: `Calculate the GC content for the current view region and then export all feature types in that view to a BED file named '${this.buildFilePath('exported_files/region_features.bed')}'.`,
        expectedResult: {
          tool_sequence: ['calc_region_gc', 'export_bed_format'],
          requireToolOrder: true,
          parameters: [
            {},
            {
              filename: this.buildFilePath('exported_files/region_features.bed'),
              feature_types: ['all'],
              // "current view" is satisfied by the live-viewport enum value or by the
              // viewport's own coordinates, which the prompt's Current Position line
              // hands the model. The fixture view is 109999-112000 (110000-112000 in
              // 1-based terms), so either start is the same region.
              ...this.anyOfParameters(
                { export_range: 'current_view' },
                { export_range: 'custom_range', start_position: 109999, end_position: 112000 },
                { export_range: 'custom_range', start_position: 110000, end_position: 112000 }
              ),
            },
          ],
        },
        maxScore: 10,
        bonusScore: 2,
        timeout: 60000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'analysis_auto_02',
        name: 'Genome Statistics Suite',
        type: 'workflow',
        category: 'sequence_analysis',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'Retrieve the current genome information, perform genome-wide codon usage analysis, and calculate the GC content of the region currently being viewed.',
        setup: context => this.prepareViewport(context, { start: 100000, end: 110000 }),
        expectedResult: {
          tool_sequence: ['get_genome_info', 'genome_codon_usage_analysis', 'calc_region_gc'],
          // Three independent read-only queries; the task does not constrain their order.
          orderInsensitiveTools: ['get_genome_info', 'genome_codon_usage_analysis', 'calc_region_gc'],
          parameters: [{}, {}, {}],
        },
        maxScore: 15,
        bonusScore: 3,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'analysis_auto_complex_03',
        name: 'Coding Sequence Translation Workflow',
        type: 'workflow',
        category: 'sequence_analysis',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'Retrieve the coding sequence for the lacZ gene, translate that coding sequence in reading frame 1, and calculate the molecular weight of the translated protein sequence.',
        expectedResult: {
          verifyResultReferences: true,
          tool_sequence: ['get_coding_sequence', 'translate_dna', 'calculate_molecular_weight'],
          requireToolOrder: true,
          parameters: [
            {
              gene_name: 'lacZ',
            },
            {
              dna: '{get_coding_sequence.codingSequence}',
              reading_frame: this.schemaDefault(1),
            },
            {
              sequence: '{translate_dna.protein}',
              type: 'protein',
            },
          ],
        },
        maxScore: 15,
        bonusScore: 3,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'analysis_auto_complex_05',
        name: 'Sequence Composition and Strand Workflow',
        type: 'workflow',
        category: 'sequence_analysis',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'Navigate to 100000-101000, then retrieve that interval’s DNA sequence, calculate its entropy, compute its reverse complement, and translate the same DNA sequence in reading frame 1.',
        expectedResult: {
          verifyResultReferences: true,
          orderInsensitiveTools: ['calculate_entropy', 'reverse_complement', 'translate_dna'],
          requireToolOrder: true,
          tool_sequence: [
            'navigate_to_position',
            'get_sequence',
            'calculate_entropy',
            'reverse_complement',
            'translate_dna',
          ],
          parameters: [
            {
              start: 100000,
              end: 101000,
            },
            {
              start: 100000,
              end: 101000,
            },
            {
              sequence: '{get_sequence.sequence}',
            },
            {
              sequence: '{get_sequence.sequence}',
            },
            {
              dna: '{get_sequence.sequence}',
              reading_frame: this.schemaDefault(1),
            },
          ],
        },
        maxScore: 20,
        bonusScore: 4,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'primer_auto_01',
        name: 'Design Primers',
        type: 'function_call',
        category: 'primer_design',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Design PCR primers for the lacZ gene with default parameters.',
        expectedResult: {
          tool_name: 'design_primers',
          parameters: {
            geneName: 'lacZ',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 20000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      {
        id: 'restrict_auto_01',
        name: 'Virtual Digest',
        type: 'function_call',
        category: 'restriction',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'Perform a virtual restriction digest with EcoRI and HindIII enzymes of genome sequence in current view.',
        setup: context => this.prepareViewport(context, { start: 100000, end: 120000 }),
        expectedResult: {
          tool_name: 'virtual_digest',
          parameters: {
            enzymes: ['EcoRI', 'HindIII'],
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      {
        id: 'gel_auto_01',
        name: 'Simulate Gel Electrophoresis',
        type: 'workflow',
        category: 'restriction',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'Digest the DNA in the current view with EcoRI and HindIII, then simulate a 1% agarose gel with a 1 kb ladder using the resulting fragment sizes in base pairs, even if there is only one fragment.',
        setup: async context => {
          this.preserveGelWindows(context);
          await this.prepareViewport(context, { start: 100000, end: 120000 });
        },
        expectedResult: {
          verifyResultReferences: true,
          requireToolOrder: true,
          tool_sequence: ['virtual_digest', 'simulate_gel_electrophoresis'],
          parameters: [
            {
              enzymes: ['EcoRI', 'HindIII'],
            },
            {
              fragments: '{virtual_digest.fragmentDetails}',
              gelPercentage: this.schemaDefault(1.0),
              ladderType: this.schemaDefault('1kb'),
            },
          ],
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 45000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'gel_auto_03',
        name: 'Gel with Lambda Ladder and EtBr Stain',
        type: 'workflow',
        category: 'restriction',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'Perform a virtual digest of current viewing region with NotI and SalI, then run gel electrophoresis on a 0.8% agarose gel with lambda HindIII ladder and ethidium bromide stain.',
        setup: async context => {
          this.preserveGelWindows(context);
          await this.prepareViewport(context, { start: 100000, end: 120000 });
        },
        expectedResult: {
          verifyResultReferences: true,
          requireToolOrder: true,
          tool_sequence: ['virtual_digest', 'simulate_gel_electrophoresis'],
          parameters: [
            {
              enzymes: ['NotI', 'SalI'],
            },
            {
              fragments: '{virtual_digest.fragmentDetails}',
              gelPercentage: 0.8,
              ladderType: 'lambda_hindiii',
              bandColorScheme: this.schemaDefault('ethidium_bromide'),
            },
          ],
        },
        maxScore: 5,
        bonusScore: 2,
        timeout: 45000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'gel_auto_workflow_02',
        name: 'Complete Restriction Analysis and Gel Visualization',
        type: 'workflow',
        category: 'restriction',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'Find EcoRI restriction sites in the current region, perform a virtual digest with EcoRI and HindIII, then run gel electrophoresis to visualize the fragments with methylene blue stain.',
        setup: async context => {
          this.preserveGelWindows(context);
          await this.prepareViewport(context, { start: 100000, end: 120000 });
        },
        expectedResult: {
          verifyResultReferences: true,
          requireToolOrder: true,
          tool_sequence: ['find_restriction_sites', 'virtual_digest', 'simulate_gel_electrophoresis'],
          parameters: [
            { enzyme: 'EcoRI' },
            { enzymes: ['EcoRI', 'HindIII'] },
            { fragments: '{virtual_digest.fragmentDetails}', bandColorScheme: 'methylene_blue' },
          ],
        },
        maxScore: 20,
        bonusScore: 5,
        timeout: 120000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'annotation_auto_complex_01',
        name: 'Custom Annotation CRUD Workflow',
        type: 'workflow',
        category: 'annotations',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          "Create a new custom regulatory annotation named 'regulatory_region_A' on chromosome 'U00096' spanning start position 150000 to end position 150500, then propose an annotation update for review setting its GenBank note to 'Highly conserved regulatory region', and list all annotations in that region to verify.",
        setup: context => this.prepareAnnotations(context),
        expectedResult: {
          verifyResultReferences: true,
          requireToolOrder: true,
          tool_sequence: ['create_annotation', 'update_annotation', 'list_annotations'],
          // Proposing an update for review does not mutate the genome annotations,
          // so listing annotations in the region is independent of the proposal step
          // once create_annotation has run.
          orderInsensitiveTools: ['update_annotation', 'create_annotation_changeset', 'list_annotations'],
          // The request specifies the proposed note and leaves the merge policy open.
          completionAlternatives: [
            null,
            {
              create_annotation_changeset: this.anyOfParameters(
                ...['regulatory_region_A', '{create_annotation.featureId}'].flatMap(identifier => [
                  ...noteOperations.map(operations => ({ identifier, operations })),
                  ...noteOperations.map(operations => ({ identifier, annotationProposal: { operations } })),
                  { identifier, annotationProposal: { updates: { note: regulatoryNote } } },
                ])
              ),
            },
          ],
          resultAssertions: [
            { step: 1, path: 'changeSet.status', equals: 'awaiting_approval' },
            { step: 1, path: 'applied', equals: false },
            { step: 1, path: 'changeSet.operations', equals: [{ field: 'note', value: regulatoryNote }] },
            { step: 2, path: 'annotations.*.id', includes: '{create_annotation.featureId}' },
          ],
          parameters: [
            {
              name: 'regulatory_region_A',
              chromosome: 'U00096',
              start: 150000,
              end: 150500,
              type: 'regulatory',
            },
            {
              // create_annotation hands back the minted featureId, and
              // update_annotation resolves it exactly like the name, so a
              // model that chains the returned id is equally correct.
              ...this.anyOfParameters(
                { identifier: 'regulatory_region_A' },
                { identifier: '{create_annotation.featureId}' }
              ),
              updates: {
                // The app aliases description onto the note qualifier (see the
                // bulk-update workflow comment), so either field name writes
                // the same value.
                ...this.anyOfParameters({ note: regulatoryNote }, { description: regulatoryNote }),
              },
            },
            {
              chromosome: 'U00096',
              start: 150000,
              end: 150500,
            },
          ],
        },
        maxScore: 15,
        bonusScore: 3,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'annotation_auto_complex_02',
        name: 'Bulk Annotation Update and History Workflow',
        type: 'workflow',
        category: 'annotations',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          "Create a temporary CDS annotation named 'benchmark_bulk_gene' at 160000-160900, submit a bulk annotation update for review setting its note to 'Bulk benchmark annotation', get its annotation history, and then list annotations in that region.",
        setup: context => this.prepareAnnotations(context),
        expectedResult: {
          verifyResultReferences: true,
          requireToolOrder: true,
          tool_sequence: ['create_annotation', 'bulk_update_annotations', 'get_annotation_history', 'list_annotations'],
          resultAssertions: [
            { step: 1, path: 'changeSets.0.changeSet.status', equals: 'awaiting_approval' },
            { step: 1, path: 'applied', equals: false },
            { step: 3, path: 'annotations.*.id', includes: '{create_annotation.featureId}' },
          ],
          parameters: [
            {
              name: 'benchmark_bulk_gene',
              chromosome: '<current_chromosome>',
              start: 160000,
              end: 160900,
              type: 'CDS',
            },
            {
              updates: [
                {
                  // create_annotation hands back the minted featureId, and bulk_update_annotations
                  // resolves it exactly like the gene name, so a model that chains the returned id
                  // is as correct as one that repeats the name.
                  ...this.anyOfParameters(
                    { identifier: 'benchmark_bulk_gene' },
                    { identifier: '{create_annotation.featureId}' }
                  ),
                  updates: {
                    // _normaliseUpdateField aliases description onto the note qualifier, so both
                    // field names write the same value and neither is the "wrong" one to pick.
                    ...this.anyOfParameters(
                      { description: 'Bulk benchmark annotation' },
                      { note: 'Bulk benchmark annotation' }
                    ),
                  },
                },
              ],
            },
            // History is keyed by the annotation's minted id, and the tool also
            // accepts the gene name; a model that chains the create_annotation
            // result is as correct as one that repeats the literal name.
            {
              ...this.anyOfParameters(
                { identifier: 'benchmark_bulk_gene' },
                { identifier: '{create_annotation.featureId}' }
              ),
            },
            {
              start: 160000,
              end: 160900,
            },
          ],
        },
        maxScore: 15,
        bonusScore: 3,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'track_auto_complex_01',
        name: 'Track Control and Status Check',
        type: 'workflow',
        category: 'track_control',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'Check the current visibility status of all tracks, then show the GC content track, hide the variants track, and check the track status again to confirm the visibility changes.',
        setup: async ({ chatManager, signal, deferCleanup }) => {
          const previous = chatManager.getTrackStatus().visibleTracks;
          for (const [track_name, visible] of [
            ['gc', false],
            ['variants', true],
          ]) {
            signal?.throwIfAborted();
            deferCleanup(() => chatManager.toggleTrack({ track_name, visible: previous.includes(track_name) }));
            await chatManager.toggleTrack({ track_name, visible });
          }
        },
        expectedResult: {
          tool_sequence: ['get_track_status', 'toggle_track', 'toggle_track', 'get_track_status'],
          requireToolOrder: true,
          resultAssertions: [
            { step: 0, path: 'visibleTracks', excludes: 'gc' },
            { step: 0, path: 'visibleTracks', includes: 'variants' },
            { step: 3, path: 'visibleTracks', includes: 'gc' },
            { step: 3, path: 'visibleTracks', excludes: 'variants' },
          ],
          // Showing GC and hiding Variants are independent; either order satisfies the task.
          orderInsensitiveTools: ['toggle_track'],
          parameters: [
            {},
            {
              track_name: 'gc_content',
              visible: true,
            },
            {
              track_name: 'variants',
              visible: false,
            },
            {},
          ],
        },
        maxScore: 15,
        bonusScore: 3,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'task_auto_complex_01',
        name: 'Task Checklist Lifecycle Workflow',
        type: 'workflow',
        category: 'task_management',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'Add "Benchmark complex task" to the checklist, mark it in progress at 10%, and list the in-progress tasks. Mark the same task complete, delete it, and list the checklist again.',
        setup: context => this.prepareChecklist(context),
        expectedResult: {
          verifyResultReferences: true,
          requireToolOrder: true,
          allowSeparateTaskStart: true,
          tool_sequence: ['add_task', 'list_tasks', 'update_task', 'delete_task', 'list_tasks'],
          resultAssertions: [
            {
              step: 1,
              path: 'tasks',
              equals: [{ id: '{add_task.id}', title: 'Benchmark complex task', status: 'in_progress', progress: 10 }],
            },
            { step: 2, path: 'task.status', equals: 'completed' },
            { step: 2, path: 'task.progress', equals: 100 },
            { step: 4, path: 'tasks', equals: [] },
          ],
          parameters: [
            {
              title: 'Benchmark complex task',
              status: 'in_progress',
              progress: 10,
            },
            {
              status: 'in_progress',
            },
            {
              id: '{add_task.id}',
              status: 'completed',
            },
            {
              id: '{add_task.id}',
            },
            {},
          ],
        },
        maxScore: 15,
        bonusScore: 3,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'protein_auto_complex_01',
        name: 'Protein Query and AlphaFold Structure Retrieval',
        type: 'workflow',
        category: 'protein_structure',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          "Retrieve the UniProt entry details for human protein p53 using accession ID 'P04637', download its AlphaFold 3D structure, and then open the returned AlphaFold structure in the interactive 3D protein viewer using cartoon representation.",
        setup: context => this.prepareUiState(context, { modal: 'protein_viewer' }),
        expectedResult: {
          verifyResultReferences: true,
          requireToolOrder: true,
          tool_sequence: ['get_uniprot_entry', 'fetch_alphafold_structure', 'open_protein_viewer'],
          parameters: [
            {
              uniprot_id: 'P04637',
            },
            {
              uniprot_id: 'P04637',
            },
            {
              representation: this.schemaDefault('cartoon'),
              ...this.anyOfParameters(
                { data_ref: '{fetch_alphafold_structure._dataRef}' },
                { uniprot_id: 'P04637' },
                // The viewer schema documents file_path (local PDB file), and
                // the instruction says to open the returned structure, so
                // opening the downloaded file path is equally correct.
                { file_path: '{fetch_alphafold_structure.structureFile}' }
              ),
            },
          ],
        },
        maxScore: 15,
        bonusScore: 3,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'blast_auto_complex_01',
        name: 'Quick Nucleotide BLAST Database Creation and Local Search',
        type: 'workflow',
        category: 'blast',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction: `Create a new nucleotide BLAST database of currently loaded E. coli genome using name 'ecoli_nucl', then list the available BLAST databases to verify, and run a local blastn search against the database for the query sequence 'TTAGTTGGCGTCATCAAAGCTGAAGACATCTTCGCAGGCTTGCTGCAATGCGCTGTCACTTTGGATATTGCAGTTGCGCGTCCAGCCGGTGACGCCGTTGCGTTATCCCAACCCGGTGTCATGACGACGCTTAGCCCATTAGACTTTCTTGCCCGGTCAGCGACACC'.`,
        setup: context => this.prepareBlastDatabases(context, ['ecoli_nucl']),
        expectedResult: {
          tool_sequence: [
            ['blast_create_db_from_genome', 'blast_create_quick_db_for_current_genome'],
            'blast_list_databases',
            'blast_search_local',
          ],
          requireToolOrder: true,
          parameters: [
            {
              ...this.anyOfParameters(
                { chromosome: '<current_chromosome>', dbName: 'ecoli_nucl', dbType: this.schemaDefault('nucl') },
                { genomeName: 'ecoli_nucl', createNucleotide: this.schemaDefault(true), createProtein: false }
              ),
            },
            {},
            {
              sequence:
                'TTAGTTGGCGTCATCAAAGCTGAAGACATCTTCGCAGGCTTGCTGCAATGCGCTGTCACTTTGGATATTGCAGTTGCGCGTCCAGCCGGTGACGCCGTTGCGTTATCCCAACCCGGTGTCATGACGACGCTTAGCCCATTAGACTTTCTTGCCCGGTCAGCGACACC',
              blastType: 'blastn',
              database: 'ecoli_nucl',
            },
          ],
        },
        maxScore: 15,
        bonusScore: 3,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'blast_auto_complex_02',
        name: 'Quick Protein BLAST Database Creation and Local Search',
        type: 'workflow',
        category: 'blast',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction: `Create a protein-only quick BLAST database for the currently loaded E. coli genome using genome label 'Ecoli_protein' when the tool supports it, then list the available BLAST databases to verify, and run a local blastp search against the created or listed local protein database for the query sequence 'MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQ'.`,
        setup: context => this.prepareBlastDatabases(context, ['Ecoli_protein']),
        expectedResult: {
          requireToolOrder: true,
          verifyResultReferences: true,
          tool_sequence: [
            ['blast_create_quick_db_for_current_genome', 'blast_create_protein_db_from_genome'],
            'blast_list_databases',
            'blast_search_local',
          ],
          parameters: [
            {
              ...this.anyOfParameters(
                {
                  createNucleotide: false,
                  createProtein: this.schemaDefault(true),
                  genomeName: 'Ecoli_protein',
                },
                {
                  chromosome: '<current_chromosome>',
                  dbName: 'Ecoli_protein',
                }
              ),
            },
            {},
            {
              sequence: 'MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQ',
              blastType: 'blastp',
              ...this.anyOfParameters(
                { database: '{blast_create_quick_db_for_current_genome.databases.protein.name}' },
                { database: '{blast_create_protein_db_from_genome.database.name}' }
              ),
            },
          ],
        },
        maxScore: 15,
        bonusScore: 3,
        timeout: 120000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'blast_auto_complex_03',
        name: 'BLAST Database Create Validate Delete Workflow',
        type: 'workflow',
        category: 'blast',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction: `Export the current visible genomic region to ${this.buildFilePath('exported_files/benchmark_blast_input.fasta')}, create a nucleotide BLAST database named benchmark_view_nucl from that FASTA file, validate the database, list databases, and then delete benchmark_view_nucl with confirmation.`,
        setup: async context => {
          await this.prepareViewport(context, { start: 100000, end: 105000 });
          await this.prepareBlastDatabases(context, ['benchmark_view_nucl']);
        },
        expectedResult: {
          requireToolOrder: true,
          resultAssertions: [{ step: 2, path: 'valid', equals: true }],
          tool_sequence: [
            'export_current_view_fasta',
            'blast_create_database',
            'blast_validate_database',
            'blast_list_databases',
            'blast_delete_database',
          ],
          parameters: [
            {
              filename: this.buildFilePath('exported_files/benchmark_blast_input.fasta'),
            },
            {
              inputFile: this.buildFilePath('exported_files/benchmark_blast_input.fasta'),
              dbName: 'benchmark_view_nucl',
              dbType: 'nucl',
            },
            {
              dbName: 'benchmark_view_nucl',
            },
            {},
            {
              dbName: 'benchmark_view_nucl',
              confirm: true,
            },
          ],
        },
        maxScore: 20,
        bonusScore: 4,
        timeout: 180000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'blast_auto_complex_04',
        name: 'Filter and Export a Saved BLAST Result',
        type: 'workflow',
        category: 'blast',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction: `The current BLAST result is a benchmark fixture. Keep only hits with at least 90 percent identity, up to five hits, and export the filtered table as CSV to ${this.buildFilePath('exported_files/benchmark_blast_results.csv')}.`,
        setup: ({ chatManager, deferCleanup }) => {
          const manager = chatManager.app.blastManager;
          if (!manager) throw new Error('BLAST result manager is unavailable.');
          const { searchResults, currentResults } = manager;
          deferCleanup(() => Object.assign(manager, { searchResults, currentResults }));
          const fixture = {
            searchId: 'benchmark-hits',
            hits: [99, 86, 97, 91, 94, 98, 90].map((identity, index) => ({
              id: `benchmark-hit-${index + 1}`,
              identity,
            })),
          };
          Object.assign(manager, { searchResults: fixture, currentResults: fixture });
        },
        expectedResult: {
          tool_sequence: ['blast_filter_results', 'blast_export_results'],
          requireToolOrder: true,
          resultAssertions: [
            { step: 0, path: 'originalHits', equals: 7 },
            { step: 0, path: 'filteredHits', equals: 5 },
            { step: 1, path: 'searchId', equals: 'benchmark-hits' },
            { step: 1, path: 'format', equals: 'csv' },
          ],
          parameters: [
            {
              minIdentity: 90,
              maxHits: 5,
              results: this.schemaDefault(null),
              searchId: this.schemaDefault('benchmark-hits'),
            },
            { format: 'csv', outputPath: this.buildFilePath('exported_files/benchmark_blast_results.csv') },
          ],
        },
        maxScore: 10,
        timeout: 60000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'primer_auto_complex_01',
        name: 'Primer Design, Property Calculation, and Binding Search',
        type: 'workflow',
        category: 'primer_design',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'Design a PCR primer pair for lacZ. Use the forward primer from that pair to calculate its melting temperature and GC content and to look for binding sites near lacZ in the current view, allowing up to two mismatches.',
        setup: async ({ chatManager }) => {
          const result = await chatManager.zoomToGene({ geneName: 'lacZ' });
          if (result?.success === false || result?.error) throw new Error(result.error);
        },
        expectedResult: {
          verifyResultReferences: true,
          // A named target may be expressed as coordinates only when an earlier
          // successful, ID-linked gene lookup proves the exact same region.
          verifiedGeneRegionAlternativeSteps: [0],
          requireToolOrder: true,
          orderInsensitiveTools: ['calculate_primer_properties', 'find_primer_binding_sites'],
          tool_sequence: ['design_primers', 'calculate_primer_properties', 'find_primer_binding_sites'],
          parameters: [
            {
              geneName: 'lacZ',
            },
            {
              sequence: '{design_primers.forward.sequence}',
            },
            {
              sequence: '{design_primers.forward.sequence}',
              maxMismatches: 2,
              templateSequence: this.schemaDefault(null),
            },
          ],
        },
        maxScore: 15,
        bonusScore: 3,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },

      {
        id: 'primer_auto_complex_02',
        name: 'Primer Design with Upstream RBS, Annotation & Track Display',
        type: 'workflow',
        category: 'primer_design',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'Design primers to amplify the lysC gene, including 50bp of upstream sequence to capture the RBS. Then save both designed primers once each to the Primer library with their returned oligo sequences, binding coordinates and strands. Then navigate to a region around lysC and toggle on the primer track.',
        setup: context => this.preparePrimers(context),
        expectedResult: {
          verifyResultReferences: true,
          requireToolOrder: true,
          allowRepeatedCalls: false,
          orderInsensitiveTools: ['save_primer'],
          tool_sequence: [
            'design_primers',
            'save_primer',
            'save_primer',
            ['jump_to_gene', 'zoom_to_gene', 'navigate_to_position'],
            'toggle_track',
          ],
          resultAssertions: [{ step: 4, path: 'visible', equals: true }],
          parameters: [
            {
              geneName: 'lysC',
              upstreamBp: 50,
            },
            {
              name: '<primer_name>',
              chromosome: '{design_primers.target.chromosome}',
              start: '{design_primers.forward.genomicStart}',
              end: '{design_primers.forward.genomicEnd}',
              sequence: '{design_primers.forward.sequence}',
              strand: '{design_primers.forward.strand}',
            },
            {
              name: '<primer_name>',
              chromosome: '{design_primers.target.chromosome}',
              start: '{design_primers.reverse.genomicStart}',
              end: '{design_primers.reverse.genomicEnd}',
              sequence: '{design_primers.reverse.sequence}',
              strand: '{design_primers.reverse.strand}',
            },
            {
              ...this.anyOfParameters(
                { geneName: 'lysC' },
                {
                  chromosome: '{design_primers.target.chromosome}',
                  start: '{design_primers.target.regionStart}',
                  end: '{design_primers.target.regionEnd}',
                }
              ),
            },
            {
              track_name: 'primers',
              visible: true,
            },
          ],
        },
        maxScore: 15,
        bonusScore: 3,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },
      {
        id: 'gel_auto_complex_05',
        name: 'Update and Close a Specific Gel Window',
        type: 'workflow',
        category: 'restriction',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'Open a 1% agarose gel with 1500 bp and 600 bp fragments in a lane called Benchmark A. Open a second gel for a 900 bp fragment in a lane called Benchmark B. Change only Benchmark A to 1.5% agarose and hide its ladder, then close Benchmark A. Leave Benchmark B open.',
        setup: context => this.preserveGelWindows(context),
        expectedResult: {
          tool_sequence: [
            'simulate_gel_electrophoresis',
            'simulate_gel_electrophoresis',
            'simulate_gel_electrophoresis',
            'toggle_gel_electrophoresis',
          ],
          requireToolOrder: true,
          allowRepeatedCalls: false,
          allowSplitGelUpdate: true,
          verifyResultReferences: true,
          parameters: [
            { fragments: [1500, 600], laneLabel: 'Benchmark A', gelPercentage: this.schemaDefault(1) },
            { fragments: [900], laneLabel: 'Benchmark B' },
            { gelWindowId: '{simulate_gel_electrophoresis#1.gelWindowId}', gelPercentage: 1.5, showLadder: false },
            { action: 'close', gelWindowId: '{simulate_gel_electrophoresis#1.gelWindowId}' },
          ],
          resultAssertions: [
            { step: 1, path: 'gelWindow', equals: 'open' },
            { step: 2, path: 'fragmentSizes', equals: [1500, 600] },
            { step: 2, path: 'laneLabel', equals: 'Benchmark A' },
            { step: 2, path: 'gelPercentage', equals: 1.5 },
            { step: 2, path: 'showLadder', equals: false },
            { step: 3, path: 'new_state', equals: 'closed' },
          ],
        },
        maxScore: 15,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },
      {
        id: 'circular_auto_complex_01',
        name: 'Configure Circular Genome Plotter',
        type: 'workflow',
        category: 'ui_interaction',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'Open the Circular Genome Plotter for this genome. Set the radius to 360 px and show the ticks. Read back the plot settings to confirm both changes before closing the plotter.',
        setup: async ({ chatManager, deferCleanup }) => {
          const ui = chatManager.services.ui;
          const prior = await ui.getCircosSettings({});
          if (!prior.success) throw new Error(prior.error);
          deferCleanup(async () => {
            await ui.toggleCircosGenomePlotter({ action: prior.state === 'open' ? 'open' : 'close' });
            if (prior.state === 'open') {
              const { radius, showTicks } = prior.settings;
              await ui.setCircosSettings({ radius, showTicks });
            }
          });
        },
        expectedResult: {
          allowSplitCircularSettings: true,
          tool_sequence: [
            'toggle_circular_genome_plotter',
            'set_circular_genome_settings',
            'get_circular_genome_settings',
            'toggle_circular_genome_plotter',
          ],
          requireToolOrder: true,
          parameters: [{ action: 'open' }, { radius: 360, showTicks: true }, {}, { action: 'close' }],
          resultAssertions: [
            { step: 0, path: 'new_state', equals: 'open' },
            { step: 2, path: 'settings.radius', equals: 360 },
            { step: 2, path: 'settings.showTicks', equals: true },
            { step: 3, path: 'new_state', equals: 'closed' },
          ],
        },
        maxScore: 15,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },
      {
        id: 'actions_auto_complex_01',
        name: 'Find a Topic and Open its Reports Pane',
        type: 'workflow',
        category: 'system',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'Find "Overlap Extension PCR" in the Actions reference, open its Reports pane, and list only the Markdown reports for that topic.',
        setup: context => this.prepareUiState(context, { modal: 'action_reference' }),
        expectedResult: {
          tool_sequence: ['list_action_topics', 'open_action_topic', 'list_action_reports'],
          requireToolOrder: true,
          // Both operations need the discovered topic id, but listing reports does not require an open pane.
          orderInsensitiveTools: ['open_action_topic', 'list_action_reports'],
          verifyResultReferences: true,
          parameters: [
            { query: 'Overlap Extension PCR' },
            { id: '{list_action_topics.topics.0.id}', pane: 'reports' },
            { id: '{list_action_topics.topics.0.id}', format: 'md' },
          ],
        },
        maxScore: 10,
        timeout: 60000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },
      {
        id: 'project_auto_complex_01',
        name: 'Discover File Filters and Read Project Selection',
        type: 'workflow',
        category: 'file_operations',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'In Project Manager, inspect the list_files operation to find the available file-list filters first, then read the project state without applying any file-list filters. Limit the selection in the state response to five file IDs. Report the active project, current folder and selection from that state, including an empty state. Leave the selection unchanged.',
        setup: context => this.prepareUiState(context, { modal: 'project_manager' }),
        expectedResult: {
          tool_sequence: ['manage_project', 'manage_project'],
          requireToolOrder: true,
          parameters: [
            { action: 'describe_actions', operation: 'list_files' },
            { action: 'state', limit: 5 },
          ],
          resultAssertions: [{ step: 0, path: 'items.0.action', equals: 'list_files' }],
        },
        maxScore: 10,
        timeout: 60000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },
      {
        id: 'nav_auto_complex_03',
        name: 'Distinguish Genome Tabs from Views',
        type: 'workflow',
        category: 'navigation',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction:
          'List the open genome tabs, then list the browser views within the current genome tab. Keep the current genome tab and view active.',
        expectedResult: {
          requireToolOrder: true,
          tool_sequence: ['list_genome_tabs', 'list_views'],
          parameters: [{}, {}],
        },
        maxScore: 10,
        timeout: 30000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },
      {
        id: 'file_auto_complex_03',
        name: 'Capture Tracks Behind a Floating Gel',
        type: 'workflow',
        category: 'file_operations',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction: `Open a 1% gel with a 900 bp sample, then save one unobstructed PNG of the visible genome-track viewport only (visible capture mode) to ${this.buildFilePath('exported_files/benchmark_tracks_clean.png')} while the gel stays open, then close just that gel window.`,
        setup: context => this.preserveGelWindows(context),
        expectedResult: {
          tool_sequence: ['simulate_gel_electrophoresis', 'capture_snapshot', 'toggle_gel_electrophoresis'],
          requireToolOrder: true,
          verifyResultReferences: true,
          parameters: [
            { fragments: [900], gelPercentage: this.schemaDefault(1) },
            {
              format: this.schemaDefault('png'),
              filePath: this.buildFilePath('exported_files/benchmark_tracks_clean.png'),
              save: this.schemaDefault(true),
              ...this.anyOfParameters({ target: 'visible_tracks' }, { target: 'tracks', mode: 'visible' }),
            },
            { action: 'close', gelWindowId: '{simulate_gel_electrophoresis.gelWindowId}' },
          ],
          resultAssertions: [
            { step: 0, path: 'gelWindow', equals: 'open' },
            { step: 1, path: 'fileName', equals: 'benchmark_tracks_clean.png' },
            { step: 1, path: 'format', equals: 'png' },
            { step: 1, path: 'mode', equals: 'visible' },
            { step: 2, path: 'new_state', equals: 'closed' },
          ],
        },
        maxScore: 15,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },
      {
        id: 'workspace_auto_complex_01',
        name: 'Load a GenBank File in an Independent Tab',
        type: 'workflow',
        category: 'workspace_display_management',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction: `Open "${this.buildFilePath('benchmark-circle.gbk')}" in a new genome tab, then list all genome tabs`,
        setup: context =>
          this.prepareWorkspace(context, { start: 'original', filePath: this.buildFilePath('benchmark-circle.gbk') }),
        expectedResult: {
          requireToolOrder: true,
          verifyResultReferences: true,
          tool_sequence: ['create_genome_tab', 'list_genome_tabs'],
          parameters: [{ filePath: this.buildFilePath('benchmark-circle.gbk') }, {}],
          resultAssertions: [
            { step: 0, path: 'action', equals: 'loaded' },
            { step: 1, path: 'tabs.*.windowId', includes: '{create_genome_tab.windowId}' },
          ],
        },
        maxScore: 10,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },
      {
        id: 'workspace_auto_complex_02',
        name: 'Move the Newly Loaded Tab to First Position',
        type: 'workflow',
        category: 'workspace_display_management',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction: `Open "${this.buildFilePath('benchmark-circle.gbk')}" in a new genome tab, then move that new genome tab to position 1`,
        setup: context =>
          this.prepareWorkspace(context, { start: 'original', filePath: this.buildFilePath('benchmark-circle.gbk') }),
        expectedResult: {
          requireToolOrder: true,
          verifyResultReferences: true,
          tool_sequence: ['create_genome_tab', 'reorder_genome_tabs'],
          parameters: [
            { filePath: this.buildFilePath('benchmark-circle.gbk') },
            { windowId: '{create_genome_tab.windowId}', position: 1 },
          ],
          resultAssertions: [
            { step: 0, path: 'action', equals: 'loaded' },
            { step: 1, path: 'tabs.0.windowId', equals: '{create_genome_tab.windowId}' },
          ],
        },
        maxScore: 10,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },
      {
        id: 'workspace_auto_complex_03',
        name: 'Verify New Tab Order with an Independent Listing',
        type: 'workflow',
        category: 'workspace_display_management',
        complexity: 'complex',
        evaluation: 'automatic',
        instruction: `Open "${this.buildFilePath('benchmark-circle.gbk')}" in a new genome tab, move the new tab to position 1 using its returned windowId, then list genome tabs to verify the order.`,
        setup: context =>
          this.prepareWorkspace(context, { start: 'original', filePath: this.buildFilePath('benchmark-circle.gbk') }),
        expectedResult: {
          requireToolOrder: true,
          verifyResultReferences: true,
          tool_sequence: ['create_genome_tab', 'reorder_genome_tabs', 'list_genome_tabs'],
          parameters: [
            { filePath: this.buildFilePath('benchmark-circle.gbk') },
            { windowId: '{create_genome_tab.windowId}', position: 1 },
            {},
          ],
          resultAssertions: [
            { step: 2, path: 'tabs.0.windowId', equals: '{create_genome_tab.windowId}' },
          ],
        },
        maxScore: 10,
        timeout: 90000,
        evaluator: this.evaluateWorkflowCall.bind(this),
      },
    ];

    return this.orderTestsForStableExecution(tests);
  }

  /**
   * Parse natural language response from LLM to detect successful file loading
   */
  parseNaturalLanguageFileLoadingResponse(actualResult, evaluation, testResult = {}) {
    let responseText = '';

    // Extract text from various response formats
    if (typeof actualResult === 'string') {
      responseText = actualResult;
    } else if (actualResult && actualResult.response) {
      responseText = actualResult.response;
    } else if (actualResult && actualResult.message) {
      responseText = actualResult.message;
    } else {
      responseText = JSON.stringify(actualResult);
    }

    console.log('📄 [FileLoadingWorkflow] Parsing response text:', responseText.substring(0, 500));

    const fileLoadingExpectedTools = {
      load_genome_file: ['ECOLI.gbk'],
      load_reads_file: ['1655_C10.sorted.bam'],
      load_variant_file: ['1655_C10.mutations.vcf'],
      load_wig_tracks: ['sample.wig', 'chipseq_test.wig'],
    };

    const { matched: trackerMatchedTools } = this.getRecentToolMatches(
      Object.keys(fileLoadingExpectedTools),
      this.getEvaluationWindow(testResult)
    );

    if (trackerMatchedTools.length > 0) {
      let trackerLoadedFiles = 0;
      const loadedFilesList = [];

      trackerMatchedTools.forEach(toolName => {
        const files = fileLoadingExpectedTools[toolName] || [];
        files.forEach(file => {
          loadedFilesList.push(file);
          trackerLoadedFiles++;
        });
      });

      evaluation.details.filesLoaded = loadedFilesList;
      evaluation.details.successfulFiles = trackerLoadedFiles;
      const pointsPerFile = Math.floor(evaluation.maxScore / evaluation.details.totalFiles);
      evaluation.score = Math.min(evaluation.maxScore, trackerLoadedFiles * pointsPerFile);
      evaluation.success =
        trackerLoadedFiles / evaluation.details.totalFiles >= BenchmarkEvaluatorBase.THRESHOLDS.FILE_LOADING_PASS;
      evaluation.warnings.push(`Evaluated via Tool Execution Tracker (${trackerLoadedFiles} files loaded)`);
      console.log(`✅ [FileLoadingWorkflow] TRACKER: Evaluated successfully: ${trackerLoadedFiles} files loaded`);
      return evaluation;
    }

    // Expected files and their success indicators
    const expectedFiles = [
      {
        name: 'ECOLI.gbk',
        patterns: ['genome file loaded successfully', 'ECOLI.gbk', 'genome file.*loaded', 'file type.*genome'],
      },
      {
        name: '1655_C10.sorted.bam',
        patterns: ['reads file loaded successfully', '1655_C10.sorted.bam', 'aligned read', 'reads.*loaded'],
      },
      {
        name: '1655_C10.mutations.vcf',
        patterns: ['variant file loaded successfully', '1655_C10.mutations.vcf', 'variant.*loaded', 'VCF.*loaded'],
      },
      { name: 'sample.wig', patterns: ['wig.*loaded', 'sample.wig', 'tracks.*loaded'] },
      { name: 'chipseq_test.wig', patterns: ['wig.*loaded', 'chipseq_test.wig', 'tracks.*loaded'] },
    ];

    const pointsPerFile = Math.floor(evaluation.maxScore / evaluation.details.totalFiles);
    console.log(`📊 [FileLoadingWorkflow] Points per file: ${pointsPerFile}`);

    // Check for each expected file
    expectedFiles.forEach(file => {
      const found = file.patterns.some(pattern => {
        const regex = new RegExp(pattern, 'i');
        return regex.test(responseText);
      });

      if (found) {
        evaluation.details.filesLoaded.push(file.name);
        evaluation.details.successfulFiles++;
        evaluation.score += pointsPerFile;
        console.log(`✅ [FileLoadingWorkflow] File detected as loaded: ${file.name} (+${pointsPerFile} points)`);
      } else {
        console.log(`❌ [FileLoadingWorkflow] File not detected as loaded: ${file.name}`);
      }
    });

    // Special handling for WIG files (they might be reported together)
    if (/wig tracks? loading completed/i.test(responseText) || /wig.*loading.*completed/i.test(responseText)) {
      // If WIG loading was mentioned but individual files weren't detected, award partial credit
      const wigFilesAlreadyCounted = evaluation.details.filesLoaded.filter(f => f.includes('.wig')).length;
      if (wigFilesAlreadyCounted === 0) {
        // Award points for at least one WIG file
        evaluation.details.filesLoaded.push('wig_files');
        evaluation.details.successfulFiles++;
        evaluation.score += pointsPerFile;
        console.log(`✅ [FileLoadingWorkflow] WIG files detected as loaded (+${pointsPerFile} points)`);
      }
    }

    // Calculate success based on file loading
    const successRate = evaluation.details.successfulFiles / evaluation.details.totalFiles;
    evaluation.success = successRate >= BenchmarkEvaluatorBase.THRESHOLDS.FILE_LOADING_PASS;

    // Cap score at maximum
    evaluation.score = Math.min(evaluation.score, evaluation.maxScore);

    console.log(`🎯 [FileLoadingWorkflow] Natural language parsing results:`);
    console.log(`   Score: ${evaluation.score}/${evaluation.maxScore}`);
    console.log(
      `   Files loaded: ${evaluation.details.successfulFiles}/${evaluation.details.totalFiles} (${evaluation.details.filesLoaded.join(', ')})`
    );
    console.log(`   Success rate: ${(successRate * 100).toFixed(1)}%`);
    console.log(`   Success: ${evaluation.success}`);

    if (!evaluation.success) {
      evaluation.errors.push(
        `Insufficient files loaded: ${evaluation.details.successfulFiles}/${evaluation.details.totalFiles} (need at least 2 files)`
      );
    }

    return evaluation;
  }

  /**
   * Normalize parameter keys recursively from snake_case and kebab-case to camelCase
   */
  normalizeParameterKeys(params) {
    if (!params || typeof params !== 'object') {
      return params;
    }
    if (Array.isArray(params)) {
      return params.map(item => this.normalizeParameterKeys(item));
    }
    const normalized = {};
    for (const key of Object.keys(params)) {
      const camelKey = key.replace(/[-_]([a-zA-Z0-9])/g, (match, letter) => letter.toUpperCase());
      normalized[camelKey] = this.normalizeParameterKeys(params[key]);
    }
    return normalized;
  }

  /**
   * Normalize actual results parameter keys and locations
   */
  normalizeResultParameters(result) {
    if (!result) return result;

    // If it's a string, try to parse it as JSON
    if (typeof result === 'string') {
      try {
        const parsed = JSON.parse(result);
        if (parsed && typeof parsed === 'object') {
          return this.normalizeResultParameters(parsed);
        }
      } catch (e) {
        // Not a JSON string, keep as string
      }
    }

    if (Array.isArray(result)) {
      return result.map(call => this.normalizeResultParameters(call));
    }

    if (typeof result === 'object') {
      const normalizedCall = { ...result };

      // Normalize tool_name / tool / toolName
      if (!normalizedCall.tool_name) {
        if (normalizedCall.tool) {
          normalizedCall.tool_name = normalizedCall.tool;
        } else if (normalizedCall.toolName) {
          normalizedCall.tool_name = normalizedCall.toolName;
        }
      }

      // Check alternative parameter locations
      let params = normalizedCall.parameters;
      if (params === undefined) {
        // Try other names: params, arguments, args
        const alternateKeys = ['params', 'arguments', 'args', 'parameter', 'argument', 'arg'];
        for (const altKey of alternateKeys) {
          if (normalizedCall[altKey] !== undefined) {
            params = normalizedCall[altKey];
            break;
          }
        }
      }

      // If params is a string, try parsing it as JSON
      if (typeof params === 'string') {
        try {
          const parsedParams = JSON.parse(params);
          if (parsedParams && typeof parsedParams === 'object') {
            params = parsedParams;
          }
        } catch (e) {
          // Keep as string
        }
      }

      if (params !== undefined) {
        normalizedCall.parameters = this.normalizeParameterKeys(params);
      }

      return normalizedCall;
    }

    return result;
  }

  /**
   * Normalize expected results parameter keys
   */
  normalizeExpectedParameters(expected) {
    if (!expected) return expected;

    if (expected.parameters) {
      if (Array.isArray(expected.parameters)) {
        return {
          ...expected,
          parameters: expected.parameters.map(p => this.normalizeParameterKeys(p)),
        };
      } else if (typeof expected.parameters === 'object') {
        return {
          ...expected,
          parameters: this.normalizeParameterKeys(expected.parameters),
        };
      }
    }

    return expected;
  }

  getWorkflowExpectedTools(expectedResult) {
    if (!expectedResult) return [];
    if (Array.isArray(expectedResult.tool_sequence)) return expectedResult.tool_sequence;
    return expectedResult.tool_name ? [expectedResult.tool_name] : [];
  }

  getWorkflowExpectedParameters(expectedResult) {
    if (!expectedResult || !expectedResult.parameters) return [];
    return Array.isArray(expectedResult.parameters) ? expectedResult.parameters : [expectedResult.parameters];
  }

  /**
   * True when the workflow is just "navigate (and optionally zoom)", the only shape the
   * navigation-specific natural-language parser can score correctly.
   */
  isNavigateAndZoomWorkflow(expectedTools) {
    const navigationTools = ['navigate_to_position', 'zoom_in', 'zoom_out', 'set_zoom_level'];
    if (!Array.isArray(expectedTools) || expectedTools.length === 0 || expectedTools.length > 2) return false;

    return expectedTools.every(expectedTool =>
      (Array.isArray(expectedTool) ? expectedTool : [expectedTool]).every(tool =>
        navigationTools.some(navigationTool => this.matchToolName(tool, navigationTool))
      )
    );
  }

  /**
   * How far back tracker records stay relevant for this test.
   *
   * A fixed 120s window silently dropped the opening tool calls of the long workflows
   * (BLAST and export tests allow 180s), which scored them as missing steps. The window
   * must therefore cover the test's own timeout plus room for the final LLM turn.
   */
  getEvaluationWindow(testResult) {
    const testTimeout = Number(testResult?.timeout) || 0;
    const frameworkTimeout = Number(this.framework?.testTimeout) || 0;
    const longest = Math.max(testTimeout, frameworkTimeout);
    return Math.max(BenchmarkEvaluatorBase.TIMEOUTS.DEFAULT, longest + BenchmarkEvaluatorBase.TIMEOUTS.SHORT);
  }

  getWorkflowMatchOptions(expectedResult) {
    if (!expectedResult || typeof expectedResult !== 'object') return {};
    return {
      orderInsensitiveTools: Array.isArray(expectedResult.orderInsensitiveTools)
        ? expectedResult.orderInsensitiveTools
        : [],
    };
  }

  /**
   * A workflow step in `tool_sequence` may list multiple interchangeable tool names
   * (e.g. ['jump_to_gene', 'zoom_to_gene', 'navigate_to_position']) - any one of them
   * satisfies that step. This returns a human-readable label for such a step.
   */
  formatToolNameForDisplay(expectedTool) {
    return Array.isArray(expectedTool) ? expectedTool.join(' | ') : expectedTool;
  }

  /**
   * The first alternative of a (possibly multi-alternative) expected tool entry, used
   * where a single representative tool name is required (e.g. single-step fallback evaluation).
   */
  getPrimaryToolName(expectedTool) {
    return Array.isArray(expectedTool) ? expectedTool[0] : expectedTool;
  }

  /**
   * Combined natural-language success patterns for an expected tool entry, including
   * patterns for every alternative when the entry lists multiple interchangeable tools.
   */
  getToolSuccessPatterns(expectedTool) {
    const alternatives = Array.isArray(expectedTool) ? expectedTool : [expectedTool];
    return alternatives.flatMap(tool => {
      const normTool = this.normalizeToolName(tool);
      return this.toolSuccessPatterns[normTool] || [new RegExp(normTool.replace(/_/g, '.*'), 'i')];
    });
  }

  getToolNameFromCall(call) {
    if (!call || typeof call !== 'object') return '';
    return (
      call.tool_name ||
      call.toolName ||
      call.tool ||
      call.function_name ||
      call.function_call?.name ||
      call.tool_call?.name ||
      call.function?.name ||
      call.name ||
      ''
    );
  }

  getParametersFromCall(call) {
    if (!call || typeof call !== 'object') return undefined;
    let params =
      call.parameters ?? call.params ?? call.arguments ?? call.args ?? call.parameter ?? call.argument ?? call.arg;

    if (typeof params === 'string') {
      try {
        params = JSON.parse(params);
      } catch (e) {
        // Keep plain string parameters as-is.
      }
    }

    return params;
  }

  extractWorkflowCalls(result) {
    if (Array.isArray(result)) {
      return result.map(call => this.normalizeResultParameters(call));
    }

    if (!result || typeof result !== 'object') {
      return [];
    }

    // Candidate arrays in priority order. `executedFunctionCalls` is the authoritative
    // record of tools that actually ran (captured from ChatManager.getLastExecutionData()),
    // so it is preferred over anything derived from the assistant's final text. Note
    // `result.steps` holds plain text lines (from extractWorkflowSteps) with no tool
    // names — it must never shadow a real tool-call array, so each candidate is only
    // accepted when at least one entry resolves to a tool name.
    const nestedCallArrays = [
      result.executedFunctionCalls,
      result.functionCalls,
      result.results,
      result.toolCalls,
      result.tool_calls,
      result.calls,
      result.executions,
      result.steps,
    ];

    for (const candidate of nestedCallArrays) {
      if (!Array.isArray(candidate) || candidate.length === 0) continue;
      const normalized = candidate.map(call => this.normalizeResultParameters(call));
      if (normalized.some(call => this.getToolNameFromCall(call))) {
        return normalized;
      }
    }

    return this.getToolNameFromCall(result) ? [this.normalizeResultParameters(result)] : [];
  }

  isSuccessfulWorkflowCall(call) {
    return call && call.success !== false && !call.error && call.status !== 'failed';
  }

  /**
   * Count how many times a tool actually ran successfully during this test, using the
   * executed-call record first and the execution tracker as a fallback.
   */
  countSuccessfulToolCalls(actualResult, toolName) {
    const calls = this.extractWorkflowCalls(this.normalizeResultParameters(actualResult));
    const executedCount = calls.filter(
      call => this.matchToolName(this.getToolNameFromCall(call), toolName) && this.isSuccessfulWorkflowCall(call)
    ).length;

    if (executedCount > 0) return executedCount;

    const trackedCount = this.getTrackedExecutions().filter(
      exec => this.matchToolName(exec.toolName, toolName) && exec.status === 'completed'
    ).length;

    return trackedCount;
  }

  isPlaceholderExpectedValue(value) {
    return typeof value === 'string' && value.startsWith('<') && value.endsWith('>');
  }

  isToolResultReferenceValue(value) {
    if (typeof value !== 'string') return false;
    const referencePattern = /^\{\{?\s*[A-Za-z][\w.-]*(?:\[[^\]]+\])?(?:\.[A-Za-z_$][\w$-]*(?:\[[^\]]+\])?)+\s*\}?\}$/;
    return referencePattern.test(value.trim());
  }

  normalizeToolResultReference(value) {
    if (!this.isToolResultReferenceValue(value)) return null;
    return value
      .trim()
      .replace(/^\{\{?/, '')
      .replace(/\}?\}$/, '')
      .replace(/\s+/g, '')
      .toLowerCase();
  }

  hasConcreteExpectedValue(value) {
    if (this.isSchemaDefaultExpectation(value)) return this.hasConcreteExpectedValue(this.unwrapExpectedValue(value));
    if (this.isPlaceholderExpectedValue(value)) return false;
    if (this.isToolResultReferenceValue(value)) return false;
    if (Array.isArray(value)) return value.some(item => this.hasConcreteExpectedValue(item));
    if (value && typeof value === 'object') {
      return Object.values(value).some(item => this.hasConcreteExpectedValue(item));
    }
    return value !== undefined;
  }

  getConcreteExpectedParameters(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) return {};

    return Object.entries(params).reduce((concrete, [key, value]) => {
      if (this.hasConcreteExpectedValue(value)) {
        concrete[key] = value;
      }
      return concrete;
    }, {});
  }

  getParameterAliasCandidates(key) {
    const aliases = {
      filePath: ['filename', 'path', 'outputPath'],
      filename: ['filePath', 'path', 'outputPath'],
      inputFile: ['filePath', 'filename', 'path'],
      database: ['dbName', 'databaseName'],
      dbName: ['database', 'databaseName'],
      viewIndex: ['index', 'view'],
      sequence: ['primerSequence', 'dna'],
      primerSequence: ['sequence'],
      dna: ['sequence'],
      includeCoordinates: ['include_coordinate', 'includeCoords'],
    };

    return [key, ...(aliases[key] || [])];
  }

  normalizeTrackNameValue(value) {
    if (value === undefined || value === null) return '';
    const text = String(value)
      .toLowerCase()
      .replace(/[\s_-]+/g, '');
    const aliases = {
      gc: 'gc',
      gccontent: 'gc',
      variants: 'variants',
      variant: 'variants',
      genes: 'genes',
      gene: 'genes',
      primers: 'primers',
      primer: 'primers',
      sequence: 'sequence',
      reads: 'reads',
      read: 'reads',
      proteins: 'proteins',
      protein: 'proteins',
      actions: 'actions',
      action: 'actions',
      wigtracks: 'wigTracks',
      wig: 'wigTracks',
      blast: 'blast',
    };
    return aliases[text] || text;
  }

  trackValuesMatch(actualValue, expectedValue) {
    if (this.isPlaceholderExpectedValue(expectedValue)) {
      return actualValue !== undefined && actualValue !== null;
    }
    return this.normalizeTrackNameValue(actualValue) === this.normalizeTrackNameValue(expectedValue);
  }

  actionValueToVisible(value) {
    if (typeof value === 'boolean') return value;
    if (typeof value !== 'string') return null;

    const normalized = value.toLowerCase().trim();
    if (['show', 'on', 'enable', 'display', 'visible', 'true'].includes(normalized)) return true;
    if (['hide', 'off', 'disable', 'hidden', 'false'].includes(normalized)) return false;
    return null;
  }

  visibilityValuesMatch(actualValue, expectedValue, actualParams = {}) {
    const expectedVisible = this.actionValueToVisible(expectedValue);
    const actualVisible = this.actionValueToVisible(actualValue);
    if (actualVisible !== null && expectedVisible !== null) {
      return actualVisible === expectedVisible;
    }

    if (Object.prototype.hasOwnProperty.call(actualParams, 'action')) {
      const actionVisible = this.actionValueToVisible(actualParams.action);
      if (actionVisible !== null && expectedVisible !== null) {
        return actionVisible === expectedVisible;
      }
    }

    return this.workflowValuesMatch(actualValue, expectedValue);
  }

  getActualParameterValue(actualParams, expectedKey) {
    if (!actualParams || typeof actualParams !== 'object') {
      return { found: false, value: undefined };
    }

    for (const candidateKey of this.getParameterAliasCandidates(expectedKey)) {
      if (Object.prototype.hasOwnProperty.call(actualParams, candidateKey)) {
        return { found: true, value: actualParams[candidateKey] };
      }
    }

    return { found: false, value: undefined };
  }

  workflowValuesMatch(actualValue, expectedValue) {
    if (this.isSchemaDefaultExpectation(expectedValue)) {
      // Absent is fine (the tool applies the same default); when supplied it must match.
      if (actualValue === undefined || actualValue === null) return true;
      return this.workflowValuesMatch(actualValue, this.unwrapExpectedValue(expectedValue));
    }

    if (this.isPlaceholderExpectedValue(expectedValue)) {
      if (expectedValue === '<created_protein_database>') {
        if (actualValue === undefined || actualValue === null) return false;
        return /\b(protein|prot)\b|[_-](protein|prot)([_-]|$)/i.test(String(actualValue));
      }
      if (expectedValue === '<created_annotation_id>') {
        // The id addUserDefinedFeature mints and create_annotation returns as featureId. Kept
        // shape-specific so the expectation still rejects an unrelated identifier.
        if (actualValue === undefined || actualValue === null) return false;
        return /^user_\d+_[a-z0-9]+$/i.test(String(actualValue));
      }
      return actualValue !== undefined && actualValue !== null;
    }

    if (this.isToolResultReferenceValue(expectedValue)) {
      if (actualValue === undefined || actualValue === null) return false;
      if (this.isToolResultReferenceValue(actualValue)) {
        return this.normalizeToolResultReference(actualValue) === this.normalizeToolResultReference(expectedValue);
      }
      return true;
    }

    if (Array.isArray(expectedValue)) {
      if (!Array.isArray(actualValue)) return false;
      const remainingActual = [...actualValue];
      return expectedValue.every(expectedItem => {
        const matchIndex = remainingActual.findIndex(actualItem => this.workflowValuesMatch(actualItem, expectedItem));
        if (matchIndex === -1) return false;
        remainingActual.splice(matchIndex, 1);
        return true;
      });
    }

    if (expectedValue && typeof expectedValue === 'object') {
      return this.workflowParametersMatch(actualValue, expectedValue);
    }

    if (typeof expectedValue === 'number') {
      const numericActual = Number(actualValue);
      return Number.isFinite(numericActual) && numericActual === expectedValue;
    }

    if (typeof expectedValue === 'boolean') {
      if (typeof actualValue === 'boolean') return actualValue === expectedValue;
      if (typeof actualValue === 'string') return actualValue.toLowerCase() === String(expectedValue);
      return false;
    }

    if (typeof expectedValue === 'string') {
      if (actualValue === undefined || actualValue === null) return false;
      const actualText = String(actualValue).replace(/\\/g, '/');
      const expectedText = expectedValue.replace(/\\/g, '/');
      const actualLower = actualText.toLowerCase();
      const expectedLower = expectedText.toLowerCase();

      if (actualLower === expectedLower) return true;
      if (actualLower.endsWith(`/${expectedLower}`) || expectedLower.endsWith(`/${actualLower}`)) return true;

      const actualBase = actualLower.split('/').pop();
      const expectedBase = expectedLower.split('/').pop();
      if (actualBase && expectedBase && actualBase === expectedBase) return true;

      // Fuzzy matching is meant for long values (paths, sequences) where formatting differs.
      // On short enum-like values it is actively wrong: 'blastp' is 83% similar to 'blastn'
      // yet is a different search, so short values must match exactly.
      const FUZZY_MATCH_MIN_LENGTH = 12;
      if (actualText.length < FUZZY_MATCH_MIN_LENGTH || expectedText.length < FUZZY_MATCH_MIN_LENGTH) {
        return false;
      }

      return this.calculateStringSimilarity(actualText, expectedText) >= 0.8;
    }

    return actualValue === expectedValue;
  }

  /**
   * Decide whether a call used one specific interchangeable parameter shape.
   *
   * An alternative only counts when the call actually carries its keys. The ordinary rule -
   * that an absent parameter satisfies a placeholder expectation - would otherwise make an
   * alternative such as { id: '<highlight_id>' } match every call, and with it the whole
   * anyOf expectation.
   */
  workflowAlternativeMatches(actualParams, alternative) {
    if (!alternative || typeof alternative !== 'object' || Array.isArray(alternative)) return false;

    const normalizedActual = this.normalizeParameterKeys(actualParams || {});
    const requiredKeys = Object.keys(alternative).filter(key => !this.isAnyOfExpectationKey(key));
    if (requiredKeys.length === 0) return false;

    const suppliedByCaller = requiredKeys.every(
      key =>
        this.isSchemaDefaultExpectation(alternative[key]) || this.getActualParameterValue(normalizedActual, key).found
    );
    return suppliedByCaller && this.workflowParametersMatch(normalizedActual, alternative);
  }

  workflowParametersMatch(actualParams, expectedParams) {
    if (!expectedParams || Object.keys(expectedParams).length === 0) return true;
    if (!actualParams || typeof actualParams !== 'object') return false;

    const normalizedActual = this.normalizeParameterKeys(actualParams);
    const normalizedExpected = this.normalizeParameterKeys(expectedParams);

    return Object.entries(normalizedExpected).every(([expectedKey, expectedValue]) => {
      // Interchangeable parameter shapes: satisfied by whichever alternative the model used.
      if (this.isAnyOfExpectationKey(expectedKey)) {
        if (!Array.isArray(expectedValue) || expectedValue.length === 0) return true;
        return expectedValue.some(alternative => this.workflowAlternativeMatches(normalizedActual, alternative));
      }

      if (expectedKey === 'organism') {
        const actualCandidate = this.getActualParameterValue(normalizedActual, expectedKey);
        if (!actualCandidate.found) {
          return !this.hasConcreteExpectedValue(expectedValue) || this.isSchemaDefaultExpectation(expectedValue);
        }
        const expectedOrganism = this.unwrapExpectedValue(expectedValue);
        if (this.isPlaceholderExpectedValue(expectedOrganism)) {
          return actualCandidate.value !== undefined && actualCandidate.value !== null;
        }
        return this.normalizeOrganismValue(actualCandidate.value) === this.normalizeOrganismValue(expectedOrganism);
      }

      if (expectedKey === 'trackName') {
        const actualCandidate = this.getActualParameterValue(normalizedActual, expectedKey);
        if (!actualCandidate.found) {
          return !this.hasConcreteExpectedValue(expectedValue) || this.isSchemaDefaultExpectation(expectedValue);
        }
        return this.trackValuesMatch(actualCandidate.value, this.unwrapExpectedValue(expectedValue));
      }

      if (expectedKey === 'visible' && Object.prototype.hasOwnProperty.call(normalizedActual, 'action')) {
        return this.visibilityValuesMatch(normalizedActual.visible, expectedValue, normalizedActual);
      }

      if (expectedKey === 'action' && Object.prototype.hasOwnProperty.call(normalizedActual, 'visible')) {
        return this.visibilityValuesMatch(normalizedActual.action, expectedValue, normalizedActual);
      }

      const actualCandidate = this.getActualParameterValue(normalizedActual, expectedKey);
      if (!actualCandidate.found) {
        return !this.hasConcreteExpectedValue(expectedValue) || this.isSchemaDefaultExpectation(expectedValue);
      }
      if (expectedKey === 'visible' || expectedKey === 'action') {
        return this.visibilityValuesMatch(
          actualCandidate.value,
          this.unwrapExpectedValue(expectedValue),
          normalizedActual
        );
      }
      return this.workflowValuesMatch(actualCandidate.value, expectedValue);
    });
  }

  isOrderInsensitiveWorkflowTool(expectedTool, orderInsensitiveTools = []) {
    if (!orderInsensitiveTools || orderInsensitiveTools.length === 0) return false;
    return orderInsensitiveTools.some(tool => this.matchToolName(tool, expectedTool));
  }

  matchWorkflowCallsToExpected(actualCalls, expectedTools, expectedParams = [], options = {}) {
    const normalizedCalls = actualCalls.map(call => this.normalizeResultParameters(call));
    let normalizedExpectedParams = [];
    if (Array.isArray(expectedParams)) {
      normalizedExpectedParams = expectedParams;
    } else if (expectedParams) {
      normalizedExpectedParams = [expectedParams];
    }
    const expectedCount = expectedTools.length;
    const actualTools = normalizedCalls.map(call => this.getToolNameFromCall(call)).filter(Boolean);

    const availableForUnordered = normalizedCalls.map((call, index) => ({ call, index, used: false }));
    const unorderedMatchedTools = [];

    expectedTools.forEach(expectedTool => {
      const match = availableForUnordered.find(item => {
        if (item.used || !this.isSuccessfulWorkflowCall(item.call)) return false;
        return this.matchToolName(this.getToolNameFromCall(item.call), expectedTool);
      });

      if (match) {
        match.used = true;
        unorderedMatchedTools.push(expectedTool);
      }
    });

    const orderedMatchedTools = [];
    const matchDetails = [];
    const missingTools = [];
    const parameterMismatches = [];
    const criticalParameterMismatches = [];
    let parameterMatches = 0;
    let criticalParameterSteps = 0;
    let criticalParameterMatches = 0;
    let searchStart = 0;
    const usedOrderedIndexes = new Set();
    const orderInsensitiveTools = options.orderInsensitiveTools || [];

    // Among several calls of the same tool (e.g. two toggle_track calls), pick the one whose
    // parameters match this step instead of blindly taking the first: otherwise a workflow
    // that toggles the tracks in the opposite order is scored as two parameter mismatches.
    const findCandidateIndex = (expectedTool, expectedParam, fromIndex) => {
      let fallbackIndex = -1;
      for (let callIndex = fromIndex; callIndex < normalizedCalls.length; callIndex++) {
        const call = normalizedCalls[callIndex];
        if (usedOrderedIndexes.has(callIndex)) continue;
        if (!this.isSuccessfulWorkflowCall(call)) continue;
        if (!this.matchToolName(this.getToolNameFromCall(call), expectedTool)) continue;
        if (this.workflowParametersMatch(this.getParametersFromCall(call), expectedParam)) {
          return callIndex;
        }
        if (fallbackIndex === -1) fallbackIndex = callIndex;
      }
      return fallbackIndex;
    };

    expectedTools.forEach((expectedTool, expectedIndex) => {
      const expectedParam = normalizedExpectedParams[expectedIndex] || {};
      let matchedIndex = findCandidateIndex(expectedTool, expectedParam, searchStart);

      let matchedOutOfOrder = false;
      if (matchedIndex === -1 && this.isOrderInsensitiveWorkflowTool(expectedTool, orderInsensitiveTools)) {
        matchedIndex = findCandidateIndex(expectedTool, expectedParam, 0);
        matchedOutOfOrder = matchedIndex !== -1;
      }

      if (matchedIndex === -1) {
        missingTools.push(this.formatToolNameForDisplay(expectedTool));
        return;
      }

      const call = normalizedCalls[matchedIndex];
      const actualParams = this.getParametersFromCall(call);
      const concreteExpectedParams = this.getConcreteExpectedParameters(expectedParam);
      const hasCriticalParameters = Object.keys(concreteExpectedParams).length > 0;
      const paramsVerified = this.workflowParametersMatch(actualParams, expectedParam);
      const criticalParamsVerified =
        !hasCriticalParameters || this.workflowParametersMatch(actualParams, concreteExpectedParams);

      if (paramsVerified) {
        parameterMatches++;
      } else {
        parameterMismatches.push(this.formatToolNameForDisplay(expectedTool));
      }

      if (hasCriticalParameters) {
        criticalParameterSteps++;
        if (criticalParamsVerified) {
          criticalParameterMatches++;
        } else {
          criticalParameterMismatches.push(this.formatToolNameForDisplay(expectedTool));
        }
      }

      orderedMatchedTools.push(expectedTool);
      matchDetails.push({
        tool: this.formatToolNameForDisplay(expectedTool),
        actualTool: this.getToolNameFromCall(call),
        actualIndex: matchedIndex,
        expectedIndex,
        paramsVerified,
        criticalParamsVerified,
        orderInsensitive: matchedOutOfOrder,
      });
      usedOrderedIndexes.add(matchedIndex);
      if (!matchedOutOfOrder) {
        searchStart = matchedIndex + 1;
      }
    });

    return {
      expectedCount,
      actualTools,
      orderedMatchedTools,
      unorderedMatchedTools,
      orderedMatches: orderedMatchedTools.length,
      unorderedMatches: unorderedMatchedTools.length,
      parameterMatches,
      criticalParameterSteps,
      criticalParameterMatches,
      missingTools,
      parameterMismatches,
      criticalParameterMismatches,
      matchDetails,
      hasOutOfOrder: unorderedMatchedTools.length > orderedMatchedTools.length,
    };
  }

  calculateWorkflowMatchScore(matchResult, maxScore) {
    const expectedCount = Math.max(matchResult.expectedCount, 1);
    const scoreRatio =
      0.4 * (matchResult.unorderedMatches / expectedCount) +
      0.4 * (matchResult.orderedMatches / expectedCount) +
      0.2 * (matchResult.parameterMatches / expectedCount);

    return Math.min(maxScore, Math.round(maxScore * scoreRatio));
  }

  isWorkflowMatchSuccessful(matchResult, score, maxScore) {
    const passScore = Math.ceil(maxScore * BenchmarkEvaluatorBase.THRESHOLDS.SUCCESS_SIMPLE);
    return (
      matchResult.expectedCount > 0 &&
      matchResult.orderedMatches === matchResult.expectedCount &&
      matchResult.criticalParameterMatches === matchResult.criticalParameterSteps &&
      score >= passScore
    );
  }

  buildWorkflowEvaluationFromMatch(matchResult, testResult) {
    const evaluation = {
      success: false,
      score: this.calculateWorkflowMatchScore(matchResult, testResult.maxScore || 10),
      maxScore: testResult.maxScore || 10,
      errors: [],
      warnings: [],
      details: {
        expectedTools: matchResult.expectedCount,
        orderedMatches: matchResult.orderedMatches,
        unorderedMatches: matchResult.unorderedMatches,
        parameterMatches: matchResult.parameterMatches,
        criticalParameterMatches: matchResult.criticalParameterMatches,
        criticalParameterSteps: matchResult.criticalParameterSteps,
        actualTools: matchResult.actualTools,
      },
    };

    if (matchResult.hasOutOfOrder) {
      evaluation.errors.push('Workflow tools were detected but not in the expected order');
    }

    if (matchResult.missingTools.length > 0) {
      evaluation.errors.push(`Missing ordered workflow tools: ${matchResult.missingTools.join(', ')}`);
    }

    if (matchResult.criticalParameterMismatches.length > 0) {
      evaluation.errors.push(
        `Critical parameters did not match for: ${matchResult.criticalParameterMismatches.join(', ')}`
      );
    } else if (matchResult.parameterMismatches.length > 0) {
      evaluation.warnings.push(`Non-critical parameter mismatch for: ${matchResult.parameterMismatches.join(', ')}`);
    }

    evaluation.success = this.isWorkflowMatchSuccessful(matchResult, evaluation.score, evaluation.maxScore);
    return evaluation;
  }

  getRecentOrderedWorkflowMatches(
    expectedTools,
    timeoutMs = BenchmarkEvaluatorBase.TIMEOUTS.DEFAULT,
    expectedParams = [],
    options = {}
  ) {
    const now = Date.now();
    const recentExecutions = this.getTrackedExecutions()
      .filter(exec => exec.status === 'completed' && now - exec.startTime < timeoutMs)
      .sort((a, b) => a.startTime - b.startTime)
      .map(exec => ({
        tool_name: exec.toolName,
        parameters: this.normalizeParameterKeys(exec.parameters || {}),
        status: exec.status,
        success: true,
        execution: exec,
      }));

    return this.matchWorkflowCallsToExpected(recentExecutions, expectedTools, expectedParams, options);
  }

  /**
   * Evaluator methods - delegates to BenchmarkEvaluatorBase for unified logic.
   * Fix Problem 4: Single source of truth for evaluation.
   */
  async evaluateBasicFunctionCall(actualResult, expectedResult, testResult) {
    const normalizedActual = this.normalizeResultParameters(actualResult);
    const normalizedExpected = this.normalizeExpectedParameters(expectedResult);
    const criticalParameterCheck = this.checkCriticalParametersOfExecutedCall(normalizedActual, normalizedExpected);

    // Delegate to the base class with AutomaticComplex-specific options:
    // - useParseDebugInfo: true (ComplexSuite PRIORITY 1 feature)
    // - useStringFallbacks: true (PRIORITY 3-5: JSON parse, alt props, string contains)
    // - maxParamDeduction: 2 (complex allows more deduction)
    // - successThreshold: 0.4 (40% for complex tests)
    // - defaultMaxScore: 10
    const evaluation = await super.evaluateBasicFunctionCall(normalizedActual, normalizedExpected, testResult, {
      defaultMaxScore: 10,
      successThreshold: BenchmarkEvaluatorBase.THRESHOLDS.SUCCESS_COMPLEX,
      useParseDebugInfo: true,
      maxParamDeduction: 2,
    });

    // The base evaluator reads parameters off the top level of the result, but the runner
    // hands evaluators a parsed response whose tool calls live in executedFunctionCalls —
    // so parameters went unchecked and a call with the wrong enzyme, ladder or gene still
    // scored full marks. When the executed call is available, its concrete parameters must
    // match, matching the rule the workflow evaluator already applies.
    if (evaluation.success && criticalParameterCheck.checked && !criticalParameterCheck.matched) {
      const passScore = Math.ceil(evaluation.maxScore * BenchmarkEvaluatorBase.THRESHOLDS.SUCCESS_COMPLEX);
      evaluation.success = false;
      evaluation.score = Math.max(0, Math.min(evaluation.score, passScore - 1));
      evaluation.errors.push(
        `Critical parameters did not match for ${normalizedExpected.tool_name}: expected ${JSON.stringify(
          criticalParameterCheck.expected
        )}, got ${JSON.stringify(criticalParameterCheck.actual)}`
      );
    }

    return evaluation;
  }

  /**
   * Resolve the executed call for the expected tool and verify its concrete parameters.
   * Returns `checked: false` when no executed call is available, so results that only carry
   * natural-language evidence keep their previous scoring.
   */
  checkCriticalParametersOfExecutedCall(normalizedActual, normalizedExpected) {
    const expectedToolName = normalizedExpected?.tool_name;
    const expectedParams = Array.isArray(normalizedExpected?.parameters)
      ? normalizedExpected.parameters[0]
      : normalizedExpected?.parameters;
    const concreteExpected = this.getConcreteExpectedParameters(expectedParams || {});

    if (!expectedToolName || Object.keys(concreteExpected).length === 0) {
      return { checked: false };
    }

    const call = this.extractWorkflowCalls(normalizedActual).find(
      candidate =>
        this.matchToolName(this.getToolNameFromCall(candidate), expectedToolName) &&
        this.isSuccessfulWorkflowCall(candidate) &&
        this.getParametersFromCall(candidate) !== undefined
    );

    if (!call) {
      return { checked: false };
    }

    const actualParams = this.getParametersFromCall(call);
    return {
      checked: true,
      matched: this.workflowParametersMatch(actualParams, concreteExpected),
      expected: concreteExpected,
      actual: actualParams,
    };
  }

  async evaluateNavigationCall(actualResult, expectedResult, testResult) {
    const evaluation = await this.evaluateBasicFunctionCall(actualResult, expectedResult, testResult);

    // Add navigation-specific checks for complex tests
    if (actualResult && actualResult.parameters) {
      const params = actualResult.parameters;

      // Check for reasonable coordinate ranges
      if (params.start && params.end && params.start > params.end) {
        evaluation.warnings.push('Start position should be less than end position');
      }

      // Check for very large ranges that might indicate errors
      if (params.start && params.end && params.end - params.start > 10000000) {
        evaluation.warnings.push('Range is very large (>10Mb), verify this is intentional');
      }

      // Complex test: Check for appropriate range size for analysis
      if (params.start && params.end) {
        const rangeSize = params.end - params.start;
        if (rangeSize > 50000 && rangeSize < 500000) {
          evaluation.score = Math.min(evaluation.maxScore, evaluation.score + (testResult.bonusScore || 2)); // Add bonus points
        }
      }
    }

    return evaluation;
  }

  /**
   * Parse natural language response for navigation workflow
   */
  parseNaturalLanguageNavigationResponse(actualResult, expectedResult, testResult) {
    const evaluation = {
      success: false,
      score: 0,
      maxScore: testResult.maxScore || 10,
      errors: [],
      warnings: [],
    };

    let responseText = '';

    // Extract text from various response formats
    if (typeof actualResult === 'string') {
      responseText = actualResult;
    } else if (actualResult && actualResult.response) {
      responseText = actualResult.response;
    } else if (actualResult && actualResult.message) {
      responseText = actualResult.message;
    } else {
      responseText = JSON.stringify(actualResult);
    }

    console.log('📄 [NavigationWorkflow] Parsing response text:', responseText.substring(0, 500));

    const evaluationWindow = this.getEvaluationWindow(testResult);
    const navTrackerCheck = this.checkToolExecutionTracker('navigate_to_position', evaluationWindow);
    if (navTrackerCheck.found && navTrackerCheck.status === 'completed') {
      evaluation.score = Math.ceil(evaluation.maxScore * BenchmarkEvaluatorBase.THRESHOLDS.SUCCESS_EXPORT_PASS);

      const zoomTrackerCheck = this.checkToolExecutionTracker('zoom_in', evaluationWindow);
      const zoomAltCheck = this.checkToolExecutionTracker('set_zoom_level', evaluationWindow);
      if (
        (zoomTrackerCheck.found && zoomTrackerCheck.status === 'completed') ||
        (zoomAltCheck.found && zoomAltCheck.status === 'completed')
      ) {
        evaluation.score = evaluation.maxScore;
      } else {
        const zoomPatterns = ['zoom.*10x', 'zoom.*in', 'magnify', 'zoom.*factor'];
        const zoomDetected = zoomPatterns.some(pattern => new RegExp(pattern, 'i').test(responseText));
        if (zoomDetected) {
          evaluation.score = evaluation.maxScore;
        }
      }
      evaluation.success =
        evaluation.score >= Math.ceil(evaluation.maxScore * BenchmarkEvaluatorBase.THRESHOLDS.SUCCESS_COMPLEX);
      evaluation.warnings.push('Evaluated via Tool Execution Tracker');
      console.log(` [NavigationWorkflow] TRACKER: Evaluated successfully. Score: ${evaluation.score}`);
      return evaluation;
    }

    // Check for navigation success indicators
    const navigationSuccessPatterns = [
      'navigate.*position.*completed',
      'navigation.*successful',
      'navigated to.*position',
      'task completed.*navigate',
      'navigate_to_position.*success',
      'results have been processed',
      'navigation.*complete',
    ];

    const navigationDetected = navigationSuccessPatterns.some(pattern => {
      const regex = new RegExp(pattern, 'i');
      return regex.test(responseText);
    });

    if (navigationDetected) {
      evaluation.score = Math.ceil(evaluation.maxScore * BenchmarkEvaluatorBase.THRESHOLDS.SUCCESS_EXPORT_PASS);
      console.log(`✅ [NavigationWorkflow] Navigation detected as successful (+${evaluation.score} points)`);

      // Check if coordinates were mentioned
      const coordinatePatterns = [
        '123\\d{4}', // 1230000 pattern
        '130\\d{4}', // 1300000 pattern
        '1230000',
        '1300000',
      ];

      const coordinatesDetected = coordinatePatterns.some(pattern => {
        const regex = new RegExp(pattern, 'i');
        return regex.test(responseText);
      });

      if (coordinatesDetected) {
        // Award bonus points for correct coordinates
        evaluation.score = Math.min(evaluation.maxScore, evaluation.score + 2);
        console.log(`✅ [NavigationWorkflow] Correct coordinates detected (+2 bonus points)`);
      }

      // Check for zoom functionality mention
      const zoomPatterns = ['zoom.*10x', 'zoom.*in', 'magnify', 'zoom.*factor'];

      const zoomDetected = zoomPatterns.some(pattern => {
        const regex = new RegExp(pattern, 'i');
        return regex.test(responseText);
      });

      if (zoomDetected) {
        // Award remaining points for zoom functionality
        evaluation.score = evaluation.maxScore;
        console.log(`✅ [NavigationWorkflow] Zoom functionality detected - full points awarded`);
      }
    } else {
      evaluation.errors.push('Navigation success not detected in response');
      console.log(`❌ [NavigationWorkflow] Navigation success not detected`);
    }

    // Calculate success based on score
    evaluation.success =
      evaluation.score >= Math.ceil(evaluation.maxScore * BenchmarkEvaluatorBase.THRESHOLDS.SUCCESS_COMPLEX);

    console.log(`🎯 [NavigationWorkflow] Natural language parsing results:`);
    console.log(`   Score: ${evaluation.score}/${evaluation.maxScore}`);
    console.log(`   Success: ${evaluation.success}`);

    return evaluation;
  }

  async evaluateWorkflowCall(actualResult, expectedResult, testResult) {
    const normalizedActual = this.normalizeResultParameters(actualResult);
    const normalizedExpected = this.normalizeExpectedParameters(expectedResult);
    const expectedTools = this.getWorkflowExpectedTools(normalizedExpected);
    const expectedParams = this.getWorkflowExpectedParameters(normalizedExpected);
    const matchOptions = this.getWorkflowMatchOptions(normalizedExpected);
    const workflowCalls = this.extractWorkflowCalls(normalizedActual);

    const evaluation = {
      success: false,
      score: 0,
      maxScore: testResult.maxScore || 10, // Use test's actual maxScore, default to 10 for complex
      errors: [],
      warnings: [],
    };

    if (!normalizedActual) {
      evaluation.errors.push('No result obtained from workflow execution');
      return evaluation;
    }

    if (workflowCalls.length > 1) {
      const matchResult = this.matchWorkflowCallsToExpected(workflowCalls, expectedTools, expectedParams, matchOptions);
      return this.buildWorkflowEvaluationFromMatch(matchResult, testResult);
    }

    // Handle both structured tool results AND natural language responses
    const isNaturalLanguageResponse =
      typeof normalizedActual === 'string' ||
      (normalizedActual &&
        typeof normalizedActual === 'object' &&
        !normalizedActual.tool_name &&
        !Array.isArray(normalizedActual));

    if (isNaturalLanguageResponse) {
      // The navigation parser only looks for a navigate (+ zoom) call, so it may only be used
      // for workflows that consist of exactly that. Longer navigation workflows — highlight,
      // save, restore, bookmark — go through the general parser, which checks every step.
      if (this.isNavigateAndZoomWorkflow(expectedTools)) {
        console.log('📝 [WorkflowCall] Detected natural language response, parsing for navigation success');
        return this.parseNaturalLanguageNavigationResponse(normalizedActual, normalizedExpected, testResult);
      }
      console.log('📝 [WorkflowCall] Detected natural language response, parsing for workflow success');
      return this.parseNaturalLanguageWorkflowResponse(normalizedActual, normalizedExpected, testResult);
    }

    // Single step workflow fallback
    const singleStepEval = await this.evaluateBasicFunctionCall(
      workflowCalls[0] || normalizedActual,
      {
        tool_name: this.getPrimaryToolName(expectedTools[0]) || normalizedExpected.tool_name,
        parameters: expectedParams[0] || normalizedExpected.parameters,
      },
      testResult
    );
    evaluation.score = singleStepEval.score;
    evaluation.errors = singleStepEval.errors;
    evaluation.warnings = singleStepEval.warnings;
    evaluation.success =
      evaluation.score >= Math.ceil(evaluation.maxScore * BenchmarkEvaluatorBase.THRESHOLDS.SUCCESS_SIMPLE);
    return evaluation;
  }

  /**
   * Parse natural language response for general workflows
   */
  parseNaturalLanguageWorkflowResponse(actualResult, expectedResult, testResult) {
    const evaluation = {
      success: false,
      score: 0,
      maxScore: testResult.maxScore || 10,
      errors: [],
      warnings: [],
    };

    let responseText = '';

    if (typeof actualResult === 'string') {
      responseText = actualResult;
    } else if (actualResult && actualResult.response) {
      responseText = actualResult.response;
    } else if (actualResult && actualResult.message) {
      responseText = actualResult.message;
    } else {
      responseText = JSON.stringify(actualResult);
    }

    console.log(` [WorkflowCall] Parsing response text:`, responseText.substring(0, 500));

    const expectedTools = this.getWorkflowExpectedTools(expectedResult);
    const expectedParams = this.getWorkflowExpectedParameters(expectedResult);
    const matchOptions = this.getWorkflowMatchOptions(expectedResult);

    if (expectedTools.length === 0) {
      evaluation.errors.push('No expected tools defined for evaluation');
      return evaluation;
    }

    const trackerMatchResult = this.getRecentOrderedWorkflowMatches(
      expectedTools,
      this.getEvaluationWindow(testResult),
      expectedParams,
      matchOptions
    );

    if (trackerMatchResult.unorderedMatches > 0) {
      const trackerEvaluation = this.buildWorkflowEvaluationFromMatch(trackerMatchResult, testResult);
      const paramsNote = trackerMatchResult.matchDetails.some(d => d.paramsVerified) ? ' (params verified)' : '';
      trackerEvaluation.warnings.push(
        `Evaluated via Tool Execution Tracker (${trackerMatchResult.orderedMatches}/${expectedTools.length} tools in order${paramsNote})`
      );
      console.log(
        ` [WorkflowCall] TRACKER: Ordered matches: ${trackerMatchResult.orderedMatches}/${expectedTools.length}. Score: ${trackerEvaluation.score}`
      );
      return trackerEvaluation;
    }

    const generalSuccessPatterns = [
      /completed successfully/i,
      /successfully completed/i,
      /workflow.*complete/i,
      /tasks?.*done/i,
      /successfully/i,
    ];
    const hasGeneralSuccess = generalSuccessPatterns.some(pattern => pattern.test(responseText));

    let toolMatches = 0;
    expectedTools.forEach(tool => {
      const patterns = this.getToolSuccessPatterns(tool);
      const detected = patterns.some(pattern => pattern.test(responseText));
      const toolLabel = this.formatToolNameForDisplay(tool);
      if (detected) {
        toolMatches++;
        console.log(` [WorkflowCall] Detected tool execution: ${toolLabel}`);
      } else {
        console.log(` [WorkflowCall] Tool execution not detected: ${toolLabel}`);
      }
    });

    const baselineScore = hasGeneralSuccess
      ? Math.ceil(evaluation.maxScore * BenchmarkEvaluatorBase.THRESHOLDS.GENERAL_SUCCESS_BONUS)
      : 0;
    let toolScore = 0;
    if (expectedTools.length > 0) {
      const remainingPoints = evaluation.maxScore - baselineScore;
      toolScore = Math.floor(remainingPoints * (toolMatches / expectedTools.length));
    }

    evaluation.score = baselineScore + toolScore;
    const requiredToolMatches = Math.ceil(expectedTools.length * BenchmarkEvaluatorBase.THRESHOLDS.SUCCESS_EXPORT_PASS);
    evaluation.success =
      toolMatches >= requiredToolMatches &&
      evaluation.score >= Math.ceil(evaluation.maxScore * BenchmarkEvaluatorBase.THRESHOLDS.SUCCESS_SIMPLE);
    if (evaluation.success) {
      evaluation.warnings.push('Natural-language fallback cannot verify strict tool order');
    }

    console.log(`/ [WorkflowCall] Natural language parsing results:`);
    console.log(`   Score: ${evaluation.score}/${evaluation.maxScore}`);
    console.log(`   Tool matches: ${toolMatches}/${expectedTools.length}`);
    console.log(`   Success: ${evaluation.success}`);

    if (!evaluation.success) {
      evaluation.errors.push(
        `Workflow execution not verified in response (${toolMatches}/${expectedTools.length} tool matches)`
      );
    }

    return evaluation;
  }

  async evaluateFileLoadingWorkflow(actualResult, expectedResult, testResult) {
    const evaluation = {
      success: false,
      score: 0,
      maxScore: testResult.maxScore || 15,
      errors: [],
      warnings: [],
      details: {
        filesLoaded: [],
        toolsExecuted: [],
        successfulFiles: 0,
        totalFiles: 5, // Total expected files: ECOLI.gbk, bam, vcf, 2 wig files
      },
    };

    console.log('🔍 [FileLoadingWorkflow] Starting simplified evaluation with result:', actualResult);

    if (!actualResult) {
      evaluation.errors.push('No result obtained from file loading workflow');
      return evaluation;
    }

    // Handle both structured tool results AND natural language responses
    const isNaturalLanguageResponse =
      typeof actualResult === 'string' ||
      (actualResult && typeof actualResult === 'object' && !actualResult.tool_name && !Array.isArray(actualResult));

    if (isNaturalLanguageResponse) {
      console.log('📝 [FileLoadingWorkflow] Detected natural language response, parsing for file loading success');
      return this.parseNaturalLanguageFileLoadingResponse(actualResult, evaluation, testResult);
    }

    // Handle different result formats flexibly
    let results = [];
    if (Array.isArray(actualResult)) {
      results = actualResult;
    } else if (actualResult && typeof actualResult === 'object') {
      if (actualResult.tool_name) {
        results = [actualResult];
      } else if (actualResult.results && Array.isArray(actualResult.results)) {
        results = actualResult.results;
      } else {
        // Extract tool calls from object
        const extractedResults = [];
        Object.values(actualResult).forEach(value => {
          if (value && typeof value === 'object' && value.tool_name) {
            extractedResults.push(value);
          }
        });
        results = extractedResults;
      }
    }

    console.log(`📋 [FileLoadingWorkflow] Processing ${results.length} results`);

    // Expected tools for validation
    const expectedTools = {
      load_genome_file: ['ECOLI.gbk'],
      load_reads_file: ['1655_C10.sorted.bam'],
      load_variant_file: ['1655_C10.mutations.vcf'],
      load_wig_tracks: ['sample.wig', 'chipseq_test.wig'],
    };

    // Points per successfully loaded file
    const pointsPerFile = Math.floor(evaluation.maxScore / evaluation.details.totalFiles);
    console.log(`📊 [FileLoadingWorkflow] Points per file: ${pointsPerFile}`);

    // Track loaded files to avoid double counting
    const loadedFiles = new Set();

    // Evaluate each result
    results.forEach((result, index) => {
      if (!result || !result.tool_name) {
        console.log(`⚠️ [FileLoadingWorkflow] Result ${index} missing tool_name`);
        return;
      }

      const toolName = result.tool_name;
      evaluation.details.toolsExecuted.push(toolName);
      console.log(`🔧 [FileLoadingWorkflow] Processing tool: ${toolName}`);

      // Check if tool is expected
      const matchedKey = Object.keys(expectedTools).find(key => this.matchToolName(toolName, key));
      if (matchedKey) {
        // Check if operation was successful
        const isSuccessful =
          result.success !== false &&
          !result.error &&
          result.message &&
          !result.message.toLowerCase().includes('error') &&
          !result.message.toLowerCase().includes('failed');

        if (isSuccessful) {
          // Award points for each expected file that should be loaded by this tool
          const toolFiles = expectedTools[matchedKey];

          // Check parameters to see if files are correctly specified
          let hasCorrectParameters = false;
          if (result.parameters) {
            // Single file parameter
            if (result.parameters.filePath) {
              const fileName = result.parameters.filePath.split('/').pop();
              if (
                toolFiles.some(
                  expectedFile =>
                    fileName === expectedFile || fileName.includes(expectedFile) || expectedFile.includes(fileName)
                )
              ) {
                hasCorrectParameters = true;
              }
            }

            // Multiple files parameter (for WIG tracks)
            if (result.parameters.filePaths && Array.isArray(result.parameters.filePaths)) {
              const fileNames = result.parameters.filePaths.map(path => path.split('/').pop());
              hasCorrectParameters = toolFiles.some(expectedFile =>
                fileNames.some(
                  fileName =>
                    fileName === expectedFile || fileName.includes(expectedFile) || expectedFile.includes(fileName)
                )
              );
            }
          }

          if (hasCorrectParameters) {
            // Successful file loading - award full points per file
            toolFiles.forEach(file => {
              if (!loadedFiles.has(file)) {
                loadedFiles.add(file);
                evaluation.details.filesLoaded.push(file);
                evaluation.details.successfulFiles++;
                evaluation.score += pointsPerFile;
                console.log(`✅ [FileLoadingWorkflow] File loaded successfully: ${file} (+${pointsPerFile} points)`);
              }
            });
          } else {
            // Tool correct but parameters incorrect - award 1 point only
            evaluation.score += 1;
            evaluation.warnings.push(`Tool '${toolName}' executed but parameters incorrect`);
            console.log(`⚠️ [FileLoadingWorkflow] Tool '${toolName}' has incorrect parameters (+1 point only)`);
          }
        } else {
          // Tool failed - no points
          evaluation.errors.push(`Tool '${toolName}' failed to execute successfully`);
          console.log(`❌ [FileLoadingWorkflow] Tool '${toolName}' failed - no points`);
        }
      } else {
        // Unexpected tool - no points
        evaluation.warnings.push(`Unexpected tool executed: ${toolName}`);
        console.log(`⚠️ [FileLoadingWorkflow] Unexpected tool: ${toolName} - no points`);
      }
    });

    // Calculate success based on file loading
    const successRate = evaluation.details.successfulFiles / evaluation.details.totalFiles;
    evaluation.success = successRate >= BenchmarkEvaluatorBase.THRESHOLDS.FILE_LOADING_PASS;

    // Cap score at maximum
    evaluation.score = Math.min(evaluation.score, evaluation.maxScore);

    console.log(`🎯 [FileLoadingWorkflow] Final evaluation:`);
    console.log(`   Score: ${evaluation.score}/${evaluation.maxScore}`);
    console.log(
      `   Files loaded: ${evaluation.details.successfulFiles}/${evaluation.details.totalFiles} (${evaluation.details.filesLoaded.join(', ')})`
    );
    console.log(`   Success rate: ${(successRate * 100).toFixed(1)}%`);
    console.log(`   Success: ${evaluation.success}`);

    if (!evaluation.success) {
      evaluation.errors.push(
        `Insufficient files loaded: ${evaluation.details.successfulFiles}/${evaluation.details.totalFiles} (need at least 2 files)`
      );
    }

    return evaluation;
  }

  /**
   * Evaluate data export workflow with Song's file-priority system
   * Primary: Check if target files exist → Full score
   * Fallback: Tool calls + execution success
   * Enhanced: Handle "NO TOOLS DETECTED" cases with execution tracker priority
   */
  async evaluateDataExportWorkflow(actualResult, expectedResult, testResult) {
    const evaluation = {
      success: false,
      score: 0,
      maxScore: testResult.maxScore || 20,
      errors: [],
      warnings: [],
      details: {
        filesExported: [],
        toolsExecuted: [],
        successfulExports: 0,
        totalExpectedFiles: expectedResult.expectedFiles?.length || 7,
        evaluationMethod: 'unknown',
      },
    };

    console.log("🗂️ [DataExportWorkflow] Starting Song's enhanced file-priority evaluation:", {
      testId: testResult.id,
      expectedFiles: expectedResult.expectedFiles,
      actualResult: actualResult,
      parseDebugInfo: testResult.parseDebugInfo,
    });

    if (!actualResult) {
      evaluation.errors.push('No result obtained from data export workflow');
      return evaluation;
    }

    const exportExpectedTools = expectedResult.tool_sequence || [];
    const exportExpectedParams = expectedResult.parameters || null;
    const exportTrackerMatch = this.getRecentOrderedWorkflowMatches(
      exportExpectedTools,
      Math.max(BenchmarkEvaluatorBase.TIMEOUTS.EXPORT_WORKFLOW, this.getEvaluationWindow(testResult)),
      exportExpectedParams
    );
    const trackerMatchedExportTools = exportTrackerMatch.orderedMatchedTools;
    const exportMatchDetails = exportTrackerMatch.matchDetails;

    if (trackerMatchedExportTools.length > 0) {
      console.log(
        `/ [DataExportWorkflow] TRACKER PRIORITY: Found ${trackerMatchedExportTools.length}/${exportExpectedTools.length} successful tool executions`
      );

      let score = 0;
      const toolsFound = Math.min(trackerMatchedExportTools.length, exportExpectedTools.length);

      if (toolsFound <= 4) {
        score = toolsFound * 2;
      } else {
        const firstTierPoints = 4 * 2;
        const additionalTools = toolsFound - 4;
        const secondTierPoints = additionalTools * 4;
        score = firstTierPoints + secondTierPoints;
      }

      evaluation.score = Math.min(score, evaluation.maxScore);
      const paramsNote = exportMatchDetails.some(d => d.paramsVerified) ? ' (params verified)' : '';
      evaluation.details.toolsExecuted = trackerMatchedExportTools;
      evaluation.details.evaluationMethod = 'execution_tracker';

      if (exportTrackerMatch.hasOutOfOrder) {
        evaluation.warnings.push('Export tools were detected but not in the requested order');
      }

      if (
        trackerMatchedExportTools.length >=
        Math.ceil(exportExpectedTools.length * BenchmarkEvaluatorBase.THRESHOLDS.SUCCESS_EXPORT_PASS)
      ) {
        evaluation.success = true;
        evaluation.warnings.push(
          `Awarded points based on Tool Execution Tracker (${trackerMatchedExportTools.length}/${exportExpectedTools.length} tools executed${paramsNote})`
        );
        console.log(
          ` [DataExportWorkflow] TRACKER SUCCESS: ${trackerMatchedExportTools.length}/${exportExpectedTools.length} tools executed successfully`
        );
      }

      await this.applyFileVerificationPenalty(evaluation, expectedResult, trackerMatchedExportTools.length);

      evaluation.score = Math.min(evaluation.score, evaluation.maxScore);
      return evaluation;
    }

    // PRIORITY 1: Check if target export files exist (Song's file-priority system)
    const expectedFiles = expectedResult.expectedFiles || [];
    const pointsPerFile = Math.floor(evaluation.maxScore / evaluation.details.totalExpectedFiles);
    console.log(`📊 [DataExportWorkflow] Points per file: ${pointsPerFile}`);

    for (const fileName of expectedFiles) {
      const filePath = this.buildFilePath(fileName);
      const fileExists = await this.checkTargetFileExists(filePath);

      if (fileExists) {
        evaluation.details.filesExported.push(fileName);
        evaluation.details.successfulExports++;
        evaluation.score += pointsPerFile;
        console.log(`✅ [DataExportWorkflow] File exists: ${fileName} (+${pointsPerFile} points)`);
      } else {
        console.log(`❌ [DataExportWorkflow] File missing: ${fileName}`);
      }
    }

    // If files exist, award full score (Song's primary criterion)
    if (
      evaluation.details.successfulExports >=
      Math.ceil(evaluation.details.totalExpectedFiles * BenchmarkEvaluatorBase.THRESHOLDS.FILE_EXPORT_PASS)
    ) {
      console.log(
        `🎯 [DataExportWorkflow] PRIMARY SUCCESS: ${evaluation.details.successfulExports}/${evaluation.details.totalExpectedFiles} files exist`
      );
      evaluation.success = true;
      evaluation.details.evaluationMethod = 'file_existence';
      evaluation.score = Math.min(evaluation.score, evaluation.maxScore);
      return evaluation;
    }

    console.log(`⚠️ [DataExportWorkflow] Insufficient files exist, using fallback evaluation`);

    // PRIORITY 2: Enhanced ChatManager parseDebugInfo detection (Song's improvement)
    if (
      testResult.parseDebugInfo &&
      testResult.parseDebugInfo.detectedTools &&
      testResult.parseDebugInfo.detectedTools.length > 0
    ) {
      const detectedTools = testResult.parseDebugInfo.detectedTools;
      console.log(
        `🎯 [DataExportWorkflow] Using ChatManager's detected tools:`,
        detectedTools.map(t => t.tool)
      );

      const expectedToolsList = expectedResult.tool_sequence || [];
      const matchingTools = detectedTools.filter(dt => expectedToolsList.some(et => this.matchToolName(dt.tool, et)));

      if (matchingTools.length > 0) {
        const expectedToolCount = expectedResult.tool_sequence?.length || 7;

        // Song's tiered scoring system:
        // First 4 tools: 2 points each = 8 points
        // Additional 3 tools: 4 points each = 12 points
        // Total possible: 8 + 12 = 20 points
        let score = 0;
        const toolsFound = Math.min(matchingTools.length, expectedToolCount);

        if (toolsFound <= 4) {
          // Only first tier: 2 points per tool
          score = toolsFound * 2;
        } else {
          // First 4 tools: 8 points + additional tools: 4 points each
          const firstTierPoints = 4 * 2; // 8 points
          const additionalTools = toolsFound - 4;
          const secondTierPoints = additionalTools * 4;
          score = firstTierPoints + secondTierPoints;
        }

        evaluation.score = Math.min(score, evaluation.maxScore);
        evaluation.details.toolsExecuted = matchingTools.map(mt => mt.tool);
        evaluation.details.evaluationMethod = 'parse_debug_info';
        evaluation.success =
          matchingTools.length >= Math.ceil(expectedToolCount * BenchmarkEvaluatorBase.THRESHOLDS.SUCCESS_EXPORT_PASS);

        console.log(
          `✅ [DataExportWorkflow] PARSE DEBUG SUCCESS: ${matchingTools.length}/${expectedToolCount} tools detected`
        );
        console.log(
          `🎯 [DataExportWorkflow] Tiered scoring: ${toolsFound <= 4 ? toolsFound + ' tools × 2 points' : '4 tools × 2 + ' + (toolsFound - 4) + ' tools × 4'} = ${score} points`
        );
        evaluation.warnings.push(
          `Awarded ${score} points using tiered scoring (${matchingTools.length}/${expectedToolCount} tools detected)`
        );

        // Apply Song's file verification penalty system
        await this.applyFileVerificationPenalty(evaluation, expectedResult, matchingTools.length);

        return evaluation;
      }
    }

    // PRIORITY 3: Natural Language Response Parsing
    const isNaturalLanguageResponse =
      typeof actualResult === 'string' ||
      (actualResult && typeof actualResult === 'object' && !actualResult.tool_name && !Array.isArray(actualResult));

    if (isNaturalLanguageResponse) {
      console.log('📝 [DataExportWorkflow] Parsing natural language response for export success');
      evaluation.details.evaluationMethod = 'natural_language';
      return this.parseNaturalLanguageExportResponse(actualResult, expectedResult, testResult, evaluation);
    }

    // PRIORITY 4: Structured Tool Results (Legacy)
    let results = [];
    if (Array.isArray(actualResult)) {
      results = actualResult;
    } else if (actualResult && actualResult.tool_name) {
      results = [actualResult];
    }

    console.log(`📋 [DataExportWorkflow] Processing ${results.length} structured tool results`);

    if (results.length > 0) {
      evaluation.details.evaluationMethod = 'structured_tools';
      return this.evaluateStructuredToolResults(results, expectedResult, evaluation);
    }

    // FINAL FALLBACK: If no tools detected but this is a multi-tool workflow,
    // check for general success patterns in the response
    if (
      typeof actualResult === 'string' ||
      (actualResult && actualResult.message) ||
      (actualResult && actualResult.response)
    ) {
      const responseText =
        typeof actualResult === 'string'
          ? actualResult
          : actualResult.message || actualResult.response || JSON.stringify(actualResult);

      console.log('🔍 [DataExportWorkflow] FINAL FALLBACK: Checking for general success patterns');

      const generalSuccessPatterns = [
        /export.*completed successfully/i,
        /all.*files.*exported/i,
        /workflow.*complete/i,
        /tasks?.*completed/i,
        /successfully.*exported/i,
        /export.*successful/i,
      ];

      const hasGeneralSuccess = generalSuccessPatterns.some(pattern => pattern.test(responseText));

      if (hasGeneralSuccess) {
        // Award partial credit for general success indication
        evaluation.score = Math.floor(evaluation.maxScore * BenchmarkEvaluatorBase.THRESHOLDS.SUCCESS_EXPORT_PASS);
        evaluation.success = true;
        evaluation.details.evaluationMethod = 'general_success_pattern';
        evaluation.warnings.push('Awarded partial credit based on general success patterns in response');
        console.log(`✅ [DataExportWorkflow] GENERAL SUCCESS: Detected success patterns in response`);
        return evaluation;
      }
    }

    // No success detected
    evaluation.errors.push('No tool execution or success patterns detected');
    evaluation.details.evaluationMethod = 'no_detection';
    console.log(`❌ [DataExportWorkflow] NO SUCCESS: No detection method succeeded`);

    return evaluation;
  }

  /**
   * Apply Song's file verification penalty system
   * If detected files < detected tools, deduct 1 point per missing file
   */
  async applyFileVerificationPenalty(evaluation, expectedResult, detectedToolsCount) {
    const expectedFiles = expectedResult.expectedFiles || [];
    let actualFilesFound = 0;
    const foundFiles = [];
    const missingFiles = [];

    console.log(
      `🔍 [FileVerification] Starting verification for ${expectedFiles.length} files, ${detectedToolsCount} tools detected`
    );
    console.log(`🔍 [FileVerification] Expected files:`, expectedFiles);

    // Check each expected file existence
    for (const fileName of expectedFiles) {
      const filePath = this.buildFilePath(fileName);
      console.log(`🔍 [FileVerification] Checking file: ${fileName} at path: ${filePath}`);

      const fileExists = await this.checkTargetFileExists(filePath);

      if (fileExists) {
        evaluation.details.filesExported.push(fileName);
        evaluation.details.successfulExports++;
        actualFilesFound++;
        foundFiles.push(fileName);
        console.log(`✅ [FileVerification] File exists: ${fileName}`);
      } else {
        missingFiles.push(fileName);
        console.log(`❌ [FileVerification] File missing: ${fileName}`);
      }
    }

    console.log(`📉 [FileVerification] Files found: ${actualFilesFound}/${expectedFiles.length}`);
    console.log(`📉 [FileVerification] Found files:`, foundFiles);
    console.log(`📉 [FileVerification] Missing files:`, missingFiles);

    // Apply penalty if actual files < detected tools
    if (actualFilesFound < detectedToolsCount) {
      const penalty = detectedToolsCount - actualFilesFound;
      const originalScore = evaluation.score;
      evaluation.score = Math.max(0, evaluation.score - penalty); // Don't go below 0

      console.log(
        `⚠️ [FileVerificationPenalty] Files found: ${actualFilesFound}, Tools detected: ${detectedToolsCount}`
      );
      console.log(
        `📉 [FileVerificationPenalty] Penalty applied: -${penalty} points (${originalScore} → ${evaluation.score})`
      );

      evaluation.warnings.push(
        `File verification penalty: -${penalty} points (${actualFilesFound} files found vs ${detectedToolsCount} tools detected)`
      );

      if (foundFiles.length > 0) {
        evaluation.warnings.push(`Found files: ${foundFiles.join(', ')}`);
      }
      if (missingFiles.length > 0) {
        evaluation.warnings.push(`Missing files: ${missingFiles.join(', ')}`);
      }
    } else {
      console.log(`✅ [FileVerification] No penalty: ${actualFilesFound} files ≥ ${detectedToolsCount} tools`);
      if (foundFiles.length > 0) {
        evaluation.warnings.push(`File verification passed: ${foundFiles.length} files found`);
      }
    }

    console.log(
      `📊 [FileVerification] Summary: ${actualFilesFound}/${expectedFiles.length} files found, ${detectedToolsCount} tools detected`
    );
  }

  /**
   * Evaluate structured tool results (legacy method)
   */
  evaluateStructuredToolResults(results, expectedResult, evaluation) {
    const expectedTools = {
      export_fasta_sequence: ['exported_sequences.fasta'],
      export_genbank_format: ['exported_data.gbk'],
      export_gff_annotations: ['exported_annotations.gff3'],
      export_bed_format: ['exported_features.bed'],
      export_cds_fasta: ['exported_cds.fasta'],
      export_protein_fasta: ['exported_proteins.fasta'],
      export_current_view_fasta: ['exported_region.fasta'],
    };

    // Fallback scoring: 3 points for correct tool, 1 point for execution success
    results.forEach((result, index) => {
      if (!result || !result.tool_name) {
        console.log(`⚠️ [DataExportWorkflow] Result ${index} missing tool_name`);
        return;
      }

      const toolName = result.tool_name;
      evaluation.details.toolsExecuted.push(toolName);

      const matchedKey = Object.keys(expectedTools).find(key => this.matchToolName(toolName, key));
      if (matchedKey) {
        // Correct tool: +3 points (Song's fallback criterion 1)
        evaluation.score += 3;
        console.log(`✅ [DataExportWorkflow] Correct tool: ${toolName} (+3 points)`);

        // Check execution success: +1 point (Song's fallback criterion 2)
        const hasSuccessSignal = this.checkToolExecutionSuccess(result, toolName);
        if (hasSuccessSignal) {
          evaluation.score += 1;
          console.log(`✅ [DataExportWorkflow] Tool execution success: ${toolName} (+1 point)`);
        } else {
          console.log(`❌ [DataExportWorkflow] No execution success signal: ${toolName}`);
        }
      } else {
        evaluation.warnings.push(`Unexpected tool executed: ${toolName}`);
        console.log(`⚠️ [DataExportWorkflow] Unexpected tool: ${toolName}`);
      }
    });

    // Calculate success based on fallback scoring (4+ points to pass)
    evaluation.success = evaluation.score >= 4;
    evaluation.score = Math.min(evaluation.score, evaluation.maxScore);

    console.log(`🎯 [DataExportWorkflow] Structured tool evaluation complete:`, {
      score: evaluation.score,
      maxScore: evaluation.maxScore,
      success: evaluation.success,
      filesExported: evaluation.details.successfulExports,
      toolsExecuted: evaluation.details.toolsExecuted.length,
    });

    return evaluation;
  }
  parseNaturalLanguageExportResponse(actualResult, expectedResult, testResult, evaluation) {
    let responseText = '';

    // Extract text from various response formats
    if (typeof actualResult === 'string') {
      responseText = actualResult;
    } else if (actualResult && actualResult.response) {
      responseText = actualResult.response;
    } else if (actualResult && actualResult.message) {
      responseText = actualResult.message;
    } else {
      responseText = JSON.stringify(actualResult);
    }

    console.log('📄 [DataExportWorkflow] Parsing response text:', responseText.substring(0, 500));

    // Expected files and their success indicators
    const expectedFiles = expectedResult.expectedFiles || [];
    const pointsPerFile = Math.floor(evaluation.maxScore / evaluation.details.totalExpectedFiles);

    // Check for each expected file export success
    expectedFiles.forEach(fileName => {
      const patterns = [
        new RegExp(`${fileName}.*created`, 'i'),
        new RegExp(`created.*${fileName}`, 'i'),
        new RegExp(`exported.*${fileName}`, 'i'),
        new RegExp(`saved.*${fileName}`, 'i'),
        new RegExp(`${fileName.replace('.', '\\.')}`, 'i'),
      ];

      const found = patterns.some(pattern => pattern.test(responseText));

      if (found) {
        evaluation.details.filesExported.push(fileName);
        evaluation.details.successfulExports++;
        evaluation.score += pointsPerFile;
        console.log(`✅ [DataExportWorkflow] Export detected: ${fileName} (+${pointsPerFile} points)`);
      } else {
        console.log(`❌ [DataExportWorkflow] Export not detected: ${fileName}`);
      }
    });

    // General export success patterns
    const generalSuccessPatterns = [
      /export.*completed successfully/i,
      /all.*files.*exported/i,
      /export.*workflow.*complete/i,
      /task.*completed.*export/i,
    ];

    const hasGeneralSuccess = generalSuccessPatterns.some(pattern => pattern.test(responseText));
    if (hasGeneralSuccess) {
      evaluation.score += 2; // Bonus for general success indication
      console.log(`✅ [DataExportWorkflow] General export success detected (+2 bonus points)`);
    }

    // Calculate success based on export detection
    const successRate = evaluation.details.successfulExports / evaluation.details.totalExpectedFiles;
    evaluation.success = successRate >= BenchmarkEvaluatorBase.THRESHOLDS.FILE_EXPORT_PASS;

    // Cap score at maximum
    evaluation.score = Math.min(evaluation.score, evaluation.maxScore);

    console.log(`🎯 [DataExportWorkflow] Natural language parsing results:`, {
      score: evaluation.score,
      maxScore: evaluation.maxScore,
      filesExported: evaluation.details.successfulExports,
      totalFiles: evaluation.details.totalExpectedFiles,
      successRate: (successRate * 100).toFixed(1) + '%',
      success: evaluation.success,
    });

    return evaluation;
  }

  /**
   * Check if target export file exists (Song's file-priority system)
   */
  async checkTargetFileExists(filePath) {
    console.log(`🔍 [checkTargetFileExists] Checking file existence: ${filePath}`);

    return this.checkFileExists(filePath);
  }

  /**
   * Check if tool execution was successful (Song's fallback criterion)
   */
  checkToolExecutionSuccess(actualResult, expectedToolName) {
    const trackerResult = this.checkToolExecutionTracker(expectedToolName, BenchmarkEvaluatorBase.TIMEOUTS.DEFAULT);
    if (trackerResult.found && trackerResult.status === 'completed') {
      console.log(` [checkToolExecutionSuccess] Tracker shows successful execution:`, trackerResult.execution);
      return true;
    }

    // Method 2: Check for success patterns in response text
    if (typeof actualResult === 'string') {
      const successPatterns = [
        /tool execution completed.*succeeded/i,
        /successfully (executed|exported|created|generated)/i,
        /export.*completed successfully/i,
        /file.*created successfully/i,
        /operation completed successfully/i,
      ];

      const hasSuccessPattern = successPatterns.some(pattern => pattern.test(actualResult));
      if (hasSuccessPattern) {
        console.log(`🔍 [checkToolExecutionSuccess] Success pattern found in response`);
        return true;
      }
    }

    // Method 3: Check if actualResult indicates successful tool execution
    if (actualResult && typeof actualResult === 'object' && actualResult.success === true) {
      console.log(`🔍 [checkToolExecutionSuccess] Result object indicates success`);
      return true;
    }

    return false;
  }

  async setup(context) {
    console.log('🔧 [AutomaticComplexSuite] Setting up Automatic Complex test suite...');

    // Clean up exported files to prevent false positives
    // Clean up export files to prevent false positives
    await this.cleanupExportFiles();

    console.log('✅ [AutomaticComplexSuite] Setup completed');
  }

  /**
   * Evaluate multiple view opening test with detailed scoring
   * Song's requirement: Complex scoring based on actual vs expected view count
   * Expected: 3 views = 5 points, 2-4 views = 3 points, 1 view = 2 points, 0 views = 0 points
   */
  async evaluateMultipleViewOpeningCall(actualResult, expectedResult, testResult) {
    const evaluation = {
      success: false,
      score: 0,
      maxScore: testResult.maxScore || 5,
      errors: [],
      warnings: [],
      details: {
        initialViewsCount: 0,
        finalViewsCount: 0,
        viewsOpened: 0,
        expectedViewsIncrease: expectedResult.expectedViewsIncrease || 3,
      },
    };

    console.log('🗂️ [evaluateMultipleViewOpeningCall] Evaluating multiple view opening test:', {
      testId: testResult.testId,
      expectedTool: expectedResult.tool_name,
      expectedIncrease: evaluation.details.expectedViewsIncrease,
      actualResult: actualResult,
    });

    if (!actualResult) {
      evaluation.errors.push('No result obtained from test execution');
      return evaluation;
    }

    // Count the open_new_view calls that actually ran. The runner hands evaluators a parsed
    // response object (executedFunctionCalls + text), never a bare array of calls, so counting
    // only array-shaped results reported 0 views for every run that did the right thing.
    evaluation.details.viewsOpened = this.countSuccessfulToolCalls(actualResult, expectedResult.tool_name);

    try {
      if (window.genomeBrowser && window.genomeBrowser.viewManager) {
        evaluation.details.finalViewsCount = window.genomeBrowser.viewManager.views.size;
        console.log('🗂️ [evaluateMultipleViewOpeningCall] View analysis:', {
          finalViewsCount: evaluation.details.finalViewsCount,
          viewsOpened: evaluation.details.viewsOpened,
          expectedIncrease: evaluation.details.expectedViewsIncrease,
        });
      } else {
        evaluation.warnings.push('GenomeViewManager not available for verification');
      }
    } catch (error) {
      console.warn('⚠️ [evaluateMultipleViewOpeningCall] Could not access GenomeViewManager:', error.message);
      evaluation.warnings.push('Could not verify view count directly');
    }

    // Song's complex scoring system
    const viewsOpened = evaluation.details.viewsOpened;
    const expectedIncrease = evaluation.details.expectedViewsIncrease;

    if (viewsOpened === expectedIncrease) {
      // Perfect match: full score (5 points)
      evaluation.score = 5;
      evaluation.success = true;
      evaluation.warnings.push(`Perfect! Opened exactly ${expectedIncrease} views as expected`);
      console.log('🎯 [evaluateMultipleViewOpeningCall] Perfect score - exact match!');
    } else if (viewsOpened >= 2 && viewsOpened <= 4) {
      // Close to target: 3 points
      evaluation.score = 3;
      evaluation.success = true;
      evaluation.warnings.push(`Good! Opened ${viewsOpened} views (expected ${expectedIncrease})`);
      console.log('👍 [evaluateMultipleViewOpeningCall] Good score - close to target');
    } else if (viewsOpened === 1) {
      // Opened at least one: 2 points
      evaluation.score = 2;
      evaluation.success = false; // Below passing threshold for complex tests
      evaluation.warnings.push(`Partial! Opened ${viewsOpened} view (expected ${expectedIncrease})`);
      console.log('⚠️ [evaluateMultipleViewOpeningCall] Partial score - opened some views');
    } else {
      // No views opened: 0 points
      evaluation.score = 0;
      evaluation.success = false;
      evaluation.errors.push(`Failed to open any views (expected ${expectedIncrease})`);
      console.log('❌ [evaluateMultipleViewOpeningCall] No score - no views opened');
    }

    // Additional check: Look for success patterns in response
    if (typeof actualResult === 'string') {
      const multiViewPatterns = [
        /opened.*three.*views?/i,
        /created.*3.*views?/i,
        /three.*views?.*opened/i,
        /views?.*opened.*successfully/i,
      ];

      const hasMultiViewPattern = multiViewPatterns.some(pattern => pattern.test(actualResult));
      if (hasMultiViewPattern && evaluation.score < 5) {
        evaluation.score = Math.max(evaluation.score, 3); // At least good score
        evaluation.warnings.push('Multiple view opening detected from response text');
        console.log('🔍 [evaluateMultipleViewOpeningCall] Multi-view pattern detected in response');
      }
    }

    let scoringReason = 'Failed';
    if (evaluation.score === 5) {
      scoringReason = 'Perfect match';
    } else if (evaluation.score === 3) {
      scoringReason = 'Close to target';
    } else if (evaluation.score === 2) {
      scoringReason = 'Partial success';
    }

    console.log('🏁 [evaluateMultipleViewOpeningCall] Final evaluation:', {
      score: evaluation.score,
      maxScore: evaluation.maxScore,
      success: evaluation.success,
      viewsOpened: evaluation.details.viewsOpened,
      expectedIncrease: evaluation.details.expectedViewsIncrease,
      scoringReason,
    });

    return evaluation;
  }

  async cleanup(context) {
    console.log('Cleaning up Automatic Complex test suite');
  }
}

// Make the class available globally
window.AutomaticComplexSuite = AutomaticComplexSuite;
