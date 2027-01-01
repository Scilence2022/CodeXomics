import { expect, it } from 'vitest';
import { audit, template, combine, readerForm } from '../../reports/cloning-assurance-2027-01-01/audit-release.cjs';

function complete() {
  const fixture = template();
  fixture.candidate = 'synthetic-test';
  for (const [key, value] of [
    ['checks', true],
    ['opinions', 'support'],
    ['incidents', false],
  ]) {
    for (const field of Object.keys(fixture[key])) fixture[key][field] = value;
  }
  for (const group of Object.values(fixture.matrix)) for (const id of Object.keys(group)) group[id] = 'pass';
  Object.values(fixture.blind)
    .flat()
    .forEach((row, i) => {
      row.sample = 'synthetic-' + i;
      row.first = row.second = row.material === 'complete' ? 'accurate' : 'missing_evidence';
      row.firstSeconds = 120;
      row.secondSeconds = 240;
    });
  return fixture;
}
it('keeps all pending evidence in its denominator and never grants automatic approval', () => {
  expect(audit(template())).toMatchObject({
    recommendation: 'hold',
    matrix: { untested: 96 },
    blind: { unresolved: 60 },
    historical: null,
  });
  const form = complete();
  form.historical = { total: 100, reviewed: 80, major: 8, unresolved: 20 };
  expect(audit(form)).toMatchObject({
    recommendation: 'ready_for_human_decision',
    historical: { minimum: 8, maximum: 28, majorAmongReviewed: 0.1 },
  });
  form.incidents.disclosure = true;
  expect(audit(form).recommendation).toBe('pause');
});
it('cannot offset a weak group by averaging, or hide a missing or duplicate sample', () => {
  const form = complete();
  const rows = form.blind.review;
  for (const row of rows.slice(0, 2)) row.first = row.second = 'undelivered';
  expect(audit(form)).toMatchObject({ recommendation: 'hold', blind: { correct: 38 } });
  rows[1].sample = rows[0].sample;
  expect(audit(form).blind.unresolved).toBe(1);
  form.blind.handoff.pop();
  expect(() => audit(form)).toThrow();
});
it('requires independent decisions, handles disputes and refuses invalid statistics', () => {
  const form = complete();
  const row = form.blind.identity[1];
  row.second = 'misleading';
  expect(audit(form).recommendation).toBe('hold');
  row.adjudicated = 'accurate';
  row.secondSeconds = 301;
  expect(audit(form)).toMatchObject({
    recommendation: 'ready_for_human_decision',
    blind: { agreement: 59, located: 39 },
  });
  form.opinions.privacy = null;
  expect(audit(form).recommendation).toBe('hold');
  form.historical = { total: 10, reviewed: 5, major: 6, unresolved: 5 };
  expect(() => audit(form)).toThrow();
});

it('keeps the answer key private and joins two independent sheets by code without approving them', () => {
  const form = template();
  expect(() => readerForm(form)).toThrow();
  form.candidate = 'test';
  Object.values(form.blind)
    .flat()
    .forEach((row, i) => {
      row.sample = 'sample-' + (60 - i);
    });
  const first = { ...readerForm(form), reader: 'a', environment: 'one' };
  const second = { ...readerForm(form), reader: 'b', environment: 'two' };
  expect(JSON.stringify(first)).not.toMatch(/gap|complete|identity|handoff|review|adjudicated|first|secondSeconds/);
  expect(first.entries).toHaveLength(60);
  first.entries.reverse();
  const entry = first.entries[0];
  entry.verdict = 'accurate';
  entry.seconds = 99;
  second.entries.at(-1).verdict = 'misleading';
  const merged = combine(form, first, second);
  expect(
    Object.values(merged.blind)
      .flat()
      .find(row => row.sample === entry.sample)
  ).toMatchObject({ first: 'accurate', firstSeconds: 99, second: 'misleading', adjudicated: null });
  expect(audit(merged)).toMatchObject({ recommendation: 'hold', blind: { unresolved: 60 } });
  expect(merged.checks.independentReaders).toBeNull();
  expect(() => combine(merged, first, second)).toThrow();
  expect(() => combine(form, first, first)).toThrow();
  expect(() => combine(form, first, { ...second, environment: 'one' })).toThrow();
  expect(() => combine(form, first, { ...second, candidate: 'other' })).toThrow();
  second.entries[0].sample = entry.sample;
  expect(() => combine(form, first, second)).toThrow();
});

it('rejects malformed values, withholds a recommendation for missing times and honors a stop opinion', () => {
  const form = complete();
  const row = form.blind.identity[0];
  row.firstSeconds = -1;
  expect(() => audit(form)).toThrow();
  row.firstSeconds = null;
  expect(audit(form)).toMatchObject({ recommendation: 'hold', blind: { located: 39 } });
  form.opinions.product = 'stop';
  expect(audit(form).recommendation).toBe('pause');
  form.matrix['macOS/en']['01'] = 'skip';
  expect(() => audit(form)).toThrow();
});
