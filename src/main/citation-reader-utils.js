'use strict';

const fs = require('node:fs/promises');
const path = require('path');
const { parseExternalToolURL } = require('./security-utils');

const BIOINFORMATICS_SHORTCUTS = Object.freeze([
  { label: 'PubMed', url: 'https://pubmed.ncbi.nlm.nih.gov/' },
  { label: 'PubMed Central (PMC)', url: 'https://pmc.ncbi.nlm.nih.gov/' },
  { label: 'UniProt', url: 'https://www.uniprot.org/' },
  { label: 'RCSB PDB', url: 'https://www.rcsb.org/' },
  { label: 'KEGG', url: 'https://www.genome.jp/kegg/' },
  { label: 'EcoCyc', url: 'https://ecocyc.org/' },
  { label: 'Reactome', url: 'https://reactome.org/' },
  { label: 'STRING', url: 'https://string-db.org/' },
  { label: 'AmiGO (Gene Ontology)', url: 'https://amigo.geneontology.org/' },
  { label: 'Ensembl', url: 'https://www.ensembl.org/' },
  { label: 'NCBI', url: 'https://www.ncbi.nlm.nih.gov/' },
  { label: 'EMBL-EBI', url: 'https://www.ebi.ac.uk/' },
  { label: 'bioRxiv', url: 'https://www.biorxiv.org/' },
]);

/**
 * Resolve user address-bar input into a validated HTTP(S) URL.
 * Supports full URLs, bare hostnames, and common bioinformatics identifiers
 * (PMID, PMC, DOI, PDB, UniProt, GO, EC, KEGG).
 */
function resolveCitationAddress(rawInput) {
  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 8192 || /[\r\n]/.test(trimmed)) return null;

  // Direct http(s) URL
  if (/^https?:\/\//i.test(trimmed)) {
    const url = parseExternalToolURL(trimmed);
    return url ? { url, resolvedFrom: 'url' } : null;
  }

  // Reject non-http(s) explicit schemes (javascript:, file:, data:, mailto:, etc.)
  const explicitScheme = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed);
  const knownPrefixes = new Set(['pmid', 'pmc', 'doi', 'pdb', 'uniprot', 'go', 'ec', 'kegg']);
  if (explicitScheme && !knownPrefixes.has(explicitScheme[1].toLowerCase())) {
    return null;
  }

  // Scientific identifiers
  let match;
  if ((match = /^pmid\s*[:\s]+(\d{1,10})$/i.exec(trimmed))) {
    return { url: new URL(`https://pubmed.ncbi.nlm.nih.gov/${match[1]}/`), resolvedFrom: 'pmid' };
  }
  if ((match = /^pmc\s*[:]?\s*(?:pmc)?(\d{1,10})$/i.exec(trimmed))) {
    return { url: new URL(`https://pmc.ncbi.nlm.nih.gov/articles/PMC${match[1]}/`), resolvedFrom: 'pmc' };
  }
  if ((match = /^(?:doi\s*[:\s]+)?(10\.\d{4,9}\/[^\s]+)$/i.exec(trimmed))) {
    return { url: new URL(`https://doi.org/${match[1]}`), resolvedFrom: 'doi' };
  }
  if ((match = /^pdb\s*[:\s]+([0-9][a-z0-9]{3})$/i.exec(trimmed))) {
    return { url: new URL(`https://www.rcsb.org/structure/${match[1].toUpperCase()}`), resolvedFrom: 'pdb' };
  }
  if ((match = /^uniprot\s*[:\s]+([A-Z0-9]{6,10}(?:-\d+)?)$/i.exec(trimmed))) {
    return {
      url: new URL(`https://www.uniprot.org/uniprotkb/${match[1].toUpperCase()}/entry`),
      resolvedFrom: 'uniprot',
    };
  }
  if ((match = /^(GO:\d{7})$/i.exec(trimmed))) {
    return { url: new URL(`https://amigo.geneontology.org/amigo/term/${match[1].toUpperCase()}`), resolvedFrom: 'go' };
  }
  if ((match = /^ec\s*[:\s]+(\d+(?:\.(?:\d+|-)){1,3})$/i.exec(trimmed))) {
    return { url: new URL(`https://enzyme.expasy.org/EC/${match[1]}`), resolvedFrom: 'ec' };
  }
  if ((match = /^kegg\s*[:\s]+([A-Za-z0-9:_-]+)$/i.exec(trimmed))) {
    return { url: new URL(`https://www.genome.jp/entry/${encodeURIComponent(match[1])}`), resolvedFrom: 'kegg' };
  }

  // Bare domain (e.g. pubmed.ncbi.nlm.nih.gov/28533366/)
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s]*)?$/i.test(trimmed)) {
    const url = parseExternalToolURL(`https://${trimmed}`);
    return url ? { url, resolvedFrom: 'url' } : null;
  }

  return null;
}

