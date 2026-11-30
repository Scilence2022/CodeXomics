/* eslint-disable no-new-func */
/**
 * Automatic annotation ChangeSet creation after Deep Gene Research
 *
 * A completed direct `deep-gene-research` run used to stop at a chat message
 * telling the curator to run `create_annotation_changeset` by hand — research
 * finished and then nothing happened. ChatManager.autoCreateResearchChangeSet
 * now materializes the proposal as a reviewable ChangeSet. It is created
 * `awaiting_approval` and never applied, and a proposal DGR could not ground
 * is reported rather than forced through.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import crypto from 'node:crypto';
import fs from 'fs';
import path from 'path';

const CHAT_MANAGER_PATH = path.join(process.cwd(), 'src/renderer/modules/ChatManager.js');
const CHANGESET_PATH = path.join(process.cwd(), 'src/renderer/modules/chat/services/AnnotationChangeSetService.js');
const ANNOTATION_PATH = path.join(process.cwd(), 'src/renderer/modules/chat/services/AnnotationService.js');
const WORKFLOW_PATH = path.join(
  process.cwd(),
  'src/renderer/modules/chat/services/AnnotationResearchWorkflowService.js'
);

const chatManagerSource = fs.readFileSync(CHAT_MANAGER_PATH, 'utf8');

/**
 * Extract the auto-ChangeSet methods into a standalone testable class, the
 * pattern the other ChatManager unit tests use for browser-script methods.
 */
function loadAutoChangeSetMethods() {
  const start = chatManagerSource.indexOf(
    '  async autoCreateResearchChangeSet(taskInfo, { geneSymbol, payload, proposal }) {'
  );
  const end = chatManagerSource.indexOf('   * Record a failed/cancelled research task', start);
  if (start === -1 || end === -1) throw new Error('Could not extract the ChatManager auto-ChangeSet methods');
  const methodCode = chatManagerSource.slice(start, end).replace(/ {2}\/\*\*\s*$/, '');
  return new Function(`return class MockChatManager { ${methodCode} };`)();
}

const MockChatManager = loadAutoChangeSetMethods();

/** Load the real annotation services into an isolated window stand-in. */
function loadAnnotationServices(mockWindow = {}) {
  new Function('window', fs.readFileSync(CHANGESET_PATH, 'utf8'))(mockWindow);
  new Function('window', fs.readFileSync(ANNOTATION_PATH, 'utf8'))(mockWindow);
  new Function('window', fs.readFileSync(WORKFLOW_PATH, 'utf8'))(mockWindow);
  return mockWindow;
}

function createManager({ mergeGeneResearchReport, currentAnnotations = { 'NC_000913.3': [] } } = {}) {
  const manager = new MockChatManager();
  manager.app = { currentAnnotations };
  manager.services = {
    annotation: mergeGeneResearchReport === null ? {} : { mergeGeneResearchReport },
  };
  return manager;
}

const TASK = { taskId: 'dgr-task-42' };

function makeProposal(overrides = {}) {
  return {
    status: 'ready_for_validation',
    confidence: 0.82,
    updates: { product: 'putative fimbrial chaperone' },
    evidence: ['PMID:12345678'],
    ...overrides,
  };
}

