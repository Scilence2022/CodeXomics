'use strict';
// @ts-check

/**
 * Pure Node.js FASTA and GenBank parser for headless (tab-independent) genome datasets.
 * Produces structured sequences, annotations, chromosome statistics, and feature counts
 * compatible with renderer GenomeAnalysisService / FeatureSearchService queries.
 */

function computeGcStats(sequence) {
  let gcCount = 0;
  let a = 0;
  let t = 0;
  let g = 0;
  let c = 0;
  let n = 0;
  let other = 0;
  for (let i = 0; i < sequence.length; i++) {
    const ch = sequence.charCodeAt(i);
    if (ch === 71 || ch === 103) {
      g++;
      gcCount++;
    } else if (ch === 67 || ch === 99) {
      c++;
      gcCount++;
    } else if (ch === 65 || ch === 97) {
      a++;
    } else if (ch === 84 || ch === 116) {
      t++;
    } else if (ch === 78 || ch === 110) {
      n++;
    } else {
      other++;
    }
  }
  const length = sequence.length;
  const gcPercent = length > 0 ? Math.round((gcCount / length) * 10000) / 100 : 0;
  return { length, gcCount, gcPercent, composition: { A: a, T: t, G: g, C: c, N: n, other } };
}

function parseFastaText(text) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('No sequence records found in FASTA file');
  }
  const sequences = Object.create(null);
  let currentSeq = null;
  let chunks = [];

  for (let offset = 0; offset < text.length; ) {
    const newline = text.indexOf('\n', offset);
    const lineEnd = newline === -1 ? text.length : newline;
    const trimmed = text.slice(offset, lineEnd).trim();
    offset = lineEnd + 1;

    if (trimmed.startsWith('>')) {
      if (currentSeq) {
        sequences[currentSeq] = chunks.join('');
      }
      const header = trimmed.slice(1).trim();
      const name = header.split(/\s+/)[0];
      if (!name) continue;
      currentSeq = name;
      chunks = [];
    } else if (trimmed && currentSeq) {
      chunks.push(trimmed.replace(/\s+/g, '').toUpperCase());
    }
  }

  if (currentSeq) {
    sequences[currentSeq] = chunks.join('');
  }

  const chromosomes = Object.keys(sequences).filter(chr => sequences[chr].length > 0);
  if (chromosomes.length === 0) {
    throw new Error('No sequence records found in FASTA file');
  }

  const annotations = Object.create(null);
  const chromosomeStats = Object.create(null);
  const topology = Object.create(null);
  let totalLength = 0;

  for (const chr of chromosomes) {
    annotations[chr] = [];
    topology[chr] = 'linear';
    const stats = computeGcStats(sequences[chr]);
    chromosomeStats[chr] = { length: stats.length, gcPercent: stats.gcPercent };
    totalLength += stats.length;
  }

  return {
    format: 'fasta',
    chromosomes,
    sequences,
    annotations,
    topology,
    chromosomeStats,
    totalLength,
    totalFeatures: 0,
    featureCounts: Object.create(null),
  };
}

function parseGenBankLocation(locationStr) {
  const raw = String(locationStr || '').replace(/\s+/g, '');
  const isComplement = raw.startsWith('complement(');
  const strand = isComplement ? -1 : 1;
  const coords = [];
  const rangePattern = /[<>]?(\d+)(?:\.\.[<>]?(\d+))?/g;
  let match;
  while ((match = rangePattern.exec(raw)) !== null) {
    const start = Number.parseInt(match[1], 10);
    const end = match[2] ? Number.parseInt(match[2], 10) : start;
    if (Number.isFinite(start) && Number.isFinite(end)) {
      coords.push({ start, end });
    }
  }
  if (coords.length === 0) {
    return { start: 1, end: 1, strand, segments: [] };
  }
  let minStart = coords[0].start;
  let maxEnd = coords[0].end;
  for (const seg of coords) {
    if (seg.start < minStart) minStart = seg.start;
    if (seg.end > maxEnd) maxEnd = seg.end;
  }
  return { start: minStart, end: maxEnd, strand, segments: coords };
}

function appendQualifier(qualifiers, key, value) {
  if (!key) return;
  if (qualifiers[key] === undefined) {
    qualifiers[key] = value;
  } else if (Array.isArray(qualifiers[key])) {
    qualifiers[key].push(value);
  } else {
    qualifiers[key] = [qualifiers[key], value];
  }
}

