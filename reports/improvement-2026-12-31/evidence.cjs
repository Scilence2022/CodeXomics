'use strict';

// Exercise the actual SQLite query and renderer citation path. Simulate IPC only.
const { SearchIndex } = require('../../src/main/search-index');
const { SearchSession } = require('../../src/renderer/modules/WorkspaceSearch');

function session(groups) {
  return new SearchSession(
    {
      mode: { value: 'local' },
      enabled: () => ['documents'],
      show() {},
      host: { ipc: { invoke: async () => ({ groups, issues: [] }) } },
    },
    { getBoundProjectId: () => null }
  );
}
async function inspect(groups, query) {
  const search = session(groups);
  const run = parameters => search.run(parameters, 'turn', new AbortController().signal);
  const first = await run({ query, sources: ['documents'] });
  if (!first.success || first.results.length !== 1) throw Error('Expected a single document');
  const hit = first.results[0];
  const full = await run({ ref: hit.ref });
  return {
    status: first.status,
    chosenSource: hit.source,
    page: hit.page,
    truncated: hit.truncated,
    inFirstExcerpt: hit.text.includes(query),
    inReference: full.text.includes(query),
    offsetInReference: full.text.indexOf(query),
    sources: hit.origins.map(row => row.source),
  };
}

async function main() {
  const index = new SearchIndex();
  const query = 'atlas';
  try {
    const offsets = Array.from({ length: 88 }, (_, i) => i * 25);
    const sweep = [];
    for (const offset of offsets) {
      index.add('doc', 'demo', ['.'.repeat(offset) + query + '.'.repeat(2300 - offset)], { version: offset });
      sweep.push({ offset, ...(await inspect({ files: index.search(query) }, query)) });
    }
    // One document with a long first page and a short, literal match on page two.
    const firstPage = 'Background '.repeat(100);
    index.add('doc', 'demo', [firstPage, 'The only atlas occurrence.'], { version: 'paired' });
    const files = index.search(query);
    const semantic = [{ id: 'doc', title: 'demo', page: 1, text: firstPage, kind: 'semantic passage' }];
    return {
      query,
      offsetStep: 25,
      total: sweep.length,
      firstMatches: sweep.filter(row => row.inFirstExcerpt).length,
      refMatches: sweep.filter(row => row.inReference).length,
      missedFirstOffsets: sweep.filter(row => !row.inFirstExcerpt).map(row => row.offset),
      examples: sweep.filter(row => [625, 650, 1100, 1425].includes(row.offset)),
      exact: await inspect({ files }, query),
      withSimulatedSemanticHit: await inspect({ files, semantic }, query),
    };
  } finally {
    index.db.close();
  }
}
main()
  .then(data => console.log(JSON.stringify(data, null, 2)))
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
