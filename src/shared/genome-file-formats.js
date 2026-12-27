(function () {
  'use strict';

  function getGenomeFileFormat(filePath) {
    if (typeof filePath !== 'string') return null;
    if (/\.(?:fa|fasta|fas|fna)(?:\.gz)?$/i.test(filePath)) return 'fasta';
    if (/\.(?:gb|gbk|gbff|genbank)(?:\.gz)?$/i.test(filePath)) return 'genbank';
    return null;
  }

  // Both loaders consume the same records. Yield offsets so the UI can
  // periodically check cancellation without splitting the entire input.
  function* fastaLines(text, sequences, records) {
    let name;
    let chunks = [];
    const headers = new Map();
    const flush = () => {
      if (!name) return;
      if (!chunks.length) throw new Error('Empty FASTA record at line ' + headers.get(name));
      sequences[name] = chunks.join('');
      chunks = [];
    };
    let lineNumber = 0;
    for (let offset = 0; offset < text.length; ) {
      const next = text.indexOf('\n', offset);
      const end = next < 0 ? text.length : next;
      const line = text.slice(offset, end).trim();
      offset = end + 1;
      lineNumber++;
      if (line.startsWith('>')) {
        flush();
        name = line.slice(1).trim().split(/\s+/)[0];
        if (!name) throw new Error('Missing FASTA identifier at line ' + lineNumber);
        if (headers.has(name)) {
          throw new Error(
            'Duplicate FASTA identifier "' + name + '" at lines ' + headers.get(name) + ' and ' + lineNumber
          );
        }
        headers.set(name, lineNumber);
        if (records) records[name] = { title: line.slice(1), line: lineNumber };
      } else if (line && name) {
        chunks.push(line.replace(/\s+/g, '').toUpperCase());
      }
      yield offset;
    }
    flush();
    if (!name) throw new Error('No sequence records found in FASTA file');
  }

  function parseLocation(location) {
    const raw = String(location || '').replace(/\s+/g, '');
    const strand = /\bcomplement\(/i.test(raw) ? -1 : 1;
    const segments = [];
    let start = Infinity;
    let end = 0;
    for (const match of raw.matchAll(/(?:\b([A-Za-z][A-Za-z0-9_.]*):)?[<>]?(\d+)(?:(?:\.\.|\^)[<>]?(\d+))?/g)) {
      const a = Number(match[2]);
      const b = Number(match[3] || a);
      if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 1 || b < 1) return null;
      const segment = { start: Math.min(a, b), end: Math.max(a, b) };
      if (match[1]) segment.accession = match[1];
      segments.push(segment);
      start = Math.min(start, segment.start);
      end = Math.max(end, segment.end);
    }
    if (!segments.length) return null;
    return { start, end, strand, segments };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { getGenomeFileFormat, fastaLines, parseLocation };
  } else {
    globalThis.genomeFileFormats = { getGenomeFileFormat, fastaLines, parseLocation };
  }
})();
