import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ChatManager = require('../../src/renderer/modules/ChatManager');
const ChatBoxSettingsManager = require('../../src/renderer/modules/ChatBoxSettingsManager');
const ToolCallReview = require('../../src/renderer/modules/chat/services/ToolCallReview');
const RequestLanguage = require('../../src/renderer/modules/chat/services/RequestLanguage');
const RuntimeReceipt = require('../../src/renderer/modules/chat/services/RuntimeReceipt');
const WorkflowProgressView = require('../../src/renderer/modules/chat/services/WorkflowProgressView');
const ChatDebugReport = require('../../src/renderer/modules/chat/services/ChatDebugReport');
const effects = require('../../src/shared/tool-side-effects');
const CloningOperations = require('../../src/renderer/modules/CloningOperations');
const CloningStrategyPlanner = require('../../src/renderer/modules/cloning/CloningStrategyPlanner');
const ExperimentDesignEngine = require('../../src/renderer/modules/cloning/ExperimentDesignEngine');
const CloningService = require('../../src/renderer/modules/chat/services/CloningService');
const { createAgentLoopHarness, openAiToolCall } = require('../helpers/agent-loop-harness');

// Deterministic balanced DNA helper (free of homopolymers & target sites)
const makeDna = (length, seed = 101) => {
  let state = ((seed * 2654435761) % 2147483648) | 0 || 1;
  const bases = 'ACGT';
  let out = '';
  for (let i = 0; i < length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state |= 0;
    out += bases[(state >>> 7) % 4];
  }
  return out;
};

const makeCds = (codonCount, seed = 19, forbiddenMotifs = []) => {
  const safeCodons = [
    'GCT', 'GCC', 'GCA', 'GCG', 'CGT', 'CGC', 'AAC', 'GAT', 'GAC', 'TGC',
    'CAG', 'GAA', 'GAG', 'GGT', 'GGC', 'CAT', 'CAC', 'ATC', 'CTG', 'AAA',
    'AAG', 'TTC', 'CCG', 'CCA', 'AGC', 'TCT', 'ACC', 'ACG', 'TGG', 'TAC', 'GTG', 'GTT',
  ];
  let state = seed * 1103515245 + 12345;
  let seq = 'ATG';
  for (let i = 0; i < codonCount - 2; i++) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    let codon = safeCodons[(state >>> 16) % safeCodons.length];
    const trial = seq + codon;
    if (forbiddenMotifs.some(m => trial.slice(-12).includes(m))) {
      codon = safeCodons[((state >>> 16) + 7) % safeCodons.length];
    }
    seq += codon;
  }
  return seq + 'TAA';
};

const scrubSites = (seq, motifs) => {
  let out = seq;
  for (const m of motifs) {
    const rc = CloningOperations.reverseComplement(m);
    for (const pat of [m, rc]) {
      let idx = out.indexOf(pat);
      while (idx !== -1) {
        const replacement = pat[0] === 'A' ? 'C' : 'A';
        out = out.slice(0, idx) + replacement + out.slice(idx + 1);
        idx = out.indexOf(pat);
      }
    }
  }
  return out;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Review-free Autonomous Design permission route (design_auto)', () => {
  it('validates and persists design_auto in ChatBoxSettingsManager, RuntimeReceipt, WorkflowProgressView, and ChatDebugReport', async () => {
    expect(ChatBoxSettingsManager.isToolPermissionMode('design_auto')).toBe(true);
    const state = {};
    const config = {
      get: vi.fn((key, fallback) => state[key] ?? fallback),
      set: vi.fn(async (key, value) => {
        state[key] = value;
      }),
      saveConfig: vi.fn(async () => ({ success: true })),
    };
    const settings = new ChatBoxSettingsManager(config);
    await settings._initPromise;
    await settings.setToolPermissionMode('design_auto');
    expect(settings.getSetting('toolPermissionMode')).toBe('design_auto');

    const receipt = new RuntimeReceipt('turn-design', 'chatbox', 'design_auto').snapshot();
    expect(receipt.permissionMode).toBe('design_auto');

    const copyPanel = WorkflowProgressView.createCopyPanel(receipt);
    expect(copyPanel.textContent).toContain('Autonomous Design');

    const summary = ChatDebugReport.receiptText(receipt);
    expect(summary).toContain('Configured permission: design_auto');
  });

  it('allows non-destructive experiment design workflow tools without confirmation while keeping destructive tools gated', () => {
    const chat = Object.create(ChatManager.prototype);
    const designTools = [
      'run_experiment_design_workflow',
      'design_and_verify_cloning',
      'optimize_pcr_primers',
      'optimize_diagnostic_digest',
      'simulate_cloning',
      'verify_cloning_construct',
      'simulate_gel_electrophoresis',
      'open_construct_in_tab',
      'export_cloning_protocol',
      'save_primer',
      'write_markdown_file',
      'add_task',
      'update_task',
    ];
    const gatedTools = [
      'delete_primers',
      'execute_actions',
      'apply_annotation_changeset',
      'delete_annotation',
      'save_view_state',
      'close_genome_tab',
    ];
    chat.builtInToolsMap = new Set([...designTools, ...gatedTools, 'manage_project']);
    chat.chatBoxSettingsManager = { getSetting: () => 'design_auto' };

    for (const tool_name of designTools) {
      expect(effects.isAutonomousDesignWorkflowCall(tool_name, {}), tool_name).toBe(true);
      expect(chat.getChatToolPermission({ tool_name, parameters: {} }), tool_name).toBe('allow');
    }
    for (const tool_name of gatedTools) {
      expect(effects.isAutonomousDesignWorkflowCall(tool_name, {}), tool_name).toBe(false);
      expect(chat.getChatToolPermission({ tool_name, parameters: {} }), tool_name).toBe('ask');
    }
    // Unknown tool stays gated
    expect(chat.getChatToolPermission({ tool_name: 'unregistered_design_tool', parameters: {} })).toBe('ask');
    // targetViewId override stays gated
    expect(chat.getChatToolPermission({ tool_name: 'design_primers', parameters: { targetViewId: 'v2' } })).toBe('ask');

    // Additive project design records are allowed; destructive & manual review sign-off stay gated
    for (const action of ['list_files', 'create_experiment', 'revise_experiment', 'save_primer', 'save_primer_pair', 'save_construct']) {
      expect(chat.getChatToolPermission({ tool_name: 'manage_project', parameters: { action } }), action).toBe('allow');
    }
    for (const action of [
      'delete_file',
      'remove_files',
      'delete_project',
      'delete_folder',
      'delete_primer',
      'delete_construct',
      'submit_experiment_review',
      'batch_rename',
      'move_files',
    ]) {
      expect(chat.getChatToolPermission({ tool_name: 'manage_project', parameters: { action } }), action).toBe('ask');
    }

    // Unattended turns and delegated peers NEVER receive review-free elevation
    chat.isUnattendedTurn = () => true;
    expect(chat.getChatToolPermission({ tool_name: 'run_experiment_design_workflow', parameters: {} })).toBe('ask');
    chat.isUnattendedTurn = () => false;
    chat.peerRequest = { delegated: true };
    chat.canRunDelegatedTool = () => false;
    expect(chat.getChatToolPermission({ tool_name: 'run_experiment_design_workflow', parameters: {} })).toBe('block');
  });

  it('skips intent-confirmation popups for design tools in design_auto while still honoring ask-before-apply and negative phrasing', async () => {
    const wfCall = { tool_name: 'run_experiment_design_workflow', parameters: { experimentType: 'pcr', geneName: 'lacZ' } };
    const cm = Object.create(ChatManager.prototype);
    cm.chatBoxSettingsManager = { getSetting: (_k, fb) => (_k === 'toolPermissionMode' ? 'design_auto' : fb) };
    cm.builtInToolsMap = new Map([
      ['run_experiment_design_workflow', {}],
      ['save_view_state', {}],
    ]);
    cm.services = { intent: { analyzeResponse: () => ({ toolCalls: [wfCall] }) } };
    cm.llmConfigManager = { classifyToolIntent: vi.fn().mockResolvedValue([]) };

    const analyzed = ToolCallReview.analyzeProviderResponse(cm, 'stub', '优化一下引物并跑胶出报告');
    const modelIntent = await ToolCallReview.getModelIntent(cm, RequestLanguage, '优化一下引物并跑胶出报告', analyzed, {
      selection: { providerKey: 'local', model: 'm' },
      signal: new AbortController().signal,
      cache: new Map(),
    });
    // Should not waste an LLM intent classifier call on autonomous design workflow tools
    expect(cm.llmConfigManager.classifyToolIntent).not.toHaveBeenCalled();

    const normal = cm.analyzeLLMResponse('stub', '优化一下引物并跑胶出报告', { analyzed, modelIntent });
    expect(normal.toolCalls).toHaveLength(1);
    expect(normal.toolCalls[0].confirmIntent).toBeUndefined();

    // Explicit ask-before-apply still enforces user confirmation
    const explicitAsk = cm.analyzeLLMResponse('stub', '优化引物，执行前确认。', { analyzed, modelIntent });
    expect(explicitAsk.toolCalls).toHaveLength(1);
    expect(explicitAsk.toolCalls[0].confirmIntent).toBe(true);

    // Negative requests still suppress execution
    const negative = cm.analyzeLLMResponse('stub', '不要运行实验设计工作流', { analyzed, modelIntent });
    expect(negative.toolCalls).toEqual([]);

    // Informational questions still suppress execution
    const question = cm.analyzeLLMResponse('stub', 'What does run_experiment_design_workflow do?', { analyzed, modelIntent });
    expect(question.toolCalls).toEqual([]);
  });

  it('runs a multi-step autonomous design workflow end-to-end with zero approval dialogs in design_auto, while still prompting on destructive actions', async () => {
    const approveSpy = vi.fn().mockResolvedValue(false);
    const harness = createAgentLoopHarness({
      config: { 'chatboxSettings.toolPermissionMode': 'design_auto' },
      advertisedTools: ['run_experiment_design_workflow', 'export_cloning_protocol', 'manage_project'],
      responses: [
        openAiToolCall('run_experiment_design_workflow', { experimentType: 'pcr', geneName: 'lacZ' }),
        openAiToolCall('manage_project', { action: 'create_experiment', projectId: 'p1', title: 'lacZ PCR', category: 'pcr' }),
        'Autonomous PCR design completed and logged.',
      ],
      tools: {
        run_experiment_design_workflow: () => ({ success: true, constructId: 'cst_pcr1', status: 'pass' }),
        manage_project: () => ({ success: true, experimentId: 'exp_1', experimentVersion: 1 }),
      },
      approveActions: approveSpy,
    });
    harness.chatManager.builtInToolsMap = new Set([
      'run_experiment_design_workflow',
      'export_cloning_protocol',
      'manage_project',
    ]);

    const reply = await harness.send('Autonomously design, optimize, and execute PCR for lacZ and save experiment record.');
    expect(reply).toContain('Autonomous PCR design completed');
    expect(approveSpy).not.toHaveBeenCalled();
    expect(harness.toolCalls.map(c => c.tool_name)).toEqual(['run_experiment_design_workflow', 'manage_project']);

    // Destructive actions in the same design_auto mode MUST still request approval
    const destructiveApprove = vi.fn().mockResolvedValue(false);
    const gatedHarness = createAgentLoopHarness({
      config: { 'chatboxSettings.toolPermissionMode': 'design_auto' },
      advertisedTools: ['delete_primers'],
      responses: [openAiToolCall('delete_primers', { chromosome: 'chr1' })],
      tools: { delete_primers: () => ({ success: true }) },
      approveActions: destructiveApprove,
    });
    gatedHarness.chatManager.builtInToolsMap = new Set(['delete_primers']);
    const gatedReply = await gatedHarness.send('Delete all primers on chr1.');
    expect(destructiveApprove).toHaveBeenCalledTimes(1);
    expect(gatedHarness.toolCalls).toEqual([]);
    expect(gatedReply).toMatch(/Approval was not given|not run/i);
  });
});

