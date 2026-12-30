'use strict';
const { DOMParser } = require('@xmldom/xmldom');

const cache = new Map();
const nextRequest = new Map();
const sleep = require('node:timers/promises').setTimeout;

async function request(url, params, signal, headers = {}, xml = false) {
  const endpoint = new URL(url);
  endpoint.search = new URLSearchParams(params);
  const key = endpoint.href;
  // Never store authenticated responses or user files in this cache.
  const cached = cache.get(key);
  signal.throwIfAborted();
  if (cached?.until > Date.now()) return cached.value;
  const now = Date.now();
  const slot = Math.max(now, nextRequest.get(endpoint.host) || 0);
  nextRequest.set(endpoint.host, slot + (headers['X-Subscription-Token'] ? 1100 : 400));
  await sleep(slot - now, undefined, { signal });
  const response = await fetch(endpoint, {
    headers,
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 4000000) throw new Error('Source response too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  const value = xml ? raw : JSON.parse(raw);
  if (!Object.keys(headers).length && size < 300000) {
    if (cache.size >= 60) cache.delete(cache.keys().next().value);
    cache.set(key, { value, until: Date.now() + 300000 });
  }
  return value;
}

function parseArticles(xml) {
  const doc = new DOMParser({
    errorHandler: {
      error() {
        throw new Error('Invalid article XML');
      },
      fatalError() {
        throw new Error('Invalid article XML');
      },
    },
  }).parseFromString(xml, 'text/xml');
  if (doc.getElementsByTagName('ERROR').length || !doc.getElementsByTagName('PubmedArticleSet').length) {
    throw new Error('Missing PubMed records');
  }
  return Array.from(doc.getElementsByTagName('PubmedArticle'))
    .map(article => {
      const all = name => Array.from(article.getElementsByTagName(name));
      const first = name => all(name)[0]?.textContent || '';
      const pmid = first('PMID');
      const ids = Object.fromEntries(all('ArticleId').map(id => [id.getAttribute('IdType'), id.textContent]));
      const abstract = all('AbstractText')
        .map(t => t.textContent)
        .join(' ');
      return {
        pmid,
        doi: ids.doi,
        pmc: ids.pmc,
        title: first('ArticleTitle'),
        journal: first('Title'),
        year: all('PubDate')[0]?.textContent?.match(/\d{4}/)?.[0],
        authors: all('Author')
          .slice(0, 5)
          .map(a => a.getElementsByTagName('LastName')[0]?.textContent || a.textContent),
        url: 'https://pubmed.ncbi.nlm.nih.gov/' + pmid + '/',
        kind: abstract ? 'abstract' : 'metadata',
        preprint: all('PublicationType').some(t => t.textContent === 'Preprint'),
        text: abstract,
      };
    })
    .filter(row => /^\d+$/.test(row.pmid));
}

const ncbi = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
async function papers(query, signal) {
  const json = await request(
    ncbi + 'esearch.fcgi',
    { db: 'pubmed', term: query, retmode: 'json', retmax: 8, sort: 'relevance' },
    signal
  );
  const result = json.esearchresult;
  if (!Array.isArray(result?.idlist) || result.errorlist?.fieldsnotfound?.length) {
    throw new Error('Invalid PubMed query');
  }
  if (!result.idlist.length) return [];
  return parseArticles(
    await request(ncbi + 'efetch.fcgi', { db: 'pubmed', id: result.idlist.join(','), retmode: 'xml' }, signal, {}, true)
  );
}

const europe = 'https://www.ebi.ac.uk/europepmc/webservices/rest/';
async function europePmc(query, signal) {
  const json = await request(europe + 'search', { query, format: 'json', resultType: 'core', pageSize: 8 }, signal);
  return (json.resultList?.result || []).map(r => ({
    title: r.title,
    authors: r.authorString,
    year: r.pubYear,
    journal: r.journalTitle,
    pmid: r.pmid,
    pmc: r.pmcid,
    doi: r.doi,
    preprint: r.source === 'PPR',
    kind: r.abstractText ? 'abstract' : 'metadata',
    text: (r.abstractText || '').replace(/<[^>]+>/g, ' '),
    url: 'https://europepmc.org/article/' + encodeURIComponent(r.source) + '/' + encodeURIComponent(r.id),
  }));
}

async function fullText(id, signal) {
  if (!/^PMC\d+$/.test(id)) throw new Error('No open full text identifier');
  const xml = await request(ncbi + 'efetch.fcgi', { db: 'pmc', id: id.slice(3), retmode: 'xml' }, signal, {}, true);
  const body = new DOMParser({
    errorHandler: {
      error() {
        throw new Error('Invalid full text XML');
      },
      fatalError() {
        throw new Error('Invalid full text XML');
      },
    },
  })
    .parseFromString(xml, 'text/xml')
    .getElementsByTagName('body')[0];
  if (!body?.textContent) throw new Error('Full text unavailable');
  return body.textContent;
}

async function brave(query, signal, key) {
  if (!key) throw new Error('Configure a Brave API key in AI Search settings');
  const data = await request('https://api.search.brave.com/res/v1/llm/context', { q: query, count: 8 }, signal, {
    'X-Subscription-Token': key,
  });
  return (data.grounding?.generic || []).map(r => ({
    url: r.url,
    title: r.title,
    kind: 'web excerpts',
    text: (r.snippets || []).join('\n'),
  }));
}

async function related(query, signal) {
  if (!/^\d+$/.test(query)) throw Error('Expected PMID');
  const data = await request(
    ncbi + 'elink.fcgi',
    { dbfrom: 'pubmed', db: 'pubmed', id: query, linkname: 'pubmed_pubmed', retmode: 'json' },
    signal
  );
  const ids = data.linksets?.[0]?.linksetdbs?.[0]?.links?.filter(id => String(id) !== query).slice(0, 8);
  if (!ids?.length) return [];
  return parseArticles(
    await request(ncbi + 'efetch.fcgi', { db: 'pubmed', id: ids.join(','), retmode: 'xml' }, signal, {}, true)
  );
}
async function crossref(query, signal) {
  const json = await request('https://api.crossref.org/works', { 'query.bibliographic': query, rows: 6 }, signal);
  return (json.message?.items || []).map(r => ({
    title: r.title?.[0],
    doi: r.DOI,
    url: r.URL,
    kind: 'metadata',
    year: r.issued?.['date-parts']?.[0]?.[0],
    journal: r['container-title']?.[0],
    text: r.publisher || '',
  }));
}
async function openalex(query, signal) {
  const data = await request('https://api.openalex.org/works', { search: query, per_page: 6 }, signal);
  return (data.results || []).map(r => ({
    title: r.title,
    doi: r.doi?.replace(/^https:\/\/doi\.org\//i, ''),
    url: r.doi || r.id,
    year: r.publication_year,
    citations: r.cited_by_count,
    kind: 'metadata',
    preprint: r.type === 'preprint',
    text: r.primary_location?.source?.display_name || '',
    references: r.referenced_works?.slice(0, 5),
  }));
}
async function scholar(query, signal) {
  const data = await request(
    'https://api.semanticscholar.org/graph/v1/paper/search',
    {
      query,
      limit: 6,
      fields: 'title,year,externalIds,url,abstract,citationCount',
    },
    signal
  );
  return (data.data || []).map(r => ({
    title: r.title,
    year: r.year,
    url: r.url,
    doi: r.externalIds?.DOI,
    pmid: r.externalIds?.PubMed,
    citations: r.citationCount,
    kind: r.abstract ? 'abstract' : 'metadata',
    text: r.abstract || '',
  }));
}
module.exports = {
  providers: {
    pubmed: papers,
    europepmc: europePmc,
    web: brave,
    crossref,
    related,
    openalex,
    scholar,
    preprints: (q, signal) => europePmc('(' + q + ') AND SRC:PPR', signal),
  },
  parseArticles,
  fullText,
};