describe('ChatManager.autoCreateResearchChangeSet', () => {
  beforeEach(() => {
    window.AnnotationChangeSetService = { NO_EFFECTIVE_CHANGES: 'NO_EFFECTIVE_ANNOTATION_CHANGES' };
  });

  afterEach(() => {
    delete window.AnnotationChangeSetService;
  });

  it('creates the ChangeSet and binds it to the research run', async () => {
    let received;
    const merge = vi.fn(async params => {
      received = params;
      return {
        success: true,
        changeSet: {
          id: 'cs-001',
          status: 'awaiting_approval',
          riskLevel: 'medium',
          operations: [
            { op: 'replaceQualifier', field: 'product' },
            { op: 'addQualifier', field: 'go_terms' },
            { op: 'addQualifier', field: 'go_terms' },
          ],
        },
      };
    });
    const manager = createManager({ mergeGeneResearchReport: merge });

    const text = await manager.autoCreateResearchChangeSet(TASK, {
      geneSymbol: 'yhcA',
      payload: { finalReport: '# Report' },
      proposal: makeProposal(),
    });

    expect(merge).toHaveBeenCalledTimes(1);
    expect(received.identifier).toBe('yhcA');
    expect(received.researchRun).toBe('dgr-task-42');
    expect(received.principal).toBe('deep-gene-research');
    expect(received.annotationProposal).toEqual(makeProposal());

    expect(text).toContain('`cs-001`');
    expect(text).toContain('(awaiting_approval)');
    expect(text).toContain('**Qualifiers**: product, go_terms');
    expect(text).toContain('**Risk**: medium');
    expect(text).toContain('has **not** been applied');
    // The outcome is persisted into the transcript, so it must also stop the
    // model from creating a second ChangeSet for the same run.
    expect(text).toContain('Do NOT call `create_annotation_changeset`');
  });

  it('reports a ChangeSet that already existed for this run', async () => {
    const manager = createManager({
      mergeGeneResearchReport: async () => ({
        success: true,
        duplicate: true,
        changeSet: { id: 'cs-001', status: 'awaiting_approval' },
      }),
    });

    const text = await manager.autoCreateResearchChangeSet(TASK, {
      geneSymbol: 'yhcA',
      payload: {},
      proposal: makeProposal(),
    });

    expect(text).toContain('already created for this research run');
  });

  it('reuses the ledger ChangeSet for the run instead of creating a second one', async () => {
    // The merge stamps the proposal with the current time, so a fixed
    // idempotency key would be rejected as a conflicting reuse rather than
    // returning the existing ChangeSet. The ledger lookup is what dedupes.
    const merge = vi.fn();
    const manager = createManager({ mergeGeneResearchReport: merge });
    manager.services.annotation.listAnnotationChangesets = async () => ({
      changeSets: [
        { id: 'cs-other', researchRun: 'some-other-task' },
        {
          id: 'cs-existing',
          status: 'awaiting_approval',
          researchRun: 'dgr-task-42',
          riskLevel: 'low',
          // The ledger listing projects operations down to qualifier names.
          fields: ['product', 'note'],
        },
      ],
    });

    const text = await manager.autoCreateResearchChangeSet(TASK, {
      geneSymbol: 'yhcA',
      payload: {},
      proposal: makeProposal(),
    });

    expect(merge).not.toHaveBeenCalled();
    expect(text).toContain('`cs-existing`');
    expect(text).toContain('**Qualifiers**: product, note');
    expect(text).toContain('already created for this research run');
  });

  it('still creates the ChangeSet when the ledger cannot be listed', async () => {
    const merge = vi.fn(async () => ({ success: true, changeSet: { id: 'cs-003', status: 'awaiting_approval' } }));
    const manager = createManager({ mergeGeneResearchReport: merge });
    manager.services.annotation.listAnnotationChangesets = async () => {
      throw new Error('sidecar unavailable');
    };

    const text = await manager.autoCreateResearchChangeSet(TASK, {
      geneSymbol: 'yhcA',
      payload: {},
      proposal: makeProposal(),
    });

    expect(merge).toHaveBeenCalledTimes(1);
    expect(text).toContain('`cs-003`');
  });

  it('omits the identifier for an unknown gene so the merge falls back to the selection', async () => {
    let received;
    const manager = createManager({
      mergeGeneResearchReport: async params => {
        received = params;
        return { success: true, changeSet: { id: 'cs-002', status: 'awaiting_approval' } };
      },
    });

    await manager.autoCreateResearchChangeSet(TASK, {
      geneSymbol: 'Unknown',
      payload: {},
      proposal: makeProposal(),
    });

    expect(received.identifier).toBeUndefined();
  });

  it.each([
    ['draft_requires_evidence', 'no evidence-backed claims'],
    ['draft_requires_target', 'could not bind its proposal to an exact genome target'],
  ])('refuses to materialize a %s proposal', async (status, reason) => {
    const merge = vi.fn();
    const manager = createManager({ mergeGeneResearchReport: merge });

    const text = await manager.autoCreateResearchChangeSet(TASK, {
      geneSymbol: 'yhcA',
      payload: {},
      proposal: makeProposal({ status }),
    });

    expect(merge).not.toHaveBeenCalled();
    expect(text).toContain('not created');
    expect(text).toContain(reason);
    expect(text).toContain(status);
  });

  it('skips creation when no genome annotations are loaded', async () => {
    const merge = vi.fn();
    const manager = createManager({ mergeGeneResearchReport: merge, currentAnnotations: null });

    const text = await manager.autoCreateResearchChangeSet(TASK, {
      geneSymbol: 'yhcA',
      payload: {},
      proposal: makeProposal(),
    });

    expect(merge).not.toHaveBeenCalled();
    expect(text).toContain('no genome annotations are loaded');
  });

  it('skips creation when the annotation service is unavailable', async () => {
    const manager = createManager({ mergeGeneResearchReport: null });

    const text = await manager.autoCreateResearchChangeSet(TASK, {
      geneSymbol: 'yhcA',
      payload: {},
      proposal: makeProposal(),
    });

    expect(text).toContain('annotation service is unavailable');
  });

  it('reports an already-satisfied annotation as a no-op rather than a failure', async () => {
    const manager = createManager({
      mergeGeneResearchReport: async () => {
        const error = new Error('ChangeSet contains no effective annotation changes');
        error.code = 'NO_EFFECTIVE_ANNOTATION_CHANGES';
        throw error;
      },
    });

    const text = await manager.autoCreateResearchChangeSet(TASK, {
      geneSymbol: 'yhcA',
      payload: {},
      proposal: makeProposal(),
    });

    expect(text).toContain('not needed');
    expect(text).toContain('yhcA already carries everything this research proposed');
  });

  it('surfaces a provenance failure verbatim and points at the target-bound workflow', async () => {
    const manager = createManager({
      mergeGeneResearchReport: async () => {
        throw new Error('Archive DGR research task dgr-task-42 as a gene report before creating its ChangeSet');
      },
    });

    const text = await manager.autoCreateResearchChangeSet(TASK, {
      geneSymbol: 'yhcA',
      payload: {},
      proposal: makeProposal(),
    });

    expect(text).toContain('Archive DGR research task dgr-task-42 as a gene report');
    expect(text).toContain('`start_annotation_research`');
  });
});

