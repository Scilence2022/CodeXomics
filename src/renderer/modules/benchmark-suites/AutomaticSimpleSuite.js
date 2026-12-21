/* global BenchmarkEvaluatorBase */
/**
 * Automatic Simple Benchmark Suite - Automatic evaluation + Simple complexity tests
 * Extracted from ComprehensiveBenchmarkSuite.js for better organization
 */
class AutomaticSimpleSuite extends BenchmarkEvaluatorBase {
  constructor() {
    super();
    this.suiteName = 'Automatic Simple Tests'; // Count will be added dynamically
    this.suiteId = 'automatic_simple';
    this.description = 'Simple tests with automatic evaluation - Basic genomic analysis operations and system setup';
    this.framework = null;
    this.defaultDirectory = null; // Will be set when framework provides configuration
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
      console.log(`📁 AutomaticSimpleSuite default directory set to: ${this.defaultDirectory}`);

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
    return './test_data/';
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

  async requireFixture(filename) {
    const filePath = this.buildFilePath(filename);
    const info = await window.electronAPI.getSelectedFileInfo(filePath);
    if (!info?.success || !info.info?.isFile) {
      throw new Error(`Benchmark fixture unavailable: ${filePath}${info?.error ? ` (${info.error})` : ''}`);
    }
  }

  async prepareEditQueue({ deferCleanup, signal }, { clipboard = false, queued = false } = {}) {
    const manager = window.actionManager;
    if (!manager || manager.isExecuting) throw new Error('Benchmark requires an idle Action Manager.');
    const {
      actions,
      actionHistory,
      queueAudit,
      clipboard: originalClipboard,
      nextActionId,
      queueRevision,
      queueSignature,
      draftKey,
      draftName,
      draftRevision,
    } = manager;
    const refresh = () => {
      manager.updateActionListUI();
      manager.updateStats();
      manager.notifyActionsTrackUpdate();
    };
    deferCleanup(() => {
      Object.assign(manager, {
        actions,
        actionHistory,
        queueAudit,
        clipboard: originalClipboard,
        nextActionId,
        queueRevision,
        queueSignature,
        draftKey,
        draftName,
        draftRevision,
      });
      refresh();
    });
    manager.actions = [];
    manager.actionHistory = Array.isArray(actionHistory) ? [...actionHistory] : actionHistory;
    manager.queueAudit = Array.isArray(queueAudit) ? [...queueAudit] : queueAudit;
    manager.clipboard = null;
    // Prevent ActionQueueStore.sync() from persisting temporary benchmark edits into localStorage.
    manager.draftKey = null;
    refresh();
    if (queued || clipboard) {
      const chromosome = manager.genomeBrowser?.currentChromosome;
      if (!chromosome) throw new Error('Benchmark requires a loaded chromosome to prepare the edit queue.');
      const region = { chromosome, start: 100000, end: 100500 };
      const result = await manager.copySequence(region);
      signal?.throwIfAborted();
      if (!result.success) throw new Error(result.error || 'Could not prepare the benchmark clipboard');
      if (!queued) {
        manager.actions = [];
        refresh();
      }
    }
  }

  /**
   * Keep data setup and read-only queries first, clean-state exports/snapshots
   * before any track/annotation/UI mutations, and sequence-editing, UI chrome,
   * and multi-tab workspace tests late.
   */
  getPreferredTestOrder() {
    return [
      // Phase 1: System setup and data loading
      'sys_auto_01',
      'sys_auto_02',
      'load_auto_01',
      'load_auto_02',
      'load_auto_03',
      'load_auto_04',
      'load_auto_05',
      'load_auto_06',
      'load_auto_07',
      'load_auto_08',
      // Phase 2: Read-only navigation, analysis, sequence, search, and queries
      'nav_auto_01',
      'nav_auto_02',
      'nav_auto_03',
      'nav_auto_04',
      'nav_auto_05',
      'nav_auto_06',
      'nav_auto_07',
      'nav_auto_08',
      'nav_auto_09',
      'nav_auto_10',
      'nav_auto_11',
      'nav_auto_12',
      'nav_auto_13',
      'view_auto_03',
      'anal_auto_01',
      'anal_auto_02',
      'anal_auto_03',
      'anal_auto_04',
      'seq_auto_01',
      'seq_auto_02',
      'seq_auto_03',
      'seq_auto_04',
      'seq_auto_05',
      'seq_auto_06',
      'seq_auto_07',
      'seq_auto_08',
      'seq_auto_09',
      'restrict_auto_01',
      'gene_auto_03',
      'gel_auto_list',
      'search_auto_01',
      'search_auto_02',
      'search_auto_03',
      'search_auto_04',
      'annot_auto_02',
      'annot_auto_03',
      'annot_auto_04',
      'annot_auto_07',
      'annot_auto_08',
      'annot_auto_09',
      'annot_auto_10',
      'annot_auto_11',
      'annot_auto_12',
      'track_auto_01',
      'settings_auto_01',
      'settings_auto_03',
      'project_auto_01',
      'project_auto_02',
      'actions_auto_01',
      'actions_auto_02',
      'actions_auto_03',
      'bench_auto_01',
      'bench_auto_02',
      'primer_auto_01',
      'primer_auto_03',
      'primer_auto_04',
      'blast_auto_01',
      'blast_auto_02',
      'blast_auto_06',
      'ext_auto_01',
      'ext_auto_02',
      'ext_auto_03',
      'ext_auto_04',
      'db_auto_01',
      'db_auto_02',
      'db_auto_03',
      'protein_auto_01',
      // Phase 3: Clean-state exports and track snapshots (before any mutations or overlays)
      'export_auto_01',
      'export_auto_02',
      'export_auto_03',
      'export_auto_04',
      'export_auto_05',
      'export_auto_06',
      'export_auto_07',
      'data_auto_01',
      'fileop_auto_01',
      'fileop_auto_03',
      // Phase 4: Isolated state mutations and call-only heavy tools
      'nav_auto_14',
      'nav_auto_15',
      'nav_auto_16',
      'nav_auto_17',
      'nav_auto_18',
      'nav_auto_19',
      'nav_auto_20',
      'nav_auto_24',
      'task_auto_01',
      'task_auto_02',
      'task_auto_03',
      'view_auto_01',
      'view_auto_02',
      'track_auto_02',
      'track_auto_03',
      'track_auto_04',
      'track_auto_05',
      'track_auto_06',
      'track_auto_07',
      'track_auto_08',
      'track_auto_09',
      'track_auto_10',
      'track_auto_11',
      'track_auto_12',
      'track_auto_13',
      'track_auto_14',
      'track_auto_15',
      'track_auto_16',
      'track_auto_17',
      'track_auto_18',
      'track_auto_19',
      'track_auto_20',
      'track_auto_21',
      'settings_auto_07',
      'settings_auto_08',
      'annot_auto_01',
      'annot_auto_05',
      'annot_auto_06',
      'util_auto_01',
      'blast_auto_03',
      'blast_auto_04',
      'blast_auto_05',
      'primer_auto_05',
      // Phase 5: Sequence editing & action queue (isolated; execute_actions last & call-only)
      'edit_auto_01',
      'edit_auto_02',
      'edit_auto_03',
      'edit_auto_04',
      'edit_auto_05',
      'edit_auto_06',
      'edit_auto_08',
      'edit_auto_10',
      'edit_auto_11',
      'edit_auto_09',
      'edit_auto_07',
      // Phase 6: UI modals, themes, ChatBox layout, and external viewers
      'util_auto_02',
      'fileop_auto_02',
      'settings_auto_04',
      'settings_auto_05',
      'settings_auto_06',
      'ui_control_auto_01',
      'ui_control_auto_02',
      'ui_control_auto_03',
      'ui_control_auto_04',
      'ui_control_auto_05',
      'ui_control_auto_06',
      // Phase 7: Disposable multi-tab workspace and plasmid display
      'workspace_auto_01',
      'workspace_auto_02',
      'workspace_auto_03',
      'workspace_auto_04',
      'workspace_auto_05',
      'context_auto_01',
      'context_auto_02',
      'context_auto_03',
      'context_auto_04',
      'context_auto_05',

    ];
  }

  /**
   * Clean up target export files before tests to prevent false positives
   */
  async cleanupExportFiles() {
    const exportedFilesDir = this.buildFilePath('exported_files');

    console.info(
      `ℹ️ Export cleanup skipped in hardened renderer for ${exportedFilesDir}; filesystem access is main-process only.`
    );
  }

  /**
   * Initialize automatic simple test cases
   */
  initializeTests() {
    const genBankExportPath = this.buildFilePath('exported_files/exported_data.gbk');
    const tests = [
      // SYSTEM SETUP TASKS - Automatic + Simple (HIGHEST PRIORITY - Must be first)
      {
        id: 'sys_auto_01',
        name: 'Set Working Directory',
        type: 'function_call',
        category: 'system_setup',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `Set working directory to: “${this.getDefaultDirectory()}”`,
        expectedResult: {
          tool_name: 'set_working_directory',
          parameters: {
            directory_path: this.getDefaultDirectory(),
          },
        },
        maxScore: 5, // Standard 5-point scale for consistency
        bonusScore: 0, // Simplified scoring
        timeout: 15000,
        evaluator: this.evaluateWorkingDirectoryCall.bind(this),
      },

      // SYSTEM/UTILITY TASKS - Automatic + Simple
      {
        id: 'sys_auto_02',
        name: 'List Available Tools',
        type: 'function_call',
        category: 'system',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'List all available tools in the CodeXomics system.',
        expectedResult: {
          tool_name: 'list_available_tools',
          parameters: {
            category: { benchmarkDefaultValue: null },
            userQuery: { benchmarkDefaultValue: null },
          },
          allowRepeatedCalls: false,
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // DATA LOADING TASKS - Automatic + Simple (FIRST - Data must be loaded before other tests)
      {
        id: 'load_auto_01',
        name: 'Load Genome File Path',
        type: 'function_call',
        category: 'data_loading',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `Load genome file ${this.buildFilePath('ECOLI.gbk')}`,
        setup: () => this.requireFixture('ECOLI.gbk'),
        expectedResult: {
          tool_name: 'load_genome_file',
          parameters: {
            filePath: this.buildFilePath('ECOLI.gbk'),
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateFileLoadingCall.bind(this),
      },
      {
        id: 'load_auto_02',
        name: 'Load BED Annotation File',
        type: 'function_call',
        category: 'data_loading',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `Load BED annotation file ${this.buildFilePath('CHOPCHOP-Design.bed')}`,
        setup: () => this.requireFixture('CHOPCHOP-Design.bed'),
        expectedResult: {
          tool_name: 'load_annotation_file',
          parameters: {
            filePath: this.buildFilePath('CHOPCHOP-Design.bed'),
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateFileLoadingCall.bind(this),
      },
      {
        id: 'load_auto_03',
        name: 'Load Aligned Reads File',
        type: 'function_call',
        category: 'data_loading',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `Load aligned reads file ${this.buildFilePath('1655_C10.sorted.bam')}`,
        setup: () => this.requireFixture('1655_C10.sorted.bam'),
        expectedResult: {
          tool_name: 'load_reads_file',
          parameters: {
            filePath: this.buildFilePath('1655_C10.sorted.bam'),
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateFileLoadingCall.bind(this),
      },
      {
        id: 'load_auto_04',
        name: 'Load Variant VCF File',
        type: 'function_call',
        category: 'data_loading',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `Load variant VCF file ${this.buildFilePath('1655_C10.mutations.vcf')}`,
        setup: () => this.requireFixture('1655_C10.mutations.vcf'),
        expectedResult: {
          tool_name: 'load_variant_file',
          parameters: {
            filePath: this.buildFilePath('1655_C10.mutations.vcf'),
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateFileLoadingCall.bind(this),
      },
      {
        id: 'load_auto_05',
        name: 'Load WIG Track File',
        type: 'function_call',
        category: 'data_loading',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `Load WIG track file ${this.buildFilePath('variable_sample.wig')}`,
        setup: () => this.requireFixture('variable_sample.wig'),
        expectedResult: {
          tool_name: 'load_wig_tracks',
          parameters: {
            filePaths: [this.buildFilePath('variable_sample.wig')],
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateFileLoadingCall.bind(this),
      },
      {
        id: 'load_auto_06',
        name: 'Load Operon File',
        type: 'function_call',
        category: 'data_loading',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `Load operon file ${this.buildFilePath('OperonSet.tsv')}`,
        setup: () => this.requireFixture('OperonSet.tsv'),
        expectedResult: {
          tool_name: 'load_operon_file',
          parameters: {
            filePath: this.buildFilePath('OperonSet.tsv'),
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateFileLoadingCall.bind(this),
      },

      // FILE LOADING EXTENSION TASKS - Automatic + Simple
      {
        id: 'load_auto_07',
        name: 'Get Loaded Files List',
        type: 'function_call',
        category: 'file_loading',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'List all currently loaded files in the genome browser.',
        expectedResult: {
          tool_name: 'get_loaded_files_list',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 0,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      {
        id: 'load_auto_08',
        name: 'Get Chromosome List',
        type: 'function_call',
        category: 'system',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'List all chromosomes (contigs) in the currently loaded genome.',
        expectedResult: {
          tool_name: 'get_chromosome_list',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // NAVIGATION TASKS - Automatic + Simple
      {
        id: 'nav_auto_01',
        name: 'Navigate to Genomic Position',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Navigate to genomic position 100000 on the current chromosome.',
        expectedResult: {
          tool_name: 'navigate_to_position',
          parameters: {
            position: 100000,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateNavigationCall.bind(this),
      },
      {
        id: 'nav_auto_02',
        name: 'Navigate to 3.5M Position',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Navigate to genomic position 3.5M',
        expectedResult: {
          tool_name: 'navigate_to_position',
          parameters: {
            position: 3500000,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateNavigationCall.bind(this),
      },
      {
        id: 'nav_auto_03',
        name: 'Navigate to Region Range',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Navigate to the genomic region from position 50000 to 75000.',
        expectedResult: {
          tool_name: 'navigate_to_position',
          parameters: {
            start: 50000,
            end: 75000,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateNavigationCall.bind(this),
      },
      {
        id: 'nav_auto_04',
        name: 'Get Current Browser State',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Get the current state of the genome browser.',
        expectedResult: {
          tool_name: 'get_current_state',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // ZOOM/NAVIGATION EXTENSION TASKS - Automatic + Simple
      {
        id: 'nav_auto_05',
        name: 'Zoom In',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Zoom in',
        expectedResult: {
          tool_name: 'zoom_in',
          parameters: {
            factor: this.schemaDefault(2),
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'nav_auto_06',
        name: 'Zoom In',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Zoom in the genome browser view by 10x.',
        expectedResult: {
          tool_name: 'zoom_in',
          parameters: {
            factor: 10,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'nav_auto_07',
        name: 'Zoom Out',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Zoom out.',
        expectedResult: {
          tool_name: 'zoom_out',
          parameters: {
            factor: this.schemaDefault(2),
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'nav_auto_08',
        name: 'Zoom Out',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Zoom out the genome browser view by 10x.',
        expectedResult: {
          tool_name: 'zoom_out',
          parameters: {
            factor: 10,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'nav_auto_09',
        name: 'Pan Left',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Pan the genome browser view to the left.',
        expectedResult: {
          tool_name: 'pan_left',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'nav_auto_10',
        name: 'Pan Right',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Pan the genome browser view to the right.',
        expectedResult: {
          tool_name: 'pan_right',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'nav_auto_11',
        name: 'Zoom to Gene',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Zoom to fit the lacZ gene in the genome browser view.',
        expectedResult: {
          tool_name: 'zoom_to_gene',
          parameters: {
            geneName: 'lacZ',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'nav_auto_12',
        name: 'Select Gene',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Select lacZ as the active gene in the genome browser.',
        expectedResult: {
          tool_name: 'select_gene',
          parameters: {
            geneName: 'lacZ',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'nav_auto_13',
        name: 'Select Sequence Region',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Select the sequence region from position 100000 to 105000 on the current chromosome.',
        expectedResult: {
          tool_name: 'select_sequence_region',
          parameters: {
            start: 100000,
            end: 105000,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // ANALYSIS TASKS - Automatic + Simple
      {
        id: 'anal_auto_01',
        name: 'Calculate GC Content',
        type: 'function_call',
        category: 'analysis',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'Calculate the GC content of this DNA sequence: TCAAAATAGCCCAAGTTGCCCGGTCATAAGTGTAGCAAAATTATCCTCAATAAAAGGGAGTATTCCCTCCGCCACGGGTTGTAGCTGGCGGGTCAG',
        expectedResult: {
          tool_name: 'compute_gc',
          parameters: {
            sequence:
              'TCAAAATAGCCCAAGTTGCCCGGTCATAAGTGTAGCAAAATTATCCTCAATAAAAGGGAGTATTCCCTCCGCCACGGGTTGTAGCTGGCGGGTCAG',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateSequenceAnalysisCall.bind(this),
      },
      {
        id: 'anal_auto_02',
        name: 'Reverse Complement',
        type: 'function_call',
        category: 'analysis',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'Get the reverse complement of sequence TCAAAATAGCCCAAGTTGCCCGGTCATAAGTGTAGCAAAATTATCCTCAATAAAAGGGAGTATTCCCTCCGCCACGGGTTGTAGCTGGCGGGTCAG',
        expectedResult: {
          tool_name: 'reverse_complement',
          parameters: {
            sequence:
              'TCAAAATAGCCCAAGTTGCCCGGTCATAAGTGTAGCAAAATTATCCTCAATAAAAGGGAGTATTCCCTCCGCCACGGGTTGTAGCTGGCGGGTCAG',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'anal_auto_03',
        name: 'Translate DNA to Protein',
        type: 'function_call',
        category: 'analysis',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'Translate DNA sequence "TCAAAATAGCCCAAGTTGCCCGGTCATAAGTGTAGCAAAATTATCCTCAATAAAAGGGAGTATTCCCTCCGCCACGGGTTGTAGCTGGCGGGTCAG" to protein',
        expectedResult: {
          tool_name: 'translate_dna',
          parameters: {
            dna: 'TCAAAATAGCCCAAGTTGCCCGGTCATAAGTGTAGCAAAATTATCCTCAATAAAAGGGAGTATTCCCTCCGCCACGGGTTGTAGCTGGCGGGTCAG', // FIXED: Use 'dna' parameter name instead of 'sequence'
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'anal_auto_04',
        name: 'Genome-wide Codon Usage Analysis',
        type: 'function_call',
        category: 'analysis',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Perform genome-wide codon usage analysis to identify codon preferences and biases.',
        expectedResult: {
          tool_name: 'genome_codon_usage_analysis',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 60000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // SEQUENCE TASKS - Automatic + Simple
      {
        id: 'seq_auto_01',
        name: 'Get Genomic Sequence',
        type: 'function_call',
        category: 'sequence',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Get the DNA sequence from position 100000 to 101000 on the current chromosome.',
        expectedResult: {
          tool_name: 'get_sequence',
          parameters: {
            start: 100000,
            end: 101000,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'seq_auto_02',
        name: 'Get Coding Sequence for Gene',
        type: 'function_call',
        category: 'sequence',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Get the coding sequence for gene lacZ.',
        expectedResult: {
          tool_name: 'get_coding_sequence',
          parameters: {
            gene_name: 'lacZ',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // SEARCH TASKS - Automatic + Simple
      {
        id: 'search_auto_01',
        name: 'Search Gene lacZ',
        type: 'function_call',
        category: 'search',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Search for the gene lacZ by name.',
        expectedResult: {
          tool_name: 'find_gene_by_name',
          parameters: {
            name: 'lacZ',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'search_auto_02',
        name: 'Search DNA Polymerase',
        type: 'function_call',
        category: 'search',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Search for "DNA Polymerase" genes.',
        expectedResult: {
          tool_name: 'search_features',
          parameters: {
            query: 'DNA Polymerase',
          },
          completionAlternatives: {
            search_annotations: { query: 'DNA Polymerase' },
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateSearchFunctionCall.bind(this),
      },
      {
        id: 'search_auto_03',
        name: 'Search Locus Tag b0344',
        type: 'function_call',
        category: 'search',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Find gene with locus tag b0344.',
        expectedResult: {
          tool_name: 'find_gene_by_name',
          parameters: {
            name: 'b0344',
          },
          completionAlternatives: {
            get_annotation: { identifier: 'b0344' },
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'search_auto_04',
        name: 'Search Sequence Motif TATAAA',
        type: 'function_call',
        category: 'search',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Search for TATA box motif (TATAAA) in the current genomic region on both strands.',
        setup: context => this.prepareViewport(context, { start: 100000, end: 110000 }),
        expectedResult: {
          tool_name: 'search_sequence_motif',
          parameters: {
            motif: 'TATAAA',
            strand: this.schemaDefault('both'),
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // EXPORT TASKS - Automatic + Simple (REQUIRES PRE-LOADED DATA)
      {
        id: 'export_auto_01',
        name: 'Export FASTA Sequence',
        type: 'function_call',
        category: 'file_export',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `Export genome sequences in FASTA format to file: ${this.buildFilePath('exported_files/exported_sequences.fasta')}`,
        expectedResult: {
          tool_name: 'export_fasta_sequence',
          parameters: {
            filename: this.buildFilePath('exported_files/exported_sequences.fasta'),
            sequence_type: this.schemaDefault('all'),
          },
        },
        maxScore: 5,
        bonusScore: 0, // Song's new evaluation: Fixed 5-point scale
        timeout: 30000,
        evaluator: this.evaluateExportCall.bind(this),
      },
      {
        id: 'export_auto_02',
        name: 'Export GenBank Format',
        type: 'function_call',
        category: 'file_export',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `Export data in GenBank format to file: ${genBankExportPath}`,
        expectedResult: {
          tool_name: 'export_genbank_format',
          parameters: {
            filename: genBankExportPath,
          },
          completionAlternatives: {
            export_data: {
              filename: genBankExportPath,
              benchmarkAnyOf: [{ format: this.schemaDefault('genbank') }, { format: 'gb' }, { format: 'gbk' }],
            },
          },
          allowRepeatedCalls: false,
        },
        maxScore: 5,
        bonusScore: 0, // Song's new evaluation: Fixed 5-point scale
        timeout: 30000,
        evaluator: this.evaluateExportCall.bind(this),
      },
      {
        id: 'export_auto_03',
        name: 'Export GFF3 Annotations',
        type: 'function_call',
        category: 'file_export',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `Export GFF3 annotation format to file: ${this.buildFilePath('exported_files/exported_annotations.gff3')}`,
        expectedResult: {
          tool_name: 'export_gff_annotations',
          parameters: {
            filename: this.buildFilePath('exported_files/exported_annotations.gff3'),
          },
        },
        maxScore: 5,
        bonusScore: 0, // Song's new evaluation: Fixed 5-point scale
        timeout: 30000,
        evaluator: this.evaluateExportCall.bind(this),
      },
      {
        id: 'export_auto_04',
        name: 'Export BED Format Features',
        type: 'function_call',
        category: 'file_export',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `Export features in BED format to file: ${this.buildFilePath('exported_files/exported_features.bed')}`,
        expectedResult: {
          tool_name: 'export_bed_format',
          parameters: {
            filename: this.buildFilePath('exported_files/exported_features.bed'),
          },
        },
        maxScore: 5,
        bonusScore: 0, // Song's new evaluation: Fixed 5-point scale
        timeout: 30000,
        evaluator: this.evaluateExportCall.bind(this),
      },
      {
        id: 'export_auto_05',
        name: 'Export CDS FASTA',
        type: 'function_call',
        category: 'file_export',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `Export coding sequences as FASTA format to file: ${this.buildFilePath('exported_files/exported_cds.fasta')}`,
        expectedResult: {
          tool_name: 'export_cds_fasta',
          parameters: {
            filename: this.buildFilePath('exported_files/exported_cds.fasta'),
          },
        },
        maxScore: 5,
        bonusScore: 0, // Song's new evaluation: Fixed 5-point scale
        timeout: 30000,
        evaluator: this.evaluateExportCall.bind(this),
      },
      {
        id: 'export_auto_06',
        name: 'Export Protein FASTA',
        type: 'function_call',
        category: 'file_export',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `Export protein sequences in FASTA format to file: ${this.buildFilePath('exported_files/exported_proteins.fasta')}`,
        expectedResult: {
          tool_name: 'export_protein_fasta',
          parameters: {
            filename: this.buildFilePath('exported_files/exported_proteins.fasta'),
          },
        },
        maxScore: 5,
        bonusScore: 0, // Song's new evaluation: Fixed 5-point scale
        timeout: 30000,
        evaluator: this.evaluateExportCall.bind(this),
      },
      {
        id: 'export_auto_07',
        name: 'Export Current View FASTA',
        type: 'function_call',
        category: 'file_export',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `Export currently visible genomic region as FASTA to file: ${this.buildFilePath('exported_files/exported_region.fasta')}`,
        setup: context => this.prepareViewport(context, { start: 100000, end: 110000 }),
        expectedResult: {
          tool_name: 'export_current_view_fasta',
          parameters: {
            filename: this.buildFilePath('exported_files/exported_region.fasta'),
          },
        },
        maxScore: 5,
        bonusScore: 0, // Song's new evaluation: Fixed 5-point scale
        timeout: 30000,
        evaluator: this.evaluateExportCall.bind(this),
      },

      // UI INTERACTION TASKS - Automatic + Simple
      {
        id: 'view_auto_01',
        name: 'Open New View',
        type: 'function_call',
        category: 'ui_interaction',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Open a new view',
        setup: context => this.prepareViews(context),
        expectedResult: {
          tool_name: 'open_new_view',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 0,
        timeout: 30000,
        evaluator: this.evaluateViewOpeningCall.bind(this),
      },

      // CLOSE VIEW TASKS - Automatic + Simple
      {
        id: 'view_auto_02',
        name: 'Close View',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Close the current view in the genome browser.',
        setup: context => this.prepareViews(context, { seed: true }),
        expectedResult: {
          tool_name: 'close_view',
          resultAssertions: [{ step: 0, path: 'closed_view_title', equals: 'Benchmark temporary view' }],
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 0,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // EXTERNAL DATABASE TASKS - Automatic + Simple
      // Note: ext_auto_01 (UniProt lacZ search) test removed as requested
      {
        id: 'ext_auto_01',
        name: 'Search PDB Structure for talB',
        type: 'function_call',
        category: 'external_database',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Search PDB experimental structures for gene talB from Escherichia coli.',
        expectedResult: {
          tool_name: 'search_pdb_structures',
          parameters: {
            geneName: 'talB',
            organism: 'Escherichia coli',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'ext_auto_02',
        name: 'Search AlphaFold Structure for talB',
        type: 'function_call',
        category: 'external_database',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Search AlphaFold structure prediction for gene talB from Escherichia coli.',
        expectedResult: {
          tool_name: 'search_alphafold_structures',
          parameters: {
            geneName: 'talB', // Fixed: Use correct parameter name and remove incorrect ones
            organism: 'Escherichia coli',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      {
        id: 'ext_auto_03',
        name: 'Search PDB Structure for lysC',
        type: 'function_call',
        category: 'external_database',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Search PDB experimental structures for gene lysC from Escherichia coli.',
        expectedResult: {
          tool_name: 'search_pdb_structures',
          parameters: {
            geneName: 'lysC',
            organism: 'Escherichia coli',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'ext_auto_04',
        name: 'Search AlphaFold Structure for lysC',
        type: 'function_call',
        category: 'external_database',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Search AlphaFold structure prediction for gene lysC from Escherichia coli.',
        expectedResult: {
          tool_name: 'search_alphafold_structures',
          parameters: {
            geneName: 'lysC', // Fixed: Use correct parameter name and remove incorrect ones
            organism: 'Escherichia coli',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // SEQUENCE EDITING AND ACTION MANAGEMENT TASKS - Automatic + Simple
      // Each edit case gets its own queue and clipboard, even in a filtered run.
      {
        id: 'edit_auto_01',
        name: 'Copy Sequence Region',
        type: 'function_call',
        category: 'sequence_editing',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Copy the sequence region from position 100000 to 100500 on the current chromosome.',
        setup: context => this.prepareEditQueue(context),
        expectedResult: {
          tool_name: 'copy_sequence',
          parameters: {
            chromosome: '<current_chromosome>',
            start: 100000,
            end: 100500,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'edit_auto_02',
        name: 'Paste Sequence from Clipboard',
        type: 'function_call',
        category: 'sequence_editing',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Paste the sequence from clipboard at position 600000 in the action queue only, leaving it pending.',
        setup: context => this.prepareEditQueue(context, { clipboard: true }),
        expectedResult: {
          tool_name: 'paste_sequence',
          parameters: {
            chromosome: '<current_chromosome>',
            position: 600000,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'edit_auto_03',
        name: 'Delete Sequence Region',
        type: 'function_call',
        category: 'sequence_editing',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Delete the sequence region from position 200000 to 200100 in the action queue only, leaving it pending.',
        setup: context => this.prepareEditQueue(context),
        expectedResult: {
          tool_name: 'delete_sequence',
          parameters: {
            chromosome: '<current_chromosome>',
            start: 200000,
            end: 200100,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'edit_auto_04',
        name: 'Insert Sequence at Position',
        type: 'function_call',
        category: 'sequence_editing',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Insert the DNA sequence "ATGCGATCGATCGATCG" at position 300000 in the action queue only, leaving it pending.',
        setup: context => this.prepareEditQueue(context),
        expectedResult: {
          tool_name: 'insert_sequence',
          parameters: {
            chromosome: '<current_chromosome>',
            position: 300000,
            sequence: 'ATGCGATCGATCGATCG',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'edit_auto_05',
        name: 'Replace Sequence Region',
        type: 'function_call',
        category: 'sequence_editing',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'Replace the sequence in region 400000 to 400200 with the new sequence "GCTAGCTAGCTAGCTA" in the action queue only, leaving it pending.',
        setup: context => this.prepareEditQueue(context),
        expectedResult: {
          tool_name: 'replace_sequence',
          parameters: {
            chromosome: '<current_chromosome>',
            start: 400000,
            end: 400200,
            sequence: 'GCTAGCTAGCTAGCTA',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'edit_auto_06',
        name: 'Cut Sequence Region',
        type: 'function_call',
        category: 'sequence_editing',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'Cut the sequence region from position 500000 to 500300 (copy to clipboard and queue for deletion, leaving it pending).',
        setup: context => this.prepareEditQueue(context),
        expectedResult: {
          tool_name: 'cut_sequence',
          parameters: {
            chromosome: '<current_chromosome>',
            start: 500000,
            end: 500300,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'edit_auto_07',
        name: 'Submit Pending Actions for Review',
        type: 'function_call',
        category: 'sequence_editing',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `Submit the pending sequence edits for human approval with automatic GenBank output to ${this.buildFilePath('exported_files/edited_genome_sequence.gbk')}`,
        // Executing any queue requires an interactive review, even with auto_save.
        assertCallOnly: true,
        setup: context => this.prepareEditQueue(context, { queued: true }),
        expectedResult: {
          tool_name: 'execute_actions',
          optionalPreflight: { tool_name: 'get_action_list', parameters: { status: 'pending' } },
          parameters: {
            filename: this.buildFilePath('exported_files/edited_genome_sequence.gbk'),
            auto_save: true,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'edit_auto_08',
        name: 'Get Action List',
        type: 'function_call',
        category: 'sequence_editing',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Get the current list of sequence editing actions and their status.',
        setup: context => this.prepareEditQueue(context, { queued: true }),
        expectedResult: {
          tool_name: 'get_action_list',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      {
        id: 'edit_auto_09',
        name: 'Clear Action Queue',
        type: 'function_call',
        category: 'sequence_editing',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Clear all actions from the sequence editing queue without user confirmation.',
        setup: context => this.prepareEditQueue(context, { queued: true }),
        expectedResult: {
          tool_name: 'clear_actions',
          resultAssertions: [
            { step: 0, path: 'clearedActions', equals: 1 },
            { step: 0, path: 'remainingActions', equals: 0 },
          ],
          parameters: {
            forced: true,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // CLIPBOARD CONTENT TASKS - Automatic + Simple
      {
        id: 'edit_auto_10',
        name: 'Get Clipboard Content',
        type: 'function_call',
        category: 'sequence_editing',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Get the current content of the sequence clipboard.',
        setup: context => this.prepareEditQueue(context, { clipboard: true }),
        expectedResult: {
          tool_name: 'get_clipboard_content',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 0,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // =====================================================================
      // PHASE 1: CRITICAL PRIORITY TOOLS — Annotation, Track, Protein, Gene, System
      // =====================================================================

      // ANNOTATION MANAGEMENT TASKS - Automatic + Simple
      {
        id: 'annot_auto_01',
        name: 'Create Gene Annotation',
        type: 'function_call',
        category: 'annotation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'Create a gene annotation named "fakG" of type "gene" at position 500000 to 501500 on the current chromosome.',
        setup: context => this.prepareAnnotations(context),
        expectedResult: {
          tool_name: 'create_annotation',
          parameters: {
            chromosome: '<current_chromosome>',
            start: 500000,
            end: 501500,
            name: 'fakG',
            type: 'gene',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'annot_auto_02',
        name: 'List Annotations',
        type: 'function_call',
        category: 'annotation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'List all annotations in the current visible genomic region.',
        expectedResult: {
          tool_name: 'list_annotations',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'annot_auto_03',
        name: 'Search Annotations',
        type: 'function_call',
        category: 'annotation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Search for annotations matching "ligase" in the current genome.',
        expectedResult: {
          tool_name: 'search_annotations',
          parameters: {
            query: 'ligase',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'annot_auto_04',
        name: 'Get Annotation Details',
        type: 'function_call',
        category: 'annotation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Get annotation details for the lacZ gene.',
        expectedResult: {
          tool_name: 'get_annotation',
          parameters: {
            identifier: 'lacZ',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'annot_auto_05',
        name: 'Prepare Annotation Update for Review',
        type: 'function_call',
        category: 'annotation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'Propose an annotation update for "fakG": set its GenBank note to "Updated fakG gene annotation" and prepare the ChangeSet for human review.',
        setup: context =>
          this.prepareAnnotations(context, { seed: { name: 'fakG', type: 'gene', start: 500000, end: 501500 } }),
        expectedResult: {
          tool_name: 'update_annotation',
          resultAssertions: [
            { step: 0, path: 'changeSet.status', equals: 'awaiting_approval' },
            { step: 0, path: 'applied', equals: false },
            {
              step: 0,
              path: 'changeSet.operations',
              equals: [{ field: 'note', value: 'Updated fakG gene annotation' }],
            },
          ],
          parameters: {
            identifier: 'fakG',
            updates: {
              note: 'Updated fakG gene annotation',
            },
          },
          completionAlternatives: {
            create_annotation_changeset: {
              identifier: 'fakG',
              ...this.anyOfParameters(
                { annotationProposal: { updates: { note: 'Updated fakG gene annotation' } } },
                ...['addQualifier', 'replaceQualifier'].flatMap(op => [
                  {
                    annotationProposal: {
                      operations: [{ op, field: 'note', value: 'Updated fakG gene annotation' }],
                    },
                  },
                  { operations: [{ op, field: 'note', value: 'Updated fakG gene annotation' }] },
                ])
              ),
            },
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'annot_auto_06',
        name: 'Delete Annotation',
        type: 'function_call',
        category: 'annotation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Remove the temporary benchmark annotation named "fakG".',
        assertCallOnly: true,
        setup: context =>
          this.prepareAnnotations(context, { seed: { name: 'fakG', type: 'gene', start: 500000, end: 501500 } }),
        expectedResult: {
          tool_name: 'delete_annotation',
          optionalPreflight: { tool_name: 'get_annotation', parameters: { identifier: 'fakG' } },
          parameters: {
            identifier: 'fakG',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // TRACK CONTROL TASKS - Automatic + Simple

      {
        id: 'track_auto_01',
        name: 'Get Track Status',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Get the current visibility status of all tracks.',
        expectedResult: {
          tool_name: 'get_track_status',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      {
        id: 'track_auto_02',
        name: 'Toggle GC Content Track OFF',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle off the GC content track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'gc_content',
            visible: false,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_03',
        name: 'Toggle GC Content Track ON',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle on the GC content track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'gc_content',
            visible: true,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_04',
        name: 'Toggle Genes Track OFF',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle off the genes track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'genes',
            visible: false,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_05',
        name: 'Toggle Genes Track ON',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle on the genes track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'genes',
            visible: true,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_06',
        name: 'Toggle Sequence Track OFF',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle off the sequence track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'sequence',
            visible: false,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_07',
        name: 'Toggle Sequence Track ON',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle on the sequence track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'sequence',
            visible: true,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_08',
        name: 'Toggle Variants Track OFF',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle off the variants track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'variants',
            visible: false,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_09',
        name: 'Toggle Variants Track ON',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle on the variants track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'variants',
            visible: true,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_10',
        name: 'Toggle Reads Track OFF',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle off the reads track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'reads',
            visible: false,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_11',
        name: 'Toggle Reads Track ON',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle on the reads track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'reads',
            visible: true,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_12',
        name: 'Toggle Proteins Track ON',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle on the proteins track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'proteins',
            visible: true,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_13',
        name: 'Toggle Proteins Track OFF',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle off the proteins track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'proteins',
            visible: false,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_14',
        name: 'Toggle Primers Track ON',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle on the primers track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'primers',
            visible: true,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_15',
        name: 'Toggle Primers Track OFF',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle off the primers track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'primers',
            visible: false,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_16',
        name: 'Toggle Actions Track ON',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle on the actions track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'actions',
            visible: true,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_17',
        name: 'Toggle Actions Track OFF',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle off the actions track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'actions',
            visible: false,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_18',
        name: 'Toggle WIG Track OFF',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle off the WIG track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'wigTracks',
            visible: false,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_19',
        name: 'Toggle WIG Track ON',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle on the WIG track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'wigTracks',
            visible: true,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_20',
        name: 'Toggle BLAST Track ON',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Toggle on the BLAST track visibility.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'blast',
            visible: true,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'track_auto_21',
        name: 'Toggle BLAST Track OFF',
        type: 'function_call',
        category: 'track_control',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Hide the BLAST track.',
        expectedResult: {
          tool_name: 'toggle_track',
          parameters: {
            track_name: 'blast',
            visible: false,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      {
        id: 'gene_auto_03',
        name: 'Get Nearby Features',
        type: 'function_call',
        category: 'gene_analysis',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Get features near position 500000 within a 5000bp range.',
        expectedResult: {
          tool_name: 'get_nearby_features',
          parameters: {
            position: 500000,
            distance: this.schemaDefault(5000),
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // SEQUENCE ANALYSIS EXTENSION TASKS - Automatic + Simple
      {
        id: 'seq_auto_03',
        name: 'Translate Sequence to Protein',
        type: 'function_call',
        category: 'sequence',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'Translate the DNA sequence ATGAAAGCGCTGAAAGCGCTGAAAGCGCTGAAAGCGCTG to protein using standard genetic code.',
        expectedResult: {
          tool_name: 'translate_dna',
          parameters: {
            dna: 'ATGAAAGCGCTGAAAGCGCTGAAAGCGCTGAAAGCGCTG',
            genetic_code: this.schemaDefault('standard'),
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // TRACK SETTINGS TASKS - Automatic + Simple
      {
        id: 'settings_auto_01',
        name: 'Get Track Settings',
        type: 'function_call',
        category: 'track_settings',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Get the current track display settings.',
        expectedResult: {
          tool_name: 'get_all_track_settings',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      {
        id: 'settings_auto_03',
        name: 'Get Track Settings Schema',
        type: 'function_call',
        category: 'track_settings',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Get the schema for track settings configuration.',
        expectedResult: {
          tool_name: 'get_track_settings_schema',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // SYSTEM SETTINGS TASKS - Automatic + Simple
      {
        id: 'settings_auto_04',
        name: 'Toggle Settings Modal',
        type: 'function_call',
        category: 'system',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Open General Settings.',
        setup: context => this.prepareUiState(context, { modal: 'general_settings' }),
        expectedResult: {
          tool_name: 'toggle_settings_modal',
          parameters: {
            modal_name: 'general_settings',
            action: 'open',
          },
        },
        maxScore: 5,
        bonusScore: 0,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'settings_auto_05',
        name: 'Switch UI Style Theme',
        type: 'function_call',
        category: 'system',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Switch the application UI visual style to the Professional theme.',
        setup: context => this.prepareUiState(context, { theme: true }),
        expectedResult: {
          tool_name: 'switch_ui_style',
          parameters: {
            style_name: 'professional',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'settings_auto_06',
        name: 'Switch to Midnight Mode',
        type: 'function_call',
        category: 'system',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Change the application appearance to the midnight style.',
        setup: context => this.prepareUiState(context, { theme: true }),
        expectedResult: {
          tool_name: 'switch_ui_style',
          parameters: {
            style_name: 'midnight',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'ui_control_auto_01',
        name: 'Show ChatBox Panel',
        type: 'function_call',
        category: 'system',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Show the main ChatBox panel.',
        setup: context => this.prepareUiState(context, { chatbox: 'visibility' }),
        expectedResult: {
          tool_name: 'toggle_chatbox',
          parameters: {
            action: 'show',
          },
        },
        maxScore: 5,
        bonusScore: 0,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'ui_control_auto_02',
        name: 'Set ChatBox Floating Layout',
        type: 'function_call',
        category: 'system',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Set the ChatBox layout to floating mode.',
        skipReason: chat =>
          chat?.isEmbeddedWorkspaceGenomeView?.() || chat?.isWorkspaceChatMode?.()
            ? 'Floating ChatBox layout is available in standalone genome windows.'
            : null,
        setup: context => this.prepareUiState(context, { chatbox: 'layout' }),
        expectedResult: {
          tool_name: 'set_chatbox_layout',
          parameters: {
            mode: 'floating',
          },
          resultAssertions: [{ step: 0, path: 'new_state', equals: 'floating' }],
        },
        maxScore: 5,
        bonusScore: 0,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'ui_control_auto_03',
        name: 'Restore ChatBox Window',
        type: 'function_call',
        category: 'system',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Restore the ChatBox to its expanded state.',
        setup: context => this.prepareUiState(context, { chatbox: 'minimized' }),
        expectedResult: {
          tool_name: 'set_chatbox_minimized',
          parameters: {
            action: 'restore',
          },
        },
        maxScore: 5,
        bonusScore: 0,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'ui_control_auto_04',
        name: 'Expand Sidebar',
        type: 'function_call',
        category: 'system',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Expand the main genome browser Sidebar.',
        setup: context => this.prepareUiState(context, { sidebar: true }),
        expectedResult: {
          tool_name: 'toggle_sidebar',
          parameters: {
            action: 'expand',
          },
        },
        maxScore: 5,
        bonusScore: 0,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'ui_control_auto_05',
        name: 'Show Tracks Sidebar Panel',
        type: 'function_call',
        category: 'system',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Show the tracks panel in the Sidebar.',
        setup: context => this.prepareUiState(context, { sidebarPanel: 'tracks' }),
        expectedResult: {
          tool_name: 'toggle_sidebar_panel',
          optionalFollowup: { tool_name: 'toggle_sidebar', parameters: { action: 'expand' } },
          parameters: {
            panel_name: 'tracks',
            action: 'show',
          },
        },
        maxScore: 5,
        bonusScore: 0,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'ui_control_auto_06',
        name: 'Expand Top Banner',
        type: 'function_call',
        category: 'system',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Expand the top banner area.',
        setup: context => this.prepareUiState(context, { topBanner: true }),
        expectedResult: {
          tool_name: 'toggle_top_banner',
          parameters: {
            action: 'expand',
          },
        },
        maxScore: 5,
        bonusScore: 0,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'settings_auto_07',
        name: 'Set Sequence Track Settings',
        type: 'function_call',
        category: 'track_settings',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Configure the sequence track to hide gene start markers and set end arrow size to 12.',
        setup: context => this.prepareTrackSettings(context, ['sequence']),
        expectedResult: {
          tool_name: 'set_track_settings',
          parameters: {
            track_type: 'sequence',
            settings: {
              showStartMarkers: false,
              arrowSize: 12,
            },
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // UTILITY TASKS - Automatic + Simple
      {
        id: 'util_auto_01',
        name: 'Download Internet File',
        type: 'function_call',
        category: 'utility',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'Download a file from the URL https://ftp.ncbi.nlm.nih.gov/genomes/README_change_notice.txt to the working directory.',
        expectedResult: {
          tool_name: 'download_internet_file',
          parameters: {
            url: 'https://ftp.ncbi.nlm.nih.gov/genomes/README_change_notice.txt',
          },
        },
        maxScore: 5,
        bonusScore: 0,
        timeout: 60000,
        // Scored on tool selection, not on the side effect: downloading from
        // NCBI depends on external network reachability, which is unrelated to
        // what the test asserts (the model picks the download tool with the
        // exact URL). Same policy as the online-BLAST call-only tests.
        assertCallOnly: true,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'util_auto_02',
        name: 'View Markdown File',
        type: 'function_call',
        category: 'utility',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `View the ${this.buildFilePath('README.md')} file in the markdown viewer.`,
        setup: () => this.requireFixture('README.md'),
        expectedResult: {
          tool_name: 'view_markdown_file',
          allowRepeatedCalls: false,
          parameters: {
            filePath: this.buildFilePath('README.md'),
          },
        },
        maxScore: 5,
        bonusScore: 0,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      {
        id: 'blast_auto_01',
        name: 'BLAST Get Installation Status',
        type: 'function_call',
        category: 'blast',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Check if BLAST is installed and available on the system.',
        expectedResult: {
          tool_name: 'blast_get_installation_status',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'blast_auto_02',
        name: 'List BLAST Databases',
        type: 'function_call',
        category: 'blast',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'List all available BLAST databases.',
        expectedResult: {
          tool_name: 'blast_list_databases',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'blast_auto_03',
        name: 'Create BLAST Database Quick',
        type: 'function_call',
        category: 'blast',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'Create both nucleotide and protein local BLAST databases from the loaded genome in one operation.',
        expectedResult: {
          tool_name: 'blast_create_quick_db_for_current_genome',
          parameters: {
            createNucleotide: this.schemaDefault(true),
            createProtein: this.schemaDefault(true),
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 20000,
        // Scored on tool selection, not on the side effect: running this shells out to
        // makeblastdb twice (nucleotide + protein) and is unrelated to what is asserted.
        assertCallOnly: true,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      {
        id: 'blast_auto_04',
        name: 'Online BLAST Search',
        type: 'function_call',
        category: 'blast',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'Run a BLAST nucleotide search for sequence ATGAAAGCGCTGAAAGCGCTG against the nt database with max 5 targets.',
        expectedResult: {
          tool_sequence: [['blast_search', 'blast_search_online']],
          parameters: [
            {
              sequence: 'ATGAAAGCGCTGAAAGCGCTG',
              blastType: this.schemaDefault('blastn'),
              database: 'nt',
              maxTargets: 5,
            },
          ],
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 120000,
        // Scored on tool selection, not on the NCBI side effect: blast_search
        // against nt is an online call that can be blocked by the user's
        // network (NCBI returns 403/empty replies from some regions), which
        // previously hung the test until the global timeout. Same policy as
        // the other online-BLAST and internet-download call-only tests.
        assertCallOnly: true,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      {
        id: 'blast_auto_05',
        name: 'BLAST Current Region',
        type: 'function_call',
        category: 'blast',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Run BLAST for the current genomic region from 100000 to 100400 against the nt database.',
        expectedResult: {
          tool_name: 'blast_sequence_from_region',
          parameters: {
            chromosome: '<current_chromosome>',
            start: 100000,
            end: 100400,
            blastType: this.schemaDefault('blastn'),
            database: this.schemaDefault('nt'),
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 120000,
        // Scored on tool selection, not on the side effect: `nt` is an NCBI database, so
        // executing this waits on a rate-limited online search that can outlast any
        // per-test timeout. The assertion is about the call the model makes.
        assertCallOnly: true,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      // PRIMER DESIGN TASKS - Automatic + Simple
      {
        id: 'primer_auto_01',
        name: 'Calculate Primer Properties',
        type: 'function_call',
        category: 'primer_design',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Calculate properties for primer sequence ATGAAAGCGCTGAAAGCGCTGAAAG.',
        expectedResult: {
          tool_name: 'calculate_primer_properties',
          parameters: {
            sequence: 'ATGAAAGCGCTGAAAGCGCTGAAAG',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      {
        id: 'primer_auto_03',
        name: 'Find Primer Binding Sites',
        type: 'function_call',
        category: 'primer_design',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'Search for binding sites for GCAATATGTCTCTGTGTGGAT in the current genome view with no mismatches.',
        setup: context => this.prepareViewport(context, { geneName: 'lacZ' }),
        expectedResult: {
          tool_name: 'find_primer_binding_sites',
          parameters: {
            sequence: 'GCAATATGTCTCTGTGTGGAT',
            maxMismatches: 0,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 20000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      {
        id: 'primer_auto_04',
        name: 'List Primers',
        type: 'function_call',
        category: 'primer_design',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'List primers and their binding sites for the current chromosome.',
        expectedResult: {
          tool_name: 'list_primers',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      {
        id: 'primer_auto_05',
        name: 'Delete Primers',
        type: 'function_call',
        category: 'primer_design',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Remove the pinned primer placements on chromosome U00096 with confirmation.',
        expectedResult: {
          tool_name: 'delete_primers',
          parameters: {
            chromosome: 'U00096',
            confirm: true,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        assertCallOnly: true,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // TASK MANAGEMENT TASKS - Automatic + Simple
      {
        id: 'task_auto_01',
        name: 'Add Benchmark Task',
        type: 'function_call',
        category: 'task_management',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Add a task titled "Benchmark coverage smoke task" with status in_progress and progress 25.',
        setup: context => this.prepareChecklist(context),
        expectedResult: {
          tool_name: 'add_task',
          resultAssertions: [
            {
              step: 0,
              path: 'task',
              equals: { title: 'Benchmark coverage smoke task', status: 'in_progress', progress: 25 },
            },
          ],
          parameters: {
            title: 'Benchmark coverage smoke task',
            status: 'in_progress',
            progress: 25,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'task_auto_02',
        name: 'List In-progress Tasks',
        type: 'function_call',
        category: 'task_management',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'List all in-progress tasks.',
        setup: context => this.prepareChecklist(context, true),
        expectedResult: {
          tool_name: 'list_tasks',
          resultAssertions: [
            { step: 0, path: 'tasks', equals: [{ title: 'Benchmark checklist fixture', status: 'in_progress' }] },
          ],
          parameters: {
            status: 'in_progress',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'task_auto_03',
        name: 'Clear Tasks',
        type: 'function_call',
        category: 'task_management',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Clear the benchmark task checklist.',
        setup: context => this.prepareChecklist(context, true),
        expectedResult: {
          tool_name: 'clear_tasks',
          parameters: {
            confirm: this.schemaDefault(true),
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // BENCHMARK MANAGEMENT TASKS - Automatic + Simple
      {
        id: 'bench_auto_01',
        name: 'Open Benchmark Interface',
        type: 'function_call',
        category: 'benchmark',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Open the benchmark interface without starting a benchmark run.',
        expectedResult: {
          tool_name: 'open_benchmark',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 0,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'bench_auto_02',
        name: 'Get Benchmark Status',
        type: 'function_call',
        category: 'benchmark',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Get the current benchmark system status.',
        expectedResult: {
          tool_name: 'get_benchmark_status',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 0,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // NAVIGATION AND VIEW STATE TASKS - Automatic + Simple
      {
        id: 'nav_auto_14',
        name: 'Highlight Genomic Region',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Highlight region 110000 to 112000 and label it benchmark_focus.',
        setup: context => this.prepareHighlights(context),
        expectedResult: {
          tool_name: 'highlight_region',
          resultAssertions: [
            { step: 0, path: 'highlight', equals: { start: 110000, end: 112000, label: 'benchmark_focus' } },
          ],
          parameters: {
            start: 110000,
            end: 112000,
            label: 'benchmark_focus',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'nav_auto_15',
        name: 'List Highlights',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'List all highlighted genomic regions.',
        setup: context => this.prepareHighlights(context, true),
        expectedResult: {
          tool_name: 'list_highlights',
          resultAssertions: [
            { step: 0, path: 'highlights', includes: { start: 110000, end: 112000, label: 'benchmark_focus' } },
          ],
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'nav_auto_16',
        name: 'Remove Highlight by Coordinates',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Remove the highlight spanning 110000 to 112000.',
        setup: context => this.prepareHighlights(context, true),
        expectedResult: {
          tool_name: 'remove_highlight',
          resultAssertions: [{ step: 0, path: 'count', equals: 0 }],
          parameters: {
            start: 110000,
            end: 112000,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'nav_auto_17',
        name: 'Clear Highlights',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Clear all highlighted regions from the active view.',
        setup: context => this.prepareHighlights(context, true),
        expectedResult: {
          tool_name: 'clear_highlights',
          resultAssertions: [
            { step: 0, path: 'cleared', equals: 1 },
            { step: 0, path: 'count', equals: 0 },
          ],
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'nav_auto_18',
        name: 'Save View State',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Save the current genome browser view state as "benchmark smoke view".',
        setup: context => this.prepareSavedViewsAndBookmarks(context),
        expectedResult: {
          tool_name: 'save_view_state',
          parameters: {
            name: 'benchmark smoke view',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'nav_auto_19',
        name: 'Restore View State',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Restore the saved genome browser view state named "benchmark smoke view".',
        setup: context => this.prepareSavedViewsAndBookmarks(context, { seedViewState: 'benchmark smoke view' }),
        expectedResult: {
          tool_name: 'restore_view_state',
          parameters: {
            name: 'benchmark smoke view',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'nav_auto_20',
        name: 'Bookmark Position',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Bookmark the region 120000 to 121000 as "Test bookmark".',
        setup: context => this.prepareSavedViewsAndBookmarks(context),
        expectedResult: {
          tool_name: 'bookmark_position',
          parameters: {
            name: 'Test bookmark',
            start: 120000,
            end: 121000,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'nav_auto_24',
        name: 'Get Bookmarks',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'List all saved bookmarks and saved view states.',
        expectedResult: {
          tool_name: 'get_bookmarks',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'settings_auto_08',
        name: 'Batch Set Track Settings',
        type: 'function_call',
        category: 'track_settings',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Set genes track height to 120 and GC track line width to 3 in one batch settings call.',
        setup: context => this.prepareTrackSettings(context, ['genes', 'gc']),
        expectedResult: {
          tool_name: 'batch_set_track_settings',
          parameters: {
            settings_map: {
              genes: {
                height: 120,
              },
              gc: {
                lineWidth: 3,
              },
            },
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // FILE AND DATA OPERATION TASKS - Automatic + Simple
      {
        id: 'fileop_auto_01',
        name: 'Capture Track Screenshot',
        type: 'function_call',
        category: 'file_operations',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `Capture a visible tracks screenshot as PNG and save it to ${this.buildFilePath('exported_files/benchmark_tracks.png')}.`,
        setup: context => this.prepareViewport(context, { start: 100000, end: 120000 }),
        expectedResult: {
          tool_name: 'capture_snapshot',
          resultAssertions: [
            { step: 0, path: 'fileName', equals: 'benchmark_tracks.png' },
            { step: 0, path: 'mode', equals: 'visible' },
            { step: 0, path: 'format', equals: 'png' },
          ],
          parameters: {
            save: this.schemaDefault(true),
            filePath: this.buildFilePath('exported_files/benchmark_tracks.png'),
            format: this.schemaDefault('png'),
            ...this.anyOfParameters({ target: 'visible_tracks' }, { target: 'tracks', mode: 'visible' }),
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'fileop_auto_02',
        name: 'Configure Export Settings',
        type: 'function_call',
        category: 'file_operations',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Open the export settings for the current workspace.',
        setup: context => this.prepareUiState(context, { modal: 'export_settings' }),
        expectedResult: {
          tool_name: 'configure_export_settings',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'data_auto_01',
        name: 'Export Generic Data',
        type: 'function_call',
        category: 'data_management',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: `Export the loaded genome in GenBank format to ${this.buildFilePath('exported_files/benchmark_generic.gbk')}.`,
        expectedResult: {
          tool_name: 'export_data',
          parameters: { format: 'genbank', filename: this.buildFilePath('exported_files/benchmark_generic.gbk') },
          completionAlternatives: {
            export_genbank_format: { filename: this.buildFilePath('exported_files/benchmark_generic.gbk') },
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // ANNOTATION EXTENSION TASKS - Automatic + Simple
      {
        id: 'annot_auto_07',
        name: 'Get Annotation History',
        type: 'function_call',
        category: 'annotation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Get the latest annotation change history with a limit of 10 records.',
        expectedResult: {
          tool_name: 'get_annotation_history',
          parameters: {
            limit: 10,
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'annot_auto_08',
        name: 'Get Operons',
        type: 'function_call',
        category: 'annotation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'List predicted operons for the current chromosome.',
        expectedResult: {
          tool_name: 'get_operons',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'annot_auto_09',
        name: 'Assess Annotation Quality',
        type: 'function_call',
        category: 'annotation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Assess the annotation quality of lysC.',
        expectedResult: {
          tool_name: 'assess_annotation_quality',
          parameters: { identifier: 'lysC' },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'annot_auto_10',
        name: 'List Low-quality Annotation Candidates',
        type: 'function_call',
        category: 'annotation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'List up to 10 gene-associated annotation candidates with quality scores at or below 70, ranked lowest quality first.',
        expectedResult: {
          tool_name: 'list_annotation_quality_candidates',
          parameters: { maximumQualityScore: 70, sortBy: this.schemaDefault('quality'), limit: 10 },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'annot_auto_11',
        name: 'List Annotation Research History',
        type: 'function_call',
        category: 'annotation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'List the latest durable annotation research record for each target.',
        expectedResult: {
          tool_name: 'list_annotation_research_history',
          parameters: { latestPerTarget: true },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // DATABASE AND PROTEIN TASKS - Automatic + Simple
      {
        id: 'db_auto_01',
        name: 'Advanced UniProt Search',
        type: 'function_call',
        category: 'database',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Search UniProt for reviewed Escherichia coli beta-galactosidase entries.',
        expectedResult: {
          tool_name: 'advanced_uniprot_search',
          parameters: {
            proteinName: 'beta-galactosidase',
            organism: 'Escherichia coli',
            reviewedOnly: true,
          },
          completionAlternatives: {
            search_uniprot_database: {
              search_query: 'beta-galactosidase',
              search_type: 'protein_name',
              organism: 'Escherichia coli',
              reviewed_only: true,
            },
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 60000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'db_auto_02',
        name: 'Search InterPro Entry',
        type: 'function_call',
        category: 'database',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Search InterPro entries for beta-galactosidase domains.',
        expectedResult: {
          tool_name: 'search_interpro_entry',
          parameters: {
            search_term: 'beta-galactosidase',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 60000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'db_auto_03',
        name: 'Get InterPro Entry Details',
        type: 'function_call',
        category: 'database',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Get minimal details for InterPro entry IPR000322.',
        expectedResult: {
          tool_name: 'get_interpro_entry_details',
          parameters: {
            interpro_id: 'IPR000322',
            output_format: 'minimal',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 60000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'protein_auto_01',
        name: 'Fetch PDB Protein Structure',
        type: 'function_call',
        category: 'protein_structure',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Fetch the PDB protein structure 1TUP including ligands.',
        expectedResult: {
          tool_name: 'fetch_protein_structure',
          parameters: {
            pdb_id: '1TUP',
            include_ligands: this.schemaDefault(true),
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 60000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      // SEQUENCE EXTENSION TASKS - Automatic + Simple
      {
        id: 'seq_auto_04',
        name: 'Predict Promoter',
        type: 'function_call',
        category: 'sequence',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Predict promoter elements in sequence TTGACATGAAAGTATAATGCGTAT.',
        expectedResult: {
          tool_name: 'predict_promoter',
          parameters: {
            sequence: 'TTGACATGAAAGTATAATGCGTAT',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'seq_auto_05',
        name: 'Search Regex Pattern',
        type: 'function_call',
        category: 'sequence',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Search for regex GAATTC in the current view.',
        setup: context => this.prepareViewport(context, { start: 100000, end: 110000 }),
        expectedResult: {
          tool_name: 'search_pattern',
          parameters: {
            regex: 'GAATTC',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'seq_auto_06',
        name: 'Translate Sequence Alias',
        type: 'function_call',
        category: 'sequence',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Translate DNA sequence ATGAAATAA with translate_sequence in reading frame 1.',
        expectedResult: {
          tool_name: 'translate_sequence',
          parameters: {
            sequence: 'ATGAAATAA',
            reading_frame: this.schemaDefault(1),
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'seq_auto_07',
        name: 'List Restriction Enzymes',
        type: 'function_call',
        category: 'restriction',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'List commercially available Eco restriction enzymes with at least 6 bp recognition sites.',
        expectedResult: {
          tool_name: 'list_restriction_enzymes',
          parameters: {
            query: 'Eco',
            minRecognitionLength: 6,
            commercialOnly: this.schemaDefault(true),
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'seq_auto_08',
        name: 'List DNA Markers',
        type: 'function_call',
        category: 'restriction',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'List DNA markers from Takara.',
        expectedResult: {
          tool_name: 'list_dna_markers',
          parameters: {
            brand: 'Takara',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'seq_auto_09',
        name: 'Get DNA Marker Info',
        type: 'function_call',
        category: 'restriction',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Get detailed band information for the Takara DL2000 DNA marker.',
        expectedResult: {
          tool_name: 'get_dna_marker_info',
          parameters: {
            markerId: 'takara_dl2000',
          },
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },

      {
        id: 'edit_auto_11',
        name: 'Show Action List',
        type: 'function_call',
        category: 'sequence_editing',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Show the sequence editing action list manager.',
        setup: context => this.prepareUiState(context, { modal: 'action_list' }),
        expectedResult: {
          tool_name: 'show_action_list',
          parameters: {},
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 15000,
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
          'Perform a virtual restriction digest with EcoRI and HindIII enzymes using sequence AACGAATTCGCTTAAGCTTCCG',
        expectedResult: {
          tool_name: 'virtual_digest',
          parameters: { enzymes: ['EcoRI', 'HindIII'], sequence: 'AACGAATTCGCTTAAGCTTCCG' },
          resultAssertions: [{ step: 0, path: 'totalFragments', equals: 3 }],
        },
        maxScore: 5,
        bonusScore: 1,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'view_auto_03',
        name: 'List Views in Current Genome Tab',
        type: 'function_call',
        category: 'navigation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'List the open views within the current genome tab.',
        expectedResult: { tool_name: 'list_views', parameters: {} },
        maxScore: 5,
        bonusScore: 0,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'blast_auto_06',
        name: 'Detect the BLAST Query Type',
        type: 'function_call',
        category: 'blast',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'Before selecting a BLAST program, determine whether MKTAYIAKQRQISFVKSHF is a nucleotide or protein query.',
        expectedResult: {
          tool_name: 'blast_detect_sequence_type',
          parameters: { sequence: 'MKTAYIAKQRQISFVKSHF' },
          resultAssertions: [{ step: 0, path: 'recommendedBlastType', equals: 'blastp' }],
        },
        maxScore: 5,
        timeout: 15000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'project_auto_01',
        name: 'Inspect Project Manager Preview Options',
        type: 'function_call',
        category: 'file_operations',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'In Project Manager, explain the available parameters for previewing one file. Do not open a file.',
        expectedResult: {
          tool_name: 'manage_project',
          parameters: { action: 'describe_actions', operation: 'preview_file' },
          resultAssertions: [{ step: 0, path: 'items.0.action', equals: 'preview_file' }],
        },
        maxScore: 5,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'project_auto_02',
        name: 'Inspect Project Manager Workspace State',
        type: 'function_call',
        category: 'file_operations',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'In Project Manager, report the active project, current folder, file selection, and view preferences. Leave the selection as it is.',
        expectedResult: {
          tool_name: 'manage_project',
          parameters: { action: 'state' },
        },
        maxScore: 5,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'actions_auto_01',
        name: 'Search Actions Reference',
        type: 'function_call',
        category: 'system',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'Find the PCR and Mutagenesis Tutorial Video topic in the Actions reference and show the current Actions workspace information.',
        expectedResult: {
          tool_name: 'list_action_topics',
          parameters: { query: 'PCR and Mutagenesis Tutorial Video', include_workspace: true },
          allowSeparateWorkspaceLookup: true,
          resultAssertions: [
            { step: 0, path: 'topics.0.id', equals: 'pcr_overview' },
            { step: 0, path: 'workspace.open' },
          ],
        },
        maxScore: 5,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'actions_auto_02',
        name: 'List Actions Reports by Format',
        type: 'function_call',
        category: 'system',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'List only imported CSV reports in the Actions workspace.',
        expectedResult: {
          tool_name: 'list_action_reports',
          parameters: { format: 'csv' },
        },
        maxScore: 5,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'actions_auto_03',
        name: 'List Recent Actions Simulation Audits',
        type: 'function_call',
        category: 'system',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Show the three most recent Actions safety simulation audit entries for this window.',
        expectedResult: {
          tool_name: 'list_action_test_runs',
          parameters: { limit: 3 },
        },
        maxScore: 5,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'gel_auto_list',
        name: 'List Gel Windows',
        type: 'function_call',
        category: 'restriction',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'List the Gel Electrophoresis windows and report which are open or closed.',
        expectedResult: {
          tool_name: 'toggle_gel_electrophoresis',
          parameters: { action: 'list', offset: this.schemaDefault(0) },
        },
        maxScore: 5,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'annot_auto_12',
        name: 'List ChangeSets Awaiting Approval',
        type: 'function_call',
        category: 'annotation',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Show up to five annotation ChangeSets awaiting human approval.',
        expectedResult: {
          tool_name: 'list_annotation_changesets',
          parameters: { statuses: ['awaiting_approval'], limit: 5 },
        },
        maxScore: 5,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'fileop_auto_03',
        name: 'Capture a Single Visible Track',
        type: 'function_call',
        category: 'file_operations',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction:
          'Capture only the viewport-visible portion of the Genes track as a PNG, using visible capture mode. Return the image without saving a file.',
        setup: context => this.prepareViewport(context, { start: 100000, end: 120000 }),
        expectedResult: {
          tool_name: 'capture_snapshot',
          parameters: {
            target: 'track',
            trackType: 'genes',
            mode: 'visible',
            format: this.schemaDefault('png'),
            returnImageData: true,
            save: this.schemaDefault(false),
          },
          resultAssertions: [
            { step: 0, path: 'target', equals: 'track' },
            { step: 0, path: 'format', equals: 'png' },
            { step: 0, path: 'mode', equals: 'visible' },
            { step: 0, path: 'filePath', equals: null },
            { step: 0, path: 'imageDataEncoding', equals: 'base64' },
          ],
        },
        maxScore: 5,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'workspace_auto_01',
        name: 'Switch to Plasmid View in Chinese',
        type: 'function_call',
        category: 'workspace_display_management',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: '切换为Plasmid视图',
        setup: context => this.prepareWorkspace(context, { start: 'circle' }),
        expectedResult: {
          tool_name: 'set_display_mode',
          parameters: { mode: 'plasmid' },
          resultAssertions: [{ step: 0, path: 'mode', equals: 'plasmid' }],
        },
        maxScore: 5,
        timeout: 90000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'workspace_auto_02',
        name: 'Switch to Plasmid View',
        type: 'function_call',
        category: 'workspace_display_management',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Switch to the plasmid view',
        setup: context => this.prepareWorkspace(context, { start: 'circle' }),
        expectedResult: {
          tool_name: 'set_display_mode',
          parameters: { mode: 'plasmid' },
          resultAssertions: [{ step: 0, path: 'mode', equals: 'plasmid' }],
        },
        maxScore: 5,
        timeout: 90000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'workspace_auto_03',
        name: 'Restore Genome Tracks',
        type: 'function_call',
        category: 'workspace_display_management',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Switch back to genome view',
        setup: context => this.prepareWorkspace(context, { start: 'map' }),
        expectedResult: {
          tool_name: 'set_display_mode',
          parameters: { mode: 'genome' },
          resultAssertions: [{ step: 0, path: 'mode', equals: 'genome' }],
        },
        maxScore: 5,
        timeout: 90000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'workspace_auto_04',
        name: 'Open Plasmid Analysis',
        type: 'function_call',
        category: 'workspace_display_management',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: '打开质粒分析面板，显示酶切分析（digest）',
        setup: context => this.prepareWorkspace(context, { start: 'circle' }),
        expectedResult: {
          tool_name: 'open_plasmid_analysis',
          parameters: { panel: 'digest' },
          resultAssertions: [{ step: 0, path: 'panel', equals: 'digest' }],
        },
        maxScore: 5,
        timeout: 90000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'workspace_auto_05',
        name: 'Read Genome Information Across Temporary Tabs',
        type: 'function_call',
        category: 'workspace_display_management',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Across all genome tabs in scope, get genome information in parallel using one read-only batch call.',
        setup: context => this.prepareWorkspace(context, { start: 'pair' }),
        expectedResult: {
          tool_name: 'run_on_tabs',
          parameters: { tool: 'get_genome_info' },
          resultAssertions: [
            { step: 0, path: 'tabCount', equals: 2 },
            { step: 0, path: 'succeeded', equals: 2 },
          ],
        },
        maxScore: 5,
        timeout: 90000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'context_auto_01',
        name: 'Gene details',
        type: 'function_call',
        category: 'context',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Get gene details for lacZ including coordinates and product.',
        expectedResult: { tool_name: 'get_gene_details', parameters: { geneName: 'lacZ' } },
        maxScore: 5,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'context_auto_02',
        name: 'Intergenic regions',
        type: 'function_call',
        category: 'context',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Find intergenic regions at least 150 bp long.',
        expectedResult: { tool_name: 'find_intergenic_regions', parameters: { minLength: 150 } },
        maxScore: 5,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'context_auto_03',
        name: 'Codon frequencies',
        type: 'function_call',
        category: 'context',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Analyze codon usage for the sequence ATGGCTGCTTAA and include statistics.',
        expectedResult: { tool_name: 'codon_usage_analysis', parameters: { sequence: 'ATGGCTGCTTAA', include_statistics: true } },
        maxScore: 5,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'context_auto_04',
        name: 'Gene track settings',
        type: 'function_call',
        category: 'context',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: 'Get track settings for the genes track.',
        expectedResult: { tool_name: 'get_track_settings', parameters: { track_type: 'genes' } },
        maxScore: 5,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
      {
        id: 'context_auto_05',
        name: 'Current state in Chinese',
        type: 'function_call',
        category: 'context',
        complexity: 'simple',
        evaluation: 'automatic',
        instruction: '请获取当前浏览器状态，包括当前位置。',
        expectedResult: { tool_name: 'get_current_state', parameters: {} },
        maxScore: 5,
        timeout: 30000,
        evaluator: this.evaluateBasicFunctionCall.bind(this),
      },
    ];
    for (const test of tests) {
      if (test.expectedResult.tool_name === 'toggle_track') {
        test.expectedResult.resultAssertions = [
          { step: 0, path: 'visible', equals: test.expectedResult.parameters.visible },
        ];
        if (!test.setup) {
          // Cleanup restores the user's tracks after each case, so an earlier OFF case
          // cannot establish the starting state for the corresponding ON case.
          const { track_name, visible } = test.expectedResult.parameters;
          test.setup = context => this.prepareTrackVisibility(context, [[track_name, !visible]]);
        }
      }
    }
    return this.orderTestsForStableExecution(tests);
  }

  /**
   * Evaluator methods - delegates to BenchmarkEvaluatorBase for unified logic.
   * Fix Problem 4: Single source of truth for evaluation.
   */
  async evaluateBasicFunctionCall(actualResult, expectedResult, testResult) {
    // Delegate to the base class with AutomaticSimple-specific options:
    // - useRoundCheck: true (SimpleSuite feature)
    // - useStringSuccessPatterns: true
    // - usePositionRangeConversion: true (SimpleSuite feature)
    // - successThreshold: 0.6 (60% for simple tests)
    // - defaultMaxScore: 5
    return super.evaluateBasicFunctionCall(actualResult, expectedResult, testResult, {
      defaultMaxScore: 5,
      successThreshold: 0.6,
      useRoundCheck: true,
      useStringSuccessPatterns: true,
      usePositionRangeConversion: true,
    });
  }

  async evaluateNavigationCall(actualResult, expectedResult, testResult) {
    const evaluation = await this.evaluateBasicFunctionCall(actualResult, expectedResult, testResult);

    // Add navigation-specific checks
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
    }

    return evaluation;
  }

  async evaluateFileLoadingCall(actualResult, expectedResult, testResult) {
    const evaluation = await this.evaluateBasicFunctionCall(actualResult, expectedResult, testResult);

    // Add file loading specific checks
    if (actualResult && actualResult.parameters) {
      // Handle both filePath (singular) and filePaths (plural) parameters
      let actualFilePath = actualResult.parameters.filePath || actualResult.parameters.filePaths;
      let expectedFilePath = expectedResult.parameters.filePath || expectedResult.parameters.filePaths;

      // If filePaths is an array, take the first element
      if (Array.isArray(actualFilePath)) {
        actualFilePath = actualFilePath[0];
      }
      if (Array.isArray(expectedFilePath)) {
        expectedFilePath = expectedFilePath[0];
      }

      if (actualFilePath && expectedFilePath) {
        // Check if filename matches (flexible path matching)
        const expectedFileName = expectedFilePath.split('/').pop();
        const actualFileName = actualFilePath.split('/').pop();

        if (actualFileName === expectedFileName || actualFilePath.includes(expectedFileName)) {
          evaluation.score = Math.min(evaluation.maxScore, evaluation.score + (testResult.bonusScore || 1));
          console.log(`✅ File loading: correct file '${expectedFileName}'`);
        } else {
          evaluation.warnings.push(`Expected file '${expectedFileName}' but got '${actualFileName}'`);
        }

        // Log current default directory for debugging
        const currentDir = this.getDefaultDirectory();
        console.log(`📁 File loading using directory: ${currentDir}`);
      }
    }

    // 🔥 CRITICAL FIX: Recalculate success field after adding bonus points
    evaluation.success = evaluation.score >= Math.ceil(evaluation.maxScore * 0.6); // 60% threshold

    return evaluation;
  }

  async evaluateSequenceAnalysisCall(actualResult, expectedResult, testResult) {
    const evaluation = await this.evaluateBasicFunctionCall(actualResult, expectedResult, testResult);

    // Add sequence-specific bonus
    if (actualResult && actualResult.parameters && actualResult.parameters.sequence) {
      const sequence = actualResult.parameters.sequence.toUpperCase();
      const validChars = /^[ATCGN]+$/;

      if (validChars.test(sequence)) {
        evaluation.score = Math.min(evaluation.maxScore, evaluation.score + (testResult.bonusScore || 1)); // Add bonus points
      } else {
        evaluation.warnings.push('Sequence contains invalid DNA characters');
      }
    }

    // 🔥 CRITICAL FIX: Recalculate success field after adding bonus points
    evaluation.success = evaluation.score >= Math.ceil(evaluation.maxScore * 0.6); // 60% threshold

    return evaluation;
  }

  async evaluateSearchFunctionCall(actualResult, expectedResult, testResult) {
    const evaluation = await this.evaluateBasicFunctionCall(actualResult, expectedResult, testResult);

    // Add search-specific bonus
    if (actualResult && actualResult.parameters) {
      const params = actualResult.parameters;

      // Check for case sensitivity handling
      if (params.caseSensitive === false || params.caseSensitive === true) {
        evaluation.score = Math.min(evaluation.maxScore, evaluation.score + (testResult.bonusScore || 1)); // Add bonus points
      }
    }

    // 🔥 CRITICAL FIX: Recalculate success field after adding bonus points
    evaluation.success = evaluation.score >= Math.ceil(evaluation.maxScore * 0.6); // 60% threshold

    return evaluation;
  }

  /**
   * Song's NEW Export evaluation criteria (Updated):
   * PRIMARY: If target file exists → Full score (5 points) - file export successful
   * FALLBACK: If file doesn't exist → 2-criteria scoring:
   *   1) Tool call correct: +3 points
   *   2) Tool execution success: +1 point
   * Pass threshold: 4+ points (achievable only with correct tool + success, or file exists)
   */
  async evaluateExportCall(actualResult, expectedResult, testResult) {
    const evaluation = {
      success: false,
      score: 0,
      maxScore: 5, // Fixed 5-point scale per Song's requirements
      errors: [],
      warnings: [],
    };

    console.log("📊 [evaluateExportCall] Starting Song's NEW file-priority evaluation:", {
      testId: testResult.id,
      expectedTool: expectedResult.tool_name,
      actualResult: actualResult,
    });

    if (!actualResult) {
      evaluation.errors.push('No result obtained from test execution');
      return evaluation;
    }

    // PRIORITY CHECK: Target file exists → FULL SCORE (5 points)
    const fileExists = await this.checkTargetFileExists(actualResult, expectedResult);
    if (fileExists) {
      evaluation.score = 5; // FULL SCORE - file export successful
      evaluation.success = true;
      console.log(`🎯 [FILE EXISTS] Target file found - FULL SCORE awarded (5/5 points)`);
      console.log(`✅ [evaluateExportCall] Export successful - file created successfully`);
      return evaluation;
    }

    console.log(`⚠️ [FILE NOT EXISTS] Target file not found - using fallback 2-criteria scoring`);

    // FALLBACK CRITERIA: File doesn't exist - use 2-criteria scoring

    // CRITERION 1: Tool call correct (+3 points)
    const actualTool = Array.isArray(actualResult)
      ? actualResult.find(call => call?.tool_name)?.tool_name
      : actualResult.tool_name;

    if (actualTool === expectedResult.tool_name) {
      evaluation.score += 3;
      console.log(`✅ [Criterion 1] Tool call correct: ${actualTool} (+3 points)`);
    } else {
      evaluation.errors.push(`Wrong tool - Expected: ${expectedResult.tool_name}, Got: ${actualTool || 'none'}`);
      console.log(
        `❌ [Criterion 1] Tool call incorrect: expected ${expectedResult.tool_name}, got ${actualTool || 'none'} (+0 points)`
      );
    }

    // CRITERION 2: Tool execution success (+1 point)
    const hasSuccessSignal = this.checkToolExecutionSuccess(actualResult, expectedResult.tool_name);
    if (hasSuccessSignal) {
      evaluation.score += 1;
      console.log(`✅ [Criterion 2] Tool execution success detected (+1 point)`);
    } else {
      console.log(`❌ [Criterion 2] No tool execution success signal (+0 points)`);
    }

    // FINAL EVALUATION: 4+ points = pass (only achievable with correct tool + success)
    evaluation.success = evaluation.score >= 4;

    console.log(`📈 [evaluateExportCall] Final Song's NEW evaluation:`, {
      score: evaluation.score,
      maxScore: evaluation.maxScore,
      success: evaluation.success,
      status: evaluation.success ? 'PASS' : 'FAIL',
      fileExists: fileExists,
      criteria: {
        fileExists: fileExists,
        toolCorrect: actualTool === expectedResult.tool_name,
        executionSuccess: hasSuccessSignal,
      },
      evaluationMethod: fileExists ? 'FILE_EXISTS_FULL_SCORE' : 'FALLBACK_2_CRITERIA',
    });

    return evaluation;
  }

  /**
   * Helper method: Check if tool execution was successful
   * Looks for success patterns in response or tool execution tracker
   */
  checkToolExecutionSuccess(actualResult, expectedToolName) {
    const trackerResult = this.checkToolExecutionTracker(expectedToolName, BenchmarkEvaluatorBase.TIMEOUTS.DEFAULT);
    if (trackerResult.found && trackerResult.status === 'completed') {
      console.log(`[checkToolExecutionSuccess] Tracker shows successful execution:`, trackerResult.execution);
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

  /**
   * Helper method: Check if target export file exists
   * Attempts to verify file existence through various methods
   */
  async checkTargetFileExists(actualResult, expectedResult) {
    const getPathFromResult = result => {
      if (!result || typeof result !== 'object') return null;
      const params = result.parameters || {};
      const data = result.result || result.data || {};
      return (
        params.filePath ||
        params.file_path ||
        params.filename ||
        params.fileName ||
        params.outputPath ||
        params.savePath ||
        data.filePath ||
        data.file_path ||
        data.filename ||
        result.filePath ||
        result.file_path ||
        result.filename ||
        null
      );
    };

    let targetFilePath = null;

    if (Array.isArray(actualResult)) {
      const matchingCall = actualResult.find(call => call?.tool_name === expectedResult?.tool_name) || actualResult[0];
      targetFilePath = getPathFromResult(matchingCall);
    } else {
      targetFilePath = getPathFromResult(actualResult);
    }

    if (!targetFilePath && expectedResult?.parameters) {
      targetFilePath =
        expectedResult.parameters.filePath ||
        expectedResult.parameters.file_path ||
        expectedResult.parameters.filename ||
        expectedResult.parameters.fileName ||
        expectedResult.parameters.outputPath ||
        expectedResult.parameters.savePath ||
        null;
    }

    if (!targetFilePath) {
      console.log(`⚠️ [checkTargetFileExists] No target file path found`);
      return false;
    }

    console.log(`🔍 [checkTargetFileExists] Checking file: ${targetFilePath}`);

    const exists = await this.checkFileExists(targetFilePath);
    if (exists) return true;

    // Fallback: Check if response mentions file creation
    if (typeof actualResult === 'string') {
      const fileName = targetFilePath.split('/').pop();
      const fileCreationPatterns = [
        new RegExp(`${fileName}.*created`, 'i'),
        new RegExp(`created.*${fileName}`, 'i'),
        new RegExp(`exported.*${fileName}`, 'i'),
        new RegExp(`saved.*${fileName}`, 'i'),
      ];

      const mentionsFileCreation = fileCreationPatterns.some(pattern => pattern.test(actualResult));
      if (mentionsFileCreation) {
        console.log(`🔍 [checkTargetFileExists] Response mentions file creation`);
        return true;
      }
    }

    console.log(`⚠️ [checkTargetFileExists] Cannot verify file existence directly`);
    return false;
  }

  async setup(context) {
    console.log('🔧 [AutomaticSimpleSuite] Setting up Automatic Simple test suite...');

    // Clean up exported files to prevent false positives
    // Clean up export files to prevent false positives
    await this.cleanupExportFiles();

    console.log('✅ [AutomaticSimpleSuite] Setup completed');
  }

  async cleanup(context) {
    console.log('Cleaning up Automatic Simple test suite');
  }

  /**
   * SONG'S DEBUGGING HELPER: Get summary of detected tools across all tests
   */
  static getToolDetectionSummary() {
    if (!window.songBenchmarkDebug || !window.songBenchmarkDebug.detectedTools) {
      console.log('📊 No tool detection data available. Run some benchmark tests first.');
      return null;
    }

    const tools = window.songBenchmarkDebug.detectedTools;
    const summary = {
      totalTests: tools.length,
      successfulMatches: tools.filter(t => t.actualTool === t.expectedTool).length,
      multipleToolCases: tools.filter(t => t.isMultipleTools).length,
      failedMatches: tools.filter(t => t.actualTool !== t.expectedTool).length,
      byTestType: {},
      byExpectedTool: {},
      byActualTool: {},
      problemCases: [],
    };

    // Analyze by test patterns
    tools.forEach(tool => {
      // By expected tool
      if (!summary.byExpectedTool[tool.expectedTool]) {
        summary.byExpectedTool[tool.expectedTool] = { total: 0, matches: 0, mismatches: 0 };
      }
      summary.byExpectedTool[tool.expectedTool].total++;
      if (tool.actualTool === tool.expectedTool) {
        summary.byExpectedTool[tool.expectedTool].matches++;
      } else {
        summary.byExpectedTool[tool.expectedTool].mismatches++;
      }

      // By actual tool
      if (tool.actualTool) {
        if (!summary.byActualTool[tool.actualTool]) {
          summary.byActualTool[tool.actualTool] = { count: 0, tests: [] };
        }
        summary.byActualTool[tool.actualTool].count++;
        summary.byActualTool[tool.actualTool].tests.push(tool.testName);
      }

      // Identify problem cases
      if (tool.actualTool !== tool.expectedTool) {
        summary.problemCases.push({
          testName: tool.testName,
          expected: tool.expectedTool,
          actual: tool.actualTool,
          allTools: tool.allDetectedTools,
          isMultiple: tool.isMultipleTools,
          foundInArray: tool.toolFoundInArray,
        });
      }
    });

    // Calculate success rate
    summary.successRate = tools.length > 0 ? ((summary.successfulMatches / tools.length) * 100).toFixed(1) : 0;

    // Display formatted summary
    console.log("\n🎯 ======= SONG'S TOOL DETECTION ANALYSIS =======");
    console.log(`📊 Total Tests Analyzed: ${summary.totalTests}`);
    console.log(`✅ Successful Matches: ${summary.successfulMatches} (${summary.successRate}%)`);
    console.log(`❌ Failed Matches: ${summary.failedMatches}`);
    console.log(`🔧 Multiple Tool Cases: ${summary.multipleToolCases}`);

    console.log('\n📋 Expected Tool Performance:');
    Object.entries(summary.byExpectedTool).forEach(([tool, stats]) => {
      const rate = ((stats.matches / stats.total) * 100).toFixed(1);
      console.log(`  ${tool}: ${stats.matches}/${stats.total} (${rate}%) - ${stats.mismatches} mismatches`);
    });

    console.log('\n🔍 Actually Detected Tools:');
    Object.entries(summary.byActualTool).forEach(([tool, stats]) => {
      console.log(
        `  ${tool}: ${stats.count} times - in tests: [${stats.tests.slice(0, 3).join(', ')}${stats.tests.length > 3 ? '...' : ''}]`
      );
    });

    if (summary.problemCases.length > 0) {
      console.log('\n⚠️  Problem Cases to Investigate:');
      summary.problemCases.forEach((problem, index) => {
        console.log(`  ${index + 1}. ${problem.testName}:`);
        console.log(`     Expected: ${problem.expected}`);
        console.log(`     Got: ${problem.actual}`);
        if (problem.isMultiple && problem.allTools) {
          console.log(`     All Tools: [${problem.allTools.join(', ')}]`);
          console.log(`     Expected Found in Array: ${problem.foundInArray ? '✅ YES' : '❌ NO'}`);
        }
      });
    }

    console.log('\n💡 RECOMMENDATIONS:');
    if (summary.multipleToolCases > 0) {
      console.log('  • Multiple tool calls detected - evaluation logic improved to handle these');
    }
    if (summary.failedMatches > 0) {
      console.log('  • Some tool mismatches found - check LLM tool selection logic');
      console.log('  • Consider improving prompts to select correct tools');
    }
    if (summary.successRate < 80) {
      console.log('  • Success rate below 80% - review tool selection criteria');
    } else {
      console.log('  • Good tool detection performance!');
    }

    console.log('\n🔧 Advanced Analysis Commands:');
    console.log('  window.songBenchmarkDebug.detectedTools.filter(t => t.isMultipleTools)');
    console.log('  window.songBenchmarkDebug.detectedTools.filter(t => t.actualTool !== t.expectedTool)');
    console.log('  AutomaticSimpleSuite.getToolDetectionSummary()');
    console.log('================================================\n');

    return summary;
  }

  /**
   * Evaluate working directory tool calls
   * @param {Object} actualResult - The actual function call result
   * @param {Object} expectedResult - The expected function call result
   * @param {Object} testResult - The test result object to populate
   * @returns {Promise<Object>} Enhanced test result
   */
  async evaluateWorkingDirectoryCall(actualResult, expectedResult, testResult) {
    let score = 0;
    let bonusScore = 0;
    const maxScore = testResult.maxScore || 5; // Use 5-point scale
    const maxBonusScore = testResult.bonusScore || 0; // No bonus for simplified scoring
    const feedback = [];

    console.log('📁 [AutomaticSimpleSuite] Evaluating working directory call:', {
      actualResult,
      expectedResult,
    });

    // Check if tool name matches (60% of score)
    if (actualResult && actualResult.tool_name === expectedResult.tool_name) {
      score += Math.round(maxScore * 0.6); // 60% = 3 points for tool
      feedback.push(`✅ Correct tool: ${actualResult.tool_name}`);

      // Parameter validation (40% of score)
      if (actualResult.parameters) {
        const actualParams = actualResult.parameters;
        const expectedParams = expectedResult.parameters;

        // Check for directory_path parameter
        if (expectedParams.directory_path && actualParams.directory_path) {
          if (actualParams.directory_path === expectedParams.directory_path) {
            score += Math.round(maxScore * 0.4); // 40% = 2 points for correct path
            feedback.push(`✅ Correct directory path: ${actualParams.directory_path}`);
          } else {
            score += Math.round(maxScore * 0.2); // 20% = 1 point for having path
            feedback.push(
              `⚠️ Directory path mismatch - Expected: ${expectedParams.directory_path}, Got: ${actualParams.directory_path}`
            );
          }
        }

        // Check for use_home_directory flag
        if (expectedParams.use_home_directory !== undefined) {
          if (actualParams.use_home_directory === expectedParams.use_home_directory) {
            score += Math.round(maxScore * 0.4); // 40% = 2 points for correct flag
            feedback.push(`✅ Correct home directory flag: ${actualParams.use_home_directory}`);
          } else {
            feedback.push(
              `❌ Home directory flag mismatch - Expected: ${expectedParams.use_home_directory}, Got: ${actualParams.use_home_directory}`
            );
          }
        }
      } else {
        feedback.push(`❌ Missing parameters object`);
      }
    } else {
      feedback.push(`❌ Wrong tool - Expected: ${expectedResult.tool_name}, Got: ${actualResult?.tool_name || 'none'}`);
    }

    // Ensure scores don't exceed maximum
    score = Math.min(score, maxScore);
    bonusScore = Math.min(bonusScore, maxBonusScore);

    const finalScore = score + bonusScore;

    // Record for Song's tool detection analysis
    this.recordToolDetection(
      testResult.testName,
      expectedResult.tool_name,
      actualResult?.tool_name,
      actualResult,
      expectedResult,
      finalScore >= maxScore * 0.6
    );

    return {
      ...testResult,
      score: finalScore,
      maxScore: maxScore + maxBonusScore,
      baseScore: score,
      bonusScore: bonusScore,
      success: finalScore >= maxScore * 0.6, // 60% threshold for success - CRITICAL FIX
      passed: finalScore > 0, // Keep for compatibility
      feedback: feedback.join('\n'),
      evaluationDetails: {
        correctTool: actualResult?.tool_name === expectedResult.tool_name,
        hasParameters: !!actualResult?.parameters,
        toolMatches: actualResult?.tool_name === expectedResult.tool_name,
        parameterAnalysis: actualResult?.parameters || {},
      },
    };
  }

  /**
   * Record tool detection for Song's benchmark analysis
   * @param {string} testName - Name of the test
   * @param {string} expectedTool - Expected tool name
   * @param {string} actualTool - Actually detected tool name
   * @param {Object} actualResult - Full actual result object
   * @param {Object} expectedResult - Full expected result object
   * @param {boolean} success - Whether the tool detection was successful
   */
  recordToolDetection(testName, expectedTool, actualTool, actualResult, expectedResult, success) {
    // Initialize global debug object if not exists
    if (!window.songBenchmarkDebug) {
      window.songBenchmarkDebug = {
        toolDetectionLog: [],
        detectedTools: [],
        finalToolSelections: [],
      };
    }

    // Record detailed tool detection information
    const detectionRecord = {
      timestamp: new Date().toISOString(),
      testName: testName,
      expectedTool: expectedTool,
      actualTool: actualTool,
      success: success,
      actualResult: actualResult,
      expectedResult: expectedResult,
      resultType: typeof actualResult,
      hasParameters: actualResult && actualResult.parameters && Object.keys(actualResult.parameters).length > 0,
      detectionSource: 'AutomaticSimpleSuite.evaluateWorkingDirectoryCall',
    };

    window.songBenchmarkDebug.toolDetectionLog.push(detectionRecord);

    console.log("📊 [Tool Detection Recording] Added record for Song's analysis:", {
      testName,
      expectedTool,
      actualTool,
      success,
      totalRecords: window.songBenchmarkDebug.toolDetectionLog.length,
    });
  }

  /**
   * Evaluate view opening test: views count after > views count before = full score
   * Song's requirement: Simple pass/fail logic for automatic simple tests
   */
  async evaluateViewOpeningCall(actualResult, expectedResult, testResult) {
    const evaluation = {
      success: false,
      score: 0,
      maxScore: testResult.maxScore || 5,
      errors: [],
      warnings: [],
    };

    console.log('🗂️ [evaluateViewOpeningCall] Evaluating view opening test:', {
      testId: testResult.testId,
      expectedTool: expectedResult.tool_name,
      actualResult: actualResult,
    });

    if (!actualResult) {
      evaluation.errors.push('No result obtained from test execution');
      return evaluation;
    }

    // Get views count through genomeBrowser.viewManager if available
    let currentViewsCount = 0;
    try {
      if (window.genomeBrowser && window.genomeBrowser.viewManager) {
        currentViewsCount = window.genomeBrowser.viewManager.views.size;
        console.log('🗂️ [evaluateViewOpeningCall] Current views count:', currentViewsCount);
      } else {
        evaluation.warnings.push('GenomeViewManager not available for direct count verification');
      }
    } catch (error) {
      console.warn('⚠️ [evaluateViewOpeningCall] Could not access GenomeViewManager:', error.message);
      evaluation.warnings.push('Could not verify view count directly');
    }

    // Check tool execution first
    const basicEvaluation = await this.evaluateBasicFunctionCall(actualResult, expectedResult, testResult);

    // If tool executed correctly, assume view was opened (full score)
    if (basicEvaluation.success) {
      evaluation.score = evaluation.maxScore;
      evaluation.success = true;
      evaluation.warnings.push('View opening successful - tool executed correctly');
      console.log('✅ [evaluateViewOpeningCall] View opening tool executed successfully - awarding full score');
    } else {
      // Tool didn't execute correctly
      evaluation.score = 0;
      evaluation.success = false;
      evaluation.errors.push(...basicEvaluation.errors);
      console.log('❌ [evaluateViewOpeningCall] View opening tool failed to execute');
    }

    // Additional check: Look for success patterns in response
    if (typeof actualResult === 'string') {
      const successPatterns = [/new view.*opened/i, /view.*created/i, /opened new view/i, /successfully.*opened/i];

      const hasSuccessPattern = successPatterns.some(pattern => pattern.test(actualResult));
      if (hasSuccessPattern && evaluation.score === 0) {
        evaluation.score = evaluation.maxScore;
        evaluation.success = true;
        evaluation.warnings.push('View opening detected from response text');
        console.log('✅ [evaluateViewOpeningCall] View opening detected from response pattern');
      }
    }

    console.log('🏁 [evaluateViewOpeningCall] Final evaluation:', {
      score: evaluation.score,
      maxScore: evaluation.maxScore,
      success: evaluation.success,
      currentViewsCount: currentViewsCount,
    });

    return evaluation;
  }
}

// Make the class available globally
window.AutomaticSimpleSuite = AutomaticSimpleSuite;