describe('ExperimentDesignEngine.optimizePcrPrimers (Closed-Loop PCR Optimization)', () => {
  it('detects competing off-target amplicons on a duplicated template and refines into unique flanking regions', () => {
    // Build a target gene whose 5' end starts with a 180 bp duplicated sequence present elsewhere on the template.
    // Unique upstream/downstream flanks + internal unique sequence let closed-loop refinement avoid the repeat.
    const repeatBlock = makeDna(180, 303);
    const uniqueLeft = makeDna(220, 404);
    const uniqueMid = makeDna(480, 505);
    const uniqueRight = makeDna(220, 606);
    const spacer = makeDna(600, 707);

    // Target region starts with repeatBlock then uniqueMid + uniqueRight;
    // Full template carries a second copy of repeatBlock + partial reverse-end duplicate so primers inside repeatBlock off-target.
    const targetSeq = uniqueLeft + repeatBlock + uniqueMid + uniqueRight;
    const fullTemplate = makeDna(300, 111) + targetSeq + spacer + repeatBlock + makeDna(300, 222);

    const result = ExperimentDesignEngine.optimizePcrPrimers({
      targetSequence: targetSeq,
      targetName: 'dupGene',
      template: { name: 'chr1', sequence: fullTemplate, topology: 'linear', features: [] },
      assayType: 'pcr',
      minProductSize: 400,
      maxProductSize: 1000,
      maxIterations: 5,
      strictSpecificity: true,
    });

    expect(result.success).toBe(true);
    expect(result.verification.passed).toBe(true);
    expect(result.pcrProduct.offTargetAmplicons.length).toBe(0);
    expect(result.pcrProduct.selfPrimingAmplicons.length).toBe(0);
    expect(result.totalIterations).toBeGreaterThanOrEqual(1);
    expect(result.verification.checks).toHaveLength(4);
    expect(result.recommendedTaC).toBeGreaterThan(40);
  });

  it('enforces qPCR amplicon size bounds and respects excluded primer sequences', () => {
    const seq = makeDna(900, 808);
    const first = ExperimentDesignEngine.optimizePcrPrimers({
      targetSequence: seq,
      targetName: 'qpcrTarget',
      assayType: 'qpcr',
      maxIterations: 4,
    });
    expect(first.success).toBe(true);
    expect(first.pcrProduct.sequence.length).toBeGreaterThanOrEqual(75);
    expect(first.pcrProduct.sequence.length).toBeLessThanOrEqual(200);
    expect(first.recommendedLadder).toBe('100bp');

    // Excluding the first winning forward primer produces a distinct verified alternative
    const second = ExperimentDesignEngine.optimizePcrPrimers({
      targetSequence: seq,
      targetName: 'qpcrTarget',
      assayType: 'qpcr',
      excludeSequences: [first.pair.forward.sequence],
      maxIterations: 4,
    });
    expect(second.success).toBe(true);
    expect(second.pair.forward.sequence).not.toBe(first.pair.forward.sequence);
  });
});

describe('ExperimentDesignEngine.optimizeDiagnosticDigest', () => {
  it('optimizes enzyme panel and agarose gel percentage to distinguish construct vs empty vector and inverted orientation', () => {
    const motifs = ['GAATTC', 'GGATCC', 'AAGCTT', 'CTCGAG', 'CTGCAG', 'GGTACC', 'GAGCTC', 'GTCGAC', 'GATATC', 'CAGCTG'];
    const vecLeft = scrubSites(makeDna(900, 11), motifs);
    const vecRight = scrubSites(makeDna(1500, 12), motifs);
    // Vector has unique EcoRI at 901 and HindIII at 1200+
    const emptyVector = vecLeft + 'GAATTC' + scrubSites(makeDna(300, 13), motifs) + 'AAGCTT' + vecRight;

    // Asymmetric insert with an internal BamHI site near the 20% mark (creates distinct bands when inverted!)
    const insert =
      scrubSites(makeDna(220, 14), motifs) +
      'GGATCC' +
      scrubSites(makeDna(780, 15), motifs);

    const insertStart = vecLeft.length + 7; // right after EcoRI
    const constructSeq = emptyVector.slice(0, insertStart - 1) + insert + emptyVector.slice(insertStart - 1);
    const insertEnd = insertStart + insert.length - 1;

    const opt = ExperimentDesignEngine.optimizeDiagnosticDigest({
      construct: {
        name: 'pTest_Recombinant',
        sequence: constructSeq,
        topology: 'circular',
        insertInterval: { start: insertStart, end: insertEnd },
      },
      reference: { name: 'pTest_Empty', sequence: emptyVector, topology: 'circular' },
      checkInvertedOrientation: true,
      maxEnzymes: 2,
    });

    expect(opt.success).toBe(true);
    expect(opt.checkedInvertedOrientation).toBe(true);
    expect(opt.recommended).toBeTruthy();
    expect(opt.recommended.resolvable).toBe(true);
    expect(opt.recommended.distinguishesFromEmptyVector).toBe(true);
    expect(opt.recommended.distinguishesOrientation).toBe(true);
    expect(opt.lanes.length).toBe(3); // Construct, Empty Vector, Inverted
    expect(opt.topOptions.length).toBeGreaterThanOrEqual(1);
  });
});