function finalizeQualifier(feature, key, rawParts) {
  if (!feature || !key) return;
  const joined = key === 'translation' ? rawParts.join('').replace(/\s+/g, '') : rawParts.join(' ');
  const cleaned = joined.replace(/^"(.*)"$/s, '$1').replace(/""/g, '"');
  appendQualifier(feature.qualifiers, key, cleaned);
}

function parseGenBankText(text) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('No records found in GenBank file');
  }

  const sequences = Object.create(null);
  const annotations = Object.create(null);
  const topology = Object.create(null);
  const seenLoci = new Set();

  let currentSeq = null;
  let originChunks = [];
  let inFeatures = false;
  let inOrigin = false;
  let features = [];
  let currentFeature = null;
  let locationParts = [];
  let readingLocation = false;
  let currentQualKey = null;
  let currentQualParts = [];

  const flushQualifier = () => {
    if (currentFeature && currentQualKey) {
      finalizeQualifier(currentFeature, currentQualKey, currentQualParts);
    }
    currentQualKey = null;
    currentQualParts = [];
  };

  const flushFeature = () => {
    flushQualifier();
    if (currentFeature) {
      if (readingLocation && locationParts.length) {
        const parsed = parseGenBankLocation(locationParts.join(''));
        currentFeature.start = parsed.start;
        currentFeature.end = parsed.end;
        currentFeature.strand = parsed.strand;
        if (parsed.segments.length > 1) currentFeature.segments = parsed.segments;
      }
      features.push(currentFeature);
    }
    currentFeature = null;
    locationParts = [];
    readingLocation = false;
  };

  const flushRecord = () => {
    flushFeature();
    if (currentSeq) {
      sequences[currentSeq] = originChunks.join('').toUpperCase();
      annotations[currentSeq] = features;
    }
    currentSeq = null;
    originChunks = [];
    features = [];
    inFeatures = false;
    inOrigin = false;
  };

  for (let offset = 0; offset < text.length; ) {
    const newline = text.indexOf('\n', offset);
    const lineEnd = newline === -1 ? text.length : newline;
    const line = text.slice(offset, lineEnd).replace(/\r$/, '');
    offset = lineEnd + 1;

    if (line.startsWith('LOCUS')) {
      if (currentSeq) flushRecord();
      const parts = line.trim().split(/\s+/);
      const locus = parts[1];
      if (!locus) continue;
      if (seenLoci.has(locus)) {
        throw new Error(
          `Duplicate GenBank LOCUS "${locus}". Open the records separately or use a GenBank file with unique LOCUS names.`
        );
      }
      seenLoci.add(locus);
      currentSeq = locus;
      topology[currentSeq] = parts.some(p => p.toLowerCase() === 'circular') ? 'circular' : 'linear';
      originChunks = [];
      features = [];
      inFeatures = false;
      inOrigin = false;
      continue;
    }

    if (!currentSeq) continue;

    if (line.startsWith('//')) {
      flushRecord();
      continue;
    }

    if (line.startsWith('FEATURES')) {
      inFeatures = true;
      inOrigin = false;
      continue;
    }

    if (line.startsWith('ORIGIN')) {
      flushFeature();
      inFeatures = false;
      inOrigin = true;
      continue;
    }

    if (inOrigin) {
      const seqPart = line.replace(/[^a-zA-Z]/g, '');
      if (seqPart) originChunks.push(seqPart);
      continue;
    }

    if (inFeatures) {
      // A new top-level section ends FEATURES
      if (line.length > 0 && line[0] !== ' ') {
        flushFeature();
        inFeatures = false;
        continue;
      }

      // Feature header line: 5 spaces then non-space feature key
      const featureMatch = /^ {5}(\S+)\s+(.+)$/.exec(line);
      if (featureMatch) {
        flushFeature();
        currentFeature = {
          type: featureMatch[1],
          start: 1,
          end: 1,
          strand: 1,
          qualifiers: Object.create(null),
        };
        locationParts = [featureMatch[2].trim()];
        readingLocation = true;
        continue;
      }

      // Qualifier or continuation line: 21 spaces (or indented >= 10 spaces)
      const trimmed = line.trim();
      if (!currentFeature || !trimmed) continue;

      if (trimmed.startsWith('/')) {
        if (readingLocation) {
          const parsed = parseGenBankLocation(locationParts.join(''));
          currentFeature.start = parsed.start;
          currentFeature.end = parsed.end;
          currentFeature.strand = parsed.strand;
          if (parsed.segments.length > 1) currentFeature.segments = parsed.segments;
          readingLocation = false;
        }
        flushQualifier();
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx === -1) {
          // Flag qualifier like /pseudo
          appendQualifier(currentFeature.qualifiers, trimmed.slice(1), true);
        } else {
          currentQualKey = trimmed.slice(1, eqIdx);
          currentQualParts = [trimmed.slice(eqIdx + 1)];
        }
      } else if (readingLocation) {
        locationParts.push(trimmed);
      } else if (currentQualKey) {
        currentQualParts.push(trimmed);
      }
    }
  }

  if (currentSeq) flushRecord();

  const chromosomes = Object.keys(sequences);
  if (chromosomes.length === 0) {
    throw new Error('No records found in GenBank file');
  }

  const chromosomeStats = Object.create(null);
  const featureCounts = Object.create(null);
  let totalLength = 0;
  let totalFeatures = 0;

  for (const chr of chromosomes) {
    const seq = sequences[chr] || '';
    const stats = computeGcStats(seq);
    chromosomeStats[chr] = { length: stats.length, gcPercent: stats.gcPercent };
    totalLength += stats.length;
    const chrFeatures = annotations[chr] || [];
    totalFeatures += chrFeatures.length;
    for (const feature of chrFeatures) {
      const type = feature.type || 'unknown';
      featureCounts[type] = (featureCounts[type] || 0) + 1;
    }
  }

  return {
    format: 'genbank',
    chromosomes,
    sequences,
    annotations,
    topology,
    chromosomeStats,
    totalLength,
    totalFeatures,
    featureCounts,
  };
}

