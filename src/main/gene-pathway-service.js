const { setTimeout: delay } = require('node:timers/promises');

const GO_MAPPINGS = 'https://current.geneontology.org/ontology/external2go/';
const QUICK_GO = 'https://www.ebi.ac.uk/QuickGO/services/ontology/go/terms/';
const KEGG = 'https://rest.kegg.jp/';
const KEGG_MAP = /^(?:map|rn|ec|ko)\d{5}$/;
const GO_ID = /^GO:\d{7}$/;
const MAX_TERMS = 24;

function validateTerms(terms, pattern) {
  if (
    !Array.isArray(terms) ||
    terms.length > MAX_TERMS ||
    terms.some(term => typeof term !== 'string' || !pattern.test(term))
  ) {
    throw new Error('Invalid pathway query identifiers');
  }
  return new Set(terms);
}

function parseMappings(text, prefix, goIds) {
  const matches = [];
  for (const line of text.split('\n')) {
    const match = /^(\S+):([^\s]+)\s+>\s+GO:.+;\s*(GO:\d{7})\s*$/.exec(line);
    if (match?.[1] === prefix && goIds.has(match[3])) matches.push({ id: match[2], go: match[3] });
  }
  return matches;
}

function readKeggFields(entry) {
  const fields = new Map();
  let field = '';
  for (const line of entry.split('\n')) {
    field = line.slice(0, 12).trim() || field;
    if (!field) continue;
    const values = fields.get(field) || [];
    values.push(line.slice(12).trim());
    fields.set(field, values);
  }
  return fields;
}

class GenePathwayService {
  constructor(fetchRequest = globalThis.fetch) {
    this.fetch = fetchRequest;
    this.cache = new Map();
    this.nextKeggRequest = 0;
  }