describe('ExperimentDesignEngine.runWorkflow (End-to-End Autonomous Execution Route)', () => {
  const forbidden = ['GAATTC', 'CTCGAG', 'GGATCC', 'AAGCTT', 'GGTCTC', 'CGTCTC', 'GAAGAC'];
  const vectorSeq =
    scrubSites(makeDna(750, 41), forbidden) +
    'GAATTC' +
    'ATGCTAGCTAGC' +
    'CTCGAG' +
    'TACGTACGTACG' +
    'GGATCC' +
    'CGTACGTACGTA' +
    'AAGCTT' +
    scrubSites(makeDna(750, 42), forbidden);

  it('infers all six experiment types cleanly', () => {
    expect(ExperimentDesignEngine.inferExperimentType({ vector: { sequence: 'A' }, insert: { sequence: 'T' } })).toBe('cloning');
    expect(ExperimentDesignEngine.inferExperimentType({ vector: { sequence: 'A' }, parts: [{ sequence: 'T' }, { sequence: 'C' }] })).toBe('multi_part_cloning');
    expect(ExperimentDesignEngine.inferExperimentType({ vector: { sequence: 'A' }, aaMutation: 'K42A' })).toBe('mutagenesis');
    expect(ExperimentDesignEngine.inferExperimentType({ vector: { sequence: 'A' }, spacerSequence: 'G'.repeat(20) })).toBe('oligo_annealing');
    expect(ExperimentDesignEngine.inferExperimentType({ geneName: 'lacZ' })).toBe('pcr');
    expect(ExperimentDesignEngine.inferExperimentType({ constructId: 'cst_1', referenceFilePath: '/tmp/v.gb' })).toBe('diagnostic_digest');
    expect(() => ExperimentDesignEngine.inferExperimentType({})).toThrow(/Unable to infer/);
  });

  it('executes full cloning design -> closed-loop repair -> diagnostic digest optimization -> gel -> report -> additive project record (without review sign-off)', async () => {
    const cleanCds = makeCds(110, 51, forbidden);
    // Inject internal EcoRI site while requesting EcoRI + XhoI so ClosedLoopRefiner repairs automatically
    const insertWithEcoRI = cleanCds.slice(0, 90) + 'GAATTC' + cleanCds.slice(96);
    const expectedProtein = CloningStrategyPlanner.translateDNA(insertWithEcoRI, 0).replace(/\*$/, '');

    const manageProject = vi.fn(async input => {
      if (input.action === 'save_primer') return { success: true, primer: { id: `pr_${input.name}` } };
      if (input.action === 'save_construct') return { success: true, construct: { id: 'con_1' } };
      if (input.action === 'create_experiment') {
        return { success: true, experimentId: 'exp_auto_1', experimentVersion: 1, status: 'Unreviewed' };
      }
      return { success: true };
    });
    const simulateGel = vi.fn(async () => ({ success: true, gelWindowId: 'gel-auto-1' }));

    const mockChat = {
      hasAutonomousDesignRoute: () => true,
      getBoundProjectId: () => 'proj_bio',
      manageProject,
      services: {
        gel: { simulateGelElectrophoresis: simulateGel },
      },
    };
    const cloningService = new CloningService({}, mockChat);

    const res = await cloningService.runExperimentDesignWorkflow({
      experimentType: 'auto',
      vector: {
        name: 'pAutoVec',
        sequence: vectorSeq,
        topology: 'circular',
        features: [{ type: 'rep_origin', name: 'ColE1', start: 50, end: 400, strand: 1 }],
      },
      insert: { name: 'ecoGene', sequence: insertWithEcoRI },
      method: 'restriction_insertion',
      enzymes: ['EcoRI', 'XhoI'],
      expectedProtein,
      executeOpenTab: false,
      recordToProject: true,
    });

    expect(res.success).toBe(true);
    expect(res.experimentType).toBe('cloning');
    expect(res.executionRoute).toBe('autonomous_review_free');
    expect(res.evidenceBoundary).toBe('in_silico_computation');
    expect(res.constructId).toMatch(/^cst_/);
    expect(res.optimization.repaired).toBe(true);
    expect(res.verification.passed).toBe(true);
    expect(res.diagnosticDigest).toBeTruthy();
    expect(simulateGel).toHaveBeenCalledTimes(1);
    expect(res.deliverables.gelSimulation.simulated).toBe(true);
    expect(res.deliverables.report.success).toBe(true);
    expect(res.deliverables.projectRecord.experimentRecord).toMatchObject({
      experimentId: 'exp_auto_1',
      experimentVersion: 1,
      status: 'Unreviewed',
    });
    // Must NEVER auto-submit or self-approve manual reviews
    expect(manageProject.mock.calls.some(([arg]) => arg.action === 'submit_experiment_review')).toBe(false);
    expect(res.stages.map(s => s.stage)).toEqual(
      expect.arrayContaining([
        'plan',
        'design_and_optimize',
        'diagnostic_digest_optimization',
        'gel_simulation',
        'export_report',
        'project_record',
      ])
    );
  });

  it('executes full autonomous PCR workflow with artifact persistence, gel rendering, and report generation', async () => {
    const seq = makeDna(800, 909);
    const simulateGel = vi.fn(async () => ({ success: true, gelWindowId: 'gel-pcr-1' }));
    const mockChat = {
      hasAutonomousDesignRoute: () => true,
      services: { gel: { simulateGelElectrophoresis: simulateGel } },
    };
    const cloningService = new CloningService({}, mockChat);

    const res = await cloningService.runExperimentDesignWorkflow({
      experimentType: 'pcr',
      targetSequence: seq,
      name: 'lacZ_fragment',
      assayType: 'pcr',
      executeOpenTab: false,
    });

    expect(res.success).toBe(true);
    expect(res.experimentType).toBe('pcr');
    expect(res.constructId).toMatch(/^cst_/);
    expect(res.constructTopology).toBe('linear');
    expect(res.primers.forward.sequence.length).toBeGreaterThanOrEqual(18);
    expect(res.primers.reverse.sequence.length).toBeGreaterThanOrEqual(18);
    expect(res.verification.passed).toBe(true);
    expect(res.deliverables.gelSimulation.simulated).toBe(true);
    expect(res.deliverables.report.success).toBe(true);
    expect(cloningService.store.get(res.constructId)).toBeTruthy();
  });

  it('executes autonomous diagnostic_digest workflow against an existing stored construct', async () => {
    const cloningService = new CloningService({}, { hasAutonomousDesignRoute: () => true });
    const stored = cloningService.store.save({
      name: 'pDiagTest',
      sequence: vectorSeq,
      topology: 'circular',
      operation: 'restriction_insertion',
    });

    const res = await cloningService.runExperimentDesignWorkflow({
      experimentType: 'diagnostic_digest',
      constructId: stored.constructId,
      executeGel: false,
      executeOpenTab: false,
      executeExportReport: false,
    });

    expect(res.success).toBe(true);
    expect(res.experimentType).toBe('diagnostic_digest');
    expect(res.diagnosticDigest).toBeTruthy();
    expect(res.diagnosticDigest.enzymes.length).toBeGreaterThanOrEqual(1);
    expect(res.diagnosticDigest.constructBandsBp.length).toBeGreaterThanOrEqual(1);
  });

  it('persists all primers on construct tab and satisfies executeSavePrimers=true for multi-part In-Fusion cloning with PCR vector linearization', async () => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const CloningOperations = require('../../src/renderer/modules/CloningOperations');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codexomics-mp-wf-'));
    const genomesDir = path.join(tmpDir, 'genomes');
    fs.mkdirSync(genomesDir, { recursive: true });
    const vecPath = path.join(genomesDir, 'PBR322.gb');
    fs.writeFileSync(
      vecPath,
      CloningOperations.toGenBank({
        name: 'PBR322',
        sequence: vectorSeq,
        topology: 'circular',
        features: [{ type: 'rep_origin', name: 'ColE1', start: 50, end: 400, strand: 1 }],
      })
    );

    const partA = makeCds(120, 71, forbidden);
    const partB = makeCds(110, 83, forbidden);
    const savedPrimerCalls = [];
    const writtenFiles = [];
    const prevIpc = globalThis.window?.ipcRenderer;
    const prevApi = globalThis.window?.electronAPI;
    const prevProjectArtifacts = globalThis.window?.ProjectArtifacts;
    globalThis.window = globalThis.window || {};
    globalThis.window.ProjectArtifacts = { versionedBase: (stem, id) => `${stem}__${id}` };
    globalThis.window.ipcRenderer = {
      invoke: async channel => {
        if (channel === 'window-tabs:list') return { tabs: [] };
        return { success: true };
      },
      send: () => {},
    };
    globalThis.window.electronAPI = {
      writeNewFile: async (filePath, content) => {
        writtenFiles.push({ filePath, length: content.length });
        return { success: true, filePath };
      },
      openMarkdownViewer: async () => ({ success: true, documentId: 42 }),
    };

    try {
      const simulateGel = vi.fn(async () => ({ success: true, gelWindowId: 'gel-mp-1' }));
      const mockChat = {
        hasAutonomousDesignRoute: () => true,
        createGenomeTab: async ({ filePath }) => ({
          success: true,
          windowId: 'win-construct-1',
          filePath,
          genomeName: filePath.split('/').pop(),
        }),
        executeToolViaWorkspaceGateway: async (toolName, toolParams) => {
          if (toolName === 'save_primer') {
            savedPrimerCalls.push(toolParams);
            return { result: { success: true, savedName: toolParams.name } };
          }
          return { result: { success: true } };
        },
        services: { gel: { simulateGelElectrophoresis: simulateGel } },
      };
      const cloningService = new CloningService({}, mockChat);

      const res = await cloningService.runExperimentDesignWorkflow({
        experimentType: 'multi_part_cloning',
        vectorFilePath: vecPath,
        parts: [
          { name: 'thrA', sequence: partA },
          { name: 'lysC', sequence: partB },
        ],
        method: 'in_fusion',
        vectorPreparation: 'pcr',
        name: 'pBR322-thrA-lysC_In-Fusion',
        executeGel: true,
        executeOpenTab: true,
        executeSavePrimers: true,
        executeExportReport: true,
        openSourceFiles: false,
      });

      expect(res.success).toBe(true);
      expect(res.missingDeliveries).toEqual([]);
      expect(res.deliverables.constructTab.success).toBe(true);
      expect(res.deliverables.constructTab.savedPrimerCount).toBe(6);
      expect(res.deliverables.savedPrimers).toHaveLength(6);
      expect(res.deliverables.savedPrimers.every(p => p.success && p.target === 'construct_tab')).toBe(true);
      // Chromosome name must match the 16-char GenBank LOCUS written by CloningOperations.toGenBank
      expect(savedPrimerCalls).toHaveLength(6);
      expect(savedPrimerCalls.every(c => c.chromosome === 'pBR322-thrA-lysC')).toBe(true);
      expect(res.stages.find(s => s.stage === 'save_primers')?.status).toBe('completed');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      globalThis.window.ipcRenderer = prevIpc;
      globalThis.window.electronAPI = prevApi;
      globalThis.window.ProjectArtifacts = prevProjectArtifacts;
    }
  });

  it('reports DELIVERY_INCOMPLETE when a primer fails to save on the construct tab', async () => {
    const cleanCds = makeCds(110, 61, forbidden);
    const prevIpc = globalThis.window?.ipcRenderer;
    const prevApi = globalThis.window?.electronAPI;
    globalThis.window = globalThis.window || {};
    globalThis.window.ipcRenderer = {
      invoke: async channel => (channel === 'window-tabs:list' ? { tabs: [] } : { success: true }),
      send: () => {},
    };
    globalThis.window.electronAPI = {
      writeFile: async filePath => ({ success: true, filePath }),
      createTempFile: async fileName => ({ success: true, filePath: `/tmp/${fileName}` }),
      openMarkdownViewer: async () => ({ success: true, documentId: 43 }),
    };

    try {
      let saveCalls = 0;
      const mockChat = {
        hasAutonomousDesignRoute: () => true,
        createGenomeTab: async ({ filePath }) => ({
          success: true,
          windowId: 'win-fail-primer',
          filePath,
          chromosome: 'pFailTest',
        }),
        executeToolViaWorkspaceGateway: async toolName => {
          if (toolName === 'save_primer') {
            saveCalls++;
            if (saveCalls === 2) return { result: { success: false, error: 'disk error' } };
            return { result: { success: true } };
          }
          return { result: { success: true } };
        },
        services: { gel: { simulateGelElectrophoresis: async () => ({ success: true, gelWindowId: 'g1' }) } },
      };
      const cloningService = new CloningService({}, mockChat);

      const res = await cloningService.runExperimentDesignWorkflow({
        experimentType: 'cloning',
        vector: {
          name: 'pFailTest',
          sequence: vectorSeq,
          topology: 'circular',
          features: [{ type: 'rep_origin', name: 'ColE1', start: 50, end: 400, strand: 1 }],
        },
        insert: { name: 'insA', sequence: cleanCds },
        method: 'nebuilder',
        executeGel: false,
        executeOpenTab: true,
        executeSavePrimers: true,
        executeExportReport: false,
        openSourceFiles: false,
      });

      expect(res.success).toBe(false);
      expect(res.errorCode).toBe('DELIVERY_INCOMPLETE');
      expect(res.missingDeliveries).toEqual(['saved_primers']);
      expect(res.deliverables.savedPrimers.some(p => p.success === false)).toBe(true);
    } finally {
      globalThis.window.ipcRenderer = prevIpc;
      globalThis.window.electronAPI = prevApi;
    }
  });

  it('saves cloning primers to local primerManager when executeOpenTab=false and flags missing when no store is available', async () => {
    const cleanCds = makeCds(110, 67, forbidden);
    const added = [];
    const appWithPrimerMgr = {
      primerManager: {
        addPrimer: async entry => {
          added.push(entry);
          return { savedName: entry.name, primer: entry };
        },
      },
    };
    const svcWithMgr = new CloningService(appWithPrimerMgr, { hasAutonomousDesignRoute: () => true });
    const okRes = await svcWithMgr.runExperimentDesignWorkflow({
      experimentType: 'cloning',
      vector: {
        name: 'pLibVec',
        sequence: vectorSeq,
        topology: 'circular',
        features: [{ type: 'rep_origin', name: 'ColE1', start: 50, end: 400, strand: 1 }],
      },
      insert: { name: 'libGene', sequence: cleanCds },
      method: 'nebuilder',
      executeGel: false,
      executeOpenTab: false,
      executeSavePrimers: true,
      executeExportReport: false,
    });
    expect(okRes.success).toBe(true);
    expect(okRes.deliverables.savedPrimers).toHaveLength(2);
    expect(okRes.deliverables.savedPrimers.every(p => p.success && p.target === 'primer_library')).toBe(true);
    expect(added).toHaveLength(2);

    const svcWithoutMgr = new CloningService({}, { hasAutonomousDesignRoute: () => true });
    const missingRes = await svcWithoutMgr.runExperimentDesignWorkflow({
      experimentType: 'cloning',
      vector: {
        name: 'pNoLibVec',
        sequence: vectorSeq,
        topology: 'circular',
        features: [{ type: 'rep_origin', name: 'ColE1', start: 50, end: 400, strand: 1 }],
      },
      insert: { name: 'noLibGene', sequence: cleanCds },
      method: 'nebuilder',
      executeGel: false,
      executeOpenTab: false,
      executeSavePrimers: true,
      executeExportReport: false,
    });
    expect(missingRes.success).toBe(false);
    expect(missingRes.errorCode).toBe('DELIVERY_INCOMPLETE');
    expect(missingRes.missingDeliveries).toEqual(['saved_primers']);
  });

  it('satisfies executeSavePrimers=true for file/sequence-based PCR via construct tab and ignores it for diagnostic_digest', async () => {
    const seq = makeDna(800, 913);
    const prevIpc = globalThis.window?.ipcRenderer;
    const prevApi = globalThis.window?.electronAPI;
    globalThis.window = globalThis.window || {};
    globalThis.window.ipcRenderer = {
      invoke: async channel => (channel === 'window-tabs:list' ? { tabs: [] } : { success: true }),
      send: () => {},
    };
    globalThis.window.electronAPI = {
      writeFile: async filePath => ({ success: true, filePath }),
      createTempFile: async fileName => ({ success: true, filePath: `/tmp/${fileName}` }),
    };

    try {
      const mockChat = {
        hasAutonomousDesignRoute: () => true,
        createGenomeTab: async ({ filePath }) => ({
          success: true,
          windowId: 'win-pcr-1',
          filePath,
          chromosome: 'pcr_target_PCR',
        }),
        executeToolViaWorkspaceGateway: async (_toolName, toolParams) => ({
          result: { success: true, savedName: toolParams.name },
        }),
        services: {},
      };
      const cloningService = new CloningService({}, mockChat);
      const pcrRes = await cloningService.runExperimentDesignWorkflow({
        experimentType: 'pcr',
        targetSequence: seq,
        name: 'pcr_target_PCR',
        executeGel: false,
        executeOpenTab: true,
        executeSavePrimers: true,
        executeExportReport: false,
        openSourceFiles: false,
      });
      expect(pcrRes.success).toBe(true);
      expect(pcrRes.deliverables.savedPrimers).toHaveLength(2);
      expect(pcrRes.deliverables.savedPrimers.every(p => p.success && p.target === 'construct_tab')).toBe(true);

      const stored = cloningService.store.save({
        name: 'pDiagOnly',
        sequence: vectorSeq,
        topology: 'circular',
        operation: 'restriction_insertion',
      });
      const diagRes = await cloningService.runExperimentDesignWorkflow({
        experimentType: 'diagnostic_digest',
        constructId: stored.constructId,
        executeGel: false,
        executeOpenTab: false,
        executeSavePrimers: true,
        executeExportReport: false,
      });
      expect(diagRes.success).toBe(true);
      expect(diagRes.missingDeliveries).toEqual([]);
    } finally {
      globalThis.window.ipcRenderer = prevIpc;
      globalThis.window.electronAPI = prevApi;
    }
  });

  it('propagates loaded chromosome name through loadGenomeFile and createGenomeTab', async () => {
    require('../../src/renderer/modules/chat/services/FileOperationService');
    const FileOperationService = window.FileOperationService;
    const ChatWindowCommands = require('../../src/renderer/modules/chat/services/ChatWindowCommands');

    const mockApp = {
      currentGenomeName: 'pBR322-thrA-lysC.gbk',
      currentChromosome: 'pBR322-thrA-lysC',
      genomeLoadId: 'load_1',
      fileManager: { loadFile: async () => ({ success: true }) },
    };
    const fileSvc = new FileOperationService(mockApp, {});
    fileSvc.validateFilePath = async () => {};
    const loadRes = await fileSvc.loadGenomeFile({ filePath: '/proj/plasmids/pBR322-thrA-lysC.gbk' });
    expect(loadRes.success).toBe(true);
    expect(loadRes.chromosome).toBe('pBR322-thrA-lysC');

    const prevIpc = globalThis.window?.ipcRenderer;
    globalThis.window = globalThis.window || {};
    globalThis.window.ipcRenderer = {
      invoke: async channel => (channel === 'window-tabs:new-tab' ? { success: true, windowId: 'win_chr' } : { success: true }),
    };
    try {
      const tabRes = await ChatWindowCommands.createGenomeTab(
        {
          executeToolViaWorkspaceGateway: async () => ({ result: loadRes }),
        },
        { filePath: '/proj/plasmids/pBR322-thrA-lysC.gbk' }
      );
      expect(tabRes.success).toBe(true);
      expect(tabRes.chromosome).toBe('pBR322-thrA-lysC');
    } finally {
      globalThis.window.ipcRenderer = prevIpc;
    }
  });
});

