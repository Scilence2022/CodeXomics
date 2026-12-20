/**
 * PlasmidMapEngine - Pure circular plasmid computation, restriction analysis,
 * lane packing, anti-collision radial callout layout, and SVG geometry helpers.
 *
 * All functions are side-effect free and deterministic so they can run equally
 * well in the Electron renderer and in Node/Vitest unit tests.
 */

const PLASMID_FEATURE_PALETTE = {
  cds: { fill: '#10b981', stroke: '#047857', label: 'CDS' },
  gene: { fill: '#3b82f6', stroke: '#1d4ed8', label: 'gene' },
  promoter: { fill: '#f59e0b', stroke: '#b45309', label: 'promoter' },
  terminator: { fill: '#ef4444', stroke: '#b91c1c', label: 'terminator' },
  rep_origin: { fill: '#06b6d4', stroke: '#0e7490', label: 'rep_origin' },
  regulatory: { fill: '#8b5cf6', stroke: '#6d28d9', label: 'regulatory' },
  rbs: { fill: '#ec4899', stroke: '#be185d', label: 'RBS' },
  enhancer: { fill: '#d946ef', stroke: '#a21caf', label: 'enhancer' },
  primer_bind: { fill: '#14b8a6', stroke: '#0f766e', label: 'primer_bind' },
  protein_bind: { fill: '#f97316', stroke: '#c2410c', label: 'protein_bind' },
  trna: { fill: '#0ea5e9', stroke: '#0369a1', label: 'tRNA' },
  rrna: { fill: '#2563eb', stroke: '#1e40af', label: 'rRNA' },
  ncrna: { fill: '#6366f1', stroke: '#4338ca', label: 'ncRNA' },
  mrna: { fill: '#22c55e', stroke: '#15803d', label: 'mRNA' },
  repeat_region: { fill: '#64748b', stroke: '#334155', label: 'repeat_region' },
  mobile_element: { fill: '#a855f7', stroke: '#7e22ce', label: 'mobile_element' },
  polya_signal: { fill: '#fb7185', stroke: '#be123c', label: 'polyA_signal' },
  sig_peptide: { fill: '#84cc16', stroke: '#4d7c0f', label: 'sig_peptide' },
  misc_feature: { fill: '#6366f1', stroke: '#4338ca', label: 'misc_feature' },
  misc_binding: { fill: '#f97316', stroke: '#c2410c', label: 'misc_binding' },
  misc_recomb: { fill: '#eab308', stroke: '#a16207', label: 'misc_recomb' },
  ori_t: { fill: '#0891b2', stroke: '#155e75', label: 'oriT' },
};

const COMMON_CLONING_ENZYMES = [
  'EcoRI',
  'BamHI',
  'HindIII',
  'XbaI',
  'SpeI',
  'PstI',
  'SalI',
  'XhoI',
  'KpnI',
  'SacI',
  'NotI',
  'NheI',
  'NdeI',
  'NcoI',
  'AgeI',
  'BglII',
  'EcoRV',
  'SmaI',
  'ApaI',
  'ClaI',
  'MluI',
  'SacII',
  'SphI',
  'PacI',
  'AscI',
  'SbfI',
  'AvrII',
  'BsiWI',
  'MfeI',
  'PmeI',
  'SwaI',
  'AflII',
  'StuI',
  'HpaI',
  'PvuII',
  'ScaI',
  'AatII',
  'BspEI',
  'EagI',
  'FseI',
  'KasI',
  'NarI',
  'NruI',
  'PvuI',
  'SalI',
  'SnaBI',
  'XmaI',
];

const TYPE_IIS_CLONING_ENZYMES = [
  'BsaI',
  'BsmBI',
  'BbsI',
  'SapI',
  'Esp3I',
  'PaqCI',
  'BtgZI',
  'BfuAI',
  'EarI',
  'FokI',
  'BsmAI',
  'BspQI',
  'BsrDI',
  'BtsI',
  'HgaI',
  'MmeI',
];

const FALLBACK_ENZYMES = [
  { name: 'EcoRI', recognition: 'GAATTC', topCut: 1, bottomCut: 5 },
  { name: 'BamHI', recognition: 'GGATCC', topCut: 1, bottomCut: 5 },
  { name: 'HindIII', recognition: 'AAGCTT', topCut: 1, bottomCut: 5 },
  { name: 'XbaI', recognition: 'TCTAGA', topCut: 1, bottomCut: 5 },
  { name: 'SpeI', recognition: 'ACTAGT', topCut: 1, bottomCut: 5 },
  { name: 'PstI', recognition: 'CTGCAG', topCut: 5, bottomCut: 1 },
  { name: 'SalI', recognition: 'GTCGAC', topCut: 1, bottomCut: 5 },
  { name: 'XhoI', recognition: 'CTCGAG', topCut: 1, bottomCut: 5 },
  { name: 'KpnI', recognition: 'GGTACC', topCut: 5, bottomCut: 1 },
  { name: 'SacI', recognition: 'GAGCTC', topCut: 5, bottomCut: 1 },
  { name: 'NotI', recognition: 'GCGGCCGC', topCut: 2, bottomCut: 6 },
  { name: 'NheI', recognition: 'GCTAGC', topCut: 1, bottomCut: 5 },
  { name: 'NdeI', recognition: 'CATATG', topCut: 2, bottomCut: 4 },
  { name: 'NcoI', recognition: 'CCATGG', topCut: 1, bottomCut: 5 },
  { name: 'AgeI', recognition: 'ACCGGT', topCut: 1, bottomCut: 5 },
  { name: 'BglII', recognition: 'AGATCT', topCut: 1, bottomCut: 5 },
  { name: 'EcoRV', recognition: 'GATATC', topCut: 3, bottomCut: 3 },
  { name: 'SmaI', recognition: 'CCCGGG', topCut: 3, bottomCut: 3 },
  { name: 'BsaI', recognition: 'GGTCTC', topCut: 7, bottomCut: 11, isotype: 'typeIIs' },
  { name: 'BsmBI', recognition: 'CGTCTC', topCut: 7, bottomCut: 11, isotype: 'typeIIs' },
  { name: 'BbsI', recognition: 'GAAGAC', topCut: 8, bottomCut: 12, isotype: 'typeIIs' },
  { name: 'SapI', recognition: 'GCTCTTC', topCut: 8, bottomCut: 11, isotype: 'typeIIs' },
];

const STANDARD_CODON_TABLE = {
  TTT: 'F',
  TTC: 'F',
  TTA: 'L',
  TTG: 'L',
  CTT: 'L',
  CTC: 'L',
  CTA: 'L',
  CTG: 'L',
  ATT: 'I',
  ATC: 'I',
  ATA: 'I',
  ATG: 'M',
  GTT: 'V',
  GTC: 'V',
  GTA: 'V',
  GTG: 'V',
  TCT: 'S',
  TCC: 'S',
  TCA: 'S',
  TCG: 'S',
  CCT: 'P',
  CCC: 'P',
  CCA: 'P',
  CCG: 'P',
  ACT: 'T',
  ACC: 'T',
  ACA: 'T',
  ACG: 'T',
  GCT: 'A',
  GCC: 'A',
  GCA: 'A',
  GCG: 'A',
  TAT: 'Y',
  TAC: 'Y',
  TAA: '*',
  TAG: '*',
  CAT: 'H',
  CAC: 'H',
  CAA: 'Q',
  CAG: 'Q',
  AAT: 'N',
  AAC: 'N',
  AAA: 'K',
  AAG: 'K',
  GAT: 'D',
  GAC: 'D',
  GAA: 'E',
  GAG: 'E',
  TGT: 'C',
  TGC: 'C',
  TGA: '*',
  TGG: 'W',
  CGT: 'R',
  CGC: 'R',
  CGA: 'R',
  CGG: 'R',
  AGT: 'S',
  AGC: 'S',
  AGA: 'R',
  AGG: 'R',
  GGT: 'G',
  GGC: 'G',
  GGA: 'G',
  GGG: 'G',
};

const COMPLEMENT_IUPAC = {
  A: 'T',
  T: 'A',
  U: 'A',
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
};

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
  N: '[ACGT]',
};

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

const PLASMID_FEATURE_LAYOUTS = Object.freeze(['strand', 'backbone', 'outward', 'inward', 'type', 'functional']);

// Canonical biological priority for concentric "by feature type" tracks (inner -> outer).
const FEATURE_TYPE_TRACK_ORDER = Object.freeze([
  'cds',
  'gene',
  'mrna',
  'trna',
  'rrna',
  'ncrna',
  'sig_peptide',
  'mat_peptide',
  'rep_origin',
  'ori_t',
  'promoter',
  'rbs',
  'terminator',
  'enhancer',
  'regulatory',
  'protein_bind',
  'polya_signal',
  'mobile_element',
  'repeat_region',
  'primer_bind',
  'misc_binding',
  'misc_recomb',
  'misc_feature',
]);

// Semantic biological groups for concentric "by functional group" tracks (inner -> outer).
const FEATURE_FUNCTIONAL_GROUPS = Object.freeze([
  {
    key: 'coding',
    label: 'Coding & Genes',
    color: '#10b981',
    types: new Set([
      'cds',
      'gene',
      'mrna',
      'trna',
      'rrna',
      'ncrna',
      'sig_peptide',
      'mat_peptide',
      'orf',
      'exon',
      'intron',
    ]),
  },
  {
    key: 'replication',
    label: 'Replication & Structure',
    color: '#06b6d4',
    types: new Set(['rep_origin', 'ori_t', 'mobile_element', 'repeat_region', 'centromere', 'telomere', 'misc_recomb']),
  },
  {
    key: 'regulatory',
    label: 'Regulatory',
    color: '#f59e0b',
    types: new Set([
      'promoter',
      'rbs',
      'terminator',
      'enhancer',
      'regulatory',
      'polya_signal',
      'protein_bind',
      'operator',
      'attenuator',
      'misc_binding',
    ]),
  },
  {
    key: 'other',
    label: 'Other Features',
    color: '#6366f1',
    types: null,
  },
]);

class PlasmidMapEngine {
  static get FEATURE_PALETTE() {
    return PLASMID_FEATURE_PALETTE;
  }

  static get FEATURE_LAYOUTS() {
    return PLASMID_FEATURE_LAYOUTS;
  }

  static normalizeFeatureLayout(layout) {
    return PLASMID_FEATURE_LAYOUTS.includes(layout) ? layout : 'strand';
  }