  async read(url, signal, { allowMissing = false } = {}) {
    signal.throwIfAborted();
    const cached = this.cache.get(url);
    if (cached?.expires > Date.now()) return cached.text;

    if (url.startsWith(KEGG)) {
      const wait = Math.max(0, this.nextKeggRequest - Date.now());
      this.nextKeggRequest = Date.now() + wait + 375;
      await delay(wait, undefined, { signal });
    }
    const response = await this.fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(7000)]),
      redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (allowMissing && response.status === 404) return '';
      throw new Error(`Pathway source returned HTTP ${response.status}`);
    }
    const chunks = [];
    let byteLength = 0;
    for await (const chunk of response.body || []) {
      byteLength += chunk.byteLength;
      if (byteLength > 2 * 1024 * 1024) throw new Error('Pathway source response is too large');
      chunks.push(chunk);
    }
    const text = Buffer.concat(chunks, byteLength).toString('utf8');
    if (this.cache.size >= 64) this.cache.delete(this.cache.keys().next().value);
    this.cache.set(url, { text, expires: Date.now() + 30 * 60 * 1000 });
    return text;
  }

  async query(input, { signal = AbortSignal.timeout(17000) } = {}) {
    const goIds = validateTerms(input?.goIds, GO_ID);
    const ecNumbers = validateTerms(input?.ecNumbers, /^[1-7]\.\d{1,4}\.\d{1,4}\.\d{1,4}$/);
    const koIds = validateTerms(input?.koIds, /^K\d{5}$/);
    const taxon = typeof input.taxon === 'string' && /^\d{1,10}$/.test(input.taxon) ? input.taxon : '';
    const locus = typeof input.locus === 'string' && /^[a-z\d_.-]{1,64}$/i.test(input.locus) ? input.locus : '';
    const useKegg = input.useKegg === true;
    const unavailable = new Set();
    const trySource = async (source, operation, fallback) => {
      try {
        return await operation();
      } catch {
        unavailable.add(source);
        return fallback;
      }
    };

    const [metaCyc, kegg] = await Promise.all([
      goIds.size ? trySource('GO → MetaCyc', () => this.findMetaCyc(goIds, signal), []) : [],
      useKegg ? this.findKegg({ goIds, ecNumbers, koIds, taxon, locus }, signal, trySource) : [],
    ]);
    const pathways = [...kegg, ...metaCyc].sort(
      (a, b) =>
        Number(a.overview) - Number(b.overview) ||
        Number(b.geneLinked) - Number(a.geneLinked) ||
        Number(b.processMatch) - Number(a.processMatch) ||
        a.title.localeCompare(b.title) ||
        a.id.localeCompare(b.id)
    );
    if (signal.aborted) unavailable.add('Lookup time limit');
    return { pathways, unavailable: [...unavailable].sort() };
  }

  async findMetaCyc(goIds, signal) {
    const mapping = await this.read(GO_MAPPINGS + 'metacyc2go', signal);
    const hits = parseMappings(mapping, 'MetaCyc', goIds).filter(hit => /^[A-Z\d][A-Z\d_.+-]*$/.test(hit.id));
    const ids = [...new Set(hits.map(hit => hit.go))];
    if (!ids.length) return [];

    // The official cross-reference file also maps individual reactions. GO
    // aspect keeps molecular functions out of the pathway list.
    const response = JSON.parse(await this.read(QUICK_GO + ids.join(','), signal));
    if (!Array.isArray(response.results)) throw new Error('Invalid GO terms response');
    const processes = new Map(
      response.results
        .filter(term => term.aspect === 'biological_process' && !term.isObsolete)
        .map(term => [term.id, term.name])
    );
    const pathways = new Map();
    for (const { id, go } of hits) {
      if (!processes.has(go)) continue;
      if (!pathways.has(id)) {
        pathways.set(id, {
          id,
          title: id,
          source: 'MetaCyc',
          geneLinked: false,
          processMatch: true,
          overview: false,
          evidence: [],
        });
      }
      const evidence = `${go} · ${processes.get(go)}`;
      if (!pathways.get(id).evidence.includes(evidence)) pathways.get(id).evidence.push(evidence);
    }
    return [...pathways.values()];
  }

  async findKegg({ goIds, ecNumbers, koIds, taxon, locus }, signal, trySource) {
    const pathways = new Map();
    const getPathway = id => {
      const number = id.slice(-5);
      if (!pathways.has(number)) {
        pathways.set(number, {
          id: `map${number}`,
          title: `map${number}`,
          source: 'KEGG',
          geneLinked: false,
          processMatch: false,
          overview: /^(?:011|012)/.test(number),
          evidence: [],
        });
      }
      return pathways.get(number);
    };

    const [goReactions, gene] = await Promise.all([
      goIds.size
        ? trySource(
            'GO → KEGG reactions',
            async () =>
              parseMappings(await this.read(GO_MAPPINGS + 'kegg_reaction2go', signal), 'KEGG_REACTION', goIds),
            []
          )
        : [],
      taxon && locus ? trySource('KEGG gene lookup', () => this.findKeggGene(taxon, locus, signal), null) : null,
    ]);
    if (gene) {
      for (const line of gene.pathways) {
        const [id, ...title] = line.split(/\s+/);
        if (!id?.startsWith(gene.organism) || !/^[a-z][a-z\d]{2,3}\d{5}$/.test(id)) continue;
        const pathway = getPathway(id);
        pathway.id = id;
        pathway.title = title.join(' ') || id;
        pathway.geneLinked = true;
        const evidence = `KEGG gene ${gene.organism}:${locus}`;
        if (!pathway.evidence.includes(evidence)) pathway.evidence.push(evidence);
      }
    }

    const terms = new Map();
    for (const ec of ecNumbers) terms.set(`ec:${ec}`, [`EC ${ec}`]);
    for (const ko of koIds) terms.set(`ko:${ko}`, [`KO ${ko}`]);
    for (const { id, go } of goReactions) {
      if (!/^R\d{5}$/.test(id)) continue;
      const key = `rn:${id}`;
      terms.set(key, [...new Set([...(terms.get(key) || []), `${go} → ${id}`])]);
    }

    const identifiers = [...terms.keys()];
    for (let offset = 0; offset < identifiers.length && !signal.aborted; offset += 10) {
      const batch = identifiers.slice(offset, offset + 10);
      const links = await trySource(
        'KEGG pathway links',
        () => this.read(KEGG + 'link/pathway/' + batch.join('+'), signal, { allowMissing: true }),
        ''
      );
      for (const line of links.split('\n')) {
        const [term, target] = line.split('\t');
        const id = target?.trim().replace(/^path:/, '');
        if (!batch.includes(term) || !KEGG_MAP.test(id)) continue;
        const pathway = getPathway(id);
        pathway.evidence = [...new Set([...pathway.evidence, ...terms.get(term)])];
      }
    }

    // Fetch details for the candidate maps, using exact GO
    // DBLINKS. The separate GO → MetaCyc path covers GO-only BP queries.
    const maps = [...pathways.keys()].map(number => `map${number}`);
    for (let offset = 0; offset < maps.length && !signal.aborted; offset += 10) {
      const batch = maps.slice(offset, offset + 10);
      const details = await trySource(
        'KEGG pathway details',
        () => this.read(KEGG + 'get/' + batch.join('+'), signal),
        ''
      );
      for (const entry of details.split('///')) {
        const fields = readKeggFields(entry);
        const id = fields.get('ENTRY')?.[0]?.split(/\s+/)[0];
        if (!batch.includes(id)) continue;
        const pathway = getPathway(id);
        if (!pathway.geneLinked) pathway.title = fields.get('NAME')?.[0] || pathway.title;
        for (const link of fields.get('DBLINKS') || []) {
          if (!link.startsWith('GO:')) continue;
          for (const number of link.slice(3).trim().split(/\s+/)) {
            const go = `GO:${number}`;
            if (!goIds.has(go)) continue;
            pathway.processMatch = true;
            pathway.evidence.push(`${go} · pathway cross-reference`);
          }
        }
      }
    }
    return [...pathways.values()];
  }

  async findKeggGene(taxon, locus, signal) {
    const mapping = await this.read(KEGG + `link/genome/taxid:${taxon}`, signal, { allowMissing: true });
    const organisms = new Set();
    for (const line of mapping.split('\n')) {
      const [id, genome] = line.trim().split('\t');
      if (id === `taxid:${taxon}` && /^gn:[a-z][a-z\d]{2,3}$/.test(genome)) organisms.add(genome.slice(3));
    }
    if (organisms.size !== 1) return null;
    const [organism] = organisms;
    const text = await this.read(KEGG + `get/${organism}:${locus}`, signal, { allowMissing: true });
    const entry = readKeggFields(text);
    const entryLocus = entry.get('ENTRY')?.[0]?.split(/\s+/)[0];
    const entryOrganism = entry.get('ORGANISM')?.[0]?.split(/\s+/)[0];
    if (entryLocus !== locus || entryOrganism !== organism) return null;
    return { organism, pathways: entry.get('PATHWAY') || [] };
  }
}

module.exports = { GenePathwayService };