describe('Autonomous Experiment Design Logic & Optimization Upgrades (Phase 1-3)', () => {
  const ClosedLoopRefiner = require('../../src/renderer/modules/cloning/ClosedLoopRefiner');
  const CloningProtocolGenerator = require('../../src/renderer/modules/cloning/CloningProtocolGenerator');
  const CloningVerificationEngine = require('../../src/renderer/modules/cloning/CloningVerificationEngine');

  const ggForbidden = ['GGTCTC', 'CGTCTC', 'GAAGAC', 'GCTCTTC', 'CACCTGC', 'GAATTC', 'CTCGAG'];
  const cleanVec = scrubSites(makeDna(1600, 71), ggForbidden);
  const cleanIns = makeCds(110, 73, ggForbidden);

  it('supports all 5 Golden Gate Type IIS enzymes (BsaI, BsmBI, BbsI, SapI, PaqCI) with exact spacer and overhang geometry', () => {
    for (const enz of ['BsaI', 'BsmBI', 'BbsI', 'SapI', 'PaqCI']) {
      const res = ClosedLoopRefiner.run({
        vector: { name: 'pGGVec', sequence: cleanVec, topology: 'circular' },
        insert: { name: 'ggGene', sequence: cleanIns },
        method: 'golden_gate',
        ggEnzyme: enz,
        allowStrategyFallback: false,
        maxIterations: 3,
      });
      expect(res.success, `${enz} single-insert GG`).toBe(true);
      expect(res.verification.passed, `${enz} verification`).toBe(true);
      expect(res.construct.residualSiteCount, `${enz} residual sites`).toBe(0);
    }

    // Multi-part with 3-bp SapI and 2-bp-spacer BbsI also succeeds and generates verification primers
    const part2 = makeCds(95, 79, ggForbidden);
    for (const enz of ['BbsI', 'SapI', 'PaqCI']) {
      const mp = ClosedLoopRefiner.runMultiPart({
        vector: { name: 'pGGMulti', sequence: cleanVec, topology: 'circular' },
        parts: [
          { name: 'geneA', sequence: cleanIns },
          { name: 'geneB', sequence: part2 },
        ],
        method: 'golden_gate',
        ggEnzyme: enz,
        allowStrategyFallback: false,
        maxIterations: 3,
      });
      expect(mp.success, `${enz} multi-part GG`).toBe(true);
      expect(mp.verificationPrimers).toBeTruthy();
      expect(mp.verificationPrimers.colonyPcrPairs.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('protects non-coding promoters from codon domestication in multi-part Golden Gate and switches Type IIS enzyme instead', () => {
    const promoterSeq = scrubSites(makeDna(90, 81), ggForbidden) + 'GGTCTC' + scrubSites(makeDna(90, 82), ggForbidden);
    const mp = ClosedLoopRefiner.runMultiPart({
      vector: { name: 'pMultiProt', sequence: cleanVec, topology: 'circular' },
      parts: [
        {
          name: 'pT7_promoter',
          sequence: promoterSeq,
          features: [{ type: 'promoter', name: 'T7', start: 1, end: promoterSeq.length, strand: 1 }],
        },
        {
          name: 'gfp',
          sequence: cleanIns,
          features: [{ type: 'CDS', name: 'gfp', start: 1, end: cleanIns.length, strand: 1 }],
        },
      ],
      method: 'golden_gate',
      ggEnzyme: 'BsaI',
      allowDomestication: true,
      allowStrategyFallback: false,
      maxIterations: 4,
    });

    expect(mp.success).toBe(true);
    expect(mp.domestication).toEqual([]);
    expect(mp.ggEnzyme).not.toBe('BsaI');
    expect(mp.construct.sequence).toContain(promoterSeq);
  });

  it('automatically enables inverse PCR vector linearization when vectorPreparation="auto" and vector lacks unique cutters', () => {
    const commonSites = CloningStrategyPlanner.COMMON_CLONING_ENZYMES.map(
      n => CloningOperations.enzymeDatabase().get(n)?.recognition
    ).filter(Boolean);
    const noCutterVec = scrubSites(makeDna(1800, 91), commonSites);
    const ins = makeCds(110, 93, commonSites);

    const res = ClosedLoopRefiner.run({
      vector: { name: 'pNoMCS', sequence: noCutterVec, topology: 'circular' },
      insert: { name: 'insertGene', sequence: ins },
      method: 'auto',
      vectorPreparation: 'auto',
    });

    expect(res.success).toBe(true);
    expect(res.vectorPreparation).toBe('pcr');
    expect(res.vectorPrimers?.forward?.sequence).toBeTruthy();
    expect(res.vectorPrimers?.reverse?.sequence).toBeTruthy();
    expect(res.vectorPcr?.length).toBeGreaterThan(1000);
  });

  it('supports automatic CDS discovery, QuikChange complementary_overlapping SDM primers, Gate 2 plasmid audit, and silent screening sites', () => {
    // Non-repetitive CDS with Lys (AAA) at codon 12
    const baseCds = makeCds(80, 107, []);
    const cds = baseCds.slice(0, 33) + 'AAA' + baseCds.slice(36);
    const plasmid = makeDna(600, 105) + cds + makeDna(600, 106);

    const quikChangeProtocol = {
      mutagenesis: {
        id: 'agilent_quikchange_lightning',
        name: 'Agilent QuikChange Lightning',
        designConstraints: {
          primerStyle: 'complementary_overlapping',
          primer: { minAnnealingLength: 25, maxAnnealingLength: 45, targetTmC: 78, maxTmDiffC: 3 },
        },
      },
    };

    // Omit cdsStart/cdsEnd — must auto-discover from annotated CDS feature
    const res = ClosedLoopRefiner.runMutagenesis({
      template: {
        name: 'pMutAuto',
        sequence: plasmid,
        topology: 'circular',
        features: [{ type: 'CDS', name: 'targetGene', start: 601, end: 600 + cds.length, strand: 1 }],
      },
      mutationSpec: { aaMutation: 'K12A' },
      protocols: quikChangeProtocol,
      enableSilentScreeningSite: true,
    });

    expect(res.success).toBe(true);
    expect(res.exactMutantMatch).toBe(true);
    expect(res.primerStyle).toBe('complementary_overlapping');
    expect(res.construct.mode).toBe('overlapping');
    expect(res.primers.forward.length).toBeGreaterThanOrEqual(25);
    expect(res.primers.forward.length).toBeLessThanOrEqual(45);
    expect(res.mutation.cdsName).toBe('targetGene');
    const g2 = res.verification.checks.find(c => c.gate === 'G2_pcr_specificity');
    expect(g2.status).toBe('pass');
  });

  it('renders real domestication codons, iteration actionsTaken, and Pareto strategy comparison in workflow receipts and reports', async () => {
    const forbidden2 = ['GAATTC', 'CTCGAG', 'GGATCC', 'AAGCTT', 'GGTCTC', 'CGTCTC', 'GAAGAC'];
    const v2 =
      scrubSites(makeDna(750, 121), forbidden2) +
      'GAATTC' +
      'ATGCTAGCTAGC' +
      'CTCGAG' +
      'TACGTACGTACG' +
      'GGATCC' +
      'CGTACGTACGTA' +
      'AAGCTT' +
      scrubSites(makeDna(750, 122), forbidden2);
    const insWithSite = makeCds(110, 123, forbidden2);
    const siteInjected = insWithSite.slice(0, 90) + 'GAATTC' + insWithSite.slice(96);

    const svc = new CloningService({}, { hasAutonomousDesignRoute: () => true });
    const wf = await svc.runExperimentDesignWorkflow({
      experimentType: 'cloning',
      vector: { name: 'pPareto', sequence: v2, topology: 'circular' },
      insert: { name: 'paretoGene', sequence: siteInjected },
      method: 'auto',
      multiStrategyRanking: true,
      executeGel: false,
      executeOpenTab: false,
      saveReportToFile: false,
    });

    expect(wf.success).toBe(true);
    expect(wf.optimization.actionsTaken.length).toBeGreaterThan(0);
    expect(wf.optimization.outcome).toBeTruthy();
    expect(Array.isArray(wf.optimization.candidateComparison)).toBe(true);
    expect(wf.optimization.candidateComparison.length).toBeGreaterThanOrEqual(2);

    // Verify ProtocolGenerator renders domestication codons (never ? -> ?) and actionsTaken
    const dom = CloningStrategyPlanner.domesticateSequence('ATGGCTGCTGAATTCGCTGCTTAA', ['EcoRI']);
    const rec = svc.store.get(wf.constructId);
    rec.metadata.domestication = dom.mutations;
    const report = CloningProtocolGenerator.generate({ construct: rec, method: rec.operation });
    expect(report.markdown).toContain('### Multi-Strategy Pareto Comparison');
    expect(report.markdown).toContain(`\`${dom.mutations[0].oldCodon}\` → \`${dom.mutations[0].newCodon}\``);
    expect(report.markdown).not.toContain('`?` → `?`');
    expect(report.markdown).toContain(wf.optimization.actionsTaken[0]);
  });

  it('flags CRISPR Pol III TTTT risk, does not mark first-pass 5-G as repaired, and supports auto-PAM spacer discovery', () => {
    const bbsVec =
      scrubSites(makeDna(700, 131), ['GAAGAC']) +
      'GAAGACACCGG' +
      'ATGCTAGCTAGC' +
      'AAACAGTCTTC' +
      scrubSites(makeDna(700, 132), ['GAAGAC']);

    const polyTRes = ClosedLoopRefiner.runOligoAnnealing({
      vector: { name: 'pU6', sequence: bbsVec, topology: 'circular' },
      spacerSequence: 'ACGTTTTTGCTAGCTAGCTA',
      enzymes: ['BbsI'],
      prependGForU6: true,
    });
    expect(polyTRes.prependedG).toBe(true);
    expect(polyTRes.repaired).toBe(false);
    expect(polyTRes.verification.diagnostics.some(d => d.code === 'POL3_TERMINATOR_RISK')).toBe(true);

    const autoRes = ClosedLoopRefiner.runOligoAnnealing({
      vector: { name: 'pU6', sequence: bbsVec, topology: 'circular' },
      targetSequence: cleanIns,
      enzymes: ['BbsI'],
      prependGForU6: true,
    });
    expect(autoRes.success).toBe(true);
    expect(autoRes.discoveredSpacers?.length).toBeGreaterThanOrEqual(1);
  });

  it('expands short (<150 bp) PCR targets using parent template coordinates and supports Gate 6 reconciliation', () => {
    const fullTemplate = makeDna(900, 141);
    const shortExon = fullTemplate.slice(400, 480); // 80 bp < 150 bp
    const pcr = ExperimentDesignEngine.optimizePcrPrimers({
      targetSequence: shortExon,
      targetName: 'shortExon',
      template: { name: 'chr1', sequence: fullTemplate, topology: 'linear' },
      targetCoordinates: { start: 401, end: 480 },
      maxIterations: 4,
    });
    expect(pcr.success).toBe(true);
    expect(pcr.expandedShortTarget).toBe(true);
    expect(pcr.pcrProduct.sequence).toContain(shortExon);

    // Gate 6 reconciliation promotes stale G6 warn -> pass when Stage 3 finds a clean digest
    const staleVerification = {
      status: 'warn',
      passed: true,
      failCount: 0,
      warnCount: 1,
      passCount: 5,
      notEvaluatedCount: 0,
      notApplicableCount: 0,
      penaltyScore: 10,
      checks: [
        { gate: 'G1_structure_and_frame', status: 'pass' },
        { gate: 'G6_diagnostic_gel', status: 'warn', summary: 'old warn' },
      ],
      diagnostics: [{ gate: 'G6_diagnostic_gel', code: 'DIAGNOSTIC_BANDS_UNRESOLVABLE', severity: 'warn' }],
    };
    const reconciled = CloningVerificationEngine.reconcileDiagnosticDigestGate(
      staleVerification,
      { enzymes: ['EcoRI', 'HindIII'], gelPercentage: 1.0, constructBandsBp: [3200, 1400], resolvable: true, distinguishesFromEmptyVector: true },
      true
    );
    expect(reconciled.status).toBe('pass');
    expect(reconciled.warnCount).toBe(0);
    expect(reconciled.checks.find(c => c.gate === 'G6_diagnostic_gel').status).toBe('pass');
  });

  it('supports AbortSignal cancellation, progress telemetry, resumeDeliverablesOnly, baseConstructId follow-up, and batch targets[] workflow', async () => {
    const svc = new CloningService({}, { hasAutonomousDesignRoute: () => true });

    // 1. AbortSignal cancels cleanly before work starts
    const aborted = new AbortController();
    aborted.abort(new Error('User cancelled'));
    await expect(
      svc.runExperimentDesignWorkflow({
        experimentType: 'pcr',
        targetSequence: makeDna(600, 151),
        signal: aborted.signal,
      })
    ).rejects.toThrow();

    // 2. Progress telemetry + resumeDeliverablesOnly + baseConstructId follow-up
    const progressEvents = [];
    const first = await svc.runExperimentDesignWorkflow({
      experimentType: 'pcr',
      targetSequence: makeDna(700, 152),
      name: 'gene_v1',
      executeGel: false,
      executeOpenTab: false,
      executeExportReport: false,
      onProgress: ev => progressEvents.push(ev),
    });
    expect(first.success).toBe(true);
    expect(progressEvents.length).toBeGreaterThan(0);

    const resumed = await svc.runExperimentDesignWorkflow({
      constructId: first.constructId,
      resumeDeliverablesOnly: true,
      executeGel: false,
      executeOpenTab: false,
      saveReportToFile: false,
    });
    expect(resumed.success).toBe(true);
    expect(resumed.stages[0].stage).toBe('resume_from_artifact');
    expect(resumed.deliverables.report.success).toBe(true);

    const refined = await svc.runExperimentDesignWorkflow({
      baseConstructId: first.constructId,
      targetSequence: makeDna(700, 152),
      targetTm: 63,
      executeGel: false,
      executeOpenTab: false,
      executeExportReport: false,
    });
    expect(refined.success).toBe(true);
    expect(refined.deltaFromBase?.baseConstructId).toBe(first.constructId);
    expect(svc.store.get(refined.constructId).parentIds).toContain(first.constructId);

    // 3. Batch targets[] workflow shares vector and produces deduplicated 96-well oligo CSV
    const batch = await svc.runExperimentDesignWorkflow({
      experimentType: 'cloning',
      vector: { name: 'pBatchVec', sequence: cleanVec, topology: 'circular' },
      method: 'nebuilder',
      targets: [
        { name: 'batch_g1', insert: { name: 'g1', sequence: cleanIns } },
        { name: 'batch_g2', insert: { name: 'g2', sequence: makeCds(95, 155, ggForbidden) } },
      ],
      executeOpenTab: false,
      executeExportReport: false,
    });
    expect(batch.success).toBe(true);
    expect(batch.experimentType).toBe('batch');
    expect(batch.passedCount).toBe(2);
    expect(batch.uniqueOligoCount).toBeGreaterThanOrEqual(4);
    expect(batch.combinedOligoSheetCsv).toContain('Well,PrimerName,Sequence_5to3');

    // 4. Self-contained workflow & design tool calls do not require a genome windowId in multi-tab mode,
    //    whereas implicit active-tab calls still require windowId.
    expect(
      effects.requiresWindowTarget('run_experiment_design_workflow', {
        vectorFilePath: '/proj/pBR322.gb',
        insertFilePath: '/proj/ECOLI.gbk',
        insertGeneName: 'lacZ',
      })
    ).toBe(false);
    expect(
      effects.requiresWindowTarget('design_and_verify_cloning', {
        vectorFilePath: '/proj/pBR322.gb',
        insertSequence: cleanIns,
      })
    ).toBe(false);
    expect(
      effects.requiresWindowTarget('optimize_pcr_primers', {
        targetSequence: makeDna(400, 161),
      })
    ).toBe(false);
    expect(
      effects.requiresWindowTarget('optimize_diagnostic_digest', {
        constructId: first.constructId,
      })
    ).toBe(false);
    expect(
      effects.requiresWindowTarget('run_experiment_design_workflow', {
        experimentType: 'pcr',
        geneName: 'lacZ',
      })
    ).toBe(true);
    expect(
      effects.requiresWindowTarget('run_experiment_design_workflow', {
        baseConstructId: first.constructId,
      })
    ).toBe(false);
    expect(
      effects.requiresWindowTarget('run_experiment_design_workflow', {
        constructId: first.constructId,
        resumeDeliverablesOnly: true,
      })
    ).toBe(false);

    // 5. Incremental follow-up report includes deltaFromBase comparison table
    const refinedWithReport = await svc.runExperimentDesignWorkflow({
      baseConstructId: first.constructId,
      targetSequence: makeDna(700, 152),
      targetTm: 63,
      executeGel: false,
      executeOpenTab: false,
      executeExportReport: true,
      saveReportToFile: false,
      openReportInTab: false,
    });
    expect(refinedWithReport.success).toBe(true);
    const refinedRec = svc.store.get(refinedWithReport.constructId);
    const refinedMd = CloningProtocolGenerator.generate({ construct: refinedRec, method: refinedRec.operation }).markdown;
    expect(refinedMd).toContain('### Incremental Refinement Comparison vs Base Construct');
    expect(refinedMd).toContain(first.constructId);
  });

  it('supports sequential multi-site SDM, PCR repeat-block excludeIntervals + wildType genotyping, and diagnostic digest buffer/temp scoring', () => {
    // 1. Sequential multi-site SDM (K12A + E30Q) with automatic CDS discovery
    const baseCds = makeCds(80, 171, []);
    const cds = baseCds.slice(0, 33) + 'AAA' + baseCds.slice(36, 87) + 'GAA' + baseCds.slice(90);
    const plasmid = makeDna(600, 172) + cds + makeDna(600, 173);
    const multiSdm = ClosedLoopRefiner.runMutagenesis({
      template: {
        name: 'pMultiMut',
        sequence: plasmid,
        topology: 'circular',
        features: [{ type: 'CDS', name: 'enzymeX', start: 601, end: 600 + cds.length, strand: 1 }],
      },
      mutations: ['K12A', 'E30Q'],
    });
    expect(multiSdm.success).toBe(true);
    expect(multiSdm.mutations).toHaveLength(2);
    const doubledMut = multiSdm.construct.sequence + multiSdm.construct.sequence;
    const anchor = plasmid.slice(576, 600);
    const idx = doubledMut.indexOf(anchor);
    expect(idx).toBeGreaterThanOrEqual(0);
    const translated = CloningStrategyPlanner.translateDNA(
      doubledMut.slice(idx + anchor.length, idx + anchor.length + cds.length),
      0
    );
    expect(translated[11]).toBe('A');
    expect(translated[29]).toBe('Q');

    // 2. PCR excludeIntervals + wildTypeTemplate genotyping discrimination
    const leftFlank = makeDna(300, 181);
    const insertedCassette = makeDna(350, 182);
    const rightFlank = makeDna(300, 183);
    const wildTypeSeq = leftFlank + rightFlank;
    const knockInSeq = leftFlank + insertedCassette + rightFlank;
    const geno = ExperimentDesignEngine.optimizePcrPrimers({
      targetSequence: knockInSeq,
      targetName: 'knockin_locus',
      template: { name: 'knockin', sequence: knockInSeq, topology: 'linear' },
      wildTypeTemplate: { name: 'wt', sequence: wildTypeSeq, topology: 'linear' },
      minProductSize: 400,
      maxProductSize: 900,
      excludeIntervals: [{ start: 0, end: 80 }],
      maxIterations: 4,
    });
    expect(geno.success).toBe(true);
    expect(knockInSeq.indexOf(geno.pair.forward.sequence)).toBeGreaterThanOrEqual(80);

    // 3. Diagnostic digest reaction profile metadata (buffer/temp compatibility)
    const db = CloningOperations.enzymeDatabase();
    const compat = db.checkCompatibility('EcoRI', 'HindIII');
    expect(compat.compatible).toBe(true);
    expect(compat.buffer).toBe('rCutSmart');
    const incompat = db.checkCompatibility('EcoRI', 'SmaI');
    expect(incompat.sameTemp).toBe(false);
    expect(incompat.warnings.length).toBeGreaterThan(0);

    // 4. LLMContextService autonomous design guidance gated by design_auto & benchmark mode
    const LLMContextService = require('../../src/renderer/modules/chat/services/LLMContextService');
    const ctxAuto = new LLMContextService({}, {
      isBenchmarkMode: () => false,
      hasAutonomousDesignRoute: () => true,
    });
    expect(ctxAuto.getAutonomousDesignContextString()).toContain('run_experiment_design_workflow');
    const ctxBench = new LLMContextService({}, {
      isBenchmarkMode: () => true,
      hasAutonomousDesignRoute: () => true,
    });
    expect(ctxBench.getAutonomousDesignContextString()).toBe('');
    const ctxRisk = new LLMContextService({}, {
      isBenchmarkMode: () => false,
      hasAutonomousDesignRoute: () => false,
    });
    expect(ctxRisk.getAutonomousDesignContextString()).toBe('');
  });

  it('auto-detects vector N-terminal fusion tag frameshift, simulates single-digest linearization, merges proximal <=15 bp SDM sites, runs multi-part Pareto ranking, and streams live RuntimeReceipt progress', async () => {
    // 1. Auto-detected vector N-terminal His6 tag frameshift (without manual fusionLeadingSeq!)
    const hisTagOutOfFrame = 'ATGCACCACCACCACCACCAC' + 'A'; // 22 nt (+1 frameshift)
    const pre = scrubSites(makeDna(600, 191), ggForbidden);
    const post = scrubSites(makeDna(700, 192), ggForbidden);
    const vecFusion = pre + hisTagOutOfFrame + post;
    const tagStart = pre.length + 1;
    const tagEnd = pre.length + hisTagOutOfFrame.length;
    const insertPos = tagEnd + 1;
    const insCds = makeCds(95, 193, ggForbidden);
    const insProt = CloningStrategyPlanner.translateDNA(insCds, 0).replace(/\*$/, '');

    const fusionRes = ClosedLoopRefiner.run({
      vector: {
        name: 'pHisAuto',
        sequence: vecFusion,
        topology: 'circular',
        features: [{ type: 'misc_feature', name: 'His6_tag', start: tagStart, end: tagEnd, strand: 1 }],
      },
      insert: { name: 'fusionTarget', sequence: insCds },
      method: 'nebuilder',
      goal: 'fusion_n_term',
      insertionPosition: insertPos,
      expectedProtein: insProt,
      maxIterations: 6,
    });
    expect(fusionRes.success).toBe(true);
    expect(fusionRes.autoFusionTagDetected?.tag).toBe('His6_tag');
    expect(fusionRes.repaired).toBe(true);
    const tagIdx = fusionRes.construct.sequence.indexOf(hisTagOutOfFrame);
    expect(tagIdx).toBeGreaterThanOrEqual(0);
    const fusedProt = CloningStrategyPlanner.translateDNA(fusionRes.construct.sequence.slice(tagIdx), 0);
    expect(fusedProt.startsWith('MHHHHHH')).toBe(true);
    expect(fusedProt).toContain(insProt);

    // 2. Single-digest vector linearization on MCS vector renders concrete digest instructions in report
    const mcsVec =
      scrubSites(makeDna(700, 194), ggForbidden) +
      'GAATTC' +
      scrubSites(makeDna(700, 195), ggForbidden);
    const svc = new CloningService({}, { hasAutonomousDesignRoute: () => true });
    const linRes = await svc.designAndVerifyCloning({
      vector: { name: 'pEcoLin', sequence: mcsVec, topology: 'circular' },
      insert: { name: 'linGene', sequence: insCds },
      method: 'nebuilder',
      vectorPreparation: 'auto',
    });
    expect(linRes.success).toBe(true);
    expect(linRes.linearizationMode).toBe('single_digest');
    expect(linRes.linearizationEnzyme).toBeTruthy();
    const linRec = svc.store.get(linRes.constructId);
    const linReport = CloningProtocolGenerator.generate({ construct: linRec, method: linRec.operation });
    expect(linReport.markdown).toContain(`digest parental vector with ${linRes.linearizationEnzyme}`);

    // 3. Proximal multi-site SDM (K12A + L14G, only 6 bp apart) merges into ONE composite primer pair
    const baseCds = makeCds(80, 196, []);
    // codon 12 = idx 33..36 ('AAA' = K), codon 14 = idx 39..42 ('CTG' = L)
    const proxCds = baseCds.slice(0, 33) + 'AAA' + baseCds.slice(36, 39) + 'CTG' + baseCds.slice(42);
    const proxPlasmid = makeDna(600, 197) + proxCds + makeDna(600, 198);
    const proxSdm = ClosedLoopRefiner.runMutagenesis({
      template: {
        name: 'pProxMut',
        sequence: proxPlasmid,
        topology: 'circular',
        features: [{ type: 'CDS', name: 'targetCds', start: 601, end: 600 + proxCds.length, strand: 1 }],
      },
      mutations: ['K12A', 'L14G'],
    });
    expect(proxSdm.success).toBe(true);
    expect(proxSdm.mergedProximalClusters).toBe(1);
    expect(proxSdm.reactionCount).toBe(1);
    const proxTranslated = CloningStrategyPlanner.translateDNA(
      proxSdm.construct.sequence.slice(600, 600 + proxCds.length),
      0
    );
    expect(proxTranslated[11]).toBe('A');
    expect(proxTranslated[13]).toBe('G');

    // 4. Multi-part Pareto ranking + unifiedTaC + protocol compatibility warnings
    const partA = makeCds(95, 199, ggForbidden);
    const partB = makeCds(90, 200, ggForbidden);
    const mpPareto = ClosedLoopRefiner.runMultiPartPareto({
      vector: { name: 'pMPPareto', sequence: cleanVec, topology: 'circular' },
      parts: [
        { name: 'partA', sequence: partA },
        { name: 'partB', sequence: partB },
      ],
      method: 'auto',
      protocols: {
        assembly: {
          compatibility: { partCountRange: [1, 1], maxConstructBp: 1000 },
        },
      },
    });
    expect(mpPareto.success).toBe(true);
    expect(mpPareto.strategySelectionSource).toBe('pareto_multi_strategy');
    expect(Array.isArray(mpPareto.candidateComparison)).toBe(true);
    expect(mpPareto.candidateComparison.length).toBe(3);
    expect(Number.isFinite(mpPareto.unifiedTaC)).toBe(true);
    expect(mpPareto.protocolCompatibilityWarnings?.length).toBeGreaterThanOrEqual(2);

    // 5. RuntimeReceipt.workflowProgress records allowlisted stage/iteration telemetry & WorkflowProgressView renders it
    const RuntimeReceipt = require('../../src/renderer/modules/chat/services/RuntimeReceipt');
    const WorkflowProgressView = require('../../src/renderer/modules/chat/services/WorkflowProgressView');
    const rr = new RuntimeReceipt({ turnId: 'turn_wf_1', source: 'chatbox', permissionMode: 'design_auto' });
    rr.begin('active', 1, 'disabled', 6);
    rr.workflowProgress({
      stage: 'design_and_optimize',
      method: 'nebuilder',
      iteration: 2,
      maxIterations: 6,
      secretRawSeq: 'ATGCGATCG', // must be ignored/stripped!
    });
    const snap = rr.snapshot();
    expect(snap.workflowProgress.stage).toBe('design_and_optimize');
    expect(snap.workflowProgress.method).toBe('nebuilder');
    expect(snap.workflowProgress.iteration).toBe(2);
    expect(snap.workflowProgress.secretRawSeq).toBeUndefined();

    const copyPanel = WorkflowProgressView.createCopyPanel(snap);
    expect(copyPanel.textContent).toContain('Workflow stage');
    expect(copyPanel.textContent).toContain('design_and_optimize · nebuilder · iter 2/6');
  }, 20000);

  it('produces combined multi-construct gel SVG + batch summary Markdown, supports batch DesignTaskEvidence receipts, and executes one-pot 3-site seamless assembly SDM', async () => {
    const DesignTaskEvidence = require('../../src/renderer/modules/chat/services/DesignTaskEvidence');
    const svc = new CloningService({}, { hasAutonomousDesignRoute: () => true });

    // 1. Batch campaign generates combined multi-construct gel SVG + batch summary Markdown + valid DesignTaskEvidence
    const batch = await svc.runExperimentDesignWorkflow({
      experimentType: 'cloning',
      vector: { name: 'pBatchDeep', sequence: cleanVec, topology: 'circular' },
      method: 'nebuilder',
      targets: [
        { name: 'batch_alpha', insert: { name: 'alpha', sequence: cleanIns } },
        { name: 'batch_beta', insert: { name: 'beta', sequence: makeCds(95, 211, ggForbidden) } },
      ],
      executeOpenTab: false,
      executeExportReport: false,
    });
    expect(batch.success).toBe(true);
    expect(batch.combinedGelSvg).toContain('<svg');
    expect(batch.batchSummaryMarkdown).toContain('# Batch Autonomous Experiment Design Summary');
    expect(batch.batchSummaryMarkdown).toContain('batch_alpha');
    expect(batch.batchSummaryMarkdown).toContain('batch_beta');
    expect(batch.batchSummaryMarkdown).toContain('Deduplicated 96-Well Plate Oligo Order Sheet');

    const batchEvidence = DesignTaskEvidence.read('run_experiment_design_workflow', { success: true, result: batch });
    expect(batchEvidence).toBeTruthy();
    expect(batchEvidence.effects).toEqual(expect.arrayContaining(['design', 'verification', 'report']));
    // Failed/partial batch must be rejected by DesignTaskEvidence
    expect(
      DesignTaskEvidence.read('run_experiment_design_workflow', {
        success: false,
        result: { ...batch, success: false, passedCount: 1 },
      })
    ).toBeNull();

    // 2. One-pot 3-site seamless assembly SDM introduces 3 distant mutations in ONE NEBuilder reaction
    const longCdsBase = makeCds(110, 215, []);
    // codon 12 = 33..36 ('AAA' = K), codon 50 = 147..150 ('GAA' = E), codon 90 = 267..270 ('GAT' = D)
    const longCds =
      longCdsBase.slice(0, 33) +
      'AAA' +
      longCdsBase.slice(36, 147) +
      'GAA' +
      longCdsBase.slice(150, 267) +
      'GAT' +
      longCdsBase.slice(270);
    const plasmid3 = makeDna(700, 216) + longCds + makeDna(700, 217);

    const onePot = await svc.designAndVerifyCloning({
      vector: {
        name: 'pTripleMut',
        sequence: plasmid3,
        topology: 'circular',
        features: [{ type: 'CDS', name: 'tripleEnzyme', start: 701, end: 700 + longCds.length, strand: 1 }],
      },
      method: 'mutagenesis',
      mutations: ['K12A', 'E50Q', 'D90N'],
      multiSiteStrategy: 'auto', // auto-selects one-pot seamless assembly for >=3 distant sites!
    });
    expect(onePot.success).toBe(true);
    expect(onePot.multiSiteStrategy).toBe('seamless_assembly');
    expect(onePot.onePotFragmentCount).toBe(3);
    expect(onePot.exactMutantMatch).toBe(true);
    const savedTriple = svc.store.get(onePot.constructId);
    expect(savedTriple.primers.length).toBe(6); // 3 PCR fragment pairs = 6 primers
    const tripleProt = CloningStrategyPlanner.translateDNA(
      savedTriple.sequence.slice(700, 700 + longCds.length),
      0
    );
    expect(tripleProt[11]).toBe('A');
    expect(tripleProt[49]).toBe('Q');
    expect(tripleProt[89]).toBe('N');
  });

  it('integrates PR #835 and PR #836 seamlessly: captures live plan/open_construct_tab/state workflowProgress and preserves inherited protocolPreset on baseConstructId export', async () => {
    const RuntimeReceipt = require('../../src/renderer/modules/chat/services/RuntimeReceipt');
    const rr = new RuntimeReceipt({ turnId: 'turn_merge_int', source: 'chatbox', permissionMode: 'design_auto' });
    rr.begin('active', 1, 'disabled', 6);

    const observedStages = [];
    const svc = new CloningService({}, { hasAutonomousDesignRoute: () => true });
    const exportSpy = vi.spyOn(svc, 'exportCloningProtocol');

    const base = await svc.runExperimentDesignWorkflow({
      experimentType: 'pcr',
      targetSequence: makeDna(700, 231),
      name: 'base_pcr',
      executeGel: false,
      executeOpenTab: false,
      executeExportReport: false,
      onProgress: ev => {
        rr.workflowProgress(ev);
        const snap = rr.snapshot();
        if (snap.workflowProgress) observedStages.push({ ...snap.workflowProgress });
      },
    });
    expect(base.success).toBe(true);
    expect(observedStages.some(s => s.stage === 'plan' && s.status === 'running')).toBe(true);
    expect(observedStages.some(s => s.stage === 'plan' && s.status === 'completed')).toBe(true);
    expect(observedStages.some(s => s.stage === 'design_and_optimize' && s.status === 'completed')).toBe(true);

    rr.workflowProgress({ stage: 'open_construct_tab', stageIndex: 5, totalStages: 8, state: 'started' });
    expect(rr.snapshot().workflowProgress).toMatchObject({ stage: 'open_construct_tab', status: 'running' });

    const baseRec = svc.store.get(base.constructId);
    baseRec.metadata.protocolIds = { pcr: 'neb_q5_2x_master_mix' };
    const followUp = await svc.runExperimentDesignWorkflow({
      baseConstructId: base.constructId,
      targetSequence: makeDna(700, 231),
      targetTm: 62,
      executeGel: false,
      executeOpenTab: false,
      saveReportToFile: false,
    });
    expect(followUp.success).toBe(true);
    expect(exportSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        protocolPreset: { pcr: 'neb_q5_2x_master_mix' },
      })
    );
  });

  it('converges multi-part In-Fusion Snap + NEB Q5 + vector inverse PCR when a part is on the minus strand of a shared genomic template', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const yaml = require('js-yaml');
    const assemblyProto = yaml.load(
      fs.readFileSync(path.resolve('src/data/protocols/cloning_assembly/takara_infusion_snap_638947.yaml'), 'utf8')
    );
    const pcrProto = yaml.load(
      fs.readFileSync(path.resolve('src/data/protocols/pcr_polymerase/neb_q5_2x_master_mix.yaml'), 'utf8')
    );
    const protocols = {
      assembly: assemblyProto,
      pcr: pcrProto,
      referencedProtocolIds: ['takara_infusion_snap_638947'],
      ids: { assembly: 'takara_infusion_snap_638947', pcr: 'neb_q5_2x_master_mix' },
    };

    const localForbidden = ['GAATTC', 'GGATCC', 'AAGCTT', 'CTCGAG', 'GGTCTC', 'GAGACC'];
    const localVectorSeq = makeDna(1500, 901) + 'GAATTC' + makeDna(20, 902) + 'GGATCC' + makeDna(1500, 903);
    const plusGene = makeCds(180, 41, localForbidden);
    const minusGeneSense = makeCds(150, 202, localForbidden);
    const minusGeneGenomic = CloningOperations.reverseComplement(minusGeneSense);
    const flank1 = makeDna(400, 303);
    const flank2 = makeDna(400, 404);
    const flank3 = makeDna(400, 505);
    const genomeSeq = flank1 + plusGene + flank2 + minusGeneGenomic + flank3;
    const genomeTemplate = { name: 'mock_ecoli', sequence: genomeSeq, topology: 'circular', features: [] };

    const res = ClosedLoopRefiner.runMultiPart({
      vector: {
        name: 'pBR322_mock',
        sequence: localVectorSeq,
        topology: 'circular',
        features: [{ type: 'rep_origin', name: 'ColE1', start: 50, end: 400, strand: 1 }],
      },
      parts: [
        {
          name: 'thrA_plus',
          sequence: plusGene,
          features: [{ type: 'CDS', name: 'thrA_plus', start: 1, end: plusGene.length, strand: 1 }],
          sourceType: 'gene',
          pcrTemplate: genomeTemplate,
        },
        {
          name: 'lysC_minus',
          sequence: minusGeneSense,
          features: [{ type: 'CDS', name: 'lysC_minus', start: 1, end: minusGeneSense.length, strand: 1 }],
          sourceType: 'gene',
          pcrTemplate: genomeTemplate,
        },
      ],
      method: 'in_fusion',
      vectorPreparation: 'pcr',
      allowDomestication: true,
      allowStrategyFallback: false,
      maxIterations: 8,
      protocols,
    });

    expect(res.success).toBe(true);
    expect(res.status).toBe('pass');
    expect(res.vectorPreparation).toBe('pcr');
    expect(res.vectorPrimers?.forward?.sequence).toBeTruthy();
    expect(res.vectorPrimers?.reverse?.sequence).toBeTruthy();
    expect(res.verification.passed).toBe(true);
    expect(res.verification.diagnostics.filter(d => d.code === 'TM_MISMATCH_HIGH')).toEqual([]);
    const g2 = res.verification.checks.find(c => c.gate === 'G2_pcr_specificity');
    expect(g2.status).toBe('pass');
    expect(g2.metrics.reactions).toHaveLength(3);
  });

  it('enforces maxTmDiffC in designCloningPrimers, widens length bounds on TM_MISMATCH_HIGH, and reports max deltaTm in Gate 2 summary', () => {
    const PrimerDesigner = require('../../src/renderer/modules/PrimerDesigner');
    const localVectorSeq = makeDna(1500, 911) + 'GAATTC' + makeDna(20, 912) + 'GGATCC' + makeDna(1500, 913);
    // Construct an insert with an AT-rich 5' end and GC-rich 3' end so narrow lengths have high ΔTm
    const atHead = 'AATTAAATATAAATTAAATATAAATTAAATATAAATTAAA';
    const gcTail = 'GCGCGGCGCGCGGCGCGCGGCGCGCGGCGCGCGGCGCGCG';
    const imbalancedInsert = atHead + makeDna(300, 777) + gcTail;

    const narrow = PrimerDesigner.designCloningPrimers(imbalancedInsert, {
      method: 'pcr',
      targetTm: 60,
      minPrimerLength: 18,
      maxPrimerLength: 24,
      maxTmDiffC: 3,
    });
    const wide = PrimerDesigner.designCloningPrimers(imbalancedInsert, {
      method: 'pcr',
      targetTm: 60,
      minPrimerLength: 15,
      maxPrimerLength: 36,
      maxTmDiffC: 3,
    });
    expect(wide.best.tmDifference).toBeLessThan(narrow.best.tmDifference);

    // Gate 2 summary must surface max ΔTm when TM_MISMATCH_HIGH triggers
    const fakeConstruct = { sequence: localVectorSeq, topology: 'circular', features: [] };
    const v = CloningVerificationEngine.verify({
      construct: fakeConstruct,
      method: 'in_fusion',
      pcrResults: [
        {
          label: 'imbalanced_part',
          pcrResult: {
            sequence: imbalancedInsert,
            offTargetAmplicons: [],
            selfPrimingAmplicons: [],
            thermodynamics: { forwardAnnealTm: 50, reverseAnnealTm: 62, tmDifference: 12 },
          },
        },
      ],
      maxTmDiffC: 4,
    });
    const g2 = v.checks.find(c => c.gate === 'G2_pcr_specificity');
    expect(g2.status).toBe('fail');
    expect(g2.summary).toContain('max ΔTm 12°C');
    expect(g2.metrics.maxTmDifference).toBe(12);
  });

  it('deduplicates concurrent GenBank file reads in CloningArtifactStore and honors explicit pcrTemplate fallback in multi-part mode', async () => {
    const CloningArtifactStore = require('../../src/renderer/modules/cloning/CloningArtifactStore');
    const store = new CloningArtifactStore();
    let readCalls = 0;
    const localForbidden = ['GAATTC', 'GGATCC', 'AAGCTT', 'CTCGAG', 'GGTCTC', 'GAGACC'];
    const localVectorSeq = makeDna(1500, 921) + 'GAATTC' + makeDna(20, 922) + 'GGATCC' + makeDna(1500, 923);
    const partA = makeCds(120, 811, localForbidden);
    const partB = makeCds(120, 822, localForbidden);
    const fastaSeq = makeDna(200, 833) + partA + makeDna(200, 844) + partB + makeDna(200, 855);
    store._readSequenceFileText = async () => {
      readCalls += 1;
      await new Promise(resolve => setTimeout(resolve, 15));
      return `>mock_genome circular\n${fastaSeq}\n`;
    };

    const [r1, r2, r3] = await Promise.all([
      store.resolveSequenceRefAsync({ filePath: '/tmp/shared_genome.fa' }),
      store.resolveSequenceRefAsync({ filePath: '/tmp/shared_genome.fa' }),
      store.resolveSequenceRefAsync({ filePath: '/tmp/shared_genome.fa' }),
    ]);
    expect(readCalls).toBe(1);
    expect(r1.sequence).toBe(fastaSeq);
    expect(r2.sequence).toBe(fastaSeq);
    expect(r3.sequence).toBe(fastaSeq);

    // Explicit pcrTemplate fallback in CloningService multi-part mode when parts are direct sequences
    const svc = new CloningService({}, {});
    const res = await svc.designAndVerifyCloning({
      vector: { name: 'pVec', sequence: localVectorSeq, topology: 'circular' },
      parts: [
        { name: 'partA', sequence: partA },
        { name: 'partB', sequence: partB },
      ],
      pcrTemplate: { name: 'shared_tmpl', sequence: fastaSeq, topology: 'circular' },
      method: 'nebuilder',
      maxIterations: 4,
    });
    expect(res.success).toBe(true);
    expect(res.verification.passed).toBe(true);
  });

  it('supports parts[] and vectorPreparation in plan_cloning_strategy and accepts lanes-only simulate_gel_electrophoresis calls', async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const yaml = require('js-yaml');
    const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
    const DynamicToolsSnapshotAdapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
    const SequenceTools = require('../../src/mcp-tools/sequence/SequenceTools');

    const adapter = new DynamicToolsSnapshotAdapter(manifest, {});
    const planDef = adapter.getToolDefinition('plan_cloning_strategy');
    expect(planDef.parameters.properties.parts).toBeDefined();
    expect(planDef.parameters.properties.vectorPreparation).toBeDefined();

    // simulate_gel_electrophoresis schema allows lanes without fragments in both registry manifest and MCP
    const gelDef = adapter.getToolDefinition('simulate_gel_electrophoresis');
    expect(gelDef.parameters.anyOf).toContainEqual({ required: ['lanes'] });
    const mcpGel = new SequenceTools({}).getTools().simulate_gel_electrophoresis;
    expect(mcpGel.parameters.anyOf).toContainEqual({ required: ['lanes'] });

    // planCloningStrategy with 2 parts + Takara In-Fusion Snap + vectorPreparation='pcr'
    const assemblyProto = yaml.load(
      fs.readFileSync(path.resolve('src/data/protocols/cloning_assembly/takara_infusion_snap_638947.yaml'), 'utf8')
    );
    const mockProtocolSvc = {
      resolveDesignProtocols: async () => ({
        assembly: assemblyProto,
        referencedProtocolIds: ['takara_infusion_snap_638947'],
        ids: { assembly: 'takara_infusion_snap_638947' },
      }),
      getFavoriteIds: () => [],
    };
    const svc = new CloningService({}, { services: { protocol: mockProtocolSvc } });
    const localForbidden = ['GAATTC', 'GGATCC', 'AAGCTT', 'CTCGAG', 'GGTCTC', 'GAGACC'];
    const localVectorSeq = makeDna(1500, 931) + 'GAATTC' + makeDna(20, 932) + 'GGATCC' + makeDna(1500, 933);
    const partA = makeCds(120, 933, localForbidden);
    const partB = makeCds(120, 934, localForbidden);

    const plan = await svc.planCloningStrategy({
      vector: { name: 'pVec', sequence: localVectorSeq, topology: 'circular' },
      parts: [
        { name: 'thrA', sequence: partA },
        { name: 'lysC', sequence: partB },
      ],
      vectorPreparation: 'pcr',
      protocolIds: ['takara_infusion_snap_638947'],
    });
    expect(plan.success).toBe(true);
    expect(plan.partCount).toBe(2);
    expect(plan.recommended.method).toBe('in_fusion');
    expect(plan.recommended.overlapLength).toBe(20);
    expect(plan.recommended.linearizationMode).toBe('inverse_pcr');
    const restriction = plan.strategies.find(s => s.method === 'restriction_insertion');
    expect(restriction.feasible).toBe(false);
    expect(restriction.rationale).toMatch(/Multi-part assembly/i);
  });
});
