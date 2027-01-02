/* global restrictionEnzymeCatalog */

// Manufacturer references for entries outside the REBASE snapshot:
// https://www.neb.com/en/tools-and-resources/selection-charts/alphabetized-list-of-recognition-specificities
// https://www.neb.com/tools-and-resources/selection-charts/type-iis-restriction-enzymes
const RESTRICTION_PRODUCT_VARIANTS = {
  'AgeI-HF': 'AgeI',
  'BamHI-HF': 'BamHI',
  'BbsI-HF': 'BbsI',
  'BsaI-HFv2': 'BsaI',
  'BsmBI-v2': 'BsmBI',
  'EcoRI-HF': 'EcoRI',
  'EcoRV-HF': 'EcoRV',
  'HindIII-HF': 'HindIII',
  'NheI-HF': 'NheI',
  'NotI-HF': 'NotI',
  'SalI-HF': 'SalI',
  'SbfI-HF': 'SbfI',
};

const RESTRICTION_LEGACY_ALIASES = {
  'BamHI-HFv2': 'BamHI-HF',
  'BstEII-v2': 'BstEII',
  'ClaI-v2': 'ClaI',
  'EcoRI-HFv2': 'EcoRI-HF',
  'HpaI-v2': 'HpaI',
  'MfeI-v2': 'MfeI',
  'NheI-HFv2': 'NheI-HF',
  'NotI-HFv2': 'NotI-HF',
  'PvuII-HFv2': 'PvuII',
  'SwaI-v2': 'SwaI',
  'XhoI-v2': 'XhoI',
  HfI: 'HinfI',
  NlaII: 'MboI',
  Tsp509I: 'TasI',
};

// Absolute offsets from the beginning of the top-strand motif. Missing
// strand offsets are null so they can never be mistaken for blunt cuts.
const RESTRICTION_NICKASES = [
  ['Nb.BbvCI', 'CCTCAGC', null, 5],
  ['Nb.BsmI', 'GAATGC', null, 5],
  ['Nb.BsrDI', 'GCAATG', null, 6],
  ['Nb.BssSI', 'CACGAG', null, 5],
  ['Nb.BtsI', 'GCAGTG', null, 6],
  ['Nt.AlwI', 'GGATC', 9, null],
  ['Nt.BbvCI', 'CCTCAGC', 2, null],
  ['Nt.BsmAI', 'GTCTC', 6, null],
  ['Nt.BspQI', 'GCTCTTC', 8, null],
  ['Nt.BstNBI', 'GAGTC', 9, null],
  ['Nt.CviPII', 'CCD', 0, null],
  ['WarmStart Nt.BstNBI', 'GAGTC', 9, null],
];

// Single-cut entries cross-checked against NEB's Type IIS selection chart.
const VERIFIED_TYPE_IIS_ENZYMES = new Set([
  'AcuI',
  'AlwI',
  'BbsI',
  'BbvI',
  'BccI',
  'BceAI',
  'BciVI',
  'BcoDI',
  'BfuAI',
  'BmrI',
  'BpmI',
  'BpuEI',
  'BsaI',
  'BseRI',
  'BsgI',
  'BsmAI',
  'BsmBI',
  'BsmFI',
  'BsmI',
  'BspCNI',
  'BspMI',
  'BspQI',
  'BsrDI',
  'BsrI',
  'BtgZI',
  'BtsCI',
  'BtsI',
  'BtsIMutI',
  'EarI',
  'EciI',
  'Esp3I',
  'FauI',
  'FokI',
  'HgaI',
  'HphI',
  'HpyAV',
  'MboII',
  'MlyI',
  'MmeI',
  'MnlI',
  'NmeAIII',
  'PaqCI',
  'PleI',
  'SapI',
  'SfaNI',
]);

// Practical reaction metadata for common cloning and diagnostic restriction enzymes
// (NEB standard profiles: universal rCutSmart vs dedicated buffers, optimal temp,
// recommended 5' end-cleavage protective bases, and Dam/Dcm/CpG methylation flags).
const ENZYME_REACTION_PROFILES = Object.freeze({
  EcoRI:   { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  BamHI:   { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  HindIII: { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  XhoI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: true,  starActivityRisk: false },
  NdeI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 8, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  NcoI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  NheI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  XbaI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: true,  dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  SalI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: true,  starActivityRisk: false },
  SpeI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  NotI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 8, damSensitive: false, dcmSensitive: false, cpgSensitive: true,  starActivityRisk: false },
  KpnI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  SacI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  PstI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  AgeI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: true,  starActivityRisk: false },
  BglII:   { buffer: 'NEB3.1',    tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  ClaI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: true,  dcmSensitive: false, cpgSensitive: true,  starActivityRisk: false },
  MluI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: true,  starActivityRisk: false },
  SphI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  AvrII:   { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  PacI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  SbfI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  AscI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: true,  starActivityRisk: false },
  EcoRV:   { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  PvuII:   { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  SmaI:    { buffer: 'rCutSmart', tempC: 25, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: true,  starActivityRisk: false },
  ApaI:    { buffer: 'rCutSmart', tempC: 25, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: true,  cpgSensitive: true,  starActivityRisk: false },
  ScaI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  DraI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  AflII:   { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  StuI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: true,  cpgSensitive: false, starActivityRisk: false },
  BsaI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: true,  cpgSensitive: true,  starActivityRisk: false },
  BsmBI:   { buffer: 'NEB3.1',    tempC: 55, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: true,  starActivityRisk: false },
  BbsI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  SapI:    { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: false, starActivityRisk: false },
  PaqCI:   { buffer: 'rCutSmart', tempC: 37, minEndCleavageBp: 6, damSensitive: false, dcmSensitive: false, cpgSensitive: true,  starActivityRisk: false },
});

