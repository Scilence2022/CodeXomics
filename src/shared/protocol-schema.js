'use strict';
// @ts-check

/**
 * Shared schema definitions, category catalog, default presets, and validator
 * for CodeXomics structured wet-lab / reagent kit protocols.
 *
 * Consumed by both main process (ProtocolRegistryService) and renderer
 * (ProtocolService, ProtocolRecipeEvaluator, ProtocolManagerUI).
 */

const PROTOCOL_SCHEMA_VERSION = '1.0.0';

const PROTOCOL_CATEGORIES = Object.freeze({
  pcr_polymerase: {
    id: 'pcr_polymerase',
    name: 'PCR Polymerases',
    zhName: 'PCR 聚合酶',
    icon: 'fa-dna',
    color: '#2563eb',
    description: 'High-fidelity, routine, and fast PCR master mixes & polymerases with Tm/Ta rules and extension speeds.',
  },
  cloning_assembly: {
    id: 'cloning_assembly',
    name: 'Cloning & Assembly Kits',
    zhName: '克隆与组装试剂盒',
    icon: 'fa-puzzle-piece',
    color: '#0d9488',
    description: 'Seamless homologous recombination (NEBuilder, Gibson, In-Fusion, ClonExpress), Golden Gate, and Gateway kits.',
  },
  restriction_digest: {
    id: 'restriction_digest',
    name: 'Restriction & Ligation',
    zhName: '酶切与连接体系',
    icon: 'fa-cut',
    color: '#7c3aed',
    description: 'Commercial restriction enzyme buffer systems (rCutSmart, FastDigest, QuickCut) and T4 DNA ligation recipes.',
  },
  mutagenesis: {
    id: 'mutagenesis',
    name: 'Site-Directed Mutagenesis',
    zhName: '定点突变试剂盒',
    icon: 'fa-edit',
    color: '#ea580c',
    description: 'Exponential PCR + KLD, recombination-based SDM, and QuikChange mutagenesis protocols.',
  },
  crispr_oligo: {
    id: 'crispr_oligo',
    name: 'CRISPR & Oligo Cloning',
    zhName: 'CRISPR 与寡核苷酸克隆',
    icon: 'fa-crosshairs',
    color: '#db2777',
    description: 'sgRNA/shRNA oligo duplex phosphorylation, annealing, and Type IIS Golden Gate vector insertion.',
  },
  transformation_screening: {
    id: 'transformation_screening',
    name: 'Transformation & Screening',
    zhName: '转化、菌落筛选与测序',
    icon: 'fa-vials',
    color: '#059669',
    description: 'Competent cell transformation, colony PCR screening, and Sanger sequencing preparation workflows.',
  },
});

const VALID_CATEGORIES = Object.freeze(new Set(Object.keys(PROTOCOL_CATEGORIES)));

const BUILTIN_PRESETS = Object.freeze([
  {
    id: 'neb_standard',
    name: 'NEB Standard Cloning Suite',
    zhName: 'NEB 经典分子克隆套装',
    vendor: 'NEB',
    builtin: true,
    description: 'Q5 High-Fidelity PCR + NEBuilder HiFi / rCutSmart / Golden Gate BsaI-HFv2 + Q5 SDM KLD.',
    protocols: {
      pcr_polymerase: 'neb_q5_2x_master_mix',
      cloning_assembly: 'neb_nebuilder_hifi_e2621',
      golden_gate: 'neb_golden_gate_bsai_hfv2',
      restriction_digest: 'neb_rcutsmart_t4_ligation',
      mutagenesis: 'neb_q5_sdm_kld_e0554',
      crispr_oligo: 'crispr_sgrna_oligo_annealing_bbsi',
      transformation_screening: 'ecoli_dh5a_heat_shock',
    },
  },
  {
    id: 'vazyme_routine',
    name: 'Vazyme Routine Lab Suite',
    zhName: '诺唯赞 (Vazyme) 常规克隆套装',
    vendor: 'Vazyme',
    builtin: true,
    description: 'Phanta Max High-Fidelity PCR + ClonExpress II/Ultra + Thermo FastDigest + Mut Express II.',
    protocols: {
      pcr_polymerase: 'vazyme_phanta_max_p525',
      cloning_assembly: 'vazyme_clonexpress_ii_c112',
      cloning_assembly_multipart: 'vazyme_clonexpress_ultra_c115',
      golden_gate: 'neb_golden_gate_bsai_hfv2',
      restriction_digest: 'thermo_fastdigest_t4_ligation',
      mutagenesis: 'vazyme_mut_express_ii_c214',
      crispr_oligo: 'crispr_sgrna_oligo_annealing_bbsi',
      transformation_screening: 'ecoli_dh5a_heat_shock',
    },
  },
  {
    id: 'takara_fast',
    name: 'Takara Fast Cloning Suite',
    zhName: 'Takara 快速克隆套装',
    vendor: 'Takara',
    builtin: true,
    description: 'PrimeSTAR Max (5 s/kb fast PCR) + In-Fusion Snap Assembly + Takara QuickCut.',
    protocols: {
      pcr_polymerase: 'takara_primestar_max',
      cloning_assembly: 'takara_infusion_snap_638947',
      golden_gate: 'neb_golden_gate_bsai_hfv2',
      restriction_digest: 'takara_quickcut_t4_ligation',
      mutagenesis: 'neb_q5_sdm_kld_e0554',
      crispr_oligo: 'crispr_sgrna_oligo_annealing_bbsi',
      transformation_screening: 'ecoli_dh5a_heat_shock',
    },
  },
]);