/**
 * Extract structured bioinformatics entity metadata from a citation URL.
 */
function extractCitationEntity(rawUrl) {
  const url = parseExternalToolURL(rawUrl);
  if (!url) return null;
  function decodeIdentifier(value) {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  const host = url.hostname.toLowerCase();
  const pathname = url.pathname || '';
  let match;

  if (host === 'pubmed.ncbi.nlm.nih.gov' && (match = /^\/(\d{1,10})(?:\/|$)/.exec(pathname))) {
    const id = match[1];
    return { type: 'pmid', id, label: `PMID:${id}`, canOpen3D: false };
  }
  if (host === 'pmc.ncbi.nlm.nih.gov' && (match = /^\/articles\/(PMC\d+)(?:\/|$)/i.exec(pathname))) {
    const id = match[1].toUpperCase();
    return { type: 'pmc', id, label: id, canOpen3D: false };
  }
  if ((match = /(?:^\/|\/doi\/(?:full\/|abs\/)?|\/article\/)(10\.\d{4,9}\/.+)$/.exec(pathname))) {
    const id = decodeIdentifier(match[1]).replace(/\/+$/, '');
    return { type: 'doi', id, label: `DOI:${id}`, canOpen3D: false };
  }
  if (
    (host === 'www.rcsb.org' || host === 'rcsb.org') &&
    (match = /^\/structure\/([0-9][a-z0-9]{3})(?:\/|$)/i.exec(pathname))
  ) {
    const id = match[1].toUpperCase();
    return { type: 'pdb', id, label: `PDB:${id}`, canOpen3D: true };
  }
  if (
    (host === 'www.uniprot.org' || host === 'uniprot.org') &&
    (match = /^\/uniprotkb\/([A-Z0-9]{6,10}(?:-\d+)?)(?:\/|$)/i.exec(pathname))
  ) {
    const id = match[1].toUpperCase();
    return { type: 'uniprot', id, label: `UniProt:${id}`, canOpen3D: !id.includes('-') };
  }
  if (host === 'amigo.geneontology.org' && (match = /^\/amigo\/term\/(GO:\d{7})(?:\/|$)/i.exec(pathname))) {
    const id = match[1].toUpperCase();
    return { type: 'go', id, label: id, canOpen3D: false };
  }
  if (host === 'enzyme.expasy.org' && (match = /^\/EC\/(\d+(?:\.(?:\d+|-)){1,3})(?:\/|$)/i.exec(pathname))) {
    const id = match[1];
    return { type: 'ec', id, label: `EC:${id}`, canOpen3D: false };
  }
  if (host === 'www.genome.jp' && (match = /^\/entry\/([^/]+)/i.exec(pathname))) {
    const id = decodeIdentifier(match[1]);
    return { type: 'kegg', id, label: `KEGG:${id}`, canOpen3D: false };
  }

  return null;
}

/**
 * Build a concise prompt for Workspace ChatBox referencing the active citation page
 * and an optional selected excerpt.
 */
function buildChatPromptFromCitation({ title = '', url = '', entity = null, selectionText = '' } = {}) {
  const safeUrl = parseExternalToolURL(url)?.href || '';
  const cleanTitle = String(title || '').trim();
  const cleanSelection = String(selectionText || '')
    .trim()
    .slice(0, 1500);
  const headerParts = [];
  if (cleanTitle) headerParts.push(cleanTitle);
  if (entity?.label && !cleanTitle.includes(entity.label)) headerParts.push(`(${entity.label})`);

  const lines = [];
  if (headerParts.length || safeUrl) {
    lines.push(`Reference: ${headerParts.join(' ')}${safeUrl ? ` — ${safeUrl}` : ''}`.trim());
  }
  if (cleanSelection) {
    lines.push('', `Selected excerpt:\n> ${cleanSelection.replace(/\r?\n/g, '\n> ')}`);
    lines.push('', 'Please explain this excerpt in the context of the current genome/gene.');
  } else {
    lines.push('', 'Please summarize how this reference relates to the current genome/gene.');
  }
  return lines.join('\n').trim();
}

function buildKnowledgeExtractionPromptFromCitation({ title = '', url = '', entity = null, selectionText = '' } = {}) {
  const safeUrl = parseExternalToolURL(url)?.href || '';
  const cleanTitle = String(title || '').trim();
  const cleanSelection = String(selectionText || '').trim().slice(0, 1500);
  const headerParts = [];
  if (cleanTitle) headerParts.push(cleanTitle);
  if (entity?.label && !cleanTitle.includes(entity.label)) headerParts.push(`(${entity.label})`);

  const lines = [];
  if (headerParts.length || safeUrl) {
    lines.push(`Reference: ${headerParts.join(' ')}${safeUrl ? ` — ${safeUrl}` : ''}`.trim());
  }
  if (cleanSelection) {
    lines.push('', `Selected excerpt:\n> ${cleanSelection.replace(/\r?\n/g, '\n> ')}`);
  }
  lines.push(
    '',
    'Please read this reference (call read_document if the page or PDF excerpt is truncated), check existing entries with kb_search, and extract or update the key biological findings into the active project Knowledge Base via kb_upsert with structured provenance, entities, and page/URL citations.'
  );
  return lines.join('\n').trim();
}

/**
 * Format a compact citation string suitable for pasting into notes or annotations.
 */
function formatCitationReference({ title = '', url = '', entity = null } = {}) {
  const safeUrl = parseExternalToolURL(url)?.href || '';
  const cleanTitle = String(title || '').trim();
  if (entity?.label && cleanTitle) return `${cleanTitle} (${entity.label}) ${safeUrl}`.trim();
  if (entity?.label) return `${entity.label} ${safeUrl}`.trim();
  if (cleanTitle) return `${cleanTitle} ${safeUrl}`.trim();
  return safeUrl;
}

// Serialize read-modify-write across all workspace windows. A failed write
// leaves the previous file intact and must not block subsequent operations.
class CitationBookmarkStore {
  constructor(directory) {
    this.file = path.join(directory, 'citation-bookmarks.json');
    this.pending = Promise.resolve();
  }

  async list() {
    await this.pending;
    return this.read();
  }

  async read() {
    try {
      const items = JSON.parse(await fs.readFile(this.file, 'utf8'));
      return items.filter(item => typeof item?.title === 'string' && parseExternalToolURL(item.url));
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  set(scope, reference, saved) {
    const operation = this.pending.then(async () => {
      const url = parseExternalToolURL(reference.url)?.href;
      if (!url) throw new Error('Invalid reference URL');
      const items = (await this.read()).filter(item => item.scope !== scope || item.url !== url);
      if (saved) items.unshift({ scope, url, title: reference.title || url, label: reference.entity?.label });
      const temporary = this.file + '.tmp';
      await fs.writeFile(temporary, JSON.stringify(items), { mode: 0o600 });
      await fs.rename(temporary, this.file);
    });
    this.pending = operation.catch(() => {});
    return operation;
  }
}

module.exports = {
  BIOINFORMATICS_SHORTCUTS,
  resolveCitationAddress,
  extractCitationEntity,
  buildChatPromptFromCitation,
  buildKnowledgeExtractionPromptFromCitation,
  formatCitationReference,
  CitationBookmarkStore,
};
