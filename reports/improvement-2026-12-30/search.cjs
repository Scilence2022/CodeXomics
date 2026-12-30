'use strict';

const { SearchIndex } = require('../../src/main/search-index');
const { SearchSession, fuseSearchResults } = require('../../src/renderer/modules/WorkspaceSearch');

function indexCase(n, frequentFirst) {
  const index = new SearchIndex();
  const docs = ['long', ...Array.from({ length: n - 1 }, (_, i) => 'short' + i)];
  if (!frequentFirst) docs.reverse();
  try {
    for (const id of docs) {
      index.add(id, id, Array(id === 'long' ? 20 : 1).fill('atlas'), { version: 'v1' });
    }
    return { documents: n, frequentFirst, passages: n + 19, returned: index.search('atlas').map(r => r.id) };
  } finally {
    index.db.close();
  }
}

function boundaryCase() {
  const index = new SearchIndex();
  const query = 'z'.repeat(200);
  try {
    for (const start of [900, 1080]) {
      index.add(String(start), 'file', ['a'.repeat(start) + query + 'a'.repeat(500)], { version: 'v1' });
    }
    return { queryLength: query.length, positions: [900, 1080], returned: index.search(query).map(r => r.id) };
  } finally {
    index.db.close();
  }
}

async function citationCases() {
  const pubmed = { pmid: '123', doi: 'case-a', pmc: 'PMC123', text: 'brief', title: 'Record', kind: 'abstract' };
  const scholar = { doi: 'CASE-A', text: 'longer excerpt', title: 'Record', kind: 'abstract' };
  const both = { pubmed: [pubmed], scholar: [scholar] };
  const session = new SearchSession(
    {
      mode: { value: 'deep' },
      enabled: () => ['pubmed', 'scholar'],
      show() {},
      host: {
        ipc: { invoke: async (_, job) => ({ groups: job.query === 'one' ? both : { pubmed: [] }, issues: [] }) },
      },
    },
    { getBoundProjectId: () => null }
  );
  const run = p => session.run(p, 'turn', new AbortController().signal);
  const first = await run({ query: 'one' });
  const related = await run({ ref: first.results[0].ref, related: true });
  const second = await run({ query: 'two' });
  return {
    withAndWithoutDoi: fuseSearchResults({ pubmed: [pubmed], scholar: [{ ...scholar, doi: undefined, pmid: '123' }] })
      .length,
    sameDoi: first.results,
    related,
    secondQuery: second.status,
    completed: session.completedQueries.size,
    requestVerification: session.needsVerification(),
    report: session.finish('Test [S1] [S9]'),
  };
}

(async () => {
  console.log(
    JSON.stringify(
      {
        index: [indexCase(8, true), indexCase(8, false), indexCase(24, true), indexCase(24, false)],
        boundary: boundaryCase(),
        citations: await citationCases(),
      },
      null,
      2
    )
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