function isSafeProtocolId(id) {
  return typeof id === 'string' && id.length >= 2 && id.length <= 80 && /^[a-z0-9][a-z0-9_-]*$/.test(id);
}

function matchingProjectProtocolIds(snapshot, refs) {
  const ids = new Set();
  for (const ref of Array.isArray(refs) ? refs : []) {
    if (!isSafeProtocolId(ref?.id)) continue;
    const item = snapshot?.protocolsById?.[ref.id];
    if (item && item.version === ref.version && item.source === ref.source) ids.add(ref.id);
  }
  return ids;
}

function normalizeProtocolId(rawValue) {
  if (typeof rawValue !== 'string') return null;
  const normalized = rawValue
    .trim()
    .toLowerCase()
    .replace(/[\s./]+/g, '_')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 80);
  return isSafeProtocolId(normalized) ? normalized : null;
}

function toStringList(value, maxItems = 30) {
  if (!Array.isArray(value)) {
    return typeof value === 'string' && value.trim() ? [value.trim()] : [];
  }
  const out = [];
  for (const item of value) {
    if (out.length >= maxItems) break;
    if (typeof item === 'string' && item.trim()) out.push(item.trim());
  }
  return out;
}

/**
 * Validate and normalize a parsed protocol definition object.
 * Returns { valid, errors, warnings, protocol }.
 */
