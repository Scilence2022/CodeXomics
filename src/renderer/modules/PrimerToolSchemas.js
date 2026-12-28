/**
 * PrimerToolSchemas.js
 * Single source of truth for primer tool parameter schemas and descriptions.
 * Used by PrimerFunctionTools, PrimerTools (MCP), and YAML registry generation.
 */

const PRIMER_TOOL_SCHEMAS = {
  calculate_primer_properties: {
    name: 'calculate_primer_properties',
    description:
      'Calculate biochemical properties like melting temperature (Tm), GC content, and length for a given DNA primer sequence (18-35 bp). Use this to check if a sequence is suitable as a PCR or sequencing primer.',
    parameters: {
      type: 'object',
      properties: {
        sequence: {
          type: 'string',
          description: 'The DNA primer sequence to analyze (only containing A, T, C, G)',
        },
      },
      required: ['sequence'],
    },
  },

  design_primers: {
    name: 'design_primers',
    description:
      'Design a forward and reverse primer pair to amplify a target DNA sequence. Use upstreamBp/downstreamBp when the amplicon must include flanking bases; both are interpreted relative to gene strand, so reverse-strand upstream is higher genomic coordinates and reverse-strand downstream is lower genomic coordinates. Provide at least 150bp of sequence, or use geneName or chromosome/start/end to fetch it.',
    parameters: {
      type: 'object',
      properties: {
        targetSequence: {
          type: 'string',
          description:
            'The full DNA sequence region containing the desired amplicon. If not provided, use geneName, filePath, or chromosome/start/end.',
        },
        filePath: {
          type: 'string',
          description:
            'Optional absolute path to a local/project GenBank (.gb/.gbk) or FASTA file (combine with geneName, geneNames, or start/end to design primers directly without pre-loading a large genome tab).',
        },
        geneName: {
          type: 'string',
          description: 'Name of the gene to fetch the coding sequence for primer design',
        },
        geneNames: {
          type: 'array',
          items: {
            type: 'string',
          },
          description: 'Optional contiguous gene cluster / operon names when designing primers against a filePath.',
        },
        upstreamBp: {
          type: 'number',
          description:
            'Number of bases upstream of the gene translation/start boundary that must be included in the PCR product. For reverse-strand genes, upstream means higher genomic coordinates.',
          minimum: 0,
        },
        upstreamBases: {
          type: 'number',
          description: 'Alias for upstreamBp; number of biologically upstream bases to include in the amplicon.',
          minimum: 0,
        },
        upstream: {
          type: 'number',
          description: 'Alias for upstreamBp for natural language phrases like "50 up" or "50 upstream".',
          minimum: 0,
        },
        downstreamBp: {
          type: 'number',
          description:
            'Number of bases downstream of the gene stop/end boundary that must be included in the PCR product. For reverse-strand genes, downstream means lower genomic coordinates.',
          minimum: 0,
        },
        downstreamBases: {
          type: 'number',
          description: 'Alias for downstreamBp; number of biologically downstream bases to include in the amplicon.',
          minimum: 0,
        },
        downstream: {
          type: 'number',
          description: 'Alias for downstreamBp for natural language phrases like "50 downstream".',
          minimum: 0,
        },
        upstreamPrimerBuffer: {
          type: 'number',
          description:
            'Extra biologically upstream bases to search before the required upstream interval so primers can bind while still including upstreamBp bases (default: 75).',
          minimum: 0,
        },
        downstreamPrimerBuffer: {
          type: 'number',
          description:
            'Extra biologically downstream bases to search past the gene end so the reverse primer can bind outside the CDS when possible (default: 75).',
          minimum: 0,
        },
        chromosome: {
          type: 'string',
          description: 'Chromosome/replicon ID for the target region',
        },
        start: {
          type: 'number',
          description: 'Start position of the target region (used with chromosome)',
        },
        end: {
          type: 'number',
          description: 'End position of the target region (used with chromosome)',
        },
        targetTm: {
          type: 'number',
          description: 'Target melting temperature (default: 60.0)',
        },
        tmTolerance: {
          type: 'number',
          description:
            'Allowed Tm deviation from targetTm in Celsius before relaxed search tiers are tried (default: 2.0).',
          minimum: 0,
        },
        primerLength: {
          type: 'number',
          description:
            'Exact primer length to use. Sets both minPrimerLength and maxPrimerLength unless those are provided.',
          minimum: 1,
        },
        primerLengthBp: {
          type: 'number',
          description: 'Alias for primerLength.',
          minimum: 1,
        },
        minPrimerLength: {
          type: 'number',
          description: 'Minimum primer length in bases (default: 18).',
          minimum: 1,
        },
        maxPrimerLength: {
          type: 'number',
          description: 'Maximum primer length in bases (default: 25).',
          minimum: 1,
        },
        minProductSize: {
          type: 'number',
          description: 'Minimum PCR product size (default: 100)',
        },
        maxProductSize: {
          type: 'number',
          description:
            'Maximum PCR product size (default: full target sequence length). Omit for full-gene amplification; set only when you specifically want a shorter internal amplicon or an explicit upper bound.',
          minimum: 1,
        },
        minGcContent: {
          type: 'number',
          description: 'Minimum primer GC percentage. If set, the GC range is treated as a hard constraint.',
          minimum: 0,
          maximum: 100,
        },
        maxGcContent: {
          type: 'number',
          description: 'Maximum primer GC percentage. If set, the GC range is treated as a hard constraint.',
          minimum: 0,
          maximum: 100,
        },
        requireGcClamp: {
          type: 'boolean',
          description:
            'Whether primer candidates must end in G/C. Defaults to true in strict tiers and false in relaxed tiers.',
        },
        avoidHairpin: {
          type: 'boolean',
          description:
            'Whether to reject primers with simple hairpin potential. Defaults to true in strict tiers and false in the most relaxed tier.',
        },
        requiredAmpliconStart: {
          type: 'number',
          description:
            'Advanced use with targetSequence: 0-based sequence offset that the primer product must start at or before.',
          minimum: 0,
        },
        requiredAmpliconEnd: {
          type: 'number',
          description:
            'Advanced use with targetSequence: 0-based exclusive sequence offset that the primer product must end at or after.',
          minimum: 0,
        },
        protocolIds: {
          type: 'array',
          items: {
            type: 'string',
          },
          description:
            'Optional list of protocol IDs (e.g. from user `@` protocol references or list_protocols). A PCR polymerase protocol applies its salt conditions, target Tm, annealing length range, and recommended Ta for this call without mutating the active preset.',
        },
        protocolPreset: {
          type: 'string',
          description: 'Optional Protocol Preset ID (e.g., neb_standard, vazyme_routine, takara_fast).',
        },
        pcrProtocolId: {
          type: 'string',
          description:
            'Optional PCR polymerase protocol ID override (e.g., neb_q5_2x_master_mix, vazyme_phanta_max_p525, takara_primestar_max, thermo_dreamtaq_green).',
        },
      },
      required: [],
    },
  },

  find_primer_binding_sites: {
    name: 'find_primer_binding_sites',
    description:
      'Search for binding sites of a specific primer sequence within a larger template (e.g. searching a gene sequence or current genome) with scientific mismatch tolerance.',
    parameters: {
      type: 'object',
      properties: {
        sequence: {
          type: 'string',
          description: 'The short primer DNA sequence to search for (e.g. GCAATATGTCTCTGTGTGGAT).',
        },
        primerSequence: {
          type: 'string',
          description: 'Alias for sequence. The short primer DNA sequence.',
        },
        templateSequence: {
          type: 'string',
          description:
            'Optional. A custom template DNA sequence to search within. Omit when searching a loaded chromosome, filePath, constructId, or the current view — by default (when none of templateSequence, filePath, constructId, or chromosome is provided), the tool automatically searches around the current viewing region (viewingRegion ± 5000 bp) without needing a prior get_sequence call.',
        },
        filePath: {
          type: 'string',
          description:
            'Optional. Path to a local GenBank (.gb/.gbk/.genbank) or FASTA (.fa/.fasta/.fna) project file to scan directly without loading it into a browser tab.',
        },
        constructId: {
          type: 'string',
          description:
            'Optional. Persistent constructId returned by simulate_cloning or design_and_verify_cloning to scan.',
        },
        chromosome: {
          type: 'string',
          description:
            'Optional. Exact chromosome/contig name from the loaded genome (or a recently parsed project file) to search. When provided without start/end, searches the entire chromosome for off-target binding sites.',
        },
        start: {
          type: 'number',
          description:
            'Optional. 1-based start coordinate when searching a specific interval on chromosome (defaults to 1).',
          minimum: 1,
        },
        end: {
          type: 'number',
          description:
            'Optional. 1-based end coordinate when searching a specific interval on chromosome (defaults to chromosome length).',
          minimum: 1,
        },
        maxMismatches: {
          type: 'number',
          description: 'Maximum number of mismatched bases allowed (default: 3)',
        },
        maxIndels: {
          type: 'number',
          description:
            'Maximum number of inserted or deleted bases (indels) allowed in gapped primer alignment (default: 0 when maxMismatches is 0, otherwise up to 2).',
          minimum: 0,
        },
        max3PrimeMismatches: {
          type: 'number',
          description: 'Maximum mismatches allowed in the last 5 bases at the 3-prime end of the primer (default: 1).',
          minimum: 0,
        },
        minBindingTm: {
          type: 'number',
          description:
            "Minimum predicted binding Tm in °C for a site to be reported (default: no minimum). Only applied when scoringMode is 'thermodynamic'.",
        },
        scoringMode: {
          type: 'string',
          enum: ['fast', 'thermodynamic'],
          description:
            '"fast" (default): uses position-weighted Hamming scoring. "thermodynamic": adds nearest-neighbor Tm prediction for each binding site.',
        },
        naConcentration: {
          type: 'number',
          description: 'Sodium ion concentration in M (default: 0.05, representing 50 mM).',
          minimum: 0,
        },
        primerConcentration: {
          type: 'number',
          description: 'Total primer concentration in M (default: 2.5e-7, representing 250 nM).',
          minimum: 0,
        },
      },
      required: [],
    },
  },

  save_primer: {
    name: 'save_primer',
    aliases: ['add_primer_annotation'],
    description:
      'Save one primer oligo to the primer library and pin its genomic binding site. Automatically detects duplicate primer names with different sequences and disambiguates them (default onNameConflict="rename") while preserving existing records. For a designed pair, call once per primer with target.chromosome and the corresponding genomicStart, genomicEnd, strand, and sequence from design_primers.',
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Name of the primer (e.g., Fwd_1)',
        },
        chromosome: {
          type: 'string',
          description: 'Chromosome/replicon ID where the primer binds',
        },
        start: {
          type: 'number',
          description: 'Lower 1-based genomic coordinate, inclusive. For a designed primer, use genomicStart.',
        },
        end: {
          type: 'number',
          description: 'Higher 1-based genomic coordinate, inclusive. For a designed primer, use genomicEnd.',
        },
        strand: {
          type: 'string',
          description: 'Strand (+ or -)',
        },
        description: {
          type: 'string',
          description: 'Optional description or properties (e.g. "Tm: 60C, GC: 50%")',
        },
        sequence: {
          type: 'string',
          description:
            'Optional primer oligo sequence. Store this when the primer sequence intentionally differs from the genomic binding window.',
        },
        primerSequence: {
          type: 'string',
          description: 'Alias for sequence.',
        },
        fivePrimeTail: {
          type: 'string',
          description:
            'Optional 5-prime non-annealing cloning overhang (restriction site, homology arm, Type IIS adapter, etc.).',
        },
        fivePrimePhosphate: {
          type: 'boolean',
          description: 'Whether the 5-prime end is phosphorylated (e.g., for Q5 SDM or blunt ligation).',
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional tags for organizing primers (e.g., ["cloning", "gibson"]).',
        },
        pairWith: {
          type: 'string',
          description: 'Optional ID or name of a saved partner primer to automatically register a primer pair in PrimerManager.',
        },
        onNameConflict: {
          type: 'string',
          enum: ['rename', 'error'],
          description:
            'How to handle a duplicate primer name whose existing library record has a different sequence. Defaults to "rename" (auto-disambiguate with a numeric suffix while preserving the existing primer); pass "error" to reject with PRIMER_NAME_CONFLICT.',
        },
      },
      required: ['name', 'chromosome', 'start', 'end'],
    },
  },

  list_primers: {
    name: 'list_primers',
    aliases: ['list_primer_annotations'],
    description:
      'List each saved primer once, including primers without binding sites. Sites are grouped under each primer for the selected chromosome. Interval bounds restrict the result to primers with overlapping sites.',
    parameters: {
      type: 'object',
      properties: {
        chromosome: {
          type: 'string',
          description:
            'Chromosome/replicon ID for the binding sites, named exactly as loaded. Omit to use the current chromosome.',
        },
        start: {
          type: 'number',
          description: 'Optional interval start position',
        },
        end: {
          type: 'number',
          description: 'Optional interval end position',
        },
      },
      required: [],
    },
  },

  delete_primers: {
    name: 'delete_primers',
    aliases: ['clear_primer_annotations'],
    description:
      'Delete primers from the library. Requires confirm=true. Optionally scope to one chromosome to remove only pinned placements there.',
    parameters: {
      type: 'object',
      properties: {
        chromosome: {
          type: 'string',
          description: 'Optional chromosome/replicon ID. If omitted, clears primer annotations from all chromosomes.',
        },
        confirm: {
          type: 'boolean',
          description: 'Must be true to clear primer annotations.',
        },
      },
      required: ['confirm'],
    },
  },
};

// Back-compat aliases: deprecated tool name -> canonical tool name. Old names are
// still accepted by the dispatcher/routing so existing prompts and saved flows
// keep working; only the canonical names are advertised to the model.
const PRIMER_TOOL_ALIASES = {
  add_primer_annotation: 'save_primer',
  list_primer_annotations: 'list_primers',
  clear_primer_annotations: 'delete_primers',
};

if (typeof module !== 'undefined' && module.exports) {
  // module.exports IS the schemas map (consumers iterate Object.entries on it),
  // so expose the alias map as a NON-enumerable property to avoid it being
  // mistaken for a tool definition.
  module.exports = PRIMER_TOOL_SCHEMAS;
  Object.defineProperty(module.exports, 'PRIMER_TOOL_ALIASES', {
    value: PRIMER_TOOL_ALIASES,
    enumerable: false,
  });
}
if (typeof window !== 'undefined') {
  window.PRIMER_TOOL_SCHEMAS = PRIMER_TOOL_SCHEMAS;
  window.PRIMER_TOOL_ALIASES = PRIMER_TOOL_ALIASES;
}