/**
 * Offline restriction catalog. All offsets are zero-based boundaries relative
 * to the beginning of the 5′→3′ recognition motif on the top strand.
 */
class RestrictionEnzymeDatabase {
  constructor() {
    const catalog =
      typeof restrictionEnzymeCatalog !== 'undefined'
        ? restrictionEnzymeCatalog
        : require('../../../data/restriction-enzyme-catalog');
    this.supplierNames = catalog.suppliers;
    this._enzymes = new Map();
    this._aliases = new Map();

    for (const [name, recognition, topCut, bottomCut, supplierCodes, rebaseId] of catalog.enzymes) {
      this._addEnzyme({ name, recognition, topCut, bottomCut, supplierCodes, rebaseId });
    }
    for (const [name, parent] of Object.entries(RESTRICTION_PRODUCT_VARIANTS)) {
      const { recognition, topCut, bottomCut, isotype } = this.get(parent);
      this._addEnzyme({ name, recognition, topCut, bottomCut, isotype, supplierCodes: 'N' });
    }
    for (const [name, recognition, topCut, bottomCut] of RESTRICTION_NICKASES) {
      this._addEnzyme({ name, recognition, topCut, bottomCut, supplierCodes: 'N' });
    }
    for (const [alias, name] of Object.entries(RESTRICTION_LEGACY_ALIASES)) {
      const enzyme = this.get(name);
      this._aliases.set(alias.toLowerCase(), enzyme);
      enzyme.aliases.push(alias);
    }

    const groups = new Map();
    for (const enzyme of this._enzymes.values()) {
      const group = groups.get(enzyme.cleavageKey) ?? [];
      group.push(enzyme);
      groups.set(enzyme.cleavageKey, group);
    }
    for (const group of groups.values()) {
      for (const enzyme of group) {
        enzyme.isoschizomers = group.filter(entry => entry !== enzyme).map(entry => entry.name);
      }
    }
  }

  _addEnzyme({ name, recognition, topCut, bottomCut, supplierCodes, rebaseId = null, isotype = null }) {
    const recognitionLength = recognition.length;
    const nicking = topCut === null || bottomCut === null;
    const overhangType = nicking ? 'nick' : this._determineOverhangType(topCut, bottomCut);
    const reverse = this.reverseComplementIUPAC(recognition);
    const reverseTop = bottomCut === null ? null : recognitionLength - bottomCut;
    const reverseBottom = topCut === null ? null : recognitionLength - topCut;
    const forwardKey = [recognition, topCut, bottomCut].join(':');
    const reverseKey = [reverse, reverseTop, reverseBottom].join(':');
    const enzyme = {
      name,
      recognition,
      recognitionLength,
      topCut,
      bottomCut,
      isPalindromic: recognition === reverse,
      isotype: VERIFIED_TYPE_IIS_ENZYMES.has(name) ? 'typeIIs' : isotype,
      commercial: supplierCodes.length > 0,
      supplierCodes,
      suppliers: Array.from(supplierCodes, code => this.supplierNames[code]),
      rebaseId,
      nicking,
      cutsOutsideSite: [topCut, bottomCut].some(cut => cut !== null && (cut < 0 || cut > recognitionLength)),
      overhangType,
      overhangLength: nicking ? null : Math.abs(topCut - bottomCut),
      recognitionKey: recognition < reverse ? recognition : reverse,
      cleavageKey: forwardKey < reverseKey ? forwardKey : reverseKey,
      aliases: [],
      isoschizomers: [],
    };
    this._enzymes.set(name.toLowerCase(), enzyme);
  }

  _determineOverhangType(topCut, bottomCut) {
    if (topCut === bottomCut) return 'blunt';
    return topCut < bottomCut ? "5'_overhang" : "3'_overhang";
  }

  get(name) {
    if (typeof name !== 'string') return null;
    const key = name.trim().toLowerCase();
    return this._enzymes.get(key) ?? this._aliases.get(key) ?? null;
  }

  has(name) {
    return this.get(name) !== null;
  }

