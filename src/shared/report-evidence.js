'use strict';

// Read-only presentation of existing evidence. No execution or approval authority.
class ReportEvidence {
  static validReference(value) {
    return typeof value === 'string' && /^R-[0-9A-F]{24}$/.test(value);
  }

  // A lookup key, not a signature or a content digest. Never substitute a title
  // when identity is missing. The identifying tuple stays in the local project.
  static async reference(projectId, record) {
    if (
      typeof projectId !== 'string' ||
      !projectId.trim() ||
      typeof record?.id !== 'string' ||
      !record.id.trim() ||
      !Number.isSafeInteger(record.version) ||
      record.version < 1
    )
      return null;
    const bytes = new TextEncoder().encode(JSON.stringify(['report-v1', projectId, record.id, record.version]));
    const cryptoApi =
      typeof module !== 'undefined' && module.exports ? require('node:crypto').webcrypto : globalThis.crypto;
    const digest = await cryptoApi.subtle.digest('SHA-256', bytes);
    return (
      'R-' +
      Array.from(new Uint8Array(digest, 0, 12), n => n.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase()
    );
  }

  static decision(record) {
    if (record.reviewWithdrawal) return 'Review withdrawn';
    if (record.reviewDispute) return 'Review disputed';
    if (!record.review) return record.submittedAt ? 'Pending review' : 'Unreviewed';
    const { decision, by, at } = record.review;
    return typeof by === 'string' &&
      by.trim() &&
      typeof at === 'string' &&
      Number.isFinite(Date.parse(at)) &&
      ['Approved', 'Request changes'].includes(decision)
      ? decision
      : 'Review unconfirmed';
  }

  static protocol(ref, links) {
    const source = ['user', 'builtin'].includes(ref.source) ? ref.source : null;
    const version = typeof ref.version === 'string' && /^[a-z0-9_.+-]{1,64}$/i.test(ref.version) ? ref.version : null;
    const matches = Array.isArray(links) ? links.filter(link => link?.id === ref.id) : [];
    let availability = 'unknown';
    if (source && version && Array.isArray(links)) {
      if (!matches.length) availability = 'missing';
      else if (matches.length === 1) {
        const link = matches[0];
        availability = link.source === source && link.version === version ? 'linked' : 'mismatch';
      }
    }
    return { id: ref.id, source, version, availability };
  }

  static handoff(metadata) {
    const info = metadata?.handoffAnalysis;
    if (!info && !metadata?.importedFromBundleAt && !metadata?.recoveryStatus) return null;
    if (!info && metadata?.recoveryStatus)
      return metadata.recoveryStatus === 'complete' ? 'Recovered copy' : 'Incomplete recovery';
    switch (info?.scope) {
      case 'included':
        return 'Analysis summaries are in the bundle only.';
      case 'empty':
        return 'No retained analyses were found at export.';
      case 'excluded':
        return 'Analysis history was excluded.';
      case 'unreadable':
        return 'Partial handoff. Analysis history was unreadable at export.';
      default:
        return 'Analysis coverage was not recorded in this older bundle.';
    }
  }

  // Old stored reports counted empty gates as passes. Correct the read view
  // without altering the archived artifact or relying on its prose summaries.
  static reviewedChecks(report) {
    if (!Array.isArray(report?.checks)) return report;
    // The separate four-check report records its evidence in the summary.
    if (report.checks.some(c => c?.gate === 'G1_amplicon_integrity')) return report;
    const checks = report.checks.map(check => {
      if (check?.status !== 'pass' || !/^G[1-6]_/.test(check.gate) || Object.keys(check.metrics || {}).length) return check;
      return { ...check, status: 'not_evaluated', summary: 'No evaluation evidence recorded.' };
    });
    const count = status => checks.filter(c => c?.status === status).length;
    const numbered = new Set(checks.map(c => /^G([1-6])_/.exec(c?.gate)?.[1]).filter(Boolean));
    const missing = numbered.size ? 6 - numbered.size : 0;
    const incomplete = missing > 0 || count('not_evaluated') > 0 || (numbered.size > 0 && checks.length !== 6);
    return {
      ...report, checks, passCount: count('pass'), notEvaluatedCount: count('not_evaluated') + missing,
      notApplicableCount: count('not_applicable'),
      ...(incomplete && report.status === 'pass' ? { status: 'incomplete', passed: false } : {}),
    };
  }

  static software(report, warnings) {
    report = this.reviewedChecks(report);
    const checks = Array.isArray(report?.checks) ? report.checks : [];
    const diagnostics = Array.isArray(report?.diagnostics) ? report.diagnostics : [];
    const states = [report?.status, ...checks.map(c => c?.status), ...diagnostics.map(d => d?.severity)];
    const hasWarnings = states.includes('warn') || report?.warnCount > 0 || Boolean(warnings?.length);
    const hasChecks = checks.some(check => check?.status === 'pass');
    let status = 'unknown';
    if (states.includes('fail') || states.includes('error') || report?.failCount > 0) status = 'fail';
    else if (report?.status === 'not_run') status = 'not_run';
    else if (!report || report.status === 'unverified') status = 'unverified';
    else if (states.includes('not_evaluated') || states.includes('incomplete')) status = 'incomplete';
    else if (states.includes('warn') || report?.warnCount > 0) status = 'warn';
    else if (
      report.status === 'pass' &&
      hasChecks &&
      report.passed !== false &&
      checks.every(c => c?.status === 'pass' || c?.status === 'not_applicable')
    )
      status = 'pass';
    return {
      scope: 'software_only',
      status,
      hasWarnings: hasWarnings || (report?.warnCount === 0 ? false : null),
      independentReview: 'not_recorded',
      observedOutcome: 'unknown',
    };
  }
}

if (typeof module !== 'undefined' && module.exports) module.exports = ReportEvidence;
if (typeof window !== 'undefined') window.ReportEvidence = ReportEvidence;
