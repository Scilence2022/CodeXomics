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

  static software(report, warnings) {
    const checks = Array.isArray(report?.checks) ? report.checks : [];
    const diagnostics = Array.isArray(report?.diagnostics) ? report.diagnostics : [];
    const states = [report?.status, ...checks.map(c => c?.status), ...diagnostics.map(d => d?.severity)];
    const hasWarnings = states.includes('warn') || report?.warnCount > 0 || Boolean(warnings?.length);
    const hasChecks = checks.length > 0 || (Number.isSafeInteger(report?.passCount) && report.passCount > 0);
    let status = 'unknown';
    if (states.includes('fail') || states.includes('error') || report?.failCount > 0) status = 'fail';
    else if (report?.status === 'not_run') status = 'not_run';
    else if (!report || report.status === 'unverified') status = 'unverified';
    else if (states.includes('warn') || report?.warnCount > 0) status = 'warn';
    else if (
      report.status === 'pass' &&
      hasChecks &&
      report.passed !== false &&
      checks.every(c => c?.status === 'pass')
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