function validateProtocolDefinition(raw, { fallbackId = null, source = 'user' } = {}) {
  const errors = [];
  const warnings = [];

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['Protocol definition must be a YAML/JSON object.'], warnings, protocol: null };
  }

  const id = normalizeProtocolId(raw.id || fallbackId || raw.name || '');
  if (!id) {
    errors.push('Protocol "id" is required and must match /^[a-z0-9][a-z0-9_-]*$/.');
  }

  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) {
    errors.push('Protocol "name" is required.');
  }

  const category = typeof raw.category === 'string' ? raw.category.trim().toLowerCase() : '';
  if (!VALID_CATEGORIES.has(category)) {
    errors.push(`Protocol "category" must be one of: ${[...VALID_CATEGORIES].join(', ')}.`);
  }

  const vendor = typeof raw.vendor === 'string' && raw.vendor.trim() ? raw.vendor.trim() : 'Custom';
  const catalogNumber = typeof raw.catalogNumber === 'string' ? raw.catalogNumber.trim() : '';
  const shortName = typeof raw.shortName === 'string' && raw.shortName.trim() ? raw.shortName.trim() : name;
  const version = typeof raw.version === 'string' && raw.version.trim() ? raw.version.trim() : '1.0.0';
  const description = typeof raw.description === 'string' ? raw.description.trim() : '';

  const compatibility = raw.compatibility && typeof raw.compatibility === 'object' ? { ...raw.compatibility } : {};
  const designConstraints =
    raw.designConstraints && typeof raw.designConstraints === 'object' ? { ...raw.designConstraints } : {};
  const benchTemplate = raw.benchTemplate && typeof raw.benchTemplate === 'object' ? { ...raw.benchTemplate } : {};

  if (
    benchTemplate.reactionVolumeUl !== undefined &&
    benchTemplate.reactionVolumeUl !== null &&
    (!Number.isFinite(Number(benchTemplate.reactionVolumeUl)) || Number(benchTemplate.reactionVolumeUl) <= 0)
  ) {
    errors.push('benchTemplate.reactionVolumeUl must be a positive number.');
  }

  if (compatibility.partCountRange !== undefined && compatibility.partCountRange !== null) {
    const r = compatibility.partCountRange;
    if (!Array.isArray(r) || r.length !== 2 || !Number.isFinite(Number(r[0])) || !Number.isFinite(Number(r[1]))) {
      errors.push('compatibility.partCountRange must be a 2-element numeric array [min, max].');
    }
  }

  if (!description) {
    warnings.push('Protocol description is empty.');
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings, protocol: null };
  }

  const protocol = {
    schemaVersion: String(raw.schemaVersion || PROTOCOL_SCHEMA_VERSION),
    id,
    name,
    shortName,
    vendor,
    catalogNumber,
    category,
    subcategory: typeof raw.subcategory === 'string' ? raw.subcategory.trim() : '',
    version,
    description,
    officialUrl: typeof raw.officialUrl === 'string' ? raw.officialUrl.trim() : '',
    tags: toStringList(raw.tags, 24),
    keywords: toStringList(raw.keywords, 24),
    notes: typeof raw.notes === 'string' ? raw.notes.trim() : '',
    basedOn: typeof raw.basedOn === 'string' && raw.basedOn.trim() ? raw.basedOn.trim() : null,
    source: raw.source || source,
    compatibility: {
      cloningMethods: toStringList(compatibility.cloningMethods, 12),
      partCountRange: Array.isArray(compatibility.partCountRange)
        ? [Number(compatibility.partCountRange[0]), Number(compatibility.partCountRange[1])]
        : null,
      endType: compatibility.endType || null,
      proofreading: compatibility.proofreading !== undefined ? Boolean(compatibility.proofreading) : null,
      maxAmpliconBp: Number.isFinite(Number(compatibility.maxAmpliconBp)) ? Number(compatibility.maxAmpliconBp) : null,
      maxConstructBp: Number.isFinite(Number(compatibility.maxConstructBp))
        ? Number(compatibility.maxConstructBp)
        : null,
      compatibleEnzymes: toStringList(compatibility.compatibleEnzymes, 30),
      bufferName: typeof compatibility.bufferName === 'string' ? compatibility.bufferName.trim() : null,
      host: typeof compatibility.host === 'string' ? compatibility.host.trim() : null,
    },
    designConstraints,
    benchTemplate,
  };

  return { valid: true, errors, warnings, protocol };
}

/**
 * Create a lightweight summary entry for snapshot indexing & progressive disclosure.
 */
function summarizeProtocol(protocol) {
  const dc = protocol.designConstraints || {};
  const bt = protocol.benchTemplate || {};
  const overlap = dc.overlapLength
    ? `${dc.overlapLength.min ?? dc.overlapLength.recommended}–${dc.overlapLength.max ?? dc.overlapLength.recommended} bp`
    : null;
  const extSpeed = Number.isFinite(Number(bt.extensionSecPerKb)) ? `${bt.extensionSecPerKb} s/kb` : null;

  return {
    id: protocol.id,
    name: protocol.name,
    shortName: protocol.shortName || protocol.name,
    vendor: protocol.vendor,
    catalogNumber: protocol.catalogNumber || '',
    category: protocol.category,
    subcategory: protocol.subcategory || '',
    version: protocol.version,
    description: protocol.description,
    officialUrl: protocol.officialUrl || '',
    tags: protocol.tags || [],
    keywords: protocol.keywords || [],
    source: protocol.source || 'builtin',
    basedOn: protocol.basedOn || null,
    cloningMethods: protocol.compatibility?.cloningMethods || [],
    partCountRange: protocol.compatibility?.partCountRange || null,
    endType: protocol.compatibility?.endType || null,
    reactionVolumeUl: Number.isFinite(Number(bt.reactionVolumeUl)) ? Number(bt.reactionVolumeUl) : null,
    highlights: [
      overlap ? `Overlap: ${overlap}` : null,
      extSpeed ? `Extension: ${extSpeed}` : null,
      protocol.compatibility?.bufferName ? `Buffer: ${protocol.compatibility.bufferName}` : null,
      protocol.compatibility?.endType ? `Ends: ${protocol.compatibility.endType}` : null,
    ].filter(Boolean),
  };
}

const protocolSchemaExports = {
  PROTOCOL_SCHEMA_VERSION,
  PROTOCOL_CATEGORIES,
  VALID_CATEGORIES,
  BUILTIN_PRESETS,
  isSafeProtocolId,
  matchingProjectProtocolIds,
  normalizeProtocolId,
  validateProtocolDefinition,
  summarizeProtocol,
};

if (typeof window !== 'undefined') {
  window.ProtocolSchema = protocolSchemaExports;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = protocolSchemaExports;
}