describe('autoCreateResearchChangeSet against the real annotation services', () => {
  let annotationService;
  let annotation;

  beforeEach(() => {
    window.AnnotationChangeSetService = { NO_EFFECTIVE_CHANGES: 'NO_EFFECTIVE_ANNOTATION_CHANGES' };
    const mockWindow = loadAnnotationServices();
    const sidecarData = {};
    annotation = {
      id: 'feature-1',
      type: 'CDS',
      start: 12,
      end: 120,
      strand: 1,
      qualifiers: { locus_tag: 'b3215', gene: 'yhcA', product: 'hypothetical protein' },
    };
    const app = {
      loadedGenomePath: '/tmp/test.gbk',
      currentChromosome: 'NC_000913.3',
      currentAnnotations: { 'NC_000913.3': [annotation] },
      sidecarManager: {
        get: async (_genomePath, key) => JSON.parse(JSON.stringify(sidecarData[key] || {})),
        setAndForceSave: async (_genomePath, key, value) => {
          sidecarData[key] = JSON.parse(JSON.stringify(value));
        },
      },
    };
    annotationService = new mockWindow.AnnotationService(app, {
      _getChangeTracker: () => ({ recordChange: () => ({}) }),
    });
  });

  afterEach(() => {
    delete window.AnnotationChangeSetService;
  });

  function managerFor() {
    const manager = new MockChatManager();
    manager.app = annotationService.app;
    manager.services = { annotation: annotationService };
    return manager;
  }

  it('turns a completed research payload into a reviewable ChangeSet that is not applied', async () => {
    const text = await managerFor().autoCreateResearchChangeSet(TASK, {
      geneSymbol: 'yhcA',
      payload: {
        finalReport: 'YhcA is a fimbrial chaperone supported by PMID:12345678 and GO:0003674.',
      },
      proposal: makeProposal(),
    });

    expect(text).toContain('**Annotation ChangeSet**');
    expect(text).toContain('(awaiting_approval)');
    expect(text).toContain('has **not** been applied');

    const listed = await annotationService.listAnnotationChangesets({});
    expect(listed.changeSets).toHaveLength(1);
    expect(listed.changeSets[0].status).toBe('awaiting_approval');
    expect(listed.changeSets[0].researchRun).toBe('dgr-task-42');
    // The live annotation is untouched until a curator approves and applies.
    expect(annotation.qualifiers.product).toBe('hypothetical protein');
  });

  it('returns the same ChangeSet when the same completed task is processed twice', async () => {
    const manager = managerFor();
    const context = {
      geneSymbol: 'yhcA',
      payload: { finalReport: 'YhcA is a fimbrial chaperone supported by PMID:12345678.' },
      proposal: makeProposal(),
    };

    const first = await manager.autoCreateResearchChangeSet(TASK, context);
    const second = await manager.autoCreateResearchChangeSet(TASK, context);

    const listed = await annotationService.listAnnotationChangesets({});
    expect(listed.changeSets).toHaveLength(1);
    const id = listed.changeSets[0].id;
    expect(first).toContain(id);
    expect(second).toContain(id);
    expect(second).toContain('already created for this research run');
    // The reused summary reads the same as the freshly created one.
    expect(second).toContain('**Qualifiers**:');
  });
});