  /**
   * Return buffer, temperature, end-cleavage protection, and methylation profile
   * for a restriction enzyme (resolving HF/v2 variants to their base enzyme).
   */
  getReactionProfile(name) {
    if (typeof name !== 'string' || !name.trim()) return null;
    const raw = name.trim();
    const base = raw.replace(/-(?:HFv\d+|HF|v\d+)$/i, '');
    const entry = this.get(raw) || this.get(base);
    const canonical = entry?.name ? entry.name.replace(/-(?:HFv\d+|HF|v\d+)$/i, '') : base;
    return (
      ENZYME_REACTION_PROFILES[canonical] ||
      ENZYME_REACTION_PROFILES[base] || {
        buffer: 'rCutSmart',
        tempC: 37,
        minEndCleavageBp: 6,
        damSensitive: false,
        dcmSensitive: false,
        cpgSensitive: false,
        starActivityRisk: false,
      }
    );
  }

  /**
   * Derive exact Type IIS spacer and sticky-overhang geometry from cut offsets.
   */
  getTypeIIsGeometry(nameOrEnzyme) {
    const enzyme = typeof nameOrEnzyme === 'string' ? this.get(nameOrEnzyme) : nameOrEnzyme;
    if (!enzyme || enzyme.nicking) return null;
    const recLen = enzyme.recognition.length;
    const nearCut = Math.min(enzyme.topCut, enzyme.bottomCut);
    const farCut = Math.max(enzyme.topCut, enzyme.bottomCut);
    const spacerLen = Math.max(0, nearCut - recLen);
    const overhangLen = Math.abs(enzyme.bottomCut - enzyme.topCut);
    return {
      enzyme: enzyme.name,
      recognition: enzyme.recognition,
      recognitionLength: recLen,
      spacerLen,
      overhangLen,
      farCutOffset: farCut - recLen,
      is5PrimeOverhang: enzyme.topCut < enzyme.bottomCut,
    };
  }

  /**
   * Evaluate double-digest compatibility (same buffer & reaction temperature).
   */
  checkCompatibility(enzymeA, enzymeB) {
    return this.assessDoubleDigestCompatibility(enzymeA, enzymeB);
  }

  assessDoubleDigestCompatibility(enzymeA, enzymeB) {
    const pA = this.getReactionProfile(enzymeA);
    const pB = this.getReactionProfile(enzymeB);
    if (!pA || !pB) {
      return { compatible: true, sameBuffer: true, sameTemp: true, buffer: 'rCutSmart', tempC: 37, warnings: [] };
    }
    const sameBuffer = pA.buffer === pB.buffer;
    const sameTemp = pA.tempC === pB.tempC;
    const warnings = [];
    if (!sameBuffer) warnings.push(`Buffer mismatch: ${enzymeA} (${pA.buffer}) vs ${enzymeB} (${pB.buffer}).`);
    if (!sameTemp) warnings.push(`Temperature mismatch: ${enzymeA} (${pA.tempC}°C) vs ${enzymeB} (${pB.tempC}°C).`);
    return {
      compatible: sameBuffer && sameTemp,
      sameBuffer,
      sameTemp,
      buffer: sameBuffer ? pA.buffer : `${pA.buffer}/${pB.buffer}`,
      tempC: sameTemp ? pA.tempC : Math.max(pA.tempC, pB.tempC),
      damSensitive: Boolean(pA.damSensitive || pB.damSensitive),
      dcmSensitive: Boolean(pA.dcmSensitive || pB.dcmSensitive),
      warnings,
    };
  }

  getAll() {
    return Array.from(this._enzymes.values());
  }

  getNames() {
    return this.getAll().map(enzyme => enzyme.name);
  }

  getByOverhangType(type) {
    return this.getAll().filter(enzyme => enzyme.overhangType === type);
  }

  getByRecognitionLength(length) {
    return this.getAll().filter(enzyme => enzyme.recognitionLength === length);
  }

  getCommerciallyAvailable() {
    return this.getAll().filter(enzyme => enzyme.commercial);
  }

  search(query) {
    const text = query.trim().toLowerCase();
    return this.getAll().filter(enzyme =>
      [enzyme.name, enzyme.recognition, ...enzyme.aliases].some(value => value.toLowerCase().includes(text))
    );
  }

  getIUPACRegex(pattern) {
    const iupacMap = {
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

    let regexStr = '';
    for (const char of pattern.toUpperCase()) {
      regexStr += iupacMap[char] || char;
    }
    return new RegExp(regexStr, 'g');
  }

  reverseComplementIUPAC(pattern) {
    const complementMap = {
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
    };
    return pattern
      .toUpperCase()
      .split('')
      .reverse()
      .map(c => complementMap[c] || c)
      .join('');
  }
}

if (typeof window !== 'undefined') {
  window.RestrictionEnzymeDatabase = RestrictionEnzymeDatabase;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = RestrictionEnzymeDatabase;
}
