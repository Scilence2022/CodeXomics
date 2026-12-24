'use strict';

// Read-only projection of already-recorded catalog and analysis metadata.
// Never reads sources, reports, transcript contents or paths. A captured
// hash can be compared with another captured hash, not with today's file.
const MAX_RUNS = 100;
const MAX_INPUTS = 100;
const SAFE_ID = /^[a-zA-Z0-9_.:-]{1,128}$/;
const HASH = /^[a-f0-9]{64}$/i;

function safeId(value) {
  return typeof value === 'string' && SAFE_ID.test(value) ? value : null;
}

function safeHash(value) {
  return typeof value === 'string' && HASH.test(value) ? value.toLowerCase() : null;
}

function safeTime(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value) ? value : null;
}

function projectLineage(projectId, entries, sessions, runs, filter = {}) {
  const projectSources = new Set(entries.map(entry => safeId(entry?.genomeId)).filter(Boolean));
  const sessionIds = new Set(
    sessions
      .filter(session => (session.projects || []).some(project => project?.id === projectId))
      .map(session => safeId(session.id))
      .filter(Boolean)
  );
  const eligibleRuns = runs.filter(run => (run.projectIds || []).includes(projectId));
  const scopedRuns = eligibleRuns.slice(0, MAX_RUNS);
  // Only display input IDs and digests already associated with this project's
  // catalog. Multi-project run records can contain other projects' inputs.
  const versions = new Map();
  for (const run of scopedRuns) {
    for (const input of (Array.isArray(run.inputs) ? run.inputs : []).slice(0, MAX_INPUTS)) {
      const id = safeId(input?.genomeId);
      const hash = safeHash(input?.sourceSha256);
      if (!projectSources.has(id) || !hash) continue;
      if (!versions.has(id)) versions.set(id, new Set());
      versions.get(id).add(hash);
    }
  }

  const expectedId = safeId(filter.genomeId);
  const expectedHash = safeHash(filter.sha256);
  const comparisonStatus =
    !filter.genomeId && !filter.sha256
      ? 'not_requested'
      : expectedId && expectedHash && projectSources.has(expectedId)
        ? 'reference_supplied'
        : 'unverified_reference';
  const rows = scopedRuns.flatMap(run => {
    const runId = safeId(run.runId);
    if (!runId) return [];
    const allInputs = Array.isArray(run.inputs) ? run.inputs : [];
    const inputs = allInputs.slice(0, MAX_INPUTS).map((input, index) => {
      const genomeId = safeId(input?.genomeId);
      const sourceSha256 = safeHash(input?.sourceSha256);
      if (!genomeId) return { ordinal: index + 1, status: 'unverified' };
      if (!projectSources.has(genomeId)) return { ordinal: index + 1, status: 'unlinked' };
      if (!sourceSha256) return { ordinal: index + 1, status: 'unverified', genomeId };
      const versionCount = versions.get(genomeId)?.size || 0;
      const comparison =
        comparisonStatus === 'reference_supplied' && expectedId === genomeId
          ? sourceSha256 === expectedHash
            ? 'matches_reference'
            : 'differs_from_reference'
          : 'not_compared';
      return {
        ordinal: index + 1,
        status: 'recorded',
        genomeId,
        sourceSha256,
        versionCount,
        comparison,
      };
    });
    const conversationId = safeId(run.conversationId);
    return [
      {
        runId,
        recordedAt: safeTime(run.createdAt),
        runSha256: safeHash(run.sha256),
        // The stored digest identifies the source run for existing report
        // generation. It does not prove that a report was exported or saved.
        reportStatus: safeHash(run.sha256) ? 'recorded_run_reference' : 'unverified_run_reference',
        conversationStatus: !conversationId
          ? 'unrecorded'
          : sessionIds.has(conversationId)
            ? 'linked'
            : 'missing_or_outside_project',
        ...(sessionIds.has(conversationId) ? { conversationId } : {}),
        inputCount: allInputs.length,
        omittedInputCount: Math.max(0, allInputs.length - MAX_INPUTS),
        inputs,
      },
    ];
  });
  const summaries = [...projectSources].slice(0, MAX_INPUTS).map(genomeId => ({
    genomeId,
    capturedVersions: versions.get(genomeId)?.size || 0,
  }));
  return {
    version: 1,
    sourceVerification: 'not_performed',
    sessionIds: [...sessionIds],
    comparisonStatus,
    catalogSourceCount: projectSources.size,
    omittedCatalogSourceCount: Math.max(0, projectSources.size - summaries.length),
    catalogSources: summaries,
    runCount: eligibleRuns.length,
    omittedRunCount: eligibleRuns.length - rows.length,
    runs: rows,
  };
}

module.exports = { projectLineage };