describe('getFinalTaskResults wiring (source contract)', () => {
  it('auto-creates the ChangeSet only on the direct-MCP completion path', () => {
    // Workflow runs are finalized by AnnotationResearchWorkflowService, which
    // creates their ChangeSet with the full archived provenance chain.
    const call = 'content += await this.autoCreateResearchChangeSet(taskInfo, { geneSymbol, payload, proposal });';
    expect(chatManagerSource).toContain(call);
    const before = chatManagerSource.slice(0, chatManagerSource.indexOf(call));
    expect(before.lastIndexOf('if (!isWorkflow) {')).toBeGreaterThan(before.lastIndexOf('if (isWorkflow'));
  });

  it('no longer tells the curator to run create_annotation_changeset by hand', () => {
    expect(chatManagerSource).not.toContain(
      'Use the annotation change-set workflow (`create_annotation_changeset`) to review and merge'
    );
  });
});

/**
 * A v2 DGR proposal bound to an exact CodeXomics target. Every real DGR
 * proposal carries a dgr.curation-summary.v1 research summary, which is what
 * makes CodeXomics demand the archived, citation-verified report.
 */
function makeBoundProposal(target, overrides = {}) {
  return {
    schema: 'codexomics.annotation-change-set.v2',
    status: 'ready_for_validation',
    target,
    baseRevision: target.annotationRevision,
    evidenceManifest: {
      schema: 'dgr.evidence-manifest.v1',
      generatedAt: '2026-11-30T00:00:00.000Z',
      pipelineVersion: 'test',
      sourceRecords: [
        {
          id: 'evidence_1',
          label: 'PMID:12345678',
          sourceHash: 'e'.repeat(64),
          retrievedAt: '2026-11-30T00:00:00.000Z',
          type: 'pmid',
          supporting: true,
        },
      ],
    },
    claims: [
      {
        id: 'claim_1',
        field: 'note',
        value: 'Fimbrial chaperone activity reported for YhcA.',
        evidenceIds: ['evidence_1'],
        confidence: 0.8,
      },
    ],
    operations: [
      {
        op: 'addQualifier',
        field: 'note',
        value: 'Fimbrial chaperone activity reported for YhcA.',
        claimIds: ['claim_1'],
      },
    ],
    researchSummary: {
      schema: 'dgr.curation-summary.v1',
      headline: 'yhcA encodes a putative fimbrial chaperone.',
      facts: [],
      literature: [],
      limitations: ['No exact-target authoritative facts were available.'],
    },
    ...overrides,
  };
}

