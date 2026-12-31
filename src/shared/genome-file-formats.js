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
  function* fastaLines(text, sequences, records, checkpoint = 0) {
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
    const chunkSize = checkpoint > 0 ? checkpoint : Infinity;
    let nextCheckpoint = checkpoint;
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
        // Unwrapped records can be millions of bases on a single physical line.
        if (line.length <= chunkSize) {
          chunks.push(line.replace(/\s+/g, '').toUpperCase());
        } else {
          let normalized = '';
          for (let start = 0; start < line.length; start += chunkSize) {
            normalized += line
              .slice(start, start + chunkSize)
              .replace(/\s+/g, '')
              .toUpperCase();
            if (start + chunkSize < line.length) yield end - line.length + start + chunkSize;
          }
          chunks.push(normalized);
        }
      }
      if (offset >= nextCheckpoint) {
        yield offset;
        nextCheckpoint = offset + checkpoint;
      }
    }
    flush();
    if (!name) throw new Error('No sequence records found in FASTA file');
  }

  function serializeFasta(sequences, records) {
    // JS enumerates numeric keys first. Use the original header line as the order.
    const ids = Object.keys(sequences).sort(
      (a, b) => (records?.[a]?.line ?? Infinity) - (records?.[b]?.line ?? Infinity)
    );
    const fastaRecords = Object.create(null);
    let content = '';
    let line = 1;
    for (const id of ids) {
      const title = records?.[id]?.title ?? id;
      const sequence = sequences[id];
      if (
        !id ||
        /[\r\n]/.test(title) ||
        title.trim().split(/\s+/)[0] !== id ||
        typeof sequence !== 'string' ||
        !sequence ||
        /[>\s]/.test(sequence)
      ) {
        throw new Error('Invalid FASTA record. Check the title and sequence before saving.');
      }
      fastaRecords[id] = { title, line };
      content += '>' + title + '\n';
      for (let i = 0; i < sequence.length; i += 80) content += sequence.slice(i, i + 80) + '\n';
      line += 1 + Math.ceil(sequence.length / 80);
    }
    return { content, format: 'fasta', fastaRecords, ids };
  }

  function featureHeader(line) {
    return /^ {5}(\S+)\s+(.+)$/.exec(line);
  }

  // Keep the original text as slices, including line endings. Reject ambiguous record boundaries.
  function genbankBlocks(text) {
    const blocks = new Map();
    let end = 0;
    for (const match of text.matchAll(/^LOCUS\s+(\S+)[\s\S]*?^\/\/[ \t]*(?:\r?\n|$)/gm)) {
      if (text.slice(end, match.index).trim()) throw Error('Unsupported text between GenBank records');
      end = match.index + match[0].length;
      if (blocks.has(match[1])) throw Error('Duplicate GenBank record ' + match[1]);
      blocks.set(match[1], match[0]);
    }
    if (text.slice(end).trim() || !blocks.size) {
      throw Error('Unrecognized GenBank record boundaries. Keep the original file.');
    }
    return blocks;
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
    module.exports = { getGenomeFileFormat, fastaLines, serializeFasta, featureHeader, genbankBlocks, parseLocation };
  } else {
    globalThis.genomeFileFormats = {
      getGenomeFileFormat,
      fastaLines,
      serializeFasta,
      featureHeader,
      genbankBlocks,
      parseLocation,
    };
  }
})();