function parseGenomeText(text, format) {
  if (format === 'fasta') return parseFastaText(text);
  if (format === 'genbank') return parseGenBankText(text);
  throw new Error(`Unsupported genome format: ${format}`);
}

const COMPLEMENT_MAP = {
  A: 'T',
  T: 'A',
  G: 'C',
  C: 'G',
  R: 'Y',
  Y: 'R',
  S: 'S',
  W: 'W',
  K: 'M',
  M: 'K',
  B: 'V',
  V: 'B',
  D: 'H',
  H: 'D',
  N: 'N',
  a: 't',
  t: 'a',
  g: 'c',
  c: 'g',
  r: 'y',
  y: 'r',
  s: 's',
  w: 'w',
  k: 'm',
  m: 'k',
  b: 'v',
  v: 'b',
  d: 'h',
  h: 'd',
  n: 'n',
};

function reverseComplement(seq) {
  let out = '';
  for (let i = seq.length - 1; i >= 0; i--) {
    const ch = seq[i];
    out += COMPLEMENT_MAP[ch] || ch;
  }
  return out;
}

const IUPAC_REGEX_MAP = {
  A: 'A',
  C: 'C',
  G: 'G',
  T: 'T',
  U: 'T',
  R: '[AG]',
  Y: '[CT]',
  S: '[GC]',
  W: '[AT]',
  K: '[GT]',
  M: '[AC]',
  B: '[CGT]',
  D: '[AGT]',
  H: '[ACT]',
  V: '[ACG]',
  N: '[ACGTN]',
};

function iupacToRegExp(motif) {
  const upper = String(motif || '')
    .trim()
    .toUpperCase();
  if (!upper || upper.length > 200) {
    throw new Error('Motif must be a non-empty DNA/IUPAC string up to 200 bases.');
  }
  let pattern = '';
  for (const ch of upper) {
    const mapped = IUPAC_REGEX_MAP[ch];
    if (!mapped) {
      throw new Error(`Invalid IUPAC nucleotide character in motif: '${ch}'`);
    }
    pattern += mapped;
  }
  return new RegExp(pattern, 'g');
}

module.exports = {
  computeGcStats,
  parseFastaText,
  parseGenBankText,
  parseGenBankLocation,
  parseGenomeText,
  reverseComplement,
  iupacToRegExp,
};