describe('autoCreateResearchChangeSet for a target-bound direct run', () => {
  const boundTarget = {
    workspaceId: 'ws-1',
    genomeId: 'genome-1',
    annotationRevision: 0,
    featureId: 'feature-1',
    featureHash: 'hash-1',
    chromosome: 'NC_000913.3',
    locusTag: 'b3215',
    geneSymbol: 'yhcA',
    featureType: 'CDS',
  };
  const boundTask = {
    taskId: 'dgr-task-77',
    lastStatusResult: { status: 'completed', parameters: { correlationId: 'codexomics-chatbox:abc' } },
  };

  beforeEach(() => {
    window.AnnotationChangeSetService = { NO_EFFECTIVE_CHANGES: 'NO_EFFECTIVE_ANNOTATION_CHANGES' };
  });

  afterEach(() => {
    delete window.AnnotationChangeSetService;
  });

  function createBoundManager({ archiveAnnotationResearch, merge }) {
    const manager = createManager({ mergeGeneResearchReport: merge });
    manager.services.annotationWorkflow = archiveAnnotationResearch ? { archiveAnnotationResearch } : {};
    return manager;
  }

  it('archives the report, then binds the ChangeSet to the exact feature the proposal names', async () => {
    const calls = [];
    const archiveAnnotationResearch = vi.fn(async params => {
      calls.push('archive');
      return { success: true, taskId: params.taskId };
    });
    const merge = vi.fn(async () => {
      calls.push('merge');
      return { success: true, changeSet: { id: 'cs-bound', status: 'awaiting_approval' } };
    });
    const manager = createBoundManager({ archiveAnnotationResearch, merge });

    const text = await manager.autoCreateResearchChangeSet(boundTask, {
      geneSymbol: 'yhcA',
      payload: {},
      proposal: makeBoundProposal(boundTarget),
    });

    expect(calls).toEqual(['archive', 'merge']);
    expect(archiveAnnotationResearch).toHaveBeenCalledWith({
      taskId: 'dgr-task-77',
      correlationId: 'codexomics-chatbox:abc',
      identifier: 'b3215',
      chromosome: 'NC_000913.3',
    });
    expect(merge).toHaveBeenCalledWith(
      expect.objectContaining({ identifier: 'b3215', chromosome: 'NC_000913.3', researchRun: 'dgr-task-77' })
    );
    expect(text).toContain('archived as a gene attachment for b3215');
    expect(text).toContain('`cs-bound`');
  });

  it('does not propose a ChangeSet when the report cannot be archived and verified', async () => {
    const merge = vi.fn();
    const manager = createBoundManager({
      archiveAnnotationResearch: async () => {
        throw new Error('DGR task parameters currentAnnotation snapshot is missing');
      },
      merge,
    });

    const text = await manager.autoCreateResearchChangeSet(boundTask, {
      geneSymbol: 'yhcA',
      payload: {},
      proposal: makeBoundProposal(boundTarget),
    });

    expect(merge).not.toHaveBeenCalled();
    expect(text).toContain('not created');
    expect(text).toContain('currentAnnotation snapshot is missing');
  });

  it('refuses a run that carries no correlationId instead of guessing its binding', async () => {
    const archiveAnnotationResearch = vi.fn();
    const merge = vi.fn();
    const manager = createBoundManager({ archiveAnnotationResearch, merge });

    const text = await manager.autoCreateResearchChangeSet(
      { taskId: 'dgr-task-78', lastStatusResult: { status: 'completed', parameters: {} } },
      { geneSymbol: 'yhcA', payload: {}, proposal: makeBoundProposal(boundTarget) }
    );

    expect(archiveAnnotationResearch).not.toHaveBeenCalled();
    expect(merge).not.toHaveBeenCalled();
    expect(text).toContain('no correlationId');
    expect(text).toContain('`start_annotation_research`');
  });

  it('leaves an unbound legacy proposal on the existing merge path', async () => {
    const archiveAnnotationResearch = vi.fn();
    const merge = vi.fn(async () => ({ success: true, changeSet: { id: 'cs-legacy', status: 'awaiting_approval' } }));
    const manager = createBoundManager({ archiveAnnotationResearch, merge });

    await manager.autoCreateResearchChangeSet(TASK, { geneSymbol: 'yhcA', payload: {}, proposal: makeProposal() });

    expect(archiveAnnotationResearch).not.toHaveBeenCalled();
    expect(merge).toHaveBeenCalledWith(expect.objectContaining({ identifier: 'yhcA' }));
  });
});

