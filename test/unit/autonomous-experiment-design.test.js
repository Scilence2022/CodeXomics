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