  static normalizeFeatureTypeKey(type) {
    return (
      String(type || 'misc_feature')
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '') || 'misc_feature'
    );
  }

  static classifyFunctionalGroup(type) {
    const normalized = PlasmidMapEngine.normalizeFeatureTypeKey(type);
    for (const group of FEATURE_FUNCTIONAL_GROUPS) {
      if (!group.types || group.types.has(normalized)) return group;
    }
    return FEATURE_FUNCTIONAL_GROUPS[FEATURE_FUNCTIONAL_GROUPS.length - 1];
  }

  static get COMMON_CLONING_ENZYMES() {
    return COMMON_CLONING_ENZYMES;
  }

  static get TYPE_IIS_CLONING_ENZYMES() {
    return TYPE_IIS_CLONING_ENZYMES;
  }

  static reverseComplement(sequence) {
    if (!sequence) return '';
    let out = '';
    const upper = String(sequence).toUpperCase();
    for (let i = upper.length - 1; i >= 0; i--) {
      out += COMPLEMENT_IUPAC[upper[i]] || upper[i];
    }
    return out;
  }

  static computeSequenceStats(sequence) {
    const seq = typeof sequence === 'string' ? sequence.toUpperCase() : '';
    const length = seq.length;
    if (!length) {
      return { length: 0, a: 0, t: 0, g: 0, c: 0, other: 0, gcPercent: 0, atPercent: 0, mwKda: 0 };
    }
    let a = 0;
    let t = 0;
    let g = 0;
    let c = 0;
    let other = 0;
    for (let i = 0; i < length; i++) {
      const ch = seq.charCodeAt(i);
      if (ch === 65) a++;
      else if (ch === 84 || ch === 85) t++;
      else if (ch === 71) g++;
      else if (ch === 67) c++;
      else other++;
    }
    const valid = a + t + g + c;
    const gcPercent = valid > 0 ? ((g + c) / valid) * 100 : 0;
    const atPercent = valid > 0 ? ((a + t) / valid) * 100 : 0;
    // Standard approximation for circular dsDNA: ~617.96 Da/bp (dehydrated sodium-free) -> kDa
    const mwKda = (length * 617.96) / 1000;
    return { length, a, t, g, c, other, gcPercent, atPercent, mwKda };
  }

  /**
   * Computes circular sliding-window GC% and (G-C)/(G+C) profiles sampled into `binCount` bins.
   */
  static computeGCProfile(sequence, binCount = 180) {
    const seq = typeof sequence === 'string' ? sequence.toUpperCase() : '';
    const length = seq.length;
    if (!length) return { bins: [], skewBins: [], mean: 0.5, min: 0.5, max: 0.5 };
    const count = Math.max(12, Math.min(binCount, length));
    const windowSize = Math.max(4, Math.min(length, Math.round((length / count) * 2)));
    const half = Math.floor(windowSize / 2);
    const bins = new Array(count);
    const skewBins = new Array(count);
    let sum = 0;
    let min = 1;
    let max = 0;

    for (let b = 0; b < count; b++) {
      const center = Math.floor(((b + 0.5) / count) * length);
      let g = 0;
      let c = 0;
      let valid = 0;
      for (let offset = -half; offset < windowSize - half; offset++) {
        const idx = (((center + offset) % length) + length) % length;
        const ch = seq.charCodeAt(idx);
        if (ch === 71) {
          g++;
          valid++;
        } else if (ch === 67) {
          c++;
          valid++;
        } else if (ch === 65 || ch === 84 || ch === 85) {
          valid++;
        }
      }
      const gc = g + c;
      const value = valid > 0 ? gc / valid : 0.5;
      bins[b] = value;
      skewBins[b] = gc ? (g - c) / gc : 0;
      sum += value;
      if (value < min) min = value;
      if (value > max) max = value;
    }

    return { bins, skewBins, mean: sum / count, min, max };
  }

  /**
   * Extracts a feature's biological 5'->3' DNA sequence across 1 or more segments
   * (including cross-origin `join(...)` segments) and reverse-complements for `-` strand.
   */
  static extractFeatureSequence(sequence, segments, strand) {
    if (!sequence || !Array.isArray(segments) || !segments.length) return '';
    let joined = '';
    for (const seg of segments) {
      const start = Math.max(1, Math.min(sequence.length, Number(seg.start)));
      const end = Math.max(start, Math.min(sequence.length, Number(seg.end)));
      joined += sequence.slice(start - 1, end);
    }
    const isReverse = strand === -1 || strand === '-';
    return (isReverse ? PlasmidMapEngine.reverseComplement(joined) : joined).toUpperCase();
  }

  static translateDNA(dna, codonStart = 1) {
    if (!dna) return '';
    const offset = Math.max(0, (Number(codonStart) || 1) - 1);
    const seq = dna.toUpperCase().replace(/[^ACGTU]/g, 'N');
    let aa = '';
    for (let i = offset; i + 3 <= seq.length; i += 3) {
      const codon = seq.slice(i, i + 3).replace(/U/g, 'T');
      aa += STANDARD_CODON_TABLE[codon] || 'X';
    }
    return aa;
  }

  /**
   * Resolves a feature's visual color. Honors custom ApE / SnapGene / GenBank
   * color qualifiers when present in `type` mode, then falls back to the
   * semantic biological palette (or strand colors in `strand` mode).
   */
  static featureColor(feature, direction = 'unknown', colorMode = 'type') {
    if (colorMode === 'strand') {
      if (direction === 'forward') return { fill: '#3b82f6', stroke: '#1d4ed8', key: 'forward' };
      if (direction === 'reverse') return { fill: '#10b981', stroke: '#047857', key: 'reverse' };
      return { fill: '#64748b', stroke: '#334155', key: 'unknown' };
    }

    const rawType = String(feature?.type || 'misc_feature');
    const override = PlasmidMapEngine.featureColorOverride(feature);
    if (override) return { fill: override, stroke: PlasmidMapEngine.darkenHex(override, 28), key: rawType };

    const normalized = rawType.toLowerCase().replace(/[^a-z0-9_]/g, '');
    const entry = PLASMID_FEATURE_PALETTE[normalized] || PLASMID_FEATURE_PALETTE.misc_feature;
    return { fill: entry.fill, stroke: entry.stroke, key: rawType };
  }

  static featureColorOverride(feature) {
    const { ApEinfo_fwdcolor, color } = feature?.qualifiers || {};
    const raw =
      (Array.isArray(ApEinfo_fwdcolor) ? ApEinfo_fwdcolor[0] : ApEinfo_fwdcolor) ||
      (Array.isArray(color) ? color[0] : color);
    const hex = typeof raw === 'string' ? raw.trim() : '';
    if (!HEX_COLOR_RE.test(hex)) return null;
    return hex.length === 4 ? `#${hex.slice(1).replace(/./g, digit => digit + digit)}` : hex;
  }

  static darkenHex(hex, percent = 25) {
    let raw = hex.replace('#', '');
    if (raw.length === 3) {
      raw = raw
        .split('')
        .map(ch => ch + ch)
        .join('');
    }
    const factor = Math.max(0, 1 - percent / 100);
    const r = Math.round(parseInt(raw.slice(0, 2), 16) * factor);
    const g = Math.round(parseInt(raw.slice(2, 4), 16) * factor);
    const b = Math.round(parseInt(raw.slice(4, 6), 16) * factor);
    const toHex = n => n.toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  }

  /**
   * Converts a 0-based sequence coordinate to radians on the circular map.
   * At rotationDeg = 0, position 0 (start of bp 1) sits at 12 o'clock (-PI/2).
   */
  static baseToAngle(pos0, length, rotationDeg = 0) {
    if (!length || length <= 0) return -Math.PI / 2;
    const rotRad = (rotationDeg * Math.PI) / 180;
    return (pos0 / length) * Math.PI * 2 - Math.PI / 2 + rotRad;
  }

  /**
   * Converts an SVG point (x, y) back to a 1-based base coordinate on the circle.
   */
  static pointToBase(x, y, cx, cy, length, rotationDeg = 0) {
    return Math.floor(PlasmidMapEngine.pointToBaseOffset(x, y, cx, cy, length, rotationDeg)) + 1;
  }

  static pointToBaseOffset(x, y, cx, cy, length, rotationDeg = 0) {
    if (!length || length <= 0) return 0;
    const rawAngle = Math.atan2(y - cy, x - cx);
    const rotRad = (rotationDeg * Math.PI) / 180;
    let normalized = (rawAngle + Math.PI / 2 - rotRad) % (Math.PI * 2);
    if (normalized < 0) normalized += Math.PI * 2;
    return ((normalized / (Math.PI * 2)) * length) % length;
  }

  static polarToCartesian(cx, cy, radius, angleRad) {
    return {
      x: cx + radius * Math.cos(angleRad),
      y: cy + radius * Math.sin(angleRad),
    };
  }

  static formatCoord(n) {
    return Number(n).toFixed(2);
  }

  /**
   * Simple stroked arc path (used for viewport arc, selection arc, and legacy compatibility).
   */
  static arcPath(start0, span, length, radius, cx = 150, cy = 150, rotationDeg = 0) {
    if (span <= 0 || length <= 0) return '';
    const clampedSpan = Math.min(span, length);
    const a0 = PlasmidMapEngine.baseToAngle(start0, length, rotationDeg);
    const sweep = (clampedSpan / length) * Math.PI * 2;
    const pt = theta => {
      const p = PlasmidMapEngine.polarToCartesian(cx, cy, radius, theta);
      return `${PlasmidMapEngine.formatCoord(p.x)},${PlasmidMapEngine.formatCoord(p.y)}`;
    };
    const startPoint = pt(a0);
    const arc = (large, endpoint) => `A ${radius},${radius} 0 ${large} 1 ${endpoint}`;
    if (clampedSpan >= length) {
      return `M ${startPoint} ${arc(0, pt(a0 + Math.PI))} ${arc(0, startPoint)}`;
    }
    return `M ${startPoint} ${arc(sweep > Math.PI ? 1 : 0, pt(a0 + sweep))}`;
  }

  // Project a local glyph onto its lane. Horizontal edges become concentric
  // arcs so long features continue to follow the backbone at any rotation.
  static projectFeaturePath(path, { angle, radius, outerR, inward = false, cx, cy }) {
    const radial = y => (inward ? 2 * radius - outerR + y : outerR - y);
    const project = (x, y) => {
      const point = PlasmidMapEngine.polarToCartesian(cx, cy, radial(y), angle + x / radius);
      return `${PlasmidMapEngine.formatCoord(point.x)},${PlasmidMapEngine.formatCoord(point.y)}`;
    };
    const result = [];
    let startX;
    let startY;
    let x;
    let y;

    const lineTo = (endX, endY) => {
      const sweep = (endX - x) / radius;
      if (endY === y && sweep !== 0) {
        const steps = Math.ceil(Math.abs(sweep) / Math.PI);
        const r = PlasmidMapEngine.formatCoord(radial(y));
        for (let i = 1; i <= steps; i++) {
          result.push(`A ${r},${r} 0 0 ${sweep > 0 ? 1 : 0} ${project(x + ((endX - x) * i) / steps, y)}`);
        }
      } else {
        const steps = Math.max(1, Math.ceil(Math.abs(sweep) / 0.12));
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          result.push(`L ${project(x + (endX - x) * t, y + (endY - y) * t)}`);
        }
      }
      x = endX;
      y = endY;
    };

    for (const [command, ...coords] of path) {
      if (command === 'M') {
        [x, y] = coords;
        [startX, startY] = coords;
        result.push(`M ${project(x, y)}`);
      } else if (command === 'L') {
        lineTo(...coords);
      } else if (command === 'Z') {
        lineTo(startX, startY);
        result.push('Z');
      } else {
        const [endX, endY] = coords.slice(-2);
        const steps = Math.max(6, Math.ceil(Math.abs(endX - x) / radius / 0.08));
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          const u = 1 - t;
          const [a, b, c, d] = coords;
          const point =
            command === 'Q'
              ? [u * u * x + 2 * u * t * a + t * t * endX, u * u * y + 2 * u * t * b + t * t * endY]
              : [
                  u ** 3 * x + 3 * u * u * t * a + 3 * u * t * t * c + t ** 3 * endX,
                  u ** 3 * y + 3 * u * u * t * b + 3 * u * t * t * d + t ** 3 * endY,
                ];
          result.push(`L ${project(...point)}`);
        }
        x = endX;
        y = endY;
      }
    }

    return result.join(' ');
  }

  /**
   * Builds a filled circular directional arrow ribbon from innerR to outerR.
   * Supports flush seam caps (`headCap: false`) so cross-origin compound features
   * connect seamlessly across 12 o'clock while placing the arrowhead at the true 3' end.
   */
  static directionalArcPath({
    start0,
    span,
    length,
    innerR,
    outerR,
    direction = 'forward',
    cx = 310,
    cy = 280,
    rotationDeg = 0,
    headCap = true,
    tailCap = true,
    flare = 1.6,
  }) {
    if (span <= 0 || length <= 0 || outerR <= innerR) return '';

    const fmt = (r, theta) => {
      const p = PlasmidMapEngine.polarToCartesian(cx, cy, r, theta);
      return `${PlasmidMapEngine.formatCoord(p.x)},${PlasmidMapEngine.formatCoord(p.y)}`;
    };

    const fullCircle = span >= length;
    const midR = (innerR + outerR) / 2;
    const bandWidth = outerR - innerR;

    if (fullCircle) {
      const a0 = PlasmidMapEngine.baseToAngle(start0, length, rotationDeg);
      const aHalf = a0 + Math.PI;
      return [
        `M ${fmt(outerR, a0)}`,
        `A ${outerR},${outerR} 0 0 1 ${fmt(outerR, aHalf)}`,
        `A ${outerR},${outerR} 0 0 1 ${fmt(outerR, a0)}`,
        `L ${fmt(innerR, a0)}`,
        `A ${innerR},${innerR} 0 0 0 ${fmt(innerR, aHalf)}`,
        `A ${innerR},${innerR} 0 0 0 ${fmt(innerR, a0)}`,
        'Z',
      ].join(' ');
    }

    let a0 = PlasmidMapEngine.baseToAngle(start0, length, rotationDeg);
    let sweep = (span / length) * Math.PI * 2;
    const minSweep = 0.024; // ~1.4 deg so tiny promoters/RBS stay clickable and visible
    if (sweep < minSweep) {
      const delta = minSweep - sweep;
      if (!tailCap && headCap) {
        sweep = minSweep;
      } else if (tailCap && !headCap) {
        a0 -= delta;
        sweep = minSweep;
      } else {
        a0 -= delta / 2;
        sweep = minSweep;
      }
    }
    const a1 = a0 + sweep;
    const showArrow = headCap && (direction === 'forward' || direction === 'reverse');

    if (!showArrow) {
      const large = sweep > Math.PI ? 1 : 0;
      return [
        `M ${fmt(outerR, a0)}`,
        `A ${outerR},${outerR} 0 ${large} 1 ${fmt(outerR, a1)}`,
        `L ${fmt(innerR, a1)}`,
        `A ${innerR},${innerR} 0 ${large} 0 ${fmt(innerR, a0)}`,
        'Z',
      ].join(' ');
    }

    // Arrowhead angular depth proportional to ribbon thickness, capped at 48% of feature sweep
    const idealHeadAngle = (bandWidth * 1.15) / Math.max(midR, 20);
    const headAngle = Math.min(sweep * 0.48, Math.max(0.032, idealHeadAngle));
    const outerFlare = outerR + flare;
    const innerFlare = Math.max(4, innerR - flare);

    if (direction === 'forward') {
      if (sweep <= headAngle * 1.15) {
        // Compact triangular arrow pointing clockwise
        return [`M ${fmt(outerFlare, a0)}`, `L ${fmt(midR, a1)}`, `L ${fmt(innerFlare, a0)}`, 'Z'].join(' ');
      }
      const aBody = a1 - headAngle;
      const bodySweep = aBody - a0;
      const large = bodySweep > Math.PI ? 1 : 0;
      return [
        `M ${fmt(outerR, a0)}`,
        `A ${outerR},${outerR} 0 ${large} 1 ${fmt(outerR, aBody)}`,
        `L ${fmt(outerFlare, aBody)}`,
        `L ${fmt(midR, a1)}`,
        `L ${fmt(innerFlare, aBody)}`,
        `L ${fmt(innerR, aBody)}`,
        `A ${innerR},${innerR} 0 ${large} 0 ${fmt(innerR, a0)}`,
        'Z',
      ].join(' ');
    }

    // Reverse arrow pointing counter-clockwise toward a0
    if (sweep <= headAngle * 1.15) {
      return [`M ${fmt(outerFlare, a1)}`, `L ${fmt(midR, a0)}`, `L ${fmt(innerFlare, a1)}`, 'Z'].join(' ');
    }
    const aBody = a0 + headAngle;
    const bodySweep = a1 - aBody;
    const large = bodySweep > Math.PI ? 1 : 0;
    return [
      `M ${fmt(midR, a0)}`,
      `L ${fmt(outerFlare, aBody)}`,
      `L ${fmt(outerR, aBody)}`,
      `A ${outerR},${outerR} 0 ${large} 1 ${fmt(outerR, a1)}`,
      `L ${fmt(innerR, a1)}`,
      `A ${innerR},${innerR} 0 ${large} 0 ${fmt(innerR, aBody)}`,
      `L ${fmt(innerFlare, aBody)}`,
      'Z',
    ].join(' ');
  }

  /**
   * Builds a crisp, single-barbed half-arrow (harpoon) path curved along an outer
   * concentric ring. The flat inner edge hugs `radius` facing the plasmid DNA,
   * while a single outer barb marks the 3' direction (clockwise for forward,
   * counter-clockwise for reverse).
   */
  static primerHalfArrowPath({
    start0,
    span,
    length,
    radius,
    direction = 'forward',
    cx = 320,
    cy = 230,
    rotationDeg = 0,
    shaftWidth = 1.8,
    barbHeight = 4.2,
    minSweep = 0.075,
  }) {
    if (span <= 0 || length <= 0 || radius <= 0) return '';

    const fmt = (r, theta) => {
      const p = PlasmidMapEngine.polarToCartesian(cx, cy, r, theta);
      return `${PlasmidMapEngine.formatCoord(p.x)},${PlasmidMapEngine.formatCoord(p.y)}`;
    };

    let a0 = PlasmidMapEngine.baseToAngle(start0, length, rotationDeg);
    let sweep = Math.min((span / length) * Math.PI * 2, Math.PI * 1.98);
    if (sweep < minSweep) {
      a0 -= (minSweep - sweep) / 2;
      sweep = minSweep;
    }
    const a1 = a0 + sweep;

    const innerR = radius;
    const shaftOuterR = radius + shaftWidth;
    const barbOuterR = shaftOuterR + barbHeight;
    const rInner = PlasmidMapEngine.formatCoord(innerR);
    const rShaft = PlasmidMapEngine.formatCoord(shaftOuterR);
    const headAngle = Math.min(sweep * 0.45, Math.max(0.036, 6.5 / Math.max(radius, 20)));
    const fullLarge = sweep > Math.PI ? 1 : 0;

    if (direction === 'reverse') {
      const aHead = a0 + headAngle;
      const bodyLarge = a1 - aHead > Math.PI ? 1 : 0;
      return [
        `M ${fmt(innerR, a0)}`,
        `L ${fmt(barbOuterR, aHead)}`,
        `L ${fmt(shaftOuterR, aHead)}`,
        `A ${rShaft},${rShaft} 0 ${bodyLarge} 1 ${fmt(shaftOuterR, a1)}`,
        `L ${fmt(innerR, a1)}`,
        `A ${rInner},${rInner} 0 ${fullLarge} 0 ${fmt(innerR, a0)}`,
        'Z',
      ].join(' ');
    }

    const aHead = a1 - headAngle;
    const bodyLarge = aHead - a0 > Math.PI ? 1 : 0;
    return [
      `M ${fmt(innerR, a0)}`,
      `L ${fmt(shaftOuterR, a0)}`,
      `A ${rShaft},${rShaft} 0 ${bodyLarge} 1 ${fmt(shaftOuterR, aHead)}`,
      `L ${fmt(barbOuterR, aHead)}`,
      `L ${fmt(innerR, a1)}`,
      `A ${rInner},${rInner} 0 ${fullLarge} 0 ${fmt(innerR, a0)}`,
      'Z',
    ].join(' ');
  }

  /**
   * Packs bound primers into non-overlapping concentric lanes outside the plasmid
   * DNA circle (`baseR`). Accounts for the minimum visual angular sweep of short
   * oligos and optional outer feature `obstacles` so primers hug the backbone
   * closely where space is open and step outside overlapping outer features.
   */
  static assignPrimerLanes(primers, length, options = {}) {
    const {
      baseR = 142,
      shaftWidth = 1.8,
      barbHeight = 4.2,
      laneGap = 2.8,
      obstacleGap = 3,
      minSweep = 0.075,
      padRad = 0.02,
      obstacles = [],
    } = options;

    const laneMap = new Map();
    if (!Array.isArray(primers) || !primers.length || !length || length <= 0) {
      return { laneMap, laneCount: 0, maxOuterR: baseR };
    }

    const glyphHeight = shaftWidth + barbHeight;
    const step = glyphHeight + laneGap;
    const minSpanBases = (minSweep / (Math.PI * 2)) * length;
    const padBases = (padRad / (Math.PI * 2)) * length;

    const wrapInterval = (lo, hi) => {
      if (hi - lo >= length) return [[0, length]];
      if (lo < 0) {
        return [
          [0, hi],
          [length + lo, length],
        ];
      }
      if (hi > length) {
        return [
          [lo, length],
          [0, hi - length],
        ];
      }
      return [[lo, hi]];
    };

    const toIntervals = primer => {
      const rawStart0 = primer.start - 1;
      const rawSpan = Math.max(1, primer.end - primer.start + 1);
      let s = rawStart0;
      let span = rawSpan;
      if (span < minSpanBases) {
        s -= (minSpanBases - span) / 2;
        span = minSpanBases;
      }
      return wrapInterval(s - padBases, s + span + padBases);
    };

    const normalizedObstacles = obstacles
      .filter(obs => obs && Number.isFinite(obs.outerR) && Array.isArray(obs.segments) && obs.segments.length)
      .map(obs => ({
        outerR: obs.outerR,
        intervals: obs.segments.flatMap(seg => wrapInterval(seg.start - 1 - padBases, seg.end + padBases)),
      }));

    const overlaps = (aList, bList) => {
      for (const [a0, a1] of aList) {
        for (const [b0, b1] of bList) {
          if (a0 < b1 && b0 < a1) return true;
        }
      }
      return false;
    };

    const indexed = primers.map((primer, index) => ({
      index,
      start: primer.start,
      strand: primer.strand === -1 ? -1 : 1,
      intervals: toIntervals(primer),
    }));
    indexed.sort((a, b) => a.start - b.start || b.strand - a.strand || a.index - b.index);

    const placedItems = [];
    let maxOuterR = baseR;
    let maxLane = -1;

    for (const item of indexed) {
      let candidateR = baseR;
      for (const obs of normalizedObstacles) {
        if (overlaps(item.intervals, obs.intervals)) {
          candidateR = Math.max(candidateR, obs.outerR + obstacleGap);
        }
      }

      let shifted = true;
      while (shifted) {
        shifted = false;
        for (const existing of placedItems) {
          if (!overlaps(item.intervals, existing.intervals)) continue;
          if (candidateR < existing.outerR + laneGap && existing.innerR < candidateR + glyphHeight + laneGap) {
            candidateR = existing.outerR + laneGap;
            shifted = true;
          }
        }
      }

      const innerR = candidateR;
      const outerR = innerR + glyphHeight;
      const lane = Math.max(0, Math.round((innerR - baseR) / step));
      placedItems.push({ intervals: item.intervals, innerR, outerR });
      laneMap.set(item.index, { lane, innerR, outerR, midR: innerR + glyphHeight / 2 });
      if (outerR > maxOuterR) maxOuterR = outerR;
      if (lane > maxLane) maxLane = lane;
    }

    return { laneMap, laneCount: maxLane + 1, maxOuterR };
  }

  /**
   * Computes which segments of a feature get arrowheads vs flush origin joins.
   */
  static computeSegmentCaps(segments, length, direction) {
    const count = segments.length;
    if (count === 0) return [];
    if (count === 1) {
      return [{ headCap: direction !== 'unknown', tailCap: true }];
    }

    // Detect if two segments meet seamlessly across the circular origin (end === length, next start === 1)
    const wrapsOrigin = segments.some((seg, i) => {
      const next = segments[(i + 1) % count];
      return seg.end === length && next.start === 1;
    });

    if (direction === 'forward') {
      return segments.map((seg, i) => ({
        headCap: i === count - 1,
        tailCap: i === 0 && !(wrapsOrigin && seg.start === 1),
      }));
    }
    if (direction === 'reverse') {
      return segments.map((seg, i) => ({
        headCap: i === 0,
        tailCap: i === count - 1 && !(wrapsOrigin && seg.end === length),
      }));
    }
    return segments.map(() => ({ headCap: false, tailCap: true }));
  }

  /**
   * Text colour (white or near-black) with the better WCAG-style contrast on `background`.
   */
  static contrastTextColor(background) {
    const raw = String(background || '').trim();
    let r;
    let g;
    let b;
    const hex = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    const rgb = raw.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i);
    if (hex) {
      const h = hex[1].length === 3 ? hex[1].replace(/./g, c => c + c) : hex[1];
      r = parseInt(h.slice(0, 2), 16);
      g = parseInt(h.slice(2, 4), 16);
      b = parseInt(h.slice(4, 6), 16);
    } else if (rgb) {
      [r, g, b] = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    } else {
      return '#1f2937';
    }
    const lin = v => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const luminance = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    return luminance > 0.218 ? '#1f2937' : '#ffffff';
  }

  /**
   * Approximate rendered width of `text` at `fontSize` px for a proportional sans-serif font.
   */
  static estimateTextWidth(text, fontSize) {
    let units = 0;
    for (const ch of String(text || '')) {
      if ("iljtfI.,:;'|!()[] ".includes(ch)) units += 0.34;
      else if ('mwMW@%'.includes(ch)) units += 0.86;
      else if (/[A-Z0-9]/.test(ch)) units += 0.66;
      else if (ch.charCodeAt(0) > 0x2e80) units += 1;
      else units += 0.55;
    }
    return units * Number(fontSize || 10);
  }

  /**
   * SVG path that text can follow on a circle. The path is flipped on the lower half so
   * the text always reads left-to-right; `baselineR` must already account for that flip.
   */
  static arcTextPath(cx, cy, radius, centerAngle, halfSweep) {
    const flipped = Math.sin(centerAngle) > 0;
    const a0 = centerAngle - halfSweep;
    const a1 = centerAngle + halfSweep;
    const point = angle => {
      const p = PlasmidMapEngine.polarToCartesian(cx, cy, radius, angle);
      return `${PlasmidMapEngine.formatCoord(p.x)},${PlasmidMapEngine.formatCoord(p.y)}`;
    };
    const d = flipped
      ? `M ${point(a1)} A ${radius},${radius} 0 0 0 ${point(a0)}`
      : `M ${point(a0)} A ${radius},${radius} 0 0 1 ${point(a1)}`;
    return { d, flipped };
  }

  /**
   * Greedy angular packing of names around one or more concentric label lanes.
   * `items`: `[{ angle, widthPx, priority }]`. Lane `l` sits at `baseRadius + l * laneStep`.
   * Returns `{ placed: [{ ...item, lane, radius, halfSweep }], dropped }`.
   */
  static layoutArcLabels(items, options = {}) {
    const { baseRadius = 170, laneStep = 14, maxLanes = 2, gapPx = 4 } = options;
    const TAU = Math.PI * 2;
    const norm = a => ((a % TAU) + TAU) % TAU;
    const laneIntervals = Array.from({ length: Math.max(1, maxLanes) }, () => []);
    const overlaps = (list, start, half) =>
      list.some(other => {
        const gap = Math.abs(norm(start - other.center + Math.PI) - Math.PI);
        return gap < half + other.half;
      });

    const ordered = [...(items || [])].sort((a, b) => (b.priority || 0) - (a.priority || 0));
    const placed = [];
    const dropped = [];
    for (const item of ordered) {
      let done = false;
      for (let lane = 0; lane < laneIntervals.length && !done; lane++) {
        const radius = baseRadius + lane * laneStep;
        const half = (item.widthPx / 2 + gapPx / 2) / radius;
        if (half >= Math.PI / 2) continue;
        if (overlaps(laneIntervals[lane], item.angle, half)) continue;
        laneIntervals[lane].push({ center: item.angle, half });
        placed.push({ ...item, lane, radius, halfSweep: Math.max(0, half - gapPx / 2 / radius) });
        done = true;
      }
      if (!done) dropped.push(item);
    }
    return { placed, dropped };
  }

  /**
   * Assigns concentric lanes to features on a circular sequence according to `layout`:
   * - `strand` (default): forward packs outward, reverse packs inward, unknown shares outward (or backbone).
   * - `backbone`: compact SnapGene-style single ring straddling the backbone (or `outerBaseR` if shifted).
   * - `outward`: all strands pack collision-free outward from `outerBaseR` (leaves interior clean for GC/scale).
   * - `inward`: all strands pack collision-free inward from `backboneR - 4` (leaves exterior clean for enzymes/primers).
   * - `type`: one dedicated concentric ring per present feature type (biological priority order, capped at `maxTypeTracks`).
   * - `functional`: concentric rings grouped by biological role (Coding & Genes, Replication & Structure, Regulatory, Other).
   *
   * Returns `{ laneMap: Map<index, { lane, innerR, outerR, midR, trackKey? }>, maxOuterR, minInnerR, thickness, trackGuides }`.
   */
  static assignFeatureLanes(entries, length, options = {}) {
    const {
      backboneR = 148,
      bandThickness = 11,
      laneGap = 3.5,
      padBases = null,
      outerBaseR = backboneR + 4,
      maxOutwardLanes = 4,
      maxInwardLanes = 3,
      maxTypeTracks = 8,
      layout = 'strand',
    } = options;

    const mode = PlasmidMapEngine.normalizeFeatureLayout(layout);
    const regularPad = padBases ?? Math.max(1, Math.round(length * 0.003));
    const microPad = padBases ?? Math.max(1, Math.round(length * 0.002));
    const microThreshold = Math.max(2, length * 0.008);

    const toLinearIntervals = (entry, totalSpan, useInnerFloor = false) => {
      const basePad = totalSpan <= microThreshold ? microPad : regularPad;
      // Reserve the displayed width even for point features crossing the seam.
      const minRadius = useInnerFloor
        ? Math.max(46, backboneR - 4 - (maxInwardLanes - 1) * (bandThickness + laneGap) - bandThickness / 2)
        : backboneR;
      const minBases = ((entry.minGlyphWidth || 0) * length) / (2 * Math.PI * minRadius);
      const intervals = [];
      for (const seg of entry.segments) {
        const pad = Math.max(basePad, (minBases - (seg.end - seg.start + 1)) / 2);
        const s = Math.max(0, seg.start - 1 - pad);
        const e = Math.min(length, seg.end + pad);
        intervals.push([s, e]);
        if (seg.start - 1 - pad < 0) {
          intervals.push([length + (seg.start - 1 - pad), length]);
        }
        if (seg.end + pad > length) {
          intervals.push([0, seg.end + pad - length]);
        }
      }
      return intervals;
    };

    const overlaps = (aList, bList) => {
      for (const [a0, a1] of aList) {
        for (const [b0, b1] of bList) {
          if (a0 < b1 && b0 < a1) return true;
        }
      }
      return false;
    };

    const packGroup = (groupItems, maxLanes = Infinity, existingLanes = null) => {
      // Longer features sit closer to the backbone for visual stability (SnapGene convention)
      const sorted = [...groupItems].sort((a, b) => b.totalSpan - a.totalSpan || a.start - b.start);
      const lanes = existingLanes ? existingLanes.map(lane => [...lane]) : [];
      const assignments = new Map();
      for (const item of sorted) {
        let placed = -1;
        for (let l = 0; l < lanes.length; l++) {
          if (!lanes[l].some(existing => overlaps(item.intervals, existing))) {
            lanes[l].push(item.intervals);
            placed = l;
            break;
          }
        }
        if (placed === -1) {
          if (lanes.length < maxLanes) {
            placed = lanes.length;
            lanes.push([item.intervals]);
          } else {
            // Cap radial stack depth by placing overflow micro/dense features in the least-crowded outer lane
            let bestLane = lanes.length - 1;
            let bestCollisions = Infinity;
            for (let l = Math.max(0, lanes.length - 2); l < lanes.length; l++) {
              const collisions = lanes[l].reduce((n, existing) => n + (overlaps(item.intervals, existing) ? 1 : 0), 0);
              if (collisions < bestCollisions) {
                bestCollisions = collisions;
                bestLane = l;
              }
            }
            lanes[bestLane].push(item.intervals);
            placed = bestLane;
          }
        }
        assignments.set(item.index, placed);
      }
      return { assignments, laneCount: lanes.length, lanes };
    };

    const laneMap = new Map();
    const trackGuides = [];
    let maxOuterR = backboneR + 8;
    let minInnerR = backboneR - 8;

    // 1. Single-ring / On-backbone compact layout
    if (mode === 'backbone') {
      const thickness = bandThickness;
      const shiftedOutward = outerBaseR > backboneR + 4;
      const innerR = shiftedOutward ? outerBaseR : backboneR - thickness / 2;
      const outerR = innerR + thickness;
      const midR = (innerR + outerR) / 2;
      entries.forEach((_, index) => {
        laneMap.set(index, { lane: 0, innerR, outerR, midR });
      });
      if (entries.length) {
        maxOuterR = Math.max(maxOuterR, outerR);
        minInnerR = Math.min(minInnerR, innerR);
      }
      return { laneMap, maxOuterR, minInnerR, thickness, trackGuides };
    }

    // 2. All-outward collision-free packing (leaves interior completely clean)
    if (mode === 'outward') {
      const allItems = entries.map((entry, index) => {
        const totalSpan = entry.segments.reduce((acc, s) => acc + (s.end - s.start + 1), 0);
        return {
          index,
          start: entry.segments[0]?.start ?? 1,
          totalSpan,
          intervals: toLinearIntervals(entry, totalSpan, false),
        };
      });
      const packed = packGroup(allItems, Math.max(maxOutwardLanes, 5));
      const maxStack = Math.max(packed.laneCount, 1);
      const scale = maxStack > 2 ? Math.max(0.68, 2.8 / maxStack) : 1;
      const thickness = bandThickness * scale;
      const gap = laneGap * scale;
      const step = thickness + gap;
      for (const [index, lane] of packed.assignments.entries()) {
        const innerR = outerBaseR + lane * step;
        const outerR = innerR + thickness;
        laneMap.set(index, { lane, innerR, outerR, midR: (innerR + outerR) / 2 });
        if (outerR > maxOuterR) maxOuterR = outerR;
      }
      return { laneMap, maxOuterR, minInnerR, thickness, trackGuides };
    }

    // 3. All-inward collision-free packing (leaves exterior completely clean)
    if (mode === 'inward') {
      const inwardLimit = Math.max(maxInwardLanes, 4);
      const allItems = entries.map((entry, index) => {
        const totalSpan = entry.segments.reduce((acc, s) => acc + (s.end - s.start + 1), 0);
        return {
          index,
          start: entry.segments[0]?.start ?? 1,
          totalSpan,
          intervals: toLinearIntervals(entry, totalSpan, true),
        };
      });
      const packed = packGroup(allItems, inwardLimit);
      const maxStack = Math.max(packed.laneCount, 1);
      const scale = maxStack > 2 ? Math.max(0.68, 2.8 / maxStack) : 1;
      const thickness = bandThickness * scale;
      const gap = laneGap * scale;
      const step = thickness + gap;
      for (const [index, lane] of packed.assignments.entries()) {
        const outerR = backboneR - 4 - lane * step;
        const innerR = Math.max(46, outerR - thickness);
        laneMap.set(index, { lane, innerR, outerR, midR: (innerR + outerR) / 2 });
        if (innerR < minInnerR) minInnerR = innerR;
      }
      return { laneMap, maxOuterR, minInnerR, thickness, trackGuides };
    }

    // 4. Concentric tracks by feature type (one ring per distinct feature type)
    if (mode === 'type') {
      const typeOrderIndex = new Map(FEATURE_TYPE_TRACK_ORDER.map((t, i) => [t, i]));
      const buckets = new Map();
      entries.forEach((entry, index) => {
        const key = PlasmidMapEngine.normalizeFeatureTypeKey(entry.type);
        if (!buckets.has(key)) {
          const paletteEntry = PLASMID_FEATURE_PALETTE[key];
          buckets.set(key, {
            key,
            label: paletteEntry?.label || String(entry.type || 'misc_feature'),
            color: paletteEntry?.fill || PLASMID_FEATURE_PALETTE.misc_feature.fill,
            indices: [],
          });
        }
        buckets.get(key).indices.push(index);
      });

      const orderedTracks = [...buckets.values()].sort((a, b) => {
        const rankA = typeOrderIndex.has(a.key) ? typeOrderIndex.get(a.key) : 999;
        const rankB = typeOrderIndex.has(b.key) ? typeOrderIndex.get(b.key) : 999;
        if (rankA !== rankB) return rankA - rankB;
        return a.key.localeCompare(b.key);
      });

      // Cap total tracks so even heavily-annotated plasmids remain inside the viewBox.
      const tracks =
        orderedTracks.length > maxTypeTracks
          ? [
              ...orderedTracks.slice(0, maxTypeTracks - 1),
              {
                key: 'other',
                label: 'Other types',
                color: PLASMID_FEATURE_PALETTE.misc_feature.fill,
                indices: orderedTracks.slice(maxTypeTracks - 1).flatMap(t => t.indices),
              },
            ]
          : orderedTracks;

      const trackCount = Math.max(tracks.length, 1);
      const radialBudget = 68;
      const naturalStep = bandThickness + laneGap;
      const scale =
        trackCount * naturalStep > radialBudget
          ? Math.max(0.5, radialBudget / (trackCount * naturalStep))
          : trackCount > 2
            ? Math.max(0.72, 2.8 / trackCount)
            : 1;
      const thickness = Math.max(5.5, bandThickness * scale);
      const gap = Math.max(1.8, laneGap * scale);
      const step = thickness + gap;

      tracks.forEach((track, lane) => {
        const innerR = outerBaseR + lane * step;
        const outerR = innerR + thickness;
        const midR = (innerR + outerR) / 2;
        trackGuides.push({
          key: track.key,
          label: track.label,
          color: track.color,
          lane,
          radius: midR,
          innerR,
          outerR,
        });
        for (const index of track.indices) {
          laneMap.set(index, { lane, innerR, outerR, midR, trackKey: track.key });
        }
        if (outerR > maxOuterR) maxOuterR = outerR;
      });
      return { laneMap, maxOuterR, minInnerR, thickness, trackGuides };
    }

    // 5. Concentric tracks by biological functional group (Coding, Replication, Regulatory, Other)
    if (mode === 'functional') {
      const grouped = new Map();
      entries.forEach((entry, index) => {
        const group = PlasmidMapEngine.classifyFunctionalGroup(entry.type);
        if (!grouped.has(group.key)) {
          grouped.set(group.key, {
            key: group.key,
            label: group.label,
            color: group.color,
            indices: [],
          });
        }
        grouped.get(group.key).indices.push(index);
      });

      const tracks = FEATURE_FUNCTIONAL_GROUPS.map(g => grouped.get(g.key)).filter(Boolean);
      const trackCount = Math.max(tracks.length, 1);
      const scale = trackCount > 2 ? Math.max(0.72, 2.8 / trackCount) : 1;
      const thickness = bandThickness * scale;
      const gap = laneGap * scale;
      const step = thickness + gap;

      tracks.forEach((track, lane) => {
        const innerR = outerBaseR + lane * step;
        const outerR = innerR + thickness;
        const midR = (innerR + outerR) / 2;
        trackGuides.push({
          key: track.key,
          label: track.label,
          color: track.color,
          lane,
          radius: midR,
          innerR,
          outerR,
        });
        for (const index of track.indices) {
          laneMap.set(index, { lane, innerR, outerR, midR, trackKey: track.key });
        }
        if (outerR > maxOuterR) maxOuterR = outerR;
      });
      return { laneMap, maxOuterR, minInnerR, thickness, trackGuides };
    }

    // 6. Default: Strand-separated (forward outward, reverse inward, unknown shares outward or sits on backbone)
    const forwardItems = [];
    const reverseItems = [];
    const unknownItems = [];

    entries.forEach((entry, index) => {
      const totalSpan = entry.segments.reduce((acc, s) => acc + (s.end - s.start + 1), 0);
      const item = {
        index,
        start: entry.segments[0]?.start ?? 1,
        totalSpan,
        intervals: toLinearIntervals(entry, totalSpan, entry.direction === 'reverse'),
      };
      if (entry.direction === 'forward') forwardItems.push(item);
      else if (entry.direction === 'reverse') reverseItems.push(item);
      else unknownItems.push(item);
    });

    const fwdPacked = packGroup(forwardItems, maxOutwardLanes);
    const revPacked = packGroup(reverseItems, maxInwardLanes);
    const shareForwardLanes = fwdPacked.laneCount > 0;
    const unkPacked = shareForwardLanes
      ? packGroup(unknownItems, maxOutwardLanes, fwdPacked.lanes)
      : packGroup(unknownItems, maxOutwardLanes);

    const outwardLaneCount = shareForwardLanes ? unkPacked.laneCount : unkPacked.laneCount;
    const maxStack = Math.max(outwardLaneCount, revPacked.laneCount, 1);
    const scale = maxStack > 2 ? Math.max(0.76, 2.8 / maxStack) : 1;
    const thickness = bandThickness * scale;
    const gap = laneGap * scale;
    const step = thickness + gap;

    // Forward lanes stack outward from outerBaseR (backboneR + 4 unless the track is moved outward)
    for (const [index, lane] of fwdPacked.assignments.entries()) {
      const innerR = outerBaseR + lane * step;
      const outerR = innerR + thickness;
      laneMap.set(index, { lane, innerR, outerR, midR: (innerR + outerR) / 2 });
      if (outerR > maxOuterR) maxOuterR = outerR;
    }

    // Unknown-strand lanes share open outward lanes when forward features exist,
    // or sit directly on the backbone when no forward lanes exist
    const unkBaseOffset = shareForwardLanes
      ? outerBaseR
      : outerBaseR > backboneR + 4
        ? outerBaseR
        : backboneR - thickness / 2;
    for (const [index, lane] of unkPacked.assignments.entries()) {
      const innerR = unkBaseOffset + lane * step;
      const outerR = innerR + thickness;
      laneMap.set(index, { lane, innerR, outerR, midR: (innerR + outerR) / 2 });
      if (outerR > maxOuterR) maxOuterR = outerR;
      if (innerR < minInnerR) minInnerR = innerR;
    }

    // Reverse lanes stack inward from backboneR - 4
    for (const [index, lane] of revPacked.assignments.entries()) {
      const outerR = backboneR - 4 - lane * step;
      const innerR = Math.max(46, outerR - thickness);
      laneMap.set(index, { lane, innerR, outerR, midR: (innerR + outerR) / 2 });
      if (innerR < minInnerR) minInnerR = innerR;
    }

    return { laneMap, maxOuterR, minInnerR, thickness, trackGuides };
  }

  /**
   * Computes human-friendly major and minor coordinate ticks around a circular sequence.
   */
  static computeScaleTicks(length) {
    if (!length || length <= 0) return { major: [], minor: [], step: 1 };
    const targetMajors = 8;
    const rawStep = length / targetMajors;
    const magnitude = Math.pow(10, Math.floor(Math.log10(Math.max(1, rawStep))));
    const candidates = [1, 2, 2.5, 5, 10].map(m => m * magnitude);
    let step = candidates.find(c => c >= rawStep) || candidates[candidates.length - 1];
    step = Math.max(1, Math.round(step));

    const minorStep = step >= 5 ? Math.max(1, Math.round(step / 5)) : 0;
    const major = [{ pos: 1, label: '1' }];

    for (let pos = step; pos < length; pos += step) {
      // Avoid crowding position 1 at 12 o'clock
      if (length - pos < step * 0.35) break;
      major.push({ pos, label: PlasmidMapEngine.formatBpTick(pos, length) });
    }

    const minor = [];
    if (minorStep > 0 && length / minorStep <= 160) {
      const majorSet = new Set(major.map(t => t.pos));
      for (let pos = minorStep; pos < length; pos += minorStep) {
        if (!majorSet.has(pos) && pos !== 1) minor.push(pos);
      }
    }

    return { major, minor, step };
  }

  static formatBpTick(pos, totalLength) {
    if (totalLength >= 10000 && pos % 1000 === 0) {
      return `${pos / 1000} kb`;
    }
    if (totalLength >= 4000 && pos % 500 === 0) {
      return `${(pos / 1000).toFixed(pos % 1000 === 0 ? 0 : 1)} kb`;
    }
    return pos.toLocaleString();
  }

  /**
   * Exact O(n) Pool Adjacent Violators Algorithm (isotonic regression) for
   * minimum-squared-error vertical label packing within [minY, maxY] with
   * strict minimum spacing `gap`.
   */
  static _packVerticalPositions(targets, minY, maxY, gap) {
    const n = targets.length;
    if (!n) return [];
    const blocks = [];
    for (let i = 0; i < n; i++) {
      let start = i;
      const end = i;
      let sum = targets[i] - i * gap;
      let count = 1;
      const clampZ = (s, e, avg) => Math.max(minY - s * gap, Math.min(maxY - e * gap, avg));
      let z = clampZ(start, end, sum / count);
      while (blocks.length > 0 && blocks[blocks.length - 1].z > z) {
        const prev = blocks.pop();
        start = prev.start;
        sum += prev.sum;
        count += prev.count;
        z = clampZ(start, end, sum / count);
      }
      blocks.push({ start, end, sum, count, z });
    }
    const ys = new Array(n);
    for (const block of blocks) {
      for (let i = block.start; i <= block.end; i++) {
        ys[i] = block.z + i * gap;
      }
    }
    return ys;
  }

  /**
   * Minimum Euclidean distance from origin (0, 0) to segment (x1, y1)-(x2, y2).
   */
  static _segmentMinOriginDist(x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-9) return Math.hypot(x1, y1);
    const t = Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / lenSq));
    return Math.hypot(x1 + t * dx, y1 + t * dy);
  }

  /**
   * Horizontal u-coordinate at height `vTarget` where the ray from (bu, bv)
   * stays tangent to (outside) the circle of radius `obsR` centered at (0, 0).
   */
  static _tangentClearanceU(bu, bv, hemiAngle, vTarget, obsR) {
    const rB = Math.hypot(bu, bv);
    if (rB <= obsR + 0.05) {
      // Already on/near obsR: use the tangent at hemiAngle directly
      const cosA = Math.cos(hemiAngle);
      if (cosA <= 0.08) return Infinity;
      return (obsR - vTarget * Math.sin(hemiAngle)) / cosA;
    }
    const alpha = Math.acos(Math.min(1, obsR / rB));
    const phi = hemiAngle + (vTarget > bv ? alpha : -alpha);
    const cosPhi = Math.cos(phi);
    if (cosPhi <= 0.08) return Infinity;
    return (obsR - vTarget * Math.sin(phi)) / cosPhi;
  }

  /**
   * Smart anti-collision radial callout label layout for features and restriction sites.
   * Uses minimum-displacement isotonic vertical packing (PAVA), radial-first elbow routing,
   * staggered outer clearance channels for displaced clusters, and pairwise non-crossing
   * separation so dense restriction enzyme and feature leaders stay crisp and planar.
   */
  static computeRadialLabels(items, options = {}) {
    const {
      cx = 310,
      cy = 280,
      labelRadius = 195,
      minY = 24,
      maxY = 536,
      minGap = 15,
      maxPerSide = 22,
      elbowLength = 10,
      leftEdge = 16,
      rightEdge = 604,
    } = options;

    if (!items || !items.length) return [];

    // Use one consistent outer routing ring across all anchors so inner features
    // and outer restriction sites preserve strict angular order without crossing.
    const maxAnchorR = items.reduce((m, item) => Math.max(m, item.anchorR || 0), 0);
    const minBendR = maxAnchorR + 1.5;
    const ringR = Math.max(labelRadius, maxAnchorR + 5);
    const obsR = Math.max(maxAnchorR + 1.5, ringR - 2.0);
    const clearR = ringR + 5;
    const maxBendAbsV = Math.min(cy - minY, maxY - cy) + 4;
    const minLineSep = 3.0;

    const right = [];
    const left = [];

    for (const item of items) {
      const cos = Math.cos(item.angle);
      const sin = Math.sin(item.angle);
      const isRight = cos >= -1e-9;
      const cu = Math.abs(cos);
      const hemiAngle = Math.atan2(sin, cu);
      const anchorX = cx + item.anchorR * cos;
      const anchorY = cy + item.anchorR * sin;
      const targetX = cx + ringR * cos;
      const targetY = cy + ringR * sin;
      const placed = {
        ...item,
        cos,
        sin,
        cu,
        hemiAngle,
        anchorX,
        anchorY,
        targetX,
        targetY,
        y: targetY,
        side: isRight ? 'right' : 'left',
      };
      if (isRight) right.push(placed);
      else left.push(placed);
    }

    const layoutSide = (sideItems, isRight) => {
      if (!sideItems.length) return [];
      // If too many labels for one side, keep highest priority (selected > digest > unique enzyme > larger feature)
      let active = sideItems;
      if (active.length > maxPerSide) {
        active = [...sideItems].sort((a, b) => (b.priority || 0) - (a.priority || 0)).slice(0, maxPerSide);
      }

      // Strictly monotonic top-to-bottom polar order on each hemisphere prevents leader crossings
      active.sort((a, b) => a.hemiAngle - b.hemiAngle || String(a.text || '').localeCompare(String(b.text || '')));

      const n = active.length;
      const availableHeight = maxY - minY;
      const gap = n > 1 ? Math.min(minGap, availableHeight / (n - 1)) : minGap;

      // Exact minimum-displacement vertical packing (PAVA) uses headroom both above and below clusters
      const ys = PlasmidMapEngine._packVerticalPositions(
        active.map(item => item.targetY),
        minY,
        maxY,
        gap
      );
      for (let i = 0; i < n; i++) {
        active[i].y = ys[i];
      }

      const sideSpan = isRight ? rightEdge - cx : cx - leftEdge;
      const maxKneeU = Math.min(sideSpan - elbowLength - 44, Math.max(ringR + 8, sideSpan - 76));

      // Initialize mirrored (u >= 0, v = y - cy) routing state for each label
      const routes = active.map(label => {
        const v = label.y - cy;
        const absSv = Math.abs(label.sin);
        const vertCap = absSv > 0.02 ? maxBendAbsV / absSv : Infinity;
        const horizCap = label.cu > 0.02 ? (maxKneeU - 4) / label.cu : Infinity;
        const maxBendR = Math.max(minBendR, Math.min(vertCap, horizCap));
        const baseBendR = Math.min(ringR, maxBendR);
        return {
          label,
          cu: label.cu,
          sv: label.sin,
          hemiAngle: label.hemiAngle,
          v,
          anchorR: label.anchorR,
          maxBendR,
          bendR: baseBendR,
          channelR: obsR,
          bu: baseBendR * label.cu,
          bv: baseBendR * label.sin,
          kneeU: 24,
          waypoint: null,
          pureRadial: false,
        };
      });

      // Stagger bend radii for contiguous displaced runs so parallel leaders never pile up
      // and never slam onto the same vertical ceiling near 12:00 / 6:00.
      const applyStaggerRun = (start, end, outermostAtStart) => {
        const len = end - start + 1;
        if (len <= 1) return;
        const step = Math.min(3.5, 22 / (len - 1));
        for (let k = start; k <= end; k++) {
          const depth = outermostAtStart ? end - k : k - start;
          const r = routes[k];
          const desired = ringR + depth * step;
          r.bendR = Math.min(desired, r.maxBendR);
          r.channelR = Math.max(obsR, Math.min(r.bendR - 0.5, obsR + depth * step));
        }
        // Enforce strictly decreasing bendR from outermost to innermost even when capped by maxBendR,
        // stepping down gently inside [minBendR, maxBendR] so no two neighbors share a ceiling.
        const order = [];
        if (outermostAtStart) {
          for (let k = start; k <= end; k++) order.push(k);
        } else {
          for (let k = end; k >= start; k--) order.push(k);
        }
        const minStep = Math.min(2.8, Math.max(0.8, (routes[order[0]].bendR - minBendR) / Math.max(1, len - 1)));
        for (let idx = 1; idx < order.length; idx++) {
          const outerR = routes[order[idx - 1]];
          const innerR = routes[order[idx]];
          const ceiling = outerR.bendR - minStep;
          if (innerR.bendR > ceiling) {
            innerR.bendR = Math.max(minBendR, ceiling);
            innerR.channelR = Math.max(obsR, Math.min(innerR.channelR, innerR.bendR - 0.25));
          }
        }
      };

      // Upper-half downward-pushed runs (topmost item is outermost)
      for (let i = 0; i < n; ) {
        if (routes[i].sv < -0.05 && routes[i].v > ringR * routes[i].sv + 1.5) {
          let j = i;
          while (j + 1 < n && routes[j + 1].sv < -0.05 && routes[j + 1].v > ringR * routes[j + 1].sv + 1.5) {
            j++;
          }
          applyStaggerRun(i, j, true);
          i = j + 1;
        } else {
          i++;
        }
      }

      // Lower-half upward-pushed runs (bottommost item is outermost)
      for (let i = 0; i < n; ) {
        if (routes[i].sv > 0.05 && routes[i].v < ringR * routes[i].sv - 1.5) {
          let j = i;
          while (j + 1 < n && routes[j + 1].sv > 0.05 && routes[j + 1].v < ringR * routes[j + 1].sv - 1.5) {
            j++;
          }
          applyStaggerRun(i, j, false);
          i = j + 1;
        } else {
          i++;
        }
      }

      // Compute bend coordinates and initial exterior-cleared kneeU
      for (const r of routes) {
        // Pure radial-to-horizontal elbow when ray naturally reaches v cleanly
        const sameHalf = Math.abs(r.sv) > 0.12 && r.v * r.sv > 0;
        if (sameHalf) {
          const rHit = r.v / r.sv;
          const uHit = rHit * r.cu;
          if (rHit >= ringR - 0.5 && rHit <= ringR + 26 && uHit <= maxKneeU) {
            const innerAnchor = ringR - r.anchorR > 6;
            const ringHalfW = Math.abs(r.v) < clearR ? Math.sqrt(clearR * clearR - r.v * r.v) : 0;
            if (innerAnchor) {
              // Keep explicit radial stub at ringR for inner features, then continue along ray/elbow
              r.bendR = Math.min(ringR, r.maxBendR);
              r.bu = r.bendR * r.cu;
              r.bv = r.bendR * r.sv;
              r.kneeU = Math.min(maxKneeU, Math.max(uHit, ringHalfW, r.bu + 2, 24));
            } else {
              r.bendR = Math.min(Math.max(rHit, ringR), r.maxBendR);
              r.bu = r.bendR * r.cu;
              r.bv = r.bendR * r.sv;
              r.kneeU = Math.min(maxKneeU, Math.max(r.bu, ringHalfW, 24));
              // Only collapse B into K when K actually lies on the radial ray itself
              r.pureRadial = Math.abs(r.bv - r.v) < 0.75 && Math.abs(r.kneeU - r.bu) < 0.75;
            }
            continue;
          }
        }

        r.bu = r.bendR * r.cu;
        r.bv = r.bendR * r.sv;
        const rClear = Math.max(clearR, r.bendR + 2);
        const ringHalfW = Math.abs(r.v) < rClear ? Math.sqrt(rClear * rClear - r.v * r.v) : 0;
        let kneeU = Math.max(r.bu, ringHalfW, 24);

        // Enforce strict exterior clearance so diagonal never cuts inside channelR / obsR
        const targetClearR = Math.max(obsR, r.channelR);
        if (PlasmidMapEngine._segmentMinOriginDist(r.bu, r.bv, kneeU, r.v) < targetClearR - 0.25) {
          const uTan = PlasmidMapEngine._tangentClearanceU(r.bu, r.bv, r.hemiAngle, r.v, targetClearR);
          if (Number.isFinite(uTan) && uTan > kneeU) {
            kneeU = Math.min(maxKneeU, uTan);
          } else {
            kneeU = maxKneeU;
          }
        }
        r.kneeU = Math.min(maxKneeU, kneeU);
      }

      // Pairwise non-crossing & visual separation pass (fast O(n^2), n <= ~30)
      const interpUAtV = (u1, v1, u2, v2, vQuery) => {
        const dv = v2 - v1;
        if (Math.abs(dv) < 1e-6) return Math.max(u1, u2);
        const t = (vQuery - v1) / dv;
        if (t < -1e-6 || t > 1 + 1e-6) return null;
        return u1 + Math.max(0, Math.min(1, t)) * (u2 - u1);
      };

      for (let pass = 0; pass < 12; pass++) {
        let changed = false;
        for (let i = 0; i < n; i++) {
          const ri = routes[i];
          for (let j = i + 1; j < n; j++) {
            const rj = routes[j];

            // 0. Never let a neighbor's radial stem poke through an outer horizontal shelf or upward diagonal
            if (rj.sv < -0.05 && rj.bu >= ri.bu - 0.5) {
              const shelfFloorV = Math.max(ri.v, ri.bv);
              if (rj.bv <= shelfFloorV + 1.5 && ri.v <= ri.bv + 0.5) {
                const targetBv = shelfFloorV + 2.2;
                const nextR = Math.max(minBendR, targetBv / rj.sv);
                if (nextR < rj.bendR - 0.1) {
                  rj.bendR = nextR;
                  rj.bu = rj.bendR * rj.cu;
                  rj.bv = rj.bendR * rj.sv;
                  rj.pureRadial = false;
                  changed = true;
                }
              }
            }
            if (ri.sv > 0.05 && ri.bu >= rj.bu - 0.5) {
              const shelfCeilV = Math.min(rj.v, rj.bv);
              if (ri.bv >= shelfCeilV - 1.5 && rj.v >= rj.bv - 0.5) {
                const targetBv = shelfCeilV - 2.2;
                const nextR = Math.max(minBendR, targetBv / ri.sv);
                if (nextR < ri.bendR - 0.1) {
                  ri.bendR = nextR;
                  ri.bu = ri.bendR * ri.cu;
                  ri.bv = ri.bendR * ri.sv;
                  ri.pureRadial = false;
                  changed = true;
                }
              }
            }

            // 1. Keep upper-displaced diagonal i strictly outside lower neighbor's bend point B_j
            if (ri.v > ri.bv + 0.5 && rj.sv < -0.05 && rj.bv <= ri.v + 0.25) {
              if (rj.bv <= ri.bv + 0.5) {
                // Same vertical ceiling: pull inner bend point slightly inward along its ray,
                // or lift outer bend point slightly if inner is already at minBendR.
                const targetBv = ri.bv + 2.0;
                if (rj.sv < -0.05) {
                  const nextR = Math.max(minBendR, targetBv / rj.sv);
                  if (nextR < rj.bendR - 0.1) {
                    rj.bendR = nextR;
                    rj.bu = rj.bendR * rj.cu;
                    rj.bv = rj.bendR * rj.sv;
                    rj.pureRadial = false;
                    changed = true;
                  } else if (ri.sv < -0.05) {
                    const prevLimit = i > 0 ? (routes[i - 1].bv + 1.5) / ri.sv : ri.maxBendR;
                    const liftR = Math.min(ri.maxBendR, prevLimit, ri.bendR + 1.8);
                    if (liftR > ri.bendR + 0.1) {
                      ri.bendR = liftR;
                      ri.bu = ri.bendR * ri.cu;
                      ri.bv = ri.bendR * ri.sv;
                      ri.pureRadial = false;
                      changed = true;
                    }
                  }
                }
              } else {
                const dvSpan = ri.v - ri.bv;
                const dvStep = rj.bv - ri.bv;
                const uAtBj = ri.bu + (dvStep / dvSpan) * (ri.kneeU - ri.bu);
                const reqUAtBj = rj.bu + minLineSep;
                if (uAtBj < reqUAtBj) {
                  const reqKnee = ri.bu + (dvSpan / dvStep) * (reqUAtBj - ri.bu);
                  const nextKnee = Math.min(maxKneeU, Math.max(ri.kneeU, reqKnee));
                  if (nextKnee > ri.kneeU + 0.1) {
                    ri.kneeU = nextKnee;
                    ri.pureRadial = false;
                    changed = true;
                  } else if (rj.sv < -0.05) {
                    // kneeU saturated at maxKneeU: step rj inward if above minBendR, otherwise lift ri outward
                    const uAtBjNow = ri.bu + (dvStep / dvSpan) * (ri.kneeU - ri.bu);
                    if (uAtBjNow < rj.bu + 1.0) {
                      const nextR = Math.max(minBendR, rj.bendR - 1.5);
                      if (nextR < rj.bendR - 0.1) {
                        rj.bendR = nextR;
                        rj.bu = rj.bendR * rj.cu;
                        rj.bv = rj.bendR * rj.sv;
                        rj.pureRadial = false;
                        changed = true;
                      } else if (ri.sv < -0.05) {
                        const prevLimit = i > 0 ? (routes[i - 1].bv + 1.5) / ri.sv : ri.maxBendR;
                        const liftR = Math.min(ri.maxBendR, prevLimit, ri.bendR + 1.8);
                        if (liftR > ri.bendR + 0.1) {
                          ri.bendR = liftR;
                          ri.bu = ri.bendR * ri.cu;
                          ri.bv = ri.bendR * ri.sv;
                          ri.pureRadial = false;
                          changed = true;
                        }
                      }
                    }
                  }
                }
              }
            }

            // 2. Keep lower-displaced diagonal j strictly outside upper neighbor's bend point B_i
            if (rj.v < rj.bv - 0.5 && ri.sv > 0.05 && ri.bv >= rj.v - 0.25) {
              if (ri.bv >= rj.bv - 0.5) {
                const targetBv = rj.bv - 2.0;
                if (ri.sv > 0.05) {
                  const nextR = Math.max(minBendR, targetBv / ri.sv);
                  if (nextR < ri.bendR - 0.1) {
                    ri.bendR = nextR;
                    ri.bu = ri.bendR * ri.cu;
                    ri.bv = ri.bendR * ri.sv;
                    ri.pureRadial = false;
                    changed = true;
                  } else if (rj.sv > 0.05) {
                    const nextLimit = j + 1 < n ? (routes[j + 1].bv - 1.5) / rj.sv : rj.maxBendR;
                    const liftR = Math.min(rj.maxBendR, nextLimit, rj.bendR + 1.8);
                    if (liftR > rj.bendR + 0.1) {
                      rj.bendR = liftR;
                      rj.bu = rj.bendR * rj.cu;
                      rj.bv = rj.bendR * rj.sv;
                      rj.pureRadial = false;
                      changed = true;
                    }
                  }
                }
              } else {
                const dvSpan = rj.bv - rj.v;
                const dvStep = rj.bv - ri.bv;
                const uAtBi = rj.bu + (dvStep / dvSpan) * (rj.kneeU - rj.bu);
                const reqUAtBi = ri.bu + minLineSep;
                if (uAtBi < reqUAtBi) {
                  const reqKnee = rj.bu + (dvSpan / dvStep) * (reqUAtBi - rj.bu);
                  const nextKnee = Math.min(maxKneeU, Math.max(rj.kneeU, reqKnee));
                  if (nextKnee > rj.kneeU + 0.1) {
                    rj.kneeU = nextKnee;
                    rj.pureRadial = false;
                    changed = true;
                  } else if (ri.sv > 0.05) {
                    const uAtBiNow = rj.bu + (dvStep / dvSpan) * (rj.kneeU - rj.bu);
                    if (uAtBiNow < ri.bu + 1.0) {
                      const nextR = Math.max(minBendR, ri.bendR - 1.5);
                      if (nextR < ri.bendR - 0.1) {
                        ri.bendR = nextR;
                        ri.bu = ri.bendR * ri.cu;
                        ri.bv = ri.bendR * ri.sv;
                        ri.pureRadial = false;
                        changed = true;
                      } else if (rj.sv > 0.05) {
                        const nextLimit = j + 1 < n ? (routes[j + 1].bv - 1.5) / rj.sv : rj.maxBendR;
                        const liftR = Math.min(rj.maxBendR, nextLimit, rj.bendR + 1.8);
                        if (liftR > rj.bendR + 0.1) {
                          rj.bendR = liftR;
                          rj.bu = rj.bendR * rj.cu;
                          rj.bv = rj.bendR * rj.sv;
                          rj.pureRadial = false;
                          changed = true;
                        }
                      }
                    }
                  }
                }
              }
            }

            // 3. Keep diagonals i and j separated where their vertical intervals overlap
            if (ri.v > ri.bv + 0.5) {
              const uJAtVi = interpUAtV(rj.bu, rj.bv, rj.kneeU, rj.v, ri.v);
              if (uJAtVi !== null && ri.kneeU < uJAtVi + minLineSep) {
                const nextKnee = Math.min(maxKneeU, uJAtVi + minLineSep);
                if (nextKnee > ri.kneeU + 0.1) {
                  ri.kneeU = nextKnee;
                  ri.pureRadial = false;
                  changed = true;
                }
              }
            }
            if (rj.v < rj.bv - 0.5) {
              const uIAtVj = interpUAtV(ri.bu, ri.bv, ri.kneeU, ri.v, rj.v);
              if (uIAtVj !== null && rj.kneeU < uIAtVj + minLineSep) {
                const nextKnee = Math.min(maxKneeU, uIAtVj + minLineSep);
                if (nextKnee > rj.kneeU + 0.1) {
                  rj.kneeU = nextKnee;
                  rj.pureRadial = false;
                  changed = true;
                }
              }
            }
          }
        }
        if (!changed) break;
      }

      // Outer-corner waypoint fallback:
      // 1) If an extreme pole-displaced diagonal dips inside maxAnchorR, route outside maxAnchorR.
      // 2) If a saturated diagonal still clips a neighbor's bend point B_j, bend cleanly around B_j.
      for (let i = 0; i < n; i++) {
        const r = routes[i];
        if (PlasmidMapEngine._segmentMinOriginDist(r.bu, r.bv, r.kneeU, r.v) < maxAnchorR + 0.25) {
          const wv = r.bv;
          const rWall = Math.max(maxAnchorR + 3, obsR + 1);
          const minWallU = Math.abs(wv) < rWall ? Math.sqrt(rWall * rWall - wv * wv) : 24;
          const wu = Math.min(maxKneeU, Math.max(r.kneeU, minWallU, r.bu + 6));
          if (Math.hypot(wu - r.bu, wv - r.bv) > 1.5 && Math.hypot(r.kneeU - wu, r.v - wv) > 1.5) {
            r.waypoint = { u: wu, v: wv };
            r.pureRadial = false;
          }
        }
        if (!r.waypoint && r.v > r.bv + 0.5) {
          let bestW = null;
          for (let j = i + 1; j < n; j++) {
            const rj = routes[j];
            if (rj.bv > r.bv + 0.02 && rj.bv < r.v - 0.25) {
              const uAtBj = r.bu + ((rj.bv - r.bv) / (r.v - r.bv)) * (r.kneeU - r.bu);
              if (uAtBj < rj.bu + 1.2) {
                const wu = Math.min(maxKneeU, Math.max(r.bu + 2, rj.bu + minLineSep));
                const wv = rj.bv - 1.2;
                if (!bestW || wu > bestW.u) bestW = { u: wu, v: wv };
              }
            }
          }
          if (
            bestW &&
            Math.hypot(bestW.u - r.bu, bestW.v - r.bv) > 1.0 &&
            Math.hypot(r.kneeU - bestW.u, r.v - bestW.v) > 1.0
          ) {
            r.waypoint = bestW;
            r.pureRadial = false;
          }
        }
        if (!r.waypoint && r.v < r.bv - 0.5) {
          let bestW = null;
          for (let j = i - 1; j >= 0; j--) {
            const rj = routes[j];
            if (rj.bv < r.bv - 0.02 && rj.bv > r.v + 0.25) {
              const uAtBj = r.bu + ((r.bv - rj.bv) / (r.bv - r.v)) * (r.kneeU - r.bu);
              if (uAtBj < rj.bu + 1.2) {
                const wu = Math.min(maxKneeU, Math.max(r.bu + 2, rj.bu + minLineSep));
                const wv = rj.bv + 1.2;
                if (!bestW || wu > bestW.u) bestW = { u: wu, v: wv };
              }
            }
          }
          if (
            bestW &&
            Math.hypot(bestW.u - r.bu, bestW.v - r.bv) > 1.0 &&
            Math.hypot(r.kneeU - bestW.u, r.v - bestW.v) > 1.0
          ) {
            r.waypoint = bestW;
            r.pureRadial = false;
          }
        }
      }

      const fmt = PlasmidMapEngine.formatCoord;
      const toX = u => (isRight ? cx + u : cx - u);
      const toY = v => cy + v;

      return routes.map(r => {
        const { label } = r;
        const kneeX = toX(r.kneeU);
        const textX = isRight ? kneeX + elbowLength : kneeX - elbowLength;
        const endX = textX - (isRight ? 3 : -3);

        const rawPts = [[label.anchorX, label.anchorY]];
        const bx = toX(r.bu);
        const by = toY(r.bv);
        const keepBend =
          !r.pureRadial &&
          (Math.hypot(bx - label.anchorX, by - label.anchorY) > 0.75 || ringR - label.anchorR > 6) &&
          Math.hypot(kneeX - bx, label.y - by) > 0.75;
        if (keepBend) {
          rawPts.push([bx, by]);
        }
        if (r.waypoint) {
          rawPts.push([toX(r.waypoint.u), toY(r.waypoint.v)]);
        }
        rawPts.push([kneeX, label.y], [endX, label.y]);

        return {
          ...label,
          kneeX,
          textX,
          textAnchor: isRight ? 'start' : 'end',
          points: rawPts.map(([px, py]) => `${fmt(px)},${fmt(py)}`).join(' '),
        };
      });
    };

    return [...layoutSide(right, true), ...layoutSide(left, false)];
  }

  /**
   * Builds a continuous radial profile ring with fills above and below its baseline.
   */
  static buildGCRingPaths(profile, cx, cy, baseR, amplitude = 16, rotationDeg = 0, scale = 0.25) {
    const { bins, mean } = profile || {};
    if (!bins || bins.length < 3) return { abovePath: '', belowPath: '', meanPath: '' };

    const count = bins.length;
    const clampDelta = v => Math.max(-1, Math.min(1, (v - mean) / scale));
    const pt = (r, idx) => {
      const angle = PlasmidMapEngine.baseToAngle((idx + 0.5) / count, 1, rotationDeg);
      const p = PlasmidMapEngine.polarToCartesian(cx, cy, r, angle);
      return `${PlasmidMapEngine.formatCoord(p.x)},${PlasmidMapEngine.formatCoord(p.y)}`;
    };

    const buildBand = radiusFn => {
      const outerCoords = [];
      const innerCoords = [];
      for (let i = 0; i < count; i++) {
        outerCoords.push(`${i === 0 ? 'M' : 'L'} ${pt(radiusFn(bins[i]), i)}`);
      }
      outerCoords.push('Z');
      for (let i = count - 1; i >= 0; i--) {
        innerCoords.push(`${i === count - 1 ? 'M' : 'L'} ${pt(baseR, i)}`);
      }
      innerCoords.push('Z');
      return `${outerCoords.join(' ')} ${innerCoords.join(' ')}`;
    };

    const abovePath = buildBand(v => baseR + Math.max(0, clampDelta(v)) * amplitude);
    const belowPath = buildBand(v => baseR + Math.min(0, clampDelta(v)) * amplitude);
    const meanPath = PlasmidMapEngine.arcPath(0, 1, 1, baseR, cx, cy, rotationDeg);
    return { abovePath, belowPath, meanPath };
  }

  /**
   * Resolves enzyme list from RestrictionEnzymeDatabase (when available) or fallback set.
   */
  static getEnzymeCatalog(enzymeDb = null) {
    if (enzymeDb && typeof enzymeDb.getAll === 'function') {
      return enzymeDb.getAll();
    }
    return FALLBACK_ENZYMES.map(e => {
      const rev = PlasmidMapEngine.reverseComplement(e.recognition);
      const overhangType = e.topCut === e.bottomCut ? 'blunt' : e.topCut < e.bottomCut ? "5'_overhang" : "3'_overhang";
      return {
        ...e,
        recognitionLength: e.recognition.length,
        isPalindromic: e.recognition === rev,
        commercial: true,
        nicking: false,
        overhangType,
        overhangLength: Math.abs(e.topCut - e.bottomCut),
        cutsOutsideSite:
          e.topCut < 0 || e.topCut > e.recognition.length || e.bottomCut < 0 || e.bottomCut > e.recognition.length,
        aliases: [],
        isoschizomers: [],
      };
    });
  }

  static formatRecognitionPattern(enzyme) {
    if (!enzyme || !enzyme.recognition) return '';
    const rec = enzyme.recognition;
    const { topCut, bottomCut } = enzyme;
    if (topCut === null || bottomCut === null) return `${rec} (nick)`;
    if (topCut >= 0 && topCut <= rec.length && !enzyme.cutsOutsideSite) {
      return `${rec.slice(0, topCut)}^${rec.slice(topCut)}`;
    }
    const topRel = topCut - rec.length;
    const botRel = bottomCut - rec.length;
    return `${rec} (${topRel}/${botRel})`;
  }

  static _buildIUPACRegex(motif) {
    let pattern = '';
    for (const ch of motif.toUpperCase()) {
      pattern += IUPAC_REGEX_MAP[ch] || ch;
    }
    return new RegExp(pattern, 'g');
  }

  static SUPPLIER_DISPLAY_NAMES = Object.freeze({
    N: 'New England Biolabs',
    B: 'Thermo Fisher (Fermentas)',
    I: 'SibEnzyme',
    V: 'Vivantis',
    K: 'TaKaRa',
    M: 'Roche',
    R: 'Promega',
    O: 'Toyobo Biochemicals',
    J: 'Nippon Gene Co.',
    X: 'EURx',
    S: 'MilliporeSigma',
    Q: 'MBR CHIMERx',
    C: 'Minotech',
    Y: 'CinnaGen / SinaClon',
    E: 'Agilent',
  });

  static getSupplierDisplayName(code, enzymeDb = null) {
    return PlasmidMapEngine.SUPPLIER_DISPLAY_NAMES[code] || enzymeDb?.supplierNames?.[code] || String(code || '');
  }

  /**
   * Lists commercial suppliers present in the catalog, sorted by enzyme count descending.
   */
  static getCommercialSuppliers(enzymeDb = null, options = {}) {
    const commercial = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, 'all-commercial', options);
    const counts = new Map();
    for (const enzyme of commercial) {
      for (const code of String(enzyme.supplierCodes || '')) {
        counts.set(code, (counts.get(code) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([code, count]) => ({
        code,
        name: PlasmidMapEngine.getSupplierDisplayName(code, enzymeDb),
        count,
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }

  static _dedupeEnzymes(enzymes, { byRecognition = false } = {}) {
    const commonRank = new Set(COMMON_CLONING_ENZYMES.map(n => n.toLowerCase()));
    const byKey = new Map();
    for (const enzyme of enzymes) {
      const key = byRecognition
        ? enzyme.recognitionKey || enzyme.recognition
        : enzyme.cleavageKey || `${enzyme.recognition}:${enzyme.topCut}:${enzyme.bottomCut}`;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, enzyme);
      } else {
        const curCommon = commonRank.has(enzyme.name.toLowerCase());
        const prevCommon = commonRank.has(existing.name.toLowerCase());
        if ((curCommon && !prevCommon) || (curCommon === prevCommon && enzyme.name < existing.name)) {
          byKey.set(key, enzyme);
        }
      }
    }
    return Array.from(byKey.values());
  }

  /**
   * Returns catalog enzymes matching a named preset/set identifier.
   */
  static getEnzymeSetCandidates(enzymeDb, setId = 'nonredundant-commercial', options = {}) {
    const { minRecognitionLength = 0, hideDegenerate = false } = options;
    const catalog = PlasmidMapEngine.getEnzymeCatalog(enzymeDb).filter(e => !/-HFv?2?$|-v2$/i.test(e.name));
    const applyPrefs = (list, { allowNicking = false, minLenFloor = 4 } = {}) =>
      list.filter(e => {
        if (!allowNicking && e.nicking) return false;
        const floor = allowNicking ? Math.min(minLenFloor, 3) : Math.max(minLenFloor, minRecognitionLength || 0);
        if (e.recognitionLength < floor) return false;
        if (hideDegenerate && !/^[ACGT]+$/.test(e.recognition)) return false;
        return true;
      });

    if (typeof setId === 'string' && setId.startsWith('supplier:')) {
      const code = setId.slice('supplier:'.length);
      return applyPrefs(catalog.filter(e => e.commercial && String(e.supplierCodes || '').includes(code)));
    }

    switch (setId) {
      case 'all-commercial':
        return applyPrefs(catalog.filter(e => e.commercial));
      case 'nonredundant-commercial':
      case 'unique-cutters':
      case 'unique-dual':
        return PlasmidMapEngine._dedupeEnzymes(applyPrefs(catalog.filter(e => e.commercial)));
      case 'neb':
        return applyPrefs(catalog.filter(e => e.commercial && String(e.supplierCodes || '').includes('N')));
      case 'thermo-fisher':
        return applyPrefs(catalog.filter(e => e.commercial && String(e.supplierCodes || '').includes('B')));
      case 'six-plus':
      case 'unique-six-plus':
        return PlasmidMapEngine._dedupeEnzymes(
          applyPrefs(
            catalog.filter(e => e.commercial),
            { minLenFloor: 6 }
          )
        );
      case 'eight-plus':
        return PlasmidMapEngine._dedupeEnzymes(
          applyPrefs(
            catalog.filter(e => e.commercial),
            { minLenFloor: 8 }
          )
        );
      case 'type-iis':
      case 'typeIIs': {
        const typeIIsSet = new Set(TYPE_IIS_CLONING_ENZYMES.map(n => n.toLowerCase()));
        return applyPrefs(catalog.filter(e => e.isotype === 'typeIIs' || typeIIsSet.has(e.name.toLowerCase())));
      }
      case 'nicking':
        return applyPrefs(
          catalog.filter(e => Boolean(e.nicking)),
          { allowNicking: true, minLenFloor: 3 }
        );
      case 'common': {
        const commonSet = new Set(COMMON_CLONING_ENZYMES.map(n => n.toLowerCase()));
        return PlasmidMapEngine._dedupeEnzymes(applyPrefs(catalog.filter(e => commonSet.has(e.name.toLowerCase()))));
      }
      case 'blunt':
        return PlasmidMapEngine._dedupeEnzymes(
          applyPrefs(
            catalog.filter(e => e.commercial && e.overhangType === 'blunt' && /^[ACGT]+$/.test(e.recognition)),
            { minLenFloor: 6 }
          ),
          { byRecognition: true }
        );
      case 'unique':
        return PlasmidMapEngine._dedupeEnzymes(
          applyPrefs(
            catalog.filter(e => e.commercial && /^[ACGT]+$/.test(e.recognition)),
            { minLenFloor: 6 }
          ),
          { byRecognition: true }
        );
      case 'all':
      default:
        return PlasmidMapEngine._dedupeEnzymes(
          applyPrefs(
            catalog.filter(e => e.commercial),
            { minLenFloor: 6 }
          )
        );
    }
  }

  /**
   * Computes dynamic counts for all SnapGene-style enzyme menu entries for a sequence.
   */
  static computeEnzymeMenuCounts(sequence, enzymeDb = null, options = {}) {
    const seqUpper = typeof sequence === 'string' ? sequence.toUpperCase() : '';
    const length = seqUpper.length;
    const allCommercial = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, 'all-commercial', options);
    const nonredundant = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, 'nonredundant-commercial', options);
    const neb = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, 'neb', options);
    const thermo = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, 'thermo-fisher', options);
    const sixPlus = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, 'six-plus', options);
    const typeIIs = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, 'type-iis', options);
    const nicking = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, 'nicking', options);

    let uniqueCutters = 0;
    let uniqueDual = 0;
    let uniqueSixPlus = 0;
    let noncutters = 0;

    if (length > 0) {
      const maxRecLen = nonredundant.reduce((m, e) => Math.max(m, e.recognitionLength), 0);
      const extended = maxRecLen > 1 ? seqUpper + seqUpper.slice(0, maxRecLen - 1) : seqUpper;
      for (const enzyme of nonredundant) {
        if (enzyme.recognitionLength > length) {
          noncutters++;
          continue;
        }
        const sites = PlasmidMapEngine._scanEnzymeCircular(extended, length, enzyme);
        if (sites.length === 0) {
          noncutters++;
        } else if (sites.length === 1) {
          uniqueCutters++;
          uniqueDual++;
          if (enzyme.recognitionLength >= 6) uniqueSixPlus++;
        } else if (sites.length === 2) {
          uniqueDual++;
        }
      }
    } else {
      noncutters = nonredundant.length;
    }

    const counts = {
      'all-commercial': allCommercial.length,
      'nonredundant-commercial': nonredundant.length,
      neb: neb.length,
      'thermo-fisher': thermo.length,
      'unique-cutters': uniqueCutters,
      'unique-dual': uniqueDual,
      'six-plus': sixPlus.length,
      'unique-six-plus': uniqueSixPlus,
      'type-iis': typeIIs.length,
      nicking: nicking.length,
      noncutters,
    };
    for (const supplier of PlasmidMapEngine.getCommercialSuppliers(enzymeDb, options)) {
      counts[`supplier:${supplier.code}`] = supplier.count;
    }
    return counts;
  }

  /**
   * Circular-aware restriction site finder.
   * Scans `sequence + sequence.slice(0, recLen - 1)` so sites crossing the circular
   * origin (N -> 1) are accurately detected without duplicate hits.
   *
   * Returns an array of enzyme summaries:
   *   `[{ enzyme, cuts, sites: [{ enzyme, position, start, end, cutPos, topCut0, bottomCut0, strand, wrapsOrigin, segments, site }] }]`
   */
  static findCircularRestrictionSites(sequence, options = {}) {
    const seqUpper = typeof sequence === 'string' ? sequence.toUpperCase() : '';
    const length = seqUpper.length;
    if (!length) return [];

    const {
      enzymeDb = null,
      preset = 'unique',
      query = '',
      minCuts = 0,
      maxCuts = preset === 'unique' ? 1 : 3,
      includeZeroCuts = false,
      specificEnzymes = null,
      minRecognitionLength = 0,
      hideDegenerate = false,
    } = options;

    const catalog = PlasmidMapEngine.getEnzymeCatalog(enzymeDb).filter(e => !/-HFv?2?$|-v2$/i.test(e.name));
    const trimmedQuery = String(query || '')
      .trim()
      .toLowerCase();

    let candidates;
    if (Array.isArray(specificEnzymes) && specificEnzymes.length > 0) {
      const wanted = new Set(specificEnzymes.map(n => String(n).toLowerCase()));
      candidates = catalog.filter(e => wanted.has(e.name.toLowerCase()) && e.recognitionLength <= length);
    } else if (trimmedQuery) {
      candidates = catalog.filter(
        e =>
          e.recognitionLength <= length &&
          (e.nicking ? e.recognitionLength >= 3 : e.recognitionLength >= 4) &&
          (e.name.toLowerCase().includes(trimmedQuery) ||
            e.recognition.toLowerCase().includes(trimmedQuery) ||
            (e.aliases || []).some(a => a.toLowerCase().includes(trimmedQuery)))
      );
    } else {
      candidates = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, preset, {
        minRecognitionLength,
        hideDegenerate,
      }).filter(e => e.recognitionLength <= length);
    }

    const maxRecLen = candidates.reduce((m, e) => Math.max(m, e.recognitionLength), 0);
    const extended = maxRecLen > 1 ? seqUpper + seqUpper.slice(0, maxRecLen - 1) : seqUpper;
    const commonOrder = new Map(COMMON_CLONING_ENZYMES.map((n, i) => [n.toLowerCase(), i]));

    const results = [];

    for (const enzyme of candidates) {
      const sites = PlasmidMapEngine._scanEnzymeCircular(extended, length, enzyme);
      if (sites.length === 0 && !includeZeroCuts) continue;
      if (minCuts > 0 && sites.length < minCuts && !(includeZeroCuts && sites.length === 0)) continue;
      if (maxCuts > 0 && sites.length > maxCuts) continue;
      results.push({
        enzyme,
        name: enzyme.name,
        recognition: enzyme.recognition,
        pattern: PlasmidMapEngine.formatRecognitionPattern(enzyme),
        overhangType: enzyme.overhangType,
        overhangLength: enzyme.overhangLength,
        isotype: enzyme.isotype,
        nicking: Boolean(enzyme.nicking),
        cuts: sites.length,
        isUnique: sites.length === 1,
        sites,
      });
    }

    // Sort: unique cutters first (classic cloning enzymes prioritized), then by cut count & position
    results.sort((a, b) => {
      if (a.cuts !== b.cuts) return a.cuts - b.cuts;
      const rankA = commonOrder.has(a.name.toLowerCase()) ? commonOrder.get(a.name.toLowerCase()) : 9999;
      const rankB = commonOrder.has(b.name.toLowerCase()) ? commonOrder.get(b.name.toLowerCase()) : 9999;
      if (rankA !== rankB) return rankA - rankB;
      const posA = a.sites[0]?.cutPos ?? 0;
      const posB = b.sites[0]?.cutPos ?? 0;
      return posA - posB || a.name.localeCompare(b.name);
    });

    return results;
  }

  static _scanEnzymeCircular(extended, length, enzyme) {
    const { recognition, recognitionLength, topCut, bottomCut } = enzyme;
    const reverse = PlasmidMapEngine.reverseComplement(recognition);
    const sites = [];
    const seenKeys = new Set();

    const collect = (motif, strand, topOffset, bottomOffset) => {
      const pushHit = (idx, matchedText) => {
        if (idx >= length) return;
        const topCut0 = topOffset === null ? null : (((idx + topOffset) % length) + length) % length;
        const bottomCut0 = bottomOffset === null ? null : (((idx + bottomOffset) % length) + length) % length;
        const key = `${idx}:${topCut0}:${bottomCut0}:${strand}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);

        const start = idx + 1;
        const end = ((idx + recognitionLength - 1) % length) + 1;
        const wrapsOrigin = idx + recognitionLength > length;
        const segments = wrapsOrigin
          ? [
              { start, end: length },
              { start: 1, end },
            ]
          : [{ start, end }];
        const primaryCut0 = topCut0 ?? bottomCut0 ?? idx;
        const cutPos = primaryCut0 === 0 ? length : primaryCut0;

        sites.push({
          enzyme: enzyme.name,
          overhangType: enzyme.overhangType,
          overhangLength: enzyme.overhangLength,
          nicking: Boolean(enzyme.nicking),
          pattern: PlasmidMapEngine.formatRecognitionPattern(enzyme),
          recognition,
          site: matchedText,
          strand,
          position: start,
          start,
          end,
          cutPos,
          topCut0: topCut0 ?? primaryCut0,
          bottomCut0: bottomCut0 ?? primaryCut0,
          wrapsOrigin,
          segments,
        });
      };

      if (/[^ACGT]/.test(motif)) {
        const regex = PlasmidMapEngine._buildIUPACRegex(motif);
        let match;
        while ((match = regex.exec(extended)) !== null) {
          if (match.index >= length) break;
          pushHit(match.index, match[0]);
          regex.lastIndex = match.index + 1;
        }
      } else {
        for (let idx = extended.indexOf(motif); idx !== -1 && idx < length; idx = extended.indexOf(motif, idx + 1)) {
          pushHit(idx, motif);
        }
      }
    };

    collect(recognition, '+', topCut, bottomCut);
    if (reverse !== recognition) {
      collect(
        reverse,
        '-',
        bottomCut === null ? null : recognitionLength - bottomCut,
        topCut === null ? null : recognitionLength - topCut
      );
    }

    sites.sort((a, b) => a.topCut0 - b.topCut0 || a.start - b.start);
    return sites;
  }

  /**
   * Scans a single enzyme linearly inside a sliced window `[padStart, padEnd)` of a
   * genome sequence, returning only hits whose cut position falls within `[start0, end0]`.
   */
  static _scanEnzymeLinearWindow(windowUpper, padStart, start0, end0, enzyme) {
    const { recognition, recognitionLength, topCut, bottomCut } = enzyme;
    const reverse = PlasmidMapEngine.reverseComplement(recognition);
    const sites = [];
    const seenKeys = new Set();

    const collect = (motif, strand, topOffset, bottomOffset) => {
      const pushHit = (localIdx, matchedText) => {
        const genomicStart0 = padStart + localIdx;
        const topCut0 = topOffset === null ? null : genomicStart0 + topOffset;
        const bottomCut0 = bottomOffset === null ? null : genomicStart0 + bottomOffset;
        const primaryOffset = topOffset ?? bottomOffset ?? 0;
        const cutPos0 = genomicStart0 + primaryOffset;
        if (cutPos0 < start0 || cutPos0 > end0) return;

        const key = `${genomicStart0}:${cutPos0}:${strand}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);

        sites.push({
          enzyme: enzyme.name,
          recognition,
          recognitionLength,
          pattern: PlasmidMapEngine.formatRecognitionPattern(enzyme),
          overhangType: enzyme.overhangType,
          overhangLength: enzyme.overhangLength,
          nicking: Boolean(enzyme.nicking),
          cutsOutsideSite: Boolean(enzyme.cutsOutsideSite),
          isotype: enzyme.isotype,
          suppliers: enzyme.suppliers || [],
          site: matchedText,
          strand,
          position: genomicStart0 + 1,
          start: genomicStart0 + 1,
          end: genomicStart0 + recognitionLength,
          cutPos: cutPos0 + 1,
          cutPos0,
          topCut0,
          bottomCut0,
        });
      };

      if (/[^ACGT]/.test(motif)) {
        const regex = PlasmidMapEngine._buildIUPACRegex(motif);
        let match;
        while ((match = regex.exec(windowUpper)) !== null) {
          pushHit(match.index, match[0]);
          regex.lastIndex = match.index + 1;
        }
      } else {
        for (let idx = windowUpper.indexOf(motif); idx !== -1; idx = windowUpper.indexOf(motif, idx + 1)) {
          pushHit(idx, motif);
        }
      }
    };

    collect(recognition, '+', topCut, bottomCut);
    if (reverse !== recognition) {
      collect(
        reverse,
        '-',
        bottomCut === null ? null : recognitionLength - bottomCut,
        topCut === null ? null : recognitionLength - topCut
      );
    }

    sites.sort((a, b) => a.cutPos0 - b.cutPos0 || a.start - b.start);
    return sites;
  }

  /**
   * Large-genome-safe linear restriction site scanner for a visible viewport window.
   * Only slices `[start0 - pad, end0 + pad]` and short-circuits in O(1) when the
   * viewport exceeds `maxWindowBp`.
   */
  static findLinearRestrictionSitesInWindow(sequence, start0, end0, options = {}) {
    const seqLen = typeof sequence === 'string' ? sequence.length : 0;
    const clampedStart = Math.max(0, Math.floor(Number(start0) || 0));
    const clampedEnd = Math.min(seqLen, Math.ceil(Number(end0) || 0));
    const windowLength = Math.max(0, clampedEnd - clampedStart);

    const {
      enzymeDb = null,
      preset = 'unique-six-plus',
      maxWindowBp = 50000,
      maxSites = 80,
      minRecognitionLength = 6,
      hideDegenerate = false,
      specificEnzymes = null,
    } = options;

    if (!seqLen || windowLength <= 0) {
      return { skipped: false, windowLength: 0, maxWindowBp, totalSites: 0, capped: false, sites: [], enzymeCount: 0 };
    }

    if (maxWindowBp > 0 && windowLength > maxWindowBp) {
      return {
        skipped: true,
        reason: 'window-too-large',
        windowLength,
        maxWindowBp,
        totalSites: 0,
        capped: false,
        sites: [],
        enzymeCount: 0,
      };
    }

    let candidates;
    if (Array.isArray(specificEnzymes) && specificEnzymes.length > 0) {
      const wanted = new Set(specificEnzymes.map(n => String(n).toLowerCase()));
      candidates = PlasmidMapEngine.getEnzymeCatalog(enzymeDb).filter(
        e => !/-HFv?2?$|-v2$/i.test(e.name) && wanted.has(e.name.toLowerCase())
      );
    } else {
      const effectiveMinLen =
        preset === 'eight-plus'
          ? Math.max(8, minRecognitionLength || 0)
          : preset === 'six-plus' || preset === 'unique-six-plus'
            ? Math.max(6, minRecognitionLength || 0)
            : preset === 'nicking'
              ? 3
              : minRecognitionLength || 4;
      candidates = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, preset, {
        minRecognitionLength: effectiveMinLen,
        hideDegenerate,
      });
    }

    const pad = Math.min(
      32,
      Math.max(
        16,
        candidates.reduce((m, e) => Math.max(m, e.recognitionLength + 16), 0)
      )
    );
    const padStart = Math.max(0, clampedStart - pad);
    const padEnd = Math.min(seqLen, clampedEnd + pad);
    const windowUpper = sequence.slice(padStart, padEnd).toUpperCase();

    const maxCutsInView =
      preset === 'unique-cutters' || preset === 'unique-six-plus' ? 1 : preset === 'unique-dual' ? 2 : 0;

    const allSites = [];
    let enzymeCount = 0;

    for (const enzyme of candidates) {
      const hits = PlasmidMapEngine._scanEnzymeLinearWindow(windowUpper, padStart, clampedStart, clampedEnd, enzyme);
      if (!hits.length) continue;
      if (maxCutsInView > 0 && hits.length > maxCutsInView) continue;
      enzymeCount++;
      const isUniqueInView = hits.length === 1;
      for (const hit of hits) {
        hit.cutsInView = hits.length;
        hit.isUniqueInView = isUniqueInView;
        allSites.push(hit);
      }
    }

    const totalSites = allSites.length;
    let sites = allSites;
    let capped = false;

    if (maxSites > 0 && allSites.length > maxSites) {
      capped = true;
      const commonOrder = new Map(COMMON_CLONING_ENZYMES.map((n, i) => [n.toLowerCase(), i]));
      // Prioritize unique-in-view, longer recognition motifs (8bp > 6bp > 4bp), and classic enzymes
      const prioritized = [...allSites].sort((a, b) => {
        if (a.isUniqueInView !== b.isUniqueInView) return a.isUniqueInView ? -1 : 1;
        if (a.recognitionLength !== b.recognitionLength) return b.recognitionLength - a.recognitionLength;
        const rA = commonOrder.has(a.enzyme.toLowerCase()) ? commonOrder.get(a.enzyme.toLowerCase()) : 9999;
        const rB = commonOrder.has(b.enzyme.toLowerCase()) ? commonOrder.get(b.enzyme.toLowerCase()) : 9999;
        if (rA !== rB) return rA - rB;
        return a.cutPos0 - b.cutPos0;
      });
      sites = prioritized.slice(0, maxSites).sort((a, b) => a.cutPos0 - b.cutPos0 || a.enzyme.localeCompare(b.enzyme));
    } else {
      sites.sort((a, b) => a.cutPos0 - b.cutPos0 || a.enzyme.localeCompare(b.enzyme));
    }

    return {
      skipped: false,
      windowLength,
      maxWindowBp,
      totalSites,
      capped,
      sites,
      enzymeCount,
    };
  }

  /**
   * Computes catalog & viewport-local counts for the Gene Track restriction enzyme menu.
   */
  static computeLinearWindowMenuCounts(sequence, start0, end0, enzymeDb = null, options = {}) {
    const seqLen = typeof sequence === 'string' ? sequence.length : 0;
    const clampedStart = Math.max(0, Math.floor(Number(start0) || 0));
    const clampedEnd = Math.min(seqLen, Math.ceil(Number(end0) || 0));
    const windowLength = Math.max(0, clampedEnd - clampedStart);
    const { maxWindowBp = 50000, minRecognitionLength = 4, hideDegenerate = false } = options;

    const prefOpts = { minRecognitionLength, hideDegenerate };
    const allCommercial = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, 'all-commercial', prefOpts);
    const nonredundant = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, 'nonredundant-commercial', prefOpts);
    const neb = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, 'neb', prefOpts);
    const thermo = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, 'thermo-fisher', prefOpts);
    const sixPlus = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, 'six-plus', prefOpts);
    const eightPlus = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, 'eight-plus', prefOpts);
    const typeIIs = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, 'type-iis', prefOpts);
    const nicking = PlasmidMapEngine.getEnzymeSetCandidates(enzymeDb, 'nicking', prefOpts);

    let uniqueInView = null;
    let uniqueDualInView = null;
    let uniqueSixPlusInView = null;

    if (seqLen > 0 && windowLength > 0 && (maxWindowBp <= 0 || windowLength <= maxWindowBp)) {
      uniqueInView = 0;
      uniqueDualInView = 0;
      uniqueSixPlusInView = 0;
      const pad = 32;
      const padStart = Math.max(0, clampedStart - pad);
      const padEnd = Math.min(seqLen, clampedEnd + pad);
      const windowUpper = sequence.slice(padStart, padEnd).toUpperCase();

      for (const enzyme of nonredundant) {
        const hits = PlasmidMapEngine._scanEnzymeLinearWindow(windowUpper, padStart, clampedStart, clampedEnd, enzyme);
        if (hits.length === 1) {
          uniqueInView++;
          uniqueDualInView++;
          if (enzyme.recognitionLength >= 6) uniqueSixPlusInView++;
        } else if (hits.length === 2) {
          uniqueDualInView++;
        }
      }
    }

    const counts = {
      'all-commercial': allCommercial.length,
      'nonredundant-commercial': nonredundant.length,
      neb: neb.length,
      'thermo-fisher': thermo.length,
      'unique-cutters': uniqueInView,
      'unique-dual': uniqueDualInView,
      'six-plus': sixPlus.length,
      'unique-six-plus': uniqueSixPlusInView,
      'eight-plus': eightPlus.length,
      'type-iis': typeIIs.length,
      nicking: nicking.length,
    };
    for (const supplier of PlasmidMapEngine.getCommercialSuppliers(enzymeDb, prefOpts)) {
      counts[`supplier:${supplier.code}`] = supplier.count;
    }
    return counts;
  }

  /**
   * Computes exact circular restriction digest fragments from a list of cut sites.
   * For a circular DNA molecule:
   * - 0 cuts -> 1 uncut circular molecule (`length` bp)
   * - 1 cut  -> 1 linearized full-length fragment (`length` bp)
   * - N cuts -> N linear fragments summing strictly to `length` bp (with wrap-around fragment across origin)
   */
  static computeCircularDigest(length, cutSites) {
    if (!length || length <= 0) {
      return { cuts: [], fragments: [], circular: true };
    }
    const validSites = (cutSites || []).filter(s => !s.nicking && Number.isFinite(s.topCut0));
    if (!validSites.length) {
      return {
        cuts: [],
        circular: true,
        fragments: [
          {
            index: 1,
            start: 1,
            end: length,
            length,
            circular: true,
            wrapsOrigin: false,
            segments: [{ start: 1, end: length }],
            leftEnzyme: null,
            rightEnzyme: null,
            leftOverhang: null,
            rightOverhang: null,
          },
        ],
      };
    }

    // Sort and merge cuts at identical 0-based cleavage positions
    const sorted = [...validSites].sort((a, b) => a.topCut0 - b.topCut0);
    const merged = [];
    for (const site of sorted) {
      const last = merged[merged.length - 1];
      if (last && last.topCut0 === site.topCut0) {
        if (!last.enzymes.includes(site.enzyme)) last.enzymes.push(site.enzyme);
      } else {
        merged.push({
          topCut0: site.topCut0,
          cutPos: site.topCut0 === 0 ? length : site.topCut0,
          enzymes: [site.enzyme],
          overhangType: site.overhangType,
          overhangLength: site.overhangLength,
        });
      }
    }

    const fragments = [];
    if (merged.length === 1) {
      const cut = merged[0];
      const enzymeLabel = cut.enzymes.join(' + ');
      const wrapsOrigin = cut.topCut0 > 0;
      const start = wrapsOrigin ? cut.topCut0 + 1 : 1;
      const end = wrapsOrigin ? cut.topCut0 : length;
      const segments = wrapsOrigin
        ? [
            { start, end: length },
            { start: 1, end },
          ]
        : [{ start: 1, end: length }];
      fragments.push({
        index: 1,
        start,
        end,
        length,
        circular: false,
        wrapsOrigin,
        segments,
        leftEnzyme: enzymeLabel,
        rightEnzyme: enzymeLabel,
        leftOverhang: cut.overhangType,
        rightOverhang: cut.overhangType,
      });
      return { cuts: merged, circular: false, fragments };
    }

    for (let i = 0; i < merged.length; i++) {
      const left = merged[i];
      const right = merged[(i + 1) % merged.length];
      const fragLen = i < merged.length - 1 ? right.topCut0 - left.topCut0 : length - left.topCut0 + right.topCut0;
      if (fragLen <= 0) continue;
      const start = (left.topCut0 % length) + 1;
      const end = right.topCut0 === 0 ? length : right.topCut0;
      const wrapsOrigin = start > end;
      const segments = wrapsOrigin
        ? [
            { start, end: length },
            { start: 1, end },
          ]
        : [{ start, end }];
      fragments.push({
        index: fragments.length + 1,
        start,
        end,
        length: fragLen,
        circular: false,
        wrapsOrigin,
        segments,
        leftEnzyme: left.enzymes.join(' + '),
        rightEnzyme: right.enzymes.join(' + '),
        leftOverhang: left.overhangType,
        rightOverhang: right.overhangType,
      });
    }

    return { cuts: merged, circular: false, fragments };
  }

  /**
   * Builds a clean inline mini agarose gel SVG (1 kb ladder + digest lane) for circular digests.
   */
  static buildMiniGelSvg(fragments, ladder = [10000, 6000, 4000, 3000, 2000, 1500, 1000, 750, 500, 250, 100]) {
    const width = 220;
    const height = 190;
    const topY = 26;
    const bottomY = 172;
    const allSizes = [...ladder, ...(fragments || []).map(f => f.length)].filter(n => n > 0);
    const maxLog = Math.log10(Math.max(...allSizes, 10000) * 1.25);
    const minLog = Math.log10(Math.min(...allSizes, 100) * 0.8);
    const sizeToY = bp => {
      const clamped = Math.max(20, bp);
      const frac = (maxLog - Math.log10(clamped)) / Math.max(0.1, maxLog - minLog);
      return topY + Math.max(0, Math.min(1, frac)) * (bottomY - topY);
    };

    const ladderSvg = ladder
      .map(bp => {
        const y = PlasmidMapEngine.formatCoord(sizeToY(bp));
        const label = bp >= 1000 ? `${bp / 1000}k` : String(bp);
        const bright = bp === 3000 || bp === 1000;
        return [
          `<line x1="48" y1="${y}" x2="94" y2="${y}" stroke="${bright ? '#93c5fd' : '#60a5fa'}" stroke-width="${bright ? 2.4 : 1.5}" stroke-linecap="round" opacity="${bright ? 0.95 : 0.72}"/>`,
          `<text x="42" y="${y}" dy="3" text-anchor="end" fill="#94a3b8" font-size="8.5" font-family="ui-monospace,monospace">${label}</text>`,
        ].join('');
      })
      .join('');

    const bandsSvg = (fragments || [])
      .map(frag => {
        const y = PlasmidMapEngine.formatCoord(sizeToY(frag.length));
        const intensity = Math.min(1, Math.max(0.45, Math.log10(Math.max(100, frag.length)) / 4));
        return `<g class="plasmid-gel-band" data-fragment="${frag.index - 1}" style="cursor:pointer">
          <line x1="120" y1="${y}" x2="178" y2="${y}" stroke="#34d399" stroke-width="2.6" stroke-linecap="round" opacity="${intensity.toFixed(2)}"/>
          <text x="184" y="${y}" dy="3" text-anchor="start" fill="#e2e8f0" font-size="8.5" font-family="ui-monospace,monospace">${frag.length.toLocaleString()}</text>
          <title>#${frag.index}: ${frag.length.toLocaleString()} bp (${frag.start}–${frag.end})</title>
        </g>`;
      })
      .join('');

    return `<svg class="plasmid-mini-gel-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Virtual agarose gel">
      <rect x="0" y="0" width="${width}" height="${height}" rx="8" fill="#0f172a"/>
      <rect x="48" y="18" width="46" height="5" rx="1.5" fill="#1e293b" stroke="#334155" stroke-width="0.7"/>
      <rect x="120" y="18" width="58" height="5" rx="1.5" fill="#1e293b" stroke="#334155" stroke-width="0.7"/>
      <text x="71" y="13" text-anchor="middle" fill="#94a3b8" font-size="8.5" font-weight="600">Ladder</text>
      <text x="149" y="13" text-anchor="middle" fill="#a7f3d0" font-size="8.5" font-weight="600">Digest</text>
      ${ladderSvg}
      ${bandsSvg}
    </svg>`;
  }

  /**
   * Produces a standalone, publication-ready SVG string with embedded CSS styles
   * and explicit background fill so the exported map opens cleanly in Illustrator,
   * Inkscape, PowerPoint, and web browsers.
   */
  static buildStandaloneSvg(svgElement, theme = {}, options = {}) {
    if (!svgElement) return '';
    const clone = svgElement.cloneNode(true);
    const viewBox = clone.getAttribute('viewBox') || '0 0 620 560';
    const [, , originalWidth, originalHeight] = viewBox.split(/\s+/);
    const { width: vbW = originalWidth, height: vbH = originalHeight, legend = [], key } = options;
    clone.setAttribute('viewBox', `0 0 ${vbW} ${vbH}`);
    const bg = theme.background || '#ffffff';
    const textPrimary = theme.textPrimary || '#0f172a';
    const textSecondary = theme.textSecondary || '#475569';
    const border = theme.border || '#cbd5e1';
    const enzymeColor = theme.enzymeColor || '#0369a1';
    const enzymeUnique = theme.enzymeUnique || '#be123c';
    const primerColor = theme.primerColor || '#7c3aed';

    clone.removeAttribute('xmlns');
    clone.setAttributeNS('http://www.w3.org/2000/xmlns/', 'xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', vbW);
    clone.setAttribute('height', vbH);
    clone.removeAttribute('style');
    clone.removeAttribute('tabindex');
    clone.removeAttribute('aria-describedby');
    clone.querySelector('#plasmidMapStage')?.removeAttribute('transform');

    // Remove transient interactive overlays from publication export.
    clone.querySelector('#plasmidSelectionOverlay')?.remove();
    clone.querySelector('#plasmidMapActions')?.remove();
    clone.querySelector('#plasmidDigestArc')?.remove();
    clone.querySelector('.plasmid-backbone-hit')?.remove();

    const styleEl = svgElement.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'style');
    styleEl.textContent = [
      `text { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif; fill: ${textPrimary}; }`,
      `.plasmid-backbone { fill: none; stroke: ${border}; stroke-width: 1.5; }`,
      `.plasmid-track-guide { fill: none; stroke: ${border}; stroke-width: 0.75; stroke-dasharray: 2 3; opacity: 0.55; }`,
      `.plasmid-tick-major { stroke: ${textSecondary}; stroke-width: 1.2; }`,
      `.plasmid-tick-minor { stroke: ${border}; stroke-width: 0.8; }`,
      `.plasmid-tick-label { fill: ${textSecondary}; font-size: 9.5px; }`,
      `.plasmid-center-name { fill: ${textPrimary}; font-size: 16px; font-weight: 700; }`,
      `.plasmid-center-length { fill: ${textSecondary}; font-size: 12px; font-weight: 600; }`,
      `.plasmid-center-meta { fill: ${textSecondary}; font-size: 10px; }`,
      `.plasmid-intron-connector { fill: none; stroke: ${textSecondary}; stroke-width: 1; stroke-dasharray: 3 2; }`,
      `.plasmid-leader-line { fill: none; stroke: var(--plasmid-callout-color, ${border}); stroke-width: 0.9; stroke-linecap: round; stroke-linejoin: round; }`,
      `.plasmid-leader-line.is-enzyme { stroke: ${enzymeColor}; opacity: 0.65; }`,
      `.plasmid-leader-line.is-unique { stroke: ${enzymeUnique}; opacity: 0.7; }`,
      `.plasmid-callout-text { font-size: 10.5px; font-weight: 500; fill: ${textPrimary}; }`,
      `.plasmid-callout-text.is-enzyme { font-size: 9.5px; fill: ${enzymeColor}; }`,
      `.plasmid-callout-text.is-unique { font-size: 9.8px; font-weight: 600; fill: ${enzymeUnique}; }`,
      `.plasmid-enzyme-stem { stroke: ${enzymeColor}; stroke-width: 0.7; stroke-dasharray: 2 2; opacity: 0.32; }`,
      `.plasmid-enzyme-stem.is-unique { stroke: ${enzymeUnique}; opacity: 0.35; }`,
      `.plasmid-enzyme-stem.is-unlabeled { opacity: 0.14; }`,
      `.plasmid-enzyme-tick { stroke: ${enzymeColor}; stroke-width: 1.25; }`,
      `.plasmid-enzyme-tick.is-unique { stroke: ${enzymeUnique}; stroke-width: 1.6; }`,
      `.plasmid-enzyme-tick.is-unlabeled { opacity: 0.32; }`,
      `.plasmid-primer-arrow { stroke: none; }`,
      `.plasmid-callout-text.is-primer { font-size: 9.5px; fill: ${primerColor}; }`,
      `.plasmid-gc-above { fill: #10b981; fill-opacity: 0.28; stroke: #059669; stroke-width: 0.7; }`,
      `.plasmid-gc-below { fill: #f59e0b; fill-opacity: 0.25; stroke: #d97706; stroke-width: 0.7; }`,
      `.plasmid-gc-skew-above { fill: #3b82f6; fill-opacity: 0.24; stroke: #2563eb; stroke-width: 0.7; }`,
      `.plasmid-gc-skew-below { fill: #ef4444; fill-opacity: 0.22; stroke: #dc2626; stroke-width: 0.7; }`,
      `.plasmid-gc-mean { fill: none; stroke: ${border}; stroke-width: 0.7; stroke-dasharray: 2 2; }`,
    ].join('\n');

    const bgRect = svgElement.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bgRect.setAttribute('x', '0');
    bgRect.setAttribute('y', '0');
    bgRect.setAttribute('width', vbW);
    bgRect.setAttribute('height', vbH);
    bgRect.setAttribute('fill', bg);

    if (!options.transparent) clone.insertBefore(bgRect, clone.firstChild);
    for (const node of clone.querySelectorAll('.is-selected, .is-muted, .is-match')) {
      node.classList.remove('is-selected', 'is-muted', 'is-match');
    }
    const make = tag => svgElement.ownerDocument.createElementNS('http://www.w3.org/2000/svg', tag);
    legend.forEach(({ name, fills }, index) => {
      const group = make('g');
      const x = key === 'right' ? 648 : 16 + (index % 3) * 210;
      const y = key === 'right' ? 24 + index * 22 : 472 + Math.floor(index / 3) * 22;
      group.setAttribute('transform', `translate(${x},${y})`);
      group.setAttribute('class', 'figure-key');
      const swatches = fills.slice(0, 4);
      swatches.forEach((fill, i) => {
        const rect = make('rect');
        rect.setAttribute('x', (i * 16) / swatches.length);
        rect.setAttribute('y', -6);
        rect.setAttribute('width', 16 / swatches.length);
        rect.setAttribute('height', 10);
        rect.setAttribute('fill', fill);
        group.append(rect);
      });
      const label = make('text');
      label.setAttribute('x', 22);
      label.setAttribute('y', 3);
      label.setAttribute('font-size', 11);
      label.textContent = name.length > 21 ? name.slice(0, 20) + '…' : name;
      group.append(label);
      clone.append(group);
    });
    clone.insertBefore(styleEl, clone.firstChild);

    const serialized =
      typeof XMLSerializer !== 'undefined' ? new XMLSerializer().serializeToString(clone) : clone.outerHTML;
    return `<?xml version="1.0" encoding="UTF-8"?>\n${serialized}`;
  }
}

if (typeof window !== 'undefined') {
  window.PlasmidMapEngine = PlasmidMapEngine;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = PlasmidMapEngine;
}