describe('a target-bound direct run against the real workflow and annotation services', () => {
  function canonicalize(value) {
    if (Array.isArray(value)) return value.map(canonicalize);
    if (value && typeof value === 'object') {
      return Object.keys(value)
        .sort()
        .reduce((result, key) => {
          if (value[key] !== undefined) result[key] = canonicalize(value[key]);
          return result;
        }, {});
    }
    return value;
  }
  const sha256 = value =>
    crypto
      .createHash('sha256')
      .update(JSON.stringify(canonicalize(value)))
      .digest('hex');

  let annotation;
  let annotationService;
  let workflowService;
  let attachments;
  let archiveDgrTaskResult;
  let archivedProposal;

  beforeEach(() => {
    const sidecarData = {};
    attachments = new Map();
    archiveDgrTaskResult = vi.fn(async options => ({
      success: true,
      artifact: {
        taskId: options.taskId,
        fileName: `DGR_${options.taskId}.json`,
        storedPath: `/private/dgr/DGR_${options.taskId}.json`,
        size: 4096,
        sha256: 'a'.repeat(64),
        // What the main process hashes from the full DGR task it fetched.
        proposalSha256: sha256(archivedProposal),
        citationValidation: { schema: 'codexomics.dgr-citation-validation.v1', verified: true, factCount: 1 },
        currentAnnotationValidation: {
          schema: 'codexomics.dgr-current-annotation-validation.v1',
          verified: true,
          required: options.requireCurrentAnnotation === true,
          snapshotSha256: sha256(options.currentAnnotation),
          targetFeatureHash: options.target.featureHash,
        },
        summary: {},
      },
    }));
    const mockWindow = loadAnnotationServices({ electronAPI: { archiveDgrTaskResult } });
    window.AnnotationChangeSetService = { NO_EFFECTIVE_CHANGES: 'NO_EFFECTIVE_ANNOTATION_CHANGES' };

    annotation = {
      id: 'feature-1',
      type: 'CDS',
      start: 12,
      end: 120,
      strand: 1,
      qualifiers: { locus_tag: 'b3215', gene: 'yhcA', product: 'hypothetical protein' },
    };
    const app = {
      loadedGenomePath: '/tmp/test.gbk',
      currentChromosome: 'NC_000913.3',
      currentAnnotations: { 'NC_000913.3': [annotation] },
      sidecarManager: {
        get: async (_genomePath, key) =>
          sidecarData[key] === undefined ? undefined : JSON.parse(JSON.stringify(sidecarData[key])),
        setAndForceSave: async (_genomePath, key, value) => {
          sidecarData[key] = JSON.parse(JSON.stringify(value));
        },
      },
      geneAttachmentsManager: {
        ready: Promise.resolve(),
        getAttachmentsForGene: geneId => attachments.get(geneId) || [],
        registerGeneratedAttachment: async (geneId, descriptor, target) => {
          const record = {
            id: `dgr:${descriptor.taskId}`,
            kind: 'dgr-research-report',
            taskId: descriptor.taskId,
            filename: descriptor.fileName,
            sha256: descriptor.sha256,
            proposalSha256: descriptor.proposalSha256,
            citationValidation: descriptor.citationValidation,
            currentAnnotationValidation: descriptor.currentAnnotationValidation,
            summary: descriptor.summary,
            target,
          };
          attachments.set(geneId, [...(attachments.get(geneId) || []), record]);
          return record;
        },
      },
    };
    const chatManager = { _getChangeTracker: () => ({ recordChange: () => ({}) }), services: {} };
    annotationService = new mockWindow.AnnotationService(app, chatManager);
    workflowService = new mockWindow.AnnotationResearchWorkflowService(app, chatManager);
    chatManager.services.annotation = annotationService;
    chatManager.services.annotationWorkflow = workflowService;
  });

  afterEach(() => {
    delete window.AnnotationChangeSetService;
  });

  function managerFor() {
    const manager = new MockChatManager();
    manager.app = annotationService.app;
    manager.services = { annotation: annotationService, annotationWorkflow: workflowService };
    return manager;
  }

  const task = {
    taskId: 'dgr-task-77',
    lastStatusResult: { status: 'completed', parameters: { correlationId: 'codexomics-chatbox:abc' } },
  };

  it('produces an awaiting-approval ChangeSet bound to the archived, verified report', async () => {
    const { target } = await annotationService.resolveAnnotationTarget({ identifier: 'b3215' });
    const proposal = makeBoundProposal(target);
    archivedProposal = proposal;

    const text = await managerFor().autoCreateResearchChangeSet(task, { geneSymbol: 'yhcA', payload: {}, proposal });

    expect(text).toContain('(awaiting_approval)');
    expect(text).toContain('has **not** been applied');
    expect(archiveDgrTaskResult).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: 'dgr-task-77',
        correlationId: 'codexomics-chatbox:abc',
        requireCurrentAnnotation: true,
      })
    );
    expect(attachments.get('b3215')).toEqual([expect.objectContaining({ id: 'dgr:dgr-task-77' })]);

    const listed = await annotationService.listAnnotationChangesets({});
    expect(listed.changeSets).toHaveLength(1);
    expect(listed.changeSets[0]).toMatchObject({ status: 'awaiting_approval', researchRun: 'dgr-task-77' });
    const { changeSet } = await annotationService.getAnnotationChangeset({ changeSetId: listed.changeSets[0].id });
    expect(changeSet.proposalMetadata.archivedDgrReport).toMatchObject({
      taskId: 'dgr-task-77',
      proposalSha256: sha256(proposal),
    });
    // Nothing is applied until a curator approves.
    expect(annotation.qualifiers.note).toBeUndefined();
  });

  it('rejects a proposal that differs from the one in the archived report', async () => {
    const { target } = await annotationService.resolveAnnotationTarget({ identifier: 'b3215' });
    const proposal = makeBoundProposal(target);
    archivedProposal = makeBoundProposal(target, { confidence: 0.1 });

    const text = await managerFor().autoCreateResearchChangeSet(task, { geneSymbol: 'yhcA', payload: {}, proposal });

    expect(text).toContain('not created');
    expect(text).toContain('does not contain this exact annotation proposal');
    expect((await annotationService.listAnnotationChangesets({})).changeSets).toHaveLength(0);
  });
});
