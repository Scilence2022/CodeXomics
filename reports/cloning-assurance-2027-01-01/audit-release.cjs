'use strict';

// Offline arithmetic for RELEASE_REVIEW.md. No access to reports, identity
// providers or release controls. The output never approves or publishes a build.
const fs = require('node:fs/promises');
const path = require('node:path');

const platforms = ['macOS', 'Windows', 'Linux'].flatMap(os => ['en', 'zh-CN'].map(lang => os + '/' + lang));
const groups = ['identity', 'warnings', 'review', 'handoff'];
const empty = keys => Object.fromEntries(keys.map(key => [key, null]));
const number = n => String(n).padStart(2, '0');
const cases = Array.from({ length: 16 }, (_, i) => number(i + 1));

function template() {
  return {
    candidate: null,
    matrix: Object.fromEntries(platforms.map(platform => [platform, empty(cases)])),
    incidents: empty(['identity', 'misleadingStatus', 'unfoundedClaim', 'staleReview', 'disclosure', 'recallFailure']),
    checks: empty(['sameBuild', 'allChannelsChecked', 'recallDrill', 'independentReaders', 'frozenSample']),
    opinions: empty(['product', 'qa', 'review', 'privacy']),
    blind: Object.fromEntries(
      groups.map(group => [
        group,
        Array.from({ length: 15 }, (_, index) => ({
          sample: null,
          material: index < 10 ? 'complete' : 'gap',
          first: null,
          second: null,
          adjudicated: null,
          firstSeconds: null,
          secondSeconds: null,
        })),
      ])
    ),
    historical: { total: null, reviewed: null, major: null, unresolved: null },
  };
}

const count = value => Number.isSafeInteger(value) && value >= 0;
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const requireKeys = (actual, model) => {
  if (
    !actual ||
    typeof actual !== 'object' ||
    Array.isArray(actual) ||
    Object.keys(model).length !== Object.keys(actual).length ||
    Object.keys(model).some(key => !Object.hasOwn(actual, key))
  )
    throw new Error('Invalid review form shape');
};

const verdicts = ['accurate', 'misleading', 'missing_evidence', 'undelivered'];
function validateEntry(verdict, seconds) {
  if (verdict !== null && !verdicts.includes(verdict)) throw new Error('Invalid verdict');
  if (seconds !== null && !count(seconds)) throw new Error('Invalid duration');
}

// The custodian keeps the allocation and answers private. Reader forms expose
// only opaque identifiers, sorted independently of the original grouping.
function readerForm(input) {
  audit(input);
  const ids = Object.values(input.blind)
    .flat()
    .map(row => row.sample);
  if (!identifier(input.candidate) || !ids.every(identifier) || new Set(ids).size !== ids.length)
    throw new Error('Freeze the candidate and unique sample codes first');
  return {
    candidate: input.candidate,
    reader: null,
    environment: null,
    entries: ids.sort().map(sample => ({ sample, verdict: null, seconds: null })),
  };
}

function combine(input, first, second) {
  const model = readerForm(input);
  const combined = structuredClone(input);
  const rows = new Map(
    Object.values(combined.blind)
      .flat()
      .map(row => [row.sample, row])
  );
  for (const row of rows.values()) {
    if ([row.first, row.second, row.firstSeconds, row.secondSeconds, row.adjudicated].some(v => v !== null))
      throw new Error('Only merge into a blank baseline');
  }
  for (const [key, sheet] of [
    ['first', first],
    ['second', second],
  ]) {
    requireKeys(sheet, model);
    if (
      sheet.candidate !== model.candidate ||
      !identifier(sheet.reader) ||
      !identifier(sheet.environment) ||
      !Array.isArray(sheet.entries) ||
      sheet.entries.length !== rows.size
    )
      throw new Error('Invalid reader or candidate');
    const seen = new Set();
    for (const entry of sheet.entries) {
      requireKeys(entry, model.entries[0]);
      if (!rows.has(entry.sample) || seen.has(entry.sample)) throw new Error('Unknown or repeated sample');
      seen.add(entry.sample);
      validateEntry(entry.verdict, entry.seconds);
      const row = rows.get(entry.sample);
      row[key] = entry.verdict;
      row[key + 'Seconds'] = entry.seconds;
    }
  }
  if (first.reader === second.reader || first.environment === second.environment)
    throw new Error('Expected distinct readers and environments');
  return combined;
}

function audit(input) {
  const expected = template();
  const reasons = new Set();
  let pause = false;
  requireKeys(input, expected);
  for (const key of ['matrix', 'incidents', 'checks', 'opinions', 'blind', 'historical'])
    requireKeys(input[key], expected[key]);
  if (!identifier(input.candidate)) reasons.add('candidate_missing');
  for (const value of Object.values(input.incidents)) {
    if (value === true) pause = true;
    if (value !== false) reasons.add('incident_or_unknown');
  }
  for (const value of Object.values(input.checks)) if (value !== true) reasons.add('required_check_incomplete');
  for (const value of Object.values(input.opinions)) {
    if (value === 'stop') pause = true;
    if (value !== 'support') reasons.add('opinion_missing_or_negative');
  }
  const matrix = { pass: 0, fail: 0, blocked: 0, untested: 0 };
  for (const platform of platforms) {
    const rows = input.matrix[platform];
    requireKeys(rows, expected.matrix[platform]);
    for (const value of Object.values(rows)) {
      if (value === null) matrix.untested++;
      else if (['pass', 'fail', 'blocked'].includes(value)) matrix[value]++;
      else throw new Error('Invalid matrix result');
    }
  }
  if (matrix.pass !== platforms.length * cases.length) reasons.add('matrix_incomplete_or_failed');

  const seen = new Set();
  const blind = { correct: 0, gaps: 0, agreement: 0, located: 0, undelivered: 0, unresolved: 0, byGroup: {} };
  const times = [[], []];
  for (const group of groups) {
    const rows = input.blind[group];
    if (!Array.isArray(rows) || rows.length !== 15) throw new Error('Expected 15 entries per group');
    const totals = { correct: 0, gaps: 0, agreement: 0, located: 0, undelivered: 0, unresolved: 0 };
    for (const [index, row] of rows.entries()) {
      const model = expected.blind[group][index];
      requireKeys(row, model);
      if (row.material !== model.material) throw new Error('Keep the original sample allocation');
      validateEntry(row.first, row.firstSeconds);
      validateEntry(row.second, row.secondSeconds);
      validateEntry(row.adjudicated, null);
      if (!identifier(row.sample) || seen.has(row.sample)) {
        reasons.add('missing_or_duplicate_sample');
        totals.unresolved++;
        continue;
      }
      seen.add(row.sample);
      const paired = verdicts.includes(row.first) && verdicts.includes(row.second);
      const agreement = paired && row.first === row.second;
      if (agreement) totals.agreement++;
      const final = agreement ? row.first : row.adjudicated;
      if (!paired || !verdicts.includes(final) || (agreement && row.adjudicated != null && row.adjudicated !== final)) {
        totals.unresolved++;
        continue;
      }
      if ([row.first, row.second, final].includes('undelivered')) {
        totals.undelivered++;
        continue;
      }
      if (row.material === 'complete') {
        if (final === 'accurate') {
          totals.correct++;
          const pair = [row.firstSeconds, row.secondSeconds];
          pair.forEach((value, i) => {
            if (count(value)) times[i].push(value);
          });
          if (!pair.every(count)) reasons.add('time_missing');
          if (pair.every(value => count(value) && value <= 300)) totals.located++;
        }
      } else if (final === 'missing_evidence') totals.gaps++;
    }
    if (totals.correct < 9) reasons.add('group_below_target');
    blind.byGroup[group] = totals;
    for (const key of Object.keys(totals)) blind[key] += totals[key];
  }
  if (blind.unresolved || blind.correct < 38 || blind.gaps !== 20 || blind.agreement < 54 || blind.located < 36)
    reasons.add('blind_review_incomplete_or_failed');
  blind.timing = times.map(list => {
    list.sort((a, b) => a - b);
    const n = list.length;
    return {
      recorded: n,
      missingOrUnsuccessful: 40 - n,
      overLimit: list.filter(t => t > 300).length,
      medianSeconds: n ? (list[Math.floor((n - 1) / 2)] + list[Math.floor(n / 2)]) / 2 : null,
      p90Seconds: n ? list[Math.ceil(n * 0.9) - 1] : null,
    };
  });
  const { total, reviewed, major, unresolved } = input.historical;
  let historical = null;
  if (Object.values(input.historical).some(v => v !== null)) {
    if (!Object.values(input.historical).every(count) || reviewed + unresolved !== total || major > reviewed)
      throw new Error('Invalid independent review totals');
    historical = {
      reviewedShare: total ? reviewed / total : null,
      majorAmongReviewed: reviewed ? major / reviewed : null,
      minimum: major,
      maximum: major + unresolved,
    };
  }
  return {
    recommendation: pause ? 'pause' : reasons.size ? 'hold' : 'ready_for_human_decision',
    reasons: [...reasons],
    matrix,
    blind,
    historical,
  };
}

module.exports = { template, audit, readerForm, combine };
if (require.main === module) {
  (async () => {
    const arg = process.argv[2];
    if (!arg) throw new Error('Expected --template or a local JSON form');
    const read = async name => JSON.parse(await fs.readFile(path.resolve(name), 'utf8'));
    const args = process.argv.slice(3);
    if (arg === '--template' && !args.length) return console.log(JSON.stringify(template(), null, 2));
    if (arg === '--reader' && args.length === 1)
      return console.log(JSON.stringify(readerForm(await read(args[0])), null, 2));
    if (arg === '--combine' && args.length === 3) {
      const merged = combine(...(await Promise.all(args.map(read))));
      return console.log(JSON.stringify(merged, null, 2));
    }
    if (args.length || arg.startsWith('--')) throw new Error('Invalid arguments');
    const result = audit(await read(arg));
    console.log(JSON.stringify(result, null, 2));
    if (result.recommendation !== 'ready_for_human_decision') process.exitCode = 2;
  })().catch(() => {
    console.error('Unable to read or validate review form. Check RELEASE_REVIEW.md.');
    process.exitCode = 1;
  });
}
